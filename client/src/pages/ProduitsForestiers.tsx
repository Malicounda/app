import React from "react";
import { Link } from "wouter";
import { ArrowRight, FileText, Package, Trees, TrendingUp } from "lucide-react";
import PublicSiteLayout from "@/components/public/PublicSiteLayout";
import { usePageSeo } from "@/hooks/usePageSeo";

export default function ProduitsForestiers() {
  usePageSeo("/produits-forestiers");

  return (
    <PublicSiteLayout>
      <section className="bg-gradient-to-br from-teal-800 via-teal-700 to-cyan-800 text-white py-14 sm:py-18">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <p className="inline-flex items-center rounded-full bg-white/15 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-teal-100">
            Domaine Eaux et Forêts · Module en développement
          </p>
          <div className="mt-4 flex items-center gap-4">
            <Trees className="w-11 h-11 shrink-0" />
            <div>
              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight">
                Produits Forestiers - Circulation, Traçabilité &amp; Économie Forestière
              </h1>
              <p className="mt-2 text-teal-100 text-lg">
                Circulation des produits forestiers, économie circulaire, CITES et gestion durable
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
        <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-sm">
          <h2 className="text-2xl font-bold text-slate-900 mb-3">
            Circulation des produits forestiers, économie forestière et durabilité
          </h2>
          <p className="text-slate-600 text-base sm:text-lg leading-relaxed">
            Ce module conçu dans le cadre de l&apos;initiative SYSCoDi vise à structurer le suivi de la circulation des
            produits forestiers, à renforcer la traçabilité des ressources forestières et des essences encadrées
            (y compris au regard des exigences CITES), et à soutenir l&apos;économie forestière, l&apos;économie
            circulaire et la gestion durable.
          </p>
        </div>

        <div className="grid md:grid-cols-3 gap-6">
          <article className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
            <div className="w-12 h-12 bg-teal-50 rounded-xl flex items-center justify-center mb-4">
              <FileText className="w-6 h-6 text-teal-700" />
            </div>
            <h3 className="text-lg font-semibold text-slate-900 mb-2">Permis de circulation</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Structuration et suivi numérique des autorisations de circulation pour le transport des produits
              forestiers.
            </p>
          </article>

          <article className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
            <div className="w-12 h-12 bg-teal-50 rounded-xl flex items-center justify-center mb-4">
              <TrendingUp className="w-6 h-6 text-teal-700" />
            </div>
            <h3 className="text-lg font-semibold text-slate-900 mb-2">Suivi et traçabilité</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Suivi géolocalisé des mouvements et contrôles de cohérence tout au long de la chaîne de transport.
            </p>
          </article>

          <article className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
            <div className="w-12 h-12 bg-teal-50 rounded-xl flex items-center justify-center mb-4">
              <Package className="w-6 h-6 text-teal-700" />
            </div>
            <h3 className="text-lg font-semibold text-slate-900 mb-2">Inventaire, CITES &amp; économie circulaire</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Consolidation des stocks, appui aux ingénieurs des travaux et indicateurs pour la gestion durable,
              l&apos;économie forestière et l&apos;économie circulaire.
            </p>
          </article>
        </div>

        <div className="bg-gradient-to-r from-teal-700 to-cyan-700 rounded-2xl p-6 sm:p-8 text-white flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-xl font-bold">Module en cours de développement</h3>
            <p className="mt-1 text-teal-50 text-sm sm:text-base max-w-2xl">
              Cette brique est développée progressivement par SYSCoDi afin de compléter les modules déjà opérationnels.
            </p>
          </div>
          <Link
            href="/reboisement-pepinieres"
            className="inline-flex items-center gap-2 bg-white text-teal-800 px-5 py-2.5 rounded-lg font-semibold text-sm hover:bg-teal-50 transition-colors shrink-0"
          >
            <span>Voir Reboisement & Pépinières</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </section>
    </PublicSiteLayout>
  );
}
