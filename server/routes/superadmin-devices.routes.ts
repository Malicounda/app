import { Router, type NextFunction, type Request, type Response } from 'express';
import { pg } from '../db.js';
import { isAuthenticated, isSuperAdmin } from './middlewares/auth.middleware.js';
import { extractClientIp } from '../lib/clientIp.js';
import { revokeUserActiveSession } from '../lib/singleSession.js';
import { disconnectReplacedUserSockets } from '../lib/socketAuth.js';
import { emitSocketEventToUser } from '../lib/socketEvents.js';
import {
  bumpUserTokenVersion,
  ensureDeviceSecurityTables,
  pruneOldDeviceAuditLogs,
  recordDeviceSecurityAudit,
  verifyDeployBuildToken,
} from '../lib/deviceSecurity.js';
import {
  getDefaultAllowedDevicesForRole,
  reconcileDevicesAndApps,
  sanitizeAllowedApps,
  sanitizeAllowedDevices,
  type AllowedClientBuildRecord,
  type DeviceDomainFilterOption,
  type DeviceRoleFilterOption,
  type DeviceSecurityAuditLogRecord,
  type DynamicAppOption,
  type ObservedClientBuildRecord,
  type OfficialDeviceType,
  type StoredLastDeviceInfo,
  type UserDeviceSecurityRecord,
} from '../../shared/deviceSecurity.js';
import {
  CLIENT_APP_REGISTRY,
  formatDomainLabel,
  normalizeDomainCode,
  resolveClientAppIdentity,
} from '../../shared/clientApps.js';

const router = Router();
export const adminBuildsRouter = Router();

function formatBuildRow(row: any): AllowedClientBuildRecord {
  return {
    id: Number(row.id),
    clientType: row.client_type === 'DESKTOP' ? 'DESKTOP' : 'APK',
    appChannel: String(row.app_channel || 'all'),
    versionLabel: String(row.version_label || ''),
    signatureHash: String(row.signature_hash || ''),
    isActive: Boolean(row.is_active),
    deprecatedAt: row.deprecated_at ? new Date(row.deprecated_at).toISOString() : null,
    notes: row.notes ? String(row.notes) : null,
    registeredByUserId: row.registered_by_user_id ? Number(row.registered_by_user_id) : null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

function inferFallbackDeviceFromSessionRow(row: any): StoredLastDeviceInfo | null {
  const ua = typeof row.session_user_agent === 'string' ? row.session_user_agent.trim() : '';
  if (!ua) return null;
  const app = resolveClientAppIdentity({
    userAgent: ua,
    domain: row.session_domain ?? null,
  });
  const uaLower = ua.toLowerCase();
  let deviceType: OfficialDeviceType = 'WEB_BROWSER';
  let clientType: 'APK' | 'DESKTOP' | 'WEB' = 'WEB';

  if (app.channel === 'desktop') {
    clientType = 'DESKTOP';
    deviceType = 'DESKTOP_APP';
  } else if (app.channel === 'apk') {
    clientType = 'APK';
    const isTablet = uaLower.includes('ipad') || uaLower.includes('tablet') || (uaLower.includes('android') && !uaLower.includes('mobile'));
    deviceType = isTablet ? 'TABLET' : 'PHONE';
  }

  let osInfo = 'Inconnu';
  if (/windows/i.test(ua)) osInfo = 'Windows';
  else if (/android\s+([0-9.]+)/i.test(ua)) osInfo = `Android ${ua.match(/android\s+([0-9.]+)/i)?.[1] || ''}`.trim();
  else if (/iphone|ipad/i.test(ua)) osInfo = 'iOS';
  else if (/mac os x/i.test(ua)) osInfo = 'macOS';
  else if (/linux/i.test(ua)) osInfo = 'Linux';

  return {
    client_type: clientType,
    device_type: deviceType,
    device_uuid: null,
    uuid_source: null,
    device_name: app.appName,
    os_info: osInfo,
    app_signature_hash: null,
    app_channel: app.appKey,
    emulator_score: 0,
    emulator_triggers: [],
    screen_protection_enabled: null,
    ip: row.session_ip ?? null,
    user_agent: ua,
    seen_at: row.session_last_activity
      ? new Date(row.session_last_activity).toISOString()
      : new Date().toISOString(),
    is_inferred: true,
  };
}

const KNOWN_ROLE_LABELS: Array<{ value: string; label: string }> = [
  { value: 'admin', label: 'Administrateur' },
  { value: 'agent', label: 'Agent Régional' },
  { value: 'sub-agent', label: 'Agent Secteur' },
  { value: 'brigade', label: 'Agent de Brigade' },
  { value: 'poste-control', label: 'Poste de contrôle' },
  { value: 'triage', label: 'Agent de Triage' },
  { value: 'sous-secteur', label: 'Sous-secteur' },
  { value: 'hunting-guide', label: 'Guide de Chasse' },
  { value: 'hunter', label: 'Chasseur' },
  { value: 'amodiataire', label: 'Amodiataire' },
  { value: 'cites-applicant', label: 'Demandeur CITES' },
];

function normalizeRoleKey(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, '-');
}

function formatFallbackRoleLabel(roleKey: string): string {
  const known = KNOWN_ROLE_LABELS.find((item) => item.value === roleKey);
  if (known) return known.label;
  return roleKey
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function formatUserRow(
  row: any,
  meta?: {
    isSupervisor: boolean;
    roleMetierLabel: string | null;
    roleMetierCode: string | null;
    domains?: string[];
  }
): UserDeviceSecurityRecord {
  const isSuper = Boolean(row.is_super_admin);
  const role = String(row.role || 'hunter');
  const roleNorm = normalizeRoleKey(role);
  const explicitDeviceInfo =
    row.last_device_info && typeof row.last_device_info === 'object'
      ? (row.last_device_info as StoredLastDeviceInfo)
      : null;
  const resolvedDeviceInfo = explicitDeviceInfo || inferFallbackDeviceFromSessionRow(row);
  const isSupervisor =
    Boolean(meta?.isSupervisor) ||
    roleNorm.includes('superviseur') ||
    roleNorm.includes('supervisor');

  const domainSet = new Set<string>(meta?.domains || []);
  if (row.session_domain) {
    const sessDom = normalizeDomainCode(row.session_domain);
    if (sessDom && sessDom !== 'GLOBAL' && sessDom !== 'SYSTEM') {
      domainSet.add(sessDom);
    }
  }
  if (domainSet.size === 0) {
    if (roleNorm === 'hunter' || roleNorm === 'hunting-guide' || roleNorm === 'amodiataire') {
      domainSet.add('CHASSE');
    } else if (roleNorm.startsWith('cites')) {
      domainSet.add('CITES');
    }
  }

  return {
    id: Number(row.id),
    username: String(row.username || ''),
    email: String(row.email || ''),
    firstName: row.first_name ?? null,
    lastName: row.last_name ?? null,
    role,
    isSuperAdmin: isSuper,
    isSupervisor,
    roleMetierLabel: meta?.roleMetierLabel ?? null,
    roleMetierCode: meta?.roleMetierCode ?? null,
    domains: Array.from(domainSet),
    region: row.region ?? null,
    departement: row.departement ?? null,
    matricule: row.matricule ?? null,
    isActive: row.is_active !== false,
    isSuspended: Boolean(row.is_suspended),
    lastLogin: row.last_login ? new Date(row.last_login).toISOString() : null,
    allowedDevices: sanitizeAllowedDevices(
      row.allowed_devices,
      getDefaultAllowedDevicesForRole(role, isSuper)
    ),
    allowedApps: sanitizeAllowedApps(row.allowed_apps),
    allowScreenshots: Boolean(row.allow_screenshots),
    strictDeviceBinding: Boolean(row.strict_device_binding),
    boundDeviceUuid: row.bound_device_uuid ?? null,
    lastDeviceInfo: resolvedDeviceInfo,
    tokenVersion: Math.max(1, Number(row.token_version || 1)),
  };
}

function formatAuditRow(row: any): DeviceSecurityAuditLogRecord {
  return {
    id: Number(row.id),
    userId: row.user_id ? Number(row.user_id) : null,
    username: row.username ?? null,
    action: String(row.action || ''),
    severity:
      row.severity === 'critical' || row.severity === 'warning' ? row.severity : 'info',
    clientType: row.client_type ?? null,
    deviceType: row.device_type ?? null,
    deviceUuid: row.device_uuid ?? null,
    uuidSource: row.uuid_source ?? null,
    ipAddress: row.ip_address ?? null,
    details: row.details && typeof row.details === 'object' ? row.details : null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
  };
}

async function registerOrUpdateClientBuild(params: {
  clientTypeRaw: unknown;
  appChannelRaw?: unknown;
  versionLabelRaw: unknown;
  signatureHashRaw: unknown;
  isActiveRaw?: unknown;
  deprecatedAtRaw?: unknown;
  notesRaw?: unknown;
  actorUserId: number | null;
  actorLabel: string;
  ipAddress: string;
  source: 'superadmin_ui' | 'deploy_token_cli';
}): Promise<{ ok: true; build: AllowedClientBuildRecord } | { ok: false; status: number; message: string }> {
  const clientType = String(params.clientTypeRaw || '').trim().toUpperCase();
  if (clientType !== 'APK' && clientType !== 'DESKTOP') {
    return { ok: false, status: 400, message: "client_type doit être 'APK' ou 'DESKTOP'." };
  }
  const versionLabel = String(params.versionLabelRaw || '').trim().slice(0, 80);
  if (!versionLabel) {
    return { ok: false, status: 400, message: 'version_label est obligatoire.' };
  }
  const signatureHash = String(params.signatureHashRaw || '')
    .trim()
    .toLowerCase()
    .replace(/^sha256:/, '')
    .replace(/:/g, '');
  if (!/^[a-f0-9]{64}$/.test(signatureHash)) {
    return {
      ok: false,
      status: 400,
      message: 'signature_hash doit être une empreinte SHA-256 hexadécimale valide (64 caractères).',
    };
  }
  const appChannel = String(params.appChannelRaw || 'all').trim().toLowerCase().slice(0, 48) || 'all';
  const isActive = typeof params.isActiveRaw === 'boolean' ? params.isActiveRaw : true;
  const notes =
    typeof params.notesRaw === 'string' && params.notesRaw.trim()
      ? params.notesRaw.trim().slice(0, 500)
      : null;

  let deprecatedAt: Date | null = null;
  if (params.deprecatedAtRaw) {
    const parsed = new Date(String(params.deprecatedAtRaw));
    if (Number.isNaN(parsed.getTime())) {
      return { ok: false, status: 400, message: 'deprecated_at est invalide.' };
    }
    deprecatedAt = parsed;
  }

  await ensureDeviceSecurityTables();
  const res = await pg.query(
    `INSERT INTO allowed_client_builds (
       client_type, app_channel, version_label, signature_hash,
       is_active, deprecated_at, notes, registered_by_user_id, created_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
     ON CONFLICT (client_type, signature_hash) DO UPDATE SET
       app_channel = EXCLUDED.app_channel,
       version_label = EXCLUDED.version_label,
       is_active = EXCLUDED.is_active,
       deprecated_at = EXCLUDED.deprecated_at,
       notes = COALESCE(EXCLUDED.notes, allowed_client_builds.notes),
       updated_at = NOW()
     RETURNING *`,
    [
      clientType,
      appChannel,
      versionLabel,
      signatureHash,
      isActive,
      deprecatedAt,
      notes,
      params.actorUserId,
    ]
  );

  const build = formatBuildRow(res.rows[0]);
  await recordDeviceSecurityAudit({
    userId: params.actorUserId,
    username: params.actorLabel,
    action: 'ADMIN_BUILD_REGISTERED',
    severity: 'info',
    clientType: build.clientType,
    ipAddress: params.ipAddress,
    details: {
      build_id: build.id,
      version_label: build.versionLabel,
      app_channel: build.appChannel,
      signature_hash_prefix: build.signatureHash.slice(0, 12),
      source: params.source,
    },
  });

  return { ok: true, build };
}

// =========================================================================
// Endpoint CI/CD et SuperAdmin : POST /api/v1/admin/builds
// Accepte soit X-Deploy-Token (DEPLOY_BUILD_TOKEN_PROD / STAGING), soit JWT SuperAdmin
// =========================================================================
const authenticateDeployOrSuperAdmin = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const deployHeader = req.headers['x-deploy-token'];
  const rawToken = Array.isArray(deployHeader) ? deployHeader[0] : deployHeader;
  if (rawToken) {
    const check = verifyDeployBuildToken(rawToken);
    if (!check.valid) {
      return res.status(401).json({
        code: 'INVALID_DEPLOY_TOKEN',
        message: 'Jeton de déploiement X-Deploy-Token invalide.',
      });
    }
    (req as any).__deployTokenEnv = check.environment;
    return next();
  }
  return isAuthenticated(req, res, () => isSuperAdmin(req, res, next));
};

adminBuildsRouter.post('/', authenticateDeployOrSuperAdmin, async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const deployEnv = (req as any).__deployTokenEnv as string | undefined;
    const actorUser = req.user as any;
    const result = await registerOrUpdateClientBuild({
      clientTypeRaw: body.client_type ?? body.clientType,
      appChannelRaw: body.app_channel ?? body.appChannel,
      versionLabelRaw: body.version_label ?? body.versionLabel,
      signatureHashRaw: body.signature_hash ?? body.signatureHash,
      isActiveRaw: body.is_active ?? body.isActive,
      deprecatedAtRaw: body.deprecated_at ?? body.deprecatedAt,
      notesRaw: body.notes,
      actorUserId: actorUser?.id ? Number(actorUser.id) : null,
      actorLabel: deployEnv
        ? `ci-deploy:${deployEnv}`
        : String(actorUser?.username || 'superadmin'),
      ipAddress: extractClientIp(req),
      source: deployEnv ? 'deploy_token_cli' : 'superadmin_ui',
    });

    if ('status' in result) {
      return res.status(result.status).json({ message: result.message });
    }
    return res.status(201).json({ ok: true, build: result.build });
  } catch (err) {
    console.error('[ADMIN-BUILDS] Erreur enregistrement build:', err);
    return res.status(500).json({ message: "Erreur lors de l'enregistrement du build." });
  }
});

// =========================================================================
// Routes SuperAdmin dédiées à la page "Device" (/api/superadmin/devices/*)
// =========================================================================
router.use(isAuthenticated, isSuperAdmin);

router.get('/overview', async (_req: Request, res: Response) => {
  try {
    await ensureDeviceSecurityTables();
    const [usersRawRes, buildsStatsRes, auditStatsRes] = await Promise.all([
      pg.query(`
        SELECT
          u.id, u.is_super_admin, u.role, u.allow_screenshots,
          u.strict_device_binding, u.bound_device_uuid, u.last_device_info,
          s.user_agent AS session_user_agent,
          s.ip_address AS session_ip,
          s.domain AS session_domain,
          s.last_activity AS session_last_activity
        FROM users u
        LEFT JOIN LATERAL (
          SELECT user_agent, ip_address, domain, last_activity
          FROM active_sessions
          WHERE user_id = u.id
          ORDER BY last_activity DESC NULLS LAST, created_at DESC NULLS LAST
          LIMIT 1
        ) s ON TRUE
      `),
      pg.query(`
        SELECT
          COUNT(*)::int AS total_builds,
          COUNT(*) FILTER (WHERE is_active = TRUE)::int AS active_builds,
          COUNT(*) FILTER (WHERE is_active = TRUE AND deprecated_at IS NOT NULL AND deprecated_at <= NOW())::int AS deprecated_builds
        FROM allowed_client_builds
      `),
      pg.query(`
        SELECT
          COUNT(*) FILTER (WHERE action = 'DEVICE_TYPE_BLOCKED' AND device_type = 'ANDROID_EMULATOR' AND created_at >= NOW() - INTERVAL '14 days')::int AS emulator_hits_14d,
          COUNT(*) FILTER (WHERE action LIKE '%_BLOCKED' AND created_at >= NOW() - INTERVAL '14 days')::int AS blocked_14d
        FROM device_security_audit_logs
      `),
    ]);

    const byDeviceType: Record<OfficialDeviceType, number> = {
      WEB_BROWSER: 0,
      DESKTOP_APP: 0,
      PHONE: 0,
      TABLET: 0,
      ANDROID_EMULATOR: 0,
    };
    let observedDevices = 0;
    let strictBindingEnabled = 0;
    let boundDevicesCount = 0;
    let screenshotsAllowedCount = 0;
    let androidIdFallbackCount = 0;
    let activeApkTerminals = 0;

    for (const row of usersRawRes.rows) {
      if (row.strict_device_binding) strictBindingEnabled++;
      if (row.bound_device_uuid) boundDevicesCount++;
      if (row.allow_screenshots) screenshotsAllowedCount++;

      const resolved =
        row.last_device_info && typeof row.last_device_info === 'object'
          ? (row.last_device_info as StoredLastDeviceInfo)
          : inferFallbackDeviceFromSessionRow(row);

      if (resolved) {
        observedDevices++;
        if (resolved.uuid_source === 'ANDROID_ID') androidIdFallbackCount++;
        if (resolved.client_type === 'APK') activeApkTerminals++;
        if (resolved.device_type in byDeviceType) {
          byDeviceType[resolved.device_type]++;
        }
      }
    }

    const b = buildsStatsRes.rows[0] || {};
    const a = auditStatsRes.rows[0] || {};

    return res.json({
      metrics: {
        totalUsers: usersRawRes.rows.length,
        observedDevices,
        strictBindingEnabled,
        boundDevicesCount,
        screenshotsAllowedCount,
        androidIdFallbackCount,
        byDeviceType,
        activeApkTerminals,
        totalBuilds: Number(b.total_builds || 0),
        activeBuilds: Number(b.active_builds || 0),
        deprecatedBuilds: Number(b.deprecated_builds || 0),
        emulatorHits14d: Number(a.emulator_hits_14d || 0),
        blocked14d: Number(a.blocked_14d || 0),
      },
    });
  } catch (err) {
    console.error('[SUPERADMIN-DEVICES] Erreur overview:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement de la synthèse terminaux.' });
  }
});

async function buildDynamicAppCatalog(observedUsers?: UserDeviceSecurityRecord[]): Promise<DynamicAppOption[]> {
  const byKey = new Map<string, DynamicAppOption>();

  // 1. Toutes les applications du registre canonique (APK, Desktop, Web)
  for (const def of CLIENT_APP_REGISTRY) {
    byKey.set(def.key.toLowerCase(), {
      key: def.key.toLowerCase(),
      label: def.label,
      channel: def.channel,
      domain: def.domain,
      domainLabel: formatDomainLabel(def.domain),
      badgeClass: def.badgeClass,
    });
  }

  // 2. Tout client dynamique supplémentaire observé sur les utilisateurs ou builds enregistrés
  try {
    const buildsRes = await pg.query(
      `SELECT DISTINCT client_type, app_channel FROM allowed_client_builds WHERE COALESCE(app_channel, '') <> ''`
    );
    for (const row of buildsRes.rows || []) {
      const key = String(row.app_channel || '').trim().toLowerCase();
      if (!key || key === 'all' || byKey.has(key)) continue;
      const channel: 'apk' | 'desktop' | 'web' = row.client_type === 'DESKTOP' ? 'desktop' : 'apk';
      const domainToken = key.replace(/-(apk|desktop)$/i, '').toUpperCase() || 'GLOBAL';
      byKey.set(key, {
        key,
        label: `${formatDomainLabel(domainToken)} ${channel === 'desktop' ? 'Desktop' : 'APK'}`,
        channel,
        domain: domainToken,
        domainLabel: formatDomainLabel(domainToken),
        badgeClass:
          channel === 'desktop'
            ? 'bg-cyan-100 text-cyan-800 border-cyan-200'
            : 'bg-indigo-100 text-indigo-800 border-indigo-200',
      });
    }
  } catch {
    // Non bloquant
  }

  if (Array.isArray(observedUsers)) {
    for (const u of observedUsers) {
      const info = u.lastDeviceInfo;
      if (!info) continue;
      const resolved = resolveClientAppIdentity({
        userAgent: info.user_agent,
        isNative: info.client_type === 'APK',
        isDesktop: info.client_type === 'DESKTOP',
      });
      const key = String(info.app_channel || resolved.appKey || '').trim().toLowerCase();
      if (!key || key === 'apk' || key === 'desktop' || byKey.has(key)) continue;
      byKey.set(key, {
        key,
        label: resolved.appName || key,
        channel: resolved.channel,
        domain: resolved.domain,
        domainLabel: resolved.domainLabel,
        badgeClass: resolved.badgeClass,
      });
    }
  }

  const order: Record<'apk' | 'desktop' | 'web', number> = { apk: 0, desktop: 1, web: 2 };
  return Array.from(byKey.values()).sort((a, b) => {
    const d = order[a.channel] - order[b.channel];
    return d !== 0 ? d : a.label.localeCompare(b.label, 'fr');
  });
}

router.get('/users', async (_req: Request, res: Response) => {
  try {
    await ensureDeviceSecurityTables();
    const [result, metaRes, metierCatalogRes, userDomainsRes, domainesCatalogRes] = await Promise.all([
      pg.query(`
        SELECT
          u.id, u.username, u.email, u.first_name, u.last_name, u.role, u.is_super_admin,
          u.region, u.departement, u.matricule, u.is_active, u.is_suspended, u.last_login,
          u.allowed_devices, u.allowed_apps, u.allow_screenshots, u.strict_device_binding,
          u.bound_device_uuid, u.last_device_info, u.token_version,
          s.user_agent AS session_user_agent,
          s.ip_address AS session_ip,
          s.domain AS session_domain,
          s.last_activity AS session_last_activity
        FROM users u
        LEFT JOIN LATERAL (
          SELECT user_agent, ip_address, domain, last_activity
          FROM active_sessions
          WHERE user_id = u.id
          ORDER BY last_activity DESC NULLS LAST, created_at DESC NULLS LAST
          LIMIT 1
        ) s ON TRUE
        ORDER BY u.is_super_admin DESC, COALESCE(s.last_activity, u.last_login) DESC NULLS LAST, u.id ASC
      `),
      pg.query(`
        SELECT
          ag.user_id AS user_id,
          COALESCE(MAX(rm_aff.label_fr), MAX(rm_direct.label_fr)) AS role_metier_label,
          COALESCE(MAX(rm_aff.code), MAX(rm_direct.code)) AS role_metier_code,
          BOOL_OR(
            COALESCE(rm_direct.is_supervisor, false)
            OR rm_direct.territorial_scope IS NOT NULL
            OR jsonb_array_length(COALESCE(rm_direct.pilotage_domains, '[]'::jsonb)) > 0
            OR COALESCE(rm_aff.is_supervisor, false)
            OR rm_aff.territorial_scope IS NOT NULL
            OR jsonb_array_length(COALESCE(rm_aff.pilotage_domains, '[]'::jsonb)) > 0
          ) AS is_supervisor
        FROM agents ag
        LEFT JOIN roles_metier rm_direct ON rm_direct.id = ag.role_metier_id
        LEFT JOIN affectations af ON af.agent_id = ag.id_agent AND af.active = true
        LEFT JOIN roles_metier rm_aff ON rm_aff.id = af.role_metier_id
        WHERE ag.user_id IS NOT NULL
        GROUP BY ag.user_id
      `).catch(() => ({ rows: [] as any[] })),
      pg.query(`
        SELECT code, label_fr, is_supervisor
        FROM roles_metier
        WHERE COALESCE(label_fr, '') <> ''
        ORDER BY label_fr ASC
      `).catch(() => ({ rows: [] as any[] })),
      pg.query(`
        SELECT ud.user_id, ud.domain, d.code_slug, d.nom_domaine
        FROM user_domains ud
        LEFT JOIN domaines d ON d.id = ud.domaine_id
        WHERE COALESCE(ud.active, true) = true
      `).catch(() => ({ rows: [] as any[] })),
      pg.query(`
        SELECT code_slug, nom_domaine
        FROM domaines
        ORDER BY id ASC
      `).catch(() => ({ rows: [] as any[] })),
    ]);

    const domainsByUserId = new Map<number, Set<string>>();
    for (const r of userDomainsRes.rows || []) {
      const uid = Number(r.user_id);
      if (!Number.isInteger(uid) || uid <= 0) continue;
      const code = normalizeDomainCode(r.code_slug || r.domain || r.nom_domaine);
      if (!code || code === 'GLOBAL' || code === 'SYSTEM') continue;
      if (!domainsByUserId.has(uid)) domainsByUserId.set(uid, new Set());
      domainsByUserId.get(uid)!.add(code);
    }

    const metaByUserId = new Map<
      number,
      { isSupervisor: boolean; roleMetierLabel: string | null; roleMetierCode: string | null; domains: string[] }
    >();
    for (const r of metaRes.rows || []) {
      const uid = Number(r.user_id);
      metaByUserId.set(uid, {
        isSupervisor: Boolean(r.is_supervisor),
        roleMetierLabel: r.role_metier_label ? String(r.role_metier_label) : null,
        roleMetierCode: r.role_metier_code ? String(r.role_metier_code) : null,
        domains: Array.from(domainsByUserId.get(uid) || []),
      });
    }
    for (const [uid, domSet] of Array.from(domainsByUserId.entries())) {
      if (!metaByUserId.has(uid)) {
        metaByUserId.set(uid, {
          isSupervisor: false,
          roleMetierLabel: null,
          roleMetierCode: null,
          domains: Array.from(domSet),
        });
      }
    }

    const users = result.rows.map((row: any) =>
      formatUserRow(row, metaByUserId.get(Number(row.id)))
    );

    // Construction dynamique de la liste des rôles (Superviseurs + rôles système/terrain + futurs rôles DB + rôles métier)
    const roleCounts = new Map<string, number>();
    const metierCounts = new Map<string, number>();
    let supervisorCount = 0;

    for (const u of users) {
      const rKey = normalizeRoleKey(u.role);
      if (rKey) roleCounts.set(rKey, (roleCounts.get(rKey) || 0) + 1);
      if (u.isSupervisor) supervisorCount += 1;
      if (u.roleMetierLabel) {
        const mKey = u.roleMetierLabel.trim().toLowerCase();
        metierCounts.set(mKey, (metierCounts.get(mKey) || 0) + 1);
      }
    }

    const roleOptions: DeviceRoleFilterOption[] = [
      {
        value: '__supervisor__',
        label: 'Superviseur',
        count: supervisorCount,
        kind: 'supervisor',
      },
    ];

    const seenRoleKeys = new Set<string>();
    const seenLabels = new Set<string>(['superviseur']);

    // 1. Rôles canoniques et terrain (toujours présents même avant activation des comptes : Brigade, Poste de contrôle, Triage, Sous-secteur...)
    for (const item of KNOWN_ROLE_LABELS) {
      seenRoleKeys.add(item.value);
      seenLabels.add(item.label.toLowerCase());
      roleOptions.push({
        value: item.value,
        label: item.label,
        count: roleCounts.get(item.value) || 0,
        kind: 'role',
      });
    }

    // 2. Tout rôle supplémentaire présent dynamiquement dans users.role (futurs domaines / évolutions)
    for (const [rKey, count] of Array.from(roleCounts.entries())) {
      if (!seenRoleKeys.has(rKey)) {
        seenRoleKeys.add(rKey);
        const label = formatFallbackRoleLabel(rKey);
        seenLabels.add(label.toLowerCase());
        roleOptions.push({
          value: rKey,
          label,
          count,
          kind: 'role',
        });
      }
    }

    // 3. Rôles métier dynamiques configurés dans roles_metier (même sans compte activé)
    for (const rm of metierCatalogRes.rows || []) {
      const label = String(rm.label_fr || '').trim();
      if (!label) continue;
      const lowerLabel = label.toLowerCase();
      if (seenLabels.has(lowerLabel)) continue;
      seenLabels.add(lowerLabel);
      roleOptions.push({
        value: `metier:${label}`,
        label,
        count: metierCounts.get(lowerLabel) || 0,
        kind: 'metier',
      });
    }

    const domainCounts = new Map<string, number>();
    for (const u of users) {
      for (const d of u.domains || []) {
        domainCounts.set(d, (domainCounts.get(d) || 0) + 1);
      }
    }

    const domainOptions: DeviceDomainFilterOption[] = [];
    const seenDomainCodes = new Set<string>();
    for (const dRow of domainesCatalogRes.rows || []) {
      const code = normalizeDomainCode(dRow.code_slug || dRow.nom_domaine);
      if (!code || code === 'GLOBAL' || code === 'SYSTEM' || seenDomainCodes.has(code)) continue;
      seenDomainCodes.add(code);
      domainOptions.push({
        value: code,
        label: String(dRow.nom_domaine || '').trim() || formatDomainLabel(code),
        count: domainCounts.get(code) || 0,
      });
    }
    for (const [code, count] of Array.from(domainCounts.entries())) {
      if (!seenDomainCodes.has(code)) {
        seenDomainCodes.add(code);
        domainOptions.push({
          value: code,
          label: formatDomainLabel(code),
          count,
        });
      }
    }

    const appCatalog = await buildDynamicAppCatalog(users);

    return res.json({
      users,
      roleOptions,
      domainOptions,
      appCatalog,
    });
  } catch (err) {
    console.error('[SUPERADMIN-DEVICES] Erreur liste utilisateurs:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des terminaux utilisateurs.' });
  }
});

router.patch('/users/:id', async (req: Request, res: Response) => {
  try {
    await ensureDeviceSecurityTables();
    const targetUserId = Number(req.params.id);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ message: 'Identifiant utilisateur invalide.' });
    }

    const existingRes = await pg.query(
      `SELECT id, username, role, is_super_admin, allowed_devices, allowed_apps, allow_screenshots,
              strict_device_binding, bound_device_uuid
       FROM users WHERE id = $1 LIMIT 1`,
      [targetUserId]
    );
    if (existingRes.rows.length === 0) {
      return res.status(404).json({ message: 'Utilisateur introuvable.' });
    }
    const existing = existingRes.rows[0];
    const isTargetSuperAdmin = Boolean(existing.is_super_admin);
    const body = req.body || {};

    const defaultDevices = getDefaultAllowedDevicesForRole(existing.role, isTargetSuperAdmin);
    const rawDevices = sanitizeAllowedDevices(
      body.allowedDevices !== undefined ? body.allowedDevices : existing.allowed_devices,
      defaultDevices
    );
    const rawApps =
      body.allowedApps !== undefined
        ? sanitizeAllowedApps(body.allowedApps)
        : sanitizeAllowedApps(existing.allowed_apps);

    const appCatalog = await buildDynamicAppCatalog();
    const reconciled = reconcileDevicesAndApps({
      allowedDevices: rawDevices,
      allowedApps: rawApps,
      catalog: appCatalog,
      isSuperAdmin: isTargetSuperAdmin,
    });
    const nextAllowedDevices = reconciled.allowedDevices;
    const nextAllowedApps = reconciled.allowedApps;

    const nextAllowScreenshots =
      typeof body.allowScreenshots === 'boolean'
        ? body.allowScreenshots
        : Boolean(existing.allow_screenshots);
    const nextStrictBinding =
      typeof body.strictDeviceBinding === 'boolean'
        ? body.strictDeviceBinding
        : Boolean(existing.strict_device_binding);

    const updatedRes = await pg.query(
      `UPDATE users
       SET allowed_devices = $1::jsonb,
           allowed_apps = $2::jsonb,
           allow_screenshots = $3,
           strict_device_binding = $4,
           updated_at = NOW()
       WHERE id = $5
       RETURNING
         id, username, email, first_name, last_name, role, is_super_admin,
         region, departement, matricule, is_active, is_suspended, last_login,
         allowed_devices, allowed_apps, allow_screenshots, strict_device_binding,
         bound_device_uuid, last_device_info, token_version`,
      [
        JSON.stringify(nextAllowedDevices),
        nextAllowedApps ? JSON.stringify(nextAllowedApps) : null,
        nextAllowScreenshots,
        nextStrictBinding,
        targetUserId,
      ]
    );

    const nextTokenVersion = await bumpUserTokenVersion(targetUserId);
    const updatedUser = formatUserRow({
      ...updatedRes.rows[0],
      token_version: nextTokenVersion,
    });

    // Notification temps réel sur la room distribuée user:<id> (ex: bascule FLAG_SECURE / setContentProtection)
    emitSocketEventToUser(req.app, targetUserId, 'device:policy-updated', {
      userId: targetUserId,
      allow_screenshots: nextAllowScreenshots,
      allowed_devices: nextAllowedDevices,
      strict_device_binding: nextStrictBinding,
      token_version: nextTokenVersion,
      updatedAt: new Date().toISOString(),
    });

    // Révocation et déconnexion immédiate des sessions actives (sauf auto-édition du SuperAdmin courant)
    const actor = req.user as any;
    const isSelfEdit = Number(actor?.id) === targetUserId;
    const shouldForceDisconnect =
      !isSelfEdit && (body.forceDisconnect !== false);

    if (shouldForceDisconnect) {
      await revokeUserActiveSession(targetUserId).catch(() => {});
      disconnectReplacedUserSockets(
        (req.app as any)?.io,
        (req.app as any)?.userSockets,
        targetUserId,
        null,
        {
          code: 'DEVICE_POLICY_CHANGED',
          reason: 'admin_device_policy_updated',
          message:
            'Votre politique de sécurité terminal a été mise à jour par le Super-Administrateur. Veuillez vous reconnecter.',
        }
      );
    }

    await recordDeviceSecurityAudit({
      userId: targetUserId,
      username: String(existing.username || ''),
      action: 'ADMIN_USER_DEVICE_POLICY_UPDATED',
      severity: 'info',
      ipAddress: extractClientIp(req),
      details: {
        actor_id: Number(actor?.id || 0),
        actor_username: String(actor?.username || 'superadmin'),
        allowed_devices: nextAllowedDevices,
        allowed_apps: nextAllowedApps,
        allow_screenshots: nextAllowScreenshots,
        strict_device_binding: nextStrictBinding,
        forced_disconnect: shouldForceDisconnect,
      },
    });

    return res.json({ ok: true, user: updatedUser });
  } catch (err) {
    console.error('[SUPERADMIN-DEVICES] Erreur patch user:', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour de cet utilisateur.' });
  }
});

// Application groupée dynamique par rôle ou par sélection de comptes (hors comptes SuperAdmin protégés)
router.post('/roles/apply', async (req: Request, res: Response) => {
  try {
    await ensureDeviceSecurityTables();
    const actor = req.user as any;
    const body = req.body || {};
    const rawUserIds = Array.isArray(body.userIds)
      ? Array.from(
          new Set(
            body.userIds
              .map((v: unknown) => Number(v))
              .filter((n: number) => Number.isInteger(n) && n > 0)
          )
        )
      : [];
    const roleFilter = String(body.roleFilter || '').trim();
    if (rawUserIds.length === 0 && !roleFilter) {
      return res.status(400).json({ message: 'Rôle cible ou sélection de comptes requis.' });
    }

    const appCatalog = await buildDynamicAppCatalog();
    const rawDevices = sanitizeAllowedDevices(body.allowedDevices, ['WEB_BROWSER']);
    const rawApps = sanitizeAllowedApps(body.allowedApps);
    const reconciled = reconcileDevicesAndApps({
      allowedDevices: rawDevices,
      allowedApps: rawApps,
      catalog: appCatalog,
      isSuperAdmin: false,
    });

    let targetIds: number[] = [];
    if (rawUserIds.length > 0) {
      const selRes = await pg.query(
        `SELECT id FROM users WHERE id = ANY($1::int[]) AND COALESCE(is_super_admin, false) = false`,
        [rawUserIds]
      );
      targetIds = (selRes.rows || [])
        .map((r: any) => Number(r.id))
        .filter((n: number) => Number.isInteger(n) && n > 0);
    } else if (roleFilter === '__supervisor__') {
      const supRes = await pg.query(`
        SELECT DISTINCT u.id
        FROM users u
        LEFT JOIN agents ag ON ag.user_id = u.id
        LEFT JOIN roles_metier rm_direct ON rm_direct.id = ag.role_metier_id
        LEFT JOIN affectations af ON af.agent_id = ag.id_agent AND af.active = true
        LEFT JOIN roles_metier rm_aff ON rm_aff.id = af.role_metier_id
        WHERE COALESCE(u.is_super_admin, false) = false
          AND (
            LOWER(COALESCE(u.role, '')) LIKE '%superviseur%'
            OR LOWER(COALESCE(u.role, '')) LIKE '%supervisor%'
            OR COALESCE(rm_direct.is_supervisor, false) = true
            OR rm_direct.territorial_scope IS NOT NULL
            OR jsonb_array_length(COALESCE(rm_direct.pilotage_domains, '[]'::jsonb)) > 0
            OR COALESCE(rm_aff.is_supervisor, false) = true
            OR rm_aff.territorial_scope IS NOT NULL
            OR jsonb_array_length(COALESCE(rm_aff.pilotage_domains, '[]'::jsonb)) > 0
          )
      `);
      targetIds = (supRes.rows || []).map((r: any) => Number(r.id)).filter((n: number) => Number.isInteger(n) && n > 0);
    } else if (roleFilter.startsWith('metier:')) {
      const targetLabel = roleFilter.slice('metier:'.length).trim().toLowerCase();
      const metierRes = await pg.query(
        `SELECT DISTINCT u.id
         FROM users u
         INNER JOIN agents ag ON ag.user_id = u.id
         LEFT JOIN roles_metier rm_direct ON rm_direct.id = ag.role_metier_id
         LEFT JOIN affectations af ON af.agent_id = ag.id_agent AND af.active = true
         LEFT JOIN roles_metier rm_aff ON rm_aff.id = af.role_metier_id
         WHERE COALESCE(u.is_super_admin, false) = false
           AND (
             LOWER(TRIM(COALESCE(rm_aff.label_fr, ''))) = $1
             OR LOWER(TRIM(COALESCE(rm_direct.label_fr, ''))) = $1
           )`,
        [targetLabel]
      );
      targetIds = (metierRes.rows || []).map((r: any) => Number(r.id)).filter((n: number) => Number.isInteger(n) && n > 0);
    } else {
      const normalizedTarget = normalizeRoleKey(roleFilter);
      const roleRes = await pg.query(
        `SELECT id, role FROM users WHERE COALESCE(is_super_admin, false) = false`
      );
      targetIds = (roleRes.rows || [])
        .filter((r: any) => normalizeRoleKey(r.role) === normalizedTarget)
        .map((r: any) => Number(r.id))
        .filter((n: number) => Number.isInteger(n) && n > 0);
    }

    if (targetIds.length === 0) {
      return res.json({ ok: true, updatedCount: 0 });
    }

    const applyScreenshots = typeof body.allowScreenshots === 'boolean' ? body.allowScreenshots : null;
    const applyStrictBinding = typeof body.strictDeviceBinding === 'boolean' ? body.strictDeviceBinding : null;

    await pg.query(
      `UPDATE users
       SET allowed_devices = $1::jsonb,
           allowed_apps = $2::jsonb,
           allow_screenshots = COALESCE($3, allow_screenshots),
           strict_device_binding = COALESCE($4, strict_device_binding),
           updated_at = NOW()
       WHERE id = ANY($5::int[])`,
      [
        JSON.stringify(reconciled.allowedDevices),
        reconciled.allowedApps ? JSON.stringify(reconciled.allowedApps) : null,
        applyScreenshots,
        applyStrictBinding,
        targetIds,
      ]
    );

    await Promise.all(
      targetIds.map(async (uid) => {
        await bumpUserTokenVersion(uid).catch(() => {});
        await revokeUserActiveSession(uid).catch(() => {});
        disconnectReplacedUserSockets(
          (req.app as any)?.io,
          (req.app as any)?.userSockets,
          uid,
          null,
          {
            code: 'DEVICE_POLICY_CHANGED',
            reason: 'admin_role_device_policy_applied',
            message:
              'Votre politique de sécurité terminal a été mise à jour par le Super-Administrateur. Veuillez vous reconnecter.',
          }
        );
      })
    );

    await recordDeviceSecurityAudit({
      userId: Number(actor?.id || 0) || null,
      username: String(actor?.username || 'superadmin'),
      action: 'ADMIN_ROLE_DEVICE_POLICY_APPLIED',
      severity: 'warning',
      ipAddress: extractClientIp(req),
      details: {
        role_filter: roleFilter,
        updated_count: targetIds.length,
        allowed_devices: reconciled.allowedDevices,
        allowed_apps: reconciled.allowedApps,
        allow_screenshots: applyScreenshots,
        strict_device_binding: applyStrictBinding,
      },
    });

    return res.json({
      ok: true,
      updatedCount: targetIds.length,
      allowedDevices: reconciled.allowedDevices,
      allowedApps: reconciled.allowedApps,
    });
  } catch (err) {
    console.error('[SUPERADMIN-DEVICES] Erreur application par rôle:', err);
    return res.status(500).json({ message: "Erreur lors de l'application de la politique au rôle." });
  }
});

router.post('/users/:id/unbind', async (req: Request, res: Response) => {
  try {
    await ensureDeviceSecurityTables();
    const targetUserId = Number(req.params.id);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ message: 'Identifiant utilisateur invalide.' });
    }

    const actor = req.user as any;
    if (Number(actor?.id) === targetUserId) {
      return res.status(403).json({
        code: 'SUPERADMIN_SELF_UNBIND_FORBIDDEN',
        message: "Un Super-Administrateur ne peut pas s'auto-réinitialiser (délier son propre appareil).",
      });
    }

    const existingRes = await pg.query(
      `SELECT id, username, bound_device_uuid FROM users WHERE id = $1 LIMIT 1`,
      [targetUserId]
    );
    if (existingRes.rows.length === 0) {
      return res.status(404).json({ message: 'Utilisateur introuvable.' });
    }
    const existing = existingRes.rows[0];
    const previousUuid = existing.bound_device_uuid ?? null;

    await pg.query(
      `UPDATE users
       SET bound_device_uuid = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [targetUserId]
    );
    await bumpUserTokenVersion(targetUserId);

    await revokeUserActiveSession(targetUserId).catch(() => {});
    disconnectReplacedUserSockets(
      (req.app as any)?.io,
      (req.app as any)?.userSockets,
      targetUserId,
      null,
      {
        code: 'DEVICE_UNBOUND',
        reason: 'admin_device_unbound',
        message:
          'Votre terminal lié a été réinitialisé par le Super-Administrateur. Veuillez vous reconnecter depuis votre appareil autorisé.',
      }
    );

    await recordDeviceSecurityAudit({
      userId: targetUserId,
      username: String(existing.username || ''),
      action: 'ADMIN_DEVICE_UNBOUND',
      severity: 'warning',
      deviceUuid: previousUuid,
      ipAddress: extractClientIp(req),
      details: {
        actor_id: Number(actor?.id || 0),
        actor_username: String(actor?.username || 'superadmin'),
        previous_bound_uuid: previousUuid,
      },
    });

    return res.json({ ok: true });
  } catch (err) {
    console.error('[SUPERADMIN-DEVICES] Erreur unbind:', err);
    return res.status(500).json({ message: "Erreur lors de la réinitialisation de l'appareil lié." });
  }
});

router.get('/builds', async (_req: Request, res: Response) => {
  try {
    await ensureDeviceSecurityTables();
    const [buildsRes, observedUsersRes, blockedAttemptsRes] = await Promise.all([
      pg.query(`SELECT * FROM allowed_client_builds ORDER BY is_active DESC, created_at DESC`),
      pg.query(`
        SELECT
          username,
          UPPER(COALESCE(last_device_info->>'client_type', '')) AS client_type,
          LOWER(COALESCE(last_device_info->>'app_channel', '')) AS app_channel,
          LOWER(COALESCE(last_device_info->>'app_signature_hash', '')) AS signature_hash,
          last_device_info->>'device_name' AS device_name,
          last_device_info->>'seen_at' AS seen_at
        FROM users
        WHERE last_device_info IS NOT NULL
          AND COALESCE(last_device_info->>'app_signature_hash', '') ~ '^[a-fA-F0-9]{64}$'
          AND UPPER(COALESCE(last_device_info->>'client_type', '')) IN ('APK', 'DESKTOP')
      `),
      pg.query(`
        SELECT
          username,
          UPPER(COALESCE(client_type, '')) AS client_type,
          LOWER(COALESCE(details->>'app_channel', '')) AS app_channel,
          LOWER(COALESCE(details->>'signature_hash', '')) AS signature_hash,
          details->>'device_name' AS device_name,
          created_at
        FROM device_security_audit_logs
        WHERE action = 'BUILD_SIGNATURE_INVALID_BLOCKED'
          AND created_at >= NOW() - INTERVAL '30 days'
          AND COALESCE(details->>'signature_hash', '') ~ '^[a-fA-F0-9]{64}$'
          AND UPPER(COALESCE(client_type, '')) IN ('APK', 'DESKTOP')
        ORDER BY created_at DESC
        LIMIT 100
      `),
    ]);

    const observedStatsBySig = new Map<
      string,
      {
        clientType: 'APK' | 'DESKTOP';
        appChannel: string;
        signatureHash: string;
        usernames: Set<string>;
        lastSeenAt: string | null;
        sampleDeviceName: string | null;
        source: 'active_user' | 'blocked_attempt';
      }
    >();

    for (const r of observedUsersRes.rows || []) {
      const clientType: 'APK' | 'DESKTOP' = r.client_type === 'DESKTOP' ? 'DESKTOP' : 'APK';
      const sig = String(r.signature_hash || '').toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(sig)) continue;
      const key = `${clientType}:${sig}`;
      const seenIso = r.seen_at ? new Date(r.seen_at).toISOString() : null;
      const entry = observedStatsBySig.get(key) || {
        clientType,
        appChannel: String(r.app_channel || '').trim() || (clientType === 'DESKTOP' ? 'chasse-desktop' : 'chasse-apk'),
        signatureHash: sig,
        usernames: new Set<string>(),
        lastSeenAt: seenIso,
        sampleDeviceName: r.device_name ? String(r.device_name) : null,
        source: 'active_user' as const,
      };
      if (r.username) entry.usernames.add(String(r.username));
      if (seenIso && (!entry.lastSeenAt || seenIso > entry.lastSeenAt)) {
        entry.lastSeenAt = seenIso;
        if (r.device_name) entry.sampleDeviceName = String(r.device_name);
      }
      observedStatsBySig.set(key, entry);
    }

    for (const r of blockedAttemptsRes.rows || []) {
      const clientType: 'APK' | 'DESKTOP' = r.client_type === 'DESKTOP' ? 'DESKTOP' : 'APK';
      const sig = String(r.signature_hash || '').toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(sig)) continue;
      const key = `${clientType}:${sig}`;
      if (observedStatsBySig.has(key)) continue;
      const seenIso = r.created_at ? new Date(r.created_at).toISOString() : null;
      const entry = {
        clientType,
        appChannel: String(r.app_channel || '').trim() || (clientType === 'DESKTOP' ? 'chasse-desktop' : 'chasse-apk'),
        signatureHash: sig,
        usernames: new Set<string>(r.username ? [String(r.username)] : []),
        lastSeenAt: seenIso,
        sampleDeviceName: r.device_name ? String(r.device_name) : null,
        source: 'blocked_attempt' as const,
      };
      observedStatsBySig.set(key, entry);
    }

    const registeredKeys = new Set<string>();
    const builds: AllowedClientBuildRecord[] = (buildsRes.rows || []).map((row: any) => {
      const formatted = formatBuildRow(row);
      const key = `${formatted.clientType}:${formatted.signatureHash.toLowerCase()}`;
      registeredKeys.add(key);
      const obs = observedStatsBySig.get(key);
      return {
        ...formatted,
        observedUsersCount: obs ? obs.usernames.size : 0,
        lastSeenAt: obs ? obs.lastSeenAt : null,
      };
    });

    const observedBuilds: ObservedClientBuildRecord[] = Array.from(observedStatsBySig.entries())
      .filter(([key]) => !registeredKeys.has(key))
      .map(([, v]) => ({
        clientType: v.clientType,
        appChannel: v.appChannel,
        signatureHash: v.signatureHash,
        usersCount: v.usernames.size,
        lastSeenAt: v.lastSeenAt,
        sampleDeviceName: v.sampleDeviceName,
        sampleUsernames: Array.from(v.usernames).slice(0, 4),
        source: v.source,
      }))
      .sort((a, b) => {
        if (b.usersCount !== a.usersCount) return b.usersCount - a.usersCount;
        return String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || ''));
      });

    return res.json({ builds, observedBuilds });
  } catch (err) {
    console.error('[SUPERADMIN-DEVICES] Erreur liste builds:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des builds autorisés.' });
  }
});

router.post('/builds', async (req: Request, res: Response) => {
  try {
    const actor = req.user as any;
    const body = req.body || {};
    const result = await registerOrUpdateClientBuild({
      clientTypeRaw: body.clientType ?? body.client_type,
      appChannelRaw: body.appChannel ?? body.app_channel,
      versionLabelRaw: body.versionLabel ?? body.version_label,
      signatureHashRaw: body.signatureHash ?? body.signature_hash,
      isActiveRaw: body.isActive ?? body.is_active,
      deprecatedAtRaw: body.deprecatedAt ?? body.deprecated_at,
      notesRaw: body.notes,
      actorUserId: Number(actor?.id || 0) || null,
      actorLabel: String(actor?.username || 'superadmin'),
      ipAddress: extractClientIp(req),
      source: 'superadmin_ui',
    });

    if ('status' in result) {
      return res.status(result.status).json({ message: result.message });
    }
    return res.status(201).json({ ok: true, build: result.build });
  } catch (err) {
    console.error('[SUPERADMIN-DEVICES] Erreur création build:', err);
    return res.status(500).json({ message: "Erreur lors de l'ajout du build autorisé." });
  }
});

router.patch('/builds/:id', async (req: Request, res: Response) => {
  try {
    await ensureDeviceSecurityTables();
    const buildId = Number(req.params.id);
    if (!Number.isInteger(buildId) || buildId <= 0) {
      return res.status(400).json({ message: 'Identifiant de build invalide.' });
    }
    const existingRes = await pg.query(
      `SELECT * FROM allowed_client_builds WHERE id = $1 LIMIT 1`,
      [buildId]
    );
    if (existingRes.rows.length === 0) {
      return res.status(404).json({ message: 'Build introuvable.' });
    }
    const existing = existingRes.rows[0];
    const body = req.body || {};

    const nextActive =
      typeof body.isActive === 'boolean' ? body.isActive : Boolean(existing.is_active);
    let nextDeprecatedAt: Date | null = existing.deprecated_at ? new Date(existing.deprecated_at) : null;
    if (body.deprecatedAt === null || body.deprecatedAt === '') {
      nextDeprecatedAt = null;
    } else if (body.deprecatedAt === 'now') {
      nextDeprecatedAt = new Date();
    } else if (typeof body.deprecatedAt === 'string') {
      const parsed = new Date(body.deprecatedAt);
      if (!Number.isNaN(parsed.getTime())) nextDeprecatedAt = parsed;
    }
    const nextNotes =
      typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) || null : existing.notes;

    const updatedRes = await pg.query(
      `UPDATE allowed_client_builds
       SET is_active = $1,
           deprecated_at = $2,
           notes = $3,
           updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [nextActive, nextDeprecatedAt, nextNotes, buildId]
    );

    const build = formatBuildRow(updatedRes.rows[0]);
    const actor = req.user as any;
    await recordDeviceSecurityAudit({
      userId: Number(actor?.id || 0) || null,
      username: String(actor?.username || 'superadmin'),
      action: 'ADMIN_BUILD_UPDATED',
      severity: 'info',
      clientType: build.clientType,
      ipAddress: extractClientIp(req),
      details: {
        build_id: build.id,
        version_label: build.versionLabel,
        is_active: build.isActive,
        deprecated_at: build.deprecatedAt,
      },
    });

    return res.json({ ok: true, build });
  } catch (err) {
    console.error('[SUPERADMIN-DEVICES] Erreur mise à jour build:', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour du build.' });
  }
});

router.delete('/builds/:id', async (req: Request, res: Response) => {
  try {
    await ensureDeviceSecurityTables();
    const buildId = Number(req.params.id);
    if (!Number.isInteger(buildId) || buildId <= 0) {
      return res.status(400).json({ message: 'Identifiant de build invalide.' });
    }
    const deletedRes = await pg.query(
      `DELETE FROM allowed_client_builds WHERE id = $1 RETURNING *`,
      [buildId]
    );
    if (deletedRes.rows.length === 0) {
      return res.status(404).json({ message: 'Build introuvable.' });
    }
    const deleted = formatBuildRow(deletedRes.rows[0]);
    const actor = req.user as any;
    await recordDeviceSecurityAudit({
      userId: Number(actor?.id || 0) || null,
      username: String(actor?.username || 'superadmin'),
      action: 'ADMIN_BUILD_DELETED',
      severity: 'warning',
      clientType: deleted.clientType,
      ipAddress: extractClientIp(req),
      details: {
        build_id: deleted.id,
        version_label: deleted.versionLabel,
        signature_hash_prefix: deleted.signatureHash.slice(0, 12),
      },
    });
    return res.json({ ok: true });
  } catch (err) {
    console.error('[SUPERADMIN-DEVICES] Erreur suppression build:', err);
    return res.status(500).json({ message: 'Erreur lors de la suppression du build.' });
  }
});

router.get('/audit', async (req: Request, res: Response) => {
  try {
    await ensureDeviceSecurityTables();
    const limit = Math.min(250, Math.max(10, Number(req.query.limit || 100)));
    const actionFilter = typeof req.query.action === 'string' ? req.query.action.trim() : '';
    const params: any[] = [];
    let whereSql = '';
    if (actionFilter && actionFilter !== 'all') {
      params.push(actionFilter);
      whereSql = `WHERE action = $${params.length}`;
    }
    params.push(limit);

    const result = await pg.query(
      `SELECT * FROM device_security_audit_logs
       ${whereSql}
       ORDER BY created_at DESC
       LIMIT $${params.length}`,
      params
    );

    return res.json({ logs: result.rows.map(formatAuditRow) });
  } catch (err) {
    console.error('[SUPERADMIN-DEVICES] Erreur lecture audit:', err);
    return res.status(500).json({ message: 'Erreur lors du chargement du journal sécurité terminaux.' });
  }
});

router.post('/audit/prune', async (req: Request, res: Response) => {
  try {
    const days = Number(req.body?.retentionDays || 90);
    const deleted = await pruneOldDeviceAuditLogs(days);
    return res.json({ ok: true, deleted });
  } catch (err) {
    console.error('[SUPERADMIN-DEVICES] Erreur purge audit:', err);
    return res.status(500).json({ message: 'Erreur lors de la purge des journaux anciens.' });
  }
});

export default router;
