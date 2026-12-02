/**
 * Script reproductible de compilation Release Android (Phase 7B/7C)
 * Cible exclusivement le serveur de production OVHcloud (https://syscodi.org).
 *
 * Usage :
 *   node scripts/build-apks-syscodi.mjs alerte
 *   node scripts/build-apks-syscodi.mjs chasse
 *   node scripts/build-apks-syscodi.mjs all
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const targetArg = (process.argv[2] || 'all').trim().toLowerCase();
if (!['all', 'alerte', 'chasse'].includes(targetArg)) {
  console.error('Usage: node scripts/build-apks-syscodi.mjs [all|alerte|chasse]');
  process.exit(1);
}

const targets = targetArg === 'all' ? ['alerte', 'chasse'] : [targetArg];
const deliveryDir = path.join(rootDir, 'releases-private', 'syscodi-ovh');
fs.mkdirSync(deliveryDir, { recursive: true });

const buildEnv = {
  ...process.env,
  NODE_ENV: 'production',
  VITE_API_BASE_URL: 'https://syscodi.org/api',
  VITE_API_URL: 'https://syscodi.org/api',
  VITE_OTA_BASE_URL: 'https://syscodi.org/ota',
  OTA_BASE_URL: 'https://syscodi.org/ota',
  CAPACITOR_ALLOW_NAVIGATION: 'syscodi.org,www.syscodi.org',
  SKIP_GZIP_STATIC: '1',
  SKIP_SEO_PRERENDER: '1',
};

console.log('==============================================================');
console.log('SYSCoDi — Build Android Release reproductible (cible OVHcloud)');
console.log(`  Targets : ${targets.join(', ')}`);
console.log(`  API     : ${buildEnv.VITE_API_BASE_URL}`);
console.log(`  OTA     : ${buildEnv.VITE_OTA_BASE_URL}`);
console.log(`  Nav     : ${buildEnv.CAPACITOR_ALLOW_NAVIGATION}`);
console.log(`  Sortie  : ${deliveryDir}`);
console.log('==============================================================');

for (let i = 0; i < targets.length; i++) {
  const t = targets[i];
  const skipFlag = i > 0 ? ' --skip-client-build' : '';
  console.log(`\n>>> Compilation cible [${t}]${skipFlag}...`);
  execSync(`npx tsx scripts/build-apks.ts ${t}${skipFlag}`, {
    stdio: 'inherit',
    cwd: rootDir,
    env: buildEnv,
  });

  const fileName = t === 'alerte' ? 'EF Alerte.apk' : 'SN Chasse.apk';
  const src = path.join(rootDir, fileName);
  const dest = path.join(deliveryDir, fileName);
  fs.copyFileSync(src, dest);

  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(dest)).digest('hex').toUpperCase();
  console.log(`✅ Copié dans le répertoire de livraison privé : ${dest}`);
  console.log(`   SHA-256 : ${sha256}`);
}
