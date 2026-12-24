# Journal des modifications (Changelog)

Toutes les versions et modifications notables de **KineForm** sont documentées dans ce fichier.

## [1.3.0] - 2026-12-24

### Ajouts
- **Bibliothèque Mollets complète** : nouvelle catégorie musculaire **Mollets** avec son icône anatomique et 64 exercices extraits dont 63 illustrations nettoyées (et repli propre pour *Tibialis anterior*).

### Modifications
- Nettoyage de l'application : suppression des 77 captures temporaires importées après extraction des exercices.
- La bibliothèque atteint désormais 712 exercices.

## [1.2.0] - 2026-12-24

### Ajouts
- **Bibliothèque Hanches & fessiers complète** : ajout de 70 exercices extraits avec 68 illustrations nettoyées (et repli propre pour *Hanging Knee Circle Raise* et *Dumbbell Staggered Stance Romanian*).
- **Synchronisation Google Drive uniquement** : bouton **Drive** dans l'en-tête pour sauvegarder, restaurer et supprimer `KineForm/kineform-sync.json` dans votre Google Drive, sans aucune autre base de données externe.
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
