#!/usr/bin/env bash
# ==============================================================================
# SCoDi — Surveillance post-déploiement du taux HTTP 5xx sur fenêtre définie
# Retourne 0 si sain, 1 si health échoue ou taux 5xx > MAX_5XX_PERCENT.
# ==============================================================================
set -euo pipefail

WINDOW_SECONDS="${WINDOW_SECONDS:-60}"
MIN_REQUESTS="${MIN_REQUESTS:-20}"
MAX_5XX_PERCENT="${MAX_5XX_PERCENT:-2.0}"
NGINX_ACCESS_LOG="${NGINX_ACCESS_LOG:-/var/log/nginx/access.log}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/api/v1/health/ready}"
START_EPOCH="${START_EPOCH:-$(date -u +%s)}"

INITIAL_LINE_COUNT=0
if [ -r "${NGINX_ACCESS_LOG}" ]; then
  INITIAL_LINE_COUNT="$(wc -l < "${NGINX_ACCESS_LOG}")"
fi

STEPS=$(( WINDOW_SECONDS / 10 ))
[ "${STEPS}" -lt 1 ] && STEPS=1

for ((s=1; s<=STEPS; s++)); do
  sleep 10
  if ! curl -fsS --max-time 4 "${HEALTH_URL}" >/dev/null 2>&1; then
    echo "❌ Health check interrompu pendant la fenêtre de surveillance (itération ${s}/${STEPS})." >&2
    exit 1
  fi
done

if [ ! -r "${NGINX_ACCESS_LOG}" ]; then
  echo "ℹ️ Journal Nginx absent/illisible (${NGINX_ACCESS_LOG}) ; santé HTTP vérifiée pendant ${WINDOW_SECONDS}s."
  exit 0
fi

TOTAL_LINES="$(wc -l < "${NGINX_ACCESS_LOG}")"
if [ "${TOTAL_LINES}" -le "${INITIAL_LINE_COUNT}" ]; then
  echo "ℹ️ Aucune nouvelle requête enregistrée pendant ${WINDOW_SECONDS}s (0 < ${MIN_REQUESTS}). Santé OK."
  exit 0
fi

# Analyse des requêtes apparues après START_EPOCH (format combined/standard nginx : status = champ 9 après ")
NEW_SLICE_START=$(( INITIAL_LINE_COUNT + 1 ))
METRICS="$(
  tail -n +"${NEW_SLICE_START}" "${NGINX_ACCESS_LOG}" \
    | awk '
      {
        if (match($0, /" [0-9]{3} /)) {
          code = substr($0, RSTART + 2, 3) + 0;
          total++;
          if (code >= 500 && code <= 599) err5xx++;
        }
      }
      END {
        printf "%d %d\n", total + 0, err5xx + 0;
      }
    '
)"

TOTAL_REQ="$(printf '%s' "${METRICS}" | awk '{print $1}')"
ERR_5XX="$(printf '%s' "${METRICS}" | awk '{print $2}')"
RATE_PCT="$(awk -v e="${ERR_5XX}" -v t="${TOTAL_REQ}" 'BEGIN { if (t==0) printf "0.00"; else printf "%.2f", (e*100.0)/t }')"

echo "📊 Fenêtre ${WINDOW_SECONDS}s (depuis epoch=${START_EPOCH}) : total=${TOTAL_REQ}, 5xx=${ERR_5XX}, taux=${RATE_PCT}% (seuil=${MAX_5XX_PERCENT}%, min=${MIN_REQUESTS})"

if [ "${TOTAL_REQ}" -ge "${MIN_REQUESTS}" ]; then
  EXCEEDED="$(awk -v r="${RATE_PCT}" -v max="${MAX_5XX_PERCENT}" 'BEGIN { print (r > max) ? 1 : 0 }')"
  if [ "${EXCEEDED}" -eq 1 ]; then
    echo "❌ Seuil HTTP 5xx dépassé : ${RATE_PCT}% > ${MAX_5XX_PERCENT}% (${ERR_5XX}/${TOTAL_REQ})." >&2
    exit 1
  fi
fi

exit 0
