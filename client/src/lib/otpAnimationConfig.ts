import { apiRequest } from '@/lib/queryClient';
import {
  CITES_OTP_ANIMATION_IDS,
  DEFAULT_OTP_DIALOG_DESIGN_CONFIG,
  sanitizeOtpDialogDesignConfig,
  type CitesOtpAnimationStyle,
  type OtpDialogDesignConfig,
} from '@shared/cites';

const CHASSE_OTP_ANIMATION_CACHE_KEY = 'scodi_chasse_otp_animation_v1';
const CHASSE_OTP_DESIGN_CACHE_KEY = 'scodi_chasse_otp_design_v2';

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

export function readCachedChasseOtpDesignConfig(): OtpDialogDesignConfig {
  if (typeof window === 'undefined') return DEFAULT_OTP_DIALOG_DESIGN_CONFIG;
  try {
    const fallbackStyle = readCachedChasseOtpAnimationStyle();
    const raw = localStorage.getItem(CHASSE_OTP_DESIGN_CACHE_KEY);
    if (!raw) {
      return { ...DEFAULT_OTP_DIALOG_DESIGN_CONFIG, style: fallbackStyle };
    }
    return sanitizeOtpDialogDesignConfig(JSON.parse(raw), fallbackStyle);
  } catch {
    return { ...DEFAULT_OTP_DIALOG_DESIGN_CONFIG, style: readCachedChasseOtpAnimationStyle() };
  }
}

export function writeCachedChasseOtpDesignConfig(config: OtpDialogDesignConfig): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = sanitizeOtpDialogDesignConfig(config, config.style);
    localStorage.setItem(CHASSE_OTP_ANIMATION_CACHE_KEY, clean.style);
    localStorage.setItem(CHASSE_OTP_DESIGN_CACHE_KEY, JSON.stringify(clean));
  } catch {
    // QuotaExceededError si gros fichier : sauver au moins la config sans la galerie
    try {
      const lite = { ...config, customAssets: [] };
      localStorage.setItem(CHASSE_OTP_ANIMATION_CACHE_KEY, config.style);
      localStorage.setItem(CHASSE_OTP_DESIGN_CACHE_KEY, JSON.stringify(lite));
    } catch {
      // ignore
    }
  }
}

export async function fetchChasseOtpDesignConfig(): Promise<OtpDialogDesignConfig> {
  try {
    const res = await apiRequest<{
      otpAnimationStyle?: string;
      designConfig?: Partial<OtpDialogDesignConfig>;
    }>({
      url: '/api/settings/public/otp-animation',
      method: 'GET',
      silent: true,
    });
    const style = normalizeStyle(res?.otpAnimationStyle ?? res?.designConfig?.style);
    const config = sanitizeOtpDialogDesignConfig(res?.designConfig ?? { style }, style);
    writeCachedChasseOtpDesignConfig(config);
    return config;
  } catch {
    return readCachedChasseOtpDesignConfig();
  }
}

export async function fetchChasseOtpAnimationStyle(): Promise<CitesOtpAnimationStyle> {
  const cfg = await fetchChasseOtpDesignConfig();
  return cfg.style;
}
