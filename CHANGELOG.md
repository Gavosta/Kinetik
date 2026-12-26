# Journal des modifications (Changelog)

Toutes les versions et modifications notables de **Kinetik** sont documentées dans ce fichier.

## [1.7.23] - 2026-12-26

### Modifications
- **Connexion Google Android fiabilisée** : bascule automatique vers le mode alternatif Android (`GetGoogleIdOption`) en cas d'erreur `[16]` et affichage du détail exact de l'erreur.
- **Nettoyage du dépôt** : suppression de captures et images inutilisées de `public/assets/aistudio/` (plus de 20 Mo libérés).

## [1.7.10] - 2026-12-24

### Ajouts
- **Bouton ON / OFF pour le repos automatique** : dans la séance active, un interrupteur permet d'activer ou de désactiver le chronomètre de repos (choix mémorisé automatiquement).

## [1.7.9] - 2026-12-24

### Ajouts & modifications
- **Podomètre dans Cardio** : nouvel espace dédié pour saisir le **nombre de pas**, la **durée (minutes)** et la **date**, avec calcul automatique de la distance et des calories brûlées (modifiables manuellement).
- **Historique podomètre dédié** : gestion séparée avec options **Sélectionner** (suppression multiple avec confirmation), **Modifier** et **Supprimer**.
- **Cumul journalier & 7 jours** : les **calories brûlées**, la **distance** et le **temps** du podomètre sont ajoutés automatiquement aux totaux du jour, aux indicateurs 7 jours et au graphique de l'onglet Cardio, au Tableau de bord et au détail du calendrier.

## [1.7.8] - 2026-12-24

### Ajouts & modifications
- **Synchro cardio en temps réel persistante** : maintien automatique de la connexion Bluetooth avec reconnexion auto en cas de coupure et maintien de l'écran actif (Wake Lock) pendant la séance.
- **Tableau en direct complet** : affichage temps réel des minutes/durée, de la date du jour, des calories, de la distance, du type de cardio, de la résistance/inclinaison et de la **zone d'endurance** (Zones 1 à 5 calculées via FC, MET, puissance, vitesse ou résistance).
- **Enregistrement enrichi** : sauvegarde automatique du niveau d'endurance, de la vitesse/puissance moyenne, de la résistance et du nom de la machine dans l'historique cardio et le détail du calendrier.

## [1.7.7] - 2026-12-24

### Ajouts
- **Bluetooth machines cardio** : recherche filtrée dans l'onglet **Cardio** détectant uniquement les machines d'entraînement et capteurs cardio compatibles (services `FTMS 0x1826`, `RSC 0x1814`, `CSC 0x1816`, `CPS 0x1818`, `HRS 0x180D` et marques connues : vélo stationnaire, tapis roulant, rameur, elliptique).
- **Données en direct & pré-remplissage automatique** : vitesse, distance, fréquence cardiaque moyenne, puissance/cadence, inclinaison, calories et temps écoulé sont lus en temps réel et reportés automatiquement dans la séance.

## [1.7.6] - 2026-12-24

### Modifications
- **Correctif pesées Bluetooth en double** : une seule pesée est désormais enregistrée tant que vous restez sur la balance (les notifications continues en direct ne créent plus de points répétés sur la courbe ; anti-doublon de 60 s pour un même poids).
- **Navigation épurée** : l'onglet **Paramètres** affiche uniquement l'icône d'engrenage sur ordinateur et mobile.

## [1.7.5] - 2026-12-24

### Modifications
- **Règle de streak hebdomadaire** : une semaine compte désormais dans le streak uniquement si au moins **3 séances d'entraînement** ont été effectuées en 7 jours (reflété dans le résumé hebdomadaire et les flammes du calendrier).

## [1.7.4] - 2026-12-24

### Ajouts & modifications
- **Calendrier interactif & détail de journée** : chaque date est désormais cliquable pour ouvrir un pop-up détaillé affichant les séances de musculation, les exercices et séries réalisés, le cardio et les pesées du jour.
- **Indicateur des jours sans entraînement** : les jours passés du mois sans séance (musculation ni cardio) sont entourés d'un cercle rouge.
- **Balance épurée** : masquage du sélecteur `kg / lbs` en doublon dans l'onglet **Balance** (centralisé dans **Paramètres**).

## [1.7.3] - 2026-12-24

### Ajouts & modifications
- **Nouvel onglet Paramètres** : regroupe le choix d'unité (**kg / lbs**), la **synchronisation Google Drive** (retirée de la barre supérieure pour l'épurer) et la **recherche manuelle de mises à jour** (PWA & dernière release APK Android sur GitHub).
- **Synchronisation Bluetooth améliorée** : écoute de tous les canaux de données de la balance (en ignorant les services génériques comme *Service Changed* / batterie), signal d'activation `0xFFF2` (QN-Scale / Renpho) et prise en charge de formats supplémentaires.
- **Historique des pesées** : bouton **Ajouter** intégré directement dans la carte d'historique (en complément de la sélection et suppression multiple).

## [1.7.2] - 2026-12-24

### Ajouts & modifications
- **Workflow GitHub Release & APK corrigé** : suppression de `cache: npm` (qui faisait échouer l'étape *Setup Node.js* sans `package-lock.json`) et installation compatible `--legacy-peer-deps`.
- **Versioning automatique** : à chaque mise à jour poussée sur `main`, une nouvelle version `vX.Y.Z` (avec `versionName`/`versionCode` Android synchronisés) et son fichier `Kinetik-vX.Y.Z.apk` sont publiés automatiquement dans GitHub Releases.
- **Images d'exercices externes (CDN)** : connexion au dépôt `Gavosta/kinetik-assets` via jsDelivr (720 photos `.jpg` chargées à la demande et mises en cache hors ligne) et suppression des 12 `.jpg` inutilisés de `public/assets/muscles/`.
- **Balance Bluetooth (filtrage & reconnexion)** : la fenêtre d'appairage affiche uniquement les balances connectées (services `0x181D` / `0x181B` / `0xFFF0` / `0xFFE0` / `0xFFB0` et marques connues), avec reconnexion automatique en cas de déconnexion GATT, détection de mise en veille et messages d'erreur clairs en français.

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
