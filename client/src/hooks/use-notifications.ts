import { useEffect, useRef, useState } from 'react';
import { LocalNotifications } from '@capacitor/local-notifications';
import { PushNotifications } from '@capacitor/push-notifications';
import { useQueryClient } from '@tanstack/react-query';
import { io, Socket } from 'socket.io-client';
import { authenticatedFetch } from '../lib/authenticatedFetch';
import { getApiBaseUrl, isCapacitorNative } from '../utils/environment';
import { useToast } from './use-toast';
import { syncLauncherBadge } from '../lib/launcherBadge';
import { initNotificationAudioUnlock, playNotificationSound } from '../lib/notificationSound';
import { syncClientScreenProtection } from '../lib/deviceSecurityClient';
import { toast as sonnerToast } from 'sonner';
import { resolveFcmDataToRoute, triggerDeepLinkNavigation } from '../lib/mobileDeepLink';
import { resolveAppBranding } from '../lib/domainIcons';

const VAPID_PUBLIC_KEY =
  'BNcXB8lrjG6n81HfH7lTfqSB-yT3ucZj23LNcfD2NSrAiiZxIHmX63svFrUdGfUuThsi6kCWYD0TRvtKCAk9P9A';

// ──────────────────────────────────────────────────────────────────────
// IMPORTANT: Sur Android, un channel de notification est IMMUABLE une
// fois créé. Pour changer ses paramètres (son, vibration, importance),
// il faut SUPPRIMER l'ancien et en créer un NOUVEAU avec un ID différent.
// Incrémentez ce numéro à chaque fois que vous modifiez les paramètres.
// ──────────────────────────────────────────────────────────────────────
const ANDROID_CHANNEL_ID = 'alerte_messages_v6';
const OLD_CHANNEL_IDS = ['alerte_messages', 'alerte_messages_v2', 'alerte_messages_v3', 'alerte_messages_v4', 'alerte_messages_v5'];

const isInAlerteApk = isCapacitorNative;

export const SLOW_POLLING_FALLBACK_MS = 120_000;

let globalSocketConnected = false;
const socketStateListeners = new Set<(connected: boolean) => void>();

function setGlobalSocketConnected(connected: boolean) {
  if (globalSocketConnected === connected) return;
  globalSocketConnected = connected;
  socketStateListeners.forEach((fn) => {
    try {
      fn(connected);
    } catch {}
  });
}

/** Retourne true tant que la WebSocket Socket.IO temps réel est connectée. */
export function useSocketConnected(): boolean {
  const [connected, setConnected] = useState(globalSocketConnected);
  useEffect(() => {
    socketStateListeners.add(setConnected);
    setConnected(globalSocketConnected);
    return () => {
      socketStateListeners.delete(setConnected);
    };
  }, []);
  return connected;
}

function getSocketServerUrl(): string {
  const api = getApiBaseUrl();
  return api.replace(/\/api(?:\/v1)?\/?$/i, '');
}

// ──────────────────────────────────────────────────────────────────────
// Canal de notification Android
// ──────────────────────────────────────────────────────────────────────

let channelReady = false;

async function ensureAndroidNotificationChannel(): Promise<void> {
  if (!isInAlerteApk()) return;
  if (channelReady) return; // Ne pas recréer à chaque notification

  try {
    // Le canal alerte_messages_v6 est créé nativement dans MainActivity.java avec RingtoneManager.TYPE_NOTIFICATION
    // (son système par défaut de l'appareil) et les anciens canaux v1..v5 y sont déjà supprimés au boot.
    // Fast-path : s'il existe déjà, on évite les appels bridge séquentiels au post-login.
    const existing = await LocalNotifications.listChannels().catch(() => ({ channels: [] }));
    const hasV6 = Array.isArray(existing?.channels) && existing.channels.some((c) => c.id === ANDROID_CHANNEL_ID);
    if (hasV6) {
      channelReady = true;
      return;
    }

    // Repli pour anciens APK sans création native dans MainActivity.java
    await Promise.allSettled(
      OLD_CHANNEL_IDS.map((oldId) => LocalNotifications.deleteChannel({ id: oldId }))
    );

    await LocalNotifications.createChannel({
      id: ANDROID_CHANNEL_ID,
      name: 'Alertes et messages',
      description: "Son de notification de l'appareil, vibration et alerte en tête",
      importance: 5,     // MAX - heads-up notification
      visibility: 1,     // PUBLIC - visible sur l'écran verrouillé
      vibration: true,
      lights: true,
      lightColor: '#114B26',
    });
    try {
      const pushExisting = await PushNotifications.listChannels().catch(() => ({ channels: [] }));
      const hasPushV6 = Array.isArray(pushExisting?.channels) && pushExisting.channels.some((c) => c.id === ANDROID_CHANNEL_ID);
      if (!hasPushV6) {
        await PushNotifications.createChannel({
          id: ANDROID_CHANNEL_ID,
          name: 'Alertes et messages',
          description: "Son de notification de l'appareil, vibration et alerte en tête",
          importance: 5,
          visibility: 1,
          vibration: true,
          lights: true,
          lightColor: '#114B26',
        });
      }
    } catch {
      /* Certaines versions Android partagent déjà le canal créé ci-dessus */
    }
    channelReady = true;
    console.log('[Notif] ✅ Channel Android créé:', ANDROID_CHANNEL_ID);
  } catch (e) {
    console.warn('[Notif] ⚠️ createChannel error:', e);
  }
}

// ──────────────────────────────────────────────────────────────────────
// Afficher une notification système Android
// ──────────────────────────────────────────────────────────────────────

/**
 * Génère un ID de notification déterministe à partir du type et de l'ID
 * de l'entité (message, alerte). Cela permet de supprimer la notification
 * correspondante quand le message/alerte est lu.
 * Si pas de type/entityId, on génère un ID aléatoire (fallback).
 */
function makeNotificationId(type?: string, entityId?: number | string): number {
  if (type && entityId) {
    // Hash simple: on combine type + entityId pour un entier stable dans les limites Android (1..2147483647)
    const base = type === 'ALERT' ? 100_000_000 : 200_000_000;
    const numId = typeof entityId === 'number' ? entityId : parseInt(entityId, 10) || 0;
    return base + (numId % 100_000_000);
  }
  return Math.floor(Date.now() % 2147483640) + 1;
}

async function showSystemNotification(
  title: string,
  body: string,
  extra?: Record<string, unknown>,
  badgeCount?: number
): Promise<void> {
  if (!isInAlerteApk()) return;

  try {
    await ensureAndroidNotificationChannel();

    const notifType = extra?.type as string | undefined;
    const notifEntityId = extra?.entityId as number | string | undefined;
    const id = makeNotificationId(notifType, notifEntityId);

    await LocalNotifications.schedule({
      notifications: [
        {
          id,
          title,
          body,
          channelId: ANDROID_CHANNEL_ID,
          smallIcon: 'ic_launcher_foreground',
          iconColor: '#114B26',
          extra: { ...extra, notifId: id },
          schedule: { at: new Date(Date.now() + 100) },
        },
      ],
    });
    console.log('[Notif] 📬 Notification affichée:', { id, title, notifType, notifEntityId });

    // Si on a un total fourni, forcer le badge après l'affichage natif
    // pour écraser le comportement "Notification Dots" d'Android 8.0+
    // qui met le badge à 1 par défaut.
    if (badgeCount !== undefined && badgeCount > 0) {
      setTimeout(() => {
        void syncLauncherBadge(badgeCount);
      }, 500);
    }

    // Déclencher la mise à jour des cartes et de l'interface
    window.dispatchEvent(new CustomEvent('launcher-badge-refresh'));
  } catch (e) {
    console.warn('[Notif] ⚠️ schedule error:', e);
  }
}

/**
 * Supprime la notification système Android correspondant à un type + entityId.
 * Appelé quand un message ou une alerte est marqué comme lu.
 */
export async function dismissSystemNotification(type: 'ALERT' | 'MESSAGE', entityId: number): Promise<void> {
  if (!isInAlerteApk()) return;
  try {
    const id = makeNotificationId(type, entityId);
    await LocalNotifications.cancel({ notifications: [{ id }] });
    console.log(`[Notif] 🗑️ Notification supprimée: type=${type}, entityId=${entityId}, id=${id}`);
  } catch (e) {
    console.warn('[Notif] ⚠️ dismiss error:', e);
  }
}

/**
 * Supprime toutes les notifications système en attente (ex: markAllAsRead).
 */
export async function clearAllSystemNotifications(): Promise<void> {
  if (!isInAlerteApk()) return;
  try {
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length > 0) {
      await LocalNotifications.cancel(pending);
    }
    // Aussi supprimer les notifications déjà affichées (delivered)
    try {
      const delivered = await LocalNotifications.getDeliveredNotifications();
      if (delivered.notifications.length > 0) {
        await LocalNotifications.removeDeliveredNotifications(delivered);
      }
    } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  /* removeDelivered pas toujours dispo */  }
    console.log('[Notif] 🗑️ Toutes les notifications supprimées');
  } catch (e) {
    console.warn('[Notif] ⚠️ clearAll error:', e);
  }
}

// ──────────────────────────────────────────────────────────────────────
// Hook principal
// ──────────────────────────────────────────────────────────────────────

/**
 * Socket.io + notifications système (APK Android et web).
 * @param enabled activer uniquement si utilisateur connecté
 */
export function useNotifications(enabled = true, userId?: number | null) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const socketRef = useRef<Socket | null>(null);
  const lastForegroundToastRef = useRef<{ key: string; at: number } | null>(null);
  const [isPushSupported, setIsPushSupported] = useState(false);
  const [isPushSubscribed, setIsPushSubscribed] = useState(false);

  const extractNotificationData = (rawPayload: any): Record<string, any> => {
    const base =
      rawPayload && typeof rawPayload === 'object' ? { ...rawPayload } : {};
    if (typeof base.data === 'string') {
      try {
        const nested = JSON.parse(base.data);
        if (nested && typeof nested === 'object') {
          return { ...nested, ...base };
        }
      } catch {
        // ignore invalid legacy JSON
      }
    } else if (base.data && typeof base.data === 'object') {
      return { ...base.data, ...base };
    }
    return base;
  };

  const showClickableForegroundToast = (
    title: string,
    body: string,
    dataPayload: Record<string, any>
  ) => {
    const targetRoute = resolveFcmDataToRoute(dataPayload);
    const dedupKey = `${title}|${body}|${targetRoute}`;
    const now = Date.now();
    if (
      lastForegroundToastRef.current &&
      lastForegroundToastRef.current.key === dedupKey &&
      now - lastForegroundToastRef.current.at < 3500
    ) {
      return;
    }
    lastForegroundToastRef.current = { key: dedupKey, at: now };

    const isAlert = String(dataPayload?.type || '').toUpperCase() === 'ALERT';
    const toastFn = isAlert ? sonnerToast.warning : sonnerToast;
    toastFn(title || 'Nouvelle notification', {
      description: body || undefined,
      duration: 6000,
      action: {
        label: 'Ouvrir',
        onClick: () => triggerDeepLinkNavigation(targetRoute),
      },
    });
  };

  // Setup des permissions + channel Android + déverrouillage audio Web au montage
  useEffect(() => {
    if (!enabled) return;
    initNotificationAudioUnlock();

    const setup = async () => {
      if (isInAlerteApk()) {
        try {
          const check = await LocalNotifications.checkPermissions();
          if (check.display !== 'granted') {
            await LocalNotifications.requestPermissions();
          }
          await ensureAndroidNotificationChannel();
        } catch (e) {
          console.log('[Notif] setup error:', e);
        }
      }
    };
    void setup();

    let localTapListener: { remove: () => Promise<void> } | null = null;
    if (isInAlerteApk()) {
      LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
        const merged = extractNotificationData(action?.notification?.extra);
        const targetRoute = resolveFcmDataToRoute(merged);
        queryClient.invalidateQueries({ queryKey: ['/api/notifications'] });
        window.dispatchEvent(new CustomEvent('launcher-badge-refresh'));
        triggerDeepLinkNavigation(targetRoute);
      })
        .then((handle) => {
          localTapListener = handle;
        })
        .catch(() => {});
    }

    return () => {
      if (localTapListener) {
        void localTapListener.remove();
      }
    };
  }, [enabled, queryClient]);

  // Socket.io pour les notifications en temps réel
  useEffect(() => {
    if (!enabled) return;

    // Laisser la navigation post-login se stabiliser avant de connecter Socket.io
    const connectDelayMs = isInAlerteApk() ? 3000 : 0;
    let cancelled = false;
    let socket: Socket | null = null;

    const connectTimer = window.setTimeout(() => {
      if (cancelled) return;

      const socketUrl = getSocketServerUrl();

      socket = io(socketUrl, {
        transports: ['websocket', 'polling'],
        withCredentials: true,
        reconnectionAttempts: 20,
        reconnectionDelay: 2000,
        auth: {
          token: localStorage.getItem('token') || undefined,
        },
      });

      socket.on('connect', () => {
        console.log('[Socket.io] Connecté à', socketUrl);
        setGlobalSocketConnected(true);
        const uid = Number(userId);
        if (socket && Number.isFinite(uid) && uid > 0) {
          socket.emit('authenticate', uid);
        }
      });

      socket.on('disconnect', () => {
        setGlobalSocketConnected(false);
      });

      socket.on('unread:updated', (payload?: { scope?: string }) => {
        if (!payload?.scope || payload.scope === 'alerts') {
          queryClient.invalidateQueries({ queryKey: ['unread-alerts-count'] });
          queryClient.invalidateQueries({ queryKey: ['alerts-unread-count'] });
          queryClient.invalidateQueries({ queryKey: ['unread-notifications-count'] });
        }
        if (!payload?.scope || payload.scope === 'messages') {
          queryClient.invalidateQueries({ queryKey: ['unread-messages-count'] });
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count'] });
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count-main'] });
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count-alerte'] });
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count-supervisor-home'] });
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count-launcher-badge'] });
        }
        window.dispatchEvent(new CustomEvent('launcher-badge-refresh'));
      });

      socket.on('carnet:updated', (payload?: any) => {
        queryClient.invalidateQueries({ queryKey: ['/api/hunting-activities'] });
        queryClient.invalidateQueries({ queryKey: ['/api/hunting-activities/admin/prelevements'] });
        queryClient.invalidateQueries({ queryKey: ['/api/taxes'] });
        queryClient.invalidateQueries({ queryKey: ['/api/taxes/by-permit'] });
        queryClient.invalidateQueries({ queryKey: ['hunter-active-guide'] });
        queryClient.invalidateQueries({ queryKey: ['/api/declaration-especes/guide-declarations'] });
        window.dispatchEvent(new CustomEvent('carnet-socket-updated', { detail: payload }));
      });

      socket.on('carnet:design-updated', () => {
        queryClient.invalidateQueries({ queryKey: ['/api/settings/carnet-design'] });
      });

      socket.on('notification', (payload: { title?: string; body?: string; data?: Record<string, any> }) => {
        const title = payload?.title || 'Notification';
        const body = payload?.body || '';
        const mergedData = extractNotificationData(payload?.data);
        const notifType = mergedData?.type;
        const targetRoute = resolveFcmDataToRoute(mergedData);

        // Son de notification sur Desktop & Navigateurs Web (et premier plan)
        if (!isInAlerteApk()) {
          void playNotificationSound(notifType);

          // Notification système navigateur si l'onglet est en arrière-plan et permission accordée
          if (
            document.visibilityState !== 'visible' &&
            typeof window !== 'undefined' &&
            'Notification' in window &&
            Notification.permission === 'granted'
          ) {
            try {
              const dynamicIcon = resolveAppBranding().notificationIconUrl || '/scodi-icon-192.png';
              const browserNotif = new Notification(title, {
                body,
                icon: dynamicIcon,
                silent: false,
              });
              browserNotif.onclick = () => {
                try {
                  window.focus();
                } catch {}
                triggerDeepLinkNavigation(targetRoute);
              };
            } catch {
              // Certains contextes exigent ServiceWorkerRegistration.showNotification
            }
          }
        }

        // Bannière/toast cliquable non intrusive au premier plan sans couper la saisie en cours
        if (document.visibilityState === 'visible') {
          showClickableForegroundToast(title, body, mergedData);
        }

        // Calculer le total actuel depuis le cache et ajouter 1
        const alertsData = queryClient.getQueryData<{ count: number }>(["unread-alerts-count", true]);
        const msgData = queryClient.getQueryData<{ total: number }>(["messages-unread-count-launcher-badge"]);
        const currentTotal = (alertsData?.count || 0) + (msgData?.total || 0);
        const newBadgeTotal = currentTotal + 1;

        // Notification système Android (son + vibration + heads-up + badge)
        // Passer le type et entityId dans les extras pour un ID déterministe
        const notifExtra = { ...(payload?.data || {}), type: payload?.data?.type, entityId: (payload?.data as any)?.entityId };
        void showSystemNotification(title, body, notifExtra as Record<string, unknown>, newBadgeTotal);

        // Invalidation des caches pour mise à jour immédiate des compteurs in-app
        if (payload?.data?.type === 'ALERT') {
          queryClient.invalidateQueries({ queryKey: ['/api/alerts'] });
          queryClient.invalidateQueries({ queryKey: ['/api/alerts/received'] });
          queryClient.invalidateQueries({ queryKey: ['alerts-unread-count'] });
          queryClient.invalidateQueries({ queryKey: ['unread-notifications-count'] });
          queryClient.invalidateQueries({ queryKey: ['supervisor-recent-notifs'] });
        }
        if (payload?.data?.type === 'MESSAGE') {
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count'] });
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count-main'] });
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count-alerte'] });
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count-supervisor-home'] });
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count-launcher-badge'] });
          window.dispatchEvent(new CustomEvent('messaging-refresh-all'));
        }
        queryClient.invalidateQueries({ queryKey: ['/api/notifications'] });
        window.dispatchEvent(new CustomEvent('launcher-badge-refresh'));
      });

      socket.on('device:policy-updated', (payload: { allow_screenshots?: boolean }) => {
        if (typeof payload?.allow_screenshots === 'boolean') {
          void syncClientScreenProtection(payload.allow_screenshots);
        }
      });

      socket.on('force_logout', (payload: { code?: string; reason?: string; message?: string }) => {
        console.warn('[Socket.io] Déconnexion forcée reçue:', payload);
        try {
          window.dispatchEvent(
            new CustomEvent('sessionExpired', {
              detail: {
                code: payload?.code || 'SESSION_REPLACED',
                message:
                  payload?.message ||
                  "Vous avez été déconnecté car votre compte vient d'être ouvert sur un autre appareil ou navigateur.",
              },
            })
          );
        } catch {}
      });

      socket.on('connect_error', (err) => {
        setGlobalSocketConnected(false);
        console.warn('[Socket.io] Erreur connexion:', err.message);
        if (err?.message === 'SESSION_REPLACED' || err?.message === 'SESSION_REVOKED') {
          try {
            window.dispatchEvent(
              new CustomEvent('sessionExpired', {
                detail: {
                  code: err.message,
                  message:
                    err.message === 'SESSION_REPLACED'
                      ? "Vous avez été déconnecté car votre compte vient d'être ouvert sur un autre appareil ou navigateur."
                      : 'Votre session a été fermée ou révoquée. Veuillez vous reconnecter.',
                },
              })
            );
          } catch {}
        }
      });

      socketRef.current = socket;
    }, connectDelayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(connectTimer);
      setGlobalSocketConnected(false);
      socket?.disconnect();
      socketRef.current = null;
    };
  }, [enabled, userId, toast, queryClient]);

  // Web Push (navigateurs web uniquement) et FCM (Android natif)
  useEffect(() => {
    if (!enabled) return;
    
    if (isInAlerteApk()) {
      setIsPushSupported(true); // FCM est toujours supporté sur Android
      
      // Listener pour le token FCM généré par l'app native
      PushNotifications.addListener('registration', async (token) => {
        // Cache the token to avoid printing it
        console.log('[FCM] Token natif reçu: (redacted)');
        try {
          // Enregistrer ce token sur notre backend de la même façon que Web Push
          // mais avec un marqueur 'FCM' pour que le serveur sache comment l'utiliser
          const subscriptionMock = {
            endpoint: token.value,
            keys: {
              p256dh: 'FCM',
              auth: 'FCM'
            }
          };
          
          await authenticatedFetch('/api/push/subscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(subscriptionMock),
          });
          
          setIsPushSubscribed(true);
          console.log('[FCM] ✅ Token enregistré sur le backend avec succès');
        } catch (e) {
          console.error('[FCM] Erreur d\'enregistrement sur notre backend:', e);
        }
      });
      
      PushNotifications.addListener('registrationError', (error) => {
        console.error('[FCM] Erreur de registration:', error);
      });

      // Notification FCM reçue alors que l'app est au premier plan / en reprise de veille
      PushNotifications.addListener('pushNotificationReceived', async (notification) => {
        console.log('[FCM] Notification reçue au premier plan:', notification);
        const parsedData = extractNotificationData(notification?.data);
        const typeStr = String(parsedData.type || '').toUpperCase();

        if (typeStr === 'ALERT') {
          queryClient.invalidateQueries({ queryKey: ['/api/alerts'] });
          queryClient.invalidateQueries({ queryKey: ['/api/alerts/received'] });
          queryClient.invalidateQueries({ queryKey: ['unread-alerts-count'] });
          queryClient.invalidateQueries({ queryKey: ['alerts-unread-count'] });
          queryClient.invalidateQueries({ queryKey: ['unread-notifications-count'] });
          queryClient.invalidateQueries({ queryKey: ['supervisor-recent-notifs'] });
        } else {
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count'] });
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count-main'] });
          queryClient.invalidateQueries({ queryKey: ['messages-unread-count-launcher-badge'] });
          window.dispatchEvent(new CustomEvent('messaging-refresh-all'));
        }
        queryClient.invalidateQueries({ queryKey: ['/api/notifications'] });
        window.dispatchEvent(new CustomEvent('launcher-badge-refresh'));

        // Bannière/toast cliquable au premier plan (dédupliquée avec Socket.io) sans couper la saisie
        showClickableForegroundToast(
          notification.title || 'Nouvelle notification',
          notification.body || '',
          parsedData
        );

        // Si Socket.io était coupé par la veille au moment du réveil, assurer le son + bannière locale
        if (!socketRef.current?.connected) {
          void showSystemNotification(
            notification.title || 'Nouveau message',
            notification.body || '',
            parsedData as Record<string, unknown>
          );
        }
      });

      // Listener pour les notifications reçues en arrière-plan ou démarrage à froid (clic utilisateur)
      PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
        console.log('[FCM] Notification cliquée (arrière-plan/cold start):', action);
        const parsedData = extractNotificationData(action?.notification?.data);
        const targetRoute = resolveFcmDataToRoute(parsedData);

        queryClient.invalidateQueries({ queryKey: ['/api/notifications'] });
        queryClient.invalidateQueries({ queryKey: ['/api/alerts'] });
        queryClient.invalidateQueries({ queryKey: ['/api/alerts/received'] });
        queryClient.invalidateQueries({ queryKey: ['unread-alerts-count'] });
        window.dispatchEvent(new CustomEvent('messaging-refresh-all'));
        window.dispatchEvent(new CustomEvent('launcher-badge-refresh'));

        // Persiste la cible pour le démarrage à froid ET notifie immédiatement le routeur actif
        triggerDeepLinkNavigation(targetRoute);
      });

      // ═══ ENREGISTREMENT AUTOMATIQUE FCM ═══
      // Demander la permission et enregistrer le device auprès de Firebase
      // pour recevoir les notifications même quand l'app est fermée
      (async () => {
        try {
          let permStatus = await PushNotifications.checkPermissions();
          if (permStatus.receive === 'prompt') {
            permStatus = await PushNotifications.requestPermissions();
          }
          
          if (permStatus.receive === 'granted') {
            await PushNotifications.register();
            console.log('[FCM] ✅ Enregistrement FCM lancé automatiquement');
          } else {
            console.warn('[FCM] ⚠️ Permission notifications refusée par l\'utilisateur');
          }
        } catch (e) {
          console.error('[FCM] Erreur lors de l\'enregistrement automatique:', e);
        }
      })();
      
    } else {
      const supported = 'serviceWorker' in navigator && 'PushManager' in window;
      setIsPushSupported(supported);
      if (!supported) return;

      navigator.serviceWorker.ready
        .then((reg) => reg.pushManager.getSubscription())
        .then((sub) => setIsPushSubscribed(!!sub))
        .catch(() => setIsPushSubscribed(false));
    }
    
    return () => {
      if (isInAlerteApk()) {
        PushNotifications.removeAllListeners();
      }
    };
  }, [enabled]);

  const subscribeToPush = async () => {
    if (!isPushSupported || !enabled) return false;
    
    // CAS 1: Application Native Android (FCM)
    if (isInAlerteApk()) {
      try {
        let permStatus = await PushNotifications.checkPermissions();
        if (permStatus.receive === 'prompt') {
          permStatus = await PushNotifications.requestPermissions();
        }
        
        if (permStatus.receive !== 'granted') {
          toast({
            title: 'Notifications bloquées',
            description: 'Autorisez les notifications dans les paramètres Android.',
            variant: 'destructive',
          });
          return false;
        }
        
        // Ceci va déclencher l'événement 'registration' configuré plus haut
        await PushNotifications.register();
        return true;
      } catch (err) {
        console.error('[FCM] Erreur subscribe:', err);
        return false;
      }
    }
    
    // CAS 2: Navigateur Web / PWA (Web Push API)
    try {
      const registration = await navigator.serviceWorker.ready;
      let permission = Notification.permission;
      if (permission === 'default') {
        permission = await Notification.requestPermission();
      }
      if (permission !== 'granted') {
        toast({
          title: 'Notifications bloquées',
          description: 'Autorisez les notifications dans les paramètres.',
          variant: 'destructive',
        });
        return false;
      }

      let vapidKey = VAPID_PUBLIC_KEY;
      try {
        const keyRes = await authenticatedFetch('/api/push/key');
        if (keyRes.ok) {
          const data = await keyRes.json();
          if (data.publicKey) vapidKey = data.publicKey;
        }
      } catch (e) {
        console.warn('Fallback to hardcoded VAPID key', e);
      }

      // Se désabonner de l'ancien pour éviter les erreurs de clé invalide
      const existingSub = await registration.pushManager.getSubscription();
      if (existingSub) {
        await existingSub.unsubscribe();
      }

      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidKey),
      });

      const response = await authenticatedFetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription),
      });

      if (response.ok) {
        setIsPushSubscribed(true);
        toast({ title: 'Notifications activées', description: 'Alertes en temps réel activées.' });
        return true;
      }
      throw new Error('Échec enregistrement serveur');
    } catch (err) {
      console.error('[Web Push]', err);
      toast({
        title: 'Erreur',
        description: 'Impossible d\'activer les notifications push.',
        variant: 'destructive',
      });
      return false;
    }
  };

  return { isPushSupported, isPushSubscribed, subscribeToPush, socket: socketRef.current };
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}
