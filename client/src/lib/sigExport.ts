export type SigExportFormat = 'geojson' | 'shp' | 'kml' | 'csv';

const UTF8_ENCODER = new TextEncoder();

const WGS84_PRJ =
  'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

function sanitizeBaseName(name: string): string {
  const cleaned = String(name || 'couche_sig')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (cleaned || 'couche_sig').slice(0, 64);
}

function escapeXml(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function ringToKmlCoords(ring: number[][]): string {
  return ring.map((c) => `${Number(c[0])},${Number(c[1])},0`).join(' ');
}

function geometryToKml(geom: GeoJSON.Geometry | null | undefined): string {
  if (!geom) return '';
  switch (geom.type) {
    case 'Point':
      return `<Point><coordinates>${geom.coordinates[0]},${geom.coordinates[1]},0</coordinates></Point>`;
    case 'MultiPoint':
      return `<MultiGeometry>${geom.coordinates
        .map((c) => `<Point><coordinates>${c[0]},${c[1]},0</coordinates></Point>`)
        .join('')}</MultiGeometry>`;
    case 'LineString':
      return `<LineString><coordinates>${ringToKmlCoords(geom.coordinates)}</coordinates></LineString>`;
    case 'MultiLineString':
      return `<MultiGeometry>${geom.coordinates
        .map((line) => `<LineString><coordinates>${ringToKmlCoords(line)}</coordinates></LineString>`)
        .join('')}</MultiGeometry>`;
    case 'Polygon': {
      const outer = geom.coordinates[0]
        ? `<outerBoundaryIs><LinearRing><coordinates>${ringToKmlCoords(geom.coordinates[0])}</coordinates></LinearRing></outerBoundaryIs>`
        : '';
      const inners = geom.coordinates
        .slice(1)
        .map((r) => `<innerBoundaryIs><LinearRing><coordinates>${ringToKmlCoords(r)}</coordinates></LinearRing></innerBoundaryIs>`)
        .join('');
      return `<Polygon>${outer}${inners}</Polygon>`;
    }
    case 'MultiPolygon':
      return `<MultiGeometry>${geom.coordinates
        .map((poly) => geometryToKml({ type: 'Polygon', coordinates: poly }))
        .join('')}</MultiGeometry>`;
    case 'GeometryCollection':
      return `<MultiGeometry>${geom.geometries.map((g) => geometryToKml(g)).join('')}</MultiGeometry>`;
    default:
      return '';
  }
}

export function buildKmlString(name: string, fc: GeoJSON.FeatureCollection): string {
  const placemarks = (fc.features || [])
    .map((f, idx) => {
      const props = (f?.properties || {}) as Record<string, any>;
      const title = String(props.nom || props.name || props.NOM || props.NAME || `${name}_${idx + 1}`);
      const dataXml = Object.entries(props)
        .filter(([k]) => k !== '__sigIdx')
        .map(([k, v]) => `<Data name="${escapeXml(k)}"><value>${escapeXml(String(v ?? ''))}</value></Data>`)
        .join('');
      const geomXml = geometryToKml(f?.geometry);
      if (!geomXml) return '';
      return `    <Placemark>
      <name>${escapeXml(title)}</name>
      ${dataXml ? `<ExtendedData>${dataXml}</ExtendedData>` : ''}
      ${geomXml}
    </Placemark>`;
    })
    .filter(Boolean)
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(name)}</name>
${placemarks}
  </Document>
</kml>`;
}

function geometryToWkt(geom: GeoJSON.Geometry | null | undefined): string {
  if (!geom) return '';
  const fmtPt = (c: number[]) => `${c[0]} ${c[1]}`;
  const fmtRing = (r: number[][]) => `(${r.map(fmtPt).join(', ')})`;
  switch (geom.type) {
    case 'Point':
      return `POINT (${fmtPt(geom.coordinates)})`;
    case 'MultiPoint':
      return `MULTIPOINT (${geom.coordinates.map((c) => `(${fmtPt(c)})`).join(', ')})`;
    case 'LineString':
      return `LINESTRING ${fmtRing(geom.coordinates)}`;
    case 'MultiLineString':
      return `MULTILINESTRING (${geom.coordinates.map(fmtRing).join(', ')})`;
    case 'Polygon':
      return `POLYGON (${geom.coordinates.map(fmtRing).join(', ')})`;
    case 'MultiPolygon':
      return `MULTIPOLYGON (${geom.coordinates.map((p) => `(${p.map(fmtRing).join(', ')})`).join(', ')})`;
    default:
      return '';
  }
}

function csvEscape(val: unknown): string {
  const s = String(val ?? '');
  if (/[;"\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildCsvString(fc: GeoJSON.FeatureCollection): string {
  const features = fc.features || [];
  const propKeys = Array.from(
    new Set(features.flatMap((f) => Object.keys((f?.properties || {}) as Record<string, any>)).filter((k) => k !== '__sigIdx'))
  );
  const allPoints = features.length > 0 && features.every((f) => f?.geometry?.type === 'Point');
  const headers = [...propKeys, ...(allPoints ? ['longitude', 'latitude'] : []), 'WKT'];
  const lines = [headers.map(csvEscape).join(';')];
  for (const f of features) {
    const props = (f?.properties || {}) as Record<string, any>;
    const row = propKeys.map((k) => csvEscape(props[k] ?? ''));
    if (allPoints && f?.geometry?.type === 'Point') {
      row.push(csvEscape(f.geometry.coordinates[0]), csvEscape(f.geometry.coordinates[1]));
    }
    row.push(csvEscape(geometryToWkt(f?.geometry)));
    lines.push(row.join(';'));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

// --- Pure TypeScript ESRI Shapefile (.shp + .shx + .dbf + .prj + .cpg) + STORE ZIP writer ---

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoreZip(entries: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = UTF8_ENCODER.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // STORE (no compression)
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, data);
    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const p of localParts) {
    out.set(p, cursor);
    cursor += p.length;
  }
  for (const p of centralParts) {
    out.set(p, cursor);
    cursor += p.length;
  }
  out.set(eocd, cursor);
  return out;
}

function buildDbfBuffer(records: Array<Record<string, any>>): Uint8Array {
  const rawKeys = Array.from(
    new Set(records.flatMap((r) => Object.keys(r || {})).filter((k) => k !== '__sigIdx'))
  );
  const keys = rawKeys.length > 0 ? rawKeys.slice(0, 64) : ['id'];

  const usedNames = new Set<string>();
  const fields = keys.map((origKey, idx) => {
    let shortName = origKey
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_]/g, '_')
      .slice(0, 10)
      .toUpperCase();
    if (!shortName) shortName = `F_${idx + 1}`;
    while (usedNames.has(shortName)) {
      const suffix = `_${idx}`;
      shortName = `${shortName.slice(0, Math.max(1, 10 - suffix.length))}${suffix}`;
    }
    usedNames.add(shortName);

    let maxLen = 10;
    for (const r of records) {
      const b = UTF8_ENCODER.encode(String(r?.[origKey] ?? ''));
      if (b.length > maxLen) maxLen = b.length;
    }
    return { origKey, shortName, length: Math.min(254, Math.max(10, maxLen)) };
  });

  const headerSize = 32 + fields.length * 32 + 1;
  const recordSize = 1 + fields.reduce((s, f) => s + f.length, 0);
  const buf = new Uint8Array(headerSize + records.length * recordSize + 1);
  const view = new DataView(buf.buffer);
  const now = new Date();

  buf[0] = 3; // dBASE III
  buf[1] = Math.max(0, now.getFullYear() - 1900);
  buf[2] = now.getMonth() + 1;
  buf[3] = now.getDate();
  view.setUint32(4, records.length, true);
  view.setUint16(8, headerSize, true);
  view.setUint16(10, recordSize, true);
  buf[29] = 0x00;

  fields.forEach((f, idx) => {
    const base = 32 + idx * 32;
    const nb = UTF8_ENCODER.encode(f.shortName);
    buf.set(nb.slice(0, 10), base);
    buf[base + 11] = 0x43; // 'C' character field
    buf[base + 16] = f.length;
    buf[base + 17] = 0;
  });
  buf[headerSize - 1] = 0x0d;

  let pos = headerSize;
  for (const r of records) {
    buf[pos++] = 0x20; // active record
    for (const f of fields) {
      buf.fill(0x20, pos, pos + f.length);
      const valBytes = UTF8_ENCODER.encode(String(r?.[f.origKey] ?? ''));
      buf.set(valBytes.slice(0, f.length), pos);
      pos += f.length;
    }
  }
  buf[pos] = 0x1a; // EOF marker
  return buf;
}

function ringAreaSigned(ring: number[][]): number {
  let area = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    area += (ring[i + 1][0] - ring[i][0]) * (ring[i + 1][1] + ring[i][1]);
  }
  return area;
}

function ensureClosedRing(ring: number[][], clockwise: boolean): number[][] {
  if (ring.length < 3) return ring;
  const pts = ring.map((c) => [Number(c[0]), Number(c[1])]);
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    pts.push([first[0], first[1]]);
  }
  const signed = ringAreaSigned(pts);
  const isCw = signed > 0;
  if (clockwise !== isCw) pts.reverse();
  return pts;
}

function buildShapefileGroup(
  shapeType: 1 | 3 | 5,
  items: Array<{ parts: number[][][]; props: Record<string, any> }>
): { shp: Uint8Array; shx: Uint8Array; dbf: Uint8Array } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const recordPayloads: Uint8Array[] = [];

  for (const item of items) {
    if (shapeType === 1) {
      const pt = item.parts[0]?.[0];
      if (!pt) continue;
      const x = Number(pt[0]);
      const y = Number(pt[1]);
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      const payload = new Uint8Array(20);
      const pv = new DataView(payload.buffer);
      pv.setInt32(0, 1, true);
      pv.setFloat64(4, x, true);
      pv.setFloat64(12, y, true);
      recordPayloads.push(payload);
    } else {
      const parts = item.parts.filter((p) => p.length >= 2);
      if (parts.length === 0) continue;
      let rMinX = Infinity;
      let rMinY = Infinity;
      let rMaxX = -Infinity;
      let rMaxY = -Infinity;
      const partOffsets: number[] = [];
      const flatPts: number[][] = [];
      for (const part of parts) {
        partOffsets.push(flatPts.length);
        for (const c of part) {
          const x = Number(c[0]);
          const y = Number(c[1]);
          flatPts.push([x, y]);
          if (x < rMinX) rMinX = x;
          if (y < rMinY) rMinY = y;
          if (x > rMaxX) rMaxX = x;
          if (y > rMaxY) rMaxY = y;
        }
      }
      if (rMinX < minX) minX = rMinX;
      if (rMinY < minY) minY = rMinY;
      if (rMaxX > maxX) maxX = rMaxX;
      if (rMaxY > maxY) maxY = rMaxY;

      const byteLen = 44 + partOffsets.length * 4 + flatPts.length * 16;
      const payload = new Uint8Array(byteLen);
      const pv = new DataView(payload.buffer);
      pv.setInt32(0, shapeType, true);
      pv.setFloat64(4, rMinX, true);
      pv.setFloat64(12, rMinY, true);
      pv.setFloat64(20, rMaxX, true);
      pv.setFloat64(28, rMaxY, true);
      pv.setInt32(36, partOffsets.length, true);
      pv.setInt32(40, flatPts.length, true);
      let cursor = 44;
      for (const po of partOffsets) {
        pv.setInt32(cursor, po, true);
        cursor += 4;
      }
      for (const [x, y] of flatPts) {
        pv.setFloat64(cursor, x, true);
        pv.setFloat64(cursor + 8, y, true);
        cursor += 16;
      }
      recordPayloads.push(payload);
    }
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 0;
    maxY = 0;
  }

  const shpTotalBytes = 100 + recordPayloads.reduce((s, p) => s + 8 + p.length, 0);
  const shxTotalBytes = 100 + recordPayloads.length * 8;
  const shp = new Uint8Array(shpTotalBytes);
  const shx = new Uint8Array(shxTotalBytes);
  const shpV = new DataView(shp.buffer);
  const shxV = new DataView(shx.buffer);

  const writeHeader = (v: DataView, fileLengthBytes: number) => {
    v.setInt32(0, 9994, false); // big-endian file code
    v.setInt32(24, fileLengthBytes / 2, false); // 16-bit words
    v.setInt32(28, 1000, true); // version
    v.setInt32(32, shapeType, true);
    v.setFloat64(36, minX, true);
    v.setFloat64(44, minY, true);
    v.setFloat64(52, maxX, true);
    v.setFloat64(60, maxY, true);
  };
  writeHeader(shpV, shpTotalBytes);
  writeHeader(shxV, shxTotalBytes);

  let shpCursor = 100;
  let shxCursor = 100;
  recordPayloads.forEach((payload, i) => {
    const contentWords = payload.length / 2;
    shxV.setInt32(shxCursor, shpCursor / 2, false);
    shxV.setInt32(shxCursor + 4, contentWords, false);
    shxCursor += 8;

    shpV.setInt32(shpCursor, i + 1, false);
    shpV.setInt32(shpCursor + 4, contentWords, false);
    shp.set(payload, shpCursor + 8);
    shpCursor += 8 + payload.length;
  });

  const dbf = buildDbfBuffer(items.map((it) => it.props));
  return { shp, shx, dbf };
}

export function buildShapefileZipBlob(name: string, fc: GeoJSON.FeatureCollection): Blob {
  const base = sanitizeBaseName(name);
  const points: Array<{ parts: number[][][]; props: Record<string, any> }> = [];
  const lines: Array<{ parts: number[][][]; props: Record<string, any> }> = [];
  const polygons: Array<{ parts: number[][][]; props: Record<string, any> }> = [];

  const pushGeom = (geom: GeoJSON.Geometry | null | undefined, props: Record<string, any>) => {
    if (!geom) return;
    if (geom.type === 'Point') {
      points.push({ parts: [[geom.coordinates]], props });
    } else if (geom.type === 'MultiPoint') {
      for (const c of geom.coordinates) points.push({ parts: [[c]], props });
    } else if (geom.type === 'LineString') {
      lines.push({ parts: [geom.coordinates], props });
    } else if (geom.type === 'MultiLineString') {
      lines.push({ parts: geom.coordinates, props });
    } else if (geom.type === 'Polygon') {
      const rings = geom.coordinates.map((r, idx) => ensureClosedRing(r, idx === 0));
      polygons.push({ parts: rings, props });
    } else if (geom.type === 'MultiPolygon') {
      const allRings: number[][][] = [];
      for (const poly of geom.coordinates) {
        poly.forEach((r, idx) => allRings.push(ensureClosedRing(r, idx === 0)));
      }
      polygons.push({ parts: allRings, props });
    } else if (geom.type === 'GeometryCollection') {
      for (const g of geom.geometries) pushGeom(g, props);
    }
  };

  for (const f of fc.features || []) {
    pushGeom(f?.geometry, (f?.properties || {}) as Record<string, any>);
  }

  const groups: Array<{ suffix: string; type: 1 | 3 | 5; items: typeof points }> = [];
  if (polygons.length > 0) groups.push({ suffix: '', type: 5, items: polygons });
  if (lines.length > 0) groups.push({ suffix: polygons.length > 0 ? '_lignes' : '', type: 3, items: lines });
  if (points.length > 0) groups.push({ suffix: polygons.length + lines.length > 0 ? '_points' : '', type: 1, items: points });

  const prjBytes = UTF8_ENCODER.encode(WGS84_PRJ);
  const cpgBytes = UTF8_ENCODER.encode('UTF-8');
  const entries: Array<{ name: string; data: Uint8Array }> = [];

  for (const g of groups) {
    const fileStem = `${base}${g.suffix}`;
    const built = buildShapefileGroup(g.type, g.items);
    entries.push(
      { name: `${fileStem}.shp`, data: built.shp },
      { name: `${fileStem}.shx`, data: built.shx },
      { name: `${fileStem}.dbf`, data: built.dbf },
      { name: `${fileStem}.prj`, data: prjBytes },
      { name: `${fileStem}.cpg`, data: cpgBytes }
    );
  }

  const zipBytes = buildStoreZip(entries);
  return new Blob([zipBytes.buffer as ArrayBuffer], { type: 'application/zip' });
}

export async function saveSigLayerToDisk(
  fileName: string,
  format: SigExportFormat,
  fc: GeoJSON.FeatureCollection
): Promise<{ saved: boolean; suggestedName: string }> {
  const stem = sanitizeBaseName(fileName);
  let blob: Blob;
  let ext: string;
  let mime: string;
  let desc: string;

  if (format === 'shp') {
    blob = buildShapefileZipBlob(stem, fc);
    ext = '.zip';
    mime = 'application/zip';
    desc = 'Archive Shapefile ESRI (.zip)';
  } else if (format === 'kml') {
    blob = new Blob([buildKmlString(fileName || stem, fc)], { type: 'application/vnd.google-earth.kml+xml;charset=utf-8' });
    ext = '.kml';
    mime = 'application/vnd.google-earth.kml+xml';
    desc = 'Google Earth KML (.kml)';
  } else if (format === 'csv') {
    blob = new Blob([buildCsvString(fc)], { type: 'text/csv;charset=utf-8' });
    ext = '.csv';
    mime = 'text/csv';
    desc = 'Tableau CSV avec WKT (.csv)';
  } else {
    blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json;charset=utf-8' });
    ext = '.geojson';
    mime = 'application/geo+json';
    desc = 'GeoJSON (.geojson)';
  }

  const suggestedName = `${stem}${ext}`;

  // File System Access API (Chrome / Edge / Desktop Electron) pour choisir l'emplacement exact
  const picker = (window as any)?.showSaveFilePicker;
  if (typeof picker === 'function') {
    try {
      const handle = await picker({
        suggestedName,
        types: [{ description: desc, accept: { [mime]: [ext] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return { saved: true, suggestedName: handle.name || suggestedName };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { saved: false, suggestedName };
      }
      // Repli vers téléchargement classique si l'API est bloquée
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
  return { saved: true, suggestedName };
}
