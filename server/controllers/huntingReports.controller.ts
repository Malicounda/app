import { Request, Response } from 'express';
import { db } from '../db.js';
import { sql } from 'drizzle-orm';
import crypto from 'crypto';
import { resolveAdministrativeAreas } from '../lib/resolveAdminAreas.js';
import { sendCachedBinary } from '../lib/httpMediaCache.js';
import { readMessageAttachment } from '../lib/messageAttachmentStorage.js';
import { resolveStoredBinary, storeBinaryMedia } from '../lib/objectStorage.js';
import { resolveSpeciesDefaultPhoto } from '../lib/speciesPhotoFallback.js';
import { enqueueBackgroundJob } from '../lib/jobQueue.js';
import { generateUniqueActivityNumber } from '../lib/activityNumber.js';
import { emitCarnetUpdated, emitSocketEventToUser } from '../lib/socketEvents.js';
import { enqueuePrelevementAiAnalysis } from '../lib/speciesAiService.js';
import { getGuideDeclarationValidationConfig } from '../lib/declarationValidationSettings.js';
import { resolveUserTerritorialPilotage } from '../lib/territorialPilotage.js';
import { TtlCache } from '../lib/ttlCache.js';

const staticLookupCache = new TtlCache<number | null>(10 * 60_000, 32);
const speciesTaxableCache = new TtlCache<boolean>(5 * 60_000, 500);

async function resolveChasseDomainId(): Promise<number | null> {
  const cached = staticLookupCache.get('domain:CHASSE');
  if (cached !== undefined) return cached;
  try {
    const dRows: any[] = await db.execute(sql`SELECT id FROM domaines WHERE nom_domaine = 'CHASSE' LIMIT 1` as any);
    const dRow = Array.isArray(dRows) ? dRows[0] : (dRows as any)[0];
    const chasseDomainId = dRow?.id ?? null;
    if (chasseDomainId !== null) {
      staticLookupCache.set('domain:CHASSE', chasseDomainId);
    }
    return chasseDomainId;
  } catch (e) {
    console.warn('⚠️ Erreur récupération domain_id CHASSE:', e);
    return null;
  }
}

async function resolveSpeciesTaxable(speciesId: string): Promise<boolean> {
  const cached = speciesTaxableCache.get(speciesId);
  if (cached !== undefined) return cached;
  const speciesRows: any[] = await db.execute(sql`
    SELECT taxable FROM especes WHERE id = ${speciesId} LIMIT 1
  ` as any);
  const species = Array.isArray(speciesRows) ? speciesRows[0] : (speciesRows as any)[0];
  const isTaxable = species?.taxable !== false;
  speciesTaxableCache.set(speciesId, isTaxable);
  return isTaxable;
}

// Fonction pour vérifier si la quantité demandée ne dépasse pas les taxes restantes
async function verifyTaxAvailability(
  permitId: number,
  speciesId: string,
  speciesName: string,
  requestedQuantity: number,
  hunterId: number
): Promise<{ allowed: boolean; available: number; error?: string }> {
  try {
    // Exécuter les deux requêtes indépendantes en parallèle (taxes achetées + consommées)
    const [taxesRows, usedRows]: [any[], any[]] = await Promise.all([
      db.execute(sql`
        SELECT animal_type, quantity FROM taxes WHERE permit_id = ${permitId}
      `),
      db.execute(sql`
        SELECT COALESCE(quantity, 1) as qty FROM declaration_especes
        WHERE permit_id = ${permitId} AND espece_id = ${speciesId}
          AND (status = 'pending' OR status IS NULL)
        UNION ALL
        SELECT COALESCE(quantity, 1) as qty FROM hunting_activities
        WHERE permit_id = ${permitId} AND species_id = ${speciesId}
      `),
    ]);

    // Fonction de normalisation pour matcher animalType et nom d'espèce
    const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').trim();
    const namesMatch = (a: string, b: string) => {
      const na = normalize(a);
      const nb = normalize(b);
      return na === nb || na.includes(nb) || nb.includes(na);
    };

    // Calculer le total de taxes achetées pour cette espèce
    let totalBought = 0;
    for (const tax of taxesRows) {
      if (namesMatch(tax.animal_type, speciesName)) {
        totalBought += Number(tax.quantity || 0);
      }
    }

    // Calculer la quantité déjà utilisée
    let totalUsed = 0;
    for (const used of usedRows) {
      totalUsed += Number(used.qty || 0);
    }

    const available = Math.max(0, totalBought - totalUsed);

    console.log(`[Tax Check] For permit ${permitId}, species ${speciesName} (${speciesId}): bought=${totalBought}, used=${totalUsed}, available=${available}, requested=${requestedQuantity}`);

    if (requestedQuantity > available) {
      return {
        allowed: false,
        available,
        error: `Quantité demandée (${requestedQuantity}) dépasse les taxes restantes (${available}) pour cette espèce.`
      };
    }

    return { allowed: true, available };
  } catch (error) {
    console.error('Error verifying tax availability:', error);
    return {
      allowed: false,
      available: 0,
      error: 'Erreur lors de la vérification des taxes disponibles'
    };
  }
}

export const createHuntingReport = async (req: Request, res: Response) => {
  try {
    // Try to resolve user id from auth or request body
    const authUser: any = (req as any).user || {};
    const userId = Number(authUser?.id);
    if (!userId || Number.isNaN(userId)) {
      console.log('❌ Utilisateur non authentifié - userId manquant');
      return res.status(401).json({ error: 'Utilisateur non authentifié' });
    }
    const permitNumber = req.body.permitNumber;
    const speciesId = req.body.speciesId;
    const sex = req.body.sex;
    const coordinates = req.body.coordinates;
    // Quantity (anciennement 'observations')
    const rawQuantity = (req.body.quantity ?? req.body.notes ?? req.body.observations);
    const quantity = rawQuantity != null ? parseInt(String(rawQuantity), 10) : NaN;
    const category = req.body.category;
    const nom_espece = req.body.nom_espece;
    const nom_scientifique = req.body.nom_scientifique;
    // Métadonnées GPS optionnelles (rétrocompatibles avec anciens APK)
    const gpsAccuracyRaw = req.body.gpsAccuracy;
    const gpsAccuracy = gpsAccuracyRaw != null && gpsAccuracyRaw !== '' ? Number(gpsAccuracyRaw) : null;
    const gpsApproximate =
      req.body.gpsApproximate === true ||
      String(req.body.gpsApproximate || '').toLowerCase() === 'true';
    const gpsCapturedAt =
      typeof req.body.gpsCapturedAt === 'string' && req.body.gpsCapturedAt.trim()
        ? req.body.gpsCapturedAt.trim()
        : null;

    // Garde-fou serveur anti-horloge dans le futur (> +10 minutes)
    if (gpsCapturedAt) {
      const parsedCapMs = Date.parse(gpsCapturedAt);
      if (Number.isFinite(parsedCapMs) && parsedCapMs > Date.now() + 10 * 60 * 1000) {
        return res.status(400).json({
          message:
            "Date et heure de votre appareil incorrectes (horodatage dans le futur). Veuillez activer la date et l'heure automatiques dans les paramètres de votre appareil, puis réessayer.",
          code: 'CLOCK_FUTURE_SKEW',
        });
      }
    }

    // Location: valeur par défaut enrichie avec précision/indicateur approximatif si fournis
    const accuracyTag =
      gpsAccuracy != null && Number.isFinite(gpsAccuracy) ? ` (±${Math.round(gpsAccuracy)}m)` : '';
    const capturedTag = gpsCapturedAt ? ` [${gpsCapturedAt}]` : '';
    const defaultLocation = coordinates
      ? `${gpsApproximate ? 'GPS approximatif' : 'GPS'}: ${coordinates}${accuracyTag}${capturedTag}`
      : null;
    const rawLocation = typeof req.body.location === 'string' && req.body.location.trim()
      ? req.body.location.trim()
      : null;
    const location = rawLocation
      ? (gpsCapturedAt && !rawLocation.includes('[') ? `${rawLocation}${capturedTag}` : rawLocation)
      : defaultLocation;
    
    // Nouveaux champs pour gérer les déclarations par guides
    const hunterIdRaw = req.body.hunterId;
    const guideIdRaw = req.body.guideId;
    
    // Parser correctement: si c'est "null" (string) ou null ou undefined → null
    const hunterId = (hunterIdRaw && hunterIdRaw !== 'null' && hunterIdRaw !== 'undefined') ? Number(hunterIdRaw) : null;
    const guideId = (guideIdRaw && guideIdRaw !== 'null' && guideIdRaw !== 'undefined') ? Number(guideIdRaw) : null;

    console.log('Données extraites:', { userId, permitNumber, speciesId, sex, coordinates, quantity, category, nom_espece, nom_scientifique, location, hunterId, guideId });
    console.log('🔍 DEBUG guideId:', { guideIdRaw, guideId, type: typeof guideId, isNull: guideId === null, isFalsy: !guideId });

    if (!userId || !permitNumber || !speciesId || !sex || !coordinates) {
      console.log('❌ Champs requis manquants');
      return res.status(400).json({ error: 'Champs requis manquants: userId, permitNumber, speciesId, sex, coordinates' });
    }

    if (!Number.isFinite(quantity) || quantity <= 0) {
      return res.status(400).json({ error: 'Quantité invalide ou manquante (nombre entier > 0 requis)' });
    }

    // Parse coordinates like "lat, lon"
    let lat: number | null = null;
    let lon: number | null = null;
    if (typeof coordinates === 'string') {
      const [a, b] = coordinates.split(',').map((s: string) => parseFloat(s.trim()));
      if (!isNaN(a) && !isNaN(b)) {
        lat = a;
        lon = b;
      }
    }
    if (lat == null || lon == null) {
      return res.status(400).json({ error: 'Coordonnées GPS invalides' });
    }

    // Optional photo from Multer (multipart rétrocompatible anciennes APK) OU photoStorageKey (JSON outbox Étape 5)
    const file = (req as any).file as Express.Multer.File | undefined;
    const photoStorageKeyRaw =
      typeof req.body.photoStorageKey === 'string' ? req.body.photoStorageKey.trim() : '';
    const expectedPhotoSha256 =
      typeof req.body.photoSha256 === 'string' ? req.body.photoSha256.trim().toLowerCase() : '';

    if (!file?.buffer && photoStorageKeyRaw && !/^[a-zA-Z0-9_-]{8,128}$/.test(photoStorageKeyRaw)) {
      return res.status(422).json({
        error: 'Clé photoStorageKey invalide',
        code: 'invalidPhotoStorageKey',
      });
    }

    // Exécuter en parallèle les lectures indépendantes (PostGIS + permis + espèce + domaine + guide + pièce jointe)
    const finalHunterId: number | null = hunterId || null;

    const resolveGuideTask = async (): Promise<number | null> => {
      if (!guideId) return null;
      let resolvedGuideId = guideId;
      try {
        const gRows: any[] = await db.execute(sql`
          SELECT id FROM hunting_guides WHERE id = ${guideId} OR user_id = ${guideId} LIMIT 1
        ` as any);
        if (gRows?.[0]?.id) {
          resolvedGuideId = Number(gRows[0].id);
        }
      } catch {}

      const associationRows: any[] = await db.execute(sql`
        SELECT guide_id 
        FROM guide_hunter_associations 
        WHERE hunter_id = ${finalHunterId} AND guide_id = ${resolvedGuideId} AND is_active = true 
        LIMIT 1
      ` as any);
      const association = Array.isArray(associationRows) ? associationRows[0] : (associationRows as any)[0];
      if (!association) {
        console.warn(`⚠️ Aucune association active trouvée entre guide ${resolvedGuideId} et chasseur ${finalHunterId}`);
      }
      return resolvedGuideId;
    };

    const [
      adminAreas,
      permitRows,
      chasseDomainId,
      isSpeciesTaxable,
      finalGuideId,
      preloadedAttachment,
    ] = await Promise.all([
      resolveAdministrativeAreas(lat, lon),
      db.execute(
        sql`SELECT id, status, expiry_date, metadata FROM permits WHERE permit_number = ${permitNumber} LIMIT 1` as any
      ) as Promise<any[]>,
      resolveChasseDomainId(),
      speciesId !== 'custom' && finalHunterId
        ? resolveSpeciesTaxable(String(speciesId))
        : Promise.resolve(false),
      resolveGuideTask(),
      !file?.buffer && photoStorageKeyRaw
        ? readMessageAttachment(photoStorageKeyRaw)
        : Promise.resolve(null),
    ]);

    const { arrondissement, commune, departement, region } = adminAreas;

    // Vérifier la validité du permis (avant tout upload média S3 pour éviter les objets orphelins)
    const permit = Array.isArray(permitRows) ? permitRows[0] : (permitRows as any)[0];
    const permitId = permit?.id ?? null;

    if (permit) {
      const pStatus = String(permit.status || '').toLowerCase();
      const todayIsoDate = new Date().toISOString().slice(0, 10);
      const pExpiryIso = permit.expiry_date ? new Date(permit.expiry_date).toISOString().slice(0, 10) : null;
      const isExpired = Boolean(pExpiryIso && pExpiryIso < todayIsoDate);

      if (pStatus !== 'active' || isExpired) {
        return res.status(409).json({
          error: isExpired
            ? 'Conflit : le permis sélectionné est expiré.'
            : 'Conflit : le permis sélectionné est suspendu ou inactif.',
          code: isExpired ? 'permitExpired' : 'permitInactive',
        });
      }
    }

    if (finalGuideId) {
      // Un guide ne peut pas utiliser un permis inexistant ou épuisé (>= 2 renouvellements)
      let renewalCount = 0;
      try {
        let m = permit?.metadata;
        if (typeof m === 'string') m = JSON.parse(m);
        if (m && Array.isArray(m.renewals)) renewalCount = m.renewals.length;
        else if (m && typeof m.renewalCount === 'number') renewalCount = m.renewalCount;
      } catch {}
      const isExhausted = renewalCount >= 2;
      if (!permitId || isExhausted) {
        return res.status(409).json({
          error: "Déclaration refusée: le permis est épuisé (>=2 renouvellements) ou introuvable pour une déclaration par guide.",
          code: 'permitInvalidOrExhausted',
        });
      }
    }

    // Valider la photo pré-téléversée (SHA-256) avant écriture
    let photoBufferToStore: Buffer | null = null;
    let photo_mime: string | null = null;
    let photo_name: string | null = null;
    let precomputedSha256: string | null = null;

    if (file && file.buffer) {
      photoBufferToStore = file.buffer;
      photo_mime = file.mimetype || null;
      photo_name = file.originalname || null;
    } else if (photoStorageKeyRaw) {
      if (!preloadedAttachment || !preloadedAttachment.buffer || preloadedAttachment.buffer.length === 0) {
        return res.status(422).json({
          error: 'Photo pré-téléversée introuvable sur le serveur',
          code: 'photoStorageKeyMissing',
        });
      }
      const actualSha256 = crypto
        .createHash('sha256')
        .update(preloadedAttachment.buffer)
        .digest('hex');
      if (expectedPhotoSha256 && actualSha256 !== expectedPhotoSha256) {
        return res.status(422).json({
          error: 'Intégrité SHA-256 de la photo non conforme',
          code: 'photoSha256Mismatch',
        });
      }
      photoBufferToStore = preloadedAttachment.buffer;
      precomputedSha256 = actualSha256;
      photo_mime =
        typeof req.body.photoMime === 'string' && req.body.photoMime.trim()
          ? req.body.photoMime.trim()
          : 'image/webp';
      photo_name =
        typeof req.body.photoName === 'string' && req.body.photoName.trim()
          ? req.body.photoName.trim()
          : `${photoStorageKeyRaw}.webp`;
    }

    // Vérifier que la quantité ne dépasse pas les taxes disponibles (pour les espèces listées ET taxables)
    if (speciesId !== 'custom' && permitId && finalHunterId && isSpeciesTaxable) {
      const taxCheck = await verifyTaxAvailability(
        permitId,
        speciesId,
        nom_espece,
        quantity,
        finalHunterId
      );

      if (!taxCheck.allowed) {
        return res.status(409).json({
          error: taxCheck.error,
          available: taxCheck.available
        });
      }
    }

    const persistPhoto = async (): Promise<{ photo_data: string | null; photo_checksum: string | null }> => {
      if (!photoBufferToStore) return { photo_data: null, photo_checksum: null };
      const stored = await storeBinaryMedia(photoBufferToStore, {
        namespace: 'harvests',
        mime: photo_mime,
        originalName: photo_name,
      });
      const checksum = precomputedSha256 ?? stored.sha256;
      if (stored.backend === 's3' && stored.key) {
        void enqueueBackgroundJob('media:audit-s3', {
          table: 'hunting_reports',
          recordId: null,
          s3Key: stored.key,
          expectedSha256: checksum,
        });
      }
      return { photo_data: stored.storedValue, photo_checksum: checksum };
    };

    if (finalGuideId) {
      const [{ photo_data, photo_checksum }, validationConfig] = await Promise.all([
        persistPhoto(),
        getGuideDeclarationValidationConfig(),
      ]);
      const shouldAutoApprove = validationConfig.autoApproveImmediate;
      // Cas GUIDE: en attente par défaut, ou validée immédiatement selon l'option administrative
      const insertQuery = sql`
        INSERT INTO declaration_especes (
          user_id, hunter_id, guide_id, permit_id, permit_number,
          category, espece_id, nom_espece, nom_scientifique,
          sexe, quantity, lat, lon, location,
          arrondissement, commune, departement, region,
          photo_data, photo_mime, photo_name, photo_checksum,
          status, reviewed_at, review_notes, domain_id
        ) VALUES (
          ${userId}, ${finalHunterId}, ${finalGuideId}, ${permitId}, ${permitNumber},
          ${category ?? null}, ${speciesId}, ${nom_espece ?? null}, ${nom_scientifique ?? null},
          ${sex}, ${quantity}, ${lat}, ${lon}, ${location ?? null},
          ${arrondissement ?? null}, ${commune ?? null}, ${departement ?? null}, ${region ?? null},
          ${photo_data}, ${photo_mime}, ${photo_name}, ${photo_checksum},
          ${shouldAutoApprove ? 'approved' : 'pending'},
          ${shouldAutoApprove ? sql`NOW()` : null},
          ${shouldAutoApprove ? 'Validation automatique (option administrative)' : null},
          ${chasseDomainId}
        )
        RETURNING id, created_at
      `;

      const result: any[] = await db.execute(insertQuery as any);
      const row = Array.isArray(result) ? result[0] : (result as any)[0];

      let autoApprovedActId: number | null = null;
      if (shouldAutoApprove && row?.id) {
        const activityNumber = await generateUniqueActivityNumber(Number(finalHunterId));
        const autoRes: any[] = (await db.execute(sql`
          INSERT INTO hunting_activities (
            activity_number, hunter_id, permit_id, permit_number, species_id, species_name,
            scientific_name, sex, quantity, location, lat, lon,
            region, departement, arrondissement, commune,
            hunting_date, photo_data, photo_mime, photo_name,
            source_type, source_id, domain_id, created_at
          ) VALUES (
            ${activityNumber}, ${finalHunterId}, ${permitId}, ${permitNumber},
            ${speciesId}, ${nom_espece ?? null}, ${nom_scientifique ?? null},
            ${sex}, ${quantity}, ${location ?? null}, ${lat}, ${lon},
            ${region ?? null}, ${departement ?? null}, ${arrondissement ?? null}, ${commune ?? null},
            ${row.created_at ?? sql`NOW()`}, ${photo_data ?? null}, ${photo_mime ?? null}, ${photo_name ?? null},
            'guide_declaration', ${row.id}, ${chasseDomainId}, COALESCE(${row.created_at ?? null}, NOW())
          )
          RETURNING id
        ` as any)) as any[];
        if (autoRes?.[0]?.id != null) autoApprovedActId = Number(autoRes[0].id);
      }

      if (autoApprovedActId || row?.id) {
        enqueuePrelevementAiAnalysis(
          autoApprovedActId ? 'activity' : 'declaration',
          autoApprovedActId ?? row?.id,
          nom_espece ?? null,
          () => {
            void emitCarnetUpdated((req as any).app, {
              userId,
              hunterId: finalHunterId,
              guideId: finalGuideId,
              action: 'updated',
              activityId: autoApprovedActId ?? row?.id ?? null,
            });
          }
        );
      }

      void emitCarnetUpdated((req as any).app, {
        userId,
        hunterId: finalHunterId,
        guideId: finalGuideId,
        action: shouldAutoApprove ? 'approved' : 'created',
        activityId: row?.id ?? null,
      });

      // Notifier le chasseur concerné (in-app + Socket.IO + push FCM avec lien profond)
      void (async () => {
        try {
          const hunterUserRows: any[] = (await db.execute(
            sql`SELECT id FROM users WHERE hunter_id = ${finalHunterId} LIMIT 1` as any
          )) as any[];
          const hunterUser = Array.isArray(hunterUserRows)
            ? hunterUserRows[0]
            : (hunterUserRows as any)?.rows?.[0];
          const hunterUserId = Number(hunterUser?.id || 0);
          if (!hunterUserId) return;

          const speciesLabel = String(nom_espece || 'Espèce déclarée').trim();
          const qtyLabel = Number(quantity) > 1 ? ` (Qté : ${quantity})` : '';
          const title = shouldAutoApprove
            ? 'Prise ajoutée au carnet'
            : 'Nouvelle déclaration à valider';
          const body = shouldAutoApprove
            ? `Votre guide a déclaré ${speciesLabel}${qtyLabel}.`
            : `Votre guide a déclaré ${speciesLabel}${qtyLabel}. Vous avez ${validationConfig.autoApproveDelayHours}h pour valider ou rejeter.`;
          const targetRoute = shouldAutoApprove ? '/hunting-activities' : '/hunting-declarations';

          await db.execute(sql`
            INSERT INTO notifications (user_id, alert_id, message, is_read, type, status, created_at, updated_at)
            VALUES (
              ${hunterUserId},
              NULL,
              ${`${title} : ${body}`},
              false,
              'GUIDE_DECLARATION',
              'NON_LU',
              NOW(),
              NOW()
            )
          ` as any);

          emitSocketEventToUser((req as any).app, hunterUserId, 'unread:updated', { scope: 'alerts' });

          const notifService = ((req as any).app as any)?.notificationService;
          if (notifService && typeof notifService.sendToUser === 'function') {
            await notifService.sendToUser(hunterUserId, {
              title,
              body,
              data: {
                type: 'GUIDE_DECLARATION',
                targetId: String(row?.id ?? ''),
                route: targetRoute,
              },
            });
          }
        } catch (notifErr) {
          console.warn('[huntingReports] Notification chasseur ignorée:', notifErr);
        }
      })();

      return res.status(201).json({
        ok: true,
        id: row?.id,
        created_at: row?.created_at,
        status: shouldAutoApprove ? 'approved' : 'pending',
      });
    } else {
      // Cas CHASSEUR (déclaration directe): on n'insère PAS dans declaration_especes, 
      // on crée directement une activité validée dans hunting_activities
      try {
        // Exécuter le stockage photo S3 et la séquence PostgreSQL en parallèle avant l'INSERT atomique
        const [{ photo_data }, activityNumber] = await Promise.all([
          persistPhoto(),
          generateUniqueActivityNumber(Number(finalHunterId)),
        ]);

        const insertAct = sql`
          INSERT INTO hunting_activities (
            activity_number, hunter_id, permit_id, permit_number, species_id, species_name,
            scientific_name, sex, quantity, location, lat, lon,
            region, departement, arrondissement, commune,
            hunting_date, photo_data, photo_mime, photo_name,
            source_type, source_id, domain_id, created_at
          ) VALUES (
            ${activityNumber}, ${finalHunterId}, ${permitId}, ${permitNumber},
            ${speciesId}, ${nom_espece ?? null}, ${nom_scientifique ?? null},
            ${sex}, ${quantity}, ${location ?? null}, ${lat}, ${lon},
            ${region ?? null}, ${departement ?? null}, ${arrondissement ?? null}, ${commune ?? null},
            NOW(), ${photo_data ?? null}, ${photo_mime ?? null}, ${photo_name ?? null},
            'direct_declaration', NULL, ${chasseDomainId}, NOW()
          )
          RETURNING id, created_at
        ` as any;

        const actRes: any[] = await db.execute(insertAct);
        const actRow = Array.isArray(actRes) ? actRes[0] : (actRes as any)[0];
        if (actRow?.id) {
          enqueuePrelevementAiAnalysis('activity', Number(actRow.id), nom_espece ?? null, () => {
            void emitCarnetUpdated((req as any).app, {
              userId,
              hunterId: finalHunterId,
              guideId: null,
              action: 'updated',
              activityId: actRow?.id ?? null,
            });
          });
        }
        void emitCarnetUpdated((req as any).app, {
          userId,
          hunterId: finalHunterId,
          guideId: null,
          action: 'created',
          activityId: actRow?.id ?? null,
        });
        return res.status(201).json({
          ok: true,
          id: actRow?.id,
          activityNumber,
          created_at: actRow?.created_at,
        });
      } catch (e) {
        console.error('❌ Erreur lors de la création de hunting_activities pour déclaration directe:', e);
        return res.status(500).json({ error: 'Failed to create direct hunting activity' });
      }
    }
  } catch (error: any) {
    console.error('Error creating hunting report:', error);
    return res.status(500).json({ error: 'Failed to create hunting report' });
  }
};

export const getHuntingReports = async (req: Request, res: Response) => {
  try {
    const authUser: any = (req as any).user || {};
    const role: string = String(authUser?.role || '').toLowerCase();
    const isAdmin = role.includes('admin') || Boolean(authUser?.isSuperAdmin);
    const isRegional = role.includes('regional');
    const isSector = role.includes('sector') || role.includes('secteur') || role.includes('sub-agent');
    // Certains comptes ont le role générique "agent" sans qualifier "regional"; on les traite comme agents
    const isAgentGeneric = !isRegional && !isSector && role.includes('agent');

    const normalizeGeoValue = (val: unknown): string =>
      String(val || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/['’\-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const sqlNormExpr = (col: any) =>
      sql`LOWER(TRIM(REGEXP_REPLACE(TRANSLATE(COALESCE(${col}, ''), 'àáâãäåçèéêëìíîïñòóôõöùúûüýÿÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜÝ''’-', 'aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY   '), '\\s+', ' ', 'g')))`;

    // Query params
    const scope = String((req.query.scope as string) || '').toLowerCase();
    const limitRaw = Number((req.query.limit as string) || 500);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 5000) : 500;

    // Backward compatibility: user's own reports by default
    const requestedUserId = Number((req.query.userId as string) || authUser?.id);

    // Build WHERE conditions based on permissions (robuste, insensible aux accents + fallback PostGIS)
    let whereSql: any = null;
    try {
      const pilotage =
        (req as any).territorialPilotage ||
        (await resolveUserTerritorialPilotage(Number(authUser?.id)));
      const pilotageLevel = pilotage?.level || null;

      if ((isAdmin && scope === 'all') || pilotageLevel === 'national') {
        // National (admin scope=all ou cadre Pilotage national): pas de filtre géographique
        whereSql = sql`TRUE`;
      } else if (pilotageLevel === 'regional' && pilotage?.region) {
        const regNorm = normalizeGeoValue(pilotage.region);
        whereSql = sql`(
          ${sqlNormExpr(sql`de.region`)} = ${regNorm}
          OR ${sqlNormExpr(sql`de.region`)} LIKE ${'%' + regNorm + '%'}
          OR (
            de.lat IS NOT NULL AND de.lon IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM regions r
              WHERE ${sqlNormExpr(sql`r.nom`)} = ${regNorm}
                AND ST_Intersects(r.geom, ST_Transform(ST_SetSRID(ST_Point(de.lon, de.lat), 4326), ST_SRID(r.geom)))
            )
          )
        )` as any;
      } else if (pilotageLevel === 'departemental' && pilotage?.departement) {
        const deptNorm = normalizeGeoValue(pilotage.departement);
        whereSql = sql`(
          ${sqlNormExpr(sql`de.departement`)} = ${deptNorm}
          OR ${sqlNormExpr(sql`de.departement`)} LIKE ${'%' + deptNorm + '%'}
          OR (
            de.lat IS NOT NULL AND de.lon IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM departements d
              WHERE ${sqlNormExpr(sql`d.nom`)} = ${deptNorm}
                AND ST_Intersects(d.geom, ST_Transform(ST_SetSRID(ST_Point(de.lon, de.lat), 4326), ST_SRID(d.geom)))
            )
          )
        )` as any;
      } else if (pilotageLevel === 'arrondissement' && (pilotage?.arrondissement || pilotage?.departement)) {
        const targetNorm = normalizeGeoValue(pilotage.arrondissement || pilotage.departement);
        whereSql = pilotage.arrondissement
          ? (sql`(${sqlNormExpr(sql`de.arrondissement`)} = ${targetNorm} OR ${sqlNormExpr(sql`de.arrondissement`)} LIKE ${'%' + targetNorm + '%'})` as any)
          : (sql`(
              ${sqlNormExpr(sql`de.departement`)} = ${targetNorm}
              OR ${sqlNormExpr(sql`de.departement`)} LIKE ${'%' + targetNorm + '%'}
              OR (
                de.lat IS NOT NULL AND de.lon IS NOT NULL
                AND EXISTS (
                  SELECT 1 FROM departements d
                  WHERE ${sqlNormExpr(sql`d.nom`)} = ${targetNorm}
                    AND ST_Intersects(d.geom, ST_Transform(ST_SetSRID(ST_Point(de.lon, de.lat), 4326), ST_SRID(d.geom)))
                )
              )
            )` as any);
      } else if (isRegional || isSector || isAgentGeneric) {
        // Récupérer la circonscription de l'agent depuis PostgreSQL (avec fallback sur req.user)
        const agentRows: any[] = await db.execute(sql`
          SELECT region, departement FROM users WHERE id = ${authUser.id} LIMIT 1
        ` as any);
        const agent = agentRows?.[0];
        const rawRegion = String(agent?.region || authUser?.region || '').trim();
        const rawDept = String(agent?.departement || authUser?.departement || authUser?.zone || '').trim();
        const regionNorm = normalizeGeoValue(rawRegion);
        const deptNorm = normalizeGeoValue(rawDept);

        if ((isSector || Boolean(deptNorm)) && deptNorm) {
          // Agent de secteur : uniquement les espèces abattues dans sa circonscription (département)
          whereSql = sql`(
            ${sqlNormExpr(sql`de.departement`)} = ${deptNorm}
            OR ${sqlNormExpr(sql`de.departement`)} LIKE ${'%' + deptNorm + '%'}
            OR (
              de.lat IS NOT NULL AND de.lon IS NOT NULL
              AND EXISTS (
                SELECT 1 FROM departements d
                WHERE ${sqlNormExpr(sql`d.nom`)} = ${deptNorm}
                  AND ST_Intersects(d.geom, ST_Transform(ST_SetSRID(ST_Point(de.lon, de.lat), 4326), ST_SRID(d.geom)))
              )
            )
          )` as any;
          console.log(`[getHuntingReports] Sector filter: region=${regionNorm}, departement=${deptNorm}`);
        } else if (regionNorm) {
          // Agent régional : uniquement les espèces abattues dans sa région
          whereSql = sql`(
            ${sqlNormExpr(sql`de.region`)} = ${regionNorm}
            OR ${sqlNormExpr(sql`de.region`)} LIKE ${'%' + regionNorm + '%'}
            OR (
              de.lat IS NOT NULL AND de.lon IS NOT NULL
              AND EXISTS (
                SELECT 1 FROM regions r
                WHERE ${sqlNormExpr(sql`r.nom`)} = ${regionNorm}
                  AND ST_Intersects(r.geom, ST_Transform(ST_SetSRID(ST_Point(de.lon, de.lat), 4326), ST_SRID(r.geom)))
              )
            )
          )` as any;
          console.log(`[getHuntingReports] Regional filter: region=${regionNorm}`);
        } else {
          console.warn(`[getHuntingReports] Agent ${authUser.id} has no region/departement defined, returning no results.`);
          return res.json([]);
        }
      } else {
        // Par défaut: seulement les déclarations de l'utilisateur courant
        if (!requestedUserId) return res.status(400).json({ error: 'userId manquant' });
        whereSql = sql`de.user_id = ${requestedUserId}`;
      }
    } catch (buildErr) {
      console.warn('[getHuntingReports] WHERE build failed, falling back to user scope:', buildErr);
      // Repli sécurisé: utilisateur courant ou TRUE si admin all
      if (isAdmin && scope === 'all') whereSql = sql`TRUE`;
      else if (requestedUserId) whereSql = sql`de.user_id = ${requestedUserId}`;
      else whereSql = sql`FALSE`; // aucun résultat si on ne sait pas filtrer proprement
    }

    const query = sql`
      SELECT 
        de.id,
        de.user_id,
        de.hunter_id,
        de.guide_id,
        de.permit_number,
        de.espece_id,
        de.nom_espece,
        de.nom_scientifique,
        de.sexe,
        de.location,
        de.quantity,
        de.lat,
        de.lon,
        de.created_at,
        (de.photo_data IS NOT NULL) AS photo_available,
        de.arrondissement,
        de.commune,
        de.departement,
        de.region,
        h.first_name AS hunter_first_name,
        h.last_name AS hunter_last_name
      FROM declaration_especes de
      LEFT JOIN hunters h ON h.id = de.hunter_id
      WHERE ${whereSql} AND COALESCE(de.status, 'pending') <> 'approved'
      ORDER BY de.created_at DESC, de.id DESC
      LIMIT ${limit}
    ` as any;

    console.log(`[getHuntingReports] Executing hunting reports query`);
    const rows: any[] = await db.execute(query);
    
    console.log(`[getHuntingReports] *** RESULTS: ${rows.length} rows found ***`);
    if (rows.length > 0) {
      console.log(`[getHuntingReports] First result:`, rows[0]);
    }

    const items = (rows || []).map((r: any) => ({
      id: r.id,
      userId: r.user_id,
      hunterId: r.hunter_id,
      guideId: r.guide_id,
      permitNumber: r.permit_number,
      speciesId: r.espece_id,
      speciesName: r.nom_espece,
      scientificName: r.nom_scientifique,
      sex: r.sexe,
      location: r.location,
      quantity: r.quantity,
      lat: r.lat,
      lon: r.lon,
      date: r.created_at,
      photoAvailable: !!r.photo_available,
      arrondissement: r.arrondissement || null,
      commune: r.commune || null,
      departement: r.departement || null,
      region: r.region || null,
      hunterName: [r.hunter_first_name, r.hunter_last_name].filter(Boolean).join(' ').trim() || null,
    }));

    return res.json(items);
  } catch (error) {
    console.error('Error fetching hunting reports:', error);
    return res.status(500).json({ error: 'Failed to fetch hunting reports' });
  }
};

export const getHuntingReportPhoto = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: 'id manquant' });

    const rows: any[] = await db.execute(sql`
      SELECT photo_data, photo_mime, photo_name, espece_id, nom_espece, nom_scientifique
      FROM declaration_especes
      WHERE id = ${id}
      LIMIT 1
    ` as any);
    const row = Array.isArray(rows) ? rows[0] : (rows as any)[0];

    if (row?.photo_data) {
      const binary = await resolveStoredBinary(row.photo_data);
      if (binary && binary.length > 0) {
        return sendCachedBinary(req, res, binary, {
          mime: row.photo_mime || 'image/jpeg',
          filename: row.photo_name || null,
          disposition: 'inline',
          etagPrefix: `hr-${id}`,
        });
      }
    }

    // Fallback sur la photo d'illustration par défaut de l'espèce (`especes`) pour la Carte
    const speciesFallback = await resolveSpeciesDefaultPhoto({
      speciesId: row?.espece_id,
      speciesName: row?.nom_espece ?? null,
      scientificName: row?.nom_scientifique ?? null,
    });
    if (speciesFallback) {
      return sendCachedBinary(req, res, speciesFallback.binary, {
        mime: speciesFallback.mime,
        filename: speciesFallback.filename,
        disposition: 'inline',
        etagPrefix: speciesFallback.etagPrefix,
      });
    }

    return res.status(404).json({ error: 'Photo non trouvée' });
  } catch (error) {
    console.error('Error fetching hunting report photo:', error);
    return res.status(500).json({ error: 'Failed to fetch photo' });
  }
};
