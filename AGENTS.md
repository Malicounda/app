---
description: Règles permanentes d'ergonomie UI/UX pour SCODI (textes des boutons et calage strict au viewport).
---

# Standards UI/UX SCODI (Obligatoires pour tout développement)

1. **Aucun débordement de texte sur les boutons** :
   - Les libellés de boutons doivent toujours être concis, lisibles et ne jamais déborder de leur conteneur ni provoquer de cassure disgracieuse (utiliser des libellés courts, `whitespace-nowrap`, `shrink-0` ou un conteneur `flex-wrap` adapté).
2. **Contenu strictement calé au viewport** :
   - Chaque page, modale, bannière, popup et panneau doit rester intégralement calé dans la largeur et la hauteur du viewport (Web, Desktop Electron et Mobile APK — utiliser `max-w-full` / `max-w-[calc(100vw-...)]`, `min-w-0`, `overflow-x-hidden` ou `overflow-auto` interne ciblé, et respecter les `safe-area-inset` mobiles) afin qu'aucun élément ne dépasse jamais hors écran.
3. **Aucune boîte de dialogue native du navigateur** :
   - Ne jamais utiliser `window.confirm()`, `window.alert()` ou `window.prompt()` dans l'application (qui affichent des popups système du type « syscodi.org indique... »). Utiliser systématiquement une boîte de dialogue de confirmation / d'alerte dédiée de l'application (`Dialog` / `AlertDialog` stylée SCODI, calée au viewport avec boutons concis `Annuler` / action explicite).
4. **Photos par défaut des espèces & cadres d'aperçu adaptés** :
   - Partout où des prélèvements ou déclarations d'espèces sont affichés (Carte, Carnet de chasse, Tableau des prélèvements, Portail), toujours prendre en charge la photo par défaut de l'espèce issue de la table `especes` (`resolveSpeciesDefaultPhoto` / `especes.photo_data`) lorsqu'aucune photo caméra personnalisée n'a été prise.
   - Les modales d'aperçu photo doivent s'adapter strictement aux proportions de la photo (`w-fit`, `max-w-[calc(100vw-2rem)]`, `object-contain`) sans grandes bandes vides latérales.
