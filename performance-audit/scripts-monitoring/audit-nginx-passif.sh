#!/usr/bin/env bash
# ==============================================================================
# SYSCoDi — Audit passif Nginx (100 % LECTURE SEULE)
# Inspecte workers, keep-alive, gzip, limites, codes HTTP 4xx/5xx et latences
# sans modifier aucun fichier et sans exposer de secrets ni tokens.
# Usage : sudo bash audit-nginx-passif.sh > nginx-audit-$(date -u +%Y%m%dT%H%M%SZ).txt
# ==============================================================================
set -euo pipefail

echo "========================================================================"
echo " SYSCoDi — AUDIT PASSIF NGINX (LECTURE SEULE)"
echo " Date UTC : $(date -u +%FT%TZ)"
echo "========================================================================"

echo ""
echo "### 1. VERSION & TEST SYNTAXE"
nginx -v 2>&1 || true
nginx -t 2>&1 || true

echo ""
echo "### 2. PARAMÈTRES GLOBAUX (/etc/nginx/nginx.conf)"
grep -E 'worker_processes|worker_connections|worker_rlimit_nofile|multi_accept|keepalive_timeout|keepalive_requests|gzip|client_max_body_size|limit_req|limit_conn' /etc/nginx/nginx.conf 2>/dev/null || true

echo ""
echo "### 3. PROCESSUS WORKERS ACTIFS & FD LIMITS"
ps -eo pid,ppid,user,%cpu,%mem,rss,comm,args | grep -E '[n]ginx' || true
for pid in $(pgrep -f 'nginx: worker' 2>/dev/null || true); do
  echo "Worker PID ${pid} open files / limit :"
  ls "/proc/${pid}/fd" 2>/dev/null | wc -l || true
  grep 'Max open files' "/proc/${pid}/limits" 2>/dev/null || true
done

echo ""
echo "### 4. DIRECTIVES DU VHOST SYSCoDi (SANS CLÉS PRIVÉES)"
grep -rnE 'server_name|proxy_pass|upstream|keepalive|gzip|client_max_body_size|proxy_read_timeout|proxy_buffering|limit_req|stub_status' /etc/nginx/sites-enabled/ 2>/dev/null || true

echo ""
echo "### 5. ANALYSE DES CODES HTTP (2xx / 3xx / 4xx / 5xx) SUR LOGS ACCESS RÉCENTS"
ACCESS_LOG="/var/log/nginx/scodi_access.log"
[ ! -f "${ACCESS_LOG}" ] && ACCESS_LOG="/var/log/nginx/access.log"

if [ -f "${ACCESS_LOG}" ]; then
  echo "Fichier analysé : ${ACCESS_LOG} (50 000 dernières lignes max)"
  tail -n 50000 "${ACCESS_LOG}" | awk '{print $9}' | grep -E '^[0-9]{3}$' | sort | uniq -c | sort -rn
  echo ""
  echo "Top 15 chemins en erreur 4xx/5xx (query string supprimée pour confidentialité) :"
  tail -n 50000 "${ACCESS_LOG}" \
    | awk '$9 ~ /^[45][0-9][0-9]$/ {split($7, p, "?"); print $9, $6, p[1]}' \
    | sort | uniq -c | sort -rn | head -n 15
else
  echo "Log d'accès Nginx introuvable."
fi

echo ""
echo "### 6. ERREURS RÉCENTES NGINX (ERROR LOG — COMPTE PAR NIVEAU)"
ERROR_LOG="/var/log/nginx/scodi_error.log"
[ ! -f "${ERROR_LOG}" ] && ERROR_LOG="/var/log/nginx/error.log"
if [ -f "${ERROR_LOG}" ]; then
  echo "Fichier analysé : ${ERROR_LOG}"
  tail -n 5000 "${ERROR_LOG}" | grep -oE '\[(emerg|alert|crit|error|warn)\]' | sort | uniq -c | sort -rn || true
  echo "Occurrences upstream timed out / connection refused / too many open files :"
  tail -n 5000 "${ERROR_LOG}" | grep -icE 'upstream timed out|Connection refused|too many open files|no live upstreams|reset by peer' || true
else
  echo "Log d'erreur Nginx introuvable."
fi

echo ""
echo "========================================================================"
echo " FIN AUDIT PASSIF NGINX"
echo "========================================================================"
