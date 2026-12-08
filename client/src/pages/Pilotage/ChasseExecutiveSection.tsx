import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  BarChart3,
  Crosshair,
  FileCheck,
  Gavel,
  PieChart as PieChartIcon,
  Shield,
  Target,
  Users,
  Wallet,
} from "lucide-react";
import { FaDrawPolygon } from "react-icons/fa";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface ZoneAmodieeItem {
  id: number;
  name: string;
  status: string;
  region: string;
  departement: string;
  arrondissement: string;
  commune: string;
  responsibleName: string;
  responsiblePhone: string;
  surfaceHa: number;
  guidesCount: number;
  trackersCount: number;
}

export interface TerritorialMonthlyFluxRow {
  monthKey: string;
  label: string;
  huntersCoutumier: number;
  huntersResident: number;
  huntersTouriste: number;
  huntersTouriste7?: number;
  huntersTouriste15?: number;
  huntersTouriste30?: number;
  huntersTotal: number;
  permitsTotal: number;
}

export interface ChasseKpiData {
  totalHunters: number;
  totalGuides: number;
  totalPisteurs?: number;
  totalPermits: number;
  activePermits: number;
  expiredPermits: number;
  pendingRequests: number;
  approvedRequests: number;
  rejectedRequests: number;
  permitsRevenue: number;
  taxesCount: number;
  taxesRevenue: number;
  totalRevenue: number;
  infractionsCount: number;
  infractionsAmount: number;
  amodieesCount?: number;
  amodieesSurfaceHa?: number;
  zicsCount?: number;
  zonesAmodiees?: ZoneAmodieeItem[];
  monthlyFlux?: TerritorialMonthlyFluxRow[];
  amodieesFinance?: {
    taxeAmodiation: number;
    licencesGuides: number;
    attestationsPisteurs: number;
    taxeReservePrivee: number;
    totalAmodieesRevenue: number;
  };
  revenuesBreakdown?: {
    petiteChasse: number;
    gibierEau: number;
    grandeChasse: number;
    taxeAmodiation: number;
    licencesGuides: number;
    attestationsPisteurs: number;
    taxeReservePrivee: number;
    taxesAbattage: number;
    contentieux: number;
  };
  totalPiecesAbattues?: number;
  speciesBreakdown?: Array<{
    speciesName: string;
    scientificName: string;
    category: string;
    quantity: number;
  }>;
  weapons?: {
    totalWeapons: number;
    byType: Array<{ type: string; count: number }>;
    byCaliber: Array<{ caliber: string; count: number }>;
    byBrand: Array<{ brand: string; count: number }>;
    details: Array<{ weaponType: string; brand: string; caliber: string; count: number }>;
  };
  huntersByCategory?: Array<{ category: string; count: number }>;
  permitsByCategory: Array<{ category: string; count: number; revenue: number }>;
  breakdownBySubZone: Array<{
    zone: string;
    hunters: number;
    guides: number;
    activePermits: number;
    pendingRequests: number;
    permitsRevenue: number;
    taxesRevenue: number;
    infractions: number;
    piecesAbattues?: number;
    weaponsCount?: number;
  }>;
}

interface ChasseExecutiveSectionProps {
  chasse: ChasseKpiData;
}

const PIE_COLORS = [
  "#2f7d73", // matte teal
  "#98c5b0", // soft sage
  "#dcc39b", // warm sand
  "#aa9dd6", // muted lavender
  "#d99da3", // dusty rose
  "#7ca3b8", // slate blue
  "#b4c79c", // soft olive
  "#c9a882", // muted ochre
];

const fmtNum = (n: number | undefined | null) =>
  new Intl.NumberFormat("fr-FR").format(Math.round(Number(n) || 0));

const fmtHa = (n: number | undefined | null) =>
  new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(Number(n) || 0);

const fmtFcfa = (n: number | undefined | null) => `${fmtNum(n)} FCFA`;

const shortLabel = (s: string, max = 18) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

export default function ChasseExecutiveSection({
  chasse,
}: ChasseExecutiveSectionProps) {
  const amodieesCount = chasse.amodieesCount ?? 0;
  const amodieesSurfaceHa = chasse.amodieesSurfaceHa ?? 0;
  const totalPisteurs = chasse.totalPisteurs ?? 0;
  const totalPiecesAbattues = chasse.totalPiecesAbattues ?? 0;
  const speciesBreakdown = chasse.speciesBreakdown ?? [];
  const weapons = chasse.weapons ?? {
    totalWeapons: 0,
    byType: [],
    byCaliber: [],
    byBrand: [],
    details: [],
  };
  const amodieesFinance = chasse.amodieesFinance ?? {
    taxeAmodiation: 0,
    licencesGuides: 0,
    attestationsPisteurs: 0,
    taxeReservePrivee: 0,
    totalAmodieesRevenue: 0,
  };
  const rev = chasse.revenuesBreakdown;

  // Données diagramme circulaire principal (Ventilation des recettes ou catégories de chasseurs)
  const revenuePieData = [
    { name: "Petite chasse", value: rev?.petiteChasse ?? 0 },
    { name: "Gibier d'eau", value: rev?.gibierEau ?? 0 },
    { name: "Grande chasse", value: rev?.grandeChasse ?? 0 },
    { name: "Taxe d'amodiation", value: rev?.taxeAmodiation ?? 0 },
    { name: "Licences & Guides", value: (rev?.licencesGuides ?? 0) + (rev?.attestationsPisteurs ?? 0) },
    { name: "Taxes d'abattage", value: rev?.taxesAbattage ?? 0 },
    { name: "Contentieux", value: rev?.contentieux ?? 0 },
  ].filter((item) => item.value > 0);

  const hunterCatPieData = (chasse.huntersByCategory ?? [])
    .filter((c) => c.count > 0)
    .map((c) => ({ name: c.category, value: c.count }));

  const useRevenuePie = revenuePieData.length > 0;
  const mainPieData = useRevenuePie ? revenuePieData : hunterCatPieData;
  const mainPieTotal = mainPieData.reduce((acc, item) => acc + item.value, 0);

  // Données diagramme en barres des catégories de permis
  const permitBarData = chasse.permitsByCategory.slice(0, 10).map((cat) => ({
    name: shortLabel(cat.category, 20),
    fullName: cat.category,
    permis: cat.count,
    recettes: cat.revenue,
  }));

  return (
    <div className="w-full space-y-5">
      {/* ═══ RANGÉE 1 : 4 CARTES PRINCIPALES ÉPURÉES (Capture 3) ═══ */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Carte 1 : Permis actifs */}
        <Card className="rounded-2xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] bg-white">
          <CardContent className="p-5 flex flex-col items-center justify-center text-center h-full gap-1.5">
            <div className="h-9 w-9 rounded-lg bg-[#e2f0ea] text-[#2f6f62] flex items-center justify-center">
              <FileCheck className="h-[18px] w-[18px]" />
            </div>
            <div className="text-[13px] font-medium text-slate-600">Permis actifs</div>
            <div className="text-2xl sm:text-[26px] font-semibold text-slate-900 tracking-tight tabular-nums">
              {fmtNum(chasse.activePermits)}
            </div>
            <div className="text-xs text-slate-500">
              (sur {fmtNum(chasse.totalPermits)} total · {fmtNum(chasse.expiredPermits)} expirés)
            </div>
          </CardContent>
        </Card>

        {/* Carte 2 : DIVISÉE EN DEUX — Chasseurs | Zones amodiées */}
        <Card className="rounded-2xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] bg-white overflow-hidden">
          <CardContent className="p-0 grid grid-cols-2 divide-x divide-slate-200/80 h-full">
            <div className="p-4 sm:p-5 flex flex-col items-center justify-center text-center bg-white gap-1.5">
              <div className="h-9 w-9 rounded-lg bg-[#e4ecf7] text-[#3b6998] flex items-center justify-center">
                <Users className="h-[18px] w-[18px]" />
              </div>
              <div className="text-[13px] font-medium text-slate-600">Chasseurs</div>
              <div className="text-2xl sm:text-[26px] font-semibold text-slate-900 tracking-tight tabular-nums">
                {fmtNum(chasse.totalHunters)}
              </div>
            </div>

            <div className="p-4 sm:p-5 flex flex-col items-center justify-center text-center bg-white gap-1.5">
              <div className="h-9 w-9 rounded-lg bg-[#ede7f6] text-[#6d4fa8] flex items-center justify-center">
                <FaDrawPolygon className="h-[17px] w-[17px]" />
              </div>
              <div className="text-[13px] font-medium text-slate-600">Zones amodiées</div>
              <div className="text-2xl sm:text-[26px] font-semibold text-slate-900 tracking-tight tabular-nums">
                {fmtNum(amodieesCount)}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Carte 3 : Recettes cumulées */}
        <Card className="rounded-2xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] bg-white">
          <CardContent className="p-5 flex flex-col items-center justify-center text-center h-full gap-1.5">
            <div className="h-9 w-9 rounded-lg bg-[#e2f0ea] text-[#2f6f62] flex items-center justify-center">
              <Wallet className="h-[18px] w-[18px]" />
            </div>
            <div className="text-[13px] font-medium text-slate-600">Recettes cumulées</div>
            <div className="text-2xl sm:text-[26px] font-semibold text-slate-900 tracking-tight tabular-nums">
              {fmtFcfa(chasse.totalRevenue)}
            </div>
          </CardContent>
        </Card>

        {/* Carte 4 : Infractions & Transactions */}
        <Card className="rounded-2xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] bg-white">
          <CardContent className="p-5 flex flex-col items-center justify-center text-center h-full gap-1.5">
            <div className="h-9 w-9 rounded-lg bg-[#f7e6e8] text-[#9f4654] flex items-center justify-center">
              <Gavel className="h-[18px] w-[18px]" />
            </div>
            <div className="text-[13px] font-medium text-slate-600">Infractions</div>
            <div className="text-2xl sm:text-[26px] font-semibold text-slate-900 tracking-tight tabular-nums">
              {fmtNum(chasse.infractionsCount)}
            </div>
            <div className="text-xs text-slate-500">
              Transactions : {fmtFcfa(chasse.infractionsAmount)}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* ═══ RANGÉE 2 : INDICATEURS COMPLÉMENTAIRES ÉPURÉS ═══ */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] bg-white p-5 flex flex-col items-center justify-center text-center gap-1.5">
          <div className="h-9 w-9 rounded-lg bg-[#e2f0ea] text-[#2f6f62] flex items-center justify-center">
            <Target className="h-[18px] w-[18px]" />
          </div>
          <div className="text-[13px] font-medium text-slate-600">Espèces abattues</div>
          <div className="text-2xl sm:text-[26px] font-semibold text-slate-900 tracking-tight tabular-nums">
            {fmtNum(totalPiecesAbattues)}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] bg-white p-5 flex flex-col items-center justify-center text-center gap-1.5">
          <div className="h-9 w-9 rounded-lg bg-[#e4ecf7] text-[#3b6998] flex items-center justify-center">
            <Crosshair className="h-[18px] w-[18px]" />
          </div>
          <div className="text-[13px] font-medium text-slate-600">Armes à feu enregistrées</div>
          <div className="text-2xl sm:text-[26px] font-semibold text-slate-900 tracking-tight tabular-nums">
            {fmtNum(weapons.totalWeapons)}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] bg-white p-5 flex flex-col items-center justify-center text-center gap-1.5">
          <div className="h-9 w-9 rounded-lg bg-[#ede7f6] text-[#6d4fa8] flex items-center justify-center">
            <FaDrawPolygon className="h-[17px] w-[17px]" />
          </div>
          <div className="text-[13px] font-medium text-slate-600">Amodiation &amp; Licences</div>
          <div className="text-2xl sm:text-[26px] font-semibold text-slate-900 tracking-tight tabular-nums">
            {fmtFcfa(amodieesFinance.totalAmodieesRevenue)}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] bg-white p-5 flex flex-col items-center justify-center text-center gap-1.5">
          <div className="h-9 w-9 rounded-lg bg-[#e2f0ea] text-[#2f6f62] flex items-center justify-center">
            <Shield className="h-[18px] w-[18px]" />
          </div>
          <div className="text-[13px] font-medium text-slate-600">Encadrement terrain</div>
          <div className="text-2xl sm:text-[26px] font-semibold text-slate-900 tracking-tight tabular-nums">
            {fmtNum(chasse.totalGuides + totalPisteurs)}
          </div>
          <div className="text-xs text-slate-500">
            {fmtNum(chasse.totalGuides)} guides · {fmtNum(totalPisteurs)} pisteurs
          </div>
        </div>
      </div>

      {/* ═══ RANGÉE 3 : DIAGRAMME CIRCULAIRE + DIAGRAMME EN BARRES (Catégories de permis) ═══ */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        {/* Diagramme circulaire */}
        <Card className="rounded-2xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] bg-white flex flex-col">
          <CardHeader className="bg-white border-b border-slate-100 !py-4 px-6">
            <CardTitle className="text-[15px] font-semibold text-slate-900 tracking-tight">
              {useRevenuePie ? "Répartition des recettes par poste" : "Répartition des chasseurs par catégorie"}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-5 flex-1">
            {mainPieData.length === 0 ? (
              <div className="h-72 flex flex-col items-center justify-center text-slate-500 text-sm gap-2">
                <PieChartIcon className="h-9 w-9 text-slate-300" />
                <span>Aucune donnée disponible pour générer le diagramme circulaire.</span>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-4 items-center">
                <div className="sm:col-span-3 h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={mainPieData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={56}
                        outerRadius={98}
                        paddingAngle={mainPieData.length > 1 ? 2 : 0}
                        stroke="#ffffff"
                        strokeWidth={1.5}
                      >
                        {mainPieData.map((_, idx) => (
                          <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(val: any) =>
                          useRevenuePie ? fmtFcfa(Number(val)) : `${fmtNum(Number(val))} chasseur(s)`
                        }
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="sm:col-span-2 space-y-2.5">
                  {mainPieData.map((item, idx) => {
                    const pct = mainPieTotal > 0 ? Math.round((item.value / mainPieTotal) * 100) : 0;
                    return (
                      <div key={item.name} className="flex items-center justify-between gap-2 text-xs sm:text-[13px]">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2.5 w-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: PIE_COLORS[idx % PIE_COLORS.length] }}
                          />
                          <span className="truncate font-normal text-slate-700">{item.name}</span>
                        </div>
                        <span className="font-semibold text-slate-900 shrink-0 tabular-nums">{pct}%</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Diagramme en barres — Catégories de permis */}
        <Card className="rounded-2xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] bg-white flex flex-col">
          <CardHeader className="bg-white border-b border-slate-100 !py-4 px-6">
            <CardTitle className="text-[15px] font-semibold text-slate-900 tracking-tight">
              Permis délivrés par catégorie
            </CardTitle>
          </CardHeader>
          <CardContent className="p-5 flex-1">
            {permitBarData.length === 0 ? (
              <div className="h-72 flex flex-col items-center justify-center text-slate-500 text-sm gap-2">
                <BarChart3 className="h-9 w-9 text-slate-300" />
                <span>Aucun permis enregistré dans ce périmètre.</span>
              </div>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={permitBarData} margin={{ top: 10, right: 16, left: 0, bottom: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 12, fill: "#475569" }}
                      interval={0}
                      angle={-15}
                      textAnchor="end"
                    />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: "#475569" }} />
                    <Tooltip
                      labelFormatter={(_label, payload) => payload?.[0]?.payload?.fullName || _label}
                      formatter={(val: any, name: string) =>
                        name === "permis" ? [`${fmtNum(Number(val))} permis`, "Nombre"] : [fmtFcfa(Number(val)), "Recettes"]
                      }
                    />
                    <Legend wrapperStyle={{ fontSize: "12px" }} />
                    <Bar
                      dataKey="permis"
                      name="Permis"
                      fill="#c5dfd6"
                      stroke="#4d8b7d"
                      strokeWidth={1.25}
                      radius={[4, 4, 0, 0]}
                      maxBarSize={46}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
