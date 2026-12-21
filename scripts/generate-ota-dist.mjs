import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

if (process.env.SKIP_OTA_PACKAGE === '1') {
  console.log('[OTA] SKIP_OTA_PACKAGE=1 détecté - génération OTA ignorée pour ce build.');
  process.exit(0);
}

// Table CRC-32 IEEE 802.3 standard pour format ZIP (compatible zip4j / Android)
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date) {
  const year = Math.max(1980, date.getUTCFullYear());
  const dosTime =
    ((date.getUTCHours() & 0x1f) << 11) |
    ((date.getUTCMinutes() & 0x3f) << 5) |
    ((date.getUTCSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getUTCMonth() + 1) & 0x0f) << 5) |
    (date.getUTCDate() & 0x1f);
  return { dosTime, dosDate };
}

/** Construit une archive ZIP standard (Deflate) en mémoire à partir d'une liste de fichiers triés. */
function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  // Horodatage fixe pour rendre le hash du ZIP déterministe quand le contenu client/dist est identique
  const { dosTime, dosDate } = toDosTimeDate(new Date('2026-01-01T00:00:00Z'));

  for (const { relPath, data } of entries) {
    const nameBuf = Buffer.from(relPath, 'utf8');
    const crc = crc32(data);
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = compressed.length < data.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? compressed : data;

    // Local file header (30 bytes + filename)
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, payload);

    // Central directory header (46 bytes + filename)
    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8); // UTF-8
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    centralParts.push(central);
    offset += local.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function collectDistFiles(distDir) {
  const results = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(distDir, full).replace(/\\/g, '/');
      if (rel === 'ota' || rel.startsWith('ota/')) continue;
      if (rel.endsWith('.gz') || rel === 'spa-app.html') continue;
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        results.push({ relPath: rel, data: fs.readFileSync(full) });
      }
    }
  }
  walk(distDir);
  results.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return results;
}

function readGradleVersion() {
  try {
    const gradlePath = path.join(rootDir, 'android', 'app', 'build.gradle');
    const content = fs.readFileSync(gradlePath, 'utf8');
    const versionCode = Number(content.match(/versionCode\s+(\d+)/)?.[1] || '2');
    const versionName = content.match(/versionName\s+["']([^"']+)["']/)?.[1] || '1.1.0';
    return { versionCode, versionName };
  } catch {
    return { versionCode: 2, versionName: '1.1.0' };
  }
}

function main() {
  const distDir = path.join(rootDir, 'client', 'dist');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error(`client/dist/index.html introuvable dans ${distDir}`);
  }

  const files = collectDistFiles(distDir);

  // Générer un manifeste léger des chunks JS/CSS actifs pour le pré-cache hors-ligne complet du Service Worker (Web & Desktop Electron)
  const swPrecacheUrls = [
    '/',
    '/login',
    '/index.html',
    ...files
      .map((f) => `/${f.relPath}`)
      .filter(
        (u) =>
          (u.startsWith('/assets/') && (u.endsWith('.js') || u.endsWith('.css') || u.endsWith('.woff2') || u.endsWith('.svg'))) ||
          u === '/scodi-logo-badge.webp' ||
          u === '/login_bg_chasse.webp' ||
          u === '/login_icon_chasse.webp' ||
          u === '/maintenance-lion.webp'
      ),
  ];
  fs.writeFileSync(
    path.join(distDir, 'sw-precache-manifest.json'),
    JSON.stringify({ urls: Array.from(new Set(swPrecacheUrls)) }, null, 2) + '\n',
    'utf8'
  );

  const zipBuffer = buildZipBuffer(files);
  const checksum = crypto.createHash('sha256').update(zipBuffer).digest('hex');

  const { versionCode, versionName } = readGradleVersion();
  const customBundleId = process.env.OTA_BUNDLE_ID?.trim();
  const commitShort = (process.env.CF_PAGES_COMMIT_SHA || '').slice(0, 7);
  const bundleId =
    customBundleId ||
    (commitShort ? `cf-${commitShort}-${checksum.slice(0, 8)}` : `scodi-${checksum.slice(0, 12)}`);

  // Version canonique de référence publiée dans le manifeste OTA (compatible avec les APK versionCode >= 5)
  const CANONICAL_OTA_VERSION = '1.2.3';
  const CANONICAL_MIN_VERSION_CODE = 5;
  const version = process.env.OTA_VERSION?.trim() || (versionName && versionName > CANONICAL_OTA_VERSION ? versionName : CANONICAL_OTA_VERSION);
  const minVersionCode = Number(process.env.OTA_MIN_VERSION_CODE || Math.min(versionCode, CANONICAL_MIN_VERSION_CODE));
  const notes = process.env.OTA_NOTES?.trim() || `Mise à jour SCODI v${version}`;
  const mandatory = process.env.OTA_MANDATORY === '1';

  const otaDir = path.join(distDir, 'ota');
  const bundlesDir = path.join(otaDir, 'bundles');
  fs.mkdirSync(bundlesDir, { recursive: true });

  const zipName = `scodi-${bundleId}.zip`;
  const zipPath = path.join(bundlesDir, zipName);
  fs.writeFileSync(zipPath, zipBuffer);

  const otaBaseUrl = (process.env.OTA_BASE_URL || process.env.VITE_OTA_BASE_URL || 'https://syscodi.org/ota')
    .trim()
    .replace(/\/+$/, '');

  const manifest = {
    bundleId,
    version,
    minVersionCode,
    url: `${otaBaseUrl}/bundles/${zipName}`,
    checksum,
    mandatory,
    notes,
    publishedAt: new Date().toISOString(),
  };

  for (const channel of ['alerte', 'chasse', 'cites']) {
    const chDir = path.join(otaDir, channel);
    fs.mkdirSync(chDir, { recursive: true });
    fs.writeFileSync(path.join(chDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  }

  console.log(`[OTA] ✅ Bundle généré automatiquement dans client/dist/ota/`);
  console.log(`[OTA]    - bundleId : ${bundleId}`);
  console.log(`[OTA]    - sha256   : ${checksum}`);
  console.log(`[OTA]    - taille   : ${(zipBuffer.length / (1024 * 1024)).toFixed(2)} Mo (${files.length} fichiers)`);
}

main();
