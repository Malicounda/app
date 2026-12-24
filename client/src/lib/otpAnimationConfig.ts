import { apiRequest } from '@/lib/queryClient';
import { CITES_OTP_ANIMATION_IDS, type CitesOtpAnimationStyle } from '@shared/cites';

const CHASSE_OTP_ANIMATION_CACHE_KEY = 'scodi_chasse_otp_animation_v1';

function normalizeStyle(raw: unknown): CitesOtpAnimationStyle {
  const val = String(raw || '').trim();
  return (CITES_OTP_ANIMATION_IDS as readonly string[]).includes(val)
    ? (val as CitesOtpAnimationStyle)
    : 'petals';
}

export function readCachedChasseOtpAnimationStyle(): CitesOtpAnimationStyle {
  if (typeof window === 'undefined') return 'petals';
  try {
    return normalizeStyle(localStorage.getItem(CHASSE_OTP_ANIMATION_CACHE_KEY));
  } catch {
    return 'petals';
  }
}

export function writeCachedChasseOtpAnimationStyle(style: CitesOtpAnimationStyle): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(CHASSE_OTP_ANIMATION_CACHE_KEY, normalizeStyle(style));
  } catch {
    // ignore
  }
}

export async function fetchChasseOtpAnimationStyle(): Promise<CitesOtpAnimationStyle> {
  try {
    const res = await apiRequest<{ otpAnimationStyle?: string }>({
      url: '/api/settings/public/otp-animation',
      method: 'GET',
      silent: true,
    });
    const style = normalizeStyle(res?.otpAnimationStyle);
    writeCachedChasseOtpAnimationStyle(style);
    return style;
  } catch {
    return readCachedChasseOtpAnimationStyle();
  }
}
