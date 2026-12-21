import { useAuth } from '@/contexts/AuthContext';
import { citesFetch } from '@/lib/citesFetch';
import { compressImageFileToDataUrlWebp } from '@/lib/imageCompression';
import {
  CITES_IDENTITY_DOC_TYPES,
  evaluateApplicantIdentityCompleteness,
  getLocalIsoDate,
  getTomorrowDate,
  isCitesValidUntilAfterRequestDate,
  type CitesReferenceItem,
} from '@shared/cites';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DatePickerInput } from '@/components/ui/date-input';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Eye,
  EyeOff,
  KeyRound,
  RotateCcw,
  Save,
  ShieldCheck,
  Upload,
  User,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

interface CitesProfileDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  myProfile?: {
    photoData?: string | null;
    pendingPhotoData?: string | null;
    photoStatus?: string;
  } | null;
  isApplicantOnly?: boolean;
  applicantProfile?: any | null;
  identityDocTypes?: CitesReferenceItem[];
  onProfileUpdated?: () => void;
}

type CaptureSide = 'front' | 'back';

export default function CitesProfileDrawer({
  open,
  onOpenChange,
  myProfile,
  isApplicantOnly = false,
  applicantProfile,
  identityDocTypes = [],
  onProfileUpdated,
}: CitesProfileDrawerProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [photoBusy, setPhotoBusy] = useState(false);
  const [pwdOpen, setPwdOpen] = useState(!isApplicantOnly);
  const [pwdBusy, setPwdBusy] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);

  // Formulaire KYC pièce d'identité (demandeur)
  const effectiveDocTypes = useMemo(() => {
    const dbRows = identityDocTypes.filter((r) => r.category === 'IDENTITY_DOC_TYPE' && r.isActive !== false);
    if (dbRows.length > 0) {
      return dbRows.map((r) => ({
        code: r.code,
        label: r.label,
        requiresBack: Boolean(r.meta?.requiresBack),
      }));
    }
    return [...CITES_IDENTITY_DOC_TYPES];
  }, [identityDocTypes]);

  const [idDocumentType, setIdDocumentType] = useState('CNI');
  const [idDocumentExpiryDate, setIdDocumentExpiryDate] = useState('');
  const [expiryError, setExpiryError] = useState<string | null>(null);
  const [idDocumentNumber, setIdDocumentNumber] = useState('');
  const [idDocumentFrontData, setIdDocumentFrontData] = useState('');
  const [idDocumentBackData, setIdDocumentBackData] = useState('');
  const [kycSaving, setKycSaving] = useState(false);
  const [processingSide, setProcessingSide] = useState<CaptureSide | null>(null);

  // Caméra native guidée (getUserMedia plein cadre + fallback input capture="environment")
  const [cameraSide, setCameraSide] = useState<CaptureSide | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frontNativeCameraInputRef = useRef<HTMLInputElement | null>(null);
  const backNativeCameraInputRef = useRef<HTMLInputElement | null>(null);

  const selectedDocConfig = useMemo(
    () =>
      effectiveDocTypes.find((d) => d.code.toUpperCase() === idDocumentType.toUpperCase()) ||
      effectiveDocTypes[0] ||
      CITES_IDENTITY_DOC_TYPES[0],
    [effectiveDocTypes, idDocumentType]
  );
  const requiresBack = Boolean(selectedDocConfig?.requiresBack);
  const minExpiryDate = useMemo(() => getTomorrowDate(), []);

  useEffect(() => {
    if (!open) return;
    setExpiryError(null);
    setPwdOpen(!isApplicantOnly);
    if (applicantProfile) {
      setIdDocumentType(applicantProfile.idDocumentType || effectiveDocTypes[0]?.code || 'CNI');
      setIdDocumentExpiryDate(applicantProfile.idDocumentExpiryDate || '');
      setIdDocumentNumber(applicantProfile.idDocumentNumber || '');
      setIdDocumentFrontData(applicantProfile.idDocumentFrontData || '');
      setIdDocumentBackData(applicantProfile.idDocumentBackData || '');
    } else {
      setIdDocumentType(effectiveDocTypes[0]?.code || 'CNI');
    }
  }, [open, applicantProfile, effectiveDocTypes, isApplicantOnly]);

  const liveIdentityCheck = useMemo(
    () =>
      evaluateApplicantIdentityCompleteness(
        {
          idDocumentType,
          idDocumentNumber,
          idDocumentExpiryDate,
          idDocumentFrontData,
          idDocumentBackData: requiresBack ? idDocumentBackData : '',
        },
        effectiveDocTypes
      ),
    [
      idDocumentType,
      idDocumentNumber,
      idDocumentExpiryDate,
      idDocumentFrontData,
      idDocumentBackData,
      requiresBack,
      effectiveDocTypes,
    ]
  );

  const stopCameraStream = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {}
      }
      streamRef.current = null;
    }
    setCameraReady(false);
  };

  useEffect(() => {
    if (!cameraSide) {
      stopCameraStream();
      return;
    }
    let cancelled = false;
    const startStream = async () => {
      try {
        if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
          throw new Error('NO_GET_USER_MEDIA');
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
          setCameraReady(true);
        }
      } catch {
        // Fallback transparent vers la caméra native système (capture="environment")
        const fallbackSide = cameraSide;
        setCameraSide(null);
        setTimeout(() => {
          if (fallbackSide === 'front') frontNativeCameraInputRef.current?.click();
          else backNativeCameraInputRef.current?.click();
        }, 60);
      }
    };
    void startStream();
    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [cameraSide]);

  useEffect(() => {
    if (!open) {
      setCameraSide(null);
      stopCameraStream();
    }
  }, [open]);

  const handleCaptureFrame = () => {
    const video = videoRef.current;
    if (!video || !cameraSide || !video.videoWidth || !video.videoHeight) return;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    // Recadrage propre proportionnel au cadre guide (format ID-1 / passeport)
    const targetRatio = requiresBack ? 1.58 : 1.42;
    let cropW = vw * 0.9;
    let cropH = cropW / targetRatio;
    if (cropH > vh * 0.85) {
      cropH = vh * 0.85;
      cropW = cropH * targetRatio;
    }
    const sx = Math.max(0, (vw - cropW) / 2);
    const sy = Math.max(0, (vh - cropH) / 2);
    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(cropW, cropH));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(cropW * scale);
    canvas.height = Math.round(cropH * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/webp', 0.84) || canvas.toDataURL('image/jpeg', 0.85);
    if (cameraSide === 'front') {
      setIdDocumentFrontData(dataUrl);
    } else {
      setIdDocumentBackData(dataUrl);
    }
    setCameraSide(null);
    stopCameraStream();
    toast.success(
      cameraSide === 'front'
        ? requiresBack
          ? 'Photo Recto capturée.'
          : 'Photo du document capturée.'
        : 'Photo Verso capturée.'
    );
  };

  const handleIdImageFile = async (file: File | undefined, side: CaptureSide) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Veuillez sélectionner une image (JPG, PNG ou WEBP).');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      toast.error('Image trop volumineuse (max 12 Mo avant compression).');
      return;
    }
    setProcessingSide(side);
    try {
      const { dataUrl } = await compressImageFileToDataUrlWebp(file, {
        maxDimension: 1280,
        quality: 0.82,
      });
      if (side === 'front') setIdDocumentFrontData(dataUrl);
      else setIdDocumentBackData(dataUrl);
      toast.success(
        side === 'front'
          ? requiresBack
            ? 'Photo Recto chargée.'
            : 'Photo de la pièce chargée.'
          : 'Photo Verso chargée.'
      );
    } catch {
      toast.error("Impossible de traiter l'image sélectionnée.");
    } finally {
      setProcessingSide(null);
    }
  };

  const handleSaveIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!idDocumentExpiryDate || !isCitesValidUntilAfterRequestDate(idDocumentExpiryDate, getLocalIsoDate())) {
      const msg = "La date d'expiration doit être postérieure à aujourd'hui (pièce non expirée).";
      setExpiryError(msg);
      toast.error(msg);
      return;
    }
    if (!liveIdentityCheck.complete) {
      toast.error(liveIdentityCheck.missingReasons[0] || "Veuillez compléter votre pièce d'identité.");
      return;
    }
    setKycSaving(true);
    try {
      const res = await citesFetch('/api/cites/me/applicant-profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idDocumentType,
          idDocumentNumber: idDocumentNumber.trim().toUpperCase(),
          idDocumentExpiryDate,
          idDocumentFrontData,
          idDocumentBackData: requiresBack ? idDocumentBackData : '',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.message || "Impossible d'enregistrer votre pièce d'identité.");
        return;
      }
      toast.success("Profil d'identité enregistré. Vous pouvez maintenant déposer vos demandes CITES.");
      await queryClient.invalidateQueries({ queryKey: ['cites', 'applicant-profile'] });
      await queryClient.invalidateQueries({ queryKey: ['cites', 'capabilities'] });
      onProfileUpdated?.();
    } catch {
      toast.error('Erreur réseau.');
    } finally {
      setKycSaving(false);
    }
  };

  const handlePhotoUpload = (file: File) => {
    if (!file.type.startsWith('image/')) {
      toast.error('Veuillez choisir une image (JPG, PNG ou WEBP).');
      return;
    }
    if (file.size > 1 * 1024 * 1024) {
      toast.error('Image trop volumineuse (max 1 Mo).');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== 'string') return;
      setPhotoBusy(true);
      try {
        const res = await citesFetch('/api/cites/me/profile-photo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ photoData: reader.result }),
        });
        const json = await res.json();
        if (!res.ok) {
          toast.error(json?.message || "Impossible d'envoyer la photo.");
          return;
        }
        toast.success(json?.message || 'Photo enregistrée.');
        await queryClient.invalidateQueries({ queryKey: ['cites', 'capabilities'] });
        onProfileUpdated?.();
      } catch {
        toast.error('Erreur réseau.');
      } finally {
        setPhotoBusy(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) return;
    if (newPassword.length < 6) {
      toast.error('Le nouveau mot de passe doit contenir au moins 6 caractères.');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('La confirmation du mot de passe ne correspond pas.');
      return;
    }
    setPwdBusy(true);
    try {
      const res = await citesFetch(`/api/users/${user.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, password: newPassword }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.message || 'Impossible de modifier le mot de passe.');
        return;
      }
      toast.success('Mot de passe mis à jour.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch {
      toast.error('Erreur réseau.');
    } finally {
      setPwdBusy(false);
    }
  };

  const displayName =
    [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() ||
    user?.username ||
    'Utilisateur';
  const avatarSrc = myProfile?.photoData || null;

  const renderPhotoSlot = (side: CaptureSide, title: string, dataUrl: string) => {
    const busy = processingSide === side;
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-800">{title} *</span>
          {dataUrl ? (
            <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 text-[10px]">
              <CheckCircle2 className="w-3 h-3 mr-1" />
              Capturée
            </Badge>
          ) : (
            <Badge variant="outline" className="text-[10px] text-amber-700 border-amber-300 bg-amber-50">
              Requise
            </Badge>
          )}
        </div>

        {dataUrl ? (
          <div className="relative rounded-lg overflow-hidden border border-slate-200 bg-white aspect-[1.58/1]">
            <img src={dataUrl} alt={title} className="w-full h-full object-contain bg-slate-950/5" />
            <button
              type="button"
              onClick={() => (side === 'front' ? setIdDocumentFrontData('') : setIdDocumentBackData(''))}
              aria-label={`Retirer ${title}`}
              className="absolute top-1.5 right-1.5 h-7 w-7 rounded-full bg-black/75 text-white flex items-center justify-center hover:bg-red-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-slate-300 bg-white aspect-[1.58/1] flex flex-col items-center justify-center text-center p-3 text-slate-400">
            <CreditCard className="w-7 h-7 text-slate-300 mb-1" />
            <p className="text-[11px] font-medium text-slate-600">{title}</p>
            <p className="text-[10px] text-slate-400">Prenez en photo ou importez une image nette</p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => setCameraSide(side)}
            className="h-9 bg-slate-950 hover:bg-slate-800 text-white text-xs whitespace-nowrap"
          >
            <Camera className="w-3.5 h-3.5 mr-1.5 shrink-0" />
            {dataUrl ? 'Reprendre' : 'Caméra'}
          </Button>
          <label
            className={`inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium cursor-pointer whitespace-nowrap ${
              busy ? 'opacity-50 pointer-events-none' : ''
            }`}
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span>{busy ? 'Traitement...' : 'Importer'}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={busy}
              className="hidden"
              onChange={(e) => {
                void handleIdImageFile(e.target.files?.[0], side);
                e.target.value = '';
              }}
            />
          </label>
        </div>
      </div>
    );
  };

  const swipeStartXRef = useRef<number | null>(null);

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="left"
          hideClose
          allowOutsideClose
          style={{
            top: 'calc(var(--app-safe-top, env(safe-area-inset-top, 0px)) + 0.5rem)',
            bottom: 'calc(var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)) + 0.5rem)',
            left: 'calc(var(--app-safe-left, env(safe-area-inset-left, 0px)) + 0.5rem)',
            height:
              'calc(100dvh - var(--app-safe-top, env(safe-area-inset-top, 0px)) - var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)) - 1rem)',
          }}
          className="inset-y-auto w-[min(calc(100vw-2rem),410px)] max-w-[calc(100vw-1.5rem)] sm:max-w-[410px] p-0 flex flex-col gap-0 rounded-3xl bg-white border border-slate-200/90 shadow-2xl overflow-hidden"
        >
          {/* En-tête latéral arrondi (teal DEFCCS) avec flèche large vers la gauche pour replier le volet */}
          <div
            onTouchStart={(e) => {
              swipeStartXRef.current = e.touches[0]?.clientX ?? null;
            }}
            onTouchEnd={(e) => {
              const startX = swipeStartXRef.current;
              const endX = e.changedTouches[0]?.clientX ?? null;
              swipeStartXRef.current = null;
              if (startX !== null && endX !== null && startX - endX > 65) {
                onOpenChange(false);
              }
            }}
            className="shrink-0 bg-gradient-to-br from-teal-900 via-teal-800 to-emerald-900 text-white px-4 sm:px-5 pb-4 pt-4"
          >
            <div className="flex items-center justify-between gap-2">
              <SheetHeader className="text-left space-y-0 min-w-0 flex-1">
                <SheetTitle className="text-base font-bold text-white flex items-center gap-2 truncate">
                  <User className="w-4 h-4 text-emerald-300 shrink-0" />
                  <span className="truncate">Mon profil e-CITES</span>
                </SheetTitle>
                <SheetDescription className="sr-only">
                  Gestion du profil utilisateur e-CITES
                </SheetDescription>
              </SheetHeader>
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                aria-label="Replier le volet profil"
                title="Replier le volet"
                className="h-10 w-10 rounded-full bg-emerald-400/20 hover:bg-emerald-400/30 active:scale-95 border border-emerald-300/40 text-emerald-100 flex items-center justify-center shrink-0 transition-all shadow-xs"
              >
                <ArrowLeft className="w-5 h-5" strokeWidth={2.75} />
              </button>
            </div>

            <div className="mt-3.5 flex items-center gap-3 rounded-xl bg-white/10 border border-white/15 p-3">
              <div className="w-12 h-12 rounded-full bg-white/15 text-white flex items-center justify-center overflow-hidden shrink-0 border border-white/30">
                {myProfile?.pendingPhotoData ? (
                  <img src={myProfile.pendingPhotoData} alt="Aperçu" className="w-full h-full object-cover" />
                ) : avatarSrc ? (
                  <img src={avatarSrc} alt={displayName} className="w-full h-full object-cover" />
                ) : (
                  <User className="w-6 h-6" />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-sm font-bold text-white truncate">{displayName}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {isApplicantOnly && (
                    <Badge
                      className={`text-[10px] border-0 ${
                        applicantProfile?.identityStatus?.complete
                          ? 'bg-emerald-500/25 text-emerald-100'
                          : 'bg-amber-400/25 text-amber-100'
                      }`}
                    >
                      {applicantProfile?.identityStatus?.complete ? (
                        <>
                          <ShieldCheck className="w-3 h-3 mr-1" />
                          Identité complétée
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="w-3 h-3 mr-1" />
                          Identité requise
                        </>
                      )}
                    </Badge>
                  )}
                  <label className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-100 hover:text-white underline cursor-pointer">
                    <Camera className="w-3 h-3" />
                    <span>{photoBusy ? 'Envoi...' : avatarSrc ? 'Changer photo' : 'Photo profil'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      disabled={photoBusy}
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handlePhotoUpload(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
                {myProfile?.photoStatus === 'PENDING' && (
                  <p className="text-[10px] text-amber-200">Photo de profil en attente de validation admin</p>
                )}
                {myProfile?.photoStatus === 'REJECTED' && (
                  <p className="text-[10px] text-red-200">Photo refusée - veuillez en envoyer une nouvelle</p>
                )}
              </div>
            </div>
          </div>

          {/* Corps scrollable strictement calé dans les bords du volet */}
          <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden px-4 py-4 space-y-5">
            {/* Inputs caméra système de secours (invisibles) */}
            <input
              ref={frontNativeCameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                void handleIdImageFile(e.target.files?.[0], 'front');
                e.target.value = '';
              }}
            />
            <input
              ref={backNativeCameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                void handleIdImageFile(e.target.files?.[0], 'back');
                e.target.value = '';
              }}
            />

            {/* SECTION KYC : PIÈCE D'IDENTITÉ OFFICIELLE (Demandeurs) */}
            {isApplicantOnly && (
              <form onSubmit={handleSaveIdentity} className="space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                    <CreditCard className="w-4 h-4 text-teal-700 shrink-0" />
                    Pièce d&apos;identité officielle
                  </p>
                  {applicantProfile?.identityStatus?.complete ? (
                    <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Valide
                    </span>
                  ) : (
                    <span className="text-[11px] font-semibold text-amber-700">Obligatoire</span>
                  )}
                </div>

                {!applicantProfile?.identityStatus?.complete && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
                    {applicantProfile?.identityStatus?.expired
                      ? "Votre pièce d'identité enregistrée est expirée. Renouvelez-la ci-dessous pour débloquer le bouton Demande."
                      : "Renseignez votre pièce d'identité valide ci-dessous pour activer le dépôt de vos demandes de permis CITES."}
                  </div>
                )}

                {/* 1. Type de pièce (dynamique depuis Paramètres) */}
                <div className="space-y-1">
                  <Label className="text-xs font-semibold text-slate-700">1. Type de pièce *</Label>
                  <Select
                    value={idDocumentType}
                    onValueChange={(nextCode) => {
                      setIdDocumentType(nextCode);
                      const nextCfg = effectiveDocTypes.find((d) => d.code === nextCode);
                      if (!nextCfg?.requiresBack) {
                        setIdDocumentBackData('');
                      }
                    }}
                  >
                    <SelectTrigger className="w-full h-10 bg-white border-slate-300 text-sm rounded-xl">
                      <SelectValue placeholder="Choisir le type de pièce" />
                    </SelectTrigger>
                    <SelectContent className="z-[1050] max-h-64 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                      {effectiveDocTypes.map((dt) => (
                        <SelectItem key={dt.code} value={dt.code} className="text-sm">
                          {dt.label} {dt.requiresBack ? '(Recto/Verso)' : '(1 face)'}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* 2. Date d'expiration EN PREMIER */}
                <div className="space-y-1">
                  <Label className="text-xs font-semibold text-slate-700">2. Date d&apos;expiration *</Label>
                  <DatePickerInput
                    value={idDocumentExpiryDate}
                    minDate={minExpiryDate}
                    showTodayShortcut={false}
                    onChange={(nextIso) => {
                      if (nextIso && !isCitesValidUntilAfterRequestDate(nextIso, getLocalIsoDate())) {
                        const msg = "Cette pièce est expirée (date antérieure ou égale à aujourd'hui).";
                        setExpiryError(msg);
                        toast.error(msg);
                        setIdDocumentExpiryDate('');
                        return;
                      }
                      setExpiryError(null);
                      setIdDocumentExpiryDate(nextIso);
                    }}
                    placeholder="JJ/MM/AAAA"
                    fromYear={new Date().getFullYear()}
                    toYear={new Date().getFullYear() + 20}
                  />
                  {expiryError && <p className="text-[11px] font-medium text-red-600">{expiryError}</p>}
                </div>

                {/* 3. Numéro de la pièce */}
                <div className="space-y-1">
                  <Label className="text-xs font-semibold text-slate-700">
                    3. Numéro de {selectedDocConfig?.label || 'la pièce'} *
                  </Label>
                  <Input
                    required
                    value={idDocumentNumber}
                    onChange={(e) => setIdDocumentNumber(e.target.value.toUpperCase())}
                    placeholder="Ex: 1 752 1990 01234 ou SN1234567"
                    maxLength={80}
                    className="h-10 rounded-xl bg-white"
                  />
                </div>

                {/* 4. Photos (Recto + Verso si requis, ou Page d'identité seule pour Passeport) */}
                <div className="space-y-2.5 pt-1">
                  <Label className="text-xs font-semibold text-slate-700 block">
                    4. Photo(s) du document ({requiresBack ? 'Recto et Verso' : "Page d'identité"})
                  </Label>
                  {renderPhotoSlot(
                    'front',
                    requiresBack ? 'Photo Recto' : "Page d'identité (Passeport / Pièce)",
                    idDocumentFrontData
                  )}
                  {requiresBack && renderPhotoSlot('back', 'Photo Verso', idDocumentBackData)}
                </div>

                <Button
                  type="submit"
                  disabled={kycSaving || !liveIdentityCheck.complete}
                  className="w-full h-10 rounded-xl bg-teal-800 hover:bg-teal-900 text-white font-semibold whitespace-nowrap"
                >
                  <Save className="w-4 h-4 mr-1.5" />
                  {kycSaving ? 'Enregistrement...' : "Enregistrer ma pièce d'identité"}
                </Button>
              </form>
            )}

            {/* SECTION MOT DE PASSE (repliable pour les demandeurs afin de garder l'écran ultra-clair) */}
            <div className={isApplicantOnly ? 'border-t border-slate-200 pt-4' : ''}>
              <button
                type="button"
                onClick={() => setPwdOpen((v) => !v)}
                className="w-full flex items-center justify-between gap-2 text-left py-1"
              >
                <span className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4 text-teal-700 shrink-0" />
                  Changer le mot de passe
                </span>
                {pwdOpen ? (
                  <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                )}
              </button>

              {pwdOpen && (
                <form onSubmit={handleChangePassword} autoComplete="off" className="space-y-3 mt-3">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setShowPwd((v) => !v)}
                      className="text-xs text-slate-500 hover:text-slate-800 inline-flex items-center gap-1"
                    >
                      {showPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      {showPwd ? 'Masquer' : 'Afficher'}
                    </button>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Mot de passe actuel *</Label>
                    <Input
                      type={showPwd ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="h-9 rounded-lg"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Nouveau mot de passe *</Label>
                    <Input
                      type={showPwd ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={6}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="h-9 rounded-lg"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Confirmer le nouveau mot de passe *</Label>
                    <Input
                      type={showPwd ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="h-9 rounded-lg"
                    />
                  </div>
                  <Button
                    type="submit"
                    disabled={pwdBusy}
                    className="w-full h-9 rounded-xl bg-black hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    {pwdBusy ? 'Mise à jour...' : 'Mettre à jour le mot de passe'}
                  </Button>
                </form>
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/* Caméra guidée plein écran (format natif pour cadrer Recto / Verso ou Passeport) */}
      {cameraSide && (
        <div
          className="fixed inset-0 z-[10050] bg-black flex flex-col justify-between overflow-hidden"
          style={{
            paddingTop: 'max(0.75rem, var(--app-safe-top))',
            paddingBottom: 'max(1.25rem, var(--app-safe-bottom))',
            paddingLeft: 'max(0.75rem, var(--app-safe-left))',
            paddingRight: 'max(0.75rem, var(--app-safe-right))',
          }}
        >
          <div className="relative z-10 flex items-center justify-between gap-2 text-white">
            <div className="min-w-0">
              <p className="text-sm font-bold truncate">
                {cameraSide === 'front'
                  ? requiresBack
                    ? 'Scanner le Recto'
                    : "Scanner la page d'identité"
                  : 'Scanner le Verso'}
              </p>
              <p className="text-[11px] text-white/75 truncate">
                Placez la pièce bien à plat dans le cadre blanc
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCameraSide(null)}
              aria-label="Fermer la caméra"
              className="h-9 w-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="relative flex-1 my-3 flex items-center justify-center overflow-hidden rounded-2xl bg-slate-950">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover"
            />
            {/* Cadre guide de capture (ratio CNI / Passeport) */}
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-5">
              <div
                className="w-full max-w-md border-2 border-white/90 rounded-2xl shadow-[0_0_0_9999px_rgba(0,0,0,0.5)] relative"
                style={{ aspectRatio: requiresBack ? '1.58 / 1' : '1.42 / 1' }}
              >
                <span className="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-4 border-l-4 border-emerald-400 rounded-tl-xl" />
                <span className="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-4 border-r-4 border-emerald-400 rounded-tr-xl" />
                <span className="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-4 border-l-4 border-emerald-400 rounded-bl-xl" />
                <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-4 border-r-4 border-emerald-400 rounded-br-xl" />
              </div>
            </div>
            {!cameraReady && (
              <div className="absolute inset-0 bg-black/70 flex items-center justify-center text-white text-xs">
                Activation de la caméra...
              </div>
            )}
          </div>

          <div className="relative z-10 flex items-center justify-center gap-6">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                const side = cameraSide;
                setCameraSide(null);
                setTimeout(() => {
                  if (side === 'front') frontNativeCameraInputRef.current?.click();
                  else backNativeCameraInputRef.current?.click();
                }, 60);
              }}
              className="text-white/85 hover:text-white hover:bg-white/10 text-xs whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4 mr-1.5" />
              Caméra native
            </Button>

            <button
              type="button"
              disabled={!cameraReady}
              onClick={handleCaptureFrame}
              aria-label="Prendre la photo"
              className="h-16 w-16 rounded-full border-4 border-white bg-white/25 hover:bg-white/40 active:scale-95 transition-transform flex items-center justify-center disabled:opacity-40"
            >
              <span className="h-12 w-12 rounded-full bg-white block" />
            </button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setCameraSide(null)}
              className="text-white/85 hover:text-white hover:bg-white/10 text-xs whitespace-nowrap"
            >
              Annuler
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
