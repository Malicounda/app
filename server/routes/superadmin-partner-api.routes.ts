import { Router, Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import {
  decryptPartnerSecretFromVault,
  encryptPartnerSecretForVault,
  ensurePartnerApiTables,
  generatePartnerApiKey,
  getDynamicPartnerCatalog,
  getPartnerSecurityPolicy,
  inspectGovernableDbSchema,
  normalizePermissionsInput,
  parseJsonValue,
  saveDomainCatalogSelection,
  savePartnerSecurityPolicy,
  slugifyAppName,
} from '../lib/partnerApiControl.js';
import {
  approvePartnerPaymentAndExtendKey,
  ensurePartnerBillingTables,
  isValidPaymentProvider,
  listPartnerPlans,
  listPaymentMethods,
  mapPaymentMethodRow,
  mapPlanRow,
  normalizePaymentUrl,
  validateBase64Image,
  type PartnerBillingMode,
  type PartnerSubscriptionStatus,
  type PaymentProviderCode,
} from '../lib/partnerBilling.js';
import {
  ensurePartnerAccessControlTables,
  findPartnerContactByIdentifier,
  listKeyDevicesAndSessions,
  normalizeAllowedPhonesList,
  normalizePartnerPhone,
  parseKeyAllowedContacts,
  parseKeyAllowedPhones,
  syncAllowedContactsAndPhones,
  updatePartnerDeviceStatus,
} from '../lib/partnerAccessControl.js';
import {
  findPartnerCountryByCode,
  formatPartnerModuleLabelFr,
  inferPartnerCountryFromPhone,
  type PartnerContactRecord,
} from '../../shared/partnerContacts.js';
import {
  getPartnerTelegramPublicStatus,
  registerPartnerTelegramWebhook,
  savePartnerTelegramConfig,
  sendPartnerTelegramTestMessage,
} from '../lib/partnerTelegram.js';
import { enqueueSecurityEvent } from '../lib/securityMonitor.js';
import { extractClientIp } from '../lib/clientIp.js';

const router = Router();

function extractRows(res: unknown): Record<string, any>[] {
  if (Array.isArray(res)) return res as Record<string, any>[];
  if (res && typeof res === 'object' && Array.isArray((res as any).rows)) {
    return (res as any).rows as Record<string, any>[];
  }
  return [];
}

function mapAppRow(r: any) {
  return {
    id: Number(r.id),
    name: String(r.name),
    slug: String(r.slug),
    clientType: String(r.client_type || 'partner'),
    organization: r.organization ? String(r.organization) : '',
    description: r.description ? String(r.description) : '',
    status: String(r.status || 'active'),
    requireUserContext: Boolean(r.require_user_context),
    rateLimitPerMin: Number(r.rate_limit_per_min || 120),
    allowedDomains: parseJsonValue<string[]>(r.allowed_domains, []),
    permissions: parseJsonValue<Record<string, any>>(r.permissions, {}),
    superadminRestrictions: parseJsonValue<{ blockedFields: string[]; readOnly: boolean }>(
      r.superadmin_restrictions,
      { blockedFields: ['idNumber', 'phone', 'email', 'address', 'password'], readOnly: true }
    ),
    activeKeysCount: Number(r.active_keys_count || 0),
    totalRequests: Number(r.total_requests || 0),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// 1. Vue d'ensemble des API partenaires
router.get('/overview', async (req: Request, res: Response) => {
  try {
    await ensurePartnerBillingTables();
    const policy = await getPartnerSecurityPolicy();

    const [appsAgg, keysAgg, logsAgg, recentBlocked, billingAgg] = await Promise.all([
      db.execute(sql`
        SELECT
          COUNT(*)::int AS total_apps,
          COUNT(*) FILTER (WHERE status = 'active')::int AS active_apps
        FROM api_partner_apps
      `),
      db.execute(sql`
        SELECT
          COUNT(*)::int AS total_keys,
          COUNT(*) FILTER (WHERE status = 'active' AND (expires_at IS NULL OR expires_at > NOW()))::int AS active_keys,
          COUNT(*) FILTER (WHERE status = 'revoked')::int AS revoked_keys,
          COUNT(*) FILTER (WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at <= NOW())::int AS expired_keys,
          COUNT(*) FILTER (WHERE billing_mode = 'paid' AND status = 'active')::int AS paid_keys,
          COUNT(*) FILTER (WHERE billing_mode <> 'paid' AND status = 'active')::int AS exempt_keys
        FROM api_partner_keys
      `),
      db.execute(sql`
        SELECT
          COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours')::int AS calls_24h,
          COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours' AND allowed = TRUE)::int AS allowed_24h,
          COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours' AND allowed = FALSE)::int AS denied_24h,
          COUNT(*)::int AS total_calls
        FROM api_partner_access_logs
      `),
      db.execute(sql`
        SELECT module_key, COUNT(*)::int AS hits
        FROM api_partner_access_logs
        WHERE created_at >= NOW() - INTERVAL '7 days'
        GROUP BY module_key
        ORDER BY hits DESC
        LIMIT 6
      `),
      db.execute(sql`
        SELECT
          COUNT(*) FILTER (WHERE status = 'pending_review')::int AS pending_payments,
          COUNT(*) FILTER (WHERE status = 'approved')::int AS approved_payments,
          COALESCE(SUM(paid_amount_xof) FILTER (WHERE status = 'approved'), 0)::bigint AS total_revenue_xof
        FROM api_partner_payments
      `),
    ]);

    const a = extractRows(appsAgg)[0] || {};
    const k = extractRows(keysAgg)[0] || {};
    const l = extractRows(logsAgg)[0] || {};
    const b = extractRows(billingAgg)[0] || {};

    const dynamicCatalog = await getDynamicPartnerCatalog();

    res.json({
      stats: {
        totalApps: Number(a.total_apps || 0),
        activeApps: Number(a.active_apps || 0),
        totalKeys: Number(k.total_keys || 0),
        activeKeys: Number(k.active_keys || 0),
        revokedKeys: Number(k.revoked_keys || 0),
        expiredKeys: Number(k.expired_keys || 0),
        paidKeys: Number(k.paid_keys || 0),
        exemptKeys: Number(k.exempt_keys || 0),
        pendingPaymentsCount: Number(b.pending_payments || 0),
        approvedPaymentsCount: Number(b.approved_payments || 0),
        totalRevenueXof: Number(b.total_revenue_xof || 0),
        calls24h: Number(l.calls_24h || 0),
        allowed24h: Number(l.allowed_24h || 0),
        denied24h: Number(l.denied_24h || 0),
        totalCalls: Number(l.total_calls || 0),
        catalogDomainsCount: dynamicCatalog.domains.length,
        catalogModulesCount: dynamicCatalog.modules.length,
      },
      topModules: extractRows(recentBlocked).map((r) => ({
        moduleKey: r.module_key || 'catalog',
        hits: Number(r.hits || 0),
      })),
      policy,
    });
  } catch (error) {
    console.error('[Partner API Center] overview error:', error);
    res.status(500).json({ message: 'Erreur lors du chargement de la vue partenaire' });
  }
});

// 2. Catalogue des données dynamique (Domaines -> Modules/Tables -> Champs)
router.get('/catalog', async (_req: Request, res: Response) => {
  try {
    const catalog = await getDynamicPartnerCatalog();
    res.json({
      domains: catalog.domains,
      modules: catalog.modules,
      config: catalog.config,
    });
  } catch (error) {
    console.error('[Partner API Center] catalog error:', error);
    res.status(500).json({ message: 'Erreur lors du chargement du catalogue de données' });
  }
});

// 2b. Introspection sécurisée des tables & colonnes PostgreSQL gouvernables
router.get('/catalog/db-schema', async (_req: Request, res: Response) => {
  try {
    const [catalog, tables] = await Promise.all([
      getDynamicPartnerCatalog(),
      inspectGovernableDbSchema(),
    ]);
    res.json({
      domains: catalog.domains,
      modules: catalog.modules,
      config: catalog.config,
      tables,
    });
  } catch (error) {
    console.error('[Partner API Center] catalog db-schema error:', error);
    res.status(500).json({ message: 'Erreur lors de la lecture du schéma de la base de données' });
  }
});

// 2c. Sauvegarde de la gouvernance Catalogue (tables, colonnes, sensibilité) pour un domaine
router.put('/catalog/domains/:domainCode', async (req: Request, res: Response) => {
  try {
    const domainCode = String(req.params.domainCode || '').trim();
    if (!domainCode) {
      return res.status(400).json({ message: 'Code domaine requis' });
    }
    const tablesInput = Array.isArray(req.body?.tables) ? req.body.tables : [];
    const updatedCatalog = await saveDomainCatalogSelection(domainCode, tablesInput);
    res.json({
      ok: true,
      domains: updatedCatalog.domains,
      modules: updatedCatalog.modules,
      config: updatedCatalog.config,
    });
  } catch (error) {
    console.error('[Partner API Center] save catalog domain error:', error);
    res.status(500).json({ message: 'Erreur lors de la sauvegarde du catalogue du domaine' });
  }
});

// 3. Liste des applications clientes
router.get('/apps', async (_req: Request, res: Response) => {
  try {
    await ensurePartnerApiTables();
    const rows = await db.execute(sql`
      SELECT
        a.*,
        (
          SELECT COUNT(*)::int
          FROM api_partner_keys k
          WHERE k.app_id = a.id AND k.status = 'active' AND (k.expires_at IS NULL OR k.expires_at > NOW())
        ) AS active_keys_count,
        (
          SELECT COUNT(*)::int
          FROM api_partner_access_logs l
          WHERE l.app_id = a.id
        ) AS total_requests
      FROM api_partner_apps a
      ORDER BY a.created_at DESC, a.id DESC
    `);
    res.json({ apps: extractRows(rows).map(mapAppRow) });
  } catch (error) {
    console.error('[Partner API Center] list apps error:', error);
    res.status(500).json({ message: 'Erreur lors du chargement des applications clientes' });
  }
});

// 4. Créer une application cliente avec ses permissions 3 niveaux
router.post('/apps', async (req: Request, res: Response) => {
  try {
    await ensurePartnerApiTables();
    const userId = Number((req as any).user?.id || 0) || null;
    const {
      name,
      clientType = 'partner',
      organization = '',
      description = '',
      requireUserContext = false,
      rateLimitPerMin = 120,
      allowedDomains = [],
      permissions = {},
      superadminRestrictions = { blockedFields: ['idNumber', 'phone', 'email', 'address', 'password'], readOnly: true },
    } = req.body || {};

    const cleanName = String(name || '').trim();
    if (!cleanName) {
      return res.status(400).json({ message: "Le nom de l'application est requis" });
    }

    const validClientTypes = new Set(['web', 'android', 'ios', 'partner']);
    const cleanType = validClientTypes.has(String(clientType)) ? String(clientType) : 'partner';
    const dynamicCatalog = await getDynamicPartnerCatalog();
    const validDomainCodes = new Set(dynamicCatalog.domains.map((d) => d.code));
    const cleanDomains: string[] = Array.isArray(allowedDomains)
      ? Array.from(new Set<string>(allowedDomains.map((d: any) => String(d).trim().toUpperCase()).filter((d: string) => validDomainCodes.has(d))))
      : [];

    const cleanPerms = normalizePermissionsInput(permissions, dynamicCatalog.modules);
    const cleanRestrictions = {
      blockedFields: Array.isArray(superadminRestrictions?.blockedFields)
        ? Array.from(new Set<string>(superadminRestrictions.blockedFields.map((f: any) => String(f).trim()).filter(Boolean)))
        : ['idNumber', 'phone', 'email', 'address', 'password'],
      readOnly: superadminRestrictions?.readOnly !== false,
    };

    const baseSlug = slugifyAppName(cleanName);
    const existingSlug = extractRows(await db.execute(sql`SELECT id FROM api_partner_apps WHERE slug = ${baseSlug} LIMIT 1`));
    const finalSlug = existingSlug.length > 0 ? `${baseSlug}-${Date.now().toString().slice(-4)}` : baseSlug;

    const rate = Math.max(10, Math.min(5000, Number(rateLimitPerMin) || 120));

    const inserted = await db.execute(sql`
      INSERT INTO api_partner_apps (
        name, slug, client_type, organization, description, status,
        require_user_context, rate_limit_per_min, allowed_domains, permissions,
        superadmin_restrictions, created_by, created_at, updated_at
      ) VALUES (
        ${cleanName},
        ${finalSlug},
        ${cleanType},
        ${String(organization || '').trim()},
        ${String(description || '').trim()},
        'active',
        ${Boolean(requireUserContext)},
        ${rate},
        ${JSON.stringify(cleanDomains)}::jsonb,
        ${JSON.stringify(cleanPerms)}::jsonb,
        ${JSON.stringify(cleanRestrictions)}::jsonb,
        ${userId},
        NOW(),
        NOW()
      )
      RETURNING *
    `);

    const row = extractRows(inserted)[0];
    res.status(201).json({ app: mapAppRow(row) });
  } catch (error) {
    console.error('[Partner API Center] create app error:', error);
    res.status(500).json({ message: "Erreur lors de la création de l'application cliente" });
  }
});

// 5. Mettre à jour une application & ses autorisations 3 niveaux
router.put('/apps/:id', async (req: Request, res: Response) => {
  try {
    await ensurePartnerApiTables();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID application invalide' });
    }

    const existingRows = extractRows(await db.execute(sql`SELECT * FROM api_partner_apps WHERE id = ${id} LIMIT 1`));
    if (existingRows.length === 0) {
      return res.status(404).json({ message: 'Application introuvable' });
    }
    const cur = existingRows[0];
    const body = req.body || {};

    const cleanName = body.name !== undefined ? String(body.name).trim() : String(cur.name);
    if (!cleanName) {
      return res.status(400).json({ message: "Le nom de l'application est requis" });
    }

    const validClientTypes = new Set(['web', 'android', 'ios', 'partner']);
    const cleanType = body.clientType && validClientTypes.has(String(body.clientType))
      ? String(body.clientType)
      : String(cur.client_type || 'partner');

    const dynamicCatalog = await getDynamicPartnerCatalog();
    const validDomainCodes = new Set(dynamicCatalog.domains.map((d) => d.code));
    const cleanDomains: string[] = Array.isArray(body.allowedDomains)
      ? Array.from(new Set<string>(body.allowedDomains.map((d: any) => String(d).trim().toUpperCase()).filter((d: string) => validDomainCodes.has(d))))
      : parseJsonValue<string[]>(cur.allowed_domains, []);

    const cleanPerms = body.permissions !== undefined
      ? normalizePermissionsInput(body.permissions, dynamicCatalog.modules)
      : parseJsonValue<Record<string, any>>(cur.permissions, {});

    const curRestrictions = parseJsonValue<any>(cur.superadmin_restrictions, {});
    const cleanRestrictions = body.superadminRestrictions !== undefined
      ? {
          blockedFields: Array.isArray(body.superadminRestrictions?.blockedFields)
            ? Array.from(new Set<string>(body.superadminRestrictions.blockedFields.map((f: any) => String(f).trim()).filter(Boolean)))
            : [],
          readOnly: body.superadminRestrictions?.readOnly !== false,
        }
      : curRestrictions;

    const cleanStatus = body.status === 'suspended' ? 'suspended' : (body.status === 'active' ? 'active' : String(cur.status || 'active'));
    const rate = body.rateLimitPerMin !== undefined
      ? Math.max(10, Math.min(5000, Number(body.rateLimitPerMin) || 120))
      : Number(cur.rate_limit_per_min || 120);

    const updated = await db.execute(sql`
      UPDATE api_partner_apps
      SET
        name = ${cleanName},
        client_type = ${cleanType},
        organization = ${body.organization !== undefined ? String(body.organization || '').trim() : String(cur.organization || '')},
        description = ${body.description !== undefined ? String(body.description || '').trim() : String(cur.description || '')},
        status = ${cleanStatus},
        require_user_context = ${body.requireUserContext !== undefined ? Boolean(body.requireUserContext) : Boolean(cur.require_user_context)},
        rate_limit_per_min = ${rate},
        allowed_domains = ${JSON.stringify(cleanDomains)}::jsonb,
        permissions = ${JSON.stringify(cleanPerms)}::jsonb,
        superadmin_restrictions = ${JSON.stringify(cleanRestrictions)}::jsonb,
        updated_at = NOW()
      WHERE id = ${id}
      RETURNING *
    `);

    res.json({ app: mapAppRow(extractRows(updated)[0]) });
  } catch (error) {
    console.error('[Partner API Center] update app error:', error);
    res.status(500).json({ message: "Erreur lors de la mise à jour de l'application" });
  }
});

// 6. Supprimer une application cliente
router.delete('/apps/:id', async (req: Request, res: Response) => {
  try {
    await ensurePartnerApiTables();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID application invalide' });
    }
    const deleted = extractRows(await db.execute(sql`DELETE FROM api_partner_apps WHERE id = ${id} RETURNING id`));
    if (deleted.length === 0) {
      return res.status(404).json({ message: 'Application introuvable' });
    }
    res.json({ ok: true, id });
  } catch (error) {
    console.error('[Partner API Center] delete app error:', error);
    res.status(500).json({ message: "Erreur lors de la suppression de l'application" });
  }
});

// 7. Liste des clés API (sans jamais renvoyer le hash ou secret complet)
router.get('/keys', async (req: Request, res: Response) => {
  try {
    await Promise.all([ensurePartnerBillingTables(), ensurePartnerAccessControlTables()]);
    const appIdFilter = Number(req.query.appId || 0);

    const rows = Number.isInteger(appIdFilter) && appIdFilter > 0
      ? await db.execute(sql`
          SELECT
            k.*,
            a.name AS app_name,
            a.client_type AS app_client_type,
            a.status AS app_status,
            COALESCE(pp.pending_count, 0)::int AS pending_payments_count,
            COALESCE(ss.sessions_count, 0)::int AS active_sessions_count,
            COALESCE(dd.pending_devices_count, 0)::int AS pending_devices_count
          FROM api_partner_keys k
          INNER JOIN api_partner_apps a ON a.id = k.app_id
          LEFT JOIN (
            SELECT key_id, COUNT(*)::int AS pending_count
            FROM api_partner_payments
            WHERE status = 'pending_review'
            GROUP BY key_id
          ) pp ON pp.key_id = k.id
          LEFT JOIN (
            SELECT key_id, COUNT(*)::int AS sessions_count
            FROM api_partner_sessions
            GROUP BY key_id
          ) ss ON ss.key_id = k.id
          LEFT JOIN (
            SELECT key_id, COUNT(*)::int AS pending_devices_count
            FROM api_partner_devices
            WHERE status = 'pending'
            GROUP BY key_id
          ) dd ON dd.key_id = k.id
          WHERE k.app_id = ${appIdFilter}
          ORDER BY k.created_at DESC, k.id DESC
        `)
      : await db.execute(sql`
          SELECT
            k.*,
            a.name AS app_name,
            a.client_type AS app_client_type,
            a.status AS app_status,
            COALESCE(pp.pending_count, 0)::int AS pending_payments_count,
            COALESCE(ss.sessions_count, 0)::int AS active_sessions_count,
            COALESCE(dd.pending_devices_count, 0)::int AS pending_devices_count
          FROM api_partner_keys k
          INNER JOIN api_partner_apps a ON a.id = k.app_id
          LEFT JOIN (
            SELECT key_id, COUNT(*)::int AS pending_count
            FROM api_partner_payments
            WHERE status = 'pending_review'
            GROUP BY key_id
          ) pp ON pp.key_id = k.id
          LEFT JOIN (
            SELECT key_id, COUNT(*)::int AS sessions_count
            FROM api_partner_sessions
            GROUP BY key_id
          ) ss ON ss.key_id = k.id
          LEFT JOIN (
            SELECT key_id, COUNT(*)::int AS pending_devices_count
            FROM api_partner_devices
            WHERE status = 'pending'
            GROUP BY key_id
          ) dd ON dd.key_id = k.id
          ORDER BY k.created_at DESC, k.id DESC
        `);

    res.json({
      keys: extractRows(rows).map((r) => ({
        id: Number(r.id),
        appId: Number(r.app_id),
        appName: String(r.app_name || ''),
        appClientType: String(r.app_client_type || 'partner'),
        appStatus: String(r.app_status || 'active'),
        label: String(r.label || ''),
        keyPrefix: String(r.key_prefix || ''),
        status: String(r.status || 'active'),
        billingMode: String(r.billing_mode || 'exempt') === 'paid' ? 'paid' : 'exempt',
        subscriptionStatus: String(r.subscription_status || 'active'),
        currentPlanCode: r.current_plan_code ? String(r.current_plan_code) : null,
        lastPaidAt: r.last_paid_at || null,
        pendingPaymentsCount: Number(r.pending_payments_count || 0),
        hasPendingPayment: Number(r.pending_payments_count || 0) > 0,
        allowedPhones: parseKeyAllowedPhones(r.allowed_phones),
        allowedContacts: parseKeyAllowedContacts(r.allowed_contacts, r.allowed_phones),
        requireDeviceApproval: Boolean(r.require_device_approval),
        activeSessionsCount: Number(r.active_sessions_count || 0),
        pendingDevicesCount: Number(r.pending_devices_count || 0),
        isExpired: Boolean(r.expires_at && new Date(r.expires_at).getTime() <= Date.now()),
        expiresAt: r.expires_at,
        lastUsedAt: r.last_used_at,
        lastUsedIp: r.last_used_ip,
        revokedAt: r.revoked_at,
        revokedReason: r.revoked_reason,
        canReveal: Boolean(r.key_encrypted),
        pinEnabled: Boolean(r.pin_enabled),
        hasSavedPin: Boolean(r.pin_enabled && r.pin_encrypted),
        createdAt: r.created_at,
      })),
    });
  } catch (error) {
    console.error('[Partner API Center] list keys error:', error);
    res.status(500).json({ message: 'Erreur lors du chargement des clés API' });
  }
});

// 8. Générer une nouvelle clé API (le secret complet est retourné UNE seule fois)
router.post('/keys', async (req: Request, res: Response) => {
  try {
    await Promise.all([ensurePartnerBillingTables(), ensurePartnerAccessControlTables()]);
    const userId = Number((req as any).user?.id || 0) || null;
    const {
      appId,
      label,
      expiresInDays,
      billingMode,
      subscriptionStatus,
      currentPlanCode,
      allowedPhones,
      allowedContacts,
      requireDeviceApproval,
    } = req.body || {};

    const parsedAppId = Number(appId);
    if (!Number.isInteger(parsedAppId) || parsedAppId <= 0) {
      return res.status(400).json({ message: 'Application cible requise' });
    }
    const cleanLabel = String(label || '').trim() || 'Clé API Partenaire';

    const appRows = extractRows(await db.execute(sql`SELECT id, name FROM api_partner_apps WHERE id = ${parsedAppId} LIMIT 1`));
    if (appRows.length === 0) {
      return res.status(404).json({ message: 'Application introuvable' });
    }

    const cleanBillingMode: PartnerBillingMode = String(billingMode || 'exempt') === 'paid' ? 'paid' : 'exempt';
    const validSubStatuses = new Set<PartnerSubscriptionStatus>(['active', 'pending_payment', 'expired', 'suspended']);
    const cleanSubscriptionStatus: PartnerSubscriptionStatus =
      cleanBillingMode === 'exempt'
        ? 'active'
        : (validSubStatuses.has(String(subscriptionStatus) as PartnerSubscriptionStatus)
            ? (String(subscriptionStatus) as PartnerSubscriptionStatus)
            : 'pending_payment');
    const cleanPlanCode = currentPlanCode ? String(currentPlanCode).trim() || null : null;
    const syncedAccess = syncAllowedContactsAndPhones({ allowedContacts, allowedPhones });
    const cleanAllowedPhones = syncedAccess.allowedPhones;
    const cleanAllowedContacts = syncedAccess.allowedContacts;
    const cleanRequireDeviceApproval = Boolean(requireDeviceApproval);

    const policy = await getPartnerSecurityPolicy();
    const ttlDaysRaw = expiresInDays === null || expiresInDays === '' ? null : Number(expiresInDays ?? policy.defaultKeyTtlDays);
    const expiresAt =
      ttlDaysRaw !== null && Number.isFinite(ttlDaysRaw) && ttlDaysRaw > 0
        ? new Date(Date.now() + Math.min(3650, Math.trunc(ttlDaysRaw)) * 86400_000)
        : null;

    const { rawKey, keyPrefix, keyHash } = generatePartnerApiKey();
    const keyEncrypted = encryptPartnerSecretForVault(rawKey);

    const inserted = await db.execute(sql`
      INSERT INTO api_partner_keys (
        app_id, label, key_prefix, key_hash, key_encrypted, status,
        billing_mode, subscription_status, current_plan_code,
        allowed_phones, allowed_contacts, require_device_approval,
        expires_at, created_by, created_at
      ) VALUES (
        ${parsedAppId},
        ${cleanLabel},
        ${keyPrefix},
        ${keyHash},
        ${keyEncrypted},
        'active',
        ${cleanBillingMode},
        ${cleanSubscriptionStatus},
        ${cleanPlanCode},
        ${JSON.stringify(cleanAllowedPhones)}::jsonb,
        ${JSON.stringify(cleanAllowedContacts)}::jsonb,
        ${cleanRequireDeviceApproval},
        ${expiresAt ? expiresAt.toISOString() : null},
        ${userId},
        NOW()
      )
      RETURNING *
    `);

    const r = extractRows(inserted)[0];
    res.status(201).json({
      key: {
        id: Number(r.id),
        appId: Number(r.app_id),
        appName: String(appRows[0].name),
        label: String(r.label),
        keyPrefix: String(r.key_prefix),
        status: String(r.status),
        billingMode: String(r.billing_mode || 'exempt'),
        subscriptionStatus: String(r.subscription_status || 'active'),
        currentPlanCode: r.current_plan_code ? String(r.current_plan_code) : null,
        allowedPhones: cleanAllowedPhones,
        allowedContacts: cleanAllowedContacts,
        requireDeviceApproval: cleanRequireDeviceApproval,
        expiresAt: r.expires_at,
        canReveal: true,
        createdAt: r.created_at,
      },
      plaintextKey: rawKey,
    });
  } catch (error) {
    console.error('[Partner API Center] create key error:', error);
    res.status(500).json({ message: 'Erreur lors de la génération de la clé API' });
  }
});

// 8e. Mettre à jour les numéros autorisés et l'approbation d'appareil d'une clé API
router.patch('/keys/:id/access-control', async (req: Request, res: Response) => {
  try {
    await ensurePartnerAccessControlTables();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID clé invalide' });
    }

    const existingRows = extractRows(await db.execute(sql`
      SELECT id, status, allowed_phones, allowed_contacts, require_device_approval
      FROM api_partner_keys WHERE id = ${id} LIMIT 1
    `));
    if (existingRows.length === 0) {
      return res.status(404).json({ message: 'Clé API introuvable' });
    }
    if (existingRows[0].status === 'revoked') {
      return res.status(400).json({ message: "Impossible de modifier le contrôle d'accès d'une clé révoquée." });
    }

    const body = req.body || {};
    let nextAllowedContacts: PartnerContactRecord[];
    let nextAllowedPhones: string[];
    if (body.allowedContacts !== undefined) {
      const synced = syncAllowedContactsAndPhones({
        allowedContacts: body.allowedContacts,
        allowedPhones: body.allowedPhones,
      });
      nextAllowedContacts = synced.allowedContacts;
      nextAllowedPhones = synced.allowedPhones;
    } else if (body.allowedPhones !== undefined) {
      const synced = syncAllowedContactsAndPhones({ allowedPhones: body.allowedPhones });
      nextAllowedContacts = synced.allowedContacts;
      nextAllowedPhones = synced.allowedPhones;
    } else {
      nextAllowedPhones = parseKeyAllowedPhones(existingRows[0].allowed_phones);
      nextAllowedContacts = parseKeyAllowedContacts(existingRows[0].allowed_contacts, existingRows[0].allowed_phones);
    }
    const nextRequireDeviceApproval =
      body.requireDeviceApproval !== undefined
        ? Boolean(body.requireDeviceApproval)
        : Boolean(existingRows[0].require_device_approval);

    await db.execute(sql`
      UPDATE api_partner_keys
      SET
        allowed_phones = ${JSON.stringify(nextAllowedPhones)}::jsonb,
        allowed_contacts = ${JSON.stringify(nextAllowedContacts)}::jsonb,
        require_device_approval = ${nextRequireDeviceApproval}
      WHERE id = ${id}
    `);

    // Déconnecter immédiatement les sessions de numéros retirés de la liste blanche
    if (nextAllowedPhones.length > 0) {
      const activeSessions = extractRows(await db.execute(sql`
        SELECT phone_normalized FROM api_partner_sessions WHERE key_id = ${id}
      `));
      for (const s of activeSessions) {
        const phone = String(s.phone_normalized || '');
        if (phone && !nextAllowedPhones.includes(phone)) {
          await db.execute(sql`
            DELETE FROM api_partner_sessions WHERE key_id = ${id} AND phone_normalized = ${phone}
          `);
        }
      }
    }

    res.json({
      ok: true,
      keyId: id,
      allowedPhones: nextAllowedPhones,
      allowedContacts: nextAllowedContacts,
      requireDeviceApproval: nextRequireDeviceApproval,
    });
  } catch (error) {
    console.error('[Partner API Center] update key access-control error:', error);
    res.status(500).json({ message: "Erreur lors de la mise à jour du contrôle d'accès" });
  }
});

// 8f. Liste des appareils et sessions actives d'une clé API
router.get('/keys/:id/devices', async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID clé invalide' });
    }
    const data = await listKeyDevicesAndSessions(id);
    res.json(data);
  } catch (error) {
    console.error('[Partner API Center] list devices error:', error);
    res.status(500).json({ message: 'Erreur lors du chargement des appareils' });
  }
});

// 8g. Autoriser ou bloquer un appareil partenaire depuis le SuperAdmin
router.patch('/devices/:deviceId/status', async (req: Request, res: Response) => {
  try {
    const deviceRowId = Number(req.params.deviceId);
    const status = String(req.body?.status || '').trim();
    if (!Number.isInteger(deviceRowId) || deviceRowId <= 0) {
      return res.status(400).json({ message: 'ID appareil invalide' });
    }
    if (status !== 'approved' && status !== 'blocked') {
      return res.status(400).json({ message: "Statut invalide ('approved' ou 'blocked')" });
    }
    const userId = Number((req as any).user?.id || 0) || null;
    const updated = await updatePartnerDeviceStatus({
      deviceRowId,
      status,
      actor: userId ? `superadmin:${userId}` : 'superadmin',
    });
    if (!updated) {
      return res.status(404).json({ message: 'Appareil introuvable' });
    }
    res.json({ ok: true, device: updated });
  } catch (error) {
    console.error('[Partner API Center] update device status error:', error);
    res.status(500).json({ message: "Erreur lors de la mise à jour de l'appareil" });
  }
});

// 8h. Déconnecter de force la session active d'un numéro sur une clé
router.delete('/keys/:id/sessions/:phone', async (req: Request, res: Response) => {
  try {
    await ensurePartnerAccessControlTables();
    const id = Number(req.params.id);
    const phone = normalizePartnerPhone(decodeURIComponent(String(req.params.phone || '')));
    if (!Number.isInteger(id) || id <= 0 || !phone) {
      return res.status(400).json({ message: 'Paramètres invalides' });
    }
    await db.execute(sql`
      DELETE FROM api_partner_sessions WHERE key_id = ${id} AND phone_normalized = ${phone}
    `);
    res.json({ ok: true, keyId: id, phoneNormalized: phone });
  } catch (error) {
    console.error('[Partner API Center] revoke session error:', error);
    res.status(500).json({ message: 'Erreur lors de la déconnexion de la session' });
  }
});

// 8d. Basculer une clé entre Gratuite (exemptée) et Payante (abonnement requis)
router.patch('/keys/:id/billing', async (req: Request, res: Response) => {
  try {
    await ensurePartnerBillingTables();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID clé invalide' });
    }

    const existingRows = extractRows(await db.execute(sql`
      SELECT id, status, billing_mode, subscription_status, current_plan_code, expires_at
      FROM api_partner_keys
      WHERE id = ${id}
      LIMIT 1
    `));
    if (existingRows.length === 0) {
      return res.status(404).json({ message: 'Clé API introuvable' });
    }
    const cur = existingRows[0];
    if (cur.status === 'revoked') {
      return res.status(400).json({ message: "Impossible de modifier la facturation d'une clé révoquée." });
    }

    const body = req.body || {};
    const nextBillingMode: PartnerBillingMode =
      body.billingMode !== undefined
        ? (String(body.billingMode) === 'paid' ? 'paid' : 'exempt')
        : (String(cur.billing_mode || 'exempt') === 'paid' ? 'paid' : 'exempt');

    const validSubStatuses = new Set<PartnerSubscriptionStatus>(['active', 'pending_payment', 'expired', 'suspended']);
    let nextSubStatus: PartnerSubscriptionStatus;
    if (body.subscriptionStatus !== undefined && validSubStatuses.has(String(body.subscriptionStatus) as PartnerSubscriptionStatus)) {
      nextSubStatus = String(body.subscriptionStatus) as PartnerSubscriptionStatus;
    } else if (nextBillingMode === 'exempt') {
      nextSubStatus = 'active';
    } else {
      const hasFutureExpiry = Boolean(cur.expires_at && new Date(cur.expires_at).getTime() > Date.now());
      nextSubStatus = hasFutureExpiry ? 'active' : 'pending_payment';
    }

    const nextPlanCode =
      body.currentPlanCode !== undefined
        ? (body.currentPlanCode ? String(body.currentPlanCode).trim() : null)
        : (cur.current_plan_code ? String(cur.current_plan_code) : null);

    const updated = extractRows(await db.execute(sql`
      UPDATE api_partner_keys
      SET
        billing_mode = ${nextBillingMode},
        subscription_status = ${nextSubStatus},
        current_plan_code = ${nextPlanCode}
      WHERE id = ${id}
      RETURNING id, billing_mode, subscription_status, current_plan_code, expires_at, last_paid_at
    `));

    const u = updated[0];
    res.json({
      ok: true,
      key: {
        id: Number(u.id),
        billingMode: String(u.billing_mode),
        subscriptionStatus: String(u.subscription_status),
        currentPlanCode: u.current_plan_code ? String(u.current_plan_code) : null,
        expiresAt: u.expires_at,
        lastPaidAt: u.last_paid_at,
      },
    });
  } catch (error) {
    console.error('[Partner API Center] update key billing error:', error);
    res.status(500).json({ message: 'Erreur lors de la mise à jour du mode de facturation de la clé' });
  }
});

// 8b. Récupérer la clé déchiffrée depuis le coffre (pour recopier ou re-télécharger en JSON chiffré par PIN)
router.get('/keys/:id/secret', async (req: Request, res: Response) => {
  try {
    await ensurePartnerApiTables();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID clé invalide' });
    }

    const rows = extractRows(await db.execute(sql`
      SELECT k.id, k.label, k.key_prefix, k.key_encrypted, k.pin_encrypted, k.pin_enabled, k.status, a.name AS app_name
      FROM api_partner_keys k
      INNER JOIN api_partner_apps a ON a.id = k.app_id
      WHERE k.id = ${id}
      LIMIT 1
    `));
    if (rows.length === 0) {
      return res.status(404).json({ message: 'Clé API introuvable' });
    }
    const r = rows[0];
    if (r.status === 'revoked') {
      return res.status(400).json({ message: "Une clé révoquée ne peut plus être récupérée." });
    }
    if (!r.key_encrypted) {
      return res.json({
        available: false,
        reason: "Clé créée avant l'activation du coffre chiffré : générez une nouvelle clé pour pouvoir la recopier ou la re-télécharger à tout moment.",
      });
    }

    const plaintextKey = decryptPartnerSecretFromVault(String(r.key_encrypted));
    let savedPin: string | null = null;
    if (r.pin_enabled && r.pin_encrypted) {
      try {
        savedPin = decryptPartnerSecretFromVault(String(r.pin_encrypted));
      } catch {
        savedPin = null;
      }
    }

    // Journaliser tout accès au coffre-fort des clés partenaires dans le journal SOC
    const actor = (req as any).user || (req as any).session?.user;
    enqueueSecurityEvent({
      category: 'access_control',
      eventType: 'PARTNER_KEY_VAULT_SECRET_REVEALED',
      severity: 'info',
      riskScore: 25,
      sourceIp: extractClientIp(req),
      method: req.method,
      path: req.originalUrl || req.path,
      statusCode: 200,
      userId: actor?.id ? Number(actor.id) : null,
      actorUsername: actor?.username ? String(actor.username) : null,
      actorRole: 'superadmin',
      ruleId: 'VAULT-PARTNER-01',
      summary: `Révélation coffre clé API partenaire "${String(r.label || id)}" (${String(r.key_prefix || '')}) par @${actor?.username || 'superadmin'}`,
      evidence: { keyId: id, appName: String(r.app_name || ''), keyPrefix: String(r.key_prefix || '') },
    });

    res.json({
      available: true,
      appName: String(r.app_name || ''),
      label: String(r.label || ''),
      keyPrefix: String(r.key_prefix || ''),
      plaintextKey,
      pinEnabled: Boolean(r.pin_enabled),
      savedPin,
    });
  } catch (error) {
    console.error('[Partner API Center] reveal key secret error:', error);
    res.status(500).json({ message: 'Erreur lors du déchiffrement de la clé depuis le coffre' });
  }
});

// 8c. Enregistrer ou activer/désactiver le code PIN chiffré d'une clé API
router.patch('/keys/:id/pin', async (req: Request, res: Response) => {
  try {
    await ensurePartnerApiTables();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID clé invalide' });
    }

    const existingRows = extractRows(await db.execute(sql`
      SELECT id, status, pin_encrypted, pin_enabled FROM api_partner_keys WHERE id = ${id} LIMIT 1
    `));
    if (existingRows.length === 0) {
      return res.status(404).json({ message: 'Clé API introuvable' });
    }
    if (existingRows[0].status === 'revoked') {
      return res.status(400).json({ message: "Impossible de modifier le code PIN d'une clé révoquée." });
    }

    const enabled = Boolean(req.body?.enabled);
    const rawPin = req.body?.pin !== undefined ? String(req.body.pin).trim() : undefined;

    if (!enabled) {
      await db.execute(sql`
        UPDATE api_partner_keys
        SET pin_enabled = FALSE, pin_encrypted = NULL
        WHERE id = ${id}
      `);
      return res.json({ ok: true, pinEnabled: false, hasSavedPin: false });
    }

    let nextPinEncrypted = existingRows[0].pin_encrypted ? String(existingRows[0].pin_encrypted) : null;
    if (rawPin !== undefined && rawPin.length > 0) {
      if (!/^\d{4,}$/.test(rawPin)) {
        return res.status(400).json({ message: 'Le code PIN doit contenir uniquement des chiffres (minimum 4 chiffres).' });
      }
      nextPinEncrypted = encryptPartnerSecretForVault(rawPin);
    } else if (!nextPinEncrypted) {
      return res.status(400).json({ message: "Saisissez un code PIN numérique d'au moins 4 chiffres avant de l'activer." });
    }

    await db.execute(sql`
      UPDATE api_partner_keys
      SET pin_enabled = TRUE, pin_encrypted = ${nextPinEncrypted}
      WHERE id = ${id}
    `);

    res.json({ ok: true, pinEnabled: true, hasSavedPin: true });
  } catch (error) {
    console.error('[Partner API Center] update key pin error:', error);
    res.status(500).json({ message: "Erreur lors de l'enregistrement du code PIN" });
  }
});

// 9. Révoquer immédiatement une clé API
router.post('/keys/:id/revoke', async (req: Request, res: Response) => {
  try {
    await ensurePartnerApiTables();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID clé invalide' });
    }
    const reason = String(req.body?.reason || '').trim() || 'Révoquée par le SuperAdmin';
    const updated = extractRows(await db.execute(sql`
      UPDATE api_partner_keys
      SET status = 'revoked', revoked_at = NOW(), revoked_reason = ${reason}
      WHERE id = ${id}
      RETURNING id, status, revoked_at, revoked_reason
    `));
    if (updated.length === 0) {
      return res.status(404).json({ message: 'Clé API introuvable' });
    }
    // Fermer immédiatement toutes les sessions actives rattachées à la clé révoquée
    await db.execute(sql`DELETE FROM api_partner_sessions WHERE key_id = ${id}`).catch(() => {});
    res.json({ ok: true, key: updated[0] });
  } catch (error) {
    console.error('[Partner API Center] revoke key error:', error);
    res.status(500).json({ message: 'Erreur lors de la révocation de la clé API' });
  }
});

// 9b. Modifier la date / durée d'expiration d'une clé API non révoquée
router.patch('/keys/:id/expiration', async (req: Request, res: Response) => {
  try {
    await ensurePartnerApiTables();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID clé invalide' });
    }

    const existingRows = extractRows(await db.execute(sql`
      SELECT id, status FROM api_partner_keys WHERE id = ${id} LIMIT 1
    `));
    if (existingRows.length === 0) {
      return res.status(404).json({ message: 'Clé API introuvable' });
    }
    if (existingRows[0].status === 'revoked') {
      return res.status(400).json({ message: "Impossible de modifier la durée d'une clé révoquée." });
    }

    const { expiresAt, expiresInDays } = req.body || {};
    let nextExpiresIso: string | null = null;

    if (expiresAt === null || expiresInDays === null || expiresInDays === 'never' || expiresInDays === '') {
      if (typeof expiresAt === 'string' && expiresAt.trim()) {
        const parsed = new Date(expiresAt);
        if (Number.isNaN(parsed.getTime())) {
          return res.status(400).json({ message: "Date d'expiration invalide" });
        }
        nextExpiresIso = parsed.toISOString();
      } else {
        nextExpiresIso = null;
      }
    } else if (expiresInDays !== undefined) {
      const days = Number(expiresInDays);
      if (!Number.isFinite(days) || days <= 0 || days > 3650) {
        return res.status(400).json({ message: 'La durée en jours doit être comprise entre 1 et 3650.' });
      }
      nextExpiresIso = new Date(Date.now() + Math.trunc(days) * 86400_000).toISOString();
    } else if (typeof expiresAt === 'string' && expiresAt.trim()) {
      const parsed = new Date(expiresAt);
      if (Number.isNaN(parsed.getTime())) {
        return res.status(400).json({ message: "Date d'expiration invalide" });
      }
      nextExpiresIso = parsed.toISOString();
    } else {
      return res.status(400).json({ message: 'Fournissez expiresInDays ou expiresAt.' });
    }

    const updated = extractRows(await db.execute(sql`
      UPDATE api_partner_keys
      SET expires_at = ${nextExpiresIso}
      WHERE id = ${id}
      RETURNING id, status, expires_at
    `));

    res.json({
      ok: true,
      key: {
        id: Number(updated[0].id),
        status: String(updated[0].status),
        expiresAt: updated[0].expires_at,
      },
    });
  } catch (error) {
    console.error('[Partner API Center] update key expiration error:', error);
    res.status(500).json({ message: "Erreur lors de la modification de l'expiration" });
  }
});

// 9c. Supprimer définitivement une clé API déjà révoquée (l'audit est conservé)
router.delete('/keys/:id', async (req: Request, res: Response) => {
  try {
    await ensurePartnerApiTables();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID clé invalide' });
    }

    const existingRows = extractRows(await db.execute(sql`
      SELECT id, status FROM api_partner_keys WHERE id = ${id} LIMIT 1
    `));
    if (existingRows.length === 0) {
      return res.status(404).json({ message: 'Clé API introuvable' });
    }
    if (existingRows[0].status !== 'revoked') {
      return res.status(400).json({
        message: "Seule une clé déjà révoquée peut être supprimée. Révoquez-la d'abord.",
      });
    }

    await db.execute(sql`DELETE FROM api_partner_keys WHERE id = ${id}`);
    res.json({ ok: true, id });
  } catch (error) {
    console.error('[Partner API Center] delete revoked key error:', error);
    res.status(500).json({ message: 'Erreur lors de la suppression de la clé API' });
  }
});

// 10. Journal des accès partenaires
router.get('/logs', async (req: Request, res: Response) => {
  try {
    await ensurePartnerApiTables();
    const limit = Math.max(10, Math.min(200, Number(req.query.limit || 60)));
    const appIdFilter = Number(req.query.appId || 0);
    const allowedFilter = req.query.allowed === 'true' ? true : (req.query.allowed === 'false' ? false : null);

    const conditions = [sql`1 = 1`];
    if (Number.isInteger(appIdFilter) && appIdFilter > 0) {
      conditions.push(sql`app_id = ${appIdFilter}`);
    }
    if (allowedFilter !== null) {
      conditions.push(sql`allowed = ${allowedFilter}`);
    }
    const whereClause = sql.join(conditions, sql` AND `);

    const rows = await db.execute(sql`
      SELECT *
      FROM api_partner_access_logs
      WHERE ${whereClause}
      ORDER BY created_at DESC, id DESC
      LIMIT ${limit}
    `);

    res.json({
      logs: extractRows(rows).map((r) => ({
        id: Number(r.id),
        appId: r.app_id != null ? Number(r.app_id) : null,
        appName: r.app_name ? String(r.app_name) : null,
        keyId: r.key_id != null ? Number(r.key_id) : null,
        keyPrefix: r.key_prefix ? String(r.key_prefix) : null,
        partnerPhone: r.partner_phone ? String(r.partner_phone) : null,
        userId: r.user_id != null ? Number(r.user_id) : null,
        userRole: r.user_role ? String(r.user_role) : null,
        domain: r.domain ? String(r.domain) : null,
        moduleKey: r.module_key ? String(r.module_key) : null,
        operation: r.operation ? String(r.operation) : null,
        method: String(r.method || 'GET'),
        path: String(r.path || ''),
        statusCode: Number(r.status_code || 0),
        allowed: Boolean(r.allowed),
        denialReason: r.denial_reason ? String(r.denial_reason) : null,
        exposedFields: parseJsonValue<string[]>(r.exposed_fields, []),
        blockedFields: parseJsonValue<string[]>(r.blocked_fields, []),
        ipAddress: r.ip_address ? String(r.ip_address) : null,
        durationMs: Number(r.duration_ms || 0),
        createdAt: r.created_at,
      })),
    });
  } catch (error) {
    console.error('[Partner API Center] logs error:', error);
    res.status(500).json({ message: 'Erreur lors du chargement du journal des accès' });
  }
});

// 11. Configuration et sécurité globale SuperAdmin
router.get('/policy', async (_req: Request, res: Response) => {
  try {
    await ensurePartnerApiTables();
    const policy = await getPartnerSecurityPolicy();
    res.json({ policy });
  } catch (error) {
    console.error('[Partner API Center] get policy error:', error);
    res.status(500).json({ message: 'Erreur lors du chargement de la politique de sécurité' });
  }
});

router.put('/policy', async (req: Request, res: Response) => {
  try {
    await ensurePartnerApiTables();
    const policy = await savePartnerSecurityPolicy(req.body || {});
    res.json({ policy });
  } catch (error) {
    console.error('[Partner API Center] put policy error:', error);
    res.status(500).json({ message: 'Erreur lors de la sauvegarde de la politique de sécurité' });
  }
});

// ============================================================================
// 12. ABONNEMENTS & PAIEMENTS PARTENAIRES (WAVE & PI-SPI UEMOA)
// ============================================================================

// 12a. Liste des formules tarifaires (3 mois, Annuel, etc.)
router.get('/billing/plans', async (_req: Request, res: Response) => {
  try {
    const plans = await listPartnerPlans(false);
    res.json({ plans });
  } catch (error) {
    console.error('[Partner API Billing] list plans error:', error);
    res.status(500).json({ message: "Erreur lors du chargement des formules d'abonnement" });
  }
});

// 12b. Créer une nouvelle formule d'abonnement
router.post('/billing/plans', async (req: Request, res: Response) => {
  try {
    await ensurePartnerBillingTables();
    const body = req.body || {};
    const name = String(body.name || '').trim();
    const durationMonths = Math.trunc(Number(body.durationMonths));
    const amountXof = Math.trunc(Number(body.amountXof));
    const description = String(body.description || '').trim();
    const isActive = body.isActive !== false;

    if (!name) {
      return res.status(400).json({ message: 'Le nom de la formule est requis' });
    }
    if (!Number.isFinite(durationMonths) || durationMonths < 1 || durationMonths > 120) {
      return res.status(400).json({ message: 'La durée doit être comprise entre 1 et 120 mois' });
    }
    if (!Number.isFinite(amountXof) || amountXof < 0) {
      return res.status(400).json({ message: 'Le montant FCFA doit être un nombre positif' });
    }

    const rawCode = String(body.code || '').trim() || slugifyAppName(name).replace(/-/g, '_');
    const code = rawCode.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 48);
    if (!code) {
      return res.status(400).json({ message: 'Code de formule invalide' });
    }

    const exists = extractRows(await db.execute(sql`SELECT id FROM api_partner_plans WHERE code = ${code} LIMIT 1`));
    if (exists.length > 0) {
      return res.status(409).json({ message: `Une formule avec le code "${code}" existe déjà` });
    }

    const maxSortRows = extractRows(await db.execute(sql`SELECT COALESCE(MAX(sort_order), 0)::int AS max_sort FROM api_partner_plans`));
    const nextSort = Number(maxSortRows[0]?.max_sort || 0) + 1;

    const inserted = await db.execute(sql`
      INSERT INTO api_partner_plans (code, name, description, duration_months, amount_xof, currency, is_active, sort_order, created_at, updated_at)
      VALUES (${code}, ${name}, ${description}, ${durationMonths}, ${amountXof}, 'XOF', ${isActive}, ${nextSort}, NOW(), NOW())
      RETURNING *
    `);

    res.status(201).json({ plan: mapPlanRow(extractRows(inserted)[0]) });
  } catch (error) {
    console.error('[Partner API Billing] create plan error:', error);
    res.status(500).json({ message: 'Erreur lors de la création de la formule' });
  }
});

// 12c. Modifier le tarif, la durée ou l'état d'une formule existante
router.put('/billing/plans/:code', async (req: Request, res: Response) => {
  try {
    await ensurePartnerBillingTables();
    const code = String(req.params.code || '').trim();
    const existingRows = extractRows(await db.execute(sql`SELECT * FROM api_partner_plans WHERE code = ${code} LIMIT 1`));
    if (existingRows.length === 0) {
      return res.status(404).json({ message: 'Formule introuvable' });
    }
    const cur = existingRows[0];
    const body = req.body || {};

    const nextName = body.name !== undefined ? String(body.name).trim() : String(cur.name);
    if (!nextName) {
      return res.status(400).json({ message: 'Le nom de la formule est requis' });
    }
    const nextDesc = body.description !== undefined ? String(body.description).trim() : String(cur.description || '');
    const nextDuration =
      body.durationMonths !== undefined ? Math.trunc(Number(body.durationMonths)) : Number(cur.duration_months);
    if (!Number.isFinite(nextDuration) || nextDuration < 1 || nextDuration > 120) {
      return res.status(400).json({ message: 'La durée doit être comprise entre 1 et 120 mois' });
    }
    const nextAmount = body.amountXof !== undefined ? Math.trunc(Number(body.amountXof)) : Number(cur.amount_xof);
    if (!Number.isFinite(nextAmount) || nextAmount < 0) {
      return res.status(400).json({ message: 'Le montant FCFA doit être positif' });
    }
    const nextActive = body.isActive !== undefined ? Boolean(body.isActive) : Boolean(cur.is_active);

    const updated = await db.execute(sql`
      UPDATE api_partner_plans
      SET
        name = ${nextName},
        description = ${nextDesc},
        duration_months = ${nextDuration},
        amount_xof = ${nextAmount},
        is_active = ${nextActive},
        updated_at = NOW()
      WHERE code = ${code}
      RETURNING *
    `);

    res.json({ plan: mapPlanRow(extractRows(updated)[0]) });
  } catch (error) {
    console.error('[Partner API Billing] update plan error:', error);
    res.status(500).json({ message: 'Erreur lors de la mise à jour de la formule' });
  }
});

// 12d. Moyens de paiement configurés (Wave & PI-SPI)
router.get('/billing/methods', async (_req: Request, res: Response) => {
  try {
    const methods = await listPaymentMethods(false);
    res.json({ methods });
  } catch (error) {
    console.error('[Partner API Billing] list methods error:', error);
    res.status(500).json({ message: 'Erreur lors du chargement des moyens de paiement' });
  }
});

// 12e. Configurer Wave ou PI-SPI (lien générique, liens par formule, alias PI-SPI, carte QR, instructions)
router.put('/billing/methods/:provider', async (req: Request, res: Response) => {
  try {
    await ensurePartnerBillingTables();
    const rawProvider = String(req.params.provider || '').trim().toLowerCase();
    if (!isValidPaymentProvider(rawProvider)) {
      return res.status(400).json({ message: 'Fournisseur invalide (wave, orange_money, tigo ou pispi)' });
    }
    const provider = rawProvider as PaymentProviderCode;
    const userId = Number((req as any).user?.id || 0) || null;

    const existingRows = extractRows(await db.execute(sql`SELECT * FROM api_payment_methods WHERE provider = ${provider} LIMIT 1`));
    if (existingRows.length === 0) {
      return res.status(404).json({ message: 'Moyen de paiement introuvable' });
    }
    const cur = existingRows[0];
    const body = req.body || {};

    const nextDisplayName =
      body.displayName !== undefined ? String(body.displayName).trim() || String(cur.display_name) : String(cur.display_name);
    const nextEnabled = body.isEnabled !== undefined ? Boolean(body.isEnabled) : Boolean(cur.is_enabled);
    const nextInstructions = body.instructions !== undefined ? String(body.instructions || '').trim() : String(cur.instructions || '');
    const nextAlias = body.paymentAlias !== undefined ? String(body.paymentAlias || '').trim() : String(cur.payment_alias || '');
    const nextAliasLabel = body.aliasLabel !== undefined ? String(body.aliasLabel || '').trim() : String(cur.alias_label || '');

    let nextDefaultUrl = cur.default_payment_url ? String(cur.default_payment_url) : '';
    if (body.defaultPaymentUrl !== undefined) {
      try {
        nextDefaultUrl = normalizePaymentUrl(body.defaultPaymentUrl);
      } catch (e: any) {
        return res.status(400).json({ message: e?.message || 'Lien générique invalide' });
      }
    }

    let nextPlanUrls = parseJsonValue<Record<string, string>>(cur.plan_payment_urls, {});
    if (body.planPaymentUrls && typeof body.planPaymentUrls === 'object' && !Array.isArray(body.planPaymentUrls)) {
      const cleaned: Record<string, string> = {};
      for (const [planCode, rawUrl] of Object.entries(body.planPaymentUrls)) {
        const cleanCode = String(planCode || '').trim();
        if (!cleanCode) continue;
        const val = String(rawUrl || '').trim();
        if (!val) continue;
        try {
          cleaned[cleanCode] = normalizePaymentUrl(val);
        } catch (e: any) {
          return res.status(400).json({ message: `Lien invalide pour la formule "${cleanCode}" : ${e?.message}` });
        }
      }
      nextPlanUrls = cleaned;
    }

    let nextQrData: string | null = cur.qr_image_data ? String(cur.qr_image_data) : null;
    let nextQrMime: string | null = cur.qr_image_mime ? String(cur.qr_image_mime) : null;
    let qrTouched = false;

    if (body.removeQrImage === true) {
      nextQrData = null;
      nextQrMime = null;
      qrTouched = true;
    } else if (body.qrImageData) {
      try {
        const validated = validateBase64Image(body.qrImageData, body.qrImageMime);
        nextQrData = validated.base64;
        nextQrMime = validated.mime;
        qrTouched = true;
      } catch (e: any) {
        return res.status(400).json({ message: e?.message || 'Image QR invalide' });
      }
    }

    const updated = qrTouched
      ? await db.execute(sql`
          UPDATE api_payment_methods
          SET
            display_name = ${nextDisplayName},
            is_enabled = ${nextEnabled},
            default_payment_url = ${nextDefaultUrl || null},
            plan_payment_urls = ${JSON.stringify(nextPlanUrls)}::jsonb,
            payment_alias = ${nextAlias || null},
            alias_label = ${nextAliasLabel || null},
            instructions = ${nextInstructions},
            qr_image_data = ${nextQrData},
            qr_image_mime = ${nextQrMime},
            qr_updated_at = ${nextQrData ? new Date().toISOString() : null},
            updated_by = ${userId},
            updated_at = NOW()
          WHERE provider = ${provider}
          RETURNING *
        `)
      : await db.execute(sql`
          UPDATE api_payment_methods
          SET
            display_name = ${nextDisplayName},
            is_enabled = ${nextEnabled},
            default_payment_url = ${nextDefaultUrl || null},
            plan_payment_urls = ${JSON.stringify(nextPlanUrls)}::jsonb,
            payment_alias = ${nextAlias || null},
            alias_label = ${nextAliasLabel || null},
            instructions = ${nextInstructions},
            updated_by = ${userId},
            updated_at = NOW()
          WHERE provider = ${provider}
          RETURNING *
        `);

    res.json({ method: mapPaymentMethodRow(extractRows(updated)[0]) });
  } catch (error) {
    console.error('[Partner API Billing] update method error:', error);
    res.status(500).json({ message: 'Erreur lors de la sauvegarde du moyen de paiement' });
  }
});

// 12f. File de validation et historique des paiements partenaires
router.get('/billing/payments', async (req: Request, res: Response) => {
  try {
    await ensurePartnerBillingTables();
    const statusParam = String(req.query.status || 'all').trim().toLowerCase();
    const limit = Math.max(10, Math.min(200, Number(req.query.limit || 100)));

    const whereClause =
      statusParam === 'pending_review' || statusParam === 'approved' || statusParam === 'rejected'
        ? sql`p.status = ${statusParam}`
        : sql`1 = 1`;

    const [rowsRes, countsRes] = await Promise.all([
      db.execute(sql`
        SELECT
          p.id, p.key_id, p.app_id, p.plan_code, p.plan_name, p.duration_months,
          p.provider, p.verification_mode, p.expected_amount_xof, p.paid_amount_xof,
          p.currency, p.transaction_ref, p.sender_account, p.partner_note,
          p.status, p.reviewed_by, p.reviewed_at, p.rejection_reason,
          p.applied_expires_from, p.applied_expires_to, p.created_at, p.updated_at,
          (p.proof_image_data IS NOT NULL AND LENGTH(p.proof_image_data) > 0) AS has_proof_image,
          p.proof_image_mime,
          k.label AS key_label, k.key_prefix, k.status AS key_status,
          k.billing_mode, k.subscription_status, k.expires_at AS key_expires_at,
          a.name AS app_name, a.organization AS app_organization
        FROM api_partner_payments p
        INNER JOIN api_partner_keys k ON k.id = p.key_id
        INNER JOIN api_partner_apps a ON a.id = p.app_id
        WHERE ${whereClause}
        ORDER BY
          CASE WHEN p.status = 'pending_review' THEN 0 ELSE 1 END ASC,
          p.created_at DESC,
          p.id DESC
        LIMIT ${limit}
      `),
      db.execute(sql`
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE status = 'pending_review')::int AS pending_review,
          COUNT(*) FILTER (WHERE status = 'approved')::int AS approved,
          COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected
        FROM api_partner_payments
      `),
    ]);

    const c = extractRows(countsRes)[0] || {};
    res.json({
      counts: {
        all: Number(c.total || 0),
        pending_review: Number(c.pending_review || 0),
        approved: Number(c.approved || 0),
        rejected: Number(c.rejected || 0),
      },
      payments: extractRows(rowsRes).map((r) => ({
        id: Number(r.id),
        keyId: Number(r.key_id),
        keyLabel: String(r.key_label || ''),
        keyPrefix: String(r.key_prefix || ''),
        keyStatus: String(r.key_status || 'active'),
        billingMode: String(r.billing_mode || 'exempt'),
        subscriptionStatus: String(r.subscription_status || 'active'),
        keyExpiresAt: r.key_expires_at || null,
        appId: Number(r.app_id),
        appName: String(r.app_name || ''),
        appOrganization: r.app_organization ? String(r.app_organization) : '',
        planCode: String(r.plan_code),
        planName: String(r.plan_name),
        durationMonths: Number(r.duration_months),
        provider: String(r.provider),
        verificationMode: String(r.verification_mode || 'manual_proof'),
        expectedAmountXof: Number(r.expected_amount_xof || 0),
        paidAmountXof: r.paid_amount_xof != null ? Number(r.paid_amount_xof) : null,
        currency: String(r.currency || 'XOF'),
        transactionRef: r.transaction_ref ? String(r.transaction_ref) : null,
        senderAccount: r.sender_account ? String(r.sender_account) : null,
        partnerNote: r.partner_note ? String(r.partner_note) : null,
        hasProofImage: Boolean(r.has_proof_image),
        proofImageMime: r.proof_image_mime ? String(r.proof_image_mime) : null,
        status: String(r.status),
        reviewedBy: r.reviewed_by != null ? Number(r.reviewed_by) : null,
        reviewedAt: r.reviewed_at || null,
        rejectionReason: r.rejection_reason ? String(r.rejection_reason) : null,
        appliedExpiresFrom: r.applied_expires_from || null,
        appliedExpiresTo: r.applied_expires_to || null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    });
  } catch (error) {
    console.error('[Partner API Billing] list payments error:', error);
    res.status(500).json({ message: 'Erreur lors du chargement des paiements partenaires' });
  }
});

// 12g. Récupérer l'image justificative (capture Wave / PI-SPI) d'un paiement
router.get('/billing/payments/:id/proof', async (req: Request, res: Response) => {
  try {
    await ensurePartnerBillingTables();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID paiement invalide' });
    }
    const rows = extractRows(await db.execute(sql`
      SELECT id, proof_image_data, proof_image_mime, transaction_ref, provider
      FROM api_partner_payments
      WHERE id = ${id}
      LIMIT 1
    `));
    if (rows.length === 0) {
      return res.status(404).json({ message: 'Paiement introuvable' });
    }
    const r = rows[0];
    if (!r.proof_image_data) {
      return res.status(404).json({ message: 'Aucune capture jointe à ce paiement' });
    }
    const mime = String(r.proof_image_mime || 'image/png');
    res.json({
      id: Number(r.id),
      provider: String(r.provider),
      transactionRef: r.transaction_ref ? String(r.transaction_ref) : null,
      mime,
      dataUrl: `data:${mime};base64,${String(r.proof_image_data)}`,
    });
  } catch (error) {
    console.error('[Partner API Billing] get payment proof error:', error);
    res.status(500).json({ message: 'Erreur lors du chargement de la capture de paiement' });
  }
});

// 12h. Valider un paiement en attente et prolonger la MÊME clé API
router.post('/billing/payments/:id/approve', async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID paiement invalide' });
    }
    const userId = Number((req as any).user?.id || 0) || null;
    const paidAmountRaw = req.body?.paidAmountXof;
    const paidAmountXof =
      paidAmountRaw !== undefined && paidAmountRaw !== null && paidAmountRaw !== ''
        ? Math.max(0, Math.trunc(Number(paidAmountRaw)))
        : undefined;

    const result = await approvePartnerPaymentAndExtendKey({
      paymentId: id,
      reviewerUserId: userId,
      paidAmountXof,
    });

    res.json({
      ok: true,
      message: 'Paiement validé et durée de la clé prolongée (même clé conservée).',
      ...result,
    });
  } catch (error: any) {
    const msg = String(error?.message || '');
    if (msg === 'PAYMENT_NOT_FOUND') return res.status(404).json({ message: 'Paiement introuvable' });
    if (msg === 'PAYMENT_ALREADY_APPROVED') return res.status(409).json({ message: 'Ce paiement a déjà été validé' });
    if (msg === 'PAYMENT_ALREADY_REJECTED') return res.status(409).json({ message: 'Ce paiement a déjà été rejeté' });
    if (msg === 'KEY_NOT_FOUND') return res.status(404).json({ message: 'Clé API associée introuvable' });
    if (msg === 'KEY_REVOKED') return res.status(400).json({ message: 'Impossible de prolonger une clé révoquée' });
    console.error('[Partner API Billing] approve payment error:', error);
    res.status(500).json({ message: 'Erreur lors de la validation du paiement' });
  }
});

// 12i. Rejeter une preuve de paiement avec motif obligatoire
router.post('/billing/payments/:id/reject', async (req: Request, res: Response) => {
  try {
    await ensurePartnerBillingTables();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID paiement invalide' });
    }
    const reason = String(req.body?.reason || '').trim();
    if (!reason) {
      return res.status(400).json({ message: 'Veuillez indiquer le motif du rejet' });
    }
    const userId = Number((req as any).user?.id || 0) || null;

    const existingRows = extractRows(await db.execute(sql`SELECT id, status FROM api_partner_payments WHERE id = ${id} LIMIT 1`));
    if (existingRows.length === 0) {
      return res.status(404).json({ message: 'Paiement introuvable' });
    }
    if (existingRows[0].status !== 'pending_review') {
      return res.status(409).json({ message: 'Seul un paiement en attente peut être rejeté' });
    }

    await db.execute(sql`
      UPDATE api_partner_payments
      SET
        status = 'rejected',
        rejection_reason = ${reason},
        reviewed_by = ${userId},
        reviewed_at = NOW(),
        updated_at = NOW()
      WHERE id = ${id}
    `);

    res.json({ ok: true, id, status: 'rejected', rejectionReason: reason });
  } catch (error) {
    console.error('[Partner API Billing] reject payment error:', error);
    res.status(500).json({ message: 'Erreur lors du rejet du paiement' });
  }
});

// 12j. Enregistrer un paiement manuel (en attente de validation ou validé immédiatement) depuis l'admin
router.post('/billing/payments/manual', async (req: Request, res: Response) => {
  try {
    await ensurePartnerBillingTables();
    const userId = Number((req as any).user?.id || 0) || null;
    const body = req.body || {};

    const keyId = Number(body.keyId);
    const planCode = String(body.planCode || '').trim();
    const provider = String(body.provider || '').trim().toLowerCase();
    const transactionRef = String(body.transactionRef || '').trim();
    const senderAccount = String(body.senderAccount || '').trim();
    const partnerNote = String(body.note || '').trim();
    const recordMode: 'approve_now' | 'pending_review' =
      String(body.mode || '').trim().toLowerCase() === 'pending_review' ? 'pending_review' : 'approve_now';

    if (!Number.isInteger(keyId) || keyId <= 0) {
      return res.status(400).json({ message: 'Sélectionnez une clé API valide' });
    }
    if (!isValidPaymentProvider(provider)) {
      return res.status(400).json({ message: 'Moyen de paiement invalide (wave, orange_money, tigo ou pispi)' });
    }
    if (!planCode) {
      return res.status(400).json({ message: "Sélectionnez une formule d'abonnement" });
    }

    const keyRows = extractRows(await db.execute(sql`
      SELECT id, app_id, status FROM api_partner_keys WHERE id = ${keyId} LIMIT 1
    `));
    if (keyRows.length === 0) {
      return res.status(404).json({ message: 'Clé API introuvable' });
    }
    if (keyRows[0].status === 'revoked') {
      return res.status(400).json({ message: 'Impossible de prolonger une clé révoquée' });
    }

    // Empêcher un doublon lorsqu'un paiement est déjà en attente de validation dans la file sur cette clé
    const existingPendingRows = extractRows(await db.execute(sql`
      SELECT id FROM api_partner_payments
      WHERE key_id = ${keyId} AND status = 'pending_review'
      LIMIT 1
    `));
    if (existingPendingRows.length > 0) {
      return res.status(409).json({
        code: 'PENDING_PAYMENT_EXISTS',
        message: "Un paiement est déjà en attente de validation pour cette clé. Validez ou rejetez-le d'abord dans l'onglet En attente pour éviter tout doublon.",
      });
    }

    const planRows = extractRows(await db.execute(sql`
      SELECT * FROM api_partner_plans WHERE code = ${planCode} LIMIT 1
    `));
    if (planRows.length === 0) {
      return res.status(404).json({ message: 'Formule introuvable' });
    }
    const plan = planRows[0];

    const paidAmountXof =
      body.paidAmountXof !== undefined && body.paidAmountXof !== null && body.paidAmountXof !== ''
        ? Math.max(0, Math.trunc(Number(body.paidAmountXof)))
        : Number(plan.amount_xof);

    if (transactionRef) {
      const dupRows = extractRows(await db.execute(sql`
        SELECT id FROM api_partner_payments
        WHERE provider = ${provider}
          AND LOWER(BTRIM(transaction_ref)) = LOWER(BTRIM(${transactionRef}))
          AND status IN ('pending_review', 'approved')
        LIMIT 1
      `));
      if (dupRows.length > 0) {
        return res.status(409).json({
          message: 'Cette référence de transaction est déjà associée à un paiement existant.',
        });
      }
    }

    const inserted = await db.execute(sql`
      INSERT INTO api_partner_payments (
        key_id, app_id, plan_code, plan_name, duration_months,
        provider, verification_mode, expected_amount_xof, paid_amount_xof, currency,
        transaction_ref, sender_account, partner_note, status, created_at, updated_at
      ) VALUES (
        ${keyId},
        ${Number(keyRows[0].app_id)},
        ${String(plan.code)},
        ${String(plan.name)},
        ${Number(plan.duration_months)},
        ${provider},
        'admin_manual',
        ${Number(plan.amount_xof)},
        ${paidAmountXof},
        ${String(plan.currency || 'XOF')},
        ${transactionRef || null},
        ${senderAccount || null},
        ${partnerNote || (recordMode === 'pending_review' ? 'Paiement déclaré - en attente de validation SuperAdmin' : 'Paiement enregistré directement par le SuperAdmin')},
        'pending_review',
        NOW(),
        NOW()
      )
      RETURNING id
    `);

    const paymentId = Number(extractRows(inserted)[0].id);

    if (recordMode === 'pending_review') {
      return res.status(201).json({
        ok: true,
        status: 'pending_review',
        paymentId,
        keyId,
        message: "Paiement placé en attente de validation. Le repaiement est bloqué côté partenaire jusqu'à validation ou rejet.",
      });
    }

    const result = await approvePartnerPaymentAndExtendKey({
      paymentId,
      reviewerUserId: userId,
      paidAmountXof,
      verificationMode: 'admin_manual',
    });

    res.status(201).json({
      ok: true,
      status: 'approved',
      message: 'Paiement enregistré et clé API prolongée (même clé conservée).',
      ...result,
    });
  } catch (error: any) {
    if (error?.code === '23505' || error?.cause?.code === '23505') {
      return res.status(409).json({ message: 'Cette référence de transaction a déjà été utilisée.' });
    }
    console.error('[Partner API Billing] manual payment error:', error);
    res.status(500).json({ message: "Erreur lors de l'enregistrement du paiement manuel" });
  }
});

// ============================================================================
// 13. TÉLÉCOMMANDE PRIVÉE TELEGRAM SUPERADMIN (VALIDATION EN 1 CLIC)
// ============================================================================
router.get('/billing/telegram', async (_req: Request, res: Response) => {
  try {
    const config = await getPartnerTelegramPublicStatus();
    res.json({ telegram: config });
  } catch (error) {
    console.error('[Partner Telegram] get config error:', error);
    res.status(500).json({ message: 'Erreur lors du chargement de la configuration Telegram' });
  }
});

router.put('/billing/telegram', async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const cfg = await savePartnerTelegramConfig({
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      botToken: typeof body.botToken === 'string' && body.botToken.trim() ? body.botToken.trim() : undefined,
      adminChatId: typeof body.adminChatId === 'string' ? body.adminChatId.trim() : undefined,
      webhookUrl: typeof body.webhookUrl === 'string' && body.webhookUrl.trim() ? body.webhookUrl.trim() : undefined,
      regenerateWebhookSecret: Boolean(body.regenerateWebhookSecret),
    });

    let webhookRegistered = false;
    let webhookError: string | null = null;
    if (cfg.enabled && cfg.botToken && cfg.adminChatId && body.registerWebhook !== false) {
      try {
        await registerPartnerTelegramWebhook(cfg);
        webhookRegistered = true;
      } catch (err: any) {
        webhookError = err?.message || 'Impossible de déclarer le webhook Telegram';
      }
    }

    const publicStatus = await getPartnerTelegramPublicStatus();
    res.json({
      ok: true,
      webhookRegistered,
      webhookError,
      telegram: publicStatus,
    });
  } catch (error: any) {
    console.error('[Partner Telegram] put config error:', error);
    res.status(500).json({ message: error?.message || 'Erreur lors de la sauvegarde Telegram' });
  }
});

router.post('/billing/telegram/test', async (_req: Request, res: Response) => {
  try {
    await sendPartnerTelegramTestMessage();
    res.json({ ok: true, message: 'Message de test envoyé sur votre Telegram privé.' });
  } catch (error: any) {
    console.error('[Partner Telegram] test error:', error);
    res.status(400).json({ message: error?.message || "Impossible d'envoyer le message de test Telegram" });
  }
});

// Annuaire temps réel d'activité des partenaires API (pour l'onglet Partenaires API dans Gestion des Comptes)
router.get('/activity-directory', async (_req: Request, res: Response) => {
  try {
    await Promise.all([ensurePartnerBillingTables(), ensurePartnerAccessControlTables()]);

    const [keysRes, sessionsRes, devicesRes, logsRes] = await Promise.all([
      db.execute(sql`
        SELECT
          k.id,
          k.app_id,
          k.label,
          k.key_prefix,
          k.status,
          k.billing_mode,
          k.subscription_status,
          k.current_plan_code,
          k.expires_at,
          k.last_used_at,
          k.last_used_ip,
          k.allowed_phones,
          k.allowed_contacts,
          k.created_at,
          a.name AS app_name,
          a.organization AS app_organization,
          a.status AS app_status
        FROM api_partner_keys k
        INNER JOIN api_partner_apps a ON a.id = k.app_id
        ORDER BY k.created_at DESC, k.id DESC
      `),
      db.execute(sql`
        SELECT key_id, phone_normalized, device_id, device_label, ip_address, created_at, last_seen_at
        FROM api_partner_sessions
        ORDER BY last_seen_at DESC
      `),
      db.execute(sql`
        SELECT key_id, phone_normalized, device_id, device_label, ip_address, status, last_seen_at
        FROM api_partner_devices
        ORDER BY last_seen_at DESC
      `),
      db.execute(sql`
        SELECT
          id, key_id, partner_phone, module_key, operation, method, path,
          status_code, allowed, ip_address, created_at
        FROM api_partner_access_logs
        WHERE key_id IS NOT NULL
        ORDER BY created_at DESC
        LIMIT 3000
      `),
    ]);

    const keys = extractRows(keysRes);
    const sessions = extractRows(sessionsRes);
    const devices = extractRows(devicesRes);
    const logs = extractRows(logsRes);

    const sessionsByKey = new Map<number, Record<string, any>[]>();
    for (const s of sessions) {
      const kId = Number(s.key_id);
      if (!sessionsByKey.has(kId)) sessionsByKey.set(kId, []);
      sessionsByKey.get(kId)!.push(s);
    }

    const devicesByKey = new Map<number, Record<string, any>[]>();
    for (const d of devices) {
      const kId = Number(d.key_id);
      if (!devicesByKey.has(kId)) devicesByKey.set(kId, []);
      devicesByKey.get(kId)!.push(d);
    }

    const logsByKey = new Map<number, Record<string, any>[]>();
    for (const l of logs) {
      const kId = Number(l.key_id);
      if (!logsByKey.has(kId)) logsByKey.set(kId, []);
      logsByKey.get(kId)!.push(l);
    }

    const ONLINE_THRESHOLD_MS = 3 * 60 * 1000;
    const nowMs = Date.now();

    interface PartnerDirectoryItem {
      id: string;
      appId: number;
      appName: string;
      organization: string | null;
      keyId: number;
      keyLabel: string;
      keyPrefix: string;
      keyStatus: string;
      billingMode: string;
      subscriptionStatus: string;
      currentPlanCode: string | null;
      expiresAt: string | null;
      isExpired: boolean;
      contact: {
        id: string;
        firstName: string;
        lastName: string;
        roleTitle: string | null;
        countryCode: string;
        countryName: string;
        countryFlag: string;
        dialCode: string;
        phone: string | null;
        email: string | null;
      };
      primaryIdentifier: string;
      isOnline: boolean;
      hasActiveSession: boolean;
      activeSessionIdentifier: string | null;
      lastConnectedAt: string | null;
      lastActivityAt: string | null;
      deviceLabel: string | null;
      ipAddress: string | null;
      connectCount: number;
      readCount: number;
      downloadCount: number;
      tablesConsulted: Array<{ moduleKey: string; labelFr: string; count: number; lastAt: string }>;
      tablesDownloaded: Array<{ moduleKey: string; labelFr: string; count: number; lastAt: string }>;
      recentLogs: Array<{
        id: number;
        operation: string;
        moduleKey: string;
        moduleLabel: string;
        statusCode: number;
        allowed: boolean;
        ipAddress: string | null;
        createdAt: string;
      }>;
    }

    const items: PartnerDirectoryItem[] = [];

    for (const k of keys) {
      const keyId = Number(k.id);
      const contacts = parseKeyAllowedContacts(k.allowed_contacts, k.allowed_phones);
      const keySessions = sessionsByKey.get(keyId) || [];
      const keyDevices = devicesByKey.get(keyId) || [];
      const keyLogs = logsByKey.get(keyId) || [];

      const isExpired = Boolean(k.expires_at && new Date(k.expires_at).getTime() <= nowMs);

      // Regrouper par personne (contact structuré) ou par identifiant observé
      type Bucket = {
        bucketId: string;
        contact: PartnerContactRecord | null;
        identifiers: Set<string>;
      };

      const buckets: Bucket[] = [];
      const identifierToBucket = new Map<string, Bucket>();

      for (const c of contacts) {
        const b: Bucket = {
          bucketId: `k${keyId}_c_${c.id}`,
          contact: c,
          identifiers: new Set<string>(),
        };
        if (c.phone) {
          const np = normalizePartnerPhone(c.phone);
          if (np) {
            b.identifiers.add(np);
            identifierToBucket.set(np, b);
          }
        }
        if (c.email) {
          const ne = normalizePartnerPhone(c.email);
          if (ne) {
            b.identifiers.add(ne);
            identifierToBucket.set(ne, b);
          }
        }
        buckets.push(b);
      }

      const ensureBucketForIdentifier = (rawId: unknown): Bucket => {
        const norm = normalizePartnerPhone(rawId);
        if (norm && identifierToBucket.has(norm)) {
          return identifierToBucket.get(norm)!;
        }
        if (norm) {
          const matchedContact = findPartnerContactByIdentifier(contacts, norm);
          if (matchedContact) {
            const existing = buckets.find((b) => b.contact?.id === matchedContact.id);
            if (existing) {
              existing.identifiers.add(norm);
              identifierToBucket.set(norm, existing);
              return existing;
            }
          }
          const b: Bucket = {
            bucketId: `k${keyId}_id_${norm}`,
            contact: null,
            identifiers: new Set([norm]),
          };
          buckets.push(b);
          identifierToBucket.set(norm, b);
          return b;
        }
        // Clé utilisée sans identifiant nominatif (clé libre / API directe)
        const anonKey = '__direct__';
        if (identifierToBucket.has(anonKey)) {
          return identifierToBucket.get(anonKey)!;
        }
        const b: Bucket = {
          bucketId: `k${keyId}_direct`,
          contact: null,
          identifiers: new Set([anonKey]),
        };
        buckets.push(b);
        identifierToBucket.set(anonKey, b);
        return b;
      };

      for (const s of keySessions) {
        ensureBucketForIdentifier(s.phone_normalized);
      }
      for (const d of keyDevices) {
        if (String(d.status || '').toLowerCase() === 'approved') {
          ensureBucketForIdentifier(d.phone_normalized);
        }
      }
      for (const l of keyLogs) {
        if (!l.allowed) continue;
        if (l.partner_phone) {
          ensureBucketForIdentifier(l.partner_phone);
        } else if (buckets.length === 0) {
          ensureBucketForIdentifier('');
        }
      }

      // Si aucune session/log et aucun contact défini, afficher tout de même la clé si elle a déjà été utilisée
      if (buckets.length === 0 && k.last_used_at) {
        ensureBucketForIdentifier('');
      }

      for (const b of buckets) {
        const isDirect = b.identifiers.has('__direct__');
        const matchesId = (rawVal: unknown) => {
          const norm = normalizePartnerPhone(rawVal);
          if (isDirect) return !norm;
          return Boolean(norm && b.identifiers.has(norm));
        };

        const bSessions = keySessions.filter((s) => matchesId(s.phone_normalized));
        const bDevices = keyDevices.filter((d) => matchesId(d.phone_normalized));
        const bLogs = keyLogs.filter((l) => matchesId(l.partner_phone));

        // Si un seul contact configuré et des logs historiques sans partner_phone, les rattacher
        const fallbackLogs =
          buckets.length === 1 && !isDirect
            ? keyLogs.filter((l) => !l.partner_phone)
            : [];
        const allLogs = fallbackLogs.length > 0 ? [...bLogs, ...fallbackLogs] : bLogs;

        const latestSession = bSessions[0] || null;
        const latestDevice = bDevices[0] || null;

        let connectCount = 0;
        let readCount = 0;
        let downloadCount = 0;
        let lastConnectedAt: string | null = null;
        let lastActivityAt: string | null = null;
        let lastIp: string | null = null;

        const consultedMap = new Map<string, { count: number; lastAt: string }>();
        const downloadedMap = new Map<string, { count: number; lastAt: string }>();

        for (const l of allLogs) {
          const createdAtIso = l.created_at ? new Date(l.created_at).toISOString() : '';
          if (createdAtIso && (!lastActivityAt || createdAtIso > lastActivityAt)) {
            lastActivityAt = createdAtIso;
          }
          if (!lastIp && l.ip_address) {
            lastIp = String(l.ip_address);
          }

          if (!l.allowed) continue;
          const op = String(l.operation || 'read').toLowerCase();
          const modKey = String(l.module_key || '').trim();
          const pathStr = String(l.path || '');
          const isLegacyMediaPreview =
            op === 'download' &&
            pathStr.includes('/media/') &&
            !pathStr.includes('download=1');

          if (op === 'media_view' || isLegacyMediaPreview) {
            // Aperçu / miniature photo automatique lors de l'observation d'une table : ne pas compter en téléchargement
            continue;
          }

          if (op === 'connect') {
            connectCount += 1;
            if (createdAtIso && (!lastConnectedAt || createdAtIso > lastConnectedAt)) {
              lastConnectedAt = createdAtIso;
            }
          } else if (op === 'download' || op === 'export') {
            downloadCount += 1;
            if (modKey && modKey !== 'session') {
              const prev = downloadedMap.get(modKey);
              if (!prev) {
                downloadedMap.set(modKey, { count: 1, lastAt: createdAtIso });
              } else {
                prev.count += 1;
                if (createdAtIso > prev.lastAt) prev.lastAt = createdAtIso;
              }
            }
          } else if (op === 'read') {
            readCount += 1;
            if (modKey && modKey !== 'session' && modKey !== 'catalog') {
              const prev = consultedMap.get(modKey);
              if (!prev) {
                consultedMap.set(modKey, { count: 1, lastAt: createdAtIso });
              } else {
                prev.count += 1;
                if (createdAtIso > prev.lastAt) prev.lastAt = createdAtIso;
              }
            }
          }
        }

        if (latestSession) {
          const sessSeen = latestSession.last_seen_at
            ? new Date(latestSession.last_seen_at).toISOString()
            : null;
          const sessCreated = latestSession.created_at
            ? new Date(latestSession.created_at).toISOString()
            : null;
          if (sessCreated && (!lastConnectedAt || sessCreated > lastConnectedAt)) {
            lastConnectedAt = sessCreated;
          }
          if (sessSeen && (!lastActivityAt || sessSeen > lastActivityAt)) {
            lastActivityAt = sessSeen;
          }
          if (latestSession.ip_address) lastIp = String(latestSession.ip_address);
        }

        if (!lastActivityAt && isDirect && k.last_used_at) {
          lastActivityAt = new Date(k.last_used_at).toISOString();
        }
        if (!lastIp && isDirect && k.last_used_ip) {
          lastIp = String(k.last_used_ip);
        }

        const primaryId =
          b.contact?.phone ||
          b.contact?.email ||
          (latestSession?.phone_normalized ? String(latestSession.phone_normalized) : '') ||
          Array.from(b.identifiers).find((x) => x !== '__direct__') ||
          String(k.key_prefix || 'API directe');

        const inferredCountry =
          findPartnerCountryByCode(b.contact?.countryCode) ||
          inferPartnerCountryFromPhone(b.contact?.phone || primaryId) ||
          null;

        const lastSeenMs = latestSession?.last_seen_at
          ? new Date(latestSession.last_seen_at).getTime()
          : lastActivityAt
            ? new Date(lastActivityAt).getTime()
            : 0;
        const hasActiveSession = Boolean(latestSession);
        const isOnline = hasActiveSession && lastSeenMs > 0 && nowMs - lastSeenMs <= ONLINE_THRESHOLD_MS;

        items.push({
          id: b.bucketId,
          appId: Number(k.app_id),
          appName: String(k.app_name || ''),
          organization: k.app_organization ? String(k.app_organization) : null,
          keyId,
          keyLabel: String(k.label || ''),
          keyPrefix: String(k.key_prefix || ''),
          keyStatus: String(k.status || 'active'),
          billingMode: String(k.billing_mode || 'exempt'),
          subscriptionStatus: String(k.subscription_status || 'active'),
          currentPlanCode: k.current_plan_code ? String(k.current_plan_code) : null,
          expiresAt: k.expires_at ? new Date(k.expires_at).toISOString() : null,
          isExpired,
          contact: {
            id: b.contact?.id || b.bucketId,
            firstName: b.contact?.firstName || '',
            lastName: b.contact?.lastName || '',
            roleTitle: b.contact?.roleTitle || null,
            countryCode: inferredCountry?.code || b.contact?.countryCode || 'INTL',
            countryName: b.contact?.countryName || inferredCountry?.name || 'International',
            countryFlag: inferredCountry?.flag || '🌍',
            dialCode: b.contact?.dialCode || inferredCountry?.dialCode || '',
            phone: b.contact?.phone || (!primaryId.includes('@') && primaryId.startsWith('+') ? primaryId : null),
            email: b.contact?.email || (primaryId.includes('@') ? primaryId : null),
          },
          primaryIdentifier: primaryId,
          isOnline,
          hasActiveSession,
          activeSessionIdentifier: latestSession?.phone_normalized ? String(latestSession.phone_normalized) : null,
          lastConnectedAt,
          lastActivityAt,
          deviceLabel:
            (latestSession?.device_label && String(latestSession.device_label)) ||
            (latestDevice?.device_label && String(latestDevice.device_label)) ||
            null,
          ipAddress: lastIp,
          connectCount,
          readCount,
          downloadCount,
          tablesConsulted: Array.from(consultedMap.entries())
            .map(([moduleKey, info]) => ({
              moduleKey,
              labelFr: formatPartnerModuleLabelFr(moduleKey),
              count: info.count,
              lastAt: info.lastAt,
            }))
            .sort((a, b2) => b2.count - a.count),
          tablesDownloaded: Array.from(downloadedMap.entries())
            .map(([moduleKey, info]) => ({
              moduleKey,
              labelFr: formatPartnerModuleLabelFr(moduleKey),
              count: info.count,
              lastAt: info.lastAt,
            }))
            .sort((a, b2) => b2.count - a.count),
          recentLogs: allLogs
            .filter((l) => {
              const op = String(l.operation || 'read').toLowerCase();
              const pathStr = String(l.path || '');
              if (op === 'media_view') return false;
              if (op === 'download' && pathStr.includes('/media/') && !pathStr.includes('download=1')) return false;
              return true;
            })
            .slice(0, 15)
            .map((l) => ({
            id: Number(l.id),
            operation: String(l.operation || 'read'),
            moduleKey: String(l.module_key || 'system'),
            moduleLabel: formatPartnerModuleLabelFr(l.module_key),
            statusCode: Number(l.status_code || 200),
            allowed: Boolean(l.allowed),
            ipAddress: l.ip_address ? String(l.ip_address) : null,
            createdAt: l.created_at ? new Date(l.created_at).toISOString() : '',
          })),
        });
      }
    }

    // Trier : En ligne d'abord, puis dernière activité décroissante
    items.sort((a, b) => {
      if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
      const ta = a.lastActivityAt ? new Date(a.lastActivityAt).getTime() : 0;
      const tb = b.lastActivityAt ? new Date(b.lastActivityAt).getTime() : 0;
      return tb - ta;
    });

    res.json({ items, total: items.length });
  } catch (error) {
    console.error('[Partner API Center] activity-directory error:', error);
    res.status(500).json({ message: "Erreur lors du chargement de l'annuaire des partenaires API" });
  }
});

export default router;
