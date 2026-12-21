import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

type Target = 'alerte' | 'chasse' | 'cites';

const rawArgs = process.argv.slice(2);
const arg = rawArgs.find((a) => !a.startsWith('--')) || 'all';
const skipClientBuild = rawArgs.includes('--skip-client-build');
const explicitBundleId = rawArgs.find((a) => a.startsWith('--bundle-id='))?.split('=')[1]?.trim() || '';
if (arg !== 'all' && arg !== 'alerte' && arg !== 'chasse' && arg !== 'cites') {
  console.error('Usage: tsx scripts/build-apks.ts [all|alerte|chasse|cites] [--skip-client-build] [--bundle-id=<id>]');
  process.exit(1);
}

const targets: Target[] = arg === 'all' ? ['alerte', 'chasse', 'cites'] : [arg];
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const androidDir = path.join(rootDir, 'android');

function findLatestSdkTool(toolName: string): string | null {
  const sdkRoot = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
  const buildToolsDir = path.join(sdkRoot, 'build-tools');
  if (!fs.existsSync(buildToolsDir)) return null;
  const versions = fs.readdirSync(buildToolsDir).sort().reverse();
  for (const v of versions) {
    const candidate = path.join(buildToolsDir, v, toolName);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function findReleaseApk(target: Target): string {
  const expectedPrefix =
    target === 'alerte' ? 'EF-Alerte' : target === 'cites' ? 'SN-e-CITES' : 'SN-Chasse';
  const releaseDir = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release');
  if (!fs.existsSync(releaseDir)) {
    throw new Error(`Dossier release introuvable: ${releaseDir}`);
  }
  const files = fs.readdirSync(releaseDir).filter((f) => f.endsWith('.apk') && !f.endsWith('-unsigned.apk'));
  const preferred = files.find((f) => f.startsWith(expectedPrefix)) || files[0];
  if (!preferred) {
    throw new Error(`Aucun APK release signé trouvé dans ${releaseDir}`);
  }
  return path.join(releaseDir, preferred);
}

function readVersionInfo(): { versionCode: string; versionName: string } {
  const gradlePath = path.join(androidDir, 'app', 'build.gradle');
  const content = fs.readFileSync(gradlePath, 'utf8');
  const vc = content.match(/versionCode\s+(\d+)/)?.[1] || '2';
  const vn = content.match(/versionName\s+["']([^"']+)["']/)?.[1] || '1.1.0';
  return { versionCode: vc, versionName: vn };
}

async function resolveTargetBundleId(preferredTarget: Target): Promise<string> {
  if (explicitBundleId) {
    return explicitBundleId;
  }
  const otaBase = (process.env.OTA_BASE_URL || process.env.VITE_OTA_BASE_URL || 'https://syscodi.org/ota')
    .trim()
    .replace(/\/+$/, '');
  try {
    const resp = await fetch(`${otaBase}/${preferredTarget}/manifest.json?t=${Date.now()}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (resp.ok) {
      const data = (await resp.json()) as { bundleId?: string };
      if (typeof data?.bundleId === 'string' && /^[a-zA-Z0-9._-]{1,64}$/.test(data.bundleId)) {
        console.log(`   🔗 bundleId OTA live synchronisé depuis ${otaBase}: ${data.bundleId}`);
        return data.bundleId;
      }
    }
  } catch {
    // Repli horodaté uniquement hors-ligne
  }
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getUTCFullYear()}.${pad(now.getUTCMonth() + 1)}.${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;
}

function writeOtaBuildInfo(versionName: string, bundleId: string): void {
  const filePath = path.join(rootDir, 'client', 'src', 'lib', 'otaBuildInfo.ts');
  fs.writeFileSync(
    filePath,
    `/**
 * Métadonnées du bundle embarqué lors de la compilation APK / OTA.
 * Ce fichier est mis à jour automatiquement par \`scripts/publish-ota.ts\` et \`scripts/build-apks.ts\`.
 */
export const OTA_BUILTIN_BUNDLE_ID = '${bundleId}';
export const OTA_BUILTIN_VERSION = '${versionName}';
export const OTA_BASE_URL =
  ((import.meta as any).env?.VITE_OTA_BASE_URL as string | undefined)?.trim().replace(/\\/+$/, '') ||
  'https://syscodi.org/ota';
`,
    'utf8'
  );
}

function verifyApk(apkPath: string, target: Target): void {
  const expectedAppId =
    target === 'alerte' ? 'com.eforets.alerte' : target === 'cites' ? 'com.eforets.cites' : 'com.eforets.chasse';
  const expectedAppName =
    target === 'alerte' ? 'EF Alerte' : target === 'cites' ? 'SN e-CITES' : 'SN Chasse';
  const expectedUA =
    target === 'alerte' ? 'AlerteAPK' : target === 'cites' ? 'CitesAPK' : 'ChasseAPK';

  const aapt2 = findLatestSdkTool(process.platform === 'win32' ? 'aapt2.exe' : 'aapt2');
  if (aapt2) {
    const badging = execSync(`"${aapt2}" dump badging "${apkPath}"`, { encoding: 'utf8' });
    if (!badging.includes(`name='${expectedAppId}'`)) {
      throw new Error(`Vérification échouée pour ${apkPath}: package attendu ${expectedAppId}`);
    }
    if (!badging.includes(`application-label:'${expectedAppName}'`)) {
      throw new Error(`Vérification échouée pour ${apkPath}: label attendu ${expectedAppName}`);
    }
    console.log(`   ✅ aapt2: package=${expectedAppId}, label="${expectedAppName}"`);
  }

  const apksigner = findLatestSdkTool(process.platform === 'win32' ? 'apksigner.bat' : 'apksigner');
  if (apksigner) {
    execSync(`"${apksigner}" verify --print-certs "${apkPath}"`, { stdio: 'inherit' });
    console.log(`   ✅ apksigner: signature Release valide`);
  }

  // Vérification du capacitor.config.json embarqué dans l'APK
  execSync(
    `python -c "import zipfile,json,sys; z=zipfile.ZipFile(sys.argv[1]); cfg=json.loads(z.read('assets/capacitor.config.json')); assert cfg['appId']==sys.argv[2] and cfg['appName']==sys.argv[3] and cfg['android']['appendUserAgent']==sys.argv[4]; names=set(z.namelist()); assert 'assets/public/logo_forets.png' in names and 'assets/public/logo_chasse.png' in names; print('   ✅ ZIP assets: config + 2 logos vérifiés')" "${apkPath}" "${expectedAppId}" "${expectedAppName}" "${expectedUA}"`,
    { stdio: 'inherit', cwd: rootDir }
  );
}

async function main() {
  if (!skipClientBuild) {
    const { versionName } = readVersionInfo();
    const bundleId = await resolveTargetBundleId(targets[0]);
    writeOtaBuildInfo(versionName, bundleId);
    console.log(`\n📦 Build SCODI APK (version=${versionName}, bundleId=${bundleId})\n`);

    // Préparer les logos in-app avant le build Vite pour que client/dist contienne tous les logos
    for (const py of ['prepare-alerte-apk-assets.py', 'prepare-chasse-apk-assets.py', 'prepare-cites-apk-assets.py']) {
      try {
        execSync(`python scripts/${py}`, { stdio: 'inherit', cwd: rootDir });
      } catch {
        execSync(`python3 scripts/${py}`, { stdio: 'inherit', cwd: rootDir });
      }
    }

    console.log(`\n🔨 Compilation du frontend (npm run build:client)...`);
    execSync('npm run build:client', {
      stdio: 'inherit',
      cwd: rootDir,
      env: { ...process.env, SKIP_OTA_PACKAGE: '1', SKIP_SEO_PRERENDER: '1' },
    });
  } else {
    console.log(`\n📦 Packaging Android Release APK (client/dist existant conservé)\n`);
  }

  for (const target of targets) {
    console.log(`\n==================================================`);
    console.log(`🚀 Construction APK Release : ${target.toUpperCase()}`);
    console.log(`==================================================`);

    execSync(`npx tsx scripts/switch-app.ts ${target}`, { stdio: 'inherit', cwd: rootDir });

    const gradlewCmd = process.platform === 'win32' ? 'gradlew.bat assembleRelease' : './gradlew assembleRelease';
    execSync(gradlewCmd, { stdio: 'inherit', cwd: androidDir });

    const builtApk = findReleaseApk(target);
    const outFileName =
      target === 'alerte' ? 'EF Alerte.apk' : target === 'cites' ? 'SN e-CITES.apk' : 'SN Chasse.apk';
    const destPath = path.join(rootDir, outFileName);
    fs.copyFileSync(builtApk, destPath);
    console.log(`\n📱 APK exporté: ${destPath}`);

    verifyApk(destPath, target);
  }

  console.log(`\n🎉 Génération et vérification terminées avec succès !\n`);
}

main().catch((err) => {
  console.error('❌ Échec de génération APK:', err);
  process.exit(1);
});
