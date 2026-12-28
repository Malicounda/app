import { describe, expect, it, jest, beforeEach, afterEach } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';

const pgQueryMock = jest.fn<(...args: any[]) => Promise<any>>(async () => ({ rows: [] }));

await jest.unstable_mockModule('../db.js', () => ({
  db: { execute: jest.fn(async () => []) },
  pg: { query: pgQueryMock },
}));

const {
  encryptAiSecret,
  decryptAiSecret,
  isUnknownSpeciesName,
  speciesNamesMatch,
  analyzePhotoBufferWithAi,
} = await import('../lib/speciesAiService.js');

const { PROTECTED_CANONICAL_ROUTES } = await import('../../shared/opaqueRoutes.js');

describe('IA Espèces - Chiffrement, taxonomie, détection Inconnue et mode Hybride', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    pgQueryMock.mockReset();
    pgQueryMock.mockImplementation(async (sqlText: string) => {
      if (String(sqlText).includes('FROM especes')) {
        return {
          rows: [
            { id: 18, nom: 'Canard casqué', nom_scientifique: 'Sarkidiornis melanotos', groupe: 'gibier-eau', chassable: true },
            { id: 20, nom: "Oie d'Egypte", nom_scientifique: 'Alopochen aegyptiaca', groupe: 'gibier-eau', chassable: true },
          ],
        };
      }
      if (String(sqlText).includes('FROM ai_species_config')) {
        return {
          rows: [
            {
              id: 1,
              enabled: true,
              mode: 'hybrid',
              vision_provider: 'gemini',
              vision_model: 'gemini-2.5-flash',
              vision_base_url: '',
              vision_api_key_enc: encryptAiSecret('AIzaTestSecretKey123456'),
              bioclip_url: 'http://127.0.0.1:8091',
              auto_analyze_on_submit: true,
              auto_analyze_unknown_only: false,
              min_confidence_pct: 60,
              hybrid_escalation_pct: 75,
              daily_quota_limit: 500,
            },
          ],
        };
      }
      return { rows: [] };
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('chiffre et déchiffre proprement les clés API Vision en AES-256-GCM', () => {
    const plain = 'AIzaSy-test-scodi-species-key-9988';
    const enc = encryptAiSecret(plain);
    expect(enc).not.toContain(plain);
    expect(enc.split(':')).toHaveLength(3);
    expect(decryptAiSecret(enc)).toBe(plain);
    expect(decryptAiSecret('corrupted')).toBeNull();
  });

  it('détecte les déclarations Inconnue et rapproche correctement les noms français et scientifiques', () => {
    expect(isUnknownSpeciesName('')).toBe(true);
    expect(isUnknownSpeciesName('Inconnue')).toBe(true);
    expect(isUnknownSpeciesName('Espèce inconnue')).toBe(true);
    expect(isUnknownSpeciesName('Espèce non listée')).toBe(true);
    expect(isUnknownSpeciesName('Espèce déclarée')).toBe(true);
    expect(isUnknownSpeciesName('custom')).toBe(true);
    expect(isUnknownSpeciesName("Oie d'Egypte")).toBe(false);

    expect(speciesNamesMatch("Oie d'Egypte", "Oie d'Égypte", 'Alopochen aegyptiaca')).toBe(true);
    expect(speciesNamesMatch('Canard casqué', 'Canard casqué', 'Sarkidiornis melanotos')).toBe(true);
    expect(speciesNamesMatch('Phacochère', "Oie d'Égypte", 'Alopochen aegyptiaca')).toBe(false);
  });

  it('mode Hybride : conserve BioCLIP local sans appel cloud si confiance >= 75 % sur espèce Inconnue', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        model: 'bioclip-vit-b16',
        has_animal: true,
        primary_species_fr: "Oie d'Egypte",
        primary_scientific_name: 'Alopochen aegyptiaca',
        confidence_pct: 91,
        reasoning_fr: 'BioCLIP local OK',
        top3: [
          { species_fr: "Oie d'Egypte", scientific_name: 'Alopochen aegyptiaca', confidence_pct: 91 },
          { species_fr: 'Canard casqué', scientific_name: 'Sarkidiornis melanotos', confidence_pct: 6 },
        ],
      }),
    })) as any;
    globalThis.fetch = fetchMock;

    const result = await analyzePhotoBufferWithAi(Buffer.from('fake-webp-bytes'), 'image/webp', 'Inconnue');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.providerUsed).toBe('bioclip_local');
    expect(result.matchStatus).toBe('unknown_identified');
    expect(result.matchedEspeceId).toBe(20);
    expect(result.inCatalog).toBe(true);
    expect(result.confidencePct).toBe(91);
  });

  it('mode Hybride : escalade automatiquement vers Gemini Vision si BioCLIP doute (< 75 %)', async () => {
    const fetchMock = jest.fn(async (url: string) => {
      if (String(url).includes('127.0.0.1:8091')) {
        return {
          ok: true,
          json: async () => ({
            model: 'bioclip-vit-b16',
            has_animal: true,
            primary_species_fr: 'Canard casqué',
            primary_scientific_name: 'Sarkidiornis melanotos',
            confidence_pct: 52,
            top3: [{ species_fr: 'Canard casqué', scientific_name: 'Sarkidiornis melanotos', confidence_pct: 52 }],
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      has_animal: true,
                      primary_species_fr: 'Canard casqué',
                      primary_scientific_name: 'Sarkidiornis melanotos',
                      confidence_pct: 94,
                      reasoning_fr: 'Caroncule noire distinctive sur le bec visible.',
                      top3: [
                        { species_fr: 'Canard casqué', scientific_name: 'Sarkidiornis melanotos', confidence_pct: 94 },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      };
    }) as any;
    globalThis.fetch = fetchMock;

    const result = await analyzePhotoBufferWithAi(Buffer.from('fake-webp-bytes'), 'image/webp', 'Phacochère');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.providerUsed).toBe('hybrid:gemini');
    expect(result.matchStatus).toBe('mismatch');
    expect(result.matchedEspeceId).toBe(18);
    expect(result.confidencePct).toBe(94);
  });

  it('signale immédiatement comme photo non conforme (no_animal) lorsqu un humain ou un objet est détecté', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        model: 'ViT-B-32+hf-hub:imageomics/bioclip',
        has_animal: false,
        is_fraud_or_screen: true,
        invalid_category: 'human',
        invalid_label_fr: 'Personne / Humain (sans gibier)',
        primary_species_fr: '',
        primary_scientific_name: '',
        confidence_pct: 0,
        reasoning_fr: 'Photo non conforme signalée : Personne / Humain (sans gibier) détecté (97 %).',
        top3: [],
      }),
    })) as any;
    globalThis.fetch = fetchMock;

    const result = await analyzePhotoBufferWithAi(Buffer.from('fake-human-bytes'), 'image/webp', 'Francolin');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.matchStatus).toBe('no_animal');
    expect(result.primarySpeciesFr).toBeNull();
    expect(result.top3).toEqual([]);
    expect(result.invalidCategory).toBe('human');
    expect(result.invalidLabelFr).toContain('Humain');
  });

  it('route protégée /superadmin/ia-especes enregistrée aux 4 emplacements obligatoires', () => {
    expect(PROTECTED_CANONICAL_ROUTES).toContain('/superadmin/ia-especes');
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'client', 'src', 'App.tsx'), 'utf8');
    const sidebarSrc = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'components', 'layout', 'Sidebar.tsx'),
      'utf8'
    );
    const headerSrc = fs.readFileSync(
      path.join(process.cwd(), 'client', 'src', 'components', 'layout', 'Header.tsx'),
      'utf8'
    );
    expect(appSrc).toContain('/superadmin/ia-especes');
    expect(sidebarSrc).toContain('/superadmin/ia-especes');
    expect(headerSrc).toContain('/superadmin/ia-especes');
  });
});
