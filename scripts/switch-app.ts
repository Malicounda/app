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
  signingConfig: string;
  assetScript: string;
  domainCode?: string;
};

const args = process.argv.slice(2);
const TARGET = args.find((a) => !a.startsWith('--'));
const skipSync = args.includes('--no-sync');
const platformArg = args.find((a) => a.startsWith('--platform='))?.split('=')[1] || 'all';

if (!['all', 'android', 'ios'].includes(platformArg)) {
  console.error('Erreur: --platform doit être "all", "android" ou "ios".');
  process.exit(1);
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const targetsPath = path.join(__dirname, 'app-targets.json');
const targetsMap: Record<string, AppTargetConfig> = JSON.parse(fs.readFileSync(targetsPath, 'utf8'));

if (!TARGET || !targetsMap[TARGET]) {
  const validKeys = Object.keys(targetsMap).join(', ');
  console.error(`Erreur: Cible invalide "${TARGET || ''}". Cibles disponibles dans scripts/app-targets.json : ${validKeys}`);
  process.exit(1);
}

const cfg = targetsMap[TARGET];
const { appName, appId, appendUserAgent, archiveBaseName, signingConfig, assetScript } = cfg;

const androidDir = path.join(rootDir, 'android');
const androidResDir = path.join(androidDir, 'app', 'src', 'main', 'res');
const iosDir = path.join(rootDir, 'ios');
const iosAppDir = path.join(iosDir, 'App', 'App');

const doAndroid = (platformArg === 'all' || platformArg === 'android') && fs.existsSync(androidDir);
const doIos = (platformArg === 'all' || platformArg === 'ios') && fs.existsSync(iosDir);

function readAndroidVersion(): { versionCode: string; versionName: string } {
  const gradlePath = path.join(androidDir, 'app', 'build.gradle');
  if (!fs.existsSync(gradlePath)) return { versionCode: '2', versionName: '1.1.0' };
  const content = fs.readFileSync(gradlePath, 'utf8');
  return {
    versionCode: content.match(/versionCode\s+(\d+)/)?.[1] || '2',
    versionName: content.match(/versionName\s+["']([^"']+)["']/)?.[1] || '1.1.0',
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

console.log(`\n==============================================`);
console.log(`🔄 Bascule vers l'application : ${appName} (${appId}) [plateforme=${platformArg}]`);
console.log(`==============================================\n`);

// 1. Nettoyage des builds Android si concerné
if (doAndroid) {
  console.log(`🧹 Nettoyage des anciens builds Android...`);
  const apkOutputsDir = path.join(androidDir, 'app', 'build', 'outputs');
  if (fs.existsSync(apkOutputsDir)) {
    fs.rmSync(apkOutputsDir, { recursive: true, force: true });
  }

  const androidAssetsDir = path.join(androidDir, 'app', 'src', 'main', 'assets');
  if (fs.existsSync(androidAssetsDir)) {
    const keepEntries = new Set(['public', 'capacitor.config.json', 'capacitor.plugins.json']);
    for (const entry of fs.readdirSync(androidAssetsDir)) {
      if (!keepEntries.has(entry)) {
        fs.rmSync(path.join(androidAssetsDir, entry), { recursive: true, force: true });
      }
    }
  }
}

// 2. Mise à jour de capacitor.config.ts (Android + iOS)
console.log(`⚙️  Mise à jour de capacitor.config.ts...`);
const capConfigPath = path.join(rootDir, 'capacitor.config.ts');
if (fs.existsSync(capConfigPath)) {
  let configContent = fs.readFileSync(capConfigPath, 'utf8');
  configContent = configContent.replace(/appId:\s*['"][^'"]+['"]/, `appId: '${appId}'`);
  configContent = configContent.replace(/appName:\s*['"][^'"]+['"]/, `appName: '${appName}'`);
  configContent = configContent.replace(/appendUserAgent:\s*['"][^'"]+['"]/g, `appendUserAgent: '${appendUserAgent}'`);
  fs.writeFileSync(capConfigPath, configContent, 'utf8');
  console.log(`   - capacitor.config.ts mis à jour (appId=${appId}, appName=${appName}, UA=${appendUserAgent})`);
}

// 3. Mises à jour Android
if (doAndroid) {
  console.log(`📝 Mise à jour Android (strings.xml & build.gradle)...`);
  const stringsXmlPath = path.join(androidResDir, 'values', 'strings.xml');
  if (fs.existsSync(stringsXmlPath)) {
    let stringsContent = fs.readFileSync(stringsXmlPath, 'utf8');
    stringsContent = stringsContent.replace(/<string name="app_name">[^<]+<\/string>/, `<string name="app_name">${escapeXml(appName)}</string>`);
    stringsContent = stringsContent.replace(/<string name="title_activity_main">[^<]+<\/string>/, `<string name="title_activity_main">${escapeXml(appName)}</string>`);
    stringsContent = stringsContent.replace(/<string name="package_name">[^<]+<\/string>/, `<string name="package_name">${appId}</string>`);
    stringsContent = stringsContent.replace(/<string name="custom_url_scheme">[^<]+<\/string>/, `<string name="custom_url_scheme">${appId}</string>`);
    fs.writeFileSync(stringsXmlPath, stringsContent, 'utf8');
  }

  const appGradlePath = path.join(androidDir, 'app', 'build.gradle');
  if (fs.existsSync(appGradlePath)) {
    let gradleContent = fs.readFileSync(appGradlePath, 'utf8');
    gradleContent = gradleContent.replace(/namespace\s+["'][^"']+["']/, `namespace "${appId}"`);
    gradleContent = gradleContent.replace(/applicationId\s+["'][^"']+["']/, `applicationId "${appId}"`);
    gradleContent = gradleContent.replace(
      /setProperty\(["']archivesBaseName["'],\s*["'][^"']+["']\)/,
      `setProperty("archivesBaseName", "${archiveBaseName}")`
    );
    gradleContent = gradleContent.replace(
      /signingConfig\s+signingConfigs\.[a-zA-Z0-9_]+/,
      `signingConfig signingConfigs.${signingConfig}`
    );
    fs.writeFileSync(appGradlePath, gradleContent, 'utf8');
  }
}

// 4. Mises à jour iOS (Info.plist & Xcode project.pbxproj)
if (doIos) {
  console.log(`🍎 Mise à jour iOS (Info.plist & Xcode project.pbxproj)...`);
  const { versionCode, versionName } = readAndroidVersion();
  const buildNumber = process.env.IOS_BUILD_NUMBER || process.env.GITHUB_RUN_NUMBER || versionCode;

  const infoPlistPath = path.join(iosAppDir, 'Info.plist');
  if (fs.existsSync(infoPlistPath)) {
    let plist = fs.readFileSync(infoPlistPath, 'utf8');
    plist = plist.replace(
      /(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*(<\/string>)/,
      `$1${escapeXml(appName)}$2`
    );
    fs.writeFileSync(infoPlistPath, plist, 'utf8');
  }

  const pbxprojPath = path.join(iosDir, 'App', 'App.xcodeproj', 'project.pbxproj');
  if (fs.existsSync(pbxprojPath)) {
    let pbx = fs.readFileSync(pbxprojPath, 'utf8');
    pbx = pbx.replace(/PRODUCT_BUNDLE_IDENTIFIER = [^;]+;/g, `PRODUCT_BUNDLE_IDENTIFIER = ${appId};`);
    pbx = pbx.replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${versionName};`);
    pbx = pbx.replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${buildNumber};`);
    fs.writeFileSync(pbxprojPath, pbx, 'utf8');
    console.log(`   - Xcode mis à jour (bundleId=${appId}, version=${versionName} (${buildNumber}), nom=${appName})`);
  }
}

// 5. Préparation des icônes & splash sources via Python (génère aussi les mipmaps Android et AppIcon/Splash iOS)
console.log(`🐍 Préparation des assets (${assetScript})...`);
try {
  execSync(`python scripts/${assetScript}`, { stdio: 'inherit', cwd: rootDir });
} catch {
  execSync(`python3 scripts/${assetScript}`, { stdio: 'inherit', cwd: rootDir });
}

// 6. Génération complémentaire Android via capacitor-assets
if (doAndroid) {
  console.log(`🎨 Génération des assets Android (capacitor-assets)...`);
  const capAssetsBin = path.join(
    rootDir,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'capacitor-assets.cmd' : 'capacitor-assets'
  );
  execSync(
    `"${capAssetsBin}" generate --android --iconBackgroundColor "#ffffff" --splashBackgroundColor "#ffffff"`,
    { stdio: 'inherit', cwd: rootDir }
  );

  try {
    execSync(`python scripts/${assetScript} --mipmaps-only`, { stdio: 'inherit', cwd: rootDir });
  } catch {
    execSync(`python3 scripts/${assetScript} --mipmaps-only`, { stdio: 'inherit', cwd: rootDir });
  }

  const icBgXml = path.join(androidResDir, 'values', 'ic_launcher_background.xml');
  const bgXmlContent = `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#ffffff</color>\n</resources>\n`;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      fs.writeFileSync(icBgXml, bgXmlContent, 'utf8');
      break;
    } catch (err) {
      if (attempt === 5) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300 * attempt);
    }
  }
}

// 7. Synchronisation Capacitor
if (!skipSync) {
  const capBin = path.join(
    rootDir,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'cap.cmd' : 'cap'
  );
  if (doAndroid) {
    console.log(`📦 Synchronisation Capacitor (cap sync android)...`);
    execSync(`"${capBin}" sync android`, { stdio: 'inherit', cwd: rootDir });
  }
  if (doIos) {
    console.log(`📦 Synchronisation Capacitor (cap sync ios)...`);
    execSync(`"${capBin}" sync ios`, { stdio: 'inherit', cwd: rootDir });
  }
}

// 8. Nettoyage du cache Gradle Android si concerné
if (doAndroid) {
  console.log(`🗑️  Nettoyage Gradle...`);
  const gradlewCmd = process.platform === 'win32' ? 'gradlew.bat clean' : './gradlew clean';
  execSync(gradlewCmd, { stdio: 'inherit', cwd: androidDir });
}

console.log(`\n✅ Bascule terminée proprement pour : ${appName} (${appId})\n`);
