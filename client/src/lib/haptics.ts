import { Haptics, ImpactStyle, NotificationType } from "@capacitor/haptics";
import { isCapacitorNative } from "@/utils/environment";

/**
 * Matrice Haptics stricte pour les APK mobiles SCODI (Règle n°22).
 * Aucun retour haptique sur Web/Desktop, ni sur le défilement, le survol ou la navigation simple.
 */
export function hapticScanSuccess(): void {
  if (!isCapacitorNative()) return;
  void Haptics.notification({ type: NotificationType.Success }).catch(() => {});
}

export function hapticScanError(): void {
  if (!isCapacitorNative()) return;
  void Haptics.notification({ type: NotificationType.Error }).catch(() => {});
}

export function hapticSaveLight(): void {
  if (!isCapacitorNative()) return;
  void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
}

export function hapticSensitiveMedium(): void {
  if (!isCapacitorNative()) return;
  void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
}
