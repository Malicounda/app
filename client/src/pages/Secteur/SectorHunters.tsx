import HunterDetails from "@/components/hunters/HunterDetails";
import HunterForm from "@/components/hunters/HunterForm";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { useActionPolicy } from "@/hooks/useActionPolicy";
import { useToast } from "@/hooks/use-toast";
import { useNationalHunters, useSectorHuntersCreatedByMe } from "@/lib/hooks/useHunters";
import { exportToCsv } from "@/utils/export";
import { isSectorSubRole } from "@/utils/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
    FileDown,
    Plus,
    Printer,
    Search,
    Settings2,
    User
} from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";

// Type pour les chasseurs (simplifié pour l'exemple)
interface Hunter {
  id: number;
  firstName: string;
  lastName: string;
  phone: string;
  idNumber: string;
  address: string;
  region?: string;
  departement?: string;
  category: string;
  profession: string;
  experience: number;
}

export default function SectorHunters() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { showExportCsv, canExportCsv, guardExportCsv, canPrint, guardPrint } = useActionPolicy("hunters");
  const [activeTab, setActiveTab] = useState("zone");
  const [searchSectorTerm, setSearchSectorTerm] = useState("");
  const [searchNationalTerm, setSearchNationalTerm] = useState("");
  const [selectedHunterId, setSelectedHunterId] = useState<number | null>(null);
  const [showAddHunterForm, setShowAddHunterForm] = useState(false);
  const [location, navigate] = useLocation();

  // Vérifier si un onglet spécifique est demandé via l'URL
  useEffect(() => {
    const searchParams = new URLSearchParams(location.split("?")[1]);
    const tab = searchParams.get("tab");
    if (tab === "all") {
      setActiveTab("all");
    }
  }, [location]);

  // Récupérer les chasseurs créés par l'utilisateur (secteur) et la liste nationale
  const { mySectorHunters, isLoading: isLoadingSector, error: errorSector } = useSectorHuntersCreatedByMe();
  const { nationalHunters, nationalLoading, nationalError } = useNationalHunters();

  // Déterminer quels chasseurs afficher pour l'onglet secteur (créés par moi)
  const hunters = mySectorHunters;
  const isLoading = isLoadingSector;
  const error = errorSector;

  // Filtrer les chasseurs par terme de recherche
  const huntersList: Hunter[] = Array.isArray(hunters) ? (hunters as Hunter[]) : [];
  const filteredHunters = huntersList.filter((hunter: Hunter) => {
    const searchLower = searchSectorTerm.toLowerCase();
    return (
      hunter.firstName?.toLowerCase().includes(searchLower) ||
      hunter.lastName?.toLowerCase().includes(searchLower) ||
      hunter.idNumber?.toLowerCase().includes(searchLower) ||
      hunter.phone?.includes(searchSectorTerm)
    );
  });

  const nationalList: Hunter[] = Array.isArray(nationalHunters) ? (nationalHunters as Hunter[]) : [];
  const filteredNationalHunters = nationalList.filter((hunter: Hunter) => {
    const searchLower = searchNationalTerm.toLowerCase();
    return (
      hunter.firstName?.toLowerCase().includes(searchLower) ||
      hunter.lastName?.toLowerCase().includes(searchLower) ||
      hunter.idNumber?.toLowerCase().includes(searchLower) ||
      hunter.phone?.includes(searchNationalTerm) ||
      hunter.region?.toLowerCase?.().includes(searchLower) ||
      (hunter as any)?.departement?.toLowerCase?.().includes(searchLower)
    );
  });

  // Affichage conditionnel de la colonne Département pour la liste nationale
  const isSectorAgent = isSectorSubRole(user?.role);
  const showDepartementCol = !isSectorAgent;

  // Fonction pour envoyer un SMS à un chasseur
  const sendSmsToHunter = (hunterId: number) => {
    // Stocker l'id du chasseur dans le localStorage pour le récupérer dans la page SMS
    localStorage.setItem('smsRecipientId', hunterId.toString());
    navigate("/sector-sms");
  };

  // Impression (scopée) d'un conteneur
  const printTable = (containerSelector: string) => {
    if (!canPrint) {
      guardPrint(() => {});
      return;
    }
    const style = document.createElement('style');
    style.id = 'print-style-hunters';
    style.innerHTML = `
      @media print {
        body * { visibility: hidden; }
        ${containerSelector}, ${containerSelector} * { visibility: visible; }
        ${containerSelector} { position: absolute; left: 0; top: 0; width: 100%; }
        .print\\:hidden { display: none !important; }
        table { width: 100%; }
      }
    `;
    document.head.appendChild(style);
    window.print();
    setTimeout(() => document.getElementById('print-style-hunters')?.remove(), 800);
  };

  // Export CSV pour l'onglet secteur
  const exportSectorCsv = () => {
    if (!canExportCsv) {
      guardExportCsv(() => {});
      return;
    }
    if (!filteredHunters) return;
    const columns = [
      { key: 'lastName', label: 'Nom' },
      { key: 'firstName', label: 'Prénom' },
      { key: 'idNumber', label: "N° ID" },
      { key: 'phone', label: 'Téléphone' },
      { key: 'category', label: 'Catégorie' },
    ];
    const rows = filteredHunters.map(h => ({
      lastName: h.lastName,
      firstName: h.firstName,
      idNumber: h.idNumber,
      phone: h.phone,
      category: h.category,
    }));
    exportToCsv(`chasseurs-secteur-${new Date().toISOString().slice(0,10)}.csv`, columns, rows);
    toast({ title: "Export CSV", description: "Le fichier a été téléchargé." });
  };

  // Export CSV pour l'onglet national
  const exportNationalCsv = () => {
    if (!canExportCsv) {
      guardExportCsv(() => {});
      return;
    }
    if (!filteredNationalHunters) return;
    // Omit internal ID from CSV export to match UI
    const columns = showDepartementCol
      ? [
          { key: 'lastName', label: 'Nom' },
          { key: 'firstName', label: 'Prénom' },
          { key: 'idNumber', label: "N° ID" },
          { key: 'phone', label: 'Téléphone' },
          { key: 'region', label: 'Région' },
          { key: 'departement', label: 'Département' },
          { key: 'category', label: 'Catégorie' },
        ]
      : [
          { key: 'lastName', label: 'Nom' },
          { key: 'firstName', label: 'Prénom' },
          { key: 'idNumber', label: "N° ID" },
          { key: 'phone', label: 'Téléphone' },
          { key: 'region', label: 'Région' },
          { key: 'category', label: 'Catégorie' },
        ];
    const rows = filteredNationalHunters.map(h => {
      const base: any = {
        lastName: h.lastName,
        firstName: h.firstName,
        idNumber: h.idNumber,
        phone: h.phone,
        region: (h as any)?.region || '',
        category: h.category,
      };
      if (showDepartementCol) {
        (base as any).departement = (h as any)?.departement || '';
      }
      return base;
    });
    exportToCsv(`chasseurs-nationaux-${new Date().toISOString().slice(0,10)}.csv`, columns, rows);
    toast({ title: "Export CSV", description: "Le fichier a été téléchargé." });
  };

  return (
    <div className="scodi-table-page">
      <div className="shrink-0 flex flex-col md:flex-row justify-between items-start md:items-center gap-2">
        <p className="text-sm sm:text-base text-muted-foreground min-w-0">
          {activeTab === "zone"
            ? "Consultez les chasseurs enregistrés par votre secteur (portée selon vos autorisations)"
            : "Consultez la liste nationale des chasseurs"}
        </p>
      </div>

      <Tabs defaultValue="zone" value={activeTab} onValueChange={setActiveTab} className="scodi-table-tabs w-full gap-3">
        <TabsList className="shrink-0 grid w-full grid-cols-1 sm:grid-cols-2 h-auto gap-1">
          <TabsTrigger
            value="zone"
            onClick={() => {
              setActiveTab("zone");
              navigate("/sector-hunters");
            }}
          >
            Chasseurs enregistrés
          </TabsTrigger>
          <TabsTrigger
            value="all"
            onClick={() => {
              setActiveTab("all");
              // Lien avec la barre latérale "Gestion Chasseurs"
              navigate("/sector-hunters?tab=all");
            }}
          >
            Liste Nationale des Chasseurs
          </TabsTrigger>
        </TabsList>

        <TabsContent value="zone" className="scodi-table-tab-panel mt-0">
          <Card className="scodi-table-card">
            <CardHeader className="shrink-0 p-4 sm:p-5">
              <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-4">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <CardTitle className="text-lg sm:text-xl leading-snug">Chasseurs Enregistrés (Par le secteur)</CardTitle>
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 whitespace-nowrap">Portée: Secteur (créés par vous)</span>
                  <span className="text-xs text-muted-foreground whitespace-nowrap">{filteredHunters.length} résultat(s)</span>
                </div>
                <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full lg:w-auto">
                  <div className="relative w-full sm:w-64">
                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="Rechercher (liste du secteur)..."
                      className="pl-8 w-full"
                      value={searchSectorTerm}
                      onChange={(e) => setSearchSectorTerm(e.target.value)}
                    />
                  </div>
                  {(user && ["admin","agent","sub-agent","brigade","triage","poste-control","sous-secteur"].includes(user.role)) && (
                    <Button onClick={() => setShowAddHunterForm(true)} className="w-full sm:w-auto justify-center">
                      <Plus className="h-4 w-4 mr-2 shrink-0" />
                      Ajouter un Chasseur
                    </Button>
                  )}
                  {showExportCsv && (
                    <Button
                      variant="outline"
                      disabled={!canExportCsv}
                      title={!canExportCsv ? "Export désactivé par l'administrateur" : undefined}
                      onClick={exportSectorCsv}
                      className="w-full sm:w-auto justify-center"
                    >
                      <FileDown className="h-4 w-4 mr-2 shrink-0" /> CSV
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {isLoading ? (
                <div className="flex-1 flex justify-center items-center h-32">
                  <p>Chargement des chasseurs...</p>
                </div>
              ) : error ? (
                <div className="flex-1 flex justify-center items-center h-32">
                  <p className="text-destructive">
                    Erreur lors du chargement des chasseurs. Veuillez réessayer.
                  </p>
                </div>
              ) : filteredHunters.length === 0 ? (
                <div className="flex-1 flex justify-center items-center h-32">
                  <p>Aucun chasseur trouvé.</p>
                </div>
              ) : (
                <div className="scodi-table-scroll" id="sector-hunters-table">
                  <table className="w-full">
                    <thead className="sticky top-0 z-10 bg-slate-50">
                      <tr className="border-b">
                        <th className="text-left py-2 px-2">ID</th>
                        <th className="text-left py-2 px-2">Nom</th>
                        <th className="text-left py-2 px-2">Prénom</th>
                        <th className="text-left py-2 px-2">N° d'identification</th>
                        <th className="text-left py-2 px-2">Téléphone</th>
                        <th className="text-left py-2 px-2">Catégorie</th>
                        <th className="text-left py-2 px-2">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredHunters.map((hunter: Hunter) => (
                        <tr key={hunter.id} className="border-b">
                          <td className="py-2 px-2">{hunter.id}</td>
                          <td className="py-2 px-2">{hunter.lastName}</td>
                          <td className="py-2 px-2">{hunter.firstName}</td>
                          <td className="py-2 px-2">{hunter.idNumber}</td>
                          <td className="py-2 px-2">{hunter.phone}</td>
                          <td className="py-2 px-2">
                            <Badge variant={
                              hunter.category === 'resident' ? 'default' :
                              hunter.category === 'coutumier' ? 'secondary' :
                              hunter.category === 'touristique' ? 'destructive' : 'outline'
                            }>
                              {hunter.category === 'resident' ? 'Résident' :
                               hunter.category === 'coutumier' ? 'Coutumier' :
                               hunter.category === 'touristique' ? 'Touristique' : hunter.category}
                            </Badge>
                          </td>
                          <td className="py-2 px-2">
                            <div className="flex space-x-2">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 w-8 p-0 rounded-lg border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                                onClick={() => setSelectedHunterId(hunter.id)}
                                title="Voir les détails du chasseur"
                                aria-label="Voir les détails du chasseur"
                              >
                                <Settings2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="all" className="scodi-table-tab-panel mt-0">
          <Card className="scodi-table-card">
            <CardHeader className="shrink-0 p-4 sm:p-5">
              <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-4">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <CardTitle className="text-lg sm:text-xl leading-snug">Liste Nationale des Chasseurs</CardTitle>
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 whitespace-nowrap">Portée: Nationale</span>
                  <span className="text-xs text-muted-foreground whitespace-nowrap">{filteredNationalHunters.length} résultat(s)</span>
                </div>
                <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full lg:w-auto">
                  <div className="relative w-full sm:w-64">
                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="Rechercher (liste nationale)..."
                      className="pl-8 w-full"
                      value={searchNationalTerm}
                      onChange={(e) => setSearchNationalTerm(e.target.value)}
                    />
                  </div>
                  {(user && ["admin","agent","sub-agent","brigade","triage","poste-control","sous-secteur"].includes(user.role)) && (
                    <Button onClick={() => setShowAddHunterForm(true)} className="w-full sm:w-auto justify-center">
                      <Plus className="h-4 w-4 mr-2 shrink-0" />
                      Ajouter un Chasseur
                    </Button>
                  )}
                  {showExportCsv && (
                    <Button
                      variant="outline"
                      disabled={!canExportCsv}
                      title={!canExportCsv ? "Export désactivé par l'administrateur" : undefined}
                      onClick={exportNationalCsv}
                      className="w-full sm:w-auto justify-center"
                    >
                      <FileDown className="h-4 w-4 mr-2 shrink-0" /> CSV
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {nationalLoading ? (
                <div className="flex-1 flex justify-center items-center h-32">
                  <p>Chargement des chasseurs...</p>
                </div>
              ) : nationalError ? (
                <div className="flex-1 flex justify-center items-center h-32">
                  <p className="text-destructive text-center">
                    Erreur lors du chargement de la liste nationale des chasseurs. Veuillez réessayer.
                  </p>
                </div>
              ) : filteredNationalHunters.length === 0 ? (
                <div className="flex-1 flex justify-center items-center h-32">
                  <p>Aucun chasseur trouvé.</p>
                </div>
              ) : (
                <div className="scodi-table-scroll" id="national-hunters-table">
                  <table className="w-full">
                    <thead className="sticky top-0 z-10 bg-slate-50">
                      <tr className="border-b">
                        <th className="text-left py-2 px-2">Nom</th>
                        <th className="text-left py-2 px-2">Prénom</th>
                        <th className="text-left py-2 px-2">N° d'identification</th>
                        <th className="text-left py-2 px-2">Téléphone</th>
                        <th className="text-left py-2 px-2">Région</th>
                        {showDepartementCol && (
                          <th className="text-left py-2 px-2">Département</th>
                        )}
                        <th className="text-left py-2 px-2">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredNationalHunters.map((hunter: Hunter) => (
                        <tr key={hunter.id} className="border-b">
                          <td className="py-2 px-2">
                            <div className="flex items-center gap-2">
                              <Avatar className="h-6 w-6">
                                <AvatarFallback className="bg-amber-100 text-amber-600">
                                  <User className="h-3.5 w-3.5" />
                                </AvatarFallback>
                              </Avatar>
                              <span>{hunter.lastName}</span>
                            </div>
                          </td>
                          <td className="py-2 px-2">{hunter.firstName}</td>
                          <td className="py-2 px-2">{hunter.idNumber}</td>
                          <td className="py-2 px-2">{hunter.phone}</td>
                          <td className="py-2 px-2">{hunter.region || "Non définie"}</td>
                          {showDepartementCol && (
                            <td className="py-2 px-2">{(hunter as any)?.departement || "Non défini"}</td>
                          )}
                          <td className="py-2 px-2">
                            <div className="flex space-x-2">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 w-8 p-0 rounded-lg border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                                onClick={() => setSelectedHunterId(hunter.id)}
                                title="Voir les détails du chasseur"
                                aria-label="Voir les détails du chasseur"
                              >
                                <Settings2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {selectedHunterId && (
        <HunterDetails
          hunterId={selectedHunterId}
          open={!!selectedHunterId}
          onClose={() => setSelectedHunterId(null)}
        />
      )}

      {/* Formulaire d'ajout de chasseur */}
      <HunterForm
        open={showAddHunterForm}
        onClose={() => setShowAddHunterForm(false)}
      />
    </div>
  );
}
