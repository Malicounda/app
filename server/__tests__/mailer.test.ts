import {
  buildAccountWelcomeActivationMailOptions,
  buildEmailChangedAlertMailOptions,
  buildEmailChangeOtpMailOptions,
  buildPasswordChangedConfirmMailOptions,
  buildPasswordResetOtpMailOptions,
  buildSupportContactMailOptions,
  extractValidReplyTo,
  isPasswordResetSmtpConfigured,
  isSmtpConfigured,
  resolvePasswordResetSmtpConfig,
  resolveSmtpConfig,
} from '../utils/mailer.js';

describe('SMTP OVHcloud Contact Support mailer', () => {
  test('1. Retourne null si SMTP_USER ou SMTP_PASS manquent', () => {
    expect(resolveSmtpConfig({} as NodeJS.ProcessEnv)).toBeNull();
    expect(isSmtpConfigured({ SMTP_USER: 'contact@syscodi.org' } as NodeJS.ProcessEnv)).toBe(false);
    expect(isSmtpConfigured({ SMTP_PASS: 'secret' } as NodeJS.ProcessEnv)).toBe(false);
  });

  test('2. Utilise les valeurs OVHcloud par défaut (ssl0.ovh.net:465 SSL/TLS)', () => {
    const cfg = resolveSmtpConfig({
      SMTP_USER: 'contact@syscodi.org',
      SMTP_PASS: 'secret-pass',
    } as NodeJS.ProcessEnv);

    expect(cfg).toEqual({
      host: 'ssl0.ovh.net',
      port: 465,
      secure: true,
      user: 'contact@syscodi.org',
      pass: 'secret-pass',
      fromAddress: 'contact@syscodi.org',
      fromName: 'SYSCoDi Contact Support',
      supportTo: 'contact@syscodi.org',
    });
  });

  test('3. Nettoie les en-têtes SMTP, échappe le HTML et renseigne replyTo si email valide', () => {
    expect(extractValidReplyTo('visiteur@exemple.sn')).toBe('visiteur@exemple.sn');
    expect(extractValidReplyTo('+221 77 000 00 00')).toBeUndefined();
    expect(extractValidReplyTo('a@b.sn\r\nBcc: evil@attacker.com')).toBeUndefined();

    const mail = buildSupportContactMailOptions(
      {
        senderName: 'Moussa\r\nDiop',
        senderContact: 'moussa@exemple.sn',
        subject: 'Demande\ninfo',
        content: '<script>alert(1)</script> Bonjour',
        submittedAt: new Date('2026-12-01T04:20:00.000Z'),
      },
      {
        fromAddress: 'contact@syscodi.org',
        fromName: 'SYSCoDi Contact Support',
        supportTo: 'contact@syscodi.org',
      },
    );

    expect(mail.to).toBe('contact@syscodi.org');
    expect(mail.from).toEqual({ name: 'SYSCoDi Contact Support', address: 'contact@syscodi.org' });
    expect(mail.replyTo).toEqual({ name: 'Moussa Diop', address: 'moussa@exemple.sn' });
    expect(mail.subject).toBe('[SYSCoDi Support] Demande info - Moussa Diop');
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  test('4. RESET_SMTP_* prioritaire sur SMTP_* (auto-détection Gmail) et fallback sur SMTP_*', () => {
    const gmailCfg = resolvePasswordResetSmtpConfig({
      SMTP_USER: 'contact@syscodi.org',
      SMTP_PASS: 'ovh-pass',
      RESET_SMTP_USER: 'mon.compte@gmail.com',
      RESET_SMTP_PASS: 'app-password-16ch',
    } as NodeJS.ProcessEnv);

    expect(gmailCfg).toMatchObject({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      user: 'mon.compte@gmail.com',
      pass: 'app-password-16ch',
      fromAddress: 'mon.compte@gmail.com',
      fromName: 'Sécurité Compte',
    });

    const fallbackCfg = resolvePasswordResetSmtpConfig({
      SMTP_USER: 'contact@syscodi.org',
      SMTP_PASS: 'ovh-pass',
    } as NodeJS.ProcessEnv);

    expect(fallbackCfg).toMatchObject({
      host: 'ssl0.ovh.net',
      user: 'contact@syscodi.org',
      fromName: 'Sécurité Compte',
    });
    expect(isPasswordResetSmtpConfigured({} as NodeJS.ProcessEnv)).toBe(false);
  });

  test('5. E-mail OTP mot de passe oublié : 6 chiffres visibles et aucune URL syscodi.org', () => {
    const mail = buildPasswordResetOtpMailOptions(
      {
        toEmail: 'chasseur@exemple.sn',
        recipientName: 'Ibrahima Fall',
        code: '482915',
        ttlMinutes: 15,
      },
      {
        fromAddress: 'mon.compte@gmail.com',
        fromName: 'Sécurité Compte',
      },
    );

    expect(mail.to).toBe('chasseur@exemple.sn');
    expect(mail.text).toContain('482915');
    expect(mail.html).toContain('4 8 2 9 1 5');
    expect(mail.text.toLowerCase()).not.toContain('syscodi.org');
    expect(mail.html.toLowerCase()).not.toContain('syscodi.org');
    expect(mail.text.toLowerCase()).not.toContain('http://');
    expect(mail.text.toLowerCase()).not.toContain('https://');
    expect(mail.html.toLowerCase()).not.toContain('href=');
  });

  test('6. E-mails Cas 2 (OTP nouvelle adresse, alerte ancienne adresse, confirmation mot de passe sans clair)', () => {
    const cfg = { fromAddress: 'securite@exemple.sn', fromName: 'Sécurité Compte' };

    const otpMail = buildEmailChangeOtpMailOptions(
      { toNewEmail: 'nouveau@exemple.sn', recipientName: 'Sidy Sene', code: '901234', ttlMinutes: 15 },
      cfg,
    );
    expect(otpMail.to).toBe('nouveau@exemple.sn');
    expect(otpMail.text).toContain('901234');
    expect(otpMail.html).toContain('9 0 1 2 3 4');
    expect(otpMail.html.toLowerCase()).not.toContain('syscodi.org');

    const alertMail = buildEmailChangedAlertMailOptions(
      { toOldEmail: 'ancien@exemple.sn', recipientName: 'Sidy Sene', maskedNewEmail: 'no***@exemple.sn' },
      cfg,
    );
    expect(alertMail.to).toBe('ancien@exemple.sn');
    expect(alertMail.text).toContain('no***@exemple.sn');
    expect(alertMail.text).not.toContain('nouveau@exemple.sn');

    const pwdMail = buildPasswordChangedConfirmMailOptions(
      { toEmail: 'sidy@exemple.sn', recipientName: 'Sidy Sene', username: '250250', matricule: '250250' },
      cfg,
    );
    expect(pwdMail.to).toBe('sidy@exemple.sn');
    expect(pwdMail.text).toContain('250250');
    expect(pwdMail.html).toContain('250250');
    expect(pwdMail.text.toLowerCase()).not.toContain('syscodi.org');
  });

  test('7. E-mail de bienvenue création de compte : identifiant + code 6 chiffres 24h, sans mot de passe en clair', () => {
    const mail = buildAccountWelcomeActivationMailOptions(
      {
        toEmail: 'directeur@exemple.sn',
        recipientName: 'Mamadou Ndiaye',
        username: '250250',
        matricule: 'MAT-250250',
        roleLabel: 'Administrateur',
        activationCode: '519823',
        ttlHours: 24,
      },
      { fromAddress: 'securite@exemple.sn', fromName: 'Sécurité Compte' },
    );

    expect(mail.to).toBe('directeur@exemple.sn');
    expect(mail.text).toContain('250250');
    expect(mail.text).toContain('MAT-250250');
    expect(mail.text).toContain('519823');
    expect(mail.text).toContain('24 heures');
    expect(mail.html).toContain('5 1 9 8 2 3');
    expect(mail.text.toLowerCase()).not.toContain('syscodi.org');
    expect(mail.html.toLowerCase()).not.toContain('syscodi.org');
  });
});
