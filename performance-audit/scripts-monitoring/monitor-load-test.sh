#!/usr/bin/env bash
# ==============================================================================
# SYSCoDi - Moniteur temps réel durant un palier de test k6 (Environnement de TEST)
# Collecte toutes les 5s : CPU, RAM, Load, TCP, Node.js RSS/CPU, connexions PostgreSQL
# Sortie : CSV horodaté exploitable pour graphiques CPU/RAM et corrélation k6.
# Usage : ./monitor-load-test.sh [OUT_CSV] [INTERVAL_SEC] [PG_DB]
# ==============================================================================
set -euo pipefail

OUT_CSV="${1:-metrics-$(date -u +%Y%m%dT%H%M%SZ).csv}"
INTERVAL="${2:-5}"
PG_DB="${3:-scodi_preprod}"

echo "timestamp_utc,load_1m,cpu_user_pct,cpu_sys_pct,cpu_iowait_pct,mem_used_mb,mem_avail_mb,swap_used_mb,tcp_estab,tcp_timewait,node_cpu_pct,node_rss_mb,pg_active,pg_idle,pg_idle_in_tx,pg_waiting" > "${OUT_CSV}"

echo "📊 Collecte démarrée vers ${OUT_CSV} (intervalle=${INTERVAL}s, Ctrl+C pour arrêter)..."

while true; do
  TS="$(date -u +%FT%TZ)"
  LOAD1="$(awk '{print $1}' /proc/loadavg)"

  # CPU snapshot sur 1s via vmstat
  read -r CPU_US CPU_SY CPU_WA < <(vmstat 1 2 | tail -n 1 | awk '{print $13, $14, $16}')

  # Mémoire (Mo)
  read -r MEM_USED MEM_AVAIL SWAP_USED < <(free -m | awk '
    /^Mem:/ {mu=$3; ma=$7}
    /^Swap:/ {su=$3}
    END {print mu, ma, su}
  ')

  # Sockets TCP
  TCP_ESTAB="$(ss -tan state established 2>/dev/null | tail -n +2 | wc -l)"
  TCP_TW="$(ss -tan state time-wait 2>/dev/null | tail -n +2 | wc -l)"

  # Node.js scodi-api (RSS en Mo et %CPU)
  NODE_PID="$(pgrep -f 'dist/server/index.js' | head -n 1 || true)"
  if [ -n "${NODE_PID}" ]; then
    read -r NODE_CPU NODE_RSS_KB < <(ps -p "${NODE_PID}" -o %cpu=,rss= 2>/dev/null || echo "0 0")
    NODE_RSS_MB="$(awk -v kb="${NODE_RSS_KB:-0}" 'BEGIN {printf "%.1f", kb/1024}')"
  else
    NODE_CPU="0"
    NODE_RSS_MB="0"
  fi

  # PostgreSQL connexions (si accessible localement)
  if command -v psql >/dev/null 2>&1; then
    PG_STATS="$(sudo -u postgres psql -d "${PG_DB}" -At -F',' -c "
      SELECT
        count(*) FILTER (WHERE state = 'active'),
        count(*) FILTER (WHERE state = 'idle'),
        count(*) FILTER (WHERE state = 'idle in transaction'),
        count(*) FILTER (WHERE wait_event_type IS NOT NULL AND state = 'active')
      FROM pg_stat_activity WHERE datname = current_database();
    " 2>/dev/null || echo "0,0,0,0")"
  else
    PG_STATS="0,0,0,0"
  fi

  echo "${TS},${LOAD1},${CPU_US},${CPU_SY},${CPU_WA},${MEM_USED},${MEM_AVAIL},${SWAP_USED},${TCP_ESTAB},${TCP_TW},${NODE_CPU},${NODE_RSS_MB},${PG_STATS}" >> "${OUT_CSV}"

  SLEEP_SEC=$((INTERVAL > 1 ? INTERVAL - 1 : 1))
  sleep "${SLEEP_SEC}"
done
