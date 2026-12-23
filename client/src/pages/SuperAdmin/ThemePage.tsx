import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { compressImageFileToDataUrlWebp, readFileAsDataUrl } from "@/lib/imageCompression";
import { ICONS, PAGE_ICON_CHOICES } from "@/lib/domainIcons";
import { NAV_MENU_CATALOG } from "@shared/navMenuCatalog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Loader2, RotateCcw } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEffect, useMemo, useState } from "react";

type Domaine = {
  id: number;
  nomDomaine: string;
  codeSlug: string;
  description?: string | null;
  couleurTheme?: string | null;
  isActive: boolean;
  createdAt: string;
};

type SuperAdminTheme = {
  useLegacyDark: boolean;
  bg?: string;
  text?: string;
  sidebarBg?: string;
  headerBg?: string;
  surface?: string;
  border?: string;
  accent?: string;
  inputBg?: string;
  // Login page customization
  loginBgImage?: string;
  loginBgColor?: string;
  loginPrimaryColor?: string;
};

type DomainTheme = {
  from?: string;
  to?: string;
  icon?: string;
  logoUrl?: string;
  bgImage?: string;
  bg?: string;
  text?: string;
  sidebarBg?: string;
  headerBg?: string;
  surface?: string;
  border?: string;
  accent?: string;
  inputBg?: string;
  // Login page customization
  loginBgImage?: string;
  loginBgColor?: string;
  loginPrimaryColor?: string;
};

type ThemeConfig = {
  superAdmin: SuperAdminTheme;
  domains: Record<string, DomainTheme>;
  pageIcons?: Record<string, string>;
};

const DEFAULT_CFG: ThemeConfig = {
  superAdmin: {
    useLegacyDark: false,
    bg: "#e0e0e0",
    text: "#000000",
    sidebarBg: "#19191a",
    headerBg: "#205ff3",
    surface: "#ffffff",
    border: "#cbd5e1",
    accent: "#6bd8cb",
    inputBg: "#ffffff",
  },
  domains: {
    'CHASSE': {
      from: '#16a34a',
      to: '#15803d',
      headerBg: '#047104',
      sidebarBg: '#eeecec',
      bg: '#f5f5f5',
      text: '#010e06',
      surface: '#fffafa',
      border: '#069806',
      inputBg: '#e0e6f0',
    },
    'ALERTE': {
      from: '#f59e0b',
      to: '#f97316',
      border: '#0aae0a',
      inputBg: '#dbe0eb',
      icon: 'Bell',
    },
    'PRODUITS FORESTIERS': {
      inputBg: '#cfd8ec',
    },
    'REBOISEMENT': {
      from: '#51c27b',
      to: '#219bc4',
    },
    'CITES': {
      from: '#0f766e',
      to: '#047857',
      icon: 'Globe',
    },
  },
};

const SUPERADMIN_PALETTES: Array<{ name: string; values: Omit<SuperAdminTheme, 'useLegacyDark'> }> = [
  {
    name: 'Défaut (Clair / Bleu)',
    values: {
      bg: '#e0e0e0',
      text: '#000000',
      sidebarBg: '#19191a',
      headerBg: '#205ff3',
      surface: '#ffffff',
      border: '#cbd5e1',
      accent: '#6bd8cb',
      inputBg: '#ffffff',
    },
  },
  {
    name: 'Professionnel Navy/Teal',
    values: {
      bg: '#0b1326',
      text: '#dae2fd',
      sidebarBg: '#0d1220',
      headerBg: '#131b2e',
      surface: '#171f33',
      border: '#3d4947',
      accent: '#6bd8cb',
      inputBg: '#222a3d',
    },
  },
  {
    name: 'Sombre Bleu',
    values: {
      bg: '#070a12',
      text: '#93c5fd',
      sidebarBg: '#0b1220',
      headerBg: '#0b1220',
      surface: '#0f172a',
      border: '#1e293b',
      accent: '#3b82f6',
    },
  },
  {
    name: 'Sombre Or',
    values: {
      bg: '#0b0b0b',
      text: '#fde68a',
      sidebarBg: '#101010',
      headerBg: '#141414',
      surface: '#171717',
      border: '#2a2a2a',
      accent: '#f59e0b',
    },
  },
  {
    name: 'Clair',
    values: {
      bg: '#eef2f7',
      text: '#0f172a',
      sidebarBg: '#ffffff',
      headerBg: '#ffffff',
      surface: '#ffffff',
      border: '#cbd5e1',
      accent: '#2563eb',
    },
  },
  {
    name: 'Sombre Vert (legacy)',
    values: {
      bg: '#0a0a0a',
      text: '#22c55e',
      sidebarBg: '#111111',
      headerBg: '#0d1b0d',
      surface: '#1a1a1a',
      border: '#1a3a1a',
      accent: '#22c55e',
    },
  },
];

const DOMAIN_ICON_CHOICES = PAGE_ICON_CHOICES;

function safeParse(raw: string | null): ThemeConfig | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
    return null;
   }
}

function normalizeCfg(cfg: ThemeConfig): ThemeConfig {
  return {
    ...cfg,
    superAdmin: {
      ...cfg.superAdmin,
      useLegacyDark: false,
    },
    domains: {
      'CHASSE': { from: '#16a34a', to: '#15803d' },
      'ALERTE': { from: '#f59e0b', to: '#f97316' },
      'CITES': { from: '#0f766e', to: '#047857' },
      ...(cfg.domains || {}),
    },
    pageIcons: cfg.pageIcons && typeof cfg.pageIcons === 'object' ? { ...cfg.pageIcons } : {},
  };
}

export default function ThemePage() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data: domaines } = useQuery({
    queryKey: ["/api/domaines"],
    queryFn: () => apiRequest<Domaine[]>({ url: "/api/domaines", method: "GET" }),
    retry: false,
  });

  // Charger le thème actif depuis l'API
  const { data: activeThemeFromApi } = useQuery({
    queryKey: ["/api/themes/active"],
    queryFn: () => apiRequest<{ id: number; nom: string; config: ThemeConfig; isActive: boolean } | null>({ url: "/api/themes/active", method: "GET" }),
    retry: false,
  });

  const domainesList = useMemo(() => (Array.isArray(domaines) ? domaines : []), [domaines]);

  const [appliedCfg, setAppliedCfg] = useState<ThemeConfig>(() => normalizeCfg(safeParse(localStorage.getItem("theme:superadmin")) || DEFAULT_CFG));
  const [draftCfg, setDraftCfg] = useState<ThemeConfig>(() => normalizeCfg(safeParse(localStorage.getItem("theme:superadmin")) || DEFAULT_CFG));
  const [initialized, setInitialized] = useState(false);

  // Quand le thème API arrive, l'utiliser comme source de vérité
  useEffect(() => {
    if (activeThemeFromApi?.config && !initialized) {
      const cfg = normalizeCfg(activeThemeFromApi.config as ThemeConfig);
      setAppliedCfg(cfg);
      setDraftCfg(cfg);
      applyPreviewToDom(cfg.superAdmin);
      // Sync localStorage aussi
      try { localStorage.setItem("theme:superadmin", JSON.stringify(cfg)); } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
      setInitialized(true);
    }
  }, [activeThemeFromApi]);

  const applyPreviewToDom = (cfg: SuperAdminTheme) => {
    const html = document.documentElement;

    html.classList.add("superadmin-theme");
    // Variables --sa-* utilisées par superAdminTheme.css & darkSuperAdmin.css
    if (cfg.bg) html.style.setProperty("--sa-bg", cfg.bg);
    if (cfg.text) html.style.setProperty("--sa-text", cfg.text);
    if (cfg.sidebarBg) html.style.setProperty("--sa-sidebar-bg", cfg.sidebarBg);
    if (cfg.headerBg) html.style.setProperty("--sa-header-bg", cfg.headerBg);
    if (cfg.surface) html.style.setProperty("--sa-surface", cfg.surface);
    if (cfg.border) html.style.setProperty("--sa-border", cfg.border);
    if (cfg.accent) html.style.setProperty("--sa-primary", cfg.accent);
    if (cfg.text) html.style.setProperty("--sa-text-secondary", cfg.text);
    if (cfg.inputBg) html.style.setProperty("--sa-input-bg", cfg.inputBg);
    // Compat legacy
    if (cfg.bg) html.style.setProperty("--superadmin-bg", cfg.bg);
    if (cfg.text) html.style.setProperty("--superadmin-text", cfg.text);
    if (cfg.sidebarBg) html.style.setProperty("--superadmin-sidebar-bg", cfg.sidebarBg);
    if (cfg.headerBg) html.style.setProperty("--superadmin-header-bg", cfg.headerBg);
    if (cfg.surface) html.style.setProperty("--superadmin-surface", cfg.surface);
    if (cfg.border) html.style.setProperty("--superadmin-border", cfg.border);
    if (cfg.accent) html.style.setProperty("--superadmin-accent", cfg.accent);
  };

  const hasChanges = useMemo(() => {
    try {
      return JSON.stringify(draftCfg) !== JSON.stringify(appliedCfg);
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      return true;
     }
  }, [draftCfg, appliedCfg]);

  useEffect(() => {
    applyPreviewToDom(draftCfg.superAdmin);
  }, [draftCfg.superAdmin.bg, draftCfg.superAdmin.text, draftCfg.superAdmin.sidebarBg, draftCfg.superAdmin.headerBg, draftCfg.superAdmin.surface, draftCfg.superAdmin.border, draftCfg.superAdmin.accent, draftCfg.superAdmin.inputBg]);

  useEffect(() => {
    return () => {
      applyPreviewToDom(appliedCfg.superAdmin);
    };
  }, [appliedCfg.superAdmin.bg, appliedCfg.superAdmin.text, appliedCfg.superAdmin.sidebarBg, appliedCfg.superAdmin.headerBg, appliedCfg.superAdmin.surface, appliedCfg.superAdmin.border, appliedCfg.superAdmin.accent, appliedCfg.superAdmin.inputBg]);

  const saveMutation = useMutation({
    mutationFn: async (cfg: ThemeConfig) => {
      return apiRequest({
        url: "/api/themes",
        method: "POST",
        data: {
          nom: "default",
          config: cfg,
          isActive: true,
        },
      });
    },
    onSuccess: (saved: any) => {
      if (saved?.config) {
        const synced = normalizeCfg(saved.config as ThemeConfig);
        setAppliedCfg(synced);
        setDraftCfg(synced);
        try { localStorage.setItem("theme:superadmin", JSON.stringify(synced)); } catch {}
        try { window.dispatchEvent(new Event('theme:superadmin:updated')); } catch {}
      }
      qc.invalidateQueries({ queryKey: ["/api/themes/active"] });
      toast({ title: "Thème sauvegardé", description: "Couleurs, logos et icônes ont été enregistrés et seront appliqués partout." });
    },
    onError: (e: any) => {
      toast({ title: "Erreur", description: e?.message || "Impossible de sauvegarder le thème.", variant: "destructive" });
    },
  });

  const applyChanges = () => {
    const next = normalizeCfg(draftCfg);
    // Sauvegarder en localStorage (fallback immédiat)
    try {
      localStorage.setItem("theme:superadmin", JSON.stringify(next));
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
    setDraftCfg(next);
    setAppliedCfg(next);
    try {
      window.dispatchEvent(new Event('theme:superadmin:updated'));
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
    // Persister en base de données
    saveMutation.mutate(next);
  };

  const [editingField, setEditingField] = useState<string | null>(null);

  const ColorField = ({
    id,
    value,
    placeholder,
    onChange,
  }: {
    id: string;
    value: string;
    placeholder?: string;
    onChange: (next: string) => void;
  }) => {
    const isEditing = editingField === id;

    return (
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={value || placeholder || "#000000"}
          onChange={(e) => onChange(e.target.value)}
          className="h-10 w-12 cursor-pointer rounded border border-input p-0.5"
        />
        <div className="flex-1">
          {isEditing ? (
            <Input
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onBlur={() => setEditingField(null)}
              placeholder={placeholder}
              autoFocus
            />
          ) : (
            <button
              type="button"
              className="h-10 w-full rounded-md border bg-muted px-3 py-2 text-left text-sm text-muted-foreground flex items-center justify-between"
              onClick={() => setEditingField(id)}
            >
              <span className="font-mono">{value || placeholder || "-"}</span>
              <Pencil className="h-4 w-4 text-muted-foreground" />
            </button>
          )}
        </div>
      </div>
    );
  };

  const [activeTab, setActiveTab] = useState<string>("superadmin");
  const selectedDomain = activeTab === "superadmin" ? "" : activeTab;

  const domainKey = String(selectedDomain || "").toUpperCase();
  const domainTheme: DomainTheme = draftCfg.domains[domainKey] || {};

  const updateSuperAdmin = (patch: Partial<SuperAdminTheme>) => {
    setDraftCfg((prev) => ({
      ...prev,
      superAdmin: { ...prev.superAdmin, ...patch },
    }));
  };

  const updateDomain = (patch: Partial<DomainTheme>) => {
    setDraftCfg((prev) => ({
      ...prev,
      domains: {
        ...prev.domains,
        [domainKey]: { ...(prev.domains[domainKey] || {}), ...patch },
      },
    }));
  };

  const resetDraft = () => {
    setDraftCfg(normalizeCfg(DEFAULT_CFG));
  };

  const resetDomainDraft = (domainSlug: string) => {
    setDraftCfg((prev) => ({
      ...prev,
      domains: {
        ...prev.domains,
        [domainSlug]: DEFAULT_CFG.domains[domainSlug] || {}
      }
    }));
  };

  const applyPalette = (p: (typeof SUPERADMIN_PALETTES)[number]) => {
    setDraftCfg((prev) => ({
      ...prev,
      superAdmin: {
        ...prev.superAdmin,
        ...p.values,
      },
    }));
  };

  const activePaletteName = useMemo(() => {
    const cur = draftCfg.superAdmin;
    const match = SUPERADMIN_PALETTES.find((p) => {
      return (
        (cur.bg || "") === (p.values.bg || "") &&
        (cur.text || "") === (p.values.text || "") &&
        (cur.sidebarBg || "") === (p.values.sidebarBg || "") &&
        (cur.headerBg || "") === (p.values.headerBg || "") &&
        (cur.surface || "") === (p.values.surface || "") &&
        (cur.border || "") === (p.values.border || "") &&
        (cur.accent || "") === (p.values.accent || "")
      );
    });
    return match?.name || "";
  }, [draftCfg.superAdmin.bg, draftCfg.superAdmin.text, draftCfg.superAdmin.sidebarBg, draftCfg.superAdmin.headerBg, draftCfg.superAdmin.surface, draftCfg.superAdmin.border, draftCfg.superAdmin.accent]);

  const appliedPaletteName = useMemo(() => {
    const cur = appliedCfg.superAdmin;
    const match = SUPERADMIN_PALETTES.find((p) => {
      return (
        (cur.bg || "") === (p.values.bg || "") &&
        (cur.text || "") === (p.values.text || "") &&
        (cur.sidebarBg || "") === (p.values.sidebarBg || "") &&
        (cur.headerBg || "") === (p.values.headerBg || "") &&
        (cur.surface || "") === (p.values.surface || "") &&
        (cur.border || "") === (p.values.border || "") &&
        (cur.accent || "") === (p.values.accent || "")
      );
    });
    return match?.name || "";
  }, [appliedCfg.superAdmin.bg, appliedCfg.superAdmin.text, appliedCfg.superAdmin.sidebarBg, appliedCfg.superAdmin.headerBg, appliedCfg.superAdmin.surface, appliedCfg.superAdmin.border, appliedCfg.superAdmin.accent]);

  const onUploadDomainImage = async (
    file: File | null | undefined,
    field: 'logoUrl' | 'bgImage' | 'loginBgImage',
    maxDimension: number,
    quality: number
  ) => {
    if (!file) return;
    try {
      const { dataUrl } = await compressImageFileToDataUrlWebp(file, { maxDimension, quality });
      updateDomain({ [field]: dataUrl });
    } catch (e) {
      if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      try {
        const dataUrl = await readFileAsDataUrl(file);
        updateDomain({ [field]: dataUrl });
      } catch {}
    }
  };

  const onUploadDomainLogo = (file: File | null) => onUploadDomainImage(file, 'logoUrl', 512, 0.85);

  return (
    <div className="space-y-4 w-full min-w-0 max-w-6xl mx-auto py-3 sm:py-4">
        <div className="space-y-1">
          <h2 className="text-2xl font-bold">Thème</h2>
          <div className="text-sm opacity-75">Personnaliser les couleurs et l'apparence</div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline">
                Tout Réinitialiser (Défaut)
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Confirmer la réinitialisation globale</AlertDialogTitle>
                <AlertDialogDescription>
                  Voulez-vous réinitialiser les thèmes de tous les domaines ainsi que le thème SuperAdmin aux valeurs par défaut ? Vous devrez cliquer sur "Appliquer" pour prendre effet.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Annuler</AlertDialogCancel>
                <AlertDialogAction onClick={resetDraft}>Réinitialiser tout</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <Button onClick={applyChanges} disabled={!hasChanges || saveMutation.isPending} className="bg-teal-600 hover:bg-teal-700">
            {saveMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Appliquer
          </Button>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="mb-4 flex flex-wrap h-auto justify-start">
            <TabsTrigger value="superadmin">SuperAdmin</TabsTrigger>
            {domainesList.map((d) => (
              <TabsTrigger key={d.id} value={d.nomDomaine}>{d.nomDomaine}</TabsTrigger>
            ))}
            <TabsTrigger value="page-icons">Icônes des pages</TabsTrigger>
          </TabsList>

          <TabsContent value="superadmin" className="mt-0">
            <Card className="min-w-0 overflow-hidden">
              <CardHeader className="p-4 sm:p-6">
                <CardTitle>SuperAdmin</CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0 grid gap-4 md:grid-cols-2">
                <div className="md:col-span-2 grid gap-2 min-w-0">
                  <Label>Palettes proposées</Label>
                  <div className="flex flex-wrap items-center gap-2">
                    {SUPERADMIN_PALETTES.map((p) => (
                      <button
                        key={p.name}
                        type="button"
                        onClick={() => applyPalette(p)}
                        className={`h-9 px-3 text-sm rounded-md border ${
                          appliedPaletteName === p.name
                            ? "bg-teal-600 text-white border-teal-600 hover:bg-teal-700"
                            : activePaletteName === p.name
                              ? "bg-muted font-medium hover:bg-muted"
                              : "bg-background hover:bg-muted"
                        }`}
                      >
                        {p.name}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Couleur de fond</Label>
                  <ColorField
                    id="sa-bg"
                    value={draftCfg.superAdmin.bg || ""}
                    placeholder="#0a0a0a"
                    onChange={(next) => updateSuperAdmin({ bg: next })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Couleur du texte</Label>
                  <ColorField
                    id="sa-text"
                    value={draftCfg.superAdmin.text || ""}
                    placeholder="#22c55e"
                    onChange={(next) => updateSuperAdmin({ text: next })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Fond sidebar</Label>
                  <ColorField
                    id="sa-sidebar"
                    value={draftCfg.superAdmin.sidebarBg || ""}
                    placeholder="#111111"
                    onChange={(next) => updateSuperAdmin({ sidebarBg: next })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Fond header</Label>
                  <ColorField
                    id="sa-header"
                    value={draftCfg.superAdmin.headerBg || ""}
                    placeholder="#0d1b0d"
                    onChange={(next) => updateSuperAdmin({ headerBg: next })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Fond surface (cards)</Label>
                  <ColorField
                    id="sa-surface"
                    value={draftCfg.superAdmin.surface || ""}
                    placeholder="#1a1a1a"
                    onChange={(next) => updateSuperAdmin({ surface: next })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Couleur bordure</Label>
                  <ColorField
                    id="sa-border"
                    value={draftCfg.superAdmin.border || ""}
                    placeholder="#1a3a1a"
                    onChange={(next) => updateSuperAdmin({ border: next })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Couleur accent</Label>
                  <ColorField
                    id="sa-accent"
                    value={draftCfg.superAdmin.accent || ""}
                    placeholder="#22c55e"
                    onChange={(next) => updateSuperAdmin({ accent: next })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Fond des zones de saisie</Label>
                  <ColorField
                    id="sa-input-bg"
                    value={draftCfg.superAdmin.inputBg || ""}
                    placeholder="#222a3d"
                    onChange={(next) => updateSuperAdmin({ inputBg: next })}
                  />
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="page-icons" className="mt-0">
            <Card className="min-w-0 overflow-hidden">
              <CardHeader className="p-4 sm:p-6 flex flex-row flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle className="text-base sm:text-lg">Icônes des pages et menus</CardTitle>
                  <p className="text-xs text-muted-foreground mt-1">
                    Personnalisez les icônes affichées dans la barre de navigation. Cliquez sur « Appliquer » pour enregistrer en base pour tous les postes.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDraftCfg((prev) => ({ ...prev, pageIcons: {} }))}
                  className="whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                  Réinitialiser les icônes
                </Button>
              </CardHeader>
              <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {NAV_MENU_CATALOG.map((item) => {
                    const selected = draftCfg.pageIcons?.[item.key] || "";
                    const PreviewIcon = selected && ICONS[selected] ? ICONS[selected] : null;
                    return (
                      <div
                        key={item.key}
                        className="flex items-center gap-3 rounded-lg border border-border bg-card p-3 min-w-0"
                      >
                        <div className="h-9 w-9 rounded-md border bg-muted/60 flex items-center justify-center shrink-0">
                          {PreviewIcon ? (
                            <PreviewIcon className="h-4 w-4 text-teal-600" />
                          ) : (
                            <span className="text-[10px] font-medium text-muted-foreground">Auto</span>
                          )}
                        </div>
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="text-xs font-semibold truncate" title={item.label}>
                            {item.label}
                          </div>
                          <select
                            className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                            value={selected}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setDraftCfg((prev) => {
                                const nextIcons = { ...(prev.pageIcons || {}) };
                                if (!nextVal) {
                                  delete nextIcons[item.key];
                                } else {
                                  nextIcons[item.key] = nextVal;
                                }
                                return { ...prev, pageIcons: nextIcons };
                              });
                            }}
                          >
                            <option value="">(Icône par défaut)</option>
                            {PAGE_ICON_CHOICES.map((iconName) => (
                              <option key={iconName} value={iconName}>
                                {iconName}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {activeTab !== "superadmin" && activeTab !== "page-icons" && (
            <TabsContent value={activeTab} className="mt-0">
              <Card className="min-w-0 overflow-hidden">
                <CardHeader className="p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <CardTitle>Configuration: {activeTab}</CardTitle>
                  <Button variant="ghost" size="sm" onClick={() => resetDomainDraft(activeTab)} className="text-red-600 hover:text-red-700 hover:bg-red-50">
                    Réinitialiser ce domaine
                  </Button>
                </CardHeader>
                <CardContent className="space-y-8">
                  {/* --- SECTION: THEME RAPIDE --- */}
                  <div className="space-y-4">
                    <h3 className="text-lg font-semibold border-b pb-2 text-primary">Thème Rapide</h3>
                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="space-y-2">
                        <Label>Couleur prédéfinie (Couleur du card)</Label>
                <select
                  className="h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  onChange={(e) => {
                    const val = e.target.value;
                    // Couleurs des domaines
                    if (val === 'orange') updateDomain({ from: '#f59e0b', to: '#f97316' });
                    else if (val === 'green') updateDomain({ from: '#16a34a', to: '#15803d' });
                    else if (val === 'teal') updateDomain({ from: '#14b8a6', to: '#0d9488' });
                    else if (val === 'lightgreen') updateDomain({ from: '#22c55e', to: '#16a34a' });
                    // Autres palettes
                    else if (val === 'blue') updateDomain({ from: '#3b82f6', to: '#1d4ed8' });
                    else if (val === 'red') updateDomain({ from: '#ef4444', to: '#b91c1c' });
                    else if (val === 'purple') updateDomain({ from: '#a855f7', to: '#7e22ce' });
                    else if (val === 'indigo') updateDomain({ from: '#6366f1', to: '#4338ca' });
                    else if (val === 'rose') updateDomain({ from: '#f43f5e', to: '#be123c' });
                    else if (val === 'darkgray') updateDomain({ from: '#475569', to: '#1e293b' });
                    // Remettre la valeur à "" après sélection pour agir comme un bouton d'action
                    e.target.value = "";
                  }}
                  defaultValue=""
                >
                  <option value="" disabled>Choisir un thème prédéfini...</option>
                  <optgroup label="Couleurs de base (Domaines)">
                    <option value="orange">Orange (Alerte)</option>
                    <option value="green">Vert sombre (Chasse)</option>
                    <option value="teal">Turquoise (Produits Forestiers)</option>
                    <option value="lightgreen">Vert clair (Reboisement)</option>
                  </optgroup>
                  <optgroup label="Autres Palettes">
                    <option value="blue">Bleu Océan</option>
                    <option value="red">Rouge Rubis</option>
                    <option value="purple">Violet Améthyste</option>
                    <option value="indigo">Indigo Profond</option>
                    <option value="rose">Rose Framboise</option>
                    <option value="darkgray">Gris Ardoise</option>
                  </optgroup>
                </select>
              </div>
            </div>
          </div>

          {/* --- SECTION: DETAILS DOMAINE --- */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold border-b pb-2 text-primary">Interface du Domaine</h3>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label>Dégradé - début</Label>
                <ColorField
                  id="dom-from"
                  value={domainTheme.from || ""}
                  placeholder="#16a34a"
                  onChange={(next) => updateDomain({ from: next })}
                />
              </div>
              <div className="space-y-2">
                <Label>Dégradé - fin</Label>
                <ColorField
                  id="dom-to"
                  value={domainTheme.to || ""}
                  placeholder="#22c55e"
                  onChange={(next) => updateDomain({ to: next })}
                />
              </div>
              <div className="space-y-2">
                <Label>Icône</Label>
                <select
                  className="h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={domainTheme.icon || ''}
                  onChange={(e) => updateDomain({ icon: e.target.value })}
                >
                  <option value="">(défaut)</option>
                  {DOMAIN_ICON_CHOICES.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label>Logo (URL)</Label>
                <Input value={domainTheme.logoUrl || ""} onChange={(e) => updateDomain({ logoUrl: e.target.value })} placeholder="/logo.png" />
              </div>

              <div className="space-y-2 md:col-span-2 mt-4">
                <div className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-4">Couleurs globales</div>
                <div className="grid gap-4 grid-cols-2 md:grid-cols-4">
                  <div className="space-y-2">
                    <Label>Couleur de fond (Page)</Label>
                    <ColorField
                      id="dom-bg"
                      value={domainTheme.bg || ""}
                      placeholder="#0a0a0a"
                      onChange={(next) => updateDomain({ bg: next })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Couleur du texte</Label>
                    <ColorField
                      id="dom-text"
                      value={domainTheme.text || ""}
                      placeholder="#22c55e"
                      onChange={(next) => updateDomain({ text: next })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Fond sidebar</Label>
                    <ColorField
                      id="dom-sidebar"
                      value={domainTheme.sidebarBg || ""}
                      placeholder="#111111"
                      onChange={(next) => updateDomain({ sidebarBg: next })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Fond header</Label>
                    <ColorField
                      id="dom-header"
                      value={domainTheme.headerBg || ""}
                      placeholder="#0d1b0d"
                      onChange={(next) => updateDomain({ headerBg: next })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Fond surface (cards)</Label>
                    <ColorField
                      id="dom-surface"
                      value={domainTheme.surface || ""}
                      placeholder="#1a1a1a"
                      onChange={(next) => updateDomain({ surface: next })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Couleur bordure</Label>
                    <ColorField
                      id="dom-border"
                      value={domainTheme.border || ""}
                      placeholder="#1a3a1a"
                      onChange={(next) => updateDomain({ border: next })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Couleur accent</Label>
                    <ColorField
                      id="dom-accent"
                      value={domainTheme.accent || ""}
                      placeholder="#22c55e"
                      onChange={(next) => updateDomain({ accent: next })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Fond des zones de saisie</Label>
                    <ColorField
                      id="dom-input-bg"
                      value={domainTheme.inputBg || ""}
                      placeholder="#222a3d"
                      onChange={(next) => updateDomain({ inputBg: next })}
                    />
                  </div>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2 md:col-span-2 mt-4">
                <div className="space-y-2">
                  <div className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-4">Médias et Fond (Logo)</div>
                  <Label>Téléverser un logo / icône</Label>
                <input
                  type="file"
                  accept="image/*"
                  className="block w-full text-sm text-gray-700 file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-2 file:text-sm"
                  onChange={(e) => onUploadDomainLogo(e.target.files?.[0] || null)}
                />
                {domainTheme.logoUrl ? (
                  <div className="mt-2 flex items-center gap-3">
                    <img src={domainTheme.logoUrl} alt="preview" className="h-10 w-10 rounded bg-white object-contain" />
                    <Button type="button" variant="outline" onClick={() => updateDomain({ logoUrl: '' })}>
                      Enlever le logo
                    </Button>
                  </div>
                ) : null}
              </div>

              <div className="space-y-2">
                <div className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-4">Image de fond</div>
                <Label>Image de fond personnalisée (Remplace les couleurs)</Label>
                <input
                  type="file"
                  accept="image/*"
                  className="block w-full text-sm text-gray-700 file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-2 file:text-sm"
                  onChange={(e) => void onUploadDomainImage(e.target.files?.[0], 'bgImage', 1600, 0.82)}
                />
                {domainTheme.bgImage ? (
                  <div className="mt-2 flex items-center gap-3">
                    <img src={domainTheme.bgImage} alt="preview bg" className="h-20 w-32 rounded bg-white object-cover shadow-sm" />
                    <Button type="button" variant="outline" onClick={() => updateDomain({ bgImage: '' })}>
                      Enlever l'image de fond
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          {/* --- SECTION: LOGIN PAGE --- */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold border-b pb-2 text-primary">Page de Connexion (Login)</h3>
            <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Couleur de fond (Login)</Label>
                    <ColorField
                      id="dom-login-bg"
                      value={domainTheme.loginBgColor || ""}
                      placeholder="#2d6a4f"
                      onChange={(next) => updateDomain({ loginBgColor: next })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Couleur principale (Login)</Label>
                    <ColorField
                      id="dom-login-primary"
                      value={domainTheme.loginPrimaryColor || ""}
                      placeholder="#16a34a"
                      onChange={(next) => updateDomain({ loginPrimaryColor: next })}
                    />
                  </div>
                </div>
                <div className="space-y-2 mt-3">
                  <Label>Image de fond de la page de connexion</Label>
                  <input
                    type="file"
                    accept="image/*"
                    className="block w-full text-sm text-gray-700 file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-2 file:text-sm"
                    onChange={(e) => void onUploadDomainImage(e.target.files?.[0], 'loginBgImage', 1600, 0.82)}
                  />
                  {(domainTheme.loginBgImage || activeTab === 'CHASSE') ? (
                    <div className="mt-2 flex items-center gap-3">
                      <img src={domainTheme.loginBgImage || (activeTab === 'CHASSE' ? '/login_bg_chasse.webp' : '')} alt="preview login bg" className="h-20 w-32 rounded bg-white object-cover shadow-sm" />
                      {domainTheme.loginBgImage ? (
                        <Button type="button" variant="outline" onClick={() => updateDomain({ loginBgImage: '' })}>
                          Enlever l'image de fond
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground italic">Image par défaut du domaine</span>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="text-sm text-muted-foreground mt-6">
              Les changements s'appliquent automatiquement sur la page d'accueil.
            </div>
              </CardContent>
            </Card>
            </TabsContent>
          )}
        </Tabs>
    </div>
  );
}
