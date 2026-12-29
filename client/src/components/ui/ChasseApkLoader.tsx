import chasseLoaderWebp from '@/assets/chasse-apk-loader.webp?inline';

const RESOLVED_CHASSE_LOADER =
  typeof chasseLoaderWebp === 'string' && chasseLoaderWebp.length > 0
    ? chasseLoaderWebp
    : '/chasse-apk-loader.webp';

/**
 * Écran de chargement dédié exclusivement à l'APK SN Chasse (ouverture, réouverture et post-installation).
 * Affiche le blason circulaire WebP entouré d'un anneau de chargement circulaire fluide.
 */
export default function ChasseApkLoader() {
  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-white"
      role="status"
      aria-label="Chargement de SN Chasse"
    >
      <div className="relative flex items-center justify-center w-[136px] h-[136px]">
        {/* Piste circulaire fixe autour du logo */}
        <div
          className="absolute inset-0 rounded-full border-[3.5px] border-emerald-700/15"
          aria-hidden="true"
        />
        {/* Anneau circulaire animé autour du blason */}
        <div
          className="absolute inset-0 rounded-full border-[3.5px] border-transparent border-t-emerald-700 border-r-emerald-600/75 animate-spin"
          style={{ animationDuration: '0.95s' }}
          aria-hidden="true"
        />
        {/* Blason circulaire SN Chasse en WebP */}
        <div className="w-[114px] h-[114px] rounded-full overflow-hidden bg-white shadow-sm flex items-center justify-center">
          <img
            src={RESOLVED_CHASSE_LOADER}
            alt="SN Chasse"
            width={114}
            height={114}
            loading="eager"
            decoding="sync"
            fetchPriority="high"
            draggable={false}
            className="w-full h-full object-contain select-none"
            onError={(e) => {
              const img = e.currentTarget;
              if (!img.dataset.fallback) {
                img.dataset.fallback = '1';
                img.src = '/chasse-apk-loader.webp';
              }
            }}
          />
        </div>
      </div>
    </div>
  );
}
