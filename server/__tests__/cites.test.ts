import {
  buildCitesEpixXml,
  clampValidUntil,
  computeCitesSeal,
  computeDefaultValidUntil,
  verifyCitesSeal,
} from '../lib/citesBootstrap.js';
import { validateCitesComplianceRules } from '../../shared/cites.js';

describe('e-CITES Sénégal - Sécurité & Règles Rés. Conf. 12.3 (Rév. CoP19)', () => {
  const baseDate = new Date('2026-01-15T10:00:00.000Z');

  test('plafonne la validité (Case 2) à 6 mois pour Export/Réexport et 12 mois pour Import', () => {
    expect(computeDefaultValidUntil('EXPORT', baseDate)).toBe('2026-07-15');
    expect(computeDefaultValidUntil('REEXPORT', baseDate)).toBe('2026-07-15');
    expect(computeDefaultValidUntil('IMPORT', baseDate)).toBe('2027-01-15');

    // Une date demandée au-delà de 6 mois pour un export est ramenée au plafond réglementaire
    expect(clampValidUntil('EXPORT', '2027-01-01', baseDate)).toBe('2026-07-15');
    // Une date plus courte reste respectée
    expect(clampValidUntil('EXPORT', '2026-04-01', baseDate)).toBe('2026-04-01');
  });

  test('scelle cryptographiquement le permis délivré (Case 13) et détecte toute falsification', () => {
    const items = [
      {
        block_label: 'A',
        scientific_name: 'Poicephalus senegalus',
        common_name: 'Youyou du Sénégal',
        description: 'Spécimens vivants bagués',
        appendix: 'II',
        source_code: 'W',
        quantity_authorized: 10,
        unit: 'spécimens',
        origin_country: 'Sénégal',
        quantity_endorsed: null as number | null,
      },
    ];

    const permit: Record<string, any> = {
      permit_number: 'SN-2026-EXP-00001',
      permit_type: 'EXPORT',
      other_permit_type: null,
      valid_until: '2026-07-15',
      importer_name: 'Parc Ornithologique Europe',
      importer_country: 'France',
      exporter_name: 'Faune Export Sénégal',
      exporter_country: 'Sénégal',
      purpose_code: 'T',
      security_stamp_number: 'SN-TS-2026-00001',
      signatory_name_snapshot: 'Colonel Directeur DEFCCS',
      signatory_title_snapshot: 'Directeur DEFCCS',
      issued_at: new Date('2026-01-15T12:00:00.000Z'),
    };

    const issuedSeal = computeCitesSeal(permit, items, false);
    permit.document_hash = issuedSeal.hash;
    permit.signature_hmac = issuedSeal.hmac;

    const checkValid = verifyCitesSeal(permit, items);
    expect(checkValid.issuedIntegrityValid).toBe(true);
    expect(checkValid.endorsedIntegrityValid).toBeNull();

    // Falsification d'une quantité autorisée -> sceau immédiatement invalidé
    const tamperedItems = [{ ...items[0], quantity_authorized: 99 }];
    expect(verifyCitesSeal(permit, tamperedItems).issuedIntegrityValid).toBe(false);

    // Imputation frontalière AIBD (Case 14 & 15) -> double scellement vérifié
    const endorsedItems = [{ ...items[0], quantity_endorsed: 8 }];
    permit.endorsed_at = new Date('2026-02-01T18:30:00.000Z');
    permit.endorsed_by_name = 'Agent DEFCCS AIBD';
    permit.border_post_name_snapshot = 'Aéroport International Blaise Diagne (AIBD) - Poste DEFCCS';
    permit.bill_of_lading_number = 'LTA-057-12345678';

    const postSeal = computeCitesSeal(permit, endorsedItems, true);
    permit.post_endorsement_hash = postSeal.hash;
    permit.post_endorsement_hmac = postSeal.hmac;

    const checkEndorsed = verifyCitesSeal(permit, endorsedItems);
    expect(checkEndorsed.issuedIntegrityValid).toBe(true);
    expect(checkEndorsed.endorsedIntegrityValid).toBe(true);

    // Falsification de la quantité imputée en Case 14 -> sceau post-imputation invalidé
    const tamperedEndorsed = [{ ...endorsedItems[0], quantity_endorsed: 10 }];
    expect(verifyCitesSeal(permit, tamperedEndorsed).endorsedIntegrityValid).toBe(false);
  });

  test('applique les règles réglementaires CITES (Source U, Réexportation Case 12, Type Autre)', () => {
    const errOther = validateCitesComplianceRules({
      permitType: 'OTHER',
      otherPermitType: '',
      items: [{ blockLabel: 'A', scientificName: 'Python regius', sourceCode: 'W' }],
    });
    expect(errOther.length).toBeGreaterThan(0);

    const errSourceU = validateCitesComplianceRules({
      permitType: 'EXPORT',
      specialConditions: '',
      items: [{ blockLabel: 'A', scientificName: 'Python regius', sourceCode: 'U' }],
    });
    expect(errSourceU.some((e) => e.includes('Case 5'))).toBe(true);

    const errReexport = validateCitesComplianceRules({
      permitType: 'REEXPORT',
      items: [{ blockLabel: 'A', scientificName: 'Pterocarpus erinaceus', sourceCode: 'W', originCountry: '' }],
    });
    expect(errReexport.some((e) => e.includes('Case 12'))).toBe(true);

    const ok = validateCitesComplianceRules({
      permitType: 'REEXPORT',
      specialConditions: 'Origine documentée par permis antérieur',
      items: [{ blockLabel: 'A', scientificName: 'Pterocarpus erinaceus', sourceCode: 'U', originCountry: 'Mali' }],
    });
    expect(ok).toEqual([]);
  });

  test('autorise la création demandeur sans taxonomie mais bloque la signature sans identification DEFCCS', () => {
    const draftOk = validateCitesComplianceRules({
      permitType: 'EXPORT',
      requireTaxonomy: false,
      items: [{ blockLabel: 'A', declaredLabel: 'Oiseau vert bagué', scientificName: null, commonName: null, appendix: null, sourceCode: null }],
    });
    expect(draftOk).toEqual([]);

    const reexportWithoutOrigin = validateCitesComplianceRules({
      permitType: 'REEXPORT',
      requireTaxonomy: false,
      items: [{ blockLabel: 'A', declaredLabel: 'Bois sculpté', originCountry: '' }],
    });
    expect(reexportWithoutOrigin.some((e) => e.includes('Case 12') && e.includes('Bois sculpté'))).toBe(true);

    const signBlocked = validateCitesComplianceRules({
      permitType: 'EXPORT',
      requireTaxonomy: true,
      items: [{ blockLabel: 'A', declaredLabel: 'Oiseau vert bagué', scientificName: null, commonName: null, appendix: null, sourceCode: null }],
    });
    expect(signBlocked.length).toBe(3);
    expect(signBlocked.some((e) => e.includes('Cases 7/8'))).toBe(true);
    expect(signBlocked.some((e) => e.includes('Annexe CITES'))).toBe(true);
    expect(signBlocked.some((e) => e.includes('code source'))).toBe(true);

    const signOk = validateCitesComplianceRules({
      permitType: 'EXPORT',
      requireTaxonomy: true,
      items: [{ blockLabel: 'A', scientificName: 'Poicephalus senegalus', commonName: 'Youyou du Sénégal', appendix: 'II', sourceCode: 'W' }],
    });
    expect(signOk).toEqual([]);
  });

  test('génère un flux XML EPIX valide et échappé correctement', () => {
    const xml = buildCitesEpixXml(
      {
        permit_number: 'SN-2026-EXP-00001',
        request_number: 'DEM-CITES-2026-00001',
        permit_type: 'EXPORT',
        status: 'ENDORSED',
        valid_until: '2026-07-15',
        purpose_code: 'T',
        management_authority_name: 'DEFCCS & CITES',
        management_authority_address: 'Hann, Dakar',
        importer_name: 'Bio <Import> SA',
        importer_address: 'Paris',
        importer_country: 'France',
        exporter_name: 'Faune Sénégal',
        exporter_address: 'Dakar',
        exporter_country: 'Sénégal',
        border_post_name_snapshot: 'AIBD',
        bill_of_lading_number: 'LTA-057-999',
        document_hash: 'abc123',
        verification_token: 'tok-xyz',
      },
      [
        {
          block_label: 'A',
          scientific_name: 'Poicephalus senegalus',
          common_name: 'Youyou',
          description: 'Vivants',
          appendix: 'II',
          source_code: 'W',
          quantity_authorized: 5,
          quantity_endorsed: 5,
          unit: 'spécimens',
        },
      ]
    );
    expect(xml).toContain('schema="EPIX-SN-v1"');
    expect(xml).toContain('DEFCCS &amp; CITES');
    expect(xml).toContain('Bio &lt;Import&gt; SA');
    expect(xml).toContain('<BillOfLadingNumber>LTA-057-999</BillOfLadingNumber>');
    expect(xml).toContain('<QuantityEndorsed unit="spécimens">5</QuantityEndorsed>');
  });
});
