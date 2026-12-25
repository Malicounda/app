import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  AppWindow,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  Database,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Lock,
  Paperclip,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  Settings2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  TabletSmartphone,
  Trash2,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useVirtualTableWindow } from "@/hooks/useVirtualTableWindow";
import { apiRequest } from "@/lib/queryClient";
import PartnerApiBillingSection from "./PartnerApiBillingSection";
import PartnerAllowedContactsManager, { MsnBuddyIcon } from "./PartnerAllowedContactsManager";
import {
  extractAllowedIdentifiersFromContacts,
  findPartnerCountryByCode,
  inferPartnerCountryFromPhone,
  normalizePartnerContactsList,
  type PartnerContactRecord,
} from "@shared/partnerContacts";

type SubSection =
  | "overview"
  | "catalog"
  | "apps"
  | "permissions"
  | "keys"
  | "billing"
  | "logs"
  | "docs"
  | "security";

interface DomainDef {
  code: string;
  label: string;
  description: string;
  isActive?: boolean;
  codeSlug?: string;
  source?: "db" | "system";
}

interface FieldDef {
  key: string;
  column: string;
  label: string;
  type: string;
  sensitive?: boolean;
  defaultAllowed?: boolean;
}

interface ModuleDef {
  key: string;
  domain: string;
  label: string;
  tableName: string;
  description: string;
  operations: string[];
  fields: FieldDef[];
  isDynamicTable?: boolean;
  source?: "builtin" | "custom";
}

interface DbSchemaColumnInfo {
  column: string;
  key: string;
  label: string;
  dataType: string;
  fieldType: string;
  likelySensitive: boolean;
}

interface DbSchemaTableInfo {
  tableName: string;
  label: string;
  suggestedDomain: string;
  builtinModuleKey?: string;
  columns: DbSchemaColumnInfo[];
}

interface DynamicCatalogFieldDraft {
  column: string;
  key: string;
  label: string;
  fieldType: string;
  sensitive: boolean;
  enabled: boolean;
}

interface DynamicCatalogTableDraft {
  tableName: string;
  moduleKey?: string;
  label: string;
  suggestedDomain: string;
  enabled: boolean;
  fields: DynamicCatalogFieldDraft[];
}

interface PartnerApp {
  id: number;
  name: string;
  slug: string;
  clientType: "web" | "android" | "ios" | "partner";
  organization: string;
  description: string;
  status: "active" | "suspended";
  requireUserContext: boolean;
  rateLimitPerMin: number;
  allowedDomains: string[];
  permissions: Record<string, { read: boolean; fields: string[] }>;
  superadminRestrictions: { blockedFields: string[]; readOnly: boolean };
  activeKeysCount: number;
  totalRequests: number;
  createdAt: string;
}

interface PartnerKeyItem {
  id: number;
  appId: number;
  appName: string;
  appClientType: string;
  appStatus: string;
  label: string;
  keyPrefix: string;
  status: "active" | "revoked";
  billingMode?: "exempt" | "paid";
  subscriptionStatus?: "active" | "pending_payment" | "expired" | "suspended";
  currentPlanCode?: string | null;
  lastPaidAt?: string | null;
  pendingPaymentsCount?: number;
  hasPendingPayment?: boolean;
  allowedPhones?: string[];
  allowedContacts?: PartnerContactRecord[];
  requireDeviceApproval?: boolean;
  activeSessionsCount?: number;
  pendingDevicesCount?: number;
  isExpired: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
  revokedReason: string | null;
  canReveal?: boolean;
  pinEnabled?: boolean;
  hasSavedPin?: boolean;
  createdAt: string;
}

interface PartnerAccessLog {
  id: number;
  appId: number | null;
  appName: string | null;
  keyPrefix: string | null;
  partnerPhone?: string | null;
  userId: number | null;
  userRole: string | null;
  domain: string | null;
  moduleKey: string | null;
  method: string;
  path: string;
  statusCode: number;
  allowed: boolean;
  denialReason: string | null;
  exposedFields: string[];
  blockedFields: string[];
  ipAddress: string | null;
  durationMs: number;
  createdAt: string;
}

interface SecurityPolicy {
  maintenanceMode: boolean;
  enforceUserIntersection: boolean;
  globalMaxRateLimitPerMin: number;
  defaultKeyTtlDays: number;
  globalBlockedFields: string[];
  auditRetentionDays: number;
}

const SUB_SECTIONS: { id: SubSection; label: string; icon: any }[] = [
  { id: "overview", label: "Vue d'ensemble", icon: Activity },
  { id: "catalog", label: "Catalogue des données", icon: Database },
  { id: "apps", label: "Applications clientes", icon: AppWindow },
  { id: "permissions", label: "Autorisations et permissions", icon: Layers },
  { id: "keys", label: "Clés et authentification", icon: KeyRound },
  { id: "billing", label: "Abonnements et Paiements", icon: CreditCard },
  { id: "logs", label: "Journal des accès", icon: ScrollText },
  { id: "docs", label: "Documentation API", icon: BookOpen },
  { id: "security", label: "Configuration et sécurité", icon: Settings2 },
];

const CLIENT_TYPE_LABELS: Record<string, string> = {
  web: "Web",
  android: "Android",
  ios: "iOS",
  partner: "Partenaire externe",
};

function formatDateTime(v?: string | null): string {
  if (!v) return "-";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function encryptPartnerKeyForJsonDownload(params: {
  rawKey: string;
  appName: string;
  label: string;
  keyPrefix: string;
  pin: string;
}) {
  if (typeof window === "undefined" || !window.crypto?.subtle) {
    throw new Error("Web Crypto API indisponible dans ce navigateur (HTTPS requis).");
  }
  const encoder = new TextEncoder();
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const iterations = 150000;

  const keyMaterial = await window.crypto.subtle.importKey(
    "raw",
    encoder.encode(params.pin),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );

  const aesKey = await window.crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );

  const secretPayload = JSON.stringify({
    apiKey: params.rawKey,
    generatedAt: new Date().toISOString(),
  });

  const cipherBuffer = await window.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    aesKey,
    encoder.encode(secretPayload)
  );

  return {
    format: "scodi-partner-key-encrypted-v1",
    cipher: "AES-256-GCM",
    kdf: "PBKDF2-SHA256",
    iterations,
    appName: params.appName,
    label: params.label,
    keyPrefix: params.keyPrefix,
    endpoint: "https://syscodi.org/api/partner/v1",
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

function PinExportSection(props: {
  inputId: string;
  title: string;
  description?: string;
  downloadButtonLabel: string;
  pin: string;
  onPinChange: (nextPin: string) => void;
  showPin: boolean;
  onToggleShowPin: () => void;
  pinError: string;
  pinEnabled: boolean;
  onTogglePinEnabled: (nextEnabled: boolean) => void;
  onSavePinOnly?: () => void;
  savingPin?: boolean;
  pinSavedNotice?: boolean;
  downloading: boolean;
  onDownload: () => void;
}) {
  return (
    <div className="min-w-0 w-full rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 sm:p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap min-w-0">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900 min-w-0">
          <Lock className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
          <span className="break-words">{props.title}</span>
        </div>
        <Badge
          variant={props.pinEnabled ? "default" : "secondary"}
          className={props.pinEnabled ? "bg-emerald-600 text-[10px] shrink-0" : "text-[10px] shrink-0"}
        >
          PIN enregistré : {props.pinEnabled ? "Activé" : "Désactivé"}
        </Badge>
      </div>

      {props.description && (
        <p className="text-[11px] text-muted-foreground leading-relaxed break-words">{props.description}</p>
      )}

      <div className="space-y-1 min-w-0">
        <Label htmlFor={props.inputId} className="text-xs block">
          Code PIN numérique (4 chiffres ou plus)
        </Label>
        <div className="relative">
          <Input
            id={props.inputId}
            type={props.showPin ? "text" : "password"}
            inputMode="numeric"
            pattern="[0-9]*"
            placeholder="Ex: 2468 ou 123456"
            className="w-full pr-10 bg-white"
            value={props.pin}
            onChange={(e) => props.onPinChange(e.target.value.replace(/\D/g, ""))}
          />
          <button
            type="button"
            onClick={props.onToggleShowPin}
            className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-800"
            title={props.showPin ? "Masquer le code PIN" : "Voir le code PIN"}
            aria-label={props.showPin ? "Masquer le code PIN" : "Voir le code PIN"}
          >
            {props.showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
        {props.pinError && (
          <p className="text-[11px] text-red-600 font-medium break-words">{props.pinError}</p>
        )}
      </div>

      <div className="flex items-center justify-between gap-2.5 rounded-lg border border-emerald-200/70 bg-white/80 px-3 py-2 min-w-0">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-medium text-slate-800">Enregistrer le code PIN</div>
          <div className="text-[11px] text-muted-foreground break-words">
            {props.pinEnabled
              ? "Activé : conservé dans le coffre pour consultation ultérieure."
              : "Désactivé : non mémorisé côté serveur."}
          </div>
        </div>
        <Switch
          className="shrink-0"
          checked={props.pinEnabled}
          disabled={props.savingPin}
          onCheckedChange={props.onTogglePinEnabled}
        />
      </div>

      <div className="flex flex-col gap-2 min-w-0">
        {props.pinEnabled && props.onSavePinOnly && (
          <Button
            type="button"
            variant="outline"
            className="w-full bg-white whitespace-normal text-center leading-snug h-auto py-2"
            disabled={props.savingPin || props.pin.length < 4}
            onClick={props.onSavePinOnly}
          >
            {props.savingPin ? (
              "Enregistrement..."
            ) : props.pinSavedNotice ? (
              <>
                <Check className="h-4 w-4 mr-1.5 text-emerald-600 shrink-0" />
                PIN enregistré
              </>
            ) : (
              "Enregistrer le PIN"
            )}
          </Button>
        )}
        <Button
          type="button"
          className="w-full bg-emerald-600 hover:bg-emerald-700 text-white whitespace-normal text-center leading-snug h-auto py-2"
          disabled={props.downloading || props.pin.length < 4}
          onClick={props.onDownload}
        >
          <Download className="h-4 w-4 mr-2 shrink-0" />
          <span>{props.downloading ? "Chiffrement..." : props.downloadButtonLabel}</span>
        </Button>
      </div>
    </div>
  );
}

export default function PartnerApiControlTab() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [section, setSection] = useState<SubSection>("overview");

  // Filtres et sélections
  const [selectedAppIdForPerms, setSelectedAppIdForPerms] = useState<number | null>(null);
  const [selectedAppIdForLogs, setSelectedAppIdForLogs] = useState<string>("all");
  const [logStatusFilter, setLogStatusFilter] = useState<string>("all");
  const [catalogDomainFilter, setCatalogDomainFilter] = useState<string>("ALL");

  // Modales création application / génération clé
  const [createAppOpen, setCreateAppOpen] = useState(false);
  const [newAppName, setNewAppName] = useState("");
  const [newAppOrg, setNewAppOrg] = useState("");
  const [newAppType, setNewAppType] = useState<"web" | "android" | "ios" | "partner">("partner");
  const [newAppDesc, setNewAppDesc] = useState("");
  const [newAppRate, setNewAppRate] = useState("120");
  const [newAppRequireUser, setNewAppRequireUser] = useState(false);

  const [createKeyOpen, setCreateKeyOpen] = useState(false);
  const [newKeyAppId, setNewKeyAppId] = useState<string>("");
  const [newKeyLabel, setNewKeyLabel] = useState("");
  const [newKeyTtlDays, setNewKeyTtlDays] = useState("90");
  const [newKeyBillingMode, setNewKeyBillingMode] = useState<"exempt" | "paid">("exempt");
  const [newKeySubStatus, setNewKeySubStatus] = useState<"active" | "pending_payment">("pending_payment");
  const [newKeyAllowedContacts, setNewKeyAllowedContacts] = useState<PartnerContactRecord[]>([]);
  const [newKeyRequireDeviceApproval, setNewKeyRequireDeviceApproval] = useState(false);
  const [manageBillingMode, setManageBillingMode] = useState<"exempt" | "paid">("exempt");
  const [manageSubStatus, setManageSubStatus] = useState<"active" | "pending_payment" | "expired" | "suspended">("active");
  const [manageAllowedContacts, setManageAllowedContacts] = useState<PartnerContactRecord[]>([]);
  const [manageRequireDeviceApproval, setManageRequireDeviceApproval] = useState(false);
  const [revealedKey, setRevealedKey] = useState<{ keyId: number; label: string; appName: string; keyPrefix: string; plaintextKey: string } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [downloadPin, setDownloadPin] = useState("");
  const [showDownloadPin, setShowDownloadPin] = useState(false);
  const [downloadPinEnabled, setDownloadPinEnabled] = useState(true);
  const [downloadPinSaved, setDownloadPinSaved] = useState(false);
  const [downloadPinError, setDownloadPinError] = useState("");
  const [isDownloadingEncryptedJson, setIsDownloadingEncryptedJson] = useState(false);

  // Gestion expiration, copie/re-téléchargement et suppression/révocation clés et applications
  const [keyToEditExpiry, setKeyToEditExpiry] = useState<PartnerKeyItem | null>(null);
  const [appToDelete, setAppToDelete] = useState<PartnerApp | null>(null);
  const [keyToRevoke, setKeyToRevoke] = useState<PartnerKeyItem | null>(null);
  const [expiryMode, setExpiryMode] = useState<"30" | "90" | "180" | "365" | "custom" | "never">("90");
  const [customExpiryDateTime, setCustomExpiryDateTime] = useState("");
  const [manageSecretState, setManageSecretState] = useState<{
    loading: boolean;
    available: boolean;
    plaintextKey?: string;
    reason?: string;
    copied?: boolean;
    pin: string;
    showPin: boolean;
    pinEnabled: boolean;
    pinSavedNotice: boolean;
    pinError: string;
    downloading: boolean;
  }>({ loading: false, available: false, pin: "", showPin: false, pinEnabled: false, pinSavedNotice: false, pinError: "", downloading: false });
  const [keyToDelete, setKeyToDelete] = useState<PartnerKeyItem | null>(null);

  // État local d'édition des permissions 3 niveaux pour l'app sélectionnée
  const [draftDomains, setDraftDomains] = useState<string[] | null>(null);
  const [draftPermissions, setDraftPermissions] = useState<Record<string, { read: boolean; fields: string[] }> | null>(null);
  const [draftBlockedFields, setDraftBlockedFields] = useState<string[] | null>(null);
  const [draftRequireUser, setDraftRequireUser] = useState<boolean | null>(null);

  // État local politique globale
  const [policyDraft, setPolicyDraft] = useState<SecurityPolicy | null>(null);

  // Requêtes backend
  const overviewQuery = useQuery<{
    stats: {
      totalApps: number;
      activeApps: number;
      totalKeys: number;
      activeKeys: number;
      revokedKeys: number;
      expiredKeys: number;
      paidKeys?: number;
      exemptKeys?: number;
      pendingPaymentsCount?: number;
      approvedPaymentsCount?: number;
      totalRevenueXof?: number;
      calls24h: number;
      allowed24h: number;
      denied24h: number;
      totalCalls: number;
      catalogDomainsCount: number;
      catalogModulesCount: number;
    };
    topModules: { moduleKey: string; hits: number }[];
    policy: SecurityPolicy;
  }>({
    queryKey: ["/api/superadmin/api-center/partners/overview"],
    queryFn: () => apiRequest({ url: "/api/superadmin/api-center/partners/overview", method: "GET" }),
  });

  const catalogQuery = useQuery<{ domains: DomainDef[]; modules: ModuleDef[] }>({
    queryKey: ["/api/superadmin/api-center/partners/catalog"],
    queryFn: () => apiRequest({ url: "/api/superadmin/api-center/partners/catalog", method: "GET" }),
  });

  // Accordéon du catalogue par domaine & grande modale de configuration Tables / Champs
  const [expandedCatalogDomains, setExpandedCatalogDomains] = useState<Record<string, boolean>>({});
  const [catalogModalDomain, setCatalogModalDomain] = useState<DomainDef | null>(null);
  const [catalogTableSearch, setCatalogTableSearch] = useState("");
  const [catalogShowAllDbTables, setCatalogShowAllDbTables] = useState(false);
  const [catalogModalDraft, setCatalogModalDraft] = useState<Record<string, DynamicCatalogTableDraft>>({});
  const [expandedModalTables, setExpandedModalTables] = useState<Record<string, boolean>>({});

  const dbSchemaQuery = useQuery<{
    domains: DomainDef[];
    modules: ModuleDef[];
    tables: DbSchemaTableInfo[];
  }>({
    queryKey: ["/api/superadmin/api-center/partners/catalog/db-schema"],
    queryFn: () => apiRequest({ url: "/api/superadmin/api-center/partners/catalog/db-schema", method: "GET" }),
    enabled: Boolean(catalogModalDomain),
  });

  const saveDomainCatalogMutation = useMutation({
    mutationFn: (payload: {
      domainCode: string;
      tables: {
        tableName: string;
        domain: string;
        moduleKey?: string;
        label?: string;
        enabled: boolean;
        fields: { column: string; key?: string; label?: string; sensitive: boolean; enabled: boolean }[];
      }[];
    }) =>
      apiRequest({
        url: `/api/superadmin/api-center/partners/catalog/domains/${encodeURIComponent(payload.domainCode)}`,
        method: "PUT",
        data: { tables: payload.tables },
      }),
    onSuccess: async () => {
      toast({
        title: "Catalogue mis à jour",
        description: `Les tables et champs gouvernés du domaine ${catalogModalDomain?.code || ""} ont été enregistrés.`,
      });
      setCatalogModalDomain(null);
      setCatalogModalDraft({});
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/catalog"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/catalog/db-schema"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/overview"] }),
      ]);
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible d'enregistrer le catalogue de ce domaine",
        variant: "destructive",
      });
    },
  });

  const openDomainCatalogConfigurator = (dom: DomainDef) => {
    setCatalogModalDomain(dom);
    setCatalogTableSearch("");
    setCatalogShowAllDbTables(false);
    setCatalogModalDraft({});
    setExpandedModalTables({});
  };

  // Calcul réactif de l'état courant des tables pour le domaine ouvert dans la modale
  const effectiveModalTables = useMemo<DynamicCatalogTableDraft[]>(() => {
    if (!catalogModalDomain) return [];
    const schemaTables = dbSchemaQuery.data?.tables ?? [];
    const currentModules = dbSchemaQuery.data?.modules ?? catalogQuery.data?.modules ?? [];
    const domainCode = catalogModalDomain.code;

    const activeModByTable = new Map<string, ModuleDef>();
    for (const m of currentModules) {
      const primaryTbl = m.tableName.split("/")[0].trim().toLowerCase();
      if (primaryTbl) activeModByTable.set(primaryTbl, m);
    }

    return schemaTables.map((st) => {
      const tblLower = st.tableName.toLowerCase();
      const draftOverride = catalogModalDraft[tblLower];
      if (draftOverride) return draftOverride;

      const existingMod = activeModByTable.get(tblLower);
      const belongsToDomain = Boolean(existingMod && existingMod.domain === domainCode);
      const activeFieldByCol = new Map<string, FieldDef>();
      if (existingMod) {
        for (const f of existingMod.fields) {
          activeFieldByCol.set(f.column.toLowerCase(), f);
        }
      }

      return {
        tableName: st.tableName,
        moduleKey: existingMod?.key || st.builtinModuleKey,
        label: existingMod?.label || st.label,
        suggestedDomain: st.suggestedDomain,
        enabled: belongsToDomain,
        fields: st.columns.map((col) => {
          const existingField = activeFieldByCol.get(col.column.toLowerCase());
          return {
            column: col.column,
            key: existingField?.key || col.key,
            label: existingField?.label || col.label,
            fieldType: col.fieldType,
            sensitive: existingField ? Boolean(existingField.sensitive) : col.likelySensitive,
            enabled: belongsToDomain ? Boolean(existingField) : !col.likelySensitive,
          };
        }),
      };
    });
  }, [catalogModalDomain, dbSchemaQuery.data, catalogQuery.data?.modules, catalogModalDraft]);

  const filteredModalTables = useMemo(() => {
    if (!catalogModalDomain) return [];
    const domainCode = catalogModalDomain.code;
    const q = catalogTableSearch.trim().toLowerCase();
    const base = effectiveModalTables.filter((t) => {
      if (catalogShowAllDbTables) return true;
      return t.enabled || t.suggestedDomain === domainCode;
    });
    const list = base.length > 0 || catalogShowAllDbTables ? base : effectiveModalTables;
    return list
      .filter((t) => {
        if (!q) return true;
        return (
          t.tableName.toLowerCase().includes(q) ||
          t.label.toLowerCase().includes(q) ||
          t.fields.some((f) => f.column.toLowerCase().includes(q) || f.label.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
        const aMatch = a.suggestedDomain === domainCode ? 1 : 0;
        const bMatch = b.suggestedDomain === domainCode ? 1 : 0;
        if (aMatch !== bMatch) return bMatch - aMatch;
        return a.tableName.localeCompare(b.tableName);
      });
  }, [catalogModalDomain, effectiveModalTables, catalogShowAllDbTables, catalogTableSearch]);

  const updateModalTableDraft = (tableName: string, updater: (cur: DynamicCatalogTableDraft) => DynamicCatalogTableDraft) => {
    const tblLower = tableName.toLowerCase();
    const current = effectiveModalTables.find((t) => t.tableName.toLowerCase() === tblLower);
    if (!current) return;
    setCatalogModalDraft((prev) => ({
      ...prev,
      [tblLower]: updater(prev[tblLower] || current),
    }));
  };

  const handleSaveCatalogModal = () => {
    if (!catalogModalDomain) return;
    const domainCode = catalogModalDomain.code;
    const currentModules = dbSchemaQuery.data?.modules ?? catalogQuery.data?.modules ?? [];
    const previouslyInDomain = new Set(
      currentModules
        .filter((m) => m.domain === domainCode)
        .map((m) => m.tableName.split("/")[0].trim().toLowerCase())
    );

    const payloadTables = effectiveModalTables
      .filter((t) => t.enabled || previouslyInDomain.has(t.tableName.toLowerCase()))
      .map((t) => ({
        tableName: t.tableName,
        domain: domainCode,
        moduleKey: t.moduleKey,
        label: t.label,
        enabled: t.enabled,
        fields: t.fields.map((f) => ({
          column: f.column,
          key: f.key,
          label: f.label,
          sensitive: f.sensitive,
          enabled: f.enabled,
        })),
      }));

    saveDomainCatalogMutation.mutate({ domainCode, tables: payloadTables });
  };

  const appsQuery = useQuery<{ apps: PartnerApp[] }>({
    queryKey: ["/api/superadmin/api-center/partners/apps"],
    queryFn: () => apiRequest({ url: "/api/superadmin/api-center/partners/apps", method: "GET" }),
  });

  const keysQuery = useQuery<{ keys: PartnerKeyItem[] }>({
    queryKey: ["/api/superadmin/api-center/partners/keys"],
    queryFn: () => apiRequest({ url: "/api/superadmin/api-center/partners/keys", method: "GET" }),
  });

  const logsQuery = useQuery<{ logs: PartnerAccessLog[] }>({
    queryKey: ["/api/superadmin/api-center/partners/logs", selectedAppIdForLogs, logStatusFilter],
    queryFn: () => {
      const params = new URLSearchParams({ limit: "80" });
      if (selectedAppIdForLogs !== "all") params.set("appId", selectedAppIdForLogs);
      if (logStatusFilter === "allowed") params.set("allowed", "true");
      if (logStatusFilter === "denied") params.set("allowed", "false");
      return apiRequest({ url: `/api/superadmin/api-center/partners/logs?${params.toString()}`, method: "GET" });
    },
  });

  const policyQuery = useQuery<{ policy: SecurityPolicy }>({
    queryKey: ["/api/superadmin/api-center/partners/policy"],
    queryFn: () => apiRequest({ url: "/api/superadmin/api-center/partners/policy", method: "GET" }),
  });

  const apps = appsQuery.data?.apps ?? [];
  const domains = catalogQuery.data?.domains ?? [];
  const modules = catalogQuery.data?.modules ?? [];
  const keys = keysQuery.data?.keys ?? [];
  const logs = logsQuery.data?.logs ?? [];
  const partnerLogsWindow = useVirtualTableWindow(logs, {
    rowHeight: 52,
    viewportHeight: 520,
    overscan: 10,
    threshold: 50,
    resetKey: `${selectedAppIdForLogs}|${logStatusFilter}`,
  });
  const activePolicy = policyDraft ?? policyQuery.data?.policy ?? overviewQuery.data?.policy;

  const selectedPermApp = useMemo(() => {
    if (apps.length === 0) return null;
    if (selectedAppIdForPerms) {
      const found = apps.find((a) => a.id === selectedAppIdForPerms);
      if (found) return found;
    }
    return apps[0];
  }, [apps, selectedAppIdForPerms]);

  const effectiveDraftDomains = draftDomains ?? selectedPermApp?.allowedDomains ?? [];
  const effectiveDraftPermissions = draftPermissions ?? selectedPermApp?.permissions ?? {};
  const effectiveDraftBlocked = draftBlockedFields ?? selectedPermApp?.superadminRestrictions?.blockedFields ?? [];
  const effectiveDraftRequireUser = draftRequireUser ?? selectedPermApp?.requireUserContext ?? false;

  const loadAppIntoDraft = (app: PartnerApp | null) => {
    setSelectedAppIdForPerms(app?.id ?? null);
    setDraftDomains(null);
    setDraftPermissions(null);
    setDraftBlockedFields(null);
    setDraftRequireUser(null);
  };

  const invalidateAllPartner = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/overview"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/apps"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/keys"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/logs"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/policy"] }),
    ]);
  };

  const createAppMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ app: PartnerApp }>({
        url: "/api/superadmin/api-center/partners/apps",
        method: "POST",
        data: {
          name: newAppName.trim(),
          organization: newAppOrg.trim(),
          clientType: newAppType,
          description: newAppDesc.trim(),
          rateLimitPerMin: Number(newAppRate) || 120,
          requireUserContext: newAppRequireUser,
          allowedDomains: [],
          permissions: {},
          superadminRestrictions: {
            blockedFields: activePolicy?.globalBlockedFields ?? ["idNumber", "phone", "email", "address", "password"],
            readOnly: true,
          },
        },
      }),
    onSuccess: async (res) => {
      toast({ title: "Application créée", description: `${res.app.name} a été ajoutée. Configurez ses accès à 3 niveaux.` });
      setCreateAppOpen(false);
      setNewAppName("");
      setNewAppOrg("");
      setNewAppDesc("");
      setSelectedAppIdForPerms(res.app.id);
      await invalidateAllPartner();
      setSection("permissions");
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message || "Impossible de créer l'application", variant: "destructive" });
    },
  });

  const updateAppPermsMutation = useMutation({
    mutationFn: (payload: {
      appId: number;
      allowedDomains?: string[];
      permissions?: Record<string, { read: boolean; fields: string[] }>;
      superadminRestrictions?: { blockedFields: string[]; readOnly: boolean };
      requireUserContext?: boolean;
      status?: "active" | "suspended";
    }) =>
      apiRequest({
        url: `/api/superadmin/api-center/partners/apps/${payload.appId}`,
        method: "PUT",
        data: payload,
      }),
    onSuccess: async () => {
      toast({ title: "Autorisations enregistrées", description: "Les règles à 3 niveaux ont été appliquées." });
      setDraftDomains(null);
      setDraftPermissions(null);
      setDraftBlockedFields(null);
      setDraftRequireUser(null);
      await invalidateAllPartner();
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message || "Échec de sauvegarde", variant: "destructive" });
    },
  });

  const deleteAppMutation = useMutation({
    mutationFn: (appId: number) =>
      apiRequest({ url: `/api/superadmin/api-center/partners/apps/${appId}`, method: "DELETE" }),
    onSuccess: async () => {
      toast({ title: "Application supprimée", description: "L'application et ses clés ont été supprimées." });
      setSelectedAppIdForPerms(null);
      await invalidateAllPartner();
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message || "Suppression impossible", variant: "destructive" });
    },
  });

  const createKeyMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ key: PartnerKeyItem; plaintextKey: string }>({
        url: "/api/superadmin/api-center/partners/keys",
        method: "POST",
        data: {
          appId: Number(newKeyAppId),
          label: newKeyLabel.trim() || "Clé API Partenaire",
          expiresInDays: newKeyTtlDays === "never" ? null : Number(newKeyTtlDays || 90),
          billingMode: newKeyBillingMode,
          subscriptionStatus: newKeyBillingMode === "paid" ? newKeySubStatus : "active",
          allowedContacts: newKeyAllowedContacts,
          allowedPhones: extractAllowedIdentifiersFromContacts(newKeyAllowedContacts),
          requireDeviceApproval: newKeyRequireDeviceApproval,
        },
      }),
    onSuccess: async (res) => {
      setCreateKeyOpen(false);
      setNewKeyAllowedContacts([]);
      setNewKeyRequireDeviceApproval(false);
      setNewKeyLabel("");
      setNewKeyBillingMode("exempt");
      setNewKeySubStatus("pending_payment");
      setRevealedKey({
        keyId: res.key.id,
        label: res.key.label,
        appName: res.key.appName,
        keyPrefix: res.key.keyPrefix,
        plaintextKey: res.plaintextKey,
      });
      setCopiedSecret(false);
      setDownloadPin("");
      setShowDownloadPin(false);
      setDownloadPinEnabled(true);
      setDownloadPinSaved(false);
      setDownloadPinError("");
      await invalidateAllPartner();
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message || "Impossible de générer la clé API", variant: "destructive" });
    },
  });

  const updateKeyBillingMutation = useMutation({
    mutationFn: (payload: {
      keyId: number;
      billingMode: "exempt" | "paid";
      subscriptionStatus: "active" | "pending_payment" | "expired" | "suspended";
    }) =>
      apiRequest({
        url: `/api/superadmin/api-center/partners/keys/${payload.keyId}/billing`,
        method: "PATCH",
        data: {
          billingMode: payload.billingMode,
          subscriptionStatus: payload.subscriptionStatus,
        },
      }),
    onSuccess: async () => {
      toast({
        title: "Facturation mise à jour",
        description: "Le statut payant / gratuit de la clé a été enregistré.",
      });
      await invalidateAllPartner();
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message || "Mise à jour facturation impossible", variant: "destructive" });
    },
  });

  const revokeKeyMutation = useMutation({
    mutationFn: (keyId: number) =>
      apiRequest({
        url: `/api/superadmin/api-center/partners/keys/${keyId}/revoke`,
        method: "POST",
        data: { reason: "Révoquée depuis le Centre API" },
      }),
    onSuccess: async () => {
      toast({ title: "Clé révoquée", description: "La clé API ne peut plus être utilisée." });
      await invalidateAllPartner();
    },
    onError: (err: any) => {
      if (err?.status === 404) {
        invalidateAllPartner();
      }
      toast({ title: "Erreur", description: err?.message || "Révocation impossible", variant: "destructive" });
    },
  });

  const updateKeyExpiryMutation = useMutation({
    mutationFn: (payload: { keyId: number; expiresInDays?: number | null; expiresAt?: string | null }) =>
      apiRequest({
        url: `/api/superadmin/api-center/partners/keys/${payload.keyId}/expiration`,
        method: "PATCH",
        data: payload,
      }),
    onSuccess: async () => {
      toast({ title: "Durée mise à jour", description: "La date d'expiration de la clé a été modifiée." });
      setKeyToEditExpiry(null);
      await invalidateAllPartner();
    },
    onError: (err: any) => {
      if (err?.status === 404) {
        setKeyToEditExpiry(null);
        invalidateAllPartner();
      }
      toast({ title: "Erreur", description: err?.message || "Modification impossible", variant: "destructive" });
    },
  });

  const keyDevicesQuery = useQuery<{
    devices: {
      id: number;
      phoneNormalized: string;
      deviceId: string;
      deviceLabel: string;
      ipAddress: string | null;
      status: "pending" | "approved" | "blocked";
      approvedBy: string | null;
      lastSeenAt: string | null;
    }[];
    sessions: {
      phoneNormalized: string;
      deviceLabel: string | null;
      ipAddress: string | null;
      lastSeenAt: string;
    }[];
  }>({
    queryKey: ["/api/superadmin/api-center/partners/keys/devices", keyToEditExpiry?.id],
    enabled: Boolean(keyToEditExpiry?.id),
    queryFn: () =>
      apiRequest({
        url: `/api/superadmin/api-center/partners/keys/${keyToEditExpiry?.id}/devices`,
        method: "GET",
      }),
  });

  const updateKeyAccessControlMutation = useMutation({
    mutationFn: (payload: {
      keyId: number;
      allowedContacts: PartnerContactRecord[];
      requireDeviceApproval: boolean;
    }) =>
      apiRequest<{
        ok: boolean;
        allowedPhones: string[];
        allowedContacts: PartnerContactRecord[];
        requireDeviceApproval: boolean;
      }>({
        url: `/api/superadmin/api-center/partners/keys/${payload.keyId}/access-control`,
        method: "PATCH",
        data: {
          allowedContacts: payload.allowedContacts,
          allowedPhones: extractAllowedIdentifiersFromContacts(payload.allowedContacts),
          requireDeviceApproval: payload.requireDeviceApproval,
        },
      }),
    onSuccess: async (res) => {
      setManageAllowedContacts(
        normalizePartnerContactsList(res.allowedContacts, res.allowedPhones)
      );
      setManageRequireDeviceApproval(Boolean(res.requireDeviceApproval));
      toast({
        title: "Contrôle d'accès enregistré",
        description:
          (res.allowedContacts?.length || res.allowedPhones?.length || 0) > 0
            ? `${res.allowedContacts?.length || res.allowedPhones.length} contact(s) autorisé(s) (1 session active par identifiant).`
            : "Aucune restriction d'identifiant active sur cette clé.",
      });
      await Promise.all([
        invalidateAllPartner(),
        queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/keys/devices"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/activity-directory"] }),
      ]);
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message || "Mise à jour impossible", variant: "destructive" });
    },
  });

  const updateDeviceStatusMutation = useMutation({
    mutationFn: (payload: { deviceId: number; status: "approved" | "blocked" }) =>
      apiRequest({
        url: `/api/superadmin/api-center/partners/devices/${payload.deviceId}/status`,
        method: "PATCH",
        data: { status: payload.status },
      }),
    onSuccess: async (_res, vars) => {
      toast({
        title: vars.status === "approved" ? "Poste autorisé" : "Poste bloqué",
        description: vars.status === "approved" ? "Le partenaire peut se connecter depuis cet appareil." : "L'appareil a été bloqué et sa session révoquée.",
      });
      await Promise.all([
        invalidateAllPartner(),
        queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/keys/devices"] }),
      ]);
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message || "Action impossible", variant: "destructive" });
    },
  });

  const revokePhoneSessionMutation = useMutation({
    mutationFn: (payload: { keyId: number; phoneNormalized: string }) =>
      apiRequest({
        url: `/api/superadmin/api-center/partners/keys/${payload.keyId}/sessions/${encodeURIComponent(payload.phoneNormalized)}`,
        method: "DELETE",
      }),
    onSuccess: async () => {
      toast({ title: "Session déconnectée", description: "Le poste devra se reconnecter avec sa clé et son numéro." });
      await Promise.all([
        invalidateAllPartner(),
        queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/keys/devices"] }),
      ]);
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message || "Impossible de déconnecter la session", variant: "destructive" });
    },
  });

  const deleteRevokedKeyMutation = useMutation({
    mutationFn: (keyId: number) =>
      apiRequest({
        url: `/api/superadmin/api-center/partners/keys/${keyId}`,
        method: "DELETE",
      }),
    onSuccess: async () => {
      toast({ title: "Clé supprimée", description: "La clé révoquée a été supprimée définitivement (audit conservé)." });
      setKeyToDelete(null);
      await invalidateAllPartner();
    },
    onError: (err: any) => {
      if (err?.status === 404) {
        setKeyToDelete(null);
        invalidateAllPartner();
      }
      toast({ title: "Erreur", description: err?.message || "Suppression impossible", variant: "destructive" });
    },
  });

  const triggerEncryptedJsonDownload = async (params: {
    rawKey: string;
    appName: string;
    label: string;
    keyPrefix: string;
    pin: string;
  }) => {
    const encryptedObj = await encryptPartnerKeyForJsonDownload(params);
    const blob = new Blob([JSON.stringify(encryptedObj, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const safeApp = (params.appName || "partenaire").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const safeLabel = (params.label || "cle").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const link = document.createElement("a");
    link.href = url;
    link.download = `scodi-cle-${safeApp}-${safeLabel}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const updateKeyPinMutation = useMutation({
    mutationFn: (payload: { keyId: number; enabled: boolean; pin?: string }) =>
      apiRequest<{ ok: boolean; pinEnabled: boolean; hasSavedPin: boolean }>({
        url: `/api/superadmin/api-center/partners/keys/${payload.keyId}/pin`,
        method: "PATCH",
        data: { enabled: payload.enabled, pin: payload.pin },
      }),
    onSuccess: async (res) => {
      await invalidateAllPartner();
      if (!res.pinEnabled) {
        toast({ title: "Code PIN désactivé", description: "Le code PIN n'est plus mémorisé côté serveur." });
      } else {
        toast({ title: "Code PIN enregistré", description: "Le code PIN est activé et chiffré dans le coffre sécurisé." });
      }
    },
    onError: (err: any) => {
      if (err?.status === 404) {
        invalidateAllPartner();
      }
      toast({ title: "Erreur code PIN", description: err?.message || "Impossible de mettre à jour le code PIN", variant: "destructive" });
    },
  });

  const handleLoadKeySecretForManage = async (keyItem: PartnerKeyItem) => {
    setManageSecretState((prev) => ({ ...prev, loading: true }));
    try {
      const res = await apiRequest<{
        available: boolean;
        plaintextKey?: string;
        reason?: string;
        pinEnabled?: boolean;
        savedPin?: string | null;
      }>({
        url: `/api/superadmin/api-center/partners/keys/${keyItem.id}/secret`,
        method: "GET",
      });
      setManageSecretState((prev) => ({
        ...prev,
        loading: false,
        available: Boolean(res.available && res.plaintextKey),
        plaintextKey: res.plaintextKey,
        reason: res.reason,
        copied: false,
        pin: res.savedPin || prev.pin || "",
        pinEnabled: Boolean(res.pinEnabled),
        pinSavedNotice: Boolean(res.pinEnabled && res.savedPin),
        pinError: "",
      }));
    } catch (err: any) {
      if (err?.status === 404) {
        setKeyToEditExpiry(null);
        invalidateAllPartner();
      }
      setManageSecretState((prev) => ({
        ...prev,
        loading: false,
        available: false,
        reason: err?.message || "Impossible de récupérer la clé.",
      }));
    }
  };

  const handleDownloadEncryptedKeyJson = async () => {
    if (!revealedKey) return;
    const trimmedPin = downloadPin.trim();
    if (!/^\d{4,}$/.test(trimmedPin)) {
      setDownloadPinError("Le code PIN doit contenir uniquement des chiffres (minimum 4 chiffres).");
      return;
    }
    setDownloadPinError("");
    setIsDownloadingEncryptedJson(true);
    try {
      if (downloadPinEnabled && revealedKey.keyId) {
        await updateKeyPinMutation.mutateAsync({ keyId: revealedKey.keyId, enabled: true, pin: trimmedPin });
        setDownloadPinSaved(true);
      }
      await triggerEncryptedJsonDownload({
        rawKey: revealedKey.plaintextKey,
        appName: revealedKey.appName,
        label: revealedKey.label,
        keyPrefix: revealedKey.keyPrefix,
        pin: trimmedPin,
      });
      toast({
        title: "Fichier JSON chiffré téléchargé",
        description: downloadPinEnabled
          ? "Clé téléchargée et code PIN enregistré dans le coffre."
          : "La clé est protégée par votre code PIN et illisible dans un éditeur de texte.",
      });
    } catch (err: any) {
      toast({
        title: "Erreur de chiffrement",
        description: err?.message || "Impossible de générer le fichier JSON chiffré.",
        variant: "destructive",
      });
    } finally {
      setIsDownloadingEncryptedJson(false);
    }
  };

  const handleDownloadManagedKeyJson = async () => {
    if (!keyToEditExpiry || !manageSecretState.plaintextKey) return;
    const trimmedPin = manageSecretState.pin.trim();
    if (!/^\d{4,}$/.test(trimmedPin)) {
      setManageSecretState((prev) => ({
        ...prev,
        pinError: "Le code PIN doit contenir uniquement des chiffres (minimum 4 chiffres).",
      }));
      return;
    }
    setManageSecretState((prev) => ({ ...prev, pinError: "", downloading: true }));
    try {
      if (manageSecretState.pinEnabled) {
        await updateKeyPinMutation.mutateAsync({ keyId: keyToEditExpiry.id, enabled: true, pin: trimmedPin });
        setManageSecretState((prev) => ({ ...prev, pinSavedNotice: true }));
      }
      await triggerEncryptedJsonDownload({
        rawKey: manageSecretState.plaintextKey,
        appName: keyToEditExpiry.appName,
        label: keyToEditExpiry.label,
        keyPrefix: keyToEditExpiry.keyPrefix,
        pin: trimmedPin,
      });
      toast({
        title: "Fichier JSON chiffré téléchargé",
        description: manageSecretState.pinEnabled
          ? "Clé téléchargée et code PIN enregistré dans le coffre."
          : "La clé est protégée par votre code PIN et illisible dans un éditeur de texte.",
      });
    } catch (err: any) {
      toast({
        title: "Erreur de chiffrement",
        description: err?.message || "Impossible de générer le fichier JSON chiffré.",
        variant: "destructive",
      });
    } finally {
      setManageSecretState((prev) => ({ ...prev, downloading: false }));
    }
  };

  const savePolicyMutation = useMutation({
    mutationFn: (nextPolicy: SecurityPolicy) =>
      apiRequest({
        url: "/api/superadmin/api-center/partners/policy",
        method: "PUT",
        data: nextPolicy,
      }),
    onSuccess: async () => {
      toast({ title: "Sécurité mise à jour", description: "Les politiques globales SuperAdmin ont été enregistrées." });
      setPolicyDraft(null);
      await invalidateAllPartner();
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message || "Impossible d'enregistrer la politique", variant: "destructive" });
    },
  });

  const toggleDomainInDraft = (domainCode: string) => {
    const next = effectiveDraftDomains.includes(domainCode)
      ? effectiveDraftDomains.filter((d) => d !== domainCode)
      : [...effectiveDraftDomains, domainCode];
    setDraftDomains(next);
  };

  const toggleModuleReadInDraft = (mod: ModuleDef) => {
    const current = effectiveDraftPermissions[mod.key] ?? { read: false, fields: [] };
    const nextRead = !current.read;
    const defaultFields =
      current.fields && current.fields.length > 0
        ? current.fields
        : mod.fields.filter((f) => f.defaultAllowed && !f.sensitive).map((f) => f.key);
    setDraftPermissions({
      ...effectiveDraftPermissions,
      [mod.key]: {
        read: nextRead,
        fields: nextRead ? defaultFields : current.fields,
      },
    });
  };

  const toggleModuleFieldInDraft = (mod: ModuleDef, fieldKey: string) => {
    const current = effectiveDraftPermissions[mod.key] ?? { read: true, fields: [] };
    const curFields = Array.isArray(current.fields) ? current.fields : [];
    const nextFields = curFields.includes(fieldKey)
      ? curFields.filter((f) => f !== fieldKey)
      : [...curFields, fieldKey];
    setDraftPermissions({
      ...effectiveDraftPermissions,
      [mod.key]: {
        read: current.read || nextFields.length > 0,
        fields: nextFields,
      },
    });
  };

  const toggleSuperAdminBlockedField = (fieldKey: string) => {
    const next = effectiveDraftBlocked.includes(fieldKey)
      ? effectiveDraftBlocked.filter((f) => f !== fieldKey)
      : [...effectiveDraftBlocked, fieldKey];
    setDraftBlockedFields(next);
  };

  const renderClientIcon = (type: string) => {
    if (type === "android") return <Smartphone className="h-4 w-4 text-emerald-600" />;
    if (type === "ios") return <TabletSmartphone className="h-4 w-4 text-slate-700" />;
    if (type === "web") return <AppWindow className="h-4 w-4 text-blue-600" />;
    return <Shield className="h-4 w-4 text-indigo-600" />;
  };

  const stats = overviewQuery.data?.stats;

  return (
    <div className="space-y-4">
      {/* Sous-navigation modulaire du Centre Partenaires */}
      <Card>
        <CardContent className="p-3 sm:p-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-3">
            <div>
              <h2 className="text-base sm:text-lg font-semibold flex items-center gap-2">
                <KeyRound className="h-5 w-5 text-emerald-600" />
                Centre de Contrôle des API Partenaires et Accès aux Données
              </h2>
              <p className="text-xs sm:text-sm text-muted-foreground">
                Contrôle granulaire à 3 niveaux (Domaine → Module → Champs) avec intersection{" "}
                <span className="font-medium text-foreground">Application ∩ Utilisateur connecté ∩ Restrictions SuperAdmin</span>.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                size="sm"
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
                onClick={() => setCreateAppOpen(true)}
              >
                <Plus className="h-3.5 w-3.5 mr-1.5" />
                Nouvelle application
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {SUB_SECTIONS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              const pendingBadge = item.id === "billing" ? (stats?.pendingPaymentsCount ?? 0) : 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors border ${
                    active
                      ? "bg-emerald-600 text-white border-emerald-600 shadow-sm"
                      : "bg-muted/40 text-muted-foreground border-transparent hover:bg-muted hover:text-foreground"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.label}</span>
                  {pendingBadge > 0 && (
                    <span
                      className={`ml-0.5 inline-flex items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                        active ? "bg-white text-emerald-700" : "bg-amber-500 text-white"
                      }`}
                    >
                      {pendingBadge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* 1. VUE D'ENSEMBLE */}
      {section === "overview" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Applications clientes</CardDescription>
                <CardTitle className="text-2xl">{stats?.activeApps ?? 0} / {stats?.totalApps ?? 0}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Web, Android, iOS et partenaires actifs
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Clés API actives</CardDescription>
                <CardTitle className="text-2xl text-emerald-700">{stats?.activeKeys ?? 0}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground space-y-1">
                <div>{stats?.revokedKeys ?? 0} révoquée(s) • {stats?.expiredKeys ?? 0} expirée(s)</div>
                <div>{stats?.paidKeys ?? 0} payante(s) • {stats?.exemptKeys ?? 0} gratuite(s)</div>
                {(stats?.pendingPaymentsCount ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => setSection("billing")}
                    className="text-amber-700 font-semibold hover:underline"
                  >
                    {stats?.pendingPaymentsCount} paiement(s) en attente →
                  </button>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Appels partenaires (24h)</CardDescription>
                <CardTitle className="text-2xl">{stats?.calls24h ?? 0}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {stats?.allowed24h ?? 0} autorisé(s) • {stats?.denied24h ?? 0} bloqué(s)
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Catalogue gouverné</CardDescription>
                <CardTitle className="text-2xl">{stats?.catalogModulesCount ?? modules.length} modules</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Répartis sur {stats?.catalogDomainsCount ?? domains.length} domaines
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  Modèle d'évaluation effective (3 niveaux)
                </CardTitle>
                <CardDescription>
                  Une clé API partenaire ne contourne jamais les droits utilisateur ni les restrictions SuperAdmin.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2.5 text-xs sm:text-sm">
                <div className="p-3 rounded-lg border bg-emerald-50/40">
                  <div className="font-semibold text-emerald-900">Niveau 1 - Domaine métier</div>
                  <p className="text-muted-foreground mt-0.5">
                    Ex: autoriser uniquement <code className="px-1 bg-muted rounded">CHASSE</code> ou <code className="px-1 bg-muted rounded">TERRITOIRE</code> pour l'application partenaire.
                  </p>
                </div>
                <div className="p-3 rounded-lg border bg-blue-50/40">
                  <div className="font-semibold text-blue-900">Niveau 2 - Module et ressources</div>
                  <p className="text-muted-foreground mt-0.5">
                    Ex: ouvrir <code className="px-1 bg-muted rounded">permits</code> et <code className="px-1 bg-muted rounded">declarations</code> en lecture tout en verrouillant les autres tables.
                  </p>
                </div>
                <div className="p-3 rounded-lg border bg-amber-50/40">
                  <div className="font-semibold text-amber-900">Niveau 3 - Champs exacts et opérations</div>
                  <p className="text-muted-foreground mt-0.5">
                    Ex: exposer <code className="px-1 bg-muted rounded">permitNumber</code> et <code className="px-1 bg-muted rounded">status</code> sans divulguer <code className="px-1 bg-muted rounded">idNumber</code>, <code className="px-1 bg-muted rounded">phone</code> ni <code className="px-1 bg-muted rounded">address</code>.
                  </p>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">État de sécurité et activité récente</CardTitle>
                <CardDescription>Synthèse de la passerelle <code className="text-xs">/api/partner/v1/*</code></CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex items-center justify-between py-2 border-b">
                  <span className="text-muted-foreground">Statut passerelle partenaire</span>
                  {activePolicy?.maintenanceMode ? (
                    <Badge variant="destructive">Mode maintenance</Badge>
                  ) : (
                    <Badge className="bg-emerald-600">Opérationnelle</Badge>
                  )}
                </div>
                <div className="flex items-center justify-between py-2 border-b">
                  <span className="text-muted-foreground">Intersection utilisateur obligatoire globale</span>
                  <Badge variant="outline">
                    {activePolicy?.enforceUserIntersection ? "Exigée globalement" : "Selon l'application"}
                  </Badge>
                </div>
                <div className="flex items-center justify-between py-2 border-b">
                  <span className="text-muted-foreground">Champs bloqués globalement</span>
                  <span className="font-mono text-xs text-right">
                    {(activePolicy?.globalBlockedFields ?? []).join(", ") || "Aucun"}
                  </span>
                </div>
                <div className="pt-1">
                  <div className="text-xs font-medium text-muted-foreground mb-1.5">Modules les plus consultés (7 jours)</div>
                  {(overviewQuery.data?.topModules ?? []).length === 0 ? (
                    <p className="text-xs text-muted-foreground">Aucun appel partenaire enregistré pour l'instant.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {(overviewQuery.data?.topModules ?? []).map((m) => (
                        <Badge key={m.moduleKey} variant="secondary" className="text-xs">
                          {m.moduleKey}: {m.hits}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* 2. CATALOGUE DES DONNÉES (ACCORDÉON DYNAMIQUE PAR DOMAINE) */}
      {section === "catalog" && (
        <Card>
          <CardHeader>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base">Catalogue des données gouvernées</CardTitle>
                <CardDescription>
                  Tous les domaines actifs et personnalisés. Dépliez un domaine pour voir ses tables et cliquez sur « Configurer tables et champs » pour piloter le catalogue.
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Select value={catalogDomainFilter} onValueChange={setCatalogDomainFilter}>
                  <SelectTrigger className="w-full sm:w-[220px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">Tous les domaines ({domains.length})</SelectItem>
                    {domains.map((d) => (
                      <SelectItem key={d.code} value={d.code}>
                        {d.code} - {d.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => catalogQuery.refetch()}
                  disabled={catalogQuery.isFetching}
                  className="whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${catalogQuery.isFetching ? "animate-spin" : ""}`} />
                  Actualiser
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {domains
              .filter((dom) => catalogDomainFilter === "ALL" || dom.code === catalogDomainFilter)
              .map((dom) => {
                const domModules = modules.filter((m) => m.domain === dom.code);
                const totalFields = domModules.reduce((acc, m) => acc + m.fields.length, 0);
                const isExpanded =
                  catalogDomainFilter !== "ALL"
                    ? true
                    : Boolean(expandedCatalogDomains[dom.code]);

                return (
                  <div key={dom.code} className="rounded-xl border bg-white overflow-hidden">
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        setExpandedCatalogDomains((prev) => ({ ...prev, [dom.code]: !isExpanded }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setExpandedCatalogDomains((prev) => ({ ...prev, [dom.code]: !isExpanded }));
                        }
                      }}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 hover:bg-slate-50/70 transition-colors cursor-pointer"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span className="mt-0.5 text-slate-500 shrink-0">
                          {isExpanded ? (
                            <ChevronDown className="h-4 w-4" />
                          ) : (
                            <ChevronRight className="h-4 w-4" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline" className="font-mono text-xs bg-emerald-50 text-emerald-800 border-emerald-200">
                              {dom.code}
                            </Badge>
                            <span className="font-semibold text-sm sm:text-base text-slate-900">
                              {dom.label}
                            </span>
                            {dom.isActive === false && (
                              <Badge variant="outline" className="text-[10px] bg-slate-100 text-slate-500 border-slate-200">
                                Domaine inactif
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground mt-1">{dom.description}</p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0 pl-6 sm:pl-0">
                        <Badge variant="secondary" className="text-xs whitespace-nowrap">
                          {domModules.length} table{domModules.length > 1 ? "s" : ""} • {totalFields} champs
                        </Badge>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={(e) => {
                            e.stopPropagation();
                            openDomainCatalogConfigurator(dom);
                          }}
                          className="h-8 text-xs whitespace-nowrap shrink-0 border-emerald-200 text-emerald-800 hover:bg-emerald-50"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                          Configurer tables et champs
                        </Button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t bg-slate-50/40 p-4 space-y-3">
                        {domModules.length === 0 ? (
                          <div className="rounded-lg border border-dashed bg-white p-5 text-center space-y-2">
                            <p className="text-xs text-muted-foreground">
                              Aucune table n&apos;est encore rattachée au catalogue pour le domaine <strong>{dom.label}</strong>.
                            </p>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => openDomainCatalogConfigurator(dom)}
                              className="bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap"
                            >
                              <Database className="h-3.5 w-3.5 mr-1.5" />
                              Sélectionner des tables PostgreSQL
                            </Button>
                          </div>
                        ) : (
                          domModules.map((mod) => (
                            <div key={mod.key} className="rounded-xl border bg-white p-4 space-y-3">
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-semibold text-sm">{mod.label}</span>
                                    <code className="text-xs bg-muted px-2 py-0.5 rounded">{mod.tableName}</code>
                                    <code className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                      /data/{mod.key}
                                    </code>
                                  </div>
                                  <p className="text-xs text-muted-foreground mt-1">{mod.description}</p>
                                </div>
                                <Badge variant="secondary" className="self-start sm:self-center whitespace-nowrap shrink-0">
                                  {mod.fields.length} champs
                                </Badge>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {mod.fields.map((f) => (
                                  <div
                                    key={f.key}
                                    className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md border ${
                                      f.sensitive
                                        ? "bg-red-50 border-red-200 text-red-800"
                                        : f.type === "attachment"
                                        ? "bg-blue-50 border-blue-200 text-blue-800"
                                        : "bg-slate-50 border-slate-200 text-slate-700"
                                    }`}
                                  >
                                    {f.type === "attachment" && <Paperclip className="h-3 w-3 text-blue-600 shrink-0" />}
                                    <span className="font-mono font-medium">{f.key}</span>
                                    <span className="text-[10px] opacity-75">({f.label})</span>
                                    {f.sensitive && <Lock className="h-3 w-3 text-red-600 shrink-0" />}
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
          </CardContent>
        </Card>
      )}

      {/* 3. APPLICATIONS CLIENTES */}
      {section === "apps" && (
        <Card>
          <CardHeader>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base">Applications clientes enregistrées</CardTitle>
                <CardDescription>
                  Clients Web, Android, iOS et systèmes partenaires autorisés à consommer SCODI.
                </CardDescription>
              </div>
              <Button size="sm" onClick={() => setCreateAppOpen(true)} className="bg-neutral-900 hover:bg-neutral-800 text-white">
                <Plus className="h-4 w-4 mr-1.5" /> Ajouter une application
              </Button>
            </div>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Application</TableHead>
                  <TableHead>Plateforme</TableHead>
                  <TableHead>Domaines (Niv. 1)</TableHead>
                  <TableHead>Intersection Utilisateur</TableHead>
                  <TableHead>Clés actives</TableHead>
                  <TableHead>Quota/min</TableHead>
                  <TableHead>Statut</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {apps.map((app) => (
                  <TableRow key={app.id}>
                    <TableCell>
                      <div className="font-medium">{app.name}</div>
                      <div className="text-xs text-muted-foreground">{app.organization || app.slug}</div>
                    </TableCell>
                    <TableCell>
                      <div className="inline-flex items-center gap-1.5 text-xs">
                        {renderClientIcon(app.clientType)}
                        <span>{CLIENT_TYPE_LABELS[app.clientType] || app.clientType}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {app.allowedDomains.length > 0 ? (
                          app.allowedDomains.map((d) => (
                            <Badge key={d} variant="outline" className="text-[10px]">{d}</Badge>
                          ))
                        ) : (
                          <span className="text-xs text-muted-foreground">Aucun</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={app.requireUserContext ? "default" : "secondary"} className="text-xs">
                        {app.requireUserContext ? "Obligatoire" : "Optionnelle"}
                      </Badge>
                    </TableCell>
                    <TableCell>{app.activeKeysCount}</TableCell>
                    <TableCell>{app.rateLimitPerMin}</TableCell>
                    <TableCell>
                      <Badge variant={app.status === "active" ? "default" : "destructive"}>
                        {app.status === "active" ? "Active" : "Suspendue"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            loadAppIntoDraft(app);
                            setSection("permissions");
                          }}
                        >
                          Permissions
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            updateAppPermsMutation.mutate({
                              appId: app.id,
                              status: app.status === "active" ? "suspended" : "active",
                            })
                          }
                        >
                          {app.status === "active" ? "Suspendre" : "Activer"}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-600 hover:text-red-700 hover:bg-red-50"
                          onClick={() => setAppToDelete(app)}
                          aria-label={`Supprimer ${app.name}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {apps.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center text-muted-foreground py-8">
                      Aucune application partenaire enregistrée. Cliquez sur « Nouvelle application » pour démarrer.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* 4. AUTORISATIONS & PERMISSIONS (3 NIVEAUX) */}
      {section === "permissions" && (
        <Card>
          <CardHeader>
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base">Contrôle des données à 3 niveaux</CardTitle>
                <CardDescription>
                  Définissez exactement les domaines, ressources et champs autorisés pour chaque application, ainsi que les restrictions SuperAdmin.
                </CardDescription>
              </div>
              {apps.length > 0 && (
                <Select
                  value={String(selectedPermApp?.id ?? "")}
                  onValueChange={(v) => {
                    const target = apps.find((a) => a.id === Number(v)) ?? null;
                    loadAppIntoDraft(target);
                  }}
                >
                  <SelectTrigger className="w-full md:w-[280px]">
                    <SelectValue placeholder="Choisir une application" />
                  </SelectTrigger>
                  <SelectContent>
                    {apps.map((a) => (
                      <SelectItem key={a.id} value={String(a.id)}>
                        {a.name} ({CLIENT_TYPE_LABELS[a.clientType] || a.clientType})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            {!selectedPermApp ? (
              <div className="text-center py-8 text-sm text-muted-foreground">
                Créez d'abord une application cliente pour configurer ses autorisations à 3 niveaux.
              </div>
            ) : (
              <>
                {/* Niveau 1 - Domaines */}
                <div className="rounded-xl border p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-sm flex items-center gap-2">
                        <Badge className="bg-emerald-600">Niveau 1</Badge>
                        Domaines autorisés
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        Seuls les domaines sélectionnés ici peuvent être interrogés par {selectedPermApp.name}.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={effectiveDraftRequireUser}
                        onCheckedChange={(v) => setDraftRequireUser(v)}
                      />
                      <Label className="text-xs">Exiger un utilisateur connecté (Bearer JWT)</Label>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {domains.map((dom) => {
                      const checked = effectiveDraftDomains.includes(dom.code);
                      const modCount = modules.filter((m) => m.domain === dom.code).length;
                      return (
                        <div
                          key={dom.code}
                          className={`flex flex-col justify-between gap-2 p-3 rounded-lg border transition-colors ${
                            checked ? "bg-emerald-50/70 border-emerald-300" : "bg-background hover:bg-muted/30"
                          }`}
                        >
                          <label className="flex items-start gap-2.5 cursor-pointer">
                            <Checkbox checked={checked} onCheckedChange={() => toggleDomainInDraft(dom.code)} className="mt-0.5" />
                            <div className="min-w-0">
                              <div className="font-medium text-xs sm:text-sm flex flex-wrap items-center gap-1.5">
                                <span>{dom.code} - {dom.label}</span>
                                <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                                  {modCount} table{modCount > 1 ? "s" : ""}
                                </Badge>
                              </div>
                              <div className="text-[11px] text-muted-foreground mt-0.5">{dom.description}</div>
                            </div>
                          </label>
                          <div className="flex justify-end pt-1 border-t border-slate-200/60">
                            <button
                              type="button"
                              onClick={() => openDomainCatalogConfigurator(dom)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:text-emerald-900 whitespace-nowrap"
                            >
                              <SlidersHorizontal className="h-3 w-3 shrink-0" />
                              Tables et champs du domaine
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Niveau 2 & 3 - Modules et Champs */}
                <div className="rounded-xl border p-4 space-y-3">
                  <div>
                    <h3 className="font-semibold text-sm flex items-center gap-2">
                      <Badge className="bg-blue-600">Niveau 2 et 3</Badge>
                      Modules, ressources et champs autorisés
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Activez chaque module voulu puis cochez uniquement les champs exacts à exposer.
                    </p>
                  </div>
                  <div className="space-y-3">
                    {modules.map((mod) => {
                      const domainActive = effectiveDraftDomains.includes(mod.domain);
                      const modPerm = effectiveDraftPermissions[mod.key] ?? { read: false, fields: [] };
                      return (
                        <div
                          key={mod.key}
                          className={`rounded-lg border p-3.5 space-y-2.5 ${
                            !domainActive ? "opacity-55 bg-muted/20" : "bg-white"
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Switch
                                checked={Boolean(modPerm.read)}
                                disabled={!domainActive}
                                onCheckedChange={() => toggleModuleReadInDraft(mod)}
                              />
                              <div>
                                <div className="font-medium text-sm flex items-center gap-2">
                                  <span>{mod.label}</span>
                                  <Badge variant="outline" className="text-[10px]">{mod.domain}</Badge>
                                  <code className="text-[10px] bg-muted px-1.5 py-0.5 rounded">{mod.key}</code>
                                </div>
                                <div className="text-[11px] text-muted-foreground">{mod.description}</div>
                              </div>
                            </div>
                            <span className="text-xs text-muted-foreground">
                              {modPerm.fields?.length ?? 0} / {mod.fields.length} champ(s)
                            </span>
                          </div>

                          {modPerm.read && domainActive && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-2 border-t">
                              {mod.fields.map((field) => {
                                const selected = (modPerm.fields ?? []).includes(field.key);
                                const blockedByApp = effectiveDraftBlocked.includes(field.key);
                                const blockedGlobally = (activePolicy?.globalBlockedFields ?? []).includes(field.key);
                                const isBlocked = blockedByApp || blockedGlobally;
                                return (
                                  <label
                                    key={field.key}
                                    className={`flex items-center justify-between gap-2 p-2 rounded border text-xs cursor-pointer ${
                                      isBlocked
                                        ? "bg-red-50/70 border-red-200 text-red-800"
                                        : selected && field.type === "attachment"
                                        ? "bg-blue-50/70 border-blue-300 text-blue-900"
                                        : selected
                                        ? "bg-emerald-50/50 border-emerald-200"
                                        : field.type === "attachment"
                                        ? "bg-blue-50/30 border-blue-200/70"
                                        : "bg-slate-50/40"
                                    }`}
                                  >
                                    <span className="flex items-center gap-2 min-w-0">
                                      <Checkbox
                                        checked={selected && !isBlocked}
                                        disabled={isBlocked}
                                        onCheckedChange={() => toggleModuleFieldInDraft(mod, field.key)}
                                      />
                                      <span className="truncate">
                                        <span className="font-mono font-medium">{field.key}</span>{" "}
                                        <span className="text-muted-foreground">({field.label})</span>
                                      </span>
                                    </span>
                                    <span className="flex items-center gap-1 shrink-0">
                                      {field.type === "attachment" && (
                                        <Paperclip className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                                      )}
                                      {(field.sensitive || isBlocked) && (
                                        <Lock className="h-3.5 w-3.5 text-red-600 shrink-0" />
                                      )}
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Restrictions SuperAdmin spécifiques à l'application */}
                <div className="rounded-xl border border-amber-200 bg-amber-50/30 p-4 space-y-3">
                  <div>
                    <h3 className="font-semibold text-sm flex items-center gap-2 text-amber-900">
                      <ShieldAlert className="h-4 w-4 text-amber-700" />
                      Restrictions SuperAdmin imposées sur {selectedPermApp.name}
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Ces verrous priment sur toute permission applicative (App ∩ Utilisateur ∩ SuperAdmin).
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {["idNumber", "phone", "email", "address", "hunterFirstName", "hunterLastName", "firstName", "lastName", "password"].map((fieldKey) => {
                      const locked = effectiveDraftBlocked.includes(fieldKey);
                      return (
                        <button
                          key={fieldKey}
                          type="button"
                          onClick={() => toggleSuperAdminBlockedField(fieldKey)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs border transition-colors ${
                            locked
                              ? "bg-red-600 text-white border-red-600"
                              : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                          }`}
                        >
                          <Lock className="h-3 w-3" />
                          <span className="font-mono">{fieldKey}</span>
                          <span>{locked ? "Bloqué" : "Autorisable"}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex justify-end gap-2">
                  <Button
                    variant="outline"
                    onClick={() => loadAppIntoDraft(selectedPermApp)}
                  >
                    Réinitialiser
                  </Button>
                  <Button
                    className="bg-emerald-600 hover:bg-emerald-700 text-white"
                    disabled={updateAppPermsMutation.isPending}
                    onClick={() =>
                      updateAppPermsMutation.mutate({
                        appId: selectedPermApp.id,
                        allowedDomains: effectiveDraftDomains,
                        permissions: effectiveDraftPermissions,
                        requireUserContext: effectiveDraftRequireUser,
                        superadminRestrictions: {
                          blockedFields: effectiveDraftBlocked,
                          readOnly: true,
                        },
                      })
                    }
                  >
                    Enregistrer les autorisations 3 niveaux
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* 5. CLÉS ET AUTHENTIFICATION */}
      {section === "keys" && (
        <Card>
          <CardHeader>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base">Clés API, expiration et révocation</CardTitle>
                <CardDescription>
                  Les clés sont hachées en SHA-256 en base : la valeur secrète complète n'est affichée qu'à sa création.
                </CardDescription>
              </div>
              <Button
                size="sm"
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
                disabled={apps.length === 0}
                onClick={() => {
                  setNewKeyAppId(apps[0] ? String(apps[0].id) : "");
                  setCreateKeyOpen(true);
                }}
              >
                <Plus className="h-4 w-4 mr-1.5" /> Générer une clé API
              </Button>
            </div>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Libellé</TableHead>
                  <TableHead>Application</TableHead>
                  <TableHead>Préfixe</TableHead>
                  <TableHead>Facturation</TableHead>
                  <TableHead>Statut</TableHead>
                  <TableHead>Expiration</TableHead>
                  <TableHead>Dernier usage</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {keys.map((k) => (
                  <TableRow key={k.id}>
                    <TableCell className="font-medium">
                      <div>{k.label}</div>
                      {((Array.isArray(k.allowedContacts) && k.allowedContacts.length > 0) ||
                        (Array.isArray(k.allowedPhones) && k.allowedPhones.length > 0)) && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {normalizePartnerContactsList(k.allowedContacts, k.allowedPhones).map((c) => {
                            const country =
                              findPartnerCountryByCode(c.countryCode) ||
                              inferPartnerCountryFromPhone(c.phone);
                            const fullName = [c.firstName, c.lastName].filter(Boolean).join(" ").trim();
                            return (
                              <span
                                key={c.id}
                                className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-800"
                                title={[fullName, c.roleTitle, c.phone, c.email, c.countryName].filter(Boolean).join(" - ")}
                              >
                                <MsnBuddyIcon className="h-3.5 w-3.5 shrink-0" />
                                {country?.flag && <span>{country.flag}</span>}
                                <span className="font-medium truncate max-w-[120px]">
                                  {fullName || c.phone || c.email}
                                </span>
                              </span>
                            );
                          })}
                          {k.requireDeviceApproval && (
                            <span className="inline-flex items-center rounded bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                              Poste vérifié
                            </span>
                          )}
                          {(k.pendingDevicesCount ?? 0) > 0 && (
                            <span className="inline-flex items-center rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                              {k.pendingDevicesCount} poste(s) en attente
                            </span>
                          )}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div>{k.appName}</div>
                      <div className="text-[11px] text-muted-foreground">{CLIENT_TYPE_LABELS[k.appClientType] || k.appClientType}</div>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{k.keyPrefix}••••••••</TableCell>
                    <TableCell>
                      {k.billingMode === "paid" ? (
                        <div className="flex flex-col gap-1 items-start">
                          <Badge className="bg-amber-600 hover:bg-amber-600 text-white text-[10px]">Payante</Badge>
                          <span className="text-[10px] text-muted-foreground">
                            {k.subscriptionStatus === "active"
                              ? "Abonnement actif"
                              : k.subscriptionStatus === "pending_payment"
                              ? "En attente paiement"
                              : k.subscriptionStatus === "suspended"
                              ? "Suspendue"
                              : "Expirée"}
                          </span>
                        </div>
                      ) : (
                        <Badge variant="outline" className="text-[10px] border-emerald-300 text-emerald-700 bg-emerald-50">
                          Gratuite
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {k.status === "revoked" ? (
                        <Badge variant="destructive">Révoquée</Badge>
                      ) : k.hasPendingPayment ? (
                        <button
                          type="button"
                          onClick={() => setSection("billing")}
                          className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-950 border border-amber-300 px-2.5 py-0.5 text-[11px] font-semibold hover:bg-amber-200 transition-colors"
                          title="Voir la preuve en attente de validation"
                        >
                          <Clock className="h-3 w-3" />
                          En attente de validation
                        </button>
                      ) : k.isExpired ? (
                        <Badge variant="secondary">Expirée</Badge>
                      ) : k.billingMode === "paid" && k.subscriptionStatus !== "active" ? (
                        <Badge className="bg-amber-500 hover:bg-amber-500 text-white">Paiement requis</Badge>
                      ) : (
                        <Badge className="bg-emerald-600">Active</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">{k.expiresAt ? formatDateTime(k.expiresAt) : "Sans expiration"}</TableCell>
                    <TableCell className="text-xs">
                      {k.lastUsedAt ? `${formatDateTime(k.lastUsedAt)} (${k.lastUsedIp || "?"})` : "Jamais utilisée"}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1.5 flex-wrap">
                        {k.status === "active" ? (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setKeyToEditExpiry(k);
                                setManageBillingMode(k.billingMode === "paid" ? "paid" : "exempt");
                                setManageSubStatus((k.subscriptionStatus as any) || "active");
                                setManageAllowedContacts(
                                  normalizePartnerContactsList(k.allowedContacts, k.allowedPhones)
                                );
                                setManageRequireDeviceApproval(Boolean(k.requireDeviceApproval));
                                setManageSecretState({
                                  loading: false,
                                  available: false,
                                  pin: "",
                                  showPin: false,
                                  pinEnabled: Boolean(k.pinEnabled),
                                  pinSavedNotice: Boolean(k.hasSavedPin),
                                  pinError: "",
                                  downloading: false,
                                });
                                if (!k.expiresAt) {
                                  setExpiryMode("never");
                                  setCustomExpiryDateTime("");
                                } else {
                                  setExpiryMode("custom");
                                  const d = new Date(k.expiresAt);
                                  const pad = (n: number) => String(n).padStart(2, "0");
                                  const localIso = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
                                  setCustomExpiryDateTime(localIso);
                                }
                              }}
                            >
                              <Clock className="h-3.5 w-3.5 mr-1" />
                              Durée / Clé
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-red-600 border-red-200 hover:bg-red-50"
                              onClick={() => setKeyToRevoke(k)}
                            >
                              Révoquer
                            </Button>
                          </>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-red-600 border-red-200 hover:bg-red-50"
                            onClick={() => setKeyToDelete(k)}
                          >
                            <Trash2 className="h-3.5 w-3.5 mr-1" />
                            Supprimer
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {keys.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center text-muted-foreground py-8">
                      Aucune clé API générée pour les applications partenaires.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* 5b. ABONNEMENTS & PAIEMENTS (WAVE & PI-SPI) */}
      {section === "billing" && (
        <PartnerApiBillingSection
          keys={keys}
          onRefreshGlobal={invalidateAllPartner}
        />
      )}

      {/* 6. JOURNAL DES ACCÈS */}
      {section === "logs" && (
        <Card>
          <CardHeader>
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base">Journal d'audit des accès partenaires</CardTitle>
                <CardDescription>Qui a consulté quelles données, quels champs ont été retournés ou filtrés.</CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                <Select value={selectedAppIdForLogs} onValueChange={setSelectedAppIdForLogs}>
                  <SelectTrigger className="w-[180px]">
                    <SelectValue placeholder="Application" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Toutes les apps</SelectItem>
                    {apps.map((a) => (
                      <SelectItem key={a.id} value={String(a.id)}>{a.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={logStatusFilter} onValueChange={setLogStatusFilter}>
                  <SelectTrigger className="w-[140px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Tous</SelectItem>
                    <SelectItem value="allowed">Autorisés</SelectItem>
                    <SelectItem value="denied">Refusés</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div
              ref={partnerLogsWindow.scrollRef}
              onScroll={partnerLogsWindow.onScroll}
              className="overflow-x-auto max-h-[520px] overflow-y-auto border-t"
            >
              <table className="w-full min-w-[860px] table-fixed text-sm">
                <colgroup>
                  <col className="w-[140px]" />
                  <col className="w-[170px]" />
                  <col className="w-[155px]" />
                  <col className="w-[115px]" />
                  <col className="w-[24%]" />
                  <col className="w-[22%]" />
                </colgroup>
                <TableHeader className="sticky top-0 z-10 bg-muted/95 backdrop-blur">
                  <TableRow>
                    <TableHead className="truncate">Horodatage</TableHead>
                    <TableHead className="truncate">Application / Clé</TableHead>
                    <TableHead className="truncate">Domaine / Module</TableHead>
                    <TableHead className="truncate">Statut</TableHead>
                    <TableHead className="truncate">Champs exposés</TableHead>
                    <TableHead className="truncate">Motif / IP</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {partnerLogsWindow.topSpacerHeight > 0 && (
                    <tr aria-hidden="true" className="border-0">
                      <td colSpan={6} style={{ height: partnerLogsWindow.topSpacerHeight, padding: 0, border: 0 }} />
                    </tr>
                  )}
                  {partnerLogsWindow.visibleItems.map((l) => (
                    <TableRow key={l.id} className="h-[52px]">
                      <TableCell className="py-1.5 text-xs truncate">{formatDateTime(l.createdAt)}</TableCell>
                      <TableCell className="py-1.5 text-xs">
                        <div className="font-medium truncate" title={l.appName || "Inconnue"}>{l.appName || "Inconnue"}</div>
                        <div className="font-mono text-[11px] text-muted-foreground truncate">{l.keyPrefix || "-"}</div>
                      </TableCell>
                      <TableCell className="py-1.5 text-xs">
                        <div className="truncate">{l.domain || "-"}</div>
                        <code className="text-[11px] bg-muted px-1 rounded truncate inline-block max-w-full">{l.moduleKey || "-"}</code>
                      </TableCell>
                      <TableCell className="py-1.5 whitespace-nowrap">
                        <Badge variant={l.allowed ? "default" : "destructive"}>
                          {l.statusCode} {l.allowed ? "OK" : "REFUSÉ"}
                        </Badge>
                      </TableCell>
                      <TableCell className="py-1.5 text-xs truncate" title={l.exposedFields.join(", ")}>
                        {l.exposedFields.length > 0 ? (
                          <span className="font-mono text-[11px]">{l.exposedFields.join(", ")}</span>
                        ) : (
                          "-"
                        )}
                      </TableCell>
                      <TableCell className="py-1.5 text-xs">
                        <div className="truncate" title={l.denialReason || "Accès conforme"}>{l.denialReason || "Accès conforme"}</div>
                        <div className="text-[11px] text-muted-foreground truncate">{l.ipAddress || "-"} • {l.durationMs} ms</div>
                      </TableCell>
                    </TableRow>
                  ))}
                  {partnerLogsWindow.bottomSpacerHeight > 0 && (
                    <tr aria-hidden="true" className="border-0">
                      <td colSpan={6} style={{ height: partnerLogsWindow.bottomSpacerHeight, padding: 0, border: 0 }} />
                    </tr>
                  )}
                  {logs.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                        Aucun accès partenaire journalisé.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 7. DOCUMENTATION API */}
      {section === "docs" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Documentation et Contrats de la passerelle Partenaire</CardTitle>
            <CardDescription>
              Endpoints sécurisés destinés aux partenaires et applications tierces (<code className="text-xs">/api/partner/v1</code>).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-xs sm:text-sm">
            <div className="rounded-lg border p-3.5 bg-slate-50 space-y-2">
              <div className="font-semibold">1. Authentification par clé API + Contexte utilisateur optionnel</div>
              <p className="text-muted-foreground">
                Fournissez votre clé partenaire dans l'en-tête <code className="bg-muted px-1 rounded">X-API-Key</code>.
                Si une session utilisateur est associée, transmettez aussi <code className="bg-muted px-1 rounded">Authorization: Bearer &lt;JWT_UTILISATEUR&gt;</code> :
                SCODI appliquera automatiquement l'intersection <strong>Application ∩ Utilisateur ∩ SuperAdmin</strong>.
              </p>
            </div>
            <div className="rounded-lg border p-3.5 space-y-2">
              <div className="font-semibold">2. Découvrir le catalogue effectif autorisé</div>
              <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 overflow-x-auto text-xs">
{`curl -s -H "X-API-Key: scodi_live_VOTRE_CLE" \\
  https://syscodi.org/api/partner/v1/catalog`}
              </pre>
            </div>
            <div className="rounded-lg border p-3.5 space-y-2">
              <div className="font-semibold">3. Consulter une ressource filtrée sur 3 niveaux</div>
              <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 overflow-x-auto text-xs">
{`curl -s -H "X-API-Key: scodi_live_VOTRE_CLE" \\
  "https://syscodi.org/api/partner/v1/data/permits?limit=25&offset=0"`}
              </pre>
              <p className="text-muted-foreground text-xs">
                Modules disponibles selon autorisations : <code className="bg-muted px-1 rounded">permits</code>,{" "}
                <code className="bg-muted px-1 rounded">declarations</code>, <code className="bg-muted px-1 rounded">hunters</code>,{" "}
                <code className="bg-muted px-1 rounded">species</code>, <code className="bg-muted px-1 rounded">taxes</code>,{" "}
                <code className="bg-muted px-1 rounded">alerts</code>, <code className="bg-muted px-1 rounded">infractions</code>,{" "}
                <code className="bg-muted px-1 rounded">reboisement</code>, <code className="bg-muted px-1 rounded">territories</code>.
              </p>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/35 p-3.5 space-y-2">
              <div className="font-semibold text-emerald-900">4. Abonnement et renouvellement (Wave / PI-SPI) sur la même clé</div>
              <p className="text-muted-foreground text-xs">
                Si une clé payante est expirée ou en attente de règlement, les appels <code className="bg-muted px-1 rounded">/data/*</code> retournent{" "}
                <code className="bg-muted px-1 rounded">HTTP 402</code> (<code className="bg-muted px-1 rounded">SUBSCRIPTION_EXPIRED</code>,{" "}
                <code className="bg-muted px-1 rounded">SUBSCRIPTION_PAYMENT_REQUIRED</code> ou{" "}
                <code className="bg-muted px-1 rounded">PAYMENT_PENDING_VALIDATION</code> si une preuve est déjà en attente). Dès qu'un paiement est soumis,{" "}
                <code className="bg-muted px-1 rounded">hasPendingPayment: true</code> et <code className="bg-muted px-1 rounded">canSubmitPayment: false</code>{" "}
                verrouillent le repaiement jusqu'à validation ou rejet SuperAdmin :
              </p>
              <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 overflow-x-auto text-xs">
{`# 1) Lire le statut (vérifier hasPendingPayment / canSubmitPayment / uiStatus avant d'afficher le bouton Payer) :
curl -s -H "X-API-Key: scodi_live_VOTRE_CLE" \\
  https://syscodi.org/api/partner/v1/billing/status

# 2) Dès que l'utilisateur paye, soumettre la preuve (réf., compte émetteur et/ou capture) -> passe en "En attente de validation" :
curl -s -X POST -H "X-API-Key: scodi_live_VOTRE_CLE" \\
  -H "Content-Type: application/json" \\
  -d '{"planCode":"quarterly_3m","provider":"wave","transactionRef":"TXN-123456","senderAccount":"771234567"}' \\
  https://syscodi.org/api/partner/v1/billing/proofs`}
              </pre>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 8. CONFIGURATION & SÉCURITÉ */}
      {section === "security" && activePolicy && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Politiques globales et limites de sécurité SuperAdmin</CardTitle>
            <CardDescription>
              Garde-fous globaux appliqués à toutes les clés et applications clientes.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex items-center justify-between p-3.5 rounded-lg border">
                <div>
                  <div className="font-medium text-sm">Mode maintenance API Partenaires</div>
                  <div className="text-xs text-muted-foreground">Suspend temporairement tous les appels <code className="text-[11px]">/api/partner/v1/*</code></div>
                </div>
                <Switch
                  checked={activePolicy.maintenanceMode}
                  onCheckedChange={(v) => setPolicyDraft({ ...activePolicy, maintenanceMode: v })}
                />
              </div>

              <div className="flex items-center justify-between p-3.5 rounded-lg border">
                <div>
                  <div className="font-medium text-sm">Exiger l'intersection utilisateur partout</div>
                  <div className="text-xs text-muted-foreground">Impose un JWT utilisateur valide sur toutes les requêtes partenaires</div>
                </div>
                <Switch
                  checked={activePolicy.enforceUserIntersection}
                  onCheckedChange={(v) => setPolicyDraft({ ...activePolicy, enforceUserIntersection: v })}
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Plafond global (requêtes / minute)</Label>
                <Input
                  type="number"
                  min={10}
                  max={5000}
                  value={activePolicy.globalMaxRateLimitPerMin}
                  onChange={(e) =>
                    setPolicyDraft({
                      ...activePolicy,
                      globalMaxRateLimitPerMin: Number(e.target.value) || 240,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Durée d'expiration par défaut des clés (jours)</Label>
                <Input
                  type="number"
                  min={1}
                  max={3650}
                  value={activePolicy.defaultKeyTtlDays}
                  onChange={(e) =>
                    setPolicyDraft({
                      ...activePolicy,
                      defaultKeyTtlDays: Number(e.target.value) || 90,
                    })
                  }
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-medium">Champs sensibles verrouillés globalement (séparés par des virgules)</Label>
              <Input
                value={activePolicy.globalBlockedFields.join(", ")}
                onChange={(e) =>
                  setPolicyDraft({
                    ...activePolicy,
                    globalBlockedFields: e.target.value
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
              />
              <p className="text-[11px] text-muted-foreground">
                Recommandé : <code className="bg-muted px-1 rounded">password, idNumber, phone, email, address</code>
              </p>
            </div>

            <div className="flex justify-end">
              <Button
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
                disabled={savePolicyMutation.isPending}
                onClick={() => savePolicyMutation.mutate(activePolicy)}
              >
                Enregistrer la politique globale
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Dialog : Créer une application cliente */}
      <Dialog open={createAppOpen} onOpenChange={setCreateAppOpen}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>Nouvelle application cliente</DialogTitle>
            <DialogDescription>
              Enregistrez un partenaire ou une application Web / Mobile pour lui attribuer des clés et permissions à 3 niveaux.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label className="text-xs">Nom de l'application *</Label>
              <Input value={newAppName} onChange={(e) => setNewAppName(e.target.value)} placeholder="Ex: Portail Partenaire DEFCCS" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Type de client</Label>
                <Select value={newAppType} onValueChange={(v: any) => setNewAppType(v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="partner">Partenaire externe</SelectItem>
                    <SelectItem value="web">Application Web</SelectItem>
                    <SelectItem value="android">Application Android</SelectItem>
                    <SelectItem value="ios">Application iOS</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Quota (req/min)</Label>
                <Input type="number" min={10} value={newAppRate} onChange={(e) => setNewAppRate(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Organisation / Partenaire</Label>
              <Input value={newAppOrg} onChange={(e) => setNewAppOrg(e.target.value)} placeholder="Ex: CIRAD / Ministère / Partenaire" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Description / Usage prévu</Label>
              <Textarea value={newAppDesc} onChange={(e) => setNewAppDesc(e.target.value)} rows={2} placeholder="Finalité des échanges de données..." />
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Switch checked={newAppRequireUser} onCheckedChange={setNewAppRequireUser} />
              <Label className="text-xs">Exiger un contexte utilisateur connecté (Bearer JWT)</Label>
            </div>
          </div>
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button variant="outline" onClick={() => setCreateAppOpen(false)}>Annuler</Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              disabled={!newAppName.trim() || createAppMutation.isPending}
              onClick={() => createAppMutation.mutate()}
            >
              Créer et configurer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog : Générer une clé API */}
      <Dialog open={createKeyOpen} onOpenChange={setCreateKeyOpen}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>Générer une clé API</DialogTitle>
            <DialogDescription>
              Le jeton complet ne sera visible qu'une seule fois juste après la génération.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label className="text-xs">Application cliente *</Label>
              <Select value={newKeyAppId} onValueChange={setNewKeyAppId}>
                <SelectTrigger>
                  <SelectValue placeholder="Sélectionner une application" />
                </SelectTrigger>
                <SelectContent>
                  {apps.map((a) => (
                    <SelectItem key={a.id} value={String(a.id)}>{a.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Libellé de la clé</Label>
              <Input value={newKeyLabel} onChange={(e) => setNewKeyLabel(e.target.value)} placeholder="Ex: Clé Production 2026" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Durée de validité</Label>
              <Select value={newKeyTtlDays} onValueChange={setNewKeyTtlDays}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="30">30 jours</SelectItem>
                  <SelectItem value="90">90 jours</SelectItem>
                  <SelectItem value="180">180 jours</SelectItem>
                  <SelectItem value="365">1 an</SelectItem>
                  <SelectItem value="never">Sans expiration</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="rounded-lg border p-3 space-y-2.5 bg-slate-50/60">
              <div className="space-y-1">
                <Label className="text-xs font-medium">Mode de facturation de cette clé</Label>
                <Select value={newKeyBillingMode} onValueChange={(v: any) => setNewKeyBillingMode(v)}>
                  <SelectTrigger className="bg-white">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="exempt">Gratuite (exemptée de paiement)</SelectItem>
                    <SelectItem value="paid">Payante (abonnement Wave / PI-SPI requis)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {newKeyBillingMode === "paid" && (
                <div className="space-y-1">
                  <Label className="text-xs">État initial de l'abonnement</Label>
                  <Select value={newKeySubStatus} onValueChange={(v: any) => setNewKeySubStatus(v)}>
                    <SelectTrigger className="bg-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pending_payment">En attente de paiement (bloqué jusqu'à validation)</SelectItem>
                      <SelectItem value="active">Actif immédiatement (déjà réglé / période d'essai)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
            <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3 space-y-2.5">
              <PartnerAllowedContactsManager
                contacts={newKeyAllowedContacts}
                onChange={setNewKeyAllowedContacts}
              />
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="space-y-0.5">
                  <Label className="text-xs font-medium text-indigo-950">Approbation de chaque nouvel appareil</Label>
                  <p className="text-[10.5px] text-muted-foreground">
                    Exige votre clic sur Telegram ou SuperAdmin lors de la 1re connexion d'un nouveau poste (0 FCFA).
                  </p>
                </div>
                <Switch
                  checked={newKeyRequireDeviceApproval}
                  onCheckedChange={setNewKeyRequireDeviceApproval}
                />
              </div>
            </div>
          </div>
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button variant="outline" onClick={() => setCreateKeyOpen(false)}>Annuler</Button>
            <Button
              className="bg-neutral-900 hover:bg-neutral-800 text-white whitespace-nowrap shrink-0"
              disabled={!newKeyAppId || createKeyMutation.isPending}
              onClick={() => createKeyMutation.mutate()}
            >
              Générer la clé
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog : Affichage UNIQUE de la clé secrète générée */}
      <Dialog open={!!revealedKey} onOpenChange={(o) => !o && setRevealedKey(null)}>
        <DialogContent className="flex flex-col w-[calc(100vw-1.5rem)] max-w-lg max-h-[90dvh] overflow-y-auto overflow-x-hidden p-4 sm:p-6 rounded-2xl">
          <DialogHeader className="min-w-0 pr-6 text-left">
            <DialogTitle className="flex items-center gap-2 text-emerald-700 leading-snug">
              <CheckCircle2 className="h-5 w-5 shrink-0" />
              <span>Clé API prête à transmettre</span>
            </DialogTitle>
            <DialogDescription className="break-words">
              Copiez ou téléchargez en JSON chiffré cette clé pour <strong>{revealedKey?.appName}</strong> ({revealedKey?.label}). Vous pourrez également la retrouver depuis <strong>Durée / Clé</strong>.
            </DialogDescription>
          </DialogHeader>
          {revealedKey && (
            <div className="min-w-0 space-y-4 py-2">
              <div className="p-3 rounded-lg bg-slate-900 text-emerald-300 font-mono text-xs break-all select-all">
                {revealedKey.plaintextKey}
              </div>
              <Button
                variant="outline"
                className="w-full"
                onClick={async () => {
                  await navigator.clipboard.writeText(revealedKey.plaintextKey);
                  setCopiedSecret(true);
                }}
              >
                {copiedSecret ? <Check className="h-4 w-4 mr-2 text-emerald-600" /> : <Copy className="h-4 w-4 mr-2" />}
                {copiedSecret ? "Clé copiée !" : "Copier la clé secrète"}
              </Button>

              <PinExportSection
                inputId="pin-json-export"
                title="Télécharger en JSON chiffré (protégé par code PIN)"
                description="La clé est chiffrée en AES-256-GCM avec votre code PIN : ouvert dans Notepad/Bloc-notes, le fichier reste illisible et inexploitable sans le PIN."
                downloadButtonLabel="Télécharger la clé (.json chiffré)"
                pin={downloadPin}
                onPinChange={(digitsOnly) => {
                  setDownloadPin(digitsOnly);
                  setDownloadPinSaved(false);
                  if (downloadPinError && digitsOnly.length >= 4) {
                    setDownloadPinError("");
                  }
                }}
                showPin={showDownloadPin}
                onToggleShowPin={() => setShowDownloadPin((prev) => !prev)}
                pinError={downloadPinError}
                pinEnabled={downloadPinEnabled}
                onTogglePinEnabled={async (nextEnabled) => {
                  setDownloadPinEnabled(nextEnabled);
                  if (!nextEnabled && revealedKey.keyId) {
                    setDownloadPinSaved(false);
                    await updateKeyPinMutation.mutateAsync({ keyId: revealedKey.keyId, enabled: false });
                  } else if (nextEnabled && /^\d{4,}$/.test(downloadPin.trim()) && revealedKey.keyId) {
                    await updateKeyPinMutation.mutateAsync({ keyId: revealedKey.keyId, enabled: true, pin: downloadPin.trim() });
                    setDownloadPinSaved(true);
                  }
                }}
                onSavePinOnly={async () => {
                  if (!/^\d{4,}$/.test(downloadPin.trim())) {
                    setDownloadPinError("Le code PIN doit contenir uniquement des chiffres (minimum 4 chiffres).");
                    return;
                  }
                  setDownloadPinError("");
                  await updateKeyPinMutation.mutateAsync({ keyId: revealedKey.keyId, enabled: true, pin: downloadPin.trim() });
                  setDownloadPinSaved(true);
                }}
                savingPin={updateKeyPinMutation.isPending}
                pinSavedNotice={downloadPinSaved}
                downloading={isDownloadingEncryptedJson}
                onDownload={handleDownloadEncryptedKeyJson}
              />
            </div>
          )}
          <DialogFooter className="w-full pt-1">
            <Button className="w-full sm:w-auto" onClick={() => setRevealedKey(null)}>Fermer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog : Gérer la durée, copier ou re-télécharger une clé existante */}
      <Dialog open={!!keyToEditExpiry} onOpenChange={(o) => !o && setKeyToEditExpiry(null)}>
        <DialogContent className="flex flex-col w-[calc(100vw-1.5rem)] max-w-lg max-h-[90dvh] overflow-y-auto overflow-x-hidden p-4 sm:p-6 rounded-2xl">
          <DialogHeader className="min-w-0 pr-6 text-left">
            <DialogTitle className="flex items-center gap-2 leading-snug">
              <KeyRound className="h-5 w-5 text-emerald-600 shrink-0" />
              <span className="break-words">Gérer la clé : {keyToEditExpiry?.label}</span>
            </DialogTitle>
            <DialogDescription className="break-words">
              Application <strong>{keyToEditExpiry?.appName}</strong> (<code className="text-xs">{keyToEditExpiry?.keyPrefix}••••••••</code>). Modifiez sa validité ou récupérez la clé pour la copier / re-télécharger.
            </DialogDescription>
          </DialogHeader>

          <div className="min-w-0 space-y-4 py-2">
            {/* Section 1 : Validité & Expiration */}
            <div className="rounded-xl border p-3.5 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <Clock className="h-3.5 w-3.5 text-emerald-600" />
                <span>1. Durée et date d'expiration</span>
              </div>
              <div className="space-y-2">
                <Select value={expiryMode} onValueChange={(v: any) => setExpiryMode(v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="30">+30 jours à partir d'aujourd'hui</SelectItem>
                    <SelectItem value="90">+90 jours à partir d'aujourd'hui</SelectItem>
                    <SelectItem value="180">+180 jours à partir d'aujourd'hui</SelectItem>
                    <SelectItem value="365">+1 an à partir d'aujourd'hui</SelectItem>
                    <SelectItem value="custom">Date et heure précises</SelectItem>
                    <SelectItem value="never">Sans expiration</SelectItem>
                  </SelectContent>
                </Select>
                {expiryMode === "custom" && (
                  <Input
                    type="datetime-local"
                    value={customExpiryDateTime}
                    onChange={(e) => setCustomExpiryDateTime(e.target.value)}
                  />
                )}
              </div>
              <Button
                className="w-full bg-emerald-600 hover:bg-emerald-700 text-white"
                disabled={updateKeyExpiryMutation.isPending || (expiryMode === "custom" && !customExpiryDateTime)}
                onClick={() => {
                  if (!keyToEditExpiry) return;
                  if (expiryMode === "never") {
                    updateKeyExpiryMutation.mutate({ keyId: keyToEditExpiry.id, expiresInDays: null, expiresAt: null });
                  } else if (expiryMode === "custom") {
                    const iso = new Date(customExpiryDateTime).toISOString();
                    updateKeyExpiryMutation.mutate({ keyId: keyToEditExpiry.id, expiresAt: iso });
                  } else {
                    updateKeyExpiryMutation.mutate({ keyId: keyToEditExpiry.id, expiresInDays: Number(expiryMode) });
                  }
                }}
              >
                Enregistrer la durée
              </Button>
            </div>

            {/* Section 1b : Facturation (Payante / Gratuite) */}
            <div className="rounded-xl border border-amber-200 bg-amber-50/35 p-3.5 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                <CreditCard className="h-3.5 w-3.5 text-amber-700" />
                <span>Mode de facturation (Payante / Gratuite)</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-[11px]">Régime de la clé</Label>
                  <Select
                    value={manageBillingMode}
                    onValueChange={(v: "exempt" | "paid") => {
                      setManageBillingMode(v);
                      if (v === "exempt") setManageSubStatus("active");
                    }}
                  >
                    <SelectTrigger className="bg-white h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="exempt">Gratuite (exemptée)</SelectItem>
                      <SelectItem value="paid">Payante (abonnement)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {manageBillingMode === "paid" && (
                  <div className="space-y-1">
                    <Label className="text-[11px]">Statut d'abonnement</Label>
                    <Select value={manageSubStatus} onValueChange={(v: any) => setManageSubStatus(v)}>
                      <SelectTrigger className="bg-white h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="active">Actif</SelectItem>
                        <SelectItem value="pending_payment">En attente paiement</SelectItem>
                        <SelectItem value="expired">Expiré</SelectItem>
                        <SelectItem value="suspended">Suspendu</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                className="w-full bg-white border-amber-300 text-amber-900 hover:bg-amber-100/50"
                disabled={updateKeyBillingMutation.isPending || !keyToEditExpiry}
                onClick={() =>
                  keyToEditExpiry &&
                  updateKeyBillingMutation.mutate({
                    keyId: keyToEditExpiry.id,
                    billingMode: manageBillingMode,
                    subscriptionStatus: manageBillingMode === "exempt" ? "active" : manageSubStatus,
                  })
                }
              >
                Enregistrer le régime de facturation
              </Button>
            </div>

            {/* Section 1c : Identifiants autorisés (contacts partenaires), session unique & appareils */}
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/35 p-3.5 space-y-3">
              <PartnerAllowedContactsManager
                contacts={manageAllowedContacts}
                onChange={setManageAllowedContacts}
                disabled={updateKeyAccessControlMutation.isPending}
              />
              <div className="flex items-center justify-between gap-2 bg-white rounded-lg border p-2.5">
                <div className="space-y-0.5">
                  <Label className="text-xs font-medium">Approbation d'appareil (Telegram / SuperAdmin)</Label>
                  <p className="text-[10.5px] text-muted-foreground">
                    Bloque tout nouveau poste tant que vous n'avez pas cliqué sur « Autoriser ».
                  </p>
                </div>
                <Switch
                  checked={manageRequireDeviceApproval}
                  onCheckedChange={setManageRequireDeviceApproval}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                className="w-full bg-white border-indigo-300 text-indigo-900 hover:bg-indigo-100/50"
                disabled={updateKeyAccessControlMutation.isPending || !keyToEditExpiry}
                onClick={() =>
                  keyToEditExpiry &&
                  updateKeyAccessControlMutation.mutate({
                    keyId: keyToEditExpiry.id,
                    allowedContacts: manageAllowedContacts,
                    requireDeviceApproval: manageRequireDeviceApproval,
                  })
                }
              >
                Enregistrer les contacts et règles d&apos;accès
              </Button>

              {(keyDevicesQuery.data?.sessions?.length ?? 0) > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[11px] font-semibold text-slate-700">Sessions actives</div>
                  <div className="space-y-1">
                    {keyDevicesQuery.data!.sessions.map((s) => (
                      <div key={s.phoneNormalized} className="flex items-center justify-between gap-2 rounded-lg border bg-white px-2.5 py-1.5 text-[11px]">
                        <div className="min-w-0">
                          <div className="font-mono font-semibold text-slate-900">{s.phoneNormalized}</div>
                          <div className="text-[10px] text-muted-foreground truncate">
                            {s.deviceLabel || "Poste"} · IP {s.ipAddress || "?"} · {formatDateTime(s.lastSeenAt)}
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-[11px] text-red-600 border-red-200 hover:bg-red-50 shrink-0"
                          disabled={revokePhoneSessionMutation.isPending}
                          onClick={() =>
                            keyToEditExpiry &&
                            revokePhoneSessionMutation.mutate({
                              keyId: keyToEditExpiry.id,
                              phoneNormalized: s.phoneNormalized,
                            })
                          }
                        >
                          Déconnecter
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(keyDevicesQuery.data?.devices?.length ?? 0) > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[11px] font-semibold text-slate-700">Appareils enregistrés</div>
                  <div className="space-y-1">
                    {keyDevicesQuery.data!.devices.map((d) => (
                      <div key={d.id} className="flex items-center justify-between gap-2 rounded-lg border bg-white px-2.5 py-1.5 text-[11px]">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-semibold text-slate-900">{d.phoneNormalized}</span>
                            <Badge
                              variant={d.status === "approved" ? "default" : d.status === "blocked" ? "destructive" : "secondary"}
                              className={d.status === "approved" ? "bg-emerald-600 text-[10px] px-1.5 py-0" : "text-[10px] px-1.5 py-0"}
                            >
                              {d.status === "approved" ? "Autorisé" : d.status === "blocked" ? "Bloqué" : "En attente"}
                            </Badge>
                          </div>
                          <div className="text-[10px] text-muted-foreground truncate">
                            {d.deviceLabel} · IP {d.ipAddress || "?"}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {d.status !== "approved" && (
                            <Button
                              type="button"
                              size="sm"
                              className="h-7 px-2 text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white"
                              disabled={updateDeviceStatusMutation.isPending}
                              onClick={() => updateDeviceStatusMutation.mutate({ deviceId: d.id, status: "approved" })}
                            >
                              Autoriser
                            </Button>
                          )}
                          {d.status !== "blocked" && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-[11px] text-red-600 border-red-200 hover:bg-red-50"
                              disabled={updateDeviceStatusMutation.isPending}
                              onClick={() => updateDeviceStatusMutation.mutate({ deviceId: d.id, status: "blocked" })}
                            >
                              Bloquer
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Section 2 : Copier ou Re-télécharger la clé */}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/35 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
                  <Lock className="h-3.5 w-3.5 text-emerald-700" />
                  <span>2. Copier ou re-télécharger la clé</span>
                </div>
                {!manageSecretState.plaintextKey && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={manageSecretState.loading || !keyToEditExpiry}
                    onClick={() => keyToEditExpiry && handleLoadKeySecretForManage(keyToEditExpiry)}
                  >
                    <Eye className="h-3.5 w-3.5 mr-1.5" />
                    {manageSecretState.loading ? "Déchiffrement..." : "Afficher la clé"}
                  </Button>
                )}
              </div>

              {manageSecretState.plaintextKey ? (
                <div className="space-y-3">
                  <div className="p-2.5 rounded-lg bg-slate-900 text-emerald-300 font-mono text-xs break-all select-all">
                    {manageSecretState.plaintextKey}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full bg-white"
                    onClick={async () => {
                      if (!manageSecretState.plaintextKey) return;
                      await navigator.clipboard.writeText(manageSecretState.plaintextKey);
                      setManageSecretState((prev) => ({ ...prev, copied: true }));
                    }}
                  >
                    {manageSecretState.copied ? <Check className="h-4 w-4 mr-2 text-emerald-600" /> : <Copy className="h-4 w-4 mr-2" />}
                    {manageSecretState.copied ? "Clé copiée !" : "Copier la clé secrète"}
                  </Button>

                  <PinExportSection
                    inputId="pin-json-manage"
                    title="Re-télécharger en JSON chiffré (protégé par code PIN)"
                    downloadButtonLabel="Re-télécharger la clé (.json chiffré)"
                    pin={manageSecretState.pin}
                    onPinChange={(digitsOnly) => {
                      setManageSecretState((prev) => ({
                        ...prev,
                        pin: digitsOnly,
                        pinSavedNotice: false,
                        pinError: digitsOnly.length >= 4 ? "" : prev.pinError,
                      }));
                    }}
                    showPin={manageSecretState.showPin}
                    onToggleShowPin={() =>
                      setManageSecretState((prev) => ({ ...prev, showPin: !prev.showPin }))
                    }
                    pinError={manageSecretState.pinError}
                    pinEnabled={manageSecretState.pinEnabled}
                    onTogglePinEnabled={async (nextEnabled) => {
                      if (!keyToEditExpiry) return;
                      if (!nextEnabled) {
                        setManageSecretState((prev) => ({
                          ...prev,
                          pinEnabled: false,
                          pinSavedNotice: false,
                          pinError: "",
                        }));
                        await updateKeyPinMutation.mutateAsync({ keyId: keyToEditExpiry.id, enabled: false });
                      } else {
                        if (!/^\d{4,}$/.test(manageSecretState.pin.trim())) {
                          setManageSecretState((prev) => ({
                            ...prev,
                            pinEnabled: true,
                            pinError: "Saisissez un code PIN d'au moins 4 chiffres puis cliquez sur Enregistrer le PIN.",
                          }));
                          return;
                        }
                        setManageSecretState((prev) => ({ ...prev, pinEnabled: true, pinError: "" }));
                        await updateKeyPinMutation.mutateAsync({
                          keyId: keyToEditExpiry.id,
                          enabled: true,
                          pin: manageSecretState.pin.trim(),
                        });
                        setManageSecretState((prev) => ({ ...prev, pinSavedNotice: true }));
                      }
                    }}
                    onSavePinOnly={async () => {
                      if (!keyToEditExpiry) return;
                      if (!/^\d{4,}$/.test(manageSecretState.pin.trim())) {
                        setManageSecretState((prev) => ({
                          ...prev,
                          pinError: "Le code PIN doit contenir uniquement des chiffres (minimum 4 chiffres).",
                        }));
                        return;
                      }
                      setManageSecretState((prev) => ({ ...prev, pinError: "" }));
                      await updateKeyPinMutation.mutateAsync({
                        keyId: keyToEditExpiry.id,
                        enabled: true,
                        pin: manageSecretState.pin.trim(),
                      });
                      setManageSecretState((prev) => ({ ...prev, pinEnabled: true, pinSavedNotice: true }));
                    }}
                    savingPin={updateKeyPinMutation.isPending}
                    pinSavedNotice={manageSecretState.pinSavedNotice}
                    downloading={manageSecretState.downloading}
                    onDownload={handleDownloadManagedKeyJson}
                  />
                </div>
              ) : manageSecretState.reason ? (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                  {manageSecretState.reason}
                </p>
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  Cliquez sur « Afficher la clé » pour déchiffrer la clé depuis le coffre sécurisé, la copier ou la re-télécharger protégée par un code PIN.
                </p>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setKeyToEditExpiry(null)}>Fermer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog : Confirmer la suppression d'une clé révoquée */}
      <Dialog open={!!keyToDelete} onOpenChange={(o) => !o && setKeyToDelete(null)}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <Trash2 className="h-5 w-5" />
              Supprimer la clé révoquée ?
            </DialogTitle>
            <DialogDescription>
              La clé révoquée <strong>{keyToDelete?.label}</strong> (<code className="text-xs">{keyToDelete?.keyPrefix}••••••••</code>) sera supprimée de la liste. L'historique d'audit reste conservé dans le journal des accès.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button variant="outline" onClick={() => setKeyToDelete(null)}>Annuler</Button>
            <Button
              variant="destructive"
              disabled={deleteRevokedKeyMutation.isPending}
              onClick={() => keyToDelete && deleteRevokedKeyMutation.mutate(keyToDelete.id)}
            >
              Supprimer définitivement
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Grande fenêtre modale : Configuration dynamique des Tables & Champs d'un domaine */}
      <Dialog open={Boolean(catalogModalDomain)} onOpenChange={(o) => !o && setCatalogModalDomain(null)}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-5xl max-h-[88vh] flex flex-col p-0 overflow-hidden rounded-2xl">
          <DialogHeader className="p-4 sm:p-5 border-b bg-slate-50/70 shrink-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pr-6">
              <div className="min-w-0">
                <DialogTitle className="flex flex-wrap items-center gap-2 text-base">
                  <Database className="h-4 w-4 text-emerald-700 shrink-0" />
                  <span>Gouvernance du catalogue - {catalogModalDomain?.label}</span>
                  <Badge variant="outline" className="font-mono text-xs bg-emerald-50 text-emerald-800 border-emerald-200">
                    {catalogModalDomain?.code}
                  </Badge>
                </DialogTitle>
                <DialogDescription className="text-xs mt-1">
                  Cochez les tables PostgreSQL à exposer dans le catalogue de ce domaine, choisissez les colonnes exactes et verrouillez les champs sensibles (cadenas rouge).
                </DialogDescription>
              </div>
              <Badge variant="secondary" className="self-start sm:self-center whitespace-nowrap shrink-0">
                {effectiveModalTables.filter((t) => t.enabled).length} table(s) active(s)
              </Badge>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-3">
              <div className="relative flex-1 min-w-0">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={catalogTableSearch}
                  onChange={(e) => setCatalogTableSearch(e.target.value)}
                  placeholder="Rechercher une table ou une colonne..."
                  className="pl-9 h-9 bg-white text-sm"
                />
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant={!catalogShowAllDbTables ? "default" : "outline"}
                  onClick={() => setCatalogShowAllDbTables(false)}
                  className="h-9 text-xs whitespace-nowrap shrink-0"
                >
                  Tables du domaine
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={catalogShowAllDbTables ? "default" : "outline"}
                  onClick={() => setCatalogShowAllDbTables(true)}
                  className="h-9 text-xs whitespace-nowrap shrink-0"
                >
                  Toutes les tables ({effectiveModalTables.length})
                </Button>
              </div>
            </div>
          </DialogHeader>

          <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3 bg-white">
            {dbSchemaQuery.isLoading ? (
              <div className="py-12 text-center text-sm text-muted-foreground">
                Inspection du schéma PostgreSQL en cours...
              </div>
            ) : filteredModalTables.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <p className="text-sm text-muted-foreground">
                  Aucune table ne correspond à ce filtre.
                </p>
                {!catalogShowAllDbTables && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setCatalogShowAllDbTables(true)}
                  >
                    Afficher toutes les tables PostgreSQL
                  </Button>
                )}
              </div>
            ) : (
              filteredModalTables.map((tbl) => {
                const enabledFieldsCount = tbl.fields.filter((f) => f.enabled).length;
                const sensitiveFieldsCount = tbl.fields.filter((f) => f.enabled && f.sensitive).length;
                const colsExpanded =
                  expandedModalTables[tbl.tableName] !== undefined
                    ? expandedModalTables[tbl.tableName]
                    : tbl.enabled;

                return (
                  <div
                    key={tbl.tableName}
                    className={`rounded-xl border transition-colors ${
                      tbl.enabled ? "border-emerald-300 bg-emerald-50/20" : "border-slate-200 bg-white"
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3.5">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Checkbox
                          checked={tbl.enabled}
                          onCheckedChange={(checked) => {
                            const nextEnabled = Boolean(checked);
                            updateModalTableDraft(tbl.tableName, (cur) => ({
                              ...cur,
                              enabled: nextEnabled,
                              fields: nextEnabled && cur.fields.every((f) => !f.enabled)
                                ? cur.fields.map((f) => ({ ...f, enabled: !f.sensitive }))
                                : cur.fields,
                            }));
                            if (nextEnabled) {
                              setExpandedModalTables((prev) => ({ ...prev, [tbl.tableName]: true }));
                            }
                          }}
                          className="mt-1"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-sm text-slate-900">{tbl.label}</span>
                            <code className="text-xs bg-slate-100 px-2 py-0.5 rounded font-mono text-slate-700">
                              {tbl.tableName}
                            </code>
                            <Badge variant="outline" className="text-[10px]">
                              {tbl.suggestedDomain}
                            </Badge>
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">
                            {tbl.enabled
                              ? `${enabledFieldsCount} / ${tbl.fields.length} colonne(s) exposée(s)${sensitiveFieldsCount > 0 ? ` • ${sensitiveFieldsCount} sensible(s)` : ""}`
                              : `${tbl.fields.length} colonne(s) disponible(s) - non incluse dans le catalogue`}
                          </div>
                        </div>
                      </div>

                      {tbl.enabled && (
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0 pl-6 sm:pl-0">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              updateModalTableDraft(tbl.tableName, (cur) => ({
                                ...cur,
                                fields: cur.fields.map((f) => ({ ...f, enabled: true })),
                              }))
                            }
                            className="h-7 px-2 text-[11px] whitespace-nowrap"
                          >
                            Tout cocher
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              updateModalTableDraft(tbl.tableName, (cur) => ({
                                ...cur,
                                fields: cur.fields.map((f) => ({ ...f, enabled: !f.sensitive })),
                              }))
                            }
                            className="h-7 px-2 text-[11px] whitespace-nowrap"
                          >
                            Non sensibles
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setExpandedModalTables((prev) => ({ ...prev, [tbl.tableName]: !colsExpanded }))
                            }
                            className="h-7 px-2 text-[11px] whitespace-nowrap"
                          >
                            {colsExpanded ? (
                              <>
                                <ChevronDown className="h-3.5 w-3.5 mr-1" /> Masquer colonnes
                              </>
                            ) : (
                              <>
                                <ChevronRight className="h-3.5 w-3.5 mr-1" /> Colonnes ({tbl.fields.length})
                              </>
                            )}
                          </Button>
                        </div>
                      )}
                    </div>

                    {tbl.enabled && colsExpanded && (
                      <div className="border-t bg-white p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {tbl.fields.map((field) => (
                          <div
                            key={field.column}
                            className={`flex items-center justify-between gap-2 p-2 rounded-lg border text-xs ${
                              !field.enabled
                                ? "bg-slate-50/50 border-slate-200/70 opacity-65"
                                : field.sensitive
                                ? "bg-red-50/70 border-red-200 text-red-900"
                                : "bg-emerald-50/40 border-emerald-200 text-slate-800"
                            }`}
                          >
                            <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                              <Checkbox
                                checked={field.enabled}
                                onCheckedChange={(checked) =>
                                  updateModalTableDraft(tbl.tableName, (cur) => ({
                                    ...cur,
                                    fields: cur.fields.map((f) =>
                                      f.column === field.column ? { ...f, enabled: Boolean(checked) } : f
                                    ),
                                  }))
                                }
                              />
                              <span className="truncate">
                                <span className="font-mono font-medium">{field.column}</span>{" "}
                                <span className="text-[10px] text-muted-foreground">({field.label})</span>
                              </span>
                            </label>
                            <button
                              type="button"
                              title={
                                field.sensitive
                                  ? "Champ marqué sensible (bloqué par défaut) - cliquer pour le rendre standard"
                                  : "Marquer ce champ comme sensible (protégé par cadenas)"
                              }
                              onClick={() =>
                                updateModalTableDraft(tbl.tableName, (cur) => ({
                                  ...cur,
                                  fields: cur.fields.map((f) =>
                                    f.column === field.column ? { ...f, sensitive: !f.sensitive } : f
                                  ),
                                }))
                              }
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium border shrink-0 transition-colors ${
                                field.sensitive
                                  ? "bg-red-100 text-red-700 border-red-300 hover:bg-red-200"
                                  : "bg-white text-slate-500 border-slate-200 hover:bg-slate-100"
                              }`}
                            >
                              <Lock className="h-3 w-3 shrink-0" />
                              {field.sensitive ? "Sensible" : "Standard"}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <DialogFooter className="p-4 border-t bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
            <p className="text-[11px] text-muted-foreground">
              Sécurité : les tables système (utilisateurs, sessions, clés API, OTP) et colonnes secrètes sont exclues automatiquement côté serveur.
            </p>
            <div className="flex items-center justify-end gap-2 shrink-0">
              <Button type="button" variant="outline" onClick={() => setCatalogModalDomain(null)}>
                Annuler
              </Button>
              <Button
                type="button"
                disabled={saveDomainCatalogMutation.isPending || dbSchemaQuery.isLoading}
                onClick={handleSaveCatalogModal}
                className="bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap"
              >
                {saveDomainCatalogMutation.isPending ? "Enregistrement..." : "Enregistrer le catalogue"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale confirmation : suppression application partenaire */}
      <Dialog open={!!appToDelete} onOpenChange={(o) => !o && setAppToDelete(null)}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-red-600">Supprimer l'application partenaire</DialogTitle>
            <DialogDescription>
              Confirmez-vous la suppression définitive de <strong>{appToDelete?.name}</strong> ainsi que de toutes ses clés API associées ? Cette action est irréversible.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button type="button" variant="outline" onClick={() => setAppToDelete(null)}>
              Annuler
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteAppMutation.isPending}
              onClick={() => {
                if (!appToDelete) return;
                deleteAppMutation.mutate(appToDelete.id);
                setAppToDelete(null);
              }}
            >
              Supprimer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale confirmation : révocation immédiate clé API active */}
      <Dialog open={!!keyToRevoke} onOpenChange={(o) => !o && setKeyToRevoke(null)}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-red-600">Révoquer cette clé API</DialogTitle>
            <DialogDescription>
              La clé <strong>{keyToRevoke?.label}</strong> ({keyToRevoke?.keyPrefix}...) sera immédiatement bloquée et toutes ses sessions actives seront fermées.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button type="button" variant="outline" onClick={() => setKeyToRevoke(null)}>
              Annuler
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={revokeKeyMutation.isPending}
              onClick={() => {
                if (!keyToRevoke) return;
                revokeKeyMutation.mutate(keyToRevoke.id);
                setKeyToRevoke(null);
              }}
            >
              Révoquer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
