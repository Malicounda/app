import React from "react";
import { Link, useLocation } from "wouter";
import { ArrowRight, BellRing, Camera, MapPinned, Radio, WifiOff } from "lucide-react";
import PublicSiteLayout from "@/components/public/PublicSiteLayout";
import { usePageSeo } from "@/hooks/usePageSeo";

export default function AlertesPublicPage() {
  usePageSeo("/alertes");
  const [, setLocation] = useLocation();

  return (
    <PublicSiteLayout>
      <section className="bg-gradient-to-br from-amber-700 via-orange-700 to-amber-800 text-white py-14 sm:py-18">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <p className="inline-flex items-center rounded-full bg-white/15 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-amber-100">
            Domaine Eaux et Forêts · Solution SYSCoDi
          </p>
          <h1 className="mt-4 text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight">
            Système d&apos;Alerte Terrain - Module EF Alerte
          </h1>
          <p className="mt-4 max-w-3xl text-lg text-amber-50 leading-relaxed">
            Un dispositif numérique conçu par SYSCoDi pour signaler en temps réel les feux de brousse, les actes de
            braconnage, les soupçons de maladies par zoonose et alimenter la cartographie sanitaire et opérationnelle.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                try {
                  localStorage.setItem("domain", "ALERTE");
                } catch {}
                setLocation("/alerte-login");
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-3 text-sm font-semibold text-amber-900 shadow hover:bg-amber-50 transition-colors"
            >
              <span>Accéder à l&apos;espace Alerte</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <Link
              href="/chasse"
              className="inline-flex items-center gap-2 rounded-lg border border-white/40 px-5 py-3 text-sm font-semibold text-white hover:bg-white/10 transition-colors"
            >
              Voir le module Chasse
            </Link>
          </div>
        </div>
      </section>

      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          <article className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
            <MapPinned className="w-8 h-8 text-amber-700" />
            <h2 className="mt-4 text-lg font-semibold text-slate-900">Feux de brousse et braconnage</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Remontée géolocalisée des feux de brousse, incidents de braconnage et atteintes aux ressources forestières
              pour orienter l&apos;intervention rapide.
            </p>
          </article>

          <article className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
            <Camera className="w-8 h-8 text-amber-700" />
            <h2 className="mt-4 text-lg font-semibold text-slate-900">Zoonoses et pièces jointes</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Documentation par photographies et fiches de terrain des événements sanitaires, dont la veille sur les
              maladies par zoonose touchant la faune.
            </p>
          </article>

          <article className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
            <WifiOff className="w-8 h-8 text-amber-700" />
            <h2 className="mt-4 text-lg font-semibold text-slate-900">Mode hors ligne résilient</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Enregistrement local en zone sans couverture réseau et synchronisation différée sécurisée dès le retour
              de la connectivité, sans création de doublons.
            </p>
          </article>

          <article className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
            <Radio className="w-8 h-8 text-amber-700" />
            <h2 className="mt-4 text-lg font-semibold text-slate-900">Cartographie sanitaire et FDS</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Cartographie sanitaire et suivi territorial facilitant la coordination entre agents Eaux et Forêts et
              Forces de défense et de sécurité (FDS).
            </p>
          </article>
        </div>

        <div className="mt-10 bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <BellRing className="w-7 h-7 text-amber-700 shrink-0 mt-1" />
            <div>
              <h2 className="text-xl font-bold text-slate-900">Une architecture transposable à d&apos;autres secteurs</h2>
              <p className="mt-1 text-sm text-slate-600 leading-relaxed max-w-2xl">
                Développé d&apos;abord pour les besoins de terrain liés aux Eaux et Forêts, le dispositif d&apos;alerte
                SYSCoDi s&apos;inscrit dans une démarche ouverte aux services techniques, organisations de terrain et
                partenaires opérationnels.
              </p>
            </div>
          </div>
          <Link
            href="/reboisement-pepinieres"
            className="inline-flex items-center gap-2 text-sm font-semibold text-amber-800 hover:text-amber-900 shrink-0"
          >
            <span>Découvrir Reboisement et Pépinières</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </section>
    </PublicSiteLayout>
  );
}
