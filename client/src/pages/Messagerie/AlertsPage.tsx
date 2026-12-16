import { NatureIcon } from "@/components/icons/AlertNatureIcons";
import AgentTopHeader from "@/components/layout/AgentTopHeader";
import CameraCaptureModal from "@/components/messaging/CameraCaptureModal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { format, formatDistanceToNow } from "date-fns";
import { fr } from "date-fns/locale";
import { ArrowLeft, ArrowUpDown, Bell, Camera, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock, Filter, Info, Loader2, MapPin, MessageSquare, Mic, Paperclip, Phone, Plus, RefreshCw, Search, Square, Trash2, User, X } from "lucide-react";
import React, { useEffect, useMemo, useState } from "react";
import { useLocation as useWouterLocation } from "wouter";

import { useNotifications, dismissSystemNotification, clearAllSystemNotifications } from "@/hooks/use-notifications";
import { createOfflineAlert, queueOfflineDeleteAlert, queueOfflineMarkAlertRead, cancelPendingAlert } from "@/lib/offlineCrud";
import { DatabaseManager } from "@/lib/pwaUtils";
import { captureFastGps, getSharedLastGpsFix, startGpsWarmup, FAST_GPS_MAX_AGE_MS } from "@/lib/fastGps";
import { compressImageFileToWebp } from "@/lib/imageCompression";
import { getAlertStatusMeta, normalizeAlertTreatmentStatus, type AlertTreatmentStatus } from "@/utils/alertStatus";

// Type pour l'état de la permission
type PermissionState = 'granted' | 'denied' | 'prompt';

function formatAlertLocation(alert: {
  departement?: string | null;
  region?: string | null;
  arrondissement?: string | null;
  commune?: string | null;
  localite?: string | null;
}): string {
  const dep = alert.departement ? String(alert.departement).trim().toUpperCase() : '';
  const reg = alert.region ? String(alert.region).trim() : '';
  const arr = alert.arrondissement ? String(alert.arrondissement).trim() : '';
  const com = alert.commune ? String(alert.commune).trim() : '';
  const loc = alert.localite ? String(alert.localite).trim() : '';
  const base = dep || reg ? [dep || 'NON DÉFINI', reg].filter(Boolean).join('/') : 'NON DÉFINI';
  const extras = [arr, com, loc].filter(Boolean);
  return extras.length ? `${base} · ${extras.join(' · ')}` : base;
}

interface Alert {
  id: number | string;
  title: string;
  message: string;
  type: "info" | "success" | "warning" | "error";
  nature?: "braconnage" | "trafic-bois" | "feux_de_brousse" | "autre";
  isRead: boolean;
  createdAt: string;
  isPending?: boolean;
  // Localisation dérivée des coordonnées (provenant du backend)
  region?: string | null;
  departement?: string | null;
  arrondissement?: string | null;
  commune?: string | null;
  localite?: string | null;
  // Accusés de lecture (rôles) côté expéditeur
  readByRoles?: string[];
  readByDetails?: { name: string; role: string }[];
  isDeletionRequest?: boolean;
  concernedHunters?: { id: number; name: string }[];
  imagePath?: string | null;
  audioPath?: string | null;
  treatmentStatus?: AlertTreatmentStatus;
  resolutionNote?: string | null;
  sender: {
    username: string;
    firstName: string;
    lastName: string;
    role: string;
    region?: string;
    departement?: string;
    phone?: string | null;
    grade?: string | null;
    roleMetier?: string | null;
  };
  location?: {
    latitude: number;
    longitude: number;
  };
}

interface MessageBubbleProps {
  alert: Alert;
  isExpanded: boolean;
  onLocate?: (lat: number, lon: number, title?: string) => void;
  toggleExpand: (id: number | string) => void;
  markAsRead: (id: number | string) => Promise<void>;
  deleteAlert: (id: number | string) => Promise<void>;
  getAlertTypeStyles: (type: string) => { bg: string; border: string; badge: string; icon: JSX.Element };
  getUrgencyTag: (type: string, nature?: "braconnage" | "trafic-bois" | "feux_de_brousse" | "autre", isPending?: boolean) => JSX.Element;
  getSenderRoleStyle: (sender: any) => string;
  getProvenanceLabel: (role: string) => string;
  isSent: boolean;
}

const MessageBubble: React.FC<MessageBubbleProps> = ({
  alert: alertData,
  isExpanded,
  onLocate,
  toggleExpand,
  markAsRead,
  deleteAlert,
  getAlertTypeStyles,
  getUrgencyTag,
  getSenderRoleStyle,
  getProvenanceLabel,
  isSent,
}) => {
  const { user } = useAuth();
  // L'alerte est passée directement, pas imbriquée
  const actualAlertData = alertData;

  // Actualisation toutes les 5 secondes pour rafraîchir les calculs de durée (isExpired, timeAgo)
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      setTick(t => t + 1);
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  if (!actualAlertData) {
    // Gérer le cas où les données de l'alerte réelle sont manquantes
    // Cela peut arriver si notification.alert est undefined
    console.error("[MessageBubble] actualAlertData est undefined.");
    return (
      <div className="container mx-auto px-4 py-8">
        <div className="border border-red-300 rounded-lg">
          Erreur: Données d'alerte non disponibles.
        </div>
      </div>
    );
  }

  const styles = getAlertTypeStyles(actualAlertData.type);

  // Déterminer l'expéditeur réel à partir de actualAlertData.sender
  let determinedSender: any = null;
  if (actualAlertData.sender && typeof actualAlertData.sender === 'object' && !Array.isArray(actualAlertData.sender)) {
    determinedSender = actualAlertData.sender;
  }
  const senderForDisplayAndStyle = determinedSender || {};
  const senderRoleStyle = getSenderRoleStyle(senderForDisplayAndStyle);

  // --- DEBUT BLOC DE LOGGING (adapté) ---
  if (actualAlertData && actualAlertData.id) {
    console.log(`[MessageBubble LOG] Alert ID: ${actualAlertData.id}`);
    console.log(`[MessageBubble LOG] Raw actualAlertData.sender:`, JSON.stringify(actualAlertData.sender));
    console.log(`[MessageBubble LOG] determinedSender (from actualAlertData):`, JSON.stringify(determinedSender));
    console.log(`[MessageBubble LOG] senderForDisplayAndStyle:`, JSON.stringify(senderForDisplayAndStyle));
  }
  // --- FIN BLOC DE LOGGING ---

  let formattedDateTime = 'Date inconnue';
  let timeAgo = 'Durée inconnue';

  // Utiliser actualAlertData.createdAt pour l'affichage
  const displayTimestampSource = actualAlertData.createdAt;

  if (displayTimestampSource) {
    try {
      const createdAtDate = new Date(displayTimestampSource);
      if (createdAtDate instanceof Date && !isNaN(createdAtDate.getTime())) {
        formattedDateTime = format(createdAtDate, "dd/MM/yyyy à HH:mm", { locale: fr });
        timeAgo = formatDistanceToNow(createdAtDate, { addSuffix: true, locale: fr });
      } else {
        // console.warn('Date invalide pour notification ID:', notification.id, 'source timestamp:', displayTimestampSource);
      }
    } catch (error) {
      // console.error("Erreur de traitement de la date pour notification ID:", notification.id, error);
    }
  }

  const isPending = (actualAlertData as any).isPending;
  return (
    <div
      className={`flex ${isSent ? "justify-end" : "justify-start"} mb-3 sm:mb-4`}
    >
      <div
        className={`max-w-[80%] sm:max-w-[70%] md:max-w-[60%] p-3 sm:p-4 rounded-2xl shadow-md transition-all duration-300 ${isPending
          ? "bg-amber-50 border border-amber-200 text-amber-900 border-l-4 border-l-amber-500"
          : isSent
            ? "bg-blue-100 text-gray-800"
            : "bg-gray-200 text-gray-800"
          } ${!isPending ? senderRoleStyle : ""}`}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 sm:gap-3">
            {actualAlertData.nature ? <NatureIcon nature={actualAlertData.nature} size={20} /> : styles.icon}
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-semibold text-sm sm:text-lg">
                  {(() => {
                    let title = actualAlertData.title || 'Alerte';
                    if (title === 'ALERTE FEUX_DE_BROUSSE' || title === 'Alerte feux_de_brousse') return 'Alerte Feux de Brousse';
                    if (title === 'ALERTE TRAFIC_BOIS' || title === 'Alerte trafic-bois' || title === 'Alerte trafic_bois') return 'Alerte Coupe de Bois';
                    if (title === 'ALERTE BRACONNAGE' || title === 'Alerte braconnage') return 'Alerte Braconnage';
                    if (title === 'Alerte autre') return 'Autre / Information';
                    return title;
                  })()}
                </h3>
                {getUrgencyTag(actualAlertData.type, actualAlertData.nature, isPending)}
                {!isPending && (() => {
                  const st = normalizeAlertTreatmentStatus(actualAlertData.treatmentStatus);
                  if (isSent && st === "nouvelle") return null;
                  const meta = getAlertStatusMeta(st);
                  return (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap shrink-0 ${meta.badgeClass}`}
                      title={actualAlertData.resolutionNote || meta.label}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                      {meta.label}
                    </span>
                  );
                })()}
              </div>
              <div className="flex items-center gap-2 text-xs sm:text-sm text-gray-600">
                <User className="h-3 w-3 sm:h-4 sm:w-4" />
                <span className="font-semibold">
                  {isSent ? "Envoyé par : " : "Reçu de : "}
                  {(() => {
                    const roleLower = (senderForDisplayAndStyle.role || '').toLowerCase().replace(/[_\s-]+/g, '-');
                    const isAgent = roleLower === 'agent';
                    
                    // Sender Name
                    let senderName = '';
                    if (isAgent && senderForDisplayAndStyle.grade) {
                      senderName = `${senderForDisplayAndStyle.grade} ${senderForDisplayAndStyle.lastName || ''}`.trim();
                    } else {
                      senderName = `${senderForDisplayAndStyle.firstName ?? (senderForDisplayAndStyle.username ?? 'Utilisateur inconnu')} ${senderForDisplayAndStyle.lastName || ''}`.trim();
                    }

                    // Role Label
                    let cleanRoleLabel = '';
                    if (isAgent && senderForDisplayAndStyle.roleMetier) {
                      cleanRoleLabel = senderForDisplayAndStyle.roleMetier;
                    } else if (roleLower === 'sub-agent') {
                      cleanRoleLabel = 'Agent secteur';
                    } else if (roleLower === 'agent') {
                      cleanRoleLabel = 'Agent';
                    } else {
                      cleanRoleLabel = getProvenanceLabel(senderForDisplayAndStyle.role ?? 'unknown');
                    }

                    const roleText = ` (${cleanRoleLabel})`;
                    // Pour les messages reçus, ajouter ", Lieux : Département/Région" (issus STRICTEMENT des coordonnées de l'alerte)
                    if (!isSent) {
                      const region = actualAlertData.region ? String(actualAlertData.region) : '';
                      const dep = actualAlertData.departement ? String(actualAlertData.departement).toUpperCase() : '';
                      const locationText = region || dep ? `, Lieux : ${dep || 'NON DÉFINI'}${region ? `/${region}` : ''}` : '';
                      return senderName + roleText + locationText;
                    }
                    return senderName + roleText;
                  })()}
                </span>
              </div>
              <div className="text-sm sm:text-base text-gray-500 font-medium flex items-center gap-1.5 flex-wrap">
                {isSent ? (
                  actualAlertData.isPending ? (
                    <span title="En attente de synchronisation" className="flex items-center gap-1 text-amber-600 text-xs font-semibold">
                      <Clock className="h-3.5 w-3.5 animate-pulse" />
                      <span>En attente...</span>
                    </span>
                  ) : (
                    <>
                      <span>Envoyé {timeAgo}</span>
                      <span className="ml-2">({formattedDateTime})</span>
                    </>
                  )
                ) : (
                  <>
                    <span>{timeAgo}</span>
                    <span className="ml-2">({formattedDateTime})</span>
                  </>
                )}
              </div>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => toggleExpand(actualAlertData.id)}
            className="hover:bg-gray-100 transition-colors"
          >
            {isExpanded ? <ChevronUp className="h-4 w-4 sm:h-5 sm:w-5 text-blue-600" /> : <ChevronDown className="h-4 w-4 sm:h-5 sm:w-5 text-blue-600" />}
          </Button>
        </div>

        {isExpanded && (
          <>
            <Separator className="my-2 sm:my-3 bg-gray-300" />
            <div className="text-gray-700 text-xs sm:text-sm">
              <p className="whitespace-pre-line leading-relaxed">
                {(() => {
                  const roleLower = (senderForDisplayAndStyle.role || '').toLowerCase().replace(/[_\s-]+/g, '-');
                  const isAgent = roleLower === 'agent';
                  if (isAgent && senderForDisplayAndStyle.roleMetier) {
                    return <strong className="text-blue-600">🏷️ {senderForDisplayAndStyle.roleMetier}</strong>;
                  }
                  return actualAlertData.message;
                })()}
              </p>
              
              {/* Affichage des médias dans la liste */}
              {((actualAlertData as any).imagePath || (actualAlertData as any).audioPath) && (
                <div className="mt-3 space-y-3">
                  {(actualAlertData as any).imagePath && (
                    <div className="bg-slate-50 p-2 rounded-xl border border-slate-100 inline-block">
                      <p className="text-xs font-semibold text-gray-500 mb-1 flex items-center gap-1"><Camera className="h-3 w-3" /> Photo jointe</p>
                      <img 
                        src={`/api/alerts/attachment/${(actualAlertData as any).imagePath}?token=${localStorage.getItem('token')}`} 
                        alt="Alerte média" 
                        className="max-w-full sm:max-w-xs rounded-lg max-h-48 object-contain" 
                        loading="lazy"
                      />
                    </div>
                  )}
                  {(actualAlertData as any).audioPath && (
                    <div className="bg-slate-50 p-2 rounded-xl border border-slate-100">
                      <p className="text-xs font-semibold text-gray-500 mb-1 flex items-center gap-1"><Mic className="h-3 w-3" /> Audio joint</p>
                      <audio 
                        controls 
                        src={`/api/alerts/attachment/${(actualAlertData as any).audioPath}?token=${localStorage.getItem('token')}`} 
                        className="w-full h-10 max-w-sm" 
                      />
                    </div>
                  )}
                </div>
              )}
              {actualAlertData.location && (
                <p className="text-xs sm:text-sm text-gray-600 mt-2 font-medium">
                  Position: Lat {actualAlertData.location.latitude.toFixed(4)}, Lon {actualAlertData.location.longitude.toFixed(4)}
                  {!isSent && (actualAlertData.departement || actualAlertData.region) && (
                    <>
                      {" : "}
                      {actualAlertData.departement ? String(actualAlertData.departement) : ''}
                      {actualAlertData.departement && actualAlertData.region ? ' / ' : ''}
                      {actualAlertData.region ? String(actualAlertData.region) : ''}
                    </>
                  )}
                </p>
              )}
              {actualAlertData.isDeletionRequest && actualAlertData.concernedHunters && actualAlertData.concernedHunters.length > 0 && (
                <div className="mt-3 sm:mt-4">
                  <h4 className="font-semibold text-gray-800 mb-2 text-sm sm:text-base">Chasseurs concernés:</h4>
                  <div className="space-y-2">
                    {actualAlertData.concernedHunters.map((hunter: { id: number; name: string }) => (
                      <div
                        key={hunter.id}
                        className="p-2 rounded-lg bg-red-50 border border-red-200 flex justify-between items-center text-xs sm:text-sm"
                      >
                        <div className="flex items-center gap-2">
                          <User className="h-3 w-3 sm:h-4 sm:w-4 text-red-600" />
                          <span className="text-gray-800 font-medium">{hunter.name}</span>
                        </div>
                        <Badge variant="outline" className="border-red-300 text-red-600">
                          ID: {hunter.id}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 mt-2 sm:mt-3">
              {actualAlertData.isDeletionRequest && !isSent && (
                <>
                  <Button
                    variant="destructive"
                    size="sm"
                    className="hover:bg-red-700 transition-colors rounded-lg text-xs sm:text-sm"
                  >
                    Approuver la suppression
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="border-blue-300 text-blue-600 hover:bg-blue-50 transition-colors rounded-lg text-xs sm:text-sm"
                  >
                    Rejeter
                  </Button>
                </>
              )}
              {!actualAlertData.isRead && !isSent && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => markAsRead(actualAlertData.id)}
                  className="border-blue-300 text-blue-600 hover:bg-blue-50 transition-colors rounded-lg text-xs sm:text-sm"
                >
                  Marquer comme lu
                </Button>
              )}
              {isSent && (
                <div className="ml-auto mr-2 flex items-center gap-1.5 self-center">
                  <Popover>
                    <PopoverTrigger asChild>
                      <button className="text-orange-500 hover:text-orange-600 focus:outline-none transition-colors" title="Détails de lecture">
                        <Info className="h-4 w-4" />
                      </button>
                    </PopoverTrigger>
                    <PopoverContent className="w-72 p-3 z-50 text-sm shadow-xl" align="end" side="top">
                      <div className="space-y-3">
                        {actualAlertData.region || actualAlertData.departement || actualAlertData.location || actualAlertData.arrondissement || actualAlertData.commune || actualAlertData.localite ? (
                          <div>
                            <h4 className="font-semibold text-gray-800 mb-1 border-b pb-1">Lieu précis de l'alerte</h4>
                            <div className="text-gray-600 text-xs space-y-0.5 mt-1">
                              {actualAlertData.region && <p><span className="font-medium text-gray-700">Région:</span> {actualAlertData.region}</p>}
                              {actualAlertData.departement && <p><span className="font-medium text-gray-700">Département:</span> {actualAlertData.departement}</p>}
                              <p>
                                <span className="font-medium text-gray-700">Localité:</span>{' '}
                                {[actualAlertData.arrondissement, actualAlertData.commune, actualAlertData.localite].filter(Boolean).join(' / ') || 'Non définie'}
                              </p>
                            </div>
                          </div>
                        ) : null}

                        <div>
                          <h4 className="font-semibold text-gray-800 mb-1 border-b pb-1">Destinataires ayant lu</h4>
                          <div className="max-h-32 overflow-y-auto mt-1 space-y-1.5 pr-1">
                            {Array.isArray(actualAlertData.readByRoles) && actualAlertData.readByRoles.length > 0 ? (
                              actualAlertData.readByDetails && actualAlertData.readByDetails.length > 0 ? (
                                actualAlertData.readByDetails.map((reader, idx) => (
                                  <div key={idx} className="flex justify-between items-center text-xs">
                                    <span className="text-gray-700 truncate mr-2">{reader.name}</span>
                                    <Badge variant="secondary" className="text-[10px] py-0 px-1 border-gray-200">{reader.role}</Badge>
                                  </div>
                                ))
                              ) : (
                                <p className="text-xs text-gray-500">Seuls les rôles sont disponibles : {actualAlertData.readByRoles.join(', ')}</p>
                              )
                            ) : (
                              <p className="text-xs text-gray-500">Aucun destinataire n'a encore lu ce message.</p>
                            )}
                          </div>
                        </div>
                      </div>
                    </PopoverContent>
                  </Popover>
                  <span className="text-xs text-gray-600">
                    {Array.isArray(actualAlertData.readByRoles) && actualAlertData.readByRoles.length > 0 ? "Lu" : "Non lu"}
                  </span>
                </div>
              )}
              {actualAlertData.isRead && !isSent && actualAlertData.location && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const lat = actualAlertData.location?.latitude;
                    const lon = actualAlertData.location?.longitude;
                    if (lat && lon && onLocate) {
                      onLocate(lat, lon, actualAlertData.title);
                    }
                  }}
                  className="border-green-300 text-green-600 hover:bg-green-50 transition-colors rounded-lg text-xs sm:text-sm"
                >
                  <MapPin className="h-3 w-3 sm:h-4 sm:w-4 mr-1 sm:mr-2" />
                  Localiser
                </Button>
              )}
              {(() => {
                const isAdmin = user?.role === 'admin';
                if (!isSent && !isAdmin) return null;

                const isPending = actualAlertData.isPending;
                const isExpired = Boolean(!isPending && isSent && !isAdmin && actualAlertData.createdAt && (new Date().getTime() - new Date(actualAlertData.createdAt).getTime()) / 60000 > 1.5);
                return (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => deleteAlert(actualAlertData.id)}
                    disabled={isExpired}
                    title={isExpired ? "Délai de suppression dépassé" : "Supprimer"}
                    className="border-red-300 text-red-600 hover:bg-red-50 disabled:hover:bg-transparent disabled:opacity-50 transition-colors rounded-lg text-xs sm:text-sm"
                  >
                    <Trash2 className="h-3 w-3 sm:h-4 sm:w-4 mr-1 sm:mr-2" />
                    Supprimer
                  </Button>
                );
              })()}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

function getSenderRoleStyle(sender: any) {
  if (!sender || !sender.role) {
    return "border-l-4 border-gray-500";
  }

  switch (sender.role) {
    case "hunter":
      return "border-l-4 border-green-500";
    case "hunting-guide":
      return "border-l-4 border-blue-500";
    case "agent":
      return "border-l-4 border-purple-500";
    default:
      return "border-l-4 border-gray-500";
  }
}

async function loadPendingAlertsFromDb(): Promise<Alert[]> {
  try {
    const db = await DatabaseManager.getDB();
    if (!db.objectStoreNames.contains('pendingSync')) return [];

    return new Promise((resolve) => {
      try {
        const tx = db.transaction('pendingSync', 'readonly');
        const store = tx.objectStore('pendingSync');
        const req = store.getAll();
        req.onsuccess = () => {
          const tasks = req.result || [];
          const alertTasks = tasks.filter((t: any) => t.action === 'CREATE_ALERT');
          const records = alertTasks.map((t: any) => {
            const payload = t.payload || {};
            let lat: number | null = null;
            let lon: number | null = null;
            if (payload.latitude != null && payload.longitude != null) {
              lat = Number(payload.latitude);
              lon = Number(payload.longitude);
            } else if (typeof payload.zone === 'string' && payload.zone.includes(',')) {
              const parts = payload.zone.split(',').map((p: string) => p.trim());
              lat = parseFloat(parts[0]);
              lon = parseFloat(parts[1]);
            }
            return {
              id: t.entityId || t.id || String(Date.now()),
              title: payload.title || 'Alerte',
              message: payload.message || '',
              type: payload.type || 'info',
              nature: payload.nature || 'autre',
              isRead: true,
              createdAt: new Date(t.createdAt || Date.now()).toISOString(),
              region: payload.region || undefined,
              isPending: true,
              departement: payload.departement || undefined,
              sender: {
                username: 'moi',
                firstName: '',
                lastName: '',
                role: 'agent',
              },
              location: lat !== null && lon !== null ? { latitude: lat, longitude: lon } : undefined,
            } as any;
          }).filter(Boolean) as Alert[];
          resolve(records);
        };
        req.onerror = () => resolve([]);
      } catch (e) {
        resolve([]);
      }
    });
  } catch (e) {
    return [];
  }
}

async function loadPendingDeletedAlertIds(): Promise<(string | number)[]> {
  try {
    const db = await DatabaseManager.getDB();
    if (!db.objectStoreNames.contains('pendingSync')) return [];

    return new Promise((resolve) => {
      try {
        const tx = db.transaction('pendingSync', 'readonly');
        const store = tx.objectStore('pendingSync');
        const req = store.getAll();
        req.onsuccess = () => {
          const tasks = req.result || [];
          const deleteAlertTasks = tasks.filter((t: any) => t.action === 'DELETE_ALERT');
          const ids = deleteAlertTasks.map((t: any) => t.payload?.alertId || t.entityId).filter(Boolean);
          resolve(ids);
        };
        req.onerror = () => resolve([]);
      } catch (e) {
        resolve([]);
      }
    });
  } catch (e) {
    return [];
  }
}


function AlertsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [, navigate] = useWouterLocation();

  const { isPushSupported, isPushSubscribed, subscribeToPush } = useNotifications();

  // Vérification de l'authentification
  if (!user) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center">
        <div className="text-center">
          <h2 className="text-2xl font-bold text-gray-800 mb-4">Accès non autorisé</h2>
          <p className="text-gray-600">Veuvez vous connecter pour accéder à cette page.</p>
        </div>
      </div>
    );
  }

  // Détection des rôles avec normalisation (insensible aux accents) car /api/auth/me ne renvoie pas "type"
  const normalizedRole = (user.role || '').toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // retirer les accents
    .replace(/[_\s]+/g, '-');

  const isRegionalAgent = normalizedRole === 'agent' ||
    normalizedRole.includes('agent-regional') ||
    normalizedRole.includes('regional-agent');

  const isSectorAgent = normalizedRole === 'sub-agent' ||
    normalizedRole.includes('agent-secteur') ||
    normalizedRole.includes('secteur-agent') ||
    normalizedRole.includes('sector-agent');

  const _currentDomain = (typeof window !== 'undefined' ? localStorage.getItem('domain') || '' : '').toUpperCase();
  const isAlerteDomain = _currentDomain === 'ALERTE';

  const isAdmin = user.role === 'admin';
  const isDefaultRole = !!(user as any)?.isDefaultRole;
  const isSupervisorRole = !!(user as any)?.isSupervisorRole;
  // Lecture seule: admin (hors agent Standard connecté sur ALERTE), rôle métier superviseur ou amodiataire
  const isHunter = user.role === 'hunter';
  const isGuide = normalizedRole === 'hunting-guide' || normalizedRole.includes('guide');
  const isAmodiataire = normalizedRole === 'amodiataire';
  const isAlerteStandardAgent = isAlerteDomain && !isSupervisorRole && !isHunter && !isGuide && !isAmodiataire;
  const isReadOnlyUser = (isAdmin && !isAlerteStandardAgent) || isSupervisorRole || isAmodiataire;
  /** Superviseur / agent Standard domaine Alerte : nav basse fixe, pied de page collé */
  const isAlertMobileChromeless = isAlerteDomain && !isHunter && !isGuide && !isAmodiataire;
  const isFieldChasseReporter = isHunter || isGuide;
  const isChromelessChasseAlerts = isHunter || isGuide;

  const [showAlertForm, setShowAlertForm] = useState(true);
  const [alertNature, setAlertNature] = useState<"braconnage" | "trafic-bois" | "feux_de_brousse" | "autre">("braconnage");
  const [location, setLocation] = useState<{ latitude: number; longitude: number } | null>(() => {
    const cached = getSharedLastGpsFix(FAST_GPS_MAX_AGE_MS);
    return cached ? { latitude: cached.lat, longitude: cached.lon } : null;
  });
  const [isLoadingLocation, setIsLoadingLocation] = useState(false);
  const isLocatingRef = React.useRef(false);
  const [isSendingAlert, setIsSendingAlert] = useState(false);
  const [selectedAlertType, setSelectedAlertType] = useState<"braconnage" | "trafic-bois" | "feux_de_brousse" | "defrichement" | "empietement" | "spotrep" | "autre" | null>(null);
  const [messageText, setMessageText] = useState<string>("");
  const [activeTab, setActiveTab] = useState<"inbox" | "outbox">("inbox");
  const [expandedAlerts, setExpandedAlerts] = useState<(number | string)[]>([]);
  const [showHunterSentAlerts, setShowHunterSentAlerts] = useState(false);
  const [agentListView, setAgentListView] = useState<"inbox" | "outbox" | null>(null);

  // === SPOTREP Modal states ===
  const [showSpotrepModal, setShowSpotrepModal] = useState(false);
  const [showSpotrepCamera, setShowSpotrepCamera] = useState(false);
  const [spotrepPhoto, setSpotrepPhoto] = useState<File | null>(null);
  const [spotrepPhotoPreview, setSpotrepPhotoPreview] = useState<string | null>(null);
  const [spotrepAudio, setSpotrepAudio] = useState<File | null>(null);
  const [spotrepAudioPreview, setSpotrepAudioPreview] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isRequestingMic, setIsRequestingMic] = useState(false);
  const [spotrepAudioError, setSpotrepAudioError] = useState<string | null>(null);
  const micPermissionPromptedRef = React.useRef(false);

  // Demande proactive de l'autorisation microphone dès l'ouverture du rapport SPOTREP
  const requestMicrophonePermission = async (silentIfGranted = true): Promise<boolean> => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      return false;
    }
    try {
      if (silentIfGranted && navigator.permissions && typeof navigator.permissions.query === 'function') {
        try {
          const permStatus = await navigator.permissions.query({ name: 'microphone' as PermissionName });
          if (permStatus.state === 'granted') {
            setSpotrepAudioError(null);
            return true;
          }
        } catch {
          // Certains WebView Android/Safari ne supportent pas permissions.query('microphone')
        }
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      setSpotrepAudioError(null);
      return true;
    } catch (err: any) {
      const name = String(err?.name || '');
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setSpotrepAudioError(
          "Autorisation microphone requise pour les messages vocaux SPOTREP. Cliquez sur « Autoriser le micro » ou activez le micro dans les paramètres de l'application."
        );
      }
      return false;
    }
  };

  React.useEffect(() => {
    if (!showSpotrepModal) return;
    if (micPermissionPromptedRef.current) return;
    micPermissionPromptedRef.current = true;
    void requestMicrophonePermission(true);
  }, [showSpotrepModal]);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const mediaRecorderRef = React.useRef<MediaRecorder | null>(null);
  const audioStreamRef = React.useRef<MediaStream | null>(null);
  const audioChunksRef = React.useRef<Blob[]>([]);
  const discardAudioOnStopRef = React.useRef(false);
  const recordingTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);

  const [showMediaMenu, setShowMediaMenu] = useState(false);

  const clearSpotrepPhoto = () => {
    if (spotrepPhotoPreview) URL.revokeObjectURL(spotrepPhotoPreview);
    setSpotrepPhoto(null);
    setSpotrepPhotoPreview(null);
  };
  const clearSpotrepAudio = () => {
    if (spotrepAudioPreview) URL.revokeObjectURL(spotrepAudioPreview);
    setSpotrepAudio(null);
    setSpotrepAudioPreview(null);
    setSpotrepAudioError(null);
  };
  const cleanupAudioResources = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach((t) => {
        try { t.stop(); } catch { /* ignore */ }
      });
      audioStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  };
  const cancelAudioRecording = () => {
    discardAudioOnStopRef.current = true;
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== 'inactive') {
      try { mr.stop(); } catch { /* ignore */ }
    }
    cleanupAudioResources();
    setIsRecording(false);
    setIsRequestingMic(false);
    setRecordingSeconds(0);
  };
  const formatDuration = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${sec.toString().padStart(2, '0')}`;
  };
  const pickSupportedAudioMime = (): { mimeType?: string; ext: string } => {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
      return { ext: 'webm' };
    }
    const candidates: Array<{ mime: string; ext: string }> = [
      { mime: 'audio/webm;codecs=opus', ext: 'webm' },
      { mime: 'audio/webm', ext: 'webm' },
      { mime: 'audio/mp4', ext: 'm4a' },
      { mime: 'audio/ogg;codecs=opus', ext: 'ogg' },
    ];
    for (const c of candidates) {
      if (MediaRecorder.isTypeSupported(c.mime)) {
        return { mimeType: c.mime, ext: c.ext };
      }
    }
    return { ext: 'webm' };
  };
  const startAudioRecording = async () => {
    if (isRecording || isRequestingMic) return;
    setSpotrepAudioError(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      const msg = "Enregistrement direct indisponible sur cet appareil. Utilisez le bouton audio ci-dessous.";
      setSpotrepAudioError(msg);
      toast({ variant: 'destructive', title: 'Micro non disponible', description: msg });
      return;
    }

    setIsRequestingMic(true);
    discardAudioOnStopRef.current = false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;

      const { mimeType, ext } = pickSupportedAudioMime();
      const mr = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      audioChunksRef.current = [];

      mr.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      mr.onerror = () => {
        cleanupAudioResources();
        setIsRecording(false);
        setRecordingSeconds(0);
        const msg = "Erreur lors de l'enregistrement audio. Réessayez ou importez un fichier audio.";
        setSpotrepAudioError(msg);
        toast({ variant: 'destructive', title: 'Erreur audio', description: msg });
      };

      mr.onstop = () => {
        const shouldDiscard = discardAudioOnStopRef.current;
        const resolvedMime = (mr.mimeType || mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
        const resolvedExt = resolvedMime.includes('mp4') || resolvedMime.includes('m4a')
          ? 'm4a'
          : resolvedMime.includes('ogg')
            ? 'ogg'
            : ext;
        const chunks = audioChunksRef.current.slice();
        audioChunksRef.current = [];
        cleanupAudioResources();
        setIsRecording(false);
        setRecordingSeconds(0);

        if (shouldDiscard) {
          discardAudioOnStopRef.current = false;
          return;
        }
        const blob = new Blob(chunks, { type: resolvedMime });
        if (blob.size === 0) {
          const msg = "Aucun son capté. Maintenez l'enregistrement au moins 1 seconde.";
          setSpotrepAudioError(msg);
          toast({ variant: 'destructive', title: 'Audio vide', description: msg });
          return;
        }
        const file = new File([blob], `audio_${Date.now()}.${resolvedExt}`, { type: resolvedMime });
        if (spotrepAudioPreview) URL.revokeObjectURL(spotrepAudioPreview);
        setSpotrepAudio(file);
        setSpotrepAudioPreview(URL.createObjectURL(blob));
        setSpotrepAudioError(null);
      };

      mr.start(250);
      mediaRecorderRef.current = mr;
      setIsRecording(true);
      setRecordingSeconds(0);
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
    } catch (err: any) {
      cleanupAudioResources();
      setIsRecording(false);
      const name = String(err?.name || '');
      const msg =
        name === 'NotAllowedError' || name === 'PermissionDeniedError'
          ? "Autorisation microphone refusée sur l'application. Vous pouvez utiliser l'enregistreur du téléphone ci-dessous."
          : name === 'NotFoundError' || name === 'DevicesNotFoundError'
            ? "Aucun microphone détecté sur cet appareil."
            : "Impossible de démarrer le microphone. Utilisez l'enregistreur audio ci-dessous.";
      setSpotrepAudioError(msg);
      toast({ variant: 'destructive', title: 'Micro non disponible', description: msg });
    } finally {
      setIsRequestingMic(false);
    }
  };
  const stopAudioRecording = () => {
    discardAudioOnStopRef.current = false;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        cleanupAudioResources();
        setIsRecording(false);
        setRecordingSeconds(0);
      }
    }
  };

  useEffect(() => {
    return () => {
      cancelAudioRecording();
    };
  }, []);

  // === UI Scroll States ===
  const scrollContainerRef = React.useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  const handleScrollTypes = () => {
    if (!scrollContainerRef.current) return;
    const { scrollLeft, scrollWidth, clientWidth } = scrollContainerRef.current;
    setCanScrollLeft(scrollLeft > 0);
    setCanScrollRight(Math.ceil(scrollLeft + clientWidth) < scrollWidth);
  };

  useEffect(() => {
    handleScrollTypes();
  }, [location, showSpotrepModal]); // Re-vérifier quand la liste s'affiche

  const [duplicateModalOpen, setDuplicateModalOpen] = useState(false);
  const [duplicateModalInfo, setDuplicateModalInfo] = useState<{
    nature?: string | null;
    lat?: number | null;
    lon?: number | null;
    self?: boolean;
    createdAt?: string | null;
    sender?: { username?: string; first_name?: string; last_name?: string; role?: string; region?: string; departement?: string } | null;
    alertRegion?: string | null;
    alertDepartement?: string | null;
    alertArrondissement?: string | null;
    alertCommune?: string | null;
    radiusMeters?: number | null;
  } | null>(null);
  // État pour suivre si l'accès à la géolocalisation a été refusé
  const [locationPermissionDenied, setLocationPermissionDenied] = useState<boolean>(false);
  // Ref pour éviter de relancer la géolocalisation automatique en boucle
  const geoAutoAttemptedRef = React.useRef(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [sortNewestFirst, setSortNewestFirst] = useState(true);
  const [alertTypeHintDismissed, setAlertTypeHintDismissed] = useState(() => {
    try {
      return localStorage.getItem("scodi:alerts-select-type-hint-dismissed") === "1";
    } catch (e) {
      if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      return false;
    }
  });

  const dismissAlertTypeHint = () => {
    setAlertTypeHintDismissed(true);
    try {
      localStorage.setItem("scodi:alerts-select-type-hint-dismissed", "1");
    } catch (e) {
      if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      /* ignore */
    }
  };

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsAlert, setDetailsAlert] = useState<Alert | null>(null);

  // État pour la modal de localisation
  const [locationModalOpen, setLocationModalOpen] = useState(false);
  const [selectedLocation, setSelectedLocation] = useState<{ lat: number; lon: number } | null>(null);
  const [selectedAlertTitle, setSelectedAlertTitle] = useState<string | null>(null);

  // Handler pour ouvrir la modal de localisation
  const handleLocate = (lat: number, lon: number, title?: string) => {
    setSelectedLocation({ lat, lon });
    setSelectedAlertTitle(title || null);
    setLocationModalOpen(true);
  };

  // Google Maps Embed support
  const googleKey = (import.meta as any).env?.VITE_GOOGLE_MAPS_EMBED_KEY as string | undefined;
  const googleJsKey = (import.meta as any).env?.VITE_GOOGLE_MAPS_JS_KEY as string | undefined;
  const [iframeMode, setIframeMode] = useState<'view' | 'directions'>('view');
  const [origin, setOrigin] = useState<{ lat: number; lon: number } | null>(null);
  const [distanceKm, setDistanceKm] = useState<number | null>(null);
  const [originLoading, setOriginLoading] = useState(false);

  // Haversine distance (km)
  const haversineKm = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const toRad = (d: number) => (d * Math.PI) / 180;
    const R = 6371; // km
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  };

  // Light WGS84 -> UTM conversion (sufficient for display)
  const latLonToUTM = (lat: number, lon: number) => {
    // Source: standard formulas; simplified implementation
    const a = 6378137.0;
    const f = 1 / 298.257223563;
    const k0 = 0.9996;
    const b = a * (1 - f);
    const e = Math.sqrt(1 - (b * b) / (a * a));
    const eSq = e * e;
    const rad = Math.PI / 180;
    let zoneNumber = Math.floor((lon + 180) / 6) + 1;
    const lonOrigin = (zoneNumber - 1) * 6 - 180 + 3; // central meridian
    const latRad = lat * rad;
    const lonRad = lon * rad;
    const lonOrigRad = lonOrigin * rad;
    const N = a / Math.sqrt(1 - eSq * Math.sin(latRad) ** 2);
    const T = Math.tan(latRad) ** 2;
    const C = (eSq / (1 - eSq)) * Math.cos(latRad) ** 2;
    const A = Math.cos(latRad) * (lonRad - lonOrigRad);
    const M =
      a * (
        (1 - eSq / 4 - (3 * eSq * eSq) / 64 - (5 * eSq ** 3) / 256) * latRad -
        ((3 * eSq) / 8 + (3 * eSq * eSq) / 32 + (45 * eSq ** 3) / 1024) * Math.sin(2 * latRad) +
        ((15 * eSq * eSq) / 256 + (45 * eSq ** 3) / 1024) * Math.sin(4 * latRad) -
        ((35 * eSq ** 3) / 3072) * Math.sin(6 * latRad)
      );
    const easting =
      k0 *
      N *
      (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T ** 2 + 72 * C - 58 * (eSq / (1 - eSq))) * A ** 5) / 120) +
      500000;
    let northing =
      k0 * (M + N * Math.tan(latRad) * (A ** 2 / 2 + ((5 - T + 9 * C + 4 * C ** 2) * A ** 4) / 24 + ((61 - 58 * T + T ** 2 + 600 * C - 330 * (eSq / (1 - eSq))) * A ** 6) / 720));
    const hemisphere = lat >= 0 ? 'N' : 'S';
    if (lat < 0) northing += 10000000; // add false northing in southern hemisphere
    return { zoneNumber, hemisphere, easting: Math.round(easting), northing: Math.round(northing) };
  };

  const getGoogleEmbedSrc = () => {
    if (!selectedLocation) return '';
    const { lat, lon } = selectedLocation;
    if (iframeMode === 'directions') {
      if (googleKey && origin) {
        return `https://www.google.com/maps/embed/v1/directions?key=${googleKey}&origin=${origin.lat},${origin.lon}&destination=${lat},${lon}&mode=driving`;
      }
      // Fallback: open new tab (cannot be embedded without key reliably)
      return '';
    }
    // view mode
    if (googleKey) {
      return `https://www.google.com/maps/embed/v1/view?key=${googleKey}&center=${lat},${lon}&zoom=16&maptype=satellite`;
    }
    // Fallback sans clé: pas de contrôle satellite garanti
    return `https://www.google.com/maps?q=${lat},${lon}&output=embed&z=16`;
  };

  const startDirections = () => {
    if (!selectedLocation) return;
    if (!googleKey) {
      // Sans clé, ouvrir dans un nouvel onglet
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition((pos) => {
          const { latitude, longitude } = pos.coords;
          const url = `https://www.google.com/maps/dir/?api=1&origin=${latitude},${longitude}&destination=${selectedLocation.lat},${selectedLocation.lon}&travelmode=driving`;
          window.open(url, '_blank', 'noopener,noreferrer');
        });
      } else {
        const url = `https://www.google.com/maps/dir/?api=1&destination=${selectedLocation.lat},${selectedLocation.lon}&travelmode=driving`;
        window.open(url, '_blank', 'noopener,noreferrer');
      }
      return;
    }
    // Avec clé: tenter en iframe
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition((pos) => {
        setOrigin({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        setIframeMode('directions');
      });
    } else {
      setOrigin(null);
      setIframeMode('directions');
    }
  };

  // Pré-chauffage GPS non bloquant dès l'affichage du formulaire d'alerte (même logique rapide que le Carnet de Chasse)
  useEffect(() => {
    if (!showAlertForm || locationPermissionDenied) return;
    const stopWarmup = startGpsWarmup((fix) => {
      setLocation({ latitude: fix.lat, longitude: fix.lon });
      setLocationPermissionDenied(false);
    });
    return () => {
      stopWarmup();
    };
  }, [showAlertForm, locationPermissionDenied]);

  useEffect(() => {
    let isMounted = true;

    const requestLocation = async () => {
      if (!showAlertForm || location || isLoadingLocation || locationPermissionDenied || isLocatingRef.current) {
        return;
      }
      if (isMounted) {
        await handleGetLocation(false, true);
      }
    };

    requestLocation();

    return () => {
      isMounted = false;
    };
  }, [showAlertForm, location, isLoadingLocation, locationPermissionDenied]);

  useEffect(() => {
    // Admins only have an inbox.
    if (isAdmin && activeTab !== "inbox") {
      setActiveTab("inbox");
    }
  }, [isAdmin, activeTab]);

  // (moved below queries) Effects that call refetch/refetchSent must be declared after the queries

  const { data: alerts = [], refetch, isLoading: isLoadingAlerts } = useQuery({
    queryKey: ["/api/alerts/received", user?.id],
    queryFn: async () => {
      if (!user) return [];
      try {
        const resp: any = await apiRequest({ url: `/api/alerts/received/${user.id}`, method: 'GET' });
        console.log('[AlertsPage] Raw response from /api/alerts/received:', resp);
        const raw = Array.isArray(resp) ? resp : (resp?.data ?? resp);
        console.log('[AlertsPage] Raw notifications array:', raw);
        console.log('[AlertsPage] Total notifications received:', raw?.length || 0);

        // raw is an array of notifications with nested alert
        const mapped: Alert[] = (raw || [])
          .filter((notif: any) => {
            const hasAlert = notif && notif.alert;
            if (!hasAlert) {
              console.log('[AlertsPage] Notification filtered out (no alert):', notif);
            }
            return hasAlert;
          })
          .map((notif: any) => {
            const a = notif?.alert || {};
            const zone = a?.zone || null;
            let lat: number | null = null;
            let lon: number | null = null;
            if (typeof zone === 'string' && zone.includes(',')) {
              const parts = zone.split(',').map((p: string) => p.trim());
              const latNum = parseFloat(parts[0]);
              const lonNum = parseFloat(parts[1]);
              if (isFinite(latNum) && isFinite(lonNum)) {
                lat = latNum; lon = lonNum;
              }
            }
            const s = a?.sender || {};
            const alert: Alert = {
              id: a.id,
              title: a.title,
              message: a.message,
              type: a.type || 'info',
              nature: a.nature,
              isRead: !!notif.is_read,
              createdAt: a.created_at,
              region: a.region || undefined,
              departement: a.departement || undefined,
              arrondissement: a.arrondissement || undefined,
              commune: a.commune || undefined,
              localite: a.localite || undefined,
              imagePath: a.imagePath || a.image_path || null,
              audioPath: a.audioPath || a.audio_path || null,
              treatmentStatus: normalizeAlertTreatmentStatus(a.treatmentStatus ?? a.treatment_status),
              resolutionNote: a.resolutionNote ?? a.resolution_note ?? null,
              sender: {
                username: s.username || 'inconnu',
                firstName: s.first_name || '',
                lastName: s.last_name || '',
                role: s.role || 'unknown',
                phone: s.phone || null,
                region: a.region || s.region || undefined,
                departement: a.departement || s.departement || undefined,
              },
              location: lat !== null && lon !== null ? { latitude: lat, longitude: lon } : undefined,
            };
            return alert;
          });
        console.log('[AlertsPage] Mapped alerts count:', mapped.length);
        console.log('[AlertsPage] Mapped alerts:', mapped);
        const deletedIds = await loadPendingDeletedAlertIds();
        const deletedIdsStr = deletedIds.map(String);
        return mapped.filter(a => !deletedIdsStr.includes(String(a.id)));
      } catch (error: any) {
        console.error('[AlertsPage] Error fetching alerts:', error);
        if (String(error?.message || '').toLowerCase().includes('non authentifi') || String(error?.message || '').includes('401')) {
          toast({ variant: 'destructive', title: 'Session expirée', description: 'Veuillez vous reconnecter pour accéder aux alertes.' });
        }
        return [] as Alert[];
      }
    },
    enabled: !!user && isReadOnlyUser,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 10000, // 10s polling to auto-refresh inbox
    staleTime: 5000, // Éviter les refetch trop fréquents qui causent du clignotement
    placeholderData: keepPreviousData, // Garder les anciennes données pendant le refetch pour éviter le flash
  });

  const { data: sentAlertsData = [], refetch: refetchSent, isLoading: isLoadingSent } = useQuery({
    queryKey: ["/api/alerts/sent", user?.id],
    queryFn: async () => {
      if (!user) return [];

      let list: Alert[] = [];
      try {
        const resp: any = await apiRequest({ url: `/api/alerts/sent/${user.id}`, method: 'GET' });
        const raw = Array.isArray(resp) ? resp : (resp?.data ?? resp);
        list = (raw || []).map((a: any) => {
          const zone = a?.zone || null;
          let lat: number | null = null;
          let lon: number | null = null;
          if (typeof zone === 'string' && zone.includes(',')) {
            const parts = zone.split(',').map((p: string) => p.trim());
            const latNum = parseFloat(parts[0]);
            const lonNum = parseFloat(parts[1]);
            if (isFinite(latNum) && isFinite(lonNum)) { lat = latNum; lon = lonNum; }
          }
          const s = a?.sender || {};
          const alert: Alert = {
            id: a.id,
            title: a.title,
            message: a.message,
            type: a.type || 'info',
            nature: a.nature,
            isRead: true,
            createdAt: a.created_at,
            region: a.region || undefined,
            departement: a.departement || undefined,
            arrondissement: a.arrondissement || undefined,
            commune: a.commune || undefined,
            localite: a.localite || undefined,
            readByRoles: Array.isArray(a.read_by_roles) ? a.read_by_roles : undefined,
            readByDetails: Array.isArray(a.read_by_details) ? a.read_by_details : undefined,
            imagePath: a.imagePath || a.image_path || null,
            audioPath: a.audioPath || a.audio_path || null,
            treatmentStatus: normalizeAlertTreatmentStatus(a.treatmentStatus ?? a.treatment_status),
            resolutionNote: a.resolutionNote ?? a.resolution_note ?? null,
            sender: {
              username: s.username || user.username || 'moi',
              firstName: s.first_name || user.firstName || '',
              lastName: s.last_name || user.lastName || '',
              role: s.role || user.role || 'agent',
              // Prefer region from alert, then sender/user
              region: a.region || s.region || user.region || undefined,
              // Prefer departement from alert, then sender/user
              departement: a.departement || s.departement || (user as any)?.departement || user.zone || undefined,
            },
            location: lat !== null && lon !== null ? { latitude: lat, longitude: lon } : undefined,
          };
          return alert;
        });
      } catch (error) {
        console.error('Erreur:', error);
        list = [];
      }

      // Charger les alertes en attente depuis IndexedDB et les fusionner
      const pendingList = await loadPendingAlertsFromDb();
      const uniquePending = pendingList.filter(p => {
        const alreadySynced = list.some(m =>
          String(m.message || '').trim() === String(p.message || '').trim() &&
          m.nature === p.nature &&
          m.location?.latitude === p.location?.latitude &&
          m.location?.longitude === p.location?.longitude &&
          Math.abs(new Date(m.createdAt).getTime() - new Date(p.createdAt).getTime()) < 60000
        );
        return !alreadySynced;
      });

      const combined = [...uniquePending, ...list];
      const deletedIds = await loadPendingDeletedAlertIds();
      const deletedIdsStr = deletedIds.map(String);
      return combined.filter(a => !deletedIdsStr.includes(String(a.id)));
    },
    enabled: !!user,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 10000, // 10s polling to auto-refresh outbox
    staleTime: 5000, // Éviter les refetch trop fréquents qui causent du clignotement
    placeholderData: keepPreviousData, // Garder les anciennes données pendant le refetch pour éviter le flash
  });

  // Now safe to reference refetch/refetchSent
  useEffect(() => {
    if (activeTab === 'inbox') {
      refetch();
    } else {
      refetchSent();
    }
  }, [activeTab, refetch, refetchSent]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refetch();
        refetchSent();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [refetch, refetchSent]);

  useEffect(() => {
    const handleSyncFinished = () => {
      console.log("[AlertsPage] Sync finished, refetching alerts");
      void refetch();
      void refetchSent();
    };

    window.addEventListener('sync-finished', handleSyncFinished);
    return () => {
      window.removeEventListener('sync-finished', handleSyncFinished);
    };
  }, [refetch, refetchSent]);

  const unreadCount = alerts.filter((alert: Alert) => !alert.isRead).length;

  const { data: unreadMsgCount } = useQuery({
    queryKey: ["/api/messages/unread-count", user?.id],
    queryFn: async () => {
      if (!user) return { total: 0 };
      try {
        const _domain = (typeof window !== 'undefined' ? localStorage.getItem('domain') || '' : '').toUpperCase();
        const domaineParam = _domain ? `domaine=${_domain}` : '';
        const resp: any = await apiRequest({
          url: `/api/messages/unread-count${domaineParam ? `?${domaineParam}` : ''}`,
          method: 'GET'
        });
        return resp;
      } catch (error) {
        console.error('Error fetching unread messages count:', error);
        return { total: 0 };
      }
    },
    enabled: !!user,
    refetchInterval: user ? 15000 : false,
  });

  const msgUnread = unreadMsgCount?.total || 0;

  const filteredInbox = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    // Inbox affiche toutes les alertes (lues et non lues)
    const base = (Array.isArray(alerts) ? alerts : []);

    let filteredByType = base;
    if (typeFilter !== "all") {
      filteredByType = base.filter((a) => {
        if (typeFilter === "autre") {
          return !["braconnage", "trafic-bois", "feux_de_brousse"].includes(a.nature || "");
        }
        return a.nature === typeFilter;
      });
    }

    const filtered = !q
      ? filteredByType
      : filteredByType.filter((a) => {
        const t = String(a?.title || "").toLowerCase();
        const m = String(a?.message || "").toLowerCase();
        const sender = `${a?.sender?.firstName || ""} ${a?.sender?.lastName || ""} ${a?.sender?.username || ""}`.toLowerCase();
        const loc = `${a?.departement || ""} ${a?.region || ""}`.toLowerCase();
        return t.includes(q) || m.includes(q) || sender.includes(q) || loc.includes(q);
      });
    return filtered.sort((a, b) => {
      const at = new Date(a.createdAt || 0).getTime();
      const bt = new Date(b.createdAt || 0).getTime();
      return bt - at; // Toujours le plus récent en haut
    });
  }, [alerts, searchQuery, typeFilter]);

  useEffect(() => {
    document.title = "Alertes | SCoDiPP - Systeme de Control";
  }, []);

  const toggleExpand = (alertId: number | string) => {
    setExpandedAlerts((prev) =>
      prev.includes(alertId) ? prev.filter((id) => id !== alertId) : [...prev, alertId]
    );
  };

  const markAsRead = async (alertId: number | string) => {
    if (typeof alertId === 'string') return;
    try {
      await apiRequest({ url: `/api/alerts/${alertId}/read`, method: 'PATCH', data: { isRead: true } });
    } catch (error: any) {
      const msg = String(error?.message || '').toLowerCase();
      const isNetworkError = !navigator.onLine ||
        [500, 502, 503, 504, 0].includes(error?.status) ||
        msg.includes('network') || msg.includes('fetch') || msg.includes('unreachable') ||
        msg.includes('failed') || msg.includes('503') || msg.includes('502') || msg.includes('504') ||
        msg.includes('connecter') || msg.includes('connexion') || msg.includes('unavailable') ||
        msg.includes('service') || msg.includes('hors ligne') || msg.includes('offline');
      if (isNetworkError) {
        // Queue pour synchronisation ultérieure
        try {
          await queueOfflineMarkAlertRead(alertId);
          toast({
            title: "Mode hors ligne",
            description: "L'alerte sera marquée comme lue lors de la reconnexion.",
          });
        } catch (e) {
          if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
          toast({ variant: "destructive", title: "Erreur", description: "Impossible de mettre en file d'attente." });
          return;
        }
      } else {
        if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', error);
        toast({ variant: "destructive", title: "Erreur", description: "Une erreur s'est produite. Veuillez réessayer." });
        return;
      }
    }

    toast({
      title: "Alerte marquée comme lue",
      description: "L'alerte a été marquée comme lue avec succès.",
    });

    // Retirer immédiatement l'alerte de la boîte de réception
    queryClient.setQueryData(["/api/alerts/received", user?.id], (old: any) => {
      const arr = Array.isArray(old) ? old : [];
      return arr.filter((a: any) => Number(a?.id) !== Number(alertId));
    });

    // Invalider les compteurs de notifications pour mise à jour immédiate des badges
    queryClient.invalidateQueries({ queryKey: ["unread-notifications-count"] });
    queryClient.invalidateQueries({ queryKey: ["supervisor-recent-notifs"] });
    queryClient.invalidateQueries({ queryKey: ["unread-alerts-count"] });
    window.dispatchEvent(new CustomEvent('launcher-badge-refresh'));

    // Supprimer la notification système Android correspondante
    void dismissSystemNotification('ALERT', alertId);

    // Rafraîchir les données depuis le serveur
    if (navigator.onLine) refetch();
  };

  const markAllAsRead = async () => {
    try {
      await apiRequest({ url: `/api/alerts/user/${user?.id}/read-all`, method: 'PATCH' });

      // Vider localement la boîte de réception + invalider tous les caches liés
      queryClient.setQueryData(["/api/alerts/received", user?.id], []);
      queryClient.invalidateQueries({ queryKey: ["unread-notifications-count"] });
      queryClient.invalidateQueries({ queryKey: ["supervisor-recent-notifs"] });
      queryClient.invalidateQueries({ queryKey: ["unread-alerts-count"] });
      window.dispatchEvent(new CustomEvent('launcher-badge-refresh'));

      // Supprimer toutes les notifications système Android
      void clearAllSystemNotifications();
      refetch();

      toast({ title: "Toutes les alertes marquées comme lues" });
    } catch (e) {
      if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
      toast({ variant: "destructive", title: "Erreur", description: "Impossible de marquer toutes les alertes comme lues." });
    }
  };

  const deleteAlert = async (alertId: number | string) => {
    let deletedOnServer = false;
    let isNetworkErrorMode = false;

    // Tenter d'annuler s'il s'agit d'une alerte créée hors ligne et non encore synchronisée
    try {
      const cancelled = await cancelPendingAlert(alertId);
      if (cancelled) {
        queryClient.setQueryData(["/api/alerts/received", user?.id], (old: any) => {
          const arr = Array.isArray(old) ? old : [];
          return arr.filter((a: any) => String(a?.id) !== String(alertId));
        });
        queryClient.setQueryData(["/api/alerts/sent", user?.id], (old: any) => {
          const arr = Array.isArray(old) ? old : [];
          return arr.filter((a: any) => String(a?.id) !== String(alertId));
        });
        queryClient.invalidateQueries({ queryKey: ["unread-notifications-count"] });
        queryClient.invalidateQueries({ queryKey: ["unread-alerts-count"] });
        window.dispatchEvent(new CustomEvent('launcher-badge-refresh'));
        toast({
          title: "Alerte annulée",
          description: "L'alerte hors ligne non encore envoyée a été supprimée.",
        });
        return;
      }
    } catch (e) {
      if (import.meta.env.DEV) console.warn('[deleteAlert] Erreur lors de l\'annulation offline:', e);
    }

    try {
      await apiRequest({ url: `/api/alerts/${alertId}`, method: 'DELETE' });
      deletedOnServer = true;
    } catch (error: any) {
      const msg = String(error?.message || '').toLowerCase();
      if (error?.status === 403 && (msg.includes('délai') || msg.includes('dépassé') || msg.includes('minutes'))) {
        toast({
          variant: "destructive",
          title: "Délai de suppression dépassé",
          description: "Le délai de 2 minutes pour supprimer cette alerte est dépassé.",
        });
        queryClient.invalidateQueries({ queryKey: ["/api/alerts/received", user?.id] });
        queryClient.invalidateQueries({ queryKey: ["/api/alerts/sent", user?.id] });
        return;
      }
      const isNetworkError = !navigator.onLine ||
        [500, 502, 503, 504, 0].includes(error?.status) ||
        msg.includes('network') || msg.includes('fetch') || msg.includes('unreachable') ||
        msg.includes('failed') || msg.includes('503') || msg.includes('502') || msg.includes('504') ||
        msg.includes('connecter') || msg.includes('connexion') || msg.includes('unavailable') ||
        msg.includes('service') || msg.includes('hors ligne') || msg.includes('offline');
      if (isNetworkError) {
        isNetworkErrorMode = true;
        // Queue pour synchronisation ultérieure
        try {
          await queueOfflineDeleteAlert(alertId);
        } catch (e) {
          if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Queue error (non-bloquant):', e);
        }
      } else {
        if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', error);
        toast({ variant: "destructive", title: "Erreur", description: "Une erreur s'est produite lors de la suppression." });
        return;
      }
    }

    // Mettre à jour les données locales (optimistic) - Toujours exécuté si succès serveur ou offline
    queryClient.setQueryData(["/api/alerts/received", user?.id], (old: any) => {
      const arr = Array.isArray(old) ? old : [];
      return arr.filter((a: any) => String(a?.id) !== String(alertId));
    });
    queryClient.setQueryData(["/api/alerts/sent", user?.id], (old: any) => {
      const arr = Array.isArray(old) ? old : [];
      return arr.filter((a: any) => String(a?.id) !== String(alertId));
    });

    // Invalider les compteurs de notifications pour mise à jour immédiate des badges
    queryClient.invalidateQueries({ queryKey: ["unread-notifications-count"] });
    queryClient.invalidateQueries({ queryKey: ["supervisor-recent-notifs"] });
    queryClient.invalidateQueries({ queryKey: ["unread-alerts-count"] });
    window.dispatchEvent(new CustomEvent('launcher-badge-refresh'));

    if (isNetworkErrorMode) {
      toast({
        title: "Mode hors ligne",
        description: "L'alerte sera supprimée lors de la reconnexion.",
      });
    } else {
      toast({
        title: "Alerte supprimée",
        description: "L'alerte a été supprimée définitivement.",
      });
    }
  };

  const getAlertTypeStyles = (type: string) => {
    switch (type) {
      case "success":
        return {
          bg: "bg-green-50",
          border: "border-green-200",
          badge: "bg-green-500",
          icon: <CheckCheck className="h-4 w-4 sm:h-5 sm:w-5 text-green-500" />,
        };
      case "warning":
        return {
          bg: "bg-yellow-50",
          border: "border-yellow-200",
          badge: "bg-yellow-500",
          icon: <Bell className="h-4 w-4 sm:h-5 sm:w-5 text-yellow-500" />,
        };
      case "error":
        return {
          bg: "bg-red-50",
          border: "border-red-200",
          badge: "bg-red-500",
          icon: <Bell className="h-4 w-4 sm:h-5 sm:w-5 text-red-500" />,
        };
      default:
        return {
          bg: "bg-blue-50",
          border: "border-blue-200",
          badge: "bg-blue-500",
          icon: <Bell className="h-4 w-4 sm:h-5 sm:w-5 text-blue-500" />,
        };
    }
  };

  const getUrgencyTag = (type: string, nature?: "braconnage" | "trafic-bois" | "feux_de_brousse" | "autre", isPending?: boolean) => {
    console.log(`[getUrgencyTag] Received type: ${type}, nature: ${nature}, isPending: ${isPending}`);
    if (isPending) {
      return (
        <Badge className="bg-yellow-500 hover:bg-yellow-600 text-white text-xs px-2 py-0.5 rounded-md flex items-center justify-center">
          <Clock className="h-3.5 w-3.5 animate-pulse" />
        </Badge>
      );
    }
    let styles = getAlertTypeStyles(type);
    const badgeText = type === "error" ? "Urgent" : type === "warning" ? "Important" : type === "success" ? "Succès" : "Info";

    // Si le type est 'info' (ou par défaut) et que la nature est spécifique, changer la couleur du badge en rouge.
    // On garde le texte "Info" mais avec un fond rouge.
    if ((type === "info" || (type !== "error" && type !== "warning" && type !== "success")) &&
      (nature === "braconnage" || nature === "trafic-bois" || nature === "feux_de_brousse")) {
      styles = { ...styles, badge: "bg-red-500" }; // Utilise la même classe que pour le type 'error'
    }

    return (
      <Badge className={`${styles.badge} text-white text-xs px-2 py-0.5 rounded-md`}>
        {badgeText}
      </Badge>
    );
  };

  const getProvenanceLabel = (role: string) => {
    const lowerRole = role?.toLowerCase() || "";
    switch (lowerRole) {
      case "hunter": // Pour correspondre à (Hunter) dans votre capture
      case "chasseur":
        return "Chasseur";
      case "guide": // Si le rôle est "guide"
      case "guide_chasse": // Si le rôle est "guide_chasse"
      case "hunting-guide": // Autre variation possible
      case "guide de chasse":
        return "Guide de Chasse";
      case "amodiataire":
        return "Amodiataire";
      case "agent secteur":
      case "agent_secteur":
        return "Agent de Secteur";
      case "agent regional":
      case "agent_regional":
        return "Agent Régional";
      case "administrateur":
      case "admin":
        return "Administrateur";
      case "chef_de_poste":
      case "chef de poste":
        return "Chef de Poste";
      case "agent_terrain":
      case "agent terrain":
      case "agent": // Si "agent" est utilisé pour "agent de terrain"
        return "Agent de Terrain";
      default:
        // Pour les rôles non explicitement listés, on essaie de les formater proprement.
        // Remplace les underscores par des espaces et met chaque mot en majuscule.
        if (lowerRole) {
          return lowerRole.replace(/_/g, ' ').split(' ').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
        }
        return "Rôle inconnu";
    }
  };

  const checkGeolocationPermission = async (): Promise<PermissionState> => {
    if (!navigator.permissions) {
      return 'prompt'; // API des permissions non supportée, on suppose que c'est à l'état initial
    }

    try {
      // Utilisation d'une assertion de type plus simple
      const permissionStatus = await navigator.permissions.query({ name: 'geolocation' as any });
      return permissionStatus.state as PermissionState;
    } catch (error) {
      console.warn('Erreur lors de la vérification de la permission de géolocalisation:', error);
      return 'prompt';
    }
  };

  const handleGetLocation = async (forceFresh: boolean = false, silent: boolean = false) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      if (!silent) {
        toast({
          variant: "destructive",
          title: "Erreur",
          description: "La géolocalisation n'est pas prise en charge par votre navigateur.",
        });
      }
      return null;
    }

    if (isLocatingRef.current && !forceFresh) {
      return location;
    }

    // Fast-path Carnet : si un point frais (< 2 min) existe déjà, l'appliquer instantanément (0 ms)
    if (!forceFresh) {
      const cached = getSharedLastGpsFix(FAST_GPS_MAX_AGE_MS);
      if (cached) {
        const fastLoc = { latitude: cached.lat, longitude: cached.lon };
        setLocation(fastLoc);
        setLocationPermissionDenied(false);
        setIsLoadingLocation(false);
        // Affinage silencieux haute précision en arrière-plan
        void captureFastGps({
          forceFresh: false,
          onRefined: (refined) => {
            setLocation({ latitude: refined.lat, longitude: refined.lon });
          },
        });
        return fastLoc;
      }
    }

    isLocatingRef.current = true;
    setIsLoadingLocation(true);

    try {
      const { fix, permissionDenied } = await captureFastGps({
        forceFresh,
        onRefined: (refined) => {
          setLocation({ latitude: refined.lat, longitude: refined.lon });
        },
      });

      if (permissionDenied) {
        setLocationPermissionDenied(true);
        if (!silent) {
          toast({
            variant: "destructive",
            title: "Accès à la géolocalisation refusé",
            description: "Autorisez l'accès à votre position dans les paramètres de votre appareil pour envoyer une alerte.",
            duration: 7000,
          });
        }
        return null;
      }

      if (fix) {
        const locationData = { latitude: fix.lat, longitude: fix.lon };
        setLocation(locationData);
        setLocationPermissionDenied(false);
        if (!silent) {
          toast({
            title: "Position GPS capturée",
            description: `${fix.lat.toFixed(5)}, ${fix.lon.toFixed(5)}${fix.accuracy ? ` (±${fix.accuracy}m)` : ''}`,
            duration: 3000,
          });
        }
        return locationData;
      }

      if (!silent && !location) {
        toast({
          title: "Position GPS indisponible",
          description: "Vérifiez que la localisation est activée sur votre téléphone puis réessayez.",
          variant: "destructive",
        });
      }
      return location;
    } finally {
      isLocatingRef.current = false;
      setIsLoadingLocation(false);
    }
  };

  // Déterminer si l'utilisateur peut envoyer des alertes (Chasseurs, Guides et agents Standard/Superviseur sur ALERTE)
  const canSendAlerts =
    isAlerteStandardAgent ||
    (!isAdmin && (isFieldChasseReporter || ((isSectorAgent || isRegionalAgent || isDefaultRole || isSupervisorRole) && isAlerteDomain)));

  // Effet pour gérer la configuration initiale en fonction du type d'utilisateur
  useEffect(() => {
    // Initialiser sans type d'alerte sélectionné (l'utilisateur choisit Braconnage, Coupe de bois ou Feux de brousse)
    setSelectedAlertType(null);
    if (isFieldChasseReporter) {
      setShowAlertForm(true);
    }

    // Auto-capture de la localisation au chargement - UNE SEULE FOIS
    if (canSendAlerts && !locationPermissionDenied && !geoAutoAttemptedRef.current) {
      geoAutoAttemptedRef.current = true;

      const checkLocation = async () => {
        try {
          const permissionState = await checkGeolocationPermission();
          if (permissionState === 'denied') {
            setLocationPermissionDenied(true);
            toast({
              variant: "destructive",
              title: "Accès à la géolocalisation requis",
              description: "L'application a besoin d'accéder à votre position pour envoyer des alertes. Veuillez autoriser l'accès à la géolocalisation dans les paramètres de votre navigateur.",
              duration: 10000,
            });
          } else {
            // Capture rapide et silencieuse (style Carnet) dès l'ouverture
            handleGetLocation(false, true);
          }
        } catch (error) {
          console.error('Erreur lors de la vérification de la géolocalisation :', error);
        }
      };

      checkLocation();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canSendAlerts, locationPermissionDenied]);

  // Gestion de l'envoi d'une alerte
  const submitAlert = async (force: boolean = false) => {
    if (!selectedAlertType) return;
    // Si SPOTREP sélectionné et modal pas encore ouvert, ouvrir le modal
    if (selectedAlertType === 'spotrep' && !showSpotrepModal) {
      setShowSpotrepModal(true);
      return;
    }

    try {
      setIsSendingAlert(true);

      // Stratégie Carnet : utiliser immédiatement le fix récent (< 2 min) sans attente bloquante.
      // Si aucun fix récent n'existe, capture rapide non bloquante (~0,3-2,5 s).
      const cachedFix = getSharedLastGpsFix(FAST_GPS_MAX_AGE_MS);
      const targetLocation = cachedFix
        ? { latitude: cachedFix.lat, longitude: cachedFix.lon }
        : (await handleGetLocation(false, true)) || location;

      if (!targetLocation) {
        toast({
          variant: "destructive",
          title: "Position GPS requise",
          description: "Impossible d'envoyer l'alerte sans coordonnées GPS valides.",
        });
        setIsSendingAlert(false);
        return;
      }

      // Créer l'objet alerte selon le format attendu par l'API
      // Préparer et corriger les coordonnées si inversées (heuristique Sénégal)
      const rawLat = Number(targetLocation.latitude);
      const rawLon = Number(targetLocation.longitude);
      let lat = rawLat;
      let lon = rawLon;
      // Sénégal ~ lat [12,17], lon [-18,-12]. Si on voit lat très négatif et lon positif, on inverse.
      if (isFinite(lat) && isFinite(lon) && lat < -10 && lon > 10 && lon < 30) {
        const tmp = lat; lat = lon; lon = tmp;
        console.warn('[AlertsPage] Coordonnées inversées détectées, application du swap lat/lon.', { before: { rawLat, rawLon }, after: { lat, lon } });
      }

      const trimmedMsg = messageText.trim();
      const alertData = {
        title: `Alerte ${selectedAlertType}`,
        message: (selectedAlertType === 'spotrep' && trimmedMsg)
          ? trimmedMsg
          : `Nouvelle alerte de type ${selectedAlertType} détectée`,
        type: 'warning',
        nature: selectedAlertType,
        zone: `${lat},${lon}`,  // Format attendu: "lat,lon"
        latitude: lat,
        longitude: lon,
        region: user?.region || '',  // Ajout de la région de l'utilisateur
        isRead: false
      };

      console.log('Envoi de l\'alerte:', alertData);

      // Préparation du payload avec FormData si des médias sont présents
      let finalData: any = alertData;
      const attachments: any[] = [];
      
      if (spotrepPhoto || spotrepAudio) {
        const formData = new FormData();
        Object.entries(alertData).forEach(([key, value]) => {
          formData.append(key, String(value));
        });
        if (spotrepPhoto) {
          formData.append('image', spotrepPhoto, 'photo.jpg');
          attachments.push({ fieldName: 'image', file: spotrepPhoto });
        }
        if (spotrepAudio) {
          formData.append('audio', spotrepAudio, spotrepAudio.name || 'audio.webm');
          attachments.push({ fieldName: 'audio', file: spotrepAudio });
        }
        finalData = formData;
      }
      
      if (force) {
        if (finalData instanceof FormData) {
          finalData.append('force', 'true');
        } else {
          finalData.force = true;
        }
      }

      // Gestion de l'envoi avec support Offline-First complet
      let wasQueuedOffline = false;
      if (!navigator.onLine) {
        // Hors-ligne détecté immédiatement : on met en file d'attente locale
        try { await createOfflineAlert(alertData, 3, attachments); } catch (e) { console.warn('[Offline] createOfflineAlert fallback error (non-blocking):', e); }
        wasQueuedOffline = true;
        toast({
          title: "Mode hors-ligne",
          description: "Alerte mise en attente. Envoi automatique dès le retour du réseau.",
        });
      } else {
        // Tentative en ligne
        try {
          const responseData: any = await apiRequest({ url: '/api/alerts', method: 'POST', data: finalData });
          if ((responseData as any)?.ok === false) {
            console.error('Erreur API:', responseData);
            throw new Error((responseData as any)?.error || (responseData as any)?.message || 'Échec de l\'envoi de l\'alerte');
          }
          toast({ title: 'Alerte envoyée', description: 'Votre alerte a été envoyée avec succès.' });
        } catch (e: any) {
          const msg = String(e?.message || '').toLowerCase();
          const isServerDown = e?.status === 502 || e?.status === 503 || e?.status === 504;
          // Si l'erreur ressemble à une perte de connexion, on bascule en Offline
          if (msg.includes('fetch') || msg.includes('network') || msg.includes('survenue') || msg.includes('serveur') || isServerDown) {
            try { await createOfflineAlert(alertData, 3, []); } catch (e2) { console.warn('[Offline] createOfflineAlert fallback error (non-blocking):', e2); }
            wasQueuedOffline = true;
            toast({
              title: "Réseau instable",
              description: "Alerte sauvegardée localement. Envoi dès le retour du réseau.",
            });
          } else {
            throw e; // Lancer l'erreur pour la gestion des doublons (409) ou expiration de session (401)
          }
        }
      }

      // Réinitialiser le formulaire
      resetForm();
      setMessageText("");
      setShowSpotrepModal(false);
      clearSpotrepPhoto();
      clearSpotrepAudio();

      // Relancer la géolocalisation automatiquement pour la prochaine alerte
      handleGetLocation();

      if (wasQueuedOffline) {
        // Injection optimiste : ajouter l'alerte en attente dans le cache local
        const pendingAlert: Alert = {
          id: String(Date.now()),  // ID temporaire sous forme de chaîne de caractères
          title: alertData.title,
          message: alertData.message,
          type: alertData.type as any,
          nature: alertData.nature as any,
          isRead: true,
          isPending: true,
          createdAt: new Date().toISOString(),
          region: alertData.region || undefined,
          sender: {
            username: user?.username || 'moi',
            firstName: user?.firstName || '',
            lastName: user?.lastName || '',
            role: user?.role || 'agent',
            region: user?.region || undefined,
          },
          location: { latitude: alertData.latitude, longitude: alertData.longitude },
        };
        queryClient.setQueryData(["/api/alerts/sent", user?.id], (old: any) => {
          const arr = Array.isArray(old) ? old : [];
          return [pendingAlert, ...arr];
        });
      } else {
        // En ligne : recharger les alertes (inbox et outbox)
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["/api/alerts/received", user?.id] }),
          queryClient.invalidateQueries({ queryKey: ["/api/alerts/sent", user?.id] })
        ]);
      }

    } catch (error: any) {
      console.error('Erreur lors de l\'envoi de l\'alerte:', error);
      const msg = String(error?.message || '');
      const isDuplicate = msg.includes('déjà été enregistrée') || msg.includes('ALERT_DUPLICATE') || (error?.response?.status === 409);
      if (isDuplicate) {
        const body = error?.body || {};
        setDuplicateModalInfo({
          nature: isFieldChasseReporter ? 'autre' : selectedAlertType,
          lat: location?.latitude ?? null,
          lon: location?.longitude ?? null,
          self: !!body?.self || String(body?.code || '').toUpperCase() === 'ALERT_DUPLICATE_SELF',
          createdAt: body?.createdAt || null,
          sender: body?.sender || null,
          alertRegion: body?.alertRegion || null,
          alertDepartement: body?.alertDepartement || null,
          alertArrondissement: body?.alertArrondissement || null,
          alertCommune: body?.alertCommune || null,
          radiusMeters: typeof body?.radiusMeters === 'number' ? body.radiusMeters : null,
        });
        setDuplicateModalOpen(true);
      } else if (msg.toLowerCase().includes('non authentifi') || msg.includes('401')) {
        toast({ title: 'Session expirée', description: 'Veuillez vous reconnecter pour envoyer une alerte.', variant: 'destructive' });
      } else {
        toast({
          title: 'Erreur',
          description: 'Une erreur est survenue lors de l\'envoi de l\'alerte. Veuillez réessayer.',
          variant: 'destructive',
        });
      }
    } finally {
      setIsSendingAlert(false);
    }
  };

  const handleSendAlert = () => submitAlert(false);

  const handleForceSendAlert = (e?: React.MouseEvent) => {
    if (e && e.preventDefault) {
      e.preventDefault();
      e.stopPropagation();
    }
    setDuplicateModalOpen(false);
    submitAlert(true);
  };

  // Gestion de la réinitialisation du formulaire
  const resetForm = () => {
    setAlertNature('braconnage'); // Valeur par défaut
    // ON NE RESET PAS LA LOCATION ICI POUR POUVOIR ENVOYER PLUSIEURS ALERTES RAPIDEMENT
    setSelectedAlertType(null);
  };

  // Debug des valeurs de contrôle d'affichage (uniquement en développement)
  useEffect(() => {
    if (process.env.NODE_ENV === 'development') {
      console.debug('[AlertsPage] user.role:', user?.role, 'user.type:', (user as any)?.type, {
        isSectorAgent,
        isReadOnlyUser,
        canSendAlerts,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.role, isSectorAgent, isReadOnlyUser, canSendAlerts]);

  const alertsTotalFooterClass =
    "shrink-0 border-t border-gray-200 bg-white py-2.5 px-3 text-center text-sm text-muted-foreground " +
    (isAlertMobileChromeless
      ? "fixed left-0 right-0 z-[240] bottom-16 shadow-[0_-1px_4px_rgba(0,0,0,0.06)] md:static md:z-auto md:bottom-auto md:rounded-b-lg md:shadow-none"
      : "rounded-b-lg");

  const showInboxTotalFooter = activeTab === "inbox" && filteredInbox.length > 0;
  const showOutboxTotalFooter = activeTab !== "inbox" && sentAlertsData.length > 0;
  const listScrollPadding =
    isAlertMobileChromeless && (showInboxTotalFooter || showOutboxTotalFooter)
      ? "pb-20 md:pb-4"
      : "";

  const mobileAlertLayout = isAlertMobileChromeless && canSendAlerts;
  const mobileSupervisorLayout = isAlertMobileChromeless && !canSendAlerts;

  const isAgentDedicatedListPage = mobileAlertLayout && agentListView !== null;
  const isAgentSummaryHome = mobileAlertLayout && agentListView === null;
  const showLeftColumn = canSendAlerts && !isAgentDedicatedListPage;

  return (
    <div className={isChromelessChasseAlerts || isAlertMobileChromeless ? "fixed inset-0 flex flex-col overflow-hidden bg-slate-50" : isAmodiataire ? "w-full h-full flex-1 min-h-0 flex flex-col overflow-hidden bg-transparent" : `flex flex-col bg-transparent min-h-0`}>
      {(isChromelessChasseAlerts || isAlertMobileChromeless) && <AgentTopHeader />}
      <div className={
        isChromelessChasseAlerts
          ? (showHunterSentAlerts
            ? "flex-1 flex flex-col min-h-0 overflow-hidden pb-16"
            : "flex-1 overflow-y-auto overflow-x-hidden no-scrollbar overscroll-contain pb-24")
          : isAlertMobileChromeless
            ? "flex-1 flex flex-col min-h-0 overflow-hidden pb-16"
            : isAmodiataire
              ? "w-full flex-1 flex flex-col min-h-0"
              : `w-full flex-1 flex flex-col min-h-0 justify-center px-2 sm:px-4 py-2 sm:py-3 lg:py-4`
      }>
        <div className={isFieldChasseReporter && !isAmodiataire ? `w-full max-w-3xl flex flex-col flex-1 min-h-0 mx-auto px-2 sm:px-4 ${showHunterSentAlerts ? 'py-2 sm:py-3' : 'py-4'}` : `w-full flex flex-col flex-1 min-h-0 mx-auto`}>
          {/* Bouton Retour + Actions - Barre supérieure */}
          <div className="shrink-0 bg-white rounded-t-lg shadow-sm border border-b-0 border-gray-200 px-3 py-2 flex flex-wrap items-center gap-2 justify-between">
            {/* Fil d'Ariane lorsque Chasseur/Guide/Amodiataire ou Agent consulte les alertes envoyées, sinon Bouton Retour */}
            {isFieldChasseReporter && showHunterSentAlerts ? (
              <div className="flex items-center gap-1.5 text-sm min-w-0">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-emerald-700 hover:text-emerald-900 hover:bg-emerald-50 flex items-center gap-1.5 px-2 h-8 font-semibold"
                  onClick={() => setShowHunterSentAlerts(false)}
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Alertes</span>
                </Button>
                <span className="text-slate-400 select-none">/</span>
                <span className="font-bold text-slate-800 truncate">Mes alertes envoyées</span>
              </div>
            ) : isAgentDedicatedListPage ? (
              <div className="flex items-center gap-1.5 text-sm min-w-0">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-emerald-700 hover:text-emerald-900 hover:bg-emerald-50 flex items-center gap-1.5 px-2 h-8 font-semibold"
                  onClick={() => setAgentListView(null)}
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Alertes</span>
                </Button>
                <span className="text-slate-400 select-none">/</span>
                <span className="font-bold text-slate-800 truncate">
                  {agentListView === 'outbox' ? 'Alertes envoyées' : 'Alertes reçues'}
                </span>
              </div>
            ) : isAmodiataire ? (
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
                  <Bell className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 truncate">
                    Alertes de ma zone amodiée
                  </div>
                  <div className="text-xs text-slate-500 truncate">
                    Signalements envoyés par vos guides et chasseurs dans votre zone ({alerts.length})
                  </div>
                </div>
              </div>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="text-gray-600 hover:text-gray-900 flex items-center gap-2 transition-all hover:bg-gray-100"
                onClick={() => {
                  const _alertDomain = (typeof window !== 'undefined' ? localStorage.getItem('domain') || '' : '').toUpperCase();
                  if (_alertDomain === 'ALERTE') {
                    navigate((user as any)?.isSupervisorRole ? '/supervisor' : '/default-home');
                  } else {
                    window.history.back();
                  }
                }}
              >
                <ArrowLeft className="h-4 w-4" />
                <span className="font-medium">Retour</span>
              </Button>
            )}
            <div className="flex flex-wrap gap-2">
              {(isAlerteStandardAgent || isDefaultRole || isSupervisorRole) && (
                <Button
                  onClick={() => {
                    if (isAlerteDomain) {
                      try { localStorage.setItem("domain", "ALERTE"); } catch {}
                      navigate("/sms");
                      return;
                    }
                    let smsPath = "/sms";
                    if (isSectorAgent || user?.type === "secteur" || user?.role === "sub-agent") {
                      smsPath = "/sector-sms";
                    } else if (isRegionalAgent || user?.role === "agent") {
                      smsPath = "/regional-sms";
                    }
                    navigate(smsPath);
                  }}
                  className="relative flex items-center justify-center h-9 w-9 p-0 rounded-lg bg-gradient-to-r from-emerald-600 to-green-700 hover:from-emerald-700 hover:to-green-800 text-white shadow-sm transition-all active:scale-95"
                  title="Messagerie SMS"
                >
                  <MessageSquare className="h-4 w-4" />
                  {msgUnread > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 bg-red-500 text-white text-[9px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center shadow-md animate-pulse">
                      {msgUnread}
                    </span>
                  )}
                </Button>
              )}
              {unreadCount > 0 && activeTab === "inbox" && !isAlerteStandardAgent && !isDefaultRole && (
                <Button
                  variant="outline"
                  className="border-blue-300 text-blue-600 hover:bg-blue-50 transition-colors rounded-lg text-xs sm:text-sm h-9"
                  onClick={markAllAsRead}
                >
                  <CheckCheck className="h-4 w-4 mr-2 hidden sm:inline" />
                  Marquer tout comme lu
                </Button>
              )}
              {/* Bouton "Activer les notifications" masqué : la permission est gérée automatiquement à l'installation de l'APK */}
            </div>
          </div>

          {/* Mobile Alerte : formulaire compact puis liste ; desktop : 2 colonnes */}
          <div
            className={
              isAgentSummaryHome
                ? "flex flex-1 min-h-0 flex-col gap-3 overflow-y-auto px-2 sm:px-4 py-3 max-w-3xl mx-auto w-full"
                : mobileAlertLayout
                  ? "flex flex-1 min-h-0 flex-col gap-2"
                  : mobileSupervisorLayout
                    ? "flex flex-1 min-h-0 flex-col"
                    : (showLeftColumn
                      ? `flex flex-1 min-h-0 flex-col ${!isFieldChasseReporter ? "lg:grid lg:grid-cols-[minmax(340px,420px)_1fr] lg:gap-4" : "w-full"} gap-0`
                      : "flex flex-1 min-h-0 flex-col")
            }
          >

            {/* === COLONNE GAUCHE : Formulaire d'envoi === */}
            {showLeftColumn && !(isFieldChasseReporter && showHunterSentAlerts) && (
              <div
                className={
                  isAgentSummaryHome
                    ? "shrink-0 rounded-xl border border-gray-200 bg-white p-4 shadow-sm w-full"
                    : mobileAlertLayout
                      ? "shrink-0 max-h-[38vh] overflow-y-auto no-scrollbar rounded-lg border border-gray-200 bg-white p-3 shadow-md lg:max-h-none lg:overflow-visible lg:p-4 lg:sticky lg:top-4 lg:self-start"
                      : isFieldChasseReporter
                        ? "w-full bg-white rounded-b-lg shadow-md border border-gray-200 p-4 sm:p-6"
                        : "bg-white rounded-b-lg lg:rounded-lg shadow-md border border-gray-200 p-4 lg:sticky lg:top-4 lg:self-start"
                }
              >
                {!mobileAlertLayout && (
                  <h3 className="mb-3 text-lg font-semibold text-gray-800">
                    {isFieldChasseReporter ? 'Signaler une alerte' : 'Envoyer une alerte rapide'}
                  </h3>
                )}

                {/* Géolocalisation status */}
                {!location ? (
                  <div className={`flex items-center gap-3 px-4 py-3 rounded-xl border ${locationPermissionDenied ? 'bg-red-50 border-red-200 text-red-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>
                    <MapPin className={`h-5 w-5 ${locationPermissionDenied ? 'text-red-500' : 'text-emerald-500 animate-pulse'}`} />
                    <div>
                      <p className="font-semibold text-sm">
                        {locationPermissionDenied
                          ? 'Accès refusé'
                          : isLoadingLocation
                            ? 'Récupération de la position...'
                            : 'En attente de position GPS...'}
                      </p>
                      {locationPermissionDenied && (
                        <p className="text-xs mt-0.5">Veuillez autoriser l'accès à votre position dans les paramètres de votre navigateur.</p>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2 mb-3">
                    <div className="flex items-center justify-between p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                      <div className="flex items-start gap-2">
                        <MapPin className="h-4 w-4 text-emerald-600 mt-0.5" />
                        <div className="flex flex-col">
                          <span className="text-sm text-emerald-800 font-medium">Position enregistrée</span>
                          <span className="text-xs text-emerald-600 mt-0.5">{location.latitude.toFixed(4)}, {location.longitude.toFixed(4)}</span>
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => handleGetLocation(true)}
                        disabled={isLoadingLocation}
                        className={`h-8 w-8 rounded-lg bg-emerald-100/80 hover:bg-emerald-200 border border-emerald-300 text-emerald-700 hover:text-emerald-950 transition-colors ${isLoadingLocation ? 'animate-spin' : ''}`}
                        title="Re-capturer ma position"
                      >
                        <RefreshCw className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                )}

                {/* Type d'alerte pour Chasseurs et Guides : Braconnage, Coupe de bois, Feux de brousse */}
                {isFieldChasseReporter && location && (
                  <div className="mt-3 mb-4">
                    <label className="block text-xs font-medium text-gray-700 mb-2">
                      Type d'alerte
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {([
                        { id: 'braconnage' as const, label: 'Braconnage', activeBg: 'bg-red-50', activeBorder: 'border-red-400', activeText: 'text-red-600', activeRing: 'ring-red-100', hoverBg: 'hover:bg-red-50', hoverBorder: 'hover:border-red-300', dotColor: 'bg-red-500' },
                        { id: 'trafic-bois' as const, label: 'Coupe de bois', activeBg: 'bg-amber-50', activeBorder: 'border-amber-400', activeText: 'text-amber-700', activeRing: 'ring-amber-100', hoverBg: 'hover:bg-amber-50', hoverBorder: 'hover:border-amber-300', dotColor: 'bg-amber-500' },
                        { id: 'feux_de_brousse' as const, label: 'Feux de brousse', activeBg: 'bg-orange-50', activeBorder: 'border-orange-400', activeText: 'text-orange-600', activeRing: 'ring-orange-100', hoverBg: 'hover:bg-orange-50', hoverBorder: 'hover:border-orange-300', dotColor: 'bg-orange-500' },
                      ]).map((type) => {
                        const isActive = selectedAlertType === type.id;
                        return (
                          <Button
                            key={type.id}
                            type="button"
                            variant="outline"
                            onClick={() => setSelectedAlertType(isActive ? null : type.id)}
                            className={`relative flex flex-col items-center justify-center gap-1.5 py-3 px-2 h-auto border-2 rounded-xl transition-all ${
                              isActive
                                ? `${type.activeBg} ${type.activeBorder} ${type.activeText} ring-2 ${type.activeRing}`
                                : `${type.hoverBg} ${type.hoverBorder} border-gray-200`
                            }`}
                          >
                            <NatureIcon nature={type.id} size={24} />
                            <span className="text-[11px] sm:text-xs font-semibold text-center leading-tight">{type.label}</span>
                            {isActive && (
                              <span className={`absolute top-1.5 right-1.5 w-2 h-2 ${type.dotColor} rounded-full`}></span>
                            )}
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Type d'alerte buttons - 3 visibles + scroll horizontal */}
                {!isFieldChasseReporter && location && (
                  <div className="relative mt-3">
                    <div 
                      ref={scrollContainerRef}
                      onScroll={handleScrollTypes}
                      className="flex gap-2 overflow-x-auto pb-1 no-scrollbar scroll-smooth" 
                      style={{ WebkitOverflowScrolling: 'touch' }}
                    >
                      {([
                        { id: 'braconnage' as const, label: 'Braconnage', activeBg: 'bg-red-50', activeBorder: 'border-red-400', activeText: 'text-red-600', activeRing: 'ring-red-100', hoverBg: 'hover:bg-red-50', hoverBorder: 'hover:border-red-300', dotColor: 'bg-red-500' },
                        { id: 'trafic-bois' as const, label: 'Coupe de bois', activeBg: 'bg-amber-50', activeBorder: 'border-amber-400', activeText: 'text-amber-700', activeRing: 'ring-amber-100', hoverBg: 'hover:bg-amber-50', hoverBorder: 'hover:border-amber-300', dotColor: 'bg-amber-500' },
                        { id: 'feux_de_brousse' as const, label: 'Feux de brousse', activeBg: 'bg-orange-50', activeBorder: 'border-orange-400', activeText: 'text-orange-600', activeRing: 'ring-orange-100', hoverBg: 'hover:bg-orange-50', hoverBorder: 'hover:border-orange-300', dotColor: 'bg-orange-500' },
                        { id: 'defrichement' as const, label: 'Défrichement', activeBg: 'bg-lime-50', activeBorder: 'border-lime-500', activeText: 'text-lime-700', activeRing: 'ring-lime-100', hoverBg: 'hover:bg-lime-50', hoverBorder: 'hover:border-lime-300', dotColor: 'bg-lime-500' },
                        { id: 'empietement' as const, label: 'Empiètement', activeBg: 'bg-purple-50', activeBorder: 'border-purple-400', activeText: 'text-purple-600', activeRing: 'ring-purple-100', hoverBg: 'hover:bg-purple-50', hoverBorder: 'hover:border-purple-300', dotColor: 'bg-purple-500' },
                        { id: 'spotrep' as const, label: 'Spot Rep', activeBg: 'bg-cyan-50', activeBorder: 'border-cyan-400', activeText: 'text-cyan-700', activeRing: 'ring-cyan-100', hoverBg: 'hover:bg-cyan-50', hoverBorder: 'hover:border-cyan-300', dotColor: 'bg-cyan-500' },
                      ]).map((type) => {
                        const isActive = selectedAlertType === type.id;
                        return (
                          <Button
                            key={type.id}
                            variant="outline"
                            onClick={() => setSelectedAlertType(type.id)}
                            className={`relative flex flex-col items-center justify-center gap-1 py-3 h-auto border-2 rounded-xl transition-all shrink-0 w-[calc(33.333%-6px)] min-w-[90px] ${
                              isActive
                                ? `${type.activeBg} ${type.activeBorder} ${type.activeText} ring-2 ${type.activeRing}`
                                : `${type.hoverBg} ${type.hoverBorder} border-gray-200`
                            }`}
                          >
                            <NatureIcon nature={type.id} size={24} />
                            <span className="text-[10px] sm:text-xs font-semibold">{type.label}</span>
                            {isActive && (
                              <span className={`absolute top-1 right-1 w-2 h-2 ${type.dotColor} rounded-full`}></span>
                            )}
                          </Button>
                        );
                      })}
                    </div>
                    {/* Bouton cliquable de défilement horizontal GAUCHE (souris + tactile) */}
                    {canScrollLeft && (
                      <div className="absolute left-0 top-0 bottom-1 w-10 flex items-center justify-start pl-0.5 pointer-events-none bg-gradient-to-r from-white via-white/85 to-transparent">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            scrollContainerRef.current?.scrollBy({ left: -240, behavior: 'smooth' });
                          }}
                          className="pointer-events-auto h-7 w-7 rounded-full bg-white hover:bg-emerald-50 border border-emerald-400 text-emerald-700 shadow-md flex items-center justify-center transition-all hover:scale-105 active:scale-95"
                          title="Voir les types précédents"
                          aria-label="Défiler vers la gauche"
                        >
                          <ChevronLeft className="h-4 w-4 stroke-[2.5]" />
                        </button>
                      </div>
                    )}
                    {/* Bouton cliquable de défilement horizontal DROITE (souris + tactile) */}
                    {canScrollRight && (
                      <div className="absolute right-0 top-0 bottom-1 w-10 flex items-center justify-end pr-0.5 pointer-events-none bg-gradient-to-l from-white via-white/85 to-transparent">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            scrollContainerRef.current?.scrollBy({ left: 240, behavior: 'smooth' });
                          }}
                          className="pointer-events-auto h-7 w-7 rounded-full bg-emerald-600 hover:bg-emerald-700 border border-emerald-700 text-white shadow-md flex items-center justify-center transition-all hover:scale-105 active:scale-95"
                          title="Voir plus de types d'alerte (Défrichement, Empiètement, Spot Rep)"
                          aria-label="Défiler vers la droite"
                        >
                          <ChevronRight className="h-4 w-4 stroke-[2.5]" />
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Action Area (Send Button - toujours visible mais désactivé tant qu'aucune alerte n'est choisie) */}
                {location && (
                  <div className="mt-1">
                    <div className="pt-2">
                      <Button
                        className={`w-full h-11 text-base font-bold transition-all ${
                          !selectedAlertType
                            ? "bg-slate-300 text-slate-500 cursor-not-allowed hover:bg-slate-300"
                            : "bg-green-600 hover:bg-green-700 text-white"
                        }`}
                        onClick={handleSendAlert}
                        disabled={isSendingAlert || !selectedAlertType}
                      >
                        {isSendingAlert ? (
                          <>
                            <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                            </svg>
                            Envoi en cours...
                          </>
                        ) : !selectedAlertType ? (
                          "Sélectionnez un type d'alerte"
                        ) : (
                          `Envoyer l'alerte ${selectedAlertType === 'braconnage' ? 'de braconnage' :
                            selectedAlertType === 'trafic-bois' ? 'de coupe de bois' :
                              selectedAlertType === 'feux_de_brousse' ? 'de feux de brousse' :
                                selectedAlertType === 'defrichement' ? 'de défrichement' :
                                  selectedAlertType === 'empietement' ? 'd\'empiètement' :
                                    selectedAlertType === 'spotrep' ? 'SPOTREP' : 'd\'informations'}`
                        )}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* === CHASSEURS & GUIDES : Bouton d'accès OU Page complète Mes alertes envoyées === */}
            {isFieldChasseReporter && (() => {
              const resolveHunterAlertNature = (a: Alert): 'braconnage' | 'trafic-bois' | 'feux_de_brousse' | 'autre' => {
                const rawNature = String(a.nature || '').toLowerCase();
                const rawTitle = String(a.title || '').toLowerCase();
                if (rawNature === 'braconnage' || rawTitle.includes('braconnage')) return 'braconnage';
                if (rawNature === 'trafic-bois' || rawNature === 'trafic_bois' || rawTitle.includes('trafic') || rawTitle.includes('bois')) return 'trafic-bois';
                if (rawNature === 'feux_de_brousse' || rawNature === 'feux-de-brousse' || rawTitle.includes('feu') || rawTitle.includes('brousse')) return 'feux_de_brousse';
                return 'autre';
              };

              if (!showHunterSentAlerts) {
                return (
                  <div className="mt-3 w-full bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowHunterSentAlerts(true)}
                      className="w-full px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 active:bg-slate-100 transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <div className="h-9 w-9 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
                          <Bell className="h-4 w-4" />
                        </div>
                        <div className="text-left">
                          <span className="text-sm font-bold text-slate-800 block leading-tight">
                            Mes alertes envoyées
                          </span>
                          <span className="text-xs text-slate-500">
                            Total effectué : {sentAlertsData.length} alerte{sentAlertsData.length > 1 ? 's' : ''}
                          </span>
                        </div>
                      </div>
                      <ChevronRight className="h-5 w-5 text-slate-400 shrink-0" />
                    </button>
                  </div>
                );
              }

              const counts = sentAlertsData.reduce(
                (acc: Record<string, number>, a: Alert) => {
                  const key = resolveHunterAlertNature(a);
                  acc[key] = (acc[key] || 0) + 1;
                  return acc;
                },
                {}
              );
              const chips = [
                { key: 'braconnage', label: 'Braconnage', cls: 'bg-red-50 text-red-700 border-red-200' },
                { key: 'trafic-bois', label: 'Coupe de bois', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
                { key: 'feux_de_brousse', label: 'Feux de brousse', cls: 'bg-orange-50 text-orange-700 border-orange-200' },
                { key: 'autre', label: 'Information', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
              ].filter((c) => (counts[c.key] || 0) > 0);

              return (
                <div className="flex-1 min-h-0 flex flex-col w-full bg-white rounded-b-lg border border-gray-200 shadow-md overflow-hidden">
                  {/* En-tête récapitulatif fixe */}
                  <div className="shrink-0 px-4 py-3 bg-white border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs sm:text-sm font-semibold text-slate-700">
                      Total effectué : <span className="font-bold text-slate-900">{sentAlertsData.length}</span> alerte{sentAlertsData.length > 1 ? 's' : ''}
                    </div>
                    {chips.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {chips.map((c) => (
                          <span
                            key={c.key}
                            className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${c.cls}`}
                          >
                            {c.label} : {counts[c.key]}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Liste défilante style messagerie téléphone avec barre de défilement visible sur ordinateur */}
                  <div
                    className="flex-1 min-h-0 overflow-y-scroll px-3 sm:px-4 py-3 bg-slate-50/80 space-y-2.5"
                    style={{ WebkitOverflowScrolling: 'touch', scrollbarGutter: 'stable' }}
                  >
                    {isLoadingSent && sentAlertsData.length === 0 ? (
                      <div className="py-12 text-center text-sm text-slate-500">Chargement de vos alertes...</div>
                    ) : sentAlertsData.length === 0 ? (
                      <div className="py-12 text-center text-sm text-slate-500">
                        Aucune alerte envoyée pour le moment.
                      </div>
                    ) : (
                      sentAlertsData.map((alert: Alert) => {
                        const natureKey = resolveHunterAlertNature(alert);
                        const label =
                          natureKey === 'braconnage'
                            ? 'Alerte Braconnage'
                            : natureKey === 'trafic-bois'
                              ? 'Alerte Coupe de bois'
                              : natureKey === 'feux_de_brousse'
                                ? 'Alerte Feux de brousse'
                                : alert.title || 'Information';
                        const created = alert.createdAt ? new Date(alert.createdAt) : null;
                        const dateStr =
                          created && !isNaN(created.getTime())
                            ? format(created, "dd/MM/yyyy à HH:mm", { locale: fr })
                            : 'Date inconnue';
                        const locLabel = formatAlertLocation(alert);
                        const gpsText = alert.location
                          ? `${alert.location.latitude.toFixed(4)}, ${alert.location.longitude.toFixed(4)}`
                          : null;

                        const readers = Array.isArray(alert.readByDetails) && alert.readByDetails.length > 0
                          ? alert.readByDetails.map((r) => (r.role ? `${r.name} (${r.role})` : r.name))
                          : Array.isArray(alert.readByRoles) && alert.readByRoles.length > 0
                            ? alert.readByRoles
                            : [];
                        const hasBeenRead = readers.length > 0;

                        return (
                          <div
                            key={alert.id}
                            className="bg-white rounded-2xl border border-slate-200/90 px-4 py-3 flex items-start justify-between gap-3 shadow-xs hover:border-emerald-300 transition-colors"
                          >
                            <div className="flex items-start gap-3 min-w-0">
                              <div className="h-10 w-10 rounded-full bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                                <NatureIcon nature={natureKey} size={22} />
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <p className="text-sm font-bold text-slate-900 truncate">{label}</p>
                                  {(() => {
                                    const st = normalizeAlertTreatmentStatus(alert.treatmentStatus);
                                    if (st === "nouvelle") return null;
                                    const meta = getAlertStatusMeta(st);
                                    return (
                                      <span
                                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap shrink-0 ${meta.badgeClass}`}
                                      >
                                        <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                                        {meta.label}
                                      </span>
                                    );
                                  })()}
                                </div>
                                <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
                                  <Clock className="h-3.5 w-3.5 shrink-0" />
                                  <span>{dateStr}</span>
                                </p>
                                <p className="text-xs text-slate-600 flex items-center gap-1.5 mt-1 truncate">
                                  <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                                  <span className="truncate">
                                    {locLabel !== 'NON DÉFINI' ? locLabel : gpsText || 'Position enregistrée'}
                                  </span>
                                </p>
                                {hasBeenRead && (
                                  <p className="text-xs text-emerald-700 font-medium flex items-center gap-1.5 mt-1.5">
                                    <CheckCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                                    <span className="truncate">Lu par : {readers.join(', ')}</span>
                                  </p>
                                )}
                              </div>
                            </div>
                            {hasBeenRead ? (
                              <Badge
                                variant="outline"
                                className="shrink-0 text-[11px] bg-emerald-50 text-emerald-700 border-emerald-200 flex items-center gap-1"
                              >
                                <CheckCheck className="h-3 w-3" />
                                Lu
                              </Badge>
                            ) : (
                              <Badge
                                variant="outline"
                                className="shrink-0 text-[11px] bg-amber-50 text-amber-700 border-amber-200"
                              >
                                Non lu
                              </Badge>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })()}

            {/* === COLONNE DROITE : Liste des alertes (ou Résumé compact sur l'accueil Alerte) === */}
            {!isFieldChasseReporter && (
              <div
                className={
                  isAgentSummaryHome
                    ? "shrink-0 flex flex-col rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden"
                    : mobileAlertLayout
                      ? "flex min-h-0 flex-1 flex-col rounded-lg border border-gray-200 bg-white shadow-md"
                      : mobileSupervisorLayout
                        ? "flex min-h-0 flex-1 flex-col rounded-lg border border-gray-200 bg-white shadow-md"
                        : "bg-white rounded-b-lg lg:rounded-lg shadow-md border border-gray-200 flex flex-col min-h-0 flex-1"
                }
              >
                {!isAdmin && !isAmodiataire && (
                  <div className="shrink-0 px-4 py-3 border-b flex items-center justify-between bg-slate-50">
                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          setActiveTab('inbox');
                          if (mobileAlertLayout) setAgentListView('inbox');
                        }}
                        className={`text-xs font-semibold rounded-full px-4 py-1.5 border transition-all ${!isAgentSummaryHome && activeTab === 'inbox'
                          ? 'bg-green-600 border-green-600 text-white shadow-sm'
                          : 'bg-white border-gray-200 text-gray-700 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-700'
                          }`}
                      >
                        Alertes reçues
                      </button>
                      <button
                        onClick={() => {
                          setActiveTab('outbox');
                          if (mobileAlertLayout) setAgentListView('outbox');
                        }}
                        className={`text-xs font-semibold rounded-full px-4 py-1.5 border transition-all ${!isAgentSummaryHome && activeTab === 'outbox'
                          ? 'bg-green-600 border-green-600 text-white shadow-sm'
                          : 'bg-white border-gray-200 text-gray-700 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-700'
                          }`}
                      >
                        Alertes envoyées
                      </button>
                    </div>
                    <div className="text-xs text-gray-500 font-medium">
                      {isAgentSummaryHome
                        ? `${alerts.length} reçue(s)`
                        : activeTab === 'inbox'
                          ? `${alerts.length} reçue(s)`
                          : `${sentAlertsData.length} envoyée(s)`}
                    </div>
                  </div>
                )}
                {/* === Barre de filtrage / résumé compact (icônes + compteurs) === */}
                {(isAgentSummaryHome || activeTab === 'inbox') && (isAlertMobileChromeless || isAlerteStandardAgent || isDefaultRole || isSupervisorRole) && (() => {
                  const base = Array.isArray(alerts) ? alerts : [];
                  const counts = {
                    feux_de_brousse: base.filter(a => { const n = (a.nature || '').toLowerCase(); return n.includes('feu') || n.includes('brousse'); }).length,
                    'trafic-bois': base.filter(a => { const n = (a.nature || '').toLowerCase(); return n.includes('trafic') || n.includes('bois'); }).length,
                    braconnage: base.filter(a => { const n = (a.nature || '').toLowerCase(); return n.includes('braconn'); }).length,
                    autre: base.filter(a => { const n = (a.nature || '').toLowerCase(); return !n.includes('feu') && !n.includes('brousse') && !n.includes('trafic') && !n.includes('bois') && !n.includes('braconn'); }).length,
                  };
                  const categories = [
                    ...(!mobileAlertLayout ? [{ key: 'all', icon: '📋', label: 'Tout', color: '#059669', count: base.length }] : []),
                    { key: 'feux_de_brousse', icon: '🔥', label: 'Feux', color: '#ea580c', count: counts.feux_de_brousse },
                    { key: 'trafic-bois', icon: '🪵', label: 'Bois', color: '#8B5A2B', count: counts['trafic-bois'] },
                    { key: 'braconnage', icon: '🎯', label: 'Braconn.', color: '#dc2626', count: counts.braconnage },
                    { key: 'autre', icon: 'ℹ️', label: 'Info', color: '#6b7280', count: counts.autre },
                  ];
                  return (
                    <div className={`shrink-0 border-b border-gray-200 bg-white ${isAgentSummaryHome ? '' : 'md:hidden'}`}>
                      <div className="flex items-stretch overflow-x-auto no-scrollbar">
                        {categories.map(({ key, icon, label, color, count }) => {
                          const isActive = !isAgentSummaryHome && typeFilter === key;
                          return (
                            <button
                              key={key}
                              onClick={() => {
                                if (isAgentSummaryHome) {
                                  setTypeFilter(key);
                                  setActiveTab('inbox');
                                  setAgentListView('inbox');
                                } else {
                                  setTypeFilter(typeFilter === key ? 'all' : key);
                                }
                              }}
                              className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 py-2.5 px-1 text-center transition-all border-b-2 hover:bg-gray-50 ${isActive ? 'border-current bg-gray-50' : 'border-transparent'}`}
                              style={{ color: isActive ? color : '#64748b' }}
                            >
                              <span className="text-base leading-none">{icon}</span>
                              <span className="text-[10px] font-bold leading-tight truncate w-full">{label}</span>
                              <span
                                className="text-[10px] font-extrabold rounded-full min-w-[20px] h-[18px] px-1.5 flex items-center justify-center leading-none"
                                style={{ background: isActive ? color : (count > 0 ? color : '#e5e7eb'), color: (isActive || count > 0) ? '#fff' : '#6b7280' }}
                              >
                                {count}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
                {isAgentSummaryHome && (
                  <div className="shrink-0 border-t border-gray-200 bg-white py-2.5 px-3 text-center text-sm text-muted-foreground">
                    Total d&apos;alertes reçues : {alerts.length}
                  </div>
                )}
                {!isAgentSummaryHome && (
                <>
                {/* Barre d'actions inbox (recherche/filtre/tri) - fixe */}
                {activeTab === 'inbox' && (
                  <div className="shrink-0 px-4 py-3 border-b hidden md:flex flex-col gap-2 md:flex-row md:items-center md:justify-between bg-white">
                    <div className="w-full md:max-w-md relative">
                      <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <Input
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="pl-9"
                        placeholder="Rechercher une alerte..."
                      />
                    </div>

                    <div className="flex items-center gap-2 justify-end">
                      <div className="hidden md:block">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="outline" className="gap-2">
                              <Filter className="h-4 w-4" />
                              {typeFilter === "all" ? "Filtrer" :
                                typeFilter === "braconnage" ? "Braconnage" :
                                  typeFilter === "trafic-bois" ? "Coupe de bois" :
                                    typeFilter === "feux_de_brousse" ? "Feux de brousse" : "Autre / Information"}
                              <ChevronDown className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48">
                            <DropdownMenuItem onClick={() => setTypeFilter("all")}>
                              Toutes les alertes
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => setTypeFilter("braconnage")}>
                              Braconnage
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => setTypeFilter("trafic-bois")}>
                              Coupe de bois
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => setTypeFilter("feux_de_brousse")}>
                              Feux de brousse
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => setTypeFilter("autre")}>
                              Autre / Information
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => setSortNewestFirst((v) => !v)}
                        title={sortNewestFirst ? 'Tri: plus récent' : 'Tri: plus ancien'}
                      >
                        <ArrowUpDown className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                )}

                <div className={`flex-1 min-h-0 overflow-y-auto no-scrollbar ${listScrollPadding}`}>
                  {activeTab === "inbox" ? (
                    (isLoadingAlerts && alerts.length === 0) ? (
                      <div className="flex justify-center items-center py-8">
                        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
                      </div>
                    ) : filteredInbox.length === 0 ? (
                      isFieldChasseReporter
                        ? null
                        : (
                          <Card className="border-dashed border-gray-300 bg-gray-50 m-4">
                            <CardContent className="flex flex-col items-center justify-center py-8">
                              <Bell className="h-10 w-10 text-gray-400 mb-2" />
                              <p className="text-gray-500 text-center">
                                {isAmodiataire
                                  ? "Aucune alerte signalée par vos guides ou chasseurs dans votre zone amodiée pour le moment."
                                  : "Aucune alerte reçue pour le moment."}
                              </p>
                            </CardContent>
                          </Card>
                        )
                    ) : (
                      <>
                        <div className="px-4 py-3 border-b bg-slate-50">
                          <div className="font-semibold text-gray-800">Liste des Alertes</div>
                        </div>
                        {/* Grille responsive pour les cartes d'alerte */}
                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-0 xl:gap-3 xl:p-3">
                          {filteredInbox.map((alert: Alert) => {
                            const styles = getAlertTypeStyles(alert.type);
                            const senderStrip = getSenderRoleStyle(alert.sender);
                            const createdAtDate = alert.createdAt ? new Date(alert.createdAt) : null;
                            const timeAgo = createdAtDate && !isNaN(createdAtDate.getTime())
                              ? formatDistanceToNow(createdAtDate, { addSuffix: true, locale: fr })
                              : '';
                            const formatted = createdAtDate && !isNaN(createdAtDate.getTime())
                              ? format(createdAtDate, "dd/MM/yyyy à HH:mm", { locale: fr })
                              : '';

                            return (
                              <div key={alert.id} className={"flex gap-3 px-4 py-3 xl:rounded-xl xl:border xl:border-gray-100 xl:shadow-sm xl:bg-white hover:bg-slate-50 transition-colors cursor-pointer " + senderStrip}
                                onClick={() => {
                                  setDetailsAlert(alert);
                                  setDetailsOpen(true);
                                  if (!alert.isRead) markAsRead(alert.id);
                                }}
                              >
                                <div className="shrink-0 flex items-center justify-center">
                                  <div className={"h-9 w-9 rounded-full flex items-center justify-center border " + styles.border + " " + styles.bg}>
                                    {alert.nature ? <NatureIcon nature={alert.nature} size={18} /> : styles.icon}
                                  </div>
                                </div>

                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <div className="font-semibold text-gray-900 truncate">
                                      {(() => {
                                        let title = alert.title || 'Alerte';
                                        if (title === 'ALERTE FEUX_DE_BROUSSE' || title === 'Alerte feux_de_brousse') return 'Alerte Feux de Brousse';
                                        if (title === 'ALERTE TRAFIC_BOIS' || title === 'Alerte trafic-bois' || title === 'Alerte trafic_bois') return 'Alerte Coupe de Bois';
                                        if (title === 'ALERTE BRACONNAGE' || title === 'Alerte braconnage') return 'Alerte Braconnage';
                                        if (title === 'Alerte autre') return 'Autre / Information';
                                        return title;
                                      })()}
                                    </div>
                                    {getUrgencyTag(alert.type, alert.nature, alert.isPending)}
                                    {(() => {
                                      const st = normalizeAlertTreatmentStatus(alert.treatmentStatus);
                                      const meta = getAlertStatusMeta(st);
                                      return (
                                        <span
                                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap shrink-0 ${meta.badgeClass}`}
                                        >
                                          <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                                          {meta.label}
                                        </span>
                                      );
                                    })()}
                                    {!alert.isRead && (
                                      <Badge variant="secondary" className="bg-blue-100 text-blue-800">Non lu</Badge>
                                    )}
                                  </div>

                                  <div className="mt-0.5 text-sm text-gray-700 flex flex-wrap gap-x-4 gap-y-1">
                                    <div className="flex items-center gap-1">
                                      <User className="h-4 w-4 text-gray-500" />
                                      <span>
                                        {alert.sender?.role === 'agent' && alert.sender?.grade
                                          ? alert.sender.grade
                                          : (alert.sender?.firstName ?? alert.sender?.username ?? 'Utilisateur')}
                                        {alert.sender?.lastName ? ` ${alert.sender.lastName}` : ''}
                                        {' '}({alert.sender?.role === 'agent' && alert.sender?.roleMetier 
                                          ? alert.sender.roleMetier 
                                          : getProvenanceLabel(alert.sender?.role ?? 'unknown')})
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1">
                                      <MapPin className="h-4 w-4 text-gray-500" />
                                      <span>{formatAlertLocation(alert)}</span>
                                    </div>
                                  </div>

                                  <div className="mt-0.5 text-sm text-gray-500">
                                    {timeAgo ? (
                                      <>
                                        <span>{timeAgo}</span>
                                        <span className="ml-2">({formatted})</span>
                                      </>
                                    ) : (
                                      <span>-</span>
                                    )}
                                  </div>
                                </div>

                                <div className="shrink-0 flex flex-col sm:flex-row items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                                  <Button
                                    variant="outline"
                                    size="icon"
                                    className="h-8 w-8"
                                    onClick={() => {
                                      const lat = alert.location?.latitude;
                                      const lon = alert.location?.longitude;
                                      if (lat && lon) {
                                        markAsRead(alert.id).finally(() => {
                                          handleLocate(lat, lon, alert.title);
                                        });
                                      }
                                    }}
                                    disabled={!alert.location}
                                    title="Localiser"
                                  >
                                    <MapPin className="h-4 w-4" />
                                  </Button>
                                  {user?.role === 'admin' && (
                                    <Button
                                      variant="outline"
                                      size="icon"
                                      className="h-8 w-8"
                                      onClick={() => deleteAlert(alert.id)}
                                      title="Supprimer"
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </Button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )
                  ) : (
                    (isLoadingSent && sentAlertsData.length === 0) ? (
                      <div className="flex justify-center items-center py-8">
                        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
                      </div>
                    ) : sentAlertsData.length === 0 ? (
                      <Card className="border-dashed border-gray-300 bg-gray-50 m-4">
                        <CardContent className="flex flex-col items-center justify-center py-8">
                          <Bell className="h-10 w-10 text-gray-400 mb-2" />
                          <p className="text-gray-500 text-center">Aucune alerte envoyée pour le moment.</p>
                        </CardContent>
                      </Card>
                    ) : (
                      <>
                        {sentAlertsData.map((alert: Alert) => (
                          <MessageBubble
                            key={alert.id}
                            alert={alert}
                            isExpanded={expandedAlerts.includes(alert.id)}
                            onLocate={handleLocate}
                            toggleExpand={toggleExpand}
                            markAsRead={markAsRead}
                            deleteAlert={deleteAlert}
                            getAlertTypeStyles={getAlertTypeStyles}
                            getUrgencyTag={getUrgencyTag}
                            getSenderRoleStyle={getSenderRoleStyle}
                            getProvenanceLabel={getProvenanceLabel}
                            isSent={true}
                          />
                        ))}
                      </>
                    )
                  )}
                </div>

                {showInboxTotalFooter && !isAgentDedicatedListPage && (
                  <div className={alertsTotalFooterClass}>
                    Total d&apos;alertes reçues : {alerts.length}
                  </div>
                )}
                {showOutboxTotalFooter && (
                  <div className={alertsTotalFooterClass}>
                    Total d&apos;alertes envoyées : {sentAlertsData.length}
                  </div>
                )}
                </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modal détails alerte - compact, auto-marqué lu à l'ouverture */}
      <Dialog
        open={detailsOpen}
        onOpenChange={(open) => {
          setDetailsOpen(open);
          if (!open) setDetailsAlert(null);
        }}
      >
        <DialogContent className="w-[92vw] max-w-md p-0 gap-0 overflow-hidden rounded-2xl border-slate-200">
          {detailsAlert && (
            <>
              <div className="bg-gradient-to-r from-slate-800 to-slate-700 px-5 py-4 text-white">
                <DialogHeader className="space-y-1 text-left">
                  <DialogTitle className="text-lg font-semibold text-white">Détails de l&apos;alerte</DialogTitle>
                </DialogHeader>
                <div className="mt-2 flex items-center gap-2 flex-wrap">
                  <span className="font-semibold">
                    {(() => {
                      let title = detailsAlert.title || 'Alerte';
                      if (title === 'ALERTE FEUX_DE_BROUSSE' || title === 'Alerte feux_de_brousse') return 'Alerte Feux de Brousse';
                      if (title === 'ALERTE TRAFIC_BOIS' || title === 'Alerte trafic-bois' || title === 'Alerte trafic_bois') return 'Alerte Coupe de Bois';
                      if (title === 'ALERTE BRACONNAGE' || title === 'Alerte braconnage') return 'Alerte Braconnage';
                      if (title === 'Alerte autre') return 'Autre / Information';
                      return title;
                    })()}
                  </span>
                  {getUrgencyTag(detailsAlert.type, detailsAlert.nature, detailsAlert.isPending)}
                </div>
              </div>

              <div className="px-5 py-4 space-y-4 max-h-[70vh] overflow-y-auto no-scrollbar">
                <p className="text-sm text-gray-700 whitespace-pre-line leading-relaxed bg-slate-50 rounded-xl p-3 border border-slate-100">
                  {(() => {
                    const s = detailsAlert.sender;
                    if (s) {
                      const roleLower = (s.role || '').toLowerCase().replace(/[_\s-]+/g, '-');
                      const isAgent = roleLower === 'agent';
                      if (isAgent && s.roleMetier) {
                        return <strong className="text-blue-600">🏷️ {s.roleMetier}</strong>;
                      }
                    }
                    return detailsAlert.message;
                  })()}
                </p>

                {/* Affichage des médias dans la modale */}
                {((detailsAlert as any).imagePath || (detailsAlert as any).audioPath) && (
                  <div className="space-y-3">
                    {(detailsAlert as any).imagePath && (
                      <div className="rounded-xl border border-slate-100 bg-white p-3">
                        <p className="text-xs font-medium text-slate-500 uppercase tracking-wide mb-2 flex items-center gap-1.5"><Camera className="h-4 w-4 text-blue-500" /> Photo</p>
                        <img 
                          src={`/api/alerts/attachment/${(detailsAlert as any).imagePath}?token=${localStorage.getItem('token')}`} 
                          alt="Alerte média" 
                          className="w-full rounded-lg max-h-64 object-contain bg-slate-50" 
                        />
                      </div>
                    )}
                    {(detailsAlert as any).audioPath && (
                      <div className="rounded-xl border border-slate-100 bg-white p-3">
                        <p className="text-xs font-medium text-slate-500 uppercase tracking-wide mb-2 flex items-center gap-1.5"><Mic className="h-4 w-4 text-cyan-500" /> Audio</p>
                        <audio 
                          controls 
                          src={`/api/alerts/attachment/${(detailsAlert as any).audioPath}?token=${localStorage.getItem('token')}`} 
                          className="w-full h-10" 
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="rounded-xl border border-slate-100 bg-white p-3 space-y-2">
                  <div className="flex items-start gap-2 text-sm text-gray-700">
                    <User className="h-4 w-4 text-slate-500 mt-0.5 shrink-0" />
                    <div>
                      <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">Agent</p>
                      <p className="font-medium text-gray-900">
                        {detailsAlert.sender?.role === 'agent' && detailsAlert.sender?.grade
                          ? detailsAlert.sender.grade
                          : (detailsAlert.sender?.firstName ?? detailsAlert.sender?.username ?? 'Utilisateur')}
                        {detailsAlert.sender?.lastName ? ` ${detailsAlert.sender.lastName}` : ''}
                        <span className="text-gray-500 font-normal">
                          {' '}({detailsAlert.sender?.role === 'agent' && detailsAlert.sender?.roleMetier 
                            ? detailsAlert.sender.roleMetier 
                            : getProvenanceLabel(detailsAlert.sender?.role ?? 'unknown')})
                        </span>
                      </p>
                    </div>
                  </div>
                  {detailsAlert.sender?.phone ? (
                    <div className="flex items-start gap-2 text-sm">
                      <Phone className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                      <div>
                        <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">Téléphone</p>
                        <a
                          href={`tel:${String(detailsAlert.sender.phone).replace(/\s/g, '')}`}
                          className="font-medium text-emerald-700 hover:underline"
                        >
                          {detailsAlert.sender.phone}
                        </a>
                      </div>
                    </div>
                  ) : null}
                </div>

                <div className="rounded-xl border border-slate-100 bg-white p-3">
                  <div className="flex items-start gap-2 text-sm">
                    <MapPin className="h-4 w-4 text-red-500 mt-0.5 shrink-0" />
                    <div className="space-y-1.5 min-w-0">
                      <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">Lieux</p>
                      <p className="font-medium text-gray-900">{formatAlertLocation(detailsAlert)}</p>
                      {detailsAlert.arrondissement ? (
                        <p className="text-gray-600">
                          <span className="text-slate-500">Arrondissement :</span> {detailsAlert.arrondissement}
                        </p>
                      ) : null}
                      {detailsAlert.commune ? (
                        <p className="text-gray-600">
                          <span className="text-slate-500">Commune :</span> {detailsAlert.commune}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>

                {user?.role === 'admin' && (
                  <div className="flex justify-end pt-1 border-t border-slate-100">
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-red-600 border-red-200 hover:bg-red-50"
                      onClick={() => { deleteAlert(detailsAlert.id); setDetailsOpen(false); }}
                    >
                      <Trash2 className="h-4 w-4 mr-1.5" />
                      Supprimer
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal de localisation */}
      <Dialog open={locationModalOpen} onOpenChange={(v) => {
        setLocationModalOpen(v);
        if (!v) {
          setIframeMode('view');
          setOrigin(null);
        }
      }}>
        {/* sm: override width limits of dialog content, remove padding */}
        <DialogContent className="sm:max-w-[95vw] w-[95vw] h-[90vh] p-0">
          <div className="flex flex-col h-full w-full">
            <DialogHeader className="px-4 py-3 border-b shrink-0 flex items-center justify-between">
              <DialogTitle>{selectedAlertTitle || "Localisation de l'alerte"}</DialogTitle>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={startDirections}>
                  Itinéraire (Google)
                </Button>
              </div>
            </DialogHeader>
            {/* Info bar: coordinates and distance */}
            <div className="px-4 py-2 text-sm text-gray-700 border-b flex flex-wrap gap-4 items-center">
              {selectedLocation && (() => {
                const utm = latLonToUTM(selectedLocation.lat, selectedLocation.lon);
                return (
                  <>
                    <span><strong>Lat/Lon:</strong> {selectedLocation.lat.toFixed(6)}, {selectedLocation.lon.toFixed(6)}</span>
                    <span><strong>UTM:</strong> Zone {utm.zoneNumber}{utm.hemisphere} E {utm.easting} N {utm.northing}</span>
                    <span>
                      <strong>Distance:</strong> {originLoading ? '...' : distanceKm != null ? `${distanceKm.toFixed(2)} km` : '-'}
                    </span>
                  </>
                );
              })()}
            </div>
            <div className="relative flex-1 w-full h-full">
              {selectedLocation && (
                googleJsKey ? (
                  <div id="modal-google-map" className="absolute inset-0 w-full h-full" />
                ) : (
                  <iframe
                    key={`${iframeMode}-${origin?.lat ?? 'x'}`}
                    className="absolute inset-0 w-full h-full"
                    style={{ border: 0 }}
                    loading="lazy"
                    allowFullScreen
                    referrerPolicy="no-referrer-when-downgrade"
                    src={getGoogleEmbedSrc()}
                  />
                )
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal d'information en cas de doublon d'alerte */}
      <Dialog open={duplicateModalOpen} onOpenChange={setDuplicateModalOpen}>
        <DialogContent
          hideClose
          className="w-[92vw] max-w-md max-h-[88vh] flex flex-col p-0 overflow-hidden rounded-2xl border-0 shadow-2xl gap-0"
        >
          {/* En-tête stylisé */}
          <div className="shrink-0 bg-gradient-to-r from-amber-50 via-orange-50/70 to-amber-50 border-b border-amber-200/70 px-5 py-4 flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-600 border border-amber-200/80 shadow-xs">
              <Info className="h-5 w-5" strokeWidth={2.5} />
            </div>
            <div className="min-w-0 text-left">
              <DialogTitle className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
                Zone d'alerte déjà identifiée
              </DialogTitle>
              <p className="text-xs text-slate-600 mt-0.5 leading-snug">
                Une alerte similaire a déjà été enregistrée à proximité.
              </p>
            </div>
          </div>

          {/* Contenu compact & scrollable pour tous les écrans */}
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-2.5">
              {duplicateModalInfo?.nature ? (
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                    Nature
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-800 block mt-0.5 capitalize">
                    {(() => {
                      const n = String(duplicateModalInfo.nature || '').toLowerCase();
                      if (n === 'braconnage') return 'Braconnage';
                      if (n === 'trafic-bois' || n === 'trafic_bois') return 'Coupe de bois';
                      if (n === 'feux_de_brousse') return 'Feux de brousse';
                      if (n === 'defrichement') return 'Défrichement';
                      if (n === 'empietement') return 'Empiètement';
                      if (n === 'spotrep') return 'SPOTREP';
                      return 'Information';
                    })()}
                  </span>
                  {(() => {
                    const c = duplicateModalInfo?.createdAt ? new Date(duplicateModalInfo.createdAt) : null;
                    if (!c || isNaN(c.getTime())) return null;
                    const two = (n: number) => n.toString().padStart(2, '0');
                    const hhmm = `${two(c.getHours())}:${two(c.getMinutes())}`;
                    const ddmmyyyy = `${two(c.getDate())}/${two(c.getMonth() + 1)}/${c.getFullYear()}`;
                    return <span className="block text-[11px] text-slate-500 mt-0.5">{hhmm} · {ddmmyyyy}</span>;
                  })()}
                </div>
              ) : null}

              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                  Signataire
                </span>
                <div className="text-xs sm:text-sm font-semibold text-slate-800 mt-0.5">
                  {(() => {
                    if (duplicateModalInfo?.self) {
                      return <span>Par vous</span>;
                    }
                    const s = duplicateModalInfo?.sender || {} as any;
                    const first = (s.first_name || '').toString().trim();
                    const last = (s.last_name || '').toString().trim();
                    const username = (s.username || '').toString().trim();
                    const hasName = !!(first || last || username);
                    const displayName = hasName ? `${first} ${last}`.trim() || username || 'Agent' : 'Agent';
                    const sRole = (s.role || '').toString().toLowerCase().replace(/[_\s-]+/g, '-');
                    const isSect = sRole === 'sub-agent' || sRole.includes('agent-secteur') || sRole.includes('sector');
                    const org = isSect ? 'Secteur' : 'IREF';
                    const dep = (((s?.departement || duplicateModalInfo?.alertDepartement) || '') as string).toUpperCase().trim();
                    const region = (((s?.region || duplicateModalInfo?.alertRegion) || '') as string).toUpperCase().trim();
                    let loc = '';
                    if (isSect && (dep || region)) {
                      loc = dep && region ? `${dep} / ${region}` : (dep || region);
                    } else if (!isSect && region) {
                      loc = region;
                    }
                    return (
                      <span>
                        {displayName}
                        <span className="block text-[11px] font-normal text-slate-500 mt-0.5">
                          Agent/{org}{loc ? ` (${loc})` : ''}
                        </span>
                      </span>
                    );
                  })()}
                </div>
              </div>
            </div>

            {duplicateModalInfo?.lat != null && duplicateModalInfo?.lon != null && (
              <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5" />
                    Localisation (WGS84)
                  </span>
                  <span className="inline-flex items-center text-[11px] font-bold text-emerald-800 bg-white border border-emerald-200 rounded-full px-2.5 py-0.5">
                    Rayon : {duplicateModalInfo?.radiusMeters ?? 20} m
                  </span>
                </div>
                <p className="text-xs font-mono font-semibold text-slate-800">
                  {duplicateModalInfo.lat?.toFixed(4)}, {duplicateModalInfo.lon?.toFixed(4)}
                </p>
                <p className="text-xs text-slate-600 leading-snug">
                  {[
                    duplicateModalInfo.alertRegion,
                    duplicateModalInfo.alertDepartement,
                    duplicateModalInfo.alertArrondissement,
                    duplicateModalInfo.alertCommune
                  ].filter(Boolean).join(' · ') || 'Localité non spécifiée'}
                </p>
              </div>
            )}
          </div>

          {/* Pied de page fixe */}
          <div className="shrink-0 px-5 py-3.5 bg-slate-50 border-t border-slate-200/70 flex flex-col-reverse sm:flex-row gap-2.5">
            <Button
              type="button"
              onClick={() => setDuplicateModalOpen(false)}
              className="w-full sm:flex-1 rounded-xl bg-slate-900 px-4 py-2.5 text-sm text-white font-semibold hover:bg-slate-800 active:scale-95 transition-all"
            >
              Compris
            </Button>
            <Button
              type="button"
              onClick={handleForceSendAlert}
              className="w-full sm:flex-1 rounded-xl bg-red-600 px-4 py-2.5 text-sm text-white font-semibold hover:bg-red-700 active:scale-95 transition-all"
            >
              Signaler quand même
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* === Modal SPOTREP === */}
      <Dialog
        open={showSpotrepModal && !showSpotrepCamera}
        onOpenChange={(open) => {
          if (!open && !showSpotrepCamera) {
            cancelAudioRecording();
            setShowSpotrepModal(false);
          }
        }}
      >
        <DialogContent hideClose className="w-[92vw] max-w-md mx-auto rounded-2xl p-5 gap-0">
          <DialogHeader className="flex flex-row items-center gap-2 pb-3 border-b border-gray-100">
            <span className="flex-shrink-0 w-3 h-3 bg-cyan-500 rounded-full animate-pulse"></span>
            <DialogTitle className="text-lg font-bold text-gray-900">Nouveau Rapport SPOTREP</DialogTitle>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto pr-1 py-2 space-y-4 no-scrollbar">
            {location && (
              <div className="flex items-center justify-between p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                <div className="flex items-start gap-2">
                  <MapPin className="h-4 w-4 text-emerald-600 mt-0.5" />
                  <div className="flex flex-col">
                    <span className="text-xs text-emerald-800 font-bold">Position de l&apos;alerte</span>
                    <span className="text-xs text-emerald-600 font-medium">{location.latitude.toFixed(6)}, {location.longitude.toFixed(6)}</span>
                  </div>
                </div>
              </div>
            )}
            <div className="space-y-3 border-t border-gray-100 pt-3">
              <label className="block text-xs font-bold text-gray-700">Contenu du Rapport <span className="text-red-500">*</span></label>
              
              {/* Previews */}
              {(spotrepPhotoPreview || isRecording || spotrepAudioPreview || spotrepAudioError) && (
                <div className="flex flex-wrap gap-2">
                  {spotrepPhotoPreview && (
                    <div className="relative inline-block animate-in fade-in zoom-in duration-200">
                      <img src={spotrepPhotoPreview} alt="Preview" className="w-20 h-20 object-cover rounded-xl border border-gray-200 shadow-sm" />
                      <button type="button" onClick={clearSpotrepPhoto} className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1 shadow hover:bg-red-600 active:scale-95 transition-all"><X className="h-3.5 w-3.5" /></button>
                    </div>
                  )}
                  {isRecording && (
                    <div className="flex items-center justify-between gap-2 bg-red-50 border border-red-200 rounded-xl px-3 py-2 w-full">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-2.5 h-2.5 bg-red-600 rounded-full animate-ping shrink-0"></span>
                        <span className="text-xs font-bold text-red-700 whitespace-nowrap">
                          Enregistrement {formatDuration(recordingSeconds)}
                        </span>
                      </div>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={stopAudioRecording}
                        className="h-7 px-3 text-xs font-bold rounded-lg whitespace-nowrap shrink-0"
                      >
                        Arrêter
                      </Button>
                    </div>
                  )}
                  {spotrepAudioPreview && !isRecording && (
                    <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2 w-full animate-in fade-in zoom-in duration-200">
                      <audio src={spotrepAudioPreview} controls className="h-8 flex-1 min-w-0" />
                      <Button type="button" variant="ghost" size="icon" onClick={clearSpotrepAudio} className="h-8 w-8 text-red-500 hover:bg-red-50 rounded-lg shrink-0" title="Supprimer"><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  )}
                  {spotrepAudioError && !isRecording && !spotrepAudioPreview && (
                    <div className="w-full rounded-xl bg-amber-50 border border-amber-200 p-2.5 space-y-2 text-xs text-amber-900">
                      <p className="leading-snug">{spotrepAudioError}</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await requestMicrophonePermission(false);
                            if (ok) {
                              toast({
                                title: 'Microphone autorisé',
                                description: 'Vous pouvez maintenant enregistrer votre rapport vocal SPOTREP.',
                              });
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                        >
                          <Mic className="h-3.5 w-3.5 shrink-0" />
                          <span>Autoriser le micro</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => document.getElementById('spotrep-audio-file-input')?.click()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                        >
                          <Mic className="h-3.5 w-3.5 shrink-0" />
                          <span>Importer un audio</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Zone de saisie style WhatsApp avec icônes directes (Fichier, Caméra, Micro) */}
              <div className="relative border border-gray-300 rounded-2xl bg-white shadow-sm focus-within:border-emerald-500 focus-within:ring-1 focus-within:ring-emerald-500 transition-all overflow-hidden">
                <Textarea 
                  value={messageText} 
                  onChange={(e) => setMessageText(e.target.value)} 
                  placeholder="Saisissez votre rapport détaillé..." 
                  className="border-0 focus-visible:ring-0 resize-none rounded-t-2xl bg-transparent min-h-[100px] pb-2" 
                  rows={4} 
                />

                <input
                  id="spotrep-photo-file-input"
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) {
                      const compressed = await compressImageFileToWebp(f, {
                        maxDimension: 1280,
                        quality: 0.80,
                      });
                      setSpotrepPhoto(compressed);
                      setSpotrepPhotoPreview(URL.createObjectURL(compressed));
                    }
                  }}
                />

                <input
                  id="spotrep-audio-file-input"
                  type="file"
                  accept="audio/*"
                  capture="user"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) {
                      if (spotrepAudioPreview) URL.revokeObjectURL(spotrepAudioPreview);
                      setSpotrepAudio(f);
                      setSpotrepAudioPreview(URL.createObjectURL(f));
                      setSpotrepAudioError(null);
                    }
                  }}
                />

                {/* Barre d'outils média façon WhatsApp */}
                <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50/80 border-t border-slate-100">
                  {isRecording ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-red-600 select-none min-w-0 truncate">
                      <span className="h-2 w-2 rounded-full bg-red-600 animate-pulse shrink-0" />
                      <span>Audio en cours - {formatDuration(recordingSeconds)}</span>
                    </span>
                  ) : isRequestingMic ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 select-none">
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                      <span>Activation du micro...</span>
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-400 font-medium select-none truncate">
                      Texte, photo ou audio requis
                    </span>
                  )}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => document.getElementById('spotrep-photo-file-input')?.click()}
                      disabled={!!spotrepPhotoPreview || isRecording}
                      className="h-9 w-9 rounded-full bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 hover:text-emerald-700 flex items-center justify-center transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed shadow-xs shrink-0"
                      title="Importer une image"
                    >
                      <Paperclip className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowSpotrepCamera(true)}
                      disabled={!!spotrepPhotoPreview || isRecording}
                      className="h-9 w-9 rounded-full bg-white hover:bg-emerald-50 border border-slate-200 text-slate-600 hover:text-emerald-700 flex items-center justify-center transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed shadow-xs shrink-0"
                      title="Prendre une photo (caméra)"
                    >
                      <Camera className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => (isRecording ? stopAudioRecording() : void startAudioRecording())}
                      disabled={isRequestingMic || (!isRecording && !!spotrepAudioPreview)}
                      className={`h-9 w-9 rounded-full flex items-center justify-center transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed shadow-sm shrink-0 ${
                        isRecording
                          ? "bg-red-600 hover:bg-red-700 text-white ring-4 ring-red-200"
                          : "bg-emerald-600 hover:bg-emerald-700 text-white"
                      }`}
                      title={isRecording ? "Arrêter l'enregistrement vocal" : "Enregistrer un message vocal"}
                    >
                      {isRequestingMic ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : isRecording ? (
                        <Square className="h-3.5 w-3.5 fill-current" />
                      ) : (
                        <Mic className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="mt-5 pt-3 border-t border-gray-100 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                cancelAudioRecording();
                setShowSpotrepModal(false);
                setSelectedAlertType(null);
                clearSpotrepPhoto();
                clearSpotrepAudio();
                setMessageText('');
              }}
              className="px-4 py-2 border-gray-200 text-gray-600 hover:bg-slate-50 rounded-xl whitespace-nowrap shrink-0"
            >
              Annuler
            </Button>
            {(() => {
              const hasSpotrepContent = Boolean(messageText.trim() || spotrepPhoto || spotrepAudio);
              const isSpotrepDisabled = isSendingAlert || isRecording || !hasSpotrepContent;
              return (
                <Button
                  type="button"
                  onClick={() => {
                    if (!hasSpotrepContent) return;
                    handleSendAlert();
                  }}
                  disabled={isSpotrepDisabled}
                  className={`px-5 py-2 rounded-xl font-bold flex items-center gap-1.5 transition-all ${
                    isSpotrepDisabled
                      ? "bg-slate-300 text-slate-500 cursor-not-allowed hover:bg-slate-300"
                      : "bg-cyan-600 hover:bg-cyan-700 text-white"
                  }`}
                >
                  {isSendingAlert ? (<><svg className="animate-spin h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg> Envoi...</>) : 'Envoyer le SPOTREP'}
                </Button>
              );
            })()}
          </div>
        </DialogContent>
      </Dialog>

      <CameraCaptureModal
        open={showSpotrepCamera}
        onClose={() => setShowSpotrepCamera(false)}
        onCapture={(capturedFile) => {
          setSpotrepPhoto(capturedFile);
          setSpotrepPhotoPreview(URL.createObjectURL(capturedFile));
        }}
      />
    </div>
  );
}
export default AlertsPage;
