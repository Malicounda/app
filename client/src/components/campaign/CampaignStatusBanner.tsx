import { differenceInDays } from "date-fns";

export interface CampaignBannerData {
  isActive?: boolean;
  notes?: string | null;
  inactiveNotes?: string | null;
  endDate?: string | Date | null;
  year?: string | number | null;
}

interface CampaignStatusBannerProps {
  campaign?: CampaignBannerData | null;
  fallbackToDefaultText?: boolean;
}

export function CampaignStatusBanner({
  campaign,
  fallbackToDefaultText = false,
}: CampaignStatusBannerProps) {
  if (!campaign) return null;

  const year = campaign.year ? String(campaign.year) : "";
  const rawText = campaign.isActive
    ? campaign.notes || (fallbackToDefaultText ? `Campagne cynégétique ${year}`.trim() : "")
    : campaign.inactiveNotes || (fallbackToDefaultText ? `Campagne clôturée ${year}`.trim() : "");

  if (!rawText) return null;

  const diffDays = campaign.endDate
    ? Math.max(0, differenceInDays(new Date(campaign.endDate), new Date()))
    : null;
  const parts = String(rawText).split(/(\[ANNEE\]|\[COMPTEUR\])/g);

  return (
    <div className="flex justify-center w-full">
      <div
        className={`inline-flex w-fit max-w-full items-center justify-center text-center border px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold leading-relaxed ${
          campaign.isActive
            ? "bg-emerald-50 border-emerald-300 text-emerald-950"
            : "bg-red-50 border-red-300 text-red-950"
        }`}
      >
        <span>
          {parts.map((part, index) => {
            if (part === "[ANNEE]") {
              return (
                <span key={index} className="text-red-700 font-bold">
                  {year}
                </span>
              );
            }
            if (part === "[COMPTEUR]") {
              return (
                <span key={index} className="text-red-700 font-bold">
                  {diffDays ?? 0}
                </span>
              );
            }
            return <span key={index}>{part}</span>;
          })}
          {campaign.isActive && diffDays != null && !String(rawText).includes("[COMPTEUR]") && (
            <span className="ml-1.5 text-emerald-900">({diffDays} j restants)</span>
          )}
        </span>
      </div>
    </div>
  );
}
