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
    label: 'Délivré & Signé',
    enLabel: 'Issued & Signed',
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
    description: 'Émission des avis de non-préjudice (NDF) sur les espèces Annexe I & II.',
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
] as const;

export type CitesOtpAnimationStyle = (typeof CITES_OTP_ANIMATION_STYLES)[number]['id'];

export const CITES_OTP_ANIMATION_IDS = CITES_OTP_ANIMATION_STYLES.map((s) => s.id) as [
  CitesOtpAnimationStyle,
  ...CitesOtpAnimationStyle[],
];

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
    label: 'Pays & indicatifs téléphoniques',
    shortLabel: 'Pays & Indicatifs',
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
      'Case 5 & 10 : le code source « U » (source inconnue) doit obligatoirement être justifié dans les Conditions particulières (Case 5).'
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

