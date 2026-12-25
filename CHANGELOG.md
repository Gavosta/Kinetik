# Journal des modifications (Changelog)

Toutes les versions et modifications notables de **Kinetik** sont documentées dans ce fichier.

## [1.7.1] - 2026-12-24

### Modifications
- **Correctif Bluetooth (Permissions-Policy)** : détection propre du blocage `bluetooth` dans les fenêtres intégrées/aperçus, message d'aide en français et bouton **Ouvrir dans Chrome** pour accéder au Bluetooth natif (en plus de l'application installée / APK Android et de l'import CSV).

## [1.7.0] - 2026-12-24

### Ajouts
- **Sélection et suppression multiple ciblées** : mode *Sélectionner* avec tout sélectionner/désélectionner et confirmation intégrée, ajouté uniquement pour :
  - les **photos du corps** (onglet **Photos**, avec nettoyage IndexedDB),
  - les **poids de la balance** (onglet **Balance** — *Historique des pesées*),
  - les **répétitions / séries enregistrées** (modale **Records personnels**, détail d’exercice et séance active, avec recalcul automatique du volume).

### Modifications
- **Photos & ressources ultra-légères** : compression des 828 illustrations d’exercices (**18 Mo → 8,3 Mo**, 19 PNG convertis en JPG progressif sans perte de fichier), des 12 icônes musculaires (**782 Ko → 92 Ko**) et suppression de **19 Mo** de médias temporaires inutilisés (`public/` passé de **~38 Mo à 8,4 Mo**, soit **-78 %**).
- **Compression des nouvelles photos** : abaissée par défaut à 1080 px / qualité 74 % (photos du corps) et 720 px / 78 % (exercices personnalisés).
- **Performances & bundle** : chargement différé des onglets et modales secondaires, découpage des dépendances (`react`, `recharts`, `firebase`, `lucide-react`), affichage progressif par lots de 48 exercices et cache hors ligne PWA porté à 900 médias.
- **Visuel & fluidité** : transitions douces entre onglets, fondu à l’affichage des illustrations, ombres légères harmonisées sur les cartes et anneaux de focus accessibles.

## [1.6.0] - 2026-12-24

### Ajouts
- **Résumé hebdomadaire** : flamme de série (semaines consécutives), nombre d'entraînements, durée, volume, badges d'évolution vs la semaine précédente et vue détaillée (*Voir plus*).
- **Calendrier mensuel avec streak** : navigation mois par mois, indicateurs *Streak (semaine)* et *entraînements*, jours d'entraînement cliquables et rail vertical des séries hebdomadaires.
- **Radar musculaire « Ce mois-ci »** : graphique polygonal à 11 axes avec les icônes anatomiques extraites et vue *Voir où se concentrer davantage* (incluant la catégorie **Cou**).
- **Records personnels** : meilleurs poids et répétitions calculés automatiquement à partir de vos séances, avec miniatures d'exercices et courbe de progression au clic.

## [1.5.5] - 2026-12-24

### Modifications
- **Renommage complet en Kinetik** : remplacement de *KineForm* par *Kinetik* dans l'interface, les métadonnées HTML/PWA, la configuration Android (`com.kinetik.app`), le workflow GitHub APK (`Kinetik-vX.Y.Z.apk`), le stockage local (avec migration automatique) et Google Drive (`Kinetik/kinetik-sync.json`).

## [1.5.4] - 2026-12-24

### Modifications
- **Onglet Exercices épuré** : suppression du bandeau supérieur (titre *Exercices*, texte de comptage et bouton *Importer une photo*).

## [1.5.3] - 2026-12-24

### Modifications
- **Tableau épuré** : masquage du bandeau *Suivi photographique avant / après* dans l'onglet **Tableau**.

## [1.5.2] - 2026-12-24

### Modifications
- **Balance connectée épurée** : masquage de la liste des balances compatibles (Weight Watchers, Renpho, Beurer, Xiaomi et codes GATT) dans l'onglet **Balance**.

## [1.5.1] - 2026-12-24

### Modifications
- **Tableau épuré** : suppression du bandeau supérieur (date, titre « Votre suivi entraînement & forme », boutons *Balance* et *Démarrer une séance*) et de la section *Bibliothèque Pectoraux (vos captures)* dans l'onglet **Tableau**.

## [1.5.0] - 2026-12-24

### Ajouts
- **Bibliothèque Cou complète** : nouvelle catégorie musculaire **Cou** avec son icône anatomique extraite et 62 exercices uniques accompagnés de 60 illustrations nettoyées (et repli propre pour *Sternocleidomastoid* et *Head Full Rotation fPOV*).

### Modifications
- Fusion de 2 doublons stricts (illustrations identiques) présents dans les captures importées.
- Nettoyage de l'application : suppression des 79 captures temporaires importées après extraction des exercices.
- La bibliothèque atteint désormais 834 exercices.

## [1.4.0] - 2026-12-24

### Ajouts
- **Bibliothèque Avant-bras complète** : nouvelle catégorie musculaire **Avant-bras** avec son icône anatomique extraite et 60 exercices uniques accompagnés de 60 illustrations nettoyées.

### Modifications
- Fusion de 6 doublons stricts (illustrations identiques) présents dans les captures importées.
- Nettoyage de l'application : suppression des 80 captures temporaires importées après extraction des exercices.
- La bibliothèque atteint désormais 772 exercices.

## [1.3.0] - 2026-12-24

### Ajouts
- **Bibliothèque Mollets complète** : nouvelle catégorie musculaire **Mollets** avec son icône anatomique et 64 exercices extraits dont 63 illustrations nettoyées (et repli propre pour *Tibialis anterior*).

### Modifications
- Nettoyage de l'application : suppression des 77 captures temporaires importées après extraction des exercices.
- La bibliothèque atteint désormais 712 exercices.

## [1.2.0] - 2026-12-24

### Ajouts
- **Bibliothèque Hanches & fessiers complète** : ajout de 70 exercices extraits avec 68 illustrations nettoyées (et repli propre pour *Hanging Knee Circle Raise* et *Dumbbell Staggered Stance Romanian*).
- **Synchronisation Google Drive uniquement** : bouton **Drive** dans l'en-tête pour sauvegarder, restaurer et supprimer `Kinetik/kinetik-sync.json` dans votre Google Drive, sans aucune autre base de données externe.
- **Installation et mises à jour automatiques (PWA)** : manifeste web, icônes mobiles, bouton **Installer** dans l'en-tête (avec guide iOS Safari), mode hors ligne et mise à jour automatique en arrière-plan.
- **Système de releases & APK Android** : versionnage automatique, historique des nouveautés dans l'application, configuration Capacitor et workflow GitHub Actions générant une release GitHub avec l'APK Android et l'extrait des modifications à chaque version.

### Modifications
- Nettoyage de l'application : suppression des 81 captures temporaires importées après extraction des exercices.
- Ajustement de la barre supérieure sur mobile pour intégrer les actions **Installer** et **Drive** sans surcharge.
- Mise en cache hors ligne optimisée (`workbox`) pour un premier chargement rapide et la mise en cache progressive des illustrations d'exercices.
- Espace réservé en haut de l'écran (`safe-area-inset-top` + `StatusBar` Android) pour laisser l'heure, l'opérateur mobile et la batterie toujours lisibles.

## [1.1.0] - 2026-12-20

### Modifications
- Migration complète du projet GitHub vers l'environnement Vite 8 + React 19 + TypeScript.
- Nettoyage des fichiers de verrouillage conflictuels et ajout du modèle `.env.example`.

## [1.0.0] - 2026-12-15

### Ajouts
- Tableau de bord d'entraînement, suivi musculation et cardio, balance connectée Bluetooth (Renpho / Weight Watchers), album photo avant/après et bibliothèque d'exercices initiale (Pectoraux, Biceps, Triceps, Dos, Épaules, Abdos, Quadriceps).
