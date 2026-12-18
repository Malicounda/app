import React, { useState, useRef, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { AuthenticatedImage } from '@/components/carnet/AuthenticatedImage';
import { useToast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/queryClient';
import { useMutation, useQueryClient } from '@tanstack/react-query';
// @ts-ignore - QR Scanner library types
import QrScanner from 'qr-scanner';
import { 
    Search, 
    QrCode, 
    Camera, 
    UserPlus, 
    Loader2, 
    CheckCircle, 
    XCircle,
    Users,
    Phone,
    MapPin,
    Globe,
    Calendar,
    FileText,
    CreditCard,
    Tag
} from 'lucide-react';

interface Hunter {
    id: string;
    firstName: string;
    lastName: string;
    email?: string;
    phone?: string;
    idNumber?: string;
    permitNumber?: string | null;
    permitStatus?: string | null;
    hasActivePermit?: boolean;
    permitCategory?: string;
    nationality?: string;
    departement?: string;
    createdAt?: string;
    photo?: string;
}

interface AssociateHuntersProps {
    guideId: string;
    onAssociationComplete?: () => void;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    trigger?: React.ReactNode;
}

export default function AssociateHunters({ guideId, onAssociationComplete, open, onOpenChange, trigger }: AssociateHuntersProps) {
    const [internalIsOpen, setInternalIsOpen] = useState(false);
    const isOpen = open !== undefined ? open : internalIsOpen;
    const setIsOpen = onOpenChange || setInternalIsOpen;
    
    const [activeTab, setActiveTab] = useState('qr');
    const [showErrorDialog, setShowErrorDialog] = useState(false);
    const [errorMessage, setErrorMessage] = useState('');
    const [errorTitle, setErrorTitle] = useState('');
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState<Hunter[]>([]);
    const [isSearching, setIsSearching] = useState(false);
    const [selectedHunter, setSelectedHunter] = useState<Hunter | null>(null);
    const [isScanning, setIsScanning] = useState(false);
    const [cameraStarting, setCameraStarting] = useState(false);
    const videoRef = useRef<HTMLVideoElement>(null);
    const qrScannerRef = useRef<QrScanner | null>(null);
    const scanHandledRef = useRef(false);
    const startingRef = useRef(false);
    const { toast } = useToast();
    const queryClient = useQueryClient();

    // Mutation pour associer un chasseur
    const associateMutation = useMutation({
        mutationFn: (hunterId: string) => apiRequest({
            url: `/api/guides/${guideId}/associate-hunter`,
            method: 'POST',
            data: { hunterId }
        }),
        onSuccess: async () => {
            toast({
                title: "Chasseur associé avec succès",
                description: "Le chasseur a été associé avec succès à votre profil de guide.",
            });
            setIsOpen(false);
            setSelectedHunter(null);
            setSearchQuery('');
            setSearchResults([]);
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ["/api/guides"] }),
                queryClient.invalidateQueries({ queryKey: ["/guides"] }),
                queryClient.invalidateQueries({ queryKey: ["/permits/by-hunters"] }),
                queryClient.invalidateQueries({ queryKey: ["/api/permits", "by-associated-hunters"] }),
                queryClient.invalidateQueries({ queryKey: ["/api/taxes", "by-associated-hunters"] }),
                queryClient.invalidateQueries({ queryKey: ["/api/hunting-activities"] }),
                queryClient.refetchQueries({ queryKey: ["/api/guides", Number(guideId), "hunters"] }),
            ]);
            onAssociationComplete?.();
        },
        onError: (error: any) => {
            let errorMessage = "Une erreur est survenue lors de l'association du chasseur.";
            let errorTitle = "Erreur d'association";
            
            if (error?.message) {
                if (error.message.includes("déjà associé par vous")) {
                    errorTitle = "Chasseur déjà associé";
                    errorMessage = "Ce chasseur est déjà associé à votre compte.";
                    setErrorTitle(errorTitle);
                    setErrorMessage(errorMessage);
                    setShowErrorDialog(true);
                    return;
                }
                
                if (error.message.includes("déjà associé par le guide")) {
                    errorTitle = "Chasseur déjà associé";
                    errorMessage = error.message;
                    setErrorTitle(errorTitle);
                    setErrorMessage(errorMessage);
                    setShowErrorDialog(true);
                    return;
                }

                if (error.status === 409 || error.message.includes("Association refusée")) {
                    errorTitle = "Permis actif requis";
                    errorMessage = error.message;
                    setErrorTitle(errorTitle);
                    setErrorMessage(errorMessage);
                    setShowErrorDialog(true);
                    return;
                }

                errorMessage = error.message;
            }
            
            toast({
                title: errorTitle,
                description: errorMessage,
                variant: "destructive",
            });
        }
    });

    // Recherche unifiée par numéro de permis, numéro de téléphone ou pièce d'identité
    const searchHunters = async () => {
        if (!searchQuery.trim()) {
            toast({
                title: "Recherche vide",
                description: "Veuillez saisir un numéro de permis, un numéro de téléphone ou une pièce d'identité.",
                variant: "destructive",
            });
            return;
        }

        setIsSearching(true);
        try {
            // Recherche par n° de permis, téléphone ou pièce d'identité (sans recherche par nom)
            let response = await apiRequest<Hunter[]>({
                url: `/api/hunters/search?q=${encodeURIComponent(searchQuery.trim())}&mode=associate`,
                method: 'GET'
            });

            // Repli par numéro de permis si la recherche directe n'a rien renvoyé
            if (!response || response.length === 0) {
                try {
                    const permitList = await apiRequest<any[]>({
                        url: `/api/permits/search?query=${encodeURIComponent(searchQuery.trim())}`,
                        method: 'GET'
                    });
                    const firstPermit = Array.isArray(permitList) ? permitList[0] : (permitList as any)?.hunter ? { hunterId: (permitList as any).hunter?.id } : null;
                    if (firstPermit?.hunterId) {
                        const hunterRes = await apiRequest<Hunter>({
                            url: `/api/hunters/${firstPermit.hunterId}`,
                            method: 'GET'
                        });
                        if (hunterRes?.id) {
                            response = [{
                                ...hunterRes,
                                permitNumber: hunterRes.permitNumber || (firstPermit as any)?.permitNumber,
                            }];
                        }
                    }
                } catch (permitError) {
                    console.debug('Recherche par permis échouée:', permitError);
                }
            }

            setSearchResults(response || []);
            
            if (!response || response.length === 0) {
                toast({
                    title: "Aucun résultat",
                    description: "Aucun chasseur trouvé avec ce numéro de permis, téléphone ou pièce d'identité.",
                    variant: "destructive",
                });
            }
        } catch (error: any) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', error);
            toast({
                title: "Erreur de recherche",
                description: error.message || "Une erreur est survenue lors de la recherche.",
                variant: "destructive",
             });
            setSearchResults([]);
        } finally {
            setIsSearching(false);
        }
    };

    // Démarrer la caméra pour le scan QR (stable sur Web et Android Capacitor WebView)
    const startCamera = async () => {
        if (startingRef.current) return;
        startingRef.current = true;
        scanHandledRef.current = false;
        setCameraStarting(true);

        try {
            // Nettoyer proprement toute instance précédente
            if (qrScannerRef.current) {
                try {
                    qrScannerRef.current.stop();
                    qrScannerRef.current.destroy();
                } catch {}
                qrScannerRef.current = null;
            }

            setIsScanning(true);

            // Attendre que la balise <video> soit pleinement visible et dimensionnée avant de démarrer le flux
            await new Promise<void>((resolve) => {
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
            });

            const videoEl = videoRef.current;
            if (!videoEl) {
                throw new Error("Élément vidéo introuvable.");
            }

            videoEl.muted = true;
            videoEl.playsInline = true;
            videoEl.setAttribute('playsinline', 'true');
            videoEl.setAttribute('webkit-playsinline', 'true');
            videoEl.setAttribute('autoplay', 'true');

            const qrScanner = new QrScanner(
                videoEl,
                (result: any) => {
                    if (scanHandledRef.current) return;
                    const qrData = result?.data || result;
                    if (!qrData || typeof qrData !== 'string' || !qrData.trim()) return;
                    scanHandledRef.current = true;
                    handleQRScanResult(qrData);
                },
                {
                    onDecodeError: () => {
                        // Erreur normale tant qu'aucun QR n'est présent dans le cadre
                    },
                    highlightScanRegion: false,
                    highlightCodeOutline: true,
                    preferredCamera: 'environment',
                    maxScansPerSecond: 10,
                    returnDetailedScanResult: true,
                    calculateScanRegion: (video: HTMLVideoElement) => {
                        const vw = video.videoWidth || 640;
                        const vh = video.videoHeight || 480;
                        const size = Math.max(200, Math.round(Math.min(vw, vh) * 0.9));
                        return {
                            x: Math.max(0, Math.round((vw - size) / 2)),
                            y: Math.max(0, Math.round((vh - size) / 2)),
                            width: Math.min(size, vw),
                            height: Math.min(size, vh),
                            downScaledWidth: 400,
                            downScaledHeight: 400,
                        };
                    }
                }
            );

            qrScannerRef.current = qrScanner;
            await qrScanner.start();
            try {
                await videoEl.play();
            } catch {}
        } catch (error) {
            console.error('Erreur d\'accès à la caméra:', error);
            stopCamera();
            toast({
                title: "Erreur caméra",
                description: "Impossible d'accéder à la caméra. Vérifiez les permissions de votre appareil.",
                variant: "destructive",
            });
        } finally {
            startingRef.current = false;
            setCameraStarting(false);
        }
    };

    // Arrêter la caméra
    const stopCamera = () => {
        if (qrScannerRef.current) {
            try {
                qrScannerRef.current.stop();
                qrScannerRef.current.destroy();
            } catch (_) {
                // Ignorer si déjà détruit
            }
            qrScannerRef.current = null;
        }
        if (videoRef.current && videoRef.current.srcObject) {
            const stream = videoRef.current.srcObject as MediaStream;
            stream.getTracks().forEach((track) => track.stop());
            videoRef.current.srcObject = null;
        }
        setIsScanning(false);
        setCameraStarting(false);
        startingRef.current = false;
    };

    // Gérer le résultat du scan QR
    const handleQRScanResult = (qrData: any) => {
        stopCamera();
        
        let hunterLookup = '';
        let isInternalId = false;
        
        try {
            const parsed = typeof qrData === 'string' ? JSON.parse(qrData) : qrData;
            if (parsed && typeof parsed === 'object') {
                if (parsed.permitNumber) {
                    hunterLookup = String(parsed.permitNumber);
                } else if (parsed.idNumber) {
                    hunterLookup = String(parsed.idNumber);
                } else if (parsed.hunterId) {
                    hunterLookup = String(parsed.hunterId);
                    isInternalId = /^\d+$/.test(hunterLookup.trim());
                } else if (parsed.id) {
                    hunterLookup = String(parsed.id);
                    isInternalId = /^\d+$/.test(hunterLookup.trim());
                } else {
                    hunterLookup = extractHunterIdFromText(typeof qrData === 'string' ? qrData : String(qrData || ''));
                }
            } else {
                hunterLookup = extractHunterIdFromText(String(qrData || ''));
            }
        } catch (e) {
            if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);
            hunterLookup = extractHunterIdFromText(typeof qrData === 'string' ? qrData : String(qrData || ''));
        }
        
        const trimmed = hunterLookup.trim();
        if (trimmed && trimmed !== '[object Object]') {
            toast({
                title: "QR Code détecté",
                description: isInternalId ? "Recherche du profil chasseur..." : `Recherche : ${trimmed}`,
            });
            searchHunterById(trimmed, isInternalId);
        } else {
            toast({
                title: "QR Code invalide",
                description: "Le QR code scanné ne contient pas d'informations valides.",
                variant: "destructive",
            });
        }
    };

    // Extraire l'ID du chasseur depuis le texte du QR code
    const extractHunterIdFromText = (text: string | any): string => {
        const safeText = typeof text === 'string' ? text : String(text || '');
        console.log('Extraction ID depuis texte:', safeText);
        
        // Chercher le numéro de pièce d'identité
        const pieceIdMatch = safeText.match(/N° Pièce d'identité:\s*(\d+)/);
        if (pieceIdMatch && pieceIdMatch[1]) {
            console.log('ID trouvé (N° Pièce):', pieceIdMatch[1]);
            return pieceIdMatch[1];
        }
        
        // Chercher le numéro de permis
        const permitMatch = safeText.match(/Numéro de Permis:\s*([^\n]+)/);
        if (permitMatch && permitMatch[1]) {
            console.log('ID trouvé (Numéro de Permis):', permitMatch[1]);
            return permitMatch[1].trim();
        }
        
        // Chercher un numéro de permis alternatif
        const permitMatch2 = safeText.match(/P-[A-Z]{2}-\d{4}-[A-Z0-9]+/);
        if (permitMatch2 && permitMatch2[0]) {
            console.log('ID trouvé (Format Permis):', permitMatch2[0]);
            return permitMatch2[0];
        }
        
        // Chercher un numéro d'identité simple (séquence de chiffres)
        const idMatch = safeText.match(/\b\d{10,}\b/);
        if (idMatch && idMatch[0]) {
            console.log('ID trouvé (Numéro long):', idMatch[0]);
            return idMatch[0];
        }
        
        console.log('Aucun ID trouvé dans le texte');
        return safeText.trim(); // Fallback sur le texte original
    };


    // Rechercher un chasseur par ID interne ou identifiant QR (permis / pièce)
    const searchHunterById = async (lookupValue: string, isInternalId = false) => {
        setIsSearching(true);
        try {
            let foundHunter: Hunter | null = null;

            if (isInternalId && /^\d+$/.test(lookupValue)) {
                try {
                    const direct = await apiRequest<Hunter>({
                        url: `/api/hunters/${encodeURIComponent(lookupValue)}`,
                        method: 'GET'
                    });
                    if (direct?.id) {
                        foundHunter = direct;
                    }
                } catch {
                    // Continuer vers la recherche unifiée si introuvable par ID direct
                }
            }

            if (!foundHunter) {
                const response = await apiRequest<Hunter[]>({
                    url: `/api/hunters/search?q=${encodeURIComponent(lookupValue)}`,
                    method: 'GET'
                });
                if (Array.isArray(response) && response.length > 0) {
                    foundHunter = response[0];
                }
            }

            if (!foundHunter) {
                try {
                    const permitList = await apiRequest<any[]>({
                        url: `/api/permits/search?query=${encodeURIComponent(lookupValue)}`,
                        method: 'GET'
                    });
                    const firstPermit = Array.isArray(permitList) ? permitList[0] : null;
                    if (firstPermit?.hunterId) {
                        const direct = await apiRequest<Hunter>({
                            url: `/api/hunters/${firstPermit.hunterId}`,
                            method: 'GET'
                        });
                        if (direct?.id) {
                            foundHunter = {
                                ...direct,
                                permitNumber: direct.permitNumber || firstPermit.permitNumber,
                            };
                        }
                    }
                } catch {
                    // Ignorer repli
                }
            }

            if (foundHunter) {
                setSelectedHunter(foundHunter);
                toast({
                    title: "Chasseur trouvé",
                    description: `${foundHunter.firstName} ${foundHunter.lastName} prêt pour confirmation.`
                });
            } else {
                throw new Error("Aucun chasseur trouvé avec cet identifiant ou numéro de permis.");
            }
        } catch (error: any) {
            console.error('Erreur lors de la recherche du chasseur:', error);
            toast({
                title: "Chasseur non trouvé",
                description: error.message || "Aucun chasseur trouvé avec cet identifiant.",
                variant: "destructive",
            });
        } finally {
            setIsSearching(false);
        }
    };

    // Nettoyer les ressources à la fermeture de la modale ou démontage
    useEffect(() => {
        if (!isOpen) {
            stopCamera();
        }
    }, [isOpen]);

    useEffect(() => {
        return () => {
            stopCamera();
        };
    }, []);

    const handleAssociate = (hunter: Hunter) => {
        setSelectedHunter(hunter);
    };

    const confirmAssociation = () => {
        if (!guideId) {
            toast({
                title: "Guide manquant",
                description: "Impossible d'associer sans identifiant de guide valide.",
                variant: "destructive",
            });
            return;
        }
        if (selectedHunter) {
            associateMutation.mutate(selectedHunter.id);
        }
    };

    return (
        <>
            <Dialog open={isOpen} onOpenChange={setIsOpen}>
                {trigger ? (
                    <DialogTrigger asChild>
                        {trigger}
                    </DialogTrigger>
                ) : open === undefined ? (
                    <DialogTrigger asChild>
                        <Button size="sm" className="bg-black hover:bg-gray-800 text-white" disabled={!guideId}>
                            <Users className="h-4 w-4 mr-2" />
                            Associer des chasseurs
                        </Button>
                    </DialogTrigger>
                ) : null}
                <DialogContent className="w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] sm:max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl p-0 gap-0 bg-white shadow-2xl border-2 border-emerald-500/80 ring-4 ring-emerald-500/20">
                    <div className="bg-emerald-50/70 px-4 py-4 sm:px-6 sm:py-5 border-b border-emerald-100/80 shrink-0 pr-10">
                        <DialogHeader className="text-left">
                            <DialogTitle className="flex items-center gap-2 text-base sm:text-lg font-bold text-slate-800">
                                <UserPlus className="h-5 w-5 text-emerald-600 shrink-0" />
                                Associer des Chasseurs
                            </DialogTitle>
                            <DialogDescription className="text-slate-500 text-xs sm:text-sm mt-1">
                                Recherchez un chasseur par numéro de permis, numéro de téléphone, pièce d&apos;identité ou QR code.
                            </DialogDescription>
                        </DialogHeader>
                    </div>

                    <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
                        {selectedHunter ? (
                            <div className="w-full bg-white rounded-2xl border border-emerald-200 shadow-sm overflow-hidden animate-in fade-in duration-200">
                                <div className="bg-emerald-50 px-4 py-3 border-b border-emerald-100 flex items-center gap-2">
                                    <CheckCircle className="h-5 w-5 text-emerald-600 shrink-0" />
                                    <h3 className="font-bold text-emerald-800 text-sm sm:text-base">Confirmer l'association</h3>
                                </div>
                                <div className="p-4 sm:p-5 space-y-5">
                                    <div className="flex items-center gap-3.5 bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                                        <div className="h-12 w-12 sm:h-14 sm:w-14 rounded-full overflow-hidden ring-2 ring-white shadow-sm shrink-0 bg-emerald-100 flex items-center justify-center">
                                            <AuthenticatedImage
                                                src={`/api/attachments/${selectedHunter.id}/hunter_photo?inline=1`}
                                                alt={`${selectedHunter.firstName} ${selectedHunter.lastName}`}
                                                className="h-full w-full object-cover"
                                                fallback={
                                                    <span className="text-emerald-700 text-base sm:text-lg font-bold">
                                                        {(selectedHunter.firstName || '').charAt(0)}{(selectedHunter.lastName || '').charAt(0)}
                                                    </span>
                                                }
                                            />
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <h4 className="font-semibold text-slate-800 text-base sm:text-lg truncate">
                                                {selectedHunter.firstName} {selectedHunter.lastName}
                                            </h4>
                                            <p className="text-xs sm:text-sm text-slate-600 truncate flex items-center gap-1.5 mt-0.5">
                                                <CreditCard className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                                                {selectedHunter.permitNumber ? `Permis : ${selectedHunter.permitNumber}` : 'Aucun permis enregistré'}
                                            </p>
                                            {selectedHunter.hasActivePermit === false && (
                                                <p className="text-[11px] text-amber-700 font-medium mt-1">
                                                    Attention : aucun permis actif valide détecté.
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                    <div className="flex flex-col-reverse sm:flex-row gap-2.5">
                                        <Button 
                                            type="button"
                                            variant="outline" 
                                            onClick={() => setSelectedHunter(null)}
                                            disabled={associateMutation.isPending}
                                            className="w-full sm:flex-1 rounded-xl h-10 sm:h-11 border-slate-200 text-slate-600 hover:bg-slate-50"
                                        >
                                            Retour
                                        </Button>
                                        <Button 
                                            type="button"
                                            onClick={confirmAssociation}
                                            disabled={associateMutation.isPending}
                                            className="w-full sm:flex-1 rounded-xl h-10 sm:h-11 bg-emerald-600 hover:bg-emerald-700 text-white shadow-md shadow-emerald-600/20"
                                        >
                                            {associateMutation.isPending ? (
                                                <Loader2 className="h-4 w-4 animate-spin" />
                                            ) : (
                                                "Confirmer l'association"
                                            )}
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        ) : (
                        <Tabs
                            value={activeTab}
                            onValueChange={(val) => {
                                if (val !== 'qr' && (isScanning || qrScannerRef.current)) {
                                    stopCamera();
                                }
                                setActiveTab(val);
                            }}
                            className="w-full"
                        >
                            <TabsList className="grid w-full grid-cols-2 mb-5 bg-slate-100/80 p-1 rounded-xl">
                                <TabsTrigger value="qr" className="flex items-center justify-center gap-1.5 text-xs sm:text-sm rounded-lg data-[state=active]:bg-white data-[state=active]:shadow-sm data-[state=active]:text-emerald-700 transition-all">
                                    <QrCode className="h-4 w-4 shrink-0" />
                                    <span className="truncate">Scan QR Code</span>
                                </TabsTrigger>
                                <TabsTrigger value="manual" className="flex items-center justify-center gap-1.5 text-xs sm:text-sm rounded-lg data-[state=active]:bg-white data-[state=active]:shadow-sm data-[state=active]:text-emerald-700 transition-all">
                                    <Search className="h-4 w-4 shrink-0" />
                                    <span className="truncate">Recherche manuelle</span>
                                </TabsTrigger>
                            </TabsList>

                            <TabsContent value="manual" className="space-y-4 focus-visible:outline-none focus-visible:ring-0">
                                <div className="space-y-1">
                                    <h3 className="font-semibold text-slate-800 text-sm sm:text-base">Rechercher un chasseur</h3>
                                    <p className="text-xs sm:text-sm text-slate-500">
                                        Saisissez le numéro de permis, le numéro de téléphone ou la pièce d&apos;identité du chasseur
                                    </p>
                                </div>
                                
                                <div className="space-y-4 pt-1">
                                    <div className="space-y-2">
                                        <Label htmlFor="search" className="text-xs font-medium text-slate-600 uppercase tracking-wider">Permis, téléphone ou pièce</Label>
                                        <div className="flex gap-2">
                                            <div className="relative flex-1 min-w-0">
                                                <div className="absolute inset-y-0 left-3 flex items-center pointer-events-none">
                                                    <CreditCard className="h-4 w-4 text-slate-400" />
                                                </div>
                                                <Input
                                                    id="search"
                                                    placeholder="Ex: P-SN-2026-7E142 ou 77 123 45 67"
                                                    value={searchQuery}
                                                    onChange={(e) => setSearchQuery(e.target.value)}
                                                    onKeyDown={(e) => e.key === 'Enter' && searchHunters()}
                                                    className="pl-9 bg-slate-50 border-slate-200 focus-visible:ring-emerald-500"
                                                />
                                            </div>
                                            <Button 
                                                onClick={searchHunters}
                                                disabled={isSearching}
                                                className="bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-colors px-3.5 sm:px-4 shrink-0"
                                            >
                                                {isSearching ? (
                                                    <Loader2 className="h-4 w-4 animate-spin" />
                                                ) : (
                                                    <Search className="h-4 w-4" />
                                                )}
                                            </Button>
                                        </div>
                                    </div>

                                    {/* Résultats de recherche */}
                                    {searchResults.length > 0 && (
                                        <div className="space-y-3 pt-4 border-t border-slate-100">
                                            <h4 className="font-medium text-slate-800 text-sm flex items-center gap-2">
                                                <Users className="h-4 w-4 text-emerald-600" />
                                                Résultats ({searchResults.length})
                                            </h4>
                                            <div className="max-h-[40vh] overflow-y-auto pr-1 space-y-2 custom-scrollbar">
                                                {searchResults.map((hunter) => (
                                                    <div key={hunter.id} className="p-3 bg-white border border-slate-200 rounded-xl hover:border-emerald-200 hover:shadow-md transition-all group flex flex-col gap-2.5">
                                                        <div className="flex items-center gap-3">
                                                            <div className="h-10 w-10 rounded-full overflow-hidden ring-2 ring-emerald-50 shrink-0 bg-emerald-100 flex items-center justify-center">
                                                                <AuthenticatedImage
                                                                    src={`/api/attachments/${hunter.id}/hunter_photo?inline=1`}
                                                                    alt={`${hunter.firstName} ${hunter.lastName}`}
                                                                    className="h-full w-full object-cover"
                                                                    fallback={
                                                                        <span className="text-emerald-700 font-bold text-xs">
                                                                            {(hunter.firstName || '').charAt(0)}{(hunter.lastName || '').charAt(0)}
                                                                        </span>
                                                                    }
                                                                />
                                                            </div>
                                                            <div className="flex-1 min-w-0">
                                                                <h5 className="font-semibold text-slate-800 truncate text-sm sm:text-base">
                                                                    {hunter.firstName} {hunter.lastName}
                                                                </h5>
                                                                <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 mt-0.5">
                                                                    <Badge variant="secondary" className={`font-medium px-1.5 py-0 text-[11px] ${hunter.hasActivePermit ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-600'}`}>
                                                                        {hunter.permitNumber ? `Permis : ${hunter.permitNumber}` : 'Aucun permis'}
                                                                    </Badge>
                                                                    {hunter.nationality && (
                                                                        <span className="truncate">{hunter.nationality}</span>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        </div>
                                                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-50">
                                                            <div className="flex items-center gap-1.5 text-xs text-slate-500 min-w-0">
                                                                <CreditCard className={`h-3.5 w-3.5 shrink-0 ${hunter.hasActivePermit ? 'text-emerald-600' : 'text-slate-400'}`} />
                                                                <span className="font-medium truncate">
                                                                    {hunter.hasActivePermit ? 'Permis actif' : (hunter.permitNumber ? 'Permis inactif/expiré' : 'Permis actif requis')}
                                                                </span>
                                                            </div>
                                                            <Button 
                                                                size="sm"
                                                                onClick={() => handleAssociate(hunter)}
                                                                className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 shadow-sm h-8 rounded-lg shrink-0"
                                                            >
                                                                <UserPlus className="h-3.5 w-3.5 mr-1.5" />
                                                                Sélectionner
                                                            </Button>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </TabsContent>


                            <TabsContent value="qr" className="space-y-4 focus-visible:outline-none focus-visible:ring-0">
                                <div className="space-y-1">
                                    <h3 className="font-semibold text-slate-800 text-sm sm:text-base">Scanner un QR Code</h3>
                                    <p className="text-xs sm:text-sm text-slate-500">
                                        Utilisez la caméra de votre appareil pour scanner rapidement le QR code du chasseur
                                    </p>
                                </div>
                                <div className="space-y-3 pt-1">
                                    <div className="relative w-full aspect-square min-h-[290px] sm:min-h-[340px] max-h-[58dvh] mx-auto overflow-hidden rounded-2xl border-2 border-emerald-200/80 bg-slate-950">
                                        <video
                                            ref={videoRef}
                                            className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
                                                isScanning ? 'opacity-100' : 'opacity-0 pointer-events-none'
                                            }`}
                                            autoPlay
                                            playsInline
                                            muted
                                        />
                                        {isScanning && (
                                            <div className="absolute inset-0 pointer-events-none">
                                                {/* Viseur plein cadre occupant tout l'espace du scanner */}
                                                <div className="absolute inset-5 sm:inset-6 border-2 border-emerald-400/55 rounded-2xl">
                                                    <div className="absolute top-0 left-0 w-9 h-9 border-l-4 border-t-4 border-emerald-400 rounded-tl-xl -ml-0.5 -mt-0.5" />
                                                    <div className="absolute top-0 right-0 w-9 h-9 border-r-4 border-t-4 border-emerald-400 rounded-tr-xl -mr-0.5 -mt-0.5" />
                                                    <div className="absolute bottom-0 left-0 w-9 h-9 border-l-4 border-b-4 border-emerald-400 rounded-bl-xl -ml-0.5 -mb-0.5" />
                                                    <div className="absolute bottom-0 right-0 w-9 h-9 border-r-4 border-b-4 border-emerald-400 rounded-br-xl -mr-0.5 -mb-0.5" />
                                                </div>
                                                <div className="absolute bottom-2.5 inset-x-0 flex justify-center">
                                                    <span className="px-3 py-1 rounded-full bg-black/65 text-white text-[11px] font-medium backdrop-blur-xs">
                                                        {cameraStarting ? "Activation de la caméra..." : "Placez le QR code dans le cadre"}
                                                    </span>
                                                </div>
                                            </div>
                                        )}
                                        {!isScanning && (
                                            <div className="absolute inset-0 bg-slate-50 flex flex-col items-center justify-center gap-3 p-6">
                                                <div className="h-16 w-16 rounded-2xl bg-emerald-50 border border-emerald-200/70 flex items-center justify-center">
                                                    <QrCode className="h-8 w-8 text-emerald-600" />
                                                </div>
                                                <p className="text-xs sm:text-sm text-slate-600 text-center max-w-[240px]">
                                                    Activez la caméra et placez le QR code du permis dans le cadre
                                                </p>
                                            </div>
                                        )}
                                    </div>
                                    
                                    <div className="flex justify-center pt-1">
                                        {!isScanning ? (
                                            <Button
                                                type="button"
                                                onClick={startCamera}
                                                disabled={cameraStarting}
                                                className="bg-slate-900 hover:bg-slate-800 text-white rounded-full px-6 h-10 shadow-md transition-transform active:scale-95 whitespace-nowrap"
                                            >
                                                <Camera className="h-4 w-4 mr-2 shrink-0" />
                                                {cameraStarting ? "Ouverture..." : "Activer la caméra"}
                                            </Button>
                                        ) : (
                                            <Button
                                                type="button"
                                                onClick={stopCamera}
                                                variant="outline"
                                                className="border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700 rounded-full px-6 h-10 transition-colors whitespace-nowrap"
                                            >
                                                Arrêter le scan
                                            </Button>
                                        )}
                                    </div>
                                </div>
                            </TabsContent>
                        </Tabs>
                        )}
                    </div>
                </DialogContent>
            </Dialog>

            {/* Boîte de dialogue d'erreur pour les associations existantes */}
            <Dialog open={showErrorDialog} onOpenChange={setShowErrorDialog}>
                <DialogContent className="w-[calc(100vw-1.5rem)] max-w-md max-h-[88dvh] overflow-y-auto rounded-2xl p-5 sm:p-6">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2 text-red-600">
                            <XCircle className="h-5 w-5" />
                            {errorTitle}
                        </DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4">
                        <div className="bg-red-50 border border-red-200 rounded-lg p-4">
                            <p className="text-red-800 font-medium">{errorMessage}</p>
                        </div>
                        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                            <h4 className="font-medium text-blue-900 mb-2">Information importante :</h4>
                            <ul className="text-blue-800 text-sm space-y-1">
                                <li>• Un chasseur ne peut être associé qu'à un seul guide à la fois</li>
                                <li>• Si le chasseur était précédemment associé, vous devez d'abord le dissocier</li>
                                <li>• Contactez l'administrateur si vous avez besoin d'aide</li>
                            </ul>
                        </div>
                        <div className="flex justify-end gap-2">
                            <Button variant="outline" onClick={() => setShowErrorDialog(false)}>
                                Fermer
                            </Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
}
