import CitesOtpVerificationView, {
  CitesOtpLoader,
  type CitesOtpViewState,
} from '@/pages/Cites/CitesOtpVerificationView';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import {
  fetchChasseOtpAnimationStyle,
  readCachedChasseOtpAnimationStyle,
  writeCachedChasseOtpAnimationStyle,
} from '@/lib/otpAnimationConfig';
import { apiRequest } from '@/lib/queryClient';
import { CITES_OTP_ANIMATION_STYLES, type CitesOtpAnimationStyle } from '@shared/cites';
import { CheckCircle2, Save } from 'lucide-react';
import React, { useEffect, useState } from 'react';

export default function OtpAnimationSettingsPanel() {
  const { toast } = useToast();
  const [selectedStyle, setSelectedStyle] = useState<CitesOtpAnimationStyle>(
    readCachedChasseOtpAnimationStyle
  );
  const [savedStyle, setSavedStyle] = useState<CitesOtpAnimationStyle>(
    readCachedChasseOtpAnimationStyle
  );
  const [previewState, setPreviewState] = useState<CitesOtpViewState>('checking');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    fetchChasseOtpAnimationStyle().then((style) => {
      if (!active) return;
      setSelectedStyle(style);
      setSavedStyle(style);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest<{ ok?: boolean; otpAnimationStyle?: CitesOtpAnimationStyle }>({
        url: '/api/settings/otp-animation',
        method: 'PUT',
        data: { otpAnimationStyle: selectedStyle },
      });
      const finalStyle = res?.otpAnimationStyle || selectedStyle;
      setSelectedStyle(finalStyle);
      setSavedStyle(finalStyle);
      writeCachedChasseOtpAnimationStyle(finalStyle);
      toast({
        title: "Animation enregistrée",
        description: "Le modèle d'animation OTP est immédiatement actif sur les écrans de connexion.",
      });
    } catch (err: any) {
      toast({
        title: 'Erreur',
        description: err?.message || "Impossible d'enregistrer le modèle d'animation.",
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="border-slate-200/80 shadow-2xs">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm sm:text-base flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#0b5d3f] shrink-0" />
          Modèles d&apos;animation - Vérification par e-mail (OTP)
        </CardTitle>
        <CardDescription>
          Choisissez l&apos;animation affichée lors de la vérification du code à 6 chiffres (récupération de mot de passe sur APK Chasse et Web).
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            <div className="space-y-2.5">
              {CITES_OTP_ANIMATION_STYLES.map((preset) => {
                const selected = selectedStyle === preset.id;
                const displayLabel =
                  preset.id === 'pulse-shield' ? 'Bouclier officiel pulsant' : preset.label;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setSelectedStyle(preset.id);
                      setPreviewState('checking');
                    }}
                    className={`w-full text-left rounded-xl border p-3 flex items-center gap-3 transition-all ${
                      selected
                        ? 'border-[#0b5d3f] bg-emerald-50/70 ring-1 ring-[#0b5d3f]/30'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="shrink-0">
                      <CitesOtpLoader style={preset.id} size="sm" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs sm:text-sm font-semibold text-slate-900">
                        {displayLabel}
                      </p>
                      <p className="text-[11px] text-slate-500">{preset.description}</p>
                    </div>
                    <span
                      className={`w-4 h-4 rounded-full border-2 shrink-0 ${
                        selected ? 'border-[#0b5d3f] bg-[#0b5d3f]' : 'border-slate-300 bg-white'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                  Aperçu en direct
                </p>
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: 'input', label: 'Saisie' },
                      { id: 'checking', label: 'Vérification' },
                      { id: 'error', label: 'Erreur' },
                      { id: 'verified', label: 'Succès' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setPreviewState(st.id)}
                      className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                        previewState === st.id
                          ? 'bg-[#0b5d3f] text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-3xl border-4 border-slate-900 bg-white p-4 shadow-lg max-w-[320px] mx-auto">
                <div className="w-16 h-1.5 rounded-full bg-slate-200 mx-auto mb-3" />
                <CitesOtpVerificationView
                  state={previewState}
                  maskedEmail="us***@defccs.sn"
                  animationStyle={selectedStyle}
                  errorMessage="Ce code est incorrect."
                  resendCooldownSeconds={21}
                  verifiedTitle="Code confirmé"
                  verifiedSubtitle="Votre identité est confirmée. Définissez votre nouveau mot de passe."
                  verifiedActionLabel="Définir le nouveau mot de passe"
                  onBack={() => setPreviewState('input')}
                  onSubmitCode={() => setPreviewState('checking')}
                  onResend={() => setPreviewState('input')}
                  onVerifiedAction={() => setPreviewState('input')}
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <Button
              type="submit"
              disabled={saving || selectedStyle === savedStyle}
              className="bg-[#0b5d3f] hover:bg-[#094b33] text-white whitespace-nowrap"
            >
              <Save className="w-4 h-4 mr-1.5" />
              {saving ? 'Enregistrement...' : "Enregistrer l'animation"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
