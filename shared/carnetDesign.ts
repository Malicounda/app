/**
 * Système unifié de personnalisation du Carnet de Chasse et de la Carte Permis PDF.
 * Source de vérité unique partagée entre le backend (validation/stockage),
 * l'éditeur Super Admin et le rendu client (Web, Desktop Electron, APK hors-ligne).
 */

export type CarnetSectionColorPreset = 'amber' | 'blue' | 'green' | 'slate' | 'rose' | 'purple' | 'custom';
export type CarnetCoverPattern = 'crosshatch' | 'diagonal' | 'dots' | 'none';

export interface CarnetInfoSection {
  id: string;
  title: string;
  type: 'text' | 'list';
  /** Pour `list`, chaque ligne non vide correspond à une puce. */
  content: string;
  colorPreset: CarnetSectionColorPreset;
  accentColor?: string;
  bgColor?: string;
  visible: boolean;
}

export interface CarnetTargetRule {
  /** Genres dynamiques issus de `permit_categories.genre` (ex: resident, touriste, coutumier). */
  permitGenres: string[];
  /** Groupes dynamiques issus de `permit_categories.groupe` (ex: petite-chasse, grande-chasse, gibier-eau). */
  permitGroups: string[];
  /** Clés exactes issues de `permit_categories.key` (ex: resident-petite, touriste-grande). */
  permitCategoryKeys: string[];
  /** Appliquer ce modèle aux Guides de Chasse (rôle hunting-guide). */
  applyToGuides: boolean;
  /** IDs utilisateurs ciblés individuellement (chasseurs ou guides). */
  userIds: number[];
}

export interface CarnetPermitPdfStyle {
  headerBgFrom: string;
  headerBgTo: string;
  headerTextColor: string;
  cardBgColor: string;
  borderColor: string;
  accentTextColor: string;
  badgeBgColor: string;
  badgeTextColor: string;
  showColoredHeaderBanner: boolean;
  headerTitle: string;
  headerSubtitle: string;
}

export interface CarnetDesignModel {
  id: string;
  name: string;
  isDefault: boolean;
  enabled: boolean;
  // Couverture et reliure du Carnet
  coverFrom: string;
  coverTo: string;
  spineFrom: string;
  spineTo: string;
  rivetColor: string;
  coverPattern: CarnetCoverPattern;
  titleText: string;
  titleColor: string;
  subtitleColor: string;
  categoryBadgeLabel: string;
  buttonBg: string;
  buttonTextColor: string;
  buttonLabel: string;
  tabsBg: string;
  tabsActiveBg: string;
  tabsActiveText: string;
  innerPageBg: string;
  /** null => logo par défaut `/images/logo_carnet.jpg` ; sinon data URL WebP/PNG/JPEG. */
  logoDataUrl: string | null;
  // Contenu de la page intérieure
  infoCardTitle: string;
  infoCardTitleColor: string;
  sections: CarnetInfoSection[];
  // Style de la carte Permis PDF & Quitus
  permitPdf: CarnetPermitPdfStyle;
  // Règles d'affectation
  targets: CarnetTargetRule;
}

export interface CarnetNoPermitNoticeConfig {
  /** Afficher ou masquer l'encart d'information sur les démarches d'obtention du permis. */
  visible: boolean;
  title: string;
  introText: string;
  mandatoryTitle: string;
  /** Une ligne non vide par document obligatoire. */
  mandatoryItems: string;
  optionalTitle: string;
  /** Une ligne non vide par document optionnel (laisser vide pour masquer le bloc optionnel). */
  optionalItems: string;
  importantNote: string;
  colorPreset: Exclude<CarnetSectionColorPreset, 'custom'>;
}

export interface CarnetDesignConfig {
  version: number;
  updatedAt: string;
  models: CarnetDesignModel[];
  noPermitNotice?: CarnetNoPermitNoticeConfig;
}

export interface CarnetResolutionContext {
  userId?: number | null;
  isGuide?: boolean;
  permitCategoryKeys?: Array<string | null | undefined>;
  permitGenres?: Array<string | null | undefined>;
  permitGroups?: Array<string | null | undefined>;
}

export interface CarnetPalettePreset {
  id: string;
  label: string;
  coverFrom: string;
  coverTo: string;
  spineFrom: string;
  spineTo: string;
  rivetColor: string;
  titleColor: string;
  subtitleColor: string;
  buttonBg: string;
  buttonTextColor: string;
  tabsBg: string;
  tabsActiveBg: string;
  tabsActiveText: string;
  innerPageBg: string;
  infoCardTitleColor: string;
  permitPdf: Pick<
    CarnetPermitPdfStyle,
    'headerBgFrom' | 'headerBgTo' | 'headerTextColor' | 'borderColor' | 'accentTextColor' | 'badgeBgColor' | 'badgeTextColor'
  >;
}

export const CARNET_PALETTE_PRESETS: CarnetPalettePreset[] = [
  {
    id: 'emerald-forets',
    label: 'Émeraude Forêts (Défaut)',
    coverFrom: '#0b3d2e',
    coverTo: '#14532d',
    spineFrom: '#064e3b',
    spineTo: '#065f46',
    rivetColor: '#ca8a04',
    titleColor: '#d1fae5',
    subtitleColor: '#a7f3d0',
    buttonBg: '#047857',
    buttonTextColor: '#ffffff',
    tabsBg: '#0b3d2e',
    tabsActiveBg: '#f59e0b',
    tabsActiveText: '#451a03',
    innerPageBg: '#ecfdf5',
    infoCardTitleColor: '#78350f',
    permitPdf: {
      headerBgFrom: '#0b3d2e',
      headerBgTo: '#14532d',
      headerTextColor: '#ffffff',
      borderColor: '#0b3d2e',
      accentTextColor: '#14532d',
      badgeBgColor: '#dcfce7',
      badgeTextColor: '#166534',
    },
  },
  {
    id: 'royal-touriste',
    label: 'Bleu Royal (Touriste)',
    coverFrom: '#0f294a',
    coverTo: '#1d4ed8',
    spineFrom: '#0c1f3a',
    spineTo: '#1e3a8a',
    rivetColor: '#f59e0b',
    titleColor: '#dbeafe',
    subtitleColor: '#bfdbfe',
    buttonBg: '#1d4ed8',
    buttonTextColor: '#ffffff',
    tabsBg: '#0f294a',
    tabsActiveBg: '#f59e0b',
    tabsActiveText: '#451a03',
    innerPageBg: '#eff6ff',
    infoCardTitleColor: '#1e3a8a',
    permitPdf: {
      headerBgFrom: '#0f294a',
      headerBgTo: '#1d4ed8',
      headerTextColor: '#ffffff',
      borderColor: '#1e3a8a',
      accentTextColor: '#1e40af',
      badgeBgColor: '#dbeafe',
      badgeTextColor: '#1e3a8a',
    },
  },
  {
    id: 'terre-coutumier',
    label: 'Terre et Ocre (Coutumier)',
    coverFrom: '#5c2d0c',
    coverTo: '#92400e',
    spineFrom: '#451a03',
    spineTo: '#78350f',
    rivetColor: '#fbbf24',
    titleColor: '#fef3c7',
    subtitleColor: '#fde68a',
    buttonBg: '#b45309',
    buttonTextColor: '#ffffff',
    tabsBg: '#5c2d0c',
    tabsActiveBg: '#fbbf24',
    tabsActiveText: '#451a03',
    innerPageBg: '#fffbeb',
    infoCardTitleColor: '#78350f',
    permitPdf: {
      headerBgFrom: '#5c2d0c',
      headerBgTo: '#92400e',
      headerTextColor: '#ffffff',
      borderColor: '#92400e',
      accentTextColor: '#78350f',
      badgeBgColor: '#fef3c7',
      badgeTextColor: '#92400e',
    },
  },
  {
    id: 'bordeaux-prestige',
    label: 'Bordeaux Prestige (Grande Chasse / VIP)',
    coverFrom: '#4c0519',
    coverTo: '#881337',
    spineFrom: '#3b0714',
    spineTo: '#6b0f2b',
    rivetColor: '#eab308',
    titleColor: '#ffe4e6',
    subtitleColor: '#fecdd3',
    buttonBg: '#9f1239',
    buttonTextColor: '#ffffff',
    tabsBg: '#4c0519',
    tabsActiveBg: '#eab308',
    tabsActiveText: '#422006',
    innerPageBg: '#fff1f2',
    infoCardTitleColor: '#881337',
    permitPdf: {
      headerBgFrom: '#4c0519',
      headerBgTo: '#881337',
      headerTextColor: '#ffffff',
      borderColor: '#881337',
      accentTextColor: '#881337',
      badgeBgColor: '#ffe4e6',
      badgeTextColor: '#9f1239',
    },
  },
  {
    id: 'ardoise-guide',
    label: 'Ardoise et Or (Guide de Chasse)',
    coverFrom: '#0f172a',
    coverTo: '#334155',
    spineFrom: '#020617',
    spineTo: '#1e293b',
    rivetColor: '#f59e0b',
    titleColor: '#f8fafc',
    subtitleColor: '#cbd5e1',
    buttonBg: '#d97706',
    buttonTextColor: '#ffffff',
    tabsBg: '#0f172a',
    tabsActiveBg: '#f59e0b',
    tabsActiveText: '#0f172a',
    innerPageBg: '#f8fafc',
    infoCardTitleColor: '#0f172a',
    permitPdf: {
      headerBgFrom: '#0f172a',
      headerBgTo: '#334155',
      headerTextColor: '#ffffff',
      borderColor: '#1e293b',
      accentTextColor: '#0f172a',
      badgeBgColor: '#e2e8f0',
      badgeTextColor: '#0f172a',
    },
  },
  {
    id: 'teal-gibier-eau',
    label: 'Lagon et Marais (Gibier d’eau)',
    coverFrom: '#134e4a',
    coverTo: '#0f766e',
    spineFrom: '#042f2e',
    spineTo: '#115e59',
    rivetColor: '#facc15',
    titleColor: '#ccfbf1',
    subtitleColor: '#99f6e4',
    buttonBg: '#0d9488',
    buttonTextColor: '#ffffff',
    tabsBg: '#134e4a',
    tabsActiveBg: '#facc15',
    tabsActiveText: '#422006',
    innerPageBg: '#f0fdfa',
    infoCardTitleColor: '#115e59',
    permitPdf: {
      headerBgFrom: '#134e4a',
      headerBgTo: '#0f766e',
      headerTextColor: '#ffffff',
      borderColor: '#0f766e',
      accentTextColor: '#115e59',
      badgeBgColor: '#ccfbf1',
      badgeTextColor: '#115e59',
    },
  },
];

export const CARNET_SECTION_COLORS: Record<
  Exclude<CarnetSectionColorPreset, 'custom'>,
  { bg: string; border: string; title: string; text: string; label: string }
> = {
  amber: { bg: '#fffbeb', border: '#f59e0b', title: '#92400e', text: '#b45309', label: 'Ambre (Règles)' },
  blue: { bg: '#eff6ff', border: '#3b82f6', title: '#1e40af', text: '#1d4ed8', label: 'Bleu (Sécurité)' },
  green: { bg: '#f0fdf4', border: '#22c55e', title: '#166534', text: '#15803d', label: 'Vert (Contacts)' },
  slate: { bg: '#f8fafc', border: '#64748b', title: '#1e293b', text: '#334155', label: 'Ardoise (Neutre)' },
  rose: { bg: '#fff1f2', border: '#f43f5e', title: '#9f1239', text: '#be123c', label: 'Rouge (Alerte)' },
  purple: { bg: '#faf5ff', border: '#a855f7', title: '#6b21a8', text: '#7e22ce', label: 'Violet (Spécial)' },
};

export const DEFAULT_CARNET_SECTIONS: CarnetInfoSection[] = [
  {
    id: 'regles',
    title: 'Règles de chasse',
    type: 'text',
    content:
      "Consultez les réglementations en vigueur dans votre région avant toute activité de chasse. Les périodes d'ouverture et les quotas sont stricts.",
    colorPreset: 'amber',
    visible: true,
  },
  {
    id: 'securite',
    title: 'Sécurité',
    type: 'list',
    content: [
      'Portez un gilet de chasse haute visibilité',
      'Vérifiez toujours votre matériel',
      "Respectez les zones d'exclusion",
    ].join('\n'),
    colorPreset: 'blue',
    visible: true,
  },
  {
    id: 'contacts',
    title: 'Contacts utiles',
    type: 'text',
    content:
      'Service des Eaux et Forêts : +221 33 831 01 01 / BP: 1831 Dakar-Hann\nUrgences : 18 (Sapeurs-Pompiers)',
    colorPreset: 'green',
    visible: true,
  },
];

export const DEFAULT_PERMIT_PDF_STYLE: CarnetPermitPdfStyle = {
  headerBgFrom: '#0b3d2e',
  headerBgTo: '#14532d',
  headerTextColor: '#ffffff',
  cardBgColor: '#ffffff',
  borderColor: '#111827',
  accentTextColor: '#14532d',
  badgeBgColor: '#dcfce7',
  badgeTextColor: '#166534',
  showColoredHeaderBanner: false,
  headerTitle: 'Direction Eaux et Forêts',
  headerSubtitle: 'Chasse et Conservation des Sols',
};

export const DEFAULT_CARNET_MODEL: CarnetDesignModel = {
  id: 'default',
  name: 'Modèle général (par défaut)',
  isDefault: true,
  enabled: true,
  coverFrom: '#0b3d2e',
  coverTo: '#14532d',
  spineFrom: '#064e3b',
  spineTo: '#065f46',
  rivetColor: '#ca8a04',
  coverPattern: 'crosshatch',
  titleText: 'CARNET DE CHASSE',
  titleColor: '#d1fae5',
  subtitleColor: '#a7f3d0',
  categoryBadgeLabel: '',
  buttonBg: '#047857',
  buttonTextColor: '#ffffff',
  buttonLabel: 'Nouveau prélèvement',
  tabsBg: '#0b3d2e',
  tabsActiveBg: '#f59e0b',
  tabsActiveText: '#451a03',
  innerPageBg: '#ecfdf5',
  logoDataUrl: null,
  infoCardTitle: 'Informations importantes',
  infoCardTitleColor: '#78350f',
  sections: DEFAULT_CARNET_SECTIONS.map((s) => ({ ...s })),
  permitPdf: { ...DEFAULT_PERMIT_PDF_STYLE },
  targets: {
    permitGenres: [],
    permitGroups: [],
    permitCategoryKeys: [],
    applyToGuides: false,
    userIds: [],
  },
};

export const DEFAULT_CARNET_NO_PERMIT_NOTICE: CarnetNoPermitNoticeConfig = {
  visible: true,
  title: 'Aucun permis de chasse trouvé',
  introText:
    'Rapprochez-vous du Service des Eaux et Forêts avec les documents originaux suivants :',
  mandatoryTitle: 'Documents Obligatoires :',
  mandatoryItems: [
    "Pièce d'Identité (Carte nationale ou passeport)",
    "Permis de Port d'Arme (Autorisation officielle)",
    "Photo du Chasseur (Photo d'identité récente)",
    'Timbre Impôt (Timbre fiscal obligatoire)',
    "Quittance de l'Arme par le Trésor (Preuve d'achat légal)",
    'Assurance (Assurance responsabilité civile)',
  ].join('\n'),
  optionalTitle: 'Documents Optionnels :',
  optionalItems: 'Club de Tir (carte) / ou Justificatif (Document optionnel mais recommandé)',
  importantNote:
    'Tous les documents doivent être des originaux en cours de validité.',
  colorPreset: 'amber',
};

export const DEFAULT_CARNET_DESIGN_CONFIG: CarnetDesignConfig = {
  version: 1,
  updatedAt: '',
  models: [cloneCarnetModel(DEFAULT_CARNET_MODEL)],
  noPermitNotice: { ...DEFAULT_CARNET_NO_PERMIT_NOTICE },
};

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const VALID_PATTERNS = new Set<CarnetCoverPattern>(['crosshatch', 'diagonal', 'dots', 'none']);
const VALID_SECTION_PRESETS = new Set<CarnetSectionColorPreset>([
  'amber',
  'blue',
  'green',
  'slate',
  'rose',
  'purple',
  'custom',
]);
const ALLOWED_LOGO_RE = /^data:image\/(webp|png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/;
const MAX_LOGO_DATA_URL_LENGTH = 360_000; // ~260 KB base64 max
const MAX_MODELS = 30;
const MAX_SECTIONS = 12;

export function cloneCarnetModel(model: CarnetDesignModel): CarnetDesignModel {
  return {
    ...model,
    sections: model.sections.map((s) => ({ ...s })),
    permitPdf: { ...model.permitPdf },
    targets: {
      permitGenres: [...model.targets.permitGenres],
      permitGroups: [...(model.targets.permitGroups || [])],
      permitCategoryKeys: [...model.targets.permitCategoryKeys],
      applyToGuides: Boolean(model.targets.applyToGuides),
      userIds: [...model.targets.userIds],
    },
  };
}

function sanitizeHex(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

function sanitizeText(value: unknown, fallback: string, maxLen: number): string {
  if (typeof value !== 'string') return fallback;
  return value.trim().slice(0, maxLen);
}

function sanitizeLogoDataUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_LOGO_DATA_URL_LENGTH) return null;
  if (!ALLOWED_LOGO_RE.test(trimmed)) return null;
  return trimmed;
}

function sanitizeSlugList(value: unknown, maxItems = 40): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const norm = normalizeToken(item);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeUserIdList(value: unknown, maxItems = 200): number[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<number>();
  const out: number[] = [];
  for (const item of value) {
    const n = Number(item);
    if (!Number.isInteger(n) || n <= 0 || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeSection(raw: any, index: number): CarnetInfoSection {
  const id = sanitizeText(raw?.id, `section-${index + 1}`, 48) || `section-${index + 1}`;
  const colorPreset: CarnetSectionColorPreset = VALID_SECTION_PRESETS.has(raw?.colorPreset)
    ? raw.colorPreset
    : 'amber';
  return {
    id,
    title: sanitizeText(raw?.title, `Section ${index + 1}`, 120),
    type: raw?.type === 'list' ? 'list' : 'text',
    content: typeof raw?.content === 'string' ? raw.content.slice(0, 2000) : '',
    colorPreset,
    accentColor: raw?.accentColor ? sanitizeHex(raw.accentColor, '#f59e0b') : undefined,
    bgColor: raw?.bgColor ? sanitizeHex(raw.bgColor, '#fffbeb') : undefined,
    visible: raw?.visible !== false,
  };
}

function sanitizePermitPdf(raw: any): CarnetPermitPdfStyle {
  const d = DEFAULT_PERMIT_PDF_STYLE;
  return {
    headerBgFrom: sanitizeHex(raw?.headerBgFrom, d.headerBgFrom),
    headerBgTo: sanitizeHex(raw?.headerBgTo, d.headerBgTo),
    headerTextColor: sanitizeHex(raw?.headerTextColor, d.headerTextColor),
    cardBgColor: sanitizeHex(raw?.cardBgColor, d.cardBgColor),
    borderColor: sanitizeHex(raw?.borderColor, d.borderColor),
    accentTextColor: sanitizeHex(raw?.accentTextColor, d.accentTextColor),
    badgeBgColor: sanitizeHex(raw?.badgeBgColor, d.badgeBgColor),
    badgeTextColor: sanitizeHex(raw?.badgeTextColor, d.badgeTextColor),
    showColoredHeaderBanner: Boolean(raw?.showColoredHeaderBanner),
    headerTitle: sanitizeText(raw?.headerTitle, d.headerTitle, 100) || d.headerTitle,
    headerSubtitle: sanitizeText(raw?.headerSubtitle, d.headerSubtitle, 120),
  };
}

export function sanitizeCarnetModel(raw: any, fallbackIndex = 0): CarnetDesignModel {
  const d = DEFAULT_CARNET_MODEL;
  const id = sanitizeText(raw?.id, fallbackIndex === 0 ? 'default' : `model-${fallbackIndex}`, 64) || `model-${fallbackIndex}`;
  const isDefault = Boolean(raw?.isDefault) || id === 'default';
  const coverPattern: CarnetCoverPattern = VALID_PATTERNS.has(raw?.coverPattern)
    ? raw.coverPattern
    : d.coverPattern;
  const rawSections = Array.isArray(raw?.sections) ? raw.sections.slice(0, MAX_SECTIONS) : d.sections;

  return {
    id,
    name: sanitizeText(raw?.name, isDefault ? d.name : `Modèle ${fallbackIndex + 1}`, 80) || d.name,
    isDefault,
    enabled: isDefault ? true : raw?.enabled !== false,
    coverFrom: sanitizeHex(raw?.coverFrom, d.coverFrom),
    coverTo: sanitizeHex(raw?.coverTo, d.coverTo),
    spineFrom: sanitizeHex(raw?.spineFrom, d.spineFrom),
    spineTo: sanitizeHex(raw?.spineTo, d.spineTo),
    rivetColor: sanitizeHex(raw?.rivetColor, d.rivetColor),
    coverPattern,
    titleText: sanitizeText(raw?.titleText, d.titleText, 64) || d.titleText,
    titleColor: sanitizeHex(raw?.titleColor, d.titleColor),
    subtitleColor: sanitizeHex(raw?.subtitleColor, d.subtitleColor),
    categoryBadgeLabel: sanitizeText(raw?.categoryBadgeLabel, '', 48),
    buttonBg: sanitizeHex(raw?.buttonBg, d.buttonBg),
    buttonTextColor: sanitizeHex(raw?.buttonTextColor, d.buttonTextColor),
    buttonLabel: sanitizeText(raw?.buttonLabel, d.buttonLabel, 48) || d.buttonLabel,
    tabsBg: sanitizeHex(raw?.tabsBg, d.tabsBg),
    tabsActiveBg: sanitizeHex(raw?.tabsActiveBg, d.tabsActiveBg),
    tabsActiveText: sanitizeHex(raw?.tabsActiveText, d.tabsActiveText),
    innerPageBg: sanitizeHex(raw?.innerPageBg, d.innerPageBg),
    logoDataUrl: sanitizeLogoDataUrl(raw?.logoDataUrl),
    infoCardTitle: sanitizeText(raw?.infoCardTitle, d.infoCardTitle, 80) || d.infoCardTitle,
    infoCardTitleColor: sanitizeHex(raw?.infoCardTitleColor, d.infoCardTitleColor),
    sections: rawSections.map((s: any, idx: number) => sanitizeSection(s, idx)),
    permitPdf: sanitizePermitPdf(raw?.permitPdf),
    targets: isDefault
      ? { permitGenres: [], permitGroups: [], permitCategoryKeys: [], applyToGuides: false, userIds: [] }
      : {
          permitGenres: sanitizeSlugList(raw?.targets?.permitGenres),
          permitGroups: sanitizeSlugList(raw?.targets?.permitGroups),
          permitCategoryKeys: sanitizeSlugList(raw?.targets?.permitCategoryKeys),
          applyToGuides: Boolean(raw?.targets?.applyToGuides),
          userIds: sanitizeUserIdList(raw?.targets?.userIds),
        },
  };
}

const VALID_NO_PERMIT_PRESETS = new Set<Exclude<CarnetSectionColorPreset, 'custom'>>([
  'amber',
  'blue',
  'green',
  'slate',
  'rose',
  'purple',
]);

export function sanitizeNoPermitNotice(raw: unknown): CarnetNoPermitNoticeConfig {
  const d = DEFAULT_CARNET_NO_PERMIT_NOTICE;
  if (!raw || typeof raw !== 'object') {
    return { ...d };
  }
  const obj = raw as any;
  const colorPreset: Exclude<CarnetSectionColorPreset, 'custom'> = VALID_NO_PERMIT_PRESETS.has(
    obj.colorPreset
  )
    ? obj.colorPreset
    : d.colorPreset;
  return {
    visible: obj.visible !== false,
    title: typeof obj.title === 'string' ? obj.title.trim().slice(0, 140) || d.title : d.title,
    introText: typeof obj.introText === 'string' ? obj.introText.trim().slice(0, 600) : d.introText,
    mandatoryTitle:
      typeof obj.mandatoryTitle === 'string'
        ? obj.mandatoryTitle.trim().slice(0, 120)
        : d.mandatoryTitle,
    mandatoryItems:
      typeof obj.mandatoryItems === 'string'
        ? obj.mandatoryItems.slice(0, 2000)
        : d.mandatoryItems,
    optionalTitle:
      typeof obj.optionalTitle === 'string'
        ? obj.optionalTitle.trim().slice(0, 120)
        : d.optionalTitle,
    optionalItems:
      typeof obj.optionalItems === 'string'
        ? obj.optionalItems.slice(0, 1200)
        : d.optionalItems,
    importantNote:
      typeof obj.importantNote === 'string'
        ? obj.importantNote.trim().slice(0, 500)
        : d.importantNote,
    colorPreset,
  };
}

export function sanitizeCarnetDesignConfig(raw: unknown): CarnetDesignConfig {
  const obj = raw && typeof raw === 'object' ? (raw as any) : {};
  const rawModels = Array.isArray(obj.models) ? obj.models.slice(0, MAX_MODELS) : [];
  const seenIds = new Set<string>();
  const models: CarnetDesignModel[] = [];

  for (let i = 0; i < rawModels.length; i++) {
    const clean = sanitizeCarnetModel(rawModels[i], i);
    if (seenIds.has(clean.id)) continue;
    seenIds.add(clean.id);
    models.push(clean);
  }

  // Garantir un et un seul modèle par défaut en première position
  let defaultIdx = models.findIndex((m) => m.isDefault);
  if (defaultIdx === -1) {
    models.unshift(cloneCarnetModel(DEFAULT_CARNET_MODEL));
    defaultIdx = 0;
  } else if (defaultIdx > 0) {
    const [def] = models.splice(defaultIdx, 1);
    models.unshift(def);
  }
  models.forEach((m, idx) => {
    m.isDefault = idx === 0;
    if (idx === 0) {
      m.enabled = true;
      m.targets = { permitGenres: [], permitGroups: [], permitCategoryKeys: [], applyToGuides: false, userIds: [] };
    }
  });

  return {
    version: 1,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString(),
    models,
    noPermitNotice: sanitizeNoPermitNotice(obj.noPermitNotice),
  };
}

export function normalizeToken(raw?: string | null): string {
  if (!raw) return '';
  return String(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
}

/** Déduit les genres de permis normalisés à partir des clés de catégorie ou du profil chasseur. */
export function inferPermitGenres(values: Array<string | null | undefined>): string[] {
  const out = new Set<string>();
  for (const raw of values) {
    const norm = normalizeToken(raw);
    if (!norm) continue;
    out.add(norm);
    if (norm.includes('touris')) out.add('touriste');
    if (norm.includes('residen')) out.add('resident');
    if (norm.includes('coutum')) out.add('coutumier');
    if (norm.includes('oisel') || norm.includes('oiseau')) out.add('oisellerie');
    if (norm.includes('scienti') || norm.includes('recherche')) out.add('scientifique');
    if (norm.includes('commer') || norm.includes('capture')) out.add('capture-commerciale');
    // Préfixe avant le premier tiret (ex: "resident-petite" -> "resident")
    const firstPart = norm.split('-')[0];
    if (firstPart && firstPart.length >= 3) out.add(firstPart);
  }
  return Array.from(out);
}

/** Déduit les groupes de permis normalisés (petite-chasse, grande-chasse, gibier-eau, etc.). */
export function inferPermitGroups(values: Array<string | null | undefined>): string[] {
  const out = new Set<string>();
  for (const raw of values) {
    const norm = normalizeToken(raw);
    if (!norm) continue;
    out.add(norm);
    if (norm.includes('petite')) out.add('petite-chasse');
    if (norm.includes('grande')) out.add('grande-chasse');
    if (norm.includes('gibier') || norm.includes('eau')) out.add('gibier-eau');
  }
  return Array.from(out);
}

/**
 * Résout le modèle de Carnet & Carte Permis PDF à appliquer selon la cascade de priorité :
 * 1. Utilisateur spécifique (`targets.userIds`)
 * 2. Modèle dédié Guide de Chasse (`targets.applyToGuides`)
 * 3. Catégorie exacte de permis (`targets.permitCategoryKeys`)
 * 4. Combinaison Genre + Groupe de permis (`permitGenres` ET `permitGroups`)
 * 5. Groupe de permis seul (`targets.permitGroups` : petite-chasse, grande-chasse, gibier-eau...)
 * 6. Genre de permis seul (`targets.permitGenres` : résident, touriste, coutumier...)
 * 7. Modèle général par défaut
 */
export function resolveCarnetDesign(
  config: CarnetDesignConfig | null | undefined,
  ctx: CarnetResolutionContext
): CarnetDesignModel {
  const safeConfig = config?.models?.length ? config : DEFAULT_CARNET_DESIGN_CONFIG;
  const defaultModel = safeConfig.models.find((m) => m.isDefault) || safeConfig.models[0] || DEFAULT_CARNET_MODEL;
  const activeSpecificModels = safeConfig.models.filter((m) => !m.isDefault && m.enabled);

  const uid = Number(ctx.userId);
  if (Number.isInteger(uid) && uid > 0) {
    const userMatch = activeSpecificModels.find((m) => m.targets.userIds.includes(uid));
    if (userMatch) return userMatch;
  }

  if (ctx.isGuide) {
    const guideMatch = activeSpecificModels.find((m) => m.targets.applyToGuides);
    if (guideMatch) return guideMatch;
  }

  const normalizedKeys = new Set(
    (ctx.permitCategoryKeys || []).map((k) => normalizeToken(k)).filter(Boolean)
  );
  if (normalizedKeys.size > 0) {
    const keyMatch = activeSpecificModels.find((m) =>
      m.targets.permitCategoryKeys.some((k) => normalizedKeys.has(normalizeToken(k)))
    );
    if (keyMatch) return keyMatch;
  }

  const inferredGenres = new Set(
    inferPermitGenres([...(ctx.permitGenres || []), ...(ctx.permitCategoryKeys || [])])
  );
  const inferredGroups = new Set(
    inferPermitGroups([...(ctx.permitGroups || []), ...(ctx.permitCategoryKeys || [])])
  );

  // Combinaison Genre + Groupe (ex: Touriste + Grande chasse)
  if (inferredGenres.size > 0 && inferredGroups.size > 0) {
    const comboMatch = activeSpecificModels.find(
      (m) =>
        m.targets.permitGenres.length > 0 &&
        (m.targets.permitGroups?.length || 0) > 0 &&
        m.targets.permitGenres.some((g) => inferredGenres.has(normalizeToken(g))) &&
        m.targets.permitGroups.some((gr) => inferredGroups.has(normalizeToken(gr)))
    );
    if (comboMatch) return comboMatch;
  }

  // Groupe de permis seul (ex: Grande chasse, Petite chasse, Gibier d'eau)
  if (inferredGroups.size > 0) {
    const groupMatch = activeSpecificModels.find(
      (m) =>
        (m.targets.permitGroups?.length || 0) > 0 &&
        m.targets.permitGenres.length === 0 &&
        m.targets.permitGroups.some((gr) => inferredGroups.has(normalizeToken(gr)))
    );
    if (groupMatch) return groupMatch;
  }

  // Genre de permis seul (ex: Résident, Touriste, Coutumier)
  if (inferredGenres.size > 0) {
    const genreMatch = activeSpecificModels.find(
      (m) =>
        m.targets.permitGenres.length > 0 &&
        (m.targets.permitGroups?.length || 0) === 0 &&
        m.targets.permitGenres.some((g) => inferredGenres.has(normalizeToken(g)))
    );
    if (genreMatch) return genreMatch;
  }

  return defaultModel;
}

export function getCarnetCoverPatternCss(pattern: CarnetCoverPattern): string | undefined {
  switch (pattern) {
    case 'crosshatch':
      return 'repeating-linear-gradient(45deg, transparent, transparent 2px, rgba(255,255,255,0.09) 2px, rgba(255,255,255,0.09) 4px), repeating-linear-gradient(-45deg, transparent, transparent 2px, rgba(255,255,255,0.09) 2px, rgba(255,255,255,0.09) 4px)';
    case 'diagonal':
      return 'repeating-linear-gradient(135deg, transparent, transparent 6px, rgba(255,255,255,0.08) 6px, rgba(255,255,255,0.08) 8px)';
    case 'dots':
      return 'radial-gradient(rgba(255,255,255,0.16) 1px, transparent 1px)';
    case 'none':
    default:
      return undefined;
  }
}

export function getCarnetSectionColors(section: CarnetInfoSection): {
  bg: string;
  border: string;
  title: string;
  text: string;
} {
  if (section.colorPreset === 'custom') {
    const border = sanitizeHex(section.accentColor, '#047857');
    const bg = sanitizeHex(section.bgColor, '#f8fafc');
    return { bg, border, title: '#0f172a', text: '#334155' };
  }
  const preset = CARNET_SECTION_COLORS[section.colorPreset] || CARNET_SECTION_COLORS.amber;
  return { bg: preset.bg, border: preset.border, title: preset.title, text: preset.text };
}
