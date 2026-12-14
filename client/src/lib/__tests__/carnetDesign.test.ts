import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CARNET_MODEL,
  cloneCarnetModel,
  resolveCarnetDesign,
  sanitizeCarnetDesignConfig,
  type CarnetDesignConfig,
} from '../../../../shared/carnetDesign';

describe('carnetDesign resolver & sanitizer', () => {
  const buildConfig = (): CarnetDesignConfig => {
    const def = cloneCarnetModel(DEFAULT_CARNET_MODEL);
    const touriste = {
      ...cloneCarnetModel(DEFAULT_CARNET_MODEL),
      id: 'touriste',
      name: 'Carnet Touriste',
      isDefault: false,
      enabled: true,
      coverFrom: '#0f294a',
      targets: { permitGenres: ['touriste'], permitGroups: [], permitCategoryKeys: [], applyToGuides: false, userIds: [] },
    };
    const grandeChasse = {
      ...cloneCarnetModel(DEFAULT_CARNET_MODEL),
      id: 'grande-chasse',
      name: 'Carnet Grande Chasse',
      isDefault: false,
      enabled: true,
      coverFrom: '#7c2d12',
      targets: { permitGenres: [], permitGroups: ['grande-chasse'], permitCategoryKeys: [], applyToGuides: false, userIds: [] },
    };
    const gibierEau = {
      ...cloneCarnetModel(DEFAULT_CARNET_MODEL),
      id: 'gibier-eau',
      name: "Carnet Gibier d'eau",
      isDefault: false,
      enabled: true,
      coverFrom: '#134e4a',
      targets: { permitGenres: [], permitGroups: ['gibier-eau'], permitCategoryKeys: [], applyToGuides: false, userIds: [] },
    };
    const touristeGibierEauCombo = {
      ...cloneCarnetModel(DEFAULT_CARNET_MODEL),
      id: 'touriste-gibier-eau',
      name: "Touriste Gibier d'eau",
      isDefault: false,
      enabled: true,
      coverFrom: '#1e3a8a',
      targets: { permitGenres: ['touriste'], permitGroups: ['gibier-eau'], permitCategoryKeys: [], applyToGuides: false, userIds: [] },
    };
    const grandeTouriste = {
      ...cloneCarnetModel(DEFAULT_CARNET_MODEL),
      id: 'grande-touriste',
      name: 'Grande Chasse Touriste',
      isDefault: false,
      enabled: true,
      coverFrom: '#4c0519',
      targets: {
        permitGenres: [],
        permitGroups: [],
        permitCategoryKeys: ['touriste-grande'],
        applyToGuides: false,
        userIds: [],
      },
    };
    const guides = {
      ...cloneCarnetModel(DEFAULT_CARNET_MODEL),
      id: 'guides',
      name: 'Carnet Guides',
      isDefault: false,
      enabled: true,
      coverFrom: '#0f172a',
      targets: { permitGenres: [], permitGroups: [], permitCategoryKeys: [], applyToGuides: true, userIds: [] },
    };
    const vipUser = {
      ...cloneCarnetModel(DEFAULT_CARNET_MODEL),
      id: 'vip-42',
      name: 'VIP 42',
      isDefault: false,
      enabled: true,
      coverFrom: '#5c2d0c',
      targets: { permitGenres: [], permitGroups: [], permitCategoryKeys: [], applyToGuides: false, userIds: [42] },
    };
    return sanitizeCarnetDesignConfig({
      models: [def, touriste, grandeChasse, gibierEau, touristeGibierEauCombo, grandeTouriste, guides, vipUser],
    });
  };

  it('respecte la cascade : utilisateur > guide > catégorie exacte > combo genre+groupe > groupe > genre > défaut', () => {
    const cfg = buildConfig();

    expect(
      resolveCarnetDesign(cfg, { userId: 42, isGuide: true, permitCategoryKeys: ['touriste-grande'] }).id
    ).toBe('vip-42');

    expect(resolveCarnetDesign(cfg, { userId: 99, isGuide: true }).id).toBe('guides');

    expect(
      resolveCarnetDesign(cfg, { userId: 99, isGuide: false, permitCategoryKeys: ['touriste-grande'] }).id
    ).toBe('grande-touriste');

    expect(
      resolveCarnetDesign(cfg, { userId: 99, isGuide: false, permitCategoryKeys: ['touriste-gibier-eau'] }).id
    ).toBe('touriste-gibier-eau');

    expect(
      resolveCarnetDesign(cfg, { userId: 99, isGuide: false, permitCategoryKeys: ['resident-grande'] }).id
    ).toBe('grande-chasse');

    expect(
      resolveCarnetDesign(cfg, { userId: 99, isGuide: false, permitCategoryKeys: ['resident-gibier-eau'] }).id
    ).toBe('gibier-eau');

    expect(
      resolveCarnetDesign(cfg, { userId: 99, isGuide: false, permitCategoryKeys: ['touriste-petite'] }).id
    ).toBe('touriste');

    expect(
      resolveCarnetDesign(cfg, { userId: 99, isGuide: false, permitGenres: ['Touristique'] }).id
    ).toBe('touriste');

    expect(
      resolveCarnetDesign(cfg, { userId: 99, isGuide: false, permitCategoryKeys: ['resident-petite'] }).id
    ).toBe('default');
  });

  it('ignore un modèle désactivé et nettoie les valeurs invalides', () => {
    const cfg = buildConfig();
    cfg.models = cfg.models.map((m) => (m.id === 'touriste' ? { ...m, enabled: false } : m));
    expect(resolveCarnetDesign(cfg, { userId: 10, permitCategoryKeys: ['touriste-petite'] }).id).toBe('default');

    const sanitized = sanitizeCarnetDesignConfig({
      models: [
        {
          id: 'default',
          isDefault: true,
          coverFrom: 'javascript:alert(1)',
          logoDataUrl: 'data:text/html;base64,PHNjcmlwdD4=',
        },
      ],
    });
    expect(sanitized.models[0].coverFrom).toBe(DEFAULT_CARNET_MODEL.coverFrom);
    expect(sanitized.models[0].logoDataUrl).toBeNull();
  });
});
