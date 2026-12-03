import bcrypt from 'bcryptjs';
import { sql } from 'drizzle-orm';
import express, { Request, Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { db } from '../db.js';
import { ensureAmodiatairesSchema } from '../lib/amodiatairesBootstrap.js';
import { getUploadsDir } from '../lib/uploadsPath.js';
import { isAuthenticated } from './middlewares/auth.middleware.js';

const router = express.Router();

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
    const original = file.originalname || 'file';
    const ext = path.extname(original) || '';
    const base = path.basename(original, ext);
    const safeBase = sanitizeFilename(base).slice(0, 80) || 'doc';
    const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    cb(null, `${unique}-${safeBase}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 },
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

  const hashed = await bcrypt.hash(cleanPassword, 10);
  const userEmail = params.email && String(params.email).trim()
    ? String(params.email).trim()
    : `${cleanUsername.toLowerCase()}@amodiataire.scodi.sn`;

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
  }
  return linkedUserId;
}

function mapUploadedFiles(files: Express.Multer.File[] | undefined) {
  return (files || []).map((f) => ({
    name: f.originalname || f.filename,
    filename: f.filename,
    url: `/uploads/amodiataires/${f.filename}`,
    mime: f.mimetype,
    size: f.size,
    uploadedAt: new Date().toISOString(),
  }));
}

function parseJsonArray(val: any): any[] {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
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

// GET /api/amodiataires/locations — régions et départements depuis la base
router.get('/locations', async (_req: Request, res: Response) => {
  try {
    const [regColsRes, depColsRes] = await Promise.all([
      db.execute(sql`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'regions'
      `),
      db.execute(sql`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'departements'
      `),
    ]);
    const regCols = asRows(regColsRes).map((c) => c.column_name);
    const depCols = asRows(depColsRes).map((c) => c.column_name);

    const regIdCol = regCols.includes('id') ? 'id' : null;
    const regNomCol = regCols.includes('nom') ? 'nom' : regCols.includes('name') ? 'name' : null;
    const regCodeCol = regCols.includes('code') ? 'code' : regCols.includes('region_code') ? 'region_code' : null;

    const depIdCol = depCols.includes('id') ? 'id' : null;
    const depNomCol = depCols.includes('nom') ? 'nom' : depCols.includes('nom_dep') ? 'nom_dep' : depCols.includes('name') ? 'name' : null;
    const depCodeCol = depCols.includes('code') ? 'code' : depCols.includes('code_dep') ? 'code_dep' : null;
    const depRegIdCol = depCols.includes('region_id') ? 'region_id' : null;

    const regions = regNomCol
      ? asRows(
          await db.execute(
            sql.raw(
              `SELECT ${regIdCol ? `"${regIdCol}" AS id,` : ''} "${regNomCol}" AS nom${regCodeCol ? `, "${regCodeCol}" AS code` : ''} FROM regions ORDER BY "${regNomCol}" ASC`
            )
          )
        )
      : [];

    const departements = depNomCol
      ? asRows(
          await db.execute(
            sql.raw(
              `SELECT ${depIdCol ? `d."${depIdCol}" AS id,` : ''} d."${depNomCol}" AS nom${depCodeCol ? `, d."${depCodeCol}" AS code` : ''}${depRegIdCol ? `, d."${depRegIdCol}" AS "regionId"` : ''}${depRegIdCol && regNomCol ? `, r."${regNomCol}" AS "regionNom"` : ''} FROM departements d ${depRegIdCol && regIdCol ? `LEFT JOIN regions r ON r."${regIdCol}" = d."${depRegIdCol}"` : ''} ORDER BY d."${depNomCol}" ASC`
            )
          )
        )
      : [];

    res.json({ regions, departements });
  } catch (err) {
    console.error('[GET /amodiataires/locations]', err);
    res.status(500).json({ message: 'Erreur chargement régions/départements' });
  }
});

// GET /api/amodiataires/zones-options — liste dynamique des zones amodiées NON encore attribuées à un responsable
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
            CASE WHEN z.geometry IS NOT NULL THEN ST_Area(Geography(z.geometry)) / 10000.0 ELSE NULL END,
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

// GET /api/amodiataires/me — pour un amodiataire connecté
router.get('/me', async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    if (!user?.id) return res.status(401).json({ message: 'Non authentifié' });

    const rows = asRows(
      await db.execute(sql`
        SELECT
          id, user_id AS "userId", name, company_name AS "companyName",
          phone, email, id_number AS "idNumber", photo,
          region, departement, commune, address, notes,
          is_active AS "isActive", created_at AS "createdAt"
        FROM amodiataires
        WHERE user_id = ${Number(user.id)}
        LIMIT 1
      `)
    );
    if (!rows[0]) {
      return res.status(404).json({ message: 'Aucune fiche amodiataire associée à ce compte.' });
    }
    res.json(rows[0]);
  } catch (err) {
    console.error('[GET /amodiataires/me]', err);
    res.status(500).json({ message: 'Erreur récupération profil amodiataire' });
  }
});

// PUT /api/amodiataires/me/profile — mise à jour sécurisée du profil personnel de l'amodiataire connecté
router.put('/me/profile', upload.single('photo'), async (req: Request, res: Response) => {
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
    const nextAddress = body.address !== undefined ? String(body.address || '').trim() || null : amo.address;
    const nextCommune = body.commune !== undefined ? String(body.commune || '').trim() || null : amo.commune;
    const nextCompanyName = body.companyName !== undefined ? String(body.companyName || '').trim() || null : amo.company_name;
    const nextPhoto = req.file ? `/uploads/amodiataires/${req.file.filename}` : amo.photo;

    await db.execute(sql`
      UPDATE amodiataires
      SET
        phone = ${nextPhone},
        email = ${nextEmail},
        address = ${nextAddress},
        commune = ${nextCommune},
        company_name = ${nextCompanyName},
        photo = ${nextPhoto},
        updated_at = NOW()
      WHERE id = ${Number(amo.id)}
    `);

    const nextPassword = typeof body.password === 'string' && body.password.trim().length > 0 ? body.password.trim() : null;
    if (nextPassword) {
      if (nextPassword.length < 6) {
        return res.status(400).json({ message: 'Le mot de passe doit contenir au moins 6 caractères.' });
      }
      const hashed = await bcrypt.hash(nextPassword, 10);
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

// GET /api/amodiataires — liste avec résumé par amodiataire et filtrage géographique strict (Région -> Département)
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
          a.photo,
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

    const [zonesRes, licencesRes, paymentsRes, guidesRes, pisteursRes, habitatRes, socioRes] = await Promise.all([
      db.execute(sql`
        SELECT
          z.id, z.name, z.region, z.departement, z.commune, z.amodiataire_id AS "amodiataireId",
          z.guides_count AS "guidesCount", z.trackers_count AS "trackersCount",
          COALESCE(
            CASE WHEN z.geometry IS NOT NULL THEN ST_Area(Geography(z.geometry)) / 10000.0 ELSE NULL END,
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

      return {
        ...amo,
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

// GET /api/amodiataires/:id/dashboard — fiche complète (6 onglets)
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

    const myZones = asRows(
      await db.execute(sql`
        SELECT
          z.id, z.name, z.type, z.status, z.region, z.departement, z.commune, z.arrondissement,
          z.guides_count AS "guidesCount", z.trackers_count AS "trackersCount",
          z.responsible_name AS "responsibleName", z.responsible_phone AS "responsiblePhone",
          z.responsible_email AS "responsibleEmail", z.responsible_photo AS "responsiblePhoto",
          z.centroid_lat AS "centroidLat", z.centroid_lon AS "centroidLon",
          COALESCE(
            CASE WHEN z.geometry IS NOT NULL THEN ST_Area(Geography(z.geometry)) / 10000.0 ELSE NULL END,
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
        photo: amo.photo,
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

// POST /api/amodiataires — création (Agent/Admin)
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

// PUT /api/amodiataires/:id — mise à jour profil, zones et compte associé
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

// POST /api/amodiataires/:id/licences — Agent enregistre & confirme la Licence + pièces jointes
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

// POST /api/amodiataires/:id/amodiation-payments — Agent enregistre & confirme la Taxe d'amodiation + pièces jointes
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

// POST /api/amodiataires/:id/pisteurs — ajout pisteur sur une zone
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

// POST /api/amodiataires/:id/habitat — soumettre activité habitat faune + preuves
router.post('/:id/habitat', upload.array('files', 10), async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    const amoId = Number(req.params.id);
    if (!(await canAccessAmodiataire(user, amoId))) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }
    const { zoneId, category, activityType, description, amountFcfa, activityDate, observations } = req.body;
    if (!zoneId || !category || !activityType) {
      return res.status(400).json({ message: 'Zone, catégorie et type de réalisation requis.' });
    }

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
          amount_fcfa, activity_date, observations, attachments, status,
          submitted_by, validated_by, validated_by_name, validated_at
        ) VALUES (
          ${Number(zoneId)}, ${amoId}, ${String(category)}, ${String(activityType)},
          ${description || null}, ${Number(amountFcfa) || 0}, ${activityDate || null},
          ${observations || null}, ${JSON.stringify(attachments)}::jsonb, ${status},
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

// PATCH /api/amodiataires/habitat/:activityId/review — Agent valide ou rejette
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

// POST /api/amodiataires/:id/socio — soumettre investissement socio-économique + preuves
router.post('/:id/socio', upload.array('files', 10), async (req: Request, res: Response) => {
  try {
    const user = getRequester(req);
    const amoId = Number(req.params.id);
    if (!(await canAccessAmodiataire(user, amoId))) {
      return res.status(403).json({ message: 'Accès refusé.' });
    }
    const { zoneId, commune, village, domain, realisation, amountFcfa, investmentDate, observations } = req.body;
    if (!zoneId || !domain || !realisation) {
      return res.status(400).json({ message: 'Zone, domaine et réalisation requis.' });
    }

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
          amount_fcfa, investment_date, observations, attachments, status,
          submitted_by, validated_by, validated_by_name, validated_at
        ) VALUES (
          ${Number(zoneId)}, ${amoId}, ${commune || null}, ${village || null},
          ${String(domain)}, ${String(realisation)}, ${Number(amountFcfa) || 0},
          ${investmentDate || null}, ${observations || null},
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

// PATCH /api/amodiataires/socio/:investmentId/review — Agent valide ou rejette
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
