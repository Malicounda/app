import { useMemo, useState } from "react";

export type RevenueLineGroup = "permis" | "amodiation" | "taxes_abattage" | "contentieux" | "autre";

export interface ArchiveRevenueLine {
  id: string;
  group: RevenueLineGroup;
  label: string;
  amount: number;
}

export interface RevenueBreakdownCampaign {
  key: string;
  label: string;
  permitRevenue: number;
  permitPetiteChasseRevenue: number | null;
  permitGibierEauRevenue: number | null;
  permitGrandeChasseRevenue: number | null;
  taxRevenue: number;
  amodiationRevenue: number;
  licenceAmodiationRevenue: number | null;
  taxeAmodiationRevenue: number | null;
  autresRedevancesRevenue: number | null;
  infractionRevenue: number;
  otherRevenue: number;
  revenueLines: ArchiveRevenueLine[];
}

function formatXof(val: number): string {
  return `${Math.round(val || 0).toLocaleString("fr-FR")} XOF`;
}

function pctOf(part: number | null | undefined, base: number): string {
  if (part === null || part === undefined || base <= 0) return "-";
  return `${((part / base) * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })}%`;
}

export function RevenueHierarchyBreakdown({
  campaigns,
  selectedKey,
  onSelectKey,
  title = "Structure des recettes par grand titre et sous-titre",
}: {
  campaigns: RevenueBreakdownCampaign[];
  selectedKey?: string;
  onSelectKey?: (key: string) => void;
  title?: string;
}) {
  const [internalKey, setInternalKey] = useState<string>("");
  const currentKey = selectedKey ?? internalKey;
  const setKey = onSelectKey ?? setInternalKey;

  const active = useMemo(() => {
    if (campaigns.length === 0) return null;
    return campaigns.find((c) => c.key === currentKey) || campaigns[campaigns.length - 1];
  }, [campaigns, currentKey]);

  if (!active) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-700">
        Aucune ventilation détaillée des recettes disponible pour le moment.
      </div>
    );
  }

  const lines = active.revenueLines || [];
  const permitCustomLines = lines.filter((l) => l.group === "permis");
  const amodCustomLines = lines.filter((l) => l.group === "amodiation");
  const taxLines = lines.filter((l) => l.group === "taxes_abattage");
  const contentieuxLines = lines.filter((l) => l.group === "contentieux");
  const otherCustomLines = lines.filter((l) => l.group === "autre");

  const otherTotal =
    active.otherRevenue > 0
      ? active.otherRevenue
      : otherCustomLines.reduce((s, l) => s + l.amount, 0);

  const totalStreams =
    (active.permitRevenue || 0) +
    (active.amodiationRevenue || 0) +
    (active.taxRevenue || 0) +
    (active.infractionRevenue || 0) +
    otherTotal;

  const hasPermCore =
    active.permitPetiteChasseRevenue !== null ||
    active.permitGibierEauRevenue !== null ||
    active.permitGrandeChasseRevenue !== null;

  const hasAmodCore =
    active.licenceAmodiationRevenue !== null ||
    active.taxeAmodiationRevenue !== null ||
    amodCustomLines.length > 0 ||
    (active.autresRedevancesRevenue ?? 0) > 0;

  return (
    <div className="rounded-xl border border-slate-300 bg-white overflow-hidden">
      <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold text-slate-950">
          {title} ({active.label})
        </span>
        {campaigns.length > 1 && (
          <div className="inline-flex flex-wrap rounded-lg border border-slate-300 bg-white p-0.5">
            {campaigns.map((pt) => (
              <button
                key={pt.key}
                type="button"
                onClick={() => setKey(pt.key)}
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border transition-colors ${
                  active.key === pt.key
                    ? "bg-emerald-100 text-emerald-950 border-emerald-300"
                    : "border-transparent text-slate-800 hover:text-slate-950"
                }`}
              >
                {pt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs text-slate-950 border-collapse">
          <thead className="bg-slate-100/80 border-b border-slate-200">
            <tr className="text-[11px] font-bold uppercase tracking-wide text-slate-700">
              <th className="py-2 px-3.5 text-left">Grand titre / Sous-titre</th>
              <th className="py-2 px-3.5 text-right">Montant (FCFA)</th>
              <th className="py-2 px-3.5 text-right">Part du titre</th>
              <th className="py-2 px-3.5 text-right">Part globale</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {/* 1. Permis de chasse */}
            <tr className="bg-slate-50/80 font-bold text-slate-950">
              <td className="py-2 px-3.5">1. Permis de chasse</td>
              <td className="py-2 px-3.5 text-right tabular-nums">{formatXof(active.permitRevenue)}</td>
              <td className="py-2 px-3.5 text-right tabular-nums">100%</td>
              <td className="py-2 px-3.5 text-right tabular-nums">{pctOf(active.permitRevenue, totalStreams)}</td>
            </tr>
            {hasPermCore && (
              <>
                <tr className="hover:bg-slate-50">
                  <td className="py-1.5 pl-8 pr-3.5 text-slate-800">Petite chasse</td>
                  <td className="py-1.5 px-3.5 text-right tabular-nums">
                    {formatXof(active.permitPetiteChasseRevenue ?? 0)}
                  </td>
                  <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                    {pctOf(active.permitPetiteChasseRevenue, active.permitRevenue)}
                  </td>
                  <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                    {pctOf(active.permitPetiteChasseRevenue, totalStreams)}
                  </td>
                </tr>
                <tr className="hover:bg-slate-50">
                  <td className="py-1.5 pl-8 pr-3.5 text-slate-800">Gibier d'eau</td>
                  <td className="py-1.5 px-3.5 text-right tabular-nums">
                    {formatXof(active.permitGibierEauRevenue ?? 0)}
                  </td>
                  <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                    {pctOf(active.permitGibierEauRevenue, active.permitRevenue)}
                  </td>
                  <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                    {pctOf(active.permitGibierEauRevenue, totalStreams)}
                  </td>
                </tr>
                <tr className="hover:bg-slate-50">
                  <td className="py-1.5 pl-8 pr-3.5 text-slate-800">Grande chasse</td>
                  <td className="py-1.5 px-3.5 text-right tabular-nums">
                    {formatXof(active.permitGrandeChasseRevenue ?? 0)}
                  </td>
                  <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                    {pctOf(active.permitGrandeChasseRevenue, active.permitRevenue)}
                  </td>
                  <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                    {pctOf(active.permitGrandeChasseRevenue, totalStreams)}
                  </td>
                </tr>
              </>
            )}
            {permitCustomLines.map((line) => (
              <tr key={line.id} className="hover:bg-slate-50">
                <td className="py-1.5 pl-8 pr-3.5 text-slate-800">{line.label}</td>
                <td className="py-1.5 px-3.5 text-right tabular-nums">{formatXof(line.amount)}</td>
                <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                  {pctOf(line.amount, active.permitRevenue)}
                </td>
                <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                  {pctOf(line.amount, totalStreams)}
                </td>
              </tr>
            ))}

            {/* 2. Amodiation & Redevances */}
            <tr className="bg-slate-50/80 font-bold text-slate-950">
              <td className="py-2 px-3.5">2. Amodiation et Redevances</td>
              <td className="py-2 px-3.5 text-right tabular-nums">{formatXof(active.amodiationRevenue)}</td>
              <td className="py-2 px-3.5 text-right tabular-nums">100%</td>
              <td className="py-2 px-3.5 text-right tabular-nums">{pctOf(active.amodiationRevenue, totalStreams)}</td>
            </tr>
            {hasAmodCore && (
              <>
                {active.licenceAmodiationRevenue !== null && (
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 pl-8 pr-3.5 text-slate-800">Licence d'amodiation</td>
                    <td className="py-1.5 px-3.5 text-right tabular-nums">
                      {formatXof(active.licenceAmodiationRevenue)}
                    </td>
                    <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                      {pctOf(active.licenceAmodiationRevenue, active.amodiationRevenue)}
                    </td>
                    <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                      {pctOf(active.licenceAmodiationRevenue, totalStreams)}
                    </td>
                  </tr>
                )}
                {active.taxeAmodiationRevenue !== null && (
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 pl-8 pr-3.5 text-slate-800">Taxe d'amodiation</td>
                    <td className="py-1.5 px-3.5 text-right tabular-nums">
                      {formatXof(active.taxeAmodiationRevenue)}
                    </td>
                    <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                      {pctOf(active.taxeAmodiationRevenue, active.amodiationRevenue)}
                    </td>
                    <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                      {pctOf(active.taxeAmodiationRevenue, totalStreams)}
                    </td>
                  </tr>
                )}
                {amodCustomLines.length > 0 ? (
                  amodCustomLines.map((line) => (
                    <tr key={line.id} className="hover:bg-slate-50">
                      <td className="py-1.5 pl-8 pr-3.5 text-slate-800">{line.label}</td>
                      <td className="py-1.5 px-3.5 text-right tabular-nums">{formatXof(line.amount)}</td>
                      <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                        {pctOf(line.amount, active.amodiationRevenue)}
                      </td>
                      <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                        {pctOf(line.amount, totalStreams)}
                      </td>
                    </tr>
                  ))
                ) : (active.autresRedevancesRevenue ?? 0) > 0 ? (
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 pl-8 pr-3.5 text-slate-800">Autres redevances et attestations</td>
                    <td className="py-1.5 px-3.5 text-right tabular-nums">
                      {formatXof(active.autresRedevancesRevenue ?? 0)}
                    </td>
                    <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                      {pctOf(active.autresRedevancesRevenue, active.amodiationRevenue)}
                    </td>
                    <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                      {pctOf(active.autresRedevancesRevenue, totalStreams)}
                    </td>
                  </tr>
                ) : null}
              </>
            )}

            {/* 3. Taxes d'abattage */}
            <tr className="bg-slate-50/80 font-bold text-slate-950">
              <td className="py-2 px-3.5">3. Taxes d'abattage</td>
              <td className="py-2 px-3.5 text-right tabular-nums">{formatXof(active.taxRevenue)}</td>
              <td className="py-2 px-3.5 text-right tabular-nums">100%</td>
              <td className="py-2 px-3.5 text-right tabular-nums">{pctOf(active.taxRevenue, totalStreams)}</td>
            </tr>
            {taxLines.map((line) => (
              <tr key={line.id} className="hover:bg-slate-50">
                <td className="py-1.5 pl-8 pr-3.5 text-slate-800">{line.label}</td>
                <td className="py-1.5 px-3.5 text-right tabular-nums">{formatXof(line.amount)}</td>
                <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                  {pctOf(line.amount, active.taxRevenue)}
                </td>
                <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                  {pctOf(line.amount, totalStreams)}
                </td>
              </tr>
            ))}

            {/* 4. Contentieux */}
            <tr className="bg-slate-50/80 font-bold text-slate-950">
              <td className="py-2 px-3.5">4. Contentieux (Infractions et transactions)</td>
              <td className="py-2 px-3.5 text-right tabular-nums">{formatXof(active.infractionRevenue)}</td>
              <td className="py-2 px-3.5 text-right tabular-nums">100%</td>
              <td className="py-2 px-3.5 text-right tabular-nums">{pctOf(active.infractionRevenue, totalStreams)}</td>
            </tr>
            {contentieuxLines.map((line) => (
              <tr key={line.id} className="hover:bg-slate-50">
                <td className="py-1.5 pl-8 pr-3.5 text-slate-800">{line.label}</td>
                <td className="py-1.5 px-3.5 text-right tabular-nums">{formatXof(line.amount)}</td>
                <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                  {pctOf(line.amount, active.infractionRevenue)}
                </td>
                <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                  {pctOf(line.amount, totalStreams)}
                </td>
              </tr>
            ))}

            {/* 5. Autres recettes personnalisées (affiché dynamiquement si des lignes existent) */}
            {otherCustomLines.length > 0 && (
              <>
                <tr className="bg-slate-50/80 font-bold text-slate-950">
                  <td className="py-2 px-3.5">5. Autres recettes personnalisées</td>
                  <td className="py-2 px-3.5 text-right tabular-nums">{formatXof(otherTotal)}</td>
                  <td className="py-2 px-3.5 text-right tabular-nums">100%</td>
                  <td className="py-2 px-3.5 text-right tabular-nums">{pctOf(otherTotal, totalStreams)}</td>
                </tr>
                {otherCustomLines.map((line) => (
                  <tr key={line.id} className="hover:bg-slate-50">
                    <td className="py-1.5 pl-8 pr-3.5 text-slate-800">{line.label}</td>
                    <td className="py-1.5 px-3.5 text-right tabular-nums">{formatXof(line.amount)}</td>
                    <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                      {pctOf(line.amount, otherTotal)}
                    </td>
                    <td className="py-1.5 px-3.5 text-right tabular-nums text-slate-700">
                      {pctOf(line.amount, totalStreams)}
                    </td>
                  </tr>
                ))}
              </>
            )}
          </tbody>
          <tfoot className="border-t-2 border-slate-300 font-bold text-slate-950">
            <tr className="bg-emerald-50">
              <td className="py-2.5 px-3.5">TOTAL DES RECETTES VENTILÉES</td>
              <td className="py-2.5 px-3.5 text-right tabular-nums">{formatXof(totalStreams)}</td>
              <td className="py-2.5 px-3.5 text-right tabular-nums">-</td>
              <td className="py-2.5 px-3.5 text-right tabular-nums">100%</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
