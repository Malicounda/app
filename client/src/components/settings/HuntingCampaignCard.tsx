import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { CalendarIcon, Edit, Loader2, Save } from "lucide-react";
import { useEffect, useState } from "react";

const CAMPAIGN_CACHE_KEY = "scodi_campaign_settings_cache";

interface CampaignState {
  startDate: Date;
  endDate: Date;
  isActive: boolean;
  notes: string;
  inactiveNotes: string;
}

export default function HuntingCampaignCard() {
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
      <CardContent className="p-4 pt-2 sm:p-6 sm:pt-2 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Date d'ouverture */}
          <div className="flex flex-col space-y-1.5">
            <Label>Date d&apos;ouverture de la Campagne</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  className={cn(
                    "w-full justify-start text-left font-normal",
                    !campaign.startDate && "text-muted-foreground",
                    campaign.isActive && "opacity-60 cursor-not-allowed"
                  )}
                  disabled={campaign.isActive}
                >
                  <CalendarIcon className="mr-2 h-4 w-4 shrink-0" />
                  {campaign.startDate ? format(campaign.startDate, "dd/MM/yyyy") : <span>Choisissez une date</span>}
                </Button>
              </PopoverTrigger>
              {!campaign.isActive && (
                <PopoverContent className="w-auto p-0 z-[10020]">
                  <Calendar
                    mode="single"
                    selected={campaign.startDate}
                    onSelect={(day) =>
                      setCampaign((prev) => ({ ...prev, startDate: day || prev.startDate }))
                    }
                    initialFocus
                  />
                </PopoverContent>
              )}
            </Popover>
            <p className="text-xs text-muted-foreground">Date officielle d&apos;ouverture de la campagne</p>
          </div>

          {/* Date de fermeture */}
          <div className="flex flex-col space-y-1.5">
            <Label>Date de fermeture de la Campagne</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  className={cn(
                    "w-full justify-start text-left font-normal",
                    !campaign.endDate && "text-muted-foreground",
                    campaign.isActive && "opacity-60 cursor-not-allowed"
                  )}
                  disabled={campaign.isActive}
                >
                  <CalendarIcon className="mr-2 h-4 w-4 shrink-0" />
                  {campaign.endDate ? format(campaign.endDate, "dd/MM/yyyy") : <span>Choisissez une date</span>}
                </Button>
              </PopoverTrigger>
              {!campaign.isActive && (
                <PopoverContent className="w-auto p-0 z-[10020]">
                  <Calendar
                    mode="single"
                    selected={campaign.endDate}
                    onSelect={(day) =>
                      setCampaign((prev) => ({ ...prev, endDate: day || prev.endDate }))
                    }
                    initialFocus
                  />
                </PopoverContent>
              )}
            </Popover>
            <p className="text-xs text-muted-foreground">Date officielle de fermeture de la campagne</p>
          </div>
        </div>

        <div className="space-y-3 pt-1">
          <div>
            <Label>Statut de la campagne</Label>
            <div className="flex flex-wrap items-center gap-3 mt-1.5">
              <div className="flex items-center gap-2">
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
                <Label htmlFor="admin-campaign-active" className="cursor-pointer">
                  {campaign.isActive ? "Active" : "Inactive"}
                </Label>
              </div>
              {campaignLoaded && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="outline" className="bg-slate-50 text-slate-700 font-semibold">
                    Saison {campaignYearLabel}
                  </Badge>
                  <Badge
                    variant="outline"
                    className={
                      campaign.isActive && campaignDaysRemaining > 0
                        ? "bg-emerald-50 text-emerald-800 border-emerald-200 font-semibold"
                        : "bg-red-50 text-red-700 border-red-200 font-semibold"
                    }
                  >
                    {campaign.isActive && campaignDaysRemaining > 0
                      ? `${campaignDaysRemaining} jour${campaignDaysRemaining > 1 ? "s" : ""} restant${campaignDaysRemaining > 1 ? "s" : ""}`
                      : "Campagne clôturée"}
                  </Badge>
                </div>
              )}
            </div>
          </div>

          {campaign.isActive ? (
            <div className="flex flex-col space-y-1.5 bg-muted/30 p-4 rounded-md border">
              <div className="flex items-center justify-between mb-1">
                <Label htmlFor="admin-campaign-notes">Note affichée aux agents (Campagne Active)</Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 w-8 p-0"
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
                <div className="text-sm font-medium text-foreground bg-background p-3 border rounded-md min-h-[3.5rem] whitespace-pre-wrap">
                  {campaign.notes ? (
                    renderCampaignNotePreview(campaign.notes)
                  ) : (
                    <span className="text-muted-foreground italic">Aucune note définie</span>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col space-y-1.5 bg-red-50/70 p-4 rounded-md border border-red-200">
              <div className="flex items-center justify-between mb-1">
                <Label htmlFor="admin-campaign-inactive-notes" className="text-red-800">
                  Note affichée aux agents (Campagne Terminée)
                </Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 w-8 p-0 text-red-600 hover:bg-red-100 hover:text-red-900"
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
                <div className="text-sm font-medium text-red-800 bg-background p-3 border border-red-200 rounded-md min-h-[3.5rem] whitespace-pre-wrap">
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
      </CardContent>
    </Card>
  );
}
