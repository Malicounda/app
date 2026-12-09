import type { Request } from 'express';

const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost', '']);

/**
 * Normalise une adresse IP brute (supprime le préfixe IPv6-mapped `::ffff:`, espaces, ports éventuels).
 */
export function normalizeIp(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let val = raw.trim();
  if (!val) return '';
  // Format IPv4 avec port (ex: 196.207.1.2:54321)
  if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(val)) {
    val = val.split(':')[0];
  }
  if (val.startsWith('::ffff:')) {
    val = val.slice(7);
  }
  if (val === '::1') return '127.0.0.1';
  return val.slice(0, 64);
}

export function isLoopbackIp(ip: string): boolean {
  const normalized = normalizeIp(ip);
  return LOOPBACK_IPS.has(normalized) || normalized.startsWith('127.');
}

/**
 * Extrait la véritable adresse IP cliente derrière Cloudflare / Nginx / reverse proxy.
 * Évite le classique `127.0.0.1` lorsque plusieurs en-têtes proxy sont présents.
 */
export function extractClientIp(req: Request): string {
  const headerCandidates: string[] = [];

  const cfIp = req.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string') headerCandidates.push(cfIp);

  const trueClientIp = req.headers['true-client-ip'];
  if (typeof trueClientIp === 'string') headerCandidates.push(trueClientIp);

  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string') headerCandidates.push(realIp);

  const forwarded = req.headers['x-forwarded-for'];
  const forwardedList = Array.isArray(forwarded)
    ? forwarded.join(',')
    : typeof forwarded === 'string'
      ? forwarded
      : '';
  if (forwardedList) {
    for (const part of forwardedList.split(',')) {
      const cleaned = normalizeIp(part);
      if (cleaned) headerCandidates.push(cleaned);
    }
  }

  // 1. Privilégier la première IP publique (non loopback) issue des en-têtes proxy
  for (const candidate of headerCandidates) {
    const normalized = normalizeIp(candidate);
    if (normalized && !isLoopbackIp(normalized)) {
      return normalized;
    }
  }

  // 2. Fallback Express req.ip (trust proxy) puis socket
  const expressIp = normalizeIp(req.ip);
  if (expressIp && !isLoopbackIp(expressIp)) {
    return expressIp;
  }

  const socketIp = normalizeIp(req.socket?.remoteAddress);
  if (socketIp && !isLoopbackIp(socketIp)) {
    return socketIp;
  }

  // 3. En local (dev), retourner la première valeur disponible normalisée
  return expressIp || socketIp || normalizeIp(headerCandidates[0]) || '-';
}
