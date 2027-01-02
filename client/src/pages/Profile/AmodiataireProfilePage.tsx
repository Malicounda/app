import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import { formatSenegalPhone, isValidSenegalPhone } from "@/utils/phone";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Edit3,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Phone,
  Save,
  User as UserIcon,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import DeleteMyAccountSection from "@/components/profile/DeleteMyAccountSection";

interface AmodiataireMe {
  id: number;
  userId?: number | null;
  name: string;
  companyName?: string | null;
  phone?: string | null;
  email?: string | null;
  photo?: string | null;
}

export default function AmodiataireProfilePage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [editMode, setEditMode] = useState(false);
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const { data: me, isLoading } = useQuery<AmodiataireMe>({
    queryKey: ["/api/amodiataires/me"],
    queryFn: async () => {
      const res = await authenticatedFetch("/api/amodiataires/me");
      if (!res.ok) throw new Error("Impossible de charger votre fiche amodiataire");
      return res.json();
    },
    enabled: Boolean(user?.id),
  });

  useEffect(() => {
    document.title = "Mon Profil - Espace Amodiataire | SCoDiPP";
  }, []);

  useEffect(() => {
    if (me) {
      setPhone(formatSenegalPhone(me.phone || ""));
      setEmail(me.email || "");
    }
  }, [me]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (phone.trim() && !isValidSenegalPhone(phone.trim())) {
        throw new Error("Numéro de téléphone invalide (9 chiffres, ex: 77 123 45 67).");
      }
      if (password && password.length < 6) {
        throw new Error("Le nouveau mot de passe doit contenir au moins 6 caractères.");
      }
      if (password && password !== confirmPassword) {
        throw new Error("Les mots de passe ne correspondent pas.");
      }

      const payload: Record<string, string> = {
        phone: phone.trim(),
        email: email.trim(),
      };
      if (password.trim()) {
        payload.password = password.trim();
      }

      const res = await authenticatedFetch("/api/amodiataires/me/profile", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.message || "Erreur lors de la mise à jour du profil");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/amodiataires/me"] });
      setEditMode(false);
      setPassword("");
      setConfirmPassword("");
      toast({
        title: "Coordonnées mises à jour",
        description: "Vos informations ont été enregistrées avec succès.",
      });
    },
    onError: (e: any) => {
      toast({
        title: "Erreur",
        description: e?.message || "Impossible de mettre à jour votre profil.",
        variant: "destructive",
      });
    },
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[55vh]">
        <Loader2 className="h-7 w-7 animate-spin text-emerald-700" />
      </div>
    );
  }

  const displayName = me?.name || `${user?.firstName || ""} ${user?.lastName || ""}`.trim() || "Amodiataire";
  const initials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || "")
      .join("") || "AM";

  return (
    <div className="w-full h-full flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-5">
      <div className="w-full max-w-2xl mx-auto flex flex-col gap-5">
        {/* Carte profil centrée avec photo circulaire en lecture seule au-dessus */}
        <Card className="w-full flex flex-col border-slate-200/90 shadow-sm rounded-2xl bg-white overflow-hidden">
        {/* Bandeau supérieur centré avec photo circulaire non modifiable */}
        <div className="shrink-0 relative bg-gradient-to-b from-emerald-50/90 via-emerald-50/35 to-white pt-7 pb-5 px-5 border-b border-slate-100 flex flex-col items-center text-center">
          <div className="absolute top-4 right-4">
            {!editMode ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setEditMode(true)}
                className="gap-1.5 bg-white/95 hover:bg-white shadow-2xs"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Modifier
              </Button>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setEditMode(false);
                  setPassword("");
                  setConfirmPassword("");
                }}
                className="gap-1 text-slate-600 hover:bg-white/80"
              >
                <X className="h-3.5 w-3.5" />
                Annuler
              </Button>
            )}
          </div>

          {/* Photo de profil circulaire strictement en lecture seule */}
          <Avatar className="h-24 w-24 sm:h-28 sm:w-28 border-4 border-white ring-2 ring-emerald-200 shadow-md bg-emerald-100">
            <AvatarImage
              src={me?.photo || undefined}
              alt={displayName}
              className="object-cover"
            />
            <AvatarFallback className="bg-emerald-100 text-emerald-800 font-bold text-2xl sm:text-3xl">
              {initials}
            </AvatarFallback>
          </Avatar>

          <CardHeader className="p-0 mt-3.5 space-y-1 items-center">
            <CardTitle className="text-lg sm:text-xl font-bold text-slate-900 flex items-center justify-center gap-2">
              <UserIcon className="h-4 w-4 text-emerald-700 shrink-0" />
              <span>Informations personnelles et coordonnées</span>
            </CardTitle>
            <CardDescription className="text-xs sm:text-sm text-slate-500">
              Domaine Chasse - Compte directement rattaché à vos zones amodiées.
            </CardDescription>
          </CardHeader>
        </div>

        <CardContent className="p-5 sm:p-6 space-y-4 overflow-y-auto min-h-0 subtle-scrollbar">
          {!editMode ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm">
              <div className="rounded-xl border border-slate-100 bg-slate-50/75 p-4">
                <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  Nom / Raison sociale
                </div>
                <div className="font-semibold text-slate-900 mt-1 text-base">{displayName}</div>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50/75 p-4">
                <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  Société / GIE
                </div>
                <div className="font-semibold text-slate-900 mt-1 text-base">{me?.companyName || "-"}</div>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50/75 p-4">
                <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                  <Phone className="h-3.5 w-3.5 text-emerald-600" /> Téléphone
                </div>
                <div className="font-semibold text-slate-900 mt-1 text-base">
                  {me?.phone ? formatSenegalPhone(me.phone) : user?.phone ? formatSenegalPhone(user.phone) : "-"}
                </div>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50/75 p-4">
                <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 text-emerald-600" /> Email
                </div>
                <div className="font-semibold text-slate-900 mt-1 text-base break-all">
                  {me?.email || user?.email || "-"}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Champs identitaires en lecture seule */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3">
                  <div className="text-[11px] uppercase tracking-wide text-slate-500">Nom / Raison sociale</div>
                  <div className="font-semibold text-slate-800 mt-0.5">{displayName}</div>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3">
                  <div className="text-[11px] uppercase tracking-wide text-slate-500">Société / GIE</div>
                  <div className="font-semibold text-slate-800 mt-0.5">{me?.companyName || "-"}</div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="space-y-1.5">
                  <Label className="text-xs">Téléphone</Label>
                  <Input
                    value={phone}
                    onChange={(e) => setPhone(formatSenegalPhone(e.target.value))}
                    placeholder="77 123 45 67"
                    maxLength={12}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Email</Label>
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="contact@exemple.sn"
                  />
                </div>
              </div>

              <div className="border-t border-slate-100 pt-3.5 space-y-3">
                <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 text-emerald-700" />
                  Changer le mot de passe (optionnel)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Nouveau mot de passe</Label>
                    <div className="relative">
                      <Input
                        type={showPassword ? "text" : "password"}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Laisser vide pour conserver"
                        className="pr-9"
                        autoComplete="new-password"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        tabIndex={-1}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Confirmer le mot de passe</Label>
                    <div className="relative">
                      <Input
                        type={showConfirmPassword ? "text" : "password"}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Confirmer"
                        className="pr-9"
                        autoComplete="new-password"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        tabIndex={-1}
                      >
                        {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setEditMode(false);
                    setPassword("");
                    setConfirmPassword("");
                  }}
                >
                  Annuler
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="bg-emerald-700 hover:bg-emerald-800 gap-1.5"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate()}
                >
                  {saveMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  Enregistrer
                </Button>
              </div>
            </div>
          )}
        </CardContent>
        </Card>

        <DeleteMyAccountSection roleLabel="votre compte Amodiataire" />
      </div>
    </div>
  );
}
