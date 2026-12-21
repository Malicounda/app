import type { CitesOtpAnimationStyle } from '@shared/cites';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Check, ShieldCheck } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';

export type CitesOtpViewState = 'input' | 'checking' | 'error' | 'verified';

/** Icône enveloppe e-CITES émeraude / teal (inspirée des maquettes de vérification mobile) */
export function CitesOtpEnvelopeBadge({ compact = false }: { compact?: boolean }) {
  const size = compact ? 'w-12 h-9' : 'w-16 h-12';
  return (
    <div className={`relative mx-auto ${size} flex items-center justify-center`}>
      <svg viewBox="0 0 80 58" className="w-full h-full drop-shadow-sm" aria-hidden="true">
        <defs>
          <linearGradient id="citesEnvBody" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#14b8a6" />
            <stop offset="100%" stopColor="#0f766e" />
          </linearGradient>
          <linearGradient id="citesEnvFlap" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#2dd4bf" />
            <stop offset="100%" stopColor="#0d9488" />
          </linearGradient>
          <linearGradient id="citesEnvSeal" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#a7f3d0" />
            <stop offset="100%" stopColor="#059669" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="76" height="54" rx="10" fill="url(#citesEnvBody)" />
        <path d="M4 6 L40 33 L76 6" fill="url(#citesEnvFlap)" opacity="0.92" />
        <path d="M4 54 L28 32 M76 54 L52 32" stroke="#0f766e" strokeWidth="1.5" opacity="0.35" />
        <circle cx="40" cy="30" r="8.5" fill="#ffffff" />
        <circle cx="40" cy="30" r="6" fill="url(#citesEnvSeal)" />
        <path d="M36.8 30.2 L39.1 32.5 L43.6 27.8" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

/** Moteur d'animations de chargement OTP sélectionnable dynamiquement dans Paramètres */
export function CitesOtpLoader({
  style = 'petals',
  size = 'md',
}: {
  style?: CitesOtpAnimationStyle;
  size?: 'sm' | 'md';
}) {
  const dim = size === 'sm' ? 'w-12 h-12' : 'w-24 h-24';

  if (style === 'pulse-shield') {
    return (
      <div className={`relative mx-auto ${dim} flex items-center justify-center`}>
        <span className="absolute inset-0 rounded-full bg-teal-500/20 animate-ping" />
        <span className="absolute inset-2 rounded-full bg-emerald-500/25 animate-pulse" />
        <div
          className={`relative rounded-full bg-gradient-to-br from-teal-700 to-emerald-600 text-white shadow-md flex items-center justify-center ${
            size === 'sm' ? 'w-7 h-7' : 'w-14 h-14'
          }`}
        >
          <ShieldCheck className={size === 'sm' ? 'w-4 h-4' : 'w-7 h-7'} />
        </div>
      </div>
    );
  }

  if (style === 'orbit-ring') {
    return (
      <div className={`relative mx-auto ${dim} flex items-center justify-center`}>
        <div className="absolute inset-1 rounded-full border-[3px] border-teal-100 border-t-teal-700 border-r-emerald-500 animate-spin" />
        <div
          className="absolute inset-3.5 rounded-full border-[2.5px] border-emerald-100 border-b-emerald-600 animate-spin"
          style={{ animationDirection: 'reverse', animationDuration: '1.35s' }}
        />
        <span className={`${size === 'sm' ? 'w-2 h-2' : 'w-3 h-3'} rounded-full bg-teal-700`} />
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
            className={`${dotSize} rounded-full bg-gradient-to-br from-teal-700 to-emerald-500`}
            style={{
              animation: 'cites-otp-dot 1.2s ease-in-out infinite',
              animationDelay: `${i * 0.18}s`,
            }}
          />
        ))}
      </div>
    );
  }

  // Défaut : 'petals' (6 pétales rotatifs vert émeraude/teal inspirés de la maquette)
  const petalAngles = [0, 60, 120, 180, 240, 300];
  return (
    <div className={`relative mx-auto ${dim} flex items-center justify-center`}>
      <svg
        viewBox="0 0 100 100"
        className="w-full h-full animate-spin"
        style={{ animationDuration: '1.65s' }}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="citesPetalGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#10b981" />
            <stop offset="100%" stopColor="#0f766e" />
          </linearGradient>
        </defs>
        {petalAngles.map((deg, idx) => (
          <ellipse
            key={deg}
            cx="50"
            cy="22"
            rx="11"
            ry="17"
            fill="url(#citesPetalGrad)"
            opacity={0.45 + idx * 0.1}
            transform={`rotate(${deg} 50 50)`}
          />
        ))}
      </svg>
    </div>
  );
}

/** Sceau ondulé vert émeraude de confirmation (inspiré de l'écran "You're verified") */
export function CitesOtpVerifiedSeal({ size = 'md' }: { size?: 'sm' | 'md' }) {
  const dim = size === 'sm' ? 'w-14 h-14' : 'w-24 h-24';
  return (
    <div className={`relative mx-auto ${dim} flex items-center justify-center animate-cites-pop`}>
      <svg viewBox="0 0 100 100" className="w-full h-full drop-shadow-md" aria-hidden="true">
        <defs>
          <linearGradient id="citesVerifiedGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#34d399" />
            <stop offset="55%" stopColor="#10b981" />
            <stop offset="100%" stopColor="#0f766e" />
          </linearGradient>
        </defs>
        <path
          d="M50 6 C57 6 61 12 68 13 C75 14 82 17 85 24 C88 31 86 38 90 44 C94 50 94 57 89 63 C85 69 86 76 81 81 C76 86 69 85 63 89 C57 94 50 94 44 90 C38 86 31 88 24 85 C17 82 14 75 13 68 C12 61 6 57 6 50 C6 43 12 39 13 32 C14 25 17 18 24 15 C31 12 38 14 44 10 C46 8 48 6 50 6 Z"
          fill="url(#citesVerifiedGrad)"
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
  errorMessage,
  resendCooldownSeconds,
  resending = false,
  devOtpCode,
  verifiedTitle = 'Compte vérifié',
  verifiedSubtitle = 'Votre adresse e-mail est confirmée.',
  verifiedActionLabel = 'Retour à la connexion',
  onBack,
  onSubmitCode,
  onResend,
  onVerifiedAction,
}: CitesOtpVerificationViewProps) {
  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [shakeKey, setShakeKey] = useState(0);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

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

  return (
    <div className="space-y-5 py-1">
      {state !== 'verified' && (
        <div className="flex items-center">
          <button
            type="button"
            onClick={onBack}
            disabled={state === 'checking'}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-teal-900 disabled:opacity-40"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Retour</span>
          </button>
        </div>
      )}

      <div className="text-center space-y-2.5">
        <CitesOtpEnvelopeBadge />

        {state === 'checking' && (
          <div className="space-y-5 py-4">
            <h2 className="text-lg font-bold text-slate-500">Vérification du code...</h2>
            <CitesOtpLoader style={animationStyle} />
          </div>
        )}

        {state === 'verified' && (
          <div className="space-y-5 py-3">
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-slate-900">{verifiedTitle}</h2>
              <p className="text-xs text-slate-500">{verifiedSubtitle}</p>
            </div>
            <div className="py-3">
              <CitesOtpVerifiedSeal />
            </div>
            <Button
              type="button"
              onClick={onVerifiedAction}
              className="w-full h-11 rounded-xl bg-teal-800 hover:bg-teal-900 text-white font-semibold whitespace-nowrap"
            >
              {verifiedActionLabel}
            </Button>
          </div>
        )}

        {(state === 'input' || state === 'error') && (
          <div className="space-y-4">
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-slate-900">
                {state === 'error' ? 'Réessayons' : 'Vérifiez votre e-mail'}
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
              {digits.map((digit, idx) => (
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
                  onChange={(e) => handleDigitChange(idx, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(idx, e)}
                  aria-label={`Chiffre ${idx + 1} sur 6`}
                  className={`w-10 h-12 sm:w-12 sm:h-14 rounded-xl border-2 text-center text-lg sm:text-xl font-bold tabular-nums bg-white outline-none transition-all ${
                    state === 'error'
                      ? 'border-red-300 focus:border-red-600 text-red-700'
                      : digit
                        ? 'border-teal-700 text-slate-900 bg-teal-50/30'
                        : 'border-slate-200 focus:border-teal-700 text-slate-900'
                  }`}
                />
              ))}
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
                  className="font-semibold text-teal-800 hover:text-teal-950 hover:underline disabled:opacity-50"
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
