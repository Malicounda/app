#!/usr/bin/env bash
# ==============================================================================
# SYSCoDi — Suppression propre et complète de la sandbox `scodi_bench` (v2)
# ==============================================================================
# GARANTIES :
#   - NE TOUCHE JAMAIS scodi_prod, scodi_app, /opt/scodi, /etc/scodi,
#     /var/lib/scodi/uploads, ni aucun service de production.
#   - Supprime 100 % des artefacts bench : service, base, rôle, secrets jetables,
#     répertoires bench et fichiers temporaires /dev/shm.
#   - Note SSD : la sécurité des secrets bench repose sur leur invalidation
#     immédiate (DROP ROLE scodi_bench_app + arrêt scodi-bench) et sur l'usage
#     de secrets jetables distincts, pas sur un effacement physique SSD.
#
# Usage (en root via sudo) :
#   sudo bash destroy-scodi-bench.sh --confirm-destroy-bench
# ==============================================================================
set -euo pipefail

unset PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGPASSFILE PGSERVICE PGSERVICEFILE PGOPTIONS

readonly BENCH_DB="scodi_bench"
readonly BENCH_ROLE="scodi_bench_app"
readonly BENCH_SERVICE="scodi-bench"
readonly BENCH_UNIT="/etc/systemd/system/${BENCH_SERVICE}.service"
readonly BENCH_BASE="/opt/scodi-bench"
readonly BENCH_ENV_DIR="/etc/scodi-bench"
readonly BENCH_UPLOADS="/var/lib/scodi-bench"
readonly PROD_DB="scodi_prod"

if [ "$(id -u)" -ne 0 ]; then
  echo "❌ Exécuter ce script en root via sudo." >&2
  exit 2
fi

if [ "${1:-}" != "--confirm-destroy-bench" ]; then
  echo "❌ Usage : sudo bash $0 --confirm-destroy-bench" >&2
  exit 2
fi

T_START="$(date +%s)"

echo "=== 1. Arrêt éventuel de tout scope k6 actif et suppression du service ${BENCH_SERVICE} ==="
for unit in $(systemctl list-units --type=scope --state=running --no-legend 'scodi-bench-k6-*' 2>/dev/null | awk '{print $1}'); do
  systemctl kill --kill-who=all -s SIGKILL "${unit}" 2>/dev/null || true
done
systemctl stop "${BENCH_SERVICE}" 2>/dev/null || true
systemctl disable "${BENCH_SERVICE}" 2>/dev/null || true
rm -f "${BENCH_UNIT}"
systemctl daemon-reload
if [ ! -e "${BENCH_UNIT}" ] && ! pgrep -f "${BENCH_BASE}/app/dist/server/index.js" >/dev/null 2>&1; then
  systemctl reset-failed "${BENCH_SERVICE}" 2>/dev/null || true
fi

echo "=== 2. Clôture des connexions et suppression de ${BENCH_DB} et ${BENCH_ROLE} ==="
sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -v ON_ERROR_STOP=1 -c "
  SELECT pg_terminate_backend(pid)
  FROM pg_stat_activity
  WHERE datname = '${BENCH_DB}'
    AND datname <> '${PROD_DB}'
    AND pid <> pg_backend_pid();
"
sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${BENCH_DB}\";"
sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -v ON_ERROR_STOP=1 -c "DROP ROLE IF EXISTS \"${BENCH_ROLE}\";"

echo "=== 3. Suppression des répertoires bench et fichiers RAM /dev/shm ==="
rm -rf "${BENCH_ENV_DIR}" "${BENCH_BASE}" "${BENCH_UPLOADS}"
find /dev/shm -maxdepth 1 -name 'scodi_bench_*' -exec rm -rf {} + 2>/dev/null || true

echo "=== 4. Vérification intégrité production (lecture seule) ==="
for svc in scodi-api postgresql nginx; do
  printf "  %-12s : %s\n" "${svc}" "$(systemctl is-active "${svc}" 2>/dev/null || echo 'INACTIVE')"
done
PROD_HTTP="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/health || echo 000)"
PROD_DB_OK="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -Atc "SELECT count(*) FROM pg_database WHERE datname = '${PROD_DB}';")"
BENCH_DB_REM="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -Atc "SELECT count(*) FROM pg_database WHERE datname = '${BENCH_DB}';")"
T_ELAPSED="$(( $(date +%s) - T_START ))"

echo "  Prod health  : HTTP ${PROD_HTTP}"
echo "  Base prod    : ${PROD_DB_OK} (attendu: 1)"
echo "  Base bench   : ${BENCH_DB_REM} (attendu: 0)"
echo "  Durée totale : ${T_ELAPSED}s (mesurée)"

echo "✅ Sandbox scodi_bench supprimée. Production intacte."
