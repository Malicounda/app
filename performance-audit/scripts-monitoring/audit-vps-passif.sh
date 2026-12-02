#!/usr/bin/env bash
# ==============================================================================
# SYSCoDi — Audit passif VPS, Node.js, Services & Sauvegardes (100 % LECTURE SEULE)
# Ne redémarre aucun service, ne modifie aucun fichier, n'affiche aucun secret.
# Usage sur le VPS : sudo bash audit-vps-passif.sh > vps-audit-$(date -u +%Y%m%dT%H%M%SZ).txt
# ==============================================================================
set -euo pipefail

echo "========================================================================"
echo " SYSCoDi — AUDIT PASSIF VPS & NODE.JS (LECTURE SEULE)"
echo " Date UTC : $(date -u +%FT%TZ)"
echo " Hostname : $(hostname)"
echo "========================================================================"

echo ""
echo "### 1. SYSTÈME & CPU"
uname -a
[ -f /etc/os-release ] && grep -E '^(PRETTY_NAME|VERSION_ID)=' /etc/os-release
echo "vCPU count : $(nproc)"
lscpu | grep -E 'Model name|CPU\(s\)|Thread|Core|Socket|Hypervisor' || true
uptime
vmstat 1 3 || true

echo ""
echo "### 2. MÉMOIRE RAM & SWAP"
free -h
grep -E 'MemTotal|MemFree|MemAvailable|Cached|SwapTotal|SwapFree' /proc/meminfo

echo ""
echo "### 3. DISQUE & STOCKAGE & I/O"
df -hT
lsblk -d -o NAME,ROTA,SIZE,TYPE,MODEL 2>/dev/null || lsblk -o NAME,SIZE,TYPE,MOUNTPOINT
if command -v iostat >/dev/null 2>&1; then
  iostat -xz 1 2
else
  echo "(sysstat/iostat non installé — lecture /proc/diskstats)"
  head -n 20 /proc/diskstats
fi

echo ""
echo "### 4. RÉSEAU & CONNEXIONS ACTIVES"
ss -s
echo "Sockets par état TCP :"
ss -tan | awk 'NR>1 {print $1}' | sort | uniq -c | sort -rn
echo "Ports en écoute (sans exposer d'IP privées sensibles) :"
ss -tlnp | awk '{print $1, $4, $6}'

echo ""
echo "### 5. LIMITES SYSTÈME (ULIMIT / SYSCTL)"
ulimit -n
sysctl net.core.somaxconn net.ipv4.ip_local_port_range net.ipv4.tcp_tw_reuse vm.swappiness 2>/dev/null || true

echo ""
echo "### 6. NODE.JS & SERVICE scodi-api"
node -v 2>/dev/null || echo "node non trouvé dans PATH"
npm -v 2>/dev/null || echo "npm non trouvé dans PATH"
systemctl status scodi-api --no-pager -l 2>/dev/null | grep -v -iE 'DATABASE_URL|SECRET|PASSWORD|TOKEN|KEY=' || echo "Service scodi-api introuvable"
echo "Unité systemd scodi-api (sans valeurs de secrets) :"
systemctl cat scodi-api --no-pager 2>/dev/null | grep -v -iE 'DATABASE_URL|SECRET|PASSWORD|TOKEN|KEY=|SMTP_PASS' || true
echo "Limites systemd scodi-api :"
systemctl show scodi-api -p MainPID -p MemoryCurrent -p MemoryMax -p CPUQuotaPerSecUSec -p LimitNOFILE -p TasksCurrent -p TasksMax -p Restart --no-pager 2>/dev/null || true
echo "Processus Node.js actifs :"
ps -eo pid,ppid,user,%cpu,%mem,rss,vsz,etime,comm,args | grep -E '[n]ode' | sed -E 's/([A-Za-z0-9_]*(SECRET|PASSWORD|TOKEN|KEY)[A-Za-z0-9_]*=)[^ ]+/\1<REDACTED>/gi' || true
echo "Erreurs récentes scodi-api (24h, comptage uniquement, sans payload sensible) :"
journalctl -u scodi-api --since "24 hours ago" --no-pager 2>/dev/null \
  | grep -icE 'error|exception|unhandled|ECONNREFUSED|timeout|500' || true

echo ""
echo "### 7. SERVICES CRITIQUES (ÉTAT LECTURE SEULE)"
for svc in nginx postgresql scodi-api fail2ban chrony ufw; do
  printf "%-15s : %s\n" "${svc}" "$(systemctl is-active "${svc}" 2>/dev/null || echo 'inactive/absent')"
done

echo ""
echo "### 8. SAUVEGARDES (/var/backups/scodi) & RELEASES (/opt/scodi)"
if [ -d /var/backups/scodi ]; then
  echo "Dernières sauvegardes quotidiennes :"
  ls -lh /var/backups/scodi/daily 2>/dev/null | tail -n 10 || true
  LATEST_BACKUP="$(find /var/backups/scodi/daily -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort | tail -n 1 || true)"
  if [ -n "${LATEST_BACKUP}" ] && [ -f "${LATEST_BACKUP}/SHA256SUMS" ]; then
    echo "Vérification SHA-256 de la dernière sauvegarde (${LATEST_BACKUP}) :"
    (cd "${LATEST_BACKUP}" && sha256sum -c SHA256SUMS) || echo "⚠️ Échec vérification SHA256SUMS"
  fi
else
  echo "⚠️ Répertoire /var/backups/scodi introuvable."
fi

if [ -d /opt/scodi/releases ]; then
  echo "Releases disponibles pour rollback :"
  ls -lt /opt/scodi/releases 2>/dev/null || true
  echo "Lien courant : $(readlink -f /opt/scodi/current 2>/dev/null || echo 'absent')"
fi

echo ""
echo "========================================================================"
echo " FIN AUDIT PASSIF VPS"
echo "========================================================================"
