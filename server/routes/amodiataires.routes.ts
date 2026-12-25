import { hashPassword } from '../lib/passwordHash.js';
import { sql } from 'drizzle-orm';
import express, { Request, Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import proj4 from 'proj4';
import { db } from '../db.js';
import { ensureAmodiatairesSchema } from '../lib/amodiatairesBootstrap.js';
import { normalizeOriginalFilename } from '../lib/filenameEncoding.js';
import { validateEmailDomainDeliverable } from '../lib/emailDomainValidation.js';
import {
  maybeSendDeferredWelcomeOnEmailFix,
  notifyNewAccountWelcomeActivation,
} from '../lib/passwordReset.js';
import { resolveAdministrativeAreas } from '../lib/resolveAdminAreas.js';
import { getUploadsDir } from '../lib/uploadsPath.js';
import { buildSafeZoneAreaHaSql, ensureZonesGeometryAndAdminIntegrity, getDbLocationsCatalog } from '../lib/zoneGeometryIntegrity.js';
import amodiataireChatRoutes from './amodiataire-chat.routes.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';

proj4.defs('EPSG:32628', '+proj=utm +zone=28 +datum=WGS84 +units=m +no_defs');
proj4.defs('EPSG:4326', '+proj=longlat +datum=WGS84 +no_defs');

const router = express.Router();

type ParsedGeoCoords = {
  hasCoords: boolean;
  valid: boolean;
  error?: string;
  coordFormat: 'dd' | 'utm' | null;
  latitude: number | null;
  longitude: number | null;
  utmX: number | null;
  utmY: number | null;
};

function parseNullableNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim().replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function parseAmodiataireGeoCoords(input: {
  coordFormat?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  utmX?: unknown;
  utmY?: unknown;
}): ParsedGeoCoords {
  const fmtRaw = String(input.coordFormat || '').trim().toLowerCase();
  const lat = parseNullableNumber(input.latitude);
  const lon = parseNullableNumber(input.longitude);
  const utmX = parseNullableNumber(input.utmX);
  const utmY = parseNullableNumber(input.utmY);

  const hasDdInput = lat !== null || lon !== null;
  const hasUtmInput = utmX !== null || utmY !== null;

  if (!hasDdInput && !hasUtmInput) {
    return {
      hasCoords: false,
      valid: true,
      coordFormat: null,
      latitude: null,
      longitude: null,
      utmX: null,
      utmY: null,
    };
  }

  const useUtm = fmtRaw === 'utm' || (!hasDdInput && hasUtmInput);

  if (useUtm) {
    if (utmX === null || utmY === null || Number.isNaN(utmX) || Number.isNaN(utmY)) {
      return {
        hasCoords: true,
        valid: false,
        error: 'Coordonnées UTM incomplètes ou invalides (X et Y requis).',
        coordFormat: 'utm',
        latitude: null,
        longitude: null,
        utmX: null,
        utmY: null,
      };
    }
    if (utmX < 100000 || utmX > 900000 || utmY < 1000000 || utmY > 2200000) {
      return {
        hasCoords: true,
        valid: false,
        error: 'Coordonnées UTM Zone 28N hors limites attendues pour le Sénégal (X: 100000-900000, Y: 1000000-2200000).',
        coordFormat: 'utm',
        latitude: null,
        longitude: null,
        utmX: null,
        utmY: null,
      };
    }
    const [convertedLon, convertedLat] = proj4('EPSG:32628', 'EPSG:4326', [utmX, utmY]);
    if (!Number.isFinite(convertedLat) || !Number.isFinite(convertedLon)) {
      return {
        hasCoords: true,
        valid: false,
        error: 'Conversion UTM vers degrés décimaux impossible.',
        coordFormat: 'utm',
        latitude: null,
        longitude: null,
        utmX: null,
        utmY: null,
      };
    }
    return {
      hasCoords: true,
      valid: true,
      coordFormat: 'utm',
      latitude: Number(convertedLat.toFixed(6)),
      longitude: Number(convertedLon.toFixed(6)),
      utmX: Number(utmX.toFixed(2)),
      utmY: Number(utmY.toFixed(2)),
    };
  }

  if (lat === null || lon === null || Number.isNaN(lat) || Number.isNaN(lon)) {
    return {
      hasCoords: true,
      valid: false,
      error: 'Coordonnées DD incomplètes ou invalides (Latitude et Longitude requises).',
      coordFormat: 'dd',
      latitude: null,
      longitude: null,
      utmX: null,
      utmY: null,
    };
  }
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return {
      hasCoords: true,
      valid: false,
      error: 'Latitude (-90 à 90) ou Longitude (-180 à 180) hors limites.',
      coordFormat: 'dd',
      latitude: null,
      longitude: null,
      utmX: null,
      utmY: null,
    };
  }
  let computedX: number | null = null;
  let computedY: number | null = null;
  try {
    const [x, y] = proj4('EPSG:4326', 'EPSG:32628', [lon, lat]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      computedX = Number(x.toFixed(2));
      computedY = Number(y.toFixed(2));
    }
  } catch {}

  return {
    hasCoords: true,
    valid: true,
    coordFormat: 'dd',
    latitude: Number(lat.toFixed(6)),
    longitude: Number(lon.toFixed(6)),
    utmX: computedX,
    utmY: computedY,
  };
}

const amodiatairesUploadsDir = path.join(getUploadsDir(), 'amodiataires');
if (!fs.existsSync(amodiatairesUploadsDir)) {
  try {
    fs.mkdirSync(amodiatairesUploadsDir, { recursive: true });
  } catch {}
}

const sanitizeFilename = (name: string) => name.replace(/[^A-Za-z0-9_.-]+/g, '_');

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, amodiatairesUploadsDir),
  filename: (_req, file, cb) => {
    const original = normalizeOriginalFilename(file.originalname || 'file');
    const ext = path.extname(original) || '';
    const base = path.basename(original, ext);
    const safeBase = sanitizeFilename(base).slice(0, 80) || 'doc';
    const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    cb(null, `${unique}-${safeBase}${ext}`);
  },
});

const ALLOWED_AMOD_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.gif',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.txt',
]);

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(String(file?.originalname || '')).toLowerCase();
    if (!ALLOWED_AMOD_EXTENSIONS.has(ext)) {
      return cb(new Error('Type de fichier non autorisé (images, PDF ou documents bureautiques uniquement).'));
    }
    cb(null, true);
  },
});

function asRows(res: any): any[] {
  if (Array.isArray(res)) return res;
  if (res && Array.isArray(res.rows)) return res.rows;
  return [];
}

function getRequester(req: Request): any {
  return (req as any).user || (req as any).session?.user || null;
}

function isAgentOrAdmin(user: any): boolean {
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  const role = String(user.role || '').toLowerCase();
  return [
    'admin',
    'agent',
    'sub-agent',
    'brigade',
    'triage',
    'poste-control',
    'sous-secteur',
    'regional',
    'adjoint',
    'chef-secteur',
    'supervisor',
  ].includes(role);
}

/**
 * Crée et active automatiquement un compte amodiataire directement rattaché au domaine CHASSE.
 */
async function createAndActivateChasseAmodiataireAccount(params: {
  username: string;
  password: string;
  name: string;
  companyName?: string | null;
  phone?: string | null;
  email?: string | null;
  region?: string | null;
  departement?: string | null;
  creatorUserId?: number | null;
}): Promise<number | null> {
  const cleanUsername = String(params.username || '').trim();
  const cleanPassword = String(params.password || '');
  if (cleanUsername.length < 3) {
    throw new Error("Le nom d'utilisateur doit contenir au moins 3 caractères.");
  }
  if (cleanPassword.length < 6) {
    throw new Error('Le mot de passe doit contenir au moins 6 caractères.');
  }

  const hashed = await hashPassword(cleanPassword, 10);
  const explicitEmail = params.email && String(params.email).trim() ? String(params.email).trim() : '';
  if (explicitEmail) {
    const emailCheck = await validateEmailDomainDeliverable(explicitEmail);
    if (!emailCheck.valid) {
      throw Object.assign(new Error(emailCheck.message || "L'adresse e-mail saisie est invalide."), {
        statusCode: 400,
        code: 'INVALID_EMAIL_DOMAIN',
      });
    }
  }
  const userEmail = explicitEmail || `${cleanUsername.toLowerCase()}@amodiataire.scodi.sn`;

  const createdUserRows = asRows(
    await db.execute(sql`
      INSERT INTO users (
        username, password, email, first_name, last_name, phone,
        region, departement, created_by_user_id, role, is_active, active, is_suspended
      )
      VALUES (
        ${cleanUsername}, ${hashed}, ${userEmail}, ${String(params.name).trim()},
        ${params.companyName || ''}, ${params.phone || null},
        ${params.region || null}, ${params.departement || null},
        ${params.creatorUserId || null}, 'amodiataire', TRUE, TRUE, FALSE
      )
      RETURNING id
    `)
  );
  const linkedUserId = createdUserRows[0]?.id ? Number(createdUserRows[0].id) : null;
  if (linkedUserId) {
    const domRows = asRows(
      await db.execute(sql`
        SELECT id FROM domaines WHERE UPPER(nom_domaine) = 'CHASSE' LIMIT 1
      `)
    );
    const chasseDomaineId = domRows[0]?.id ? Number(domRows[0].id) : 1;
    await db.execute(sql`
      INSERT INTO user_domains (user_id, domain, domaine_id, role, active, created_at)
      SELECT ${linkedUserId}, 'CHASSE', ${chasseDomaineId}, 'amodiataire', TRUE, NOW()
      WHERE NOT EXISTS (
        SELECT 1 FROM user_domains WHERE user_id = ${linkedUserId} AND UPPER(domain) = 'CHASSE'
      )
    `);
    notifyNewAccountWelcomeActivation({
      userId: linkedUserId,
      email: userEmail,
      username: cleanUsername,
      firstName: String(params.name).trim(),
      lastName: params.companyName || '',
      role: 'amodiataire',
      domain: 'CHASSE',
    });
  }
  return linkedUserId;
}

function toAmodiataireFileUrl(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return null;
  if (s.startsWith('/uploads/amodiataires/')) {
    return `/api/amodiataires/files/${encodeURIComponent(path.basename(s))}`;
  }
  if (s.startsWith('amodiataires/')) {
    return `/api/amodiataires/files/${encodeURIComponent(path.basename(s))}`;
  }
  if (s.startsWith('/uploads/documents/')) {
    return `/api/zones/files/${encodeURIComponent(path.basename(s))}`;
  }
  if (s.startsWith('documents/')) {
    return `/api/zones/files/${encodeURIComponent(path.basename(s))}`;
  }
  return s;
}

function mapUploadedFiles(files: Express.Multer.File[] | undefined) {
  return (files || []).map((f) => ({
    name: normalizeOriginalFilename(f.originalname || f.filename),
    filename: f.filename,
    url: `/api/amodiataires/files/${encodeURIComponent(f.filename)}`,
    mime: f.mimetype,
    size: f.size,
    uploadedAt: new Date().toISOString(),
  }));
}

function normalizeAttachmentList(arr: any[]): any[] {
  return arr.map((item) => {
    if (item && typeof item === 'object') {
      const next: any = { ...item };
      if (typeof next.name === 'string') {
        next.name = normalizeOriginalFilename(next.name);
      }
      if (typeof next.url === 'string') {
        next.url = toAmodiataireFileUrl(next.url) || next.url;
      }
      return next;
    }
    return item;
  });
}

function parseJsonArray(val: any): any[] {
  if (Array.isArray(val)) return normalizeAttachmentList(val);
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? normalizeAttachmentList(parsed) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function normalizeStr(s: unknown): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function normalizeDeptStr(s: unknown): string {
  return normalizeStr(String(s || '').replace(/^secteur\s+/i, ''));
}

interface GeoScope {
  level: 'national' | 'region' | 'departement' | 'self';
  region?: string | null;
  departement?: string | null;
  missingDepartement?: boolean;
}

/**
 * Même méthode de répartition géographique que Guides de chasse :
 * - SuperAdmin / Admin : portée nationale
 * - Agent régional (role=agent, hors type=secteur) : limité strictement à sa région
 * - Responsable / Agent de secteur (sub-agent, chef-secteur, brigade, triage, sous-secteur, poste-control, ou agent type=secteur) : limité strictement à son département
 * - Amodiataire : limité strictement à sa propre fiche
 */
async function resolveAmodiataireGeoScope(user: any): Promise<GeoScope> {
  if (!user) return { level: 'self' };
  if (user.isSuperAdmin) return { level: 'national' };

  const roleNorm = String(user.role || '').toLowerCase().replace(/[_\s]/g, '-');
  if (roleNorm === 'admin') return { level: 'national' };
  if (roleNorm === 'amodiataire') return { level: 'self' };

  const isSectorLike =
    ['sub-agent', 'sector-agent', 'agent-secteur', 'chef-secteur', 'sous-secteur', 'brigade', 'triage', 'poste-control'].includes(roleNorm) ||
    (roleNorm === 'agent' && String(user.type || '').toLowerCase() === 'secteur');

  if (isSectorLike) {
    let dept: string | null = (user.departement || user.zone) ? String(user.departement || user.zone).trim() : null;
    let reg: string | null = user.region ? String(user.region).trim() : null;
    if (!dept && user.id) {
      try {
        const uRows = asRows(
          await db.execute(sql`SELECT departement, region FROM users WHERE id = ${Number(user.id)} LIMIT 1`)
        );
        dept = uRows[0]?.departement ? String(uRows[0].departement).trim() : dept;
        reg = uRows[0]?.region ? String(uRows[0].region).trim() : reg;
      } catch {}
    }
    if (dept) {
      dept = dept.replace(/^Secteur\s+/i, '').trim();
    }
    if (!dept) {
      return { level: 'departement', region: reg, departement: null, missingDepartement: true };
    }
    return { level: 'departement', region: reg, departement: dept };
  }

  const isRegionalLike = roleNorm === 'agent' || roleNorm === 'regional' || roleNorm === 'adjoint' || roleNorm === 'supervisor';
  if (isRegionalLike) {
    let reg: string | null = user.region ? String(user.region).trim() : null;
    if (!reg && user.id) {
      try {
        const uRows = asRows(
          await db.execute(sql`SELECT region FROM users WHERE id = ${Number(user.id)} LIMIT 1`)
        );
        reg = uRows[0]?.region ? String(uRows[0].region).trim() : null;
      } catch {}
    }
    if (reg) {
      return { level: 'region', region: reg };
    }
  }

  return { level: 'national' };
}

function matchesGeoScope(
  amo: { region?: unknown; departement?: unknown },
  amoZones: Array<{ region?: unknown; departement?: unknown }>,
  scope: GeoScope
): boolean {
  if (scope.level === 'national') return true;
  if (scope.level === 'region' && scope.region) {
    const targetReg = normalizeStr(scope.region);
    if (normalizeStr(amo.region) === targetReg) return true;
    return amoZones.some((z) => normalizeStr(z.region) === targetReg);
  }
  if (scope.level === 'departement') {
    if (!scope.departement) return false;
    const targetDept = normalizeDeptStr(scope.departement);
    if (normalizeDeptStr(amo.departement) === targetDept) return true;
    return amoZones.some((z) => normalizeDeptStr(z.departement) === targetDept);
  }
  return false;
}

async function canAccessAmodiataire(user: any, amodiataireId: number): Promise<boolean> {
  if (!user?.id) return false;
  if (user.isSuperAdmin || String(user.role || '').toLowerCase() === 'admin') return true;

  if (isAgentOrAdmin(user)) {
    const scope = await resolveAmodiataireGeoScope(user);
    if (scope.level === 'national') return true;
    if (scope.missingDepartement) return false;
    const [amoRes, zRes] = await Promise.all([
      db.execute(sql`SELECT id, region, departement FROM amodiataires WHERE id = ${amodiataireId} LIMIT 1`),
      db.execute(sql`SELECT region, departement FROM zones WHERE amodiataire_id = ${amodiataireId}`),
    ]);
    const amo = asRows(amoRes)[0];
    if (!amo) return false;
    return matchesGeoScope(amo, asRows(zRes), scope);
  }

  const rows = asRows(
    await db.execute(sql`
      SELECT id FROM amodiataires WHERE id = ${amodiataireId} AND user_id = ${Number(user.id)} LIMIT 1
    `)
  );
  return rows.length > 0;
}

// Toutes les routes nécessitent une authentification et s'assurent que le schéma est prêt
router.use(isAuthenticated, async (_req, res, next) => {
  try {
    await ensureAmodiatairesSchema();
    next();
  } catch (err) {
    console.error('[amodiataires] schema bootstrap error:', err);
    res.status(500).json({ message: 'Erreur initialisation module amodiataires' });
  }
});

// Sous-routeur dédié à la messagerie WhatsApp Web (groupes zone/région + contacts officiels + recherche)
router.use('/chat', amodiataireChatRoutes);

// GET /api/amodiataires/files/:filename - service sécurisé des photos et pièces jointes (passe par /api/* sous Nginx)
router.get('/files/:filename', (req: Request, res: Response) => {
  try {
    const rawName = decodeURIComponent(String(req.params.filename || '')).trim();
    const safeName = path.basename(rawName);
    if (!safeName || safeName !== rawName || safeName.includes('..') || safeName.includes('/') || safeName.includes('\\')) {
      return res.status(400).json({ message: 'Nom de fichier invalide' });
    }
    const candidates = [
      path.join(amodiatairesUploadsDir, safeName),
      path.join(getUploadsDir(), 'documents', safeName),
      path.resolve(process.cwd(), 'uploads', 'amodiataires', safeName),
      path.resolve(process.cwd(), 'uploads', 'documents', safeName),
    ];
    const fullPath = candidates.find((p) => fs.existsSync(p));
    if (!fullPath) {
      return res.status(404).json({ message: 'Fichier introuvable' });
    }
    const ext = path.extname(safeName).toLowerCase();
    const mimeByExt: Record<string, string> = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.pdf': 'application/pdf',
    };
    res.setHeader('Content-Type', mimeByExt[ext] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (ext === '.svg') {
      res.setHeader('Content-Security-Policy', 'sandbox');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    }
    return res.sendFile(fullPath);
  } catch (err) {
    console.error('[GET /api/amodiataires/files/:filename]', err);
    return res.status(500).json({ message: 'Erreur lecture du fichier' });
  }
});

// GET /api/amodiataires/locations - régions et départements depuis la base (avec liaison spatiale par géométrie)
router.get('/locations', async (_req: Request, res: Response) => {
  try {
    const catalog = await getDbLocationsCatalog();
    res.json(catalog);
  } catch (err) {
    console.error('[GET /amodiataires/locations]', err);
    res.status(500).json({ message: 'Erreur chargement régions/départements' });
  }
});

// GET /api/amodiataires/zones-options - liste dynamique des zones amodiées NON encore attribuées à un responsable
router.get('/zones-options', async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!isAgentOrAdmin(user)) {
      return res.status(403).json({ message: 'Accès refusé' });
    }
    const scope = await resolveAmodiataireGeoScope(user);
    if (scope.missingDepartement) {
      return res.json([]);
    }
    await ensureZonesGeometryAndAdminIntegrity();
    const excludeOrOwnAmoId = Number(req.query.amodiataireId) || 0;
    const rows = asRows(
      await db.execute(sql`
        SELECT
          z.id,
          z.name,
          z.type,
          z.status,
          z.region,
          z.departement,
          z.commune,
          z.arrondissement,
          z.amodiataire_id AS "amodiataireId",
          z.responsible_name AS "responsibleName",
          COALESCE(
            ${buildSafeZoneAreaHaSql('z.geometry')},
            z.area_sq_km * 100.0,
            0
          ) AS "superficieHa"
        FROM zones z
        WHERE LOWER(COALESCE(z.type, '')) LIKE '%amodi%'
          AND (
            (z.amodiataire_id IS NULL AND TRIM(COALESCE(z.responsible_name, '')) = '')
            ${excludeOrOwnAmoId > 0 ? sql`OR z.amodiataire_id = ${excludeOrOwnAmoId}` : sql``}
          )
        ORDER BY z.region ASC NULLS LAST, z.departement ASC NULLS LAST, z.name ASC
      `)
    );
    const scopedRows = rows.filter((z) => {
      if (scope.level === 'region' && scope.region) {
        return !z.region || normalizeStr(z.region) === normalizeStr(scope.region);
      }
      if (scope.level === 'departement' && scope.departement) {
        return !z.departement || normalizeDeptStr(z.departement) === normalizeDeptStr(scope.departement);
      }
      return true;
    });
    res.json(scopedRows);
  } catch (err) {
    console.error('[GET /amodiataires/zones-options]', err);
    res.status(500).json({ message: 'Erreur chargement des zones amodiées' });
  }
});

// GET /api/amodiataires/me - pour un amodiataire connecté
router.get('/me', async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!user?.id) return res.status(401).json({ message: 'Non authentifié' });

    const rows = asRows(
      await db.execute(sql`
        SELECT
          a.id, a.user_id AS "userId", a.name, a.company_name AS "companyName",
          a.phone, a.email, a.id_number AS "idNumber",
          COALESCE(
            NULLIF(TRIM(a.photo), ''),
            (
              SELECT NULLIF(TRIM(z.responsible_photo), '')
              FROM zones z
              WHERE z.amodiataire_id = a.id
                AND NULLIF(TRIM(z.responsible_photo), '') IS NOT NULL
              ORDER BY z.id ASC
              LIMIT 1
            )
          ) AS photo,
          a.region, a.departement, a.commune, a.address, a.notes,
          a.is_active AS "isActive", a.created_at AS "createdAt"
        FROM amodiataires a
        WHERE a.user_id = ${Number(user.id)}
        LIMIT 1
      `)
    );
    if (!rows[0]) {
      return res.status(404).json({ message: 'Aucune fiche amodiataire associée à ce compte.' });
    }
    res.json({ ...rows[0], photo: toAmodiataireFileUrl(rows[0].photo) });
  } catch (err) {
    console.error('[GET /amodiataires/me]', err);
    res.status(500).json({ message: 'Erreur récupération profil amodiataire' });
  }
});

// PUT /api/amodiataires/me/profile - mise à jour sécurisée (téléphone, email, mot de passe ; photo verrouillée en lecture seule)
router.put('/me/profile', async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!user?.id) return res.status(401).json({ message: 'Non authentifié' });

    const amoRows = asRows(
      await db.execute(sql`SELECT * FROM amodiataires WHERE user_id = ${Number(user.id)} LIMIT 1`)
    );
    const amo = amoRows[0];
    if (!amo) {
      return res.status(404).json({ message: 'Aucune fiche amodiataire associée à ce compte.' });
    }

    const body = req.body || {};
    const nextPhone = body.phone !== undefined ? String(body.phone || '').trim() || null : amo.phone;
    const nextEmail = body.email !== undefined ? String(body.email || '').trim() || null : amo.email;

    // La photo de profil, le nom et la société restent strictement non modifiables par l'amodiataire
    await db.execute(sql`
      UPDATE amodiataires
      SET
        phone = ${nextPhone},
        email = ${nextEmail},
        updated_at = NOW()
      WHERE id = ${Number(amo.id)}
    `);

    const nextPassword = typeof body.password === 'string' && body.password.trim().length > 0 ? body.password.trim() : null;
    if (nextPassword) {
      if (nextPassword.length < 6) {
        return res.status(400).json({ message: 'Le mot de passe doit contenir au moins 6 caractères.' });
      }
      const hashed = await hashPassword(nextPassword, 10);
      await db.execute(sql`
        UPDATE users
        SET phone = ${nextPhone}, email = COALESCE(${nextEmail}, email), password = ${hashed}
        WHERE id = ${Number(user.id)}
      `);
    } else {
      await db.execute(sql`
        UPDATE users
        SET phone = ${nextPhone}, email = COALESCE(${nextEmail}, email)
        WHERE id = ${Number(user.id)}
      `);
    }

    const updated = asRows(
      await db.execute(sql`
        SELECT
          id, user_id AS "userId", name, company_name AS "companyName",
          phone, email, id_number AS "idNumber", photo,
          region, departement, commune, address, notes,
          is_active AS "isActive", created_at AS "createdAt"
        FROM amodiataires
        WHERE id = ${Number(amo.id)}
        LIMIT 1
      `)
    );
    res.json(updated[0]);
  } catch (err) {
    console.error('[PUT /amodiataires/me/profile]', err);
    res.status(500).json({ message: 'Erreur lors de la mise à jour du profil amodiataire' });
  }
});

// GET /api/amodiataires/me/map-data - données cartographiques strictement filtrées pour l'amodiataire connecté
// Retourne uniquement : sa/ses zone(s) amodiée(s), son département, ses communes, les abattages dans sa zone,
// et les zones protégées de son département (Forêt classée, AMP, Réserve, Zone tampon).
router.get('/me/map-data', async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!user?.id) return res.status(401).json({ message: 'Non authentifié' });

    const amoRows = asRows(
      await db.execute(sql`
        SELECT id, name, company_name AS "companyName", region, departement
        FROM amodiataires
        WHERE user_id = ${Number(user.id)}
        LIMIT 1
      `)
    );
    const amo = amoRows[0];
    if (!amo) {
      return res.status(404).json({ message: 'Aucune fiche amodiataire associée à ce compte.' });
    }
    const amoId = Number(amo.id);

    const parseGeo = (raw: any) => {
      if (!raw) return null;
      try {
        return typeof raw === 'string' ? JSON.parse(raw) : raw;
      } catch {
        return null;
      }
    };

    // 1. Uniquement les zones amodiées appartenant à cet amodiataire
    const zoneRows = asRows(
      await db.execute(sql`
        SELECT
          z.id, z.name, z.type, z.status, z.color, z.amodiataire_id AS "amodiataireId",
          z.responsible_name AS "responsibleName", z.responsible_phone AS "responsiblePhone",
          z.responsible_email AS "responsibleEmail", z.guides_count AS "guidesCount",
          z.trackers_count AS "trackersCount",
          z.region, z.departement, z.commune, z.arrondissement,
          z.centroid_lat AS "centroidLat", z.centroid_lon AS "centroidLon",
          COALESCE(
            ${buildSafeZoneAreaHaSql('z.geometry')},
            z.area_sq_km * 100.0,
            0
          ) AS "surface_ha",
          CASE WHEN z.geometry IS NOT NULL THEN ST_Perimeter(Geography(ST_ForcePolygonCCW(ST_MakeValid(ST_Force2D(z.geometry))))) ELSE NULL END AS "perimetre_m",
          CASE WHEN z.geometry IS NOT NULL THEN ST_AsGeoJSON(ST_SimplifyPreserveTopology(ST_Transform(ST_Force2D(z.geometry), 4326), 0.0002)) ELSE NULL END AS geojson,
          CASE WHEN z.geometry IS NOT NULL THEN ST_Y(ST_Centroid(ST_Transform(ST_Force2D(z.geometry), 4326))) ELSE z.centroid_lat END AS "calcLat",
          CASE WHEN z.geometry IS NOT NULL THEN ST_X(ST_Centroid(ST_Transform(ST_Force2D(z.geometry), 4326))) ELSE z.centroid_lon END AS "calcLon"
        FROM zones z
        WHERE z.amodiataire_id = ${amoId}
        ORDER BY z.name ASC
      `)
    );

    const amodieesFeatures = zoneRows
      .map((z) => {
        const geometry = parseGeo(z.geojson);
        if (!geometry) return null;
        return {
          type: 'Feature' as const,
          geometry,
          properties: {
            id: z.id,
            name: z.name,
            nom: z.name,
            type: 'amodiee',
            status: z.status || 'active',
            color: z.color || '#10b981',
            region: z.region || amo.region || null,
            departement: z.departement || amo.departement || null,
            commune: z.commune || null,
            surface_ha: Number(z.surface_ha || 0),
            perimetre_m: z.perimetre_m != null ? Number(z.perimetre_m) : null,
            responsible_name: z.responsibleName || amo.name || null,
            responsible_phone: z.responsiblePhone || null,
            responsible_email: z.responsibleEmail || null,
            guides_count: Number(z.guidesCount || 0),
            trackers_count: Number(z.trackersCount || 0),
          },
        };
      })
      .filter(Boolean);

    // Centre par défaut basé sur la première zone amodiée
    let center: [number, number] | null = null;
    for (const z of zoneRows) {
      const lat = Number(z.calcLat);
      const lon = Number(z.calcLon);
      if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        center = [lat, lon];
        break;
      }
    }

    // 2. Résoudre le département de l'amodiataire (par intersection PostGIS avec sa zone amodiée en priorité, puis par nom)
    let deptRow: any = null;
    try {
      const depBySpatial = asRows(
        await db.execute(sql`
          SELECT
            d.id, d.nom, d.code, d.region_id AS "regionId", r.nom AS "regionNom",
            ST_AsGeoJSON(ST_Transform(ST_Force2D(d.geom), 4326)) AS geojson,
            ST_Y(ST_Centroid(ST_Transform(ST_Force2D(d.geom), 4326))) AS "centerLat",
            ST_X(ST_Centroid(ST_Transform(ST_Force2D(d.geom), 4326))) AS "centerLon"
          FROM departements d
          LEFT JOIN regions r ON r.id = d.region_id
          WHERE d.geom IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM zones z
              WHERE z.amodiataire_id = ${amoId}
                AND z.geometry IS NOT NULL
                AND ST_Intersects(d.geom, ST_Transform(ST_Force2D(z.geometry), ST_SRID(d.geom)))
            )
          ORDER BY d.id ASC
          LIMIT 1
        `)
      );
      deptRow = depBySpatial[0] || null;
    } catch {}

    if (!deptRow) {
      const candidateDept = String(
        zoneRows.find((z) => z.departement)?.departement || amo.departement || ''
      )
        .replace(/^Secteur\s+/i, '')
        .trim();
      if (candidateDept) {
        try {
          const depByName = asRows(
            await db.execute(sql`
              SELECT
                d.id, d.nom, d.code, d.region_id AS "regionId", r.nom AS "regionNom",
                ST_AsGeoJSON(ST_Transform(ST_Force2D(d.geom), 4326)) AS geojson,
                ST_Y(ST_Centroid(ST_Transform(ST_Force2D(d.geom), 4326))) AS "centerLat",
                ST_X(ST_Centroid(ST_Transform(ST_Force2D(d.geom), 4326))) AS "centerLon"
              FROM departements d
              LEFT JOIN regions r ON r.id = d.region_id
              WHERE LOWER(TRIM(d.nom)) = LOWER(${candidateDept})
                 OR LOWER(TRIM(d.nom)) LIKE LOWER(${`%${candidateDept}%`})
              LIMIT 1
            `)
          );
          deptRow = depByName[0] || null;
        } catch {}
      }
    }

    if (!center && deptRow) {
      const lat = Number(deptRow.centerLat);
      const lon = Number(deptRow.centerLon);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        center = [lat, lon];
      }
    }

    const departementsFeatures = deptRow?.geojson
      ? [
          {
            type: 'Feature' as const,
            geometry: parseGeo(deptRow.geojson),
            properties: {
              id: deptRow.id,
              nom: deptRow.nom,
              name: deptRow.nom,
              code: deptRow.code || null,
              region: deptRow.regionNom || amo.region || null,
            },
          },
        ].filter((f) => Boolean(f.geometry))
      : [];

    // 3. Communes appartenant strictement à son département
    let communesFeatures: any[] = [];
    if (deptRow?.id) {
      try {
        const commRows = asRows(
          await db.execute(sql`
            SELECT
              c.id, c.nom,
              ST_AsGeoJSON(ST_Transform(ST_Force2D(c.geom), 4326)) AS geojson
            FROM communes c
            WHERE c.geom IS NOT NULL
              AND (
                c.departement_id = ${Number(deptRow.id)}
                OR EXISTS (
                  SELECT 1 FROM departements d
                  WHERE d.id = ${Number(deptRow.id)}
                    AND d.geom IS NOT NULL
                    AND ST_Intersects(d.geom, ST_Transform(ST_PointOnSurface(ST_Force2D(c.geom)), ST_SRID(d.geom)))
                )
              )
            ORDER BY c.nom ASC
          `)
        );
        communesFeatures = commRows
          .map((c) => {
            const geometry = parseGeo(c.geojson);
            if (!geometry) return null;
            return {
              type: 'Feature' as const,
              geometry,
              properties: {
                id: c.id,
                nom: c.nom,
                name: c.nom,
                departement: deptRow.nom,
              },
            };
          })
          .filter(Boolean);
      } catch (commErr) {
        console.warn('[GET /amodiataires/me/map-data] communes query failed:', commErr);
      }
    }

    // 4. Zones protégées de son département uniquement : Forêt classée, AMP, Réserve, Zone tampon
    const foretClasseeFeatures: any[] = [];
    const ampFeatures: any[] = [];
    const reserveFeatures: any[] = [];
    const zoneTamponFeatures: any[] = [];

    if (deptRow?.id) {
      try {
        const pzCols = asRows(
          await db.execute(sql`
            SELECT column_name, data_type
            FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'protected_zones'
          `)
        );
        const colNames = pzCols.map((c) => c.column_name);
        const geomCol = colNames.includes('geom')
          ? 'geom'
          : colNames.includes('zone_geo')
            ? 'zone_geo'
            : colNames.includes('geometry')
              ? 'geometry'
              : null;

        if (geomCol) {
          const colType = String(pzCols.find((c) => c.column_name === geomCol)?.data_type || '').toLowerCase();
          const fallbackSrid = parseInt(process.env.PROTECTED_ZONES_SRID || '32628', 10);
          const srcExpr =
            geomCol === 'geom' || geomCol === 'zone_geo'
              ? `${geomCol} AS geom0`
              : colType.includes('json')
                ? `CASE WHEN ${geomCol} IS NULL THEN NULL WHEN jsonb_typeof(${geomCol}) = 'object' AND (${geomCol}->>'type') = 'Feature' THEN ST_GeomFromGeoJSON((${geomCol}->'geometry')::text) ELSE ST_GeomFromGeoJSON(${geomCol}::text) END AS geom0`
                : `CASE WHEN ${geomCol} IS NULL OR trim(${geomCol}) = '' THEN NULL ELSE ST_GeomFromGeoJSON(${geomCol}) END AS geom0`;

          const pzSql = `
            WITH dept_area AS (
              SELECT geom FROM departements WHERE id = ${Number(deptRow.id)} AND geom IS NOT NULL LIMIT 1
            ),
            src AS (
              SELECT id, name, type, surface_ha, perimetre_m, ${srcExpr}
              FROM protected_zones
              WHERE LOWER(COALESCE(type, '')) IN ('foret_classee', 'amp', 'reserve', 'zone_tampon')
                 OR LOWER(COALESCE(type, '')) LIKE '%foret%'
                 OR LOWER(COALESCE(type, '')) LIKE '%reserve%'
                 OR LOWER(COALESCE(type, '')) LIKE '%tampon%'
                 OR LOWER(COALESCE(type, '')) LIKE '%marine%'
            ),
            norm AS (
              SELECT
                id, name, type, surface_ha, perimetre_m,
                CASE
                  WHEN geom0 IS NULL THEN NULL
                  WHEN ST_SRID(geom0) = 0 THEN ST_SetSRID(
                    geom0,
                    CASE
                      WHEN abs(ST_XMin(ST_Envelope(geom0))) > 180 OR abs(ST_XMax(ST_Envelope(geom0))) > 180
                        OR abs(ST_YMin(ST_Envelope(geom0))) > 90 OR abs(ST_YMax(ST_Envelope(geom0))) > 90
                      THEN ${fallbackSrid}
                      ELSE 4326
                    END
                  )
                  ELSE geom0
                END AS geom_set
              FROM src
            )
            SELECT
              n.id, n.name, n.type, n.surface_ha, n.perimetre_m,
              ST_AsGeoJSON(ST_Transform(ST_Force2D(n.geom_set), 4326)) AS geojson
            FROM norm n
            JOIN dept_area da
              ON n.geom_set IS NOT NULL
             AND ST_Intersects(ST_Transform(ST_Force2D(n.geom_set), ST_SRID(da.geom)), da.geom)
          `;
          const pzRows = asRows(await db.execute(sql.raw(pzSql)));
          for (const pz of pzRows) {
            const geometry = parseGeo(pz.geojson);
            if (!geometry) continue;
            const rawType = normalizeStr(pz.type);
            let mappedType: 'foret_classee' | 'amp' | 'reserve' | 'zone_tampon' | null = null;
            if (rawType.includes('foret')) mappedType = 'foret_classee';
            else if (rawType === 'amp' || rawType.includes('marine')) mappedType = 'amp';
            else if (rawType.includes('tampon')) mappedType = 'zone_tampon';
            else if (rawType.includes('reserve')) mappedType = 'reserve';
            if (!mappedType) continue;

            const feature = {
              type: 'Feature' as const,
              geometry,
              properties: {
                id: pz.id,
                name: pz.name || mappedType,
                nom: pz.name || mappedType,
                type: mappedType,
                surface_ha: pz.surface_ha != null ? Number(pz.surface_ha) : null,
                perimetre_m: pz.perimetre_m != null ? Number(pz.perimetre_m) : null,
                departement: deptRow.nom,
                region: deptRow.regionNom || amo.region || null,
              },
            };
            if (mappedType === 'foret_classee') foretClasseeFeatures.push(feature);
            else if (mappedType === 'amp') ampFeatures.push(feature);
            else if (mappedType === 'reserve') reserveFeatures.push(feature);
            else if (mappedType === 'zone_tampon') zoneTamponFeatures.push(feature);
          }
        }
      } catch (pzErr) {
        console.warn('[GET /amodiataires/me/map-data] protected_zones query failed:', pzErr);
      }
    }

    // 5. Abattages (prélèvements validés & déclarations) effectués strictement dans sa / ses zone(s) amodiée(s)
    const abattages: any[] = [];
    if (zoneRows.length > 0) {
      try {
        const actRows = asRows(
          await db.execute(sql`
            SELECT
              ha.id,
              ha.lat,
              ha.lon,
              ha.species_name AS "species",
              ha.scientific_name AS "scientificName",
              ha.quantity,
              COALESCE(ha.hunting_date, ha.created_at) AS "date",
              ha.location,
              ha.region,
              ha.departement,
              ha.commune,
              COALESCE(ha.permit_number, p.permit_number) AS "permitNumber",
              z.name AS "zoneName"
            FROM hunting_activities ha
            JOIN zones z
              ON z.amodiataire_id = ${amoId}
             AND z.geometry IS NOT NULL
             AND ha.lat IS NOT NULL
             AND ha.lon IS NOT NULL
             AND ST_Intersects(
               ST_Transform(ST_Force2D(z.geometry), 4326),
               ST_SetSRID(ST_MakePoint(ha.lon, ha.lat), 4326)
             )
            LEFT JOIN permits p ON p.id = ha.permit_id
            ORDER BY COALESCE(ha.hunting_date, ha.created_at) DESC
            LIMIT 500
          `)
        );
        for (const r of actRows) {
          const lat = Number(r.lat);
          const lon = Number(r.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          abattages.push({
            id: r.id,
            lat,
            lon,
            species: r.species || null,
            scientificName: r.scientificName || null,
            quantity: r.quantity ?? 1,
            date: r.date || null,
            location: r.location || r.zoneName || null,
            region: r.region || amo.region || null,
            departement: r.departement || deptRow?.nom || amo.departement || null,
            commune: r.commune || null,
            permitNumber: r.permitNumber || null,
            source: 'activity',
          });
        }
      } catch (actErr) {
        console.warn('[GET /amodiataires/me/map-data] hunting_activities query failed:', actErr);
      }

      try {
        const declRows = asRows(
          await db.execute(sql`
            SELECT
              de.id,
              de.lat,
              de.lon,
              COALESCE(NULLIF(TRIM(de.nom_espece), ''), NULLIF(TRIM(e.nom), ''), de.espece_id) AS "species",
              COALESCE(NULLIF(TRIM(de.nom_scientifique), ''), NULLIF(TRIM(e.nom_scientifique), ''), NULL) AS "scientificName",
              de.quantity AS "quantity",
              de.created_at AS "date",
              de.location AS "location",
              de.region,
              de.departement,
              de.commune,
              de.permit_number AS "permitNumber",
              z.name AS "zoneName"
            FROM declaration_especes de
            LEFT JOIN especes e ON e.id::text = de.espece_id OR LOWER(e.nom) = LOWER(de.nom_espece)
            JOIN zones z
              ON z.amodiataire_id = ${amoId}
             AND z.geometry IS NOT NULL
             AND de.lat IS NOT NULL
             AND de.lon IS NOT NULL
             AND COALESCE(de.status, 'pending') <> 'approved'
             AND ST_Intersects(
               ST_Transform(ST_Force2D(z.geometry), 4326),
               ST_SetSRID(ST_MakePoint(de.lon, de.lat), 4326)
             )
            ORDER BY de.created_at DESC
            LIMIT 500
          `)
        );
        for (const r of declRows) {
          const lat = Number(r.lat);
          const lon = Number(r.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          abattages.push({
            id: r.id,
            lat,
            lon,
            species: r.species || null,
            scientificName: r.scientificName || null,
            quantity: r.quantity ?? 1,
            date: r.date || null,
            location: r.location || r.zoneName || null,
            region: r.region || amo.region || null,
            departement: r.departement || deptRow?.nom || amo.departement || null,
            commune: r.commune || null,
            permitNumber: r.permitNumber || null,
            source: 'declaration',
          });
        }
      } catch (declErr) {
        console.warn('[GET /amodiataires/me/map-data] declaration_especes query failed:', declErr);
      }
    }

    // Vérifier l'option administrative de visibilité des zones amodiées sur la carte des amodiataires
    let showAmodieeZonesOnMap = true;
    try {
      const settingRows = asRows(
        await db.execute(sql`
          SELECT setting_value FROM system_settings
          WHERE setting_key = 'amodiataire_show_zones_on_map'
          LIMIT 1
        `)
      );
      if (settingRows.length > 0) {
        const val = settingRows[0]?.setting_value;
        showAmodieeZonesOnMap = !(val === 'false' || val === '0' || val === 0 || val === false);
      }
    } catch {
      showAmodieeZonesOnMap = true;
    }

    const visibleAmodieesFeatures = showAmodieeZonesOnMap ? amodieesFeatures : [];

    res.json({
      meta: {
        amodiataireId: amoId,
        amodiataireName: amo.name,
        region: deptRow?.regionNom || amo.region || null,
        departement: deptRow?.nom || amo.departement || null,
        zonesCount: visibleAmodieesFeatures.length,
        showAmodieeZonesOnMap,
        center,
        zoom: visibleAmodieesFeatures.length > 0 ? 11 : 9,
      },
      amodieesGeoJSON: { type: 'FeatureCollection', features: visibleAmodieesFeatures },
      departementsGeoJSON: { type: 'FeatureCollection', features: departementsFeatures },
      communesGeoJSON: { type: 'FeatureCollection', features: communesFeatures },
      foretClasseeGeoJSON: { type: 'FeatureCollection', features: foretClasseeFeatures },
      ampGeoJSON: { type: 'FeatureCollection', features: ampFeatures },
      reserveGeoJSON: { type: 'FeatureCollection', features: reserveFeatures },
      zoneTamponGeoJSON: { type: 'FeatureCollection', features: zoneTamponFeatures },
      abattages,
    });
  } catch (err) {
    console.error('[GET /amodiataires/me/map-data]', err);
    res.status(500).json({ message: 'Erreur chargement de la carte amodiataire' });
  }
});

// GET /api/amodiataires - liste avec résumé par amodiataire et filtrage géographique strict (Région -> Département)
router.get('/', async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    const agentOrAdmin = isAgentOrAdmin(user);
    const { region, departement } = req.query as { region?: string; departement?: string };
    const scope = await resolveAmodiataireGeoScope(user);

    if (agentOrAdmin && scope.missingDepartement) {
      return res.status(403).json({
        message: "Département non défini pour cet agent de secteur. Contactez un administrateur.",
      });
    }

    const amoRows = asRows(
      await db.execute(sql`
        SELECT
          a.id,
          a.user_id AS "userId",
          u.username AS "username",
          a.name,
          a.company_name AS "companyName",
          a.phone,
          a.email,
          a.id_number AS "idNumber",
          COALESCE(
            NULLIF(TRIM(a.photo), ''),
            (
              SELECT NULLIF(TRIM(z.responsible_photo), '')
              FROM zones z
              WHERE z.amodiataire_id = a.id
                AND NULLIF(TRIM(z.responsible_photo), '') IS NOT NULL
              ORDER BY z.id ASC
              LIMIT 1
            )
          ) AS photo,
          a.region,
          a.departement,
          a.commune,
          a.address,
          a.notes,
          a.is_active AS "isActive",
          a.created_at AS "createdAt"
        FROM amodiataires a
        LEFT JOIN users u ON u.id = a.user_id
        ORDER BY a.region ASC NULLS LAST, a.departement ASC NULLS LAST, a.name ASC
      `)
    );

    if (amoRows.length === 0) {
      return res.json([]);
    }

    await ensureZonesGeometryAndAdminIntegrity();
    const [zonesRes, licencesRes, paymentsRes, guidesRes, pisteursRes, habitatRes, socioRes] = await Promise.all([
      db.execute(sql`
        SELECT
          z.id, z.name, z.region, z.departement, z.commune, z.amodiataire_id AS "amodiataireId",
          z.guides_count AS "guidesCount", z.trackers_count AS "trackersCount",
          COALESCE(
            ${buildSafeZoneAreaHaSql('z.geometry')},
            z.area_sq_km * 100.0,
            0
          ) AS "superficieHa"
        FROM zones z
        WHERE z.amodiataire_id IS NOT NULL
      `),
      db.execute(sql`
        SELECT * FROM amodiataire_licences ORDER BY confirmed_at DESC, id DESC
      `),
      db.execute(sql`
        SELECT * FROM zone_amodiation_payments ORDER BY confirmed_at DESC, id DESC
      `),
      db.execute(sql`
        SELECT id, zone_id AS "zoneId" FROM hunting_guides WHERE COALESCE(is_active, true) = true AND zone_id IS NOT NULL
      `),
      db.execute(sql`
        SELECT id, zone_id AS "zoneId" FROM zone_pisteurs WHERE COALESCE(is_active, true) = true
      `),
      db.execute(sql`
        SELECT amodiataire_id AS "amodiataireId", status, amount_fcfa AS "amountFcfa" FROM amodiataire_habitat_activities
      `),
      db.execute(sql`
        SELECT amodiataire_id AS "amodiataireId", status, amount_fcfa AS "amountFcfa" FROM amodiataire_socio_investments
      `),
    ]);

    const zones = asRows(zonesRes);
    const licences = asRows(licencesRes);
    const payments = asRows(paymentsRes);
    const guides = asRows(guidesRes);
    const pisteurs = asRows(pisteursRes);
    const habitats = asRows(habitatRes);
    const socios = asRows(socioRes);

    const filteredAmos = amoRows.filter((a) => {
      const amoId = Number(a.id);
      const myZones = zones.filter((z) => Number(z.amodiataireId) === amoId);
      if (!agentOrAdmin) {
        return Number(a.userId) === Number(user?.id);
      }
      // 1) Portée géographique stricte du compte connecté (Agent régional -> Région, Responsable secteur -> Département)
      if (!matchesGeoScope(a, myZones, scope)) {
        return false;
      }
      // 2) Filtres de requête optionnels (Région / Département)
      if (region && region !== 'toutes') {
        const reqReg = normalizeStr(region);
        const matchReg = normalizeStr(a.region) === reqReg || myZones.some((z) => normalizeStr(z.region) === reqReg);
        if (!matchReg) return false;
      }
      if (departement && departement !== 'tous') {
        const reqDept = normalizeDeptStr(departement);
        const matchDept =
          normalizeDeptStr(a.departement) === reqDept || myZones.some((z) => normalizeDeptStr(z.departement) === reqDept);
        if (!matchDept) return false;
      }
      return true;
    });

    if (filteredAmos.length === 0) {
      return res.json([]);
    }

    const enriched = filteredAmos.map((amo) => {
      const amoId = Number(amo.id);
      const myZones = zones.filter((z) => Number(z.amodiataireId) === amoId);
      const myZoneIds = new Set(myZones.map((z) => Number(z.id)));
      const myLicences = licences.filter((l) => Number(l.amodiataire_id) === amoId);
      const myPayments = payments.filter((p) => Number(p.amodiataire_id) === amoId);
      const guidesLinked = guides.filter((g) => myZoneIds.has(Number(g.zoneId))).length;
      const guidesDecl = myZones.reduce((acc, z) => acc + (Number(z.guidesCount) || 0), 0);
      const pisteursLinked = pisteurs.filter((p) => myZoneIds.has(Number(p.zoneId))).length;
      const pisteursDecl = myZones.reduce((acc, z) => acc + (Number(z.trackersCount) || 0), 0);

      const myHabitats = habitats.filter((h) => Number(h.amodiataireId) === amoId);
      const mySocios = socios.filter((s) => Number(s.amodiataireId) === amoId);

      const latestLicence = myLicences[0] || null;
      const totalAmodiation = myPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
      const totalSuperficieHa = myZones.reduce((s, z) => s + (Number(z.superficieHa) || 0), 0);

      const firstZoneWithReg = myZones.find((z) => z.region && String(z.region).trim() !== '');
      const firstZoneWithDep = myZones.find((z) => z.departement && String(z.departement).trim() !== '');

      return {
        ...amo,
        region: amo.region && String(amo.region).trim() ? amo.region : (firstZoneWithReg?.region || null),
        departement: amo.departement && String(amo.departement).trim() ? amo.departement : (firstZoneWithDep?.departement || null),
        photo: toAmodiataireFileUrl(amo.photo),
        zones: myZones,
        totalSuperficieHa: Math.round(totalSuperficieHa * 100) / 100,
        guidesCount: Math.max(guidesLinked, guidesDecl),
        pisteursCount: Math.max(pisteursLinked, pisteursDecl),
        latestLicence: latestLicence
          ? {
              id: latestLicence.id,
              licenceNumber: latestLicence.licence_number,
              licenceDate: latestLicence.licence_date,
              receiptNumber: latestLicence.receipt_number,
              amount: Number(latestLicence.amount) || 0,
              status: latestLicence.status,
              attachments: parseJsonArray(latestLicence.attachments),
            }
          : null,
        totalAmodiationPaid: totalAmodiation,
        amodiationPaymentsCount: myPayments.length,
        pendingValidationsCount:
          myHabitats.filter((h) => h.status === 'pending').length +
          mySocios.filter((s) => s.status === 'pending').length,
      };
    });

    res.json(enriched);
  } catch (err) {
    console.error('[GET /amodiataires]', err);
    res.status(500).json({ message: 'Erreur chargement des amodiataires' });
  }
});

// GET /api/amodiataires/:id/dashboard - fiche complète (6 onglets)
router.get('/:id/dashboard', async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    const amoId = Number(req.params.id);
    if (!Number.isFinite(amoId) || amoId <= 0) {
      return res.status(400).json({ message: 'ID amodiataire invalide' });
    }
    if (!(await canAccessAmodiataire(user, amoId))) {
      return res.status(403).json({ message: 'Accès refusé à cette fiche amodiataire' });
    }

    const amoRows = asRows(
      await db.execute(sql`
        SELECT
          a.*,
          u.username AS "username"
        FROM amodiataires a
        LEFT JOIN users u ON u.id = a.user_id
        WHERE a.id = ${amoId}
        LIMIT 1
      `)
    );
    const amo = amoRows[0];
    if (!amo) {
      return res.status(404).json({ message: 'Amodiataire non trouvé' });
    }

    await ensureZonesGeometryAndAdminIntegrity();
    const myZones = asRows(
      await db.execute(sql`
        SELECT
          z.id, z.name, z.type, z.status, z.region, z.departement, z.commune, z.arrondissement,
          z.guides_count AS "guidesCount", z.trackers_count AS "trackersCount",
          z.responsible_name AS "responsibleName", z.responsible_phone AS "responsiblePhone",
          z.responsible_email AS "responsibleEmail", z.responsible_photo AS "responsiblePhoto",
          z.centroid_lat AS "centroidLat", z.centroid_lon AS "centroidLon",
          COALESCE(
            ${buildSafeZoneAreaHaSql('z.geometry')},
            z.area_sq_km * 100.0,
            0
          ) AS "superficieHa"
        FROM zones z
        WHERE z.amodiataire_id = ${amoId}
        ORDER BY z.name ASC
      `)
    );

    const zoneIds = myZones.map((z) => Number(z.id));
    const zoneIdsSql = zoneIds.length > 0 ? sql.join(zoneIds.map((id) => sql`${id}`), sql`, `) : null;

    const [licencesRes, paymentsRes, guidesRes, pisteursRes, habitatRes, socioRes] = await Promise.all([
      db.execute(sql`
        SELECT * FROM amodiataire_licences
        WHERE amodiataire_id = ${amoId}
        ORDER BY confirmed_at DESC, id DESC
      `),
      db.execute(sql`
        SELECT
          p.*,
          z.name AS "zoneName"
        FROM zone_amodiation_payments p
        LEFT JOIN zones z ON z.id = p.zone_id
        WHERE p.amodiataire_id = ${amoId}
        ORDER BY p.confirmed_at DESC, p.id DESC
      `),
      zoneIdsSql
        ? db.execute(sql`
            SELECT DISTINCT
              hg.id, hg.first_name AS "firstName", hg.last_name AS "lastName",
              hg.phone, hg.region, hg.departement, hg.id_number AS "idNumber",
              hg.photo, hg.zone_id AS "zoneId", hg.is_active AS "isActive",
              z.name AS "zoneName"
            FROM hunting_guides hg
            LEFT JOIN zone_guides zg ON zg.guide_id = hg.id
            LEFT JOIN zones z ON z.id = COALESCE(hg.zone_id, zg.zone_id)
            WHERE hg.zone_id IN (${zoneIdsSql}) OR zg.zone_id IN (${zoneIdsSql})
            ORDER BY hg.last_name ASC, hg.first_name ASC
          `)
        : Promise.resolve([]),
      zoneIdsSql
        ? db.execute(sql`
            SELECT
              p.id, p.zone_id AS "zoneId", p.first_name AS "firstName", p.last_name AS "lastName",
              p.phone, p.attestation_number AS "attestationNumber", p.receipt_number AS "receiptNumber",
              p.photo, p.is_active AS "isActive", z.name AS "zoneName"
            FROM zone_pisteurs p
            LEFT JOIN zones z ON z.id = p.zone_id
            WHERE p.zone_id IN (${zoneIdsSql})
            ORDER BY p.last_name ASC, p.first_name ASC
          `)
        : Promise.resolve([]),
      db.execute(sql`
        SELECT h.*, z.name AS "zoneName"
        FROM amodiataire_habitat_activities h
        LEFT JOIN zones z ON z.id = h.zone_id
        WHERE h.amodiataire_id = ${amoId}
        ORDER BY h.created_at DESC, h.id DESC
      `),
      db.execute(sql`
        SELECT s.*, z.name AS "zoneName"
        FROM amodiataire_socio_investments s
        LEFT JOIN zones z ON z.id = s.zone_id
        WHERE s.amodiataire_id = ${amoId}
        ORDER BY s.created_at DESC, s.id DESC
      `),
    ]);

    const licences = asRows(licencesRes).map((l) => ({
      id: l.id,
      amodiataireId: l.amodiataire_id,
      campagneId: l.campagne_id,
      campagneLabel: l.campagne_label,
      licenceNumber: l.licence_number,
      licenceDate: l.licence_date,
      receiptNumber: l.receipt_number,
      amount: Number(l.amount) || 0,
      status: l.status,
      attachments: parseJsonArray(l.attachments),
      notes: l.notes,
      confirmedBy: l.confirmed_by,
      confirmedByName: l.confirmed_by_name,
      confirmedAt: l.confirmed_at,
    }));

    const amodiationPayments = asRows(paymentsRes).map((p) => ({
      id: p.id,
      zoneId: p.zone_id,
      zoneName: p.zoneName,
      amodiataireId: p.amodiataire_id,
      campagneId: p.campagne_id,
      campagneLabel: p.campagne_label,
      superficieHa: p.superficie_ha != null ? Number(p.superficie_ha) : null,
      amount: Number(p.amount) || 0,
      receiptNumber: p.receipt_number,
      paidAt: p.paid_at,
      status: p.status,
      attachments: parseJsonArray(p.attachments),
      notes: p.notes,
      confirmedBy: p.confirmed_by,
      confirmedByName: p.confirmed_by_name,
      confirmedAt: p.confirmed_at,
    }));

    const guides = asRows(guidesRes);
    const pisteurs = asRows(pisteursRes);
    const guideIds = guides.map((g) => Number(g.id));
    const guideIdsSql = guideIds.length > 0 ? sql.join(guideIds.map((id) => sql`${id}`), sql`, `) : null;

    // Chasseurs accueillis via les guides de la zone + leurs permis + armes + taxes
    const associationsRows = guideIdsSql
      ? asRows(
          await db.execute(sql`
            SELECT
              gha.id AS "associationId",
              gha.guide_id AS "guideId",
              gha.hunter_id AS "hunterId",
              gha.associated_at AS "associatedAt",
              gha.is_active AS "isActive",
              h.first_name AS "firstName",
              h.last_name AS "lastName",
              h.phone,
              h.category,
              h.nationality,
              h.pays,
              h.region,
              h.departement,
              h.weapon_type AS "weaponType",
              h.weapon_brand AS "weaponBrand",
              h.weapon_reference AS "weaponReference",
              h.weapon_caliber AS "weaponCaliber",
              hg.first_name AS "guideFirstName",
              hg.last_name AS "guideLastName",
              hg.zone_id AS "zoneId"
            FROM guide_hunter_associations gha
            INNER JOIN hunters h ON h.id = gha.hunter_id
            INNER JOIN hunting_guides hg ON hg.id = gha.guide_id
            WHERE gha.guide_id IN (${guideIdsSql})
            ORDER BY gha.associated_at DESC
          `)
        )
      : [];

    const hunterIds = Array.from(new Set(associationsRows.map((a) => Number(a.hunterId))));
    const hunterIdsSql = hunterIds.length > 0 ? sql.join(hunterIds.map((id) => sql`${id}`), sql`, `) : null;

    const [permitsRes, taxesRes, declarationsRes] = await Promise.all([
      hunterIdsSql
        ? db.execute(sql`
            SELECT
              p.id, p.permit_number AS "permitNumber", p.hunter_id AS "hunterId",
              p.issue_date AS "issueDate", p.expiry_date AS "expiryDate",
              p.status, p.price, p.type, p.category_id AS "categoryId",
              p.receipt_number AS "receiptNumber", p.area, p.weapons,
              pc.label_fr AS "categoryLabel", pc.groupe AS "categoryGroupe", pc.genre AS "categoryGenre"
            FROM permits p
            LEFT JOIN permit_categories pc ON pc.key = p.category_id
            WHERE p.hunter_id IN (${hunterIdsSql})
            ORDER BY p.issue_date DESC
          `)
        : Promise.resolve([]),
      hunterIdsSql
        ? db.execute(sql`
            SELECT
              t.id, t.tax_number AS "taxNumber", t.hunter_id AS "hunterId",
              t.permit_id AS "permitId", t.amount, t.issue_date AS "issueDate",
              t.animal_type AS "animalType", t.quantity, t.receipt_number AS "receiptNumber"
            FROM taxes t
            WHERE t.hunter_id IN (${hunterIdsSql})
            ORDER BY t.issue_date DESC
          `)
        : Promise.resolve([]),
      guideIdsSql || hunterIdsSql
        ? db.execute(sql`
            SELECT
              de.id, de.hunter_id AS "hunterId", de.guide_id AS "guideId",
              de.permit_number AS "permitNumber", de.espece_id AS "especeId",
              COALESCE(NULLIF(TRIM(e.nom), ''), NULLIF(TRIM(de.nom_espece), ''), de.espece_id) AS "speciesName",
              COALESCE(NULLIF(TRIM(e.nom_scientifique), ''), NULLIF(TRIM(de.nom_scientifique), ''), '') AS "scientificName",
              de.sexe, de.quantity, de.status, de.location, de.created_at AS "createdAt"
            FROM declaration_especes de
            LEFT JOIN especes e ON e.id::text = de.espece_id OR LOWER(e.nom) = LOWER(de.nom_espece)
            WHERE (
              ${guideIdsSql ? sql`de.guide_id IN (${guideIdsSql})` : sql`FALSE`}
              OR ${hunterIdsSql ? sql`de.hunter_id IN (${hunterIdsSql})` : sql`FALSE`}
            )
            ORDER BY de.created_at DESC
          `)
        : Promise.resolve([]),
    ]);

    const permits = asRows(permitsRes);
    const taxes = asRows(taxesRes);
    const declarations = asRows(declarationsRes);

    // Regrouper par chasseur unique pour l'affichage
    const huntersMap = new Map<number, any>();
    for (const row of associationsRows) {
      const hid = Number(row.hunterId);
      if (!huntersMap.has(hid)) {
        const hunterPermits = permits.filter((p) => Number(p.hunterId) === hid);
        const hunterTaxes = taxes.filter((t) => Number(t.hunterId) === hid);
        huntersMap.set(hid, {
          hunterId: hid,
          firstName: row.firstName,
          lastName: row.lastName,
          phone: row.phone,
          category: row.category,
          nationality: row.nationality,
          pays: row.pays,
          region: row.region,
          departement: row.departement,
          weaponType: row.weaponType,
          weaponBrand: row.weaponBrand,
          weaponReference: row.weaponReference,
          weaponCaliber: row.weaponCaliber,
          guideName: `${row.guideFirstName || ''} ${row.guideLastName || ''}`.trim(),
          associatedAt: row.associatedAt,
          permits: hunterPermits,
          taxes: hunterTaxes,
        });
      }
    }
    const huntersList = Array.from(huntersMap.values());

    // KPIs Espèces prélevées
    const speciesMap = new Map<string, { speciesName: string; scientificName: string; quantity: number; male: number; female: number; approvedQty: number }>();
    let totalPiecesHarvested = 0;
    for (const d of declarations) {
      const qty = Number(d.quantity) || 0;
      totalPiecesHarvested += qty;
      const key = normalizeStr(d.speciesName || d.especeId);
      const prev = speciesMap.get(key) || {
        speciesName: d.speciesName || 'Espèce inconnue',
        scientificName: d.scientificName || '',
        quantity: 0,
        male: 0,
        female: 0,
        approvedQty: 0,
      };
      prev.quantity += qty;
      const sx = normalizeStr(d.sexe);
      if (sx.includes('male') && !sx.includes('fem')) prev.male += qty;
      else if (sx.includes('fem')) prev.female += qty;
      if (d.status === 'approved') prev.approvedQty += qty;
      speciesMap.set(key, prev);
    }

    // KPIs Armes
    const weaponsMap = new Map<string, { weaponType: string; brand: string; caliber: string; count: number }>();
    for (const h of huntersList) {
      if (!h.weaponType && !h.weaponBrand && !h.weaponCaliber) continue;
      const wt = h.weaponType || 'Non précisé';
      const wb = h.weaponBrand || 'Non précisée';
      const wc = h.weaponCaliber || 'Non précisé';
      const key = `${wt}|${wb}|${wc}`;
      const prev = weaponsMap.get(key) || { weaponType: wt, brand: wb, caliber: wc, count: 0 };
      prev.count += 1;
      weaponsMap.set(key, prev);
    }

    // KPIs Permis touristes
    const touristMatrix = {
      petiteChasse: { s1: 0, s2: 0, m1: 0, total: 0 },
      gibierEau: { s1: 0, s2: 0, m1: 0, total: 0 },
      grandeChasse: { s1: 0, s2: 0, m1: 0, total: 0 },
      totalGeneral: 0,
    };
    let permitsRevenue = 0;
    for (const p of permits) {
      permitsRevenue += Number(p.price) || 0;
      const label = normalizeStr(`${p.categoryLabel || ''} ${p.type || ''} ${p.categoryId || ''} ${p.categoryGroupe || ''}`);
      let bucket: { s1: number; s2: number; m1: number; total: number } | null = null;
      if (label.includes('eau') || label.includes('waterfowl')) bucket = touristMatrix.gibierEau;
      else if (label.includes('grande')) bucket = touristMatrix.grandeChasse;
      else if (label.includes('petite')) bucket = touristMatrix.petiteChasse;
      if (bucket) {
        if (label.includes('2 sem') || label.includes('02 sem') || label.includes('14')) bucket.s2++;
        else if (label.includes('mois') || label.includes('30')) bucket.m1++;
        else bucket.s1++;
        bucket.total++;
        touristMatrix.totalGeneral++;
      }
    }

    const slaughterTaxesRevenue = taxes.reduce((s, t) => s + (Number(t.amount) || 0), 0);
    const licencesTotal = licences.reduce((s, l) => s + (Number(l.amount) || 0), 0);
    const amodiationTotal = amodiationPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0);

    const habitatActivities = asRows(habitatRes).map((h) => ({
      id: h.id,
      campagneId: h.campagne_id,
      zoneId: h.zone_id,
      zoneName: h.zoneName,
      amodiataireId: h.amodiataire_id,
      category: h.category,
      activityType: h.activity_type,
      description: h.description,
      amountFcfa: Number(h.amount_fcfa) || 0,
      activityDate: h.activity_date,
      observations: h.observations,
      coordFormat: h.coord_format || null,
      latitude: h.latitude != null ? Number(h.latitude) : null,
      longitude: h.longitude != null ? Number(h.longitude) : null,
      utmX: h.utm_x != null ? Number(h.utm_x) : null,
      utmY: h.utm_y != null ? Number(h.utm_y) : null,
      commune: h.commune || null,
      resourcePersonName: h.resource_person_name || null,
      resourcePersonPhone: h.resource_person_phone || null,
      resourcePersonRole: h.resource_person_role || null,
      attachments: parseJsonArray(h.attachments),
      status: h.status,
      validatedBy: h.validated_by,
      validatedByName: h.validated_by_name,
      validatedAt: h.validated_at,
      reviewNotes: h.review_notes,
      createdAt: h.created_at,
    }));

    const socioInvestments = asRows(socioRes).map((s) => ({
      id: s.id,
      campagneId: s.campagne_id,
      zoneId: s.zone_id,
      zoneName: s.zoneName,
      amodiataireId: s.amodiataire_id,
      commune: s.commune,
      village: s.village,
      domain: s.domain,
      realisation: s.realisation,
      amountFcfa: Number(s.amount_fcfa) || 0,
      investmentDate: s.investment_date,
      observations: s.observations,
      coordFormat: s.coord_format || null,
      latitude: s.latitude != null ? Number(s.latitude) : null,
      longitude: s.longitude != null ? Number(s.longitude) : null,
      utmX: s.utm_x != null ? Number(s.utm_x) : null,
      utmY: s.utm_y != null ? Number(s.utm_y) : null,
      resourcePersonName: s.resource_person_name || null,
      resourcePersonPhone: s.resource_person_phone || null,
      resourcePersonRole: s.resource_person_role || null,
      attachments: parseJsonArray(s.attachments),
      status: s.status,
      validatedBy: s.validated_by,
      validatedByName: s.validated_by_name,
      validatedAt: s.validated_at,
      reviewNotes: s.review_notes,
      createdAt: s.created_at,
    }));

    const totalSuperficieHa = myZones.reduce((s, z) => s + (Number(z.superficieHa) || 0), 0);
    const habitatValidatedFcfa = habitatActivities
      .filter((h) => h.status === 'validated')
      .reduce((s, h) => s + h.amountFcfa, 0);
    const socioValidatedFcfa = socioInvestments
      .filter((i) => i.status === 'validated')
      .reduce((s, i) => s + i.amountFcfa, 0);

    res.json({
      amodiataire: {
        id: amo.id,
        userId: amo.user_id,
        username: amo.username,
        name: amo.name,
        companyName: amo.company_name,
        phone: amo.phone,
        email: amo.email,
        idNumber: amo.id_number,
        photo: toAmodiataireFileUrl(
          (typeof amo.photo === 'string' && amo.photo.trim() ? amo.photo.trim() : null) ||
          myZones.find((z) => typeof z.responsiblePhoto === 'string' && z.responsiblePhoto.trim())?.responsiblePhoto?.trim() ||
          null
        ),
        region: amo.region,
        departement: amo.departement,
        commune: amo.commune,
        address: amo.address,
        notes: amo.notes,
        isActive: amo.is_active,
        createdAt: amo.created_at,
      },
      zones: myZones,
      licences,
      amodiationPayments,
      guides,
      pisteurs,
      hunters: huntersList,
      declarations,
      habitatActivities,
      socioInvestments,
      kpis: {
        totalZones: myZones.length,
        totalSuperficieHa: Math.round(totalSuperficieHa * 100) / 100,
        totalGuides: Math.max(
          guides.length,
          myZones.reduce((s, z) => s + (Number(z.guidesCount) || 0), 0)
        ),
        totalPisteurs: Math.max(
          pisteurs.length,
          myZones.reduce((s, z) => s + (Number(z.trackersCount) || 0), 0)
        ),
        totalHuntersHosted: huntersList.length,
        totalPermits: permits.length,
        touristMatrix,
        totalPiecesHarvested,
        speciesHarvested: Array.from(speciesMap.values()).sort((a, b) => b.quantity - a.quantity),
        weaponsBreakdown: Array.from(weaponsMap.values()).sort((a, b) => b.count - a.count),
        revenues: {
          licencesTotal,
          amodiationTotal,
          permitsRevenue,
          slaughterTaxesRevenue,
          totalRevenue: licencesTotal + amodiationTotal + permitsRevenue + slaughterTaxesRevenue,
        },
        habitatValidatedFcfa,
        socioValidatedFcfa,
      },
    });
  } catch (err) {
    console.error('[GET /amodiataires/:id/dashboard]', err);
    res.status(500).json({ message: 'Erreur chargement tableau de bord amodiataire' });
  }
});

// POST /api/amodiataires - création (Agent/Admin)
router.post('/', upload.single('photo'), async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!isAgentOrAdmin(user)) {
      return res.status(403).json({ message: 'Seuls les agents et administrateurs peuvent créer un amodiataire.' });
    }

    const {
      name,
      companyName,
      phone,
      email,
      idNumber,
      region,
      departement,
      commune,
      address,
      notes,
      zoneIds,
      createAccount,
      username,
      password,
    } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ message: 'Le nom de l’amodiataire est requis.' });
    }

    const hasCredentials = Boolean(String(username || '').trim() || String(password || '').trim());
    let linkedUserId: number | null = null;
    if (String(createAccount) === 'true' || hasCredentials) {
      if (!String(username || '').trim() || !String(password || '')) {
        return res.status(400).json({
          message: "Veuillez renseigner à la fois le nom d'utilisateur et le mot de passe pour activer le compte.",
        });
      }
      try {
        linkedUserId = await createAndActivateChasseAmodiataireAccount({
          username: String(username),
          password: String(password),
          name: String(name),
          companyName: companyName || null,
          phone: phone || null,
          email: email || null,
          region: region || null,
          departement: departement || null,
          creatorUserId: user?.id ? Number(user.id) : null,
        });
      } catch (accErr: any) {
        if (String(accErr?.message || '').includes('duplicate key')) {
          throw accErr;
        }
        return res.status(400).json({ message: accErr?.message || 'Données de compte invalides.' });
      }
    }

    const parsedZoneIds = parseJsonArray(zoneIds).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    if (parsedZoneIds.length > 0) {
      const zSql = sql.join(parsedZoneIds.map((id) => sql`${id}`), sql`, `);
      const conflictZones = asRows(
        await db.execute(sql`
          SELECT id, name FROM zones
          WHERE id IN (${zSql})
            AND (amodiataire_id IS NOT NULL OR TRIM(COALESCE(responsible_name, '')) <> '')
        `)
      );
      if (conflictZones.length > 0) {
        return res.status(409).json({
          message: `La zone "${conflictZones[0].name}" est déjà associée à un autre amodiataire.`,
        });
      }
    }

    const photoUrl = req.file ? `/uploads/amodiataires/${req.file.filename}` : null;
    const inserted = asRows(
      await db.execute(sql`
        INSERT INTO amodiataires (
          user_id, name, company_name, phone, email, id_number, photo,
          region, departement, commune, address, notes, is_active, created_by
        ) VALUES (
          ${linkedUserId}, ${String(name).trim()}, ${companyName || null},
          ${phone || null}, ${email || null}, ${idNumber || null}, ${photoUrl},
          ${region || null}, ${departement || null}, ${commune || null},
          ${address || null}, ${notes || null}, TRUE, ${user?.id ? Number(user.id) : null}
        )
        RETURNING *
      `)
    );
    const created = inserted[0];

    if (parsedZoneIds.length > 0) {
      const zSql = sql.join(parsedZoneIds.map((id) => sql`${id}`), sql`, `);
      await db.execute(sql`
        UPDATE zones
        SET amodiataire_id = ${created.id},
            responsible_name = ${String(name).trim()},
            responsible_phone = COALESCE(${phone || null}, responsible_phone),
            responsible_email = COALESCE(${email || null}, responsible_email),
            responsible_photo = COALESCE(${photoUrl}, responsible_photo),
            updated_at = NOW()
        WHERE id IN (${zSql})
      `);
    }

    res.status(201).json(created);
  } catch (err: any) {
    console.error('[POST /amodiataires]', err);
    if (String(err?.message || '').includes('duplicate key')) {
      return res.status(409).json({ message: 'Nom d’utilisateur ou email déjà utilisé.' });
    }
    res.status(500).json({ message: 'Erreur lors de la création de l’amodiataire.' });
  }
});

// PUT /api/amodiataires/:id - mise à jour profil, zones et compte associé
router.put('/:id', upload.single('photo'), async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!isAgentOrAdmin(user)) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }
    const amoId = Number(req.params.id);
    const existingRows = asRows(await db.execute(sql`SELECT * FROM amodiataires WHERE id = ${amoId} LIMIT 1`));
    if (!existingRows[0]) {
      return res.status(404).json({ message: 'Amodiataire introuvable.' });
    }
    const existing = existingRows[0];

    const {
      name,
      companyName,
      phone,
      email,
      idNumber,
      region,
      departement,
      commune,
      address,
      notes,
      zoneIds,
      createAccount,
      username,
      password,
    } = req.body;

    const hasCredentials = Boolean(String(username || '').trim() || String(password || '').trim());
    let linkedUserId: number | null = existing.user_id ? Number(existing.user_id) : null;
    if (!linkedUserId && (String(createAccount) === 'true' || hasCredentials)) {
      if (!String(username || '').trim() || !String(password || '')) {
        return res.status(400).json({
          message: "Veuillez renseigner à la fois le nom d'utilisateur et le mot de passe pour activer le compte.",
        });
      }
      try {
        linkedUserId = await createAndActivateChasseAmodiataireAccount({
          username: String(username),
          password: String(password),
          name: String(name || existing.name),
          companyName: companyName || existing.company_name || null,
          phone: phone || existing.phone || null,
          email: email || existing.email || null,
          region: region || existing.region || null,
          departement: departement || existing.departement || null,
          creatorUserId: user?.id ? Number(user.id) : null,
        });
      } catch (accErr: any) {
        if (String(accErr?.message || '').includes('duplicate key')) {
          throw accErr;
        }
        return res.status(400).json({ message: accErr?.message || 'Données de compte invalides.' });
      }
    }

    const photoUrl = req.file ? `/uploads/amodiataires/${req.file.filename}` : existing.photo;
    const cleanName = name !== undefined ? String(name).trim() : existing.name;

    await db.execute(sql`
      UPDATE amodiataires
      SET
        user_id = ${linkedUserId},
        name = ${cleanName},
        company_name = ${companyName !== undefined ? companyName || null : existing.company_name},
        phone = ${phone !== undefined ? phone || null : existing.phone},
        email = ${email !== undefined ? email || null : existing.email},
        id_number = ${idNumber !== undefined ? idNumber || null : existing.id_number},
        photo = ${photoUrl},
        region = ${region !== undefined ? region || null : existing.region},
        departement = ${departement !== undefined ? departement || null : existing.departement},
        commune = ${commune !== undefined ? commune || null : existing.commune},
        address = ${address !== undefined ? address || null : existing.address},
        notes = ${notes !== undefined ? notes || null : existing.notes},
        updated_at = NOW()
      WHERE id = ${amoId}
    `);

    // Si l'amodiataire avait déjà un compte et qu'une vraie adresse e-mail vient d'être ajoutée/corrigée,
    // synchroniser users.email et déclencher l'envoi différé de l'e-mail de bienvenue si jamais encore envoyé.
    if (existing.user_id && email !== undefined && String(email || '').trim()) {
      const updatedEmail = String(email).trim();
      try {
        await db.execute(sql`
          UPDATE users
          SET email = ${updatedEmail}
          WHERE id = ${Number(existing.user_id)}
        `);
        maybeSendDeferredWelcomeOnEmailFix({
          userId: Number(existing.user_id),
          newEmail: updatedEmail,
          domain: 'CHASSE',
        });
      } catch (emailSyncErr) {
        console.warn('[PUT /amodiataires/:id] Sync email utilisateur ignorée:', emailSyncErr);
      }
    }

    if (zoneIds !== undefined) {
      const parsedZoneIds = parseJsonArray(zoneIds).map(Number).filter((n) => Number.isFinite(n) && n > 0);
      if (parsedZoneIds.length > 0) {
        const zSql = sql.join(parsedZoneIds.map((id) => sql`${id}`), sql`, `);
        const conflictZones = asRows(
          await db.execute(sql`
            SELECT id, name FROM zones
            WHERE id IN (${zSql})
              AND (
                (amodiataire_id IS NOT NULL AND amodiataire_id <> ${amoId})
                OR (amodiataire_id IS NULL AND TRIM(COALESCE(responsible_name, '')) <> '')
              )
          `)
        );
        if (conflictZones.length > 0) {
          return res.status(409).json({
            message: `La zone "${conflictZones[0].name}" est déjà associée à un autre amodiataire.`,
          });
        }
      }
      await db.execute(sql`UPDATE zones SET amodiataire_id = NULL WHERE amodiataire_id = ${amoId}`);
      if (parsedZoneIds.length > 0) {
        const zSql = sql.join(parsedZoneIds.map((id) => sql`${id}`), sql`, `);
        await db.execute(sql`
          UPDATE zones
          SET amodiataire_id = ${amoId},
              responsible_name = ${cleanName},
              responsible_photo = COALESCE(${photoUrl}, responsible_photo),
              updated_at = NOW()
          WHERE id IN (${zSql})
        `);
      }
    }

    res.json({ ok: true, id: amoId });
  } catch (err: any) {
    console.error('[PUT /amodiataires/:id]', err);
    if (String(err?.message || '').includes('duplicate key')) {
      return res.status(409).json({ message: 'Nom d’utilisateur ou email déjà utilisé.' });
    }
    res.status(500).json({ message: 'Erreur mise à jour amodiataire.' });
  }
});

// POST /api/amodiataires/:id/licences - Agent enregistre & confirme la Licence + pièces jointes
router.post('/:id/licences', upload.array('files', 10), async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!isAgentOrAdmin(user)) {
      return res.status(403).json({ message: 'Seuls les agents (national, régional, départemental) peuvent enregistrer une licence.' });
    }
    const amoId = Number(req.params.id);
    const { licenceNumber, licenceDate, receiptNumber, amount, campagneLabel, notes } = req.body;
    if (!licenceNumber || !String(licenceNumber).trim()) {
      return res.status(400).json({ message: 'Le numéro de licence est requis.' });
    }

    const attachments = mapUploadedFiles(req.files as Express.Multer.File[]);
    const confirmerName = `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username || 'Agent';

    const rows = asRows(
      await db.execute(sql`
        INSERT INTO amodiataire_licences (
          amodiataire_id, campagne_label, licence_number, licence_date,
          receipt_number, amount, status, attachments, notes,
          confirmed_by, confirmed_by_name, confirmed_at
        ) VALUES (
          ${amoId}, ${campagneLabel || null}, ${String(licenceNumber).trim()},
          ${licenceDate || null}, ${receiptNumber || null}, ${Number(amount) || 0},
          'confirmed', ${JSON.stringify(attachments)}::jsonb, ${notes || null},
          ${user?.id ? Number(user.id) : null}, ${confirmerName}, NOW()
        )
        RETURNING *
      `)
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error('[POST /amodiataires/:id/licences]', err);
    res.status(500).json({ message: 'Erreur enregistrement de la licence.' });
  }
});

// DELETE /api/amodiataires/:id - Supprimer un amodiataire (admin / agent régional), dissocier ses zones et nettoyer son compte dédié
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!isAgentOrAdmin(user)) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }
    const scope = await resolveAmodiataireGeoScope(user);
    const canDelete = scope.level === 'national' || scope.level === 'region';
    if (!canDelete) {
      return res.status(403).json({
        message: "Seuls un administrateur ou un agent régional sont autorisés à supprimer un amodiataire.",
      });
    }

    const amoId = Number(req.params.id);
    if (!Number.isInteger(amoId) || amoId <= 0) {
      return res.status(400).json({ message: 'Identifiant amodiataire invalide.' });
    }
    if (!(await canAccessAmodiataire(user, amoId))) {
      return res.status(403).json({ message: 'Cet amodiataire est hors de votre circonscription.' });
    }

    const existingRows = asRows(
      await db.execute(sql`SELECT id, name, user_id FROM amodiataires WHERE id = ${amoId} LIMIT 1`)
    );
    const existing = existingRows[0];
    if (!existing) {
      return res.status(404).json({ message: 'Amodiataire introuvable.' });
    }

    // 1. Dissocier proprement toutes les zones liées à cet amodiataire
    await db.execute(sql`
      UPDATE zones
      SET
        amodiataire_id = NULL,
        responsible_name = NULL,
        responsible_phone = NULL,
        responsible_email = NULL,
        responsible_photo = NULL,
        updated_at = NOW()
      WHERE amodiataire_id = ${amoId}
    `);

    // 2. Nettoyer les tables dépendantes de l'amodiataire
    await db.execute(sql`DELETE FROM amodiataire_licences WHERE amodiataire_id = ${amoId}`).catch(() => {});
    await db.execute(sql`DELETE FROM zone_amodiation_payments WHERE amodiataire_id = ${amoId}`).catch(() => {});
    await db.execute(sql`DELETE FROM amodiataire_habitat_activities WHERE amodiataire_id = ${amoId}`).catch(() => {});
    await db.execute(sql`DELETE FROM amodiataire_socio_investments WHERE amodiataire_id = ${amoId}`).catch(() => {});

    // 3. Supprimer la fiche amodiataire
    await db.execute(sql`DELETE FROM amodiataires WHERE id = ${amoId}`);

    // 4. Supprimer le compte utilisateur dédié uniquement s'il s'agit d'un compte de rôle amodiataire
    if (existing.user_id) {
      const linkedUserId = Number(existing.user_id);
      const uRows = asRows(
        await db.execute(sql`SELECT id, LOWER(role::text) AS role FROM users WHERE id = ${linkedUserId} LIMIT 1`)
      );
      if (uRows[0]?.role === 'amodiataire') {
        await db.execute(sql`DELETE FROM user_domains WHERE user_id = ${linkedUserId}`).catch(() => {});
        await db.execute(sql`DELETE FROM users WHERE id = ${linkedUserId} AND LOWER(role::text) = 'amodiataire'`).catch(() => {});
      }
    }

    return res.json({ ok: true, message: `Amodiataire "${existing.name}" supprimé avec succès.` });
  } catch (err) {
    console.error('[DELETE /amodiataires/:id]', err);
    return res.status(500).json({ message: "Erreur lors de la suppression de l'amodiataire." });
  }
});

// DELETE /api/amodiataires/:id/zones/:zoneId - Dissocier une zone amodiée en cas d'erreur (Admin & Agent régional uniquement)
router.delete('/:id/zones/:zoneId', async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!isAgentOrAdmin(user)) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }
    const scope = await resolveAmodiataireGeoScope(user);
    const canDissociate = scope.level === 'national' || scope.level === 'region';
    if (!canDissociate) {
      return res.status(403).json({
        message: "Seuls un administrateur ou un agent régional sont autorisés à dissocier une zone amodiée.",
      });
    }

    const amoId = Number(req.params.id);
    const zoneId = Number(req.params.zoneId);
    if (!Number.isInteger(amoId) || amoId <= 0 || !Number.isInteger(zoneId) || zoneId <= 0) {
      return res.status(400).json({ message: 'Identifiants invalides.' });
    }

    const zoneRows = asRows(
      await db.execute(sql`
        SELECT id, name, region, departement, amodiataire_id AS "amodiataireId"
        FROM zones
        WHERE id = ${zoneId} AND amodiataire_id = ${amoId}
        LIMIT 1
      `)
    );
    const targetZone = zoneRows[0];
    if (!targetZone) {
      return res.status(404).json({ message: 'Zone associée introuvable pour cet amodiataire.' });
    }

    if (scope.level === 'region' && scope.region && targetZone.region) {
      if (normalizeStr(targetZone.region) !== normalizeStr(scope.region)) {
        return res.status(403).json({
          message: `Vous ne pouvez dissocier que des zones situées dans votre région (${scope.region}).`,
        });
      }
    }

    await db.execute(sql`
      UPDATE zones
      SET
        amodiataire_id = NULL,
        responsible_name = NULL,
        responsible_phone = NULL,
        responsible_email = NULL,
        responsible_photo = NULL,
        updated_at = NOW()
      WHERE id = ${zoneId} AND amodiataire_id = ${amoId}
    `);

    return res.json({
      ok: true,
      message: `La zone "${targetZone.name}" a été dissociée avec succès.`,
      zoneId,
      amodiataireId: amoId,
    });
  } catch (err) {
    console.error('[DELETE /amodiataires/:id/zones/:zoneId]', err);
    return res.status(500).json({ message: 'Erreur lors de la dissociation de la zone.' });
  }
});

router.delete('/:id/licences/:licenceId', async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!isAgentOrAdmin(user)) return res.status(403).json({ message: 'Accès refusé.' });
    await db.execute(sql`
      DELETE FROM amodiataire_licences
      WHERE id = ${Number(req.params.licenceId)} AND amodiataire_id = ${Number(req.params.id)}
    `);
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE licence]', err);
    res.status(500).json({ message: 'Erreur suppression licence.' });
  }
});

// POST /api/amodiataires/:id/amodiation-payments - Agent enregistre & confirme la Taxe d'amodiation + pièces jointes
router.post('/:id/amodiation-payments', upload.array('files', 10), async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!isAgentOrAdmin(user)) {
      return res.status(403).json({ message: 'Seuls les agents peuvent enregistrer la taxe d’amodiation.' });
    }
    const amoId = Number(req.params.id);
    const { zoneId, superficieHa, amount, receiptNumber, paidAt, campagneLabel, notes } = req.body;
    if (!zoneId || !receiptNumber) {
      return res.status(400).json({ message: 'La zone et le numéro de quittance sont requis.' });
    }

    const attachments = mapUploadedFiles(req.files as Express.Multer.File[]);
    const confirmerName = `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username || 'Agent';

    const rows = asRows(
      await db.execute(sql`
        INSERT INTO zone_amodiation_payments (
          zone_id, amodiataire_id, campagne_label, superficie_ha,
          amount, receipt_number, paid_at, status, attachments, notes,
          confirmed_by, confirmed_by_name, confirmed_at
        ) VALUES (
          ${Number(zoneId)}, ${amoId}, ${campagneLabel || null},
          ${superficieHa ? Number(superficieHa) : null},
          ${Number(amount) || 0}, ${String(receiptNumber).trim()}, ${paidAt || null},
          'confirmed', ${JSON.stringify(attachments)}::jsonb, ${notes || null},
          ${user?.id ? Number(user.id) : null}, ${confirmerName}, NOW()
        )
        RETURNING *
      `)
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error('[POST /amodiataires/:id/amodiation-payments]', err);
    res.status(500).json({ message: 'Erreur enregistrement taxe d’amodiation.' });
  }
});

router.delete('/:id/amodiation-payments/:paymentId', async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!isAgentOrAdmin(user)) return res.status(403).json({ message: 'Accès refusé.' });
    await db.execute(sql`
      DELETE FROM zone_amodiation_payments
      WHERE id = ${Number(req.params.paymentId)} AND amodiataire_id = ${Number(req.params.id)}
    `);
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE amodiation payment]', err);
    res.status(500).json({ message: 'Erreur suppression paiement.' });
  }
});

// POST /api/amodiataires/:id/pisteurs - ajout pisteur sur une zone
router.post('/:id/pisteurs', async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!isAgentOrAdmin(user)) return res.status(403).json({ message: 'Accès refusé.' });
    const { zoneId, firstName, lastName, phone, attestationNumber, receiptNumber } = req.body;
    if (!zoneId || !firstName || !lastName) {
      return res.status(400).json({ message: 'Zone, prénom et nom du pisteur requis.' });
    }
    const rows = asRows(
      await db.execute(sql`
        INSERT INTO zone_pisteurs (
          zone_id, first_name, last_name, phone, attestation_number, receipt_number, is_active, created_by
        ) VALUES (
          ${Number(zoneId)}, ${String(firstName).trim()}, ${String(lastName).trim()},
          ${phone || null}, ${attestationNumber || null}, ${receiptNumber || null},
          TRUE, ${user?.id ? Number(user.id) : null}
        )
        RETURNING *
      `)
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error('[POST pisteur]', err);
    res.status(500).json({ message: 'Erreur ajout pisteur.' });
  }
});

router.delete('/pisteurs/:pisteurId', async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!isAgentOrAdmin(user)) return res.status(403).json({ message: 'Accès refusé.' });
    await db.execute(sql`DELETE FROM zone_pisteurs WHERE id = ${Number(req.params.pisteurId)}`);
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE pisteur]', err);
    res.status(500).json({ message: 'Erreur suppression pisteur.' });
  }
});

// GET /api/amodiataires/resolve-location - déduire la commune & localité depuis DD ou UTM 28N
router.get('/resolve-location', async (req: Request, res: Response) => {
  try {
    const parsed = parseAmodiataireGeoCoords({
      coordFormat: req.query.format ?? req.query.coordFormat,
      latitude: req.query.lat ?? req.query.latitude,
      longitude: req.query.lon ?? req.query.longitude,
      utmX: req.query.utmX ?? req.query.x,
      utmY: req.query.utmY ?? req.query.y,
    });
    if (!parsed.hasCoords || !parsed.valid || parsed.latitude == null || parsed.longitude == null) {
      return res.status(400).json({
        message: parsed.error || 'Coordonnées invalides.',
      });
    }
    const areas = await resolveAdministrativeAreas(parsed.latitude, parsed.longitude);
    return res.json({
      coordFormat: parsed.coordFormat,
      latitude: parsed.latitude,
      longitude: parsed.longitude,
      utmX: parsed.utmX,
      utmY: parsed.utmY,
      commune: areas.commune || null,
      arrondissement: areas.arrondissement || null,
      departement: areas.departement || null,
      region: areas.region || null,
      localite: areas.localite || null,
    });
  } catch (err) {
    console.error('[GET amodiataires/resolve-location]', err);
    return res.status(500).json({ message: 'Impossible de résoudre la commune depuis ces coordonnées.' });
  }
});

// POST /api/amodiataires/:id/habitat - soumettre activité habitat faune + preuves
router.post('/:id/habitat', upload.array('files', 10), async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    const amoId = Number(req.params.id);
    if (!(await canAccessAmodiataire(user, amoId))) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }
    const {
      zoneId,
      category,
      activityType,
      description,
      amountFcfa,
      activityDate,
      observations,
      coordFormat,
      latitude,
      longitude,
      utmX,
      utmY,
      resourcePersonName,
      resourcePersonPhone,
      resourcePersonRole,
    } = req.body;
    if (!zoneId || !category || !activityType) {
      return res.status(400).json({ message: 'Zone, catégorie et type de réalisation requis.' });
    }

    const parsedCoords = parseAmodiataireGeoCoords({ coordFormat, latitude, longitude, utmX, utmY });
    if (!parsedCoords.valid) {
      return res.status(400).json({ message: parsedCoords.error || 'Coordonnées géographiques invalides.' });
    }

    let resolvedCommune: string | null = null;
    if (parsedCoords.hasCoords && parsedCoords.latitude != null && parsedCoords.longitude != null) {
      try {
        const areas = await resolveAdministrativeAreas(parsedCoords.latitude, parsedCoords.longitude);
        resolvedCommune = areas.commune || null;
      } catch {}
    }

    const cleanResName = String(resourcePersonName || '').trim() || null;
    const cleanResPhone = String(resourcePersonPhone || '').trim() || null;
    const cleanResRole = String(resourcePersonRole || '').trim() || null;

    const attachments = mapUploadedFiles(req.files as Express.Multer.File[]);
    const agentOrAdmin = isAgentOrAdmin(user);
    const status = agentOrAdmin ? 'validated' : 'pending';
    const validatorName = agentOrAdmin
      ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username || 'Agent'
      : null;

    const rows = asRows(
      await db.execute(sql`
        INSERT INTO amodiataire_habitat_activities (
          zone_id, amodiataire_id, category, activity_type, description,
          amount_fcfa, activity_date, observations,
          coord_format, latitude, longitude, utm_x, utm_y, commune,
          resource_person_name, resource_person_phone, resource_person_role,
          attachments, status,
          submitted_by, validated_by, validated_by_name, validated_at
        ) VALUES (
          ${Number(zoneId)}, ${amoId}, ${String(category)}, ${String(activityType)},
          ${description || null}, ${Number(amountFcfa) || 0}, ${activityDate || null},
          ${observations || null},
          ${parsedCoords.coordFormat}, ${parsedCoords.latitude}, ${parsedCoords.longitude},
          ${parsedCoords.utmX}, ${parsedCoords.utmY}, ${resolvedCommune},
          ${cleanResName}, ${cleanResPhone}, ${cleanResRole},
          ${JSON.stringify(attachments)}::jsonb, ${status},
          ${user?.id ? Number(user.id) : null},
          ${agentOrAdmin && user?.id ? Number(user.id) : null},
          ${validatorName},
          ${agentOrAdmin ? sql`NOW()` : null}
        )
        RETURNING *
      `)
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error('[POST habitat]', err);
    res.status(500).json({ message: 'Erreur enregistrement activité habitat.' });
  }
});

// PATCH /api/amodiataires/habitat/:activityId/review - Agent valide ou rejette
router.patch('/habitat/:activityId/review', async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!isAgentOrAdmin(user)) {
      return res.status(403).json({ message: 'Seul un agent responsable de la faune peut valider.' });
    }
    const { status, reviewNotes } = req.body;
    if (!['validated', 'rejected'].includes(status)) {
      return res.status(400).json({ message: 'Statut invalide (validated | rejected).' });
    }
    const validatorName = `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username || 'Agent';
    await db.execute(sql`
      UPDATE amodiataire_habitat_activities
      SET status = ${status},
          review_notes = ${reviewNotes || null},
          validated_by = ${user?.id ? Number(user.id) : null},
          validated_by_name = ${validatorName},
          validated_at = NOW(),
          updated_at = NOW()
      WHERE id = ${Number(req.params.activityId)}
    `);
    res.json({ ok: true });
  } catch (err) {
    console.error('[PATCH habitat review]', err);
    res.status(500).json({ message: 'Erreur validation activité.' });
  }
});

// POST /api/amodiataires/:id/socio - soumettre investissement socio-économique + preuves
router.post('/:id/socio', upload.array('files', 10), async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    const amoId = Number(req.params.id);
    if (!(await canAccessAmodiataire(user, amoId))) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }
    const {
      zoneId,
      commune,
      village,
      domain,
      realisation,
      amountFcfa,
      investmentDate,
      observations,
      coordFormat,
      latitude,
      longitude,
      utmX,
      utmY,
      resourcePersonName,
      resourcePersonPhone,
      resourcePersonRole,
    } = req.body;
    if (!zoneId || !domain || !realisation) {
      return res.status(400).json({ message: 'Zone, domaine et réalisation requis.' });
    }

    const parsedCoords = parseAmodiataireGeoCoords({ coordFormat, latitude, longitude, utmX, utmY });
    if (!parsedCoords.hasCoords || !parsedCoords.valid || parsedCoords.latitude == null || parsedCoords.longitude == null) {
      return res.status(400).json({
        message: parsedCoords.error || 'Les coordonnées géographiques (DD ou UTM) sont obligatoires.',
      });
    }

    // Déduction automatique de la commune depuis la base PostGIS
    let resolvedCommune: string | null = null;
    let resolvedLocalite: string | null = null;
    try {
      const areas = await resolveAdministrativeAreas(parsedCoords.latitude, parsedCoords.longitude);
      resolvedCommune = areas.commune || null;
      resolvedLocalite = areas.localite || null;
    } catch (geoErr) {
      console.warn('[POST socio] resolveAdministrativeAreas failed:', geoErr);
    }

    const finalCommune = resolvedCommune || String(commune || '').trim() || null;
    const finalVillage = String(village || '').trim() || resolvedLocalite || null;
    const cleanResName = String(resourcePersonName || '').trim() || null;
    const cleanResPhone = String(resourcePersonPhone || '').trim() || null;
    const cleanResRole = String(resourcePersonRole || '').trim() || null;

    const attachments = mapUploadedFiles(req.files as Express.Multer.File[]);
    const agentOrAdmin = isAgentOrAdmin(user);
    const status = agentOrAdmin ? 'validated' : 'pending';
    const validatorName = agentOrAdmin
      ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username || 'Agent'
      : null;

    const rows = asRows(
      await db.execute(sql`
        INSERT INTO amodiataire_socio_investments (
          zone_id, amodiataire_id, commune, village, domain, realisation,
          amount_fcfa, investment_date, observations,
          coord_format, latitude, longitude, utm_x, utm_y,
          resource_person_name, resource_person_phone, resource_person_role,
          attachments, status,
          submitted_by, validated_by, validated_by_name, validated_at
        ) VALUES (
          ${Number(zoneId)}, ${amoId}, ${finalCommune}, ${finalVillage},
          ${String(domain)}, ${String(realisation)}, ${Number(amountFcfa) || 0},
          ${investmentDate || null}, ${observations || null},
          ${parsedCoords.coordFormat}, ${parsedCoords.latitude}, ${parsedCoords.longitude},
          ${parsedCoords.utmX}, ${parsedCoords.utmY},
          ${cleanResName}, ${cleanResPhone}, ${cleanResRole},
          ${JSON.stringify(attachments)}::jsonb, ${status},
          ${user?.id ? Number(user.id) : null},
          ${agentOrAdmin && user?.id ? Number(user.id) : null},
          ${validatorName},
          ${agentOrAdmin ? sql`NOW()` : null}
        )
        RETURNING *
      `)
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error('[POST socio]', err);
    res.status(500).json({ message: 'Erreur enregistrement investissement socio-économique.' });
  }
});

// PATCH /api/amodiataires/socio/:investmentId/review - Agent valide ou rejette
router.patch('/socio/:investmentId/review', async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!isAgentOrAdmin(user)) {
      return res.status(403).json({ message: 'Seul un agent responsable de la faune peut valider.' });
    }
    const { status, reviewNotes } = req.body;
    if (!['validated', 'rejected'].includes(status)) {
      return res.status(400).json({ message: 'Statut invalide (validated | rejected).' });
    }
    const validatorName = `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username || 'Agent';
    await db.execute(sql`
      UPDATE amodiataire_socio_investments
      SET status = ${status},
          review_notes = ${reviewNotes || null},
          validated_by = ${user?.id ? Number(user.id) : null},
          validated_by_name = ${validatorName},
          validated_at = NOW(),
          updated_at = NOW()
      WHERE id = ${Number(req.params.investmentId)}
    `);
    res.json({ ok: true });
  } catch (err) {
    console.error('[PATCH socio review]', err);
    res.status(500).json({ message: 'Erreur validation investissement.' });
  }
});

export default router;
