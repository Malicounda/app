import React, { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Loader2, RotateCcw, Save, SlidersHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiRequest } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { MapIconPicker, MapMenuIcon } from "@/components/map/MapMenuIcon";
import {
  DEFAULT_MAP_SYSTEM_MENU_ITEMS,
  type MapIconType,
  type MapMenuSystemItem,
} from "../../../../shared/mapMenuConfig";

type UnifiedRow = MapMenuSystemItem & {
  source: "system" | "hunting" | "protected";
};

const normKey = (v: unknown) =>
  String(v || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "_")
    .trim();

export const MapMenuConfigPanel: React.FC = () => {
  const { toast } = useToast();
  const [items, setItems] = useState<UnifiedRow[]>(
    DEFAULT_MAP_SYSTEM_MENU_ITEMS.map((i) => ({ ...i, source: "system" }))
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<UnifiedRow | null>(null);

  const loadConfig = async () => {
    setLoading(true);
    try {
      const [menuResp, ztResp, pztResp] = await Promise.all([
        apiRequest<any>("GET", "/settings/map-menu-config").catch(() => null),
        apiRequest<any>("GET", "/settings/zone-types").catch(() => null),
        apiRequest<any>("GET", "/settings/protected-zone-types").catch(() => null),
      ]);

      const rawMenu: MapMenuSystemItem[] =
        Array.isArray(menuResp?.data?.data)
          ? menuResp.data.data
          : Array.isArray(menuResp?.data)
            ? menuResp.data
            : DEFAULT_MAP_SYSTEM_MENU_ITEMS;

      const orderMap = new Map<string, MapMenuSystemItem>();
      for (const m of rawMenu) {
        orderMap.set(m.key.toLowerCase(), m);
      }

      const unified: UnifiedRow[] = [];

      // 1. Boutons système & sous-menus administratifs / écogéographiques
      for (const def of DEFAULT_MAP_SYSTEM_MENU_ITEMS) {
        const saved = orderMap.get(def.key);
        unified.push({
          ...(saved || def),
          ...(def.parentKey ? { parentKey: def.parentKey } : {}),
          source: "system",
        });
      }

      // 2. Boutons Zones de chasse actifs
      const ztRows = Array.isArray(ztResp?.data?.data) ? ztResp.data.data : [];
      ztRows
        .filter((r: any) => Boolean(r.isActive ?? r.is_active) && (r.showInMapMenu ?? r.show_in_map_menu) !== false)
        .forEach((r: any, idx: number) => {
          const zKey = `zone:${normKey(r.key)}`;
          const saved = orderMap.get(zKey);
          unified.push({
            key: zKey,
            label: String(r.label || r.key),
            visible: saved ? saved.visible : true,
            iconType: (r.iconType ?? r.icon_type ?? "builtin") as MapIconType,
            iconValue: String(r.iconValue ?? r.icon_value ?? "crosshairs"),
            color: String(r.color || "#0ea5e9"),
            sortOrder: saved ? saved.sortOrder : 10 + idx,
            source: "hunting",
          });
        });

      // 3. Types de zones protégées promus en bouton principal
      const pztRows = Array.isArray(pztResp?.data?.data) ? pztResp.data.data : [];
      pztRows
        .filter(
          (r: any) =>
            Boolean(r.isActive ?? r.is_active) &&
            (r.showInMapMenu ?? r.show_in_map_menu) !== false &&
            String(r.placement || "submenu") === "main"
        )
        .forEach((r: any, idx: number) => {
          const pKey = `protected:${normKey(r.key)}`;
          const saved = orderMap.get(pKey);
          unified.push({
            key: pKey,
            label: String(r.label || r.key),
            visible: saved ? saved.visible : true,
            iconType: (r.iconType ?? r.icon_type ?? "builtin") as MapIconType,
            iconValue: String(r.iconValue ?? r.icon_value ?? "polygon"),
            color: String(r.color || "#065f46"),
            sortOrder: saved ? saved.sortOrder : 7 + idx,
            source: "protected",
          });
        });

      unified.sort((a, b) => a.sortOrder - b.sortOrder);
      setItems(unified.map((u, idx) => ({ ...u, sortOrder: idx + 1 })));
    } catch {
      // keep defaults
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadConfig();
    const onRefresh = () => void loadConfig();
    window.addEventListener("scodi:map-config-updated", onRefresh);
    return () => window.removeEventListener("scodi:map-config-updated", onRefresh);
  }, []);

  const persist = async (nextItems: UnifiedRow[], successMsg?: string) => {
    setSaving(true);
    try {
      const normalized: MapMenuSystemItem[] = nextItems.map((it, idx) => ({
        key: it.key,
        label: it.label,
        visible: it.visible,
        iconType: it.iconType,
        iconValue: it.iconValue,
        color: it.color,
        sortOrder: idx + 1,
      }));
      const resp = await apiRequest<any>("PUT", "/settings/map-menu-config", { items: normalized });
      if (!resp.ok) {
        throw new Error(resp.error || "Erreur lors de l'enregistrement.");
      }
      setItems(nextItems.map((it, idx) => ({ ...it, sortOrder: idx + 1 })));
      try {
        window.dispatchEvent(new CustomEvent("scodi:map-config-updated"));
      } catch {}
      toast({ title: "Menu carte mis à jour", description: successMsg || "Ordre et réglages appliqués sur la carte." });
    } catch (err: any) {
      toast({
        title: "Erreur",
        description: err?.message || "Impossible de sauvegarder le menu carte.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const moveItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    const [removed] = copy.splice(index, 1);
    copy.splice(target, 0, removed);
    const reordered = copy.map((it, idx) => ({ ...it, sortOrder: idx + 1 }));
    setItems(reordered);
    void persist(reordered, "Ordre d'empilement enregistré.");
  };

  const toggleVisible = (key: string, visible: boolean) => {
    const next = items.map((it) => (it.key === key ? { ...it, visible } : it));
    setItems(next);
    void persist(next, visible ? "Bouton affiché sur la carte." : "Bouton masqué de la carte.");
  };

  const handleSaveEdit = () => {
    if (!editing) return;
    const cleanLabel = editing.label.trim();
    if (!cleanLabel) {
      toast({ title: "Libellé requis", description: "Saisissez un libellé pour ce bouton.", variant: "destructive" });
      return;
    }
    const next = items.map((it) => (it.key === editing.key ? { ...editing, label: cleanLabel } : it));
    setItems(next);
    setEditing(null);
    void persist(next, `Bouton "${cleanLabel}" mis à jour.`);
  };

  const handleReset = async () => {
    const defaults = DEFAULT_MAP_SYSTEM_MENU_ITEMS.map((it, idx) => ({
      ...it,
      sortOrder: idx + 1,
      source: "system" as const,
    }));
    await persist(defaults, "Menu de la carte réinitialisé par défaut.");
    await loadConfig();
  };

  return (
    <Card className="border border-slate-200 shadow-none">
      <CardHeader className="pb-3 border-b bg-slate-50/60">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base sm:text-lg flex items-center gap-2 text-slate-900">
              <SlidersHorizontal className="h-4 w-4 text-emerald-700 shrink-0" />
              Ordre d&apos;empilement et Menu modulaire de la Carte
            </CardTitle>
            <CardDescription className="text-xs mt-0.5">
              Déplacez n&apos;importe quel bouton (Système, Zone de chasse ou Zone protégée principale) avec les flèches ↑ / ↓ pour définir son ordre exact d&apos;empilement sur la carte.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={() => void handleReset()}
            className="gap-1.5 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Réinitialiser
          </Button>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-slate-500 text-sm">
            <Loader2 className="h-5 w-5 animate-spin" />
            Chargement de la configuration...
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {items.map((item, idx) => (
              <div
                key={item.key}
                className={`flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 transition-colors ${
                  item.visible ? "bg-white hover:bg-slate-50/70" : "bg-slate-50/70 opacity-70"
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-5 text-center text-xs font-bold text-slate-400 shrink-0">
                    {idx + 1}
                  </span>
                  <div className="flex flex-col gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0 || saving}
                      onClick={() => moveItem(idx, -1)}
                      className="p-0.5 rounded hover:bg-slate-200 disabled:opacity-30"
                      title="Monter"
                    >
                      <ArrowUp className="h-3.5 w-3.5 text-slate-600" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === items.length - 1 || saving}
                      onClick={() => moveItem(idx, 1)}
                      className="p-0.5 rounded hover:bg-slate-200 disabled:opacity-30"
                      title="Descendre"
                    >
                      <ArrowDown className="h-3.5 w-3.5 text-slate-600" />
                    </button>
                  </div>

                  <div className="h-9 w-9 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center shrink-0">
                    <MapMenuIcon
                      iconType={item.iconType}
                      iconValue={item.iconValue}
                      color={item.color}
                      size={17}
                    />
                  </div>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-sm text-slate-900 truncate">{item.label}</span>
                      <Badge
                        variant="outline"
                        className={`text-[10px] py-0 px-1.5 ${
                          item.source === "hunting"
                            ? "border-emerald-200 text-emerald-700 bg-emerald-50/50"
                            : item.source === "protected"
                              ? "border-blue-200 text-blue-700 bg-blue-50/50"
                              : item.parentKey
                                ? "border-teal-200 text-teal-800 bg-teal-50/60"
                                : "border-slate-200 text-slate-600"
                        }`}
                      >
                        {item.source === "hunting"
                          ? "Zone de chasse"
                          : item.source === "protected"
                            ? "Zone protégée"
                            : item.parentKey === "regions"
                              ? "Sous-menu Régions"
                              : item.parentKey === "departements"
                                ? "Sous-menu Départ."
                                : "Système"}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 mt-0.5">
                      <code className="bg-slate-100 px-1.5 py-0.5 rounded">{item.key}</code>
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-full border border-slate-300"
                        style={{ backgroundColor: item.color }}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <div className="flex items-center gap-1.5">
                    <Switch
                      checked={item.visible}
                      disabled={saving}
                      onCheckedChange={(v) => toggleVisible(item.key, v)}
                    />
                    <span className="text-xs text-slate-600 w-14">
                      {item.visible ? "Visible" : "Masqué"}
                    </span>
                  </div>
                  {item.source === "system" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setEditing({ ...item })}
                      className="h-8 px-3 text-xs whitespace-nowrap shrink-0"
                    >
                      Modifier
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-w-[calc(100vw-1.5rem)] sm:max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Personnaliser le bouton carte</DialogTitle>
          </DialogHeader>
          {editing && (
            <div className="space-y-4">
              <div>
                <Label>Libellé du bouton *</Label>
                <Input
                  value={editing.label}
                  onChange={(e) => setEditing({ ...editing, label: e.target.value })}
                  maxLength={48}
                />
              </div>
              <div>
                <Label>Couleur de l&apos;icône</Label>
                <div className="flex items-center gap-2 mt-1">
                  <Input
                    type="color"
                    value={editing.color}
                    onChange={(e) => setEditing({ ...editing, color: e.target.value })}
                    className="w-16 h-9 p-1 cursor-pointer"
                  />
                  <span className="text-xs font-mono text-slate-600">{editing.color}</span>
                </div>
              </div>
              <div>
                <Label className="mb-1.5 block">Icône</Label>
                <MapIconPicker
                  iconType={editing.iconType}
                  iconValue={editing.iconValue}
                  color={editing.color}
                  onChange={({ iconType, iconValue }) =>
                    setEditing({ ...editing, iconType, iconValue })
                  }
                />
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  checked={editing.visible}
                  onCheckedChange={(v) => setEditing({ ...editing, visible: v })}
                />
                <Label>Visible sur la carte</Label>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>
              Annuler
            </Button>
            <Button type="button" onClick={handleSaveEdit} disabled={saving} className="gap-1.5">
              <Save className="h-3.5 w-3.5" />
              Enregistrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};
