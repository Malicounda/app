import crypto from 'crypto';
import { sql } from 'drizzle-orm';
import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import { z } from 'zod';
import { db } from '../db.js';
import { comparePassword } from '../lib/passwordHash.js';
import { analyzePhotoBufferWithAi } from '../lib/speciesAiService.js';
import {
  guessMimeFromFilename,
  persistMessageAttachment,
  readMessageAttachment,
} from '../lib/messageAttachmentStorage.js';
import { resolveStoredBinary } from '../lib/objectStorage.js';
import { resolveSpeciesPhotoBinary } from '../lib/speciesPhotoFallback.js';
import { invalidateProtectedZonesCache } from '../controllers/protectedZones.controller.js';
import { freezeCampaignToArchive } from './archives.routes.js';
import { storage } from '../storage.js';
import { isAdmin, isAuthenticated } from './middlewares/auth.middleware.js';
import {
  DEFAULT_CARNET_DESIGN_CONFIG,
  sanitizeCarnetDesignConfig,
  type CarnetDesignConfig,
} from '../../shared/carnetDesign.js';
import {
  CITES_OTP_ANIMATION_IDS,
  DEFAULT_OTP_DIALOG_DESIGN_CONFIG,
  sanitizeOtpDialogDesignConfig,
  type CitesOtpAnimationStyle,
  type OtpDialogDesignConfig,
} from '../../shared/cites.js';
import {
  DEFAULT_MAP_SYSTEM_MENU_ITEMS,
  DEFAULT_PROTECTED_ZONE_TYPES,
  mergeMapSystemMenuItems,
  sanitizeHexColor,
  sanitizeIconType,
  sanitizeIconValue,
  sanitizePlacement,
} from '../../shared/mapMenuConfig.js';

const router = Router();

const mapIconUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 1024 * 1024 }, // 1 Mo max pour une icône
});

let modularMapSchemaPromise: Promise<void> | null = null;
async function ensureModularMapMenuSchema(): Promise<void> {
  if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return;
  if (!modularMapSchemaPromise) {
    modularMapSchemaPromise = (async () => {
      await db.execute(sql`
        ALTER TABLE zone_types
          ADD COLUMN IF NOT EXISTS icon_type TEXT NOT NULL DEFAULT 'builtin',
          ADD COLUMN IF NOT EXISTS icon_value TEXT,
          ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS show_in_map_menu BOOLEAN NOT NULL DEFAULT TRUE
      `);
      await db.execute(sql`
        UPDATE zone_types SET icon_type = 'builtin', icon_value = 'crosshairs', sort_order = 1 WHERE LOWER(key) = 'zic' AND icon_value IS NULL
      `);
      await db.execute(sql`
        UPDATE zone_types SET icon_type = 'builtin', icon_value = 'crosshairs', sort_order = 2 WHERE LOWER(key) = 'amodiee' AND icon_value IS NULL
      `);
      await db.execute(sql`
        UPDATE zone_types SET icon_type = 'builtin', icon_value = 'paw', sort_order = 3 WHERE LOWER(key) = 'parc_visite' AND icon_value IS NULL
      `);
      await db.execute(sql`
        UPDATE zone_types SET icon_type = 'builtin', icon_value = 'bullseye', sort_order = 4 WHERE LOWER(key) = 'regulation' AND icon_value IS NULL
      `);
      await db.execute(sql`
        ALTER TABLE protected_zone_types
          ADD COLUMN IF NOT EXISTS color TEXT NOT NULL DEFAULT '#065f46',
          ADD COLUMN IF NOT EXISTS icon_type TEXT NOT NULL DEFAULT 'builtin',
          ADD COLUMN IF NOT EXISTS icon_value TEXT,
          ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS show_in_map_menu BOOLEAN NOT NULL DEFAULT TRUE,
          ADD COLUMN IF NOT EXISTS placement TEXT NOT NULL DEFAULT 'submenu'
      `);
    })().catch((err) => {
      modularMapSchemaPromise = null;
      console.warn('[settings] ensureModularMapMenuSchema warning:', err);
    });
  }
  await modularMapSchemaPromise;
}

/** Normalise les retours Drizzle / postgres-js (tableau direct ou `{ rows }`). */
function extractRows<T = any>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (result && Array.isArray((result as any).rows)) return (result as any).rows as T[];
  return [];
}

/** Synchronise une espèce vers `taxe_especes` sans duplication entre POST et PUT. */
async function syncSpeciesTaxRow(especeId: number, isTaxable: boolean): Promise<void> {
  if (!Number.isFinite(especeId) || especeId <= 0) return;
  if (isTaxable) {
    const existingRows = extractRows(
      await db.execute(sql`SELECT id FROM taxe_especes WHERE espece_id = ${especeId} LIMIT 1`)
    );
    if (existingRows.length > 0) {
      await db.execute(sql`
        UPDATE taxe_especes SET taxable = true, updated_at = CURRENT_TIMESTAMP WHERE espece_id = ${especeId}
      `);
    } else {
      await db.execute(sql`
        INSERT INTO taxe_especes (espece_id, prix_xof, taxable) VALUES (${especeId}, 0, true)
      `);
    }
  } else {
    await db.execute(sql`
      UPDATE taxe_especes SET taxable = false, updated_at = CURRENT_TIMESTAMP WHERE espece_id = ${especeId}
    `);
  }
}

// ============ ESPÈCES ET TAXES D'ABATTAGE ============

// Route pour récupérer toutes les espèces
router.get('/species', isAuthenticated, async (req, res) => {
  try {
    const includePhotos = String(req.query?.includePhotos ?? 'true').toLowerCase() !== 'false';
    const species = includePhotos
      ? await db.execute(sql`
          SELECT
            id, nom, nom_scientifique,
            groupe, statut_protection, chassable,
            COALESCE(taxable, chassable) AS taxable,
            quota, cites_annexe,
            photo_url, photo_data, photo_mime, photo_name,
            (photo_data IS NOT NULL OR photo_url IS NOT NULL) AS has_photo,
            (chassable OR taxable) AS is_active,
            created_at, updated_at
          FROM especes
          ORDER BY nom ASC
        `)
      : await db.execute(sql`
          SELECT
            id, nom, nom_scientifique,
            groupe, statut_protection, chassable,
            COALESCE(taxable, chassable) AS taxable,
            quota, cites_annexe,
            photo_url, photo_mime, photo_name,
            (photo_data IS NOT NULL OR photo_url IS NOT NULL) AS has_photo,
            (chassable OR taxable) AS is_active,
            created_at, updated_at
          FROM especes
          ORDER BY nom ASC
        `);

    const rows = extractRows(species);
    res.json({ ok: true, data: rows });
  } catch (error) {
    console.error('Error fetching species:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors du chargement des espèces' });
  }
});

// Assistant IA pour suggérer le nom vernaculaire et le nom scientifique à partir d'une photo d'espèce (Admin / SuperAdmin)
const speciesPhotoSuggestSchema = z.object({
  photoDataUrl: z.string().min(20).max(12_000_000),
  hintName: z.string().max(180).optional(),
});

router.post('/species/ai-suggest-photo', isAuthenticated, isAdmin, async (req, res) => {
  try {
    const parsed = speciesPhotoSuggestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Image invalide pour analyse IA.' });
    }
    const rawDataUrl = String(parsed.data.photoDataUrl || '').trim();
    const m = rawDataUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i);
    if (!m) {
      return res.status(400).json({ ok: false, error: 'Format DataURL image attendu.' });
    }
    const imageMime = m[1].toLowerCase();
    const imageBuffer = Buffer.from(m[2], 'base64');
    if (!imageBuffer || imageBuffer.length === 0) {
      return res.status(400).json({ ok: false, error: 'Fichier image vide.' });
    }

    const analysis = await analyzePhotoBufferWithAi(
      imageBuffer,
      imageMime,
      parsed.data.hintName?.trim() || null,
      undefined,
      { skipDuplicateCheck: true }
    );

    return res.json({
      ok: true,
      suggestion: {
        matchStatus: analysis.matchStatus,
        primarySpeciesFr: analysis.primarySpeciesFr,
        primaryScientificName: analysis.primaryScientificName,
        confidencePct: analysis.confidencePct,
        top3: analysis.top3,
        reasoningFr: analysis.reasoningFr,
        invalidCategory: analysis.invalidCategory,
        invalidLabelFr: analysis.invalidLabelFr,
        providerUsed: analysis.providerUsed,
        modelUsed: analysis.modelUsed,
        durationMs: analysis.durationMs,
      },
    });
  } catch (error: any) {
    console.warn('[POST /api/settings/species/ai-suggest-photo]', error?.message || error);
    return res.status(503).json({
      ok: false,
      error: error?.message || "Le service d'identification IA est momentanément indisponible.",
    });
  }
});

// Route légère pour récupérer uniquement la photo d'une espèce à la demande
// ?format=raw renvoie l'image binaire directement (cachable via <img>, ETag + 304)
// Sans ?format=raw, conserve le format JSON historique pour rétrocompatibilité APK
router.get('/species/:id/photo', isAuthenticated, async (req, res) => {
  try {
    const idNum = Number(req.params.id);
    if (!Number.isFinite(idNum) || idNum <= 0) {
      return res.status(400).json({ ok: false, error: 'ID espèce invalide' });
    }

    const result = await db.execute(sql`
      SELECT id, photo_url, photo_data, photo_mime, photo_name, updated_at
      FROM especes
      WHERE id = ${idNum}
      LIMIT 1
    `);

    const rows = extractRows(result);
    if (!rows.length) {
      return res.status(404).json({ ok: false, error: 'Espèce introuvable' });
    }

    const row = rows[0];
    const wantsRaw = String(req.query.format || '').toLowerCase() === 'raw';

    if (wantsRaw) {
      const resolved = await resolveSpeciesPhotoBinary(row);
      if (!resolved) {
        const extUrl = typeof row.photo_url === 'string' ? row.photo_url.trim() : '';
        if (/^https?:\/\//i.test(extUrl)) {
          return res.redirect(302, extUrl);
        }
        return res.status(404).json({ ok: false, error: 'Photo introuvable' });
      }
      const { binary, mime, filename } = resolved;

      const etag = `"sp-${idNum}-${crypto.createHash('sha1').update(binary).digest('hex').slice(0, 16)}"`;
      res.setHeader('ETag', etag);
      const hasVersion = typeof req.query.v === 'string' && req.query.v.trim().length > 0;
      res.setHeader(
        'Cache-Control',
        hasVersion
          ? 'private, max-age=2592000, immutable'
          : 'private, no-cache'
      );
      res.removeHeader('Pragma');
      res.removeHeader('Expires');
      res.removeHeader('Surrogate-Control');

      if (req.headers['if-none-match'] === etag) {
        return res.status(304).end();
      }

      res.setHeader('Content-Type', mime);
      res.setHeader('Content-Length', String(binary.length));
      if (filename) {
        res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
      }
      return res.end(binary);
    }

    res.setHeader('Cache-Control', 'no-store');
    res.removeHeader('Pragma');
    res.removeHeader('Expires');
    res.removeHeader('Surrogate-Control');
    res.json({ ok: true, data: row });
  } catch (error) {
    console.error('Error fetching species photo:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors du chargement de la photo' });
  }
});

// Route pour créer une nouvelle espèce
router.post('/species', isAuthenticated, async (req, res) => {
  try {
    let { nom, nom_scientifique, groupe, statut_protection, chassable, taxable, quota, cites_annexe, photo_url, photo_data, photo_mime, photo_name } = req.body as any;

    // Backward compatibility: accept 'categorie' if 'groupe' is missing
    if (!groupe && req.body && typeof req.body.categorie === 'string') {
      groupe = req.body.categorie;
    }
    // Default fallback to avoid 400 if UI forgot to send it
    if (!groupe || String(groupe).trim() === '') {
      groupe = 'autre';
    }

    if (!nom || String(nom).trim() === '') {
      return res.status(400).json({ ok: false, error: "Le champ 'nom' est requis" });
    }

    const resultRows = extractRows(await db.execute(sql`
      INSERT INTO especes (nom, nom_scientifique, groupe, statut_protection, chassable, taxable, quota, cites_annexe, photo_url, photo_data, photo_mime, photo_name)
      VALUES (${nom}, ${nom_scientifique || null}, ${groupe},
              ${statut_protection || 'Aucun'}, ${chassable !== false}, ${taxable !== false}, ${quota ?? null}, ${cites_annexe || null}, ${photo_url || null},
              ${photo_data || null}, ${photo_mime || null}, ${photo_name || null})
      RETURNING id
    `));

    const newId = Number(resultRows[0]?.id || 0);

    // Auto-sync taxe_especes selon 'taxable'
    try {
      await syncSpeciesTaxRow(newId, taxable !== false);
    } catch (syncErr) {
      console.warn('[species->taxes sync] create failed', syncErr);
    }

    res.json({ ok: true, data: { id: newId } });
  } catch (error) {
    console.error('Error creating species:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la création de l\'espèce' });
  }
});

// Route pour mettre à jour une espèce
router.put('/species/:id', isAuthenticated, async (req, res) => {
  try {
    const idNum = Number(req.params.id);
    if (!Number.isFinite(idNum) || idNum <= 0) {
      return res.status(400).json({ ok: false, error: 'ID espèce invalide' });
    }
    const {
      nom,
      nom_scientifique,
      groupe,
      statut_protection,
      chassable,
      taxable,
      quota,
      cites_annexe,
      photo_url,
      photo_data,
      photo_mime,
      photo_name,
      remove_photo,
    } = req.body;

    const shouldRemovePhoto = remove_photo === true || photo_data === null;
    const hasNewPhotoData = typeof photo_data === 'string' && photo_data.trim().length > 0;
    const hasNewPhotoUrl = typeof photo_url === 'string' && photo_url.trim().length > 0;

    if (shouldRemovePhoto) {
      await db.execute(sql`
        UPDATE especes
        SET nom = ${nom}, nom_scientifique = ${nom_scientifique || null},
            groupe = ${groupe}, statut_protection = ${statut_protection || 'Aucun'},
            chassable = ${chassable !== false}, taxable = ${taxable !== false}, quota = ${quota ?? null}, cites_annexe = ${cites_annexe || null},
            photo_url = NULL, photo_data = NULL, photo_mime = NULL, photo_name = NULL,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ${idNum}
      `);
    } else if (hasNewPhotoData || hasNewPhotoUrl) {
      await db.execute(sql`
        UPDATE especes
        SET nom = ${nom}, nom_scientifique = ${nom_scientifique || null},
            groupe = ${groupe}, statut_protection = ${statut_protection || 'Aucun'},
            chassable = ${chassable !== false}, taxable = ${taxable !== false}, quota = ${quota ?? null}, cites_annexe = ${cites_annexe || null},
            photo_url = ${hasNewPhotoUrl ? photo_url : null},
            photo_data = ${hasNewPhotoData ? photo_data : null},
            photo_mime = ${photo_mime || null},
            photo_name = ${photo_name || null},
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ${idNum}
      `);
    } else {
      // Photo non modifiée : préserver intactes les colonnes photo existantes en base
      await db.execute(sql`
        UPDATE especes
        SET nom = ${nom}, nom_scientifique = ${nom_scientifique || null},
            groupe = ${groupe}, statut_protection = ${statut_protection || 'Aucun'},
            chassable = ${chassable !== false}, taxable = ${taxable !== false}, quota = ${quota ?? null}, cites_annexe = ${cites_annexe || null},
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ${idNum}
      `);
    }

    // Auto-sync taxe_especes
    try {
      await syncSpeciesTaxRow(idNum, taxable !== false);
    } catch (syncErr) {
      console.warn('[species->taxes sync] update failed', syncErr);
    }

    res.json({ ok: true });
  } catch (error) {
    console.error('Error updating species:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la mise à jour de l\'espèce' });
  }
});

// Route pour supprimer une espèce
router.delete('/species/:id', isAuthenticated, async (req, res) => {
  try {
    const { id } = req.params;
    const idNum = Number(id);

    console.log('[DELETE /species/:id] Request received for ID:', id, '-> parsed:', idNum);

    if (!id || isNaN(idNum)) {
      console.log('[DELETE /species/:id] Invalid ID');
      return res.status(400).json({ ok: false, error: "ID invalide" });
    }

    // Vérifier si l'espèce existe
    const existingSpecies = await db.execute(sql`
      SELECT id FROM especes WHERE id = ${idNum}
    `);
    console.log('[DELETE /species/:id] Existing species check:', existingSpecies);

    if (!existingSpecies || existingSpecies.length === 0) {
      console.log('[DELETE /species/:id] Species not found');
      return res.status(404).json({ ok: false, error: "Espèce introuvable" });
    }

    // Vérifier si l'espèce est utilisée dans des taxes d'abattage
    const usageRows: any[] = await db.execute(sql`
      SELECT COUNT(*)::int AS count
      FROM taxe_especes
      WHERE espece_id = ${idNum} AND taxable = true
    `);

    const usageCount = Number(usageRows?.[0]?.count ?? 0);
    console.log('[DELETE /species/:id] Usage count in taxe_especes:', usageCount);

    if (usageCount > 0) {
      const force = (() => {
        const q: any = (req as any)?.query || {};
        const v = q.force;
        if (v === undefined) return false;
        if (typeof v === 'string') return v === '1' || v.toLowerCase() === 'true';
        return !!v;
      })();

      if (!force) {
        console.log('[DELETE /species/:id] Species is in use and no force flag provided -> blocking deletion');
        return res.status(400).json({
          ok: false,
          error: "Impossible de supprimer cette espèce car elle est utilisée dans les taxes d'abattage",
        });
      }

      // force=true -> nettoyer les références dans taxe_especes puis poursuivre
      console.log('[DELETE /species/:id] Force delete enabled -> cleaning taxe_especes references before deletion');
      await db.execute(sql`
        DELETE FROM taxe_especes WHERE espece_id = ${idNum}
      `);
    }

    // Suppression définitive
    console.log('[DELETE /species/:id] Proceeding with deletion');
    await db.execute(sql`
      DELETE FROM especes WHERE id = ${idNum}
    `);

    console.log('[DELETE /species/:id] Species deleted successfully');
    res.json({ ok: true });
  } catch (error) {
    console.error('[DELETE /species/:id] Error:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la suppression de l\'espèce' });
  }
});

// Route pour récupérer les taxes d'abattage (avec suivi dynamique du quota consommé sur la campagne active)
router.get('/hunting-taxes', isAuthenticated, async (req, res) => {
  try {
    // Lister toutes les espèces marquées taxable = true, même sans ligne dans taxe_especes.
    // Prix par défaut = 0 si aucune ligne. Inclure l'id de la taxe si elle existe pour permettre l'édition.
    const rows = await db.execute(sql`
      SELECT
        te.id                               AS id,
        e.id                                AS espece_id,
        e.nom                               AS espece_nom,
        e.groupe                            AS groupe,
        e.quota                             AS quota,
        COALESCE(te.prix_xof, 0)            AS prix_xof,
        COALESCE(te.taxable, true)          AS taxable
      FROM especes e
      LEFT JOIN taxe_especes te
        ON e.id = (CASE WHEN (te.espece_id::text ~ '^[0-9]+$') THEN te.espece_id::int ELSE NULL END)
        AND (te.taxable IS DISTINCT FROM FALSE)
      WHERE e.taxable = true
      ORDER BY e.nom ASC
    `);
    const baseData = extractRows(rows);

    // Calculer les quantités déjà délivrées en taxes d'abattage sur la période de la campagne active
    const usedBySpeciesKey = new Map<string, number>();
    const normalizeKey = (raw: unknown) =>
      String(raw || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ');

    try {
      const campRows = extractRows(
        await db.execute(sql`
          SELECT start_date, end_date
          FROM hunting_campaigns
          ORDER BY (CASE WHEN is_active THEN 0 ELSE 1 END), updated_at DESC NULLS LAST, id DESC
          LIMIT 1
        `)
      );
      const c = campRows[0];
      let taxUsageRows: any[] = [];
      if (c?.start_date && c?.end_date) {
        const startIso =
          c.start_date instanceof Date ? c.start_date.toISOString().slice(0, 10) : String(c.start_date).slice(0, 10);
        const endIso =
          c.end_date instanceof Date ? c.end_date.toISOString().slice(0, 10) : String(c.end_date).slice(0, 10);
        taxUsageRows = extractRows(
          await db.execute(sql`
            SELECT t.animal_type, SUM(GREATEST(COALESCE(t.quantity, 1), 1))::int AS total_qty
            FROM taxes t
            WHERE COALESCE(t.issue_date::timestamp, t.created_at) >= ${startIso}::date
              AND COALESCE(t.issue_date::timestamp, t.created_at) < (${endIso}::date + INTERVAL '1 day')
            GROUP BY t.animal_type
          `)
        );
      } else {
        taxUsageRows = extractRows(
          await db.execute(sql`
            SELECT t.animal_type, SUM(GREATEST(COALESCE(t.quantity, 1), 1))::int AS total_qty
            FROM taxes t
            WHERE EXTRACT(YEAR FROM COALESCE(t.issue_date::timestamp, t.created_at)) = EXTRACT(YEAR FROM CURRENT_DATE)
            GROUP BY t.animal_type
          `)
        );
      }
      for (const tr of taxUsageRows) {
        const key = normalizeKey(tr.animal_type);
        if (!key) continue;
        usedBySpeciesKey.set(key, (usedBySpeciesKey.get(key) || 0) + Math.max(0, Number(tr.total_qty || 0)));
      }
    } catch (quotaErr) {
      console.warn('[GET /api/settings/hunting-taxes] quota usage lookup warning:', quotaErr);
    }

    const data = baseData.map((row: any) => {
      const rawQuota = row.quota != null && Number.isFinite(Number(row.quota)) && Number(row.quota) > 0
        ? Math.round(Number(row.quota))
        : null;
      const quotaUsed = usedBySpeciesKey.get(normalizeKey(row.espece_nom)) || 0;
      const quotaRemaining = rawQuota !== null ? Math.max(0, rawQuota - quotaUsed) : null;
      const quotaExhausted = rawQuota !== null && quotaUsed >= rawQuota;
      return {
        ...row,
        quota: rawQuota,
        quota_used: quotaUsed,
        quota_remaining: quotaRemaining,
        quota_exhausted: quotaExhausted,
      };
    });

    res.json({ ok: true, data });
  } catch (error) {
    console.error('Error fetching hunting taxes:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors du chargement des taxes d\'abattage' });
  }
});

// Route pour créer/mettre à jour une taxe d'abattage
router.post('/hunting-taxes', isAuthenticated, async (req, res) => {
  try {
    const especeIdNum = Number(req.body?.espece_id);
    const prixXofNum = Number(req.body?.prix_xof);

    if (!Number.isFinite(especeIdNum) || especeIdNum <= 0 || !Number.isFinite(prixXofNum) || prixXofNum < 0) {
      return res.status(400).json({ ok: false, error: 'ID espèce et prix valides requis' });
    }

    // Vérifier si la taxe existe déjà
    const existingRows = extractRows(await db.execute(sql`
      SELECT id FROM taxe_especes WHERE espece_id = ${especeIdNum} LIMIT 1
    `));

    if (existingRows.length > 0) {
      await db.execute(sql`
        UPDATE taxe_especes
        SET prix_xof = ${Math.round(prixXofNum)}, taxable = true, updated_at = CURRENT_TIMESTAMP
        WHERE espece_id = ${especeIdNum}
      `);
    } else {
      await db.execute(sql`
        INSERT INTO taxe_especes (espece_id, prix_xof, taxable)
        VALUES (${especeIdNum}, ${Math.round(prixXofNum)}, true)
      `);
    }

    res.json({ ok: true });
  } catch (error) {
    console.error('Error saving hunting tax:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la sauvegarde de la taxe' });
  }
});

// Route pour supprimer (désactiver) une taxe d'abattage
router.delete('/hunting-taxes/:id', isAuthenticated, async (req, res) => {
  try {
    const idNum = Number(req.params.id);
    if (!Number.isFinite(idNum) || idNum <= 0) {
      return res.status(400).json({ ok: false, error: 'ID taxe invalide' });
    }
    // Récupérer l'espece_id pour synchroniser la table especes
    const rows = extractRows(await db.execute(sql`SELECT espece_id FROM taxe_especes WHERE id = ${idNum} LIMIT 1`));
    const especeId = rows[0]?.espece_id != null ? Number(rows[0].espece_id) : null;

    await db.execute(sql`
      UPDATE taxe_especes
      SET taxable = false, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${idNum}
    `);

    if (especeId != null && Number.isFinite(especeId)) {
      await db.execute(sql`
        UPDATE especes SET taxable = false, updated_at = CURRENT_TIMESTAMP WHERE id = ${especeId}
      `);
    }

    res.json({ ok: true });
  } catch (error) {
    console.error('Error deleting hunting tax:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la suppression de la taxe' });
  }
});

// Route pour récupérer les espèces chassables (pour HuntingActivities / HuntingReports)
// Par défaut, conserve photo_data pour rétrocompatibilité des anciens APK.
// Avec ?includePhotos=false, omet photo_data (payload ~3 Ko au lieu de 2+ Mo) et fournit photo_url versionné cachable.
router.get('/species/huntable', isAuthenticated, async (req, res) => {
  try {
    const includePhotos = String(req.query.includePhotos ?? 'true').toLowerCase() !== 'false';

    const species = includePhotos
      ? await db.execute(sql`
          SELECT
            e.id,
            e.nom,
            e.nom_scientifique,
            e.groupe,
            e.chassable,
            e.taxable,
            e.photo_url,
            e.photo_data,
            e.photo_mime,
            e.photo_name,
            e.updated_at,
            COALESCE(te.prix_xof, 0) as taxe_prix
          FROM especes e
          LEFT JOIN taxe_especes te ON e.id = (CASE WHEN (te.espece_id::text ~ '^[0-9]+$') THEN te.espece_id::int ELSE NULL END) AND (te.taxable IS DISTINCT FROM FALSE)
          WHERE e.chassable = true
          ORDER BY e.groupe, e.nom ASC
        `)
      : await db.execute(sql`
          SELECT
            e.id,
            e.nom,
            e.nom_scientifique,
            e.groupe,
            e.chassable,
            e.taxable,
            e.photo_url,
            NULL::text as photo_data,
            ((e.photo_data IS NOT NULL AND e.photo_data <> '') OR (e.photo_url IS NOT NULL AND e.photo_url <> '')) as has_photo,
            COALESCE(octet_length(e.photo_data), octet_length(e.photo_url), 0) as photo_size,
            e.photo_mime,
            e.photo_name,
            e.updated_at,
            COALESCE(te.prix_xof, 0) as taxe_prix
          FROM especes e
          LEFT JOIN taxe_especes te ON e.id = (CASE WHEN (te.espece_id::text ~ '^[0-9]+$') THEN te.espece_id::int ELSE NULL END) AND (te.taxable IS DISTINCT FROM FALSE)
          WHERE e.chassable = true
          ORDER BY e.groupe, e.nom ASC
        `);

    const rawRows = extractRows(species);
    const huntable = includePhotos
      ? rawRows
      : rawRows.map((row: any) => {
          const hasPhoto = Boolean(row.has_photo);
          const rawUrl = typeof row.photo_url === 'string' ? row.photo_url.trim() : '';
          const ts = row.updated_at ? new Date(row.updated_at).getTime() : 0;
          const ver = `${Number.isFinite(ts) ? ts : 0}-${Number(row.photo_size || 0)}`;
          return {
            id: row.id,
            nom: row.nom,
            nom_scientifique: row.nom_scientifique,
            groupe: row.groupe,
            chassable: row.chassable,
            taxable: row.taxable,
            has_photo: hasPhoto,
            photo_url: hasPhoto
              ? (/^https?:\/\//i.test(rawUrl) ? rawUrl : `/api/settings/species/${row.id}/photo?format=raw&v=${ver}`)
              : null,
            photo_data: null,
            photo_mime: row.photo_mime,
            photo_name: row.photo_name,
            taxe_prix: row.taxe_prix,
          };
        });

    const fingerprint = rawRows
      .map(
        (r: any) =>
          `${r.id}:${r.nom || ''}:${r.nom_scientifique || ''}:${r.groupe || ''}:${r.chassable ? 1 : 0}:${r.taxable ? 1 : 0}:${r.taxe_prix}:${r.updated_at || ''}:${r.photo_url || ''}:${r.photo_name || ''}:${r.photo_size ?? (r.photo_data ? r.photo_data.length : 0)}`
      )
      .join('|');
    const etag = `W/"huntable-${includePhotos ? 'full' : 'lite'}-${crypto.createHash('sha1').update(fingerprint).digest('hex').slice(0, 16)}"`;

    res.setHeader('ETag', etag);
    // Toujours revalider via ETag (304 instantané si inchangé, mise à jour immédiate dès qu'un nom/photo/statut chassable change)
    res.setHeader('Cache-Control', 'private, no-cache');
    res.removeHeader('Pragma');
    res.removeHeader('Expires');
    res.removeHeader('Surrogate-Control');

    if (req.headers['if-none-match'] === etag) {
      return res.status(304).end();
    }

    res.json({ ok: true, data: huntable });
  } catch (error) {
    console.error('Error fetching huntable species:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors du chargement des espèces chassables' });
  }
});


// Route pour récupérer les paramètres de campagne
router.get('/campaign', isAuthenticated, async (req, res) => {
  try {
    // 1) Tenter via DB (table hunting_campaigns) si disponible
    let campaignRow: any | null = null;
    try {
      const rowsResult: any = await db.execute(sql`
        SELECT id, start_date, end_date, year, is_active, notes, inactive_notes
        FROM hunting_campaigns
        ORDER BY (CASE WHEN is_active THEN 0 ELSE 1 END), updated_at DESC NULLS LAST, id DESC
        LIMIT 1
      `);
      const rows = Array.isArray(rowsResult) ? rowsResult : (rowsResult && Array.isArray(rowsResult.rows) ? rowsResult.rows : []);
      if (rows && rows.length > 0) {
        campaignRow = rows[0];
      }
    } catch {
      // table peut ne pas exister encore, fallback storage
    }

    // 2) Fallback storage si DB vide/non dispo
    if (!campaignRow) {
      const legacy = await storage.getHuntingCampaignSettings?.();
      if (!legacy) {
        return res.json({
          startDate: new Date().toISOString().split('T')[0],
          endDate: new Date().toISOString().split('T')[0],
          year: `${new Date().getFullYear()}-${new Date().getFullYear()}`,
          isActive: true,
          periods: [],
        });
      }
      return res.json({ ...legacy, periods: [] });
    }

    // 3) Anciennes périodes de chasse supprimées
    const periods: any[] = [];

    // 4) Charger les périodes spécifiques par catégorie (Option B) si la table existe
    let categoryPeriods: any[] = [];
    try {
      const catRowsResult: any = await db.execute(sql`
        SELECT category_key, start_date, end_date, enabled, derogation_enabled
        FROM hunting_campaign_category_periods
        WHERE campaign_id = ${campaignRow.id}
        ORDER BY category_key ASC
      `);
      const catRows = Array.isArray(catRowsResult) ? catRowsResult : (catRowsResult && Array.isArray(catRowsResult.rows) ? catRowsResult.rows : []);
      categoryPeriods = catRows.map((p: any) => ({
        categoryKey: String(p.category_key),
        startDate: p.start_date instanceof Date ? p.start_date.toISOString().split('T')[0] : String(p.start_date),
        endDate: p.end_date instanceof Date ? p.end_date.toISOString().split('T')[0] : String(p.end_date),
        enabled: !!p.enabled,
        derogationEnabled: !!p.derogation_enabled,
      }));
    } catch {
      categoryPeriods = [];
    }

    return res.json({
      id: Number(campaignRow.id),
      startDate: campaignRow.start_date instanceof Date ? campaignRow.start_date.toISOString().split('T')[0] : String(campaignRow.start_date),
      endDate: campaignRow.end_date instanceof Date ? campaignRow.end_date.toISOString().split('T')[0] : String(campaignRow.end_date),
      year: String(campaignRow.year),
      isActive: !!campaignRow.is_active,
      notes: campaignRow.notes ? String(campaignRow.notes) : '',
      inactiveNotes: campaignRow.inactive_notes ? String(campaignRow.inactive_notes) : '',
      periods,
      categoryPeriods,
    });
  } catch (error) {
    console.error('Erreur lors de la récupération des paramètres de campagne:', error);
    res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// Route dédiée pour récupérer uniquement les périodes de campagne actives
router.get('/campaign-periods', isAuthenticated, async (req, res) => {
  try {
    // Tenter d'identifier la campagne active ou la plus récente
    let campaignRow: any | null = null;
    try {
      const rowsResult: any = await db.execute(sql`
        SELECT id, start_date, end_date, year, is_active
        FROM hunting_campaigns
        ORDER BY (CASE WHEN is_active THEN 0 ELSE 1 END), updated_at DESC NULLS LAST, id DESC
        LIMIT 1
      `);
      const rows = Array.isArray(rowsResult) ? rowsResult : (rowsResult && Array.isArray(rowsResult.rows) ? rowsResult.rows : []);
      if (rows && rows.length > 0) {
        campaignRow = rows[0];
      }
    } catch {
      // table absente ou vide -> retourner liste vide
    }

    if (!campaignRow) {
      return res.json({ ok: true, data: [] });
    }

    const data: any[] = [];

    return res.json({ ok: true, data });
  } catch (error) {
    console.error('Erreur lors de la récupération des périodes de campagne:', error);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// Route pour sauvegarder les paramètres de campagne
router.post('/campaign', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    if (role !== 'admin') {
      return res.status(403).json({ message: "Accès refusé." });
    }

    const { startDate, endDate, year, isActive, notes, inactiveNotes, periods, categoryPeriods } = req.body || {} as {
      startDate?: string; endDate?: string; year?: string; isActive?: boolean; notes?: string; inactiveNotes?: string;
      categoryPeriods?: Array<{ categoryKey: string; startDate: string; endDate: string; enabled?: boolean; derogationEnabled?: boolean }>
    };

    if (!startDate || !endDate || !year) {
      return res.status(400).json({ message: "Les champs startDate, endDate et year sont requis." });
    }

    // Validation: la date de fermeture ne peut pas être antérieure à la date d'ouverture
    const campStart = new Date(startDate);
    const campEnd = new Date(endDate);
    if (isNaN(campStart.getTime()) || isNaN(campEnd.getTime())) {
      return res.status(400).json({ message: "Dates de campagne invalides." });
    }
    if (campEnd < campStart) {
      return res.status(400).json({ message: "La date de fermeture de la Campagne Cynégétique de Chasse ne peut pas être antérieure à la date d'ouverture." });
    }

    // Vérifier l'état actif précédent de cette campagne afin d'archiver automatiquement lors d'une clôture (true -> false)
    let wasPreviouslyActive = false;
    try {
      const prevRes: any = await db.execute(sql`
        SELECT is_active FROM hunting_campaigns WHERE year = ${year} LIMIT 1
      `);
      const prevRows = Array.isArray(prevRes) ? prevRes : (prevRes && Array.isArray(prevRes.rows) ? prevRes.rows : []);
      wasPreviouslyActive = Boolean(prevRows?.[0]?.is_active);
    } catch {
      wasPreviouslyActive = false;
    }

    // Upsert campagne dans hunting_campaigns (conflit sur year)
    const upsertCampaignResult: any = await db.execute(sql`
      INSERT INTO hunting_campaigns (start_date, end_date, year, is_active, notes, inactive_notes)
      VALUES (${startDate}, ${endDate}, ${year}, ${!!isActive}, ${notes || null}, ${inactiveNotes || null})
      ON CONFLICT (year) DO UPDATE
        SET start_date = EXCLUDED.start_date,
            end_date = EXCLUDED.end_date,
            is_active = EXCLUDED.is_active,
            notes = EXCLUDED.notes,
            inactive_notes = EXCLUDED.inactive_notes,
            updated_at = CURRENT_TIMESTAMP
      RETURNING id, start_date, end_date, year, is_active, notes, inactive_notes
    `);
    const upsertCampaignRows = Array.isArray(upsertCampaignResult) ? upsertCampaignResult : (upsertCampaignResult && Array.isArray(upsertCampaignResult.rows) ? upsertCampaignResult.rows : []);
    const campaign = upsertCampaignRows?.[0];

    if (!campaign) {
      return res.status(500).json({ message: "Erreur lors de l'enregistrement de la campagne." });
    }

    // Clôture automatique : si la campagne vient d'être désactivée (true -> false), figer son bilan live dans les archives
    if (wasPreviouslyActive && !isActive) {
      try {
        const userId = (req as any)?.user?.id ?? null;
        await freezeCampaignToArchive(
          {
            year: String(campaign.year),
            startDate: campaign.start_date instanceof Date ? campaign.start_date.toISOString().split('T')[0] : String(campaign.start_date),
            endDate: campaign.end_date instanceof Date ? campaign.end_date.toISOString().split('T')[0] : String(campaign.end_date),
            notes: campaign.notes ? String(campaign.notes) : null,
          },
          userId
        );
      } catch (archiveErr) {
        console.warn('[POST /api/settings/campaign] auto-freeze archive warning:', archiveErr);
      }
    }

    // Reconduire automatiquement les derniers tarifs positifs connus vers la saison enregistrée
    // pour les catégories qui n'ont pas encore de tarif défini sur cette saison (sans écraser les existants)
    try {
      await db.execute(sql`
        INSERT INTO permit_category_prices (category_id, season_year, tarif_xof, is_active)
        SELECT DISTINCT ON (pcp.category_id)
          pcp.category_id,
          ${String(campaign.year)},
          pcp.tarif_xof,
          true
        FROM permit_category_prices pcp
        WHERE pcp.is_active = true
          AND pcp.tarif_xof > 0
          AND pcp.season_year <> ${String(campaign.year)}
        ORDER BY pcp.category_id, pcp.season_year DESC, pcp.updated_at DESC
        ON CONFLICT (category_id, season_year) DO NOTHING
      `);
    } catch (carryErr) {
      console.warn('[POST /api/settings/campaign] carry-forward permit prices warning:', carryErr);
    }

    // Périodes spécifiques (anciennes) supprimées

    // Gérer les périodes spécifiques par catégorie (Option B) si fournies
    if (Array.isArray(categoryPeriods)) {
      // Garantir l'existence de la table en production
      try {
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS hunting_campaign_category_periods (
            id SERIAL PRIMARY KEY,
            campaign_id INTEGER NOT NULL,
            category_key VARCHAR(120) NOT NULL,
            start_date DATE NOT NULL,
            end_date DATE NOT NULL,
            enabled BOOLEAN NOT NULL DEFAULT TRUE,
            derogation_enabled BOOLEAN NOT NULL DEFAULT FALSE,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (campaign_id, category_key)
          )
        `);
      } catch (e) {
        console.warn('[POST /api/settings/campaign] ensure hunting_campaign_category_periods warning:', e);
      }

      const validPeriods = categoryPeriods.filter((p) => p && p.categoryKey && p.startDate && p.endDate);
      for (const p of validPeriods) {
        const pStart = new Date(p.startDate);
        const pEnd = new Date(p.endDate);
        const derog = !!p.derogationEnabled;
        if (pEnd < pStart) {
          return res.status(400).json({
            message: `La date de fermeture de la période de catégorie '${p.categoryKey}' ne peut pas être antérieure à sa date d'ouverture.`,
            categoryKey: p.categoryKey,
          });
        }
        if (!derog) {
          if (pStart < campStart || pEnd > campEnd) {
            return res.status(400).json({
              message: `La période de catégorie '${p.categoryKey}' doit être comprise entre la date d'ouverture et de fermeture de la campagne, sauf dérogation.`,
              categoryKey: p.categoryKey,
            });
          }
        }
      }

      // Synchroniser les suppressions : retirer les périodes qui ne sont plus dans la liste envoyée
      const keptKeys = validPeriods.map((p) => String(p.categoryKey));
      if (keptKeys.length === 0) {
        await db.execute(sql`
          DELETE FROM hunting_campaign_category_periods WHERE campaign_id = ${campaign.id}
        `);
      } else {
        const keyList = sql.join(keptKeys.map((k) => sql`${k}`), sql`, `);
        await db.execute(sql`
          DELETE FROM hunting_campaign_category_periods
          WHERE campaign_id = ${campaign.id} AND category_key NOT IN (${keyList})
        `);
      }

      for (const p of validPeriods) {
        const derog = !!p.derogationEnabled;
        const startStr = String(p.startDate).slice(0, 10);
        const endStr = String(p.endDate).slice(0, 10);
        await db.execute(sql`
          INSERT INTO hunting_campaign_category_periods (campaign_id, category_key, start_date, end_date, enabled, derogation_enabled)
          VALUES (${campaign.id}, ${p.categoryKey}, ${startStr}, ${endStr}, ${p.enabled ?? true}, ${derog})
          ON CONFLICT (campaign_id, category_key) DO UPDATE SET
            start_date = EXCLUDED.start_date,
            end_date = EXCLUDED.end_date,
            enabled = EXCLUDED.enabled,
            derogation_enabled = EXCLUDED.derogation_enabled,
            updated_at = CURRENT_TIMESTAMP
        `);
      }
    }

    // Réponse enrichie avec periods
    const result = {
      id: Number(campaign.id),
      startDate: campaign.start_date instanceof Date ? campaign.start_date.toISOString().split('T')[0] : String(campaign.start_date),
      endDate: campaign.end_date instanceof Date ? campaign.end_date.toISOString().split('T')[0] : String(campaign.end_date),
      year: String(campaign.year),
      isActive: !!campaign.is_active,
      notes: campaign.notes ? String(campaign.notes) : '',
      inactiveNotes: campaign.inactive_notes ? String(campaign.inactive_notes) : '',
      periods: [],
    };

    try {
      const catRowsResult: any = await db.execute(sql`
        SELECT category_key, start_date, end_date, enabled, derogation_enabled
        FROM hunting_campaign_category_periods
        WHERE campaign_id = ${campaign.id}
        ORDER BY category_key ASC
      `);
      const catRows = Array.isArray(catRowsResult) ? catRowsResult : (catRowsResult && Array.isArray(catRowsResult.rows) ? catRowsResult.rows : []);
      (result as any).categoryPeriods = catRows.map((p: any) => ({
        categoryKey: String(p.category_key),
        startDate: p.start_date instanceof Date ? p.start_date.toISOString().split('T')[0] : String(p.start_date),
        endDate: p.end_date instanceof Date ? p.end_date.toISOString().split('T')[0] : String(p.end_date),
        enabled: !!p.enabled,
        derogationEnabled: !!p.derogation_enabled,
      }));
    } catch {
      (result as any).categoryPeriods = [];
    }

    return res.status(200).json(result);
  } catch (error) {
    console.error('Erreur lors de la sauvegarde des paramètres de campagne:', error);
    res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// get all weapon types
router.get('/weapon-types', isAuthenticated, async (req, res) => {
  try {
    const weaponTypes = await storage.getWeaponTypes();
    res.json(weaponTypes);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch weapon types' });
  }
});

// get all weapon brands
router.get('/weapon-brands', isAuthenticated, async (req, res) => {
  try {
    const weaponBrands = await storage.getWeaponBrands();
    res.json(weaponBrands);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch weapon brands' });
  }
});

// get all weapon calibers
router.get('/weapon-calibers', isAuthenticated, async (req, res) => {
  try {
    const weaponCalibers = await storage.getWeaponCalibers();
    res.json(weaponCalibers);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch weapon calibers' });
  }
});

// ============ PARAMÈTRES ZONES DE CHASSE ============

// Route pour récupérer tous les types de zones
router.get('/zone-types', isAuthenticated, async (req, res) => {
  try {
    await ensureModularMapMenuSchema();
    const zoneTypes = await db.execute(sql`
      SELECT
        zt.id,
        zt.key,
        zt.label,
        zt.color,
        (zt.is_active IS TRUE) AS is_active,
        COALESCE(zt.icon_type, 'builtin') AS icon_type,
        zt.icon_value,
        COALESCE(zt.sort_order, 0) AS sort_order,
        (zt.show_in_map_menu IS NOT FALSE) AS show_in_map_menu,
        COALESCE(cnt.usage_count, 0)::int AS usage_count,
        zt.created_at,
        zt.updated_at
      FROM zone_types zt
      LEFT JOIN (
        SELECT LOWER(type) AS tkey, COUNT(*)::int AS usage_count
        FROM zones
        GROUP BY LOWER(type)
      ) cnt ON cnt.tkey = LOWER(zt.key)
      ORDER BY COALESCE(zt.sort_order, 0) ASC, zt.label ASC
    `);

    const rows = extractRows(zoneTypes).map((r: any) => ({
      ...r,
      isActive: Boolean(r.is_active),
      iconType: sanitizeIconType(r.icon_type),
      iconValue: r.icon_value ?? null,
      sortOrder: Number(r.sort_order) || 0,
      showInMapMenu: r.show_in_map_menu !== false,
      usageCount: Number(r.usage_count) || 0,
    }));
    res.json({ ok: true, data: rows });
  } catch (error) {
    console.error('Error fetching zone types:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors du chargement des types de zones' });
  }
});

// Route pour créer un nouveau type de zone
router.post('/zone-types', isAuthenticated, async (req, res) => {
  try {
    await ensureModularMapMenuSchema();
    const { key, label, color, isActive, iconType, iconValue, sortOrder, showInMapMenu } = req.body;

    if (!key || !label) {
      return res.status(400).json({ ok: false, error: "Les champs 'key' et 'label' sont requis" });
    }

    const cleanKey = String(key).trim();
    const cleanLabel = String(label).trim();
    const cleanColor = sanitizeHexColor(color, '#0ea5e9');
    const cleanIconType = sanitizeIconType(iconType);
    const cleanIconValue = sanitizeIconValue(cleanIconType, iconValue, cleanIconType === 'initials' ? cleanLabel.slice(0, 2).toUpperCase() : 'crosshairs');
    const cleanSortOrder = Number.isFinite(Number(sortOrder)) ? Number(sortOrder) : 99;
    const cleanShowInMap = showInMapMenu !== false;

    // Vérifier si la clé existe déjà
    const existing = extractRows(await db.execute(sql`
      SELECT id FROM zone_types WHERE LOWER(key) = LOWER(${cleanKey})
    `));

    if (existing.length > 0) {
      return res.status(400).json({ ok: false, error: "Cette clé existe déjà" });
    }

    const result = extractRows(await db.execute(sql`
      INSERT INTO zone_types (key, label, color, is_active, icon_type, icon_value, sort_order, show_in_map_menu)
      VALUES (${cleanKey}, ${cleanLabel}, ${cleanColor}, ${isActive !== false}, ${cleanIconType}, ${cleanIconValue}, ${cleanSortOrder}, ${cleanShowInMap})
      RETURNING id
    `));

    const newId = result[0]?.id;
    res.json({ ok: true, data: { id: newId } });
  } catch (error) {
    console.error('Error creating zone type:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la création du type de zone' });
  }
});

// Route pour mettre à jour un type de zone
router.put('/zone-types/:id', isAuthenticated, async (req, res) => {
  try {
    await ensureModularMapMenuSchema();
    const idNum = Number(req.params.id);
    const { key, label, color, isActive, iconType, iconValue, sortOrder, showInMapMenu } = req.body;

    if (!key || !label) {
      return res.status(400).json({ ok: false, error: "Les champs 'key' et 'label' sont requis" });
    }

    const cleanKey = String(key).trim();
    const cleanLabel = String(label).trim();
    const cleanColor = sanitizeHexColor(color, '#0ea5e9');

    // Vérifier si la clé existe déjà pour un autre enregistrement
    const existing = extractRows(await db.execute(sql`
      SELECT id FROM zone_types WHERE LOWER(key) = LOWER(${cleanKey}) AND id != ${idNum}
    `));

    if (existing.length > 0) {
      return res.status(400).json({ ok: false, error: "Cette clé existe déjà" });
    }

    // Récupérer les valeurs actuelles pour préserver les champs optionnels si non fournis
    const oldRows = extractRows(await db.execute(sql`
      SELECT key, icon_type, icon_value, sort_order, show_in_map_menu FROM zone_types WHERE id = ${idNum} LIMIT 1
    `));
    const oldRow = oldRows[0];
    const oldKey = oldRow?.key as string | undefined;

    const cleanIconType = iconType !== undefined ? sanitizeIconType(iconType) : sanitizeIconType(oldRow?.icon_type);
    const cleanIconValue = iconValue !== undefined
      ? sanitizeIconValue(cleanIconType, iconValue, cleanIconType === 'initials' ? cleanLabel.slice(0, 2).toUpperCase() : 'crosshairs')
      : (oldRow?.icon_value ?? 'crosshairs');
    const cleanSortOrder = sortOrder !== undefined && Number.isFinite(Number(sortOrder))
      ? Number(sortOrder)
      : Number(oldRow?.sort_order ?? 0);
    const cleanShowInMap = showInMapMenu !== undefined ? showInMapMenu !== false : (oldRow?.show_in_map_menu !== false);

    // Mettre à jour le type
    await db.execute(sql`
      UPDATE zone_types
      SET key = ${cleanKey},
          label = ${cleanLabel},
          color = ${cleanColor},
          is_active = ${isActive !== false},
          icon_type = ${cleanIconType},
          icon_value = ${cleanIconValue},
          sort_order = ${cleanSortOrder},
          show_in_map_menu = ${cleanShowInMap},
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ${idNum}
    `);

    // Si la clé a changé, propager vers les zones
    if (oldKey && oldKey !== cleanKey) {
      await db.execute(sql`
        UPDATE zones
        SET type = ${cleanKey}
        WHERE LOWER(type) = LOWER(${oldKey})
      `);
    }

    // Propager la couleur du type vers les zones de ce type
    await db.execute(sql`
      UPDATE zones
      SET color = ${cleanColor}
      WHERE LOWER(type) = LOWER(${cleanKey})
    `);

    res.json({ ok: true });
  } catch (error) {
    console.error('Error updating zone type:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la mise à jour du type de zone' });
  }
});

// Route pour supprimer un type de zone
router.delete('/zone-types/:id', isAuthenticated, async (req, res) => {
  try {
    await ensureModularMapMenuSchema();
    const idNum = Number(req.params.id);
    if (!Number.isFinite(idNum) || idNum <= 0) {
      return res.status(400).json({ ok: false, error: 'ID invalide' });
    }

    const typeRows = extractRows(await db.execute(sql`
      SELECT id, key FROM zone_types WHERE id = ${idNum} LIMIT 1
    `));
    if (!typeRows.length) {
      return res.status(404).json({ ok: false, error: 'Type de zone introuvable' });
    }
    const typeKey = String(typeRows[0].key || '');

    const usageRows = extractRows(await db.execute(sql`
      SELECT COUNT(*)::int AS count FROM zones WHERE LOWER(type) = LOWER(${typeKey})
    `));
    const count = Number(usageRows[0]?.count || 0);

    const mode = typeof req.body?.mode === 'string' ? req.body.mode : '';
    const targetTypeId = req.body?.targetTypeId ? Number(req.body.targetTypeId) : null;

    if (mode === 'deactivate') {
      await db.execute(sql`
        UPDATE zone_types SET is_active = false, show_in_map_menu = false, updated_at = CURRENT_TIMESTAMP WHERE id = ${idNum}
      `);
      return res.json({ ok: true, deactivated: true });
    }

    if (count > 0) {
      if (mode === 'reassign' && targetTypeId && targetTypeId !== idNum) {
        const targetRows = extractRows(await db.execute(sql`
          SELECT id, key, color FROM zone_types WHERE id = ${targetTypeId} LIMIT 1
        `));
        if (!targetRows.length) {
          return res.status(400).json({ ok: false, error: 'Type cible introuvable' });
        }
        await db.execute(sql`
          UPDATE zones
          SET type = ${String(targetRows[0].key)},
              color = ${String(targetRows[0].color || '#0ea5e9')},
              updated_at = CURRENT_TIMESTAMP
          WHERE LOWER(type) = LOWER(${typeKey})
        `);
      } else if (mode === 'cascade') {
        await db.execute(sql`
          DELETE FROM zones WHERE LOWER(type) = LOWER(${typeKey})
        `);
      } else {
        return res.status(400).json({
          ok: false,
          inUse: true,
          count,
          error: `Ce type est utilisé par ${count} zone(s) existante(s). Réaffectez-les ou masquez ce type.`
        });
      }
    }

    await db.execute(sql`
      DELETE FROM zone_types WHERE id = ${idNum}
    `);

    res.json({ ok: true });
  } catch (error) {
    console.error('Error deleting zone type:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la suppression du type de zone' });
  }
});

// Route pour récupérer tous les statuts de zones
router.get('/zone-statuses', isAuthenticated, async (req, res) => {
  try {
    const zoneStatuses = await db.execute(sql`
      SELECT id, key, label, (is_active IS TRUE) AS is_active, created_at, updated_at
      FROM zone_statuses
      ORDER BY label ASC
    `);

    const rows = Array.isArray(zoneStatuses) ? zoneStatuses : (zoneStatuses && Array.isArray((zoneStatuses as any).rows) ? (zoneStatuses as any).rows : []);
    res.json({ ok: true, data: rows });
  } catch (error) {
    console.error('Error fetching zone statuses:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors du chargement des statuts de zones' });
  }
});

// Route pour créer un nouveau statut de zone
router.post('/zone-statuses', isAuthenticated, async (req, res) => {
  try {
    const { key, label, isActive } = req.body;

    if (!key || !label) {
      return res.status(400).json({ ok: false, error: "Les champs 'key' et 'label' sont requis" });
    }

    // Vérifier si la clé existe déjà
    const existing = await db.execute(sql`
      SELECT id FROM zone_statuses WHERE key = ${key}
    `);

    if (existing.length > 0) {
      return res.status(400).json({ ok: false, error: "Cette clé existe déjà" });
    }

    const result = await db.execute(sql`
      INSERT INTO zone_statuses (key, label, is_active)
      VALUES (${key}, ${label}, ${isActive !== false})
      RETURNING id
    `);

    const newId = result[0]?.id;
    res.json({ ok: true, data: { id: newId } });
  } catch (error) {
    console.error('Error creating zone status:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la création du statut de zone' });
  }
});

// Route pour mettre à jour un statut de zone
router.put('/zone-statuses/:id', isAuthenticated, async (req, res) => {
  try {
    const { id } = req.params;
    const { key, label, isActive } = req.body;

    if (!key || !label) {
      return res.status(400).json({ ok: false, error: "Les champs 'key' et 'label' sont requis" });
    }

    // Vérifier si la clé existe déjà pour un autre enregistrement
    const existing = await db.execute(sql`
      SELECT id FROM zone_statuses WHERE key = ${key} AND id != ${id}
    `);

    if (existing.length > 0) {
      return res.status(400).json({ ok: false, error: "Cette clé existe déjà" });
    }

    const oldRows = extractRows(await db.execute(sql`
      SELECT key FROM zone_statuses WHERE id = ${Number(id)} LIMIT 1
    `));
    const oldKey = oldRows[0]?.key ? String(oldRows[0].key) : null;

    await db.execute(sql`
      UPDATE zone_statuses
      SET key = ${key}, label = ${label}, is_active = ${isActive !== false}, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${id}
    `);

    if (oldKey && oldKey !== key) {
      await db.execute(sql`
        UPDATE zones SET status = ${key}, updated_at = CURRENT_TIMESTAMP WHERE status = ${oldKey}
      `);
    }

    res.json({ ok: true });
  } catch (error) {
    console.error('Error updating zone status:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la mise à jour du statut de zone' });
  }
});

// Route pour supprimer un statut de zone
router.delete('/zone-statuses/:id', isAuthenticated, async (req, res) => {
  try {
    const { id } = req.params;

    // Vérifier si le statut est utilisé dans des zones existantes
    const usageCount = await db.execute(sql`
      SELECT COUNT(*)::int AS count FROM zones WHERE status = (SELECT key FROM zone_statuses WHERE id = ${id})
    `);

    if (Number(usageCount[0]?.count || 0) > 0) {
      return res.status(400).json({
        ok: false,
        error: "Impossible de supprimer ce statut car il est utilisé par des zones existantes"
      });
    }

    // Suppression logique (désactivation)
    await db.execute(sql`
      UPDATE zone_statuses SET is_active = false, updated_at = CURRENT_TIMESTAMP WHERE id = ${id}
    `);

    res.json({ ok: true });
  } catch (error) {
    console.error('Error deleting zone status:', error);
    res.status(500).json({ ok: false, error: 'Erreur lors de la suppression du statut de zone' });
  }
});

// --- New endpoints: national override for agents ---
// GET /api/settings/national-override -> { enabled: boolean }
router.get('/national-override', async (req, res) => {
  try {
    const rows: any[] = await db.execute(sql`SELECT value FROM settings WHERE key = 'national_agent_override' LIMIT 1`);
    let enabled = false;
    if (rows && rows.length > 0) {
      const raw = rows[0].value as any;
      if (typeof raw === 'string') {
        // value peut être 'true'/'false' ou un JSON { enabled: boolean }
        try {
          if (raw === 'true' || raw === 'false') {
            enabled = raw === 'true';
          } else {
            const parsed = JSON.parse(raw);
            enabled = !!parsed?.enabled;
          }
        } catch {
          enabled = raw === 'true';
        }
      } else if (typeof raw === 'object' && raw !== null) {
        enabled = !!(raw as any).enabled;
      }
    }
    return res.json({ enabled });
  } catch (error) {
    console.error('[GET /api/settings/national-override] error', error);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// GET /api/settings/regional-filter-protected-zones -> { enabled: boolean }
router.get('/regional-filter-protected-zones', async (_req, res) => {
  try {
    const rows: any[] = await db.execute(sql`
      SELECT setting_value FROM system_settings WHERE setting_key = 'regional_filter_protected_zones' LIMIT 1
    `);
    let enabled = false;
    if (rows && rows.length > 0) {
      const raw = rows[0].setting_value as any;
      if (typeof raw === 'string') enabled = raw === 'true' || raw === '1';
      else enabled = !!raw;
    }
    return res.json({ enabled });
  } catch (error) {
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// POST /api/settings/regional-filter-protected-zones -> body: { enabled: boolean }
router.post('/regional-filter-protected-zones', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    if (role !== 'admin') {
      return res.status(403).json({ message: 'Accès refusé.' });
    }
    const enabled = !!(req.body?.enabled);
    await db.execute(sql`
      INSERT INTO system_settings (setting_key, setting_value, description)
      VALUES ('regional_filter_protected_zones', ${enabled ? 'true' : 'false'}, 'Filtrage régional des zones protégées')
      ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = CURRENT_TIMESTAMP
    `);
    return res.json({ ok: true });
  } catch (error) {
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// PUT /api/settings/national-override -> { enabled: boolean }
router.put('/national-override', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    if (role !== 'admin') {
      return res.status(403).json({ message: "Accès refusé." });
    }
    const { enabled } = (req.body || {}) as { enabled?: boolean };
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ message: "Paramètre 'enabled' (boolean) requis" });
    }
    const value = JSON.stringify({ enabled, updatedAt: new Date().toISOString(), updatedBy: Number((req as any)?.user?.id || 0) });
    await db.execute(sql`
      INSERT INTO settings(key, value, description)
      VALUES ('national_agent_override', ${value}, 'Autoriser agents (région & secteur) à délivrer permis/taxes à tous les chasseurs (national)')
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, description = EXCLUDED.description, updated_at = CURRENT_TIMESTAMP
    `);
    return res.json({ enabled });
  } catch (error) {
    console.error('[PUT /api/settings/national-override] error', error);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// --- New endpoints: agent-permit-access (feature flag for showing permit details button in hunter modal) ---
// GET /api/settings/agent-permit-access -> { enabled: boolean }
router.get('/agent-permit-access', async (req, res) => {
  try {
    const rows: any[] = await db.execute(sql`SELECT value FROM settings WHERE key = 'agent_permit_access' LIMIT 1`);
    let enabled = false;
    if (rows && rows.length > 0) {
      const raw = rows[0].value as any;
      if (typeof raw === 'string') {
        try {
          if (raw === 'true' || raw === 'false') {
            enabled = raw === 'true';
          } else {
            const parsed = JSON.parse(raw);
            enabled = !!parsed?.enabled;
          }
        } catch {
          enabled = raw === 'true';
        }
      } else if (typeof raw === 'object' && raw !== null) {
        enabled = !!(raw as any).enabled;
      }
    }
    return res.json({ enabled });
  } catch (error) {
    console.error('[GET /api/settings/agent-permit-access] error', error);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// PUT /api/settings/agent-permit-access -> { enabled: boolean }
router.put('/agent-permit-access', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    if (role !== 'admin') {
      return res.status(403).json({ message: "Accès refusé." });
    }
    const { enabled } = (req.body || {}) as { enabled?: boolean };
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ message: "Paramètre 'enabled' (boolean) requis" });
    }
    const value = JSON.stringify({ enabled, updatedAt: new Date().toISOString(), updatedBy: Number((req as any)?.user?.id || 0) });
    const descriptionText = 'Afficher le bouton d’accès aux détails de permis dans la fiche chasseur pour les agents';
    await db.execute(sql`
      INSERT INTO settings(key, value, description)
      VALUES ('agent_permit_access', ${value}, ${descriptionText})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, description = EXCLUDED.description, updated_at = CURRENT_TIMESTAMP
    `);
    return res.json({ enabled });
  } catch (error) {
    console.error('[PUT /api/settings/agent-permit-access] error', error);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// ============ TYPES DE ZONES PROTÉGÉES ============

// GET /api/settings/protected-zone-types
router.get('/protected-zone-types', isAuthenticated, async (_req, res) => {
  try {
    await ensureModularMapMenuSchema();

    // 1. Seed initial idempotent (une seule fois) pour aligner la base avec le menu carte historique
    const seededRows = extractRows(await db.execute(sql`
      SELECT setting_value FROM system_settings WHERE setting_key = 'protected_zone_types_seeded_v1' LIMIT 1
    `));
    if (seededRows.length === 0) {
      for (const def of DEFAULT_PROTECTED_ZONE_TYPES) {
        await db.execute(sql`
          INSERT INTO protected_zone_types (key, label, color, icon_type, icon_value, sort_order, show_in_map_menu, placement, is_active)
          VALUES (${def.key}, ${def.label}, ${def.color}, ${def.iconType}, ${def.iconValue}, ${def.sortOrder}, true, ${def.placement}, true)
          ON CONFLICT (key) DO UPDATE SET
            color = CASE WHEN protected_zone_types.icon_value IS NULL THEN EXCLUDED.color ELSE protected_zone_types.color END,
            icon_type = CASE WHEN protected_zone_types.icon_value IS NULL THEN EXCLUDED.icon_type ELSE protected_zone_types.icon_type END,
            icon_value = COALESCE(protected_zone_types.icon_value, EXCLUDED.icon_value),
            sort_order = CASE WHEN protected_zone_types.sort_order = 0 THEN EXCLUDED.sort_order ELSE protected_zone_types.sort_order END
        `);
      }
      await db.execute(sql`
        INSERT INTO system_settings (setting_key, setting_value, description, updated_at)
        VALUES ('protected_zone_types_seeded_v1', 'true', 'Seed initial des types de zones protégées', CURRENT_TIMESTAMP)
        ON CONFLICT (setting_key) DO UPDATE SET setting_value = 'true', updated_at = CURRENT_TIMESTAMP
      `);
    }

    // 2. Auto-découverte : créer les types présents dans protected_zones mais absents de protected_zone_types
    await db.execute(sql`
      INSERT INTO protected_zone_types (key, label, color, icon_type, icon_value, sort_order, show_in_map_menu, placement, is_active)
      SELECT DISTINCT type,
             INITCAP(REPLACE(type, '_', ' ')),
             '#065f46',
             'builtin',
             'polygon',
             50,
             true,
             'submenu',
             true
      FROM protected_zones
      WHERE type IS NOT NULL AND type != ''
        AND LOWER(type) NOT IN (SELECT LOWER(key) FROM protected_zone_types)
        AND LOWER(type) NOT IN ('amodiee', 'zic', 'parc_visite', 'regulation')
    `);

    // 3. Récupérer la liste complète avec le nombre de polygones associés
    const result = await db.execute(sql`
      SELECT
        pzt.id,
        pzt.key,
        pzt.label,
        COALESCE(pzt.color, '#065f46') AS color,
        COALESCE(pzt.icon_type, 'builtin') AS icon_type,
        pzt.icon_value,
        COALESCE(pzt.sort_order, 0) AS sort_order,
        (pzt.show_in_map_menu IS NOT FALSE) AS show_in_map_menu,
        COALESCE(pzt.placement, 'submenu') AS placement,
        (pzt.is_active IS TRUE) AS "isActive",
        COALESCE(cnt.usage_count, 0)::int AS usage_count,
        pzt.created_at,
        pzt.updated_at
      FROM protected_zone_types pzt
      LEFT JOIN (
        SELECT LOWER(type) AS tkey, COUNT(*)::int AS usage_count
        FROM protected_zones
        GROUP BY LOWER(type)
      ) cnt ON cnt.tkey = LOWER(pzt.key)
      ORDER BY COALESCE(pzt.sort_order, 0) ASC, pzt.label ASC
    `);

    const rows = extractRows(result).map((r: any) => ({
      id: r.id,
      key: r.key,
      label: r.label,
      color: sanitizeHexColor(r.color, '#065f46'),
      iconType: sanitizeIconType(r.icon_type),
      iconValue: r.icon_value ?? 'polygon',
      sortOrder: Number(r.sort_order) || 0,
      showInMapMenu: r.show_in_map_menu !== false,
      placement: sanitizePlacement(r.placement),
      isActive: Boolean(r.isActive),
      usageCount: Number(r.usage_count) || 0,
      created_at: r.created_at,
      updated_at: r.updated_at,
    }));
    return res.json({ ok: true, data: rows });
  } catch (error) {
    console.error('[GET /api/settings/protected-zone-types] error', error);
    return res.status(500).json({ ok: false, error: 'Erreur lors du chargement des types de zones protégées' });
  }
});

// POST /api/settings/protected-zone-types
router.post('/protected-zone-types', isAuthenticated, async (req, res) => {
  try {
    await ensureModularMapMenuSchema();
    const role = (req as any)?.user?.role;
    if (role !== 'admin') {
      return res.status(403).json({ ok: false, error: "Accès refusé." });
    }

    const { key, label, isActive, color, iconType, iconValue, sortOrder, showInMapMenu, placement } = req.body;
    if (!key || !label) {
      return res.status(400).json({ ok: false, error: "Les champs 'key' et 'label' sont requis" });
    }

    const cleanKey = String(key).trim();
    const cleanLabel = String(label).trim();
    const cleanColor = sanitizeHexColor(color, '#065f46');
    const cleanIconType = sanitizeIconType(iconType);
    const cleanIconValue = sanitizeIconValue(cleanIconType, iconValue, cleanIconType === 'initials' ? cleanLabel.slice(0, 2).toUpperCase() : 'polygon');
    const cleanSortOrder = Number.isFinite(Number(sortOrder)) ? Number(sortOrder) : 99;
    const cleanShowInMap = showInMapMenu !== false;
    const cleanPlacement = sanitizePlacement(placement);

    // Vérifier si la clé existe déjà
    const existing = extractRows(await db.execute(sql`
      SELECT id FROM protected_zone_types WHERE LOWER(key) = LOWER(${cleanKey})
    `));

    if (existing.length > 0) {
      return res.status(400).json({ ok: false, error: "Cette clé existe déjà" });
    }

    const result = extractRows(await db.execute(sql`
      INSERT INTO protected_zone_types (key, label, color, icon_type, icon_value, sort_order, show_in_map_menu, placement, is_active)
      VALUES (${cleanKey}, ${cleanLabel}, ${cleanColor}, ${cleanIconType}, ${cleanIconValue}, ${cleanSortOrder}, ${cleanShowInMap}, ${cleanPlacement}, ${isActive !== false})
      RETURNING id
    `));

    const newId = result.length > 0 ? (result[0] as any).id : null;
    return res.json({ ok: true, data: { id: newId } });
  } catch (error) {
    console.error('[POST /api/settings/protected-zone-types] error', error);
    return res.status(500).json({ ok: false, error: 'Erreur lors de la création du type de zone protégée' });
  }
});

// PUT /api/settings/protected-zone-types/:id
router.put('/protected-zone-types/:id', isAuthenticated, async (req, res) => {
  try {
    await ensureModularMapMenuSchema();
    const role = (req as any)?.user?.role;
    if (role !== 'admin') {
      return res.status(403).json({ ok: false, error: "Accès refusé." });
    }

    const idNum = Number(req.params.id);
    const { key, label, isActive, color, iconType, iconValue, sortOrder, showInMapMenu, placement } = req.body;

    if (!key || !label) {
      return res.status(400).json({ ok: false, error: "Les champs 'key' et 'label' sont requis" });
    }

    const cleanKey = String(key).trim();
    const cleanLabel = String(label).trim();

    // Vérifier si la clé existe déjà pour un autre enregistrement
    const existing = extractRows(await db.execute(sql`
      SELECT id FROM protected_zone_types WHERE LOWER(key) = LOWER(${cleanKey}) AND id != ${idNum}
    `));

    if (existing.length > 0) {
      return res.status(400).json({ ok: false, error: "Cette clé existe déjà" });
    }

    const oldRows = extractRows(await db.execute(sql`
      SELECT key, color, icon_type, icon_value, sort_order, show_in_map_menu, placement
      FROM protected_zone_types WHERE id = ${idNum}
    `));
    const oldRow = oldRows[0];
    const oldKey = oldRow ? String(oldRow.key) : null;

    const cleanColor = color !== undefined ? sanitizeHexColor(color, '#065f46') : sanitizeHexColor(oldRow?.color, '#065f46');
    const cleanIconType = iconType !== undefined ? sanitizeIconType(iconType) : sanitizeIconType(oldRow?.icon_type);
    const cleanIconValue = iconValue !== undefined
      ? sanitizeIconValue(cleanIconType, iconValue, cleanIconType === 'initials' ? cleanLabel.slice(0, 2).toUpperCase() : 'polygon')
      : (oldRow?.icon_value ?? 'polygon');
    const cleanSortOrder = sortOrder !== undefined && Number.isFinite(Number(sortOrder))
      ? Number(sortOrder)
      : Number(oldRow?.sort_order ?? 0);
    const cleanShowInMap = showInMapMenu !== undefined ? showInMapMenu !== false : (oldRow?.show_in_map_menu !== false);
    const cleanPlacement = placement !== undefined ? sanitizePlacement(placement) : sanitizePlacement(oldRow?.placement);

    await db.execute(sql`
      UPDATE protected_zone_types
      SET key = ${cleanKey},
          label = ${cleanLabel},
          color = ${cleanColor},
          icon_type = ${cleanIconType},
          icon_value = ${cleanIconValue},
          sort_order = ${cleanSortOrder},
          show_in_map_menu = ${cleanShowInMap},
          placement = ${cleanPlacement},
          is_active = ${isActive !== false},
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ${idNum}
    `);

    // Propagate the key change to existing zones
    if (oldKey && oldKey !== cleanKey) {
      await db.execute(sql`
        UPDATE protected_zones
        SET type = ${cleanKey}
        WHERE LOWER(type) = LOWER(${oldKey})
      `);
      invalidateProtectedZonesCache();
    }

    return res.json({ ok: true });
  } catch (error) {
    console.error('[PUT /api/settings/protected-zone-types/:id] error', error);
    return res.status(500).json({ ok: false, error: 'Erreur lors de la mise à jour du type de zone protégée' });
  }
});

// DELETE /api/settings/protected-zone-types/:id
router.delete('/protected-zone-types/:id', isAuthenticated, async (req, res) => {
  try {
    await ensureModularMapMenuSchema();
    const role = (req as any)?.user?.role;
    if (role !== 'admin') {
      return res.status(403).json({ ok: false, error: "Accès refusé." });
    }

    const idNum = Number(req.params.id);
    if (!Number.isFinite(idNum) || idNum <= 0) {
      return res.status(400).json({ ok: false, error: 'ID invalide' });
    }

    const targetRows = extractRows(await db.execute(sql`
      SELECT id, key FROM protected_zone_types WHERE id = ${idNum} LIMIT 1
    `));
    if (!targetRows.length) {
      return res.status(404).json({ ok: false, error: 'Type de zone protégée introuvable' });
    }
    const typeKey = String(targetRows[0].key || '');

    const mode = typeof req.body?.mode === 'string' ? req.body.mode : '';
    const targetTypeId = req.body?.targetTypeId ? Number(req.body.targetTypeId) : null;

    if (mode === 'deactivate') {
      await db.execute(sql`
        UPDATE protected_zone_types
        SET is_active = false, show_in_map_menu = false, updated_at = CURRENT_TIMESTAMP
        WHERE id = ${idNum}
      `);
      return res.json({ ok: true, deactivated: true });
    }

    // Vérifier si le type est utilisé par des zones protégées
    const usage = extractRows(await db.execute(sql`
      SELECT COUNT(*)::int AS count FROM protected_zones WHERE LOWER(type) = LOWER(${typeKey})
    `));
    const usageCount = Number(usage[0]?.count || 0);

    if (usageCount > 0) {
      if (mode === 'reassign' && targetTypeId && targetTypeId !== idNum) {
        const destRows = extractRows(await db.execute(sql`
          SELECT id, key FROM protected_zone_types WHERE id = ${targetTypeId} LIMIT 1
        `));
        if (!destRows.length) {
          return res.status(400).json({ ok: false, error: 'Type cible introuvable' });
        }
        await db.execute(sql`
          UPDATE protected_zones
          SET type = ${String(destRows[0].key)}
          WHERE LOWER(type) = LOWER(${typeKey})
        `);
        invalidateProtectedZonesCache();
      } else if (mode === 'cascade') {
        await db.execute(sql`
          DELETE FROM protected_zones WHERE LOWER(type) = LOWER(${typeKey})
        `);
        invalidateProtectedZonesCache();
      } else {
        return res.status(409).json({
          ok: false,
          inUse: true,
          count: usageCount,
          error: `Ce type est utilisé par ${usageCount} zone(s) protégée(s). Réaffectez-les, masquez ce type ou confirmez la suppression.`
        });
      }
    }

    await db.execute(sql`
      DELETE FROM protected_zone_types WHERE id = ${idNum}
    `);

    return res.json({ ok: true });
  } catch (error) {
    console.error('[DELETE /api/settings/protected-zone-types/:id] error', error);
    return res.status(500).json({ ok: false, error: 'Erreur lors de la suppression du type de zone protégée' });
  }
});

// ============ ICÔNES PERSONNALISÉES & MENU CARTE MODULAIRE ============

// POST /api/settings/map-icons/upload
router.post('/map-icons/upload', isAuthenticated, mapIconUpload.single('icon'), async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    if (role !== 'admin') {
      return res.status(403).json({ ok: false, error: 'Accès refusé.' });
    }
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file || !file.buffer || file.buffer.length === 0) {
      return res.status(400).json({ ok: false, error: 'Aucun fichier icône reçu.' });
    }

    const ext = path.extname(file.originalname || '').toLowerCase();
    const allowedExts = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif']);
    if (!allowedExts.has(ext)) {
      return res.status(400).json({ ok: false, error: 'Formats acceptés : PNG, JPG, WebP, SVG ou GIF (max 1 Mo).' });
    }

    let finalBuffer = file.buffer;
    if (ext === '.svg') {
      const svgText = file.buffer.toString('utf8');
      if (/<script\b|javascript:|on[a-z]+\s*=/i.test(svgText)) {
        return res.status(400).json({ ok: false, error: 'Le fichier SVG contient des scripts non autorisés.' });
      }
      finalBuffer = Buffer.from(svgText, 'utf8');
    }

    const storageKey = `map-icon-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
    const persisted = await persistMessageAttachment({
      buffer: finalBuffer,
      originalName: file.originalname || storageKey,
      mimeType: ext === '.svg' ? 'image/svg+xml' : file.mimetype,
      storageKey,
    });

    return res.json({
      ok: true,
      data: {
        key: persisted.key,
        url: `/api/settings/map-icons/${encodeURIComponent(persisted.key)}`,
      },
    });
  } catch (error) {
    console.error('[POST /api/settings/map-icons/upload] error', error);
    return res.status(500).json({ ok: false, error: "Erreur lors du téléversement de l'icône." });
  }
});

// GET /api/settings/map-icons/:key (lecture publique sécurisée pour balises <img> Web/Desktop/APK)
router.get('/map-icons/:key', async (req, res) => {
  try {
    const rawKey = String(req.params.key || '').trim();
    if (!/^map-icon-[a-zA-Z0-9._-]{1,100}$/.test(rawKey)) {
      return res.status(400).json({ error: 'Clé icône invalide' });
    }
    const data = await readMessageAttachment(rawKey);
    if (!data) {
      return res.status(404).json({ error: 'Icône introuvable' });
    }
    const isSvg = rawKey.toLowerCase().endsWith('.svg');
    const mime = isSvg ? 'image/svg+xml' : guessMimeFromFilename(rawKey, 'image/png');
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    if (isSvg) {
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    }
    return res.send(data.buffer);
  } catch (error) {
    console.error('[GET /api/settings/map-icons/:key] error', error);
    return res.status(500).json({ error: 'Erreur chargement icône' });
  }
});

// GET /api/settings/map-menu-config
router.get('/map-menu-config', isAuthenticated, async (_req, res) => {
  try {
    const rows = extractRows(await db.execute(sql`
      SELECT setting_value FROM system_settings WHERE setting_key = 'map_control_menu_config' LIMIT 1
    `));
    let parsed: unknown = null;
    if (rows.length > 0 && rows[0]?.setting_value) {
      try {
        parsed = JSON.parse(String(rows[0].setting_value));
      } catch {
        parsed = null;
      }
    }
    const items = mergeMapSystemMenuItems(parsed);
    return res.json({ ok: true, data: items });
  } catch (error) {
    console.error('[GET /api/settings/map-menu-config] error', error);
    return res.json({ ok: true, data: DEFAULT_MAP_SYSTEM_MENU_ITEMS });
  }
});

// PUT /api/settings/map-menu-config
router.put('/map-menu-config', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    if (role !== 'admin') {
      return res.status(403).json({ ok: false, error: 'Accès refusé.' });
    }
    const items = mergeMapSystemMenuItems(req.body?.items ?? req.body);
    const serialized = JSON.stringify(items);
    await db.execute(sql`
      INSERT INTO system_settings (setting_key, setting_value, description, updated_at)
      VALUES ('map_control_menu_config', ${serialized}, 'Configuration modulaire du panneau de contrôle carte', CURRENT_TIMESTAMP)
      ON CONFLICT (setting_key) DO UPDATE SET
        setting_value = EXCLUDED.setting_value,
        updated_at = CURRENT_TIMESTAMP
    `);
    return res.json({ ok: true, data: items });
  } catch (error) {
    console.error('[PUT /api/settings/map-menu-config] error', error);
    return res.status(500).json({ ok: false, error: 'Erreur lors de la sauvegarde du menu carte.' });
  }
});

// ============ FILTRAGE RÉGIONAL DES ZONES PROTÉGÉES ============

// GET /api/settings/regional-filter-protected-zones
router.get('/regional-filter-protected-zones', async (req, res) => {
  try {
    const rows = extractRows<{ setting_value?: any }>(
      await db.execute(sql`
        SELECT setting_value FROM system_settings
        WHERE setting_key = 'regional_filter_protected_zones'
        LIMIT 1
      `)
    );

    let enabled = false;
    if (rows.length > 0) {
      const value = rows[0]?.setting_value;
      enabled = value === 'true' || value === '1' || value === 1 || value === true;
    }

    return res.json({ enabled });
  } catch (error) {
    console.error('[GET /api/settings/regional-filter-protected-zones] error', error);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// POST /api/settings/regional-filter-protected-zones -> { enabled: boolean }
router.post('/regional-filter-protected-zones', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    const isSuper = await isRequestSuperAdmin(req);
    if (role !== 'admin' && !isSuper) {
      return res.status(403).json({ message: "Accès refusé." });
    }

    const { enabled } = (req.body || {}) as { enabled?: boolean };
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ message: "Paramètre 'enabled' (boolean) requis" });
    }

    const value = enabled ? 'true' : 'false';
    const descriptionText = 'Active le filtrage régional pour les zones protégées : les agents régionaux et secteurs ne voient que les zones de leur région';

    await db.execute(sql`
      INSERT INTO system_settings(setting_key, setting_value, description)
      VALUES ('regional_filter_protected_zones', ${value}, ${descriptionText})
      ON CONFLICT (setting_key) DO UPDATE SET
        setting_value = EXCLUDED.setting_value,
        description = EXCLUDED.description,
        updated_at = CURRENT_TIMESTAMP
    `);

    return res.json({ enabled });
  } catch (error) {
    console.error('[POST /api/settings/regional-filter-protected-zones] error', error);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// ============ VISIBILITÉ CARTE ZONES AMODIÉES POUR LES AMODIATAIRES ============

// GET /api/settings/amodiataire-map-zones -> { enabled: boolean } (activé par défaut)
router.get('/amodiataire-map-zones', async (_req, res) => {
  try {
    const rows = extractRows<{ setting_value?: any }>(
      await db.execute(sql`
        SELECT setting_value FROM system_settings
        WHERE setting_key = 'amodiataire_show_zones_on_map'
        LIMIT 1
      `)
    );

    let enabled = true;
    if (rows.length > 0) {
      const value = rows[0]?.setting_value;
      enabled = !(value === 'false' || value === '0' || value === 0 || value === false);
    }

    return res.json({ enabled });
  } catch (error) {
    console.error('[GET /api/settings/amodiataire-map-zones] error', error);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// POST /api/settings/amodiataire-map-zones -> { enabled: boolean }
router.post('/amodiataire-map-zones', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    const isSuper = await isRequestSuperAdmin(req);
    if (role !== 'admin' && !isSuper) {
      return res.status(403).json({ message: "Accès refusé." });
    }

    const { enabled } = (req.body || {}) as { enabled?: boolean };
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ message: "Paramètre 'enabled' (boolean) requis" });
    }

    const value = enabled ? 'true' : 'false';
    const descriptionText = 'Autorise les comptes amodiataires à visualiser leurs zones amodiées sur la carte';

    await db.execute(sql`
      INSERT INTO system_settings(setting_key, setting_value, description)
      VALUES ('amodiataire_show_zones_on_map', ${value}, ${descriptionText})
      ON CONFLICT (setting_key) DO UPDATE SET
        setting_value = EXCLUDED.setting_value,
        description = EXCLUDED.description,
        updated_at = CURRENT_TIMESTAMP
    `);

    return res.json({ enabled });
  } catch (error) {
    console.error('[POST /api/settings/amodiataire-map-zones] error', error);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// ============ TOLÉRANCE GPS SILENCIEUSE POUR DÉCLARATIONS DE CHASSE ============

const DECLARATION_GPS_TOLERANCE_KEY = 'declaration_gps_max_age_minutes';
const DEFAULT_DECLARATION_GPS_MAX_AGE_MINUTES = 2;
const DECLARATION_GPS_CACHE_TTL_MS = 60_000;
let declarationGpsToleranceCache: { maxAgeMinutes: number; expiresAt: number } | null = null;

// ============ MODÈLES D'ANIMATION OTP (VÉRIFICATION PAR E-MAIL CHASSE / SCODI) ============

const CHASSE_OTP_ANIMATION_SETTING_KEY = 'chasse_otp_animation_style';
const CHASSE_OTP_DESIGN_SETTING_KEY = 'chasse_otp_dialog_design';
const DEFAULT_CHASSE_OTP_ANIMATION_STYLE: CitesOtpAnimationStyle = 'petals';
const CHASSE_OTP_ANIMATION_CACHE_TTL_MS = 60_000;
let chasseOtpAnimationCache: {
  style: CitesOtpAnimationStyle;
  designConfig: OtpDialogDesignConfig;
  expiresAt: number;
} | null = null;

function sanitizeOtpAnimationStyle(raw: unknown): CitesOtpAnimationStyle {
  const val = String(raw || '').trim();
  return (CITES_OTP_ANIMATION_IDS as readonly string[]).includes(val)
    ? (val as CitesOtpAnimationStyle)
    : DEFAULT_CHASSE_OTP_ANIMATION_STYLE;
}

// GET /api/settings/public/otp-animation -> { otpAnimationStyle, designConfig } (public pour écrans de connexion APK et Web)
router.get('/public/otp-animation', async (_req, res) => {
  try {
    const now = Date.now();
    if (chasseOtpAnimationCache && chasseOtpAnimationCache.expiresAt > now) {
      return res.json({
        otpAnimationStyle: chasseOtpAnimationCache.style,
        designConfig: chasseOtpAnimationCache.designConfig,
      });
    }
    const rows = extractRows<{ setting_key?: string | null; setting_value?: string | null }>(
      await db.execute(sql`
        SELECT setting_key, setting_value FROM system_settings
        WHERE setting_key IN (${CHASSE_OTP_ANIMATION_SETTING_KEY}, ${CHASSE_OTP_DESIGN_SETTING_KEY})
      `)
    );
    const byKey = new Map<string, string>();
    for (const r of rows) {
      if (r.setting_key && r.setting_value) {
        byKey.set(r.setting_key, r.setting_value);
      }
    }
    const fallbackStyle = byKey.has(CHASSE_OTP_ANIMATION_SETTING_KEY)
      ? sanitizeOtpAnimationStyle(byKey.get(CHASSE_OTP_ANIMATION_SETTING_KEY))
      : DEFAULT_CHASSE_OTP_ANIMATION_STYLE;

    let parsedDesign: unknown = null;
    if (byKey.has(CHASSE_OTP_DESIGN_SETTING_KEY)) {
      try {
        parsedDesign = JSON.parse(byKey.get(CHASSE_OTP_DESIGN_SETTING_KEY) || '{}');
      } catch {
        parsedDesign = null;
      }
    }
    const designConfig = sanitizeOtpDialogDesignConfig(parsedDesign, fallbackStyle);
    const style = designConfig.style;
    chasseOtpAnimationCache = {
      style,
      designConfig,
      expiresAt: now + CHASSE_OTP_ANIMATION_CACHE_TTL_MS,
    };
    return res.json({ otpAnimationStyle: style, designConfig });
  } catch (error) {
    console.error('[GET /api/settings/public/otp-animation] error', error);
    return res.json({
      otpAnimationStyle: DEFAULT_CHASSE_OTP_ANIMATION_STYLE,
      designConfig: DEFAULT_OTP_DIALOG_DESIGN_CONFIG,
    });
  }
});

// PUT /api/settings/otp-animation -> { ok, otpAnimationStyle, designConfig } (Admin / SuperAdmin)
router.put('/otp-animation', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    const isSuper = await isRequestSuperAdmin(req);
    if (role !== 'admin' && !isSuper) {
      return res.status(403).json({ ok: false, message: 'Accès refusé.' });
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const rawStyle = String(
      body.otpAnimationStyle ||
        (body.designConfig && typeof body.designConfig === 'object'
          ? (body.designConfig as Record<string, unknown>).style
          : '') ||
        ''
    ).trim();
    if (!(CITES_OTP_ANIMATION_IDS as readonly string[]).includes(rawStyle)) {
      return res.status(400).json({ ok: false, message: "Modèle d'animation OTP invalide." });
    }
    const nextStyle = rawStyle as CitesOtpAnimationStyle;
    const nextDesign = sanitizeOtpDialogDesignConfig(
      body.designConfig ? { ...(body.designConfig as Record<string, unknown>), style: nextStyle } : { style: nextStyle },
      nextStyle
    );
    const serializedDesign = JSON.stringify(nextDesign);
    if (serializedDesign.length > 2_200_000) {
      return res.status(413).json({
        ok: false,
        message: 'La galerie des animations OTP dépasse la taille maximale autorisée (2 Mo).',
      });
    }

    const descriptionText =
      "Modèle d'animation affiché lors de la vérification par e-mail (OTP) sur les écrans de connexion Chasse et SCODI";
    const designDescriptionText =
      'Configuration visuelle et animations personnalisées de la boîte de vérification par e-mail (OTP)';

    await db.execute(sql`
      INSERT INTO system_settings(setting_key, setting_value, description)
      VALUES (${CHASSE_OTP_ANIMATION_SETTING_KEY}, ${nextStyle}, ${descriptionText})
      ON CONFLICT (setting_key) DO UPDATE SET
        setting_value = EXCLUDED.setting_value,
        description = EXCLUDED.description,
        updated_at = CURRENT_TIMESTAMP
    `);

    await db.execute(sql`
      INSERT INTO system_settings(setting_key, setting_value, description)
      VALUES (${CHASSE_OTP_DESIGN_SETTING_KEY}, ${serializedDesign}, ${designDescriptionText})
      ON CONFLICT (setting_key) DO UPDATE SET
        setting_value = EXCLUDED.setting_value,
        description = EXCLUDED.description,
        updated_at = CURRENT_TIMESTAMP
    `);

    chasseOtpAnimationCache = {
      style: nextStyle,
      designConfig: nextDesign,
      expiresAt: Date.now() + CHASSE_OTP_ANIMATION_CACHE_TTL_MS,
    };
    return res.json({ ok: true, otpAnimationStyle: nextStyle, designConfig: nextDesign });
  } catch (error) {
    console.error('[PUT /api/settings/otp-animation] error', error);
    return res.status(500).json({ ok: false, message: "Impossible d'enregistrer le modèle d'animation." });
  }
});

function clampGpsToleranceMinutes(raw: unknown): number {
  const num = Math.round(Number(raw));
  if (!Number.isFinite(num) || num < 1) return DEFAULT_DECLARATION_GPS_MAX_AGE_MINUTES;
  return Math.min(60, Math.max(1, num));
}

// GET /api/settings/declaration-gps-tolerance -> { maxAgeMinutes: number } (défaut: 2 min)
router.get('/declaration-gps-tolerance', isAuthenticated, async (_req, res) => {
  try {
    const now = Date.now();
    if (declarationGpsToleranceCache && declarationGpsToleranceCache.expiresAt > now) {
      return res.json({ maxAgeMinutes: declarationGpsToleranceCache.maxAgeMinutes });
    }

    const rows = extractRows<{ setting_value?: string | null }>(
      await db.execute(sql`
        SELECT setting_value FROM system_settings
        WHERE setting_key = ${DECLARATION_GPS_TOLERANCE_KEY}
        LIMIT 1
      `)
    );

    const maxAgeMinutes =
      rows.length > 0 && rows[0]?.setting_value !== null && rows[0]?.setting_value !== undefined
        ? clampGpsToleranceMinutes(rows[0].setting_value)
        : DEFAULT_DECLARATION_GPS_MAX_AGE_MINUTES;

    declarationGpsToleranceCache = { maxAgeMinutes, expiresAt: now + DECLARATION_GPS_CACHE_TTL_MS };
    return res.json({ maxAgeMinutes });
  } catch (error) {
    console.error('[GET /api/settings/declaration-gps-tolerance] error', error);
    return res.json({ maxAgeMinutes: DEFAULT_DECLARATION_GPS_MAX_AGE_MINUTES });
  }
});

// POST /api/settings/declaration-gps-tolerance -> { maxAgeMinutes: number } (admin / superadmin)
router.post('/declaration-gps-tolerance', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    const isSuper = await isRequestSuperAdmin(req);
    if (role !== 'admin' && !isSuper) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }

    const rawValue = (req.body || {})?.maxAgeMinutes;
    const parsed = Math.round(Number(rawValue));
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 60) {
      return res.status(400).json({ message: 'La durée doit être comprise entre 1 et 60 minutes.' });
    }

    const descriptionText =
      'Durée maximale en minutes de validité du dernier point GPS connu lors des déclarations de chasse en cas de coupure temporaire du signal';

    await db.execute(sql`
      INSERT INTO system_settings(setting_key, setting_value, description)
      VALUES (${DECLARATION_GPS_TOLERANCE_KEY}, ${String(parsed)}, ${descriptionText})
      ON CONFLICT (setting_key) DO UPDATE SET
        setting_value = EXCLUDED.setting_value,
        description = EXCLUDED.description,
        updated_at = CURRENT_TIMESTAMP
    `);

    declarationGpsToleranceCache = { maxAgeMinutes: parsed, expiresAt: Date.now() + DECLARATION_GPS_CACHE_TTL_MS };
    return res.json({ maxAgeMinutes: parsed });
  } catch (error) {
    console.error('[POST /api/settings/declaration-gps-tolerance] error', error);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// GET /api/settings/guide-declaration-validation -> { autoApproveImmediate, autoApproveDelayHours }
router.get('/guide-declaration-validation', isAuthenticated, async (_req, res) => {
  try {
    const { getGuideDeclarationValidationConfig } = await import('../lib/declarationValidationSettings.js');
    const config = await getGuideDeclarationValidationConfig();
    return res.json(config);
  } catch (error) {
    console.error('[GET /api/settings/guide-declaration-validation] error', error);
    return res.json({ autoApproveImmediate: false, autoApproveDelayHours: 24 });
  }
});

// POST /api/settings/guide-declaration-validation -> { autoApproveImmediate, autoApproveDelayHours } (admin / superadmin)
router.post('/guide-declaration-validation', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    const isSuper = await isRequestSuperAdmin(req);
    if (role !== 'admin' && !isSuper) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }

    const body = req.body || {};
    const autoApproveImmediate = Boolean(body.autoApproveImmediate);
    const rawHours = Number(body.autoApproveDelayHours);
    if (!Number.isFinite(rawHours) || rawHours < 1 || rawHours > 168) {
      return res.status(400).json({ message: 'Le délai doit être compris entre 1 et 168 heures.' });
    }

    const { saveGuideDeclarationValidationConfig } = await import('../lib/declarationValidationSettings.js');
    const saved = await saveGuideDeclarationValidationConfig({
      autoApproveImmediate,
      autoApproveDelayHours: Math.round(rawHours),
    });
    return res.json(saved);
  } catch (error) {
    console.error('[POST /api/settings/guide-declaration-validation] error', error);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// ============ POLITIQUE ESPECES ET PHOTO DU CARNET DE CHASSE ============

export interface CarnetSpeciesPolicy {
  showDefaultSpecies: {
    water: boolean;
    small: boolean;
    large: boolean;
  };
  photoMode: 'camera_or_default' | 'camera_only';
  allowCustomSpeciesName: boolean;
}

export const DEFAULT_CARNET_SPECIES_POLICY: CarnetSpeciesPolicy = {
  showDefaultSpecies: {
    water: true,
    small: true,
    large: true,
  },
  photoMode: 'camera_or_default',
  allowCustomSpeciesName: true,
};

const CARNET_SPECIES_POLICY_KEY = 'carnet_species_policy';
const CARNET_SPECIES_POLICY_CACHE_TTL_MS = 60_000;
let carnetSpeciesPolicyCache: { policy: CarnetSpeciesPolicy; expiresAt: number } | null = null;

const carnetSpeciesPolicySchema = z.object({
  showDefaultSpecies: z.object({
    water: z.boolean(),
    small: z.boolean(),
    large: z.boolean(),
  }),
  photoMode: z.enum(['camera_or_default', 'camera_only']),
  allowCustomSpeciesName: z.boolean().optional().default(true),
});

function sanitizeCarnetSpeciesPolicy(raw: unknown): CarnetSpeciesPolicy {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== 'object') {
      return {
        ...DEFAULT_CARNET_SPECIES_POLICY,
        showDefaultSpecies: { ...DEFAULT_CARNET_SPECIES_POLICY.showDefaultSpecies },
      };
    }
    const src = parsed as any;
    const sds = src.showDefaultSpecies && typeof src.showDefaultSpecies === 'object' ? src.showDefaultSpecies : {};
    return {
      showDefaultSpecies: {
        water: sds.water !== false,
        small: sds.small !== false,
        large: sds.large !== false,
      },
      photoMode: src.photoMode === 'camera_only' ? 'camera_only' : 'camera_or_default',
      allowCustomSpeciesName: src.allowCustomSpeciesName !== false,
    };
  } catch {
    return {
      showDefaultSpecies: { ...DEFAULT_CARNET_SPECIES_POLICY.showDefaultSpecies },
      photoMode: DEFAULT_CARNET_SPECIES_POLICY.photoMode,
      allowCustomSpeciesName: DEFAULT_CARNET_SPECIES_POLICY.allowCustomSpeciesName,
    };
  }
}

export async function getCarnetSpeciesPolicy(): Promise<CarnetSpeciesPolicy> {
  const now = Date.now();
  if (carnetSpeciesPolicyCache && carnetSpeciesPolicyCache.expiresAt > now) {
    return carnetSpeciesPolicyCache.policy;
  }
  try {
    const rows = extractRows<{ setting_value?: string | null }>(
      await db.execute(sql`
        SELECT setting_value FROM system_settings
        WHERE setting_key = ${CARNET_SPECIES_POLICY_KEY}
        LIMIT 1
      `)
    );
    const policy =
      rows.length > 0 && rows[0]?.setting_value
        ? sanitizeCarnetSpeciesPolicy(rows[0].setting_value)
        : sanitizeCarnetSpeciesPolicy(null);
    carnetSpeciesPolicyCache = { policy, expiresAt: now + CARNET_SPECIES_POLICY_CACHE_TTL_MS };
    return policy;
  } catch (error) {
    console.error('[getCarnetSpeciesPolicy] error', error);
    return sanitizeCarnetSpeciesPolicy(null);
  }
}

// GET /api/settings/carnet-species-policy
router.get('/carnet-species-policy', isAuthenticated, async (_req, res) => {
  try {
    const policy = await getCarnetSpeciesPolicy();
    res.setHeader('Cache-Control', 'no-store');
    return res.json(policy);
  } catch (error) {
    console.error('[GET /api/settings/carnet-species-policy] error', error);
    return res.json(sanitizeCarnetSpeciesPolicy(null));
  }
});

// POST /api/settings/carnet-species-policy (admin / superadmin)
router.post('/carnet-species-policy', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    const isSuper = await isRequestSuperAdmin(req);
    if (role !== 'admin' && !isSuper) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }
    const parsed = carnetSpeciesPolicySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Paramètres de politique du carnet invalides.' });
    }
    const nextPolicy: CarnetSpeciesPolicy = sanitizeCarnetSpeciesPolicy(parsed.data);
    const descriptionText =
      'Affichage des espèces par défaut par catégorie et mode photo (caméra obligatoire ou photo prédéfinie) dans le Carnet de Chasse';

    await db.execute(sql`
      INSERT INTO system_settings(setting_key, setting_value, description)
      VALUES (${CARNET_SPECIES_POLICY_KEY}, ${JSON.stringify(nextPolicy)}, ${descriptionText})
      ON CONFLICT (setting_key) DO UPDATE SET
        setting_value = EXCLUDED.setting_value,
        description = EXCLUDED.description,
        updated_at = CURRENT_TIMESTAMP
    `);

    carnetSpeciesPolicyCache = {
      policy: nextPolicy,
      expiresAt: Date.now() + CARNET_SPECIES_POLICY_CACHE_TTL_MS,
    };
    return res.json(nextPolicy);
  } catch (error) {
    console.error('[POST /api/settings/carnet-species-policy] error', error);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// ============ ENREGISTREMENT SIMPLIFIE DES CHASSEURS (AGENTS) ============

const HUNTER_SIMPLIFIED_CREATION_KEY = 'hunter_simplified_creation';
const HUNTER_SIMPLIFIED_CACHE_TTL_MS = 60_000;
let hunterSimplifiedCreationCache: { enabled: boolean; expiresAt: number } | null = null;

const hunterSimplifiedCreationSchema = z.object({
  enabled: z.boolean(),
});

export async function getHunterSimplifiedCreationEnabled(): Promise<boolean> {
  const now = Date.now();
  if (hunterSimplifiedCreationCache && hunterSimplifiedCreationCache.expiresAt > now) {
    return hunterSimplifiedCreationCache.enabled;
  }
  try {
    const rows = extractRows<{ setting_value?: string | null }>(
      await db.execute(sql`
        SELECT setting_value FROM system_settings
        WHERE setting_key = ${HUNTER_SIMPLIFIED_CREATION_KEY}
        LIMIT 1
      `)
    );
    const enabled = rows.length > 0 && String(rows[0]?.setting_value || '').trim().toLowerCase() === 'true';
    hunterSimplifiedCreationCache = { enabled, expiresAt: now + HUNTER_SIMPLIFIED_CACHE_TTL_MS };
    return enabled;
  } catch (error) {
    console.error('[getHunterSimplifiedCreationEnabled] error', error);
    return false;
  }
}

// GET /api/settings/hunter-simplified-creation
router.get('/hunter-simplified-creation', isAuthenticated, async (_req, res) => {
  try {
    const enabled = await getHunterSimplifiedCreationEnabled();
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ enabled });
  } catch (error) {
    console.error('[GET /api/settings/hunter-simplified-creation] error', error);
    return res.json({ enabled: false });
  }
});

// POST /api/settings/hunter-simplified-creation (admin / superadmin)
router.post('/hunter-simplified-creation', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    const isSuper = await isRequestSuperAdmin(req);
    if (role !== 'admin' && !isSuper) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }
    const parsed = hunterSimplifiedCreationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Paramètre invalide.' });
    }
    const enabled = Boolean(parsed.data.enabled);
    const descriptionText =
      'Autorise les agents à créer un compte chasseur en mode simplifié (Prénom, Nom, Pays/Nationalité et Téléphone obligatoires uniquement)';

    await db.execute(sql`
      INSERT INTO system_settings(setting_key, setting_value, description)
      VALUES (${HUNTER_SIMPLIFIED_CREATION_KEY}, ${enabled ? 'true' : 'false'}, ${descriptionText})
      ON CONFLICT (setting_key) DO UPDATE SET
        setting_value = EXCLUDED.setting_value,
        description = EXCLUDED.description,
        updated_at = CURRENT_TIMESTAMP
    `);

    hunterSimplifiedCreationCache = {
      enabled,
      expiresAt: Date.now() + HUNTER_SIMPLIFIED_CACHE_TTL_MS,
    };
    return res.json({ enabled });
  } catch (error) {
    console.error('[POST /api/settings/hunter-simplified-creation] error', error);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// ============ MOT DE PASSE PAR DEFAUT DYNAMIQUE (CHASSEURS) ============

const HUNTER_DEFAULT_PASSWORD_KEY = 'hunter_default_password';
const FALLBACK_HUNTER_DEFAULT_PASSWORD = 'chasse000';
const HUNTER_DEFAULT_PASSWORD_CACHE_TTL_MS = 60_000;
let hunterDefaultPasswordCache: { password: string; updatedAt: string | null; expiresAt: number } | null = null;

const updateHunterDefaultPasswordSchema = z.object({
  newPassword: z
    .string()
    .trim()
    .min(4, 'Le mot de passe par défaut doit contenir au moins 4 caractères.')
    .max(64, 'Le mot de passe par défaut ne peut pas dépasser 64 caractères.')
    .refine((val) => !/\s/.test(val), "Le mot de passe par défaut ne doit pas contenir d'espaces."),
  superAdminPassword: z
    .string()
    .min(1, 'Le mot de passe SuperAdmin est requis pour confirmer.')
    .max(256),
});

async function verifyRequestSuperAdminPassword(req: any, rawPassword: string): Promise<boolean> {
  const sessionUser = ((req.session as any)?.user || req.user) as any;
  const userId = Number(sessionUser?.id);
  if (!Number.isInteger(userId) || userId <= 0) return false;

  const user = await storage.getUser(userId);
  if (!user || !user.password) return false;

  const stored = String(user.password);
  const isBcryptHash = /^\$2[aby]\$/.test(stored) && stored.length >= 59 && stored.length <= 64;
  if (isBcryptHash) {
    return comparePassword(rawPassword, stored);
  }

  const a = Buffer.from(rawPassword, 'utf8');
  const b = Buffer.from(stored, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function readHunterDefaultPasswordState(): Promise<{ password: string; updatedAt: string | null }> {
  const now = Date.now();
  if (hunterDefaultPasswordCache && hunterDefaultPasswordCache.expiresAt > now) {
    return {
      password: hunterDefaultPasswordCache.password,
      updatedAt: hunterDefaultPasswordCache.updatedAt,
    };
  }
  try {
    const rows = extractRows<{ setting_value?: string | null; updated_at?: string | Date | null }>(
      await db.execute(sql`
        SELECT setting_value, updated_at FROM system_settings
        WHERE setting_key = ${HUNTER_DEFAULT_PASSWORD_KEY}
        LIMIT 1
      `)
    );
    const rawVal = rows.length > 0 ? String(rows[0]?.setting_value || '').trim() : '';
    const password =
      rawVal.length >= 4 && rawVal.length <= 64 && !/\s/.test(rawVal)
        ? rawVal
        : FALLBACK_HUNTER_DEFAULT_PASSWORD;
    const rawUpdated = rows[0]?.updated_at;
    const updatedAt = rawUpdated ? new Date(rawUpdated).toISOString() : null;
    hunterDefaultPasswordCache = {
      password,
      updatedAt,
      expiresAt: now + HUNTER_DEFAULT_PASSWORD_CACHE_TTL_MS,
    };
    return { password, updatedAt };
  } catch (error) {
    console.error('[getHunterDefaultPassword] error', error);
    return { password: FALLBACK_HUNTER_DEFAULT_PASSWORD, updatedAt: null };
  }
}

export async function getHunterDefaultPassword(): Promise<string> {
  const state = await readHunterDefaultPasswordState();
  return state.password;
}

// GET /api/settings/hunter-default-password (réservé aux rôles opérationnels / admin / superadmin)
router.get('/hunter-default-password', isAuthenticated, async (req, res) => {
  try {
    const role = String((req as any)?.user?.role || '').toLowerCase();
    const isSuper = await isRequestSuperAdmin(req);
    if (!isSuper && (role === 'hunter' || role === 'chasseur' || role === 'hunting-guide' || role === 'guide')) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }
    const state = await readHunterDefaultPasswordState();
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      password: state.password,
      isDefault: state.password === FALLBACK_HUNTER_DEFAULT_PASSWORD,
      updatedAt: state.updatedAt,
    });
  } catch (error) {
    console.error('[GET /api/settings/hunter-default-password] error', error);
    return res.json({
      password: FALLBACK_HUNTER_DEFAULT_PASSWORD,
      isDefault: true,
      updatedAt: null,
    });
  }
});

// POST /api/settings/hunter-default-password (strictement SuperAdmin avec confirmation du mot de passe SuperAdmin)
router.post('/hunter-default-password', isAuthenticated, async (req, res) => {
  try {
    const isSuper = await isRequestSuperAdmin(req);
    if (!isSuper) {
      return res.status(403).json({
        message: 'Seul le SuperAdmin peut modifier le mot de passe par défaut des chasseurs.',
      });
    }

    const parsed = updateHunterDefaultPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message || 'Paramètres invalides.';
      return res.status(400).json({ message: firstIssue });
    }

    const { newPassword, superAdminPassword } = parsed.data;
    const confirmed = await verifyRequestSuperAdminPassword(req, superAdminPassword);
    if (!confirmed) {
      return res.status(403).json({ message: 'Mot de passe SuperAdmin incorrect.' });
    }

    const descriptionText =
      'Mot de passe par défaut attribué automatiquement aux nouveaux comptes chasseurs créés sur la plateforme';

    await db.execute(sql`
      INSERT INTO system_settings(setting_key, setting_value, description)
      VALUES (${HUNTER_DEFAULT_PASSWORD_KEY}, ${newPassword}, ${descriptionText})
      ON CONFLICT (setting_key) DO UPDATE SET
        setting_value = EXCLUDED.setting_value,
        description = EXCLUDED.description,
        updated_at = CURRENT_TIMESTAMP
    `);

    const nowIso = new Date().toISOString();
    hunterDefaultPasswordCache = {
      password: newPassword,
      updatedAt: nowIso,
      expiresAt: Date.now() + HUNTER_DEFAULT_PASSWORD_CACHE_TTL_MS,
    };

    const actor = String((req as any)?.user?.username || (req as any)?.user?.id || 'superadmin');
    console.info(`[settings] hunter_default_password updated by SuperAdmin (${actor})`);

    return res.json({
      ok: true,
      password: newPassword,
      isDefault: newPassword === FALLBACK_HUNTER_DEFAULT_PASSWORD,
      updatedAt: nowIso,
    });
  } catch (error) {
    console.error('[POST /api/settings/hunter-default-password] error', error);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// ============ PERSONNALISATION CARNET DE CHASSE & CARTE PERMIS PDF ============

const CARNET_DESIGN_SETTING_KEY = 'carnet_design_config';
const CARNET_DESIGN_CACHE_TTL_MS = 60_000;
let carnetDesignCache: { config: CarnetDesignConfig; expiresAt: number } | null = null;

async function isRequestSuperAdmin(req: any): Promise<boolean> {
  const user = req?.user;
  if (!user) return false;
  const role = String(user.role || '').toLowerCase();
  if (user.isSuperAdmin === true || role === 'superadmin' || role === 'super_admin') {
    return true;
  }
  const uid = Number(user.id);
  if (Number.isInteger(uid) && uid > 0) {
    try {
      return await storage.isSuperAdmin(uid);
    } catch {
      return false;
    }
  }
  return false;
}

// GET /api/settings/carnet-design -> configuration globale + modèles spécifiques
router.get('/carnet-design', isAuthenticated, async (_req, res) => {
  try {
    const now = Date.now();
    if (carnetDesignCache && carnetDesignCache.expiresAt > now) {
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ ok: true, data: carnetDesignCache.config });
    }

    const rows = extractRows<{ setting_value?: string | null }>(
      await db.execute(sql`
        SELECT setting_value
        FROM system_settings
        WHERE setting_key = ${CARNET_DESIGN_SETTING_KEY}
        LIMIT 1
      `)
    );

    let config: CarnetDesignConfig = DEFAULT_CARNET_DESIGN_CONFIG;
    if (rows.length > 0 && typeof rows[0]?.setting_value === 'string' && rows[0].setting_value.trim()) {
      try {
        config = sanitizeCarnetDesignConfig(JSON.parse(rows[0].setting_value));
      } catch {
        config = DEFAULT_CARNET_DESIGN_CONFIG;
      }
    }

    carnetDesignCache = { config, expiresAt: now + CARNET_DESIGN_CACHE_TTL_MS };
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, data: config });
  } catch (error) {
    console.error('[GET /api/settings/carnet-design] error', error);
    return res.status(500).json({ ok: false, error: 'Impossible de charger la configuration du carnet.' });
  }
});

// PUT /api/settings/carnet-design -> sauvegarde Super Admin uniquement
router.put('/carnet-design', isAuthenticated, async (req, res) => {
  try {
    if (!(await isRequestSuperAdmin(req))) {
      return res.status(403).json({ ok: false, error: 'Accès réservé au Super Administrateur.' });
    }

    const sanitized = sanitizeCarnetDesignConfig({
      ...(req.body || {}),
      updatedAt: new Date().toISOString(),
    });

    const serialized = JSON.stringify(sanitized);
    if (serialized.length > 1_500_000) {
      return res.status(413).json({
        ok: false,
        error: 'Configuration trop volumineuse (réduisez la taille ou le nombre de logos personnalisés).',
      });
    }

    await db.execute(sql`
      INSERT INTO system_settings(setting_key, setting_value, description)
      VALUES (
        ${CARNET_DESIGN_SETTING_KEY},
        ${serialized},
        'Personnalisation globale et spécifique du Carnet de Chasse et de la Carte Permis PDF'
      )
      ON CONFLICT (setting_key) DO UPDATE SET
        setting_value = EXCLUDED.setting_value,
        description = EXCLUDED.description,
        updated_at = CURRENT_TIMESTAMP
    `);

    carnetDesignCache = { config: sanitized, expiresAt: Date.now() + CARNET_DESIGN_CACHE_TTL_MS };
    try {
      const io = (req.app as any)?.get?.('io');
      if (io && typeof io.emit === 'function') {
        io.emit('carnet:design-updated', { updatedAt: sanitized.updatedAt });
      }
    } catch {
      // Non bloquant si Socket.IO non initialisé
    }
    return res.json({ ok: true, data: sanitized });
  } catch (error) {
    console.error('[PUT /api/settings/carnet-design] error', error);
    return res.status(500).json({ ok: false, error: 'Impossible de sauvegarder la configuration du carnet.' });
  }
});

// GET /api/settings/carnet-design/users -> recherche de chasseurs / guides ciblables par le Super Admin
router.get('/carnet-design/users', isAuthenticated, async (req, res) => {
  try {
    if (!(await isRequestSuperAdmin(req))) {
      return res.status(403).json({ ok: false, error: 'Accès réservé au Super Administrateur.' });
    }

    const idsParam = String(req.query.ids || '').trim();
    const q = String(req.query.q || '').trim();

    if (idsParam) {
      const ids = idsParam
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0)
        .slice(0, 200);
      if (ids.length === 0) {
        return res.json({ ok: true, data: [] });
      }
      const idSql = sql.join(ids.map((id) => sql`${id}`), sql`, `);
      const rows = extractRows(
        await db.execute(sql`
          SELECT
            u.id,
            u.username,
            u.first_name AS "firstName",
            u.last_name AS "lastName",
            u.role,
            u.region,
            u.phone,
            h.category AS "hunterCategory"
          FROM users u
          LEFT JOIN hunters h ON h.id = u.hunter_id
          WHERE u.id IN (${idSql})
          ORDER BY u.last_name ASC NULLS LAST, u.first_name ASC NULLS LAST
        `)
      );
      return res.json({ ok: true, data: rows });
    }

    const pattern = `%${q}%`;
    const rows = q
      ? extractRows(
          await db.execute(sql`
            SELECT
              u.id,
              u.username,
              u.first_name AS "firstName",
              u.last_name AS "lastName",
              u.role,
              u.region,
              u.phone,
              h.category AS "hunterCategory"
            FROM users u
            LEFT JOIN hunters h ON h.id = u.hunter_id
            WHERE u.role IN ('hunter', 'hunting-guide')
              AND (
                COALESCE(u.first_name, '') ILIKE ${pattern}
                OR COALESCE(u.last_name, '') ILIKE ${pattern}
                OR COALESCE(u.username, '') ILIKE ${pattern}
                OR COALESCE(u.phone, '') ILIKE ${pattern}
                OR COALESCE(u.region, '') ILIKE ${pattern}
                OR COALESCE(h.category, '') ILIKE ${pattern}
                OR (COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) ILIKE ${pattern}
              )
            ORDER BY u.role ASC, u.last_name ASC NULLS LAST, u.first_name ASC NULLS LAST
            LIMIT 30
          `)
        )
      : extractRows(
          await db.execute(sql`
            SELECT
              u.id,
              u.username,
              u.first_name AS "firstName",
              u.last_name AS "lastName",
              u.role,
              u.region,
              u.phone,
              h.category AS "hunterCategory"
            FROM users u
            LEFT JOIN hunters h ON h.id = u.hunter_id
            WHERE u.role IN ('hunter', 'hunting-guide')
            ORDER BY u.role ASC, u.last_name ASC NULLS LAST, u.first_name ASC NULLS LAST
            LIMIT 25
          `)
        );

    return res.json({ ok: true, data: rows });
  } catch (error) {
    console.error('[GET /api/settings/carnet-design/users] error', error);
    return res.status(500).json({ ok: false, error: 'Erreur lors de la recherche des utilisateurs.' });
  }
});

export default router;
