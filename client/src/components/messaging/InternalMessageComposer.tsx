import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useNavMenuPolicy } from "@/hooks/useNavMenuPolicy";
import { Lock, User as UserIcon, Users as UsersIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { compressImageFileToWebp, isImageUploadFile } from "@/lib/imageCompression";

export interface InternalMessageComposerTarget {
  key: string;
  label: string;
  description?: string;
}

export interface InternalMessageComposerRegionOption {
  value: string;
  label: string;
}

export interface InternalMessageComposerSubmitPayload {
  type: "individual" | "group";
  content: string;
  recipientIdentifier?: string;
  selectedTargets?: string[];
  attachment?: File | null;
  regionValue?: string;
}

interface InternalMessageComposerProps {
  loading?: boolean;
  onSubmit: (payload: InternalMessageComposerSubmitPayload) => Promise<boolean> | boolean;
  regionTargets?: InternalMessageComposerTarget[];
  allowIndividual?: boolean;
  allowGroup?: boolean;
  defaultMode?: "individual" | "group";
  maxLength?: number;
  regionOptions?: InternalMessageComposerRegionOption[];
  defaultRegionValue?: string;
  adminRecipients?: Array<{ value: string; label: string }>;
  showAdminQuickPick?: boolean;
  initialRecipient?: string;
  initialRecipientLabel?: string;
  onCancel?: () => void;
}

const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024; // 5 Mo

const INDIVIDUAL_PLACEHOLDER = "Téléphone (avec/sans indicatif), matricule, e-mail ou pièce d'identité";

export function InternalMessageComposer({
  loading,
  onSubmit,
  regionTargets = [],
  allowIndividual = true,
  allowGroup = true,
  defaultMode = "individual",
  maxLength = 160,
  regionOptions = [],
  defaultRegionValue,
  adminRecipients = [],
  showAdminQuickPick = false,
  initialRecipient,
  initialRecipientLabel,
  onCancel,
}: InternalMessageComposerProps) {
  const hasGroupMode = allowGroup && regionTargets.length > 0;
  const hasIndividualMode = allowIndividual;
  const initialMode = useMemo(() => {
    if (!hasIndividualMode && hasGroupMode) {
      return "group";
    }
    if (!hasGroupMode && hasIndividualMode) {
      return "individual";
    }
    return defaultMode;
  }, [defaultMode, hasGroupMode, hasIndividualMode]);

  const { isFeatureVisible, isFeatureLocked } = useNavMenuPolicy();
  const attachmentsVisible = isFeatureVisible("func-sms-attachments");
  const attachmentsLocked = isFeatureLocked("func-sms-attachments");

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [mode, setMode] = useState<"individual" | "group">(initialMode);
  const [message, setMessage] = useState("");
  const [recipientValue, setRecipientValue] = useState(initialRecipient || "");
  const [recipientSelected, setRecipientSelected] = useState(false);

  useEffect(() => {
    if (initialRecipient && initialRecipient.trim()) {
      setMode("individual");
      setRecipientValue(initialRecipient.trim());
      setRecipientSelected(false);
    }
  }, [initialRecipient]);
  const [selectedTargets, setSelectedTargets] = useState<string[]>([]);
  const [attachment, setAttachment] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [regionValue, setRegionValue] = useState<string | undefined>(() => {
    if (!regionOptions.length) return undefined;
    return defaultRegionValue ?? regionOptions[0]?.value;
  });

  const toggleTarget = (key: string) => {
    setSelectedTargets((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  const resetForm = () => {
    setMessage("");
    setRecipientValue("");
    setRecipientSelected(false);
    setSelectedTargets([]);
    setAttachment(null);
    setError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleSubmit = async () => {
    if (!message.trim()) {
      setError("Le message ne peut pas être vide.");
      return;
    }
    if (message.length > maxLength) {
      setError(`Le message doit contenir au maximum ${maxLength} caractères.`);
      return;
    }
    if (attachment && attachment.size > MAX_ATTACHMENT_SIZE) {
      setError("La pièce jointe ne doit pas dépasser 5 Mo.");
      return;
    }

    if (mode === "individual" && hasIndividualMode) {
      const trimmedRecipient = recipientValue.trim();
      if (!trimmedRecipient) {
        setError("Veuillez saisir le numéro de téléphone, matricule, e-mail ou numéro de pièce d'identité du destinataire.");
        return;
      }
      const result = await onSubmit({
        type: "individual",
        content: message.trim(),
        recipientIdentifier: trimmedRecipient,
        attachment,
      });
      if (result) {
        resetForm();
      }
      return;
    }

    if (mode === "group" && hasGroupMode) {
      if (!selectedTargets.length) {
        setError("Sélectionnez au moins un groupe de destinataires.");
        return;
      }
      const result = await onSubmit({
        type: "group",
        content: message.trim(),
        selectedTargets,
        attachment,
        regionValue,
      });
      if (result) {
        resetForm();
      }
      return;
    }

    setError("Mode d'envoi indisponible.");
  };

  return (
    <div className="w-full space-y-3">
      <div className="space-y-1">
        <Label className="text-sm font-medium text-gray-700">Type d'envoi</Label>
        <div className="flex items-center gap-2">
          {hasIndividualMode && (
            <button
              type="button"
              onClick={() => {
                setMode("individual");
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm border transition-colors ${mode === 'individual' ? 'bg-green-700 border-green-700 text-white' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'}`}
            >
              <UserIcon className={`h-4 w-4 ${mode === 'individual' ? 'text-white' : 'text-gray-500'}`} />
              Envoi individuel
            </button>
          )}
          {hasGroupMode && (
            <button
              type="button"
              onClick={() => {
                setMode("group");
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm border transition-colors ${mode === 'group' ? 'bg-green-700 border-green-700 text-white' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'}`}
            >
              <UsersIcon className={`h-4 w-4 ${mode === 'group' ? 'text-white' : 'text-gray-500'}`} />
              Envoi groupé
            </button>
          )}
        </div>
      </div>

      <div className="space-y-3">
        {hasIndividualMode && mode === "individual" && (
          <div className="space-y-1.5">
            <Label htmlFor="internal-message-recipient" className="text-sm font-medium text-gray-700">
              Destinataire
            </Label>
            <div className="flex flex-col gap-2">
              {showAdminQuickPick && Array.isArray(adminRecipients) && adminRecipients.length > 0 && (
                <div className="relative w-full min-w-0">
                  <UserIcon className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <Select
                    value={recipientSelected && recipientValue ? recipientValue : "__none__"}
                    onValueChange={(val) => {
                      const v = val === "__none__" ? "" : val;
                      setRecipientValue(v);
                      setRecipientSelected(Boolean(String(v || '').trim()));
                    }}
                  >
                    <SelectTrigger className="h-10 w-full pl-9 pr-3 text-sm bg-white border-input">
                      <SelectValue placeholder="- Sélectionner un destinataire -" />
                    </SelectTrigger>
                    <SelectContent className="w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                      <SelectItem value="__none__">- Sélectionner un destinataire -</SelectItem>
                      {adminRecipients.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="relative">
                <UserIcon className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <Input
                  id="internal-message-recipient"
                  className={`w-full pl-9 ${recipientSelected ? 'bg-gray-100 text-gray-500' : ''}`}
                  value={recipientValue}
                  onChange={(event) => {
                    setRecipientValue(event.target.value);
                    setRecipientSelected(false);
                  }}
                  placeholder={INDIVIDUAL_PLACEHOLDER}
                  disabled={recipientSelected}
                />
              </div>
            </div>
            {initialRecipientLabel && recipientValue.trim() === (initialRecipient || "").trim() && (
              <p className="text-xs font-medium text-emerald-700 leading-snug">
                Destinataire identifié : {initialRecipientLabel}
              </p>
            )}
            <p className="text-xs text-gray-500 leading-snug">
              Indiquez le numéro de téléphone (avec ou sans indicatif, espaces acceptés), le matricule, l'adresse e-mail ou le numéro de pièce d'identité du destinataire. Vous pouvez en mettre plusieurs en les séparant par ";".
            </p>
          </div>
        )}

        {hasGroupMode && mode === "group" && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-sm font-medium text-gray-700">Destinataires</Label>
              <div className="flex flex-wrap gap-2">
                {regionTargets.map((target) => {
                  const active = selectedTargets.includes(target.key);
                  return (
                    <button
                      key={target.key}
                      type="button"
                      onClick={() => toggleTarget(target.key)}
                      className={`inline-flex items-center justify-center rounded-lg px-3 py-2 text-sm border transition-colors ${active ? 'bg-green-700 border-green-700 text-white' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'}`}
                    >
                      {target.label}
                    </button>
                  );
                })}
              </div>
            </div>
            {regionOptions.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="internal-message-region" className="text-sm font-medium text-gray-700">
                  Région ciblée
                </Label>
                <Select
                  value={regionValue || "__none__"}
                  onValueChange={(val) => setRegionValue(val === "__none__" ? "" : val)}
                >
                  <SelectTrigger id="internal-message-region" className="h-10 w-full bg-white text-sm">
                    <SelectValue placeholder="Sélectionner une région" />
                  </SelectTrigger>
                  <SelectContent className="w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                    {regionOptions.map((option) => (
                      <SelectItem key={option.value || "__none__"} value={option.value || "__none__"}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="space-y-1">
        <Label htmlFor="internal-message-content" className="text-sm font-medium text-gray-700">
          Message
        </Label>
        <div className="relative">
          <Textarea
            id="internal-message-content"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            maxLength={maxLength}
            placeholder={`Écrivez votre message (${maxLength} caractères max).`}
            className="min-h-[120px] resize-none"
          />
          <div className="absolute bottom-2 right-3 text-xs text-gray-400">
            {message.length} / {maxLength}
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          onChange={async (event) => {
            const rawFile = event.target.files?.[0];
            if (rawFile) {
              const processed = isImageUploadFile(rawFile)
                ? await compressImageFileToWebp(rawFile, { maxDimension: 1400, quality: 0.82 })
                : rawFile;
              setAttachment(processed);
            }
          }}
        />

        {attachment && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 bg-gray-50 rounded-lg border border-gray-200">
            <div className="text-xs text-gray-700 truncate font-medium">{attachment.name}</div>
            <span
              className="text-xs text-red-600 hover:underline cursor-pointer shrink-0"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setAttachment(null);
                if (fileInputRef.current) {
                  fileInputRef.current.value = "";
                }
              }}
            >
              Retirer
            </span>
          </div>
        )}

        {error && <p className="text-sm text-red-500">{error}</p>}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          {attachmentsVisible ? (
            <div className="flex flex-col">
              <button
                type="button"
                onClick={() => {
                  if (attachmentsLocked) {
                    setError("L'envoi de pièces jointes est verrouillé par l'administrateur.");
                    return;
                  }
                  fileInputRef.current?.click();
                }}
                className={`inline-flex items-center gap-2 rounded-lg border border-dashed px-3.5 py-2 text-xs sm:text-sm font-medium transition-colors ${
                  attachmentsLocked
                    ? "border-amber-300 bg-amber-50 text-amber-800 cursor-not-allowed"
                    : "border-gray-300 bg-gray-50 text-green-700 hover:bg-gray-100"
                }`}
              >
                {attachmentsLocked ? (
                  <>
                    <Lock className="h-3.5 w-3.5 shrink-0" />
                    <span>Pièces jointes verrouillées</span>
                  </>
                ) : (
                  <span>📎 Joindre une pièce jointe</span>
                )}
              </button>
              {!attachmentsLocked && (
                <span className="text-[11px] text-gray-500 mt-1">Taille maximale 5 Mo (fichier ou photo)</span>
              )}
            </div>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2 ml-auto">
            {onCancel && (
              <Button
                type="button"
                variant="outline"
                onClick={onCancel}
                disabled={loading}
                className="border-gray-300 text-gray-700 hover:bg-gray-100 px-5"
              >
                Annuler
              </Button>
            )}
            <Button
              type="button"
              onClick={handleSubmit}
              disabled={loading}
              className="bg-green-700 hover:bg-green-800 px-6"
            >
              {loading ? "Envoi..." : "Envoyer"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default InternalMessageComposer;
