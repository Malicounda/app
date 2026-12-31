import proj4 from 'proj4';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Crosshair, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';

const PROJ_UTM28N = '+proj=utm +zone=28 +datum=WGS84 +units=m +no_defs';
const PROJ_WGS84 = 'EPSG:4326';

/**
 * Parse intuitivement une paire de coordonnées GPS en :
 * - DMS : 14°44'17.6"N 16°59'48.2"W (ou O/E/S, virgule ou point)
 * - Degrés Décimaux (DD) : 14.7167, -17.4677
 * - UTM Zone 28N (mètres) : 234567 1628450
 */
export function parseSmartCoordinates(
  raw: string
): { lat: number; lon: number; crsLabel: 'DMS' | 'DD' | 'UTM 28N' } | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;

  const dmsRegex = /(\d{1,3})\s*°\s*(\d{1,2})\s*['′’]\s*(\d{1,2}(?:[.,]\d+)?)\s*(?:["″”]|'')?\s*([NSEWO])/gi;
  const dmsMatches = Array.from(cleaned.matchAll(dmsRegex));
  if (dmsMatches.length >= 2) {
    let lat: number | null = null;
    let lon: number | null = null;
    for (const m of dmsMatches.slice(0, 2)) {
      const deg = Number(m[1]);
      const min = Number(m[2]);
      const sec = Number(m[3].replace(',', '.'));
      const hemi = m[4].toUpperCase();
      if (![deg, min, sec].every(Number.isFinite)) continue;
      let dd = deg + min / 60 + sec / 3600;
      if (hemi === 'S' || hemi === 'W' || hemi === 'O') dd = -dd;
      if (hemi === 'N' || hemi === 'S') lat = dd;
      else lon = dd;
    }
    if (lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      return { lat, lon, crsLabel: 'DMS' };
    }
  }

  if (/[a-zA-Z]/.test(cleaned)) return null;

  let tokens: string[] = [];
  if (cleaned.includes(';') || /\s+/.test(cleaned)) {
    tokens = cleaned
      .split(/[;\s]+/)
      .map((t) => t.replace(/,$/, '').trim())
      .filter(Boolean);
  } else {
    tokens = cleaned.split(',').map((t) => t.trim()).filter(Boolean);
  }
  if (tokens.length !== 2) return null;
  const a = Number(tokens[0].replace(',', '.'));
  const b = Number(tokens[1].replace(',', '.'));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;

  const isUtmDirect = a >= 100_000 && a <= 950_000 && b >= 1_200_000 && b <= 2_000_000;
  const isUtmSwapped = b >= 100_000 && b <= 950_000 && a >= 1_200_000 && a <= 2_000_000;
  if (isUtmDirect || isUtmSwapped) {
    const easting = isUtmDirect ? a : b;
    const northing = isUtmDirect ? b : a;
    try {
      const [lon, lat] = proj4(PROJ_UTM28N, PROJ_WGS84, [easting, northing]);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        return { lat, lon, crsLabel: 'UTM 28N' };
      }
    } catch {
      return null;
    }
  }

  if (Math.abs(a) <= 90 && Math.abs(b) <= 180) {
    if (a < 0 && b > 0 && Math.abs(b) <= 90) {
      return { lat: b, lon: a, crsLabel: 'DD' };
    }
    return { lat: a, lon: b, crsLabel: 'DD' };
  }
  if (Math.abs(b) <= 90 && Math.abs(a) <= 180) {
    return { lat: b, lon: a, crsLabel: 'DD' };
  }
  return null;
}

interface GpsScaleControlProps {
  onFocusLocation: (lat: number, lon: number, label?: string, zoom?: number) => void;
}

/**
 * Contrôle indépendant GPS (DD / DMS / UTM) rattaché directement à l'échelle Leaflet
 * en bas à droite, disponible en permanence quelle que soit l'autorisation Outils SIG.
 */
export const GpsScaleControl: React.FC<GpsScaleControlProps> = ({ onFocusLocation }) => {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [detectedCoordMode, setDetectedCoordMode] = useState<'DMS' | 'DD' | 'UTM 28N' | null>(null);
  const [scaleDockHost, setScaleDockHost] = useState<HTMLDivElement | null>(null);
  const lastFocusedRef = useRef<string>('');
  const anchorRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const onClosePanel = (event: Event) => {
      if (searchOpen) {
        setSearchOpen(false);
        event.preventDefault();
      }
    };
    window.addEventListener('scodi:close-sig-panel', onClosePanel);
    return () => window.removeEventListener('scodi:close-sig-panel', onClosePanel);
  }, [searchOpen]);

  // Attacher le bloc GPS (DD / DMS / UTM) directement à gauche de l'échelle/attribution Leaflet en bas à droite
  useEffect(() => {
    let createdHost: HTMLDivElement | null = null;
    let observer: MutationObserver | null = null;
    let retryTimer: number | null = null;

    const stopLeafletEvent = (ev: Event) => {
      ev.stopPropagation();
    };

    const tryAttach = (): boolean => {
      const scopeRoot = anchorRef.current?.parentElement || document;
      const bottomRight = scopeRoot.querySelector('.leaflet-bottom.leaflet-right') as HTMLElement | null;
      if (!bottomRight) return false;
      if (createdHost && createdHost.parentElement === bottomRight) return true;

      const host = document.createElement('div');
      host.className = 'leaflet-control scodi-gps-scale-control';
      host.addEventListener('mousedown', stopLeafletEvent);
      host.addEventListener('pointerdown', stopLeafletEvent);
      host.addEventListener('click', stopLeafletEvent);
      host.addEventListener('dblclick', stopLeafletEvent);
      host.addEventListener('wheel', stopLeafletEvent, { passive: true });
      bottomRight.insertBefore(host, bottomRight.firstChild);
      createdHost = host;
      setScaleDockHost(host);
      return true;
    };

    if (!tryAttach()) {
      const scopeRoot = anchorRef.current?.parentElement || document.body;
      if (typeof MutationObserver !== 'undefined') {
        observer = new MutationObserver(() => {
          if (tryAttach()) {
            observer?.disconnect();
            observer = null;
          }
        });
        observer.observe(scopeRoot, { childList: true, subtree: true });
      }
      retryTimer = window.setInterval(() => {
        if (tryAttach() && retryTimer !== null) {
          window.clearInterval(retryTimer);
          retryTimer = null;
        }
      }, 250);
    }

    return () => {
      observer?.disconnect();
      if (retryTimer !== null) window.clearInterval(retryTimer);
      if (createdHost) {
        createdHost.removeEventListener('mousedown', stopLeafletEvent);
        createdHost.removeEventListener('pointerdown', stopLeafletEvent);
        createdHost.removeEventListener('click', stopLeafletEvent);
        createdHost.removeEventListener('dblclick', stopLeafletEvent);
        createdHost.removeEventListener('wheel', stopLeafletEvent);
        createdHost.remove();
      }
      setScaleDockHost(null);
    };
  }, []);

  // Ciblage GPS intuitif en temps réel (DMS, DD ou UTM 28N)
  useEffect(() => {
    if (!searchOpen) {
      setDetectedCoordMode(null);
      return;
    }
    const parsed = parseSmartCoordinates(searchQuery);
    setDetectedCoordMode(parsed ? parsed.crsLabel : null);
    if (!parsed) return;
    const key = `${parsed.lat.toFixed(5)},${parsed.lon.toFixed(5)}`;
    if (key === lastFocusedRef.current) return;
    const timer = window.setTimeout(() => {
      lastFocusedRef.current = key;
      onFocusLocation(parsed.lat, parsed.lon, 'Point GPS', 14);
    }, 420);
    return () => window.clearTimeout(timer);
  }, [searchOpen, searchQuery, onFocusLocation]);

  const handleSmartSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseSmartCoordinates(searchQuery);
    if (!parsed) return;
    lastFocusedRef.current = `${parsed.lat.toFixed(5)},${parsed.lon.toFixed(5)}`;
    onFocusLocation(parsed.lat, parsed.lon, 'Point GPS', 14);
  };

  const controlNode = (
    <div className="hidden sm:inline-flex items-center gap-1">
      {searchOpen ? (
        <form onSubmit={handleSmartSearchSubmit} className="inline-flex items-center gap-1">
          <Crosshair className="w-3.5 h-3.5 text-[#0b5d3f] shrink-0" />
          <Input
            autoFocus
            placeholder="DD / DMS / UTM"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-6 w-[138px] border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-mono focus-visible:ring-1 focus-visible:ring-[#0b5d3f]"
            title={`Exemples : 14.738, -16.996 | 14°44'17.6"N 16°59'48.2"W | 284850 1630100`}
          />
          {detectedCoordMode && (
            <Badge
              variant="outline"
              className="h-5 px-1 text-[9.5px] bg-emerald-50 text-[#0b5d3f] border-emerald-300 whitespace-nowrap shrink-0"
            >
              {detectedCoordMode}
            </Badge>
          )}
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setSearchQuery('');
              setDetectedCoordMode(null);
            }}
            className="p-0.5 text-slate-400 hover:text-slate-700 shrink-0"
            aria-label="Fermer les coordonnées"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="inline-flex items-center gap-1.5 h-6 px-1.5 rounded text-[11.5px] font-medium text-slate-800 hover:bg-slate-100/90 hover:text-[#0b5d3f] whitespace-nowrap transition-colors"
          title="Cibler un point GPS en DD, DMS ou UTM Zone 28N"
        >
          <Crosshair className="w-3.5 h-3.5 text-[#0b5d3f] shrink-0" />
          <span>GPS (DD / DMS / UTM)</span>
        </button>
      )}
    </div>
  );

  return (
    <>
      <span ref={anchorRef} className="hidden" aria-hidden="true" />
      {scaleDockHost ? (
        createPortal(controlNode, scaleDockHost)
      ) : (
        <div
          className="hidden sm:flex items-center rounded-lg border border-slate-300/90 bg-white/95 backdrop-blur px-1.5 py-0.5 shadow-md"
          style={{ position: 'absolute', bottom: 8, right: 240, zIndex: 980 }}
        >
          {controlNode}
        </div>
      )}
    </>
  );
};

export default GpsScaleControl;
