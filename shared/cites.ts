/**
 * Référentiels officiels CITES (Résolution Conf. 12.3 Rév. CoP19) partagés client / serveur.
 */

export type CitesPermitType = 'EXPORT' | 'REEXPORT' | 'IMPORT' | 'OTHER';

export type CitesPermitStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'COMPLEMENT_REQUIRED'
  | 'UNDER_REVIEW'
  | 'SCIENTIFIC_REVIEW'
  | 'READY_FOR_SIGNATURE'
  | 'ISSUED'
  | 'ENDORSED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'EXPIRED';

export type CitesAppendix = 'I' | 'II' | 'III';
export type CitesKingdom = 'FAUNA' | 'FLORA';
export type CitesPurposeCode = 'T' | 'Z' | 'G' | 'Q' | 'S' | 'H' | 'P' | 'M' | 'E' | 'N' | 'B';
export type CitesSourceCode = 'W' | 'R' | 'D' | 'A' | 'C' | 'F' | 'U' | 'I' | 'O';
export type CitesScientificOpinion =
  | 'NOT_REQUIRED'
  | 'PENDING'
  | 'FAVORABLE'
  | 'FAVORABLE_WITH_CONDITIONS'
  | 'UNFAVORABLE';

export const CITES_AUTHORITY_SENEGAL = {
  country: 'Sénégal',
  countryCode: 'SN',
  republic: 'RÉPUBLIQUE DU SÉNÉGAL',
  ministry: "Ministère de l'Environnement et de la Transition Écologique",
  authorityName: 'Direction des Eaux, Forêts, Chasses et de la Conservation des Sols (DEFCCS)',
  shortAuthorityName: 'DEFCCS - Organe de Gestion CITES Sénégal',
  address: 'Parc Forestier et Zoologique de Hann, BP 1831, Dakar, Sénégal',
  phone: '+221 33 831 01 01',
  website: 'https://syscodi.org',
} as const;

export const CITES_PERMIT_TYPES: Record<CitesPermitType, { label: string; enLabel: string; prefix: string; maxMonths: number }> = {
  EXPORT: { label: 'Exportation', enLabel: 'Export', prefix: 'EXP', maxMonths: 6 },
  REEXPORT: { label: 'Réexportation', enLabel: 'Re-export', prefix: 'REX', maxMonths: 6 },
  IMPORT: { label: 'Importation', enLabel: 'Import', prefix: 'IMP', maxMonths: 12 },
  OTHER: { label: "Autre / Certificat d'origine", enLabel: 'Other / Certificate', prefix: 'CRT', maxMonths: 6 },
};

export const CITES_PURPOSE_CODES: Record<CitesPurposeCode, { label: string; enLabel: string }> = {
  T: { label: 'T - Commercial', enLabel: 'Commercial' },
  Z: { label: 'Z - Parcs zoologiques', enLabel: 'Zoo' },
  G: { label: 'G - Jardins botaniques', enLabel: 'Botanical garden' },
  Q: { label: 'Q - Cirques et expositions itinérantes', enLabel: 'Circus or travelling exhibition' },
  S: { label: 'S - Buts scientifiques', enLabel: 'Scientific' },
  H: { label: 'H - Trophées de chasse', enLabel: 'Hunting trophy' },
  P: { label: 'P - Objets personnels', enLabel: 'Personal' },
  M: { label: 'M - Recherche biomédicale', enLabel: 'Medical (including biomedical research)' },
  E: { label: 'E - Éducation', enLabel: 'Educational' },
  N: { label: 'N - Réintroduction ou introduction dans le milieu naturel', enLabel: 'Reintroduction or introduction into the wild' },
  B: { label: 'B - Élevage en captivité ou reproduction artificielle', enLabel: 'Breeding in captivity or artificial propagation' },
};

export const CITES_SOURCE_CODES: Record<CitesSourceCode, { label: string; enLabel: string }> = {
  W: { label: 'W - Spécimens prélevés dans la nature', enLabel: 'Specimens taken from the wild' },
  R: { label: "R - Spécimens provenant d'un élevage en ranch", enLabel: 'Ranched specimens' },
  D: { label: 'D - Annexe I élevés en captivité / reproduits artificiellement (fins commerciales)', enLabel: 'Appendix-I bred in captivity / artificially propagated for commercial purposes' },
  A: { label: 'A - Plantes reproduites artificiellement (Rés. Conf. 11.11)', enLabel: 'Artificially propagated plants' },
  C: { label: 'C - Animaux reproduits en captivité (Rés. Conf. 10.16)', enLabel: 'Animals bred in captivity' },
  F: { label: 'F - Animaux nés en captivité (génération F1)', enLabel: 'Animals born in captivity (F1)' },
  U: { label: 'U - Source inconnue (doit être justifiée en Case 5)', enLabel: 'Source unknown (must be justified)' },
  I: { label: 'I - Spécimens confisqués ou saisis', enLabel: 'Confiscated or seized specimens' },
  O: { label: 'O - Spécimens pré-Convention', enLabel: 'Pre-Convention specimens' },
};

export const CITES_UNITS: readonly string[] = [
  'spécimens',
  'pièces',
  'trophées',
  'peaux',
  'kg',
  'g',
  'm3',
  'm2',
  'litres',
  'flacons',
  'grumes',
  'planches',
];

export const CITES_STATUS_META: Record<
  CitesPermitStatus,
  { label: string; enLabel: string; badgeClass: string; description: string }
> = {
  DRAFT: {
    label: 'Brouillon',
    enLabel: 'Draft',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
    description: 'Demande en cours de préparation, non encore soumise.',
  },
  SUBMITTED: {
    label: 'Soumise',
    enLabel: 'Submitted',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
    description: 'Demande transmise à la DEFCCS, en attente de prise en charge.',
  },
  COMPLEMENT_REQUIRED: {
    label: 'Complément requis',
    enLabel: 'Complement required',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-300',
    description: 'Des pièces ou précisions complémentaires sont demandées au requérant.',
  },
  UNDER_REVIEW: {
    label: 'En instruction',
    enLabel: 'Under review',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    description: "Dossier en cours d'examen par un instructeur DEFCCS.",
  },
  SCIENTIFIC_REVIEW: {
    label: 'Avis scientifique',
    enLabel: 'Scientific review',
    badgeClass: 'bg-purple-50 text-purple-700 border-purple-200',
    description: "Soumis à l'Autorité Scientifique CITES pour avis de non-préjudice.",
  },
  READY_FOR_SIGNATURE: {
    label: 'Prêt à signer',
    enLabel: 'Ready for signature',
    badgeClass: 'bg-cyan-50 text-cyan-800 border-cyan-300',
    description: 'Dossier vérifié, en attente de signature électronique habilitée DEFCCS.',
  },
  ISSUED: {
    label: 'Délivré et Signé',
    enLabel: 'Issued and Signed',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-300',
    description: 'Permis CITES délivré, signé numériquement et prêt pour le passage frontalier.',
  },
  ENDORSED: {
    label: 'Imputé (Frontière)',
    enLabel: 'Endorsed (Border)',
    badgeClass: 'bg-teal-100 text-teal-900 border-teal-400',
    description: 'Permis visé et imputé en Case 14 par le poste frontalier DEFCCS (ex: AIBD).',
  },
  REJECTED: {
    label: 'Rejetée',
    enLabel: 'Rejected',
    badgeClass: 'bg-red-50 text-red-700 border-red-200',
    description: 'Demande refusée avec motif officiel.',
  },
  CANCELLED: {
    label: 'Annulé',
    enLabel: 'Cancelled',
    badgeClass: 'bg-zinc-100 text-zinc-600 border-zinc-300',
    description: 'Permis ou demande annulé.',
  },
  EXPIRED: {
    label: 'Expiré',
    enLabel: 'Expired',
    badgeClass: 'bg-orange-50 text-orange-800 border-orange-300',
    description: 'Date de validité (Case 2) dépassée.',
  },
};

export const CITES_DOC_TYPES: readonly { value: string; label: string }[] = [
  { value: 'PHOTO_SPECIMEN', label: 'Photo du spécimen / marquage (obligatoire)' },
  { value: 'PIECE_IDENTITE', label: "Pièce d'identité / Passeport / NINEA" },
  { value: 'FACTURE_PROFORMA', label: 'Facture proforma / Contrat commercial' },
  { value: 'PERMIS_IMPORT_DESTINATION', label: "Permis d'importation du pays destinataire (Annexe I)" },
  { value: 'PREUVE_ORIGINE_LEGALE', label: "Preuve d'origine légale / Permis de chasse / PV" },
  { value: 'CERTIFICAT_SANITAIRE', label: 'Certificat vétérinaire ou phytosanitaire' },
  { value: 'CERTIFICAT_ELEVAGE', label: "Attestation d'élevage en captivité / pépinière" },
  { value: 'COMPLEMENT', label: 'Pièce complémentaire demandée' },
  { value: 'AUTRE', label: 'Autre pièce justificative' },
];

export type CitesAgentRole =
  | 'ADMIN_CITES'
  | 'INSTRUCTOR'
  | 'SCIENTIFIC_AUTHORITY'
  | 'SIGNATORY'
  | 'BORDER_OFFICER';

export const CITES_AGENT_ROLES: Record<
  CitesAgentRole,
  { label: string; description: string; badgeClass: string }
> = {
  ADMIN_CITES: {
    label: 'Administrateur CITES',
    description: 'Supervision complète, signataires, postes frontaliers, espèces et annulation.',
    badgeClass: 'bg-slate-900 text-white border-slate-900',
  },
  INSTRUCTOR: {
    label: 'Instructeur DEFCCS',
    description: 'Réception, examen des dossiers, demande de complément et préparation des permis.',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  SCIENTIFIC_AUTHORITY: {
    label: 'Autorité Scientifique',
    description: 'Émission des avis de non-préjudice (NDF) sur les espèces Annexe I et II.',
    badgeClass: 'bg-purple-50 text-purple-800 border-purple-200',
  },
  SIGNATORY: {
    label: 'Signataire habilité (Case 13)',
    description: 'Validation finale, signature électronique et délivrance officielle du permis.',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  BORDER_OFFICER: {
    label: 'Contrôleur frontalier (Case 14)',
    description: 'Scan QR et imputation des quantités réellement exportées/importées (AIBD, Port...).',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
  },
};

export const CITES_DECLARED_ORIGINS: readonly { value: string; label: string }[] = [
  { value: 'NATURE', label: 'Prélevé dans la nature' },
  { value: 'ELEVAGE', label: 'Élevage / reproduction en captivité' },
  { value: 'PEPINIERE', label: 'Pépinière / plante cultivée' },
  { value: 'PRE_CONVENTION', label: 'Objet ancien / héritage (pré-Convention)' },
  { value: 'SAISI', label: 'Spécimen saisi / confisqué' },
  { value: 'INCONNUE', label: 'Origine inconnue / à vérifier' },
];

export const CITES_CERTIFICATE_TYPES: readonly { value: string; label: string }[] = [
  { value: 'CERT_ORIGINE', label: "Certificat d'origine" },
  { value: 'CERT_PRE_CONVENTION', label: 'Certificat pré-Convention' },
  { value: 'CERT_ELEVAGE', label: "Certificat d'élevage en captivité" },
  { value: 'CERT_REPRO_ARTIFICIELLE', label: 'Certificat de reproduction artificielle' },
  { value: 'CERT_PROPRIETE', label: 'Certificat de propriété / spécimen personnel' },
  { value: 'CERT_EXPOSITION', label: "Certificat d'exposition itinérante" },
];

export const CITES_DESCRIPTION_TERMS: readonly { value: string; label: string }[] = [
  { value: 'VIVANT_BAGUE', label: 'Spécimen vivant bagué' },
  { value: 'VIVANT_NON_BAGUE', label: 'Spécimen vivant non bagué' },
  { value: 'TROPHEE', label: 'Trophée de chasse / crâne / cornes' },
  { value: 'PEAU_BRUTE', label: 'Peau brute' },
  { value: 'PEAU_TANNEE', label: 'Peau tannée / préparée' },
  { value: 'BOIS_DEBITE', label: 'Bois débité / planches' },
  { value: 'GRUMES', label: 'Grumes' },
  { value: 'PLANTE_VIVANTE', label: 'Plante entière vivante' },
  { value: 'DERIVE_EXTRAIT', label: 'Dérivé / extrait / poudre' },
  { value: 'OEUF_EMBRYON', label: 'Œuf / embryon' },
];

export const CITES_REQUEST_STATUS_CODES: readonly CitesPermitStatus[] = [
  'DRAFT',
  'SUBMITTED',
  'UNDER_REVIEW',
  'COMPLEMENT_REQUIRED',
  'REJECTED',
];

export const CITES_ISSUED_STATUS_CODES: readonly CitesPermitStatus[] = [
  'ISSUED',
  'ENDORSED',
  'EXPIRED',
  'CANCELLED',
];

export const CITES_CORE_STATUS_CODES: readonly CitesPermitStatus[] = [
  ...CITES_REQUEST_STATUS_CODES,
  ...CITES_ISSUED_STATUS_CODES,
];

export function countCitesWords(text?: string | null): number {
  const trimmed = String(text || '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function clampCitesWords(text: string, maxWords: number): string {
  const limit = Math.max(1, Math.floor(maxWords));
  const matches = Array.from(text.matchAll(/\S+/g));
  if (matches.length <= limit) return text;
  const lastAllowed = matches[limit - 1];
  return text.slice(0, (lastAllowed.index ?? 0) + lastAllowed[0].length);
}

/** Retourne YYYY-MM-DD en heure locale (sans décalage UTC). */
export function getLocalIsoDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Retourne le lendemain (J+1) au format Date minuit local. */
export function getTomorrowDate(base: Date = new Date()): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1);
}

/** Vérifie que l'échéance souhaitée (Case 2) est strictement postérieure à la date du dépôt (> J0). */
export function isCitesValidUntilAfterRequestDate(
  validUntilIso?: string | null,
  requestDateIso: string = getLocalIsoDate()
): boolean {
  const clean = String(validUntilIso || '').trim();
  if (!clean) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return false;
  return clean > requestDateIso;
}

export const CITES_OTP_ANIMATION_STYLES = [
  {
    id: 'petals',
    label: 'Pétales rotatifs (Défaut)',
    description: 'Six pétales émeraude en rotation fluide et sceau de validation.',
  },
  {
    id: 'pulse-shield',
    label: 'Bouclier CITES pulsant',
    description: 'Ondes concentriques autour du bouclier officiel DEFCCS.',
  },
  {
    id: 'orbit-ring',
    label: 'Anneau orbital bancaire',
    description: 'Double anneau fin moderne inspiré des applications bancaires.',
  },
  {
    id: 'minimal-dots',
    label: 'Points fluides minimalistes',
    description: 'Animation sobre à trois points rebondissants.',
  },
  {
    id: 'wave-bars',
    label: 'Barres ondulantes',
    description: 'Cinq barres verticales synchronisées au rythme fluide.',
  },
  {
    id: 'radar-scan',
    label: 'Radar de contrôle',
    description: 'Balayage radar circulaire institutionnel haute précision.',
  },
  {
    id: 'progress-arc',
    label: 'Arc épuré continu',
    description: 'Anneau minimaliste ultra fin de style moderne.',
  },
  {
    id: 'morph-squares',
    label: 'Grille géométrique',
    description: 'Quatre tuiles animées en cadence croisée.',
  },
] as const;

export type CitesOtpAnimationStyle = (typeof CITES_OTP_ANIMATION_STYLES)[number]['id'];

export const CITES_OTP_ANIMATION_IDS = CITES_OTP_ANIMATION_STYLES.map((s) => s.id) as [
  CitesOtpAnimationStyle,
  ...CitesOtpAnimationStyle[],
];

export type OtpAnimationSpeed = 'slow' | 'normal' | 'fast';
export type OtpDigitBoxStyle = 'rounded' | 'underline' | 'soft' | 'pill';
export type OtpHeaderIconMode = 'envelope' | 'shield' | 'custom-media' | 'none';
export type OtpCustomAssetKind = 'image' | 'lottie';

export interface OtpCustomAsset {
  id: string;
  name: string;
  kind: OtpCustomAssetKind;
  /** Pour 'image' : data:image/webp|gif|png|jpeg|svg+xml;base64,... */
  dataUrl?: string;
  /** Pour 'lottie' : objet JSON Lottie (LottieFiles) */
  lottieJson?: Record<string, unknown>;
  createdAt: string;
}

export interface OtpDialogDesignConfig {
  style: CitesOtpAnimationStyle;
  activeCustomAssetId: string | null;
  primaryColor: string;
  accentColor: string;
  digitBoxStyle: OtpDigitBoxStyle;
  speed: OtpAnimationSpeed;
  headerIconMode: OtpHeaderIconMode;
  customHeaderImageDataUrl: string | null;
  titleInput: string;
  checkingText: string;
  errorTitle: string;
  verifiedTitle: string;
  verifiedSubtitle: string;
  customAssets: OtpCustomAsset[];
}

export const OTP_MAX_CUSTOM_ASSETS = 8;
export const OTP_MAX_ASSET_BYTES = 400_000;

export const DEFAULT_OTP_DIALOG_DESIGN_CONFIG: OtpDialogDesignConfig = {
  style: 'petals',
  activeCustomAssetId: null,
  primaryColor: '#0f766e',
  accentColor: '#10b981',
  digitBoxStyle: 'rounded',
  speed: 'normal',
  headerIconMode: 'envelope',
  customHeaderImageDataUrl: null,
  titleInput: 'Vérifiez votre e-mail',
  checkingText: 'Vérification du code...',
  errorTitle: 'Réessayons',
  verifiedTitle: 'Compte vérifié',
  verifiedSubtitle: 'Votre adresse e-mail est confirmée.',
  customAssets: [],
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const SAFE_IMG_DATA_URL_RE = /^data:image\/(webp|gif|png|jpeg|jpg|svg\+xml);base64,[A-Za-z0-9+/=]+$/i;

function isUnsafeSvgBase64(dataUrl: string): boolean {
  if (!/^data:image\/svg\+xml;base64,/i.test(dataUrl)) return false;
  try {
    const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const decoded =
      typeof Buffer !== 'undefined'
        ? Buffer.from(b64, 'base64').toString('utf8')
        : typeof atob === 'function'
          ? atob(b64)
          : '';
    return /<\s*script\b|javascript:|on[a-z]+\s*=|<\s*foreignObject\b|<\s*iframe\b/i.test(decoded);
  } catch {
    return true;
  }
}

export function sanitizeOtpImageDataUrl(raw: unknown, maxLen = OTP_MAX_ASSET_BYTES): string | null {
  if (typeof raw !== 'string') return null;
  const val = raw.trim();
  if (!val || val.length > maxLen) return null;
  if (!SAFE_IMG_DATA_URL_RE.test(val)) return null;
  if (isUnsafeSvgBase64(val)) return null;
  return val;
}

export function isValidLottieAnimationJson(raw: unknown): raw is Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  const hasLayers = Array.isArray(obj.layers) && obj.layers.length > 0;
  const hasDims = typeof obj.w === 'number' && obj.w > 0 && typeof obj.h === 'number' && obj.h > 0;
  const hasFrames = typeof obj.fr === 'number' && obj.fr > 0 && typeof obj.op === 'number';
  if (!hasLayers || !hasDims || !hasFrames) return false;
  try {
    const serialized = JSON.stringify(obj);
    if (serialized.length > OTP_MAX_ASSET_BYTES) return false;
    if (/<\s*script\b|javascript:/i.test(serialized)) return false;
    return true;
  } catch {
    return false;
  }
}

function clampLabel(raw: unknown, fallback: string, maxLen: number): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return s ? s.slice(0, maxLen) : fallback;
}

export function sanitizeOtpDialogDesignConfig(
  raw: unknown,
  fallbackStyle: CitesOtpAnimationStyle = 'petals'
): OtpDialogDesignConfig {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const rawStyle = typeof obj.style === 'string' ? obj.style.trim() : '';
  const style: CitesOtpAnimationStyle = (CITES_OTP_ANIMATION_IDS as readonly string[]).includes(rawStyle)
    ? (rawStyle as CitesOtpAnimationStyle)
    : fallbackStyle;

  const primaryColor =
    typeof obj.primaryColor === 'string' && HEX_COLOR_RE.test(obj.primaryColor.trim())
      ? obj.primaryColor.trim()
      : DEFAULT_OTP_DIALOG_DESIGN_CONFIG.primaryColor;
  const accentColor =
    typeof obj.accentColor === 'string' && HEX_COLOR_RE.test(obj.accentColor.trim())
      ? obj.accentColor.trim()
      : DEFAULT_OTP_DIALOG_DESIGN_CONFIG.accentColor;

  const digitBoxStyle: OtpDigitBoxStyle =
    obj.digitBoxStyle === 'underline' || obj.digitBoxStyle === 'soft' || obj.digitBoxStyle === 'pill'
      ? obj.digitBoxStyle
      : 'rounded';
  const speed: OtpAnimationSpeed =
    obj.speed === 'slow' || obj.speed === 'fast' ? obj.speed : 'normal';
  const headerIconMode: OtpHeaderIconMode =
    obj.headerIconMode === 'shield' ||
    obj.headerIconMode === 'custom-media' ||
    obj.headerIconMode === 'none'
      ? obj.headerIconMode
      : 'envelope';

  const customHeaderImageDataUrl = sanitizeOtpImageDataUrl(obj.customHeaderImageDataUrl, 220_000);

  const rawAssets = Array.isArray(obj.customAssets) ? obj.customAssets : [];
  const customAssets: OtpCustomAsset[] = [];
  const seenIds = new Set<string>();
  for (const item of rawAssets) {
    if (customAssets.length >= OTP_MAX_CUSTOM_ASSETS) break;
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 64) : '';
    const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 60) : '';
    if (!id || !name || seenIds.has(id)) continue;
    const createdAt =
      typeof rec.createdAt === 'string' && rec.createdAt.trim()
        ? rec.createdAt.trim().slice(0, 40)
        : new Date().toISOString();

    if (rec.kind === 'lottie') {
      if (isValidLottieAnimationJson(rec.lottieJson)) {
        seenIds.add(id);
        customAssets.push({
          id,
          name,
          kind: 'lottie',
          lottieJson: rec.lottieJson,
          createdAt,
        });
      }
    } else if (rec.kind === 'image') {
      const safeDataUrl = sanitizeOtpImageDataUrl(rec.dataUrl, OTP_MAX_ASSET_BYTES);
      if (safeDataUrl) {
        seenIds.add(id);
        customAssets.push({
          id,
          name,
          kind: 'image',
          dataUrl: safeDataUrl,
          createdAt,
        });
      }
    }
  }

  const rawActiveCustomId =
    typeof obj.activeCustomAssetId === 'string' ? obj.activeCustomAssetId.trim() : null;
  const activeCustomAssetId =
    rawActiveCustomId && customAssets.some((a) => a.id === rawActiveCustomId)
      ? rawActiveCustomId
      : null;

  return {
    style,
    activeCustomAssetId,
    primaryColor,
    accentColor,
    digitBoxStyle,
    speed,
    headerIconMode,
    customHeaderImageDataUrl,
    titleInput: clampLabel(obj.titleInput, DEFAULT_OTP_DIALOG_DESIGN_CONFIG.titleInput, 64),
    checkingText: clampLabel(obj.checkingText, DEFAULT_OTP_DIALOG_DESIGN_CONFIG.checkingText, 64),
    errorTitle: clampLabel(obj.errorTitle, DEFAULT_OTP_DIALOG_DESIGN_CONFIG.errorTitle, 48),
    verifiedTitle: clampLabel(obj.verifiedTitle, DEFAULT_OTP_DIALOG_DESIGN_CONFIG.verifiedTitle, 64),
    verifiedSubtitle: clampLabel(
      obj.verifiedSubtitle,
      DEFAULT_OTP_DIALOG_DESIGN_CONFIG.verifiedSubtitle,
      140
    ),
    customAssets,
  };
}

export const CITES_IDENTITY_DOC_TYPES: readonly {
  code: string;
  label: string;
  requiresBack: boolean;
}[] = [
  { code: 'CNI', label: "Carte Nationale d'Identité (CNI)", requiresBack: true },
  { code: 'PASSEPORT', label: 'Passeport', requiresBack: false },
  { code: 'CARTE_SEJOUR', label: 'Carte de séjour / Résident', requiresBack: true },
];

export interface CitesApplicantIdentityCheck {
  complete: boolean;
  expired: boolean;
  requiresBack: boolean;
  missingReasons: string[];
}

/** Source de vérité unique client/serveur pour vérifier si le profil d'identité demandeur est complet et valide. */
export function evaluateApplicantIdentityCompleteness(
  profile?: {
    idDocumentType?: string | null;
    idDocumentNumber?: string | null;
    idDocumentExpiryDate?: string | null;
    idDocumentFrontData?: string | null;
    idDocumentBackData?: string | null;
  } | null,
  identityDocTypes?: ReadonlyArray<{
    code: string;
    label?: string;
    meta?: { requiresBack?: boolean };
    requiresBack?: boolean;
  }>
): CitesApplicantIdentityCheck {
  const missingReasons: string[] = [];
  const docType = String(profile?.idDocumentType || '').trim().toUpperCase();
  const docNumber = String(profile?.idDocumentNumber || '').trim();
  const expiryDate = String(profile?.idDocumentExpiryDate || '').trim().slice(0, 10);
  const frontData = String(profile?.idDocumentFrontData || '').trim();
  const backData = String(profile?.idDocumentBackData || '').trim();

  let requiresBack = false;
  if (docType) {
    const customMatch = (identityDocTypes || []).find(
      (it) => String(it.code || '').trim().toUpperCase() === docType
    );
    if (customMatch) {
      requiresBack =
        typeof customMatch.requiresBack === 'boolean'
          ? customMatch.requiresBack
          : Boolean(customMatch.meta?.requiresBack);
    } else {
      const defMatch = CITES_IDENTITY_DOC_TYPES.find((it) => it.code === docType);
      requiresBack = Boolean(defMatch?.requiresBack);
    }
  }

  if (!docType) {
    missingReasons.push("Type de pièce d'identité manquant");
  }
  let expired = false;
  if (!expiryDate || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
    missingReasons.push("Date d'expiration manquante");
  } else if (!isCitesValidUntilAfterRequestDate(expiryDate, getLocalIsoDate())) {
    expired = true;
    missingReasons.push("Pièce d'identité expirée - veuillez mettre à jour avec une pièce valide");
  }
  if (docNumber.length < 3) {
    missingReasons.push('Numéro de pièce manquant');
  }
  if (!frontData) {
    missingReasons.push(requiresBack ? 'Photo Recto de la pièce manquante' : 'Photo de la pièce manquante');
  }
  if (requiresBack && !backData) {
    missingReasons.push('Photo Verso de la pièce manquante');
  }

  return {
    complete: missingReasons.length === 0,
    expired,
    requiresBack,
    missingReasons,
  };
}

export const CITES_REFERENCE_CATEGORIES = [
  'CERTIFICATE_TYPE',
  'DECLARED_ORIGIN',
  'DESCRIPTION_TERM',
  'UNIT',
  'DOC_TYPE',
  'COUNTRY',
  'PERMIT_STATUS',
  'IDENTITY_DOC_TYPE',
  'AGENT_ROLE',
] as const;

export type CitesReferenceCategory = (typeof CITES_REFERENCE_CATEGORIES)[number];

export interface CitesReferenceItem {
  id: number;
  category: CitesReferenceCategory;
  code: string;
  label: string;
  meta: { dialCode?: string; [key: string]: unknown };
  sortOrder: number;
  isActive: boolean;
}

export const CITES_REFERENCE_CATEGORY_META: Record<
  CitesReferenceCategory,
  { label: string; shortLabel: string; description: string; codePlaceholder: string; labelPlaceholder: string }
> = {
  CERTIFICATE_TYPE: {
    label: 'Types de certificat (Case 1 - Autre)',
    shortLabel: 'Certificats',
    description: 'Liste proposée lorsque le demandeur choisit « Autre / Certificat d’origine » en Case 1.',
    codePlaceholder: 'Ex: CERT_ORIGINE',
    labelPlaceholder: "Ex: Certificat d'origine",
  },
  DECLARED_ORIGIN: {
    label: 'Provenances estimées (aide Case 10)',
    shortLabel: 'Provenances',
    description: 'Options simples affichées au demandeur pour indiquer la provenance du spécimen.',
    codePlaceholder: 'Ex: NATURE',
    labelPlaceholder: 'Ex: Prélevé dans la nature',
  },
  DESCRIPTION_TERM: {
    label: 'Modèles de description (Case 9)',
    shortLabel: 'Descriptions',
    description: 'Termes standardisés proposés en Case 9 pour éviter les fautes de saisie (complétables par n° de bague / sexe).',
    codePlaceholder: 'Ex: VIVANT_BAGUE',
    labelPlaceholder: 'Ex: Spécimen vivant bagué',
  },
  UNIT: {
    label: 'Unités de quantité (Case 11)',
    shortLabel: 'Unités',
    description: 'Unités proposées dans les blocs spécimens du formulaire CITES.',
    codePlaceholder: 'Ex: SPECIMENS',
    labelPlaceholder: 'Ex: spécimens',
  },
  DOC_TYPE: {
    label: 'Types de justificatifs légaux',
    shortLabel: 'Justificatifs',
    description: 'Types de pièces jointes disponibles lors du dépôt ou de l’instruction d’un dossier.',
    codePlaceholder: 'Ex: FACTURE_PROFORMA',
    labelPlaceholder: 'Ex: Facture proforma / Contrat',
  },
  COUNTRY: {
    label: 'Pays et indicatifs téléphoniques',
    shortLabel: 'Pays et Indicatifs',
    description: "Liste dynamique des pays (Cases 3a, 4, 12, 12a) et de leurs indicatifs téléphoniques.",
    codePlaceholder: 'Ex: SN',
    labelPlaceholder: 'Ex: Sénégal',
  },
  PERMIT_STATUS: {
    label: 'Statuts des demandes et permis CITES',
    shortLabel: 'Statuts',
    description:
      'Libellés dynamiques affichés dans les filtres et badges (codes système protégés pour préserver le workflow).',
    codePlaceholder: 'Ex: UNDER_REVIEW',
    labelPlaceholder: 'Ex: En instruction',
  },
  IDENTITY_DOC_TYPE: {
    label: "Pièces d'identité du demandeur (KYC)",
    shortLabel: "Pièces d'identité",
    description:
      "Types de pièces d'identité acceptés pour compléter le profil demandeur (avec option Recto/Verso réglable).",
    codePlaceholder: 'Ex: CNI',
    labelPlaceholder: "Ex: Carte Nationale d'Identité (CNI)",
  },
  AGENT_ROLE: {
    label: 'Fonctions internes CITES (Équipe et Rôles)',
    shortLabel: 'Fonctions CITES',
    description:
      "Libellés dynamiques des fonctions attribuées aux agents dans l'onglet Équipe et Rôles (codes système protégés pour préserver les habilitations).",
    codePlaceholder: 'Ex: BORDER_OFFICER',
    labelPlaceholder: 'Ex: Contrôleur frontalier (Case 14)',
  },
};

export interface CitesComplianceInput {
  permitType?: string;
  otherPermitType?: string | null;
  specialConditions?: string | null;
  /** Exige que la taxonomie officielle (Cases 7, 8, 10) soit renseignée par l'agent avant signature/délivrance. */
  requireTaxonomy?: boolean;
  items?: Array<{
    blockLabel?: string;
    scientificName?: string | null;
    commonName?: string | null;
    declaredLabel?: string | null;
    appendix?: string | null;
    sourceCode?: string | null;
    originCountry?: string | null;
  }>;
}

/**
 * Validations réglementaires CITES (Résolution Conf. 12.3 Rév. CoP19) partagées client/serveur.
 * Retourne un tableau de messages d'erreur bloquants (vide si conforme).
 */
export function validateCitesComplianceRules(input: CitesComplianceInput): string[] {
  const errors: string[] = [];
  const items = Array.isArray(input.items) ? input.items : [];

  if (input.permitType === 'OTHER' && !String(input.otherPermitType || '').trim()) {
    errors.push("Case 1 : veuillez préciser le type de certificat lorsque « Autre » est sélectionné.");
  }

  if (input.requireTaxonomy) {
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const lbl = it.blockLabel || String(i + 1);
      if (!String(it.scientificName || '').trim() || !String(it.commonName || '').trim()) {
        errors.push(
          `Cases 7/8 (Bloc ${lbl}) : l'instructeur doit sélectionner officiellement l'espèce (nom scientifique et nom commun) avant signature.`
        );
      }
      if (!['I', 'II', 'III'].includes(String(it.appendix || '').toUpperCase())) {
        errors.push(
          `Case 10 (Bloc ${lbl}) : l'Annexe CITES (I, II ou III) doit être renseignée avant signature.`
        );
      }
      if (!String(it.sourceCode || '').trim()) {
        errors.push(
          `Case 10 (Bloc ${lbl}) : le code source CITES doit être renseigné avant signature.`
        );
      }
    }
  }

  const hasUnknownSource = items.some((it) => String(it.sourceCode || '').toUpperCase() === 'U');
  if (hasUnknownSource && String(input.specialConditions || '').trim().length < 5) {
    errors.push(
      'Case 5 et 10 : le code source « U » (source inconnue) doit obligatoirement être justifié dans les Conditions particulières (Case 5).'
    );
  }

  if (input.permitType === 'REEXPORT') {
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!String(it.originCountry || '').trim()) {
        const nameHint = it.scientificName || it.declaredLabel || '';
        errors.push(
          `Case 12 (Bloc ${it.blockLabel || i + 1}${nameHint ? ` - ${nameHint}` : ''}) : le pays d'origine est obligatoire pour un certificat de réexportation.`
        );
      }
    }
  }

  return errors;
}

export type CitesPdfPresetId = 'senegal_default' | 'morocco_anef';

export type CitesPdfSectionId =
  | 'header_1_2'
  | 'parties_3_4'
  | 'conditions_5_6'
  | 'specimens_7_12'
  | 'issuance_13'
  | 'border_14_15';

export type CitesPdfCase13Slot = 'authority' | 'signature' | 'qr';
export type CitesPdfTextAlign = 'left' | 'center' | 'right';

export interface CitesPdfFieldAlignments {
  case2ValidUntil: CitesPdfTextAlign;
  case3Importer: CitesPdfTextAlign;
  case4Exporter: CitesPdfTextAlign;
  case5Conditions: CitesPdfTextAlign;
  case5aPurpose: CitesPdfTextAlign;
  case5bStamp: CitesPdfTextAlign;
  case6Authority: CitesPdfTextAlign;
  case15Lta: CitesPdfTextAlign;
}

export const DEFAULT_CITES_PDF_ALIGNMENTS_SENEGAL: CitesPdfFieldAlignments = {
  case2ValidUntil: 'left',
  case3Importer: 'left',
  case4Exporter: 'left',
  case5Conditions: 'left',
  case5aPurpose: 'left',
  case5bStamp: 'left',
  case6Authority: 'center',
  case15Lta: 'center',
};

export const PRESET_CITES_PDF_ALIGNMENTS_MOROCCO: CitesPdfFieldAlignments = {
  case2ValidUntil: 'center',
  case3Importer: 'left',
  case4Exporter: 'left',
  case5Conditions: 'left',
  case5aPurpose: 'center',
  case5bStamp: 'center',
  case6Authority: 'center',
  case15Lta: 'center',
};

export const CITES_PDF_SECTION_IDS: readonly CitesPdfSectionId[] = [
  'header_1_2',
  'parties_3_4',
  'conditions_5_6',
  'specimens_7_12',
  'issuance_13',
  'border_14_15',
] as const;

export const CITES_PDF_CASE13_SLOTS: readonly CitesPdfCase13Slot[] = [
  'authority',
  'signature',
  'qr',
] as const;

export const CITES_PDF_SECTION_META: Record<
  CitesPdfSectionId,
  { label: string; description: string }
> = {
  header_1_2: {
    label: 'En-tête CITES et Cases 1 / 2',
    description: 'Logo CITES, titre officiel, cases à cocher du type, numéro et date de validité.',
  },
  parties_3_4: {
    label: 'Cases 3 / 3a (Importateur) et 4 (Exportateur)',
    description: "Identité, adresse et pays de l'importateur et de l'exportateur.",
  },
  conditions_5_6: {
    label: 'Cases 5 / 5a / 5b et 6 (Organe de gestion)',
    description: "Conditions particulières, but, timbre de sécurité et coordonnées de l'organe CITES.",
  },
  specimens_7_12: {
    label: 'Tableau Spécimens (Blocs A, B, C - Cases 7 à 12a)',
    description: "Espèces, descriptions, Annexes/Sources, quantités, quotas et origines.",
  },
  issuance_13: {
    label: 'Case 13 (Délivrance, Signature et QR Code)',
    description: 'Autorité émettrice, lieu/date, signature habilitée, cachet et QR Code.',
  },
  border_14_15: {
    label: 'Cases 14 et 15 (Imputation frontalière et LTA)',
    description: 'Tableau des quantités imputées à la frontière, visa douanier/DEFCCS et LTA.',
  },
};

export interface CitesPdfCustomLabels {
  citesWordmark: string;
  headerTitleLine1: string;
  headerTitleLine2: string;
  headerTitleLine3: string;
  headerSubtitleLine1: string;
  headerSubtitleLine2: string;
  case1Title: string;
  checkboxExport: string;
  checkboxReexport: string;
  checkboxImport: string;
  checkboxOther: string;
  checkboxOriginPermit: string;
  checkboxOriginCert: string;
  permitNumberLabel: string;
  case2Title: string;
  case3Title: string;
  case3aTitle: string;
  case4Title: string;
  case5Title: string;
  case5aTitle: string;
  case5bTitle: string;
  case6Title: string;
  colBlock: string;
  colSpeciesTop: string;
  colSpeciesSub: string;
  colDescTop: string;
  colDescSub: string;
  colAppendixTop: string;
  colAppendixSub: string;
  colQtyTop: string;
  colQtySub: string;
  colQuotaTop: string;
  colQuotaSub: string;
  case12Title: string;
  case12aTitle: string;
  footnoteCase12: string;
  case13Title: string;
  case13SignatoryHeading: string;
  case13StampHeading: string;
  case13QrHeading: string;
  case13QrScanHint: string;
  case14Title: string;
  case14Subtitle: string;
  case14PostLabel: string;
  case15Title: string;
  case15Subtitle: string;
  rectoFooterPrefix: string;
  versoTitle: string;
  versoSubtitle: string;
  versoFooterFr: string;
  versoFooterEn: string;
}

export interface CitesPdfTemplateConfig {
  preset: CitesPdfPresetId;
  accentColor: string;
  borderColor: string;
  tableHeaderBg: string;
  showTopBanner: boolean;
  bannerHeightMm: number;
  bannerColorLeft: string;
  bannerColorCenter: string;
  bannerColorRight: string;
  showSenegalStar: boolean;
  starColor: string;
  showStatusBanner: boolean;
  showOriginCheckboxes: boolean;
  showWatermark: boolean;
  watermarkText: string;
  watermarkAngle: number;
  watermarkImageData: string | null;
  citesLogoData: string | null;
  citesLogoWidthMm: number;
  authorityLogoData: string | null;
  authorityLogoHeightMm: number;
  authorityLogoAlign: 'left' | 'center' | 'right';
  sectionOrder: CitesPdfSectionId[];
  hiddenSections: CitesPdfSectionId[];
  swapHeaderSides: boolean;
  swapPartiesSides: boolean;
  swapConditionsSides: boolean;
  swapBorderSides: boolean;
  case13Order: CitesPdfCase13Slot[];
  showRectoFooter: boolean;
  showVerso: boolean;
  customVersoLeftText: string;
  customVersoRightText: string;
  fieldAlignments: CitesPdfFieldAlignments;
  labels: CitesPdfCustomLabels;
}

export const DEFAULT_CITES_PDF_LABELS_SENEGAL: CitesPdfCustomLabels = {
  citesWordmark: 'CITES',
  headerTitleLine1: 'CONVENTION SUR LE COMMERCE INTERNATIONAL',
  headerTitleLine2: 'DES ESPÈCES DE FAUNE ET DE FLORE SAUVAGES',
  headerTitleLine3: "MENACÉES D'EXTINCTION",
  headerSubtitleLine1: 'Convention on International Trade in Endangered Species',
  headerSubtitleLine2: 'of Wild Fauna and Flora (Rés. Conf. 12.3 Rév. CoP19)',
  case1Title: '1. PERMIS / CERTIFICAT (Cocher la case appropriée)',
  checkboxExport: 'EXPORTATION',
  checkboxReexport: 'RÉEXPORTATION',
  checkboxImport: 'IMPORTATION',
  checkboxOther: "AUTRE / CERT. D'ORIGINE",
  checkboxOriginPermit: "PERMIS D'ORIGINE",
  checkboxOriginCert: "CERTIFICAT D'ORIGINE",
  permitNumberLabel: 'N° UNIQUE DU PERMIS :',
  case2Title: "2. Valable jusqu'au / Valid until :",
  case3Title: '3. IMPORTATEUR (Nom et Adresse / Name and Address)',
  case3aTitle: "3a. PAYS D'IMPORTATION :",
  case4Title: '4. EXPORTATEUR (Nom, Adresse et Pays / Name, Address and Country)',
  case5Title: '5. CONDITIONS PARTICULIÈRES / Special conditions',
  case5aTitle: '5a. But de la transaction',
  case5bTitle: '5b. Timbre de sécurité N°',
  case6Title: "6. Nom, adresse et pays de l'organe de gestion / Management Authority",
  colBlock: 'Bloc',
  colSpeciesTop: '7/8. Nom scientifique et nom commun',
  colSpeciesSub: "de l'animal ou de la plante",
  colDescTop: '9. Description des parties ou produits',
  colDescSub: "ou N° d'identification (marques, sexe)",
  colAppendixTop: '10. Annexe',
  colAppendixSub: '& Source',
  colQtyTop: '11. Quantité',
  colQtySub: '(et unité)',
  colQuotaTop: '11a. Total',
  colQuotaSub: 'exp./quota',
  case12Title: "12. Pays d'origine* / Permis N° / Date :",
  case12aTitle: '12a. Pays de provenance / Certificat N° / Date :',
  footnoteCase12:
    '* Pays dans lequel les spécimens ont été prélevés dans la nature, sont nés et ont été élevés en captivité ou reproduits artificiellement (seulement en cas de réexportation).',
  case13Title: "13. Ce permis est délivré par l'autorité suivante / Issued by :",
  case13SignatoryHeading: 'Signataire habilité (notifié au Secrétariat CITES) :',
  case13StampHeading: 'Signature et Cachet officiel',
  case13QrHeading: 'Vérification QR CITES',
  case13QrScanHint: 'Scanner pour vérifier',
  case14Title: '14. Réservé au contrôle frontalier (DEFCCS AIBD / Poste frontalier)',
  case14Subtitle: 'Approbation de la quantité réellement exportée, réexportée ou importée :',
  case14PostLabel: 'Poste de sortie / entrée :',
  case15Title: '15. Connaissement / Lettre de transport aérien',
  case15Subtitle: 'Bill of Lading / Air Waybill Number (LTA) :',
  rectoFooterPrefix: 'Document généré par le système e-CITES Sénégal (SYSCoDi / DEFCCS) - Vérification internationale :',
  versoTitle: 'Instructions et explications / Instructions and explanations',
  versoSubtitle: '(Elles correspondent aux numéros des rubriques du formulaire - Résolution Conf. 12.3 Rév. CoP19)',
  versoFooterFr: "APRÈS UTILISATION, CE DOCUMENT DOIT ÊTRE RETOURNÉ À UN ORGANE DE GESTION DU PAYS D'IMPORTATION.",
  versoFooterEn: 'AFTER USE, THIS DOCUMENT MUST BE RETURNED TO A MANAGEMENT AUTHORITY OF THE IMPORTING COUNTRY.',
};

export const DEFAULT_CITES_PDF_TEMPLATE_SENEGAL: CitesPdfTemplateConfig = {
  preset: 'senegal_default',
  accentColor: '#0F766E',
  borderColor: '#1E293B',
  tableHeaderBg: '#F1F5F9',
  showTopBanner: true,
  bannerHeightMm: 3.4,
  bannerColorLeft: '#00853F',
  bannerColorCenter: '#FDEF42',
  bannerColorRight: '#E31B23',
  showSenegalStar: true,
  starColor: '#00853F',
  showStatusBanner: true,
  showOriginCheckboxes: false,
  showWatermark: true,
  watermarkText: 'e-CITES SÉNÉGAL - DEFCCS',
  watermarkAngle: 34,
  watermarkImageData: null,
  citesLogoData: null,
  citesLogoWidthMm: 20,
  authorityLogoData: null,
  authorityLogoHeightMm: 9,
  authorityLogoAlign: 'center',
  sectionOrder: [...CITES_PDF_SECTION_IDS],
  hiddenSections: [],
  swapHeaderSides: false,
  swapPartiesSides: false,
  swapConditionsSides: false,
  swapBorderSides: false,
  case13Order: [...CITES_PDF_CASE13_SLOTS],
  showRectoFooter: true,
  showVerso: true,
  customVersoLeftText: '',
  customVersoRightText: '',
  fieldAlignments: { ...DEFAULT_CITES_PDF_ALIGNMENTS_SENEGAL },
  labels: { ...DEFAULT_CITES_PDF_LABELS_SENEGAL },
};

export const PRESET_CITES_PDF_TEMPLATE_MOROCCO: CitesPdfTemplateConfig = {
  preset: 'morocco_anef',
  accentColor: '#0F5132',
  borderColor: '#111827',
  tableHeaderBg: '#F8FAFC',
  showTopBanner: false,
  bannerHeightMm: 3.4,
  bannerColorLeft: '#00853F',
  bannerColorCenter: '#FDEF42',
  bannerColorRight: '#E31B23',
  showSenegalStar: true,
  starColor: '#00853F',
  showStatusBanner: false,
  showOriginCheckboxes: true,
  showWatermark: true,
  watermarkText: 'e-CITES',
  watermarkAngle: 0,
  watermarkImageData: null,
  citesLogoData: null,
  citesLogoWidthMm: 22,
  authorityLogoData: null,
  authorityLogoHeightMm: 10,
  authorityLogoAlign: 'center',
  sectionOrder: [...CITES_PDF_SECTION_IDS],
  hiddenSections: [],
  swapHeaderSides: false,
  swapPartiesSides: false,
  swapConditionsSides: false,
  swapBorderSides: false,
  case13Order: ['authority', 'qr', 'signature'],
  showRectoFooter: false,
  showVerso: true,
  customVersoLeftText: '',
  customVersoRightText: '',
  fieldAlignments: { ...PRESET_CITES_PDF_ALIGNMENTS_MOROCCO },
  labels: {
    ...DEFAULT_CITES_PDF_LABELS_SENEGAL,
    case1Title: '',
    checkboxOther: 'AUTRE',
    permitNumberLabel: 'N° :',
    case2Title: "2. valable jusqu'au",
    case3Title: '3. IMPORTATEUR (Nom et Adresse)',
    case3aTitle: "3a. PAYS D'IMPORTATION",
    case4Title: '4. EXPORTATEUR (Nom et Adresse, Pays)',
    case5Title: '5. CONDITIONS PARTICULIÈRES',
    case5aTitle: '5a. But de la transaction',
    case5bTitle: '5b. Timbre de sécurité n°',
    case6Title: "6. Nom, adresse et pays de l'organe de gestion",
    colSpeciesTop: '7/8. Nom scientifique et nom commun',
    colSpeciesSub: "de l'animal ou de la plante",
    colDescTop: '9. Description des parties ou',
    colDescSub: "produits ou n° d'identification",
    colAppendixTop: '10. Annexe et',
    colAppendixSub: 'source (voir verso)',
    colQtyTop: '11. Quantité',
    colQtySub: "(y compris l'unité)",
    colQuotaTop: '11a. Total',
    colQuotaSub: 'exporté/quota',
    case13Title: "13. Ce permis est délivré par l'autorité suivante :",
    case13StampHeading: 'Signature et cachet officiel',
    case14Title: "14. Réservé à l'Administration des Douanes / Contrôle frontalier",
    case14Subtitle: 'Approbation de la quantité exportée ou importée',
    case14PostLabel: "Bureau douanier d'exportation ou d'importation",
    case15Title: '15. Connaissement / Lettre de transport aérien',
    case15Subtitle: '',
    versoTitle: 'Instructions et explications',
    versoSubtitle: '(Elles correspondent aux numéros des rubriques du formulaire)',
  },
};

function sanitizeHexColor(value: unknown, fallback: string): string {
  const s = String(value || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : fallback;
}

function sanitizeImageDataUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > 1_200_000) return null;
  return /^data:image\/(png|jpeg|jpg);base64,/i.test(trimmed) ? trimmed : null;
}

export function normalizeCitesPdfTemplateConfig(raw: unknown): CitesPdfTemplateConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const preset: CitesPdfPresetId = obj.preset === 'morocco_anef' ? 'morocco_anef' : 'senegal_default';
  const base =
    preset === 'morocco_anef' ? PRESET_CITES_PDF_TEMPLATE_MOROCCO : DEFAULT_CITES_PDF_TEMPLATE_SENEGAL;

  const rawOrder = Array.isArray(obj.sectionOrder) ? obj.sectionOrder : base.sectionOrder;
  const validOrder: CitesPdfSectionId[] = [];
  for (const s of rawOrder) {
    if ((CITES_PDF_SECTION_IDS as readonly string[]).includes(s) && !validOrder.includes(s as CitesPdfSectionId)) {
      validOrder.push(s as CitesPdfSectionId);
    }
  }
  for (const s of CITES_PDF_SECTION_IDS) {
    if (!validOrder.includes(s)) validOrder.push(s);
  }

  const rawHidden = Array.isArray(obj.hiddenSections) ? obj.hiddenSections : base.hiddenSections;
  const validHidden = Array.from(
    new Set(
      rawHidden.filter((s: unknown): s is CitesPdfSectionId =>
        (CITES_PDF_SECTION_IDS as readonly string[]).includes(String(s))
      )
    )
  );

  const rawCase13 = Array.isArray(obj.case13Order) ? obj.case13Order : base.case13Order;
  const validCase13: CitesPdfCase13Slot[] = [];
  for (const s of rawCase13) {
    if ((CITES_PDF_CASE13_SLOTS as readonly string[]).includes(s) && !validCase13.includes(s as CitesPdfCase13Slot)) {
      validCase13.push(s as CitesPdfCase13Slot);
    }
  }
  for (const s of CITES_PDF_CASE13_SLOTS) {
    if (!validCase13.includes(s)) validCase13.push(s);
  }

  const rawLabels = obj.labels && typeof obj.labels === 'object' ? (obj.labels as Record<string, unknown>) : {};
  const labels = { ...base.labels } as CitesPdfCustomLabels;
  (Object.keys(base.labels) as Array<keyof CitesPdfCustomLabels>).forEach((k) => {
    if (typeof rawLabels[k] === 'string') {
      labels[k] = String(rawLabels[k]).slice(0, 320);
    }
  });

  const align = obj.authorityLogoAlign;
  const authorityLogoAlign: 'left' | 'center' | 'right' =
    align === 'left' || align === 'right' || align === 'center' ? align : base.authorityLogoAlign;

  const rawAligns =
    obj.fieldAlignments && typeof obj.fieldAlignments === 'object'
      ? (obj.fieldAlignments as Record<string, unknown>)
      : {};
  const pickAlign = (val: unknown, fallback: CitesPdfTextAlign): CitesPdfTextAlign =>
    val === 'left' || val === 'center' || val === 'right' ? val : fallback;
  const fieldAlignments: CitesPdfFieldAlignments = {
    case2ValidUntil: pickAlign(rawAligns.case2ValidUntil, base.fieldAlignments.case2ValidUntil),
    case3Importer: pickAlign(rawAligns.case3Importer, base.fieldAlignments.case3Importer),
    case4Exporter: pickAlign(rawAligns.case4Exporter, base.fieldAlignments.case4Exporter),
    case5Conditions: pickAlign(rawAligns.case5Conditions, base.fieldAlignments.case5Conditions),
    case5aPurpose: pickAlign(rawAligns.case5aPurpose, base.fieldAlignments.case5aPurpose),
    case5bStamp: pickAlign(rawAligns.case5bStamp, base.fieldAlignments.case5bStamp),
    case6Authority: pickAlign(rawAligns.case6Authority, base.fieldAlignments.case6Authority),
    case15Lta: pickAlign(rawAligns.case15Lta, base.fieldAlignments.case15Lta),
  };

  return {
    preset,
    accentColor: sanitizeHexColor(obj.accentColor, base.accentColor),
    borderColor: sanitizeHexColor(obj.borderColor, base.borderColor),
    tableHeaderBg: sanitizeHexColor(obj.tableHeaderBg, base.tableHeaderBg),
    showTopBanner: typeof obj.showTopBanner === 'boolean' ? obj.showTopBanner : base.showTopBanner,
    bannerHeightMm: Math.max(1.8, Math.min(6.5, Number(obj.bannerHeightMm) || base.bannerHeightMm)),
    bannerColorLeft: sanitizeHexColor(obj.bannerColorLeft, base.bannerColorLeft),
    bannerColorCenter: sanitizeHexColor(obj.bannerColorCenter, base.bannerColorCenter),
    bannerColorRight: sanitizeHexColor(obj.bannerColorRight, base.bannerColorRight),
    showSenegalStar: typeof obj.showSenegalStar === 'boolean' ? obj.showSenegalStar : base.showSenegalStar,
    starColor: sanitizeHexColor(obj.starColor, base.starColor),
    showStatusBanner: typeof obj.showStatusBanner === 'boolean' ? obj.showStatusBanner : base.showStatusBanner,
    showOriginCheckboxes:
      typeof obj.showOriginCheckboxes === 'boolean' ? obj.showOriginCheckboxes : base.showOriginCheckboxes,
    showWatermark: typeof obj.showWatermark === 'boolean' ? obj.showWatermark : base.showWatermark,
    watermarkText: typeof obj.watermarkText === 'string' ? obj.watermarkText.slice(0, 80) : base.watermarkText,
    watermarkAngle: Math.max(
      -60,
      Math.min(60, typeof obj.watermarkAngle === 'number' ? obj.watermarkAngle : base.watermarkAngle)
    ),
    watermarkImageData: sanitizeImageDataUrl(obj.watermarkImageData),
    citesLogoData: sanitizeImageDataUrl(obj.citesLogoData),
    citesLogoWidthMm: Math.max(12, Math.min(34, Number(obj.citesLogoWidthMm) || base.citesLogoWidthMm)),
    authorityLogoData: sanitizeImageDataUrl(obj.authorityLogoData),
    authorityLogoHeightMm: Math.max(5, Math.min(16, Number(obj.authorityLogoHeightMm) || base.authorityLogoHeightMm)),
    authorityLogoAlign,
    sectionOrder: validOrder,
    hiddenSections: validHidden,
    swapHeaderSides: typeof obj.swapHeaderSides === 'boolean' ? obj.swapHeaderSides : base.swapHeaderSides,
    swapPartiesSides: typeof obj.swapPartiesSides === 'boolean' ? obj.swapPartiesSides : base.swapPartiesSides,
    swapConditionsSides:
      typeof obj.swapConditionsSides === 'boolean' ? obj.swapConditionsSides : base.swapConditionsSides,
    swapBorderSides: typeof obj.swapBorderSides === 'boolean' ? obj.swapBorderSides : base.swapBorderSides,
    case13Order: validCase13,
    showRectoFooter: typeof obj.showRectoFooter === 'boolean' ? obj.showRectoFooter : base.showRectoFooter,
    showVerso: typeof obj.showVerso === 'boolean' ? obj.showVerso : base.showVerso,
    customVersoLeftText:
      typeof obj.customVersoLeftText === 'string' ? obj.customVersoLeftText.slice(0, 6000) : base.customVersoLeftText,
    customVersoRightText:
      typeof obj.customVersoRightText === 'string'
        ? obj.customVersoRightText.slice(0, 6000)
        : base.customVersoRightText,
    fieldAlignments,
    labels,
  };
}

/**
 * Catégories de flux prises en charge au niveau du guichet frontalier / base.
 * Seul le flux 'CITES' utilise le modèle PDF officiel CITES et entre dans le Rapport Annuel Genève.
 */
export type CitesFluxCategory = 'CITES' | 'HORS_CITES' | 'ARTS_DIVERS';

export const CITES_FLUX_CATEGORIES: Record<
  CitesFluxCategory,
  { code: string; label: string; shortLabel: string; description: string; badgeClass: string }
> = {
  CITES: {
    code: 'CITES',
    label: 'Permis / Certificat CITES (Annexes I, II, III)',
    shortLabel: 'CITES',
    description: 'Inclus dans le Rapport Annuel officiel CITES (format officiel réservé exclusivement à ce flux).',
    badgeClass: 'bg-teal-100 text-teal-900 border-teal-300',
  },
  HORS_CITES: {
    code: 'HC',
    label: 'Hors CITES (Autorisation / espèces non inscrites)',
    shortLabel: 'Hors CITES',
    description: 'Ex. concombres de mer séchés, oiseaux hors annexe. Registre distinct, exclu du rapport Genève.',
    badgeClass: 'bg-sky-100 text-sky-900 border-sky-300',
  },
  ARTS_DIVERS: {
    code: 'ART',
    label: "Objets d'art en bois et Produits divers",
    shortLabel: 'Arts et Divers',
    description: 'Ex. artisanat bois, vannerie, poudres et huiles végétales (moringa, hibiscus, baobab, soump).',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
  },
};

export const DEFAULT_CITES_NUMBER_PATTERN = '{CC}-{YYYY}-{TYPE}-{SEQ:5}';
export const DEFAULT_NON_CITES_NUMBER_PATTERN = '{CC}-{CAT}-{YYYY}-{SEQ:5}';

/**
 * Formate un numéro de permis ou d'autorisation selon un gabarit dynamique.
 * Jetons supportés : {CC}, {YYYY}, {YY}, {TYPE}, {CAT}, {SEQ:N} (ou {SEQ}).
 */
export function formatPermitNumberFromPattern(
  rawPattern: string | null | undefined,
  params: {
    countryCode?: string | null;
    year?: number;
    typePrefix?: string | null;
    fluxCategory?: CitesFluxCategory;
    seq: number;
  }
): string {
  const fluxCategory: CitesFluxCategory = params.fluxCategory || 'CITES';
  const fallback =
    fluxCategory === 'CITES' ? DEFAULT_CITES_NUMBER_PATTERN : DEFAULT_NON_CITES_NUMBER_PATTERN;
  const cleanedPattern = String(rawPattern || '')
    .trim()
    .slice(0, 64) || fallback;
  const cc =
    String(params.countryCode || 'SN')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 4) || 'SN';
  const year = Number.isFinite(params.year) ? Number(params.year) : new Date().getFullYear();
  const yy = String(year).slice(-2);
  const type =
    String(params.typePrefix || 'EXP')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6) || 'EXP';
  const cat = CITES_FLUX_CATEGORIES[fluxCategory]?.code || 'HC';

  let out = cleanedPattern
    .replace(/\{CC\}/gi, cc)
    .replace(/\{YYYY\}/gi, String(year))
    .replace(/\{YY\}/gi, yy)
    .replace(/\{TYPE\}/gi, type)
    .replace(/\{CAT\}/gi, cat)
    .replace(/\{SEQ(?::(\d+))?\}/gi, (_m, widthRaw) => {
      const width = Math.max(1, Math.min(10, Number(widthRaw || 5)));
      return String(Math.max(1, params.seq)).padStart(width, '0');
    });

  // Assainissement conservant uniquement lettres, chiffres, tirets et slash
  out = out.replace(/[^A-Za-z0-9\-/]/g, '').replace(/--+/g, '-');
  if (!out) {
    return `${cc}-${year}-${type}-${String(Math.max(1, params.seq)).padStart(5, '0')}`;
  }
  return out.toUpperCase();
}



