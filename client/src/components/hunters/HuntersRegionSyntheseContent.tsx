import { useMemo, useState } from "react";
import { ArrowRight, MapPin } from "lucide-react";
import { isHunterProfileIncomplete } from "@/components/hunters/ToCompleteBadge";

export function normalizeHunterGeoKey(val: string): string {
  return String(val || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

export function getHunterRegistrationRegion(h: any): string {
  const snap = String(h?.registrationRegion || h?.createdByRegionSnapshot || "").trim();
  if (snap) return snap;
  if (String(h?.registeredBy || "").trim().toLowerCase() === "admin") {
    return "Administration centrale";
  }
  return "";
}

export function getHunterRegistrationDepartement(h: any): string {
  return String(h?.registrationDepartement || h?.createdByDepartementSnapshot || "").trim();
}

interface HuntersRegionSyntheseContentProps {
  hunters: any[];
  isLoading?: boolean;
  /** Optionnel : si fourni, cliquer sur une région d'enregistrement filtre la liste appelante. */
  onSelectRegistrationRegion?: (regionLabel: string) => void;
  /** Mode compact (modale) ou pleine page (onglet SuperAdmin). */
  scrollableListClassName?: string;
}

export default function HuntersRegionSyntheseContent({
  hunters,
  isLoading = false,
  onSelectRegistrationRegion,
  scrollableListClassName = "flex-1 min-h-0 overflow-y-auto pr-1",
}: HuntersRegionSyntheseContentProps) {
  const [syntheseView, setSyntheseView] = useState<"registered" | "residence" | "mobility">("registered");

  const stats = useMemo(() => {
    const source = Array.isArray(hunters) ? hunters : [];
    const total = source.length;
    let activeCount = 0;
    let incompleteCount = 0;
    let mobileCount = 0;

    const regMap = new Map<string, { label: string; count: number }>();
    const resMap = new Map<string, { label: string; count: number }>();
    const flowMap = new Map<string, { from: string; to: string; count: number }>();

    source.forEach((h: any) => {
      if (h?.isActive) activeCount += 1;
      if (isHunterProfileIncomplete(h)) incompleteCount += 1;

      const regLabel = getHunterRegistrationRegion(h) || "Non renseignée";
      const regKey = normalizeHunterGeoKey(regLabel);
      const prevReg = regMap.get(regKey);
      if (prevReg) prevReg.count += 1;
      else regMap.set(regKey, { label: regLabel, count: 1 });

      const resLabel = String(h?.region || "").trim() || "Non renseignée";
      const resKey = normalizeHunterGeoKey(resLabel);
      const prevRes = resMap.get(resKey);
      if (prevRes) prevRes.count += 1;
      else resMap.set(resKey, { label: resLabel, count: 1 });

      const rawReg = String(h?.registrationRegion || h?.createdByRegionSnapshot || "").trim();
      const rawRes = String(h?.region || "").trim();
      if (rawReg && rawRes && normalizeHunterGeoKey(rawReg) !== normalizeHunterGeoKey(rawRes)) {
        mobileCount += 1;
        const flowKey = `${normalizeHunterGeoKey(rawRes)}->${normalizeHunterGeoKey(rawReg)}`;
        const prevFlow = flowMap.get(flowKey);
        if (prevFlow) prevFlow.count += 1;
        else flowMap.set(flowKey, { from: rawRes, to: rawReg, count: 1 });
      }
    });

    const sortDesc = (a: { label: string; count: number }, b: { label: string; count: number }) =>
      b.count - a.count || a.label.localeCompare(b.label, "fr");

    return {
      total,
      activeCount,
      incompleteCount,
      mobileCount,
      byRegistrationRegion: Array.from(regMap.values()).sort(sortDesc),
      byResidenceRegion: Array.from(resMap.values()).sort(sortDesc),
      mobilityFlows: Array.from(flowMap.values()).sort(
        (a, b) => b.count - a.count || a.from.localeCompare(b.from, "fr")
      ),
    };
  }, [hunters]);

  if (isLoading) {
    return (
      <div className="py-10 text-center text-xs text-muted-foreground">
        Chargement de la synthèse des chasseurs par région...
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-0 flex-1 space-y-3">
      {/* 4 cartes synthétiques centrées (standard SCODI) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0">
        <div className="rounded-xl border border-border bg-card p-3 flex flex-col items-center justify-center text-center">
          <span className="text-[11px] font-medium text-muted-foreground">Total chasseurs</span>
          <span className="text-xl font-bold text-foreground tabular-nums mt-0.5">
            {stats.total}
          </span>
        </div>
        <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/60 dark:bg-emerald-950/30 dark:border-emerald-800/60 p-3 flex flex-col items-center justify-center text-center">
          <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">Comptes actifs</span>
          <span className="text-xl font-bold text-emerald-900 dark:text-emerald-200 tabular-nums mt-0.5">
            {stats.activeCount}
          </span>
        </div>
        <div className="rounded-xl border border-amber-200/80 bg-amber-50/60 dark:bg-amber-950/30 dark:border-amber-800/60 p-3 flex flex-col items-center justify-center text-center">
          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">À compléter</span>
          <span className="text-xl font-bold text-amber-900 dark:text-amber-200 tabular-nums mt-0.5">
            {stats.incompleteCount}
          </span>
        </div>
        <div className="rounded-xl border border-blue-200/80 bg-blue-50/60 dark:bg-blue-950/30 dark:border-blue-800/60 p-3 flex flex-col items-center justify-center text-center">
          <span className="text-[11px] font-medium text-blue-700 dark:text-blue-300">En mobilité</span>
          <span className="text-xl font-bold text-blue-900 dark:text-blue-200 tabular-nums mt-0.5">
            {stats.mobileCount}
          </span>
        </div>
      </div>

      {/* Sélecteur de vue interne */}
      <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-border shrink-0">
        {(
          [
            { key: "registered", label: "Enregistrés par région" },
            { key: "residence", label: "Domiciliés par région" },
            { key: "mobility", label: `Mobilité (${stats.mobileCount})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setSyntheseView(tab.key)}
            className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              syntheseView === tab.key
                ? "bg-emerald-700 text-white shadow-2xs"
                : "bg-muted text-foreground hover:bg-muted/80"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Contenu */}
      <div className={`${scrollableListClassName} space-y-2`}>
        {syntheseView === "registered" && (
          <>
            <p className="text-[11px] text-muted-foreground">
              {onSelectRegistrationRegion
                ? "Nombre de chasseurs enregistrés par chaque région. Cliquez sur une région pour filtrer la liste."
                : "Nombre de chasseurs enregistrés par chaque région (selon l'agent ou le service d'enregistrement)."}
            </p>
            {stats.byRegistrationRegion.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-6">Aucune donnée disponible.</p>
            ) : (
              stats.byRegistrationRegion.map((item) => {
                const pct = stats.total > 0 ? Math.round((item.count / stats.total) * 100) : 0;
                const clickable = Boolean(onSelectRegistrationRegion) && item.label !== "Non renseignée";
                return (
                  <button
                    key={item.label}
                    type="button"
                    disabled={!clickable}
                    onClick={() => {
                      if (clickable) onSelectRegistrationRegion?.(item.label);
                    }}
                    className={`w-full text-left rounded-lg border border-border bg-card p-2.5 transition-colors space-y-1.5 ${
                      clickable
                        ? "hover:bg-emerald-50/70 dark:hover:bg-emerald-950/30 hover:border-emerald-400 cursor-pointer"
                        : "cursor-default"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-foreground flex items-center gap-1.5 truncate">
                        <MapPin className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      <span className="font-bold text-foreground tabular-nums whitespace-nowrap shrink-0">
                        {item.count} ({pct} %)
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-600"
                        style={{ width: `${Math.max(2, pct)}%` }}
                      />
                    </div>
                  </button>
                );
              })
            )}
          </>
        )}

        {syntheseView === "residence" && (
          <>
            <p className="text-[11px] text-muted-foreground">
              Nombre de chasseurs domiciliés dans chaque région (résidence déclarée sur la fiche chasseur).
            </p>
            {stats.byResidenceRegion.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-6">Aucune donnée disponible.</p>
            ) : (
              stats.byResidenceRegion.map((item) => {
                const pct = stats.total > 0 ? Math.round((item.count / stats.total) * 100) : 0;
                return (
                  <div
                    key={item.label}
                    className="rounded-lg border border-border bg-card p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-foreground flex items-center gap-1.5 truncate">
                        <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      <span className="font-bold text-foreground tabular-nums whitespace-nowrap shrink-0">
                        {item.count} ({pct} %)
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full rounded-full bg-slate-600 dark:bg-slate-400"
                        style={{ width: `${Math.max(2, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </>
        )}

        {syntheseView === "mobility" && (
          <>
            <p className="text-[11px] text-muted-foreground">
              Chasseurs dont la région de domicile diffère de la région d&apos;enregistrement (suivi des flux inter-régionaux).
            </p>
            {stats.mobilityFlows.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-6">
                Aucune mobilité inter-régionale détectée pour le moment.
              </p>
            ) : (
              stats.mobilityFlows.map((flow) => {
                const pct =
                  stats.mobileCount > 0 ? Math.round((flow.count / stats.mobileCount) * 100) : 0;
                return (
                  <div
                    key={`${flow.from}-${flow.to}`}
                    className="rounded-lg border border-blue-200/80 dark:border-blue-800/60 bg-blue-50/30 dark:bg-blue-950/25 p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-foreground flex items-center gap-1.5 min-w-0">
                        <span className="truncate">{flow.from}</span>
                        <ArrowRight className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                        <span className="truncate text-emerald-800 dark:text-emerald-300">{flow.to}</span>
                      </span>
                      <span className="font-bold text-blue-900 dark:text-blue-200 tabular-nums whitespace-nowrap shrink-0">
                        {flow.count} chasseur{flow.count > 1 ? "s" : ""} ({pct} %)
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-blue-100 dark:bg-blue-900/40 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-blue-600"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </>
        )}
      </div>
    </div>
  );
}
