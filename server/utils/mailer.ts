import nodemailer from 'nodemailer';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromAddress: string;
  fromName: string;
  supportTo: string;
}

export interface SupportContactEmailInput {
  senderName: string;
  senderContact: string;
  subject?: string;
  content: string;
  clientIp?: string;
  submittedAt?: Date;
}

export interface PasswordResetOtpEmailInput {
  toEmail: string;
  recipientName?: string | null;
  code: string;
  ttlMinutes?: number;
  domainLabel?: string | null;
}

const EMAIL_ADDRESS_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function parseBooleanEnv(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return defaultValue;
  const norm = raw.trim().toLowerCase();
  if (norm === 'true' || norm === '1' || norm === 'yes') return true;
  if (norm === 'false' || norm === '0' || norm === 'no') return false;
  return defaultValue;
}

function stripHeaderBreaks(value: string): string {
  return String(value || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolveSmtpConfig(env: NodeJS.ProcessEnv = process.env): SmtpConfig | null {
  const user = String(env.SMTP_USER || '').trim();
  const pass = String(env.SMTP_PASS || '').trim();
  if (!user || !pass) return null;

  const host = String(env.SMTP_HOST || 'ssl0.ovh.net').trim() || 'ssl0.ovh.net';
  const parsedPort = Number(env.SMTP_PORT || '465');
  const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 465;
  const secure = parseBooleanEnv(env.SMTP_SECURE, port === 465);
  const fromAddress = String(env.SMTP_FROM || user).trim() || user;
  const fromName = String(env.SMTP_FROM_NAME || 'SYSCoDi Contact Support').trim() || 'SYSCoDi Contact Support';
  const supportTo = String(env.SUPPORT_EMAIL_TO || 'contact@syscodi.org').trim() || 'contact@syscodi.org';

  return {
    host,
    port,
    secure,
    user,
    pass,
    fromAddress,
    fromName,
    supportTo,
  };
}

export function isSmtpConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveSmtpConfig(env) !== null;
}

export function extractValidReplyTo(senderContact: string): string | undefined {
  const cleaned = stripHeaderBreaks(senderContact);
  return EMAIL_ADDRESS_RE.test(cleaned) ? cleaned : undefined;
}

export function buildSupportContactMailOptions(
  input: SupportContactEmailInput,
  cfg: Pick<SmtpConfig, 'fromAddress' | 'fromName' | 'supportTo'>,
) {
  const safeName = stripHeaderBreaks(input.senderName);
  const safeContact = stripHeaderBreaks(input.senderContact);
  const safeSubject = stripHeaderBreaks(input.subject || '');
  const mailSubject = safeSubject
    ? `[SYSCoDi Support] ${safeSubject} - ${safeName}`
    : `[SYSCoDi Support] Message de ${safeName}`;

  const submittedAtIso = (input.submittedAt || new Date()).toISOString();
  const ipLine = input.clientIp ? `Adresse IP : ${stripHeaderBreaks(input.clientIp)}\n` : '';
  const replyToEmail = extractValidReplyTo(safeContact);

  const text = [
    'Nouveau message reçu depuis le formulaire Contact Support (syscodi.org)',
    '-----------------------------------------------------------------------',
    `Nom complet : ${safeName}`,
    `Contact     : ${safeContact}`,
    ...(safeSubject ? [`Objet       : ${safeSubject}`] : []),
    `Date (UTC)  : ${submittedAtIso}`,
    ...(ipLine ? [ipLine.trimEnd()] : []),
    '',
    'Message :',
    input.content.trim(),
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="fr">
<body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;">
  <div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:#064e3b;color:#ffffff;padding:18px 22px;">
      <h2 style="margin:0;font-size:18px;">SYSCoDi - Nouveau message Contact Support</h2>
    </div>
    <div style="padding:20px 22px;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 8px;"><strong>Nom complet :</strong> ${escapeHtml(safeName)}</p>
      <p style="margin:0 0 8px;"><strong>Contact :</strong> ${escapeHtml(safeContact)}</p>
      ${safeSubject ? `<p style="margin:0 0 8px;"><strong>Objet :</strong> ${escapeHtml(safeSubject)}</p>` : ''}
      <p style="margin:0 0 16px;color:#64748b;font-size:12px;">Reçu le ${escapeHtml(submittedAtIso)}${input.clientIp ? ` · IP ${escapeHtml(stripHeaderBreaks(input.clientIp))}` : ''}</p>
      <div style="background:#f1f5f9;border-left:4px solid #059669;border-radius:6px;padding:14px 16px;white-space:pre-wrap;">${escapeHtml(input.content.trim())}</div>
    </div>
  </div>
</body>
</html>`;

  return {
    from: { name: cfg.fromName, address: cfg.fromAddress },
    to: cfg.supportTo,
    ...(replyToEmail ? { replyTo: { name: safeName, address: replyToEmail } } : {}),
    subject: mailSubject,
    text,
    html,
  };
}

export async function sendSupportContactEmail(
  input: SupportContactEmailInput,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ messageId?: string; skipped?: boolean }> {
  const cfg = resolveSmtpConfig(env);
  if (!cfg) {
    return { skipped: true };
  }

  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });

  const mailOptions = buildSupportContactMailOptions(input, cfg);
  const info = await transporter.sendMail(mailOptions);
  return { messageId: info?.messageId };
}

/**
 * Résout la configuration SMTP pour les e-mails de réinitialisation de mot de passe :
 * - Priorité aux variables dédiées `RESET_SMTP_*` (ex. Gmail personnel ou boîte neutre dédiée)
 * - Fallback transparent sur la configuration `SMTP_*` existante.
 */
export function resolvePasswordResetSmtpConfig(env: NodeJS.ProcessEnv = process.env): SmtpConfig | null {
  const resetUser = String(env.RESET_SMTP_USER || '').trim();
  const resetPass = String(env.RESET_SMTP_PASS || '').trim();

  if (resetUser && resetPass) {
    const defaultHost = resetUser.toLowerCase().endsWith('@gmail.com') ? 'smtp.gmail.com' : 'ssl0.ovh.net';
    const host = String(env.RESET_SMTP_HOST || defaultHost).trim() || defaultHost;
    const parsedPort = Number(env.RESET_SMTP_PORT || '465');
    const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 465;
    const secure = parseBooleanEnv(env.RESET_SMTP_SECURE, port === 465);
    const fromAddress = String(env.RESET_SMTP_FROM || resetUser).trim() || resetUser;
    const fromName = String(env.RESET_SMTP_FROM_NAME || 'Sécurité Compte').trim() || 'Sécurité Compte';

    return {
      host,
      port,
      secure,
      user: resetUser,
      pass: resetPass,
      fromAddress,
      fromName,
      supportTo: fromAddress,
    };
  }

  const fallback = resolveSmtpConfig(env);
  if (!fallback) return null;

  const customFromName = String(env.RESET_SMTP_FROM_NAME || 'Sécurité Compte').trim() || 'Sécurité Compte';
  const customFromAddress = String(env.RESET_SMTP_FROM || '').trim();

  return {
    ...fallback,
    fromAddress: customFromAddress || fallback.fromAddress,
    fromName: customFromName,
  };
}

export function isPasswordResetSmtpConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolvePasswordResetSmtpConfig(env) !== null;
}

/**
 * Construit un e-mail de réinitialisation par code OTP à 6 chiffres
 * (sans aucun lien ni URL de domaine dans le corps).
 */
export function buildPasswordResetOtpMailOptions(
  input: PasswordResetOtpEmailInput,
  cfg: Pick<SmtpConfig, 'fromAddress' | 'fromName'>,
) {
  const toEmail = stripHeaderBreaks(input.toEmail);
  const recipientName = stripHeaderBreaks(input.recipientName || '');
  const safeCode = stripHeaderBreaks(input.code);
  const ttlMinutes = Math.max(1, Math.round(Number(input.ttlMinutes || 15)));
  const spacedCode = safeCode.split('').join(' ');

  const greeting = recipientName ? `Bonjour ${recipientName},` : 'Bonjour,';
  const subject = 'Code de réinitialisation de votre mot de passe';

  const text = [
    greeting,
    '',
    'Vous avez demandé la réinitialisation de votre mot de passe.',
    `Votre code de vérification à 6 chiffres est : ${safeCode}`,
    '',
    `Ce code est valable pendant ${ttlMinutes} minutes et ne peut être utilisé qu'une seule fois.`,
    "Saisissez ce code directement dans votre application pour définir votre nouveau mot de passe.",
    '',
    "Si vous n'êtes pas à l'origine de cette demande, ignorez simplement cet e-mail : votre mot de passe actuel reste inchangé.",
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="fr">
<body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;margin:0;">
  <div style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:#0f172a;color:#ffffff;padding:18px 24px;">
      <h2 style="margin:0;font-size:18px;font-weight:600;">Réinitialisation du mot de passe</h2>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;">${escapeHtml(greeting)}</p>
      <p style="margin:0 0 18px;">Vous avez demandé la réinitialisation de votre mot de passe. Utilisez le code de vérification ci-dessous dans votre application&nbsp;:</p>
      <div style="text-align:center;margin:20px 0;padding:18px;background:#f1f5f9;border:1px dashed #94a3b8;border-radius:10px;">
        <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:6px;color:#0f172a;">${escapeHtml(spacedCode)}</span>
      </div>
      <p style="margin:0 0 10px;color:#334155;">Ce code est valable pendant <strong>${ttlMinutes} minutes</strong> et à usage unique.</p>
      <p style="margin:16px 0 0;color:#64748b;font-size:12px;">Si vous n'avez pas effectué cette demande, vous pouvez ignorer cet e-mail en toute sécurité.</p>
    </div>
  </div>
</body>
</html>`;

  return {
    from: { name: cfg.fromName, address: cfg.fromAddress },
    to: toEmail,
    subject,
    text,
    html,
  };
}

export async function sendPasswordResetOtpEmail(
  input: PasswordResetOtpEmailInput,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ messageId?: string; skipped?: boolean }> {
  const cfg = resolvePasswordResetSmtpConfig(env);
  if (!cfg) {
    return { skipped: true };
  }

  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });

  const mailOptions = buildPasswordResetOtpMailOptions(input, cfg);
  const info = await transporter.sendMail(mailOptions);
  return { messageId: info?.messageId };
}

export interface EmailChangeOtpEmailInput {
  toNewEmail: string;
  recipientName?: string | null;
  code: string;
  ttlMinutes?: number;
}

export interface EmailChangedAlertEmailInput {
  toOldEmail: string;
  recipientName?: string | null;
  maskedNewEmail: string;
  changedAt?: Date;
}

export interface PasswordChangedConfirmEmailInput {
  toEmail: string;
  recipientName?: string | null;
  username: string;
  matricule?: string | null;
  changedAt?: Date;
}

function createResetTransporter(cfg: SmtpConfig) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
}

/** Code OTP à 6 chiffres envoyé à la NOUVELLE adresse pour confirmer le changement d'e-mail (Cas 2 OWASP). */
export function buildEmailChangeOtpMailOptions(
  input: EmailChangeOtpEmailInput,
  cfg: Pick<SmtpConfig, 'fromAddress' | 'fromName'>,
) {
  const toEmail = stripHeaderBreaks(input.toNewEmail);
  const recipientName = stripHeaderBreaks(input.recipientName || '');
  const safeCode = stripHeaderBreaks(input.code);
  const ttlMinutes = Math.max(1, Math.round(Number(input.ttlMinutes || 15)));
  const spacedCode = safeCode.split('').join(' ');
  const greeting = recipientName ? `Bonjour ${recipientName},` : 'Bonjour,';

  const text = [
    greeting,
    '',
    "Vous avez demandé à associer cette nouvelle adresse e-mail à votre compte.",
    `Votre code de confirmation à 6 chiffres est : ${safeCode}`,
    '',
    `Ce code est valable pendant ${ttlMinutes} minutes et à usage unique.`,
    "Si vous n'êtes pas à l'origine de cette demande, ignorez simplement cet e-mail : aucune modification ne sera appliquée.",
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="fr">
<body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;margin:0;">
  <div style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:#065f46;color:#ffffff;padding:18px 24px;">
      <h2 style="margin:0;font-size:18px;font-weight:600;">Confirmation de votre nouvelle adresse e-mail</h2>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;">${escapeHtml(greeting)}</p>
      <p style="margin:0 0 18px;">Saisissez le code ci-dessous dans votre espace profil pour confirmer votre nouvelle adresse e-mail&nbsp;:</p>
      <div style="text-align:center;margin:20px 0;padding:18px;background:#f1f5f9;border:1px dashed #94a3b8;border-radius:10px;">
        <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:6px;color:#0f172a;">${escapeHtml(spacedCode)}</span>
      </div>
      <p style="margin:0 0 10px;color:#334155;">Ce code est valable pendant <strong>${ttlMinutes} minutes</strong> et à usage unique.</p>
      <p style="margin:16px 0 0;color:#64748b;font-size:12px;">Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail : aucune modification ne sera effectuée.</p>
    </div>
  </div>
</body>
</html>`;

  return {
    from: { name: cfg.fromName, address: cfg.fromAddress },
    to: toEmail,
    subject: 'Code de confirmation de votre nouvelle adresse e-mail',
    text,
    html,
  };
}

export async function sendEmailChangeOtpEmail(
  input: EmailChangeOtpEmailInput,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ messageId?: string; skipped?: boolean }> {
  const cfg = resolvePasswordResetSmtpConfig(env);
  if (!cfg) return { skipped: true };
  const info = await createResetTransporter(cfg).sendMail(buildEmailChangeOtpMailOptions(input, cfg));
  return { messageId: info?.messageId };
}

/** Alerte de sécurité envoyée à l'ANCIENNE adresse après confirmation du changement d'e-mail (Cas 2 OWASP). */
export function buildEmailChangedAlertMailOptions(
  input: EmailChangedAlertEmailInput,
  cfg: Pick<SmtpConfig, 'fromAddress' | 'fromName'>,
) {
  const toEmail = stripHeaderBreaks(input.toOldEmail);
  const recipientName = stripHeaderBreaks(input.recipientName || '');
  const maskedNew = stripHeaderBreaks(input.maskedNewEmail);
  const when = (input.changedAt || new Date()).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const greeting = recipientName ? `Bonjour ${recipientName},` : 'Bonjour,';

  const text = [
    greeting,
    '',
    `L'adresse e-mail associée à votre compte vient d'être modifiée le ${when}.`,
    `Nouvelle adresse enregistrée : ${maskedNew}`,
    '',
    "Si vous êtes à l'origine de cette modification, aucune action n'est requise.",
    "Si vous n'avez pas autorisé ce changement, contactez immédiatement votre administrateur afin de sécuriser votre compte.",
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="fr">
<body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;margin:0;">
  <div style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:#991b1b;color:#ffffff;padding:18px 24px;">
      <h2 style="margin:0;font-size:18px;font-weight:600;">Alerte sécurité : adresse e-mail modifiée</h2>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;">${escapeHtml(greeting)}</p>
      <p style="margin:0 0 12px;">L'adresse e-mail associée à votre compte vient d'être modifiée le <strong>${escapeHtml(when)}</strong>.</p>
      <div style="margin:16px 0;padding:12px 16px;background:#fef2f2;border-left:4px solid #dc2626;border-radius:6px;color:#7f1d1d;">
        Nouvelle adresse : <strong>${escapeHtml(maskedNew)}</strong>
      </div>
      <p style="margin:0 0 8px;color:#334155;">Si vous êtes à l'origine de cette opération, vous pouvez ignorer cet avis.</p>
      <p style="margin:0;color:#991b1b;font-weight:600;">Si vous n'avez pas effectué cette modification, prévenez immédiatement votre administrateur pour bloquer tout accès non autorisé.</p>
    </div>
  </div>
</body>
</html>`;

  return {
    from: { name: cfg.fromName, address: cfg.fromAddress },
    to: toEmail,
    subject: 'Alerte sécurité : votre adresse e-mail a été modifiée',
    text,
    html,
  };
}

export async function sendEmailChangedAlertEmail(
  input: EmailChangedAlertEmailInput,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ messageId?: string; skipped?: boolean }> {
  const cfg = resolvePasswordResetSmtpConfig(env);
  if (!cfg) return { skipped: true };
  const info = await createResetTransporter(cfg).sendMail(buildEmailChangedAlertMailOptions(input, cfg));
  return { messageId: info?.messageId };
}

/**
 * Confirmation envoyée après réinitialisation réussie du mot de passe :
 * rappelle l'identifiant (et matricule éventuel) SANS jamais inclure le mot de passe en clair (standard OWASP/NIST).
 */
export function buildPasswordChangedConfirmMailOptions(
  input: PasswordChangedConfirmEmailInput,
  cfg: Pick<SmtpConfig, 'fromAddress' | 'fromName'>,
) {
  const toEmail = stripHeaderBreaks(input.toEmail);
  const recipientName = stripHeaderBreaks(input.recipientName || '');
  const safeUsername = stripHeaderBreaks(input.username);
  const safeMatricule = stripHeaderBreaks(input.matricule || '');
  const when = (input.changedAt || new Date()).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const greeting = recipientName ? `Bonjour ${recipientName},` : 'Bonjour,';

  const text = [
    greeting,
    '',
    `Votre mot de passe a bien été réinitialisé le ${when}.`,
    `Identifiant de connexion : ${safeUsername}`,
    ...(safeMatricule && safeMatricule !== safeUsername ? [`Matricule : ${safeMatricule}`] : []),
    '',
    'Pour votre sécurité, votre nouveau mot de passe ne figure jamais dans cet e-mail.',
    "Toutes vos sessions précédentes ont été déconnectées. Si vous n'êtes pas à l'origine de cette opération, réinitialisez immédiatement votre mot de passe ou contactez votre administrateur.",
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="fr">
<body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;margin:0;">
  <div style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:#0f172a;color:#ffffff;padding:18px 24px;">
      <h2 style="margin:0;font-size:18px;font-weight:600;">Mot de passe mis à jour avec succès</h2>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;">${escapeHtml(greeting)}</p>
      <p style="margin:0 0 14px;">Votre mot de passe a bien été réinitialisé le <strong>${escapeHtml(when)}</strong>.</p>
      <div style="margin:16px 0;padding:14px 16px;background:#f1f5f9;border-radius:8px;border:1px solid #e2e8f0;">
        <p style="margin:0 0 6px;"><strong>Identifiant de connexion :</strong> <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;">${escapeHtml(safeUsername)}</span></p>
        ${safeMatricule && safeMatricule !== safeUsername ? `<p style="margin:0;"><strong>Matricule :</strong> <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;">${escapeHtml(safeMatricule)}</span></p>` : ''}
      </div>
      <p style="margin:0 0 10px;color:#334155;">Par mesure de sécurité, votre nouveau mot de passe n'est jamais envoyé par e-mail et toutes vos anciennes sessions ont été fermées.</p>
      <p style="margin:0;color:#64748b;font-size:12px;">Si vous n'êtes pas à l'origine de cette modification, changez immédiatement votre mot de passe ou prévenez votre administrateur.</p>
    </div>
  </div>
</body>
</html>`;

  return {
    from: { name: cfg.fromName, address: cfg.fromAddress },
    to: toEmail,
    subject: 'Confirmation : votre mot de passe a été modifié',
    text,
    html,
  };
}

export async function sendPasswordChangedConfirmEmail(
  input: PasswordChangedConfirmEmailInput,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ messageId?: string; skipped?: boolean }> {
  const cfg = resolvePasswordResetSmtpConfig(env);
  if (!cfg) return { skipped: true };
  const info = await createResetTransporter(cfg).sendMail(buildPasswordChangedConfirmMailOptions(input, cfg));
  return { messageId: info?.messageId };
}

export interface AccountWelcomeActivationEmailInput {
  toEmail: string;
  recipientName?: string | null;
  username: string;
  matricule?: string | null;
  roleLabel?: string | null;
  activationCode: string;
  ttlHours?: number;
}

/**
 * E-mail de bienvenue sécurisé lors de la création d'un compte :
 * transmet l'identifiant (et matricule) + un code d'activation à 6 chiffres (24 h)
 * pour définir soi-même son mot de passe, SANS jamais envoyer de mot de passe en clair.
 */
export function buildAccountWelcomeActivationMailOptions(
  input: AccountWelcomeActivationEmailInput,
  cfg: Pick<SmtpConfig, 'fromAddress' | 'fromName'>,
) {
  const toEmail = stripHeaderBreaks(input.toEmail);
  const recipientName = stripHeaderBreaks(input.recipientName || '');
  const safeUsername = stripHeaderBreaks(input.username);
  const safeMatricule = stripHeaderBreaks(input.matricule || '');
  const safeRole = stripHeaderBreaks(input.roleLabel || '');
  const safeCode = stripHeaderBreaks(input.activationCode);
  const spacedCode = safeCode.split('').join(' ');
  const ttlHours = Math.max(1, Math.round(Number(input.ttlHours || 24)));
  const greeting = recipientName ? `Bonjour ${recipientName},` : 'Bonjour,';

  const text = [
    greeting,
    '',
    'Votre compte vient d\'être créé avec succès.',
    `Identifiant de connexion : ${safeUsername}`,
    ...(safeMatricule && safeMatricule !== safeUsername ? [`Matricule : ${safeMatricule}`] : []),
    ...(safeRole ? [`Profil : ${safeRole}`] : []),
    '',
    `Pour sécuriser votre accès, définissez votre mot de passe personnel avec le code d'activation à 6 chiffres ci-dessous (valable ${ttlHours} heures, usage unique) :`,
    `Code d'activation : ${safeCode}`,
    '',
    'Procédure :',
    '1. Ouvrez votre application sur la page de connexion.',
    '2. Cliquez sur « Mot de passe oublié ? » puis sur « J\'ai déjà un code à 6 chiffres ».',
    '3. Saisissez votre adresse e-mail, ce code à 6 chiffres et choisissez votre nouveau mot de passe personnel.',
    '',
    "Par mesure de sécurité, aucun mot de passe en clair n'est envoyé par e-mail.",
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="fr">
<body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;margin:0;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:#065f46;color:#ffffff;padding:18px 24px;">
      <h2 style="margin:0;font-size:18px;font-weight:600;">Bienvenue — Activation de votre compte</h2>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;">${escapeHtml(greeting)}</p>
      <p style="margin:0 0 16px;">Votre compte vient d'être créé. Voici vos informations de connexion&nbsp;:</p>
      <div style="margin:14px 0;padding:14px 16px;background:#f1f5f9;border-radius:8px;border:1px solid #e2e8f0;">
        <p style="margin:0 0 6px;"><strong>Identifiant de connexion :</strong> <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;">${escapeHtml(safeUsername)}</span></p>
        ${safeMatricule && safeMatricule !== safeUsername ? `<p style="margin:0 0 6px;"><strong>Matricule :</strong> <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;">${escapeHtml(safeMatricule)}</span></p>` : ''}
        ${safeRole ? `<p style="margin:0;"><strong>Profil :</strong> ${escapeHtml(safeRole)}</p>` : ''}
      </div>
      <p style="margin:16px 0 8px;">Utilisez ce code d'activation à 6 chiffres pour définir votre mot de passe personnel&nbsp;:</p>
      <div style="text-align:center;margin:16px 0;padding:18px;background:#ecfdf5;border:1px dashed #10b981;border-radius:10px;">
        <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:6px;color:#064e3b;">${escapeHtml(spacedCode)}</span>
      </div>
      <p style="margin:0 0 12px;color:#334155;font-size:13px;">Valable pendant <strong>${ttlHours} heures</strong> et à usage unique.</p>
      <ol style="margin:0 0 16px;padding-left:20px;color:#334155;font-size:13px;">
        <li>Ouvrez votre application sur la page de connexion.</li>
        <li>Cliquez sur <strong>« Mot de passe oublié ? »</strong> puis sur <strong>« J'ai déjà un code à 6 chiffres »</strong>.</li>
        <li>Saisissez votre adresse e-mail, ce code et choisissez votre mot de passe personnel.</li>
      </ol>
      <p style="margin:0;color:#64748b;font-size:12px;">Par mesure de sécurité, aucun mot de passe en clair n'est jamais envoyé par e-mail.</p>
    </div>
  </div>
</body>
</html>`;

  return {
    from: { name: cfg.fromName, address: cfg.fromAddress },
    to: toEmail,
    subject: 'Bienvenue — Identifiant et code d\'activation de votre compte',
    text,
    html,
  };
}

export async function sendAccountWelcomeActivationEmail(
  input: AccountWelcomeActivationEmailInput,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ messageId?: string; skipped?: boolean }> {
  const cfg = resolvePasswordResetSmtpConfig(env);
  if (!cfg) return { skipped: true };
  const info = await createResetTransporter(cfg).sendMail(buildAccountWelcomeActivationMailOptions(input, cfg));
  return { messageId: info?.messageId };
}

export interface EmailChangeConfirmedEmailInput {
  toNewEmail: string;
  recipientName?: string | null;
  username?: string | null;
  changedByAdmin?: boolean;
  changedAt?: Date;
}

/** Confirmation envoyée à la NOUVELLE adresse e-mail après validation du changement (self ou Admin). */
export function buildEmailChangeConfirmedMailOptions(
  input: EmailChangeConfirmedEmailInput,
  cfg: Pick<SmtpConfig, 'fromAddress' | 'fromName'>,
) {
  const toEmail = stripHeaderBreaks(input.toNewEmail);
  const recipientName = stripHeaderBreaks(input.recipientName || '');
  const safeUsername = stripHeaderBreaks(input.username || '');
  const when = (input.changedAt || new Date()).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const greeting = recipientName ? `Bonjour ${recipientName},` : 'Bonjour,';
  const originText = input.changedByAdmin
    ? `Un administrateur vient d'associer cette adresse e-mail à votre compte le ${when}.`
    : `Votre nouvelle adresse e-mail a bien été confirmée et activée sur votre compte le ${when}.`;

  const text = [
    greeting,
    '',
    originText,
    ...(safeUsername ? [`Identifiant de connexion : ${safeUsername}`] : []),
    '',
    "Les prochaines notifications de sécurité et codes de récupération seront envoyés à cette adresse.",
    "Si vous n'êtes pas à l'origine de ce changement, contactez immédiatement votre administrateur.",
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="fr">
<body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;margin:0;">
  <div style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:#065f46;color:#ffffff;padding:18px 24px;">
      <h2 style="margin:0;font-size:18px;font-weight:600;">Adresse e-mail mise à jour</h2>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;">${escapeHtml(greeting)}</p>
      <p style="margin:0 0 14px;">${escapeHtml(originText)}</p>
      ${safeUsername ? `<div style="margin:14px 0;padding:12px 16px;background:#ecfdf5;border-left:4px solid #10b981;border-radius:6px;color:#065f46;">Identifiant de connexion : <strong>${escapeHtml(safeUsername)}</strong></div>` : ''}
      <p style="margin:0 0 8px;color:#334155;">Les prochaines notifications de sécurité et codes de récupération seront désormais envoyés à cette adresse.</p>
      <p style="margin:12px 0 0;color:#64748b;font-size:12px;">Si vous n'êtes pas concerné par cette modification, prévenez immédiatement votre administrateur.</p>
    </div>
  </div>
</body>
</html>`;

  return {
    from: { name: cfg.fromName, address: cfg.fromAddress },
    to: toEmail,
    subject: 'Confirmation : votre nouvelle adresse e-mail est active',
    text,
    html,
  };
}

export async function sendEmailChangeConfirmedEmail(
  input: EmailChangeConfirmedEmailInput,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ messageId?: string; skipped?: boolean }> {
  const cfg = resolvePasswordResetSmtpConfig(env);
  if (!cfg) return { skipped: true };
  const info = await createResetTransporter(cfg).sendMail(buildEmailChangeConfirmedMailOptions(input, cfg));
  return { messageId: info?.messageId };
}

export interface TwoFactorOtpEmailInput {
  toEmail: string;
  recipientName?: string | null;
  code: string;
  ttlMinutes?: number;
  purpose?: 'login' | 'setup';
  ipAddress?: string | null;
}

/** Code OTP 2FA à 6 chiffres pour la connexion ou l'activation 2FA du compte SuperAdmin (zéro lien cliquable). */
export function buildTwoFactorOtpMailOptions(
  input: TwoFactorOtpEmailInput,
  cfg: Pick<SmtpConfig, 'fromAddress' | 'fromName'>,
) {
  const toEmail = stripHeaderBreaks(input.toEmail);
  const recipientName = stripHeaderBreaks(input.recipientName || '');
  const safeCode = stripHeaderBreaks(input.code);
  const ttlMinutes = Math.max(1, Math.round(Number(input.ttlMinutes || 5)));
  const spacedCode = safeCode.split('').join(' ');
  const greeting = recipientName ? `Bonjour ${recipientName},` : 'Bonjour,';
  const safeIp = stripHeaderBreaks(input.ipAddress || '');
  const isSetup = input.purpose === 'setup';

  const title = isSetup
    ? 'Activation de la double authentification (2FA)'
    : 'Code de vérification 2FA - Connexion SuperAdmin';
  const intro = isSetup
    ? "Saisissez le code à 6 chiffres ci-dessous pour confirmer l'activation de la double authentification par e-mail sur votre compte SuperAdmin :"
    : "Une tentative de connexion à votre compte SuperAdmin requiert votre code de vérification à 6 chiffres :";

  const text = [
    greeting,
    '',
    intro,
    `Code 2FA : ${safeCode}`,
    '',
    `Ce code expire dans ${ttlMinutes} minutes et ne peut être utilisé qu'une seule fois.`,
    ...(safeIp ? [`Adresse IP détectée : ${safeIp}`] : []),
    "Si vous n'êtes pas à l'origine de cette connexion, changez immédiatement votre mot de passe.",
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="fr">
<body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;margin:0;">
  <div style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:#0f172a;color:#ffffff;padding:18px 24px;">
      <h2 style="margin:0;font-size:18px;font-weight:600;">${escapeHtml(title)}</h2>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;">${escapeHtml(greeting)}</p>
      <p style="margin:0 0 16px;">${escapeHtml(intro)}</p>
      <div style="text-align:center;margin:20px 0;padding:18px;background:#f1f5f9;border:1px dashed #64748b;border-radius:10px;">
        <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:6px;color:#0f172a;">${escapeHtml(spacedCode)}</span>
      </div>
      <p style="margin:0 0 8px;color:#334155;">Valable pendant <strong>${ttlMinutes} minutes</strong> (usage unique).</p>
      ${safeIp ? `<p style="margin:0 0 8px;color:#475569;font-size:12px;">Adresse IP : <strong>${escapeHtml(safeIp)}</strong></p>` : ''}
      <p style="margin:14px 0 0;color:#991b1b;font-size:12px;font-weight:600;">Si vous n'êtes pas à l'origine de cette demande, ignorez ce code et modifiez immédiatement votre mot de passe.</p>
    </div>
  </div>
</body>
</html>`;

  return {
    from: { name: cfg.fromName, address: cfg.fromAddress },
    to: toEmail,
    subject: title,
    text,
    html,
  };
}

export async function sendTwoFactorOtpEmail(
  input: TwoFactorOtpEmailInput,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ messageId?: string; skipped?: boolean }> {
  const cfg = resolvePasswordResetSmtpConfig(env);
  if (!cfg) return { skipped: true };
  const info = await createResetTransporter(cfg).sendMail(buildTwoFactorOtpMailOptions(input, cfg));
  return { messageId: info?.messageId };
}

export interface TwoFactorSecurityAlertEmailInput {
  toEmail: string;
  recipientName?: string | null;
  action: 'enabled' | 'disabled' | 'backup_regenerated' | 'backup_used';
  methodLabel?: string;
  ipAddress?: string | null;
  occurredAt?: Date;
}

/** Alerte de sécurité envoyée au SuperAdmin lors de tout changement de configuration 2FA. */
export function buildTwoFactorSecurityAlertMailOptions(
  input: TwoFactorSecurityAlertEmailInput,
  cfg: Pick<SmtpConfig, 'fromAddress' | 'fromName'>,
) {
  const toEmail = stripHeaderBreaks(input.toEmail);
  const recipientName = stripHeaderBreaks(input.recipientName || '');
  const safeIp = stripHeaderBreaks(input.ipAddress || '');
  const safeMethod = stripHeaderBreaks(input.methodLabel || '');
  const when = (input.occurredAt || new Date()).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const greeting = recipientName ? `Bonjour ${recipientName},` : 'Bonjour,';

  const summaryMap: Record<TwoFactorSecurityAlertEmailInput['action'], { subject: string; headerBg: string; line: string }> = {
    enabled: {
      subject: 'Sécurité SuperAdmin : double authentification (2FA) activée',
      headerBg: '#065f46',
      line: `La double authentification (2FA${safeMethod ? ` - ${safeMethod}` : ''}) vient d'être activée sur votre compte SuperAdmin le ${when}.`,
    },
    disabled: {
      subject: 'Alerte sécurité SuperAdmin : double authentification (2FA) désactivée',
      headerBg: '#991b1b',
      line: `La double authentification (2FA) vient d'être désactivée sur votre compte SuperAdmin le ${when}.`,
    },
    backup_regenerated: {
      subject: 'Sécurité SuperAdmin : codes de secours 2FA régénérés',
      headerBg: '#1e3a8a',
      line: `De nouveaux codes de secours 2FA ont été générés pour votre compte SuperAdmin le ${when}. Les anciens codes ont été invalidés.`,
    },
    backup_used: {
      subject: 'Alerte sécurité SuperAdmin : connexion avec un code de secours 2FA',
      headerBg: '#b45309',
      line: `Un code de secours 2FA à usage unique vient d'être utilisé pour se connecter à votre compte SuperAdmin le ${when}.`,
    },
  };
  const meta = summaryMap[input.action];

  const text = [
    greeting,
    '',
    meta.line,
    ...(safeIp ? [`Adresse IP : ${safeIp}`] : []),
    '',
    "Si vous n'êtes pas à l'origine de cette opération, utilisez immédiatement l'outil de secours local AS000491_Fixi pour révoquer vos sessions et sécuriser votre compte.",
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="fr">
<body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;margin:0;">
  <div style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:${meta.headerBg};color:#ffffff;padding:18px 24px;">
      <h2 style="margin:0;font-size:18px;font-weight:600;">${escapeHtml(meta.subject)}</h2>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;">${escapeHtml(greeting)}</p>
      <p style="margin:0 0 14px;">${escapeHtml(meta.line)}</p>
      ${safeIp ? `<p style="margin:0 0 12px;color:#475569;font-size:13px;">Adresse IP : <strong>${escapeHtml(safeIp)}</strong></p>` : ''}
      <p style="margin:12px 0 0;color:#991b1b;font-size:12px;font-weight:600;">Si vous n'avez pas autorisé cette opération, révoquez immédiatement vos sessions et réinitialisez votre mot de passe.</p>
    </div>
  </div>
</body>
</html>`;

  return {
    from: { name: cfg.fromName, address: cfg.fromAddress },
    to: toEmail,
    subject: meta.subject,
    text,
    html,
  };
}

export async function sendTwoFactorSecurityAlertEmail(
  input: TwoFactorSecurityAlertEmailInput,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ messageId?: string; skipped?: boolean }> {
  const cfg = resolvePasswordResetSmtpConfig(env);
  if (!cfg) return { skipped: true };
  const info = await createResetTransporter(cfg).sendMail(buildTwoFactorSecurityAlertMailOptions(input, cfg));
  return { messageId: info?.messageId };
}
