import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { jest } from '@jest/globals';
const configSpec = '../config' + '.ts';
const { getDatabaseUrl } = await import(configSpec);
import {
  isOriginAllowedInProduction,
  resolveAllowedCorsOrigins,
  resolveSessionCookieSameSite,
} from '../lib/productionConfig.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');

describe('SCODI Lot 6D3 - Configuration production, CORS, DB & continuité URL', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  test('1. DATABASE_URL est obligatoire en NODE_ENV=production (aucun fallback db-config.json)', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.DATABASE_URL;

    expect(() => getDatabaseUrl()).toThrow(/DATABASE_URL est obligatoire en mode production/);

    process.env.DATABASE_URL = 'postgresql://prod_user:strong_pass@db.example:5432/scodi';
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    expect(getDatabaseUrl()).toBe('postgresql://prod_user:strong_pass@db.example:5432/scodi');
    expect(logSpy.mock.calls.flat().join(' ')).not.toContain('strong_pass');
  });

  test('2. CORS production rejette Render/Cloudflare Pages et n’autorise que les origines explicites + Capacitor', () => {
    const allowed = resolveAllowedCorsOrigins({
      nodeEnv: 'production',
      corsOrigin: 'https://scodi.example.sn, https://admin.scodi.example.sn/',
      frontendUrl: 'https://scodi.example.sn',
    });

    expect(isOriginAllowedInProduction('https://scodi.example.sn', allowed)).toBe(true);
    expect(isOriginAllowedInProduction('https://admin.scodi.example.sn', allowed)).toBe(true);
    expect(isOriginAllowedInProduction('capacitor://localhost', allowed)).toBe(true);
    expect(isOriginAllowedInProduction('https://localhost', allowed)).toBe(true);
    expect(isOriginAllowedInProduction('scodi://app', allowed)).toBe(true);

    expect(isOriginAllowedInProduction('https://eforets.pages.dev', allowed)).toBe(false);
    expect(isOriginAllowedInProduction('https://preview-123.eforets.pages.dev', allowed)).toBe(false);
    expect(isOriginAllowedInProduction('https://malicounda-api.onrender.com', allowed)).toBe(false);
    expect(isOriginAllowedInProduction('https://evil.example.com', allowed)).toBe(false);
  });

  test('3. SESSION_COOKIE_SAMESITE configurable avec défaut lax (même origine OVH) et sécurité allowInsecure', () => {
    expect(resolveSessionCookieSameSite(undefined, false)).toBe('lax');
    expect(resolveSessionCookieSameSite('strict', false)).toBe('strict');
    expect(resolveSessionCookieSameSite('none', false)).toBe('none');
    expect(resolveSessionCookieSameSite('none', true)).toBe('lax');
  });

  test('4. Aucune URL Render ou Cloudflare Pages codée en dur dans les fichiers client, serveur, scripts et .env de production', () => {
    const filesToCheck = [
      path.join(ROOT_DIR, 'client', 'src', 'utils', 'environment.ts'),
      path.join(ROOT_DIR, 'capacitor.config.ts'),
      path.join(ROOT_DIR, 'client', 'src', 'lib', 'otaBuildInfo.ts'),
      path.join(ROOT_DIR, 'client', 'src', 'components', 'AlerteApkNotifications.tsx'),
      path.join(ROOT_DIR, 'client', 'src', 'components', 'guides', 'HuntingGuideForm.tsx'),
      path.join(ROOT_DIR, 'scripts', 'generate-ota-dist.mjs'),
      path.join(ROOT_DIR, 'scripts', 'build-apks.ts'),
      path.join(ROOT_DIR, 'scripts', 'build-ipas.ts'),
      path.join(ROOT_DIR, 'scripts', 'download_tiles.ts'),
    ];

    const optionalEnvFiles = [
      path.join(ROOT_DIR, '.env'),
      path.join(ROOT_DIR, '.env.example'),
      path.join(ROOT_DIR, 'client', '.env'),
      path.join(ROOT_DIR, 'client', '.env.production'),
      path.join(ROOT_DIR, 'server', '.env'),
      path.join(ROOT_DIR, 'server', '.env.production'),
    ];

    for (const filePath of [...filesToCheck, ...optionalEnvFiles.filter((f) => fs.existsSync(f))]) {
      const content = fs.readFileSync(filePath, 'utf8');
      expect(content).not.toContain('malicounda-api.onrender.com');
      expect(content).not.toContain('eforets.pages.dev');
    }

    expect(fs.existsSync(path.join(ROOT_DIR, 'render.yaml'))).toBe(false);
    expect(fs.existsSync(path.join(ROOT_DIR, 'wrangler.toml'))).toBe(false);
  });
});
