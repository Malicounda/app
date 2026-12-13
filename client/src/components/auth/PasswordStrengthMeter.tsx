import { CheckCircle2, XCircle } from "lucide-react";

export type PasswordStrengthLevel = "weak" | "medium" | "strong";

export interface PasswordStrengthResult {
  level: PasswordStrengthLevel;
  label: "Faible" | "Moyen" | "Fort";
  segments: 1 | 2 | 3;
  checks: {
    minLength: boolean;
    hasUpper: boolean;
    hasLower: boolean;
    hasNumber: boolean;
    hasSpecial: boolean;
  };
}

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const value = String(password || "");
  const checks = {
    minLength: value.length >= 8,
    hasUpper: /[A-Z]/.test(value),
    hasLower: /[a-z]/.test(value),
    hasNumber: /\d/.test(value),
    hasSpecial: /[^A-Za-z0-9]/.test(value),
  };

  const varietyCount = [
    checks.hasUpper,
    checks.hasLower,
    checks.hasNumber,
    checks.hasSpecial,
  ].filter(Boolean).length;

  if (value.length < 6 || (value.length < 8 && varietyCount <= 1)) {
    return { level: "weak", label: "Faible", segments: 1, checks };
  }

  if (
    (value.length >= 8 && varietyCount >= 3 && (checks.hasSpecial || checks.hasUpper)) ||
    (value.length >= 10 && varietyCount >= 3)
  ) {
    return { level: "strong", label: "Fort", segments: 3, checks };
  }

  if (value.length >= 6 && varietyCount >= 2) {
    return { level: "medium", label: "Moyen", segments: 2, checks };
  }

  return { level: "weak", label: "Faible", segments: 1, checks };
}

export function PasswordStrengthMeter({ password }: { password: string }) {
  if (!password) return null;

  const { level, label, segments, checks } = evaluatePasswordStrength(password);

  const barColor =
    level === "strong"
      ? "bg-emerald-500"
      : level === "medium"
        ? "bg-amber-500"
        : "bg-red-500";

  const labelColor =
    level === "strong"
      ? "text-emerald-700"
      : level === "medium"
        ? "text-amber-700"
        : "text-red-600";

  const criteria = [
    { ok: checks.minLength, text: "8+ car." },
    { ok: checks.hasUpper, text: "Majuscule" },
    { ok: checks.hasNumber, text: "Chiffre" },
    { ok: checks.hasSpecial, text: "Symbole" },
  ];

  return (
    <div className="space-y-1.5 pt-1" aria-live="polite">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-slate-500">Force du mot de passe</span>
        <span className={`font-semibold ${labelColor}`}>{label}</span>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {[1, 2, 3].map((idx) => (
          <div
            key={idx}
            className={`h-1.5 rounded-full transition-colors duration-200 ${
              idx <= segments ? barColor : "bg-slate-200"
            }`}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-2.5 gap-y-1 pt-0.5">
        {criteria.map((c) => (
          <span
            key={c.text}
            className={`inline-flex items-center gap-1 text-[11px] ${
              c.ok ? "text-emerald-700 font-medium" : "text-slate-400"
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${c.ok ? "bg-emerald-500" : "bg-slate-300"}`} />
            {c.text}
          </span>
        ))}
      </div>
    </div>
  );
}

export function PasswordMatchIndicator({
  password,
  confirmPassword,
}: {
  password: string;
  confirmPassword: string;
}) {
  if (!confirmPassword) return null;
  const matches = password.length > 0 && password === confirmPassword;

  return (
    <div
      aria-live="polite"
      className={`flex items-center gap-1.5 pt-1 text-xs font-medium ${
        matches ? "text-emerald-700" : "text-red-600"
      }`}
    >
      {matches ? (
        <>
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>Les mots de passe sont identiques</span>
        </>
      ) : (
        <>
          <XCircle className="h-3.5 w-3.5 shrink-0" />
          <span>Les mots de passe ne correspondent pas</span>
        </>
      )}
    </div>
  );
}
