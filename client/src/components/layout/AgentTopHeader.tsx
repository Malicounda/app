import { useAuth } from "@/contexts/AuthContext";
import { useUnreadNotificationsCount } from "@/lib/hooks/useUnreadNotifications";
import { SLOW_POLLING_FALLBACK_MS, useSocketConnected } from "@/hooks/use-notifications";
import { useQuery } from "@tanstack/react-query";
import AlerteDomainActionCard from "@/components/alerte/AlerteDomainActionCard";
import { Bell, ChevronDown, Info, LogOut, MessageSquare, User as UserIcon } from "lucide-react";
import { useLocation } from "wouter";
import { useState, useEffect } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import LicenseDialog from "@/components/layout/LicenseDialog";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import { apiRequestBlob } from "@/lib/api";
import {
  blobToDataUrl,
  readOfflineSnapshot,
  writeOfflineSnapshot,
} from "@/lib/offlineSnapshotCache";
import { isNetworkLikelyOffline } from "@/lib/pwaUtils";
import { getMessagingDomaineQueryParam } from "@/utils/messagingDomain";

// Cache mémoire persistant entre navigations : affichage instantané (0 ms) sans cercle blanc
const avatarMemoryCache = new Map<string, string>();

export default function AgentTopHeader() {
  const { user, logout } = useAuth();
  const [location, setLocation] = useLocation();
  const [profileEditMode, setProfileEditMode] = useState(false);
  const avatarCacheKey = user
    ? `${user.role}:${user.id}:${user.hunterId ?? ""}:${user.guideId ?? ""}`
    : "";
  const avatarSnapshotKey =
    user?.role === "hunting-guide" ? "guide_avatar" : "hunter_avatar";
  const [avatarUrl, setAvatarUrl] = useState<string | null>(() => {
    if (!avatarCacheKey) return null;
    const mem = avatarMemoryCache.get(avatarCacheKey);
    if (mem) return mem;
    if (user?.role === "hunter" || user?.role === "hunting-guide") {
      return readOfflineSnapshot<string>(user?.id, avatarSnapshotKey)?.data || null;
    }
    return null;
  });
  const [avatarError, setAvatarError] = useState(false);
  const [photoRefreshTick, setPhotoRefreshTick] = useState(0);
  const [licenseOpen, setLicenseOpen] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine
  );

  useEffect(() => {
    const syncOnline = () => setIsOnline(navigator.onLine);
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    return () => {
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
    };
  }, []);

  // Rafraîchir immédiatement la photo quand une photo est mise à jour
  useEffect(() => {
    const onPhotoUpdated = () => {
      if (avatarCacheKey) avatarMemoryCache.delete(avatarCacheKey);
      setPhotoRefreshTick((t) => t + 1);
    };
    window.addEventListener("hunter:photo-updated", onPhotoUpdated);
    window.addEventListener("guide:photo-updated", onPhotoUpdated);
    return () => {
      window.removeEventListener("hunter:photo-updated", onPhotoUpdated);
      window.removeEventListener("guide:photo-updated", onPhotoUpdated);
    };
  }, [avatarCacheKey]);

  // Charger la photo de profil (cache mémoire + snapshot hors-ligne + revalidation serveur)
  useEffect(() => {
    let active = true;
    setAvatarError(false);

    if (!user || !avatarCacheKey) {
      setAvatarUrl(null);
      return;
    }

    const cached = avatarMemoryCache.get(avatarCacheKey);
    if (cached && photoRefreshTick === 0) {
      setAvatarUrl(cached);
      return;
    }

    if (user.role === "hunter" || user.role === "hunting-guide") {
      const persisted = readOfflineSnapshot<string>(user.id, avatarSnapshotKey)?.data;
      if (persisted) {
        setAvatarUrl(persisted);
        if (isNetworkLikelyOffline()) return;
      }
    }

    if (isNetworkLikelyOffline()) return;

    const saveAndSet = (url: string, blob?: Blob) => {
      avatarMemoryCache.set(avatarCacheKey, url);
      if (active) {
        setAvatarError(false);
        setAvatarUrl(url);
      }
      if (blob && blob.size <= 160_000 && (user.role === "hunter" || user.role === "hunting-guide")) {
        blobToDataUrl(blob)
          .then((dataUrl) => {
            if (dataUrl) writeOfflineSnapshot(user.id, avatarSnapshotKey, dataUrl);
          })
          .catch(() => {});
      }
    };

    const loadAvatar = async () => {
      const rawPhoto = (user as any)?.photo;
      if (typeof rawPhoto === "string" && (rawPhoto.startsWith("data:") || rawPhoto.startsWith("http"))) {
        saveAndSet(rawPhoto);
        return;
      }

      // Pour les guides, privilégier l'ID réel dans hunting_guides si guideId absent
      if (user.role === "hunting-guide") {
        let realGuideId: string | number | undefined = user.guideId;
        if (!realGuideId && user.id) {
          try {
            const infoRes = await authenticatedFetch(`/api/guides/${user.id}?includePhoto=false`);
            if (infoRes.ok) {
              const gd = await infoRes.json();
              realGuideId = gd?.id ?? gd?.guideId ?? user.id;
            }
          } catch {
            realGuideId = user.id;
          }
        }
        const guideEndpoints = realGuideId
          ? [`/api/guides/${realGuideId}/photo`, `/api/guides/photo/${realGuideId}`]
          : [];
        for (const ep of guideEndpoints) {
          try {
            const res = await apiRequestBlob(ep, "GET");
            if (res.ok && res.blob && res.blob.size > 0) {
              saveAndSet(URL.createObjectURL(res.blob), res.blob);
              return;
            }
          } catch {
            // Essayer le suivant
          }
        }
        return;
      }

      if (user.role === "hunter") {
        let ownerId: string | number | undefined = user.hunterId;
        if (!ownerId && user.id) {
          try {
            const meRes = await authenticatedFetch("/api/hunters/me");
            if (meRes.ok) {
              const hd = await meRes.json();
              ownerId = hd?.id ?? user.id;
            }
          } catch {
            ownerId = user.id;
          }
        }
        if (ownerId) {
          const hunterEndpoints = [
            `/attachments/${ownerId}/hunterPhoto?inline=1`,
            `/api/hunters/${ownerId}/photo`,
          ];
          for (const ep of hunterEndpoints) {
            try {
              const res = await apiRequestBlob(ep, "GET");
              if (res.ok && res.blob && res.blob.size > 0) {
                saveAndSet(URL.createObjectURL(res.blob), res.blob);
                return;
              }
            } catch {
              // Essayer le suivant
            }
          }
        }
      }
    };

    loadAvatar();
    return () => {
      active = false;
    };
  }, [avatarCacheKey, avatarSnapshotKey, user, photoRefreshTick]);

  useEffect(() => {
    const handleEditState = (e: Event) => {
      const customEvent = e as CustomEvent;
      setProfileEditMode(customEvent.detail ?? false);
    };
    window.addEventListener('profile:edit-state', handleEditState);
    return () => window.removeEventListener('profile:edit-state', handleEditState);
  }, []);
  const { data: unreadData } = useUnreadNotificationsCount();
  const unread = unreadData?.count ?? 0;
  const socketConnected = useSocketConnected();

  const { data: unreadMsgCount } = useQuery({
    queryKey: ["messages-unread-count-alerte"],
    queryFn: async () => {
      try {
        const res = await authenticatedFetch(`/api/messages/unread-count?${getMessagingDomaineQueryParam()}`);
        if (!res.ok) return { total: 0 };
        return await res.json();
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  return { total: 0  }; }
    },
    enabled: !!user,
    refetchInterval: !!user && !socketConnected ? SLOW_POLLING_FALLBACK_MS : false,
    refetchIntervalInBackground: false,
    staleTime: 60_000,
  });
  const unreadMsg = unreadMsgCount?.total ?? 0;

  const localisation = [(user as any)?.region, (user as any)?.departement].filter(Boolean).join(" - ") || null;
  const roleUpper = (s?: string | null) => (s || "").toUpperCase();

  const _domain = (typeof window !== 'undefined' ? localStorage.getItem('domain') || '' : '').toUpperCase();
  const isAlerteDomain = _domain === 'ALERTE';
  const isSupervisorRole = !!(user as any)?.isSupervisorRole;

  const isChromelessHome =
    location === "/supervisor" || location === "/default-home" || location === "/profile" || location.startsWith("/hunter") || location.startsWith("/guide") || location.includes("/hunting-declarations") || location.includes("/permit-request") || location.includes("/alerts") || location.includes("/sms");

  /** Accueil plein écran (fixed) : décalage sous barre République. Profil : le parent MainLayout compense déjà - pas de double marge. */
  const headerPaddingTop = isChromelessHome
    ? "calc(4rem + env(safe-area-inset-top, 24px))"
    : "1.25rem";

  const { data: profileCompletion } = useQuery({
    queryKey: ['/api/hunters/me/completion-status'],
    queryFn: async () => {
      try {
        const res = await authenticatedFetch('/api/hunters/me/completion-status');
        if (!res.ok) return { isComplete: false };
        return await res.json();
      } catch (e) {
        return { isComplete: false };
      }
    },
    enabled: user?.role === 'hunter',
  });
  const isProfileComplete = profileCompletion?.isComplete ?? true;

  return (
    <div className="shrink-0 flex flex-col">
      {/* En-tête vert foncé style dashboard */}
      <div
        className="bg-gradient-to-br from-green-800 to-emerald-900 px-5 pb-1 md:pb-4 text-white"
        style={{ paddingTop: headerPaddingTop }}
      >
        {/* Ligne du haut : avatar + nom (menu compte mobile pour Chasseur / Guide) + (desktop: onglets inline) */}
        <div className="flex items-center justify-between gap-3">
          {user?.role === 'hunter' || user?.role === 'hunting-guide' ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Ouvrir le menu du compte"
                  className="flex items-center gap-3 min-w-0 text-left rounded-xl pr-2 py-0.5 -ml-0.5 hover:bg-white/10 active:bg-white/15 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                >
                  <div className="relative shrink-0">
                    <div className="w-12 h-12 rounded-full bg-white/25 backdrop-blur flex items-center justify-center border-2 border-white/40 overflow-hidden">
                      {avatarUrl && !avatarError ? (
                        <img
                          src={avatarUrl}
                          alt={`${user?.firstName || ""} ${user?.lastName || ""}`.trim() || "Profil"}
                          className="w-full h-full object-cover"
                          onError={() => setAvatarError(true)}
                        />
                      ) : (
                        <UserIcon className="w-6 h-6 text-white" strokeWidth={1.5} />
                      )}
                    </div>
                    <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-emerald-950 border border-white/70 flex items-center justify-center shadow-sm">
                      <ChevronDown className="w-2.5 h-2.5 text-white" strokeWidth={2.75} />
                    </span>
                  </div>
                  <div className="min-w-0">
                    <h1 className="text-lg font-bold truncate">
                      {user?.firstName || ""} {user?.lastName || ""}
                    </h1>
                    {!(user?.role === 'hunter' && !isProfileComplete) && (
                      <p className="text-xs text-emerald-200 break-words mt-1 font-semibold">
                        {user?.role === 'hunter' ? 'CHASSEUR' : 'GUIDE DE CHASSE'}
                      </p>
                    )}
                    {localisation && (
                      <p className="text-[10px] text-emerald-300 mt-1 truncate">{localisation}</p>
                    )}
                  </div>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                sideOffset={8}
                className="z-[250] w-60 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white p-1.5 text-slate-800 shadow-xl"
              >
                <div className="px-3 py-2 flex items-center gap-2 text-xs font-medium">
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      isOnline ? 'bg-emerald-500' : 'bg-red-500'
                    }`}
                  />
                  <span className={isOnline ? 'text-emerald-700' : 'text-red-600'}>
                    {isOnline ? 'En ligne' : 'Hors ligne'}
                  </span>
                </div>
                <DropdownMenuSeparator className="my-1 bg-slate-100" />
                {location !== '/profile' && (user?.role === 'hunting-guide' || isProfileComplete) && (
                  <DropdownMenuItem
                    onSelect={() => setLocation('/profile')}
                    className="cursor-pointer rounded-xl px-3 py-2.5 text-sm font-medium text-slate-700 focus:bg-slate-100 focus:text-slate-900"
                  >
                    <UserIcon className="mr-2.5 h-4 w-4 text-emerald-700 shrink-0" />
                    <span className="whitespace-nowrap">Mon profil</span>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onSelect={() => setLicenseOpen(true)}
                  className="cursor-pointer rounded-xl px-3 py-2.5 text-sm font-medium text-slate-700 focus:bg-slate-100 focus:text-slate-900"
                >
                  <Info className="mr-2.5 h-4 w-4 text-blue-600 shrink-0" />
                  <span className="whitespace-nowrap">À propos et licence</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator className="my-1 bg-slate-100" />
                <DropdownMenuItem
                  onSelect={() => logout()}
                  className="cursor-pointer rounded-xl px-3 py-2.5 text-sm font-semibold text-red-600 focus:bg-red-50 focus:text-red-700"
                >
                  <LogOut className="mr-2.5 h-4 w-4 shrink-0" />
                  <span className="whitespace-nowrap">Déconnexion</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <div className="flex items-center gap-3 min-w-0">
              {/* Avatar style contact téléphone avec photo de profil si disponible */}
              <div className="w-12 h-12 rounded-full bg-white/25 backdrop-blur flex items-center justify-center shrink-0 border-2 border-white/40 overflow-hidden">
                {avatarUrl && !avatarError ? (
                  <img
                    src={avatarUrl}
                    alt={`${user?.firstName || ""} ${user?.lastName || ""}`.trim() || "Profil"}
                    className="w-full h-full object-cover"
                    onError={() => setAvatarError(true)}
                  />
                ) : (
                  <UserIcon className="w-6 h-6 text-white" strokeWidth={1.5} />
                )}
              </div>
              <div className="min-w-0">
                <h1 className="text-lg font-bold truncate">
                  {user?.firstName || ""} {user?.lastName || ""}
                </h1>
                <p className="text-xs text-emerald-200 break-words mt-1 font-semibold">
                  {user?.role === 'amodiataire'
                    ? 'AMODIATAIRE'
                    : (roleUpper((user as any)?.roleMetierLabel) || "AGENT")
                  }
                </p>
                {localisation && (
                  <p className="text-[10px] text-emerald-300 mt-1">{localisation}</p>
                )}
              </div>
            </div>
          )}

          {isAlerteDomain && (
            <>
              {/* Desktop : onglets inline dans le header - Masqué sur la page profil */}
              {location !== '/profile' && !isChromelessHome && (
                <div className="hidden md:flex items-center gap-3 mr-4">
                  <button
                    onClick={() => setLocation("/alerts")}
                    className={`flex items-center gap-2 px-5 py-2.5 rounded-xl transition-all ${location === '/alerts' ? 'bg-white text-red-600 shadow-lg' : 'bg-white/15 text-white hover:bg-white/25'}`}
                  >
                    <div className="relative">
                      <Bell className="h-5 w-5" />
                      {unread > 0 && (
                        <span className="absolute -top-1.5 -right-2 bg-red-100/80 text-red-700 border border-red-200/50 text-[9px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center shadow-sm">{unread}</span>
                      )}
                    </div>
                    <span className="text-sm font-bold uppercase tracking-wide">Alertes</span>
                  </button>

                  <button
                    onClick={() => setLocation("/sms")}
                    className={`flex items-center gap-2 px-5 py-2.5 rounded-xl transition-all ${location === '/sms' ? 'bg-white text-emerald-600 shadow-lg' : 'bg-white/15 text-white hover:bg-white/25'}`}
                  >
                    <div className="relative">
                      <MessageSquare className="h-5 w-5" />
                      {unreadMsg > 0 && (
                        <span className="absolute -top-1.5 -right-2 bg-blue-100/80 text-blue-700 border border-blue-200/50 text-[9px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center shadow-sm animate-pulse">{unreadMsg}</span>
                      )}
                    </div>
                    <span className="text-sm font-bold uppercase tracking-wide">Messages</span>
                  </button>
                </div>
              )}

              {/* Bouton Modifier pour le profil OU Fil d'Ariane pour les autres sous-pages */}
              {location === '/profile' ? (
                !profileEditMode && (
                  <button
                    onClick={() => window.dispatchEvent(new Event('profile:edit'))}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 border border-white/20 shadow-sm backdrop-blur text-xs text-white hover:bg-white/20 font-bold transition-all active:scale-95 shrink-0"
                  >
                    <span className="uppercase tracking-wider">Modifier</span>
                  </button>
                )
              ) : (
                !isChromelessHome && (
                  <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/10 border border-white/20 shadow-sm backdrop-blur shrink-0">
                    <button
                      onClick={() => {
                        if (user?.role === 'hunter') setLocation('/hunter');
                        else if (user?.role === 'hunting-guide') setLocation('/guide');
                        else setLocation((user as any)?.isSupervisorRole ? "/supervisor" : "/default-home");
                      }}
                      className="flex items-center gap-1.5 text-xs text-emerald-100 hover:text-white font-medium transition-colors"
                    >
                      <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                      </svg>
                      <span className="uppercase tracking-wider font-bold hidden sm:block">Accueil</span>
                    </button>
                    {!isChromelessHome && (
                      <>
                        <span className="text-emerald-500 opacity-60">/</span>
                        <span className="text-xs text-white font-bold uppercase tracking-wider hidden sm:block">
                          {location === '/alerts' ? 'Alertes' :
                            location === '/sms' ? 'Messagerie' :
                              location.replace('/', '')}
                        </span>
                      </>
                    )}
                  </div>
                )
              )}
            </>
          )}
        </div>
      </div>

      {/* Cartes statistiques - Mobile uniquement - Masqué sur la page profil et sur default-home */}
      {isAlerteDomain && location !== '/profile' && !isChromelessHome && (
        <div className="mx-auto w-full max-w-md px-4 md:hidden">
          <div className="relative z-10 grid grid-cols-2 gap-3 pb-1 pt-3">
            <AlerteDomainActionCard
              variant="alerts"
              size="compact"
              onClick={() => setLocation("/alerts")}
              badge={unread}
              subtitle={
                isSupervisorRole
                  ? "Consulter les alertes et notifications"
                  : undefined
              }
            />
            <AlerteDomainActionCard
              variant="messages"
              size="compact"
              onClick={() => setLocation("/sms")}
              badge={unreadMsg}
              subtitle={
                isSupervisorRole
                  ? "Consulter vos messages et discussions"
                  : undefined
              }
            />
          </div>
        </div>
      )}

      <LicenseDialog isOpen={licenseOpen} onClose={() => setLicenseOpen(false)} />
    </div>
  );
}
