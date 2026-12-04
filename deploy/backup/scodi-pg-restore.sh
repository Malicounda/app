#!/usr/bin/env bash
# ==============================================================================
# SCODI Lot 6D4 — Script de test de restauration isolée (base test uniquement)
# GARDE DE SÉCURITÉ : refuse catégoriquement scodi_prod et toute base non test.
# Usage : ./scodi-pg-restore.sh /var/backups/scodi/daily/<TIMESTAMP> [scodi_restore_test]
# ==============================================================================
set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <BACKUP_DIR> [TARGET_TEST_DB]" >&2
  exit 1
fi

BACKUP_DIR="$1"
TARGET_DB="${2:-scodi_restore_test}"
PG_HOST="${PG_HOST:-local}"
PG_PORT="${PG_PORT:-5432}"
PG_ADMIN_USER="${PG_ADMIN_USER:-postgres}"

# Liste blanche stricte : uniquement scodi_restore_test ou *_restore_test
if [ "${TARGET_DB}" = "scodi_prod" ] || [[ ! "${TARGET_DB}" =~ ^scodi_.*restore_test$ ]]; then
  echo "❌ REFUS CRITIQUE : ce script n'est autorisé que sur une base de test (*restore_test). Reçu : '${TARGET_DB}'." >&2
  exit 2
fi

if [ ! -d "${BACKUP_DIR}" ] || [ ! -f "${BACKUP_DIR}/SHA256SUMS" ]; then
  echo "❌ Dossier de sauvegarde ou fichier SHA256SUMS introuvable : ${BACKUP_DIR}" >&2
  exit 1
fi

run_psql() {
  if [ "${PG_HOST}" = "local" ] || [ -z "${PG_HOST}" ]; then
    sudo -u "${PG_ADMIN_USER}" psql -p "${PG_PORT}" "$@"
  else
    psql -h "${PG_HOST}" -p "${PG_PORT}" -U "${PG_ADMIN_USER}" "$@"
  fi
}

run_pg_restore() {
  if [ "${PG_HOST}" = "local" ] || [ -z "${PG_HOST}" ]; then
    sudo -u "${PG_ADMIN_USER}" pg_restore -p "${PG_PORT}" "$@"
  else
    pg_restore -h "${PG_HOST}" -p "${PG_PORT}" -U "${PG_ADMIN_USER}" "$@"
  fi
}

echo "=== 1. Vérification des sommes SHA-256 ==="
(cd "${BACKUP_DIR}" && sha256sum -c SHA256SUMS)

DUMP_FILE="$(find "${BACKUP_DIR}" -maxdepth 1 -name '*.dump' | head -n 1)"
if [ -z "${DUMP_FILE}" ] || [ ! -s "${DUMP_FILE}" ]; then
  echo "❌ Fichier dump PostgreSQL introuvable ou vide." >&2
  exit 1
fi

echo "=== 2. Vérification de l'intégrité du dump ==="
pg_restore --list "${DUMP_FILE}" >/dev/null

RESTORE_UPLOADS_TMP="$(mktemp -d /tmp/scodi_uploads_restore_XXXXXX)"
RESTORE_DUMP_TMP="$(mktemp /tmp/scodi_dump_restore_XXXXXX.dump)"
trap 'rm -rf "${RESTORE_UPLOADS_TMP}" "${RESTORE_DUMP_TMP}"' EXIT
cp "${DUMP_FILE}" "${RESTORE_DUMP_TMP}"
chmod 644 "${RESTORE_DUMP_TMP}"

if [ -f "${BACKUP_DIR}/uploads.tar.gz" ]; then
  echo "=== 3. Vérification et extraction de test des pièces jointes ==="
  tar -tzf "${BACKUP_DIR}/uploads.tar.gz" >/dev/null
  tar -xzf "${BACKUP_DIR}/uploads.tar.gz" -C "${RESTORE_UPLOADS_TMP}"
fi

echo "=== 4. Clôture des sessions éventuelles et recréation isolée de ${TARGET_DB} ==="
run_psql -d postgres -v ON_ERROR_STOP=1 \
  -v target_db="${TARGET_DB}" <<'SQL'
SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE datname = :'target_db'
  AND datname <> 'scodi_prod'
  AND pid <> pg_backend_pid();
SQL
run_psql -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${TARGET_DB}\";"
run_psql -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${TARGET_DB}\" ENCODING 'UTF8';"
run_psql -d "${TARGET_DB}" -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS postgis; CREATE EXTENSION IF NOT EXISTS unaccent;"

run_pg_restore -d "${TARGET_DB}" --no-owner --no-privileges --exit-on-error "${RESTORE_DUMP_TMP}"

echo "=== 5. Contrôle SQL et cohérence des pièces jointes ==="
run_psql -d "${TARGET_DB}" -v ON_ERROR_STOP=1 <<'SQL'
SELECT extname, extversion FROM pg_extension WHERE extname IN ('postgis', 'unaccent');
SELECT count(*)::int AS users_count FROM users;
SELECT count(*)::int AS super_admins_count FROM super_admins;
SELECT count(*)::int AS permits_count FROM permits;
SELECT count(*)::int AS hunters_count FROM hunters;
SELECT count(*)::int AS idempotency_keys_count FROM idempotency_keys;
SELECT count(*)::int AS telemetry_events_count FROM api_telemetry_events;
SELECT count(*)::int AS attachment_blobs_count FROM message_attachment_blobs;
SQL

ATTACHMENTS_COUNT="$(find "${RESTORE_UPLOADS_TMP}" -type f | wc -l)"
CONFIG_COUNT=0
if [ -d "${BACKUP_DIR}/config" ]; then
  CONFIG_COUNT="$(find "${BACKUP_DIR}/config" -type f | wc -l)"
fi
echo "=== 6. Rapport final de restauration ==="
echo "Base test restaurée : ${TARGET_DB}"
echo "Dump vérifié        : ${DUMP_FILE}"
echo "Fichiers PJ extraits: ${ATTACHMENTS_COUNT} (dans ${RESTORE_UPLOADS_TMP}, nettoyé à la sortie)"
echo "Fichiers config     : ${CONFIG_COUNT} vérifiés par SHA256SUMS"
echo "Statut              : ✅ RESTAURATION TEST RÉUSSIE"
