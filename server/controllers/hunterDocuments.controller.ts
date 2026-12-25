import { Request, Response } from 'express';
import { db } from '../db.js';
import { sql } from 'drizzle-orm';
import { hunterDocuments } from '../../shared/schema.js';
import { decodeStoredBinary } from '../lib/binaryData.js';

const STAFF_ROLES = new Set([
  'admin', 'super_admin', 'superadmin', 'agent', 'sub_agent', 'sector_agent',
  'agent_secteur', 'regional_agent', 'departmental_agent', 'agent_regional',
  'agent_departemental', 'brigade', 'triage', 'poste_control', 'sous_secteur',
]);
const SAFE_INLINE_DOC_MIME = /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/i;

async function canAccessHunterDocuments(req: Request, targetHunterId: number, readOnly = false): Promise<boolean> {
  const requester: any = (req as any).user || (req as any).session?.user;
  if (!requester?.id) return false;
  if (requester.isSuperAdmin === true) return true;
  const roleNorm = String(requester.role || '').trim().toLowerCase().replace(/[-\s]+/g, '_');
  if (STAFF_ROLES.has(roleNorm)) return true;

  const reqUserId = Number(requester.id);
  let reqHunterId = Number(requester.hunterId || requester.hunter_id || 0);
  if (!reqHunterId && Number.isInteger(reqUserId) && reqUserId > 0) {
    try {
      const uRows: any = await db.execute(sql`SELECT hunter_id FROM users WHERE id = ${reqUserId} LIMIT 1` as any);
      reqHunterId = Number((Array.isArray(uRows) ? uRows[0] : uRows?.rows?.[0])?.hunter_id || 0);
    } catch {}
  }
  if (reqHunterId > 0 && reqHunterId === targetHunterId) return true;

  if (readOnly && roleNorm === 'hunting_guide') {
    try {
      const assocRows: any = await db.execute(sql`
        SELECT 1 FROM guide_hunter_associations gha
        INNER JOIN hunting_guides hg ON hg.id = gha.guide_id
        WHERE hg.user_id = ${reqUserId} AND gha.hunter_id = ${targetHunterId}
        LIMIT 1
      ` as any);
      const list = Array.isArray(assocRows) ? assocRows : (assocRows?.rows ?? []);
      if (list.length > 0) return true;
    } catch {}
  }
  return false;
}

export const uploadHunterDocument = async (req: Request, res: Response) => {
  try {
    const { hunterId } = req.params;
    const { documentType } = req.body as { documentType?: string };
    const file = (req as any).file as Express.Multer.File | undefined;

    if (!file) {
      return res.status(400).json({ message: 'Aucun fichier fourni' });
    }
    if (!documentType) {
      return res.status(400).json({ message: 'Type de document invalide' });
    }

    const hunterIdNum = Number(hunterId);
    if (!Number.isInteger(hunterIdNum) || hunterIdNum <= 0) {
      return res.status(400).json({ message: 'ID du chasseur invalide' });
    }
    if (!(await canAccessHunterDocuments(req, hunterIdNum))) {
      return res.status(403).json({ message: 'Accès refusé aux documents de ce chasseur' });
    }

    // VÉRIFICATION DU GARDE-FOU
    const lockCheck = await import('../storage.js').then(m => m.storage.isHunterDocumentLocked(hunterIdNum, documentType));
    if (lockCheck.locked) {
      return res.status(403).json({ message: lockCheck.reason || 'Modification impossible : Vos documents sont liés à une demande en cours ou à un permis valide.' });
    }

    // Upsert logic: Si un document existe déjà pour ce hunterId et ce documentType, on le met à jour
    const existingResult = await db.execute(sql`
      SELECT id FROM hunter_documents 
      WHERE hunter_id = ${hunterIdNum} AND document_type = ${documentType}
      LIMIT 1
    `);
    const existing = Array.isArray(existingResult) ? existingResult[0] : (existingResult as any)?.rows?.[0];

    let result;
    const originalName = file.originalname || '';
    const fileDataEncoded = file.buffer.toString('base64');

    if (existing && existing.id) {
      // Update
      const query = sql`
        UPDATE hunter_documents
        SET file_data = ${fileDataEncoded},
            file_mime = ${file.mimetype},
            file_name = ${originalName},
            updated_at = NOW()
        WHERE id = ${existing.id}
        RETURNING *
      `;
      const updateResult = await db.execute(query as any);
      result = Array.isArray(updateResult) ? updateResult[0] : (updateResult as any)?.rows?.[0] || (updateResult as any)[0];
    } else {
      // Insert
      const query = sql`
        INSERT INTO hunter_documents (hunter_id, document_type, file_data, file_mime, file_name, created_at, updated_at)
        VALUES (${hunterIdNum}, ${documentType}, ${fileDataEncoded}, ${file.mimetype}, ${originalName}, NOW(), NOW())
        RETURNING *
      `;
      const insertResult = await db.execute(query as any);
      result = Array.isArray(insertResult) ? insertResult[0] : (insertResult as any)?.rows?.[0] || (insertResult as any)[0];
    }

    // On retire le file_data avant de le renvoyer au frontend pour des raisons de performance
    if (result) {
      delete result.file_data;
    }

    return res.status(201).json({ message: 'Document enregistré', document: result });
  } catch (error) {
    console.error('Error uploading hunter document:', error);
    return res.status(500).json({ message: "Erreur lors de l'upload du document" });
  }
};

export const downloadHunterDocument = async (req: Request, res: Response) => {
  try {
    const { hunterId, documentType } = req.params as { hunterId: string; documentType: string };
    
    if (!documentType) {
      return res.status(400).json({ message: 'Type de document invalide' });
    }
    const hunterIdNum = Number(hunterId);
    if (!Number.isInteger(hunterIdNum) || hunterIdNum <= 0) {
      return res.status(400).json({ message: 'ID du chasseur invalide' });
    }
    if (!(await canAccessHunterDocuments(req, hunterIdNum, true))) {
      return res.status(403).json({ message: 'Accès refusé à ce document chasseur' });
    }

    const query = sql`
      SELECT file_data, file_mime, file_name 
      FROM hunter_documents 
      WHERE hunter_id = ${hunterIdNum} AND document_type = ${documentType} 
      LIMIT 1
    `;
    const list = await db.execute(query as any);
    const record: any = Array.isArray(list) ? list[0] : (list as any)?.rows?.[0] || (list as any)[0];

    if (!record || !record.file_data) {
      return res.status(404).json({ message: 'Document introuvable' });
    }

    const binary = decodeStoredBinary(record.file_data);
    if (!binary) {
      return res.status(404).json({ message: 'Document introuvable' });
    }

    const inline = String(req.query.inline ?? '').toLowerCase();
    const rawMime = record.file_mime ? String(record.file_mime).trim() : 'application/octet-stream';
    const isSafeInline = SAFE_INLINE_DOC_MIME.test(rawMime);
    res.setHeader('Content-Type', isSafeInline ? rawMime : 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Content-Length', String(binary.length));
    const safeName = String(record.file_name ?? 'document').replace(/["\r\n\\]/g, '_');
    const disposition = (inline === '1' || inline === 'true') && isSafeInline ? 'inline' : 'attachment';
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);
    return res.end(binary);
  } catch (error) {
    console.error('Error downloading hunter document:', error);
    return res.status(500).json({ message: 'Erreur lors du téléchargement du document' });
  }
};

export const deleteHunterDocument = async (req: Request, res: Response) => {
  try {
    const { hunterId, documentType } = req.params as { hunterId: string; documentType: string };
    
    if (!documentType) {
      return res.status(400).json({ message: 'Type de document invalide' });
    }
    const hunterIdNum = Number(hunterId);
    if (!Number.isInteger(hunterIdNum) || hunterIdNum <= 0) {
      return res.status(400).json({ message: 'ID du chasseur invalide' });
    }
    if (!(await canAccessHunterDocuments(req, hunterIdNum))) {
      return res.status(403).json({ message: 'Accès refusé aux documents de ce chasseur' });
    }

    // VÉRIFICATION DU GARDE-FOU
    const lockCheck = await import('../storage.js').then(m => m.storage.isHunterDocumentLocked(hunterIdNum, documentType));
    if (lockCheck.locked) {
      return res.status(403).json({ message: lockCheck.reason || 'Suppression impossible : Vos documents sont liés à une demande en cours ou à un permis valide.' });
    }

    const query = sql`
      DELETE FROM hunter_documents
      WHERE hunter_id = ${hunterIdNum} AND document_type = ${documentType}
      RETURNING *
    `;
    const result = await db.execute(query as any);
    const deleted = Array.isArray(result) ? result[0] : (result as any)?.rows?.[0] || (result as any)[0];

    return res.status(200).json({ message: 'Document supprimé', document: deleted ? { id: deleted.id } : null });
  } catch (error) {
    console.error('Error deleting hunter document:', error);
    return res.status(500).json({ message: 'Erreur lors de la suppression du document' });
  }
};

export const getHunterDocumentsStatus = async (req: Request, res: Response) => {
  try {
    const { hunterId } = req.params as { hunterId: string };
    const hunterIdNum = Number(hunterId);
    if (!Number.isInteger(hunterIdNum) || hunterIdNum <= 0) {
      return res.status(400).json({ message: 'ID du chasseur invalide' });
    }
    if (!(await canAccessHunterDocuments(req, hunterIdNum, true))) {
      return res.status(403).json({ message: 'Accès refusé au statut des documents de ce chasseur' });
    }

    const query = sql`
      SELECT id, document_type, file_mime, file_name, updated_at 
      FROM hunter_documents 
      WHERE hunter_id = ${hunterIdNum}
    `;
    const rows = await db.execute(query as any);
    const docs = Array.isArray(rows) ? rows : (rows as any)?.rows || [];

    const items = await Promise.all(docs.map(async (doc: any) => {
      const storage = await import('../storage.js').then(m => m.storage);
      const lock = await storage.isHunterDocumentLocked(hunterIdNum, doc.document_type);
      
      return {
        type: doc.document_type,
        present: true,
        mime: doc.file_mime,
        name: doc.file_name,
        status: 'valid', // Generic for now, as hunter_documents doesn't have expiry dates yet
        locked: lock.locked
      };
    }));

    return res.json({ items });
  } catch (error) {
    console.error('Error reading hunter documents status:', error);
    return res.status(500).json({ message: 'Erreur lors de la lecture du statut des documents' });
  }
};
