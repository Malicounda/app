import React from 'react';
import { getAppLogo, isChasseAPK } from '@/utils/environment';
import { DEFAULT_APP_BRANDING, useAppBranding } from '@/lib/domainIcons';
import logoScodiInline from '@/assets/logo-scodi.png?inline';
import ChasseApkLoader from '@/components/ui/ChasseApkLoader';

const RESOLVED_SPLASH_LOGO =
  typeof logoScodiInline === 'string' && logoScodiInline.length > 0
    ? logoScodiInline
    : '/logo-scodi.png';

interface SplashScreenProps {
  message?: string;
}

export function SplashScreen({ message = "Chargement..." }: SplashScreenProps) {
  const branding = useAppBranding();
  if (isChasseAPK()) {
    return <ChasseApkLoader />;
  }
  const effectiveLogo =
    branding.appLogoUrl && branding.appLogoUrl !== DEFAULT_APP_BRANDING.appLogoUrl
      ? branding.appLogoUrl
      : RESOLVED_SPLASH_LOGO;
  return (
    <div className="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-slate-50">
      <div className="flex flex-col items-center justify-center space-y-6 max-w-sm w-full px-6 text-center">
        {/* Logo de l'application (inlined pour affichage instantané sans latence réseau) */}
        <div className="relative flex items-center justify-center w-24 h-24">
          <div className="absolute inset-0 bg-green-500 rounded-full blur-xl opacity-20 animate-pulse"></div>
          <img
            src={effectiveLogo}
            alt={branding.appName}
            width={96}
            height={96}
            loading="eager"
            decoding="sync"
            fetchPriority="high"
            className="w-24 h-24 object-contain relative z-10 drop-shadow-sm"
            onError={(e) => {
              const img = e.currentTarget;
              if (!img.dataset.fallback) {
                img.dataset.fallback = "1";
                img.src = "/logo-scodi.png";
              } else if (img.dataset.fallback === "1") {
                img.dataset.fallback = "2";
                img.src = getAppLogo();
              }
            }}
          />
        </div>

        {/* Spinner et message */}
        <div className="flex flex-col items-center space-y-4">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-t-2 border-green-600"></div>
          <p className="text-sm font-semibold text-slate-600 tracking-wide">{message}</p>
        </div>

        {/* Pied de page (optionnel, pour renforcer l'aspect professionnel) */}
        <div className="absolute bottom-8 w-full left-0 flex flex-col items-center">
          <div className="flex items-center gap-3 opacity-60">
            <img src={branding.emblemLeftUrl} alt="Blason" className="h-8 object-contain" />
            <img src={branding.emblemRightUrl || getAppLogo()} alt="Eaux et Forêts" className="h-8 object-contain mix-blend-multiply" />
          </div>
        </div>
      </div>
    </div>
  );
}
