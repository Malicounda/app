#!/usr/bin/env node
/**
 * Script CLI d'enregistrement de build officiel SYSCoDi (app.asar Electron ou APK Android).
 * Calcule localement le SHA-256 d'un fichier (ou accepte --hash) puis appelle POST /api/v1/admin/builds
 * avec l'en-tête X-Deploy-Token.
 *
 * Exemples :
 *   DEPLOY_BUILD_TOKEN=xxx node scripts/register-build-hash.mjs \
 *     --file desktop-chasse/dist/win-unpacked/resources/app.asar \
 *     --client DESKTOP --channel chasse-desktop --version 1.0.5
 *
 *   DEPLOY_BUILD_TOKEN=xxx node scripts/register-build-hash.mjs \
 *     --hash <sha256-certificat-apk> \
 *     --client APK --channel cites-apk --version 1.0.0
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args[key] = next;
      i++;
    } else {
      args[key] = 'true';
    }
  }
  return args;
}

function sha256File(filePath) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Fichier introuvable : ${resolved}`);
  }
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(resolved);
  hash.update(data);
  return hash.digest('hex');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const apiBase = (args.api || process.env.SCODI_API_URL || 'https://syscodi.org').replace(/\/+$/, '');
  const deployToken = args.token || process.env.DEPLOY_BUILD_TOKEN || process.env.DEPLOY_BUILD_TOKEN_PROD || process.env.DEPLOY_BUILD_TOKEN_STAGING;
  const clientType = String(args.client || 'DESKTOP').trim().toUpperCase();
  const appChannel = String(args.channel || 'all').trim().toLowerCase();
  const versionLabel = String(args.version || '').trim();
  const notes = args.notes ? String(args.notes).trim() : undefined;

  if (!versionLabel) {
    console.error('Erreur : --version est obligatoire (ex: --version 1.0.5)');
    process.exit(1);
  }
  if (clientType !== 'APK' && clientType !== 'DESKTOP') {
    console.error("Erreur : --client doit être 'APK' ou 'DESKTOP'.");
    process.exit(1);
  }
  if (!deployToken || deployToken.trim().length < 16) {
    console.error('Erreur : variable DEPLOY_BUILD_TOKEN (ou --token) manquante ou trop courte.');
    process.exit(1);
  }

  let signatureHash = args.hash ? String(args.hash).trim().toLowerCase().replace(/^sha256:/, '').replace(/:/g, '') : '';
  if (!signatureHash && args.file) {
    signatureHash = sha256File(args.file);
    console.log(`[register-build-hash] SHA-256 calculé pour ${args.file} : ${signatureHash}`);
  }
  if (!/^[a-f0-9]{64}$/.test(signatureHash)) {
    console.error('Erreur : fournissez --file <chemin> ou --hash <sha256-64-hex>.');
    process.exit(1);
  }

  const endpoint = `${apiBase}/api/v1/admin/builds`;
  console.log(`[register-build-hash] Envoi vers ${endpoint} (${clientType} / ${appChannel} / ${versionLabel})...`);

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Deploy-Token': deployToken.trim(),
    },
    body: JSON.stringify({
      client_type: clientType,
      app_channel: appChannel,
      version_label: versionLabel,
      signature_hash: signatureHash,
      is_active: true,
      notes,
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error(`[register-build-hash] Échec HTTP ${response.status} :`, payload?.message || payload);
    process.exit(1);
  }

  console.log('[register-build-hash] Build enregistré avec succès :', payload.build);
}

main().catch((err) => {
  console.error('[register-build-hash] Erreur fatale :', err?.message || err);
  process.exit(1);
});
