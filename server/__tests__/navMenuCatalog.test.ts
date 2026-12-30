import {
  findNavPageKeyForPath,
  type NavMenuRuleRecord,
  parseDeviceSummary,
  resolveEffectiveNavPageEnabled,
  resolveEffectiveNavPageState,
  resolveUserNavRoleKey,
} from '../../shared/navMenuCatalog.js';

describe('Navigation Menu Visibility Catalog & Device Parser', () => {
  test('1. Priorité des règles : surcharge USER > règle ROLE > défaut actif (true) et verrouillage (false)', () => {
    const rules: NavMenuRuleRecord[] = [
      { id: 1, targetType: 'ROLE', targetRole: 'agent', targetUserId: null, pageKey: 'taxes', isEnabled: false, isLocked: false },
      { id: 2, targetType: 'USER', targetRole: null, targetUserId: 42, pageKey: 'taxes', isEnabled: true, isLocked: true },
      { id: 3, targetType: 'USER', targetRole: null, targetUserId: 42, pageKey: 'map', isEnabled: false, isLocked: false },
      { id: 4, targetType: 'ROLE', targetRole: 'hunter', targetUserId: null, pageKey: 'apk-declare-plus', isEnabled: true, isLocked: true },
    ];

    // Agent standard (userId 10) hérite du rôle -> taxes désactivé, map actif par défaut
    expect(resolveEffectiveNavPageEnabled(rules, 'agent', 10, 'taxes')).toEqual({
      enabled: false,
      source: 'role',
    });
    expect(resolveEffectiveNavPageEnabled(rules, 'agent', 10, 'map')).toEqual({
      enabled: true,
      source: 'default',
    });

    // Agent spécifique (userId 42) : surcharge individuelle prioritaire sur le rôle (visible + verrouillé)
    expect(resolveEffectiveNavPageState(rules, 'agent', 42, 'taxes')).toEqual({
      enabled: true,
      locked: true,
      source: 'user',
    });
    expect(resolveEffectiveNavPageState(rules, 'hunter', 77, 'apk-declare-plus')).toEqual({
      enabled: true,
      locked: true,
      source: 'role',
    });
    expect(resolveEffectiveNavPageEnabled(rules, 'agent', 42, 'map')).toEqual({
      enabled: false,
      source: 'user',
    });
  });

  test('2. Résout correctement les clés de pages depuis les chemins URL et les rôles utilisateur', () => {
    expect(findNavPageKeyForPath('/taxes')).toBe('taxes');
    expect(findNavPageKeyForPath('/permits/123')).toBe('permits');
    expect(findNavPageKeyForPath('/sector-permits')).toBe('permits');
    expect(findNavPageKeyForPath('/permit-requests-reception')).toBe('permit-requests');
    expect(findNavPageKeyForPath('/sector-requests')).toBe('permit-requests');
    expect(findNavPageKeyForPath('/permit-request')).toBe('permit-requests');
    expect(findNavPageKeyForPath('/hunter/permits')).toBe('permits');
    expect(findNavPageKeyForPath('/hunter/documents')).toBe('hunter-documents');
    expect(findNavPageKeyForPath('/hunting-reports?new=true')).toBe('apk-declare-plus');
    expect(findNavPageKeyForPath('/guide/hunters')).toBe('hunters');
    expect(findNavPageKeyForPath('/guide/declarations')).toBe('guide-declarations');
    expect(findNavPageKeyForPath('/regional')).toBe('dashboard');
    expect(findNavPageKeyForPath('/regional-sms')).toBe('messaging');
    expect(findNavPageKeyForPath('/sous-secteur/sms')).toBe('messaging');
    expect(findNavPageKeyForPath('/sous-secteur')).toBe('dashboard');
    expect(findNavPageKeyForPath('/messages?domaine=1')).toBe('messaging');
    expect(findNavPageKeyForPath('/profile')).toBe('profile');
    expect(findNavPageKeyForPath('/superadmin/database')).toBeNull();

    expect(resolveUserNavRoleKey({ role: 'admin' })).toBe('admin');
    expect(resolveUserNavRoleKey({ role: 'brigade' })).toBe('sub-agent');
    expect(resolveUserNavRoleKey({ role: 'agent', isKpiObserver: true })).toBe('kpi-observer');
  });

  test('3. Formate proprement le support / appareil utilisé depuis User-Agent', () => {
    expect(parseDeviceSummary('Mozilla/5.0 ChasseAPK/1.2 Android')).toBe('APK Android (Chasse)');
    expect(parseDeviceSummary('Mozilla/5.0 AlerteAPK/1.0 Android')).toBe('APK Android (Alerte)');
    expect(parseDeviceSummary('Mozilla/5.0 (Windows NT 10.0) Electron/45.6 SYSCODI-Desktop')).toBe(
      'Logiciel Desktop (Windows)',
    );
    expect(
      parseDeviceSummary(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      ),
    ).toBe('Web · Chrome (Windows)');
    expect(
      parseDeviceSummary(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1',
      ),
    ).toBe('Web · Safari (iPhone)');
    expect(parseDeviceSummary('')).toBe('Non renseigné');
  });
});
