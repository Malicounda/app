#!/usr/bin/env bash
# ==============================================================================
# SYSCoDi — Watchdog indépendant de protection de la production (Option 2, v2)
# ==============================================================================
# Tourne en arrière-plan pendant chaque palier k6 sur `scodi_bench`.
# Sonde toutes les 2 secondes :
#   1. Santé production : http://127.0.0.1:3000/api/health (code=200 & < 200ms)
#   2. CPU global VPS (< 70 %) et %iowait (< 15 %) via /proc/stat
#   3. RAM disponible VPS (>= 6 Go) via /proc/meminfo
#   4. Saturation PostgreSQL :
#        - Connexions totales (< 70 sur max_connections=100)
#        - Backends actifs (< 30)
#        - Requêtes en attente de verrou (wait_event_type='Lock') sur scodi_prod (0 toléré !)
#   5. Saturation disque :
#        - Espace libre sur `/` (>= 20 Go)
#        - Utilisation disque %util (< 80 %) et latence moyenne await (< 50 ms)
#          sur le périphérique racine via /proc/diskstats
#
# Arrêt garanti de TOUS les processus k6 :
#   -> Utilise le nom d'unité scope systemd `--scope-unit scodi-bench-k6-...`
#      et appelle `systemctl kill --kill-who=all -s SIGTERM` puis `SIGKILL`,
#      complété par un filet de sécurité sur le PID parent.
#   -> Ne touche et ne redémarre JAMAIS aucun service de production.
#
# Usage :
#   sudo bash prod-watchdog.sh --scope-unit scodi-bench-k6-stage-1.scope \
#     --target-pid <K6_WRAPPER_PID> --out-dir <STAGE_DIR>
# ==============================================================================
set -euo pipefail

unset PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGPASSFILE PGSERVICE PGSERVICEFILE PGOPTIONS

SCOPE_UNIT=""
TARGET_PID=""
OUT_DIR="/tmp"
INTERVAL_SEC=2

# Seuils conservateurs d'arrêt automatique
MAX_PROD_LATENCY_MS=200
MAX_CPU_PCT=70
MAX_IOWAIT_PCT=15
MIN_MEM_AVAIL_MB=6144
MIN_DISK_AVAIL_MB=20480
MAX_DISK_UTIL_PCT=80
MAX_DISK_AWAIT_MS=50
MAX_PG_TOTAL_CONNS=70
MAX_PG_ACTIVE=30
PROD_HEALTH_URL="http://127.0.0.1:3000/api/health"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --scope-unit) SCOPE_UNIT="${2:-}"; shift 2 ;;
    --target-pid) TARGET_PID="${2:-}"; shift 2 ;;
    --out-dir) OUT_DIR="${2:-}"; shift 2 ;;
    --interval) INTERVAL_SEC="${2:-2}"; shift 2 ;;
    *) echo "❌ Argument inconnu : $1" >&2; exit 2 ;;
  esac
done

if [ -z "${SCOPE_UNIT}" ] && [ -z "${TARGET_PID}" ]; then
  echo "❌ --scope-unit ou --target-pid obligatoire" >&2
  exit 2
fi

ROOT_DISK_DEV="$(lsblk -no PKNAME "$(findmnt -no SOURCE /)" 2>/dev/null | head -n 1 || echo sda)"

mkdir -p "${OUT_DIR}"
CSV_LOG="${OUT_DIR}/watchdog.csv"
TRIP_FILE="${OUT_DIR}/WATCHDOG_TRIPPED"
rm -f "${TRIP_FILE}"

echo "ts_utc,prod_http,prod_ms,cpu_used_pct,iowait_pct,mem_avail_mb,disk_avail_mb,disk_util_pct,disk_await_ms,pg_total,pg_active,pg_prod_locks,status" > "${CSV_LOG}"

read_cpu_stat() {
  awk '/^cpu / {
    total=$2+$3+$4+$5+$6+$7+$8;
    idle=$5;
    iowait=$6;
    print total, idle, iowait
  }' /proc/stat
}

# Champs /proc/diskstats : $3=dev, $4=reads, $8=writes, $13=io_ms, $14=weighted_io_ms
read_disk_stat() {
  awk -v dev="${ROOT_DISK_DEV}" '$3 == dev {print $4+$8, $13, $14}' /proc/diskstats | head -n 1
}

is_target_alive() {
  if [ -n "${SCOPE_UNIT}" ] && systemctl is-active --quiet "${SCOPE_UNIT}" 2>/dev/null; then
    return 0
  fi
  if [ -n "${TARGET_PID}" ] && kill -0 "${TARGET_PID}" 2>/dev/null; then
    return 0
  fi
  return 1
}

trip_and_kill_all_k6() {
  local reason="$1"
  local ts
  ts="$(date -u +%FT%TZ)"
  echo "[WATCHDOG TRIPPED ${ts}] ${reason}" | tee "${TRIP_FILE}" >&2

  # 1. Arrêt atomique de TOUS les processus du cgroup scope k6 via systemd
  if [ -n "${SCOPE_UNIT}" ]; then
    systemctl kill --kill-who=all -s SIGTERM "${SCOPE_UNIT}" 2>/dev/null || true
    sleep 2
    systemctl kill --kill-who=all -s SIGKILL "${SCOPE_UNIT}" 2>/dev/null || true
  fi

  # 2. Filet de sécurité sur le PID wrapper
  if [ -n "${TARGET_PID}" ] && kill -0 "${TARGET_PID}" 2>/dev/null; then
    kill -TERM "${TARGET_PID}" 2>/dev/null || true
    sleep 1
    kill -KILL "${TARGET_PID}" 2>/dev/null || true
  fi

  # 3. Vérification explicite qu'aucun processus k6 ne subsiste dans le scope
  if [ -n "${SCOPE_UNIT}" ] && systemctl is-active --quiet "${SCOPE_UNIT}" 2>/dev/null; then
    echo "[WATCHDOG WARN] Le scope ${SCOPE_UNIT} est encore actif après SIGKILL !" >&2
  fi
  exit 0
}

read -r prev_total prev_idle prev_iowait <<< "$(read_cpu_stat)"
read -r prev_ios prev_io_ms prev_weighted_ms <<< "$(read_disk_stat || echo '0 0 0')"
prev_epoch_ms="$(date +%s%3N)"

prod_slow_streak=0
cpu_high_streak=0
iowait_high_streak=0
disk_sat_streak=0
pg_sat_streak=0

while is_target_alive; do
  sleep "${INTERVAL_SEC}"
  is_target_alive || break

  TS="$(date -u +%FT%TZ)"
  now_epoch_ms="$(date +%s%3N)"
  elapsed_ms=$((now_epoch_ms - prev_epoch_ms))
  [ "${elapsed_ms}" -le 0 ] && elapsed_ms=$((INTERVAL_SEC * 1000))
  prev_epoch_ms="${now_epoch_ms}"

  # 1. Sonde production (timeout strict 1.5s)
  CURL_OUT="$(curl -s -m 1.5 -o /dev/null -w '%{http_code} %{time_total}' "${PROD_HEALTH_URL}" 2>/dev/null || echo '000 1.500')"
  PROD_CODE="$(awk '{print $1}' <<< "${CURL_OUT}")"
  PROD_MS="$(awk '{printf "%d", $2 * 1000}' <<< "${CURL_OUT}")"

  # 2. CPU global & %iowait
  read -r cur_total cur_idle cur_iowait <<< "$(read_cpu_stat)"
  d_total=$((cur_total - prev_total))
  d_idle=$((cur_idle - prev_idle))
  d_iowait=$((cur_iowait - prev_iowait))
  prev_total="${cur_total}"; prev_idle="${cur_idle}"; prev_iowait="${cur_iowait}"

  if [ "${d_total}" -gt 0 ]; then
    CPU_USED=$(( (100 * (d_total - d_idle - d_iowait)) / d_total ))
    IOWAIT_PCT=$(( (100 * d_iowait) / d_total ))
  else
    CPU_USED=0; IOWAIT_PCT=0
  fi

  # 3. RAM disponible & espace disque libre sur /
  MEM_AVAIL_MB="$(awk '/^MemAvailable:/ {printf "%d", $2 / 1024}' /proc/meminfo)"
  DISK_AVAIL_MB="$(df -Pm / | awk 'NR==2 {print $4}')"

  # 4. Saturation disque (%util et await ms) via /proc/diskstats
  read -r cur_ios cur_io_ms cur_weighted_ms <<< "$(read_disk_stat || echo '0 0 0')"
  d_ios=$((cur_ios - prev_ios))
  d_io_ms=$((cur_io_ms - prev_io_ms))
  d_weighted_ms=$((cur_weighted_ms - prev_weighted_ms))
  prev_ios="${cur_ios}"; prev_io_ms="${cur_io_ms}"; prev_weighted_ms="${cur_weighted_ms}"

  DISK_UTIL_PCT=$(( (100 * d_io_ms) / elapsed_ms ))
  [ "${DISK_UTIL_PCT}" -gt 100 ] && DISK_UTIL_PCT=100
  if [ "${d_ios}" -gt 0 ]; then
    DISK_AWAIT_MS=$(( d_weighted_ms / d_ios ))
  else
    DISK_AWAIT_MS=0
  fi

  # 5. Saturation PostgreSQL (total connexions, actives, verrous bloquants sur scodi_prod)
  PG_LINE="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -At -F '|' -c "
    SELECT
      count(*) FILTER (WHERE backend_type = 'client backend'),
      count(*) FILTER (WHERE backend_type = 'client backend' AND state = 'active'),
      count(*) FILTER (WHERE datname = 'scodi_prod' AND wait_event_type = 'Lock')
    FROM pg_stat_activity;
  " 2>/dev/null || echo '0|0|0')"
  IFS='|' read -r PG_TOTAL PG_ACTIVE PG_PROD_LOCKS <<< "${PG_LINE}"

  STATUS="OK"

  if [ "${PROD_CODE}" != "200" ] || [ "${PROD_MS}" -gt "${MAX_PROD_LATENCY_MS}" ]; then
    prod_slow_streak=$((prod_slow_streak + 1)); STATUS="WARN_PROD"
  else
    prod_slow_streak=0
  fi

  if [ "${CPU_USED}" -gt "${MAX_CPU_PCT}" ]; then
    cpu_high_streak=$((cpu_high_streak + 1)); STATUS="WARN_CPU"
  else
    cpu_high_streak=0
  fi

  if [ "${IOWAIT_PCT}" -gt "${MAX_IOWAIT_PCT}" ]; then
    iowait_high_streak=$((iowait_high_streak + 1)); STATUS="WARN_IOWAIT"
  else
    iowait_high_streak=0
  fi

  if [ "${DISK_UTIL_PCT}" -gt "${MAX_DISK_UTIL_PCT}" ] || [ "${DISK_AWAIT_MS}" -gt "${MAX_DISK_AWAIT_MS}" ]; then
    disk_sat_streak=$((disk_sat_streak + 1)); STATUS="WARN_DISK"
  else
    disk_sat_streak=0
  fi

  if [ "${PG_TOTAL}" -ge "${MAX_PG_TOTAL_CONNS}" ] || [ "${PG_ACTIVE}" -ge "${MAX_PG_ACTIVE}" ]; then
    pg_sat_streak=$((pg_sat_streak + 1)); STATUS="WARN_PG"
  else
    pg_sat_streak=0
  fi

  echo "${TS},${PROD_CODE},${PROD_MS},${CPU_USED},${IOWAIT_PCT},${MEM_AVAIL_MB},${DISK_AVAIL_MB},${DISK_UTIL_PCT},${DISK_AWAIT_MS},${PG_TOTAL},${PG_ACTIVE},${PG_PROD_LOCKS},${STATUS}" >> "${CSV_LOG}"

  # Critères d'arrêt immédiat (protection production + PostgreSQL + disque)
  if [ "${PG_PROD_LOCKS}" -gt 0 ]; then
    trip_and_kill_all_k6 "Verrou bloquant détecté sur scodi_prod (${PG_PROD_LOCKS} requête(s) en Lock)"
  fi
  if [ "${prod_slow_streak}" -ge 2 ]; then
    trip_and_kill_all_k6 "Production dégradée 2 checks consécutifs (HTTP=${PROD_CODE}, latence=${PROD_MS}ms > ${MAX_PROD_LATENCY_MS}ms)"
  fi
  if [ "${cpu_high_streak}" -ge 3 ]; then
    trip_and_kill_all_k6 "CPU global VPS > ${MAX_CPU_PCT}% pendant 3 checks (${CPU_USED}%)"
  fi
  if [ "${iowait_high_streak}" -ge 3 ]; then
    trip_and_kill_all_k6 "I/O wait SSD > ${MAX_IOWAIT_PCT}% pendant 3 checks (${IOWAIT_PCT}%)"
  fi
  if [ "${disk_sat_streak}" -ge 3 ]; then
    trip_and_kill_all_k6 "Saturation disque /dev/${ROOT_DISK_DEV} pendant 3 checks (%util=${DISK_UTIL_PCT}%, await=${DISK_AWAIT_MS}ms)"
  fi
  if [ "${MEM_AVAIL_MB}" -lt "${MIN_MEM_AVAIL_MB}" ]; then
    trip_and_kill_all_k6 "RAM disponible critique (${MEM_AVAIL_MB} MiB < ${MIN_MEM_AVAIL_MB} MiB)"
  fi
  if [ "${DISK_AVAIL_MB}" -lt "${MIN_DISK_AVAIL_MB}" ]; then
    trip_and_kill_all_k6 "Espace disque libre sur / critique (${DISK_AVAIL_MB} MiB < ${MIN_DISK_AVAIL_MB} MiB)"
  fi
  if [ "${pg_sat_streak}" -ge 2 ]; then
    trip_and_kill_all_k6 "Saturation PostgreSQL 2 checks consécutifs (total=${PG_TOTAL}/${MAX_PG_TOTAL_CONNS}, active=${PG_ACTIVE}/${MAX_PG_ACTIVE})"
  fi
done
