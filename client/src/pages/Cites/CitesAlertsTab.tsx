import { citesFetch } from '@/lib/citesFetch';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Plus, Search, ShieldAlert } from 'lucide-react';
import React, { useState } from 'react';
import { toast } from 'sonner';

interface CitesAlertsTabProps {
  alertCategories: any[];
  borderPosts: any[];
  permits: any[];
  canManage: boolean;
  onRefresh: () => void;
}

const SEVERITY_META: Record<string, { label: string; badgeClass: string }> = {
  CRITICAL: { label: 'Critique', badgeClass: 'bg-red-100 text-red-800 border-red-300' },
  HIGH: { label: 'Élevée', badgeClass: 'bg-orange-100 text-orange-800 border-orange-300' },
  MEDIUM: { label: 'Moyenne', badgeClass: 'bg-amber-50 text-amber-800 border-amber-300' },
  LOW: { label: 'Faible', badgeClass: 'bg-slate-100 text-slate-700 border-slate-300' },
};

const ALERT_STATUS_META: Record<string, { label: string; badgeClass: string }> = {
  OPEN: { label: 'Ouverte', badgeClass: 'bg-red-50 text-red-700 border-red-200' },
  INVESTIGATING: { label: 'En vérification', badgeClass: 'bg-blue-50 text-blue-700 border-blue-200' },
  RESOLVED: { label: 'Clôturée', badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
};

function formatDateTime(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function CitesAlertsTab({
  alertCategories,
  borderPosts,
  permits,
  canManage,
  onRefresh,
}: CitesAlertsTabProps) {
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    categoryCode: '',
    severity: '',
    title: '',
    description: '',
    permitId: '',
    permitReference: '',
    borderPostId: '',
  });

  const [resolveTarget, setResolveTarget] = useState<{ id: number; title: string; nextStatus: 'INVESTIGATING' | 'RESOLVED' } | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');

  const { data: alertsData, isLoading, refetch } = useQuery({
    queryKey: ['cites', 'alerts', statusFilter, categoryFilter, searchTerm],
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (categoryFilter !== 'ALL') qs.set('categoryCode', categoryFilter);
      if (searchTerm.trim()) qs.set('search', searchTerm.trim());
      const res = await citesFetch(`/api/cites/alerts?${qs.toString()}`);
      if (!res.ok) throw new Error('Erreur alertes CITES');
      return res.json();
    },
    refetchInterval: 15000,
  });

  const alerts: any[] = alertsData?.alerts || [];
  const activeCategories = alertCategories.filter((c) => c.isActive !== false);

  const handleCreateAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    const catCode = form.categoryCode || activeCategories[0]?.code || 'AUTRE';
    setSaving(true);
    try {
      const res = await citesFetch('/api/cites/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          categoryCode: catCode,
          severity: form.severity || undefined,
          title: form.title.trim(),
          description: form.description.trim(),
          permitId: form.permitId ? Number(form.permitId) : null,
          permitReference: form.permitReference.trim() || null,
          borderPostId: form.borderPostId ? Number(form.borderPostId) : null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || 'Impossible de créer le signalement.');
        return;
      }
      toast.success('Alerte CITES enregistrée.');
      setCreateOpen(false);
      setForm({ categoryCode: '', severity: '', title: '', description: '', permitId: '', permitReference: '', borderPostId: '' });
      void refetch();
      onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateStatus = async () => {
    if (!resolveTarget) return;
    setSaving(true);
    try {
      const res = await citesFetch(`/api/cites/alerts/${resolveTarget.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: resolveTarget.nextStatus,
          resolutionNote: resolutionNote.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.message || 'Mise à jour impossible.');
        return;
      }
      toast.success(resolveTarget.nextStatus === 'RESOLVED' ? 'Alerte clôturée.' : 'Alerte passée en vérification.');
      setResolveTarget(null);
      setResolutionNote('');
      void refetch();
      onRefresh();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <CardTitle className="text-base flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                Alertes fraude &amp; documents falsifiés CITES
              </CardTitle>
              <CardDescription>
                Signalements dynamiques (faux permis, spécimens frauduleux, anomalies QR ou dépassements de quota).
              </CardDescription>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setForm({
                  categoryCode: activeCategories[0]?.code || 'DOCUMENT_FALSIFIE',
                  severity: activeCategories[0]?.severity || 'HIGH',
                  title: '',
                  description: '',
                  permitId: '',
                  permitReference: '',
                  borderPostId: '',
                });
                setCreateOpen(true);
              }}
              className="bg-black hover:bg-slate-800 text-white h-8 text-xs whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 mr-1.5" />
              Signaler une alerte
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Titre, référence permis, poste..."
                className="pl-9 h-9 text-xs sm:text-sm"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs sm:text-sm"
            >
              <option value="ALL">Toutes les rubriques</option>
              {alertCategories.map((c: any) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs sm:text-sm"
            >
              <option value="ALL">Tous les statuts</option>
              <option value="OPEN">Ouvertes</option>
              <option value="INVESTIGATING">En vérification</option>
              <option value="RESOLVED">Clôturées</option>
            </select>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto border-t">
            <table className="w-full text-xs sm:text-sm">
              <thead className="bg-slate-100 text-slate-700 border-b">
                <tr>
                  <th className="px-3 py-2 text-left">Date &amp; heure</th>
                  <th className="px-3 py-2 text-left">Rubrique &amp; gravité</th>
                  <th className="px-3 py-2 text-left">Signalement</th>
                  <th className="px-3 py-2 text-left">Référence / Poste</th>
                  <th className="px-3 py-2 text-left">Statut</th>
                  {canManage && <th className="px-3 py-2 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y bg-white">
                {isLoading ? (
                  <tr>
                    <td colSpan={canManage ? 6 : 5} className="px-4 py-8 text-center text-slate-500">
                      Chargement des alertes CITES...
                    </td>
                  </tr>
                ) : alerts.length === 0 ? (
                  <tr>
                    <td colSpan={canManage ? 6 : 5} className="px-4 py-10 text-center text-slate-500">
                      Aucune alerte CITES enregistrée.
                    </td>
                  </tr>
                ) : (
                  alerts.map((al) => {
                    const sev = SEVERITY_META[al.severity] || SEVERITY_META.HIGH;
                    const st = ALERT_STATUS_META[al.status] || ALERT_STATUS_META.OPEN;
                    return (
                      <tr key={al.id} className="hover:bg-slate-50/80 align-top">
                        <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[11px] sm:text-xs text-slate-600">
                          {formatDateTime(al.createdAt)}
                          <div className="text-[10px] text-slate-400">Par {al.createdByName}</div>
                        </td>
                        <td className="px-3 py-2.5 space-y-1">
                          <div className="font-medium text-slate-900">{al.categoryLabel}</div>
                          <Badge variant="outline" className={`text-[10px] px-1.5 py-0 ${sev.badgeClass}`}>
                            {sev.label}
                          </Badge>
                        </td>
                        <td className="px-3 py-2.5 max-w-[300px]">
                          <div className="font-semibold text-slate-900">{al.title}</div>
                          <div className="text-xs text-slate-600 mt-0.5 line-clamp-2">{al.description}</div>
                          {al.resolutionNote && (
                            <div className="text-[11px] text-emerald-700 mt-1">
                              Suite : {al.resolutionNote}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-xs">
                          {al.permitReference && <div className="font-mono font-semibold text-slate-800">{al.permitReference}</div>}
                          <div className="text-slate-500">{al.borderPostName || '-'}</div>
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge variant="outline" className={`whitespace-nowrap ${st.badgeClass}`}>
                            {st.label}
                          </Badge>
                          {al.resolvedAt && (
                            <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                              {formatDateTime(al.resolvedAt)}
                            </div>
                          )}
                        </td>
                        {canManage && (
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {al.status === 'OPEN' && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    setResolutionNote('');
                                    setResolveTarget({ id: al.id, title: al.title, nextStatus: 'INVESTIGATING' });
                                  }}
                                  className="h-7 px-2 text-xs whitespace-nowrap"
                                >
                                  Vérifier
                                </Button>
                              )}
                              {al.status !== 'RESOLVED' && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    setResolutionNote('');
                                    setResolveTarget({ id: al.id, title: al.title, nextStatus: 'RESOLVED' });
                                  }}
                                  className="h-7 px-2 text-xs text-emerald-800 border-emerald-300 hover:bg-emerald-50 whitespace-nowrap"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                                  Clôturer
                                </Button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Modale création d'une alerte */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-lg max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600" />
              Signaler une alerte CITES
            </DialogTitle>
            <DialogDescription className="text-xs">
              Déclarez un document falsifié, un spécimen frauduleux ou toute anomalie constatée.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateAlert} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Rubrique d&apos;alerte *</Label>
                <select
                  required
                  value={form.categoryCode}
                  onChange={(e) => {
                    const cat = activeCategories.find((c) => c.code === e.target.value);
                    setForm((p) => ({ ...p, categoryCode: e.target.value, severity: cat?.severity || p.severity }));
                  }}
                  className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                >
                  {activeCategories.map((c: any) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label>Gravité</Label>
                <select
                  value={form.severity || 'HIGH'}
                  onChange={(e) => setForm((p) => ({ ...p, severity: e.target.value }))}
                  className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                >
                  <option value="LOW">Faible</option>
                  <option value="MEDIUM">Moyenne</option>
                  <option value="HIGH">Élevée</option>
                  <option value="CRITICAL">Critique</option>
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <Label>Titre du signalement *</Label>
              <Input
                required
                value={form.title}
                onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                placeholder="Ex: Faux cachet détecté sur permis d'exportation..."
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Dossier / Permis lié (optionnel)</Label>
                <select
                  value={form.permitId}
                  onChange={(e) => setForm((p) => ({ ...p, permitId: e.target.value }))}
                  className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                >
                  <option value="">Aucun dossier sélectionné</option>
                  {permits.slice(0, 80).map((p: any) => (
                    <option key={p.id} value={p.id}>
                      {p.permitNumber || p.requestNumber}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label>Poste frontalier (optionnel)</Label>
                <select
                  value={form.borderPostId}
                  onChange={(e) => setForm((p) => ({ ...p, borderPostId: e.target.value }))}
                  className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                >
                  <option value="">Non précisé</option>
                  {borderPosts.map((bp: any) => (
                    <option key={bp.id} value={bp.id}>
                      {bp.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {!form.permitId && (
              <div className="space-y-1">
                <Label>N° document suspect / référence (optionnel)</Label>
                <Input
                  value={form.permitReference}
                  onChange={(e) => setForm((p) => ({ ...p, permitReference: e.target.value }))}
                  placeholder="Ex: SN-2026-EXP-00999"
                />
              </div>
            )}

            <div className="space-y-1">
              <Label>Description détaillée *</Label>
              <Textarea
                required
                rows={4}
                value={form.description}
                onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                placeholder="Décrivez les faits constatés, espèces concernées, anomalies observées..."
              />
            </div>

            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)} className="whitespace-nowrap">
                Annuler
              </Button>
              <Button type="submit" disabled={saving} className="bg-black hover:bg-slate-800 text-white whitespace-nowrap">
                {saving ? 'Envoi...' : 'Enregistrer l’alerte'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modale mise à jour / clôture d'alerte */}
      <Dialog open={Boolean(resolveTarget)} onOpenChange={(o) => !o && setResolveTarget(null)}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md">
          <DialogHeader>
            <DialogTitle>
              {resolveTarget?.nextStatus === 'RESOLVED' ? "Clôturer l'alerte" : 'Passer en vérification'}
            </DialogTitle>
            <DialogDescription className="text-xs">{resolveTarget?.title}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Note de suivi / conclusion (optionnel)</Label>
            <Textarea
              rows={3}
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              placeholder="Constat de vérification, mesure prise..."
            />
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setResolveTarget(null)}>
              Annuler
            </Button>
            <Button
              type="button"
              disabled={saving}
              onClick={handleUpdateStatus}
              className="bg-black hover:bg-slate-800 text-white"
            >
              Confirmer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
