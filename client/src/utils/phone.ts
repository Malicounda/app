/**
 * Formate un numéro de téléphone sénégalais au format `XX XXX XX XX` (9 chiffres max).
 */
export function formatSenegalPhone(value: string): string {
  const digits = String(value || "").replace(/\D/g, "").slice(0, 9);
  if (digits.length <= 2) return digits;
  if (digits.length <= 5) return `${digits.slice(0, 2)} ${digits.slice(2)}`;
  if (digits.length <= 7) return `${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5)}`;
  return `${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5, 7)} ${digits.slice(7)}`;
}

/**
 * Vérifie qu'un numéro contient exactement 9 chiffres.
 */
export function isValidSenegalPhone(value: string): boolean {
  return String(value || "").replace(/\D/g, "").length === 9;
}
