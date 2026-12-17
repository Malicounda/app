import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { resolveApiUrl } from "@/utils/environment";
import { exportArrayToCsv } from "@/utils/export";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Camera,
  ChevronDown,
  ChevronRight,
  Edit,
  FileSpreadsheet,
  Loader2,
  MapPin,
  Search,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

export interface PrelevementRecord {
  id: number;
  recordSource: "activity" | "declaration";
  activityNumber?: string | null;
  hunterId?: number | null;
  hunterName: string;
  hunterPhone?: string | null;
  permitId?: number | null;
  permitNumber: string;
  speciesId?: number | string | null;
  speciesName: string;
  scientificName?: string | null;
  speciesCategory?: string | null;
  sex?: string | null;
  quantity: number;
  location?: string | null;
  lat?: number | null;
  lon?: number | null;
  huntingDate?: string | null;
  region?: string | null;
  departement?: string | null;
  commune?: string | null;
  arrondissement?: string | null;
  status: string;
  declaredByRole: "guide" | "hunter";
  declaredByName: string;
  hasPhoto: boolean;
  photoUrl?: string | null;
  isInAmodieeZone: boolean;
  amodieeZoneId?: number | null;
  amodieeZoneName?: string | null;
}

interface SpeciesOption {
  id: number;
  nom: string;
  nomScientifique?: string | null;
  categorie?: string | null;
}

interface PrelevementsApiResponse {
  items: PrelevementRecord[];
  speciesOptions: SpeciesOption[];
}

interface HuntersPrelevementsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function formatDateFr(value?: string | null): string {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function toDatetimeLocalValue(value?: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function HuntersPrelevementsModal({
  open,
  onOpenChange,
}: HuntersPrelevementsModalProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [searchTerm, setSearchTerm] = useState("");
  const [declaredByFilter, setDeclaredByFilter] = useState<"all" | "hunter" | "guide">("all");
  const [zoneFilter, setZoneFilter] = useState<"all" | "amodiee" | "hors_amodiee">("all");
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [photoPreview, setPhotoPreview] = useState<{ url: string; title: string } | null>(null);
  const [editingItem, setEditingItem] = useState<PrelevementRecord | null>(null);
  const [editForm, setEditForm] = useState({
    speciesId: "",
    speciesName: "",
    scientificName: "",
    quantity: "1",
    sex: "",
    lat: "",
    lon: "",
    location: "",
    huntingDate: "",
  });
  const [deletingItem, setDeletingItem] = useState<PrelevementRecord | null>(null);

  const { data, isLoading, error } = useQuery<PrelevementsApiResponse>({
    queryKey: ["/api/hunting-activities/admin/prelevements"],
    queryFn: async () => {
      const res = await apiRequest<PrelevementsApiResponse>({
        url: "/api/hunting-activities/admin/prelevements",
        method: "GET",
      });
      return {
        items: Array.isArray(res?.items) ? res.items : [],
        speciesOptions: Array.isArray(res?.speciesOptions) ? res.speciesOptions : [],
      };
    },
    enabled: open,
  });

  const items = data?.items || [];
  const speciesOptions = data?.speciesOptions || [];

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return items.filter((item) => {
      if (declaredByFilter !== "all" && item.declaredByRole !== declaredByFilter) return false;
      if (zoneFilter === "amodiee" && !item.isInAmodieeZone) return false;
      if (zoneFilter === "hors_amodiee" && item.isInAmodieeZone) return false;
      if (!q) return true;
      return (
        item.hunterName.toLowerCase().includes(q) ||
        item.permitNumber.toLowerCase().includes(q) ||
        item.speciesName.toLowerCase().includes(q) ||
        (item.declaredByName || "").toLowerCase().includes(q) ||
        (item.location || "").toLowerCase().includes(q) ||
        (item.amodieeZoneName || "").toLowerCase().includes(q) ||
        (item.region || "").toLowerCase().includes(q) ||
        (item.departement || "").toLowerCase().includes(q)
      );
    });
  }, [items, searchTerm, declaredByFilter, zoneFilter]);

  const permitGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        permitNumber: string;
        hunterName: string;
        hunterPhone?: string | null;
        rows: PrelevementRecord[];
        totalPieces: number;
        amodieeZones: string[];
      }
    >();

    for (const row of filteredItems) {
      const key = `${row.hunterId ?? "x"}::${row.permitNumber}`;
      let grp = map.get(key);
      if (!grp) {
        grp = {
          key,
          permitNumber: row.permitNumber,
          hunterName: row.hunterName,
          hunterPhone: row.hunterPhone,
          rows: [],
          totalPieces: 0,
          amodieeZones: [],
        };
        map.set(key, grp);
      }
      grp.rows.push(row);
      grp.totalPieces += Number(row.quantity) || 1;
      if (row.isInAmodieeZone && row.amodieeZoneName && !grp.amodieeZones.includes(row.amodieeZoneName)) {
        grp.amodieeZones.push(row.amodieeZoneName);
      }
    }

    return Array.from(map.values());
  }, [filteredItems]);

  // Déplier par défaut les premiers groupes lors du chargement
  useEffect(() => {
    if (permitGroups.length > 0 && Object.keys(expandedGroups).length === 0) {
      const initial: Record<string, boolean> = {};
      permitGroups.slice(0, 5).forEach((g) => {
        initial[g.key] = true;
      });
      setExpandedGroups(initial);
    }
  }, [permitGroups]);

  const allExpanded = permitGroups.length > 0 && permitGroups.every((g) => expandedGroups[g.key]);

  const toggleAllGroups = () => {
    const nextState = !allExpanded;
    const next: Record<string, boolean> = {};
    permitGroups.forEach((g) => {
      next[g.key] = nextState;
    });
    setExpandedGroups(next);
  };

  const openEditDialog = (item: PrelevementRecord) => {
    setEditingItem(item);
    setEditForm({
      speciesId: item.speciesId != null ? String(item.speciesId) : "",
      speciesName: item.speciesName || "",
      scientificName: item.scientificName || "",
      quantity: String(item.quantity || 1),
      sex: item.sex || "",
      lat: item.lat != null ? String(item.lat) : "",
      lon: item.lon != null ? String(item.lon) : "",
      location: item.location || "",
      huntingDate: toDatetimeLocalValue(item.huntingDate),
    });
  };

  const updateMutation = useMutation({
    mutationFn: async () => {
      if (!editingItem) return;
      return apiRequest({
        url: `/api/hunting-activities/admin/prelevements/${editingItem.recordSource}/${editingItem.id}`,
        method: "PATCH",
        data: {
          speciesId: editForm.speciesId || undefined,
          speciesName: editForm.speciesName.trim(),
          scientificName: editForm.scientificName.trim() || null,
          quantity: Number(editForm.quantity) || 1,
          sex: editForm.sex === "__none__" ? null : editForm.sex || null,
          lat: editForm.lat.trim() === "" ? null : Number(editForm.lat.replace(",", ".")),
          lon: editForm.lon.trim() === "" ? null : Number(editForm.lon.replace(",", ".")),
          location: editForm.location.trim() || null,
          huntingDate: editForm.huntingDate ? new Date(editForm.huntingDate).toISOString() : undefined,
        },
      });
    },
    onSuccess: () => {
      toast({
        title: "Prélèvement corrigé",
        description: "Les modifications ont été enregistrées et synchronisées sur le carnet du chasseur.",
      });
      setEditingItem(null);
      queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities/admin/prelevements"] });
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible de modifier ce prélèvement.",
        variant: "destructive",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (item: PrelevementRecord) =>
      apiRequest({
        url: `/api/hunting-activities/admin/prelevements/${item.recordSource}/${item.id}`,
        method: "DELETE",
      }),
    onSuccess: () => {
      toast({
        title: "Prélèvement supprimé",
        description: "Le prélèvement a été supprimé et déduit du carnet mobile du chasseur.",
      });
      setDeletingItem(null);
      queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities/admin/prelevements"] });
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible de supprimer ce prélèvement.",
        variant: "destructive",
      });
      setDeletingItem(null);
    },
  });

  const handleExportExcel = () => {
    const header = [
      "N° Permis",
      "Chasseur",
      "Déclaré par",
      "Espèce",
      "Nom scientifique",
      "Quantité",
      "Sexe",
      "Date",
      "Lieu",
      "Région",
      "Département",
      "Zone amodiée",
      "Latitude",
      "Longitude",
      "Statut",
    ];
    const rows = filteredItems.map((r) => [
      r.permitNumber,
      r.hunterName,
      `${r.declaredByRole === "guide" ? "Guide" : "Chasseur"} (${r.declaredByName})`,
      r.speciesName,
      r.scientificName || "",
      String(r.quantity),
      r.sex || "",
      formatDateFr(r.huntingDate),
      r.location || "",
      r.region || "",
      r.departement || "",
      r.isInAmodieeZone ? `Oui (${r.amodieeZoneName || "Zone amodiée"})` : "Non",
      r.lat != null ? String(r.lat) : "",
      r.lon != null ? String(r.lon) : "",
      r.status === "approved" ? "Validé" : "En attente",
    ]);
    exportArrayToCsv(`prelevements_chasseurs_${new Date().toISOString().slice(0, 10)}.csv`, header, rows);
  };

  const totalPieces = filteredItems.reduce((sum, r) => sum + (Number(r.quantity) || 1), 0);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="w-[calc(100%-1.5rem)] max-w-6xl max-h-[90vh] flex flex-col p-0 overflow-hidden rounded-2xl">
          <DialogHeader className="px-5 pt-5 pb-3 border-b border-slate-200 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <div className="min-w-0">
                <DialogTitle className="flex items-center gap-2 text-base sm:text-lg">
                  <Table2 className="h-5 w-5 text-emerald-700 shrink-0" />
                  <span>Prélèvements des Chasseurs</span>
                </DialogTitle>
                <DialogDescription className="text-xs mt-0.5">
                  Vue tabulaire regroupée par numéro de permis avec photos, déclarant, zone amodiée, correction et suppression synchronisée sur le téléphone du chasseur.
                </DialogDescription>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className="bg-slate-50 text-slate-700 border-slate-200 text-xs">
                  {permitGroups.length} permis
                </Badge>
                <Badge variant="outline" className="bg-emerald-50 text-emerald-800 border-emerald-200 text-xs">
                  {filteredItems.length} prélèvement(s)
                </Badge>
                <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-200 text-xs">
                  {totalPieces} pièce(s)
                </Badge>
              </div>
            </div>

            {/* Barre d'outils / filtres */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <Input
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Rechercher chasseur, N° permis, espèce, guide, lieu, zone amodiée..."
                  className="pl-8 pr-8 h-9 text-xs bg-white"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <Select
                value={declaredByFilter}
                onValueChange={(v) => setDeclaredByFilter(v as "all" | "hunter" | "guide")}
              >
                <SelectTrigger className="h-9 w-[155px] text-xs bg-white">
                  <SelectValue placeholder="Déclarant" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tous déclarants</SelectItem>
                  <SelectItem value="hunter">Par Chasseur</SelectItem>
                  <SelectItem value="guide">Par Guide</SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={zoneFilter}
                onValueChange={(v) => setZoneFilter(v as "all" | "amodiee" | "hors_amodiee")}
              >
                <SelectTrigger className="h-9 w-[165px] text-xs bg-white">
                  <SelectValue placeholder="Zone amodiée" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Toutes zones</SelectItem>
                  <SelectItem value="amodiee">En zone amodiée</SelectItem>
                  <SelectItem value="hors_amodiee">Hors zone amodiée</SelectItem>
                </SelectContent>
              </Select>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={toggleAllGroups}
                disabled={permitGroups.length === 0}
                className="h-9 px-3 text-xs whitespace-nowrap shrink-0"
              >
                {allExpanded ? "Tout replier" : "Tout déplier"}
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleExportExcel}
                disabled={filteredItems.length === 0}
                className="h-9 px-3 text-xs gap-1.5 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                <span>Excel</span>
              </Button>
            </div>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3 bg-slate-50/60">
            {isLoading ? (
              <div className="flex flex-col items-center justify-center py-16 gap-2 text-slate-500">
                <Loader2 className="h-7 w-7 animate-spin text-emerald-700" />
                <span className="text-xs">Chargement des prélèvements...</span>
              </div>
            ) : error ? (
              <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center text-sm text-red-700">
                Impossible de charger les prélèvements. Veuillez réessayer.
              </div>
            ) : permitGroups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
                Aucun prélèvement trouvé pour les critères sélectionnés.
              </div>
            ) : (
              permitGroups.map((group) => {
                const isOpen = Boolean(expandedGroups[group.key]);
                return (
                  <div
                    key={group.key}
                    className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs"
                  >
                    {/* En-tête d'accordéon par permis */}
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedGroups((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                      }
                      className="w-full px-4 py-2.5 bg-slate-50 hover:bg-slate-100/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-left transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {isOpen ? (
                          <ChevronDown className="h-4 w-4 text-slate-600 shrink-0" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-slate-600 shrink-0" />
                        )}
                        <span className="font-semibold text-sm text-slate-900 truncate">
                          {group.hunterName}
                        </span>
                        <Badge
                          variant="outline"
                          className="bg-amber-50 text-amber-800 border-amber-200 text-xs font-mono whitespace-nowrap"
                        >
                          Permis : {group.permitNumber}
                        </Badge>
                        {group.amodieeZones.length > 0 && (
                          <Badge
                            variant="outline"
                            className="bg-purple-50 text-purple-800 border-purple-200 text-[11px] whitespace-nowrap"
                          >
                            Zone amodiée : {group.amodieeZones.join(", ")}
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-xs text-slate-600">
                        <span className="font-medium tabular-nums">
                          {group.rows.length} ligne(s)
                        </span>
                        <span className="text-slate-300">|</span>
                        <span className="font-bold text-emerald-800 tabular-nums">
                          {group.totalPieces} pièce(s)
                        </span>
                      </div>
                    </button>

                    {/* Tableau style Excel */}
                    {isOpen && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr className="bg-slate-100/90 text-[11px] font-semibold uppercase tracking-wide text-slate-700 border-b border-slate-200">
                              <th className="py-2 px-2.5 text-left border-r border-slate-200/80">Photo</th>
                              <th className="py-2 px-2.5 text-left border-r border-slate-200/80">Déclaré par</th>
                              <th className="py-2 px-2.5 text-left border-r border-slate-200/80">Espèce</th>
                              <th className="py-2 px-2.5 text-center border-r border-slate-200/80">Qté</th>
                              <th className="py-2 px-2.5 text-left border-r border-slate-200/80">Sexe</th>
                              <th className="py-2 px-2.5 text-left border-r border-slate-200/80">Date</th>
                              <th className="py-2 px-2.5 text-left border-r border-slate-200/80">Lieu &amp; Zone</th>
                              <th className="py-2 px-2.5 text-left border-r border-slate-200/80">GPS</th>
                              <th className="py-2 px-2.5 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {group.rows.map((row) => {
                              const resolvedPhoto = row.photoUrl ? resolveApiUrl(row.photoUrl) : null;
                              return (
                                <tr key={`${row.recordSource}-${row.id}`} className="hover:bg-emerald-50/25">
                                  <td className="py-2 px-2.5 border-r border-slate-100 align-middle">
                                    {resolvedPhoto ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPhotoPreview({
                                            url: resolvedPhoto,
                                            title: `${row.speciesName} - ${row.hunterName} (${row.permitNumber})`,
                                          })
                                        }
                                        className="block h-10 w-10 rounded-md overflow-hidden border border-slate-200 hover:ring-2 hover:ring-emerald-500 transition-all bg-slate-100"
                                        title="Agrandir la photo"
                                      >
                                        <img
                                          src={resolvedPhoto}
                                          alt={row.speciesName}
                                          className="h-full w-full object-cover"
                                          loading="lazy"
                                        />
                                      </button>
                                    ) : (
                                      <div className="h-10 w-10 rounded-md bg-slate-100 border border-dashed border-slate-200 flex items-center justify-center text-slate-400">
                                        <Camera className="h-4 w-4" />
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-2 px-2.5 border-r border-slate-100 align-middle">
                                    <div className="flex flex-col gap-0.5">
                                      <Badge
                                        variant="outline"
                                        className={`w-fit text-[10px] ${
                                          row.declaredByRole === "guide"
                                            ? "bg-blue-50 text-blue-700 border-blue-200"
                                            : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                        }`}
                                      >
                                        {row.declaredByRole === "guide" ? "Guide" : "Chasseur"}
                                      </Badge>
                                      <span className="text-[11px] font-medium text-slate-800 truncate max-w-[140px]">
                                        {row.declaredByName}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="py-2 px-2.5 border-r border-slate-100 align-middle">
                                    <div className="font-semibold text-slate-900">{row.speciesName}</div>
                                    {row.scientificName && (
                                      <div className="text-[10px] italic text-slate-500">{row.scientificName}</div>
                                    )}
                                  </td>
                                  <td className="py-2 px-2.5 border-r border-slate-100 text-center align-middle">
                                    <span className="font-bold text-slate-900 tabular-nums">{row.quantity}</span>
                                  </td>
                                  <td className="py-2 px-2.5 border-r border-slate-100 align-middle whitespace-nowrap">
                                    {row.sex || "-"}
                                  </td>
                                  <td className="py-2 px-2.5 border-r border-slate-100 align-middle whitespace-nowrap text-slate-700 tabular-nums">
                                    {formatDateFr(row.huntingDate)}
                                  </td>
                                  <td className="py-2 px-2.5 border-r border-slate-100 align-middle">
                                    <div className="space-y-0.5 max-w-[200px]">
                                      <div className="text-slate-800 truncate" title={row.location || ""}>
                                        {row.location || [row.region, row.departement].filter(Boolean).join(" / ") || "-"}
                                      </div>
                                      {row.isInAmodieeZone && (
                                        <span className="inline-flex items-center gap-1 rounded bg-purple-50 border border-purple-200 px-1.5 py-0.5 text-[10px] font-semibold text-purple-800">
                                          <MapPin className="h-3 w-3 shrink-0" />
                                          Zone amodiée : {row.amodieeZoneName || "Oui"}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-2 px-2.5 border-r border-slate-100 align-middle font-mono text-[11px] text-slate-700 whitespace-nowrap">
                                    {row.lat != null && row.lon != null
                                      ? `${row.lat.toFixed(5)}, ${row.lon.toFixed(5)}`
                                      : "-"}
                                  </td>
                                  <td className="py-2 px-2.5 align-middle">
                                    <div className="flex items-center justify-end gap-1.5 flex-nowrap">
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        className="h-7 px-2 text-xs gap-1 whitespace-nowrap shrink-0"
                                        title="Corriger ce prélèvement"
                                        onClick={() => openEditDialog(row)}
                                      >
                                        <Edit className="h-3.5 w-3.5" />
                                        <span>Modifier</span>
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        className="h-7 px-2 text-xs border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700 whitespace-nowrap shrink-0"
                                        title="Supprimer et déduire du carnet du chasseur"
                                        onClick={() => setDeletingItem(row)}
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </Button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Aperçu plein écran de la photo */}
      <Dialog open={Boolean(photoPreview)} onOpenChange={(o) => !o && setPhotoPreview(null)}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-2xl rounded-2xl p-4">
          <DialogHeader>
            <DialogTitle className="text-sm truncate">{photoPreview?.title}</DialogTitle>
          </DialogHeader>
          {photoPreview && (
            <div className="flex items-center justify-center bg-slate-100 rounded-xl overflow-hidden max-h-[70vh]">
              <img
                src={photoPreview.url}
                alt={photoPreview.title}
                className="max-h-[70vh] w-auto object-contain"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Modale de correction d'un prélèvement */}
      <Dialog open={Boolean(editingItem)} onOpenChange={(o) => !o && setEditingItem(null)}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl p-5">
          <DialogHeader>
            <DialogTitle className="text-base">Corriger le prélèvement</DialogTitle>
            <DialogDescription className="text-xs">
              {editingItem?.hunterName} - Permis {editingItem?.permitNumber}. Les modifications seront immédiatement visibles sur le carnet du chasseur.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            {speciesOptions.length > 0 && (
              <div className="space-y-1">
                <Label className="text-xs">Choisir depuis le catalogue des espèces</Label>
                <Select
                  value={editForm.speciesId || "__custom__"}
                  onValueChange={(val) => {
                    if (val === "__custom__") {
                      setEditForm((prev) => ({ ...prev, speciesId: "" }));
                      return;
                    }
                    const found = speciesOptions.find((sp) => String(sp.id) === val);
                    if (found) {
                      setEditForm((prev) => ({
                        ...prev,
                        speciesId: String(found.id),
                        speciesName: found.nom,
                        scientificName: found.nomScientifique || prev.scientificName,
                      }));
                    }
                  }}
                >
                  <SelectTrigger className="h-9 text-xs bg-white">
                    <SelectValue placeholder="Sélectionner une espèce..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__custom__">- Saisie manuelle -</SelectItem>
                    {speciesOptions.map((sp) => (
                      <SelectItem key={sp.id} value={String(sp.id)}>
                        {sp.nom}
                        {sp.categorie ? ` (${sp.categorie})` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Nom de l&apos;espèce *</Label>
                <Input
                  value={editForm.speciesName}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, speciesName: e.target.value }))}
                  className="h-9 text-xs"
                  placeholder="Ex: Phacochère"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Nom scientifique</Label>
                <Input
                  value={editForm.scientificName}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, scientificName: e.target.value }))}
                  className="h-9 text-xs"
                  placeholder="Optionnel"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Quantité *</Label>
                <Input
                  type="number"
                  min={1}
                  value={editForm.quantity}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, quantity: e.target.value }))}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Sexe</Label>
                <Select
                  value={editForm.sex || "__none__"}
                  onValueChange={(v) => setEditForm((prev) => ({ ...prev, sex: v }))}
                >
                  <SelectTrigger className="h-9 text-xs bg-white">
                    <SelectValue placeholder="Sélectionner..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Non renseigné</SelectItem>
                    <SelectItem value="Mâle">Mâle</SelectItem>
                    <SelectItem value="Femelle">Femelle</SelectItem>
                    <SelectItem value="Indéterminé">Indéterminé</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Latitude (DD)</Label>
                <Input
                  value={editForm.lat}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, lat: e.target.value }))}
                  className="h-9 text-xs font-mono"
                  placeholder="Ex: 16.45578"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Longitude (DD)</Label>
                <Input
                  value={editForm.lon}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, lon: e.target.value }))}
                  className="h-9 text-xs font-mono"
                  placeholder="Ex: -16.02321"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Lieu</Label>
                <Input
                  value={editForm.location}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, location: e.target.value }))}
                  className="h-9 text-xs"
                  placeholder="Localité / secteur"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Date &amp; heure</Label>
                <Input
                  type="datetime-local"
                  value={editForm.huntingDate}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, huntingDate: e.target.value }))}
                  className="h-9 text-xs"
                />
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setEditingItem(null)}
              className="whitespace-nowrap"
            >
              Annuler
            </Button>
            <Button
              type="button"
              disabled={updateMutation.isPending || !editForm.speciesName.trim()}
              onClick={() => updateMutation.mutate()}
              className="bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap"
            >
              {updateMutation.isPending ? "Enregistrement..." : "Enregistrer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmation SCODI de suppression définitive */}
      <AlertDialog open={Boolean(deletingItem)} onOpenChange={(o) => !o && setDeletingItem(null)}>
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-md rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce prélèvement ?</AlertDialogTitle>
            <AlertDialogDescription>
              Vous allez supprimer{" "}
              <span className="font-semibold text-slate-900">
                {deletingItem?.quantity} × {deletingItem?.speciesName}
              </span>{" "}
              du permis{" "}
              <span className="font-semibold text-slate-900">{deletingItem?.permitNumber}</span> (
              {deletingItem?.hunterName}). Ce prélèvement sera immédiatement déduit et retiré du téléphone du chasseur.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="whitespace-nowrap">Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deletingItem && deleteMutation.mutate(deletingItem)}
              disabled={deleteMutation.isPending}
              className="bg-red-600 hover:bg-red-700 text-white whitespace-nowrap"
            >
              {deleteMutation.isPending ? "Suppression..." : "Supprimer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
