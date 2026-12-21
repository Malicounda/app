import { countriesList, dialCodeByCountry, getDialCode } from '@/lib/countries';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import React, { useEffect, useMemo, useState } from 'react';

interface InternationalPhoneInputProps {
  value: string;
  onChange: (value: string) => void;
  /** Pays sélectionné ailleurs dans le formulaire (ex: Pays d'importation) pour synchroniser l'indicatif */
  country?: string;
  defaultCountry?: string;
  /** Liste dynamique optionnelle de pays/indicatifs (ex: référentiel DB e-CITES) */
  countries?: Array<{ name: string; dialCode: string }>;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  id?: string;
  className?: string;
}

function normalizeText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function resolveCountryFromName(
  raw?: string | null,
  availableCountries?: string[]
): string | null {
  if (!raw) return null;
  const q = normalizeText(raw);
  if (!q) return null;
  const list = availableCountries && availableCountries.length > 0 ? availableCountries : countriesList;
  const aliases: Record<string, string> = {
    senegal: 'Sénégal',
    sn: 'Sénégal',
    france: 'France',
    fr: 'France',
    usa: 'États-Unis',
    'united states': 'États-Unis',
    us: 'États-Unis',
    maroc: 'Maroc',
    morocco: 'Maroc',
    espagne: 'Espagne',
    spain: 'Espagne',
    italie: 'Italie',
    italy: 'Italie',
    allemagne: 'Allemagne',
    germany: 'Allemagne',
    gambie: 'Gambie',
    gambia: 'Gambie',
    guinee: 'Guinée',
    mali: 'Mali',
    mauritanie: 'Mauritanie',
    'cote divoire': "Côte d'Ivoire",
    "cote d'ivoire": "Côte d'Ivoire",
  };
  if (aliases[q] && list.includes(aliases[q])) return aliases[q];
  const exact = list.find((c) => normalizeText(c) === q);
  if (exact) return exact;
  return list.find((c) => normalizeText(c).includes(q)) || null;
}

export default function InternationalPhoneInput({
  value,
  onChange,
  country,
  defaultCountry = 'Sénégal',
  countries,
  placeholder = '77 123 45 67',
  required = false,
  disabled = false,
  id,
  className = '',
}: InternationalPhoneInputProps) {
  const options = useMemo(() => {
    if (countries && countries.length > 0) {
      return countries.filter((c) => Boolean(c.name && c.dialCode));
    }
    return countriesList
      .filter((name) => Boolean(dialCodeByCountry[name]))
      .map((name) => ({ name, dialCode: dialCodeByCountry[name] }));
  }, [countries]);

  const dialLookup = useMemo(() => {
    const map: Record<string, string> = {};
    for (const o of options) map[o.name] = o.dialCode;
    return map;
  }, [options]);

  const resolveDial = (name: string) => dialLookup[name] || getDialCode(name) || '';

  // Tri des indicatifs les plus longs d'abord pour détecter sans ambiguïté un collage (+221 vs +20 vs +1)
  const dialMatches = useMemo(
    () => [...options].sort((a, b) => b.dialCode.length - a.dialCode.length),
    [options]
  );

  const [selectedCountry, setSelectedCountry] = useState<string>(() => {
    const trimmed = String(value || '').trim();
    if (trimmed.startsWith('+')) {
      const hit = dialMatches.find((o) => trimmed.startsWith(o.dialCode));
      if (hit) return hit.name;
    }
    return resolveCountryFromName(country, options.map((o) => o.name)) || defaultCountry;
  });

  // Synchronisation automatique si le champ "Pays" du formulaire change
  useEffect(() => {
    const resolved = resolveCountryFromName(country, options.map((o) => o.name));
    if (!resolved || resolved === selectedCountry) return;
    setSelectedCountry(resolved);
    const local = stripDialCode(value, dialMatches);
    const nextDial = resolveDial(resolved);
    if (local && nextDial) {
      onChange(`${nextDial} ${local}`);
    }
  }, [country, options]);

  // Si une valeur pré-remplie arrive depuis la base avec un indicatif différent
  useEffect(() => {
    const trimmed = String(value || '').trim();
    if (!trimmed.startsWith('+')) return;
    const hit = dialMatches.find((o) => trimmed.startsWith(o.dialCode));
    if (hit && hit.name !== selectedCountry && resolveDial(selectedCountry) !== hit.dialCode) {
      setSelectedCountry(hit.name);
    }
  }, [value]);

  const activeDialCode = resolveDial(selectedCountry) || '+221';
  const localNumber = stripDialCode(value, dialMatches);

  const handleCountryChange = (nextCountry: string) => {
    setSelectedCountry(nextCountry);
    const nextDial = resolveDial(nextCountry) || '+221';
    if (localNumber) {
      onChange(`${nextDial} ${localNumber}`);
    } else {
      onChange('');
    }
  };

  const handleLocalChange = (rawInput: string) => {
    const trimmed = rawInput.trimStart();
    if (trimmed.startsWith('+')) {
      const hit = dialMatches.find((o) => trimmed.startsWith(o.dialCode));
      if (hit) {
        setSelectedCountry(hit.name);
        const rest = trimmed.slice(hit.dialCode.length).trimStart();
        onChange(rest ? `${hit.dialCode} ${rest}` : '');
        return;
      }
    }
    const cleaned = rawInput.replace(/[^\d\s.-]/g, '');
    onChange(cleaned.trim() ? `${activeDialCode} ${cleaned.trimStart()}` : '');
  };

  return (
    <div className={`flex items-stretch gap-1.5 min-w-0 ${className}`}>
      <Select value={selectedCountry} onValueChange={handleCountryChange} disabled={disabled}>
        <SelectTrigger
          aria-label="Pays et indicatif téléphonique"
          title={`${selectedCountry} (${activeDialCode})`}
          className="h-9 w-[112px] sm:w-[132px] shrink-0 rounded-md border-slate-300 bg-slate-50 px-2 text-xs font-medium text-slate-800 gap-1"
        >
          <span className="truncate tabular-nums">
            <SelectValue>{activeDialCode} {selectedCountry}</SelectValue>
          </span>
        </SelectTrigger>
        <SelectContent className="max-h-64 w-[240px] max-w-[calc(100vw-1.5rem)]">
          {options.map((opt) => (
            <SelectItem key={opt.name} value={opt.name} className="text-xs">
              <span className="tabular-nums font-medium">{opt.dialCode}</span>{' '}
              <span>{opt.name}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Input
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete="off"
        spellCheck={false}
        required={required}
        disabled={disabled}
        value={localNumber}
        onChange={(e) => handleLocalChange(e.target.value)}
        placeholder={placeholder}
        className="flex-1 min-w-0 h-9 text-sm tabular-nums"
      />
    </div>
  );
}

function stripDialCode(
  rawValue: string | null | undefined,
  dialMatches: Array<{ name: string; dialCode: string }>
): string {
  const trimmed = String(rawValue || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('+')) {
    const hit = dialMatches.find((o) => trimmed.startsWith(o.dialCode));
    if (hit) return trimmed.slice(hit.dialCode.length).trimStart();
  }
  return trimmed;
}
