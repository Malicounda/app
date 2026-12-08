/**
 * Utilitaire léger de capture GPS rapide partagé (Carnet de Chasse & Alertes).
 * - Conserve le dernier fix valide en mémoire de session (affichage 0 ms au changement d'onglet).
 * - Pré-chauffe via watchPosition non bloquant.
 * - Capture rapide : retourne le premier fix réseau/GPS en ~200-1500 ms tout en affinant en haute précision.
 */

export interface FastGpsFix {
  lat: number;
  lon: number;
  coords: string;
  accuracy: number | null;
  capturedAt: number;
  approximate: boolean;
}

export const FAST_GPS_MAX_AGE_MS = 2 * 60 * 1000; // 2 min
export const FAST_GPS_APPROX_AGE_MS = 60 * 1000; // 1 min
export const FAST_GPS_APPROX_ACCURACY_M = 80; // > 80m = approximatif

let sharedLastGpsFix: FastGpsFix | null = null;

export function buildGpsFixFromPosition(position: GeolocationPosition): FastGpsFix {
  const lat = position.coords.latitude;
  const lon = position.coords.longitude;
  const accuracy = Number.isFinite(position.coords.accuracy)
    ? Math.round(position.coords.accuracy)
    : null;
  const capturedAt =
    Number.isFinite(position.timestamp) && position.timestamp > 0
      ? position.timestamp
      : Date.now();
  const ageMs = Math.max(0, Date.now() - capturedAt);
  const approximate =
    (accuracy !== null && accuracy > FAST_GPS_APPROX_ACCURACY_M) ||
    ageMs > FAST_GPS_APPROX_AGE_MS;

  const fix: FastGpsFix = {
    lat,
    lon,
    coords: `${lat.toFixed(6)}, ${lon.toFixed(6)}`,
    accuracy,
    capturedAt,
    approximate,
  };
  sharedLastGpsFix = fix;
  return fix;
}

export function setSharedLastGpsFix(fix: FastGpsFix): void {
  sharedLastGpsFix = fix;
}

export function getSharedLastGpsFix(maxAgeMs: number = FAST_GPS_MAX_AGE_MS): FastGpsFix | null {
  if (!sharedLastGpsFix) return null;
  const ageMs = Math.max(0, Date.now() - sharedLastGpsFix.capturedAt);
  if (ageMs > maxAgeMs) return null;
  return {
    ...sharedLastGpsFix,
    approximate:
      (sharedLastGpsFix.accuracy !== null &&
        sharedLastGpsFix.accuracy > FAST_GPS_APPROX_ACCURACY_M) ||
      ageMs > FAST_GPS_APPROX_AGE_MS,
  };
}

export function getAnySharedLastGpsFix(): FastGpsFix | null {
  if (!sharedLastGpsFix) return null;
  const ageMs = Math.max(0, Date.now() - sharedLastGpsFix.capturedAt);
  return {
    ...sharedLastGpsFix,
    approximate:
      (sharedLastGpsFix.accuracy !== null &&
        sharedLastGpsFix.accuracy > FAST_GPS_APPROX_ACCURACY_M) ||
      ageMs > FAST_GPS_APPROX_AGE_MS,
  };
}

/**
 * Démarre un pré-chauffage GPS non bloquant (style Carnet de Chasse).
 * Retourne une fonction de nettoyage à appeler au unmount.
 */
export function startGpsWarmup(onFix: (fix: FastGpsFix) => void): () => void {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return () => {};
  }
  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      onFix(buildGpsFixFromPosition(pos));
    },
    () => {
      // Silencieux en arrière-plan
    },
    {
      enableHighAccuracy: true,
      maximumAge: FAST_GPS_MAX_AGE_MS,
      timeout: 10000,
    }
  );
  return () => {
    try {
      navigator.geolocation.clearWatch(watchId);
    } catch {
      // ignore
    }
  };
}

export interface FastCaptureResult {
  fix: FastGpsFix | null;
  permissionDenied: boolean;
}

/**
 * Capture ultra-rapide en 2 temps (non bloquante) :
 * 1) Si un fix récent existe (< 2 min) et !forceFresh -> retour immédiat + affinage silencieux.
 * 2) Sinon : lance en parallèle un fix rapide (basse précision, 2.5s) ET un fix haute précision (8s),
 *    résout dès le premier fix reçu, et notifie `onRefined` si la haute précision arrive ensuite.
 */
export async function captureFastGps(options?: {
  forceFresh?: boolean;
  onRefined?: (fix: FastGpsFix) => void;
}): Promise<FastCaptureResult> {
  const forceFresh = Boolean(options?.forceFresh);
  const onRefined = options?.onRefined;

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return { fix: null, permissionDenied: false };
  }

  if (!forceFresh) {
    const cached = getSharedLastGpsFix(FAST_GPS_MAX_AGE_MS);
    if (cached) {
      // Rafraîchissement silencieux haute précision en arrière-plan
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const refined = buildGpsFixFromPosition(pos);
          onRefined?.(refined);
        },
        () => {},
        { enableHighAccuracy: true, timeout: 6000, maximumAge: 15_000 }
      );
      return { fix: cached, permissionDenied: false };
    }
  }

  return new Promise<FastCaptureResult>((resolve) => {
    let settled = false;
    let denied = false;
    let remaining = forceFresh ? 1 : 2;

    const finish = (fix: FastGpsFix | null) => {
      if (settled) return;
      settled = true;
      resolve({ fix, permissionDenied: denied });
    };

    const handleError = (err: GeolocationPositionError) => {
      if (err && err.code === err.PERMISSION_DENIED) {
        denied = true;
        finish(null);
        return;
      }
      remaining -= 1;
      if (remaining <= 0) {
        // Repli sur le dernier point connu (même > 2 min) plutôt que de bloquer l'utilisateur
        const fallback = !forceFresh ? getAnySharedLastGpsFix() : null;
        finish(fallback);
      }
    };

    // Voie rapide (réseau / Wi-Fi / cache OS récent : ~200-800 ms sur Android)
    if (!forceFresh) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const fix = buildGpsFixFromPosition(pos);
          if (!settled) {
            finish(fix);
          }
        },
        handleError,
        { enableHighAccuracy: false, timeout: 2500, maximumAge: FAST_GPS_MAX_AGE_MS }
      );
    }

    // Voie haute précision (GPS matériel : affine si la voie rapide a déjà répondu)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const fix = buildGpsFixFromPosition(pos);
        if (!settled) {
          finish(fix);
        } else {
          onRefined?.(fix);
        }
      },
      handleError,
      { enableHighAccuracy: true, timeout: forceFresh ? 8000 : 7000, maximumAge: forceFresh ? 0 : 15_000 }
    );
  });
}
