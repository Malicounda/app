import { Request, Response } from 'express';
import { db } from '../db.js';
import { sql } from 'drizzle-orm';
import { markDocumentResubmitted } from '../services/hunterDossierVerification.js';
import { sendCachedBinary } from '../lib/httpMediaCache.js';
import {
  deleteObject,
  extractS3Key,
  isS3Pointer,
  resolveStoredBinary,
  storeBinaryMedia,
} from '../lib/objectStorage.js';

type DocBaseName =
  | 'id_card'
  | 'weapon_permit'
  | 'hunter_photo'
  | 'treasury_stamp'
  | 'weapon_receipt'
  | 'insurance'
  | 'moral_certificate';

const HUNTER_PHOTO_STAFF_ROLES = new Set([
  'admin',
  'super_admin',
  'superadmin',
  'agent',
  'sub_agent',
  'sector_agent',
  'agent_secteur',
  'regional_agent',
  'departmental_agent',
  'agent_regional',
  'agent_departemental',
  'brigade',
  'triage',
  'poste_control',
  'sous_secteur',
]);

function canEditHunterProfilePhoto(req: Request): boolean {
  const requester: any = (req as any).user || (req as any).session?.user;
  if (requester?.isSuperAdmin === true) return true;
  const roleNorm = String(requester?.role || '')
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '_');
  return HUNTER_PHOTO_STAFF_ROLES.has(roleNorm);
}

const SAFE_INLINE_DOC_MIME = /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/i;

async function canAccessHunterRecord(
  req: Request,
  targetHunterId: number,
  options?: { readOnly?: boolean; allowSelfUserIdFallback?: boolean }
): Promise<boolean> {
  const requester: any = (req as any).user || (req as any).session?.user;
  if (!requester?.id) return false;
  if (canEditHunterProfilePhoto(req)) return true;

  const reqUserId = Number(requester.id);
  let reqHunterId = Number(requester.hunterId || requester.hunter_id || 0);
  if (!reqHunterId && Number.isInteger(reqUserId) && reqUserId > 0) {
    try {
      const uRows: any = await db.execute(
        sql`SELECT hunter_id FROM users WHERE id = ${reqUserId} LIMIT 1` as any
      );
      reqHunterId = Number((Array.isArray(uRows) ? uRows[0] : uRows?.rows?.[0])?.hunter_id || 0);
    } catch {}
  }

  if (reqHunterId > 0 && reqHunterId === targetHunterId) return true;
  if (options?.allowSelfUserIdFallback && reqUserId === targetHunterId) return true;

  if (options?.readOnly && String(requester.role || '').toLowerCase() === 'hunting-guide') {
    try {
      const assocRows: any = await db.execute(sql`
        SELECT 1
        FROM guide_hunter_associations gha
        INNER JOIN hunting_guides hg ON hg.id = gha.guide_id
        WHERE hg.user_id = ${reqUserId}
          AND gha.hunter_id = ${targetHunterId}
        LIMIT 1
      ` as any);
      const list = Array.isArray(assocRows) ? assocRows : (assocRows?.rows ?? []);
      if (list.length > 0) return true;
    } catch {}
  }

  return false;
}

function toBaseName(documentType: string): DocBaseName | null {
  const t = String(documentType);
  const mapping: Record<string, DocBaseName> = {
    id_card_document: 'id_card',
    idCardDocument: 'id_card',
    weapon_permit: 'weapon_permit',
    weaponPermit: 'weapon_permit',
    hunter_photo: 'hunter_photo',
    hunterPhoto: 'hunter_photo',
    treasury_stamp: 'treasury_stamp',
    treasuryStamp: 'treasury_stamp',
    weapon_receipt: 'weapon_receipt',
    weaponReceipt: 'weapon_receipt',
    insurance: 'insurance',
    moral_certificate: 'moral_certificate',
    moralCertificate: 'moral_certificate',
  };
  return mapping[t] ?? null;
}

export const uploadAttachment = async (req: Request, res: Response) => {
  try {
    const { hunterId } = req.params;
    const { documentType, issueDate: issueDateRaw, expiryDate: expiryDateRaw } = req.body as { documentType?: string; issueDate?: string; expiryDate?: string };
    const file = (req as any).file as Express.Multer.File | undefined;

    const base = toBaseName(documentType || '');
    if (!base) {
      return res.status(400).json({ message: 'Type de document invalide' });
    }
    if (base === 'hunter_photo' && !canEditHunterProfilePhoto(req)) {
      return res.status(403).json({
        message: 'Seuls les agents et administrateurs sont autorisés à ajouter ou modifier la photo de profil.',
      });
    }
    const hunterIdNum = Number(hunterId);
    if (!Number.isInteger(hunterIdNum) || hunterIdNum <= 0) {
      return res.status(400).json({ message: 'ID du chasseur invalide' });
    }
    if (!(await canAccessHunterRecord(req, hunterIdNum))) {
      return res.status(403).json({ message: 'Accès refusé aux pièces justificatives de ce chasseur' });
    }

    // Check if row exists and has file
    const existingRow = await db.execute(sql`SELECT ${sql.raw('"' + base + '_name"')} FROM hunter_attachments WHERE hunter_id = ${hunterIdNum} LIMIT 1` as any);
    const rowExistsAndHasFile = Array.isArray(existingRow) && existingRow.length > 0 && existingRow[0][`${base}_name`];

    if (!file && !rowExistsAndHasFile) {
      return res.status(400).json({ message: 'Un fichier est requis pour le premier ajout du document' });
    }
    console.debug('[attachments] uploadAttachment params', {
      hunterId,
      hunterIdNum,
      documentType,
      base,
      issueDateRaw,
      expiryDateRaw,
      file: file ? { size: file.size, mimetype: file.mimetype, originalname: file.originalname } : null,
    });

    // VÉRIFICATION DU GARDE-FOU
    const lockCheck = await import('../storage.js').then(m => m.storage.isHunterDocumentLocked(hunterIdNum, documentType || ''));
    if (lockCheck.locked) {
      return res.status(403).json({ message: lockCheck.reason || 'Modification impossible : Vos documents sont liés à une demande en cours ou à un permis valide.' });
    }

    
    const data: any = {};
    if (file) {
      if (file.buffer) {
        const stored = await storeBinaryMedia(file.buffer, {
          namespace: `hunters/${base}`,
          mime: file.mimetype,
          originalName: file.originalname,
        });
        data[`${base}_data`] = stored.storedValue;
      } else {
        data[`${base}_data`] = undefined;
      }
      data[`${base}_mime`] = file.mimetype;
      data[`${base}_name`] = file.originalname || '';
    }

    // (Optionnel) checksum désactivé pour éviter des colonnes manquantes

    // Helper format date YYYY-MM-DD (sans décalage fuseau horaire)
    const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const parseYmd = (raw?: string): Date | null => {
      if (!raw || !String(raw).trim()) return null;
      const s = String(raw).trim();
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
      if (m) {
        const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        return Number.isNaN(dt.getTime()) ? null : dt;
      }
      const dt = new Date(s);
      return Number.isNaN(dt.getTime()) ? null : dt;
    };

    // Documents dont la date d'expiration est calculée automatiquement (+1 an) à partir de la date d'émission
    const annualIssueBasedDocs: DocBaseName[] = ['treasury_stamp', 'weapon_permit', 'weapon_receipt', 'insurance'];

    if (annualIssueBasedDocs.includes(base)) {
      const parsedIssue = parseYmd(issueDateRaw);
      const parsedExpiry = parseYmd(expiryDateRaw);

      if (base !== 'treasury_stamp' && !parsedIssue && !parsedExpiry) {
        return res.status(400).json({ message: "La date d'émission (ou d'expiration) est obligatoire pour ce document" });
      }

      const issueDate = parsedIssue || new Date();
      let expiryDate: Date;
      if (parsedExpiry) {
        expiryDate = parsedExpiry;
      } else {
        expiryDate = new Date(issueDate);
        expiryDate.setFullYear(expiryDate.getFullYear() + 1);
      }

      (data as any)[`${base}_issue_date`] = fmt(issueDate);
      (data as any)[`${base}_expiry_date`] = fmt(expiryDate);
      console.debug('[attachments] annual document dates stored', {
        base,
        issue: (data as any)[`${base}_issue_date`],
        expiry: (data as any)[`${base}_expiry_date`],
      });
    }

    // Pièce d'identité / Passeport : date d'expiration explicite obligatoire
    if (base === 'id_card') {
      const parsedExpiry = parseYmd(expiryDateRaw);
      if (!parsedExpiry) {
        return res.status(400).json({ message: "La date d'expiration est obligatoire pour la pièce d'identité" });
      }
      const issueDate = parseYmd(issueDateRaw) || new Date();
      (data as any).id_card_issue_date = fmt(issueDate);
      (data as any).id_card_expiry_date = fmt(parsedExpiry);
    }

    // Upsert via SQL (ON CONFLICT sur hunter_id)
    const keys = Object.keys(data);
    if (keys.length === 0) {
      return res.status(200).json({ message: "Aucune modification à apporter" });
    }
    const colList = sql.raw(['"hunter_id"', ...keys.map(k => '"' + k + '"')].join(', '));
    const valList = sql.join(keys.map(k => sql`${data[k]}`), sql`, `);
    const assignList = sql.raw(keys.map(k => `"${k}" = EXCLUDED."${k}"`).join(', '));

    const query = sql`
      INSERT INTO hunter_attachments (${colList})
      VALUES (${hunterIdNum}, ${valList})
      ON CONFLICT (hunter_id) DO UPDATE SET ${assignList}, updated_at = NOW()
      RETURNING *
    `;

    const result = await db.execute(query as any);
    const attachment = Array.isArray(result) ? result[0] : (result as any)[0];
    console.debug('[attachments] uploadAttachment upsert result keys', attachment ? Object.keys(attachment) : null);

    // Si cette pièce avait été invalidée par l'administration, la marquer comme renvoyée
    await markDocumentResubmitted(hunterIdNum, base);

    return res.status(201).json({ message: 'Pièce jointe enregistrée', attachment });
  } catch (error) {
    console.error('Error uploading attachment:', error);
    return res.status(500).json({ message: "Erreur lors de l'upload de la pièce jointe" });
  }
};

export const downloadAttachment = async (req: Request, res: Response) => {
  try {
    const { hunterId, documentType } = req.params as { hunterId: string; documentType: string };
    const base = toBaseName(documentType);
    if (!base) {
      return res.status(400).json({ message: 'Type de document invalide' });
    }
    const hunterIdNum = Number(hunterId);
    if (!Number.isInteger(hunterIdNum) || hunterIdNum <= 0) {
      return res.status(400).json({ message: 'ID du chasseur invalide' });
    }
    if (
      !(await canAccessHunterRecord(req, hunterIdNum, {
        readOnly: true,
        allowSelfUserIdFallback: base === 'hunter_photo',
      }))
    ) {
      return res.status(403).json({ message: 'Accès refusé à cette pièce justificative' });
    }
    let resolvedHunterId = hunterIdNum;
    const recordQuery = sql`SELECT ${sql.raw('"' + base + '_data"')}, ${sql.raw('"' + base + '_mime"')}, ${sql.raw('"' + base + '_name"')} FROM hunter_attachments WHERE hunter_id = ${resolvedHunterId} LIMIT 1`;
    const list = await db.execute(recordQuery as any);
    let record: any = Array.isArray(list) ? list[0] : (list as any)[0];

    // Fallback si un client a passé users.id au lieu de hunters.id pour la photo de profil
    if ((!record || !record[`${base}_data`]) && base === 'hunter_photo') {
      try {
        const userRows: any = await db.execute(
          sql`SELECT hunter_id FROM users WHERE id = ${hunterIdNum} AND hunter_id IS NOT NULL LIMIT 1` as any
        );
        const mappedHunterId = Number((Array.isArray(userRows) ? userRows[0] : userRows?.[0])?.hunter_id);
        if (Number.isInteger(mappedHunterId) && mappedHunterId > 0 && mappedHunterId !== resolvedHunterId) {
          resolvedHunterId = mappedHunterId;
          const fallbackList = await db.execute(
            sql`SELECT hunter_photo_data, hunter_photo_mime, hunter_photo_name FROM hunter_attachments WHERE hunter_id = ${resolvedHunterId} LIMIT 1` as any
          );
          record = Array.isArray(fallbackList) ? fallbackList[0] : (fallbackList as any)[0];
        }
      } catch {
        // fallback best-effort
      }
    }

    console.debug('[attachments] downloadAttachment fetched', {
      hunterIdNum: resolvedHunterId,
      base,
      hasData: Boolean(record && record[`${base}_data`]),
      keys: record ? Object.keys(record) : null,
    });

    if (!record || !record[`${base}_data`]) {
      return res.status(404).json({ message: 'Pièce jointe introuvable' });
    }

    const binary = await resolveStoredBinary(record[`${base}_data`]);
    if (!binary || binary.length === 0) {
      return res.status(404).json({ message: 'Pièce jointe introuvable' });
    }

    const inline = String(req.query.inline ?? '').toLowerCase();
    const safeName = String(record[`${base}_name`] ?? 'document').replace(/["\r\n\\]/g, '_');
    const rawMime = record[`${base}_mime`] ? String(record[`${base}_mime`]).trim() : 'application/octet-stream';
    const isSafeInline = SAFE_INLINE_DOC_MIME.test(rawMime);
    const mime = isSafeInline ? rawMime : 'application/octet-stream';
    const disposition = (inline === '1' || inline === 'true') && isSafeInline ? 'inline' : 'attachment';

    // Sécurité : seuls les portraits UI (hunter_photo) bénéficient du cache privé revalidé (ETag/304).
    // Tous les documents sensibles (CNI, permis d'arme, quittance, assurance, bonne vie & mœurs, timbre)
    // restent strictement en no-store (jamais écrits sur le cache disque navigateur/WebView).
    if (base === 'hunter_photo') {
      const hasVersion = typeof req.query.v === 'string' && req.query.v.trim().length > 0;
      return sendCachedBinary(req, res, binary, {
        mime,
        filename: safeName,
        disposition,
        etagPrefix: `att-${hunterIdNum}-hunter_photo`,
        cacheControl: hasVersion ? 'private, max-age=2592000, immutable' : 'private, no-cache',
      });
    }

    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);
    res.setHeader('Content-Length', String(binary.length));
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.end(binary);
  } catch (error) {
    console.error('Error downloading attachment:', error);
    return res.status(500).json({ message: 'Erreur lors du téléchargement de la pièce jointe' });
  }
};

export const deleteAttachment = async (req: Request, res: Response) => {
  try {
    const { hunterId, documentType } = req.params as { hunterId: string; documentType: string };
    const base = toBaseName(documentType);
    if (!base) {
      return res.status(400).json({ message: 'Type de document invalide' });
    }
    if (base === 'hunter_photo' && !canEditHunterProfilePhoto(req)) {
      return res.status(403).json({
        message: 'Seuls les agents et administrateurs sont autorisés à supprimer la photo de profil.',
      });
    }
    const hunterIdNum = Number(hunterId);
    if (!Number.isInteger(hunterIdNum) || hunterIdNum <= 0) {
      return res.status(400).json({ message: 'ID du chasseur invalide' });
    }
    if (!(await canAccessHunterRecord(req, hunterIdNum))) {
      return res.status(403).json({ message: 'Accès refusé à la suppression de cette pièce justificative' });
    }

    // VÉRIFICATION DU GARDE-FOU
    const lockCheck = await import('../storage.js').then(m => m.storage.isHunterDocumentLocked(hunterIdNum, documentType));
    if (lockCheck.locked) {
      return res.status(403).json({ message: lockCheck.reason || 'Suppression impossible : Vos documents sont liés à une demande en cours ou à un permis valide.' });
    }

    console.debug('[attachments] deleteAttachment params', { hunterIdNum, base });
    try {
      const prevRows = await db.execute(
        sql`SELECT ${sql.raw('"' + base + '_data"')} AS prev_val FROM hunter_attachments WHERE hunter_id = ${hunterIdNum} LIMIT 1` as any
      );
      const prevVal = (Array.isArray(prevRows) ? prevRows[0] : (prevRows as any)[0])?.prev_val;
      if (isS3Pointer(prevVal)) {
        void deleteObject(extractS3Key(prevVal));
      }
    } catch {
      // nettoyage S3 best-effort
    }
    const data: any = {
      [`${base}_data`]: null,
      [`${base}_mime`]: null,
      [`${base}_name`]: null,
    };

    // Nettoyer aussi les dates pour le timbre
    if (base === 'treasury_stamp') {
      data['treasury_stamp_issue_date'] = null;
      data['treasury_stamp_expiry_date'] = null;
    }

    // Build UPDATE with explicit assignments to éviter des placeholders non supportés
    const updateAssignments = sql.join(
      Object.keys(data).map(k => sql`${sql.raw('"' + k + '"')} = ${data[k]}`),
      sql`, `
    );
    const updateQuery = sql`
      UPDATE hunter_attachments
      SET ${updateAssignments}, updated_at = NOW()
      WHERE hunter_id = ${hunterIdNum}
      RETURNING *
    `;
    const result = await db.execute(updateQuery as any);
    const attachment = Array.isArray(result) ? result[0] : (result as any)[0];
    console.debug('[attachments] deleteAttachment update result keys', attachment ? Object.keys(attachment) : null);

    return res.status(200).json({ message: 'Pièce jointe supprimée', attachment });
  } catch (error) {
    console.error('Error deleting attachment:', error);
    return res.status(500).json({ message: 'Erreur lors de la suppression de la pièce jointe' });
  }
};

export const getAttachmentsStatus = async (req: Request, res: Response) => {
  try {
    const { hunterId } = req.params as { hunterId: string };
    const hunterIdNum = Number(hunterId);
    if (!Number.isInteger(hunterIdNum) || hunterIdNum <= 0) {
      return res.status(400).json({ message: 'ID du chasseur invalide' });
    }
    if (!(await canAccessHunterRecord(req, hunterIdNum, { readOnly: true }))) {
      return res.status(403).json({ message: 'Accès refusé au statut des pièces justificatives de ce chasseur' });
    }

    // Projection stricte sans aucune colonne binaire (*_data) + détection verrouillage en 1 passe parallèle
    const [rowList, pendingReqRes, activePermitRes] = await Promise.all([
      db.execute(sql`
        SELECT
          (id_card_data IS NOT NULL) AS id_card_present,
          id_card_mime,
          id_card_name,
          id_card_expiry_date,
          (weapon_permit_data IS NOT NULL) AS weapon_permit_present,
          weapon_permit_mime,
          weapon_permit_name,
          weapon_permit_expiry_date,
          (hunter_photo_data IS NOT NULL) AS hunter_photo_present,
          hunter_photo_mime,
          hunter_photo_name,
          (treasury_stamp_data IS NOT NULL) AS treasury_stamp_present,
          treasury_stamp_mime,
          treasury_stamp_name,
          treasury_stamp_expiry_date,
          (weapon_receipt_data IS NOT NULL) AS weapon_receipt_present,
          weapon_receipt_mime,
          weapon_receipt_name,
          weapon_receipt_expiry_date,
          (insurance_data IS NOT NULL) AS insurance_present,
          insurance_mime,
          insurance_name,
          insurance_expiry_date,
          (moral_certificate_data IS NOT NULL) AS moral_certificate_present,
          moral_certificate_mime,
          moral_certificate_name,
          updated_at
        FROM hunter_attachments
        WHERE hunter_id = ${hunterIdNum}
        LIMIT 1
      ` as any),
      db.execute(sql`
        SELECT 1 AS ok
        FROM permit_requests
        WHERE hunter_id = ${hunterIdNum} AND status = 'pending'
        LIMIT 1
      ` as any).catch(() => []),
      db.execute(sql`
        SELECT 1 AS ok
        FROM permits
        WHERE hunter_id = ${hunterIdNum} AND status = 'active'
        LIMIT 1
      ` as any).catch(() => []),
    ]);

    const row: any = Array.isArray(rowList) ? rowList[0] : (rowList as any)?.rows?.[0] ?? (rowList as any)?.[0];
    const hasPendingRequest = (Array.isArray(pendingReqRes) ? pendingReqRes.length : (pendingReqRes as any)?.rows?.length || 0) > 0;
    const hasActivePermit = (Array.isArray(activePermitRes) ? activePermitRes.length : (activePermitRes as any)?.rows?.length || 0) > 0;

    const types: Array<{ code: string; label: string }> = [
      { code: 'idCardDocument', label: "Pièce d'identité" },
      { code: 'weaponPermit', label: "Permis de Port d'Arme" },
      { code: 'hunterPhoto', label: 'Photo du Chasseur' },
      { code: 'treasuryStamp', label: 'Timbre Impôt' },
      { code: 'weaponReceipt', label: "Quittance de l'Arme par le Trésor" },
      { code: 'insurance', label: 'Assurance' },
      { code: 'moralCertificate', label: 'Club de Tir (carte) / ou Justificatif' },
    ];

    const present = (key: string) => Boolean(row?.[key as keyof typeof row]);
    const now = new Date();

    const computeStatus = (presentFlag: boolean, expiryDate?: string | null) => {
      if (!presentFlag) return { status: 'missing' as const };
      if (!expiryDate) return { status: 'valid' as const };
      const exp = new Date(expiryDate);
      const expTime = exp.getTime();
      if (Number.isNaN(expTime)) {
        console.warn('[attachments] Invalid expiryDate format, treating as valid', { expiryDate });
        return { status: 'valid' as const };
      }
      const diffMs = expTime - now.getTime();
      const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
      if (diffDays < 0) return { status: 'expired' as const };
      return { status: 'valid' as const };
    };

    const computeLocked = (base: DocBaseName, nameVal: unknown, expiryVal?: string | null): boolean => {
      // Photo de profil chasseur et pièces optionnelles restent toujours modifiables
      if (base === 'hunter_photo' || base === 'moral_certificate') {
        return false;
      }
      if (hasPendingRequest) {
        return true;
      }
      if (hasActivePermit && Boolean(nameVal)) {
        if (expiryVal) {
          const expDate = new Date(expiryVal);
          if (!Number.isNaN(expDate.getTime()) && expDate < now) {
            return false;
          }
        }
        return true;
      }
      return false;
    };

    const map: Record<string, any> = {
      idCardDocument: (() => {
        const isPresent = present('id_card_present');
        const expiry = row?.id_card_expiry_date ?? null;
        const computed = computeStatus(isPresent, expiry);
        return isPresent
          ? {
              type: 'idCardDocument',
              present: true,
              mime: row?.id_card_mime,
              name: row?.id_card_name,
              expiryDate: expiry,
              status: computed.status,
              locked: computeLocked('id_card', row?.id_card_name, expiry),
            }
          : { type: 'idCardDocument', present: false, status: 'missing' };
      })(),
      weaponPermit: (() => {
        const isPresent = present('weapon_permit_present');
        const expiry = row?.weapon_permit_expiry_date ?? null;
        const computed = computeStatus(isPresent, expiry);
        return isPresent
          ? {
              type: 'weaponPermit',
              present: true,
              mime: row?.weapon_permit_mime,
              name: row?.weapon_permit_name,
              expiryDate: expiry,
              status: computed.status,
              locked: computeLocked('weapon_permit', row?.weapon_permit_name, expiry),
            }
          : { type: 'weaponPermit', present: false, status: 'missing' };
      })(),
      hunterPhoto: present('hunter_photo_present')
        ? {
            type: 'hunterPhoto',
            present: true,
            mime: row?.hunter_photo_mime,
            name: row?.hunter_photo_name,
            locked: false,
          }
        : null,
      treasuryStamp: (() => {
        const isPresent = present('treasury_stamp_present');
        const expiry = row?.treasury_stamp_expiry_date ?? null;
        const computed = computeStatus(isPresent, expiry);
        return isPresent
          ? {
              type: 'treasuryStamp',
              present: true,
              mime: row?.treasury_stamp_mime,
              name: row?.treasury_stamp_name,
              expiryDate: expiry,
              status: computed.status,
              locked: computeLocked('treasury_stamp', row?.treasury_stamp_name, expiry),
            }
          : { type: 'treasuryStamp', present: false, status: 'missing' };
      })(),
      weaponReceipt: (() => {
        const isPresent = present('weapon_receipt_present');
        const expiry = row?.weapon_receipt_expiry_date ?? null;
        const computed = computeStatus(isPresent, expiry);
        return isPresent
          ? {
              type: 'weaponReceipt',
              present: true,
              mime: row?.weapon_receipt_mime,
              name: row?.weapon_receipt_name,
              expiryDate: expiry,
              status: computed.status,
              locked: computeLocked('weapon_receipt', row?.weapon_receipt_name, expiry),
            }
          : { type: 'weaponReceipt', present: false, status: 'missing' };
      })(),
      insurance: (() => {
        const isPresent = present('insurance_present');
        const expiry = row?.insurance_expiry_date ?? null;
        const computed = computeStatus(isPresent, expiry);
        return isPresent
          ? {
              type: 'insurance',
              present: true,
              mime: row?.insurance_mime,
              name: row?.insurance_name,
              expiryDate: expiry,
              status: computed.status,
              locked: computeLocked('insurance', row?.insurance_name, expiry),
            }
          : { type: 'insurance', present: false, status: 'missing' };
      })(),
      moralCertificate: present('moral_certificate_present')
        ? {
            type: 'moralCertificate',
            present: true,
            mime: row?.moral_certificate_mime,
            name: row?.moral_certificate_name,
            locked: false,
          }
        : null,
    };

    const result = types.map(t => map[t.code] ?? { type: t.code, present: false });
    return res.json({ updatedAt: row?.updated_at ?? null, items: result });
  } catch (error) {
    console.error('Error reading attachments status:', error);
    return res.status(500).json({ message: 'Erreur lors de la lecture du statut des pièces jointes' });
  }
};


