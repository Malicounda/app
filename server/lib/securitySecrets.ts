/**
 * Résolution sécurisée des secrets applicatifs (JWT et Session).
 * En production, l'absence de secret configuré bloque immédiatement l'opération
 * pour éviter tout usage d'une clé par défaut prévisible.
 */

export function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET || process.env.JWT_TOKEN;
  if (configured && configured.trim().length > 0) {
    return configured.trim();
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('CRITICAL SECURITY ERROR: JWT_SECRET est obligatoire en production.');
  }
  return 'dev_only_jwt_secret_change_in_prod';
}

export function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET;
  if (configured && configured.trim().length > 0) {
    return configured.trim();
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('CRITICAL SECURITY ERROR: SESSION_SECRET est obligatoire en production.');
  }
  return 'dev_only_session_secret_change_in_prod';
}
