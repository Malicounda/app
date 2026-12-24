import { ChevronLeft, ChevronRight } from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";

interface ScrollableTabsBarProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * Conteneur d'onglets horizontaux sur une seule ligne avec défilement fluide
 * et boutons fléchés discrets (affichés uniquement en cas de débordement).
 */
export const ScrollableTabsBar: React.FC<ScrollableTabsBarProps> = ({ children, className = "" }) => {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const updateScrollArrows = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 4);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    updateScrollArrows();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateScrollArrows) : null;
    ro?.observe(el);
    window.addEventListener("resize", updateScrollArrows);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", updateScrollArrows);
    };
  }, [updateScrollArrows]);

  const scrollByAmount = (delta: number) => {
    scrollerRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  };

  return (
    <div className={`relative flex items-center min-w-0 max-w-full ${className}`}>
      {canLeft && (
        <button
          type="button"
          onClick={() => scrollByAmount(-200)}
          aria-label="Faire défiler les onglets vers la gauche"
          className="absolute left-0 z-10 h-7 w-7 rounded-full border border-slate-200 bg-white/95 text-slate-600 hover:text-slate-900 hover:bg-slate-50 shadow-sm flex items-center justify-center transition-colors"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
      )}
      <div
        ref={scrollerRef}
        onScroll={updateScrollArrows}
        className={`w-full overflow-x-auto no-scrollbar scroll-smooth ${canLeft ? "pl-8" : ""} ${canRight ? "pr-8" : ""}`}
      >
        {children}
      </div>
      {canRight && (
        <button
          type="button"
          onClick={() => scrollByAmount(200)}
          aria-label="Faire défiler les onglets vers la droite"
          className="absolute right-0 z-10 h-7 w-7 rounded-full border border-slate-200 bg-white/95 text-slate-600 hover:text-slate-900 hover:bg-slate-50 shadow-sm flex items-center justify-center transition-colors"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      )}
    </div>
  );
};
