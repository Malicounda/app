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

export type EmulatorDetectionMode = 'CALIBRATION' | 'ENFORCE';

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

export interface DeviceSecurityPolicyConfig {
  enforceDevicePolicy: boolean;
  emulatorDetectionMode: EmulatorDetectionMode;
  emulatorScoreThreshold: number;
  calibrationStartedAt: string;
  updatedAt: string;
  updatedByUserId: number | null;
  envEnforceOverride: boolean | null;
  envEmulatorModeOverride: EmulatorDetectionMode | null;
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
}

export interface DeviceRoleFilterOption {
  value: string;
  label: string;
  count: number;
  kind: 'role' | 'supervisor' | 'metier';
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
  region: string | null;
  departement: string | null;
  matricule: string | null;
  isActive: boolean;
  isSuspended: boolean;
  lastLogin: string | null;
  allowedDevices: OfficialDeviceType[];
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
  PHONE: 'Téléphone',
  TABLET: 'Tablette',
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
