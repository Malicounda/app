import { citesFetch } from '@/lib/citesFetch';
import { useVirtualTableWindow } from '@/hooks/useVirtualTableWindow';
import {
  CITES_REFERENCE_CATEGORIES,
  CITES_REFERENCE_CATEGORY_META,
  type CitesReferenceCategory,
  type CitesReferenceItem,
} from '@shared/cites';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Edit, Plus, Save, Search, Trash2 } from 'lucide-react';
import React, { useDeferredValue, useMemo, useState } from 'react';
import { toast } from 'sonner';

interface CitesReferenceItemsManagerProps {
  items: CitesReferenceItem[];
  onRefresh: () => void;
}

export default function CitesReferenceItemsManager({ items, onRefresh }: CitesReferenceItemsManagerProps) {
  const [category, setCategory] = useState<CitesReferenceCategory>('CERTIFICATE_TYPE');
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CitesReferenceItem | null>(null);
  const [form, setForm] = useState({ code: '', label: '', dialCode: '', requiresBack: true, sortOrder: '10', isActive: true });
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CitesReferenceItem | null>(null);

  const meta = CITES_REFERENCE_CATEGORY_META[category];

  const countsByCategory = useMemo(() => {
    const map: Record<string, number> = {};
    for (const c of CITES_REFERENCE_CATEGORIES) map[c] = 0;
    for (const it of items) map[it.category] = (map[it.category] || 0) + 1;
    return map;
  }, [items]);

  const deferredSearch = useDeferredValue(search);

  const rows = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return items
      .filter((it) => it.category === category)
      .filter((it) => {
        if (!q) return true;
        return (
          it.label.toLowerCase().includes(q) ||
          it.code.toLowerCase().includes(q) ||
          String(it.meta?.dialCode || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'fr'));
  }, [items, category, deferredSearch]);

  const rowsWindow = useVirtualTableWindow(rows, {
    rowHeight: 44,
    viewportHeight: 520,
    overscan: 10,
    threshold: 50,
    resetKey: `${category}|${deferredSearch}`,
  });

  const openCreate = () => {
    setEditing(null);
    setForm({ code: '', label: '', dialCode: '', requiresBack: true, sortOrder: String(rows.length + 1), isActive: true });
    setModalOpen(true);
  };

  const openEdit = (it: CitesReferenceItem) => {
    setEditing(it);
    setForm({
      code: it.code,
      label: it.label,
      dialCode: String(it.meta?.dialCode || ''),
      requiresBack: Boolean(it.meta?.requiresBack),
      sortOrder: String(it.sortOrder ?? 10),
      isActive: it.isActive !== false,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.label.trim()) {
      toast.error('Veuillez saisir un libellé.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        category,
        code: form.code.trim() || undefined,
        label: form.label.trim(),
        dialCode: category === 'COUNTRY' ? form.dialCode.trim() || null : undefined,
        requiresBack: category === 'IDENTITY_DOC_TYPE' ? form.requiresBack : undefined,
        sortOrder: Number(form.sortOrder) || 10,
        isActive: form.isActive,
      };
      const res = await citesFetch(
        editing ? `/api/cites/reference-items/${editing.id}` : '/api/cites/reference-items',
        {
          method: editing ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.message || 'Enregistrement impossible.');
        return;
      }
      toast.success(editing ? 'Élément mis à jour.' : 'Élément ajouté à la liste dynamique.');
      setModalOpen(false);
      onRefresh();
    } catch {
      toast.error('Erreur réseau.');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await citesFetch(`/api/cites/reference-items/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.message || 'Suppression impossible.');
        return;
      }
      toast.success('Élément supprimé.');
      setDeleteTarget(null);
      onRefresh();
    } catch {
      toast.error('Erreur réseau.');
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base">{meta.label}</CardTitle>
            <CardDescription>{meta.description}</CardDescription>
          </div>
          {category !== 'PERMIT_STATUS' && category !== 'AGENT_ROLE' && (
            <Button
              type="button"
              size="sm"
              onClick={openCreate}
              className="bg-black hover:bg-slate-800 text-white h-8 text-xs whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 mr-1.5" />
              Ajouter
            </Button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {CITES_REFERENCE_CATEGORIES.map((cat) => {
            const active = category === cat;
            return (
              <Button
                key={cat}
                type="button"
                size="sm"
                variant={active ? 'default' : 'outline'}
                onClick={() => {
                  setCategory(cat);
                  setSearch('');
                }}
                className={`h-8 text-xs whitespace-nowrap ${
                  active ? 'bg-teal-800 hover:bg-teal-900 text-white' : 'bg-white'
                }`}
              >
                {CITES_REFERENCE_CATEGORY_META[cat].shortLabel} ({countsByCategory[cat] || 0})
              </Button>
            );
          })}
        </div>

        <div className="relative max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={category === 'COUNTRY' ? 'Filtrer pays, code ISO ou +221...' : 'Filtrer libellé ou code...'}
            className="pl-9 h-9 text-xs sm:text-sm"
          />
        </div>
      </CardHeader>

      <CardContent className="p-0">
        <div
          ref={rowsWindow.scrollRef}
          onScroll={rowsWindow.onScroll}
          className="overflow-x-auto border-t bg-white max-h-[max(220px,calc(100dvh-410px))] overflow-y-auto overscroll-y-contain"
        >
          <table className="w-full min-w-[640px] table-fixed text-xs sm:text-sm">
            <colgroup>
              <col className="w-[64px]" />
              <col className="w-[140px]" />
              <col className={category === 'COUNTRY' || category === 'IDENTITY_DOC_TYPE' ? 'w-[34%]' : 'w-[48%]'} />
              {(category === 'COUNTRY' || category === 'IDENTITY_DOC_TYPE') && <col className="w-[125px]" />}
              <col className="w-[95px]" />
              <col className="w-[100px]" />
            </colgroup>
            <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10">
              <tr>
                <th className="px-3 py-2 text-left truncate">Ordre</th>
                <th className="px-3 py-2 text-left truncate">Code</th>
                <th className="px-3 py-2 text-left truncate">Libellé</th>
                {category === 'COUNTRY' && <th className="px-3 py-2 text-left truncate">Indicatif</th>}
                {category === 'IDENTITY_DOC_TYPE' && <th className="px-3 py-2 text-left truncate">Faces</th>}
                <th className="px-3 py-2 text-center truncate">Statut</th>
                <th className="px-3 py-2 text-right truncate">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={category === 'COUNTRY' || category === 'IDENTITY_DOC_TYPE' ? 6 : 5} className="px-4 py-8 text-center text-slate-500">
                    Aucun élément configuré pour cette liste.
                  </td>
                </tr>
              ) : (
                <>
                  {rowsWindow.topSpacerHeight > 0 && (
                    <tr aria-hidden="true" className="border-0">
                      <td
                        colSpan={category === 'COUNTRY' || category === 'IDENTITY_DOC_TYPE' ? 6 : 5}
                        style={{ height: rowsWindow.topSpacerHeight, padding: 0, border: 0 }}
                      />
                    </tr>
                  )}
                  {rowsWindow.visibleItems.map((it) => {
                    const protectedPhoto = it.category === 'DOC_TYPE' && it.code === 'PHOTO_SPECIMEN';
                    const protectedStatus = it.category === 'PERMIT_STATUS';
                    const protectedRole = it.category === 'AGENT_ROLE';
                    const isProtected = protectedPhoto || protectedStatus || protectedRole;
                    return (
                      <tr key={it.id} className="h-[44px] hover:bg-slate-50/80">
                        <td className="px-3 py-1.5 tabular-nums text-slate-500">{it.sortOrder}</td>
                        <td className="px-3 py-1.5 font-mono text-xs font-bold text-teal-800 truncate" title={it.code}>
                          {it.code}
                        </td>
                        <td className="px-3 py-1.5 font-medium text-slate-900 truncate" title={it.label}>
                          {it.label}
                        </td>
                        {category === 'COUNTRY' && (
                          <td className="px-3 py-1.5 tabular-nums text-slate-700 truncate">
                            {String(it.meta?.dialCode || '-')}
                          </td>
                        )}
                        {category === 'IDENTITY_DOC_TYPE' && (
                          <td className="px-3 py-1.5 whitespace-nowrap">
                            <Badge variant="outline" className="text-[11px] bg-slate-50">
                              {it.meta?.requiresBack ? 'Recto / Verso' : 'Recto seul'}
                            </Badge>
                          </td>
                        )}
                        <td className="px-3 py-1.5 text-center whitespace-nowrap">
                          <Badge
                            variant="outline"
                            className={it.isActive ? 'border-emerald-300 text-emerald-800 bg-emerald-50' : 'text-slate-500'}
                          >
                            {it.isActive ? 'Actif' : 'Inactif'}
                          </Badge>
                        </td>
                        <td className="px-3 py-1.5 text-right whitespace-nowrap">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openEdit(it)}
                            className="h-8 w-8 p-0 text-slate-600 hover:bg-slate-100"
                          >
                            <Edit className="w-4 h-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={isProtected}
                            title={
                              protectedStatus
                                ? 'Statut système protégé (libellé modifiable)'
                                : protectedPhoto
                                  ? 'Requis pour le dépôt photo obligatoire'
                                  : 'Supprimer'
                            }
                            onClick={() => setDeleteTarget(it)}
                            className="h-8 w-8 p-0 text-red-600 hover:bg-red-50 disabled:opacity-40"
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                  {rowsWindow.bottomSpacerHeight > 0 && (
                    <tr aria-hidden="true" className="border-0">
                      <td
                        colSpan={category === 'COUNTRY' || category === 'IDENTITY_DOC_TYPE' ? 6 : 5}
                        style={{ height: rowsWindow.bottomSpacerHeight, padding: 0, border: 0 }}
                      />
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        </div>
      </CardContent>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? 'Modifier un élément' : `Ajouter (${meta.shortLabel})`}</DialogTitle>
            <DialogDescription className="text-xs">{meta.description}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Code {editing ? '' : '(auto si vide)'}</Label>
                <Input
                  disabled={Boolean(editing)}
                  maxLength={64}
                  value={form.code}
                  onChange={(e) => setForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                  placeholder={meta.codePlaceholder}
                />
              </div>
              <div className="space-y-1">
                <Label>Ordre</Label>
                <Input
                  type="number"
                  min="0"
                  value={form.sortOrder}
                  onChange={(e) => setForm((p) => ({ ...p, sortOrder: e.target.value }))}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Libellé *</Label>
              <Input
                required
                maxLength={160}
                value={form.label}
                onChange={(e) => setForm((p) => ({ ...p, label: e.target.value }))}
                placeholder={meta.labelPlaceholder}
              />
            </div>
            {category === 'COUNTRY' && (
              <div className="space-y-1">
                <Label>Indicatif téléphonique</Label>
                <Input
                  maxLength={12}
                  value={form.dialCode}
                  onChange={(e) => setForm((p) => ({ ...p, dialCode: e.target.value }))}
                  placeholder="Ex: +221"
                />
              </div>
            )}
            {category === 'IDENTITY_DOC_TYPE' && (
              <label className="flex items-center gap-2 text-sm cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={form.requiresBack}
                  onChange={(e) => setForm((p) => ({ ...p, requiresBack: e.target.checked }))}
                  className="rounded border-slate-300"
                />
                <span>Nécessite un verso (capture Recto + Verso obligatoire)</span>
              </label>
            )}
            <label className="flex items-center gap-2 text-sm cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm((p) => ({ ...p, isActive: e.target.checked }))}
                className="rounded border-slate-300"
              />
              <span>Actif (proposé dans les formulaires)</span>
            </label>
            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)} className="whitespace-nowrap">
                Annuler
              </Button>
              <Button type="submit" disabled={saving} className="bg-black hover:bg-slate-800 text-white whitespace-nowrap">
                <Save className="w-4 h-4 mr-1.5" />
                {editing ? 'Mettre à jour' : 'Enregistrer'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent className="w-[calc(100vw-2rem)] max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmer la suppression</AlertDialogTitle>
            <AlertDialogDescription>
              Voulez-vous vraiment supprimer <strong>{deleteTarget?.label}</strong> ?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel className="whitespace-nowrap">Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-red-600 hover:bg-red-700 text-white whitespace-nowrap">
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
