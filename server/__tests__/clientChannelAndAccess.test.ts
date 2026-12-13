import { describe, expect, it } from '@jest/globals';
import {
  detectClientChannelFromHeaders,
  getChannelBlockedMessage,
} from '../lib/clientChannel.js';

describe('clientChannel — détection fiable et anti-usurpation', () => {
  it('classe un navigateur web classique en canal web sans alerte', () => {
    const res = detectClientChannelFromHeaders({
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'sec-ch-ua': '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
      'sec-ch-ua-mobile': '?0',
      origin: 'https://syscodi.org',
    });
    expect(res).toEqual({
      channel: 'web',
      source: 'web_default',
      suspiciousSpoof: false,
    });
  });

  it('reconnaît une APK ChasseAPK (Capacitor Android/iOS) déjà déployée', () => {
    const res = detectClientChannelFromHeaders({
      'user-agent':
        'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/128.0.0.0 Mobile Safari/537.36 ChasseAPK',
      origin: 'https://localhost',
      'sec-ch-ua': '"Android WebView";v="128", "Chromium";v="128"',
      'sec-ch-ua-mobile': '?1',
    });
    expect(res.channel).toBe('apk');
    expect(res.source).toBe('apk_ua');
    expect(res.suspiciousSpoof).toBe(false);
  });

  it('reconnaît une APK AlerteAPK (y compris builds legacy sans origine localhost)', () => {
    const res = detectClientChannelFromHeaders({
      'user-agent':
        'Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36 AlerteAPK',
      origin: 'https://syscodi.org',
    });
    expect(res.channel).toBe('apk');
    expect(res.source).toBe('apk_ua');
    expect(res.suspiciousSpoof).toBe(false);
  });

  it('reconnaît immédiatement les logiciels Electron déjà installés (User-Agent Electron/<ver>)', () => {
    const res = detectClientChannelFromHeaders({
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) sn-chasse-desktop/1.0.0 Chrome/134.0.0.0 Electron/45.6.1 Safari/537.36',
      'sec-ch-ua': '"Chromium";v="134", "Not:A-Brand";v="24"',
      'sec-ch-ua-mobile': '?0',
      origin: 'https://syscodi.org',
    });
    expect(res.channel).toBe('desktop');
    expect(res.source).toBe('desktop_ua');
    expect(res.suspiciousSpoof).toBe(false);
  });

  it('détecte et bloque un navigateur Chrome/Edge qui usurpe Electron/ dans son User-Agent', () => {
    const res = detectClientChannelFromHeaders({
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Electron/45.6.1 Safari/537.36',
      'sec-ch-ua': '"Google Chrome";v="131", "Chromium";v="131"',
      'sec-ch-ua-mobile': '?0',
      origin: 'https://syscodi.org',
    });
    expect(res.channel).toBe('web');
    expect(res.suspiciousSpoof).toBe(true);
    expect(res.spoofReason).toBe('desktop_ua_with_browser_client_hints');
  });

  it('détecte et bloque un navigateur Chrome qui usurpe ChasseAPK sur https://syscodi.org', () => {
    const res = detectClientChannelFromHeaders({
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0 Safari/537.36 ChasseAPK',
      'sec-ch-ua': '"Google Chrome";v="131", "Chromium";v="131"',
      'sec-ch-ua-mobile': '?0',
      origin: 'https://syscodi.org',
    });
    expect(res.channel).toBe('web');
    expect(res.suspiciousSpoof).toBe(true);
    expect(res.spoofReason).toBe('apk_ua_with_browser_client_hints');
  });

  it('ignore un en-tête X-Client-Channel non vérifié envoyé par un navigateur classique', () => {
    const res = detectClientChannelFromHeaders({
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Firefox/132.0',
      'x-client-channel': 'desktop',
      origin: 'https://syscodi.org',
    });
    expect(res.channel).toBe('web');
    expect(res.suspiciousSpoof).toBe(true);
    expect(res.spoofReason).toBe('unverified_channel_header_desktop');
  });

  it('fournit des messages de blocage français clairs pour chaque canal', () => {
    expect(getChannelBlockedMessage('web')).toContain('navigateur web');
    expect(getChannelBlockedMessage('desktop')).toContain('logiciel de bureau');
    expect(getChannelBlockedMessage('apk')).toContain('application mobile');
  });
});
