import {
  buildSupportContactMailOptions,
  extractValidReplyTo,
  isSmtpConfigured,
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
});
