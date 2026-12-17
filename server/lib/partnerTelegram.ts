import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import {
  decryptPartnerSecretFromVault,
  encryptPartnerSecretForVault,
  parseJsonValue,
} from './partnerApiControl.js';
import { getPaymentProviderLabel } from './partnerBilling.js';

const TELEGRAM_SETTINGS_KEY = 'partner_telegram_admin_bot';

export interface PartnerTelegramStoredConfig {
  enabled: boolean;
  botTokenEncrypted: string | null;
  adminChatId: string;
  webhookSecretEncrypted: string | null;
  webhookUrl: string;
  botUsername: string | null;
  updatedAt: string | null;
}

export interface PartnerTelegramResolvedConfig {
  enabled: boolean;
  botToken: string;
  adminChatId: string;
  webhookSecret: string;
  webhookUrl: string;
  botUsername: string | null;
  configuredFromEnv: boolean;
  updatedAt: string | null;
}

export interface PartnerTelegramPublicStatus {
  enabled: boolean;
  hasBotToken: boolean;
  adminChatId: string;
  hasWebhookSecret: boolean;
  webhookUrl: string;
  botUsername: string | null;
  configuredFromEnv: boolean;
  updatedAt: string | null;
}

function extractRows(res: unknown): Record<string, any>[] {
  if (Array.isArray(res)) return res as Record<string, any>[];
  if (res && typeof res === 'object' && Array.isArray((res as any).rows)) {
    return (res as any).rows as Record<string, any>[];
  }
  return [];
}

function safeDecrypt(payload: string | null | undefined): string {
  if (!payload) return '';
  try {
    return decryptPartnerSecretFromVault(payload);
  } catch {
    return '';
  }
}

export function escapeTelegramHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function getPartnerTelegramConfig(): Promise<PartnerTelegramResolvedConfig> {
  const envToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const envChatId = (process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim();
  const envSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  const defaultWebhookUrl = `${(process.env.PUBLIC_APP_URL || 'https://syscodi.org').replace(/\/$/, '')}/api/partner/v1/webhooks/telegram`;

  let stored: Partial<PartnerTelegramStoredConfig> = {};
  try {
    const rows = extractRows(await db.execute(sql`
      SELECT value FROM settings WHERE key = ${TELEGRAM_SETTINGS_KEY} LIMIT 1
    `));
    if (rows.length > 0) {
      stored = parseJsonValue<Partial<PartnerTelegramStoredConfig>>(rows[0].value, {});
    }
  } catch {
    // Fallback env
  }

  const dbToken = safeDecrypt(stored.botTokenEncrypted);
  const dbSecret = safeDecrypt(stored.webhookSecretEncrypted);
  const botToken = dbToken || envToken;
  const adminChatId = String(stored.adminChatId || envChatId || '').trim();
  const webhookSecret = dbSecret || envSecret;
  const enabled = typeof stored.enabled === 'boolean' ? stored.enabled : Boolean(envToken && envChatId);

  return {
    enabled: Boolean(enabled && botToken && adminChatId),
    botToken,
    adminChatId,
    webhookSecret,
    webhookUrl: String(stored.webhookUrl || defaultWebhookUrl).trim(),
    botUsername: stored.botUsername ? String(stored.botUsername) : null,
    configuredFromEnv: !dbToken && Boolean(envToken),
    updatedAt: stored.updatedAt ? String(stored.updatedAt) : null,
  };
}

export async function getPartnerTelegramPublicStatus(): Promise<PartnerTelegramPublicStatus> {
  const cfg = await getPartnerTelegramConfig();
  return {
    enabled: cfg.enabled,
    hasBotToken: Boolean(cfg.botToken),
    adminChatId: cfg.adminChatId,
    hasWebhookSecret: Boolean(cfg.webhookSecret),
    webhookUrl: cfg.webhookUrl,
    botUsername: cfg.botUsername,
    configuredFromEnv: cfg.configuredFromEnv,
    updatedAt: cfg.updatedAt,
  };
}

export async function savePartnerTelegramConfig(input: {
  enabled?: boolean;
  botToken?: string;
  adminChatId?: string;
  webhookUrl?: string;
  botUsername?: string | null;
  regenerateWebhookSecret?: boolean;
}): Promise<PartnerTelegramResolvedConfig> {
  const current = await getPartnerTelegramConfig();

  const nextToken = input.botToken !== undefined && input.botToken.trim()
    ? input.botToken.trim()
    : current.botToken;
  const nextChatId = input.adminChatId !== undefined
    ? input.adminChatId.trim()
    : current.adminChatId;
  const nextWebhookUrl = input.webhookUrl !== undefined && input.webhookUrl.trim()
    ? input.webhookUrl.trim()
    : current.webhookUrl;
  const nextSecret =
    input.regenerateWebhookSecret || !current.webhookSecret
      ? crypto.randomBytes(24).toString('hex')
      : current.webhookSecret;
  const nextEnabled = typeof input.enabled === 'boolean' ? input.enabled : current.enabled;
  const nextBotUsername = input.botUsername !== undefined ? input.botUsername : current.botUsername;

  const storedPayload: PartnerTelegramStoredConfig = {
    enabled: nextEnabled,
    botTokenEncrypted: nextToken ? encryptPartnerSecretForVault(nextToken) : null,
    adminChatId: nextChatId,
    webhookSecretEncrypted: nextSecret ? encryptPartnerSecretForVault(nextSecret) : null,
    webhookUrl: nextWebhookUrl,
    botUsername: nextBotUsername,
    updatedAt: new Date().toISOString(),
  };

  const jsonVal = JSON.stringify(storedPayload);
  const existing = extractRows(await db.execute(sql`
    SELECT id FROM settings WHERE key = ${TELEGRAM_SETTINGS_KEY} LIMIT 1
  `));
  if (existing.length > 0) {
    await db.execute(sql`
      UPDATE settings SET value = ${jsonVal}, updated_at = NOW()
      WHERE key = ${TELEGRAM_SETTINGS_KEY}
    `);
  } else {
    await db.execute(sql`
      INSERT INTO settings (key, value, created_at, updated_at)
      VALUES (${TELEGRAM_SETTINGS_KEY}, ${jsonVal}, NOW(), NOW())
    `);
  }

  return getPartnerTelegramConfig();
}

async function telegramApiJson(botToken: string, method: string, body?: Record<string, any>): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : '{}',
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
    if (!res.ok || !data?.ok) {
      throw new Error(String(data?.description || `Telegram API error (${res.status})`));
    }
    return data.result;
  } finally {
    clearTimeout(timer);
  }
}

async function telegramSendPhotoBase64(params: {
  botToken: string;
  chatId: string;
  base64Data: string;
  mime: string;
  caption: string;
  replyMarkup?: Record<string, any>;
}): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const buffer = Buffer.from(params.base64Data, 'base64');
    const ext = params.mime.includes('png') ? 'png' : params.mime.includes('webp') ? 'webp' : 'jpg';
    const form = new FormData();
    form.append('chat_id', params.chatId);
    form.append('caption', params.caption.slice(0, 1020));
    form.append('parse_mode', 'HTML');
    if (params.replyMarkup) {
      form.append('reply_markup', JSON.stringify(params.replyMarkup));
    }
    form.append('photo', new Blob([buffer], { type: params.mime || 'image/jpeg' }), `preuve.${ext}`);

    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(params.botToken)}/sendPhoto`, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
    if (!res.ok || !data?.ok) {
      throw new Error(String(data?.description || `Telegram sendPhoto error (${res.status})`));
    }
    return data.result;
  } finally {
    clearTimeout(timer);
  }
}

export async function registerPartnerTelegramWebhook(cfg: PartnerTelegramResolvedConfig): Promise<{
  botUsername: string | null;
  webhookUrl: string;
}> {
  if (!cfg.botToken) throw new Error('Token Bot Telegram manquant');
  if (!cfg.adminChatId) throw new Error('Chat ID SuperAdmin Telegram manquant');
  if (!cfg.webhookSecret) throw new Error('Secret webhook Telegram manquant');

  const me = await telegramApiJson(cfg.botToken, 'getMe');
  const botUsername = me?.username ? String(me.username) : null;

  await telegramApiJson(cfg.botToken, 'setWebhook', {
    url: cfg.webhookUrl,
    secret_token: cfg.webhookSecret,
    allowed_updates: ['callback_query', 'message'],
    drop_pending_updates: false,
  });

  if (botUsername && botUsername !== cfg.botUsername) {
    await savePartnerTelegramConfig({ botUsername });
  }

  return { botUsername, webhookUrl: cfg.webhookUrl };
}

export async function sendPartnerTelegramTestMessage(): Promise<void> {
  const cfg = await getPartnerTelegramConfig();
  if (!cfg.botToken || !cfg.adminChatId) {
    throw new Error('Configurez le token du bot et votre Chat ID Telegram avant le test.');
  }
  await telegramApiJson(cfg.botToken, 'sendMessage', {
    chat_id: cfg.adminChatId,
    parse_mode: 'HTML',
    text:
      `<b>SYSCoDi - Télécommande SuperAdmin connectée</b>\n` +
      `Les demandes de paiement partenaires et validations d'appareils arriveront ici en temps réel.`,
  });
}

export async function notifyAdminTelegramPaymentPending(params: {
  paymentId: number;
  appName: string;
  keyLabel: string;
  keyPrefix: string;
  planName: string;
  durationMonths: number;
  amountXof: number;
  provider: string;
  senderPhone: string | null;
  phoneAuthorized: boolean | null;
  transactionRef: string | null;
  proofImageBase64?: string | null;
  proofImageMime?: string | null;
}): Promise<boolean> {
  try {
    const cfg = await getPartnerTelegramConfig();
    if (!cfg.enabled) return false;

    const amountText = `${Math.round(params.amountXof).toLocaleString('fr-FR')} FCFA`;
    const provLabel = getPaymentProviderLabel(params.provider);
    const phoneBadge =
      params.phoneAuthorized === true
        ? ' (Numéro autorisé)'
        : params.phoneAuthorized === false
          ? ' (Hors liste blanche)'
          : '';

    const lines = [
      `<b>Nouveau paiement partenaire en attente</b>`,
      `Partenaire : <b>${escapeTelegramHtml(params.appName)}</b>`,
      `Clé : <code>${escapeTelegramHtml(params.keyPrefix)}...</code> (${escapeTelegramHtml(params.keyLabel)})`,
      `Formule : <b>${escapeTelegramHtml(params.planName)}</b> (+${params.durationMonths} mois)`,
      `Montant : <b>${escapeTelegramHtml(amountText)}</b> via <b>${escapeTelegramHtml(provLabel)}</b>`,
      params.senderPhone
        ? `Téléphone payeur : <code>${escapeTelegramHtml(params.senderPhone)}</code>${escapeTelegramHtml(phoneBadge)}`
        : null,
      params.transactionRef
        ? `Référence : <code>${escapeTelegramHtml(params.transactionRef)}</code>`
        : null,
      `ID demande : #${params.paymentId}`,
    ].filter(Boolean);

    const replyMarkup = {
      inline_keyboard: [
        [
          { text: 'Valider et activer', callback_data: `pay_ok:${params.paymentId}` },
          { text: 'Rejeter', callback_data: `pay_no:${params.paymentId}` },
        ],
      ],
    };

    const text = lines.join('\n');
    if (params.proofImageBase64) {
      await telegramSendPhotoBase64({
        botToken: cfg.botToken,
        chatId: cfg.adminChatId,
        base64Data: params.proofImageBase64,
        mime: params.proofImageMime || 'image/jpeg',
        caption: text,
        replyMarkup,
      });
    } else {
      await telegramApiJson(cfg.botToken, 'sendMessage', {
        chat_id: cfg.adminChatId,
        parse_mode: 'HTML',
        text,
        reply_markup: replyMarkup,
      });
    }
    return true;
  } catch (err) {
    console.warn('[Partner Telegram] notify payment skipped:', err);
    return false;
  }
}

export async function notifyAdminTelegramDevicePending(params: {
  deviceRowId: number;
  appName: string;
  keyLabel: string;
  keyPrefix: string;
  phoneNormalized: string;
  deviceLabel: string;
  ipAddress: string | null;
}): Promise<boolean> {
  try {
    const cfg = await getPartnerTelegramConfig();
    if (!cfg.enabled) return false;

    const text = [
      `<b>Nouvel appareil partenaire à autoriser</b>`,
      `Partenaire : <b>${escapeTelegramHtml(params.appName)}</b>`,
      `Clé : <code>${escapeTelegramHtml(params.keyPrefix)}...</code> (${escapeTelegramHtml(params.keyLabel)})`,
      `Identifiant autorisé : <code>${escapeTelegramHtml(params.phoneNormalized)}</code>`,
      `Poste : ${escapeTelegramHtml(params.deviceLabel)}`,
      params.ipAddress ? `IP : <code>${escapeTelegramHtml(params.ipAddress)}</code>` : null,
    ].filter(Boolean).join('\n');

    await telegramApiJson(cfg.botToken, 'sendMessage', {
      chat_id: cfg.adminChatId,
      parse_mode: 'HTML',
      text,
      reply_markup: {
        inline_keyboard: [
          [
            { text: 'Autoriser ce poste', callback_data: `dev_ok:${params.deviceRowId}` },
            { text: 'Bloquer', callback_data: `dev_no:${params.deviceRowId}` },
          ],
        ],
      },
    });
    return true;
  } catch (err) {
    console.warn('[Partner Telegram] notify device skipped:', err);
    return false;
  }
}

export async function answerTelegramCallback(params: {
  botToken: string;
  callbackQueryId: string;
  text: string;
  showAlert?: boolean;
}): Promise<void> {
  await telegramApiJson(params.botToken, 'answerCallbackQuery', {
    callback_query_id: params.callbackQueryId,
    text: params.text.slice(0, 190),
    show_alert: Boolean(params.showAlert),
  }).catch(() => {});
}

export async function updateTelegramCallbackMessage(params: {
  botToken: string;
  chatId: string | number;
  messageId: number;
  hasPhoto: boolean;
  originalText: string;
  statusFooter: string;
}): Promise<void> {
  const nextText = `${params.originalText}\n\n${params.statusFooter}`;
  if (params.hasPhoto) {
    await telegramApiJson(params.botToken, 'editMessageCaption', {
      chat_id: params.chatId,
      message_id: params.messageId,
      caption: nextText.slice(0, 1020),
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [] },
    }).catch(() => {});
  } else {
    await telegramApiJson(params.botToken, 'editMessageText', {
      chat_id: params.chatId,
      message_id: params.messageId,
      text: nextText.slice(0, 4000),
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [] },
    }).catch(() => {});
  }
}

export function verifyTelegramSecretHeader(expectedSecret: string, receivedHeader: unknown): boolean {
  const exp = String(expectedSecret || '').trim();
  const rec = String(receivedHeader || '').trim();
  if (!exp || !rec) return false;
  const a = Buffer.from(exp, 'utf8');
  const b = Buffer.from(rec, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function notifyAdminTelegramPartnerMessage(params: {
  appName: string;
  keyLabel: string;
  partnerName: string;
  partnerIdentifier: string;
  messageText: string;
}): Promise<number | null> {
  try {
    const cfg = await getPartnerTelegramConfig();
    if (!cfg.enabled) return null;

    const who = params.partnerName
      ? `<b>${escapeTelegramHtml(params.partnerName)}</b> (<code>${escapeTelegramHtml(params.partnerIdentifier)}</code>)`
      : `<code>${escapeTelegramHtml(params.partnerIdentifier)}</code>`;

    const text = [
      `💬 <b>Message Partenaire SYSCoDi</b>`,
      `Partenaire : <b>${escapeTelegramHtml(params.appName)}</b> - ${escapeTelegramHtml(params.keyLabel)}`,
      `Contact : ${who}`,
      ``,
      escapeTelegramHtml(params.messageText),
      ``,
      `<i>↩️ Répondez directement à ce message Telegram pour écrire au partenaire dans son portail.</i>`,
    ].join('\n');

    const sent = await telegramApiJson(cfg.botToken, 'sendMessage', {
      chat_id: cfg.adminChatId,
      parse_mode: 'HTML',
      text: text.slice(0, 4000),
    });
    const msgId = Number(sent?.message_id || 0);
    return Number.isFinite(msgId) && msgId > 0 ? msgId : null;
  } catch (err) {
    console.warn('[Partner Telegram] notify chat message skipped:', err);
    return null;
  }
}

export async function sendTelegramPlainNotification(params: {
  botToken: string;
  chatId: string | number;
  text: string;
  replyToMessageId?: number;
}): Promise<number | null> {
  try {
    const sent = await telegramApiJson(params.botToken, 'sendMessage', {
      chat_id: params.chatId,
      parse_mode: 'HTML',
      text: params.text.slice(0, 4000),
      ...(params.replyToMessageId ? { reply_to_message_id: params.replyToMessageId } : {}),
    });
    const msgId = Number(sent?.message_id || 0);
    return Number.isFinite(msgId) && msgId > 0 ? msgId : null;
  } catch {
    return null;
  }
}
