/**
 * Données officielles Tableau 3 DEFCCS (Nombre de pièces abattues par espèce et par région)
 * Extraites directement des rapports bilans officiels 2023-2024 et 2025-2026.
 */

export interface PressureArchiveRowInput {
  year: number;
  campaignLabel: string;
  region: string;
  speciesName: string;
  category: 'petite_chasse' | 'gibier_eau' | 'grande_chasse';
  quantity: number;
  source?: string;
}

const REGION_CODE_MAP: Record<string, string> = {
  Th: 'THIÈS',
  Kdg: 'KÉDOUGOU',
  Kg: 'KÉDOUGOU',
  Sd: 'SÉDHIOU',
  Fk: 'FATICK',
  Kf: 'KAFFRINE',
  Kd: 'KOLDA',
  SL: 'SAINT-LOUIS',
  Tb: 'TAMBACOUNDA',
  Kl: 'KAOLACK',
  Lg: 'LOUGA',
  Dk: 'DAKAR',
};

type MatrixEntry = [string, 'petite_chasse' | 'gibier_eau' | 'grande_chasse', Record<string, number>];

const MATRIX_2026: MatrixEntry[] = [
  // Gibier d'eau (Total 2928)
  ['Canard siffleur', 'gibier_eau', { Kd: 379 }],
  ['Oie de Gambie', 'gibier_eau', { Kd: 62, SL: 38 }],
  ["Oie d'Égypte", 'gibier_eau', { Kd: 3, SL: 45 }],
  ['Sarcelle à oreillon', 'gibier_eau', { Kd: 7, SL: 44 }],
  ["Sarcelle d'été", 'gibier_eau', { Kd: 9, SL: 1790 }],
  ['Dendrocygne veuf', 'gibier_eau', { SL: 205 }],
  ['Dendrocygne fauve', 'gibier_eau', { SL: 31 }],
  ['Canard spp.', 'gibier_eau', { SL: 8 }],
  ['Canard pillet', 'gibier_eau', { SL: 25 }],
  ['Canard casquet', 'gibier_eau', { SL: 84 }],
  ['Canard souchet', 'gibier_eau', { SL: 17 }],
  ['Chevalier spp.', 'gibier_eau', { SL: 48 }],
  ['Bécassine des marais', 'gibier_eau', { Kd: 90, SL: 16 }],
  ['Bécasseaux', 'gibier_eau', { SL: 1 }],
  ['Bécassine spp.', 'gibier_eau', { Kd: 20, SL: 6 }],
  // Petite chasse / Gibiers terrestres (Total 76295)
  ['Phacochère', 'petite_chasse', { Th: 8, Kdg: 14, Sd: 4, Fk: 2, Kd: 18, SL: 41, Tb: 71, Lg: 2 }],
  ['Lièvre', 'petite_chasse', { Th: 6, Kdg: 3, Fk: 12, Kf: 138, Kd: 30, SL: 104, Tb: 35, Kl: 22 }],
  ['Gangas', 'petite_chasse', { Kdg: 51, Sd: 4, Fk: 269, Kf: 210, Kd: 1036, SL: 1224, Tb: 669, Kl: 32 }],
  ['Caille', 'petite_chasse', { Fk: 2, Kf: 225, Kd: 35, SL: 37, Tb: 265, Kl: 90 }],
  ['Pigeon à épaule verte', 'petite_chasse', { Kf: 275 }],
  ['Pigeon vert', 'petite_chasse', { Kdg: 93, Sd: 733, Fk: 286, Kf: 111, Kd: 694, Tb: 195, Kl: 97 }],
  ['Pigeon de Guinée', 'petite_chasse', { Kf: 732 }],
  ['Pigeon spp.', 'petite_chasse', { Kdg: 10, Sd: 2, Fk: 83, Kf: 295, Kd: 1349, SL: 131, Tb: 1218, Lg: 90 }],
  ['Pigeon rônier', 'petite_chasse', { Th: 2, Kdg: 72, Sd: 637, Fk: 819, Kf: 4956, Kd: 665, SL: 1375, Tb: 1190, Kl: 129 }],
  ['Tourterelle des bois', 'petite_chasse', { SL: 344 }],
  ['Tourterelles spp.', 'petite_chasse', { Kdg: 858, Sd: 1330, Fk: 5676, Kf: 3743, Kd: 18360, SL: 656, Tb: 2841, Kl: 2788, Lg: 161 }],
  ['Tourterelles locales', 'petite_chasse', { SL: 231 }],
  ['Tourterelles à collier', 'petite_chasse', { SL: 303 }],
  ['Pintade', 'petite_chasse', { Th: 14, Kdg: 10, Sd: 133, Fk: 41, Kf: 1173, Kd: 489, SL: 2707, Tb: 367, Kl: 28 }],
  ['Francolin', 'petite_chasse', { Th: 17, Kdg: 387, Sd: 584, Fk: 851, Kf: 2217, Kd: 7080, SL: 8, Tb: 1639, Kl: 293 }],
  ['Poule de roche', 'petite_chasse', { Kdg: 2, Kf: 8, Kd: 2, Tb: 56 }],
  // Grande chasse (Falémé - Kédougou, Total 2)
  ['Céphalophe', 'grande_chasse', { Kdg: 1 }],
  ['Guib harnaché', 'grande_chasse', { Kdg: 1 }],
];

const MATRIX_2024: MatrixEntry[] = [
  // Gibier d'eau (Total 4168)
  ['Canard siffleur', 'gibier_eau', { Kd: 134 }],
  ['Oie de Gambie', 'gibier_eau', { Kd: 11, SL: 132 }],
  ["Oie d'Égypte", 'gibier_eau', { Kd: 1, SL: 95 }],
  ['Sarcelle à oreillon', 'gibier_eau', { Kd: 5, SL: 117 }],
  ["Sarcelle d'été", 'gibier_eau', { SL: 1088 }],
  ['Dendrocygne veuf', 'gibier_eau', { Kd: 6, SL: 843 }],
  ['Dendrocygne fauve', 'gibier_eau', { SL: 741 }],
  ['Canard spp.', 'gibier_eau', { Lg: 10 }],
  ['Canard pillet', 'gibier_eau', { SL: 145 }],
  ['Canard souchet', 'gibier_eau', { SL: 132 }],
  ['Chevalier combattant', 'gibier_eau', { SL: 108 }],
  ['Chevalier spp.', 'gibier_eau', { SL: 257 }],
  ['Bécassine des marais', 'gibier_eau', { SL: 185 }],
  ['Bécassine sourde', 'gibier_eau', { SL: 2 }],
  ['Bécassine spp.', 'gibier_eau', { SL: 92 }],
  ['Bécasseaux', 'gibier_eau', { SL: 64 }],
  // Petite chasse (Total 78829)
  ['Phacochère', 'petite_chasse', { Kg: 55, Sd: 1, Fk: 2, Kf: 8, Kd: 22, SL: 155, Tb: 65, Lg: 2 }],
  ['Lièvre', 'petite_chasse', { Kg: 6, Sd: 36, Fk: 29, Kf: 85, Kd: 19, SL: 129, Tb: 115, Kl: 43 }],
  ['Gangas', 'petite_chasse', { Kg: 272, Sd: 8, Fk: 4, Kf: 163, Kd: 815, SL: 1392, Tb: 406, Kl: 28, Lg: 100 }],
  ['Caille', 'petite_chasse', { Kf: 42, SL: 29, Tb: 242, Kl: 20 }],
  ['Pigeon à épaule verte', 'petite_chasse', { Kf: 204 }],
  ['Pigeon vert', 'petite_chasse', { Kg: 143, Sd: 74, Fk: 299, Kf: 105, Kd: 1008, Tb: 270, Kl: 341 }],
  ['Pigeon de Guinée', 'petite_chasse', { Kf: 607 }],
  ['Pigeon spp.', 'petite_chasse', { Kg: 19, Fk: 10, Kf: 112, Kd: 1295, SL: 530, Tb: 699, Lg: 900 }],
  ['Pigeon rônier', 'petite_chasse', { Kg: 89, Sd: 49, Fk: 1800, Kf: 250, Kd: 681, SL: 1105, Tb: 751, Kl: 750 }],
  ['Tourterelle des bois', 'petite_chasse', { Kf: 521 }],
  ['Tourterelles spp.', 'petite_chasse', { Kg: 2312, Sd: 1479, Fk: 4630, Kf: 3463, Kd: 18092, SL: 6227, Tb: 3410, Kl: 6604, Lg: 790 }],
  ['Pintade', 'petite_chasse', { Kg: 15, Sd: 11, Fk: 262, Kf: 1118, Kd: 368, Tb: 210, Kl: 101 }],
  ['Francolin', 'petite_chasse', { Kg: 773, Sd: 235, Fk: 1059, Kf: 2942, Kd: 6923, Kl: 833 }],
  ['Poule de roche', 'petite_chasse', { Kg: 12, Kf: 49, Kd: 6 }],
  // Grande chasse (Falémé - Kédougou, Tableau 15 2023-2024 : Hippo=2, Guib=3, Céphalophe=1)
  ['Hippotrague', 'grande_chasse', { Kg: 2 }],
  ['Guib harnaché', 'grande_chasse', { Kg: 3 }],
  ['Céphalophe', 'grande_chasse', { Kg: 1 }],
];

function expandMatrix(
  year: number,
  campaignLabel: string,
  source: string,
  entries: MatrixEntry[]
): PressureArchiveRowInput[] {
  const out: PressureArchiveRowInput[] = [];
  for (const [speciesName, category, byRegion] of entries) {
    for (const [code, qty] of Object.entries(byRegion)) {
      if (!qty || qty <= 0) continue;
      const region = REGION_CODE_MAP[code] || code.toUpperCase();
      out.push({ year, campaignLabel, region, speciesName, category, quantity: qty, source });
    }
  }
  return out;
}

export const OFFICIAL_DEFCCS_PRESSURE_ARCHIVES: PressureArchiveRowInput[] = [
  ...expandMatrix(2024, '2023-2024', 'DEFCCS (Rapport bilan 2023-2024, Tableau 3)', MATRIX_2024),
  ...expandMatrix(2026, '2025-2026', 'DEFCCS (Rapport bilan 2025-2026, Tableau 3)', MATRIX_2026),
];
