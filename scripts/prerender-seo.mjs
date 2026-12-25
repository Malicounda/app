import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'client', 'dist');
const seoDataPath = path.join(rootDir, 'client', 'src', 'data', 'seoPages.json');

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildJsonLd(siteData, page) {
  const keywordsList = Array.isArray(page.keywords) ? page.keywords : [];
  const graph = [
    {
      '@type': 'Organization',
      '@id': `${siteData.siteUrl}/#organization`,
      name: siteData.siteName,
      alternateName: ['SCODI', 'Système de Contrôle et de Digitalisation'],
      url: `${siteData.siteUrl}/`,
      logo: {
        '@type': 'ImageObject',
        url: `${siteData.siteUrl}/scodi-icon-512.png`,
      },
      knowsAbout: [
        'Gestion des ressources forestières',
        'Gestion durable et biodiversité',
        'Suivi de la chasse et lutte contre le braconnage',
        'Alertes feux de brousse et veille sanitaire (zoonoses)',
        'Circulation des produits forestiers et économie circulaire',
        'Reboisement, pépinières et co-conservation',
      ],
      description:
        "SYSCoDi est une initiative numérique dédiée à la conception et au développement de solutions numériques adaptées aux réalités des administrations, des organisations et des services opérationnels.",
    },
    {
      '@type': 'WebSite',
      '@id': `${siteData.siteUrl}/#website`,
      url: `${siteData.siteUrl}/`,
      name: siteData.siteFullName,
      alternateName: 'SCODI',
      inLanguage: 'fr-SN',
      publisher: { '@id': `${siteData.siteUrl}/#organization` },
    },
    {
      '@type': 'WebPage',
      '@id': `${page.canonical}#webpage`,
      url: page.canonical,
      name: page.title,
      description: page.description,
      ...(keywordsList.length > 0 ? { keywords: keywordsList.join(', ') } : {}),
      inLanguage: 'fr-SN',
      isPartOf: { '@id': `${siteData.siteUrl}/#website` },
      about: { '@id': `${siteData.siteUrl}/#organization` },
    },
  ];

  if (page.path === '/') {
    graph.push({
      '@type': 'WebApplication',
      '@id': `${siteData.siteUrl}/#webapp`,
      name: 'SYSCoDi',
      url: `${siteData.siteUrl}/`,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web, Android, iOS',
      inLanguage: 'fr-SN',
      creator: { '@id': `${siteData.siteUrl}/#organization` },
      description:
        "Plateforme numérique modulaire conçue pour le suivi opérationnel de terrain : gestion de la chasse et système d'alerte.",
    });
  }

  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 2);
}

function buildStaticBody(siteData, page) {
  const navItems = [
    { href: '/', label: 'Accueil' },
  ];

  const navHtml = navItems
    .map(
      (item) =>
        `<a href="${item.href}" style="color:#065f46;text-decoration:none;font-weight:600;margin-right:16px;">${escapeHtml(item.label)}</a>`
    )
    .join('');

  const sectionsHtml = (page.sections || [])
    .map((sec) => {
      const pHtml = (sec.paragraphs || [])
        .map((p) => `<p style="color:#334155;line-height:1.7;margin:0 0 12px;">${escapeHtml(p)}</p>`)
        .join('');
      return `<section style="background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;margin-bottom:20px;"><h2 style="color:#0f172a;font-size:1.35rem;margin:0 0 12px;">${escapeHtml(sec.heading)}</h2>${pHtml}</section>`;
    })
    .join('');

  return `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;min-height:100vh;">
  <header style="background:#ffffff;border-bottom:1px solid #e2e8f0;padding:16px 24px;">
    <div style="max-width:1100px;margin:0 auto;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;">
      <a href="/" style="font-weight:800;font-size:1.15rem;color:#064e3b;text-decoration:none;">SYSCoDi - Système de Contrôle et de Digitalisation</a>
      <nav aria-label="Navigation principale">${navHtml}</nav>
    </div>
  </header>
  <main style="max-width:1100px;margin:0 auto;padding:36px 24px;">
    <p style="font-size:0.85rem;font-weight:700;text-transform:uppercase;color:#047857;letter-spacing:0.05em;margin:0 0 8px;">${escapeHtml(page.kicker)}</p>
    <h1 style="font-size:2.2rem;line-height:1.2;color:#0f172a;margin:0 0 16px;">${escapeHtml(page.h1)}</h1>
    <p style="font-size:1.125rem;line-height:1.65;color:#334155;max-width:820px;margin:0 0 28px;">${escapeHtml(page.lead)}</p>
    ${sectionsHtml}
  </main>
  <footer style="background:#0f172a;color:#cbd5e1;padding:24px;">
    <div style="max-width:1100px;margin:0 auto;font-size:0.875rem;line-height:1.6;">
      <p style="margin:0;"><a href="mailto:contact@syscodi.org" style="color:#fff;font-weight:700;text-decoration:none;">contact@syscodi.org</a></p>
      <p style="margin:6px 0 0;color:#94a3b8;font-size:0.75rem;">© 2024 SYSCoDi - Système de Contrôle et de Digitalisation - Soutenu activement par Lieutenant-Colonel Elhadji Malick JOHN et Lieutenant-Colonel Daniel MANGA.</p>
    </div>
  </footer>
</div>`;
}

function replaceMetaAndHead(baseHtml, siteData, page) {
  let html = baseHtml;
  const t = escapeHtml(page.title);
  const d = escapeHtml(page.description);
  const c = escapeHtml(page.canonical);
  const img = escapeHtml(siteData.ogImage);

  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${t}</title>`);
  html = html.replace(/<meta\s+name="description"\s+content="[^"]*">/i, `<meta name="description" content="${d}">`);
  html = html.replace(/<meta\s+name="robots"\s+content="[^"]*">/i, `<meta name="robots" content="index, follow, max-image-preview:large">`);
  html = html.replace(/<link\s+rel="canonical"\s+href="[^"]*">/i, `<link rel="canonical" href="${c}">`);
  html = html.replace(/<link\s+rel="alternate"\s+hreflang="fr-SN"\s+href="[^"]*">/i, `<link rel="alternate" hreflang="fr-SN" href="${c}">`);
  html = html.replace(/<link\s+rel="alternate"\s+hreflang="x-default"\s+href="[^"]*">/i, `<link rel="alternate" hreflang="x-default" href="${c}">`);
  html = html.replace(/<meta\s+property="og:url"\s+content="[^"]*">/i, `<meta property="og:url" content="${c}">`);
  html = html.replace(/<meta\s+property="og:title"\s+content="[^"]*">/i, `<meta property="og:title" content="${t}">`);
  html = html.replace(/<meta\s+property="og:description"\s+content="[^"]*">/i, `<meta property="og:description" content="${d}">`);
  html = html.replace(/<meta\s+property="og:image"\s+content="[^"]*">/i, `<meta property="og:image" content="${img}">`);
  html = html.replace(/<meta\s+name="twitter:title"\s+content="[^"]*">/i, `<meta name="twitter:title" content="${t}">`);
  html = html.replace(/<meta\s+name="twitter:description"\s+content="[^"]*">/i, `<meta name="twitter:description" content="${d}">`);
  html = html.replace(
    /<script\s+type="application\/ld\+json">[\s\S]*?<\/script>/i,
    `<script type="application/ld+json">\n${buildJsonLd(siteData, page)}\n  </script>`
  );
  html = html.replace(
    /<div\s+id="root">[\s\S]*?<\/div>\s*(?=\n?\s*<!--|\n?\s*<script|\n?\s*<\/body>)/i,
    page.path === '/' ? `<div id="root"></div>\n` : `<div id="root">${buildStaticBody(siteData, page)}</div>\n`
  );
  return html;
}

function buildNoIndexSpaShell(baseHtml) {
  let html = baseHtml;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>Espace sécurisé - SYSCoDi</title>`);
  html = html.replace(
    /<meta\s+name="description"\s+content="[^"]*">/i,
    `<meta name="description" content="Espace applicatif réservé aux utilisateurs habilités SYSCoDi.">`
  );
  html = html.replace(/<meta\s+name="robots"\s+content="[^"]*">/i, `<meta name="robots" content="noindex, nofollow">`);
  html = html.replace(/<link\s+rel="canonical"\s+href="[^"]*">\s*/i, '');
  html = html.replace(/<link\s+rel="alternate"\s+hreflang="[^"]*"\s+href="[^"]*">\s*/gi, '');
  html = html.replace(/<script\s+type="application\/ld\+json">[\s\S]*?<\/script>\s*/i, '');
  html = html.replace(
    /<div\s+id="root">[\s\S]*?<\/div>\s*(?=\n?\s*<!--|\n?\s*<script|\n?\s*<\/body>)/i,
    `<div id="root"></div>\n`
  );
  return html;
}

function precompressDist(dir) {
  const compressibleExts = new Set(['.html', '.js', '.css', '.svg', '.xml', '.txt', '.json', '.geojson']);
  let count = 0;
  function walk(cur) {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      const rel = path.relative(dir, full).replace(/\\/g, '/');
      if (rel === 'ota' || rel.startsWith('ota/')) continue;
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!compressibleExts.has(ext)) continue;
        const data = fs.readFileSync(full);
        if (data.length < 1024) continue;
        const gz = zlib.gzipSync(data, { level: 9 });
        if (gz.length < data.length) {
          fs.writeFileSync(`${full}.gz`, gz);
          count++;
        }
        if (typeof zlib.brotliCompressSync === 'function') {
          const br = zlib.brotliCompressSync(data, {
            params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
          });
          if (br.length < data.length) {
            fs.writeFileSync(`${full}.br`, br);
          }
        }
      }
    }
  }
  walk(dir);
  return count;
}

function main() {
  if (process.env.SKIP_SEO_PRERENDER === '1') {
    console.log('[SEO] SKIP_SEO_PRERENDER=1 détecté - pré-rendu Web ignoré pour build mobile.');
    return;
  }
  const indexPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error(`client/dist/index.html introuvable : ${indexPath}`);
  }

  // Garde de sécurité : bloquer tout build Web contenant encore une ancienne URL Render ou Cloudflare Pages
  const assetsDir = path.join(distDir, 'assets');
  if (fs.existsSync(assetsDir)) {
    const legacyNeedles = ['malicounda-api.onrender.com', 'eforets.pages.dev'];
    for (const entry of fs.readdirSync(assetsDir)) {
      if (!entry.endsWith('.js')) continue;
      const jsContent = fs.readFileSync(path.join(assetsDir, entry), 'utf8');
      for (const needle of legacyNeedles) {
        if (jsContent.includes(needle)) {
          throw new Error(
            `[SEO/BUILD GUARD] URL legacy interdite "${needle}" détectée dans client/dist/assets/${entry}. Vérifiez client/.env.production (VITE_API_URL=/api).`
          );
        }
      }
    }
  }
  const baseHtml = fs.readFileSync(indexPath, 'utf8');
  const siteData = JSON.parse(fs.readFileSync(seoDataPath, 'utf8'));

  // 1. Générer la coquille SPA noindex pour toutes les routes privées / login
  const spaShellHtml = buildNoIndexSpaShell(baseHtml);
  fs.writeFileSync(path.join(distDir, 'spa-app.html'), spaShellHtml, 'utf8');

  // 2. Générer un HTML pré-rendu statique complet pour chacune des 6 pages publiques canoniques
  for (const page of siteData.pages) {
    const rendered = replaceMetaAndHead(baseHtml, siteData, page);
    if (page.path === '/') {
      fs.writeFileSync(indexPath, rendered, 'utf8');
    } else {
      const slug = page.path.replace(/^\/+|\/+$/g, '');
      const targetDir = path.join(distDir, slug);
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(path.join(targetDir, 'index.html'), rendered, 'utf8');
    }
  }

  // 3. Pré-compression gzip_static pour Nginx (hors build mobile APK où SKIP_OTA_PACKAGE=1)
  let gzCount = 0;
  if (process.env.SKIP_GZIP_STATIC !== '1' && process.env.SKIP_OTA_PACKAGE !== '1') {
    gzCount = precompressDist(distDir);
  }

  console.log(
    `[SEO] ✅ Pré-rendu statique généré pour ${siteData.pages.length} pages publiques + spa-app.html (noindex) + ${gzCount} fichiers .gz.`
  );
}

main();
