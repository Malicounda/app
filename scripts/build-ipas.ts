import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

type AppTargetConfig = {
  key: string;
  appName: string;
  appId: string;
  appendUserAgent: string;
  archiveBaseName: string;
  assetScript: string;
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const targetsPath = path.join(__dirname, 'app-targets.json');
const targetsMap: Record<string, AppTargetConfig> = JSON.parse(fs.readFileSync(targetsPath, 'utf8'));

const rawArgs = process.argv.slice(2);
const arg = rawArgs.find((a) => !a.startsWith('--')) || 'all';
const skipClientBuild = rawArgs.includes('--skip-client-build');
const exportModeArg =
  rawArgs.find((a) => a.startsWith('--export-mode='))?.split('=')[1] ||
  process.env.IOS_EXPORT_MODE ||
  'unsigned';

if (arg !== 'all' && !targetsMap[arg]) {
  const validKeys = Object.keys(targetsMap).join(', ');
  console.error(`Usage: tsx scripts/build-ipas.ts [all|${validKeys}] [--skip-client-build] [--export-mode=unsigned|app-store|ad-hoc|development]`);
  process.exit(1);
}

if (process.platform !== 'darwin') {
  console.error('❌ La compilation Xcode d’un fichier .ipa nécessite macOS (exécutez ce script sur Mac ou via le workflow GitHub Actions .github/workflows/build-ios-ipa.yml).');
  process.exit(1);
}

const targetKeys = arg === 'all' ? Object.keys(targetsMap) : [arg];
const iosAppProjectDir = path.join(rootDir, 'ios', 'App');
const outDir = path.join(rootDir, 'dist-ipa');
fs.mkdirSync(outDir, { recursive: true });

function readVersionName(): string {
  const gradlePath = path.join(rootDir, 'android', 'app', 'build.gradle');
  if (!fs.existsSync(gradlePath)) return '1.1.0';
  const content = fs.readFileSync(gradlePath, 'utf8');
  return content.match(/versionName\s+["']([^"']+)["']/)?.[1] || '1.1.0';
}

function updateOtaBuildInfo(versionName: string): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const bundleId = `${now.getUTCFullYear()}.${pad(now.getUTCMonth() + 1)}.${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;
  const filePath = path.join(rootDir, 'client', 'src', 'lib', 'otaBuildInfo.ts');
  fs.writeFileSync(
    filePath,
    `/**
 * Métadonnées du bundle embarqué lors de la compilation mobile / OTA.
 * Ce fichier est mis à jour automatiquement par \`scripts/publish-ota.ts\`, \`scripts/build-apks.ts\` et \`scripts/build-ipas.ts\`.
 */
export const OTA_BUILTIN_BUNDLE_ID = '${bundleId}';
export const OTA_BUILTIN_VERSION = '${versionName}';
export const OTA_BASE_URL =
  ((import.meta as any).env?.VITE_OTA_BASE_URL as string | undefined)?.trim().replace(/\/+$/, '') ||
  '';
`,
    'utf8'
  );
  return bundleId;
}

function verifyIpa(ipaPath: string, expected: AppTargetConfig): void {
  const script = `
import zipfile, plistlib, json, sys
z = zipfile.ZipFile(sys.argv[1])
app_plists = [n for n in z.namelist() if n.endswith('.app/Info.plist') and n.count('/') == 2]
assert app_plists, 'Info.plist introuvable dans Payload/*.app'
info = plistlib.loads(z.read(app_plists[0]))
assert info.get('CFBundleIdentifier') == sys.argv[2], f"BundleId attendu {sys.argv[2]}, obtenu {info.get('CFBundleIdentifier')}"
assert info.get('CFBundleDisplayName') == sys.argv[3], f"DisplayName attendu {sys.argv[3]}, obtenu {info.get('CFBundleDisplayName')}"
cap_files = [n for n in z.namelist() if n.endswith('.app/capacitor.config.json')]
assert cap_files, 'capacitor.config.json manquant dans l IPA'
cfg = json.loads(z.read(cap_files[0]))
assert cfg.get('appId') == sys.argv[2]
assert cfg.get('ios', {}).get('appendUserAgent') == sys.argv[4], f"UserAgent attendu {sys.argv[4]}"
print(f"   ✅ IPA vérifié: {info.get('CFBundleDisplayName')} ({info.get('CFBundleIdentifier')}) | UA={cfg.get('ios', {}).get('appendUserAgent')}")
`;
  execSync(
    `python3 -c ${JSON.stringify(script)} "${ipaPath}" "${expected.appId}" "${expected.appName}" "${expected.appendUserAgent}"`,
    { stdio: 'inherit', cwd: rootDir }
  );
}

async function main() {
  if (!skipClientBuild) {
    const versionName = readVersionName();
    const bundleId = updateOtaBuildInfo(versionName);
    console.log(`\n📦 Build SCODI iOS IPA (version=${versionName}, bundleId=${bundleId})\n`);

    const uniqueScripts = Array.from(new Set(Object.values(targetsMap).map((t) => t.assetScript)));
    for (const py of uniqueScripts) {
      execSync(`python3 scripts/${py}`, { stdio: 'inherit', cwd: rootDir });
    }

    console.log(`\n🔨 Compilation du frontend (npm run build:client)...`);
    execSync('npm run build:client', {
      stdio: 'inherit',
      cwd: rootDir,
      env: { ...process.env, SKIP_OTA_PACKAGE: '1' },
    });
  }

  for (const key of targetKeys) {
    const cfg = targetsMap[key];
    console.log(`\n==================================================`);
    console.log(`🍎 Construction iOS IPA : ${cfg.appName} (${cfg.appId}) [${exportModeArg}]`);
    console.log(`==================================================`);

    execSync(`npx tsx scripts/switch-app.ts ${key} --platform=ios`, {
      stdio: 'inherit',
      cwd: rootDir,
    });

    execSync(`pod install`, { stdio: 'inherit', cwd: iosAppProjectDir });

    const buildWorkDir = path.join(rootDir, 'ios', 'App', 'build', key);
    fs.rmSync(buildWorkDir, { recursive: true, force: true });
    fs.mkdirSync(buildWorkDir, { recursive: true });

    const archivePath = path.join(buildWorkDir, `${cfg.archiveBaseName}.xcarchive`);
    const destIpa = path.join(outDir, `${cfg.archiveBaseName}.ipa`);

    if (exportModeArg === 'unsigned') {
      execSync(
        `xcodebuild -workspace App.xcworkspace -scheme App -configuration Release -sdk iphoneos -archivePath "${archivePath}" archive CODE_SIGN_IDENTITY="" CODE_SIGNING_REQUIRED=NO CODE_SIGNING_ALLOWED=NO`,
        { stdio: 'inherit', cwd: iosAppProjectDir }
      );

      const appBundle = path.join(archivePath, 'Products', 'Applications', 'App.app');
      if (!fs.existsSync(appBundle)) {
        throw new Error(`App.app introuvable dans ${archivePath}`);
      }
      const payloadDir = path.join(buildWorkDir, 'Payload');
      fs.mkdirSync(payloadDir, { recursive: true });
      execSync(`cp -R "${appBundle}" "${payloadDir}/"`, { stdio: 'inherit' });
      execSync(`zip -qry "${destIpa}" Payload`, { stdio: 'inherit', cwd: buildWorkDir });
    } else {
      const teamId = process.env.APPLE_TEAM_ID || '';
      const methodMap: Record<string, string> = {
        'app-store': 'app-store-connect',
        'ad-hoc': 'ad-hoc',
        development: 'development',
      };
      const exportMethod = methodMap[exportModeArg] || 'app-store-connect';
      const exportOptionsPath = path.join(buildWorkDir, 'ExportOptions.plist');
      const profileName = process.env.APPLE_PROVISION_PROFILE_NAME || '';

      const plistContent = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key>
  <string>${exportMethod}</string>
  ${teamId ? `<key>teamID</key>\n  <string>${teamId}</string>` : ''}
  <key>signingStyle</key>
  <string>${profileName ? 'manual' : 'automatic'}</string>
  ${profileName ? `<key>provisioningProfiles</key>\n  <dict>\n    <key>${cfg.appId}</key>\n    <string>${profileName}</string>\n  </dict>` : ''}
  <key>stripSwiftSymbols</key>
  <true/>
  <key>uploadSymbols</key>
  <true/>
</dict>
</plist>`;
      fs.writeFileSync(exportOptionsPath, plistContent, 'utf8');

      execSync(
        `xcodebuild -workspace App.xcworkspace -scheme App -configuration Release -sdk iphoneos -archivePath "${archivePath}" archive ${teamId ? `DEVELOPMENT_TEAM="${teamId}"` : ''}`,
        { stdio: 'inherit', cwd: iosAppProjectDir }
      );

      const exportDir = path.join(buildWorkDir, 'export');
      execSync(
        `xcodebuild -exportArchive -archivePath "${archivePath}" -exportPath "${exportDir}" -exportOptionsPlist "${exportOptionsPath}"`,
        { stdio: 'inherit', cwd: iosAppProjectDir }
      );

      const generatedIpa = fs.readdirSync(exportDir).find((f) => f.endsWith('.ipa'));
      if (!generatedIpa) throw new Error(`Aucun fichier .ipa généré dans ${exportDir}`);
      fs.copyFileSync(path.join(exportDir, generatedIpa), destIpa);
    }

    console.log(`\n📱 IPA exporté : ${destIpa}`);
    verifyIpa(destIpa, cfg);
  }

  console.log(`\n🎉 Build iOS (.ipa) terminé dans ${outDir}\n`);
}

main().catch((err) => {
  console.error('\n❌ Échec génération IPA:', err);
  process.exit(1);
});
