import { jest } from '@jest/globals';

await jest.unstable_mockModule('../db.js', () => ({
  db: {
    execute: jest.fn(async () => []),
    transaction: jest.fn(),
  },
  pg: { query: jest.fn(async () => ({ rows: [] })) },
}));

const {
  applyWaveAmountToUrl,
  computeExtendedExpiry,
  evaluateKeyBillingAccess,
  getPaymentProviderAdapter,
  normalizePaymentUrl,
  resolveCheckoutForPlan,
  validateBase64Image,
} = await import('../lib/partnerBilling.js');

const {
  DATA_CATALOG,
  DEFAULT_SECURITY_POLICY,
  resolveEffectiveFields,
} = await import('../lib/partnerApiControl.js');

const {
  isPartnerEmail,
  isPhoneInAllowedList,
  normalizeAllowedPhonesList,
  normalizePartnerPhone,
} = await import('../lib/partnerAccessControl.js');

const {
  verifyTelegramSecretHeader,
} = await import('../lib/partnerTelegram.js');

describe('Partner API Billing - core logic (Wave & PI-SPI)', () => {
  describe('computeExtendedExpiry', () => {
    it('prolonge depuis NOW lorsque la clé est déjà expirée', () => {
      const now = new Date('2026-06-01T10:00:00.000Z');
      const expiredAt = new Date('2026-04-15T00:00:00.000Z');
      const { from, to } = computeExtendedExpiry(expiredAt, 3, now);
      expect(from.toISOString()).toBe('2026-06-01T10:00:00.000Z');
      expect(to.toISOString()).toBe('2026-09-01T10:00:00.000Z');
    });

    it('cumule la durée à la suite lorsque la clé est encore valide', () => {
      const now = new Date('2026-06-01T10:00:00.000Z');
      const futureAt = new Date('2026-07-15T10:00:00.000Z');
      const { from, to } = computeExtendedExpiry(futureAt, 12, now);
      expect(from.toISOString()).toBe('2026-07-15T10:00:00.000Z');
      expect(to.toISOString()).toBe('2027-07-15T10:00:00.000Z');
    });

    it('démarre depuis NOW lorsque expiresAt est null', () => {
      const now = new Date('2026-01-10T08:30:00.000Z');
      const { from, to } = computeExtendedExpiry(null, 3, now);
      expect(from.toISOString()).toBe('2026-01-10T08:30:00.000Z');
      expect(to.toISOString()).toBe('2026-04-10T08:30:00.000Z');
    });
  });

  describe('evaluateKeyBillingAccess', () => {
    const now = new Date('2026-06-01T12:00:00.000Z');

    it('autorise une clé gratuite (exempt) active sans expiration ou non expirée', () => {
      expect(
        evaluateKeyBillingAccess({ status: 'active', billingMode: 'exempt', expiresAt: null }, now)
      ).toEqual({ allowed: true });

      expect(
        evaluateKeyBillingAccess(
          { status: 'active', billingMode: 'exempt', expiresAt: '2026-07-01T00:00:00.000Z' },
          now
        )
      ).toEqual({ allowed: true });
    });

    it('refuse en 401 une clé gratuite expirée ou révoquée', () => {
      const expired = evaluateKeyBillingAccess(
        { status: 'active', billingMode: 'exempt', expiresAt: '2026-05-01T00:00:00.000Z' },
        now
      );
      expect(expired.allowed).toBe(false);
      expect(expired.httpStatus).toBe(401);
      expect(expired.code).toBe('EXPIRED_API_KEY');

      const revoked = evaluateKeyBillingAccess(
        { status: 'revoked', billingMode: 'paid', subscriptionStatus: 'active', expiresAt: '2027-01-01T00:00:00.000Z' },
        now
      );
      expect(revoked.allowed).toBe(false);
      expect(revoked.httpStatus).toBe(401);
      expect(revoked.code).toBe('REVOKED_API_KEY');
    });

    it('autorise une clé payante uniquement si abonnement actif ET date non expirée', () => {
      expect(
        evaluateKeyBillingAccess(
          { status: 'active', billingMode: 'paid', subscriptionStatus: 'active', expiresAt: '2026-09-01T00:00:00.000Z' },
          now
        )
      ).toEqual({ allowed: true });
    });

    it('refuse en 402 une clé payante en attente, expirée, sans date ou suspendue', () => {
      const pending = evaluateKeyBillingAccess(
        { status: 'active', billingMode: 'paid', subscriptionStatus: 'pending_payment', expiresAt: '2026-09-01T00:00:00.000Z' },
        now
      );
      expect(pending.allowed).toBe(false);
      expect(pending.httpStatus).toBe(402);
      expect(pending.code).toBe('SUBSCRIPTION_PAYMENT_REQUIRED');

      const expired = evaluateKeyBillingAccess(
        { status: 'active', billingMode: 'paid', subscriptionStatus: 'active', expiresAt: '2026-05-20T00:00:00.000Z' },
        now
      );
      expect(expired.allowed).toBe(false);
      expect(expired.httpStatus).toBe(402);
      expect(expired.code).toBe('SUBSCRIPTION_EXPIRED');

      const noExpiry = evaluateKeyBillingAccess(
        { status: 'active', billingMode: 'paid', subscriptionStatus: 'active', expiresAt: null },
        now
      );
      expect(noExpiry.allowed).toBe(false);
      expect(noExpiry.httpStatus).toBe(402);
      expect(noExpiry.code).toBe('SUBSCRIPTION_EXPIRED');

      const suspended = evaluateKeyBillingAccess(
        { status: 'active', billingMode: 'paid', subscriptionStatus: 'suspended', expiresAt: '2026-09-01T00:00:00.000Z' },
        now
      );
      expect(suspended.allowed).toBe(false);
      expect(suspended.httpStatus).toBe(402);
      expect(suspended.code).toBe('SUBSCRIPTION_SUSPENDED');
    });

    it('retourne PAYMENT_PENDING_VALIDATION (402) si un paiement est déjà en attente de validation pour éviter tout repaiement', () => {
      const pendingValidation = evaluateKeyBillingAccess(
        {
          status: 'active',
          billingMode: 'paid',
          subscriptionStatus: 'expired',
          expiresAt: '2026-05-20T00:00:00.000Z',
          hasPendingPayment: true,
        },
        now
      );
      expect(pendingValidation.allowed).toBe(false);
      expect(pendingValidation.httpStatus).toBe(402);
      expect(pendingValidation.code).toBe('PAYMENT_PENDING_VALIDATION');
      expect(pendingValidation.message).toContain('ne pas repayer');

      const pendingInitial = evaluateKeyBillingAccess(
        {
          status: 'active',
          billingMode: 'paid',
          subscriptionStatus: 'pending_payment',
          expiresAt: null,
          hasPendingPayment: true,
        },
        now
      );
      expect(pendingInitial.allowed).toBe(false);
      expect(pendingInitial.httpStatus).toBe(402);
      expect(pendingInitial.code).toBe('PAYMENT_PENDING_VALIDATION');
    });
  });

  describe('resolveCheckoutForPlan & PaymentProviderAdapter', () => {
    it('priorise le lien programmé par formule sur le lien marchand générique Wave et retombe sur le générique sinon', () => {
      const waveMethod = {
        id: 1,
        provider: 'wave' as const,
        displayName: 'Wave',
        isEnabled: true,
        defaultPaymentUrl: 'https://pay.wave.com/m/SCODI_GENERIC',
        planPaymentUrls: {
          quarterly_3m: 'https://pay.wave.com/m/SCODI_3M?amount=25000',
        },
        paymentAlias: '',
        aliasLabel: '',
        instructions: 'Payer via Wave',
        hasQrImage: true,
        qrImageMime: 'image/png',
        qrUpdatedAt: '2026-06-01T00:00:00.000Z',
        apiMode: 'manual' as const,
        updatedAt: '2026-06-01T00:00:00.000Z',
      };

      const adapter = getPaymentProviderAdapter('wave');
      const checkout3m = adapter.buildCheckout(waveMethod, 'quarterly_3m');
      expect(checkout3m.paymentUrl).toBe('https://pay.wave.com/m/SCODI_3M?amount=25000');
      expect(checkout3m.hasQrImage).toBe(true);
      expect(checkout3m.qrImageUrl).toContain('/api/partner/v1/billing/qr/wave?v=');

      const checkoutAnnual = adapter.buildCheckout(waveMethod, 'annual_12m', 85000);
      expect(checkoutAnnual.paymentUrl).toBe('https://pay.wave.com/m/SCODI_GENERIC?amount=85000');

      expect(
        applyWaveAmountToUrl('https://pay.wave.com/m/M_sn_cnvACVk69Fme/c/sn/?amount=500', 25000)
      ).toBe('https://pay.wave.com/m/M_sn_cnvACVk69Fme/c/sn/?amount=25000');
      expect(
        applyWaveAmountToUrl('https://pay.wave.com/m/M_sn_cnvACVk69Fme/c/sn/', 85000)
      ).toBe('https://pay.wave.com/m/M_sn_cnvACVk69Fme/c/sn/?amount=85000');
    });

    it('expose correctement l Alias PI-SPI et le QR code même sans lien HTTP', () => {
      const pispiMethod = {
        id: 2,
        provider: 'pispi' as const,
        displayName: 'PI-SPI (Paiement Instantané UEMOA)',
        isEnabled: true,
        defaultPaymentUrl: '',
        planPaymentUrls: {},
        paymentAlias: 'SN-SCODI-API-001',
        aliasLabel: 'Alias PI-SPI Marchand',
        instructions: 'Transférer vers cet alias',
        hasQrImage: false,
        qrImageMime: null,
        qrUpdatedAt: null,
        apiMode: 'manual' as const,
        updatedAt: null,
      };

      const checkout = resolveCheckoutForPlan(pispiMethod, 'annual_12m');
      expect(checkout.paymentUrl).toBeNull();
      expect(checkout.paymentAlias).toBe('SN-SCODI-API-001');
      expect(checkout.aliasLabel).toBe('Alias PI-SPI Marchand');
      expect(checkout.hasQrImage).toBe(false);
      expect(checkout.qrImageUrl).toBeNull();
    });
  });

  describe('normalizePaymentUrl & validateBase64Image', () => {
    it('valide les URLs http/https et rejette les schémas dangereux', () => {
      expect(normalizePaymentUrl('  https://pay.wave.com/m/abc  ')).toBe('https://pay.wave.com/m/abc');
      expect(normalizePaymentUrl('')).toBe('');
      expect(() => normalizePaymentUrl('javascript:alert(1)')).toThrow();
    });

    it('valide les images base64 PNG/JPEG/WebP et rejette les formats ou tailles non conformes', () => {
      const tinyPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
      const res = validateBase64Image(`data:image/png;base64,${tinyPng}`, undefined);
      expect(res.mime).toBe('image/png');
      expect(res.base64).toBe(tinyPng);

      expect(() => validateBase64Image('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', undefined)).toThrow();
      expect(() => validateBase64Image(tinyPng, 'image/png', 4)).toThrow();
    });
  });

  describe('Autorisation des pièces jointes / photos dans le catalogue API Partenaire', () => {
    it('propose le champ photo (type attachment, opt-in) sur les tables concernées et ne l expose que si autorisé', () => {
      for (const modKey of ['declarations', 'hunters', 'species', 'alerts', 'infractions']) {
        const mod = DATA_CATALOG.find((m) => m.key === modKey);
        expect(mod).toBeDefined();
        const photoField = mod!.fields.find((f) => f.key === 'photo');
        expect(photoField).toBeDefined();
        expect(photoField!.type).toBe('attachment');
        expect(photoField!.defaultAllowed).toBe(false);
      }

      const declMod = DATA_CATALOG.find((m) => m.key === 'declarations')!;
      const withoutPhoto = resolveEffectiveFields({
        moduleDef: declMod,
        appModulePerm: { read: true, fields: ['id', 'speciesName', 'quantity'] },
        appRestrictions: { blockedFields: [], readOnly: true },
        globalPolicy: DEFAULT_SECURITY_POLICY,
      });
      expect(withoutPhoto.allowedFields).not.toContain('photo');

      const withPhoto = resolveEffectiveFields({
        moduleDef: declMod,
        appModulePerm: { read: true, fields: ['id', 'speciesName', 'quantity', 'photo'] },
        appRestrictions: { blockedFields: [], readOnly: true },
        globalPolicy: DEFAULT_SECURITY_POLICY,
      });
      expect(withPhoto.allowedFields).toContain('photo');

      const blockedPhoto = resolveEffectiveFields({
        moduleDef: declMod,
        appModulePerm: { read: true, fields: ['id', 'photo'] },
        appRestrictions: { blockedFields: ['photo'], readOnly: true },
        globalPolicy: DEFAULT_SECURITY_POLICY,
      });
      expect(blockedPhoto.allowedFields).not.toContain('photo');
      expect(blockedPhoto.blockedFields).toContain('photo');
    });
  });

  describe('Contrôle d accès identifiant (téléphone / e-mail) & sécurité webhook Telegram', () => {
    it('normalise les numéros sénégalais, internationaux et e-mails et filtre la liste blanche', () => {
      expect(normalizePartnerPhone('77 164 48 90')).toBe('+221771644890');
      expect(normalizePartnerPhone('00221 77-164-48-90')).toBe('+221771644890');
      expect(normalizePartnerPhone('+221771644890')).toBe('+221771644890');
      expect(normalizePartnerPhone('+33 6 12 34 56 78')).toBe('+33612345678');
      expect(normalizePartnerPhone('Contact@Partenaire.SN')).toBe('contact@partenaire.sn');
      expect(isPartnerEmail('contact@partenaire.sn')).toBe(true);
      expect(isPartnerEmail('+221771644890')).toBe(false);
      expect(normalizePartnerPhone('123')).toBe('');

      const list = normalizeAllowedPhonesList('77 164 48 90, +221771644890\nContact@Partenaire.SN; 78 555 44 33; invalid');
      expect(list).toEqual(['+221771644890', 'contact@partenaire.sn', '+221785554433']);

      expect(isPhoneInAllowedList('771644890', list)).toBe(true);
      expect(isPhoneInAllowedList('CONTACT@partenaire.sn', list)).toBe(true);
      expect(isPhoneInAllowedList('+221 78 555 44 33', list)).toBe(true);
      expect(isPhoneInAllowedList('76 000 00 00', list)).toBe(false);
      expect(isPhoneInAllowedList('autre@domaine.org', list)).toBe(false);
      expect(isPhoneInAllowedList('', [])).toBe(true);
    });

    it('vérifie le secret webhook Telegram en temps constant', () => {
      expect(verifyTelegramSecretHeader('secret_token_123', 'secret_token_123')).toBe(true);
      expect(verifyTelegramSecretHeader('secret_token_123', 'secret_token_124')).toBe(false);
      expect(verifyTelegramSecretHeader('secret_token_123', '')).toBe(false);
      expect(verifyTelegramSecretHeader('', 'secret_token_123')).toBe(false);
    });
  });
});
