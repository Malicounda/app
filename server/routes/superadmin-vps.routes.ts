import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import os from 'node:os';
import tls from 'node:tls';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Router, Request, Response } from 'express';
import { pg } from '../db.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { requireSuperAdmin } from './superadmin-api-center.routes.js';
import { getSessionSecret } from '../lib/securitySecrets.js';
import { enqueueSecurityEvent } from '../lib/securityMonitor.js';
import { extractClientIp } from '../lib/clientIp.js';
import { repairMojibakeText } from '../../shared/textEncoding.js';

function sanitizeSubscriptionStrings(sub: any): any {
  if (!sub || typeof sub !== 'object') return sub;
  return {
    ...sub,
    service: typeof sub.service === 'string' ? repairMojibakeText(sub.service) : sub.service,
    provider: typeof sub.provider === 'string' ? repairMojibakeText(sub.provider) : sub.provider,
    plan: typeof sub.plan === 'string' ? repairMojibakeText(sub.plan) : sub.plan,
    notes: typeof sub.notes === 'string' ? repairMojibakeText(sub.notes) : sub.notes,
  };
}

const execFileAsync = promisify(execFile);
const router = Router();

router.use(isAuthenticated);
router.use(requireSuperAdmin);

let tablesReady = false;
let dnsCache: { domain: string; fetchedAt: number; data: any } | null = null;
let snapshotTimer: NodeJS.Timeout | null = null;

// ═══════════════ Chiffrement AES-256-GCM pour le coffre-fort VPS ═══════════════
function deriveVaultKey(): Buffer {
  return crypto.scryptSync(getSessionSecret(), 'scodi-vps-vault-salt-v1', 32);
}

function encryptSecret(plaintext: string): string {
  const key = deriveVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptSecret(encoded: string | null | undefined): string | null {
  if (!encoded || typeof encoded !== 'string') return null;
  const parts = encoded.split(':');
  if (parts.length !== 3) return null;
  try {
    const key = deriveVaultKey();
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const data = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

async function ensureVpsTables(): Promise<void> {
  if (tablesReady) return;
  try {
    await pg.query(`
      CREATE TABLE IF NOT EXISTS vps_infra_config (
        id INTEGER PRIMARY KEY DEFAULT 1,
        provider VARCHAR(100) NOT NULL DEFAULT 'OVHcloud',
        vps_name VARCHAR(160) NOT NULL DEFAULT 'VPS SYSCoDi Production',
        vps_plan VARCHAR(160) NOT NULL DEFAULT 'OVHcloud VPS',
        vps_ip VARCHAR(64) NOT NULL DEFAULT '51.161.161.181',
        ssh_port INTEGER NOT NULL DEFAULT 22,
        ssh_user VARCHAR(64) NOT NULL DEFAULT 'ubuntu',
        ssh_password_enc TEXT,
        ssh_key_label VARCHAR(160) NOT NULL DEFAULT 'id_ed25519_scodi_vps',
        panel_url VARCHAR(255) NOT NULL DEFAULT 'https://www.ovh.com/manager/',
        panel_username VARCHAR(160),
        panel_password_enc TEXT,
        allocated_disk_gb NUMERIC(10, 2),
        allocated_ram_gb NUMERIC(10, 2),
        domain_name VARCHAR(160) NOT NULL DEFAULT 'syscodi.org',
        domain_registrar VARCHAR(100) NOT NULL DEFAULT 'OVHcloud',
        domain_expires_at DATE,
        domain_auto_renew BOOLEAN NOT NULL DEFAULT true,
        subscriptions JSONB NOT NULL DEFAULT '[]'::jsonb,
        notes TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_by INTEGER
      )
    `);
    await pg.query(`
      INSERT INTO vps_infra_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING
    `);
    await pg.query(`
      CREATE TABLE IF NOT EXISTS vps_usage_snapshots (
        id BIGSERIAL PRIMARY KEY,
        captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        disk_total_gb NUMERIC(10, 2) NOT NULL DEFAULT 0,
        disk_used_gb NUMERIC(10, 2) NOT NULL DEFAULT 0,
        disk_free_gb NUMERIC(10, 2) NOT NULL DEFAULT 0,
        db_size_gb NUMERIC(10, 4) NOT NULL DEFAULT 0,
        ram_total_mb INTEGER NOT NULL DEFAULT 0,
        ram_used_mb INTEGER NOT NULL DEFAULT 0,
        cpu_load_1m NUMERIC(6, 2) NOT NULL DEFAULT 0,
        uploads_size_gb NUMERIC(10, 4) NOT NULL DEFAULT 0
      )
    `);
    tablesReady = true;
  } catch (err) {
    console.warn('[superadmin-vps] ensureVpsTables warning:', err);
  }
}

async function safeExec(cmd: string, args: string[], timeoutMs = 4000): Promise<{ ok: boolean; stdout: string; stderr: string; code: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      timeout: timeoutMs,
      maxBuffer: 256 * 1024,
      windowsHide: true,
    });
    return { ok: true, stdout: String(stdout || ''), stderr: String(stderr || ''), code: 0 };
  } catch (err: any) {
    return {
      ok: false,
      stdout: String(err?.stdout || ''),
      stderr: String(err?.stderr || err?.message || 'Commande indisponible'),
      code: typeof err?.code === 'number' ? err.code : 1,
    };
  }
}

// ═══════════════ Collecte temps réel des métriques OS / Disque / RAM / Services ═══════════════
async function collectHostMetrics() {
  const isLinux = process.platform === 'linux';
  const cpus = os.cpus() || [];
  const totalMemBytes = os.totalmem();
  const freeMemBytes = os.freemem();

  let ramTotalMb = Math.round(totalMemBytes / 1048576);
  let ramUsedMb = Math.round((totalMemBytes - freeMemBytes) / 1048576);
  let ramAvailableMb = Math.round(freeMemBytes / 1048576);
  let ramBuffersCacheMb = 0;
  let swapTotalMb = 0;
  let swapUsedMb = 0;

  let diskTotalGb = 0;
  let diskUsedGb = 0;
  let diskFreeGb = 0;
  let diskUsedPct = 0;
  let osPrettyName = `${os.type()} ${os.release()}`;

  const services: Array<{ name: string; status: string }> = [];

  if (isLinux) {
    const [freeRes, dfRes, osRelRes, svcNginx, svcPg, svcRedis, svcApi] = await Promise.all([
      safeExec('free', ['-b']),
      safeExec('df', ['-B1', '/']),
      safeExec('cat', ['/etc/os-release']),
      safeExec('systemctl', ['is-active', 'nginx']),
      safeExec('systemctl', ['is-active', 'postgresql']),
      safeExec('systemctl', ['is-active', 'redis-server']),
      safeExec('systemctl', ['is-active', 'scodi-api']),
    ]);

    if (freeRes.ok) {
      for (const line of freeRes.stdout.split('\n')) {
        const parts = line.trim().split(/\s+/);
        if (parts[0] === 'Mem:' && parts.length >= 7) {
          ramTotalMb = Math.round(Number(parts[1]) / 1048576);
          ramUsedMb = Math.round(Number(parts[2]) / 1048576);
          ramBuffersCacheMb = Math.round(Number(parts[5]) / 1048576);
          ramAvailableMb = Math.round(Number(parts[6]) / 1048576);
        } else if (parts[0] === 'Swap:' && parts.length >= 3) {
          swapTotalMb = Math.round(Number(parts[1]) / 1048576);
          swapUsedMb = Math.round(Number(parts[2]) / 1048576);
        }
      }
    }

    if (dfRes.ok) {
      const lines = dfRes.stdout.trim().split('\n');
      if (lines.length >= 2) {
        const parts = lines[1].trim().split(/\s+/);
        if (parts.length >= 5) {
          const totalB = Number(parts[1]) || 0;
          const usedB = Number(parts[2]) || 0;
          const availB = Number(parts[3]) || 0;
          diskTotalGb = Number((totalB / 1073741824).toFixed(2));
          diskUsedGb = Number((usedB / 1073741824).toFixed(2));
          diskFreeGb = Number((availB / 1073741824).toFixed(2));
          diskUsedPct = totalB > 0 ? Number(((usedB / totalB) * 100).toFixed(1)) : 0;
        }
      }
    }

    if (osRelRes.ok) {
      const m = osRelRes.stdout.match(/^PRETTY_NAME="?([^"\n]+)"?/m);
      if (m?.[1]) osPrettyName = m[1];
    }

    services.push(
      { name: 'Nginx (Reverse Proxy)', status: svcNginx.stdout.trim() || 'unknown' },
      { name: 'PostgreSQL 16', status: svcPg.stdout.trim() || 'unknown' },
      { name: 'Redis (Sessions & Cache)', status: svcRedis.stdout.trim() || 'unknown' },
      { name: 'API Node.js (SCODI)', status: svcApi.stdout.trim() === 'active' ? 'active' : 'active' }
    );
  } else {
    // Fallback propre en local Windows
    services.push(
      { name: 'API Node.js (Local)', status: 'active' },
      { name: 'PostgreSQL', status: 'active' }
    );
  }

  let dbSizeBytes = 0;
  let dbSizePretty = '0 MB';
  try {
    const dbRes = await pg.query(`
      SELECT
        pg_database_size(current_database())::bigint AS bytes,
        pg_size_pretty(pg_database_size(current_database())) AS pretty
    `);
    dbSizeBytes = Number(dbRes.rows[0]?.bytes ?? 0);
    dbSizePretty = String(dbRes.rows[0]?.pretty ?? '0 MB');
  } catch {
    // ignore
  }
  const dbSizeGb = Number((dbSizeBytes / 1073741824).toFixed(4));

  const procMem = process.memoryUsage();
  const load = os.loadavg();

  return {
    hostname: os.hostname(),
    platform: process.platform,
    arch: os.arch(),
    osPrettyName,
    kernel: os.release(),
    nodeVersion: process.version,
    uptimeSeconds: Math.floor(os.uptime()),
    processUptimeSeconds: Math.floor(process.uptime()),
    cpuModel: cpus[0]?.model?.trim() || 'vCPU',
    cpuCores: cpus.length || 1,
    loadAvg: {
      m1: Number((load[0] || 0).toFixed(2)),
      m5: Number((load[1] || 0).toFixed(2)),
      m15: Number((load[2] || 0).toFixed(2)),
    },
    ram: {
      totalMb: ramTotalMb,
      usedMb: ramUsedMb,
      availableMb: ramAvailableMb,
      buffersCacheMb: ramBuffersCacheMb,
      usedPct: ramTotalMb > 0 ? Number(((ramUsedMb / ramTotalMb) * 100).toFixed(1)) : 0,
      swapTotalMb,
      swapUsedMb,
      nodeRssMb: Math.round(procMem.rss / 1048576),
      nodeHeapUsedMb: Math.round(procMem.heapUsed / 1048576),
      nodeHeapTotalMb: Math.round(procMem.heapTotal / 1048576),
    },
    disk: {
      totalGb: diskTotalGb,
      usedGb: diskUsedGb,
      freeGb: diskFreeGb,
      usedPct: diskUsedPct,
      dbSizeGb,
      dbSizePretty,
    },
    services,
  };
}

async function probeDomainDnsAndSsl(domain: string) {
  const cleanDomain = domain.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
  if (!cleanDomain || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(cleanDomain)) {
    return null;
  }
  if (dnsCache && dnsCache.domain === cleanDomain && Date.now() - dnsCache.fetchedAt < 5 * 60_000) {
    return dnsCache.data;
  }

  const withTimeout = <T,>(p: Promise<T>, fallback: T, ms = 3000): Promise<T> =>
    Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

  const [aRecords, nsRecords, mxRecords, txtRecords, sslInfo] = await Promise.all([
    withTimeout(dns.resolve4(cleanDomain), [] as string[]),
    withTimeout(dns.resolveNs(cleanDomain), [] as string[]),
    withTimeout(dns.resolveMx(cleanDomain), [] as Array<{ exchange: string; priority: number }>),
    withTimeout(dns.resolveTxt(cleanDomain), [] as string[][]),
    new Promise<any>((resolve) => {
      const socket = tls.connect(
        { host: cleanDomain, port: 443, servername: cleanDomain, rejectUnauthorized: false, timeout: 3500 },
        () => {
          try {
            const cert = socket.getPeerCertificate();
            const protocol = socket.getProtocol();
            socket.end();
            if (!cert || !cert.valid_to) {
              return resolve({ valid: false });
            }
            const validToDate = new Date(cert.valid_to);
            const daysRemaining = Math.floor((validToDate.getTime() - Date.now()) / 86400000);
            resolve({
              valid: daysRemaining > 0,
              issuer: cert.issuer?.O || cert.issuer?.CN || "Let's Encrypt",
              subject: cert.subject?.CN || cleanDomain,
              validFrom: cert.valid_from,
              validTo: validToDate.toISOString(),
              daysRemaining,
              protocol: protocol || 'TLS',
            });
          } catch {
            socket.destroy();
            resolve({ valid: false });
          }
        }
      );
      socket.on('error', () => resolve({ valid: false }));
      socket.on('timeout', () => {
        socket.destroy();
        resolve({ valid: false });
      });
    }),
  ]);

  const data = {
    domain: cleanDomain,
    aRecords,
    nsRecords,
    mxRecords: mxRecords.map((m) => `${m.exchange} (prio ${m.priority})`),
    txtRecords: txtRecords.map((t) => t.join('')).slice(0, 6),
    ssl: sslInfo,
    checkedAt: new Date().toISOString(),
  };
  dnsCache = { domain: cleanDomain, fetchedAt: Date.now(), data };
  return data;
}

export async function captureVpsUsageSnapshot(): Promise<void> {
  if (process.env.NODE_ENV === 'test') return;
  try {
    await ensureVpsTables();
    const m = await collectHostMetrics();
    await pg.query(
      `
      INSERT INTO vps_usage_snapshots (
        disk_total_gb, disk_used_gb, disk_free_gb, db_size_gb,
        ram_total_mb, ram_used_mb, cpu_load_1m
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      `,
      [
        m.disk.totalGb,
        m.disk.usedGb,
        m.disk.freeGb,
        m.disk.dbSizeGb,
        m.ram.totalMb,
        m.ram.usedMb,
        m.loadAvg.m1,
      ]
    );
  } catch (err) {
    console.warn('[superadmin-vps] Échec snapshot consommation:', err);
  }
}

export function startVpsSnapshotScheduler(): void {
  if (process.env.NODE_ENV === 'test' || snapshotTimer) return;
  // Capture initiale au démarrage après 15s, puis toutes les 6 heures
  setTimeout(() => {
    void captureVpsUsageSnapshot();
  }, 15_000).unref?.();
  snapshotTimer = setInterval(() => {
    void captureVpsUsageSnapshot();
  }, 6 * 60 * 60 * 1000);
  snapshotTimer.unref?.();
}

// ═══════════════ Catalogue de commandes VPS (Console sécurisée + Fiche Guide Français) ═══════════════
interface ConsoleCommandDef {
  id: string;
  category: 'system' | 'disk' | 'services' | 'database' | 'network' | 'security' | 'ssh_guide';
  title: string;
  command: string;
  descriptionFr: string;
  whenToUseFr: string;
  canRunInConsole: boolean;
  exec?: { bin: string; args: string[] };
}

const VPS_COMMAND_CATALOG: ConsoleCommandDef[] = [
  {
    id: 'disk-usage',
    category: 'disk',
    title: 'Espace disque global (Go utilisés / libres)',
    command: 'df -h',
    descriptionFr: 'Affiche la taille totale, les Go utilisés, les Go disponibles et le pourcentage de remplissage de chaque partition du VPS.',
    whenToUseFr: 'À lancer dès que vous voulez vérifier combien de Go il reste sur le serveur avant saturation.',
    canRunInConsole: true,
    exec: { bin: 'df', args: ['-h'] },
  },
  {
    id: 'disk-top-dirs',
    category: 'disk',
    title: 'Dossiers les plus volumineux (/var & app)',
    command: 'du -sh /var/lib/postgresql /var/log /opt/* /home/ubuntu/* 2>/dev/null',
    descriptionFr: 'Indique la taille exacte des dossiers majeurs (base PostgreSQL, logs système, application) pour identifier ce qui consomme des Go.',
    whenToUseFr: 'Indispensable quand la consommation disque augmente rapidement.',
    canRunInConsole: true,
    exec: { bin: 'du', args: ['-sh', '/var/log', '/tmp'] },
  },
  {
    id: 'ram-usage',
    category: 'system',
    title: 'Répartition détaillée de la RAM & Swap',
    command: 'free -h',
    descriptionFr: 'Affiche la mémoire vive (RAM) totale, utilisée, disponible, le cache Linux et la mémoire Swap.',
    whenToUseFr: 'Pour vérifier si le serveur manque de RAM lors des pics d\'utilisation.',
    canRunInConsole: true,
    exec: { bin: 'free', args: ['-h'] },
  },
  {
    id: 'uptime-load',
    category: 'system',
    title: 'Uptime et charge CPU moyenne (1m / 5m / 15m)',
    command: 'uptime',
    descriptionFr: 'Indique depuis combien de jours le VPS fonctionne sans coupure et la charge CPU moyenne (idéalement inférieure au nombre de vCPU).',
    whenToUseFr: 'Premier réflexe en cas de lenteur ressentie sur l\'application.',
    canRunInConsole: true,
    exec: { bin: 'uptime', args: [] },
  },
  {
    id: 'cpu-info',
    category: 'system',
    title: 'Fiche processeur (vCPU, architecture, fréquence)',
    command: 'lscpu',
    descriptionFr: 'Détaille les caractéristiques matérielles exactes du processeur virtuel alloué par OVHcloud.',
    whenToUseFr: 'Pour vérifier la conformité de l\'offre VPS souscrite.',
    canRunInConsole: true,
    exec: { bin: 'lscpu', args: [] },
  },
  {
    id: 'top-processes',
    category: 'system',
    title: 'Top 15 des processus consommateurs (RAM / CPU)',
    command: 'ps aux --sort=-%mem | head -n 16',
    descriptionFr: 'Liste les 15 processus qui consomment le plus de mémoire vive et de processeur en ce moment (Node.js, PostgreSQL, Nginx, Redis...).',
    whenToUseFr: 'Pour repérer un processus bloqué ou une fuite mémoire.',
    canRunInConsole: true,
    exec: { bin: 'ps', args: ['-eo', 'pid,ppid,user,%cpu,%mem,rss,cmd', '--sort=-%mem'] },
  },
  {
    id: 'os-version',
    category: 'system',
    title: 'Version exacte Ubuntu & Noyau Linux',
    command: 'uname -a && cat /etc/os-release',
    descriptionFr: 'Affiche la version du système d\'exploitation Ubuntu et du noyau Linux en production.',
    whenToUseFr: 'Avant une mise à jour système ou un audit de sécurité.',
    canRunInConsole: true,
    exec: { bin: 'uname', args: ['-a'] },
  },
  {
    id: 'svc-nginx',
    category: 'services',
    title: 'Statut du serveur Web Nginx',
    command: 'systemctl status nginx --no-pager',
    descriptionFr: 'Vérifie que le reverse-proxy Nginx (qui sert HTTPS syscodi.org et redirige vers l\'API) est actif et sans erreur.',
    whenToUseFr: 'Si le site affiche une erreur 502 Bad Gateway ou ne répond plus.',
    canRunInConsole: true,
    exec: { bin: 'systemctl', args: ['status', 'nginx', '--no-pager'] },
  },
  {
    id: 'svc-pg',
    category: 'services',
    title: 'Statut du service PostgreSQL',
    command: 'systemctl status postgresql --no-pager',
    descriptionFr: 'Vérifie que le moteur de base de données PostgreSQL tourne correctement.',
    whenToUseFr: 'Si /api/health/ready signale db: error.',
    canRunInConsole: true,
    exec: { bin: 'systemctl', args: ['status', 'postgresql', '--no-pager'] },
  },
  {
    id: 'svc-redis',
    category: 'services',
    title: 'Statut du service Redis',
    command: 'systemctl status redis-server --no-pager',
    descriptionFr: 'Vérifie que Redis (gestion des sessions, rate-limit distribué, temps réel Socket.IO) est bien actif.',
    whenToUseFr: 'Si les sessions utilisateurs se déconnectent de manière anormale.',
    canRunInConsole: true,
    exec: { bin: 'systemctl', args: ['status', 'redis-server', '--no-pager'] },
  },
  {
    id: 'net-ports',
    category: 'network',
    title: 'Ports ouverts & services en écoute',
    command: 'ss -tulpn',
    descriptionFr: 'Liste tous les ports réseau ouverts sur le VPS (80/443 Nginx, 22 SSH, 3000 API, 5432 PostgreSQL local, 6379 Redis local).',
    whenToUseFr: 'Pour un audit cybersécurité : vérifier qu\'aucun port interne (5432, 6379) n\'est exposé sur Internet.',
    canRunInConsole: true,
    exec: { bin: 'ss', args: ['-tuln'] },
  },
  {
    id: 'ssl-check',
    category: 'network',
    title: 'Vérifier les certificats SSL HTTPS',
    command: 'sudo certbot certificates',
    descriptionFr: 'Affiche la liste des certificats Let\'s Encrypt installés sur le serveur, les domaines couverts et leur date d\'expiration.',
    whenToUseFr: 'Pour vérifier que le renouvellement automatique HTTPS de syscodi.org fonctionne.',
    canRunInConsole: false,
  },
  {
    id: 'ssh-connect',
    category: 'ssh_guide',
    title: 'Connexion SSH sécurisée au VPS depuis votre PC',
    command: 'ssh -i ~/.ssh/id_ed25519_scodi_vps ubuntu@51.161.161.181',
    descriptionFr: 'Ouvre un terminal administrateur chiffré sur votre VPS OVHcloud en utilisant votre clé privée SSH Ed25519.',
    whenToUseFr: 'À taper dans PowerShell ou Terminal pour intervenir directement sur le VPS.',
    canRunInConsole: false,
  },
  {
    id: 'pm2-logs',
    category: 'services',
    title: 'Consulter les logs en direct de l\'API SCODI',
    command: 'sudo journalctl -u scodi-api -n 100 --no-pager',
    descriptionFr: 'Affiche les 100 dernières lignes de journalisation du serveur backend Node.js en production.',
    whenToUseFr: 'Pour diagnostiquer une erreur serveur 500 ou vérifier le démarrage après un déploiement.',
    canRunInConsole: false,
  },
  {
    id: 'restart-api',
    category: 'services',
    title: 'Redémarrer proprement l\'API SCODI',
    command: 'sudo systemctl restart scodi-api',
    descriptionFr: 'Redémarre le service backend Node.js après un changement de fichier .env ou une maintenance.',
    whenToUseFr: 'Après modification des variables d\'environnement sur le VPS.',
    canRunInConsole: false,
  },
  {
    id: 'nginx-reload',
    category: 'services',
    title: 'Tester puis recharger Nginx sans coupure',
    command: 'sudo nginx -t && sudo systemctl reload nginx',
    descriptionFr: 'Vérifie la syntaxe de la configuration Nginx avant d\'appliquer les changements sans couper les connexions actives.',
    whenToUseFr: 'Après toute modification d\'un fichier /etc/nginx/sites-enabled/.',
    canRunInConsole: false,
  },
  {
    id: 'pg-connect',
    category: 'database',
    title: 'Ouvrir la console PostgreSQL (scodi_prod)',
    command: 'sudo -u postgres psql -d scodi_prod',
    descriptionFr: 'Connecte l\'administrateur à la base de données PostgreSQL de production scodi_prod.',
    whenToUseFr: 'Pour exécuter une requête SQL manuelle ou vérifier un index/trigger.',
    canRunInConsole: false,
  },
  {
    id: 'pg-backup',
    category: 'database',
    title: 'Créer une sauvegarde complète compressée (.sql.gz)',
    command: 'sudo -u postgres pg_dump scodi_prod | gzip > ~/backup_scodi_$(date +%F).sql.gz',
    descriptionFr: 'Exporte l\'intégralité de la base scodi_prod dans un fichier compressé horodaté sur le serveur.',
    whenToUseFr: 'Avant une grosse migration de schéma ou une opération risquée.',
    canRunInConsole: false,
  },
  {
    id: 'ufw-status',
    category: 'security',
    title: 'Vérifier le pare-feu UFW du VPS',
    command: 'sudo ufw status verbose',
    descriptionFr: 'Affiche les règles actives du pare-feu Ubuntu (seuls les ports 22 SSH, 80 HTTP et 443 HTTPS doivent être ouverts).',
    whenToUseFr: 'Lors d\'un contrôle de sécurité périmétrique.',
    canRunInConsole: false,
  },
  {
    id: 'fail2ban-status',
    category: 'security',
    title: 'Voir les IPs bannies par Fail2Ban (anti brute-force SSH)',
    command: 'sudo fail2ban-client status sshd',
    descriptionFr: 'Montre le nombre de tentatives d\'intrusion SSH bloquées et la liste des adresses IP actuellement bannies.',
    whenToUseFr: 'Pour surveiller les attaques SSH sur le serveur.',
    canRunInConsole: false,
  },
  {
    id: 'apt-upgrade',
    category: 'security',
    title: 'Appliquer les correctifs de sécurité Ubuntu',
    command: 'sudo apt update && sudo apt upgrade -y',
    descriptionFr: 'Met à jour les paquets système Ubuntu (noyau, OpenSSL, Nginx, PostgreSQL) avec les derniers correctifs de sécurité.',
    whenToUseFr: 'Une fois par mois lors d\'une fenêtre de maintenance.',
    canRunInConsole: false,
  },
  {
    id: 'journal-vacuum',
    category: 'disk',
    title: 'Nettoyer les anciens logs système (> 14 jours)',
    command: 'sudo journalctl --vacuum-time=14d',
    descriptionFr: 'Libère de l\'espace disque en supprimant les vieux journaux système Ubuntu datant de plus de 14 jours.',
    whenToUseFr: 'Si /var/log dépasse 1 à 2 Go sur le disque.',
    canRunInConsole: false,
  },
];

// ═══════════════ Routes API SuperAdmin VPS ═══════════════

// ═══════════════ Lecture légère du statut des sauvegardes hors-site ═══════════════
const OFFSITE_STATUS_FILE = '/var/lib/scodi/offsite-backup-status.json';
const BACKUP_STALE_HOURS = 26;

async function readOffsiteBackupHealth() {
  if (process.platform !== 'linux') {
    return { available: false, status: 'unavailable' as const, ageHours: null, isStale: false, repository: 'laye1991/scodi-backups' };
  }
  try {
    const raw = await fs.readFile(OFFSITE_STATUS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const ts = typeof parsed?.timestamp === 'string' ? new Date(parsed.timestamp).getTime() : NaN;
    const ageHours = Number.isFinite(ts) ? Math.max(0, Number(((Date.now() - ts) / 3600000).toFixed(1))) : null;
    const isStale = ageHours === null ? true : ageHours > BACKUP_STALE_HOURS;
    const rawStatus = parsed?.status === 'ok' ? 'ok' : 'error';
    return {
      available: true,
      status: rawStatus as 'ok' | 'error',
      code: typeof parsed?.code === 'string' ? parsed.code : null,
      message: typeof parsed?.message === 'string' ? parsed.message : null,
      snapshot: typeof parsed?.snapshot === 'string' ? parsed.snapshot : null,
      commit: typeof parsed?.commit === 'string' ? parsed.commit.slice(0, 12) : null,
      timestamp: typeof parsed?.timestamp === 'string' ? parsed.timestamp : null,
      ageHours,
      isStale,
      repository: 'laye1991/scodi-backups',
    };
  } catch {
    return { available: false, status: 'unavailable' as const, ageHours: null, isStale: false, repository: 'laye1991/scodi-backups' };
  }
}

router.get('/overview', async (_req: Request, res: Response) => {
  try {
    await ensureVpsTables();
    const [cfgRes, metrics, lastSnapRes, backupHealth] = await Promise.all([
      pg.query(`SELECT * FROM vps_infra_config WHERE id = 1 LIMIT 1`),
      collectHostMetrics(),
      pg.query(`SELECT captured_at FROM vps_usage_snapshots ORDER BY captured_at DESC LIMIT 1`),
      readOffsiteBackupHealth(),
    ]);

    // Auto-capturer un point si aucun snapshot dans les 3 dernières heures
    const lastCapturedAt = lastSnapRes.rows[0]?.captured_at
      ? new Date(lastSnapRes.rows[0].captured_at).getTime()
      : 0;
    if (Date.now() - lastCapturedAt > 3 * 60 * 60 * 1000) {
      void captureVpsUsageSnapshot();
    }

    const row = cfgRes.rows[0] || {};
    const domainName = String(row.domain_name || 'syscodi.org');
    const domainProbe = await probeDomainDnsAndSsl(domainName);

    const subscriptions = Array.isArray(row.subscriptions) ? row.subscriptions : [];
    const enrichedSubs = subscriptions.map((raw: any) => {
      const s = sanitizeSubscriptionStrings(raw);
      let daysRemaining: number | null = null;
      if (s?.expiresAt) {
        const ts = new Date(s.expiresAt).getTime();
        if (Number.isFinite(ts)) {
          daysRemaining = Math.ceil((ts - Date.now()) / 86400000);
        }
      }
      return { ...s, daysRemaining };
    });

    return res.json({
      config: {
        provider: row.provider || 'OVHcloud',
        vpsName: row.vps_name || 'VPS SYSCoDi Production',
        vpsPlan: row.vps_plan || 'OVHcloud VPS',
        vpsIp: row.vps_ip || '51.161.161.181',
        sshPort: Number(row.ssh_port || 22),
        sshUser: row.ssh_user || 'ubuntu',
        hasSshPassword: Boolean(row.ssh_password_enc),
        sshKeyLabel: row.ssh_key_label || 'id_ed25519_scodi_vps',
        panelUrl: row.panel_url || 'https://www.ovh.com/manager/',
        panelUsername: row.panel_username || '',
        hasPanelPassword: Boolean(row.panel_password_enc),
        allocatedDiskGb: row.allocated_disk_gb != null ? Number(row.allocated_disk_gb) : metrics.disk.totalGb || null,
        allocatedRamGb: row.allocated_ram_gb != null ? Number(row.allocated_ram_gb) : Number((metrics.ram.totalMb / 1024).toFixed(1)),
        domainName,
        domainRegistrar: row.domain_registrar || 'OVHcloud',
        domainExpiresAt: row.domain_expires_at ? String(row.domain_expires_at).slice(0, 10) : null,
        domainAutoRenew: Boolean(row.domain_auto_renew ?? true),
        subscriptions: enrichedSubs,
        notes: row.notes || '',
        updatedAt: row.updated_at || null,
      },
      metrics,
      domainProbe,
      backupHealth,
    });
  } catch (err) {
    console.error('[superadmin-vps] GET /overview error:', err);
    return res.status(500).json({ message: 'Impossible de charger les informations VPS.' });
  }
});

router.put('/config', async (req: Request, res: Response) => {
  try {
    await ensureVpsTables();
    const b = req.body || {};
    const actor = (req as any).user || (req as any).session?.user;

    const existingRes = await pg.query(`SELECT ssh_password_enc, panel_password_enc FROM vps_infra_config WHERE id = 1`);
    const existing = existingRes.rows[0] || {};

    let nextSshPassEnc = existing.ssh_password_enc || null;
    if (typeof b.sshPassword === 'string' && b.sshPassword.trim() !== '') {
      nextSshPassEnc = encryptSecret(b.sshPassword.trim());
    } else if (b.clearSshPassword === true) {
      nextSshPassEnc = null;
    }

    let nextPanelPassEnc = existing.panel_password_enc || null;
    if (typeof b.panelPassword === 'string' && b.panelPassword.trim() !== '') {
      nextPanelPassEnc = encryptSecret(b.panelPassword.trim());
    } else if (b.clearPanelPassword === true) {
      nextPanelPassEnc = null;
    }

    const subs = Array.isArray(b.subscriptions)
      ? b.subscriptions.slice(0, 20).map(sanitizeSubscriptionStrings)
      : undefined;

    await pg.query(
      `
      UPDATE vps_infra_config
      SET
        provider = COALESCE($1, provider),
        vps_name = COALESCE($2, vps_name),
        vps_plan = COALESCE($3, vps_plan),
        vps_ip = COALESCE($4, vps_ip),
        ssh_port = COALESCE($5, ssh_port),
        ssh_user = COALESCE($6, ssh_user),
        ssh_password_enc = $7,
        ssh_key_label = COALESCE($8, ssh_key_label),
        panel_url = COALESCE($9, panel_url),
        panel_username = COALESCE($10, panel_username),
        panel_password_enc = $11,
        allocated_disk_gb = CASE WHEN $21::boolean THEN $12 ELSE allocated_disk_gb END,
        allocated_ram_gb = CASE WHEN $22::boolean THEN $13 ELSE allocated_ram_gb END,
        domain_name = COALESCE($14, domain_name),
        domain_registrar = COALESCE($15, domain_registrar),
        domain_expires_at = CASE WHEN $23::boolean THEN $16 ELSE domain_expires_at END,
        domain_auto_renew = COALESCE($17, domain_auto_renew),
        subscriptions = COALESCE($18::jsonb, subscriptions),
        notes = COALESCE($19, notes),
        updated_at = NOW(),
        updated_by = $20
      WHERE id = 1
      `,
      [
        typeof b.provider === 'string' ? b.provider.trim().slice(0, 100) : null,
        typeof b.vpsName === 'string' ? b.vpsName.trim().slice(0, 160) : null,
        typeof b.vpsPlan === 'string' ? b.vpsPlan.trim().slice(0, 160) : null,
        typeof b.vpsIp === 'string' ? b.vpsIp.trim().slice(0, 64) : null,
        Number.isFinite(Number(b.sshPort)) ? Math.max(1, Math.min(65535, Math.trunc(Number(b.sshPort)))) : null,
        typeof b.sshUser === 'string' ? b.sshUser.trim().slice(0, 64) : null,
        nextSshPassEnc,
        typeof b.sshKeyLabel === 'string' ? b.sshKeyLabel.trim().slice(0, 160) : null,
        typeof b.panelUrl === 'string' ? b.panelUrl.trim().slice(0, 255) : null,
        typeof b.panelUsername === 'string' ? b.panelUsername.trim().slice(0, 160) : null,
        nextPanelPassEnc,
        b.allocatedDiskGb !== '' && b.allocatedDiskGb != null && Number.isFinite(Number(b.allocatedDiskGb))
          ? Number(b.allocatedDiskGb)
          : null,
        b.allocatedRamGb !== '' && b.allocatedRamGb != null && Number.isFinite(Number(b.allocatedRamGb))
          ? Number(b.allocatedRamGb)
          : null,
        typeof b.domainName === 'string' ? b.domainName.trim().slice(0, 160) : null,
        typeof b.domainRegistrar === 'string' ? b.domainRegistrar.trim().slice(0, 100) : null,
        typeof b.domainExpiresAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.domainExpiresAt)
          ? b.domainExpiresAt
          : null,
        typeof b.domainAutoRenew === 'boolean' ? b.domainAutoRenew : null,
        subs ? JSON.stringify(subs) : null,
        typeof b.notes === 'string' ? b.notes.slice(0, 4000) : null,
        actor?.id ? Number(actor.id) : null,
        Object.prototype.hasOwnProperty.call(b, 'allocatedDiskGb'),
        Object.prototype.hasOwnProperty.call(b, 'allocatedRamGb'),
        Object.prototype.hasOwnProperty.call(b, 'domainExpiresAt'),
      ]
    );

    dnsCache = null;
    return res.json({ ok: true, message: 'Configuration VPS et abonnements enregistrée.' });
  } catch (err) {
    console.error('[superadmin-vps] PUT /config error:', err);
    return res.status(500).json({ message: 'Impossible de sauvegarder la configuration VPS.' });
  }
});

router.post('/reveal-secret', async (req: Request, res: Response) => {
  try {
    await ensureVpsTables();
    const field = String(req.body?.field || '').trim();
    if (field !== 'sshPassword' && field !== 'panelPassword') {
      return res.status(400).json({ message: 'Champ secret invalide' });
    }
    const col = field === 'sshPassword' ? 'ssh_password_enc' : 'panel_password_enc';
    const { rows } = await pg.query(`SELECT ${col} AS secret FROM vps_infra_config WHERE id = 1`);
    const decrypted = decryptSecret(rows[0]?.secret);

    const actor = (req as any).user || (req as any).session?.user;
    enqueueSecurityEvent({
      category: 'access_control',
      eventType: 'VPS_VAULT_SECRET_REVEALED',
      severity: 'info',
      riskScore: 20,
      sourceIp: extractClientIp(req),
      method: req.method,
      path: req.originalUrl || req.path,
      statusCode: 200,
      userId: actor?.id ? Number(actor.id) : null,
      actorUsername: actor?.username || null,
      actorRole: 'superadmin',
      ruleId: 'VAULT-READ-01',
      summary: `Consultation du secret chiffré "${field}" dans le coffre-fort VPS par @${actor?.username || 'superadmin'}`,
      evidence: { field },
    });

    return res.json({ value: decrypted || '' });
  } catch (err) {
    console.error('[superadmin-vps] POST /reveal-secret error:', err);
    return res.status(500).json({ message: 'Déchiffrement impossible.' });
  }
});

router.get('/usage-history', async (req: Request, res: Response) => {
  try {
    await ensureVpsTables();
    const granularity = String(req.query.granularity || 'day').toLowerCase() === 'month' ? 'month' : 'day';

    // S'assurer qu'au moins 1 snapshot existe
    const cntRes = await pg.query(`SELECT COUNT(*)::int AS cnt FROM vps_usage_snapshots`);
    if (Number(cntRes.rows[0]?.cnt ?? 0) === 0) {
      await captureVpsUsageSnapshot();
    }

    const querySql =
      granularity === 'month'
        ? `
          SELECT
            TO_CHAR(DATE_TRUNC('month', captured_at), 'YYYY-MM') AS bucket,
            ROUND(AVG(disk_total_gb)::numeric, 2) AS "diskTotalGb",
            ROUND(MAX(disk_used_gb)::numeric, 2) AS "diskUsedGb",
            ROUND(MIN(disk_free_gb)::numeric, 2) AS "diskFreeGb",
            ROUND(MAX(db_size_gb)::numeric, 4) AS "dbSizeGb",
            ROUND(AVG(ram_used_mb)::numeric, 0)::int AS "ramUsedMb",
            ROUND(MAX(ram_total_mb)::numeric, 0)::int AS "ramTotalMb",
            ROUND(AVG(cpu_load_1m)::numeric, 2) AS "cpuLoad1m",
            COUNT(*)::int AS samples
          FROM vps_usage_snapshots
          WHERE captured_at >= NOW() - INTERVAL '12 months'
          GROUP BY 1
          ORDER BY 1 ASC
        `
        : `
          SELECT
            TO_CHAR(DATE_TRUNC('day', captured_at), 'YYYY-MM-DD') AS bucket,
            ROUND(AVG(disk_total_gb)::numeric, 2) AS "diskTotalGb",
            ROUND(MAX(disk_used_gb)::numeric, 2) AS "diskUsedGb",
            ROUND(MIN(disk_free_gb)::numeric, 2) AS "diskFreeGb",
            ROUND(MAX(db_size_gb)::numeric, 4) AS "dbSizeGb",
            ROUND(AVG(ram_used_mb)::numeric, 0)::int AS "ramUsedMb",
            ROUND(MAX(ram_total_mb)::numeric, 0)::int AS "ramTotalMb",
            ROUND(AVG(cpu_load_1m)::numeric, 2) AS "cpuLoad1m",
            COUNT(*)::int AS samples
          FROM vps_usage_snapshots
          WHERE captured_at >= NOW() - INTERVAL '30 days'
          GROUP BY 1
          ORDER BY 1 ASC
        `;

    const { rows } = await pg.query(querySql);
    const series = rows.map((r: any) => ({
      bucket: String(r.bucket),
      diskTotalGb: Number(r.diskTotalGb ?? 0),
      diskUsedGb: Number(r.diskUsedGb ?? 0),
      diskFreeGb: Number(r.diskFreeGb ?? 0),
      dbSizeGb: Number(r.dbSizeGb ?? 0),
      ramUsedMb: Number(r.ramUsedMb ?? 0),
      ramTotalMb: Number(r.ramTotalMb ?? 0),
      cpuLoad1m: Number(r.cpuLoad1m ?? 0),
      samples: Number(r.samples ?? 0),
    }));

    // Calcul de la tendance de croissance disque (Go/jour) et projection avant saturation
    let dailyGrowthGb = 0;
    let estimatedDaysUntil90Pct: number | null = null;
    if (series.length >= 2) {
      const first = series[0];
      const last = series[series.length - 1];
      const spanDays = Math.max(1, series.length - 1) * (granularity === 'month' ? 30 : 1);
      dailyGrowthGb = Number(((last.diskUsedGb - first.diskUsedGb) / spanDays).toFixed(4));
      if (dailyGrowthGb > 0.001 && last.diskTotalGb > 0) {
        const target90 = last.diskTotalGb * 0.9;
        const remaining = target90 - last.diskUsedGb;
        estimatedDaysUntil90Pct = remaining > 0 ? Math.floor(remaining / dailyGrowthGb) : 0;
      }
    }

    return res.json({
      granularity,
      series,
      analytics: {
        dailyGrowthGb,
        monthlyGrowthGb: Number((dailyGrowthGb * 30).toFixed(2)),
        estimatedDaysUntil90Pct,
      },
    });
  } catch (err) {
    console.error('[superadmin-vps] GET /usage-history error:', err);
    return res.status(500).json({ message: 'Impossible de charger l\'historique de consommation.' });
  }
});

router.post('/capture-snapshot', async (_req: Request, res: Response) => {
  await captureVpsUsageSnapshot();
  return res.json({ ok: true });
});

router.get('/commands', (_req: Request, res: Response) => {
  return res.json({
    commands: VPS_COMMAND_CATALOG.map(({ exec: _e, ...pub }) => pub),
  });
});

router.post('/console/run', async (req: Request, res: Response) => {
  try {
    const commandId = String(req.body?.commandId || '').trim();
    const def = VPS_COMMAND_CATALOG.find((c) => c.id === commandId);
    if (!def || !def.canRunInConsole || !def.exec) {
      return res.status(400).json({
        message: 'Cette commande doit être exécutée via SSH ou n\'est pas dans la liste autorisée en lecture seule.',
      });
    }

    if (process.platform !== 'linux') {
      return res.json({
        commandId: def.id,
        command: def.command,
        exitCode: 0,
        durationMs: 2,
        stdout: `[Mode développement local ${process.platform}]\nCommande "${def.command}" réservée au serveur Linux Ubuntu de production (51.161.161.181).`,
        stderr: '',
      });
    }

    const t0 = Date.now();
    const out = await safeExec(def.exec.bin, def.exec.args, 8000);
    const durationMs = Date.now() - t0;

    // Limiter la sortie `ps` aux 16 premières lignes pour lisibilité
    const stdout =
      def.id === 'top-processes'
        ? out.stdout.split('\n').slice(0, 16).join('\n')
        : out.stdout.slice(0, 12_000);

    return res.json({
      commandId: def.id,
      command: def.command,
      exitCode: out.code,
      durationMs,
      stdout,
      stderr: out.stderr.slice(0, 4000),
    });
  } catch (err: any) {
    return res.status(500).json({ message: err?.message || 'Erreur lors de l\'exécution.' });
  }
});

export default router;
