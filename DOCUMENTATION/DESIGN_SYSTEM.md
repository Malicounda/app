# DOCUMENT 4 - DESIGN SYSTEM ET DESIGN BRIEF - SYSCoDi

**Périmètre audité** : `tailwind.config.ts`, `client/tailwind.config.js`, `client/theme.json`, `client/src/index.css`, `client/src/styles/*.css` (8 feuilles), `client/src/components/ui/*` (67 composants), `client/src/stores/useAppearanceStore.ts`, `client/src/components/appearance/*`, `server/controllers/themes.controller.ts` et `client/src/pages/SuperAdmin/ThemePage.tsx`.  
**Principe directeur** : Préserver intégralement l'identité visuelle institutionnelle existante de la DEFCCS / République du Sénégal (bandeau tricolore, vert forêt institutionnel, fond neutre épuré `#f4f6f9` et thème sombre SuperAdmin « The Silent Sentinel »), tout en documentant les tokens réels et les incohérences à corriger.

---

## 1. Architecture stylistique et moteurs de thèmes

Le système visuel de SYSCoDi repose sur **3 couches complémentaires** :

1. **Tokens CSS de base et variables shadcn/ui (`client/src/index.css` + `client/theme.json`)** :
   - Rayon de bordure standard : `--radius: 0.5rem` (`8px`).
   - Palette institutionnelle Sénégal : `--primary-green: #006400`, `--primary-green-hover: #008000`, `--secondary-green: #004d00`, `--light-green: #e6ffe6`, `--accent-yellow: #ffcb05`, `--accent-red: #cc0000` + composant `SenegalTricolorBar.tsx`.
2. **Moteur de thèmes dynamiques piloté en base de données (`theme_systeme` + `GlobalThemeLoader` dans `App.tsx:1310-1471`)** :
   - Chargé via `GET /api/themes/active` et mis en cache synchrone dans `localStorage['theme:superadmin']` pour éviter tout clignotement au premier rendu (FOUC).
   - Injecte les variables `--sa-*` / `--superadmin-*` et pilote les classes `<html>` : `.superadmin-theme`, `.domain-theme`, `.dark-superadmin`.
3. **Outil personnel Apparence (`useAppearanceStore.ts` + `AppearanceDialog.tsx` + `AppearanceManager.tsx`)** :
   - Seul organe autorisé à contrôler le niveau de zoom de l'interface Web et Desktop Electron (`85 %`, `90 %` par défaut, `95 %`, `100 %`, `105 %`, `110 %`, `115 %`) en ajustant `html.style.fontSize` en `px` (ce qui met à l'échelle toutes les unités `rem` sans casser Leaflet ni les portails Radix).
   - Verrouille globalement `Ctrl/Cmd + molette`, les gestes pavé tactile (`gesturestart/change/end`) et `Ctrl/Cmd + +/-/0`.
   - Persiste les réglages par compte (`scodi:appearance:v2:user:<id>`) et par appareil (`scodi:appearance:v2:device`), ainsi que `data-ui-density` (`compact` / `comfortable`), `data-ui-mode` (`light` / `dark` / `high-contrast`) et `data-ui-header`.

---

## 2. Palettes de couleurs réelles

### 2.1 Surfaces institutionnelles et thème SuperAdmin

| Usage | Thème Institutionnel Clair (Défaut) | SuperAdmin Hybride (`superAdminTheme.css`) | SuperAdmin Sombre « The Silent Sentinel » (`darkSuperAdmin.css`) |
|---|---|---|---|
| Fond de page (Canvas) | `#f4f6f9` (gris bleuté neutre) | `#f4f6f9` | `#0b1326` (bleu nuit profond) |
| Cartes et conteneurs autonomes | `#ffffff` (`border-slate-200/80`) | `#ffffff` | `#171f33` / surface haute `#2d3449` |
| Barre latérale (`Sidebar`) | `#ffffff` | `#16212c` (ardoise foncée) | `#0d1220` |
| En-tête supérieur (`Header`) | `#ffffff` ou vert domaine `#0b5d3f` | `#ffffff` | `#131b2e` |
| Texte principal | `#0f172a` (`slate-900`) | `#0f172a` | `#dae2fd` |
| Accent primaire | `#0b5d3f` / `#166534` (émeraude DEFCCS) | `#29a195` / `#6bd8cb` (turquoise) | `#6bd8cb` (turquoise lumineux) |
| Accent secondaire / alerte | `#d97706` (ambre) | `#d97706` | `#ffb77d` / `#d97707` |
| Danger / Erreur | `#dc2626` (`red-600`) | `#dc2626` | `#ffb4ab` sur `#93000a` |

### 2.2 Identité chromatique par domaine métier

| Domaine | Couleurs / Dégradés de référence | Usage principal |
|---|---|---|
| **CHASSE** | `#16a34a` -> `#15803d` et vert profond `#0b5d3f` | Connexion Chasse, cartes permis, carnet, en-têtes Chasseur/Guide/Amodiataire |
| **ALERTE (EF Alerte)** | `#f59e0b` -> `#f97316` (ambre/orange) + en-tête terrain vert | Portail, badges d'alerte, halo sonar rouge sur alertes actives APK |
| **e-CITES** | `#0f766e` -> `#047857` (`teal-700` / `teal-900`) | `CitesLayout`, `CitesLogin`, sceau vert de vérification publique QR |
| **REBOISEMENT** | `#51c27b` -> `#219bc4` et `green-700` | `ReforestLayout`, cartes pépinières et rapports CNR |
| **PRODUITS FORESTIERS** | `#0d9488` -> `#0f766e` (`teal-600` / `teal-700`) | Carte portail et page vitrine |

---

## 3. Typographie et iconographie

- **Police principale (100 % locale et hors-ligne)** : `'Segoe UI', system-ui, -apple-system, BlinkMacSystemFont, Roboto, sans-serif`. Aucun appel réseau externe vers Google Fonts n'est effectué, garantissant un rendu instantané en mode hors-ligne (APK terrain et Desktop).
- **Échelle typographique** :
  - Micro-badges et statuts : `text-[10px]` / `text-[11px]` (`font-semibold uppercase tracking-wider`).
  - Corps de tableaux denses et formulaires : `text-xs` (`12px` à 100 %, soit `10.8px` au zoom par défaut de 90 %) et `text-sm` (`14px`).
  - Titres de sections et modales : `text-base` (`16px`) à `text-lg` (`18px`), `font-semibold` ou `font-bold`.
  - Titres fluides (`client/tailwind.config.js`) : classes `responsive-*` basées sur `clamp()`.
- **Iconographie** :
  - Bibliothèque principale : `lucide-react` (utilisée dans la quasi-totalité des composants modernes, y compris `BarChart3` pour les boutons `Analyse` / `Synthèse`).
  - Bibliothèques secondaires présentes : `react-icons` (`md`), icônes vectorielles métier personnalisées (`CustomIcons.tsx`, `AlertNatureIcons.tsx`, `MsnBuddyIcon.tsx`), et feuille `@import 'material-icons/iconfont/material-icons.css'` *(identifiée comme poids mort de 1,81 Mo sans composant React consommateur)*.

---

## 4. Espacements, mise en page et cadrage au viewport

- **Gabarit de page épuré sur fond neutre (modèle de référence `Hunters.tsx`)** :
  1. Pas de grande `<Card>` blanche englobant toute la page (évite l'effet « boîte dans une boîte »).
  2. Ligne de titre et actions principales posées directement sur le fond `#f4f6f9` (ou fond sombre SuperAdmin).
  3. Bandeau autonome de recherche et filtres (`bg-white rounded-lg border border-slate-200/80 shadow-2xs p-3` ou `bg-card border-border`).
  4. Conteneur de tableau autonome directement en dessous (`bg-white rounded-lg border border-slate-200/80 shadow-2xs overflow-hidden`).
- **Conteneur `.page-frame-inner` (`pageFrame.css`)** : largeur maximale centrée `1400px` (`1600px` au-delà de `1920px`, `100%` en mode `.page-frame-wide` pour le Pilotage KPI).
- **Calage strict au viewport** :
  - En-tête fixe compact : `h-12` (`48px`) sur Web, `h-10` (`40px`) sur Desktop Electron.
  - Barre latérale : `w-60` (`240px`) ouverte, `w-16` (`64px`) repliée automatiquement entre `768px` et `1099px` avec extension au survol.
  - Modales d'aperçu photo : `w-fit max-w-[calc(100vw-2rem)] object-contain` pour épouser les proportions réelles de l'image sans bandes vides latérales.

---

## 5. Composants UI, boutons, formulaires, tableaux et tableaux de bord

### 5.1 Inventaire des composants (`client/src/components/ui/` - 67 fichiers)
- **46 primitives Radix / shadcn** : `Button`, `Dialog`, `AlertDialog`, `Drawer` (`vaul`), `Sheet`, `DropdownMenu`, `Select`, `Tabs`, `Table`, `Input`, `InputOTP`, `Form`, `Badge`, `Tooltip`, `Popover`, `Switch`, `Checkbox`, `Skeleton`, `Sonner`, etc.
- **21 composants métier SCODI** : `SenegalTricolorBar`, `InternationalPhoneInput`, `HunterQuickSearch`, `FileUpload`, `DateInput`, `DatePicker`, `IdBadge`, `NetworkStatusBanner`, `OfflineIndicator`, `OtaUpdatePrompt`, `PwaUpdatePrompt`, `PageLoader`, `ProgressBar`, `ResponsiveImage`, `ScrollableTabs`, `AppErrorDialog`, `SplashScreen`.

### 5.2 Boutons et actions d'en-tête
- **Anti-débordement** : libellés courts, `whitespace-nowrap`, `shrink-0` et conteneurs `flex-wrap` sur mobile.
- **Règle du bouton `Actualiser` unique** : présent une seule fois dans l'en-tête principal (`Header.tsx` ou barre du domaine), sans répétition à l'intérieur des onglets ou cartes.
- **Règle des cartes KPI (`Analyse` / `Synthèse`)** : sur les pages de gestion à tableau, les cartes KPI sont regroupées dans une modale dédiée ouverte par un bouton `Analyse` / `Synthèse` (icône `BarChart3`) placé juste à gauche du bouton d'action principal, avec chiffres et libellés strictement centrés (`flex flex-col items-center justify-center text-center`).

### 5.3 Formulaires et flux OTP
- Validation synchrone/asynchrone `react-hook-form` + `zod` ; saisie téléphonique normalisée UEMOA/internationale (`InternationalPhoneInput`) ; jauge de robustesse mot de passe (`PasswordStrengthMeter`).
- Composant OTP unifié à 6 cases individuelles (`CitesOtpVerificationView`) avec animations configurables par le SuperAdmin, secousse d'erreur, compte à rebours et sceau vert de validation.

### 5.4 Tableaux longs virtualisés
- Hook natif léger `useVirtualTableWindow.ts` (`rowHeight = 44`, `overscan = 10`, `ResizeObserver`, `requestAnimationFrame`) combiné à `table-fixed`, largeurs de colonnes verrouillées (`<colgroup>` ou `w-[...]`), `truncate` sur les cellules et `useDeferredValue` sur la recherche pour maintenir 60 fps constants.
- **Couverture actuelle** : **29 tableaux lourds** utilisent déjà ce standard ; **26+ tableaux secondaires ou journaux** restent encore en `<table>` classique non virtualisé (voir section 7).

### 5.5 Tableaux de bord et Cartographie SIG
- Graphiques `recharts` (barres, aires, anneaux, classements horizontaux) encapsulés dans des conteneurs responsives.
- Cartographie SIG (`MapComponent.tsx`, `SigWorkbenchBar.tsx`, `SupervisorMapCard.tsx`, `AmodiataireMapView.tsx`) : supporte le repli automatique sur la photo par défaut de l'espèce (`resolveSpeciesDefaultPhoto`) dans les popups, et sur **APK mobiles uniquement**, la hiérarchie visuelle Sonar (halo bleu discret pour le GPS agent, halo rouge pulsant pour les alertes actives, marqueurs statiques pour les autres couches).

---

## 6. Responsive design, UX Mobile Natif (APK) et Accessibilité

### 6.1 Points de rupture et Safe-Areas mobiles
- Breakpoints (`client/tailwind.config.js`) : `xs: 475px`, `sm: 640px`, `md: 768px` (bascule tiroir mobile / barre latérale), `lg: 1024px`, `1100px` (rail latéral compact), `xl: 1280px`, `2xl: 1536px`, `1920px` (écrans larges).
- Safe-areas iOS/Android (`viewport-fit=cover`, variables `--app-safe-top/bottom/left/right`) :
  - Toasts `sonner` sur mobile/APK positionnés à `bottom: calc(max(env(safe-area-inset-bottom, 0px), 12px) + 80px)` et `max-width: calc(100% - 32px)` au-dessus de la barre de navigation basse.
  - Listes mobiles principales encapsulées dans `CitesMobileScrollArea.tsx` (rebond élastique, halo d'extrémité et pastille de fin de liste).
  - Synchronisation dynamique de contraste `StatusBar` (`mobileStatusBar.ts`) et matrice haptique stricte (`haptics.ts`).

### 6.2 Audit d'accessibilité (WCAG / RGAA)
- **Points forts vérifiés** : attribut `lang="fr"` ; anneau de focus clavier visible (`outline: 2px solid #0b5d3f` sur `:focus-visible`) ; support de `prefers-reduced-motion: reduce`, `prefers-contrast: high` et d'un mode `Contraste élevé` dans `AppearanceDialog` ; verrouillage `inert` + `aria-hidden` de l'arrière-plan lorsque `SessionLockOverlay` est actif ; piège de focus natif Radix sur les modales ; 252 attributs `aria-label` recensés.
- **Lacunes vérifiées** :
  1. **Aucun lien d'évitement (« Aller au contenu principal »)** dans le TSX alors que la classe `.skip-link` existe déjà dans `responsive.css:396-410`.
  2. **`AccessibilityProvider.tsx` et `AccessibilityControls.tsx` sont orphelins** (jamais montés dans `App.tsx`).
  3. **Champs et boutons icônes sans `Label` ni `aria-label`** sur `AlerteLogin.tsx` (lignes 187 `alt` manquant, 238 bouton oeil mot de passe, 278 bouton licence sans `type="button"`), `ReboisementLogin.tsx` (ligne 212) et `SystemLogin.tsx` (champs reposant uniquement sur `placeholder`).
  4. **7 éléments `<div onClick=...>`** interactifs dépourvus de `role="button"` et `tabIndex={0}`, et faible couverture `aria-live` (6 occurrences).

---

## 7. Incohérences visuelles constatées et améliorations recommandées

| Réf. | Conflit ou incohérence vérifiée dans le code | Impact visuel / ergonomique | Amélioration justifiée (sans changer l'identité) |
|---|---|---|---|
| **DS-01** | **Double configuration Tailwind** : `tailwind.config.ts` (racine) vs `client/tailwind.config.js` (utilisé par le build Vite client, qui omet `colors.sidebar`, `fontFamily.sans` et `@tailwindcss/typography`). | Dérive entre tokens attendus par certains composants shadcn (`sidebar-*`) et classes réellement générées. | Fusionner les extensions dans une configuration unique partagée par le dev et le build client. |
| **DS-02** | **Sélecteurs orphelins du mode d'en-tête dans `appearance.css:21-55`** (`.header-ministry-line2`, `.header-center-pill`, etc. n'existent plus dans `Header.tsx`). | Le réglage « En-tête supérieur : Standard / Compact / Minimal » dans `AppearanceDialog` n'a plus d'effet visuel perceptible. | Brancher `data-ui-header` sur les classes réelles de `Header.tsx` (ou retirer l'option inactive du panneau Apparence). |
| **DS-03** | **Surcharge `!important` excessive dans `darkSuperAdmin.css:313`** : `.bg-red-600.text-white` est remappé en turquoise `#29a195` ! | Les badges rouges critiques d'alerte ou d'erreur deviennent turquoise en thème sombre SuperAdmin, inversant leur sémantique de danger. | Retirer `.bg-red-600` du remappage turquoise pour conserver une teinte rouge/corail sémantique (`#ef4444` / `#93000a`) sur les erreurs et alertes. |
| **DS-04** | **Surcharge globale `.card-title` dans `pageFrame.css:239-254`** (`clamp(1.3rem, 3vw, 2.15rem) !important; font-weight: 800 !important`) et mutation globale `html, body, #root { overflow: hidden }` (`pageFrame.css:17`). | Agrandit de façon disproportionnée certains sous-titres de cartes et peut bloquer le défilement après retour sur une page publique hors `MainLayout`. | Scoper strictement `overflow: hidden` au conteneur `.main-layout-shell` et supprimer le `!important` sur `.card-title`. |
| **DS-05** | **`responsive.css:436`** applique `color-scheme: dark` sous `@media (prefers-color-scheme: dark)` même sur les domaines en thème clair forcé. | Barres de défilement et contrôles natifs sombres sur fond blanc lorsque l'OS de l'utilisateur est en mode sombre. | Piloter `color-scheme` exclusivement via l'attribut `data-ui-mode="dark"` / `.dark-superadmin`. |
| **DS-06** | **Écarts résiduels aux règles d'ergonomie internes** : 3 appels `alert()`/`confirm()` natifs, 6 tirets longs (`U+2014` / `U+2013`), 4 esperluettes (symbole esperluette au lieu de « et »), 3 boutons `Actualiser` dupliqués dans les sous-onglets Partenaires API, et menu compte non unifié entre `Header.tsx`, `AmodiataireNavBar.tsx` et `ReforestLayout.tsx`. | Petites ruptures d'homogénéité entre modules historiques et modules récents. | Aligner ces derniers écrans sur le modèle `Hunters.tsx` / `AmodiataireNavBar.tsx` et virtualiser les 26 tableaux restants (en priorité `SecurityEventsJournal`, `ApkHistoryPage`, `ApkDiagnosticsTab` et `PartnerApiAccountsTab`). |
| **DS-07** | **Titres d'onglet navigateur hétérogènes** : `"SCoDiPP"` dans `ReboisementLogin.tsx:93`, `"SCoDi"` dans `SystemLogin.tsx:48`, `"SCODI"` dans `Sidebar.tsx:1906`, `"SYSCoDi"` sur le portail. | Image de marque fragmentée dans les onglets navigateur. | Harmoniser la graphie officielle `SYSCoDi` sur tous les `document.title`. |
