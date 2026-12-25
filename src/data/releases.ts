export interface ReleaseNote {
  version: string;
  date: string;
  title: string;
  added: string[];
  changed: string[];
}

export const RELEASES: ReleaseNote[] = [
  {
    version: '1.7.1',
    date: '2026-12-24',
    title: 'Correctif Bluetooth en fenêtre intégrée',
    added: [],
    changed: [
      'Détection automatique du blocage Bluetooth par la politique de permissions du navigateur (aperçu intégré) avec message clair en français et bouton « Ouvrir dans Chrome » pour appairer la balance directement.',
      'Suppression de la capture temporaire importée.',
    ],
  },
  {
    version: '1.7.0',
    date: '2026-12-24',
    title: 'Optimisation globale, visuel affiné & suppression par sélection',
    added: [
      'Option « Sélectionner » et suppression multiple avec confirmation uniquement pour les photos du corps (album Photos), les poids de la balance (Historique des pesées) et les répétitions/séries enregistrées (Records personnels, fiche exercice et séance active).',
    ],
    changed: [
      'Compression optimisée des 828 illustrations d’exercices (18 Mo → 8,3 Mo) et des 12 icônes musculaires (782 Ko → 92 Ko), avec conversion des 19 PNG en JPG progressif et migration automatique des chemins locaux.',
      'Suppression de 19 Mo de captures et vidéo temporaires inutilisées (dossier public réduit de ~38 Mo à 8,4 Mo).',
      'Compression plus légère des nouvelles photos importées (1080px / qualité 74 % pour le corps, 720px / 78 % pour les exercices personnalisés).',
      'Chargement différé (lazy loading) des onglets et modales, découpage du bundle JS et affichage progressif par lots de 48 exercices avec défilement automatique.',
      'Cache hors ligne PWA relevé à 900 images.',
      'Peaufinage visuel : transitions douces entre onglets, apparition progressive des images, ombres légères cohérentes sur les cartes et anneaux de focus accessibles.',
    ],
  },
  {
    version: '1.6.0',
    date: '2026-12-24',
    title: 'Nouveau Tableau de bord d’entraînement',
    added: [
      'Résumé hebdomadaire avec série (streak en semaines), entraînements, durée, volume et comparaison avec la semaine précédente.',
      'Calendrier mensuel interactif avec compteur de streak, total mensuel d’entraînements, navigation par mois et colonne de séries hebdomadaires.',
      'Radar musculaire mensuel « Ce mois-ci » utilisant les 11 icônes anatomiques extraites et fenêtre « Voir où se concentrer davantage ».',
      'Section « Records personnels » calculée automatiquement depuis vos séances validées avec courbe de progression par exercice.',
    ],
    changed: [],
  },
  {
    version: '1.5.5',
    date: '2026-12-24',
    title: 'Renommage complet en Kinetik',
    added: [],
    changed: [
      'Remplacement de « KineForm » par « Kinetik » dans toute l’interface, les métadonnées, la PWA, la configuration Android (Capacitor), le workflow APK GitHub et la synchronisation Google Drive (Kinetik/kinetik-sync.json).',
      'Migration automatique des préférences et données locales existantes vers les nouvelles clés Kinetik.',
    ],
  },
  {
    version: '1.5.4',
    date: '2026-12-24',
    title: 'Onglet Exercices épuré',
    added: [],
    changed: [
      'Suppression du bandeau supérieur (titre « Exercices », compteur d’illustrations et bouton « Importer une photo ») dans l’onglet Exercices.',
    ],
  },
  {
    version: '1.5.3',
    date: '2026-12-24',
    title: 'Raccourci Photos retiré du Tableau',
    added: [],
    changed: [
      'Masquage du bandeau « Suivi photographique avant / après » dans l’onglet Tableau.',
    ],
  },
  {
    version: '1.5.2',
    date: '2026-12-24',
    title: 'Balance connectée épurée',
    added: [],
    changed: [
      'Masquage de la liste des marques et protocoles de balances compatibles (Weight Watchers, Renpho, Beurer, Xiaomi) dans l’onglet Balance.',
    ],
  },
  {
    version: '1.5.1',
    date: '2026-12-24',
    title: 'Tableau épuré',
    added: [],
    changed: [
      'Suppression du bandeau supérieur (date, titre « Votre suivi entraînement & forme », boutons Balance et Démarrer une séance) de l’onglet Tableau.',
      'Suppression de la section « Bibliothèque Pectoraux (vos captures) » de l’onglet Tableau.',
    ],
  },
  {
    version: '1.5.0',
    date: '2026-12-24',
    title: 'Bibliothèque Cou complète',
    added: [
      'Nouvelle catégorie musculaire Cou avec son icône anatomique extraite.',
      '62 exercices Cou uniques ajoutés avec 60 illustrations nettoyées (et repli propre pour Sternocleidomastoid et Head Full Rotation fPOV).',
    ],
    changed: [
      'Fusion de 2 doublons stricts détectés dans les captures (illustrations identiques).',
      'Suppression des 79 captures temporaires importées après extraction des exercices.',
      'Total porté à 834 exercices disponibles dans la bibliothèque.',
    ],
  },
  {
    version: '1.4.0',
    date: '2026-12-24',
    title: 'Bibliothèque Avant-bras complète',
    added: [
      'Nouvelle catégorie musculaire Avant-bras avec son icône anatomique extraite.',
      '60 exercices Avant-bras uniques ajoutés avec 60 illustrations nettoyées.',
    ],
    changed: [
      'Fusion de 6 doublons stricts détectés dans les captures (illustrations identiques).',
      'Suppression des 80 captures temporaires importées après extraction des exercices.',
      'Total porté à 772 exercices disponibles dans la bibliothèque.',
    ],
  },
  {
    version: '1.3.0',
    date: '2026-12-24',
    title: 'Bibliothèque Mollets complète',
    added: [
      'Nouvelle catégorie musculaire Mollets avec son icône anatomique extraite.',
      '64 exercices Mollets ajoutés avec 63 illustrations nettoyées (et repli propre pour Tibialis anterior).',
    ],
    changed: [
      'Suppression des 77 captures temporaires importées après extraction des exercices.',
      'Total porté à 712 exercices disponibles dans la bibliothèque.',
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-24',
    title: 'Hanches, Google Drive & mises à jour automatiques',
    added: [
      '70 exercices Hanches & fessiers ajoutés avec 68 illustrations nettoyées.',
      'Connexion Google Drive uniquement (sauvegarde, restauration et suppression avec confirmation de Kinetik/kinetik-sync.json).',
      'Application installable (PWA) avec bouton Installer, guide iOS Safari, mode hors ligne et mises à jour automatiques.',
      'Pipeline GitHub Actions pour publier automatiquement une release vX.Y.Z, son APK Android et l’extrait des modifications.',
    ],
    changed: [
      'Suppression des 81 captures temporaires après extraction des exercices.',
      'En-tête adapté sur mobile et bureau pour intégrer Drive et Installer.',
      'Cache hors ligne optimisé pour les illustrations d’exercices.',
      'Espace réservé en haut de l’écran pour l’heure, l’opérateur mobile et la batterie (Android & iOS).',
    ],
  },
  {
    version: '1.1.0',
    date: '2026-12-20',
    title: 'Migration et stabilisation',
    added: ['Modèle .env.example pour la configuration locale.'],
    changed: [
      'Migration propre vers Vite 8 + React 19 + TypeScript.',
      'Suppression du lockfile Bun redondant.',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-12-15',
    title: 'Version initiale Kinetik',
    added: [
      'Tableau de bord, séances de musculation, suivi cardio et historique.',
      'Balance connectée Bluetooth (Renpho / Weight Watchers) et album photos avant/après.',
      'Bibliothèque d’exercices (Pectoraux, Biceps, Triceps, Dos, Épaules, Abdos, Quadriceps).',
    ],
    changed: [],
  },
];

export const LATEST_RELEASE = RELEASES[0];
