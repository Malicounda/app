import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Bell, MessageSquare, RotateCcw, Search, Sliders } from "lucide-react";
import {
  DEFAULT_SYSTEM_DIALOG_STYLE,
  SYSTEM_MESSAGE_CATALOG,
  SYSTEM_MESSAGE_CATEGORIES,
  resolveSystemDialogStyle,
  type SystemDialogStyleConfig,
  type SystemMessageCategoryId,
  type SystemMessagesOverridesMap,
} from "@/lib/systemMessages";

interface ThemeSystemMessagesTabProps {
  systemMessages?: SystemMessagesOverridesMap;
  dialogStyle?: SystemDialogStyleConfig;
  onChangeMessages: (next: SystemMessagesOverridesMap) => void;
  onChangeDialogStyle: (next: SystemDialogStyleConfig) => void;
}

const RADIUS_PRESETS: Array<{ label: string; px: number }> = [
  { label: "Angulaire (6 px)", px: 6 },
  { label: "Classique (10 px)", px: 10 },
  { label: "Moderne (14 px)", px: 14 },
  { label: "Doux (20 px)", px: 20 },
  { label: "Très arrondi (24 px)", px: 24 },
];

const ACCENT_PRESETS: Array<{ label: string; hex: string }> = [
  { label: "Vert Eaux et Forêts", hex: "#0b5d3f" },
  { label: "Émeraude", hex: "#059669" },
  { label: "Bleu institutionnel", hex: "#1d4ed8" },
  { label: "Ardoise", hex: "#334155" },
  { label: "Ambre", hex: "#b45309" },
];

const KIND_LABELS: Record<"notification" | "dialog" | "alert", { label: string; cls: string }> = {
  notification: { label: "Notification", cls: "bg-sky-50 text-sky-700 border-sky-200" },
  dialog: { label: "Boîte de dialogue", cls: "bg-violet-50 text-violet-700 border-violet-200" },
  alert: { label: "Alerte", cls: "bg-amber-50 text-amber-800 border-amber-200" },
};

export default function ThemeSystemMessagesTab({
  systemMessages,
  dialogStyle,
  onChangeMessages,
  onChangeDialogStyle,
}: ThemeSystemMessagesTabProps) {
  const [selectedCategory, setSelectedCategory] = useState<SystemMessageCategoryId | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");

  const resolvedStyle = useMemo(() => resolveSystemDialogStyle(dialogStyle), [dialogStyle]);
  const overrides = systemMessages && typeof systemMessages === "object" ? systemMessages : {};

  const customizedCount = useMemo(() => {
    return SYSTEM_MESSAGE_CATALOG.filter((item) => {
      const ov = overrides[item.key];
      if (!ov) return false;
      const customTitle = typeof ov.title === "string" && ov.title.trim() !== "" && ov.title.trim() !== item.defaultTitle;
      const customBody = typeof ov.body === "string" && ov.body.trim() !== "" && ov.body.trim() !== item.defaultBody;
      return customTitle || customBody;
    }).length;
  }, [overrides]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return SYSTEM_MESSAGE_CATALOG.filter((item) => {
      if (selectedCategory !== "all" && item.category !== selectedCategory) return false;
      if (!q) return true;
      const ov = overrides[item.key];
      return (
        item.label.toLowerCase().includes(q) ||
        item.key.toLowerCase().includes(q) ||
        item.defaultTitle.toLowerCase().includes(q) ||
        item.defaultBody.toLowerCase().includes(q) ||
        (ov?.title || "").toLowerCase().includes(q) ||
        (ov?.body || "").toLowerCase().includes(q)
      );
    });
  }, [selectedCategory, searchQuery, overrides]);

  const updateStyle = (patch: Partial<SystemDialogStyleConfig>) => {
    onChangeDialogStyle({
      ...resolvedStyle,
      ...patch,
    });
  };

  const updateMessageField = (key: string, field: "title" | "body", value: string) => {
    const def = SYSTEM_MESSAGE_CATALOG.find((m) => m.key === key);
    const prevEntry = overrides[key] || {};
    const nextEntry = { ...prevEntry, [field]: value };

    // Nettoyer les valeurs identiques au défaut pour garder la configuration légère
    if (def && (nextEntry.title === undefined || nextEntry.title === def.defaultTitle)) {
      delete nextEntry.title;
    }
    if (def && (nextEntry.body === undefined || nextEntry.body === def.defaultBody)) {
      delete nextEntry.body;
    }

    const nextMap = { ...overrides };
    if (!nextEntry.title && !nextEntry.body) {
      delete nextMap[key];
    } else {
      nextMap[key] = nextEntry;
    }
    onChangeMessages(nextMap);
  };

  const resetOneMessage = (key: string) => {
    const nextMap = { ...overrides };
    delete nextMap[key];
    onChangeMessages(nextMap);
  };

  const isStyleCustomized =
    resolvedStyle.borderRadiusPx !== DEFAULT_SYSTEM_DIALOG_STYLE.borderRadiusPx ||
    resolvedStyle.accentColor.toLowerCase() !== DEFAULT_SYSTEM_DIALOG_STYLE.accentColor.toLowerCase() ||
    resolvedStyle.fontSizePx !== DEFAULT_SYSTEM_DIALOG_STYLE.fontSizePx;

  return (
    <div className="space-y-4">
      {/* 1. Style global des boîtes de dialogue et notifications */}
      <Card className="min-w-0 overflow-hidden">
        <CardHeader className="p-4 sm:p-6 flex flex-row flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base sm:text-lg flex items-center gap-2">
              <Sliders className="h-4 w-4 text-teal-600 shrink-0" />
              <span>Apparence des boîtes de dialogue et notifications</span>
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-1">
              Ajustez la forme (arrondi des coins), la couleur d&apos;accentuation et la taille de police spécifique des fenêtres de dialogue. Par défaut, elles héritent automatiquement de la police choisie dans l&apos;onglet Typographie et Polices.
            </p>
          </div>
          {isStyleCustomized && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onChangeDialogStyle({ ...DEFAULT_SYSTEM_DIALOG_STYLE })}
              className="whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
              Réinitialiser le style
            </Button>
          )}
        </CardHeader>
        <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0 grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 space-y-4 min-w-0">
            {/* Rayon des coins / Forme */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-semibold">Forme et rayon des coins ({resolvedStyle.borderRadiusPx} px)</Label>
                <span className="text-[11px] text-muted-foreground">4 px à 28 px</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {RADIUS_PRESETS.map((preset) => (
                  <button
                    key={preset.px}
                    type="button"
                    onClick={() => updateStyle({ borderRadiusPx: preset.px })}
                    className={`h-8 px-2.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                      resolvedStyle.borderRadiusPx === preset.px
                        ? "bg-teal-600 text-white border-teal-600"
                        : "bg-background hover:bg-muted text-foreground border-input"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <input
                type="range"
                min={4}
                max={28}
                step={1}
                value={resolvedStyle.borderRadiusPx}
                onChange={(e) => updateStyle({ borderRadiusPx: Number(e.target.value) })}
                className="w-full accent-teal-600 cursor-pointer"
              />
            </div>

            {/* Couleur d'accentuation */}
            <div className="space-y-2">
              <Label className="text-xs font-semibold">Couleur d&apos;accentuation des dialogues</Label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="color"
                  value={resolvedStyle.accentColor}
                  onChange={(e) => updateStyle({ accentColor: e.target.value })}
                  className="h-9 w-11 cursor-pointer rounded border border-input p-0.5 shrink-0"
                />
                <Input
                  value={resolvedStyle.accentColor}
                  onChange={(e) => {
                    const v = e.target.value.trim();
                    if (/^#[0-9a-fA-F]{0,6}$/.test(v)) {
                      updateStyle({ accentColor: v.length === 7 ? v : resolvedStyle.accentColor });
                    }
                  }}
                  className="w-28 font-mono text-xs h-9"
                  maxLength={7}
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  {ACCENT_PRESETS.map((p) => (
                    <button
                      key={p.hex}
                      type="button"
                      title={p.label}
                      onClick={() => updateStyle({ accentColor: p.hex })}
                      className={`h-7 w-7 rounded-full border-2 transition-transform hover:scale-105 ${
                        resolvedStyle.accentColor.toLowerCase() === p.hex.toLowerCase()
                          ? "border-slate-900 scale-110"
                          : "border-white shadow-sm"
                      }`}
                      style={{ backgroundColor: p.hex }}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Taille de police des dialogues */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-semibold">
                  Taille de police des dialogues :{" "}
                  {resolvedStyle.fontSizePx === 0
                    ? "Auto (héritée de Typographie et Polices)"
                    : `${resolvedStyle.fontSizePx} px`}
                </Label>
                {resolvedStyle.fontSizePx > 0 && (
                  <button
                    type="button"
                    onClick={() => updateStyle({ fontSizePx: 0 })}
                    className="text-[11px] font-medium text-teal-700 hover:underline"
                  >
                    Revenir en Auto
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => updateStyle({ fontSizePx: 0 })}
                  className={`h-8 px-2.5 rounded-md border text-xs font-medium whitespace-nowrap ${
                    resolvedStyle.fontSizePx === 0
                      ? "bg-teal-600 text-white border-teal-600"
                      : "bg-background hover:bg-muted text-foreground border-input"
                  }`}
                >
                  Auto (Typographie)
                </button>
                {[12, 13, 14, 15, 16, 18].map((px) => (
                  <button
                    key={px}
                    type="button"
                    onClick={() => updateStyle({ fontSizePx: px })}
                    className={`h-8 px-2.5 rounded-md border text-xs font-medium whitespace-nowrap ${
                      resolvedStyle.fontSizePx === px
                        ? "bg-teal-600 text-white border-teal-600"
                        : "bg-background hover:bg-muted text-foreground border-input"
                    }`}
                  >
                    {px} px
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Aperçu en direct d'une boîte de dialogue */}
          <div className="lg:col-span-5 flex flex-col justify-center min-w-0">
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-100/80 p-4 flex flex-col items-center justify-center min-h-[210px]">
              <div className="text-[11px] font-medium text-slate-500 mb-2.5 self-start">
                Aperçu en direct d&apos;une boîte de dialogue
              </div>
              <div
                className="w-full max-w-sm bg-white border border-slate-200 shadow-lg p-4 space-y-3"
                style={{
                  borderRadius: `${resolvedStyle.borderRadiusPx}px`,
                  fontSize: resolvedStyle.fontSizePx > 0 ? `${resolvedStyle.fontSizePx}px` : undefined,
                  borderTopWidth: "3px",
                  borderTopColor: resolvedStyle.accentColor,
                }}
              >
                <div className="flex items-start gap-2.5">
                  <div
                    className="h-8 w-8 rounded-full flex items-center justify-center text-white shrink-0"
                    style={{ backgroundColor: resolvedStyle.accentColor }}
                  >
                    <Bell className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-slate-900 leading-snug">
                      Confirmation Administrateur requise
                    </div>
                    <p className="text-slate-600 mt-1 text-[0.9em] leading-relaxed">
                      Les boîtes de dialogue et alertes adopteront immédiatement cette forme, cette couleur d&apos;accent et cette taille de texte.
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <span className="px-3 py-1.5 rounded-md border border-slate-200 text-xs font-medium text-slate-700 bg-white">
                    Annuler
                  </span>
                  <span
                    className="px-3 py-1.5 rounded-md text-xs font-semibold text-white"
                    style={{ backgroundColor: resolvedStyle.accentColor }}
                  >
                    Confirmer
                  </span>
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 2. Catalogue des textes de notifications et boîtes de dialogue */}
      <Card className="min-w-0 overflow-hidden">
        <CardHeader className="p-4 sm:p-6 flex flex-row flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base sm:text-lg flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-teal-600 shrink-0" />
              <span>Textes des notifications et boîtes de dialogue par catégorie</span>
              <Badge variant="outline" className="text-[11px] font-medium">
                {SYSTEM_MESSAGE_CATALOG.length} modèles
              </Badge>
              {customizedCount > 0 && (
                <Badge className="bg-teal-600 text-white text-[11px]">
                  {customizedCount} personnalisé(s)
                </Badge>
              )}
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-1">
              Personnalisez les titres et messages système par domaine fonctionnel. Conservez les balises entre accolades (ex. <code className="px-1 py-0.5 rounded bg-muted text-[11px]">{"{species}"}</code>, <code className="px-1 py-0.5 rounded bg-muted text-[11px]">{"{success}"}</code>) afin que les valeurs dynamiques restent injectées automatiquement.
            </p>
          </div>
          {customizedCount > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onChangeMessages({})}
              className="whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
              Tout réinitialiser
            </Button>
          )}
        </CardHeader>
        <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0 space-y-4">
          {/* Recherche et filtres par catégorie */}
          <div className="space-y-2.5">
            <div className="relative max-w-md">
              <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher un texte, un titre ou une clé..."
                className="pl-9 h-9 text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedCategory("all")}
                className={`h-8 px-3 rounded-md border text-xs font-medium whitespace-nowrap transition-colors ${
                  selectedCategory === "all"
                    ? "bg-teal-600 text-white border-teal-600"
                    : "bg-background hover:bg-muted text-foreground border-input"
                }`}
              >
                Toutes les catégories ({SYSTEM_MESSAGE_CATALOG.length})
              </button>
              {SYSTEM_MESSAGE_CATEGORIES.map((cat) => {
                const count = SYSTEM_MESSAGE_CATALOG.filter((m) => m.category === cat.id).length;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`h-8 px-3 rounded-md border text-xs font-medium whitespace-nowrap transition-colors ${
                      selectedCategory === cat.id
                        ? "bg-teal-600 text-white border-teal-600"
                        : "bg-background hover:bg-muted text-foreground border-input"
                    }`}
                  >
                    {cat.label} ({count})
                  </button>
                );
              })}
            </div>
          </div>

          {/* Liste des messages */}
          {filteredItems.length === 0 ? (
            <div className="rounded-xl border border-dashed p-8 text-center text-xs text-muted-foreground">
              Aucun message système ne correspond à votre recherche.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {filteredItems.map((item) => {
                const catMeta = SYSTEM_MESSAGE_CATEGORIES.find((c) => c.id === item.category);
                const ov = overrides[item.key];
                const titleValue = ov?.title !== undefined ? ov.title : item.defaultTitle;
                const bodyValue = ov?.body !== undefined ? ov.body : item.defaultBody;
                const isEdited =
                  (ov?.title !== undefined && ov.title !== item.defaultTitle) ||
                  (ov?.body !== undefined && ov.body !== item.defaultBody);
                const kindMeta = KIND_LABELS[item.kind];

                return (
                  <div
                    key={item.key}
                    className={`rounded-xl border p-3.5 space-y-3 transition-colors ${
                      isEdited ? "border-teal-300 bg-teal-50/20" : "border-border bg-card"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="text-xs font-semibold text-foreground">{item.label}</span>
                        <Badge variant="outline" className={`text-[10px] px-1.5 py-0 ${kindMeta.cls}`}>
                          {kindMeta.label}
                        </Badge>
                        {catMeta && selectedCategory === "all" && (
                          <Badge variant="secondary" className="text-[10px] px-1.5 py-0 font-normal">
                            {catMeta.label}
                          </Badge>
                        )}
                        <code className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                          {item.key}
                        </code>
                        {isEdited && (
                          <Badge className="bg-teal-600 text-white text-[10px] px-1.5 py-0">
                            Modifié
                          </Badge>
                        )}
                      </div>
                      {isEdited && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => resetOneMessage(item.key)}
                          className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap shrink-0"
                        >
                          <RotateCcw className="h-3 w-3 mr-1" />
                          Défaut
                        </Button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                      <div className="md:col-span-4 space-y-1">
                        <Label htmlFor={`sysmsg-title-${item.key}`} className="text-[11px] text-muted-foreground">
                          Titre affiché
                        </Label>
                        <Input
                          id={`sysmsg-title-${item.key}`}
                          value={titleValue}
                          onChange={(e) => updateMessageField(item.key, "title", e.target.value)}
                          placeholder={item.defaultTitle}
                          className="h-8 text-xs"
                        />
                      </div>
                      <div className="md:col-span-8 space-y-1">
                        <Label htmlFor={`sysmsg-body-${item.key}`} className="text-[11px] text-muted-foreground">
                          Contenu du message
                        </Label>
                        <textarea
                          id={`sysmsg-body-${item.key}`}
                          rows={2}
                          value={bodyValue}
                          onChange={(e) => updateMessageField(item.key, "body", e.target.value)}
                          placeholder={item.defaultBody}
                          className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 resize-y"
                        />
                      </div>
                    </div>

                    {item.variables && item.variables.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span>Variables disponibles :</span>
                        {item.variables.map((v) => (
                          <code
                            key={v}
                            className="px-1.5 py-0.5 rounded bg-muted text-foreground font-mono text-[10px]"
                          >
                            {`{${v}}`}
                          </code>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
