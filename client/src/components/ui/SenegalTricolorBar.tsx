import React from "react";

interface SenegalTricolorBarProps {
  className?: string;
}

/**
 * Filet tricolore officiel de la République du Sénégal (vert / jaune avec étoile verte / rouge).
 */
export default function SenegalTricolorBar({ className = "h-2" }: SenegalTricolorBarProps) {
  return (
    <div className={`${className} w-full flex shrink-0 overflow-hidden`} aria-hidden="true">
      <div className="flex-1 bg-[#00853F]" />
      <div className="flex-1 bg-[#FDEF42] flex items-center justify-center">
        <svg
          viewBox="0 0 24 24"
          className="h-full max-h-2.5 w-auto text-[#00853F] shrink-0"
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
