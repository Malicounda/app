import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DEFAULT_APP_TYPOGRAPHY,
  DEFAULT_LOGIN_TYPOGRAPHY,
  FONT_FAMILY_CATALOG,
  TYPOGRAPHY_PRESETS,
  getFontFamilyOption,
  resolveAppTypography,
  resolveLoginTypography,
  type AppTypographyConfig,
  type LoginTypographyConfig,
} from "@/lib/appTypography";
import { Lock, RotateCcw, Sparkles, Type } from "lucide-react";

interface ThemeTypographyTabProps {
  typography?: AppTypographyConfig;
  domainNames: string[];
  onChange: (next: AppTypographyConfig) => void;
}

function PixelSliderField({
  label,
  hint,
  value,
  min,
  max,
  defaultValue,
  onChange,
}: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-2 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-800">{label}</div>
          <div className="text-[11px] text-slate-500">{hint}</div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <Input
            type="number"
            min={min}
            max={max}
            value={value}
            onChange={(e) => {
              const parsed = Number(e.target.value);
              if (Number.isFinite(parsed)) {
                onChange(Math.max(min, Math.min(max, Math.round(parsed))));
              }
            }}
            className="w-16 h-8 text-xs text-center font-mono bg-white px-1.5"
            aria-label={`${label} en pixels`}
          />
          <span className="text-xs font-mono text-slate-500">px</span>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-mono text-slate-400">{min}</span>
        <input
          type="range"
          min={min}
          max={max}
          step={1}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="flex-1 accent-emerald-700 cursor-pointer h-1.5"
          aria-label={`Curseur ${label}`}
        />
        <span className="text-[10px] font-mono text-slate-400">{max}</span>
        {value !== defaultValue && (
          <button
            type="button"
            onClick={() => onChange(defaultValue)}
            className="text-[10px] font-medium text-emerald-700 hover:underline whitespace-nowrap shrink-0"
          >
            Défaut ({defaultValue}px)
          </button>
        )}
      </div>
    </div>
  );
}

function OptionalColorField({
  label,
  value,
  placeholder,
  fallbackSwatch,
  onChange,
}: {
  label: string;
  value: string;
  placeholder: string;
  fallbackSwatch: string;
  onChange: (next: string) => void;
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-1.5 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs font-semibold text-slate-800">{label}</Label>
        {value && (
          <button
            type="button"
            onClick={() => onChange("")}
            className="text-[11px] font-medium text-slate-500 hover:text-slate-900 underline-offset-2 hover:underline whitespace-nowrap shrink-0"
          >
            Défaut
          </button>
        )}
      </div>
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={value || fallbackSwatch}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-10 rounded border border-slate-300 bg-white cursor-pointer shrink-0 p-0.5"
          aria-label={label}
        />
        <Input
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 text-xs font-mono bg-white"
        />
      </div>
    </div>
  );
}

export default function ThemeTypographyTab({
  typography,
  domainNames,
  onChange,
}: ThemeTypographyTabProps) {
  const current = resolveAppTypography(typography);
  const [loginScope, setLoginScope] = useState<string>("GLOBAL");

  const updateApp = (patch: Partial<AppTypographyConfig>) => {
    onChange({
      ...current,
      ...patch,
    });
  };

  const loginTargets = [
    { key: "GLOBAL", label: "Toutes les pages Login (Global)" },
    ...domainNames.map((name) => ({
      key: name.toUpperCase(),
      label: `Login ${name}`,
    })),
    { key: "SYSTEM", label: "Login Système (Secours)" },
  ].filter((item, idx, arr) => arr.findIndex((x) => x.key === item.key) === idx);

  const activeLoginRaw: LoginTypographyConfig =
    loginScope === "GLOBAL"
      ? current.login
      : current.loginByDomain[loginScope] || {};

  const activeLoginResolved =
    loginScope === "GLOBAL"
      ? current.login
      : resolveLoginTypography(activeLoginRaw, current.login);

  const updateLogin = (patch: Partial<LoginTypographyConfig>) => {
    if (loginScope === "GLOBAL") {
      onChange({
        ...current,
        login: {
          ...current.login,
          ...patch,
        },
      });
    } else {
      const prevDomain = current.loginByDomain[loginScope] || {};
      onChange({
        ...current,
        loginByDomain: {
          ...current.loginByDomain,
          [loginScope]: {
            ...prevDomain,
            ...patch,
          },
        },
      });
    }
  };

  const resetLoginScope = () => {
    if (loginScope === "GLOBAL") {
      onChange({
        ...current,
        login: { ...DEFAULT_LOGIN_TYPOGRAPHY },
      });
    } else {
      const nextByDomain = { ...current.loginByDomain };
      delete nextByDomain[loginScope];
      onChange({
        ...current,
        loginByDomain: nextByDomain,
      });
    }
  };

  const resetAllTypography = () => {
    onChange({
      ...DEFAULT_APP_TYPOGRAPHY,
      login: { ...DEFAULT_LOGIN_TYPOGRAPHY },
      loginByDomain: {},
    });
  };

  const previewBodyFont = getFontFamilyOption(current.fontFamily).cssStack;
  const previewHeadingFont = current.headingFontFamily
    ? getFontFamilyOption(current.headingFontFamily).cssStack
    : previewBodyFont;
  const previewLoginFont = activeLoginResolved.fontFamily
    ? getFontFamilyOption(activeLoginResolved.fontFamily).cssStack
    : previewBodyFont;

  return (
    <div className="space-y-4">
      {/* SECTION 1 : TYPOGRAPHIE GÉNÉRALE DE L'APPLICATION */}
      <Card className="min-w-0 overflow-hidden">
        <CardHeader className="p-4 sm:p-6 pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Type className="h-5 w-5 text-emerald-700 shrink-0" />
                <span>Police générale, Tailles en pixels et Couleurs des pages</span>
              </CardTitle>
              <p className="text-xs text-muted-foreground mt-1">
                Personnalisez la typographie globale (tailles exactes en pixels px, polices et couleurs). Ces réglages servent de base 100 % et restent compatibles avec le zoom personnel Apparence.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={resetAllTypography}
              className="gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              Réinitialiser la typographie
            </Button>
          </div>
        </CardHeader>

        <CardContent className="p-4 pt-2 sm:p-6 sm:pt-2 space-y-5">
          {/* Presets rapides en 1 clic */}
          <div className="space-y-2">
            <Label className="text-xs font-semibold uppercase tracking-wide text-slate-600 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-emerald-700" />
              Styles typographiques rapides
            </Label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {TYPOGRAPHY_PRESETS.map((preset) => {
                const isSelected =
                  current.fontFamily === (preset.values.fontFamily ?? "system") &&
                  current.headingFontFamily === (preset.values.headingFontFamily ?? "") &&
                  current.baseSizePx === (preset.values.baseSizePx ?? 14) &&
                  current.tableSizePx === (preset.values.tableSizePx ?? 13);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => updateApp(preset.values)}
                    className={`text-left rounded-xl border p-3 transition-all ${
                      isSelected
                        ? "border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-600/30"
                        : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-900">{preset.name}</div>
                    <p className="text-[11px] text-slate-500 mt-1 leading-snug">{preset.description}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Polices + Interligne */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="typo-font-body" className="text-xs font-semibold text-slate-800">
                Police principale (contenus et tableaux)
              </Label>
              <select
                id="typo-font-body"
                value={current.fontFamily}
                onChange={(e) => updateApp({ fontFamily: e.target.value })}
                className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900"
              >
                {FONT_FAMILY_CATALOG.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label} ({f.category})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="typo-font-heading" className="text-xs font-semibold text-slate-800">
                Police des titres de pages
              </Label>
              <select
                id="typo-font-heading"
                value={current.headingFontFamily}
                onChange={(e) => updateApp({ headingFontFamily: e.target.value })}
                className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900"
              >
                <option value="">Identique à la police principale</option>
                {FONT_FAMILY_CATALOG.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label} ({f.category})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-800">Interligne général</Label>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { value: 1.35, label: "Compact" },
                  { value: 1.5, label: "Normal" },
                  { value: 1.65, label: "Aéré" },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => updateApp({ lineHeight: opt.value })}
                    className={`h-9 rounded-md border text-xs font-semibold transition-colors whitespace-nowrap ${
                      current.lineHeight === opt.value
                        ? "border-emerald-700 bg-emerald-700 text-white"
                        : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Tailles exactes en pixels (px) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <PixelSliderField
              label="Contenu des pages"
              hint="Paragraphes, formulaires et textes courants"
              value={current.baseSizePx}
              min={12}
              max={18}
              defaultValue={DEFAULT_APP_TYPOGRAPHY.baseSizePx}
              onChange={(v) => updateApp({ baseSizePx: v })}
            />
            <PixelSliderField
              label="Titres principaux"
              hint="En-têtes de pages et titres de sections"
              value={current.headingSizePx}
              min={18}
              max={32}
              defaultValue={DEFAULT_APP_TYPOGRAPHY.headingSizePx}
              onChange={(v) => updateApp({ headingSizePx: v })}
            />
            <PixelSliderField
              label="Textes des tableaux"
              hint="Colonnes, cellules et listes de gestion"
              value={current.tableSizePx}
              min={11}
              max={16}
              defaultValue={DEFAULT_APP_TYPOGRAPHY.tableSizePx}
              onChange={(v) => updateApp({ tableSizePx: v })}
            />
            <PixelSliderField
              label="Menu latéral (Sidebar)"
              hint="Libellés de navigation dans le volet gauche"
              value={current.sidebarSizePx}
              min={12}
              max={16}
              defaultValue={DEFAULT_APP_TYPOGRAPHY.sidebarSizePx}
              onChange={(v) => updateApp({ sidebarSizePx: v })}
            />
          </div>

          {/* Couleurs typographiques */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <OptionalColorField
              label="Couleur du texte principal"
              value={current.textColor}
              placeholder="Défaut du thème"
              fallbackSwatch="#0f172a"
              onChange={(v) => updateApp({ textColor: v })}
            />
            <OptionalColorField
              label="Couleur des titres"
              value={current.headingColor}
              placeholder="Défaut du thème"
              fallbackSwatch="#0b5d3f"
              onChange={(v) => updateApp({ headingColor: v })}
            />
            <OptionalColorField
              label="Couleur des textes secondaires"
              value={current.mutedColor}
              placeholder="Défaut du thème"
              fallbackSwatch="#64748b"
              onChange={(v) => updateApp({ mutedColor: v })}
            />
          </div>

          {/* Aperçu en direct : Page applicative */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Aperçu en direct - Contenu et tableau applicatif
            </div>
            <div
              style={{
                fontFamily: previewBodyFont,
                fontSize: `${current.baseSizePx}px`,
                lineHeight: current.lineHeight,
                color: current.textColor || "#0f172a",
              }}
              className="space-y-2"
            >
              <div
                style={{
                  fontFamily: previewHeadingFont,
                  fontSize: `${current.headingSizePx}px`,
                  color: current.headingColor || "#0f172a",
                  lineHeight: 1.2,
                }}
                className="font-bold"
              >
                Gestion des Chasseurs et Permis
              </div>
              <p style={{ color: current.mutedColor || "#64748b" }} className="m-0">
                Exemple de sous-titre ou de texte descriptif affiché dans les pages métiers ({current.baseSizePx} px, interligne {current.lineHeight}).
              </p>
              <div className="rounded-lg border border-slate-200 overflow-hidden mt-2">
                <table className="w-full text-left border-collapse" style={{ fontSize: `${current.tableSizePx}px` }}>
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-1.5 font-semibold text-slate-600">Nom complet</th>
                      <th className="px-3 py-1.5 font-semibold text-slate-600">Région</th>
                      <th className="px-3 py-1.5 font-semibold text-slate-600">Statut</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-slate-100">
                      <td className="px-3 py-1.5 font-medium">Mamadou DIALLO</td>
                      <td className="px-3 py-1.5">Thiès</td>
                      <td className="px-3 py-1.5 text-emerald-700 font-semibold">Actif</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* SECTION 2 : PERSONNALISATION SPÉCIFIQUE DES PAGES DE CONNEXION (LOGIN) */}
      <Card className="min-w-0 overflow-hidden">
        <CardHeader className="p-4 sm:p-6 pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Lock className="h-5 w-5 text-emerald-700 shrink-0" />
                <span>Personnalisation spécifique des pages de connexion (Login)</span>
              </CardTitle>
              <p className="text-xs text-muted-foreground mt-1">
                Définissez un style commun pour toutes les pages de connexion ou une surcharge spécifique par domaine (Chasse, Alerte, e-CITES, Reboisement, Système).
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={resetLoginScope}
              className="gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              Réinitialiser cette cible
            </Button>
          </div>
        </CardHeader>

        <CardContent className="p-4 pt-2 sm:p-6 sm:pt-2 space-y-5">
          {/* Sélecteur de cible Login (Global ou par Domaine) */}
          <div className="flex flex-wrap items-center gap-1.5">
            {loginTargets.map((target) => {
              const isCustom =
                target.key !== "GLOBAL" &&
                Boolean(current.loginByDomain[target.key]) &&
                Object.keys(current.loginByDomain[target.key]).length > 0;
              return (
                <button
                  key={target.key}
                  type="button"
                  onClick={() => setLoginScope(target.key)}
                  className={`h-8 px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                    loginScope === target.key
                      ? "bg-slate-900 text-white border-slate-900"
                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  {target.label}
                  {isCustom && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-500 align-middle" />}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Réglages Login */}
            <div className="lg:col-span-7 space-y-3 min-w-0">
              <div className="space-y-1.5">
                <Label htmlFor="typo-login-font" className="text-xs font-semibold text-slate-800">
                  Police de la page de connexion
                </Label>
                <select
                  id="typo-login-font"
                  value={activeLoginRaw.fontFamily ?? ""}
                  onChange={(e) => updateLogin({ fontFamily: e.target.value })}
                  className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900"
                >
                  <option value="">
                    {loginScope === "GLOBAL"
                      ? "Hériter de la police principale"
                      : "Hériter du réglage Global Login"}
                  </option>
                  {FONT_FAMILY_CATALOG.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label} ({f.category})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <PixelSliderField
                  label="Taille du titre Login"
                  hint="Ex. Portail Chasse / Connexion"
                  value={activeLoginResolved.titleSizePx}
                  min={18}
                  max={34}
                  defaultValue={DEFAULT_LOGIN_TYPOGRAPHY.titleSizePx}
                  onChange={(v) => updateLogin({ titleSizePx: v })}
                />
                <PixelSliderField
                  label="Taille des libellés et champs"
                  hint="Sous-titres, labels et saisies"
                  value={activeLoginResolved.textSizePx}
                  min={12}
                  max={17}
                  defaultValue={DEFAULT_LOGIN_TYPOGRAPHY.textSizePx}
                  onChange={(v) => updateLogin({ textSizePx: v })}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <OptionalColorField
                  label="Couleur du titre"
                  value={activeLoginRaw.titleColor ?? ""}
                  placeholder="Défaut du domaine"
                  fallbackSwatch="#0f172a"
                  onChange={(v) => updateLogin({ titleColor: v })}
                />
                <OptionalColorField
                  label="Couleur du texte / labels"
                  value={activeLoginRaw.textColor ?? ""}
                  placeholder="Défaut du domaine"
                  fallbackSwatch="#334155"
                  onChange={(v) => updateLogin({ textColor: v })}
                />
                <OptionalColorField
                  label="Couleur du bouton Connexion"
                  value={activeLoginRaw.accentColor ?? ""}
                  placeholder="Défaut du domaine"
                  fallbackSwatch="#0b5d3f"
                  onChange={(v) => updateLogin({ accentColor: v })}
                />
                <OptionalColorField
                  label="Couleur de fond de la carte"
                  value={activeLoginRaw.cardBgColor ?? ""}
                  placeholder="Défaut (blanc)"
                  fallbackSwatch="#ffffff"
                  onChange={(v) => updateLogin({ cardBgColor: v })}
                />
                <div className="sm:col-span-2">
                  <OptionalColorField
                    label="Couleur de fond de la page Login"
                    value={activeLoginRaw.pageBgColor ?? ""}
                    placeholder="Défaut (dégradé / image du domaine)"
                    fallbackSwatch="#064e3b"
                    onChange={(v) => updateLogin({ pageBgColor: v })}
                  />
                </div>
              </div>
            </div>

            {/* Aperçu en direct : Page Login */}
            <div className="lg:col-span-5 min-w-0">
              <div
                className="rounded-2xl border border-slate-200 p-5 flex flex-col items-center justify-center min-h-[300px] transition-colors"
                style={{
                  fontFamily: previewLoginFont,
                  backgroundColor: activeLoginResolved.pageBgColor || "#0b5d3f",
                }}
              >
                <div className="text-[10px] uppercase tracking-widest text-white/75 font-semibold mb-2">
                  Aperçu Login - {loginScope === "GLOBAL" ? "Global" : loginScope}
                </div>
                <div
                  className="w-full max-w-xs rounded-2xl shadow-xl border border-white/40 p-4 space-y-3 transition-colors"
                  style={{
                    backgroundColor: activeLoginResolved.cardBgColor || "#ffffff",
                    fontSize: `${activeLoginResolved.textSizePx}px`,
                  }}
                >
                  <div className="text-center space-y-1">
                    <div
                      className="font-bold leading-tight"
                      style={{
                        fontSize: `${activeLoginResolved.titleSizePx}px`,
                        color: activeLoginResolved.titleColor || "#0f172a",
                      }}
                    >
                      Connexion {loginScope === "GLOBAL" ? "SCODI" : loginScope}
                    </div>
                    <p
                      className="m-0 text-xs"
                      style={{
                        fontSize: `${Math.max(11, activeLoginResolved.textSizePx - 1)}px`,
                        color: activeLoginResolved.textColor || "#64748b",
                      }}
                    >
                      Accès sécurisé à votre espace
                    </p>
                  </div>

                  <div className="space-y-2">
                    <div className="space-y-1">
                      <div
                        className="font-semibold"
                        style={{
                          fontSize: `${activeLoginResolved.textSizePx}px`,
                          color: activeLoginResolved.textColor || "#334155",
                        }}
                      >
                        Identifiant
                      </div>
                      <div className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 flex items-center text-slate-400">
                        agent.region
                      </div>
                    </div>
                    <button
                      type="button"
                      className="w-full h-9 rounded-lg text-white font-semibold text-xs shadow-xs"
                      style={{
                        backgroundColor: activeLoginResolved.accentColor || "#0b5d3f",
                      }}
                    >
                      Se connecter
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
