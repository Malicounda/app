#!/usr/bin/env bash
# ==============================================================================
# SCoDi — Provisionnement d'un compte SSH CI/CD dédié à privilèges minimaux
# À exécuter MANUELLEMENT en root sur le VPS uniquement après approbation du plan CI/CD.
# Ne crée pas de clé privée sur le serveur : fournir la clé publique CI dédiée.
# ==============================================================================
set -euo pipefail

DEPLOY_USER="${DEPLOY_USER:-scodi-deploy}"
PUBKEY_FILE="${1:-}"

if [ "$(id -u)" -ne 0 ]; then
  echo "❌ Ce script doit être exécuté en root." >&2
  exit 1
fi

if [ -z "${PUBKEY_FILE}" ] || [ ! -f "${PUBKEY_FILE}" ]; then
  echo "Usage: sudo $0 /chemin/vers/id_ed25519_scodi_ci.pub" >&2
  exit 2
fi

if ! id "${DEPLOY_USER}" >/dev/null 2>&1; then
  useradd --system --create-home --home-dir "/home/${DEPLOY_USER}" --shell /bin/bash "${DEPLOY_USER}"
fi

usermod -a -G scodi "${DEPLOY_USER}"
install -d -m 700 -o "${DEPLOY_USER}" -g "${DEPLOY_USER}" "/home/${DEPLOY_USER}/.ssh"

PUBKEY_CONTENT="$(cat "${PUBKEY_FILE}")"
AUTH_LINE="no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty ${PUBKEY_CONTENT}"
printf '%s\n' "${AUTH_LINE}" > "/home/${DEPLOY_USER}/.ssh/authorized_keys"
chmod 600 "/home/${DEPLOY_USER}/.ssh/authorized_keys"
chown "${DEPLOY_USER}:${DEPLOY_USER}" "/home/${DEPLOY_USER}/.ssh/authorized_keys"

# S'assurer que les scripts opérationnels appartiennent à root et ne sont pas modifiables par scodi-deploy
chown root:root /opt/scodi/ops/*.sh 2>/dev/null || true
chmod 750 /opt/scodi/ops/*.sh 2>/dev/null || true

cat >/etc/sudoers.d/scodi-deploy <<EOF
Defaults:${DEPLOY_USER} !requiretty
${DEPLOY_USER} ALL=(root) NOPASSWD: /opt/scodi/ops/deploy-ci-release.sh deploy-artifact-target staging /tmp/scodi-release-*.tar.gz, /opt/scodi/ops/deploy-ci-release.sh deploy-artifact-target production /tmp/scodi-release-*.tar.gz, /opt/scodi/ops/deploy-ci-release.sh rollback, /opt/scodi/ops/run-sql-migration.sh staging /tmp/scodi_mig_*.sql /tmp/02_verify_schema.sql true, /opt/scodi/ops/run-sql-migration.sh staging /tmp/scodi_mig_*.sql /tmp/02_verify_schema.sql false, /opt/scodi/ops/run-sql-migration.sh production /tmp/scodi_mig_*.sql /tmp/02_verify_schema.sql true, /opt/scodi/ops/run-sql-migration.sh production /tmp/scodi_mig_*.sql /tmp/02_verify_schema.sql false
EOF
chmod 440 /etc/sudoers.d/scodi-deploy
visudo -cf /etc/sudoers.d/scodi-deploy

echo "✅ Utilisateur ${DEPLOY_USER} configuré avec sudoers restreint et options SSH durcies."
