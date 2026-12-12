import React from "react";
import { ArrowRight, CheckCircle2, Compass, Layers, Shield } from "lucide-react";
import { isChasseAPK } from "@/utils/environment";

interface ApkFirstRunIntroProps {
  onContinue: () => void;
}

const CAPABILITIES = [
  "La gestion des activités et des opérations de terrain.",
  "Le suivi des équipes et la coordination des interventions.",
  "La collecte et la centralisation fiable des données de terrain.",
  "La géolocalisation et la connaissance du territoire.",
  "La gestion des alertes et des signalements.",
  "La production de rapports et de tableaux de bord.",
  "L'aide à la décision et le pilotage des activités.",
];

export default function ApkFirstRunIntro({ onContinue }: ApkFirstRunIntroProps) {
  const isChasse = isChasseAPK();
  const appLabel = isChasse ? "SN Chasse" : "EF Alerte";
  const appSubtitle = isChasse
    ? "Application mobile dédiée au suivi de la chasse, des permis et des activités cynégétiques."
    : "Application mobile dédiée aux alertes environnementales et aux signalements géolocalisés sur le terrain.";

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-slate-50 text-slate-900">
      {/* Contenu scrollable respectant les marges caméra / barre d'état */}
      <div
        className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-4 sm:px-6"
        style={{
          WebkitOverflowScrolling: "touch",
          paddingTop: "max(calc(env(safe-area-inset-top, 0px) + 1rem), 2.75rem)",
          paddingBottom: "1.5rem",
        }}
      >
        <div className="max-w-xl mx-auto space-y-5">
          {/* En-tête de présentation sans barre de navigation Web */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
            <div className="flex items-center gap-3.5">
              <img
                src="/syscodi-logo-flat.webp"
                alt="Logo SYSCoDi"
                width={48}
                height={48}
                decoding="async"
                className="w-12 h-12 rounded-xl object-contain bg-slate-50 border border-slate-200 p-1 shrink-0"
              />
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                  Initiative numérique
                </p>
                <h1 className="text-xl font-extrabold text-slate-900 leading-tight mt-0.5">
                  SYSCoDi - Système de Contrôle et de Digitalisation
                </h1>
              </div>
            </div>

            <p className="mt-4 text-sm text-slate-600 leading-relaxed">
              Des solutions numériques conçues à partir des réalités du terrain pour améliorer la gestion des données,
              le suivi des activités, la coordination des équipes et l&apos;aide à la décision.
            </p>

            <div className="mt-4 rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5">
              <p className="text-xs font-semibold text-emerald-900">{appLabel}</p>
              <p className="text-xs text-emerald-800/90 mt-0.5 leading-relaxed">{appSubtitle}</p>
            </div>
          </div>

          <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <div className="flex items-center gap-2.5">
              <Compass className="w-5 h-5 text-emerald-700 shrink-0" />
              <h2 className="text-base font-bold text-slate-900">
                Une approche construite à partir des réalités opérationnelles
              </h2>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              SYSCoDi est une initiative numérique dédiée à la conception et au développement de solutions
              numériques adaptées aux réalités des administrations, des organisations et des services opérationnels.
            </p>
            <p className="text-sm text-slate-600 leading-relaxed">
              La première expérience de cette initiative s&apos;inscrit dans le domaine des Eaux et Forêts autour de la
              gestion de la chasse, des alertes de terrain, des produits forestiers et du suivi du reboisement.
            </p>
          </section>

          <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <div className="flex items-center gap-2.5">
              <Layers className="w-5 h-5 text-emerald-700 shrink-0" />
              <h2 className="text-base font-bold text-slate-900">
                Des technologies adaptées aux missions de terrain
              </h2>
            </div>
            <ul className="space-y-2">
              {CAPABILITIES.map((item) => (
                <li key={item} className="flex items-start gap-2 text-sm text-slate-700 leading-snug">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-2.5">
            <div className="flex items-center gap-2.5">
              <Shield className="w-5 h-5 text-emerald-700 shrink-0" />
              <h2 className="text-base font-bold text-slate-900">Vision multisectorielle</h2>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Cette démarche vise à accompagner la modernisation opérationnelle et à favoriser des collaborations avec les administrations,
              services publics et organisations techniques.
            </p>
          </section>
        </div>
      </div>

      {/* Pied fixe toujours visible avec bouton Suivant */}
      <div
        className="shrink-0 bg-white border-t border-slate-200 px-4 sm:px-6 pt-3 shadow-[0_-4px_16px_rgba(15,23,42,0.06)]"
        style={{
          paddingBottom: "max(calc(env(safe-area-inset-bottom, 0px) + 0.9rem), 1.5rem)",
        }}
      >
        <div className="max-w-xl mx-auto">
          <button
            type="button"
            onClick={onContinue}
            className="w-full h-12 rounded-xl bg-emerald-700 hover:bg-emerald-800 active:scale-[0.99] text-white font-semibold text-base shadow-sm flex items-center justify-center gap-2 transition-all"
          >
            <span>Suivant</span>
            <ArrowRight className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
