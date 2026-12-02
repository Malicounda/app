import { Router, Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import {
  DATA_CATALOG,
  PARTNER_DOMAINS,
  decryptPartnerSecretFromVault,
  encryptPartnerSecretForVault,
  ensurePartnerApiTables,
  generatePartnerApiKey,
  getPartnerSecurityPolicy,
  normalizePermissionsInput,
  parseJsonValue,
  savePartnerSecurityPolicy,
  slugifyAppName,
} from '../lib/partnerApiControl.js';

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
    await ensurePartnerApiTables();
    const policy = await getPartnerSecurityPolicy();

    const [appsAgg, keysAgg, logsAgg, recentBlocked] = await Promise.all([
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
          COUNT(*) FILTER (WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at <= NOW())::int AS expired_keys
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
    ]);

    const a = extractRows(appsAgg)[0] || {};
    const k = extractRows(keysAgg)[0] || {};
    const l = extractRows(logsAgg)[0] || {};

    res.json({
      stats: {
        totalApps: Number(a.total_apps || 0),
        activeApps: Number(a.active_apps || 0),
        totalKeys: Number(k.total_keys || 0),
        activeKeys: Number(k.active_keys || 0),
        revokedKeys: Number(k.revoked_keys || 0),
        expiredKeys: Number(k.expired_keys || 0),
        calls24h: Number(l.calls_24h || 0),
        allowed24h: Number(l.allowed_24h || 0),
        denied24h: Number(l.denied_24h || 0),
        totalCalls: Number(l.total_calls || 0),
        catalogDomainsCount: PARTNER_DOMAINS.length,
        catalogModulesCount: DATA_CATALOG.length,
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

// 2. Catalogue des données (Domaines -> Modules -> Champs)
router.get('/catalog', async (_req: Request, res: Response) => {
  res.json({
    domains: PARTNER_DOMAINS,
    modules: DATA_CATALOG,
  });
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
    const validDomainCodes = new Set(PARTNER_DOMAINS.map((d) => d.code));
    const cleanDomains: string[] = Array.isArray(allowedDomains)
      ? Array.from(new Set<string>(allowedDomains.map((d: any) => String(d).trim().toUpperCase()).filter((d: string) => validDomainCodes.has(d))))
      : [];

    const cleanPerms = normalizePermissionsInput(permissions);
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

    const validDomainCodes = new Set(PARTNER_DOMAINS.map((d) => d.code));
    const cleanDomains: string[] = Array.isArray(body.allowedDomains)
      ? Array.from(new Set<string>(body.allowedDomains.map((d: any) => String(d).trim().toUpperCase()).filter((d: string) => validDomainCodes.has(d))))
      : parseJsonValue<string[]>(cur.allowed_domains, []);

    const cleanPerms = body.permissions !== undefined
      ? normalizePermissionsInput(body.permissions)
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
    await ensurePartnerApiTables();
    const appIdFilter = Number(req.query.appId || 0);

    const rows = Number.isInteger(appIdFilter) && appIdFilter > 0
      ? await db.execute(sql`
          SELECT k.*, a.name AS app_name, a.client_type AS app_client_type, a.status AS app_status
          FROM api_partner_keys k
          INNER JOIN api_partner_apps a ON a.id = k.app_id
          WHERE k.app_id = ${appIdFilter}
          ORDER BY k.created_at DESC, k.id DESC
        `)
      : await db.execute(sql`
          SELECT k.*, a.name AS app_name, a.client_type AS app_client_type, a.status AS app_status
          FROM api_partner_keys k
          INNER JOIN api_partner_apps a ON a.id = k.app_id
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
    await ensurePartnerApiTables();
    const userId = Number((req as any).user?.id || 0) || null;
    const { appId, label, expiresInDays } = req.body || {};

    const parsedAppId = Number(appId);
    if (!Number.isInteger(parsedAppId) || parsedAppId <= 0) {
      return res.status(400).json({ message: 'Application cible requise' });
    }
    const cleanLabel = String(label || '').trim() || 'Clé API Partenaire';

    const appRows = extractRows(await db.execute(sql`SELECT id, name FROM api_partner_apps WHERE id = ${parsedAppId} LIMIT 1`));
    if (appRows.length === 0) {
      return res.status(404).json({ message: 'Application introuvable' });
    }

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
        app_id, label, key_prefix, key_hash, key_encrypted, status, expires_at, created_by, created_at
      ) VALUES (
        ${parsedAppId},
        ${cleanLabel},
        ${keyPrefix},
        ${keyHash},
        ${keyEncrypted},
        'active',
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

export default router;
