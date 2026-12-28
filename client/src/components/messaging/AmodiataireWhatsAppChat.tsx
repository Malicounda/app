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
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import {
  buildLongPressProps,
  clearLongPressTimer,
  consumeLongPressClick,
  createLongPressState,
} from "@/lib/longPress";
import { getApiBaseUrl } from "@/utils/environment";
import { compressImageFileToWebp, isImageUploadFile, resolveImageMime } from "@/lib/imageCompression";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCheck,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Headphones,
  ImageOff,
  Info,
  Loader2,
  MapPin,
  MessageSquare,
  Paperclip,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from "lucide-react";
import React, { useEffect, useMemo, useRef, useState } from "react";

const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024; // 3 Mo
const FILE_INPUT_ACCEPT =
  "image/jpeg,image/png,image/webp,image/gif,application/pdf,.jpg,.jpeg,.png,.webp,.gif,.pdf";
const ALLOWED_ATTACHMENT_EXT_RE = /\.(jpe?g|png|webp|gif|pdf)$/i;
const ALLOWED_ATTACHMENT_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
]);

function resolveMediaUrl(rawUrl?: string | null): string {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  let normalized = s;
  if (normalized.startsWith("/uploads/amodiataires/")) {
    const file = normalized.slice("/uploads/amodiataires/".length);
    normalized = `/api/amodiataires/files/${encodeURIComponent(file)}`;
  } else if (normalized.startsWith("amodiataires/")) {
    const file = normalized.slice("amodiataires/".length);
    normalized = `/api/amodiataires/files/${encodeURIComponent(file)}`;
  }

  let fullUrl = normalized;
  if (!/^https?:\/\//i.test(fullUrl) && fullUrl.startsWith("/api/")) {
    const apiBase = getApiBaseUrl();
    const stripped = fullUrl.startsWith("/api/v1/") ? fullUrl.slice(7) : fullUrl.slice(4);
    fullUrl = `${apiBase}${stripped}`;
  }

  if (typeof window !== "undefined" && (normalized.startsWith("/api/") || fullUrl.includes("/api/"))) {
    const token = localStorage.getItem("token");
    if (token && !fullUrl.includes("token=")) {
      const sep = fullUrl.includes("?") ? "&" : "?";
      fullUrl = `${fullUrl}${sep}token=${encodeURIComponent(token)}`;
    }
  }
  return fullUrl;
}

function isAutoAttachmentCaption(content: string, attachments: ChatAttachment[]): boolean {
  const trimmed = String(content || "").trim();
  if (!trimmed || attachments.length === 0) return false;
  if (trimmed === "Pièce jointe") return true;
  const firstName = cleanName(attachments[0]?.name);
  return trimmed === `📎 ${firstName}` || trimmed === `📎 ${attachments[0]?.name || ""}`;
}

interface ChatAttachment {
  name: string;
  url: string;
  mime?: string;
  size?: number;
}

interface ChatMember {
  id: number;
  name: string;
  role: string;
  roleLabel: string;
  photo?: string | null;
}

interface ChatRoom {
  roomKey: string;
  roomType: "zone" | "region";
  title: string;
  subtitle: string;
  memberIds: number[];
  members: ChatMember[];
  unreadCount: number;
  lastMessage: string | null;
  lastSenderName: string | null;
  lastMessageAt: string | null;
}

interface OfficialContact {
  id: number;
  name: string;
  username: string;
  role: string;
  roleLabel: string;
  category: "support" | "regional" | "departement";
  region?: string | null;
  departement?: string | null;
  phone?: string | null;
  photo?: string | null;
}

interface DirectConversation {
  peerId: number;
  name: string;
  username: string;
  role: string;
  roleLabel: string;
  region?: string | null;
  departement?: string | null;
  phone?: string | null;
  photo?: string | null;
  lastMessage: string;
  lastMessageAt: string;
  unreadCount: number;
}

interface SearchContact {
  id: number;
  name: string;
  username: string;
  role: string;
  roleLabel: string;
  region?: string | null;
  departement?: string | null;
  phone?: string | null;
  photo?: string | null;
}

interface BootstrapPayload {
  rooms: ChatRoom[];
  officialContacts: OfficialContact[];
  directConversations: DirectConversation[];
  me: {
    id: number;
    name: string;
    role: string;
    region?: string | null;
    departement?: string | null;
  };
}

interface ThreadMessage {
  id: number;
  senderId: number;
  senderName?: string;
  senderRole?: string;
  senderRoleLabel?: string;
  content: string;
  attachments: ChatAttachment[];
  isRead?: boolean;
  createdAt: string;
}

type ActiveThread =
  | { kind: "room"; roomKey: string }
  | {
      kind: "direct";
      peerId: number;
      name: string;
      roleLabel: string;
      region?: string | null;
      departement?: string | null;
      photo?: string | null;
    };

function cleanName(raw?: string | null): string {
  const s = String(raw || "").trim() || "Pièce jointe";
  if (/Ã.|â€™|â€œ|â€|ï¿½/.test(s)) {
    try {
      const bytes = new Uint8Array(Array.from(s, (ch) => ch.charCodeAt(0) & 0xff));
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (decoded) return decoded.normalize("NFC");
    } catch {}
  }
  return s.normalize("NFC");
}

function isImageAttachment(att: ChatAttachment): boolean {
  const m = String(att.mime || "").toLowerCase();
  const u = String(att.url || "").toLowerCase().split("?")[0];
  const n = String(att.name || "").toLowerCase();
  return (
    m.startsWith("image/") ||
    /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/.test(u) ||
    /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/.test(n)
  );
}

function isPdfAttachment(att: ChatAttachment): boolean {
  const m = String(att.mime || "").toLowerCase();
  const u = String(att.url || "").toLowerCase().split("?")[0];
  const n = String(att.name || "").toLowerCase();
  return m === "application/pdf" || u.endsWith(".pdf") || n.endsWith(".pdf");
}

function formatShortTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  ) {
    return "Hier";
  }
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
}

function formatDayDivider(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return "Aujourd'hui";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  ) {
    return "Hier";
  }
  return d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}

function getInitials(name?: string | null): string {
  return (
    String(name || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || "")
      .join("") || "SC"
  );
}

const SENDER_COLORS = [
  "text-emerald-700",
  "text-sky-700",
  "text-amber-700",
  "text-purple-700",
  "text-rose-700",
  "text-teal-700",
];

function senderColorClass(senderId: number): string {
  return SENDER_COLORS[Math.abs(senderId) % SENDER_COLORS.length];
}

interface AmodiataireWhatsAppChatProps {
  /** Si true (mode guide de chasse), n'affiche que les groupes de zones amodiées */
  groupsOnly?: boolean;
  initialRoomKey?: string | null;
}

export default function AmodiataireWhatsAppChat({
  groupsOnly = false,
  initialRoomKey = null,
}: AmodiataireWhatsAppChatProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [filterTab, setFilterTab] = useState<"all" | "groups" | "officials" | "direct">("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [activeThread, setActiveThread] = useState<ActiveThread | null>(
    initialRoomKey ? { kind: "room", roomKey: initialRoomKey } : null
  );
  const [draft, setDraft] = useState("");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [deletingMessageId, setDeletingMessageId] = useState<number | null>(null);
  const [longPressDeleteMsgId, setLongPressDeleteMsgId] = useState<number | null>(null);
  const [failedImageUrls, setFailedImageUrls] = useState<Record<string, boolean>>({});
  const [showMembersDialog, setShowMembersDialog] = useState(false);
  const [previewAttachment, setPreviewAttachment] = useState<ChatAttachment | null>(null);
  const msgLpRef = useRef(createLongPressState());
  useEffect(() => () => clearLongPressTimer(msgLpRef.current), []);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm.trim()), 250);
    return () => clearTimeout(t);
  }, [searchTerm]);

  // Signaler l'état d'ouverture de conversation sur mobile pour masquer la barre inférieure
  useEffect(() => {
    const isMobile = typeof window !== "undefined" && window.innerWidth < 768;
    window.dispatchEvent(
      new CustomEvent("sms:chat-state", { detail: Boolean(activeThread) && isMobile })
    );
    return () => {
      window.dispatchEvent(new CustomEvent("sms:chat-state", { detail: false }));
    };
  }, [activeThread]);

  // Charger groupes, contacts officiels et discussions récentes (cache fluide sans rechargement entre onglets)
  const { data: bootstrap, isLoading: loadingBootstrap } = useQuery<BootstrapPayload>({
    queryKey: ["/api/amodiataires/chat/bootstrap", user?.id],
    queryFn: async () => {
      const res = await authenticatedFetch("/api/amodiataires/chat/bootstrap");
      if (!res.ok) throw new Error("Impossible de charger la messagerie");
      return res.json();
    },
    staleTime: 20_000,
    gcTime: 15 * 60_000,
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    enabled: Boolean(user?.id),
  });

  // Sélection automatique du premier groupe sur desktop si aucune conversation sélectionnée
  useEffect(() => {
    if (activeThread || !bootstrap) return;
    if (typeof window !== "undefined" && window.innerWidth < 768) return;
    if (bootstrap.rooms.length > 0) {
      setActiveThread({ kind: "room", roomKey: bootstrap.rooms[0].roomKey });
    } else if (!groupsOnly && bootstrap.directConversations.length > 0) {
      const c = bootstrap.directConversations[0];
      setActiveThread({
        kind: "direct",
        peerId: c.peerId,
        name: c.name,
        roleLabel: c.roleLabel,
        region: c.region,
        departement: c.departement,
        photo: c.photo,
      });
    } else if (!groupsOnly && bootstrap.officialContacts.length > 0) {
      const o = bootstrap.officialContacts[0];
      setActiveThread({
        kind: "direct",
        peerId: o.id,
        name: o.name,
        roleLabel: o.roleLabel,
        region: o.region,
        departement: o.departement,
        photo: o.photo,
      });
    }
  }, [activeThread, bootstrap, groupsOnly]);

  // Recherche globale d'utilisateurs
  const { data: searchResults = [], isFetching: searchingContacts } = useQuery<SearchContact[]>({
    queryKey: ["/api/amodiataires/chat/contacts/search", debouncedSearch],
    queryFn: async () => {
      const res = await authenticatedFetch(
        `/api/amodiataires/chat/contacts/search?q=${encodeURIComponent(debouncedSearch)}`
      );
      if (!res.ok) return [];
      return res.json();
    },
    enabled: !groupsOnly && debouncedSearch.length >= 2,
  });

  // Charger les messages du fil actif (groupe ou direct)
  const activeQueryKey = activeThread
    ? activeThread.kind === "room"
      ? ["/api/amodiataires/chat/room-messages", user?.id, activeThread.roomKey]
      : ["/api/amodiataires/chat/direct-messages", user?.id, activeThread.peerId]
    : ["amodiataire-chat-idle"];

  const activeThreadHasUnread = useMemo(() => {
    if (!activeThread || !bootstrap) return false;
    if (activeThread.kind === "room") {
      return Boolean(bootstrap.rooms.find((r) => r.roomKey === activeThread.roomKey)?.unreadCount);
    }
    return Boolean(bootstrap.directConversations.find((c) => c.peerId === activeThread.peerId)?.unreadCount);
  }, [activeThread, bootstrap]);

  const { data: threadData, isLoading: loadingMessages } = useQuery<{
    messages: ThreadMessage[];
    room?: ChatRoom;
    peer?: any;
  }>({
    queryKey: activeQueryKey,
    queryFn: async () => {
      if (!activeThread) return { messages: [] };
      const url =
        activeThread.kind === "room"
          ? `/api/amodiataires/chat/rooms/${encodeURIComponent(activeThread.roomKey)}/messages`
          : `/api/amodiataires/chat/direct/${activeThread.peerId}/messages`;
      const res = await authenticatedFetch(url);
      if (!res.ok) throw new Error("Impossible de charger les messages");
      const json = await res.json();
      // Ne rafraîchir les compteurs de non-lus que si des messages non lus venaient d'être ouverts
      if (activeThreadHasUnread) {
        queryClient.invalidateQueries({ queryKey: ["/api/amodiataires/chat/bootstrap", user?.id] });
        queryClient.invalidateQueries({ queryKey: ["/api/messages/unread-count"] });
      }
      return json;
    },
    enabled: Boolean(activeThread),
    staleTime: 10_000,
    gcTime: 15 * 60_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  const messages = threadData?.messages || [];

  // Auto-scroll vers le bas à chaque nouveau message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, activeThread]);

  const activeRoomMeta = useMemo(() => {
    if (!activeThread || activeThread.kind !== "room") return null;
    return bootstrap?.rooms.find((r) => r.roomKey === activeThread.roomKey) || threadData?.room || null;
  }, [activeThread, bootstrap?.rooms, threadData?.room]);

  const directByPeerId = useMemo(() => {
    const map = new Map<number, DirectConversation>();
    for (const c of bootstrap?.directConversations || []) {
      map.set(c.peerId, c);
    }
    return map;
  }, [bootstrap?.directConversations]);

  const officialIds = useMemo(
    () => new Set((bootstrap?.officialContacts || []).map((o) => o.id)),
    [bootstrap?.officialContacts]
  );

  const qLower = searchTerm.trim().toLowerCase();

  const filteredRooms = useMemo(() => {
    const list = bootstrap?.rooms || [];
    if (!qLower) return list;
    return list.filter(
      (r) =>
        r.title.toLowerCase().includes(qLower) ||
        r.subtitle.toLowerCase().includes(qLower) ||
        (r.lastMessage || "").toLowerCase().includes(qLower)
    );
  }, [bootstrap?.rooms, qLower]);

  const filteredOfficials = useMemo(() => {
    if (groupsOnly) return [];
    const list = bootstrap?.officialContacts || [];
    if (!qLower) return list;
    return list.filter(
      (o) =>
        o.name.toLowerCase().includes(qLower) ||
        o.roleLabel.toLowerCase().includes(qLower) ||
        (o.region || "").toLowerCase().includes(qLower) ||
        (o.departement || "").toLowerCase().includes(qLower)
    );
  }, [bootstrap?.officialContacts, qLower, groupsOnly]);

  const filteredDirects = useMemo(() => {
    if (groupsOnly) return [];
    const list = (bootstrap?.directConversations || []).filter((c) => !officialIds.has(c.peerId));
    if (!qLower) return list;
    return list.filter(
      (c) =>
        c.name.toLowerCase().includes(qLower) ||
        c.roleLabel.toLowerCase().includes(qLower) ||
        (c.lastMessage || "").toLowerCase().includes(qLower)
    );
  }, [bootstrap?.directConversations, officialIds, qLower, groupsOnly]);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeThread || sending) return;
    const text = draft.trim();
    if (!text && selectedFiles.length === 0) return;

    setSending(true);
    try {
      let res: Response;
      if (activeThread.kind === "room") {
        const fd = new FormData();
        fd.append("content", text);
        selectedFiles.forEach((f) => fd.append("files", f));
        res = await authenticatedFetch(
          `/api/amodiataires/chat/rooms/${encodeURIComponent(activeThread.roomKey)}/messages`,
          { method: "POST", body: fd }
        );
      } else {
        const fd = new FormData();
        fd.append("content", text);
        if (selectedFiles[0]) {
          fd.append("file", selectedFiles[0]);
        }
        res = await authenticatedFetch(
          `/api/amodiataires/chat/direct/${activeThread.peerId}/messages`,
          { method: "POST", body: fd }
        );
      }

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.message || "Impossible d'envoyer le message");
      }

      setDraft("");
      setSelectedFiles([]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: activeQueryKey }),
        queryClient.invalidateQueries({ queryKey: ["/api/amodiataires/chat/bootstrap"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/messages/unread-count"] }),
      ]);
    } catch (err: any) {
      toast({
        title: "Échec d'envoi",
        description: err?.message || "Une erreur est survenue lors de l'envoi.",
        variant: "destructive",
      });
    } finally {
      setSending(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;

    const validFiles: File[] = [];
    const errors: string[] = [];

    for (const rawFile of files) {
      const extOk = ALLOWED_ATTACHMENT_EXT_RE.test(rawFile.name || "");
      const mimeLower = resolveImageMime(rawFile);
      const mimeOk = !mimeLower || ALLOWED_ATTACHMENT_MIMES.has(mimeLower);
      if (!extOk || !mimeOk) {
        errors.push(
          `« ${rawFile.name} » refusé : seules les photos (JPG, PNG, WEBP, GIF) et les fichiers PDF sont acceptés.`
        );
        continue;
      }
      const file = isImageUploadFile(rawFile)
        ? await compressImageFileToWebp(rawFile, { maxDimension: 1400, quality: 0.82 })
        : rawFile;
      if (file.size > MAX_ATTACHMENT_BYTES) {
        errors.push(`« ${file.name} » dépasse la taille maximale autorisée (3 Mo).`);
        continue;
      }
      validFiles.push(file);
    }

    if (errors.length > 0) {
      toast({
        title: "Fichier non accepté",
        description: errors[0],
        variant: "destructive",
      });
    }

    if (validFiles.length > 0) {
      if (activeThread?.kind === "direct") {
        setSelectedFiles([validFiles[0]]);
      } else {
        setSelectedFiles((prev) => [...prev, ...validFiles].slice(0, 5));
      }
    }
  };

  const handleDeleteMessage = async (messageId: number) => {
    if (!activeThread || deletingMessageId !== null) return;
    setDeletingMessageId(messageId);
    try {
      const url =
        activeThread.kind === "room"
          ? `/api/amodiataires/chat/rooms/${encodeURIComponent(activeThread.roomKey)}/messages/${messageId}`
          : `/api/amodiataires/chat/direct/${activeThread.peerId}/messages/${messageId}`;
      const res = await authenticatedFetch(url, { method: "DELETE" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.message || "Impossible de supprimer ce message.");
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: activeQueryKey }),
        queryClient.invalidateQueries({ queryKey: ["/api/amodiataires/chat/bootstrap"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/messages/unread-count"] }),
      ]);
      toast({
        title: "Message supprimé",
        description: "Le message a été retiré de la conversation.",
      });
    } catch (err: any) {
      toast({
        title: "Suppression impossible",
        description: err?.message || "Une erreur est survenue.",
        variant: "destructive",
      });
    } finally {
      setDeletingMessageId(null);
    }
  };

  const openDirect = (contact: {
    id: number;
    name: string;
    roleLabel: string;
    region?: string | null;
    departement?: string | null;
    photo?: string | null;
  }) => {
    setActiveThread({
      kind: "direct",
      peerId: contact.id,
      name: contact.name,
      roleLabel: contact.roleLabel,
      region: contact.region,
      departement: contact.departement,
      photo: contact.photo,
    });
  };

  const showGroupsSection = filterTab === "all" || filterTab === "groups";
  const showOfficialsSection = !groupsOnly && (filterTab === "all" || filterTab === "officials");
  const showDirectSection = !groupsOnly && (filterTab === "all" || filterTab === "direct");

  const previewKind = previewAttachment
    ? isImageAttachment(previewAttachment)
      ? "image"
      : isPdfAttachment(previewAttachment)
        ? "pdf"
        : "other"
    : null;
  const previewTitle = previewAttachment ? cleanName(previewAttachment.name) : "";

  return (
    <div className="w-full h-full flex overflow-hidden bg-white">
      {/* ==================== COLONNE GAUCHE (LISTE WHATSAPP WEB) ==================== */}
      <aside
        className={`${
          activeThread ? "hidden md:flex" : "flex"
        } w-full md:w-[340px] lg:w-[385px] shrink-0 flex-col border-r border-slate-200 bg-white h-full min-h-0`}
      >
        {/* Entête colonne gauche + recherche */}
        <div className="shrink-0 p-3 space-y-2.5 border-b border-slate-200/80 bg-[#f8fafc]">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900 tracking-tight">
              {groupsOnly ? "Groupes Zone Amodiée" : "Messagerie"}
            </h2>
            {bootstrap?.me?.region && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200/80 truncate max-w-[160px]">
                {bootstrap.me.region}
              </span>
            )}
          </div>

          {/* Barre de recherche universelle */}
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={
                groupsOnly
                  ? "Filtrer les groupes..."
                  : "Rechercher par nom, téléphone, zone..."
              }
              className="w-full h-9 pl-9 pr-8 rounded-xl bg-white border border-slate-200 text-xs sm:text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 transition-all"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                aria-label="Effacer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Filtres rapides */}
          {!groupsOnly && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {[
                { key: "all", label: "Tout" },
                { key: "groups", label: "Groupes" },
                { key: "officials", label: "Officiels" },
                { key: "direct", label: "Discussions" },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilterTab(tab.key as any)}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap ${
                    filterTab === tab.key
                      ? "bg-emerald-700 text-white shadow-2xs"
                      : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Liste scrollable des groupes, contacts officiels et discussions */}
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
          {loadingBootstrap && !bootstrap && (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-emerald-700" />
            </div>
          )}

          {/* 1. GROUPES WHATSAPP (Ma Zone & Guides + Amodiataires de la Région) */}
          {showGroupsSection && filteredRooms.length > 0 && (
            <div>
              <div className="px-3.5 py-1.5 bg-slate-50/90 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Groupes de discussion
              </div>
              {filteredRooms.map((room) => {
                const isSelected = activeThread?.kind === "room" && activeThread.roomKey === room.roomKey;
                return (
                  <button
                    key={room.roomKey}
                    type="button"
                    onClick={() => setActiveThread({ kind: "room", roomKey: room.roomKey })}
                    className={`w-full flex items-center gap-3 px-3.5 py-3 text-left transition-colors ${
                      isSelected ? "bg-emerald-50/90" : "hover:bg-slate-50"
                    }`}
                  >
                    <div
                      className={`h-11 w-11 rounded-full flex items-center justify-center shrink-0 shadow-2xs ${
                        room.roomType === "zone"
                          ? "bg-emerald-700 text-white"
                          : "bg-teal-600 text-white"
                      }`}
                    >
                      {room.roomType === "zone" ? (
                        <Users className="h-5 w-5" />
                      ) : (
                        <Globe className="h-5 w-5" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {room.title}
                        </span>
                        {room.lastMessageAt && (
                          <span className="text-[11px] text-slate-400 shrink-0">
                            {formatShortTime(room.lastMessageAt)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <span className="text-xs text-slate-500 truncate">
                          {room.lastMessage
                            ? `${room.lastSenderName ? `${room.lastSenderName}: ` : ""}${room.lastMessage}`
                            : room.subtitle}
                        </span>
                        {room.unreadCount > 0 && (
                          <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold shrink-0">
                            {room.unreadCount > 99 ? "99+" : room.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* 2. CONTACTS OFFICIELS (Support, Chef Division Faune / Région, Département) */}
          {showOfficialsSection && filteredOfficials.length > 0 && (
            <div>
              <div className="px-3.5 py-1.5 bg-slate-50/90 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Support et Autorités territoriales
              </div>
              {filteredOfficials.map((contact) => {
                const conv = directByPeerId.get(contact.id);
                const isSelected = activeThread?.kind === "direct" && activeThread.peerId === contact.id;
                const badgeBg =
                  contact.category === "support"
                    ? "bg-indigo-600 text-white"
                    : contact.category === "regional"
                      ? "bg-emerald-800 text-white"
                      : "bg-amber-600 text-white";
                return (
                  <button
                    key={contact.id}
                    type="button"
                    onClick={() => openDirect(contact)}
                    className={`w-full flex items-center gap-3 px-3.5 py-3 text-left transition-colors ${
                      isSelected ? "bg-emerald-50/90" : "hover:bg-slate-50"
                    }`}
                  >
                    <div className={`h-11 w-11 rounded-full flex items-center justify-center shrink-0 shadow-2xs ${badgeBg}`}>
                      {contact.category === "support" ? (
                        <Headphones className="h-5 w-5" />
                      ) : contact.category === "regional" ? (
                        <ShieldCheck className="h-5 w-5" />
                      ) : (
                        <MapPin className="h-5 w-5" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {contact.name}
                        </span>
                        {conv?.lastMessageAt && (
                          <span className="text-[11px] text-slate-400 shrink-0">
                            {formatShortTime(conv.lastMessageAt)}
                          </span>
                        )}
                      </div>
                      {(conv?.lastMessage || contact.roleLabel || (conv && conv.unreadCount > 0)) && (
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span className="text-xs text-slate-500 truncate">
                            {conv?.lastMessage || contact.roleLabel}
                          </span>
                          {conv && conv.unreadCount > 0 && (
                            <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold shrink-0">
                              {conv.unreadCount}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* 3. AUTRES DISCUSSIONS DIRECTES */}
          {showDirectSection && filteredDirects.length > 0 && (
            <div>
              <div className="px-3.5 py-1.5 bg-slate-50/90 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Discussions récentes
              </div>
              {filteredDirects.map((conv) => {
                const isSelected = activeThread?.kind === "direct" && activeThread.peerId === conv.peerId;
                return (
                  <button
                    key={conv.peerId}
                    type="button"
                    onClick={() =>
                      openDirect({
                        id: conv.peerId,
                        name: conv.name,
                        roleLabel: conv.roleLabel,
                        region: conv.region,
                        departement: conv.departement,
                        photo: conv.photo,
                      })
                    }
                    className={`w-full flex items-center gap-3 px-3.5 py-3 text-left transition-colors ${
                      isSelected ? "bg-emerald-50/90" : "hover:bg-slate-50"
                    }`}
                  >
                    <Avatar className="h-11 w-11 border border-slate-200 shrink-0">
                      <AvatarImage
                        src={resolveMediaUrl(conv.photo) || undefined}
                        alt={conv.name}
                        className="object-cover"
                      />
                      <AvatarFallback className="bg-slate-100 text-slate-700 font-semibold text-xs">
                        {getInitials(conv.name)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {conv.name}
                        </span>
                        <span className="text-[11px] text-slate-400 shrink-0">
                          {formatShortTime(conv.lastMessageAt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <span className="text-xs text-slate-500 truncate">
                          {conv.lastMessage}
                        </span>
                        {conv.unreadCount > 0 && (
                          <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold shrink-0">
                            {conv.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* 4. RÉSULTATS DE RECHERCHE ANNUAIRE (Guides, Chasseurs, Amodiataires, Agents...) */}
          {!groupsOnly && debouncedSearch.length >= 2 && (
            <div>
              <div className="px-3.5 py-1.5 bg-emerald-50/80 text-[10px] font-bold uppercase tracking-wider text-emerald-800 flex items-center justify-between">
                <span>Annuaire - Envoyer un message</span>
                {searchingContacts && <Loader2 className="h-3 w-3 animate-spin" />}
              </div>
              {searchResults.length === 0 && !searchingContacts ? (
                <div className="px-4 py-4 text-xs text-slate-400 text-center">
                  Aucun utilisateur trouvé pour « {debouncedSearch} ».
                </div>
              ) : (
                searchResults.map((contact) => {
                  const isSelected = activeThread?.kind === "direct" && activeThread.peerId === contact.id;
                  return (
                    <button
                      key={`search-${contact.id}`}
                      type="button"
                      onClick={() => openDirect(contact)}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-left transition-colors ${
                        isSelected ? "bg-emerald-50" : "hover:bg-slate-50"
                      }`}
                    >
                      <Avatar className="h-10 w-10 border border-emerald-200 shrink-0">
                        <AvatarImage
                          src={resolveMediaUrl(contact.photo) || undefined}
                          alt={contact.name}
                          className="object-cover"
                        />
                        <AvatarFallback className="bg-emerald-100 text-emerald-800 font-semibold text-xs">
                          {getInitials(contact.name)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold text-slate-900 truncate">
                          {contact.name}
                        </div>
                        {(contact.roleLabel || contact.region || contact.departement) && (
                          <div className="text-[11px] text-slate-500 truncate">
                            {[
                              contact.roleLabel,
                              contact.region
                                ? `${contact.region}${contact.departement ? ` (${contact.departement})` : ""}`
                                : contact.departement,
                            ]
                              .filter(Boolean)
                              .join(" • ")}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>
      </aside>

      {/* ==================== COLONNE DROITE (CONVERSATION WHATSAPP WEB) ==================== */}
      <section
        className={`${
          activeThread ? "flex" : "hidden md:flex"
        } flex-1 flex-col min-w-0 h-full bg-[#efeae2] relative`}
        style={{
          backgroundImage:
            "radial-gradient(rgba(15, 23, 42, 0.045) 1px, transparent 1px)",
          backgroundSize: "18px 18px",
        }}
      >
        {!activeThread ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6 bg-[#f8fafc]">
            <div className="h-16 w-16 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 mb-4 shadow-xs">
              <MessageSquare className="h-8 w-8" />
            </div>
            <h3 className="text-lg font-bold text-slate-800">
              Messagerie Espace Amodiataire
            </h3>
            <p className="text-sm text-slate-500 max-w-md mt-1.5 leading-relaxed">
              Sélectionnez votre groupe de zone (avec vos guides), le groupe des amodiataires de votre région,
              un contact officiel (Support, Division Faune, Secteur) ou recherchez un correspondant à gauche.
            </p>
          </div>
        ) : (
          <>
            {/* Entête de la discussion active */}
            <div className="shrink-0 h-14 px-3 sm:px-4 bg-[#f0f2f5] border-b border-slate-200/90 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveThread(null)}
                  className="md:hidden inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-slate-200/70 text-slate-700 shrink-0"
                  aria-label="Retour à la liste"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>

                {activeThread.kind === "room" ? (
                  <div
                    className={`h-10 w-10 rounded-full flex items-center justify-center shrink-0 text-white shadow-2xs ${
                      activeRoomMeta?.roomType === "region" ? "bg-teal-600" : "bg-emerald-700"
                    }`}
                  >
                    {activeRoomMeta?.roomType === "region" ? (
                      <Globe className="h-5 w-5" />
                    ) : (
                      <Users className="h-5 w-5" />
                    )}
                  </div>
                ) : (
                  <Avatar className="h-10 w-10 border border-slate-200 shrink-0">
                    <AvatarImage
                      src={resolveMediaUrl(activeThread.photo) || undefined}
                      alt={activeThread.name}
                      className="object-cover"
                    />
                    <AvatarFallback className="bg-emerald-700 text-white font-semibold text-xs">
                      {getInitials(activeThread.name)}
                    </AvatarFallback>
                  </Avatar>
                )}

                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 truncate">
                    {activeThread.kind === "room"
                      ? activeRoomMeta?.title || "Groupe de discussion"
                      : activeThread.name}
                  </div>
                  {(() => {
                    const headerSub =
                      activeThread.kind === "room"
                        ? activeRoomMeta?.subtitle || "Discussion de groupe"
                        : [
                            activeThread.roleLabel,
                            activeThread.region,
                            activeThread.departement,
                          ]
                            .filter(Boolean)
                            .join(" • ");
                    return headerSub ? (
                      <div className="text-xs text-slate-500 truncate">{headerSub}</div>
                    ) : null;
                  })()}
                </div>
              </div>

              {activeThread.kind === "room" && activeRoomMeta && (
                <button
                  type="button"
                  onClick={() => setShowMembersDialog(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 shrink-0 shadow-2xs transition-colors"
                >
                  <Info className="h-3.5 w-3.5 text-emerald-700" />
                  <span className="hidden sm:inline">Membres</span>
                  <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                    {activeRoomMeta.members.length}
                  </span>
                </button>
              )}
            </div>

            {/* Flux de messages */}
            <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 lg:px-10 py-4 space-y-2">
              {loadingMessages && messages.length === 0 ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="h-6 w-6 animate-spin text-emerald-700" />
                </div>
              ) : messages.length === 0 ? (
                <div className="flex justify-center py-10">
                  <div className="rounded-xl bg-white/90 border border-slate-200/80 px-4 py-3 text-xs text-slate-600 shadow-2xs max-w-md text-center">
                    {activeThread.kind === "room"
                      ? "Aucun message dans ce groupe pour le moment. Envoyez le premier message - tous les membres (et vos guides) pourront y répondre."
                      : "Démarrez la conversation en envoyant votre premier message ci-dessous."}
                  </div>
                </div>
              ) : (
                messages.map((msg, idx) => {
                  const isMine = Number(msg.senderId) === Number(user?.id);
                  const prev = idx > 0 ? messages[idx - 1] : null;
                  const curDay = formatDayDivider(msg.createdAt);
                  const prevDay = prev ? formatDayDivider(prev.createdAt) : "";
                  const showDay = curDay && curDay !== prevDay;
                  const timeStr = new Date(msg.createdAt).toLocaleTimeString("fr-FR", {
                    hour: "2-digit",
                    minute: "2-digit",
                  });

                  return (
                    <React.Fragment key={msg.id}>
                      {showDay && (
                        <div className="flex justify-center my-2">
                          <span className="rounded-lg bg-white/90 border border-slate-200/70 px-3 py-1 text-[11px] font-medium text-slate-600 shadow-2xs">
                            {curDay}
                          </span>
                        </div>
                      )}
                      <div className={`flex ${isMine ? "justify-end" : "justify-start"}`}>
                        <div
                          {...buildLongPressProps(
                            msgLpRef.current,
                            isMine ? () => setLongPressDeleteMsgId(msg.id) : undefined
                          )}
                          className={`max-w-[85%] sm:max-w-[70%] lg:max-w-[60%] rounded-2xl px-3.5 py-2 shadow-2xs border select-none ${
                            isMine
                              ? "bg-[#d9fdd3] border-emerald-200/80 rounded-tr-sm text-slate-900"
                              : "bg-white border-slate-200/70 rounded-tl-sm text-slate-900"
                          }`}
                        >
                          {/* Nom & rôle de l'expéditeur dans les groupes */}
                          {!isMine && activeThread.kind === "room" && (
                            <div className="flex items-center gap-1.5 mb-1">
                              <span
                                className={`text-xs font-bold ${senderColorClass(Number(msg.senderId))}`}
                              >
                                {msg.senderName || "Membre"}
                              </span>
                              {msg.senderRoleLabel && (
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                                  {msg.senderRoleLabel}
                                </span>
                              )}
                            </div>
                          )}

                          {/* Pièces jointes */}
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="space-y-1.5 mb-1.5">
                              {msg.attachments.map((att, aIdx) => {
                                const displayName = cleanName(att.name);
                                const mediaUrl = resolveMediaUrl(att.url);
                                const imgFailed = Boolean(failedImageUrls[mediaUrl]);
                                if (isImageAttachment(att)) {
                                  if (imgFailed) {
                                    return (
                                      <button
                                        key={`${att.url}-${aIdx}`}
                                        type="button"
                                        onClick={() => {
                                          if (consumeLongPressClick(msgLpRef.current)) return;
                                          setPreviewAttachment(att);
                                        }}
                                        className="w-full flex items-center gap-2 rounded-lg bg-black/5 hover:bg-black/10 px-2.5 py-2 text-xs font-medium text-slate-700 transition-colors"
                                      >
                                        <ImageOff className="h-4 w-4 text-slate-500 shrink-0" />
                                        <span className="truncate">{displayName}</span>
                                      </button>
                                    );
                                  }
                                  return (
                                    <button
                                      key={`${att.url}-${aIdx}`}
                                      type="button"
                                      onClick={() => {
                                        if (consumeLongPressClick(msgLpRef.current)) return;
                                        setPreviewAttachment(att);
                                      }}
                                      className="block rounded-xl overflow-hidden border border-black/10 hover:opacity-95 transition-opacity bg-black/5"
                                    >
                                      <img
                                        src={mediaUrl}
                                        alt={displayName}
                                        onError={() =>
                                          setFailedImageUrls((prev) => ({ ...prev, [mediaUrl]: true }))
                                        }
                                        className="max-h-56 max-w-full object-cover pointer-events-none select-none"
                                      />
                                    </button>
                                  );
                                }
                                return (
                                  <button
                                    key={`${att.url}-${aIdx}`}
                                    type="button"
                                    onClick={() => {
                                      if (consumeLongPressClick(msgLpRef.current)) return;
                                      setPreviewAttachment(att);
                                    }}
                                    className="w-full flex items-center gap-2 rounded-lg bg-black/5 hover:bg-black/10 px-2.5 py-1.5 text-xs font-medium text-slate-800 transition-colors"
                                  >
                                    <FileText className="h-4 w-4 text-emerald-700 shrink-0" />
                                    <span className="truncate">{displayName}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {msg.content && !isAutoAttachmentCaption(msg.content, msg.attachments || []) && (
                            <p className="text-[13.5px] leading-relaxed whitespace-pre-wrap break-words">
                              {msg.content}
                            </p>
                          )}

                          <div className="flex items-center justify-end gap-1.5 mt-1">
                            {isMine && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteMessage(msg.id)}
                                disabled={deletingMessageId === msg.id}
                                title="Supprimer ce message"
                                aria-label="Supprimer ce message"
                                className="inline-flex items-center justify-center p-0.5 rounded text-slate-400 hover:text-red-600 transition-colors disabled:opacity-40"
                              >
                                {deletingMessageId === msg.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Trash2 className="h-3 w-3" />
                                )}
                              </button>
                            )}
                            <span className="text-[10px] text-slate-500">{timeStr}</span>
                            {isMine && (
                              <CheckCheck
                                className={`h-3.5 w-3.5 ${
                                  msg.isRead ? "text-sky-500" : "text-slate-400"
                                }`}
                              />
                            )}
                          </div>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Aperçu des fichiers prêts à être envoyés */}
            {selectedFiles.length > 0 && (
              <div className="shrink-0 px-3 py-2 bg-white border-t border-slate-200 flex flex-wrap gap-2">
                {selectedFiles.map((f, idx) => (
                  <span
                    key={`${f.name}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-medium text-emerald-800"
                  >
                    <Paperclip className="h-3 w-3 shrink-0" />
                    <span className="max-w-[160px] truncate">{f.name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-emerald-700 hover:text-red-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* Barre de saisie WhatsApp Web */}
            <form
              onSubmit={handleSend}
              className="shrink-0 px-3 py-2.5 bg-[#f0f2f5] border-t border-slate-200 flex items-end gap-2"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept={FILE_INPUT_ACCEPT}
                multiple={activeThread.kind === "room"}
                className="hidden"
                onChange={handleFileChange}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Joindre une photo ou un PDF (max 3 Mo)"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-600 hover:bg-slate-200/80 transition-colors shrink-0"
              >
                <Paperclip className="h-5 w-5" />
              </button>

              <textarea
                rows={1}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder="Écrire un message..."
                className="flex-1 max-h-28 min-h-[40px] resize-none rounded-2xl bg-white border border-slate-200 px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
              />

              <button
                type="submit"
                disabled={sending || (!draft.trim() && selectedFiles.length === 0)}
                title="Envoyer"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white shadow-xs transition-all shrink-0"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </button>
            </form>
          </>
        )}
      </section>

      {/* Modale liste des membres du groupe */}
      <Dialog open={showMembersDialog} onOpenChange={setShowMembersDialog}>
        <DialogContent className="w-[92vw] max-w-md rounded-2xl p-5">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Users className="h-4 w-4 text-emerald-700" />
              {activeRoomMeta?.title || "Membres du groupe"}
            </DialogTitle>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto divide-y divide-slate-100 mt-1">
            {(activeRoomMeta?.members || []).map((m) => (
              <div key={m.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar className="h-9 w-9 border border-slate-200 shrink-0">
                    <AvatarImage
                      src={resolveMediaUrl(m.photo) || undefined}
                      alt={m.name}
                      className="object-cover"
                    />
                    <AvatarFallback className="bg-emerald-50 text-emerald-800 text-xs font-semibold">
                      {getInitials(m.name)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">
                      {m.name} {Number(m.id) === Number(user?.id) ? "(Vous)" : ""}
                    </div>
                    <div className="text-xs text-slate-500 truncate">{m.roleLabel}</div>
                  </div>
                </div>
                {!groupsOnly && Number(m.id) !== Number(user?.id) && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMembersDialog(false);
                      openDirect(m);
                    }}
                    className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1 rounded-lg shrink-0"
                  >
                    Message privé
                  </button>
                )}
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* Modale responsive de prévisualisation de pièce jointe ajustée à sa taille */}
      <Dialog
        open={Boolean(previewAttachment)}
        onOpenChange={(open) => {
          if (!open) setPreviewAttachment(null);
        }}
      >
        <DialogContent
          className={
            previewKind === "image"
              ? "w-fit max-w-[94vw] sm:max-w-[90vw] p-3 sm:p-4 gap-3 rounded-2xl overflow-hidden"
              : previewKind === "pdf"
                ? "w-[94vw] max-w-4xl h-[86vh] p-3 sm:p-4 flex flex-col gap-3 rounded-2xl overflow-hidden"
                : "w-[92vw] max-w-md p-5 gap-4 rounded-2xl"
          }
        >
          <DialogHeader className="pr-8 text-left">
            <DialogTitle className="text-sm sm:text-base font-semibold text-slate-900 flex items-center gap-2 truncate">
              <Paperclip className="h-4 w-4 text-emerald-700 shrink-0" />
              <span className="truncate" title={previewTitle}>
                {previewTitle}
              </span>
            </DialogTitle>
          </DialogHeader>

          {previewAttachment && previewKind === "image" && (() => {
            const mediaUrl = resolveMediaUrl(previewAttachment.url);
            const imgFailed = Boolean(failedImageUrls[mediaUrl]);
            return imgFailed ? (
              <div className="flex flex-col items-center justify-center text-center py-8 px-6 rounded-xl bg-slate-50 border border-slate-200 space-y-2 min-w-[260px]">
                <ImageOff className="h-9 w-9 text-slate-400" />
                <p className="text-sm font-medium text-slate-700">Aperçu indisponible</p>
                <p className="text-xs text-slate-500 break-all">{previewTitle}</p>
              </div>
            ) : (
              <div className="flex items-center justify-center bg-slate-50 rounded-xl border border-slate-100 p-1.5 overflow-hidden">
                <img
                  src={mediaUrl}
                  alt={previewTitle}
                  onError={() =>
                    setFailedImageUrls((prev) => ({ ...prev, [mediaUrl]: true }))
                  }
                  className="max-w-[86vw] sm:max-w-[80vw] max-h-[72vh] w-auto h-auto object-contain rounded-lg"
                />
              </div>
            );
          })()}

          {previewAttachment && previewKind === "pdf" && (
            <div className="flex-1 min-h-0 w-full rounded-xl border border-slate-200 overflow-hidden bg-slate-100">
              <iframe
                src={resolveMediaUrl(previewAttachment.url)}
                title={previewTitle}
                className="w-full h-full border-0"
              />
            </div>
          )}

          {previewAttachment && previewKind === "other" && (
            <div className="flex flex-col items-center justify-center text-center py-6 px-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <FileText className="h-10 w-10 text-emerald-700" />
              <p className="text-sm font-medium text-slate-800 break-all">{previewTitle}</p>
            </div>
          )}

          {previewAttachment && (() => {
            const mediaUrl = resolveMediaUrl(previewAttachment.url);
            return (
              <div className="flex items-center justify-end gap-2 pt-1">
                <a
                  href={mediaUrl}
                  download={previewTitle}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 px-3 py-1.5 text-xs font-semibold transition-colors"
                >
                  <Download className="h-3.5 w-3.5" />
                  Télécharger
                </a>
                <a
                  href={mediaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 px-3 py-1.5 text-xs font-medium transition-colors"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Ouvrir
                </a>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={longPressDeleteMsgId !== null}
        onOpenChange={(open) => {
          if (!open && deletingMessageId === null) setLongPressDeleteMsgId(null);
        }}
      >
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce message ?</AlertDialogTitle>
            <AlertDialogDescription>
              Ce message et ses pièces jointes seront supprimés de la conversation.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingMessageId !== null}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={deletingMessageId !== null}
              onClick={async (e) => {
                e.preventDefault();
                if (longPressDeleteMsgId === null) return;
                const targetId = longPressDeleteMsgId;
                await handleDeleteMessage(targetId);
                setLongPressDeleteMsgId(null);
              }}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {deletingMessageId !== null ? "Suppression..." : "Supprimer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
