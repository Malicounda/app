import { Button } from "@/components/ui/button";
import { resolveDomainLoginTarget, usePortalDomains, type PortalDomaine } from "@/hooks/usePortalDomains";
import { DOMAIN_CONFIGS, resolveDomainConfig } from "@/lib/domainConfig";
import { ICONS } from "@/lib/domainIcons";
import PublicSiteLayout from "@/components/public/PublicSiteLayout";
import { usePageSeo } from "@/hooks/usePageSeo";
import { Award, LogIn } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";

type ThemeConfig = {
  domains?: Record<string, { from?: string; to?: string; icon?: string; logoUrl?: string }>;
};

const modules = DOMAIN_CONFIGS.map((d) => ({
  title:
    d.key === "chasse"
      ? "Chasse"
      : d.key === "produits-forestiers"
        ? "Produits Forestiers"
        : d.key === "reboisement"
          ? "Reboisement et Pépinières"
          : "Alerte",
  description:
    d.key === "chasse"
      ? "Demande de permis et suivi des zones de chasse"
      : d.key === "produits-forestiers"
        ? "Circulation et traçabilité des produits forestiers"
        : d.key === "reboisement"
          ? "Demande et suivi des plants et pépinières"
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
          : "hover:from-amber-600 hover:to-orange-600",
  path: d.loginPath,
}));

type Domaine = PortalDomaine;

export default function HomePage() {
  usePageSeo("/");
  const [, setLocation] = useLocation();
  const [showModules, setShowModules] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get("showModules") === "1";
    } catch {
      return false;
    }
  });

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

  const redirectDirectToSingleOrSystem = (domaine: Domaine | null) => {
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
  };

  useEffect(() => {
    if (!showModules) return;
    if (isLoadingDomaines || isErrorDomaines) return;

    if (visibleDomaines.length === 0) {
      redirectDirectToSingleOrSystem(null);
      return;
    }
    if (singleVisibleDomain) {
      redirectDirectToSingleOrSystem(singleVisibleDomain);
    }
  }, [
    showModules,
    isLoadingDomaines,
    isErrorDomaines,
    visibleDomaines.length,
    singleVisibleDomain,
  ]);

  const openLoginFlow = () => {
    if (!isLoadingDomaines && !isErrorDomaines) {
      if (visibleDomaines.length === 0) {
        redirectDirectToSingleOrSystem(null);
        return;
      }
      if (singleVisibleDomain) {
        redirectDirectToSingleOrSystem(singleVisibleDomain);
        return;
      }
    }
    setShowModules(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const setDomainForModule = (title: string) => {
    const t = String(title || "").toLowerCase();
    try {
      if (t.includes("chasse")) {
        localStorage.setItem("domain", "CHASSE");
      } else if (t.includes("reboisement")) {
        localStorage.setItem("domain", "REBOISEMENT");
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

    const cfg = resolveDomainConfig(d.nomDomaine, d.codeSlug);
    const target = resolveDomainLoginTarget(d);

    if (cfg) {
      const hoverMap: Record<string, string> = {
        chasse: "hover:from-green-700 hover:to-green-800",
        "produits-forestiers": "hover:from-teal-600 hover:to-teal-700",
        reboisement: "hover:from-green-600 hover:to-green-700",
        alerte: "hover:from-amber-600 hover:to-orange-600",
      };
      return {
        title: d.nomDomaine,
        description:
          d.description ||
          (cfg.key === "chasse"
            ? "Demande de permis et zones de chasse"
            : cfg.key === "produits-forestiers"
              ? "Circulation des produits forestiers"
              : cfg.key === "reboisement"
                ? "Demande et suivi des plants"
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
      description: d.description || "",
      icon: icon || DOMAIN_CONFIGS[0].icon,
      color: "from-slate-600 to-slate-700",
      hoverColor: "hover:from-slate-700 hover:to-slate-800",
      path: target.path,
      domainValue: target.domainValue,
      themedStyle,
      logoUrl,
    };
  };

  const modulesToDisplay = isLoadingDomaines
    ? []
    : isErrorDomaines
      ? modules
      : visibleDomaines.map(resolveModuleMeta);

  if (showModules && !singleVisibleDomain) {
    return (
      <PublicSiteLayout onLoginClick={openLoginFlow}>
        <section className="bg-gradient-to-br from-emerald-900 via-green-800 to-emerald-900 text-white py-14 min-h-[75vh] flex items-center">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 w-full text-center">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">Choisissez votre espace de connexion</h1>
            <p className="mt-2 text-emerald-100 text-base">
              Sélectionnez le domaine opérationnel auquel votre compte SYSCoDi est rattaché.
            </p>

            <div className="mt-8">
              {isLoadingDomaines || (!isErrorDomaines && visibleDomaines.length === 0) ? (
                <div className="flex justify-center items-center py-12">
                  <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-white" />
                </div>
              ) : modulesToDisplay.length === 0 ? (
                <div className="max-w-lg mx-auto rounded-2xl bg-white/15 backdrop-blur-md border border-white/30 p-8 text-center text-white space-y-2 mb-4">
                  <h2 className="text-xl font-bold">Aucun domaine disponible à la connexion</h2>
                  <p className="text-sm text-white/85">
                    Aucun module n&apos;est actuellement marqué visible pour la connexion. Contactez l&apos;administrateur
                    central.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6 items-stretch text-left">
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
              )}
            </div>

            <Button
              variant="ghost"
              onClick={() => setShowModules(false)}
              className="mt-8 text-white border border-white/60 hover:bg-white/15"
            >
              Retour à la présentation SYSCoDi
            </Button>
          </div>
        </section>
      </PublicSiteLayout>
    );
  }

  const heroLeft = (
    <div>
      <p className="inline-flex items-center rounded-full bg-emerald-500/20 border border-emerald-400/30 px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-emerald-200">
        Initiative numérique
      </p>
      <h1 className="sr-only">SYSCoDi — Système de Contrôle et de Digitalisation</h1>
      <p className="mt-3 text-lg sm:text-xl text-white font-semibold leading-relaxed max-w-2xl">
        Des solutions numériques pour la gestion des ressources forestières, la conservation de la biodiversité et le
        suivi d&apos;activités.
      </p>
      <p className="mt-1.5 text-sm sm:text-base text-emerald-100/95 leading-relaxed max-w-2xl">
        SYSCoDi accompagne le suivi de la chasse et les alertes (feux de brousse, braconnage, zoonoses).
      </p>

      <div className="mt-4 flex flex-wrap gap-3">
        <Button
          size="lg"
          onClick={openLoginFlow}
          className="bg-white text-emerald-950 hover:bg-emerald-50 font-semibold px-5 py-4 text-sm sm:text-base shadow-lg"
        >
          <LogIn className="w-4 h-4 mr-2" />
          Cliquer pour vous connecter
        </Button>
      </div>
    </div>
  );

  return (
    <PublicSiteLayout heroLeft={heroLeft} onLoginClick={openLoginFlow}>
      <section aria-label="Conception et partenariat" className="w-full">
        <div className="rounded-2xl border-2 border-emerald-600/30 bg-emerald-50/70 px-5 py-4 shadow-sm flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0 mt-0.5 shadow-xs">
            <Award className="w-5 h-5" />
          </div>
          <p className="text-sm sm:text-base font-semibold text-emerald-950 leading-relaxed">
            « Plateforme conçue et développée par Abdoulaye SENE, Agent des Eaux et Forêts – Mise à disposition dans le
            cadre du partenariat DEFCCS / CIRAD. »
          </p>
        </div>
      </section>
    </PublicSiteLayout>
  );
}
