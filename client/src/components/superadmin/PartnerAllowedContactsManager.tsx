import React, { useId, useMemo, useState } from "react";
import { ChevronDown, Mail, Pencil, Phone, Plus, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  PARTNER_COUNTRY_OPTIONS,
  findPartnerCountryByCode,
  inferPartnerCountryFromPhone,
  normalizePartnerEmailValue,
  normalizePartnerInternationalPhone,
  type PartnerContactRecord,
} from "@shared/partnerContacts";

/**
 * Icône bonhomme style MSN Messenger (silhouette métallisée argentée + ruban lumineux doré).
 */
export function MsnBuddyIcon({
  className = "h-5 w-5",
  online,
}: {
  className?: string;
  online?: boolean;
}) {
  const uid = useId().replace(/:/g, "");
  const headGradId = `msn_head_${uid}`;
  const bodyGradId = `msn_body_${uid}`;
  const ribbonGradId = `msn_ribbon_${uid}`;
  const glowId = `msn_glow_${uid}`;

  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center ${className}`}>
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="h-full w-full overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id={headGradId} cx="35%" cy="28%" r="68%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="42%" stopColor="#d4dae3" />
            <stop offset="82%" stopColor="#8d96a5" />
            <stop offset="100%" stopColor="#636c7a" />
          </radialGradient>
          <linearGradient id={bodyGradId} x1="20%" y1="10%" x2="88%" y2="95%">
            <stop offset="0%" stopColor="#f3f5f8" />
            <stop offset="38%" stopColor="#c7ced9" />
            <stop offset="78%" stopColor="#86909f" />
            <stop offset="100%" stopColor="#5d6674" />
          </linearGradient>
          <linearGradient id={ribbonGradId} x1="4%" y1="50%" x2="96%" y2="48%">
            <stop offset="0%" stopColor="#fde047" />
            <stop offset="45%" stopColor="#f59e0b" />
            <stop offset="85%" stopColor="#fbbf24" />
            <stop offset="100%" stopColor="#f97316" />
          </linearGradient>
          <filter id={glowId} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="1.4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Ruban doré arrière */}
        <path
          d="M11 45C4 37 12 28 24 31C35 34 49 38 60 27"
          stroke={`url(#${ribbonGradId})`}
          strokeWidth="3.6"
          strokeLinecap="round"
          opacity="0.72"
          filter={`url(#${glowId})`}
        />

        {/* Tête métallisée */}
        <circle
          cx="35"
          cy="18"
          r="11.5"
          fill={`url(#${headGradId})`}
          stroke="#6b7280"
          strokeWidth="1.2"
        />
        <ellipse cx="31.5" cy="14" rx="4.2" ry="2.6" fill="#ffffff" opacity="0.65" />

        {/* Corps métallisé */}
        <path
          d="M21 51V39.5C21 33.2 26.8 29 35 29C43.2 29 49 33.2 49 39.5V51C49 53.8 46.8 55.5 43.8 55.5H26.2C23.2 55.5 21 53.8 21 51Z"
          fill={`url(#${bodyGradId})`}
          stroke="#6b7280"
          strokeWidth="1.2"
        />
        <path
          d="M26 36.5C28.2 33.4 31.8 32 35 32"
          stroke="#ffffff"
          strokeWidth="2.2"
          strokeLinecap="round"
          opacity="0.55"
        />

        {/* Ruban doré premier plan (boucle MSN) */}
        <path
          d="M12 37C6 46 15 51 28 46.5C39 42.8 48 45.5 58 49"
          stroke={`url(#${ribbonGradId})`}
          strokeWidth="3.8"
          strokeLinecap="round"
          filter={`url(#${glowId})`}
        />
      </svg>
      {typeof online === "boolean" && (
        <span
          className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white ${
            online ? "bg-emerald-500" : "bg-slate-400"
          }`}
          title={online ? "En ligne" : "Hors ligne"}
        />
      )}
    </span>
  );
}

interface PartnerAllowedContactsManagerProps {
  contacts: PartnerContactRecord[];
  onChange: (next: PartnerContactRecord[]) => void;
  disabled?: boolean;
}

interface ContactFormDraft {
  id: string;
  firstName: string;
  lastName: string;
  roleTitle: string;
  countryCode: string;
  phoneInput: string;
  emailInput: string;
}

function createEmptyDraft(): ContactFormDraft {
  return {
    id: "",
    firstName: "",
    lastName: "",
    roleTitle: "",
    countryCode: "SN",
    phoneInput: "",
    emailInput: "",
  };
}

export default function PartnerAllowedContactsManager({
  contacts,
  onChange,
  disabled = false,
}: PartnerAllowedContactsManagerProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [draft, setDraft] = useState<ContactFormDraft>(createEmptyDraft());
  const [formError, setFormError] = useState<string | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [countrySearch, setCountrySearch] = useState("");
  const [countryPickerOpen, setCountryPickerOpen] = useState(false);

  const selectedCountry = useMemo(
    () => findPartnerCountryByCode(draft.countryCode) || PARTNER_COUNTRY_OPTIONS[0],
    [draft.countryCode]
  );

  const filteredCountries = useMemo(() => {
    const q = countrySearch.trim().toLowerCase();
    if (!q) return PARTNER_COUNTRY_OPTIONS;
    return PARTNER_COUNTRY_OPTIONS.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.dialCode.includes(q) ||
        c.code.toLowerCase().includes(q)
    );
  }, [countrySearch]);

  const openAddModal = () => {
    setEditingIndex(null);
    setDraft(createEmptyDraft());
    setFormError(null);
    setCountrySearch("");
    setCountryPickerOpen(false);
    setModalOpen(true);
  };

  const openEditModal = (idx: number) => {
    const target = contacts[idx];
    if (!target) return;
    const country =
      findPartnerCountryByCode(target.countryCode) ||
      inferPartnerCountryFromPhone(target.phone) ||
      PARTNER_COUNTRY_OPTIONS[0];
    let localPhone = target.phone || "";
    if (localPhone && localPhone.startsWith(country.dialCode)) {
      localPhone = localPhone.slice(country.dialCode.length).trim();
    }
    setEditingIndex(idx);
    setDraft({
      id: target.id,
      firstName: target.firstName || "",
      lastName: target.lastName || "",
      roleTitle: target.roleTitle || "",
      countryCode: country.code,
      phoneInput: localPhone,
      emailInput: target.email || "",
    });
    setFormError(null);
    setCountrySearch("");
    setCountryPickerOpen(false);
    setModalOpen(true);
  };

  const handleSaveContact = () => {
    const cleanPhoneRaw = draft.phoneInput.trim();
    const cleanEmailRaw = draft.emailInput.trim();

    if (!cleanPhoneRaw && !cleanEmailRaw) {
      setFormError("Renseignez au moins un numéro de téléphone ou une adresse e-mail pour autoriser la connexion.");
      return;
    }

    const normPhone = cleanPhoneRaw
      ? normalizePartnerInternationalPhone(cleanPhoneRaw, selectedCountry.dialCode)
      : "";
    if (cleanPhoneRaw && !normPhone) {
      setFormError("Numéro de téléphone invalide. Vérifiez le nombre de chiffres et l'indicatif pays.");
      return;
    }

    const normEmail = cleanEmailRaw ? normalizePartnerEmailValue(cleanEmailRaw) : "";
    if (cleanEmailRaw && !normEmail) {
      setFormError("Adresse e-mail invalide (ex: contact@partenaire.org).");
      return;
    }

    const detectedCountry =
      findPartnerCountryByCode(draft.countryCode) ||
      inferPartnerCountryFromPhone(normPhone) ||
      selectedCountry;

    const record: PartnerContactRecord = {
      id:
        draft.id ||
        `pc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      firstName: draft.firstName.trim(),
      lastName: draft.lastName.trim().toUpperCase(),
      roleTitle: draft.roleTitle.trim() || undefined,
      countryCode: detectedCountry.code,
      countryName: detectedCountry.name,
      dialCode: detectedCountry.dialCode,
      phone: normPhone || undefined,
      email: normEmail || undefined,
    };

    // Vérifier les doublons d'identifiant
    const duplicateIdx = contacts.findIndex((c, i) => {
      if (editingIndex !== null && i === editingIndex) return false;
      if (record.phone && c.phone && c.phone === record.phone) return true;
      if (record.email && c.email && c.email.toLowerCase() === record.email.toLowerCase()) return true;
      return false;
    });

    if (duplicateIdx !== -1) {
      setFormError("Ce numéro ou cette adresse e-mail figure déjà dans la liste des contacts autorisés.");
      return;
    }

    const next = [...contacts];
    if (editingIndex !== null) {
      next[editingIndex] = record;
    } else {
      next.push(record);
    }
    onChange(next);
    setModalOpen(false);
  };

  const handleRemoveContact = (idx: number) => {
    const next = contacts.filter((_, i) => i !== idx);
    onChange(next);
  };

  const getDisplayName = (c: PartnerContactRecord) => {
    const full = [c.firstName, c.lastName].filter(Boolean).join(" ").trim();
    return full || c.phone || c.email || "Contact partenaire";
  };

  return (
    <div className="space-y-2.5 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <Label className="text-xs font-semibold text-indigo-950 flex items-center gap-1.5">
            <MsnBuddyIcon className="h-4 w-4 shrink-0" />
            <span>Identifiants autorisés - Contacts partenaires (optionnel)</span>
          </Label>
        </div>
        <Button
          type="button"
          size="sm"
          disabled={disabled}
          onClick={openAddModal}
          className="h-7 px-2.5 text-xs bg-neutral-900 hover:bg-neutral-800 text-white gap-1 whitespace-nowrap shrink-0"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" />
          Ajouter un contact
        </Button>
      </div>

      {/* Zone de pastilles bonhommes MSN + sélecteur déroulant intégré */}
      <div className="rounded-lg border border-indigo-200/80 bg-white p-2.5 space-y-2 min-w-0">
        {contacts.length === 0 ? (
          <p className="text-[11px] text-muted-foreground py-1">
            Aucun contact restreint (accès libre avec la clé). Cliquez sur <strong>Ajouter un contact</strong> pour enregistrer nom, prénom, fonction, pays et téléphone/e-mail.
          </p>
        ) : (
          <>
            {/* Pastilles / bonhommes MSN */}
            <div className="flex flex-wrap gap-1.5">
              {contacts.map((c, idx) => {
                const country =
                  findPartnerCountryByCode(c.countryCode) ||
                  inferPartnerCountryFromPhone(c.phone) ||
                  PARTNER_COUNTRY_OPTIONS[0];
                const label = getDisplayName(c);
                const subId = c.phone || c.email || "";
                return (
                  <div
                    key={c.id || idx}
                    className="inline-flex items-center gap-1.5 max-w-full rounded-full border border-slate-200 bg-slate-50 hover:bg-indigo-50/60 hover:border-indigo-200 pl-1.5 pr-1 py-0.5 text-[11px] transition-colors"
                  >
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => openEditModal(idx)}
                      className="inline-flex items-center gap-1.5 min-w-0 text-left"
                      title={`${label}${c.roleTitle ? ` - ${c.roleTitle}` : ""} (${country.name})`}
                    >
                      <MsnBuddyIcon className="h-5 w-5 shrink-0" />
                      <span className="shrink-0" aria-hidden="true">
                        {country.flag}
                      </span>
                      <span className="font-semibold text-slate-900 truncate max-w-[130px]">
                        {label}
                      </span>
                      {subId && subId !== label && (
                        <span className="font-mono text-[10px] text-slate-500 truncate max-w-[130px]">
                          {subId}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => handleRemoveContact(idx)}
                      className="p-0.5 rounded-full text-slate-400 hover:text-red-600 hover:bg-red-50 shrink-0"
                      aria-label={`Retirer ${label}`}
                      title="Retirer ce contact"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Liste déroulante détaillée des contacts autorisés */}
            <div className="pt-1 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDropdownOpen((o) => !o)}
                className="w-full flex items-center justify-between gap-2 rounded-md px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <MsnBuddyIcon className="h-4 w-4 shrink-0" />
                  <span>
                    Liste des contacts autorisés ({contacts.length}) - Téléphone, E-mail &amp; Pays
                  </span>
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform ${
                    dropdownOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {dropdownOpen && (
                <div className="mt-1.5 max-h-52 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/50">
                  {contacts.map((c, idx) => {
                    const country =
                      findPartnerCountryByCode(c.countryCode) ||
                      inferPartnerCountryFromPhone(c.phone) ||
                      PARTNER_COUNTRY_OPTIONS[0];
                    return (
                      <div
                        key={`dd_${c.id || idx}`}
                        className="flex items-start justify-between gap-2 px-2.5 py-2 hover:bg-white transition-colors"
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          <MsnBuddyIcon className="h-6 w-6 mt-0.5 shrink-0" />
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-semibold text-slate-900 truncate">
                                {getDisplayName(c)}
                              </span>
                              {c.roleTitle && (
                                <span className="text-[10px] rounded bg-indigo-50 text-indigo-800 border border-indigo-200 px-1.5 py-0.2">
                                  {c.roleTitle}
                                </span>
                              )}
                              <span className="text-[10px] text-slate-600 inline-flex items-center gap-1">
                                <span>{country.flag}</span>
                                <span>{c.countryName || country.name}</span>
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
                              {c.phone && (
                                <span className="inline-flex items-center gap-1 font-mono">
                                  <Phone className="h-3 w-3 text-emerald-700 shrink-0" />
                                  {c.phone}
                                </span>
                              )}
                              {c.email && (
                                <span className="inline-flex items-center gap-1 font-mono break-all">
                                  <Mail className="h-3 w-3 text-blue-700 shrink-0" />
                                  {c.email}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => openEditModal(idx)}
                            className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                            title="Modifier"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => handleRemoveContact(idx)}
                            className="p-1 rounded text-red-500 hover:text-red-700 hover:bg-red-50"
                            title="Supprimer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <p className="text-[10.5px] text-muted-foreground leading-snug">
        Chaque contact autorisé peut se connecter avec son numéro international ou son e-mail (1 seule session active simultanée par identifiant).
      </p>

      {/* Modale d'ajout / modification de contact partenaire */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-md max-h-[90dvh] overflow-y-auto p-4 sm:p-5 rounded-2xl">
          <DialogHeader className="text-left pr-6">
            <DialogTitle className="flex items-center gap-2 text-base">
              <MsnBuddyIcon className="h-6 w-6 shrink-0" />
              <span>
                {editingIndex !== null ? "Modifier le contact autorisé" : "Ajouter un contact autorisé"}
              </span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Renseignez l&apos;identité du partenaire et au moins son numéro international ou son e-mail de connexion.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Prénom</Label>
                <Input
                  value={draft.firstName}
                  onChange={(e) => setDraft((d) => ({ ...d, firstName: e.target.value }))}
                  placeholder="Ex: Moussa"
                  className="h-9 text-sm"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Nom</Label>
                <Input
                  value={draft.lastName}
                  onChange={(e) => setDraft((d) => ({ ...d, lastName: e.target.value }))}
                  placeholder="Ex: DIOP"
                  className="h-9 text-sm"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Fonction dans l&apos;organisme partenaire</Label>
              <Input
                value={draft.roleTitle}
                onChange={(e) => setDraft((d) => ({ ...d, roleTitle: e.target.value }))}
                placeholder="Ex: Responsable SIG, Analyste Faune, Directeur..."
                className="h-9 text-sm"
              />
            </div>

            {/* Sélecteur de pays international avec recherche */}
            <div className="space-y-1">
              <Label className="text-xs">Pays &amp; Indicatif international</Label>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setCountryPickerOpen((o) => !o)}
                  className="w-full h-9 px-3 rounded-md border border-input bg-background flex items-center justify-between gap-2 text-sm hover:bg-muted/40 transition-colors"
                >
                  <span className="flex items-center gap-2 truncate">
                    <span className="text-base leading-none">{selectedCountry.flag}</span>
                    <span className="truncate font-medium">{selectedCountry.name}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      ({selectedCountry.dialCode})
                    </span>
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 text-muted-foreground shrink-0 transition-transform ${
                      countryPickerOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {countryPickerOpen && (
                  <div className="mt-1 rounded-lg border border-slate-200 bg-white shadow-lg p-2 space-y-1.5">
                    <div className="relative">
                      <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <Input
                        value={countrySearch}
                        onChange={(e) => setCountrySearch(e.target.value)}
                        placeholder="Rechercher un pays ou indicatif (+33, France...)"
                        className="h-8 pl-8 text-xs"
                        autoFocus
                      />
                    </div>
                    <div className="max-h-44 overflow-y-auto divide-y divide-slate-100">
                      {filteredCountries.length === 0 ? (
                        <div className="px-2 py-3 text-center text-xs text-muted-foreground">
                          Aucun pays correspondant
                        </div>
                      ) : (
                        filteredCountries.map((c) => (
                          <button
                            key={c.code}
                            type="button"
                            onClick={() => {
                              setDraft((d) => ({ ...d, countryCode: c.code }));
                              setCountryPickerOpen(false);
                              setCountrySearch("");
                            }}
                            className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs text-left hover:bg-slate-100 rounded ${
                              c.code === draft.countryCode ? "bg-indigo-50 font-semibold text-indigo-900" : ""
                            }`}
                          >
                            <span className="flex items-center gap-2 truncate">
                              <span>{c.flag}</span>
                              <span className="truncate">{c.name}</span>
                            </span>
                            <span className="font-mono text-muted-foreground shrink-0">
                              {c.dialCode}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Téléphone (identifiant de connexion)</Label>
              <div className="flex items-center gap-1.5">
                <div className="h-9 px-2.5 rounded-md border border-input bg-muted/50 flex items-center gap-1 text-xs font-mono shrink-0">
                  <span>{selectedCountry.flag}</span>
                  <span>{selectedCountry.dialCode}</span>
                </div>
                <Input
                  type="tel"
                  value={draft.phoneInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFormError(null);
                    // Détection auto du pays si l'utilisateur colle un numéro commençant par +
                    if (val.trim().startsWith("+")) {
                      const detected = inferPartnerCountryFromPhone(val);
                      if (detected && detected.code !== draft.countryCode) {
                        setDraft((d) => ({ ...d, countryCode: detected.code, phoneInput: val }));
                        return;
                      }
                    }
                    setDraft((d) => ({ ...d, phoneInput: val }));
                  }}
                  placeholder={selectedCountry.code === "SN" ? "77 164 48 90" : "Numéro sans indicatif ou +..."}
                  className="h-9 text-sm font-mono flex-1 min-w-0"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Adresse e-mail (identifiant alternatif / contact)</Label>
              <Input
                type="email"
                value={draft.emailInput}
                onChange={(e) => {
                  setFormError(null);
                  setDraft((d) => ({ ...d, emailInput: e.target.value }));
                }}
                placeholder="Ex: contact@partenaire.org"
                className="h-9 text-sm"
              />
            </div>

            {formError && (
              <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-2.5 py-2">
                {formError}
              </p>
            )}
          </div>

          <DialogFooter className="flex-col-reverse sm:flex-row gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setModalOpen(false)}
              className="whitespace-nowrap shrink-0"
            >
              Annuler
            </Button>
            <Button
              type="button"
              onClick={handleSaveContact}
              className="bg-neutral-900 hover:bg-neutral-800 text-white whitespace-nowrap shrink-0"
            >
              {editingIndex !== null ? "Mettre à jour" : "Ajouter ce contact"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
