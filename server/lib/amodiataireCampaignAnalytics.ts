import { sql } from 'drizzle-orm';
import { db } from '../db.js';

export interface AmodiataireAnalyticsScope {
  isAdmin: boolean;
  level: 'national' | 'region' | 'departement' | 'arrondissement' | 'commune' | 'amodiataire' | 'none';
  region: string | null;
  departement: string | null;
  arrondissement: string | null;
  commune: string | null;
  amodiataireId?: number | null;
}

export interface AmodiataireZoneCampaignRow {
  rank: number;
  year: number | null;
  campaignLabel: string;
  zoneId: number;
  zoneName: string;
  zoneType: string;
  amodiataireId: number;
  amodiataireName: string;
  companyName: string | null;
  region: string | null;
  departement: string | null;
  commune: string | null;
  areaHa: number;
  guidesCount: number;
  huntersTouristes: number;
  huntersResidents: number;
  huntersTotal: number;
  licenceFcfa: number;
  taxeAmodiationFcfa: number;
  directRevenueFcfa: number;
  huntersPermitsCount: number;
  huntersPermitsFcfa: number;
  huntersTaxesCount: number;
  huntersTaxesFcfa: number;
  huntersRevenueFcfa: number;
  habitatCount: number;
  habitatFcfa: number;
  socioCount: number;
  socioFcfa: number;
  investmentsTotalFcfa: number;
  totalContributionFcfa: number;
  prelevementsPieces: number;
  source: 'live' | 'snapshot';
}

export interface AmodiataireCampaignSummaryPoint {
  year: number;
  campaignLabel: string;
  isLive: boolean;
  zonesCount: number;
  amodiatairesCount: number;
  huntersTouristes: number;
  huntersResidents: number;
  huntersTotal: number;
  directRevenueFcfa: number;
  huntersRevenueFcfa: number;
  habitatCount: number;
  habitatFcfa: number;
  socioCount: number;
  socioFcfa: number;
  investmentsTotalFcfa: number;
  totalContributionFcfa: number;
  prelevementsPieces: number;
}

export interface AmodiataireCampaignAnalyticsPayload {
  selectedYear: number | null;
  campaigns: AmodiataireCampaignSummaryPoint[];
  rows: AmodiataireZoneCampaignRow[];
  totals: {
    zonesCount: number;
    amodiatairesCount: number;
    huntersTouristes: number;
    huntersResidents: number;
    huntersTotal: number;
    licenceFcfa: number;
    taxeAmodiationFcfa: number;
    directRevenueFcfa: number;
    huntersPermitsCount: number;
    huntersPermitsFcfa: number;
    huntersTaxesCount: number;
    huntersTaxesFcfa: number;
    huntersRevenueFcfa: number;
    habitatCount: number;
    habitatFcfa: number;
    socioCount: number;
    socioFcfa: number;
    investmentsTotalFcfa: number;
    totalContributionFcfa: number;
    prelevementsPieces: number;
  };
}

function extractRows(res: any): any[] {
  if (Array.isArray(res)) return res;
  if (res && Array.isArray(res.rows)) return res.rows;
  return [];
}

function normKey(v: unknown): string {
  return String(v || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^secteur\s+/i, '')
    .replace(/[^a-z0-9]+/g, '');
}

function matchesTerritorial(actual: unknown, expected: string | null): boolean {
  if (!expected) return true;
  const a = normKey(actual);
  const e = normKey(expected);
  if (!a || !e) return false;
  return a === e || a.includes(e) || e.includes(a);
}

let ensureTablePromise: Promise<void> | null = null;

export async function ensureAmodiataireArchivesTable(): Promise<void> {
  if (!ensureTablePromise) {
    ensureTablePromise = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS chasse_archives_amodiataires (
          id SERIAL PRIMARY KEY,
          year INTEGER NOT NULL,
          campaign_label TEXT NOT NULL,
          zone_id INTEGER NOT NULL,
          zone_name TEXT NOT NULL,
          zone_type TEXT DEFAULT 'amodiee',
          amodiataire_id INTEGER NOT NULL,
          amodiataire_name TEXT NOT NULL,
          company_name TEXT,
          region TEXT,
          departement TEXT,
          commune TEXT,
          area_ha DOUBLE PRECISION DEFAULT 0,
          guides_count INTEGER DEFAULT 0,
          hunters_touristes INTEGER DEFAULT 0,
          hunters_residents INTEGER DEFAULT 0,
          hunters_total INTEGER DEFAULT 0,
          licence_fcfa NUMERIC DEFAULT 0,
          taxe_amodiation_fcfa NUMERIC DEFAULT 0,
          direct_revenue_fcfa NUMERIC DEFAULT 0,
          hunters_permits_count INTEGER DEFAULT 0,
          hunters_permits_fcfa NUMERIC DEFAULT 0,
          hunters_taxes_count INTEGER DEFAULT 0,
          hunters_taxes_fcfa NUMERIC DEFAULT 0,
          hunters_revenue_fcfa NUMERIC DEFAULT 0,
          habitat_count INTEGER DEFAULT 0,
          habitat_fcfa NUMERIC DEFAULT 0,
          socio_count INTEGER DEFAULT 0,
          socio_fcfa NUMERIC DEFAULT 0,
          investments_total_fcfa NUMERIC DEFAULT 0,
          total_contribution_fcfa NUMERIC DEFAULT 0,
          prelevements_pieces INTEGER DEFAULT 0,
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE (year, zone_id, amodiataire_id)
        )
      ` as any);
      await db.execute(sql`
        ALTER TABLE chasse_archives_amodiataires
          ADD COLUMN IF NOT EXISTS habitat_count INTEGER DEFAULT 0,
          ADD COLUMN IF NOT EXISTS habitat_fcfa NUMERIC DEFAULT 0,
          ADD COLUMN IF NOT EXISTS socio_count INTEGER DEFAULT 0,
          ADD COLUMN IF NOT EXISTS socio_fcfa NUMERIC DEFAULT 0,
          ADD COLUMN IF NOT EXISTS investments_total_fcfa NUMERIC DEFAULT 0
      ` as any);
    })().catch((err) => {
      ensureTablePromise = null;
      throw err;
    });
  }
  return ensureTablePromise;
}

interface ParsedCampaignWindow {
  id: number;
  year: number;
  campaignLabel: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
}

function parseCampaignWindow(row: any): ParsedCampaignWindow | null {
  const s = row.start_date ? String(row.start_date).slice(0, 10) : '';
  const e = row.end_date ? String(row.end_date).slice(0, 10) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) return null;
  const txt = String(row.year || '').trim();
  const matches = txt.match(/\d{4}/g);
  let year = Number(e.slice(0, 4));
  let label = `${year - 1}-${year}`;
  if (matches && matches.length >= 2) {
    year = Number(matches[1]);
    label = `${matches[0]}-${matches[1]}`;
  } else {
    const sy = Number(s.slice(0, 4));
    const ey = Number(e.slice(0, 4));
    if (ey > sy) {
      year = ey;
      label = `${sy}-${ey}`;
    }
  }
  if (!Number.isInteger(year) || year < 1990 || year > 2100) return null;
  return {
    id: Number(row.id),
    year,
    campaignLabel: label,
    startDate: s,
    endDate: e,
    isActive: Boolean(row.is_active),
  };
}

function toIsoDate(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw.trim())) {
    return raw.trim().slice(0, 10);
  }
  const d = new Date(raw as any);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function resolveCampaignYear(
  windows: ParsedCampaignWindow[],
  rawDate: unknown,
  opts?: { expiryDate?: unknown; campaignId?: unknown; campaignLabel?: unknown }
): number | null {
  const cid = Number(opts?.campaignId);
  if (Number.isInteger(cid) && cid > 0) {
    const byId = windows.find((w) => w.id === cid);
    if (byId) return byId.year;
  }
  if (typeof opts?.campaignLabel === 'string' && opts.campaignLabel.trim()) {
    const m = opts.campaignLabel.match(/\d{4}/g);
    if (m && m.length >= 2) {
      const y2 = Number(m[1]);
      if (Number.isInteger(y2) && y2 >= 1990 && y2 <= 2100) return y2;
    } else if (m && m.length === 1) {
      const y1 = Number(m[0]);
      if (Number.isInteger(y1) && y1 >= 1990 && y1 <= 2100) return y1;
    }
  }

  const iso = toIsoDate(rawDate);
  if (iso) {
    const match = windows.find((w) => iso >= w.startDate && iso <= w.endDate);
    if (match) return match.year;
  }

  const expIso = toIsoDate(opts?.expiryDate);
  if (expIso) {
    const matchExp = windows.find((w) => expIso > w.startDate && expIso <= w.endDate);
    if (matchExp) return matchExp.year;
  }

  if (!iso) return null;
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  if (!Number.isInteger(y) || y < 1990 || y > 2100) return null;
  return m >= 10 ? y + 1 : y;
}

function matchesScope(
  rec: { amodiataireId: number; region?: string | null; departement?: string | null; commune?: string | null },
  scope: AmodiataireAnalyticsScope
): boolean {
  if (scope.isAdmin || scope.level === 'national') return true;
  if (scope.level === 'none') return false;
  if (scope.level === 'amodiataire') {
    return Boolean(scope.amodiataireId && Number(rec.amodiataireId) === Number(scope.amodiataireId));
  }
  if (scope.commune) {
    return (
      matchesTerritorial(rec.commune, scope.commune) &&
      (!scope.region || !rec.region || matchesTerritorial(rec.region, scope.region))
    );
  }
  if (scope.departement) {
    return (
      matchesTerritorial(rec.departement, scope.departement) &&
      (!scope.region || !rec.region || matchesTerritorial(rec.region, scope.region))
    );
  }
  if (scope.region) {
    return matchesTerritorial(rec.region, scope.region);
  }
  return false;
}

/**
 * Calcule les indicateurs et le classement des Zones Amodiées et Amodiataires
 * par campagne (strictement calé sur `hunting_campaigns`, zéro bug d'année civile)
 * ou consolidés sur toutes les campagnes.
 */
export async function computeAmodiataireCampaignAnalytics(params: {
  scope: AmodiataireAnalyticsScope;
  year?: number | null;
}): Promise<AmodiataireCampaignAnalyticsPayload> {
  await ensureAmodiataireArchivesTable();
  const { scope, year: requestedYear } = params;

  const [
    campaignRaw,
    snapshotRaw,
    zonesRaw,
    guidesRaw,
    assocRaw,
    permitsRaw,
    taxesRaw,
    activitiesRaw,
    licencesRaw,
    paymentsRaw,
    habitatRaw,
    socioRaw,
  ] = await Promise.all([
    db
      .execute(sql`
        SELECT id, year, start_date, end_date, is_active
        FROM hunting_campaigns
        WHERE start_date IS NOT NULL AND end_date IS NOT NULL
        ORDER BY is_active DESC, start_date DESC, id DESC
      ` as any)
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[AMO-ANALYTICS] Erreur SQL hunting_campaigns:', err?.message || err);
        return [];
      }),

    db
      .execute(sql`
        SELECT * FROM chasse_archives_amodiataires ORDER BY year DESC, total_contribution_fcfa DESC
      ` as any)
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[AMO-ANALYTICS] Erreur SQL snapshots:', err?.message || err);
        return [];
      }),

    db
      .execute(sql`
        SELECT
          z.id AS zone_id,
          z.name AS zone_name,
          COALESCE(z.type, 'amodiee') AS zone_type,
          z.amodiataire_id,
          COALESCE(NULLIF(TRIM(z.region), ''), NULLIF(TRIM(a.region), '')) AS region,
          COALESCE(NULLIF(TRIM(z.departement), ''), NULLIF(TRIM(a.departement), '')) AS departement,
          COALESCE(NULLIF(TRIM(z.commune), ''), NULLIF(TRIM(a.commune), '')) AS commune,
          COALESCE(z.area_sq_km * 100.0, 0) AS area_ha,
          a.name AS amodiataire_name,
          a.company_name AS company_name
        FROM zones z
        INNER JOIN amodiataires a ON a.id = z.amodiataire_id
        WHERE z.amodiataire_id IS NOT NULL
          AND COALESCE(z.status, 'active') <> 'deleted'
        ORDER BY z.name ASC
      ` as any)
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[AMO-ANALYTICS] Erreur SQL zones:', err?.message || err);
        return [];
      }),

    db
      .execute(sql`
        SELECT DISTINCT
          hg.id AS guide_id,
          COALESCE(zg.zone_id, hg.zone_id) AS zone_id
        FROM hunting_guides hg
        LEFT JOIN zone_guides zg ON zg.guide_id = hg.id
        WHERE COALESCE(zg.zone_id, hg.zone_id) IS NOT NULL
      ` as any)
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[AMO-ANALYTICS] Erreur SQL guides:', err?.message || err);
        return [];
      }),

    db
      .execute(sql`
        SELECT
          gha.guide_id,
          gha.hunter_id,
          gha.associated_at,
          COALESCE(h.category, '') AS hunter_category
        FROM guide_hunter_associations gha
        INNER JOIN hunters h ON h.id = gha.hunter_id
      ` as any)
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[AMO-ANALYTICS] Erreur SQL guide_hunter_associations:', err?.message || err);
        return [];
      }),

    db
      .execute(sql`
        SELECT
          p.id,
          p.hunter_id,
          COALESCE(p.price, 0) AS price,
          p.area,
          COALESCE(p.issue_date::timestamp, p.created_at) AS issued_at,
          p.expiry_date,
          COALESCE(h.category, '') AS hunter_category,
          COALESCE(pc.label_fr, '') AS pc_label
        FROM permits p
        LEFT JOIN hunters h ON h.id = p.hunter_id
        LEFT JOIN permit_categories pc ON pc.key = p.category_id
        WHERE LOWER(COALESCE(p.status, 'active')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
      ` as any)
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[AMO-ANALYTICS] Erreur SQL permits:', err?.message || err);
        return [];
      }),

    db
      .execute(sql`
        SELECT
          t.id,
          t.hunter_id,
          COALESCE(t.amount, 0) AS amount,
          COALESCE(t.issue_date::timestamp, t.created_at) AS issued_at
        FROM taxes t
        WHERE t.hunter_id IS NOT NULL
      ` as any)
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[AMO-ANALYTICS] Erreur SQL taxes:', err?.message || err);
        return [];
      }),

    db
      .execute(sql`
        SELECT
          ha.id,
          ha.hunter_id,
          GREATEST(COALESCE(ha.quantity, 1), 1)::int AS quantity,
          ha.created_at
        FROM hunting_activities ha
        WHERE ha.hunter_id IS NOT NULL
          AND ha.created_at IS NOT NULL
      ` as any)
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[AMO-ANALYTICS] Erreur SQL hunting_activities:', err?.message || err);
        return [];
      }),

    db
      .execute(sql`
        SELECT
          al.id,
          al.amodiataire_id,
          al.campagne_id,
          al.campagne_label,
          COALESCE(al.amount, 0) AS amount,
          COALESCE(al.licence_date::timestamp, al.confirmed_at, al.created_at) AS paid_at
        FROM amodiataire_licences al
        WHERE LOWER(COALESCE(al.status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
      ` as any)
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[AMO-ANALYTICS] Erreur SQL amodiataire_licences:', err?.message || err);
        return [];
      }),

    db
      .execute(sql`
        SELECT
          zap.id,
          zap.zone_id,
          zap.amodiataire_id,
          zap.campagne_id,
          zap.campagne_label,
          COALESCE(zap.amount, 0) AS amount,
          COALESCE(zap.paid_at::timestamp, zap.confirmed_at, zap.created_at) AS paid_at
        FROM zone_amodiation_payments zap
        WHERE LOWER(COALESCE(zap.status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
      ` as any)
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[AMO-ANALYTICS] Erreur SQL zone_amodiation_payments:', err?.message || err);
        return [];
      }),

    db
      .execute(sql`
        SELECT
          h.id,
          h.amodiataire_id,
          h.zone_id,
          h.campagne_id,
          COALESCE(h.amount_fcfa, 0) AS amount_fcfa,
          COALESCE(h.activity_date::timestamp, h.created_at) AS event_date,
          COALESCE(h.status, 'pending') AS status
        FROM amodiataire_habitat_activities h
        WHERE LOWER(COALESCE(h.status, 'pending')) NOT IN ('rejected', 'rejete', 'rejeté', 'cancelled', 'annule', 'annulé')
      ` as any)
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[AMO-ANALYTICS] Erreur SQL amodiataire_habitat_activities:', err?.message || err);
        return [];
      }),

    db
      .execute(sql`
        SELECT
          s.id,
          s.amodiataire_id,
          s.zone_id,
          s.campagne_id,
          COALESCE(s.amount_fcfa, 0) AS amount_fcfa,
          COALESCE(s.investment_date::timestamp, s.created_at) AS event_date,
          COALESCE(s.status, 'pending') AS status
        FROM amodiataire_socio_investments s
        WHERE LOWER(COALESCE(s.status, 'pending')) NOT IN ('rejected', 'rejete', 'rejeté', 'cancelled', 'annule', 'annulé')
      ` as any)
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[AMO-ANALYTICS] Erreur SQL amodiataire_socio_investments:', err?.message || err);
        return [];
      }),
  ]);

  const campaignWindows = campaignRaw
    .map(parseCampaignWindow)
    .filter(Boolean) as ParsedCampaignWindow[];
  const activeCampaign = campaignWindows.find((c) => c.isActive) || null;
  const campaignLabelByYear = new Map<number, string>();
  for (const w of campaignWindows) {
    campaignLabelByYear.set(w.year, w.campaignLabel);
  }

  // Zones dans le périmètre
  interface ZoneMeta {
    zoneId: number;
    zoneName: string;
    zoneType: string;
    amodiataireId: number;
    amodiataireName: string;
    companyName: string | null;
    region: string | null;
    departement: string | null;
    commune: string | null;
    areaHa: number;
    zoneNameNorm: string;
  }

  const allZones: ZoneMeta[] = zonesRaw.map((z: any) => ({
    zoneId: Number(z.zone_id),
    zoneName: String(z.zone_name || `Zone #${z.zone_id}`),
    zoneType: String(z.zone_type || 'amodiee'),
    amodiataireId: Number(z.amodiataire_id),
    amodiataireName: String(z.amodiataire_name || `Amodiataire #${z.amodiataire_id}`),
    companyName: z.company_name ? String(z.company_name) : null,
    region: z.region ? String(z.region) : null,
    departement: z.departement ? String(z.departement) : null,
    commune: z.commune ? String(z.commune) : null,
    areaHa: Math.round(Number(z.area_ha || 0) * 10) / 10,
    zoneNameNorm: normKey(z.zone_name),
  }));

  const scopedZones = allZones.filter((z) => matchesScope(z, scope));
  const zoneById = new Map<number, ZoneMeta>();
  const primaryZoneByAmo = new Map<number, number>();
  for (const z of scopedZones) {
    zoneById.set(z.zoneId, z);
    if (!primaryZoneByAmo.has(z.amodiataireId)) {
      primaryZoneByAmo.set(z.amodiataireId, z.zoneId);
    }
  }

  // Guides par zone
  const guideToZoneIds = new Map<number, number[]>();
  const guidesCountByZone = new Map<number, Set<number>>();
  for (const g of guidesRaw) {
    const gid = Number(g.guide_id);
    const zid = Number(g.zone_id);
    if (!zoneById.has(zid)) continue;
    const arr = guideToZoneIds.get(gid) || [];
    if (!arr.includes(zid)) arr.push(zid);
    guideToZoneIds.set(gid, arr);
    const gset = guidesCountByZone.get(zid) || new Set<number>();
    gset.add(gid);
    guidesCountByZone.set(zid, gset);
  }

  // Chasseurs rattachés à chaque zone via leurs guides (et catégorie chasseur)
  const hunterToZoneIds = new Map<number, Set<number>>();
  const hunterCategoryById = new Map<number, string>();
  const assocYearZones: Array<{ year: number; zoneId: number; hunterId: number; category: string }> = [];

  for (const a of assocRaw) {
    const gid = Number(a.guide_id);
    const hid = Number(a.hunter_id);
    const zids = guideToZoneIds.get(gid);
    if (!zids || zids.length === 0) continue;
    const cat = String(a.hunter_category || '');
    if (cat) hunterCategoryById.set(hid, cat);
    const hSet = hunterToZoneIds.get(hid) || new Set<number>();
    const assocYear = resolveCampaignYear(campaignWindows, a.associated_at);
    for (const zid of zids) {
      hSet.add(zid);
      if (assocYear) {
        assocYearZones.push({ year: assocYear, zoneId: zid, hunterId: hid, category: cat });
      }
    }
    hunterToZoneIds.set(hid, hSet);
  }

  // Snapshots figés par année (dans le périmètre)
  const snapshotYears = new Set<number>();
  const snapshotRowsByYear = new Map<number, AmodiataireZoneCampaignRow[]>();
  for (const s of snapshotRaw) {
    const sy = Number(s.year);
    const rec: AmodiataireZoneCampaignRow = {
      rank: 0,
      year: sy,
      campaignLabel: String(s.campaign_label || `${sy - 1}-${sy}`),
      zoneId: Number(s.zone_id),
      zoneName: String(s.zone_name || `Zone #${s.zone_id}`),
      zoneType: String(s.zone_type || 'amodiee'),
      amodiataireId: Number(s.amodiataire_id),
      amodiataireName: String(s.amodiataire_name || `Amodiataire #${s.amodiataire_id}`),
      companyName: s.company_name ? String(s.company_name) : null,
      region: s.region ? String(s.region) : null,
      departement: s.departement ? String(s.departement) : null,
      commune: s.commune ? String(s.commune) : null,
      areaHa: Math.round(Number(s.area_ha || 0) * 10) / 10,
      guidesCount: Number(s.guides_count || 0),
      huntersTouristes: Number(s.hunters_touristes || 0),
      huntersResidents: Number(s.hunters_residents || 0),
      huntersTotal: Number(s.hunters_total || 0),
      licenceFcfa: Math.round(Number(s.licence_fcfa || 0)),
      taxeAmodiationFcfa: Math.round(Number(s.taxe_amodiation_fcfa || 0)),
      directRevenueFcfa: Math.round(Number(s.direct_revenue_fcfa || 0)),
      huntersPermitsCount: Number(s.hunters_permits_count || 0),
      huntersPermitsFcfa: Math.round(Number(s.hunters_permits_fcfa || 0)),
      huntersTaxesCount: Number(s.hunters_taxes_count || 0),
      huntersTaxesFcfa: Math.round(Number(s.hunters_taxes_fcfa || 0)),
      huntersRevenueFcfa: Math.round(Number(s.hunters_revenue_fcfa || 0)),
      habitatCount: Number(s.habitat_count || 0),
      habitatFcfa: Math.round(Number(s.habitat_fcfa || 0)),
      socioCount: Number(s.socio_count || 0),
      socioFcfa: Math.round(Number(s.socio_fcfa || 0)),
      investmentsTotalFcfa: Math.round(
        Number(s.investments_total_fcfa ?? (Number(s.habitat_fcfa || 0) + Number(s.socio_fcfa || 0)))
      ),
      totalContributionFcfa: Math.round(Number(s.total_contribution_fcfa || 0)),
      prelevementsPieces: Number(s.prelevements_pieces || 0),
      source: 'snapshot',
    };
    if (!matchesScope(rec, scope)) continue;
    snapshotYears.add(sy);
    const list = snapshotRowsByYear.get(sy) || [];
    list.push(rec);
    snapshotRowsByYear.set(sy, list);
  }

  // Construction live par (year, zoneId)
  interface LiveAccumulator {
    year: number;
    zone: ZoneMeta;
    hunterIds: Map<number, string>;
    licenceFcfa: number;
    taxeAmodiationFcfa: number;
    huntersPermitsCount: number;
    huntersPermitsFcfa: number;
    huntersTaxesCount: number;
    huntersTaxesFcfa: number;
    habitatCount: number;
    habitatFcfa: number;
    socioCount: number;
    socioFcfa: number;
    prelevementsPieces: number;
  }

  const liveByYearZone = new Map<string, LiveAccumulator>();
  const liveYears = new Set<number>();
  if (activeCampaign) {
    liveYears.add(activeCampaign.year);
  }

  const getAcc = (year: number, zoneId: number): LiveAccumulator | null => {
    const zone = zoneById.get(zoneId);
    if (!zone) return null;
    liveYears.add(year);
    const key = `${year}|${zoneId}`;
    let acc = liveByYearZone.get(key);
    if (!acc) {
      acc = {
        year,
        zone,
        hunterIds: new Map<number, string>(),
        licenceFcfa: 0,
        taxeAmodiationFcfa: 0,
        huntersPermitsCount: 0,
        huntersPermitsFcfa: 0,
        huntersTaxesCount: 0,
        huntersTaxesFcfa: 0,
        habitatCount: 0,
        habitatFcfa: 0,
        socioCount: 0,
        socioFcfa: 0,
        prelevementsPieces: 0,
      };
      liveByYearZone.set(key, acc);
    }
    return acc;
  };

  // Garantir que toutes les zones du périmètre apparaissent sur la campagne active Live (même avec 0 chasseur)
  if (activeCampaign && !snapshotYears.has(activeCampaign.year)) {
    for (const z of scopedZones) {
      getAcc(activeCampaign.year, z.zoneId);
    }
  }

  // 1. Associations guide-chasseur datées dans la campagne
  for (const a of assocYearZones) {
    const acc = getAcc(a.year, a.zoneId);
    if (acc) acc.hunterIds.set(a.hunterId, a.category);
  }

  // 2. Licences d'amodiation (attribuées à la zone principale de l'amodiataire pour éviter tout double comptage)
  for (const l of licencesRaw) {
    const amoId = Number(l.amodiataire_id);
    const primaryZoneId = primaryZoneByAmo.get(amoId);
    if (!primaryZoneId) continue;
    const y = resolveCampaignYear(campaignWindows, l.paid_at, {
      campaignId: l.campagne_id,
      campaignLabel: l.campagne_label,
    });
    if (!y) continue;
    const acc = getAcc(y, primaryZoneId);
    if (acc) acc.licenceFcfa += Math.round(Number(l.amount || 0));
  }

  // 3. Paiements taxe d'amodiation (rattachés directement à `zone_id`)
  for (const p of paymentsRaw) {
    const zid = Number(p.zone_id);
    if (!zoneById.has(zid)) continue;
    const y = resolveCampaignYear(campaignWindows, p.paid_at, {
      campaignId: p.campagne_id,
      campaignLabel: p.campagne_label,
    });
    if (!y) continue;
    const acc = getAcc(y, zid);
    if (acc) acc.taxeAmodiationFcfa += Math.round(Number(p.amount || 0));
  }

  // Résoudre la zone amodiée d'un chasseur (via ses guides associés, ou via le champ `area` du permis)
  const resolveZoneForHunter = (hunterId: number, permitArea?: unknown): number | null => {
    const guideZones = hunterToZoneIds.get(hunterId);
    if (guideZones && guideZones.size > 0) {
      return Array.from(guideZones)[0];
    }
    if (permitArea) {
      const areaNorm = normKey(permitArea);
      if (areaNorm.length >= 4) {
        const matched = scopedZones.find(
          (z) => z.zoneNameNorm.length >= 4 && (areaNorm.includes(z.zoneNameNorm) || z.zoneNameNorm.includes(areaNorm))
        );
        if (matched) return matched.zoneId;
      }
    }
    return null;
  };

  // 4. Permis des chasseurs accueillis dans chaque zone (recette induite)
  for (const p of permitsRaw) {
    const hid = Number(p.hunter_id);
    const zid = resolveZoneForHunter(hid, p.area);
    if (!zid) continue;
    const y = resolveCampaignYear(campaignWindows, p.issued_at, { expiryDate: p.expiry_date });
    if (!y) continue;
    const acc = getAcc(y, zid);
    if (!acc) continue;
    const cat = String(p.hunter_category || hunterCategoryById.get(hid) || p.pc_label || '');
    acc.hunterIds.set(hid, cat);
    acc.huntersPermitsCount += 1;
    acc.huntersPermitsFcfa += Math.round(Number(p.price || 0));
  }

  // 5. Taxes d'abattage des chasseurs accueillis
  for (const t of taxesRaw) {
    const hid = Number(t.hunter_id);
    const zid = resolveZoneForHunter(hid);
    if (!zid) continue;
    const y = resolveCampaignYear(campaignWindows, t.issued_at);
    if (!y) continue;
    const acc = getAcc(y, zid);
    if (!acc) continue;
    acc.hunterIds.set(hid, hunterCategoryById.get(hid) || '');
    acc.huntersTaxesCount += 1;
    acc.huntersTaxesFcfa += Math.round(Number(t.amount || 0));
  }

  // 6. Prélèvements des chasseurs accueillis
  for (const ha of activitiesRaw) {
    const hid = Number(ha.hunter_id);
    const zid = resolveZoneForHunter(hid);
    if (!zid) continue;
    const y = resolveCampaignYear(campaignWindows, ha.created_at);
    if (!y) continue;
    const acc = getAcc(y, zid);
    if (!acc) continue;
    acc.hunterIds.set(hid, hunterCategoryById.get(hid) || '');
    acc.prelevementsPieces += Math.max(1, Number(ha.quantity || 1));
  }

  // 7. Réalisations Habitat de la Faune (coût chiffré en FCFA par zone / campagne)
  for (const h of habitatRaw) {
    const amoId = Number(h.amodiataire_id);
    const explicitZid = h.zone_id != null ? Number(h.zone_id) : null;
    const zid = explicitZid && zoneById.has(explicitZid) ? explicitZid : primaryZoneByAmo.get(amoId) ?? null;
    if (!zid) continue;
    const y = resolveCampaignYear(campaignWindows, h.event_date, { campaignId: h.campagne_id });
    if (!y) continue;
    const acc = getAcc(y, zid);
    if (!acc) continue;
    acc.habitatCount += 1;
    acc.habitatFcfa += Math.round(Number(h.amount_fcfa || 0));
  }

  // 8. Investissements Socio-Économiques (coût chiffré en FCFA par zone / campagne)
  for (const s of socioRaw) {
    const amoId = Number(s.amodiataire_id);
    const explicitZid = s.zone_id != null ? Number(s.zone_id) : null;
    const zid = explicitZid && zoneById.has(explicitZid) ? explicitZid : primaryZoneByAmo.get(amoId) ?? null;
    if (!zid) continue;
    const y = resolveCampaignYear(campaignWindows, s.event_date, { campaignId: s.campagne_id });
    if (!y) continue;
    const acc = getAcc(y, zid);
    if (!acc) continue;
    acc.socioCount += 1;
    acc.socioFcfa += Math.round(Number(s.amount_fcfa || 0));
  }

  // Fusion par année : priorité au snapshot figé s'il existe, sinon calcul live
  const allYears = Array.from(new Set([...Array.from(snapshotYears), ...Array.from(liveYears)])).sort(
    (a, b) => b - a
  );

  const rowsByYear = new Map<number, AmodiataireZoneCampaignRow[]>();
  const campaigns: AmodiataireCampaignSummaryPoint[] = [];

  for (const y of allYears) {
    const label = campaignLabelByYear.get(y) || `${y - 1}-${y}`;
    let yearRows: AmodiataireZoneCampaignRow[];

    if (snapshotYears.has(y)) {
      yearRows = [...(snapshotRowsByYear.get(y) || [])];
    } else {
      yearRows = [];
      for (const acc of liveByYearZone.values()) {
        if (acc.year !== y) continue;
        let huntersTouristes = 0;
        let huntersResidents = 0;
        for (const cat of acc.hunterIds.values()) {
          if (normKey(cat).includes('tourist')) huntersTouristes += 1;
          else huntersResidents += 1;
        }
        const huntersTotal = huntersTouristes + huntersResidents;
        const directRevenueFcfa = acc.licenceFcfa + acc.taxeAmodiationFcfa;
        const huntersRevenueFcfa = acc.huntersPermitsFcfa + acc.huntersTaxesFcfa;
        const investmentsTotalFcfa = acc.habitatFcfa + acc.socioFcfa;
        const totalContributionFcfa = directRevenueFcfa + huntersRevenueFcfa + investmentsTotalFcfa;

        yearRows.push({
          rank: 0,
          year: y,
          campaignLabel: label,
          zoneId: acc.zone.zoneId,
          zoneName: acc.zone.zoneName,
          zoneType: acc.zone.zoneType,
          amodiataireId: acc.zone.amodiataireId,
          amodiataireName: acc.zone.amodiataireName,
          companyName: acc.zone.companyName,
          region: acc.zone.region,
          departement: acc.zone.departement,
          commune: acc.zone.commune,
          areaHa: acc.zone.areaHa,
          guidesCount: guidesCountByZone.get(acc.zone.zoneId)?.size || 0,
          huntersTouristes,
          huntersResidents,
          huntersTotal,
          licenceFcfa: acc.licenceFcfa,
          taxeAmodiationFcfa: acc.taxeAmodiationFcfa,
          directRevenueFcfa,
          huntersPermitsCount: acc.huntersPermitsCount,
          huntersPermitsFcfa: acc.huntersPermitsFcfa,
          huntersTaxesCount: acc.huntersTaxesCount,
          huntersTaxesFcfa: acc.huntersTaxesFcfa,
          huntersRevenueFcfa,
          habitatCount: acc.habitatCount,
          habitatFcfa: acc.habitatFcfa,
          socioCount: acc.socioCount,
          socioFcfa: acc.socioFcfa,
          investmentsTotalFcfa,
          totalContributionFcfa,
          prelevementsPieces: acc.prelevementsPieces,
          source: 'live',
        });
      }
    }

    yearRows.sort(
      (a, b) =>
        b.totalContributionFcfa - a.totalContributionFcfa ||
        b.huntersTotal - a.huntersTotal ||
        a.zoneName.localeCompare(b.zoneName, 'fr')
    );
    yearRows.forEach((r, idx) => {
      r.rank = idx + 1;
    });
    rowsByYear.set(y, yearRows);

    const amoSet = new Set(yearRows.map((r) => r.amodiataireId));
    campaigns.push({
      year: y,
      campaignLabel: label,
      isLive: Boolean(activeCampaign && activeCampaign.year === y && !snapshotYears.has(y)),
      zonesCount: yearRows.length,
      amodiatairesCount: amoSet.size,
      huntersTouristes: yearRows.reduce((s, r) => s + r.huntersTouristes, 0),
      huntersResidents: yearRows.reduce((s, r) => s + r.huntersResidents, 0),
      huntersTotal: yearRows.reduce((s, r) => s + r.huntersTotal, 0),
      directRevenueFcfa: yearRows.reduce((s, r) => s + r.directRevenueFcfa, 0),
      huntersRevenueFcfa: yearRows.reduce((s, r) => s + r.huntersRevenueFcfa, 0),
      habitatCount: yearRows.reduce((s, r) => s + r.habitatCount, 0),
      habitatFcfa: yearRows.reduce((s, r) => s + r.habitatFcfa, 0),
      socioCount: yearRows.reduce((s, r) => s + r.socioCount, 0),
      socioFcfa: yearRows.reduce((s, r) => s + r.socioFcfa, 0),
      investmentsTotalFcfa: yearRows.reduce((s, r) => s + r.investmentsTotalFcfa, 0),
      totalContributionFcfa: yearRows.reduce((s, r) => s + r.totalContributionFcfa, 0),
      prelevementsPieces: yearRows.reduce((s, r) => s + r.prelevementsPieces, 0),
    });
  }

  // Lignes retournées : une année spécifique OU consolidé sur toutes les campagnes
  let finalRows: AmodiataireZoneCampaignRow[] = [];
  const validYear =
    requestedYear && Number.isInteger(requestedYear) && requestedYear >= 1990 && requestedYear <= 2100
      ? requestedYear
      : null;

  if (validYear !== null) {
    finalRows = rowsByYear.get(validYear) || [];
  } else {
    const consolidated = new Map<string, AmodiataireZoneCampaignRow>();
    for (const y of allYears) {
      for (const r of rowsByYear.get(y) || []) {
        const k = `${r.zoneId}|${r.amodiataireId}`;
        const prev = consolidated.get(k);
        if (!prev) {
          consolidated.set(k, {
            ...r,
            year: null,
            campaignLabel: 'Toutes campagnes',
          });
        } else {
          prev.huntersTouristes += r.huntersTouristes;
          prev.huntersResidents += r.huntersResidents;
          prev.huntersTotal += r.huntersTotal;
          prev.licenceFcfa += r.licenceFcfa;
          prev.taxeAmodiationFcfa += r.taxeAmodiationFcfa;
          prev.directRevenueFcfa += r.directRevenueFcfa;
          prev.huntersPermitsCount += r.huntersPermitsCount;
          prev.huntersPermitsFcfa += r.huntersPermitsFcfa;
          prev.huntersTaxesCount += r.huntersTaxesCount;
          prev.huntersTaxesFcfa += r.huntersTaxesFcfa;
          prev.huntersRevenueFcfa += r.huntersRevenueFcfa;
          prev.habitatCount += r.habitatCount;
          prev.habitatFcfa += r.habitatFcfa;
          prev.socioCount += r.socioCount;
          prev.socioFcfa += r.socioFcfa;
          prev.investmentsTotalFcfa += r.investmentsTotalFcfa;
          prev.totalContributionFcfa += r.totalContributionFcfa;
          prev.prelevementsPieces += r.prelevementsPieces;
          prev.guidesCount = Math.max(prev.guidesCount, r.guidesCount);
        }
      }
    }
    finalRows = Array.from(consolidated.values()).sort(
      (a, b) =>
        b.totalContributionFcfa - a.totalContributionFcfa ||
        b.huntersTotal - a.huntersTotal ||
        a.zoneName.localeCompare(b.zoneName, 'fr')
    );
    finalRows.forEach((r, idx) => {
      r.rank = idx + 1;
    });
  }

  const amoTotalsSet = new Set(finalRows.map((r) => r.amodiataireId));
  const totals = {
    zonesCount: finalRows.length,
    amodiatairesCount: amoTotalsSet.size,
    huntersTouristes: finalRows.reduce((s, r) => s + r.huntersTouristes, 0),
    huntersResidents: finalRows.reduce((s, r) => s + r.huntersResidents, 0),
    huntersTotal: finalRows.reduce((s, r) => s + r.huntersTotal, 0),
    licenceFcfa: finalRows.reduce((s, r) => s + r.licenceFcfa, 0),
    taxeAmodiationFcfa: finalRows.reduce((s, r) => s + r.taxeAmodiationFcfa, 0),
    directRevenueFcfa: finalRows.reduce((s, r) => s + r.directRevenueFcfa, 0),
    huntersPermitsCount: finalRows.reduce((s, r) => s + r.huntersPermitsCount, 0),
    huntersPermitsFcfa: finalRows.reduce((s, r) => s + r.huntersPermitsFcfa, 0),
    huntersTaxesCount: finalRows.reduce((s, r) => s + r.huntersTaxesCount, 0),
    huntersTaxesFcfa: finalRows.reduce((s, r) => s + r.huntersTaxesFcfa, 0),
    huntersRevenueFcfa: finalRows.reduce((s, r) => s + r.huntersRevenueFcfa, 0),
    habitatCount: finalRows.reduce((s, r) => s + r.habitatCount, 0),
    habitatFcfa: finalRows.reduce((s, r) => s + r.habitatFcfa, 0),
    socioCount: finalRows.reduce((s, r) => s + r.socioCount, 0),
    socioFcfa: finalRows.reduce((s, r) => s + r.socioFcfa, 0),
    investmentsTotalFcfa: finalRows.reduce((s, r) => s + r.investmentsTotalFcfa, 0),
    totalContributionFcfa: finalRows.reduce((s, r) => s + r.totalContributionFcfa, 0),
    prelevementsPieces: finalRows.reduce((s, r) => s + r.prelevementsPieces, 0),
  };

  return {
    selectedYear: validYear,
    campaigns,
    rows: finalRows,
    totals,
  };
}

/**
 * Fige dans `chasse_archives_amodiataires` la photographie des zones amodiées pour une campagne.
 */
export async function snapshotAmodiataireCampaignArchive(
  year: number,
  campaignLabel: string
): Promise<number> {
  await ensureAmodiataireArchivesTable();
  // Supprimer un éventuel ancien snapshot pour cette année avant recalcul propre en live
  await db.execute(sql`DELETE FROM chasse_archives_amodiataires WHERE year = ${year}` as any);

  const livePayload = await computeAmodiataireCampaignAnalytics({
    scope: {
      isAdmin: true,
      level: 'national',
      region: null,
      departement: null,
      arrondissement: null,
      commune: null,
    },
    year,
  });

  for (const r of livePayload.rows) {
    await db.execute(sql`
      INSERT INTO chasse_archives_amodiataires (
        year, campaign_label, zone_id, zone_name, zone_type,
        amodiataire_id, amodiataire_name, company_name,
        region, departement, commune, area_ha, guides_count,
        hunters_touristes, hunters_residents, hunters_total,
        licence_fcfa, taxe_amodiation_fcfa, direct_revenue_fcfa,
        hunters_permits_count, hunters_permits_fcfa,
        hunters_taxes_count, hunters_taxes_fcfa, hunters_revenue_fcfa,
        habitat_count, habitat_fcfa, socio_count, socio_fcfa, investments_total_fcfa,
        total_contribution_fcfa, prelevements_pieces, updated_at
      ) VALUES (
        ${year}, ${campaignLabel}, ${r.zoneId}, ${r.zoneName}, ${r.zoneType},
        ${r.amodiataireId}, ${r.amodiataireName}, ${r.companyName},
        ${r.region}, ${r.departement}, ${r.commune}, ${r.areaHa}, ${r.guidesCount},
        ${r.huntersTouristes}, ${r.huntersResidents}, ${r.huntersTotal},
        ${r.licenceFcfa}, ${r.taxeAmodiationFcfa}, ${r.directRevenueFcfa},
        ${r.huntersPermitsCount}, ${r.huntersPermitsFcfa},
        ${r.huntersTaxesCount}, ${r.huntersTaxesFcfa}, ${r.huntersRevenueFcfa},
        ${r.habitatCount}, ${r.habitatFcfa}, ${r.socioCount}, ${r.socioFcfa}, ${r.investmentsTotalFcfa},
        ${r.totalContributionFcfa}, ${r.prelevementsPieces}, NOW()
      )
      ON CONFLICT (year, zone_id, amodiataire_id) DO UPDATE SET
        campaign_label = EXCLUDED.campaign_label,
        zone_name = EXCLUDED.zone_name,
        amodiataire_name = EXCLUDED.amodiataire_name,
        company_name = EXCLUDED.company_name,
        region = EXCLUDED.region,
        departement = EXCLUDED.departement,
        commune = EXCLUDED.commune,
        area_ha = EXCLUDED.area_ha,
        guides_count = EXCLUDED.guides_count,
        hunters_touristes = EXCLUDED.hunters_touristes,
        hunters_residents = EXCLUDED.hunters_residents,
        hunters_total = EXCLUDED.hunters_total,
        licence_fcfa = EXCLUDED.licence_fcfa,
        taxe_amodiation_fcfa = EXCLUDED.taxe_amodiation_fcfa,
        direct_revenue_fcfa = EXCLUDED.direct_revenue_fcfa,
        hunters_permits_count = EXCLUDED.hunters_permits_count,
        hunters_permits_fcfa = EXCLUDED.hunters_permits_fcfa,
        hunters_taxes_count = EXCLUDED.hunters_taxes_count,
        hunters_taxes_fcfa = EXCLUDED.hunters_taxes_fcfa,
        hunters_revenue_fcfa = EXCLUDED.hunters_revenue_fcfa,
        habitat_count = EXCLUDED.habitat_count,
        habitat_fcfa = EXCLUDED.habitat_fcfa,
        socio_count = EXCLUDED.socio_count,
        socio_fcfa = EXCLUDED.socio_fcfa,
        investments_total_fcfa = EXCLUDED.investments_total_fcfa,
        total_contribution_fcfa = EXCLUDED.total_contribution_fcfa,
        prelevements_pieces = EXCLUDED.prelevements_pieces,
        updated_at = NOW()
    ` as any);
  }

  return livePayload.rows.length;
}

export async function deleteAmodiataireCampaignSnapshot(year: number): Promise<void> {
  await ensureAmodiataireArchivesTable();
  await db.execute(sql`DELETE FROM chasse_archives_amodiataires WHERE year = ${year}` as any);
}
