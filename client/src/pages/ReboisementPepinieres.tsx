import React from "react";
import { Link, useLocation } from "wouter";
import { ArrowRight, Calendar, MapPin, Sprout, Users } from "lucide-react";
import PublicSiteLayout from "@/components/public/PublicSiteLayout";
import { usePageSeo } from "@/hooks/usePageSeo";

export default function ReboisementPepinieres() {
  usePageSeo("/reboisement-pepinieres");
  const [, setLocation] = useLocation();

  const openReboisementLogin = () => {
    try {
      localStorage.setItem("domain", "REBOISEMENT");
    } catch {}
    setLocation("/reboisement-login");
  };

  return (
    <PublicSiteLayout>
      <section className="bg-gradient-to-br from-green-800 via-emerald-700 to-green-700 text-white py-14 sm:py-18">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <p className="inline-flex items-center rounded-full bg-white/15 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-green-100">
            Domaine Eaux et Forêts · Solution SYSCoDi
          </p>
          <div className="mt-4 flex items-center gap-4">
            <Sprout className="w-11 h-11 shrink-0" />
            <div>
              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight">
                Reboisement, Pépinières &amp; Suivi de la Conservation
              </h1>
              <p className="mt-2 text-green-100 text-lg">
                Gestion des pépinières, suivi d&apos;activités, biodiversité, environnement et co-conservation
              </p>
            </div>
          </div>
          <div className="mt-7 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={openReboisementLogin}
              className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-3 text-sm font-semibold text-green-900 shadow hover:bg-green-50 transition-colors"
            >
              <span>Accéder à l&apos;espace Reboisement</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-lg border border-white/40 px-5 py-3 text-sm font-semibold text-white hover:bg-white/10 transition-colors"
            >
              Retour à l&apos;accueil SYSCoDi
            </Link>
          </div>
        </div>
      </section>

      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
        <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-sm">
          <h2 className="text-2xl font-bold text-slate-900 mb-3">
            Gestion des pépinières, suivi d&apos;activités et co-conservation
          </h2>
          <p className="text-slate-600 text-base sm:text-lg leading-relaxed">
            Ce module développé par SYSCoDi facilite la gestion des pépinières, les demandes de plants et le suivi
            d&apos;activités de reboisement avec les ingénieurs des travaux, collectivités et acteurs locaux, en appui
            à la conservation, à la co-conservation, à la biodiversité et à la gestion durable de l&apos;environnement
            (Convention sur la biodiversité).
          </p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
          <article className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
            <div className="w-12 h-12 bg-green-50 rounded-xl flex items-center justify-center mb-4">
              <Sprout className="w-6 h-6 text-green-700" />
            </div>
            <h3 className="text-lg font-semibold text-slate-900 mb-2">Demande de plants</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Enregistrement structuré des besoins en espèces et quantités de plants auprès des pépinières suivies.
            </p>
          </article>

          <article className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
            <div className="w-12 h-12 bg-green-50 rounded-xl flex items-center justify-center mb-4">
              <MapPin className="w-6 h-6 text-green-700" />
            </div>
            <h3 className="text-lg font-semibold text-slate-900 mb-2">Localisation</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Repérage cartographique des pépinières et des parcelles dédiées aux opérations de reboisement.
            </p>
          </article>

          <article className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
            <div className="w-12 h-12 bg-green-50 rounded-xl flex items-center justify-center mb-4">
              <Calendar className="w-6 h-6 text-green-700" />
            </div>
            <h3 className="text-lg font-semibold text-slate-900 mb-2">Suivi des plantations</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Calendrier des campagnes, suivi des taux de survie et consolidation des bilans par période.
            </p>
          </article>

          <article className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
            <div className="w-12 h-12 bg-green-50 rounded-xl flex items-center justify-center mb-4">
              <Users className="w-6 h-6 text-green-700" />
            </div>
            <h3 className="text-lg font-semibold text-slate-900 mb-2">Co-conservation &amp; biodiversité</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Coordination des campagnes de plantation avec les groupements, ingénieurs des travaux et partenaires pour
              la conservation durable.
            </p>
          </article>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <p className="text-sm text-slate-600 max-w-2xl">
            Les tableaux de bord de gestion et de suivi du module Reboisement sont réservés aux comptes habilités.
          </p>
          <Link
            href="/chasse"
            className="inline-flex items-center gap-2 text-sm font-semibold text-green-800 hover:text-green-900 shrink-0"
          >
            <span>Découvrir le module Chasse</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </section>
    </PublicSiteLayout>
  );
}
