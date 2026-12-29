import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { getUserSocketRoom } from './socketAuth.js';

export function emitSocketEventToUser(
  app: any,
  userId: number | null | undefined,
  event: string,
  payload: Record<string, any>
): number {
  try {
    const uid = Number(userId);
    if (!Number.isFinite(uid) || uid <= 0) return 0;
    const io = app?.io;
    if (!io || typeof io.to !== 'function') return 0;

    const userSockets: Map<number, string[]> | undefined = app?.userSockets;
    const localSockets = userSockets?.get(uid) || [];
    const useDistributedRooms =
      Boolean(app?.socketDistributed) ||
      typeof io.of === 'function' ||
      Boolean(io.sockets?.adapter);

    if (useDistributedRooms) {
      // En mode Socket.IO réel (mono ou multi-instances avec @socket.io/redis-adapter),
      // émettre sur la room canonique `user:<id>` atteint tous les sockets sur toutes les instances.
      io.to(getUserSocketRoom(uid)).emit(event, payload);
      return Math.max(1, localSockets.length);
    }

    // Rétrocompatibilité avec les mocks unitaires légers basés uniquement sur userSockets
    if (localSockets.length === 0) return 0;
    for (const sid of localSockets) {
      io.to(sid).emit(event, payload);
    }
    return localSockets.length;
  } catch {
    return 0;
  }
}

export async function emitCarnetUpdated(
  app: any,
  params: {
    userId?: number | null;
    hunterId?: number | null;
    guideId?: number | null;
    action: 'created' | 'updated' | 'approved' | 'rejected' | 'deleted';
    activityId?: number | null;
  }
): Promise<void> {
  try {
    if (!app?.io) return;
    const targetUserIds = new Set<number>();
    if (params.userId && Number.isFinite(Number(params.userId))) {
      targetUserIds.add(Number(params.userId));
    }

    if (params.hunterId && Number.isFinite(Number(params.hunterId))) {
      try {
        const hRows: any = await db.execute(
          sql`SELECT id FROM users WHERE hunter_id = ${Number(params.hunterId)} LIMIT 1` as any
        );
        const rows = Array.isArray(hRows) ? hRows : hRows?.rows || [];
        if (rows[0]?.id) targetUserIds.add(Number(rows[0].id));
      } catch {}
      // Notifier également les guides activement associés à ce chasseur (ex: émission de permis, prélèvement)
      try {
        const gAssocRows: any = await db.execute(sql`
          SELECT hg.user_id
          FROM guide_hunter_associations gha
          INNER JOIN hunting_guides hg ON hg.id = gha.guide_id
          WHERE gha.hunter_id = ${Number(params.hunterId)}
            AND gha.is_active = TRUE
            AND hg.user_id IS NOT NULL
        ` as any);
        const rows = Array.isArray(gAssocRows) ? gAssocRows : gAssocRows?.rows || [];
        for (const r of rows) {
          if (r?.user_id) targetUserIds.add(Number(r.user_id));
        }
      } catch {}
    }

    if (params.guideId && Number.isFinite(Number(params.guideId))) {
      try {
        const gRows: any = await db.execute(
          sql`SELECT user_id FROM hunting_guides WHERE id = ${Number(params.guideId)} OR user_id = ${Number(params.guideId)}` as any
        );
        const rows = Array.isArray(gRows) ? gRows : gRows?.rows || [];
        for (const r of rows) {
          if (r?.user_id) targetUserIds.add(Number(r.user_id));
        }
      } catch {}
    }

    // Notifier également les administrateurs, SuperAdmin et agents actifs pour rafraîchir
    // en temps réel le tableau Prélèvements des Chasseurs dès réception d'un prélèvement ou d'un résultat IA.
    try {
      const staffRows: any = await db.execute(sql`
        SELECT id
        FROM users
        WHERE COALESCE(is_active, TRUE) = TRUE
          AND (
            COALESCE(is_super_admin, FALSE) = TRUE
            OR LOWER(COALESCE(role, '')) IN (
              'admin', 'superadmin', 'super_admin',
              'agent', 'sub-agent', 'regional_agent', 'sector_agent', 'sector-agent'
            )
          )
      ` as any);
      const rows = Array.isArray(staffRows) ? staffRows : staffRows?.rows || [];
      for (const r of rows) {
        if (r?.id) targetUserIds.add(Number(r.id));
      }
    } catch {}

    const payload = {
      action: params.action,
      activityId: params.activityId ?? null,
      hunterId: params.hunterId ?? null,
      guideId: params.guideId ?? null,
      timestamp: Date.now(),
    };

    targetUserIds.forEach((uid) => {
      emitSocketEventToUser(app, uid, 'carnet:updated', payload);
    });
  } catch {}
}
