import LicenseDialog from "@/components/layout/LicenseDialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { cn } from "@/lib/utils";
import { Info, LogOut, User } from "lucide-react";
import { useState, type ReactNode } from "react";

export interface AccountMenuDropdownProps {
  trigger: ReactNode;
  align?: "start" | "end";
  sideOffset?: number;
  contentClassName?: string;
  headerContent?: ReactNode;
  showNetworkStatus?: boolean;
  showProfile?: boolean;
  profileLabel?: string;
  onProfileClick?: () => void;
  showAbout?: boolean;
  aboutLabel?: string;
  showLogout?: boolean;
  onLogout: () => void;
}

export default function AccountMenuDropdown({
  trigger,
  align = "end",
  sideOffset = 8,
  contentClassName,
  headerContent,
  showNetworkStatus = true,
  showProfile = false,
  profileLabel = "Mon profil",
  onProfileClick,
  showAbout = true,
  aboutLabel = "À propos et licence",
  showLogout = true,
  onLogout,
}: AccountMenuDropdownProps) {
  const isOnline = useOnlineStatus();
  const [licenseOpen, setLicenseOpen] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
        <DropdownMenuContent
          align={align}
          sideOffset={sideOffset}
          className={cn(
            "z-[260] w-60 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white p-1.5 text-slate-800 shadow-lg",
            contentClassName
          )}
        >
          {(headerContent || showNetworkStatus) && (
            <>
              <div className="px-2.5 py-2 space-y-1.5">
                {headerContent}
                {showNetworkStatus && (
                  <div
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                      isOnline
                        ? "border-emerald-200/90 bg-emerald-50/90 text-emerald-700"
                        : "border-red-200/90 bg-red-50/90 text-red-700"
                    )}
                  >
                    <span
                      className={cn(
                        "h-2 w-2 rounded-full shrink-0",
                        isOnline ? "bg-emerald-500" : "bg-red-500"
                      )}
                      aria-hidden
                    />
                    <span>{isOnline ? "En ligne" : "Hors ligne"}</span>
                  </div>
                )}
              </div>
              <DropdownMenuSeparator className="my-1 bg-slate-100" />
            </>
          )}

          {showProfile && onProfileClick && (
            <DropdownMenuItem
              onSelect={onProfileClick}
              className="gap-2 cursor-pointer rounded-lg px-2.5 py-2 text-xs font-medium text-slate-700 focus:bg-slate-100 focus:text-slate-900"
            >
              <User className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
              <span className="whitespace-nowrap">{profileLabel}</span>
            </DropdownMenuItem>
          )}

          {showAbout && (
            <DropdownMenuItem
              onSelect={() => setLicenseOpen(true)}
              className="gap-2 cursor-pointer rounded-lg px-2.5 py-2 text-xs font-medium text-slate-700 focus:bg-slate-100 focus:text-slate-900"
            >
              <Info className="h-3.5 w-3.5 text-blue-600 shrink-0" />
              <span className="whitespace-nowrap">{aboutLabel}</span>
            </DropdownMenuItem>
          )}

          {showLogout && (
            <>
              {(showProfile || showAbout) && (
                <DropdownMenuSeparator className="my-1 bg-slate-100" />
              )}
              <DropdownMenuItem
                onSelect={onLogout}
                className="gap-2 cursor-pointer rounded-lg px-2.5 py-2 text-xs font-semibold text-red-600 focus:bg-red-50 focus:text-red-700"
              >
                <LogOut className="h-3.5 w-3.5 shrink-0" />
                <span className="whitespace-nowrap">Déconnexion</span>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {showAbout && (
        <LicenseDialog isOpen={licenseOpen} onClose={() => setLicenseOpen(false)} />
      )}
    </>
  );
}
