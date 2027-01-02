import { eq } from 'drizzle-orm';
import { Request, Response } from 'express';
import { themeSysteme } from '../../shared/schema.js';
import { db } from '../db.js';

// GET /api/themes/active - Récupérer le thème actif
export async function getActiveTheme(req: Request, res: Response) {
  try {
    const [theme] = await db
      .select()
      .from(themeSysteme)
      .where(eq(themeSysteme.isActive, true))
      .limit(1);

    if (!theme) {
      return res.json(null);
    }
    return res.json(theme);
  } catch (e: any) {
    console.error('Erreur getActiveTheme:', e);
    return res.status(500).json({ message: e?.message || 'Erreur lors de la récupération du thème' });
  }
}

async function loadActiveThemeBranding(): Promise<Record<string, any>> {
  try {
    const [theme] = await db
      .select()
      .from(themeSysteme)
      .where(eq(themeSysteme.isActive, true))
      .limit(1);
    const cfg = (theme?.config && typeof theme.config === 'object') ? (theme.config as Record<string, any>) : {};
    return (cfg.branding && typeof cfg.branding === 'object') ? (cfg.branding as Record<string, any>) : {};
  } catch {
    return {};
  }
}

function detectImageMime(src: string): string {
  const lower = src.toLowerCase();
  if (lower.startsWith('data:image/svg') || lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.startsWith('data:image/webp') || lower.endsWith('.webp')) return 'image/webp';
  if (lower.startsWith('data:image/jpeg') || lower.startsWith('data:image/jpg') || lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.startsWith('data:image/x-icon') || lower.startsWith('data:image/vnd.microsoft.icon') || lower.endsWith('.ico')) return 'image/x-icon';
  return 'image/png';
}

// GET /api/themes/notification-icon - Sert l'icône dynamique des notifications système (Windows / PWA / Service Worker)
export async function getNotificationIcon(req: Request, res: Response) {
  try {
    const branding = await loadActiveThemeBranding();
    const rawIcon =
      (typeof branding.notificationIconUrl === 'string' && branding.notificationIconUrl.trim()) ||
      (typeof branding.browserFaviconUrl === 'string' && branding.browserFaviconUrl.trim()) ||
      '/scodi-icon-192.png';

    const dataUriMatch = rawIcon.match(/^data:(image\/[a-zA-Z0-9.+-]+)(;base64)?,(.*)$/s);
    if (dataUriMatch) {
      const mime = dataUriMatch[1].toLowerCase();
      const isBase64 = Boolean(dataUriMatch[2]);
      const payload = dataUriMatch[3] || '';
      const allowedMimes = new Set([
        'image/png',
        'image/webp',
        'image/jpeg',
        'image/svg+xml',
        'image/x-icon',
        'image/vnd.microsoft.icon',
      ]);
      if (allowedMimes.has(mime)) {
        const buffer = isBase64
          ? Buffer.from(payload, 'base64')
          : Buffer.from(decodeURIComponent(payload), 'utf8');
        res.setHeader('Content-Type', mime);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'public, max-age=300');
        return res.status(200).send(buffer);
      }
    }

    if (rawIcon.startsWith('/') && !rawIcon.includes('..') && !rawIcon.startsWith('//')) {
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.redirect(302, rawIcon);
    }

    return res.redirect(302, '/scodi-icon-192.png');
  } catch (e: any) {
    console.error('Erreur getNotificationIcon:', e);
    return res.redirect(302, '/scodi-icon-192.png');
  }
}

// GET /manifest.json - Manifeste PWA dynamique aligné sur SuperAdmin -> Thème -> Identité et Configuration
export async function getDynamicManifest(req: Request, res: Response) {
  const branding = await loadActiveThemeBranding();
  const appName =
    (typeof branding.appName === 'string' && branding.appName.trim()) || 'SYSCoDi';
  const appSubtitle =
    (typeof branding.appSubtitle === 'string' && branding.appSubtitle.trim()) ||
    'Système de Contrôle et de Digitalisation';
  const notificationAppName =
    (typeof branding.notificationAppName === 'string' && branding.notificationAppName.trim()) ||
    `${appName} - ${appSubtitle}`;

  const rawNotifIcon =
    typeof branding.notificationIconUrl === 'string' ? branding.notificationIconUrl.trim() : '';
  const hasCustomIcon =
    rawNotifIcon.length > 0 && rawNotifIcon !== '/scodi-icon-192.png';
  const customIconMime = hasCustomIcon ? detectImageMime(rawNotifIcon) : 'image/png';

  const icons = hasCustomIcon
    ? [
        {
          src: '/api/themes/notification-icon',
          sizes: '192x192',
          type: customIconMime,
          purpose: 'any',
        },
        {
          src: '/api/themes/notification-icon',
          sizes: '512x512',
          type: customIconMime,
          purpose: 'any',
        },
      ]
    : [
        {
          src: '/scodi-icon-192.png',
          sizes: '192x192',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/scodi-icon-512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/scodi-icon-512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ];

  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=60');
  return res.status(200).json({
    id: '/',
    name: notificationAppName,
    short_name: appName,
    description:
      'SYSCoDi est une initiative numérique indépendante dédiée à la conception et au développement de solutions numériques adaptées aux réalités des administrations, organisations et services opérationnels.',
    lang: 'fr-SN',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#166534',
    categories: ['productivity', 'utilities', 'business'],
    icons,
  });
}

// GET /api/themes - Lister tous les thèmes enregistrés
export async function listThemes(req: Request, res: Response) {
  try {
    const themes = await db.select().from(themeSysteme);
    return res.json(themes);
  } catch (e: any) {
    console.error('Erreur listThemes:', e);
    return res.status(500).json({ message: e?.message || 'Erreur lors de la récupération' });
  }
}

// POST /api/themes - Créer ou mettre à jour un thème (upsert par nom)
export async function saveTheme(req: Request, res: Response) {
  try {
    const { nom, config, isActive } = req.body;

    if (!nom || !config) {
      return res.status(400).json({ message: 'Les champs "nom" et "config" sont obligatoires' });
    }

    // Vérifier si un thème avec ce nom existe déjà
    const [existing] = await db
      .select()
      .from(themeSysteme)
      .where(eq(themeSysteme.nom, nom));

    // Si on active ce thème, désactiver tous les autres
    if (isActive) {
      await db
        .update(themeSysteme)
        .set({ isActive: false } as any);
    }

    let result;
    if (existing) {
      // Mettre à jour le thème existant
      [result] = await db
        .update(themeSysteme)
        .set({
          config,
          isActive: isActive ?? existing.isActive,
          updatedAt: new Date(),
        } as any)
        .where(eq(themeSysteme.id, existing.id))
        .returning();
    } else {
      // Créer un nouveau thème
      [result] = await db
        .insert(themeSysteme)
        .values({
          nom,
          config,
          isActive: isActive ?? false,
        } as any)
        .returning();
    }

    return res.json(result);
  } catch (e: any) {
    console.error('Erreur saveTheme:', e);
    return res.status(500).json({ message: e?.message || 'Erreur lors de la sauvegarde du thème' });
  }
}

// DELETE /api/themes/:id - Supprimer un thème
export async function deleteTheme(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);
    if (!id || !Number.isFinite(id)) {
      return res.status(400).json({ message: 'ID invalide' });
    }

    const [deleted] = await db
      .delete(themeSysteme)
      .where(eq(themeSysteme.id, id))
      .returning();

    if (!deleted) {
      return res.status(404).json({ message: 'Thème non trouvé' });
    }

    return res.json({ success: true, deleted });
  } catch (e: any) {
    console.error('Erreur deleteTheme:', e);
    return res.status(500).json({ message: e?.message || 'Erreur lors de la suppression' });
  }
}
