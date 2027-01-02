/**
 * Catalogue centralisé et extensible des textes de notifications et boîtes de dialogue
 * du système SCODI, ainsi que du style global des dialogues (forme, couleur d'accent, taille).
 *
 * Stocké dans `theme_systeme.config` (`systemMessages` et `dialogStyle`) et synchronisé
 * localement dans `localStorage("theme:superadmin")` pour un accès instantané (0 ms, même hors-ligne).
 */

export type SystemMessageCategoryId =
  | "sync"
  | "clock"
  | "permits"
  | "taxes"
  | "harvests"
  | "archives"
  | "alerts";

export interface SystemMessageCategoryMeta {
  id: SystemMessageCategoryId;
  label: string;
  description: string;
}

export interface SystemMessageDefinition {
  key: string;
  category: SystemMessageCategoryId;
  kind: "notification" | "dialog" | "alert";
  label: string;
  defaultTitle: string;
  defaultBody: string;
  variables?: string[];
}

export interface SystemMessageOverride {
  title?: string;
  body?: string;
}

export type SystemMessagesOverridesMap = Record<string, SystemMessageOverride>;

export interface SystemDialogStyleConfig {
  /** Rayon des coins des modales et boîtes de dialogue (px). */
  borderRadiusPx: number;
  /** Couleur d'accentuation (boutons de confirmation, bordures actives). */
  accentColor: string;
  /** Taille de police dans les dialogues (0 = hérite de l'onglet Typographie et Polices). */
  fontSizePx: number;
}

export const DEFAULT_SYSTEM_DIALOG_STYLE: SystemDialogStyleConfig = {
  borderRadiusPx: 14,
  accentColor: "#0b5d3f",
  fontSizePx: 0,
};

export const SYSTEM_MESSAGE_CATEGORIES: SystemMessageCategoryMeta[] = [
  {
    id: "sync",
    label: "Synchronisation et Hors-ligne",
    description: "Notifications de synchronisation, reprise réseau et démarrage sécurisé.",
  },
  {
    id: "clock",
    label: "Horodatage et Sécurité",
    description: "Messages liés au contrôle d'horloge appareil et à la confirmation Administrateur.",
  },
  {
    id: "permits",
    label: "Permis et Périodes Spécifiques",
    description: "Blocages et informations lors de la délivrance des permis par période.",
  },
  {
    id: "taxes",
    label: "Taxes d'Abattage et Quotas",
    description: "Alertes de quota épuisé, quota insuffisant et mode hors-ligne sous quota.",
  },
  {
    id: "harvests",
    label: "Prélèvements et Carnet",
    description: "Signalements hors période, synchronisation tardive et géolocalisation.",
  },
  {
    id: "archives",
    label: "Archives et Campagnes",
    description: "Boîtes de confirmation pour figeage, défigeage et suppression d'archives.",
  },
  {
    id: "alerts",
    label: "Alertes et Messagerie",
    description: "Titres et textes par défaut des notifications push d'alertes.",
  },
];

export const SYSTEM_MESSAGE_CATALOG: SystemMessageDefinition[] = [
  {
    key: "sync_completed",
    category: "sync",
    kind: "notification",
    label: "Synchronisation terminée (notification système)",
    defaultTitle: "Synchronisation terminée",
    defaultBody: "Synchronisation : {success} réussie(s), {failed} échouée(s)",
    variables: ["success", "failed"],
  },
  {
    key: "boot_safe_mode",
    category: "sync",
    kind: "notification",
    label: "Mode dégradé au démarrage",
    defaultTitle: "Mode dégradé",
    defaultBody: "Le démarrage sécurisé a échoué 3 fois. La synchronisation est désactivée. Contactez le support.",
  },
  {
    key: "boot_audit_warning",
    category: "sync",
    kind: "notification",
    label: "Alerte intégrité journal local",
    defaultTitle: "Intégrité Audit",
    defaultBody: "Une anomalie de la chaîne d'audit locale a été détectée. Les données restent intactes.",
  },
  {
    key: "clock_tamper_error",
    category: "clock",
    kind: "alert",
    label: "Horodatage appareil incorrect (APK / Desktop)",
    defaultTitle: "Horodatage de l'appareil incorrect",
    defaultBody:
      "Date et heure de votre appareil incorrectes. Veuillez activer la date et l'heure automatiques dans les paramètres de votre appareil, puis réessayer.",
  },
  {
    key: "clock_future_error",
    category: "clock",
    kind: "alert",
    label: "Horodatage dans le futur",
    defaultTitle: "Date dans le futur détectée",
    defaultBody:
      "Date et heure de votre appareil incorrectes (horodatage dans le futur). Activez la date et l'heure automatiques puis réessayer.",
  },
  {
    key: "admin_code_required",
    category: "clock",
    kind: "dialog",
    label: "Demande du code Administrateur (actions sensibles)",
    defaultTitle: "Confirmation Administrateur requise",
    defaultBody: "Saisissez votre mot de passe Administrateur pour confirmer cette opération sensible.",
  },
  {
    key: "permit_period_closed",
    category: "permits",
    kind: "alert",
    label: "Période spécifique fermée (Permis)",
    defaultTitle: "Période spécifique fermée",
    defaultBody: "La période spécifique de ce permis est fermée depuis le {endDate} ({startDate} - {endDate}).",
    variables: ["startDate", "endDate"],
  },
  {
    key: "permit_period_not_open",
    category: "permits",
    kind: "alert",
    label: "Période spécifique non ouverte (Permis)",
    defaultTitle: "Période non ouverte",
    defaultBody: "La période spécifique de ce permis n'est pas encore ouverte (ouverture prévue le {startDate}).",
    variables: ["startDate"],
  },
  {
    key: "permit_campaign_ended",
    category: "permits",
    kind: "alert",
    label: "Campagne générale terminée (Permis)",
    defaultTitle: "Campagne terminée",
    defaultBody: "Impossible de délivrer ce permis : la campagne de chasse est terminée.",
  },
  {
    key: "tax_quota_exhausted",
    category: "taxes",
    kind: "alert",
    label: "Quota d'espèce épuisé (Taxes)",
    defaultTitle: "Quota épuisé",
    defaultBody: "Le quota de l'espèce « {species} » est épuisé ({used}/{quota}). Aucune nouvelle taxe ne peut être délivrée.",
    variables: ["species", "used", "quota"],
  },
  {
    key: "tax_quota_insufficient",
    category: "taxes",
    kind: "alert",
    label: "Quota insuffisant pour la quantité demandée",
    defaultTitle: "Quota insuffisant",
    defaultBody: "Il ne reste que {remaining} unité(s) disponible(s) sur {quota} pour « {species} » sur cette campagne.",
    variables: ["species", "remaining", "quota"],
  },
  {
    key: "tax_offline_quota_locked",
    category: "taxes",
    kind: "alert",
    label: "Espèce sous quota verrouillée hors-ligne",
    defaultTitle: "Connexion requise (espèce sous quota)",
    defaultBody: "Connexion requise : « {species} » est soumise à un quota national. Reconnectez-vous pour enregistrer cette taxe.",
    variables: ["species"],
  },
  {
    key: "harvest_out_of_period",
    category: "harvests",
    kind: "alert",
    label: "Prélèvement déclaré hors période spécifique",
    defaultTitle: "Hors période",
    defaultBody: "Prélèvement du {date} hors période spécifique autorisée ({range}). À vérifier par l'agent (correction ou constat d'infraction).",
    variables: ["date", "range"],
  },
  {
    key: "harvest_late_sync",
    category: "harvests",
    kind: "alert",
    label: "Prélèvement synchronisé tardivement",
    defaultTitle: "Synchro tardive",
    defaultBody: "Prélèvement daté du {harvestDate}, synchronisé sur le serveur le {syncDate} (+{days} j).",
    variables: ["harvestDate", "syncDate", "days"],
  },
  {
    key: "harvest_gps_required",
    category: "harvests",
    kind: "alert",
    label: "Position GPS requise",
    defaultTitle: "GPS requis",
    defaultBody: "Autorisez la géolocalisation pour enregistrer votre prélèvement.",
  },
  {
    key: "archive_freeze_confirm",
    category: "archives",
    kind: "dialog",
    label: "Confirmation figeage de campagne",
    defaultTitle: "Figer la campagne {campaign} en archive",
    defaultBody:
      "Un instantané consolidé des données opérationnelles de cette campagne sera enregistré dans la table permanente des archives.",
    variables: ["campaign"],
  },
  {
    key: "archive_unfreeze_confirm",
    category: "archives",
    kind: "dialog",
    label: "Confirmation défigeage (reprise du Live)",
    defaultTitle: "Défiger la campagne {campaign}",
    defaultBody:
      "L'instantané figé sera retiré des archives statiques et le dossier repassera immédiatement en mode En cours (Live).",
    variables: ["campaign"],
  },
  {
    key: "archive_delete_confirm",
    category: "archives",
    kind: "dialog",
    label: "Confirmation suppression d'archive",
    defaultTitle: "Supprimer l'archive {campaign} ?",
    defaultBody: "Seule cette ligne archivée sera retirée. Les données opérationnelles de la plateforme ne sont pas concernées.",
    variables: ["campaign"],
  },
  {
    key: "push_default_title",
    category: "alerts",
    kind: "notification",
    label: "Titre par défaut d'une notification push",
    defaultTitle: "Nouvelle Alerte SYSCoDi",
    defaultBody: "Une nouvelle notification est disponible dans votre espace.",
  },
  {
    key: "account_deletion_confirm",
    category: "clock",
    kind: "dialog",
    label: "Confirmation suppression de compte (Chasseur et Guide)",
    defaultTitle: "Supprimer mon compte",
    defaultBody:
      "Votre compte sera immédiatement désactivé et déconnecté. Vos permis délivrés, taxes d'abattage, prélèvements synchronisés et dossiers réglementaires restent conservés jusqu'à la fin de la campagne avant clôture définitive par l'administration.",
  },
];

function readSuperAdminThemeRaw(): any {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem("theme:superadmin");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function resolveSystemMessagesMap(
  override?: SystemMessagesOverridesMap | null
): SystemMessagesOverridesMap {
  if (override && typeof override === "object") return override;
  const cfg = readSuperAdminThemeRaw();
  if (cfg?.systemMessages && typeof cfg.systemMessages === "object") {
    return cfg.systemMessages as SystemMessagesOverridesMap;
  }
  return {};
}

export function resolveSystemDialogStyle(
  override?: Partial<SystemDialogStyleConfig> | null
): SystemDialogStyleConfig {
  const src =
    override && typeof override === "object"
      ? override
      : (readSuperAdminThemeRaw()?.dialogStyle as Partial<SystemDialogStyleConfig> | undefined);
  const radius = Number(src?.borderRadiusPx);
  const fontSize = Number(src?.fontSizePx);
  const accent =
    typeof src?.accentColor === "string" && /^#[0-9a-fA-F]{6}$/.test(src.accentColor.trim())
      ? src.accentColor.trim()
      : DEFAULT_SYSTEM_DIALOG_STYLE.accentColor;
  return {
    borderRadiusPx: Number.isFinite(radius) && radius >= 4 && radius <= 28 ? Math.round(radius) : DEFAULT_SYSTEM_DIALOG_STYLE.borderRadiusPx,
    accentColor: accent,
    fontSizePx: Number.isFinite(fontSize) && fontSize >= 11 && fontSize <= 20 ? Math.round(fontSize) : 0,
  };
}

function interpolateTemplate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (full, key) =>
    vars[key] !== undefined && vars[key] !== null ? String(vars[key]) : full
  );
}

/**
 * Résout le titre et le corps d'un message système (personnalisé dans SuperAdmin -> Thème,
 * ou valeur par défaut du catalogue) avec interpolation des variables `{...}`.
 */
export function getSystemMessage(
  key: string,
  vars?: Record<string, string | number>
): { title: string; body: string } {
  const def = SYSTEM_MESSAGE_CATALOG.find((m) => m.key === key);
  const overrides = resolveSystemMessagesMap();
  const custom = overrides[key];
  const rawTitle =
    typeof custom?.title === "string" && custom.title.trim()
      ? custom.title.trim()
      : def?.defaultTitle || key;
  const rawBody =
    typeof custom?.body === "string" && custom.body.trim()
      ? custom.body.trim()
      : def?.defaultBody || "";
  return {
    title: interpolateTemplate(rawTitle, vars),
    body: interpolateTemplate(rawBody, vars),
  };
}

/**
 * Applique dynamiquement le style des boîtes de dialogue et notifications sur :root.
 */
export function applySystemDialogStyleToDocument(
  override?: Partial<SystemDialogStyleConfig> | null
): void {
  if (typeof document === "undefined") return;
  const style = resolveSystemDialogStyle(override);
  const root = document.documentElement;
  root.style.setProperty("--scodi-dialog-radius", `${style.borderRadiusPx}px`);
  root.style.setProperty("--scodi-dialog-accent", style.accentColor);
  if (style.fontSizePx > 0) {
    root.style.setProperty("--scodi-dialog-font-size", `${style.fontSizePx}px`);
  } else {
    root.style.removeProperty("--scodi-dialog-font-size");
  }
}
