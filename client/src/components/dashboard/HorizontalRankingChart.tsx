import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface HorizontalRankingItem {
  label: string;
  value: number;
}

export interface HorizontalRankingChartProps {
  title: string;
  subtitle: string;
  boxedSubtitle?: boolean;
  items: HorizontalRankingItem[];
  limit: number | "all";
  onLimitChange: (next: number | "all") => void;
  emptyMessage: string;
}

export function HorizontalRankingChart({
  title,
  subtitle,
  boxedSubtitle = false,
  items,
  limit,
  onLimitChange,
  emptyMessage,
}: HorizontalRankingChartProps) {
  const [customVal, setCustomVal] = useState<string>("");
  const presets: Array<number | "all"> = [3, 5, 7, 10, "all"];

  const sorted = useMemo(
    () =>
      items
        .filter((it) => it.value > 0)
        .slice()
        .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "fr")),
    [items]
  );

  const displayed = useMemo(
    () => (limit === "all" ? sorted : sorted.slice(0, Math.max(1, limit))),
    [sorted, limit]
  );

  const chartHeight = Math.max(240, displayed.length * 46 + 32);

  return (
    <div className="p-4 sm:p-6 space-y-4 bg-white text-slate-950">
      {/* Barre de classement : Top 3 / 5 / 7 / 10 / Toutes / Au choix */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 print:hidden">
        <span className="text-xs font-bold uppercase tracking-wider text-slate-900">
          Classement :
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {presets.map((p) => {
            const active = limit === p;
            return (
              <button
                key={String(p)}
                type="button"
                onClick={() => {
                  setCustomVal("");
                  onLimitChange(p);
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                  active
                    ? "bg-emerald-800 text-white border-emerald-800"
                    : "bg-white text-slate-900 border-slate-300 hover:bg-slate-100"
                }`}
              >
                {p === "all" ? "Toutes" : `Top ${p}`}
              </button>
            );
          })}
          <div className="flex items-center gap-1.5 ml-1">
            <span className="text-xs font-semibold text-slate-800 whitespace-nowrap">Au choix :</span>
            <input
              type="number"
              min={1}
              max={100}
              inputMode="numeric"
              value={customVal}
              placeholder="N"
              onChange={(e) => {
                const raw = e.target.value;
                setCustomVal(raw);
                const parsed = parseInt(raw, 10);
                if (Number.isFinite(parsed) && parsed >= 1) {
                  onLimitChange(Math.min(100, parsed));
                }
              }}
              className="w-16 h-7 px-2 rounded-md border border-slate-300 text-xs font-semibold text-slate-950 bg-white focus:outline-none focus:border-emerald-700 tabular-nums"
            />
          </div>
        </div>
      </div>

      {/* Titre + sous-titre propres (sans graduations X en haut ni légende Figure/Source en bas) */}
      <div className="text-center space-y-1.5">
        <h3 className="text-base sm:text-lg font-bold text-slate-950">{title}</h3>
        <div>
          <span
            className={
              boxedSubtitle
                ? "inline-block px-3 py-0.5 border-2 border-[#4b7cb6] text-xs sm:text-sm font-bold text-slate-950"
                : "text-xs sm:text-sm font-bold text-slate-900"
            }
          >
            {subtitle}
          </span>
        </div>
      </div>

      {displayed.length === 0 ? (
        <div className="py-12 text-center text-xs sm:text-sm font-medium text-slate-700">
          {emptyMessage}
        </div>
      ) : (
        <div className="w-full overflow-x-auto">
          <div style={{ width: "100%", minWidth: 360, height: chartHeight }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={displayed}
                layout="vertical"
                margin={{ top: 8, right: 72, left: 12, bottom: 8 }}
                barCategoryGap="24%"
              >
                <CartesianGrid horizontal={false} vertical stroke="#e2e8f0" />
                <XAxis
                  type="number"
                  hide
                  domain={[0, (dataMax: number) => Math.max(1, Math.ceil(dataMax * 1.16))]}
                />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={150}
                  tick={{ fill: "#0f172a", fontSize: 13, fontWeight: 500 }}
                  axisLine={{ stroke: "#cbd5e1" }}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: "rgba(15, 23, 42, 0.04)" }}
                  formatter={(v: any) => [`${Number(v || 0).toLocaleString("fr-FR")} pièces`, "Abattages"]}
                  contentStyle={{
                    borderRadius: 8,
                    borderColor: "#cbd5e1",
                    fontSize: 12,
                    color: "#0f172a",
                    backgroundColor: "#ffffff",
                  }}
                />
                <Bar dataKey="value" fill="#4b7cb6" barSize={26} radius={[0, 3, 3, 0]}>
                  <LabelList
                    dataKey="value"
                    position="right"
                    offset={8}
                    formatter={(v: any) => Number(v || 0).toLocaleString("fr-FR")}
                    style={{ fill: "#0f172a", fontSize: 13, fontWeight: 600 }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}
