import { citesFetch } from '@/lib/citesFetch';
import { countriesList, dialCodeByCountry } from '@/lib/countries';
import { compressImageFileToDataUrlWebp, readFileAsDataUrl } from '@/lib/imageCompression';
import CitesCountrySelect, { type CitesCountryOption } from './CitesCountrySelect';
import {
  CITES_CERTIFICATE_TYPES,
  CITES_DECLARED_ORIGINS,
  CITES_DESCRIPTION_TERMS,
  CITES_DOC_TYPES,
  CITES_PERMIT_TYPES,
  CITES_PURPOSE_CODES,
  CITES_SOURCE_CODES,
  CITES_UNITS,
  clampCitesWords,
  countCitesWords,
  getLocalIsoDate,
  getTomorrowDate,
  isCitesValidUntilAfterRequestDate,
  validateCitesComplianceRules,
  type CitesPermitType,
  type CitesPurposeCode,
  type CitesReferenceItem,
  type CitesSourceCode,
} from '@shared/cites';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { DatePickerInput } from '@/components/ui/date-input';
import InternationalPhoneInput from '@/components/ui/InternationalPhoneInput';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { AlertCircle, Camera, ChevronLeft, ChevronRight, Lock, Paperclip, Pencil, Plus, Save, Send, Trash2, Upload, X } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

interface CitesSpeciesOption {
  id: number;
  scientificName: string;
  commonNameFr: string;
  appendix: 'I' | 'II' | 'III';
  kingdom: 'FAUNA' | 'FLORA';
  senegalQuotaAnnual?: number | null;
}

interface PermitItemDraft {
  citesSpeciesId?: number | null;
  declaredLabel: string;
  declaredOrigin: string;
  scientificName: string;
  commonName: string;
  description: string;
  appendix: 'I' | 'II' | 'III' | '';
  sourceCode: CitesSourceCode | '';
  quantityAuthorized: string;
  unit: string;
  annualExportedTotal: string;
  annualQuota: string;
  originCountry: string;
  originPermitNumber: string;
  originPermitDate: string;
  lastReexportCountry: string;
  lastReexportCertNumber: string;
  lastReexportCertDate: string;
}

interface PendingAttachmentDraft {
  localId: string;
  docType: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  dataUrl: string;
}

const emptyItem = (isCounterMode: boolean): PermitItemDraft => ({
  citesSpeciesId: null,
  declaredLabel: '',
  declaredOrigin: '',
  scientificName: '',
  commonName: '',
  description: '',
  appendix: isCounterMode ? 'II' : '',
  sourceCode: isCounterMode ? 'W' : '',
  quantityAuthorized: '1',
  unit: 'spécimens',
  annualExportedTotal: '',
  annualQuota: '',
  originCountry: 'Sénégal',
  originPermitNumber: '',
  originPermitDate: '',
  lastReexportCountry: '',
  lastReexportCertNumber: '',
  lastReexportCertDate: '',
});

interface CitesPermitTypeOption {
  code: string;
  label: string;
  enLabel?: string | null;
  prefix?: string;
  maxMonths: number;
  isActive?: boolean;
}

interface CitesPurposeCodeOption {
  code: string;
  label: string;
  enLabel?: string | null;
  isActive?: boolean;
}

export function getCitesLocalDraftKey(userId?: number | string | null, permitId?: number | null): string {
  return `cites_auto_draft_v1_${userId || 'anon'}_${permitId || 'new'}`;
}

interface CitesPermitFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  speciesCatalog: CitesSpeciesOption[];
  permitTypes?: CitesPermitTypeOption[];
  purposeCodes?: CitesPurposeCodeOption[];
  referenceItems?: CitesReferenceItem[];
  applicantNotesMaxWords?: number;
  userId?: number | string;
  isCounterMode: boolean;
  applicantProfile?: any | null;
  editPermit?: any | null;
  onSaved: () => void;
  onDraftSynced?: () => void;
}

export default function CitesPermitFormDialog({
  open,
  onOpenChange,
  speciesCatalog,
  permitTypes,
  purposeCodes,
  referenceItems = [],
  applicantNotesMaxWords = 100,
  userId,
  isCounterMode,
  applicantProfile,
  editPermit,
  onSaved,
  onDraftSynced,
}: CitesPermitFormDialogProps) {
  const activeRefItems = referenceItems.filter((r) => r.isActive !== false);
  const certificateTypesList = React.useMemo(() => {
    const dbRows = activeRefItems.filter((r) => r.category === 'CERTIFICATE_TYPE');
    if (dbRows.length > 0) return dbRows.map((r) => ({ value: r.label, label: r.label }));
    return CITES_CERTIFICATE_TYPES.map((c) => ({ value: c.label, label: c.label }));
  }, [activeRefItems]);
  const declaredOriginsList = React.useMemo(() => {
    const dbRows = activeRefItems.filter((r) => r.category === 'DECLARED_ORIGIN');
    if (dbRows.length > 0) return dbRows.map((r) => ({ value: r.code, label: r.label }));
    return [...CITES_DECLARED_ORIGINS];
  }, [activeRefItems]);
  const descriptionTermsList = React.useMemo(() => {
    const dbRows = activeRefItems.filter((r) => r.category === 'DESCRIPTION_TERM');
    if (dbRows.length > 0) return dbRows.map((r) => r.label);
    return CITES_DESCRIPTION_TERMS.map((d) => d.label);
  }, [activeRefItems]);
  const unitsList = React.useMemo(() => {
    const dbRows = activeRefItems.filter((r) => r.category === 'UNIT');
    if (dbRows.length > 0) return dbRows.map((r) => r.label);
    return [...CITES_UNITS];
  }, [activeRefItems]);
  const docTypesList = React.useMemo(() => {
    const dbRows = activeRefItems.filter((r) => r.category === 'DOC_TYPE');
    if (dbRows.length > 0) return dbRows.map((r) => ({ value: r.code, label: r.label }));
    return [...CITES_DOC_TYPES];
  }, [activeRefItems]);
  const countryOptions: CitesCountryOption[] = React.useMemo(() => {
    const dbRows = activeRefItems.filter((r) => r.category === 'COUNTRY');
    if (dbRows.length > 0) {
      return dbRows.map((r) => ({
        code: r.code,
        name: r.label,
        dialCode: typeof r.meta?.dialCode === 'string' ? r.meta.dialCode : '',
      }));
    }
    return countriesList.map((name) => ({ name, dialCode: dialCodeByCountry[name] || '' }));
  }, [activeRefItems]);
  const phoneCountries = React.useMemo(
    () =>
      countryOptions
        .filter((c) => Boolean(c.name && c.dialCode))
        .map((c) => ({ name: c.name, dialCode: c.dialCode! })),
    [countryOptions]
  );
  const effectivePermitTypes: CitesPermitTypeOption[] =
    permitTypes && permitTypes.length > 0
      ? permitTypes.filter((pt) => pt.isActive !== false)
      : (Object.keys(CITES_PERMIT_TYPES) as CitesPermitType[]).map((k) => ({
          code: k,
          label: CITES_PERMIT_TYPES[k].label,
          enLabel: CITES_PERMIT_TYPES[k].enLabel,
          prefix: CITES_PERMIT_TYPES[k].prefix,
          maxMonths: CITES_PERMIT_TYPES[k].maxMonths,
        }));
  const effectivePurposeCodes: CitesPurposeCodeOption[] =
    purposeCodes && purposeCodes.length > 0
      ? purposeCodes.filter((pc) => pc.isActive !== false)
      : (Object.keys(CITES_PURPOSE_CODES) as CitesPurposeCode[]).map((k) => ({
          code: k,
          label: CITES_PURPOSE_CODES[k].label.replace(/^[A-Z]\s*-\s*/i, ''),
          enLabel: CITES_PURPOSE_CODES[k].enLabel,
        }));
  const [saving, setSaving] = useState(false);
  const [permitType, setPermitType] = useState<string>('EXPORT');
  const [otherPermitType, setOtherPermitType] = useState('');
  const [customCertMode, setCustomCertMode] = useState(false);
  const [missingFields, setMissingFields] = useState<string[]>([]);
  const [purposeCode, setPurposeCode] = useState<string>('T');
  const [validUntil, setValidUntil] = useState('');
  const [importerName, setImporterName] = useState('');
  const [importerAddress, setImporterAddress] = useState('');
  const [importerCountry, setImporterCountry] = useState('');
  const [importerEmail, setImporterEmail] = useState('');
  const [importerPhone, setImporterPhone] = useState('');
  const [exporterName, setExporterName] = useState('');
  const [exporterAddress, setExporterAddress] = useState('');
  const [exporterCountry, setExporterCountry] = useState('Sénégal');
  const [exporterEmail, setExporterEmail] = useState('');
  const [exporterPhone, setExporterPhone] = useState('');
  const [specialConditions, setSpecialConditions] = useState('');
  const [items, setItems] = useState<PermitItemDraft[]>([emptyItem(isCounterMode)]);
  const [speciesSearchByIdx, setSpeciesSearchByIdx] = useState<Record<number, string>>({});
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachmentDraft[]>([]);
  const [supportDocType, setSupportDocType] = useState('PREUVE_ORIGINE_LEGALE');
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [mobileStep, setMobileStep] = useState<1 | 2 | 3 | 4>(1);
  const [applicantUnlocked, setApplicantUnlocked] = useState(true);
  const [attachmentsUnlocked, setAttachmentsUnlocked] = useState(true);

  const isEditingAsAgent = isCounterMode && Boolean(editPermit);
  const applicantLocked = isEditingAsAgent && !applicantUnlocked;
  const attachmentsLocked = isEditingAsAgent && !attachmentsUnlocked;

  const MOBILE_STEPS = [
    { id: 1 as const, label: 'Permis' },
    { id: 2 as const, label: 'Parties' },
    { id: 3 as const, label: isCounterMode ? 'Espèces' : 'Produits' },
    { id: 4 as const, label: isCounterMode ? 'Envoi' : 'Photos' },
  ];

  const existingSpecimenPhotosCount = Array.isArray(editPermit?.attachments)
    ? editPermit.attachments.filter((a: any) => String(a.docType).toUpperCase() === 'PHOTO_SPECIMEN').length
    : 0;
  const queuedSpecimenPhotosCount = pendingAttachments.filter(
    (a) => a.docType === 'PHOTO_SPECIMEN'
  ).length;
  const totalSpecimenPhotosCount = existingSpecimenPhotosCount + queuedSpecimenPhotosCount;

  const handleQueueFiles = async (files: FileList | null, docType: string) => {
    if (!files || files.length === 0) return;
    setPhotoProcessing(true);
    try {
      const additions: PendingAttachmentDraft[] = [];
      for (const file of Array.from(files)) {
        if (docType === 'PHOTO_SPECIMEN') {
          if (!String(file.type || '').toLowerCase().startsWith('image/')) {
            toast.error(`« ${file.name} » n'est pas une image (JPG, PNG ou WEBP).`);
            continue;
          }
          const { dataUrl, file: optimized, mime } = await compressImageFileToDataUrlWebp(file, {
            maxDimension: 1280,
            quality: 0.8,
          });
          if (optimized.size > 5 * 1024 * 1024) {
            toast.error(`« ${file.name} » dépasse 5 Mo même après compression.`);
            continue;
          }
          additions.push({
            localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            docType,
            fileName: optimized.name || file.name,
            mimeType: mime,
            fileSize: optimized.size,
            dataUrl,
          });
        } else {
          if (file.size > 5 * 1024 * 1024) {
            toast.error(`« ${file.name} » dépasse la taille maximale de 5 Mo.`);
            continue;
          }
          const isImg = String(file.type || '').toLowerCase().startsWith('image/');
          if (isImg) {
            const { dataUrl, file: optimized, mime } = await compressImageFileToDataUrlWebp(file, {
              maxDimension: 1400,
              quality: 0.82,
            });
            additions.push({
              localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              docType,
              fileName: optimized.name || file.name,
              mimeType: mime,
              fileSize: optimized.size,
              dataUrl,
            });
          } else {
            const dataUrl = await readFileAsDataUrl(file);
            additions.push({
              localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              docType,
              fileName: file.name,
              mimeType: file.type || 'application/octet-stream',
              fileSize: file.size,
              dataUrl,
            });
          }
        }
      }
      if (additions.length > 0) {
        setPendingAttachments((prev) => [...prev, ...additions]);
      }
    } catch {
      toast.error('Impossible de lire un ou plusieurs fichiers sélectionnés.');
    } finally {
      setPhotoProcessing(false);
    }
  };

  const [validUntilError, setValidUntilError] = useState<string | null>(null);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'offline' | 'restored'>('idle');
  const autoDraftIdRef = useRef<number | null>(null);
  const syncInFlightRef = useRef<boolean>(false);
  const initialSnapshotRef = useRef<string>('');
  const hasUserEditedRef = useRef<boolean>(false);
  const hydratedRef = useRef<boolean>(false);

  const canAutoDraft = !editPermit || editPermit.status === 'DRAFT';
  const minValidUntilDate = useMemo(() => {
    if (editPermit?.createdAt && editPermit.status !== 'DRAFT') {
      const created = new Date(editPermit.createdAt);
      if (!Number.isNaN(created.getTime())) {
        return getTomorrowDate(created);
      }
    }
    return getTomorrowDate();
  }, [editPermit?.createdAt, editPermit?.status]);
  const minRequestRefIso = useMemo(() => {
    if (editPermit?.createdAt && editPermit.status !== 'DRAFT') {
      const created = new Date(editPermit.createdAt);
      if (!Number.isNaN(created.getTime())) {
        return getLocalIsoDate(created);
      }
    }
    return getLocalIsoDate();
  }, [editPermit?.createdAt, editPermit?.status]);

  const localDraftKey = getCitesLocalDraftKey(userId, editPermit?.id ?? null);

  const buildDraftPayload = useCallback(() => {
    const safeValidUntil =
      validUntil && isCitesValidUntilAfterRequestDate(validUntil, minRequestRefIso) ? validUntil : null;
    return {
      permitType,
      otherPermitType: permitType === 'OTHER' ? otherPermitType || null : null,
      validUntil: safeValidUntil,
      submissionChannel: isCounterMode ? 'COUNTER' : 'PORTAL',
      importerName,
      importerAddress,
      importerCountry,
      importerEmail: importerEmail || null,
      importerPhone: importerPhone || null,
      exporterName,
      exporterAddress,
      exporterCountry: exporterCountry || 'Sénégal',
      exporterEmail: exporterEmail || null,
      exporterPhone: exporterPhone || null,
      specialConditions: specialConditions || null,
      purposeCode,
      submitImmediately: false,
      isAutoSave: true,
      items: items.map((it, idx) => ({
        blockLabel: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'][idx] || String(idx + 1),
        citesSpeciesId: isCounterMode ? it.citesSpeciesId ?? null : null,
        declaredLabel: it.declaredLabel || null,
        declaredOrigin: it.declaredOrigin || null,
        scientificName: isCounterMode ? it.scientificName || null : null,
        commonName: isCounterMode ? it.commonName || null : null,
        description: it.description || '',
        appendix: isCounterMode && it.appendix ? it.appendix : null,
        sourceCode: isCounterMode && it.sourceCode ? it.sourceCode : null,
        quantityAuthorized: Math.max(0.001, Number(it.quantityAuthorized) || 1),
        unit: it.unit || 'spécimens',
        annualExportedTotal: isCounterMode && it.annualExportedTotal ? Number(it.annualExportedTotal) : null,
        annualQuota: isCounterMode && it.annualQuota ? Number(it.annualQuota) : null,
        originCountry: it.originCountry || null,
        originPermitNumber: it.originPermitNumber || null,
        originPermitDate: it.originPermitDate || null,
        lastReexportCountry: it.lastReexportCountry || null,
        lastReexportCertNumber: it.lastReexportCertNumber || null,
        lastReexportCertDate: it.lastReexportCertDate || null,
      })),
    };
  }, [
    permitType,
    otherPermitType,
    validUntil,
    minRequestRefIso,
    isCounterMode,
    importerName,
    importerAddress,
    importerCountry,
    importerEmail,
    importerPhone,
    exporterName,
    exporterAddress,
    exporterCountry,
    exporterEmail,
    exporterPhone,
    specialConditions,
    purposeCode,
    items,
  ]);

  const currentSnapshot = useMemo(
    () =>
      JSON.stringify({
        permitType,
        otherPermitType,
        purposeCode,
        validUntil,
        importerName,
        importerAddress,
        importerCountry,
        importerEmail,
        importerPhone,
        exporterName,
        exporterAddress,
        exporterCountry,
        exporterEmail,
        exporterPhone,
        specialConditions,
        items,
        pendingCount: pendingAttachments.length,
      }),
    [
      permitType,
      otherPermitType,
      purposeCode,
      validUntil,
      importerName,
      importerAddress,
      importerCountry,
      importerEmail,
      importerPhone,
      exporterName,
      exporterAddress,
      exporterCountry,
      exporterEmail,
      exporterPhone,
      specialConditions,
      items,
      pendingAttachments.length,
    ]
  );

  const persistLocalDraft = useCallback(() => {
    if (!open || !canAutoDraft || !hasUserEditedRef.current) return;
    const baseRecord = {
      mobileStep,
      permitType,
      otherPermitType,
      purposeCode,
      validUntil,
      importerName,
      importerAddress,
      importerCountry,
      importerEmail,
      importerPhone,
      exporterName,
      exporterAddress,
      exporterCountry,
      exporterEmail,
      exporterPhone,
      specialConditions,
      items,
      serverDraftId: autoDraftIdRef.current,
      updatedAt: Date.now(),
    };
    try {
      const approxAttachBytes = pendingAttachments.reduce((acc, a) => acc + (a.dataUrl?.length || 0), 0);
      const recordWithAtt =
        approxAttachBytes < 1_800_000 ? { ...baseRecord, pendingAttachments } : baseRecord;
      localStorage.setItem(localDraftKey, JSON.stringify(recordWithAtt));
    } catch {
      try {
        localStorage.setItem(localDraftKey, JSON.stringify(baseRecord));
      } catch {}
    }
  }, [
    open,
    canAutoDraft,
    mobileStep,
    permitType,
    otherPermitType,
    purposeCode,
    validUntil,
    importerName,
    importerAddress,
    importerCountry,
    importerEmail,
    importerPhone,
    exporterName,
    exporterAddress,
    exporterCountry,
    exporterEmail,
    exporterPhone,
    specialConditions,
    items,
    pendingAttachments,
    localDraftKey,
  ]);

  const syncDraftToServer = useCallback(
    async (opts?: { keepalive?: boolean }) => {
      if (!canAutoDraft || !hasUserEditedRef.current || saving) return;
      persistLocalDraft();
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setAutoSaveStatus('offline');
        return;
      }
      if (syncInFlightRef.current && !opts?.keepalive) return;
      syncInFlightRef.current = true;
      if (!opts?.keepalive) setAutoSaveStatus('saving');
      try {
        const targetId = autoDraftIdRef.current || editPermit?.id || null;
        const url = targetId ? `/api/cites/permits/${targetId}` : '/api/cites/permits';
        const method = targetId ? 'PUT' : 'POST';
        const payload = buildDraftPayload();
        if (opts?.keepalive) {
          void citesFetch(url, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            keepalive: true,
          }).catch(() => {});
          return;
        }
        const res = await citesFetch(url, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          setAutoSaveStatus('offline');
          return;
        }
        const json = await res.json().catch(() => ({}));
        const savedId = Number(json?.permit?.id || targetId || 0);
        if (savedId > 0) {
          const wasNew = !autoDraftIdRef.current;
          autoDraftIdRef.current = savedId;
          try {
            const existingRaw = localStorage.getItem(localDraftKey);
            if (existingRaw) {
              const parsed = JSON.parse(existingRaw);
              parsed.serverDraftId = savedId;
              localStorage.setItem(localDraftKey, JSON.stringify(parsed));
            }
          } catch {}
          if (wasNew) {
            onDraftSynced?.();
          }
        }
        setAutoSaveStatus('saved');
      } catch {
        setAutoSaveStatus('offline');
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [canAutoDraft, saving, persistLocalDraft, editPermit?.id, buildDraftPayload, localDraftKey, onDraftSynced]
  );

  const handleCloseDialog = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen && canAutoDraft && hasUserEditedRef.current && !saving) {
        persistLocalDraft();
        void syncDraftToServer().then(() => onDraftSynced?.());
      }
      onOpenChange(nextOpen);
    },
    [canAutoDraft, saving, persistLocalDraft, syncDraftToServer, onDraftSynced, onOpenChange]
  );

  const handleNextMobileStep = () => {
    if (mobileStep === 1) {
      if (permitType === 'OTHER' && !otherPermitType.trim()) {
        toast.error('Veuillez préciser le type de certificat.');
        return;
      }
      if (validUntil && !isCitesValidUntilAfterRequestDate(validUntil, minRequestRefIso)) {
        const msg =
          'Case 2 : la date d’échéance souhaitée doit être strictement postérieure à la date du dépôt (au plus tôt demain).';
        setValidUntilError(msg);
        toast.error(msg);
        return;
      }
      setMobileStep(2);
      void syncDraftToServer();
      return;
    }
    if (mobileStep === 2) {
      if (!importerName.trim() || !importerAddress.trim() || !importerCountry.trim()) {
        toast.error("Veuillez renseigner l'importateur (nom, adresse et pays).");
        return;
      }
      if (!exporterName.trim() || !exporterAddress.trim() || !exporterCountry.trim()) {
        toast.error("Veuillez renseigner l'exportateur (nom, adresse et pays).");
        return;
      }
      setMobileStep(3);
      void syncDraftToServer();
      return;
    }
    if (mobileStep === 3) {
      if (isCounterMode) {
        const invalid = items.find(
          (it) => !it.scientificName.trim() || !it.commonName.trim() || !it.description.trim()
        );
        if (invalid) {
          toast.error('Renseignez le nom scientifique, le nom commun et la description du spécimen.');
          return;
        }
      } else {
        const invalid = items.find(
          (it) => !it.description.trim() || !(Number(it.quantityAuthorized) > 0)
        );
        if (invalid) {
          toast.error('Décrivez physiquement le spécimen (Case 9) et indiquez une quantité valide.');
          return;
        }
      }
      setMobileStep(4);
      void syncDraftToServer();
    }
  };

  useEffect(() => {
    if (!open) {
      hydratedRef.current = false;
      return;
    }
    hydratedRef.current = false;
    hasUserEditedRef.current = false;
    setValidUntilError(null);
    setAutoSaveStatus('idle');
    autoDraftIdRef.current = editPermit?.id ? Number(editPermit.id) : null;
    setMobileStep(1);
    setPendingAttachments([]);
    setMissingFields([]);
    const shouldLockForAgent = isCounterMode && Boolean(editPermit);
    setApplicantUnlocked(!shouldLockForAgent);
    setAttachmentsUnlocked(!shouldLockForAgent);

    let restoredLocal: any = null;
    if (!editPermit) {
      try {
        const raw = localStorage.getItem(getCitesLocalDraftKey(userId, null));
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && !parsed.serverDraftId) {
            restoredLocal = parsed;
          }
        }
      } catch {}
    }

    if (editPermit) {
      setPermitType(editPermit.permitType || 'EXPORT');
      const existingCert = editPermit.otherPermitType || '';
      setOtherPermitType(existingCert);
      setCustomCertMode(
        Boolean(existingCert) && !certificateTypesList.some((c) => c.value === existingCert)
      );
      setPurposeCode(editPermit.purposeCode || 'T');
      setValidUntil(editPermit.validUntil || '');
      setImporterName(editPermit.importerName || '');
      setImporterAddress(editPermit.importerAddress || '');
      setImporterCountry(editPermit.importerCountry || '');
      setImporterEmail(editPermit.importerEmail || '');
      setImporterPhone(editPermit.importerPhone || '');
      setExporterName(editPermit.exporterName || '');
      setExporterAddress(editPermit.exporterAddress || '');
      setExporterCountry(editPermit.exporterCountry || 'Sénégal');
      setExporterEmail(editPermit.exporterEmail || '');
      setExporterPhone(editPermit.exporterPhone || '');
      setSpecialConditions(editPermit.specialConditions || '');
      setItems(
        Array.isArray(editPermit.items) && editPermit.items.length > 0
          ? editPermit.items.map((it: any) => ({
              citesSpeciesId: it.citesSpeciesId ?? null,
              declaredLabel: it.declaredLabel || '',
              declaredOrigin: it.declaredOrigin || '',
              scientificName: it.scientificName || '',
              commonName: it.commonName || '',
              description: it.description || '',
              appendix: it.appendix || (isCounterMode ? 'II' : ''),
              sourceCode: it.sourceCode || (isCounterMode ? 'W' : ''),
              quantityAuthorized: String(it.quantityAuthorized ?? '1'),
              unit: it.unit || 'spécimens',
              annualExportedTotal: it.annualExportedTotal != null ? String(it.annualExportedTotal) : '',
              annualQuota: it.annualQuota != null ? String(it.annualQuota) : '',
              originCountry: it.originCountry || 'Sénégal',
              originPermitNumber: it.originPermitNumber || '',
              originPermitDate: it.originPermitDate || '',
              lastReexportCountry: it.lastReexportCountry || '',
              lastReexportCertNumber: it.lastReexportCertNumber || '',
              lastReexportCertDate: it.lastReexportCertDate || '',
            }))
          : [emptyItem(isCounterMode)]
      );
    } else if (restoredLocal) {
      setPermitType(restoredLocal.permitType || 'EXPORT');
      const existingCert = restoredLocal.otherPermitType || '';
      setOtherPermitType(existingCert);
      setCustomCertMode(
        Boolean(existingCert) && !certificateTypesList.some((c) => c.value === existingCert)
      );
      setPurposeCode(restoredLocal.purposeCode || 'T');
      setValidUntil(restoredLocal.validUntil || '');
      setImporterName(restoredLocal.importerName || '');
      setImporterAddress(restoredLocal.importerAddress || '');
      setImporterCountry(restoredLocal.importerCountry || '');
      setImporterEmail(restoredLocal.importerEmail || '');
      setImporterPhone(restoredLocal.importerPhone || '');
      setExporterName(restoredLocal.exporterName || '');
      setExporterAddress(restoredLocal.exporterAddress || '');
      setExporterCountry(restoredLocal.exporterCountry || 'Sénégal');
      setExporterEmail(restoredLocal.exporterEmail || '');
      setExporterPhone(restoredLocal.exporterPhone || '');
      setSpecialConditions(restoredLocal.specialConditions || '');
      setItems(
        Array.isArray(restoredLocal.items) && restoredLocal.items.length > 0
          ? restoredLocal.items
          : [emptyItem(isCounterMode)]
      );
      if (Array.isArray(restoredLocal.pendingAttachments)) {
        setPendingAttachments(restoredLocal.pendingAttachments);
      }
      if ([1, 2, 3, 4].includes(Number(restoredLocal.mobileStep))) {
        setMobileStep(Number(restoredLocal.mobileStep) as 1 | 2 | 3 | 4);
      }
      hasUserEditedRef.current = true;
      setAutoSaveStatus('restored');
    } else {
      setPermitType('EXPORT');
      setOtherPermitType('');
      setCustomCertMode(false);
      setPurposeCode('T');
      setValidUntil('');
      setImporterName('');
      setImporterAddress('');
      setImporterCountry('');
      setImporterEmail('');
      setImporterPhone('');
      const prefillName =
        !isCounterMode && applicantProfile
          ? applicantProfile.organizationName || applicantProfile.fullName || ''
          : '';
      const prefillAddr =
        !isCounterMode && applicantProfile
          ? [applicantProfile.address, applicantProfile.city].filter(Boolean).join(', ')
          : '';
      setExporterName(prefillName);
      setExporterAddress(prefillAddr);
      setExporterCountry(applicantProfile?.country || 'Sénégal');
      setExporterEmail(!isCounterMode && applicantProfile?.email ? applicantProfile.email : '');
      setExporterPhone(!isCounterMode && applicantProfile?.phone ? applicantProfile.phone : '');
      setSpecialConditions('');
      setItems([emptyItem(isCounterMode)]);
    }
  }, [open, editPermit, isCounterMode, applicantProfile, userId]);

  // Suivi automatique des modifications + sauvegarde locale (250ms) + consignation brouillon serveur (2s)
  useEffect(() => {
    if (!open) return;
    if (!hydratedRef.current) {
      initialSnapshotRef.current = currentSnapshot;
      hydratedRef.current = true;
      return;
    }
    if (!canAutoDraft) return;
    if (currentSnapshot !== initialSnapshotRef.current) {
      hasUserEditedRef.current = true;
    }
    if (!hasUserEditedRef.current) return;

    const localTimer = setTimeout(() => persistLocalDraft(), 250);
    const serverTimer = setTimeout(() => {
      void syncDraftToServer();
    }, 2000);
    return () => {
      clearTimeout(localTimer);
      clearTimeout(serverTimer);
    };
  }, [open, canAutoDraft, currentSnapshot, persistLocalDraft, syncDraftToServer]);

  // Protection contre extinction téléphone, changement brusque d'onglet ou fermeture de la page
  useEffect(() => {
    if (!open || !canAutoDraft) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden' && hasUserEditedRef.current) {
        persistLocalDraft();
        void syncDraftToServer({ keepalive: true });
      }
    };
    const handlePageHide = () => {
      if (hasUserEditedRef.current) {
        persistLocalDraft();
        void syncDraftToServer({ keepalive: true });
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
    };
  }, [open, canAutoDraft, persistLocalDraft, syncDraftToServer]);

  const handleSelectSpecies = (idx: number, speciesIdStr: string) => {
    const sid = Number(speciesIdStr);
    const found = speciesCatalog.find((s) => s.id === sid);
    setItems((prev) =>
      prev.map((it, i) =>
        i !== idx
          ? it
          : found
            ? {
                ...it,
                citesSpeciesId: found.id,
                scientificName: found.scientificName,
                commonName: found.commonNameFr,
                appendix: found.appendix,
                annualQuota: found.senegalQuotaAnnual != null ? String(found.senegalQuotaAnnual) : it.annualQuota,
              }
            : { ...it, citesSpeciesId: null }
      )
    );
  };

  const updateItem = (idx: number, patch: Partial<PermitItemDraft>) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const handleSave = async (submitImmediately: boolean) => {
    const isPartialDraftSave = !submitImmediately && canAutoDraft;
    const missing: Array<{ label: string; step: 1 | 2 | 3 | 4 }> = [];
    if (validUntil && !isCitesValidUntilAfterRequestDate(validUntil, minRequestRefIso)) {
      const msg =
        'Case 2 : la date d’échéance souhaitée doit être strictement postérieure à la date du dépôt (au plus tôt demain).';
      setValidUntilError(msg);
      missing.push({ label: 'Case 2 - Échéance postérieure au dépôt (au plus tôt demain)', step: 1 });
    }
    if (!isPartialDraftSave) {
      if (permitType === 'OTHER' && !otherPermitType.trim()) {
        missing.push({ label: 'Case 1 - Type de certificat', step: 1 });
      }
      if (!importerName.trim() || importerName.trim().length < 2) {
        missing.push({ label: "Case 3 - Nom de l'importateur", step: 2 });
      }
      if (!importerAddress.trim() || importerAddress.trim().length < 2) {
        missing.push({ label: "Case 3 - Adresse de l'importateur", step: 2 });
      }
      if (!importerCountry.trim()) {
        missing.push({ label: "Case 3a - Pays d'importation", step: 2 });
      }
      if (!exporterName.trim() || exporterName.trim().length < 2) {
        missing.push({ label: "Case 4 - Nom de l'exportateur", step: 2 });
      }
      if (!exporterAddress.trim() || exporterAddress.trim().length < 2) {
        missing.push({ label: "Case 4 - Adresse de l'exportateur", step: 2 });
      }
      if (!exporterCountry.trim()) {
        missing.push({ label: "Case 4 - Pays d'exportation", step: 2 });
      }
      items.forEach((it, idx) => {
        const blk = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'][idx] || String(idx + 1);
        if (isCounterMode && submitImmediately) {
          if (!it.scientificName.trim()) missing.push({ label: `Bloc ${blk} - Nom scientifique (7/8)`, step: 3 });
          if (!it.commonName.trim()) missing.push({ label: `Bloc ${blk} - Nom commun (7/8)`, step: 3 });
        }
        if (!it.description.trim() || it.description.trim().length < 2) {
          missing.push({ label: `Bloc ${blk} - Description physique (Case 9)`, step: 3 });
        }
        if (!(Number(it.quantityAuthorized) > 0)) {
          missing.push({ label: `Bloc ${blk} - Quantité > 0 (Case 11)`, step: 3 });
        }
        if (permitType === 'REEXPORT' && !it.originCountry.trim()) {
          missing.push({ label: `Bloc ${blk} - Pays d'origine (Case 12)`, step: 3 });
        }
      });
      if (!isCounterMode && submitImmediately && totalSpecimenPhotosCount === 0) {
        missing.push({ label: 'Au moins 1 photo claire du spécimen', step: 4 });
      }
    }
    if (importerEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(importerEmail.trim())) {
      missing.push({ label: "Case 3 - Email importateur invalide", step: 2 });
    }
    if (exporterEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(exporterEmail.trim())) {
      missing.push({ label: "Case 4 - Email exportateur invalide", step: 2 });
    }

    if (missing.length > 0) {
      const labels = missing.map((m) => m.label);
      setMissingFields(labels);
      setMobileStep(missing[0].step);
      toast.error(
        missing.length === 1
          ? `Champ à corriger : ${labels[0]}`
          : `${missing.length} champs à compléter : ${labels.slice(0, 3).join(', ')}${labels.length > 3 ? '...' : ''}`
      );
      return;
    }
    setMissingFields([]);

    if (!isPartialDraftSave) {
      const complianceErrors = validateCitesComplianceRules({
        permitType,
        otherPermitType: permitType === 'OTHER' ? otherPermitType : null,
        specialConditions,
        requireTaxonomy: Boolean(isCounterMode && submitImmediately),
        items: items.map((it, idx) => ({
          blockLabel: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'][idx] || String(idx + 1),
          declaredLabel: it.declaredLabel || null,
          scientificName: it.scientificName || null,
          commonName: it.commonName || null,
          appendix: it.appendix || null,
          sourceCode: it.sourceCode || null,
          originCountry: it.originCountry || null,
        })),
      });
      if (complianceErrors.length > 0) {
        setMissingFields(complianceErrors);
        toast.error(complianceErrors[0]);
        return;
      }
    }

    setSaving(true);
    try {
      const payload = {
        permitType,
        otherPermitType: permitType === 'OTHER' ? otherPermitType : null,
        validUntil: validUntil || null,
        submissionChannel: isCounterMode ? 'COUNTER' : 'PORTAL',
        importerName,
        importerAddress,
        importerCountry,
        importerEmail: importerEmail || null,
        importerPhone: importerPhone || null,
        exporterName,
        exporterAddress,
        exporterCountry: exporterCountry || 'Sénégal',
        exporterEmail: exporterEmail || null,
        exporterPhone: exporterPhone || null,
        specialConditions: specialConditions || null,
        purposeCode,
        // Demandeur : créer en brouillon, téléverser les photos via la route existante, puis soumettre
        submitImmediately: isCounterMode ? submitImmediately : false,
        items: items.map((it, idx) => ({
          blockLabel: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'][idx] || String(idx + 1),
          citesSpeciesId: isCounterMode ? it.citesSpeciesId ?? null : null,
          declaredLabel: it.declaredLabel || null,
          declaredOrigin: it.declaredOrigin || null,
          scientificName: isCounterMode ? it.scientificName || null : null,
          commonName: isCounterMode ? it.commonName || null : null,
          description: it.description,
          appendix: isCounterMode && it.appendix ? it.appendix : null,
          sourceCode: isCounterMode && it.sourceCode ? it.sourceCode : null,
          quantityAuthorized: Math.max(0.001, Number(it.quantityAuthorized) || 1),
          unit: it.unit || 'spécimens',
          annualExportedTotal: isCounterMode && it.annualExportedTotal ? Number(it.annualExportedTotal) : null,
          annualQuota: isCounterMode && it.annualQuota ? Number(it.annualQuota) : null,
          originCountry: it.originCountry || null,
          originPermitNumber: it.originPermitNumber || null,
          originPermitDate: it.originPermitDate || null,
          lastReexportCountry: it.lastReexportCountry || null,
          lastReexportCertNumber: it.lastReexportCertNumber || null,
          lastReexportCertDate: it.lastReexportCertDate || null,
        })),
      };

      const targetId = autoDraftIdRef.current || editPermit?.id || null;
      const url = targetId ? `/api/cites/permits/${targetId}` : '/api/cites/permits';
      const method = targetId ? 'PUT' : 'POST';
      const res = await citesFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        if (Array.isArray(json?.missingFields) && json.missingFields.length > 0) {
          setMissingFields(json.missingFields);
        }
        toast.error(json?.message || 'Veuillez vérifier les champs obligatoires.');
        return;
      }

      const permitId = Number(json?.permit?.id || targetId || 0);
      if (permitId > 0) autoDraftIdRef.current = permitId;
      if (permitId > 0 && pendingAttachments.length > 0) {
        let uploadFailed = false;
        for (const att of pendingAttachments) {
          const attRes = await citesFetch(`/api/cites/permits/${permitId}/attachments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              docType: att.docType,
              fileName: att.fileName,
              mimeType: att.mimeType,
              fileSize: att.fileSize,
              fileData: att.dataUrl,
            }),
          });
          if (!attRes.ok) {
            uploadFailed = true;
            const errJson = await attRes.json().catch(() => ({}));
            toast.error(errJson?.message || `Échec d'envoi du fichier « ${att.fileName} ».`);
          }
        }
        if (uploadFailed && submitImmediately && !isCounterMode) {
          toast.warning('Dossier enregistré en brouillon. Corrigez le fichier puis soumettez-le.');
          onSaved();
          onOpenChange(false);
          return;
        }
      }

      if (submitImmediately && permitId > 0 && (!isCounterMode || editPermit || autoDraftIdRef.current)) {
        const subRes = await citesFetch(`/api/cites/permits/${permitId}/submit`, { method: 'POST' });
        if (!subRes.ok) {
          const subErr = await subRes.json().catch(() => ({}));
          toast.error(subErr?.message || 'Dossier sauvegardé en brouillon mais échec de la soumission.');
          hasUserEditedRef.current = false;
          try {
            localStorage.removeItem(localDraftKey);
          } catch {}
          onSaved();
          onOpenChange(false);
          return;
        }
      }

      hasUserEditedRef.current = false;
      try {
        localStorage.removeItem(localDraftKey);
      } catch {}
      toast.success(
        submitImmediately
          ? 'Demande de permis CITES soumise à la DEFCCS.'
          : editPermit
            ? 'Dossier CITES mis à jour.'
            : 'Brouillon de demande CITES enregistré.'
      );
      onSaved();
      onOpenChange(false);
    } catch {
      persistLocalDraft();
      setAutoSaveStatus('offline');
      toast.error("Connexion interrompue : votre brouillon reste sauvegardé sur cet appareil.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleCloseDialog}>
      <DialogContent
        hideClose
        className="left-0 top-0 translate-x-0 translate-y-0 w-full max-w-full h-[100dvh] max-h-[100dvh] rounded-none border-0 md:border md:left-[50%] md:top-[50%] md:translate-x-[-50%] md:translate-y-[-50%] md:w-[calc(100vw-2rem)] md:max-w-4xl md:h-auto md:max-h-[calc(100dvh-2rem-var(--app-safe-top,env(safe-area-inset-top,0px))-var(--app-safe-bottom,env(safe-area-inset-bottom,0px)))] md:rounded-xl flex flex-col gap-0 p-0 overflow-hidden bg-white"
      >
        {/* En-tête natif mobile style application bancaire + en-tête desktop */}
        <div
          className="shrink-0 bg-white text-slate-900 border-b border-slate-200/90"
          style={{
            paddingTop: 'var(--app-safe-top, env(safe-area-inset-top, 0px))',
            paddingLeft: 'var(--app-safe-left, env(safe-area-inset-left, 0px))',
            paddingRight: 'var(--app-safe-right, env(safe-area-inset-right, 0px))',
          }}
        >
          {/* En-tête mobile natif (retour à gauche, étape centrée, fermer à droite) */}
          <div className="md:hidden px-3.5 py-2.5 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                if (mobileStep > 1) setMobileStep((s) => (s - 1) as 1 | 2 | 3 | 4);
                else handleCloseDialog(false);
              }}
              aria-label={mobileStep > 1 ? 'Étape précédente' : 'Fermer'}
              className="h-9 w-9 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 active:scale-95 transition-transform"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>

            <div className="text-center min-w-0 flex-1">
              <p className="text-[11px] font-semibold text-teal-700 uppercase tracking-wide leading-none">
                Étape {mobileStep} sur 4
              </p>
              <p className="text-sm font-bold text-slate-900 truncate mt-0.5">
                {MOBILE_STEPS.find((s) => s.id === mobileStep)?.label || 'Demande CITES'}
              </p>
              {autoSaveStatus !== 'idle' && (
                <p
                  className={`text-[10px] leading-tight mt-0.5 truncate ${
                    autoSaveStatus === 'offline' ? 'text-amber-700 font-medium' : 'text-emerald-700'
                  }`}
                >
                  {autoSaveStatus === 'saving'
                    ? 'Enregistrement du brouillon...'
                    : autoSaveStatus === 'offline'
                      ? 'Sauvegardé hors ligne sur cet appareil'
                      : autoSaveStatus === 'restored'
                        ? 'Brouillon restauré automatiquement'
                        : 'Brouillon enregistré automatiquement'}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => handleCloseDialog(false)}
              aria-label="Fermer"
              className="h-9 w-9 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 active:scale-95 transition-transform"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Barre de progression continue mobile (style Revolut / Wave) */}
          <div className="md:hidden px-4 pb-2.5 space-y-1.5">
            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-teal-700 to-emerald-600 transition-all duration-300"
                style={{ width: `${(mobileStep / 4) * 100}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-1">
              {MOBILE_STEPS.map((st) => {
                const active = mobileStep === st.id;
                const done = mobileStep > st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setMobileStep(st.id)}
                    className={`text-[10px] truncate transition-colors ${
                      active
                        ? 'text-teal-800 font-bold'
                        : done
                          ? 'text-teal-700 font-medium'
                          : 'text-slate-400'
                    }`}
                  >
                    {st.id}. {st.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* En-tête ordinateur */}
          <div className="hidden md:flex px-6 py-4 items-start justify-between gap-3">
            <DialogHeader className="text-left space-y-0.5 min-w-0">
              <DialogTitle className="text-lg text-slate-900 leading-snug">
                {editPermit ? `Modifier ${editPermit.requestNumber}` : 'Nouvelle demande CITES'}
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                Résolution Conf. 12.3 (Rév. CoP19) - {isCounterMode ? 'Saisie guichet DEFCCS' : 'Portail demandeur'}
              </DialogDescription>
            </DialogHeader>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="Fermer"
              className="h-8 w-8 rounded-full flex items-center justify-center shrink-0 text-slate-500 hover:bg-slate-100 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Corps scrollable strictement calé au viewport */}
        <div
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-contain px-3.5 py-3.5 md:px-6 md:py-4 space-y-4 md:space-y-5 bg-slate-100/70 md:bg-white"
          style={{
            paddingLeft: 'max(0.875rem, var(--app-safe-left, env(safe-area-inset-left, 0px)))',
            paddingRight: 'max(0.875rem, var(--app-safe-right, env(safe-area-inset-right, 0px)))',
          }}
        >
          {missingFields.length > 0 && (
            <div className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                Champs à compléter ou corriger ({missingFields.length}) :
              </p>
              <ul className="list-disc pl-5 space-y-0.5">
                {missingFields.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Étape 1 : Cases 1, 2, 5a */}
          <div
            className={`${mobileStep === 1 ? 'grid' : 'hidden md:grid'} grid-cols-1 md:grid-cols-3 gap-3.5 rounded-xl border p-3.5 md:p-3 shadow-xs md:shadow-none ${
              isEditingAsAgent ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-white md:bg-slate-50/70'
            }`}
          >
            {isEditingAsAgent && (
              <div className="md:col-span-3 flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/80">
                <span className="text-[11px] text-slate-600 flex items-center gap-1.5 min-w-0">
                  {applicantLocked ? (
                    <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  ) : (
                    <Pencil className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  )}
                  <span className="truncate">
                    {applicantLocked
                      ? 'Informations déclarées par le demandeur protégées contre toute modification.'
                      : 'Modification des informations du demandeur activée.'}
                  </span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant={applicantLocked ? 'outline' : 'default'}
                  onClick={() => setApplicantUnlocked((v) => !v)}
                  className={`h-7 px-2.5 text-xs whitespace-nowrap shrink-0 ${
                    applicantLocked
                      ? 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                      : 'bg-teal-800 hover:bg-teal-900 text-white'
                  }`}
                >
                  {applicantLocked ? (
                    <>
                      <Pencil className="w-3.5 h-3.5 mr-1" />
                      Modifier infos
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5 mr-1" />
                      Verrouiller
                    </>
                  )}
                </Button>
              </div>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs sm:text-sm font-medium">Case 1 - Type de permis *</Label>
              <Select value={permitType} onValueChange={setPermitType} disabled={applicantLocked}>
                <SelectTrigger className="w-full h-10 md:h-9 bg-white border-slate-300 text-sm disabled:bg-slate-100">
                  <SelectValue placeholder="Choisir un type" />
                </SelectTrigger>
                <SelectContent className="max-h-72 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                  {effectivePermitTypes.map((pt) => (
                    <SelectItem key={pt.code} value={pt.code} className="text-sm">
                      {pt.label} (max {pt.maxMonths} mois)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs sm:text-sm font-medium">Case 5a - But de la transaction *</Label>
              <Select value={purposeCode} onValueChange={setPurposeCode} disabled={applicantLocked}>
                <SelectTrigger className="w-full h-10 md:h-9 bg-white border-slate-300 text-sm disabled:bg-slate-100">
                  <SelectValue placeholder="Choisir un but" />
                </SelectTrigger>
                <SelectContent className="max-h-72 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                  {effectivePurposeCodes.map((pc) => (
                    <SelectItem key={pc.code} value={pc.code} className="text-sm">
                      {pc.code} - {pc.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs sm:text-sm font-medium">Case 2 - Échéance souhaitée (optionnel)</Label>
              <DatePickerInput
                disabled={applicantLocked}
                value={validUntil}
                minDate={minValidUntilDate}
                showTodayShortcut={false}
                onChange={(nextIso) => {
                  if (nextIso && !isCitesValidUntilAfterRequestDate(nextIso, minRequestRefIso)) {
                    const msg =
                      'La date d’échéance doit être strictement postérieure à la date du dépôt (au plus tôt demain).';
                    setValidUntilError(msg);
                    toast.error(`Case 2 : ${msg}`);
                    setValidUntil('');
                    return;
                  }
                  setValidUntilError(null);
                  setValidUntil(nextIso);
                }}
                placeholder="JJ/MM/AAAA"
                fromYear={new Date().getFullYear()}
                toYear={new Date().getFullYear() + 5}
              />
              {validUntilError && (
                <p className="text-[11px] font-medium text-red-600">{validUntilError}</p>
              )}
            </div>

            {permitType === 'OTHER' && (
              <div className="md:col-span-3 space-y-1.5">
                <Label className="text-xs sm:text-sm font-medium">
                  Type de certificat (Case 1 - norme CITES « Autre ») *
                </Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Select
                    disabled={applicantLocked}
                    value={
                      customCertMode
                        ? '__CUSTOM__'
                        : certificateTypesList.some((c) => c.value === otherPermitType)
                          ? otherPermitType
                          : undefined
                    }
                    onValueChange={(val) => {
                      if (val === '__CUSTOM__') {
                        setCustomCertMode(true);
                        if (certificateTypesList.some((c) => c.value === otherPermitType)) {
                          setOtherPermitType('');
                        }
                      } else {
                        setCustomCertMode(false);
                        setOtherPermitType(val);
                      }
                    }}
                  >
                    <SelectTrigger className="w-full h-10 md:h-9 bg-white border-slate-300 text-sm disabled:bg-slate-100">
                      <SelectValue placeholder="Choisir le type de certificat..." />
                    </SelectTrigger>
                    <SelectContent className="max-h-64 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                      {certificateTypesList.map((c) => (
                        <SelectItem key={c.value} value={c.value} className="text-sm">
                          {c.label}
                        </SelectItem>
                      ))}
                      <SelectItem value="__CUSTOM__" className="text-sm text-teal-800 font-medium">
                        Autre (saisie libre)
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  {customCertMode && (
                    <Input
                      disabled={applicantLocked}
                      value={otherPermitType}
                      onChange={(e) => setOtherPermitType(e.target.value)}
                      placeholder="Préciser l'intitulé du certificat"
                      className="h-10 md:h-9 bg-white"
                    />
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Étape 2 : Cases 3 / 3a & 4 */}
          <div className={`${mobileStep === 2 ? 'grid' : 'hidden md:grid'} grid-cols-1 md:grid-cols-2 gap-4`}>
            <div
              className={`rounded-xl border p-3.5 md:p-3 space-y-2.5 shadow-xs md:shadow-none ${
                isEditingAsAgent ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-white'
              }`}
            >
              <p className="text-xs font-bold uppercase text-teal-800">Case 3 & 3a - Importateur (Destinataire)</p>
              <div className="space-y-1">
                <Label>Nom complet / Raison sociale *</Label>
                <Input
                  disabled={applicantLocked}
                  autoComplete="off"
                  spellCheck={false}
                  value={importerName}
                  onChange={(e) => setImporterName(e.target.value)}
                  placeholder="Nom ou société"
                />
              </div>
              <div className="space-y-1">
                <Label>Adresse complète *</Label>
                <Input
                  disabled={applicantLocked}
                  autoComplete="off"
                  spellCheck={false}
                  value={importerAddress}
                  onChange={(e) => setImporterAddress(e.target.value)}
                  placeholder="Rue, ville, code postal"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label>Pays d'importation (3a) *</Label>
                  <CitesCountrySelect
                    disabled={applicantLocked}
                    value={importerCountry}
                    onChange={setImporterCountry}
                    countries={countryOptions}
                    placeholder="Choisir un pays..."
                  />
                </div>
                <div className="space-y-1">
                  <Label>Email (notifications)</Label>
                  <Input
                    disabled={applicantLocked}
                    type="email"
                    autoComplete="off"
                    spellCheck={false}
                    value={importerEmail}
                    onChange={(e) => setImporterEmail(e.target.value)}
                    placeholder="email@domaine.com"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label>Téléphone</Label>
                <InternationalPhoneInput
                  disabled={applicantLocked}
                  value={importerPhone}
                  onChange={setImporterPhone}
                  country={importerCountry}
                  countries={phoneCountries}
                  defaultCountry="France"
                  placeholder="6 12 34 56 78"
                />
              </div>
            </div>

            <div
              className={`rounded-lg border p-3 space-y-2.5 ${
                isEditingAsAgent ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-white'
              }`}
            >
              <p className="text-xs font-bold uppercase text-teal-800">Case 4 - Exportateur (Expéditeur)</p>
              <div className="space-y-1">
                <Label>Nom complet / Raison sociale *</Label>
                <Input
                  disabled={applicantLocked}
                  autoComplete="off"
                  spellCheck={false}
                  value={exporterName}
                  onChange={(e) => setExporterName(e.target.value)}
                  placeholder="Nom ou société"
                />
              </div>
              <div className="space-y-1">
                <Label>Adresse complète *</Label>
                <Input
                  disabled={applicantLocked}
                  autoComplete="off"
                  spellCheck={false}
                  value={exporterAddress}
                  onChange={(e) => setExporterAddress(e.target.value)}
                  placeholder="Quartier, ville, BP"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label>Pays d'exportation *</Label>
                  <CitesCountrySelect
                    disabled={applicantLocked}
                    value={exporterCountry}
                    onChange={setExporterCountry}
                    countries={countryOptions}
                    placeholder="Choisir un pays..."
                  />
                </div>
                <div className="space-y-1">
                  <Label>Email (notifications)</Label>
                  <Input
                    disabled={applicantLocked}
                    type="email"
                    autoComplete="off"
                    spellCheck={false}
                    value={exporterEmail}
                    onChange={(e) => setExporterEmail(e.target.value)}
                    placeholder="email@domaine.sn"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label>Téléphone</Label>
                <InternationalPhoneInput
                  disabled={applicantLocked}
                  value={exporterPhone}
                  onChange={setExporterPhone}
                  country={exporterCountry}
                  countries={phoneCountries}
                  defaultCountry="Sénégal"
                  placeholder="77 123 45 67"
                />
              </div>
            </div>
          </div>

          {/* Étape 3 : Blocs Spécimens (Demandeur : description physique + origine simple ; Agent : taxonomie officielle 7, 8, 10) */}
          <div className={`${mobileStep === 3 ? 'block' : 'hidden md:block'} space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900">
                  {isCounterMode
                    ? `Spécimens déclarés - Cases 7/8 à 12a (${items.length} bloc${items.length > 1 ? 's' : ''})`
                    : `Description des spécimens - Cases 9 & 11 (${items.length} bloc${items.length > 1 ? 's' : ''})`}
                </p>
                {!isCounterMode && (
                  <p className="text-[11px] text-slate-500">
                    L'espèce officielle (Cases 7/8), l'Annexe et le code source (Case 10) seront renseignés par la DEFCCS à partir de vos photos.
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {isEditingAsAgent && (
                  <Button
                    type="button"
                    size="sm"
                    variant={applicantLocked ? 'outline' : 'default'}
                    onClick={() => setApplicantUnlocked((v) => !v)}
                    title={applicantLocked ? 'Déverrouiller la saisie du demandeur' : 'Verrouiller la saisie du demandeur'}
                    className={`h-8 px-2.5 text-xs whitespace-nowrap shrink-0 ${
                      applicantLocked
                        ? 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                        : 'bg-teal-800 hover:bg-teal-900 text-white'
                    }`}
                  >
                    {applicantLocked ? (
                      <>
                        <Pencil className="w-3.5 h-3.5 mr-1" />
                        Modifier infos
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5 mr-1" />
                        Verrouiller
                      </>
                    )}
                  </Button>
                )}
              </div>
            </div>

            {items.map((it, idx) => (
              <div key={idx} className="rounded-lg border border-slate-200 bg-white p-3 space-y-3 shadow-xs">
                <div className="flex items-center justify-between gap-2 border-b pb-2">
                  <span className="text-xs font-bold text-teal-800 uppercase">
                    Bloc {['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'][idx] || idx + 1}
                  </span>
                  {items.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={applicantLocked}
                      onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-red-600 hover:bg-red-50 h-7 px-2 text-xs whitespace-nowrap disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5 mr-1" />
                      Retirer
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {isCounterMode ? (
                    <>
                      {(it.declaredLabel || it.declaredOrigin) && (
                        <div className="sm:col-span-3 rounded-md border border-teal-200 bg-teal-50/60 px-2.5 py-2 text-xs text-teal-950 flex flex-wrap gap-x-4 gap-y-1">
                          {it.declaredLabel && (
                            <span>
                              Appellation demandeur : <strong>{it.declaredLabel}</strong>
                            </span>
                          )}
                          {it.declaredOrigin && (
                            <span>
                              Provenance déclarée :{' '}
                              <strong>
                                {declaredOriginsList.find((o) => o.value === it.declaredOrigin)?.label ||
                                  it.declaredOrigin}
                              </strong>
                            </span>
                          )}
                        </div>
                      )}
                      {/* Zone jaune clair : champs officiels à remplir par l'agent DEFCCS (Cases 7/8, 10, 11a) */}
                      <div className="sm:col-span-3 rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2.5">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-amber-900">
                          À compléter par l&apos;agent DEFCCS (Cases 7/8, 10 &amp; 11a)
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div className="sm:col-span-3 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <Label className="text-xs text-amber-950">
                                Sélection officielle catalogue CITES ({speciesCatalog.length} espèces en base)
                              </Label>
                              <Input
                                value={speciesSearchByIdx[idx] || ''}
                                onChange={(e) =>
                                  setSpeciesSearchByIdx((prev) => ({ ...prev, [idx]: e.target.value }))
                                }
                                placeholder="Filtrer (nom scientifique, commun, Annexe)..."
                                className="h-7 w-full sm:w-64 text-xs bg-white border-amber-300"
                              />
                            </div>
                            {(() => {
                              const q = String(speciesSearchByIdx[idx] || '').trim().toLowerCase();
                              const filtered = speciesCatalog.filter((sp) => {
                                if (!q) return true;
                                return (
                                  sp.scientificName.toLowerCase().includes(q) ||
                                  sp.commonNameFr.toLowerCase().includes(q) ||
                                  `annexe ${sp.appendix.toLowerCase()}`.includes(q) ||
                                  (sp.kingdom === 'FLORA' ? 'flore' : 'faune').includes(q)
                                );
                              });
                              const visible = filtered.slice(0, 120);
                              return (
                                <div className="space-y-1">
                                  <Select
                                    value={it.citesSpeciesId != null ? String(it.citesSpeciesId) : '__NONE__'}
                                    onValueChange={(val) => handleSelectSpecies(idx, val === '__NONE__' ? '' : val)}
                                  >
                                    <SelectTrigger className="w-full h-10 md:h-9 bg-white border-amber-300 text-sm">
                                      <SelectValue placeholder="- Choisir l'espèce officielle CITES -" />
                                    </SelectTrigger>
                                    <SelectContent className="max-h-72 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                                      <SelectItem value="__NONE__" className="text-sm text-slate-600">
                                        - Saisie libre -
                                      </SelectItem>
                                      {visible.map((sp) => (
                                        <SelectItem key={sp.id} value={String(sp.id)} className="text-xs sm:text-sm">
                                          [{sp.kingdom === 'FLORA' ? 'Flore' : 'Faune'} • Ann. {sp.appendix}] {sp.scientificName} - {sp.commonNameFr}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  {filtered.length > 120 && (
                                    <p className="text-[11px] text-amber-900/80">
                                      {visible.length} espèces affichées sur {filtered.length}. Affinez la recherche ci-dessus.
                                    </p>
                                  )}
                                </div>
                              );
                            })()}
                          </div>

                          <div className="space-y-1">
                            <Label className="text-xs text-amber-950">Nom scientifique (7/8) *</Label>
                            <Input
                              value={it.scientificName}
                              onChange={(e) => updateItem(idx, { scientificName: e.target.value })}
                              placeholder="Ex: Poicephalus senegalus"
                              className="bg-white border-amber-300"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs text-amber-950">Nom commun (7/8) *</Label>
                            <Input
                              value={it.commonName}
                              onChange={(e) => updateItem(idx, { commonName: e.target.value })}
                              placeholder="Ex: Youyou du Sénégal"
                              className="bg-white border-amber-300"
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <Label className="text-xs text-amber-950">Annexe (10) *</Label>
                              <Select
                                value={it.appendix || undefined}
                                onValueChange={(val) => updateItem(idx, { appendix: val as 'I' | 'II' | 'III' })}
                              >
                                <SelectTrigger className="w-full h-10 md:h-9 bg-white border-amber-300 text-sm">
                                  <SelectValue placeholder="Ann." />
                                </SelectTrigger>
                                <SelectContent className="w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                                  <SelectItem value="I">Annexe I</SelectItem>
                                  <SelectItem value="II">Annexe II</SelectItem>
                                  <SelectItem value="III">Annexe III</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs text-amber-950">Source (10) *</Label>
                              <Select
                                value={it.sourceCode || undefined}
                                onValueChange={(val) => updateItem(idx, { sourceCode: val as CitesSourceCode })}
                              >
                                <SelectTrigger className="w-full h-10 md:h-9 bg-white border-amber-300 text-sm">
                                  <SelectValue placeholder="Code" />
                                </SelectTrigger>
                                <SelectContent className="max-h-64 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                                  {(Object.keys(CITES_SOURCE_CODES) as CitesSourceCode[]).map((s) => (
                                    <SelectItem key={s} value={s}>
                                      {s}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs text-amber-950">Quota annuel (11a)</Label>
                            <Input
                              type="number"
                              min="0"
                              value={it.annualQuota}
                              onChange={(e) => updateItem(idx, { annualQuota: e.target.value })}
                              placeholder="Ex: 500"
                              className="bg-white border-amber-300"
                            />
                          </div>
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="sm:col-span-2 space-y-1">
                        <Label className="text-xs">Appellation libre (optionnel, à titre indicatif)</Label>
                        <Input
                          value={it.declaredLabel}
                          onChange={(e) => updateItem(idx, { declaredLabel: e.target.value })}
                          placeholder="Ex: Perroquet vert, peau de reptile, bois..."
                          className="h-10 md:h-9"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Provenance estimée (aide Case 10)</Label>
                        <Select
                          value={it.declaredOrigin || '__EMPTY__'}
                          onValueChange={(val) =>
                            updateItem(idx, { declaredOrigin: val === '__EMPTY__' ? '' : val })
                          }
                        >
                          <SelectTrigger className="w-full h-10 md:h-9 bg-white border-slate-300 text-sm">
                            <SelectValue placeholder="Choisir..." />
                          </SelectTrigger>
                          <SelectContent className="max-h-64 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                            <SelectItem value="__EMPTY__" className="text-slate-500">
                              - Non précisée -
                            </SelectItem>
                            {declaredOriginsList.map((o) => (
                              <SelectItem key={o.value} value={o.value} className="text-xs sm:text-sm">
                                {o.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </>
                  )}

                  {/* Zone demandeur (alignée + vert clair en mode révision agent) */}
                  <div
                    className={`sm:col-span-3 space-y-2.5 ${
                      isEditingAsAgent ? 'rounded-lg border border-emerald-200 bg-emerald-50/50 p-3' : ''
                    }`}
                  >
                    {isEditingAsAgent && (
                      <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-900">
                        Saisie du demandeur (Cases 9, 11, 12{permitType === 'REEXPORT' ? ' & 12a' : ''})
                      </p>
                    )}

                    {/* Ligne Case 9 & Case 11 strictement alignée sur la base */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                      <div className="sm:col-span-2 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Label className="text-xs">Description précise des spécimens / marques / sexe (Case 9) *</Label>
                          <Select
                            disabled={applicantLocked}
                            value="__MODEL__"
                            onValueChange={(val) => {
                              if (val === '__MODEL__') return;
                              const prev = it.description.trim();
                              updateItem(idx, {
                                description: prev && !descriptionTermsList.includes(prev) ? `${val} - ${prev}` : val,
                              });
                            }}
                          >
                            <SelectTrigger className="h-7 w-full sm:w-48 bg-white border-slate-300 text-xs disabled:bg-slate-100">
                              <SelectValue placeholder="Modèle rapide..." />
                            </SelectTrigger>
                            <SelectContent className="max-h-64 w-[var(--radix-select-trigger-width)] min-w-[210px] max-w-[calc(100vw-2rem)]">
                              <SelectItem value="__MODEL__" className="text-xs text-slate-500">
                                Choisir un modèle...
                              </SelectItem>
                              {descriptionTermsList.map((term) => (
                                <SelectItem key={term} value={term} className="text-xs">
                                  {term}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <Input
                          disabled={applicantLocked}
                          value={it.description}
                          onChange={(e) => updateItem(idx, { description: e.target.value })}
                          placeholder="Ex: Spécimens vivants bagués (Bagues SN-01 à SN-05), peaux, bois débité..."
                          className="h-10 md:h-9 bg-white"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1.5">
                          <Label className="text-xs">Quantité (11) *</Label>
                          <Input
                            disabled={applicantLocked}
                            type="number"
                            step="0.001"
                            min="0.001"
                            value={it.quantityAuthorized}
                            onChange={(e) => updateItem(idx, { quantityAuthorized: e.target.value })}
                            className="h-10 md:h-9 bg-white"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs">Unité (11) *</Label>
                          <Select
                            disabled={applicantLocked}
                            value={it.unit}
                            onValueChange={(val) => updateItem(idx, { unit: val })}
                          >
                            <SelectTrigger className="w-full h-10 md:h-9 bg-white border-slate-300 text-sm disabled:bg-slate-100">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent className="max-h-64 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                              {unitsList.map((u) => (
                                <SelectItem key={u} value={u}>
                                  {u}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    </div>

                    {/* Ligne Case 12 (Pays d'origine + N° permis origine) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <Label className="text-xs">Pays d'origine (12)</Label>
                        <CitesCountrySelect
                          disabled={applicantLocked}
                          value={it.originCountry}
                          onChange={(val) => updateItem(idx, { originCountry: val })}
                          countries={countryOptions}
                          placeholder="Sénégal"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">N° Permis origine (12)</Label>
                        <Input
                          disabled={applicantLocked}
                          value={it.originPermitNumber}
                          onChange={(e) => updateItem(idx, { originPermitNumber: e.target.value })}
                          placeholder="Optionnel (obligatoire réexport)"
                          className="h-10 md:h-9 bg-white"
                        />
                      </div>
                    </div>

                    {/* Ligne Case 12a (tous les champs 12a sur la même ligne) */}
                    {permitType === 'REEXPORT' && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div className="space-y-1">
                          <Label className="text-xs">Pays de provenance (12a)</Label>
                          <CitesCountrySelect
                            disabled={applicantLocked}
                            value={it.lastReexportCountry}
                            onChange={(val) => updateItem(idx, { lastReexportCountry: val })}
                            countries={countryOptions}
                            placeholder="Choisir un pays..."
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">N° Certificat réexport (12a)</Label>
                          <Input
                            disabled={applicantLocked}
                            value={it.lastReexportCertNumber}
                            onChange={(e) => updateItem(idx, { lastReexportCertNumber: e.target.value })}
                            className="h-10 md:h-9 bg-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Date certificat (12a)</Label>
                          <DatePickerInput
                            disabled={applicantLocked}
                            value={it.lastReexportCertDate}
                            onChange={(iso) => updateItem(idx, { lastReexportCertDate: iso })}
                            placeholder="JJ/MM/AAAA"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}

            {items.length < 8 && (
              <div className="flex justify-end pt-1">
                <Button
                  type="button"
                  size="sm"
                  disabled={applicantLocked}
                  onClick={() => setItems((prev) => [...prev, emptyItem(isCounterMode)])}
                  className="bg-slate-950 hover:bg-slate-800 text-white h-10 md:h-9 px-4 rounded-xl text-xs font-semibold shadow-xs whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5 mr-1.5" />
                  Ajouter un bloc
                </Button>
              </div>
            )}
          </div>

          {/* Étape 4 : Récapitulatif + Photos obligatoires + justificatifs légaux + Informations complémentaires */}
          <div className={`${mobileStep === 4 ? 'block' : 'hidden md:block'} space-y-4`}>
            <div className="md:hidden rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2 text-xs text-slate-800">
              <p className="font-bold text-slate-900 uppercase tracking-wide text-[11px]">
                Récapitulatif de votre demande
              </p>
              <div className="space-y-1">
                <div>
                  <span className="text-slate-500">Type :</span>{' '}
                  <strong>{effectivePermitTypes.find((t) => t.code === permitType)?.label || permitType}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Importateur :</span>{' '}
                  <strong>{importerName || '-'}</strong> ({importerCountry || '-'})
                </div>
                <div>
                  <span className="text-slate-500">Exportateur :</span>{' '}
                  <strong>{exporterName || '-'}</strong> ({exporterCountry || '-'})
                </div>
                <div>
                  <span className="text-slate-500">Spécimens :</span>{' '}
                  <strong>{items.length}</strong> bloc{items.length > 1 ? 's' : ''} •{' '}
                  <strong>{totalSpecimenPhotosCount}</strong> photo(s)
                </div>
              </div>
            </div>

            {/* Dépôt photos du spécimen */}
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-3.5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-bold text-teal-950 flex items-center gap-1.5">
                    <Camera className="w-4 h-4 text-teal-700 shrink-0" />
                    <span>
                      Photos claires du spécimen &amp; marquages {!isCounterMode && '*'} ({totalSpecimenPhotosCount})
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-600">
                    Compression automatique. Ces photos servent à l&apos;identification.
                  </p>
                </div>
                {isEditingAsAgent && (
                  <Button
                    type="button"
                    size="sm"
                    variant={attachmentsLocked ? 'outline' : 'default'}
                    onClick={() => setAttachmentsUnlocked((v) => !v)}
                    title={attachmentsLocked ? 'Déverrouiller les pièces du demandeur' : 'Verrouiller les pièces du demandeur'}
                    className={`h-9 px-2.5 text-xs whitespace-nowrap shrink-0 ${
                      attachmentsLocked
                        ? 'bg-white border-teal-300 text-teal-900 hover:bg-teal-50'
                        : 'bg-teal-700 hover:bg-teal-800 text-white'
                    }`}
                  >
                    {attachmentsLocked ? <Pencil className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                  </Button>
                )}
              </div>

              {pendingAttachments.filter((a) => a.docType === 'PHOTO_SPECIMEN').length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {pendingAttachments
                    .filter((a) => a.docType === 'PHOTO_SPECIMEN')
                    .map((p) => (
                      <div key={p.localId} className="relative rounded-lg border border-slate-200 bg-white overflow-hidden">
                        <img src={p.dataUrl} alt={p.fileName} className="w-full aspect-[4/3] object-cover" />
                        <button
                          type="button"
                          onClick={() =>
                            setPendingAttachments((prev) => prev.filter((x) => x.localId !== p.localId))
                          }
                          aria-label="Retirer cette photo"
                          className="absolute top-1 right-1 h-6 w-6 rounded-full bg-black/70 text-white flex items-center justify-center hover:bg-red-600"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                        <p className="px-1.5 py-1 text-[10px] text-slate-600 truncate">
                          {(p.fileSize / 1024).toFixed(0)} Ko
                        </p>
                      </div>
                    ))}
                </div>
              )}

              {existingSpecimenPhotosCount > 0 && (
                <p className="text-[11px] font-medium text-emerald-800">
                  {existingSpecimenPhotosCount} photo(s) déjà jointe(s) à ce dossier.
                </p>
              )}
            </div>

            {/* Justificatifs légaux optionnels à la création */}
            <div
              className={`rounded-xl border p-3.5 space-y-2.5 ${
                isEditingAsAgent ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Paperclip className="w-4 h-4 text-slate-500 shrink-0" />
                  Justificatifs légaux (optionnel ici, modifiable ensuite)
                </p>
                {isEditingAsAgent && (
                  <Button
                    type="button"
                    size="sm"
                    variant={attachmentsLocked ? 'outline' : 'default'}
                    onClick={() => setAttachmentsUnlocked((v) => !v)}
                    className={`h-7 px-2.5 text-xs whitespace-nowrap shrink-0 ${
                      attachmentsLocked
                        ? 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                        : 'bg-teal-800 hover:bg-teal-900 text-white'
                    }`}
                  >
                    {attachmentsLocked ? (
                      <>
                        <Pencil className="w-3.5 h-3.5 mr-1" />
                        Modifier pièces
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5 mr-1" />
                        Verrouiller
                      </>
                    )}
                  </Button>
                )}
              </div>
              {pendingAttachments.filter((a) => a.docType !== 'PHOTO_SPECIMEN').length > 0 && (
                <div className="divide-y rounded-lg border border-slate-200 bg-slate-50/40">
                  {pendingAttachments
                    .filter((a) => a.docType !== 'PHOTO_SPECIMEN')
                    .map((d) => (
                      <div key={d.localId} className="px-2.5 py-2 flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-slate-800">
                          {d.fileName} <span className="text-slate-400">({d.docType})</span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingAttachments((prev) => prev.filter((x) => x.localId !== d.localId))
                          }
                          className="text-red-600 hover:text-red-700 shrink-0"
                          aria-label="Retirer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Select value={supportDocType} onValueChange={setSupportDocType} disabled={attachmentsLocked}>
                  <SelectTrigger className="h-10 md:h-9 w-full sm:w-72 rounded-xl bg-white border-slate-300 text-xs min-w-0 disabled:bg-slate-100">
                    <SelectValue placeholder="Type de pièce" />
                  </SelectTrigger>
                  <SelectContent className="max-h-64 w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                    {docTypesList.filter((dt) => dt.value !== 'PHOTO_SPECIMEN').map((dt) => (
                      <SelectItem key={dt.value} value={dt.value} className="text-xs">
                        {dt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {(() => {
              const maxNotesWords = Math.max(10, Math.min(2000, Number(applicantNotesMaxWords) || 100));
              const notesWordCount = countCitesWords(specialConditions);
              const atWordLimit = !isCounterMode && notesWordCount >= maxNotesWords;
              const nearWordLimit = !isCounterMode && notesWordCount >= Math.floor(maxNotesWords * 0.85);
              return (
                <div
                  className={
                    isCounterMode
                      ? 'rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-1.5'
                      : 'space-y-1.5'
                  }
                >
                  {isCounterMode && (
                    <p className="text-[11px] font-bold uppercase tracking-wide text-amber-900">
                      À compléter par l&apos;agent DEFCCS
                    </p>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <Label className={`text-xs sm:text-sm font-medium ${isCounterMode ? 'text-amber-950' : ''}`}>
                      {isCounterMode
                        ? 'Case 5 - Conditions particulières / Justifications'
                        : 'Informations complémentaires (optionnel)'}
                    </Label>
                    {!isCounterMode && (
                      <span
                        className={`text-[11px] tabular-nums font-medium shrink-0 ${
                          atWordLimit
                            ? 'text-red-600'
                            : nearWordLimit
                              ? 'text-amber-600'
                              : 'text-slate-400'
                        }`}
                      >
                        {notesWordCount} / {maxNotesWords} mots
                      </span>
                    )}
                  </div>
                  <Textarea
                    rows={3}
                    value={specialConditions}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      if (!isCounterMode && countCitesWords(nextVal) > maxNotesWords) {
                        setSpecialConditions(clampCitesWords(nextVal, maxNotesWords));
                        return;
                      }
                      setSpecialConditions(nextVal);
                    }}
                    placeholder={
                      isCounterMode
                        ? 'Ex: Transport conforme aux réglementations IATA pour animaux vivants...'
                        : 'Précisez tout détail utile (marquage, transport, provenance)...'
                    }
                    className={`bg-white rounded-xl ${isCounterMode ? 'border-amber-300' : ''}`}
                  />
                </div>
              );
            })()}

            {/* Boutons harmonisés en noir et alignés à droite (Web & Mobile) */}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <label
                className={`inline-flex items-center justify-center gap-1.5 h-10 md:h-9 px-3.5 rounded-xl bg-slate-950 text-white text-xs font-semibold shadow-xs whitespace-nowrap shrink-0 transition-colors ${
                  attachmentsLocked || photoProcessing
                    ? 'opacity-50 pointer-events-none'
                    : 'hover:bg-slate-800 cursor-pointer active:scale-[0.99]'
                }`}
              >
                <Camera className="w-3.5 h-3.5 shrink-0" />
                <span>{photoProcessing ? 'Traitement...' : 'Ajouter photos'}</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={attachmentsLocked || photoProcessing}
                  className="hidden"
                  onChange={(e) => {
                    void handleQueueFiles(e.target.files, 'PHOTO_SPECIMEN');
                    e.target.value = '';
                  }}
                />
              </label>

              <label
                className={`inline-flex items-center justify-center gap-1.5 h-10 md:h-9 px-3.5 rounded-xl bg-slate-950 text-white text-xs font-semibold shadow-xs whitespace-nowrap shrink-0 transition-colors ${
                  attachmentsLocked || photoProcessing
                    ? 'opacity-50 pointer-events-none'
                    : 'hover:bg-slate-800 cursor-pointer active:scale-[0.99]'
                }`}
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span>Joindre document</span>
                <input
                  type="file"
                  disabled={attachmentsLocked || photoProcessing}
                  className="hidden"
                  onChange={(e) => {
                    void handleQueueFiles(e.target.files, supportDocType);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>
        </div>

        {/* Pied de page fixe respectant la barre de navigation Android */}
        <DialogFooter
          className="shrink-0 bg-white border-t border-slate-200 px-3.5 py-3 md:px-6 flex-row items-center justify-between gap-2 sm:justify-end"
          style={{
            paddingBottom: 'max(0.75rem, var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)))',
            paddingLeft: 'max(0.875rem, var(--app-safe-left, env(safe-area-inset-left, 0px)))',
            paddingRight: 'max(0.875rem, var(--app-safe-right, env(safe-area-inset-right, 0px)))',
          }}
        >
          {/* Navigation mobile tactile style app bancaire */}
          <div className="flex md:hidden items-center justify-between gap-1.5 w-full min-w-0">
            {mobileStep > 1 ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setMobileStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : s))}
                className="h-11 px-2.5 sm:px-3.5 rounded-xl border-slate-200 text-xs sm:text-sm whitespace-nowrap shrink-0"
              >
                <ChevronLeft className="w-4 h-4 mr-0.5 shrink-0" />
                Retour
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                onClick={() => handleCloseDialog(false)}
                className="h-11 px-3 sm:px-3.5 rounded-xl border-slate-200 text-xs sm:text-sm whitespace-nowrap shrink-0"
              >
                Annuler
              </Button>
            )}

            {mobileStep < 4 ? (
              <Button
                type="button"
                onClick={handleNextMobileStep}
                className="h-11 flex-1 min-w-0 rounded-xl font-semibold bg-teal-800 hover:bg-teal-900 text-white shadow-sm whitespace-nowrap"
              >
                Continuer
                <ChevronRight className="w-4 h-4 ml-1 shrink-0" />
              </Button>
            ) : (
              <div className="flex items-center gap-1.5 flex-1 min-w-0 justify-end">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={saving}
                  onClick={() => handleSave(false)}
                  className="h-11 px-2.5 sm:px-3 rounded-xl text-xs font-medium whitespace-nowrap shrink-0"
                >
                  <Save className="w-3.5 h-3.5 mr-1 shrink-0" />
                  Brouillon
                </Button>
                <Button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSave(true)}
                  className="h-11 flex-1 min-w-0 px-3 sm:px-4 rounded-xl text-xs font-semibold bg-teal-800 hover:bg-teal-900 text-white shadow-sm whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5 mr-1 shrink-0" />
                  {saving ? 'Envoi...' : 'Soumettre'}
                </Button>
              </div>
            )}
          </div>

          {/* Actions ordinateur */}
          <div className="hidden md:flex flex-wrap items-center justify-between gap-2 w-full">
            <div className="text-xs text-slate-500 min-w-0 truncate">
              {autoSaveStatus === 'saving' && <span>Enregistrement automatique du brouillon...</span>}
              {autoSaveStatus === 'saved' && (
                <span className="text-emerald-700 font-medium">Brouillon enregistré automatiquement</span>
              )}
              {autoSaveStatus === 'restored' && (
                <span className="text-teal-700 font-medium">Brouillon local restauré automatiquement</span>
              )}
              {autoSaveStatus === 'offline' && (
                <span className="text-amber-700 font-medium">Sauvegardé hors ligne sur cet appareil</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button type="button" variant="outline" onClick={() => handleCloseDialog(false)} className="whitespace-nowrap">
                Annuler
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={saving}
                onClick={() => handleSave(false)}
                className="whitespace-nowrap"
              >
                <Save className="w-4 h-4 mr-1.5" />
                Enregistrer brouillon
              </Button>
              <Button
                type="button"
                disabled={saving}
                onClick={() => handleSave(true)}
                className="bg-teal-800 hover:bg-teal-900 text-white whitespace-nowrap"
              >
                <Send className="w-4 h-4 mr-1.5" />
                {saving ? 'Envoi...' : 'Soumettre à la DEFCCS'}
              </Button>
            </div>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
