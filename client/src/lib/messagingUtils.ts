export interface MessagingParticipantLike {
  id?: number | string | null;
  role?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  username?: string | null;
  grade?: string | null;
  roleMetierLabel?: string | null;
  role_metier_label?: string | null;
  nationality?: string | null;
  zoneAmodieeName?: string | null;
  zone_amodiee_name?: string | null;
  isSuperAdmin?: boolean | null;
  label?: string | null;
  name?: string | null;
}

const EXTERNAL_VIEWER_ROLES = new Set([
  'hunter',
  'hunting-guide',
  'hunting_guide',
  'guide',
]);

export function isExternalMessagingViewer(viewerRole?: string | null): boolean {
  return EXTERNAL_VIEWER_ROLES.has(String(viewerRole || '').trim().toLowerCase());
}

export function resolveMessagingRoleLabel(
  role?: string | null,
  isSuperAdmin?: boolean | null,
  explicitRoleMetier?: string | null,
): string {
  const cleanExplicit = String(explicitRoleMetier || '').trim();
  if (isSuperAdmin || String(role || '').trim().toLowerCase() === 'support') {
    return cleanExplicit || 'Support Technique';
  }
  if (cleanExplicit) return cleanExplicit;
  switch (String(role || '').trim().toLowerCase()) {
    case 'admin':
      return 'Administrateur';
    case 'agent':
      return 'Chef de division régional';
    case 'sub-agent':
    case 'sub_agent':
    case 'sector':
      return 'Agent de Secteur';
    case 'brigade':
      return 'Chef de Brigade';
    case 'triage':
      return 'Chef de Triage';
    case 'poste-control':
    case 'poste_controle':
      return 'Chef de Poste de Contrôle';
    case 'sous-secteur':
      return 'Agent de Sous-Secteur';
    case 'hunter':
      return 'Chasseur';
    case 'hunting-guide':
    case 'hunting_guide':
    case 'guide':
      return 'Guide de chasse';
    default:
      return '';
  }
}

/**
 * Formate l'affichage d'un participant en messagerie selon son rôle et celui du lecteur :
 * - Chasseur : "Chasseur • Prénom Nom • Nationalité"
 * - Guide de chasse : "Guide de chasse • Prénom Nom • Zone amodiée <NomZone>"
 * - Agent / Admin vu par Chasseur ou Guide : uniquement "<Rôle métier>"
 * - Agent / Admin vu par Agent / Admin : "<Grade> • <Prénom Nom> • <Rôle métier>"
 */
export function formatMessagingParticipantLabel(
  participant: MessagingParticipantLike | null | undefined,
  viewerRole?: string | null,
  fallback = 'Inconnu',
): string {
  if (!participant) return fallback;

  const roleNorm = String(participant.role || '').trim().toLowerCase();
  const isSuper = Boolean(participant.isSuperAdmin) || roleNorm === 'support';
  const fullName = [participant.firstName, participant.lastName]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .join(' ');
  const nameOrUsername =
    fullName ||
    String(participant.name || '').trim() ||
    String(participant.username || '').trim();

  if (!isSuper && roleNorm === 'hunter') {
    const nationality = String(participant.nationality || '').trim();
    return ['Chasseur', nameOrUsername, nationality].filter(Boolean).join(' • ') || 'Chasseur';
  }

  if (!isSuper && (roleNorm === 'hunting-guide' || roleNorm === 'hunting_guide' || roleNorm === 'guide')) {
    const zone = String(participant.zoneAmodieeName || participant.zone_amodiee_name || '').trim();
    const zoneLabel = zone ? (/^zone\s+amodi/i.test(zone) ? zone : `Zone amodiée ${zone}`) : '';
    return ['Guide de chasse', nameOrUsername, zoneLabel].filter(Boolean).join(' • ') || 'Guide de chasse';
  }

  const roleLabel = resolveMessagingRoleLabel(
    participant.role,
    isSuper,
    participant.roleMetierLabel || participant.role_metier_label,
  );

  if (isExternalMessagingViewer(viewerRole)) {
    return roleLabel || String(participant.label || '').trim() || 'Administration';
  }

  if (String(viewerRole || '').trim().toLowerCase() === 'amodiataire' && roleNorm !== 'amodiataire') {
    if (isSuper) return 'Support Technique';
    const grade = String(participant.grade || '').trim();
    const nom = String(participant.lastName || '').trim() || String(participant.firstName || '').trim();
    return [grade, nom].filter(Boolean).join(' ') || String(participant.label || '').trim() || 'Agent';
  }

  if (isSuper) {
    return ['Équipe Support', roleLabel || 'Support Système'].filter(Boolean).join(' • ');
  }

  const grade = String(participant.grade || '').trim();
  const composed = [grade, nameOrUsername, roleLabel].filter(Boolean).join(' • ');
  return composed || String(participant.label || '').trim() || fallback;
}

/** Identifiant API pour DELETE /api/messages/conversation/:identifier */
export function resolveConversationDeleteIdentifier(
  contactKey: string,
  contactIdentifier?: string
): string {
  if (contactIdentifier?.trim()) return contactIdentifier.trim();
  if (contactKey.startsWith('direct_')) return contactKey.slice('direct_'.length);
  if (contactKey.startsWith('group_')) return contactKey;
  return contactKey;
}

export function isGroupConversationKey(contactKey: string): boolean {
  return contactKey.startsWith('group_') || contactKey === 'deleted';
}
