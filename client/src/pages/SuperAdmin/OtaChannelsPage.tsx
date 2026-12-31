import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { authenticatedFetch } from '@/lib/authenticatedFetch';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  BarChart3,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  Eye,
  Globe,
  HardDriveDownload,
  History,
  Loader2,
  Lock,
  Monitor,
  MoreVertical,
  Package,
  Pause,
  Play,
  Plus,
  Rocket,
  RotateCcw,
  Search,
  Settings2,
  Smartphone,
  Trash2,
} from 'lucide-react';

type PlatformType = 'apk' | 'desktop' | 'web';

interface OtaChannelItem {
  channelKey: string;
  appLabel: string;
  platformType: PlatformType;
  domainCode: string;
  activeBundleId: string | null;
  activeVersion: string | null;
  activeChecksum: string | null;
  activePublishedAt: string | null;
  previousBundleId: string | null;
  minVersionCode: number;
  autoPublish: boolean;
  mandatory: boolean;
  paused: boolean;
  releaseNotes: string | null;
  isBuiltin: boolean;
  updatedByName: string | null;
  updatedAt: string;
  manifestUrl: string;
}

interface OtaBundleItem {
  bundleId: string;
  version: string;
  minVersionCode: number;
  checksum: string;
  zipFilename: string;
  zipSizeBytes: number;
  notes: string | null;
  publishedAt: string;
  createdAt: string;
  fileAvailable: boolean;
}

interface OtaAuditItem {
  id: number;
  channelKey: string;
  action: string;
  fromBundleId: string | null;
  toBundleId: string | null;
  actorName: string | null;
  details: Record<string, any>;
  createdAt: string;
}

interface OtaOverviewResponse {
  channels: OtaChannelItem[];
  bundles: OtaBundleItem[];
  auditLogs: OtaAuditItem[];
  stats: {
    totalChannels: number;
    activeChannels: number;
    pausedChannels: number;
    manualChannels: number;
    totalBundles: number;
    latestBundleId: string | null;
  };
}

function formatDateFr(iso?: string | null): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '-';
  }
}

function formatSizeMo(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '-';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

function formatActionLabel(action: string): string {
  switch (action) {
    case 'publish':
      return 'Publication ciblée';
    case 'auto_sync':
      return 'Sync automatique';
    case 'rollback':
      return 'Rollback';
    case 'pause':
      return 'Mise en pause';
    case 'resume':
      return 'Reprise';
    case 'config':
      return 'Configuration';
    case 'create_channel':
      return 'Création canal';
    case 'delete_channel':
      return 'Suppression canal';
    case 'download_bundle':
      return 'Téléchargement ZIP';
    case 'delete_bundle':
      return 'Suppression build';
    default:
      return action;
  }
}

function PlatformIcon({ type, className = 'w-4 h-4' }: { type: PlatformType; className?: string }) {
  if (type === 'apk') return <Smartphone className={className} />;
  if (type === 'desktop') return <Monitor className={className} />;
  return <Globe className={className} />;
}

function platformLabel(type: PlatformType): string {
  if (type === 'apk') return 'APK Mobile';
  if (type === 'desktop') return 'Desktop Electron';
  return 'Web';
}

export default function OtaChannelsPage() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [overview, setOverview] = useState<OtaOverviewResponse | null>(null);

  const [activeTab, setActiveTab] = useState<'channels' | 'versions' | 'bundles' | 'audit'>('channels');
  const [platformFilter, setPlatformFilter] = useState<'all' | PlatformType>('all');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);

  // Modales
  const [statsOpen, setStatsOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [configChannel, setConfigChannel] = useState<OtaChannelItem | null>(null);
  const [publishTarget, setPublishTarget] = useState<{
    mode: 'single' | 'batch';
    selectedChannels: string[];
    bundleId: string;
    releaseNotes: string;
    mandatory: boolean;
    unpause: boolean;
  } | null>(null);
  const [rollbackTarget, setRollbackTarget] = useState<OtaChannelItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OtaChannelItem | null>(null);
  const [selectedVersionChannelKey, setSelectedVersionChannelKey] = useState<string>('');
  const [switchVersionConfirm, setSwitchVersionConfirm] = useState<{
    channel: OtaChannelItem;
    bundle: OtaBundleItem;
    isDowngrade: boolean;
    pinManual: boolean;
  } | null>(null);
  const [bundleDetailTarget, setBundleDetailTarget] = useState<OtaBundleItem | null>(null);
  const [bundleAuthAction, setBundleAuthAction] = useState<{
    mode: 'download' | 'delete';
    bundle: OtaBundleItem;
  } | null>(null);
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPasswordError, setAdminPasswordError] = useState<string | null>(null);

  // Formulaire création canal
  const [newKey, setNewKey] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newPlatform, setNewPlatform] = useState<PlatformType>('apk');
  const [newDomain, setNewDomain] = useState('CHASSE');
  const [newMinVc, setNewMinVc] = useState('1');
  const [newAutoPublish, setNewAutoPublish] = useState(false);
  const [newMandatory, setNewMandatory] = useState(false);
  const [newNotes, setNewNotes] = useState('');

  // Formulaire édition canal
  const [editLabel, setEditLabel] = useState('');
  const [editDomain, setEditDomain] = useState('');
  const [editMinVc, setEditMinVc] = useState('5');
  const [editAutoPublish, setEditAutoPublish] = useState(true);
  const [editMandatory, setEditMandatory] = useState(false);
  const [editPaused, setEditPaused] = useState(false);
  const [editNotes, setEditNotes] = useState('');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authenticatedFetch('/api/superadmin/ota-channels/overview');
      if (!res.ok) throw new Error('Chargement impossible');
      const data = (await res.json()) as OtaOverviewResponse;
      setOverview(data);
    } catch (err: any) {
      toast({
        title: 'Erreur',
        description: err?.message || 'Impossible de charger les canaux de mise à jour.',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const openConfigModal = (ch: OtaChannelItem) => {
    setConfigChannel(ch);
    setEditLabel(ch.appLabel);
    setEditDomain(ch.domainCode);
    setEditMinVc(String(ch.minVersionCode));
    setEditAutoPublish(ch.autoPublish);
    setEditMandatory(ch.mandatory);
    setEditPaused(ch.paused);
    setEditNotes(ch.releaseNotes || '');
  };

  const handleSyncBuild = async () => {
    setBusyAction('sync');
    try {
      const res = await authenticatedFetch('/api/superadmin/ota-channels/sync-build', {
        method: 'POST',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'Erreur de synchronisation.');
      if (json.overview) setOverview(json.overview);
      toast({
        title: 'Catalogue synchronisé',
        description: json.message || 'Build courant vérifié.',
      });
    } catch (err: any) {
      toast({
        title: 'Synchronisation impossible',
        description: err?.message || 'Erreur lors de la lecture du build.',
        variant: 'destructive',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateChannel = async () => {
    if (!newKey.trim() || !newLabel.trim()) {
      toast({
        title: 'Champs requis',
        description: 'Indiquez une clé technique et un nom d\'application.',
        variant: 'destructive',
      });
      return;
    }
    setBusyAction('create');
    try {
      const res = await authenticatedFetch('/api/superadmin/ota-channels/channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelKey: newKey.trim().toLowerCase(),
          appLabel: newLabel.trim(),
          platformType: newPlatform,
          domainCode: newDomain.trim().toUpperCase() || 'GLOBAL',
          minVersionCode: Number(newMinVc) || 1,
          autoPublish: newAutoPublish,
          mandatory: newMandatory,
          releaseNotes: newNotes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'Création impossible.');
      if (json.overview) setOverview(json.overview);
      setCreateOpen(false);
      setNewKey('');
      setNewLabel('');
      setNewNotes('');
      toast({ title: 'Canal créé', description: json.message });
    } catch (err: any) {
      toast({
        title: 'Création impossible',
        description: err?.message || 'Vérifiez la clé du canal.',
        variant: 'destructive',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveConfig = async () => {
    if (!configChannel) return;
    setBusyAction(`cfg:${configChannel.channelKey}`);
    try {
      const res = await authenticatedFetch(
        `/api/superadmin/ota-channels/channels/${encodeURIComponent(configChannel.channelKey)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            appLabel: editLabel.trim(),
            domainCode: editDomain.trim().toUpperCase(),
            minVersionCode: Number(editMinVc) || 1,
            autoPublish: editAutoPublish,
            mandatory: editMandatory,
            paused: editPaused,
            releaseNotes: editNotes.trim() || null,
          }),
        }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'Enregistrement impossible.');
      if (json.overview) setOverview(json.overview);
      setConfigChannel(null);
      toast({ title: 'Canal mis à jour', description: json.message });
    } catch (err: any) {
      toast({
        title: 'Erreur',
        description: err?.message || 'Impossible de modifier ce canal.',
        variant: 'destructive',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleTogglePause = async (ch: OtaChannelItem) => {
    setBusyAction(`pause:${ch.channelKey}`);
    try {
      const res = await authenticatedFetch(
        `/api/superadmin/ota-channels/channels/${encodeURIComponent(ch.channelKey)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paused: !ch.paused }),
        }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'Action impossible.');
      if (json.overview) setOverview(json.overview);
      toast({
        title: !ch.paused ? 'Canal mis en pause' : 'Canal réactivé',
        description: !ch.paused
          ? `${ch.appLabel} ne recevra plus de mise à jour OTA tant qu'il est en pause.`
          : `${ch.appLabel} diffuse de nouveau son bundle actif.`,
      });
    } catch (err: any) {
      toast({ title: 'Erreur', description: err?.message || 'Action impossible.', variant: 'destructive' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmPublish = async () => {
    if (!publishTarget || !publishTarget.bundleId || publishTarget.selectedChannels.length === 0) return;
    setBusyAction('publish');
    try {
      const res = await authenticatedFetch('/api/superadmin/ota-channels/publish-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelKeys: publishTarget.selectedChannels,
          bundleId: publishTarget.bundleId,
          releaseNotes: publishTarget.releaseNotes.trim() || undefined,
          mandatory: publishTarget.mandatory,
          unpause: publishTarget.unpause,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'Publication impossible.');
      if (json.overview) setOverview(json.overview);
      setPublishTarget(null);
      toast({ title: 'Mise à jour publiée', description: json.message });
    } catch (err: any) {
      toast({ title: 'Erreur', description: err?.message || 'Publication impossible.', variant: 'destructive' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmRollback = async () => {
    if (!rollbackTarget) return;
    setBusyAction(`rollback:${rollbackTarget.channelKey}`);
    try {
      const res = await authenticatedFetch(
        `/api/superadmin/ota-channels/channels/${encodeURIComponent(rollbackTarget.channelKey)}/rollback`,
        { method: 'POST' }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'Rollback impossible.');
      if (json.overview) setOverview(json.overview);
      setRollbackTarget(null);
      toast({ title: 'Rollback effectué', description: json.message });
    } catch (err: any) {
      toast({ title: 'Erreur', description: err?.message || 'Rollback impossible.', variant: 'destructive' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmSwitchVersion = async () => {
    if (!switchVersionConfirm) return;
    const { channel, bundle, isDowngrade, pinManual } = switchVersionConfirm;
    setBusyAction(`switch:${channel.channelKey}:${bundle.bundleId}`);
    try {
      const res = await authenticatedFetch(
        `/api/superadmin/ota-channels/channels/${encodeURIComponent(channel.channelKey)}/publish`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bundleId: bundle.bundleId,
            unpause: channel.paused,
            ...(pinManual ? { autoPublish: false } : {}),
          }),
        }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'Opération impossible.');
      if (json.overview) setOverview(json.overview);
      setSwitchVersionConfirm(null);
      toast({
        title: isDowngrade ? 'Canal rétrogradé' : 'Version attribuée',
        description: `${channel.appLabel} diffuse désormais ${bundle.bundleId} (v${bundle.version})${
          pinManual ? ' en mode Manuel ciblé' : ''
        }.`,
      });
    } catch (err: any) {
      toast({
        title: 'Erreur',
        description: err?.message || 'Impossible de changer la version de ce canal.',
        variant: 'destructive',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyAction(`del:${deleteTarget.channelKey}`);
    try {
      const res = await authenticatedFetch(
        `/api/superadmin/ota-channels/channels/${encodeURIComponent(deleteTarget.channelKey)}`,
        { method: 'DELETE' }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'Suppression impossible.');
      if (json.overview) setOverview(json.overview);
      setDeleteTarget(null);
      toast({ title: 'Canal supprimé', description: json.message });
    } catch (err: any) {
      toast({ title: 'Erreur', description: err?.message || 'Suppression impossible.', variant: 'destructive' });
    } finally {
      setBusyAction(null);
    }
  };

  const copyManifestUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: 'Lien copié', description: url });
    } catch {
      toast({ title: 'Copie impossible', description: url, variant: 'destructive' });
    }
  };

  const openBundleAuthModal = (mode: 'download' | 'delete', bundle: OtaBundleItem) => {
    setAdminPassword('');
    setAdminPasswordError(null);
    setBundleAuthAction({ mode, bundle });
  };

  const handleConfirmBundleAuthAction = async () => {
    if (!bundleAuthAction) return;
    if (!adminPassword.trim()) {
      setAdminPasswordError('Veuillez saisir votre mot de passe SuperAdmin.');
      return;
    }

    const { mode, bundle } = bundleAuthAction;
    setAdminPasswordError(null);
    setBusyAction(`bundle:${mode}:${bundle.bundleId}`);

    try {
      if (mode === 'download') {
        const res = await authenticatedFetch(
          `/api/superadmin/ota-channels/bundles/${encodeURIComponent(bundle.bundleId)}/download`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: adminPassword }),
          }
        );

        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          setAdminPasswordError(errJson?.message || 'Mot de passe incorrect ou téléchargement impossible.');
          return;
        }

        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = bundle.zipFilename || `${bundle.bundleId}.zip`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => window.URL.revokeObjectURL(url), 10000);

        setBundleAuthAction(null);
        setAdminPassword('');
        toast({
          title: 'Téléchargement démarré',
          description: `${bundle.zipFilename} (v${bundle.version})`,
        });
        void loadOverview();
      } else {
        const res = await authenticatedFetch(
          `/api/superadmin/ota-channels/bundles/${encodeURIComponent(bundle.bundleId)}`,
          {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: adminPassword }),
          }
        );

        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setAdminPasswordError(json?.message || 'Suppression impossible.');
          return;
        }

        if (json.overview) setOverview(json.overview);
        if (bundleDetailTarget?.bundleId === bundle.bundleId) {
          setBundleDetailTarget(null);
        }
        setBundleAuthAction(null);
        setAdminPassword('');
        toast({
          title: 'Build supprimé',
          description: json.message || `Build ${bundle.bundleId} supprimé.`,
        });
      }
    } catch (err: any) {
      setAdminPasswordError(err?.message || 'Erreur réseau lors de la vérification.');
    } finally {
      setBusyAction(null);
    }
  };

  const filteredChannels = useMemo(() => {
    const list = overview?.channels || [];
    const q = deferredSearch.trim().toLowerCase();
    return list.filter((ch) => {
      if (platformFilter !== 'all' && ch.platformType !== platformFilter) return false;
      if (!q) return true;
      return (
        ch.appLabel.toLowerCase().includes(q) ||
        ch.channelKey.toLowerCase().includes(q) ||
        ch.domainCode.toLowerCase().includes(q) ||
        (ch.activeBundleId || '').toLowerCase().includes(q)
      );
    });
  }, [overview?.channels, platformFilter, deferredSearch]);

  const bundles = overview?.bundles || [];
  const auditLogs = overview?.auditLogs || [];
  const stats = overview?.stats;
  const latestAvailableBundle = useMemo(
    () => bundles.find((b) => b.fileAvailable) || null,
    [bundles]
  );
  const effectiveVersionChannel = useMemo(() => {
    const list = overview?.channels || [];
    if (list.length === 0) return null;
    if (selectedVersionChannelKey) {
      const found = list.find((c) => c.channelKey === selectedVersionChannelKey);
      if (found) return found;
    }
    return list[0];
  }, [selectedVersionChannelKey, overview?.channels]);

  const openChannelVersionsTab = (channelKey: string) => {
    setSelectedVersionChannelKey(channelKey);
    setActiveTab('versions');
  };

  return (
    <div className="space-y-4 max-w-full min-w-0">
      {/* Ligne d'en-tête directe sur le fond neutre (Règles 17 et 20) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">
            Diffusion souveraine et ciblée des mises à jour par application (APK mobiles, Desktop Electron et Web).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleSyncBuild()}
            disabled={busyAction === 'sync'}
            className="gap-1.5 whitespace-nowrap shrink-0"
          >
            {busyAction === 'sync' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <HardDriveDownload className="w-3.5 h-3.5" />
            )}
            <span>Détecter le build</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setStatsOpen(true)}
            className="gap-1.5 whitespace-nowrap shrink-0"
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>Analyse</span>
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={() => setCreateOpen(true)}
            className="gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nouveau canal</span>
          </Button>
        </div>
      </div>

      {/* Barre d'onglets autonome */}
      <div className="bg-card border border-border rounded-lg p-1.5 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setActiveTab('channels')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'channels'
              ? 'bg-emerald-50 text-emerald-900 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800'
              : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
          }`}
        >
          <Rocket className="w-3.5 h-3.5" />
          <span>Canaux par application ({overview?.channels.length ?? 0})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('versions')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'versions'
              ? 'bg-emerald-50 text-emerald-900 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800'
              : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>Versions par canal</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('bundles')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'bundles'
              ? 'bg-emerald-50 text-emerald-900 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800'
              : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
          }`}
        >
          <Package className="w-3.5 h-3.5" />
          <span>Catalogue des builds ({bundles.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'audit'
              ? 'bg-emerald-50 text-emerald-900 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800'
              : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
          }`}
        >
          <ClipboardList className="w-3.5 h-3.5" />
          <span>Journal de diffusion ({auditLogs.length})</span>
        </button>
      </div>

      {/* ONGLET 1 : Canaux par application */}
      {activeTab === 'channels' && (
        <>
          <div className="bg-card border border-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-4 h-4 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher un canal, domaine ou bundle..."
                className="pl-8 h-8 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: 'all', label: 'Tous' },
                  { key: 'apk', label: 'APK mobiles' },
                  { key: 'desktop', label: 'Desktop' },
                  { key: 'web', label: 'Web' },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setPlatformFilter(pill.key)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    platformFilter === pill.key
                      ? 'bg-emerald-50 text-emerald-900 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800'
                      : 'border border-border text-muted-foreground hover:bg-muted/50'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-card border border-border rounded-lg overflow-hidden">
            {loading ? (
              <div className="py-12 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Chargement des canaux...</span>
              </div>
            ) : filteredChannels.length === 0 ? (
              <div className="py-12 text-center text-xs text-muted-foreground">
                Aucun canal ne correspond à ce filtre.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-muted/40 border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="text-left px-3.5 py-2.5 font-semibold">Application / Canal</th>
                      <th className="text-left px-3 py-2.5 font-semibold">Build actif</th>
                      <th className="text-left px-3 py-2.5 font-semibold">Mode et seuil</th>
                      <th className="text-left px-3 py-2.5 font-semibold">Statut</th>
                      <th className="text-right px-3.5 py-2.5 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredChannels.map((ch) => {
                      const isLatest =
                        Boolean(latestAvailableBundle?.bundleId) &&
                        ch.activeBundleId === latestAvailableBundle?.bundleId;
                      const canRollback =
                        Boolean(ch.previousBundleId) && ch.previousBundleId !== ch.activeBundleId;
                      return (
                        <tr key={ch.channelKey} className="hover:bg-muted/25 transition-colors">
                          <td className="px-3.5 py-3 align-middle">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="h-8 w-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800/70 flex items-center justify-center text-emerald-700 dark:text-emerald-300 shrink-0">
                                <PlatformIcon type={ch.platformType} className="w-4 h-4" />
                              </div>
                              <div className="min-w-0">
                                <div className="font-semibold text-foreground flex items-center gap-1.5 flex-wrap">
                                  <span className="truncate">{ch.appLabel}</span>
                                  <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                                    {ch.domainCode}
                                  </Badge>
                                </div>
                                <div className="text-[11px] text-muted-foreground flex items-center gap-1.5 mt-0.5">
                                  <code className="font-mono text-[10px]">{ch.channelKey}</code>
                                  <span>-</span>
                                  <span>{platformLabel(ch.platformType)}</span>
                                  <button
                                    type="button"
                                    onClick={() => void copyManifestUrl(ch.manifestUrl)}
                                    title="Copier l'URL du manifeste OTA"
                                    className="inline-flex items-center text-muted-foreground hover:text-foreground"
                                  >
                                    <Copy className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="px-3 py-3 align-middle">
                            {ch.activeBundleId ? (
                              <div className="space-y-0.5">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <code className="font-mono text-[11px] font-semibold text-foreground">
                                    {ch.activeBundleId}
                                  </code>
                                  {ch.activeVersion && (
                                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                                      v{ch.activeVersion}
                                    </Badge>
                                  )}
                                  {isLatest && (
                                    <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] px-1.5 py-0">
                                      Dernier build
                                    </Badge>
                                  )}
                                </div>
                                <div className="text-[10px] text-muted-foreground">
                                  Maj : {formatDateFr(ch.updatedAt)}
                                  {ch.updatedByName ? ` - ${ch.updatedByName}` : ''}
                                </div>
                              </div>
                            ) : (
                              <span className="text-muted-foreground italic">Aucun build assigné</span>
                            )}
                          </td>

                          <td className="px-3 py-3 align-middle">
                            <div className="flex flex-col gap-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <Badge
                                  variant="outline"
                                  className={
                                    ch.autoPublish
                                      ? 'bg-sky-50 text-sky-800 border-sky-200 text-[10px]'
                                      : 'bg-amber-50 text-amber-900 border-amber-200 text-[10px]'
                                  }
                                >
                                  {ch.autoPublish ? 'Auto-sync' : 'Manuel ciblé'}
                                </Badge>
                                {ch.mandatory && (
                                  <Badge className="bg-red-100 text-red-800 border border-red-200 text-[10px]">
                                    Obligatoire
                                  </Badge>
                                )}
                              </div>
                              <span className="text-[10px] text-muted-foreground">
                                minVersionCode : {ch.minVersionCode}
                              </span>
                            </div>
                          </td>

                          <td className="px-3 py-3 align-middle">
                            {ch.paused ? (
                              <Badge className="bg-amber-100 text-amber-900 border border-amber-200 text-[11px]">
                                En pause
                              </Badge>
                            ) : ch.activeBundleId ? (
                              <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-200 text-[11px]">
                                Actif
                              </Badge>
                            ) : (
                              <Badge variant="secondary" className="text-[11px]">
                                En attente
                              </Badge>
                            )}
                          </td>

                          <td className="px-3.5 py-3 align-middle text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              {isLatest && !ch.paused ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled
                                  title="Ce canal utilise déjà le dernier build disponible"
                                  className="h-7 px-2.5 text-[11px] gap-1 whitespace-nowrap shrink-0 border-emerald-200 bg-emerald-50/70 text-emerald-700 disabled:opacity-90"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>À jour</span>
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={!latestAvailableBundle}
                                  onClick={() =>
                                    setPublishTarget({
                                      mode: 'single',
                                      selectedChannels: [ch.channelKey],
                                      bundleId: latestAvailableBundle?.bundleId || ch.activeBundleId || '',
                                      releaseNotes: ch.releaseNotes || '',
                                      mandatory: ch.mandatory,
                                      unpause: ch.paused,
                                    })
                                  }
                                  className="h-7 px-2.5 text-[11px] gap-1 whitespace-nowrap shrink-0 border-emerald-300 bg-emerald-600 text-white hover:bg-emerald-700"
                                >
                                  <Rocket className="w-3 h-3" />
                                  <span>Mettre à jour</span>
                                </Button>
                              )}

                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={bundles.length === 0}
                                onClick={() => openChannelVersionsTab(ch.channelKey)}
                                title="Voir la liste chronologique des versions et choisir ou rétrograder"
                                className="h-7 px-2 text-[11px] gap-1 whitespace-nowrap shrink-0"
                              >
                                <History className="w-3 h-3" />
                                <span>Versions</span>
                              </Button>

                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={!canRollback || busyAction === `rollback:${ch.channelKey}`}
                                onClick={() => setRollbackTarget(ch)}
                                title={
                                  canRollback
                                    ? `Revenir vers ${ch.previousBundleId}`
                                    : 'Aucune version précédente sur ce canal'
                                }
                                className="h-7 px-2 text-[11px] gap-1 whitespace-nowrap shrink-0"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Rollback</span>
                              </Button>

                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busyAction === `pause:${ch.channelKey}`}
                                onClick={() => void handleTogglePause(ch)}
                                className="h-7 px-2 text-[11px] gap-1 whitespace-nowrap shrink-0"
                              >
                                {ch.paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                                <span>{ch.paused ? 'Reprendre' : 'Pause'}</span>
                              </Button>

                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => openConfigModal(ch)}
                                title="Configurer ce canal"
                                className="h-7 w-7 p-0 shrink-0"
                              >
                                <Settings2 className="w-3.5 h-3.5" />
                              </Button>

                              {!ch.isBuiltin && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setDeleteTarget(ch)}
                                  title="Supprimer ce canal"
                                  className="h-7 w-7 p-0 text-red-600 hover:text-red-700 hover:bg-red-50 shrink-0"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* ONGLET 2 : Versions par canal (sous-onglet par application + chronologie des builds) */}
      {activeTab === 'versions' && (
        <div className="space-y-3">
          {/* Sélecteur d'onglets par application / canal */}
          <div className="bg-card border border-border rounded-lg p-2 flex flex-wrap items-center gap-1.5">
            {(overview?.channels || []).map((ch) => {
              const isSelected = effectiveVersionChannel?.channelKey === ch.channelKey;
              return (
                <button
                  key={ch.channelKey}
                  type="button"
                  onClick={() => setSelectedVersionChannelKey(ch.channelKey)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-emerald-50 text-emerald-900 border border-emerald-300 shadow-2xs dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-700'
                      : 'border border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/50'
                  }`}
                >
                  <PlatformIcon type={ch.platformType} className="w-3.5 h-3.5 shrink-0" />
                  <span>{ch.appLabel}</span>
                  {ch.paused && (
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500" title="En pause" />
                  )}
                </button>
              );
            })}
          </div>

          {effectiveVersionChannel && (() => {
            const activeIdx = bundles.findIndex((b) => b.bundleId === effectiveVersionChannel.activeBundleId);
            const channelHistory = auditLogs.filter(
              (log) => log.channelKey === effectiveVersionChannel.channelKey
            );

            return (
              <div className="space-y-3">
                {/* Bandeau d'état du canal sélectionné */}
                <div className="bg-card border border-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="h-9 w-9 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
                      <PlatformIcon type={effectiveVersionChannel.platformType} className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-foreground flex items-center gap-1.5 flex-wrap">
                        <span>{effectiveVersionChannel.appLabel}</span>
                        <Badge variant="outline" className="text-[10px] font-mono">
                          {effectiveVersionChannel.channelKey}
                        </Badge>
                        {effectiveVersionChannel.paused ? (
                          <Badge className="bg-amber-100 text-amber-900 border border-amber-200 text-[10px]">
                            En pause
                          </Badge>
                        ) : (
                          <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-200 text-[10px]">
                            Actif
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Version servie aux utilisateurs :{' '}
                        <code className="font-mono font-semibold text-foreground">
                          {effectiveVersionChannel.activeBundleId || 'Aucune'}
                        </code>
                        {effectiveVersionChannel.activeVersion ? ` (v${effectiveVersionChannel.activeVersion})` : ''} - Mode{' '}
                        <strong>{effectiveVersionChannel.autoPublish ? 'Auto-sync' : 'Manuel ciblé'}</strong> - minVersionCode{' '}
                        <strong>{effectiveVersionChannel.minVersionCode}</strong>
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => openConfigModal(effectiveVersionChannel)}
                      className="h-7 px-2.5 text-[11px] gap-1 whitespace-nowrap shrink-0"
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                      <span>Configurer</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleTogglePause(effectiveVersionChannel)}
                      className="h-7 px-2.5 text-[11px] gap-1 whitespace-nowrap shrink-0"
                    >
                      {effectiveVersionChannel.paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                      <span>{effectiveVersionChannel.paused ? 'Reprendre' : 'Pause'}</span>
                    </Button>
                  </div>
                </div>

                {/* Liste chronologique des builds (du plus récent au plus ancien) */}
                <div className="bg-card border border-border rounded-lg overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-border bg-muted/30 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      Historique chronologique des builds ({bundles.length})
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      Choisissez la version à diffuser pour la prochaine mise à jour de ce canal
                    </span>
                  </div>

                  {bundles.length === 0 ? (
                    <div className="py-10 text-center text-xs text-muted-foreground">
                      Aucun build archivé dans le catalogue.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-muted/20 border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                          <tr>
                            <th className="text-left px-3.5 py-2 font-semibold">Date du build</th>
                            <th className="text-left px-3.5 py-2 font-semibold">Version / Bundle</th>
                            <th className="text-left px-3.5 py-2 font-semibold">Taille et empreinte</th>
                            <th className="text-left px-3.5 py-2 font-semibold">État pour ce canal</th>
                            <th className="text-right px-3.5 py-2 font-semibold">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {bundles.map((b, idx) => {
                            const isCurrent =
                              b.bundleId === effectiveVersionChannel.activeBundleId &&
                              !effectiveVersionChannel.paused;
                            const isAssignedWhilePaused =
                              b.bundleId === effectiveVersionChannel.activeBundleId &&
                              effectiveVersionChannel.paused;
                            const isDowngrade = activeIdx !== -1 && idx > activeIdx;
                            const isNewest = idx === 0;
                            const isRowBusy =
                              busyAction === `switch:${effectiveVersionChannel.channelKey}:${b.bundleId}`;

                            return (
                              <tr
                                key={b.bundleId}
                                className={
                                  isCurrent
                                    ? 'bg-emerald-50/45 dark:bg-emerald-950/25'
                                    : 'hover:bg-muted/25 transition-colors'
                                }
                              >
                                <td className="px-3.5 py-2.5 whitespace-nowrap text-muted-foreground">
                                  <div className="font-medium text-foreground">{formatDateFr(b.publishedAt)}</div>
                                  <div className="text-[10px] text-muted-foreground">
                                    {isNewest ? 'Build le plus récent' : `Archive #${bundles.length - idx}`}
                                  </div>
                                </td>

                                <td className="px-3.5 py-2.5">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <code className="font-mono font-semibold text-foreground">{b.bundleId}</code>
                                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                                      v{b.version}
                                    </Badge>
                                  </div>
                                  {b.notes && (
                                    <div className="text-[11px] text-muted-foreground truncate max-w-[260px] mt-0.5">
                                      {b.notes}
                                    </div>
                                  )}
                                </td>

                                <td className="px-3.5 py-2.5">
                                  <div className="text-foreground">{formatSizeMo(b.zipSizeBytes)}</div>
                                  <code className="font-mono text-[10px] text-muted-foreground">
                                    SHA-256 : {b.checksum.slice(0, 12)}...
                                  </code>
                                </td>

                                <td className="px-3.5 py-2.5">
                                  {isCurrent ? (
                                    <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px]">
                                      En ligne (active)
                                    </Badge>
                                  ) : isAssignedWhilePaused ? (
                                    <Badge className="bg-amber-100 text-amber-900 border border-amber-200 text-[10px]">
                                      Assignée (canal en pause)
                                    </Badge>
                                  ) : !b.fileAvailable ? (
                                    <Badge variant="outline" className="text-amber-700 border-amber-300 text-[10px]">
                                      ZIP absent
                                    </Badge>
                                  ) : isDowngrade ? (
                                    <Badge variant="outline" className="text-slate-600 border-slate-300 text-[10px]">
                                      Version antérieure
                                    </Badge>
                                  ) : (
                                    <Badge className="bg-sky-100 text-sky-900 border border-sky-200 text-[10px]">
                                      Plus récente disponible
                                    </Badge>
                                  )}
                                </td>

                                <td className="px-3.5 py-2.5 text-right">
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    {isCurrent ? (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled
                                        className="h-7 px-2.5 text-[11px] gap-1 border-emerald-200 bg-emerald-50 text-emerald-800 disabled:opacity-90 whitespace-nowrap"
                                      >
                                        <CheckCircle2 className="w-3 h-3" />
                                        <span>Actif</span>
                                      </Button>
                                    ) : !b.fileAvailable ? (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled
                                        className="h-7 px-2.5 text-[11px] whitespace-nowrap"
                                      >
                                        Indisponible
                                      </Button>
                                    ) : isDowngrade ? (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={isRowBusy}
                                        onClick={() =>
                                          setSwitchVersionConfirm({
                                            channel: effectiveVersionChannel,
                                            bundle: b,
                                            isDowngrade: true,
                                            pinManual: true,
                                          })
                                        }
                                        className="h-7 px-2.5 text-[11px] gap-1 border-amber-300 text-amber-800 hover:bg-amber-50 whitespace-nowrap"
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                        <span>Rétrograder</span>
                                      </Button>
                                    ) : (
                                      <Button
                                        type="button"
                                        size="sm"
                                        disabled={isRowBusy}
                                        onClick={() =>
                                          setSwitchVersionConfirm({
                                            channel: effectiveVersionChannel,
                                            bundle: b,
                                            isDowngrade: false,
                                            pinManual: false,
                                          })
                                        }
                                        className="h-7 px-2.5 text-[11px] gap-1 bg-emerald-700 hover:bg-emerald-800 text-white whitespace-nowrap"
                                      >
                                        <Rocket className="w-3 h-3" />
                                        <span>{isAssignedWhilePaused ? 'Réactiver' : 'Choisir'}</span>
                                      </Button>
                                    )}

                                    {(() => {
                                      const isActiveAnywhere = (overview?.channels || []).some(
                                        (c) => c.activeBundleId === b.bundleId
                                      );
                                      return (
                                        <DropdownMenu>
                                          <DropdownMenuTrigger asChild>
                                            <Button
                                              type="button"
                                              size="sm"
                                              variant="ghost"
                                              title="Détails et actions sur ce build"
                                              className="h-7 w-7 p-0 shrink-0"
                                            >
                                              <MoreVertical className="w-3.5 h-3.5" />
                                            </Button>
                                          </DropdownMenuTrigger>
                                          <DropdownMenuContent align="end" className="w-48">
                                            <DropdownMenuItem
                                              onClick={() => setBundleDetailTarget(b)}
                                              className="text-xs gap-2 cursor-pointer"
                                            >
                                              <Eye className="w-3.5 h-3.5" />
                                              <span>Détails du build</span>
                                            </DropdownMenuItem>
                                            <DropdownMenuItem
                                              disabled={!b.fileAvailable}
                                              onClick={() => openBundleAuthModal('download', b)}
                                              className="text-xs gap-2 cursor-pointer"
                                            >
                                              <Download className="w-3.5 h-3.5" />
                                              <span>Télécharger (.zip)</span>
                                            </DropdownMenuItem>
                                            <DropdownMenuSeparator />
                                            <DropdownMenuItem
                                              disabled={isActiveAnywhere}
                                              onClick={() => openBundleAuthModal('delete', b)}
                                              className="text-xs gap-2 cursor-pointer text-red-600 focus:text-red-700 focus:bg-red-50"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                              <span>
                                                {isActiveAnywhere ? 'Actif sur un canal' : 'Supprimer'}
                                              </span>
                                            </DropdownMenuItem>
                                          </DropdownMenuContent>
                                        </DropdownMenu>
                                      );
                                    })()}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Mini historique récent propre à ce canal */}
                {channelHistory.length > 0 && (
                  <div className="bg-card border border-border rounded-lg overflow-hidden">
                    <div className="px-3.5 py-2 border-b border-border bg-muted/20 text-[11px] font-semibold text-muted-foreground">
                      Derniers changements sur {effectiveVersionChannel.appLabel}
                    </div>
                    <div className="divide-y divide-border">
                      {channelHistory.slice(0, 6).map((h) => (
                        <div
                          key={h.id}
                          className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-muted-foreground">{formatDateFr(h.createdAt)}</span>
                            <Badge variant="outline" className="text-[10px]">
                              {formatActionLabel(h.action)}
                            </Badge>
                            <code className="font-mono text-[10px]">
                              {h.fromBundleId || '-'} {'->'} {h.toBundleId || '-'}
                            </code>
                          </div>
                          <span className="text-muted-foreground">{h.actorName || '-'}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* ONGLET 3 : Catalogue des builds */}
      {activeTab === 'bundles' && (
        <div className="bg-card border border-border rounded-lg overflow-hidden">
          {bundles.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground space-y-2">
              <p>Aucun build OTA enregistré dans le catalogue.</p>
              <Button type="button" size="sm" variant="outline" onClick={() => void handleSyncBuild()}>
                Détecter le build courant
              </Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-muted/40 border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="text-left px-3.5 py-2.5 font-semibold">Bundle</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Version et taille</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Empreinte SHA-256</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Canaux actifs</th>
                    <th className="text-right px-3.5 py-2.5 font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {bundles.map((b) => {
                    const usingChannels = (overview?.channels || []).filter(
                      (c) => c.activeBundleId === b.bundleId
                    );
                    return (
                      <tr key={b.bundleId} className="hover:bg-muted/25">
                        <td className="px-3.5 py-3">
                          <div className="font-mono font-semibold text-foreground">{b.bundleId}</div>
                          <div className="text-[10px] text-muted-foreground">
                            {formatDateFr(b.publishedAt)}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Badge variant="secondary" className="text-[10px]">
                              v{b.version}
                            </Badge>
                            <span className="text-muted-foreground">{formatSizeMo(b.zipSizeBytes)}</span>
                            {b.fileAvailable ? (
                              <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px]">
                                ZIP prêt
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-amber-700 border-amber-300 text-[10px]">
                                Archivé
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <code className="font-mono text-[10px] text-muted-foreground">
                            {b.checksum.slice(0, 16)}...
                          </code>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap gap-1">
                            {usingChannels.length > 0 ? (
                              usingChannels.map((uc) => (
                                <Badge key={uc.channelKey} variant="outline" className="text-[10px]">
                                  {uc.appLabel}
                                </Badge>
                              ))
                            ) : (
                              <span className="text-[11px] text-muted-foreground">-</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3.5 py-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={!b.fileAvailable}
                              onClick={() =>
                                setPublishTarget({
                                  mode: 'batch',
                                  selectedChannels: [],
                                  bundleId: b.bundleId,
                                  releaseNotes: b.notes || '',
                                  mandatory: false,
                                  unpause: false,
                                })
                              }
                              className="h-7 px-2.5 text-[11px] gap-1 whitespace-nowrap shrink-0 border-emerald-300 text-emerald-800 hover:bg-emerald-50"
                            >
                              <Rocket className="w-3 h-3" />
                              <span>Diffuser</span>
                            </Button>

                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  title="Détails et actions sur ce build"
                                  className="h-7 w-7 p-0 shrink-0"
                                >
                                  <MoreVertical className="w-3.5 h-3.5" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-48">
                                <DropdownMenuItem
                                  onClick={() => setBundleDetailTarget(b)}
                                  className="text-xs gap-2 cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>Détails du build</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  disabled={!b.fileAvailable}
                                  onClick={() => openBundleAuthModal('download', b)}
                                  className="text-xs gap-2 cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Télécharger (.zip)</span>
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  disabled={usingChannels.length > 0}
                                  onClick={() => openBundleAuthModal('delete', b)}
                                  className="text-xs gap-2 cursor-pointer text-red-600 focus:text-red-700 focus:bg-red-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>
                                    {usingChannels.length > 0 ? 'Actif sur un canal' : 'Supprimer'}
                                  </span>
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ONGLET 3 : Journal de diffusion */}
      {activeTab === 'audit' && (
        <div className="bg-card border border-border rounded-lg overflow-hidden">
          {auditLogs.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground">
              Aucune opération enregistrée pour le moment.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-muted/40 border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="text-left px-3.5 py-2.5 font-semibold">Date</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Canal</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Action</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Transition</th>
                    <th className="text-left px-3.5 py-2.5 font-semibold">Acteur</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-muted/25">
                      <td className="px-3.5 py-2.5 whitespace-nowrap text-muted-foreground">
                        {formatDateFr(log.createdAt)}
                      </td>
                      <td className="px-3 py-2.5">
                        <code className="font-mono text-[11px] font-semibold">{log.channelKey}</code>
                      </td>
                      <td className="px-3 py-2.5">
                        <Badge variant="outline" className="text-[10px]">
                          {formatActionLabel(log.action)}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px]">
                        {log.fromBundleId || '-'} {'->'} {log.toBundleId || '-'}
                      </td>
                      <td className="px-3.5 py-2.5 text-muted-foreground">
                        {log.actorName || '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Modale Analyse / Synthèse KPI (Règle 20 : cartes centrées) */}
      <Dialog open={statsOpen} onOpenChange={setStatsOpen}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-lg rounded-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="w-4 h-4 text-emerald-700" />
              <span>Synthèse des canaux de mise à jour</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Vue globale de la diffusion OTA par application et du catalogue de builds archivés.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-3 py-2">
            <div className="rounded-lg border border-border bg-muted/20 p-4 flex flex-col items-center justify-center text-center">
              <span className="text-xs text-muted-foreground">Canaux enregistrés</span>
              <span className="text-2xl font-bold text-foreground mt-1">{stats?.totalChannels ?? 0}</span>
              <span className="text-[11px] text-emerald-700 mt-0.5">
                {stats?.activeChannels ?? 0} actif(s)
              </span>
            </div>

            <div className="rounded-lg border border-border bg-muted/20 p-4 flex flex-col items-center justify-center text-center">
              <span className="text-xs text-muted-foreground">Mode manuel ciblé</span>
              <span className="text-2xl font-bold text-foreground mt-1">{stats?.manualChannels ?? 0}</span>
              <span className="text-[11px] text-amber-700 mt-0.5">
                {stats?.pausedChannels ?? 0} en pause
              </span>
            </div>

            <div className="rounded-lg border border-border bg-muted/20 p-4 flex flex-col items-center justify-center text-center">
              <span className="text-xs text-muted-foreground">Builds archivés</span>
              <span className="text-2xl font-bold text-foreground mt-1">{stats?.totalBundles ?? 0}</span>
              <span className="text-[11px] text-muted-foreground mt-0.5">Rollback 1 clic</span>
            </div>

            <div className="rounded-lg border border-border bg-muted/20 p-4 flex flex-col items-center justify-center text-center">
              <span className="text-xs text-muted-foreground">Dernier build</span>
              <span className="text-xs font-mono font-bold text-emerald-700 mt-2 break-all">
                {stats?.latestBundleId || '-'}
              </span>
              <span className="text-[11px] text-muted-foreground mt-1">Référence disque</span>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setStatsOpen(false)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale Création de canal (pour tout futur APK ou futur Desktop) */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-md rounded-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base">Nouveau canal de mise à jour</DialogTitle>
            <DialogDescription className="text-xs">
              Déclarez un canal dédié pour un futur APK mobile ou logiciel Desktop Electron.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            <div className="space-y-1">
              <Label className="text-xs">Clé du canal (URL manifeste)</Label>
              <Input
                value={newKey}
                onChange={(e) => setNewKey(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                placeholder="ex: reboisement ou desktop-alerte"
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Nom de l'application</Label>
              <Input
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="ex: EF Alerte Desktop"
                className="h-8 text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Plateforme</Label>
                <Select value={newPlatform} onValueChange={(v) => setNewPlatform(v as PlatformType)}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="apk">APK Mobile</SelectItem>
                    <SelectItem value="desktop">Desktop Electron</SelectItem>
                    <SelectItem value="web">Web</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Domaine</Label>
                <Input
                  value={newDomain}
                  onChange={(e) => setNewDomain(e.target.value.toUpperCase())}
                  placeholder="CHASSE, ALERTE, CITES..."
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">minVersionCode natif</Label>
                <Input
                  type="number"
                  min={1}
                  value={newMinVc}
                  onChange={(e) => setNewMinVc(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>

              <div className="flex items-center justify-between border border-border rounded-md px-2.5 h-8 mt-5">
                <span className="text-xs">Auto-sync</span>
                <Switch checked={newAutoPublish} onCheckedChange={setNewAutoPublish} />
              </div>
            </div>

            <div className="flex items-center justify-between border border-border rounded-md px-3 py-2">
              <span className="text-xs">Mise à jour obligatoire</span>
              <Switch checked={newMandatory} onCheckedChange={setNewMandatory} />
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Notes de version (optionnel)</Label>
              <Input
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="Affichées dans la notification client"
                className="h-8 text-xs"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
              Annuler
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busyAction === 'create'}
              onClick={() => void handleCreateChannel()}
              className="bg-emerald-700 hover:bg-emerald-800 text-white"
            >
              {busyAction === 'create' ? 'Création...' : 'Créer le canal'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale Configuration d'un canal */}
      <Dialog open={Boolean(configChannel)} onOpenChange={(o) => !o && setConfigChannel(null)}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-md rounded-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base">Configurer : {configChannel?.appLabel}</DialogTitle>
            <DialogDescription className="text-xs font-mono">
              {configChannel?.manifestUrl}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Nom affiché</Label>
                <Input
                  value={editLabel}
                  onChange={(e) => setEditLabel(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Domaine</Label>
                <Input
                  value={editDomain}
                  onChange={(e) => setEditDomain(e.target.value.toUpperCase())}
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Version native minimale (minVersionCode)</Label>
              <Input
                type="number"
                min={1}
                value={editMinVc}
                onChange={(e) => setEditMinVc(e.target.value)}
                className="h-8 text-xs"
              />
              <p className="text-[11px] text-muted-foreground">
                Les APK ayant un versionCode inférieur ignorent la mise à jour OTA. Baissez ce seuil uniquement si le build reste compatible.
              </p>
            </div>

            <div className="flex items-center justify-between border border-border rounded-md px-3 py-2">
              <div className="pr-2">
                <div className="text-xs font-medium">Publication automatique au déploiement</div>
                <div className="text-[11px] text-muted-foreground">
                  Désactivez pour garder ce canal en mode manuel ciblé.
                </div>
              </div>
              <Switch checked={editAutoPublish} onCheckedChange={setEditAutoPublish} />
            </div>

            <div className="flex items-center justify-between border border-border rounded-md px-3 py-2">
              <div className="pr-2">
                <div className="text-xs font-medium">Mise à jour obligatoire</div>
                <div className="text-[11px] text-muted-foreground">
                  Signale au client que la mise à jour est prioritaire.
                </div>
              </div>
              <Switch checked={editMandatory} onCheckedChange={setEditMandatory} />
            </div>

            <div className="flex items-center justify-between border border-border rounded-md px-3 py-2">
              <div className="pr-2">
                <div className="text-xs font-medium">Canal en pause</div>
                <div className="text-[11px] text-muted-foreground">
                  Bloque temporairement toute distribution OTA sur ce canal.
                </div>
              </div>
              <Switch checked={editPaused} onCheckedChange={setEditPaused} />
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Notes de version affichées</Label>
              <Input
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="ex: Améliorations messagerie et carte SIG"
                className="h-8 text-xs"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setConfigChannel(null)}>
              Annuler
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busyAction !== null}
              onClick={() => void handleSaveConfig()}
              className="bg-emerald-700 hover:bg-emerald-800 text-white"
            >
              Enregistrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modale Publication ciblée (1 canal ou multi-canaux) */}
      <Dialog open={Boolean(publishTarget)} onOpenChange={(o) => !o && setPublishTarget(null)}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-lg rounded-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base flex items-center gap-2">
              <Rocket className="w-4 h-4 text-emerald-700" />
              <span>Diffusion ciblée d'une mise à jour</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Choisissez le build exact et les applications destinataires. Les autres canaux ne seront pas affectés.
            </DialogDescription>
          </DialogHeader>

          {publishTarget && (
            <div className="space-y-3 py-1">
              <div className="space-y-1">
                <Label className="text-xs">Build à diffuser</Label>
                <Select
                  value={publishTarget.bundleId}
                  onValueChange={(v) => setPublishTarget({ ...publishTarget, bundleId: v })}
                >
                  <SelectTrigger className="h-8 text-xs font-mono">
                    <SelectValue placeholder="Sélectionner un bundle..." />
                  </SelectTrigger>
                  <SelectContent>
                    {bundles
                      .filter((b) => b.fileAvailable)
                      .map((b) => (
                        <SelectItem key={b.bundleId} value={b.bundleId} className="text-xs font-mono">
                          {b.bundleId} (v{b.version} - {formatSizeMo(b.zipSizeBytes)})
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Canaux ciblés ({publishTarget.selectedChannels.length})</Label>
                <div className="border border-border rounded-lg divide-y divide-border max-h-48 overflow-y-auto">
                  {(overview?.channels || []).map((ch) => {
                    const alreadyOnBundle =
                      Boolean(publishTarget.bundleId) &&
                      ch.activeBundleId === publishTarget.bundleId &&
                      !ch.paused;
                    const checked = !alreadyOnBundle && publishTarget.selectedChannels.includes(ch.channelKey);
                    return (
                      <label
                        key={ch.channelKey}
                        className={`flex items-center justify-between gap-2 px-3 py-2 text-xs ${
                          alreadyOnBundle ? 'opacity-60 cursor-not-allowed bg-muted/20' : 'cursor-pointer hover:bg-muted/30'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            disabled={alreadyOnBundle}
                            checked={checked}
                            onChange={() => {
                              if (alreadyOnBundle) return;
                              const next = checked
                                ? publishTarget.selectedChannels.filter((k) => k !== ch.channelKey)
                                : [...publishTarget.selectedChannels, ch.channelKey];
                              setPublishTarget({ ...publishTarget, selectedChannels: next });
                            }}
                            className="rounded border-slate-300 accent-emerald-700"
                          />
                          <PlatformIcon type={ch.platformType} className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                          <span className="font-medium truncate">{ch.appLabel}</span>
                          <code className="text-[10px] text-muted-foreground">({ch.channelKey})</code>
                        </div>
                        <span className="text-[10px] shrink-0">
                          {alreadyOnBundle ? (
                            <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] px-1.5 py-0">
                              Déjà à jour
                            </Badge>
                          ) : ch.paused ? (
                            <span className="text-amber-700">En pause</span>
                          ) : (
                            <span className="text-muted-foreground">{ch.activeBundleId || 'Aucun'}</span>
                          )}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Notes de version personnalisées (optionnel)</Label>
                <Input
                  value={publishTarget.releaseNotes}
                  onChange={(e) => setPublishTarget({ ...publishTarget, releaseNotes: e.target.value })}
                  placeholder="ex: Correctif messagerie et carte"
                  className="h-8 text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <Switch
                    checked={publishTarget.mandatory}
                    onCheckedChange={(v) => setPublishTarget({ ...publishTarget, mandatory: v })}
                  />
                  <span>Obligatoire</span>
                </label>
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <Switch
                    checked={publishTarget.unpause}
                    onCheckedChange={(v) => setPublishTarget({ ...publishTarget, unpause: v })}
                  />
                  <span>Sortir de pause si gelé</span>
                </label>
              </div>
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setPublishTarget(null)}>
              Annuler
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={
                busyAction === 'publish' ||
                !publishTarget?.bundleId ||
                publishTarget.selectedChannels.length === 0
              }
              onClick={() => void handleConfirmPublish()}
              className="bg-emerald-700 hover:bg-emerald-800 text-white gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{busyAction === 'publish' ? 'Publication...' : 'Publier'}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmation changement de version / rétrogradation sur un canal */}
      <AlertDialog open={Boolean(switchVersionConfirm)} onOpenChange={(o) => !o && setSwitchVersionConfirm(null)}>
        <AlertDialogContent className="w-[calc(100%-2rem)] sm:max-w-md rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-base">
              {switchVersionConfirm?.isDowngrade ? 'Confirmer la rétrogradation' : 'Attribuer cette version'}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs space-y-2">
              <span className="block">
                Le canal <strong>{switchVersionConfirm?.channel.appLabel}</strong> va diffuser le build{' '}
                <code className="font-mono">{switchVersionConfirm?.bundle.bundleId}</code> (v
                {switchVersionConfirm?.bundle.version} du {formatDateFr(switchVersionConfirm?.bundle.publishedAt)}) aux
                utilisateurs. Aucun autre canal ne sera touché.
              </span>
              {switchVersionConfirm && (
                <label className="flex items-center gap-2 pt-1 text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={switchVersionConfirm.pinManual}
                    onChange={(e) =>
                      setSwitchVersionConfirm({
                        ...switchVersionConfirm,
                        pinManual: e.target.checked,
                      })
                    }
                    className="rounded border-slate-300 accent-emerald-700"
                  />
                  <span>
                    Verrouiller ce canal en mode Manuel ciblé (ne pas écraser automatiquement au prochain déploiement)
                  </span>
                </label>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleConfirmSwitchVersion()}
              className={
                switchVersionConfirm?.isDowngrade
                  ? 'bg-amber-600 hover:bg-amber-700 text-white'
                  : 'bg-emerald-700 hover:bg-emerald-800 text-white'
              }
            >
              {switchVersionConfirm?.isDowngrade ? 'Rétrograder' : 'Appliquer'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmation Rollback (Règle 3 : AlertDialog dédié) */}
      <AlertDialog open={Boolean(rollbackTarget)} onOpenChange={(o) => !o && setRollbackTarget(null)}>
        <AlertDialogContent className="w-[calc(100%-2rem)] sm:max-w-md rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-base">
              <History className="w-4 h-4 text-amber-600" />
              <span>Confirmer le rollback</span>
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs">
              Le canal <strong>{rollbackTarget?.appLabel}</strong> va revenir de{' '}
              <code className="font-mono">{rollbackTarget?.activeBundleId || '-'}</code> vers{' '}
              <code className="font-mono">{rollbackTarget?.previousBundleId || '-'}</code>. Les autres canaux ne seront pas modifiés.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleConfirmRollback()}
              className="bg-amber-600 hover:bg-amber-700 text-white"
            >
              Effectuer le rollback
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmation Suppression canal personnalisé */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent className="w-[calc(100%-2rem)] sm:max-w-md rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-base">Supprimer le canal</AlertDialogTitle>
            <AlertDialogDescription className="text-xs">
              Voulez-vous supprimer définitivement le canal <strong>{deleteTarget?.appLabel}</strong> (
              <code className="font-mono">{deleteTarget?.channelKey}</code>) ?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleConfirmDelete()}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Modale Détails d'un build OTA */}
      <Dialog open={Boolean(bundleDetailTarget)} onOpenChange={(o) => !o && setBundleDetailTarget(null)}>
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-lg rounded-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base flex items-center gap-2">
              <Package className="w-4 h-4 text-emerald-700" />
              <span>Détails du build</span>
            </DialogTitle>
            <DialogDescription className="text-xs font-mono">
              {bundleDetailTarget?.bundleId}
            </DialogDescription>
          </DialogHeader>

          {bundleDetailTarget && (() => {
            const detailChannels = (overview?.channels || []).filter(
              (c) => c.activeBundleId === bundleDetailTarget.bundleId
            );
            return (
              <div className="space-y-3 py-1 text-xs">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-lg border border-border bg-muted/20 p-2.5">
                    <div className="text-[11px] text-muted-foreground">Version</div>
                    <div className="font-semibold text-foreground mt-0.5">v{bundleDetailTarget.version}</div>
                  </div>
                  <div className="rounded-lg border border-border bg-muted/20 p-2.5">
                    <div className="text-[11px] text-muted-foreground">Taille et disponibilité</div>
                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                      <span className="font-semibold text-foreground">
                        {formatSizeMo(bundleDetailTarget.zipSizeBytes)}
                      </span>
                      {bundleDetailTarget.fileAvailable ? (
                        <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px]">
                          ZIP prêt
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-amber-700 border-amber-300 text-[10px]">
                          Archivé
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-muted/20 p-2.5">
                    <div className="text-[11px] text-muted-foreground">Date de publication</div>
                    <div className="font-medium text-foreground mt-0.5">
                      {formatDateFr(bundleDetailTarget.publishedAt)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-muted/20 p-2.5">
                    <div className="text-[11px] text-muted-foreground">minVersionCode</div>
                    <div className="font-medium text-foreground mt-0.5">{bundleDetailTarget.minVersionCode}</div>
                  </div>
                </div>

                <div className="rounded-lg border border-border bg-muted/20 p-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-muted-foreground">Empreinte SHA-256</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void copyManifestUrl(bundleDetailTarget.checksum)}
                      className="h-6 px-2 text-[11px] gap-1"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copier</span>
                    </Button>
                  </div>
                  <code className="block font-mono text-[11px] break-all text-foreground">
                    {bundleDetailTarget.checksum}
                  </code>
                </div>

                <div className="rounded-lg border border-border bg-muted/20 p-2.5 space-y-1">
                  <div className="text-[11px] text-muted-foreground">Archive ZIP</div>
                  <code className="block font-mono text-[11px] break-all text-foreground">
                    {bundleDetailTarget.zipFilename}
                  </code>
                </div>

                <div className="rounded-lg border border-border bg-muted/20 p-2.5 space-y-1">
                  <div className="text-[11px] text-muted-foreground">Canaux utilisant ce build</div>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {detailChannels.length > 0 ? (
                      detailChannels.map((c) => (
                        <Badge key={c.channelKey} variant="outline" className="text-[10px]">
                          {c.appLabel}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-muted-foreground">Aucun canal actif sur ce build</span>
                    )}
                  </div>
                </div>

                {bundleDetailTarget.notes && (
                  <div className="rounded-lg border border-border bg-muted/20 p-2.5 space-y-1">
                    <div className="text-[11px] text-muted-foreground">Notes de version</div>
                    <p className="text-foreground">{bundleDetailTarget.notes}</p>
                  </div>
                )}

                <DialogFooter className="gap-2 pt-2 flex-wrap">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!bundleDetailTarget.fileAvailable}
                    onClick={() => openBundleAuthModal('download', bundleDetailTarget)}
                    className="gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Télécharger (.zip)</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={detailChannels.length > 0}
                    onClick={() => openBundleAuthModal('delete', bundleDetailTarget)}
                    className="gap-1.5 text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Supprimer</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setBundleDetailTarget(null)}
                  >
                    Fermer
                  </Button>
                </DialogFooter>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Modale de confirmation par mot de passe SuperAdmin (Téléchargement ou Suppression build) */}
      <Dialog
        open={Boolean(bundleAuthAction)}
        onOpenChange={(o) => {
          if (!o) {
            setBundleAuthAction(null);
            setAdminPassword('');
            setAdminPasswordError(null);
          }
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-md rounded-xl">
          <DialogHeader>
            <DialogTitle className="text-base flex items-center gap-2">
              <Lock
                className={`w-4 h-4 ${
                  bundleAuthAction?.mode === 'delete' ? 'text-red-600' : 'text-emerald-700'
                }`}
              />
              <span>
                {bundleAuthAction?.mode === 'delete'
                  ? 'Confirmer la suppression du build'
                  : 'Télécharger le build (.zip)'}
              </span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              {bundleAuthAction?.mode === 'delete' ? (
                <>
                  Saisissez votre mot de passe SuperAdmin pour supprimer définitivement{' '}
                  <code className="font-mono font-semibold">{bundleAuthAction.bundle.bundleId}</code> (v
                  {bundleAuthAction.bundle.version}) du catalogue et du disque.
                </>
              ) : (
                <>
                  Saisissez votre mot de passe SuperAdmin pour télécharger l'archive{' '}
                  <code className="font-mono font-semibold">{bundleAuthAction?.bundle.zipFilename}</code> (
                  {formatSizeMo(bundleAuthAction?.bundle.zipSizeBytes)}).
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleConfirmBundleAuthAction();
            }}
            className="space-y-3 py-1"
          >
            <div className="space-y-1.5">
              <Label htmlFor="ota-superadmin-password" className="text-xs">
                Mot de passe SuperAdmin
              </Label>
              <Input
                id="ota-superadmin-password"
                type="password"
                autoComplete="current-password"
                autoFocus
                value={adminPassword}
                onChange={(e) => {
                  setAdminPassword(e.target.value);
                  if (adminPasswordError) setAdminPasswordError(null);
                }}
                placeholder="Saisissez votre mot de passe..."
                className="h-9 text-xs"
              />
              {adminPasswordError && (
                <p className="text-[11px] text-red-600 font-medium">{adminPasswordError}</p>
              )}
            </div>

            <DialogFooter className="gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setBundleAuthAction(null);
                  setAdminPassword('');
                  setAdminPasswordError(null);
                }}
              >
                Annuler
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={busyAction !== null || !adminPassword.trim()}
                className={
                  bundleAuthAction?.mode === 'delete'
                    ? 'bg-red-600 hover:bg-red-700 text-white gap-1.5 whitespace-nowrap'
                    : 'bg-emerald-700 hover:bg-emerald-800 text-white gap-1.5 whitespace-nowrap'
                }
              >
                {busyAction !== null ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : bundleAuthAction?.mode === 'delete' ? (
                  <Trash2 className="w-3.5 h-3.5" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {busyAction !== null
                    ? 'Vérification...'
                    : bundleAuthAction?.mode === 'delete'
                      ? 'Supprimer'
                      : 'Télécharger'}
                </span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
