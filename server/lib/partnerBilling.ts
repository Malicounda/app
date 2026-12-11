import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { ensurePartnerApiTables, parseJsonValue } from './partnerApiControl.js';

export type PartnerBillingMode = 'exempt' | 'paid';
export type PartnerSubscriptionStatus = 'active' | 'pending_payment' | 'expired' | 'suspended';
export type PaymentProviderCode = 'wave' | 'orange_money' | 'tigo' | 'pispi';
export type PaymentVerificationMode = 'manual_proof' | 'admin_manual' | 'api_webhook';
export type PartnerPaymentStatus = 'pending_review' | 'approved' | 'rejected';

export const VALID_PAYMENT_PROVIDERS: readonly PaymentProviderCode[] = [
  'wave',
  'orange_money',
  'tigo',
  'pispi',
] as const;

export function isValidPaymentProvider(raw: unknown): raw is PaymentProviderCode {
  const s = String(raw || '').trim().toLowerCase();
  return (VALID_PAYMENT_PROVIDERS as readonly string[]).includes(s);
}

export function getPaymentProviderLabel(provider: string): string {
  switch (String(provider || '').trim().toLowerCase()) {
    case 'wave':
      return 'Wave';
    case 'orange_money':
      return 'Orange Money';
    case 'tigo':
      return 'Tigo / Free Money (Yas)';
    case 'pispi':
      return 'PI-SPI';
    default:
      return String(provider || 'Paiement');
  }
}

export interface PartnerPlanRecord {
  id: number;
  code: string;
  name: string;
  description: string;
  durationMonths: number;
  amountXof: number;
  currency: string;
  isActive: boolean;
  sortOrder: number;
  updatedAt: string | null;
}

export interface PaymentMethodRecord {
  id: number;
  provider: PaymentProviderCode;
  displayName: string;
  isEnabled: boolean;
  defaultPaymentUrl: string;
  planPaymentUrls: Record<string, string>;
  paymentAlias: string;
  aliasLabel: string;
  instructions: string;
  hasQrImage: boolean;
  qrImageMime: string | null;
  qrUpdatedAt: string | null;
  apiMode: 'manual' | 'webhook';
  updatedAt: string | null;
}

export interface PartnerCheckoutOption {
  provider: PaymentProviderCode;
  displayName: string;
  apiMode: 'manual' | 'webhook';
  paymentUrl: string | null;
  paymentAlias: string | null;
  aliasLabel: string | null;
  instructions: string;
  hasQrImage: boolean;
  qrImageUrl: string | null;
}

/**
 * Interface d'adaptateur de fournisseur de paiement.
 * Aujourd'hui implémentée par ManualLinkOrAliasProviderAdapter (liens Wave / Alias PI-SPI / QR).
 * Prête pour brancher plus tard un adaptateur Wave Business API, PI-SPI BCEAO ou agrégateur
 * sans modifier la logique de validation/prolongation des clés.
 */
export interface PaymentProviderAdapter {
  readonly provider: PaymentProviderCode;
  buildCheckout(method: PaymentMethodRecord, planCode?: string, planAmountXof?: number): PartnerCheckoutOption;
}

function extractRows(res: unknown): Record<string, any>[] {
  if (Array.isArray(res)) return res as Record<string, any>[];
  if (res && typeof res === 'object' && Array.isArray((res as any).rows)) {
    return (res as any).rows as Record<string, any>[];
  }
  return [];
}

/**
 * Calcule la nouvelle date d'expiration lors de la validation d'un abonnement.
 * - Si la clé est encore active (expires_at > now), on cumule la durée à la suite.
 * - Si la clé est expirée ou sans date, on repart de `now`.
 */
export function computeExtendedExpiry(
  currentExpiresAt: Date | string | null | undefined,
  durationMonths: number,
  now: Date = new Date()
): { from: Date; to: Date } {
  const safeMonths = Math.max(1, Math.min(120, Math.trunc(durationMonths)));
  let base = new Date(now.getTime());
  if (currentExpiresAt) {
    const parsed = currentExpiresAt instanceof Date ? currentExpiresAt : new Date(currentExpiresAt);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > now.getTime()) {
      base = new Date(parsed.getTime());
    }
  }
  const target = new Date(base.getTime());
  target.setUTCMonth(target.getUTCMonth() + safeMonths);
  return { from: base, to: target };
}

/**
 * Évalue si une clé API peut consommer les endpoints de données (/data/*, /catalog).
 * - Clé exemptée ('exempt') : seules la révocation et expires_at comptent.
 * - Clé payante ('paid') : nécessite subscription_status === 'active' ET expires_at > now.
 */
export function evaluateKeyBillingAccess(
  key: {
    status?: string | null;
    billingMode?: string | null;
    subscriptionStatus?: string | null;
    expiresAt?: Date | string | null;
    hasPendingPayment?: boolean;
  },
  now: Date = new Date()
): {
  allowed: boolean;
  httpStatus?: number;
  code?: string;
  message?: string;
} {
  const status = String(key.status || 'active');
  if (status !== 'active') {
    return {
      allowed: false,
      httpStatus: 401,
      code: 'REVOKED_API_KEY',
      message: 'Cette clé API a été révoquée',
    };
  }

  const billingMode: PartnerBillingMode = String(key.billingMode || 'exempt') === 'paid' ? 'paid' : 'exempt';
  const subStatus = String(key.subscriptionStatus || 'active') as PartnerSubscriptionStatus;
  const expiresMs = key.expiresAt ? new Date(key.expiresAt).getTime() : null;
  const isExpired = expiresMs !== null && Number.isFinite(expiresMs) && expiresMs <= now.getTime();

  if (billingMode === 'exempt') {
    if (isExpired) {
      return {
        allowed: false,
        httpStatus: 401,
        code: 'EXPIRED_API_KEY',
        message: 'Cette clé API a expiré',
      };
    }
    return { allowed: true };
  }

  // Mode payant ('paid')
  if (subStatus === 'suspended') {
    return {
      allowed: false,
      httpStatus: 402,
      code: 'SUBSCRIPTION_SUSPENDED',
      message: "L'abonnement lié à cette clé API est suspendu. Veuillez contacter l'administration ou renouveler.",
    };
  }

  const needsRenewal = subStatus === 'pending_payment' || subStatus === 'expired' || expiresMs === null || isExpired;
  if (needsRenewal && key.hasPendingPayment) {
    return {
      allowed: false,
      httpStatus: 402,
      code: 'PAYMENT_PENDING_VALIDATION',
      message: "Votre paiement est déjà enregistré et en attente de validation par l'administration. Merci de ne pas repayer.",
    };
  }

  if (subStatus === 'pending_payment') {
    return {
      allowed: false,
      httpStatus: 402,
      code: 'SUBSCRIPTION_PAYMENT_REQUIRED',
      message: 'Abonnement en attente de règlement ou de validation.',
    };
  }
  if (subStatus === 'expired' || expiresMs === null || isExpired) {
    return {
      allowed: false,
      httpStatus: 402,
      code: 'SUBSCRIPTION_EXPIRED',
      message: 'Votre abonnement API a expiré.',
    };
  }

  return { allowed: true };
}

/**
 * Injecte ou met à jour le paramètre ?amount=<montant> sur un lien marchand Wave
 * (ex: https://pay.wave.com/m/M_sn_xxx/c/sn/ -> https://pay.wave.com/m/M_sn_xxx/c/sn/?amount=25000).
 */
export function applyWaveAmountToUrl(rawUrl: string, amountXof?: number): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || amountXof === undefined || !Number.isFinite(amountXof) || amountXof <= 0) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const isWaveHost = parsed.hostname.toLowerCase() === 'wave.com' || parsed.hostname.toLowerCase().endsWith('.wave.com');
    if (isWaveHost || parsed.searchParams.has('amount')) {
      parsed.searchParams.set('amount', String(Math.round(amountXof)));
      return parsed.toString();
    }
    return trimmed;
  } catch {
    return trimmed;
  }
}

/**
 * Résout le lien de paiement effectif pour une formule donnée :
 * 1) priorité au lien programmé spécifique à la formule s'il est renseigné ;
 * 2) sinon repli sur le lien marchand générique, avec injection automatique
 *    de ?amount=<tarif_formule> pour Wave (pay.wave.com).
 */
export function resolveCheckoutForPlan(
  method: PaymentMethodRecord,
  planCode?: string,
  planAmountXof?: number
): PartnerCheckoutOption {
  const specificUrl =
    planCode && method.planPaymentUrls && typeof method.planPaymentUrls[planCode] === 'string'
      ? method.planPaymentUrls[planCode].trim()
      : '';
  const fallbackUrl = (method.defaultPaymentUrl || '').trim();
  const computedFallback =
    fallbackUrl && method.provider === 'wave' && planAmountXof !== undefined
      ? applyWaveAmountToUrl(fallbackUrl, planAmountXof)
      : fallbackUrl;
  const effectiveUrl = specificUrl || computedFallback || null;
  const alias = (method.paymentAlias || '').trim() || null;
  const versionTag = method.qrUpdatedAt ? `?v=${encodeURIComponent(String(new Date(method.qrUpdatedAt).getTime()))}` : '';

  return {
    provider: method.provider,
    displayName: method.displayName,
    apiMode: method.apiMode,
    paymentUrl: effectiveUrl,
    paymentAlias: alias,
    aliasLabel: alias ? (method.aliasLabel || (method.provider === 'pispi' ? 'Alias PI-SPI' : 'Identifiant')) : null,
    instructions: method.instructions || '',
    hasQrImage: method.hasQrImage,
    qrImageUrl: method.hasQrImage ? `/api/partner/v1/billing/qr/${method.provider}${versionTag}` : null,
  };
}

class ManualLinkOrAliasProviderAdapter implements PaymentProviderAdapter {
  constructor(public readonly provider: PaymentProviderCode) {}
  buildCheckout(method: PaymentMethodRecord, planCode?: string, planAmountXof?: number): PartnerCheckoutOption {
    return resolveCheckoutForPlan(method, planCode, planAmountXof);
  }
}

const providerAdapters: Record<PaymentProviderCode, PaymentProviderAdapter> = {
  wave: new ManualLinkOrAliasProviderAdapter('wave'),
  orange_money: new ManualLinkOrAliasProviderAdapter('orange_money'),
  tigo: new ManualLinkOrAliasProviderAdapter('tigo'),
  pispi: new ManualLinkOrAliasProviderAdapter('pispi'),
};

export function getPaymentProviderAdapter(provider: PaymentProviderCode): PaymentProviderAdapter {
  return providerAdapters[provider];
}

export function normalizePaymentUrl(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) {
    throw new Error("Le lien de paiement doit commencer par https:// ou http://");
  }
  return s;
}

export function validateBase64Image(
  rawData: unknown,
  rawMime: unknown,
  maxBytes = 4 * 1024 * 1024
): { base64: string; mime: string } {
  const raw = String(rawData || '').trim();
  if (!raw) {
    throw new Error('Image vide');
  }
  let mime = String(rawMime || '').trim().toLowerCase();
  let base64 = raw;
  const dataUriMatch = raw.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
  if (dataUriMatch) {
    mime = dataUriMatch[1].toLowerCase();
    base64 = dataUriMatch[2].trim();
  }
  const allowedMimes = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
  if (!allowedMimes.has(mime)) {
    throw new Error('Format image non supporté (PNG, JPEG ou WebP uniquement)');
  }
  const normalizedMime = mime === 'image/jpg' ? 'image/jpeg' : mime;
  const buf = Buffer.from(base64, 'base64');
  if (buf.length === 0) {
    throw new Error('Contenu image base64 invalide');
  }
  if (buf.length > maxBytes) {
    throw new Error(`Image trop volumineuse (maximum ${Math.round(maxBytes / (1024 * 1024))} Mo)`);
  }
  return { base64: buf.toString('base64'), mime: normalizedMime };
}

let billingInitPromise: Promise<void> | null = null;

export async function ensurePartnerBillingTables(): Promise<void> {
  if (!billingInitPromise) {
    billingInitPromise = (async () => {
      // Fast-path : si la migration SQL 0086 a déjà créé les tables et colonnes,
      // on évite tout DDL runtime (ALTER/CREATE INDEX) inutile ou restreint par ownership.
      const probe = extractRows(
        await db.execute(sql`
          SELECT
            to_regclass('public.api_partner_plans') AS plans_tbl,
            to_regclass('public.api_payment_methods') AS methods_tbl,
            to_regclass('public.api_partner_payments') AS payments_tbl,
            EXISTS (
              SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'api_partner_keys' AND column_name = 'billing_mode'
            ) AS has_billing_col
        `)
      )[0];
      const seedExtraProviders = async () => {
        await db.execute(sql`
          INSERT INTO api_payment_methods (
            provider, display_name, is_enabled, default_payment_url, plan_payment_urls,
            payment_alias, alias_label, instructions, api_mode
          )
          VALUES
            (
              'orange_money',
              'Orange Money',
              FALSE,
              NULL,
              '{}'::jsonb,
              NULL,
              'Code / Numéro marchand Orange Money',
              'Effectuez le paiement Orange Money via le lien, le code marchand ou la carte QR, puis indiquez votre numéro et cliquez sur J''ai effectué le paiement.',
              'manual'
            ),
            (
              'tigo',
              'Tigo / Free Money (Yas)',
              FALSE,
              NULL,
              '{}'::jsonb,
              NULL,
              'Numéro / Code marchand Tigo (Yas)',
              'Effectuez le paiement Tigo / Free Money (Yas) via le lien, le code marchand ou la carte QR, puis indiquez votre numéro et cliquez sur J''ai effectué le paiement.',
              'manual'
            )
          ON CONFLICT (provider) DO NOTHING
        `);
      };

      if (probe?.plans_tbl && probe?.methods_tbl && probe?.payments_tbl && probe?.has_billing_col) {
        await seedExtraProviders().catch(() => {});
        return;
      }

      await ensurePartnerApiTables();
      await db.execute(sql`
        ALTER TABLE api_partner_keys
          ADD COLUMN IF NOT EXISTS billing_mode TEXT NOT NULL DEFAULT 'exempt',
          ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'active',
          ADD COLUMN IF NOT EXISTS current_plan_code TEXT,
          ADD COLUMN IF NOT EXISTS last_paid_at TIMESTAMPTZ
      `);

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS api_partner_plans (
          id SERIAL PRIMARY KEY,
          code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          description TEXT,
          duration_months INTEGER NOT NULL CHECK (duration_months > 0 AND duration_months <= 120),
          amount_xof INTEGER NOT NULL CHECK (amount_xof >= 0),
          currency TEXT NOT NULL DEFAULT 'XOF',
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      await db.execute(sql`
        INSERT INTO api_partner_plans (code, name, description, duration_months, amount_xof, currency, is_active, sort_order)
        VALUES
          ('quarterly_3m', 'Trimestriel (3 mois)', 'Accès API partenaire pour une durée de 3 mois', 3, 25000, 'XOF', TRUE, 1),
          ('annual_12m', 'Annuel (12 mois)', 'Accès API partenaire pour une durée de 12 mois', 12, 85000, 'XOF', TRUE, 2)
        ON CONFLICT (code) DO NOTHING
      `);

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS api_payment_methods (
          id SERIAL PRIMARY KEY,
          provider TEXT NOT NULL UNIQUE,
          display_name TEXT NOT NULL,
          is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
          default_payment_url TEXT,
          plan_payment_urls JSONB NOT NULL DEFAULT '{}'::jsonb,
          payment_alias TEXT,
          alias_label TEXT,
          instructions TEXT,
          qr_image_data TEXT,
          qr_image_mime TEXT,
          qr_updated_at TIMESTAMPTZ,
          api_mode TEXT NOT NULL DEFAULT 'manual',
          updated_by INTEGER,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      await db.execute(sql`
        INSERT INTO api_payment_methods (
          provider, display_name, is_enabled, default_payment_url, plan_payment_urls,
          payment_alias, alias_label, instructions, api_mode
        )
        VALUES
          (
            'wave',
            'Wave',
            TRUE,
            NULL,
            '{}'::jsonb,
            NULL,
            NULL,
            'Effectuez le paiement via le lien Wave ou en scannant la carte QR, puis renseignez votre référence de transaction (ID) et/ou une capture.',
            'manual'
          ),
          (
            'pispi',
            'PI-SPI (Paiement Instantané UEMOA)',
            TRUE,
            NULL,
            '{}'::jsonb,
            NULL,
            'Alias PI-SPI',
            'Effectuez le transfert instantané UEMOA vers l''alias PI-SPI ou en scannant le QR code, puis soumettez votre référence de transaction.',
            'manual'
          )
        ON CONFLICT (provider) DO NOTHING
      `);
      await seedExtraProviders();

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS api_partner_payments (
          id SERIAL PRIMARY KEY,
          key_id INTEGER NOT NULL REFERENCES api_partner_keys(id) ON DELETE CASCADE,
          app_id INTEGER NOT NULL REFERENCES api_partner_apps(id) ON DELETE CASCADE,
          plan_code TEXT NOT NULL,
          plan_name TEXT NOT NULL,
          duration_months INTEGER NOT NULL CHECK (duration_months > 0),
          provider TEXT NOT NULL,
          verification_mode TEXT NOT NULL DEFAULT 'manual_proof',
          expected_amount_xof INTEGER NOT NULL CHECK (expected_amount_xof >= 0),
          paid_amount_xof INTEGER,
          currency TEXT NOT NULL DEFAULT 'XOF',
          transaction_ref TEXT,
          sender_account TEXT,
          proof_image_data TEXT,
          proof_image_mime TEXT,
          partner_note TEXT,
          status TEXT NOT NULL DEFAULT 'pending_review',
          raw_provider_payload JSONB,
          reviewed_by INTEGER,
          reviewed_at TIMESTAMPTZ,
          rejection_reason TEXT,
          applied_expires_from TIMESTAMPTZ,
          applied_expires_to TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_api_partner_payments_status ON api_partner_payments(status, created_at DESC)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_api_partner_payments_key_id ON api_partner_payments(key_id, created_at DESC)`);
      await db.execute(sql`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_api_partner_payments_unique_ref
          ON api_partner_payments (provider, LOWER(BTRIM(transaction_ref)))
          WHERE transaction_ref IS NOT NULL AND BTRIM(transaction_ref) <> '' AND status IN ('pending_review', 'approved')
      `);
    })().catch((err) => {
      billingInitPromise = null;
      throw err;
    });
  }
  await billingInitPromise;
}

export function mapPlanRow(r: any): PartnerPlanRecord {
  return {
    id: Number(r.id),
    code: String(r.code),
    name: String(r.name),
    description: r.description ? String(r.description) : '',
    durationMonths: Number(r.duration_months),
    amountXof: Number(r.amount_xof),
    currency: String(r.currency || 'XOF'),
    isActive: Boolean(r.is_active),
    sortOrder: Number(r.sort_order || 0),
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
  };
}

export function mapPaymentMethodRow(r: any): PaymentMethodRecord {
  const rawProv = String(r.provider || 'wave').trim().toLowerCase();
  const provider: PaymentProviderCode = isValidPaymentProvider(rawProv) ? rawProv : 'wave';
  const defaultAliasLabel =
    provider === 'pispi'
      ? 'Alias PI-SPI'
      : provider === 'orange_money'
        ? 'Code / Numéro marchand Orange Money'
        : provider === 'tigo'
          ? 'Numéro / Code marchand Tigo (Yas)'
          : '';
  return {
    id: Number(r.id),
    provider,
    displayName: String(r.display_name || getPaymentProviderLabel(provider)),
    isEnabled: Boolean(r.is_enabled),
    defaultPaymentUrl: r.default_payment_url ? String(r.default_payment_url) : '',
    planPaymentUrls: parseJsonValue<Record<string, string>>(r.plan_payment_urls, {}),
    paymentAlias: r.payment_alias ? String(r.payment_alias) : '',
    aliasLabel: r.alias_label ? String(r.alias_label) : defaultAliasLabel,
    instructions: r.instructions ? String(r.instructions) : '',
    hasQrImage: Boolean(r.qr_image_data && String(r.qr_image_data).length > 0),
    qrImageMime: r.qr_image_mime ? String(r.qr_image_mime) : null,
    qrUpdatedAt: r.qr_updated_at ? new Date(r.qr_updated_at).toISOString() : null,
    apiMode: String(r.api_mode) === 'webhook' ? 'webhook' : 'manual',
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
  };
}

export async function listPartnerPlans(activeOnly = false): Promise<PartnerPlanRecord[]> {
  await ensurePartnerBillingTables();
  const rows = activeOnly
    ? await db.execute(sql`SELECT * FROM api_partner_plans WHERE is_active = TRUE ORDER BY sort_order ASC, id ASC`)
    : await db.execute(sql`SELECT * FROM api_partner_plans ORDER BY sort_order ASC, id ASC`);
  return extractRows(rows).map(mapPlanRow);
}

export async function listPaymentMethods(enabledOnly = false): Promise<PaymentMethodRecord[]> {
  await ensurePartnerBillingTables();
  const rows = enabledOnly
    ? await db.execute(sql`SELECT * FROM api_payment_methods WHERE is_enabled = TRUE ORDER BY id ASC`)
    : await db.execute(sql`SELECT * FROM api_payment_methods ORDER BY id ASC`);
  return extractRows(rows).map(mapPaymentMethodRow);
}

/**
 * Fonction métier UNIQUE et atomique de validation d'un paiement et de prolongation
 * de la MÊME clé API (utilisée aujourd'hui par le SuperAdmin et prête pour les webhooks futurs).
 */
export async function approvePartnerPaymentAndExtendKey(params: {
  paymentId: number;
  reviewerUserId: number | null;
  paidAmountXof?: number | null;
  verificationMode?: PaymentVerificationMode;
  rawProviderPayload?: Record<string, any> | null;
}): Promise<{
  paymentId: number;
  keyId: number;
  appliedExpiresFrom: string;
  appliedExpiresTo: string;
  planCode: string;
}> {
  await ensurePartnerBillingTables();

  return await db.transaction(async (tx) => {
    const paymentRows = extractRows(
      await tx.execute(sql`
        SELECT * FROM api_partner_payments WHERE id = ${params.paymentId} FOR UPDATE
      `)
    );
    if (paymentRows.length === 0) {
      throw new Error('PAYMENT_NOT_FOUND');
    }
    const payment = paymentRows[0];
    if (payment.status === 'approved') {
      throw new Error('PAYMENT_ALREADY_APPROVED');
    }
    if (payment.status === 'rejected') {
      throw new Error('PAYMENT_ALREADY_REJECTED');
    }

    const keyRows = extractRows(
      await tx.execute(sql`
        SELECT id, status, expires_at, billing_mode FROM api_partner_keys WHERE id = ${Number(payment.key_id)} FOR UPDATE
      `)
    );
    if (keyRows.length === 0) {
      throw new Error('KEY_NOT_FOUND');
    }
    const keyRow = keyRows[0];
    if (keyRow.status === 'revoked') {
      throw new Error('KEY_REVOKED');
    }

    const { from, to } = computeExtendedExpiry(keyRow.expires_at, Number(payment.duration_months), new Date());
    const effectivePaidAmount =
      params.paidAmountXof !== undefined && params.paidAmountXof !== null && Number.isFinite(Number(params.paidAmountXof))
        ? Math.max(0, Math.trunc(Number(params.paidAmountXof)))
        : Number(payment.paid_amount_xof ?? payment.expected_amount_xof);

    await tx.execute(sql`
      UPDATE api_partner_keys
      SET
        expires_at = ${to.toISOString()},
        subscription_status = 'active',
        current_plan_code = ${String(payment.plan_code)},
        last_paid_at = NOW()
      WHERE id = ${Number(keyRow.id)}
    `);

    await tx.execute(sql`
      UPDATE api_partner_payments
      SET
        status = 'approved',
        paid_amount_xof = ${effectivePaidAmount},
        verification_mode = ${params.verificationMode || String(payment.verification_mode || 'manual_proof')},
        raw_provider_payload = COALESCE(${params.rawProviderPayload ? JSON.stringify(params.rawProviderPayload) : null}::jsonb, raw_provider_payload),
        reviewed_by = ${params.reviewerUserId},
        reviewed_at = NOW(),
        applied_expires_from = ${from.toISOString()},
        applied_expires_to = ${to.toISOString()},
        updated_at = NOW()
      WHERE id = ${params.paymentId}
    `);

    return {
      paymentId: params.paymentId,
      keyId: Number(keyRow.id),
      appliedExpiresFrom: from.toISOString(),
      appliedExpiresTo: to.toISOString(),
      planCode: String(payment.plan_code),
    };
  });
}
