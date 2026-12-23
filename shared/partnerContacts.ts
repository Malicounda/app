export interface PartnerCountryOption {
  code: string;
  name: string;
  dialCode: string;
  flag: string;
}

export interface PartnerContactRecord {
  id: string;
  firstName: string;
  lastName: string;
  roleTitle?: string;
  countryCode: string;
  countryName: string;
  dialCode: string;
  phone?: string;
  email?: string;
}

export const PARTNER_COUNTRY_OPTIONS: PartnerCountryOption[] = [
  { code: 'SN', name: 'Sénégal', dialCode: '+221', flag: '🇸🇳' },
  { code: 'FR', name: 'France', dialCode: '+33', flag: '🇫🇷' },
  { code: 'CI', name: "Côte d'Ivoire", dialCode: '+225', flag: '🇨🇮' },
  { code: 'ML', name: 'Mali', dialCode: '+223', flag: '🇲🇱' },
  { code: 'MR', name: 'Mauritanie', dialCode: '+222', flag: '🇲🇷' },
  { code: 'GM', name: 'Gambie', dialCode: '+220', flag: '🇬🇲' },
  { code: 'GN', name: 'Guinée', dialCode: '+224', flag: '🇬🇳' },
  { code: 'GW', name: 'Guinée-Bissau', dialCode: '+245', flag: '🇬🇼' },
  { code: 'BF', name: 'Burkina Faso', dialCode: '+226', flag: '🇧🇫' },
  { code: 'NE', name: 'Niger', dialCode: '+227', flag: '🇳🇪' },
  { code: 'TG', name: 'Togo', dialCode: '+228', flag: '🇹🇬' },
  { code: 'BJ', name: 'Bénin', dialCode: '+229', flag: '🇧🇯' },
  { code: 'CV', name: 'Cap-Vert', dialCode: '+238', flag: '🇨🇻' },
  { code: 'MA', name: 'Maroc', dialCode: '+212', flag: '🇲🇦' },
  { code: 'DZ', name: 'Algérie', dialCode: '+213', flag: '🇩🇿' },
  { code: 'TN', name: 'Tunisie', dialCode: '+216', flag: '🇹🇳' },
  { code: 'EG', name: 'Égypte', dialCode: '+20', flag: '🇪🇬' },
  { code: 'CM', name: 'Cameroun', dialCode: '+237', flag: '🇨🇲' },
  { code: 'GA', name: 'Gabon', dialCode: '+241', flag: '🇬🇦' },
  { code: 'CG', name: 'Congo', dialCode: '+242', flag: '🇨🇬' },
  { code: 'CD', name: 'RD Congo', dialCode: '+243', flag: '🇨🇩' },
  { code: 'TD', name: 'Tchad', dialCode: '+235', flag: '🇹🇩' },
  { code: 'GH', name: 'Ghana', dialCode: '+233', flag: '🇬🇭' },
  { code: 'NG', name: 'Nigeria', dialCode: '+234', flag: '🇳🇬' },
  { code: 'KE', name: 'Kenya', dialCode: '+254', flag: '🇰🇪' },
  { code: 'ZA', name: 'Afrique du Sud', dialCode: '+27', flag: '🇿🇦' },
  { code: 'RW', name: 'Rwanda', dialCode: '+250', flag: '🇷🇼' },
  { code: 'ET', name: 'Éthiopie', dialCode: '+251', flag: '🇪🇹' },
  { code: 'MG', name: 'Madagascar', dialCode: '+261', flag: '🇲🇬' },
  { code: 'BE', name: 'Belgique', dialCode: '+32', flag: '🇧🇪' },
  { code: 'CH', name: 'Suisse', dialCode: '+41', flag: '🇨🇭' },
  { code: 'LU', name: 'Luxembourg', dialCode: '+352', flag: '🇱🇺' },
  { code: 'ES', name: 'Espagne', dialCode: '+34', flag: '🇪🇸' },
  { code: 'IT', name: 'Italie', dialCode: '+39', flag: '🇮🇹' },
  { code: 'DE', name: 'Allemagne', dialCode: '+49', flag: '🇩🇪' },
  { code: 'GB', name: 'Royaume-Uni', dialCode: '+44', flag: '🇬🇧' },
  { code: 'PT', name: 'Portugal', dialCode: '+351', flag: '🇵🇹' },
  { code: 'NL', name: 'Pays-Bas', dialCode: '+31', flag: '🇳🇱' },
  { code: 'SE', name: 'Suède', dialCode: '+46', flag: '🇸🇪' },
  { code: 'NO', name: 'Norvège', dialCode: '+47', flag: '🇳🇴' },
  { code: 'DK', name: 'Danemark', dialCode: '+45', flag: '🇩🇰' },
  { code: 'US', name: 'États-Unis', dialCode: '+1', flag: '🇺🇸' },
  { code: 'CA', name: 'Canada', dialCode: '+1', flag: '🇨🇦' },
  { code: 'BR', name: 'Brésil', dialCode: '+55', flag: '🇧🇷' },
  { code: 'AE', name: 'Émirats arabes unis', dialCode: '+971', flag: '🇦🇪' },
  { code: 'SA', name: 'Arabie saoudite', dialCode: '+966', flag: '🇸🇦' },
  { code: 'QA', name: 'Qatar', dialCode: '+974', flag: '🇶🇦' },
  { code: 'TR', name: 'Turquie', dialCode: '+90', flag: '🇹🇷' },
  { code: 'CN', name: 'Chine', dialCode: '+86', flag: '🇨🇳' },
  { code: 'JP', name: 'Japon', dialCode: '+81', flag: '🇯🇵' },
  { code: 'IN', name: 'Inde', dialCode: '+91', flag: '🇮🇳' },
  { code: 'KR', name: 'Corée du Sud', dialCode: '+82', flag: '🇰🇷' },
  { code: 'AU', name: 'Australie', dialCode: '+61', flag: '🇦🇺' },
];

const SORTED_COUNTRIES_BY_DIAL_DESC = [...PARTNER_COUNTRY_OPTIONS].sort(
  (a, b) => b.dialCode.length - a.dialCode.length
);

export function findPartnerCountryByCode(code?: string | null): PartnerCountryOption | null {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return null;
  return PARTNER_COUNTRY_OPTIONS.find((c) => c.code === clean) || null;
}

export function inferPartnerCountryFromPhone(rawPhone?: string | null): PartnerCountryOption | null {
  const str = String(rawPhone || '').trim();
  if (!str || str.includes('@')) return null;
  const digits = str.replace(/\D+/g, '');
  if (!digits) return null;
  const withPlus = `+${digits.startsWith('00') ? digits.slice(2) : digits}`;
  for (const country of SORTED_COUNTRIES_BY_DIAL_DESC) {
    if (withPlus.startsWith(country.dialCode)) {
      return country;
    }
  }
  return null;
}

export function normalizePartnerEmailValue(raw: unknown): string {
  const lower = String(raw ?? '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(lower) ? lower : '';
}

export function normalizePartnerInternationalPhone(raw: unknown, defaultDialCode?: string): string {
  const str = String(raw ?? '').trim();
  if (!str || str.includes('@')) return '';
  const hasPlus = str.startsWith('+');
  const digits = str.replace(/\D+/g, '');
  if (digits.length < 6 || digits.length > 15) return '';

  if (hasPlus) {
    return `+${digits}`;
  }
  if (digits.startsWith('00') && digits.length >= 9) {
    return `+${digits.slice(2)}`;
  }

  const dialDigits = String(defaultDialCode || '').replace(/\D+/g, '');
  if (dialDigits) {
    if (digits.startsWith(dialDigits) && digits.length >= dialDigits.length + 6) {
      return `+${digits}`;
    }
    const localDigits = digits.startsWith('0') && dialDigits !== '221' && dialDigits !== '225'
      ? digits.slice(1)
      : digits;
    const combined = `${dialDigits}${localDigits}`;
    if (combined.length >= 7 && combined.length <= 15) {
      return `+${combined}`;
    }
  }

  if (digits.startsWith('221') && digits.length === 12) {
    return `+${digits}`;
  }
  if (digits.length === 9 && /^(70|75|76|77|78|33|30)/.test(digits)) {
    return `+221${digits}`;
  }
  return `+${digits}`;
}

export function normalizePartnerIdentifierValue(raw: unknown): string {
  const str = String(raw ?? '').trim();
  if (!str) return '';
  if (str.includes('@')) return normalizePartnerEmailValue(str);
  return normalizePartnerInternationalPhone(str);
}

export function normalizePartnerContactsList(
  rawContacts: unknown,
  fallbackAllowedPhones?: string[]
): PartnerContactRecord[] {
  const out: PartnerContactRecord[] = [];
  const seenIdentifiers = new Set<string>();
  const rawArr = Array.isArray(rawContacts) ? rawContacts : [];

  for (let i = 0; i < rawArr.length; i++) {
    const item = rawArr[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const countryObj =
      findPartnerCountryByCode(typeof obj.countryCode === 'string' ? obj.countryCode : null) ||
      inferPartnerCountryFromPhone(typeof obj.phone === 'string' ? obj.phone : null) ||
      PARTNER_COUNTRY_OPTIONS[0];

    const dialCode = String(obj.dialCode || countryObj.dialCode || '+221').trim();
    const normPhone = normalizePartnerInternationalPhone(obj.phone, dialCode);
    const normEmail = normalizePartnerEmailValue(obj.email);
    if (!normPhone && !normEmail) continue;

    const detectedCountry =
      findPartnerCountryByCode(typeof obj.countryCode === 'string' ? obj.countryCode : null) ||
      inferPartnerCountryFromPhone(normPhone) ||
      countryObj;

    const firstName = String(obj.firstName || '').trim().slice(0, 80);
    const lastName = String(obj.lastName || '').trim().slice(0, 80);
    const roleTitle = String(obj.roleTitle || '').trim().slice(0, 120);

    const key = `${normPhone}|${normEmail}`;
    if (seenIdentifiers.has(key)) continue;
    seenIdentifiers.add(key);
    if (normPhone) seenIdentifiers.add(normPhone);
    if (normEmail) seenIdentifiers.add(normEmail);

    const idRaw = String(obj.id || '').trim();
    out.push({
      id: idRaw || `pc_${i + 1}_${(normPhone || normEmail).replace(/[^a-zA-Z0-9]/g, '').slice(-8)}`,
      firstName,
      lastName,
      roleTitle: roleTitle || undefined,
      countryCode: detectedCountry.code,
      countryName: String(obj.countryName || detectedCountry.name).trim(),
      dialCode: detectedCountry.dialCode,
      phone: normPhone || undefined,
      email: normEmail || undefined,
    });
  }

  // Rétrocompatibilité : conserver tout identifiant existant dans allowed_phones qui n'a pas encore de fiche
  if (Array.isArray(fallbackAllowedPhones)) {
    for (let i = 0; i < fallbackAllowedPhones.length; i++) {
      const norm = normalizePartnerIdentifierValue(fallbackAllowedPhones[i]);
      if (!norm || seenIdentifiers.has(norm)) continue;
      seenIdentifiers.add(norm);
      const isEmail = norm.includes('@');
      const inferredCountry = isEmail ? PARTNER_COUNTRY_OPTIONS[0] : (inferPartnerCountryFromPhone(norm) || PARTNER_COUNTRY_OPTIONS[0]);
      out.push({
        id: `legacy_${i + 1}_${norm.replace(/[^a-zA-Z0-9]/g, '').slice(-8)}`,
        firstName: '',
        lastName: '',
        countryCode: inferredCountry.code,
        countryName: inferredCountry.name,
        dialCode: inferredCountry.dialCode,
        phone: isEmail ? undefined : norm,
        email: isEmail ? norm : undefined,
      });
    }
  }

  return out;
}

export function extractAllowedIdentifiersFromContacts(
  contacts: PartnerContactRecord[],
  extraRawPhones?: unknown
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  for (const c of contacts) {
    if (c.phone) {
      const norm = normalizePartnerInternationalPhone(c.phone, c.dialCode);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        out.push(norm);
      }
    }
    if (c.email) {
      const norm = normalizePartnerEmailValue(c.email);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        out.push(norm);
      }
    }
  }

  if (extraRawPhones !== undefined) {
    const rawItems = Array.isArray(extraRawPhones)
      ? extraRawPhones
      : typeof extraRawPhones === 'string'
        ? extraRawPhones.split(/[\n,;]+/g)
        : [];
    for (const item of rawItems) {
      const norm = normalizePartnerIdentifierValue(item);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        out.push(norm);
      }
    }
  }

  return out;
}

export function formatPartnerModuleLabelFr(moduleKey?: string | null): string {
  const key = String(moduleKey || '').trim().toLowerCase();
  if (!key) return 'Système';
  const map: Record<string, string> = {
    hunters: 'Chasseurs',
    permits: 'Permis de chasse',
    declarations: "Déclarations d'abattage",
    hunting_reports: "Déclarations d'abattage",
    taxes: "Taxes d'abattage",
    hunting_guides: 'Guides de chasse',
    guides: 'Guides de chasse',
    amodiataires: 'Amodiataires',
    alerts: 'Alertes terrain',
    infractions: 'Infractions et PV',
    species: 'Espèces fauniques',
    zones: 'Zones et Parcs',
    protected_zones: 'Zones protégées',
    hunting_zones: 'Zones de chasse',
    reforestation: 'Reboisement',
    reforestation_reports: 'Rapports Reboisement',
    territories: 'Régions et Territoires',
    regions: 'Régions',
    departements: 'Départements',
    localites: 'Localités',
    session: 'Connexion Portail',
    billing: 'Abonnement et Facturation',
  };
  return map[key] || key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}
