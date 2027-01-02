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
import {
  ICONS,
  PAGE_ICON_CHOICES,
  DEFAULT_APP_BRANDING,
  applyAppBrandingToDocument,
  getDefaultDomainBrandingMeta,
  resolveAppBranding,
  resolveDomainBranding,
  type AppBrandingConfig,
  type ThemeDomainEntry,
} from "@/lib/domainIcons";
import {
  applyTypographyToDocument,
  resolveAppTypography,
  type AppTypographyConfig,
} from "@/lib/appTypography";
import {
  applySystemDialogStyleToDocument,
  resolveSystemDialogStyle,
  type SystemDialogStyleConfig,
  type SystemMessagesOverridesMap,
} from "@/lib/systemMessages";
import ThemeTypographyTab from "@/components/superadmin/ThemeTypographyTab";
import ThemeSystemMessagesTab from "@/components/superadmin/ThemeSystemMessagesTab";
import { getAppLogo } from "@/utils/environment";
import { NAV_MENU_CATALOG } from "@shared/navMenuCatalog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Loader2, RotateCcw, Upload } from "lucide-react";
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

type DomainTheme = ThemeDomainEntry & {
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
  branding?: AppBrandingConfig;
  typography?: AppTypographyConfig;
  systemMessages?: SystemMessagesOverridesMap;
  dialogStyle?: SystemDialogStyleConfig;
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

const ACCEPT_LOGO_FORMATS =
  ".svg,.ico,.png,.webp,.jpg,.jpeg,image/svg+xml,image/x-icon,image/vnd.microsoft.icon,image/png,image/webp,image/jpeg";
const ACCEPT_FAVICON_FORMATS =
  ".svg,.ico,.png,image/svg+xml,image/x-icon,image/vnd.microsoft.icon,image/png";
const NON_DOMAIN_TABS = new Set([
  "superadmin",
  "page-icons",
  "branding",
  "app-identity",
  "typography",
  "system-messages",
]);

function unwrapDomainesPayload(raw: unknown): Domaine[] {
  if (Array.isArray(raw)) return raw as Domaine[];
  if (raw && typeof raw === "object" && Array.isArray((raw as { data?: unknown }).data)) {
    return (raw as { data: Domaine[] }).data;
  }
  return [];
}

function safeParse(raw: string | null): ThemeConfig | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
    return null;
   }
}

function normalizeCfg(cfg: ThemeConfig): ThemeConfig {
  const cleanedDomains: Record<string, DomainTheme> = {
    'CHASSE': { from: '#16a34a', to: '#15803d' },
    'ALERTE': { from: '#f59e0b', to: '#f97316' },
    'CITES': { from: '#0f766e', to: '#047857' },
    ...(cfg.domains || {}),
  };
  delete cleanedDomains['TYPOGRAPHY'];
  delete cleanedDomains['typography'];

  return {
    ...cfg,
    superAdmin: {
      ...cfg.superAdmin,
      useLegacyDark: false,
    },
    domains: cleanedDomains,
    pageIcons: cfg.pageIcons && typeof cfg.pageIcons === 'object' ? { ...cfg.pageIcons } : {},
    branding: resolveAppBranding(cfg.branding),
    typography: resolveAppTypography(cfg.typography),
    systemMessages: cfg.systemMessages && typeof cfg.systemMessages === 'object' ? { ...cfg.systemMessages } : {},
    dialogStyle: resolveSystemDialogStyle(cfg.dialogStyle),
  };
}

export default function ThemePage() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data: domainesRaw, isError: domainesError } = useQuery({
    queryKey: ["/api/domaines"],
    queryFn: () => apiRequest<Domaine[]>({ url: "/api/domaines", method: "GET" }),
    retry: 1,
    refetchOnWindowFocus: true,
  });

  const primaryDomaines = useMemo(() => unwrapDomainesPayload(domainesRaw), [domainesRaw]);

  const { data: publicDomainesRaw } = useQuery({
    queryKey: ["/api/domaines/public/active"],
    queryFn: () => apiRequest<Domaine[]>({ url: "/api/domaines/public/active", method: "GET" }),
    enabled: domainesError || primaryDomaines.length === 0,
    retry: 1,
  });

  // Charger le thème actif depuis l'API
  const { data: activeThemeFromApi } = useQuery({
    queryKey: ["/api/themes/active"],
    queryFn: () => apiRequest<{ id: number; nom: string; config: ThemeConfig; isActive: boolean } | null>({ url: "/api/themes/active", method: "GET" }),
    retry: 1,
  });

  const [appliedCfg, setAppliedCfg] = useState<ThemeConfig>(() => normalizeCfg(safeParse(localStorage.getItem("theme:superadmin")) || DEFAULT_CFG));
  const [draftCfg, setDraftCfg] = useState<ThemeConfig>(() => normalizeCfg(safeParse(localStorage.getItem("theme:superadmin")) || DEFAULT_CFG));
  const [initialized, setInitialized] = useState(false);

  const domainesList = useMemo(() => {
    const fromApi =
      primaryDomaines.length > 0 ? primaryDomaines : unwrapDomainesPayload(publicDomainesRaw);
    if (fromApi.length > 0) {
      return [...fromApi].sort((a, b) =>
        String(a.nomDomaine || "").localeCompare(String(b.nomDomaine || ""), "fr", {
          sensitivity: "base",
        })
      );
    }
    // Repli de secours si la base locale est vide ou hors ligne : expose les domaines connus + configurés
    const keys = Array.from(
      new Set([
        ...Object.keys(DEFAULT_CFG.domains || {}),
        ...Object.keys(draftCfg.domains || {}),
      ])
    ).sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }));
    return keys.map((nomDomaine, idx) => ({
      id: -(idx + 1),
      nomDomaine,
      codeSlug: nomDomaine.toLowerCase().replace(/\s+/g, "_"),
      isActive: true,
      createdAt: "",
    }));
  }, [primaryDomaines, publicDomainesRaw, draftCfg.domains]);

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
    applyTypographyToDocument(draftCfg.typography);
  }, [draftCfg.typography]);

  useEffect(() => {
    applySystemDialogStyleToDocument(draftCfg.dialogStyle);
  }, [draftCfg.dialogStyle]);

  useEffect(() => {
    return () => {
      applyPreviewToDom(appliedCfg.superAdmin);
      applyTypographyToDocument(appliedCfg.typography);
      applySystemDialogStyleToDocument(appliedCfg.dialogStyle);
    };
  }, [appliedCfg.superAdmin.bg, appliedCfg.superAdmin.text, appliedCfg.superAdmin.sidebarBg, appliedCfg.superAdmin.headerBg, appliedCfg.superAdmin.surface, appliedCfg.superAdmin.border, appliedCfg.superAdmin.accent, appliedCfg.superAdmin.inputBg, appliedCfg.typography, appliedCfg.dialogStyle]);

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
      toast({ title: "Thème sauvegardé", description: "Couleurs, polices, logos et icônes ont été enregistrés et seront appliqués partout." });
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
    applyAppBrandingToDocument(next.branding);
    applyTypographyToDocument(next.typography);
    applySystemDialogStyleToDocument(next.dialogStyle);
    try {
      window.dispatchEvent(new Event('theme:superadmin:updated'));
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
    // Persister en base de données
    saveMutation.mutate(next);
  };

  const currentBranding = resolveAppBranding(draftCfg.branding);
  const updateBranding = (patch: Partial<AppBrandingConfig>) => {
    setDraftCfg((prev) => ({
      ...prev,
      branding: {
        ...resolveAppBranding(prev.branding),
        ...patch,
      },
    }));
  };

  const processLogoFile = async (
    file: File | null | undefined,
    opts: { maxDimension?: number; preservePng?: boolean } = {}
  ): Promise<string | null> => {
    if (!file) return null;
    if (file.size > 3 * 1024 * 1024) {
      toast({
        title: "Fichier trop volumineux",
        description: "La taille maximale autorisée pour un logo ou un favicon est de 3 Mo.",
        variant: "destructive",
      });
      return null;
    }
    const lowerName = (file.name || "").toLowerCase();
    const isSvg = file.type === "image/svg+xml" || lowerName.endsWith(".svg");
    const isIco =
      file.type === "image/x-icon" ||
      file.type === "image/vnd.microsoft.icon" ||
      lowerName.endsWith(".ico");
    const isSmallPng =
      Boolean(opts.preservePng) &&
      (file.type === "image/png" || lowerName.endsWith(".png")) &&
      file.size <= 250 * 1024;
    try {
      if (isSvg || isIco || isSmallPng) {
        return await readFileAsDataUrl(file);
      }
      const { dataUrl } = await compressImageFileToDataUrlWebp(file, {
        maxDimension: opts.maxDimension ?? 256,
        quality: 0.88,
      });
      return dataUrl;
    } catch {
      try {
        return await readFileAsDataUrl(file);
      } catch {
        return null;
      }
    }
  };

  const onUploadBrandingImage = async (
    file: File | null | undefined,
    field:
      | "headerFlagUrl"
      | "emblemLeftUrl"
      | "emblemRightUrl"
      | "browserFaviconUrl"
      | "appLogoUrl"
      | "notificationIconUrl",
    maxDimension = 256
  ) => {
    const dataUrl = await processLogoFile(file, {
      maxDimension,
      preservePng:
        field === "browserFaviconUrl" ||
        field === "appLogoUrl" ||
        field === "notificationIconUrl",
    });
    if (dataUrl) {
      updateBranding({ [field]: dataUrl });
    }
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
  const isDomainTab = !NON_DOMAIN_TABS.has(activeTab);
  const selectedDomain = isDomainTab ? activeTab : "";

  const domainKey = String(selectedDomain || "").toUpperCase();
  const domainTheme: DomainTheme = draftCfg.domains[domainKey] || {};
  const domainDefaultMeta = useMemo(
    () => (domainKey ? getDefaultDomainBrandingMeta(domainKey, currentBranding) : null),
    [domainKey, currentBranding]
  );
  const resolvedActiveDomainBranding = useMemo(
    () => (domainKey ? resolveDomainBranding(domainKey, draftCfg) : null),
    [domainKey, draftCfg]
  );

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
    field: 'logoUrl' | 'headerFlagUrl' | 'bgImage' | 'loginBgImage',
    maxDimension: number,
    quality: number
  ) => {
    if (!file) return;
    if (field === 'logoUrl' || field === 'headerFlagUrl') {
      const dataUrl = await processLogoFile(file, {
        maxDimension,
        preservePng: field === 'logoUrl',
      });
      if (dataUrl) updateDomain({ [field]: dataUrl });
      return;
    }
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

  const onUploadDomainLogo = (file: File | null) => onUploadDomainImage(file, 'logoUrl', 512, 0.88);
  const onUploadDomainFlag = (file: File | null) => onUploadDomainImage(file, 'headerFlagUrl', 256, 0.88);

  return (
    <div className="scodi-table-page w-full min-w-0 max-w-6xl mx-auto">
        <div className="shrink-0 flex flex-wrap items-center justify-end gap-2">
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

        <Tabs value={activeTab} onValueChange={setActiveTab} className="scodi-table-tabs">
          <TabsList className="shrink-0 mb-3 flex flex-wrap h-auto justify-start gap-1">
            <TabsTrigger value="superadmin">SuperAdmin</TabsTrigger>
            {domainesList.map((d) => (
              <TabsTrigger key={`${d.id}-${d.nomDomaine}`} value={d.nomDomaine}>{d.nomDomaine}</TabsTrigger>
            ))}
            <TabsTrigger value="page-icons">Icônes des pages</TabsTrigger>
            <TabsTrigger value="branding">En-têtes et Logos</TabsTrigger>
            <TabsTrigger value="app-identity">Identité et Configuration</TabsTrigger>
            <TabsTrigger value="typography">Typographie et Polices</TabsTrigger>
            <TabsTrigger value="system-messages">Notifications et Dialogues</TabsTrigger>
          </TabsList>

          <TabsContent value="typography" className="scodi-table-tab-scroll mt-0 space-y-4 pr-1 pb-2 overscroll-contain">
            <ThemeTypographyTab
              typography={draftCfg.typography}
              domainNames={domainesList.map((d) => d.nomDomaine)}
              onChange={(nextTypo) =>
                setDraftCfg((prev) => ({
                  ...prev,
                  typography: nextTypo,
                }))
              }
            />
          </TabsContent>

          <TabsContent value="system-messages" className="scodi-table-tab-scroll mt-0 space-y-4 pr-1 pb-2 overscroll-contain">
            <ThemeSystemMessagesTab
              systemMessages={draftCfg.systemMessages}
              dialogStyle={draftCfg.dialogStyle}
              onChangeMessages={(nextMessages) =>
                setDraftCfg((prev) => ({
                  ...prev,
                  systemMessages: nextMessages,
                }))
              }
              onChangeDialogStyle={(nextStyle) =>
                setDraftCfg((prev) => ({
                  ...prev,
                  dialogStyle: nextStyle,
                }))
              }
            />
          </TabsContent>

          <TabsContent value="superadmin" className="scodi-table-tab-scroll mt-0 pr-1 pb-2 overscroll-contain">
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

          <TabsContent value="page-icons" className="scodi-table-tab-scroll mt-0 pr-1 pb-2 overscroll-contain">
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

          <TabsContent value="branding" className="scodi-table-tab-scroll mt-0 space-y-4 pr-1 pb-2 overscroll-contain">
            <Card className="min-w-0 overflow-hidden">
              <CardHeader className="p-4 sm:p-6 flex flex-row flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle className="text-base sm:text-lg">En-têtes et Logos institutionnels (Eaux et Forêts)</CardTitle>
                  <p className="text-xs text-muted-foreground mt-1">
                    Configuration globale par défaut (drapeau, armoiries, logo Eaux et Forêts et écritures officielles) héritée par tous les domaines. Chaque domaine peut la personnaliser dans son propre onglet, et l&apos;identité SCODI est gérée dans « Identité et Configuration ».
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    updateBranding({
                      headerFlagUrl: DEFAULT_APP_BRANDING.headerFlagUrl,
                      emblemLeftUrl: DEFAULT_APP_BRANDING.emblemLeftUrl,
                      emblemRightUrl: DEFAULT_APP_BRANDING.emblemRightUrl,
                      republicTitle: DEFAULT_APP_BRANDING.republicTitle,
                      institutionSubtitle: DEFAULT_APP_BRANDING.institutionSubtitle,
                      chasseHeaderSubtitle: DEFAULT_APP_BRANDING.chasseHeaderSubtitle,
                      alerteHeaderSubtitle: DEFAULT_APP_BRANDING.alerteHeaderSubtitle,
                      desktopBrandTitle: DEFAULT_APP_BRANDING.desktopBrandTitle,
                    })
                  }
                  className="whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                  Réinitialiser
                </Button>
              </CardHeader>
              <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0 space-y-6">
                {/* 1. Logos institutionnels (Drapeau, Blason, Eaux et Forêts) */}
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-foreground border-b pb-1.5">
                    Logos d&apos;en-tête et écran de chargement (SVG, ICO, PNG, WebP)
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                    {(
                      [
                        {
                          field: "headerFlagUrl" as const,
                          title: "Drapeau / Emblème d'en-tête",
                          desc: "Affiché à gauche de la barre d'en-tête sur Web, Desktop et APK mobiles (hérité par chaque domaine sauf surcharge).",
                          preview: currentBranding.headerFlagUrl,
                          defaultVal: DEFAULT_APP_BRANDING.headerFlagUrl,
                          maxDim: 256,
                        },
                        {
                          field: "emblemLeftUrl" as const,
                          title: "Blason / Emblème pays (gauche)",
                          desc: "Affiché sur les écrans d'actualisation / chargement et le pied d'accueil mobile (Armoiries du Sénégal).",
                          preview: currentBranding.emblemLeftUrl,
                          defaultVal: DEFAULT_APP_BRANDING.emblemLeftUrl,
                          maxDim: 256,
                        },
                        {
                          field: "emblemRightUrl" as const,
                          title: "Logo Eaux et Forêts / Service (droite)",
                          desc: "Affiché à côté du blason sur l'écran d'actualisation / chargement et le pied d'accueil mobile.",
                          preview: currentBranding.emblemRightUrl || getAppLogo(),
                          defaultVal: "",
                          maxDim: 256,
                        },
                      ]
                    ).map((slot) => (
                      <div
                        key={slot.field}
                        className="rounded-xl border border-border bg-card p-3.5 flex items-start gap-3 min-w-0"
                      >
                        <div className="h-14 w-14 rounded-lg border bg-slate-50 flex items-center justify-center overflow-hidden shrink-0 p-1.5">
                          <img
                            src={slot.preview}
                            alt={slot.title}
                            className="max-h-full max-w-full object-contain"
                          />
                        </div>
                        <div className="flex-1 min-w-0 space-y-2">
                          <div>
                            <div className="text-xs font-semibold text-foreground">{slot.title}</div>
                            <p className="text-[11px] text-muted-foreground leading-snug mt-0.5">
                              {slot.desc}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-input bg-background hover:bg-muted text-xs font-medium cursor-pointer whitespace-nowrap">
                              <Upload className="h-3.5 w-3.5" />
                              <span>Changer</span>
                              <input
                                type="file"
                                accept={ACCEPT_LOGO_FORMATS}
                                className="hidden"
                                onChange={(e) => {
                                  void onUploadBrandingImage(e.target.files?.[0], slot.field, slot.maxDim);
                                  e.target.value = "";
                                }}
                              />
                            </label>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap"
                              onClick={() => updateBranding({ [slot.field]: slot.defaultVal })}
                            >
                              <RotateCcw className="h-3 w-3 mr-1" />
                              Défaut
                            </Button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 2. Textes et écritures institutionnelles par défaut (Web, Desktop et APK) */}
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-foreground border-b pb-1.5">
                    Écritures officielles par défaut (Web, Desktop et Mobile APK)
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="brand-republic-title" className="text-xs font-medium">
                        Ligne 1 officielle (En-têtes)
                      </Label>
                      <Input
                        id="brand-republic-title"
                        value={currentBranding.republicTitle}
                        onChange={(e) => updateBranding({ republicTitle: e.target.value })}
                        placeholder={DEFAULT_APP_BRANDING.republicTitle}
                        maxLength={80}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="brand-institution-subtitle" className="text-xs font-medium">
                        Ligne 2 institutionnelle (Direction / Ministère)
                      </Label>
                      <Input
                        id="brand-institution-subtitle"
                        value={currentBranding.institutionSubtitle}
                        onChange={(e) => updateBranding({ institutionSubtitle: e.target.value })}
                        placeholder={DEFAULT_APP_BRANDING.institutionSubtitle}
                        maxLength={100}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="brand-chasse-subtitle" className="text-xs font-medium">
                        Sous-titre activité Chasse par défaut (Mobile / APK)
                      </Label>
                      <Input
                        id="brand-chasse-subtitle"
                        value={currentBranding.chasseHeaderSubtitle}
                        onChange={(e) => updateBranding({ chasseHeaderSubtitle: e.target.value })}
                        placeholder={DEFAULT_APP_BRANDING.chasseHeaderSubtitle}
                        maxLength={80}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="brand-alerte-subtitle" className="text-xs font-medium">
                        Sous-titre activité Alerte par défaut (Mobile / APK)
                      </Label>
                      <Input
                        id="brand-alerte-subtitle"
                        value={currentBranding.alerteHeaderSubtitle}
                        onChange={(e) => updateBranding({ alerteHeaderSubtitle: e.target.value })}
                        placeholder={DEFAULT_APP_BRANDING.alerteHeaderSubtitle}
                        maxLength={80}
                      />
                    </div>
                    <div className="space-y-1.5 md:col-span-2">
                      <Label htmlFor="brand-desktop-title" className="text-xs font-medium">
                        Libellé d&apos;en-tête global Web / Desktop (facultatif)
                      </Label>
                      <Input
                        id="brand-desktop-title"
                        value={currentBranding.desktopBrandTitle}
                        onChange={(e) => updateBranding({ desktopBrandTitle: e.target.value })}
                        placeholder="Automatique par domaine (ex. SN Chasse, EF Alerte, SN e-CITES)"
                        maxLength={60}
                      />
                      <p className="text-[11px] text-muted-foreground">
                        Laissez vide pour utiliser le titre propre défini dans chaque onglet de domaine.
                      </p>
                    </div>
                  </div>
                </div>

                {/* 3. Aperçu en direct */}
                <div className="space-y-2">
                  <Label className="text-xs font-semibold text-muted-foreground">
                    Aperçu en direct (En-tête institutionnel et pied d&apos;accueil mobile)
                  </Label>
                  <div className="rounded-xl border overflow-hidden max-w-md bg-white shadow-xs">
                    <div className="bg-green-900 text-white px-3.5 py-2.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <img
                          src={currentBranding.headerFlagUrl}
                          alt=""
                          className="w-7 h-[19px] object-cover rounded-[2px] shrink-0"
                        />
                        <div className="leading-tight min-w-0">
                          <div className="text-[10px] font-semibold uppercase truncate">
                            {currentBranding.republicTitle}
                          </div>
                          <div className="text-[8px] text-green-200 uppercase truncate">
                            {currentBranding.institutionSubtitle}
                          </div>
                          <div className="text-[9px] text-green-300 uppercase truncate">
                            {currentBranding.chasseHeaderSubtitle}
                          </div>
                        </div>
                      </div>
                      <span className="text-[10px] px-2 py-1 rounded-md bg-white/15 border border-white/25 whitespace-nowrap shrink-0">
                        Actualiser
                      </span>
                    </div>
                    <div className="py-2 px-4 flex items-center justify-center gap-5 bg-slate-50 border-t">
                      <img
                        src={currentBranding.emblemLeftUrl}
                        alt=""
                        className="h-8 object-contain opacity-80"
                      />
                      <img
                        src={currentBranding.emblemRightUrl || getAppLogo()}
                        alt=""
                        className="h-8 object-contain opacity-80"
                      />
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="app-identity" className="scodi-table-tab-scroll mt-0 space-y-4 pr-1 pb-2 overscroll-contain">
            <Card className="min-w-0 overflow-hidden">
              <CardHeader className="p-4 sm:p-6 flex flex-row flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle className="text-base sm:text-lg">Identité et Configuration de l&apos;application</CardTitle>
                  <p className="text-xs text-muted-foreground mt-1">
                    Gérez le nom de l&apos;application, le logo SCODI, le favicon navigateur (formats SVG, ICO et PNG pris en charge) et les informations associées. Cliquez sur « Appliquer » pour diffuser partout.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    updateBranding({
                      appName: DEFAULT_APP_BRANDING.appName,
                      appShortName: DEFAULT_APP_BRANDING.appShortName,
                      appSubtitle: DEFAULT_APP_BRANDING.appSubtitle,
                      appLogoUrl: DEFAULT_APP_BRANDING.appLogoUrl,
                      appCopyright: DEFAULT_APP_BRANDING.appCopyright,
                      appContactInfo: DEFAULT_APP_BRANDING.appContactInfo,
                      browserFaviconUrl: DEFAULT_APP_BRANDING.browserFaviconUrl,
                      browserTitle: DEFAULT_APP_BRANDING.browserTitle,
                      notificationIconUrl: DEFAULT_APP_BRANDING.notificationIconUrl,
                      notificationAppName: DEFAULT_APP_BRANDING.notificationAppName,
                    })
                  }
                  className="whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                  Réinitialiser l&apos;identité
                </Button>
              </CardHeader>
              <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0 space-y-6">
                {/* 1. Logo principal SCODI et Favicon navigateur */}
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-foreground border-b pb-1.5">
                    Logo principal et Favicon (SVG, ICO, PNG, WebP)
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    <div className="rounded-xl border border-border bg-card p-3.5 flex items-start gap-3 min-w-0">
                      <div className="h-16 w-16 rounded-lg border bg-slate-50 flex items-center justify-center overflow-hidden shrink-0 p-1.5">
                        <img
                          src={currentBranding.appLogoUrl}
                          alt={currentBranding.appName}
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                      <div className="flex-1 min-w-0 space-y-2">
                        <div>
                          <div className="text-xs font-semibold text-foreground">Logo principal de l&apos;application</div>
                          <p className="text-[11px] text-muted-foreground leading-snug mt-0.5">
                            Affiché sur les écrans d&apos;accueil, le chargement et le portail. Formats acceptés : .svg, .ico, .png, .webp, .jpg.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-input bg-background hover:bg-muted text-xs font-medium cursor-pointer whitespace-nowrap">
                            <Upload className="h-3.5 w-3.5" />
                            <span>Changer</span>
                            <input
                              type="file"
                              accept={ACCEPT_LOGO_FORMATS}
                              className="hidden"
                              onChange={(e) => {
                                void onUploadBrandingImage(e.target.files?.[0], "appLogoUrl", 512);
                                e.target.value = "";
                              }}
                            />
                          </label>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap"
                            onClick={() => updateBranding({ appLogoUrl: DEFAULT_APP_BRANDING.appLogoUrl })}
                          >
                            <RotateCcw className="h-3 w-3 mr-1" />
                            Défaut
                          </Button>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border bg-card p-3.5 flex items-start gap-3 min-w-0">
                      <div className="h-16 w-16 rounded-lg border bg-slate-50 flex items-center justify-center overflow-hidden shrink-0 p-2">
                        <img
                          src={currentBranding.browserFaviconUrl}
                          alt="Favicon"
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                      <div className="flex-1 min-w-0 space-y-2">
                        <div>
                          <div className="text-xs font-semibold text-foreground">Favicon d&apos;onglet navigateur</div>
                          <p className="text-[11px] text-muted-foreground leading-snug mt-0.5">
                            Icône de l&apos;onglet navigateur Web. Formats natifs recommandés : .svg, .ico ou .png.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-input bg-background hover:bg-muted text-xs font-medium cursor-pointer whitespace-nowrap">
                            <Upload className="h-3.5 w-3.5" />
                            <span>Changer</span>
                            <input
                              type="file"
                              accept={ACCEPT_FAVICON_FORMATS}
                              className="hidden"
                              onChange={(e) => {
                                void onUploadBrandingImage(e.target.files?.[0], "browserFaviconUrl", 192);
                                e.target.value = "";
                              }}
                            />
                          </label>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap"
                            onClick={() => updateBranding({ browserFaviconUrl: DEFAULT_APP_BRANDING.browserFaviconUrl })}
                          >
                            <RotateCcw className="h-3 w-3 mr-1" />
                            Défaut
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 2. Nom, slogan, titre navigateur et informations associées */}
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-foreground border-b pb-1.5">
                    Nom de l&apos;application et informations associées
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="identity-app-name" className="text-xs font-medium">
                        Nom de l&apos;application
                      </Label>
                      <Input
                        id="identity-app-name"
                        value={currentBranding.appName}
                        onChange={(e) => updateBranding({ appName: e.target.value })}
                        placeholder={DEFAULT_APP_BRANDING.appName}
                        maxLength={60}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="identity-app-short-name" className="text-xs font-medium">
                        Nom court / Mobile (APK)
                      </Label>
                      <Input
                        id="identity-app-short-name"
                        value={currentBranding.appShortName}
                        onChange={(e) => updateBranding({ appShortName: e.target.value })}
                        placeholder={DEFAULT_APP_BRANDING.appShortName}
                        maxLength={60}
                      />
                    </div>
                    <div className="space-y-1.5 md:col-span-2">
                      <Label htmlFor="identity-app-subtitle" className="text-xs font-medium">
                        Slogan / Sous-titre de l&apos;application
                      </Label>
                      <Input
                        id="identity-app-subtitle"
                        value={currentBranding.appSubtitle}
                        onChange={(e) => updateBranding({ appSubtitle: e.target.value })}
                        placeholder={DEFAULT_APP_BRANDING.appSubtitle}
                        maxLength={140}
                      />
                    </div>
                    <div className="space-y-1.5 md:col-span-2">
                      <Label htmlFor="identity-browser-title" className="text-xs font-medium">
                        Titre de l&apos;onglet navigateur / fenêtre Desktop
                      </Label>
                      <Input
                        id="identity-browser-title"
                        value={currentBranding.browserTitle}
                        onChange={(e) => updateBranding({ browserTitle: e.target.value })}
                        placeholder={DEFAULT_APP_BRANDING.browserTitle}
                        maxLength={140}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="identity-copyright" className="text-xs font-medium">
                        Mention de pied de page / Copyright
                      </Label>
                      <Input
                        id="identity-copyright"
                        value={currentBranding.appCopyright}
                        onChange={(e) => updateBranding({ appCopyright: e.target.value })}
                        placeholder={DEFAULT_APP_BRANDING.appCopyright}
                        maxLength={180}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="identity-contact" className="text-xs font-medium">
                        Contact / Support associé (facultatif)
                      </Label>
                      <Input
                        id="identity-contact"
                        value={currentBranding.appContactInfo}
                        onChange={(e) => updateBranding({ appContactInfo: e.target.value })}
                        placeholder="Ex. support@syscodi.org"
                        maxLength={140}
                      />
                    </div>
                  </div>
                </div>

                {/* 3. Notifications système (Windows, Navigateur et PWA) */}
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-foreground border-b pb-1.5">
                    Notifications système (Windows, Navigateur et PWA)
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Personnalisez le logo et l&apos;intitulé affichés dans les bandeaux de notifications Windows, navigateur Web et PWA (manifest.json et Service Worker).
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    <div className="rounded-xl border border-border bg-card p-3.5 flex items-start gap-3 min-w-0">
                      <div className="h-16 w-16 rounded-lg border bg-slate-50 flex items-center justify-center overflow-hidden shrink-0 p-1.5">
                        <img
                          src={currentBranding.notificationIconUrl}
                          alt="Icône notifications système"
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                      <div className="flex-1 min-w-0 space-y-2">
                        <div>
                          <div className="text-xs font-semibold text-foreground">Icône des notifications système</div>
                          <p className="text-[11px] text-muted-foreground leading-snug mt-0.5">
                            Affichée dans les alertes Windows, notifications de synchronisation et push navigateur. Formats : .png, .webp, .svg, .ico.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-input bg-background hover:bg-muted text-xs font-medium cursor-pointer whitespace-nowrap">
                            <Upload className="h-3.5 w-3.5" />
                            <span>Changer</span>
                            <input
                              type="file"
                              accept={ACCEPT_LOGO_FORMATS}
                              className="hidden"
                              onChange={(e) => {
                                void onUploadBrandingImage(e.target.files?.[0], "notificationIconUrl", 256);
                                e.target.value = "";
                              }}
                            />
                          </label>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap"
                            onClick={() => updateBranding({ notificationIconUrl: DEFAULT_APP_BRANDING.notificationIconUrl })}
                          >
                            <RotateCcw className="h-3 w-3 mr-1" />
                            Défaut
                          </Button>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border bg-card p-3.5 flex flex-col justify-between gap-2.5 min-w-0">
                      <div className="space-y-1.5">
                        <Label htmlFor="identity-notif-app-name" className="text-xs font-semibold">
                          Intitulé dans les bandeaux de notifications (PWA / Windows)
                        </Label>
                        <Input
                          id="identity-notif-app-name"
                          value={currentBranding.notificationAppName}
                          onChange={(e) => updateBranding({ notificationAppName: e.target.value })}
                          placeholder={DEFAULT_APP_BRANDING.notificationAppName}
                          maxLength={120}
                        />
                        <p className="text-[11px] text-muted-foreground">
                          Sert automatiquement le champ <code className="px-1 py-0.5 rounded bg-muted">name</code> de <code className="px-1 py-0.5 rounded bg-muted">/manifest.json</code>.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 4. Aperçu en direct */}
                <div className="space-y-2">
                  <Label className="text-xs font-semibold text-muted-foreground">
                    Aperçu en direct (Onglet navigateur, identité applicative et notification système)
                  </Label>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                    <div className="rounded-xl border bg-slate-100 p-3 flex flex-col justify-center gap-2 min-w-0">
                      <div className="text-[11px] font-medium text-muted-foreground">Onglet navigateur</div>
                      <div className="inline-flex items-center gap-2 rounded-t-lg rounded-b-md border bg-white px-3 py-1.5 shadow-2xs max-w-full min-w-0">
                        <img
                          src={currentBranding.browserFaviconUrl}
                          alt=""
                          className="h-4 w-4 object-contain shrink-0"
                        />
                        <span className="text-xs font-medium text-slate-800 truncate">
                          {currentBranding.browserTitle}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-xl border bg-white p-3.5 flex items-center gap-3 shadow-2xs min-w-0">
                      <div className="h-12 w-12 rounded-xl border bg-slate-50 flex items-center justify-center p-1.5 shrink-0">
                        <img
                          src={currentBranding.appLogoUrl}
                          alt=""
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-slate-900 truncate">{currentBranding.appName}</div>
                        <div className="text-[11px] text-slate-600 truncate">{currentBranding.appSubtitle}</div>
                        <div className="text-[10px] text-slate-400 truncate mt-0.5">
                          {currentBranding.appContactInfo || currentBranding.appCopyright}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border bg-slate-50 p-3 flex flex-col gap-2 shadow-2xs min-w-0">
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-600 min-w-0">
                        <img
                          src={currentBranding.notificationIconUrl}
                          alt=""
                          className="h-3.5 w-3.5 object-contain shrink-0"
                        />
                        <span className="truncate font-medium">{currentBranding.notificationAppName}</span>
                      </div>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={currentBranding.notificationIconUrl}
                          alt=""
                          className="h-9 w-9 object-contain shrink-0 rounded"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-900 truncate">Synchronisation terminée</div>
                          <div className="text-[11px] text-slate-600 truncate">Synchronisation : 2 réussie(s), 0 échouée(s)</div>
                          <div className="text-[10px] text-slate-400 truncate">syscodi.org</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {isDomainTab && (
            <TabsContent value={activeTab} className="scodi-table-tab-scroll mt-0 pr-1 pb-2 overscroll-contain">
              <Card className="min-w-0 overflow-hidden">
                <CardHeader className="p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <CardTitle>Configuration : {activeTab}</CardTitle>
                    <p className="text-xs text-muted-foreground mt-1">
                      Personnalisez le logo, les textes d&apos;en-tête et les couleurs propres au domaine {activeTab}. Les champs laissés vides héritent automatiquement de « En-têtes et Logos ».
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => resetDomainDraft(activeTab)} className="text-red-600 hover:text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0">
                    Réinitialiser ce domaine
                  </Button>
                </CardHeader>
                <CardContent className="space-y-8">
                  {/* --- SECTION: LOGO, EN-TETE ET TEXTES SPECIFIQUES AU DOMAINE --- */}
                  <div className="space-y-4">
                    <h3 className="text-lg font-semibold border-b pb-2 text-primary">
                      Logo, En-tête et Textes spécifiques au domaine
                    </h3>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      {/* Logo spécifique du domaine */}
                      <div className="rounded-xl border border-border bg-card p-3.5 flex items-start gap-3 min-w-0">
                        <div className="h-14 w-14 rounded-lg border bg-slate-50 flex items-center justify-center overflow-hidden shrink-0 p-1.5">
                          {(domainTheme.logoUrl || domainDefaultMeta?.logoUrl) ? (
                            <img
                              src={domainTheme.logoUrl || domainDefaultMeta?.logoUrl}
                              alt={`Logo ${activeTab}`}
                              className="max-h-full max-w-full object-contain"
                            />
                          ) : (
                            <span className="text-[10px] text-muted-foreground font-medium">Auto</span>
                          )}
                        </div>
                        <div className="flex-1 min-w-0 space-y-2">
                          <div>
                            <div className="text-xs font-semibold text-foreground">Logo spécifique du domaine</div>
                            <p className="text-[11px] text-muted-foreground leading-snug mt-0.5">
                              Formats .svg, .ico, .png, .webp, .jpg (affiché sur le portail, la connexion et l&apos;en-tête du domaine).
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-input bg-background hover:bg-muted text-xs font-medium cursor-pointer whitespace-nowrap">
                              <Upload className="h-3.5 w-3.5" />
                              <span>Changer</span>
                              <input
                                type="file"
                                accept={ACCEPT_LOGO_FORMATS}
                                className="hidden"
                                onChange={(e) => {
                                  void onUploadDomainLogo(e.target.files?.[0] || null);
                                  e.target.value = "";
                                }}
                              />
                            </label>
                            {domainTheme.logoUrl ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap"
                                onClick={() => updateDomain({ logoUrl: "" })}
                              >
                                <RotateCcw className="h-3 w-3 mr-1" />
                                Défaut
                              </Button>
                            ) : null}
                          </div>
                          <Input
                            value={domainTheme.logoUrl || ""}
                            onChange={(e) => updateDomain({ logoUrl: e.target.value })}
                            placeholder={domainDefaultMeta?.logoUrl || "URL ou téléversement ci-dessus"}
                            className="h-8 text-xs"
                          />
                        </div>
                      </div>

                      {/* Drapeau / Emblème d'en-tête spécifique au domaine */}
                      <div className="rounded-xl border border-border bg-card p-3.5 flex items-start gap-3 min-w-0">
                        <div className="h-14 w-14 rounded-lg border bg-slate-50 flex items-center justify-center overflow-hidden shrink-0 p-1.5">
                          <img
                            src={domainTheme.headerFlagUrl || currentBranding.headerFlagUrl}
                            alt={`Emblème ${activeTab}`}
                            className="max-h-full max-w-full object-contain"
                          />
                        </div>
                        <div className="flex-1 min-w-0 space-y-2">
                          <div>
                            <div className="text-xs font-semibold text-foreground">
                              Drapeau / Emblème d&apos;en-tête (optionnel)
                            </div>
                            <p className="text-[11px] text-muted-foreground leading-snug mt-0.5">
                              Surcharge l&apos;emblème d&apos;en-tête uniquement pour {activeTab}. Laissez par défaut pour hériter du drapeau global.
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-input bg-background hover:bg-muted text-xs font-medium cursor-pointer whitespace-nowrap">
                              <Upload className="h-3.5 w-3.5" />
                              <span>Changer</span>
                              <input
                                type="file"
                                accept={ACCEPT_LOGO_FORMATS}
                                className="hidden"
                                onChange={(e) => {
                                  void onUploadDomainFlag(e.target.files?.[0] || null);
                                  e.target.value = "";
                                }}
                              />
                            </label>
                            {domainTheme.headerFlagUrl ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap"
                                onClick={() => updateDomain({ headerFlagUrl: "" })}
                              >
                                <RotateCcw className="h-3 w-3 mr-1" />
                                Hériter du global
                              </Button>
                            ) : (
                              <span className="text-[11px] text-muted-foreground italic">Hérité du global</span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium">Nom court d&apos;en-tête (Web / Desktop)</Label>
                        <Input
                          value={domainTheme.headerBrandTitle || ""}
                          onChange={(e) => updateDomain({ headerBrandTitle: e.target.value })}
                          placeholder={domainDefaultMeta?.brandTitle || activeTab}
                          maxLength={60}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium">Sous-titre d&apos;activité (Mobile / APK / En-tête)</Label>
                        <Input
                          value={domainTheme.headerSubtitle || ""}
                          onChange={(e) => updateDomain({ headerSubtitle: e.target.value })}
                          placeholder={domainDefaultMeta?.headerSubtitle || `Espace ${activeTab}`}
                          maxLength={100}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium">Ligne 1 officielle spécifique (optionnel)</Label>
                        <Input
                          value={domainTheme.headerRepublicTitle || ""}
                          onChange={(e) => updateDomain({ headerRepublicTitle: e.target.value })}
                          placeholder={`Hérité : ${currentBranding.republicTitle}`}
                          maxLength={80}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium">Ligne 2 institutionnelle spécifique (optionnel)</Label>
                        <Input
                          value={domainTheme.headerInstitutionSubtitle || ""}
                          onChange={(e) => updateDomain({ headerInstitutionSubtitle: e.target.value })}
                          placeholder={`Hérité : ${currentBranding.institutionSubtitle}`}
                          maxLength={100}
                        />
                      </div>
                      <div className="space-y-1.5 md:col-span-2">
                        <Label className="text-xs font-medium">Texte descriptif du domaine sur le portail (optionnel)</Label>
                        <Input
                          value={domainTheme.headerDescription || ""}
                          onChange={(e) => updateDomain({ headerDescription: e.target.value })}
                          placeholder="Laissez vide pour conserver la description standard du domaine."
                          maxLength={180}
                        />
                      </div>
                    </div>

                    {resolvedActiveDomainBranding && (
                      <div className="space-y-1.5">
                        <Label className="text-xs font-semibold text-muted-foreground">
                          Aperçu en direct de l&apos;en-tête pour {activeTab}
                        </Label>
                        <div className="rounded-xl border overflow-hidden max-w-lg bg-white shadow-xs">
                          <div
                            className="text-white px-3.5 py-2.5 flex items-center justify-between gap-2"
                            style={{
                              background: domainTheme.headerBg
                                ? domainTheme.headerBg
                                : domainTheme.from && domainTheme.to
                                  ? `linear-gradient(135deg, ${domainTheme.from}, ${domainTheme.to})`
                                  : "#065f46",
                            }}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <img
                                src={resolvedActiveDomainBranding.headerFlagUrl}
                                alt=""
                                className="w-7 h-[19px] object-cover rounded-[2px] shrink-0"
                              />
                              {resolvedActiveDomainBranding.logoUrl ? (
                                <img
                                  src={resolvedActiveDomainBranding.logoUrl}
                                  alt=""
                                  className="h-6 w-6 rounded bg-white/90 p-0.5 object-contain shrink-0"
                                />
                              ) : null}
                              <div className="leading-tight min-w-0">
                                <div className="text-[10px] font-semibold uppercase truncate">
                                  {resolvedActiveDomainBranding.republicTitle}
                                </div>
                                <div className="text-[9px] text-white/85 truncate">
                                  {resolvedActiveDomainBranding.brandTitle} - {resolvedActiveDomainBranding.headerSubtitle}
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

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
              <div className="space-y-2 md:col-span-2">
                <Label>Icône de secours (si aucun logo personnalisé)</Label>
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

              <div className="space-y-2 md:col-span-2 mt-4">
                <div className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-2">Image de fond</div>
                <Label>Image de fond personnalisée (Remplace les couleurs de la carte)</Label>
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
                      Enlever l&apos;image de fond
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
                          Enlever l&apos;image de fond
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground italic">Image par défaut du domaine</span>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>

            <div className="text-sm text-muted-foreground mt-6">
              Les changements s&apos;appliquent automatiquement sur le portail et dans l&apos;espace du domaine {activeTab}.
            </div>
              </CardContent>
            </Card>
            </TabsContent>
          )}
        </Tabs>
    </div>
  );
}
