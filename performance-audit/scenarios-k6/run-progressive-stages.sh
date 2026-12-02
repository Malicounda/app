#!/usr/bin/env bash
# ==============================================================================
# SYSCoDi — Orchestrateur de tests progressifs k6 (Étapes 1 à 8 : 10 -> 50 -> 100 -> 200 -> 300 -> 500 -> 1 000 -> 2 000 VUs)
# RÈGLE ABSOLUE : exécuter UNIQUEMENT sur un environnement de préproduction isolé.
# Chaque palier doit être validé (code retour 0 + métriques saines) avant le suivant.
# ==============================================================================
set -euo pipefail

SCENARIO="${1:-scenario-a-public.js}"
MAX_STAGE="${2:-5}"
BASE_URL="${BASE_URL:-}"
OUT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../resultats-tests" && pwd)"
SCENARIO_PATH="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/${SCENARIO}"

if [ -z "${BASE_URL}" ]; then
  echo "❌ BASE_URL est obligatoire (ex: BASE_URL=https://preprod.syscodi.local ./run-progressive-stages.sh scenario-a-public.js 4)" >&2
  exit 1
fi

if [[ "${BASE_URL}" =~ syscodi\.org|51\.161\.161\.181|malicounda-api\.onrender\.com|eforets\.pages\.dev ]]; then
  echo "❌ GARDE-FOU PRODUCTION : exécution refusée contre ${BASE_URL}." >&2
  exit 2
fi

if ! command -v k6 >/dev/null 2>&1; then
  echo "❌ k6 introuvable dans le PATH. Installez k6 : https://grafana.com/docs/k6/latest/set-up/install-k6/" >&2
  exit 1
fi

if [ ! -f "${SCENARIO_PATH}" ]; then
  echo "❌ Scénario introuvable : ${SCENARIO_PATH}" >&2
  exit 1
fi

DATE_TAG="$(date -u +%Y%m%dT%H%M%SZ)"
SCENARIO_BASE="$(basename "${SCENARIO}" .js)"
RUN_DIR="${OUT_DIR}/${DATE_TAG}_${SCENARIO_BASE}"
mkdir -p "${RUN_DIR}"

echo "==================================================================="
echo " Campagne k6 SYSCoDi — ${SCENARIO_BASE}"
echo " Cible      : ${BASE_URL}"
echo " Paliers    : 1 à ${MAX_STAGE}"
echo " Résultats  : ${RUN_DIR}"
echo " Date UTC   : ${DATE_TAG}"
echo "==================================================================="

for STAGE in $(seq 1 "${MAX_STAGE}"); do
  SUMMARY_FILE="${RUN_DIR}/stage-${STAGE}-summary.json"
  LOG_FILE="${RUN_DIR}/stage-${STAGE}.log"

  echo ""
  echo ">>> Démarrage Palier ${STAGE} ($(date -u +%FT%TZ))..."
  if BASE_URL="${BASE_URL}" STAGE="${STAGE}" \
      k6 run \
        --summary-export="${SUMMARY_FILE}" \
        "${SCENARIO_PATH}" | tee "${LOG_FILE}"; then
    echo "✅ Palier ${STAGE} : PASS (résumé exporté : ${SUMMARY_FILE})"
  else
    echo "❌ Palier ${STAGE} : FAIL — ARRÊT IMMÉDIAT DE LA MONTÉE EN CHARGE." >&2
    echo "   Inspectez ${LOG_FILE} et les métriques serveur avant toute poursuite." >&2
    exit 1
  fi

  if [ "${STAGE}" -lt "${MAX_STAGE}" ]; then
    echo "⏳ Période de récupération inter-palier (60 secondes)..."
    sleep 60
  fi
done

echo ""
echo "🏁 Tous les paliers demandés (1..${MAX_STAGE}) ont terminé avec statut PASS."
