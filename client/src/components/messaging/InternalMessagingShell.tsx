import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import HunterGroupsWhatsAppChat, { type HunterGroupSummary } from "@/components/messaging/HunterGroupsWhatsAppChat";
import InternalMessageComposer, {
  type InternalMessageComposerRegionOption,
  type InternalMessageComposerSubmitPayload,
  type InternalMessageComposerTarget,
} from "@/components/messaging/InternalMessageComposer";
import InternalMessageList from "@/components/messaging/InternalMessageList";
import { useAuth } from "@/contexts/AuthContext";
import { useNavMenuPolicy } from "@/hooks/useNavMenuPolicy";
import type { InternalMessageRecord } from "@/hooks/useInternalMessaging";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import { useToast } from "@/hooks/use-toast";
import { useQuery } from "@tanstack/react-query";
import { Inbox, Loader2, Lock, Mail, PenSquare, Phone, Search, Send, Users, X } from "lucide-react";
import { useState } from "react";

function isPhoneSearchQuery(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^[\s+\-.()\/\u00a0\u202f]*\d[\d\s+\-.()\/\u00a0\u202f]{5,}$/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

interface InternalMessagingShellProps {
  title?: string;
  activeTab: "reçus" | "envoyés";
  onTabChange: (tab: "reçus" | "envoyés") => void;
  query: string;
  onQueryChange: (value: string) => void;
  inbox: InternalMessageRecord[];
  filteredInbox: InternalMessageRecord[];
  sent: InternalMessageRecord[];
  filteredSent: InternalMessageRecord[];
  loadingInbox?: boolean;
  loadingSent?: boolean;
  sending?: boolean;
  inboxOnly?: boolean;
  onRefreshInbox?: () => void;
  onRefreshSent?: () => void;
  onDelete?: (message: InternalMessageRecord) => Promise<void> | void;
  onStaleMessage?: (message: InternalMessageRecord) => void;
  onReply?: (payload: {
    recipientIdentifier: string;
    content: string;
    attachment?: File | null;
    original: InternalMessageRecord;
  }) => Promise<void> | void;
  onSubmitCompose?: (
    payload: InternalMessageComposerSubmitPayload
  ) => Promise<boolean> | boolean;
  regionTargets?: InternalMessageComposerTarget[];
  allowIndividual?: boolean;
  allowGroup?: boolean;
  regionOptions?: InternalMessageComposerRegionOption[];
  defaultRegionValue?: string;
  adminRecipients?: Array<{ value: string; label: string }>;
  showAdminQuickPick?: boolean;
}

export default function InternalMessagingShell({
  title = "Messagerie interne",
  activeTab,
  onTabChange,
  query,
  onQueryChange,
  inbox,
  filteredInbox,
  sent,
  filteredSent,
  loadingInbox,
  loadingSent,
  sending,
  inboxOnly = false,
  onRefreshInbox,
  onRefreshSent,
  onDelete,
  onStaleMessage,
  onReply,
  onSubmitCompose,
  regionTargets = [],
  allowIndividual = true,
  allowGroup = true,
  regionOptions = [],
  defaultRegionValue,
  adminRecipients = [],
  showAdminQuickPick = false,
}: InternalMessagingShellProps) {
  const [composeOpen, setComposeOpen] = useState(false);
  const [hunterGroupsOpen, setHunterGroupsOpen] = useState(false);
  const [composeInitialRecipient, setComposeInitialRecipient] = useState<string>("");
  const [composeInitialLabel, setComposeInitialLabel] = useState<string>("");
  const [resolvingPhone, setResolvingPhone] = useState(false);
  const { user } = useAuth();
  const { toast } = useToast();
  const { isFeatureVisible, isFeatureLocked, isFeatureAllowed } = useNavMenuPolicy();

  const smsSendVisible = isFeatureVisible("func-sms-send");
  const smsSendLocked = isFeatureLocked("func-sms-send");
  const smsSendAllowed = isFeatureAllowed("func-sms-send");
  const hunterGroupsVisible = isFeatureVisible("func-hunter-groups");
  const hunterGroupsLocked = isFeatureLocked("func-hunter-groups");

  const { data: hunterGroupsMeta } = useQuery<{ canCreate: boolean; groups: HunterGroupSummary[] }>({
    queryKey: ["/api/hunter-groups", user?.id],
    queryFn: async () => {
      const res = await authenticatedFetch("/api/hunter-groups");
      if (!res.ok) return { canCreate: false, groups: [] };
      return res.json();
    },
    enabled: Boolean(user?.id) && hunterGroupsVisible,
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  const canUseHunterGroups =
    hunterGroupsVisible &&
    (Boolean(hunterGroupsMeta?.canCreate) || (hunterGroupsMeta?.groups?.length ?? 0) > 0);
  const hunterGroupsUnread = (hunterGroupsMeta?.groups || []).reduce(
    (sum, g) => sum + (g.unreadCount || 0),
    0
  );

  const safeInbox = Array.isArray(inbox) ? inbox : [];
  const safeSent = Array.isArray(sent) ? sent : [];
  const unreadCount = safeInbox.filter((m: any) => m?.isRead === false).length;
  const canCompose = !inboxOnly && typeof onSubmitCompose === "function" && smsSendVisible;
  const showDirectPhoneLookup = canCompose && smsSendAllowed && isPhoneSearchQuery(query);

  const handleDirectPhoneLookup = async () => {
    const raw = query.trim();
    if (!raw || resolvingPhone) return;
    setResolvingPhone(true);
    try {
      const res = await authenticatedFetch(`/api/users/resolve-identifier?ident=${encodeURIComponent(raw)}`);
      if (!res.ok) {
        toast({
          title: "Destinataire introuvable",
          description: `Aucun utilisateur trouvé pour le numéro « ${raw} ».`,
          variant: "destructive",
        });
        return;
      }
      const userObj = await res.json();
      const displayName =
        [userObj.grade, userObj.firstName, userObj.lastName].filter(Boolean).join(" ").trim() ||
        userObj.roleMetierLabel ||
        userObj.roleMetier ||
        userObj.username ||
        raw;
      setComposeInitialRecipient(raw);
      setComposeInitialLabel(displayName);
      setComposeOpen(true);
    } catch {
      toast({
        title: "Erreur de recherche",
        description: "Impossible de vérifier ce numéro pour le moment.",
        variant: "destructive",
      });
    } finally {
      setResolvingPhone(false);
    }
  };

  const handleComposeSubmit = async (
    payload: InternalMessageComposerSubmitPayload
  ): Promise<boolean> => {
    if (!onSubmitCompose) return false;
    const ok = await onSubmitCompose(payload);
    if (ok) {
      setComposeOpen(false);
      setComposeInitialRecipient("");
      setComposeInitialLabel("");
    }
    return ok;
  };

  return (
    <div className="mx-auto w-full max-w-6xl">
      <section className="flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm min-h-[70vh] lg:h-[calc(100vh-8.5rem)]">
        {/* Niveau 1 : En-tête principal + bouton Nouveau message */}
        <div className="shrink-0 border-b border-gray-100 bg-white px-4 py-3.5 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-green-50 text-green-700 border border-green-100">
                <Mail className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h1 className="text-base sm:text-lg font-semibold text-gray-900 truncate">
                  {title}
                </h1>
                <p className="text-xs text-gray-500">
                  {activeTab === "reçus"
                    ? `${safeInbox.length} message${safeInbox.length > 1 ? "s" : ""} reçu${safeInbox.length > 1 ? "s" : ""}${unreadCount > 0 ? ` • ${unreadCount} non lu${unreadCount > 1 ? "s" : ""}` : ""}`
                    : `${safeSent.length} message${safeSent.length > 1 ? "s" : ""} envoyé${safeSent.length > 1 ? "s" : ""}`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {canUseHunterGroups && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (hunterGroupsLocked) {
                      toast({
                        title: "Fonction verrouillée",
                        description: "L'accès aux Groupes Chasseurs est verrouillé par l'administrateur.",
                        variant: "destructive",
                      });
                      return;
                    }
                    setHunterGroupsOpen(true);
                  }}
                  className={`rounded-lg gap-2 px-3.5 h-9 sm:h-10 text-xs sm:text-sm font-medium shrink-0 whitespace-nowrap ${
                    hunterGroupsLocked
                      ? "border-amber-300 bg-amber-50/70 text-amber-900 opacity-80"
                      : "border-emerald-300 bg-emerald-50/70 hover:bg-emerald-100 text-emerald-900"
                  }`}
                >
                  {hunterGroupsLocked ? (
                    <Lock className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                  ) : (
                    <Users className="h-4 w-4 text-emerald-700 shrink-0" />
                  )}
                  <span>Groupes Chasseurs</span>
                  {!hunterGroupsLocked && hunterGroupsUnread > 0 && (
                    <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-emerald-700 text-white text-[11px] font-bold">
                      {hunterGroupsUnread > 99 ? "99+" : hunterGroupsUnread}
                    </span>
                  )}
                </Button>
              )}
              {canCompose && (
                <Button
                  type="button"
                  onClick={() => {
                    if (smsSendLocked) {
                      toast({
                        title: "Fonction verrouillée",
                        description: "L'envoi de messages est verrouillé par l'administrateur.",
                        variant: "destructive",
                      });
                      return;
                    }
                    setComposeInitialRecipient("");
                    setComposeInitialLabel("");
                    setComposeOpen(true);
                  }}
                  className={`rounded-lg shadow-sm gap-2 px-4 h-9 sm:h-10 text-xs sm:text-sm font-medium shrink-0 whitespace-nowrap ${
                    smsSendLocked
                      ? "bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300"
                      : "bg-neutral-900 hover:bg-neutral-800 text-white"
                  }`}
                >
                  {smsSendLocked ? <Lock className="h-4 w-4" /> : <PenSquare className="h-4 w-4" />}
                  <span>Nouveau message</span>
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Niveau 2 : Onglets Reçus / Envoyés + Barre de recherche */}
        <div className="shrink-0 border-b border-gray-200 bg-gray-50/70 px-4 py-2.5 sm:px-6">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="inline-flex items-center gap-1.5 rounded-lg bg-gray-100/90 p-1 self-start">
              <button
                type="button"
                onClick={() => onTabChange("reçus")}
                className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs sm:text-sm font-medium transition-all ${
                  activeTab === "reçus"
                    ? "bg-white text-green-800 shadow-sm ring-1 ring-gray-200/80"
                    : "text-gray-600 hover:text-gray-900"
                }`}
              >
                <Inbox className="h-3.5 w-3.5" />
                <span>Reçus</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none ${
                    unreadCount > 0
                      ? "bg-green-700 text-white"
                      : activeTab === "reçus"
                        ? "bg-green-50 text-green-700"
                        : "bg-gray-200/80 text-gray-600"
                  }`}
                >
                  {safeInbox.length}
                </span>
              </button>

              {!inboxOnly && (
                <button
                  type="button"
                  onClick={() => onTabChange("envoyés")}
                  className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs sm:text-sm font-medium transition-all ${
                    activeTab === "envoyés"
                      ? "bg-white text-green-800 shadow-sm ring-1 ring-gray-200/80"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Envoyés</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none ${
                      activeTab === "envoyés"
                        ? "bg-green-50 text-green-700"
                        : "bg-gray-200/80 text-gray-600"
                    }`}
                  >
                    {safeSent.length}
                  </span>
                </button>
              )}
            </div>

            <div className="relative flex items-center w-full sm:w-72 md:w-80">
              <Search className="pointer-events-none absolute left-3 h-4 w-4 text-gray-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && showDirectPhoneLookup) {
                    e.preventDefault();
                    void handleDirectPhoneLookup();
                  }
                }}
                placeholder="Rechercher un message ou un n° de tél..."
                className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-8 text-sm text-gray-800 placeholder:text-gray-400 shadow-xs outline-none transition-colors focus:border-green-600 focus:ring-2 focus:ring-green-600/15"
              />
              {query.trim().length > 0 && (
                <button
                  type="button"
                  onClick={() => onQueryChange("")}
                  className="absolute right-2.5 rounded-full p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                  aria-label="Effacer la recherche"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
          {showDirectPhoneLookup && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2">
              <div className="flex items-center gap-2 min-w-0 text-xs text-emerald-950">
                <Phone className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                <span className="truncate">
                  Écrire au numéro <strong>{query.trim()}</strong>
                </span>
              </div>
              <Button
                type="button"
                size="sm"
                disabled={resolvingPhone}
                onClick={() => void handleDirectPhoneLookup()}
                className="h-7 px-3 bg-emerald-700 hover:bg-emerald-800 text-white text-xs whitespace-nowrap shrink-0"
              >
                {resolvingPhone ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Contacter"}
              </Button>
            </div>
          )}
        </div>

        {/* Liste des messages (100 % largeur, ultra aérée) */}
        <div className="flex-1 min-h-0 flex flex-col p-3 sm:p-5 bg-white">
          {activeTab === "reçus" && (
            <InternalMessageList
              messages={filteredInbox}
              loading={loadingInbox}
              emptyLabel="Aucun message reçu pour le moment."
              onDelete={onDelete}
              onRefresh={onRefreshInbox}
              onStaleMessage={onStaleMessage}
              onReply={onReply}
            />
          )}

          {!inboxOnly && activeTab === "envoyés" && (
            <InternalMessageList
              messages={filteredSent}
              loading={loadingSent}
              emptyLabel="Aucun message envoyé pour le moment."
              context="sent"
              onDelete={onDelete}
              onRefresh={onRefreshSent}
              onStaleMessage={onStaleMessage}
            />
          )}
        </div>
      </section>

      {/* Tiroir latéral (PC/tablette) / Panneau plein écran (mobile) pour composer */}
      {canCompose && (
        <Sheet open={composeOpen} onOpenChange={setComposeOpen}>
          <SheetContent
            side="right"
            className="w-full sm:max-w-lg p-0 flex flex-col bg-white"
          >
            <SheetHeader className="shrink-0 border-b border-gray-200 px-5 py-4 text-left bg-gray-50/70">
              <div className="flex items-center gap-3 pr-6">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-green-700 text-white">
                  <PenSquare className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <SheetTitle className="text-base font-semibold text-gray-900">
                    Nouveau message
                  </SheetTitle>
                  <SheetDescription className="text-xs text-gray-500">
                    Envoi individuel ou groupé avec pièce jointe
                  </SheetDescription>
                </div>
              </div>
            </SheetHeader>

            <div className="flex-1 overflow-y-auto px-5 py-5">
              <InternalMessageComposer
                loading={sending}
                onSubmit={handleComposeSubmit}
                regionTargets={regionTargets}
                allowIndividual={allowIndividual}
                allowGroup={allowGroup}
                regionOptions={regionOptions}
                defaultRegionValue={defaultRegionValue}
                adminRecipients={adminRecipients}
                showAdminQuickPick={showAdminQuickPick}
                initialRecipient={composeInitialRecipient}
                initialRecipientLabel={composeInitialLabel}
                onCancel={() => {
                  setComposeOpen(false);
                  setComposeInitialRecipient("");
                  setComposeInitialLabel("");
                }}
              />
            </div>
          </SheetContent>
        </Sheet>
      )}
      {/* Modale Groupes de discussion Chasseurs (Agents et Chasseurs membres) */}
      {canUseHunterGroups && (
        <Dialog open={hunterGroupsOpen} onOpenChange={setHunterGroupsOpen}>
          <DialogContent className="w-[calc(100vw-1.5rem)] max-w-5xl h-[86dvh] p-0 overflow-hidden rounded-2xl [&>button]:hidden">
            <HunterGroupsWhatsAppChat onClose={() => setHunterGroupsOpen(false)} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
