---
name: scodi-ui-layout-and-geo-standards
description: >-
  Architectural standards and anti-regression guardrails for SCODI covering
  full-height scrollable tables across all roles, viewport-safe modals and
  mobile bottom-sheets (z-index, safe-area, APK native rules), sharp active
  tabs, and 100% DB-driven dynamic administrative divisions (no hardcoded
  pgEnum region or static country lists). Use this skill whenever creating or
  editing table pages, Dialog/AlertDialog modals, mobile bottom-sheets,
  geographic/region/department selectors, or shared/server geo logic on SCODI.
---

# SCODI - Standards Tableaux Plein Cadre, Modales Multi-Écrans et Découpage Administratif Dynamique

Ce skill regroupe les garde-fous techniques validés en production afin d'éviter toute régression sur les tableaux, les modales (Web, Desktop Electron, APK Android/iOS) et le découpage administratif.

---

## 1. Tableaux de gestion plein cadre vertical (tous comptes et rôles)

Toutes les pages de gestion à tableau principal doivent s'allonger jusqu'au rebord inférieur de l'écran (alignées avec la barre latérale) avec défilement interne exclusivement dans le corps du tableau, tout en restant sûres sur petits écrans et mobiles.

### Procédure obligatoire pour toute nouvelle page à tableau
1. **Enregistrer la route** dans `isFullHeightTableRoute` de `client/src/components/layout/MainLayout.tsx` (en conservant `.page-frame-container.page-frame-fullheight > .page-frame-inner` afin de préserver les thèmes SuperAdmin, le mode sombre/clair et la densité `appearance.css`).
2. **Utiliser les classes partagées** de `client/src/styles/pageFrame.css` (pilotées par `@media (min-width: 768px) and (min-height: 540px)` et réinitialisées en `@media print`) :
   - Conteneur racine de la page : `scodi-table-page` (ou `<ResponsivePage fullHeight>`).
   - Barres fixes (en-tête, recherche, filtres, onglets, pied de tableau `Total : X`) : toujours `shrink-0`.
   - Conteneur de la carte tableau : `scodi-table-card`.
   - Zone scrollable interne du tableau : `scodi-table-scroll` (jamais de hauteur rigide `max-h-[540px]` ou `max-h-[max(260px,calc(100dvh-330px))]`).
   - En-tête de tableau : `sticky top-0 z-10`.
   - Virtualisation : `useVirtualTableWindow` (`client/src/hooks/useVirtualTableWindow.ts`) + `table-fixed` + `<colgroup>` (la hauteur visible s'ajuste automatiquement via `ResizeObserver`).
3. **Pages à onglets mixtes (tableaux + formulaires)** :
   - Sur `<Tabs>` : `scodi-table-tabs`.
   - Sur un `<TabsContent>` contenant un tableau plein cadre : `scodi-table-tab-panel` (s'applique uniquement sur `[data-state="active"]`, avec `[hidden] { display: none !important; }` pour ne jamais démasquer un onglet inactif Radix).
   - Sur un `<TabsContent>` contenant un formulaire ou des cartes longues : `scodi-table-tab-scroll` (défilement vertical fluide à l'intérieur du cadre).
4. **Ne jamais écraser sur mobile ou fenêtre basse** :
   - En dessous de `768px` de large ou `540px` de haut, le media query se désactive automatiquement, `<main>` reprend son défilement vertical normal (avec `--app-safe-bottom` APK) et `.scodi-table-scroll` garantit un minimum confortable (`max(280px, calc(100dvh - 260px))`).
   - Ne jamais modifier les espaces mobiles `chromeless` (Chasseur / Guide) ni le wrapper dédié Amodiataire.

---

## 2. Modales (`Dialog` / `AlertDialog`) et fiches Bottom-Sheet mobiles

### Pièges strictement interdits
1. **Jamais de `z-[1000]` (ou tout `z-*` inférieur à `10001`) sur `DialogContent`** :
   - Dans `client/src/components/ui/dialog.tsx`, `DialogOverlay` est à `z-[10000]` et `DialogContent` est à `z-[10010]`.
   - Passer `z-[1000]` dans `className` rétrograde le contenu sous le voile via `tailwind-merge` et rend le bouton `Fermer` totalement incliquable.
   - Laisser toujours le `z-[10010]` par défaut (ou utiliser `z-[10060]` uniquement pour une confirmation imbriquée au-dessus d'une visionneuse).
2. **Jamais de `modal={false}` combiné à `onInteractOutside={(e) => e.preventDefault()}`** sur une modale standard.
3. **Ouverture d'une modale depuis un `DropdownMenuItem`** :
   - Différer l'ouverture d'une frame (`requestAnimationFrame(() => setOpen(true))`) afin d'éviter tout conflit Radix `pointer-events: none` lors de la fermeture simultanée du menu.

### Gabarit proportionné multi-écrans pour toute modale centrée
```tsx
<DialogContent className="w-[calc(100vw-1.5rem)] max-w-md max-h-[min(88dvh,calc(100dvh-2rem))] flex flex-col p-0 gap-0 overflow-hidden rounded-2xl">
  <DialogHeader className="shrink-0 px-5 py-4 border-b border-slate-200 bg-slate-50/80 text-left pr-5">
    ...
  </DialogHeader>
  <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
    ...
  </div>
  <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex justify-end gap-2">
    <Button type="button" variant="outline" size="sm" className="whitespace-nowrap shrink-0" onClick={onClose}>
      Fermer
    </Button>
  </div>
</DialogContent>
```

### Fiches Bottom-Sheet mobiles (règle obligatoire sur APK Android/iOS)
- Dans `client/src/index.css`, la protection APK recentre les modales standards avec `top: calc(50% + ...) !important`.
- **Toute fiche ancrée en bas sur mobile** (`bottom-0 top-auto translate-y-0`, par exemple l'aperçu de prélèvement du Carnet dans `client/src/pages/Activites chasse/HuntingActivities.tsx`) DOIT impérativement :
  1. Porter l'attribut `data-scodi-bottom-sheet="true"` sur `<DialogContent>` (qui l'exclut de la règle `top: 50% !important` et active l'ancrage `bottom: 0; top: auto; max-height: calc(100dvh - safe-top - 8px)` sous `640px`).
  2. Appliquer un padding bas `safe-area` sur son pied de page fixe :
     `style={{ paddingBottom: 'max(0.625rem, var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)))' }}`
     afin que les boutons de navigation (`Précédent`, `Suivant`, `Fermer`) ne passent jamais sous la barre de navigation Android.

---

## 3. Découpage administratif 100 % dynamique (zéro `pgEnum region` en dur)

SCODI est conçu pour fonctionner sur tout découpage administratif (Sénégal ou autre pays) sans recompiler le code.

### Règles strictes
1. **Aucun enum ou tableau statique de régions/départements** :
   - Ne jamais réintroduire `pgEnum('region', ...)` ni `regionDisplayNames` dans `shared/schema.ts`.
   - Ne jamais coder en dur des listes de `<SelectItem value="dakar">` / `<option value="THIES">` ni des tableaux `REGIONS` / `DEPARTMENTS_BY_REGION` dans `server/` ou `client/`.
2. **Source unique de vérité : les tables référentielles PostgreSQL** :
   - `regions`, `departements` (liée par `region_id` / `code_region`), `arrondissements`, `communes`, `localites`.
   - Types et helpers de normalisation partagés : `shared/adminDivisions.ts` (`slugifyAdminDivision`, `normalizeAdminDivisionKey`, `groupDepartmentsByRegion`).
3. **Côté Serveur** :
   - Lire les divisions via `server/lib/adminDivisionsService.ts` (`getAdminDivisions()`, `getCachedAdminDivisionsSync()`, préchargé au démarrage dans `server/index.ts`).
   - **Repli spatial PostGIS obligatoire** : après un import Shapefile, `departements.region_id` et `code_region` peuvent être `NULL` ; toujours résoudre la région parente via `ST_Intersects(ST_PointOnSurface(ST_MakeValid(d.geom)), ST_Transform(ST_MakeValid(r.geom), ST_SRID(d.geom)))` lorsque `region_id IS NULL`.
   - **Normalisation souple obligatoire** : retirer tout préfixe `Secteur ` et unifier tirets, underscores et espaces (`saint-louis` == `SAINT LOUIS`, `nioro-du-rip` == `Nioro du rip`) côté serveur (`statuses.controller.ts`) et client (`normalizeAdminDivisionKey`).
   - Route référentielle légère (sans géométries PostGIS) : `GET /api/admin-divisions` (`server/routes/regions.routes.ts`).
   - Toute création, modification, suppression ou import SIG de région/département doit appeler `invalidateGeoLayersCache()` (qui invalide aussi `invalidateAdminDivisionsCache()`).
   - `server/lib/agentSyncUtils.ts` consomme uniquement le cache dynamique et accepte toute nouvelle division normalisée sans jamais rejeter un territoire absent d'une liste fixe.
4. **Côté Client (Web, Desktop, APK)** :
   - Utiliser exclusivement le hook `useAdminDivisions()` (`client/src/hooks/useAdminDivisions.ts`) qui interroge `GET /api/admin-divisions` et maintient un cache hors-ligne `localStorage` (`scodi_admin_divisions_cache_v2`, en rejetant tout cache partiel sans `departmentsByRegion`).
   - Pour filtrer les départements de la région d'un agent connecté, utiliser `getDepartmentsForRegion(user.region)` au lieu d'un accès direct par clé brute.
   - Pour les helpers hors composant React, utiliser `getAdminDivisionsSnapshot()` (toujours couplé à un appel `useAdminDivisions()` dans le composant parent pour la réactivité).

---

## 4. Discrétion absolue des messages utilisateurs et publics (zéro fuite de rôles internes)

1. **Ne jamais mentionner de rôles techniques internes ni de menus d'administration** dans tout texte, modale, toast, e-mail, page publique ou réponse API destiné aux utilisateurs finaux (Chasseurs, Guides, Agents, Amodiataires, Superviseurs ou visiteurs non authentifiés) :
   - **Termes strictement interdits côté utilisateur** : `SuperAdmin`, `Super-Administrateur`, `super-admin`, `Admin système`, noms de pages internes (`Changement Profil`, `Suivi Chasseurs`, `Database Explorer`, etc.), noms de tables/colonnes ou détails techniques serveur.
   - **Formulation obligatoire** : utiliser systématiquement **`le support technique`** (ou **`le service compétent`** / **`l'administration`** lorsqu'un cadre réglementaire est évoqué).
2. **Modales mobiles compactes, alignées à gauche et strictement dans le conteneur** :
   - Sur toutes les modales centrées (notamment sur APK mobile), toujours appliquer le gabarit 3 zones (`w-[calc(100vw-2rem)] max-w-md max-h-[min(82dvh,calc(100dvh-2rem))] flex flex-col p-0 gap-0 overflow-hidden rounded-2xl`) avec :
     - En-tête fixe `text-left pr-10` (ne jamais centrer de longs paragraphes ni toucher le bouton fermer rouge) ;
     - Corps `flex-1 min-h-0 overflow-y-auto px-4 py-3 text-left overscroll-contain` avec des textes courts et lisibles ;
     - Pied fixe `shrink-0 px-4 py-3 border-t flex flex-row justify-end gap-2` afin qu'aucun champ ni bouton ne soit jamais écrasé ou coupé hors écran.

---

## 5. Contrôles de non-régression avant commit

Avant tout commit touchant des tableaux, modales ou divisions géographiques, vérifier dans PowerShell :

```powershell
# 1. Aucun DialogContent avec z-[1000] (piège sous DialogOverlay z-[10000])
Get-ChildItem -Path "client/src" -Recurse -Filter "*.tsx" | Select-String -Pattern "DialogContent[^>]*z-\[1000\]"

# 2. Aucun pgEnum region réintroduit dans shared/schema.ts
Select-String -Path "shared/schema.ts" -Pattern "pgEnum\(['""]region['""]"

# 3. Aucune mention de SuperAdmin / Super-Administrateur dans les écrans publics ou profils Chasseur/Guide
Select-String -Path "client/src/pages/Login.tsx","client/src/pages/AccountDeletionPublicPage.tsx","client/src/components/profile/DeleteMyAccountSection.tsx" -Pattern "Super-Administrateur|SuperAdmin"

# 4. Validation complète (toujours lettre de lecteur C:\ en majuscule sur Windows pour Vitest)
node .agents/skills/scodi-cicd-deploy/scripts/preflight.mjs --repo "C:\Users\HP\Desktop\Scodi" --full
```
