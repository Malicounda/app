import { sql } from 'drizzle-orm';
import { db } from '../db.js';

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
    const userSockets: Map<number, string[]> | undefined = app?.userSockets;
    if (!io || !userSockets) return 0;
    const sockets = userSockets.get(uid) || [];
    if (sockets.length === 0) return 0;
    for (const sid of sockets) {
      io.to(sid).emit(event, payload);
    }
    return sockets.length;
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
    action: 'created' | 'approved' | 'rejected' | 'deleted';
    activityId?: number | null;
  }
): Promise<void> {
  try {
    if (!app?.io || !app?.userSockets) return;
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
    }

    if (params.guideId && Number.isFinite(Number(params.guideId))) {
      try {
        const gRows: any = await db.execute(
          sql`SELECT user_id FROM hunting_guides WHERE id = ${Number(params.guideId)} LIMIT 1` as any
        );
        const rows = Array.isArray(gRows) ? gRows : gRows?.rows || [];
        if (rows[0]?.user_id) targetUserIds.add(Number(rows[0].user_id));
      } catch {}
    }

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
