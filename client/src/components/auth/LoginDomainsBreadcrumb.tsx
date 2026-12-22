import { usePortalDomains } from "@/hooks/usePortalDomains";
import { cn } from "@/lib/utils";
import { getClientChannel } from "@/utils/environment";
import { ChevronLeft } from "lucide-react";
import { useLocation } from "wouter";

interface LoginDomainsBreadcrumbProps {
  /** Libellé court du domaine courant affiché après "Domaines /". */
  domainLabel?: string;
  /** Classes supplémentaires sur le conteneur nav. */
  className?: string;
  /** Classes de style pour le lien retour "Domaines". */
  linkClassName?: string;
  /** Classes de style pour le libellé du domaine courant. */
  currentClassName?: string;
}

/**
 * Fil d'ariane affiché en haut à gauche du cadre de connexion uniquement sur Web
 * lorsqu'au moins 2 domaines actifs sont visibles sur le portail.
 * Réutilisable sur toutes les pages de connexion (existantes et futurs domaines).
 */
export default function LoginDomainsBreadcrumb({
  domainLabel,
  className,
  linkClassName,
  currentClassName,
}: LoginDomainsBreadcrumbProps) {
  const [, setLocation] = useLocation();
  const { visibleDomaines, isLoading, isError } = usePortalDomains();

  const isWeb = getClientChannel() === "web";
  if (!isWeb || isLoading || isError || visibleDomaines.length <= 1) {
    return null;
  }

  const handleBackToDomains = () => {
    try {
      localStorage.removeItem("domain");
    } catch {
      // ignore
    }
    setLocation("/?showModules=1");
  };

  return (
    <nav
      aria-label="Fil d'ariane"
      className={cn(
        "flex items-center gap-1.5 min-w-0 max-w-full mb-4 text-xs",
        className
      )}
    >
      <button
        type="button"
        onClick={handleBackToDomains}
        className={cn(
          "inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-emerald-600/50",
          linkClassName ||
            "text-slate-700 hover:text-slate-900 bg-white/75 hover:bg-white border border-slate-200/80"
        )}
      >
        <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
        <span>Domaines</span>
      </button>
      {domainLabel && (
        <>
          <span aria-hidden="true" className="text-slate-500/70 shrink-0 select-none">
            /
          </span>
          <span
            className={cn(
              "font-semibold truncate min-w-0",
              currentClassName || "text-slate-700"
            )}
          >
            {domainLabel}
          </span>
        </>
      )}
    </nav>
  );
}
