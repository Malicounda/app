import { jest } from '@jest/globals';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { Duplex } from 'stream';

const dbExecuteMock = jest.fn<(...args: any[]) => Promise<any>>(async () => []);

await jest.unstable_mockModule('../db.js', () => ({
  db: { execute: dbExecuteMock },
  pg: { query: jest.fn(async () => ({ rows: [] })) },
}));

await jest.unstable_mockModule('../storage.js', () => ({
  storage: {
    isSuperAdmin: jest.fn(async () => false),
    getUserDomainsByUserId: jest.fn(async () => [{ domain: 'CHASSE', active: true }]),
    isHunterDocumentLocked: jest.fn(async () => ({ locked: false })),
  },
}));

await jest.unstable_mockModule('../routes/middlewares/auth.middleware.js', () => ({
  isAuthenticated: (req: any, _res: any, next: any) => {
    req.user = { id: 42, role: 'hunter', hunterId: 77, isSuperAdmin: false };
    next();
  },
  isAdmin: (_req: any, _res: any, next: any) => next(),
}));

await jest.unstable_mockModule('../routes/middlewares/domain.middleware.js', () => ({
  checkDomain: () => (_req: any, _res: any, next: any) => next(),
  invalidateUserDomainsCache: jest.fn(),
}));

const readMessageAttachmentMock = jest.fn<(...args: any[]) => Promise<any>>(async () => null);

await jest.unstable_mockModule('../lib/messageAttachmentStorage.js', () => ({
  persistMessageAttachment: jest.fn(),
  readMessageAttachment: readMessageAttachmentMock,
}));

const carnetRoutes = (await import('../routes/carnet.routes.js')).default;
const huntingReportsRoutes = (await import('../routes/huntingReports.routes.js')).default;
const { generateUniqueActivityNumber } = await import('../lib/activityNumber.js');

const {
  computeSha256Hex,
  isOutboxManagedRequest,
  splitPhotoIntoChunks,
  HARVEST_CHUNK_SIZE_BYTES,
} = await import('../../shared/harvestPhotoTransfer.js');

const {
  CARNET_OFFLINE_TTL_MS,
  STORAGE_QUOTA_WARNING_RATIO,
  THUMB_CACHE_MAX_BYTES,
  OUTBOX_BACKOFF_BASE_MS,
  OUTBOX_BACKOFF_MAX_MS,
  evaluateStorageQuota,
  computeBackoffDelayMs,
  selectLruEvictions,
  mergeActivitiesWithOutbox,
  applyCursorPagination,
  assignDenseSequenceNumbers,
  compareCarnetActivitiesDesc,
  getCarnetActivityKey,
  mergeDeltaActivityLists,
  resolveHarvestQuantity,
} = await import('../../shared/carnetOfflineHelpers.js');

async function invokeApp(
  app: express.Express,
  urlPath: string,
  method: string = 'GET',
  headers: Record<string, string> = {},
  bodyObj?: any
): Promise<{ status: number; headers: Record<string, any>; body: Buffer; json: () => any }> {
  return new Promise((resolve, reject) => {
    const rawBody = bodyObj !== undefined ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : null;
    const socket: any = new Duplex({
      read() {},
      write(_chunk, _enc, cb) {
        cb();
      },
    });
    socket.remoteAddress = '127.0.0.1';
    socket.encrypted = false;

    const req = new http.IncomingMessage(socket);
    req.url = urlPath;
    req.method = method;
    req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    if (rawBody) {
      req.headers['content-type'] = 'application/json';
      req.headers['content-length'] = String(rawBody.length);
    }

    const res = new http.ServerResponse(req);
    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    (res as any).write = (chunk: any, ...args: any[]) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return (origWrite as any)(chunk, ...args);
    };
    (res as any).end = (chunk?: any, ...args: any[]) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const ret = (origEnd as any)(chunk, ...args);
      const body = Buffer.concat(chunks);
      const normHeaders: Record<string, any> = {};
      for (const [k, v] of Object.entries(res.getHeaders())) {
        normHeaders[k.toLowerCase()] = v;
      }
      resolve({
        status: res.statusCode,
        headers: normHeaders,
        body,
        json: () => JSON.parse(body.toString('utf8')),
      });
      return ret;
    };

    try {
      (app as any).handle(req, res, reject);
      if (rawBody) {
        req.push(rawBody);
      }
      req.push(null);
    } catch (err) {
      reject(err);
    }
  });
}

describe('Lot 2 - Étape 1 : Intégrité binaire photo hors-ligne & exclusion FormData outbox', () => {
  test('isOutboxManagedRequest identifie les routes carnet/chunk et le header X-Outbox-Managed', () => {
    expect(isOutboxManagedRequest('/api/hunting-reports')).toBe(true);
    expect(isOutboxManagedRequest('https://syscodi.org/api/v1/hunting-reports')).toBe(true);
    expect(isOutboxManagedRequest('/api/attachments/chunk')).toBe(true);
    expect(isOutboxManagedRequest('/api/custom', { 'X-Outbox-Managed': '1' })).toBe(true);
    expect(isOutboxManagedRequest('/api/alerts')).toBe(false);
  });

  test('Non-régression octet pour octet : photo prise hors-ligne découpée, vérifiée SHA-256 et réassemblée à l’identique', async () => {
    // Simule une photo WebP compressée de ~1,15 Mo (dépasse le seuil 500 Ko -> 3 morceaux)
    const originalBytes = crypto.randomBytes(1_150_000);
    const originalSha = await computeSha256Hex(originalBytes);

    // 1. Persistance locale simulée (clone Blob/Uint8Array comme IndexedDB)
    const localBlob = new Blob([originalBytes], { type: 'image/webp' });
    const storedBytes = new Uint8Array(await localBlob.arrayBuffer());

    // 2. Découpage en morceaux avec contrôle SHA-256 par morceau + simulation reprise après coupure au morceau 1
    const slices = splitPhotoIntoChunks(storedBytes, HARVEST_CHUNK_SIZE_BYTES);
    expect(slices.length).toBe(3);

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scodi-chunk-test-'));
    try {
      const receivedHashes: string[] = [];
      for (const slice of slices) {
        const clientHash = await computeSha256Hex(slice.bytes);
        // Côté serveur : vérification SHA-256 identique à /api/attachments/chunk
        const serverHash = crypto.createHash('sha256').update(slice.bytes).digest('hex');
        expect(serverHash).toBe(clientHash);
        receivedHashes.push(serverHash);
        fs.writeFileSync(path.join(tempDir, `chunk-${slice.chunkIndex}`), slice.bytes);
      }

      // 3. Réassemblage serveur et vérification octet pour octet
      const reassembled = Buffer.concat(
        slices.map((s) => fs.readFileSync(path.join(tempDir, `chunk-${s.chunkIndex}`)))
      );
      expect(Buffer.compare(reassembled, originalBytes)).toBe(0);
      expect(await computeSha256Hex(reassembled)).toBe(originalSha);
      expect(receivedHashes).toHaveLength(3);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test('Photo <= 500 Ko envoyée en 1 seul morceau direct', () => {
    const smallPhoto = new Uint8Array(120_000);
    const slices = splitPhotoIntoChunks(smallPhoto);
    expect(slices).toHaveLength(1);
    expect(slices[0].totalChunks).toBe(1);
    expect(slices[0].bytes.byteLength).toBe(120_000);
  });
});

describe('Lot 2 - Étape 2 : Stockage local IndexedDB v7, quota 80 % et purge LRU 50 Mo', () => {
  test('Schéma IndexedDB v7 déclare carnet_cache, harvest_outbox et harvest_photos sans supprimer les stores existants', () => {
    const pwaSource = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'lib', 'pwaUtils.ts'),
      'utf8'
    );
    expect(pwaSource).toMatch(/const\s+DB_VERSION\s*=\s*7\s*;/);
    expect(pwaSource).toContain("name: 'carnet_cache'");
    expect(pwaSource).toContain("name: 'harvest_outbox'");
    expect(pwaSource).toContain("name: 'harvest_photos'");
    // Les stores existants doivent rester intacts dans STORES_CONFIG (migration non destructive)
    for (const existingStore of ['permits', 'hunters', 'activities', 'alerts', 'messages', 'pendingSync', 'apiCache']) {
      expect(pwaSource).toContain(`name: '${existingStore}'`);
    }
    expect(CARNET_OFFLINE_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });

  test('Surveillance quota navigator.storage.estimate() : alerte à 80 % et critique à 95 %', () => {
    expect(STORAGE_QUOTA_WARNING_RATIO).toBe(0.8);

    const ok = evaluateStorageQuota(50 * 1024 * 1024, 100 * 1024 * 1024);
    expect(ok.supported).toBe(true);
    expect(ok.usagePercent).toBe(50);
    expect(ok.isWarning).toBe(false);
    expect(ok.isCritical).toBe(false);

    const warning = evaluateStorageQuota(80 * 1024 * 1024, 100 * 1024 * 1024);
    expect(warning.usagePercent).toBe(80);
    expect(warning.isWarning).toBe(true);
    expect(warning.isCritical).toBe(false);

    const critical = evaluateStorageQuota(96 * 1024 * 1024, 100 * 1024 * 1024);
    expect(critical.usagePercent).toBe(96);
    expect(critical.isWarning).toBe(true);
    expect(critical.isCritical).toBe(true);

    const unsupported = evaluateStorageQuota(0, 0);
    expect(unsupported.supported).toBe(false);
    expect(unsupported.isWarning).toBe(false);
  });

  test('Purge LRU du cache vignettes borné à 50 Mo', () => {
    expect(THUMB_CACHE_MAX_BYTES).toBe(50 * 1024 * 1024);
    const evictions = selectLruEvictions(
      [
        { id: 't1', sizeBytes: 20 * 1024 * 1024, lastAccessedAt: 100 },
        { id: 't2', sizeBytes: 20 * 1024 * 1024, lastAccessedAt: 200 },
        { id: 't3', sizeBytes: 20 * 1024 * 1024, lastAccessedAt: 300 },
      ],
      THUMB_CACHE_MAX_BYTES
    );
    expect(evictions).toEqual(['t1']); // 60 Mo -> supprime le plus ancien (t1), reste 40 Mo <= 50 Mo
  });

  test('Backoff exponentiel outbox (2s, 4s, 8s ... max 5 min) avec jitter ±20 %', () => {
    expect(OUTBOX_BACKOFF_BASE_MS).toBe(2000);
    expect(OUTBOX_BACKOFF_MAX_MS).toBe(300000);
    expect(computeBackoffDelayMs(1, () => 0.5)).toBe(2000);
    expect(computeBackoffDelayMs(2, () => 0.5)).toBe(4000);
    expect(computeBackoffDelayMs(3, () => 0.5)).toBe(8000);
    expect(computeBackoffDelayMs(1, () => 0)).toBe(1600);
    expect(computeBackoffDelayMs(1, () => 1)).toBe(2400);
    expect(computeBackoffDelayMs(15, () => 1)).toBe(300000);
  });

  test('Fusion instantanée snapshot serveur + outbox locale sans doublon', () => {
    const serverList = [{ id: 101, species_name: 'Phacochère', status: 'pending' }];
    const outbox = [
      {
        clientId: 'uuid-pending',
        userId: 7,
        role: 'hunter' as const,
        hunterId: 10,
        guideId: null,
        status: 'pending' as const,
        payload: { permitNumber: 'P-1', speciesId: 'custom', nom_espece: 'Pintade', quantity: 2 },
        photoId: 'outbox:uuid-pending',
        photoName: 'p.webp',
        photoMime: 'image/webp',
        photoSizeBytes: 50000,
        photoSha256: 'abc',
        photoStorageKey: null,
        uploadedChunks: [],
        uploadProgress: 0,
        attempts: 0,
        nextRetryAt: null,
        lastError: null,
        conflictCode: null,
        serverActivityId: null,
        createdAt: 2000,
        updatedAt: 2000,
      },
      {
        clientId: 'uuid-synced',
        userId: 7,
        role: 'hunter' as const,
        hunterId: 10,
        guideId: null,
        status: 'synced' as const,
        payload: { permitNumber: 'P-1', speciesId: '1', nom_espece: 'Phacochère', quantity: 1 },
        photoId: null,
        photoName: 's.webp',
        photoMime: 'image/webp',
        photoSizeBytes: 40000,
        photoSha256: 'def',
        photoStorageKey: 'k1',
        uploadedChunks: [0],
        uploadProgress: 100,
        attempts: 1,
        nextRetryAt: null,
        lastError: null,
        conflictCode: null,
        serverActivityId: 101,
        createdAt: 1000,
        updatedAt: 1500,
      },
    ];
    const merged = mergeActivitiesWithOutbox(serverList, outbox);
    expect(merged).toHaveLength(2);
    expect(merged[0].id).toBe('local:uuid-pending');
    expect(merged[0].isOptimistic).toBe(true);
    expect(merged[0].quantity).toBe(2);
    expect(merged[1].id).toBe(101);
  });

  test('resolveHarvestQuantity préserve la quantité saisie pour les espèces non taxables et applique le quota pour les espèces taxables', () => {
    // Non taxable avec remaining=0 ne doit JAMAIS être écrasée à 1
    expect(resolveHarvestQuantity('5', false, 0)).toBe(5);
    expect(resolveHarvestQuantity(3, false, undefined)).toBe(3);
    // Espèce taxable respecte le quota restant
    expect(resolveHarvestQuantity('3', true, 5)).toBe(3);
    expect(resolveHarvestQuantity('7', true, 2)).toBe(2);
    // Valeurs invalides / vides retombent proprement sur 1
    expect(resolveHarvestQuantity('', false, 0)).toBe(1);
    expect(resolveHarvestQuantity('0', false, 0)).toBe(1);
  });
});

describe('Lot 2 - Étape 3 : Ouverture instantanée, bootstrap/sync ETag 304, curseur et micro-optimisations', () => {
  beforeEach(() => {
    dbExecuteMock.mockReset();
    dbExecuteMock.mockResolvedValue([]);
  });

  test('Pagination par curseur stable & déduplication delta', () => {
    const rows = [
      { id: 1, source_type: 'direct_declaration', created_at: '2026-12-01T10:00:00Z' },
      { id: 2, source_type: 'direct_declaration', created_at: '2026-12-02T10:00:00Z' },
      { id: 3, source_type: 'direct_declaration', created_at: '2026-12-03T10:00:00Z' },
    ];
    const page1 = applyCursorPagination(rows, 2, null);
    expect(page1.items.map((i) => i.id)).toEqual([3, 2]);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();

    const page2 = applyCursorPagination(rows, 2, page1.nextCursor);
    expect(page2.items.map((i) => i.id)).toEqual([1]);
    expect(page2.hasMore).toBe(false);
    expect(page2.nextCursor).toBeNull();

    const merged = mergeDeltaActivityLists(page1.items, [
      { id: 2, source_type: 'direct_declaration', created_at: '2026-12-02T10:00:00Z', status: 'approved' },
      { id: 1, source_type: 'direct_declaration', created_at: '2026-12-01T10:00:00Z' },
    ]);
    expect(merged).toHaveLength(3);
    expect(merged.find((m) => m.id === 2)?.status).toBe('approved');
  });

  test('Numérotation continue sans trou après suppression, modification de date ou validation tardive d’une déclaration rejetée', () => {
    // Cas réel : déclaration du 24/12/2026 rejetée puis validée plus tard le 28/12/2026 (created_at > hunting_date)
    const initial = [
      { id: 101, source_type: 'guide_declaration', hunting_date: '2026-12-23T09:00:00Z', created_at: '2026-12-23T09:00:00Z' },
      { id: 102, source_type: 'guide_declaration', hunting_date: '2026-12-24T08:00:00Z', created_at: '2026-12-24T08:00:00Z' },
      { id: 103, source_type: 'guide_declaration', hunting_date: '2026-12-24T10:00:00Z', created_at: '2026-12-28T15:00:00Z' }, // validée tardivement
      { id: 104, source_type: 'guide_declaration', hunting_date: '2026-12-24T14:00:00Z', created_at: '2026-12-24T14:00:00Z' },
      { id: 105, source_type: 'direct_declaration', hunting_date: '2026-12-25T11:00:00Z', created_at: '2026-12-25T11:00:00Z' },
    ];

    const ordered = assignDenseSequenceNumbers(initial);
    // L'ordre doit suivre strictement hunting_date DESC (et non sauter à 5 pour l'item 103 validé le 28/12)
    expect(ordered.map((r) => r.id)).toEqual([105, 104, 103, 102, 101]);
    expect(ordered.map((r) => r.sequence_number)).toEqual([5, 4, 3, 2, 1]);

    // Parité stricte entre tableau Admin (compareCarnetActivitiesDesc) et Carnet mobile (applyCursorPagination)
    const adminSorted = [...initial].sort(compareCarnetActivitiesDesc);
    const carnetPage = applyCursorPagination(initial, 20, null);
    expect(adminSorted.map((r) => r.id)).toEqual(carnetPage.items.map((r) => r.id));

    // Suppression de la déclaration #3 (id 103) -> réorganisation dense 4..1 sans trou
    const afterDelete = initial.filter((r) => r.id !== 103);
    const reordered = assignDenseSequenceNumbers(afterDelete);
    expect(reordered.map((r) => r.id)).toEqual([105, 104, 102, 101]);
    expect(reordered.map((r) => r.sequence_number)).toEqual([4, 3, 2, 1]);

    // Fusion delta avec liveKeys + sequenceOverrides : purge la ligne supprimée (103) et réaligne les numéros en cache
    const overrides: Record<string, number> = {};
    for (const row of reordered) {
      overrides[getCarnetActivityKey(row)] = row.sequence_number;
    }
    const syncedCache = mergeDeltaActivityLists(ordered, [], {
      liveKeys: reordered.map((r) => getCarnetActivityKey(r)),
      sequenceOverrides: overrides,
    });
    expect(syncedCache.map((r) => r.id)).toEqual([105, 104, 102, 101]);
    expect(syncedCache.map((r) => r.sequence_number)).toEqual([4, 3, 2, 1]);
  });

  test('GET /api/carnet/bootstrap renvoie un payload léger + ETag et supporte 304 Not Modified', async () => {
    const app = express();
    app.use('/api/carnet', carnetRoutes);

    const first = await invokeApp(app, '/api/carnet/bootstrap?limit=20');
    expect(first.status).toBe(200);
    expect(first.headers.etag).toBeTruthy();
    const json = first.json();
    expect(json.role).toBe('hunter');
    expect(json.hunterId).toBe(77);
    expect(Array.isArray(json.species)).toBe(true);
    expect(Array.isArray(json.activities)).toBe(true);

    const second = await invokeApp(app, '/api/carnet/bootstrap?limit=20', 'GET', {
      'if-none-match': String(first.headers.etag),
    });
    expect(second.status).toBe(304);
    expect(second.body.length).toBe(0);
  });

  test('GET /api/carnet/sync?since=... renvoie changed:false minimal puis 304 Not Modified si ETag identique', async () => {
    const app = express();
    app.use('/api/carnet', carnetRoutes);

    const since = new Date(Date.now() + 60_000).toISOString();
    const first = await invokeApp(app, `/api/carnet/sync?since=${encodeURIComponent(since)}`);
    expect(first.status).toBe(200);
    const json = first.json();
    expect(json.changed).toBe(false);
    expect(json.deltaActivities).toEqual([]);
    expect(first.headers.etag).toBeTruthy();

    const second = await invokeApp(app, `/api/carnet/sync?since=${encodeURIComponent(since)}`, 'GET', {
      'if-none-match': String(first.headers.etag),
    });
    expect(second.status).toBe(304);

    // Non-régression postgres.js : aucun objet Date brut ne doit être interpolé dans sql`...`
    for (const [sqlArg] of dbExecuteMock.mock.calls) {
      const chunks: any[] = (sqlArg as any)?.queryChunks || [];
      for (const chunk of chunks) {
        if (chunk && typeof chunk === 'object' && 'value' in chunk) {
          expect(chunk.value instanceof Date).toBe(false);
        } else {
          expect(chunk instanceof Date).toBe(false);
        }
      }
    }
  });

  test('Micro-optimisations validées : GuideDashboard ?includePhoto=false et URL photo unifiée dans HuntingActivities', () => {
    const guideDashSrc = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'pages', 'Guides', 'GuideDashboard.tsx'),
      'utf8'
    );
    expect(guideDashSrc).toContain('/api/guides/${user?.id}?includePhoto=false');

    const activitiesSrc = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'pages', 'Activites chasse', 'HuntingActivities.tsx'),
      'utf8'
    );
    const getPhotoMatches = activitiesSrc.match(/getActivityPhotoUrl\(activity\)/g) || [];
    // Utilisé sur la carte ET partagé dans la modale détail (aperçu + visionneuse plein écran)
    expect(getPhotoMatches.length).toBeGreaterThanOrEqual(2);
    expect(activitiesSrc).toContain('serverPhotoUrl');

    // CORS serveur : autoriser X-Outbox-Managed, If-None-Match et exposer ETag pour les APK Capacitor (Origin: https://localhost)
    const serverIndexSrc = fs.readFileSync(path.join(process.cwd(), 'server', 'index.ts'), 'utf8');
    expect(serverIndexSrc).toContain('X-Outbox-Managed');
    expect(serverIndexSrc).toContain('If-None-Match');
    expect(serverIndexSrc).toContain("'ETag'");
  });
});

describe('Lot 2 - Étape 4 : Enregistrement optimiste (< 200 ms, UUID clientId, zéro perte photo/saisie)', () => {
  test('HuntingReports enregistre via enqueueHarvestOptimistic sans mutation réseau bloquante et génère un UUID', async () => {
    const reportsSrc = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'pages', 'Activites chasse', 'HuntingReports.tsx'),
      'utf8'
    );
    expect(reportsSrc).toContain('enqueueHarvestOptimistic');
    expect(reportsSrc).not.toContain('submitReportMutation');

    // Enchaînement continu sur la page de déclaration : autoSubmitReport ne referme pas le formulaire
    const autoSubmitMatch = reportsSrc.match(/const autoSubmitReport = async[\s\S]*?finally\s*\{[\s\S]*?\};/);
    expect(autoSubmitMatch?.[0]).toBeTruthy();
    expect(autoSubmitMatch?.[0]).not.toContain('setShowForm(false)');

    // Capture 1 (HuntingActivities) s'actualise en temps réel sur synchro outbox + worker met à jour snapshot avant 'synced'
    const activitiesSrc = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'pages', 'Activites chasse', 'HuntingActivities.tsx'),
      'utf8'
    );
    expect(activitiesSrc).toContain("window.addEventListener('carnet-synced-item'");
    const workerSrc = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'lib', 'harvestOutboxWorker.ts'),
      'utf8'
    );
    expect(workerSrc).toContain('upsertSnapshotActivityAfterSync');

    const enqueueSrc = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'lib', 'carnetOutboxEnqueue.ts'),
      'utf8'
    );
    expect(enqueueSrc).toContain('generateUUID()');
    expect(enqueueSrc).toContain('savePendingHarvestPhoto');
    expect(enqueueSrc).toContain('putOutboxItem');
    // Aucune destruction de la photo locale à l'enqueue (la purge se fait uniquement après confirmation serveur)
    expect(enqueueSrc).not.toContain('deleteHarvestPhoto');
  });

  test('Mesure locale optimiste : hachage SHA-256 + création tâche outbox pour photo compressée < 200 ms', async () => {
    const t0 = performance.now();
    const fakeCompressedPhoto = crypto.randomBytes(120 * 1024); // ~120 Ko WebP 1280px q0.75
    const sha256 = await computeSha256Hex(fakeCompressedPhoto);
    const clientId = crypto.randomUUID();
    const merged = mergeActivitiesWithOutbox([], [
      {
        clientId,
        userId: 42,
        role: 'hunter',
        hunterId: 77,
        guideId: null,
        status: 'pending',
        payload: { permitNumber: 'P-42', speciesId: 3, nom_espece: 'Pintade', quantity: 1 },
        photoId: `outbox:${clientId}`,
        photoName: 'capture.webp',
        photoMime: 'image/webp',
        photoSizeBytes: fakeCompressedPhoto.byteLength,
        photoSha256: sha256,
        photoStorageKey: null,
        uploadedChunks: [],
        uploadProgress: 0,
        attempts: 0,
        nextRetryAt: null,
        lastError: null,
        conflictCode: null,
        serverActivityId: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ]);
    const elapsedMs = performance.now() - t0;

    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe(`local:${clientId}`);
    expect(merged[0].syncStatus).toBe('pending');
    expect(elapsedMs).toBeLessThan(200);
  });
});

describe('Lot 2 - Étape 5 : Outbox 2 étapes, mode JSON photoStorageKey, idempotence, conflits 409/422 et SEQUENCE SQL', () => {
  beforeEach(() => {
    dbExecuteMock.mockReset();
    dbExecuteMock.mockResolvedValue([]);
    readMessageAttachmentMock.mockReset();
    readMessageAttachmentMock.mockResolvedValue(null);
  });

  test('generateUniqueActivityNumber utilise la SEQUENCE PostgreSQL hunting_activities_seq et évite la race condition COUNT(*)', async () => {
    dbExecuteMock.mockResolvedValueOnce([{ seq: '128' }]);
    const num = await generateUniqueActivityNumber(77);
    const year = new Date().getFullYear();
    expect(num).toBe(`H77-${year}-0128`);

    const sqlFile = fs.readFileSync(
      path.join(process.cwd(), 'deploy', 'sql', '05_lot2_activity_number_seq.sql'),
      'utf8'
    );
    expect(sqlFile).toContain('CREATE SEQUENCE IF NOT EXISTS public.hunting_activities_seq');
    expect(sqlFile).toContain('CREATE INDEX CONCURRENTLY IF NOT EXISTS');

    const rollbackFile = fs.readFileSync(
      path.join(process.cwd(), 'deploy', 'sql', '05_lot2_activity_number_seq_rollback.sql'),
      'utf8'
    );
    expect(rollbackFile).toContain('DROP SEQUENCE IF EXISTS public.hunting_activities_seq');
  });

  test('POST /api/hunting-reports accepte JSON photoStorageKey + vérifie SHA-256 et crée l’activité avec activityNumber', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/hunting-reports', huntingReportsRoutes);

    const photoBuf = crypto.randomBytes(64 * 1024);
    const sha = crypto.createHash('sha256').update(photoBuf).digest('hex');
    readMessageAttachmentMock.mockResolvedValueOnce({ buffer: photoBuf, size: photoBuf.length });

    let insertedPhotoB64: string | null = null;
    dbExecuteMock.mockImplementation(async (q: any) => {
      const txt = JSON.stringify(q || {});
      if (txt.includes('FROM permits')) {
        return [{ id: 10, status: 'active', expiry_date: '2099-12-31' }];
      }
      if (txt.includes('FROM domaines')) return [{ id: 1 }];
      if (txt.includes('nextval')) return [{ seq: 55 }];
      if (txt.includes('INSERT INTO hunting_activities')) {
        // Vérifier que les octets lus via photoStorageKey sont bien encodés intégralement
        const vals = q?.queryChunks?.map((c: any) => (typeof c?.value === 'string' ? c.value : c)) || [];
        const b64Candidate = vals.find((v: any) => typeof v === 'string' && v.length > 10000);
        if (b64Candidate) insertedPhotoB64 = b64Candidate;
        return [{ id: 901, created_at: new Date().toISOString() }];
      }
      return [];
    });

    const resp = await invokeApp(
      app,
      '/api/hunting-reports',
      'POST',
      { 'X-Idempotency-Key': 'uuid-step5-test-1' },
      {
        permitNumber: 'P-2026-01',
        speciesId: 'custom',
        sex: 'Mâle',
        coordinates: '14.6928, -17.4467',
        quantity: 1,
        hunterId: 77,
        photoStorageKey: 'harvest_uuid_step5_test',
        photoName: 'capture.webp',
        photoMime: 'image/webp',
        photoSha256: sha,
      }
    );

    expect(resp.status).toBe(201);
    const body = resp.json();
    expect(body.ok).toBe(true);
    expect(body.id).toBe(901);
    expect(body.activityNumber).toContain('H77-');
    expect(insertedPhotoB64).toBe(photoBuf.toString('base64'));
  });

  test('POST /api/hunting-reports renvoie 422 si photoSha256 corrompu et 409 si permis expiré (état Conflit non destructif)', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/hunting-reports', huntingReportsRoutes);

    const photoBuf = crypto.randomBytes(8 * 1024);
    readMessageAttachmentMock.mockResolvedValueOnce({ buffer: photoBuf, size: photoBuf.length });

    const mismatchResp = await invokeApp(
      app,
      '/api/hunting-reports',
      'POST',
      {},
      {
        permitNumber: 'P-2026-01',
        speciesId: 'custom',
        sex: 'Mâle',
        coordinates: '14.6928, -17.4467',
        quantity: 1,
        hunterId: 77,
        photoStorageKey: 'harvest_bad_sha',
        photoSha256: '0'.repeat(64),
      }
    );
    expect(mismatchResp.status).toBe(422);

    dbExecuteMock.mockImplementationOnce(async () => []); // resolveAdministrativeAreas -> skip
    dbExecuteMock.mockImplementation(async (q: any) => {
      const txt = JSON.stringify(q || {});
      if (txt.includes('FROM permits')) {
        return [{ id: 10, status: 'active', expiry_date: '2020-01-01' }];
      }
      return [];
    });

    const expiredResp = await invokeApp(
      app,
      '/api/hunting-reports',
      'POST',
      {},
      {
        permitNumber: 'P-EXPIRED',
        speciesId: 'custom',
        sex: 'Mâle',
        coordinates: '14.6928, -17.4467',
        quantity: 1,
        hunterId: 77,
      }
    );
    expect(expiredResp.status).toBe(409);
  });

  test('Worker outbox client respecte 1 upload photo à la fois, pause 401, conflit 409/422 et garde OTA Capacitor', () => {
    const workerSrc = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'lib', 'harvestOutboxWorker.ts'),
      'utf8'
    );
    expect(workerSrc).toContain("status === 'conflict'");
    expect(workerSrc).toContain('authPaused = true');
    expect(workerSrc).toContain("Capacitor?.isPluginAvailable?.('App')");
    expect(workerSrc).toContain("'X-Idempotency-Key': item.clientId");
    expect(workerSrc).toContain('/api/attachments/chunk/status');
  });
});

describe('Lot 2 - Étape 6 : Bandeau en-tête, badges par carte et résolution des conflits UI', () => {
  test('CarnetSyncBanner expose tous les badges requis, la progression, Corriger et Supprimer avec confirmation', () => {
    const bannerSrc = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'components', 'carnet', 'CarnetSyncBanner.tsx'),
      'utf8'
    );
    expect(bannerSrc).toContain('En attente');
    expect(bannerSrc).toContain('Envoi...');
    expect(bannerSrc).toContain('Envoyé');
    expect(bannerSrc).toContain('Action requise');
    expect(bannerSrc).toContain('Corriger');
    expect(bannerSrc).toContain('Supprimer définitivement');
    expect(bannerSrc).toContain('AlertDialog');
    expect(bannerSrc).toContain('Synchroniser maintenant');

    const reportsSrc = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'pages', 'Activites chasse', 'HuntingReports.tsx'),
      'utf8'
    );
    expect(reportsSrc).toContain('<CarnetSyncBanner');

    const activitiesSrc = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'pages', 'Activites chasse', 'HuntingActivities.tsx'),
      'utf8'
    );
    expect(activitiesSrc).toContain('<CarnetSyncBanner');
    expect(activitiesSrc).toContain('<CarnetHarvestStatusBadge');
  });
});

describe('Lot 2 - Étape 7 : Réduction du polling par événements Socket.IO + fallback 120 s', () => {
  test('emitSocketEventToUser émet sur tous les sockets ouverts d’un utilisateur sans jeter si io absent', async () => {
    const { emitSocketEventToUser } = await import('../lib/socketEvents.js');
    const emitted: Array<{ sid: string; ev: string; payload: any }> = [];
    const fakeApp = {
      io: {
        to: (sid: string) => ({
          emit: (ev: string, payload: any) => emitted.push({ sid, ev, payload }),
        }),
      },
      userSockets: new Map<number, string[]>([[42, ['sock-1', 'sock-2']]]),
    };

    const count = emitSocketEventToUser(fakeApp, 42, 'carnet:updated', { action: 'created' });
    expect(count).toBe(2);
    expect(emitted).toHaveLength(2);
    expect(emitted[0].ev).toBe('carnet:updated');
    expect(emitSocketEventToUser({}, 42, 'carnet:updated', {})).toBe(0);
  });

  test('unread-count et hunting-activities coupent le polling quand WebSocket est connectée et gardent fallback 120 s', () => {
    const notifHook = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'hooks', 'use-notifications.ts'),
      'utf8'
    );
    expect(notifHook).toContain('SLOW_POLLING_FALLBACK_MS = 120_000');
    expect(notifHook).toContain("socket.on('carnet:updated'");
    expect(notifHook).toContain("socket.on('unread:updated'");

    for (const rel of [
      'client/src/lib/hooks/useUnreadNotifications.ts',
      'client/src/lib/hooks/useUnreadMessages.ts',
      'client/src/components/layout/MainLayout.tsx',
      'client/src/components/layout/AgentTopHeader.tsx',
      'client/src/components/layout/Sidebar.tsx',
      'client/src/pages/Activites chasse/HuntingActivities.tsx',
    ]) {
      const src = fs.readFileSync(path.join(process.cwd(), ...rel.split('/')), 'utf8');
      expect(src).toContain('SLOW_POLLING_FALLBACK_MS');
      expect(src).toContain('!socketConnected ? SLOW_POLLING_FALLBACK_MS : false');
    }
  });
});

describe('Lot 2 - Étape 8 : Sécurité déconnexion, purge /api/attachments & 50 Mo LRU, zéro ?token= dans URL carnet', () => {
  test('stripTokenQueryParam supprime ?token= et &token= en conservant les autres paramètres de cache', async () => {
    const { stripTokenQueryParam } = await import('../../shared/carnetOfflineHelpers.js');
    expect(
      stripTokenQueryParam('/api/hunting-activities/12/photo?source_type=direct&token=eyJhbGciOiJIUzI1NiJ9.abc&is_validated=true')
    ).toBe('/api/hunting-activities/12/photo?source_type=direct&is_validated=true');
    expect(stripTokenQueryParam('/api/hunting-reports/8/photo?token=secret.jwt')).toBe('/api/hunting-reports/8/photo');
    expect(stripTokenQueryParam('/api/settings/species/4/photo?format=raw&v=123')).toBe(
      '/api/settings/species/4/photo?format=raw&v=123'
    );
  });

  test('Aucune page du carnet ne place ?token= dans les URL d’images et utilise AuthenticatedImage', () => {
    for (const rel of [
      'client/src/pages/Activites chasse/HuntingActivities.tsx',
      'client/src/pages/Activites chasse/HuntingReports.tsx',
      'client/src/pages/Activites chasse/HuntingDeclarations.tsx',
    ]) {
      const src = fs.readFileSync(path.join(process.cwd(), ...rel.split('/')), 'utf8');
      expect(src).not.toMatch(/token=\$/);
      expect(src).not.toMatch(/\?token=/);
      expect(src).toContain('AuthenticatedImage');
    }

    const authImgSrc = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'components', 'carnet', 'AuthenticatedImage.tsx'),
      'utf8'
    );
    expect(authImgSrc).toContain('authenticatedFetch');
    expect(authImgSrc).toContain('saveThumbCachePhoto');
  });

  test('AuthContext bloque logout si pending > 0, purge carnet + /api/attachments sur logout confirmé ou changement de compte', () => {
    const authCtx = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'contexts', 'AuthContext.tsx'),
      'utf8'
    );
    expect(authCtx).toContain('getPendingHarvestCount');
    expect(authCtx).toContain('carnet-logout-blocked');
    expect(authCtx).toContain('wipeCarnetOfflineData');
    expect(authCtx).toContain('prevUser?.id && Number(prevUser.id) !== Number(response.user.id)');

    const dbSrc = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'lib', 'carnetOfflineDb.ts'),
      'utf8'
    );
    expect(dbSrc).toContain("url.includes('/api/attachments')");
    expect(dbSrc).toContain('enforceThumbCacheCap(THUMB_CACHE_MAX_BYTES)');

    const workerSrc = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'lib', 'harvestOutboxWorker.ts'),
      'utf8'
    );
    expect(workerSrc).toContain('deleteHarvestPhoto(current.photoId)');
  });
});
