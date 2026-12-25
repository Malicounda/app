import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Image as ImageIcon,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  Send,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { compressImageFileToDataUrlWebp, readFileAsDataUrl } from "@/lib/imageCompression";

export interface PartnerPlanItem {
  id: number;
  code: string;
  name: string;
  description: string;
  durationMonths: number;
  amountXof: number;
  currency: string;
  isActive: boolean;
  sortOrder: number;
  updatedAt: string | null;
}

export type PartnerPaymentProvider = "wave" | "orange_money" | "tigo" | "pispi";

export interface PaymentMethodItem {
  id: number;
  provider: PartnerPaymentProvider;
  displayName: string;
  isEnabled: boolean;
  defaultPaymentUrl: string;
  planPaymentUrls: Record<string, string>;
  paymentAlias: string;
  aliasLabel: string;
  instructions: string;
  hasQrImage: boolean;
  qrImageMime: string | null;
  qrUpdatedAt: string | null;
  apiMode: "manual" | "webhook";
  updatedAt: string | null;
}

export interface PartnerPaymentItem {
  id: number;
  keyId: number;
  keyLabel: string;
  keyPrefix: string;
  keyStatus: string;
  billingMode: string;
  subscriptionStatus: string;
  keyExpiresAt: string | null;
  appId: number;
  appName: string;
  appOrganization: string;
  planCode: string;
  planName: string;
  durationMonths: number;
  provider: "wave" | "pispi" | string;
  verificationMode: string;
  expectedAmountXof: number;
  paidAmountXof: number | null;
  currency: string;
  transactionRef: string | null;
  senderAccount: string | null;
  partnerNote: string | null;
  hasProofImage: boolean;
  proofImageMime: string | null;
  status: "pending_review" | "approved" | "rejected";
  reviewedAt: string | null;
  rejectionReason: string | null;
  appliedExpiresFrom: string | null;
  appliedExpiresTo: string | null;
  createdAt: string;
}

interface KeySummary {
  id: number;
  appName: string;
  label: string;
  keyPrefix: string;
  status: "active" | "revoked";
  billingMode?: "exempt" | "paid";
  subscriptionStatus?: string;
  hasPendingPayment?: boolean;
  pendingPaymentsCount?: number;
  expiresAt: string | null;
}

function formatXof(amount: number): string {
  return `${Math.round(amount).toLocaleString("fr-FR")} FCFA`;
}

function getProviderUiMeta(provider: string) {
  switch (String(provider || "").toLowerCase()) {
    case "orange_money":
      return {
        shortLabel: "Orange Money",
        cardTitle: "Orange Money (Code marchand, Lien et Carte QR)",
        cardDescription: "Configurez votre numéro/code marchand Orange Money, un lien éventuel et la carte QR Orange Money.",
        badgeClass: "bg-orange-50 text-orange-800 border-orange-200",
        cardBorderClass: "border-orange-200/80",
        iconClass: "text-orange-600",
        aliasBoxClass: "border-orange-200 bg-orange-50/40",
        aliasTitleClass: "text-orange-900",
        aliasTitle: "Numéro / Code marchand Orange Money (utilisable immédiatement)",
        aliasLabelPlaceholder: "Code / Numéro marchand Orange Money",
        aliasPlaceholder: "Ex: #144#... ou 77 XXX XX XX",
        urlLabel: "Lien de paiement Orange Money (optionnel)",
        urlPlaceholder: "https://...",
        showAliasBox: true,
        isWave: false,
      };
    case "tigo":
      return {
        shortLabel: "Tigo / Yas",
        cardTitle: "Tigo / Free Money - Mixx by Yas (Numéro, Lien et Carte QR)",
        cardDescription: "Configurez votre numéro/code marchand Tigo / Free Money (Yas), un lien éventuel et votre carte QR.",
        badgeClass: "bg-blue-50 text-blue-800 border-blue-200",
        cardBorderClass: "border-blue-200/80",
        iconClass: "text-blue-600",
        aliasBoxClass: "border-blue-200 bg-blue-50/40",
        aliasTitleClass: "text-blue-900",
        aliasTitle: "Numéro / Code marchand Tigo / Free Money (Yas)",
        aliasLabelPlaceholder: "Numéro / Code marchand Tigo (Yas)",
        aliasPlaceholder: "Ex: 76 XXX XX XX ou code marchand",
        urlLabel: "Lien de paiement Tigo / Yas (optionnel)",
        urlPlaceholder: "https://...",
        showAliasBox: true,
        isWave: false,
      };
    case "pispi":
      return {
        shortLabel: "PI-SPI",
        cardTitle: "PI-SPI (Paiement Instantané UEMOA)",
        cardDescription: "Configurez votre Alias PI-SPI, votre QR code et (optionnel) un lien de paiement sans dépendre d'une API bancaire.",
        badgeClass: "bg-indigo-50 text-indigo-800 border-indigo-200",
        cardBorderClass: "border-indigo-200/80",
        iconClass: "text-indigo-600",
        aliasBoxClass: "border-indigo-200 bg-indigo-50/40",
        aliasTitleClass: "text-indigo-900",
        aliasTitle: "Alias PI-SPI UEMOA (utilisable immédiatement sans API)",
        aliasLabelPlaceholder: "Alias PI-SPI",
        aliasPlaceholder: "Ex: SN-DEFCCS-SCODI ou +221 77 ...",
        urlLabel: "Lien de paiement PI-SPI générique (optionnel)",
        urlPlaceholder: "https://...",
        showAliasBox: true,
        isWave: false,
      };
    default:
      return {
        shortLabel: "Wave",
        cardTitle: "Wave (Lien marchand et Carte QR)",
        cardDescription: "Configurez votre lien marchand générique Wave, des liens par formule (optionnel) et la photo de votre carte QR Wave.",
        badgeClass: "bg-sky-50 text-sky-800 border-sky-200",
        cardBorderClass: "border-sky-200/80",
        iconClass: "text-sky-600",
        aliasBoxClass: "border-sky-200 bg-sky-50/40",
        aliasTitleClass: "text-sky-900",
        aliasTitle: "Identifiant marchand Wave (optionnel)",
        aliasLabelPlaceholder: "Identifiant Wave",
        aliasPlaceholder: "Ex: +221 77 ...",
        urlLabel: "Lien marchand générique Wave (https://...)",
        urlPlaceholder: "https://pay.wave.com/m/VOTRE_MARCHAND/...",
        showAliasBox: false,
        isWave: true,
      };
  }
}

function formatDateTime(v?: string | null): string {
  if (!v) return "-";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}

function buildAutoWavePlanUrl(baseUrl: string, amountXof: number): string | null {
  const trimmed = (baseUrl || "").trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    const isWave = u.hostname.toLowerCase() === "wave.com" || u.hostname.toLowerCase().endsWith(".wave.com");
    if ((isWave || u.searchParams.has("amount")) && amountXof > 0) {
      u.searchParams.set("amount", String(Math.round(amountXof)));
    }
    return u.toString();
  } catch {
    return null;
  }
}

interface MethodDraft {
  displayName: string;
  isEnabled: boolean;
  defaultPaymentUrl: string;
  planPaymentUrls: Record<string, string>;
  paymentAlias: string;
  aliasLabel: string;
  instructions: string;
  pendingQrDataUrl: string | null;
  pendingQrMime: string | null;
  removeQrImage: boolean;
}

function toMethodDraft(m: PaymentMethodItem): MethodDraft {
  return {
    displayName: m.displayName,
    isEnabled: m.isEnabled,
    defaultPaymentUrl: m.defaultPaymentUrl || "",
    planPaymentUrls: { ...(m.planPaymentUrls || {}) },
    paymentAlias: m.paymentAlias || "",
    aliasLabel: m.aliasLabel || (m.provider === "pispi" ? "Alias PI-SPI" : ""),
    instructions: m.instructions || "",
    pendingQrDataUrl: null,
    pendingQrMime: null,
    removeQrImage: false,
  };
}

export default function PartnerApiBillingSection(props: {
  keys: KeySummary[];
  onRefreshGlobal: () => Promise<void>;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [paymentStatusFilter, setPaymentStatusFilter] = useState<"pending_review" | "approved" | "rejected" | "all">("pending_review");
  const [planDrafts, setPlanDrafts] = useState<Record<string, { name: string; description: string; durationMonths: string; amountXof: string; isActive: boolean }>>({});
  const [methodDrafts, setMethodDrafts] = useState<Record<string, MethodDraft>>({});
  const [copiedAliasProvider, setCopiedAliasProvider] = useState<string | null>(null);

  // Modale nouvelle formule
  const [newPlanOpen, setNewPlanOpen] = useState(false);
  const [newPlanName, setNewPlanName] = useState("");
  const [newPlanDesc, setNewPlanDesc] = useState("");
  const [newPlanDuration, setNewPlanDuration] = useState("6");
  const [newPlanAmount, setNewPlanAmount] = useState("45000");

  // Modale paiement manuel admin
  const [manualPayOpen, setManualPayOpen] = useState(false);
  const [manualKeyId, setManualKeyId] = useState("");
  const [manualPlanCode, setManualPlanCode] = useState("quarterly_3m");
  const [manualProvider, setManualProvider] = useState<PartnerPaymentProvider>("wave");
  const [manualMode, setManualMode] = useState<"pending_review" | "approve_now">("pending_review");
  const [manualTxRef, setManualTxRef] = useState("");
  const [manualSender, setManualSender] = useState("");
  const [manualAmount, setManualAmount] = useState("");
  const [manualNote, setManualNote] = useState("");

  // Modale preuve image
  const [proofModal, setProofModal] = useState<{
    loading: boolean;
    paymentId: number;
    provider?: string;
    transactionRef?: string | null;
    dataUrl?: string;
    error?: string;
  } | null>(null);

  // Modales validation et rejet paiement
  const [approveTarget, setApproveTarget] = useState<PartnerPaymentItem | null>(null);
  const [rejectTarget, setRejectTarget] = useState<PartnerPaymentItem | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  // Télécommande privée Telegram SuperAdmin (Option B)
  const [tgEnabled, setTgEnabled] = useState(false);
  const [tgBotToken, setTgBotToken] = useState("");
  const [tgChatId, setTgChatId] = useState("");
  const [tgInitialized, setTgInitialized] = useState(false);

  const telegramQuery = useQuery<{
    telegram: {
      enabled: boolean;
      hasBotToken: boolean;
      adminChatId: string;
      hasWebhookSecret: boolean;
      webhookUrl: string;
      botUsername: string | null;
      configuredFromEnv: boolean;
      updatedAt: string | null;
    };
  }>({
    queryKey: ["/api/superadmin/api-center/partners/billing/telegram"],
    queryFn: () => apiRequest({ url: "/api/superadmin/api-center/partners/billing/telegram", method: "GET" }),
  });

  useEffect(() => {
    const tg = telegramQuery.data?.telegram;
    if (tg && !tgInitialized) {
      setTgEnabled(Boolean(tg.enabled));
      setTgChatId(tg.adminChatId || "");
      setTgInitialized(true);
    }
  }, [telegramQuery.data, tgInitialized]);

  const saveTelegramMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ ok: boolean; webhookRegistered: boolean; webhookError: string | null }>({
        url: "/api/superadmin/api-center/partners/billing/telegram",
        method: "PUT",
        data: {
          enabled: tgEnabled,
          botToken: tgBotToken.trim() || undefined,
          adminChatId: tgChatId.trim(),
          registerWebhook: true,
        },
      }),
    onSuccess: async (res) => {
      setTgBotToken("");
      await queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/billing/telegram"] });
      if (res.webhookError) {
        toast({
          title: "Enregistré (webhook non déclaré)",
          description: res.webhookError,
          variant: "destructive",
        });
      } else {
        toast({
          title: "Télécommande Telegram configurée",
          description: res.webhookRegistered
            ? "Bot connecté et webhook sécurisé enregistré auprès de Telegram."
            : "Paramètres Telegram enregistrés.",
        });
      }
    },
    onError: (err: any) => {
      toast({ title: "Erreur Telegram", description: err?.message || "Impossible d'enregistrer", variant: "destructive" });
    },
  });

  const testTelegramMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ ok: boolean; message: string }>({
        url: "/api/superadmin/api-center/partners/billing/telegram/test",
        method: "POST",
      }),
    onSuccess: (res) => {
      toast({ title: "Test Telegram envoyé", description: res.message || "Vérifiez votre application Telegram." });
    },
    onError: (err: any) => {
      toast({ title: "Échec du test Telegram", description: err?.message || "Vérifiez le token et le Chat ID.", variant: "destructive" });
    },
  });

  const plansQuery = useQuery<{ plans: PartnerPlanItem[] }>({
    queryKey: ["/api/superadmin/api-center/partners/billing/plans"],
    queryFn: () => apiRequest({ url: "/api/superadmin/api-center/partners/billing/plans", method: "GET" }),
  });

  const methodsQuery = useQuery<{ methods: PaymentMethodItem[] }>({
    queryKey: ["/api/superadmin/api-center/partners/billing/methods"],
    queryFn: () => apiRequest({ url: "/api/superadmin/api-center/partners/billing/methods", method: "GET" }),
  });

  const paymentsQuery = useQuery<{
    counts: { all: number; pending_review: number; approved: number; rejected: number };
    payments: PartnerPaymentItem[];
  }>({
    queryKey: ["/api/superadmin/api-center/partners/billing/payments", paymentStatusFilter],
    queryFn: () =>
      apiRequest({
        url: `/api/superadmin/api-center/partners/billing/payments?status=${encodeURIComponent(paymentStatusFilter)}`,
        method: "GET",
      }),
    refetchInterval: 15_000,
  });

  const plans = plansQuery.data?.plans ?? [];
  const methods = methodsQuery.data?.methods ?? [];
  const payments = paymentsQuery.data?.payments ?? [];
  const paymentCounts = paymentsQuery.data?.counts ?? { all: 0, pending_review: 0, approved: 0, rejected: 0 };
  const activeKeys = props.keys.filter((k) => k.status === "active");

  useEffect(() => {
    if (plans.length > 0) {
      setPlanDrafts((prev) => {
        const next = { ...prev };
        for (const p of plans) {
          if (!next[p.code]) {
            next[p.code] = {
              name: p.name,
              description: p.description || "",
              durationMonths: String(p.durationMonths),
              amountXof: String(p.amountXof),
              isActive: p.isActive,
            };
          }
        }
        return next;
      });
    }
  }, [plans]);

  useEffect(() => {
    if (methods.length > 0) {
      setMethodDrafts((prev) => {
        const next = { ...prev };
        for (const m of methods) {
          if (!next[m.provider]) {
            next[m.provider] = toMethodDraft(m);
          }
        }
        return next;
      });
    }
  }, [methods]);

  const invalidateBilling = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/billing/plans"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/billing/methods"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/superadmin/api-center/partners/billing/payments"] }),
      props.onRefreshGlobal(),
    ]);
  };

  const updatePlanMutation = useMutation({
    mutationFn: (payload: { code: string; name: string; description: string; durationMonths: number; amountXof: number; isActive: boolean }) =>
      apiRequest<{ plan: PartnerPlanItem }>({
        url: `/api/superadmin/api-center/partners/billing/plans/${encodeURIComponent(payload.code)}`,
        method: "PUT",
        data: payload,
      }),
    onSuccess: async (res) => {
      setPlanDrafts((prev) => ({
        ...prev,
        [res.plan.code]: {
          name: res.plan.name,
          description: res.plan.description || "",
          durationMonths: String(res.plan.durationMonths),
          amountXof: String(res.plan.amountXof),
          isActive: res.plan.isActive,
        },
      }));
      toast({ title: "Tarif enregistré", description: `${res.plan.name} : ${formatXof(res.plan.amountXof)}` });
      await invalidateBilling();
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message || "Impossible de mettre à jour le tarif", variant: "destructive" });
    },
  });

  const createPlanMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ plan: PartnerPlanItem }>({
        url: "/api/superadmin/api-center/partners/billing/plans",
        method: "POST",
        data: {
          name: newPlanName.trim(),
          description: newPlanDesc.trim(),
          durationMonths: Number(newPlanDuration),
          amountXof: Number(newPlanAmount),
          isActive: true,
        },
      }),
    onSuccess: async (res) => {
      toast({ title: "Formule créée", description: `${res.plan.name} (${formatXof(res.plan.amountXof)}) ajoutée.` });
      setNewPlanOpen(false);
      setNewPlanName("");
      setNewPlanDesc("");
      setNewPlanDuration("6");
      setNewPlanAmount("45000");
      await invalidateBilling();
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message || "Impossible de créer la formule", variant: "destructive" });
    },
  });

  const saveMethodMutation = useMutation({
    mutationFn: (payload: { provider: PartnerPaymentProvider; draft: MethodDraft }) =>
      apiRequest<{ method: PaymentMethodItem }>({
        url: `/api/superadmin/api-center/partners/billing/methods/${payload.provider}`,
        method: "PUT",
        data: {
          displayName: payload.draft.displayName.trim(),
          isEnabled: payload.draft.isEnabled,
          defaultPaymentUrl: payload.draft.defaultPaymentUrl.trim(),
          planPaymentUrls: payload.draft.planPaymentUrls,
          paymentAlias: payload.draft.paymentAlias.trim(),
          aliasLabel: payload.draft.aliasLabel.trim(),
          instructions: payload.draft.instructions.trim(),
          qrImageData: payload.draft.pendingQrDataUrl || undefined,
          qrImageMime: payload.draft.pendingQrMime || undefined,
          removeQrImage: payload.draft.removeQrImage || undefined,
        },
      }),
    onSuccess: async (res) => {
      setMethodDrafts((prev) => ({
        ...prev,
        [res.method.provider]: toMethodDraft(res.method),
      }));
      toast({
        title: `${res.method.displayName} enregistré`,
        description: "Les liens, alias et carte QR sont immédiatement actifs pour les partenaires.",
      });
      await invalidateBilling();
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message || "Impossible d'enregistrer le moyen de paiement", variant: "destructive" });
    },
  });

  const approvePaymentMutation = useMutation({
    mutationFn: (paymentId: number) =>
      apiRequest<{ ok: boolean; appliedExpiresTo: string }>({
        url: `/api/superadmin/api-center/partners/billing/payments/${paymentId}/approve`,
        method: "POST",
        data: {},
      }),
    onSuccess: async (res) => {
      toast({
        title: "Paiement validé - même clé prolongée",
        description: `Nouvelle expiration : ${formatDateTime(res.appliedExpiresTo)}`,
      });
      await invalidateBilling();
    },
    onError: (err: any) => {
      toast({ title: "Erreur validation", description: err?.message || "Validation impossible", variant: "destructive" });
    },
  });

  const rejectPaymentMutation = useMutation({
    mutationFn: (payload: { paymentId: number; reason: string }) =>
      apiRequest({
        url: `/api/superadmin/api-center/partners/billing/payments/${payload.paymentId}/reject`,
        method: "POST",
        data: { reason: payload.reason },
      }),
    onSuccess: async () => {
      toast({ title: "Paiement rejeté", description: "La demande a été rejetée avec motif." });
      setRejectTarget(null);
      setRejectReason("");
      await invalidateBilling();
    },
    onError: (err: any) => {
      toast({ title: "Erreur rejet", description: err?.message || "Rejet impossible", variant: "destructive" });
    },
  });

  const manualPaymentMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ ok: boolean; status?: string; appliedExpiresTo?: string; message?: string }>({
        url: "/api/superadmin/api-center/partners/billing/payments/manual",
        method: "POST",
        data: {
          keyId: Number(manualKeyId),
          planCode: manualPlanCode,
          provider: manualProvider,
          mode: manualMode,
          transactionRef: manualTxRef.trim() || undefined,
          senderAccount: manualSender.trim() || undefined,
          paidAmountXof: manualAmount.trim() ? Number(manualAmount) : undefined,
          note: manualNote.trim() || undefined,
        },
      }),
    onSuccess: async (res) => {
      if (res.status === "pending_review") {
        toast({
          title: "Paiement placé en attente de validation",
          description: "Visible dans l'onglet En attente. Le repaiement est bloqué côté partenaire jusqu'à votre décision.",
        });
        setPaymentStatusFilter("pending_review");
      } else {
        toast({
          title: "Paiement enregistré et clé prolongée",
          description: `Même clé API conservée - valide jusqu'au ${formatDateTime(res.appliedExpiresTo)}`,
        });
      }
      setManualPayOpen(false);
      setManualTxRef("");
      setManualSender("");
      setManualAmount("");
      setManualNote("");
      await invalidateBilling();
    },
    onError: (err: any) => {
      toast({ title: "Erreur", description: err?.message || "Enregistrement impossible", variant: "destructive" });
    },
  });

  const handleQrFileSelected = async (provider: PartnerPaymentProvider, rawFile: File | null) => {
    if (!rawFile) return;
    if (!["image/png", "image/jpeg", "image/jpg", "image/webp"].includes(rawFile.type.toLowerCase())) {
      toast({
        title: "Format non supporté",
        description: "Choisissez une image PNG, JPEG ou WebP de votre carte QR.",
        variant: "destructive",
      });
      return;
    }
    if (rawFile.size > 4 * 1024 * 1024) {
      toast({
        title: "Fichier trop volumineux",
        description: "La taille maximale autorisée pour la carte QR est de 4 Mo.",
        variant: "destructive",
      });
      return;
    }
    try {
      const { dataUrl, mime } = await compressImageFileToDataUrlWebp(rawFile, {
        maxDimension: 1200,
        quality: 0.84,
      });
      if (!dataUrl) return;
      setMethodDrafts((prev) => {
        const base = prev[provider] || toMethodDraft(methods.find((m) => m.provider === provider)!);
        return {
          ...prev,
          [provider]: {
            ...base,
            pendingQrDataUrl: dataUrl,
            pendingQrMime: mime,
            removeQrImage: false,
          },
        };
      });
    } catch {
      const dataUrl = await readFileAsDataUrl(rawFile).catch(() => "");
      if (!dataUrl) return;
      setMethodDrafts((prev) => {
        const base = prev[provider] || toMethodDraft(methods.find((m) => m.provider === provider)!);
        return {
          ...prev,
          [provider]: {
            ...base,
            pendingQrDataUrl: dataUrl,
            pendingQrMime: rawFile.type,
            removeQrImage: false,
          },
        };
      });
    }
  };

  const handleOpenProofModal = async (payment: PartnerPaymentItem) => {
    setProofModal({ loading: true, paymentId: payment.id, provider: payment.provider, transactionRef: payment.transactionRef });
    try {
      const res = await apiRequest<{ dataUrl: string; provider: string; transactionRef: string | null }>({
        url: `/api/superadmin/api-center/partners/billing/payments/${payment.id}/proof`,
        method: "GET",
      });
      setProofModal({
        loading: false,
        paymentId: payment.id,
        provider: res.provider,
        transactionRef: res.transactionRef,
        dataUrl: res.dataUrl,
      });
    } catch (err: any) {
      setProofModal({
        loading: false,
        paymentId: payment.id,
        error: err?.message || "Impossible de charger la capture de paiement.",
      });
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. FILE DE VALIDATION DES PAIEMENTS */}
      <Card>
        <CardHeader>
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-emerald-600" />
                File de validation des paiements partenaires
              </CardTitle>
              <CardDescription>
                Validez une preuve Wave ou PI-SPI pour prolonger automatiquement la <strong>même clé API</strong> (sans régénération).
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => invalidateBilling()}
              >
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                Actualiser
              </Button>
              <Button
                size="sm"
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
                disabled={activeKeys.length === 0 || plans.length === 0}
                onClick={() => {
                  if (!manualKeyId && activeKeys[0]) setManualKeyId(String(activeKeys[0].id));
                  if (plans[0]) setManualPlanCode(plans[0].code);
                  setManualPayOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5 mr-1.5" />
                Enregistrer un paiement manuel
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 pt-2">
            {(
              [
                { id: "pending_review", label: "En attente", count: paymentCounts.pending_review },
                { id: "approved", label: "Validés", count: paymentCounts.approved },
                { id: "rejected", label: "Rejetés", count: paymentCounts.rejected },
                { id: "all", label: "Tous", count: paymentCounts.all },
              ] as const
            ).map((tab) => {
              const active = paymentStatusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPaymentStatusFilter(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    active
                      ? "bg-emerald-600 text-white border-emerald-600"
                      : "bg-muted/40 text-muted-foreground border-transparent hover:bg-muted"
                  }`}
                >
                  <span>{tab.label}</span>
                  <Badge
                    variant={active ? "secondary" : "outline"}
                    className={`text-[10px] px-1.5 py-0 ${
                      tab.id === "pending_review" && tab.count > 0 && !active
                        ? "bg-amber-100 text-amber-800 border-amber-300"
                        : ""
                    }`}
                  >
                    {tab.count}
                  </Badge>
                </button>
              );
            })}
          </div>
          {paymentCounts.pending_review > 0 && (
            <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>{paymentCounts.pending_review} paiement(s) en attente de validation</strong> - dès qu'un partenaire soumet son règlement, tout second paiement est automatiquement bloqué jusqu'à validation ou rejet.
              </span>
              {paymentStatusFilter !== "pending_review" && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs border-amber-400 bg-white text-amber-950 hover:bg-amber-100"
                  onClick={() => setPaymentStatusFilter("pending_review")}
                >
                  Voir En attente
                </Button>
              )}
            </div>
          )}
        </CardHeader>

        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Application / Clé API</TableHead>
                <TableHead>Formule et Montant</TableHead>
                <TableHead>Moyen</TableHead>
                <TableHead>Référence / Preuve</TableHead>
                <TableHead>Statut et Prolongation</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {payments.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="text-xs whitespace-nowrap">{formatDateTime(p.createdAt)}</TableCell>
                  <TableCell className="text-xs">
                    <div className="font-medium">{p.appName}</div>
                    <div className="text-muted-foreground">
                      {p.keyLabel} • <span className="font-mono">{p.keyPrefix}•••</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-xs">
                    <div className="font-medium">{p.planName}</div>
                    <div className="text-emerald-700 font-semibold">
                      {formatXof(p.paidAmountXof ?? p.expectedAmountXof)}
                    </div>
                  </TableCell>
                  <TableCell>
                    {(() => {
                      const pm = getProviderUiMeta(p.provider);
                      return (
                        <Badge variant="outline" className={pm.badgeClass}>
                          {pm.shortLabel}
                        </Badge>
                      );
                    })()}
                  </TableCell>
                  <TableCell className="text-xs max-w-[240px]">
                    {p.transactionRef && (
                      <div className="font-mono text-[11px] break-all">Réf: {p.transactionRef}</div>
                    )}
                    {p.senderAccount && (
                      <div className="text-[11px] text-muted-foreground">Compte: {p.senderAccount}</div>
                    )}
                    {p.partnerNote && (
                      <div className="text-[11px] text-muted-foreground italic break-words">{p.partnerNote}</div>
                    )}
                    {p.hasProofImage && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="mt-1 h-7 text-[11px]"
                        onClick={() => handleOpenProofModal(p)}
                      >
                        <ImageIcon className="h-3 w-3 mr-1" />
                        Voir la capture
                      </Button>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    {p.status === "pending_review" && (
                      <div className="space-y-0.5">
                        <Badge className="bg-amber-500 hover:bg-amber-500 text-white">En attente de validation</Badge>
                        <div className="text-[11px] text-amber-800 font-medium">
                          Repaiement bloqué côté partenaire
                        </div>
                      </div>
                    )}
                    {p.status === "approved" && (
                      <div className="space-y-0.5">
                        <Badge className="bg-emerald-600">Validé</Badge>
                        {p.appliedExpiresTo && (
                          <div className="text-[11px] text-emerald-700">
                            Valide jusqu'au {formatDateTime(p.appliedExpiresTo)}
                          </div>
                        )}
                      </div>
                    )}
                    {p.status === "rejected" && (
                      <div className="space-y-0.5">
                        <Badge variant="destructive">Rejeté</Badge>
                        {p.rejectionReason && (
                          <div className="text-[11px] text-red-600 break-words">{p.rejectionReason}</div>
                        )}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {p.status === "pending_review" ? (
                      <div className="flex items-center justify-end gap-1.5 flex-wrap">
                        <Button
                          size="sm"
                          className="bg-emerald-600 hover:bg-emerald-700 text-white h-8"
                          disabled={approvePaymentMutation.isPending}
                          onClick={() => setApproveTarget(p)}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                          Valider et prolonger
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-red-600 border-red-200 hover:bg-red-50 h-8"
                          onClick={() => {
                            setRejectTarget(p);
                            setRejectReason("");
                          }}
                        >
                          <XCircle className="h-3.5 w-3.5 mr-1" />
                          Rejeter
                        </Button>
                      </div>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">
                        {p.reviewedAt ? formatDateTime(p.reviewedAt) : "Traité"}
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {payments.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-muted-foreground py-8 text-xs sm:text-sm">
                    Aucun paiement dans cette catégorie pour le moment.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* 2. MOYENS DE PAIEMENT : WAVE, ORANGE MONEY, TIGO / YAS & PI-SPI */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {methods.map((m) => {
          const draft = methodDrafts[m.provider] ?? toMethodDraft(m);
          const meta = getProviderUiMeta(m.provider);
          const isWave = meta.isWave;
          const serverQrUrl =
            m.hasQrImage && !draft.removeQrImage
              ? `/api/partner/v1/billing/qr/${m.provider}${m.qrUpdatedAt ? `?v=${new Date(m.qrUpdatedAt).getTime()}` : ""}`
              : null;
          const previewQrSrc = draft.pendingQrDataUrl || serverQrUrl;

          const updateDraft = (patch: Partial<MethodDraft>) => {
            setMethodDrafts((prev) => ({
              ...prev,
              [m.provider]: { ...(prev[m.provider] ?? toMethodDraft(m)), ...patch },
            }));
          };

          return (
            <Card key={m.provider} className={meta.cardBorderClass}>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <CardTitle className="text-base flex items-center gap-2">
                      <QrCode className={`h-4 w-4 ${meta.iconClass}`} />
                      <span>{meta.cardTitle}</span>
                    </CardTitle>
                    <CardDescription className="mt-1">
                      {meta.cardDescription}
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Label className="text-xs">{draft.isEnabled ? "Actif" : "Masqué"}</Label>
                    <Switch
                      checked={draft.isEnabled}
                      onCheckedChange={(v) => updateDraft({ isEnabled: v })}
                    />
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-4">
                {/* Alias / Numéro / Code marchand (Orange Money, Tigo/Yas, PI-SPI) */}
                {meta.showAliasBox && (
                  <div className={`rounded-xl border ${meta.aliasBoxClass} p-3 space-y-2.5`}>
                    <div className={`text-xs font-semibold ${meta.aliasTitleClass}`}>
                      {meta.aliasTitle}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[11px]">Libellé affiché</Label>
                        <Input
                          className="bg-white h-9 text-xs"
                          value={draft.aliasLabel}
                          onChange={(e) => updateDraft({ aliasLabel: e.target.value })}
                          placeholder={meta.aliasLabelPlaceholder}
                        />
                      </div>
                      <div className="sm:col-span-2 space-y-1">
                        <Label className="text-[11px]">Numéro / Code marchand / Alias</Label>
                        <div className="flex gap-1.5">
                          <Input
                            className="bg-white h-9 text-xs font-mono"
                            value={draft.paymentAlias}
                            onChange={(e) => updateDraft({ paymentAlias: e.target.value })}
                            placeholder={meta.aliasPlaceholder}
                          />
                          {draft.paymentAlias.trim() && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-9 shrink-0 bg-white"
                              onClick={async () => {
                                await navigator.clipboard.writeText(draft.paymentAlias.trim());
                                setCopiedAliasProvider(m.provider);
                                setTimeout(() => setCopiedAliasProvider(null), 1800);
                              }}
                            >
                              {copiedAliasProvider === m.provider ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Lien marchand générique */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">
                    {meta.urlLabel}
                  </Label>
                  <div className="flex gap-1.5">
                    <Input
                      className="text-xs"
                      value={draft.defaultPaymentUrl}
                      onChange={(e) => updateDraft({ defaultPaymentUrl: e.target.value })}
                      placeholder={meta.urlPlaceholder}
                    />
                    {draft.defaultPaymentUrl.trim() && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="shrink-0"
                        onClick={() => window.open(draft.defaultPaymentUrl.trim(), "_blank", "noopener,noreferrer")}
                        title="Tester le lien"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Utilisé par défaut pour toutes les formules (le partenaire saisit le montant indiqué ci-dessous si aucun lien spécifique n'est défini).
                  </p>
                </div>

                {/* Liens programmés par formule (optionnel) */}
                {plans.length > 0 && (
                  <div className="rounded-lg border bg-slate-50/60 p-3 space-y-2.5">
                    <div>
                      <div className="text-xs font-medium text-slate-700">
                        {isWave
                          ? "Liens Wave par formule (générés automatiquement avec ?amount=...)"
                          : "Liens spécifiques par formule (optionnel - URL https://...)"}
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        {isWave
                          ? "Laissez vide : le montant FCFA de chaque formule est injecté automatiquement dans votre lien Wave (?amount=...). Modifiez les prix dans « Tarifs des abonnements » ci-dessous."
                          : "Laissez vide pour utiliser le lien générique ou votre numéro/code marchand. Les montants FCFA se modifient dans « Tarifs des abonnements » ci-dessous."}
                      </p>
                    </div>
                    <div className="space-y-2.5">
                      {plans.map((plan) => {
                        const overrideUrl = (draft.planPaymentUrls[plan.code] || "").trim();
                        const autoWaveUrl = isWave ? buildAutoWavePlanUrl(draft.defaultPaymentUrl, plan.amountXof) : null;
                        const effectivePreview = overrideUrl || autoWaveUrl;
                        return (
                          <div key={plan.code} className="space-y-1">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 items-center">
                              <div className="text-[11px] text-muted-foreground">
                                <span className="font-medium text-foreground">{plan.name}</span> ({formatXof(plan.amountXof)})
                              </div>
                              <div className="sm:col-span-2 flex gap-1.5">
                                <Input
                                  className="h-8 text-xs bg-white"
                                  value={draft.planPaymentUrls[plan.code] || ""}
                                  onChange={(e) =>
                                    updateDraft({
                                      planPaymentUrls: {
                                        ...draft.planPaymentUrls,
                                        [plan.code]: e.target.value,
                                      },
                                    })
                                  }
                                  placeholder={
                                    isWave && autoWaveUrl
                                      ? `Auto (?amount=${plan.amountXof}) - ou coller https://...`
                                      : "Vide = lien générique (coller uniquement une URL https://...)"
                                  }
                                />
                                {effectivePreview && /^https?:\/\//i.test(effectivePreview) && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-8 shrink-0 bg-white"
                                    onClick={() => window.open(effectivePreview, "_blank", "noopener,noreferrer")}
                                    title={`Tester : ${effectivePreview}`}
                                  >
                                    <ExternalLink className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                              </div>
                            </div>
                            {!overrideUrl && autoWaveUrl && (
                              <div className="text-[10px] text-emerald-700 font-mono truncate pl-0.5" title={autoWaveUrl}>
                                Lien auto actif : {autoWaveUrl}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Carte QR (Upload + aperçu) */}
                <div className="rounded-xl border p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-xs font-semibold flex items-center gap-1.5">
                      <QrCode className="h-3.5 w-3.5 text-emerald-600" />
                      Image / photo de votre carte QR ({meta.shortLabel})
                    </div>
                    <div className="flex items-center gap-1.5">
                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border bg-white hover:bg-slate-50 text-xs font-medium cursor-pointer">
                        <Upload className="h-3.5 w-3.5" />
                        <span>{previewQrSrc ? "Changer l'image" : "Importer la carte QR"}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0] ?? null;
                            handleQrFileSelected(m.provider, f);
                            e.target.value = "";
                          }}
                        />
                      </label>
                      {previewQrSrc && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-8 text-red-600 hover:bg-red-50"
                          onClick={() =>
                            updateDraft({
                              pendingQrDataUrl: null,
                              pendingQrMime: null,
                              removeQrImage: true,
                            })
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>

                  {previewQrSrc ? (
                    <div className="flex flex-col sm:flex-row items-center gap-3 bg-slate-50 rounded-lg p-2.5 border">
                      <img
                        src={previewQrSrc}
                        alt={`Carte QR ${m.displayName}`}
                        className="w-36 h-36 object-contain rounded-lg border bg-white p-1 shrink-0"
                      />
                      <div className="text-[11px] text-muted-foreground space-y-1">
                        <div className="font-medium text-foreground">
                          {draft.pendingQrDataUrl
                            ? "Nouvelle image prête - cliquez sur Enregistrer pour publier."
                            : "Carte QR actuellement visible sur le portail partenaire."}
                        </div>
                        <div>
                          URL publique de la carte :{" "}
                          <code className="bg-muted px-1 rounded">/api/partner/v1/billing/qr/{m.provider}</code>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="text-center py-4 rounded-lg border border-dashed text-xs text-muted-foreground">
                      Aucune image QR importée. Importez la photo/capture de votre carte {meta.shortLabel} (PNG, JPEG ou WebP, max 4 Mo).
                    </div>
                  )}
                </div>

                {/* Instructions */}
                <div className="space-y-1">
                  <Label className="text-xs font-medium">Instructions affichées au partenaire</Label>
                  <Textarea
                    rows={2}
                    className="text-xs"
                    value={draft.instructions}
                    onChange={(e) => updateDraft({ instructions: e.target.value })}
                  />
                </div>

                <div className="flex justify-end">
                  <Button
                    className="bg-emerald-600 hover:bg-emerald-700 text-white"
                    disabled={saveMethodMutation.isPending}
                    onClick={() => saveMethodMutation.mutate({ provider: m.provider, draft })}
                  >
                    <Save className="h-3.5 w-3.5 mr-1.5" />
                    Enregistrer {meta.shortLabel}
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* 3. TARIFS DES ABONNEMENTS (MODIFIABLES) */}
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Tarifs des abonnements API (FCFA)</CardTitle>
              <CardDescription>
                Modifiez librement les montants et durées (ex : 3 mois, Annuel). Les changements s'appliquent aux prochains renouvellements.
              </CardDescription>
            </div>
            <Button size="sm" variant="outline" onClick={() => setNewPlanOpen(true)}>
              <Plus className="h-3.5 w-3.5 mr-1.5" />
              Ajouter une formule
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {plans.map((p) => {
            const d = planDrafts[p.code] ?? {
              name: p.name,
              description: p.description || "",
              durationMonths: String(p.durationMonths),
              amountXof: String(p.amountXof),
              isActive: p.isActive,
            };
            const setField = (patch: Partial<typeof d>) =>
              setPlanDrafts((prev) => ({ ...prev, [p.code]: { ...d, ...patch } }));

            return (
              <div key={p.code} className="rounded-xl border p-3.5 space-y-3 bg-slate-50/40">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className="md:col-span-4 space-y-1">
                    <Label className="text-[11px]">
                      Nom de la formule (<code className="text-[10px]">{p.code}</code>)
                    </Label>
                    <Input
                      className="bg-white h-9 text-xs"
                      value={d.name}
                      onChange={(e) => setField({ name: e.target.value })}
                    />
                  </div>
                  <div className="md:col-span-2 space-y-1">
                    <Label className="text-[11px]">Durée (mois)</Label>
                    <Input
                      type="number"
                      min={1}
                      max={120}
                      className="bg-white h-9 text-xs"
                      value={d.durationMonths}
                      onChange={(e) => setField({ durationMonths: e.target.value })}
                    />
                  </div>
                  <div className="md:col-span-3 space-y-1">
                    <Label className="text-[11px]">Montant (FCFA / XOF)</Label>
                    <Input
                      type="number"
                      min={0}
                      step={500}
                      className="bg-white h-9 text-xs font-semibold"
                      value={d.amountXof}
                      onChange={(e) => setField({ amountXof: e.target.value })}
                    />
                  </div>
                  <div className="md:col-span-3 flex items-center justify-between md:justify-end gap-2">
                    <div className="flex items-center gap-1.5">
                      <Switch checked={d.isActive} onCheckedChange={(v) => setField({ isActive: v })} />
                      <span className="text-xs text-muted-foreground">{d.isActive ? "Active" : "Inactive"}</span>
                    </div>
                    <Button
                      size="sm"
                      className="bg-emerald-600 hover:bg-emerald-700 text-white h-9"
                      disabled={updatePlanMutation.isPending}
                      onClick={() =>
                        updatePlanMutation.mutate({
                          code: p.code,
                          name: d.name.trim(),
                          description: d.description.trim(),
                          durationMonths: Number(d.durationMonths),
                          amountXof: Number(d.amountXof),
                          isActive: d.isActive,
                        })
                      }
                    >
                      <Save className="h-3.5 w-3.5 mr-1" />
                      Enregistrer
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* 4. TÉLÉCOMMANDE PRIVÉE TELEGRAM SUPERADMIN (VALIDATION EN 1 CLIC - 100 % INVISIBLE POUR LES PARTENAIRES) */}
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Send className="h-4 w-4 text-sky-600" />
                Télécommande privée Telegram (Validation paiements et appareils)
              </CardTitle>
              <CardDescription>
                100 % invisible côté partenaire : recevez chaque paiement et chaque nouvel appareil sur votre Telegram privé avec des boutons Valider / Rejeter en 1 clic.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              {telegramQuery.data?.telegram?.enabled ? (
                <Badge className="bg-emerald-600 text-white">Actif</Badge>
              ) : (
                <Badge variant="secondary">Inactif</Badge>
              )}
              <Switch checked={tgEnabled} onCheckedChange={setTgEnabled} />
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs font-medium">
                Token du Bot Telegram (@BotFather)
                {telegramQuery.data?.telegram?.hasBotToken && (
                  <span className="ml-2 text-[10.5px] font-normal text-emerald-700">
                    (Token déjà enregistré{telegramQuery.data.telegram.botUsername ? ` : @${telegramQuery.data.telegram.botUsername}` : ""})
                  </span>
                )}
              </Label>
              <Input
                type="password"
                className="text-xs font-mono"
                value={tgBotToken}
                onChange={(e) => setTgBotToken(e.target.value)}
                placeholder={telegramQuery.data?.telegram?.hasBotToken ? "Laisser vide pour conserver le token actuel" : "Ex: 7123456789:AAH..."}
                autoComplete="off"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium">Votre Chat ID Telegram privé (@userinfobot)</Label>
              <Input
                className="text-xs font-mono"
                value={tgChatId}
                onChange={(e) => setTgChatId(e.target.value)}
                placeholder="Ex: 123456789"
                autoComplete="off"
              />
            </div>
          </div>
          <div className="rounded-lg border bg-slate-50 p-2.5 text-[11px] text-slate-600 space-y-1">
            <div>
              <strong>Mise en service rapide (1 minute, 0 FCFA) :</strong> 1) Créez un bot privé sur <code>@BotFather</code> et copiez son token ; 2) Envoyez <code>/start</code> à votre bot ; 3) Récupérez votre identifiant numérique sur <code>@userinfobot</code> ; 4) Enregistrez ci-dessous.
            </div>
            {telegramQuery.data?.telegram?.webhookUrl && (
              <div>
                Webhook sécurisé : <code className="bg-white border px-1 rounded">{telegramQuery.data.telegram.webhookUrl}</code>
              </div>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={testTelegramMutation.isPending || !telegramQuery.data?.telegram?.hasBotToken}
              onClick={() => testTelegramMutation.mutate()}
            >
              <Send className="h-3.5 w-3.5 mr-1.5" />
              {testTelegramMutation.isPending ? "Envoi..." : "Envoyer un message de test"}
            </Button>
            <Button
              type="button"
              size="sm"
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              disabled={saveTelegramMutation.isPending}
              onClick={() => saveTelegramMutation.mutate()}
            >
              <Save className="h-3.5 w-3.5 mr-1.5" />
              {saveTelegramMutation.isPending ? "Enregistrement..." : "Enregistrer et activer le webhook"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Dialog : Nouvelle formule */}
      <Dialog open={newPlanOpen} onOpenChange={setNewPlanOpen}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle>Nouvelle formule d'abonnement</DialogTitle>
            <DialogDescription>Créez une durée et un tarif personnalisés en FCFA.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label className="text-xs">Nom de la formule *</Label>
              <Input value={newPlanName} onChange={(e) => setNewPlanName(e.target.value)} placeholder="Ex: Semestriel (6 mois)" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Durée (mois) *</Label>
                <Input type="number" min={1} max={120} value={newPlanDuration} onChange={(e) => setNewPlanDuration(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Montant (FCFA) *</Label>
                <Input type="number" min={0} step={500} value={newPlanAmount} onChange={(e) => setNewPlanAmount(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Description</Label>
              <Input value={newPlanDesc} onChange={(e) => setNewPlanDesc(e.target.value)} placeholder="Accès API partenaire 6 mois" />
            </div>
          </div>
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button variant="outline" onClick={() => setNewPlanOpen(false)}>Annuler</Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              disabled={!newPlanName.trim() || createPlanMutation.isPending}
              onClick={() => createPlanMutation.mutate()}
            >
              Créer la formule
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog : Enregistrer un paiement manuel (en attente ou validation immédiate) */}
      <Dialog open={manualPayOpen} onOpenChange={setManualPayOpen}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>Enregistrer un paiement manuel</DialogTitle>
            <DialogDescription>
              Enregistrez un règlement Wave ou PI-SPI en <strong>attente de validation</strong> (pour bloquer tout repaiement) ou validez-le immédiatement pour prolonger la <strong>même clé API</strong>.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label className="text-xs">Clé API concernée *</Label>
              <Select value={manualKeyId} onValueChange={setManualKeyId}>
                <SelectTrigger>
                  <SelectValue placeholder="Sélectionner une clé" />
                </SelectTrigger>
                <SelectContent>
                  {activeKeys.map((k) => (
                    <SelectItem key={k.id} value={String(k.id)}>
                      {k.appName} - {k.label} ({k.keyPrefix}•••){k.hasPendingPayment ? " [En attente]" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {activeKeys.find((k) => String(k.id) === manualKeyId)?.hasPendingPayment && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950 space-y-1.5">
                <div className="font-semibold">
                  Un paiement est déjà en attente de validation sur cette clé.
                </div>
                <div>
                  Validez ou rejetez d'abord la demande dans l'onglet <strong>En attente</strong> pour éviter tout double enregistrement.
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs bg-white border-amber-400 text-amber-950"
                  onClick={() => {
                    setManualPayOpen(false);
                    setPaymentStatusFilter("pending_review");
                  }}
                >
                  Ouvrir l'onglet En attente
                </Button>
              </div>
            )}
            <div className="space-y-1">
              <Label className="text-xs">Statut à l'enregistrement *</Label>
              <Select value={manualMode} onValueChange={(v: any) => setManualMode(v)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pending_review">En attente de validation (bloque le repaiement)</SelectItem>
                  <SelectItem value="approve_now">Valider immédiatement et prolonger la clé</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Formule *</Label>
                <Select value={manualPlanCode} onValueChange={setManualPlanCode}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {plans.map((p) => (
                      <SelectItem key={p.code} value={p.code}>
                        {p.name} ({formatXof(p.amountXof)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Moyen de paiement *</Label>
                <Select value={manualProvider} onValueChange={(v: any) => setManualProvider(v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="wave">Wave</SelectItem>
                    <SelectItem value="orange_money">Orange Money</SelectItem>
                    <SelectItem value="tigo">Tigo / Free Money (Yas)</SelectItem>
                    <SelectItem value="pispi">PI-SPI UEMOA</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">ID / Référence transaction</Label>
                <Input value={manualTxRef} onChange={(e) => setManualTxRef(e.target.value)} placeholder="Ex: TXN-WAVE-..." />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Montant reçu (FCFA)</Label>
                <Input
                  type="number"
                  min={0}
                  value={manualAmount}
                  onChange={(e) => setManualAmount(e.target.value)}
                  placeholder="Tarif par défaut"
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Numéro / Compte émetteur (optionnel)</Label>
              <Input value={manualSender} onChange={(e) => setManualSender(e.target.value)} placeholder="Ex: +221 77 ..." />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Note interne (optionnel)</Label>
              <Textarea rows={2} value={manualNote} onChange={(e) => setManualNote(e.target.value)} placeholder="Reçu confirmé sur Wave / PI-SPI..." />
            </div>
          </div>
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button variant="outline" onClick={() => setManualPayOpen(false)}>Annuler</Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              disabled={
                !manualKeyId ||
                !manualPlanCode ||
                manualPaymentMutation.isPending ||
                Boolean(activeKeys.find((k) => String(k.id) === manualKeyId)?.hasPendingPayment)
              }
              onClick={() => manualPaymentMutation.mutate()}
            >
              {manualMode === "pending_review"
                ? "Mettre en attente de validation"
                : "Valider et prolonger la clé"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog : Aperçu capture justificative */}
      <Dialog open={!!proofModal} onOpenChange={(o) => !o && setProofModal(null)}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>Justificatif de paiement #{proofModal?.paymentId}</DialogTitle>
            <DialogDescription>
              {proofModal?.provider ? `${proofModal.provider.toUpperCase()}` : ""}
              {proofModal?.transactionRef ? ` - Réf: ${proofModal.transactionRef}` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            {proofModal?.loading && (
              <div className="text-center py-10 text-sm text-muted-foreground">Chargement de la capture...</div>
            )}
            {proofModal?.error && (
              <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg p-3">{proofModal.error}</div>
            )}
            {proofModal?.dataUrl && (
              <img
                src={proofModal.dataUrl}
                alt="Preuve de paiement"
                className="w-full max-h-[65dvh] object-contain rounded-lg border bg-slate-50"
              />
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setProofModal(null)}>Fermer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog : Rejeter un paiement */}
      <Dialog open={!!rejectTarget} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-red-600">Rejeter la preuve de paiement</DialogTitle>
            <DialogDescription>
              Demande #{rejectTarget?.id} pour <strong>{rejectTarget?.appName}</strong> ({rejectTarget?.planName}). Indiquez le motif afin que le partenaire puisse soumettre une preuve valide.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label className="text-xs">Motif du rejet *</Label>
            <Textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Ex: Référence introuvable sur le relevé Wave, ou montant incomplet..."
            />
          </div>
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button variant="outline" onClick={() => setRejectTarget(null)}>Annuler</Button>
            <Button
              variant="destructive"
              disabled={!rejectReason.trim() || rejectPaymentMutation.isPending}
              onClick={() =>
                rejectTarget &&
                rejectPaymentMutation.mutate({ paymentId: rejectTarget.id, reason: rejectReason.trim() })
              }
            >
              Confirmer le rejet
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog : Confirmer validation et prolongation clé API */}
      <Dialog open={!!approveTarget} onOpenChange={(o) => !o && setApproveTarget(null)}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-emerald-700">Valider le paiement et prolonger la clé</DialogTitle>
            <DialogDescription>
              Confirmez-vous la validation de la demande #{approveTarget?.id} pour <strong>{approveTarget?.appName}</strong> ({approveTarget?.planName} - {approveTarget ? formatXof(approveTarget.expectedAmountXof) : ""}) ? La clé API associée sera immédiatement prolongée.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button type="button" variant="outline" onClick={() => setApproveTarget(null)}>Annuler</Button>
            <Button
              type="button"
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              disabled={approvePaymentMutation.isPending}
              onClick={() => {
                if (!approveTarget) return;
                approvePaymentMutation.mutate(approveTarget.id);
                setApproveTarget(null);
              }}
            >
              Confirmer la validation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
