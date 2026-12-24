import * as React from "react";
import { toast as sonnerToast } from "sonner";
import { hapticSaveLight, hapticScanError, hapticSensitiveMedium } from "@/lib/haptics";

export interface ToastInput {
  id?: string | number;
  title?: React.ReactNode;
  description?: React.ReactNode;
  variant?: "default" | "destructive" | string;
  duration?: number;
  action?: React.ReactNode;
  className?: string;
}

const SENSITIVE_ACTION_PATTERN =
  /\b(supprim[eé]e?s?|r[eé]voqu[eé]e?s?|dissoci[eé]e?s?|d[eé]sactiv[eé]e?s?|annul[eé]e?s?|r[eé]initialis[eé]e?s?|archiv[eé]e?s?)\b/i;

const SAVE_ACTION_PATTERN =
  /\b(enregistr[eé]e?s?|sauvegard[eé]e?s?|cr[eé][eé]e?s?|valid[eé]e?s?|modifi[eé]e?s?|mis[e]?\s+[aà]\s+jour|envoy[eé]e?s?|associ[eé]e?s?|d[eé]livr[eé]e?s?|sign[eé]e?s?|confirm[eé]e?s?|appliqu[eé]e?s?)\b/i;

const SUCCESS_PATTERN =
  /\b(succ[eè]s|enregistr[eé]e?s?|cr[eé][eé]e?s?|modifi[eé]e?s?|mis[e]?\s+[aà]\s+jour|supprim[eé]e?s?|valid[eé]e?s?|r[eé]ussie?s?|envoy[eé]e?s?|t[eé]l[eé]vers[eé]e?s?|import[eé]e?s?|copi[eé]e?s?|export[eé]e?s?|actualis[eé]e?s?|r[eé]initialis[eé]e?s?|activ[eé]e?s?|d[eé]sactiv[eé]e?s?|associ[eé]e?s?|dissoci[eé]e?s?|appliqu[eé]e?s?|confirm[eé]e?s?|r[eé]tablie?s?|d[eé]livr[eé]e?s?|sign[eé]e?s?|connect[eé]e?s?|d[eé]connect[eé]e?s?|sauvegard[eé]e?s?|archiv[eé]e?s?)\b/i;

const WARNING_PATTERN =
  /\b(attention|avertissement|hors[\s-]ligne|offline|incomplet|expir[eé]|limite|requis|obligatoire|manquant|introuvable|d[eé]j[aà]\s+existant|doublon|verrouill[eé])\b/i;

const ERROR_PATTERN =
  /\b(erreur|[eé]chec|impossible|refus[eé]|invalide|interdit|non\s+autoris[eé]|blo[qk]u[eé]|probl[eè]me|incident)\b/i;

function extractPlainText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  return "";
}

function toast({ title, description, variant, duration, id }: ToastInput) {
  const titleText = extractPlainText(title).trim();
  const descText = extractPlainText(description).trim();
  const combined = `${titleText} ${descText}`.trim();

  // Éviter le titre générique redondant "Succès" ou "Erreur" quand une description claire est présente
  const isGenericTitle =
    titleText.length > 0 &&
    descText.length > 0 &&
    /^(succ[eè]s|erreur|information|attention|ok)$/i.test(titleText);

  const primaryMessage = isGenericTitle
    ? description
    : title || description || "Notification";
  const secondaryDescription = isGenericTitle
    ? undefined
    : title
      ? description
      : undefined;

  const opts = {
    id,
    description: secondaryDescription,
    duration: duration ?? (variant === "destructive" ? 5000 : 4000),
  };

  let toastId: string | number;
  if (variant === "destructive" || (!variant && ERROR_PATTERN.test(titleText))) {
    toastId = sonnerToast.error(primaryMessage, opts);
    hapticScanError();
  } else if (SUCCESS_PATTERN.test(combined)) {
    toastId = sonnerToast.success(primaryMessage, opts);
    if (SENSITIVE_ACTION_PATTERN.test(combined)) {
      hapticSensitiveMedium();
    } else if (SAVE_ACTION_PATTERN.test(combined)) {
      hapticSaveLight();
    }
  } else if (WARNING_PATTERN.test(combined)) {
    toastId = sonnerToast.warning(primaryMessage, opts);
  } else {
    toastId = sonnerToast.info(primaryMessage, opts);
  }

  return {
    id: String(toastId),
    dismiss: () => sonnerToast.dismiss(toastId),
    update: (next: ToastInput) => toast({ ...next, id: toastId }),
  };
}

function useToast() {
  return {
    toasts: [] as Array<ToastInput & { id: string }>,
    toast,
    dismiss: (toastId?: string | number) => sonnerToast.dismiss(toastId),
  };
}

export { toast, useToast };
