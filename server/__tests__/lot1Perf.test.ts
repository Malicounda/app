import { jest } from '@jest/globals';
import express from 'express';
import http from 'http';
import { Duplex } from 'stream';

// ---------------------------------------------------------------------------
// Mocks DB + Auth/Domain pour tester les routes Express sans BDD externe
// ---------------------------------------------------------------------------
const dbExecuteMock = jest.fn<(...args: any[]) => Promise<any>>(async () => []);
const pgQueryMock = jest.fn<(...args: any[]) => Promise<any>>(async () => ({ rows: [] }));

await jest.unstable_mockModule('../db.js', () => ({
  db: { execute: dbExecuteMock },
  pg: { query: pgQueryMock },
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
    req.user = { id: 8, role: 'hunting-guide', guideId: 1, isSuperAdmin: false };
    next();
  },
  isAdmin: (_req: any, _res: any, next: any) => next(),
}));

await jest.unstable_mockModule('../routes/middlewares/domain.middleware.js', () => ({
  checkDomain: () => (_req: any, _res: any, next: any) => next(),
  invalidateUserDomainsCache: jest.fn(),
}));

const {
  computeScaledDimensions,
  compressVideoFrameToPhoto,
  compressImageFileToWebp,
  compressImageFileToDataUrlWebp,
  compressImageFilesToWebp,
  resolveImageMime,
  isImageUploadFile,
} = await import('../../shared/imageCompression.js');
const {
  getContrevenantDetails,
  getContrevenantPhoto,
  getContrevenantPieceIdentite,
} = await import('../controllers/infractions.controller.js');
const { sendCachedBinary } = await import('../lib/httpMediaCache.js');
const settingsRoutes = (await import('../routes/settings.routes.js')).default;
const guidesRoutes = (await import('../routes/guides.routes.js')).default;
const declarationEspecesRoutes = (await import('../routes/declaration-especes.routes.js')).default;
const huntingActivitiesRoutes = (await import('../routes/hunting-activities.routes.js')).default;
const { downloadAttachment } = await import('../controllers/hunterAttachments.controller.js');

/** Extrait la chaîne SQL brute d'un objet Drizzle sql`...` pour les assertions de requêtes. */
function flattenDrizzleSql(queryObj: any): string {
  if (!queryObj) return '';
  if (typeof queryObj === 'string') return queryObj;
  if (Array.isArray(queryObj.value)) return queryObj.value.join('');
  if (Array.isArray(queryObj.queryChunks)) {
    return queryObj.queryChunks.map(flattenDrizzleSql).join('');
  }
  return '';
}

/** Invocation in-memory d'une app Express (zéro socket TCP, compatible sandbox & CI). */
async function invokeApp(
  app: express.Express,
  urlPath: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; headers: Record<string, any>; body: Buffer; json: () => any }> {
  return new Promise((resolve, reject) => {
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
    req.method = 'GET';
    req.headers = Object.fromEntries(
      Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
    );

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
      const rawHeaders = res.getHeaders();
      const normHeaders: Record<string, any> = {};
      for (const [k, v] of Object.entries(rawHeaders)) {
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
      app(req as any, res as any);
    } catch (err) {
      reject(err);
    }
  });
}

// ---------------------------------------------------------------------------
// 1. Tests imageCompression (1280px max, WebP / repli JPEG, qualité 0.75)
// ---------------------------------------------------------------------------
describe('Lot 1 - imageCompression (1280px, WebP/JPEG 0.75)', () => {
  test('computeScaledDimensions redimensionne proportionnellement sans jamais agrandir', () => {
    expect(computeScaledDimensions(4032, 3024, 1280)).toEqual({ width: 1280, height: 960 });
    expect(computeScaledDimensions(3024, 4032, 1280)).toEqual({ width: 960, height: 1280 });
    expect(computeScaledDimensions(800, 600, 1280)).toEqual({ width: 800, height: 600 });
    expect(computeScaledDimensions(1280, 1280, 1280)).toEqual({ width: 1280, height: 1280 });
  });

  test('compressVideoFrameToPhoto encode une seule fois en WebP 0.75 sans toDataURL', async () => {
    const origCreateObjectURL = URL.createObjectURL;
    (URL as any).createObjectURL = jest.fn(() => 'blob:mock-webp-preview');

    try {
      const drawImage = jest.fn();
      const toDataURL = jest.fn(() => {
        throw new Error('toDataURL ne doit jamais être appelé');
      });
      const toBlobCalls: Array<{ mime: string; quality: number }> = [];
      const mockCanvas: any = {
        width: 0,
        height: 0,
        getContext: () => ({
          imageSmoothingEnabled: false,
          imageSmoothingQuality: 'low',
          drawImage,
        }),
        toDataURL,
        toBlob: (cb: (b: Blob | null) => void, mime: string, quality: number) => {
          toBlobCalls.push({ mime, quality });
          cb(new Blob([new Uint8Array(1024)], { type: 'image/webp' }));
        },
      };
      const mockVideo: any = { videoWidth: 3840, videoHeight: 2160 };

      const res = await compressVideoFrameToPhoto(mockVideo, mockCanvas, {
        maxDimension: 1280,
        quality: 0.75,
        filenameBase: 'prelevement',
      });

      expect(res).not.toBeNull();
      expect(res?.width).toBe(1280);
      expect(res?.height).toBe(720);
      expect(res?.mime).toBe('image/webp');
      expect(res?.file.name).toBe('prelevement.webp');
      expect(res?.previewUrl).toBe('blob:mock-webp-preview');
      expect(toBlobCalls).toEqual([{ mime: 'image/webp', quality: 0.75 }]);
      expect(toDataURL).not.toHaveBeenCalled();
      expect(drawImage).toHaveBeenCalledWith(mockVideo, 0, 0, 1280, 720);
    } finally {
      (URL as any).createObjectURL = origCreateObjectURL;
    }
  });

  test('compressVideoFrameToPhoto bascule automatiquement en JPEG 0.75 si WebP non supporté', async () => {
    const origCreateObjectURL = URL.createObjectURL;
    (URL as any).createObjectURL = jest.fn(() => 'blob:mock-jpeg-preview');

    try {
      const toBlobCalls: Array<{ mime: string; quality: number }> = [];
      const mockCanvas: any = {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: jest.fn() }),
        toBlob: (cb: (b: Blob | null) => void, mime: string, quality: number) => {
          toBlobCalls.push({ mime, quality });
          // Simule un moteur qui retourne image/png quand image/webp n'est pas supporté
          if (mime === 'image/webp') {
            cb(new Blob([new Uint8Array(16)], { type: 'image/png' }));
          } else {
            cb(new Blob([new Uint8Array(2048)], { type: 'image/jpeg' }));
          }
        },
      };
      const mockVideo: any = { videoWidth: 1920, videoHeight: 1080 };

      const res = await compressVideoFrameToPhoto(mockVideo, mockCanvas);
      expect(res).not.toBeNull();
      expect(res?.mime).toBe('image/jpeg');
      expect(res?.file.name).toBe('capture.jpg');
      expect(res?.sizeBytes).toBe(2048);
      expect(toBlobCalls).toEqual([
        { mime: 'image/webp', quality: 0.75 },
        { mime: 'image/jpeg', quality: 0.75 },
      ]);
    } finally {
      (URL as any).createObjectURL = origCreateObjectURL;
    }
  });

  test('compressImageFileToWebp convertit une grande photo JPEG/PNG en WebP redimensionné', async () => {
    const bigJpg = new File([new Uint8Array(180 * 1024)], 'piece-identite.JPG', {
      type: 'image/jpeg',
      lastModified: 1700000000000,
    });
    const toBlobCalls: Array<{ mime: string; quality: number }> = [];
    const mockCanvas: any = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: jest.fn() }),
      toBlob: (cb: (b: Blob | null) => void, mime: string, quality: number) => {
        toBlobCalls.push({ mime, quality });
        cb(new Blob([new Uint8Array(42 * 1024)], { type: 'image/webp' }));
      },
    };

    const result = await compressImageFileToWebp(bigJpg, {
      maxDimension: 1280,
      quality: 0.82,
      loadImage: async () => ({ source: { width: 2560, height: 1920 } }),
      createCanvas: () => mockCanvas,
    });

    expect(result).not.toBe(bigJpg);
    expect(result.name).toBe('piece-identite.webp');
    expect(result.type).toBe('image/webp');
    expect(result.size).toBe(42 * 1024);
    expect(mockCanvas.width).toBe(1280);
    expect(mockCanvas.height).toBe(960);
    expect(toBlobCalls).toEqual([{ mime: 'image/webp', quality: 0.82 }]);
  });

  test('compressImageFileToWebp préserve intacts PDF, SVG, GIF animé et petits fichiers (<35 Ko)', async () => {
    const pdf = new File([new Uint8Array(90 * 1024)], 'permis.pdf', { type: 'application/pdf' });
    const svg = new File([new Uint8Array(60 * 1024)], 'logo.svg', { type: 'image/svg+xml' });
    const gif = new File([new Uint8Array(80 * 1024)], 'anim.gif', { type: 'image/gif' });
    const tinyPng = new File([new Uint8Array(12 * 1024)], 'mini.png', { type: 'image/png' });

    const createCanvas = jest.fn(() => null);
    expect(await compressImageFileToWebp(pdf, { createCanvas })).toBe(pdf);
    expect(await compressImageFileToWebp(svg, { createCanvas })).toBe(svg);
    expect(await compressImageFileToWebp(gif, { createCanvas })).toBe(gif);
    expect(await compressImageFileToWebp(tinyPng, { createCanvas })).toBe(tinyPng);
    expect(createCanvas).not.toHaveBeenCalled();
  });

  test('compressImageFileToWebp ne remplace jamais un fichier par une version plus lourde et bascule en JPEG si WebP indisponible', async () => {
    const pngFile = new File([new Uint8Array(90 * 1024)], 'scan.png', { type: 'image/png' });
    const heavierCanvas: any = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: jest.fn() }),
      toBlob: (cb: (b: Blob | null) => void, mime: string) => {
        if (mime === 'image/webp') {
          cb(new Blob([new Uint8Array(16)], { type: 'image/png' }));
        } else {
          cb(new Blob([new Uint8Array(120 * 1024)], { type: 'image/jpeg' }));
        }
      },
    };
    const sameFile = await compressImageFileToWebp(pngFile, {
      loadImage: async () => ({ source: { width: 800, height: 600 } }),
      createCanvas: () => heavierCanvas,
    });
    expect(sameFile).toBe(pngFile);

    const smallerJpegCanvas: any = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: jest.fn() }),
      toBlob: (cb: (b: Blob | null) => void, mime: string) => {
        if (mime === 'image/webp') {
          cb(new Blob([new Uint8Array(16)], { type: 'image/png' }));
        } else {
          cb(new Blob([new Uint8Array(38 * 1024)], { type: 'image/jpeg' }));
        }
      },
    };
    const jpegFallback = await compressImageFileToWebp(pngFile, {
      loadImage: async () => ({ source: { width: 1600, height: 1200 } }),
      createCanvas: () => smallerJpegCanvas,
    });
    expect(jpegFallback.type).toBe('image/jpeg');
    expect(jpegFallback.name).toBe('scan.jpg');
    expect(jpegFallback.size).toBe(38 * 1024);
  });

  test('compressImageFileToDataUrlWebp retourne un Data URL WebP optimisé', async () => {
    const origFileReader = (globalThis as any).FileReader;
    class MockFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL(blob: Blob) {
        this.result = `data:${blob.type};base64,UklGRg==`;
        this.onload?.();
      }
    }
    (globalThis as any).FileReader = MockFileReader;

    try {
      const srcFile = new File([new Uint8Array(120 * 1024)], 'qr-wave.png', { type: 'image/png' });
      const mockCanvas: any = {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: jest.fn() }),
        toBlob: (cb: (b: Blob | null) => void) => {
          cb(new Blob([new Uint8Array(24 * 1024)], { type: 'image/webp' }));
        },
      };

      const res = await compressImageFileToDataUrlWebp(srcFile, {
        maxDimension: 1200,
        quality: 0.84,
        loadImage: async () => ({ source: { width: 1400, height: 1400 } }),
        createCanvas: () => mockCanvas,
      });

      expect(res.mime).toBe('image/webp');
      expect(res.file.name).toBe('qr-wave.webp');
      expect(res.dataUrl).toBe('data:image/webp;base64,UklGRg==');
    } finally {
      (globalThis as any).FileReader = origFileReader;
    }
  });

  test('resolveImageMime / compressImageFilesToWebp gèrent file.type vide (WebView Android) et lots mixtes', async () => {
    const emptyMimePhoto = new File([new Uint8Array(90 * 1024)], 'IMG_20261212.JPG', { type: '' });
    const octetPhoto = new File([new Uint8Array(90 * 1024)], 'scan.png', { type: 'application/octet-stream' });
    const pdfDoc = new File([new Uint8Array(90 * 1024)], 'quittance.pdf', { type: '' });

    expect(resolveImageMime(emptyMimePhoto)).toBe('image/jpeg');
    expect(isImageUploadFile(emptyMimePhoto)).toBe(true);
    expect(resolveImageMime(octetPhoto)).toBe('image/png');
    expect(isImageUploadFile(pdfDoc)).toBe(false);

    const mockCanvas: any = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: jest.fn() }),
      toBlob: (cb: (b: Blob | null) => void) => {
        cb(new Blob([new Uint8Array(21 * 1024)], { type: 'image/webp' }));
      },
    };

    const batch = await compressImageFilesToWebp([emptyMimePhoto, pdfDoc], {
      maxDimension: 1400,
      loadImage: async () => ({ source: { width: 2000, height: 1500 } }),
      createCanvas: () => mockCanvas,
    });

    expect(batch[0].type).toBe('image/webp');
    expect(batch[0].name).toBe('IMG_20261212.webp');
    expect(batch[1]).toBe(pdfDoc);
  });
});

// ---------------------------------------------------------------------------
// 2. Tests httpMediaCache (ETag fort, 304 Not Modified, suppression no-store)
// ---------------------------------------------------------------------------
describe('Lot 1 - httpMediaCache (ETag / 304 / Cache-Control)', () => {
  let app: express.Express;
  let currentPayload = Buffer.from('binary-photo-v1');

  beforeAll(() => {
    app = express();
    // Simule le middleware global no-store de server/index.ts
    app.use((_req, res, next) => {
      res.set('Cache-Control', 'no-store, no-cache');
      res.set('Pragma', 'no-cache');
      res.set('Expires', '0');
      res.set('Surrogate-Control', 'no-store');
      next();
    });
    app.get('/media', (req, res) => {
      const hasVersion = typeof req.query.v === 'string' && req.query.v.length > 0;
      sendCachedBinary(req, res, currentPayload, {
        mime: 'image/webp',
        filename: 'photo.webp',
        etagPrefix: 'test',
        cacheControl: hasVersion ? 'private, max-age=2592000, immutable' : 'private, no-cache',
      });
    });
  });

  test('pose ETag, retire Pragma/Expires/Surrogate-Control et répond 304 sur If-None-Match', async () => {
    const r1 = await invokeApp(app, '/media?v=abc123');
    expect(r1.status).toBe(200);
    expect(r1.headers['cache-control']).toBe('private, max-age=2592000, immutable');
    expect(r1.headers['pragma']).toBeUndefined();
    expect(r1.headers['expires']).toBeUndefined();
    expect(r1.headers['surrogate-control']).toBeUndefined();
    expect(r1.headers['x-content-type-options']).toBe('nosniff');
    const etag1 = String(r1.headers['etag'] || '');
    expect(etag1).toMatch(/^"test-[0-9a-f]{16}"$/);

    // 2e appel avec If-None-Match -> 304 sans corps
    const r2 = await invokeApp(app, '/media?v=abc123', { 'If-None-Match': etag1 });
    expect(r2.status).toBe(304);
    expect(r2.body.length).toBe(0);

    // Modification du binaire -> nouvel ETag + 200 (pas de faux 304)
    currentPayload = Buffer.from('binary-photo-v2-modified');
    const r3 = await invokeApp(app, '/media', { 'If-None-Match': etag1 });
    expect(r3.status).toBe(200);
    expect(r3.headers['cache-control']).toBe('private, no-cache');
    expect(r3.headers['etag']).not.toBe(etag1);
    expect(r3.body.toString('utf8')).toBe('binary-photo-v2-modified');
  });
});

// ---------------------------------------------------------------------------
// 3. Tests includePhotos=false, ?v=hash, sécurité /api/attachments & 5xx guide
// ---------------------------------------------------------------------------
describe('Lot 1 - Endpoints Carnet (includePhotos=false, sécurité attachments, régression 5xx guide)', () => {
  let app: express.Express;

  beforeAll(() => {
    app = express();
    app.use((_req, res, next) => {
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.set('Pragma', 'no-cache');
      res.set('Expires', '0');
      res.set('Surrogate-Control', 'no-store');
      next();
    });
    app.use('/api/settings', settingsRoutes);
    app.use('/api/guides', guidesRoutes);
    app.use('/api/declaration-especes', declarationEspecesRoutes);
    app.use('/api/hunting-activities', huntingActivitiesRoutes);
    app.get(
      '/api/attachments/:hunterId/:documentType',
      (req: any, _res, next) => {
        if (req.headers['x-test-role'] === 'other-hunter') {
          req.user = { id: 99, role: 'hunter', hunterId: 99, isSuperAdmin: false };
        } else {
          req.user = { id: 7, role: 'hunter', hunterId: 7, isSuperAdmin: false };
        }
        next();
      },
      downloadAttachment
    );
  });

  beforeEach(() => {
    dbExecuteMock.mockReset();
  });

  test('GET /api/settings/species/huntable?includePhotos=false omet photo_data, génère ?v=hash et répond 304', async () => {
    dbExecuteMock.mockResolvedValue([
      {
        id: 4,
        nom: 'Phacochère',
        nom_scientifique: 'Phacochoerus africanus',
        groupe: 'grande_chasse',
        chassable: true,
        taxable: true,
        photo_url: null,
        photo_data: null,
        has_photo: true,
        photo_size: 731000,
        photo_mime: 'image/jpeg',
        photo_name: 'phaco.jpg',
        updated_at: '2026-12-03T10:00:00.000Z',
        taxe_prix: 15000,
      },
    ]);

    const r1 = await invokeApp(app, '/api/settings/species/huntable?includePhotos=false');
    expect(r1.status).toBe(200);
    const sqlText = flattenDrizzleSql(dbExecuteMock.mock.calls[0]?.[0]);
    expect(sqlText).toContain('NULL::text as photo_data');

    const payload = r1.json();
    expect(payload.ok).toBe(true);
    expect(payload.data[0].photo_data).toBeNull();
    expect(payload.data[0].has_photo).toBe(true);
    expect(payload.data[0].photo_url).toMatch(/^\/api\/settings\/species\/4\/photo\?format=raw&v=\d+-731000$/);

    const etag = String(r1.headers['etag'] || '');
    expect(etag).toContain('huntable-lite-');
    expect(r1.headers['cache-control']).toBe('private, no-cache');

    // Revalidation 304
    const r2 = await invokeApp(app, '/api/settings/species/huntable?includePhotos=false', {
      'If-None-Match': etag,
    });
    expect(r2.status).toBe(304);

    // Changement de photo (updated_at / photo_size modifié) -> ?v= change immédiatement
    dbExecuteMock.mockResolvedValue([
      {
        id: 4,
        nom: 'Phacochère',
        groupe: 'grande_chasse',
        chassable: true,
        taxable: true,
        has_photo: true,
        photo_size: 120000,
        updated_at: '2026-12-03T12:00:00.000Z',
        taxe_prix: 15000,
      },
    ]);
    const r3 = await invokeApp(app, '/api/settings/species/huntable?includePhotos=false');
    expect(r3.json().data[0].photo_url).not.toBe(payload.data[0].photo_url);
  });

  test('GET /api/settings/species/huntable sans paramètre conserve photo_data (rétrocompatibilité APK)', async () => {
    dbExecuteMock.mockResolvedValue([
      {
        id: 4,
        nom: 'Phacochère',
        groupe: 'grande_chasse',
        chassable: true,
        taxable: true,
        photo_data: 'BASE64_LEGACY_DATA',
        photo_mime: 'image/jpeg',
        taxe_prix: 15000,
      },
    ]);

    const res = await invokeApp(app, '/api/settings/species/huntable');
    expect(res.status).toBe(200);
    expect(res.json().data[0].photo_data).toBe('BASE64_LEGACY_DATA');
  });

  test('GET /api/guides/:id?includePhoto=false omet le binaire et fournit photoUrl versionné ?v=hash', async () => {
    dbExecuteMock.mockResolvedValueOnce([
      {
        id: 1,
        firstName: 'Moussa',
        lastName: 'Diop',
        photo: null,
        hasPhoto: true,
        photoVersion: 'a1b2c3d4e5f6',
      },
    ]);

    const r1 = await invokeApp(app, '/api/guides/8?includePhoto=false');
    expect(r1.status).toBe(200);
    const body1 = r1.json();
    expect(body1.photo).toBeNull();
    expect(body1.photoUrl).toBe('/api/guides/1/photo?v=a1b2c3d4e5f6');

    // Après modification de la photo du guide -> hash différent -> nouvelle URL
    dbExecuteMock.mockResolvedValueOnce([
      {
        id: 1,
        firstName: 'Moussa',
        lastName: 'Diop',
        photo: null,
        hasPhoto: true,
        photoVersion: 'ff00ee11dd22',
      },
    ]);
    const r2 = await invokeApp(app, '/api/guides/8?includePhoto=false');
    expect(r2.json().photoUrl).toBe('/api/guides/1/photo?v=ff00ee11dd22');
    expect(r2.json().photoUrl).not.toBe(body1.photoUrl);
  });

  test('GET /api/declaration-especes/guide-declarations/:hunterId?includePhotos=false fait 1 seule requête SQL sans Base64', async () => {
    dbExecuteMock.mockResolvedValueOnce([
      {
        id: 42,
        hunter_id: 7,
        guide_id: 1,
        nom_espece: 'Francolin',
        has_photo: true,
        photo_data: null,
        status: 'pending',
        created_at: '2026-12-03T09:00:00.000Z',
      },
    ]);

    const res = await invokeApp(
      app,
      '/api/declaration-especes/guide-declarations/7?includePhotos=false'
    );
    expect(res.status).toBe(200);
    expect(dbExecuteMock).toHaveBeenCalledTimes(1); // Plus de SELECT COUNT(*) redondant
    const rows = res.json();
    expect(rows[0].photo_data).toBeNull();
    expect(rows[0].has_photo).toBe(true);
    expect(rows[0].photo_url).toBe('/api/hunting-reports/42/photo');
  });

  test('Sécurité /api/attachments : documents sensibles (CNI, permis arme) restent en no-store ; hunter_photo en private no-cache + ETag', async () => {
    const sampleB64 = Buffer.from('fake-pdf-or-img').toString('base64');

    // Document sensible : carte d'identité -> STRICTEMENT no-store, sans ETag cache
    dbExecuteMock.mockResolvedValueOnce([
      { id_card_data: sampleB64, id_card_mime: 'application/pdf', id_card_name: 'cni.pdf' },
    ]);
    const cniRes = await invokeApp(app, '/api/attachments/7/id_card_document');
    expect(cniRes.status).toBe(200);
    expect(cniRes.headers['cache-control']).toContain('no-store');
    expect(cniRes.headers['etag']).toBeUndefined();

    // Document sensible : permis de port d'arme -> STRICTEMENT no-store
    dbExecuteMock.mockResolvedValueOnce([
      { weapon_permit_data: sampleB64, weapon_permit_mime: 'application/pdf', weapon_permit_name: 'arme.pdf' },
    ]);
    const weaponRes = await invokeApp(app, '/api/attachments/7/weapon_permit');
    expect(weaponRes.status).toBe(200);
    expect(weaponRes.headers['cache-control']).toContain('no-store');

    // Portrait non-sensible : hunter_photo -> private, no-cache + ETag + 304
    dbExecuteMock.mockResolvedValueOnce([
      { hunter_photo_data: sampleB64, hunter_photo_mime: 'image/jpeg', hunter_photo_name: 'portrait.jpg' },
    ]);
    const photoRes = await invokeApp(app, '/api/attachments/7/hunter_photo');
    expect(photoRes.status).toBe(200);
    expect(photoRes.headers['cache-control']).toBe('private, no-cache');
    const etag = String(photoRes.headers['etag'] || '');
    expect(etag).toMatch(/^"att-7-hunter_photo-/);

    dbExecuteMock.mockResolvedValueOnce([
      { hunter_photo_data: sampleB64, hunter_photo_mime: 'image/jpeg', hunter_photo_name: 'portrait.jpg' },
    ]);
    const photo304 = await invokeApp(app, '/api/attachments/7/hunter_photo', {
      'If-None-Match': etag,
    });
    expect(photo304.status).toBe(304);

    // Protection IDOR : un autre chasseur ne peut pas télécharger la CNI du chasseur 7
    const forbiddenRes = await invokeApp(app, '/api/attachments/7/id_card_document', {
      'x-test-role': 'other-hunter',
    });
    expect(forbiddenRes.status).toBe(403);
  });

  test('Régression 5xx GET /api/hunting-activities/guide/:id : reproduit le 42703 (e.nom_commun) et confirme sa disparition + robustesse null/PostGIS', async () => {
    dbExecuteMock.mockImplementation(async (queryObj: any) => {
      const sqlText = flattenDrizzleSql(queryObj);
      if (sqlText.includes('FROM hunting_guides') && sqlText.includes('SELECT id, user_id')) {
        return [{ id: 1, user_id: null }];
      }
      if (sqlText.includes('e.nom_commun')) {
        const err: any = new Error('column e.nom_commun does not exist');
        err.code = '42703';
        throw err;
      }
      return [
        {
          id: 99,
          hunter_id: 7,
          permit_id: 1,
          permit_number: 'P-2026-001',
          species_id: '4',
          species_name: 'Phacochère',
          quantity: 1,
          has_photo: true,
          status: 'pending',
          source_type: 'guide_declaration',
          hunting_date: '2026-12-03T08:00:00.000Z',
        },
      ];
    });

    const okRes = await invokeApp(app, '/api/hunting-activities/guide/1');
    expect(okRes.status).toBe(200);
    expect(okRes.json()).toHaveLength(1);
    expect(okRes.json()[0].species_name).toBe('Phacochère');

    const mainSql = flattenDrizzleSql(dbExecuteMock.mock.calls[1]?.[0]);
    expect(mainSql).not.toContain('e.nom_commun');
    expect(mainSql).toContain('e.nom');
    expect(mainSql).toContain('ST_SRID(r.geom) > 0');
    expect(mainSql).toContain('::double precision');

    // Reproduction explicite : si Postgres renvoie 42703 (colonne e.nom_commun absente), la route renvoie bien 500
    dbExecuteMock.mockReset();
    dbExecuteMock.mockResolvedValueOnce([{ id: 1, user_id: 8 }]);
    dbExecuteMock.mockRejectedValueOnce(
      Object.assign(new Error('column e.nom_commun does not exist'), { code: '42703' })
    );
    const errRes = await invokeApp(app, '/api/hunting-activities/guide/1');
    expect(errRes.status).toBe(500);
  });

  test('Contrevenants MIME detection : sert WebP et PDF avec le Content-Type réel au lieu de image/jpeg figé', async () => {
    const webpBuf = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'latin1');
    const pdfBuf = Buffer.from('%PDF-1.7 test', 'latin1');

    const appInf = express();
    appInf.get('/contrevenants/:id', getContrevenantDetails);
    appInf.get('/contrevenants/:id/photo', getContrevenantPhoto);
    appInf.get('/contrevenants/:id/piece-identite', getContrevenantPieceIdentite);

    pgQueryMock.mockResolvedValueOnce({ rows: [{ photo: webpBuf }] });
    const resPhoto = await invokeApp(appInf, '/contrevenants/12/photo');
    expect(resPhoto.status).toBe(200);
    expect(resPhoto.headers['content-type']).toContain('image/webp');

    pgQueryMock.mockResolvedValueOnce({ rows: [{ piece_identite: pdfBuf }] });
    const resPiece = await invokeApp(appInf, '/contrevenants/12/piece-identite');
    expect(resPiece.status).toBe(200);
    expect(resPiece.headers['content-type']).toContain('application/pdf');

    pgQueryMock
      .mockResolvedValueOnce({
        rows: [{
          id: 12,
          nom: 'Diop',
          prenom: 'Moussa',
          photo: webpBuf,
          piece_identite: pdfBuf,
          donnees_biometriques: null,
        }],
      })
      .mockResolvedValueOnce({ rows: [] });
    const resDetails = await invokeApp(appInf, '/contrevenants/12');
    expect(resDetails.status).toBe(200);
    expect(resDetails.json().photo_base64).toBe(`data:image/webp;base64,${webpBuf.toString('base64')}`);
    expect(resDetails.json().piece_identite_base64).toBe(`data:application/pdf;base64,${pdfBuf.toString('base64')}`);
  });
});
