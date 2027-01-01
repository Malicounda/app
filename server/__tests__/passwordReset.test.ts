import fs from 'node:fs';
import path from 'node:path';
import {
  suggestKnownMailDomain,
  validateEmailDomainDeliverable,
} from '../lib/emailDomainValidation.js';
import {
  hashEmailChangeOtp,
  maskEmailForAlert,
  verifyEmailChangeOtpHash,
} from '../lib/emailChange.js';
import {
  generateNumericOtp,
  hashPasswordResetOtp,
  isDeliverableRealEmail,
  isValidResetOtpFormat,
  normalizeResetEmail,
  verifyPasswordResetOtpHash,
} from '../lib/passwordReset.js';

describe('Password reset OTP cryptography & validation', () => {
  const secret = 'test-secret-key-for-otp-hmac';

  test('1. Génère uniquement des codes numériques à 6 chiffres', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateNumericOtp();
      expect(code).toMatch(/^\d{6}$/);
      expect(isValidResetOtpFormat(code)).toBe(true);
    }
    expect(isValidResetOtpFormat('12345')).toBe(false);
    expect(isValidResetOtpFormat('1234567')).toBe(false);
    expect(isValidResetOtpFormat('12ab56')).toBe(false);
  });

  test('2. Normalise proprement les adresses e-mail', () => {
    expect(normalizeResetEmail('  User.Name@Example.COM  ')).toBe('user.name@example.com');
  });

  test('3. Lie le hash HMAC au userId et valide en temps constant', () => {
    const hash = hashPasswordResetOtp(42, '739104', secret);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(verifyPasswordResetOtpHash(42, '739104', hash, secret)).toBe(true);
    // Mauvais code
    expect(verifyPasswordResetOtpHash(42, '739105', hash, secret)).toBe(false);
    // Mauvais utilisateur (empêche toute réutilisation inter-comptes)
    expect(verifyPasswordResetOtpHash(99, '739104', hash, secret)).toBe(false);
    // Mauvais secret
    expect(verifyPasswordResetOtpHash(42, '739104', hash, 'other-secret')).toBe(false);
    // Format invalide
    expect(verifyPasswordResetOtpHash(42, 'abc', hash, secret)).toBe(false);
  });

  test('4. Routes publiques /api/auth/forgot-password et /api/auth/reset-password autorisées dans server/index.ts', () => {
    const indexSrc = fs.readFileSync(path.resolve(process.cwd(), 'server', 'index.ts'), 'utf8');
    expect(indexSrc).toContain("p === '/api/auth/forgot-password'");
    expect(indexSrc).toContain("p === '/api/auth/reset-password'");
    expect(indexSrc).toContain("'/api/auth/forgot-password', '/api/v1/auth/forgot-password'");
    expect(indexSrc).toContain("'/api/auth/reset-password', '/api/v1/auth/reset-password'");
  });

  test('5. expires_at est sérialisé en ISO string (compatible postgres.js unsafe)', () => {
    const resetSrc = fs.readFileSync(path.resolve(process.cwd(), 'server', 'lib', 'passwordReset.ts'), 'utf8');
    expect(resetSrc).toContain('expiresAt.toISOString()');
  });

  test('6. Durcissement OWASP : ForgotPasswordDialog hors <Form>, stopPropagation, currentPassword requis et 409 neutre', () => {
    const dialogSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'client', 'src', 'components', 'auth', 'ForgotPasswordDialog.tsx'),
      'utf8',
    );
    expect(dialogSrc).toContain('e.stopPropagation()');
    expect(dialogSrc).toContain('silent: true');

    for (const page of ['Login.tsx', 'AlerteLogin.tsx', 'ReboisementLogin.tsx', 'SystemLogin.tsx']) {
      const src = fs.readFileSync(path.resolve(process.cwd(), 'client', 'src', 'pages', page), 'utf8');
      const formCloseIdx = src.lastIndexOf('</Form>');
      const dialogMountIdx = src.lastIndexOf('<ForgotPasswordDialog');
      expect(formCloseIdx).toBeGreaterThan(-1);
      expect(dialogMountIdx).toBeGreaterThan(formCloseIdx);
    }

    const usersRouteSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'server', 'routes', 'users.routes.ts'),
      'utf8',
    );
    expect(usersRouteSrc).toContain('CURRENT_PASSWORD_REQUIRED');
    expect(usersRouteSrc).toContain('EMAIL_CONFIRMATION_REQUIRED');
    expect(usersRouteSrc).toContain("Impossible d'utiliser cette adresse e-mail");
  });

  test('7. OTP changement e-mail (Cas 2) : lié à (userId, newEmail) + masquage alerte', () => {
    const hash = hashEmailChangeOtp(7, 'New.Mail@Example.com', '654321', secret);
    expect(verifyEmailChangeOtpHash(7, 'new.mail@example.com', '654321', hash, secret)).toBe(true);
    expect(verifyEmailChangeOtpHash(7, 'other@example.com', '654321', hash, secret)).toBe(false);
    expect(verifyEmailChangeOtpHash(8, 'new.mail@example.com', '654321', hash, secret)).toBe(false);
    expect(maskEmailForAlert('layesene.98@gmail.com')).toBe('la***@gmail.com');
  });

  test('8. Filtre les adresses synthétiques internes avant envoi e-mail de bienvenue', () => {
    expect(isDeliverableRealEmail('agent.forets@gmail.com')).toBe(true);
    expect(isDeliverableRealEmail('directeur@gouv.sn')).toBe(true);
    expect(isDeliverableRealEmail('hunter123@scodi.sn')).toBe(false);
    expect(isDeliverableRealEmail('amod@amodiataire.scodi.sn')).toBe(false);
    expect(isDeliverableRealEmail('guide1@guide.scodippc.com')).toBe(false);
    expect(isDeliverableRealEmail('test@example.invalid')).toBe(false);
    expect(isDeliverableRealEmail('')).toBe(false);
  });

  test('9. Validation DNS MX e-mail : rejette hotmail.coom avec suggestion hotmail.com, fail-open sur timeout', async () => {
    expect(suggestKnownMailDomain('hotmail.coom')).toBe('hotmail.com');
    expect(suggestKnownMailDomain('gmial.com')).toBe('gmail.com');
    expect(suggestKnownMailDomain('gmail.com')).toBeNull();

    const notFoundErr: any = Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
    const rejected = await validateEmailDomainDeliverable('layesene_98@hotmail.coom', {
      bypassCache: true,
      resolver: {
        resolveMx: async () => { throw notFoundErr; },
        resolve4: async () => { throw notFoundErr; },
      },
    });
    expect(rejected.valid).toBe(false);
    expect(rejected.reason).toBe('DOMAIN_NOT_FOUND');
    expect(rejected.suggestion).toBe('hotmail.com');
    expect(rejected.message).toContain('hotmail.com');

    const accepted = await validateEmailDomainDeliverable('layesene_98@hotmail.com', {
      bypassCache: true,
      resolver: {
        resolveMx: async () => [{ exchange: 'hotmail-com.olc.protection.outlook.com', priority: 5 }],
        resolve4: async () => [],
      },
    });
    expect(accepted.valid).toBe(true);

    const timeoutErr: any = Object.assign(new Error('ETIMEOUT'), { code: 'ETIMEOUT' });
    const failOpen = await validateEmailDomainDeliverable('agent@domaine-lent.sn', {
      bypassCache: true,
      resolver: {
        resolveMx: async () => { throw timeoutErr; },
        resolve4: async () => { throw timeoutErr; },
      },
    });
    expect(failOpen.valid).toBe(true);
  });

  test('10. Contrôle par canal (Web, Desktop, APK) pour auto-inscription et mot de passe oublié', () => {
    const rootDir = process.cwd();
    const schemaSrc = fs.readFileSync(path.join(rootDir, 'shared/schema.ts'), 'utf8');
    const domainesCtrlSrc = fs.readFileSync(path.join(rootDir, 'server/controllers/domaines.controller.ts'), 'utf8');
    const domainesRoutesSrc = fs.readFileSync(path.join(rootDir, 'server/routes/domaines.routes.ts'), 'utf8');
    const authCtrlSrc = fs.readFileSync(path.join(rootDir, 'server/controllers/auth.controller.ts'), 'utf8');
    const citesCtrlSrc = fs.readFileSync(path.join(rootDir, 'server/controllers/cites.controller.ts'), 'utf8');
    const portalHookSrc = fs.readFileSync(path.join(rootDir, 'client/src/hooks/usePortalDomains.ts'), 'utf8');

    expect(schemaSrc).toContain('allow_self_registration_desktop');
    expect(schemaSrc).toContain('allow_self_registration_apk');
    expect(schemaSrc).toContain('allow_password_reset_desktop');
    expect(schemaSrc).toContain('allow_password_reset_apk');

    expect(domainesRoutesSrc).toContain('/:id/registration-channels');
    expect(domainesRoutesSrc).toContain('/:id/password-reset-channels');

    expect(domainesCtrlSrc).toContain('allowSelfRegistrationDesktop');
    expect(domainesCtrlSrc).toContain('allowSelfRegistrationApk');
    expect(domainesCtrlSrc).toContain('allowPasswordResetDesktop');
    expect(domainesCtrlSrc).toContain('allowPasswordResetApk');

    expect(authCtrlSrc).toContain('isDomainPasswordResetAllowed(domain, detectClientChannel(req).channel)');
    expect(authCtrlSrc).toContain('isDomainSelfRegistrationAllowed(targetDomain, regChannel)');
    expect(citesCtrlSrc).toContain("isDomainSelfRegistrationAllowed('CITES', detectClientChannel(req).channel)");
    expect(citesCtrlSrc).toContain("isDomainPasswordResetAllowed('CITES', detectClientChannel(req).channel)");
    expect(portalHookSrc).toContain('getClientChannel()');
  });
});
