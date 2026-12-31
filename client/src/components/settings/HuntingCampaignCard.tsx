import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DatePickerInput } from "@/components/ui/date-input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/api";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Edit, Eye, EyeOff, KeyRound, Loader2, Lock, Save, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";

function dateToLocalIso(d?: Date | null): string {
  if (!d || Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function localIsoToDate(iso: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, day] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, day);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

const CAMPAIGN_CACHE_KEY = "scodi_campaign_settings_cache";

interface CampaignState {
  startDate: Date;
  endDate: Date;
  isActive: boolean;
  notes: string;
  inactiveNotes: string;
}

interface HuntingCampaignCardProps {
  canEditDefaultPassword?: boolean;
}

export default function HuntingCampaignCard({
  canEditDefaultPassword = false,
}: HuntingCampaignCardProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [campaignLoaded, setCampaignLoaded] = useState<boolean>(() => {
    try {
      return Boolean(typeof window !== "undefined" && sessionStorage.getItem(CAMPAIGN_CACHE_KEY));
    } catch {
      return false;
    }
  });

  const [campaign, setCampaign] = useState<CampaignState>(() => {
    try {
      const raw = typeof window !== "undefined" ? sessionStorage.getItem(CAMPAIGN_CACHE_KEY) : null;
      if (raw) {
        const c = JSON.parse(raw);
        return {
          startDate: c.startDate ? new Date(c.startDate) : new Date(),
          endDate: c.endDate ? new Date(c.endDate) : new Date(),
          isActive: typeof c.isActive === "boolean" ? c.isActive : true,
          notes: c.notes || "",
          inactiveNotes: c.inactiveNotes || "",
        };
      }
    } catch {
      // ignore storage errors
    }
    return {
      startDate: new Date(),
      endDate: new Date(),
      isActive: true,
      notes: "",
      inactiveNotes: "",
    };
  });

  const [isEditingNote, setIsEditingNote] = useState(false);
  const [isEditingInactiveNote, setIsEditingInactiveNote] = useState(false);
  const [saving, setSaving] = useState(false);

  // Mot de passe par défaut dynamique pour les comptes chasseurs
  const [defaultHunterPassword, setDefaultHunterPassword] = useState<string>("chasse000");
  const [isDefaultPasswordDefault, setIsDefaultPasswordDefault] = useState<boolean>(true);
  const [showCurrentPassword, setShowCurrentPassword] = useState<boolean>(true);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState<boolean>(false);
  const [nextDefaultPassword, setNextDefaultPassword] = useState<string>("");
  const [showNextPassword, setShowNextPassword] = useState<boolean>(false);
  const [superAdminCode, setSuperAdminCode] = useState<string>("");
  const [showSuperAdminCode, setShowSuperAdminCode] = useState<boolean>(false);
  const [savingPassword, setSavingPassword] = useState<boolean>(false);
  const [passwordFormError, setPasswordFormError] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    const loadCampaign = async () => {
      try {
        const resp = await apiRequest<any>("GET", "/api/settings/campaign");
        if (!resp.ok || cancelled) return;
        const data = resp.data as any;
        if (data && data.startDate && data.endDate) {
          const next: CampaignState = {
            startDate: new Date(data.startDate),
            endDate: new Date(data.endDate),
            isActive: typeof data.isActive === "boolean" ? data.isActive : true,
            notes: data.notes || "",
            inactiveNotes: data.inactiveNotes || "",
          };
          setCampaign(next);
          setCampaignLoaded(true);
          try {
            if (typeof window !== "undefined") {
              const prevRaw = sessionStorage.getItem(CAMPAIGN_CACHE_KEY);
              const prevObj = prevRaw ? JSON.parse(prevRaw) : {};
              sessionStorage.setItem(
                CAMPAIGN_CACHE_KEY,
                JSON.stringify({
                  ...prevObj,
                  startDate: data.startDate,
                  endDate: data.endDate,
                  isActive: next.isActive,
                  notes: next.notes,
                  inactiveNotes: next.inactiveNotes,
                })
              );
            }
          } catch {
            // ignore
          }
        }
      } catch {
        // silent fallback to cache
      }
    };
    void loadCampaign();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadDefaultHunterPassword = async () => {
      try {
        const resp = await apiRequest<{ password?: string; isDefault?: boolean }>(
          "GET",
          "/api/settings/hunter-default-password"
        );
        if (!resp.ok || cancelled) return;
        const pwd = typeof resp.data?.password === "string" ? resp.data.password.trim() : "";
        if (pwd) {
          setDefaultHunterPassword(pwd);
          setIsDefaultPasswordDefault(Boolean(resp.data?.isDefault ?? pwd === "chasse000"));
        }
      } catch {
        // fallback silencieux sur chasse000
      }
    };
    void loadDefaultHunterPassword();
    return () => {
      cancelled = true;
    };
  }, []);

  const openDefaultPasswordDialog = () => {
    if (!canEditDefaultPassword) return;
    setNextDefaultPassword(defaultHunterPassword);
    setSuperAdminCode("");
    setShowNextPassword(false);
    setShowSuperAdminCode(false);
    setPasswordFormError("");
    setPasswordDialogOpen(true);
  };

  const handleSaveDefaultPassword = async () => {
    const cleaned = nextDefaultPassword.trim();
    if (cleaned.length < 4 || cleaned.length > 64) {
      setPasswordFormError("Le nouveau mot de passe doit contenir entre 4 et 64 caractères.");
      return;
    }
    if (/\s/.test(cleaned)) {
      setPasswordFormError("Le mot de passe par défaut ne doit pas contenir d'espaces.");
      return;
    }
    if (!superAdminCode) {
      setPasswordFormError("Veuillez saisir votre mot de passe SuperAdmin pour confirmer.");
      return;
    }

    setPasswordFormError("");
    setSavingPassword(true);
    try {
      const resp = await apiRequest<{ ok?: boolean; password?: string; isDefault?: boolean; message?: string }>(
        "POST",
        "/api/settings/hunter-default-password",
        {
          newPassword: cleaned,
          superAdminPassword: superAdminCode,
        }
      );
      if (!resp.ok) {
        const msg = resp.error || (resp.data as any)?.message || "Impossible de mettre à jour le mot de passe par défaut.";
        setPasswordFormError(msg);
        return;
      }
      const savedPwd = typeof resp.data?.password === "string" && resp.data.password.trim()
        ? resp.data.password.trim()
        : cleaned;
      setDefaultHunterPassword(savedPwd);
      setIsDefaultPasswordDefault(Boolean(resp.data?.isDefault ?? savedPwd === "chasse000"));
      setSuperAdminCode("");
      setPasswordDialogOpen(false);
      queryClient.invalidateQueries({ queryKey: ["/api/settings/hunter-default-password"] });
      toast({
        title: "Mot de passe par défaut mis à jour",
        description: `Les prochains comptes chasseurs créés utiliseront « ${savedPwd} ».`,
      });
    } catch (error: any) {
      setPasswordFormError(error?.message || "Erreur réseau lors de la mise à jour.");
    } finally {
      setSavingPassword(false);
    }
  };

  const campaignYearLabel = `${campaign.startDate.getFullYear()}-${campaign.endDate.getFullYear()}`;
  const campaignDaysRemaining = (() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const end = new Date(campaign.endDate);
    end.setHours(23, 59, 59, 999);
    const diff = Math.ceil((end.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    return Math.max(0, diff);
  })();

  const renderCampaignNotePreview = (template: string) =>
    String(template || "")
      .replace(/\[ANNEE\]/gi, campaignYearLabel)
      .replace(/\[COMPTEUR\]/gi, String(campaignDaysRemaining));

  const handleSave = async () => {
    if (campaign.endDate.getTime() < campaign.startDate.getTime()) {
      toast({
        variant: "destructive",
        title: "Dates invalides",
        description: "La date de fermeture ne peut pas être antérieure à la date d'ouverture.",
      });
      return;
    }

    setSaving(true);
    try {
      const payload = {
        startDate: format(campaign.startDate, "yyyy-MM-dd"),
        endDate: format(campaign.endDate, "yyyy-MM-dd"),
        year: campaignYearLabel,
        isActive: campaign.isActive,
        notes: campaign.notes || "",
        inactiveNotes: campaign.inactiveNotes || "",
      };

      const resp = await apiRequest<any>("POST", "/api/settings/campaign", payload);
      if (!resp.ok) {
        throw new Error(resp.error || (resp.data as any)?.message || "Erreur lors de l'enregistrement de la campagne.");
      }

      try {
        if (typeof window !== "undefined") {
          const prevRaw = sessionStorage.getItem(CAMPAIGN_CACHE_KEY);
          const prevObj = prevRaw ? JSON.parse(prevRaw) : {};
          sessionStorage.setItem(
            CAMPAIGN_CACHE_KEY,
            JSON.stringify({
              ...prevObj,
              startDate: payload.startDate,
              endDate: payload.endDate,
              isActive: payload.isActive,
              notes: payload.notes,
              inactiveNotes: payload.inactiveNotes,
            })
          );
        }
      } catch {
        // ignore
      }

      setIsEditingNote(false);
      setIsEditingInactiveNote(false);
      queryClient.invalidateQueries({ queryKey: ["/api/settings/campaign"] });
      queryClient.invalidateQueries({ queryKey: ["/api/permit-categories"] });

      toast({
        title: "Campagne enregistrée",
        description: `Campagne cynégétique ${campaignYearLabel} (${campaign.isActive ? "Active" : "Inactive"}) mise à jour.`,
      });
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: error?.message || "Impossible d'enregistrer la campagne cynégétique.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="p-4 sm:p-6 pb-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="text-base sm:text-lg">Campagne Cynégétique de Chasse</CardTitle>
            <CardDescription className="text-xs sm:text-sm mt-0.5">
              Définissez les dates d&apos;ouverture et de fermeture, le statut actif et la note affichée aux agents.
            </CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={handleSave}
            disabled={saving}
            className="bg-slate-900 hover:bg-slate-800 text-white whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            {saving ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Save className="mr-2 h-4 w-4" />
            )}
            Enregistrer la campagne
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-4 pt-2 sm:p-6 sm:pt-2 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
          {/* Date d'ouverture */}
          <div className="flex flex-col space-y-1.5 min-w-0">
            <Label htmlFor="campaign-start-date">Date d&apos;ouverture de la Campagne</Label>
            <DatePickerInput
              id="campaign-start-date"
              value={dateToLocalIso(campaign.startDate)}
              onChange={(iso) => {
                const parsed = localIsoToDate(iso);
                if (parsed) {
                  setCampaign((prev) => ({ ...prev, startDate: parsed }));
                }
              }}
              disabled={campaign.isActive}
              fromYear={2020}
              toYear={new Date().getFullYear() + 10}
              placeholder="JJ/MM/AAAA"
            />
            <p className="text-xs text-muted-foreground">Date officielle d&apos;ouverture de la campagne</p>
          </div>

          {/* Date de fermeture */}
          <div className="flex flex-col space-y-1.5 min-w-0">
            <Label htmlFor="campaign-end-date">Date de fermeture de la Campagne</Label>
            <DatePickerInput
              id="campaign-end-date"
              value={dateToLocalIso(campaign.endDate)}
              onChange={(iso) => {
                const parsed = localIsoToDate(iso);
                if (parsed) {
                  setCampaign((prev) => ({ ...prev, endDate: parsed }));
                }
              }}
              minDate={campaign.startDate}
              disabled={campaign.isActive}
              fromYear={2020}
              toYear={new Date().getFullYear() + 10}
              placeholder="JJ/MM/AAAA"
            />
            <p className="text-xs text-muted-foreground">Date officielle de fermeture de la campagne</p>
          </div>

          {/* Statut de la campagne */}
          <div className="flex flex-col space-y-1.5 min-w-0">
            <Label>Statut de la campagne</Label>
            <div className="flex flex-wrap items-center gap-2 min-h-[40px]">
              <Switch
                id="admin-campaign-active"
                checked={campaign.isActive}
                onCheckedChange={(v) => {
                  setCampaign((prev) => ({
                    ...prev,
                    isActive: v,
                    notes:
                      v && !prev.notes
                        ? "Campagne cynégétique de [ANNEE] ouverte. Il reste [COMPTEUR] jours avant la fermeture de la campagne."
                        : prev.notes,
                    inactiveNotes:
                      !v && !prev.inactiveNotes
                        ? "Arrêt des activités de la campagne cynégétique pour [ANNEE]."
                        : prev.inactiveNotes,
                  }));
                }}
              />
              {campaignLoaded && (
                <>
                  <Badge variant="outline" className="bg-slate-50 text-slate-700 font-semibold whitespace-nowrap">
                    Saison {campaignYearLabel}
                  </Badge>
                  <Badge
                    variant="outline"
                    className={
                      campaign.isActive && campaignDaysRemaining > 0
                        ? "bg-emerald-50 text-emerald-800 border-emerald-200 font-semibold whitespace-nowrap"
                        : "bg-red-50 text-red-700 border-red-200 font-semibold whitespace-nowrap"
                    }
                  >
                    {campaign.isActive && campaignDaysRemaining > 0
                      ? `${campaignDaysRemaining} jour${campaignDaysRemaining > 1 ? "s" : ""} restant${campaignDaysRemaining > 1 ? "s" : ""}`
                      : "Campagne clôturée"}
                  </Badge>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
          {/* Moitié gauche : Note affichée aux agents */}
          <div className="min-w-0 flex flex-col">
            {campaign.isActive ? (
              <div className="flex-1 flex flex-col space-y-1.5 bg-muted/30 p-4 rounded-md border">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <Label htmlFor="admin-campaign-notes" className="leading-snug">
                    Note affichée aux agents (Campagne Active)
                  </Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 p-0 shrink-0"
                    onClick={() => setIsEditingNote((v) => !v)}
                    title="Modifier le message"
                  >
                    <Edit className="h-4 w-4 text-slate-500 hover:text-slate-900" />
                  </Button>
                </div>

                {isEditingNote ? (
                  <>
                    <Textarea
                      id="admin-campaign-notes"
                      value={campaign.notes}
                      onChange={(e) => setCampaign((prev) => ({ ...prev, notes: e.target.value }))}
                      placeholder="Message diffusé aux agents... Utilisez [ANNEE] et [COMPTEUR] comme variables."
                      className="resize-none font-medium"
                      rows={3}
                      autoFocus
                    />
                    <p className="text-xs text-muted-foreground mt-1">
                      Les variables <strong>[ANNEE]</strong> et <strong>[COMPTEUR]</strong> sont remplacées par ({campaignYearLabel}) et ({campaignDaysRemaining}).
                    </p>
                  </>
                ) : (
                  <div className="text-sm font-medium text-foreground bg-background p-3 border rounded-md min-h-[3.5rem] whitespace-pre-wrap flex items-center">
                    {campaign.notes ? (
                      renderCampaignNotePreview(campaign.notes)
                    ) : (
                      <span className="text-muted-foreground italic">Aucune note définie</span>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex-1 flex flex-col space-y-1.5 bg-red-50/70 p-4 rounded-md border border-red-200">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <Label htmlFor="admin-campaign-inactive-notes" className="text-red-800 leading-snug">
                    Note affichée aux agents (Campagne Terminée)
                  </Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 p-0 shrink-0 text-red-600 hover:bg-red-100 hover:text-red-900"
                    onClick={() => setIsEditingInactiveNote((v) => !v)}
                    title="Modifier le message"
                  >
                    <Edit className="h-4 w-4" />
                  </Button>
                </div>

                {isEditingInactiveNote ? (
                  <>
                    <Textarea
                      id="admin-campaign-inactive-notes"
                      value={campaign.inactiveNotes}
                      onChange={(e) => setCampaign((prev) => ({ ...prev, inactiveNotes: e.target.value }))}
                      placeholder="Message diffusé aux agents quand la campagne est fermée... Utilisez [ANNEE] comme variable."
                      className="resize-none font-medium border-red-200 focus-visible:ring-red-500"
                      rows={3}
                      autoFocus
                    />
                    <p className="text-xs text-red-600/80 mt-1">
                      La variable <strong>[ANNEE]</strong> est remplacée par ({campaignYearLabel}).
                    </p>
                  </>
                ) : (
                  <div className="text-sm font-medium text-red-800 bg-background p-3 border border-red-200 rounded-md min-h-[3.5rem] whitespace-pre-wrap flex items-center">
                    {campaign.inactiveNotes ? (
                      renderCampaignNotePreview(campaign.inactiveNotes)
                    ) : (
                      <span className="text-red-800/50 italic">Aucune note définie</span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Moitié droite : Mot de passe par défaut dynamique (Chasseurs) */}
          <div className="min-w-0 flex flex-col">
            <div className="flex-1 flex flex-col space-y-1.5 bg-muted/30 p-4 rounded-md border">
              <div className="flex items-center justify-between gap-2 mb-1">
                <Label className="flex items-center gap-1.5 leading-snug min-w-0">
                  <KeyRound className="h-4 w-4 text-emerald-700 shrink-0" />
                  <span className="truncate">Mot de passe par défaut (Chasseurs)</span>
                </Label>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 p-0"
                    onClick={() => setShowCurrentPassword((v) => !v)}
                    title={showCurrentPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                  >
                    {showCurrentPassword ? (
                      <EyeOff className="h-4 w-4 text-slate-500 hover:text-slate-900" />
                    ) : (
                      <Eye className="h-4 w-4 text-slate-500 hover:text-slate-900" />
                    )}
                  </Button>
                  {canEditDefaultPassword ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 w-8 p-0"
                      onClick={openDefaultPasswordDialog}
                      title="Modifier le mot de passe par défaut (confirmation SuperAdmin requise)"
                    >
                      <Edit className="h-4 w-4 text-slate-500 hover:text-slate-900" />
                    </Button>
                  ) : (
                    <span
                      className="inline-flex h-8 w-8 items-center justify-center text-slate-400"
                      title="Modification réservée au SuperAdmin"
                    >
                      <Lock className="h-3.5 w-3.5" />
                    </span>
                  )}
                </div>
              </div>

              <div className="text-sm font-medium text-foreground bg-background p-3 border rounded-md min-h-[3.5rem] flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-slate-900 tracking-wide truncate">
                  {showCurrentPassword ? defaultHunterPassword : "••••••••"}
                </span>
                <Badge
                  variant="outline"
                  className={
                    isDefaultPasswordDefault
                      ? "bg-slate-50 text-slate-600 border-slate-200 text-[11px] whitespace-nowrap shrink-0"
                      : "bg-emerald-50 text-emerald-700 border-emerald-200 text-[11px] whitespace-nowrap shrink-0"
                  }
                >
                  {isDefaultPasswordDefault ? "Initial" : "Personnalisé"}
                </Badge>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Attribué automatiquement aux nouveaux comptes chasseurs créés (validation par code SuperAdmin).
              </p>
            </div>
          </div>
        </div>
      </CardContent>

      {/* Modale de modification sécurisée du mot de passe par défaut */}
      <Dialog open={passwordDialogOpen} onOpenChange={(open) => !savingPassword && setPasswordDialogOpen(open)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="h-5 w-5 text-emerald-700 shrink-0" />
              <span>Mot de passe par défaut (Chasseurs)</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Ce mot de passe sera attribué aux prochains comptes chasseurs créés. Saisissez votre code SuperAdmin pour valider le changement.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="hunter-default-password-input">Nouveau mot de passe par défaut *</Label>
              <div className="relative">
                <Input
                  id="hunter-default-password-input"
                  type={showNextPassword ? "text" : "password"}
                  value={nextDefaultPassword}
                  onChange={(e) => {
                    setNextDefaultPassword(e.target.value.replace(/\s+/g, ""));
                    if (passwordFormError) setPasswordFormError("");
                  }}
                  placeholder="Ex. : chasse2027"
                  autoComplete="new-password"
                  className="pr-10 font-mono"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7 p-0"
                  onClick={() => setShowNextPassword((v) => !v)}
                  tabIndex={-1}
                >
                  {showNextPassword ? <EyeOff className="h-4 w-4 text-slate-500" /> : <Eye className="h-4 w-4 text-slate-500" />}
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                4 à 64 caractères, sans espace. Les comptes déjà créés conservent leur mot de passe actuel.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="superadmin-confirm-password-input">Code / Mot de passe SuperAdmin *</Label>
              <div className="relative">
                <Input
                  id="superadmin-confirm-password-input"
                  type={showSuperAdminCode ? "text" : "password"}
                  value={superAdminCode}
                  onChange={(e) => {
                    setSuperAdminCode(e.target.value);
                    if (passwordFormError) setPasswordFormError("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !savingPassword) {
                      e.preventDefault();
                      void handleSaveDefaultPassword();
                    }
                  }}
                  placeholder="Confirmez votre mot de passe SuperAdmin"
                  autoComplete="current-password"
                  className="pr-10"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7 p-0"
                  onClick={() => setShowSuperAdminCode((v) => !v)}
                  tabIndex={-1}
                >
                  {showSuperAdminCode ? <EyeOff className="h-4 w-4 text-slate-500" /> : <Eye className="h-4 w-4 text-slate-500" />}
                </Button>
              </div>
            </div>

            {passwordFormError && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {passwordFormError}
              </div>
            )}
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPasswordDialogOpen(false)}
              disabled={savingPassword}
              className="whitespace-nowrap"
            >
              Annuler
            </Button>
            <Button
              type="button"
              onClick={() => void handleSaveDefaultPassword()}
              disabled={savingPassword || nextDefaultPassword.trim().length < 4 || !superAdminCode}
              className="bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap"
            >
              {savingPassword ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-2 h-4 w-4" />}
              Valider
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
