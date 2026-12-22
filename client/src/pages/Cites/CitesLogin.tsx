import { useAuth } from '@/contexts/AuthContext';
import { usePortalDomains } from '@/hooks/usePortalDomains';
import { apiRequest } from '@/lib/queryClient';
import LoginDomainsBreadcrumb from '@/components/auth/LoginDomainsBreadcrumb';
import { getHomePage } from '@/utils/navigation';
import CitesOtpVerificationView, { type CitesOtpViewState } from './CitesOtpVerificationView';
import type { CitesOtpAnimationStyle } from '@shared/cites';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import InternationalPhoneInput from '@/components/ui/InternationalPhoneInput';
import { Label } from '@/components/ui/label';
import { ArrowLeft, Eye, EyeOff, Globe, KeyRound, Lock, QrCode, ShieldCheck, User, UserPlus } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { toast } from 'sonner';

interface ApplicantTypeOption {
  id?: number;
  code: string;
  label: string;
  requiresOrganization: boolean;
  organizationFieldMode?: 'DISABLED' | 'OPTIONAL' | 'REQUIRED';
  organizationLabel?: string | null;
  extraFieldMode?: 'NONE' | 'OPTIONAL' | 'REQUIRED';
  extraFieldLabel?: string | null;
}

interface CitesPortalBranding {
  portalLogoData: string | null;
  portalLogoSize: number;
  otpAnimationStyle: CitesOtpAnimationStyle;
  republicName?: string;
}

type PortalViewMode = 'auth' | 'register-otp' | 'forgot-request' | 'forgot-otp' | 'forgot-new-password' | 'forgot-done';

const BRANDING_CACHE_KEY = 'cites_portal_branding_cache_v1';
const ALLOW_REG_CACHE_KEY = 'cites_portal_allow_reg_cache_v1';

function readCachedAllowRegistration(): boolean {
  try {
    const raw = localStorage.getItem(ALLOW_REG_CACHE_KEY);
    if (raw === '0') return false;
    if (raw === '1') return true;
  } catch {}
  // Évite tout flash visuel au lancement de l'APK si le cache est encore vierge
  return true;
}

const DEFAULT_APPLICANT_TYPES: ApplicantTypeOption[] = [
  { code: 'PARTICULIER', label: 'Individuel / Particulier', requiresOrganization: false, organizationFieldMode: 'DISABLED', extraFieldMode: 'NONE' },
  { code: 'AUCUN', label: 'Aucun (sans organisation)', requiresOrganization: false, organizationFieldMode: 'DISABLED', extraFieldMode: 'NONE' },
  { code: 'SOCIETE', label: 'Organisation / Société', requiresOrganization: true, organizationFieldMode: 'REQUIRED', extraFieldMode: 'NONE' },
  { code: 'ZOO_ELEVAGE', label: 'Parc zoologique / Élevage', requiresOrganization: true, organizationFieldMode: 'REQUIRED', extraFieldMode: 'NONE' },
  { code: 'INSTITUTION_SCIENTIFIQUE', label: 'Institution scientifique', requiresOrganization: true, organizationFieldMode: 'REQUIRED', extraFieldMode: 'NONE' },
  { code: 'CHASSEUR_TROPHEE', label: 'Chasseur (exportation trophée)', requiresOrganization: false, organizationFieldMode: 'DISABLED', extraFieldMode: 'NONE' },
];

function readCachedBranding(): CitesPortalBranding {
  try {
    const raw = localStorage.getItem(BRANDING_CACHE_KEY);
    if (!raw) return { portalLogoData: null, portalLogoSize: 56, otpAnimationStyle: 'petals' };
    const parsed = JSON.parse(raw);
    return {
      portalLogoData: typeof parsed?.portalLogoData === 'string' && parsed.portalLogoData ? parsed.portalLogoData : null,
      portalLogoSize: Math.max(36, Math.min(120, Number(parsed?.portalLogoSize || 56))),
      otpAnimationStyle: (parsed?.otpAnimationStyle as CitesOtpAnimationStyle) || 'petals',
      republicName: typeof parsed?.republicName === 'string' ? parsed.republicName : undefined,
    };
  } catch {
    return { portalLogoData: null, portalLogoSize: 56, otpAnimationStyle: 'petals' };
  }
}

export default function CitesLogin() {
  const { login, isLoading, isAuthenticated, user } = useAuth();
  const {
    isDomainRegistrationEnabled,
    isDomainPasswordResetEnabled,
    isLoading: isDomainsLoading,
    isError: isDomainsError,
  } = usePortalDomains();
  const [, setLocation] = useLocation();

  const [activeTab, setActiveTab] = useState<'login' | 'register'>('login');
  const [viewMode, setViewMode] = useState<PortalViewMode>('auth');
  const [branding, setBranding] = useState<CitesPortalBranding>(readCachedBranding);

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [regSaving, setRegSaving] = useState(false);
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [regForm, setRegForm] = useState({
    firstName: '',
    lastName: '',
    username: '',
    email: '',
    phone: '',
    applicantType: 'PARTICULIER',
    organization: '',
    extraFieldValue: '',
    password: '',
  });

  // État OTP partagé (inscription + mot de passe oublié)
  const [otpChallengeToken, setOtpChallengeToken] = useState('');
  const [otpMaskedEmail, setOtpMaskedEmail] = useState('');
  const [otpState, setOtpState] = useState<CitesOtpViewState>('input');
  const [otpErrorMsg, setOtpErrorMsg] = useState<string | null>(null);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [otpResending, setOtpResending] = useState(false);
  const [devOtpCode, setDevOtpCode] = useState<string | null>(null);

  // Mot de passe oublié
  const [forgotIdentifier, setForgotIdentifier] = useState('');
  const [forgotBusy, setForgotBusy] = useState(false);
  const [resetNewPwd, setResetNewPwd] = useState('');
  const [resetConfirmPwd, setResetConfirmPwd] = useState('');
  const [showResetPwd, setShowResetPwd] = useState(false);

  const [applicantTypes, setApplicantTypes] = useState<ApplicantTypeOption[]>(DEFAULT_APPLICANT_TYPES);
  const [cachedAllowRegistration, setCachedAllowRegistration] = useState<boolean>(readCachedAllowRegistration);
  const allowRegistration = isDomainsLoading || isDomainsError
    ? cachedAllowRegistration
    : isDomainRegistrationEnabled('cites');
  const allowPasswordReset = isDomainPasswordResetEnabled('cites');

  useEffect(() => {
    if (isDomainsLoading || isDomainsError) return;
    const serverValue = isDomainRegistrationEnabled('cites');
    setCachedAllowRegistration(serverValue);
    try {
      localStorage.setItem(ALLOW_REG_CACHE_KEY, serverValue ? '1' : '0');
    } catch {}
  }, [isDomainsLoading, isDomainsError, isDomainRegistrationEnabled]);

  useEffect(() => {
    if (!allowRegistration && activeTab === 'register') {
      setActiveTab('login');
    }
  }, [allowRegistration, activeTab]);

  // Afficher le message de session expirée si présent (cohérent avec Login, AlerteLogin et ReboisementLogin)
  useEffect(() => {
    try {
      const expiredMsg = localStorage.getItem('sessionExpiredMessage');
      if (expiredMsg) {
        const expiredTitle = localStorage.getItem('sessionExpiredTitle') || 'Session expirée';
        localStorage.removeItem('sessionExpiredTitle');
        localStorage.removeItem('sessionExpiredMessage');
        toast.info(expiredTitle, { description: expiredMsg });
      }
    } catch {
      // ignore
    }
  }, []);

  // Compte à rebours renvoi OTP
  useEffect(() => {
    if (otpCooldown <= 0) return;
    const t = setInterval(() => {
      setOtpCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [otpCooldown]);

  // Charger le logo dynamique, sa taille et le modèle d'animation OTP
  useEffect(() => {
    let active = true;
    apiRequest<{ branding: CitesPortalBranding }>({
      url: '/api/public/cites/branding',
      method: 'GET',
      silent: true,
    })
      .then((res) => {
        if (!active || !res?.branding) return;
        const next: CitesPortalBranding = {
          portalLogoData: res.branding.portalLogoData || null,
          portalLogoSize: Math.max(36, Math.min(120, Number(res.branding.portalLogoSize || 56))),
          otpAnimationStyle: res.branding.otpAnimationStyle || 'petals',
          republicName: res.branding.republicName,
        };
        setBranding(next);
        try {
          localStorage.setItem(BRANDING_CACHE_KEY, JSON.stringify(next));
        } catch {}
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (activeTab !== 'register') return;
    let active = true;
    apiRequest<{ types: ApplicantTypeOption[] }>({
      url: '/api/public/cites/applicant-types',
      method: 'GET',
      silent: true,
    })
      .then((res) => {
        if (active && Array.isArray(res?.types) && res.types.length > 0) {
          setApplicantTypes(res.types);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeTab]);

  const selectedApplicantType = applicantTypes.find((t) => t.code === regForm.applicantType);
  const orgFieldMode: 'DISABLED' | 'OPTIONAL' | 'REQUIRED' =
    selectedApplicantType?.organizationFieldMode ||
    (selectedApplicantType?.requiresOrganization ? 'REQUIRED' : 'DISABLED');
  const orgFieldLabel = selectedApplicantType?.organizationLabel || "Nom de l'organisation / Société";
  const extraFieldMode: 'NONE' | 'OPTIONAL' | 'REQUIRED' = selectedApplicantType?.extraFieldMode || 'NONE';
  const extraFieldLabel = selectedApplicantType?.extraFieldLabel || 'Information supplémentaire';

  useEffect(() => {
    try {
      localStorage.setItem('domain', 'CITES');
    } catch {}
  }, []);

  useEffect(() => {
    if (isAuthenticated && user) {
      const home = getHomePage(
        user.role,
        user.type,
        (user as any)?.isSuperAdmin,
        Boolean((user as any)?.isDefaultRole),
        Boolean((user as any)?.isSupervisorRole),
        user
      );
      setLocation(home);
    }
  }, [isAuthenticated, user, setLocation]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      toast.error('Veuillez renseigner votre identifiant et votre mot de passe.');
      return;
    }
    setSubmitting(true);
    try {
      try {
        localStorage.setItem('domain', 'CITES');
      } catch {}
      await login(identifier.trim(), password);
    } catch (err: any) {
      toast.error(err?.message || 'Identifiants incorrects ou accès au domaine CITES non habilité.');
    } finally {
      setSubmitting(false);
    }
  };

  // Étape 1 inscription : demande du code OTP par e-mail
  const handleRegisterRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (orgFieldMode === 'REQUIRED' && regForm.organization.trim().length < 2) {
      toast.error(`Le champ « ${orgFieldLabel} » est obligatoire pour ce profil.`);
      return;
    }
    if (extraFieldMode === 'REQUIRED' && regForm.extraFieldValue.trim().length < 2) {
      toast.error(`Le champ « ${extraFieldLabel} » est obligatoire pour ce profil.`);
      return;
    }
    setRegSaving(true);
    try {
      const payload = {
        ...regForm,
        organization: orgFieldMode === 'DISABLED' ? '' : regForm.organization.trim(),
        extraFieldValue: extraFieldMode === 'NONE' ? '' : regForm.extraFieldValue.trim(),
      };
      const resp: any = await apiRequest({
        url: '/api/public/cites/register/request-otp',
        method: 'POST',
        data: payload,
      });
      setOtpChallengeToken(resp.challengeToken);
      setOtpMaskedEmail(resp.maskedEmail || regForm.email);
      setOtpCooldown(Number(resp.resendCooldownSeconds || 30));
      setDevOtpCode(resp.devOtpCode || null);
      setOtpErrorMsg(null);
      setOtpState('input');
      setViewMode('register-otp');
    } catch (err: any) {
      toast.error(err?.message || "Impossible d'envoyer le code de vérification.");
    } finally {
      setRegSaving(false);
    }
  };

  // Étape 2 inscription : vérification du code OTP 6 chiffres
  const handleVerifyRegisterOtp = async (code: string) => {
    setOtpState('checking');
    setOtpErrorMsg(null);
    const minAnim = new Promise((r) => setTimeout(r, 900));
    try {
      const [resp]: any = await Promise.all([
        apiRequest({
          url: '/api/public/cites/register/verify-otp',
          method: 'POST',
          data: { challengeToken: otpChallengeToken, code },
          silent: true,
        }),
        minAnim,
      ]);
      setIdentifier(resp?.username || regForm.username);
      setPassword(regForm.password);
      setOtpState('verified');
    } catch (err: any) {
      await minAnim;
      setOtpErrorMsg(err?.message || 'Ce code est incorrect.');
      setOtpState('error');
    }
  };

  // Étape 1 mot de passe oublié : envoi du code OTP
  const handleForgotRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotIdentifier.trim()) {
      toast.error('Veuillez saisir votre identifiant ou votre adresse e-mail.');
      return;
    }
    setForgotBusy(true);
    try {
      const resp: any = await apiRequest({
        url: '/api/public/cites/password-reset/request-otp',
        method: 'POST',
        data: { identifier: forgotIdentifier.trim() },
      });
      setOtpChallengeToken(resp.challengeToken);
      setOtpMaskedEmail(resp.maskedEmail || forgotIdentifier.trim());
      setOtpCooldown(Number(resp.resendCooldownSeconds || 30));
      setDevOtpCode(resp.devOtpCode || null);
      setOtpErrorMsg(null);
      setOtpState('input');
      setViewMode('forgot-otp');
    } catch (err: any) {
      toast.error(err?.message || 'Impossible de lancer la réinitialisation.');
    } finally {
      setForgotBusy(false);
    }
  };

  // Étape 2 mot de passe oublié : vérification du code OTP
  const handleVerifyForgotOtp = async (code: string) => {
    setOtpState('checking');
    setOtpErrorMsg(null);
    const minAnim = new Promise((r) => setTimeout(r, 900));
    try {
      await Promise.all([
        apiRequest({
          url: '/api/public/cites/password-reset/verify-otp',
          method: 'POST',
          data: { challengeToken: otpChallengeToken, code },
          silent: true,
        }),
        minAnim,
      ]);
      setOtpState('verified');
    } catch (err: any) {
      await minAnim;
      setOtpErrorMsg(err?.message || 'Ce code est incorrect.');
      setOtpState('error');
    }
  };

  // Étape 3 mot de passe oublié : enregistrement du nouveau mot de passe
  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetNewPwd.length < 6) {
      toast.error('Le mot de passe doit contenir au moins 6 caractères.');
      return;
    }
    if (resetNewPwd !== resetConfirmPwd) {
      toast.error('Les deux mots de passe ne correspondent pas.');
      return;
    }
    setForgotBusy(true);
    try {
      await apiRequest({
        url: '/api/public/cites/password-reset/confirm',
        method: 'POST',
        data: { challengeToken: otpChallengeToken, newPassword: resetNewPwd },
      });
      setIdentifier(forgotIdentifier.trim());
      setPassword(resetNewPwd);
      setResetNewPwd('');
      setResetConfirmPwd('');
      setOtpState('verified');
      setViewMode('forgot-done');
    } catch (err: any) {
      toast.error(err?.message || 'Impossible de mettre à jour le mot de passe.');
    } finally {
      setForgotBusy(false);
    }
  };

  const handleResendOtp = async () => {
    if (!otpChallengeToken || otpResending || otpCooldown > 0) return;
    setOtpResending(true);
    try {
      const resp: any = await apiRequest({
        url: '/api/public/cites/otp/resend',
        method: 'POST',
        data: { challengeToken: otpChallengeToken },
      });
      setOtpCooldown(Number(resp.resendCooldownSeconds || 30));
      setDevOtpCode(resp.devOtpCode || null);
      setOtpErrorMsg(null);
      setOtpState('input');
      toast.success('Un nouveau code à 6 chiffres a été envoyé.');
    } catch (err: any) {
      toast.error(err?.message || 'Impossible de renvoyer le code.');
    } finally {
      setOtpResending(false);
    }
  };

  const logoSize = branding.portalLogoSize || 56;
  const globeIconSize = Math.round(logoSize * 0.57);

  return (
    <div className="min-h-[100dvh] w-full max-w-full overflow-x-hidden bg-gradient-to-br from-teal-950 via-teal-900 to-emerald-950 flex flex-col">
      {/* Zone sûre supérieure pour ne jamais masquer le bandeau par la barre d'état téléphone */}
      <div className="shrink-0 bg-teal-950" style={{ paddingTop: 'var(--app-safe-top, env(safe-area-inset-top, 0px))' }}>
        <div className="h-1.5 w-full flex">
          <div className="flex-1 bg-[#00853F]" />
          <div className="flex-1 bg-[#FDEF42]" />
          <div className="flex-1 bg-[#E31B23]" />
        </div>
      </div>

      <div
        className="flex-1 flex flex-col items-center justify-center px-4 py-6 sm:py-8"
        style={{
          paddingBottom: 'calc(var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)) + 1.5rem)',
          paddingLeft: 'max(1rem, var(--app-safe-left))',
          paddingRight: 'max(1rem, var(--app-safe-right))',
        }}
      >
        <div className="w-full max-w-md space-y-4">
          <div className="text-center text-white space-y-2">
            <div
              className="inline-flex items-center justify-center rounded-2xl bg-white/10 border border-white/20 shadow-lg overflow-hidden mx-auto"
              style={{ width: `${logoSize}px`, height: `${logoSize}px` }}
            >
              {branding.portalLogoData ? (
                <img
                  src={branding.portalLogoData}
                  alt="Logo e-CITES"
                  className="w-full h-full object-contain p-1"
                />
              ) : (
                <Globe
                  className="text-emerald-300"
                  style={{ width: `${globeIconSize}px`, height: `${globeIconSize}px` }}
                />
              )}
            </div>
            <p className="text-xs uppercase tracking-widest text-teal-200 font-semibold">
              République du Sénégal - DEFCCS
            </p>
            <h1 className="text-2xl font-bold tracking-tight">Portail e-CITES Sénégal</h1>
          </div>

          <Card className="border-0 shadow-2xl bg-white/95 backdrop-blur rounded-2xl overflow-hidden">
            {viewMode === 'auth' && (
              <CardHeader className="pb-3 pt-4 px-5">
                <LoginDomainsBreadcrumb
                  domainLabel="e-CITES"
                  className="mb-3"
                  linkClassName="text-slate-600 hover:text-teal-900 bg-slate-100 hover:bg-slate-200/80 border border-slate-200"
                  currentClassName="text-teal-900"
                />
                {allowRegistration ? (
                  <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => setActiveTab('login')}
                      className={`flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap transition-all ${
                        activeTab === 'login'
                          ? 'bg-white text-teal-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <ShieldCheck className="w-4 h-4 shrink-0 text-teal-700" />
                      <span>Connexion</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('register')}
                      className={`flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap transition-all ${
                        activeTab === 'register'
                          ? 'bg-white text-teal-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <UserPlus className="w-4 h-4 shrink-0 text-teal-700" />
                      <span>Créer un compte</span>
                    </button>
                  </div>
                ) : (
                  <div className="text-lg font-semibold text-slate-900 flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-teal-700 shrink-0" />
                    <span>Connexion e-CITES</span>
                  </div>
                )}
              </CardHeader>
            )}

            <CardContent className={`space-y-4 px-5 pb-5 ${viewMode !== 'auth' ? 'pt-5' : ''}`}>
              {viewMode === 'register-otp' && (
                <CitesOtpVerificationView
                  state={otpState}
                  maskedEmail={otpMaskedEmail}
                  animationStyle={branding.otpAnimationStyle}
                  errorMessage={otpErrorMsg}
                  resendCooldownSeconds={otpCooldown}
                  resending={otpResending}
                  devOtpCode={devOtpCode}
                  verifiedTitle="Compte vérifié"
                  verifiedSubtitle="Votre adresse e-mail est confirmée et votre compte est prêt."
                  verifiedActionLabel="Retour à la connexion"
                  onBack={() => setViewMode('auth')}
                  onSubmitCode={handleVerifyRegisterOtp}
                  onResend={handleResendOtp}
                  onVerifiedAction={() => {
                    setActiveTab('login');
                    setViewMode('auth');
                  }}
                />
              )}

              {viewMode === 'forgot-request' && (
                <form onSubmit={handleForgotRequestOtp} className="space-y-4">
                  <button
                    type="button"
                    onClick={() => setViewMode('auth')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-teal-900"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Retour</span>
                  </button>
                  <div className="space-y-1">
                    <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                      <KeyRound className="w-5 h-5 text-teal-700 shrink-0" />
                      Mot de passe oublié
                    </h2>
                    <p className="text-xs text-slate-500">
                      Saisissez votre identifiant ou votre adresse e-mail pour recevoir un code de vérification à 6 chiffres.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cites-forgot-id">Identifiant ou Email *</Label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <Input
                        id="cites-forgot-id"
                        required
                        value={forgotIdentifier}
                        onChange={(e) => setForgotIdentifier(e.target.value)}
                        placeholder="Nom d'utilisateur ou email"
                        className="pl-9"
                      />
                    </div>
                  </div>
                  <Button
                    type="submit"
                    disabled={forgotBusy}
                    className="w-full h-10 bg-teal-800 hover:bg-teal-900 text-white font-semibold whitespace-nowrap"
                  >
                    {forgotBusy ? 'Envoi du code...' : 'Envoyer le code par e-mail'}
                  </Button>
                </form>
              )}

              {viewMode === 'forgot-otp' && (
                <CitesOtpVerificationView
                  state={otpState}
                  maskedEmail={otpMaskedEmail}
                  animationStyle={branding.otpAnimationStyle}
                  errorMessage={otpErrorMsg}
                  resendCooldownSeconds={otpCooldown}
                  resending={otpResending}
                  devOtpCode={devOtpCode}
                  verifiedTitle="Code confirmé"
                  verifiedSubtitle="Votre identité est confirmée. Définissez maintenant votre nouveau mot de passe."
                  verifiedActionLabel="Définir le nouveau mot de passe"
                  onBack={() => setViewMode('forgot-request')}
                  onSubmitCode={handleVerifyForgotOtp}
                  onResend={handleResendOtp}
                  onVerifiedAction={() => setViewMode('forgot-new-password')}
                />
              )}

              {viewMode === 'forgot-new-password' && (
                <form onSubmit={handleConfirmResetPassword} autoComplete="off" className="space-y-3.5">
                  <div className="space-y-1">
                    <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                      <Lock className="w-5 h-5 text-teal-700 shrink-0" />
                      Nouveau mot de passe
                    </h2>
                    <p className="text-xs text-slate-500">
                      Choisissez un nouveau mot de passe d&apos;au moins 6 caractères.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Nouveau mot de passe *</Label>
                    <div className="relative">
                      <Input
                        type={showResetPwd ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete="new-password"
                        value={resetNewPwd}
                        onChange={(e) => setResetNewPwd(e.target.value)}
                        className="pr-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowResetPwd((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                      >
                        {showResetPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Confirmer le mot de passe *</Label>
                    <Input
                      type={showResetPwd ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={resetConfirmPwd}
                      onChange={(e) => setResetConfirmPwd(e.target.value)}
                    />
                  </div>
                  <Button
                    type="submit"
                    disabled={forgotBusy}
                    className="w-full h-10 bg-teal-800 hover:bg-teal-900 text-white font-semibold whitespace-nowrap"
                  >
                    {forgotBusy ? 'Enregistrement...' : 'Enregistrer le mot de passe'}
                  </Button>
                </form>
              )}

              {viewMode === 'forgot-done' && (
                <CitesOtpVerificationView
                  state="verified"
                  maskedEmail={otpMaskedEmail}
                  animationStyle={branding.otpAnimationStyle}
                  resendCooldownSeconds={0}
                  verifiedTitle="Mot de passe mis à jour"
                  verifiedSubtitle="Votre nouveau mot de passe est actif. Vous pouvez vous connecter."
                  verifiedActionLabel="Retour à la connexion"
                  onBack={() => setViewMode('auth')}
                  onSubmitCode={() => {}}
                  onResend={() => {}}
                  onVerifiedAction={() => {
                    setActiveTab('login');
                    setViewMode('auth');
                  }}
                />
              )}

              {viewMode === 'auth' && activeTab === 'login' && (
                <form onSubmit={handleLogin} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <Label htmlFor="cites-id">Identifiant ou Email</Label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <Input
                        id="cites-id"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="Nom d'utilisateur ou email"
                        className="pl-9"
                        autoComplete="username"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="cites-pwd">Mot de passe</Label>
                      {allowPasswordReset && (
                        <button
                          type="button"
                          onClick={() => {
                            setForgotIdentifier(identifier);
                            setViewMode('forgot-request');
                          }}
                          className="text-xs font-medium text-teal-800 hover:text-teal-950 hover:underline whitespace-nowrap"
                        >
                          Mot de passe oublié ?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <Input
                        id="cites-pwd"
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Votre mot de passe"
                        className="pl-9 pr-10"
                        autoComplete="current-password"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                        aria-label={showPassword ? 'Masquer' : 'Afficher'}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <Button
                    type="submit"
                    disabled={submitting || isLoading}
                    className="w-full h-10 bg-teal-800 hover:bg-teal-900 text-white font-semibold whitespace-nowrap"
                  >
                    {submitting ? 'Connexion...' : 'Se connecter'}
                  </Button>
                </form>
              )}

              {viewMode === 'auth' && activeTab === 'register' && (
                <form onSubmit={handleRegisterRequestOtp} autoComplete="off" className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>Prénom *</Label>
                      <Input
                        required
                        autoComplete="off"
                        spellCheck={false}
                        value={regForm.firstName}
                        onChange={(e) => setRegForm((p) => ({ ...p, firstName: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Nom *</Label>
                      <Input
                        required
                        autoComplete="off"
                        spellCheck={false}
                        value={regForm.lastName}
                        onChange={(e) => setRegForm((p) => ({ ...p, lastName: e.target.value }))}
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label>Type de demandeur *</Label>
                    <Select
                      value={regForm.applicantType}
                      onValueChange={(nextCode) => {
                        const nextType = applicantTypes.find((t) => t.code === nextCode);
                        const nextOrgMode =
                          nextType?.organizationFieldMode ||
                          (nextType?.requiresOrganization ? 'REQUIRED' : 'DISABLED');
                        const nextExtraMode = nextType?.extraFieldMode || 'NONE';
                        setRegForm((p) => ({
                          ...p,
                          applicantType: nextCode,
                          organization: nextOrgMode === 'DISABLED' ? '' : p.organization,
                          extraFieldValue: nextExtraMode === 'NONE' ? '' : p.extraFieldValue,
                        }));
                      }}
                    >
                      <SelectTrigger className="w-full h-9 bg-white border-slate-300 text-sm">
                        <SelectValue placeholder="Choisir un type" />
                      </SelectTrigger>
                      <SelectContent className="max-h-64 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                        {applicantTypes.map((t) => (
                          <SelectItem key={t.code} value={t.code} className="text-sm">
                            {t.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className={orgFieldMode === 'DISABLED' ? 'text-slate-400' : ''}>
                      {orgFieldLabel}
                      {orgFieldMode === 'REQUIRED' ? ' *' : ''}
                    </Label>
                    <Input
                      disabled={orgFieldMode === 'DISABLED'}
                      required={orgFieldMode === 'REQUIRED'}
                      autoComplete="off"
                      spellCheck={false}
                      value={orgFieldMode === 'DISABLED' ? '' : regForm.organization}
                      onChange={(e) => setRegForm((p) => ({ ...p, organization: e.target.value }))}
                      placeholder={
                        orgFieldMode === 'DISABLED'
                          ? 'Non requis pour ce profil'
                          : "Ex: Société d'exportation / Parc zoologique"
                      }
                      className={orgFieldMode === 'DISABLED' ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : ''}
                    />
                  </div>

                  {extraFieldMode !== 'NONE' && Boolean(selectedApplicantType?.extraFieldLabel) && (
                    <div className="space-y-1">
                      <Label>
                        {extraFieldLabel}
                        {extraFieldMode === 'REQUIRED' ? ' *' : ''}
                      </Label>
                      <Input
                        required={extraFieldMode === 'REQUIRED'}
                        autoComplete="off"
                        spellCheck={false}
                        value={regForm.extraFieldValue}
                        onChange={(e) => setRegForm((p) => ({ ...p, extraFieldValue: e.target.value }))}
                        placeholder={`Saisir : ${extraFieldLabel}`}
                      />
                    </div>
                  )}

                  <div className="space-y-1">
                    <Label>Email *</Label>
                    <Input
                      type="email"
                      name="cites-reg-email"
                      autoComplete="off"
                      required
                      value={regForm.email}
                      onChange={(e) => setRegForm((p) => ({ ...p, email: e.target.value }))}
                    />
                  </div>

                  <div className="space-y-1">
                    <Label>Téléphone *</Label>
                    <InternationalPhoneInput
                      required
                      value={regForm.phone}
                      onChange={(val) => setRegForm((p) => ({ ...p, phone: val }))}
                      defaultCountry="Sénégal"
                      placeholder="77 123 45 67"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>Identifiant *</Label>
                      <Input
                        required
                        autoComplete="off"
                        spellCheck={false}
                        value={regForm.username}
                        onChange={(e) => setRegForm((p) => ({ ...p, username: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Mot de passe *</Label>
                      <div className="relative">
                        <Input
                          type={showRegPassword ? 'text' : 'password'}
                          name="cites-reg-password"
                          autoComplete="new-password"
                          required
                          minLength={6}
                          value={regForm.password}
                          onChange={(e) => setRegForm((p) => ({ ...p, password: e.target.value }))}
                          className="pr-10"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegPassword((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                          title={showRegPassword ? 'Masquer' : 'Afficher le mot de passe'}
                        >
                          {showRegPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <Button
                    type="submit"
                    disabled={regSaving}
                    className="w-full h-10 bg-teal-800 hover:bg-teal-900 text-white font-semibold whitespace-nowrap"
                  >
                    {regSaving ? 'Envoi du code...' : 'Vérifier mon e-mail et créer'}
                  </Button>
                </form>
              )}

              {viewMode === 'auth' && (
                <div className="pt-2 border-t border-slate-100 flex flex-col gap-1.5">
                  <Link href="/verify/cites">
                    <Button
                      type="button"
                      variant="ghost"
                      className="w-full text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                    >
                      <QrCode className="w-4 h-4 mr-1.5 text-teal-700" />
                      Vérifier un permis CITES (QR / N°)
                    </Button>
                  </Link>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
