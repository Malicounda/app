import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';

export interface UseVirtualTableWindowOptions {
  /** Hauteur fixe de chaque ligne <tr> en pixels (doit correspondre à la classe h-[...px]). */
  rowHeight?: number;
  /** Hauteur estimée de la fenêtre scrollable en pixels (fallback avant mesure réelle). */
  viewportHeight?: number;
  /** Nombre de lignes tampon rendues au-dessus et en dessous de la zone visible. */
  overscan?: number;
  /** Seuil minimal de lignes au-delà duquel la virtualisation s'active (évite tout overhead sur les petites tables). */
  threshold?: number;
  /** Clé de réinitialisation du scroll (ex. filtres/recherche/onglet). */
  resetKey?: string | number;
}

export interface VirtualTableWindowResult<T> {
  scrollRef: React.RefObject<HTMLDivElement>;
  onScroll: (e: React.UIEvent<HTMLDivElement>) => void;
  visibleItems: T[];
  startIndex: number;
  endIndex: number;
  topSpacerHeight: number;
  bottomSpacerHeight: number;
  isVirtualized: boolean;
  totalCount: number;
}

/**
 * Hook léger de virtualisation native pour <table> HTML (zéro dépendance externe).
 * À associer systématiquement à `table-fixed` et des largeurs explicites de colonnes
 * afin que les en-têtes ne bougent jamais pendant le défilement.
 */
export function useVirtualTableWindow<T>(
  items: readonly T[],
  options: UseVirtualTableWindowOptions = {},
): VirtualTableWindowResult<T> {
  const {
    rowHeight = 44,
    viewportHeight = 480,
    overscan = 10,
    threshold = 80,
    resetKey,
  } = options;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [measuredHeight, setMeasuredHeight] = useState(viewportHeight);

  const totalCount = items.length;
  const isVirtualized = totalCount > threshold;

  useEffect(() => {
    setScrollTop(0);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
      const h = scrollRef.current.clientHeight;
      if (h > 100) setMeasuredHeight(h);
    }
  }, [resetKey]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !isVirtualized) return;
    const syncHeight = () => {
      const h = el.clientHeight;
      if (h > 100) {
        setMeasuredHeight((prev) => (Math.abs(prev - h) > 20 ? h : prev));
      }
    };
    syncHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isVirtualized, resetKey]);

  useEffect(() => {
    return () => {
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const onScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const nextTop = el.scrollTop;
    const nextH = el.clientHeight;
    if (rafRef.current != null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      setScrollTop(nextTop);
      if (nextH > 100) {
        setMeasuredHeight((prev) => (Math.abs(prev - nextH) > 20 ? nextH : prev));
      }
    });
  }, []);

  return useMemo(() => {
    if (!isVirtualized) {
      return {
        scrollRef,
        onScroll,
        visibleItems: items as T[],
        startIndex: 0,
        endIndex: totalCount,
        topSpacerHeight: 0,
        bottomSpacerHeight: 0,
        isVirtualized: false,
        totalCount,
      };
    }

    const effectiveHeight = Math.max(200, measuredHeight || viewportHeight);
    const startIndex = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
    const visibleCount = Math.ceil(effectiveHeight / rowHeight) + overscan * 2;
    const endIndex = Math.min(totalCount, startIndex + visibleCount);

    return {
      scrollRef,
      onScroll,
      visibleItems: items.slice(startIndex, endIndex),
      startIndex,
      endIndex,
      topSpacerHeight: startIndex * rowHeight,
      bottomSpacerHeight: Math.max(0, (totalCount - endIndex) * rowHeight),
      isVirtualized: true,
      totalCount,
    };
  }, [isVirtualized, items, totalCount, measuredHeight, viewportHeight, scrollTop, rowHeight, overscan, onScroll]);
}
