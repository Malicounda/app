import ws from 'k6/ws';
import { check } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import {
  BASE_URL,
  assertNonProductionTarget,
  buildRampingStages,
} from './lib/config.js';
import { loadTestUsers, authenticateUser } from './lib/auth.js';

/**
 * SCÉNARIO F — Socket.IO (Engine.IO v4 / Socket.IO v4 WebSocket direct)
 * Vérifie la tenue des connexions WebSocket simultanées sur /socket.io/?EIO=4&transport=websocket :
 * - Handshake Engine.IO v4 (réception paquet "0{...}")
 * - Connexion namespace "/" (envoi "40", réception "40{...}")
 * - Émission de l'événement 'authenticate' (envoi 42["authenticate", <userId>])
 * - Maintien de la connexion avec réponse aux pings Engine.IO ("2" -> "3")
 * - Déconnexion propre après durée définie (SOCKET_HOLD_MS, défaut 25s)
 */

assertNonProductionTarget();

const wsConnectDuration = new Trend('socketio_connect_duration_ms');
const wsPingsReceived = new Counter('socketio_pings_received');
const wsNotificationsReceived = new Counter('socketio_notifications_received');
const wsErrors = new Counter('socketio_errors');

const HOLD_MS = Number(__ENV.SOCKET_HOLD_MS || 25000);

export const options = {
  stages: buildRampingStages(),
  thresholds: {
    socketio_errors: ['count<10'],
    socketio_connect_duration_ms: ['p(95)<1000'],
    checks: ['rate>0.99'],
  },
};

export function setup() {
  const accounts = loadTestUsers();
  const sessions = [];
  for (let i = 0; i < accounts.length; i++) {
    const auth = authenticateUser(accounts[i], 2000 + i + 1);
    if (auth.ok) sessions.push(auth);
  }
  if (sessions.length === 0) {
    throw new Error('Aucun compte de test authentifié dans setup().');
  }
  return { sessions };
}

export default function (data) {
  const session = data.sessions[(__VU - 1) % data.sessions.length];
  const userId = session.user?.id || 0;
  const wsBase = BASE_URL.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  const url = `${wsBase}/socket.io/?EIO=4&transport=websocket`;

  const startedAt = Date.now();
  let handshakeOk = false;
  let namespaceOk = false;

  const res = ws.connect(url, { headers: { Origin: BASE_URL } }, (socket) => {
    socket.on('open', () => {
      wsConnectDuration.add(Date.now() - startedAt);
    });

    socket.on('message', (msg) => {
      if (typeof msg !== 'string') return;

      // Engine.IO OPEN packet (0{sid, pingInterval, pingTimeout})
      if (msg.startsWith('0')) {
        handshakeOk = true;
        // Connect Socket.IO default namespace with JWT auth payload
        socket.send(`40${JSON.stringify({ token: session.token })}`);
        return;
      }

      // Socket.IO CONNECT ACK (40{sid})
      if (msg.startsWith('40')) {
        namespaceOk = true;
        if (userId > 0) {
          socket.send(`42["authenticate",${userId}]`);
        }
        return;
      }

      // Engine.IO PING ("2") -> répondre PONG ("3")
      if (msg === '2') {
        wsPingsReceived.add(1);
        socket.send('3');
        return;
      }

      // Socket.IO CONNECT_ERROR (44{...}) ou auth_error applicatif
      if (msg.startsWith('44') || msg.startsWith('42["auth_error"')) {
        wsErrors.add(1);
        socket.close(1008);
        return;
      }

      // Événement Socket.IO (42["notification", ...])
      if (msg.startsWith('42["notification"')) {
        wsNotificationsReceived.add(1);
      }
    });

    socket.on('error', () => {
      wsErrors.add(1);
    });

    // Déconnexion propre après HOLD_MS
    socket.setTimeout(() => {
      socket.send('41'); // Socket.IO DISCONNECT namespace
      socket.close(1000);
    }, HOLD_MS);
  });

  check(res, {
    'WS HTTP 101 Switching Protocols': (r) => r && r.status === 101,
    'Engine.IO handshake reçu': () => handshakeOk,
    'Socket.IO namespace connecté': () => namespaceOk,
  });
}
