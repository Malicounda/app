import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { formatSenegalPhone, isValidSenegalPhone } from "@/utils/phone";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Award,
  Bell,
  Building2,
  Camera,
  CheckCircle2,
  Edit3,
  Eye,
  EyeOff,
  FileCheck2,
  Home,
  Loader2,
  Lock,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Save,
  ShieldCheck,
  Trees,
  User as UserIcon,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";

interface AmodiataireMe {
  id: number;
  userId?: number | null;
  name: string;
  companyName?: string | null;
  phone?: string | null;
  email?: string | null;
  idNumber?: string | null;
  photo?: string | null;
  region?: string | null;
  departement?: string | null;
  commune?: string | null;
  address?: string | null;
  notes?: string | null;
  isActive?: boolean;
  createdAt?: string | null;
}

export default function AmodiataireProfilePage() {
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();

  const [editMode, setEditMode] = useState(false);
  const [companyName, setCompanyName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [commune, setCommune] = useState("");
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);

  const { data: me, isLoading } = useQuery<AmodiataireMe>({
    queryKey: ["/api/amodiataires/me"],
    queryFn: async () => {
      const res = await fetch("/api/amodiataires/me", { credentials: "include" });
      if (!res.ok) throw new Error("Impossible de charger votre fiche amodiataire");
      return res.json();
    },
    enabled: Boolean(user?.id),
  });

  const { data: dashboard } = useQuery<any>({
    queryKey: ["/api/amodiataires/dashboard", me?.id],
    queryFn: async () => {
      const res = await fetch(`/api/amodiataires/${me!.id}/dashboard`, { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
    enabled: Boolean(me?.id),
  });

  useEffect(() => {
    if (!me) return;
    setCompanyName(me.companyName || "");
    setPhone(me.phone ? formatSenegalPhone(me.phone) : "");
    setEmail(me.email || user?.email || "");
    setCommune(me.commune || "");
    setAddress(me.address || "");
  }, [me, user?.email]);

  useEffect(() => {
    return () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview);
    };
  }, [photoPreview]);

  const updateMutation = useMutation({
    mutationFn: async () => {
      if (phone.trim() && !isValidSenegalPhone(phone)) {
        throw new Error("Le numéro de téléphone doit contenir exactement 9 chiffres (ex: 77 123 45 67).");
      }
      if (password.trim()) {
        if (password.trim().length < 6) {
          throw new Error("Le mot de passe doit contenir au moins 6 caractères.");
        }
        if (password !== confirmPassword) {
          throw new Error("La confirmation du mot de passe ne correspond pas.");
        }
      }

      const fd = new FormData();
      fd.append("companyName", companyName.trim());
      fd.append("phone", phone.trim());
      fd.append("email", email.trim());
      fd.append("commune", commune.trim());
      fd.append("address", address.trim());
      if (password.trim()) fd.append("password", password.trim());
      if (photoFile) fd.append("photo", photoFile);

      const res = await fetch("/api/amodiataires/me/profile", {
        method: "PUT",
        credentials: "include",
        body: fd,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body?.message || "Impossible de mettre à jour le profil");
      }
      return body;
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/amodiataires/me"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/amodiataires/dashboard"] }),
      ]);
      await refreshUser();
      window.dispatchEvent(new Event("hunter:photo-updated"));
      setEditMode(false);
      setPassword("");
      setConfirmPassword("");
      setPhotoFile(null);
      if (photoPreview) {
        URL.revokeObjectURL(photoPreview);
        setPhotoPreview(null);
      }
      toast({
        title: "Profil mis à jour",
        description: "Vos informations personnelles ont été enregistrées avec succès.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Erreur",
        description: err?.message || "Mise à jour impossible",
        variant: "destructive",
      });
    },
  });

  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center p-10">
        <Loader2 className="h-8 w-8 animate-spin text-emerald-700" />
      </div>
    );
  }

  const displayName =
    me?.name || [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim() || user?.username || "Amodiataire";
  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("") || "AM";
  const zones: any[] = Array.isArray(dashboard?.zones) ? dashboard.zones : [];
  const latestLicence = Array.isArray(dashboard?.licences) && dashboard.licences.length > 0 ? dashboard.licences[0] : null;
  const totalSuperficie = zones.reduce((acc, z) => acc + (Number(z.superficieHa) || 0), 0);

  return (
    <div className="w-full max-w-6xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-5 pb-24">
      {/* Barre d'actions rapides */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Award className="h-5 w-5 sm:h-6 sm:w-6 text-emerald-700" />
            Mon Profil Amodiataire
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Consultez et mettez à jour vos informations personnelles, vos zones amodiées et vos accès.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setLocation("/amodiataire")} className="gap-1.5">
            <Home className="h-4 w-4 text-emerald-700" />
            Mon Espace
          </Button>
          <Button variant="outline" size="sm" onClick={() => setLocation("/sms")} className="gap-1.5">
            <MessageSquare className="h-4 w-4 text-blue-600" />
            Messagerie SMS
          </Button>
          <Button variant="outline" size="sm" onClick={() => setLocation("/alerts")} className="gap-1.5">
            <Bell className="h-4 w-4 text-amber-600" />
            Alertes
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Colonne gauche : Identité & résumé zones */}
        <Card className="lg:col-span-4 border-slate-200 shadow-sm overflow-hidden rounded-2xl">
          <div className="h-20 bg-gradient-to-r from-[#0b3d2e] via-emerald-700 to-emerald-600 relative">
            <div className="absolute top-3 right-3">
              <Badge className="bg-white/95 text-emerald-800 border-emerald-200 font-semibold text-xs">
                <CheckCircle2 className="h-3.5 w-3.5 mr-1 text-emerald-600" />
                Compte Actif
              </Badge>
            </div>
          </div>
          <CardContent className="px-5 pb-6 -mt-10 flex flex-col items-center text-center">
            <div className="relative">
              <Avatar className="h-20 w-20 border-4 border-white shadow-md">
                <AvatarImage src={photoPreview || me?.photo || undefined} alt={displayName} />
                <AvatarFallback className="bg-emerald-100 text-emerald-800 font-bold text-xl">
                  {initials}
                </AvatarFallback>
              </Avatar>
              {editMode && (
                <label className="absolute -bottom-1 -right-1 h-8 w-8 rounded-full bg-emerald-700 text-white flex items-center justify-center cursor-pointer shadow hover:bg-emerald-800 transition-colors">
                  <Camera className="h-4 w-4" />
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      setPhotoFile(f);
                      if (photoPreview) URL.revokeObjectURL(photoPreview);
                      setPhotoPreview(f ? URL.createObjectURL(f) : null);
                    }}
                  />
                </label>
              )}
            </div>

            <h2 className="mt-3 text-lg font-bold text-slate-900">{displayName}</h2>
            {me?.companyName && (
              <p className="text-xs font-medium text-slate-600 flex items-center gap-1 mt-0.5">
                <Building2 className="h-3.5 w-3.5 text-emerald-600" />
                {me.companyName}
              </p>
            )}
            <Badge variant="outline" className="mt-2 font-mono text-xs bg-slate-50">
              @{user?.username || "amodiataire"}
            </Badge>

            <div className="w-full mt-5 pt-4 border-t border-slate-100 space-y-2.5 text-left text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                  Localisation
                </span>
                <span className="font-semibold text-slate-800 text-right">
                  {[me?.region, me?.departement].filter(Boolean).join(" • ") || "Non définie"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 flex items-center gap-1.5">
                  <Trees className="h-3.5 w-3.5 text-emerald-600" />
                  Zones amodiées
                </span>
                <span className="font-semibold text-slate-800">
                  {zones.length} zone{zones.length > 1 ? "s" : ""} ({totalSuperficie.toLocaleString("fr-FR")} Ha)
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 flex items-center gap-1.5">
                  <FileCheck2 className="h-3.5 w-3.5 text-emerald-600" />
                  Licence active
                </span>
                <span className="font-semibold text-emerald-700 font-mono">
                  {latestLicence?.licence_number || latestLicence?.licenceNumber || "En attente"}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Colonne droite : Détails personnels & sécurité */}
        <div className="lg:col-span-8 space-y-5">
          <Card className="border-slate-200 shadow-sm rounded-2xl">
            <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <UserIcon className="h-4 w-4 text-emerald-700" />
                  Informations personnelles &amp; coordonnées
                </CardTitle>
                <CardDescription className="text-xs">
                  Domaine Chasse — Compte directement rattaché à vos zones amodiées.
                </CardDescription>
              </div>
              {!editMode ? (
                <Button size="sm" variant="outline" onClick={() => setEditMode(true)} className="gap-1.5">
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
                    setPhotoFile(null);
                    if (photoPreview) {
                      URL.revokeObjectURL(photoPreview);
                      setPhotoPreview(null);
                    }
                  }}
                  className="gap-1 text-slate-500"
                >
                  <X className="h-3.5 w-3.5" />
                  Annuler
                </Button>
              )}
            </CardHeader>

            <CardContent className="space-y-4">
              {!editMode ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500">Nom / Raison sociale</div>
                    <div className="font-semibold text-slate-900 mt-0.5">{displayName}</div>
                  </div>
                  <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500">Société / GIE</div>
                    <div className="font-semibold text-slate-900 mt-0.5">{me?.companyName || "—"}</div>
                  </div>
                  <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500 flex items-center gap-1">
                      <Phone className="h-3 w-3 text-emerald-600" /> Téléphone
                    </div>
                    <div className="font-semibold text-slate-900 mt-0.5">{me?.phone || user?.phone || "—"}</div>
                  </div>
                  <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500 flex items-center gap-1">
                      <Mail className="h-3 w-3 text-emerald-600" /> Email
                    </div>
                    <div className="font-semibold text-slate-900 mt-0.5 break-all">{me?.email || user?.email || "—"}</div>
                  </div>
                  <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500">Région / Département</div>
                    <div className="font-semibold text-slate-900 mt-0.5">
                      {[me?.region, me?.departement].filter(Boolean).join(" — ") || "—"}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500">Commune / Adresse</div>
                    <div className="font-semibold text-slate-900 mt-0.5">
                      {[me?.commune, me?.address].filter(Boolean).join(" • ") || "—"}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Label className="text-xs">Société / GIE</Label>
                      <Input
                        value={companyName}
                        onChange={(e) => setCompanyName(e.target.value)}
                        placeholder="Ex: GIE / Société"
                        className="mt-1 h-9"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">Téléphone (9 chiffres)</Label>
                      <Input
                        type="tel"
                        inputMode="numeric"
                        maxLength={12}
                        value={phone}
                        onChange={(e) => setPhone(formatSenegalPhone(e.target.value))}
                        placeholder="XX XXX XX XX"
                        className="mt-1 h-9"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">Adresse email</Label>
                      <Input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="contact@exemple.sn"
                        className="mt-1 h-9"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">Commune</Label>
                      <Input
                        value={commune}
                        onChange={(e) => setCommune(e.target.value)}
                        placeholder="Commune"
                        className="mt-1 h-9"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Label className="text-xs">Adresse</Label>
                      <Input
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="Adresse complète"
                        className="mt-1 h-9"
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3.5 space-y-3">
                    <p className="text-xs font-semibold text-emerald-900 flex items-center gap-1.5">
                      <Lock className="h-3.5 w-3.5" />
                      Changer le mot de passe (optionnel)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <Label className="text-xs">Nouveau mot de passe</Label>
                        <div className="relative mt-1">
                          <Input
                            type={showPassword ? "text" : "password"}
                            autoComplete="new-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Min. 6 caractères"
                            className="h-9 pr-9 bg-white"
                          />
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => setShowPassword((v) => !v)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                          >
                            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </div>
                      <div>
                        <Label className="text-xs">Confirmer le mot de passe</Label>
                        <div className="relative mt-1">
                          <Input
                            type={showConfirmPassword ? "text" : "password"}
                            autoComplete="new-password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder="Confirmer"
                            className="h-9 pr-9 bg-white"
                          />
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => setShowConfirmPassword((v) => !v)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                          >
                            {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      className="bg-emerald-700 hover:bg-emerald-800 gap-1.5"
                      disabled={updateMutation.isPending}
                      onClick={() => updateMutation.mutate()}
                    >
                      {updateMutation.isPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Save className="h-4 w-4" />
                      )}
                      Enregistrer les modifications
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Zones amodiées rattachées */}
          <Card className="border-slate-200 shadow-sm rounded-2xl">
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-700" />
                Mes Zones Amodiées ({zones.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {zones.length === 0 ? (
                <p className="text-sm text-slate-500 py-4 text-center">
                  Aucune zone amodiée rattachée pour le moment.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {zones.map((z: any) => (
                    <div
                      key={z.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 flex flex-col justify-between gap-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-semibold text-sm text-slate-900">{z.name}</div>
                        <Badge className="bg-emerald-50 text-emerald-800 border-emerald-200 text-[11px]">
                          {Number(z.superficieHa || 0).toLocaleString("fr-FR")} Ha
                        </Badge>
                      </div>
                      <div className="text-xs text-slate-500">
                        {[z.region, z.departement, z.commune].filter(Boolean).join(" • ") || "Localisation non définie"}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
