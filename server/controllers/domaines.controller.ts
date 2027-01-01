import { and, asc, count, eq, ne, or, sql } from 'drizzle-orm';
import { Request, Response } from 'express';
import { z } from 'zod';
import { affectations, domaines, exportActionRules, userDomains } from '../../shared/schema.js';
import { db, pg } from '../db.js';
import type { ClientChannel } from '../lib/clientChannel.js';
import { TtlCache } from '../lib/ttlCache.js';
import { ensureCitesTables } from '../lib/citesBootstrap.js';

let visibilityColumnPromise: Promise<void> | null = null;
let exportRulesTablePromise: Promise<void> | null = null;
const visibleActiveDomainesCache = new TtlCache<number>(30_000, 4, 'visible_active_domaines');
const domainChannelPolicyCache = new TtlCache<
  { allowed: boolean; reason?: 'DOMAIN_INACTIVE' | 'CHANNEL_DISABLED'; domaineName?: string }
>(15_000, 64, 'domain_channel_policy');

function clearDomainesPolicyCaches(): void {
  visibleActiveDomainesCache.clear();
  domainChannelPolicyCache.clear();
}

/** Assure de façon idempotente la présence de la table `export_action_rules`. */
export async function ensureExportActionRulesTable(): Promise<void> {
  if (!exportRulesTablePromise) {
    exportRulesTablePromise = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS export_action_rules (
          id SERIAL PRIMARY KEY,
          domain_code TEXT NOT NULL DEFAULT 'ALL',
          page_key TEXT NOT NULL DEFAULT 'ALL',
          target_type TEXT NOT NULL DEFAULT 'ALL',
          target_role TEXT,
          target_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          export_csv_mode TEXT NOT NULL DEFAULT 'enabled',
          print_mode TEXT NOT NULL DEFAULT 'enabled',
          is_active BOOLEAN NOT NULL DEFAULT true,
          updated_by_user_id INTEGER,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        )
      `);
    })().catch((err) => {
      exportRulesTablePromise = null;
      throw err;
    });
  }
  return exportRulesTablePromise;
}

/** Assure de façon idempotente la présence des colonnes de visibilité et de contrôle de canaux sur `domaines`. */
export async function ensureDomaineVisibilityColumn(): Promise<void> {
  if (!visibilityColumnPromise) {
    visibilityColumnPromise = (async () => {
      await db.execute(sql`
        ALTER TABLE domaines
        ADD COLUMN IF NOT EXISTS is_visible BOOLEAN NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS allow_self_registration BOOLEAN NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS allow_password_reset BOOLEAN NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS allow_web BOOLEAN NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS allow_desktop BOOLEAN NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS allow_apk BOOLEAN NOT NULL DEFAULT true
      `);
      // Ajout idempotent des colonnes par canal (Desktop et APK) pour auto-inscription et mot de passe oublié.
      // À la première création uniquement, synchronise chaque nouvelle colonne avec la valeur existante du domaine
      // afin de préserver exactement les réglages en production sans changement inattendu.
      await db.execute(sql`
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'domaines' AND column_name = 'allow_self_registration_desktop'
          ) THEN
            ALTER TABLE domaines ADD COLUMN allow_self_registration_desktop BOOLEAN NOT NULL DEFAULT true;
            UPDATE domaines SET allow_self_registration_desktop = allow_self_registration;
          END IF;

          IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'domaines' AND column_name = 'allow_self_registration_apk'
          ) THEN
            ALTER TABLE domaines ADD COLUMN allow_self_registration_apk BOOLEAN NOT NULL DEFAULT true;
            UPDATE domaines SET allow_self_registration_apk = allow_self_registration;
          END IF;

          IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'domaines' AND column_name = 'allow_password_reset_desktop'
          ) THEN
            ALTER TABLE domaines ADD COLUMN allow_password_reset_desktop BOOLEAN NOT NULL DEFAULT true;
            UPDATE domaines SET allow_password_reset_desktop = allow_password_reset;
          END IF;

          IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'domaines' AND column_name = 'allow_password_reset_apk'
          ) THEN
            ALTER TABLE domaines ADD COLUMN allow_password_reset_apk BOOLEAN NOT NULL DEFAULT true;
            UPDATE domaines SET allow_password_reset_apk = allow_password_reset;
          END IF;
        END $$;
      `);
      await db.execute(sql`
        INSERT INTO domaines (
          nom_domaine, code_slug, description, couleur_theme,
          is_active, is_visible, allow_self_registration, allow_password_reset,
          allow_web, allow_desktop, allow_apk
        )
        SELECT
          'CITES',
          'cites',
          NULL,
          '#0f766e',
          true,
          true,
          true,
          true,
          true,
          true,
          false
        WHERE NOT EXISTS (
          SELECT 1 FROM domaines WHERE UPPER(nom_domaine) = 'CITES' OR LOWER(code_slug) = 'cites'
        )
      `);
      await db.execute(sql`
        UPDATE domaines
        SET description = NULL
        WHERE (UPPER(nom_domaine) = 'CITES' OR LOWER(code_slug) = 'cites')
          AND description LIKE 'Délivrance informatisée%'
      `);
      await ensureCitesTables().catch((err) => {
        console.warn('[domaines] ensureCitesTables non-blocking warning:', err);
      });
    })().catch((err) => {
      visibilityColumnPromise = null;
      throw err;
    });
  }
  return visibilityColumnPromise;
}

// Mapping des types de données statistiques par domaine
const resetDataTypes: Record<string, { value: string; label: string; tables: { tableName: string; display: string }[] }> = {
  CHASSE: {
    value: 'CHASSE',
    label: 'Chasse',
    tables: [
      { tableName: 'permits', display: 'Permis de chasse' },
      { tableName: 'taxes', display: "Taxes d'abattage" },
      { tableName: 'hunters', display: 'Chasseurs enregistrés' },
      { tableName: 'hunting_reports', display: "Déclarations d'abattage" },
      { tableName: 'hunted_species', display: 'Prélèvements' },
      { tableName: 'permit_requests', display: 'Demandes de permis' },
      { tableName: 'guide_hunter_associations', display: 'Associations guide-chasseur' },
      { tableName: 'history', display: 'Historique des opérations' },
    ],
  },
  PRODUITS_FORESTIERS: {
    value: 'PRODUITS_FORESTIERS',
    label: 'Produits Forestiers',
    tables: [
      { tableName: 'permits', display: 'Permis' },
      { tableName: 'taxes', display: 'Taxes' },
      { tableName: 'history', display: 'Historique des opérations' },
    ],
  },
  REBOISEMENT: {
    value: 'REBOISEMENT',
    label: 'Reboisement',
    tables: [
      { tableName: 'reforestation_reports', display: 'Rapports de reboisement' },
      { tableName: 'reforestation_production_data', display: 'Données de production' },
      { tableName: 'reforestation_plants_data', display: 'Données des plants' },
      { tableName: 'reforestation_species_data', display: 'Données des espèces' },
      { tableName: 'reforestation_field_data', display: 'Données de terrain' },
      { tableName: 'history', display: 'Historique des opérations' },
    ],
  },
  ALERTE: {
    value: 'ALERTE',
    label: 'Alerte',
    tables: [
      { tableName: 'alerts', display: 'Alertes' },
      { tableName: 'notifications', display: 'Notifications' },
      { tableName: 'history', display: 'Historique des opérations' },
    ],
  },
  CITES: {
    value: 'CITES',
    label: 'Permis CITES',
    tables: [
      { tableName: 'cites_permits', display: 'Permis et demandes CITES' },
      { tableName: 'cites_permit_items', display: 'Spécimens déclarés CITES' },
      { tableName: 'cites_attachments', display: 'Pièces justificatives et photos CITES' },
      { tableName: 'cites_alerts', display: 'Alertes fraude et anomalies CITES' },
      { tableName: 'cites_events', display: 'Historique complet CITES (tous les événements)' },
      { tableName: 'cites_events_controls', display: 'Historique contrôles frontaliers et scans QR CITES' },
      { tableName: 'cites_events_applicant', display: 'Historique suivi des demandes CITES' },
      { tableName: 'cites_messages', display: 'Historique messagerie SMS CITES' },
      { tableName: 'history', display: 'Historique des opérations (global)' },
    ],
  },
};

const createSchema = z.object({
  nomDomaine: z.string().min(1),
  codeSlug: z.string().min(1),
  description: z.string().optional().nullable(),
  couleurTheme: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
  isVisible: z.boolean().optional(),
  allowSelfRegistration: z.boolean().optional(),
  allowSelfRegistrationDesktop: z.boolean().optional(),
  allowSelfRegistrationApk: z.boolean().optional(),
  allowPasswordReset: z.boolean().optional(),
  allowPasswordResetDesktop: z.boolean().optional(),
  allowPasswordResetApk: z.boolean().optional(),
  allowWeb: z.boolean().optional(),
  allowDesktop: z.boolean().optional(),
  allowApk: z.boolean().optional(),
});

const featureChannelsPatchSchema = z
  .object({
    web: z.boolean().optional(),
    desktop: z.boolean().optional(),
    apk: z.boolean().optional(),
  })
  .refine(
    (data) => data.web !== undefined || data.desktop !== undefined || data.apk !== undefined,
    { message: 'Au moins un canal (web, desktop ou apk) doit être fourni.' }
  );

const channelsPatchSchema = z
  .object({
    allowWeb: z.boolean().optional(),
    allowDesktop: z.boolean().optional(),
    allowApk: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.allowWeb !== undefined || data.allowDesktop !== undefined || data.allowApk !== undefined,
    { message: 'Au moins un canal (allowWeb, allowDesktop ou allowApk) doit être fourni.' }
  );

const updateSchema = createSchema.partial().extend({
  id: z.number().int().positive(),
});

const normalizeSlug = (value: string) => {
  const base = value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_');
  if (!base) return base;
  return base.charAt(0).toUpperCase() + base.slice(1);
};

export const listDomaines = async (_req: Request, res: Response) => {
  try {
    await ensureDomaineVisibilityColumn();
    const rows = await db.select().from(domaines).orderBy(asc(domaines.nomDomaine));
    return res.json(rows);
  } catch (err) {
    console.error('[domaines.list] failed', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des domaines' });
  }
};

export const listActiveDomainesPublic = async (_req: Request, res: Response) => {
  try {
    await ensureDomaineVisibilityColumn();
    const rows = await db
      .select()
      .from(domaines)
      .where(eq(domaines.isActive, true))
      .orderBy(asc(domaines.nomDomaine));
    return res.json(rows);
  } catch (err) {
    console.error('[domaines.listPublic] failed', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des domaines' });
  }
};

export const createDomaine = async (req: Request, res: Response) => {
  try {
    await ensureDomaineVisibilityColumn();
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Validation invalide', errors: parsed.error.issues });
    }

    const nomDomaine = parsed.data.nomDomaine.trim().toUpperCase();
    const codeSlug = normalizeSlug(parsed.data.codeSlug);

    const existing = await db
      .select()
      .from(domaines)
      .where(or(eq(domaines.nomDomaine, nomDomaine), eq(domaines.codeSlug, codeSlug)))
      .limit(1);

    if (existing[0]) {
      return res.status(409).json({
        message: 'Conflit: un domaine avec le même nom ou le même slug existe déjà. Utilisez "Modifier".',
        existingId: existing[0].id,
      });
    }

    const isActive = parsed.data.isActive ?? true;
    const isVisible = isActive ? (parsed.data.isVisible ?? true) : false;
    const allowSelfRegistration = isActive ? (parsed.data.allowSelfRegistration ?? true) : false;
    const allowSelfRegistrationDesktop = isActive
      ? (parsed.data.allowSelfRegistrationDesktop ?? allowSelfRegistration)
      : false;
    const allowSelfRegistrationApk = isActive
      ? (parsed.data.allowSelfRegistrationApk ?? allowSelfRegistration)
      : false;
    const allowPasswordReset = isActive ? (parsed.data.allowPasswordReset ?? true) : false;
    const allowPasswordResetDesktop = isActive
      ? (parsed.data.allowPasswordResetDesktop ?? allowPasswordReset)
      : false;
    const allowPasswordResetApk = isActive
      ? (parsed.data.allowPasswordResetApk ?? allowPasswordReset)
      : false;
    const allowWeb = parsed.data.allowWeb ?? true;
    const allowDesktop = parsed.data.allowDesktop ?? true;
    const allowApk = parsed.data.allowApk ?? true;
    const values: any = {
      nomDomaine,
      codeSlug,
      description: parsed.data.description ?? null,
      couleurTheme: parsed.data.couleurTheme ?? null,
      isActive,
      isVisible,
      allowSelfRegistration,
      allowSelfRegistrationDesktop,
      allowSelfRegistrationApk,
      allowPasswordReset,
      allowPasswordResetDesktop,
      allowPasswordResetApk,
      allowWeb,
      allowDesktop,
      allowApk,
    };

    const created = await db.insert(domaines).values(values).returning();
    clearDomainesPolicyCaches();
    return res.status(201).json(created[0]);
  } catch (err) {
    console.error('[domaines.create] failed', err);
    return res.status(500).json({ message: 'Erreur lors de la création du domaine' });
  }
};

export const updateDomaine = async (req: Request, res: Response) => {
  try {
    await ensureDomaineVisibilityColumn();
    const id = Number(req.params.id);
    const parsed = updateSchema.safeParse({ ...req.body, id });
    if (!parsed.success) {
      return res.status(400).json({ message: 'Validation invalide', errors: parsed.error.issues });
    }

    const patch: any = {};
    if (parsed.data.nomDomaine !== undefined) patch.nomDomaine = parsed.data.nomDomaine.trim().toUpperCase();
    if (parsed.data.codeSlug !== undefined) patch.codeSlug = normalizeSlug(parsed.data.codeSlug);
    if (parsed.data.description !== undefined) patch.description = parsed.data.description ?? null;
    if (parsed.data.couleurTheme !== undefined) patch.couleurTheme = parsed.data.couleurTheme ?? null;
    if (parsed.data.isActive !== undefined) {
      patch.isActive = parsed.data.isActive;
      if (!parsed.data.isActive) patch.isVisible = false;
    }
    if (parsed.data.isVisible !== undefined) patch.isVisible = parsed.data.isVisible;
    if (parsed.data.allowSelfRegistration !== undefined) patch.allowSelfRegistration = parsed.data.allowSelfRegistration;
    if (parsed.data.allowSelfRegistrationDesktop !== undefined) patch.allowSelfRegistrationDesktop = parsed.data.allowSelfRegistrationDesktop;
    if (parsed.data.allowSelfRegistrationApk !== undefined) patch.allowSelfRegistrationApk = parsed.data.allowSelfRegistrationApk;
    if (parsed.data.allowPasswordReset !== undefined) patch.allowPasswordReset = parsed.data.allowPasswordReset;
    if (parsed.data.allowPasswordResetDesktop !== undefined) patch.allowPasswordResetDesktop = parsed.data.allowPasswordResetDesktop;
    if (parsed.data.allowPasswordResetApk !== undefined) patch.allowPasswordResetApk = parsed.data.allowPasswordResetApk;
    if (parsed.data.allowWeb !== undefined) patch.allowWeb = parsed.data.allowWeb;
    if (parsed.data.allowDesktop !== undefined) patch.allowDesktop = parsed.data.allowDesktop;
    if (parsed.data.allowApk !== undefined) patch.allowApk = parsed.data.allowApk;

    if (patch.nomDomaine !== undefined || patch.codeSlug !== undefined) {
      const orParts: any[] = [];
      if (patch.nomDomaine !== undefined) orParts.push(eq(domaines.nomDomaine, patch.nomDomaine));
      if (patch.codeSlug !== undefined) orParts.push(eq(domaines.codeSlug, patch.codeSlug));

      if (orParts.length > 0) {
        const conflict = await db
          .select()
          .from(domaines)
          .where(and(ne(domaines.id, id), or(...orParts)))
          .limit(1);

        if (conflict[0]) {
          return res.status(409).json({
            message: 'Conflit: un autre domaine avec le même nom ou le même slug existe déjà.',
            existingId: conflict[0].id,
          });
        }
      }
    }

    const updated = await db.update(domaines).set(patch).where(eq(domaines.id, id)).returning();
    if (!updated[0]) return res.status(404).json({ message: 'Domaine introuvable' });
    clearDomainesPolicyCaches();
    return res.json(updated[0]);
  } catch (err) {
    console.error('[domaines.update] failed', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour du domaine' });
  }
};

export const setDomaineActive = async (req: Request, res: Response) => {
  try {
    await ensureDomaineVisibilityColumn();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID de domaine invalide' });
    }
    const activeParam = String(req.params.active);
    const isActive = activeParam === 'true' || activeParam === '1';

    const patch: { isActive: boolean; isVisible?: boolean } = { isActive };
    if (!isActive) {
      patch.isVisible = false;
    }

    const updated = await db.update(domaines).set(patch as any).where(eq(domaines.id, id)).returning();
    if (!updated[0]) return res.status(404).json({ message: 'Domaine introuvable' });
    clearDomainesPolicyCaches();
    return res.json(updated[0]);
  } catch (err) {
    console.error('[domaines.setActive] failed', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour du statut' });
  }
};

export const setDomaineVisible = async (req: Request, res: Response) => {
  try {
    await ensureDomaineVisibilityColumn();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID de domaine invalide' });
    }
    const visibleParam = String(req.params.visible);
    const isVisible = visibleParam === 'true' || visibleParam === '1';

    const [existing] = await db.select().from(domaines).where(eq(domaines.id, id)).limit(1);
    if (!existing) return res.status(404).json({ message: 'Domaine introuvable' });

    if (isVisible && !existing.isActive) {
      return res.status(400).json({
        message: "Un domaine inactif ne peut pas être affiché à la connexion. Activez d'abord son statut.",
      });
    }

    const updated = await db
      .update(domaines)
      .set({ isVisible } as any)
      .where(eq(domaines.id, id))
      .returning();
    clearDomainesPolicyCaches();
    return res.json(updated[0]);
  } catch (err) {
    console.error('[domaines.setVisible] failed', err);
    return res.status(500).json({ message: "Erreur lors de la mise à jour de l'affichage" });
  }
};

/** Compte le nombre de domaines actuellement actifs et visibles à la connexion (cache 30s). */
export async function countVisibleActiveDomaines(): Promise<number> {
  const cached = visibleActiveDomainesCache.get('count');
  if (cached !== undefined) return cached;
  await ensureDomaineVisibilityColumn();
  const [{ value }] = await db
    .select({ value: count() })
    .from(domaines)
    .where(and(eq(domaines.isActive, true), eq(domaines.isVisible, true)));
  const total = Number(value || 0);
  visibleActiveDomainesCache.set('count', total);
  return total;
}

const canonicalDomainFamily = (name?: string | null, slug?: string | null): string => {
  const text = `${String(name || '')} ${String(slug || '')}`.toLowerCase();
  if (text.includes('chasse') || text.includes('faune')) return 'CHASSE';
  if (text.includes('produit') || text.includes('forestier')) return 'PRODUITS_FORESTIERS';
  if (text.includes('reboisement') || text.includes('pepini')) return 'REBOISEMENT';
  if (text.includes('alerte')) return 'ALERTE';
  if (text.includes('cites')) return 'CITES';
  return String(name || slug || '').trim().toUpperCase().replace(/\s+/g, '_');
};

/** Vérifie en base si l'auto-inscription publique est autorisée pour un domaine et un canal donnés. */
export async function isDomainSelfRegistrationAllowed(
  domainIdentifier?: string | null,
  channel: ClientChannel = 'web'
): Promise<{ allowed: boolean; reason?: 'DOMAIN_INACTIVE' | 'SELF_REGISTRATION_DISABLED'; domaineName?: string }> {
  await ensureDomaineVisibilityColumn();
  const rows = await db.select().from(domaines);
  if (!rows || rows.length === 0) {
    return { allowed: true };
  }

  const targetRaw = String(domainIdentifier || 'CHASSE').trim();
  const targetNorm = targetRaw.toLowerCase().replace(/[\s-]+/g, '_');
  const targetFamily = canonicalDomainFamily(targetRaw, targetRaw);

  const matched =
    rows.find(
      (r) =>
        r.nomDomaine.trim().toLowerCase() === targetRaw.toLowerCase() ||
        r.codeSlug.trim().toLowerCase().replace(/[\s-]+/g, '_') === targetNorm
    ) ||
    rows.find((r) => canonicalDomainFamily(r.nomDomaine, r.codeSlug) === targetFamily) ||
    // Sécurité: si une valeur de domaine arbitraire est fournie, appliquer la politique du domaine CHASSE (domaine attribué par défaut à /register)
    rows.find((r) => canonicalDomainFamily(r.nomDomaine, r.codeSlug) === 'CHASSE');

  if (!matched) {
    return { allowed: true };
  }

  if (!matched.isActive) {
    return { allowed: false, reason: 'DOMAIN_INACTIVE', domaineName: matched.nomDomaine };
  }

  const allowedForChannel =
    channel === 'desktop'
      ? (matched.allowSelfRegistrationDesktop ?? matched.allowSelfRegistration) !== false
      : channel === 'apk'
        ? (matched.allowSelfRegistrationApk ?? matched.allowSelfRegistration) !== false
        : matched.allowSelfRegistration !== false;

  if (!allowedForChannel) {
    return { allowed: false, reason: 'SELF_REGISTRATION_DISABLED', domaineName: matched.nomDomaine };
  }

  return { allowed: true, domaineName: matched.nomDomaine };
}

export const setDomaineSelfRegistration = async (req: Request, res: Response) => {
  try {
    await ensureDomaineVisibilityColumn();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID de domaine invalide' });
    }
    const enabledParam = String(req.params.enabled);
    const allowSelfRegistration = enabledParam === 'true' || enabledParam === '1';

    const [existing] = await db.select().from(domaines).where(eq(domaines.id, id)).limit(1);
    if (!existing) return res.status(404).json({ message: 'Domaine introuvable' });

    if (allowSelfRegistration && !existing.isActive) {
      return res.status(400).json({
        message: "Un domaine inactif ne peut pas autoriser l'auto-inscription. Activez d'abord son statut.",
      });
    }

    const updated = await db
      .update(domaines)
      .set({
        allowSelfRegistration,
        allowSelfRegistrationDesktop: allowSelfRegistration,
        allowSelfRegistrationApk: allowSelfRegistration,
      } as any)
      .where(eq(domaines.id, id))
      .returning();
    clearDomainesPolicyCaches();
    return res.json(updated[0]);
  } catch (err) {
    console.error('[domaines.setSelfRegistration] failed', err);
    return res.status(500).json({ message: "Erreur lors de la mise à jour de l'auto-inscription" });
  }
};

export const setDomaineSelfRegistrationChannels = async (req: Request, res: Response) => {
  try {
    await ensureDomaineVisibilityColumn();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID de domaine invalide' });
    }
    const parsed = featureChannelsPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Paramètres de canaux invalides', errors: parsed.error.issues });
    }

    const [existing] = await db.select().from(domaines).where(eq(domaines.id, id)).limit(1);
    if (!existing) return res.status(404).json({ message: 'Domaine introuvable' });

    const wantsEnable = parsed.data.web === true || parsed.data.desktop === true || parsed.data.apk === true;
    if (wantsEnable && !existing.isActive) {
      return res.status(400).json({
        message: "Un domaine inactif ne peut pas autoriser l'auto-inscription. Activez d'abord son statut.",
      });
    }

    const patch: Record<string, boolean> = {};
    if (parsed.data.web !== undefined) patch.allowSelfRegistration = parsed.data.web;
    if (parsed.data.desktop !== undefined) patch.allowSelfRegistrationDesktop = parsed.data.desktop;
    if (parsed.data.apk !== undefined) patch.allowSelfRegistrationApk = parsed.data.apk;

    const updated = await db
      .update(domaines)
      .set(patch as any)
      .where(eq(domaines.id, id))
      .returning();
    clearDomainesPolicyCaches();
    return res.json(updated[0]);
  } catch (err) {
    console.error('[domaines.setSelfRegistrationChannels] failed', err);
    return res.status(500).json({ message: "Erreur lors de la mise à jour des canaux d'auto-inscription" });
  }
};

/** Vérifie en base si la réinitialisation de mot de passe ("Mot de passe oublié") est autorisée pour un domaine et un canal donnés. */
export async function isDomainPasswordResetAllowed(
  domainIdentifier?: string | null,
  channel: ClientChannel = 'web'
): Promise<{ allowed: boolean; reason?: 'DOMAIN_INACTIVE' | 'PASSWORD_RESET_DISABLED'; domaineName?: string }> {
  await ensureDomaineVisibilityColumn();
  const rows = await db.select().from(domaines);
  if (!rows || rows.length === 0) {
    return { allowed: true };
  }

  const targetRaw = String(domainIdentifier || 'CHASSE').trim();
  const targetNorm = targetRaw.toLowerCase().replace(/[\s-]+/g, '_');
  const targetFamily = canonicalDomainFamily(targetRaw, targetRaw);

  const matched =
    rows.find(
      (r) =>
        r.nomDomaine.trim().toLowerCase() === targetRaw.toLowerCase() ||
        r.codeSlug.trim().toLowerCase().replace(/[\s-]+/g, '_') === targetNorm
    ) ||
    rows.find((r) => canonicalDomainFamily(r.nomDomaine, r.codeSlug) === targetFamily);

  // Pour le portail SYSTEM (ou un domaine sans ligne dédiée), autorisé par défaut sauf si explicitement configuré et désactivé.
  if (!matched) {
    return { allowed: true };
  }

  if (!matched.isActive) {
    return { allowed: false, reason: 'DOMAIN_INACTIVE', domaineName: matched.nomDomaine };
  }

  const allowedForChannel =
    channel === 'desktop'
      ? (matched.allowPasswordResetDesktop ?? matched.allowPasswordReset) !== false
      : channel === 'apk'
        ? (matched.allowPasswordResetApk ?? matched.allowPasswordReset) !== false
        : matched.allowPasswordReset !== false;

  if (!allowedForChannel) {
    return { allowed: false, reason: 'PASSWORD_RESET_DISABLED', domaineName: matched.nomDomaine };
  }

  return { allowed: true, domaineName: matched.nomDomaine };
}

export const setDomainePasswordReset = async (req: Request, res: Response) => {
  try {
    await ensureDomaineVisibilityColumn();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID de domaine invalide' });
    }
    const enabledParam = String(req.params.enabled);
    const allowPasswordReset = enabledParam === 'true' || enabledParam === '1';

    const [existing] = await db.select().from(domaines).where(eq(domaines.id, id)).limit(1);
    if (!existing) return res.status(404).json({ message: 'Domaine introuvable' });

    if (allowPasswordReset && !existing.isActive) {
      return res.status(400).json({
        message: "Un domaine inactif ne peut pas autoriser la réinitialisation de mot de passe. Activez d'abord son statut.",
      });
    }

    const updated = await db
      .update(domaines)
      .set({
        allowPasswordReset,
        allowPasswordResetDesktop: allowPasswordReset,
        allowPasswordResetApk: allowPasswordReset,
      } as any)
      .where(eq(domaines.id, id))
      .returning();
    clearDomainesPolicyCaches();
    return res.json(updated[0]);
  } catch (err) {
    console.error('[domaines.setPasswordReset] failed', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour de la réinitialisation de mot de passe' });
  }
};

export const setDomainePasswordResetChannels = async (req: Request, res: Response) => {
  try {
    await ensureDomaineVisibilityColumn();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID de domaine invalide' });
    }
    const parsed = featureChannelsPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Paramètres de canaux invalides', errors: parsed.error.issues });
    }

    const [existing] = await db.select().from(domaines).where(eq(domaines.id, id)).limit(1);
    if (!existing) return res.status(404).json({ message: 'Domaine introuvable' });

    const wantsEnable = parsed.data.web === true || parsed.data.desktop === true || parsed.data.apk === true;
    if (wantsEnable && !existing.isActive) {
      return res.status(400).json({
        message: "Un domaine inactif ne peut pas autoriser la réinitialisation de mot de passe. Activez d'abord son statut.",
      });
    }

    const patch: Record<string, boolean> = {};
    if (parsed.data.web !== undefined) patch.allowPasswordReset = parsed.data.web;
    if (parsed.data.desktop !== undefined) patch.allowPasswordResetDesktop = parsed.data.desktop;
    if (parsed.data.apk !== undefined) patch.allowPasswordResetApk = parsed.data.apk;

    const updated = await db
      .update(domaines)
      .set(patch as any)
      .where(eq(domaines.id, id))
      .returning();
    clearDomainesPolicyCaches();
    return res.json(updated[0]);
  } catch (err) {
    console.error('[domaines.setPasswordResetChannels] failed', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour des canaux de réinitialisation' });
  }
};

/**
 * Vérifie en base (avec cache TTL 15s) si un canal client ('web' | 'desktop' | 'apk')
 * est autorisé à se connecter pour un domaine donné.
 * En cas d'absence de domaine correspondant, reste rétrocompatible (allowed: true).
 */
export async function isDomainChannelAllowed(
  domainIdentifier: string | null | undefined,
  channel: ClientChannel
): Promise<{ allowed: boolean; reason?: 'DOMAIN_INACTIVE' | 'CHANNEL_DISABLED'; domaineName?: string }> {
  const targetRaw = String(domainIdentifier || '').trim();
  const cacheKey = `${targetRaw.toUpperCase() || '__ANY__'}::${channel}`;
  const cached = domainChannelPolicyCache.get(cacheKey);
  if (cached !== undefined) return cached;

  await ensureDomaineVisibilityColumn();
  const rows = await db.select().from(domaines);
  if (!rows || rows.length === 0) {
    const res = { allowed: true };
    domainChannelPolicyCache.set(cacheKey, res);
    return res;
  }

  const readFlag = (row: (typeof rows)[number]): boolean => {
    if (channel === 'web') return row.allowWeb !== false;
    if (channel === 'desktop') return row.allowDesktop !== false;
    return row.allowApk !== false;
  };

  if (!targetRaw) {
    const activeRows = rows.filter((r) => r.isActive !== false);
    if (activeRows.length === 0) {
      const res = { allowed: true };
      domainChannelPolicyCache.set(cacheKey, res);
      return res;
    }
    const anyAllowed = activeRows.some(readFlag);
    const res = anyAllowed
      ? { allowed: true }
      : { allowed: false, reason: 'CHANNEL_DISABLED' as const };
    domainChannelPolicyCache.set(cacheKey, res);
    return res;
  }

  const targetNorm = targetRaw.toLowerCase().replace(/[\s-]+/g, '_');
  const targetFamily = canonicalDomainFamily(targetRaw, targetRaw);

  const matched =
    rows.find(
      (r) =>
        r.nomDomaine.trim().toLowerCase() === targetRaw.toLowerCase() ||
        r.codeSlug.trim().toLowerCase().replace(/[\s-]+/g, '_') === targetNorm
    ) || rows.find((r) => canonicalDomainFamily(r.nomDomaine, r.codeSlug) === targetFamily);

  if (!matched) {
    const res = { allowed: true };
    domainChannelPolicyCache.set(cacheKey, res);
    return res;
  }

  if (!matched.isActive) {
    const res = { allowed: false, reason: 'DOMAIN_INACTIVE' as const, domaineName: matched.nomDomaine };
    domainChannelPolicyCache.set(cacheKey, res);
    return res;
  }

  if (!readFlag(matched)) {
    const res = { allowed: false, reason: 'CHANNEL_DISABLED' as const, domaineName: matched.nomDomaine };
    domainChannelPolicyCache.set(cacheKey, res);
    return res;
  }

  const res = { allowed: true, domaineName: matched.nomDomaine };
  domainChannelPolicyCache.set(cacheKey, res);
  return res;
}

export const setDomaineChannels = async (req: Request, res: Response) => {
  try {
    await ensureDomaineVisibilityColumn();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'ID de domaine invalide' });
    }
    const parsed = channelsPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Paramètres de canaux invalides', errors: parsed.error.issues });
    }

    const [existing] = await db.select().from(domaines).where(eq(domaines.id, id)).limit(1);
    if (!existing) return res.status(404).json({ message: 'Domaine introuvable' });

    const patch: Record<string, boolean> = {};
    if (parsed.data.allowWeb !== undefined) patch.allowWeb = parsed.data.allowWeb;
    if (parsed.data.allowDesktop !== undefined) patch.allowDesktop = parsed.data.allowDesktop;
    if (parsed.data.allowApk !== undefined) patch.allowApk = parsed.data.allowApk;

    const updated = await db
      .update(domaines)
      .set(patch as any)
      .where(eq(domaines.id, id))
      .returning();
    clearDomainesPolicyCaches();
    return res.json(updated[0]);
  } catch (err) {
    console.error('[domaines.setChannels] failed', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour des canaux de connexion' });
  }
};

export const setAllDomainesChannels = async (req: Request, res: Response) => {
  try {
    await ensureDomaineVisibilityColumn();
    const parsed = channelsPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Paramètres de canaux invalides', errors: parsed.error.issues });
    }

    const patch: Record<string, boolean> = {};
    if (parsed.data.allowWeb !== undefined) patch.allowWeb = parsed.data.allowWeb;
    if (parsed.data.allowDesktop !== undefined) patch.allowDesktop = parsed.data.allowDesktop;
    if (parsed.data.allowApk !== undefined) patch.allowApk = parsed.data.allowApk;

    const updated = await db
      .update(domaines)
      .set(patch as any)
      .where(eq(domaines.isActive, true))
      .returning();
    clearDomainesPolicyCaches();
    return res.json({ updatedCount: updated.length, domaines: updated });
  } catch (err) {
    console.error('[domaines.setAllChannels] failed', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour globale des canaux de connexion' });
  }
};

export const deleteDomaine = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!id || !Number.isFinite(id)) return res.status(400).json({ message: 'ID invalide' });

    const [{ value: affectationsCount }] = await db
      .select({ value: count() })
      .from(affectations)
      .where(eq(affectations.domaineId, id));

    const [{ value: userDomainsCount }] = await db
      .select({ value: count() })
      .from(userDomains)
      .where(eq(userDomains.domaineId, id));

    const totalRefs = Number(affectationsCount || 0) + Number(userDomainsCount || 0);
    if (totalRefs > 0) {
      return res.status(409).json({
        message: 'Suppression impossible: domaine utilisé ailleurs.',
        references: {
          affectations: Number(affectationsCount || 0),
          userDomains: Number(userDomainsCount || 0),
        },
      });
    }

    const deleted = await db.delete(domaines).where(eq(domaines.id, id)).returning();
    if (!deleted?.[0]) return res.status(404).json({ message: 'Domaine introuvable' });
    clearDomainesPolicyCaches();
    return res.json(deleted[0]);
  } catch (err: any) {
    console.error('[domaines.delete] failed', err);
    if (String(err?.message || '').toLowerCase().includes('foreign') || err?.code === '23503') {
      return res.status(409).json({ message: 'Suppression impossible: domaine utilisé ailleurs.' });
    }
    return res.status(500).json({ message: 'Erreur lors de la suppression du domaine' });
  }
};

// GET /api/domaines/reset-data-types - Liste les types de données réinitialisables par domaine
export const getResetDataTypes = async (_req: Request, res: Response) => {
  try {
    const result = Object.values(resetDataTypes).map((d) => ({
      value: d.value,
      label: d.label,
      tables: d.tables,
    }));
    return res.json(result);
  } catch (err) {
    console.error('[domaines.resetDataTypes] failed', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des types de données' });
  }
};

// POST /api/domaines/reset-stats - Réinitialise les données statistiques d'un domaine
export const resetDomaineStats = async (req: Request, res: Response) => {
  try {
    const { domaine, tableName } = req.body || {};

    if (!domaine || !tableName) {
      return res.status(400).json({ message: 'domaine et tableName sont requis' });
    }

    const domaineConfig = resetDataTypes[String(domaine).toUpperCase()];
    if (!domaineConfig) {
      return res.status(400).json({ message: `Domaine "${domaine}" non reconnu` });
    }

    const tableConfig = domaineConfig.tables.find((t) => t.tableName === tableName);
    if (!tableConfig) {
      return res.status(400).json({ message: `Table "${tableName}" non valide pour le domaine "${domaine}"` });
    }

    // Ordre de suppression pour respecter les contraintes de clés étrangères
    const deleteOrder: Record<string, string[]> = {
      permits: ['hunted_species', 'hunting_reports', 'permit_requests', 'taxes', 'permits'],
      taxes: ['taxes'],
      hunters: ['hunted_species', 'hunting_reports', 'guide_hunter_associations', 'permit_requests', 'taxes', 'permits', 'hunters'],
      hunting_reports: ['hunted_species', 'hunting_reports'],
      hunted_species: ['hunted_species'],
      permit_requests: ['permit_requests'],
      guide_hunter_associations: ['guide_hunter_associations'],
      history: ['history'],
      reforestation_reports: ['reforestation_production_data', 'reforestation_plants_data', 'reforestation_species_data', 'reforestation_field_data', 'reforestation_reports'],
      reforestation_production_data: ['reforestation_production_data'],
      reforestation_plants_data: ['reforestation_plants_data'],
      reforestation_species_data: ['reforestation_species_data'],
      reforestation_field_data: ['reforestation_field_data'],
      alerts: ['notifications', 'alerts'],
      notifications: ['notifications'],
    };

    const deletedCounts: Record<string, number> = {};

    // Traitements ciblés CITES (suppressions filtrées sans jamais toucher les autres domaines)
    if (tableName === 'cites_events_controls') {
      const delRes: any = await db.execute(sql`
        WITH deleted AS (
          DELETE FROM cites_events
          WHERE event_type IN ('BORDER_ENDORSED_CASE_14', 'PUBLIC_QR_VERIFIED')
          RETURNING 1
        )
        SELECT COUNT(*)::int AS cnt FROM deleted
      `);
      const row = Array.isArray(delRes) ? delRes[0] : (delRes?.rows?.[0] ?? delRes?.[0]);
      deletedCounts[tableName] = row?.cnt ?? 0;
      console.log(`[reset-stats] Domaine=${domaine}, table=${tableName}, deleted=`, deletedCounts);
      return res.json({ ok: true, domaine, tableName, deleted: deletedCounts });
    }

    if (tableName === 'cites_events_applicant') {
      const delRes: any = await db.execute(sql`
        WITH deleted AS (
          DELETE FROM cites_events
          WHERE event_type NOT IN ('BORDER_ENDORSED_CASE_14', 'PUBLIC_QR_VERIFIED', 'SETTINGS_UPDATED', 'PDF_TEMPLATE_UPDATED', 'PDF_TEMPLATE_RESTORED')
          RETURNING 1
        )
        SELECT COUNT(*)::int AS cnt FROM deleted
      `);
      const row = Array.isArray(delRes) ? delRes[0] : (delRes?.rows?.[0] ?? delRes?.[0]);
      deletedCounts[tableName] = row?.cnt ?? 0;
      console.log(`[reset-stats] Domaine=${domaine}, table=${tableName}, deleted=`, deletedCounts);
      return res.json({ ok: true, domaine, tableName, deleted: deletedCounts });
    }

    if (tableName === 'cites_messages') {
      const delRes: any = await db.execute(sql`
        WITH deleted AS (
          DELETE FROM messages
          WHERE domaine_id IN (
            SELECT id FROM domaines WHERE UPPER(code_slug) = 'CITES' OR UPPER(nom_domaine) = 'CITES'
          )
          RETURNING 1
        )
        SELECT COUNT(*)::int AS cnt FROM deleted
      `);
      const row = Array.isArray(delRes) ? delRes[0] : (delRes?.rows?.[0] ?? delRes?.[0]);
      deletedCounts[tableName] = row?.cnt ?? 0;
      console.log(`[reset-stats] Domaine=${domaine}, table=${tableName}, deleted=`, deletedCounts);
      return res.json({ ok: true, domaine, tableName, deleted: deletedCounts });
    }

    const tablesToDelete = deleteOrder[tableName] || [tableName];

    for (const tbl of tablesToDelete) {
      try {
        const countResult: any = await db.execute(sql`SELECT COUNT(*)::int as cnt FROM ${sql.identifier(tbl)}`);
        const row = Array.isArray(countResult) ? countResult[0] : (countResult?.rows?.[0] ?? countResult?.[0]);
        const cnt = row?.cnt ?? 0;
        await db.execute(sql`TRUNCATE TABLE ${sql.identifier(tbl)} CASCADE`);
        deletedCounts[tbl] = cnt;
      } catch (tblErr: any) {
        console.warn(`[reset-stats] TRUNCATE ${tbl} failed:`, tblErr?.message);
        deletedCounts[tbl] = -1;
      }
    }

    console.log(`[reset-stats] Domaine=${domaine}, table=${tableName}, deleted=`, deletedCounts);
    return res.json({ ok: true, domaine, tableName, deleted: deletedCounts });
  } catch (err) {
    console.error('[domaines.resetStats] failed', err);
    return res.status(500).json({ message: 'Erreur lors de la réinitialisation des statistiques' });
  }
};

const ACTION_MODES = ['enabled', 'disabled', 'hidden'] as const;
const TARGET_TYPES = ['ALL', 'ROLE', 'USER'] as const;

const exportRulePayloadSchema = z.object({
  domainCode: z.string().trim().min(1).default('ALL'),
  pageKey: z.string().trim().min(1).default('ALL'),
  targetType: z.enum(TARGET_TYPES).default('ALL'),
  targetRole: z.string().trim().nullable().optional(),
  targetUserId: z.coerce.number().int().positive().nullable().optional(),
  exportCsvMode: z.enum(ACTION_MODES).default('enabled'),
  printMode: z.enum(ACTION_MODES).default('enabled'),
  isActive: z.boolean().optional().default(true),
});

/** GET /api/domaines/action-policies/me - Règles actives applicables à l'utilisateur connecté */
export const getMyActionPolicies = async (req: Request, res: Response) => {
  try {
    await ensureExportActionRulesTable();
    const currentUser = (req as any).user || {};
    const userId = Number(currentUser.id || 0);
    const isSuperAdmin = Boolean(currentUser.isSuperAdmin);

    if (isSuperAdmin || !userId) {
      return res.json({
        isSuperAdmin,
        userId,
        roles: [],
        rules: [],
      });
    }

    // Résoudre tous les rôles métiers / profils effectifs (admin, agent, sub-agent, cadre, hunting-guide, amodiataire, hunter)
    const rolesSet = new Set<string>();
    const baseRole = String(currentUser.role || '').toLowerCase().trim();
    if (baseRole) rolesSet.add(baseRole);
    if (['brigade', 'triage', 'poste-control', 'sous-secteur'].includes(baseRole)) {
      rolesSet.add('sub-agent');
    }

    const userMetaRes = await pg.query(
      `SELECT
         u.role::text AS role,
         u.hunter_id AS hunter_id,
         hu.category AS hunter_category,
         rm.territorial_scope AS role_metier_scope,
         rm.pilotage_domains AS role_metier_pilotage,
         EXISTS (
           SELECT 1
           FROM agents ag2
           JOIN affectations af ON af.agent_id = ag2.id_agent AND af.active = true
           JOIN roles_metier rm2 ON rm2.id = af.role_metier_id
           WHERE ag2.user_id = u.id
             AND (rm2.territorial_scope IS NOT NULL OR jsonb_array_length(COALESCE(rm2.pilotage_domains, '[]'::jsonb)) > 0)
         ) AS has_affectation_pilotage
       FROM users u
       LEFT JOIN hunters hu ON hu.id = u.hunter_id
       LEFT JOIN agents ag ON ag.user_id = u.id
       LEFT JOIN roles_metier rm ON rm.id = ag.role_metier_id
       WHERE u.id = $1
       LIMIT 1`,
      [userId]
    );
    const meta = userMetaRes.rows?.[0];
    if (meta?.role) rolesSet.add(String(meta.role).toLowerCase().trim());

    const isCadre =
      Boolean(currentUser.territorialScope) ||
      (Array.isArray(currentUser.pilotageDomains) && currentUser.pilotageDomains.length > 0) ||
      Boolean(meta?.role_metier_scope) ||
      (Array.isArray(meta?.role_metier_pilotage) && meta.role_metier_pilotage.length > 0) ||
      Boolean(meta?.has_affectation_pilotage);
    if (isCadre) rolesSet.add('cadre');

    const hunterCat = String(meta?.hunter_category || '').toLowerCase();
    if (hunterCat.includes('amodiataire')) {
      rolesSet.add('amodiataire');
    }

    const effectiveRoles = Array.from(rolesSet);
    const { rows } = await pg.query(
      `SELECT
         r.id,
         r.domain_code AS "domainCode",
         r.page_key AS "pageKey",
         r.target_type AS "targetType",
         r.target_role AS "targetRole",
         r.target_user_id AS "targetUserId",
         r.export_csv_mode AS "exportCsvMode",
         r.print_mode AS "printMode",
         r.is_active AS "isActive",
         r.updated_at AS "updatedAt"
       FROM export_action_rules r
       WHERE r.is_active = true
         AND (
           r.target_type = 'ALL'
           OR (r.target_type = 'USER' AND r.target_user_id = $1)
           OR (r.target_type = 'ROLE' AND LOWER(COALESCE(r.target_role, '')) = ANY($2::text[]))
         )
       ORDER BY r.updated_at DESC, r.id DESC`,
      [userId, effectiveRoles]
    );

    return res.json({
      isSuperAdmin: false,
      userId,
      roles: effectiveRoles,
      rules: rows || [],
    });
  } catch (err) {
    console.error('[domaines.getMyActionPolicies] failed', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des politiques actions' });
  }
};

/** GET /api/domaines/action-policies - Liste complète pour le Super-Administrateur */
export const listExportActionRules = async (_req: Request, res: Response) => {
  try {
    await ensureExportActionRulesTable();
    const { rows } = await pg.query(`
      SELECT
        r.id,
        r.domain_code AS "domainCode",
        r.page_key AS "pageKey",
        r.target_type AS "targetType",
        r.target_role AS "targetRole",
        r.target_user_id AS "targetUserId",
        r.export_csv_mode AS "exportCsvMode",
        r.print_mode AS "printMode",
        r.is_active AS "isActive",
        r.created_at AS "createdAt",
        r.updated_at AS "updatedAt",
        NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), '') AS "targetUserName",
        u.username AS "targetUsername",
        u.role::text AS "targetUserBaseRole"
      FROM export_action_rules r
      LEFT JOIN users u ON u.id = r.target_user_id
      ORDER BY r.updated_at DESC, r.id DESC
    `);
    return res.json(rows || []);
  } catch (err) {
    console.error('[domaines.listExportActionRules] failed', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des règles' });
  }
};

/** GET /api/domaines/action-policies/users - Utilisateurs ciblables par le SuperAdmin */
export const listActionPolicyUsers = async (_req: Request, res: Response) => {
  try {
    const { rows } = await pg.query(`
      SELECT
        u.id,
        u.username,
        NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), '') AS "fullName",
        u.role::text AS "role",
        u.service_location AS "serviceLocation",
        u.region,
        u.departement,
        hu.category AS "hunterCategory",
        rm.label_fr AS "roleMetierLabel",
        (rm.territorial_scope IS NOT NULL OR jsonb_array_length(COALESCE(rm.pilotage_domains, '[]'::jsonb)) > 0) AS "isCadre"
      FROM users u
      LEFT JOIN hunters hu ON hu.id = u.hunter_id
      LEFT JOIN agents ag ON ag.user_id = u.id
      LEFT JOIN roles_metier rm ON rm.id = ag.role_metier_id
      LEFT JOIN super_admins sa ON sa.user_id = u.id
      WHERE COALESCE(u.is_super_admin, false) = false
        AND sa.user_id IS NULL
      ORDER BY u.first_name ASC NULLS LAST, u.last_name ASC NULLS LAST, u.username ASC
      LIMIT 1000
    `);
    return res.json(rows || []);
  } catch (err) {
    console.error('[domaines.listActionPolicyUsers] failed', err);
    return res.status(500).json({ message: 'Erreur lors du chargement des utilisateurs' });
  }
};

/** POST /api/domaines/action-policies - Créer ou mettre à jour une règle */
export const upsertExportActionRule = async (req: Request, res: Response) => {
  try {
    await ensureExportActionRulesTable();
    const parsed = exportRulePayloadSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Paramètres de règle invalides', details: parsed.error.flatten() });
    }

    const v = parsed.data;
    const domainCode = v.domainCode.toUpperCase() === 'ALL' ? 'ALL' : v.domainCode.toUpperCase().trim();
    const pageKey = v.pageKey.toUpperCase() === 'ALL' ? 'ALL' : v.pageKey.trim();
    const targetType = v.targetType;
    const targetRole = targetType === 'ROLE' ? (v.targetRole || '').toLowerCase().trim() || null : null;
    const targetUserId = targetType === 'USER' ? (v.targetUserId || null) : null;

    if (targetType === 'ROLE' && !targetRole) {
      return res.status(400).json({ message: 'Veuillez sélectionner un profil / rôle cible.' });
    }
    if (targetType === 'USER' && !targetUserId) {
      return res.status(400).json({ message: 'Veuillez sélectionner un utilisateur cible.' });
    }

    const adminUserId = Number((req as any).user?.id || 0) || null;

    // Vérifier s'il existe déjà une règle identique sur le même périmètre + cible
    const existingRes = await pg.query(
      `SELECT id FROM export_action_rules
       WHERE UPPER(domain_code) = $1
         AND page_key = $2
         AND target_type = $3
         AND COALESCE(LOWER(target_role), '') = COALESCE($4, '')
         AND COALESCE(target_user_id, 0) = COALESCE($5, 0)
       LIMIT 1`,
      [domainCode, pageKey, targetType, targetRole || '', targetUserId || 0]
    );

    if (existingRes.rows.length > 0) {
      const existingId = existingRes.rows[0].id;
      const updated = await db
        .update(exportActionRules)
        .set({
          exportCsvMode: v.exportCsvMode,
          printMode: v.printMode,
          isActive: v.isActive,
          updatedByUserId: adminUserId,
          updatedAt: new Date(),
        })
        .where(eq(exportActionRules.id, existingId))
        .returning();
      return res.json(updated[0]);
    }

    const inserted = await db
      .insert(exportActionRules)
      .values({
        domainCode,
        pageKey,
        targetType,
        targetRole,
        targetUserId,
        exportCsvMode: v.exportCsvMode,
        printMode: v.printMode,
        isActive: v.isActive,
        updatedByUserId: adminUserId,
      })
      .returning();

    return res.status(201).json(inserted[0]);
  } catch (err) {
    console.error('[domaines.upsertExportActionRule] failed', err);
    return res.status(500).json({ message: 'Erreur lors de la sauvegarde de la règle' });
  }
};

/** PATCH /api/domaines/action-policies/:ruleId */
export const updateExportActionRule = async (req: Request, res: Response) => {
  try {
    await ensureExportActionRulesTable();
    const ruleId = Number(req.params.ruleId);
    if (!Number.isInteger(ruleId) || ruleId <= 0) {
      return res.status(400).json({ message: 'ID de règle invalide' });
    }

    const patchSchema = z.object({
      exportCsvMode: z.enum(ACTION_MODES).optional(),
      printMode: z.enum(ACTION_MODES).optional(),
      isActive: z.boolean().optional(),
    });
    const parsed = patchSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Paramètres invalides' });
    }

    const updateSet: Record<string, any> = {
      updatedAt: new Date(),
      updatedByUserId: Number((req as any).user?.id || 0) || null,
    };
    if (parsed.data.exportCsvMode !== undefined) updateSet.exportCsvMode = parsed.data.exportCsvMode;
    if (parsed.data.printMode !== undefined) updateSet.printMode = parsed.data.printMode;
    if (parsed.data.isActive !== undefined) updateSet.isActive = parsed.data.isActive;

    const updated = await db
      .update(exportActionRules)
      .set(updateSet)
      .where(eq(exportActionRules.id, ruleId))
      .returning();

    if (!updated[0]) return res.status(404).json({ message: 'Règle introuvable' });
    return res.json(updated[0]);
  } catch (err) {
    console.error('[domaines.updateExportActionRule] failed', err);
    return res.status(500).json({ message: 'Erreur lors de la mise à jour de la règle' });
  }
};

/** DELETE /api/domaines/action-policies/:ruleId */
export const deleteExportActionRule = async (req: Request, res: Response) => {
  try {
    await ensureExportActionRulesTable();
    const ruleId = Number(req.params.ruleId);
    if (!Number.isInteger(ruleId) || ruleId <= 0) {
      return res.status(400).json({ message: 'ID de règle invalide' });
    }
    const deleted = await db
      .delete(exportActionRules)
      .where(eq(exportActionRules.id, ruleId))
      .returning();
    if (!deleted[0]) return res.status(404).json({ message: 'Règle introuvable' });
    return res.json({ ok: true, id: ruleId });
  } catch (err) {
    console.error('[domaines.deleteExportActionRule] failed', err);
    return res.status(500).json({ message: 'Erreur lors de la suppression de la règle' });
  }
};
