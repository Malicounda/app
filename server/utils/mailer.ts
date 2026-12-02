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
    ? `[SYSCoDi Support] ${safeSubject} — ${safeName}`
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
      <h2 style="margin:0;font-size:18px;">SYSCoDi — Nouveau message Contact Support</h2>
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
