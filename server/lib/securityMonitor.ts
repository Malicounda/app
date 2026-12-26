import crypto from 'node:crypto';
import os from 'node:os';
import type { NextFunction, Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { extractClientIp } from './clientIp.js';

export type SecurityCategory =
  | 'intrusion'
  | 'auth_security'
  | 'overload'
  | 'system_error'
  | 'database_security'
  | 'rate_limit'
  | 'access_control'
  | 'csp_violation';

export type SecuritySeverity = 'info' | 'warning' | 'high' | 'critical';

export interface SecurityEventInput {
  category: SecurityCategory;
  eventType: string;
  severity: SecuritySeverity;
  riskScore: number;
  sourceIp?: string | null;
  method?: string | null;
  path?: string | null;
  statusCode?: number | null;
  durationMs?: number | null;
  userId?: number | null;
  actorUsername?: string | null;
  actorRole?: string | null;
  userAgent?: string | null;
  ruleId?: string | null;
  mitreTactic?: string | null;
  summary: string;
  evidence?: Record<string, unknown>;
  dedupeKey?: string | null;
}

export interface LiveSystemVitals {
  capturedAt: string;
  uptimeSeconds: number;
  requestsLastMinute: number;
  errors5xxLastMinute: number;
  authFailuresLast5Min: number;
  activeTrackedIps: number;
  memoryRssMb: number;
  memoryHeapUsedMb: number;
  memoryHeapTotalMb: number;
  heapUsagePercent: number;
  cpuLoad1m: number;
  cpuCores: number;
  eventLoopLagMs: number;
  dbLatencyMs: number | null;
  dbActiveConnections: number | null;
  dbMaxConnections: number | null;
  healthLevel: 'nominal' | 'elevated' | 'degraded';
}

interface WafSignature {
  ruleId: string;
  eventType: string;
  severity: SecuritySeverity;
  riskScore: number;
  mitreTactic: string;
  label: string;
  regex: RegExp;
  inspectTarget: 'url' | 'all' | 'ua';
}

const WAF_SIGNATURES: WafSignature[] = [
  {
    ruleId: 'WAF-SQLI-01',
    eventType: 'SQLI_PROBE',
    severity: 'critical',
    riskScore: 92,
    mitreTactic: 'Initial Access (T1190 - Exploit Public-Facing App)',
    label: 'Tentative d\'injection SQL détectée',
    regex: /(\bunion\s+(?:all\s+)?select\b|\bselect\b.{0,40}\bfrom\s+information_schema\b|(?:'|")\s*(?:or|and)\s+(?:'|")?\d+(?:'|")?\s*=\s*(?:'|")?\d+|;\s*(?:drop|truncate|alter)\s+table\b|\b(?:pg_sleep|waitfor\s+delay|benchmark)\s*\()/i,
    inspectTarget: 'all',
  },
  {
    ruleId: 'WAF-XSS-01',
    eventType: 'XSS_PROBE',
    severity: 'high',
    riskScore: 82,
    mitreTactic: 'Execution (T1059.007 - JavaScript Injection)',
    label: 'Tentative d\'injection XSS détectée',
    regex: /(<\s*script\b|javascript\s*:|on(?:error|load|mouseover|focus)\s*=|<\s*iframe\b|document\.cookie)/i,
    inspectTarget: 'all',
  },
  {
    ruleId: 'WAF-TRAV-01',
    eventType: 'PATH_TRAVERSAL_PROBE',
    severity: 'high',
    riskScore: 85,
    mitreTactic: 'Discovery (T1083 - File & Directory Discovery)',
    label: 'Tentative de traversée de répertoire (Path Traversal)',
    regex: /(?:\.\.[\\/]|%2e%2e%2f|%2e%2e%5c|\/etc\/passwd|\/etc\/shadow|c:\\windows\\win\.ini)/i,
    inspectTarget: 'url',
  },
  {
    ruleId: 'WAF-SCAN-01',
    eventType: 'SENSITIVE_FILE_SCAN',
    severity: 'high',
    riskScore: 76,
    mitreTactic: 'Reconnaissance (T1595 - Active Scanning)',
    label: 'Scan de fichiers sensibles ou panneau admin exposé',
    regex: /(?:^|\/)(?:\.env(?:\.|$)|\.git(?:\/|$)|wp-admin|wp-login\.php|xmlrpc\.php|phpmyadmin|pma|adminer\.php|\.aws\/credentials|server-status|actuator\/env|config\.php\.bak|backup\.sql)/i,
    inspectTarget: 'url',
  },
  {
    ruleId: 'WAF-CMDI-01',
    eventType: 'COMMAND_INJECTION_PROBE',
    severity: 'critical',
    riskScore: 95,
    mitreTactic: 'Execution (T1059 - Command & Scripting Interpreter)',
    label: 'Tentative d\'injection de commande système',
    regex: /(?:;\s*(?:cat|ls|id|whoami|uname|wget|curl)\s+(?:\/|http)|\|\s*\/bin\/(?:sh|bash)|\$\(\s*(?:curl|wget|sh|bash)\b)/i,
    inspectTarget: 'all',
  },
  {
    ruleId: 'WAF-SCAN-UA-01',
    eventType: 'MALICIOUS_SCANNER_UA',
    severity: 'high',
    riskScore: 78,
    mitreTactic: 'Reconnaissance (T1595.002 - Vulnerability Scanning)',
    label: 'Outil de scan automatisé ou d\'attaque détecté',
    regex: /\b(sqlmap|nikto|nmap|masscan|gobuster|dirbuster|wpscan|acunetix|netsparker|nuclei|havij|zgrab|hydra|medusa|metasploit)\b/i,
    inspectTarget: 'ua',
  },
];

// Fenêtres glissantes en mémoire (ultra légères, bornées, O(1) amorti)
const MAX_TRACKED_KEYS = 2000;
const globalReqTimestamps: number[] = [];
const global5xxTimestamps: number[] = [];
const perIpReqWindows = new Map<string, number[]>();
const perIpAuthFailWindows = new Map<string, number[]>();
const perUserAuthFailWindows = new Map<string, number[]>();
const perIpUnauthWindows = new Map<string, number[]>();
const cooldownMap = new Map<string, number>();

// Buffer asynchrone non bloquant vers PostgreSQL
const MAX_QUEUE_SIZE = 500;
const eventQueue: Array<SecurityEventInput & { fingerprint: string; createdAt: string }> = [];
let flushing = false;
let tablesEnsured = false;
let flushTimer: NodeJS.Timeout | null = null;
let vitalsTimer: NodeJS.Timeout | null = null;
let latestEventLoopLagMs = 0;
let latestDbLatencyMs: number | null = null;
let latestDbActiveConnections: number | null = null;
let latestDbMaxConnections: number | null = null;

function pruneWindow(arr: number[], windowMs: number, now: number): number {
  const cutoff = now - windowMs;
  while (arr.length > 0 && arr[0] < cutoff) {
    arr.shift();
  }
  return arr.length;
}

function pushMapWindow(map: Map<string, number[]>, key: string, windowMs: number, now: number): number {
  if (!map.has(key)) {
    if (map.size >= MAX_TRACKED_KEYS) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) map.delete(oldestKey);
    }
    map.set(key, []);
  }
  const list = map.get(key)!;
  list.push(now);
  return pruneWindow(list, windowMs, now);
}

function shouldEmitWithCooldown(key: string, cooldownMs: number): boolean {
  const now = Date.now();
  const last = cooldownMap.get(key) ?? 0;
  if (now - last < cooldownMs) return false;
  if (cooldownMap.size >= MAX_TRACKED_KEYS) {
    const oldest = cooldownMap.keys().next().value;
    if (oldest !== undefined) cooldownMap.delete(oldest);
  }
  cooldownMap.set(key, now);
  return true;
}

function sanitizeText(val: unknown, maxLen = 500): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .slice(0, maxLen);
}

function redactSecrets(input: string): string {
  return input
    .replace(/(password|passwd|pwd|secret|token|authorization|cookie|api[_-]?key)["']?\s*[:=]\s*["']?[^"',&\s}]+/gi, '$1=[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]');
}

function computeFingerprint(input: SecurityEventInput): string {
  const basis = input.dedupeKey
    ? input.dedupeKey
    : [
        input.category,
        input.eventType,
        input.ruleId || '',
        input.sourceIp || '',
        (input.path || '').split('?')[0].slice(0, 120),
        input.actorUsername || '',
      ].join('|');
  return crypto.createHash('sha256').update(basis).digest('hex').slice(0, 32);
}

export async function ensureSecurityAndDiagnosticsTables(): Promise<void> {
  if (tablesEnsured) return;
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS system_security_events (
        id BIGSERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        occurrence_count INTEGER NOT NULL DEFAULT 1,
        category VARCHAR(32) NOT NULL,
        event_type VARCHAR(64) NOT NULL,
        severity VARCHAR(16) NOT NULL DEFAULT 'info',
        risk_score SMALLINT NOT NULL DEFAULT 0,
        source_ip VARCHAR(64),
        method VARCHAR(10),
        path TEXT,
        status_code INTEGER,
        duration_ms INTEGER,
        user_id INTEGER,
        actor_username VARCHAR(128),
        actor_role VARCHAR(64),
        user_agent TEXT,
        rule_id VARCHAR(64),
        mitre_tactic VARCHAR(96),
        summary TEXT NOT NULL,
        evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
        fingerprint VARCHAR(64),
        status VARCHAR(24) NOT NULL DEFAULT 'open',
        resolved_by INTEGER,
        resolved_at TIMESTAMPTZ,
        resolution_note TEXT
      )
    `);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS apk_crash_reports (
        id BIGSERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        occurrence_count INTEGER NOT NULL DEFAULT 1,
        fingerprint VARCHAR(64) NOT NULL,
        app_name VARCHAR(64) NOT NULL,
        app_channel VARCHAR(32),
        platform VARCHAR(32) NOT NULL,
        app_version VARCHAR(64),
        ota_bundle_id VARCHAR(64),
        device_manufacturer VARCHAR(64),
        device_model VARCHAR(128),
        os_name VARCHAR(32),
        os_version VARCHAR(32),
        webview_version VARCHAR(64),
        screen_resolution VARCHAR(32),
        network_type VARCHAR(32),
        is_online BOOLEAN NOT NULL DEFAULT true,
        battery_level SMALLINT,
        memory_used_mb INTEGER,
        user_id INTEGER,
        username VARCHAR(128),
        user_full_name VARCHAR(160),
        user_matricule VARCHAR(64),
        user_role VARCHAR(64),
        user_region VARCHAR(64),
        user_departement VARCHAR(64),
        source_ip VARCHAR(64),
        error_type VARCHAR(48) NOT NULL,
        severity VARCHAR(16) NOT NULL DEFAULT 'error',
        is_fatal BOOLEAN NOT NULL DEFAULT false,
        error_name VARCHAR(128),
        error_message TEXT NOT NULL,
        stack_trace TEXT,
        component_stack TEXT,
        route TEXT,
        api_endpoint TEXT,
        http_status INTEGER,
        breadcrumbs JSONB NOT NULL DEFAULT '[]'::jsonb,
        extra_context JSONB NOT NULL DEFAULT '{}'::jsonb,
        raw_user_agent TEXT,
        status VARCHAR(24) NOT NULL DEFAULT 'new',
        resolved_by INTEGER,
        resolved_at TIMESTAMPTZ,
        resolution_note TEXT
      )
    `);
    tablesEnsured = true;
  } catch (err) {
    console.warn('[securityMonitor] Impossible d\'initialiser les tables SOC/APK:', err);
  }
}

export function enqueueSecurityEvent(input: SecurityEventInput): void {
  if (process.env.NODE_ENV === 'test') return;
  const fingerprint = computeFingerprint(input);
  const nowIso = new Date().toISOString();

  // Fusionner immédiatement si un événement identique est déjà dans la file en attente
  const existingInQueue = eventQueue.find((e) => e.fingerprint === fingerprint);
  if (existingInQueue) {
    existingInQueue.createdAt = nowIso;
    if (input.riskScore > existingInQueue.riskScore) {
      existingInQueue.riskScore = input.riskScore;
      existingInQueue.severity = input.severity;
    }
    return;
  }

  if (eventQueue.length >= MAX_QUEUE_SIZE) {
    eventQueue.shift();
  }
  eventQueue.push({ ...input, fingerprint, createdAt: nowIso });

  if (eventQueue.length >= 20 && !flushing) {
    queueMicrotask(() => {
      void flushSecurityEvents();
    });
  }
}

export async function flushSecurityEvents(): Promise<number> {
  if (flushing || eventQueue.length === 0) return 0;
  flushing = true;
  let processed = 0;

  try {
    await ensureSecurityAndDiagnosticsTables();
    const batch = eventQueue.splice(0, 40);

    for (const ev of batch) {
      try {
        const evidenceJson = JSON.stringify(ev.evidence ?? {});
        // Déduplication intelligente sur fenêtre de 10 minutes si un événement ouvert identique existe
        const updated = await db.execute(sql`
          WITH latest AS (
            SELECT id
            FROM system_security_events
            WHERE fingerprint = ${ev.fingerprint}
              AND status = 'open'
              AND last_seen_at >= NOW() - INTERVAL '10 minutes'
            ORDER BY last_seen_at DESC
            LIMIT 1
          )
          UPDATE system_security_events
          SET
            occurrence_count = occurrence_count + 1,
            last_seen_at = NOW(),
            risk_score = GREATEST(risk_score, ${Math.min(100, Math.max(0, Math.trunc(ev.riskScore)))}),
            evidence = ${evidenceJson}::jsonb
          WHERE id IN (SELECT id FROM latest)
          RETURNING id
        `);
        const updatedRows = Array.isArray(updated) ? updated : (updated as any)?.rows ?? [];
        if (updatedRows.length > 0) {
          processed += 1;
          continue;
        }

        await db.execute(sql`
          INSERT INTO system_security_events (
            category, event_type, severity, risk_score,
            source_ip, method, path, status_code, duration_ms,
            user_id, actor_username, actor_role, user_agent,
            rule_id, mitre_tactic, summary, evidence, fingerprint, status
          ) VALUES (
            ${ev.category},
            ${sanitizeText(ev.eventType, 64)},
            ${ev.severity},
            ${Math.min(100, Math.max(0, Math.trunc(ev.riskScore)))},
            ${ev.sourceIp ? sanitizeText(ev.sourceIp, 64) : null},
            ${ev.method ? sanitizeText(ev.method, 10) : null},
            ${ev.path ? sanitizeText(ev.path, 500) : null},
            ${ev.statusCode ?? null},
            ${ev.durationMs ?? null},
            ${ev.userId ?? null},
            ${ev.actorUsername ? sanitizeText(ev.actorUsername, 128) : null},
            ${ev.actorRole ? sanitizeText(ev.actorRole, 64) : null},
            ${ev.userAgent ? sanitizeText(ev.userAgent, 400) : null},
            ${ev.ruleId ? sanitizeText(ev.ruleId, 64) : null},
            ${ev.mitreTactic ? sanitizeText(ev.mitreTactic, 96) : null},
            ${sanitizeText(ev.summary, 600)},
            ${evidenceJson}::jsonb,
            ${ev.fingerprint},
            'open'
          )
        `);
        processed += 1;
      } catch (rowErr) {
        console.warn('[securityMonitor] Échec persistance événement sécurité:', rowErr);
      }
    }
  } finally {
    flushing = false;
  }

  return processed;
}

/**
 * Enregistre un échec de connexion et escalade automatiquement en alerte Brute-Force si seuil dépassé.
 */
export function recordAuthFailure(req: Request, identifier: string, reason: string): void {
  const now = Date.now();
  const ip = extractClientIp(req);
  const safeId = sanitizeText(identifier, 120);
  const ua = sanitizeText(req.headers['user-agent'], 300);

  const ipCount = pushMapWindow(perIpAuthFailWindows, ip, 5 * 60 * 1000, now);
  const userCount = safeId ? pushMapWindow(perUserAuthFailWindows, safeId.toLowerCase(), 5 * 60 * 1000, now) : 0;

  if (ipCount >= 5 || userCount >= 5) {
    const isCritical = ipCount >= 12 || userCount >= 10;
    enqueueSecurityEvent({
      category: 'auth_security',
      eventType: 'BRUTE_FORCE_DETECTED',
      severity: isCritical ? 'critical' : 'high',
      riskScore: isCritical ? 92 : 80,
      sourceIp: ip,
      method: req.method,
      path: req.originalUrl || req.path,
      statusCode: 401,
      actorUsername: safeId || null,
      userAgent: ua,
      ruleId: 'SEC-BF-01',
      mitreTactic: 'Credential Access (T1110 - Brute Force)',
      summary: `Attaque par force brute suspectée : ${Math.max(ipCount, userCount)} échecs en 5 min (IP ${ip}, cible "${safeId || 'inconnue'}")`,
      evidence: {
        reason,
        failuresFromIp5m: ipCount,
        failuresOnAccount5m: userCount,
        targetIdentifier: safeId,
      },
      dedupeKey: `BF|${ip}|${safeId.toLowerCase()}`,
    });
  } else {
    enqueueSecurityEvent({
      category: 'auth_security',
      eventType: 'LOGIN_FAILED',
      severity: 'info',
      riskScore: 18,
      sourceIp: ip,
      method: req.method,
      path: req.originalUrl || req.path,
      statusCode: 401,
      actorUsername: safeId || null,
      userAgent: ua,
      ruleId: 'SEC-AUTH-01',
      mitreTactic: 'Credential Access (T1110)',
      summary: `Échec d'authentification pour "${safeId || 'identifiant vide'}" (${reason}) depuis ${ip}`,
      evidence: {
        reason,
        failuresFromIp5m: ipCount,
        failuresOnAccount5m: userCount,
      },
      dedupeKey: `LF|${ip}|${safeId.toLowerCase()}`,
    });
  }
}

export function recordInvalidJwt(req: Request, errorMessage: string): void {
  const ip = extractClientIp(req);
  if (!shouldEmitWithCooldown(`JWT|${ip}`, 30_000)) return;
  enqueueSecurityEvent({
    category: 'auth_security',
    eventType: 'INVALID_JWT_TOKEN',
    severity: 'warning',
    riskScore: 55,
    sourceIp: ip,
    method: req.method,
    path: req.originalUrl || req.path,
    statusCode: 401,
    userAgent: sanitizeText(req.headers['user-agent'], 300),
    ruleId: 'SEC-JWT-01',
    mitreTactic: 'Credential Access (T1528 - Steal Application Access Token)',
    summary: `Jeton JWT invalide ou falsifié rejeté sur ${req.path} depuis ${ip}`,
    evidence: { jwtError: sanitizeText(errorMessage, 200) },
    dedupeKey: `JWT|${ip}|${req.path}`,
  });
}

export function recordRateLimitHit(req: Request, limiterName: 'auth' | 'api' | 'diagnostics'): void {
  const ip = extractClientIp(req);
  const isAuth = limiterName === 'auth';
  enqueueSecurityEvent({
    category: 'rate_limit',
    eventType: isAuth ? 'RATE_LIMIT_AUTH_429' : 'RATE_LIMIT_API_429',
    severity: isAuth ? 'high' : 'warning',
    riskScore: isAuth ? 84 : 65,
    sourceIp: ip,
    method: req.method,
    path: req.originalUrl || req.path,
    statusCode: 429,
    userAgent: sanitizeText(req.headers['user-agent'], 300),
    ruleId: isAuth ? 'SEC-RL-AUTH' : 'SEC-RL-API',
    mitreTactic: isAuth ? 'Credential Access (T1110 - Brute Force)' : 'Impact (T1499 - Endpoint DoS)',
    summary: isAuth
      ? `IP ${ip} bloquée par le pare-feu anti brute-force (HTTP 429 sur authentification)`
      : `IP ${ip} limitée pour rafale de requêtes anormale (HTTP 429 sur ${limiterName})`,
    evidence: { limiter: limiterName },
    dedupeKey: `RL|${limiterName}|${ip}`,
  });
}

function stripQueryString(raw: unknown, maxLen = 240): string {
  const txt = sanitizeText(raw, maxLen);
  if (!txt) return '-';
  const qIdx = txt.indexOf('?');
  return (qIdx >= 0 ? txt.slice(0, qIdx) : txt).slice(0, maxLen) || '-';
}

export function recordCspViolation(req: Request, rawReport: Record<string, unknown>): void {
  const directive = sanitizeText(
    rawReport['effective-directive'] ?? rawReport.effectiveDirective ?? rawReport['violated-directive'] ?? rawReport.violatedDirective,
    120
  );
  if (!directive) return;

  const blockedUriRaw = rawReport['blocked-uri'] ?? rawReport.blockedURL ?? rawReport.blockedUri ?? '';
  const blockedClean = stripQueryString(blockedUriRaw, 240);
  const documentClean = stripQueryString(rawReport['document-uri'] ?? rawReport.documentURL ?? rawReport.documentUri ?? '', 240);
  const sourceFile = stripQueryString(rawReport['source-file'] ?? rawReport.sourceFile ?? '', 240);
  const disposition = String(rawReport.disposition || 'report').toLowerCase() === 'enforce' ? 'enforce' : 'report';
  const lineNumber = Number.isFinite(Number(rawReport['line-number'] ?? rawReport.lineNumber))
    ? Number(rawReport['line-number'] ?? rawReport.lineNumber)
    : null;

  let blockedTarget = blockedClean;
  try {
    if (blockedClean.startsWith('http://') || blockedClean.startsWith('https://')) {
      blockedTarget = new URL(blockedClean).origin;
    }
  } catch {
    // garder la valeur nettoyée
  }

  let docPath = '/';
  try {
    if (documentClean.startsWith('http://') || documentClean.startsWith('https://')) {
      docPath = new URL(documentClean).pathname || '/';
    } else if (documentClean.startsWith('/')) {
      docPath = documentClean;
    }
  } catch {
    // fallback '/'
  }

  const ip = extractClientIp(req);
  const isEnforced = disposition === 'enforce';

  enqueueSecurityEvent({
    category: 'csp_violation',
    eventType: isEnforced ? 'CSP_VIOLATION_ENFORCED' : 'CSP_VIOLATION_REPORT_ONLY',
    severity: isEnforced ? 'warning' : 'info',
    riskScore: isEnforced ? 48 : 20,
    sourceIp: ip,
    method: 'POST',
    path: docPath.slice(0, 200),
    statusCode: 204,
    userAgent: sanitizeText(req.headers['user-agent'], 300),
    ruleId: isEnforced ? 'CSP-ENF-01' : 'CSP-RO-01',
    mitreTactic: 'Execution (T1059.007 - Browser Policy Monitoring)',
    summary: `Violation CSP (${isEnforced ? 'Bloquée' : 'Report-Only'}) : ${directive} vers ${blockedTarget}`,
    evidence: {
      disposition,
      effectiveDirective: directive,
      blockedTarget,
      documentPath: docPath.slice(0, 200),
      sourceFile: sourceFile !== '-' ? sourceFile : undefined,
      lineNumber: lineNumber ?? undefined,
    },
    dedupeKey: `CSP|${disposition}|${directive}|${blockedTarget}|${docPath.slice(0, 80)}`,
  });
}

export function recordCriticalDbAction(params: {
  req: Request;
  eventType: 'CRITICAL_DB_MUTATION' | 'PROTECTED_TABLE_BLOCKED';
  severity: SecuritySeverity;
  riskScore: number;
  summary: string;
  evidence?: Record<string, unknown>;
}): void {
  const user = (params.req as any).user || (params.req as any).session?.user;
  enqueueSecurityEvent({
    category: 'database_security',
    eventType: params.eventType,
    severity: params.severity,
    riskScore: params.riskScore,
    sourceIp: extractClientIp(params.req),
    method: params.req.method,
    path: params.req.originalUrl || params.req.path,
    statusCode: params.eventType === 'PROTECTED_TABLE_BLOCKED' ? 403 : 200,
    userId: user?.id ? Number(user.id) : null,
    actorUsername: user?.username || null,
    actorRole: user?.isSuperAdmin ? 'superadmin' : user?.role || null,
    userAgent: sanitizeText(params.req.headers['user-agent'], 300),
    ruleId: params.eventType === 'PROTECTED_TABLE_BLOCKED' ? 'DB-PROT-01' : 'DB-AUDIT-01',
    mitreTactic: params.eventType === 'PROTECTED_TABLE_BLOCKED' ? 'Impact (T1485 - Data Destruction)' : undefined,
    summary: params.summary,
    evidence: params.evidence,
  });
}

export function recordUnhandledServerException(kind: string, error: unknown): void {
  const msg = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? error.stack : undefined;
  enqueueSecurityEvent({
    category: 'system_error',
    eventType: 'UNHANDLED_SERVER_EXCEPTION',
    severity: 'critical',
    riskScore: 88,
    ruleId: 'OPS-CRASH-01',
    summary: `Exception serveur critique (${kind}) : ${sanitizeText(msg, 280)}`,
    evidence: {
      kind,
      message: sanitizeText(msg, 500),
      stack: stack ? sanitizeText(stack, 1500) : null,
    },
    dedupeKey: `EXC|${kind}|${msg.slice(0, 80)}`,
  });
}

/**
 * Middleware Express temps réel :
 * - Inspection WAF légère (SQLi, XSS, Path Traversal, Scans sensibles, Command Injection, Scanners connus)
 * - Détection de surcharge trafic global & par IP
 * - Détection d'escalade de privilèges, rafales 401/403, requêtes lentes et rafales 5xx
 */
export function securityInspectionMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (process.env.NODE_ENV === 'test') {
    next();
    return;
  }

  const start = Date.now();
  const ip = extractClientIp(req);
  const rawUrl = req.originalUrl || req.url || req.path || '/';
  const lowerPath = (req.path || '/').toLowerCase();
  const ua = sanitizeText(req.headers['user-agent'], 350);

  // Ne pas inspecter les endpoints de health-check ni les assets statiques purs
  const isStaticAsset = /\.(?:js|css|png|jpg|jpeg|svg|webp|ico|woff2?|ttf|map)$/i.test(lowerPath);
  if (isStaticAsset || lowerPath === '/api/health' || lowerPath === '/api/v1/health') {
    next();
    return;
  }

  // 1. Comptage de charge (fenêtre glissante 60s)
  globalReqTimestamps.push(start);
  const globalRpm = pruneWindow(globalReqTimestamps, 60_000, start);
  const ipRpm = pushMapWindow(perIpReqWindows, ip, 60_000, start);

  if (globalRpm >= 900 && shouldEmitWithCooldown('OVERLOAD_GLOBAL', 120_000)) {
    enqueueSecurityEvent({
      category: 'overload',
      eventType: 'TRAFFIC_OVERLOAD_SPIKE',
      severity: globalRpm >= 1800 ? 'critical' : 'high',
      riskScore: globalRpm >= 1800 ? 90 : 75,
      sourceIp: ip,
      method: req.method,
      path: rawUrl,
      ruleId: 'OPS-LOAD-GLOBAL',
      mitreTactic: 'Impact (T1499 - Endpoint Denial of Service)',
      summary: `Pic de surcharge trafic global détecté : ${globalRpm} requêtes/min`,
      evidence: { globalRequestsPerMin: globalRpm, triggerIp: ip, triggerIpRpm: ipRpm },
      dedupeKey: 'OVERLOAD_GLOBAL',
    });
  } else if (ipRpm >= 220 && !lowerPath.startsWith('/api/superadmin/') && shouldEmitWithCooldown(`OVERLOAD_IP|${ip}`, 90_000)) {
    enqueueSecurityEvent({
      category: 'overload',
      eventType: 'TRAFFIC_OVERLOAD_SPIKE',
      severity: ipRpm >= 450 ? 'critical' : 'high',
      riskScore: ipRpm >= 450 ? 88 : 74,
      sourceIp: ip,
      method: req.method,
      path: rawUrl,
      userAgent: ua,
      ruleId: 'OPS-LOAD-IP',
      mitreTactic: 'Impact (T1499 - Endpoint Denial of Service)',
      summary: `Rafale de trafic suspecte depuis l'IP ${ip} : ${ipRpm} requêtes/min`,
      evidence: { ipRequestsPerMin: ipRpm, globalRequestsPerMin: globalRpm },
      dedupeKey: `OVERLOAD_IP|${ip}`,
    });
  }

  // 2. Inspection WAF sur URL + User-Agent + Corps JSON léger (en excluant l'Explorateur DB SuperAdmin & diagnostics APK)
  const skipBodyWaf =
    lowerPath.startsWith('/api/superadmin/database') ||
    lowerPath.startsWith('/api/v1/superadmin/database') ||
    lowerPath.startsWith('/api/client-diagnostics') ||
    lowerPath.startsWith('/api/v1/client-diagnostics') ||
    lowerPath.startsWith('/api/superadmin/security-events') ||
    lowerPath.startsWith('/api/v1/superadmin/security-events') ||
    String(req.headers['content-type'] || '').includes('multipart/form-data');

  let decodedUrl = rawUrl;
  try {
    decodedUrl = decodeURIComponent(rawUrl);
  } catch {
    // URL volontairement malformée (encodage cassé)
  }

  let bodySnippet = '';
  if (!skipBodyWaf && req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    try {
      const serialized = JSON.stringify(req.body);
      if (serialized.length <= 8000) {
        bodySnippet = serialized;
      }
    } catch {
      // ignore circular
    }
  }

  for (const sig of WAF_SIGNATURES) {
    let matchedTarget: string | null = null;
    let matchText: string | null = null;

    if (sig.inspectTarget === 'ua') {
      const m = ua.match(sig.regex);
      if (m) {
        matchedTarget = 'User-Agent';
        matchText = m[0];
      }
    } else if (sig.inspectTarget === 'url') {
      const m = decodedUrl.match(sig.regex);
      if (m) {
        matchedTarget = 'URL';
        matchText = m[0];
      }
    } else {
      const mUrl = decodedUrl.match(sig.regex);
      if (mUrl) {
        matchedTarget = 'URL/Query';
        matchText = mUrl[0];
      } else if (bodySnippet) {
        const mBody = bodySnippet.match(sig.regex);
        if (mBody) {
          matchedTarget = 'Payload JSON';
          matchText = mBody[0];
        }
      }
    }

    if (matchedTarget && matchText) {
      const user = (req as any).user || (req as any).session?.user;
      enqueueSecurityEvent({
        category: 'intrusion',
        eventType: sig.eventType,
        severity: sig.severity,
        riskScore: sig.riskScore,
        sourceIp: ip,
        method: req.method,
        path: sanitizeText(rawUrl, 300),
        userId: user?.id ? Number(user.id) : null,
        actorUsername: user?.username || null,
        actorRole: user?.isSuperAdmin ? 'superadmin' : user?.role || null,
        userAgent: ua,
        ruleId: sig.ruleId,
        mitreTactic: sig.mitreTactic,
        summary: `${sig.label} (${matchedTarget}) depuis ${ip} sur ${req.method} ${sanitizeText(req.path, 120)}`,
        evidence: {
          vector: matchedTarget,
          matchedPattern: sanitizeText(redactSecrets(matchText), 200),
          sample: sanitizeText(redactSecrets(matchedTarget === 'Payload JSON' ? bodySnippet : decodedUrl), 400),
        },
        dedupeKey: `WAF|${sig.ruleId}|${ip}|${req.path}`,
      });
      break; // Un seul signal WAF par requête pour éviter le bruit
    }
  }

  // 3. Observation post-réponse (latence, 401/403 escalade, rafale 5xx)
  res.on('finish', () => {
    const durationMs = Date.now() - start;
    const status = res.statusCode;
    const user = (req as any).user || (req as any).session?.user;
    const userId = user?.id ? Number(user.id) : null;
    const actorUsername = user?.username || null;
    const actorRole = user?.isSuperAdmin ? 'superadmin' : user?.role || null;

    // A. Tentative d'accès non autorisé à la zone SuperAdmin
    if (
      (status === 401 || status === 403) &&
      (lowerPath.startsWith('/api/superadmin/') || lowerPath.startsWith('/api/v1/superadmin/'))
    ) {
      enqueueSecurityEvent({
        category: 'access_control',
        eventType: 'PRIVILEGE_ESCALATION_ATTEMPT',
        severity: 'high',
        riskScore: 86,
        sourceIp: ip,
        method: req.method,
        path: sanitizeText(rawUrl, 300),
        statusCode: status,
        durationMs,
        userId,
        actorUsername,
        actorRole,
        userAgent: ua,
        ruleId: 'SEC-PRIV-01',
        mitreTactic: 'Privilege Escalation (T1068 / Valid Accounts Abuse)',
        summary: `Tentative d'accès non autorisé (${status}) à un endpoint SuperAdmin (${req.path}) depuis ${ip}${actorUsername ? ` (compte ${actorUsername})` : ''}`,
        evidence: { httpStatus: status, attemptedRoute: req.path },
        dedupeKey: `PRIV|${ip}|${actorUsername || 'anon'}|${req.path}`,
      });
    } else if (status === 401 || status === 403) {
      // B. Rafale de 401/403 (exploration de routes / token spraying)
      const unauthCount = pushMapWindow(perIpUnauthWindows, ip, 2 * 60 * 1000, Date.now());
      if (unauthCount >= 12 && shouldEmitWithCooldown(`UNAUTH_BURST|${ip}`, 120_000)) {
        enqueueSecurityEvent({
          category: 'access_control',
          eventType: 'UNAUTHORIZED_BURST_401_403',
          severity: 'high',
          riskScore: 76,
          sourceIp: ip,
          method: req.method,
          path: sanitizeText(rawUrl, 300),
          statusCode: status,
          durationMs,
          userId,
          actorUsername,
          actorRole,
          userAgent: ua,
          ruleId: 'SEC-UNAUTH-BURST',
          mitreTactic: 'Discovery / Credential Access',
          summary: `Rafale d'accès refusés (${unauthCount} erreurs 401/403 en 2 min) depuis l'IP ${ip}`,
          evidence: { count2Min: unauthCount, lastPath: req.path, lastStatus: status },
          dedupeKey: `UNAUTH_BURST|${ip}`,
        });
      }
    }

    // C. Erreurs serveur 5xx & rafales 5xx
    if (status >= 500) {
      const now = Date.now();
      global5xxTimestamps.push(now);
      const count5xx = pruneWindow(global5xxTimestamps, 60_000, now);

      if (count5xx >= 5 && shouldEmitWithCooldown('BURST_5XX', 90_000)) {
        enqueueSecurityEvent({
          category: 'system_error',
          eventType: 'SERVER_ERROR_5XX_BURST',
          severity: 'critical',
          riskScore: 88,
          sourceIp: ip,
          method: req.method,
          path: sanitizeText(rawUrl, 300),
          statusCode: status,
          durationMs,
          userId,
          actorUsername,
          actorRole,
          userAgent: ua,
          ruleId: 'OPS-5XX-BURST',
          summary: `Rafale d'erreurs serveur critiques : ${count5xx} réponses HTTP 5xx en 1 minute`,
          evidence: { errors5xxLastMinute: count5xx, latestPath: req.path, latestStatus: status },
          dedupeKey: 'BURST_5XX',
        });
      } else {
        enqueueSecurityEvent({
          category: 'system_error',
          eventType: 'SERVER_ERROR_5XX',
          severity: 'high',
          riskScore: 68,
          sourceIp: ip,
          method: req.method,
          path: sanitizeText(rawUrl, 300),
          statusCode: status,
          durationMs,
          userId,
          actorUsername,
          actorRole,
          userAgent: ua,
          ruleId: 'OPS-5XX-01',
          summary: `Erreur serveur HTTP ${status} sur ${req.method} ${sanitizeText(req.path, 120)} (${durationMs} ms)`,
          evidence: { statusCode: status, durationMs },
          dedupeKey: `5XX|${req.method}|${req.path}|${status}`,
        });
      }
    }

    // D. Requête API lente (> 2500 ms, hors exports/dump DB)
    const isHeavyExport =
      lowerPath.includes('/export') ||
      lowerPath.includes('/dump') ||
      lowerPath.includes('/shapefile') ||
      lowerPath.includes('/upload');
    if (!isHeavyExport && durationMs >= 2500 && status < 500) {
      const isVerySlow = durationMs >= 6000;
      enqueueSecurityEvent({
        category: 'overload',
        eventType: 'SLOW_API_REQUEST',
        severity: isVerySlow ? 'high' : 'warning',
        riskScore: isVerySlow ? 70 : 45,
        sourceIp: ip,
        method: req.method,
        path: sanitizeText(rawUrl, 300),
        statusCode: status,
        durationMs,
        userId,
        actorUsername,
        actorRole,
        userAgent: ua,
        ruleId: 'OPS-LAT-01',
        summary: `Requête API lente (${durationMs} ms) sur ${req.method} ${sanitizeText(req.path, 120)}`,
        evidence: { durationMs, statusCode: status },
        dedupeKey: `SLOW|${req.method}|${req.path}`,
      });
    }
  });

  next();
}

/**
 * Sonde de santé système (mémoire, latence event-loop, latence & pool PostgreSQL).
 */
async function probeRuntimeHealth(): Promise<void> {
  try {
    // 1. Mesure Event Loop Lag
    const lagStart = process.hrtime.bigint();
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
    const elapsedMs = Number(process.hrtime.bigint() - lagStart) / 1e6;
    latestEventLoopLagMs = Math.max(0, Math.round(elapsedMs - 25));

    if (latestEventLoopLagMs >= 250 && shouldEmitWithCooldown('OPS_EL_LAG', 180_000)) {
      enqueueSecurityEvent({
        category: 'overload',
        eventType: 'HIGH_EVENT_LOOP_LAG',
        severity: latestEventLoopLagMs >= 600 ? 'critical' : 'high',
        riskScore: latestEventLoopLagMs >= 600 ? 85 : 68,
        ruleId: 'OPS-EL-01',
        summary: `Saturation CPU / Event Loop Node.js détectée : latence de ${latestEventLoopLagMs} ms`,
        evidence: { eventLoopLagMs: latestEventLoopLagMs, loadAvg: os.loadavg() },
        dedupeKey: 'OPS_EL_LAG',
      });
    }

    // 2. Mesure mémoire RAM
    const mem = process.memoryUsage();
    const rssMb = Math.round(mem.rss / 1048576);
    const heapUsedMb = Math.round(mem.heapUsed / 1048576);
    const heapTotalMb = Math.max(1, Math.round(mem.heapTotal / 1048576));
    const heapPct = Math.round((heapUsedMb / heapTotalMb) * 100);

    if ((rssMb >= 850 || (heapTotalMb >= 256 && heapPct >= 90)) && shouldEmitWithCooldown('OPS_MEM', 300_000)) {
      enqueueSecurityEvent({
        category: 'overload',
        eventType: 'HIGH_MEMORY_PRESSURE',
        severity: rssMb >= 1200 ? 'critical' : 'warning',
        riskScore: rssMb >= 1200 ? 82 : 58,
        ruleId: 'OPS-MEM-01',
        summary: `Suivi mémoire élevé sur le serveur API (RSS ${rssMb} Mo, Heap ${heapUsedMb}/${heapTotalMb} Mo)`,
        evidence: { rssMb, heapUsedMb, heapTotalMb, heapPct },
        dedupeKey: 'OPS_MEM',
      });
    }

    // 3. Mesure PostgreSQL (ping + connexions)
    const dbStart = Date.now();
    const res = await db.execute(sql`
      SELECT
        (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS active_conns,
        current_setting('max_connections')::int AS max_conns
    `);
    latestDbLatencyMs = Date.now() - dbStart;
    const row = (Array.isArray(res) ? res[0] : (res as any)?.rows?.[0]) as any;
    if (row) {
      latestDbActiveConnections = Number(row.active_conns ?? 0);
      latestDbMaxConnections = Number(row.max_conns ?? 100);
    }

    if (latestDbLatencyMs >= 600 && shouldEmitWithCooldown('OPS_DB_LAT', 180_000)) {
      enqueueSecurityEvent({
        category: 'overload',
        eventType: 'DB_HIGH_LATENCY',
        severity: latestDbLatencyMs >= 1500 ? 'critical' : 'high',
        riskScore: latestDbLatencyMs >= 1500 ? 86 : 68,
        ruleId: 'OPS-DB-LAT',
        summary: `Latence PostgreSQL anormale détectée : ${latestDbLatencyMs} ms`,
        evidence: { dbLatencyMs: latestDbLatencyMs, activeConns: latestDbActiveConnections, maxConns: latestDbMaxConnections },
        dedupeKey: 'OPS_DB_LAT',
      });
    }

    if (
      latestDbActiveConnections !== null &&
      latestDbMaxConnections !== null &&
      latestDbMaxConnections > 0 &&
      latestDbActiveConnections / latestDbMaxConnections >= 0.8 &&
      shouldEmitWithCooldown('OPS_DB_POOL', 300_000)
    ) {
      enqueueSecurityEvent({
        category: 'overload',
        eventType: 'DB_POOL_PRESSURE',
        severity: 'high',
        riskScore: 80,
        ruleId: 'OPS-DB-POOL',
        summary: `Saturation des connexions PostgreSQL : ${latestDbActiveConnections}/${latestDbMaxConnections} connexions actives`,
        evidence: { activeConns: latestDbActiveConnections, maxConns: latestDbMaxConnections },
        dedupeKey: 'OPS_DB_POOL',
      });
    }
  } catch (err) {
    console.warn('[securityMonitor] Échec sonde santé runtime:', err);
  }
}

export function startSecurityMonitorTimers(): void {
  if (process.env.NODE_ENV === 'test') return;
  if (!flushTimer) {
    flushTimer = setInterval(() => {
      void flushSecurityEvents();
    }, 5_000);
    flushTimer.unref?.();
  }
  if (!vitalsTimer) {
    void probeRuntimeHealth();
    vitalsTimer = setInterval(() => {
      void probeRuntimeHealth();
    }, 60_000);
    vitalsTimer.unref?.();
  }
}

export async function getLiveSystemVitals(): Promise<LiveSystemVitals> {
  const now = Date.now();
  const reqLastMin = pruneWindow(globalReqTimestamps, 60_000, now);
  const err5xxLastMin = pruneWindow(global5xxTimestamps, 60_000, now);

  let authFails5m = 0;
  for (const [, arr] of perIpAuthFailWindows) {
    authFails5m += pruneWindow(arr, 5 * 60 * 1000, now);
  }

  // Rafraîchir rapidement le ping DB à la demande
  try {
    const dbStart = Date.now();
    const res = await db.execute(sql`
      SELECT
        (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS active_conns,
        current_setting('max_connections')::int AS max_conns
    `);
    latestDbLatencyMs = Date.now() - dbStart;
    const row = (Array.isArray(res) ? res[0] : (res as any)?.rows?.[0]) as any;
    if (row) {
      latestDbActiveConnections = Number(row.active_conns ?? 0);
      latestDbMaxConnections = Number(row.max_conns ?? 100);
    }
  } catch {
    // conserver la dernière valeur connue
  }

  const mem = process.memoryUsage();
  const rssMb = Math.round(mem.rss / 1048576);
  const heapUsedMb = Math.round(mem.heapUsed / 1048576);
  const heapTotalMb = Math.max(1, Math.round(mem.heapTotal / 1048576));
  const heapPct = Math.round((heapUsedMb / heapTotalMb) * 100);
  const load1m = Number((os.loadavg()[0] || 0).toFixed(2));
  const cpuCores = os.cpus().length || 1;

  let healthLevel: 'nominal' | 'elevated' | 'degraded' = 'nominal';
  if (
    err5xxLastMin >= 5 ||
    latestEventLoopLagMs >= 250 ||
    (latestDbLatencyMs !== null && latestDbLatencyMs >= 600) ||
    rssMb >= 900
  ) {
    healthLevel = 'degraded';
  } else if (
    err5xxLastMin > 0 ||
    reqLastMin >= 500 ||
    authFails5m >= 5 ||
    latestEventLoopLagMs >= 100 ||
    rssMb >= 600
  ) {
    healthLevel = 'elevated';
  }

  return {
    capturedAt: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    requestsLastMinute: reqLastMin,
    errors5xxLastMinute: err5xxLastMin,
    authFailuresLast5Min: authFails5m,
    activeTrackedIps: perIpReqWindows.size,
    memoryRssMb: rssMb,
    memoryHeapUsedMb: heapUsedMb,
    memoryHeapTotalMb: heapTotalMb,
    heapUsagePercent: heapPct,
    cpuLoad1m: load1m,
    cpuCores,
    eventLoopLagMs: latestEventLoopLagMs,
    dbLatencyMs: latestDbLatencyMs,
    dbActiveConnections: latestDbActiveConnections,
    dbMaxConnections: latestDbMaxConnections,
    healthLevel,
  };
}
