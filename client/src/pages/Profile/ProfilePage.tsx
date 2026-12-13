import {
  PasswordMatchIndicator,
  PasswordStrengthMeter,
} from "@/components/auth/PasswordStrengthMeter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import AgentTopHeader from "@/components/layout/AgentTopHeader";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Award,
  BadgeCheck,
  Building2,
  Compass,
  Edit3,
  Eye,
  EyeOff,
  Layers,
  Lock,
  Mail,
  MapPin,
  Phone,
  Shield,
  Target,
  User as UserIcon,
  UserCheck,
  Users,
} from "lucide-react";
import React, { Suspense, useEffect, useState } from "react";
import { lazyWithRetry as lazy } from "@/utils/lazyWithRetry";

// Import dynamique des composants de profil
const HunterProfilePage = lazy(() => import("./HunterProfilePage"));
const GuideProfilePage = lazy(() => import("./GuideProfilePage"));
const AmodiataireProfilePage = lazy(() => import("./AmodiataireProfilePage"));

const DOMAIN_DISPLAY: Record<string, string> = {
  CHASSE: "Gestion de la Faune (Chasse)",
  REBOISEMENT: "Reboisement & Pépinières",
  "PRODUITS FORESTIERS": "Produits Forestiers",
  ALERTE: "Alerte Terrain",
};

function formatGenreLabel(genre?: string | null): string {
  const g = String(genre || "").trim().toUpperCase();
  if (!g) return "Non défini";
  if (g === "H" || g === "M" || g === "HOMME" || g === "MASCULIN") return "Homme";
  if (g === "F" || g === "FEMME" || g === "FEMININ" || g === "FÉMININ") return "Femme";
  return String(genre).trim();
}

export default function ProfilePage() {
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();

  const [editMode, setEditMode] = useState(false);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [pendingNewEmail, setPendingNewEmail] = useState<string | null>(null);
  const [emailChangeCode, setEmailChangeCode] = useState("");
  const [isEmailChangeSubmitting, setIsEmailChangeSubmitting] = useState(false);

  const formatPhoneNumber = (value: string) => {
    const numbers = value.replace(/\D/g, "");
    const truncated = numbers.slice(0, 9);
    if (truncated.length <= 2) return truncated;
    if (truncated.length <= 5) return `${truncated.slice(0, 2)} ${truncated.slice(2)}`;
    if (truncated.length <= 7) return `${truncated.slice(0, 2)} ${truncated.slice(2, 5)} ${truncated.slice(5)}`;
    return `${truncated.slice(0, 2)} ${truncated.slice(2, 5)} ${truncated.slice(5, 7)} ${truncated.slice(7)}`;
  };

  type ExtendedUser = typeof user extends infer U
    ? U & {
        matricule?: string | null;
        serviceLocation?: string | null;
        sector?: string | null;
        department?: string | null;
        departement?: string | null;
        arrondissement?: string | null;
        commune?: string | null;
        assignmentPost?: string | null;
        region?: string | null;
        zone?: string | null;
        grade?: string | null;
        genre?: string | null;
      }
    : never;
  const profile = (user || {}) as ExtendedUser;

  useEffect(() => {
    if (!user) return;
    setEmail(user.email || "");
    setPhone(user.phone || "");
  }, [user]);

  const updateMyProfileMutation = useMutation({
    mutationFn: async (data: Record<string, any>) => {
      if (!user) throw new Error("Utilisateur introuvable");
      return apiRequest({
        url: `/api/users/${user.id}`,
        method: "PUT",
        data,
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["/api/users/agents"] });
      await refreshUser();
      toast({ title: "Profil mis à jour" });
      setEditMode(false);
      setCurrentPassword("");
      setShowCurrentPassword(false);
      setPassword("");
      setConfirmPassword("");
      setShowPassword(false);
      setShowConfirmPassword(false);
    },
    onError: (e: any) => {
      toast({
        title: "Erreur",
        description: String(e?.message || "Mise à jour impossible"),
        variant: "destructive",
      });
    },
  });

  useEffect(() => {
    document.title = "Mon Profil | SCoDiPP - Système de Contrôle";
  }, []);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("profile:edit-state", { detail: editMode }));
  }, [editMode]);

  useEffect(() => {
    const handleProfileEdit = () => {
      setEditMode(true);
    };
    window.addEventListener("profile:edit", handleProfileEdit);
    return () => window.removeEventListener("profile:edit", handleProfileEdit);
  }, []);

  if (!user) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-emerald-600" />
      </div>
    );
  }

  if (user.role === "hunter") {
    return (
      <div className="fixed inset-0 flex flex-col bg-slate-50">
        <AgentTopHeader />
        <div className="flex-1 overflow-y-auto overscroll-contain pb-20">
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center p-8">
                <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-emerald-600" />
              </div>
            }
          >
            <HunterProfilePage />
          </Suspense>
        </div>
      </div>
    );
  }

  if (user.role === "hunting-guide") {
    return (
      <div className="fixed inset-0 flex flex-col bg-slate-50">
        <AgentTopHeader />
        <div className="flex-1 overflow-y-auto overscroll-contain pb-20">
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center p-8">
                <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-emerald-600" />
              </div>
            }
          >
            <GuideProfilePage />
          </Suspense>
        </div>
      </div>
    );
  }

  if (user.role === "amodiataire") {
    return (
      <div className="w-full min-h-[calc(100vh-4rem)] bg-slate-50/70">
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center p-8">
              <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-emerald-600" />
            </div>
          }
        >
          <AmodiataireProfilePage />
        </Suspense>
      </div>
    );
  }

  // Profil Administrateurs & Agents
  const _profileDomain = (typeof window !== "undefined" ? localStorage.getItem("domain") || "" : "").toUpperCase().trim();
  const isAlerteDomain =
    _profileDomain === "ALERTE" ||
    (_profileDomain !== "CHASSE" &&
      _profileDomain !== "REBOISEMENT" &&
      Boolean((user as any)?.isDefaultRole || (user as any)?.isSupervisorRole));

  const initials =
    ((user?.firstName?.[0] || "") + (user?.lastName?.[0] || "")).toUpperCase() ||
    (user?.username?.[0] || "A").toUpperCase();
  const fullName = [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim() || user?.username || "Agent";

  const roleCode = String(user.role || "").toLowerCase();
  const serviceLoc = String(profile.serviceLocation || "").trim();
  const departement = String(profile.departement || profile.department || "").trim();
  const region = String(profile.region || "").trim();
  const arrondissement = String(profile.arrondissement || "").trim();

  const resolvedRoleLabel = (() => {
    if ((user as any)?.isSuperAdmin) return "Super-Administrateur";
    if ((user as any)?.roleMetierLabel) return String((user as any).roleMetierLabel);
    if (roleCode === "admin") return "Administrateur";
    if (roleCode === "agent") return serviceLoc || "Agent Régional (IREF)";
    if (roleCode === "sub-agent") return serviceLoc || "Agent Secteur";
    return "Agent";
  })();

  const perimeterLabel = (() => {
    if ((user as any)?.isSuperAdmin) return "Système Global";
    if (roleCode === "admin") return "National";
    if (roleCode === "agent") return region ? `Région - ${region}` : "Régional";
    if (roleCode === "sub-agent") {
      const isSousSecteur = serviceLoc.toLowerCase().includes("sous-secteur") || serviceLoc.toLowerCase().includes("sous secteur");
      if (isSousSecteur) {
        return arrondissement || departement ? `Sous-secteur - ${arrondissement || departement}` : "Sous-secteur";
      }
      return departement ? `Secteur - ${departement}` : region ? `Secteur - ${region}` : "Secteur";
    }
    return region || "Non défini";
  })();

  const roleHeadline = (() => {
    const base = resolvedRoleLabel.toUpperCase();
    if ((user as any)?.isSuperAdmin) return base;
    if (roleCode === "admin") return `${base} • NATIONAL`;
    if (roleCode === "agent") return region ? `${base} • RÉGION ${region.toUpperCase()}` : `${base} • RÉGIONAL`;
    if (roleCode === "sub-agent") {
      const zone = arrondissement || departement || region;
      return zone ? `${base} • ${zone.toUpperCase()}` : `${base} • SECTEUR`;
    }
    return base;
  })();

  const activeDomainLabel = DOMAIN_DISPLAY[_profileDomain] || (_profileDomain || "Plateforme SCoDi");

  const affectationSummary = Array.from(
    new Set([region, departement, arrondissement, profile.commune].map((v) => String(v || "").trim()).filter(Boolean))
  ).join(" • ");

  return (
    <main
      className={
        isAlerteDomain
          ? "fixed inset-0 flex flex-col overflow-hidden bg-slate-50"
          : "w-full pb-12"
      }
    >
      {isAlerteDomain && <AgentTopHeader />}

      <div
        className={
          isAlerteDomain
            ? "flex-1 overflow-y-auto overflow-x-hidden subtle-scrollbar overscroll-contain"
            : ""
        }
      >
        <div className={`w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 ${isAlerteDomain ? "pb-24" : ""}`}>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* COLONNE GAUCHE : Carte d'identité & rattachement */}
            <aside className="lg:col-span-4 bg-white rounded-3xl shadow-sm border border-slate-200/80 overflow-hidden">
              <div className="relative h-24 bg-gradient-to-b from-slate-50 via-emerald-50/35 to-emerald-50/60">
                <div className="absolute top-3.5 right-4 z-10">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-100/90 text-emerald-800 border border-emerald-200/90 shadow-sm">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    Actif
                  </span>
                </div>
                <svg
                  viewBox="0 0 400 36"
                  preserveAspectRatio="none"
                  className="absolute bottom-0 left-0 w-full h-9 block"
                  aria-hidden="true"
                >
                  <path
                    d="M0,12 C90,34 150,2 200,16 C250,30 310,4 400,20 L400,36 L0,36 Z"
                    fill="#ffffff"
                  />
                  <path
                    d="M0,12 C90,34 150,2 200,16 C250,30 310,4 400,20"
                    fill="none"
                    stroke="#a7f3d0"
                    strokeWidth="2"
                  />
                </svg>
              </div>

              <div className="relative z-10 px-6 pb-6 -mt-12 flex flex-col items-center text-center">
                <div className="w-24 h-24 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center border-4 border-white shadow-md text-2xl font-bold tracking-wide">
                  {initials}
                </div>

                <h1 className="mt-3 text-xl font-bold text-slate-900">{fullName}</h1>
                <p className="text-xs font-semibold tracking-wide text-emerald-700 mt-1">
                  {roleHeadline}
                </p>

                <div className="flex flex-wrap items-center justify-center gap-2 mt-3">
                  {profile.grade && (
                    <Badge className="bg-emerald-50 text-emerald-800 border border-emerald-200 font-medium">
                      Grade : {profile.grade}
                    </Badge>
                  )}
                  {profile.matricule && (
                    <Badge variant="outline" className="text-slate-700 border-slate-200 bg-slate-50 font-medium">
                      Matricule : {profile.matricule}
                    </Badge>
                  )}
                </div>

                <div className="w-full mt-6 pt-5 border-t border-slate-100 space-y-3 text-left">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-slate-500 flex items-center gap-2">
                      <UserCheck className="w-4 h-4 text-emerald-600" />
                      Identifiant
                    </span>
                    <span className="font-semibold text-slate-800">{user.username}</span>
                  </div>

                  <div className="flex items-center justify-between text-sm">
                    <span className="text-slate-500 flex items-center gap-2">
                      <Target className="w-4 h-4 text-emerald-600" />
                      Périmètre
                    </span>
                    <span className="font-semibold text-slate-800 text-right">{perimeterLabel}</span>
                  </div>

                  <div className="flex items-center justify-between text-sm gap-2">
                    <span className="text-slate-500 flex items-center gap-2 shrink-0">
                      <Layers className="w-4 h-4 text-emerald-600" />
                      Domaine
                    </span>
                    <span className="font-semibold text-slate-800 text-right truncate">
                      {activeDomainLabel}
                    </span>
                  </div>
                </div>

                {!isAlerteDomain && !editMode && (
                  <Button
                    className="w-full mt-6 rounded-2xl py-5 text-sm font-semibold shadow-sm bg-emerald-600 hover:bg-emerald-700 gap-2"
                    onClick={() => setEditMode(true)}
                  >
                    <Edit3 className="w-4 h-4" />
                    Modifier mon profil
                  </Button>
                )}
              </div>
            </aside>

            {/* COLONNE DROITE : Fiche détaillée ou Formulaire d'édition */}
            <section className="lg:col-span-8 space-y-6">
              {!editMode ? (
                <>
                  {/* Bloc 1 : Coordonnées & Identité */}
                  <div className="bg-white rounded-3xl shadow-sm border border-slate-200/80 p-6">
                    <div className="flex items-center justify-between mb-5">
                      <div>
                        <h2 className="text-base font-bold text-slate-900">Coordonnées et identité</h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Informations personnelles et coordonnées de contact
                        </p>
                      </div>
                      <BadgeCheck className="w-5 h-5 text-emerald-600" />
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <InfoItem icon={<UserIcon />} label="Nom complet" value={fullName} />
                      <InfoItem icon={<Mail />} label="Email" value={user.email || "Non défini"} />
                      <InfoItem icon={<Phone />} label="Téléphone" value={user.phone || "Non défini"} />
                      <InfoItem icon={<Users />} label="Genre" value={formatGenreLabel(profile.genre)} />
                      {isAlerteDomain && (
                        <InfoItem icon={<Lock />} label="Code secret" value="••••••••" />
                      )}
                    </div>
                  </div>

                  {/* Bloc 2 : Affectation & Rattachement */}
                  <div className="bg-white rounded-3xl shadow-sm border border-slate-200/80 p-6">
                    <div className="flex items-center justify-between mb-5">
                      <div>
                        <h2 className="text-base font-bold text-slate-900">Affectation et rattachement</h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Statut administratif, grade et circonscription territoriale
                        </p>
                      </div>
                      <Shield className="w-5 h-5 text-emerald-600" />
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <InfoItem icon={<Shield />} label="Matricule" value={profile.matricule || "Non défini"} />
                      <InfoItem icon={<Award />} label="Grade" value={profile.grade || "Non défini"} />
                      <InfoItem icon={<BadgeCheck />} label="Fonction / Rôle" value={resolvedRoleLabel} />
                      <InfoItem icon={<Building2 />} label="Lieu de service" value={serviceLoc || "Non défini"} />
                      <InfoItem icon={<MapPin />} label="Région" value={region || "Non définie"} />
                      <InfoItem
                        icon={<Compass />}
                        label="Secteur / Circonscription"
                        value={affectationSummary || departement || "Non défini"}
                      />
                    </div>
                  </div>
                </>
              ) : (
                /* MODE EDITION */
                <div className="bg-white rounded-3xl shadow-sm border border-slate-200/80 p-6 space-y-6">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Modifier mes informations</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Mettez à jour vos coordonnées ou votre mot de passe d&apos;accès
                    </p>
                  </div>

                  <div className="grid gap-5 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label className="text-slate-600 ml-1">Email</Label>
                      <Input
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="rounded-xl border-slate-200 focus:ring-emerald-500 h-11"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label className="text-slate-600 ml-1">Téléphone</Label>
                      <Input
                        value={phone}
                        onChange={(e) => setPhone(formatPhoneNumber(e.target.value))}
                        className="rounded-xl border-slate-200 focus:ring-emerald-500 h-11"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label className="text-slate-600 ml-1">
                        {isAlerteDomain ? "Nouveau code secret" : "Nouveau mot de passe"}
                      </Label>
                      <div className="relative">
                        <Input
                          type={showPassword ? "text" : "password"}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="rounded-xl border-slate-200 focus:ring-emerald-500 h-11 pr-12"
                          placeholder="Laisser vide pour ne pas changer"
                        />
                        <button
                          type="button"
                          className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                          onClick={() => setShowPassword(!showPassword)}
                        >
                          {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                      <PasswordStrengthMeter password={password} />
                    </div>

                    {password && (
                      <div className="space-y-2 animate-in slide-in-from-top-2 duration-200">
                        <Label className="text-slate-600 ml-1">
                          {isAlerteDomain ? "Confirmer le code secret" : "Confirmer le mot de passe"}
                        </Label>
                        <div className="relative">
                          <Input
                            type={showConfirmPassword ? "text" : "password"}
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            className={`rounded-xl h-11 pr-12 ${
                              confirmPassword
                                ? password === confirmPassword
                                  ? "border-emerald-500 focus:ring-emerald-500"
                                  : "border-red-500 focus:ring-red-500"
                                : "border-slate-200 focus:ring-emerald-500"
                            }`}
                          />
                          <button
                            type="button"
                            className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                            onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                          >
                            {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                          </button>
                        </div>
                        <PasswordMatchIndicator password={password} confirmPassword={confirmPassword} />
                      </div>
                    )}

                    {(email.trim().toLowerCase() !== String(user.email || "").trim().toLowerCase() || Boolean(password)) && (
                      <div className="space-y-2 sm:col-span-2 animate-in slide-in-from-top-2 duration-200">
                        <Label className="text-slate-700 font-medium ml-1">
                          {isAlerteDomain ? "Code secret actuel (requis pour confirmer)" : "Mot de passe actuel (requis pour confirmer)"}
                        </Label>
                        <div className="relative">
                          <Input
                            type={showCurrentPassword ? "text" : "password"}
                            autoComplete="current-password"
                            value={currentPassword}
                            onChange={(e) => setCurrentPassword(e.target.value)}
                            placeholder={isAlerteDomain ? "Saisissez votre code secret actuel" : "Saisissez votre mot de passe actuel"}
                            className="rounded-xl border-amber-300 focus:ring-emerald-500 h-11 pr-12"
                          />
                          <button
                            type="button"
                            className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                            onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                          >
                            {showCurrentPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {pendingNewEmail && (
                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-3 animate-in slide-in-from-top-2 duration-200">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-emerald-900">
                            Confirmez votre nouvelle adresse e-mail
                          </p>
                          <p className="text-xs text-emerald-800 mt-0.5">
                            Saisissez le code à 6 chiffres envoyé à <strong>{pendingNewEmail}</strong>. Une alerte sera également envoyée à votre ancienne adresse.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setPendingNewEmail(null);
                            setEmailChangeCode("");
                          }}
                          className="text-xs text-emerald-700 hover:underline shrink-0"
                        >
                          Annuler
                        </button>
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <Input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          placeholder="000000"
                          value={emailChangeCode}
                          onChange={(e) => setEmailChangeCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                          disabled={isEmailChangeSubmitting}
                          className="h-11 bg-white text-center font-mono text-lg tracking-[0.35em] sm:w-48"
                        />
                        <Button
                          type="button"
                          disabled={isEmailChangeSubmitting || emailChangeCode.length !== 6}
                          className="h-11 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white flex-1"
                          onClick={async () => {
                            setIsEmailChangeSubmitting(true);
                            try {
                              const res = await apiRequest<{ ok?: boolean; message?: string }>({
                                url: "/api/auth/confirm-email-change",
                                method: "POST",
                                data: { code: emailChangeCode },
                                silent: true,
                              });
                              await qc.invalidateQueries({ queryKey: ["/api/users/agents"] });
                              await refreshUser();
                              toast({
                                title: "Adresse e-mail confirmée",
                                description:
                                  res?.message ||
                                  "Votre nouvelle adresse e-mail est active. Une notification a été envoyée à l'ancienne adresse.",
                              });
                              setPendingNewEmail(null);
                              setEmailChangeCode("");
                              setCurrentPassword("");
                              setShowCurrentPassword(false);
                              setEditMode(false);
                            } catch (err: any) {
                              toast({
                                title: "Erreur",
                                description: String(err?.message || "Code invalide ou expiré."),
                                variant: "destructive",
                              });
                            } finally {
                              setIsEmailChangeSubmitting(false);
                            }
                          }}
                        >
                          {isEmailChangeSubmitting ? "Validation..." : "Confirmer la nouvelle adresse"}
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-3 pt-2 border-t border-slate-100">
                    <Button
                      variant="outline"
                      className="flex-1 rounded-2xl py-5 border-slate-200 text-slate-600"
                      onClick={() => {
                        setEditMode(false);
                        setCurrentPassword("");
                        setShowCurrentPassword(false);
                        setPassword("");
                        setConfirmPassword("");
                        setPendingNewEmail(null);
                        setEmailChangeCode("");
                      }}
                    >
                      Annuler
                    </Button>
                    <Button
                      className={`flex-[2] rounded-2xl py-5 font-semibold shadow-sm ${
                        isAlerteDomain
                          ? "bg-amber-600 hover:bg-amber-700"
                          : "bg-emerald-600 hover:bg-emerald-700"
                      }`}
                      disabled={updateMyProfileMutation.isPending || isEmailChangeSubmitting}
                      onClick={async () => {
                        const emailChanged =
                          email.trim().toLowerCase() !== String(user.email || "").trim().toLowerCase();
                        const phoneChanged =
                          phone.trim() !== String(user.phone || "").trim();
                        if (password && password !== confirmPassword) {
                          toast({
                            title: "Erreur",
                            description: "Les mots de passe ne correspondent pas",
                            variant: "destructive",
                          });
                          return;
                        }
                        if ((emailChanged || password) && !currentPassword.trim()) {
                          toast({
                            title: "Confirmation requise",
                            description: "Veuillez saisir votre mot de passe actuel pour confirmer cette modification.",
                            variant: "destructive",
                          });
                          return;
                        }

                        if (emailChanged) {
                          setIsEmailChangeSubmitting(true);
                          try {
                            const res = await apiRequest<{ ok?: boolean; pendingEmail?: string; message?: string }>({
                              url: "/api/auth/request-email-change",
                              method: "POST",
                              data: {
                                newEmail: email.trim(),
                                currentPassword,
                              },
                              silent: true,
                            });
                            setPendingNewEmail(res?.pendingEmail || email.trim().toLowerCase());
                            setEmailChangeCode("");
                            toast({
                              title: "Code de confirmation envoyé",
                              description:
                                res?.message ||
                                "Saisissez le code à 6 chiffres envoyé à votre nouvelle adresse e-mail.",
                            });
                            // Mettre à jour téléphone / mot de passe en parallèle s'ils ont aussi changé
                            if (phoneChanged || password) {
                              updateMyProfileMutation.mutate({
                                phone: phone.trim(),
                                ...(password ? { password, currentPassword } : {}),
                              });
                            }
                          } catch (err: any) {
                            toast({
                              title: "Erreur",
                              description: String(err?.message || "Impossible de demander le changement d'adresse e-mail."),
                              variant: "destructive",
                            });
                          } finally {
                            setIsEmailChangeSubmitting(false);
                          }
                          return;
                        }

                        updateMyProfileMutation.mutate({
                          phone: phone.trim(),
                          ...(password ? { password, currentPassword } : {}),
                        });
                      }}
                    >
                      {updateMyProfileMutation.isPending || isEmailChangeSubmitting
                        ? "Enregistrement..."
                        : email.trim().toLowerCase() !== String(user.email || "").trim().toLowerCase()
                          ? "Envoyer le code de confirmation"
                          : "Enregistrer"}
                    </Button>
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* Pied de page branding SCoDi (pages profil uniquement, style tampon) */}
          <div className="mt-8 flex flex-col items-center justify-center gap-0.5 select-none pointer-events-none">
            <img
              src="/logo-scodi.png"
              alt="SCoDi"
              className="h-14 w-auto object-contain opacity-45 grayscale contrast-125 mix-blend-multiply"
            />
            <span className="text-[11px] font-semibold text-slate-400/90 tracking-widest">v1.0</span>
          </div>
        </div>
      </div>
    </main>
  );
}

/**
 * Petit composant interne pour afficher une ligne d'info
 */
function InfoItem({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-3.5 p-3.5 rounded-2xl bg-slate-50/80 border border-slate-100">
      <div className="w-10 h-10 rounded-xl bg-white flex items-center justify-center text-emerald-600 shadow-sm shrink-0 border border-slate-100">
        {icon && React.cloneElement(icon as React.ReactElement, { size: 18 })}
      </div>
      <div className="text-left min-w-0">
        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">{label}</p>
        <p className="text-sm font-semibold text-slate-800 truncate">{value}</p>
      </div>
    </div>
  );
}
