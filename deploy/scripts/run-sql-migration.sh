#!/usr/bin/env bash
# ==============================================================================
# SCoDi — Exécution contrôlée d'une migration SQL (sauvegarde préalable + vérif)
# Usage :
#   PG_DATABASE=scodi_prod VERIFY_ONLY=false ./run-sql-migration.sh <MIGRATION_SQL> <VERIFY_SQL>
# ==============================================================================
set -euo pipefail

TARGET_DB_ARG="${1:-}"
MIGRATION_SQL="${2:-}"
VERIFY_SQL="${3:-/opt/scodi/current/deploy/sql/02_verify_schema.sql}"
VERIFY_ONLY="${4:-false}"

case "${TARGET_DB_ARG}" in
  staging) PG_DATABASE="scodi_bench" ;;
  production) PG_DATABASE="scodi_prod" ;;
  *)
    echo "❌ Environnement cible refusé : ${TARGET_DB_ARG} (attendu: staging | production)" >&2
    exit 2
    ;;
esac
LOCK_FILE="/tmp/scodi-sql-migration-${PG_DATABASE}.lock"

if [ -z "${MIGRATION_SQL}" ] || [ ! -f "${MIGRATION_SQL}" ]; then
  echo "❌ Fichier de migration introuvable : ${MIGRATION_SQL}" >&2
  exit 1
fi
if [ ! -f "${VERIFY_SQL}" ]; then
  echo "❌ Script de vérification schéma introuvable : ${VERIFY_SQL}" >&2
  exit 1
fi

exec 9>"${LOCK_FILE}"
if ! flock -n 9; then
  echo "❌ Une autre migration SQL est déjà en cours sur ${PG_DATABASE}." >&2
  exit 1
fi

run_sudo() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  else
    sudo -n "$@"
  fi
}

run_psql_postgres() {
  if [ "$(id -u)" -eq 0 ]; then
    runuser -u postgres -- psql "$@"
  else
    sudo -n -u postgres psql "$@"
  fi
}

echo "=== 1. Sauvegarde PostgreSQL préalable obligatoire (${PG_DATABASE}) ==="
if [ "${TARGET_DB_ARG}" = "production" ]; then
  run_sudo /opt/scodi/ops/scodi-pg-backup.sh
else
  STAGING_BKP_DIR="/var/backups/scodi-bench"
  mkdir -p "${STAGING_BKP_DIR}"
  chmod 700 "${STAGING_BKP_DIR}"
  STAGING_DUMP="${STAGING_BKP_DIR}/${PG_DATABASE}-$(date -u +%Y%m%dT%H%M%SZ).dump"
  runuser -u postgres -- pg_dump --format=custom --compress=9 "${PG_DATABASE}" > "${STAGING_DUMP}"
  chmod 600 "${STAGING_DUMP}"
  pg_restore --list "${STAGING_DUMP}" >/dev/null
  test -s "${STAGING_DUMP}"
  find "${STAGING_BKP_DIR}" -maxdepth 1 -type f -name "${PG_DATABASE}-*.dump" -printf '%T@ %p\n' 2>/dev/null \
    | sort -rn | tail -n +4 | cut -d' ' -f2- | xargs -r rm -f
  echo "✅ Sauvegarde staging isolée validée : ${STAGING_DUMP}"
fi

if [ "${VERIFY_ONLY}" = "true" ]; then
  echo "=== 2. Mode VERIFY_ONLY=true : aucune modification SQL appliquée ==="
else
  echo "=== 2. Application contrôlée de $(basename "${MIGRATION_SQL}") sur ${PG_DATABASE} ==="
  run_psql_postgres -d "${PG_DATABASE}" -v ON_ERROR_STOP=1 -f "${MIGRATION_SQL}"
fi

echo "=== 3. Vérification post-migration via $(basename "${VERIFY_SQL}") ==="
run_psql_postgres -d "${PG_DATABASE}" -v ON_ERROR_STOP=1 -f "${VERIFY_SQL}"

echo "✅ Migration et contrôle schéma terminés sur ${PG_DATABASE}."
