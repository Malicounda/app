import { sql } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../db.js';
import { toBase64DataString } from '../lib/binaryData.js';
import { generateUniqueActivityNumber } from '../lib/activityNumber.js';
import { emitCarnetUpdated, emitSocketEventToUser } from '../lib/socketEvents.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';
import { checkDomain } from './middlewares/domain.middleware.js';
import { extractExpectedVersion, sendVersionConflict } from '../lib/optimisticLock.js';

const router = Router();
router.use(isAuthenticated, checkDomain('CHASSE'));

// Récupérer les déclarations d'espèces faites par des guides pour un chasseur spécifique
// Par défaut, conserve photo_data Base64 pour rétrocompatibilité des anciens APK.
// Avec ?includePhotos=false, omet photo_data et renvoie has_photo + photo_url cachable.
router.get('/guide-declarations/:hunterId', async (req, res) => {
  try {
    const hunterId = Number(req.params.hunterId);

    if (Number.isNaN(hunterId)) {
      return res.status(400).json({ message: 'ID de chasseur invalide' });
    }

    const includePhotos = String(req.query.includePhotos ?? 'true').toLowerCase() !== 'false';

    // Requête SQL unique avec photo par défaut de l'espèce et nom réel du guide
    const result = includePhotos
      ? await db.execute(sql`
          SELECT
            de.id,
            de.user_id,
            de.hunter_id,
            de.guide_id,
            de.permit_id,
            de.permit_number,
            de.category,
            de.espece_id,
            de.nom_espece,
            de.nom_scientifique,
            de.sexe,
            de.quantity,
            de.lat,
            de.lon,
            de.location,
            de.photo_data,
            (de.photo_data IS NOT NULL) as has_photo,
            de.photo_mime,
            de.photo_name,
            COALESCE(de.status, 'pending') as status,
            de.reviewed_at,
            de.review_notes,
            de.created_at,
            COALESCE(NULLIF(TRIM(CONCAT(COALESCE(hg.first_name, ''), ' ', COALESCE(hg.last_name, ''))), ''), 'Guide') as guidename,
            ef.id as default_species_id,
            ef.photo_url as default_species_photo_url,
            (ef.photo_data IS NOT NULL AND ef.photo_data <> '') as has_default_species_photo
          FROM declaration_especes de
          LEFT JOIN hunting_guides hg
            ON hg.id = de.guide_id OR hg.user_id = de.guide_id
          LEFT JOIN LATERAL (
            SELECT sp.id, sp.photo_data, sp.photo_url
            FROM especes sp
            WHERE (
              sp.id::text = de.espece_id::text
              OR (NULLIF(TRIM(COALESCE(de.nom_espece, '')), '') IS NOT NULL AND LOWER(TRIM(sp.nom)) = LOWER(TRIM(de.nom_espece)))
              OR (NULLIF(TRIM(COALESCE(de.nom_scientifique, '')), '') IS NOT NULL AND LOWER(TRIM(COALESCE(sp.nom_scientifique, ''))) = LOWER(TRIM(de.nom_scientifique)))
            )
            ORDER BY
              CASE WHEN (sp.photo_data IS NOT NULL AND sp.photo_data <> '') OR (sp.photo_url IS NOT NULL AND sp.photo_url <> '') THEN 0 ELSE 1 END,
              CASE WHEN sp.id::text = de.espece_id::text THEN 0 ELSE 1 END,
              sp.id ASC
            LIMIT 1
          ) ef ON TRUE
          WHERE de.hunter_id = ${hunterId}
            AND de.guide_id IS NOT NULL
            AND (de.status IS NULL OR de.status = 'pending')
          ORDER BY de.created_at DESC
        `)
      : await db.execute(sql`
          SELECT
            de.id,
            de.user_id,
            de.hunter_id,
            de.guide_id,
            de.permit_id,
            de.permit_number,
            de.category,
            de.espece_id,
            de.nom_espece,
            de.nom_scientifique,
            de.sexe,
            de.quantity,
            de.lat,
            de.lon,
            de.location,
            NULL::text as photo_data,
            (de.photo_data IS NOT NULL) as has_photo,
            de.photo_mime,
            de.photo_name,
            COALESCE(de.status, 'pending') as status,
            de.reviewed_at,
            de.review_notes,
            de.created_at,
            COALESCE(NULLIF(TRIM(CONCAT(COALESCE(hg.first_name, ''), ' ', COALESCE(hg.last_name, ''))), ''), 'Guide') as guidename,
            ef.id as default_species_id,
            ef.photo_url as default_species_photo_url,
            (ef.photo_data IS NOT NULL AND ef.photo_data <> '') as has_default_species_photo
          FROM declaration_especes de
          LEFT JOIN hunting_guides hg
            ON hg.id = de.guide_id OR hg.user_id = de.guide_id
          LEFT JOIN LATERAL (
            SELECT sp.id, sp.photo_data, sp.photo_url
            FROM especes sp
            WHERE (
              sp.id::text = de.espece_id::text
              OR (NULLIF(TRIM(COALESCE(de.nom_espece, '')), '') IS NOT NULL AND LOWER(TRIM(sp.nom)) = LOWER(TRIM(de.nom_espece)))
              OR (NULLIF(TRIM(COALESCE(de.nom_scientifique, '')), '') IS NOT NULL AND LOWER(TRIM(COALESCE(sp.nom_scientifique, ''))) = LOWER(TRIM(de.nom_scientifique)))
            )
            ORDER BY
              CASE WHEN (sp.photo_data IS NOT NULL AND sp.photo_data <> '') OR (sp.photo_url IS NOT NULL AND sp.photo_url <> '') THEN 0 ELSE 1 END,
              CASE WHEN sp.id::text = de.espece_id::text THEN 0 ELSE 1 END,
              sp.id ASC
            LIMIT 1
          ) ef ON TRUE
          WHERE de.hunter_id = ${hunterId}
            AND de.guide_id IS NOT NULL
            AND (de.status IS NULL OR de.status = 'pending')
          ORDER BY de.created_at DESC
        `);

    // Convertir le résultat en format attendu par le frontend
    const resultRows = Array.isArray(result) ? result : [];
    const declarations = resultRows.map((row: any) => {
      const hasPhoto = Boolean(row.has_photo);
      const rawDefaultUrl =
        typeof row.default_species_photo_url === 'string' && row.default_species_photo_url.trim()
          ? row.default_species_photo_url.trim()
          : '';
      const defaultPhotoUrl = rawDefaultUrl
        ? rawDefaultUrl
        : row.has_default_species_photo && row.default_species_id != null
          ? `/api/settings/species/${row.default_species_id}/photo?format=raw`
          : null;
      return {
        id: row.id,
        user_id: row.user_id,
        hunter_id: row.hunter_id,
        guide_id: row.guide_id,
        guideName: row.guidename,
        permit_id: row.permit_id,
        permit_number: row.permit_number,
        category: row.category,
        espece_id: row.espece_id,
        nom_espece: row.nom_espece,
        nom_scientifique: row.nom_scientifique,
        sexe: row.sexe,
        quantity: row.quantity,
        lat: row.lat ? parseFloat(row.lat) : null,
        lon: row.lon ? parseFloat(row.lon) : null,
        location: row.location,
        has_photo: hasPhoto,
        photo_url: hasPhoto ? `/api/hunting-reports/${row.id}/photo` : null,
        default_photo_url: defaultPhotoUrl,
        photo_data: includePhotos ? toBase64DataString(row.photo_data) : null,
        photo_mime: row.photo_mime,
        photo_name: row.photo_name,
        status: row.status || 'pending',
        reviewed_at: row.reviewed_at,
        review_notes: row.review_notes,
        created_at: row.created_at,
      };
    });

    // Lorsque le chasseur ouvre ses déclarations, marquer les notifications cloche comme lues
    // (le badge du bouton "Déclarations du Guide" continue d'afficher les déclarations encore en attente)
    if (req.user?.hunterId === hunterId && req.user?.id) {
      void (async () => {
        try {
          await db.execute(sql`
            UPDATE notifications
            SET is_read = true, status = 'LU', updated_at = NOW()
            WHERE user_id = ${Number(req.user!.id)}
              AND UPPER(COALESCE(type, '')) = 'GUIDE_DECLARATION'
              AND is_read = false
          ` as any);
          emitSocketEventToUser((req as any).app, Number(req.user!.id), 'unread:updated', { scope: 'alerts' });
        } catch {}
      })();
    }

    res.json(declarations);
  } catch (error: any) {
    console.error('❌ Erreur lors de la récupération des déclarations du guide:', error);
    res.status(500).json({
      message: 'Échec de la récupération des déclarations',
      error: process.env.NODE_ENV === 'development' ? error?.message : undefined
    });
  }
});

// Approuver ou rejeter une déclaration d'espèce faite par un guide
router.post('/:declarationId/review', async (req, res) => {
  try {
    const declarationId = Number(req.params.declarationId);
    const { action, notes } = req.body;

    if (Number.isNaN(declarationId)) {
      return res.status(400).json({ message: 'ID de déclaration invalide' });
    }

    if (!action || !['approve', 'reject'].includes(action)) {
      return res.status(400).json({ message: 'Action invalide. Utilisez "approve" ou "reject"' });
    }

    // Vérifier que la déclaration existe et que l'utilisateur a les droits
    const [existingDeclaration] = await db.execute(sql`
      SELECT hunter_id, status FROM declaration_especes
      WHERE id = ${declarationId}
    `);

    if (!existingDeclaration) {
      return res.status(404).json({ message: 'Déclaration non trouvée' });
    }

    if (existingDeclaration.status !== 'pending') {
      return res.status(400).json({ message: 'Cette déclaration a déjà été traitée' });
    }

    // Vérifier les permissions (chasseur concerné ou admin)
    if (req.user?.role !== 'admin' && req.user?.hunterId !== existingDeclaration.hunter_id) {
      return res.status(403).json({ message: 'Non autorisé à traiter cette déclaration' });
    }

    const versionCheck = extractExpectedVersion(req);
    if (!versionCheck.ok) {
      return res.status(400).json({ code: 'INVALID_EXPECTED_VERSION', message: versionCheck.message });
    }

    // Mettre à jour le statut de la déclaration avec verrouillage optimiste
    const result = await db.execute(sql`
      UPDATE declaration_especes
      SET status = ${action === 'approve' ? 'approved' : 'rejected'},
          reviewed_at = NOW(),
          review_notes = ${notes || ''},
          version = COALESCE(version, 1) + 1
      WHERE id = ${declarationId}
        ${versionCheck.expectedVersion !== null ? sql`AND COALESCE(version, 1) = ${versionCheck.expectedVersion}` : sql``}
      RETURNING
        id, hunter_id, guide_id, permit_id, permit_number,
        espece_id, nom_espece, nom_scientifique, sexe, quantity,
        location, lat, lon, photo_data, photo_mime, photo_name, created_at, version
    `);

    const updatedDeclRow = Array.isArray(result) ? result[0] : (result as any)?.rows?.[0];
    if (!updatedDeclRow) {
      const currentRows: any[] = (await db.execute(sql`
        SELECT id, status, version FROM declaration_especes WHERE id = ${declarationId} LIMIT 1
      `)) as any[];
      if (!currentRows?.[0]) {
        return res.status(404).json({ message: 'Déclaration non trouvée' });
      }
      return sendVersionConflict(res, {
        entity: 'declaration_espece',
        id: declarationId,
        expectedVersion: versionCheck.expectedVersion!,
        currentVersion: Number(currentRows[0]?.version ?? 1),
        serverRecord: currentRows[0],
      });
    }
    if ((updatedDeclRow as any)?.version !== undefined) {
      res.setHeader('ETag', `"${(updatedDeclRow as any).version}"`);
    }

    // Si approuvée, ajouter automatiquement aux activités de chasse du chasseur
    if (action === 'approve') {
      const declaration = Array.isArray(result) ? result[0] : result;
      console.log(`🎯 Déclaration approuvée, création de l'activité...`);
      console.log(`📋 Données de la déclaration:`, declaration);

      if (declaration) {
        // Générer un numéro d'activité atomique via SEQUENCE PostgreSQL
        const activityNumber = await generateUniqueActivityNumber(Number(declaration.hunter_id));
        console.log(`🔢 Numéro d'activité généré: ${activityNumber}`);

        const insertResult = await db.execute(sql`
          INSERT INTO hunting_activities (
            activity_number, hunter_id, permit_id, permit_number, species_id, species_name,
            scientific_name, sex, quantity, location, lat, lon,
            hunting_date, photo_data, photo_mime, photo_name,
            source_type, source_id, created_at
          ) VALUES (
            ${activityNumber}, ${declaration.hunter_id}, ${declaration.permit_id}, ${declaration.permit_number},
            ${declaration.espece_id}, ${declaration.nom_espece}, ${declaration.nom_scientifique},
            ${declaration.sexe}, ${declaration.quantity || 1}, ${declaration.location},
            ${declaration.lat}, ${declaration.lon}, ${declaration.created_at},
            ${declaration.photo_data}, ${declaration.photo_mime}, ${declaration.photo_name},
            'guide_declaration', ${declarationId}, COALESCE(${declaration.created_at}, NOW())
          )
        `);

        const insertedActivity = Array.isArray(insertResult) ? insertResult[0] : insertResult;
        console.log(`✅ Déclaration #${declarationId} approuvée et ajoutée aux activités avec numéro ${activityNumber}`);
        console.log(`📝 Activité créée:`, insertedActivity);
      }
    }

    const resultArray = Array.isArray(result) ? result : [];
    if (resultArray.length === 0) {
      return res.status(404).json({ message: 'Déclaration non trouvée' });
    }

    const updatedDecl = resultArray[0];
    void emitCarnetUpdated((req as any).app, {
      hunterId: updatedDecl?.hunter_id ?? null,
      guideId: updatedDecl?.guide_id ?? null,
      userId: updatedDecl?.user_id ?? null,
      action: action === 'approve' ? 'approved' : 'rejected',
      activityId: declarationId,
    });

    res.json({
      message: `Déclaration ${action === 'approve' ? 'approuvée' : 'rejetée'} avec succès`,
      action,
      notes
    });
  } catch (error: any) {
    console.error('Erreur lors de la révision de la déclaration:', error);
    res.status(500).json({ message: 'Échec de la révision de la déclaration' });
  }
});

// Supprimer une déclaration d'espèce
router.delete('/:id', async (req, res) => {
  try {
    const declarationId = Number(req.params.id);

    if (Number.isNaN(declarationId)) {
      return res.status(400).json({ message: 'ID de déclaration invalide' });
    }

    // Vérifier que la déclaration existe
    const [existingDeclaration] = await db.execute(sql`
      SELECT hunter_id, guide_id, user_id, status FROM declaration_especes
      WHERE id = ${declarationId}
    `);

    if (!existingDeclaration) {
      return res.status(404).json({ message: 'Déclaration non trouvée' });
    }

    if (String((existingDeclaration as any).status || '').toLowerCase() === 'rejected') {
      return res.status(403).json({
        message: 'Un prélèvement rejeté ne peut pas être supprimé depuis le carnet de chasse. Veuillez le traiter dans Prélèvements des Chasseurs.',
      });
    }

    // Vérifier les permissions (chasseur concerné, guide concerné ou admin)
    const isOwner = req.user?.hunterId === existingDeclaration.hunter_id;
    const isGuide = req.user?.id === existingDeclaration.user_id;
    const isAdmin = req.user?.role === 'admin' || req.user?.role === 'regional_agent' || req.user?.role === 'sector_agent';

    if (!isOwner && !isGuide && !isAdmin) {
      return res.status(403).json({ message: 'Non autorisé à supprimer cette déclaration' });
    }

    // Supprimer la déclaration et toute activité validée liée
    await db.execute(sql`
      DELETE FROM declaration_especes
      WHERE id = ${declarationId}
    `);
    await db.execute(sql`
      DELETE FROM hunting_activities
      WHERE source_type IN ('guide_declaration', 'direct_declaration') AND source_id = ${declarationId}
    `);

    void emitCarnetUpdated((req as any).app, {
      userId:
        existingDeclaration.guide_id != null && existingDeclaration.user_id != null
          ? Number(existingDeclaration.user_id)
          : null,
      hunterId: existingDeclaration.hunter_id != null ? Number(existingDeclaration.hunter_id) : null,
      guideId: existingDeclaration.guide_id != null ? Number(existingDeclaration.guide_id) : null,
      action: 'deleted',
      activityId: declarationId,
    });

    console.log(`✅ Déclaration #${declarationId} supprimée avec succès`);

    res.json({
      message: 'Déclaration supprimée avec succès'
    });
  } catch (error: any) {
    console.error('❌ Erreur lors de la suppression de la déclaration:', error);
    res.status(500).json({ 
      message: 'Échec de la suppression de la déclaration',
      error: process.env.NODE_ENV === 'development' ? error?.message : undefined
    });
  }
});

export default router;
