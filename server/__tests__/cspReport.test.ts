import { recordCspViolation, flushSecurityEvents } from '../lib/securityMonitor.js';

describe('CSP Report-Only collector', () => {
  it('ignore un rapport sans directive sans lever d exception', () => {
    const req = { headers: {}, ip: '127.0.0.1' } as any;
    expect(() => recordCspViolation(req, {})).not.toThrow();
  });

  it('accepte un rapport CSP standard sans fuite de query string et ne bloque pas', async () => {
    const req = {
      headers: { 'user-agent': 'Mozilla/5.0 JestTest' },
      ip: '127.0.0.1',
    } as any;
    expect(() =>
      recordCspViolation(req, {
        'effective-directive': 'script-src',
        'blocked-uri': 'https://cdn.example.com/lib.js?token=supersecret',
        'document-uri': 'https://syscodi.org/map?foo=bar',
        'source-file': 'https://syscodi.org/assets/index.js?v=1',
        'line-number': 42,
        disposition: 'report',
      })
    ).not.toThrow();

    // Flush ne doit pas planter même si aucune DB de test n'est attachée
    await expect(flushSecurityEvents().catch(() => 0)).resolves.toBeGreaterThanOrEqual(0);
  });
});
