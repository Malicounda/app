import { Router } from 'express';
import { sql } from 'drizzle-orm';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { db, pg } from '../db.js';

const router = Router();

// GET /api/permit-categories?activeOnly=true&season=2025-2026&fallbackLatest=true
router.get('/', isAuthenticated, async (req, res) => {
  try {
    const activeOnly = String(req.query.activeOnly || 'false').toLowerCase() === 'true';
    const season = typeof req.query.season === 'string' && req.query.season.trim() ? req.query.season.trim() : undefined;
    const fallbackLatest = String(req.query.fallbackLatest || 'false').toLowerCase() === 'true';

    const categories = (await db.execute(sql`
      SELECT 
        pc.id,
        pc.key,
        pc.label_fr,
        pc.groupe,
        pc.genre,
        pc.sous_categorie,
        pc.default_validity_days,
        pc.max_renewals,
        pc.is_active,
        pc.display_order,
        ${
          fallbackLatest
            ? sql`COALESCE(
                (
                  SELECT pcp.tarif_xof::text
                  FROM permit_category_prices pcp
                  WHERE pcp.category_id = pc.id
                    ${season ? sql`AND pcp.season_year = ${season}` : sql``}
                    AND pcp.is_active = true
                    AND pcp.tarif_xof > 0
                  ORDER BY pcp.updated_at DESC
                  LIMIT 1
                ),
                (
                  SELECT pcp2.tarif_xof::text
                  FROM permit_category_prices pcp2
                  WHERE pcp2.category_id = pc.id
                    AND pcp2.is_active = true
                    AND pcp2.tarif_xof > 0
                  ORDER BY pcp2.season_year DESC, pcp2.updated_at DESC
                  LIMIT 1
                )
              )`
            : sql`(
                SELECT pcp.tarif_xof::text
                FROM permit_category_prices pcp
                WHERE pcp.category_id = pc.id
                  ${season ? sql`AND pcp.season_year = ${season}` : sql``}
                  AND pcp.is_active = true
                  ${!season ? sql`AND pcp.tarif_xof > 0` : sql``}
                ORDER BY pcp.updated_at DESC
                LIMIT 1
              )`
        } AS price
      FROM permit_categories pc
      ${activeOnly ? sql`WHERE pc.is_active = true` : sql``}
      ORDER BY pc.groupe, pc.genre, COALESCE(pc.display_order, 9999), pc.label_fr
    `)) as any[];

    return res.json((Array.isArray(categories) ? categories : []).map(c => ({
      id: c.id,
      key: c.key,
      labelFr: c.label_fr,
      groupe: c.groupe,
      genre: c.genre,
      sousCategorie: c.sous_categorie,
      defaultValidityDays: c.default_validity_days,
      maxRenewals: c.max_renewals,
      isActive: c.is_active,
      displayOrder: c.display_order,
      priceXof: c.price,
    })));
  } catch (err) {
    console.error('[GET /api/permit-categories] error:', err);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// POST /api/permit-categories
router.post('/', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    if (role !== 'admin') return res.status(403).json({ message: 'Accès refusé' });

    const { key, labelFr, groupe, genre, sousCategorie, defaultValidityDays, maxRenewals, isActive, displayOrder } = req.body || {};
    if (!key || !labelFr || !groupe || !genre) {
      return res.status(400).json({ message: 'Champs requis: key, labelFr, groupe, genre' });
    }

    const result = (await db.execute(sql`
      INSERT INTO permit_categories (
        key, label_fr, groupe, genre, sous_categorie, default_validity_days, max_renewals, is_active, display_order
      ) VALUES (
        ${String(key)}, ${String(labelFr)}, ${String(groupe)}, ${String(genre)}, ${sousCategorie ?? null},
        ${defaultValidityDays ?? null}, ${Number(maxRenewals ?? 0)}, ${Boolean(isActive ?? true)}, ${displayOrder ?? null}
      )
      ON CONFLICT (key) DO UPDATE SET key = EXCLUDED.key
      RETURNING id
    `)) as any[];

    const createdId = result[0]?.id;

    return res.status(201).json({ message: 'Catégorie créée', id: createdId });
  } catch (err) {
    console.error('[POST /api/permit-categories] error:', err);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// PUT /api/permit-categories/:id
router.put('/:id', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    if (role !== 'admin') return res.status(403).json({ message: 'Accès refusé' });
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ message: 'Paramètre id invalide' });

    const { labelFr, groupe, genre, sousCategorie, defaultValidityDays, maxRenewals, isActive, displayOrder } = req.body || {};

    // Construire dynamiquement la requête UPDATE
    const sets: string[] = [];
    const params: any[] = [];

    function addSet(column: string, value: any) {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    }

    if (labelFr !== undefined) addSet('label_fr', String(labelFr));
    if (groupe !== undefined) addSet('groupe', String(groupe));
    if (genre !== undefined) addSet('genre', String(genre));
    if (sousCategorie !== undefined) addSet('sous_categorie', sousCategorie === null ? null : String(sousCategorie));
    if (defaultValidityDays !== undefined) addSet('default_validity_days', defaultValidityDays === null ? null : Number(defaultValidityDays));
    if (maxRenewals !== undefined) addSet('max_renewals', Number(maxRenewals));
    if (isActive !== undefined) addSet('is_active', Boolean(isActive));
    if (displayOrder !== undefined) addSet('display_order', displayOrder === null ? null : Number(displayOrder));
    // Always update timestamp
    addSet('updated_at', new Date());

    if (sets.length === 1) {
      return res.status(400).json({ message: 'Aucune donnée à mettre à jour' });
    }

    params.push(id);
    await pg.query(`UPDATE permit_categories SET ${sets.join(', ')} WHERE id = $${params.length}`, params);

    return res.json({ message: 'Catégorie mise à jour' });
  } catch (err) {
    console.error('[PUT /api/permit-categories/:id] error:', err);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// DELETE /api/permit-categories/:id (smart delete: soft if references exist, hard otherwise)
router.delete('/:id', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    if (role !== 'admin') return res.status(403).json({ message: 'Accès refusé' });
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ message: 'Paramètre id invalide' });

    // 1. Récupérer la clé de la catégorie
    const catRows = (await db.execute(sql`SELECT key FROM permit_categories WHERE id = ${id} LIMIT 1`)) as any[];
    if (catRows.length === 0) {
      return res.status(404).json({ message: 'Catégorie non trouvée.' });
    }
    const categoryKey = catRows[0].key;

    // 2. Vérifier s'il y a des permis délivrés ou des demandes liées (en parallèle)
    const [permitsCheck, requestsCheck] = (await Promise.all([
      db.execute(sql`SELECT 1 FROM permits WHERE category_id = ${categoryKey} LIMIT 1`),
      db.execute(sql`SELECT 1 FROM permit_requests WHERE requested_category = ${categoryKey} LIMIT 1`),
    ])) as any[][];

    const hasLinkedData = permitsCheck.length > 0 || requestsCheck.length > 0;

    if (hasLinkedData) {
      // Désactivation logique (Soft Delete)
      await db.execute(sql`UPDATE permit_categories SET is_active = false, updated_at = ${new Date()} WHERE id = ${id}`);
      return res.json({
        deleted: false,
        message: 'La catégorie a été désactivée car des demandes ou permis y sont liés.'
      });
    } else {
      // Suppression physique (Hard Delete - cascade sur les tarifs)
      await db.execute(sql`DELETE FROM permit_categories WHERE id = ${id}`);
      return res.json({
        deleted: true,
        message: 'La catégorie a été supprimée définitivement avec succès.'
      });
    }
  } catch (err) {
    console.error('[DELETE /api/permit-categories/:id] error:', err);
    return res.status(500).json({ message: 'Erreur interne du serveur lors de la suppression de la catégorie.' });
  }
});

// ----- Prices endpoints -----
// GET /api/permit-category-prices?season=2025-2026
router.get('/prices', isAuthenticated, async (req, res) => {
  try {
    const season = typeof req.query.season === 'string' ? req.query.season : undefined;
    const rows = (await db.execute(sql`
      SELECT 
        pcp.id,
        pcp.category_id AS "categoryId",
        pcp.season_year AS "seasonYear",
        pcp.tarif_xof::text AS "tarifXof",
        pcp.is_active AS "isActive",
        pcp.created_at AS "createdAt",
        pcp.updated_at AS "updatedAt"
      FROM permit_category_prices pcp
      ${season ? sql`WHERE pcp.season_year = ${season}` : sql``}
      ORDER BY pcp.season_year DESC, pcp.updated_at DESC
    `)) as any[];
    return res.json(rows);
  } catch (err) {
    console.error('[GET /api/permit-category-prices] error:', err);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

// POST /api/permit-category-prices (upsert par (category_id, season_year))
router.post('/prices', isAuthenticated, async (req, res) => {
  try {
    const role = (req as any)?.user?.role;
    if (role !== 'admin') return res.status(403).json({ message: 'Accès refusé' });
    const { categoryId, seasonYear, tarifXof, priceXof, isActive } = req.body || {};
    if (!categoryId || !seasonYear) {
      return res.status(400).json({ message: 'Champs requis: categoryId, seasonYear' });
    }
    const rawTarif = tarifXof !== undefined ? tarifXof : priceXof;
    const numericTarif = Number(rawTarif ?? 0);
    if (!Number.isFinite(numericTarif) || numericTarif < 0) {
      return res.status(400).json({ message: 'Tarif XOF invalide' });
    }

    await db.execute(sql`
      INSERT INTO permit_category_prices (category_id, season_year, tarif_xof, is_active)
      VALUES (${Number(categoryId)}, ${String(seasonYear).trim()}, ${numericTarif}, ${Boolean(isActive ?? true)})
      ON CONFLICT (category_id, season_year)
      DO UPDATE SET tarif_xof = EXCLUDED.tarif_xof, is_active = EXCLUDED.is_active, updated_at = NOW()
    `);

    return res.status(201).json({ message: 'Tarif enregistré' });
  } catch (err) {
    console.error('[POST /api/permit-category-prices] error:', err);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
  }
});

export default router;
