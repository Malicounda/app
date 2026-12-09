#!/usr/bin/env bash
# ==============================================================================
# SYSCoDi - Création de la sandbox de benchmark isolée `scodi_bench` (Option 2, v2)
# ==============================================================================
# GARANTIES ABSOLUES DE PROTECTION DE LA PRODUCTION :
#   1. AUCUNE MODIFICATION (même indirecte) SUR `scodi_prod` :
#      aucun REVOKE, aucun GRANT, aucun DDL/DCL sur scodi_prod.
#   2. NE MODIFIE, NE REDÉMARRE ET NE RECHARGE AUCUN SERVICE DE PRODUCTION
#      (scodi-api, postgresql, nginx, ufw ne sont JAMAIS touchés).
#   3. NE MODIFIE PAS postgresql.conf ni ALTER SYSTEM (0 changement global PG).
#   4. Restaure uniquement le dernier `.dump` vérifié par SHA-256 depuis
#      /var/backups/scodi/daily (lecture seule, jamais uploads.tar.gz).
#   5. Rôle PostgreSQL dédié `scodi_bench_app` :
#        - NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT
#        - CONNECTION LIMIT 25 (base scodi_bench CONNECTION LIMIT 30)
#        - Timeouts et plafond parallélisme posés UNIQUEMENT sur ce rôle :
#          statement_timeout=15s, idle_in_transaction_session_timeout=30s,
#          lock_timeout=5s, max_parallel_workers_per_gather=0, work_mem=4MB
#        - Aucun privilège attribué sur aucune table de scodi_prod
#   6. Service `scodi-bench.service` sur 127.0.0.1:3001 avec :
#        - Quotas cgroups v2 sur Node.js : CPUQuota=300%, MemoryHigh=3G,
#          MemoryMax=4G, IOWeight=50, IORead/WriteBandwidthMax=/dev/sda 80M
#          (Note : ne plafonne PAS les backends PostgreSQL ; compatibilité I/O
#           vérifiée en T2 dans verify-bench-isolation.sh)
#        - Filtrage réseau noyau eBPF : IPAddressDeny=any + IPAddressAllow=localhost
#   7. Trap d'urgence : DROP DATABASE scodi_bench si interruption avant fin
#      d'anonymisation. Fichiers éphémères stockés uniquement en RAM (/dev/shm).
#
# USAGE (UNIQUEMENT après autorisation explicite humaine, en fenêtre creuse) :
#   sudo bash create-scodi-bench.sh --confirm-sandbox \
#     --source-dir /chemin/vers/archive-branche-syscodi-seo-mobile-step7 \
#     [--backup-dir /var/backups/scodi/daily/<TIMESTAMP>] \
#     [--password-file /dev/shm/scodi_bench_pw.txt]
# ==============================================================================
set -euo pipefail
umask 077

# Purge intégrale de toute variable PostgreSQL héritée (anti-contournement)
unset PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGPASSFILE PGSERVICE PGSERVICEFILE PGOPTIONS

# Constantes verrouillées (jamais surchargeables pour cibler scodi_prod)
readonly BENCH_DB="scodi_bench"
readonly BENCH_ROLE="scodi_bench_app"
readonly BENCH_PORT="3001"
readonly BENCH_BASE="/opt/scodi-bench"
readonly BENCH_APP_DIR="${BENCH_BASE}/app"
readonly BENCH_ENV_DIR="/etc/scodi-bench"
readonly BENCH_ENV_FILE="${BENCH_ENV_DIR}/scodi-bench.env"
readonly BENCH_UPLOADS="/var/lib/scodi-bench/uploads"
readonly BENCH_SERVICE="scodi-bench"
readonly BENCH_UNIT="/etc/systemd/system/${BENCH_SERVICE}.service"
readonly PROD_DB="scodi_prod"
readonly PROD_HEALTH_URL="http://127.0.0.1:3000/api/health"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MONITOR_DIR="$(cd "${SCRIPT_DIR}/../scripts-monitoring" && pwd)"

CONFIRM_SANDBOX="false"
SOURCE_DIR=""
BACKUP_DIR=""
PASSWORD_FILE=""
SEED_VALUE="0.20261201"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --confirm-sandbox) CONFIRM_SANDBOX="true"; shift ;;
    --source-dir) SOURCE_DIR="${2:-}"; shift 2 ;;
    --backup-dir) BACKUP_DIR="${2:-}"; shift 2 ;;
    --password-file) PASSWORD_FILE="${2:-}"; shift 2 ;;
    --seed) SEED_VALUE="${2:-0.20261201}"; shift 2 ;;
    *) echo "❌ Argument inconnu : $1" >&2; exit 2 ;;
  esac
done

# ── 1. CONTRÔLES PRÉALABLES ───────────────────────────────────────────────────
if [ "$(id -u)" -ne 0 ]; then
  echo "❌ Exécuter ce script en root via sudo (sans -E)." >&2
  exit 2
fi

if [ "${CONFIRM_SANDBOX}" != "true" ]; then
  echo "❌ REFUS : l'option explicite --confirm-sandbox est obligatoire." >&2
  exit 2
fi

if [ -z "${SOURCE_DIR}" ] || [ ! -f "${SOURCE_DIR}/package.json" ]; then
  echo "❌ --source-dir invalide (doit contenir la branche syscodi-seo-mobile-step7)." >&2
  exit 2
fi

if [ -z "${BACKUP_DIR}" ]; then
  BACKUP_DIR="$(find /var/backups/scodi/daily -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort | tail -n 1 || true)"
fi
if [ -z "${BACKUP_DIR}" ] || [ ! -f "${BACKUP_DIR}/SHA256SUMS" ]; then
  echo "❌ Répertoire de sauvegarde ou SHA256SUMS introuvable : '${BACKUP_DIR}'" >&2
  exit 1
fi

PROD_HTTP="$(curl -s -o /dev/null -w '%{http_code}' "${PROD_HEALTH_URL}" || echo 000)"
if [ "${PROD_HTTP}" != "200" ]; then
  echo "❌ ARRÊT : la production (${PROD_HEALTH_URL}) ne répond pas 200 (obtenu: ${PROD_HTTP})." >&2
  exit 1
fi

# Refus strict si une ressource scodi_bench préexiste (0 écrasement, 0 suppression implicite)
PRE_DB_CNT="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -Atc "SELECT count(*) FROM pg_database WHERE datname = '${BENCH_DB}';")"
if [ "${PRE_DB_CNT}" != "0" ]; then
  echo "❌ REFUS : la base '${BENCH_DB}' existe déjà. Aucune suppression automatique autorisée (utilisez destroy-scodi-bench.sh après vérification)." >&2
  exit 1
fi
PRE_ROLE_CNT="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -Atc "SELECT count(*) FROM pg_roles WHERE rolname = '${BENCH_ROLE}';")"
if [ "${PRE_ROLE_CNT}" != "0" ]; then
  echo "❌ REFUS : le rôle '${BENCH_ROLE}' existe déjà. Aucune modification autorisée." >&2
  exit 1
fi
if [ -e "${BENCH_UNIT}" ] || systemctl is-active --quiet "${BENCH_SERVICE}" 2>/dev/null; then
  echo "❌ REFUS : l'unité '${BENCH_UNIT}' existe déjà ou le service '${BENCH_SERVICE}' est actif." >&2
  exit 1
fi
for pre_dir in "${BENCH_BASE}" "${BENCH_ENV_DIR}" "/var/lib/scodi-bench"; do
  if [ -e "${pre_dir}" ]; then
    echo "❌ REFUS : le chemin '${pre_dir}' existe déjà. Aucun écrasement autorisé." >&2
    exit 1
  fi
done

# ── 2. ZONE TEMPORAIRE EN RAM (/dev/shm uniquement) & TRAP D'URGENCE ─────────
if [ ! -d /dev/shm ]; then
  echo "❌ /dev/shm (tmpfs RAM) introuvable." >&2
  exit 1
fi
WORK_TMP="$(mktemp -d /dev/shm/scodi_bench_init_XXXXXX)"
chown root:postgres "${WORK_TMP}"
chmod 750 "${WORK_TMP}"
CURRENT_PHASE="preflight"
CREATED_ROLE_BY_THIS_RUN=0
CREATED_DB_BY_THIS_RUN=0
CREATED_UNIT_FILE_BY_THIS_RUN=0
RELOADED_UNIT_BY_THIS_RUN=0
RESTORE_STARTED=0
ANON_COMPLETED=0
SEED_COMPLETED=0
SERVICE_STARTED=0

cleanup_on_exit() {
  local rc=$?
  if [ "${rc}" -ne 0 ]; then
    echo "❌ ÉCHEC à la phase '${CURRENT_PHASE}' (code=${rc})." >&2
  fi

  if [ "${SERVICE_STARTED}" -eq 1 ] && [ "${rc}" -ne 0 ]; then
    echo "⚠️ ÉCHEC santé/démarrage : arrêt de ${BENCH_SERVICE} ; logs conservés (journalctl -u ${BENCH_SERVICE}, ${BENCH_APP_DIR}/logs)." >&2
    systemctl stop "${BENCH_SERVICE}" 2>/dev/null || true
  fi

  if [ "${CREATED_UNIT_FILE_BY_THIS_RUN}" -eq 1 ] && [ "${RELOADED_UNIT_BY_THIS_RUN}" -eq 0 ] && [ "${rc}" -ne 0 ]; then
    echo "⚠️ ÉCHEC avant daemon-reload : suppression du fichier unité orphelin ${BENCH_UNIT} créé par cette exécution." >&2
    rm -f "${BENCH_UNIT}"
  fi

  if [ "${CREATED_DB_BY_THIS_RUN}" -eq 1 ] && [ "${ANON_COMPLETED}" -eq 0 ] && [ "${rc}" -ne 0 ]; then
    echo "⚠️ ÉCHEC (${CURRENT_PHASE}) avant fin d'anonymisation (RESTORE_STARTED=${RESTORE_STARTED}) : DROP immédiat de ${BENCH_DB} créée par cette exécution !" >&2
    sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -c "
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = '${BENCH_DB}' AND datname <> '${PROD_DB}' AND pid <> pg_backend_pid();
    " >/dev/null 2>&1 || true
    DROP_DB_OUT="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${BENCH_DB}\";" 2>&1)" || {
      echo "❌ CRITIQUE : échec DROP DATABASE ${BENCH_DB} : ${DROP_DB_OUT}" >&2
    }
    REM_DB="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -Atc "SELECT count(*) FROM pg_database WHERE datname = '${BENCH_DB}';" 2>/dev/null || echo ERR)"
    if [ "${REM_DB}" != "0" ]; then
      echo "❌ CRITIQUE : la base résiduelle '${BENCH_DB}' est toujours présente après tentative de nettoyage (count=${REM_DB})." >&2
    else
      echo "  ✓ Base ${BENCH_DB} créée par cette exécution supprimée et vérifiée absente (count=0)." >&2
    fi
  elif [ "${ANON_COMPLETED}" -eq 1 ] && [ "${SEED_COMPLETED}" -eq 0 ] && [ "${rc}" -ne 0 ]; then
    echo "⚠️ ÉCHEC PENDANT LE SEEDING : ${BENCH_DB} est anonymisée mais partiellement seedée. Exécutez destroy-scodi-bench.sh avant toute suite." >&2
  fi

  if [ "${CREATED_ROLE_BY_THIS_RUN}" -eq 1 ] && [ "${ANON_COMPLETED}" -eq 0 ] && [ "${rc}" -ne 0 ]; then
    echo "⚠️ ÉCHEC avant fin d'anonymisation : DROP du rôle ${BENCH_ROLE} créé par cette exécution." >&2
    DROP_ROLE_OUT="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -v ON_ERROR_STOP=1 -c "DROP ROLE IF EXISTS \"${BENCH_ROLE}\";" 2>&1)" || {
      echo "❌ CRITIQUE : échec DROP ROLE ${BENCH_ROLE} (dépendance ou privilège résiduel) : ${DROP_ROLE_OUT}" >&2
    }
    REM_ROLE="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -Atc "SELECT count(*) FROM pg_roles WHERE rolname = '${BENCH_ROLE}';" 2>/dev/null || echo ERR)"
    if [ "${REM_ROLE}" != "0" ]; then
      echo "❌ CRITIQUE : le rôle résiduel '${BENCH_ROLE}' est toujours présent après tentative de nettoyage (count=${REM_ROLE})." >&2
    else
      echo "  ✓ Rôle ${BENCH_ROLE} créé par cette exécution supprimé et vérifié absent (count=0)." >&2
    fi
  fi

  if [ -d "${WORK_TMP}" ]; then
    rm -rf "${WORK_TMP}"
  fi
  exit "${rc}"
}
trap cleanup_on_exit EXIT INT TERM

# ── 3. VÉRIFICATION INTÉGRITÉ SAUVEGARDE (LECTURE SEULE) ──────────────────────
echo "=== 1. Vérification SHA-256 de la sauvegarde de référence (${BACKUP_DIR}) ==="
(cd "${BACKUP_DIR}" && sha256sum -c SHA256SUMS)

DUMP_FILE="$(find "${BACKUP_DIR}" -maxdepth 1 -name '*.dump' | head -n 1 || true)"
if [ -z "${DUMP_FILE}" ] || [ ! -s "${DUMP_FILE}" ]; then
  echo "❌ Fichier .dump introuvable dans ${BACKUP_DIR}" >&2
  exit 1
fi
pg_restore --list "${DUMP_FILE}" >/dev/null

# ── 4. MOT DE PASSE SYNTHÉTIQUE (SILENCIEUX, HORS HISTORIQUE SHELL) ──────────
if [ -n "${PASSWORD_FILE}" ]; then
  if [ ! -f "${PASSWORD_FILE}" ]; then
    echo "❌ Fichier mot de passe introuvable : ${PASSWORD_FILE}" >&2
    exit 2
  fi
  BENCH_TEST_PW="$(tr -d '\r\n' < "${PASSWORD_FILE}")"
else
  read -r -s -p "Mot de passe dédié aux comptes synthétiques scodi_bench (>= 12 chars) : " BENCH_TEST_PW
  echo ""
fi
if [ "${#BENCH_TEST_PW}" -lt 12 ]; then
  echo "❌ Mot de passe synthétique trop court (< 12 caractères)." >&2
  exit 2
fi

# ── 5. DÉPLOIEMENT DU CODE BENCH DANS /opt/scodi-bench/app ───────────────────
CURRENT_PHASE="deploy_app"
echo "=== 2. Préparation isolée de ${BENCH_APP_DIR} (ne touche pas /opt/scodi) ==="

mkdir -p "${BENCH_BASE}" "${BENCH_APP_DIR}" "${BENCH_ENV_DIR}" "${BENCH_UPLOADS}" "${BENCH_APP_DIR}/logs"
rsync -a --delete --exclude='.git' --exclude='.env' --exclude='server/.env' --exclude='serviceAccountKey.json' --exclude='uploads' --exclude='logs' \
  "${SOURCE_DIR}/" "${BENCH_APP_DIR}/"
rm -f "${BENCH_APP_DIR}/serviceAccountKey.json" "${BENCH_APP_DIR}/server/serviceAccountKey.json"

# Vérification canonique stricte avant suppression de ${BENCH_APP_DIR}/uploads (symlink ou répertoire réel)
CANON_APP_DIR="$(realpath -e "${BENCH_APP_DIR}")"
if [ "${CANON_APP_DIR}" != "${BENCH_APP_DIR}" ]; then
  echo "❌ REFUS : chemin canonique inattendu pour ${BENCH_APP_DIR} (${CANON_APP_DIR})" >&2
  exit 1
fi
UPLOADS_LINK_PATH="${BENCH_APP_DIR}/uploads"
if [ -L "${UPLOADS_LINK_PATH}" ]; then
  rm -f "${UPLOADS_LINK_PATH}"
elif [ -d "${UPLOADS_LINK_PATH}" ]; then
  CANON_UPLOADS_DIR="$(realpath -e "${UPLOADS_LINK_PATH}")"
  if [[ "${CANON_UPLOADS_DIR}" != "${BENCH_APP_DIR}/"* ]]; then
    echo "❌ REFUS : ${UPLOADS_LINK_PATH} pointe hors de ${BENCH_APP_DIR} (${CANON_UPLOADS_DIR})" >&2
    exit 1
  fi
  rm -rf "${UPLOADS_LINK_PATH}"
elif [ -e "${UPLOADS_LINK_PATH}" ]; then
  CANON_UPLOADS_PARENT="$(realpath -e "$(dirname "${UPLOADS_LINK_PATH}")")"
  if [ "${CANON_UPLOADS_PARENT}" != "${BENCH_APP_DIR}" ]; then
    echo "❌ REFUS : parent inattendu pour ${UPLOADS_LINK_PATH} (${CANON_UPLOADS_PARENT})" >&2
    exit 1
  fi
  rm -f "${UPLOADS_LINK_PATH}"
fi
ln -sfn "${BENCH_UPLOADS}" "${UPLOADS_LINK_PATH}"
if [ "$(readlink -f "${UPLOADS_LINK_PATH}")" != "${BENCH_UPLOADS}" ]; then
  echo "❌ ÉCHEC : le lien ${UPLOADS_LINK_PATH} ne pointe pas vers ${BENCH_UPLOADS}" >&2
  exit 1
fi

chown -R scodi:scodi "${BENCH_BASE}" /var/lib/scodi-bench
chmod 750 "${BENCH_BASE}" "${BENCH_APP_DIR}" "${BENCH_ENV_DIR}" /var/lib/scodi-bench "${BENCH_UPLOADS}" "${BENCH_APP_DIR}/logs"

if [ ! -f "${BENCH_APP_DIR}/dist/server/index.js" ]; then
  echo "=== 2b. Build non-root (utilisateur scodi) dans ${BENCH_APP_DIR} ==="
  runuser -u scodi -- bash -euo pipefail -c "
    cd '${BENCH_APP_DIR}'
    npm ci
    npm run build:shared
    npm run build:server
  "
fi

# ── 6. GÉNÉRATION DES SECRETS BENCH JETABLES & FICHIER .ENV ISOLÉ ────────────
CURRENT_PHASE="write_env"
echo "=== 3. Génération des secrets jetables & ${BENCH_ENV_FILE} (0 service externe) ==="
PG_BENCH_PASS="$(openssl rand -hex 24)"
SESS_BENCH_SECRET="$(openssl rand -hex 32)"
JWT_BENCH_SECRET="$(openssl rand -hex 32)"

cat > "${BENCH_ENV_FILE}" <<EOF
# Sandbox de benchmark isolée SYSCoDi (secrets jetables dédiés scodi_bench)
SCODI_ENV=preprod
NODE_ENV=production
HOST=127.0.0.1
PORT=${BENCH_PORT}

DATABASE_URL=postgresql://${BENCH_ROLE}:${PG_BENCH_PASS}@127.0.0.1:5432/${BENCH_DB}
DB_POOL_MAX=20

SESSION_SECRET=${SESS_BENCH_SECRET}
JWT_SECRET=${JWT_BENCH_SECRET}
SESSION_COOKIE_SAMESITE=lax
SESSION_MAX_AGE_MS=2592000000
ALLOW_INSECURE_COOKIES=true

FRONTEND_URL=http://127.0.0.1:${BENCH_PORT}
CORS_ORIGIN=http://127.0.0.1:${BENCH_PORT}
STORAGE_PATH=${BENCH_UPLOADS}
DISABLE_APP_COMPRESSION=false
ENABLE_APP_COMPRESSION=false
SEED_REFOREST_ADMIN=false

# Désactivation absolue de tous les services externes
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_EMAIL=
SMTP_HOST=
SMTP_PORT=
SMTP_USER=
SMTP_PASS=
SMTP_FROM=
SUPPORT_EMAIL_TO=
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
REDIS_URL=
EOF
chown root:scodi "${BENCH_ENV_FILE}"
chmod 640 "${BENCH_ENV_FILE}"

# ── 7. RÔLE POSTGRESQL CLOISONNÉ + BASE scodi_bench (0 MODIF SUR scodi_prod) ─
CURRENT_PHASE="role_setup"
echo "=== 4. Création du rôle ${BENCH_ROLE} (CONNECTION LIMIT 25) & base ${BENCH_DB} (0 modif scodi_prod) ==="
ROLE_SQL_FILE="${WORK_TMP}/role_setup.sql"
cat > "${ROLE_SQL_FILE}" <<SQL
DO \$\$
BEGIN
  EXECUTE format(
    'CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT CONNECTION LIMIT 25 PASSWORD %L',
    '${BENCH_ROLE}', '${PG_BENCH_PASS}'
  );
END \$\$;

-- Paramètres appliqués EXCLUSIVEMENT au rôle bench (0 modification globale postgresql.conf, 0 modif scodi_prod)
ALTER ROLE "${BENCH_ROLE}" SET statement_timeout = '15s';
ALTER ROLE "${BENCH_ROLE}" SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE "${BENCH_ROLE}" SET lock_timeout = '5s';
ALTER ROLE "${BENCH_ROLE}" SET max_parallel_workers_per_gather = 0;
ALTER ROLE "${BENCH_ROLE}" SET work_mem = '4MB';
SQL
unset PG_BENCH_PASS SESS_BENCH_SECRET JWT_BENCH_SECRET
chown postgres:postgres "${ROLE_SQL_FILE}"
chmod 600 "${ROLE_SQL_FILE}"

sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -v ON_ERROR_STOP=1 -f "${ROLE_SQL_FILE}"
CREATED_ROLE_BY_THIS_RUN=1

CURRENT_PHASE="db_create"
sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${BENCH_DB}\" ENCODING 'UTF8' OWNER \"${BENCH_ROLE}\" CONNECTION LIMIT 30;"
CREATED_DB_BY_THIS_RUN=1
sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${BENCH_DB}" -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS postgis; CREATE EXTENSION IF NOT EXISTS unaccent;"

CURRENT_PHASE="db_restore"
RESTORE_STARTED=1
echo "=== 5. Restauration dans ${BENCH_DB} depuis ${DUMP_FILE} (lecture seule du dump) ==="
sudo -u postgres env -i PATH=/usr/bin:/bin pg_restore -d "${BENCH_DB}" --no-owner --no-privileges --exit-on-error < "${DUMP_FILE}"
sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${BENCH_DB}" -v ON_ERROR_STOP=1 -c "
  GRANT USAGE, CREATE ON SCHEMA public TO \"${BENCH_ROLE}\";
  GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO \"${BENCH_ROLE}\";
  GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO \"${BENCH_ROLE}\";
"

# ── 8. HASH BCRYPT + ANONYMISATION + SEEDING SYNTHÉTIQUE ─────────────────────
echo "=== 6. Hachage mot de passe synthétique (RAM tmpfs, hors ligne de commande ps) ==="
BENCH_PW_HASH="$(cd "${BENCH_APP_DIR}" && printf '%s' "${BENCH_TEST_PW}" | node --input-type=module -e "
  const fs = await import('node:fs');
  const pw = fs.readFileSync(0, 'utf8');
  const { hashPassword } = await import('./dist/server/lib/passwordHash.js');
  process.stdout.write(await hashPassword(pw, 10));
")"
unset BENCH_TEST_PW

PSQL_VARS_FILE="${WORK_TMP}/vars.sql"
{
  printf "\\set scodi_env 'preprod'\n"
  printf "\\set preprod_pw_hash '%s'\n" "${BENCH_PW_HASH}"
  printf "\\set seed_value '%s'\n" "${SEED_VALUE}"
} > "${PSQL_VARS_FILE}"
unset BENCH_PW_HASH
chown postgres:postgres "${PSQL_VARS_FILE}"
chmod 600 "${PSQL_VARS_FILE}"

CURRENT_PHASE="anonymize"
echo "=== 7. Anonymisation stricte de ${BENCH_DB} ==="
sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${BENCH_DB}" -v ON_ERROR_STOP=1 \
  -f "${PSQL_VARS_FILE}" \
  -f "${MONITOR_DIR}/anonymize-preprod.sql"
ANON_COMPLETED=1

CURRENT_PHASE="seed"
echo "=== 8. Seeding synthétique reproductible dans ${BENCH_DB} (2k/2k/3k/20k/5k/50k) ==="
sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${BENCH_DB}" -v ON_ERROR_STOP=1 \
  -f "${PSQL_VARS_FILE}" \
  -f "${MONITOR_DIR}/seed-preprod-synthetic.sql"

sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${BENCH_DB}" -v ON_ERROR_STOP=1 -c "
  GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO \"${BENCH_ROLE}\";
  GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO \"${BENCH_ROLE}\";
"
SEED_COMPLETED=1

# ── 9. CRÉATION DE L'UNITÉ SYSTEMD BORNÉE (CGROUPS + eBPF LOCALHOST UNIQUEMENT) ─
CURRENT_PHASE="systemd_install"
echo "=== 9. Installation de ${BENCH_UNIT} (quotas Node.js + IPAddressDeny=any) ==="
# Détecter dynamiquement le périphérique bloc racine (ex. /dev/sda) sans le coder en dur à l'aveugle
ROOT_DISK_DEV="$(lsblk -no PKNAME "$(findmnt -no SOURCE /)" 2>/dev/null | head -n 1 || true)"
IO_BW_LINES=""
if [ -n "${ROOT_DISK_DEV}" ] && [ -b "/dev/${ROOT_DISK_DEV}" ]; then
  IO_BW_LINES=$(cat <<IOEOF
IOReadBandwidthMax=/dev/${ROOT_DISK_DEV} 80M
IOWriteBandwidthMax=/dev/${ROOT_DISK_DEV} 80M
IOEOF
)
fi

cat > "${BENCH_UNIT}" <<EOF
[Unit]
Description=SYSCoDi Benchmark Sandbox ISOLÉE (scodi_bench - 127.0.0.1:${BENCH_PORT})
After=network-online.target postgresql.service

[Service]
Type=simple
User=scodi
Group=scodi
WorkingDirectory=${BENCH_APP_DIR}
EnvironmentFile=${BENCH_ENV_FILE}
ExecStart=/usr/bin/node ${BENCH_APP_DIR}/dist/server/index.js
Restart=no
TimeoutStopSec=15

# Quotas cgroups v2 sur le processus Node.js bench (NE plafonne PAS PostgreSQL)
CPUQuota=300%
MemoryHigh=3G
MemoryMax=4G
IOWeight=50
${IO_BW_LINES}
TasksMax=512
LimitNOFILE=65535

# Isolation réseau noyau eBPF : uniquement localhost (0 sortie Internet/SMTP/FCM/WebPush)
IPAddressDeny=any
IPAddressAllow=localhost

# Durcissement système
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
ReadWritePaths=${BENCH_UPLOADS} ${BENCH_APP_DIR}/logs

StandardOutput=journal
StandardError=journal
SyslogIdentifier=${BENCH_SERVICE}

[Install]
WantedBy=multi-user.target
EOF
CREATED_UNIT_FILE_BY_THIS_RUN=1

# Recharge UNIQUEMENT le descripteur systemd (NE redémarre aucun service de production)
systemctl daemon-reload
RELOADED_UNIT_BY_THIS_RUN=1
if systemctl is-failed --quiet "${BENCH_SERVICE}" 2>/dev/null; then
  if ! pgrep -f "${BENCH_APP_DIR}/dist/server/index.js" >/dev/null 2>&1; then
    systemctl reset-failed "${BENCH_SERVICE}"
  fi
fi
CURRENT_PHASE="systemd_start"
systemctl start "${BENCH_SERVICE}"
SERVICE_STARTED=1
sleep 2

CURRENT_PHASE="healthcheck"
echo "=== 10. Contrôle santé sandbox & non-impact production ==="
BENCH_HTTP="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${BENCH_PORT}/api/v1/health" || echo 000)"
PROD_HTTP_AFTER="$(curl -s -o /dev/null -w '%{http_code}' "${PROD_HEALTH_URL}" || echo 000)"
echo "  Sandbox http://127.0.0.1:${BENCH_PORT}/api/v1/health : HTTP ${BENCH_HTTP}"
echo "  Production ${PROD_HEALTH_URL} : HTTP ${PROD_HTTP_AFTER}"

if [ "${BENCH_HTTP}" != "200" ] || [ "${PROD_HTTP_AFTER}" != "200" ]; then
  echo "❌ Échec de vérification santé - exécutez destroy-scodi-bench.sh" >&2
  exit 1
fi

CURRENT_PHASE="completed"
echo "✅ Sandbox scodi_bench prête. Exécutez maintenant verify-bench-isolation.sh AVANT tout test k6."
