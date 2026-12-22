import { resolveClientAppIdentity } from '@shared/clientApps';

export interface ParsedDeviceInfo {
  appLabel: string | null;
  appKey: string;
  channel: 'apk' | 'desktop' | 'web';
  manufacturer: string;
  model: string;
  osName: string;
  osVersion: string;
  browserOrWebview: string;
  isMobile: boolean;
  displayLabel: string;
}

const SAMSUNG_MODEL_MAP: Array<[RegExp, string]> = [
  [/^SM-A0[3-6]/i, 'Galaxy A0x'],
  [/^SM-A1[2-6]/i, 'Galaxy A1x'],
  [/^SM-A2[2-6]/i, 'Galaxy A2x'],
  [/^SM-A3[2-6]/i, 'Galaxy A3x'],
  [/^SM-A5[2-6]/i, 'Galaxy A5x'],
  [/^SM-A7[1-3]/i, 'Galaxy A7x'],
  [/^SM-S9[0-3]/i, 'Galaxy S2x'],
  [/^SM-G9[7-9]/i, 'Galaxy S'],
  [/^SM-M[1-5]/i, 'Galaxy M'],
  [/^SM-F[7-9]/i, 'Galaxy Z'],
  [/^SM-T/i, 'Galaxy Tab'],
  [/^SM-X/i, 'Galaxy Tab'],
];

function inferManufacturerFromModel(rawModel: string): { manufacturer: string; model: string } {
  const m = rawModel.trim();
  if (!m || m === 'K') {
    return { manufacturer: 'Android', model: 'Téléphone Android' };
  }
  if (/^(SM-|SC-|GT-|SAMSUNG)/i.test(m)) {
    const alias = SAMSUNG_MODEL_MAP.find(([rx]) => rx.test(m))?.[1];
    return { manufacturer: 'Samsung', model: alias ? `${alias} (${m})` : m };
  }
  if (/^(TECNO|KD|KF|KG|KH|KI|KJ|KL|KM|LC|LD|LE|LF|LG|LI|CK|CL|CM|BG)/i.test(m) && /TECNO/i.test(m)) {
    return { manufacturer: 'Tecno', model: m.replace(/^TECNO\s*/i, '').trim() || m };
  }
  if (/^INFINIX/i.test(m) || /^X6\d{2,3}/i.test(m)) {
    return { manufacturer: 'Infinix', model: m.replace(/^Infinix\s*/i, '').trim() || m };
  }
  if (/^(ITEL|A6\d{2}|P6\d{2}|S6\d{2})/i.test(m) && /itel/i.test(m)) {
    return { manufacturer: 'itel', model: m.replace(/^itel\s*/i, '').trim() || m };
  }
  if (/^(Redmi|POCO|Mi\s|22\d{5}|23\d{5}|24\d{5}|M2[01])/i.test(m)) {
    return { manufacturer: 'Xiaomi', model: m };
  }
  if (/^(HUAWEI|MAR-|VOG-|ELE-|ELS-|ANA-|NOH-|JNY-|POT-|DRA-)/i.test(m)) {
    return { manufacturer: 'Huawei', model: m.replace(/^HUAWEI\s*/i, '').trim() || m };
  }
  if (/^(CPH\d+|OPPO)/i.test(m)) {
    return { manufacturer: 'Oppo', model: m.replace(/^OPPO\s*/i, '').trim() || m };
  }
  if (/^(RMX\d+|Realme)/i.test(m)) {
    return { manufacturer: 'Realme', model: m.replace(/^Realme\s*/i, '').trim() || m };
  }
  if (/^(V2\d{3}|vivo)/i.test(m)) {
    return { manufacturer: 'Vivo', model: m.replace(/^vivo\s*/i, '').trim() || m };
  }
  if (/^(Pixel)/i.test(m)) {
    return { manufacturer: 'Google', model: m };
  }
  if (/^(moto|Motorola|XT\d{4})/i.test(m)) {
    return { manufacturer: 'Motorola', model: m };
  }
  if (/^(Nokia|TA-\d{4})/i.test(m)) {
    return { manufacturer: 'Nokia', model: m };
  }
  if (/^(iPhone|iPad|iPod)/i.test(m)) {
    return { manufacturer: 'Apple', model: m };
  }
  return { manufacturer: 'Android', model: m };
}

/**
 * Parse proprement une chaîne User-Agent (Web, Android WebView, Capacitor APK, iOS)
 * pour afficher le modèle d'appareil, le système et le navigateur de façon lisible.
 */
export function parseUserAgentDevice(
  rawUa?: string | null,
  highEntropyModel?: string | null,
  highEntropyPlatformVersion?: string | null
): ParsedDeviceInfo {
  const ua = String(rawUa || '').trim();
  if (!ua) {
    return {
      appLabel: null,
      appKey: 'unknown',
      channel: 'web',
      manufacturer: 'Inconnu',
      model: 'Appareil non identifié',
      osName: '-',
      osVersion: '',
      browserOrWebview: '-',
      isMobile: false,
      displayLabel: 'Appareil non identifié',
    };
  }

  const resolvedApp = resolveClientAppIdentity({ userAgent: ua });
  const appLabel: string | null = resolvedApp.channel === 'web' ? null : resolvedApp.appName;

  // OS
  let osName = 'Inconnu';
  let osVersion = '';
  let isMobile = false;

  const androidMatch = ua.match(/Android\s+([0-9._]+)/i);
  const iosMatch = ua.match(/(?:iPhone|iPad|iPod)[^;]*OS\s+([0-9_]+)/i);
  const winMatch = ua.match(/Windows NT\s+([0-9.]+)/i);
  const macMatch = ua.match(/Mac OS X\s+([0-9_]+)/i);

  if (androidMatch) {
    osName = 'Android';
    osVersion = highEntropyPlatformVersion || androidMatch[1].replace(/_/g, '.');
    isMobile = true;
  } else if (iosMatch) {
    osName = 'iOS';
    osVersion = iosMatch[1].replace(/_/g, '.');
    isMobile = true;
  } else if (winMatch) {
    osName = 'Windows';
    osVersion = winMatch[1] === '10.0' ? '10/11' : winMatch[1];
  } else if (macMatch) {
    osName = 'macOS';
    osVersion = macMatch[1].replace(/_/g, '.');
  } else if (/Linux/i.test(ua)) {
    osName = 'Linux';
  }

  // Navigateur / WebView
  let browserOrWebview = 'Navigateur';
  const wvChromeMatch = ua.match(/Chrome\/([0-9]+\.[0-9]+)/i);
  const edgeMatch = ua.match(/Edg(?:A|iOS)?\/([0-9]+\.[0-9]+)/i);
  const ffMatch = ua.match(/Firefox\/([0-9]+\.[0-9]+)/i);
  const safariMatch = ua.match(/Version\/([0-9]+\.[0-9]+).*Safari/i);

  if (resolvedApp.channel === 'desktop') {
    browserOrWebview = 'Application Desktop';
  } else if (/\bwv\b|ChasseAPK|AlerteAPK|CitesAPK|[A-Za-z0-9_-]{2,24}APK\b/i.test(ua)) {
    browserOrWebview = wvChromeMatch ? `WebView ${wvChromeMatch[1]}` : 'Android WebView';
  } else if (edgeMatch) {
    browserOrWebview = `Edge ${edgeMatch[1]}`;
  } else if (ffMatch) {
    browserOrWebview = `Firefox ${ffMatch[1]}`;
  } else if (wvChromeMatch) {
    browserOrWebview = `Chrome ${wvChromeMatch[1]}`;
  } else if (safariMatch) {
    browserOrWebview = `Safari ${safariMatch[1]}`;
  }

  // Modèle d'appareil
  let manufacturer = osName;
  let model = isMobile ? 'Mobile' : 'Ordinateur';

  if (highEntropyModel && highEntropyModel.trim() && highEntropyModel.trim() !== 'K') {
    const inferred = inferManufacturerFromModel(highEntropyModel);
    manufacturer = inferred.manufacturer;
    model = inferred.model;
  } else if (osName === 'Android') {
    // Exemple: (Linux; Android 13; SM-A145F Build/TP1A.220624.014; wv)
    const modelMatch = ua.match(/Android\s+[0-9._]+;\s*([^;)]+?)(?:\s+Build\/|;|\))/i);
    const extracted = modelMatch ? modelMatch[1].replace(/\bwv\b/gi, '').trim() : '';
    const inferred = inferManufacturerFromModel(extracted);
    manufacturer = inferred.manufacturer;
    model = inferred.model;
  } else if (osName === 'iOS') {
    manufacturer = 'Apple';
    model = /iPad/i.test(ua) ? 'iPad' : 'iPhone';
  } else if (osName === 'Windows') {
    manufacturer = 'PC';
    model = `Windows ${osVersion}`.trim();
  } else if (osName === 'macOS') {
    manufacturer = 'Apple';
    model = 'Mac';
  } else if (osName === 'Linux') {
    manufacturer = 'PC';
    model = 'Linux';
  }

  const osPart = osVersion ? `${osName} ${osVersion}` : osName;
  const deviceCore =
    manufacturer && model && !model.toLowerCase().startsWith(manufacturer.toLowerCase())
      ? `${manufacturer} ${model}`
      : model;
  const displayLabel = [appLabel, deviceCore, osPart, browserOrWebview].filter(Boolean).join(' - ');

  return {
    appLabel,
    appKey: resolvedApp.appKey,
    channel: resolvedApp.channel,
    manufacturer,
    model,
    osName,
    osVersion,
    browserOrWebview,
    isMobile,
    displayLabel,
  };
}
