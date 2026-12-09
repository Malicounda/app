#!/usr/bin/env bash
# ==============================================================================
# SCODI Lot 6D4 - Sauvegarde quotidienne automatisée (PostgreSQL + Uploads + Config)
# Ne jamais exécuter en dehors du serveur cible autorisé.
# ==============================================================================
set -euo pipefail
umask 077
if [ "$(id -u)" -eq 0 ] && [ -z "${PGPASSFILE:-}" ] && [ -f /root/.pgpass ]; then
  export PGPASSFILE="/root/.pgpass"
fi

BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/scodi}"
PG_DATABASE="${PG_DATABASE:-scodi_prod}"
PG_USER="${PG_USER:-scodi_app}"
PG_HOST="${PG_HOST:-127.0.0.1}"
PG_PORT="${PG_PORT:-5432}"
UPLOADS_DIR="${STORAGE_PATH:-/var/lib/scodi/uploads}"
ENV_FILE_SRC="${ENV_FILE_SRC:-/etc/scodi/scodi.env}"
NGINX_CONF_SRC="${NGINX_CONF_SRC:-/etc/nginx/sites-available/scodi.conf}"
SYSTEMD_UNIT_SRC="${SYSTEMD_UNIT_SRC:-/etc/systemd/system/scodi-api.service}"
REMOTE_SYNC_TARGET="${REMOTE_SYNC_TARGET:-}" # ex: rclone crypt ou bucket OVH chiffré

DAILY_RETENTION_DAYS="${DAILY_RETENTION_DAYS:-7}"
WEEKLY_RETENTION_COUNT="${WEEKLY_RETENTION_COUNT:-4}"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DAY_OF_WEEK="$(date -u +%u)" # 7 = dimanche

DAILY_DIR="${BACKUP_ROOT}/daily/${TIMESTAMP}"
WEEKLY_DIR="${BACKUP_ROOT}/weekly"
mkdir -p "${DAILY_DIR}" "${WEEKLY_DIR}"
chmod 700 "${BACKUP_ROOT}" "${BACKUP_ROOT}/daily" "${WEEKLY_DIR}"

echo "[$(date -u +%FT%TZ)] Démarrage sauvegarde SCODI (${TIMESTAMP})..."

# 1. Sauvegarde PostgreSQL format custom compressé
PG_DUMP_FILE="${DAILY_DIR}/${PG_DATABASE}.dump"
pg_dump --host="${PG_HOST}" --port="${PG_PORT}" --username="${PG_USER}" \
  --format=custom --compress=9 --file="${PG_DUMP_FILE}" "${PG_DATABASE}"

# Contrôle d'intégrité immédiat du dump
pg_restore --list "${PG_DUMP_FILE}" >/dev/null
test -s "${PG_DUMP_FILE}"

# 2. Sauvegarde des pièces jointes (/var/lib/scodi/uploads)
UPLOADS_ARCHIVE="${DAILY_DIR}/uploads.tar.gz"
if [ -d "${UPLOADS_DIR}" ]; then
  tar -C "$(dirname "${UPLOADS_DIR}")" -czf "${UPLOADS_ARCHIVE}" "$(basename "${UPLOADS_DIR}")"
  tar -tzf "${UPLOADS_ARCHIVE}" >/dev/null
fi

# 3. Sauvegarde des configurations d'infrastructure (secrets masqués dans la copie config)
CONFIG_DIR="${DAILY_DIR}/config"
mkdir -p "${CONFIG_DIR}"
[ -f "${NGINX_CONF_SRC}" ] && cp "${NGINX_CONF_SRC}" "${CONFIG_DIR}/"
[ -f "${SYSTEMD_UNIT_SRC}" ] && cp "${SYSTEMD_UNIT_SRC}" "${CONFIG_DIR}/"
if [ -f "${ENV_FILE_SRC}" ]; then
  # Exclure toutes les valeurs de variables d'environnement (noms uniquement)
  sed -E 's/^([[:space:]]*(export[[:space:]]+)?[A-Za-z0-9_]+=).*/\1<REDACTED>/' "${ENV_FILE_SRC}" > "${CONFIG_DIR}/scodi.env.keys"
fi

# 4. Sommes de vérification SHA-256 (dump, uploads ET config/) + permissions strictes
(
  cd "${DAILY_DIR}"
  find . -type f ! -name 'SHA256SUMS' -print0 | LC_ALL=C sort -z | xargs -0 sha256sum > SHA256SUMS
)
find "${DAILY_DIR}" -type d -exec chmod 700 {} +
find "${DAILY_DIR}" -type f -exec chmod 600 {} +

# 5. Copie hebdomadaire (le dimanche)
if [ "${DAY_OF_WEEK}" = "7" ]; then
  WEEKLY_ARCHIVE="${WEEKLY_DIR}/scodi-weekly-${TIMESTAMP}.tar.gz"
  tar -C "${BACKUP_ROOT}/daily" -czf "${WEEKLY_ARCHIVE}" "${TIMESTAMP}"
  sha256sum "${WEEKLY_ARCHIVE}" > "${WEEKLY_ARCHIVE}.sha256"
  chmod 600 "${WEEKLY_ARCHIVE}" "${WEEKLY_ARCHIVE}.sha256"
fi

# 6. Copie externe chiffrée (si configurée)
if [ -n "${REMOTE_SYNC_TARGET}" ] && command -v rclone >/dev/null 2>&1; then
  rclone copy "${DAILY_DIR}" "${REMOTE_SYNC_TARGET}/daily/${TIMESTAMP}" --quiet
fi

# 7. Rétention bornée (7 quotidiennes, 4 hebdomadaires)
find "${BACKUP_ROOT}/daily" -mindepth 1 -maxdepth 1 -type d -mtime +"${DAILY_RETENTION_DAYS}" -exec rm -rf {} +
find "${WEEKLY_DIR}" -maxdepth 1 -type f -name 'scodi-weekly-*.tar.gz' -printf '%T@ %p\n' 2>/dev/null \
  | sort -rn \
  | tail -n +"$((WEEKLY_RETENTION_COUNT + 1))" \
  | cut -d' ' -f2- \
  | xargs -r -I{} rm -f "{}" "{}.sha256"

echo "[$(date -u +%FT%TZ)] ✅ Sauvegarde validée dans ${DAILY_DIR}"
