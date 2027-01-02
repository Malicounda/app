import { useState } from "react";
import { Link } from "wouter";
import { AlertTriangle, CheckCircle2, Eye, EyeOff, Loader2, ShieldAlert, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import SenegalTricolorBar from "@/components/ui/SenegalTricolorBar";
import { apiRequest } from "@/lib/queryClient";
import { useAppBranding } from "@/lib/domainIcons";

export default function AccountDeletionPublicPage() {
  const branding = useAppBranding();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<{ mode: string; message: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!identifier.trim() || !password) {
      setErrorMsg("Veuillez renseigner votre identifiant et votre mot de passe.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ ok: boolean; mode: string; message: string }>({
        url: "/api/auth/public-account-deletion",
        method: "POST",
        silent: true,
        data: {
          identifier: identifier.trim(),
          password,
          reason: reason.trim() || undefined,
        },
      });
      setResult({ mode: res.mode, message: res.message });
      setPassword("");
    } catch (err: any) {
      setErrorMsg(err?.message || "Impossible de traiter votre demande.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[100svh] w-full bg-[#f4f6f9] flex flex-col">
      <SenegalTricolorBar className="h-2 shrink-0" />
      <main className="flex-1 w-full max-w-2xl mx-auto px-4 py-8 sm:py-12 space-y-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <img
            src={branding.appLogoUrl}
            alt={branding.appName}
            className="h-14 w-14 object-contain"
          />
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            Suppression de compte - {branding.appName}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 max-w-xl">
            Procédure officielle de demande de suppression de compte pour les Chasseurs, Guides de chasse et Amodiataires (applications Web et Mobile APK).
          </p>
        </div>

        <Card className="border-slate-200/90 shadow-xs">
          <CardHeader className="p-4 sm:p-6 pb-3">
            <CardTitle className="text-base flex items-center gap-2 text-slate-900">
              <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
              <span>Ce qui est supprimé et ce qui est conservé (cadre réglementaire)</span>
            </CardTitle>
            <CardDescription className="text-xs">
              Transparence relative aux obligations légales des Eaux et Forêts (DEFCCS) et aux exigences de protection des données.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 sm:p-6 pt-0 space-y-3 text-xs sm:text-sm text-slate-700 leading-relaxed">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 space-y-1">
              <div className="font-semibold text-emerald-900">Compte sans activité réglementaire</div>
              <p className="text-xs text-emerald-800">
                Si votre compte ne possède aucun permis, aucune demande de permis, aucune taxe d&apos;abattage, aucun prélèvement ni infraction, vos données personnelles et identifiants sont supprimés et anonymisés immédiatement.
              </p>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 space-y-1">
              <div className="font-semibold text-amber-900">Compte avec activité de campagne en cours</div>
              <p className="text-xs text-amber-800">
                Votre compte est <strong>immédiatement désactivé</strong> (déconnexion, révocation des sessions et arrêt des notifications). Conformément aux obligations réglementaires et fiscales, les permis délivrés, taxes d&apos;abattage, prélèvements synchronisés et infractions sont conservés jusqu&apos;à la clôture de la campagne, puis l&apos;administration procède à la clôture et l&apos;anonymisation définitive du compte.
              </p>
            </div>
            <p className="text-xs text-slate-500">
              Vous pouvez également déclencher cette procédure directement depuis l&apos;application mobile ou Web dans <strong>Mon Profil -&gt; Supprimer mon compte</strong>.
            </p>
          </CardContent>
        </Card>

        <Card className="border-slate-200/90 shadow-xs">
          <CardHeader className="p-4 sm:p-6 pb-3">
            <CardTitle className="text-base flex items-center gap-2 text-slate-900">
              <Trash2 className="h-4 w-4 text-red-600 shrink-0" />
              <span>Soumettre une demande de suppression de compte</span>
            </CardTitle>
            <CardDescription className="text-xs">
              Réservé aux comptes Chasseur, Guide de chasse et Amodiataire. Votre mot de passe est requis pour vérifier votre identité.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 sm:p-6 pt-0">
            {result ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-3">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-emerald-900">
                      Demande prise en compte
                    </div>
                    <p className="text-xs text-emerald-800 leading-relaxed">{result.message}</p>
                  </div>
                </div>
                <div className="pt-1">
                  <Link href="/login">
                    <Button variant="outline" size="sm" className="whitespace-nowrap">
                      Retour à la connexion
                    </Button>
                  </Link>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                {errorMsg && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="del-identifier" className="text-xs font-medium">
                    Nom d&apos;utilisateur, adresse e-mail ou téléphone
                  </Label>
                  <Input
                    id="del-identifier"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="Ex. mon_identifiant ou nom@exemple.com"
                    autoComplete="username"
                    disabled={submitting}
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="del-password" className="text-xs font-medium">
                    Mot de passe actuel
                  </Label>
                  <div className="relative">
                    <Input
                      id="del-password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Saisissez votre mot de passe"
                      autoComplete="current-password"
                      disabled={submitting}
                      className="pr-10"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-700"
                      aria-label={showPassword ? "Masquer" : "Afficher"}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="del-reason" className="text-xs font-medium">
                    Motif (facultatif)
                  </Label>
                  <textarea
                    id="del-reason"
                    rows={2}
                    maxLength={500}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Ex. Je ne pratique plus la chasse"
                    disabled={submitting}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <Link href="/login">
                    <Button type="button" variant="outline" size="sm" className="whitespace-nowrap">
                      Annuler
                    </Button>
                  </Link>
                  <Button
                    type="submit"
                    variant="destructive"
                    size="sm"
                    disabled={submitting}
                    className="whitespace-nowrap"
                  >
                    {submitting && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
                    Confirmer la suppression
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
