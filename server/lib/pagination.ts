import type { Request, Response } from 'express';

export interface ParsedPagination {
  /** Présent uniquement si `limit` (ou `page`) a été demandé, ou si `defaultLimit` est défini. */
  limit: number | null;
  offset: number;
  page: number | null;
  isPaginated: boolean;
}

export interface PaginationOptions {
  /** Limite par défaut si le client ne fournit pas `limit` (null = pas de troncature par défaut pour rétrocompatibilité). */
  defaultLimit?: number | null;
  /** Plafond de sécurité maximal autorisé par requête. */
  maxLimit?: number;
}

/**
 * Parse de façon sécurisée les paramètres de pagination (?limit=&offset= ou ?limit=&page=).
 * Garantit des entiers bornés (jamais NaN, négatifs ou non bornés) tout en préservant
 * la rétrocompatibilité des clients Web et mobiles qui attendent un tableau JSON.
 */
export function parsePaginationParams(
  query: Request['query'] | Record<string, unknown> | undefined,
  opts: PaginationOptions = {}
): ParsedPagination {
  const maxLimit = Math.max(1, Math.min(5000, Math.floor(opts.maxLimit ?? 500)));
  const defaultLimit = opts.defaultLimit ?? null;
  const q = (query || {}) as Record<string, unknown>;

  const rawLimit = Array.isArray(q.limit) ? q.limit[0] : q.limit;
  const rawOffset = Array.isArray(q.offset) ? q.offset[0] : q.offset;
  const rawPage = Array.isArray(q.page) ? q.page[0] : q.page;

  let limit: number | null = defaultLimit;
  let explicit = false;

  if (rawLimit !== undefined && rawLimit !== null && String(rawLimit).trim() !== '') {
    const parsed = Number.parseInt(String(rawLimit), 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      limit = Math.min(parsed, maxLimit);
      explicit = true;
    }
  }

  let offset = 0;
  let page: number | null = null;

  if (rawOffset !== undefined && rawOffset !== null && String(rawOffset).trim() !== '') {
    const parsedOffset = Number.parseInt(String(rawOffset), 10);
    if (Number.isFinite(parsedOffset) && parsedOffset >= 0) {
      offset = parsedOffset;
    }
  } else if (rawPage !== undefined && rawPage !== null && String(rawPage).trim() !== '') {
    const parsedPage = Number.parseInt(String(rawPage), 10);
    if (Number.isFinite(parsedPage) && parsedPage >= 1) {
      page = parsedPage;
      const effectiveLimit = limit ?? Math.min(100, maxLimit);
      limit = effectiveLimit;
      offset = (parsedPage - 1) * effectiveLimit;
      explicit = true;
    }
  }

  return {
    limit,
    offset,
    page,
    isPaginated: explicit || defaultLimit !== null,
  };
}

/**
 * Expose les métadonnées de pagination via en-têtes HTTP sans altérer le contrat JSON (tableau).
 */
export function setPaginationHeaders(
  res: Response,
  pagination: ParsedPagination,
  returnedCount: number,
  hasMore?: boolean
): void {
  if (!pagination.isPaginated || pagination.limit === null) return;
  res.setHeader('X-Pagination-Limit', String(pagination.limit));
  res.setHeader('X-Pagination-Offset', String(pagination.offset));
  res.setHeader('X-Pagination-Count', String(returnedCount));
  if (typeof hasMore === 'boolean') {
    res.setHeader('X-Pagination-Has-More', hasMore ? 'true' : 'false');
  }
}
