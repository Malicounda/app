import { sql } from 'drizzle-orm';
import { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import proj4 from 'proj4';
import { db } from '../db.js';
import {
  buildSafeZoneAreaHaSql,
  buildSafeZoneAreaKm2Sql,
  ensureZonesGeometryAndAdminIntegrity,
  normalizeGeoName,
  syncZoneMetricsAndAdmin,
} from '../lib/zoneGeometryIntegrity.js';

function normalizeZoneResponsiblePhotoUrl(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return null;
  if (s.startsWith('/uploads/amodiataires/')) {
    return `/api/amodiataires/files/${encodeURIComponent(path.basename(s))}`;
  }
  if (s.startsWith('amodiataires/')) {
    return `/api/amodiataires/files/${encodeURIComponent(path.basename(s))}`;
  }
  if (s.startsWith('/uploads/documents/')) {
    return `/api/zones/files/${encodeURIComponent(path.basename(s))}`;
  }
  if (s.startsWith('documents/')) {
    return `/api/zones/files/${encodeURIComponent(path.basename(s))}`;
  }
  return s;
}

function normalizeZoneAttachments(raw: unknown): any {
  let parsed: any = null;
  try {
    parsed = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
  } catch {
    parsed = null;
  }
  if (!Array.isArray(parsed)) return parsed;
  return parsed.map((att: any) => {
    if (!att || typeof att !== 'object') return att;
    const url = typeof att.url === 'string' ? normalizeZoneResponsiblePhotoUrl(att.url) || att.url : att.url;
    return { ...att, url };
  });
}

async function getRegisteredZonePersonnelMaps(): Promise<{
  guidesByZone: Map<number, number>;
  trackersByZone: Map<number, number>;
}> {
  const guidesByZone = new Map<number, number>();
  const trackersByZone = new Map<number, number>();
  try {
    const gRows: any[] = await db.execute(sql`
      SELECT zone_id, COUNT(DISTINCT guide_id)::int AS cnt
      FROM (
        SELECT hg.zone_id, hg.id AS guide_id
        FROM hunting_guides hg
        WHERE hg.zone_id IS NOT NULL AND COALESCE(hg.is_active, TRUE) = TRUE
        UNION
        SELECT zg.zone_id, zg.guide_id
        FROM zone_guides zg
        INNER JOIN hunting_guides hg ON hg.id = zg.guide_id
        WHERE zg.zone_id IS NOT NULL
          AND zg.end_date IS NULL
          AND COALESCE(hg.is_active, TRUE) = TRUE
      ) combined
      GROUP BY zone_id
    ` as any) as any[];
    for (const r of Array.isArray(gRows) ? gRows : []) {
      const zid = Number(r.zone_id);
      if (Number.isInteger(zid) && zid > 0) guidesByZone.set(zid, Number(r.cnt) || 0);
    }
  } catch {
    try {
      const gRowsFallback: any[] = await db.execute(sql`
        SELECT zone_id, COUNT(*)::int AS cnt
        FROM hunting_guides
        WHERE zone_id IS NOT NULL AND COALESCE(is_active, TRUE) = TRUE
        GROUP BY zone_id
      ` as any) as any[];
      for (const r of Array.isArray(gRowsFallback) ? gRowsFallback : []) {
        const zid = Number(r.zone_id);
        if (Number.isInteger(zid) && zid > 0) guidesByZone.set(zid, Number(r.cnt) || 0);
      }
    } catch {}
  }
  try {
    const pRows: any[] = await db.execute(sql`
      SELECT zone_id, COUNT(*)::int AS cnt
      FROM zone_pisteurs
      WHERE zone_id IS NOT NULL AND COALESCE(is_active, TRUE) = TRUE
      GROUP BY zone_id
    ` as any) as any[];
    for (const r of Array.isArray(pRows) ? pRows : []) {
      const zid = Number(r.zone_id);
      if (Number.isInteger(zid) && zid > 0) trackersByZone.set(zid, Number(r.cnt) || 0);
    }
  } catch {}
  return { guidesByZone, trackersByZone };
}

export const getZones = async (req: Request, res: Response) => {
  try {
    await ensureZonesGeometryAndAdminIntegrity();
    const { type, lite, region, departement } = req.query as { type?: string; lite?: string; region?: string; departement?: string };

    const isLite = (lite === '1') || (typeof lite === 'string' && lite.toLowerCase() === 'true');


    // Couleurs normalisées par type (pour cohérence avec la légende carte)
    const TYPE_COLORS: Record<string, string> = {
      amodiee: '#F472B6',       // rose (légende)
      zic: '#3b82f6',           // bleu
      parc_visite: '#f59e0b',   // orange
      regulation: '#ef4444',    // rouge
    };

    // Chemin léger: ne renvoyer que les colonnes nécessaires depuis zones, sans géométrie ni calculs PostGIS
    if (isLite) {
      // Normalisation type locale au chemin lite
      const normalizeTypeLite = (v: any): string => {
        const raw = String(v || '')
          .toLowerCase()
          .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          .replace(/[\s/]+/g, '_')
          .trim();
        if (!raw) return '';
        if (raw.includes('zic')) return 'zic';
        if (raw.includes('amodi')) return 'amodiee';
        if (raw.includes('parc')) return 'parc_visite';
        if (raw.includes('regul')) return 'regulation';
        return raw;
      };

      const baseLite = sql`
        SELECT
          z.id, z.name, z.type, z.status, z.color, z.amodiataire_id,
          z.responsible_name, z.responsible_phone, z.responsible_email,
          COALESCE(NULLIF(TRIM(z.responsible_photo), ''), NULLIF(TRIM(a.photo), '')) AS responsible_photo,
          z.attachments, z.notes, z.guides_count, z.trackers_count,
          z.region, z.departement, z.commune, z.arrondissement,
          z.centroid_lat, z.centroid_lon, z.area_sq_km,
          (${buildSafeZoneAreaHaSql('z.geometry')}) AS computed_surface_ha,
          z.created_by, z.created_at, z.updated_at
        FROM zones z
        LEFT JOIN amodiataires a ON a.id = z.amodiataire_id
        ORDER BY z.id DESC
      `;
      let rowsLite = await db.execute(baseLite) as any[];

      // Filter by type, region, departement in JS (lite path, accent/hyphen-insensitive)
      if (type) rowsLite = rowsLite.filter((r: any) => String(r.type || '').toLowerCase() === String(type).toLowerCase());
      if (region) rowsLite = rowsLite.filter((r: any) => normalizeGeoName(r.region) === normalizeGeoName(region));
      if (departement) rowsLite = rowsLite.filter((r: any) => normalizeGeoName(r.departement) === normalizeGeoName(departement));

      // Types actifs et couleurs (pour cohérence avec la légende)
      const zoneTypeRows = await db.execute(sql`
        SELECT key, color, is_active FROM zone_types WHERE is_active = true
      `) as unknown as { key: string; color: string; is_active: boolean }[];
      const activeTypeKeys = new Set((zoneTypeRows || []).map(r => String(r.key || '').toLowerCase()));
      const typeColorMap: Record<string, string> = Object.fromEntries(
        (zoneTypeRows || []).map(r => [String(r.key || '').toLowerCase(), r.color || '#0ea5e9'])
      );

      // Désormais, ne retourner que les enregistrements de la table 'zones'
      const allLite = rowsLite || [];
      const { guidesByZone, trackersByZone } = await getRegisteredZonePersonnelMaps();

      const features = (allLite || []).map((r) => {
        const attachments = normalizeZoneAttachments(r.attachments);
        const outType = normalizeTypeLite(r.type);
        const color = typeColorMap[outType] || r.color || TYPE_COLORS[outType] || '#10b981';
        const registeredGuides = guidesByZone.get(Number(r.id)) ?? 0;
        const registeredTrackers = trackersByZone.get(Number(r.id)) ?? 0;
        const effectiveGuides = Math.max(Number(r.guides_count ?? 0) || 0, registeredGuides);
        const effectiveTrackers = Math.max(Number(r.trackers_count ?? 0) || 0, registeredTrackers);
        return {
          type: 'Feature',
          geometry: null,
          properties: {
            id: r.id,
            name: r.name,
            type: outType,
            status: r.status,
            color,
            amodiataire_id: r.amodiataire_id ?? null,
            responsible_name: r.responsible_name,
            responsible_phone: r.responsible_phone,
            responsible_email: r.responsible_email,
            responsible_photo: normalizeZoneResponsiblePhotoUrl(r.responsible_photo),
            attachments,
            notes: r.notes,
            guides_count: effectiveGuides,
            trackers_count: effectiveTrackers,
            registered_guides_count: registeredGuides,
            registered_trackers_count: registeredTrackers,
            region: r.region,
            departement: r.departement,
            commune: r.commune,
            arrondissement: r.arrondissement,
            centroid_lat: r.centroid_lat,
            centroid_lon: r.centroid_lon,
            area_sq_km:
              r.computed_surface_ha != null && Number(r.computed_surface_ha) > 0 && Number(r.computed_surface_ha) <= 20_000_000
                ? Number(r.computed_surface_ha) / 100.0
                : (typeof r.area_sq_km === 'number' && r.area_sq_km > 0 && r.area_sq_km <= 200_000 ? r.area_sq_km : null),
            surface_ha:
              r.computed_surface_ha != null && Number(r.computed_surface_ha) > 0 && Number(r.computed_surface_ha) <= 20_000_000
                ? Number(r.computed_surface_ha)
                : (typeof r.area_sq_km === 'number' && r.area_sq_km > 0 && r.area_sq_km <= 200_000 ? r.area_sq_km * 100.0 : null),
            perimetre_m: null,
            created_by: r.created_by,
            created_at: r.created_at,
            updated_at: r.updated_at,
            source_table: 'zones',
          }
        };
      });

      console.log(`[GET ZONES lite] Retourné ${features.length} zones (uniquement table 'zones', sans géométrie)`);
      return res.status(200).json({ type: 'FeatureCollection', features });
    }

    // 1. Récupérer les zones de la table "zones" (CSV, saisie manuelle)
    const baseZones = sql`
      SELECT
        z.id, z.name, z.type, z.status, z.color, z.amodiataire_id,
        z.responsible_name, z.responsible_phone, z.responsible_email,
        COALESCE(NULLIF(TRIM(z.responsible_photo), ''), NULLIF(TRIM(a.photo), '')) AS responsible_photo,
        z.attachments, z.notes, z.guides_count, z.trackers_count,
        z.region, z.departement, z.commune, z.arrondissement,
        z.centroid_lat, z.centroid_lon, z.area_sq_km,
        -- Calculs géographiques sûrs (UTM 28N au Sénégal, Geography CCW ailleurs -> zéro superficie aberrante)
        (${buildSafeZoneAreaHaSql('z.geometry')}) AS surface_ha,
        ST_Perimeter(Geography(ST_ForcePolygonCCW(ST_MakeValid(ST_Force2D(z.geometry))))) AS perimetre_m,
        z.created_by, z.created_at, z.updated_at,
        -- Simplification préservant la topologie pour accélérer le rendu (tolérance ~30m en degrés)
        ST_AsGeoJSON(ST_SimplifyPreserveTopology(z.geometry, 0.0003)) AS geojson,
        'zones' as source_table
      FROM zones z
      LEFT JOIN amodiataires a ON a.id = z.amodiataire_id
    `;

    const qZones = type
      ? sql`${baseZones} WHERE LOWER(z.type) = LOWER(${type}) ORDER BY z.id DESC`
      : sql`${baseZones} ORDER BY z.id DESC`;

    const rowsZones = await db.execute(qZones);
    const { guidesByZone, trackersByZone } = await getRegisteredZonePersonnelMaps();

    // Désormais, ne renvoyer que les enregistrements de la table 'zones'
    const zoneTypeRows = await db.execute(sql`
      SELECT key, color, is_active FROM zone_types WHERE is_active = true
    `) as unknown as { key: string; color: string; is_active: boolean }[];
    const typeColorMap: Record<string, string> = Object.fromEntries(
      (zoneTypeRows || []).map(r => [String(r.key || '').toLowerCase(), r.color || '#0ea5e9'])
    );

    const allRows = (rowsZones as any[])
      .filter((r: any) => {
        if (region && normalizeGeoName(r.region) !== normalizeGeoName(region)) return false;
        if (departement && normalizeGeoName(r.departement) !== normalizeGeoName(departement)) return false;
        return true;
      });

    const normalizeType = (v: any): string => {
      const raw = String(v || '')
        .toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[\s/]+/g, '_')
        .trim();
      if (!raw) return '';
      if (raw.includes('zic')) return 'zic';
      if (raw.includes('amodi')) return 'amodiee';
      if (raw.includes('parc')) return 'parc_visite';
      if (raw.includes('regul')) return 'regulation';
      return raw; // fallback: already one of expected keys
    };

    const features = allRows.map((r) => {
      let geometry = null;
      try { geometry = r.geojson ? JSON.parse(r.geojson as string) : null; } catch (_) { geometry = null; }
      const attachments = normalizeZoneAttachments(r.attachments);
      const outType = normalizeType(r.type);
      // Priorité à la couleur configurée dans zone_types, puis en base, puis légende par défaut
      const color = typeColorMap[outType] || r.color || TYPE_COLORS[outType] || '#10b981';
      const registeredGuides = guidesByZone.get(Number(r.id)) ?? 0;
      const registeredTrackers = trackersByZone.get(Number(r.id)) ?? 0;
      const effectiveGuides = Math.max(Number(r.guides_count ?? 0) || 0, registeredGuides);
      const effectiveTrackers = Math.max(Number(r.trackers_count ?? 0) || 0, registeredTrackers);
      return geometry ? {
        type: 'Feature',
        geometry,
        properties: {
          id: r.id,
          name: r.name,
          type: outType,
          status: r.status,
          color,
          amodiataire_id: r.amodiataire_id ?? null,
          responsible_name: r.responsible_name,
          responsible_phone: r.responsible_phone,
          responsible_email: r.responsible_email,
          responsible_photo: normalizeZoneResponsiblePhotoUrl(r.responsible_photo),
          attachments,
          notes: r.notes,
          guides_count: effectiveGuides,
          trackers_count: effectiveTrackers,
          registered_guides_count: registeredGuides,
          registered_trackers_count: registeredTrackers,
          region: r.region,
          departement: r.departement,
          commune: r.commune,
          arrondissement: r.arrondissement,
          centroid_lat: r.centroid_lat,
          centroid_lon: r.centroid_lon,
          area_sq_km: r.area_sq_km,
          surface_ha: r.surface_ha,
          perimetre_m: r.perimetre_m,
          created_by: r.created_by,
          created_at: r.created_at,
          updated_at: r.updated_at,
          source_table: 'zones',
        }
      } : null;
    }).filter(Boolean);

    console.log(`[GET ZONES] Retourné ${features.length} zones (uniquement table 'zones')`);

    return res.status(200).json({ type: 'FeatureCollection', features });
  } catch (error) {
    console.error('getZones error', error);
    return res.status(500).json({ message: 'Erreur serveur lors de la récupération des zones.' });
  }
};

export const createZone = async (req: Request, res: Response) => {
  try {
    // Support à la fois JSON et FormData
    let body: any = req.body;
    if (req.headers['content-type']?.includes('multipart/form-data')) {
      // Pour FormData, on doit parser les champs
      const {
        name,
        type,
        status = 'active',
        color = '#0ea5e9',
        responsible_name,
        responsible_phone,
        responsible_email,
        responsible_photo,
        attachments,
        notes,
        guides_count,
        trackers_count,
        region,
        departement,
        commune,
        arrondissement,
        centroid_lat,
        centroid_lon,
        created_by = (req as any)?.user?.username || 'system',
        geometry: geometryGeoJSON,
      } = req.body || {};

      body = {
        name,
        type,
        status,
        color,
        responsible_name,
        responsible_phone,
        responsible_email,
        responsible_photo,
        attachments: attachments ? JSON.parse(attachments) : null,
        notes,
        guides_count,
        trackers_count,
        region,
        departement,
        commune,
        arrondissement,
        centroid_lat: centroid_lat ? parseFloat(centroid_lat) : null,
        centroid_lon: centroid_lon ? parseFloat(centroid_lon) : null,
        created_by,
        geometry: geometryGeoJSON ? JSON.parse(geometryGeoJSON) : null,
      };
    } else {
      body = req.body;
    }

    const {
      name,
      type,
      status = 'active',
      color = '#0ea5e9',
      responsible_name,
      responsible_phone,
      responsible_email,
      responsible_photo,
      attachments,
      notes,
      guides_count,
      trackers_count,
      region,
      departement,
      commune,
      arrondissement,
      centroid_lat,
      centroid_lon,
      created_by = (req as any)?.user?.username || 'system',
      geometry: geometryGeoJSON,
    } = body || {};

    if (!name || !type) {
      return res.status(400).json({ message: 'name et type sont obligatoires' });
    }
    if (!geometryGeoJSON) {
      return res.status(400).json({ message: 'geometry (GeoJSON) est obligatoire pour la V1' });
    }

    // Validation périmètre pour agents régionaux et secteur
    const userRole = (req as any)?.user?.role;
    const userType = (req as any)?.user?.type;
    const userRegion = (req as any)?.user?.region;
    const userDepartement = (req as any)?.user?.departement || (req as any)?.user?.zone;

    const normalize = (s?: string | null) => String(s || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    // Agent régional: vérifier que la zone est dans sa région
    if (userRole === 'agent' && userType !== 'secteur' && userRegion) {
      const normalizedZoneRegion = normalize(region);
      const normalizedUserRegion = normalize(userRegion);
      if (normalizedZoneRegion && normalizedZoneRegion !== normalizedUserRegion) {
        console.log('[Backend] Agent régional tente de créer zone hors région:', { zoneRegion: region, userRegion });
        return res.status(403).json({
          message: `Vous n'êtes pas autorisé à créer une zone hors de votre région (${userRegion}).`
        });
      }
    }

    // Agent secteur: vérifier que la zone est dans son département
    if ((userRole === 'agent' && userType === 'secteur' && userDepartement) || (userRole === 'sub-agent' && userDepartement)) {
      const normalizedZoneDep = normalize(departement);
      const normalizedUserDep = normalize(userDepartement);
      if (normalizedZoneDep && normalizedZoneDep !== normalizedUserDep) {
        console.log('[Backend] Agent secteur tente de créer zone hors département:', { zoneDep: departement, userDep: userDepartement });
        return res.status(403).json({
          message: `Vous n'êtes pas autorisé à créer une zone hors de votre département (${userDepartement}).`
        });
      }
    }

    const geometryText = JSON.stringify(geometryGeoJSON);

    const result = await db.execute(sql`
      INSERT INTO zones (
        name, type, status, color,
        responsible_name, responsible_phone, responsible_email, responsible_photo,
        attachments, notes, guides_count, trackers_count,
        geometry, region, departement, commune, arrondissement,
        centroid_lat, centroid_lon, area_sq_km, created_by
      )
      VALUES (
        ${name}, ${type}, ${status}, ${color},
        ${responsible_name ?? null}, ${responsible_phone ?? null}, ${responsible_email ?? null}, ${responsible_photo ?? null},
        ${attachments ? JSON.stringify(attachments) : null}, ${notes ?? null}, ${guides_count ?? null}, ${trackers_count ?? null},
        ST_ForcePolygonCCW(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(${geometryText}), 4326)))), ${region ?? null}, ${departement ?? null}, ${commune ?? null}, ${arrondissement ?? null},
        ${centroid_lat ?? null},
        ${centroid_lon ?? null},
        NULL,
        ${created_by}
      )
      RETURNING id;
    `);
    const row = Array.isArray(result) ? result[0] : (result as any)?.rows?.[0] || result;
    if (row?.id) {
      await syncZoneMetricsAndAdmin(Number(row.id));
    }

    return res.status(201).json({ id: row?.id });
  } catch (error) {
    console.error('createZone error', error);
    return res.status(500).json({ message: 'Erreur serveur lors de la création de la zone.' });
  }
};

export const updateZone = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!id) return res.status(400).json({ message: 'id requis' });

    // Charger la zone existante pour appliquer les règles d'autorisation sur son créateur, sa localisation et son amodiataire
    let existingZone: {
      created_by?: string | null;
      region?: string | null;
      departement?: string | null;
      amodiataire_id?: number | null;
      responsible_name?: string | null;
    } | null = null;
    try {
      const rows: any[] = await db.execute(sql`SELECT created_by, region, departement, amodiataire_id, responsible_name FROM zones WHERE id = ${id} LIMIT 1`);
      existingZone = rows?.[0] || null;
    } catch (e) {
      console.error('updateZone fetch existing error', e);
    }
    if (!existingZone) {
      return res.status(404).json({ message: 'Zone introuvable' });
    }

    // Support à la fois JSON et FormData
    let body: any = req.body;
    if (req.headers['content-type']?.includes('multipart/form-data')) {
      // Pour FormData, on doit parser les champs
      const {
        name,
        type,
        status,
        color,
        amodiataire_id,
        responsible_name,
        responsible_phone,
        responsible_email,
        notes,
        guides_count,
        trackers_count,
        region,
        departement,
        commune,
        arrondissement,
        attachments,
      } = req.body || {};

      body = {
        name,
        type,
        status,
        color,
        amodiataire_id,
        responsible_name,
        responsible_phone,
        responsible_email,
        notes,
        guides_count,
        trackers_count,
        region,
        departement,
        commune,
        arrondissement,
        attachments,
      };
    } else {
      body = req.body;
    }

    const {
      name,
      type,
      status,
      color,
      amodiataire_id,
      responsible_name,
      responsible_phone,
      responsible_email,
      notes,
      guides_count,
      trackers_count,
      region,
      departement,
      commune,
      arrondissement,
      attachments,
    } = body || {};

    if (!name || !type) {
      return res.status(400).json({ message: 'name et type sont obligatoires' });
    }

    // Validation périmètre et RBAC pour UPDATE
    const userRole = (req as any)?.user?.role;
    const userType = (req as any)?.user?.type;
    const userRegion = (req as any)?.user?.region;
    const userDepartement = (req as any)?.user?.departement || (req as any)?.user?.zone;

    const normalize = (s?: string | null) => String(s || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    const normalizeText = (s?: string | null) => String(s || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .trim();
    const getCreatorLevel = (createdBy?: string | null): 'admin' | 'regional' | 'sector' | 'unknown' => {
      const c = normalizeText(createdBy);
      if (!c) return 'unknown';
      if (c.includes('admin')) return 'admin';
      if (c.includes('region') || c.includes('iref')) return 'regional';
      if (c.includes('secteur') || c.includes('sector') || c.includes('dept') || c.includes('departement')) return 'sector';
      return 'unknown';
    };

    // Règles RBAC basées sur le créateur de la zone existante
    if (userRole !== 'admin') {
      const creatorLevel = getCreatorLevel(existingZone.created_by);
      // Interdiction pour tous les agents/modérateurs sur zones créées par admin
      if ((userRole === 'agent' || userRole === 'sub-agent') && creatorLevel === 'admin') {
        return res.status(403).json({ message: `Vous n'êtes pas autorisé à modifier une zone créée par un administrateur.` });
      }
      // Agent secteur/sub-agent ne peut pas modifier une zone créée par un agent régional
      if (((userRole === 'agent' && userType === 'secteur') || userRole === 'sub-agent') && creatorLevel === 'regional') {
        return res.status(403).json({ message: `Vous n'êtes pas autorisé à modifier une zone créée par un agent régional.` });
      }
      // Agent régional peut modifier une zone créée par un agent de secteur uniquement si même région
      if (userRole === 'agent' && userType !== 'secteur' && creatorLevel === 'sector') {
        const zoneReg = normalize(existingZone.region);
        const usrReg = normalize(userRegion);
        if (zoneReg && usrReg && zoneReg !== usrReg) {
          return res.status(403).json({ message: `Vous n'êtes pas autorisé à modifier une zone hors de votre région (${userRegion}).` });
        }
      }
    }

    // Périmètre: se baser sur la localisation de la zone existante pour éviter contournement par payload
    if (userRole === 'agent' && userType !== 'secteur' && userRegion) {
      const normalizedExistingZoneRegion = normalize(existingZone.region);
      const normalizedUserRegion = normalize(userRegion);
      if (normalizedExistingZoneRegion && normalizedExistingZoneRegion !== normalizedUserRegion) {
        console.log('[Backend] Agent régional tente de modifier zone hors région (existing):', { zoneRegion: existingZone.region, userRegion });
        return res.status(403).json({ message: `Vous n'êtes pas autorisé à modifier une zone hors de votre région (${userRegion}).` });
      }
    }

    if ((userRole === 'agent' && userType === 'secteur' && userDepartement) || (userRole === 'sub-agent' && userDepartement)) {
      const normalizedExistingZoneDep = normalize(existingZone.departement);
      const normalizedUserDep = normalize(userDepartement);
      if (normalizedExistingZoneDep && normalizedExistingZoneDep !== normalizedUserDep) {
        console.log('[Backend] Agent secteur tente de modifier zone hors département (existing):', { zoneDep: existingZone.departement, userDep: userDepartement });
        return res.status(403).json({ message: `Vous n'êtes pas autorisé à modifier une zone hors de votre département (${userDepartement}).` });
      }
    }

    // Files uploaded by multer (from zones.routes.ts uploadDocs.any())
    // @ts-ignore
    const files = (req as any).files as Express.Multer.File[] | undefined;
    let responsiblePhotoUrl: string | null = null;
    const newAttachments: { name: string; url: string; mime?: string }[] = [];
    if (Array.isArray(files)) {
      for (const f of files) {
        const relative = `/uploads/documents/${f.filename}`;
        if (f.fieldname === 'responsible_photo') {
          responsiblePhotoUrl = relative;
        } else if (f.fieldname.startsWith('attachment_')) {
          newAttachments.push({ name: f.originalname, url: relative, mime: f.mimetype });
        }
      }
    }

    // Charger les pièces existantes pour les fusionner
    let existing: any[] = [];
    try {
      const rows: any[] = await db.execute(sql`SELECT responsible_photo, attachments FROM zones WHERE id = ${id} LIMIT 1`);
      const row0 = rows?.[0];
      if (row0?.attachments) {
        existing = typeof row0.attachments === 'string' ? JSON.parse(row0.attachments) : row0.attachments;
        if (!Array.isArray(existing)) existing = [];
      }
      // Si aucune nouvelle photo envoyée, garder l'ancienne
      if (!responsiblePhotoUrl && row0?.responsible_photo) {
        responsiblePhotoUrl = row0.responsible_photo as string;
      }
    } catch {}

    // Gestion des pièces jointes
    let finalAttachments: { name: string; url: string; mime?: string }[] = [];

    // Si le frontend envoie explicitement les attachments (pour suppression), les utiliser
    if (attachments !== undefined) {
      try {
        let parsedAttachments: any[] = [];
        if (typeof attachments === 'string') {
          // Gérer les cas où c'est une chaîne vide ou un JSON
          if (attachments.trim() === '' || attachments === '[]') {
            parsedAttachments = []; // Tableau vide explicite
            console.log('📎 Tableau vide explicite reçu du frontend');
          } else {
            parsedAttachments = JSON.parse(attachments);
          }
        } else if (Array.isArray(attachments)) {
          parsedAttachments = attachments;
        }

        if (Array.isArray(parsedAttachments)) {
          finalAttachments = [...parsedAttachments];
          console.log('📎 Utilisation des attachments envoyés par le frontend:', finalAttachments.length);
        } else {
          console.warn('📎 Attachments non-array reçu:', typeof attachments, attachments);
          finalAttachments = Array.isArray(existing) ? [...existing] : [];
        }
      } catch (e) {
        console.error('❌ Erreur parsing attachments:', e, 'Valeur reçue:', attachments);
        // Fallback vers les existants
        finalAttachments = Array.isArray(existing) ? [...existing] : [];
      }
    } else {
      // Sinon, fusionner les existants avec les nouveaux (comportement par défaut)
      if (existing && Array.isArray(existing)) {
        finalAttachments = [...existing];
      }
    }

    // Ajouter les nouvelles pièces jointes uploadées (s'il y en a)
    if (newAttachments && Array.isArray(newAttachments)) {
      for (const newAtt of newAttachments) {
        const exists = finalAttachments.some(existingAtt =>
          existingAtt.name === newAtt.name && existingAtt.url === newAtt.url
        );
        if (!exists) {
          finalAttachments.push(newAtt);
          console.log('📎 Ajout nouvelle pièce jointe:', newAtt.name);
        }
      }
    }

    let resolvedAmodiataireId: number | null | undefined = undefined;
    let linkedRespName = responsible_name;
    let linkedRespPhone = responsible_phone;
    let linkedRespEmail = responsible_email;
    const existingAmoId = existingZone.amodiataire_id ? Number(existingZone.amodiataire_id) : null;
    const isAdminOrRegionalUser =
      Boolean((req as any)?.user?.isSuperAdmin) ||
      ['admin', 'super_admin', 'superadmin'].includes(String(userRole || '').toLowerCase()) ||
      (String(userRole || '').toLowerCase() === 'agent' && String(userType || '').toLowerCase() !== 'secteur');

    if (amodiataire_id !== undefined) {
      const rawAmo = String(amodiataire_id ?? '').trim();
      if (!rawAmo || rawAmo === 'none' || rawAmo === 'null') {
        if (existingAmoId) {
          if (!isAdminOrRegionalUser) {
            return res.status(403).json({
              message: "Seuls un administrateur ou un agent régional peuvent dissocier un amodiataire d'une zone.",
            });
          }
          // Dissociation propre : libérer la zone pour éviter toute incohérence
          linkedRespName = null;
          linkedRespPhone = null;
          linkedRespEmail = null;
          responsiblePhotoUrl = null;
        }
        resolvedAmodiataireId = null;
      } else {
        const parsedAmoId = Number(rawAmo);
        if (Number.isInteger(parsedAmoId) && parsedAmoId > 0) {
          // Cohérence stricte : une zone déjà associée à un amodiataire ne peut pas être réaffectée à un autre sans dissociation préalable
          if (existingAmoId && existingAmoId !== parsedAmoId) {
            return res.status(409).json({
              message: "Cette zone est déjà associée à un autre amodiataire. Veuillez d'abord la dissocier avant de la réaffecter.",
            });
          }
          resolvedAmodiataireId = parsedAmoId;
          try {
            const amoRes: any = await db.execute(sql`
              SELECT name, phone, email, photo FROM amodiataires WHERE id = ${parsedAmoId} LIMIT 1
            `);
            const amoRows: any[] = Array.isArray(amoRes) ? amoRes : (amoRes?.rows || []);
            const amo = amoRows[0];
            if (amo) {
              if (!linkedRespName) linkedRespName = amo.name;
              if (!linkedRespPhone) linkedRespPhone = amo.phone;
              if (!linkedRespEmail) linkedRespEmail = amo.email;
              if (!responsiblePhotoUrl && amo.photo) {
                responsiblePhotoUrl = amo.photo;
              } else if (responsiblePhotoUrl && !amo.photo) {
                // Synchroniser la nouvelle photo vers la fiche Amodiataire si elle n'en avait pas encore
                await db.execute(sql`UPDATE amodiataires SET photo = ${responsiblePhotoUrl}, updated_at = NOW() WHERE id = ${parsedAmoId}`);
              }
            }
          } catch {}
        }
      }
    }

    const result = await db.execute(sql`
      UPDATE zones SET
        name = ${name},
        type = ${type},
        status = ${status || 'active'},
        color = ${color || '#0ea5e9'},
        amodiataire_id = ${resolvedAmodiataireId === undefined ? sql`amodiataire_id` : resolvedAmodiataireId},
        responsible_name = ${linkedRespName || null},
        responsible_phone = ${linkedRespPhone || null},
        responsible_email = ${linkedRespEmail || null},
        responsible_photo = ${responsiblePhotoUrl || null},
        attachments = ${finalAttachments.length > 0 ? JSON.stringify(finalAttachments) : null},
        notes = ${notes || null},
        guides_count = ${guides_count || null},
        trackers_count = ${trackers_count || null},
        region = COALESCE(NULLIF(${region || null}, ''), region),
        departement = COALESCE(NULLIF(${departement || null}, ''), departement),
        commune = COALESCE(NULLIF(${commune || null}, ''), commune),
        arrondissement = COALESCE(NULLIF(${arrondissement || null}, ''), arrondissement),
        area_sq_km = ${buildSafeZoneAreaKm2Sql('geometry')},
        updated_at = NOW()
      WHERE id = ${id}
      RETURNING id;
    `);

    const row = Array.isArray(result) ? result[0] : (result as any)?.rows?.[0] || result;
    if (!row || !row.id) return res.status(404).json({ message: 'Zone introuvable' });
    await syncZoneMetricsAndAdmin(Number(row.id));

    return res.status(200).json({ success: true, id: row.id });
  } catch (error) {
    console.error('updateZone error', error);
    return res.status(500).json({ message: 'Erreur serveur lors de la mise à jour.' });
  }
};

export const deleteZone = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!id) return res.status(400).json({ message: 'id requis' });

    const del = await db.execute(sql`DELETE FROM zones WHERE id = ${id} RETURNING id`);
    const row = Array.isArray(del) ? del[0] : (del as any)?.rows?.[0] || del;
    if (!row || !row.id) return res.status(404).json({ message: 'Zone introuvable' });

    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('deleteZone error', error);
    return res.status(500).json({ message: 'Erreur serveur lors de la suppression.' });
  }
};

// POST /api/zones/import (multipart form)
// Fields: file (CSV), name, type (zic|amodiee), color, region, departement, commune, arrondissement
// CSV formats supportés:
//  - lat,lon (ou latitude,longitude) en degrés décimaux
//  - coord (string) "lat,lon" par ligne
//  - UTM: easting,northing,zone (ex: 28N) -> conversion en WGS84
export const importZones = async (req: Request, res: Response) => {
  // @ts-ignore multer ajoute file
  const file = (req as any).file as Express.Multer.File | undefined;
  try {
    const {
      name,
      type,
      color = '#0ea5e9',
      status = 'active',
      region,
      departement,
      commune,
      arrondissement,
    } = req.body || {};

    if (!file) return res.status(400).json({ message: 'Fichier CSV manquant' });
    if (!name || !type) return res.status(400).json({ message: 'name et type requis' });

    // Validation périmètre pour agents régionaux et secteur (IMPORT)
    const userRole = (req as any)?.user?.role;
    const userType = (req as any)?.user?.type;
    const userRegion = (req as any)?.user?.region;
    const userDepartement = (req as any)?.user?.departement || (req as any)?.user?.zone;

    const normalizeStr = (s?: string | null) => String(s || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    // Agent régional: vérifier que la zone est dans sa région
    if (userRole === 'agent' && userType !== 'secteur' && userRegion) {
      const normalizedZoneRegion = normalizeStr(region);
      const normalizedUserRegion = normalizeStr(userRegion);
      if (normalizedZoneRegion && normalizedZoneRegion !== normalizedUserRegion) {
        console.log('[Backend] Agent régional tente d\'importer zone hors région:', { zoneRegion: region, userRegion });
        return res.status(403).json({
          message: `Vous n'êtes pas autorisé à importer une zone hors de votre région (${userRegion}).`
        });
      }
    }

    // Agent secteur: vérifier que la zone est dans son département
    if ((userRole === 'agent' && userType === 'secteur' && userDepartement) || (userRole === 'sub-agent' && userDepartement)) {
      const normalizedZoneDep = normalizeStr(departement);
      const normalizedUserDep = normalizeStr(userDepartement);
      if (normalizedZoneDep && normalizedZoneDep !== normalizedUserDep) {
        console.log('[Backend] Agent secteur tente d\'importer zone hors département:', { zoneDep: departement, userDep: userDepartement });
        return res.status(403).json({
          message: `Vous n'êtes pas autorisé à importer une zone hors de votre département (${userDepartement}).`
        });
      }
    }

    let raw = fs.readFileSync(file.path, 'utf8');
    // Remove potential UTF-8 BOM
    if (raw.charCodeAt(0) === 0xFEFF) {
      raw = raw.slice(1);
    }
    const rows = raw.split(/\r?\n/).filter(l => l && l.trim().length > 0);
    // Detect delimiter from header: prefer ; then , then tab then | if present
    const detectDelimiter = (s: string): RegExp => {
      if (s.includes(';')) return /\s*;\s*/;
      if (s.includes(',')) return /\s*,\s*/;
      if (s.includes('\t')) return /\t/;
      if (s.includes('|')) return /\s*\|\s*/;
      // Fallback: split on any of ; , tab or |
      return /\s*[;,\t|]\s*/;
    };
    if (rows.length < 2) {
      return res.status(400).json({ message: 'CSV vide ou incomplet (moins de 2 lignes trouvées)' });
    }
    const delim = detectDelimiter(rows[0]);
    const headerParts = rows[0].split(delim).map(h => h.trim().toLowerCase());

    // Parser l'en-tête
    const normalize = (s: string) => s.replace(/\uFEFF/g, '').trim().toLowerCase();
    const findIndexByAliases = (aliases: string[]) => headerParts.findIndex(h => aliases.includes(normalize(h)));

    const latAliases = ['lat','latitude','lat_deg','latdd','y'];
    const lonAliases = ['lon','lng','longitude','lon_deg','londd','x'];
    const coordAliases = ['coord','coords','latlon','lat_lon'];
    const eastAliases = ['easting','e','east'];
    const northAliases = ['northing','n','north'];
    const zoneAliases = ['zone','utm_zone','z'];

    const latIdx = findIndexByAliases(latAliases);
    const lonIdx = findIndexByAliases(lonAliases);
    const coordIdx = findIndexByAliases(coordAliases);
    const eastIdx = findIndexByAliases(eastAliases);
    const northIdx = findIndexByAliases(northAliases);
    const zoneIdx = findIndexByAliases(zoneAliases);

    const coords: [number, number][] = [];

    const parseNumber = (v: string) => {
      const t = v.replace(',', '.');
      const n = Number(t);
      return Number.isFinite(n) ? n : NaN;
    };

    // Définir un convertisseur UTM→WGS84 si colonnes UTM présentes
    const utmToWgs84 = (easting: number, northing: number, zone: string): [number, number] => {
      const match = /^(\d{1,2})([nNsS])$/.exec(zone);
      if (!match) throw new Error('Zone UTM invalide: ' + zone);
      const zoneNum = Number(match[1]);
      const hemi = match[2].toUpperCase();
      const proj = `+proj=utm +zone=${zoneNum} +datum=WGS84 +units=m +no_defs ${hemi === 'S' ? '+south' : ''}`.trim();
      const [lon, lat] = proj4(proj, 'WGS84', [easting, northing]);
      return [lat, lon];
    };

    for (let i = 1; i < rows.length; i++) {
      const line = rows[i];
      const parts = line.split(delim).map(s => s.trim());
      if (parts.length === 0) continue;

      if (coordIdx !== -1 && parts[coordIdx]) {
        // Accept both comma/semicolon and space as separator for the coord cell
        const cell = parts[coordIdx].replace(/\s+/g, ' ').trim();
        const pair = cell.split(/[\s]*[,;\s][\s]*/);
        if (pair.length >= 2) {
          const lat = parseNumber(pair[0]);
          const lon = parseNumber(pair[1]);
          if (Number.isFinite(lat) && Number.isFinite(lon)) coords.push([lat, lon]);
        }
      } else if (latIdx !== -1 && lonIdx !== -1) {
        const lat = parseNumber(parts[latIdx] || '');
        const lon = parseNumber(parts[lonIdx] || '');
        if (Number.isFinite(lat) && Number.isFinite(lon)) coords.push([lat, lon]);
      } else if (eastIdx !== -1 && northIdx !== -1 && zoneIdx !== -1) {
        const e = parseNumber(parts[eastIdx] || '');
        const n = parseNumber(parts[northIdx] || '');
        const z = (parts[zoneIdx] || '').toString();
        if (Number.isFinite(e) && Number.isFinite(n) && z) {
          try {
            const [lat, lon] = utmToWgs84(e, n, z);
            coords.push([lat, lon]);
          } catch {}
        }
      }
    }

    try { fs.unlinkSync(file.path); } catch {}

    if (coords.length < 3) {
      return res.status(400).json({
        message: `Nombre de points insuffisant (${coords.length}). Minimum 3.`,
        details: {
          headers: headerParts,
          detected: {
            latIdx, lonIdx, coordIdx, eastIdx, northIdx, zoneIdx
          }
        }
      });
    }

    // Construire un Polygon GeoJSON (lat,lon -> GeoJSON attend [lon, lat])
    const ring = coords.map(([lat, lon]) => [lon, lat]) as [number, number][];
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      ring.push([first[0], first[1]]);
    }

    const geometryGeoJSON = { type: 'Polygon', coordinates: [ring] };

    const result = await db.execute(sql`
      INSERT INTO zones (
        name, type, status, color,
        geometry, region, departement, commune, arrondissement,
        centroid_lat, centroid_lon, area_sq_km, created_by
      )
      VALUES (
        ${name}, ${type}, ${status}, ${color},
        ST_ForcePolygonCCW(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(geometryGeoJSON)}), 4326)))), ${region ?? null}, ${departement ?? null}, ${commune ?? null}, ${arrondissement ?? null},
        ST_Y(ST_PointOnSurface(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(geometryGeoJSON)}), 4326))))),
        ST_X(ST_PointOnSurface(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(geometryGeoJSON)}), 4326))))),
        NULL,
        ${(req as any)?.user?.username || 'system'}
      )
      RETURNING id;
    `);
    const row = Array.isArray(result) ? result[0] : (result as any)?.rows?.[0] || result;
    if (row?.id) {
      await syncZoneMetricsAndAdmin(Number(row.id));
    }

    return res.status(201).json({ id: row?.id, points: coords.length });
  } catch (error) {
    console.error('importZones error', error);
    return res.status(500).json({ message: 'Erreur serveur lors de l\'import CSV.' });
  } finally {
    try {
      // @ts-ignore
      if ((req as any).file?.path && fs.existsSync((req as any).file.path)) fs.unlinkSync((req as any).file.path);
    } catch {}
  }
};

// GET /api/zones/counts - returns counters for zic, amodiee, parc_visite, regulation
export const getZonesCounts = async (req: Request, res: Response) => {
  try {
    const user = (req as any)?.user;
    const role = (user?.role || '').toLowerCase();
    const region = (user?.region || '') as string;
    const departement = (user?.departement || user?.zone || '') as string;

    const norm = (s?: string | null) => {
      const cleaned = String(s || '')
        .toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      return !cleaned || /^[-—–_\s]+$/.test(cleaned) || cleaned === 'n/a' ? '' : cleaned;
    };
    const userRegion = norm(region);
    const userDep = role === 'agent' && !role.includes('sect') ? '' : norm(departement);

    // Filter by user scope only for agents
    let whereSql = sql``;
    const isAgent = role === 'agent' || role === 'sub-agent' || role.includes('regional') || role.includes('sector') || role.includes('secteur');
    if (isAgent) {
      const isSector = role === 'sub-agent' || role.includes('sector') || role.includes('secteur') || (!!userDep && role === 'agent');
      if (isSector && userDep) {
        whereSql = sql`WHERE lower(trim(coalesce(departement, ''))) = ${userDep}`;
      } else if (userRegion) {
        whereSql = sql`WHERE lower(trim(coalesce(region, ''))) = ${userRegion}`;
      }
    }

    const q = sql`
      WITH normalized AS (
        SELECT CASE
          WHEN lower(type) LIKE '%zic%' THEN 'zic'
          WHEN lower(type) LIKE '%amodi%' THEN 'amodiee'
          WHEN lower(type) LIKE '%parc%' THEN 'parc_visite'
          WHEN lower(type) LIKE '%regul%' THEN 'regulation'
          ELSE lower(type)
        END AS t
        FROM zones
        ${whereSql}
      )
      SELECT t AS type, COUNT(*)::int AS count
      FROM normalized
      GROUP BY t
    `;

    const rows = await db.execute(q) as unknown as { type: string; count: number }[];
    const out: Record<string, number> = { zic: 0, amodiee: 0, parc_visite: 0, regulation: 0 };
    for (const r of rows || []) {
      if (!r?.type) continue;
      const k = String(r.type).trim().toLowerCase();
      out[k] = (out[k] || 0) + Number(r.count || 0);
    }

    return res.status(200).json(out);
  } catch (error) {
    console.error('getZonesCounts error', error);
    return res.status(500).json({ message: 'Erreur serveur lors du comptage des zones.' });
  }
};
