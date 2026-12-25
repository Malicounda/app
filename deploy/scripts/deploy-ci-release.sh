#!/usr/bin/env bash
# ==============================================================================
# SCoDi - Déploiement CI/CD versionné, sauvegarde pré-déploiement, health check,
# surveillance HTTP 5xx (> 2 %) et rollback automatique.
# Usage :
#   ./deploy-ci-release.sh deploy-artifact /tmp/scodi-release-<TAG>.tar.gz
#   ./deploy-ci-release.sh rollback
# ==============================================================================
set -euo pipefail

ACTION="${1:-deploy-artifact}"
TARGET_OR_PATH="${2:-}"
ARTIFACT_PATH="${3:-}"

# Support du mode cible fixe pour sudo moindre privilège :
#   deploy-artifact-target <staging|production> /tmp/scodi-release-<TAG>.tar.gz
if [ "${ACTION}" = "deploy-artifact-target" ]; then
  ACTION="deploy-artifact"
  if [ "${TARGET_OR_PATH}" = "staging" ]; then
    BASE_DIR="/opt/scodi-bench"
    UPLOADS_DIR="/var/lib/scodi-bench/uploads"
    SERVICE_NAME="scodi-bench"
    HEALTH_URL="http://127.0.0.1:3001/api/v1/health"
    FALLBACK_HEALTH_URL=""
    PRE_DEPLOY_BACKUP="false"
    WINDOW_SECONDS="${WINDOW_SECONDS:-30}"
    NGINX_ACCESS_LOG="/var/log/nginx/scodi-staging.access.log"
  elif [ "${TARGET_OR_PATH}" = "production" ]; then
    BASE_DIR="/opt/scodi"
    UPLOADS_DIR="/var/lib/scodi/uploads"
    SERVICE_NAME="scodi-api"
    HEALTH_URL="http://127.0.0.1:3000/api/v1/health/ready"
    FALLBACK_HEALTH_URL="http://127.0.0.1:3000/api/v1/health"
    PRE_DEPLOY_BACKUP="true"
    WINDOW_SECONDS="${WINDOW_SECONDS:-60}"
    NGINX_ACCESS_LOG="/var/log/nginx/scodi_access.log"
  else
    echo "❌ Cible invalide : ${TARGET_OR_PATH} (attendu: staging | production)" >&2
    exit 2
  fi
else
  ARTIFACT_PATH="${TARGET_OR_PATH}"
fi

BASE_DIR="${BASE_DIR:-/opt/scodi}"
RELEASES_DIR="${BASE_DIR}/releases"
CURRENT_LINK="${BASE_DIR}/current"
APP_USER="${APP_USER:-scodi}"
APP_GROUP="${APP_GROUP:-scodi}"
UPLOADS_DIR="${UPLOADS_DIR:-${STORAGE_PATH:-/var/lib/scodi/uploads}}"
SERVICE_NAME="${SERVICE_NAME:-scodi-api}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/api/v1/health}"
FALLBACK_HEALTH_URL="${FALLBACK_HEALTH_URL:-}"
KEEP_RELEASES="${KEEP_RELEASES:-5}"
PRE_DEPLOY_BACKUP="${PRE_DEPLOY_BACKUP:-true}"
WATCH_5XX="${WATCH_5XX:-true}"
WINDOW_SECONDS="${WINDOW_SECONDS:-60}"
MIN_REQUESTS="${MIN_REQUESTS:-20}"
MAX_5XX_PERCENT="${MAX_5XX_PERCENT:-2.0}"
NGINX_ACCESS_LOG="${NGINX_ACCESS_LOG:-/var/log/nginx/scodi_access.log}"
LOCK_FILE="/tmp/scodi-deploy-${SERVICE_NAME}.lock"

exec 9>"${LOCK_FILE}"
if ! flock -n 9; then
  echo "❌ Un autre déploiement pour ${SERVICE_NAME} est déjà en cours." >&2
  exit 1
fi

run_sudo() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  else
    sudo -n "$@"
  fi
}

restart_service() {
  run_sudo systemctl restart "${SERVICE_NAME}"
  if [ "${SERVICE_NAME}" = "scodi-api" ] && systemctl list-unit-files scodi-worker.service >/dev/null 2>&1; then
    run_sudo systemctl try-restart scodi-worker.service || true
  fi
}

verify_health() {
  local ok=0
  for i in 1 2 3 4 5 6 7 8 9 10; do
    if curl -fsS --max-time 4 "${HEALTH_URL}" >/dev/null 2>&1; then
      echo "✅ Readiness/Health OK (${HEALTH_URL})"
      ok=1
      break
    fi
    if [ -n "${FALLBACK_HEALTH_URL}" ] && curl -fsS --max-time 4 "${FALLBACK_HEALTH_URL}" >/dev/null 2>&1; then
      echo "⚠️ ${HEALTH_URL} indisponible, fallback ${FALLBACK_HEALTH_URL} répond 200 (vérifier /ready)"
    fi
    sleep 2
  done
  if [ "${ok}" -ne 1 ]; then
    echo "❌ Échec du health check (${HEALTH_URL})" >&2
    return 1
  fi
  return 0
}

do_rollback() {
  local reason="${1:-manual-or-health-failure}"
  local current_target
  current_target="$(readlink -f "${CURRENT_LINK}" 2>/dev/null || true)"
  local prev_release
  prev_release="$(
    find "${RELEASES_DIR}" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' 2>/dev/null \
      | sort -rn \
      | cut -d' ' -f2- \
      | grep -Fvx "${current_target}" \
      | head -n 1 \
      || true
  )"
  if [ -z "${prev_release}" ] || [ ! -d "${prev_release}" ]; then
    echo "❌ Aucune release précédente disponible pour rollback (raison=${reason})." >&2
    return 1
  fi

  echo "↩️  Rollback automatique vers ${prev_release} (raison=${reason})..."
  ln -sfn "${prev_release}" "${CURRENT_LINK}"
  if [ "$(id -u)" -eq 0 ]; then
    chown -h "${APP_USER}:${APP_GROUP}" "${CURRENT_LINK}"
  fi
  restart_service
  sleep 2
  verify_health
  echo "✅ Rollback effectué avec succès vers ${prev_release}."
}

if [ "${ACTION}" = "rollback" ]; then
  do_rollback "explicit-rollback"
  exit 0
fi

if [ "${ACTION}" != "deploy-artifact" ] || [ -z "${ARTIFACT_PATH}" ] || [ ! -f "${ARTIFACT_PATH}" ]; then
  echo "Usage: $0 deploy-artifact <TARBALL_PATH> | rollback" >&2
  exit 2
fi

if [ ! -f "${ARTIFACT_PATH}.sha256" ]; then
  echo "❌ Fichier de contrôle SHA-256 manquant : ${ARTIFACT_PATH}.sha256" >&2
  exit 1
fi
echo "=== 1. Vérification intégrité SHA-256 de l'artefact ==="
(cd "$(dirname "${ARTIFACT_PATH}")" && sha256sum -c "$(basename "${ARTIFACT_PATH}.sha256")")

if [ "${PRE_DEPLOY_BACKUP}" = "true" ]; then
  echo "=== 2. Sauvegarde PostgreSQL pré-déploiement obligatoire ==="
  run_sudo /opt/scodi/ops/scodi-pg-backup.sh
fi

PREV_TARGET="$(readlink -f "${CURRENT_LINK}" 2>/dev/null || true)"
BASENAME_TAG="$(basename "${ARTIFACT_PATH}" .tar.gz)"
BASENAME_TAG="${BASENAME_TAG#scodi-release-}"
RELEASE_DIR="${RELEASES_DIR}/${BASENAME_TAG}"

echo "=== 3. Extraction release versionnée : ${RELEASE_DIR} ==="
mkdir -p "${RELEASES_DIR}" "${RELEASE_DIR}"
if [ "$(id -u)" -eq 0 ]; then
  chown "${APP_USER}:${APP_GROUP}" "${RELEASES_DIR}"
  chmod 750 "${RELEASES_DIR}"
fi
tar -xzf "${ARTIFACT_PATH}" -C "${RELEASE_DIR}"
mkdir -p "${RELEASE_DIR}/logs" "${UPLOADS_DIR}"

if [ "$(id -u)" -eq 0 ]; then
  chown -R "${APP_USER}:${APP_GROUP}" "${RELEASE_DIR}"
fi

# Préserver ou installer les dépendances production sous APP_USER (jamais root)
if [ -d "${RELEASE_DIR}/node_modules" ]; then
  echo "Dependances node_modules déjà incluses dans l'artefact."
else
  echo "Installation npm ci --omit=dev dans ${RELEASE_DIR} sous ${APP_USER}..."
  if [ "$(id -u)" -eq 0 ]; then
    runuser -u "${APP_USER}" -- bash -lc "cd '${RELEASE_DIR}' && npm ci --omit=dev --ignore-scripts=false"
  else
    (cd "${RELEASE_DIR}" && npm ci --omit=dev --ignore-scripts=false)
  fi
fi

rm -rf "${RELEASE_DIR}/uploads"
ln -sfn "${UPLOADS_DIR}" "${RELEASE_DIR}/uploads"
chmod 750 "${RELEASE_DIR}" "${RELEASE_DIR}/logs"

if [ "$(id -u)" -eq 0 ]; then
  chown -R "${APP_USER}:${APP_GROUP}" "${RELEASE_DIR}"
fi

echo "=== 4. Bascule atomique du lien courant & redémarrage ${SERVICE_NAME} ==="
DEPLOY_START_EPOCH="$(date -u +%s)"
ln -sfn "${RELEASE_DIR}" "${CURRENT_LINK}"
if [ "$(id -u)" -eq 0 ]; then
  chown -h "${APP_USER}:${APP_GROUP}" "${CURRENT_LINK}"
fi
restart_service

if ! verify_health; then
  echo "🚨 Health check post-déploiement en échec -> rollback immédiat !" >&2
  do_rollback "health-check-failed"
  exit 1
fi

if [ "${WATCH_5XX}" = "true" ] && [ -x /opt/scodi/ops/check-5xx-and-rollback.sh ]; then
  echo "=== 5. Fenêtre de surveillance HTTP 5xx (${WINDOW_SECONDS}s, seuil > ${MAX_5XX_PERCENT}% sur >= ${MIN_REQUESTS} req) ==="
  if ! WINDOW_SECONDS="${WINDOW_SECONDS}" \
       MIN_REQUESTS="${MIN_REQUESTS}" \
       MAX_5XX_PERCENT="${MAX_5XX_PERCENT}" \
       NGINX_ACCESS_LOG="${NGINX_ACCESS_LOG}" \
       HEALTH_URL="${HEALTH_URL}" \
       START_EPOCH="${DEPLOY_START_EPOCH}" \
       /opt/scodi/ops/check-5xx-and-rollback.sh; then
    echo "🚨 Seuil HTTP 5xx dépassé ou santé dégradée -> rollback automatique !" >&2
    do_rollback "5xx-threshold-exceeded"
    exit 1
  fi
fi

# Nettoyage des archives temporaires et rétention N releases
rm -f "${ARTIFACT_PATH}" "${ARTIFACT_PATH}.sha256"
find "${RELEASES_DIR}" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' 2>/dev/null \
  | sort -rn \
  | tail -n +"$((KEEP_RELEASES + 1))" \
  | cut -d' ' -f2- \
  | xargs -r rm -rf

echo "🚀 Déploiement terminé avec succès : ${RELEASE_DIR} (précédente=${PREV_TARGET:-aucune})"
