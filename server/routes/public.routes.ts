import { sql } from 'drizzle-orm';
import { Request, Response, Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { storage } from '../storage.js';
import { isSmtpConfigured, sendSupportContactEmail } from '../utils/mailer.js';
import {
  publicConfirmCitesPasswordReset,
  publicDownloadCitesPermitPdf,
  publicGetCitesBranding,
  publicListCitesApplicantTypes,
  publicRegisterCitesApplicant,
  publicRequestCitesPasswordResetOtp,
  publicRequestCitesRegisterOtp,
  publicResendCitesOtp,
  publicVerifyCitesPasswordResetOtp,
  publicVerifyCitesPermit,
  publicVerifyCitesRegisterOtp,
} from '../controllers/cites.controller.js';

const router = Router();

const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQUESTS = 5;
const rateBuckets = new Map<string, number[]>();

const supportContactSchema = z.object({
  senderName: z.string().trim().min(2, 'Veuillez saisir votre nom.').max(120),
  senderContact: z
    .string()
    .trim()
    .min(5, 'Veuillez saisir un email ou numéro de téléphone.')
    .max(160),
  subject: z.string().trim().max(160).optional(),
  content: z
    .string()
    .trim()
    .min(5, 'Veuillez saisir votre message.')
    .max(2000),
});

function sanitizePlainText(input: string): string {
  return String(input || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}

/**
 * Permet à tout visiteur (authentifié ou public) d'envoyer un message direct à l'Équipe Support.
 */
router.post('/support-contact', async (req: Request, res: Response) => {
  try {
    const clientIp = String(
      (req.headers['x-forwarded-for'] as string)?.split(',')[0] ||
        req.socket.remoteAddress ||
        'unknown',
    ).trim();

    const now = Date.now();
    const recent = (rateBuckets.get(clientIp) || []).filter(
      (ts) => now - ts < RATE_WINDOW_MS,
    );
    if (recent.length >= RATE_MAX_REQUESTS) {
      return res.status(429).json({
        message: 'Trop de messages envoyés récemment. Veuillez patienter quelques minutes.',
      });
    }

    const parsed = supportContactSchema.safeParse(req.body || {});
    if (!parsed.success) {
      const firstErr = parsed.error.issues[0]?.message || 'Données invalides.';
      return res.status(400).json({ message: firstErr });
    }

    const senderName = sanitizePlainText(parsed.data.senderName);
    const senderContact = sanitizePlainText(parsed.data.senderContact);
    const cleanSubject = sanitizePlainText(parsed.data.subject || '');
    const cleanContent = sanitizePlainText(parsed.data.content);

    const smtpEnabled = isSmtpConfigured();
    if (smtpEnabled) {
      await sendSupportContactEmail({
        senderName,
        senderContact,
        subject: cleanSubject,
        content: cleanContent,
        clientIp,
      });
    }

    const superIds = await storage.getSuperAdminUserIds();
    const recipients = Array.from(
      new Set(
        (Array.isArray(superIds) ? superIds : [])
          .map((n) => Number(n))
          .filter((n) => Number.isFinite(n) && n > 0),
      ),
    );

    if (!smtpEnabled && recipients.length === 0) {
      return res.status(503).json({
        message: "L'équipe support est temporairement indisponible.",
      });
    }

    if (recipients.length > 0) {
      const authenticatedUserId = Number((req as any)?.user?.id || (req.session as any)?.user?.id || 0);
      const senderId = Number.isFinite(authenticatedUserId) && authenticatedUserId > 0
        ? authenticatedUserId
        : 0;

      const subject = cleanSubject
        ? `[Contact Support] ${cleanSubject}`
        : `[Contact Support] Message de ${senderName}`;
      const fullBody = `De : ${senderName}\nContact : ${senderContact}\n\n${cleanContent}`;

      try {
        for (const recipientId of recipients) {
          await db.execute(sql`
            INSERT INTO messages (sender_id, recipient_id, subject, content, type, domaine_id)
            VALUES (${senderId}, ${recipientId}, ${subject}, ${fullBody}, 'standard', NULL)
          `);
        }
      } catch (dbErr) {
        if (!smtpEnabled) {
          throw dbErr;
        }
        console.warn('[POST /api/public/support-contact] Copie DB non enregistrée:', dbErr instanceof Error ? dbErr.message : String(dbErr));
      }
    }

    recent.push(now);
    rateBuckets.set(clientIp, recent);

    return res.status(201).json({
      ok: true,
      message: 'Votre message a bien été transmis à l’équipe support.',
    });
  } catch (error) {
    console.error('[POST /api/public/support-contact] Erreur:', error);
    return res.status(500).json({
      message: "Impossible d'envoyer votre message pour le moment.",
    });
  }
});

// Vérification publique internationale d'un permis CITES (QR Code / Numéro - sans authentification)
router.get('/cites/verify/:token/pdf', publicDownloadCitesPermitPdf);
router.get('/cites/verify/:token', publicVerifyCitesPermit);

// Auto-inscription publique d'un demandeur e-CITES (avec OTP e-mail), mot de passe oublié OTP & identité du portail
router.get('/cites/branding', publicGetCitesBranding);
router.get('/cites/applicant-types', publicListCitesApplicantTypes);
router.post('/cites/register', publicRegisterCitesApplicant);
router.post('/cites/register/request-otp', publicRequestCitesRegisterOtp);
router.post('/cites/register/verify-otp', publicVerifyCitesRegisterOtp);
router.post('/cites/password-reset/request-otp', publicRequestCitesPasswordResetOtp);
router.post('/cites/password-reset/verify-otp', publicVerifyCitesPasswordResetOtp);
router.post('/cites/password-reset/confirm', publicConfirmCitesPasswordReset);
router.post('/cites/otp/resend', publicResendCitesOtp);

export default router;
