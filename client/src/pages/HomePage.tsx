import { resolveDomainLoginTarget, usePortalDomains, type PortalDomaine } from "@/hooks/usePortalDomains";
import { DOMAIN_CONFIGS, resolveDomainConfig } from "@/lib/domainConfig";
import { ICONS, useAppBranding } from "@/lib/domainIcons";
import { usePageSeo } from "@/hooks/usePageSeo";
import { useCallback, useEffect, useState } from "react";
import { useLocation } from "wouter";

type ThemeConfig = {
  domains?: Record<
    string,
    {
      from?: string;
      to?: string;
      icon?: string;
      logoUrl?: string;
      headerDescription?: string;
      headerBrandTitle?: string;
    }
  >;
};

const fallbackModules = DOMAIN_CONFIGS.map((d) => ({
  title:
    d.key === "chasse"
      ? "Chasse"
      : d.key === "produits-forestiers"
        ? "Produits Forestiers"
        : d.key === "reboisement"
          ? "Reboisement et Pépinières"
          : d.key === "cites"
            ? "Permis CITES"
            : "Alerte",
  description:
    d.key === "chasse"
      ? "Demande de permis et suivi des zones de chasse"
      : d.key === "produits-forestiers"
        ? "Circulation et traçabilité des produits forestiers"
        : d.key === "reboisement"
          ? "Demande et suivi des plants et pépinières"
          : d.key === "cites"
            ? "Délivrance informatisée, signature électronique et visa frontalier (AIBD) des permis CITES"
            : "Signalement géolocalisé des incidents et alertes sur le terrain.",
  icon: d.icon,
  color: `${d.color} ${d.colorTo}`,
  hoverColor:
    d.key === "chasse"
      ? "hover:from-green-700 hover:to-green-800"
      : d.key === "produits-forestiers"
        ? "hover:from-teal-600 hover:to-teal-700"
        : d.key === "reboisement"
          ? "hover:from-green-600 hover:to-green-700"
          : d.key === "cites"
            ? "hover:from-teal-700 hover:to-emerald-800"
            : "hover:from-amber-600 hover:to-orange-600",
  path: d.loginPath,
}));

type Domaine = PortalDomaine;

export default function HomePage() {
  usePageSeo("/");
  const [, setLocation] = useLocation();
  const branding = useAppBranding();
  const [themeCfg, setThemeCfg] = useState<ThemeConfig | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("theme:superadmin");
      setThemeCfg(raw ? JSON.parse(raw) : null);
    } catch {
      setThemeCfg(null);
    }
  }, []);

  useEffect(() => {
    const onThemeUpdated = () => {
      try {
        const raw = localStorage.getItem("theme:superadmin");
        setThemeCfg(raw ? JSON.parse(raw) : null);
      } catch {
        setThemeCfg(null);
      }
    };
    window.addEventListener("theme:superadmin:updated", onThemeUpdated);
    return () => window.removeEventListener("theme:superadmin:updated", onThemeUpdated);
  }, []);

  const {
    visibleDomaines,
    singleVisibleDomain,
    isLoading: isLoadingDomaines,
    isError: isErrorDomaines,
  } = usePortalDomains();

  const redirectDirectToSingleOrSystem = useCallback(
    (domaine: Domaine | null) => {
      if (domaine) {
        const target = resolveDomainLoginTarget(domaine);
        try {
          localStorage.setItem("domain", String(target.domainValue).toUpperCase());
        } catch {}
        setLocation(target.path, { replace: true });
        return;
      }
      try {
        localStorage.setItem("domain", "SYSTEM");
      } catch {}
      setLocation("/connexion", { replace: true });
    },
    [setLocation]
  );

  // Redirection immédiate dès l'arrivée sur "/" :
  // - 0 domaine visible -> /connexion (administration centrale)
  // - 1 seul domaine visible -> page de connexion dédiée du domaine
  // - Plusieurs domaines visibles -> affichage direct du sélecteur d'espaces
  useEffect(() => {
    if (isLoadingDomaines || isErrorDomaines) return;

    if (visibleDomaines.length === 0) {
      redirectDirectToSingleOrSystem(null);
      return;
    }
    if (singleVisibleDomain) {
      redirectDirectToSingleOrSystem(singleVisibleDomain);
    }
  }, [
    isLoadingDomaines,
    isErrorDomaines,
    visibleDomaines.length,
    singleVisibleDomain,
    redirectDirectToSingleOrSystem,
  ]);

  const setDomainForModule = (title: string) => {
    const t = String(title || "").toLowerCase();
    try {
      if (t.includes("chasse")) {
        localStorage.setItem("domain", "CHASSE");
      } else if (t.includes("reboisement")) {
        localStorage.setItem("domain", "REBOISEMENT");
      } else if (t.includes("alerte")) {
        localStorage.setItem("domain", "ALERTE");
      } else if (t.includes("cites")) {
        localStorage.setItem("domain", "CITES");
      }
    } catch {}
  };

  const resolveModuleMeta = (d: Domaine) => {
    const domainKey = String(d?.nomDomaine || "").toUpperCase();
    const t = themeCfg?.domains?.[domainKey];
    const iconName = String(t?.icon || "").trim();
    const icon = iconName && ICONS[iconName] ? ICONS[iconName] : undefined;
    const logoUrl = String(t?.logoUrl || "").trim() || undefined;
    const from = String(t?.from || "").trim() || undefined;
    const to = String(t?.to || "").trim() || undefined;
    const bgImage = String((t as any)?.bgImage || "").trim() || undefined;

    let themedStyle: any = undefined;
    if (bgImage) {
      themedStyle = {
        backgroundImage: `linear-gradient(to bottom right, rgba(0,0,0,0.4), rgba(0,0,0,0.7)), url(${bgImage})`,
        backgroundSize: "cover",
        backgroundPosition: "center",
      };
    } else if (from && to) {
      themedStyle = { backgroundImage: `linear-gradient(135deg, ${from}, ${to})` };
    }

    const customDescription = String(t?.headerDescription || "").trim();
    const cfg = resolveDomainConfig(d.nomDomaine, d.codeSlug);
    const target = resolveDomainLoginTarget(d);

    if (cfg) {
      const hoverMap: Record<string, string> = {
        chasse: "hover:from-green-700 hover:to-green-800",
        "produits-forestiers": "hover:from-teal-600 hover:to-teal-700",
        reboisement: "hover:from-green-600 hover:to-green-700",
        alerte: "hover:from-amber-600 hover:to-orange-600",
        cites: "hover:from-teal-700 hover:to-emerald-800",
      };
      return {
        title: d.nomDomaine,
        description:
          customDescription ||
          d.description ||
          (cfg.key === "chasse"
            ? "Demande de permis et zones de chasse"
            : cfg.key === "produits-forestiers"
              ? "Circulation des produits forestiers"
              : cfg.key === "reboisement"
                ? "Demande et suivi des plants"
                : cfg.key === "cites"
                  ? "Délivrance informatisée, signature électronique et visa frontalier (AIBD) des permis CITES"
                  : "Signalement en temps réel des infractions et incidents sur le terrain."),
        icon: icon || cfg.icon,
        color: `${cfg.color} ${cfg.colorTo}`,
        hoverColor: hoverMap[cfg.key] || "",
        path: target.path,
        domainValue: target.domainValue,
        themedStyle,
        logoUrl,
      };
    }

    return {
      title: d.nomDomaine,
      description: customDescription || d.description || "",
      icon: icon || DOMAIN_CONFIGS[0].icon,
      color: "from-slate-600 to-slate-700",
      hoverColor: "hover:from-slate-700 hover:to-slate-800",
      path: target.path,
      domainValue: target.domainValue,
      themedStyle,
      logoUrl,
    };
  };

  if (
    isLoadingDomaines ||
    (!isErrorDomaines && (visibleDomaines.length === 0 || Boolean(singleVisibleDomain)))
  ) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="animate-spin rounded-full h-10 w-10 border-4 border-slate-200 border-t-emerald-700" />
      </div>
    );
  }

  const modulesToDisplay = isErrorDomaines
    ? fallbackModules
    : visibleDomaines.map(resolveModuleMeta);

  return (
    <div className="min-h-screen bg-gradient-to-br from-emerald-950 via-emerald-900 to-green-900 text-white flex items-center justify-center px-4 py-12">
      <div className="max-w-5xl w-full text-center">
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
          Choisissez votre espace de connexion
        </h1>
        <p className="mt-2 text-emerald-100/90 text-sm sm:text-base">
          Sélectionnez le domaine opérationnel auquel votre compte {branding.appName} est rattaché.
        </p>

        <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6 items-stretch text-left">
          {modulesToDisplay.map((module: any, idx: number) => {
            const Icon = module.icon;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  if (module.domainValue) {
                    try {
                      localStorage.setItem("domain", String(module.domainValue).toUpperCase());
                    } catch {}
                  } else {
                    setDomainForModule(module.title);
                  }
                  setLocation(module.path);
                }}
                className={`bg-gradient-to-br ${module.color} ${module.hoverColor} text-white rounded-2xl p-5 sm:p-7 shadow-xl text-left transition-all duration-200 hover:shadow-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 h-full min-h-[140px] flex flex-col`}
                style={module.themedStyle}
              >
                <div className="flex items-start gap-4">
                  <div className="bg-white/20 backdrop-blur-sm rounded-full p-3.5 shrink-0">
                    {module.logoUrl ? (
                      <img
                        src={module.logoUrl}
                        alt={module.title}
                        className="w-9 h-9 object-contain"
                      />
                    ) : (
                      <Icon className="w-8 h-8" />
                    )}
                  </div>
                  <div className="flex-1">
                    <h2 className="font-bold mb-1.5 text-xl">{module.title}</h2>
                    <p className="text-white/90 text-sm leading-relaxed">{module.description}</p>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
