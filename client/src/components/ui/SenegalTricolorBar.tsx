import React from "react";

interface SenegalTricolorBarProps {
  className?: string;
}

/**
 * Filet tricolore officiel de la République du Sénégal (vert / jaune avec étoile verte / rouge).
 */
export default function SenegalTricolorBar({ className = "h-2.5" }: SenegalTricolorBarProps) {
  return (
    <div className={`${className} w-full flex shrink-0 relative`} aria-hidden="true">
      <div className="flex-1 bg-[#00853F]" />
      <div className="flex-1 bg-[#FDEF42] flex items-center justify-center relative">
        <svg
          viewBox="0 0 24 24"
          className="h-3 w-3 text-[#00853F] shrink-0 drop-shadow-[0_0_1px_rgba(253,239,66,0.95)]"
          fill="currentColor"
          aria-hidden="true"
        >
          <polygon points="12,1.2 14.9,8.5 22.7,9.1 16.8,14.2 18.6,21.8 12,17.6 5.4,21.8 7.2,14.2 1.3,9.1 9.1,8.5" />
        </svg>
      </div>
      <div className="flex-1 bg-[#E31B23]" />
    </div>
  );
}
