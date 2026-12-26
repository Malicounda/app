import { execFile } from 'child_process';
import fs from 'fs';
import fsp from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const GDAL_TIMEOUT_MS = 25_000;
const GDAL_MAX_BUFFER = 25 * 1024 * 1024;
const MAX_CONTAINER_LAYERS = 30;
const CACHE_TTL_MS = 5 * 60 * 1000;

export interface SigExternalToolsInfo {
  ogr2ogr: string | null;
  ogrinfo: string | null;
  dwg2dxf: string | null;
  odaConverter: string | null;
  extraEnv: Record<string, string>;
  checkedAt: number;
}

export interface GdalExtractedLayer {
  name: string;
  reprojectedToWgs84: boolean;
  sourceWkt?: string | null;
  geojson: {
    type: 'FeatureCollection';
    features: Array<{
      type: 'Feature';
      geometry: any;
      properties: Record<string, any>;
    }>;
  };
}

let cachedTools: SigExternalToolsInfo | null = null;

async function canRunBinary(binPath: string, versionArg: string, env?: NodeJS.ProcessEnv): Promise<boolean> {
  try {
    await execFileAsync(binPath, [versionArg], {
      timeout: 4000,
      maxBuffer: 512 * 1024,
      env: env || process.env,
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

function findWindowsGdalInstallations(): Array<{ binDir: string; rootDir: string }> {
  if (process.platform !== 'win32') return [];
  const candidates: Array<{ binDir: string; rootDir: string }> = [];

  for (const root of ['C:\\OSGeo4W64', 'C:\\OSGeo4W']) {
    const binDir = path.join(root, 'bin');
    if (fs.existsSync(path.join(binDir, 'ogr2ogr.exe'))) {
      candidates.push({ binDir, rootDir: root });
    }
  }

  try {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const entries = fs
      .readdirSync(pf, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^QGIS/i.test(e.name))
      .map((e) => e.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

    for (const dirName of entries) {
      const rootDir = path.join(pf, dirName);
      const binDir = path.join(rootDir, 'bin');
      if (fs.existsSync(path.join(binDir, 'ogr2ogr.exe'))) {
        candidates.push({ binDir, rootDir });
      }
    }
  } catch {
    // Lecture de Program Files non autorisée (ex. sandbox) : ignorer proprement
  }

  return candidates;
}

function buildGdalEnvForRoot(rootDir: string, binDir: string): Record<string, string> {
  const extra: Record<string, string> = {
    OSGEO4W_ROOT: rootDir,
  };
  const gdalDataCandidates = [
    path.join(rootDir, 'share', 'gdal'),
    path.join(rootDir, 'apps', 'gdal', 'share', 'gdal'),
  ];
  for (const d of gdalDataCandidates) {
    if (fs.existsSync(d)) {
      extra.GDAL_DATA = d;
      break;
    }
  }
  const projDataCandidates = [
    path.join(rootDir, 'share', 'proj'),
    path.join(rootDir, 'apps', 'proj', 'share', 'proj'),
  ];
  for (const d of projDataCandidates) {
    if (fs.existsSync(d)) {
      extra.PROJ_DATA = d;
      extra.PROJ_LIB = d;
      break;
    }
  }
  const currentPath = process.env.PATH || process.env.Path || '';
  extra.PATH = `${binDir}${path.delimiter}${currentPath}`;
  return extra;
}

function mergeProcessEnv(extraEnv: Record<string, string>): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...process.env };
  if (extraEnv.PATH) {
    // Sur Windows, supprimer la variante "Path" pour éviter un doublon qui masquerait PATH
    delete merged.Path;
    delete merged.PATH;
  }
  return { ...merged, ...extraEnv };
}

function findWindowsDwgTools(): { dwg2dxf: string | null; odaConverter: string | null } {
  if (process.platform !== 'win32') return { dwg2dxf: null, odaConverter: null };
  let dwg2dxf: string | null = null;
  let odaConverter: string | null = null;

  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const dwgCandidates = [
    path.join(pf, 'LibreDWG', 'dwg2dxf.exe'),
    path.join(pf, 'LibreDWG', 'bin', 'dwg2dxf.exe'),
    'C:\\tools\\libredwg\\dwg2dxf.exe',
    'C:\\OSGeo4W64\\bin\\dwg2dxf.exe',
    'C:\\OSGeo4W\\bin\\dwg2dxf.exe',
  ];
  for (const c of dwgCandidates) {
    if (fs.existsSync(c)) {
      dwg2dxf = c;
      break;
    }
  }

  try {
    const odaBase = path.join(pf, 'ODA');
    if (fs.existsSync(odaBase)) {
      const dirs = fs
        .readdirSync(odaBase, { withFileTypes: true })
        .filter((e) => e.isDirectory() && /ODAFileConverter/i.test(e.name))
        .map((e) => e.name)
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const d of dirs) {
        const exe = path.join(odaBase, d, 'ODAFileConverter.exe');
        if (fs.existsSync(exe)) {
          odaConverter = exe;
          break;
        }
      }
    }
  } catch {
    // ignore
  }

  return { dwg2dxf, odaConverter };
}

export async function resolveSigExternalTools(): Promise<SigExternalToolsInfo> {
  if (cachedTools && Date.now() - cachedTools.checkedAt < CACHE_TTL_MS) {
    return cachedTools;
  }

  let ogr2ogr: string | null = null;
  let ogrinfo: string | null = null;
  let dwg2dxf: string | null = null;
  let odaConverter: string | null = null;
  let extraEnv: Record<string, string> = {};

  // 1. Variables d'environnement explicites ou PATH système (Linux VPS /usr/bin/* ou Windows PATH)
  const envOgr2Ogr = process.env.OGR2OGR_PATH?.trim();
  const envOgrInfo = process.env.OGRINFO_PATH?.trim();
  const envDwg2Dxf = process.env.DWG2DXF_PATH?.trim();
  const envOda = process.env.ODA_CONVERTER_PATH?.trim();

  if (envOgr2Ogr && (await canRunBinary(envOgr2Ogr, '--version'))) {
    ogr2ogr = envOgr2Ogr;
  } else if (await canRunBinary('ogr2ogr', '--version')) {
    ogr2ogr = 'ogr2ogr';
  }

  if (envOgrInfo && (await canRunBinary(envOgrInfo, '--version'))) {
    ogrinfo = envOgrInfo;
  } else if (await canRunBinary('ogrinfo', '--version')) {
    ogrinfo = 'ogrinfo';
  }

  if (envDwg2Dxf && (await canRunBinary(envDwg2Dxf, '--version'))) {
    dwg2dxf = envDwg2Dxf;
  } else if (await canRunBinary('dwg2dxf', '--version')) {
    dwg2dxf = 'dwg2dxf';
  }

  if (envOda && fs.existsSync(envOda)) {
    odaConverter = envOda;
  }

  // 2. Fallback auto-détection Windows (QGIS / OSGeo4W / LibreDWG / ODA) si absent du PATH
  if (process.platform === 'win32') {
    if (!ogr2ogr) {
      for (const install of findWindowsGdalInstallations()) {
        const candidateOgr = path.join(install.binDir, 'ogr2ogr.exe');
        const candidateInfo = path.join(install.binDir, 'ogrinfo.exe');
        const candEnv = buildGdalEnvForRoot(install.rootDir, install.binDir);
        const mergedEnv = mergeProcessEnv(candEnv);
        if (await canRunBinary(candidateOgr, '--version', mergedEnv)) {
          ogr2ogr = candidateOgr;
          extraEnv = candEnv;
          if (fs.existsSync(candidateInfo)) {
            ogrinfo = candidateInfo;
          }
          break;
        }
      }
    }
    if (!dwg2dxf || !odaConverter) {
      const winDwg = findWindowsDwgTools();
      if (!dwg2dxf && winDwg.dwg2dxf) dwg2dxf = winDwg.dwg2dxf;
      if (!odaConverter && winDwg.odaConverter) odaConverter = winDwg.odaConverter;
    }
  }

  cachedTools = {
    ogr2ogr,
    ogrinfo,
    dwg2dxf,
    odaConverter,
    extraEnv,
    checkedAt: Date.now(),
  };
  return cachedTools;
}

interface DiscoveredLayerInfo {
  name: string;
  hasCrs: boolean;
  sourceWkt: string | null;
  featureCount: number | null;
}

async function listVectorLayersWithOgrInfo(
  ogrinfoBin: string,
  inputPath: string,
  env: NodeJS.ProcessEnv
): Promise<{ layers: DiscoveredLayerInfo[]; diagnostic: string }> {
  let diagnostic = '';
  // 1. Essayer ogrinfo -ro -so -json (métadonnées seules : rapide et ne sature jamais stdout)
  try {
    const { stdout, stderr } = await execFileAsync(ogrinfoBin, ['-ro', '-so', '-json', inputPath], {
      timeout: GDAL_TIMEOUT_MS,
      maxBuffer: GDAL_MAX_BUFFER,
      env,
      windowsHide: true,
    });
    if (stderr && stderr.trim()) {
      diagnostic = stderr.trim().split(/\r?\n/)[0].slice(0, 160);
    }
    const parsed = JSON.parse(stdout);
    if (Array.isArray(parsed?.layers)) {
      const out: DiscoveredLayerInfo[] = [];
      for (const layer of parsed.layers) {
        const name = String(layer?.name || '').trim();
        if (!name || /^sqlite_|^gpkg_|^layer_styles$|^qgis_projects$/i.test(name)) continue;
        // Ignorer les tables purement attributaires sans champ géométrique
        const geomFields = Array.isArray(layer?.geometryFields) ? layer.geometryFields : [];
        if (geomFields.length === 0) continue;
        const firstCs = geomFields.find((gf: any) => gf?.coordinateSystem)?.coordinateSystem;
        const sourceWkt = typeof firstCs?.wkt === 'string' && firstCs.wkt.trim() ? firstCs.wkt.trim() : null;
        const hasCrs = Boolean(sourceWkt || firstCs?.projjson);
        const featureCount = typeof layer?.featureCount === 'number' ? layer.featureCount : null;
        out.push({ name, hasCrs, sourceWkt, featureCount });
        if (out.length >= MAX_CONTAINER_LAYERS) break;
      }
      if (out.length > 0) return { layers: out, diagnostic };
    }
  } catch (err: any) {
    diagnostic = String(err?.stderr || err?.message || '').trim().split(/\r?\n/)[0].slice(0, 160);
    console.warn('[SIG-GDAL] ogrinfo -json fallback:', err?.stderr || err?.message || err);
  }

  // 2. Repli sur ogrinfo -ro -so (compatible toutes versions GDAL 3.x)
  try {
    const { stdout, stderr } = await execFileAsync(ogrinfoBin, ['-ro', '-so', inputPath], {
      timeout: GDAL_TIMEOUT_MS,
      maxBuffer: GDAL_MAX_BUFFER,
      env,
      windowsHide: true,
    });
    if (!diagnostic && stderr && stderr.trim()) {
      diagnostic = stderr.trim().split(/\r?\n/)[0].slice(0, 160);
    }
    const out: DiscoveredLayerInfo[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      // Ex: "1: DESIN AU (title: DESIN AU) (Multi Polygon)" ou "1: parcelles (Polygon)" ou "2: layer_styles (None)"
      const match = line.match(/^\s*\d+:\s+(.+?)\s*$/);
      if (!match) continue;
      let rawPart = match[1].trim();
      let geomHint = '';
      while (/\([^)]+\)\s*$/.test(rawPart)) {
        const tail = rawPart.match(/\(([^)]+)\)\s*$/);
        if (!tail) break;
        if (!geomHint && !/^title:/i.test(tail[1].trim())) {
          geomHint = tail[1].trim();
        }
        rawPart = rawPart.replace(/\s*\([^)]+\)\s*$/, '').trim();
      }
      const name = rawPart;
      if (!name || /^sqlite_|^gpkg_|^layer_styles$|^qgis_projects$/i.test(name)) continue;
      if (/^None$/i.test(geomHint)) continue;
      out.push({ name, hasCrs: true, sourceWkt: null, featureCount: null });
      if (out.length >= MAX_CONTAINER_LAYERS) break;
    }
    return { layers: out, diagnostic };
  } catch (err: any) {
    diagnostic = String(err?.stderr || err?.message || '').trim().split(/\r?\n/)[0].slice(0, 160);
    console.warn('[SIG-GDAL] ogrinfo text fallback failed:', err?.stderr || err?.message || err);
    return { layers: [], diagnostic };
  }
}

async function convertSingleLayerToGeoJson(
  ogr2ogrBin: string,
  inputPath: string,
  layerName: string | null,
  reprojectToWgs84: boolean,
  outFilePath: string,
  env: NodeJS.ProcessEnv
): Promise<{
  collection: {
    type: 'FeatureCollection';
    features: Array<{ type: 'Feature'; geometry: any; properties: Record<string, any> }>;
  } | null;
  stderr: string;
}> {
  await fsp.rm(outFilePath, { force: true }).catch(() => undefined);

  // Ne pas utiliser -skipfailures avec -t_srs : si proj.db manque ou échoue, il faut déclencher immédiatement le repli sans -t_srs
  const args: string[] = [
    '-f',
    'GeoJSON',
    '-overwrite',
    '-dim',
    'XY',
    '-nlt',
    'CONVERT_TO_LINEAR',
  ];
  if (reprojectToWgs84) {
    args.push('-t_srs', 'EPSG:4326');
  } else {
    args.push('-skipfailures');
  }
  args.push(outFilePath, inputPath);
  if (layerName) {
    args.push(layerName);
  }

  const { stderr } = await execFileAsync(ogr2ogrBin, args, {
    timeout: GDAL_TIMEOUT_MS,
    maxBuffer: GDAL_MAX_BUFFER,
    env,
    windowsHide: true,
  });

  const cleanStderr = String(stderr || '').trim();
  if (!fs.existsSync(outFilePath)) return { collection: null, stderr: cleanStderr };
  const rawText = await fsp.readFile(outFilePath, 'utf8');
  if (!rawText.trim()) return { collection: null, stderr: cleanStderr };
  const parsed = JSON.parse(rawText);
  if (!parsed || parsed.type !== 'FeatureCollection' || !Array.isArray(parsed.features)) {
    return { collection: null, stderr: cleanStderr };
  }
  const isValidPos = (p: unknown): boolean =>
    Array.isArray(p) &&
    p.length >= 2 &&
    typeof p[0] === 'number' &&
    typeof p[1] === 'number' &&
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1]);
  const cleanLine = (arr: unknown, min: number): number[][] | null => {
    if (!Array.isArray(arr)) return null;
    const out = arr.filter(isValidPos) as number[][];
    return out.length >= min ? out : null;
  };
  const cleanGeom = (g: any): any | null => {
    if (!g || typeof g !== 'object') return null;
    if (g.type === 'Point') return isValidPos(g.coordinates) ? g : null;
    if (g.type === 'MultiPoint') {
      const c = cleanLine(g.coordinates, 1);
      return c ? { ...g, coordinates: c } : null;
    }
    if (g.type === 'LineString') {
      const c = cleanLine(g.coordinates, 2);
      return c ? { ...g, coordinates: c } : null;
    }
    if (g.type === 'MultiLineString') {
      if (!Array.isArray(g.coordinates)) return null;
      const c = g.coordinates.map((l: any) => cleanLine(l, 2)).filter(Boolean);
      return c.length > 0 ? { ...g, coordinates: c } : null;
    }
    if (g.type === 'Polygon') {
      if (!Array.isArray(g.coordinates)) return null;
      const c = g.coordinates.map((r: any) => cleanLine(r, 3)).filter(Boolean);
      return c.length > 0 ? { ...g, coordinates: c } : null;
    }
    if (g.type === 'MultiPolygon') {
      if (!Array.isArray(g.coordinates)) return null;
      const c = g.coordinates
        .map((p: any) => (Array.isArray(p) ? p.map((r: any) => cleanLine(r, 3)).filter(Boolean) : []))
        .filter((p: any[]) => p.length > 0);
      return c.length > 0 ? { ...g, coordinates: c } : null;
    }
    if (g.type === 'GeometryCollection') {
      if (!Array.isArray(g.geometries)) return null;
      const c = g.geometries.map(cleanGeom).filter(Boolean);
      return c.length > 0 ? { ...g, geometries: c } : null;
    }
    return null;
  };

  const validFeatures = parsed.features
    .map((f: any) => {
      const cg = cleanGeom(f?.geometry);
      return cg ? { ...f, geometry: cg } : null;
    })
    .filter(Boolean);
  if (validFeatures.length === 0) return { collection: null, stderr: cleanStderr };
  return {
    collection: {
      type: 'FeatureCollection',
      features: validFeatures,
    },
    stderr: cleanStderr,
  };
}

/**
 * Convertit un fichier ou conteneur vectoriel (.gpkg, .fgb, .sqlite, .tab, .mif, .gdb, .dxf)
 * en une ou plusieurs couches GeoJSON via ogr2ogr (GDAL).
 */
export async function convertVectorWithGdal(options: {
  files: Array<{ relativePath: string; buffer: Buffer }>;
  entryRelativePath: string;
  defaultLayerName: string;
  assumeNoNativeCrs?: boolean;
}): Promise<GdalExtractedLayer[]> {
  const tools = await resolveSigExternalTools();
  if (!tools.ogr2ogr) {
    throw new Error(
      "Ce format SIG avancé nécessite GDAL (ogr2ogr) sur le serveur. Installez 'gdal-bin' sur le VPS (sudo apt install -y gdal-bin) ou exportez en .zip Shapefile / .geojson."
    );
  }

  const env = mergeProcessEnv(tools.extraEnv);
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'scodi-sig-'));
  try {
    // Écrire les fichiers dans le dossier temporaire isolé (en empêchant toute traversée de répertoire)
    for (const f of options.files) {
      const safeRel = f.relativePath
        .replace(/\\/g, '/')
        .split('/')
        .filter((seg) => seg && seg !== '.' && seg !== '..')
        .join(path.sep);
      if (!safeRel) continue;
      const fullPath = path.join(tmpDir, safeRel);
      await fsp.mkdir(path.dirname(fullPath), { recursive: true });
      await fsp.writeFile(fullPath, f.buffer);
    }

    const safeEntryRel = options.entryRelativePath
      .replace(/\\/g, '/')
      .split('/')
      .filter((seg) => seg && seg !== '.' && seg !== '..')
      .join(path.sep);
    const inputPath = path.join(tmpDir, safeEntryRel);

    const infoRes = tools.ogrinfo
      ? await listVectorLayersWithOgrInfo(tools.ogrinfo, inputPath, env)
      : { layers: [], diagnostic: '' };
    const discovered = infoRes.layers;

    const targets: Array<{ name: string | null; displayName: string; hasCrs: boolean; sourceWkt: string | null }> =
      discovered.length > 0
        ? discovered.map((d) => ({
            name: d.name,
            displayName: d.name,
            hasCrs: options.assumeNoNativeCrs ? false : d.hasCrs,
            sourceWkt: d.sourceWkt,
          }))
        : [
            {
              name: null,
              displayName: options.defaultLayerName,
              hasCrs: !options.assumeNoNativeCrs,
              sourceWkt: null,
            },
          ];

    const results: GdalExtractedLayer[] = [];
    let lastErrorDetail = infoRes.diagnostic || '';
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      const outPath = path.join(tmpDir, `out_${i}.geojson`);
      try {
        let res1 = await convertSingleLayerToGeoJson(
          tools.ogr2ogr,
          inputPath,
          t.name,
          t.hasCrs,
          outPath,
          env
        );
        if (res1.stderr) lastErrorDetail = res1.stderr.split(/\r?\n/)[0].slice(0, 180);
        let collection = res1.collection;
        let didReproject = t.hasCrs;
        // Si la reprojection renvoie 0 entités (ex. proj.db indisponible ou SCR invalide), extraire en coordonnées natives
        if (!collection && t.hasCrs) {
          const res2 = await convertSingleLayerToGeoJson(tools.ogr2ogr, inputPath, t.name, false, outPath, env);
          if (res2.stderr) lastErrorDetail = res2.stderr.split(/\r?\n/)[0].slice(0, 180);
          collection = res2.collection;
          didReproject = false;
        }
        if (collection && collection.features.length > 0) {
          results.push({
            name: t.displayName,
            reprojectedToWgs84: didReproject,
            sourceWkt: didReproject ? null : t.sourceWkt,
            geojson: collection,
          });
        }
      } catch (err: any) {
        const stderrMsg = String(err?.stderr || err?.message || '').trim();
        if (stderrMsg) {
          lastErrorDetail = stderrMsg.split(/\r?\n/)[0].slice(0, 180);
          console.warn(`[SIG-GDAL] ogr2ogr failed on layer "${t.displayName}":`, stderrMsg.slice(0, 300));
        }
        // Si une couche avec -t_srs échoue (pas de SCR source ou proj.db absent), retenter sans -t_srs
        if (t.hasCrs) {
          try {
            const fallbackRes = await convertSingleLayerToGeoJson(
              tools.ogr2ogr,
              inputPath,
              t.name,
              false,
              outPath,
              env
            );
            if (fallbackRes.stderr) lastErrorDetail = fallbackRes.stderr.split(/\r?\n/)[0].slice(0, 180);
            if (fallbackRes.collection && fallbackRes.collection.features.length > 0) {
              results.push({
                name: t.displayName,
                reprojectedToWgs84: false,
                sourceWkt: t.sourceWkt,
                geojson: fallbackRes.collection,
              });
            }
          } catch (err2: any) {
            const stderrMsg2 = String(err2?.stderr || err2?.message || '').trim();
            if (stderrMsg2) {
              lastErrorDetail = stderrMsg2.split(/\r?\n/)[0].slice(0, 180);
              console.warn(`[SIG-GDAL] ogr2ogr fallback failed on layer "${t.displayName}":`, stderrMsg2.slice(0, 300));
            }
          }
        }
      }
    }

    if (results.length === 0) {
      const layerSummary =
        discovered.length > 0
          ? `couches inspectées : ${discovered.map((d) => `${d.name}${d.featureCount !== null ? ` (${d.featureCount})` : ''}`).join(', ')}`
          : 'aucune couche vectorielle listée par ogrinfo';
      const detail = lastErrorDetail ? `${layerSummary} - ${lastErrorDetail}` : layerSummary;
      throw new Error(`Aucune entité vectorielle exploitable extraite par GDAL (${detail}).`);
    }
    return results;
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Convertit un fichier AutoCAD .dwg (toutes versions supportées par LibreDWG ou GDAL) :
 * 1. Utilise dwg2dxf (libredwg-tools) -> .dxf, puis ogr2ogr si disponible (ou retourne le texte DXF pour parseur natif)
 * 2. Sinon tente ogr2ogr directement sur le .dwg (si GDAL dispose du driver DWG/ODA)
 */
export async function convertDwgWithServerTools(
  dwgBuffer: Buffer,
  defaultLayerName: string
): Promise<{ layers?: GdalExtractedLayer[]; dxfText?: string }> {
  const tools = await resolveSigExternalTools();
  if (!tools.dwg2dxf && !tools.odaConverter && !tools.ogr2ogr) {
    throw new Error(
      "Le format AutoCAD .dwg nécessite 'libredwg-tools' (dwg2dxf) sur Linux VPS ou ODA File Converter sur Windows, ou un enregistrement en .dxf depuis AutoCAD / QGIS."
    );
  }

  const env = mergeProcessEnv(tools.extraEnv);
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'scodi-dwg-'));
  try {
    const dwgPath = path.join(tmpDir, 'input.dwg');
    const dxfPath = path.join(tmpDir, 'converted.dxf');
    await fsp.writeFile(dwgPath, dwgBuffer);

    const handleDxfBuffer = async (dxfBuf: Buffer): Promise<{ layers?: GdalExtractedLayer[]; dxfText?: string }> => {
      if (tools.ogr2ogr) {
        try {
          const layers = await convertVectorWithGdal({
            files: [{ relativePath: 'converted.dxf', buffer: dxfBuf }],
            entryRelativePath: 'converted.dxf',
            defaultLayerName,
            assumeNoNativeCrs: true,
          });
          if (layers.length > 0) return { layers };
        } catch {
          // Fallback sur le parseur DXF natif ci-dessous
        }
      }
      return { dxfText: dxfBuf.toString('utf8') };
    };

    // Voie 1 : LibreDWG (dwg2dxf) -> DXF (compatible toutes versions 0.10+)
    if (tools.dwg2dxf) {
      try {
        await execFileAsync(tools.dwg2dxf, ['-o', dxfPath, dwgPath], {
          timeout: GDAL_TIMEOUT_MS,
          maxBuffer: GDAL_MAX_BUFFER,
          env,
          windowsHide: true,
        });
        if (fs.existsSync(dxfPath)) {
          return await handleDxfBuffer(await fsp.readFile(dxfPath));
        }
      } catch (err: any) {
        console.warn('[SIG-DWG] dwg2dxf failed:', err?.stderr || err?.message || err);
      }
    }

    // Voie 2 : ODA File Converter (si installé sur Windows / serveur)
    if (tools.odaConverter) {
      try {
        const inDir = path.join(tmpDir, 'in');
        const outDir = path.join(tmpDir, 'out');
        await fsp.mkdir(inDir, { recursive: true });
        await fsp.mkdir(outDir, { recursive: true });
        await fsp.writeFile(path.join(inDir, 'input.dwg'), dwgBuffer);
        await execFileAsync(tools.odaConverter, [inDir, outDir, 'ACAD2018', 'DXF', '0', '1'], {
          timeout: GDAL_TIMEOUT_MS,
          maxBuffer: GDAL_MAX_BUFFER,
          env,
          windowsHide: true,
        });
        const odaDxf = path.join(outDir, 'input.dxf');
        if (fs.existsSync(odaDxf)) {
          return await handleDxfBuffer(await fsp.readFile(odaDxf));
        }
      } catch (err: any) {
        console.warn('[SIG-DWG] ODAFileConverter failed:', err?.stderr || err?.message || err);
      }
    }

    // Voie 3 : GDAL ogr2ogr direct (si driver DWG / LibreDWG compilé dans GDAL)
    if (tools.ogr2ogr) {
      try {
        const layers = await convertVectorWithGdal({
          files: [{ relativePath: 'input.dwg', buffer: dwgBuffer }],
          entryRelativePath: 'input.dwg',
          defaultLayerName,
          assumeNoNativeCrs: true,
        });
        if (layers.length > 0) return { layers };
      } catch {
        // Message clair ci-dessous
      }
    }

    throw new Error(
      "Convertisseur .dwg absent sur ce poste (installez 'libredwg-tools' sur le VPS Linux, ODA File Converter sur Windows, ou enregistrez le plan en .dxf depuis AutoCAD / QGIS)."
    );
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
