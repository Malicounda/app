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
import { Checkbox } from "@/components/ui/checkbox";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import { compressImageFileToWebp, isImageUploadFile } from "@/lib/imageCompression";
import { AuthenticatedImage } from "@/components/carnet/AuthenticatedImage";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Download,
  FileText,
  Loader2,
  Lock,
  Megaphone,
  Paperclip,
  Plus,
  Search,
  Send,
  Settings2,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

export interface HunterGroupSummary {
  id: number;
  name: string;
  description: string;
  createdByUserId: number;
  onlyAgentsCanPost: boolean;
  region: string | null;
  departement: string | null;
  memberCount: number;
  unreadCount: number;
  canManage: boolean;
  canPost: boolean;
  createdAt: string;
  updatedAt: string;
  lastMessage: {
    content: string;
    attachmentName: string | null;
    createdAt: string;
    senderId: number;
    senderLabel: string | null;
  } | null;
}

interface HunterGroupMessage {
  id: number;
  groupId: number;
  senderId: number;
  isMine: boolean;
  senderLabel: string;
  senderRoleLabel: string;
  isAgentSender: boolean;
  content: string;
  hasAttachment: boolean;
  attachmentUrl: string | null;
  attachmentName: string | null;
  attachmentMime: string | null;
  attachmentSize: number | null;
  createdAt: string;
}

interface HunterGroupMember {
  userId: number;
  memberRole: string;
  isCreator: boolean;
  displayName: string;
  roleLabel: string;
  phone: string;
  region: string | null;
  departement: string | null;
  joinedAt: string;
}

interface AvailableHunterItem {
  userId: number;
  hunterId: number;
  firstName: string;
  lastName: string;
  phone: string;
  idNumber: string;
  region: string;
  departement: string;
  category: string;
}

function formatShortTime(iso?: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  const now = new Date();
  const isToday =
    dt.getDate() === now.getDate() &&
    dt.getMonth() === now.getMonth() &&
    dt.getFullYear() === now.getFullYear();
  return isToday
    ? dt.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    : dt.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
}

function isImageMimeOrName(mime?: string | null, name?: string | null): boolean {
  const m = String(mime || "").toLowerCase();
  if (m.startsWith("image/")) return true;
  const n = String(name || "").toLowerCase();
  return /\.(jpg|jpeg|png|webp|gif|bmp)$/i.test(n);
}

interface HunterGroupsWhatsAppChatProps {
  initialGroupId?: number | null;
  onClose?: () => void;
}

export default function HunterGroupsWhatsAppChat({
  initialGroupId = null,
}: HunterGroupsWhatsAppChatProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(initialGroupId);
  const [groupSearch, setGroupSearch] = useState("");
  const [draftText, setDraftText] = useState("");
  const [draftFile, setDraftFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);

  // Modales création, gestion membres / paramètres, confirmation suppression et aperçu photo
  const [createOpen, setCreateOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupDesc, setNewGroupDesc] = useState("");
  const [newGroupOnlyAgents, setNewGroupOnlyAgents] = useState(true);
  const [hunterPickerQuery, setHunterPickerQuery] = useState("");
  const [selectedNewMemberIds, setSelectedNewMemberIds] = useState<number[]>([]);

  const [manageOpen, setManageOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editOnlyAgents, setEditOnlyAgents] = useState(true);
  const [addMemberSearch, setAddMemberSearch] = useState("");
  const [directPhoneAdd, setDirectPhoneAdd] = useState("");
  const [deleteGroupConfirmOpen, setDeleteGroupConfirmOpen] = useState(false);
  const [lightboxPhoto, setLightboxPhoto] = useState<{ url: string; name: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // 1. Liste des groupes de l'utilisateur
  const { data: groupsPayload, isLoading: loadingGroups } = useQuery<{
    canCreate: boolean;
    groups: HunterGroupSummary[];
  }>({
    queryKey: ["/api/hunter-groups", user?.id],
    queryFn: async () => {
      const res = await authenticatedFetch("/api/hunter-groups");
      if (!res.ok) return { canCreate: false, groups: [] };
      return res.json();
    },
    enabled: Boolean(user?.id),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const canCreate = Boolean(groupsPayload?.canCreate);
  const groups = groupsPayload?.groups || [];

  // Auto-sélection sur grand écran si un initialGroupId est fourni
  useEffect(() => {
    if (initialGroupId && groups.some((g) => g.id === initialGroupId)) {
      setSelectedGroupId(initialGroupId);
    } else if (selectedGroupId && !groups.some((g) => g.id === selectedGroupId)) {
      setSelectedGroupId(null);
    }
  }, [initialGroupId, groups, selectedGroupId]);

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) || null,
    [groups, selectedGroupId]
  );

  const filteredGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        (g.description || "").toLowerCase().includes(q)
    );
  }, [groups, groupSearch]);

  // 2. Messages du groupe sélectionné
  const { data: messagesPayload, isLoading: loadingMessages } = useQuery<{
    group: {
      id: number;
      name: string;
      description: string;
      onlyAgentsCanPost: boolean;
      canManage: boolean;
      canPost: boolean;
    };
    messages: HunterGroupMessage[];
  }>({
    queryKey: ["/api/hunter-groups", selectedGroupId, "messages"],
    queryFn: async () => {
      const res = await authenticatedFetch(`/api/hunter-groups/${selectedGroupId}/messages`);
      if (!res.ok) throw new Error("Impossible de charger les messages");
      const json = await res.json();
      queryClient.invalidateQueries({ queryKey: ["/api/messages/unread-count"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunter-groups", user?.id] });
      return json;
    },
    enabled: Boolean(selectedGroupId),
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });

  const messages = messagesPayload?.messages || [];
  const effectiveCanPost = messagesPayload?.group?.canPost ?? activeGroup?.canPost ?? false;
  const effectiveCanManage = messagesPayload?.group?.canManage ?? activeGroup?.canManage ?? false;

  useEffect(() => {
    if (messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, selectedGroupId]);

  // 3. Recherche des chasseurs disponibles (uniquement lorsque la modale création ou gestion est ouverte par un agent)
  const activeHunterQuery = createOpen ? hunterPickerQuery : manageOpen ? addMemberSearch : "";
  const { data: availableHunters = [], isFetching: loadingHunters } = useQuery<AvailableHunterItem[]>({
    queryKey: ["/api/hunter-groups/available-hunters", activeHunterQuery],
    queryFn: async () => {
      const res = await authenticatedFetch(
        `/api/hunter-groups/available-hunters?q=${encodeURIComponent(activeHunterQuery.trim())}`
      );
      if (!res.ok) return [];
      return res.json();
    },
    enabled: canCreate && (createOpen || (manageOpen && effectiveCanManage)),
    staleTime: 15_000,
  });

  // 4. Membres du groupe sélectionné
  const { data: membersPayload, isLoading: loadingMembers } = useQuery<{
    members: HunterGroupMember[];
    canManage: boolean;
  }>({
    queryKey: ["/api/hunter-groups", selectedGroupId, "members"],
    queryFn: async () => {
      const res = await authenticatedFetch(`/api/hunter-groups/${selectedGroupId}/members`);
      if (!res.ok) return { members: [], canManage: false };
      return res.json();
    },
    enabled: Boolean(selectedGroupId) && manageOpen,
  });

  const members = membersPayload?.members || [];
  const existingMemberIds = useMemo(() => new Set(members.map((m) => m.userId)), [members]);

  useEffect(() => {
    if (manageOpen && activeGroup) {
      setEditName(activeGroup.name);
      setEditDesc(activeGroup.description || "");
      setEditOnlyAgents(Boolean(activeGroup.onlyAgentsCanPost));
    }
  }, [manageOpen, activeGroup]);

  // Mutation création groupe
  const createGroupMutation = useMutation({
    mutationFn: async () => {
      const res = await authenticatedFetch("/api/hunter-groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newGroupName.trim(),
          description: newGroupDesc.trim() || null,
          onlyAgentsCanPost: newGroupOnlyAgents,
          memberUserIds: selectedNewMemberIds,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || "Échec de la création du groupe.");
      return json;
    },
    onSuccess: (created) => {
      toast({
        title: "Groupe créé",
        description: `« ${created.name} » est prêt (${created.memberCount} membre(s)).`,
      });
      setCreateOpen(false);
      setNewGroupName("");
      setNewGroupDesc("");
      setNewGroupOnlyAgents(true);
      setSelectedNewMemberIds([]);
      setHunterPickerQuery("");
      queryClient.invalidateQueries({ queryKey: ["/api/hunter-groups", user?.id] });
      if (created?.id) setSelectedGroupId(Number(created.id));
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible de créer le groupe.",
        variant: "destructive",
      });
    },
  });

  // Mutation mise à jour paramètres groupe
  const updateGroupMutation = useMutation({
    mutationFn: async () => {
      if (!selectedGroupId) return;
      const res = await authenticatedFetch(`/api/hunter-groups/${selectedGroupId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editName.trim(),
          description: editDesc.trim() || null,
          onlyAgentsCanPost: editOnlyAgents,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || "Échec de la mise à jour.");
      return json;
    },
    onSuccess: () => {
      toast({ title: "Groupe mis à jour" });
      queryClient.invalidateQueries({ queryKey: ["/api/hunter-groups", user?.id] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunter-groups", selectedGroupId, "messages"] });
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message, variant: "destructive" });
    },
  });

  // Mutation ajout membre(s)
  const addMembersMutation = useMutation({
    mutationFn: async (payload: { userIds?: number[]; phoneOrIdentifier?: string }) => {
      if (!selectedGroupId) return;
      const res = await authenticatedFetch(`/api/hunter-groups/${selectedGroupId}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || "Impossible d'ajouter ce membre.");
      return json;
    },
    onSuccess: (res) => {
      setDirectPhoneAdd("");
      toast({
        title: res?.addedCount ? "Membre ajouté" : "Déjà membre",
        description: res?.addedCount
          ? `${res.addedCount} membre(s) ajouté(s) au groupe.`
          : "Cet utilisateur fait déjà partie du groupe.",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/hunter-groups", selectedGroupId, "members"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunter-groups", user?.id] });
    },
    onError: (err: any) => {
      toast({ title: "Ajout impossible", description: err?.message, variant: "destructive" });
    },
  });

  // Mutation retrait membre
  const removeMemberMutation = useMutation({
    mutationFn: async (memberUserId: number) => {
      if (!selectedGroupId) return;
      const res = await authenticatedFetch(
        `/api/hunter-groups/${selectedGroupId}/members/${memberUserId}`,
        { method: "DELETE" }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || "Impossible de retirer ce membre.");
      return json;
    },
    onSuccess: () => {
      toast({ title: "Membre retiré du groupe" });
      queryClient.invalidateQueries({ queryKey: ["/api/hunter-groups", selectedGroupId, "members"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunter-groups", user?.id] });
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message, variant: "destructive" });
    },
  });

  // Mutation suppression groupe
  const deleteGroupMutation = useMutation({
    mutationFn: async () => {
      if (!selectedGroupId) return;
      const res = await authenticatedFetch(`/api/hunter-groups/${selectedGroupId}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || "Impossible de supprimer ce groupe.");
      return json;
    },
    onSuccess: () => {
      toast({ title: "Groupe supprimé" });
      setDeleteGroupConfirmOpen(false);
      setManageOpen(false);
      setSelectedGroupId(null);
      queryClient.invalidateQueries({ queryKey: ["/api/hunter-groups", user?.id] });
      queryClient.invalidateQueries({ queryKey: ["/api/messages/unread-count"] });
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message, variant: "destructive" });
    },
  });

  const handleSendMessage = async () => {
    if (!selectedGroupId || !effectiveCanPost || sending) return;
    const trimmed = draftText.trim();
    if (!trimmed && !draftFile) return;

    setSending(true);
    try {
      const fd = new FormData();
      fd.append("content", trimmed);
      if (draftFile) {
        fd.append("attachment", draftFile);
      }
      const res = await authenticatedFetch(`/api/hunter-groups/${selectedGroupId}/messages`, {
        method: "POST",
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.message || "Échec de l'envoi du message.");
      }
      setDraftText("");
      setDraftFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/hunter-groups", selectedGroupId, "messages"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/hunter-groups", user?.id] }),
      ]);
    } catch (err: any) {
      toast({
        title: "Envoi impossible",
        description: err?.message || "Une erreur s'est produite.",
        variant: "destructive",
      });
    } finally {
      setSending(false);
    }
  };

  const handleDeleteMessage = async (messageId: number) => {
    if (!selectedGroupId) return;
    try {
      const res = await authenticatedFetch(
        `/api/hunter-groups/${selectedGroupId}/messages/${messageId}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j?.message || "Suppression impossible.");
      }
      queryClient.invalidateQueries({ queryKey: ["/api/hunter-groups", selectedGroupId, "messages"] });
      queryClient.invalidateQueries({ queryKey: ["/api/hunter-groups", user?.id] });
    } catch (err: any) {
      toast({ title: "Erreur", description: err?.message, variant: "destructive" });
    }
  };

  const handleDownloadAttachment = async (url: string, filename: string) => {
    try {
      const res = await authenticatedFetch(`${url}?download=1`);
      if (!res.ok) throw new Error("Téléchargement impossible.");
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = filename || "fichier";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    } catch (err: any) {
      toast({ title: "Erreur", description: err?.message, variant: "destructive" });
    }
  };

  const handlePickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast({
        title: "Fichier trop volumineux",
        description: "La taille maximale autorisée est de 5 Mo.",
        variant: "destructive",
      });
      e.target.value = "";
      return;
    }
    const processed = isImageUploadFile(file)
      ? await compressImageFileToWebp(file, { maxDimension: 1400, quality: 0.8 })
      : file;
    setDraftFile(processed);
  };

  return (
    <div className="h-full w-full flex flex-col bg-white overflow-hidden">
      <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[310px_1fr] overflow-hidden">
        {/* COLONNE GAUCHE : Liste des groupes */}
        <aside
          className={`${
            selectedGroupId ? "hidden md:flex" : "flex"
          } flex-col min-h-0 border-r border-slate-200 bg-white overflow-hidden`}
        >
          <div className="shrink-0 bg-[#114b26] text-white px-4 py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Users className="h-5 w-5 text-emerald-200 shrink-0" />
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold truncate">Groupes Chasseurs</h2>
                <p className="text-[11px] text-emerald-200 truncate">
                  {groups.length} groupe{groups.length > 1 ? "s" : ""}
                </p>
              </div>
            </div>
            {canCreate && (
              <Button
                type="button"
                size="sm"
                onClick={() => setCreateOpen(true)}
                className="h-8 px-2.5 bg-white text-[#114b26] hover:bg-emerald-50 font-semibold text-xs gap-1 shrink-0 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>Nouveau</span>
              </Button>
            )}
          </div>

          <div className="shrink-0 px-3 py-2 border-b border-slate-100 bg-slate-50/70">
            <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-full px-3 py-1.5">
              <Search className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <input
                value={groupSearch}
                onChange={(e) => setGroupSearch(e.target.value)}
                placeholder="Rechercher un groupe..."
                className="bg-transparent outline-none text-xs sm:text-sm w-full text-slate-800"
              />
              {groupSearch && (
                <button
                  type="button"
                  onClick={() => setGroupSearch("")}
                  className="text-slate-400 hover:text-slate-600"
                  aria-label="Effacer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
            {loadingGroups ? (
              <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />
                <span>Chargement des groupes...</span>
              </div>
            ) : filteredGroups.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-2">
                <Users className="h-9 w-9 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-600">
                  {canCreate ? "Aucun groupe créé" : "Aucun groupe disponible"}
                </p>
                <p className="text-xs text-slate-400">
                  {canCreate
                    ? "Créez un groupe pour diffuser rapidement des informations aux chasseurs."
                    : "Vous apparaîtrez ici dès qu'un agent vous ajoutera dans un groupe."}
                </p>
                {canCreate && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setCreateOpen(true)}
                    className="mt-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5 mr-1" />
                    Créer un groupe
                  </Button>
                )}
              </div>
            ) : (
              filteredGroups.map((g) => {
                const active = g.id === selectedGroupId;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setSelectedGroupId(g.id)}
                    className={`w-full text-left px-3.5 py-3 flex items-start gap-3 transition-colors ${
                      active ? "bg-emerald-50/90" : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="h-10 w-10 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0 border border-emerald-200">
                      {g.onlyAgentsCanPost ? (
                        <Megaphone className="h-4 w-4" />
                      ) : (
                        <Users className="h-4 w-4" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {g.name}
                        </span>
                        <span className="text-[10px] text-slate-400 shrink-0">
                          {formatShortTime(g.lastMessage?.createdAt || g.updatedAt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p className="text-xs text-slate-500 truncate">
                          {g.lastMessage
                            ? g.lastMessage.content || `Fichier : ${g.lastMessage.attachmentName || "Pièce jointe"}`
                            : `${g.memberCount} membre${g.memberCount > 1 ? "s" : ""}`}
                        </p>
                        {g.unreadCount > 0 && (
                          <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold shrink-0">
                            {g.unreadCount > 99 ? "99+" : g.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* COLONNE DROITE : Fil de discussion WhatsApp */}
        <section
          className={`${
            selectedGroupId ? "flex" : "hidden md:flex"
          } flex-col min-h-0 bg-[#f4f1ea] overflow-hidden`}
        >
          {!activeGroup ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-slate-500 gap-2">
              <div className="h-14 w-14 rounded-full bg-emerald-100/80 text-emerald-700 flex items-center justify-center">
                <Users className="h-7 w-7" />
              </div>
              <p className="text-sm font-semibold text-slate-700">
                Sélectionnez un groupe de discussion
              </p>
              <p className="text-xs text-slate-500 max-w-xs">
                {canCreate
                  ? "Choisissez un groupe à gauche ou créez un nouveau groupe pour informer vos chasseurs."
                  : "Sélectionnez un groupe pour consulter les informations partagées par les agents."}
              </p>
            </div>
          ) : (
            <>
              {/* En-tête du groupe */}
              <div className="shrink-0 bg-[#114b26] text-white px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2 shadow-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedGroupId(null)}
                    className="md:hidden h-8 w-8 rounded-full hover:bg-white/15 flex items-center justify-center shrink-0"
                    aria-label="Retour aux groupes"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                  <div className="h-9 w-9 rounded-full bg-white/15 flex items-center justify-center shrink-0">
                    {activeGroup.onlyAgentsCanPost ? (
                      <Megaphone className="h-4 w-4 text-emerald-100" />
                    ) : (
                      <Users className="h-4 w-4 text-emerald-100" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold truncate leading-tight">
                      {activeGroup.name}
                    </h3>
                    <p className="text-[11px] text-emerald-200 truncate">
                      {activeGroup.memberCount} membre{activeGroup.memberCount > 1 ? "s" : ""} ·{" "}
                      {activeGroup.onlyAgentsCanPost ? "Annonces (agents)" : "Discussion ouverte"}
                    </p>
                  </div>
                </div>

                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setManageOpen(true)}
                  className="h-8 px-2.5 text-white hover:bg-white/15 hover:text-white text-xs gap-1.5 shrink-0 whitespace-nowrap"
                >
                  {effectiveCanManage ? (
                    <>
                      <Settings2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Gérer</span>
                    </>
                  ) : (
                    <>
                      <Users className="h-3.5 w-3.5 shrink-0" />
                      <span>Membres</span>
                    </>
                  )}
                </Button>
              </div>

              {/* Description éventuelle */}
              {activeGroup.description && (
                <div className="shrink-0 bg-emerald-50/95 border-b border-emerald-200/70 px-4 py-1.5 text-[11px] text-emerald-950 truncate">
                  {activeGroup.description}
                </div>
              )}

              {/* Liste des messages */}
              <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-4 py-3 space-y-2.5">
                {loadingMessages ? (
                  <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />
                    <span>Chargement des messages...</span>
                  </div>
                ) : messages.length === 0 ? (
                  <div className="py-12 text-center">
                    <p className="inline-block rounded-xl bg-white/80 px-4 py-2 text-xs text-slate-500 shadow-2xs">
                      Aucun message dans ce groupe pour le moment.
                    </p>
                  </div>
                ) : (
                  messages.map((m) => {
                    const isImg = m.hasAttachment && isImageMimeOrName(m.attachmentMime, m.attachmentName);
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${m.isMine ? "items-end" : "items-start"}`}
                      >
                        <div
                          className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-3.5 py-2 shadow-xs border ${
                            m.isMine
                              ? "bg-[#d9fdd3] border-emerald-200 text-slate-900 rounded-tr-sm"
                              : "bg-white border-slate-200/80 text-slate-900 rounded-tl-sm"
                          }`}
                        >
                          {!m.isMine && (
                            <div className="flex items-center gap-1.5 mb-1">
                              <span className="text-[11px] font-bold text-emerald-800 truncate">
                                {m.senderLabel}
                              </span>
                              {m.isAgentSender && (
                                <span className="rounded bg-emerald-100 text-emerald-800 px-1.5 py-0.5 text-[9px] font-semibold whitespace-nowrap">
                                  Agent
                                </span>
                              )}
                            </div>
                          )}

                          {m.hasAttachment && m.attachmentUrl && (
                            <div className="mb-1.5">
                              {isImg ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightboxPhoto({
                                      url: m.attachmentUrl!,
                                      name: m.attachmentName || "Image",
                                    })
                                  }
                                  className="block rounded-lg overflow-hidden border border-black/10 max-w-[240px]"
                                >
                                  <AuthenticatedImage
                                    src={m.attachmentUrl}
                                    alt={m.attachmentName || "Pièce jointe"}
                                    className="max-h-52 w-auto object-contain bg-white"
                                  />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleDownloadAttachment(
                                      m.attachmentUrl!,
                                      m.attachmentName || "document"
                                    )
                                  }
                                  className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-2.5 py-2 text-left max-w-full"
                                >
                                  <FileText className="h-4 w-4 text-emerald-700 shrink-0" />
                                  <span className="text-xs font-medium text-slate-800 truncate">
                                    {m.attachmentName || "Document"}
                                  </span>
                                  <Download className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                                </button>
                              )}
                            </div>
                          )}

                          {m.content && (
                            <p className="text-xs sm:text-sm whitespace-pre-wrap break-words leading-snug">
                              {m.content}
                            </p>
                          )}

                          <div className="flex items-center justify-end gap-2 mt-1">
                            <span className="text-[10px] text-slate-500">
                              {formatShortTime(m.createdAt)}
                            </span>
                            {(m.isMine || effectiveCanManage) && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteMessage(m.id)}
                                title="Supprimer le message"
                                className="text-slate-400 hover:text-red-600 transition-colors"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Zone de saisie ou bandeau Annonces uniquement */}
              {effectiveCanPost ? (
                <div className="shrink-0 bg-white border-t border-slate-200 px-3 py-2 space-y-1.5">
                  {draftFile && (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs text-emerald-900">
                      <span className="truncate">{draftFile.name}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setDraftFile(null);
                          if (fileInputRef.current) fileInputRef.current.value = "";
                        }}
                        className="text-red-600 hover:text-red-700 shrink-0"
                        aria-label="Retirer la pièce jointe"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                  <div className="flex items-end gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="hidden"
                      onChange={handlePickFile}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={() => fileInputRef.current?.click()}
                      className="h-9 w-9 rounded-full shrink-0 border-slate-200"
                      title="Joindre une photo ou un document (max 5 Mo)"
                    >
                      <Paperclip className="h-4 w-4 text-slate-600" />
                    </Button>
                    <Textarea
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void handleSendMessage();
                        }
                      }}
                      placeholder="Écrire un message au groupe..."
                      rows={1}
                      maxLength={2000}
                      className="min-h-[38px] max-h-28 resize-none rounded-2xl text-sm py-2"
                    />
                    <Button
                      type="button"
                      size="icon"
                      disabled={sending || (!draftText.trim() && !draftFile)}
                      onClick={() => void handleSendMessage()}
                      className="h-9 w-9 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white shrink-0"
                      title="Envoyer"
                    >
                      {sending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="shrink-0 bg-slate-100 border-t border-slate-200 px-4 py-2.5 flex items-center justify-center gap-2 text-xs text-slate-600">
                  <Lock className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                  <span>Seuls les agents peuvent publier dans ce groupe (mode annonces).</span>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {/* MODALE CRÉATION DE GROUPE (Agents uniquement) */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-lg max-h-[88dvh] flex flex-col overflow-hidden p-0 gap-0">
          <DialogHeader className="px-5 pt-5 pb-3 border-b border-slate-100 shrink-0 text-left">
            <DialogTitle className="text-base sm:text-lg font-bold">
              Nouveau groupe Chasseurs
            </DialogTitle>
            <DialogDescription className="text-xs">
              Créez un groupe et sélectionnez les chasseurs à ajouter.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3.5">
            <div className="space-y-1">
              <Label htmlFor="new-hunter-group-name" className="text-xs font-semibold">
                Nom du groupe *
              </Label>
              <Input
                id="new-hunter-group-name"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="Ex. : Chasseurs secteur Thiès"
                maxLength={90}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="new-hunter-group-desc" className="text-xs font-semibold">
                Description (optionnel)
              </Label>
              <Input
                id="new-hunter-group-desc"
                value={newGroupDesc}
                onChange={(e) => setNewGroupDesc(e.target.value)}
                placeholder="Infos campagne, rappels terrain, sécurité..."
                maxLength={260}
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5">
              <div className="min-w-0">
                <Label htmlFor="new-group-only-agents" className="text-xs font-semibold block cursor-pointer">
                  Annonces uniquement (agents seuls)
                </Label>
                <p className="text-[11px] text-slate-500 leading-snug">
                  {newGroupOnlyAgents
                    ? "Seuls les agents publient ; les chasseurs lisent."
                    : "Discussion ouverte : les chasseurs membres peuvent répondre."}
                </p>
              </div>
              <Switch
                id="new-group-only-agents"
                checked={newGroupOnlyAgents}
                onCheckedChange={setNewGroupOnlyAgents}
                className="data-[state=checked]:bg-emerald-600 shrink-0"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-semibold">
                  Ajouter des chasseurs ({selectedNewMemberIds.length} sélectionné{selectedNewMemberIds.length > 1 ? "s" : ""})
                </Label>
                {selectedNewMemberIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedNewMemberIds([])}
                    className="text-[11px] text-red-600 hover:underline"
                  >
                    Tout effacer
                  </button>
                )}
              </div>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={hunterPickerQuery}
                  onChange={(e) => setHunterPickerQuery(e.target.value)}
                  placeholder="Rechercher par nom, téléphone, CNI ou région..."
                  className="pl-8 h-9 text-xs sm:text-sm"
                />
              </div>
              <div className="border border-slate-200 rounded-lg max-h-48 overflow-y-auto divide-y divide-slate-100">
                {loadingHunters ? (
                  <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Recherche...</span>
                  </div>
                ) : availableHunters.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-400">
                    Aucun chasseur avec compte actif trouvé.
                  </p>
                ) : (
                  availableHunters.map((h) => {
                    const checked = selectedNewMemberIds.includes(h.userId);
                    return (
                      <label
                        key={h.userId}
                        className="flex items-center gap-2.5 px-3 py-2 hover:bg-slate-50 cursor-pointer"
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(val) => {
                            setSelectedNewMemberIds((prev) =>
                              val
                                ? Array.from(new Set([...prev, h.userId]))
                                : prev.filter((id) => id !== h.userId)
                            );
                          }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {h.firstName} {h.lastName}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {[h.phone, h.region, h.departement].filter(Boolean).join(" - ") || "Compte chasseur"}
                          </div>
                        </div>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          <DialogFooter className="px-5 py-3 border-t border-slate-100 shrink-0 flex-row justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
              Annuler
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={createGroupMutation.isPending || newGroupName.trim().length < 2}
              onClick={() => createGroupMutation.mutate()}
              className="bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap"
            >
              {createGroupMutation.isPending ? "Création..." : "Créer le groupe"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODALE MEMBRES ET PARAMÈTRES DU GROUPE */}
      <Dialog open={manageOpen} onOpenChange={setManageOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-lg max-h-[88dvh] flex flex-col overflow-hidden p-0 gap-0">
          <DialogHeader className="px-5 pt-5 pb-3 border-b border-slate-100 shrink-0 text-left">
            <DialogTitle className="text-base font-bold truncate">
              {activeGroup?.name || "Membres du groupe"}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {effectiveCanManage
                ? "Gérez les paramètres et les membres du groupe."
                : `${members.length} participant${members.length > 1 ? "s" : ""}`}
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
            {effectiveCanManage && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Nom du groupe</Label>
                  <Input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="h-8 text-xs sm:text-sm bg-white"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Description</Label>
                  <Input
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    className="h-8 text-xs sm:text-sm bg-white"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <div className="min-w-0">
                    <span className="text-xs font-semibold block">Annonces uniquement</span>
                    <span className="text-[11px] text-slate-500">
                      {editOnlyAgents ? "Seuls les agents écrivent" : "Les chasseurs peuvent répondre"}
                    </span>
                  </div>
                  <Switch
                    checked={editOnlyAgents}
                    onCheckedChange={setEditOnlyAgents}
                    className="data-[state=checked]:bg-emerald-600 shrink-0"
                  />
                </div>
                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    disabled={updateGroupMutation.isPending || editName.trim().length < 2}
                    onClick={() => updateGroupMutation.mutate()}
                    className="h-8 bg-emerald-700 hover:bg-emerald-800 text-white text-xs whitespace-nowrap"
                  >
                    {updateGroupMutation.isPending ? "Enregistrement..." : "Enregistrer"}
                  </Button>
                </div>
              </div>
            )}

            {effectiveCanManage && (
              <div className="space-y-2">
                <Label className="text-xs font-semibold block">Ajouter un chasseur</Label>
                <div className="flex gap-2">
                  <Input
                    value={directPhoneAdd}
                    onChange={(e) => setDirectPhoneAdd(e.target.value)}
                    placeholder="Ajouter par n° de téléphone (avec/sans indicatif)..."
                    className="h-8 text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={addMembersMutation.isPending || directPhoneAdd.trim().length < 5}
                    onClick={() => addMembersMutation.mutate({ phoneOrIdentifier: directPhoneAdd.trim() })}
                    className="h-8 px-3 bg-emerald-700 hover:bg-emerald-800 text-white text-xs whitespace-nowrap shrink-0"
                  >
                    <UserPlus className="h-3.5 w-3.5 mr-1" />
                    Ajouter
                  </Button>
                </div>
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <Input
                    value={addMemberSearch}
                    onChange={(e) => setAddMemberSearch(e.target.value)}
                    placeholder="Ou rechercher dans la liste des chasseurs..."
                    className="pl-8 h-8 text-xs"
                  />
                </div>
                {addMemberSearch.trim().length > 0 && (
                  <div className="border border-slate-200 rounded-lg max-h-36 overflow-y-auto divide-y divide-slate-100">
                    {availableHunters
                      .filter((h) => !existingMemberIds.has(h.userId))
                      .slice(0, 15)
                      .map((h) => (
                        <div
                          key={h.userId}
                          className="flex items-center justify-between gap-2 px-3 py-1.5"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate">
                              {h.firstName} {h.lastName}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate">
                              {[h.phone, h.region].filter(Boolean).join(" - ")}
                            </div>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={addMembersMutation.isPending}
                            onClick={() => addMembersMutation.mutate({ userIds: [h.userId] })}
                            className="h-7 px-2 text-[11px] shrink-0 whitespace-nowrap"
                          >
                            + Ajouter
                          </Button>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold block">
                Membres actuels ({members.length})
              </Label>
              <div className="border border-slate-200 rounded-lg max-h-52 overflow-y-auto divide-y divide-slate-100">
                {loadingMembers ? (
                  <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Chargement...</span>
                  </div>
                ) : (
                  members.map((m) => (
                    <div
                      key={m.userId}
                      className="flex items-center justify-between gap-2 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-slate-900 truncate">
                            {m.displayName}
                          </span>
                          <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                            {m.memberRole === "agent_admin" ? "Agent" : "Chasseur"}
                          </Badge>
                        </div>
                        {(m.phone || m.region) && (
                          <p className="text-[11px] text-slate-500 truncate">
                            {[m.phone, m.region].filter(Boolean).join(" - ")}
                          </p>
                        )}
                      </div>
                      {effectiveCanManage && !m.isCreator && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={removeMemberMutation.isPending}
                          onClick={() => removeMemberMutation.mutate(m.userId)}
                          className="h-7 w-7 text-red-600 hover:bg-red-50 shrink-0"
                          title="Retirer du groupe"
                        >
                          <UserMinus className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <DialogFooter className="px-5 py-3 border-t border-slate-100 shrink-0 flex-row items-center justify-between gap-2">
            {effectiveCanManage ? (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => setDeleteGroupConfirmOpen(true)}
                className="text-xs whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5 mr-1" />
                Supprimer le groupe
              </Button>
            ) : (
              <span />
            )}
            <Button type="button" variant="outline" size="sm" onClick={() => setManageOpen(false)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* CONFIRMATION SUPPRESSION GROUPE */}
      <AlertDialog open={deleteGroupConfirmOpen} onOpenChange={setDeleteGroupConfirmOpen}>
        <AlertDialogContent className="w-[calc(100vw-2rem)] max-w-sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce groupe ?</AlertDialogTitle>
            <AlertDialogDescription>
              Le groupe « {activeGroup?.name} » ne sera plus accessible aux membres.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteGroupMutation.mutate()}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* APERÇU PHOTO PLEIN ÉCRAN (adapté aux proportions de l'image) */}
      <Dialog open={Boolean(lightboxPhoto)} onOpenChange={(o) => !o && setLightboxPhoto(null)}>
        <DialogContent className="w-fit max-w-[calc(100vw-2rem)] max-h-[90dvh] p-2 bg-black/95 border-0 flex flex-col items-center gap-2">
          {lightboxPhoto && (
            <>
              <AuthenticatedImage
                src={lightboxPhoto.url}
                alt={lightboxPhoto.name}
                className="max-h-[78dvh] max-w-[calc(100vw-3.5rem)] object-contain rounded"
              />
              <div className="flex items-center justify-between w-full px-2 pb-1 gap-3">
                <span className="text-xs text-white/80 truncate">{lightboxPhoto.name}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => void handleDownloadAttachment(lightboxPhoto.url, lightboxPhoto.name)}
                  className="h-7 text-xs whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5 mr-1" />
                  Télécharger
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
