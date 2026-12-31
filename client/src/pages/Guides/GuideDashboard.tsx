import { useEffect, useState } from "react";
import AgentTopHeader from "@/components/layout/AgentTopHeader";
import AlerteDomainActionCard from "@/components/alerte/AlerteDomainActionCard";
import { useLocation } from "wouter";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { LinkIcon, Search, User, Users, Eye, BadgeCheck, XCircle, Target, Crosshair, Home, ClipboardList, Plus, X, User as UserIcon, FileText, UserPlus, BookOpen, ArrowLeft, Lock } from "lucide-react";
import { useNavMenuPolicy } from "@/hooks/useNavMenuPolicy";
import { motion, AnimatePresence } from "framer-motion";
import PermitQuitusModal from "@/components/permits/PermitQuitusModal";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import AssociateHunters from "@/components/guides/AssociateHunters";
import { apiRequest } from "@/lib/queryClient";
import { readOfflineSnapshot, writeOfflineSnapshot } from "@/lib/offlineSnapshotCache";
import { isNetworkLikelyOffline } from "@/lib/pwaUtils";
import { getAppLogo } from "@/utils/environment";
import { useAppBranding } from "@/lib/domainIcons";
import CitesMobileScrollArea from "@/pages/Cites/CitesMobileScrollArea";

// Types basés sur l'API réelle
type Hunter = {
  id: number;
  firstName: string;
  lastName: string;
  region: string | null;
  departement?: string | null;
};

type GuideHunter = {
  id: number; // association id
  guideId: number;
  hunterId: number;
  associatedAt: string;
  hunter?: Hunter;
};

type Tax = {
  id: number;
  taxNumber: string;
  hunterId: number;
  permitId?: number | null;
  issueDate?: string | null;
  animalType: string;
  quantity: number;
  location: string;
  amount: string | number;
  createdAt?: string;
  // issuer/hunter fields may be present per backend selection, but we only need basics here
  hunterFirstName?: string | null;
  hunterLastName?: string | null;
};

// Suppression du type Alert car l'onglet Alertes est retiré

export default function GuideDashboard() {
  const { user } = useAuth();
  const [searchQuery, setSearchQuery] = useState("");
  const [taxSearchQuery, setTaxSearchQuery] = useState("");
  const queryClient = useQueryClient();
  const [openPermit, setOpenPermit] = useState(false);
  const [selectedPermit, setSelectedPermit] = useState<any | null>(null);
  const [selectedHunter, setSelectedHunter] = useState<any | null>(null);
  const [activeTab, setActiveTab] = useState<'home' | 'hunters' | 'declarations'>('home');
  const [showAssociateModal, setShowAssociateModal] = useState(false);
  const [location, setLocation] = useLocation();
  const { isMenuPageVisible, isMenuPageLocked } = useNavMenuPolicy();
  const branding = useAppBranding();

  useEffect(() => {
    document.title = "Espace Guide de Chasse | SCoDiPP - Systeme de Control";
  }, []);

  // Sync activeTab with URL path (en respectant visibilité et verrouillage SuperAdmin)
  useEffect(() => {
    if (location === '/guide/hunters' && isMenuPageVisible('hunters') && !isMenuPageLocked('hunters')) {
      setActiveTab('hunters');
    } else if (location === '/guide/declarations' && isMenuPageVisible('guide-declarations') && !isMenuPageLocked('guide-declarations')) {
      setActiveTab('declarations');
    } else {
      setActiveTab('home');
    }
  }, [location, isMenuPageVisible, isMenuPageLocked]);

  // Données réelles: guide connecté puis ses chasseurs associés (snapshot instantané + cache persistant sans rechargement au changement d'onglet)
  const isHuntingGuide = user?.role === "hunting-guide";
  const { data: guideInfo } = useQuery<{ id: number } | undefined>({
    queryKey: ["/api/guides", user?.id, "lite"],
    initialData: () => readOfflineSnapshot<{ id: number }>(user?.id, "guide_lite")?.data,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const existing = readOfflineSnapshot<{ id: number }>(user?.id, "guide_lite")?.data;
      try {
        const res = await apiRequest<{ id: number }>({
          url: `/api/guides/${user?.id}?includePhoto=false`,
          method: "GET",
        });
        if (res && typeof res === "object" && !Array.isArray(res) && res.id) {
          if (!isNetworkLikelyOffline()) {
            writeOfflineSnapshot(user?.id, "guide_lite", res);
          }
          return res;
        }
        return existing;
      } catch (err) {
        if (existing || isNetworkLikelyOffline()) return existing;
        throw err;
      }
    },
    enabled: !!user?.id && isHuntingGuide,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
    refetchIntervalInBackground: false,
    staleTime: 5 * 60_000,
  });

  const { data: associatedHunters = [], isLoading } = useQuery<GuideHunter[]>({
    queryKey: ["/api/guides", guideInfo?.id, "hunters"],
    initialData: () => readOfflineSnapshot<GuideHunter[]>(user?.id, "guide_hunters")?.data,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const existing = readOfflineSnapshot<GuideHunter[]>(user?.id, "guide_hunters")?.data;
      try {
        const res = await apiRequest<GuideHunter[]>({
          url: `/api/guides/${guideInfo?.id}/hunters`,
          method: "GET",
        });
        const list = Array.isArray(res) ? res : [];
        if (isNetworkLikelyOffline()) {
          return list.length > 0 ? list : (existing ?? list);
        }
        writeOfflineSnapshot(user?.id, "guide_hunters", list);
        return list;
      } catch (err) {
        if (existing) return existing;
        if (isNetworkLikelyOffline()) return [];
        throw err;
      }
    },
    enabled: !!guideInfo?.id,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
    refetchIntervalInBackground: false,
    staleTime: 60_000,
  });

  // Déclarations (taxes) de tous les chasseurs associés au guide
  const hunterIds = associatedHunters.map(a => a.hunterId).filter(Boolean);
  const { data: declarations = [], isLoading: isLoadingDeclarations } = useQuery<Tax[]>({
    queryKey: ["/api/taxes", "by-associated-hunters", hunterIds],
    enabled: hunterIds.length > 0,
    initialData: () => readOfflineSnapshot<Tax[]>(user?.id, "guide_taxes")?.data,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const existing = readOfflineSnapshot<Tax[]>(user?.id, "guide_taxes")?.data;
      try {
        const lists: Tax[][] = await Promise.all(
          hunterIds.map((hid) =>
            apiRequest<Tax[]>({ url: `/api/taxes/hunter/${hid}`, method: "GET" }).catch(() => [])
          )
        );
        const flat: Tax[] = lists.flat();
        // Trier par createdAt ou issueDate desc
        const sorted = flat.sort((a, b) => {
          const da = new Date(a.createdAt || a.issueDate || 0).getTime();
          const db = new Date(b.createdAt || b.issueDate || 0).getTime();
          return db - da;
        });
        if (isNetworkLikelyOffline()) {
          return sorted.length > 0 ? sorted : (existing ?? sorted);
        }
        writeOfflineSnapshot(user?.id, "guide_taxes", sorted);
        return sorted;
      } catch (err) {
        if (existing) return existing;
        if (isNetworkLikelyOffline()) return [];
        throw err;
      }
    },
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
    refetchIntervalInBackground: false,
    staleTime: 5 * 60_000,
  });

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchQuery(e.target.value);
  };

  const filteredHunters = associatedHunters.filter((assoc) => {
    const fullName = `${assoc.hunter?.firstName ?? ""} ${assoc.hunter?.lastName ?? ""}`.trim().toLowerCase();
    const region = (assoc.hunter?.region ?? "").toLowerCase();
    const departement = (assoc.hunter?.departement ?? "").toLowerCase();
    const q = searchQuery.toLowerCase();
    return fullName.includes(q) || region.includes(q) || departement.includes(q);
  });

  // Récupérer les permis pour tous les chasseurs associés (batch)
  const { data: permitsByHunter = {}, isLoading: loadingPermits } = useQuery<Record<number, any[]>>({
    queryKey: ["/api/permits", "by-associated-hunters", hunterIds],
    enabled: hunterIds.length > 0,
    initialData: () => readOfflineSnapshot<Record<number, any[]>>(user?.id, "guide_permits")?.data,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const existing = readOfflineSnapshot<Record<number, any[]>>(user?.id, "guide_permits")?.data;
      const entries = await Promise.all(
        associatedHunters.map(async (a) => {
          try {
            const res = await apiRequest<any>({ url: `/api/permits/hunter/${a.hunterId}`, method: "GET" });
            const list = Array.isArray(res) ? res : (res?.data ?? []);
            return [a.hunterId, list] as const;
          } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
            return [a.hunterId, existing?.[a.hunterId] ?? []] as const;
           }
        })
      );
      const map = Object.fromEntries(entries) as Record<number, any[]>;
      const hasAny = Object.values(map).some((arr) => Array.isArray(arr) && arr.length > 0);
      if (isNetworkLikelyOffline()) {
        return hasAny ? map : (existing ?? map);
      }
      writeOfflineSnapshot(user?.id, "guide_permits", map);
      return map;
    },
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
  });

  const openPermitDialog = (permit: any, hunter: any) => {
    setSelectedPermit(permit);
    setSelectedHunter(hunter);
    setOpenPermit(true);
  };

  const filteredDeclarations = declarations.filter((tax) => {
    const q = taxSearchQuery.trim().toLowerCase();
    if (!q) return true;
    const hunterName = `${tax.hunterFirstName || ""} ${tax.hunterLastName || ""}`.toLowerCase();
    const species = String(tax.animalType || "").toLowerCase();
    const taxNum = String(tax.taxNumber || "").toLowerCase();
    return hunterName.includes(q) || species.includes(q) || taxNum.includes(q);
  });

  const totalTaxQty = filteredDeclarations.reduce((sum, t) => sum + (Number(t.quantity) || 0), 0);

  return (
    <div data-status-bar-color="#064E3B" className="fixed inset-0 flex flex-col overflow-hidden bg-slate-50">
      <AgentTopHeader />

      {activeTab === 'home' ? (
        <div
          className="flex-1 min-h-0 flex flex-col justify-between overflow-hidden px-4 pt-1.5"
          style={{ paddingBottom: 'calc(4.5rem + env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="flex flex-col justify-center gap-2 sm:gap-3 my-auto">
            {/* Logo and Title */}
            <div className="flex flex-col items-center gap-1 pb-0.5 pt-0.5">
              <img
                src={branding.appLogoUrl}
                alt={branding.appName}
                className="h-11 sm:h-14 object-contain"
              />
              <p className="max-w-xs text-center text-[11px] font-bold leading-tight text-gray-700">
                {branding.appSubtitle}
              </p>
            </div>

            {/* Action Icons Grid - épuré sans cartes blanches, calé au viewport sans défilement */}
            <div className="relative z-10 mx-auto w-full max-w-md pt-0.5">
              <div className="grid grid-cols-2 gap-x-4 gap-y-3.5 sm:gap-x-6 sm:gap-y-5">
                {(() => {
                  const showAssociate = isMenuPageVisible('associate-hunters');
                  const lockAssociate = isMenuPageLocked('associate-hunters');
                  const showReports = isMenuPageVisible('hunting-activities');
                  const lockReports = isMenuPageLocked('hunting-activities');
                  const showHunters = isMenuPageVisible('hunters');
                  const lockHunters = isMenuPageLocked('hunters');
                  const showDeclarations = isMenuPageVisible('guide-declarations');
                  const lockDeclarations = isMenuPageLocked('guide-declarations');
                  return (
                    <>
                {/* Associer un chasseur */}
                {showAssociate && (
                <motion.button
                  whileTap={!lockAssociate ? { scale: 0.95 } : {}}
                  disabled={lockAssociate}
                  onClick={() => { if (!lockAssociate) setShowAssociateModal(true); }}
                  className={`group relative flex flex-col items-center justify-center gap-1.5 sm:gap-2 rounded-2xl bg-transparent p-1.5 sm:p-2 text-center transition-transform ${
                    !lockAssociate ? 'hover:scale-[1.03] active:scale-95 cursor-pointer' : 'opacity-65 cursor-not-allowed grayscale'
                  }`}
                >
                  <div className="relative h-[72px] w-[72px] sm:h-24 sm:w-24 flex items-center justify-center shrink-0">
                    <img
                      src="/assets/icons/guide/associer-chasseur.png?v=2"
                      alt="Associer un chasseur"
                      width={96}
                      height={96}
                      decoding="async"
                      className="h-[72px] w-[72px] sm:h-24 sm:w-24 object-contain select-none pointer-events-none drop-shadow-sm"
                    />
                    {lockAssociate && (
                      <span className="absolute -top-1 -right-1 h-6 w-6 rounded-full bg-slate-200 text-slate-700 border-2 border-slate-50 flex items-center justify-center shadow-xs" title="Verrouillé">
                        <Lock className="h-3 w-3" />
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="block text-[13px] sm:text-sm font-bold text-slate-800 leading-tight">Associer</span>
                    <span className="block text-[11px] font-medium text-slate-500 mt-0.5">un chasseur</span>
                  </div>
                </motion.button>
                )}

                {/* Prélèvement */}
                {showReports && (
                <motion.button
                  whileTap={!lockReports ? { scale: 0.95 } : {}}
                  disabled={lockReports}
                  onClick={() => { if (!lockReports) setLocation('/hunting-activities'); }}
                  className={`group relative flex flex-col items-center justify-center gap-1.5 sm:gap-2 rounded-2xl bg-transparent p-1.5 sm:p-2 text-center transition-transform ${
                    !lockReports ? 'hover:scale-[1.03] active:scale-95 cursor-pointer' : 'opacity-65 cursor-not-allowed grayscale'
                  }`}
                >
                  <div className="relative h-[72px] w-[72px] sm:h-24 sm:w-24 flex items-center justify-center shrink-0">
                    <img
                      src="/assets/icons/hunter/prelevement.png"
                      alt="Prélèvement"
                      width={96}
                      height={96}
                      decoding="async"
                      className="h-[72px] w-[72px] sm:h-24 sm:w-24 object-contain select-none pointer-events-none drop-shadow-sm"
                    />
                    {lockReports && (
                      <span className="absolute -top-1 -right-1 h-6 w-6 rounded-full bg-slate-200 text-slate-700 border-2 border-slate-50 flex items-center justify-center shadow-xs" title="Verrouillé">
                        <Lock className="h-3 w-3" />
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="block text-[13px] sm:text-sm font-bold text-slate-800 leading-tight">Prélèvement</span>
                  </div>
                </motion.button>
                )}

                {/* Mes chasseurs */}
                {showHunters && (
                <motion.button
                  whileTap={!lockHunters ? { scale: 0.95 } : {}}
                  disabled={lockHunters}
                  onClick={() => {
                    if (lockHunters) return;
                    setLocation(showAssociate && !lockAssociate ? '/guides/associate-hunters' : '/guide/hunters');
                  }}
                  className={`group relative flex flex-col items-center justify-center gap-1.5 sm:gap-2 rounded-2xl bg-transparent p-1.5 sm:p-2 text-center transition-transform ${
                    !lockHunters ? 'hover:scale-[1.03] active:scale-95 cursor-pointer' : 'opacity-65 cursor-not-allowed grayscale'
                  }`}
                >
                  <div className="relative h-[72px] w-[72px] sm:h-24 sm:w-24 flex items-center justify-center shrink-0">
                    <img
                      src="/assets/icons/guide/mes-chasseurs.png"
                      alt="Mes chasseurs"
                      width={96}
                      height={96}
                      decoding="async"
                      className="h-[72px] w-[72px] sm:h-24 sm:w-24 object-contain select-none pointer-events-none drop-shadow-sm"
                    />
                    {lockHunters && (
                      <span className="absolute -top-1 -right-1 h-6 w-6 rounded-full bg-slate-200 text-slate-700 border-2 border-slate-50 flex items-center justify-center shadow-xs" title="Verrouillé">
                        <Lock className="h-3 w-3" />
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="block text-[13px] sm:text-sm font-bold text-slate-800 leading-tight">Mes chasseurs</span>
                    <span className="block text-[11px] font-medium text-slate-500 mt-0.5">{associatedHunters.length} associé{associatedHunters.length !== 1 ? 's' : ''}</span>
                  </div>
                </motion.button>
                )}

                {/* Déclarations taxes */}
                {showDeclarations && (
                <motion.button
                  whileTap={!lockDeclarations ? { scale: 0.95 } : {}}
                  disabled={lockDeclarations}
                  onClick={() => {
                    if (lockDeclarations) return;
                    setActiveTab('declarations');
                    setLocation('/guide/declarations');
                  }}
                  className={`group relative flex flex-col items-center justify-center gap-1.5 sm:gap-2 rounded-2xl bg-transparent p-1.5 sm:p-2 text-center transition-transform ${
                    !lockDeclarations ? 'hover:scale-[1.03] active:scale-95 cursor-pointer' : 'opacity-65 cursor-not-allowed grayscale'
                  }`}
                >
                  <div className="relative h-[72px] sm:h-24 flex items-center justify-center shrink-0">
                    <img
                      src="/assets/icons/guide/declarations-taxes.png"
                      alt="Déclarations taxes"
                      width={184}
                      height={84}
                      decoding="async"
                      className="h-[64px] sm:h-[84px] w-auto max-w-[152px] sm:max-w-[192px] object-contain rounded-xl select-none pointer-events-none drop-shadow-sm"
                    />
                    {lockDeclarations && (
                      <span className="absolute -top-1 -right-1 h-6 w-6 rounded-full bg-slate-200 text-slate-700 border-2 border-slate-50 flex items-center justify-center shadow-xs" title="Verrouillé">
                        <Lock className="h-3 w-3" />
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="block text-[13px] sm:text-sm font-bold text-slate-800 leading-tight">Déclarations</span>
                    <span className="block text-[11px] font-medium text-slate-500 mt-0.5">taxes</span>
                  </div>
                </motion.button>
                )}
                    </>
                  );
                })()}
              </div>
            </div>
          </div>

          {/* Footer Blasons calé en bas sans déborder */}
          <div className="mt-1 flex items-center justify-center gap-6 py-1.5 border-t border-slate-200 shrink-0">
            <img src={branding.emblemLeftUrl} alt="Blason" className="h-10 sm:h-14 object-contain opacity-70" />
            <img
              src={branding.emblemRightUrl || getAppLogo()}
              alt="Eaux et Forêts"
              className="h-10 sm:h-14 object-contain mix-blend-multiply opacity-70"
            />
          </div>
        </div>
      ) : (
      <CitesMobileScrollArea
        itemCount={
          activeTab === 'hunters'
            ? filteredHunters.length
            : filteredDeclarations.length
        }
        endLabel={
          activeTab === 'hunters'
            ? 'Fin des chasseurs associés'
            : 'Fin des taxes'
        }
        contentClassName="space-y-4 px-3 sm:px-4 pb-28 pt-3 sm:pt-4"
      >

        {activeTab === 'hunters' && (
          <div className="space-y-4">
            <div className="flex items-center gap-2.5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => { setActiveTab('home'); setLocation('/guide'); }}
                className="h-9 w-9 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 shrink-0"
                aria-label="Retour"
              >
                <ArrowLeft className="h-4 w-4" />
              </Button>
              <h2 className="text-lg sm:text-xl font-bold text-slate-800 flex items-center gap-2 truncate">
                <Users className="w-5 h-5 text-green-600 shrink-0" />
                <span className="truncate">Mes Chasseurs Associés</span>
              </h2>
            </div>
            <div className="mt-4">
            {!isNetworkLikelyOffline() && (isLoading || loadingPermits) && associatedHunters.length === 0 ? (
              <div className="py-8 text-center text-muted-foreground bg-white rounded-lg border">Chargement…</div>
            ) : filteredHunters.length === 0 ? (
              <div className="py-8 text-center text-muted-foreground bg-white rounded-lg border">Aucun chasseur associé</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredHunters.flatMap((assoc) => {
                  const list = (permitsByHunter as any)[assoc.hunterId] as any[] | undefined;
                  if (!Array.isArray(list) || list.length === 0) {
                    return [(
                      <div key={`${assoc.id}-no-permit`} className="p-3 rounded-xl border border-slate-200 bg-white">
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-bold text-slate-800 truncate">
                            {assoc.hunter?.firstName} {assoc.hunter?.lastName}
                          </span>
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
                            Aucun permis
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500">Chasseur associé</div>
                      </div>
                    )];
                  }
                  const normalizeCategory = (p: any) => {
                    const raw = (p?.categoryId ?? p?.type ?? '').toString();
                    if (raw === 'petite-chasse' || raw === 'sportif-petite-chasse') return 'Petite chasse';
                    if (raw === 'grande-chasse') return 'Grande chasse';
                    if (raw === 'gibier-eau' || raw === 'special-gibier-eau') return "Gibier d'eau";
                    return raw || 'Catégorie';
                  };
                  return list.map((permit) => {
                    const cat = normalizeCategory(permit);
                    const isActive = permit.status === 'active';
                    return (
                      <div key={`${assoc.id}-${permit.id}`} className={`p-3 rounded-xl border ${isActive ? 'border-green-300 bg-green-50' : 'border-slate-200 bg-white'}`}>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-bold text-slate-800">N° {permit.permitNumber}</span>
                          {isActive ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-green-100 text-green-800 border border-green-200">
                              Actif
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[10px] text-slate-500 mb-2">Catégorie: {cat}</div>
                        <div className="flex items-center justify-between mt-2 pt-2 border-t border-slate-100/50">
                          <div className="text-[11px] font-medium text-slate-700 truncate max-w-[70%]">
                            {assoc.hunter?.firstName} {assoc.hunter?.lastName}
                          </div>
                          <button onClick={() => openPermitDialog(permit, assoc.hunter)} className="text-[10px] font-bold text-emerald-600 hover:text-emerald-700 flex items-center gap-1">
                            <Eye className="h-3 w-3" /> Voir
                          </button>
                        </div>
                      </div>
                    );
                  });
                })}
              </div>
            )}
        </div>
        </div>
        )}

        {activeTab === 'declarations' && (
          <div className="max-w-4xl mx-auto w-full space-y-3.5">
            {/* En-tête compact + recherche + indicateurs dynamiques */}
            <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 sm:p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => { setActiveTab('home'); setLocation('/guide'); }}
                    className="h-9 w-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 shrink-0"
                    aria-label="Retour"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </Button>
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-xl font-bold text-slate-900 flex items-center gap-2 truncate">
                      <ClipboardList className="w-5 h-5 text-emerald-600 shrink-0" />
                      <span className="truncate">Déclarations et Taxes</span>
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">
                      Taxes d&apos;abattage payées par vos chasseurs associés
                    </p>
                  </div>
                </div>
                {isMenuPageVisible('apk-declare-plus') && (
                <Button
                  type="button"
                  size="sm"
                  disabled={isMenuPageLocked('apk-declare-plus')}
                  onClick={() => {
                    if (!isMenuPageLocked('apk-declare-plus')) setLocation('/hunting-reports?new=true');
                  }}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl h-9 px-3 text-xs font-semibold shrink-0 disabled:bg-slate-400"
                >
                  {!isMenuPageLocked('apk-declare-plus') ? (
                    <Plus className="w-3.5 h-3.5 mr-1" />
                  ) : (
                    <Lock className="w-3.5 h-3.5 mr-1" />
                  )}
                  Déclarer
                </Button>
                )}
              </div>

              {/* Cartes de synthèse sobres et naturelles (Taxes & Quotas ; montant affiché individuellement par abattage) */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-center">
                  <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Taxes</div>
                  <div className="text-base sm:text-lg font-bold text-slate-900 mt-0.5">{filteredDeclarations.length}</div>
                </div>
                <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-center">
                  <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Quotas</div>
                  <div className="text-base sm:text-lg font-bold text-slate-900 mt-0.5">{totalTaxQty}</div>
                </div>
              </div>

              {/* Barre de recherche instantanée */}
              {declarations.length > 0 && (
                <div className="relative">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    value={taxSearchQuery}
                    onChange={(e) => setTaxSearchQuery(e.target.value)}
                    placeholder="Filtrer par espèce, chasseur ou n° de taxe..."
                    className="pl-9 h-10 rounded-xl bg-slate-50 border-slate-200 text-sm focus:bg-white"
                  />
                </div>
              )}
            </div>

            {/* Liste fluide des taxes */}
            {isLoadingDeclarations && declarations.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-slate-500 text-sm">
                Chargement...
              </div>
            ) : declarations.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-slate-500 text-sm">
                Aucune taxe d&apos;abattage trouvée pour vos chasseurs associés.
              </div>
            ) : filteredDeclarations.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center text-slate-500 text-sm">
                Aucun résultat pour « {taxSearchQuery} ».
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredDeclarations.map(tax => {
                  let permitNumber = "Non spécifié";
                  if (tax.hunterId && (permitsByHunter as any)[tax.hunterId]) {
                    const hunterPermits = (permitsByHunter as any)[tax.hunterId] as any[];
                    const permit = hunterPermits.find(p => p.id === tax.permitId);
                    if (permit) {
                      permitNumber = permit.permitNumber;
                    } else if (hunterPermits.length > 0) {
                      permitNumber = hunterPermits[0].permitNumber;
                    }
                  }

                  return (
                    <div key={tax.id} className="bg-white rounded-2xl border border-slate-200/90 p-3.5 shadow-xs hover:border-emerald-200 transition-colors flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-900 text-sm truncate">
                            {tax.animalType}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">
                            ×{tax.quantity}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 truncate">
                          Chasseur : <span className="font-semibold text-slate-800">{tax.hunterFirstName} {tax.hunterLastName}</span>
                        </p>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                          <span>Permis : <span className="font-semibold text-slate-700">{permitNumber}</span></span>
                          {tax.taxNumber && <span>Taxe : {tax.taxNumber}</span>}
                        </div>
                      </div>
                      <div className="text-right flex flex-col justify-between items-end shrink-0 gap-1">
                        <Badge variant="outline" className="text-emerald-700 bg-emerald-50 border-emerald-200 text-xs font-bold whitespace-nowrap">
                          {Number(tax.amount).toLocaleString()} FCFA
                        </Badge>
                        {(tax.createdAt || tax.issueDate) && (
                          <span className="text-[10px] text-slate-400">
                            {new Date(tax.createdAt || tax.issueDate || '').toLocaleDateString('fr-FR')}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

      </CitesMobileScrollArea>
      )}

      {/* Dialog Quitus harmonisé (identique au compte Chasseur) */}
      <PermitQuitusModal
        open={openPermit}
        onOpenChange={setOpenPermit}
        permit={selectedPermit}
        hunter={selectedHunter}
      />

      {/* Modal Associer un chasseur */}
      {guideInfo?.id && (
        <AssociateHunters 
          guideId={String(guideInfo.id)} 
          open={showAssociateModal} 
          onOpenChange={setShowAssociateModal}
          onAssociationComplete={() => {
            queryClient.invalidateQueries({ queryKey: ["/api/guides"] });
            queryClient.invalidateQueries({ queryKey: ["/api/permits", "by-associated-hunters"] });
            queryClient.invalidateQueries({ queryKey: ["/api/taxes", "by-associated-hunters"] });
          }}
        />
      )}
    </div>
  );
}