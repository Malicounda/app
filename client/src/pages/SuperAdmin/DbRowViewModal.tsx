import React, { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { authenticatedFetch } from "@/lib/authenticatedFetch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Code2,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Paperclip,
  Table2,
} from "lucide-react";

interface RowViewItem {
  kind: "image" | "pdf" | "file" | "geometry" | "json";
  column: string;
  label: string;
  mime?: string;
  sizeBytes?: number;
  dataUrl?: string | null;
  url?: string;
  sourceRef?: string;
  geometryType?: string;
  pointsCount?: number;
  geojson?: any;
  json?: any;
}

interface RowViewResponse {
  schema: string;
  table: string;
  pkCol: string;
  pkVal: string;
  items: RowViewItem[];
  fields: Array<{ column: string; udtName: string; value: unknown }>;
}

function GeometryMiniMap({ geojson, label }: { geojson: any; label: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);

  useEffect(() => {
    if (!containerRef.current || !geojson) return;

    if (mapInstanceRef.current) {
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
    }

    const map = L.map(containerRef.current, {
      center: [14.5, -14.5],
      zoom: 6,
      zoomControl: true,
      attributionControl: false,
    });

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18,
    }).addTo(map);

    try {
      const layer = L.geoJSON(geojson, {
        style: {
          color: "#0f766e",
          weight: 2.5,
          fillColor: "#14b8a6",
          fillOpacity: 0.28,
        },
        pointToLayer: (_f, latlng) =>
          L.circleMarker(latlng, {
            radius: 7,
            color: "#ffffff",
            weight: 2,
            fillColor: "#0f766e",
            fillOpacity: 1,
          }),
      }).addTo(map);

      const bounds = layer.getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [28, 28], maxZoom: 14 });
      }
    } catch {
      // ignore invalid geojson
    }

    mapInstanceRef.current = map;
    setTimeout(() => map.invalidateSize(), 150);

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, [geojson]);

  return (
    <div className="space-y-2">
      <div
        ref={containerRef}
        className="w-full h-72 rounded-lg border border-border/70 overflow-hidden bg-slate-100"
        aria-label={`Carte géométrie ${label}`}
      />
    </div>
  );
}

function fmtBytes(bytes?: number): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / 1048576).toFixed(2)} Mo`;
}

export default function DbRowViewModal({
  open,
  onOpenChange,
  schema,
  table,
  pkCol,
  pkVal,
  focusColumn,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schema: string;
  table: string;
  pkCol: string;
  pkVal: string;
  focusColumn?: string | null;
}) {
  const { data, isLoading, isError, error } = useQuery<RowViewResponse>({
    queryKey: ["/api/superadmin/database/row-view", schema, table, pkCol, pkVal],
    enabled: open && Boolean(schema && table && pkCol && pkVal),
    queryFn: async () => {
      const qs = new URLSearchParams({ pkCol, pkVal });
      const res = await authenticatedFetch(
        `/api/superadmin/database/tables/${encodeURIComponent(schema)}/${encodeURIComponent(table)}/row-view?${qs.toString()}`
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || `Erreur HTTP ${res.status}`);
      }
      return res.json();
    },
  });

  const mediaItems = (data?.items ?? []).filter((i) => i.kind !== "json");
  const jsonItems = (data?.items ?? []).filter((i) => i.kind === "json");
  const defaultTab = mediaItems.length > 0 ? "media" : jsonItems.length > 0 ? "json" : "fields";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 flex-wrap font-mono text-base">
            <span>
              Mode View - {schema}.{table}
            </span>
            <Badge variant="secondary" className="text-xs">
              {pkCol} = {pkVal}
            </Badge>
            {focusColumn && (
              <Badge variant="outline" className="text-xs">
                Colonne : {focusColumn}
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription>
            Visualisation complète des photos, documents, pièces jointes, géométries cartographiques et champs de cet enregistrement.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-muted-foreground text-sm">
            <Loader2 className="h-5 w-5 animate-spin" />
            Chargement de la prévisualisation...
          </div>
        ) : isError ? (
          <div className="p-4 rounded-lg bg-destructive/10 text-destructive text-sm">
            {(error as Error)?.message || "Impossible de charger cet enregistrement."}
          </div>
        ) : data ? (
          <Tabs defaultValue={defaultTab} className="space-y-3">
            <TabsList className="flex flex-wrap h-auto justify-start">
              <TabsTrigger value="media" className="text-xs gap-1.5">
                <ImageIcon className="h-3.5 w-3.5" />
                Médias, Docs &amp; Géométries ({mediaItems.length})
              </TabsTrigger>
              {jsonItems.length > 0 && (
                <TabsTrigger value="json" className="text-xs gap-1.5">
                  <Code2 className="h-3.5 w-3.5" />
                  Objets JSON ({jsonItems.length})
                </TabsTrigger>
              )}
              <TabsTrigger value="fields" className="text-xs gap-1.5">
                <Table2 className="h-3.5 w-3.5" />
                Tous les champs ({data.fields.length})
              </TabsTrigger>
            </TabsList>

            <TabsContent value="media" className="space-y-4">
              {mediaItems.length === 0 ? (
                <div className="py-8 text-center text-sm text-muted-foreground border border-dashed rounded-lg">
                  Aucune photo, pièce jointe ou géométrie détectée sur cette ligne. Consultez l&apos;onglet « Tous les champs ».
                </div>
              ) : (
                mediaItems.map((item, idx) => {
                  const src = item.dataUrl || item.url || "";
                  return (
                    <div
                      key={`${item.column}-${idx}`}
                      className="rounded-lg border border-border/70 p-3.5 space-y-2.5 bg-muted/15"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {item.kind === "image" && <ImageIcon className="h-4 w-4 text-emerald-600 shrink-0" />}
                          {item.kind === "geometry" && <MapPin className="h-4 w-4 text-teal-600 shrink-0" />}
                          {item.kind === "pdf" && <FileText className="h-4 w-4 text-red-600 shrink-0" />}
                          {item.kind === "file" && <Paperclip className="h-4 w-4 text-sky-600 shrink-0" />}
                          <span className="font-mono text-xs font-semibold truncate">{item.column}</span>
                          {item.label && item.label !== item.column && (
                            <span className="text-xs text-muted-foreground truncate">({item.label})</span>
                          )}
                          {item.mime && (
                            <Badge variant="outline" className="text-[10px] font-mono">
                              {item.mime}
                            </Badge>
                          )}
                          {item.geometryType && (
                            <Badge variant="outline" className="text-[10px] font-mono">
                              {item.geometryType} {item.pointsCount ? `(${item.pointsCount} pts)` : ""}
                            </Badge>
                          )}
                          {item.sizeBytes ? (
                            <span className="text-[11px] text-muted-foreground">{fmtBytes(item.sizeBytes)}</span>
                          ) : null}
                        </div>

                        {src && (
                          <div className="flex items-center gap-1.5">
                            <a
                              href={src}
                              download={item.label || `${table}_${pkVal}_${item.column}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-xs font-medium hover:bg-muted transition-colors"
                            >
                              <Download className="h-3.5 w-3.5" />
                              Télécharger
                            </a>
                            {item.url && (
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-xs font-medium hover:bg-muted transition-colors"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                Ouvrir
                              </a>
                            )}
                          </div>
                        )}
                      </div>

                      {item.kind === "image" && src && (
                        <div className="rounded-md bg-slate-950/5 border p-2 flex justify-center">
                          <img
                            src={src}
                            alt={item.label || item.column}
                            className="max-h-96 max-w-full object-contain rounded"
                          />
                        </div>
                      )}

                      {item.kind === "pdf" && src && (
                        <iframe
                          src={src}
                          title={item.label || item.column}
                          className="w-full h-96 rounded-md border bg-white"
                        />
                      )}

                      {item.kind === "geometry" && item.geojson && (
                        <GeometryMiniMap geojson={item.geojson} label={item.column} />
                      )}

                      {item.kind === "file" && (
                        <div className="text-xs text-muted-foreground">
                          Fichier binaire / pièce jointe prête au téléchargement.
                          {item.sourceRef && (
                            <div className="font-mono text-[11px] mt-1 break-all">{item.sourceRef}</div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </TabsContent>

            {jsonItems.length > 0 && (
              <TabsContent value="json" className="space-y-3">
                {jsonItems.map((item, idx) => (
                  <div key={`${item.column}-${idx}`} className="space-y-1.5">
                    <div className="font-mono text-xs font-semibold text-muted-foreground">{item.column}</div>
                    <pre className="p-3 rounded-lg bg-slate-950 text-emerald-300 text-xs font-mono overflow-x-auto max-h-64">
                      {JSON.stringify(item.json, null, 2)}
                    </pre>
                  </div>
                ))}
              </TabsContent>
            )}

            <TabsContent value="fields">
              <div className="border rounded-lg divide-y divide-border/50 max-h-[55vh] overflow-y-auto">
                {data.fields.map((f) => (
                  <div key={f.column} className="grid grid-cols-1 sm:grid-cols-3 gap-2 px-3 py-2 text-xs">
                    <div className="font-mono font-semibold text-slate-700 break-all">
                      {f.column}
                      <span className="block text-[10px] font-normal text-muted-foreground">{f.udtName}</span>
                    </div>
                    <div className="sm:col-span-2 font-mono break-all text-slate-800 whitespace-pre-wrap">
                      {f.value === null || f.value === undefined ? (
                        <span className="italic text-muted-foreground">NULL</span>
                      ) : typeof f.value === "object" ? (
                        JSON.stringify(f.value, null, 2)
                      ) : (
                        String(f.value)
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </TabsContent>
          </Tabs>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Fermer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
