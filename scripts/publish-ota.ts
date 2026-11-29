import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function getArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const match = process.argv.slice(2).find((a) => a.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

const hasFlag = (name: string) => process.argv.slice(2).includes(`--${name}`);

const env: NodeJS.ProcessEnv = { ...process.env };
if (getArg('bundleId')) env.OTA_BUNDLE_ID = getArg('bundleId');
if (getArg('version')) env.OTA_VERSION = getArg('version');
if (getArg('minVersionCode')) env.OTA_MIN_VERSION_CODE = getArg('minVersionCode');
if (getArg('notes')) env.OTA_NOTES = getArg('notes');
if (hasFlag('mandatory')) env.OTA_MANDATORY = '1';

// S'assurer que les deux logos in-app sont présents puis lancer le build client + OTA automatique
for (const py of ['prepare-alerte-apk-assets.py', 'prepare-chasse-apk-assets.py']) {
  try {
    execSync(`python scripts/${py}`, { stdio: 'inherit', cwd: rootDir });
  } catch {
    try {
      execSync(`python3 scripts/${py}`, { stdio: 'inherit', cwd: rootDir });
    } catch {
      // Sur CI sans Python, les logos déjà commités dans client/public/ sont utilisés directement
    }
  }
}

execSync('npm run build:client', { stdio: 'inherit', cwd: rootDir, env });
