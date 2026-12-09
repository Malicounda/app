#!/usr/bin/env bash
# ==============================================================================
# SYSCoDi - Orchestrateur sécurisé de restauration + anonymisation + seeding PRÉPROD
# ==============================================================================
# NE JAMAIS EXÉCUTER SUR LA PRODUCTION (51.161.161.181 / vps-8fcd4844 / scodi_prod).
# Destiné EXCLUSIVEMENT au VPS de PRÉPRODUCTION ISOLÉE après validation humaine.
#
# Protections intégrées :
#   - Nettoyage intégral des variables PG* (empêche tout contournement PGHOST/PGDATABASE)
#   - Refus si scodi_prod existe sur le cluster PostgreSQL local
#   - Refus si scodi-api est actif (aucun accès applicatif aux données avant anonymisation)
#   - Déchiffrement éventuel (.dump.gpg / .dump.age) en tmpfs 0700 (/dev/shm)
#   - Transmission du hash bcrypt via fichier \set chmod 600 (jamais en argument CLI ps)
#   - Trap d'urgence : DROP immédiat de scodi_preprod en cas d'échec/interruption avant
#     validation complète de l'anonymisation (zéro donnée brute résiduelle)
#   - Suppression sécurisée (shred -u -n 3) du dump brut après anonymisation vérifiée
#
# Usage (sur le VPS de PRÉPRODUCTION uniquement, en root via sudo) :
#   sudo bash run-preprod-prepare.sh --confirm-preprod \
#     --backup-dir /var/backups/scodi-preprod-import/<TS> \
#     [--password-file /dev/shm/preprod_pw.txt] \
#     [--keep-encrypted-archive]
# ==============================================================================
set -euo pipefail
umask 077

# ── 0. Purge stricte de toute variable PostgreSQL héritée (anti-contournement sudo -E) ──
unset PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGPASSFILE PGSERVICE PGSERVICEFILE PGOPTIONS

CONFIRM_PREPROD="false"
BACKUP_DIR=""
PASSWORD_FILE=""
KEEP_ENCRYPTED="false"
TARGET_DB="scodi_preprod"
APP_DB_USER="scodi_preprod_app"
APP_DIR="/opt/scodi/current"
ENV_FILE="/etc/scodi/scodi-preprod.env"
SEED_VALUE="0.20261201"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --confirm-preprod) CONFIRM_PREPROD="true"; shift ;;
    --backup-dir) BACKUP_DIR="${2:-}"; shift 2 ;;
    --password-file) PASSWORD_FILE="${2:-}"; shift 2 ;;
    --seed) SEED_VALUE="${2:-0.20261201}"; shift 2 ;;
    --keep-encrypted-archive) KEEP_ENCRYPTED="true"; shift ;;
    *) echo "❌ Argument inconnu : $1" >&2; exit 2 ;;
  esac
done

# ── 1. GARDE-FOUS ABSOLUS ANTI-PRODUCTION ─────────────────────────────────────
if [ "$(id -u)" -ne 0 ]; then
  echo "❌ Exécuter ce script en root via sudo (sans -E)." >&2
  exit 2
fi

if [ "${CONFIRM_PREPROD}" != "true" ]; then
  echo "❌ REFUS : l'option explicite --confirm-preprod est obligatoire." >&2
  exit 2
fi

if [ -z "${BACKUP_DIR}" ] || [ ! -d "${BACKUP_DIR}" ]; then
  echo "❌ Répertoire de sauvegarde introuvable : '${BACKUP_DIR}'" >&2
  exit 2
fi

if [ ! -f "${ENV_FILE}" ]; then
  echo "❌ REFUS : fichier d'environnement préprod absent (${ENV_FILE})." >&2
  exit 2
fi

ENV_SCODI_ENV="$(grep -E '^[[:space:]]*(export[[:space:]]+)?SCODI_ENV=' "${ENV_FILE}" | tail -n 1 | cut -d'=' -f2- | tr -d " \t\r\"'" || true)"
if [ "${ENV_SCODI_ENV}" != "preprod" ]; then
  echo "❌ REFUS : SCODI_ENV=preprod obligatoire dans ${ENV_FILE} (trouvé: '${ENV_SCODI_ENV}')." >&2
  exit 2
fi

HOST_NAME="$(hostname)"
LOCAL_IPS="$(hostname -I 2>/dev/null || true)"
if [[ "${HOST_NAME}" =~ vps-8fcd4844|syscodi\.org ]] || [[ "${LOCAL_IPS}" == *"51.161.161.181"* ]]; then
  echo "❌ REFUS CRITIQUE : hôte ou IP de production détecté (${HOST_NAME}). Arrêt immédiat." >&2
  exit 2
fi

if [ "${TARGET_DB}" = "scodi_prod" ] || [[ ! "${TARGET_DB}" =~ ^scodi_(preprod|staging)(_[a-z0-9_]+)?$ ]]; then
  echo "❌ REFUS CRITIQUE : base cible '${TARGET_DB}' non autorisée." >&2
  exit 2
fi

# Vérifier qu'aucune base scodi_prod n'existe sur ce cluster PostgreSQL (verrou ultime)
HAS_PROD_DB="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -Atc "SELECT count(*) FROM pg_database WHERE datname = 'scodi_prod';")"
if [ "${HAS_PROD_DB}" != "0" ]; then
  echo "❌ REFUS CRITIQUE : une base 'scodi_prod' existe sur cette instance PostgreSQL ! Exécution formellement interdite." >&2
  exit 2
fi

# Vérifier que scodi-api est ARRÊTÉ (aucun accès applicatif avant anonymisation complète)
if systemctl is-active --quiet scodi-api 2>/dev/null; then
  echo "❌ REFUS CRITIQUE : le service scodi-api est ACTIF. Arrêtez-le (systemctl stop scodi-api) avant toute restauration." >&2
  exit 2
fi

# ── 2. Gestion sécurisée des fichiers temporaires & trap anti-fuite ───────────
WORK_TMP="$(mktemp -d /dev/shm/scodi_preprod_prep_XXXXXX 2>/dev/null || mktemp -d /tmp/scodi_preprod_prep_XXXXXX)"
chmod 700 "${WORK_TMP}"
RESTORE_STARTED=0
ANON_COMPLETED=0
RAW_DUMP_PATH=""

secure_delete() {
  local target="$1"
  [ -z "${target}" ] && return 0
  if [ -f "${target}" ]; then
    shred -u -n 3 "${target}" 2>/dev/null || rm -f "${target}"
  fi
}

cleanup_on_exit() {
  local rc=$?
  if [ "${RESTORE_STARTED}" -eq 1 ] && [ "${ANON_COMPLETED}" -eq 0 ]; then
    echo "⚠️ INTERRUPTION/ÉCHEC AVANT ANONYMISATION COMPLÈTE : suppression immédiate de ${TARGET_DB} par sécurité !" >&2
    sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -c "
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = '${TARGET_DB}' AND datname <> 'scodi_prod' AND pid <> pg_backend_pid();
    " >/dev/null 2>&1 || true
    sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -c "DROP DATABASE IF EXISTS \"${TARGET_DB}\";" >/dev/null 2>&1 || true
  fi
  if [ -d "${WORK_TMP}" ]; then
    find "${WORK_TMP}" -type f -exec shred -u -n 3 {} \; 2>/dev/null || true
    rm -rf "${WORK_TMP}"
  fi
  exit "${rc}"
}
trap cleanup_on_exit EXIT INT TERM

# ── 3. Lecture silencieuse du mot de passe préprod (jamais en argument CLI) ───
if [ -n "${PASSWORD_FILE}" ]; then
  if [ ! -f "${PASSWORD_FILE}" ]; then
    echo "❌ Fichier mot de passe introuvable : ${PASSWORD_FILE}" >&2
    exit 2
  fi
  PREPROD_PW="$(tr -d '\r\n' < "${PASSWORD_FILE}")"
else
  read -r -s -p "Mot de passe dédié aux comptes synthétiques préprod (>= 12 chars) : " PREPROD_PW
  echo ""
fi

if [ "${#PREPROD_PW}" -lt 12 ]; then
  echo "❌ REFUS : mot de passe préprod trop court (< 12 caractères)." >&2
  exit 2
fi

# ── 4. Vérification SHA-256 & déchiffrement éventuel du dump en tmpfs ─────────
echo "=== 1. Contrôle intégrité SHA-256 (uploads.tar.gz ignoré volontairement) ==="
if [ -f "${BACKUP_DIR}/SHA256SUMS" ]; then
  (cd "${BACKUP_DIR}" && grep -E '\.dump(\.(gpg|age))?$' SHA256SUMS | sha256sum -c -)
else
  echo "❌ SHA256SUMS introuvable dans ${BACKUP_DIR}" >&2
  exit 1
fi

ENC_GPG="$(find "${BACKUP_DIR}" -maxdepth 1 -name '*.dump.gpg' | head -n 1 || true)"
ENC_AGE="$(find "${BACKUP_DIR}" -maxdepth 1 -name '*.dump.age' | head -n 1 || true)"
PLAIN_DUMP="$(find "${BACKUP_DIR}" -maxdepth 1 -name '*.dump' | head -n 1 || true)"

if [ -n "${ENC_GPG}" ]; then
  echo "=== 1b. Déchiffrement GPG du dump en mémoire (${WORK_TMP}) ==="
  RAW_DUMP_PATH="${WORK_TMP}/source.dump"
  gpg --decrypt --output "${RAW_DUMP_PATH}" "${ENC_GPG}"
elif [ -n "${ENC_AGE}" ]; then
  echo "=== 1b. Déchiffrement age du dump en mémoire (${WORK_TMP}) ==="
  RAW_DUMP_PATH="${WORK_TMP}/source.dump"
  age --decrypt --output "${RAW_DUMP_PATH}" "${ENC_AGE}"
elif [ -n "${PLAIN_DUMP}" ]; then
  RAW_DUMP_PATH="${PLAIN_DUMP}"
else
  echo "❌ Aucun fichier .dump / .dump.gpg / .dump.age trouvé dans ${BACKUP_DIR}" >&2
  exit 1
fi

chmod 640 "${RAW_DUMP_PATH}"
chown root:postgres "${RAW_DUMP_PATH}" 2>/dev/null || true
sudo -u postgres env -i PATH=/usr/bin:/bin pg_restore --list "${RAW_DUMP_PATH}" >/dev/null

# ── 5. Génération du hash bcrypt dans un fichier psql \set chmod 600 ──────────
echo "=== 2. Génération du hash bcrypt préprod (hors ligne de commande ps) ==="
PREPROD_PW_HASH="$(cd "${APP_DIR}" && printf '%s' "${PREPROD_PW}" | node --input-type=module -e "
  const fs = await import('node:fs');
  const pw = fs.readFileSync(0, 'utf8');
  const { hashPassword } = await import('./dist/server/lib/passwordHash.js');
  process.stdout.write(await hashPassword(pw, 10));
")"
unset PREPROD_PW

if [[ ! "${PREPROD_PW_HASH}" =~ ^\$2[ab]\$[0-9]{2}\$.{53}$ ]]; then
  echo "❌ Échec de génération du hash bcrypt préprod." >&2
  exit 1
fi

PSQL_VARS_FILE="${WORK_TMP}/vars.sql"
{
  printf "\\set scodi_env 'preprod'\n"
  printf "\\set preprod_pw_hash '%s'\n" "${PREPROD_PW_HASH}"
  printf "\\set seed_value '%s'\n" "${SEED_VALUE}"
} > "${PSQL_VARS_FILE}"
unset PREPROD_PW_HASH
chown postgres:postgres "${PSQL_VARS_FILE}"
chmod 600 "${PSQL_VARS_FILE}"

# ── 6. Recréation isolée + restauration + anonymisation immédiate ─────────────
echo "=== 3. Recréation isolée de ${TARGET_DB} et restauration ==="
RESTORE_STARTED=1
sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -v ON_ERROR_STOP=1 -c "
  SELECT pg_terminate_backend(pid) FROM pg_stat_activity
  WHERE datname = '${TARGET_DB}' AND datname <> 'scodi_prod' AND pid <> pg_backend_pid();
"
sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${TARGET_DB}\";"
sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${TARGET_DB}\" ENCODING 'UTF8' OWNER \"${APP_DB_USER}\";"
sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${TARGET_DB}" -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS postgis; CREATE EXTENSION IF NOT EXISTS unaccent; CREATE EXTENSION IF NOT EXISTS pg_stat_statements;"

sudo -u postgres env -i PATH=/usr/bin:/bin pg_restore -d "${TARGET_DB}" --no-owner --no-privileges --exit-on-error "${RAW_DUMP_PATH}"
sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${TARGET_DB}" -v ON_ERROR_STOP=1 -c "
  GRANT USAGE, CREATE ON SCHEMA public TO \"${APP_DB_USER}\";
  GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO \"${APP_DB_USER}\";
  GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO \"${APP_DB_USER}\";
"

echo "=== 4. Anonymisation stricte de ${TARGET_DB} ==="
sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${TARGET_DB}" -v ON_ERROR_STOP=1 \
  -f "${PSQL_VARS_FILE}" \
  -f "${SCRIPT_DIR}/anonymize-preprod.sql"
ANON_COMPLETED=1

echo "=== 4b. Suppression sécurisée du dump brut non anonymisé ==="
if [ -n "${PLAIN_DUMP}" ] && [ -f "${PLAIN_DUMP}" ]; then
  secure_delete "${PLAIN_DUMP}"
fi
if [ "${KEEP_ENCRYPTED}" != "true" ]; then
  [ -n "${ENC_GPG}" ] && secure_delete "${ENC_GPG}"
  [ -n "${ENC_AGE}" ] && secure_delete "${ENC_AGE}"
fi

echo "=== 5. Seeding synthétique reproductible (2k users, 2k hunters, 3k permits, 20k msg, 5k alerts, 50k notifs) ==="
sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${TARGET_DB}" -v ON_ERROR_STOP=1 \
  -f "${PSQL_VARS_FILE}" \
  -f "${SCRIPT_DIR}/seed-preprod-synthetic.sql"

echo "=== 6. Validation pré-démarrage (V1-V5) ==="
bash "${SCRIPT_DIR}/verify-preprod-isolation.sh" --pre-start
echo "✅ Préparation préproduction terminée. Démarrez scodi-api puis exécutez verify-preprod-isolation.sh --post-start."
