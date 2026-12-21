import { citesFetch } from '@/lib/citesFetch';
import { useAuth } from '@/contexts/AuthContext';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Check,
  CheckSquare,
  MessageSquare,
  MoreVertical,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import CitesMobileScrollArea from './CitesMobileScrollArea';

interface CitesSmsContact {
  userId: number;
  fullName: string;
  username: string;
  role: string;
  citesRole: string | null;
  organizationName: string | null;
  phone: string | null;
  email: string | null;
  unreadCount: number;
  lastMessage: string | null;
  lastMessageAt: string | null;
}

interface CitesSmsMessage {
  id: number;
  senderId: number;
  recipientId: number;
  content: string;
  isRead: boolean;
  createdAt: string;
  deletedByPeer?: boolean;
  deletedByPeerAt?: string | null;
}

function formatMessageTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatShortTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  const isToday =
    d.getDate() === today.getDate() &&
    d.getMonth() === today.getMonth() &&
    d.getFullYear() === today.getFullYear();
  if (isToday) {
    return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
}

function getInitials(name?: string | null): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'D';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getContactSubtitle(c: CitesSmsContact): string {
  const publicEmail = c.email && !c.email.toLowerCase().endsWith('.local') ? c.email : null;
  const parts = [c.organizationName, c.phone, publicEmail].filter(Boolean);
  return parts.length > 0 ? parts.join(' • ') : 'DEFCCS / e-CITES';
}

interface CitesSmsPanelProps {
  onUnreadChange?: () => void;
}

export default function CitesSmsPanel({ onUnreadChange }: CitesSmsPanelProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const myUserId = Number(user?.id || 0);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  // Sélection individuelle ou groupée (conversations & messages - façon app bancaire / mobile)
  const [convSelectMode, setConvSelectMode] = useState(false);
  const [selectedConvIds, setSelectedConvIds] = useState<number[]>([]);
  const [confirmDeleteConvs, setConfirmDeleteConvs] = useState<CitesSmsContact[] | null>(null);

  const [msgSelectMode, setMsgSelectMode] = useState(false);
  const [selectedMsgIds, setSelectedMsgIds] = useState<number[]>([]);
  const [confirmDeleteMsgs, setConfirmDeleteMsgs] = useState<CitesSmsMessage[] | null>(null);

  const [deleting, setDeleting] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Appui long unifié (tactile + clic maintenu souris) avec annulation si glissement > 10px
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickUntilRef = useRef<number>(0);

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pointerStartRef.current = null;
  };

  const handlePointerDown = (e: React.PointerEvent, onTrigger: () => void) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    cancelLongPress();
    pointerStartRef.current = { x: e.clientX, y: e.clientY };
    longPressTimerRef.current = setTimeout(() => {
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(25);
        }
      } catch {}
      suppressClickUntilRef.current = Date.now() + 450;
      longPressTimerRef.current = null;
      pointerStartRef.current = null;
      onTrigger();
    }, 450);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const start = pointerStartRef.current;
    if (!start) return;
    if (Math.abs(e.clientX - start.x) > 10 || Math.abs(e.clientY - start.y) > 10) {
      cancelLongPress();
    }
  };

  const isClickSuppressed = () => Date.now() < suppressClickUntilRef.current;

  useEffect(() => () => cancelLongPress(), []);

  const { data: contactsData, isLoading: contactsLoading } = useQuery({
    queryKey: ['cites', 'sms-contacts', myUserId],
    enabled: myUserId > 0,
    queryFn: async () => {
      const res = await citesFetch('/api/cites/messages/contacts');
      if (!res.ok) throw new Error('Erreur contacts SMS');
      return res.json();
    },
    refetchInterval: 10000,
  });

  const contacts: CitesSmsContact[] = contactsData?.contacts || [];

  const filteredContacts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter((c) =>
      [c.fullName, c.username, c.organizationName, c.phone, c.email, c.citesRole]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [contacts, searchTerm]);

  const selectableContacts = useMemo(
    () => filteredContacts.filter((c) => Boolean(c.lastMessageAt || c.lastMessage)),
    [filteredContacts]
  );

  const activeContact = contacts.find((c) => c.userId === selectedUserId) || null;

  const { data: threadData, isLoading: threadLoading } = useQuery({
    queryKey: ['cites', 'sms-thread', myUserId, selectedUserId],
    enabled: myUserId > 0 && Boolean(selectedUserId),
    queryFn: async () => {
      const res = await citesFetch(`/api/cites/messages/thread/${selectedUserId}`);
      if (!res.ok) throw new Error('Erreur conversation');
      return res.json();
    },
    refetchInterval: selectedUserId ? 5000 : false,
  });

  const messages: CitesSmsMessage[] = threadData?.messages || [];

  // Réinitialiser la sélection de messages au changement de conversation
  useEffect(() => {
    setMsgSelectMode(false);
    setSelectedMsgIds([]);
    setConfirmDeleteMsgs(null);
  }, [selectedUserId]);

  // Nettoyer les IDs sélectionnés si les données ont évolué
  useEffect(() => {
    if (selectedMsgIds.length === 0) return;
    const valid = new Set(messages.map((m) => m.id));
    setSelectedMsgIds((prev) => {
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [messages, selectedMsgIds.length]);

  useEffect(() => {
    if (selectedConvIds.length === 0) return;
    const valid = new Set(
      contacts.filter((c) => Boolean(c.lastMessageAt || c.lastMessage)).map((c) => c.userId)
    );
    setSelectedConvIds((prev) => {
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [contacts, selectedConvIds.length]);

  useEffect(() => {
    if (selectedUserId && threadData) {
      void queryClient.invalidateQueries({ queryKey: ['cites', 'sms-unread'] });
      void queryClient.invalidateQueries({ queryKey: ['cites', 'sms-contacts'] });
      onUnreadChange?.();
    }
  }, [selectedUserId, threadData, queryClient, onUnreadChange]);

  useEffect(() => {
    if (!msgSelectMode) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, selectedUserId, msgSelectMode]);

  const toggleConvSelection = (userId: number) => {
    setSelectedConvIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const enterConvSelectWith = (userId: number) => {
    setConvSelectMode(true);
    setSelectedConvIds((prev) => (prev.includes(userId) ? prev : [...prev, userId]));
  };

  const exitConvSelectMode = () => {
    setConvSelectMode(false);
    setSelectedConvIds([]);
  };

  const toggleSelectAllConvs = () => {
    const allIds = selectableContacts.map((c) => c.userId);
    if (allIds.length > 0 && allIds.every((id) => selectedConvIds.includes(id))) {
      setSelectedConvIds([]);
    } else {
      setSelectedConvIds(allIds);
    }
  };

  const toggleMsgSelection = (msgId: number) => {
    setSelectedMsgIds((prev) =>
      prev.includes(msgId) ? prev.filter((id) => id !== msgId) : [...prev, msgId]
    );
  };

  const enterMsgSelectWith = (msgId: number) => {
    setMsgSelectMode(true);
    setSelectedMsgIds((prev) => (prev.includes(msgId) ? prev : [...prev, msgId]));
  };

  const exitMsgSelectMode = () => {
    setMsgSelectMode(false);
    setSelectedMsgIds([]);
  };

  const toggleSelectAllMsgs = () => {
    const allIds = messages.map((m) => m.id);
    if (allIds.length > 0 && allIds.every((id) => selectedMsgIds.includes(id))) {
      setSelectedMsgIds([]);
    } else {
      setSelectedMsgIds(allIds);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const content = draft.trim();
    if (!selectedUserId || !content || sending) return;
    setSending(true);
    try {
      const res = await citesFetch('/api/cites/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipientId: selectedUserId, content }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || "Impossible d'envoyer le message.");
        return;
      }
      setDraft('');
      void queryClient.invalidateQueries({ queryKey: ['cites', 'sms-thread', myUserId, selectedUserId] });
      void queryClient.invalidateQueries({ queryKey: ['cites', 'sms-contacts'] });
      void queryClient.invalidateQueries({ queryKey: ['cites', 'sms-unread'] });
      onUnreadChange?.();
    } catch {
      toast.error('Erreur réseau.');
    } finally {
      setSending(false);
    }
  };

  const handleConfirmDeleteMessages = async () => {
    if (!confirmDeleteMsgs || confirmDeleteMsgs.length === 0 || deleting) return;
    setDeleting(true);
    try {
      const messageIds = confirmDeleteMsgs.map((m) => m.id);
      const res = await citesFetch('/api/cites/messages/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageIds }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.message || 'Impossible de supprimer les messages sélectionnés.');
        return;
      }
      const count = messageIds.length;
      setConfirmDeleteMsgs(null);
      exitMsgSelectMode();
      toast.success(count > 1 ? `${count} messages supprimés.` : 'Message supprimé.');
      void queryClient.invalidateQueries({ queryKey: ['cites', 'sms-thread', myUserId, selectedUserId] });
      void queryClient.invalidateQueries({ queryKey: ['cites', 'sms-contacts'] });
      void queryClient.invalidateQueries({ queryKey: ['cites', 'sms-unread'] });
      onUnreadChange?.();
    } catch {
      toast.error('Erreur réseau.');
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmDeleteConversations = async () => {
    if (!confirmDeleteConvs || confirmDeleteConvs.length === 0 || deleting) return;
    setDeleting(true);
    try {
      const userIds = confirmDeleteConvs.map((c) => c.userId);
      const res = await citesFetch('/api/cites/messages/threads/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userIds }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.message || 'Impossible de supprimer les conversations sélectionnées.');
        return;
      }
      const count = userIds.length;
      setConfirmDeleteConvs(null);
      exitConvSelectMode();
      if (selectedUserId && userIds.includes(selectedUserId)) {
        setSelectedUserId(null);
      }
      toast.success(count > 1 ? `${count} conversations supprimées.` : 'Conversation supprimée.');
      for (const uid of userIds) {
        void queryClient.invalidateQueries({ queryKey: ['cites', 'sms-thread', myUserId, uid] });
      }
      void queryClient.invalidateQueries({ queryKey: ['cites', 'sms-contacts'] });
      void queryClient.invalidateQueries({ queryKey: ['cites', 'sms-unread'] });
      onUnreadChange?.();
    } catch {
      toast.error('Erreur réseau.');
    } finally {
      setDeleting(false);
    }
  };

  const allConvsSelected =
    selectableContacts.length > 0 &&
    selectableContacts.every((c) => selectedConvIds.includes(c.userId));
  const allMsgsSelected =
    messages.length > 0 && messages.every((m) => selectedMsgIds.includes(m.id));

  return (
    <div className="w-full max-w-full flex-1 min-h-0 flex flex-col md:block -mx-0 md:rounded-xl md:border md:border-slate-200 md:bg-white md:shadow-sm md:overflow-hidden">
      <div className="flex-1 min-h-0 flex flex-col md:grid md:grid-cols-[320px_1fr] md:h-[min(70dvh,640px)] md:min-h-[460px]">
        {/* Colonne gauche : liste des contacts (edge-to-edge moderne sur mobile) */}
        <div
          className={`flex flex-col md:border-r md:border-slate-200 bg-white min-h-0 -mx-3 -mt-2.5 md:m-0 ${
            selectedUserId
              ? 'hidden md:flex'
              : 'flex flex-1 min-h-0 md:min-h-0'
          }`}
        >
          {convSelectMode ? (
            <div className="px-3 py-2.5 bg-teal-900 text-white border-b border-teal-800 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={exitConvSelectMode}
                  className="h-8 w-8 p-0 rounded-full text-white hover:bg-white/15 shrink-0"
                  aria-label="Annuler la sélection"
                >
                  <X className="w-4 h-4" />
                </Button>
                <span className="text-sm font-semibold truncate tabular-nums">
                  {selectedConvIds.length} sélectionné{selectedConvIds.length > 1 ? 's' : ''}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={toggleSelectAllConvs}
                  className="h-8 px-2.5 text-xs text-teal-100 hover:text-white hover:bg-white/15 whitespace-nowrap shrink-0"
                >
                  {allConvsSelected ? 'Aucun' : 'Tout'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={selectedConvIds.length === 0}
                  onClick={() => {
                    const targets = contacts.filter((c) => selectedConvIds.includes(c.userId));
                    if (targets.length > 0) setConfirmDeleteConvs(targets);
                  }}
                  className="h-8 px-2.5 text-xs bg-red-600 hover:bg-red-700 text-white whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5 mr-1" />
                  Supprimer
                </Button>
              </div>
            </div>
          ) : (
            <div className="px-4 pt-3.5 pb-3 md:p-3 border-b border-slate-100 md:bg-slate-50 space-y-2.5 shrink-0 bg-white">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-base md:text-sm font-bold md:font-semibold text-slate-900 min-w-0">
                  <MessageSquare className="w-4 h-4 text-teal-700 shrink-0 hidden md:block" />
                  <span className="truncate">Messages</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {selectableContacts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setConvSelectMode(true);
                        setSelectedConvIds([]);
                      }}
                      className="text-xs font-medium text-teal-700 hover:text-teal-900 hover:bg-teal-50 px-2.5 py-1 rounded-full transition-colors whitespace-nowrap shrink-0"
                    >
                      Sélectionner
                    </button>
                  )}
                  <span className="text-[11px] text-slate-400 md:hidden whitespace-nowrap">
                    {filteredContacts.length} contact{filteredContacts.length > 1 ? 's' : ''}
                  </span>
                </div>
              </div>
              <div className="relative">
                <Search className="w-4 h-4 md:w-3.5 md:h-3.5 text-slate-400 absolute left-3 md:left-2.5 top-1/2 -translate-y-1/2" />
                <Input
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Rechercher un contact..."
                  className="pl-9 md:pl-8 h-10 md:h-8 text-sm md:text-xs rounded-full md:rounded-md bg-slate-100/90 md:bg-white border-0 md:border md:border-slate-200 focus-visible:ring-teal-600/30"
                />
              </div>
            </div>
          )}

          <CitesMobileScrollArea
            className="bg-white"
            contentClassName="pb-6 md:pb-2"
            itemCount={contactsLoading ? 0 : filteredContacts.length}
            endLabel={`Fin des contacts (${filteredContacts.length})`}
          >
            {contactsLoading ? (
              <div className="p-8 text-center text-xs text-slate-500">Chargement des contacts...</div>
            ) : filteredContacts.length === 0 ? (
              <div className="p-10 text-center space-y-2 text-slate-500">
                <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto">
                  <MessageSquare className="w-5 h-5 text-slate-400" />
                </div>
                <p className="text-sm font-medium text-slate-700">Aucun contact trouvé</p>
                <p className="text-xs text-slate-400">Vos échanges avec la DEFCCS apparaîtront ici.</p>
              </div>
            ) : (
              filteredContacts.map((c) => {
                const isActive = c.userId === selectedUserId;
                const hasHistory = Boolean(c.lastMessageAt || c.lastMessage);
                const isChecked = selectedConvIds.includes(c.userId);
                return (
                  <div
                    key={c.userId}
                    className={`flex items-center transition-colors select-none ${
                      isChecked
                        ? 'bg-teal-50/90'
                        : isActive && !convSelectMode
                          ? 'bg-teal-50/80'
                          : 'active:bg-slate-100 hover:bg-slate-50'
                    } ${convSelectMode && !hasHistory ? 'opacity-45' : ''}`}
                    onPointerDown={(e) => {
                      if (!hasHistory || convSelectMode) return;
                      handlePointerDown(e, () => enterConvSelectWith(c.userId));
                    }}
                    onPointerMove={handlePointerMove}
                    onPointerUp={cancelLongPress}
                    onPointerCancel={cancelLongPress}
                    onPointerLeave={cancelLongPress}
                    onContextMenu={(e) => {
                      if (!hasHistory) return;
                      e.preventDefault();
                      if (convSelectMode) {
                        toggleConvSelection(c.userId);
                      } else {
                        enterConvSelectWith(c.userId);
                      }
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (isClickSuppressed()) return;
                        if (convSelectMode) {
                          if (hasHistory) toggleConvSelection(c.userId);
                          return;
                        }
                        setSelectedUserId(c.userId);
                      }}
                      className="flex-1 min-w-0 text-left px-4 md:px-3 py-3 md:py-2.5 flex items-center gap-3 select-none"
                    >
                      {convSelectMode && (
                        <span
                          className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-colors border ${
                            !hasHistory
                              ? 'border-slate-200 bg-slate-50'
                              : isChecked
                                ? 'bg-teal-700 border-teal-700 text-white'
                                : 'border-slate-300 bg-white'
                          }`}
                        >
                          {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                      )}
                      <div className="w-12 h-12 md:w-9 md:h-9 rounded-full bg-gradient-to-br from-teal-700 to-emerald-600 text-white font-semibold text-sm md:text-xs flex items-center justify-center shrink-0 shadow-xs">
                        {getInitials(c.fullName)}
                      </div>
                      <div className="flex-1 min-w-0 border-b border-slate-100 pb-3 -mb-3 md:border-0 md:pb-0 md:mb-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[15px] md:text-sm font-semibold md:font-medium text-slate-900 truncate">
                            {c.fullName}
                          </span>
                          <span
                            className={`text-[11px] md:text-[10px] shrink-0 tabular-nums ${
                              c.unreadCount > 0 ? 'text-emerald-600 font-semibold' : 'text-slate-400'
                            }`}
                          >
                            {formatShortTime(c.lastMessageAt)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span className="text-[13px] md:text-[11px] text-slate-500 truncate">
                            {c.lastMessage || getContactSubtitle(c)}
                          </span>
                          {c.unreadCount > 0 && !convSelectMode && (
                            <Badge className="bg-emerald-600 text-white text-[10px] px-1.5 py-0 h-5 md:h-4 min-w-[20px] md:min-w-[16px] flex items-center justify-center rounded-full shrink-0">
                              {c.unreadCount}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </button>
                  </div>
                );
              })
            )}
          </CitesMobileScrollArea>
        </div>

        {/* Colonne droite : fil de discussion (plein écran façon mobile bancaire / WhatsApp) */}
        <div
          className={`flex flex-col min-h-0 bg-[#efeae2] ${
            selectedUserId
              ? 'fixed inset-0 z-[10005] h-[100dvh] w-screen md:static md:inset-auto md:z-auto md:h-auto md:w-auto flex'
              : 'hidden md:flex'
          }`}
        >
          {!activeContact ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-6 text-slate-500 gap-2">
              <div className="w-12 h-12 rounded-full bg-white shadow-sm flex items-center justify-center">
                <MessageSquare className="w-6 h-6 text-teal-700" />
              </div>
              <p className="text-sm font-medium text-slate-700">Sélectionnez une conversation</p>
              <p className="text-xs text-slate-500 max-w-xs">
                Échangez directement avec les demandeurs et les agents DEFCCS / AIBD autour des dossiers CITES.
              </p>
            </div>
          ) : (
            <>
              {msgSelectMode ? (
                <div
                  className="px-2.5 md:px-3 pb-2.5 pt-2.5 bg-teal-950 text-white border-b border-teal-900 flex items-center justify-between gap-2 shrink-0 shadow-xs"
                  style={{
                    paddingTop: 'max(0.625rem, var(--app-safe-top))',
                    paddingLeft: 'max(0.5rem, var(--app-safe-left))',
                    paddingRight: 'max(0.75rem, var(--app-safe-right))',
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={exitMsgSelectMode}
                      className="h-9 w-9 p-0 rounded-full text-white hover:bg-white/15 shrink-0"
                      aria-label="Annuler la sélection"
                    >
                      <X className="w-5 h-5" />
                    </Button>
                    <span className="text-sm font-semibold truncate tabular-nums">
                      {selectedMsgIds.length} sélectionné{selectedMsgIds.length > 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={toggleSelectAllMsgs}
                      className="h-8 px-2.5 text-xs text-teal-100 hover:text-white hover:bg-white/15 whitespace-nowrap shrink-0"
                    >
                      {allMsgsSelected ? 'Aucun' : 'Tout'}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={selectedMsgIds.length === 0}
                      onClick={() => {
                        const targets = messages.filter((m) => selectedMsgIds.includes(m.id));
                        if (targets.length > 0) setConfirmDeleteMsgs(targets);
                      }}
                      className="h-8 px-3 text-xs bg-red-600 hover:bg-red-700 text-white whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                      Supprimer
                    </Button>
                  </div>
                </div>
              ) : (
                <div
                  className="px-2.5 md:px-3 pb-2.5 pt-2.5 bg-teal-900 text-white md:bg-white md:text-slate-900 border-b border-teal-800 md:border-slate-200 flex items-center gap-2 shrink-0 shadow-xs md:shadow-none"
                  style={{
                    paddingTop: 'max(0.625rem, var(--app-safe-top))',
                    paddingLeft: 'max(0.5rem, var(--app-safe-left))',
                    paddingRight: 'max(0.75rem, var(--app-safe-right))',
                  }}
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedUserId(null)}
                    className="md:hidden h-9 w-9 p-0 rounded-full text-white hover:bg-white/15 shrink-0"
                    aria-label="Retour aux contacts"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </Button>
                  <div className="w-9 h-9 md:w-8 md:h-8 rounded-full bg-emerald-500/30 md:bg-teal-100 text-white md:text-teal-800 font-semibold text-xs flex items-center justify-center shrink-0">
                    {getInitials(activeContact.fullName)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold md:font-medium truncate">
                      {activeContact.fullName}
                    </div>
                    <div className="text-[11px] text-teal-100/85 md:text-slate-500 truncate">
                      {getContactSubtitle(activeContact)}
                    </div>
                  </div>
                  {messages.length > 0 && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-9 w-9 p-0 rounded-full text-white/90 hover:bg-white/15 md:text-slate-500 md:hover:text-slate-800 md:hover:bg-slate-100 shrink-0"
                          aria-label="Options de la conversation"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="z-[10020] w-52 rounded-xl shadow-lg">
                        <DropdownMenuItem
                          onClick={() => {
                            setMsgSelectMode(true);
                            setSelectedMsgIds([]);
                          }}
                          className="gap-2 text-xs py-2 cursor-pointer"
                        >
                          <CheckSquare className="w-3.5 h-3.5 text-teal-700" />
                          <span>Sélectionner des messages</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => setConfirmDeleteConvs([activeContact])}
                          className="gap-2 text-xs py-2 text-red-600 focus:text-red-700 focus:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Supprimer la conversation</span>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              )}

              <div
                className="flex-1 overflow-y-auto px-3 py-3 sm:p-4 space-y-2"
                style={{
                  paddingLeft: 'max(0.75rem, var(--app-safe-left))',
                  paddingRight: 'max(0.75rem, var(--app-safe-right))',
                }}
              >
                {threadLoading ? (
                  <div className="text-center text-xs text-slate-500 py-8">Chargement des messages...</div>
                ) : messages.length === 0 ? (
                  <div className="text-center text-xs text-slate-500 py-10 px-4">
                    <span className="inline-block rounded-xl bg-white/85 px-3 py-2 shadow-xs">
                      Aucun message pour le moment. Envoyez votre premier message ci-dessous.
                    </span>
                  </div>
                ) : (
                  messages.map((m) => {
                    const isMine = m.senderId === myUserId;
                    const isSelected = selectedMsgIds.includes(m.id);
                    return (
                      <div
                        key={m.id}
                        onClick={() => {
                          if (!msgSelectMode || isClickSuppressed()) return;
                          toggleMsgSelection(m.id);
                        }}
                        className={`flex items-center gap-2 rounded-xl px-1 py-0.5 transition-colors ${
                          msgSelectMode ? 'cursor-pointer' : ''
                        } ${isSelected ? 'bg-teal-600/15' : ''}`}
                      >
                        {msgSelectMode && (
                          <span
                            className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-colors border ${
                              isSelected
                                ? 'bg-teal-700 border-teal-700 text-white'
                                : 'border-slate-400/80 bg-white/90'
                            }`}
                          >
                            {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                          </span>
                        )}
                        <div className={`flex-1 min-w-0 flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                          <div
                            onPointerDown={(e) => {
                              if (msgSelectMode) return;
                              handlePointerDown(e, () => enterMsgSelectWith(m.id));
                            }}
                            onPointerMove={handlePointerMove}
                            onPointerUp={cancelLongPress}
                            onPointerCancel={cancelLongPress}
                            onPointerLeave={cancelLongPress}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              if (msgSelectMode) {
                                toggleMsgSelection(m.id);
                              } else {
                                enterMsgSelectWith(m.id);
                              }
                            }}
                            className={`max-w-[85%] sm:max-w-[72%] rounded-2xl px-3.5 py-2 text-[13px] sm:text-sm shadow-xs break-words select-none transition-all ${
                              isMine
                                ? 'bg-[#d9fdd3] text-slate-900 border border-emerald-200/70 rounded-br-sm'
                                : 'bg-white text-slate-900 border border-slate-200/80 rounded-bl-sm'
                            } ${isSelected ? 'ring-2 ring-teal-700/70' : 'active:scale-[0.98]'}`}
                          >
                            <p className="whitespace-pre-wrap font-normal leading-relaxed">{m.content}</p>
                            {m.deletedByPeer && (
                              <div
                                className="mt-1.5 pt-1 border-t border-red-200/80 text-[11px] font-semibold text-red-600 leading-tight"
                                title={
                                  m.deletedByPeerAt
                                    ? `Message supprimé par l'utilisateur le ${formatMessageTime(m.deletedByPeerAt)}`
                                    : "Message supprimé par l'utilisateur"
                                }
                              >
                                Message supprimé
                              </div>
                            )}
                            <div className="mt-0.5 text-[10px] text-slate-500 text-right tabular-nums">
                              {formatMessageTime(m.createdAt)}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>

              <form
                onSubmit={handleSend}
                className="px-2.5 pt-2 pb-2 bg-[#f0f2f5] md:bg-white border-t border-slate-200 flex items-center gap-2 shrink-0"
                style={{
                  paddingBottom: 'max(0.5rem, var(--app-safe-bottom))',
                  paddingLeft: 'max(0.625rem, var(--app-safe-left))',
                  paddingRight: 'max(0.625rem, var(--app-safe-right))',
                }}
              >
                <Input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Écrire un message..."
                  maxLength={2000}
                  disabled={msgSelectMode}
                  className="flex-1 h-10 md:h-9 text-sm bg-white md:bg-slate-50 rounded-full md:rounded-md px-4 md:px-3 border-slate-200"
                />
                <Button
                  type="submit"
                  disabled={!draft.trim() || sending || msgSelectMode}
                  className="bg-teal-800 hover:bg-teal-900 text-white h-10 w-10 p-0 md:h-9 md:w-auto md:px-3 rounded-full md:rounded-md text-xs whitespace-nowrap shrink-0"
                  aria-label="Envoyer"
                >
                  <Send className="w-4 h-4 md:w-3.5 md:h-3.5 md:mr-1.5" />
                  <span className="hidden md:inline">Envoyer</span>
                </Button>
              </form>
            </>
          )}
        </div>
      </div>

      {/* Confirmation suppression individuelle ou groupée de messages */}
      <Dialog open={Boolean(confirmDeleteMsgs)} onOpenChange={(o) => !o && setConfirmDeleteMsgs(null)}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-sm rounded-2xl">
          <DialogHeader className="text-left">
            <DialogTitle className="text-base">
              {confirmDeleteMsgs && confirmDeleteMsgs.length > 1
                ? `Supprimer ${confirmDeleteMsgs.length} messages ?`
                : 'Supprimer ce message ?'}
            </DialogTitle>
            <DialogDescription className="text-xs break-words">
              {confirmDeleteMsgs && confirmDeleteMsgs.length === 1 && confirmDeleteMsgs[0]?.content
                ? `« ${confirmDeleteMsgs[0].content.slice(0, 120)}${confirmDeleteMsgs[0].content.length > 120 ? '...' : ''} » sera retiré de votre messagerie.`
                : 'Les messages sélectionnés seront retirés de votre messagerie.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-row gap-2 justify-end pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={deleting}
              onClick={() => setConfirmDeleteMsgs(null)}
              className="whitespace-nowrap"
            >
              Annuler
            </Button>
            <Button
              type="button"
              disabled={deleting}
              onClick={handleConfirmDeleteMessages}
              className="bg-red-600 hover:bg-red-700 text-white whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5 mr-1.5" />
              {deleting ? 'Suppression...' : 'Supprimer'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmation suppression individuelle ou groupée de conversations */}
      <Dialog
        open={Boolean(confirmDeleteConvs)}
        onOpenChange={(o) => !o && setConfirmDeleteConvs(null)}
      >
        <DialogContent className="w-[calc(100vw-2rem)] max-w-sm rounded-2xl">
          <DialogHeader className="text-left">
            <DialogTitle className="text-base">
              {confirmDeleteConvs && confirmDeleteConvs.length > 1
                ? `Supprimer ${confirmDeleteConvs.length} conversations ?`
                : 'Supprimer cette conversation ?'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {confirmDeleteConvs && confirmDeleteConvs.length === 1 ? (
                <>
                  Tous les messages échangés avec{' '}
                  <strong>{confirmDeleteConvs[0]?.fullName || 'ce contact'}</strong> seront retirés de
                  votre messagerie.
                </>
              ) : (
                <>
                  Tous les messages des <strong>{confirmDeleteConvs?.length || 0} conversations</strong>{' '}
                  sélectionnées seront retirés de votre messagerie.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-row gap-2 justify-end pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={deleting}
              onClick={() => setConfirmDeleteConvs(null)}
              className="whitespace-nowrap"
            >
              Annuler
            </Button>
            <Button
              type="button"
              disabled={deleting}
              onClick={handleConfirmDeleteConversations}
              className="bg-red-600 hover:bg-red-700 text-white whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5 mr-1.5" />
              {deleting ? 'Suppression...' : 'Supprimer'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
