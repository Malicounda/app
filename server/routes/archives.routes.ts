import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import multer from 'multer';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db.js';
import { comparePassword } from '../lib/passwordHash.js';
import { storage } from '../storage.js';
import { isAuthenticated, isAdmin } from './middlewares/auth.middleware.js';
import {
  parseArchiveSpreadsheet,
  parsePressureSpreadsheet,
  type ParsedArchiveRow,
  type ParsedPressureRow,
} from '../lib/spreadsheetParser.js';
import {
  OFFICIAL_DEFCCS_PRESSURE_ARCHIVES,
  type PressureArchiveRowInput,
} from '../lib/officialPressureArchives.js';
import {
  computeAmodiataireCampaignAnalytics,
  deleteAmodiataireCampaignSnapshot,
  snapshotAmodiataireCampaignArchive,
} from '../lib/amodiataireCampaignAnalytics.js';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 Mo max
  fileFilter: (_req, file, cb) => {
    const name = String(file?.originalname || '');
    if (!/\.(xlsx|csv|txt)$/i.test(name)) {
      return cb(new Error('Format non supporté. Veuillez téléverser un fichier Excel (.xlsx) ou CSV (.csv).'));
    }
    cb(null, true);
  },
});

export type RevenueLineGroup = 'permis' | 'amodiation' | 'taxes_abattage' | 'contentieux' | 'autre';

export interface ArchiveRevenueLine {
  id: string;
  group: RevenueLineGroup;
  label: string;
  amount: number;
}

export interface ChasseArchiveRecord {
  year: number;
  campaignLabel: string;
  huntersTouristes: number | null;
  huntersResidentsCoutumiers: number | null;
  huntersTotal: number | null;
  permitsTouristes: number | null;
  permitsResidents: number | null;
  permitsCoutumiers: number | null;
  permitsTotal: number | null;
  prelevCanards: number | null;
  prelevColumbides: number | null;
  prelevFrancolins: number | null;
  prelevGangas: number | null;
  prelevPhacocheres: number | null;
  prelevPintades: number | null;
  prelevTotal: number | null;
  falemeQuota: number | null;
  falemeExecute: number | null;
  falemeTauxPct: number | null;
  recettesPermisFcfa?: number | null;
  recettesPermisPetiteChasseFcfa?: number | null;
  recettesPermisGibierEauFcfa?: number | null;
  recettesPermisGrandeChasseFcfa?: number | null;
  recettesTaxesAbattageFcfa?: number | null;
  recettesAmodiationFcfa?: number | null;
  recettesLicenceAmodiationFcfa?: number | null;
  recettesTaxeAmodiationFcfa?: number | null;
  recettesAutresRedevancesFcfa?: number | null;
  recettesContentieuxFcfa?: number | null;
  recettesLignes?: ArchiveRevenueLine[];
  recettesFcfa: number | null;
  source: string;
  notes: string | null;
  updatedAt?: string | null;
  isLiveCampaign?: boolean;
  canUnfreezeLive?: boolean;
  campaignStartDate?: string | null;
  campaignEndDate?: string | null;
}

export interface ActiveCampaignMeta {
  id: number;
  year: number;
  campaignLabel: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  notes: string | null;
}

/**
 * Jeu de données officielles DEFCCS (Rapports bilans 2023-2024 et 2025-2026)
 * Tableaux 12/9 (Chasseurs), 13/10 (Permis), 14/11 (Prélèvements), 15/13 (Falémé), 16/14 (Recettes)
 */
export const OFFICIAL_DEFCCS_ARCHIVES: ChasseArchiveRecord[] = [
  {
    year: 2014,
    campaignLabel: '2013-2014',
    huntersTouristes: null,
    huntersResidentsCoutumiers: null,
    huntersTotal: null,
    permitsTouristes: null,
    permitsResidents: null,
    permitsCoutumiers: null,
    permitsTotal: null,
    prelevCanards: 361,
    prelevColumbides: 74469,
    prelevFrancolins: 26010,
    prelevGangas: 3858,
    prelevPhacocheres: 389,
    prelevPintades: 2334,
    prelevTotal: 107421,
    falemeQuota: null,
    falemeExecute: null,
    falemeTauxPct: null,
    recettesFcfa: null,
    source: 'DEFCCS (Rapport bilan 2023-2024)',
    notes: null,
  },
  {
    year: 2015,
    campaignLabel: '2014-2015',
    huntersTouristes: 1349,
    huntersResidentsCoutumiers: 341,
    huntersTotal: 1690,
    permitsTouristes: 1368,
    permitsResidents: 343,
    permitsCoutumiers: 25,
    permitsTotal: 1736,
    prelevCanards: 171,
    prelevColumbides: 54766,
    prelevFrancolins: 16470,
    prelevGangas: 3470,
    prelevPhacocheres: 337,
    prelevPintades: 2601,
    prelevTotal: 77815,
    falemeQuota: 20,
    falemeExecute: 8,
    falemeTauxPct: 40,
    recettesFcfa: 189_000_000,
    source: 'DEFCCS (Rapport bilan 2023-2024)',
    notes: null,
  },
  {
    year: 2016,
    campaignLabel: '2015-2016',
    huntersTouristes: 1731,
    huntersResidentsCoutumiers: 205,
    huntersTotal: 1936,
    permitsTouristes: 1412,
    permitsResidents: 331,
    permitsCoutumiers: 25,
    permitsTotal: 1768,
    prelevCanards: 4098,
    prelevColumbides: 41359,
    prelevFrancolins: 16776,
    prelevGangas: 4495,
    prelevPhacocheres: 394,
    prelevPintades: 1406,
    prelevTotal: 68528,
    falemeQuota: 20,
    falemeExecute: 12,
    falemeTauxPct: 60,
    recettesFcfa: 190_000_000,
    source: 'DEFCCS (Rapport bilan 2025-2026)',
    notes: null,
  },
  {
    year: 2017,
    campaignLabel: '2016-2017',
    huntersTouristes: 2312,
    huntersResidentsCoutumiers: 333,
    huntersTotal: 2645,
    permitsTouristes: 2312,
    permitsResidents: 348,
    permitsCoutumiers: 42,
    permitsTotal: 2702,
    prelevCanards: 5859,
    prelevColumbides: 58896,
    prelevFrancolins: 15266,
    prelevGangas: 3982,
    prelevPhacocheres: 412,
    prelevPintades: 1402,
    prelevTotal: 85817,
    falemeQuota: 20,
    falemeExecute: 8,
    falemeTauxPct: 40,
    recettesFcfa: 196_000_000,
    source: 'DEFCCS (Rapport bilan 2025-2026)',
    notes: null,
  },
  {
    year: 2018,
    campaignLabel: '2017-2018',
    huntersTouristes: 2302,
    huntersResidentsCoutumiers: 352,
    huntersTotal: 2654,
    permitsTouristes: 2320,
    permitsResidents: 352,
    permitsCoutumiers: 58,
    permitsTotal: 2744,
    prelevCanards: 4644,
    prelevColumbides: 91348,
    prelevFrancolins: 19276,
    prelevGangas: 5038,
    prelevPhacocheres: 314,
    prelevPintades: 2455,
    prelevTotal: 123075,
    falemeQuota: 20,
    falemeExecute: 7,
    falemeTauxPct: 35,
    recettesFcfa: 205_000_000,
    source: 'DEFCCS (Rapport bilan 2025-2026)',
    notes: null,
  },
  {
    year: 2019,
    campaignLabel: '2018-2019',
    huntersTouristes: 2195,
    huntersResidentsCoutumiers: 241,
    huntersTotal: 2436,
    permitsTouristes: 2394,
    permitsResidents: 264,
    permitsCoutumiers: 58,
    permitsTotal: 2716,
    prelevCanards: 4256,
    prelevColumbides: 88331,
    prelevFrancolins: 36083,
    prelevGangas: 5218,
    prelevPhacocheres: 333,
    prelevPintades: 2033,
    prelevTotal: 136254,
    falemeQuota: 20,
    falemeExecute: 11,
    falemeTauxPct: 55,
    recettesFcfa: 221_000_000,
    source: 'DEFCCS (Rapport bilan 2025-2026)',
    notes: null,
  },
  {
    year: 2020,
    campaignLabel: '2019-2020',
    huntersTouristes: 1766,
    huntersResidentsCoutumiers: 137,
    huntersTotal: 1903,
    permitsTouristes: 1906,
    permitsResidents: 319,
    permitsCoutumiers: 47,
    permitsTotal: 2272,
    prelevCanards: 1794,
    prelevColumbides: 6664,
    prelevFrancolins: 14847,
    prelevGangas: 3463,
    prelevPhacocheres: 181,
    prelevPintades: 1497,
    prelevTotal: 28446,
    falemeQuota: 20,
    falemeExecute: 3,
    falemeTauxPct: 15,
    recettesFcfa: 164_000_000,
    source: 'DEFCCS (Rapport bilan 2025-2026)',
    notes: null,
  },
  {
    year: 2021,
    campaignLabel: '2020-2021',
    huntersTouristes: 151,
    huntersResidentsCoutumiers: 81,
    huntersTotal: 232,
    permitsTouristes: 164,
    permitsResidents: 208,
    permitsCoutumiers: 29,
    permitsTotal: 401,
    prelevCanards: 742,
    prelevColumbides: 22813,
    prelevFrancolins: 2408,
    prelevGangas: 420,
    prelevPhacocheres: 41,
    prelevPintades: 610,
    prelevTotal: 27034,
    falemeQuota: 20,
    falemeExecute: 5,
    falemeTauxPct: 25,
    recettesFcfa: 42_443_947,
    source: 'DEFCCS (Tableau 8 exact)',
    notes: 'Impact pandémie Covid-19',
  },
  {
    year: 2022,
    campaignLabel: '2021-2022',
    huntersTouristes: 2598,
    huntersResidentsCoutumiers: 154,
    huntersTotal: 2752,
    permitsTouristes: 2721,
    permitsResidents: 257,
    permitsCoutumiers: 34,
    permitsTotal: 3012,
    prelevCanards: 3687,
    prelevColumbides: 68122,
    prelevFrancolins: 18882,
    prelevGangas: 3823,
    prelevPhacocheres: 300,
    prelevPintades: 3648,
    prelevTotal: 98462,
    falemeQuota: 20,
    falemeExecute: 8,
    falemeTauxPct: 40,
    recettesFcfa: 191_202_235,
    source: 'DEFCCS (Tableau 8 exact)',
    notes: null,
  },
  {
    year: 2023,
    campaignLabel: '2022-2023',
    huntersTouristes: 1853,
    huntersResidentsCoutumiers: 174,
    huntersTotal: 2084,
    permitsTouristes: 2405,
    permitsResidents: 226,
    permitsCoutumiers: 57,
    permitsTotal: 2688,
    prelevCanards: 4294,
    prelevColumbides: 73701,
    prelevFrancolins: 14989,
    prelevGangas: 2909,
    prelevPhacocheres: 248,
    prelevPintades: 3712,
    prelevTotal: 99853,
    falemeQuota: 20,
    falemeExecute: 6,
    falemeTauxPct: 30,
    recettesFcfa: 185_800_507,
    source: 'DEFCCS (Tableau 8 exact)',
    notes: null,
  },
  {
    year: 2024,
    campaignLabel: '2023-2024',
    huntersTouristes: 1838,
    huntersResidentsCoutumiers: 382,
    huntersTotal: 2220,
    permitsTouristes: 2269,
    permitsResidents: 295,
    permitsCoutumiers: 67,
    permitsTotal: 2631,
    prelevCanards: 4168,
    prelevColumbides: 60777,
    prelevFrancolins: 16157,
    prelevGangas: 3226,
    prelevPhacocheres: 310,
    prelevPintades: 2119,
    prelevTotal: 86757,
    falemeQuota: 21,
    falemeExecute: 6,
    falemeTauxPct: 28,
    recettesPermisFcfa: 47_991_000,
    recettesPermisPetiteChasseFcfa: 36_746_000,
    recettesPermisGibierEauFcfa: 6_325_000,
    recettesPermisGrandeChasseFcfa: 4_920_000,
    recettesTaxesAbattageFcfa: 9_285_000,
    recettesAmodiationFcfa: 116_001_507,
    recettesLicenceAmodiationFcfa: 21_900_000,
    recettesTaxeAmodiationFcfa: 91_041_507,
    recettesAutresRedevancesFcfa: 3_060_000,
    recettesContentieuxFcfa: 4_190_000,
    recettesLignes: [
      { id: 'defccs_2024_pisteur', group: 'amodiation', label: 'Attestation pisteur', amount: 1_960_000 },
      { id: 'defccs_2024_oisellerie', group: 'amodiation', label: "Permis spécial d'oisellerie", amount: 560_000 },
      { id: 'defccs_2024_collecteur', group: 'amodiation', label: 'Attestation collecteur', amount: 270_000 },
      { id: 'defccs_2024_reptile', group: 'amodiation', label: 'Peaux de reptile', amount: 160_000 },
      { id: 'defccs_2024_ramasseur', group: 'amodiation', label: 'Attestation ramasseur', amount: 110_000 },
      { id: 'defccs_2024_phaco_1', group: 'taxes_abattage', label: 'Taxe phacochère (1er)', amount: 8_505_000 },
      { id: 'defccs_2024_phaco_2', group: 'taxes_abattage', label: 'Taxe phacochère (2ème)', amount: 220_000 },
      { id: 'defccs_2024_hippo', group: 'taxes_abattage', label: 'Taxe grande chasse (Hippotrague)', amount: 400_000 },
      { id: 'defccs_2024_guib', group: 'taxes_abattage', label: 'Taxe grande chasse (Guib harnaché)', amount: 120_000 },
      { id: 'defccs_2024_cepha', group: 'taxes_abattage', label: 'Taxe grande chasse (Céphalophe)', amount: 40_000 },
    ],
    recettesFcfa: 177_467_507,
    source: 'DEFCCS (Tableau 8 exact - Rapport 2023-2024)',
    notes: null,
  },
  {
    year: 2025,
    campaignLabel: '2024-2025',
    huntersTouristes: 2098,
    huntersResidentsCoutumiers: 305,
    huntersTotal: 2403,
    permitsTouristes: 2165,
    permitsResidents: 263,
    permitsCoutumiers: 45,
    permitsTotal: 2473,
    prelevCanards: 2043,
    prelevColumbides: 47646,
    prelevFrancolins: 10768,
    prelevGangas: 2576,
    prelevPhacocheres: 182,
    prelevPintades: 2048,
    prelevTotal: 65263,
    falemeQuota: 18,
    falemeExecute: 4,
    falemeTauxPct: 22,
    recettesFcfa: 245_000_000,
    source: 'DEFCCS (Rapport bilan 2025-2026)',
    notes: null,
  },
  {
    year: 2026,
    campaignLabel: '2025-2026',
    huntersTouristes: 2107,
    huntersResidentsCoutumiers: 262,
    huntersTotal: 2369,
    permitsTouristes: 2535,
    permitsResidents: 245,
    permitsCoutumiers: 88,
    permitsTotal: 2868,
    prelevCanards: 2928,
    prelevColumbides: 53530,
    prelevFrancolins: 13076,
    prelevGangas: 3495,
    prelevPhacocheres: 160,
    prelevPintades: 4962,
    prelevTotal: 78151,
    falemeQuota: 14,
    falemeExecute: 2,
    falemeTauxPct: 14,
    recettesPermisFcfa: 45_285_000,
    recettesPermisPetiteChasseFcfa: 37_480_000,
    recettesPermisGibierEauFcfa: 4_075_000,
    recettesPermisGrandeChasseFcfa: 3_730_000,
    recettesTaxesAbattageFcfa: 7_695_000,
    recettesAmodiationFcfa: 127_491_850,
    recettesLicenceAmodiationFcfa: 23_100_000,
    recettesTaxeAmodiationFcfa: 92_765_405,
    recettesAutresRedevancesFcfa: 11_626_445,
    recettesContentieuxFcfa: 4_340_000,
    recettesLignes: [
      { id: 'defccs_2026_reserve_privee', group: 'amodiation', label: 'Taxe réserve privée', amount: 9_246_445 },
      { id: 'defccs_2026_pisteur', group: 'amodiation', label: 'Attestation pisteur', amount: 1_760_000 },
      { id: 'defccs_2026_collecteur', group: 'amodiation', label: 'Attestation collecteur', amount: 300_000 },
      { id: 'defccs_2026_oisellerie', group: 'amodiation', label: "Permis spécial d'oisellerie", amount: 285_000 },
      { id: 'defccs_2026_ramasseur', group: 'amodiation', label: 'Taxe ramasseur', amount: 35_000 },
      { id: 'defccs_2026_phaco', group: 'taxes_abattage', label: 'Taxe phacochère', amount: 7_595_000 },
      { id: 'defccs_2026_grande_chasse', group: 'taxes_abattage', label: 'Taxe grande chasse', amount: 100_000 },
    ],
    recettesFcfa: 184_811_850,
    source: 'DEFCCS (Section VII et Tableau 11 - Rapport 2025-2026)',
    notes: null,
  },
];

let ensurePromise: Promise<void> | null = null;

export function ensureChasseArchivesTable(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = db
      .execute(sql`
        CREATE TABLE IF NOT EXISTS chasse_archives_historiques (
          year INTEGER PRIMARY KEY,
          campaign_label TEXT NOT NULL,
          hunters_touristes INTEGER,
          hunters_residents_coutumiers INTEGER,
          hunters_total INTEGER,
          permits_touristes INTEGER,
          permits_residents INTEGER,
          permits_coutumiers INTEGER,
          permits_total INTEGER,
          prelev_canards INTEGER,
          prelev_columbides INTEGER,
          prelev_francolins INTEGER,
          prelev_gangas INTEGER,
          prelev_phacocheres INTEGER,
          prelev_pintades INTEGER,
          prelev_total INTEGER,
          faleme_quota INTEGER,
          faleme_execute INTEGER,
          faleme_taux_pct NUMERIC(6, 2),
          recettes_permis_fcfa BIGINT,
          recettes_permis_petite_chasse_fcfa BIGINT,
          recettes_permis_gibier_eau_fcfa BIGINT,
          recettes_permis_grande_chasse_fcfa BIGINT,
          recettes_taxes_abattage_fcfa BIGINT,
          recettes_amodiation_fcfa BIGINT,
          recettes_licence_amodiation_fcfa BIGINT,
          recettes_taxe_amodiation_fcfa BIGINT,
          recettes_autres_redevances_fcfa BIGINT,
          recettes_contentieux_fcfa BIGINT,
          recettes_lignes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          recettes_fcfa BIGINT,
          source TEXT DEFAULT 'DEFCCS',
          notes TEXT,
          updated_by INTEGER,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      ` as any)
      .then(() =>
        db.execute(sql`
          ALTER TABLE chasse_archives_historiques
            ADD COLUMN IF NOT EXISTS recettes_permis_fcfa BIGINT,
            ADD COLUMN IF NOT EXISTS recettes_permis_petite_chasse_fcfa BIGINT,
            ADD COLUMN IF NOT EXISTS recettes_permis_gibier_eau_fcfa BIGINT,
            ADD COLUMN IF NOT EXISTS recettes_permis_grande_chasse_fcfa BIGINT,
            ADD COLUMN IF NOT EXISTS recettes_taxes_abattage_fcfa BIGINT,
            ADD COLUMN IF NOT EXISTS recettes_amodiation_fcfa BIGINT,
            ADD COLUMN IF NOT EXISTS recettes_licence_amodiation_fcfa BIGINT,
            ADD COLUMN IF NOT EXISTS recettes_taxe_amodiation_fcfa BIGINT,
            ADD COLUMN IF NOT EXISTS recettes_autres_redevances_fcfa BIGINT,
            ADD COLUMN IF NOT EXISTS recettes_contentieux_fcfa BIGINT,
            ADD COLUMN IF NOT EXISTS recettes_lignes_json JSONB NOT NULL DEFAULT '[]'::jsonb
        ` as any)
      )
      .then(async () => {
        // Hydratation douce et alignement comptable exact (0 FCFA d'écart) sur les archives DEFCCS 2021-2026
        const roundedToExactMap: Array<{ year: number; oldRounded: number; exact: number }> = [
          { year: 2021, oldRounded: 42_000_000, exact: 42_443_947 },
          { year: 2022, oldRounded: 191_000_000, exact: 191_202_235 },
          { year: 2023, oldRounded: 186_000_000, exact: 185_800_507 },
          { year: 2024, oldRounded: 179_000_000, exact: 177_467_507 },
          { year: 2026, oldRounded: 184_000_000, exact: 184_811_850 },
        ];
        for (const item of roundedToExactMap) {
          await db.execute(sql`
            UPDATE chasse_archives_historiques
            SET recettes_fcfa = ${item.exact}
            WHERE year = ${item.year}
              AND COALESCE(source, '') ILIKE '%DEFCCS%'
              AND recettes_fcfa = ${item.oldRounded}
          ` as any).catch(() => {});
        }
        for (const y of [2024, 2026]) {
          const official = OFFICIAL_DEFCCS_ARCHIVES.find((o) => o.year === y);
          if (!official) continue;
          const linesJson = JSON.stringify(official.recettesLignes || []);
          await db.execute(sql`
            UPDATE chasse_archives_historiques
            SET
              recettes_permis_fcfa = COALESCE(recettes_permis_fcfa, ${official.recettesPermisFcfa ?? null}),
              recettes_permis_petite_chasse_fcfa = COALESCE(recettes_permis_petite_chasse_fcfa, ${official.recettesPermisPetiteChasseFcfa ?? null}),
              recettes_permis_gibier_eau_fcfa = COALESCE(recettes_permis_gibier_eau_fcfa, ${official.recettesPermisGibierEauFcfa ?? null}),
              recettes_permis_grande_chasse_fcfa = COALESCE(recettes_permis_grande_chasse_fcfa, ${official.recettesPermisGrandeChasseFcfa ?? null}),
              recettes_taxes_abattage_fcfa = ${official.recettesTaxesAbattageFcfa ?? null},
              recettes_amodiation_fcfa = ${official.recettesAmodiationFcfa ?? null},
              recettes_licence_amodiation_fcfa = COALESCE(recettes_licence_amodiation_fcfa, ${official.recettesLicenceAmodiationFcfa ?? null}),
              recettes_taxe_amodiation_fcfa = COALESCE(recettes_taxe_amodiation_fcfa, ${official.recettesTaxeAmodiationFcfa ?? null}),
              recettes_autres_redevances_fcfa = COALESCE(recettes_autres_redevances_fcfa, ${official.recettesAutresRedevancesFcfa ?? null}),
              recettes_contentieux_fcfa = COALESCE(recettes_contentieux_fcfa, ${official.recettesContentieuxFcfa ?? null}),
              recettes_lignes_json = CASE
                WHEN jsonb_array_length(COALESCE(recettes_lignes_json, '[]'::jsonb)) = 0
                THEN ${linesJson}::jsonb
                ELSE recettes_lignes_json
              END
            WHERE year = ${y}
              AND COALESCE(source, '') ILIKE '%DEFCCS%'
              AND (
                recettes_permis_fcfa IS NULL
                OR recettes_permis_petite_chasse_fcfa IS NULL
                OR recettes_licence_amodiation_fcfa IS NULL
                OR jsonb_array_length(COALESCE(recettes_lignes_json, '[]'::jsonb)) = 0
              )
          ` as any).catch(() => {});
        }
      })
      .then(() => undefined)
      .catch((err) => {
        ensurePromise = null;
        throw err;
      });
  }
  return ensurePromise;
}

const extractRows = (r: any): any[] => (Array.isArray(r) ? r : r?.rows || []);

function toNullableInt(v: any): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function toNullableNum(v: any): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function normalizeRevenueLines(raw: any): ArchiveRevenueLine[] {
  let list: any[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  }
  const allowedGroups: RevenueLineGroup[] = ['permis', 'amodiation', 'taxes_abattage', 'contentieux', 'autre'];
  const out: ArchiveRevenueLine[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    const label = String(item.label || '').trim();
    if (!label) continue;
    const amtNum = Number(item.amount);
    if (!Number.isFinite(amtNum) || amtNum < 0) continue;
    const grpRaw = String(item.group || 'autre').trim() as RevenueLineGroup;
    const group: RevenueLineGroup = allowedGroups.includes(grpRaw) ? grpRaw : 'autre';
    const rawId = String(item.id || '').trim();
    let id =
      rawId ||
      `${group}_${label
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 36)}_${i}`;
    while (seen.has(id)) id = `${id}_${i}`;
    seen.add(id);
    out.push({ id, group, label, amount: Math.round(amtNum) });
  }
  return out;
}

function mapDbRow(r: any): ChasseArchiveRecord {
  return {
    year: Number(r.year),
    campaignLabel: String(r.campaign_label || `${Number(r.year) - 1}-${Number(r.year)}`),
    huntersTouristes: toNullableInt(r.hunters_touristes),
    huntersResidentsCoutumiers: toNullableInt(r.hunters_residents_coutumiers),
    huntersTotal: toNullableInt(r.hunters_total),
    permitsTouristes: toNullableInt(r.permits_touristes),
    permitsResidents: toNullableInt(r.permits_residents),
    permitsCoutumiers: toNullableInt(r.permits_coutumiers),
    permitsTotal: toNullableInt(r.permits_total),
    prelevCanards: toNullableInt(r.prelev_canards),
    prelevColumbides: toNullableInt(r.prelev_columbides),
    prelevFrancolins: toNullableInt(r.prelev_francolins),
    prelevGangas: toNullableInt(r.prelev_gangas),
    prelevPhacocheres: toNullableInt(r.prelev_phacocheres),
    prelevPintades: toNullableInt(r.prelev_pintades),
    prelevTotal: toNullableInt(r.prelev_total),
    falemeQuota: toNullableInt(r.faleme_quota),
    falemeExecute: toNullableInt(r.faleme_execute),
    falemeTauxPct: toNullableNum(r.faleme_taux_pct),
    recettesPermisFcfa: toNullableInt(r.recettes_permis_fcfa),
    recettesPermisPetiteChasseFcfa: toNullableInt(r.recettes_permis_petite_chasse_fcfa),
    recettesPermisGibierEauFcfa: toNullableInt(r.recettes_permis_gibier_eau_fcfa),
    recettesPermisGrandeChasseFcfa: toNullableInt(r.recettes_permis_grande_chasse_fcfa),
    recettesTaxesAbattageFcfa: toNullableInt(r.recettes_taxes_abattage_fcfa),
    recettesAmodiationFcfa: toNullableInt(r.recettes_amodiation_fcfa),
    recettesLicenceAmodiationFcfa: toNullableInt(r.recettes_licence_amodiation_fcfa),
    recettesTaxeAmodiationFcfa: toNullableInt(r.recettes_taxe_amodiation_fcfa),
    recettesAutresRedevancesFcfa: toNullableInt(r.recettes_autres_redevances_fcfa),
    recettesContentieuxFcfa: toNullableInt(r.recettes_contentieux_fcfa),
    recettesLignes: normalizeRevenueLines(r.recettes_lignes_json),
    recettesFcfa: toNullableInt(r.recettes_fcfa),
    source: String(r.source || 'DEFCCS'),
    notes: r.notes ? String(r.notes) : null,
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
  };
}

function normalizeInputRow(raw: Partial<ParsedArchiveRow & ChasseArchiveRecord>): ChasseArchiveRecord | null {
  const year = Number(raw.year);
  if (!Number.isInteger(year) || year < 1990 || year > 2100) return null;

  const campaignLabel =
    typeof raw.campaignLabel === 'string' && raw.campaignLabel.trim()
      ? raw.campaignLabel.trim()
      : `${year - 1}-${year}`;

  const huntersTouristes = toNullableInt(raw.huntersTouristes);
  const huntersResidentsCoutumiers = toNullableInt(raw.huntersResidentsCoutumiers);
  let huntersTotal = toNullableInt(raw.huntersTotal);
  if (huntersTotal === null && (huntersTouristes !== null || huntersResidentsCoutumiers !== null)) {
    huntersTotal = (huntersTouristes ?? 0) + (huntersResidentsCoutumiers ?? 0);
  }

  const permitsTouristes = toNullableInt(raw.permitsTouristes);
  const permitsResidents = toNullableInt(raw.permitsResidents);
  const permitsCoutumiers = toNullableInt(raw.permitsCoutumiers);
  let permitsTotal = toNullableInt(raw.permitsTotal);
  if (
    permitsTotal === null &&
    (permitsTouristes !== null || permitsResidents !== null || permitsCoutumiers !== null)
  ) {
    permitsTotal = (permitsTouristes ?? 0) + (permitsResidents ?? 0) + (permitsCoutumiers ?? 0);
  }

  const prelevCanards = toNullableInt(raw.prelevCanards);
  const prelevColumbides = toNullableInt(raw.prelevColumbides);
  const prelevFrancolins = toNullableInt(raw.prelevFrancolins);
  const prelevGangas = toNullableInt(raw.prelevGangas);
  const prelevPhacocheres = toNullableInt(raw.prelevPhacocheres);
  const prelevPintades = toNullableInt(raw.prelevPintades);
  let prelevTotal = toNullableInt(raw.prelevTotal);
  const famVals = [
    prelevCanards,
    prelevColumbides,
    prelevFrancolins,
    prelevGangas,
    prelevPhacocheres,
    prelevPintades,
  ];
  if (prelevTotal === null && famVals.some((v) => v !== null)) {
    prelevTotal = famVals.reduce<number>((sum, v) => sum + (v ?? 0), 0);
  }

  const falemeQuota = toNullableInt(raw.falemeQuota);
  const falemeExecute = toNullableInt(raw.falemeExecute);
  let falemeTauxPct = toNullableNum(raw.falemeTauxPct);
  if (falemeTauxPct === null && falemeQuota !== null && falemeQuota > 0 && falemeExecute !== null) {
    falemeTauxPct = Math.round((falemeExecute / falemeQuota) * 10000) / 100;
  }

  const recettesLignes = normalizeRevenueLines((raw as any).recettesLignes);
  const sumLines = (grp: RevenueLineGroup) =>
    recettesLignes.filter((l) => l.group === grp).reduce((s, l) => s + l.amount, 0);
  const hasLines = (grp: RevenueLineGroup) => recettesLignes.some((l) => l.group === grp);

  const recettesPermisPetiteChasseFcfa = toNullableInt(raw.recettesPermisPetiteChasseFcfa);
  const recettesPermisGibierEauFcfa = toNullableInt(raw.recettesPermisGibierEauFcfa);
  const recettesPermisGrandeChasseFcfa = toNullableInt(raw.recettesPermisGrandeChasseFcfa);
  const permitSubVals = [
    recettesPermisPetiteChasseFcfa,
    recettesPermisGibierEauFcfa,
    recettesPermisGrandeChasseFcfa,
  ];
  let recettesPermisFcfa = toNullableInt(raw.recettesPermisFcfa);
  if (permitSubVals.some((v) => v !== null) || hasLines('permis')) {
    recettesPermisFcfa = permitSubVals.reduce<number>((sum, v) => sum + (v ?? 0), 0) + sumLines('permis');
  }

  let recettesTaxesAbattageFcfa = toNullableInt(raw.recettesTaxesAbattageFcfa);
  if (hasLines('taxes_abattage')) {
    recettesTaxesAbattageFcfa = sumLines('taxes_abattage');
  }

  const recettesLicenceAmodiationFcfa = toNullableInt(raw.recettesLicenceAmodiationFcfa);
  const recettesTaxeAmodiationFcfa = toNullableInt(raw.recettesTaxeAmodiationFcfa);
  let recettesAutresRedevancesFcfa = toNullableInt(raw.recettesAutresRedevancesFcfa);
  if (hasLines('amodiation')) {
    recettesAutresRedevancesFcfa = sumLines('amodiation');
  }
  const amodSubVals = [
    recettesLicenceAmodiationFcfa,
    recettesTaxeAmodiationFcfa,
    recettesAutresRedevancesFcfa,
  ];
  let recettesAmodiationFcfa = toNullableInt(raw.recettesAmodiationFcfa);
  if (amodSubVals.some((v) => v !== null)) {
    recettesAmodiationFcfa = amodSubVals.reduce<number>((sum, v) => sum + (v ?? 0), 0);
  }

  let recettesContentieuxFcfa = toNullableInt(raw.recettesContentieuxFcfa);
  if (hasLines('contentieux')) {
    recettesContentieuxFcfa = sumLines('contentieux');
  }

  const autresCustomSum = hasLines('autre') ? sumLines('autre') : null;
  const revStreams = [
    recettesPermisFcfa,
    recettesTaxesAbattageFcfa,
    recettesAmodiationFcfa,
    recettesContentieuxFcfa,
    autresCustomSum,
  ];
  let recettesFcfa = toNullableInt(raw.recettesFcfa);
  if (revStreams.some((v) => v !== null)) {
    recettesFcfa = revStreams.reduce<number>((sum, v) => sum + (v ?? 0), 0);
  }

  return {
    year,
    campaignLabel,
    huntersTouristes,
    huntersResidentsCoutumiers,
    huntersTotal,
    permitsTouristes,
    permitsResidents,
    permitsCoutumiers,
    permitsTotal,
    prelevCanards,
    prelevColumbides,
    prelevFrancolins,
    prelevGangas,
    prelevPhacocheres,
    prelevPintades,
    prelevTotal,
    falemeQuota,
    falemeExecute,
    falemeTauxPct,
    recettesPermisFcfa,
    recettesPermisPetiteChasseFcfa,
    recettesPermisGibierEauFcfa,
    recettesPermisGrandeChasseFcfa,
    recettesTaxesAbattageFcfa,
    recettesAmodiationFcfa,
    recettesLicenceAmodiationFcfa,
    recettesTaxeAmodiationFcfa,
    recettesAutresRedevancesFcfa,
    recettesContentieuxFcfa,
    recettesLignes,
    recettesFcfa,
    source: typeof raw.source === 'string' && raw.source.trim() ? raw.source.trim() : 'Import Admin',
    notes: typeof raw.notes === 'string' && raw.notes.trim() ? raw.notes.trim() : null,
  };
}

function computeSeriesStats(values: number[]) {
  if (values.length === 0) {
    return { count: 0, total: 0, mean: 0, stdDev: 0, cvPct: 0, min: 0, max: 0 };
  }
  const count = values.length;
  const total = values.reduce((a, b) => a + b, 0);
  const mean = total / count;
  const variance =
    count > 1
      ? values.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / (count - 1)
      : 0;
  const stdDev = Math.sqrt(variance);
  const cvPct = mean > 0 ? Math.round((stdDev / mean) * 1000) / 10 : 0;
  return {
    count,
    total: Math.round(total),
    mean: Math.round(mean),
    stdDev: Math.round(stdDev),
    cvPct,
    min: Math.min(...values),
    max: Math.max(...values),
  };
}

export async function listChasseArchives(): Promise<ChasseArchiveRecord[]> {
  await ensureChasseArchivesTable();
  const res = await db.execute(
    sql`SELECT * FROM chasse_archives_historiques ORDER BY year ASC` as any
  );
  return extractRows(res).map(mapDbRow);
}

interface ArchiveScopeInfo {
  isAdmin: boolean;
  readOnly: boolean;
  level: 'national' | 'region' | 'departement' | 'arrondissement' | 'commune' | 'amodiataire' | 'none';
  region: string | null;
  departement: string | null;
  arrondissement: string | null;
  commune: string | null;
  amodiataireId?: number | null;
  label: string;
}

function formatTerritorialDisplayName(raw: string): string {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return '';
  const accentedMap: Record<string, string> = {
    thies: 'Thiès',
    kedougou: 'Kédougou',
    sedhiou: 'Sédhiou',
    'saint-louis': 'Saint-Louis',
    'saint louis': 'Saint-Louis',
    dakar: 'Dakar',
    diourbel: 'Diourbel',
    fatick: 'Fatick',
    kaffrine: 'Kaffrine',
    kaolack: 'Kaolack',
    kolda: 'Kolda',
    louga: 'Louga',
    matam: 'Matam',
    tambacounda: 'Tambacounda',
    ziguinchor: 'Ziguinchor',
    saraya: 'Saraya',
    salemata: 'Salémata',
    'mbour': 'Mbour',
    tivaouane: 'Tivaouane',
    'nioro-du-rip': 'Nioro du Rip',
  };
  const key = cleaned
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
  if (accentedMap[key]) return accentedMap[key];
  return cleaned
    .split(/([\s'-]+)/)
    .map((part) => {
      if (!part || /^[\s'-]+$/.test(part)) return part;
      const lower = part.toLowerCase();
      if (['de', 'du', 'des', 'la', 'le', 'les', 'd'].includes(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join('');
}

function normTerritorialKey(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^(secteur|region|departement|arrondissement|commune)\s+(de\s+|du\s+|des\s+|d')?/i, '')
    .replace(/[^a-z0-9]+/g, '');
}

function matchesTerritorialValue(candidate: unknown, target: string | null): boolean {
  if (!target) return true;
  const tn = normTerritorialKey(target);
  if (!tn || tn === 'toutes' || tn === 'all' || tn === 'national') return true;
  const cn = normTerritorialKey(candidate);
  if (!cn) return false;
  return cn === tn || cn.includes(tn) || tn.includes(cn);
}

async function resolveUserArchiveScope(req: Request, allowAdminQueryOverride = false): Promise<ArchiveScopeInfo> {
  const reqUser = (req as any)?.user || {};
  const userId = Number(reqUser.id || reqUser.userId || 0);

  let dbRow: any = null;
  if (Number.isInteger(userId) && userId > 0) {
    const rows = extractRows(
      await db
        .execute(
          sql`SELECT id, role, type, region, departement, arrondissement, commune, service_location, is_super_admin FROM users WHERE id = ${userId} LIMIT 1` as any
        )
        .catch(() => [])
    );
    dbRow = rows[0] || null;
  }

  const role = String(dbRow?.role || reqUser.role || '').toLowerCase();
  const isSuper = Boolean(dbRow?.is_super_admin || reqUser.isSuperAdmin);
  const isAdminUser = role === 'admin' || isSuper;

  const cleanField = (v: unknown): string | null => {
    const s = String(v || '').trim();
    if (!s || ['toutes', 'all', 'national', 'null', 'undefined'].includes(s.toLowerCase())) return null;
    return s;
  };

  if (isAdminUser) {
    if (allowAdminQueryOverride) {
      const qRegion = cleanField(req.query.region);
      const qDept = cleanField(req.query.departement);
      const qArr = cleanField(req.query.arrondissement);
      const qCom = cleanField(req.query.commune);
      if (qCom) {
        const pretty = formatTerritorialDisplayName(qCom);
        return {
          isAdmin: true,
          readOnly: true,
          level: 'commune',
          region: qRegion,
          departement: qDept,
          arrondissement: qArr,
          commune: qCom,
          label: `Commune de ${pretty}`,
        };
      }
      if (qArr) {
        const pretty = formatTerritorialDisplayName(qArr);
        return {
          isAdmin: true,
          readOnly: true,
          level: 'arrondissement',
          region: qRegion,
          departement: qDept,
          arrondissement: qArr,
          commune: null,
          label: `Arrondissement de ${pretty}`,
        };
      }
      if (qDept) {
        const pretty = formatTerritorialDisplayName(qDept);
        return {
          isAdmin: true,
          readOnly: true,
          level: 'departement',
          region: qRegion,
          departement: qDept,
          arrondissement: null,
          commune: null,
          label: `Département de ${pretty}`,
        };
      }
      if (qRegion) {
        const pretty = formatTerritorialDisplayName(qRegion);
        return {
          isAdmin: true,
          readOnly: true,
          level: 'region',
          region: qRegion,
          departement: null,
          arrondissement: null,
          commune: null,
          label: `Région de ${pretty}`,
        };
      }
    }
    return {
      isAdmin: true,
      readOnly: false,
      level: 'national',
      region: null,
      departement: null,
      arrondissement: null,
      commune: null,
      label: 'National (DEFCCS)',
    };
  }

  const region = cleanField(dbRow?.region ?? reqUser.region);
  const departement = cleanField(dbRow?.departement ?? reqUser.departement);
  const arrondissement = cleanField(dbRow?.arrondissement ?? reqUser.arrondissement);
  const commune = cleanField(dbRow?.commune ?? reqUser.commune);

  if (role === 'amodiataire') {
    const amoRows = extractRows(
      await db
        .execute(
          sql`SELECT id, name, region, departement, commune FROM amodiataires WHERE user_id = ${userId} LIMIT 1` as any
        )
        .catch(() => [])
    );
    const amo = amoRows[0];
    if (amo?.id) {
      return {
        isAdmin: false,
        readOnly: true,
        level: 'amodiataire',
        amodiataireId: Number(amo.id),
        region: cleanField(amo.region) ?? region,
        departement: cleanField(amo.departement) ?? departement,
        arrondissement: null,
        commune: cleanField(amo.commune) ?? commune,
        label: `Amodiataire : ${String(amo.name || 'Mon espace')}`,
      };
    }
    return {
      isAdmin: false,
      readOnly: true,
      level: 'none',
      amodiataireId: null,
      region: null,
      departement: null,
      arrondissement: null,
      commune: null,
      label: 'Amodiataire non rattaché',
    };
  }

  if (commune) {
    return {
      isAdmin: false,
      readOnly: true,
      level: 'commune',
      region,
      departement,
      arrondissement,
      commune,
      label: `Commune de ${formatTerritorialDisplayName(commune)}`,
    };
  }
  if (arrondissement) {
    return {
      isAdmin: false,
      readOnly: true,
      level: 'arrondissement',
      region,
      departement,
      arrondissement,
      commune: null,
      label: `Arrondissement de ${formatTerritorialDisplayName(arrondissement)}`,
    };
  }
  if (departement) {
    return {
      isAdmin: false,
      readOnly: true,
      level: 'departement',
      region,
      departement,
      arrondissement: null,
      commune: null,
      label: `Secteur / Département de ${formatTerritorialDisplayName(departement)}`,
    };
  }
  if (region) {
    return {
      isAdmin: false,
      readOnly: true,
      level: 'region',
      region,
      departement: null,
      arrondissement: null,
      commune: null,
      label: `Région de ${formatTerritorialDisplayName(region)}`,
    };
  }

  if (role === 'kpi-observer') {
    return {
      isAdmin: false,
      readOnly: true,
      level: 'national',
      region: null,
      departement: null,
      arrondissement: null,
      commune: null,
      label: 'Périmètre national (Lecture seule)',
    };
  }

  return {
    isAdmin: false,
    readOnly: true,
    level: 'none',
    region: null,
    departement: null,
    arrondissement: null,
    commune: null,
    label: 'Circonscription non définie',
  };
}

function classifySpeciesFamily(name: string): 'canards' | 'columbides' | 'francolins' | 'gangas' | 'phacocheres' | 'pintades' | 'other' {
  const n = normTerritorialKey(name);
  if (n.includes('canard') || n.includes('sarcelle') || n.includes('oie') || n.includes('dendrocygne') || n.includes('gibierdeau')) return 'canards';
  if (n.includes('tourterelle') || n.includes('pigeon') || n.includes('columbide')) return 'columbides';
  if (n.includes('francolin') || n.includes('perdrix') || n.includes('caille')) return 'francolins';
  if (n.includes('ganga')) return 'gangas';
  if (n.includes('phacochere') || n.includes('sanglier')) return 'phacocheres';
  if (n.includes('pintade')) return 'pintades';
  return 'other';
}

function buildArchivesApiPayload(
  rows: ChasseArchiveRecord[],
  scope: ArchiveScopeInfo,
  activeCampaign: ActiveCampaignMeta | null = null
) {
  const sorted = [...rows].sort((a, b) => a.year - b.year);
  const recettesVals = sorted.map((r) => r.recettesFcfa).filter((v): v is number => v !== null);
  const huntersVals = sorted.map((r) => r.huntersTotal).filter((v): v is number => v !== null);
  const permitsVals = sorted.map((r) => r.permitsTotal).filter((v): v is number => v !== null);
  const prelevVals = sorted.map((r) => r.prelevTotal).filter((v): v is number => v !== null);
  const falemeTauxVals = sorted.map((r) => r.falemeTauxPct).filter((v): v is number => v !== null);

  const todayIso = new Date().toISOString().slice(0, 10);

  return {
    hasData: sorted.length > 0,
    count: sorted.length,
    yearRange: sorted.length > 0 ? { min: sorted[0].year, max: sorted[sorted.length - 1].year } : null,
    rows: sorted,
    activeCampaign: activeCampaign
      ? {
          id: activeCampaign.id,
          year: activeCampaign.year,
          campaignLabel: activeCampaign.campaignLabel,
          startDate: activeCampaign.startDate,
          endDate: activeCampaign.endDate,
          isActive: activeCampaign.isActive,
          isEndedByDate: todayIso > activeCampaign.endDate,
          isLiveInArchives: sorted.some((r) => r.year === activeCampaign.year && Boolean(r.isLiveCampaign)),
          canUnfreeze: sorted.some((r) => r.year === activeCampaign.year && Boolean(r.canUnfreezeLive)),
        }
      : null,
    scope: {
      level: scope.level,
      label: scope.label,
      region: scope.region,
      departement: scope.departement,
      arrondissement: scope.arrondissement,
      commune: scope.commune,
      readOnly: scope.readOnly,
    },
    summary: {
      recettes: computeSeriesStats(recettesVals),
      hunters: computeSeriesStats(huntersVals),
      permits: computeSeriesStats(permitsVals),
      prelevements: computeSeriesStats(prelevVals),
      falemeTauxMean:
        falemeTauxVals.length > 0
          ? Math.round((falemeTauxVals.reduce((a, b) => a + b, 0) / falemeTauxVals.length) * 10) / 10
          : 0,
    },
  };
}

function matchesArchiveScope(
  rec: {
    region?: unknown;
    departement?: unknown;
    arrondissement?: unknown;
    commune?: unknown;
  },
  scope: ArchiveScopeInfo
): boolean {
  if (scope.level === 'national' || scope.isAdmin) return true;
  if (scope.commune) {
    return (
      matchesTerritorialValue(rec.commune, scope.commune) &&
      (!scope.region || !rec.region || matchesTerritorialValue(rec.region, scope.region))
    );
  }
  if (scope.arrondissement) {
    return (
      matchesTerritorialValue(rec.arrondissement, scope.arrondissement) &&
      (!scope.region || !rec.region || matchesTerritorialValue(rec.region, scope.region))
    );
  }
  if (scope.departement) {
    return (
      matchesTerritorialValue(rec.departement, scope.departement) &&
      (!scope.region || !rec.region || matchesTerritorialValue(rec.region, scope.region))
    );
  }
  if (scope.region) {
    return matchesTerritorialValue(rec.region, scope.region);
  }
  return false;
}

function parseCampaignYearAndLabel(
  rawYear: unknown,
  startDate: string,
  endDate: string
): { year: number; campaignLabel: string } {
  const txt = String(rawYear || '').trim();
  const matches = txt.match(/\d{4}/g);
  if (matches && matches.length >= 2) {
    const y1 = Number(matches[0]);
    const y2 = Number(matches[1]);
    if (Number.isInteger(y1) && Number.isInteger(y2) && y2 >= 1990 && y2 <= 2100) {
      return { year: y2, campaignLabel: `${y1}-${y2}` };
    }
  }
  if (matches && matches.length === 1) {
    const y = Number(matches[0]);
    if (Number.isInteger(y) && y >= 1990 && y <= 2100) {
      const sY = new Date(startDate).getFullYear();
      const eY = new Date(endDate).getFullYear();
      if (Number.isInteger(sY) && Number.isInteger(eY) && eY > sY) {
        return { year: eY, campaignLabel: `${sY}-${eY}` };
      }
      return { year: y, campaignLabel: `${y - 1}-${y}` };
    }
  }
  const parsedEnd = new Date(endDate);
  const parsedStart = new Date(startDate);
  const endY = !Number.isNaN(parsedEnd.getTime()) ? parsedEnd.getFullYear() : new Date().getFullYear();
  const startY =
    !Number.isNaN(parsedStart.getTime()) && parsedStart.getFullYear() < endY
      ? parsedStart.getFullYear()
      : endY - 1;
  return { year: endY, campaignLabel: `${startY}-${endY}` };
}

function formatDateIsoOnly(raw: unknown): string {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  const str = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const d = new Date(str);
  return !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
}

async function getActiveHuntingCampaignInfo(): Promise<ActiveCampaignMeta | null> {
  try {
    const rows = extractRows(
      await db.execute(
        sql`
        SELECT id, start_date, end_date, year, is_active, notes
        FROM hunting_campaigns
        WHERE is_active = true
        ORDER BY updated_at DESC NULLS LAST, id DESC
        LIMIT 1
      ` as any
      )
    );
    const row = rows[0];
    if (!row) return null;
    const startDate = formatDateIsoOnly(row.start_date);
    const endDate = formatDateIsoOnly(row.end_date);
    const { year, campaignLabel } = parseCampaignYearAndLabel(row.year, startDate, endDate);
    return {
      id: Number(row.id),
      year,
      campaignLabel,
      startDate,
      endDate,
      isActive: Boolean(row.is_active),
      notes: row.notes ? String(row.notes) : null,
    };
  } catch {
    return null;
  }
}

async function computeLiveCampaignArchiveRecord(
  campaign: ActiveCampaignMeta,
  scope: ArchiveScopeInfo
): Promise<ChasseArchiveRecord> {
  const startDate = campaign.startDate;
  const endDate = campaign.endDate;

  const [
    hunterRows,
    permitRows,
    taxRows,
    activityRows,
    infractionRows,
    licenceRows,
    amodPayRows,
    scopePlans,
  ] = await Promise.all([
    db
      .execute(
        sql`
        SELECT
          h.id,
          COALESCE(h.category, '') AS category,
          COALESCE(NULLIF(TRIM(h.created_by_region_snapshot), ''), NULLIF(TRIM(u.region), ''), NULLIF(TRIM(h.region), '')) AS region,
          COALESCE(NULLIF(TRIM(u.departement), ''), NULLIF(TRIM(h.departement), '')) AS departement,
          u.arrondissement,
          u.commune
        FROM hunters h
        LEFT JOIN users u ON u.id = h.created_by_user_id
        WHERE COALESCE(h.is_active, true) = true
          AND h.created_at >= ${startDate}::date
          AND h.created_at < (${endDate}::date + INTERVAL '1 day')
      ` as any
      )
      .then(extractRows)
      .catch(() => []),

    db
      .execute(
        sql`
        SELECT
          p.id,
          COALESCE(p.price, 0) AS price,
          COALESCE(p.type, '') AS permit_type,
          COALESCE(pc.genre, '') AS pc_genre,
          COALESCE(pc.label_fr, '') AS pc_name,
          COALESCE(h.category, '') AS hunter_category,
          COALESCE(NULLIF(TRIM(u.region), ''), NULLIF(TRIM(h.created_by_region_snapshot), ''), NULLIF(TRIM(h.region), '')) AS region,
          COALESCE(NULLIF(TRIM(u.departement), ''), NULLIF(TRIM(h.created_by_departement_snapshot), ''), NULLIF(TRIM(h.departement), '')) AS departement,
          u.arrondissement,
          u.commune
        FROM permits p
        LEFT JOIN permit_categories pc ON pc.key = p.category_id
        LEFT JOIN hunters h ON h.id = p.hunter_id
        LEFT JOIN users u ON u.id = p.created_by
        WHERE LOWER(COALESCE(p.status, 'active')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
          AND (
            (
              COALESCE(p.issue_date::timestamp, p.created_at) >= ${startDate}::date
              AND COALESCE(p.issue_date::timestamp, p.created_at) < (${endDate}::date + INTERVAL '1 day')
            )
            OR (
              p.expiry_date IS NOT NULL
              AND p.expiry_date > ${startDate}::date
              AND p.expiry_date <= ${endDate}::date
            )
          )
      ` as any
      )
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[ARCHIVES-LIVE] Erreur SQL permits:', err?.message || err);
        return [];
      }),

    db
      .execute(
        sql`
        SELECT
          t.id,
          COALESCE(t.amount, 0) AS amount,
          COALESCE(NULLIF(TRIM(u.region), ''), NULLIF(TRIM(t.external_hunter_region), ''), NULLIF(TRIM(h.created_by_region_snapshot), ''), NULLIF(TRIM(h.region), '')) AS region,
          COALESCE(NULLIF(TRIM(u.departement), ''), NULLIF(TRIM(h.created_by_departement_snapshot), ''), NULLIF(TRIM(h.departement), '')) AS departement,
          u.arrondissement,
          u.commune
        FROM taxes t
        LEFT JOIN users u ON u.id = t.created_by
        LEFT JOIN hunters h ON h.id = t.hunter_id
        WHERE COALESCE(t.issue_date::timestamp, t.created_at) >= ${startDate}::date
          AND COALESCE(t.issue_date::timestamp, t.created_at) < (${endDate}::date + INTERVAL '1 day')
      ` as any
      )
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[ARCHIVES-LIVE] Erreur SQL taxes:', err?.message || err);
        return [];
      }),

    db
      .execute(
        sql`
        SELECT
          ha.id,
          GREATEST(COALESCE(ha.quantity, 1), 1) AS quantity,
          COALESCE(NULLIF(TRIM(ha.species_name), ''), 'Non précisée') AS species_name,
          COALESCE(NULLIF(TRIM(ha.region), ''), NULLIF(TRIM(hu.region), '')) AS region,
          COALESCE(NULLIF(TRIM(ha.departement), ''), NULLIF(TRIM(hu.departement), '')) AS departement,
          ha.arrondissement,
          ha.commune
        FROM hunting_activities ha
        LEFT JOIN hunters hu ON hu.id = ha.hunter_id
        WHERE ha.created_at >= ${startDate}::date
          AND ha.created_at < (${endDate}::date + INTERVAL '1 day')
      ` as any
      )
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[ARCHIVES-LIVE] Erreur SQL hunting_activities:', err?.message || err);
        return [];
      }),

    db
      .execute(
        sql`
        SELECT
          inf.id,
          COALESCE(inf.montant_chiffre, 0) AS amount,
          COALESCE(NULLIF(TRIM(l.region), ''), NULLIF(TRIM(u.region), ''), NULLIF(TRIM(ag.region), '')) AS region,
          COALESCE(NULLIF(TRIM(l.departement), ''), NULLIF(TRIM(u.departement), ''), NULLIF(TRIM(ag.departement), '')) AS departement,
          COALESCE(l.arrondissement, u.arrondissement, ag.arrondissement) AS arrondissement,
          COALESCE(l.commune, u.commune, ag.commune) AS commune
        FROM infractions inf
        LEFT JOIN lieux l ON l.id = inf.lieu_id
        LEFT JOIN users u ON u.id = inf.created_by
        LEFT JOIN users ag ON ag.id = inf.agent_id
        WHERE COALESCE(inf.date_infraction::timestamp, inf.created_at) >= ${startDate}::date
          AND COALESCE(inf.date_infraction::timestamp, inf.created_at) < (${endDate}::date + INTERVAL '1 day')
      ` as any
      )
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[ARCHIVES-LIVE] Erreur SQL infractions:', err?.message || err);
        return [];
      }),

    db
      .execute(
        sql`
        SELECT
          al.id,
          COALESCE(al.amount, 0) AS amount,
          COALESCE(NULLIF(TRIM(a.region), ''), NULLIF(TRIM(u.region), '')) AS region,
          COALESCE(NULLIF(TRIM(a.departement), ''), NULLIF(TRIM(u.departement), '')) AS departement,
          u.arrondissement,
          COALESCE(NULLIF(TRIM(a.commune), ''), NULLIF(TRIM(u.commune), '')) AS commune
        FROM amodiataire_licences al
        INNER JOIN amodiataires a ON a.id = al.amodiataire_id
        LEFT JOIN users u ON u.id = a.created_by
        WHERE LOWER(COALESCE(al.status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
          AND (
            al.campagne_id = ${campaign.id}
            OR TRIM(COALESCE(al.campagne_label, '')) = ${campaign.campaignLabel}
            OR (
              COALESCE(al.licence_date::timestamp, al.confirmed_at, al.created_at) >= ${startDate}::date
              AND COALESCE(al.licence_date::timestamp, al.confirmed_at, al.created_at) < (${endDate}::date + INTERVAL '1 day')
            )
          )
      ` as any
      )
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[ARCHIVES-LIVE] Erreur SQL amodiataire_licences:', err?.message || err);
        return [];
      }),

    db
      .execute(
        sql`
        SELECT
          zap.id,
          COALESCE(zap.amount, 0) AS amount,
          COALESCE(NULLIF(TRIM(a.region), ''), NULLIF(TRIM(u.region), '')) AS region,
          COALESCE(NULLIF(TRIM(a.departement), ''), NULLIF(TRIM(u.departement), '')) AS departement,
          u.arrondissement,
          COALESCE(NULLIF(TRIM(a.commune), ''), NULLIF(TRIM(u.commune), '')) AS commune
        FROM zone_amodiation_payments zap
        INNER JOIN amodiataires a ON a.id = zap.amodiataire_id
        LEFT JOIN users u ON u.id = a.created_by
        WHERE LOWER(COALESCE(zap.status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
          AND (
            zap.campagne_id = ${campaign.id}
            OR TRIM(COALESCE(zap.campagne_label, '')) = ${campaign.campaignLabel}
            OR (
              COALESCE(zap.paid_at::timestamp, zap.confirmed_at, zap.created_at) >= ${startDate}::date
              AND COALESCE(zap.paid_at::timestamp, zap.confirmed_at, zap.created_at) < (${endDate}::date + INTERVAL '1 day')
            )
          )
      ` as any
      )
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[ARCHIVES-LIVE] Erreur SQL zone_amodiation_payments:', err?.message || err);
        return [];
      }),

    listShootingPlansForScope(scope).catch(() => []),
  ]);

  let huntersTouristes = 0;
  let huntersResidentsCoutumiers = 0;
  for (const h of hunterRows) {
    if (!matchesArchiveScope(h, scope)) continue;
    const cat = normTerritorialKey(h.category);
    if (cat.includes('tourist')) huntersTouristes += 1;
    else huntersResidentsCoutumiers += 1;
  }
  const huntersTotal = huntersTouristes + huntersResidentsCoutumiers;

  let permitsTouristes = 0;
  let permitsResidents = 0;
  let permitsCoutumiers = 0;
  let recettesPermisPetiteChasseFcfa = 0;
  let recettesPermisGibierEauFcfa = 0;
  let recettesPermisGrandeChasseFcfa = 0;

  for (const p of permitRows) {
    if (!matchesArchiveScope(p, scope)) continue;
    const hCat = normTerritorialKey(p.hunter_category || p.pc_name);
    if (hCat.includes('tourist')) permitsTouristes += 1;
    else if (hCat.includes('coutum')) permitsCoutumiers += 1;
    else permitsResidents += 1;

    const price = Math.round(Number(p.price || 0));
    if (price > 0) {
      const pType = normTerritorialKey(`${p.permit_type} ${p.pc_genre} ${p.pc_name}`);
      if (pType.includes('eau') || pType.includes('water')) recettesPermisGibierEauFcfa += price;
      else if (pType.includes('grande')) recettesPermisGrandeChasseFcfa += price;
      else recettesPermisPetiteChasseFcfa += price;
    }
  }
  const permitsTotal = permitsTouristes + permitsResidents + permitsCoutumiers;
  const recettesPermisFcfa =
    recettesPermisPetiteChasseFcfa + recettesPermisGibierEauFcfa + recettesPermisGrandeChasseFcfa;

  let recettesTaxesAbattageFcfa = 0;
  for (const t of taxRows) {
    if (!matchesArchiveScope(t, scope)) continue;
    const amount = Math.round(Number(t.amount || 0));
    if (amount > 0) recettesTaxesAbattageFcfa += amount;
  }

  let recettesContentieuxFcfa = 0;
  for (const inf of infractionRows) {
    if (!matchesArchiveScope(inf, scope)) continue;
    const amount = Math.round(Number(inf.amount || 0));
    if (amount > 0) recettesContentieuxFcfa += amount;
  }

  let recettesLicenceAmodiationFcfa = 0;
  for (const al of licenceRows) {
    if (!matchesArchiveScope(al, scope)) continue;
    const amount = Math.round(Number(al.amount || 0));
    if (amount > 0) recettesLicenceAmodiationFcfa += amount;
  }

  let recettesTaxeAmodiationFcfa = 0;
  for (const zp of amodPayRows) {
    if (!matchesArchiveScope(zp, scope)) continue;
    const amount = Math.round(Number(zp.amount || 0));
    if (amount > 0) recettesTaxeAmodiationFcfa += amount;
  }
  const recettesAmodiationFcfa = recettesLicenceAmodiationFcfa + recettesTaxeAmodiationFcfa;
  const recettesFcfa =
    recettesPermisFcfa + recettesTaxesAbattageFcfa + recettesAmodiationFcfa + recettesContentieuxFcfa;

  let prelevCanards = 0;
  let prelevColumbides = 0;
  let prelevFrancolins = 0;
  let prelevGangas = 0;
  let prelevPhacocheres = 0;
  let prelevPintades = 0;
  let prelevTotal = 0;

  for (const ha of activityRows) {
    if (!matchesArchiveScope(ha, scope)) continue;
    const qty = Math.max(1, Math.round(Number(ha.quantity || 1)));
    const fam = classifySpeciesFamily(ha.species_name);
    if (fam === 'canards') prelevCanards += qty;
    else if (fam === 'columbides') prelevColumbides += qty;
    else if (fam === 'francolins') prelevFrancolins += qty;
    else if (fam === 'gangas') prelevGangas += qty;
    else if (fam === 'phacocheres') prelevPhacocheres += qty;
    else if (fam === 'pintades') prelevPintades += qty;
    prelevTotal += qty;
  }

  const yearPlans = scopePlans.filter((sp) => sp.year === campaign.year);
  const falemeQuota = yearPlans.length > 0 ? yearPlans.reduce((s, sp) => s + sp.quota, 0) : null;
  const falemeExecute = yearPlans.length > 0 ? yearPlans.reduce((s, sp) => s + sp.executed, 0) : null;
  const falemeTauxPct =
    falemeQuota !== null && falemeQuota > 0
      ? Math.round(((falemeExecute ?? 0) / falemeQuota) * 1000) / 10
      : null;

  return {
    year: campaign.year,
    campaignLabel: campaign.campaignLabel,
    huntersTouristes,
    huntersResidentsCoutumiers,
    huntersTotal,
    permitsTouristes,
    permitsResidents,
    permitsCoutumiers,
    permitsTotal,
    prelevCanards,
    prelevColumbides,
    prelevFrancolins,
    prelevGangas,
    prelevPhacocheres,
    prelevPintades,
    prelevTotal,
    falemeQuota,
    falemeExecute,
    falemeTauxPct,
    recettesPermisFcfa,
    recettesPermisPetiteChasseFcfa,
    recettesPermisGibierEauFcfa,
    recettesPermisGrandeChasseFcfa,
    recettesTaxesAbattageFcfa,
    recettesAmodiationFcfa,
    recettesLicenceAmodiationFcfa,
    recettesTaxeAmodiationFcfa,
    recettesAutresRedevancesFcfa: 0,
    recettesContentieuxFcfa,
    recettesLignes: [],
    recettesFcfa,
    source: scope.isAdmin ? 'Campagne active (Live)' : `Campagne active (${scope.label})`,
    notes: campaign.notes || null,
    isLiveCampaign: true,
    campaignStartDate: campaign.startDate,
    campaignEndDate: campaign.endDate,
  };
}

function isDefccsProtectedSource(source: unknown): boolean {
  return String(source || '').trim().toUpperCase().startsWith('DEFCCS');
}

async function verifyRequestAdminPassword(req: Request, rawPassword: unknown): Promise<boolean> {
  const pwd = typeof rawPassword === 'string' ? rawPassword : '';
  if (!pwd || pwd.length > 256) return false;

  const sessionUser = (((req as any).session?.user || (req as any).user) ?? null) as any;
  const userId = Number(sessionUser?.id);
  if (!Number.isInteger(userId) || userId <= 0) return false;

  const user = await storage.getUser(userId);
  if (!user || !user.password) return false;

  const stored = String(user.password);
  const isBcryptHash = /^\$2[aby]\$/.test(stored) && stored.length >= 59 && stored.length <= 64;
  if (isBcryptHash) {
    return comparePassword(pwd, stored);
  }
  const a = Buffer.from(pwd, 'utf8');
  const b = Buffer.from(stored, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function mergeActiveCampaignIntoArchives(
  rows: ChasseArchiveRecord[],
  scope: ArchiveScopeInfo
): Promise<{ rows: ChasseArchiveRecord[]; activeCampaign: ActiveCampaignMeta | null }> {
  const activeCampaign = await getActiveHuntingCampaignInfo();
  if (!activeCampaign) {
    return { rows, activeCampaign: null };
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const isEndedByDate = todayIso > activeCampaign.endDate;
  const existingIdx = rows.findIndex((r) => r.year === activeCampaign.year);

  if (scope.isAdmin || scope.level === 'national') {
    if (existingIdx === -1) {
      // Si la date de fin paramétrée de la campagne est dépassée, figeage automatique du bilan final (Admin uniquement)
      if (isEndedByDate && scope.isAdmin) {
        try {
          const autoSnapshot = await freezeCampaignToArchive(
            {
              year: activeCampaign.campaignLabel,
              startDate: activeCampaign.startDate,
              endDate: activeCampaign.endDate,
              notes: activeCampaign.notes,
              sourceOverride: 'Clôture automatique fin de campagne',
            },
            null
          );
          return { rows: [...rows, autoSnapshot], activeCampaign };
        } catch {
          // repli non bloquant vers l'affichage live
        }
      }
      const liveRec = await computeLiveCampaignArchiveRecord(activeCampaign, scope);
      if (isEndedByDate) {
        liveRec.isLiveCampaign = false;
      }
      return { rows: [...rows, liveRec], activeCampaign };
    }

    // Une ligne archivée existe déjà pour cette année : si elle provient d'un figeage SCODI
    // et que la campagne est toujours dans sa période active, autoriser le défigeage (Admin uniquement)
    const existing = rows[existingIdx];
    if (scope.isAdmin && !isEndedByDate && !isDefccsProtectedSource(existing.source)) {
      const updated = [...rows];
      updated[existingIdx] = {
        ...existing,
        canUnfreezeLive: true,
        campaignStartDate: activeCampaign.startDate,
        campaignEndDate: activeCampaign.endDate,
      };
      return { rows: updated, activeCampaign };
    }
    return { rows, activeCampaign };
  }

  // Pour les comptes territoriaux (Agents Régional/Secteur et Superviseurs en lecture seule) :
  // le dossier de la campagne active est toujours créé et alimenté dynamiquement en lecture seule
  const liveRec = await computeLiveCampaignArchiveRecord(activeCampaign, scope);
  if (isEndedByDate) {
    liveRec.isLiveCampaign = false;
    liveRec.source = `Fin de campagne (${scope.label})`;
  }
  if (existingIdx === -1) {
    return { rows: [...rows, liveRec], activeCampaign };
  }
  const merged = [...rows];
  merged[existingIdx] = liveRec;
  return { rows: merged, activeCampaign };
}

export async function freezeCampaignToArchive(
  campaignInput: {
    year: string | number;
    startDate: string;
    endDate: string;
    notes?: string | null;
    sourceOverride?: string;
  },
  userId: number | null
): Promise<ChasseArchiveRecord> {
  await ensureChasseArchivesTable();
  const startDate = formatDateIsoOnly(campaignInput.startDate);
  const endDate = formatDateIsoOnly(campaignInput.endDate);
  const { year, campaignLabel } = parseCampaignYearAndLabel(campaignInput.year, startDate, endDate);
  const meta: ActiveCampaignMeta = {
    id: 0,
    year,
    campaignLabel,
    startDate,
    endDate,
    isActive: false,
    notes: campaignInput.notes ?? null,
  };
  const nationalScope: ArchiveScopeInfo = {
    isAdmin: true,
    readOnly: false,
    level: 'national',
    region: null,
    departement: null,
    arrondissement: null,
    commune: null,
    label: 'National',
  };
  const snapshot = await computeLiveCampaignArchiveRecord(meta, nationalScope);
  snapshot.isLiveCampaign = false;
  snapshot.source = campaignInput.sourceOverride?.trim() || 'Clôture campagne SCODI';
  await upsertArchiveRow(snapshot, 'merge', userId);
  await snapshotAmodiataireCampaignArchive(year, campaignLabel).catch((err) => {
    console.warn('[ARCHIVES] Snapshot amodiataires non bloquant échoué:', err?.message || err);
  });
  return snapshot;
}

async function listTerritorialChasseArchives(scope: ArchiveScopeInfo): Promise<ChasseArchiveRecord[]> {
  if (scope.level === 'none') return [];
  if (scope.level === 'national') {
    return listChasseArchives();
  }

  await ensurePressureArchivesTable();

  const matchesScope = (rec: {
    region?: unknown;
    departement?: unknown;
    arrondissement?: unknown;
    commune?: unknown;
  }): boolean => {
    if (scope.commune) {
      return (
        matchesTerritorialValue(rec.commune, scope.commune) &&
        (!scope.region || !rec.region || matchesTerritorialValue(rec.region, scope.region))
      );
    }
    if (scope.arrondissement) {
      return (
        matchesTerritorialValue(rec.arrondissement, scope.arrondissement) &&
        (!scope.region || !rec.region || matchesTerritorialValue(rec.region, scope.region))
      );
    }
    if (scope.departement) {
      return (
        matchesTerritorialValue(rec.departement, scope.departement) &&
        (!scope.region || !rec.region || matchesTerritorialValue(rec.region, scope.region))
      );
    }
    if (scope.region) {
      return matchesTerritorialValue(rec.region, scope.region);
    }
    return false;
  };

  const [
    campaignRows,
    hunterRows,
    permitRows,
    taxRows,
    activityRows,
    infractionRows,
    licenceRows,
    amodPayRows,
    pressureRows,
  ] = await Promise.all([
    db
      .execute(
        sql`
        SELECT id, year, start_date, end_date, is_active
        FROM hunting_campaigns
        WHERE start_date IS NOT NULL AND end_date IS NOT NULL
        ORDER BY is_active DESC, start_date DESC, id DESC
      ` as any
      )
      .then(extractRows)
      .catch(() => []),

    db
      .execute(
        sql`
        SELECT
          h.id,
          COALESCE(h.category, '') AS category,
          COALESCE(NULLIF(TRIM(h.created_by_region_snapshot), ''), NULLIF(TRIM(u.region), ''), NULLIF(TRIM(h.region), '')) AS region,
          COALESCE(NULLIF(TRIM(u.departement), ''), NULLIF(TRIM(h.departement), '')) AS departement,
          u.arrondissement,
          u.commune,
          h.created_at
        FROM hunters h
        LEFT JOIN users u ON u.id = h.created_by_user_id
        WHERE COALESCE(h.is_active, true) = true
          AND h.created_at IS NOT NULL
      ` as any
      )
      .then(extractRows)
      .catch(() => []),

    db
      .execute(
        sql`
        SELECT
          p.id,
          COALESCE(p.price, 0) AS price,
          COALESCE(p.type, '') AS permit_type,
          COALESCE(pc.genre, '') AS pc_genre,
          COALESCE(pc.label_fr, '') AS pc_name,
          COALESCE(h.category, '') AS hunter_category,
          COALESCE(p.issue_date::timestamp, p.created_at) AS issued_at,
          p.expiry_date AS expiry_date,
          COALESCE(NULLIF(TRIM(u.region), ''), NULLIF(TRIM(h.created_by_region_snapshot), ''), NULLIF(TRIM(h.region), '')) AS region,
          COALESCE(NULLIF(TRIM(u.departement), ''), NULLIF(TRIM(h.created_by_departement_snapshot), ''), NULLIF(TRIM(h.departement), '')) AS departement,
          u.arrondissement,
          u.commune
        FROM permits p
        LEFT JOIN permit_categories pc ON pc.key = p.category_id
        LEFT JOIN hunters h ON h.id = p.hunter_id
        LEFT JOIN users u ON u.id = p.created_by
        WHERE LOWER(COALESCE(p.status, 'active')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
          AND COALESCE(p.issue_date::timestamp, p.created_at) IS NOT NULL
      ` as any
      )
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[ARCHIVES-TERRITORIAL] Erreur SQL permits:', err?.message || err);
        return [];
      }),

    db
      .execute(
        sql`
        SELECT
          t.id,
          COALESCE(t.amount, 0) AS amount,
          COALESCE(t.issue_date::timestamp, t.created_at) AS issued_at,
          COALESCE(NULLIF(TRIM(u.region), ''), NULLIF(TRIM(t.external_hunter_region), ''), NULLIF(TRIM(h.created_by_region_snapshot), ''), NULLIF(TRIM(h.region), '')) AS region,
          COALESCE(NULLIF(TRIM(u.departement), ''), NULLIF(TRIM(h.created_by_departement_snapshot), ''), NULLIF(TRIM(h.departement), '')) AS departement,
          u.arrondissement,
          u.commune
        FROM taxes t
        LEFT JOIN users u ON u.id = t.created_by
        LEFT JOIN hunters h ON h.id = t.hunter_id
        WHERE COALESCE(t.issue_date::timestamp, t.created_at) IS NOT NULL
      ` as any
      )
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[ARCHIVES-TERRITORIAL] Erreur SQL taxes:', err?.message || err);
        return [];
      }),

    db
      .execute(
        sql`
        SELECT
          ha.id,
          GREATEST(COALESCE(ha.quantity, 1), 1) AS quantity,
          COALESCE(NULLIF(TRIM(ha.species_name), ''), 'Non précisée') AS species_name,
          COALESCE(NULLIF(TRIM(ha.region), ''), NULLIF(TRIM(hu.region), '')) AS region,
          COALESCE(NULLIF(TRIM(ha.departement), ''), NULLIF(TRIM(hu.departement), '')) AS departement,
          ha.arrondissement,
          ha.commune,
          ha.created_at
        FROM hunting_activities ha
        LEFT JOIN hunters hu ON hu.id = ha.hunter_id
        WHERE ha.created_at IS NOT NULL
      ` as any
      )
      .then(extractRows)
      .catch(() => []),

    db
      .execute(
        sql`
        SELECT
          inf.id,
          COALESCE(inf.montant_chiffre, 0) AS amount,
          COALESCE(inf.date_infraction::timestamp, inf.created_at) AS inf_date,
          COALESCE(NULLIF(TRIM(l.region), ''), NULLIF(TRIM(u.region), ''), NULLIF(TRIM(ag.region), '')) AS region,
          COALESCE(NULLIF(TRIM(l.departement), ''), NULLIF(TRIM(u.departement), ''), NULLIF(TRIM(ag.departement), '')) AS departement,
          COALESCE(l.arrondissement, u.arrondissement, ag.arrondissement) AS arrondissement,
          COALESCE(l.commune, u.commune, ag.commune) AS commune
        FROM infractions inf
        LEFT JOIN lieux l ON l.id = inf.lieu_id
        LEFT JOIN users u ON u.id = inf.created_by
        LEFT JOIN users ag ON ag.id = inf.agent_id
        WHERE COALESCE(inf.date_infraction::timestamp, inf.created_at) IS NOT NULL
      ` as any
      )
      .then(extractRows)
      .catch(() => []),

    db
      .execute(
        sql`
        SELECT
          al.id,
          COALESCE(al.amount, 0) AS amount,
          al.campagne_label AS campagne_label,
          COALESCE(al.licence_date::timestamp, al.confirmed_at, al.created_at) AS paid_at,
          COALESCE(NULLIF(TRIM(a.region), ''), NULLIF(TRIM(u.region), '')) AS region,
          COALESCE(NULLIF(TRIM(a.departement), ''), NULLIF(TRIM(u.departement), '')) AS departement,
          u.arrondissement,
          COALESCE(NULLIF(TRIM(a.commune), ''), NULLIF(TRIM(u.commune), '')) AS commune
        FROM amodiataire_licences al
        INNER JOIN amodiataires a ON a.id = al.amodiataire_id
        LEFT JOIN users u ON u.id = a.created_by
        WHERE LOWER(COALESCE(al.status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
          AND COALESCE(al.licence_date::timestamp, al.confirmed_at, al.created_at) IS NOT NULL
      ` as any
      )
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[ARCHIVES-TERRITORIAL] Erreur SQL amodiataire_licences:', err?.message || err);
        return [];
      }),

    db
      .execute(
        sql`
        SELECT
          zap.id,
          COALESCE(zap.amount, 0) AS amount,
          zap.campagne_label AS campagne_label,
          COALESCE(zap.paid_at::timestamp, zap.confirmed_at, zap.created_at) AS paid_at,
          COALESCE(NULLIF(TRIM(a.region), ''), NULLIF(TRIM(u.region), '')) AS region,
          COALESCE(NULLIF(TRIM(a.departement), ''), NULLIF(TRIM(u.departement), '')) AS departement,
          u.arrondissement,
          COALESCE(NULLIF(TRIM(a.commune), ''), NULLIF(TRIM(u.commune), '')) AS commune
        FROM zone_amodiation_payments zap
        INNER JOIN amodiataires a ON a.id = zap.amodiataire_id
        LEFT JOIN users u ON u.id = a.created_by
        WHERE LOWER(COALESCE(zap.status, 'confirmed')) NOT IN ('cancelled', 'annule', 'annulé', 'rejected', 'rejete', 'rejeté')
          AND COALESCE(zap.paid_at::timestamp, zap.confirmed_at, zap.created_at) IS NOT NULL
      ` as any
      )
      .then(extractRows)
      .catch((err: any) => {
        console.warn('[ARCHIVES-TERRITORIAL] Erreur SQL zone_amodiation_payments:', err?.message || err);
        return [];
      }),

    scope.level === 'region' && scope.region
      ? db
          .execute(
            sql`
            SELECT year, campaign_label, region, species_name, quantity
            FROM chasse_archives_pression_regionale
            WHERE quantity > 0
          ` as any
          )
          .then(extractRows)
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  const byYear = new Map<number, ChasseArchiveRecord>();
  const ensureBucket = (year: number, campaignLabel?: string): ChasseArchiveRecord => {
    let rec = byYear.get(year);
    if (!rec) {
      rec = {
        year,
        campaignLabel: campaignLabel || `${year - 1}-${year}`,
        huntersTouristes: null,
        huntersResidentsCoutumiers: null,
        huntersTotal: null,
        permitsTouristes: null,
        permitsResidents: null,
        permitsCoutumiers: null,
        permitsTotal: null,
        prelevCanards: null,
        prelevColumbides: null,
        prelevFrancolins: null,
        prelevGangas: null,
        prelevPhacocheres: null,
        prelevPintades: null,
        prelevTotal: null,
        falemeQuota: null,
        falemeExecute: null,
        falemeTauxPct: null,
        recettesPermisFcfa: null,
        recettesPermisPetiteChasseFcfa: null,
        recettesPermisGibierEauFcfa: null,
        recettesPermisGrandeChasseFcfa: null,
        recettesTaxesAbattageFcfa: null,
        recettesAmodiationFcfa: null,
        recettesLicenceAmodiationFcfa: null,
        recettesTaxeAmodiationFcfa: null,
        recettesAutresRedevancesFcfa: null,
        recettesContentieuxFcfa: null,
        recettesLignes: [],
        recettesFcfa: null,
        source: scope.label,
        notes: null,
      };
      byYear.set(year, rec);
    }
    return rec;
  };

  const addVal = (cur: number | null | undefined, delta: number): number => (cur ?? 0) + delta;

  // Résoudre l'année de campagne (N-1)-(N) exacte à partir des campagnes paramétrées
  // (`hunting_campaigns`), avec repli sur le calendrier cynégétique (Oct-Déc -> campagne N+1)
  // afin qu'un enregistrement de fin d'année (ex. 31/12/2026 pour la campagne 2026-2027)
  // ne fuite JAMAIS dans la campagne archivée précédente (2025-2026).
  const parsedCampaignWindows = (campaignRows || [])
    .map((c: any) => {
      const s = c.start_date ? String(c.start_date).slice(0, 10) : '';
      const e = c.end_date ? String(c.end_date).slice(0, 10) : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) return null;
      const parsed = parseCampaignYearAndLabel(c.year, s, e);
      return {
        year: parsed.year,
        startDate: s,
        endDate: e,
        isActive: Boolean(c.is_active),
      };
    })
    .filter(Boolean) as Array<{ year: number; startDate: string; endDate: string; isActive: boolean }>;

  const toIsoDateOnly = (raw: unknown): string | null => {
    if (!raw) return null;
    if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw.trim())) {
      return raw.trim().slice(0, 10);
    }
    const d = new Date(raw as any);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().slice(0, 10);
  };

  const yearFromDate = (
    raw: unknown,
    expiryRaw?: unknown,
    campaignLabelRaw?: unknown
  ): number | null => {
    // 0. Étiquette de campagne explicite (ex. "2026-2027" sur licences/paiements amodiataires)
    if (typeof campaignLabelRaw === 'string' && campaignLabelRaw.trim()) {
      const m = campaignLabelRaw.match(/\d{4}/g);
      if (m && m.length >= 2) {
        const y2 = Number(m[1]);
        if (Number.isInteger(y2) && y2 >= 1990 && y2 <= 2100) return y2;
      } else if (m && m.length === 1) {
        const y1 = Number(m[0]);
        if (Number.isInteger(y1) && y1 >= 1990 && y1 <= 2100) return y1;
      }
    }

    const iso = toIsoDateOnly(raw);
    const expIso = toIsoDateOnly(expiryRaw);

    // 1. Priorité absolue : plage exacte d'une campagne paramétrée (active ou historique)
    if (iso) {
      const match = parsedCampaignWindows.find((c) => iso >= c.startDate && iso <= c.endDate);
      if (match) return match.year;
    }
    if (expIso) {
      const matchByExpiry = parsedCampaignWindows.find(
        (c) => expIso > c.startDate && expIso <= c.endDate
      );
      if (matchByExpiry) return matchByExpiry.year;
    }

    // 2. Repli calendrier cynégétique (campagne ouverte en fin d'année N -> année de fin N+1)
    if (!iso) return null;
    const y = Number(iso.slice(0, 4));
    const m = Number(iso.slice(5, 7));
    if (!Number.isInteger(y) || y < 1990 || y > 2100) return null;
    return m >= 10 ? y + 1 : y;
  };

  for (const h of hunterRows) {
    if (!matchesScope(h)) continue;
    const y = yearFromDate(h.created_at);
    if (!y) continue;
    const rec = ensureBucket(y);
    const cat = normTerritorialKey(h.category);
    if (cat.includes('tourist')) {
      rec.huntersTouristes = addVal(rec.huntersTouristes, 1);
    } else {
      rec.huntersResidentsCoutumiers = addVal(rec.huntersResidentsCoutumiers, 1);
    }
    rec.huntersTotal = addVal(rec.huntersTotal, 1);
  }

  for (const p of permitRows) {
    if (!matchesScope(p)) continue;
    const y = yearFromDate(p.issued_at, p.expiry_date);
    if (!y) continue;
    const rec = ensureBucket(y);
    const hCat = normTerritorialKey(p.hunter_category || p.pc_name);
    if (hCat.includes('tourist')) {
      rec.permitsTouristes = addVal(rec.permitsTouristes, 1);
    } else if (hCat.includes('coutum')) {
      rec.permitsCoutumiers = addVal(rec.permitsCoutumiers, 1);
    } else {
      rec.permitsResidents = addVal(rec.permitsResidents, 1);
    }
    rec.permitsTotal = addVal(rec.permitsTotal, 1);

    const price = Math.round(Number(p.price || 0));
    if (price > 0) {
      const pType = normTerritorialKey(`${p.permit_type} ${p.pc_genre} ${p.pc_name}`);
      if (pType.includes('eau') || pType.includes('water')) {
        rec.recettesPermisGibierEauFcfa = addVal(rec.recettesPermisGibierEauFcfa, price);
      } else if (pType.includes('grande')) {
        rec.recettesPermisGrandeChasseFcfa = addVal(rec.recettesPermisGrandeChasseFcfa, price);
      } else {
        rec.recettesPermisPetiteChasseFcfa = addVal(rec.recettesPermisPetiteChasseFcfa, price);
      }
      rec.recettesPermisFcfa = addVal(rec.recettesPermisFcfa, price);
      rec.recettesFcfa = addVal(rec.recettesFcfa, price);
    }
  }

  for (const t of taxRows) {
    if (!matchesScope(t)) continue;
    const y = yearFromDate(t.issued_at);
    if (!y) continue;
    const amount = Math.round(Number(t.amount || 0));
    if (amount <= 0) continue;
    const rec = ensureBucket(y);
    rec.recettesTaxesAbattageFcfa = addVal(rec.recettesTaxesAbattageFcfa, amount);
    rec.recettesFcfa = addVal(rec.recettesFcfa, amount);
  }

  for (const inf of infractionRows) {
    if (!matchesScope(inf)) continue;
    const y = yearFromDate(inf.inf_date);
    if (!y) continue;
    const amount = Math.round(Number(inf.amount || 0));
    if (amount <= 0) continue;
    const rec = ensureBucket(y);
    rec.recettesContentieuxFcfa = addVal(rec.recettesContentieuxFcfa, amount);
    rec.recettesFcfa = addVal(rec.recettesFcfa, amount);
  }

  for (const al of licenceRows) {
    if (!matchesScope(al)) continue;
    const y = yearFromDate(al.paid_at, undefined, al.campagne_label);
    if (!y) continue;
    const amount = Math.round(Number(al.amount || 0));
    if (amount <= 0) continue;
    const rec = ensureBucket(y);
    rec.recettesLicenceAmodiationFcfa = addVal(rec.recettesLicenceAmodiationFcfa, amount);
    rec.recettesAmodiationFcfa = addVal(rec.recettesAmodiationFcfa, amount);
    rec.recettesFcfa = addVal(rec.recettesFcfa, amount);
  }

  for (const zp of amodPayRows) {
    if (!matchesScope(zp)) continue;
    const y = yearFromDate(zp.paid_at, undefined, zp.campagne_label);
    if (!y) continue;
    const amount = Math.round(Number(zp.amount || 0));
    if (amount <= 0) continue;
    const rec = ensureBucket(y);
    rec.recettesTaxeAmodiationFcfa = addVal(rec.recettesTaxeAmodiationFcfa, amount);
    rec.recettesAmodiationFcfa = addVal(rec.recettesAmodiationFcfa, amount);
    rec.recettesFcfa = addVal(rec.recettesFcfa, amount);
  }

  const liveActivityYears = new Set<number>();
  for (const ha of activityRows) {
    if (!matchesScope(ha)) continue;
    const y = yearFromDate(ha.created_at);
    if (!y) continue;
    const qty = Math.max(1, Math.round(Number(ha.quantity || 1)));
    const rec = ensureBucket(y);
    liveActivityYears.add(y);
    const fam = classifySpeciesFamily(ha.species_name);
    if (fam === 'canards') rec.prelevCanards = addVal(rec.prelevCanards, qty);
    else if (fam === 'columbides') rec.prelevColumbides = addVal(rec.prelevColumbides, qty);
    else if (fam === 'francolins') rec.prelevFrancolins = addVal(rec.prelevFrancolins, qty);
    else if (fam === 'gangas') rec.prelevGangas = addVal(rec.prelevGangas, qty);
    else if (fam === 'phacocheres') rec.prelevPhacocheres = addVal(rec.prelevPhacocheres, qty);
    else if (fam === 'pintades') rec.prelevPintades = addVal(rec.prelevPintades, qty);
    rec.prelevTotal = addVal(rec.prelevTotal, qty);
  }

    // Compléter pour les comptes de niveau régional avec les prélèvements régionaux archivés (Tableau 3) de SA région uniquement
  if (scope.level === 'region' && scope.region) {
    for (const pr of pressureRows) {
      if (!matchesTerritorialValue(pr.region, scope.region)) continue;
      const y = Number(pr.year);
      if (!Number.isInteger(y) || liveActivityYears.has(y)) continue;
      const qty = Math.max(0, Math.round(Number(pr.quantity || 0)));
      if (qty <= 0) continue;
      const rec = ensureBucket(y, String(pr.campaign_label || `${y - 1}-${y}`));
      rec.source = `DEFCCS (${scope.label})`;
      const fam = classifySpeciesFamily(pr.species_name);
      if (fam === 'canards') rec.prelevCanards = addVal(rec.prelevCanards, qty);
      else if (fam === 'columbides') rec.prelevColumbides = addVal(rec.prelevColumbides, qty);
      else if (fam === 'francolins') rec.prelevFrancolins = addVal(rec.prelevFrancolins, qty);
      else if (fam === 'gangas') rec.prelevGangas = addVal(rec.prelevGangas, qty);
      else if (fam === 'phacocheres') rec.prelevPhacocheres = addVal(rec.prelevPhacocheres, qty);
      else if (fam === 'pintades') rec.prelevPintades = addVal(rec.prelevPintades, qty);
      rec.prelevTotal = addVal(rec.prelevTotal, qty);
    }
  }

  // Compléter avec les plans de tir (chasse_plans_de_tir) appartenant STRICTEMENT à cette circonscription
  try {
    const scopePlans = await listShootingPlansForScope(scope);
    for (const sp of scopePlans) {
      const rec = ensureBucket(sp.year, sp.campaignLabel);
      rec.falemeQuota = addVal(rec.falemeQuota, sp.quota);
      rec.falemeExecute = addVal(rec.falemeExecute, sp.executed);
      rec.falemeTauxPct =
        rec.falemeQuota && rec.falemeQuota > 0
          ? Math.round(((rec.falemeExecute ?? 0) / rec.falemeQuota) * 1000) / 10
          : 0;
    }
  } catch {
    // non bloquant
  }

  return Array.from(byYear.values()).sort((a, b) => a.year - b.year);
}

// ============ PLANS DE TIR DYNAMIQUES PAR ZONE ET CAMPAGNE (RELIE AUX QUOTAS ESPECES) ============

export interface ShootingPlanSpeciesItem {
  speciesId?: number | null;
  speciesName: string;
  groupe?: string | null;
  quota: number;
  executed: number;
}

export interface ShootingPlanRecord {
  id: number;
  year: number;
  campaignLabel: string;
  zoneId: number | null;
  zoneName: string;
  zoneType: string;
  region: string | null;
  departement: string | null;
  arrondissement: string | null;
  commune: string | null;
  quota: number;
  executed: number;
  tauxPct: number;
  speciesBreakdown: ShootingPlanSpeciesItem[];
  source: string;
  notes: string | null;
  updatedAt?: string | null;
  isLiveCampaign?: boolean;
  canUnfreezeLive?: boolean;
  campaignStartDate?: string | null;
  campaignEndDate?: string | null;
}

export interface ActiveCampaignMeta {
  id: number;
  year: number;
  campaignLabel: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  notes: string | null;
}

let shootingPlansTableReady = false;

async function ensureShootingPlansTable(): Promise<void> {
  if (shootingPlansTableReady) return;
  await db.execute(
    sql`
    CREATE TABLE IF NOT EXISTS chasse_plans_de_tir (
      id SERIAL PRIMARY KEY,
      year INTEGER NOT NULL,
      campaign_label TEXT NOT NULL,
      zone_id INTEGER,
      zone_name TEXT NOT NULL,
      zone_type TEXT NOT NULL DEFAULT 'zic',
      region TEXT,
      departement TEXT,
      arrondissement TEXT,
      commune TEXT,
      quota INTEGER NOT NULL DEFAULT 0,
      executed INTEGER NOT NULL DEFAULT 0,
      taux_pct NUMERIC(6,2),
      species_breakdown JSONB DEFAULT '[]'::jsonb,
      source TEXT DEFAULT 'DEFCCS',
      notes TEXT,
      updated_by INTEGER,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (year, zone_name)
    )
  ` as any
  );

  // Migration douce et idempotente : si chasse_plans_de_tir est vide mais chasse_archives_historiques
  // possède déjà les données historiques Falémé, on les rattache à la zone ZIC de la Falémé (Kédougou / Saraya).
  const cntRes = extractRows(
    await db
      .execute(sql`SELECT COUNT(*)::int AS cnt FROM chasse_plans_de_tir` as any)
      .catch(() => [{ cnt: 0 }])
  );
  if (Number(cntRes[0]?.cnt || 0) === 0) {
    await ensureChasseArchivesTable();
    const falemeHistory = extractRows(
      await db
        .execute(
          sql`
          SELECT year, campaign_label, faleme_quota, faleme_execute, faleme_taux_pct, source, notes
          FROM chasse_archives_historiques
          WHERE faleme_quota IS NOT NULL OR faleme_execute IS NOT NULL
          ORDER BY year ASC
        ` as any
        )
        .catch(() => [])
    );
    if (falemeHistory.length > 0) {
      const matchedZoneRows = extractRows(
        await db
          .execute(
            sql`
            SELECT id, name, type, region, departement, arrondissement, commune
            FROM zones
            WHERE LOWER(name) LIKE '%falem%'
            LIMIT 1
          ` as any
          )
          .catch(() => [])
      );
      const z = matchedZoneRows[0] || null;
      const zoneId = z?.id ? Number(z.id) : null;
      const zoneName = z?.name ? String(z.name) : 'ZIC de la Falémé';
      const zoneType = z?.type ? String(z.type) : 'zic';
      const region = z?.region ? String(z.region) : 'Kédougou';
      const departement = z?.departement ? String(z.departement) : 'Saraya';
      const arrondissement = z?.arrondissement ? String(z.arrondissement) : null;
      const commune = z?.commune ? String(z.commune) : null;

      for (const row of falemeHistory) {
        const y = Number(row.year);
        const quota = Math.max(0, Math.round(Number(row.faleme_quota ?? 0)));
        const executed = Math.max(0, Math.round(Number(row.faleme_execute ?? 0)));
        const taux =
          row.faleme_taux_pct !== null && row.faleme_taux_pct !== undefined
            ? Number(row.faleme_taux_pct)
            : quota > 0
              ? Math.round((executed / quota) * 1000) / 10
              : 0;
        await db
          .execute(
            sql`
            INSERT INTO chasse_plans_de_tir (
              year, campaign_label, zone_id, zone_name, zone_type,
              region, departement, arrondissement, commune,
              quota, executed, taux_pct, species_breakdown, source, notes
            ) VALUES (
              ${y}, ${String(row.campaign_label || `${y - 1}-${y}`)}, ${zoneId}, ${zoneName}, ${zoneType},
              ${region}, ${departement}, ${arrondissement}, ${commune},
              ${quota}, ${executed}, ${taux}, '[]'::jsonb, ${String(row.source || 'DEFCCS')}, ${row.notes || null}
            )
            ON CONFLICT (year, zone_name) DO NOTHING
          ` as any
          )
          .catch(() => {});
      }
    }
  }
  shootingPlansTableReady = true;
}

function mapShootingPlanRow(r: any): ShootingPlanRecord {
  let breakdown: ShootingPlanSpeciesItem[] = [];
  try {
    const raw = typeof r.species_breakdown === 'string' ? JSON.parse(r.species_breakdown) : r.species_breakdown;
    if (Array.isArray(raw)) {
      breakdown = raw
        .filter((item) => item && typeof item.speciesName === 'string' && item.speciesName.trim())
        .map((item) => ({
          speciesId: item.speciesId !== undefined && item.speciesId !== null ? Number(item.speciesId) : null,
          speciesName: String(item.speciesName).trim(),
          groupe: item.groupe ? String(item.groupe).trim() : null,
          quota: Math.max(0, Math.round(Number(item.quota || 0))),
          executed: Math.max(0, Math.round(Number(item.executed || 0))),
        }));
    }
  } catch {
    breakdown = [];
  }
  const quota = Math.max(0, Math.round(Number(r.quota || 0)));
  const executed = Math.max(0, Math.round(Number(r.executed || 0)));
  const tauxPct =
    r.taux_pct !== null && r.taux_pct !== undefined
      ? Number(r.taux_pct)
      : quota > 0
        ? Math.round((executed / quota) * 1000) / 10
        : 0;
  return {
    id: Number(r.id),
    year: Number(r.year),
    campaignLabel: String(r.campaign_label || `${Number(r.year) - 1}-${Number(r.year)}`),
    zoneId: r.zone_id !== null && r.zone_id !== undefined ? Number(r.zone_id) : null,
    zoneName: String(r.zone_name || ''),
    zoneType: String(r.zone_type || 'zic'),
    region: r.region ? formatTerritorialDisplayName(String(r.region)) : null,
    departement: r.departement ? formatTerritorialDisplayName(String(r.departement)) : null,
    arrondissement: r.arrondissement ? formatTerritorialDisplayName(String(r.arrondissement)) : null,
    commune: r.commune ? formatTerritorialDisplayName(String(r.commune)) : null,
    quota,
    executed,
    tauxPct,
    speciesBreakdown: breakdown,
    source: String(r.source || 'DEFCCS'),
    notes: r.notes ? String(r.notes) : null,
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
  };
}

async function listShootingPlansForScope(scope: ArchiveScopeInfo): Promise<ShootingPlanRecord[]> {
  await ensureShootingPlansTable();
  const rows = extractRows(
    await db
      .execute(sql`SELECT * FROM chasse_plans_de_tir ORDER BY year ASC, zone_name ASC` as any)
      .catch(() => [])
  ).map(mapShootingPlanRow);

  if (scope.isAdmin || scope.level === 'national') return rows;
  if (scope.level === 'none') return [];

  return rows.filter((p) => {
    if (scope.commune) {
      return (
        matchesTerritorialValue(p.commune, scope.commune) &&
        (!scope.region || !p.region || matchesTerritorialValue(p.region, scope.region))
      );
    }
    if (scope.arrondissement) {
      return (
        matchesTerritorialValue(p.arrondissement, scope.arrondissement) &&
        (!scope.region || !p.region || matchesTerritorialValue(p.region, scope.region))
      );
    }
    if (scope.departement) {
      return (
        matchesTerritorialValue(p.departement, scope.departement) &&
        (!scope.region || !p.region || matchesTerritorialValue(p.region, scope.region))
      );
    }
    if (scope.region) {
      return matchesTerritorialValue(p.region, scope.region);
    }
    return false;
  });
}

const shootingPlanCreateSchema = z.object({
  year: z.coerce.number().int().min(1990).max(2100),
  campaignLabel: z.string().trim().min(4).max(32).optional(),
  zoneId: z.coerce.number().int().positive().nullable().optional(),
  zoneName: z.string().trim().min(2).max(140),
  zoneType: z.string().trim().max(40).optional(),
  region: z.string().trim().max(100).nullable().optional(),
  departement: z.string().trim().max(100).nullable().optional(),
  arrondissement: z.string().trim().max(100).nullable().optional(),
  commune: z.string().trim().max(100).nullable().optional(),
  quota: z.coerce.number().int().min(0).max(1_000_000),
  executed: z.coerce.number().int().min(0).max(1_000_000).default(0),
  speciesBreakdown: z
    .array(
      z.object({
        speciesId: z.coerce.number().int().positive().nullable().optional(),
        speciesName: z.string().trim().min(1).max(120),
        groupe: z.string().trim().max(60).nullable().optional(),
        quota: z.coerce.number().int().min(0).max(100_000),
        executed: z.coerce.number().int().min(0).max(100_000).default(0),
      })
    )
    .max(60)
    .optional(),
  source: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(600).nullable().optional(),
});

// GET /api/archives/chasse/shooting-plans - Plans de tir par zone (filtré par circonscription pour non-Admin)
router.get('/chasse/shooting-plans', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const scope = await resolveUserArchiveScope(req, true);
    const [plans, availableZones, arreteSpecies] = await Promise.all([
      listShootingPlansForScope(scope),
      scope.isAdmin
        ? db
            .execute(
              sql`
              SELECT
                z.id,
                z.name,
                z.type,
                COALESCE(NULLIF(TRIM(z.region), ''), r_geo.nom) AS region,
                COALESCE(NULLIF(TRIM(z.departement), ''), d_geo.nom) AS departement,
                z.arrondissement,
                z.commune
              FROM zones z
              LEFT JOIN LATERAL (
                SELECT r.nom
                FROM regions r
                WHERE z.geometry IS NOT NULL
                  AND r.geom IS NOT NULL
                  AND ST_Intersects(
                    r.geom,
                    ST_Transform(ST_PointOnSurface(ST_MakeValid(z.geometry)), ST_SRID(r.geom))
                  )
                LIMIT 1
              ) r_geo ON (z.region IS NULL OR TRIM(z.region) = '')
              LEFT JOIN LATERAL (
                SELECT d.nom
                FROM departements d
                WHERE z.geometry IS NOT NULL
                  AND d.geom IS NOT NULL
                  AND ST_Intersects(
                    d.geom,
                    ST_Transform(ST_PointOnSurface(ST_MakeValid(z.geometry)), ST_SRID(d.geom))
                  )
                LIMIT 1
              ) d_geo ON (z.departement IS NULL OR TRIM(z.departement) = '')
              WHERE COALESCE(z.status, 'active') <> 'deleted'
              ORDER BY CASE WHEN LOWER(z.type) = 'zic' THEN 0 ELSE 1 END, z.name ASC
            ` as any
            )
            .then(extractRows)
            .catch(() =>
              db
                .execute(
                  sql`
                  SELECT id, name, type, region, departement, arrondissement, commune
                  FROM zones
                  WHERE COALESCE(status, 'active') <> 'deleted'
                  ORDER BY CASE WHEN LOWER(type) = 'zic' THEN 0 ELSE 1 END, name ASC
                ` as any
                )
                .then(extractRows)
                .catch(() => [])
            )
        : Promise.resolve([]),
      scope.isAdmin
        ? (async () => {
            const activeCamp = await getActiveHuntingCampaignInfo().catch(() => null);
            if (activeCamp?.startDate && activeCamp?.endDate) {
              return db
                .execute(
                  sql`
                  SELECT e.id, e.nom, e.groupe, e.quota,
                    COALESCE((
                      SELECT SUM(GREATEST(COALESCE(ha.quantity, 1), 1))::int
                      FROM hunting_activities ha
                      WHERE LOWER(TRIM(ha.species_name)) = LOWER(TRIM(e.nom))
                        AND ha.created_at >= ${activeCamp.startDate}::date
                        AND ha.created_at < (${activeCamp.endDate}::date + INTERVAL '1 day')
                    ), 0) AS executed_live
                  FROM especes e
                  WHERE e.quota IS NOT NULL AND e.quota > 0
                  ORDER BY e.nom ASC
                ` as any
                )
                .then(extractRows)
                .catch(() => []);
            }
            return db
              .execute(
                sql`
                SELECT e.id, e.nom, e.groupe, e.quota,
                  COALESCE((
                    SELECT SUM(GREATEST(COALESCE(ha.quantity, 1), 1))::int
                    FROM hunting_activities ha
                    WHERE LOWER(TRIM(ha.species_name)) = LOWER(TRIM(e.nom))
                      AND EXTRACT(YEAR FROM ha.created_at) = EXTRACT(YEAR FROM CURRENT_DATE)
                  ), 0) AS executed_live
                FROM especes e
                WHERE e.quota IS NOT NULL AND e.quota > 0
                ORDER BY e.nom ASC
              ` as any
              )
              .then(extractRows)
              .catch(() => []);
          })()
        : Promise.resolve([]),
    ]);

    const zoneNames = Array.from(new Set(plans.map((p) => p.zoneName))).sort((a, b) => a.localeCompare(b, 'fr'));
    const avgRate =
      plans.length > 0
        ? Math.round((plans.reduce((s, p) => s + p.tauxPct, 0) / plans.length) * 10) / 10
        : 0;

    return res.json({
      hasPlans: plans.length > 0,
      count: plans.length,
      zones: zoneNames,
      avgRatePct: avgRate,
      rows: plans,
      scope: {
        level: scope.level,
        label: scope.label,
        readOnly: scope.readOnly,
      },
      availableZones: availableZones.map((z: any) => ({
        id: Number(z.id),
        name: String(z.name || ''),
        type: String(z.type || 'zic'),
        region: z.region ? formatTerritorialDisplayName(String(z.region)) : null,
        departement: z.departement ? formatTerritorialDisplayName(String(z.departement)) : null,
        arrondissement: z.arrondissement ? formatTerritorialDisplayName(String(z.arrondissement)) : null,
        commune: z.commune ? formatTerritorialDisplayName(String(z.commune)) : null,
      })),
      arreteSpeciesQuotas: arreteSpecies.map((e: any) => ({
        speciesId: Number(e.id),
        speciesName: String(e.nom || ''),
        groupe: e.groupe ? String(e.groupe) : null,
        quota: Math.max(0, Math.round(Number(e.quota || 0))),
        executedLive: Math.max(0, Math.round(Number(e.executed_live || 0))),
      })),
    });
  } catch (error) {
    console.error('Erreur GET /api/archives/chasse/shooting-plans:', error);
    return res.status(500).json({ message: 'Erreur lors du chargement des plans de tir' });
  }
});

// POST /api/archives/chasse/shooting-plans - Créer ou mettre à jour un plan de tir par zone et campagne (Admin uniquement)
router.post('/chasse/shooting-plans', isAuthenticated, isAdmin, async (req: Request, res: Response) => {
  try {
    await ensureShootingPlansTable();
    const parsed = shootingPlanCreateSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        message: parsed.error.issues[0]?.message || 'Données du plan de tir invalides',
      });
    }
    const d = parsed.data;
    const userId = (req as any)?.user?.id ?? null;

    let zoneName = d.zoneName;
    let zoneType = d.zoneType || 'zic';
    let region = d.region ? formatTerritorialDisplayName(d.region) : null;
    let departement = d.departement ? formatTerritorialDisplayName(d.departement) : null;
    let arrondissement = d.arrondissement ? formatTerritorialDisplayName(d.arrondissement) : null;
    let commune = d.commune ? formatTerritorialDisplayName(d.commune) : null;
    let zoneId = d.zoneId ?? null;

    if (zoneId) {
      const zRows = extractRows(
        await db
          .execute(
            sql`
            SELECT
              z.id,
              z.name,
              z.type,
              COALESCE(NULLIF(TRIM(z.region), ''), r_geo.nom) AS region,
              COALESCE(NULLIF(TRIM(z.departement), ''), d_geo.nom) AS departement,
              z.arrondissement,
              z.commune
            FROM zones z
            LEFT JOIN LATERAL (
              SELECT r.nom
              FROM regions r
              WHERE z.geometry IS NOT NULL
                AND r.geom IS NOT NULL
                AND ST_Intersects(
                  r.geom,
                  ST_Transform(ST_PointOnSurface(ST_MakeValid(z.geometry)), ST_SRID(r.geom))
                )
              LIMIT 1
            ) r_geo ON (z.region IS NULL OR TRIM(z.region) = '')
            LEFT JOIN LATERAL (
              SELECT d.nom
              FROM departements d
              WHERE z.geometry IS NOT NULL
                AND d.geom IS NOT NULL
                AND ST_Intersects(
                  d.geom,
                  ST_Transform(ST_PointOnSurface(ST_MakeValid(z.geometry)), ST_SRID(d.geom))
                )
              LIMIT 1
            ) d_geo ON (z.departement IS NULL OR TRIM(z.departement) = '')
            WHERE z.id = ${zoneId}
            LIMIT 1
          ` as any
          )
          .catch(() =>
            db
              .execute(
                sql`SELECT id, name, type, region, departement, arrondissement, commune FROM zones WHERE id = ${zoneId} LIMIT 1` as any
              )
              .catch(() => [])
          )
      );
      if (zRows[0]) {
        zoneName = String(zRows[0].name || zoneName);
        zoneType = String(zRows[0].type || zoneType);
        region = zRows[0].region ? formatTerritorialDisplayName(String(zRows[0].region)) : region;
        departement = zRows[0].departement
          ? formatTerritorialDisplayName(String(zRows[0].departement))
          : departement;
        arrondissement = zRows[0].arrondissement
          ? formatTerritorialDisplayName(String(zRows[0].arrondissement))
          : arrondissement;
        commune = zRows[0].commune ? formatTerritorialDisplayName(String(zRows[0].commune)) : commune;
      }
    }

    const breakdown = (d.speciesBreakdown || []).map((item) => ({
      speciesId: item.speciesId ?? null,
      speciesName: item.speciesName,
      groupe: item.groupe ?? null,
      quota: item.quota,
      executed: item.executed,
    }));

    const finalQuota =
      breakdown.length > 0 && d.quota === 0
        ? breakdown.reduce((s, it) => s + it.quota, 0)
        : d.quota;
    const finalExecuted =
      breakdown.length > 0 && d.executed === 0
        ? breakdown.reduce((s, it) => s + it.executed, 0)
        : d.executed;
    const tauxPct = finalQuota > 0 ? Math.round((finalExecuted / finalQuota) * 1000) / 10 : 0;
    const campaignLabel = d.campaignLabel || `${d.year - 1}-${d.year}`;

    const savedRows = extractRows(
      await db.execute(
        sql`
        INSERT INTO chasse_plans_de_tir (
          year, campaign_label, zone_id, zone_name, zone_type,
          region, departement, arrondissement, commune,
          quota, executed, taux_pct, species_breakdown, source, notes, updated_by, updated_at
        ) VALUES (
          ${d.year}, ${campaignLabel}, ${zoneId}, ${zoneName}, ${zoneType},
          ${region}, ${departement}, ${arrondissement}, ${commune},
          ${finalQuota}, ${finalExecuted}, ${tauxPct}, ${JSON.stringify(breakdown)}::jsonb,
          ${d.source || 'Arrêté annuel / DEFCCS'}, ${d.notes || null}, ${userId}, NOW()
        )
        ON CONFLICT (year, zone_name) DO UPDATE SET
          campaign_label = EXCLUDED.campaign_label,
          zone_id = COALESCE(EXCLUDED.zone_id, chasse_plans_de_tir.zone_id),
          zone_type = EXCLUDED.zone_type,
          region = COALESCE(EXCLUDED.region, chasse_plans_de_tir.region),
          departement = COALESCE(EXCLUDED.departement, chasse_plans_de_tir.departement),
          arrondissement = COALESCE(EXCLUDED.arrondissement, chasse_plans_de_tir.arrondissement),
          commune = COALESCE(EXCLUDED.commune, chasse_plans_de_tir.commune),
          quota = EXCLUDED.quota,
          executed = EXCLUDED.executed,
          taux_pct = EXCLUDED.taux_pct,
          species_breakdown = EXCLUDED.species_breakdown,
          source = EXCLUDED.source,
          notes = EXCLUDED.notes,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()
        RETURNING *
      ` as any
      )
    );

    return res.json({
      success: true,
      row: savedRows[0] ? mapShootingPlanRow(savedRows[0]) : null,
    });
  } catch (error) {
    console.error('Erreur POST /api/archives/chasse/shooting-plans:', error);
    return res.status(500).json({ message: "Erreur lors de l'enregistrement du plan de tir" });
  }
});

// DELETE /api/archives/chasse/shooting-plans/:id - Supprimer un plan de tir (Admin uniquement)
router.delete('/chasse/shooting-plans/:id', isAuthenticated, isAdmin, async (req: Request, res: Response) => {
  try {
    await ensureShootingPlansTable();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'Identifiant invalide' });
    }
    await db.execute(sql`DELETE FROM chasse_plans_de_tir WHERE id = ${id}` as any);
    return res.json({ success: true, deletedId: id });
  } catch (error) {
    console.error('Erreur DELETE /api/archives/chasse/shooting-plans/:id:', error);
    return res.status(500).json({ message: 'Erreur lors de la suppression du plan de tir' });
  }
});

// GET /api/archives/chasse/amodiataires - Bilan et classement des Zones Amodiées par campagne (ou consolidé)
// Cloisonné automatiquement par rôle : Admin/National (tout), Région/Secteur/Superviseur (leur zone), Amodiataire (ses zones uniquement)
router.get('/chasse/amodiataires', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const scope = await resolveUserArchiveScope(req, true);
    const rawYear = req.query.year ? Number(req.query.year) : null;
    const year = rawYear && Number.isInteger(rawYear) && rawYear >= 1990 && rawYear <= 2100 ? rawYear : null;
    const payload = await computeAmodiataireCampaignAnalytics({
      scope: {
        isAdmin: scope.isAdmin,
        level: scope.level,
        region: scope.region,
        departement: scope.departement,
        arrondissement: scope.arrondissement,
        commune: scope.commune,
        amodiataireId: scope.amodiataireId ?? null,
      },
      year,
    });
    return res.json({
      ...payload,
      scope: {
        level: scope.level,
        label: scope.label,
        readOnly: scope.readOnly,
      },
    });
  } catch (error) {
    console.error('Erreur GET /api/archives/chasse/amodiataires:', error);
    return res.status(500).json({ message: 'Erreur lors du chargement du suivi des zones amodiées' });
  }
});

// GET /api/archives/chasse/territorial - Dossiers de campagnes strictement filtrés sur la circonscription du compte connecté (Lecture seule)
router.get('/chasse/territorial', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const scope = await resolveUserArchiveScope(req, true);
    const baseRows = await listTerritorialChasseArchives(scope);
    const { rows, activeCampaign } = await mergeActiveCampaignIntoArchives(baseRows, { ...scope, readOnly: true });
    return res.json(buildArchivesApiPayload(rows, { ...scope, readOnly: true }, activeCampaign));
  } catch (error) {
    console.error('Erreur GET /api/archives/chasse/territorial:', error);
    return res.status(500).json({ message: 'Erreur lors du chargement des archives territoriales' });
  }
});

const freezeLiveBodySchema = z.object({
  reason: z.string().trim().max(500).optional(),
  adminPassword: z.string().min(1, "Le code / mot de passe Administrateur est requis pour confirmer.").max(256),
});

const unfreezeLiveBodySchema = z.object({
  adminPassword: z.string().min(1, "Le code / mot de passe Administrateur est requis pour confirmer.").max(256),
});

// POST /api/archives/chasse/freeze-live - Figer le bilan de la campagne active en archive permanente (Admin uniquement + code)
router.post('/chasse/freeze-live', isAuthenticated, isAdmin, async (req: Request, res: Response) => {
  try {
    const parsedBody = freezeLiveBodySchema.safeParse(req.body || {});
    if (!parsedBody.success) {
      return res.status(400).json({
        message: parsedBody.error.issues[0]?.message || 'Données de confirmation invalides.',
      });
    }
    const verified = await verifyRequestAdminPassword(req, parsedBody.data.adminPassword);
    if (!verified) {
      return res.status(403).json({ message: 'Code / mot de passe Administrateur incorrect.' });
    }
    const activeCampaign = await getActiveHuntingCampaignInfo();
    if (!activeCampaign) {
      return res.status(404).json({ message: 'Aucune campagne active en cours à archiver.' });
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    const isEarlyFreeze = todayIso < activeCampaign.endDate;
    const cleanReason = (parsedBody.data.reason || '').trim();
    if (isEarlyFreeze && cleanReason.length < 3) {
      return res.status(400).json({
        message: `Un motif ou une observation est obligatoire pour figer la campagne avant sa date de fin prévue (${activeCampaign.endDate}).`,
      });
    }

    const userId = (req as any)?.user?.id ?? null;
    const finalNotes = cleanReason || activeCampaign.notes || null;
    const snapshot = await freezeCampaignToArchive(
      {
        year: activeCampaign.campaignLabel,
        startDate: activeCampaign.startDate,
        endDate: activeCampaign.endDate,
        notes: finalNotes,
        sourceOverride: isEarlyFreeze ? 'Figeage anticipé (SCODI)' : 'Clôture campagne SCODI',
      },
      userId
    );
    return res.json({
      success: true,
      archived: snapshot,
      earlyFreeze: isEarlyFreeze,
      message: isEarlyFreeze
        ? `Campagne ${snapshot.campaignLabel} figée par anticipation (motif enregistré).`
        : `Campagne ${snapshot.campaignLabel} figée dans les archives historiques.`,
    });
  } catch (error) {
    console.error('Erreur POST /api/archives/chasse/freeze-live:', error);
    return res.status(500).json({ message: "Erreur lors de l'archivage de la campagne en cours" });
  }
});

// POST /api/archives/chasse/unfreeze-live - Défiger une campagne active figée par erreur ou anticipativement (Admin uniquement + code)
router.post('/chasse/unfreeze-live', isAuthenticated, isAdmin, async (req: Request, res: Response) => {
  try {
    await ensureChasseArchivesTable();
    const parsedBody = unfreezeLiveBodySchema.safeParse(req.body || {});
    if (!parsedBody.success) {
      return res.status(400).json({
        message: parsedBody.error.issues[0]?.message || 'Le code / mot de passe Administrateur est requis.',
      });
    }
    const verified = await verifyRequestAdminPassword(req, parsedBody.data.adminPassword);
    if (!verified) {
      return res.status(403).json({ message: 'Code / mot de passe Administrateur incorrect.' });
    }
    const activeCampaign = await getActiveHuntingCampaignInfo();
    if (!activeCampaign) {
      return res.status(404).json({ message: 'Aucune campagne active en cours à défiger.' });
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    if (todayIso > activeCampaign.endDate) {
      return res.status(400).json({
        message: `La date de fin de la campagne (${activeCampaign.endDate}) est dépassée. Prolongez la date de fin dans Paramètres -> Campagne pour reprendre le mode Live.`,
      });
    }
    const existingRows = extractRows(
      await db.execute(
        sql`SELECT year, source FROM chasse_archives_historiques WHERE year = ${activeCampaign.year} LIMIT 1` as any
      )
    );
    if (!existingRows[0]) {
      return res.json({
        success: true,
        year: activeCampaign.year,
        campaignLabel: activeCampaign.campaignLabel,
        message: `La campagne ${activeCampaign.campaignLabel} est déjà en mode En cours (Live).`,
      });
    }
    if (isDefccsProtectedSource(existingRows[0].source)) {
      return res.status(403).json({
        message: 'Une archive historique officielle DEFCCS ne peut pas être défigée en mode Live.',
      });
    }
    await db.execute(
      sql`DELETE FROM chasse_archives_historiques WHERE year = ${activeCampaign.year}` as any
    );
    await deleteAmodiataireCampaignSnapshot(activeCampaign.year).catch(() => {});
    return res.json({
      success: true,
      year: activeCampaign.year,
      campaignLabel: activeCampaign.campaignLabel,
      message: `Campagne ${activeCampaign.campaignLabel} défigée : le dossier reprend son alimentation en direct (Live).`,
    });
  } catch (error) {
    console.error('Erreur POST /api/archives/chasse/unfreeze-live:', error);
    return res.status(500).json({ message: 'Erreur lors du défigeage de la campagne' });
  }
});

// GET /api/archives/chasse - Lire toutes les archives historiques cynégétiques + dossier live de la campagne active
router.get('/chasse', isAuthenticated, async (req: Request, res: Response) => {
  try {
    const scope = await resolveUserArchiveScope(req, false);
    const baseRows = scope.isAdmin ? await listChasseArchives() : await listTerritorialChasseArchives(scope);
    const { rows, activeCampaign } = await mergeActiveCampaignIntoArchives(baseRows, scope);
    return res.json(buildArchivesApiPayload(rows, scope, activeCampaign));
  } catch (error) {
    console.error('Erreur GET /api/archives/chasse:', error);
    return res.status(500).json({ message: 'Erreur lors du chargement des archives cynégétiques' });
  }
});

// POST /api/archives/chasse/parse-file - Prévisualiser un fichier CSV ou Excel (.xlsx) sans modifier la base
router.post(
  '/chasse/parse-file',
  isAuthenticated,
  isAdmin,
  upload.single('file'),
  async (req: Request, res: Response) => {
    try {
      const file = (req as any).file as Express.Multer.File | undefined;
      if (!file || !file.buffer) {
        return res.status(400).json({ message: 'Aucun fichier fourni (formats acceptés : .xlsx, .csv)' });
      }
      const filename = file.originalname || 'import.csv';
      if (!/\.(xlsx|csv|txt)$/i.test(filename)) {
        return res.status(400).json({
          message: 'Format non supporté. Veuillez téléverser un fichier Excel (.xlsx) ou CSV (.csv).',
        });
      }

      const parsed = parseArchiveSpreadsheet(file.buffer, filename);
      if (parsed.rows.length === 0) {
        return res.status(422).json({
          message:
            'Aucune ligne annuelle valide détectée. Vérifiez que le fichier contient une colonne "Année" ou "Campagne" (ex: 2024-2025).',
          warnings: parsed.warnings,
          sheetNames: parsed.sheetNames,
        });
      }

      return res.json(parsed);
    } catch (error: any) {
      console.error('Erreur POST /api/archives/chasse/parse-file:', error);
      return res.status(400).json({
        message: error?.message || 'Impossible de lire ce fichier CSV/Excel.',
      });
    }
  }
);

async function upsertArchiveRow(row: ChasseArchiveRecord, mode: 'merge' | 'replace', userId: number | null) {
  const linesJson = JSON.stringify(normalizeRevenueLines(row.recettesLignes));
  if (mode === 'replace') {
    await db.execute(sql`
      INSERT INTO chasse_archives_historiques (
        year, campaign_label,
        hunters_touristes, hunters_residents_coutumiers, hunters_total,
        permits_touristes, permits_residents, permits_coutumiers, permits_total,
        prelev_canards, prelev_columbides, prelev_francolins, prelev_gangas, prelev_phacocheres, prelev_pintades, prelev_total,
        faleme_quota, faleme_execute, faleme_taux_pct,
        recettes_permis_fcfa, recettes_permis_petite_chasse_fcfa, recettes_permis_gibier_eau_fcfa, recettes_permis_grande_chasse_fcfa,
        recettes_taxes_abattage_fcfa,
        recettes_amodiation_fcfa, recettes_licence_amodiation_fcfa, recettes_taxe_amodiation_fcfa, recettes_autres_redevances_fcfa,
        recettes_contentieux_fcfa, recettes_lignes_json,
        recettes_fcfa, source, notes, updated_by, updated_at
      ) VALUES (
        ${row.year}, ${row.campaignLabel},
        ${row.huntersTouristes}, ${row.huntersResidentsCoutumiers}, ${row.huntersTotal},
        ${row.permitsTouristes}, ${row.permitsResidents}, ${row.permitsCoutumiers}, ${row.permitsTotal},
        ${row.prelevCanards}, ${row.prelevColumbides}, ${row.prelevFrancolins}, ${row.prelevGangas}, ${row.prelevPhacocheres}, ${row.prelevPintades}, ${row.prelevTotal},
        ${row.falemeQuota}, ${row.falemeExecute}, ${row.falemeTauxPct},
        ${row.recettesPermisFcfa ?? null}, ${row.recettesPermisPetiteChasseFcfa ?? null}, ${row.recettesPermisGibierEauFcfa ?? null}, ${row.recettesPermisGrandeChasseFcfa ?? null},
        ${row.recettesTaxesAbattageFcfa ?? null},
        ${row.recettesAmodiationFcfa ?? null}, ${row.recettesLicenceAmodiationFcfa ?? null}, ${row.recettesTaxeAmodiationFcfa ?? null}, ${row.recettesAutresRedevancesFcfa ?? null},
        ${row.recettesContentieuxFcfa ?? null}, ${linesJson}::jsonb,
        ${row.recettesFcfa}, ${row.source}, ${row.notes}, ${userId}, NOW()
      )
      ON CONFLICT (year) DO UPDATE SET
        campaign_label = EXCLUDED.campaign_label,
        hunters_touristes = EXCLUDED.hunters_touristes,
        hunters_residents_coutumiers = EXCLUDED.hunters_residents_coutumiers,
        hunters_total = EXCLUDED.hunters_total,
        permits_touristes = EXCLUDED.permits_touristes,
        permits_residents = EXCLUDED.permits_residents,
        permits_coutumiers = EXCLUDED.permits_coutumiers,
        permits_total = EXCLUDED.permits_total,
        prelev_canards = EXCLUDED.prelev_canards,
        prelev_columbides = EXCLUDED.prelev_columbides,
        prelev_francolins = EXCLUDED.prelev_francolins,
        prelev_gangas = EXCLUDED.prelev_gangas,
        prelev_phacocheres = EXCLUDED.prelev_phacocheres,
        prelev_pintades = EXCLUDED.prelev_pintades,
        prelev_total = EXCLUDED.prelev_total,
        faleme_quota = EXCLUDED.faleme_quota,
        faleme_execute = EXCLUDED.faleme_execute,
        faleme_taux_pct = EXCLUDED.faleme_taux_pct,
        recettes_permis_fcfa = EXCLUDED.recettes_permis_fcfa,
        recettes_permis_petite_chasse_fcfa = EXCLUDED.recettes_permis_petite_chasse_fcfa,
        recettes_permis_gibier_eau_fcfa = EXCLUDED.recettes_permis_gibier_eau_fcfa,
        recettes_permis_grande_chasse_fcfa = EXCLUDED.recettes_permis_grande_chasse_fcfa,
        recettes_taxes_abattage_fcfa = EXCLUDED.recettes_taxes_abattage_fcfa,
        recettes_amodiation_fcfa = EXCLUDED.recettes_amodiation_fcfa,
        recettes_licence_amodiation_fcfa = EXCLUDED.recettes_licence_amodiation_fcfa,
        recettes_taxe_amodiation_fcfa = EXCLUDED.recettes_taxe_amodiation_fcfa,
        recettes_autres_redevances_fcfa = EXCLUDED.recettes_autres_redevances_fcfa,
        recettes_contentieux_fcfa = EXCLUDED.recettes_contentieux_fcfa,
        recettes_lignes_json = EXCLUDED.recettes_lignes_json,
        recettes_fcfa = EXCLUDED.recettes_fcfa,
        source = EXCLUDED.source,
        notes = EXCLUDED.notes,
        updated_by = EXCLUDED.updated_by,
        updated_at = NOW()
    ` as any);
  } else {
    // Mode fusion intelligente : les cellules vides (NULL) d'un import partiel ne détruisent jamais les autres colonnes déjà archivées
    await db.execute(sql`
      INSERT INTO chasse_archives_historiques (
        year, campaign_label,
        hunters_touristes, hunters_residents_coutumiers, hunters_total,
        permits_touristes, permits_residents, permits_coutumiers, permits_total,
        prelev_canards, prelev_columbides, prelev_francolins, prelev_gangas, prelev_phacocheres, prelev_pintades, prelev_total,
        faleme_quota, faleme_execute, faleme_taux_pct,
        recettes_permis_fcfa, recettes_permis_petite_chasse_fcfa, recettes_permis_gibier_eau_fcfa, recettes_permis_grande_chasse_fcfa,
        recettes_taxes_abattage_fcfa,
        recettes_amodiation_fcfa, recettes_licence_amodiation_fcfa, recettes_taxe_amodiation_fcfa, recettes_autres_redevances_fcfa,
        recettes_contentieux_fcfa, recettes_lignes_json,
        recettes_fcfa, source, notes, updated_by, updated_at
      ) VALUES (
        ${row.year}, ${row.campaignLabel},
        ${row.huntersTouristes}, ${row.huntersResidentsCoutumiers}, ${row.huntersTotal},
        ${row.permitsTouristes}, ${row.permitsResidents}, ${row.permitsCoutumiers}, ${row.permitsTotal},
        ${row.prelevCanards}, ${row.prelevColumbides}, ${row.prelevFrancolins}, ${row.prelevGangas}, ${row.prelevPhacocheres}, ${row.prelevPintades}, ${row.prelevTotal},
        ${row.falemeQuota}, ${row.falemeExecute}, ${row.falemeTauxPct},
        ${row.recettesPermisFcfa ?? null}, ${row.recettesPermisPetiteChasseFcfa ?? null}, ${row.recettesPermisGibierEauFcfa ?? null}, ${row.recettesPermisGrandeChasseFcfa ?? null},
        ${row.recettesTaxesAbattageFcfa ?? null},
        ${row.recettesAmodiationFcfa ?? null}, ${row.recettesLicenceAmodiationFcfa ?? null}, ${row.recettesTaxeAmodiationFcfa ?? null}, ${row.recettesAutresRedevancesFcfa ?? null},
        ${row.recettesContentieuxFcfa ?? null}, ${linesJson}::jsonb,
        ${row.recettesFcfa}, ${row.source}, ${row.notes}, ${userId}, NOW()
      )
      ON CONFLICT (year) DO UPDATE SET
        campaign_label = COALESCE(NULLIF(EXCLUDED.campaign_label, ''), chasse_archives_historiques.campaign_label),
        hunters_touristes = COALESCE(EXCLUDED.hunters_touristes, chasse_archives_historiques.hunters_touristes),
        hunters_residents_coutumiers = COALESCE(EXCLUDED.hunters_residents_coutumiers, chasse_archives_historiques.hunters_residents_coutumiers),
        hunters_total = COALESCE(EXCLUDED.hunters_total, chasse_archives_historiques.hunters_total),
        permits_touristes = COALESCE(EXCLUDED.permits_touristes, chasse_archives_historiques.permits_touristes),
        permits_residents = COALESCE(EXCLUDED.permits_residents, chasse_archives_historiques.permits_residents),
        permits_coutumiers = COALESCE(EXCLUDED.permits_coutumiers, chasse_archives_historiques.permits_coutumiers),
        permits_total = COALESCE(EXCLUDED.permits_total, chasse_archives_historiques.permits_total),
        prelev_canards = COALESCE(EXCLUDED.prelev_canards, chasse_archives_historiques.prelev_canards),
        prelev_columbides = COALESCE(EXCLUDED.prelev_columbides, chasse_archives_historiques.prelev_columbides),
        prelev_francolins = COALESCE(EXCLUDED.prelev_francolins, chasse_archives_historiques.prelev_francolins),
        prelev_gangas = COALESCE(EXCLUDED.prelev_gangas, chasse_archives_historiques.prelev_gangas),
        prelev_phacocheres = COALESCE(EXCLUDED.prelev_phacocheres, chasse_archives_historiques.prelev_phacocheres),
        prelev_pintades = COALESCE(EXCLUDED.prelev_pintades, chasse_archives_historiques.prelev_pintades),
        prelev_total = COALESCE(EXCLUDED.prelev_total, chasse_archives_historiques.prelev_total),
        faleme_quota = COALESCE(EXCLUDED.faleme_quota, chasse_archives_historiques.faleme_quota),
        faleme_execute = COALESCE(EXCLUDED.faleme_execute, chasse_archives_historiques.faleme_execute),
        faleme_taux_pct = COALESCE(EXCLUDED.faleme_taux_pct, chasse_archives_historiques.faleme_taux_pct),
        recettes_permis_fcfa = COALESCE(EXCLUDED.recettes_permis_fcfa, chasse_archives_historiques.recettes_permis_fcfa),
        recettes_permis_petite_chasse_fcfa = COALESCE(EXCLUDED.recettes_permis_petite_chasse_fcfa, chasse_archives_historiques.recettes_permis_petite_chasse_fcfa),
        recettes_permis_gibier_eau_fcfa = COALESCE(EXCLUDED.recettes_permis_gibier_eau_fcfa, chasse_archives_historiques.recettes_permis_gibier_eau_fcfa),
        recettes_permis_grande_chasse_fcfa = COALESCE(EXCLUDED.recettes_permis_grande_chasse_fcfa, chasse_archives_historiques.recettes_permis_grande_chasse_fcfa),
        recettes_taxes_abattage_fcfa = COALESCE(EXCLUDED.recettes_taxes_abattage_fcfa, chasse_archives_historiques.recettes_taxes_abattage_fcfa),
        recettes_amodiation_fcfa = COALESCE(EXCLUDED.recettes_amodiation_fcfa, chasse_archives_historiques.recettes_amodiation_fcfa),
        recettes_licence_amodiation_fcfa = COALESCE(EXCLUDED.recettes_licence_amodiation_fcfa, chasse_archives_historiques.recettes_licence_amodiation_fcfa),
        recettes_taxe_amodiation_fcfa = COALESCE(EXCLUDED.recettes_taxe_amodiation_fcfa, chasse_archives_historiques.recettes_taxe_amodiation_fcfa),
        recettes_autres_redevances_fcfa = COALESCE(EXCLUDED.recettes_autres_redevances_fcfa, chasse_archives_historiques.recettes_autres_redevances_fcfa),
        recettes_contentieux_fcfa = COALESCE(EXCLUDED.recettes_contentieux_fcfa, chasse_archives_historiques.recettes_contentieux_fcfa),
        recettes_lignes_json = CASE
          WHEN jsonb_array_length(EXCLUDED.recettes_lignes_json) > 0
          THEN EXCLUDED.recettes_lignes_json
          ELSE chasse_archives_historiques.recettes_lignes_json
        END,
        recettes_fcfa = COALESCE(EXCLUDED.recettes_fcfa, chasse_archives_historiques.recettes_fcfa),
        source = COALESCE(NULLIF(EXCLUDED.source, ''), chasse_archives_historiques.source),
        notes = COALESCE(EXCLUDED.notes, chasse_archives_historiques.notes),
        updated_by = EXCLUDED.updated_by,
        updated_at = NOW()
    ` as any);
  }
}

// POST /api/archives/chasse/import - Enregistrer un lot de lignes validées (CSV/Excel)
router.post('/chasse/import', isAuthenticated, isAdmin, async (req: Request, res: Response) => {
  try {
    await ensureChasseArchivesTable();
    const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const mode: 'merge' | 'replace' = req.body?.mode === 'replace' ? 'replace' : 'merge';
    if (rawRows.length === 0) {
      return res.status(400).json({ message: 'Aucune ligne à importer.' });
    }

    const userId = Number((req.user as any)?.id) || null;
    const existingRes = await db.execute(sql`SELECT year FROM chasse_archives_historiques` as any);
    const existingYears = new Set<number>(extractRows(existingRes).map((r) => Number(r.year)));

    let inserted = 0;
    let updated = 0;
    let skipped = 0;

    for (const raw of rawRows) {
      const normalized = normalizeInputRow(raw);
      if (!normalized) {
        skipped++;
        continue;
      }
      await upsertArchiveRow(normalized, mode, userId);
      if (existingYears.has(normalized.year)) {
        updated++;
      } else {
        existingYears.add(normalized.year);
        inserted++;
      }
    }

    return res.json({
      success: true,
      inserted,
      updated,
      skipped,
      total: inserted + updated,
    });
  } catch (error) {
    console.error('Erreur POST /api/archives/chasse/import:', error);
    return res.status(500).json({ message: 'Erreur lors de l\'import des archives cynégétiques' });
  }
});

// POST /api/archives/chasse/seed-official - Charger le référentiel officiel DEFCCS 2014-2026 (+ Tableau 3 Régions x Espèces)
router.post('/chasse/seed-official', isAuthenticated, isAdmin, async (req: Request, res: Response) => {
  try {
    await ensureChasseArchivesTable();
    await ensurePressureArchivesTable();
    const userId = Number((req.user as any)?.id) || null;
    const mode: 'merge' | 'replace' = req.body?.mode === 'replace' ? 'replace' : 'merge';

    for (const row of OFFICIAL_DEFCCS_ARCHIVES) {
      await upsertArchiveRow(row, mode, userId);
    }
    for (const pr of OFFICIAL_DEFCCS_PRESSURE_ARCHIVES) {
      await upsertPressureArchiveRow(pr, userId);
    }

    const rows = await listChasseArchives();
    return res.json({
      success: true,
      loaded: OFFICIAL_DEFCCS_ARCHIVES.length,
      pressureLoaded: OFFICIAL_DEFCCS_PRESSURE_ARCHIVES.length,
      total: rows.length,
    });
  } catch (error) {
    console.error('Erreur POST /api/archives/chasse/seed-official:', error);
    return res.status(500).json({ message: 'Erreur lors du chargement des données officielles DEFCCS' });
  }
});

let ensurePressurePromise: Promise<void> | null = null;

export function ensurePressureArchivesTable(): Promise<void> {
  if (!ensurePressurePromise) {
    ensurePressurePromise = db
      .execute(sql`
        CREATE TABLE IF NOT EXISTS chasse_archives_pression_regionale (
          id SERIAL PRIMARY KEY,
          year INTEGER NOT NULL,
          campaign_label TEXT NOT NULL,
          region TEXT NOT NULL,
          species_name TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'petite_chasse',
          quantity INTEGER NOT NULL DEFAULT 0,
          source TEXT DEFAULT 'DEFCCS',
          updated_by INTEGER,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (year, region, species_name)
        )
      ` as any)
      .then(() => undefined)
      .catch((err) => {
        ensurePressurePromise = null;
        throw err;
      });
  }
  return ensurePressurePromise;
}

async function upsertPressureArchiveRow(row: PressureArchiveRowInput, userId: number | null) {
  await db.execute(sql`
    INSERT INTO chasse_archives_pression_regionale (
      year, campaign_label, region, species_name, category, quantity, source, updated_by, updated_at
    ) VALUES (
      ${row.year}, ${row.campaignLabel}, ${row.region}, ${row.speciesName},
      ${row.category}, ${row.quantity}, ${row.source || 'DEFCCS'}, ${userId}, NOW()
    )
    ON CONFLICT (year, region, species_name) DO UPDATE SET
      campaign_label = EXCLUDED.campaign_label,
      category = EXCLUDED.category,
      quantity = EXCLUDED.quantity,
      source = EXCLUDED.source,
      updated_by = EXCLUDED.updated_by,
      updated_at = NOW()
  ` as any);
}

// GET /api/archives/chasse/pressure - Lire les archives de pression régionale (Tableau 3) + campagnes live
router.get('/chasse/pressure', isAuthenticated, async (req: Request, res: Response) => {
  try {
    await ensurePressureArchivesTable();
    await ensureChasseArchivesTable();

    // Auto-synchronisation douce : si les archives DEFCCS 2014-2026 sont déjà chargées dans
    // chasse_archives_historiques mais que la nouvelle table chasse_archives_pression_regionale
    // est encore vide, on hydrate automatiquement les Tableaux 3 officiels (2023-2024 et 2025-2026).
    const existingPressureCntRes = await db
      .execute(sql`SELECT COUNT(*)::int AS cnt FROM chasse_archives_pression_regionale` as any)
      .then(extractRows)
      .catch(() => [{ cnt: 0 }]);
    const existingPressureCnt = Number(existingPressureCntRes[0]?.cnt || 0);
    if (existingPressureCnt === 0) {
      const defccsMainCntRes = await db
        .execute(
          sql`SELECT COUNT(*)::int AS cnt FROM chasse_archives_historiques WHERE COALESCE(source, '') ILIKE '%DEFCCS%'` as any
        )
        .then(extractRows)
        .catch(() => [{ cnt: 0 }]);
      if (Number(defccsMainCntRes[0]?.cnt || 0) > 0) {
        for (const pr of OFFICIAL_DEFCCS_PRESSURE_ARCHIVES) {
          await upsertPressureArchiveRow(pr, null);
        }
      }
    }
    const userScope = await resolveUserArchiveScope(req, true);
    const rawRegion = userScope.isAdmin
      ? String(req.query.region || '').trim()
      : String(userScope.region || '').trim();
    const normStr = (s: any) =>
      String(s || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '');
    const targetRegionNorm =
      rawRegion && normStr(rawRegion) !== 'toutes' && normStr(rawRegion) !== 'all' && normStr(rawRegion) !== 'national'
        ? normStr(rawRegion)
        : '';

    const [archivedRes, liveRes, pressureCampaigns] = await Promise.all([
      db.execute(sql`
        SELECT year, campaign_label, region, species_name, category, quantity, source
        FROM chasse_archives_pression_regionale
        WHERE quantity > 0
        ORDER BY year DESC, quantity DESC
      ` as any).then(extractRows).catch(() => []),
      db.execute(sql`
        SELECT
          ha.created_at AS created_at,
          COALESCE(NULLIF(TRIM(ha.region), ''), NULLIF(TRIM(hu.region), ''), 'DEFCCS') AS region,
          COALESCE(NULLIF(TRIM(ha.departement), ''), NULLIF(TRIM(hu.departement), '')) AS departement,
          ha.arrondissement,
          ha.commune,
          COALESCE(NULLIF(TRIM(ha.species_name), ''), 'Non précisée') AS species_name,
          COALESCE(NULLIF(TRIM(es.groupe), ''), NULLIF(TRIM(p.type), ''), 'petite_chasse') AS category,
          GREATEST(COALESCE(ha.quantity, 1), 1)::int AS quantity
        FROM hunting_activities ha
        LEFT JOIN hunters hu ON hu.id = ha.hunter_id
        LEFT JOIN permits p ON p.id = ha.permit_id
        LEFT JOIN especes es ON LOWER(TRIM(es.nom)) = LOWER(TRIM(ha.species_name))
        WHERE ha.created_at IS NOT NULL
      ` as any).then(extractRows).catch((err: any) => {
        console.warn('[ARCHIVES-PRESSION] Erreur SQL hunting_activities:', err?.message || err);
        return [];
      }),
      db.execute(sql`
        SELECT year, start_date, end_date, is_active
        FROM hunting_campaigns
        WHERE start_date IS NOT NULL AND end_date IS NOT NULL
        ORDER BY is_active DESC, start_date DESC, id DESC
      ` as any).then(extractRows).catch(() => []),
    ]);

    const pressureCampaignWindows = (pressureCampaigns || [])
      .map((c: any) => {
        const s = c.start_date ? String(c.start_date).slice(0, 10) : '';
        const e = c.end_date ? String(c.end_date).slice(0, 10) : '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) return null;
        const parsed = parseCampaignYearAndLabel(c.year, s, e);
        return { year: parsed.year, campaignLabel: parsed.campaignLabel, startDate: s, endDate: e };
      })
      .filter(Boolean) as Array<{ year: number; campaignLabel: string; startDate: string; endDate: string }>;

    const resolvePressureCampaignYear = (raw: unknown): { year: number; label: string } => {
      const d = raw ? new Date(raw as any) : null;
      const iso = d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : '';
      if (iso) {
        const matched = pressureCampaignWindows.find((c) => iso >= c.startDate && iso <= c.endDate);
        if (matched) return { year: matched.year, label: `${matched.campaignLabel} (Live)` };
        const y = Number(iso.slice(0, 4));
        const m = Number(iso.slice(5, 7));
        const cy = m >= 10 ? y + 1 : y;
        return { year: cy, label: `${cy - 1}-${cy} (Live)` };
      }
      const cy = new Date().getFullYear();
      return { year: cy, label: `${cy - 1}-${cy} (Live)` };
    };

    const normCat = (c: string): 'petite_chasse' | 'gibier_eau' | 'grande_chasse' => {
      const n = normStr(c);
      if (n.includes('eau') || n.includes('water')) return 'gibier_eau';
      if (n.includes('grande')) return 'grande_chasse';
      return 'petite_chasse';
    };

    const matchesReg = (reg: string) => {
      if (!userScope.isAdmin && userScope.level === 'none') return false;
      if (!targetRegionNorm) return userScope.isAdmin || userScope.level === 'national';
      const rn = normStr(reg);
      return Boolean(rn && (rn === targetRegionNorm || rn.includes(targetRegionNorm) || targetRegionNorm.includes(rn)));
    };

    const matchesLiveSubScope = (r: any) => {
      if (userScope.isAdmin || userScope.level === 'national' || userScope.level === 'region') return true;
      if (userScope.commune) return matchesTerritorialValue(r.commune, userScope.commune);
      if (userScope.arrondissement) return matchesTerritorialValue(r.arrondissement, userScope.arrondissement);
      if (userScope.departement) return matchesTerritorialValue(r.departement, userScope.departement);
      return false;
    };

    // Les Tableaux 3 DEFCCS sont agrégés par région : visibles par Admin/National et niveau Régional uniquement
    const archivedRows =
      !userScope.isAdmin && !['national', 'region'].includes(userScope.level)
        ? []
        : archivedRes
            .filter((r) => matchesReg(r.region))
            .map((r) => ({
              year: Number(r.year),
              campaignLabel: String(r.campaign_label || `${Number(r.year) - 1}-${Number(r.year)}`),
              region: String(r.region || 'DEFCCS').toUpperCase(),
              speciesName: String(r.species_name || 'Non précisée'),
              category: normCat(r.category),
              quantity: Number(r.quantity || 0),
              source: 'archive' as const,
            }));

    const liveGrouped = new Map<
      string,
      {
        year: number;
        campaignLabel: string;
        region: string;
        speciesName: string;
        category: 'petite_chasse' | 'gibier_eau' | 'grande_chasse';
        quantity: number;
        source: 'live';
      }
    >();
    for (const r of liveRes) {
      if (!matchesReg(r.region) || !matchesLiveSubScope(r) || Number(r.quantity || 0) <= 0) continue;
      const camp = resolvePressureCampaignYear(r.created_at);
      const regUpper = String(r.region || 'DEFCCS').toUpperCase();
      const spName = String(r.species_name || 'Non précisée');
      const cat = normCat(r.category);
      const k = `${camp.year}|${regUpper}|${spName.toLowerCase()}|${cat}`;
      const prev = liveGrouped.get(k);
      if (prev) {
        prev.quantity += Number(r.quantity || 0);
      } else {
        liveGrouped.set(k, {
          year: camp.year,
          campaignLabel: camp.label,
          region: regUpper,
          speciesName: spName,
          category: cat,
          quantity: Number(r.quantity || 0),
          source: 'live',
        });
      }
    }
    const liveRows = Array.from(liveGrouped.values());

    const yearMetaMap = new Map<number, { year: number; campaignLabel: string; total: number; regionsCount: number; speciesCount: number }>();
    const regSets = new Map<number, Set<string>>();
    const spSets = new Map<number, Set<string>>();
    for (const r of archivedRows) {
      const prev = yearMetaMap.get(r.year) || {
        year: r.year,
        campaignLabel: r.campaignLabel,
        total: 0,
        regionsCount: 0,
        speciesCount: 0,
      };
      prev.total += r.quantity;
      if (!regSets.has(r.year)) regSets.set(r.year, new Set());
      if (!spSets.has(r.year)) spSets.set(r.year, new Set());
      regSets.get(r.year)!.add(r.region);
      spSets.get(r.year)!.add(r.speciesName.toLowerCase());
      prev.regionsCount = regSets.get(r.year)!.size;
      prev.speciesCount = spSets.get(r.year)!.size;
      yearMetaMap.set(r.year, prev);
    }

    const archivedYears = Array.from(yearMetaMap.values()).sort((a, b) => a.year - b.year);

    return res.json({
      archivedYears,
      archivedRows,
      liveRows,
      hasArchivedPressure: archivedRows.length > 0,
    });
  } catch (error) {
    console.error('Erreur GET /api/archives/chasse/pressure:', error);
    return res.status(500).json({ message: 'Erreur lors du chargement du suivi cynégétique archivé' });
  }
});

// POST /api/archives/chasse/pressure/parse-file - Prévisualiser un import Tableau 3 (CSV ou Excel)
router.post(
  '/chasse/pressure/parse-file',
  isAuthenticated,
  isAdmin,
  upload.single('file'),
  async (req: Request, res: Response) => {
    try {
      const file = (req as any).file as Express.Multer.File | undefined;
      if (!file || !file.buffer) {
        return res.status(400).json({ message: 'Aucun fichier fourni (formats acceptés : .xlsx, .csv)' });
      }
      const defaultYear = req.body?.year ? Number(req.body.year) : undefined;
      const parsed = parsePressureSpreadsheet(file.buffer, file.originalname || 'pression.csv', defaultYear);
      if (parsed.rows.length === 0) {
        return res.status(422).json({
          message:
            'Aucune donnée Région × Espèce détectée. Utilisez le modèle Excel/CSV (Année, Région, Espèce, Catégorie, Quantité) ou un Tableau 3 DEFCCS.',
          warnings: parsed.warnings,
        });
      }
      return res.json(parsed);
    } catch (error: any) {
      console.error('Erreur POST /api/archives/chasse/pressure/parse-file:', error);
      return res.status(400).json({ message: error?.message || 'Impossible de lire ce fichier.' });
    }
  }
);

// POST /api/archives/chasse/pressure/import - Enregistrer les lignes Régions × Espèces archivées
router.post('/chasse/pressure/import', isAuthenticated, isAdmin, async (req: Request, res: Response) => {
  try {
    await ensurePressureArchivesTable();
    const rawRows = Array.isArray(req.body?.rows) ? (req.body.rows as ParsedPressureRow[]) : [];
    const replaceYear = Boolean(req.body?.replaceYear);
    if (rawRows.length === 0) {
      return res.status(400).json({ message: 'Aucune ligne à importer.' });
    }

    const userId = Number((req.user as any)?.id) || null;
    if (replaceYear) {
      const years = Array.from(new Set(rawRows.map((r) => Number(r.year)).filter((y) => Number.isInteger(y))));
      for (const y of years) {
        await db.execute(sql`DELETE FROM chasse_archives_pression_regionale WHERE year = ${y}` as any);
      }
    }

    let saved = 0;
    for (const r of rawRows) {
      const year = Number(r.year);
      const quantity = Math.round(Number(r.quantity || 0));
      const region = String(r.region || '').trim().toUpperCase();
      const speciesName = String(r.speciesName || '').trim();
      if (!Number.isInteger(year) || !region || !speciesName || quantity <= 0) continue;
      const category: 'petite_chasse' | 'gibier_eau' | 'grande_chasse' =
        r.category === 'gibier_eau' || r.category === 'grande_chasse' ? r.category : 'petite_chasse';
      await upsertPressureArchiveRow(
        {
          year,
          campaignLabel: String(r.campaignLabel || `${year - 1}-${year}`).trim(),
          region,
          speciesName,
          category,
          quantity,
          source: r.source || 'Import Admin',
        },
        userId
      );
      saved++;
    }

    return res.json({ success: true, saved });
  } catch (error) {
    console.error('Erreur POST /api/archives/chasse/pressure/import:', error);
    return res.status(500).json({ message: 'Erreur lors de l\'import du suivi régional' });
  }
});

// DELETE /api/archives/chasse/pressure/:year - Supprimer les archives de pression régionale d'une année
router.delete('/chasse/pressure/:year', isAuthenticated, isAdmin, async (req: Request, res: Response) => {
  try {
    await ensurePressureArchivesTable();
    const yearParam = Number(req.params.year);
    if (!Number.isInteger(yearParam)) {
      return res.status(400).json({ message: 'Année invalide.' });
    }
    await db.execute(sql`DELETE FROM chasse_archives_pression_regionale WHERE year = ${yearParam}` as any);
    return res.json({ success: true, deletedYear: yearParam });
  } catch (error) {
    console.error('Erreur DELETE /api/archives/chasse/pressure/:year:', error);
    return res.status(500).json({ message: 'Erreur lors de la suppression' });
  }
});

function recalculateRowFromRevenueLines(row: ChasseArchiveRecord, nextLines: ArchiveRevenueLine[]): ChasseArchiveRecord {
  const sumGrp = (grp: RevenueLineGroup) =>
    nextLines.filter((l) => l.group === grp).reduce((s, l) => s + l.amount, 0);
  const hasGrp = (grp: RevenueLineGroup) => nextLines.some((l) => l.group === grp);

  const pCore =
    (row.recettesPermisPetiteChasseFcfa ?? 0) +
    (row.recettesPermisGibierEauFcfa ?? 0) +
    (row.recettesPermisGrandeChasseFcfa ?? 0);
  const hasPCore =
    row.recettesPermisPetiteChasseFcfa !== null ||
    row.recettesPermisGibierEauFcfa !== null ||
    row.recettesPermisGrandeChasseFcfa !== null;
  const recettesPermisFcfa =
    hasPCore || hasGrp('permis') ? pCore + sumGrp('permis') : row.recettesPermisFcfa ?? null;

  const recettesAutresRedevancesFcfa = hasGrp('amodiation')
    ? sumGrp('amodiation')
    : row.recettesAutresRedevancesFcfa ?? null;
  const hasACore =
    row.recettesLicenceAmodiationFcfa !== null ||
    row.recettesTaxeAmodiationFcfa !== null ||
    recettesAutresRedevancesFcfa !== null;
  const recettesAmodiationFcfa = hasACore
    ? (row.recettesLicenceAmodiationFcfa ?? 0) +
      (row.recettesTaxeAmodiationFcfa ?? 0) +
      (recettesAutresRedevancesFcfa ?? 0)
    : row.recettesAmodiationFcfa ?? null;

  const recettesTaxesAbattageFcfa = hasGrp('taxes_abattage')
    ? sumGrp('taxes_abattage')
    : row.recettesTaxesAbattageFcfa ?? null;

  const recettesContentieuxFcfa = hasGrp('contentieux')
    ? sumGrp('contentieux')
    : row.recettesContentieuxFcfa ?? null;

  const autresCustom = sumGrp('autre');
  const hasAnyStream =
    recettesPermisFcfa !== null ||
    recettesAmodiationFcfa !== null ||
    recettesTaxesAbattageFcfa !== null ||
    recettesContentieuxFcfa !== null ||
    hasGrp('autre');
  const recettesFcfa = hasAnyStream
    ? (recettesPermisFcfa ?? 0) +
      (recettesAmodiationFcfa ?? 0) +
      (recettesTaxesAbattageFcfa ?? 0) +
      (recettesContentieuxFcfa ?? 0) +
      autresCustom
    : row.recettesFcfa;

  return {
    ...row,
    recettesPermisFcfa,
    recettesAutresRedevancesFcfa,
    recettesAmodiationFcfa,
    recettesTaxesAbattageFcfa,
    recettesContentieuxFcfa,
    recettesLignes: nextLines,
    recettesFcfa,
  };
}

// POST /api/archives/chasse/:year/revenue-lines - Ajouter ou mettre à jour une ligne dynamique de recette
router.post('/chasse/:year/revenue-lines', isAuthenticated, isAdmin, async (req: Request, res: Response) => {
  try {
    await ensureChasseArchivesTable();
    const yearParam = Number(req.params.year);
    if (!Number.isInteger(yearParam) || yearParam < 1990 || yearParam > 2100) {
      return res.status(400).json({ message: 'Année invalide.' });
    }
    const label = String(req.body?.label || '').trim();
    const amount = Number(req.body?.amount);
    const allowedGroups: RevenueLineGroup[] = ['permis', 'amodiation', 'taxes_abattage', 'contentieux', 'autre'];
    const groupRaw = String(req.body?.group || 'autre').trim() as RevenueLineGroup;
    const group: RevenueLineGroup = allowedGroups.includes(groupRaw) ? groupRaw : 'autre';
    if (!label) {
      return res.status(400).json({ message: 'Le libellé de la ligne de recette est requis.' });
    }
    if (!Number.isFinite(amount) || amount < 0) {
      return res.status(400).json({ message: 'Le montant (FCFA) doit être un nombre positif.' });
    }

    const existingRes = await db.execute(
      sql`SELECT * FROM chasse_archives_historiques WHERE year = ${yearParam} LIMIT 1` as any
    );
    const existingRows = extractRows(existingRes);
    const currentRow: ChasseArchiveRecord =
      existingRows.length > 0
        ? mapDbRow(existingRows[0])
        : {
            year: yearParam,
            campaignLabel: `${yearParam - 1}-${yearParam}`,
            huntersTouristes: null,
            huntersResidentsCoutumiers: null,
            huntersTotal: null,
            permitsTouristes: null,
            permitsResidents: null,
            permitsCoutumiers: null,
            permitsTotal: null,
            prelevCanards: null,
            prelevColumbides: null,
            prelevFrancolins: null,
            prelevGangas: null,
            prelevPhacocheres: null,
            prelevPintades: null,
            prelevTotal: null,
            falemeQuota: null,
            falemeExecute: null,
            falemeTauxPct: null,
            recettesPermisFcfa: null,
            recettesPermisPetiteChasseFcfa: null,
            recettesPermisGibierEauFcfa: null,
            recettesPermisGrandeChasseFcfa: null,
            recettesTaxesAbattageFcfa: null,
            recettesAmodiationFcfa: null,
            recettesLicenceAmodiationFcfa: null,
            recettesTaxeAmodiationFcfa: null,
            recettesAutresRedevancesFcfa: null,
            recettesContentieuxFcfa: null,
            recettesLignes: [],
            recettesFcfa: null,
            source: 'Saisie Admin',
            notes: null,
          };

    const currentLines = normalizeRevenueLines(currentRow.recettesLignes);
    const providedId = typeof req.body?.id === 'string' && req.body.id.trim() ? req.body.id.trim() : null;
    const slugId =
      providedId ||
      `custom_${group}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const newLine: ArchiveRevenueLine = { id: slugId, group, label, amount: Math.round(amount) };
    const idx = currentLines.findIndex((l) => l.id === slugId);
    const nextLines =
      idx >= 0
        ? currentLines.map((l, i) => (i === idx ? newLine : l))
        : [...currentLines, newLine];

    const updated = recalculateRowFromRevenueLines(currentRow, nextLines);
    const userId = Number((req.user as any)?.id) || null;
    await upsertArchiveRow(updated, 'replace', userId);
    return res.json({ success: true, line: newLine, row: updated });
  } catch (error) {
    console.error('Erreur POST /api/archives/chasse/:year/revenue-lines:', error);
    return res.status(500).json({ message: 'Erreur lors de l\'enregistrement de la ligne de recette' });
  }
});

// DELETE /api/archives/chasse/:year/revenue-lines/:lineId - Supprimer une ligne dynamique de recette
router.delete('/chasse/:year/revenue-lines/:lineId', isAuthenticated, isAdmin, async (req: Request, res: Response) => {
  try {
    await ensureChasseArchivesTable();
    const yearParam = Number(req.params.year);
    const lineId = String(req.params.lineId || '').trim();
    if (!Number.isInteger(yearParam) || !lineId) {
      return res.status(400).json({ message: 'Paramètres invalides.' });
    }
    const existingRes = await db.execute(
      sql`SELECT * FROM chasse_archives_historiques WHERE year = ${yearParam} LIMIT 1` as any
    );
    const existingRows = extractRows(existingRes);
    if (existingRows.length === 0) {
      return res.status(404).json({ message: 'Campagne archivée introuvable.' });
    }
    const currentRow = mapDbRow(existingRows[0]);
    const currentLines = normalizeRevenueLines(currentRow.recettesLignes);
    const nextLines = currentLines.filter((l) => l.id !== lineId);
    const updated = recalculateRowFromRevenueLines(currentRow, nextLines);
    const userId = Number((req.user as any)?.id) || null;
    await upsertArchiveRow(updated, 'replace', userId);
    return res.json({ success: true, deletedLineId: lineId, row: updated });
  } catch (error) {
    console.error('Erreur DELETE /api/archives/chasse/:year/revenue-lines/:lineId:', error);
    return res.status(500).json({ message: 'Erreur lors de la suppression de la ligne de recette' });
  }
});

// PUT /api/archives/chasse/:year - Créer ou mettre à jour une campagne archivée (code Admin obligatoire en modification)
router.put('/chasse/:year', isAuthenticated, isAdmin, async (req: Request, res: Response) => {
  try {
    await ensureChasseArchivesTable();
    const yearParam = Number(req.params.year);
    const normalized = normalizeInputRow({ ...req.body, year: yearParam });
    if (!normalized) {
      return res.status(400).json({ message: 'Année invalide (attendue entre 1990 et 2100).' });
    }
    // Vérifier si le dossier existe déjà : toute modification d'un dossier archivé existant exige le code Admin
    const existingRes = extractRows(
      await db.execute(
        sql`SELECT year FROM chasse_archives_historiques WHERE year = ${yearParam} LIMIT 1` as any
      )
    );
    if (existingRes.length > 0) {
      const rawPwd = req.body?.adminPassword ?? req.headers['x-admin-password'];
      if (!rawPwd || typeof rawPwd !== 'string' || !rawPwd.trim()) {
        return res.status(400).json({
          message: "Le code / mot de passe Administrateur est requis pour modifier un dossier archivé.",
        });
      }
      const verified = await verifyRequestAdminPassword(req, rawPwd);
      if (!verified) {
        return res.status(403).json({ message: 'Code / mot de passe Administrateur incorrect.' });
      }
    }
    const userId = Number((req.user as any)?.id) || null;
    await upsertArchiveRow(normalized, 'replace', userId);
    return res.json({ success: true, row: normalized });
  } catch (error) {
    console.error('Erreur PUT /api/archives/chasse/:year:', error);
    return res.status(500).json({ message: "Erreur lors de l'enregistrement de la campagne archivée" });
  }
});

// DELETE /api/archives/chasse/:year - Supprimer une campagne archivée (code Admin obligatoire)
router.delete('/chasse/:year', isAuthenticated, isAdmin, async (req: Request, res: Response) => {
  try {
    await ensureChasseArchivesTable();
    const yearParam = Number(req.params.year);
    if (!Number.isInteger(yearParam)) {
      return res.status(400).json({ message: 'Année invalide.' });
    }
    const rawPwd = req.body?.adminPassword ?? req.headers['x-admin-password'];
    if (!rawPwd || typeof rawPwd !== 'string' || !rawPwd.trim()) {
      return res.status(400).json({
        message: "Le code / mot de passe Administrateur est requis pour supprimer un dossier archivé.",
      });
    }
    const verified = await verifyRequestAdminPassword(req, rawPwd);
    if (!verified) {
      return res.status(403).json({ message: 'Code / mot de passe Administrateur incorrect.' });
    }
    await db.execute(sql`DELETE FROM chasse_archives_historiques WHERE year = ${yearParam}` as any);
    return res.json({ success: true, deletedYear: yearParam });
  } catch (error) {
    console.error('Erreur DELETE /api/archives/chasse/:year:', error);
    return res.status(500).json({ message: "Erreur lors de la suppression de l'archive" });
  }
});

export default router;
