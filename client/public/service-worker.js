// Service Worker pour la PWA de Gestion des Permis de Chasse
const CACHE_NAME = 'permis-chasse-cache-v7';
const OFFLINE_URL = '/offline.html';

const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/offline.html',
  '/manifest.json',
  '/scodi-icon-192.png',
  '/scodi-icon-512.png',
  '/icon-blason.svg'
];

// Installation du service worker
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => {
        console.log('Service Worker: Mise en cache des ressources essentielles');
        return cache.addAll(PRECACHE_ASSETS);
      })
      .then(() => self.skipWaiting())
  );
});

// Activation du service worker et nettoyage des anciens caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cacheName) => {
          if (cacheName !== CACHE_NAME) {
            console.log('Service Worker: Suppression de l\'ancien cache', cacheName);
            return caches.delete(cacheName);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Fonction d'aide pour récupérer les pièces jointes stockées hors ligne dans IndexedDB
function getOfflineAttachment(messageId) {
  return new Promise((resolve) => {
    try {
      const dbOpenRequest = indexedDB.open('permis-chasse-offline-db');
      dbOpenRequest.onerror = () => resolve(null);
      dbOpenRequest.onsuccess = (event) => {
        try {
          const db = event.target.result;
          if (!db.objectStoreNames.contains('messages') || !db.objectStoreNames.contains('attachments')) {
            db.close();
            resolve(null);
            return;
          }
          const transaction = db.transaction(['messages', 'attachments'], 'readonly');
          const messagesStore = transaction.objectStore('messages');
          const attachmentsStore = transaction.objectStore('attachments');

          const getMsgReq = messagesStore.get(messageId);
          getMsgReq.onsuccess = () => {
            try {
              let msgRecord = getMsgReq.result;
              if (!msgRecord && !isNaN(messageId)) {
                const getMsgReqNum = messagesStore.get(Number(messageId));
                getMsgReqNum.onsuccess = () => {
                  try {
                    handleMessageRecord(db, attachmentsStore, getMsgReqNum.result, resolve);
                  } catch (e) {
                    db.close();
                    resolve(null);
                  }
                };
                getMsgReqNum.onerror = () => {
                  db.close();
                  resolve(null);
                };
              } else {
                handleMessageRecord(db, attachmentsStore, msgRecord, resolve);
              }
            } catch (e) {
              db.close();
              resolve(null);
            }
          };
          getMsgReq.onerror = () => {
            db.close();
            resolve(null);
          };
        } catch (e) {
          resolve(null);
        }
      };
    } catch (e) {
      resolve(null);
    }
  });
}

function handleMessageRecord(db, attachmentsStore, msgRecord, resolve) {
  if (!msgRecord || !msgRecord.payload || !msgRecord.payload.offlineAttachment) {
    db.close();
    resolve(null);
    return;
  }

  const attachId = msgRecord.payload.offlineAttachment.attachId;
  const fileName = msgRecord.payload.offlineAttachment.fileName || 'attachment';
  const fileMime = msgRecord.payload.offlineAttachment.fileMime || 'application/octet-stream';

  const getAttachReq = attachmentsStore.get(attachId);
  getAttachReq.onsuccess = () => {
    try {
      const attachRecord = getAttachReq.result;
      db.close();
      if (attachRecord && attachRecord.blob) {
        resolve({
          blob: attachRecord.blob,
          fileName: fileName,
          mimeType: fileMime
        });
      } else {
        resolve(null);
      }
    } catch (e) {
      db.close();
      resolve(null);
    }
  };
  getAttachReq.onerror = () => {
    db.close();
    resolve(null);
  };
}

// Stratégie de cache pour les requêtes API
self.addEventListener('fetch', (event) => {
  // Ne pas intercepter les requêtes de développement (Vite dev server)
  const isDev = event.request.url.includes('/@vite/') || 
                event.request.url.includes('/@fs/') || 
                event.request.url.includes('/node_modules/') || 
                event.request.url.includes('?v=') || 
                event.request.url.includes('?t=') || 
                event.request.url.endsWith('.tsx') || 
                event.request.url.endsWith('.ts') || 
                event.request.url.endsWith('.jsx') || 
                event.request.url.endsWith('.svg') || 
                event.request.url.endsWith('.png') || 
                event.request.url.endsWith('.ico') || 
                event.request.url.endsWith('.json') || 
                (event.request.url.includes('/src/') && (event.request.url.endsWith('.js') || event.request.url.endsWith('.ts') || event.request.url.endsWith('.tsx')));
  
  if (isDev) {
    return; // Laisse le navigateur gérer directement sans interception du SW
  }

  // Ne jamais intercepter les requêtes si on est dans l'APK Android (Capacitor)
  // Cela permet à l'APK de gérer ses requêtes nativement sans conflits CORS du SW.
  const isCapacitor = self.navigator && self.navigator.userAgent && 
    (self.navigator.userAgent.includes('Capacitor') || self.navigator.userAgent.includes('AlerteAPK'));
  
  if (isCapacitor) {
    return; // Laisse le navigateur/Webview gérer la requête nativement
  }

  const req = event.request;

  // Ne jamais tenter de mettre en cache les requêtes non-GET (POST/PUT/DELETE/...) 
  if (req.method !== 'GET') {
    event.respondWith(
      fetch(req).catch((error) => {
        console.error('Service Worker: Fetch failed for non-GET request:', req.url, error);
        // Retourner une erreur formattée au lieu de laisser l'exception non gérée
        // (les exceptions non gérées dans le SW sont souvent interprétées comme des erreurs CORS par Chrome)
        return new Response(JSON.stringify({ error: "Network error or Server unreachable" }), {
          status: 503,
          statusText: "Service Unavailable",
          headers: { 'Content-Type': 'application/json' }
        });
      })
    );
    return;
  }

  // Requêtes API
  if (event.request.url.includes('/api/')) {
    // Si c'est une requête pour une pièce jointe d'un message
    const match = event.request.url.match(/\/api\/messages\/(?:group\/)?([^/]+)\/attachment/);
    if (match) {
      const messageId = match[1];
      event.respondWith(
        fetch(event.request)
          .then((response) => {
            // Si la réponse réseau est valide, la retourner
            if (response && response.ok) {
              return response;
            }
            // Sinon (ex: 404 car message offline non synchro), tenter de récupérer la pièce jointe locale
            return getOfflineAttachment(messageId).then((offlineData) => {
              if (offlineData) {
                return new Response(offlineData.blob, {
                  headers: {
                    'Content-Type': offlineData.mimeType,
                    'Content-Disposition': `inline; filename="${encodeURIComponent(offlineData.fileName)}"`
                  }
                });
              }
              return response;
            });
          })
          .catch((err) => {
            // Si réseau en erreur (offline)
            return getOfflineAttachment(messageId).then((offlineData) => {
              if (offlineData) {
                return new Response(offlineData.blob, {
                  headers: {
                    'Content-Type': offlineData.mimeType,
                    'Content-Disposition': `inline; filename="${encodeURIComponent(offlineData.fileName)}"`
                  }
                });
              }
              // Sinon fallback 503
              console.warn('Service Worker: API fetch failed:', event.request.url, err);
              return new Response(JSON.stringify({ error: "Network error or Server unreachable" }), {
                status: 503,
                statusText: "Service Unavailable",
                headers: { 'Content-Type': 'application/json' }
              });
            });
          })
      );
      return;
    }

    // Stratégie Network First pour les API
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          // Mettre en cache la réponse fraîche uniquement pour GET valides (jamais /api/attachments sensibles)
          const responseClone = response.clone();
          if (
            event.request.method === 'GET' &&
            !event.request.url.includes('/api/attachments') &&
            response &&
            response.ok &&
            (response.type === 'basic' || response.type === 'cors')
          ) {
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseClone).catch((e) => {
                console.warn('Cache put échoué:', e);
              });
            });
          }
          return response;
        })
        .catch((err) => {
          // Si réseau indisponible, essayer le cache
          return caches.match(event.request)
            .then((cachedResponse) => {
              if (cachedResponse) {
                const headers = new Headers(cachedResponse.headers);
                headers.append('X-Cache-Source', 'service-worker');
                return cachedResponse;
              }

              // IMPORTANT: Les exceptions non gérées dans le Service Worker sont souvent 
              // interprétées comme des erreurs CORS par Chrome. Au lieu de throw, 
              // nous retournons une vraie réponse 503.
              console.warn('Service Worker: API fetch failed:', event.request.url, err);
              return new Response(JSON.stringify({ error: "Network error or Server unreachable" }), {
                status: 503,
                statusText: "Service Unavailable",
                headers: { 'Content-Type': 'application/json' }
              });
            });
        })
    );
    return;
  }

  // Requêtes de navigation (HTML) - Stratégie Network First
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          const responseToCache = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });
          return networkResponse;
        })
        .catch(() => {
          return caches.match(event.request).then((cachedResponse) => {
            return cachedResponse || caches.match('/index.html') || caches.match('/') || caches.match(OFFLINE_URL);
          });
        })
    );
    return;
  }

  // Autres ressources statiques - Stratégie Stale-While-Revalidate
  event.respondWith(
    caches.match(event.request)
      .then((cachedResponse) => {
        const fetchPromise = fetch(event.request)
          .then((networkResponse) => {
            const validStatus = networkResponse.status === 200 || networkResponse.status === 0;
            const validType = networkResponse.type === 'basic' || networkResponse.type === 'cors' || networkResponse.type === 'opaque';
            // Ne pas mettre en cache les réponses d'erreur
            if (!networkResponse || !validStatus || !validType) {
              return networkResponse;
            }

            // Mettre en cache la nouvelle ressource (en arrière-plan)
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseToCache);
            });

            return networkResponse;
          })
          .catch(() => {
            // Retourner la page hors ligne pour les navigations si pas de réseau et pas de cache
            if (event.request.mode === 'navigate') {
              return caches.match(OFFLINE_URL);
            }
            return new Response('Ressource non disponible hors ligne', {
              status: 503,
              statusText: 'Service Unavailable',
              headers: new Headers({
                'Content-Type': 'text/plain'
              })
            });
          });

        // Retourner la réponse en cache immédiatement si elle existe, sinon attendre le réseau
        return cachedResponse || fetchPromise;
      })
  );
});

// Écouter les messages pour forcer la mise à jour de la PWA (skipWaiting)
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Gestion de la synchronisation en arrière-plan
const DB_NAME = 'offline-requests-db';
const STORE_NAME = 'pending-requests';

// Fonction pour sauvegarder les requêtes pour synchronisation ultérieure
function saveRequestForSync(request) {
  return request.text().then(body => {
    const requestData = {
      url: request.url,
      method: request.method,
      headers: Array.from(request.headers.entries()),
      body: body,
      timestamp: Date.now()
    };

    return new Promise((resolve, reject) => {
      const dbRequest = indexedDB.open(DB_NAME, 1);

      dbRequest.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
        }
      };

      dbRequest.onsuccess = (event) => {
        const db = event.target.result;
        const transaction = db.transaction(STORE_NAME, 'readwrite');
        const store = transaction.objectStore(STORE_NAME);

        const addRequest = store.add(requestData);
        addRequest.onsuccess = () => {
          console.log('Requête enregistrée pour synchronisation ultérieure');
          resolve();
        };
        addRequest.onerror = () => {
          console.error('Erreur lors de l\'enregistrement de la requête pour synchronisation');
          reject();
        };
      };

      dbRequest.onerror = () => {
        console.error('Erreur lors de l\'ouverture de la base de données IndexedDB');
        reject();
      };
    });
  });
}

// Fonction pour synchroniser les requêtes en attente
function syncPendingRequests() {
  return new Promise((resolve, reject) => {
    const dbRequest = indexedDB.open(DB_NAME, 1);

    dbRequest.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
      }
    };

    dbRequest.onsuccess = (event) => {
      const db = event.target.result;
      // Vérifier que l'object store existe avant de créer la transaction
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        console.log('Service Worker: Object store non trouvé, rien à synchroniser');
        resolve();
        return;
      }
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);

      const getAllRequest = store.getAll();
      getAllRequest.onsuccess = () => {
        const pendingRequests = getAllRequest.result;

        if (pendingRequests.length === 0) {
          console.log('Aucune requête en attente à synchroniser');
          resolve();
          return;
        }

        console.log(`Synchronisation de ${pendingRequests.length} requêtes en attente`);

        const syncPromises = pendingRequests.map(requestData => {
          const { url, method, headers, body } = requestData;

          return fetch(url, {
            method: method,
            headers: new Headers(headers),
            body: method !== 'GET' && method !== 'HEAD' ? body : undefined,
            credentials: 'include'
          })
            .then(response => {
              if (response.ok) {
                // Supprimer la requête synchronisée
                const deleteRequest = store.delete(requestData.id);
                return new Promise((resolve) => {
                  deleteRequest.onsuccess = resolve;
                });
              }
            })
            .catch(error => {
              console.error('Erreur lors de la synchronisation de la requête:', error);
            });
        });

        Promise.all(syncPromises)
          .then(() => {
            console.log('Synchronisation terminée');
            resolve();
          })
          .catch(error => {
            console.error('Erreur lors de la synchronisation:', error);
            reject(error);
          });
      };

      getAllRequest.onerror = (error) => {
        console.error('Erreur lors de la récupération des requêtes en attente:', error);
        reject(error);
      };
    };

    dbRequest.onerror = (error) => {
      console.error('Erreur lors de l\'ouverture de la base de données IndexedDB:', error);
      reject(error);
    };
  });
}

// Écouter l'événement de synchronisation
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-pending-requests') {
    event.waitUntil(syncPendingRequests());
  }
});

// Écouter l'événement de connectivité
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'ONLINE_STATUS_CHANGE' && event.data.online) {
    // Lancer la synchronisation lorsque la connexion est rétablie
    self.registration.sync.register('sync-pending-requests')
      .catch(error => {
        console.error('Erreur lors de l\'enregistrement de la tâche de synchronisation:', error);
        // Fallback si l'API Sync n'est pas disponible
        syncPendingRequests();
      });
  }
});

// --- Support Web Push Notifications ---

self.addEventListener('push', (event) => {
  if (event.data) {
    try {
      const data = event.data.json();
      const options = {
        body: data.body,
        icon: '/logo_forets.png',
        badge: '/scodi-icon-192.png',
        vibrate: [100, 50, 100],
        data: {
          url: data.data?.url || '/alerts',
          alertId: data.data?.alertId
        },
        actions: [
          { action: 'view', title: 'Voir l\'alerte' },
          { action: 'close', title: 'Fermer' }
        ],
        tag: data.data?.alertId ? `alert-${data.data.alertId}` : 'general-alert',
        renotify: true
      };

      event.waitUntil(
        self.registration.showNotification(data.title || 'Nouvelle Alerte', options)
      );
    } catch (err) {
      console.error('Erreur lors du traitement de la notification push:', err);
    }
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action !== 'close') {
    const urlToOpen = event.notification.data.url;

    event.waitUntil(
      clients.matchAll({ type: 'window', includeUncontrolled: true })
        .then((windowClients) => {
          for (let client of windowClients) {
            if (client.url.includes(urlToOpen) && 'focus' in client) {
              return client.focus();
            }
          }
          if (clients.openWindow) {
            return clients.openWindow(urlToOpen);
          }
        })
    );
  }
});
