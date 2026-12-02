#!/usr/bin/env bash
# ==============================================================================
# SCODI Lot 6D4 — Déploiement reproductible par release atomique & rollback
# Source officielle : https://github.com/Malicounda/app.git (branche main)
# Usage :
#   ./deploy-release.sh deploy [<GIT_REF>]
#   ./deploy-release.sh rollback
# Sécurité des privilèges :
#   - git clone, npm ci et les builds (shared, server, client) ne s'exécutent
#     JAMAIS en root : s'ils sont appelés depuis root, ils sont délégués via
#     runuser à BUILD_USER (non privilégié, scodi par défaut).
#   - Si le script est appelé directement sous scodi, seul le redémarrage
#     systemd utilise `sudo -n systemctl restart scodi-api`.
#   - Le rollback applicatif rétablit le binaire N-1 via symlink sans toucher
#     au schéma PostgreSQL (voir ACCOUNTS_BACKUP_ROLLBACK_RUNBOOK.md).
# ==============================================================================
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/Malicounda/app.git}"
APP_USER="${APP_USER:-scodi}"
APP_GROUP="${APP_GROUP:-scodi}"
BUILD_USER="${BUILD_USER:-${APP_USER}}"
BASE_DIR="${BASE_DIR:-/opt/scodi}"
RELEASES_DIR="${BASE_DIR}/releases"
CURRENT_LINK="${BASE_DIR}/current"
UPLOADS_DIR="${STORAGE_PATH:-/var/lib/scodi/uploads}"
SERVICE_NAME="${SERVICE_NAME:-scodi-api}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/api/v1/health}"
KEEP_RELEASES="${KEEP_RELEASES:-2}"

ACTION="${1:-deploy}"
GIT_REF="${2:-main}"

restart_service() {
  if [ "$(id -u)" -eq 0 ]; then
    systemctl restart "${SERVICE_NAME}"
  else
    sudo -n systemctl restart "${SERVICE_NAME}"
  fi
}

verify_health() {
  for i in 1 2 3 4 5; do
    if curl -fsS "${HEALTH_URL}" >/dev/null; then
      echo "✅ Contrôle de santé OK (${HEALTH_URL})"
      return 0
    fi
    if [ "$i" -eq 5 ]; then
      echo "❌ Échec contrôle de santé : rollback applicatif recommandé ($0 rollback)" >&2
      return 1
    fi
    sleep 2
  done
}

run_non_root_build() {
  local work_dir="$1"
  local repo_url="$2"
  local git_ref="$3"

  if [ "$(id -u)" -eq 0 ]; then
    echo "❌ REFUS SÉCURITÉ : git clone, npm ci et les builds ne doivent jamais tourner en root." >&2
    exit 2
  fi

  echo "=== 1. Récupération des sources (${repo_url} @ ${git_ref}) sous $(id -un) ==="
  git clone --depth 1 --branch "${git_ref}" "${repo_url}" "${work_dir}"
  local git_sha
  git_sha="$(git -C "${work_dir}" rev-parse --short HEAD)"
  rm -rf "${work_dir}/.git"

  echo "=== 2. Installation verrouillée & builds (shared, server, client) ==="
  (
    cd "${work_dir}"
    npm ci
    npm run build:shared
    npm run build:server
    cd client && npm run build
  )
  printf '%s\n' "${git_sha}" > "${work_dir}/.build_sha"
}

if [ "${ACTION}" = "rollback" ]; then
  CURRENT_TARGET="$(readlink -f "${CURRENT_LINK}" 2>/dev/null || true)"
  PREV_RELEASE="$(
    find "${RELEASES_DIR}" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' 2>/dev/null \
      | sort -rn \
      | cut -d' ' -f2- \
      | grep -Fvx "${CURRENT_TARGET}" \
      | head -n 1 \
      || true
  )"
  if [ -z "${PREV_RELEASE}" ] || [ ! -d "${PREV_RELEASE}" ]; then
    echo "❌ Aucune release précédente disponible pour rollback." >&2
    exit 1
  fi
  echo "↩️  Rollback applicatif vers : ${PREV_RELEASE}"
  ln -sfn "${PREV_RELEASE}" "${CURRENT_LINK}"
  if [ "$(id -u)" -eq 0 ]; then
    chown -h "${APP_USER}:${APP_GROUP}" "${CURRENT_LINK}"
  fi
  restart_service
  sleep 2
  verify_health
  echo "✅ Rollback applicatif terminé."
  exit 0
fi

# Vérification stricte de l'existence d'un utilisateur de build non-root
if ! id "${BUILD_USER}" >/dev/null 2>&1; then
  echo "❌ Utilisateur de build introuvable : ${BUILD_USER}" >&2
  exit 1
fi
if [ "$(id -u "${BUILD_USER}")" -eq 0 ]; then
  echo "❌ REFUS SÉCURITÉ : BUILD_USER ne peut pas être root." >&2
  exit 2
fi

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TMP_BUILD_PARENT="$(mktemp -d /tmp/scodi_build_XXXXXX)"
TMP_CLONE="${TMP_BUILD_PARENT}/src"
trap 'rm -rf "${TMP_BUILD_PARENT}"' EXIT

if [ "$(id -u)" -eq 0 ]; then
  chown "${BUILD_USER}:${APP_GROUP}" "${TMP_BUILD_PARENT}"
  chmod 750 "${TMP_BUILD_PARENT}"
  runuser -u "${BUILD_USER}" -- env \
    HOME="/opt/${BUILD_USER}" \
    VITE_API_BASE_URL="${VITE_API_BASE_URL:-}" \
    VITE_OTA_BASE_URL="${VITE_OTA_BASE_URL:-}" \
    bash -euo pipefail -c "$(declare -f run_non_root_build); run_non_root_build \"\$1\" \"\$2\" \"\$3\"" _ "${TMP_CLONE}" "${REPO_URL}" "${GIT_REF}"
else
  if [ "$(id -un)" != "${BUILD_USER}" ]; then
    echo "❌ Exécuter ce script en tant que '${BUILD_USER}' ou via root avec délégation vers '${BUILD_USER}'." >&2
    exit 2
  fi
  run_non_root_build "${TMP_CLONE}" "${REPO_URL}" "${GIT_REF}"
fi

GIT_SHA="$(cat "${TMP_CLONE}/.build_sha")"
rm -f "${TMP_CLONE}/.build_sha"
RELEASE_DIR="${RELEASES_DIR}/${TIMESTAMP}-${GIT_SHA}"

echo "=== 3. Préparation de la release ${RELEASE_DIR} et permissions ==="
mkdir -p "${RELEASES_DIR}" "${UPLOADS_DIR}" "${RELEASE_DIR}"
cp -a "${TMP_CLONE}/." "${RELEASE_DIR}/"
mkdir -p "${RELEASE_DIR}/logs"
echo "repo=${REPO_URL} ref=${GIT_REF} sha=${GIT_SHA} built_at=${TIMESTAMP} build_user=${BUILD_USER}" > "${RELEASE_DIR}/RELEASE_META"

# Externalisation stricte des pièces jointes hors release
rm -rf "${RELEASE_DIR}/uploads"
ln -sfn "${UPLOADS_DIR}" "${RELEASE_DIR}/uploads"

chmod 750 "${BASE_DIR}" "${RELEASES_DIR}" "${UPLOADS_DIR}" "${RELEASE_DIR}" "${RELEASE_DIR}/logs"
if [ "$(id -u)" -eq 0 ]; then
  chown -R "${APP_USER}:${APP_GROUP}" "${RELEASE_DIR}" "${UPLOADS_DIR}"
  chown "${APP_USER}:${APP_GROUP}" "${BASE_DIR}" "${RELEASES_DIR}"
fi

echo "=== 4. Bascule atomique & redémarrage contrôlé ==="
ln -sfn "${RELEASE_DIR}" "${CURRENT_LINK}"
if [ "$(id -u)" -eq 0 ]; then
  chown -h "${APP_USER}:${APP_GROUP}" "${CURRENT_LINK}"
fi
restart_service
verify_health

# Conservation des N dernières releases
find "${RELEASES_DIR}" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' 2>/dev/null \
  | sort -rn \
  | tail -n +"$((KEEP_RELEASES + 1))" \
  | cut -d' ' -f2- \
  | xargs -r rm -rf
echo "🚀 Release ${TIMESTAMP}-${GIT_SHA} active."
