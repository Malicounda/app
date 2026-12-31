/**
 * Typologie officielle et contrats partagés de sécurité des terminaux (Phase 1).
 * Couvre les applications mobiles Android/iOS (APK), le logiciel Desktop Windows (Electron)
 * et le portail Web (WEB_BROWSER) sans bloquer les comptes Web existants.
 */

export const OFFICIAL_DEVICE_TYPES = [
  'WEB_BROWSER',
  'DESKTOP_APP',
  'PHONE',
  'TABLET',
  'ANDROID_EMULATOR',
] as const;

export type OfficialDeviceType = (typeof OFFICIAL_DEVICE_TYPES)[number];

export const CLIENT_TYPES = ['APK', 'DESKTOP', 'WEB'] as const;
export type ClientType = (typeof CLIENT_TYPES)[number];

export const UUID_SOURCES = ['WIDEVINE', 'ANDROID_ID', 'MACHINE_ID', 'WEB_FINGERPRINT'] as const;
export type DeviceUuidSource = (typeof UUID_SOURCES)[number];

export interface DeviceInfoPayload {
  client_type: ClientType;
  device_type: OfficialDeviceType;
  device_uuid?: string | null;
  uuid_source?: DeviceUuidSource | null;
  device_name?: string | null;
  os_info?: string | null;
  app_signature_hash?: string | null;
  app_channel?: string | null;
  emulator_score?: number;
  emulator_triggers?: string[];
  screen_protection_enabled?: boolean | null;
}

export interface StoredLastDeviceInfo extends DeviceInfoPayload {
  ip?: string | null;
  user_agent?: string | null;
  seen_at: string;
  update_recommended?: boolean;
  is_inferred?: boolean;
}

export interface AllowedClientBuildRecord {
  id: number;
  clientType: 'APK' | 'DESKTOP';
  appChannel: string;
  versionLabel: string;
  signatureHash: string;
  isActive: boolean;
  deprecatedAt: string | null;
  notes: string | null;
  registeredByUserId: number | null;
  createdAt: string;
  updatedAt: string;
  observedUsersCount?: number;
  lastSeenAt?: string | null;
}

export interface ObservedClientBuildRecord {
  clientType: 'APK' | 'DESKTOP';
  appChannel: string;
  signatureHash: string;
  usersCount: number;
  lastSeenAt: string | null;
  sampleDeviceName: string | null;
  sampleUsernames: string[];
  source: 'active_user' | 'blocked_attempt';
}

export interface DeviceRoleFilterOption {
  value: string;
  label: string;
  count: number;
  kind: 'role' | 'supervisor' | 'metier';
}

export interface DeviceDomainFilterOption {
  value: string;
  label: string;
  count: number;
}

export interface DynamicAppOption {
  key: string;
  label: string;
  channel: 'apk' | 'desktop' | 'web';
  domain: string;
  domainLabel: string;
  badgeClass: string;
}

export interface UserDeviceSecurityRecord {
  id: number;
  username: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  role: string;
  isSuperAdmin: boolean;
  isSupervisor?: boolean;
  roleMetierLabel?: string | null;
  roleMetierCode?: string | null;
  domains?: string[];
  region: string | null;
  departement: string | null;
  matricule: string | null;
  isActive: boolean;
  isSuspended: boolean;
  lastLogin: string | null;
  allowedDevices: OfficialDeviceType[];
  allowedApps: string[] | null;
  allowScreenshots: boolean;
  strictDeviceBinding: boolean;
  boundDeviceUuid: string | null;
  lastDeviceInfo: StoredLastDeviceInfo | null;
  tokenVersion: number;
}

export interface DeviceSecurityAuditLogRecord {
  id: number;
  userId: number | null;
  username: string | null;
  action: string;
  severity: 'info' | 'warning' | 'critical';
  clientType: string | null;
  deviceType: string | null;
  deviceUuid: string | null;
  uuidSource: string | null;
  ipAddress: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export const DEFAULT_MANAGEMENT_ALLOWED_DEVICES: OfficialDeviceType[] = [
  'WEB_BROWSER',
  'DESKTOP_APP',
  'PHONE',
  'TABLET',
];

export const DEFAULT_FIELD_ALLOWED_DEVICES: OfficialDeviceType[] = [
  'WEB_BROWSER',
  'PHONE',
  'TABLET',
];

export const DEVICE_TYPE_LABELS: Record<OfficialDeviceType, string> = {
  WEB_BROWSER: 'Navigateur Web',
  DESKTOP_APP: 'Logiciel Desktop',
  PHONE: 'Téléphone (APK)',
  TABLET: 'Tablette (APK)',
  ANDROID_EMULATOR: 'Émulateur Android',
};

export function isOfficialDeviceType(value: unknown): value is OfficialDeviceType {
  return typeof value === 'string' && (OFFICIAL_DEVICE_TYPES as readonly string[]).includes(value);
}

export function sanitizeAllowedDevices(input: unknown, fallback: OfficialDeviceType[]): OfficialDeviceType[] {
  if (!Array.isArray(input)) return [...fallback];
  const unique = new Set<OfficialDeviceType>();
  for (const item of input) {
    if (isOfficialDeviceType(item)) {
      unique.add(item);
    }
  }
  return unique.size > 0 ? Array.from(unique) : [...fallback];
}

export function sanitizeAllowedApps(input: unknown): string[] | null {
  if (input === null || input === undefined) return null;
  if (!Array.isArray(input)) return null;
  const unique = new Set<string>();
  for (const item of input) {
    if (typeof item === 'string') {
      const clean = item.trim().toLowerCase().slice(0, 64);
      if (clean) unique.add(clean);
    }
  }
  return unique.size > 0 ? Array.from(unique) : null;
}

export function isAppCompatibleWithDevices(
  channel: 'apk' | 'desktop' | 'web',
  allowedDevices: readonly OfficialDeviceType[]
): boolean {
  if (channel === 'web') return allowedDevices.includes('WEB_BROWSER');
  if (channel === 'desktop') return allowedDevices.includes('DESKTOP_APP');
  return (
    allowedDevices.includes('PHONE') ||
    allowedDevices.includes('TABLET') ||
    allowedDevices.includes('ANDROID_EMULATOR')
  );
}

/**
 * Maintient une cohérence stricte et automatique entre les supports physiques (allowed_devices)
 * et les applications autorisées (allowed_apps), avec garde-fou anti-lockout SuperAdmin.
 */
export function reconcileDevicesAndApps(params: {
  allowedDevices: readonly OfficialDeviceType[];
  allowedApps: readonly string[] | null;
  catalog: ReadonlyArray<{ key: string; channel: 'apk' | 'desktop' | 'web' }>;
  isSuperAdmin?: boolean;
}): { allowedDevices: OfficialDeviceType[]; allowedApps: string[] | null } {
  const devices = new Set<OfficialDeviceType>(params.allowedDevices);
  if (params.isSuperAdmin) {
    devices.add('WEB_BROWSER');
    devices.add('DESKTOP_APP');
  }
  const finalDevices = Array.from(devices);

  if (!params.allowedApps || params.allowedApps.length === 0) {
    return { allowedDevices: finalDevices, allowedApps: null };
  }

  const channelByKey = new Map<string, 'apk' | 'desktop' | 'web'>();
  for (const app of params.catalog) {
    channelByKey.set(app.key.toLowerCase(), app.channel);
  }

  const filteredApps = new Set<string>();
  for (const rawKey of params.allowedApps) {
    const key = String(rawKey || '').trim().toLowerCase();
    if (!key) continue;
    const channel =
      channelByKey.get(key) ??
      (key === 'web' ? 'web' : key.endsWith('-desktop') ? 'desktop' : 'apk');
    if (isAppCompatibleWithDevices(channel, finalDevices)) {
      filteredApps.add(key);
    }
  }

  if (params.isSuperAdmin && filteredApps.size > 0) {
    filteredApps.add('web');
  }

  return {
    allowedDevices: finalDevices,
    allowedApps: filteredApps.size > 0 ? Array.from(filteredApps) : null,
  };
}

export function getDefaultAllowedDevicesForRole(role: string | null | undefined, isSuperAdmin = false): OfficialDeviceType[] {
  if (isSuperAdmin) return [...DEFAULT_MANAGEMENT_ALLOWED_DEVICES];
  const norm = String(role || '').trim().toLowerCase();
  if (
    norm === 'admin' ||
    norm === 'superadmin' ||
    norm === 'super_admin' ||
    norm === 'agent' ||
    norm === 'amodiataire' ||
    norm === 'cites-applicant'
  ) {
    return [...DEFAULT_MANAGEMENT_ALLOWED_DEVICES];
  }
  return [...DEFAULT_FIELD_ALLOWED_DEVICES];
}
