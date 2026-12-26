import webpush from 'web-push';
import { storage } from '../storage.js';
import { log } from '../utils/logger.js';
import { getUserSocketRoom } from '../lib/socketAuth.js';
import type { Express } from 'express';
import admin from 'firebase-admin';
import path from 'path';
import fs from 'fs';

/**
 * Service de gestion des notifications (Socket.io + Web Push)
 */
export class NotificationService {
  private io: any;
  private userSockets: Map<number, string[]>;

  constructor(app: Express) {
    this.io = (app as any).io;
    this.userSockets = (app as any).userSockets;

    // Configuration Web Push
    const vapidPublic = process.env.VAPID_PUBLIC_KEY;
    const vapidPrivate = process.env.VAPID_PRIVATE_KEY;
    const vapidEmail = process.env.VAPID_EMAIL || 'mailto:admin@malicounda.sn';

    if (vapidPublic && vapidPrivate) {
      try {
        webpush.setVapidDetails(vapidEmail, vapidPublic, vapidPrivate);
        log('✅ Web Push configuré avec succès', 'notification');
      } catch (error) {
        log('❌ Erreur configuration Web Push: ' + (error as Error).message, 'error');
      }
    } else {
      log('⚠️ Web Push non configuré (clés VAPID manquantes dans .env)', 'warning');
    }

    // Configuration Firebase Admin (pour FCM natif)
    try {
      const candidatePaths = [
        process.env.FIREBASE_SERVICE_ACCOUNT_PATH?.trim(),
        path.resolve(process.cwd(), 'serviceAccountKey.json'),
        path.resolve(process.cwd(), 'server', 'serviceAccountKey.json'),
        '/etc/scodi/serviceAccountKey.json',
      ].filter((p): p is string => Boolean(p));

      const serviceAccountPath = candidatePaths.find((p) => fs.existsSync(p));
      if (serviceAccountPath) {
        if (admin.apps.length === 0) {
          admin.initializeApp({
            credential: admin.credential.cert(serviceAccountPath),
          });
        }
        log(`✅ Firebase Admin configuré avec succès (${serviceAccountPath})`, 'notification');
      } else {
        log('⚠️ Firebase Admin non configuré (serviceAccountKey.json introuvable)', 'warning');
      }
    } catch (error) {
      log('❌ Erreur configuration Firebase Admin: ' + (error as Error).message, 'error');
    }
  }

  /**
   * Envoie une notification à un utilisateur spécifique via tous les canaux disponibles
   */
  async sendToUser(userId: number, payload: { title: string; body: string; data?: any }) {
    // 1. Socket.io via room canonique `user:<id>` (fonctionne en mono et multi-instances via Redis adapter)
    if (this.io && typeof this.io.to === 'function') {
      const eventPayload = {
        ...payload,
        timestamp: new Date().toISOString(),
      };
      const isRealSocketServer =
        typeof this.io.of === 'function' || Boolean(this.io.sockets?.adapter);
      if (isRealSocketServer) {
        this.io.to(getUserSocketRoom(userId)).emit('notification', eventPayload);
        log(`[Socket.io] Notification diffusée à la room ${getUserSocketRoom(userId)}`, 'notification');
      } else {
        const sockets = this.userSockets?.get(userId);
        if (sockets && sockets.length > 0) {
          this.io.to(sockets).emit('notification', eventPayload);
          log(`[Socket.io] Notification envoyée à l'utilisateur ${userId}`, 'notification');
        }
      }
    }

    // 2. Web Push (Notification système/offline)
    try {
      const subscriptions = await storage.getPushSubscriptionsByUserId(userId);
      if (subscriptions && subscriptions.length > 0) {
        const pushPromises = subscriptions.map(async (sub) => {
          try {
            // Détection si c'est un token FCM ou Web Push classique
            if (sub.p256dh === 'FCM' || !sub.p256dh || !sub.auth) {
              // Envoi via Firebase Cloud Messaging (App native Android / iOS)
              if (admin.apps.length > 0) {
                const rawData = (payload.data && typeof payload.data === 'object') ? payload.data : {};
                const typeStr = String(rawData.type || 'MESSAGE').trim().toUpperCase();
                const rawTargetId =
                  rawData.targetId ?? rawData.alertId ?? rawData.entityId ?? rawData.permitId ?? rawData.id ?? '';
                const targetIdStr = rawTargetId !== undefined && rawTargetId !== null ? String(rawTargetId).trim() : '';

                let canonicalRoute = typeof rawData.route === 'string' && rawData.route.startsWith('/')
                  ? rawData.route
                  : '';
                if (!canonicalRoute) {
                  if (typeStr === 'ALERT') {
                    canonicalRoute = targetIdStr ? `/alert/${encodeURIComponent(targetIdStr)}` : '/alerts';
                  } else if (typeStr === 'GUIDE_DECLARATION') {
                    canonicalRoute = '/hunting-declarations';
                  } else if (typeStr === 'CITES' || typeStr.startsWith('CITES_')) {
                    canonicalRoute = '/cites';
                  } else {
                    canonicalRoute = '/sms';
                  }
                }
                const universalUrl =
                  typeof rawData.url === 'string' && rawData.url.startsWith('https://')
                    ? rawData.url
                    : `https://syscodi.org${canonicalRoute}`;
                const nativeUrl = `scodi://${canonicalRoute.replace(/^\/+/, '')}`;

                const enrichedDataObj = {
                  ...rawData,
                  type: typeStr,
                  targetId: targetIdStr,
                  route: canonicalRoute,
                  url: universalUrl,
                  nativeUrl,
                };

                await admin.messaging().send({
                  token: sub.endpoint, // le endpoint contient le token FCM
                  notification: {
                    title: payload.title,
                    body: payload.body,
                  },
                  android: {
                    priority: 'high',
                    ttl: 24 * 60 * 60 * 1000,
                    notification: {
                      channelId: 'alerte_messages_v6', // Canal natif avec son système par défaut de l'appareil
                      sound: 'default',
                      defaultSound: true,
                      priority: 'max',
                      visibility: 'public',
                      defaultVibrateTimings: true,
                      defaultLightSettings: true,
                      notificationCount: 1,
                    },
                  },
                  apns: {
                    payload: {
                      aps: {
                        sound: 'default',
                        badge: 1,
                        'content-available': 1,
                      },
                    },
                  },
                  data: {
                    type: typeStr,
                    targetId: targetIdStr,
                    route: canonicalRoute,
                    url: universalUrl,
                    nativeUrl,
                    data: JSON.stringify(enrichedDataObj),
                  },
                });
                log(`[FCM] Notification hybride envoyée à l'utilisateur ${userId} (route=${canonicalRoute})`, 'notification');
              } else {
                log(`[FCM] Impossible d'envoyer, Firebase Admin non initialisé`, 'warning');
              }
            } else {
              // Envoi via Web Push (Navigateur / PWA)
              await webpush.sendNotification(
                {
                  endpoint: sub.endpoint,
                  keys: {
                    p256dh: sub.p256dh,
                    auth: sub.auth,
                  },
                },
                JSON.stringify(payload),
                { timeout: 10_000 }
              );
              log(`[Web Push] Notification envoyée à l'utilisateur ${userId}`, 'notification');
            }
          } catch (error: any) {
            // Supprimer l'abonnement s'il n'est plus valide (410 Gone, 404 Not Found, ou token FCM invalide)
            const isWebPushExpired = error.statusCode === 410 || error.statusCode === 404;
            const isFcmExpired = error.code === 'messaging/invalid-registration-token' || error.code === 'messaging/registration-token-not-registered';
            
            if (isWebPushExpired || isFcmExpired) {
              log(`[Push] Abonnement expiré pour l'utilisateur ${userId}, suppression de l'endpoint ${sub.endpoint.substring(0, 30)}...`, 'notification');
              await storage.deletePushSubscription(sub.endpoint);
            } else {
              log(`[Push] Erreur lors de l'envoi à l'utilisateur ${userId}: ${error.message || error}`, 'error');
            }
          }
        });
        await Promise.allSettled(pushPromises);
      }
    } catch (error) {
      log(`[Web Push] Erreur lors de la récupération des abonnements pour ${userId}: ${error instanceof Error ? error.message : String(error)}`, 'error');
    }
  }

  /**
   * Envoie une notification à une liste d'utilisateurs
   */
  async broadcastToUsers(userIds: number[], payload: { title: string; body: string; data?: any }) {
    if (!userIds || userIds.length === 0) return;
    
    log(`Diffusion d'une notification à ${userIds.length} utilisateurs`, 'notification');
    const promises = userIds.map((id) => this.sendToUser(id, payload));
    await Promise.allSettled(promises);
  }
}
