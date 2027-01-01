import {
  DEFAULT_OTP_DIALOG_DESIGN_CONFIG,
  type CitesOtpAnimationStyle,
  type OtpAnimationSpeed,
  type OtpCustomAsset,
  type OtpDialogDesignConfig,
  type OtpDigitBoxStyle,
  type OtpHeaderIconMode,
} from '@shared/cites';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Check, ShieldCheck } from 'lucide-react';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';

export type CitesOtpViewState = 'input' | 'checking' | 'error' | 'verified';

function speedMultiplier(speed: OtpAnimationSpeed | undefined): number {
  if (speed === 'slow') return 1.5;
  if (speed === 'fast') return 0.62;
  return 1;
}

function lottieSpeedValue(speed: OtpAnimationSpeed | undefined): number {
  if (speed === 'slow') return 0.65;
  if (speed === 'fast') return 1.55;
  return 1;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(15, 118, 110, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (![r, g, b].every(Number.isFinite)) return `rgba(15, 118, 110, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Lecteur léger d'animation importée (Lottie JSON chargé à la demande ou image WebP / GIF / SVG animé) */
export function OtpCustomAssetPlayer({
  asset,
  size = 'md',
  speed = 'normal',
}: {
  asset: OtpCustomAsset;
  size?: 'sm' | 'md';
  speed?: OtpAnimationSpeed;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dim = size === 'sm' ? 'w-12 h-12' : 'w-24 h-24';

  useEffect(() => {
    if (asset.kind !== 'lottie' || !asset.lottieJson) return;
    const host = containerRef.current;
    if (!host) return;
    let cancelled = false;
    let animInstance: { destroy: () => void; setSpeed: (v: number) => void } | null = null;

    import('lottie-web/build/player/lottie_light')
      .then((mod) => {
        if (cancelled || !containerRef.current) return;
        const lottie = (mod as any)?.default || mod;
        if (!lottie || typeof lottie.loadAnimation !== 'function') return;
        // Cloner le JSON car lottie-web mute l'objet animationData
        const cloned = JSON.parse(JSON.stringify(asset.lottieJson));
        animInstance = lottie.loadAnimation({
          container: containerRef.current,
          renderer: 'svg',
          loop: true,
          autoplay: true,
          animationData: cloned,
        });
        animInstance?.setSpeed(lottieSpeedValue(speed));
      })
      .catch(() => {
        // Repli silencieux si l'objet Lottie est incomplet
      });

    return () => {
      cancelled = true;
      try {
        animInstance?.destroy();
      } catch {
        // ignore
      }
      if (host) host.innerHTML = '';
    };
  }, [asset.id, asset.kind, asset.lottieJson, speed]);

  if (asset.kind === 'image' && asset.dataUrl) {
    return (
      <div className={`relative mx-auto ${dim} flex items-center justify-center overflow-hidden rounded-xl`}>
        <img
          src={asset.dataUrl}
          alt={asset.name}
          className="w-full h-full object-contain select-none"
          draggable={false}
        />
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`relative mx-auto ${dim} flex items-center justify-center overflow-hidden`}
      aria-label={asset.name}
    />
  );
}

/** Icône d'en-tête OTP configurable (enveloppe colorée, bouclier officiel, image personnalisée ou masquée) */
export function CitesOtpEnvelopeBadge({
  compact = false,
  primaryColor = DEFAULT_OTP_DIALOG_DESIGN_CONFIG.primaryColor,
  accentColor = DEFAULT_OTP_DIALOG_DESIGN_CONFIG.accentColor,
  mode = 'envelope',
  customImageDataUrl = null,
}: {
  compact?: boolean;
  primaryColor?: string;
  accentColor?: string;
  mode?: OtpHeaderIconMode;
  customImageDataUrl?: string | null;
}) {
  const uid = useId().replace(/:/g, '');
  if (mode === 'none') return null;

  if (mode === 'custom-media' && customImageDataUrl) {
    const dim = compact ? 'w-11 h-11' : 'w-14 h-14';
    return (
      <div className={`relative mx-auto ${dim} flex items-center justify-center overflow-hidden rounded-xl`}>
        <img
          src={customImageDataUrl}
          alt="Icône de vérification"
          className="w-full h-full object-contain select-none"
          draggable={false}
        />
      </div>
    );
  }

  if (mode === 'shield') {
    const dim = compact ? 'w-11 h-11' : 'w-14 h-14';
    return (
      <div
        className={`relative mx-auto ${dim} rounded-2xl flex items-center justify-center text-white shadow-sm`}
        style={{
          background: `linear-gradient(135deg, ${accentColor} 0%, ${primaryColor} 100%)`,
        }}
      >
        <ShieldCheck className={compact ? 'w-5 h-5' : 'w-7 h-7'} />
      </div>
    );
  }

  const size = compact ? 'w-12 h-9' : 'w-16 h-12';
  return (
    <div className={`relative mx-auto ${size} flex items-center justify-center`}>
      <svg viewBox="0 0 80 58" className="w-full h-full drop-shadow-sm" aria-hidden="true">
        <defs>
          <linearGradient id={`citesEnvBody-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={accentColor} />
            <stop offset="100%" stopColor={primaryColor} />
          </linearGradient>
          <linearGradient id={`citesEnvFlap-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={accentColor} stopOpacity="0.92" />
            <stop offset="100%" stopColor={primaryColor} stopOpacity="0.98" />
          </linearGradient>
          <linearGradient id={`citesEnvSeal-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={accentColor} />
            <stop offset="100%" stopColor={primaryColor} />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="76" height="54" rx="10" fill={`url(#citesEnvBody-${uid})`} />
        <path d="M4 6 L40 33 L76 6" fill={`url(#citesEnvFlap-${uid})`} opacity="0.92" />
        <path d="M4 54 L28 32 M76 54 L52 32" stroke={primaryColor} strokeWidth="1.5" opacity="0.35" />
        <circle cx="40" cy="30" r="8.5" fill="#ffffff" />
        <circle cx="40" cy="30" r="6" fill={`url(#citesEnvSeal-${uid})`} />
        <path
          d="M36.8 30.2 L39.1 32.5 L43.6 27.8"
          fill="none"
          stroke="#ffffff"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

/** Moteur d'animations de chargement OTP (8 modèles natifs + lecteur d'animation importée Lottie / WebP / GIF / SVG) */
export function CitesOtpLoader({
  style = 'petals',
  size = 'md',
  primaryColor = DEFAULT_OTP_DIALOG_DESIGN_CONFIG.primaryColor,
  accentColor = DEFAULT_OTP_DIALOG_DESIGN_CONFIG.accentColor,
  speed = 'normal',
  customAsset = null,
}: {
  style?: CitesOtpAnimationStyle;
  size?: 'sm' | 'md';
  primaryColor?: string;
  accentColor?: string;
  speed?: OtpAnimationSpeed;
  customAsset?: OtpCustomAsset | null;
}) {
  const uid = useId().replace(/:/g, '');
  const dim = size === 'sm' ? 'w-12 h-12' : 'w-24 h-24';
  const mult = speedMultiplier(speed);

  if (customAsset) {
    return <OtpCustomAssetPlayer asset={customAsset} size={size} speed={speed} />;
  }

  if (style === 'pulse-shield') {
    return (
      <div className={`relative mx-auto ${dim} flex items-center justify-center`}>
        <span
          className="absolute inset-0 rounded-full animate-ping"
          style={{
            backgroundColor: hexToRgba(accentColor, 0.22),
            animationDuration: `${(1.35 * mult).toFixed(2)}s`,
          }}
        />
        <span
          className="absolute inset-2 rounded-full animate-pulse"
          style={{
            backgroundColor: hexToRgba(primaryColor, 0.24),
            animationDuration: `${(1.6 * mult).toFixed(2)}s`,
          }}
        />
        <div
          className={`relative rounded-full text-white shadow-md flex items-center justify-center ${
            size === 'sm' ? 'w-7 h-7' : 'w-14 h-14'
          }`}
          style={{
            background: `linear-gradient(135deg, ${primaryColor} 0%, ${accentColor} 100%)`,
          }}
        >
          <ShieldCheck className={size === 'sm' ? 'w-4 h-4' : 'w-7 h-7'} />
        </div>
      </div>
    );
  }

  if (style === 'orbit-ring') {
    return (
      <div className={`relative mx-auto ${dim} flex items-center justify-center`}>
        <div
          className="absolute inset-1 rounded-full border-[3px] animate-spin"
          style={{
            borderColor: hexToRgba(primaryColor, 0.16),
            borderTopColor: primaryColor,
            borderRightColor: accentColor,
            animationDuration: `${(1.05 * mult).toFixed(2)}s`,
          }}
        />
        <div
          className="absolute inset-3.5 rounded-full border-[2.5px] animate-spin"
          style={{
            borderColor: hexToRgba(accentColor, 0.18),
            borderBottomColor: accentColor,
            animationDirection: 'reverse',
            animationDuration: `${(1.35 * mult).toFixed(2)}s`,
          }}
        />
        <span
          className={`${size === 'sm' ? 'w-2 h-2' : 'w-3 h-3'} rounded-full`}
          style={{ backgroundColor: primaryColor }}
        />
      </div>
    );
  }

  if (style === 'minimal-dots') {
    const dotSize = size === 'sm' ? 'w-2.5 h-2.5' : 'w-4 h-4';
    return (
      <div className={`mx-auto ${size === 'sm' ? 'h-12' : 'h-24'} flex items-center justify-center gap-2.5`}>
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className={`${dotSize} rounded-full`}
            style={{
              background: `linear-gradient(135deg, ${primaryColor} 0%, ${accentColor} 100%)`,
              animation: `cites-otp-dot ${(1.2 * mult).toFixed(2)}s ease-in-out infinite`,
              animationDelay: `${(i * 0.18 * mult).toFixed(2)}s`,
            }}
          />
        ))}
      </div>
    );
  }

  if (style === 'wave-bars') {
    const barW = size === 'sm' ? 'w-1.5' : 'w-2.5';
    const barH = size === 'sm' ? 'h-7' : 'h-14';
    return (
      <div className={`mx-auto ${size === 'sm' ? 'h-12' : 'h-24'} flex items-center justify-center gap-1.5`}>
        {[0, 1, 2, 3, 4].map((i) => (
          <span
            key={i}
            className={`${barW} ${barH} rounded-full`}
            style={{
              background: `linear-gradient(180deg, ${accentColor} 0%, ${primaryColor} 100%)`,
              animation: `cites-otp-wave ${(1.05 * mult).toFixed(2)}s ease-in-out infinite`,
              animationDelay: `${(i * 0.11 * mult).toFixed(2)}s`,
            }}
          />
        ))}
      </div>
    );
  }

  if (style === 'radar-scan') {
    return (
      <div className={`relative mx-auto ${dim} flex items-center justify-center`}>
        <span
          className="absolute inset-0 rounded-full border-2"
          style={{ borderColor: hexToRgba(primaryColor, 0.22) }}
        />
        <span
          className="absolute inset-2.5 rounded-full border"
          style={{ borderColor: hexToRgba(accentColor, 0.28) }}
        />
        <div
          className="absolute inset-0.5 rounded-full animate-spin"
          style={{
            background: `conic-gradient(from 0deg, ${hexToRgba(accentColor, 0.65)} 0deg, ${hexToRgba(accentColor, 0)} 115deg, transparent 360deg)`,
            animationDuration: `${(1.5 * mult).toFixed(2)}s`,
          }}
        />
        <span
          className={`${size === 'sm' ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} relative rounded-full shadow-sm`}
          style={{ backgroundColor: primaryColor }}
        />
      </div>
    );
  }

  if (style === 'progress-arc') {
    return (
      <div className={`relative mx-auto ${dim} flex items-center justify-center`}>
        <svg
          viewBox="0 0 100 100"
          className="w-full h-full animate-spin"
          style={{ animationDuration: `${(0.95 * mult).toFixed(2)}s` }}
          aria-hidden="true"
        >
          <circle
            cx="50"
            cy="50"
            r="38"
            fill="none"
            stroke={hexToRgba(primaryColor, 0.14)}
            strokeWidth="7"
          />
          <circle
            cx="50"
            cy="50"
            r="38"
            fill="none"
            stroke={primaryColor}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray="150 240"
          />
          <circle
            cx="50"
            cy="50"
            r="38"
            fill="none"
            stroke={accentColor}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray="55 240"
          />
        </svg>
      </div>
    );
  }

  if (style === 'morph-squares') {
    const tile = size === 'sm' ? 'w-3.5 h-3.5' : 'w-7 h-7';
    return (
      <div className={`mx-auto ${dim} flex items-center justify-center`}>
        <div className="grid grid-cols-2 gap-1.5">
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className={`${tile} block`}
              style={{
                background: i % 2 === 0 ? primaryColor : accentColor,
                animation: `cites-otp-morph ${(1.35 * mult).toFixed(2)}s ease-in-out infinite`,
                animationDelay: `${(i * 0.16 * mult).toFixed(2)}s`,
              }}
            />
          ))}
        </div>
      </div>
    );
  }

  // Défaut : 'petals' (6 pétales rotatifs)
  const petalAngles = [0, 60, 120, 180, 240, 300];
  return (
    <div className={`relative mx-auto ${dim} flex items-center justify-center`}>
      <svg
        viewBox="0 0 100 100"
        className="w-full h-full animate-spin"
        style={{ animationDuration: `${(1.65 * mult).toFixed(2)}s` }}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={`citesPetalGrad-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={accentColor} />
            <stop offset="100%" stopColor={primaryColor} />
          </linearGradient>
        </defs>
        {petalAngles.map((deg, idx) => (
          <ellipse
            key={deg}
            cx="50"
            cy="22"
            rx="11"
            ry="17"
            fill={`url(#citesPetalGrad-${uid})`}
            opacity={0.45 + idx * 0.1}
            transform={`rotate(${deg} 50 50)`}
          />
        ))}
      </svg>
    </div>
  );
}

/** Sceau ondulé de confirmation */
export function CitesOtpVerifiedSeal({
  size = 'md',
  primaryColor = DEFAULT_OTP_DIALOG_DESIGN_CONFIG.primaryColor,
  accentColor = DEFAULT_OTP_DIALOG_DESIGN_CONFIG.accentColor,
}: {
  size?: 'sm' | 'md';
  primaryColor?: string;
  accentColor?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const dim = size === 'sm' ? 'w-14 h-14' : 'w-24 h-24';
  return (
    <div className={`relative mx-auto ${dim} flex items-center justify-center animate-cites-pop`}>
      <svg viewBox="0 0 100 100" className="w-full h-full drop-shadow-md" aria-hidden="true">
        <defs>
          <linearGradient id={`citesVerifiedGrad-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={accentColor} />
            <stop offset="100%" stopColor={primaryColor} />
          </linearGradient>
        </defs>
        <path
          d="M50 6 C57 6 61 12 68 13 C75 14 82 17 85 24 C88 31 86 38 90 44 C94 50 94 57 89 63 C85 69 86 76 81 81 C76 86 69 85 63 89 C57 94 50 94 44 90 C38 86 31 88 24 85 C17 82 14 75 13 68 C12 61 6 57 6 50 C6 43 12 39 13 32 C14 25 17 18 24 15 C31 12 38 14 44 10 C46 8 48 6 50 6 Z"
          fill={`url(#citesVerifiedGrad-${uid})`}
        />
      </svg>
      <Check
        className={`absolute text-white ${size === 'sm' ? 'w-6 h-6' : 'w-10 h-10'}`}
        strokeWidth={3.2}
      />
    </div>
  );
}

interface CitesOtpVerificationViewProps {
  state: CitesOtpViewState;
  maskedEmail: string;
  animationStyle: CitesOtpAnimationStyle;
  designConfig?: Partial<OtpDialogDesignConfig> | null;
  errorMessage?: string | null;
  resendCooldownSeconds: number;
  resending?: boolean;
  devOtpCode?: string | null;
  verifiedTitle?: string;
  verifiedSubtitle?: string;
  verifiedActionLabel?: string;
  onBack: () => void;
  onSubmitCode: (code: string) => void;
  onResend: () => void;
  onVerifiedAction: () => void;
}

export default function CitesOtpVerificationView({
  state,
  maskedEmail,
  animationStyle,
  designConfig,
  errorMessage,
  resendCooldownSeconds,
  resending = false,
  devOtpCode,
  verifiedTitle,
  verifiedSubtitle,
  verifiedActionLabel = 'Retour à la connexion',
  onBack,
  onSubmitCode,
  onResend,
  onVerifiedAction,
}: CitesOtpVerificationViewProps) {
  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [focusedIdx, setFocusedIdx] = useState<number | null>(null);
  const [shakeKey, setShakeKey] = useState(0);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  const resolvedConfig = useMemo<OtpDialogDesignConfig>(() => {
    const base = {
      ...DEFAULT_OTP_DIALOG_DESIGN_CONFIG,
      ...(designConfig || {}),
    };
    return {
      ...base,
      style: designConfig?.style || animationStyle || 'petals',
      customAssets: Array.isArray(designConfig?.customAssets) ? designConfig.customAssets : [],
    };
  }, [designConfig, animationStyle]);

  const activeCustomAsset = useMemo(() => {
    if (!resolvedConfig.activeCustomAssetId) return null;
    return (
      resolvedConfig.customAssets.find((a) => a.id === resolvedConfig.activeCustomAssetId) || null
    );
  }, [resolvedConfig.activeCustomAssetId, resolvedConfig.customAssets]);

  const resolvedVerifiedTitle =
    verifiedTitle && verifiedTitle !== DEFAULT_OTP_DIALOG_DESIGN_CONFIG.verifiedTitle
      ? verifiedTitle
      : resolvedConfig.verifiedTitle || DEFAULT_OTP_DIALOG_DESIGN_CONFIG.verifiedTitle;
  const resolvedVerifiedSubtitle =
    verifiedSubtitle && verifiedSubtitle !== DEFAULT_OTP_DIALOG_DESIGN_CONFIG.verifiedSubtitle
      ? verifiedSubtitle
      : resolvedConfig.verifiedSubtitle || DEFAULT_OTP_DIALOG_DESIGN_CONFIG.verifiedSubtitle;

  useEffect(() => {
    if (state === 'input') {
      setTimeout(() => inputRefs.current[0]?.focus(), 60);
    }
    if (state === 'error') {
      setShakeKey((k) => k + 1);
      setDigits(['', '', '', '', '', '']);
      setTimeout(() => inputRefs.current[0]?.focus(), 140);
    }
  }, [state]);

  const commitDigits = (next: string[]) => {
    setDigits(next);
    const full = next.join('');
    if (full.length === 6 && /^\d{6}$/.test(full)) {
      onSubmitCode(full);
    }
  };

  const handleDigitChange = (idx: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, '');
    if (!cleaned) {
      const next = [...digits];
      next[idx] = '';
      setDigits(next);
      return;
    }
    if (cleaned.length > 1) {
      const next = ['', '', '', '', '', ''];
      for (let i = 0; i < Math.min(6, cleaned.length); i++) {
        next[i] = cleaned[i];
      }
      const focusIdx = Math.min(5, cleaned.length);
      inputRefs.current[focusIdx]?.focus();
      commitDigits(next);
      return;
    }
    const next = [...digits];
    next[idx] = cleaned[0];
    if (idx < 5) {
      inputRefs.current[idx + 1]?.focus();
    }
    commitDigits(next);
  };

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[idx] && idx > 0) {
      inputRefs.current[idx - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      inputRefs.current[idx - 1]?.focus();
    } else if (e.key === 'ArrowRight' && idx < 5) {
      inputRefs.current[idx + 1]?.focus();
    }
  };

  const getDigitBoxVisuals = (
    boxStyle: OtpDigitBoxStyle,
    hasDigit: boolean,
    isFocused: boolean,
    isErr: boolean
  ): { className: string; style: React.CSSProperties } => {
    const baseSize = 'w-10 h-12 sm:w-12 sm:h-14 text-center text-lg sm:text-xl font-bold tabular-nums outline-none transition-all';
    const primary = resolvedConfig.primaryColor;
    const activeBorder = isErr ? '#dc2626' : isFocused || hasDigit ? primary : '#cbd5e1';

    if (boxStyle === 'underline') {
      return {
        className: `${baseSize} rounded-none border-0 border-b-2 bg-transparent`,
        style: {
          borderBottomColor: activeBorder,
          color: isErr ? '#b91c1c' : '#0f172a',
        },
      };
    }

    if (boxStyle === 'soft') {
      return {
        className: `${baseSize} rounded-xl border-2`,
        style: {
          borderColor: isErr ? '#fca5a5' : isFocused || hasDigit ? primary : 'transparent',
          backgroundColor: isErr
            ? 'rgba(254, 226, 226, 0.55)'
            : hexToRgba(primary, isFocused || hasDigit ? 0.12 : 0.07),
          color: isErr ? '#b91c1c' : '#0f172a',
        },
      };
    }

    if (boxStyle === 'pill') {
      return {
        className: `${baseSize} rounded-full border-2 bg-white`,
        style: {
          borderColor: activeBorder,
          backgroundColor: isErr
            ? '#ffffff'
            : hasDigit
              ? hexToRgba(primary, 0.08)
              : '#ffffff',
          color: isErr ? '#b91c1c' : '#0f172a',
        },
      };
    }

    // 'rounded' (Défaut)
    return {
      className: `${baseSize} rounded-xl border-2 bg-white`,
      style: {
        borderColor: isErr ? '#fca5a5' : isFocused || hasDigit ? primary : '#e2e8f0',
        backgroundColor: isErr
          ? '#ffffff'
          : hasDigit
            ? hexToRgba(primary, 0.07)
            : '#ffffff',
        color: isErr ? '#b91c1c' : '#0f172a',
      },
    };
  };

  return (
    <div className="space-y-5 py-1">
      {state !== 'verified' && (
        <div className="flex items-center">
          <button
            type="button"
            onClick={onBack}
            disabled={state === 'checking'}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 disabled:opacity-40"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Retour</span>
          </button>
        </div>
      )}

      <div className="text-center space-y-2.5">
        <CitesOtpEnvelopeBadge
          primaryColor={resolvedConfig.primaryColor}
          accentColor={resolvedConfig.accentColor}
          mode={resolvedConfig.headerIconMode}
          customImageDataUrl={resolvedConfig.customHeaderImageDataUrl}
        />

        {state === 'checking' && (
          <div className="space-y-5 py-4">
            <h2 className="text-lg font-bold text-slate-500">
              {resolvedConfig.checkingText || 'Vérification du code...'}
            </h2>
            <CitesOtpLoader
              style={resolvedConfig.style}
              primaryColor={resolvedConfig.primaryColor}
              accentColor={resolvedConfig.accentColor}
              speed={resolvedConfig.speed}
              customAsset={activeCustomAsset}
            />
          </div>
        )}

        {state === 'verified' && (
          <div className="space-y-5 py-3">
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-slate-900">{resolvedVerifiedTitle}</h2>
              <p className="text-xs text-slate-500">{resolvedVerifiedSubtitle}</p>
            </div>
            <div className="py-3">
              <CitesOtpVerifiedSeal
                primaryColor={resolvedConfig.primaryColor}
                accentColor={resolvedConfig.accentColor}
              />
            </div>
            <Button
              type="button"
              onClick={onVerifiedAction}
              className="w-full h-11 rounded-xl text-white font-semibold whitespace-nowrap hover:opacity-95"
              style={{ backgroundColor: resolvedConfig.primaryColor }}
            >
              {verifiedActionLabel}
            </Button>
          </div>
        )}

        {(state === 'input' || state === 'error') && (
          <div className="space-y-4">
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-slate-900">
                {state === 'error'
                  ? resolvedConfig.errorTitle || 'Réessayons'
                  : resolvedConfig.titleInput || 'Vérifiez votre e-mail'}
              </h2>
              {state === 'error' ? (
                <p className="text-xs font-medium text-red-600">
                  {errorMessage || 'Ce code est incorrect.'}
                </p>
              ) : (
                <p className="text-xs text-slate-500">
                  Saisissez le code à 6 chiffres envoyé à{' '}
                  <strong className="text-slate-800">{maskedEmail}</strong>
                </p>
              )}
            </div>

            {devOtpCode && (
              <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-[11px] text-amber-900">
                <span>Mode local (SMTP absent) - Code :</span>
                <strong className="font-mono tracking-widest">{devOtpCode}</strong>
              </div>
            )}

            <div
              key={shakeKey}
              className={`flex items-center justify-center gap-1.5 sm:gap-2 ${
                state === 'error' ? 'animate-cites-shake' : ''
              }`}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
                if (pasted.length === 6) {
                  e.preventDefault();
                  commitDigits(pasted.split(''));
                }
              }}
            >
              {digits.map((digit, idx) => {
                const visuals = getDigitBoxVisuals(
                  resolvedConfig.digitBoxStyle,
                  Boolean(digit),
                  focusedIdx === idx,
                  state === 'error'
                );
                return (
                  <input
                    key={idx}
                    ref={(el) => {
                      inputRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                    maxLength={6}
                    value={digit}
                    onFocus={() => setFocusedIdx(idx)}
                    onBlur={() => setFocusedIdx((prev) => (prev === idx ? null : prev))}
                    onChange={(e) => handleDigitChange(idx, e.target.value)}
                    onKeyDown={(e) => handleKeyDown(idx, e)}
                    aria-label={`Chiffre ${idx + 1} sur 6`}
                    className={visuals.className}
                    style={visuals.style}
                  />
                );
              })}
            </div>

            <div className="pt-1 text-xs text-slate-500">
              {resendCooldownSeconds > 0 ? (
                <span className="tabular-nums">
                  Renvoyer le code dans <strong>{resendCooldownSeconds} s</strong>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={resending}
                  onClick={onResend}
                  className="font-semibold hover:underline disabled:opacity-50"
                  style={{ color: resolvedConfig.primaryColor }}
                >
                  {resending ? 'Renvoi en cours...' : 'Renvoyer le code'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
