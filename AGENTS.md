---
description: Règles permanentes d'ergonomie UI/UX pour SCODI (textes des boutons et calage strict au viewport).
---

# Standards UI/UX SCODI (Obligatoires pour tout développement)

1. **Aucun débordement de texte sur les boutons** :
   - Les libellés de boutons doivent toujours être concis, lisibles et ne jamais déborder de leur conteneur ni provoquer de cassure disgracieuse (utiliser des libellés courts, `whitespace-nowrap`, `shrink-0` ou un conteneur `flex-wrap` adapté).
2. **Contenu strictement calé au viewport** :
   - Chaque page, modale, bannière, popup et panneau doit rester intégralement calé dans la largeur et la hauteur du viewport (Web, Desktop Electron et Mobile APK - utiliser `max-w-full` / `max-w-[calc(100vw-...)]`, `min-w-0`, `overflow-x-hidden` ou `overflow-auto` interne ciblé, et respecter les `safe-area-inset` mobiles) afin qu'aucun élément ne dépasse jamais hors écran.
3. **Aucune boîte de dialogue native du navigateur** :
   - Ne jamais utiliser `window.confirm()`, `window.alert()` ou `window.prompt()` dans l'application (qui affichent des popups système du type « syscodi.org indique... »). Utiliser systématiquement une boîte de dialogue de confirmation / d'alerte dédiée de l'application (`Dialog` / `AlertDialog` stylée SCODI, calée au viewport avec boutons concis `Annuler` / action explicite).
4. **Photos par défaut des espèces & cadres d'aperçu adaptés** :
   - Partout où des prélèvements ou déclarations d'espèces sont affichés (Carte, Carnet de chasse, Tableau des prélèvements, Portail), toujours prendre en charge la photo par défaut de l'espèce issue de la table `especes` (`resolveSpeciesDefaultPhoto` / `especes.photo_data`) lorsqu'aucune photo caméra personnalisée n'a été prise.
   - Les modales d'aperçu photo doivent s'adapter strictement aux proportions de la photo (`w-fit`, `max-w-[calc(100vw-2rem)]`, `object-contain`) sans grandes bandes vides latérales.
5. **Rigueur absolue, zéro régression et avertissement avant toute modification critique** :
   - Avant toute modification touchant un mécanisme critique (stockage média S3/BYTEA/uploads, cache hors-ligne IndexedDB, authentification, rôles/permissions, carnet Chasseur/Guide, routes API partagées ou schéma DB), toujours auditer l'ensemble des écrans et rôles impactés (Web, Desktop, APK Chasse et APK Alerte) et **avertir explicitement l'utilisateur de l'impact et du plan avant d'appliquer**.
   - Ne jamais remplacer un comportement qui fonctionne déjà par un changement non vérifié ; vérifier systématiquement par `preflight --full` (TypeScript + Jest + build) et ne jamais introduire de régression sur les corrections déjà validées.
6. **Zéro sur-ingénierie, zéro code fantôme et préservation de l'existant validé** :
   - Chaque ajout ou réorganisation doit réutiliser les routes API, composants et mécanismes existants sans créer de code dupliqué, mort ou fantôme, ni sur-ingénierer des abstractions inutiles.
   - Toutes les étapes précédemment validées doivent rester strictement intactes et opérationnelles après chaque nouvelle évolution.
7. **Aucun tiret long (`—` ou `–`) : utiliser exclusivement le tiret court `-`** :
   - Ne jamais utiliser de tiret cadratin (`—`) ni de tiret demi-cadratin (`–`) dans l'interface, les libellés, les messages d'erreur/toast, les PDF, les e-mails, les descriptions ou la documentation du projet. Utiliser systématiquement le tiret simple `-` quelle que soit la nature du texte.
8. **Compression d'images systématique (moteur WebP prioritaire & normalisation PNG pour PDF serveur)** :
   - Tout téléversement d'image destiné à l'interface Web / Desktop / Mobile APK (photos de profil, photos de spécimens, pièces justificatives, pièces d'identité KYC, logos d'interface hors SVG vectoriel, captures terrain) doit systématiquement passer par le moteur de compression WebP partagé (`compressImageFileToDataUrlWebp` dans `shared/imageCompression.ts`) afin de réduire le poids en base/S3 et d'accélérer les chargements mobiles.
   - Exception stricte pour les images intégrées dans un PDF généré côté serveur Node.js (`jsPDF` dans `citesOfficialPdfServer.ts` : logos PDF, filigrane, signatures et cachets officiels Cases 13 & 14) : ne jamais stocker ces visuels en WebP (non supporté nativement par `jsPDF` en Node.js), mais toujours les redimensionner et les normaliser en PNG compact (ou JPEG 0.85 si trop volumineux, max 360 à 520 px) afin de garantir un rendu 100% identique entre navigateur et scan QR serveur.
