import PermitDetails from "@/components/permits/PermitDetails";
import PermitForm from "@/components/permits/PermitForm";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { useActionPolicy } from "@/hooks/useActionPolicy";
import { useToast } from "@/hooks/use-toast";
import { useHunters } from "@/lib/hooks/useHunters";
import { usePermits } from "@/lib/hooks/usePermits";
import { isPermitExpired, isPermitSuspended } from "@/lib/utils/permits";
import { isSectorSubRole } from "@/utils/navigation";
import { exportArrayToCsv } from "@/utils/export";
import { format } from "date-fns";
import { BookPlus, Printer, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
// Tabs removed: only sector view remains
import { Badge } from "@/components/ui/badge";
// Location routing not needed for single view

// Type pour les permis (ajustez selon votre schema)
interface Permit {
  id: number;
  permitNumber: string;
  hunterId: number;
  issueDate: string;
  expiryDate: string;
  status: string;
  price: number;
  type?: string;
  area?: string;
  zone?: string;
}

// Type pour les chasseurs
interface Hunter {
  id: number;
  firstName: string;
  lastName: string;
  idNumber: string;
}

export default function SectorPermits() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { showExportCsv, canExportCsv, guardExportCsv } = useActionPolicy("permits");
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "expired" | "suspended">("all");
  const [showAddForm, setShowAddForm] = useState(false);
  const [selectedPermitId, setSelectedPermitId] = useState<number | null>(null);
  // Tabs removed; always sector view

  const { allPermits, isLoading: permitsLoading, error: permitsError } = usePermits();
  const { allHunters: hunters, huntersLoading, error: huntersError } = useHunters();

  // Debug logs pour diagnostiquer le problème
  console.log('[SectorPermits] Debug des données:', {
    permits: Array.isArray(allPermits) ? allPermits.length : 0,
    permitsLoading,
    permitsError
  });

  const isLoading = permitsLoading || huntersLoading;
  const error = permitsError || huntersError;

  // Helpers
  const getEffectiveExpiry = (p: any) => (p?.computedEffectiveExpiry || p?.expiryDate || null);
  const isExpiredDerived = (p: any) => {
    const ee = getEffectiveExpiry(p);
    if (!ee) return false;
    const d = new Date(ee);
    return !isNaN(d.getTime()) && d < new Date();
  };
  const getHunterById = (hunterId: number) => {
    const h = hunters?.find((hh: Hunter) => hh.id === hunterId);
    return h ? { firstName: h.firstName, lastName: h.lastName, idNumber: (h as any)?.idNumber || '' } : { firstName: '', lastName: '', idNumber: '' };
    };
  const computeIssuerServiceLocation = (permit: any) => {
    const role = (permit.issuerRole || user?.type || (user?.role === 'agent' ? 'regional' : (isSectorSubRole(user?.role) ? 'secteur' : user?.role)) || '').toLowerCase();
    const region = (permit.issuerRegion || user?.region || '').toString().trim();
    const zone = (permit.issuerZone || (user as any)?.zone || '').toString().trim();
    const dept = ((permit as any).issuerDepartement || (user as any)?.departement || '').toString().trim();
    if (role === 'admin') return 'Service des Eaux et Forêts DEFCCS';
    const isRegional = role.includes('region');
    const isSector = role.includes('secteur') || role.includes('sector') || isSectorSubRole(role);
    if (isRegional) {
      return region ? `IREF/${region}` : 'IREF';
    }
    if (isSector) {
      if (dept) return `Secteur/${dept}`;
      if (zone) return `Secteur/${zone}`;
      return 'Secteur/Non défini';
    }
    if (dept) return `Secteur/${dept}`;
    if (zone) return `Secteur/${zone}`;
    return region ? `IREF/${region}` : '';
  };

  // Filtrer les permis en fonction du statut et de la recherche
  const filteredPermits = useMemo(() => {
    let permitsToFilter: Permit[] = Array.isArray(allPermits)
      ? (allPermits as any[]).map((p) => ({
          ...p,
          price: typeof p.price === 'string' ? Number(p.price) : p.price,
        }))
      : [];

    if (statusFilter !== "all") {
      permitsToFilter = permitsToFilter.filter((p: any) => {
        const suspended = isPermitSuspended(p);
        const expired = !suspended && (isExpiredDerived(p) || isPermitExpired(p));
        if (statusFilter === "suspended") return suspended;
        if (statusFilter === "expired") return expired;
        return !suspended && !expired;
      });
    }

    if (!searchTerm.trim()) return permitsToFilter;
    const searchLower = searchTerm.trim().toLowerCase();
    return permitsToFilter.filter((permit: Permit) => {
      const hunter = hunters?.find((h: Hunter) => h.id === permit.hunterId);
      return (
        permit.permitNumber.toLowerCase().includes(searchLower) ||
        hunter?.firstName?.toLowerCase().includes(searchLower) ||
        hunter?.lastName?.toLowerCase().includes(searchLower) ||
        hunter?.idNumber?.toLowerCase().includes(searchLower)
      );
    });
  }, [allPermits, searchTerm, statusFilter, hunters]);

  // Compter les différents types de permis
  const permitCounts = useMemo(() => {
    const permitsToCount: Permit[] = Array.isArray(allPermits)
      ? (allPermits as any[]).map((p) => ({
          ...p,
          price: typeof p.price === 'string' ? Number(p.price) : p.price,
        }))
      : [];
    const suspended = permitsToCount.filter(isPermitSuspended).length;
    const expired = permitsToCount.filter((p: any) => !isPermitSuspended(p) && (isExpiredDerived(p) || isPermitExpired(p))).length;
    const active = permitsToCount.length - suspended - expired;
    return { active, expired, suspended, total: permitsToCount.length };
  }, [allPermits]);

  // Exporter la liste des permis (CSV)
  const exportPermitsList = () => {
    if (!canExportCsv) {
      guardExportCsv(() => {});
      return;
    }
    toast({
      title: "Export en cours",
      description: "La liste des permis est en cours d'exportation.",
    });

    const permitsList = filteredPermits.map((permit: Permit) => {
      const hunter = hunters?.find((h: Hunter) => h.id === permit.hunterId);
      const effExpiry = getEffectiveExpiry(permit as any);
      const status = isPermitSuspended(permit) ? 'Suspendu' : ((isExpiredDerived(permit) || isPermitExpired(permit)) ? 'Expiré' : 'Actif');
      return {
        'Numéro': permit.permitNumber,
        'Titulaire': hunter ? `${hunter.firstName} ${hunter.lastName}` : 'Inconnu',
        'Date émission': format(new Date(permit.issueDate), 'dd/MM/yyyy'),
        'Date expiration': effExpiry ? format(new Date(effExpiry), 'dd/MM/yyyy') : '',
        'Statut': status,
        'Type': permit.type || '-',
        'Département': permit.zone || '-'
      } as const;
    });

    const columns = Object.keys(permitsList[0] || {});
    const body = permitsList.map((row) => columns.map((c) => (row as any)[c]));

    exportArrayToCsv("permis-secteur.csv", columns, body);
    toast({
      title: "Export terminé",
      description: "La liste des permis a été exportée avec succès.",
    });
  };

  return (
    <div className="container mx-auto px-3 sm:px-6 py-4 sm:py-6 max-w-full overflow-x-hidden text-slate-950">
      <div className="space-y-4">
        <Card className="bg-white border border-slate-300 shadow-none rounded-xl overflow-hidden">
          <CardHeader className="p-4 sm:p-5 border-b border-slate-200">
            <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <CardTitle className="text-base sm:text-lg font-bold text-slate-950 leading-snug">
                  Permis que vous avez délivrés
                </CardTitle>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-slate-950 border border-slate-300 tabular-nums">
                  {statusFilter === "all" && !searchTerm.trim()
                    ? `${permitCounts.total.toLocaleString("fr-FR")} permis`
                    : `${filteredPermits.length.toLocaleString("fr-FR")} / ${permitCounts.total.toLocaleString("fr-FR")}`}
                </span>
              </div>
              <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full lg:w-auto">
                <select
                  aria-label="Filtrer par statut de permis"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as "all" | "active" | "expired" | "suspended")}
                  className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs sm:text-sm font-semibold text-slate-950 focus:outline-none focus:border-emerald-700 w-full sm:w-auto"
                >
                  <option value="all">Tous les statuts ({permitCounts.total})</option>
                  <option value="active">Actifs ({permitCounts.active})</option>
                  <option value="expired">Expirés ({permitCounts.expired})</option>
                  <option value="suspended">Suspendus ({permitCounts.suspended})</option>
                </select>
                <div className="relative w-full sm:w-64">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500 pointer-events-none" />
                  <Input
                    placeholder="Rechercher un permis..."
                    className="pl-8 pr-8 w-full h-9 border-slate-300 text-slate-950"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => setSearchTerm("")}
                      aria-label="Effacer la recherche"
                      title="Effacer la recherche"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-500 hover:text-slate-950 hover:bg-slate-100 transition-colors"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                {(user && ["admin","agent","sub-agent","brigade","triage","poste-control","sous-secteur"].includes(user.role)) && (
                  <Button onClick={() => setShowAddForm(true)} className="w-full sm:w-auto justify-center h-9">
                    <BookPlus className="h-4 w-4 mr-2 shrink-0" />
                    Ajouter un Permis
                  </Button>
                )}
                {showExportCsv && (
                  <Button
                    variant="outline"
                    disabled={!canExportCsv}
                    title={!canExportCsv ? "Export désactivé par l'administrateur" : undefined}
                    onClick={exportPermitsList}
                    className="w-full sm:w-auto justify-center h-9 border-slate-300 text-slate-950"
                  >
                    <Printer className="h-4 w-4 mr-2 shrink-0" />
                    Exporter
                  </Button>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {isLoading ? (
              <div className="flex justify-center items-center h-32 text-sm font-medium text-slate-800">
                <p>Chargement des permis...</p>
              </div>
            ) : error ? (
              <div className="flex justify-center items-center h-32">
                <p className="text-destructive text-sm font-medium">
                  Erreur lors du chargement des permis. Veuillez réessayer.
                </p>
              </div>
            ) : filteredPermits.length === 0 ? (
              <div className="flex justify-center items-center h-32 text-sm font-medium text-slate-800 px-4 text-center">
                <p>
                  {permitCounts.total === 0
                    ? "Aucun permis délivré par votre secteur pour le moment."
                    : "Aucun permis ne correspond aux filtres sélectionnés."}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-900">
                      <th className="text-left py-2.5 px-4">N° Permis</th>
                      <th className="text-left py-2.5 px-3">Chasseur</th>
                      <th className="text-left py-2.5 px-3">Informations</th>
                      <th className="text-left py-2.5 px-3">Date émission</th>
                      <th className="text-left py-2.5 px-3">Date expiration</th>
                      <th className="text-left py-2.5 px-3">Type</th>
                      <th className="text-left py-2.5 px-3">Statut</th>
                      <th className="text-left py-2.5 px-4">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredPermits.map((permit: Permit) => {
                      const hunter = hunters?.find((h: Hunter) => h.id === permit.hunterId);
                      return (
                        <tr key={permit.id} className="hover:bg-slate-50 transition-colors">
                          <td className="py-2.5 px-4 font-bold text-slate-950 whitespace-nowrap tabular-nums">{permit.permitNumber}</td>
                          <td className="py-2.5 px-3 font-semibold text-slate-950 whitespace-nowrap">
                            {hunter ? `${hunter.firstName} ${hunter.lastName}` : "Inconnu"}
                          </td>
                          <td className="py-2.5 px-3 text-xs text-slate-800">
                            <div className="flex flex-col">
                              <span><strong className="text-slate-950">N° ID :</strong> {getHunterById(permit.hunterId).idNumber || '-'}</span>
                              <span className="mt-0.5"><strong className="text-slate-950">Émetteur :</strong> {computeIssuerServiceLocation(permit) || '-'}</span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap tabular-nums">
                            {format(new Date(permit.issueDate), 'dd/MM/yyyy')}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap tabular-nums">
                            {(() => { const ee = getEffectiveExpiry(permit as any); return ee ? format(new Date(ee), 'dd/MM/yyyy') : ''; })()}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">{permit.type || "Standard"}</td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {(() => {
                              const suspended = isPermitSuspended(permit);
                              const expired = !suspended && (isExpiredDerived(permit) || isPermitExpired(permit));
                              const variant = suspended ? 'destructive' : (expired ? 'secondary' : 'default');
                              const label = suspended ? 'Suspendu' : (expired ? 'Expiré' : 'Actif');
                              return <Badge variant={variant as any}>{label}</Badge>;
                            })()}
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <div className="flex space-x-2">
                              <Button
                                variant="outline"
                                size="sm"
                                className="border-slate-300 text-slate-950 hover:bg-slate-100"
                                onClick={() => setSelectedPermitId(permit.id)}
                              >
                                <Search className="h-4 w-4 mr-1" />
                                Détails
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
          </CardContent>
        </Card>
      </div>

    {selectedPermitId && (
      <PermitDetails
        permitId={selectedPermitId}
        open={!!selectedPermitId}
        onClose={() => setSelectedPermitId(null)}
      />
    )}

    {/* Formulaire d'ajout de permis */}
    {showAddForm && (
      <PermitForm
        open={showAddForm}
        onClose={() => setShowAddForm(false)}
      />
    )}
  </div>
);
}
