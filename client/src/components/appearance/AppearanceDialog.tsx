import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  APPEARANCE_SCALE_STEPS,
  useAppearanceStore,
  type AppearanceColorScheme,
  type AppearanceDensity,
  type AppearanceHeaderMode,
} from '@/stores/useAppearanceStore';
import {
  Contrast,
  Info,
  Minus,
  Monitor,
  Moon,
  Palette,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';

const HEADER_OPTIONS: Array<{ value: AppearanceHeaderMode; label: string }> = [
  { value: 'standard', label: 'Standard' },
  { value: 'compact', label: 'Compact' },
  { value: 'minimal', label: 'Minimal' },
];

const DENSITY_OPTIONS: Array<{ value: AppearanceDensity; label: string }> = [
  { value: 'compact', label: 'Compact' },
  { value: 'normal', label: 'Normal' },
  { value: 'comfortable', label: 'Confort' },
];

const MODE_OPTIONS: Array<{
  value: AppearanceColorScheme;
  label: string;
  icon: typeof Monitor;
}> = [
  { value: 'institutional', label: 'Défaut', icon: Palette },
  { value: 'light', label: 'Clair', icon: Sun },
  { value: 'dark', label: 'Sombre', icon: Moon },
  { value: 'high-contrast', label: 'Contraste', icon: Contrast },
];

export default function AppearanceDialog() {
  const isOpen = useAppearanceStore((s) => s.isPanelOpen);
  const setPanelOpen = useAppearanceStore((s) => s.setPanelOpen);
  const prefs = useAppearanceStore((s) => s.prefs);
  const updatePrefs = useAppearanceStore((s) => s.updatePrefs);
  const stepScale = useAppearanceStore((s) => s.stepScale);
  const resetPrefs = useAppearanceStore((s) => s.resetPrefs);
  const openLicense = useAppearanceStore((s) => s.openLicense);

  const minScale = APPEARANCE_SCALE_STEPS[0];
  const maxScale = APPEARANCE_SCALE_STEPS[APPEARANCE_SCALE_STEPS.length - 1];

  return (
    <Dialog open={isOpen} onOpenChange={setPanelOpen}>
      <DialogContent className="w-[min(94vw,29rem)] max-w-[calc(100vw-1.5rem)] max-h-[88dvh] flex flex-col p-0 overflow-hidden rounded-2xl">
        <DialogHeader className="px-5 pt-5 pb-3 border-b shrink-0">
          <DialogTitle className="flex items-center gap-2 text-base font-semibold">
            <SlidersHorizontal className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>Apparence</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Réglages personnels enregistrés localement pour votre compte sur cet appareil.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 min-w-0">
          {/* 1. Échelle / Zoom d'interface */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Échelle de l&apos;interface
              </span>
              <span className="text-xs font-bold tabular-nums text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5">
                {prefs.scale} %
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => stepScale(-1)}
                disabled={prefs.scale <= minScale}
                className="shrink-0 whitespace-nowrap"
                aria-label="Réduire la taille"
              >
                <Minus className="h-3.5 w-3.5" />
              </Button>
              <div className="flex-1 grid grid-cols-3 gap-1.5 min-w-0">
                {([90, 100, 110] as const).map((preset) => (
                  <Button
                    key={preset}
                    type="button"
                    size="sm"
                    variant={prefs.scale === preset ? 'default' : 'outline'}
                    onClick={() => updatePrefs({ scale: preset })}
                    className="whitespace-nowrap shrink-0 text-xs"
                  >
                    {preset} %
                  </Button>
                ))}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => stepScale(1)}
                disabled={prefs.scale >= maxScale}
                className="shrink-0 whitespace-nowrap"
                aria-label="Agrandir la taille"
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Seul ce réglage contrôle le zoom de l&apos;application (Ctrl + molette et raccourcis navigateur verrouillés) et reste mémorisé sur Web et Desktop.
            </p>
          </section>

          {/* 2. Hauteur de l'en-tête */}
          <section className="space-y-2">
            <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              En-tête supérieur
            </span>
            <div className="grid grid-cols-3 gap-2">
              {HEADER_OPTIONS.map((opt) => (
                <Button
                  key={opt.value}
                  type="button"
                  size="sm"
                  variant={prefs.headerMode === opt.value ? 'default' : 'outline'}
                  onClick={() => updatePrefs({ headerMode: opt.value })}
                  className="whitespace-nowrap shrink-0 text-xs"
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          </section>

          {/* 3. Densité des tableaux et pages */}
          <section className="space-y-2">
            <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Densité des tableaux
            </span>
            <div className="grid grid-cols-3 gap-2">
              {DENSITY_OPTIONS.map((opt) => (
                <Button
                  key={opt.value}
                  type="button"
                  size="sm"
                  variant={prefs.density === opt.value ? 'default' : 'outline'}
                  onClick={() => updatePrefs({ density: opt.value })}
                  className="whitespace-nowrap shrink-0 text-xs"
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          </section>

          {/* 4. Mode visuel */}
          <section className="space-y-2">
            <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Mode visuel
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {MODE_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                return (
                  <Button
                    key={opt.value}
                    type="button"
                    size="sm"
                    variant={prefs.colorScheme === opt.value ? 'default' : 'outline'}
                    onClick={() => updatePrefs({ colorScheme: opt.value })}
                    className="whitespace-nowrap shrink-0 text-xs gap-1.5"
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{opt.label}</span>
                  </Button>
                );
              })}
            </div>
            <p className="text-[11px] text-muted-foreground">
              « Défaut » conserve la charte institutionnelle définie par le Super-Administrateur.
            </p>
          </section>

          {/* 5. Volet latéral replié par défaut */}
          <section className="flex items-center justify-between gap-3 rounded-xl border p-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold">Volet de navigation replié</p>
              <p className="text-[11px] text-muted-foreground">
                Gagne de la largeur pour les tableaux et la carte.
              </p>
            </div>
            <Switch
              checked={prefs.sidebarCollapsed}
              onCheckedChange={(checked) => updatePrefs({ sidebarCollapsed: checked })}
              aria-label="Volet de navigation replié"
            />
          </section>
        </div>

        <div className="px-5 py-3 border-t flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setPanelOpen(false);
                openLicense();
              }}
              className="whitespace-nowrap shrink-0 text-xs gap-1.5"
            >
              <Info className="h-3.5 w-3.5 shrink-0" />
              <span>À propos</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={resetPrefs}
              className="whitespace-nowrap shrink-0 text-xs gap-1.5"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              <span>Réinitialiser</span>
            </Button>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => setPanelOpen(false)}
            className="whitespace-nowrap shrink-0 text-xs"
          >
            Fermer
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
