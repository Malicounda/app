import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest } from "@/lib/queryClient";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import {
  AlertCircle,
  AlertTriangle,
  Banknote,
  Calendar,
  Clock,
  Download,
  Edit,
  Eye,
  FileText,
  LogOut,
  PenTool,
  Search,
  Send,
  ShieldAlert,
  Trash,
  Upload,
  User,
  UserIcon,
} from "lucide-react";

interface HistoryEvent {
  id: number;
  operation: string;
  entityType: string;
  entityId: number;
  details: string;
  userId: number | null;
  createdAt: string;
  userName?: string | null;
  userRegion?: string | null;
  userDepartement?: string | null;
  actorName?: string | null;
  actorUsername?: string | null;
  actorRole?: string | null;
  actorServiceLocation?: string | null;
  actorRoleLabel?: string | null;
  actorRegion?: string | null;
  actorDepartement?: string | null;
  actorArrondissement?: string | null;
  actorCommune?: string | null;
  targetName?: string | null;
}

interface HuntingDeclarationEvent {
  key: string;
  source: "activity" | "declaration";
  activityNumber?: string | null;
  huntingDate: string;
  createdAt: string;
  speciesName?: string | null;
  scientificName?: string | null;
  sex?: string | null;
  quantity?: number | null;
  permitNumber?: string | null;
  permitType?: string | null;
  permitCategory?: string | null;
  hunterName?: string | null;
  hunterCategory?: string | null;
  hunterNationality?: string | null;
  guideName?: string | null;
  declarantRole?: string | null;
  region?: string | null;
  departement?: string | null;
  arrondissement?: string | null;
  commune?: string | null;
  location?: string | null;
  lat?: string | number | null;
  lon?: string | number | null;
  status?: string | null;
}

const DOMAIN_LABELS: Record<string, string> = {
  CHASSE: "Chasse",
  REBOISEMENT: "Reboisement",
  "PRODUITS FORESTIERS": "Produits Forestiers",
  ALERTE: "Alerte",
};

/** Normalise la casse et supprime les accents (ex: "Thiès", "thies", "THIES" -> "thies") */
function normalizeSearchText(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function formatHunterCategoryLabel(category?: string | null): string {
  const norm = normalizeSearchText(category);
  if (!norm) return "Chasseur";
  if (norm.includes("touriste")) return "Touriste";
  if (norm.includes("resident")) return "Résident";
  if (norm.includes("coutumier")) return "Coutumier";
  if (norm.includes("amodiataire")) return "Amodiataire";
  return String(category).trim();
}

function getHunterCategoryBadgeClass(category?: string | null): string {
  const norm = normalizeSearchText(category);
  if (norm.includes("touriste")) return "bg-sky-100 text-sky-800 border-sky-200";
  if (norm.includes("coutumier")) return "bg-amber-100 text-amber-800 border-amber-200";
  if (norm.includes("amodiataire")) return "bg-purple-100 text-purple-800 border-purple-200";
  if (norm.includes("resident")) return "bg-emerald-100 text-emerald-800 border-emerald-200";
  return "bg-slate-100 text-slate-800 border-slate-200";
}

function getRoleDisplayLabel(event: HistoryEvent): string | null {
  if (event.actorRoleLabel && event.actorRoleLabel.trim()) {
    return event.actorRoleLabel.trim();
  }
  const role = String(event.actorRole || "").toLowerCase();
  const serviceLoc = String(event.actorServiceLocation || "").trim();

  if (role === "admin") return "Administrateur";
  if (role === "agent") return serviceLoc || "Agent Régional (IREF)";
  if (role === "sub-agent") return serviceLoc || "Agent Secteur";
  if (role === "hunting-guide") return "Guide de chasse";
  if (role === "hunter") return "Chasseur";
  return null;
}

function getActorDisplayName(event: HistoryEvent): string {
  const direct = (event.actorName || event.userName || "").trim();
  if (direct) return direct;

  if (event.actorUsername && event.actorUsername.trim()) {
    return event.actorUsername.trim();
  }

  const raw = String(event.details || "");
  const match = raw.match(/Utilisateur\s*:\s*([^\s\u2014\-,]+)/i);
  if (match?.[1] && match[1].toLowerCase() !== "inconnu") {
    return match[1];
  }

  return "Système";
}

function getActorAffectation(event: HistoryEvent): string | null {
  const parts = [
    event.actorRegion || event.userRegion,
    event.actorDepartement || event.userDepartement,
    event.actorArrondissement,
  ]
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter(Boolean);

  if (parts.length === 0) return null;
  // Dédupliquer si région == département
  return Array.from(new Set(parts)).join(" • ");
}

function formatCleanDetails(event: HistoryEvent): string {
  const raw = String(event.details || "").trim();
  if (!raw) return "-";

  const target = event.targetName?.trim();
  let cleaned = raw;

  if (event.operation === "complete_hunter_profile") {
    return target ? `Profil chasseur complété - ${target}` : "Profil chasseur complété";
  }

  if (target) {
    cleaned = cleaned
      .replace(/(utilisateur\s+)(?:ID\s*:?\s*)\d+/gi, `$1${target}`)
      .replace(/(chasseur[^\d]{0,30})(?:ID\s*:?\s*)\d+/gi, `$1${target}`)
      .replace(/(permis[^\d]{0,30})(?:ID\s*:?\s*)\d+/gi, `$1${target}`);
  }

  // Supprimer toute mention résiduelle d'ID technique de table (ex: "(ID: 123)", "ID: 123", "ID 123")
  cleaned = cleaned
    .replace(/,\s*chasseur\s*(?:ID\s*:?\s*\d+)?/gi, "")
    .replace(/\s*\(?\s*\bID\s*:\s*\d+\s*\)?/gi, "")
    .replace(/\b(utilisateur|chasseur|agent|permis)\s+ID\s+\d+\b/gi, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();

  return cleaned || "-";
}

export default function History() {
  const { user } = useAuth();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedOperation, setSelectedOperation] = useState<string>("");
  const [selectedEntityType, setSelectedEntityType] = useState<string>("");
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [selectedHunterCategory, setSelectedHunterCategory] = useState<string>("all");
  const [currentTab, setCurrentTab] = useState("all");
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  const activeDomainCode = (() => {
    try {
      const d = (localStorage.getItem("domain") || "").toUpperCase().trim();
      return d && d !== "SYSTEM" ? d : "";
    } catch {
      return "";
    }
  })();

  const activeDomainLabel = DOMAIN_LABELS[activeDomainCode] || activeDomainCode || "Domaine";

  // Onglets pertinents selon le rôle et le domaine (pas d'onglet "Utilisateurs" ni "Alertes" pour Admin/Agent Chasse)
  const tabsConfig = (() => {
    if (user?.isSuperAdmin) {
      return [
        { value: "all", label: "Tout" },
        { value: "login", label: "Connexions" },
        { value: "hunter", label: "Chasseurs" },
        { value: "permit", label: "Permis" },
        { value: "tax", label: "Taxes" },
        { value: "declarations", label: "Déclarations d'abattage" },
        { value: "alert", label: "Alertes" },
        { value: "user", label: "Utilisateurs" },
      ];
    }
    if (activeDomainCode === "REBOISEMENT") {
      return [
        { value: "all", label: "Tout" },
        { value: "login", label: "Connexions" },
        { value: "reboisement", label: "Reboisement" },
      ];
    }
    if (activeDomainCode === "ALERTE") {
      return [
        { value: "all", label: "Tout" },
        { value: "login", label: "Connexions" },
        { value: "alert", label: "Alertes" },
      ];
    }
    return [
      { value: "all", label: "Tout" },
      { value: "login", label: "Connexions" },
      { value: "hunter", label: "Chasseurs" },
      { value: "permit", label: "Permis" },
      { value: "tax", label: "Taxes" },
      { value: "declarations", label: "Déclarations d'abattage" },
    ];
  })();

  const isDeclarationsTab = currentTab === "declarations";

  const { data: systemHistory = [], isLoading: isHistoryLoading } = useQuery<HistoryEvent[]>({
    queryKey: ["/api/history", user?.id, user?.role, user?.region, user?.departement, activeDomainCode, currentTab],
    queryFn: async () => {
      const response: any = await apiRequest({
        url: `/api/history?tab=${encodeURIComponent(currentTab)}`,
        method: "GET",
      });
      return Array.isArray(response) ? response : response?.data || [];
    },
    enabled: !!user && !isDeclarationsTab,
    staleTime: 1000 * 60 * 2,
  });

  const { data: declarationsHistory = [], isLoading: isDeclarationsLoading } = useQuery<HuntingDeclarationEvent[]>({
    queryKey: ["/api/history/hunting-declarations", user?.id, user?.role, user?.region, user?.departement, activeDomainCode],
    queryFn: async () => {
      const response: any = await apiRequest({
        url: "/api/history/hunting-declarations",
        method: "GET",
      });
      return Array.isArray(response) ? response : response?.data || [];
    },
    enabled: !!user && isDeclarationsTab,
    staleTime: 1000 * 60 * 2,
  });

  // Titre et sous-titre dynamiques selon le rôle et le niveau de périmètre
  const headerInfo = (() => {
    if (user?.isSuperAdmin) {
      return {
        title: "Historique Global du Système",
        subtitle: "Journal des activités de l'ensemble de la plateforme",
      };
    }
    const role = String(user?.role || "").toLowerCase();
    if (role === "admin") {
      return {
        title: `Historique - ${activeDomainLabel}`,
        subtitle: `Journal des opérations du domaine ${activeDomainLabel} (périmètre national)`,
      };
    }
    if (role === "agent") {
      return {
        title: "Historique Régional",
        subtitle: user?.region
          ? `Région : ${user.region} - Activités de votre région et de vos secteurs`
          : "Activités de votre région et de vos secteurs",
      };
    }
    if (role === "sub-agent") {
      const loc = String((user as any)?.serviceLocation || user?.roleMetierLabel || "").toLowerCase();
      const isSousSecteur = loc.includes("sous-secteur") || loc.includes("sous secteur");
      const zone = (user as any)?.arrondissement || user?.departement || user?.region;
      return {
        title: isSousSecteur ? "Historique Sous-Secteur" : "Historique Secteur",
        subtitle: zone
          ? `${isSousSecteur ? "Sous-secteur" : "Secteur"} : ${zone}`
          : "Activités de votre périmètre d'affectation",
      };
    }
    return {
      title: `Historique - ${activeDomainLabel}`,
      subtitle: "Journal des activités",
    };
  })();

  const uniqueOperations = Array.from(
    new Set((systemHistory as HistoryEvent[]).map((event) => event.operation).filter(Boolean))
  );

  const uniqueEntityTypes = Array.from(
    new Set((systemHistory as HistoryEvent[]).map((event) => event.entityType).filter(Boolean))
  );

  const filteredHistory = (systemHistory as HistoryEvent[]).filter((event) => {
    if (selectedOperation && selectedOperation !== "all" && event.operation !== selectedOperation) {
      return false;
    }

    if (selectedEntityType && selectedEntityType !== "all" && event.entityType !== selectedEntityType) {
      return false;
    }

    if (selectedDate) {
      const eventDate = new Date(event.createdAt).toISOString().split("T")[0];
      if (eventDate !== selectedDate) {
        return false;
      }
    }

    if (searchQuery) {
      const query = normalizeSearchText(searchQuery);
      const searchable = normalizeSearchText([
        formatCleanDetails(event),
        getActorDisplayName(event),
        getRoleDisplayLabel(event),
        getActorAffectation(event),
        event.operation,
        getOperationName(event.operation),
        event.entityType,
        getEntityTypeName(event.entityType),
      ].filter(Boolean).join(" "));
      if (!searchable.includes(query)) return false;
    }

    if (currentTab !== "all") {
      if (currentTab === "login") {
        return (
          event.entityType === "auth" ||
          ["login", "logout", "session_expired", "login_failed"].includes(event.operation)
        );
      }
      if (currentTab === "hunter") {
        return (
          event.entityType === "hunter" ||
          (event.entityType === "user" && event.operation === "complete_hunter_profile")
        );
      }
      if (currentTab === "tax") {
        return (
          ["tax", "revenue", "payment"].includes(event.entityType) ||
          ["payment", "renew"].includes(event.operation)
        );
      }
      if (currentTab === "alert") {
        return event.entityType === "alert" || event.operation === "alert";
      }
      if (currentTab === "user") {
        return ["user", "hunter", "agent"].includes(event.entityType);
      }
      return event.entityType === currentTab;
    }

    return true;
  });

  const filteredDeclarations = (declarationsHistory || []).filter((decl) => {
    if (selectedHunterCategory && selectedHunterCategory !== "all") {
      const catNorm = normalizeSearchText(decl.hunterCategory);
      if (!catNorm.includes(normalizeSearchText(selectedHunterCategory))) {
        return false;
      }
    }

    if (selectedDate) {
      const dateVal = decl.huntingDate || decl.createdAt;
      if (!dateVal) return false;
      const eventDate = new Date(dateVal).toISOString().split("T")[0];
      if (eventDate !== selectedDate) return false;
    }

    if (searchQuery) {
      const query = normalizeSearchText(searchQuery);
      const searchable = normalizeSearchText([
        decl.speciesName,
        decl.scientificName,
        decl.sex,
        decl.hunterName,
        decl.hunterCategory,
        formatHunterCategoryLabel(decl.hunterCategory),
        decl.hunterNationality,
        decl.guideName,
        decl.declarantRole,
        decl.permitNumber,
        decl.permitType,
        decl.permitCategory,
        decl.activityNumber,
        decl.region,
        decl.departement,
        decl.arrondissement,
        decl.commune,
        decl.location,
        decl.status,
      ].filter(Boolean).join(" "));
      if (!searchable.includes(query)) return false;
    }

    return true;
  });

  const sortedDeclarations = [...filteredDeclarations].sort(
    (a, b) => new Date(b.huntingDate || b.createdAt).getTime() - new Date(a.huntingDate || a.createdAt).getTime()
  );

  const sortedHistory = [...filteredHistory].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  const activeListLength = isDeclarationsTab ? sortedDeclarations.length : sortedHistory.length;
  const totalPages = Math.max(1, Math.ceil(activeListLength / itemsPerPage));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * itemsPerPage;
  const endIndex = Math.min(startIndex + itemsPerPage, activeListLength);
  const paginatedHistory = sortedHistory.slice(startIndex, endIndex);
  const paginatedDeclarations = sortedDeclarations.slice(startIndex, endIndex);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedOperation, selectedEntityType, selectedDate, selectedHunterCategory, currentTab]);

  const getEntityTypeColor = (entityType: string) => {
    switch (entityType) {
      case "permit":
        return "bg-blue-100 text-blue-800";
      case "user":
        return "bg-purple-100 text-purple-800";
      case "agent":
        return "bg-violet-100 text-violet-800";
      case "hunter":
        return "bg-amber-100 text-amber-800";
      case "auth":
        return "bg-slate-100 text-slate-800";
      case "system":
        return "bg-gray-100 text-gray-800";
      case "revenue":
      case "tax":
      case "payment":
        return "bg-green-100 text-green-800";
      case "alert":
        return "bg-orange-100 text-orange-800";
      case "reboisement":
        return "bg-teal-100 text-teal-800";
      default:
        return "bg-gray-100 text-gray-800";
    }
  };

  const getOperationIcon = (operation: string) => {
    switch (operation) {
      case "create":
      case "create_hunter":
        return <PenTool className="h-4 w-4 text-green-600" />;
      case "update":
      case "complete_hunter_profile":
        return <Edit className="h-4 w-4 text-blue-600" />;
      case "delete":
      case "delete_all":
      case "batch_delete":
        return <Trash className="h-4 w-4 text-red-600" />;
      case "login":
        return <User className="h-4 w-4 text-purple-600" />;
      case "logout":
      case "session_expired":
        return <LogOut className="h-4 w-4 text-slate-600" />;
      case "login_failed":
      case "error":
        return <AlertCircle className="h-4 w-4 text-red-600" />;
      case "view":
        return <Eye className="h-4 w-4 text-gray-600" />;
      case "download":
        return <Download className="h-4 w-4 text-blue-800" />;
      case "upload":
        return <Upload className="h-4 w-4 text-blue-600" />;
      case "sms_notification":
      case "send":
        return <Send className="h-4 w-4 text-amber-600" />;
      case "payment":
      case "renew":
        return <Banknote className="h-4 w-4 text-green-600" />;
      case "alert":
        return <AlertTriangle className="h-4 w-4 text-amber-600" />;
      case "suspend":
      case "suspend_profile":
      case "activate":
      case "activate_profile":
        return <ShieldAlert className="h-4 w-4 text-amber-600" />;
      default:
        return <FileText className="h-4 w-4 text-gray-600" />;
    }
  };

  const getOperationName = (operation: string) => {
    switch (operation) {
      case "create":
        return "Création";
      case "create_hunter":
        return "Création chasseur";
      case "update":
        return "Modification";
      case "complete_hunter_profile":
        return "Complétion profil";
      case "delete":
        return "Suppression";
      case "delete_all":
      case "batch_delete":
        return "Suppression groupée";
      case "login":
        return "Connexion";
      case "logout":
        return "Déconnexion";
      case "session_expired":
        return "Session expirée";
      case "login_failed":
        return "Échec de connexion";
      case "view":
        return "Consultation";
      case "download":
        return "Téléchargement";
      case "upload":
        return "Importation";
      case "send":
        return "Envoi";
      case "sms_notification":
        return "Notification SMS";
      case "payment":
        return "Paiement";
      case "renew":
        return "Renouvellement";
      case "activate":
      case "activate_profile":
      case "reactivate":
        return "Activation";
      case "suspend":
      case "suspend_profile":
        return "Suspension";
      case "validate_dossier":
        return "Validation dossier";
      case "invalidate_dossier":
        return "Invalidation pièce(s)";
      case "alert":
        return "Alerte";
      case "error":
        return "Erreur";
      default:
        return operation;
    }
  };

  const getEntityTypeName = (entityType: string) => {
    switch (entityType) {
      case "permit":
        return "Permis";
      case "user":
        return "Utilisateur";
      case "agent":
        return "Agent";
      case "hunter":
        return "Chasseur";
      case "auth":
        return "Authentification";
      case "system":
        return "Système";
      case "revenue":
        return "Finance";
      case "tax":
        return "Taxe";
      case "payment":
        return "Paiement";
      case "alert":
        return "Alerte";
      case "reboisement":
        return "Reboisement";
      default:
        return entityType;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-bold">{headerInfo.title}</h1>
          <p className="text-sm text-gray-600 mt-1">{headerInfo.subtitle}</p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Filtres</CardTitle>
          <CardDescription>
            {isDeclarationsTab
              ? `Filtrer les déclarations d'abattage par espèce, chasseur, guide, permis, lieu ou date (${sortedDeclarations.length} déclaration(s))`
              : `Filtrer les événements par type, opération, date ou recherche (${sortedHistory.length} événement(s))`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
            <div className="space-y-2">
              <Label htmlFor="search">Recherche</Label>
              <div className="relative">
                <Search className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                <Input
                  id="search"
                  placeholder={
                    isDeclarationsTab
                      ? "Espèce, chasseur, guide, permis, lieu..."
                      : "Nom, secteur, détails..."
                  }
                  className="pl-8"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>

            {isDeclarationsTab ? (
              <div className="space-y-2">
                <Label htmlFor="hunterCategory">Statut du chasseur</Label>
                <Select value={selectedHunterCategory} onValueChange={setSelectedHunterCategory}>
                  <SelectTrigger>
                    <SelectValue placeholder="Tous les statuts" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Tous les statuts</SelectItem>
                    <SelectItem value="resident">Résident</SelectItem>
                    <SelectItem value="touriste">Touriste</SelectItem>
                    <SelectItem value="coutumier">Coutumier</SelectItem>
                    <SelectItem value="amodiataire">Amodiataire</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <Label htmlFor="operation">Opération</Label>
                  <Select value={selectedOperation} onValueChange={setSelectedOperation}>
                    <SelectTrigger>
                      <SelectValue placeholder="Toutes les opérations" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Toutes les opérations</SelectItem>
                      {uniqueOperations.map((operation) => (
                        <SelectItem key={operation} value={operation}>
                          {getOperationName(operation)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="entityType">Type d&apos;entité</Label>
                  <Select value={selectedEntityType} onValueChange={setSelectedEntityType}>
                    <SelectTrigger>
                      <SelectValue placeholder="Tous les types" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Tous les types</SelectItem>
                      {uniqueEntityTypes.map((entityType) => (
                        <SelectItem key={entityType} value={entityType}>
                          {getEntityTypeName(entityType)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}

            <div className="space-y-2">
              <Label htmlFor="date">Date</Label>
              <div className="relative">
                <Calendar className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                <Input
                  id="date"
                  type="date"
                  className="pl-8"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Tabs
        defaultValue="all"
        value={currentTab}
        onValueChange={(val) => {
          setCurrentTab(val);
          setSelectedOperation("all");
          setSelectedEntityType("all");
          setSelectedHunterCategory("all");
        }}
      >
        <TabsList className="grid grid-cols-2 sm:flex sm:flex-nowrap w-full mb-6 h-auto gap-1.5 bg-slate-100/90 p-1.5 rounded-xl border border-slate-200/80">
          {tabsConfig.map((t) => (
            <TabsTrigger
              key={t.value}
              value={t.value}
              className="sm:flex-1 rounded-lg py-2 text-slate-600 transition-colors border border-transparent hover:text-emerald-800 hover:bg-emerald-50/70 data-[state=active]:bg-emerald-100 data-[state=active]:text-emerald-900 data-[state=active]:border-emerald-300 data-[state=active]:font-semibold data-[state=active]:shadow-sm"
            >
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <Card className="overflow-hidden">
        <div className="w-full overflow-x-auto table-container">
          {isDeclarationsTab ? (
            <table className="w-full min-w-[960px] text-sm table-sticky">
              <thead className="bg-gray-50 text-left text-gray-600">
                <tr>
                  <th className="py-4 px-5 font-medium">Date et Heure</th>
                  <th className="py-4 px-5 font-medium">Espèce &amp; Prélèvement</th>
                  <th className="py-4 px-5 font-medium">Chasseur / Statut</th>
                  <th className="py-4 px-5 font-medium">Guide / Déclarant</th>
                  <th className="py-4 px-5 font-medium">Permis</th>
                  <th className="py-4 px-5 font-medium">Lieu de prélèvement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {paginatedDeclarations.length > 0 ? (
                  paginatedDeclarations.map((decl) => {
                    const dateVal = decl.huntingDate || decl.createdAt;
                    const geoParts = Array.from(
                      new Set(
                        [decl.region, decl.departement, decl.arrondissement, decl.commune]
                          .map((v) => (typeof v === "string" ? v.trim() : ""))
                          .filter(Boolean)
                      )
                    );
                    const hasGps = decl.lat != null && decl.lon != null && !Number.isNaN(Number(decl.lat)) && !Number.isNaN(Number(decl.lon));

                    return (
                      <tr key={decl.key} className="hover:bg-gray-50">
                        <td className="py-4 px-5 whitespace-nowrap">
                          <div className="flex flex-col gap-0.5">
                            <div className="flex items-center gap-1.5">
                              <Clock className="h-4 w-4 text-gray-500 shrink-0" />
                              <span className="text-gray-800 font-medium">
                                {dateVal ? format(new Date(dateVal), "dd/MM/yyyy à HH:mm", { locale: fr }) : "-"}
                              </span>
                            </div>
                            {decl.activityNumber && (
                              <span className="text-xs text-gray-500 ml-5">Réf : {decl.activityNumber}</span>
                            )}
                          </div>
                        </td>
                        <td className="py-4 px-5">
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-gray-900">
                                {decl.speciesName || "Espèce non précisée"}
                              </span>
                              <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-200">
                                ×{decl.quantity || 1}
                              </Badge>
                              {decl.sex && (
                                <Badge variant="outline" className="text-xs">
                                  {decl.sex}
                                </Badge>
                              )}
                            </div>
                            {decl.scientificName && (
                              <span className="text-xs italic text-gray-500">{decl.scientificName}</span>
                            )}
                          </div>
                        </td>
                        <td className="py-4 px-5">
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-1.5">
                              <UserIcon className="h-4 w-4 text-gray-500 shrink-0" />
                              <span className="font-medium text-gray-900">
                                {decl.hunterName?.trim() || "Chasseur"}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 ml-5 flex-wrap">
                              <Badge className={`border text-xs ${getHunterCategoryBadgeClass(decl.hunterCategory)}`}>
                                {formatHunterCategoryLabel(decl.hunterCategory)}
                              </Badge>
                              {decl.hunterNationality && (
                                <span className="text-xs text-gray-500">• {decl.hunterNationality}</span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-4 px-5">
                          <div className="flex flex-col gap-0.5">
                            <span className="text-gray-800 font-medium">
                              {decl.guideName?.trim()
                                ? decl.guideName.trim()
                                : "Déclaration directe"}
                            </span>
                            <span className="text-xs text-gray-500">
                              {decl.guideName?.trim()
                                ? (decl.declarantRole === "Guide de chasse" ? "Déclaré par le guide" : "Guide associé")
                                : "Par le chasseur"}
                            </span>
                          </div>
                        </td>
                        <td className="py-4 px-5 whitespace-nowrap">
                          <div className="flex flex-col gap-0.5">
                            <span className="font-medium text-gray-800">
                              {decl.permitNumber || "-"}
                            </span>
                            {(decl.permitType || decl.permitCategory) && (
                              <span className="text-xs text-gray-500">
                                {[decl.permitType, decl.permitCategory].filter(Boolean).join(" • ")}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-4 px-5">
                          <div className="flex flex-col gap-0.5">
                            <span className="text-gray-800">
                              {geoParts.length > 0 ? geoParts.join(" • ") : (decl.location || "-")}
                            </span>
                            {hasGps && (
                              <span className="text-xs text-gray-500">
                                GPS : {Number(decl.lat).toFixed(4)}, {Number(decl.lon).toFixed(4)}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-gray-500">
                      {isDeclarationsLoading
                        ? "Chargement des déclarations d'abattage..."
                        : "Aucune déclaration d'abattage trouvée"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : (
          <table className="w-full min-w-[760px] text-sm table-sticky">
            <thead className="bg-gray-50 text-left text-gray-600">
              <tr>
                <th className="py-4 px-6 font-medium">Date et Heure</th>
                <th className="py-4 px-6 font-medium">Opération</th>
                <th className="py-4 px-6 font-medium">Type</th>
                <th className="py-4 px-6 font-medium">Acteur</th>
                <th className="py-4 px-6 font-medium">Détails</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {paginatedHistory.length > 0 ? (
                paginatedHistory.map((event) => {
                  const actorName = getActorDisplayName(event);
                  const roleLabel = getRoleDisplayLabel(event);
                  const affectation = getActorAffectation(event);

                  return (
                    <tr key={event.id} className="hover:bg-gray-50">
                      <td className="py-4 px-6 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <Clock className="h-4 w-4 text-gray-500 shrink-0" />
                          <span className="text-gray-800">
                            {format(new Date(event.createdAt), "dd/MM/yyyy à HH:mm", { locale: fr })}
                          </span>
                        </div>
                      </td>
                      <td className="py-4 px-6 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {getOperationIcon(event.operation)}
                          <span>{getOperationName(event.operation)}</span>
                        </div>
                      </td>
                      <td className="py-4 px-6 whitespace-nowrap">
                        <Badge className={getEntityTypeColor(event.entityType)}>
                          {getEntityTypeName(event.entityType)}
                        </Badge>
                      </td>
                      <td className="py-4 px-6">
                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center gap-1.5">
                            <UserIcon className="h-4 w-4 text-gray-500 shrink-0" />
                            <span className="font-medium text-gray-900">{actorName}</span>
                          </div>
                          {(roleLabel || affectation) && (
                            <span className="text-xs text-gray-500 ml-5">
                              {[roleLabel, affectation].filter(Boolean).join(" • ")}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-4 px-6">
                        <div className="text-sm text-gray-700">{formatCleanDetails(event)}</div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-gray-500">
                    {isHistoryLoading ? "Chargement de l'historique..." : "Aucun événement trouvé"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          )}
        </div>
        {activeListLength > 0 && (
          <div className="p-4 flex justify-between items-center text-sm bg-gray-50 border-t">
            <div className="text-muted-foreground">
              Affichage de {startIndex + 1} à {endIndex} sur {activeListLength} {isDeclarationsTab ? "déclarations" : "événements"}
            </div>
            <div className="flex space-x-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage(Math.max(1, safePage - 1))}
                disabled={safePage === 1}
              >
                Précédent
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage(safePage + 1)}
                disabled={safePage >= totalPages}
              >
                Suivant
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
