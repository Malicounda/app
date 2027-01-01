import fs from 'node:fs';
import path from 'node:path';
import {
  base32Decode,
  base32Encode,
  buildTotpOtpAuthUri,
  decryptTwoFactorSecret,
  encryptTwoFactorSecret,
  generateBackupCodes,
  generateTotpCode,
  generateTotpQrDataUrl,
  generateTotpSecretBase32,
  normalizeBackupCode,
  verifyTotpCode,
} from '../lib/superAdminTwoFactor.js';
import {
  buildEmailChangeConfirmedMailOptions,
  buildTwoFactorOtpMailOptions,
  buildTwoFactorSecurityAlertMailOptions,
} from '../utils/mailer.js';
import { PROTECTED_CANONICAL_ROUTES } from '../../shared/opaqueRoutes.js';

describe('SuperAdmin 2FA (TOTP RFC 6238, chiffrement AES-256-GCM, codes de secours)', () => {
  test('1. Base32 encode/decode roundtrip exact', () => {
    const raw = Buffer.from('12345678901234567890', 'ascii');
    const encoded = base32Encode(raw);
    expect(encoded).toBe('GEZDGNBV' + 'GY3TQOJQ' + 'GEZDGNBV' + 'GY3TQOJQ');
    expect(base32Decode(encoded).equals(raw)).toBe(true);
  });

  test('2. TOTP RFC 6238 SHA-1 6 chiffres conforme au vecteur officiel (t=59s -> 287082)', () => {
    const rfcVector = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
    // Vecteur officiel RFC 6238 Annexe B (8 digits = 94287082 -> 6 derniers chiffres = 287082)
    expect(generateTotpCode(rfcVector, 59_000)).toBe('287082');
    expect(generateTotpCode(rfcVector, 1_111_111_109_000)).toBe('081804');
  });

  test('3. verifyTotpCode accepte la fenêtre courante et +-1 pas de 30 s, rejette le reste', () => {
    const secret = generateTotpSecretBase32();
    const now = 1_750_000_000_000;
    const codeCurrent = generateTotpCode(secret, now);
    const codePrev = generateTotpCode(secret, now - 30_000);
    const codeNext = generateTotpCode(secret, now + 30_000);
    const codeOld = generateTotpCode(secret, now - 120_000);

    expect(verifyTotpCode(secret, codeCurrent, 1, now)).toBe(true);
    expect(verifyTotpCode(secret, codePrev, 1, now)).toBe(true);
    expect(verifyTotpCode(secret, codeNext, 1, now)).toBe(true);
    expect(verifyTotpCode(secret, '00000', 1, now)).toBe(false);
    expect(verifyTotpCode(secret, 'abcdef', 1, now)).toBe(false);
    if (codeOld !== codeCurrent && codeOld !== codePrev && codeOld !== codeNext) {
      expect(verifyTotpCode(secret, codeOld, 1, now)).toBe(false);
    }
  });

  test('4. Chiffrement AES-256-GCM des secrets TOTP avec IV aléatoire et détection altération', () => {
    const secret = generateTotpSecretBase32();
    const enc1 = encryptTwoFactorSecret(secret);
    const enc2 = encryptTwoFactorSecret(secret);

    expect(enc1).not.toBe(enc2);
    expect(enc1.split(':')).toHaveLength(3);
    expect(decryptTwoFactorSecret(enc1)).toBe(secret);
    expect(decryptTwoFactorSecret(enc2)).toBe(secret);

    const tampered = `${enc1.slice(0, -2)}${enc1.endsWith('00') ? 'ff' : '00'}`;
    expect(() => decryptTwoFactorSecret(tampered)).toThrow();
  });

  test('5. URI otpauth et QR Code PNG générés proprement', async () => {
    const sampleKey = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
    const uri = buildTotpOtpAuthUri('Moshouba', sampleKey);
    expect(uri).toContain('otpauth://totp/');
    expect(uri).toContain(`secret=${sampleKey}`);
    expect(uri).toContain('digits=6');
    expect(uri).toContain('period=30');

    const qr = await generateTotpQrDataUrl(uri);
    expect(qr.startsWith('data:image/png;base64,')).toBe(true);
  });

  test('6. Codes de secours : 8 codes uniques XXXX-XXXX et normalisation', () => {
    const { plainCodes, entries } = generateBackupCodes(1, 8);
    expect(plainCodes).toHaveLength(8);
    expect(entries).toHaveLength(8);
    expect(new Set(plainCodes).size).toBe(8);
    for (let i = 0; i < plainCodes.length; i++) {
      const c = plainCodes[i];
      expect(c).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
      expect(normalizeBackupCode(` ${c.toLowerCase()} `)).toBe(c.replace('-', ''));
      expect(entries[i].usedAt).toBeNull();
      expect(entries[i].hash).toMatch(/^[a-f0-9]{64}$/);
    }
  });
});

describe('Modèles e-mails 2FA et confirmation changement e-mail (Règles #7, #9 et #16)', () => {
  const fromCfg = { fromAddress: 'securite@syscodi.org', fromName: 'Sécurité Compte' };

  test('7. E-mail confirmation nouvelle adresse : aucun lien cliquable, aucun tiret long', () => {
    const mail = buildEmailChangeConfirmedMailOptions(
      {
        toNewEmail: 'nouveau@exemple.sn',
        recipientName: 'Abdoulaye SENE',
        username: 'laye_7',
        changedByAdmin: true,
        changedAt: new Date('2026-12-01T10:00:00.000Z'),
      },
      fromCfg,
    );

    expect(mail.to).toBe('nouveau@exemple.sn');
    expect(mail.text).not.toMatch(/https?:\/\//i);
    expect(mail.html).not.toMatch(/<a\s+href=/i);
    expect(mail.subject).not.toMatch(/[—–]/);
    expect(mail.text).not.toMatch(/[—–]/);
    expect(mail.text).toContain('laye_7');
  });

  test('8. E-mail code OTP 2FA SuperAdmin : 6 chiffres visibles et aucun lien cliquable', () => {
    const mail = buildTwoFactorOtpMailOptions(
      {
        toEmail: 'sa@exemple.sn',
        recipientName: 'Moshouba',
        code: '482913',
        purpose: 'login',
        ttlMinutes: 5,
      },
      fromCfg,
    );

    expect(mail.text).toContain('482913');
    expect(mail.html).toContain('4 8 2 9 1 3');
    expect(mail.text).not.toMatch(/https?:\/\//i);
    expect(mail.html).not.toMatch(/<a\s+href=/i);
    expect(mail.subject).not.toMatch(/[—–]/);
    expect(mail.text).not.toMatch(/[—–]/);
  });

  test('9. E-mail alerte sécurité 2FA : aucun lien cliquable, aucun tiret long', () => {
    const mail = buildTwoFactorSecurityAlertMailOptions(
      {
        toEmail: 'sa@exemple.sn',
        recipientName: 'Moshouba',
        action: 'enabled',
        methodLabel: 'Authenticator TOTP',
        occurredAt: new Date('2026-12-01T10:05:00.000Z'),
      },
      fromCfg,
    );

    expect(mail.text).toContain('double authentification');
    expect(mail.text).toContain('Authenticator TOTP');
    expect(mail.text).not.toMatch(/https?:\/\//i);
    expect(mail.html).not.toMatch(/<a\s+href=/i);
    expect(mail.subject).not.toMatch(/[—–]/);
    expect(mail.text).not.toMatch(/[—–]/);
  });
});

describe('Règle #19 : Enregistrement complet de /superadmin/profil', () => {
  test('10. /superadmin/profil est déclaré dans opaqueRoutes, App, Sidebar et Header', () => {
    expect(PROTECTED_CANONICAL_ROUTES).toContain('/superadmin/profil');

    const rootDir = process.cwd();
    const appSrc = fs.readFileSync(path.join(rootDir, 'client/src/App.tsx'), 'utf8');
    const sidebarSrc = fs.readFileSync(path.join(rootDir, 'client/src/components/layout/Sidebar.tsx'), 'utf8');
    const headerSrc = fs.readFileSync(path.join(rootDir, 'client/src/components/layout/Header.tsx'), 'utf8');

    expect(appSrc).toContain('/superadmin/profil');
    expect(sidebarSrc).toContain('/superadmin/profil');
    expect(headerSrc).toContain('/superadmin/profil');
  });

  test('11. Verrouillage Zero-Trust hors-bande : e-mail, identifiant, mot de passe et statut SuperAdmin bloqués sur le Web', () => {
    const rootDir = process.cwd();
    const authCtrlSrc = fs.readFileSync(path.join(rootDir, 'server/controllers/auth.controller.ts'), 'utf8');
    const usersRouteSrc = fs.readFileSync(path.join(rootDir, 'server/routes/users.routes.ts'), 'utf8');
    const profilePageSrc = fs.readFileSync(
      path.join(rootDir, 'client/src/pages/SuperAdmin/SuperAdminProfilePage.tsx'),
      'utf8',
    );

    expect(authCtrlSrc).toContain('SUPERADMIN_OUT_OF_BAND_ONLY');
    expect(authCtrlSrc).toContain('account.is_super_admin !== true');
    expect(authCtrlSrc).toContain('AND COALESCE(is_super_admin, FALSE) = FALSE');
    expect(usersRouteSrc).toContain('SUPERADMIN_OUT_OF_BAND_ONLY');
    expect(usersRouteSrc).toContain(
      'targetIsSuperAdmin && (isChangingEmail || isChangingUsername || isChangingPassword || isChangingStatus)',
    );
    expect(profilePageSrc).not.toContain('/api/auth/request-email-change');
    expect(profilePageSrc).not.toContain('/api/auth/confirm-email-change');
    expect(profilePageSrc).not.toContain('/api/users/');
    expect(profilePageSrc).toContain('Verrouillage Zero-Trust actif');
  });

  test('12. Routes publiques 2FA /login/verify-2fa et /login/resend-2fa-otp autorisées dans server/index.ts', () => {
    const serverIndexSrc = fs.readFileSync(path.join(process.cwd(), 'server/index.ts'), 'utf8');
    expect(serverIndexSrc).toContain("p === '/api/auth/login/verify-2fa'");
    expect(serverIndexSrc).toContain("p === '/api/auth/login/resend-2fa-otp'");
  });
});
