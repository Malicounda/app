import { and, eq, sql } from 'drizzle-orm';
import { NextFunction, Request, Response } from 'express';
import { agents, alerts, notifications, rolesMetier, userDomains, users } from '../../shared/schema.js';
import { db } from '../db.js';
import { storage } from '../storage.js';
import { persistMessageAttachment, readMessageAttachment } from '../lib/messageAttachmentStorage.js';
import { alertMatchesSupervisorZone, supervisorReceivesAlert } from '../lib/alertZoneScope.js';
import { resolveAdministrativeAreas } from '../lib/resolveAdminAreas.js';
import { resolveUserTerritorialPilotage } from '../lib/territorialPilotage.js';
import { parsePaginationParams, setPaginationHeaders } from '../lib/pagination.js';
import { emitSocketEventToUser } from '../lib/socketEvents.js';
import { extractExpectedVersion, sendVersionConflict } from '../lib/optimisticLock.js';
const DEBUG_LOGS = process.env.DEBUG_GEO === '1';

export type AlertTreatmentStatus = 'nouvelle' | 'en_cours' | 'resolue';

let alertTreatmentColumnsPromise: Promise<void> | null = null;
async function ensureAlertTreatmentColumns(): Promise<void> {
  if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) {
    return;
  }
  if (!alertTreatmentColumnsPromise) {
    alertTreatmentColumnsPromise = (async () => {
      await db.execute(sql`
        ALTER TABLE alerts
        ADD COLUMN IF NOT EXISTS treatment_status TEXT NOT NULL DEFAULT 'nouvelle',
        ADD COLUMN IF NOT EXISTS treated_by_user_id INTEGER,
        ADD COLUMN IF NOT EXISTS treated_at TIMESTAMP,
        ADD COLUMN IF NOT EXISTS resolution_note TEXT
      `);
    })().catch((err) => {
      alertTreatmentColumnsPromise = null;
      throw err;
    });
  }
  return alertTreatmentColumnsPromise;
}

function normalizeTreatmentStatus(value: unknown): AlertTreatmentStatus {
  const s = String(value || '').trim().toLowerCase();
  if (s === 'en_cours') return 'en_cours';
  if (s === 'resolue') return 'resolue';
  return 'nouvelle';
}

function formatTreatedByName(
  firstName?: string | null,
  lastName?: string | null,
  grade?: string | null
): string | null {
  const parts = [grade, firstName, lastName].filter((p) => typeof p === 'string' && p.trim().length > 0).map((p) => String(p).trim());
  return parts.length > 0 ? parts.join(' ') : null;
}

// Enum pour les rôles utilisateur (équivalent Prisma)
enum user_role {
  admin = 'admin',
  hunter = 'hunter',
  agent = 'agent',
  sub_agent = 'sub-agent',
  hunting_guide = 'hunting-guide',
  amodiataire = 'amodiataire'
}

// Type pour l'utilisateur authentifié
interface AuthenticatedUser {
    id: number;
    username: string;
    email: string;
    first_name: string | null;
    last_name: string | null;
    role: user_role;
    region: string | null;
    departement: string | null;
};

// Helper: déduire Région et Département strictement depuis les coordonnées (PostGIS)
async function resolveRegionDeptFromCoords(lat: number, lon: number): Promise<{ region: string | null; departement: string | null }> {
  if (DEBUG_LOGS) console.debug(`[resolveRegionDeptFromCoords] Résolution pour lat=${lat}, lon=${lon}`);
  try {
        // 1) Résoudre d'abord le département ET sa région en une requête
        let depJoinRows: any[] = await db.execute(sql`
            SELECT d.nom AS departement, r.nom AS region
            FROM departements d
            JOIN regions r ON r.id = d.region_id
            WHERE d.geom IS NOT NULL AND ST_Intersects(
                d.geom,
                ST_Transform(ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326), ST_SRID(d.geom))
            )
            ORDER BY ST_Area(d.geom) ASC
            LIMIT 1
        ` as any);
        if (!Array.isArray(depJoinRows)) depJoinRows = [];
        if (DEBUG_LOGS) console.debug(`[resolveRegionDeptFromCoords] Dép./Rég. (lon,lat): dep=${depJoinRows[0]?.departement ?? 'AUCUN'}, reg=${depJoinRows[0]?.region ?? 'AUCUNE'}`);

        // 2) Fallback inversion lat/lon si non trouvé
        if (depJoinRows.length === 0) {
            if (DEBUG_LOGS) console.debug(`[resolveRegionDeptFromCoords] Tentative inversion lat/lon pour dép./rég.`);
            const swappedDepJoin = await db.execute(sql`
                SELECT d.nom AS departement, r.nom AS region
                FROM departements d
                JOIN regions r ON r.id = d.region_id
                WHERE d.geom IS NOT NULL AND ST_Intersects(
                    d.geom,
                    ST_Transform(ST_SetSRID(ST_MakePoint(${lat}, ${lon}), 4326), ST_SRID(d.geom))
                )
                ORDER BY ST_Area(d.geom) ASC
                LIMIT 1
            ` as any);
            const arr = Array.isArray(swappedDepJoin) ? swappedDepJoin : [];
            if (arr.length > 0) {
                depJoinRows = arr;
                if (DEBUG_LOGS) console.debug(`[resolveRegionDeptFromCoords] Dép./Rég. après inversion: dep=${arr[0]?.departement}, reg=${arr[0]?.region}`);
            }
        }

        const departement = depJoinRows[0]?.departement ?? null;
        const region = depJoinRows[0]?.region ?? null;
        if (DEBUG_LOGS) console.log(`[resolveRegionDeptFromCoords] RÉSULTAT FINAL: département="${departement}", région="${region}"`);
        return { region, departement };
  } catch (e) {
      console.warn('[resolveRegionDeptFromCoords] échec résolution via PostGIS:', e);
      return { region: null, departement: null };
  }
}

// Helper: résoudre le périmètre d'alertes d'un amodiataire (ses zones amodiées + ses guides & chasseurs associés)
async function resolveAmodiataireAlertScope(amodiataireUserId: number): Promise<{
    amoId: number | null;
    linkedSenderUserIds: number[];
}> {
    const asArr = (res: any): any[] => (Array.isArray(res) ? res : res?.rows || []);
    try {
        const amoRows = asArr(
            await db.execute(sql`
                SELECT id FROM amodiataires WHERE user_id = ${amodiataireUserId} LIMIT 1
            `)
        );
        const amoId = amoRows[0]?.id ? Number(amoRows[0].id) : null;
        if (!amoId) return { amoId: null, linkedSenderUserIds: [] };

        const senderIds = new Set<number>();

        // 1) Guides rattachés aux zones amodiées de cet amodiataire
        const guideRows = asArr(
            await db.execute(sql`
                SELECT DISTINCT hg.id AS "guideId", hg.user_id AS "userId"
                FROM hunting_guides hg
                LEFT JOIN zone_guides zg ON zg.guide_id = hg.id
                JOIN zones z ON z.id = COALESCE(hg.zone_id, zg.zone_id)
                WHERE z.amodiataire_id = ${amoId}
            `)
        );
        const guideIds: number[] = [];
        for (const g of guideRows) {
            if (g.guideId != null) guideIds.push(Number(g.guideId));
            if (g.userId != null) senderIds.add(Number(g.userId));
        }

        // 2) Chasseurs associés à ces guides
        if (guideIds.length > 0) {
            const guideIdsSql = sql.join(guideIds.map((id) => sql`${id}`), sql`, `);
            const hunterRows = asArr(
                await db.execute(sql`
                    SELECT DISTINCT h.user_id AS "userId"
                    FROM guide_hunter_associations gha
                    JOIN hunters h ON h.id = gha.hunter_id
                    WHERE gha.guide_id IN (${guideIdsSql})
                      AND h.user_id IS NOT NULL
                `)
            );
            for (const h of hunterRows) {
                if (h.userId != null) senderIds.add(Number(h.userId));
            }
        }

        return { amoId, linkedSenderUserIds: Array.from(senderIds).filter((id) => Number.isFinite(id) && id > 0) };
    } catch (err) {
        console.warn('[Alerts Controller] resolveAmodiataireAlertScope error:', err);
        return { amoId: null, linkedSenderUserIds: [] };
    }
}

// Helper: construire la condition SQL des alertes visibles pour un amodiataire (guides & chasseurs de sa zone)
function buildAmodiataireAlertMatchCondition(
    amodiataireUserId: number,
    amoId: number | null,
    linkedSenderUserIds: number[]
) {
    const senderMatch = linkedSenderUserIds.length > 0
        ? sql`a.sender_id IN (${sql.join(linkedSenderUserIds.map((id) => sql`${id}`), sql`, `)})`
        : sql`FALSE`;

    const spatialMatch = amoId != null
        ? sql`(
            a.lat IS NOT NULL
            AND a.lon IS NOT NULL
            AND EXISTS (
                SELECT 1 FROM zones z
                WHERE z.amodiataire_id = ${amoId}
                  AND z.geometry IS NOT NULL
                  AND ST_Intersects(
                      ST_Transform(ST_Force2D(z.geometry), 4326),
                      ST_SetSRID(ST_MakePoint(a.lon, a.lat), 4326)
                  )
            )
        )`
        : sql`FALSE`;

    return sql`(
        (
            LOWER(COALESCE(u.role::text, '')) IN ('hunter', 'hunting-guide')
            AND (${senderMatch} OR ${spatialMatch})
        )
        OR n.user_id = ${amodiataireUserId}
    )`;
}

// Compte des notifications non lues pour l'utilisateur authentifié
export const getUnreadAlertsCount = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const authenticatedUser = req.user as unknown as AuthenticatedUser;
        if (!authenticatedUser || !authenticatedUser.id) {
            return res.status(403).json({ message: "Utilisateur non authentifié." });
        }

        if (String(authenticatedUser.role || '').toLowerCase() === 'amodiataire') {
            const { amoId, linkedSenderUserIds } = await resolveAmodiataireAlertScope(authenticatedUser.id);
            const matchCond = buildAmodiataireAlertMatchCondition(authenticatedUser.id, amoId, linkedSenderUserIds);
            const rows: any = await db.execute(sql`
                SELECT COUNT(DISTINCT a.id)::int AS count
                FROM alerts a
                LEFT JOIN users u ON u.id = a.sender_id
                LEFT JOIN notifications n ON n.alert_id = a.id AND n.user_id = ${authenticatedUser.id}
                WHERE ${matchCond}
                  AND a.sender_id <> ${authenticatedUser.id}
                  AND COALESCE(n.is_read, false) = false
            `);
            const list = Array.isArray(rows) ? rows : rows?.rows || [];
            const count = Number(list[0]?.count || 0);
            return res.status(200).json({ count });
        }

        // Compter uniquement les notifications rattachées à une alerte existante (exclut tout reliquat orphelin ou non-alerte)
        const [result] = await db
            .select({ count: sql<number>`count(distinct ${notifications.alertId})::int` })
            .from(notifications)
            .innerJoin(alerts, eq(notifications.alertId, alerts.id))
            .where(
                and(
                    eq(notifications.userId, authenticatedUser.id),
                    eq(notifications.isRead, false)
                )
            );
        const count = result?.count || 0;
        res.status(200).json({ count });
    } catch (error) {
        console.error("[Alerts Controller] Erreur dans getUnreadAlertsCount:", error);
        next(error);
    }
};

// Récupérer les alertes avec coordonnées pour affichage sur la carte
export const getMapAlerts = async (req: Request, res: Response, next: NextFunction) => {
    try {
        await ensureAlertTreatmentColumns();
        const authenticatedUser = req.user as AuthenticatedUser;
        if (!authenticatedUser) {
            return res.status(403).json({ message: "Accès non autorisé" });
        }

        // Optionnel: filtres simples (nature, date min/max)
        const { nature, from, to } = req.query as { nature?: string; from?: string; to?: string };

        // Normaliser le rôle
        const rawRole = (authenticatedUser as any)?.role;
        const roleStr = typeof rawRole === 'string' ? rawRole.toLowerCase() : String(rawRole).toLowerCase();
        const normalizedRole = roleStr.replace(/-/g, '_');

        // Construire WHERE avec SQL brut (évite incompatibilités Drizzle)
        const conditions: any[] = [];

        // Base: alertes géolocalisées
        conditions.push(sql`((a.lat IS NOT NULL AND a.lon IS NOT NULL) OR (a.zone IS NOT NULL))`);

        // Règles d'accès: chasseurs/guides/amodiataires voient seulement leurs propres alertes
        if (normalizedRole === 'hunter' || normalizedRole === 'hunting_guide' || normalizedRole === 'amodiataire') {
            conditions.push(sql`a.sender_id = ${authenticatedUser.id}`);
        }

        // Profil géographique + rôle superviseur (filtrage carte)
        let supervisorProfile: {
            region: string | null;
            departement: string | null;
            commune: string | null;
            arrondissement: string | null;
        } | null = null;
        let isSupervisorUser = false;
        try {
            const profileRows: any[] = await db
                .select({
                    region: users.region as any,
                    departement: users.departement as any,
                    commune: users.commune as any,
                    arrondissement: users.arrondissement as any,
                    isSupervisor: rolesMetier.isSupervisor as any,
                })
                .from(users as any)
                .leftJoin(agents as any, eq(agents.userId as any, users.id as any))
                .leftJoin(rolesMetier as any, eq(rolesMetier.id as any, agents.roleMetierId as any))
                .where(eq(users.id as any, authenticatedUser.id))
                .limit(1);
            const prof = profileRows?.[0];
            if (prof) {
                isSupervisorUser = !!prof.isSupervisor;
                if (isSupervisorUser) {
                    supervisorProfile = {
                        region: prof.region ?? null,
                        departement: prof.departement ?? null,
                        commune: prof.commune ?? null,
                        arrondissement: prof.arrondissement ?? null,
                    };
                }
            }
        } catch (e) {
            console.warn('[getMapAlerts] Impossible de charger le profil superviseur:', e);
        }

        // Filtre nature optionnel
        if (nature && typeof nature === 'string') {
            conditions.push(sql`a.nature = ${nature}`);
        }

        // Filtres de date optionnels
        if (from) {
            const fromIso = new Date(from).toISOString();
            conditions.push(sql`a.created_at >= ${fromIso}`);
        }
        if (to) {
            const toIso = new Date(to).toISOString();
            conditions.push(sql`a.created_at <= ${toIso}`);
        }

        const whereClause = conditions.length > 0 ? sql.join(conditions, sql` AND `) : sql`TRUE`;

        const alertColumns = {
          id: alerts.id as any,
          title: alerts.title as any,
          message: alerts.message as any,
          nature: alerts.nature as any,
          region: alerts.region as any,
          zone: alerts.zone as any,
          lat: alerts.lat as any,
          lon: alerts.lon as any,
          departement: alerts.departement as any,
          senderId: alerts.senderId as any,
          isRead: alerts.isRead as any,
          createdAt: alerts.createdAt as any,
          updatedAt: alerts.updatedAt as any
        };

        // Utiliser SQL brut directement (plus fiable avec Drizzle 0.33.0)
        const rows: any[] = await db.execute(sql`
            SELECT
              a.id,
              a.title,
              a.message,
              a.nature,
              a.region,
              a.zone,
              a.lat,
              a.lon,
              a.departement,
              a.arrondissement,
              a.commune,
              a.localite,
              a.created_at,
              a.sender_id,
              a.is_read,
              a.audio_path,
              a.image_path,
              a.treatment_status,
              a.treated_by_user_id,
              a.treated_at,
              a.resolution_note,
              tu.first_name AS treated_by_first_name,
              tu.last_name AS treated_by_last_name,
              tag.grade AS treated_by_grade,
              u.username, u.first_name, u.last_name, u.phone, u.role, u.region AS user_region, u.departement AS user_departement,
              ag.grade, rm.label_fr AS role_metier_label
            FROM alerts a
            LEFT JOIN users u ON u.id = a.sender_id
            LEFT JOIN users tu ON tu.id = a.treated_by_user_id
            LEFT JOIN agents tag ON tag.user_id = tu.id
            LEFT JOIN agents ag ON ag.user_id = u.id
            LEFT JOIN roles_metier rm ON rm.id = ag.role_metier_id
            WHERE ${whereClause}
            ORDER BY a.created_at DESC, a.id DESC
        ` as any);

        console.log(`[getMapAlerts] SQL returned ${rows.length} alerts before mapping`);

        const items: any[] = (rows || [])
            .map((a: any) => {
                // Priorité: nouvelles colonnes lat/lon
                let latVal: number | null = a.lat ?? null;
                let lonVal: number | null = a.lon ?? null;
                if (!(isFinite(latVal as number) && isFinite(lonVal as number))) {
                    // Fallback legacy: parser zone "lat,lon"
                    const z = (a.zone || '').trim();
                    const parts = z.split(',');
                    if (parts.length === 2) {
                        const latParsed = parseFloat(parts[0]);
                        const lonParsed = parseFloat(parts[1]);
                        if (isFinite(latParsed) && isFinite(lonParsed)) {
                            latVal = latParsed;
                            lonVal = lonParsed;
                        }
                    }
                }
                if (!(isFinite(latVal as number) && isFinite(lonVal as number))) return null;
                const rawNature = String(a.nature || '').trim();
                const rawNatureLow = rawNature.toLowerCase();
                const titleLow = String(a.title || '').toLowerCase();
                let effectiveNature = rawNature;
                if (!rawNatureLow || rawNatureLow === 'autre') {
                    if (titleLow.includes('feu') || titleLow.includes('brousse') || titleLow.includes('incendi')) {
                        effectiveNature = 'feux_de_brousse';
                    } else if (titleLow.includes('braconn')) {
                        effectiveNature = 'braconnage';
                    } else if (titleLow.includes('trafic') || titleLow.includes('bois') || titleLow.includes('coupe')) {
                        effectiveNature = 'trafic-bois';
                    }
                }
                return {
                    id: a.id,
                    title: a.title,
                    message: a.message,
                    nature: effectiveNature,
                    region: a.region,
                    departement: a.departement ?? null,
                    arrondissement: a.arrondissement ?? null,
                    commune: a.commune ?? null,
                    localite: a.localite ?? null,
                    lat: latVal as number,
                    lon: lonVal as number,
                    created_at: a.created_at,
                    isRead: Boolean(a.is_read),
                    audioPath: a.audio_path ?? null,
                    imagePath: a.image_path ?? null,
                    treatmentStatus: normalizeTreatmentStatus(a.treatment_status),
                    treatedByUserId: a.treated_by_user_id ? Number(a.treated_by_user_id) : null,
                    treatedByName: formatTreatedByName(a.treated_by_first_name, a.treated_by_last_name, a.treated_by_grade),
                    treatedAt: a.treated_at ?? null,
                    resolutionNote: a.resolution_note ?? null,
                    sender: {
                        id: a.sender_id ?? null,
                        username: a.username ?? null,
                        first_name: a.first_name ?? null,
                        last_name: a.last_name ?? null,
                        phone: a.phone ?? null,
                        role: a.role ?? null,
                        region: a.user_region ?? null,
                        departement: a.user_departement ?? null,
                        grade: a.grade ?? null,
                        roleMetier: a.role_metier_label ?? null,
                    }
                };
            })
            .filter(Boolean) as any[];

        let scopedItems = items;
        if (isSupervisorUser && supervisorProfile) {
            const before = scopedItems.length;
            scopedItems = scopedItems.filter((a: any) =>
                alertMatchesSupervisorZone(
                    {
                        region: a.region,
                        departement: a.departement,
                        commune: a.commune,
                        arrondissement: a.arrondissement,
                    },
                    supervisorProfile!
                )
            );
            console.log(`[getMapAlerts] Superviseur: ${before} -> ${scopedItems.length} alertes dans la zone`);
        } else {
            const pilotage =
              (req as any).territorialPilotage ||
              (await resolveUserTerritorialPilotage(Number(authenticatedUser.id)));
            if (pilotage?.level && pilotage.level !== 'national') {
              scopedItems = scopedItems.filter((a: any) =>
                alertMatchesSupervisorZone(
                  {
                    region: a.region,
                    departement: a.departement,
                    commune: a.commune,
                    arrondissement: a.arrondissement,
                  },
                  {
                    region: pilotage.region,
                    departement: pilotage.level === 'regional' ? null : pilotage.departement,
                    arrondissement: pilotage.level === 'arrondissement' ? pilotage.arrondissement : null,
                    commune: null,
                  }
                )
              );
            }
        }

        console.log(`[getMapAlerts] After mapping/filtering: ${scopedItems.length} alerts with valid coords`);

        console.log(`[getMapAlerts] Final response: ${scopedItems.length} alerts for user ${authenticatedUser.id} (${normalizedRole})`);
        res.status(200).json(scopedItems);
    } catch (error) {
        console.error('[Alerts Controller] Erreur dans getMapAlerts:', error);
        next(error);
    }
};

// Interface pour les coordonnées
interface Coordinates {
    latitude?: number | null;
    longitude?: number | null;
}

// Interface pour les destinataires de notification
interface NotificationRecipient {
    id: number;
}

// PrismaClient supprimé - utilisation de Drizzle ORM

// Types simplifiés pour les réponses
interface UserBasicInfo {
    id: number;
    username: string;
    first_name: string | null;
    last_name: string | null;
    role: user_role;
    phone?: string | null;
    region: string | null;
    departement: string | null;
    grade?: string | null;
    roleMetier?: string | null;
}

export interface AlertResponse {
    id: number;
    title: string;
    message: string;
    type: string; // Pour le style du badge côté client (info, warning, error)
    nature: string; // braconnage, trafic-bois, etc.
    region: string | null;
    zone: string | null;
    departement: string | null;
    commune?: string | null;
    arrondissement?: string | null;
    localite?: string | null;
    imagePath?: string | null;
    audioPath?: string | null;
    treatmentStatus?: AlertTreatmentStatus;
    treatedByUserId?: number | null;
    treatedByName?: string | null;
    treatedAt?: Date | string | null;
    resolutionNote?: string | null;
    is_read: boolean | null; // Pertinent surtout pour les notifications d'alertes reçues
    created_at: Date | null;
    updated_at: Date | null;
    sender_id: number;
    sender?: UserBasicInfo; // Informations sur l'expéditeur
    read_by_roles?: string[]; // Accusés de lecture (rôles) pour les messages envoyés
}

// Interface pour la réponse de notification
interface NotificationResponse {
    id: number;
    user_id: number;
    alert_id: number | null;
    message: string;
    type: string;
    status: string;
    is_read: boolean;
    created_at: Date | null;
    updated_at: Date | null;
    alert?: AlertResponse;
}

// Fonction utilitaire pour formater les coordonnées
const formatCoordinate = (coord: any): string | null => {
    if (coord === null || coord === undefined) return null;
    return String(coord);
};

// Fonction utilitaire pour formater les coordonnées (si vous l'utilisez ailleurs, sinon elle peut être locale ou supprimée si non utilisée)
// const formatCoordinate = (coord: any): string | null => {
//     if (coord === null || coord === undefined) return null;
//     return String(coord);
// };

export const createAlert = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { title, message, nature, location, region, zone, latitude, longitude, force } = req.body as {
            title: string,
            message: string,
            nature: string,
            location?: any,
            region?: string,
            zone?: string,
            latitude?: number,
            longitude?: number,
            force?: boolean | string
        };
        const forceVal = req.body.force;
        const isForce = forceVal === 'true' || forceVal === true || forceVal === 1 || forceVal === '1';
        
        console.log(`[createAlert] Received request - Nature: ${nature}, Force: ${isForce} (raw: ${forceVal})`);

        const authenticatedUser = req.user as unknown as AuthenticatedUser;

        if (!authenticatedUser || !authenticatedUser.id) {
            return res.status(403).json({ message: "Utilisateur non authentifié ou ID manquant." });
        }

        // Vérification des champs obligatoires
        // Vérification du type d'alerte obligatoire
        if (!nature) {
            return res.status(400).json({ message: "Le type d'alerte est requis." });
        }

        const rawTitle = typeof title === 'string' ? title.trim() : '';

        // Définir les messages par défaut pour les types d'alerte spécifiques
        const defaultMessages: Record<string, string> = {
            'feux_de_brousse': 'Alerte feux de brousse détectée dans la zone',
            'braconnage': 'Activité de braconnage suspectée dans la zone',
            'trafic_bois': 'Coupe de bois illégale détectée dans la zone'
        };

        // Déclarer la variable avec let pour permettre la réassignation
        let finalMessage = message;

        // Utiliser le message par défaut si aucun message n'est fourni
        if (!finalMessage && defaultMessages[nature]) {
            finalMessage = defaultMessages[nature];
        }

        // Vérification des coordonnées GPS obligatoires
        let lat: number | null = null;
        let lon: number | null = null;

        // Fonction pour convertir une valeur en nombre si possible
        const toNumber = (value: any): number | null => {
            if (value === null || value === undefined) return null;
            const num = parseFloat(value);
            return isNaN(num) ? null : num;
        };

        // Essayer de récupérer les coordonnées depuis la zone (format 'lat,lon')
        if (zone && typeof zone === 'string') {
            const coords = zone.split(',');
            if (coords.length === 2) {
                lat = toNumber(coords[0]);
                lon = toNumber(coords[1]);
            }
        }

        // Si les coordonnées ne sont pas dans zone, essayer depuis latitude/longitude
        if ((!lat || !lon) && (latitude !== undefined || longitude !== undefined)) {
            const latNum = toNumber(latitude);
            const lonNum = toNumber(longitude);
            if (latNum !== null && lonNum !== null) {
                lat = latNum;
                lon = lonNum;
            }
        }

        // Vérifier la validité des coordonnées
        const hasValidCoords = (lat !== null && lon !== null &&
                              Math.abs(lat) <= 90 && Math.abs(lon) <= 180);

        if (!hasValidCoords) {
            console.error('Coordonnées GPS invalides:', { zone, latitude, longitude });
            return res.status(400).json({
                message: "Des coordonnées GPS valides sont obligatoires pour toutes les alertes.",
                code: "GPS_REQUIRED"
            });
        }

        // Vérifier que les coordonnées sont au Sénégal en utilisant la table regions
        let alertRegion = region || null;
        let alertDepartement: string | null = null;
        try {
            // Vérifier d'abord si le point est dans une région (utiliser ST_Intersects pour inclure les bords)
            let regionResult = await db.execute(sql`
                SELECT id, nom, code
                FROM regions
                WHERE ST_Intersects(
                    geom,
                    ST_Transform(
                        ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326),
                        ST_SRID(geom)
                    )
                )
                LIMIT 1
            `);

            let regionRows = Array.isArray(regionResult) ? regionResult : [];

            // Si aucune région trouvée, tenter en inversant lat/lon (erreur fréquente d'inversion)
            let usedSwapped = false;
            if (regionRows.length === 0) {
                const swapped = await db.execute(sql`
                    SELECT id, nom, code
                    FROM regions
                    WHERE ST_Intersects(
                        geom,
                        ST_Transform(
                            ST_SetSRID(ST_MakePoint(${lat}, ${lon}), 4326),
                            ST_SRID(geom)
                        )
                    )
                    LIMIT 1
                `);
                const swappedRows = Array.isArray(swapped) ? swapped : [];
                if (swappedRows.length > 0) {
                    regionRows = swappedRows;
                    usedSwapped = true;
                }
            }

            if (regionRows.length === 0) {
                return res.status(400).json({
                    message: "Les coordonnées GPS doivent être situées dans une région du Sénégal pour envoyer une alerte.",
                    code: "LOCATION_OUTSIDE_SENEGAL"
                });
            }

            const foundRegion = regionRows[0] as { nom?: string } | undefined;
            if (foundRegion?.nom) {
                alertRegion = foundRegion.nom;
            }

            // Si l'inversion a permis de trouver une région, corriger lat/lon pour la persistance
            if (usedSwapped) {
                const tmpLat = lat;
                lat = lon;
                lon = tmpLat;
            }

            // Tenter aussi de déduire le département par géométrie (même logique d'intersection)
            try {
                let depResult = await db.execute(sql`
                    SELECT nom
                    FROM departements
                    WHERE ST_Intersects(
                        geom,
                        ST_Transform(
                            ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326),
                            ST_SRID(geom)
                        )
                    )
                    LIMIT 1
                `);
                let depRows = Array.isArray(depResult) ? depResult : [];

                if (depRows.length === 0 && usedSwapped) {
                    const swappedDep = await db.execute(sql`
                        SELECT nom
                        FROM departements
                        WHERE ST_Intersects(
                            geom,
                            ST_Transform(
                                ST_SetSRID(ST_MakePoint(${lat}, ${lon}), 4326),
                                ST_SRID(geom)
                            )
                        )
                        LIMIT 1
                    `);
                    depRows = Array.isArray(swappedDep) ? swappedDep : [];
                }

                const foundDep = depRows[0] as { nom?: string } | undefined;
                if (foundDep?.nom) alertDepartement = foundDep.nom;
            } catch (e) {
                console.warn('[Alerts Controller] Échec déduction département par coordonnées:', e);
            }
        } catch (error) {
            console.error("Erreur lors de la vérification de la localisation au Sénégal:", error);
            return res.status(500).json({
                message: "Erreur lors de la vérification de la localisation.",
                code: "LOCATION_VALIDATION_ERROR"
            });
        }

        // Fallback: si le département n'a pas pu être déduit par les coordonnées,
        // utiliser le département de l'utilisateur émetteur s'il est disponible.
        if (!alertDepartement && authenticatedUser?.departement) {
            const userDep = authenticatedUser.departement?.trim();
            if (userDep) {
                alertDepartement = userDep;
            }
        }


        // Normaliser le rôle (uniformiser les comparaisons)
        const rawRole = (authenticatedUser as any)?.role;
        const roleStr = typeof rawRole === 'string' ? rawRole.toLowerCase() : String(rawRole).toLowerCase();
        const normalizedRole = roleStr.replace(/-/g, '_'); // 'sub-agent' -> 'sub_agent'

        // Vérifier si l'utilisateur a le droit d'envoyer des alertes
        // Utiliser des rôles NORMALISÉS pour éviter les mismatchs ('sub-agent' vs 'sub_agent')
        const allowedSenderRoles = new Set<string>(['admin', 'agent', 'sub_agent', 'hunter', 'hunting_guide']);

        // Vérifier si l'utilisateur a le profil superviseur
        let isSupervisorUser = !!(authenticatedUser as any)?.isSupervisorRole;
        if (!isSupervisorUser) {
            try {
                const profileRows = await db
                    .select({ isSupervisor: (rolesMetier as any).isSupervisor })
                    .from(users as any)
                    .leftJoin(agents as any, eq(agents.userId as any, users.id as any))
                    .leftJoin(rolesMetier as any, eq(rolesMetier.id as any, agents.roleMetierId as any))
                    .where(eq(users.id as any, authenticatedUser.id))
                    .limit(1);
                if (profileRows && profileRows.length > 0) {
                    isSupervisorUser = !!profileRows[0].isSupervisor;
                }
            } catch (e) {
                console.warn('[Alerts Controller] Impossible de vérifier si le créateur est superviseur:', e);
            }
        }

        // Vérifier les rôles autorisés (comparaison sur la version normalisée ou si l'utilisateur est superviseur)
        if (!allowedSenderRoles.has(normalizedRole) && !isSupervisorUser) {
            console.warn('[Alerts Controller] createAlert denied due to role:', { rawRole, normalizedRole, isSupervisorUser, userId: authenticatedUser.id });
            return res.status(403).json({ message: "Vous n'êtes pas autorisé à créer des alertes." });
        }

        // Conserver la vraie nature critique (feux_de_brousse, braconnage, trafic-bois, etc.) y compris pour les chasseurs et guides
        const normalizedSubmittedNature = String(nature || '').trim();
        const natureToPersist = normalizedSubmittedNature || 'autre';

        const titleToPersist = rawTitle !== '' ? rawTitle : `Alerte: ${natureToPersist}`;

        // Préparer la zone avec les coordonnées GPS
        // À ce stade, on est sûr que latitude et longitude sont des nombres valides
        const zoneFromCoords = (lat !== null && lon !== null) ? `${lat},${lon}` : (zone || null);
        // Déduire la région automatiquement via PostGIS si lat/lon fournis
        let regionFromPoint: string | null = null;
        try {
            if (lat !== null && lon !== null) {
                const rows = await db.execute(sql`
                    SELECT nom FROM regions
                    WHERE ST_Intersects(
                        geom,
                        ST_Transform(
                            ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326),
                            ST_SRID(geom)
                        )
                    )
                    LIMIT 1
                ` as any);
                const first = Array.isArray(rows) ? rows[0] : (rows as any)[0];
                regionFromPoint = first?.nom ?? null;
            }
        } catch (e) {
            console.error('[Alerts Controller] Échec déduction région par coordonnées:', e);
        }
        let regionName: string | null = (region && region.trim() !== '')
            ? region
            : (regionFromPoint || authenticatedUser.region || null);

        // Si on n'a pas encore de région, tenter de la déduire via le département de l'émetteur (quel que soit le rôle)
        if (!regionName) {
            const depName = authenticatedUser.departement?.trim();
            if (depName) {
                try {
                    // Nouvelle logique: jointure via region_id -> regions.id pour récupérer le nom de région
                    const rows = await db.execute(sql`
                        SELECT r.nom AS region_nom
                        FROM departements d
                        JOIN regions r ON r.id = d.region_id
                        WHERE d.nom ILIKE ${depName}
                        LIMIT 1
                    `);
                    const first = Array.isArray(rows) ? rows[0] : (rows as any)[0];
                    if (first?.region_nom) {
                        regionName = first.region_nom as string;
                    }
                } catch (e) {
                    console.warn('[Alerts Controller] Impossible de déduire la région via le département:', depName, e);
                }
            }
        }

        // Fallback additionnel: si la région n'est toujours pas définie mais qu'on a un département d'alerte,
        // déduire la région via la table departements.
        if (!regionName && alertDepartement) {
            const depName = alertDepartement.trim();
            if (depName) {
                try {
                    // Nouvelle logique: jointure via region_id -> regions.id pour récupérer le nom de région
                    const rows = await db.execute(sql`
                        SELECT r.nom AS region_nom
                        FROM departements d
                        JOIN regions r ON r.id = d.region_id
                        WHERE d.nom ILIKE ${depName}
                        LIMIT 1
                    `);
                    const first = Array.isArray(rows) ? rows[0] : (rows as any)[0];
                    if (first?.region_nom) {
                        regionName = first.region_nom as string;
                    }
                } catch (e) {
                    console.warn('[Alerts Controller] Impossible de déduire la région via alertDepartement:', depName, e);
                }
            }
        }

        // Si un département a été déterminé, aligner la région sur celle du département
        if (alertDepartement && alertDepartement.trim()) {
            try {
                const rows = await db.execute(sql`
                    SELECT r.nom AS region_nom
                    FROM departements d
                    JOIN regions r ON r.id = d.region_id
                    WHERE d.nom ILIKE ${alertDepartement}
                    LIMIT 1
                `);
                const first = Array.isArray(rows) ? rows[0] : (rows as any)[0];
                if (first?.region_nom) {
                    regionName = first.region_nom as string;
                }
            } catch (e) {
                console.warn('[Alerts Controller] Impossible d\'aligner la région via le département déjà déterminé:', alertDepartement, e);
            }
        }

        // Vérification de doublon: même nature, même titre et position (rayon variable selon nature),
        // même si l'expéditeur est différent. Retourner des détails utiles au frontend.
        if (lat !== null && lon !== null && !isForce) {
            try {
                // Rayon par nature
                let radiusMeters = 5; // par défaut pour 'autre' / information
                switch ((natureToPersist || '').toLowerCase()) {
                    case 'trafic-bois':
                        radiusMeters = 20; break;
                    case 'feux_de_brousse':
                        radiusMeters = 500; break;
                    case 'braconnage':
                        radiusMeters = 10; break;
                    default:
                        radiusMeters = 5; break;
                }
                const existingRows = await db.execute(sql`
                    SELECT a.id, a.sender_id, a.created_at, a.region AS alert_region, a.departement AS alert_departement, a.arrondissement AS alert_arrondissement, a.commune AS alert_commune
                    FROM alerts a
                    WHERE a.nature = ${natureToPersist}
                      AND a.title = ${titleToPersist}
                      AND ST_DWithin(
                            ST_SetSRID(ST_MakePoint(a.lon, a.lat), 4326)::geography,
                            ST_SetSRID(ST_MakePoint(${lon!}, ${lat!}), 4326)::geography,
                            ${radiusMeters}
                        )
                      AND a.created_at >= NOW() - INTERVAL '24 HOURS'
                    ORDER BY a.created_at DESC
                    LIMIT 1
                `);

                if (Array.isArray(existingRows) && existingRows.length > 0) {
                    const existing = existingRows[0] as { id?: number; sender_id?: number; created_at?: Date };
                    const isSelf = Number(existing?.sender_id) === Number(authenticatedUser.id);
                    let senderDetail: any = null;
                    if (existing?.sender_id) {
                        try {
                            const senderRows = await db.execute(sql`
                                SELECT u.id, u.username, u.first_name, u.last_name, u.role, u.region, u.departement
                                FROM users u
                                WHERE u.id = ${existing.sender_id}
                                LIMIT 1
                            `);
                            senderDetail = Array.isArray(senderRows) && senderRows[0] ? senderRows[0] : null;
                        } catch {}
                    }
                    return res.status(409).json({
                        message: `Une alerte identique a déjà été enregistrée dans un rayon de ${radiusMeters} mètres.`,
                        code: isSelf ? "ALERT_DUPLICATE_SELF" : "ALERT_DUPLICATE",
                        alertId: existing?.id ?? null,
                        createdAt: existing?.created_at ?? null,
                        self: isSelf,
                        sender: senderDetail,
                        alertRegion: (existing as any)?.alert_region ?? null,
                        alertDepartement: (existing as any)?.alert_departement ?? null,
                        alertArrondissement: (existing as any)?.alert_arrondissement ?? null,
                        alertCommune: (existing as any)?.alert_commune ?? null,
                        radiusMeters
                    });
                }
            } catch (e) {
                console.warn('[Alerts Controller] Échec de la vérification de doublon d\'alerte:', e);
            }
        }

        let alertArrondissement: string | null = null;
        let alertCommune: string | null = null;
        let alertLocalite: string | null = null;
        try {
            if (lat !== null && lon !== null) {
                const areas = await resolveAdministrativeAreas(lat, lon);
                console.log('[createAlert] Administrative areas resolved', { lat, lon, areas });
                alertArrondissement = areas.arrondissement ?? null;
                alertCommune = areas.commune ?? null;
                alertLocalite = areas.localite ?? null;
                if (!alertDepartement && areas.departement) {
                    alertDepartement = areas.departement;
                }
                if (!regionName && areas.region) {
                    regionName = areas.region;
                }
            }
        } catch (err) {
            console.error('[createAlert] resolveAdministrativeAreas failed', { lat, lon, err });
        }

        // Traiter les pièces jointes si fournies directement (en ligne / multipart)
        const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
        let audioAttachment = null;
        let imageAttachment = null;

        if (files) {
            const audioFile = files['audio']?.[0];
            const imageFile = files['image']?.[0];

            if (audioFile?.buffer?.length) {
                audioAttachment = await persistMessageAttachment({
                    buffer: audioFile.buffer,
                    originalName: audioFile.originalname,
                    mimeType: audioFile.mimetype,
                });
            }

            if (imageFile?.buffer?.length) {
                imageAttachment = await persistMessageAttachment({
                    buffer: imageFile.buffer,
                    originalName: imageFile.originalname,
                    mimeType: imageFile.mimetype,
                });
            }
        }

        // Traiter les pièces jointes si fournies via offline sync (JSON)
        const { offlineAudioAttachment, offlineImageAttachment } = req.body as {
            offlineAudioAttachment?: any;
            offlineImageAttachment?: any;
        };

        let parsedOfflineAudio = null;
        if (offlineAudioAttachment) {
            try {
                parsedOfflineAudio = typeof offlineAudioAttachment === 'string' ? JSON.parse(offlineAudioAttachment) : offlineAudioAttachment;
            } catch (e) {
                console.warn('[createAlert] Failed to parse offlineAudioAttachment JSON', e);
            }
        }

        let parsedOfflineImage = null;
        if (offlineImageAttachment) {
            try {
                parsedOfflineImage = typeof offlineImageAttachment === 'string' ? JSON.parse(offlineImageAttachment) : offlineImageAttachment;
            } catch (e) {
                console.warn('[createAlert] Failed to parse offlineImageAttachment JSON', e);
            }
        }

        if (!audioAttachment && parsedOfflineAudio?.attachId) {
            const fileData = await readMessageAttachment(parsedOfflineAudio.attachId);
            if (fileData) {
                audioAttachment = {
                    key: parsedOfflineAudio.attachId,
                    name: parsedOfflineAudio.fileName || 'audio.mp3',
                    mime: parsedOfflineAudio.fileMime || 'audio/mp3',
                    size: Number(parsedOfflineAudio.fileSize) || fileData.size
                };
            }
        }

        if (!imageAttachment && parsedOfflineImage?.attachId) {
            const fileData = await readMessageAttachment(parsedOfflineImage.attachId);
            if (fileData) {
                imageAttachment = {
                    key: parsedOfflineImage.attachId,
                    name: parsedOfflineImage.fileName || 'photo.jpg',
                    mime: parsedOfflineImage.fileMime || 'image/jpeg',
                    size: Number(parsedOfflineImage.fileSize) || fileData.size
                };
            }
        }

        // Créer l'alerte dans la base de données: conserver la région telle quelle (avec accents/casse) pour l'affichage.
        const [newAlert] = await db.insert(alerts as any).values({
            title: titleToPersist,
            message: message,
            nature: natureToPersist,
            senderId: authenticatedUser.id,
            region: regionName || alertRegion,
            arrondissement: alertArrondissement,
            commune: alertCommune,
            localite: alertLocalite,
            departement: alertDepartement || null,
            zone: zoneFromCoords,
            lat: lat!,
            lon: lon!,
            isRead: false,
            audioPath: audioAttachment?.key || null,
            audioName: audioAttachment?.name || null,
            audioMime: audioAttachment?.mime || null,
            audioSize: audioAttachment?.size || null,
            imagePath: imageAttachment?.key || null,
            imageName: imageAttachment?.name || null,
            imageMime: imageAttachment?.mime || null,
            imageSize: imageAttachment?.size || null,
            createdAt: new Date(),
            updatedAt: new Date()
        }).returning();

        try {
            await storage.createHistory({
                userId: authenticatedUser.id,
                operation: 'alert',
                entityType: 'alert',
                entityId: newAlert.id,
                details: `${titleToPersist} (${natureToPersist})${regionName || alertRegion ? ` - ${regionName || alertRegion}` : ''}${alertDepartement ? ` / ${alertDepartement}` : ''}`,
            });
        } catch (histErr) {
            console.warn('Avertissement: impossible de journaliser l\'alerte dans history:', histErr);
        }

        // Récupérer les informations de l'utilisateur créateur
        const senderUserColumns = {
          id: users.id as any,
          username: users.username as any,
          firstName: users.firstName as any,
          lastName: users.lastName as any,
          role: users.role as any,
          region: users.region as any,
          departement: users.departement as any
        };

        const [senderUser] = await db.select(senderUserColumns as any).from(users as any).where(eq(users.id as any, authenticatedUser.id)).limit(1);

        // Récupérer les destinataires (hors émetteur):
        // Règles demandées:
        // - L'agent régional (role=agent) reçoit toutes les alertes émises depuis sa région
        // - L'agent de secteur (role=sub_agent) reçoit l'alerte si elle est émise depuis son département
        // - Les administrateurs ne reçoivent pas les alertes des chasseurs/guides

        // Helper: normaliser les chaînes (retirer accents, majuscules, trim)
        const normalize = (s: string | null | undefined): string => {
            if (!s) return '';
            return s
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .toUpperCase()
                .trim();
        };

        const effectiveRegion = alertRegion || regionName || null;
        const normEffectiveRegion = normalize(effectiveRegion);
        const normAlertDepartement = normalize(alertDepartement);

        // 1) Agents régionaux actifs : filtrage côté JS pour être insensible aux accents/majuscules
        let regionalAgents: { id: number }[] = [];
        if (normEffectiveRegion) {
            const candidates = await db.select({ id: users.id as any, region: users.region as any })
                .from(users as any)
                .where(and(eq(users.role as any, 'agent'), eq(users.isActive as any, true as any)) as any);
            regionalAgents = candidates.filter(u => normalize(u.region) === normEffectiveRegion)
                                       .map(u => ({ id: u.id }));
        }

        // 2) Agents de secteur actifs du département de l'alerte (si dispo)
        let sectorAgents: { id: number }[] = [];
        if (normAlertDepartement) {
            const candidates = await db.select({ id: users.id as any, departement: users.departement as any })
                .from(users as any)
                .where(and(eq(users.role as any, 'sub-agent'), eq(users.isActive as any, true as any)) as any);
            sectorAgents = candidates.filter(u => normalize(u.departement) === normAlertDepartement)
                                     .map(u => ({ id: u.id }));
        }

        // 2bis) Superviseurs (isSupervisor = true) : région, département, arrondissement ou commune
        let supervisorUsers: { id: number }[] = [];
        {
            const allSupervisors = await db
                .select({
                    id: users.id as any,
                    region: users.region as any,
                    departement: users.departement as any,
                    commune: users.commune as any,
                    arrondissement: users.arrondissement as any,
                })
                .from(users as any)
                .innerJoin(agents as any, eq(agents.userId as any, users.id as any))
                .innerJoin(rolesMetier as any, eq(rolesMetier.id as any, agents.roleMetierId as any))
                .where(and(
                    eq((rolesMetier as any).isSupervisor as any, true as any),
                    eq(users.isActive as any, true as any)
                ) as any);

            supervisorUsers = allSupervisors
                .filter((u: any) =>
                    supervisorReceivesAlert(
                        {
                            region: u.region,
                            departement: u.departement,
                            commune: u.commune,
                            arrondissement: u.arrondissement,
                        },
                        {
                            region: effectiveRegion,
                            departement: alertDepartement,
                            commune: alertCommune,
                            arrondissement: alertArrondissement,
                        }
                    )
                )
                .map((u: any) => ({ id: u.id }));
        }

        // 2ter) Agents actifs affectés au domaine ALERTE dans la même zone :
        // si l'agent a un département renseigné -> filtrage sur son département ; sinon -> sur sa région.
        let alerteDomainUsers: { id: number }[] = [];
        if (normEffectiveRegion || normAlertDepartement) {
            const candidates = await db
                .select({
                    id: users.id as any,
                    role: users.role as any,
                    region: users.region as any,
                    departement: users.departement as any,
                })
                .from(users as any)
                .innerJoin(userDomains as any, eq(userDomains.userId as any, users.id as any))
                .where(and(
                    sql`UPPER(TRIM(${userDomains.domain})) = 'ALERTE'`,
                    eq(userDomains.active as any, true as any),
                    eq(users.isActive as any, true as any)
                ) as any);

            alerteDomainUsers = candidates
                .filter((u: any) => {
                    const roleLower = String(u.role || '').toLowerCase();
                    if (roleLower === 'hunter' || roleLower === 'hunting-guide' || roleLower === 'amodiataire') {
                        return false;
                    }
                    const uDept = normalize(u.departement);
                    if (uDept) {
                        return Boolean(normAlertDepartement && uDept === normAlertDepartement);
                    }
                    const uReg = normalize(u.region);
                    return Boolean(normEffectiveRegion && uReg && uReg === normEffectiveRegion);
                })
                .map((u: any) => ({ id: u.id }));
        }

        // 3) Admins actifs : inclus comme destinataires
        let admins: { id: number }[] = [];
        admins = await db.select({ id: users.id as any })
            .from(users as any)
            .where(and(eq(users.role as any, 'admin'), eq(users.isActive as any, true as any)) as any);

        // 4) Amodiataires concernés si l'alerte émane d'un guide ou chasseur rattaché ou situé dans leur zone amodiée
        let amodiataireRecipients: { id: number }[] = [];
        const senderRoleLower = String(authenticatedUser.role || '').toLowerCase();
        if (senderRoleLower === 'hunter' || senderRoleLower === 'hunting-guide') {
            try {
                const spatialCond =
                    lat != null && lon != null && Number.isFinite(lat) && Number.isFinite(lon)
                        ? sql`EXISTS (
                            SELECT 1 FROM zones z
                            WHERE z.amodiataire_id = a.id
                              AND z.geometry IS NOT NULL
                              AND ST_Intersects(
                                  ST_Transform(ST_Force2D(z.geometry), 4326),
                                  ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326)
                              )
                        )`
                        : sql`FALSE`;

                const amoRecipientRows: any = await db.execute(sql`
                    SELECT DISTINCT a.user_id AS id
                    FROM amodiataires a
                    WHERE a.user_id IS NOT NULL
                      AND COALESCE(a.is_active, true) = true
                      AND (
                        ${spatialCond}
                        OR EXISTS (
                            SELECT 1
                            FROM hunting_guides hg
                            LEFT JOIN zone_guides zg ON zg.guide_id = hg.id
                            JOIN zones z ON z.id = COALESCE(hg.zone_id, zg.zone_id)
                            WHERE z.amodiataire_id = a.id
                              AND hg.user_id = ${authenticatedUser.id}
                        )
                        OR EXISTS (
                            SELECT 1
                            FROM hunters h
                            JOIN guide_hunter_associations gha ON gha.hunter_id = h.id
                            JOIN hunting_guides hg ON hg.id = gha.guide_id
                            LEFT JOIN zone_guides zg ON zg.guide_id = hg.id
                            JOIN zones z ON z.id = COALESCE(hg.zone_id, zg.zone_id)
                            WHERE z.amodiataire_id = a.id
                              AND h.user_id = ${authenticatedUser.id}
                        )
                      )
                `);
                const list = Array.isArray(amoRecipientRows) ? amoRecipientRows : amoRecipientRows?.rows || [];
                amodiataireRecipients = list
                    .map((r: any) => ({ id: Number(r.id) }))
                    .filter((r: { id: number }) => Number.isFinite(r.id) && r.id > 0);
            } catch (amoRecipErr) {
                console.warn('[Alerts Controller] Calcul destinataires amodiataires échoué:', amoRecipErr);
            }
        }

        // Fusionner, dedupliquer, et exclure l'emetteur
        const recipientMap = new Map<number, true>();
        for (const r of [...regionalAgents, ...sectorAgents, ...supervisorUsers, ...alerteDomainUsers, ...admins, ...amodiataireRecipients]) {
            if (r.id !== authenticatedUser.id) recipientMap.set(r.id, true);
        }
        const recipients = Array.from(recipientMap.keys()).map(id => ({ id }));

        console.log('[Alerts Controller] Destinataires calculés:', {
            senderId: authenticatedUser.id,
            senderRole: authenticatedUser.role,
            resolvedRegion: effectiveRegion,
            resolvedDepartement: alertDepartement,
            counts: {
                regionalAgents: regionalAgents.length,
                sectorAgents: sectorAgents.length,
                supervisorUsers: supervisorUsers.length,
                alerteDomainUsers: alerteDomainUsers.length,
                admins: admins.length,
                totalUnique: recipients.length,
            }
        });

        if (recipients.length > 0) {
            const alertTitle = String(newAlert.title || 'Sans titre');
            const notificationMessage = `Nouvelle alerte "${alertTitle.substring(0, 50)}${alertTitle.length > 50 ? '...' : ''}" dans la région ${newAlert.region || 'N/A'}.`;

            // Création des notifications une par une pour une meilleure gestion des erreurs
            for (const recipient of recipients) {
                try {
                    await db.insert(notifications as any).values({
                        userId: recipient.id,
                        alertId: newAlert.id,
                        message: notificationMessage,
                        isRead: false,
                        type: 'ALERT',
                        status: 'NON_LU',
                        createdAt: new Date(),
                        updatedAt: new Date()
                    });
                } catch (error) {
                    console.error(`Erreur lors de la création de la notification pour l'utilisateur ${recipient.id}:`, error);
                    // Continuer avec les autres notifications même en cas d'erreur
                }
            }

            // Déclenchement de la notification en temps réel (Socket.io + Web Push)
            const notificationService = (req.app as any).notificationService;
            if (notificationService) {
                notificationService.broadcastToUsers(
                    recipients.map(r => r.id),
                    {
                        title: `Alerte : ${newAlert.title || 'Nouvelle alerte'}`,
                        body: notificationMessage,
                        data: { 
                            alertId: newAlert.id, 
                            entityId: newAlert.id,
                            type: 'ALERT',
                            nature: newAlert.nature,
                            region: newAlert.region
                        }
                    }
                ).catch(err => console.error('[Alerts Controller] Erreur lors du broadcast:', err));
            }

            console.log(`[Alerts Controller] Notifications créées pour ${recipients.length} utilisateur(s) pour l'alerte ID: ${newAlert.id}.`);
        }

        console.log(`[Alerts Controller] Alerte créée ID: ${newAlert.id} par utilisateur ID: ${authenticatedUser.id}`);

        // Préparer la réponse avec les informations de l'utilisateur créateur
        const responseAlert: AlertResponse = {
            id: newAlert.id as number,
            title: (newAlert.title as string) || '',
            message: (newAlert.message as string) || '',
            nature: (newAlert.nature as string) || '',
            region: newAlert.region,
            zone: newAlert.zone,
            departement: newAlert.departement ?? null,
            commune: newAlert.commune ?? alertCommune ?? null,
            arrondissement: newAlert.arrondissement ?? alertArrondissement ?? null,
            localite: alertLocalite,
            is_read: newAlert.isRead ?? false,
            created_at: newAlert.createdAt,
            updated_at: newAlert.updatedAt,
            sender_id: newAlert.senderId,
            type: 'info', // Type par défaut pour une nouvelle alerte, le client peut l'interpréter
            sender: senderUser ? {
                id: senderUser.id,
                username: senderUser.username,
                first_name: senderUser.firstName || null,
                last_name: senderUser.lastName || null,
                role: senderUser.role as user_role,
                region: senderUser.region,
                departement: senderUser.departement
            } : {
                id: authenticatedUser.id,
                username: authenticatedUser.username,
                first_name: authenticatedUser.first_name || null,
                last_name: authenticatedUser.last_name || null,
                role: authenticatedUser.role,
                region: authenticatedUser.region,
                departement: authenticatedUser.departement
            }
        };

        res.status(201).json({
            message: 'Alerte créée avec succès',
            alert: responseAlert
        });
    } catch (error) {
        console.error("[Alerts Controller] Erreur dans deleteAlert:", error);
        next(error);
    }
};

// Récupérer les destinataires (notifications) d'une alerte spécifique
export const getAlertRecipients = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const authenticatedUser = req.user as unknown as AuthenticatedUser;
        if (!authenticatedUser || !authenticatedUser.id) {
            return res.status(403).json({ message: "Utilisateur non authentifié." });
        }
        const rawRoleVal = (authenticatedUser as any).role;
        const roleNormalized = typeof rawRoleVal === 'string' ? rawRoleVal.toLowerCase().replace(/-/g, '_') : String(rawRoleVal).toLowerCase().replace(/-/g, '_');
        // Restreindre l'accès aux profils de supervision
        if (!['admin','agent','sub_agent'].includes(roleNormalized)) {
            return res.status(403).json({ message: "Accès refusé." });
        }

        const { alertId } = req.params;
        if (!alertId || isNaN(parseInt(alertId))) {
            return res.status(400).json({ message: "alertId invalide" });
        }
        const aid = parseInt(alertId);

        const rows: any[] = await db.execute(sql`
            SELECT n.id, n.user_id, n.alert_id, n.is_read, n.created_at,
                   u.first_name, u.last_name, u.role, u.region, u.departement
            FROM notifications n
            JOIN users u ON u.id = n.user_id
            WHERE n.alert_id = ${aid}
            ORDER BY u.role, u.region, u.departement, u.last_name, u.first_name
        ` as any);

        const recipients = (rows || []).map(r => ({
            id: r.id,
            is_read: !!r.is_read,
            created_at: r.created_at,
            user: {
                id: r.user_id,
                first_name: r.first_name ?? null,
                last_name: r.last_name ?? null,
                role: r.role ?? null,
                region: r.region ?? null,
                departement: r.departement ?? null,
            }
        }));

        res.status(200).json(recipients);
    } catch (error) {
        console.error('[Alerts Controller] Erreur dans getAlertRecipients:', error);
        next(error);
    }
};

// Récupérer les destinataires sur une période, groupé par alerte
export const getRecipients = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const authenticatedUser = req.user as unknown as AuthenticatedUser;
        if (!authenticatedUser || !authenticatedUser.id) {
            return res.status(403).json({ message: "Utilisateur non authentifié." });
        }
        const rawRoleVal = (authenticatedUser as any).role;
        const roleNormalized = typeof rawRoleVal === 'string' ? rawRoleVal.toLowerCase().replace(/-/g, '_') : String(rawRoleVal).toLowerCase().replace(/-/g, '_');
        if (!['admin','agent','sub_agent'].includes(roleNormalized)) {
            return res.status(403).json({ message: "Accès refusé." });
        }

        const { from, to, nature } = req.query as { from?: string; to?: string; nature?: string };
        const conditions: any[] = [];
        if (from) conditions.push(sql`a.created_at >= ${new Date(from)}`);
        if (to) conditions.push(sql`a.created_at <= ${new Date(to)}`);
        if (nature && typeof nature === 'string' && nature.trim() !== '') {
            conditions.push(sql`a.nature = ${nature}`);
        }
        const whereClause = conditions.length ? sql.join(conditions, sql` AND `) : sql`TRUE`;

        const rows: any[] = await db.execute(sql`
            SELECT a.id AS alert_id, a.nature, a.region, a.departement, a.created_at AS alert_created_at,
                   n.id AS notif_id, n.is_read, n.created_at AS notif_created_at,
                   u.id AS user_id, u.first_name, u.last_name, u.role, u.region AS user_region, u.departement AS user_departement
            FROM alerts a
            JOIN notifications n ON n.alert_id = a.id
            JOIN users u ON u.id = n.user_id
            WHERE ${whereClause}
            ORDER BY a.created_at DESC, a.id DESC, u.role, u.region, u.departement
        ` as any);

        const byAlert = new Map<number, any>();
        for (const r of (rows || [])) {
            const key = Number(r.alert_id);
            if (!byAlert.has(key)) {
                byAlert.set(key, {
                    alert_id: key,
                    nature: r.nature ?? null,
                    region: r.region ?? null,
                    departement: r.departement ?? null,
                    created_at: r.alert_created_at ?? null,
                    recipients: [] as any[]
                });
            }
            byAlert.get(key).recipients.push({
                id: r.notif_id,
                is_read: !!r.is_read,
                created_at: r.notif_created_at,
                user: {
                    id: r.user_id,
                    first_name: r.first_name ?? null,
                    last_name: r.last_name ?? null,
                    role: r.role ?? null,
                    region: r.user_region ?? null,
                    departement: r.user_departement ?? null,
                }
            });
        }
        res.status(200).json(Array.from(byAlert.values()));
    } catch (error) {
        console.error('[Alerts Controller] Erreur dans getRecipients:', error);
        next(error);
    }
};

export const getReceivedAlerts = async (req: Request, res: Response, next: NextFunction) => {
    try {
        await ensureAlertTreatmentColumns();
        const authenticatedUser = req.user as AuthenticatedUser;
        if (!authenticatedUser || !authenticatedUser.id) {
            return res.status(403).json({ message: "Utilisateur non authentifié." });
        // ... (rest of the code remains the same)
        }

        // On s'appuie uniquement sur les notifications créées côté création d'alerte.
        // Aucune restriction supplémentaire par rôle ici: l'inbox reflète exactement les notifications.

        // Toujours restreindre aux notifications de l'utilisateur authentifié
        const notificationsWhere = {
            user_id: authenticatedUser.id,
        } as any;

        // Rétrocompatibilité totale : si ?limit= n'est pas fourni, toutes les alertes (>200 incluses) restent accessibles.
        // Si ?limit= / ?page= est fourni, on applique LIMIT (limit+1) OFFSET offset pour calculer X-Pagination-Has-More sans COUNT(*).
        const pagination = parsePaginationParams(req.query, { defaultLimit: null, maxLimit: 500 });
        const limitClause = pagination.limit !== null
            ? sql`LIMIT ${pagination.limit + 1} OFFSET ${pagination.offset}`
            : sql``;

        // Utiliser SQL brut pour les jointures complexes (pagination optionnelle)
        let rawNotificationsFromDb: any[] = [];
        if (String(authenticatedUser.role || '').toLowerCase() === 'amodiataire') {
            const { amoId, linkedSenderUserIds } = await resolveAmodiataireAlertScope(authenticatedUser.id);
            const matchCond = buildAmodiataireAlertMatchCondition(authenticatedUser.id, amoId, linkedSenderUserIds);
            const amoRows: any = await db.execute(sql`
                SELECT DISTINCT ON (a.id)
                    COALESCE(n.id, -a.id) AS id,
                    ${authenticatedUser.id}::int AS user_id,
                    a.id AS alert_id,
                    COALESCE(n.message, a.message) AS message,
                    COALESCE(n.type, 'ALERT') AS type,
                    COALESCE(n.status, CASE WHEN COALESCE(n.is_read, false) THEN 'READ' ELSE 'NON_LU' END) AS status,
                    COALESCE(n.is_read, false) AS is_read,
                    COALESCE(n.created_at, a.created_at) AS created_at,
                    a.id as alert_id_full, a.title, a.message as alert_message, a.nature, a.region, a.zone,
                    a.lat, a.lon, a.departement, a.commune, a.arrondissement, a.localite, a.sender_id, a.created_at as alert_created_at, a.updated_at as alert_updated_at, a.audio_path, a.image_path,
                    a.treatment_status, a.treated_by_user_id, a.treated_at, a.resolution_note,
                    tu.first_name as treated_by_first_name, tu.last_name as treated_by_last_name, tag.grade as treated_by_grade,
                    u.id as sender_id_full, u.username, u.first_name, u.last_name, u.phone as sender_phone, u.role, u.region as sender_region, u.departement as sender_departement,
                    ag.grade as sender_grade, rm.label_fr as sender_role_metier
                FROM alerts a
                LEFT JOIN users u ON a.sender_id = u.id
                LEFT JOIN users tu ON tu.id = a.treated_by_user_id
                LEFT JOIN agents tag ON tag.user_id = tu.id
                LEFT JOIN notifications n ON n.alert_id = a.id AND n.user_id = ${authenticatedUser.id}
                LEFT JOIN agents ag ON ag.user_id = u.id
                LEFT JOIN roles_metier rm ON rm.id = ag.role_metier_id
                WHERE ${matchCond}
                  AND a.sender_id <> ${authenticatedUser.id}
                ORDER BY a.id DESC, COALESCE(n.created_at, a.created_at) DESC
            ` as any);
            const list = Array.isArray(amoRows) ? amoRows : amoRows?.rows || [];
            // Trier du plus récent au plus ancien puis appliquer la pagination éventuelle
            list.sort((x: any, y: any) => new Date(y.created_at || 0).getTime() - new Date(x.created_at || 0).getTime());
            rawNotificationsFromDb = pagination.limit !== null
                ? list.slice(pagination.offset, pagination.offset + pagination.limit + 1)
                : list;
        } else {
            const rows: any = await db.execute(sql`
                SELECT
                    n.id, n.user_id, n.alert_id, n.message, n.type, n.status, n.is_read, n.created_at,
                    a.id as alert_id_full, a.title, a.message as alert_message, a.nature, a.region, a.zone,
                    a.lat, a.lon, a.departement, a.commune, a.arrondissement, a.localite, a.sender_id, a.created_at as alert_created_at, a.updated_at as alert_updated_at, a.audio_path, a.image_path,
                    a.treatment_status, a.treated_by_user_id, a.treated_at, a.resolution_note,
                    tu.first_name as treated_by_first_name, tu.last_name as treated_by_last_name, tag.grade as treated_by_grade,
                    u.id as sender_id_full, u.username, u.first_name, u.last_name, u.phone as sender_phone, u.role, u.region as sender_region, u.departement as sender_departement,
                    ag.grade as sender_grade, rm.label_fr as sender_role_metier
                FROM notifications n
                LEFT JOIN alerts a ON n.alert_id = a.id
                LEFT JOIN users u ON a.sender_id = u.id
                LEFT JOIN users tu ON tu.id = a.treated_by_user_id
                LEFT JOIN agents tag ON tag.user_id = tu.id
                LEFT JOIN agents ag ON ag.user_id = u.id
                LEFT JOIN roles_metier rm ON rm.id = ag.role_metier_id
                WHERE n.user_id = ${authenticatedUser.id}
                ORDER BY n.created_at DESC
                ${limitClause}
            ` as any);
            rawNotificationsFromDb = Array.isArray(rows) ? rows : rows?.rows || [];
        }
        const safeRawNotifications = Array.isArray(rawNotificationsFromDb) ? rawNotificationsFromDb : [];
        const hasMoreReceived = pagination.limit !== null && safeRawNotifications.length > pagination.limit;
        const notificationsFromDb = hasMoreReceived && pagination.limit !== null
            ? safeRawNotifications.slice(0, pagination.limit)
            : safeRawNotifications;

        // Restructurer les données SQL en objets imbriqués
        const notificationsWithAlerts = notificationsFromDb.map(n => ({
            id: n.id,
            user_id: n.user_id,
            alert_id: n.alert_id,
            message: n.message,
            type: n.type,
            status: n.status,
            is_read: n.is_read,
            created_at: n.created_at,
            // updated_at non sélectionné dans la requête SQL, on laisse à null
            updated_at: null,
            alert: n.alert_id_full ? {
                id: n.alert_id_full,
                title: n.title,
                message: n.alert_message,
                nature: n.nature,
                region: n.region,
                zone: n.zone,
                lat: n.lat,
                lon: n.lon,
                departement: n.departement,
                commune: n.commune ?? null,
                arrondissement: n.arrondissement ?? null,
                localite: n.localite ?? null,
                audioPath: n.audio_path ?? null,
                imagePath: n.image_path ?? null,
                treatmentStatus: normalizeTreatmentStatus(n.treatment_status),
                treatedByUserId: n.treated_by_user_id ? Number(n.treated_by_user_id) : null,
                treatedByName: formatTreatedByName(n.treated_by_first_name, n.treated_by_last_name, n.treated_by_grade),
                treatedAt: n.treated_at ?? null,
                resolutionNote: n.resolution_note ?? null,
                sender_id: n.sender_id,
                created_at: n.alert_created_at,
                updated_at: n.alert_updated_at,
                users: n.sender_id_full ? {
                    id: n.sender_id_full,
                    username: n.username,
                    first_name: n.first_name,
                    last_name: n.last_name,
                    phone: n.sender_phone ?? null,
                    role: n.role,
                    region: n.sender_region,
                    departement: n.sender_departement,
                    grade: n.sender_grade,
                    roleMetier: n.sender_role_metier
                } : null
            } : null
        }));

        // Filtrer les notifications pour ne garder que celles avec une alerte associée non nulle
        const validNotifications = notificationsWithAlerts.filter(notif => {
            return notif.alert !== null && notif.alert !== undefined;
        });

        // Déduplication en vol des résolutions PostGIS par coordonnées (anti-N+1)
        const geoPromiseCache = new Map<string, Promise<{
            region: string | null;
            departement: string | null;
            commune: string | null;
            arrondissement: string | null;
            localite: string | null;
        }>>();
        const resolveAreasDedup = (lat: number, lon: number) => {
            const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
            const existing = geoPromiseCache.get(key);
            if (existing) return existing;
            const p = resolveAdministrativeAreas(lat, lon).catch(async (e) => {
                console.warn('[getReceivedAlerts] resolveAdministrativeAreas failed:', e);
                const resolved = await resolveRegionDeptFromCoords(lat, lon);
                return {
                    region: resolved.region ?? null,
                    departement: resolved.departement ?? null,
                    commune: null,
                    arrondissement: null,
                    localite: null,
                };
            });
            geoPromiseCache.set(key, p);
            return p;
        };

        const responseNotifications: NotificationResponse[] = await Promise.all(validNotifications.map(async (notif) => {
            let alertResponse: AlertResponse | undefined = undefined;
            if (notif.alert) {
                let computedRegion: string | null = (notif.alert as any).region ?? null;
                let computedDept: string | null = (notif.alert as any).departement ?? null;
                let computedCommune: string | null = (notif.alert as any).commune ?? null;
                let computedArrondissement: string | null = (notif.alert as any).arrondissement ?? null;
                let computedLocalite: string | null = (notif.alert as any).localite ?? null;
                const latVal = (notif.alert as any).lat as number | null | undefined;
                const lonVal = (notif.alert as any).lon as number | null | undefined;
                let latNum: number | null = (typeof latVal === 'number' && isFinite(latVal)) ? latVal : null;
                let lonNum: number | null = (typeof lonVal === 'number' && isFinite(lonVal)) ? lonVal : null;

                // Fallback: parser depuis zone si lat/lon manquants
                if (latNum == null || lonNum == null) {
                    const zoneStr = String((notif.alert as any).zone || '').trim();
                    const parts = zoneStr.split(',');
                    if (parts.length === 2) {
                        const pLat = parseFloat(parts[0]);
                        const pLon = parseFloat(parts[1]);
                        if (isFinite(pLat) && isFinite(pLon)) { latNum = pLat; lonNum = pLon; }
                    }
                }

                // Ne lancer PostGIS que si au moins une zone administrative manque en base
                const missingAdminArea = !computedRegion || !computedDept || !computedCommune || !computedArrondissement;
                if (missingAdminArea && latNum != null && lonNum != null) {
                    const areas = await resolveAreasDedup(latNum, lonNum);
                    computedRegion = computedRegion ?? areas.region ?? null;
                    computedDept = computedDept ?? areas.departement ?? null;
                    computedCommune = computedCommune ?? areas.commune ?? null;
                    computedArrondissement = computedArrondissement ?? areas.arrondissement ?? null;
                    computedLocalite = computedLocalite ?? areas.localite ?? null;
                }

                alertResponse = {
                    id: (notif.alert as any).id,
                    title: (notif.alert as any).title,
                    message: (notif.alert as any).message,
                    type: ((notif.alert as any).type || 'info'),
                    nature: (notif.alert as any).nature,
                    region: computedRegion,
                    zone: (notif.alert as any).zone,
                    departement: computedDept,
                    commune: computedCommune,
                    arrondissement: computedArrondissement,
                    localite: computedLocalite,
                    imagePath: (notif.alert as any).imagePath,
                    audioPath: (notif.alert as any).audioPath,
                    treatmentStatus: (notif.alert as any).treatmentStatus ?? 'nouvelle',
                    treatedByUserId: (notif.alert as any).treatedByUserId ?? null,
                    treatedByName: (notif.alert as any).treatedByName ?? null,
                    treatedAt: (notif.alert as any).treatedAt ?? null,
                    resolutionNote: (notif.alert as any).resolutionNote ?? null,
                    is_read: !!notif.is_read,
                    created_at: (notif.alert as any).created_at,
                    updated_at: (notif.alert as any).updated_at,
                    sender_id: (notif.alert as any).sender_id,
                    sender: (notif.alert as any).users ? {
                        id: (notif.alert as any).users.id,
                        username: (notif.alert as any).users.username,
                        first_name: (notif.alert as any).users.first_name,
                        last_name: (notif.alert as any).users.last_name,
                        phone: (notif.alert as any).users?.phone ?? null,
                        role: (notif.alert as any).users.role,
                        region: (notif.alert as any).users.region,
                        departement: ((notif.alert as any).users as any).departement,
                        grade: ((notif.alert as any).users as any).grade || null,
                        roleMetier: ((notif.alert as any).users as any).roleMetier || null,
                    } : undefined
                };
            }
            return {
                id: notif.id,
                user_id: notif.user_id,
                alert_id: notif.alert_id,
                message: notif.message,
                type: notif.type,
                status: (notif.status || 'UNKNOWN_STATUS') as string,
                is_read: !!notif.is_read,
                created_at: notif.created_at,
                updated_at: (notif as any).updated_at || null,
                alert: alertResponse
            };
        }));

        setPaginationHeaders(res, pagination, responseNotifications.length, hasMoreReceived);
        res.status(200).json(responseNotifications);
    } catch (error) {
        console.error('[ERROR] In getReceivedAlerts:', error);
        res.status(500).json({ message: 'Erreur interne du serveur' });
    }
};

export const getSentAlerts = async (req: Request, res: Response, next: NextFunction) => {
    try {
        await ensureAlertTreatmentColumns();
        const authenticatedUser = req.user as unknown as AuthenticatedUser;
        if (!authenticatedUser || !authenticatedUser.id) {
            return res.status(403).json({ message: "Utilisateur non authentifié." });
        }

        // Pagination optionnelle (?limit=&offset= / ?page=) avec X-Pagination-Has-More ;
        // sans paramètre, toutes les alertes envoyées restent accessibles (>100 et >200 incluses).
        const pagination = parsePaginationParams(req.query, { defaultLimit: null, maxLimit: 500 });
        const limitClause = pagination.limit !== null
            ? sql`LIMIT ${pagination.limit + 1} OFFSET ${pagination.offset}`
            : sql``;

        // Construire la requête avec jointure si nécessaire
        let rawSentAlertsFromDb: any[];

        if (authenticatedUser.role === user_role.admin) {
            // Pour les admins, joindre avec users et filtrer par rôle agent
            rawSentAlertsFromDb = await db.execute(sql`
                SELECT a.id, a.title, a.message, a.nature, a.region, a.zone,
                       a.lat, a.lon, a.departement, a.commune, a.arrondissement, a.localite,
                       a.sender_id, a.is_read,
                       a.created_at, a.updated_at, a.audio_path, a.image_path,
                       a.treatment_status, a.treated_by_user_id, a.treated_at, a.resolution_note,
                       tu.first_name as treated_by_first_name, tu.last_name as treated_by_last_name, tag.grade as treated_by_grade,
                       u.username, u.first_name, u.last_name, u.role,
                       u.region as user_region, u.departement as user_departement,
                       ag.grade, rm.label_fr as role_metier_label
                FROM alerts a
                LEFT JOIN users u ON a.sender_id = u.id
                LEFT JOIN users tu ON tu.id = a.treated_by_user_id
                LEFT JOIN agents tag ON tag.user_id = tu.id
                LEFT JOIN agents ag ON ag.user_id = u.id
                LEFT JOIN roles_metier rm ON rm.id = ag.role_metier_id
                WHERE u.role = 'agent'
                ORDER BY a.created_at DESC
                ${limitClause}
            ` as any);
        } else {
            // Pour les autres utilisateurs, filtrer par sender_id
            rawSentAlertsFromDb = await db.execute(sql`
                SELECT a.id, a.title, a.message, a.nature, a.region, a.zone,
                       a.lat, a.lon, a.departement, a.commune, a.arrondissement, a.localite,
                       a.sender_id, a.is_read,
                       a.created_at, a.updated_at, a.audio_path, a.image_path,
                       a.treatment_status, a.treated_by_user_id, a.treated_at, a.resolution_note,
                       tu.first_name as treated_by_first_name, tu.last_name as treated_by_last_name, tag.grade as treated_by_grade,
                       u.username, u.first_name, u.last_name, u.role,
                       u.region as user_region, u.departement as user_departement,
                       ag.grade, rm.label_fr as role_metier_label
                FROM alerts a
                LEFT JOIN users u ON a.sender_id = u.id
                LEFT JOIN users tu ON tu.id = a.treated_by_user_id
                LEFT JOIN agents tag ON tag.user_id = tu.id
                LEFT JOIN agents ag ON ag.user_id = u.id
                LEFT JOIN roles_metier rm ON rm.id = ag.role_metier_id
                WHERE a.sender_id = ${authenticatedUser.id}
                ORDER BY a.created_at DESC
                ${limitClause}
            ` as any);
        }

        const safeRawSent = Array.isArray(rawSentAlertsFromDb) ? rawSentAlertsFromDb : [];
        const hasMoreSent = pagination.limit !== null && safeRawSent.length > pagination.limit;
        const sentAlertsFromDb = hasMoreSent && pagination.limit !== null
            ? safeRawSent.slice(0, pagination.limit)
            : safeRawSent;

        // Restructurer les données SQL en objets imbriqués
        const alertsWithUsers = (Array.isArray(sentAlertsFromDb) ? sentAlertsFromDb : []).map(a => ({
            id: a.id,
            title: a.title,
            message: a.message,
            nature: a.nature,
            region: a.region,
            zone: a.zone,
            lat: a.lat,
            lon: a.lon,
            departement: a.departement,
            commune: a.commune ?? null,
            arrondissement: a.arrondissement ?? null,
            localite: a.localite ?? null,
            imagePath: a.image_path,
            audioPath: a.audio_path,
            treatmentStatus: normalizeTreatmentStatus(a.treatment_status),
            treatedByUserId: a.treated_by_user_id ? Number(a.treated_by_user_id) : null,
            treatedByName: formatTreatedByName(a.treated_by_first_name, a.treated_by_last_name, a.treated_by_grade),
            treatedAt: a.treated_at ?? null,
            resolutionNote: a.resolution_note ?? null,
            sender_id: a.sender_id,
            created_at: a.created_at,
            updated_at: a.updated_at,
            users: a.sender_id ? {
                id: a.sender_id,
                username: a.username,
                first_name: a.first_name,
                last_name: a.last_name,
                role: a.role,
                region: a.user_region,
                departement: a.user_departement,
                grade: a.grade,
                roleMetier: a.role_metier_label
            } : null
        }));

        // Charger en 1 seule requête SQL tous les accusés de lecture des alertes retournées (anti-N+1)
        const alertIds = alertsWithUsers.map((a) => Number(a.id)).filter((id) => Number.isFinite(id) && id > 0);
        const readersByAlertId = new Map<number, any[]>();
        if (alertIds.length > 0) {
            try {
                const allReaders: any[] = await db.execute(sql`
                    SELECT n.alert_id, u.role, u.first_name, u.last_name, a.grade, rm.label_fr AS role_metier_label
                    FROM notifications n
                    JOIN users u ON n.user_id = u.id
                    LEFT JOIN agents a ON u.id = a.user_id
                    LEFT JOIN roles_metier rm ON a.role_metier_id = rm.id
                    WHERE n.alert_id IN (${sql.join(alertIds.map((id) => sql`${id}`), sql`, `)})
                      AND n.is_read = true
                ` as any);
                for (const r of Array.isArray(allReaders) ? allReaders : []) {
                    const aid = Number((r as any)?.alert_id);
                    if (!Number.isFinite(aid)) continue;
                    const list = readersByAlertId.get(aid) || [];
                    list.push(r);
                    readersByAlertId.set(aid, list);
                }
            } catch (e) {
                console.warn('[getSentAlerts] Impossible de récupérer les lecteurs en lot:', e);
            }
        }

        // Déduplication en vol des résolutions PostGIS par coordonnées
        const sentGeoPromiseCache = new Map<string, Promise<{
            region: string | null;
            departement: string | null;
            commune: string | null;
            arrondissement: string | null;
            localite: string | null;
        }>>();
        const resolveSentAreasDedup = (lat: number, lon: number) => {
            const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
            const existing = sentGeoPromiseCache.get(key);
            if (existing) return existing;
            const p = resolveAdministrativeAreas(lat, lon).catch(async (e) => {
                console.warn('[getSentAlerts] resolveAdministrativeAreas failed:', e);
                const resolved = await resolveRegionDeptFromCoords(lat, lon);
                return {
                    region: resolved.region ?? null,
                    departement: resolved.departement ?? null,
                    commune: null,
                    arrondissement: null,
                    localite: null,
                };
            });
            sentGeoPromiseCache.set(key, p);
            return p;
        };

        const responseAlerts: AlertResponse[] = await Promise.all(alertsWithUsers.map(async (alert) => {
            const alertData = alert as any;
            let computedRegion: string | null = alertData.region ?? null;
            let computedDept: string | null = alertData.departement ?? null;
            let computedArrondissement: string | null = alertData.arrondissement ?? null;
            let computedCommune: string | null = alertData.commune ?? null;
            let computedLocalite: string | null = alertData.localite ?? null;
            let latNum: number | null = (typeof alertData.lat === 'number' && isFinite(alertData.lat)) ? alertData.lat : null;
            let lonNum: number | null = (typeof alertData.lon === 'number' && isFinite(alertData.lon)) ? alertData.lon : null;

            // Fallback: parser depuis zone si lat/lon manquants
            if (latNum == null || lonNum == null) {
                const zoneStr = String(alertData.zone || '').trim();
                const parts = zoneStr.split(',');
                if (parts.length === 2) {
                    const pLat = parseFloat(parts[0]);
                    const pLon = parseFloat(parts[1]);
                    if (isFinite(pLat) && isFinite(pLon)) { latNum = pLat; lonNum = pLon; }
                }
            }

            // Ne déclencher PostGIS que si des champs territoriaux manquent
            const missingAdminArea = !computedRegion || !computedDept || !computedCommune || !computedArrondissement;
            if (missingAdminArea && latNum != null && lonNum != null) {
                const resolved = await resolveSentAreasDedup(latNum, lonNum);
                computedRegion = computedRegion ?? resolved.region ?? null;
                computedDept = computedDept ?? resolved.departement ?? null;
                computedArrondissement = computedArrondissement ?? resolved.arrondissement ?? null;
                computedCommune = computedCommune ?? resolved.commune ?? null;
                computedLocalite = computedLocalite ?? resolved.localite ?? null;
            }

            // Lire les accusés de lecture depuis le lot préchargé
            const readers = readersByAlertId.get(Number(alertData.id)) || [];
            const roleSet = new Set<string>();
            const readByDetails: { name: string, role: string }[] = [];
            for (const r of readers) {
                const raw = (r as any)?.role;
                const norm = typeof raw === 'string' ? raw.toLowerCase().replace(/-/g, '_') : String(raw).toLowerCase().replace(/-/g, '_');

                let displayRole = 'Inconnu';
                if (norm === 'agent') { roleSet.add('IREF'); displayRole = 'IREF'; }
                else if (norm === 'sub_agent') { roleSet.add('Secteur'); displayRole = 'Secteur'; }
                else if (norm === 'admin') { roleSet.add('Admin'); displayRole = 'Admin'; }
                else { roleSet.add(raw); displayRole = raw; }

                const displayName = r.role_metier_label
                    ? r.role_metier_label
                    : ([r.first_name, r.last_name].filter(Boolean).join(' ') || 'Agent inconnu');
                readByDetails.push({ name: displayName, role: displayRole });
            }
            const order = ['IREF', 'Secteur', 'Admin'];
            const readByRoles = Array.from(roleSet).sort((a, b) => order.indexOf(a) - order.indexOf(b));

            return {
                id: alertData.id,
                title: alertData.title,
                message: alertData.message,
                type: alertData.type || 'info',
                nature: alertData.nature,
                region: computedRegion,
                zone: alertData.zone,
                departement: computedDept,
                arrondissement: computedArrondissement,
                commune: computedCommune,
                localite: computedLocalite,
                imagePath: alertData.imagePath,
                audioPath: alertData.audioPath,
                treatmentStatus: alertData.treatmentStatus ?? 'nouvelle',
                treatedByUserId: alertData.treatedByUserId ?? null,
                treatedByName: alertData.treatedByName ?? null,
                treatedAt: alertData.treatedAt ?? null,
                resolutionNote: alertData.resolutionNote ?? null,
                is_read: true,
                created_at: alertData.created_at,
                updated_at: alertData.updated_at,
                sender_id: alertData.sender_id,
                read_by_roles: readByRoles,
                read_by_details: readByDetails,
                sender: alertData.users ? {
                    id: alertData.users.id,
                    username: alertData.users.username,
                    first_name: alertData.users.first_name,
                    last_name: alertData.users.last_name,
                    role: alertData.users.role,
                    region: alertData.users.region,
                    departement: (alertData.users as any).departement,
                    grade: (alertData.users as any).grade || null,
                    roleMetier: (alertData.users as any).roleMetier || null,
                } : undefined
            };
        }));

        setPaginationHeaders(res, pagination, responseAlerts.length, hasMoreSent);
        res.status(200).json(responseAlerts);
    } catch (error) {
        console.error("[Alerts Controller] Erreur dans getSentAlerts:", error);
        next(error);
    }
};

export const markAsRead = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { alertId } = req.params; // Changé de notificationId à alertId
        const authenticatedUser = req.user as unknown as AuthenticatedUser;

        if (!authenticatedUser || !authenticatedUser.id) {
            return res.status(403).json({ message: "Utilisateur non authentifié." });
        }

        if (!alertId) {
            return res.status(400).json({ message: "L'ID de l'alerte est requis." });
        }

        // Trouver et mettre à jour la notification en une seule requête
        const updatedNotifications = await db.update(notifications as any)
            .set({ isRead: true, status: 'READ', updatedAt: new Date() })
            .where(and(
                eq(notifications.alertId as any, parseInt(alertId)),
                eq(notifications.userId as any, authenticatedUser.id)
            ))
            .returning();

        if (!updatedNotifications || updatedNotifications.length === 0) {
            const parsedAlertId = parseInt(alertId, 10);
            if (Number.isFinite(parsedAlertId)) {
                // Pour un amodiataire consultant une alerte historique de sa zone sans notification préalable :
                // créer une notification individuelle lue afin de préserver son état de lecture sans impacter les autres rôles
                if (String(authenticatedUser.role || '').toLowerCase() === 'amodiataire') {
                    const [inserted] = await db.insert(notifications as any).values({
                        userId: authenticatedUser.id,
                        alertId: parsedAlertId,
                        message: 'Alerte consultée',
                        isRead: true,
                        type: 'ALERT',
                        status: 'READ',
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    }).returning();
                    return res.status(200).json({
                        message: "Alerte marquée comme lue.",
                        alertId: parsedAlertId,
                        isRead: true,
                        notification: inserted,
                    });
                }

                // Permettre aux cadres territoriaux / administrateurs de marquer l'alerte comme lue même sans notification individuelle
                const updatedAlerts = await db.update(alerts as any)
                    .set({ isRead: true, updatedAt: new Date() })
                    .where(eq(alerts.id as any, parsedAlertId))
                    .returning();
                if (updatedAlerts && updatedAlerts.length > 0) {
                    return res.status(200).json({
                        message: "Alerte marquée comme lue.",
                        alertId: parsedAlertId,
                        isRead: true,
                    });
                }
            }
            console.log(`[Alerts Controller] markAsRead: Notification non trouvée pour alertId: ${alertId}, userId: ${authenticatedUser.id}`);
            return res.status(404).json({ message: "Notification non trouvée pour cette alerte et cet utilisateur." });
        }

        const updatedNotification = updatedNotifications[0];

        console.log(`[Alerts Controller] Notification ID: ${updatedNotification.id} marquée comme lue pour user ID: ${authenticatedUser.id}, alerte ID: ${alertId}`);
        // Renvoyer la notification mise à jour, qui inclut maintenant l'alerte avec les détails de l'expéditeur
        // Pour cela, nous devons refaire un fetch ou reconstruire la réponse avec l'alerte incluse.
        // Option simple : renvoyer juste un message de succès ou la notification simple.
        // Option complète : refetch la notification avec l'alerte et son sender.

        // Pour la simplicité, renvoyons la notification mise à jour. Le client devra peut-être rafraîchir.
        emitSocketEventToUser((req as any).app, authenticatedUser.id, 'unread:updated', { scope: 'alerts' });

        res.status(200).json({
            message: 'Notification marquée comme lue.',
            notification: updatedNotification // Contient les champs de la notification, mais pas l'objet 'alert' imbriqué avec 'sender'
                                        // Pour une meilleure UX, le client devrait mettre à jour son état local.
        });

    } catch (error) {
        console.error("[Alerts Controller] Erreur dans markAsRead:", error);
        // Gestion d'erreur générique (Prisma remplacé par Drizzle)
        next(error);
    }
};

export const markAllAsRead = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const authenticatedUser = req.user as unknown as AuthenticatedUser;

        await db.update(notifications as any)
            .set({ isRead: true, status: 'READ', updatedAt: new Date() })
            .where(and(
                eq(notifications.userId as any, authenticatedUser.id),
                eq(notifications.isRead as any, false)
            ));

        // Pour un amodiataire, marquer aussi comme lues les alertes historiques de sa zone sans ligne notifications préalable
        if (String(authenticatedUser.role || '').toLowerCase() === 'amodiataire') {
            const { amoId, linkedSenderUserIds } = await resolveAmodiataireAlertScope(authenticatedUser.id);
            const matchCond = buildAmodiataireAlertMatchCondition(authenticatedUser.id, amoId, linkedSenderUserIds);
            await db.execute(sql`
                INSERT INTO notifications (user_id, alert_id, message, is_read, type, status, created_at, updated_at)
                SELECT
                    ${authenticatedUser.id},
                    a.id,
                    COALESCE(a.message, 'Alerte consultée'),
                    true,
                    'ALERT',
                    'READ',
                    NOW(),
                    NOW()
                FROM alerts a
                LEFT JOIN users u ON u.id = a.sender_id
                LEFT JOIN notifications n ON n.alert_id = a.id AND n.user_id = ${authenticatedUser.id}
                WHERE ${matchCond}
                  AND a.sender_id <> ${authenticatedUser.id}
                  AND n.id IS NULL
            `);
        }

        emitSocketEventToUser((req as any).app, authenticatedUser.id, 'unread:updated', { scope: 'alerts' });

        res.status(200).json({ message: "Toutes les notifications ont été marquées comme lues." });
    } catch (error) {
        console.error("[Alerts Controller] Erreur dans markAllAsRead:", error);
        next(error);
    }
};

export const updateAlertStatus = async (req: Request, res: Response, next: NextFunction) => {
    try {
        await ensureAlertTreatmentColumns();
        const authenticatedUser = req.user as unknown as AuthenticatedUser;
        if (!authenticatedUser || !authenticatedUser.id) {
            return res.status(403).json({ message: "Utilisateur non authentifié." });
        }

        const numericAlertId = parseInt(String(req.params.alertId || ''), 10);
        if (!Number.isFinite(numericAlertId) || numericAlertId <= 0) {
            return res.status(400).json({ message: "ID d'alerte invalide." });
        }

        const rawStatus = String((req.body as any)?.status || '').trim().toLowerCase();
        if (rawStatus !== 'nouvelle' && rawStatus !== 'en_cours' && rawStatus !== 'resolue') {
            return res.status(400).json({ message: "Statut invalide. Valeurs attendues : nouvelle, en_cours, resolue." });
        }
        const nextStatus: AlertTreatmentStatus = rawStatus;

        const rawNote = typeof (req.body as any)?.note === 'string' ? (req.body as any).note.trim() : '';
        const cleanNote = rawNote ? rawNote.slice(0, 500) : null;

        // Vérifier que l'utilisateur est SuperAdmin, Admin, Superviseur ou Agent territorial habilité
        const isSuperAdmin = await storage.isSuperAdmin(authenticatedUser.id).catch(() => false);
        const roleLower = String(authenticatedUser.role || '').toLowerCase();
        const isAdminUser = roleLower === 'admin';
        const isTerritorialAgent = roleLower === 'agent' || roleLower === 'sub-agent';
        let isSupervisorUser = false;
        let supervisorProfile: {
            region: string | null;
            departement: string | null;
            commune: string | null;
            arrondissement: string | null;
            firstName: string | null;
            lastName: string | null;
        } | null = null;

        const profileRows: any[] = await db
            .select({
                region: users.region as any,
                departement: users.departement as any,
                commune: users.commune as any,
                arrondissement: users.arrondissement as any,
                firstName: users.firstName as any,
                lastName: users.lastName as any,
                isSupervisor: rolesMetier.isSupervisor as any,
            })
            .from(users as any)
            .leftJoin(agents as any, eq(agents.userId as any, users.id as any))
            .leftJoin(rolesMetier as any, eq(rolesMetier.id as any, agents.roleMetierId as any))
            .where(eq(users.id as any, authenticatedUser.id))
            .limit(1);

        const prof = profileRows?.[0];
        if (prof) {
            isSupervisorUser = Boolean(prof.isSupervisor);
            supervisorProfile = {
                region: prof.region ?? null,
                departement: prof.departement ?? null,
                commune: prof.commune ?? null,
                arrondissement: prof.arrondissement ?? null,
                firstName: prof.firstName ?? null,
                lastName: prof.lastName ?? null,
            };
        }

        if (!isSuperAdmin && !isAdminUser && !isSupervisorUser && !isTerritorialAgent) {
            return res.status(403).json({ message: "Action réservée aux administrateurs, superviseurs et agents habilités." });
        }

        // Charger l'alerte cible
        const alertRows: any[] = await db.execute(sql`
            SELECT id, title, nature, sender_id, region, departement, commune, arrondissement, treatment_status, resolution_note
            FROM alerts
            WHERE id = ${numericAlertId}
            LIMIT 1
        ` as any);
        const existingAlert = Array.isArray(alertRows) ? alertRows[0] : (alertRows as any)?.rows?.[0];
        if (!existingAlert) {
            return res.status(404).json({ message: "Alerte introuvable." });
        }

        // Vérifier que l'alerte relève bien de la circonscription du Superviseur ou de l'agent territorial
        if (!isSuperAdmin && !isAdminUser) {
            const notifCheck: any[] = await db.execute(sql`
                SELECT 1 FROM notifications
                WHERE alert_id = ${numericAlertId} AND user_id = ${authenticatedUser.id}
                LIMIT 1
            ` as any);
            const hasDirectNotif = Array.isArray(notifCheck) ? notifCheck.length > 0 : Boolean((notifCheck as any)?.rows?.length);

            if (!hasDirectNotif && supervisorProfile) {
                const inZone = alertMatchesSupervisorZone(
                    {
                        region: existingAlert.region ?? null,
                        departement: existingAlert.departement ?? null,
                        commune: existingAlert.commune ?? null,
                        arrondissement: existingAlert.arrondissement ?? null,
                    },
                    supervisorProfile
                );
                if (!inZone) {
                    return res.status(403).json({ message: "Cette alerte ne relève pas de votre circonscription." });
                }
            }
        }

        const now = new Date();
        const effectiveNote =
            nextStatus === 'nouvelle'
                ? null
                : cleanNote !== null
                    ? cleanNote
                    : existingAlert.resolution_note ?? null;

        const versionCheck = extractExpectedVersion(req);
        if (!versionCheck.ok) {
            return res.status(400).json({ code: 'INVALID_EXPECTED_VERSION', message: versionCheck.message });
        }

        const updatedAlertRows: any[] = (await db.execute(sql`
            UPDATE alerts
            SET treatment_status = ${nextStatus},
                treated_by_user_id = ${nextStatus === 'nouvelle' ? null : authenticatedUser.id},
                treated_at = ${nextStatus === 'nouvelle' ? sql`NULL` : sql`NOW()`},
                resolution_note = ${effectiveNote},
                is_read = true,
                updated_at = NOW(),
                version = COALESCE(version, 1) + 1
            WHERE id = ${numericAlertId}
              ${versionCheck.expectedVersion !== null ? sql`AND COALESCE(version, 1) = ${versionCheck.expectedVersion}` : sql``}
            RETURNING id, treatment_status, version
        `)) as any[];
        if (!Array.isArray(updatedAlertRows) || updatedAlertRows.length === 0) {
            const currentAlertRows: any[] = (await db.execute(sql`
                SELECT id, treatment_status, resolution_note, version
                FROM alerts
                WHERE id = ${numericAlertId}
                LIMIT 1
            `)) as any[];
            if (!currentAlertRows?.[0]) {
                return res.status(404).json({ message: "Alerte introuvable." });
            }
            return sendVersionConflict(res, {
                entity: 'alert',
                id: numericAlertId,
                expectedVersion: versionCheck.expectedVersion!,
                currentVersion: Number(currentAlertRows[0]?.version ?? 1),
                serverRecord: currentAlertRows[0],
            });
        }
        const nextAlertVersion = Number(updatedAlertRows[0]?.version ?? 1);
        res.setHeader('ETag', `"${nextAlertVersion}"`);

        // Marquer la notification de ce superviseur comme lue pour cette alerte
        await db.update(notifications as any)
            .set({ isRead: true, status: 'READ', updatedAt: now })
            .where(and(
                eq(notifications.alertId as any, numericAlertId),
                eq(notifications.userId as any, authenticatedUser.id)
            ))
            .catch(() => {});

        const statusLabelFr =
            nextStatus === 'en_cours'
                ? 'En cours'
                : nextStatus === 'resolue'
                    ? 'Résolue'
                    : 'Nouvelle';

        void storage.createHistory({
            userId: authenticatedUser.id,
            operation: 'alert_status',
            entityType: 'alert',
            entityId: numericAlertId,
            details: `Statut alerte #${numericAlertId} -> ${statusLabelFr}${effectiveNote ? ` (${effectiveNote})` : ''}`,
        }).catch(() => {});

        let treatedByGrade: string | null = null;
        try {
            const agGradeRows: any = await db.execute(
                sql`SELECT grade FROM agents WHERE user_id = ${authenticatedUser.id} LIMIT 1` as any
            );
            const agList = Array.isArray(agGradeRows) ? agGradeRows : agGradeRows?.rows || [];
            if (typeof agList[0]?.grade === 'string' && agList[0].grade.trim()) {
                treatedByGrade = agList[0].grade.trim();
            }
        } catch {}
        const treatedByName = formatTreatedByName(supervisorProfile?.firstName, supervisorProfile?.lastName, treatedByGrade);
        const payload = {
            alertId: numericAlertId,
            treatmentStatus: nextStatus,
            treatedByUserId: nextStatus === 'nouvelle' ? null : authenticatedUser.id,
            treatedByName: nextStatus === 'nouvelle' ? null : treatedByName,
            treatedAt: nextStatus === 'nouvelle' ? null : now.toISOString(),
            resolutionNote: effectiveNote,
        };

        // Diffuser la mise à jour en temps réel à l'émetteur + aux destinataires concernés
        try {
            const notifUsers: any[] = await db.execute(sql`
                SELECT DISTINCT user_id FROM notifications WHERE alert_id = ${numericAlertId}
            ` as any);
            const targetIds = new Set<number>([authenticatedUser.id]);
            if (existingAlert.sender_id) targetIds.add(Number(existingAlert.sender_id));
            for (const row of Array.isArray(notifUsers) ? notifUsers : []) {
                if (row?.user_id) targetIds.add(Number(row.user_id));
            }
            for (const uid of targetIds) {
                emitSocketEventToUser((req as any).app, uid, 'alert:status_updated', payload);
            }
            emitSocketEventToUser((req as any).app, authenticatedUser.id, 'unread:updated', { scope: 'alerts' });
        } catch {}

        return res.status(200).json({
            message: `Statut mis à jour : ${statusLabelFr}.`,
            ...payload,
        });
    } catch (error) {
        console.error("[Alerts Controller] Erreur dans updateAlertStatus:", error);
        next(error);
    }
};

export const deleteAlert = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { alertId } = req.params;
    const authenticatedUser = req.user as unknown as AuthenticatedUser;

        // Ajout d'une vérification pour alertId
        if (!alertId || isNaN(parseInt(alertId))) {
            console.log(`[Alerts Controller] deleteAlert: Tentative de suppression avec alertId invalide: ${alertId}`);
            return res.status(400).json({ message: "L'ID de l'alerte est requis et doit être un nombre valide." });
        }
        const numericAlertId = parseInt(alertId);

        const alertColumnsForDelete = {
          id: alerts.id as any,
          senderId: alerts.senderId as any,
          createdAt: alerts.createdAt as any
        };

        const alertResults = await db.select(alertColumnsForDelete as any).from(alerts as any).where(eq(alerts.id as any, numericAlertId)).limit(1);
        const alert = alertResults[0];

        if (!alert) {
            console.log(`[Alerts Controller] deleteAlert: Alerte non trouvée avec ID: ${numericAlertId}`);
            return res.status(404).json({ message: "Alerte non trouvée." });
        }

        // Comportement:
    // - Si l'utilisateur est l'émetteur de l'alerte ou admin: suppression globale de l'alerte + notifications
    // - Sinon (ex: agent régional/secteur, chasseur/guide destinataire): suppression seulement de SA notification liée à cette alerte
    const senderId = Number((alert as any).senderId ?? (alert as any).sender_id);
    const userId = Number((authenticatedUser as any).id);
    const isSender = Number.isFinite(senderId) && Number.isFinite(userId) && senderId === userId;
    // Normaliser le rôle pour comparer proprement (enum ou string possible)
    const rawRoleVal = (authenticatedUser as any).role;
    const roleNormalized = typeof rawRoleVal === 'string'
      ? rawRoleVal.toLowerCase().replace(/-/g, '_')
      : String(rawRoleVal).toLowerCase().replace(/-/g, '_');
    const isAdmin = roleNormalized === 'admin';

    console.log(`[Alerts Controller] deleteAlert DEBUG:`, {
        alertId: numericAlertId,
        alertSenderId: senderId,
        currentUserId: userId,
        currentUserRole: roleNormalized,
        isSender,
        isAdmin,
        willDoGlobalDelete: isSender || isAdmin,
        alertObject: alert
    });

    if (isSender || isAdmin) {
        // Validation de la limite de 2 minutes pour l'émetteur s'il n'est pas admin
        if (isSender && !isAdmin) {
            const createdAt = new Date((alert as any).createdAt);
            const now = new Date();
            const diffMinutes = (now.getTime() - createdAt.getTime()) / 60000;
            if (diffMinutes > 2) {
                console.log(`[Alerts Controller] deleteAlert: Tentative de suppression hors délai de 2 min par l'émetteur ${authenticatedUser.id} pour l'alerte ${numericAlertId}`);
                return res.status(403).json({ message: "Le délai de 2 minutes pour supprimer cette alerte est dépassé." });
            }
        }

        console.log(`[Alerts Controller] deleteAlert: Suppression globale par user ${authenticatedUser.id} (sender/admin) pour alerte ${numericAlertId}`);
        await db.delete(notifications as any).where(eq(notifications.alertId as any, numericAlertId));
        await db.delete(alerts as any).where(eq(alerts.id as any, numericAlertId));
        return res.status(200).json({ message: "Alerte et notifications associées supprimées avec succès." });
    }

    // Si l'utilisateur n'est ni l'émetteur ni admin, il ne peut pas supprimer l'alerte
    console.log(`[Alerts Controller] deleteAlert: Accès refusé pour la suppression par user ${authenticatedUser.id} (destinataire) pour l'alerte ${numericAlertId}`);
    return res.status(403).json({ message: "Vous n'êtes pas autorisé à supprimer cette alerte." });
  } catch (error) {
    console.error("[Alerts Controller] Erreur dans deleteAlert:", error);
    next(error);
  }
};
