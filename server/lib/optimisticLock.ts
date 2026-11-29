import { Request, Response } from 'express';

export type ExpectedVersionSource = 'if-match' | 'x-resource-version' | 'body';

export interface ExpectedVersionResult {
  ok: boolean;
  expectedVersion: number | null;
  source: ExpectedVersionSource | null;
  message?: string;
}

function parsePositiveIntVersion(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  let str = String(raw).trim();
  if (!str) return null;
  // Supporter le format ETag HTTP : "3" ou W/"3"
  if (str.startsWith('W/') || str.startsWith('w/')) {
    str = str.slice(2).trim();
  }
  if (str.startsWith('"') && str.endsWith('"') && str.length >= 2) {
    str = str.slice(1, -1).trim();
  }
  if (!/^\d+$/.test(str)) return null;
  const num = Number(str);
  if (!Number.isSafeInteger(num) || num < 1) return null;
  return num;
}

/**
 * Extrait la version attendue pour le verrouillage optimiste.
 * Règle de priorité explicite :
 *   1. En-tête HTTP `If-Match`
 *   2. En-tête HTTP `X-Resource-Version`
 *   3. Corps JSON `req.body.expectedVersion` puis `req.body.version`
 *
 * Retourne `expectedVersion: null` si aucun champ n'est fourni (compatibilité clients legacy).
 */
export function extractExpectedVersion(req: Request): ExpectedVersionResult {
  const rawIfMatch = req.headers?.['if-match'];
  const ifMatchVal = Array.isArray(rawIfMatch) ? rawIfMatch[0] : rawIfMatch;
  if (ifMatchVal !== undefined && String(ifMatchVal).trim() !== '') {
    const parsed = parsePositiveIntVersion(ifMatchVal);
    if (parsed === null) {
      return {
        ok: false,
        expectedVersion: null,
        source: null,
        message: 'En-tête If-Match invalide : une version entière positive est attendue.',
      };
    }
    return { ok: true, expectedVersion: parsed, source: 'if-match' };
  }

  const rawHeaderVersion = req.headers?.['x-resource-version'];
  const headerVersionVal = Array.isArray(rawHeaderVersion) ? rawHeaderVersion[0] : rawHeaderVersion;
  if (headerVersionVal !== undefined && String(headerVersionVal).trim() !== '') {
    const parsed = parsePositiveIntVersion(headerVersionVal);
    if (parsed === null) {
      return {
        ok: false,
        expectedVersion: null,
        source: null,
        message: 'En-tête X-Resource-Version invalide : une version entière positive est attendue.',
      };
    }
    return { ok: true, expectedVersion: parsed, source: 'x-resource-version' };
  }

  const body: any = req.body;
  const rawBodyVersion = body?.expectedVersion !== undefined ? body.expectedVersion : body?.version;
  if (rawBodyVersion !== undefined && rawBodyVersion !== null && String(rawBodyVersion).trim() !== '') {
    const parsed = parsePositiveIntVersion(rawBodyVersion);
    if (parsed === null) {
      return {
        ok: false,
        expectedVersion: null,
        source: null,
        message: 'Paramètre expectedVersion/version invalide : une version entière positive est attendue.',
      };
    }
    return { ok: true, expectedVersion: parsed, source: 'body' };
  }

  return { ok: true, expectedVersion: null, source: null };
}

export function buildVersionConflictPayload(params: {
  entity: string;
  id: number | string;
  expectedVersion: number;
  currentVersion: number;
  serverRecord?: any;
}) {
  return {
    code: 'VERSION_CONFLICT',
    message: 'Conflit de version : la ressource a été modifiée par une autre opération.',
    entity: params.entity,
    id: params.id,
    expectedVersion: params.expectedVersion,
    currentVersion: params.currentVersion,
    serverRecord: params.serverRecord ?? null,
  };
}

export function sendVersionConflict(
  res: Response,
  params: {
    entity: string;
    id: number | string;
    expectedVersion: number;
    currentVersion: number;
    serverRecord?: any;
  }
) {
  res.setHeader('ETag', `"${params.currentVersion}"`);
  return res.status(409).json(buildVersionConflictPayload(params));
}
