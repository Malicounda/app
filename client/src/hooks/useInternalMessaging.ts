import { apiRequest } from "@/lib/queryClient";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import { dismissSystemNotification } from "./use-notifications";
import { createOfflineMessage, queueOfflineDeleteMessage, queueOfflineMarkMessageRead, cancelPendingMessage } from "@/lib/offlineCrud";
import { DatabaseManager } from "@/lib/pwaUtils";
import { useAuth } from "@/contexts/AuthContext";
import { buildMessageAttachmentUrl, precacheMessageAttachmentBlob } from "@/lib/messageAttachments";

export interface InternalMessagingTarget {
  role: string;
  region?: string;
}

export interface SendInternalMessageParams {
  recipientIdentifier: string;
  content: string;
  subject?: string;
  attachment?: File | null;
}

export interface SendInternalGroupMessageParams {
  targets: InternalMessagingTarget[];
  content: string;
  subject?: string;
  attachment?: File | null;
}

interface UseInternalMessagingOptions {
  autoLoad?: boolean;
  domaineId?: number | "null";
}

export interface InternalMessageRecord {
  id: number;
  createdAt?: string;
  created_at?: string;
  isGroupMessage?: boolean;
  [key: string]: unknown;
}

const sortMessagesByDate = (messages: InternalMessageRecord[]) =>
  messages
    .slice()
    .sort((a, b) => {
      const dateA = a.createdAt || (typeof a.created_at === "string" ? a.created_at : undefined);
      const dateB = b.createdAt || (typeof b.created_at === "string" ? b.created_at : undefined);
      const timeA = dateA ? new Date(dateA).getTime() : 0;
      const timeB = dateB ? new Date(dateB).getTime() : 0;
      return timeB - timeA;
    });

const extractErrorMessage = async (response: Response) => {
  try {
    const data = await response.json();
    if (data?.message) return data.message as string;
  } catch (err) {
    if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', err);
    // Ignore JSON parsing errors
  }
  return "Une erreur est survenue lors du traitement de la demande.";
};

// ── Cache strictement isolé par utilisateur (évite les messages fantômes inter-comptes et le rechargement entre onglets) ──
const memoryMessageCache = new Map<string, InternalMessageRecord[]>();
const hydratedCacheKeys = new Set<string>();

// Purger une seule fois les anciennes clés globales non isolées par userId (source des messages fantômes)
try {
  if (typeof localStorage !== "undefined") {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith("msg_cache_inbox_") || k.startsWith("msg_cache_sent_"))) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  }
} catch {
  // Ignorer en mode restreint
}

const getCacheKey = (userId: number | null, type: "inbox" | "sent", domaineId?: number | "null"): string | null =>
  userId ? `msg_cache_u${userId}_${type}_${domaineId ?? "all"}` : null;

const loadFromCache = (userId: number | null, type: "inbox" | "sent", domaineId?: number | "null"): InternalMessageRecord[] => {
  const key = getCacheKey(userId, type, domaineId);
  if (!key) return [];
  const inMem = memoryMessageCache.get(key);
  if (inMem) return inMem;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as InternalMessageRecord[];
    if (Array.isArray(parsed)) {
      memoryMessageCache.set(key, parsed);
      return parsed;
    }
    return [];
  } catch (e) {
    if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
    return [];
  }
};

const saveToCache = (userId: number | null, type: "inbox" | "sent", domaineId: number | "null" | undefined, data: InternalMessageRecord[]) => {
  const key = getCacheKey(userId, type, domaineId);
  if (!key) return;
  memoryMessageCache.set(key, data);
  hydratedCacheKeys.add(key);
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (e) {
    if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
    // Ignore quota errors
  }
};
// ─────────────────────────────────────────────────────────────────────────────
async function loadPendingMessagesFromDb(domaineId?: number | "null", userId?: number | null): Promise<InternalMessageRecord[]> {
  if (!userId) return [];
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
          const messageTasks = tasks.filter((t: any) => t.action === 'CREATE_MESSAGE');
          const records = messageTasks.map((t: any) => {
            const payload = t.payload || {};
            // Isolation stricte par utilisateur : ne jamais afficher les messages en attente d'un autre compte
            const taskSenderId = Number(payload.senderId);
            if (!Number.isFinite(taskSenderId) || taskSenderId !== userId) {
              return null;
            }
            // Filtrer par domaineId
            if (domaineId !== undefined) {
              const taskDomaine = payload.domaineId;
              if (String(taskDomaine) !== String(domaineId)) {
                return null;
              }
            }
            return {
              id: t.entityId || t.id,
              content: payload.content || '',
              subject: payload.subject || 'Message',
              createdAt: new Date(t.createdAt).toISOString(),
              isPending: true,
              recipientIdentifier: payload.recipient,
              isGroupMessage: payload.isGroupMessage === true || !!payload.targetRole,
              targetRole: payload.targetRole,
              targetRegion: payload.targetRegion,
              attachmentPath: payload.offlineAttachment ? payload.offlineAttachment.attachId : undefined,
              attachmentName: payload.offlineAttachment ? payload.offlineAttachment.fileName : undefined,
              attachmentMime: payload.offlineAttachment ? payload.offlineAttachment.fileMime : undefined,
              attachmentSize: payload.offlineAttachment ? payload.offlineAttachment.fileSize : undefined,
            } as any;
          }).filter(Boolean) as InternalMessageRecord[];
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

async function loadPendingDeletedMessageIds(): Promise<(string | number)[]> {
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
          const deleteMsgTasks = tasks.filter((t: any) => t.action === 'DELETE_MESSAGE');
          const ids = deleteMsgTasks.map((t: any) => t.payload?.messageId || t.entityId).filter(Boolean);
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
// ─────────────────────────────────────────────────────────────────────────────

export function useInternalMessaging(options: UseInternalMessagingOptions = {}) {
  const { autoLoad = true, domaineId } = options;
  const queryClient = useQueryClient();
  const { isAuthenticated, user } = useAuth();
  const currentUserId = user?.id ? Number(user.id) : null;
  const activeUserIdRef = useRef<number | null>(currentUserId);
  activeUserIdRef.current = currentUserId;

  // Initialiser depuis le cache isolé de l'utilisateur courant (0 ms sans flash ni fuite inter-comptes)
  const [inbox, setInbox] = useState<InternalMessageRecord[]>(() =>
    loadFromCache(currentUserId, "inbox", domaineId)
  );
  const [sent, setSent] = useState<InternalMessageRecord[]>(() =>
    loadFromCache(currentUserId, "sent", domaineId)
  );
  const [loadingInbox, setLoadingInbox] = useState(false);
  const [loadingSent, setLoadingSent] = useState(false);
  const [sending, setSending] = useState(false);

  // Resynchroniser immédiatement si le compte connecté ou le domaine change (zéro message fantôme)
  useEffect(() => {
    setInbox(loadFromCache(currentUserId, "inbox", domaineId));
    setSent(loadFromCache(currentUserId, "sent", domaineId));
  }, [currentUserId, domaineId]);

  const fetchInbox = useCallback(async () => {
    if (!isAuthenticated || !currentUserId) return [];
    const reqUserId = currentUserId;
    const cacheKey = getCacheKey(reqUserId, "inbox", domaineId);
    const hasHydrated = cacheKey ? hydratedCacheKeys.has(cacheKey) : false;
    if (!hasHydrated) setLoadingInbox(true);
    try {
      const queryParams = domaineId ? `?domaineId=${domaineId}` : "";
      const [individualRes, groupRes] = await Promise.all([
        authenticatedFetch(`/api/messages/inbox${queryParams}`),
        authenticatedFetch(`/api/messages/group/inbox${queryParams}`),
      ]);

      if (activeUserIdRef.current !== reqUserId) return [];

      if (!individualRes.ok) {
        throw new Error(await extractErrorMessage(individualRes));
      }
      if (!groupRes.ok) {
        throw new Error(await extractErrorMessage(groupRes));
      }

      const [individualData, groupData] = await Promise.all([
        individualRes.json(),
        groupRes.json(),
      ]);

      if (activeUserIdRef.current !== reqUserId) return [];

      const normalizeGroup = (Array.isArray(groupData) ? groupData : []).map((message) => ({
        ...message,
        isGroupMessage: true,
      })) as InternalMessageRecord[];

      const normalizeIndividual = (Array.isArray(individualData) ? individualData : []).map((message) => ({
        ...message,
        isGroupMessage: message?.isGroupMessage === true,
      })) as InternalMessageRecord[];

      const merged: InternalMessageRecord[] = [...normalizeIndividual, ...normalizeGroup];
      const deletedIds = await loadPendingDeletedMessageIds();
      if (activeUserIdRef.current !== reqUserId) return [];
      const deletedIdsStr = deletedIds.map(String);
      const filtered = merged.filter(m => !deletedIdsStr.includes(String(m.id)));
      const sorted = sortMessagesByDate(filtered);
      setInbox(sorted);
      saveToCache(reqUserId, "inbox", domaineId, sorted);
      return filtered;
    } catch (err) {
      console.warn("[useInternalMessaging] fetchInbox failed, keeping cached data:", err);
      throw err;
    } finally {
      if (activeUserIdRef.current === reqUserId) setLoadingInbox(false);
    }
  }, [domaineId, isAuthenticated, currentUserId]);

  const fetchSent = useCallback(async () => {
    if (!isAuthenticated || !currentUserId) return [];
    const reqUserId = currentUserId;
    const cacheKey = getCacheKey(reqUserId, "sent", domaineId);
    const hasHydrated = cacheKey ? hydratedCacheKeys.has(cacheKey) : false;
    if (!hasHydrated) setLoadingSent(true);
    try {
      const queryParams = domaineId ? `?domaineId=${domaineId}` : "";
      const response = await authenticatedFetch(`/api/messages/sent${queryParams}`);
      if (activeUserIdRef.current !== reqUserId) return [];

      let list: InternalMessageRecord[] = [];
      if (response.ok) {
        const data = await response.json();
        list = (Array.isArray(data) ? data : []).map((message) => ({
          ...message,
          isGroupMessage: message?.isGroupMessage === true,
        }));
      } else {
        list = loadFromCache(reqUserId, "sent", domaineId);
      }

      if (activeUserIdRef.current !== reqUserId) return [];

      // Charger uniquement les messages en attente appartenant à l'utilisateur courant
      const pendingList = await loadPendingMessagesFromDb(domaineId, reqUserId);
      if (activeUserIdRef.current !== reqUserId) return [];
      const uniquePending = pendingList.filter(p => {
        const alreadySynced = list.some(m => {
          const sameContent = String(m.content || '').trim() === String(p.content || '').trim();
          const sameIsGroup = Boolean(m.isGroupMessage) === Boolean(p.isGroupMessage);
          
          let sameRecipient = false;
          if (sameIsGroup) {
            sameRecipient = m.targetRole === p.targetRole && m.targetRegion === p.targetRegion;
          } else {
            sameRecipient = 
              m.recipientIdentifier === p.recipientIdentifier || 
              String((m.recipient as any)?.id) === String(p.recipientIdentifier) ||
              String(m.recipientId) === String(p.recipientIdentifier);
          }
          
          const timeA = new Date(m.createdAt || m.created_at || 0).getTime();
          const timeB = new Date(p.createdAt || 0).getTime();
          const timeDiff = Math.abs(timeA - timeB) < 60000;
          
          return sameContent && sameIsGroup && sameRecipient && timeDiff;
        });
        return !alreadySynced;
      });

      const combined = [...uniquePending, ...list];
      const deletedIds = await loadPendingDeletedMessageIds();
      if (activeUserIdRef.current !== reqUserId) return [];
      const deletedIdsStr = deletedIds.map(String);
      const filtered = combined.filter(m => !deletedIdsStr.includes(String(m.id)));
      const sorted = sortMessagesByDate(filtered);
      setSent(sorted);
      saveToCache(reqUserId, "sent", domaineId, sorted);
      return sorted;
    } catch (err) {
      console.warn("[useInternalMessaging] fetchSent failed, keeping cached data:", err);
      try {
        const cached = loadFromCache(reqUserId, "sent", domaineId);
        const pendingList = await loadPendingMessagesFromDb(domaineId, reqUserId);
        if (activeUserIdRef.current !== reqUserId) return [];
        const uniquePending = pendingList.filter(p => {
          const alreadySynced = cached.some(m => {
            const sameContent = String(m.content || '').trim() === String(p.content || '').trim();
            const sameIsGroup = Boolean(m.isGroupMessage) === Boolean(p.isGroupMessage);
            
            let sameRecipient = false;
            if (sameIsGroup) {
              sameRecipient = m.targetRole === p.targetRole && m.targetRegion === p.targetRegion;
            } else {
              sameRecipient = 
                m.recipientIdentifier === p.recipientIdentifier || 
                String((m.recipient as any)?.id) === String(p.recipientIdentifier) ||
                String(m.recipientId) === String(p.recipientIdentifier);
            }
            
            const timeA = new Date(m.createdAt || m.created_at || 0).getTime();
            const timeB = new Date(p.createdAt || 0).getTime();
            const timeDiff = Math.abs(timeA - timeB) < 60000;
            
            return sameContent && sameIsGroup && sameRecipient && timeDiff;
          });
          return !alreadySynced;
        });
        const combined = [...uniquePending, ...cached];
        const deletedIds = await loadPendingDeletedMessageIds();
        if (activeUserIdRef.current !== reqUserId) return [];
        const deletedIdsStr = deletedIds.map(String);
        const filtered = combined.filter(m => !deletedIdsStr.includes(String(m.id)));
        const sorted = sortMessagesByDate(filtered);
        setSent(sorted);
      } catch (cacheErr) {
        if (import.meta.env.DEV) console.warn('[useInternalMessaging] failed to merge cache with pending', cacheErr);
      }
      throw err;
    } finally {
      if (activeUserIdRef.current === reqUserId) setLoadingSent(false);
    }
  }, [domaineId, isAuthenticated, currentUserId]);

  const refreshAll = useCallback(async () => {
    await Promise.allSettled([fetchInbox(), fetchSent()]);
  }, [fetchInbox, fetchSent]);

  useEffect(() => {
    if (autoLoad && isAuthenticated) {
      void refreshAll();
      // Polling de secours réduit (45s) et suspendu en arrière-plan :
      // le temps réel immédiat est déjà assuré par Socket.IO via l'événement 'messaging-refresh-all'.
      const FALLBACK_POLL_MS = 45_000;
      const interval = setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        void refreshAll();
      }, FALLBACK_POLL_MS);

      const handleVisibilityChange = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
          void refreshAll();
        }
      };
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', handleVisibilityChange);
      }

      return () => {
        clearInterval(interval);
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', handleVisibilityChange);
        }
      };
    }
  }, [autoLoad, refreshAll, isAuthenticated]);

  useEffect(() => {
    const handleRefreshAll = () => {
      console.log("[useInternalMessaging] Refreshing message list due to custom refresh event");
      void refreshAll();
    };

    window.addEventListener('messaging-refresh-all', handleRefreshAll);
    return () => {
      window.removeEventListener('messaging-refresh-all', handleRefreshAll);
    };
  }, [refreshAll]);

  useEffect(() => {
    const handleSyncFinished = () => {
      console.log("[useInternalMessaging] Sync finished, refreshing message list");
      void refreshAll();
    };

    window.addEventListener('sync-finished', handleSyncFinished);
    return () => {
      window.removeEventListener('sync-finished', handleSyncFinished);
    };
  }, [refreshAll]);

  const sendIndividual = useCallback(
    async ({ recipientIdentifier, content, subject = "Message", attachment }: SendInternalMessageParams) => {
      setSending(true);
      try {
        const finalContent = content.trim() || (attachment ? "[Pièce jointe]" : "");
        const formData = new FormData();
        formData.append("recipient", recipientIdentifier);
        formData.append("subject", subject);
        formData.append("content", finalContent);
        if (attachment) {
          formData.append("attachment", attachment, attachment.name);
        }
        if (domaineId) {
          formData.append("domaineId", String(domaineId));
        }

        let isOffline = !navigator.onLine;
        let data: any = null;

        if (!isOffline) {
          try {
            const response = await authenticatedFetch("/api/messages/", {
              method: "POST",
              body: formData,
            });
            if (!response.ok) {
              throw new Error(await extractErrorMessage(response));
            }
            data = await response.json();
          } catch (err: any) {
            const msg = String(err?.message || '').toLowerCase();
            const isServerDown = err?.status === 502 || err?.status === 503 || err?.status === 504;
            if (msg.includes('fetch') || msg.includes('network') || msg.includes('survenue') || msg.includes('serveur') || isServerDown) {
              isOffline = true;
            } else {
              throw err;
            }
          }
        }

        const tempMsgId = Date.now() + Math.floor(Math.random() * 1000);
        let created: InternalMessageRecord[];
        if (isOffline) {
          await createOfflineMessage(
            { recipient: recipientIdentifier, subject, content: finalContent, domaineId: domaineId ? String(domaineId) : undefined, senderId: currentUserId },
            attachment ? [attachment] : [],
            tempMsgId
          );
          data = { offlineQueued: true };
        }

        if (data.offlineQueued) {
          const tempMsg: InternalMessageRecord = {
            id: tempMsgId,
            content: finalContent,
            subject,
            createdAt: new Date().toISOString(),
            isPending: true, // Custom flag for offline queue
            recipientIdentifier,
            isGroupMessage: false,
            attachmentPath: attachment ? 'pending_offline' : undefined,
            attachmentName: attachment ? attachment.name : undefined,
            attachmentMime: attachment ? attachment.type : undefined,
            attachmentSize: attachment ? attachment.size : undefined,
          };
          created = [tempMsg];
        } else {
          created = (Array.isArray(data) ? data : [data]).map((message) => ({
            ...message,
            isGroupMessage: message?.isGroupMessage === true,
          })) as InternalMessageRecord[];
          if (attachment) {
            created.forEach((msg) => {
              const msgId = Number(msg?.id);
              if (Number.isFinite(msgId) && msgId > 0) {
                const attUrl = buildMessageAttachmentUrl(msgId, { isGroup: Boolean(msg.isGroupMessage) });
                void precacheMessageAttachmentBlob(attUrl, attachment).catch(() => {});
              }
            });
          }
        }

        setSent((prev) => {
          const updated = sortMessagesByDate([...created, ...prev]);
          saveToCache(currentUserId, "sent", domaineId, updated);
          return updated;
        });

        queryClient.invalidateQueries({ queryKey: ['messages-unread-count'] });
        queryClient.invalidateQueries({ queryKey: ['messages-unread-count-supervisor-home'] });

        return created;
      } catch (err) {
        console.error("[useInternalMessaging] sendIndividual error:", err);
        throw err;
      } finally {
        setSending(false);
      }
    },
    [domaineId, currentUserId, queryClient]
  );

  const editMessage = useCallback(async (messageId: number, newContent: string) => {
    try {
      const response = await authenticatedFetch(`/api/messages/${messageId}/content`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: newContent })
      });
      if (!response.ok) {
        throw new Error(await extractErrorMessage(response));
      }
      const updatedData = await response.json();

      // Update local state for sent messages
      setSent((prev) => {
        const updated = prev.map(m => {
          if (m.id === messageId) {
            const nowStr = new Date().toISOString();
            const rawObj = typeof m.rawMsgObj === 'object' && m.rawMsgObj !== null 
              ? { ...m.rawMsgObj, content: newContent, updatedAt: nowStr } 
              : { content: newContent, updatedAt: nowStr };
            return { ...m, content: newContent, rawMsgObj: rawObj };
          }
          return m;
        });
        saveToCache(currentUserId, "sent", domaineId, updated);
        return updated;
      });

      return updatedData;
    } catch (err) {
      console.error("[useInternalMessaging] editMessage error:", err);
      throw err;
    }
  }, [domaineId, currentUserId]);

  const sendGroup = useCallback(
    async ({ targets, content, subject = "Message", attachment }: SendInternalGroupMessageParams) => {
      if (!targets.length) {
        throw new Error("Aucun groupe sélectionné");
      }
      setSending(true);
      try {
        const finalContent = content.trim() || (attachment ? "[Pièce jointe]" : "");
        const promises = targets.map(async (target) => {
          const formData = new FormData();
          formData.append("subject", subject);
          formData.append("content", finalContent);
          formData.append("targetRole", target.role);
          if (target.region) {
            formData.append("targetRegion", target.region);
          }
          if (attachment) {
            formData.append("attachment", attachment, attachment.name);
          }
          if (domaineId) {
            formData.append("domaineId", String(domaineId));
          }

          let isOffline = !navigator.onLine;
          let data: any = null;

          if (!isOffline) {
            try {
              const response = await authenticatedFetch("/api/messages/group", {
                method: "POST",
                body: formData,
              });
              if (!response.ok) {
                throw new Error(await extractErrorMessage(response));
              }
              data = await response.json();
            } catch (err: any) {
              const msg = String(err?.message || '').toLowerCase();
              const isServerDown = err?.status === 502 || err?.status === 503 || err?.status === 504;
              if (msg.includes('fetch') || msg.includes('network') || msg.includes('survenue') || msg.includes('serveur') || isServerDown) {
                isOffline = true;
              } else {
                throw err;
              }
            }
          }

          const tempMsgId = Date.now() + Math.floor(Math.random() * 1000);
          if (isOffline) {
            await createOfflineMessage(
              { targetRole: target.role, targetRegion: target.region, subject, content: finalContent, domaineId: domaineId ? String(domaineId) : undefined, isGroupMessage: true, senderId: currentUserId },
              attachment ? [attachment] : [],
              tempMsgId
            );
            data = { offlineQueued: true };
          }

          if (data.offlineQueued) {
            return [{
              id: tempMsgId,
              content: finalContent,
              subject,
              createdAt: new Date().toISOString(),
              isPending: true,
              targetRole: target.role,
              targetRegion: target.region,
              isGroupMessage: true,
              attachmentPath: attachment ? 'pending_offline' : undefined,
              attachmentName: attachment ? attachment.name : undefined,
              attachmentMime: attachment ? attachment.type : undefined,
              attachmentSize: attachment ? attachment.size : undefined,
            }] as InternalMessageRecord[];
          }
          const normalizedGroup = (Array.isArray(data) ? data : [data]).map((message) => ({
            ...message,
            isGroupMessage: true,
          })) as InternalMessageRecord[];
          if (attachment) {
            normalizedGroup.forEach((msg) => {
              const msgId = Number(msg?.id);
              if (Number.isFinite(msgId) && msgId > 0) {
                const attUrl = buildMessageAttachmentUrl(msgId, { isGroup: true });
                void precacheMessageAttachmentBlob(attUrl, attachment).catch(() => {});
              }
            });
          }
          return normalizedGroup;
        });
        const responses = await Promise.all(promises);
        const flattened = sortMessagesByDate(responses.flat());
        if (flattened.length) {
          setSent((prev) => {
            const updated = sortMessagesByDate([...flattened, ...prev]);
            saveToCache(currentUserId, "sent", domaineId, updated);
            return updated;
          });
        }

        queryClient.invalidateQueries({ queryKey: ['messages-unread-count'] });
        queryClient.invalidateQueries({ queryKey: ['messages-unread-count-supervisor-home'] });

        return flattened;
      } finally {
        setSending(false);
      }
    },
    [domaineId, currentUserId, queryClient]
  );

  const removeMessageFromState = useCallback((id: number, isGroup: boolean) => {
    setInbox((prev) => {
      const updated = prev.filter((message) => !(message.id === id && Boolean(message.isGroupMessage) === isGroup));
      saveToCache(currentUserId, "inbox", domaineId, updated);
      return updated;
    });
    setSent((prev) => {
      const updated = prev.filter((message) => !(message.id === id && Boolean(message.isGroupMessage) === isGroup));
      saveToCache(currentUserId, "sent", domaineId, updated);
      return updated;
    });
  }, [domaineId, currentUserId]);

  const purgeStaleMessage = useCallback(
    (id: number, isGroup?: boolean) => {
      removeMessageFromState(id, Boolean(isGroup));
    },
    [removeMessageFromState]
  );

  const deleteMessageRecord = useCallback(
    async (message: InternalMessageRecord) => {
      const id = Number(message?.id);
      if (!Number.isFinite(id) || id <= 0) {
        throw new Error("Identifiant de message invalide");
      }

      const isGroup = Boolean(message.isGroupMessage);

      // Tenter d'annuler s'il s'agit d'un message créé hors ligne et non encore synchronisé
      try {
        const cancelled = await cancelPendingMessage(id);
        if (cancelled) {
          console.log(`[deleteMessageRecord] Message temporaire hors ligne ${id} annulé et supprimé.`);
          removeMessageFromState(id, isGroup);
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count'] });
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count-supervisor-home'] });
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count-launcher-badge'] });
          window.dispatchEvent(new CustomEvent('launcher-badge-refresh'));
          return;
        }
      } catch (e) {
        if (import.meta.env.DEV) console.warn('[deleteMessageRecord] Erreur lors de la tentative d\'annulation offline:', e);
      }

      const endpoint = isGroup ? `/api/messages/group/${id}/delete` : `/api/messages/${id}`;
      const method = isGroup ? "PATCH" : "DELETE";

      let deletedOnServer = false;

      try {
        await apiRequest({ url: endpoint, method });
        deletedOnServer = true;
      } catch (err: unknown) {
        if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', err);
        const e = err as { message?: string; status?: number };
        const msg = String(e?.message || '').toLowerCase();
        if (e?.status === 404 || msg.includes('non trouvé')) {
          // Déjà supprimé côté serveur - purger et retourner
          purgeStaleMessage(id, isGroup);
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count'] });
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count-supervisor-home'] });
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count-launcher-badge'] });
          window.dispatchEvent(new CustomEvent('launcher-badge-refresh'));
          return;
        }
        // Détecter les erreurs réseau pour fonctionner hors ligne
        const isNetworkError = !navigator.onLine || 
          (e?.status !== undefined && [500, 502, 503, 504, 0].includes(e.status)) ||
          msg.includes('network') || msg.includes('fetch') || msg.includes('unreachable') || 
          msg.includes('failed') || msg.includes('503') || msg.includes('502') || msg.includes('504') || 
          msg.includes('connecter') || msg.includes('connexion') || msg.includes('unavailable') || 
          msg.includes('service') || msg.includes('hors ligne') || msg.includes('offline');
        if (isNetworkError) {
          // Mettre en file d'attente pour synchronisation ultérieure
          // L'échec du queue ne doit JAMAIS empêcher la mise à jour UI optimiste
          try {
            await queueOfflineDeleteMessage(id, isGroup);
          } catch (queueErr) {
            if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Queue error (non-bloquant):', queueErr);
          }
          // Continue: retirer de l'UI de manière optimiste (ci-dessous)
        } else {
          throw err;
        }
      }

      // Toujours retirer le message de l'UI (succès serveur OU mis en queue offline)
      removeMessageFromState(id, isGroup);
      if (deletedOnServer) await refreshAll();
      queryClient.invalidateQueries({ queryKey: ['messages-unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['messages-unread-count-supervisor-home'] });
      queryClient.invalidateQueries({ queryKey: ['messages-unread-count-launcher-badge'] });
      window.dispatchEvent(new CustomEvent('launcher-badge-refresh'));
    },
    [removeMessageFromState, purgeStaleMessage, refreshAll, queryClient]
  );


  const markMessageAsRead = useCallback(async (messageId: number, isGroup?: boolean) => {
    const endpoint = isGroup
      ? `/api/messages/group/${messageId}/read`
      : `/api/messages/${messageId}/read`;
    try {
      await apiRequest({ url: endpoint, method: 'PATCH' });
    } catch (err: unknown) {
      if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', err);
      const e = err as { message?: string; status?: number };
      const msg = String(e?.message || '').toLowerCase();
      if (e?.status === 404 || msg.includes('non trouvé')) {
        purgeStaleMessage(messageId, isGroup);
        return;
      }
      // Détecter les erreurs réseau pour fonctionner hors ligne
      const isNetworkError = !navigator.onLine || 
        (e?.status !== undefined && [500, 502, 503, 504, 0].includes(e.status)) ||
        msg.includes('network') || msg.includes('fetch') || msg.includes('unreachable') || 
        msg.includes('failed') || msg.includes('503') || msg.includes('502') || msg.includes('504') || 
        msg.includes('connecter') || msg.includes('connexion') || msg.includes('unavailable') || 
        msg.includes('service') || msg.includes('hors ligne') || msg.includes('offline');
      if (isNetworkError) {
        try {
          await queueOfflineMarkMessageRead(messageId, Boolean(isGroup));
        } catch (queueErr) {
          if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Queue error', queueErr);
          throw err;
        }
        // Continue: mettre à jour l'UI de manière optimiste
      } else {
        throw err;
      }
    }
    // Supprimer la notification système Android correspondante
    void dismissSystemNotification('MESSAGE', messageId);
    setInbox((prev) => {
      const updated = prev.map((msg) =>
        msg.id === messageId ? { ...msg, isRead: true, is_read: true } : msg
      );
      saveToCache(currentUserId, "inbox", domaineId, updated);
      return updated;
    });
    queryClient.invalidateQueries({ queryKey: ['messages-unread-count'] });
    queryClient.invalidateQueries({ queryKey: ['messages-unread-count-alerte'] });
    queryClient.invalidateQueries({ queryKey: ['messages-unread-count-main'] });
    queryClient.invalidateQueries({ queryKey: ['messages-unread-count-supervisor-home'] });
    queryClient.invalidateQueries({ queryKey: ['messages-unread-count-launcher-badge'] });
    window.dispatchEvent(new CustomEvent('launcher-badge-refresh'));
  }, [queryClient, domaineId, currentUserId, purgeStaleMessage]);

  const state = useMemo(
    () => ({
      inbox,
      sent,
      loadingInbox,
      loadingSent,
      sending,
    }),
    [inbox, sent, loadingInbox, loadingSent, sending]
  );

  return {
    ...state,
    refreshInbox: fetchInbox,
    refreshSent: fetchSent,
    refreshAll,
    sendIndividual,
    sendGroup,
    editMessage,
    markMessageAsRead,
    deleteMessage: deleteMessageRecord,
    purgeStaleMessage,
    setInbox,
    setSent,
  };
}
