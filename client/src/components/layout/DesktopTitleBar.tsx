import { useEffect, useLayoutEffect, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuth } from '@/contexts/AuthContext';
import { useNavMenuPolicy } from '@/hooks/useNavMenuPolicy';
import { useAppearanceStore } from '@/stores/useAppearanceStore';
import { isUserSuperAdmin } from '@/utils/navigation';
import {
  ChevronDown,
  Info,
  Maximize2,
  Power,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

interface DesktopBridge {
  hasIntegratedTitleBar?: boolean;
  appName?: string;
  zoomIn?: () => Promise<number>;
  zoomOut?: () => Promise<number>;
  zoomReset?: () => Promise<number>;
  getZoomPercent?: () => Promise<number>;
  reload?: () => void;
  toggleFullscreen?: () => void;
  quit?: () => void;
}

function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as any).chasseDesktop as DesktopBridge | undefined;
  return bridge?.hasIntegratedTitleBar ? bridge : null;
}

/**
 * Barre de titre logicielle mono-ligne intégrée pour Electron (SN Chasse).
 * Place le bouton « Paramètres » sur la MÊME ligne que le titre « SN Chasse »
 * et les contrôles natifs Windows (- □ ×), sans aucune seconde barre de menu.
 * N'est rendue que dans le logiciel Desktop Electron compilé avec titleBarOverlay.
 */
export default function DesktopTitleBar() {
  const bridge = getDesktopBridge();
  const { user, isAuthenticated } = useAuth();
  const isSuperAdmin = isUserSuperAdmin(user);
  const { isMenuPageVisible } = useNavMenuPolicy();
  const openAppearancePanel = useAppearanceStore((s) => s.openPanel);
  const openLicense = useAppearanceStore((s) => s.openLicense);
  const [zoomPct, setZoomPct] = useState<number>(100);

  const canOpenAppearance = Boolean(isAuthenticated && (isSuperAdmin || isMenuPageVisible('appearance')));

  useLayoutEffect(() => {
    if (!bridge || typeof document === 'undefined') return;
    const html = document.documentElement;
    html.dataset.desktopTitlebar = '1';
    html.style.setProperty('--desktop-titlebar-height', '32px');
    requestAnimationFrame(() => {
      try {
        window.dispatchEvent(new Event('resize'));
      } catch {
        // ignore
      }
    });
    return () => {
      delete html.dataset.desktopTitlebar;
      html.style.removeProperty('--desktop-titlebar-height');
    };
  }, [bridge]);

  useEffect(() => {
    if (!bridge?.getZoomPercent) return;
    void bridge.getZoomPercent().then((z) => {
      if (typeof z === 'number' && Number.isFinite(z)) setZoomPct(z);
    }).catch(() => {});
  }, [bridge]);

  if (!bridge) return null;

  const handleZoomIn = async () => {
    if (!bridge.zoomIn) return;
    const next = await bridge.zoomIn().catch(() => zoomPct);
    if (typeof next === 'number') setZoomPct(next);
  };

  const handleZoomOut = async () => {
    if (!bridge.zoomOut) return;
    const next = await bridge.zoomOut().catch(() => zoomPct);
    if (typeof next === 'number') setZoomPct(next);
  };

  const handleZoomReset = async () => {
    if (!bridge.zoomReset) return;
    const next = await bridge.zoomReset().catch(() => 100);
    if (typeof next === 'number') setZoomPct(next);
  };

  return (
    <div
      id="desktop-titlebar"
      className="fixed top-0 left-0 right-0 h-8 z-[9990] bg-[#f8fafc] border-b border-slate-200/90 text-slate-800 select-none flex items-center gap-2 pl-2.5 pr-[144px]"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <div className="flex items-center gap-1.5 shrink-0 pointer-events-none">
        <img
          src="/scodi-logo-badge.webp"
          alt="SN Chasse"
          className="h-4 w-4 rounded-full object-cover shrink-0"
          draggable={false}
        />
        <span className="text-xs font-semibold text-slate-800 tracking-tight whitespace-nowrap">
          {bridge.appName || 'SN Chasse'}
        </span>
      </div>

      <div
        className="flex items-center shrink-0"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-200/80 hover:text-slate-950 focus:outline-none transition-colors whitespace-nowrap shrink-0"
            >
              <span>Paramètres</span>
              <ChevronDown className="h-3 w-3 opacity-75 shrink-0" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" sideOffset={4} className="w-60 z-[9995]">
            {canOpenAppearance && (
              <>
                <DropdownMenuItem onSelect={() => openAppearancePanel()} className="gap-2 cursor-pointer">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                  <span>Apparence et affichage…</span>
                  <DropdownMenuShortcut>Ctrl+,</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem onSelect={() => void handleZoomIn()} className="gap-2 cursor-pointer">
              <ZoomIn className="h-3.5 w-3.5 shrink-0" />
              <span>Zoom avant (+5 %)</span>
              <DropdownMenuShortcut>Ctrl+=</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void handleZoomOut()} className="gap-2 cursor-pointer">
              <ZoomOut className="h-3.5 w-3.5 shrink-0" />
              <span>Zoom arrière (-5 %)</span>
              <DropdownMenuShortcut>Ctrl+-</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void handleZoomReset()} className="gap-2 cursor-pointer">
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              <span>Taille réelle ({zoomPct} %)</span>
              <DropdownMenuShortcut>Ctrl+0</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => bridge.reload?.()} className="gap-2 cursor-pointer">
              <RefreshCw className="h-3.5 w-3.5 shrink-0" />
              <span>Actualiser</span>
              <DropdownMenuShortcut>F5</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => bridge.toggleFullscreen?.()} className="gap-2 cursor-pointer">
              <Maximize2 className="h-3.5 w-3.5 shrink-0" />
              <span>Plein écran</span>
              <DropdownMenuShortcut>F11</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => openLicense()} className="gap-2 cursor-pointer">
              <Info className="h-3.5 w-3.5 text-blue-600 shrink-0" />
              <span>À propos (Licence SYSCoDi)</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => bridge.quit?.()}
              className="gap-2 cursor-pointer text-red-600 focus:text-red-700"
            >
              <Power className="h-3.5 w-3.5 shrink-0" />
              <span>Quitter</span>
              <DropdownMenuShortcut>Ctrl+Q</DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
