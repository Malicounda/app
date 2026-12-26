import { authenticatedFetch } from '@/lib/authenticatedFetch';
import { resolveApiUrl } from '@/utils/environment';

/** URL API authentifiée pour télécharger / prévisualiser une pièce jointe message. */
export function buildMessageAttachmentUrl(
  messageId: number,
  options?: { isGroup?: boolean; download?: boolean }
): string {
  const segment = options?.isGroup
    ? `/api/messages/group/${messageId}/attachment`
    : `/api/messages/${messageId}/attachment`;
  let url = resolveApiUrl(segment);
  if (options?.download) {
    url += url.includes('?') ? '&download=1' : '?download=1';
  }
  return url;
}

function isNativeApkRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const isCapacitor = Boolean((window as any).Capacitor?.isNativePlatform?.());
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isCustomApk = /AlerteAPK|ChasseAPK|CitesAPK|ReboisementAPK/i.test(ua);
  return isCapacitor || isCustomApk;
}

/**
 * Enregistre / télécharge une pièce jointe message sur téléphone (APK), Web et Desktop
 * sans jamais exposer de JWT dans l'URL :
 * - APK : jeton serveur opaque 120s ouvert dans le gestionnaire système (puis repli partage natif)
 * - Web / Desktop : téléchargement blob authentifié
 */
export async function downloadMessageAttachment(params: {
  messageId: number;
  isGroup?: boolean;
  filename?: string | null;
  mime?: string | null;
}): Promise<'downloaded' | 'shared'> {
  const { messageId, isGroup = false, filename, mime } = params;
  const safeName = (filename || 'fichier').trim() || 'fichier';

  if (isNativeApkRuntime()) {
    // 1. Jeton opaque serveur 120s -> DownloadManager Android (image visible dans Téléchargements / Galerie)
    try {
      const ticketRes = await authenticatedFetch('/api/messages/attachment-ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId, isGroup }),
      });
      if (ticketRes.ok) {
        const data = (await ticketRes.json()) as { ticketUrl?: string };
        if (data?.ticketUrl) {
          const fullUrl = resolveApiUrl(data.ticketUrl);
          const opened = window.open(fullUrl, '_system', 'noopener,noreferrer');
          if (!opened) {
            const a = document.createElement('a');
            a.href = fullUrl;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            a.remove();
          }
          return 'downloaded';
        }
      }
    } catch {
      // Repli vers partage natif ci-dessous
    }

    // 2. Repli : partage / enregistrement natif Android (Galerie / Photos)
    const downloadUrl = buildMessageAttachmentUrl(messageId, { isGroup, download: true });
    const res = await authenticatedFetch(downloadUrl);
    if (!res.ok) throw new Error('Téléchargement impossible.');
    const blob = await res.blob();
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      const file = new File([blob], safeName, { type: mime || blob.type || 'application/octet-stream' });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({ title: safeName, files: [file] });
        return 'shared';
      }
    }
    throw new Error('Enregistrement impossible sur cet appareil.');
  }

  // Web / Desktop Electron
  const downloadUrl = buildMessageAttachmentUrl(messageId, { isGroup, download: true });
  const res = await authenticatedFetch(downloadUrl);
  if (!res.ok) throw new Error('Téléchargement impossible.');
  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = safeName;
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  }
  return 'downloaded';
}
