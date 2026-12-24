import React, { useCallback, useEffect, useRef, useState } from 'react';

interface CitesMobileScrollAreaProps {
  children: React.ReactNode;
  endLabel?: string;
  itemCount?: number;
  className?: string;
  contentClassName?: string;
  bottomFadeClassName?: string;
}

/**
 * Conteneur de défilement interne mobile (style application native bancaire) :
 * - Fige l'en-tête, les cartes de synthèse et les filtres hors de cette zone
 * - Offre un effet élastique (rubber-band) + halo d'extrémité en haut/bas
 * - Affiche un marqueur discret de fin de liste lorsqu'on atteint le dernier élément
 */
export default function CitesMobileScrollArea({
  children,
  endLabel = 'Fin de la liste',
  itemCount = 0,
  className = '',
  contentClassName = 'space-y-3 pb-7 pt-0.5',
  bottomFadeClassName = 'from-slate-50 via-slate-50/75',
}: CitesMobileScrollAreaProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const wheelResetTimerRef = useRef<number | null>(null);

  const [isScrolledFromTop, setIsScrolledFromTop] = useState(false);
  const [isAtBottom, setIsAtBottom] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [pullOffset, setPullOffset] = useState(0); // >0: tiré vers le bas (butée haute), <0: tiré vers le haut (butée basse)
  const [isDraggingEdge, setIsDraggingEdge] = useState(false);

  const syncScrollMetrics = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const overflow = el.scrollHeight - el.clientHeight > 6;
    setHasOverflow(overflow);
    setIsScrolledFromTop(el.scrollTop > 4);
    setIsAtBottom(!overflow || el.scrollTop + el.clientHeight >= el.scrollHeight - 4);
  }, []);

  useEffect(() => {
    syncScrollMetrics();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => syncScrollMetrics());
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [syncScrollMetrics, itemCount]);

  useEffect(() => {
    return () => {
      if (wheelResetTimerRef.current) window.clearTimeout(wheelResetTimerRef.current);
    };
  }, []);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    touchStartYRef.current = e.touches[0].clientY;
    setIsDraggingEdge(false);
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || touchStartYRef.current === null || e.touches.length !== 1) return;
    const dy = e.touches[0].clientY - touchStartYRef.current;
    const atTop = el.scrollTop <= 1;
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;

    if (atTop && dy > 0) {
      const damped = Math.min(26, Math.sqrt(dy) * 3.1);
      setIsDraggingEdge(true);
      setPullOffset(damped);
    } else if (atBottom && dy < 0) {
      const damped = -Math.min(26, Math.sqrt(-dy) * 3.1);
      setIsDraggingEdge(true);
      setPullOffset(damped);
    } else if (pullOffset !== 0) {
      setIsDraggingEdge(false);
      setPullOffset(0);
    }
  };

  const handleTouchEnd = () => {
    touchStartYRef.current = null;
    if (pullOffset !== 0) {
      setIsDraggingEdge(false);
      setPullOffset(0);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    const atTop = el.scrollTop <= 1;
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
    if ((atBottom && e.deltaY > 4) || (atTop && e.deltaY < -4)) {
      const dir = e.deltaY > 0 ? -1 : 1;
      const bump = dir * Math.min(18, Math.max(7, Math.abs(e.deltaY) * 0.14));
      setIsDraggingEdge(false);
      setPullOffset(bump);
      if (wheelResetTimerRef.current) window.clearTimeout(wheelResetTimerRef.current);
      wheelResetTimerRef.current = window.setTimeout(() => {
        setPullOffset(0);
      }, 220);
    }
  };

  const topGlowIntensity = pullOffset > 0 ? Math.min(1, pullOffset / 22) : 0;
  const bottomGlowIntensity = pullOffset < 0 ? Math.min(1, Math.abs(pullOffset) / 22) : 0;

  return (
    <div className={`relative flex-1 min-h-0 flex flex-col overflow-hidden ${className}`}>
      {/* Ombre discrète en haut dès que la liste a commencé à défiler */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 top-0 h-4 z-10 bg-gradient-to-b from-slate-900/[0.07] to-transparent transition-opacity duration-200 ${
          isScrolledFromTop ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Halo d'extrémité haute (rebond en début de liste) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-9 z-10 transition-opacity duration-150"
        style={{
          opacity: topGlowIntensity,
          background: 'radial-gradient(ellipse 75% 100% at 50% 0%, rgba(15, 118, 110, 0.26), transparent 72%)',
        }}
      />

      {/* Zone réellement scrollable (seule cette section défile sur mobile) */}
      <div
        ref={scrollRef}
        onScroll={syncScrollMetrics}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onWheel={handleWheel}
        className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain scroll-smooth"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        <div
          className={contentClassName}
          style={{
            transform: pullOffset !== 0 ? `translate3d(0, ${pullOffset}px, 0)` : 'translate3d(0, 0, 0)',
            transition: isDraggingEdge ? 'none' : 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
            willChange: pullOffset !== 0 ? 'transform' : 'auto',
          }}
        >
          {children}

          {itemCount > 0 && (
            <div
              className={`pt-2 pb-1 flex items-center justify-center gap-2.5 select-none transition-all duration-300 ${
                bottomGlowIntensity > 0.1
                  ? 'scale-[1.03] text-teal-700'
                  : isAtBottom
                    ? 'text-slate-400'
                    : 'text-slate-300'
              }`}
            >
              <span
                className={`h-px flex-1 max-w-[52px] transition-colors duration-300 ${
                  bottomGlowIntensity > 0.1 ? 'bg-teal-400' : 'bg-slate-200'
                }`}
              />
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-medium tracking-wide transition-colors duration-300 ${
                  bottomGlowIntensity > 0.1
                    ? 'bg-teal-50 text-teal-800 border border-teal-200 shadow-2xs'
                    : 'bg-slate-100/90 text-slate-500 border border-slate-200/70'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full transition-colors duration-300 ${
                    bottomGlowIntensity > 0.1 ? 'bg-teal-600' : 'bg-slate-300'
                  }`}
                />
                {endLabel}
              </span>
              <span
                className={`h-px flex-1 max-w-[52px] transition-colors duration-300 ${
                  bottomGlowIntensity > 0.1 ? 'bg-teal-400' : 'bg-slate-200'
                }`}
              />
            </div>
          )}
        </div>
      </div>

      {/* Fondu discret en bas tant qu'il reste du contenu à faire défiler */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 bottom-0 h-6 z-10 bg-gradient-to-t ${bottomFadeClassName} to-transparent transition-opacity duration-200 ${
          hasOverflow && !isAtBottom ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Halo d'extrémité basse (effet natif de fin de défilement) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-11 z-10 transition-opacity duration-150"
        style={{
          opacity: bottomGlowIntensity,
          background: 'radial-gradient(ellipse 78% 100% at 50% 100%, rgba(15, 118, 110, 0.30), transparent 72%)',
        }}
      />
    </div>
  );
}
