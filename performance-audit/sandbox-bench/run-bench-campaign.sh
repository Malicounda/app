#!/usr/bin/env bash
# ==============================================================================
# SYSCoDi - Orchestrateur sécurisé de campagne k6 sur `scodi_bench` (Option 2, v2)
# ==============================================================================
# Verrous absolus :
#   - Cible STRICTEMENT verrouillée sur http://127.0.0.1:3001 (jamais syscodi.org).
#   - Exécute k6 dans un scope systemd NOMMÉ (`scodi-bench-k6-stage-<N>.scope`)
#     borné (CPUQuota=100%, MemoryMax=1536M, IOWeight=20) afin que prod-watchdog.sh
#     puisse tuer atomiquement TOUS les processus k6 via `systemctl kill --kill-who=all`.
#   - Pool par défaut de 300 comptes synthétiques distincts (synth_user_0011..0310 :
#     40 Pool A à 300 alertes + 260 Pool B à 77-78 alertes, tous CHASSE + ALERTE).
#   - Arrêt immédiat dès le 1er palier FAIL ou déclenchement watchdog.
#
# Usage (UNIQUEMENT après verify-bench-isolation.sh = PASS et autorisation humaine) :
#   sudo bash run-bench-campaign.sh \
#     --scenario scenario-g-mixed-realistic.js \
#     [--min-stage 1] --max-stage 5 \
#     --password-file /dev/shm/scodi_bench_pw.txt
# ==============================================================================
set -euo pipefail
umask 077

readonly TARGET_URL="http://127.0.0.1:3001"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
K6_DIR="$(cd "${SCRIPT_DIR}/../scenarios-k6" && pwd)"
OUT_ROOT="$(cd "${SCRIPT_DIR}/../resultats-tests" && pwd)"

SCENARIO="scenario-g-mixed-realistic.js"
MIN_STAGE=1
MAX_STAGE=5
PASSWORD_FILE=""
ACCOUNT_COUNT=300
K6_BIN=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --scenario) SCENARIO="${2:-}"; shift 2 ;;
    --min-stage) [ "$#" -ge 2 ] || { echo "❌ --min-stage requiert une valeur (1..8)." >&2; exit 2; }; MIN_STAGE="${2}"; shift 2 ;;
    --max-stage) MAX_STAGE="${2:-5}"; shift 2 ;;
    --password-file) PASSWORD_FILE="${2:-}"; shift 2 ;;
    --accounts) ACCOUNT_COUNT="${2:-300}"; shift 2 ;;
    --k6-bin) K6_BIN="${2:-}"; shift 2 ;;
    *) echo "❌ Argument inconnu : $1" >&2; exit 2 ;;
  esac
done

if ! [[ "${MIN_STAGE}" =~ ^[1-8]$ ]] || ! [[ "${MAX_STAGE}" =~ ^[1-8]$ ]]; then
  echo "❌ --min-stage et --max-stage doivent être des entiers entre 1 et 8 (obtenu: min='${MIN_STAGE}', max='${MAX_STAGE}')." >&2
  exit 2
fi

if [ "${MIN_STAGE}" -gt "${MAX_STAGE}" ]; then
  echo "❌ --min-stage (${MIN_STAGE}) ne peut pas être supérieur à --max-stage (${MAX_STAGE})." >&2
  exit 2
fi

if [ "$(id -u)" -ne 0 ]; then
  echo "❌ Exécuter en root via sudo (requis pour systemd-run cgroups et watchdog)." >&2
  exit 2
fi

if [ -z "${K6_BIN}" ]; then
  if [ -x /opt/scodi-bench/bin/k6 ]; then
    K6_BIN="/opt/scodi-bench/bin/k6"
  elif command -v k6 >/dev/null 2>&1; then
    K6_BIN="$(command -v k6)"
  else
    echo "❌ Binaire k6 introuvable (attendu dans /opt/scodi-bench/bin/k6 ou PATH)." >&2
    exit 1
  fi
fi

if [ ! -f "${K6_DIR}/${SCENARIO}" ]; then
  echo "❌ Scénario introuvable : ${K6_DIR}/${SCENARIO}" >&2
  exit 1
fi

if [ -z "${PASSWORD_FILE}" ] || [ ! -f "${PASSWORD_FILE}" ]; then
  echo "❌ --password-file obligatoire." >&2
  exit 2
fi

if [ "${ACCOUNT_COUNT}" -lt 1 ] || [ "${ACCOUNT_COUNT}" -gt 490 ]; then
  echo "❌ --accounts doit être compris entre 1 et 490 (agents/sub-agents synth_user_0011..0500)." >&2
  exit 2
fi

# Vérifier que scodi-bench répond et que la production répond
[ "$(curl -s -o /dev/null -w '%{http_code}' "${TARGET_URL}/api/v1/health" || echo 000)" = "200" ] \
  || { echo "❌ scodi-bench (${TARGET_URL}) indisponible." >&2; exit 1; }
[ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:3000/api/health" || echo 000)" = "200" ] \
  || { echo "❌ Production indisponible - campagne annulée." >&2; exit 1; }

DATE_TAG="$(date -u +%Y%m%dT%H%M%SZ)"
SCENARIO_BASE="$(basename "${SCENARIO}" .js)"
RUN_DIR="${OUT_ROOT}/${DATE_TAG}_bench_${SCENARIO_BASE}"
mkdir -p "${RUN_DIR}"

# Fichier comptes en RAM tmpfs (/dev/shm, 0600), libéré immédiatement en sortie
USERS_JSON_TMP="$(mktemp /dev/shm/scodi_bench_users_XXXXXX.json)"
chmod 600 "${USERS_JSON_TMP}"
trap 'rm -f "${USERS_JSON_TMP}"' EXIT

node -e "
  const fs = require('fs');
  const n = Number(process.argv[1]);
  const pw = fs.readFileSync(process.argv[2], 'utf8').replace(/[\r\n]+$/g, '');
  const users = [];
  for (let i = 11; i < 11 + n; i++) {
    const id = String(i).padStart(4, '0');
    users.push({
      identifier: 'synth_user_' + id,
      password: pw,
      domain: i % 2 === 0 ? 'CHASSE' : 'ALERTE'
    });
  }
  process.stdout.write(JSON.stringify(users));
" "${ACCOUNT_COUNT}" "${PASSWORD_FILE}" > "${USERS_JSON_TMP}"

echo "==================================================================="
echo " Campagne k6 ISOLÉE scodi_bench - ${SCENARIO_BASE}"
echo " Cible verrouillée : ${TARGET_URL}"
echo " Paliers           : ${MIN_STAGE} à ${MAX_STAGE} (10 -> 50 -> 100 -> 200 -> 300+)"
echo " Comptes pool      : ${ACCOUNT_COUNT} comptes distincts (synth_user_0011..)"
echo " Quotas k6 scope   : CPUQuota=100%, MemoryMax=1536M, IOWeight=20"
echo " Résultats         : ${RUN_DIR}"
echo "==================================================================="

for STAGE in $(seq "${MIN_STAGE}" "${MAX_STAGE}"); do
  STAGE_DIR="${RUN_DIR}/stage-${STAGE}"
  mkdir -p "${STAGE_DIR}"
  SUMMARY_FILE="${STAGE_DIR}/summary.json"
  LOG_FILE="${STAGE_DIR}/k6.log"
  SCOPE_UNIT="scodi-bench-k6-stage-${STAGE}-${DATE_TAG}.scope"

  echo ""
  echo ">>> Palier ${STAGE} ($(date -u +%FT%TZ)) - scope ${SCOPE_UNIT}..."

  # Lancer k6 dans un scope cgroup nommé (arrêt atomique garanti par systemctl kill --kill-who=all)
  TEST_USERS_FILE="${USERS_JSON_TMP}" \
  BASE_URL="${TARGET_URL}" \
  STAGE="${STAGE}" \
    systemd-run --scope --quiet \
      --unit="${SCOPE_UNIT}" \
      -p CPUQuota=100% \
      -p MemoryMax=1536M \
      -p IOWeight=20 \
      "${K6_BIN}" run --summary-export="${SUMMARY_FILE}" "${K6_DIR}/${SCENARIO}" \
      > "${LOG_FILE}" 2>&1 &
  K6_PID=$!

  # Attendre brièvement l'enregistrement du scope puis démarrer le watchdog indépendant
  sleep 1
  bash "${SCRIPT_DIR}/prod-watchdog.sh" \
    --scope-unit "${SCOPE_UNIT}" \
    --target-pid "${K6_PID}" \
    --out-dir "${STAGE_DIR}" &
  WD_PID=$!

  set +e
  wait "${K6_PID}"
  K6_RC=$?
  wait "${WD_PID}" 2>/dev/null || true
  # Nettoyage défensif de tout processus résiduel éventuel dans le scope
  systemctl kill --kill-who=all -s SIGKILL "${SCOPE_UNIT}" 2>/dev/null || true
  set -e

  if [ -f "${STAGE_DIR}/WATCHDOG_TRIPPED" ]; then
    echo "🛑 ARRÊT D'URGENCE WATCHDOG au Palier ${STAGE} :" >&2
    cat "${STAGE_DIR}/WATCHDOG_TRIPPED" >&2
    exit 10
  fi

  if [ "${K6_RC}" -ne 0 ]; then
    echo "❌ Palier ${STAGE} : FAIL (code k6=${K6_RC}) - ARRÊT DE LA MONTÉE EN CHARGE." >&2
    echo "   Voir ${LOG_FILE} et ${SUMMARY_FILE}." >&2
    exit 1
  fi

  echo "✅ Palier ${STAGE} : PASS (voir ${SUMMARY_FILE} et ${STAGE_DIR}/watchdog.csv)"
  if [ "${STAGE}" -lt "${MAX_STAGE}" ]; then
    echo "⏳ Récupération inter-palier (60 secondes)..."
    sleep 60
  fi
done

echo ""
echo "🏁 Campagne terminée avec succès (Paliers ${MIN_STAGE}..${MAX_STAGE})."
