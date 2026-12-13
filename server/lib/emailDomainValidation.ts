import dns from 'node:dns/promises';
import { TtlCache } from './ttlCache.js';

const EMAIL_SYNTAX_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const DNS_TIMEOUT_MS = 2_500;

const KNOWN_MAIL_DOMAINS = [
  'gmail.com',
  'hotmail.com',
  'hotmail.fr',
  'outlook.com',
  'outlook.fr',
  'yahoo.com',
  'yahoo.fr',
  'live.com',
  'live.fr',
  'icloud.com',
  'orange.sn',
  'gouv.sn',
  'syscodi.org',
];

const domainValidityCache = new TtlCache<boolean>(10 * 60 * 1000, 500);

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

/** Propose un domaine connu si la faute de frappe est à distance <= 2 (ex. `hotmail.coom` -> `hotmail.com`). */
export function suggestKnownMailDomain(domain: string): string | null {
  const norm = String(domain || '').trim().toLowerCase();
  if (!norm || KNOWN_MAIL_DOMAINS.includes(norm)) return null;

  let best: { candidate: string; distance: number } | null = null;
  for (const candidate of KNOWN_MAIL_DOMAINS) {
    const dist = levenshtein(norm, candidate);
    if (dist > 0 && dist <= 2 && (!best || dist < best.distance)) {
      best = { candidate, distance: dist };
    }
  }
  return best ? best.candidate : null;
}

export interface EmailDomainValidationResult {
  valid: boolean;
  reason?: 'INVALID_SYNTAX' | 'DOMAIN_NOT_FOUND';
  domain?: string;
  suggestion?: string | null;
  message?: string;
}

export interface DnsResolverLike {
  resolveMx: (domain: string) => Promise<Array<{ exchange: string; priority: number }>>;
  resolve4: (domain: string) => Promise<string[]>;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      const err: any = new Error('DNS_TIMEOUT');
      err.code = 'ETIMEOUT';
      const timer = setTimeout(() => reject(err), ms);
      if (typeof timer.unref === 'function') timer.unref();
    }),
  ]);
}

function isDefinitiveNotFoundError(err: any): boolean {
  const code = String(err?.code || '').toUpperCase();
  return code === 'ENOTFOUND' || code === 'ENODATA' || code === 'NXDOMAIN';
}

/**
 * Valide qu'une adresse e-mail a une syntaxe correcte ET que son domaine possède
 * un enregistrement DNS mail (MX ou fallback A selon RFC 5321).
 * - Fail-open sur erreur réseau/timeout DNS transitoire (ne bloque jamais en cas de micro-coupure).
 * - Rejet strict sur `ENOTFOUND` / `ENODATA` avec suggestion en cas de faute de frappe (ex. `.coom` -> `.com`).
 */
export async function validateEmailDomainDeliverable(
  email: string,
  options?: {
    resolver?: DnsResolverLike;
    skipDnsInTest?: boolean;
    bypassCache?: boolean;
  },
): Promise<EmailDomainValidationResult> {
  const cleaned = String(email || '').trim().toLowerCase();
  if (!cleaned || !EMAIL_SYNTAX_RE.test(cleaned)) {
    return {
      valid: false,
      reason: 'INVALID_SYNTAX',
      message: "L'adresse e-mail saisie n'est pas valide.",
    };
  }

  const atIdx = cleaned.lastIndexOf('@');
  const domain = cleaned.slice(atIdx + 1);
  if (!domain || domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) {
    return {
      valid: false,
      reason: 'INVALID_SYNTAX',
      domain,
      message: "Le domaine de l'adresse e-mail n'est pas valide.",
    };
  }

  const skipDnsInTest = options?.skipDnsInTest ?? (!options?.resolver && process.env.NODE_ENV === 'test');
  if (skipDnsInTest) {
    return { valid: true, domain };
  }

  if (!options?.bypassCache) {
    const cached = domainValidityCache.get(domain);
    if (cached === true) return { valid: true, domain };
    if (cached === false) {
      const suggestion = suggestKnownMailDomain(domain);
      return {
        valid: false,
        reason: 'DOMAIN_NOT_FOUND',
        domain,
        suggestion,
        message: suggestion
          ? `Le domaine e-mail « ${domain} » est introuvable. Vouliez-vous dire « ${suggestion} » ?`
          : `Le domaine e-mail « ${domain} » est introuvable ou ne peut pas recevoir d'e-mails. Vérifiez l'orthographe.`,
      };
    }
  }

  const resolver: DnsResolverLike = options?.resolver ?? {
    resolveMx: (d) => dns.resolveMx(d),
    resolve4: (d) => dns.resolve4(d),
  };

  let mxMissing = false;
  try {
    const mx = await withTimeout(resolver.resolveMx(domain), DNS_TIMEOUT_MS);
    if (Array.isArray(mx) && mx.length > 0 && mx.some((r) => Boolean(r?.exchange && r.exchange.trim() && r.exchange !== '.'))) {
      if (!options?.bypassCache) domainValidityCache.set(domain, true);
      return { valid: true, domain };
    }
    mxMissing = true;
  } catch (err) {
    if (isDefinitiveNotFoundError(err)) {
      mxMissing = true;
    } else {
      // Erreur DNS transitoire (timeout / SERVFAIL) : fail-open pour ne pas bloquer l'exploitation
      return { valid: true, domain };
    }
  }

  if (mxMissing) {
    try {
      const aRecords = await withTimeout(resolver.resolve4(domain), DNS_TIMEOUT_MS);
      if (Array.isArray(aRecords) && aRecords.length > 0) {
        if (!options?.bypassCache) domainValidityCache.set(domain, true);
        return { valid: true, domain };
      }
    } catch (err) {
      if (!isDefinitiveNotFoundError(err)) {
        return { valid: true, domain };
      }
    }
  }

  if (!options?.bypassCache) domainValidityCache.set(domain, false);
  const suggestion = suggestKnownMailDomain(domain);
  return {
    valid: false,
    reason: 'DOMAIN_NOT_FOUND',
    domain,
    suggestion,
    message: suggestion
      ? `Le domaine e-mail « ${domain} » est introuvable. Vouliez-vous dire « ${suggestion} » ?`
      : `Le domaine e-mail « ${domain} » est introuvable ou ne peut pas recevoir d'e-mails. Vérifiez l'orthographe.`,
  };
}
