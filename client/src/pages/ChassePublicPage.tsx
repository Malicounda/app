import React from "react";
import { Link, useLocation } from "wouter";
import { ArrowRight, Compass, FileCheck2, MapPin, ShieldCheck, Smartphone } from "lucide-react";
import PublicSiteLayout from "@/components/public/PublicSiteLayout";
import { usePageSeo } from "@/hooks/usePageSeo";

export default function ChassePublicPage() {
  usePageSeo("/chasse");
  const [, setLocation] = useLocation();

  return (
    <PublicSiteLayout>
      <section className="bg-gradient-to-br from-emerald-900 via-emerald-800 to-green-800 text-white py-14 sm:py-18">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <p className="inline-flex items-center rounded-full bg-white/15 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-emerald-100">
            Domaine Eaux et Forêts · Solution SYSCoDi
          </p>
          <h1 className="mt-4 text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight">
            Gestion de la Chasse - Module SN Chasse
          </h1>
          <p className="mt-4 max-w-3xl text-lg text-emerald-100 leading-relaxed">
            Un environnement numérique conçu par SYSCoDi pour structurer les demandes de permis de chasse, le carnet de
            chasse numérique, le suivi des zones de chasse, la lutte contre le braconnage et la préservation de la
            biodiversité.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                try {
                  localStorage.setItem("domain", "CHASSE");
                } catch {}
                setLocation("/login");
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-3 text-sm font-semibold text-emerald-900 shadow hover:bg-emerald-50 transition-colors"
            >
              <span>Accéder à l&apos;espace Chasse</span>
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

      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          <article className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
            <FileCheck2 className="w-8 h-8 text-emerald-700" />
            <h2 className="mt-4 text-lg font-semibold text-slate-900">Permis et carnet de chasse</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Structuration des demandes de permis de chasse, tenue du carnet de chasse et suivi des validations par les
              agents et ingénieurs des travaux.
            </p>
          </article>

          <article className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
            <ShieldCheck className="w-8 h-8 text-emerald-700" />
            <h2 className="mt-4 text-lg font-semibold text-slate-900">CITES, biodiversité et taxes</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Suivi des taxes d&apos;abattage et quittances, contrôle des espèces en cohérence avec les référentiels
              CITES et la Convention sur la biodiversité.
            </p>
          </article>

          <article className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
            <MapPin className="w-8 h-8 text-emerald-700" />
            <h2 className="mt-4 text-lg font-semibold text-slate-900">Zones de chasse et anti-braconnage</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Suivi territorial des zones de chasse et zones amodiées, co-conservation et lutte contre le braconnage en
              lien avec les campagnes.
            </p>
          </article>

          <article className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
            <Smartphone className="w-8 h-8 text-emerald-700" />
            <h2 className="mt-4 text-lg font-semibold text-slate-900">Web PWA ET SN Chasse</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Accessible sur navigateur HTTPS et via l&apos;application mobile compagnon SN Chasse, avec reprise en cas
              de connexion intermittente.
            </p>
          </article>
        </div>

        <div className="mt-10 bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <Compass className="w-7 h-7 text-emerald-700 shrink-0 mt-1" />
            <div>
              <h2 className="text-xl font-bold text-slate-900">Accès réservé aux utilisateurs habilités</h2>
              <p className="mt-1 text-sm text-slate-600 leading-relaxed max-w-2xl">
                Les interfaces de gestion des dossiers, des comptes et des statistiques sont accessibles uniquement sur
                authentification. SYSCoDi est une initiative numérique conçue pour accompagner les équipes
                opérationnelles.
              </p>
            </div>
          </div>
          <Link
            href="/alertes"
            className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-800 hover:text-emerald-900 shrink-0"
          >
            <span>Découvrir le module Alertes</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </section>
    </PublicSiteLayout>
  );
}
