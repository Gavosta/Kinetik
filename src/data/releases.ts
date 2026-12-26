export interface ReleaseNote {
  version: string;
  date: string;
  title: string;
  added: string[];
  changed: string[];
}

export const RELEASES: ReleaseNote[] = [
  {
    version: '1.7.23',
    date: '2026-12-26',
    title: 'Signature APK permanente & connexion Google Android',
    added: [],
    changed: [
      'Bascule automatique vers le mode alternatif Android (GetGoogleIdOption) en cas d’erreur [16] et affichage du détail exact pour le diagnostic.',
      'Suppression des captures et images inutilisées du dépôt (plus de 20 Mo libérés).',
    ],
  },
  {
    version: '1.7.10',
    date: '2026-12-24',
    title: 'Bouton ON / OFF pour le repos automatique',
    added: [
      'Interrupteur ON / OFF directement dans la barre Repos auto de la séance active (préférence sauvegardée).',
    ],
    changed: [],
  },
  {
    version: '1.7.9',
    date: '2026-12-24',
    title: 'Podomètre dédié & cumul journalier Cardio',
    added: [
      'Espace Podomètre dans l’onglet Cardio : saisie du nombre de pas, de la durée et de la date avec estimation automatique de la distance et des calories brûlées.',
      'Historique du podomètre indépendant avec sélection multiple, modification et suppression.',
      'Ajout automatique des calories brûlées, de la distance et du temps du podomètre aux totaux journaliers, aux cartes 7 jours, au graphique Cardio et au pop-up du calendrier.',
    ],
    changed: [],
  },
  {
    version: '1.7.8',
    date: '2026-12-24',
    title: 'Synchro cardio temps réel & zone d’endurance',
    added: [
      'Synchronisation continue avec la machine cardio : maintien automatique de la connexion Bluetooth (reconnexion auto en cas de micro-coupure) et écran maintenu actif pendant l’effort.',
      'Affichage en direct complet : minutes/durée, date, calories, distance, type de cardio, résistance/inclinaison et zone d’endurance (Zones 1 à 5).',
      'Enregistrement de la zone d’endurance et des métriques moyennes dans l’historique cardio et le calendrier.',
    ],
    changed: [
      'Prise en charge améliorée des steppers/escaliers FTMS (0x2ACF / 0x2AD0), du niveau de résistance et de la dépense métabolique (MET).',
    ],
  },
  {
    version: '1.7.7',
    date: '2026-12-24',
    title: 'Bluetooth machines cardio (FTMS)',
    added: [
      'Recherche Bluetooth dédiée dans l’onglet Cardio : détecte uniquement les vélos stationnaires, tapis roulants, rameurs, elliptiques et capteurs de fréquence cardiaque.',
      'Lecture en direct (vitesse, distance, FC, puissance/cadence, calories, inclinaison) avec pré-remplissage automatique du formulaire de séance.',
    ],
    changed: [],
  },
  {
    version: '1.7.6',
    date: '2026-12-24',
    title: 'Correctif doublons balance Bluetooth',
    added: [],
    changed: [
      'Enregistrement d’une seule pesée par passage sur la balance (plus de série de points identiques tant que vous restez dessus).',
      'Onglet Paramètres affiché uniquement sous forme d’icône d’engrenage.',
    ],
  },
  {
    version: '1.7.5',
    date: '2026-12-24',
    title: 'Streak hebdomadaire (minimum 3 séances)',
    added: [],
    changed: [
      'Un streak hebdomadaire exige désormais au moins 3 séances d’entraînement en 7 jours (avec suivi X/3 cette semaine dans le résumé hebdomadaire et sur le calendrier).',
    ],
  },
  {
    version: '1.7.4',
    date: '2026-12-24',
    title: 'Calendrier interactif & détail quotidien',
    added: [
      'Sélection de n’importe quelle date du calendrier avec pop-up complet des séances, exercices, séries, cardio et pesées de la journée.',
      'Cercle rouge sur les jours passés sans entraînement.',
    ],
    changed: [
      'Sélecteur kg / lbs retiré de l’onglet Balance (désormais centralisé dans Paramètres).',
    ],
  },
  {
    version: '1.7.3',
    date: '2026-12-24',
    title: 'Nouvel onglet Paramètres & synchro Bluetooth améliorée',
    added: [
      'Onglet Paramètres regroupant le choix kg / lbs, la synchronisation Google Drive et la recherche manuelle de mises à jour (PWA & APK GitHub).',
      'Bouton Ajouter intégré directement dans l’historique des pesées (avec sélection et suppression multiple).',
    ],
    changed: [
      'Bouton Drive retiré de l’en-tête pour une navigation plus épurée.',
      'Balance Bluetooth : écoute de tous les canaux de données de la balance, signal d’activation QN-Scale/Renpho (0xFFF2) et formats supplémentaires pris en charge.',
    ],
  },
  {
    version: '1.7.2',
    date: '2026-12-24',
    title: 'Correctif Release APK, versioning auto & images CDN',
    added: [
      'Incrémentation automatique de version (vX.Y.Z) à chaque mise à jour poussée sur GitHub avec génération de la release et de l’APK Android.',
      'Chargement des 720 illustrations d’exercices depuis le dépôt Gavosta/kinetik-assets via jsDelivr avec cache hors ligne.',
    ],
    changed: [
      'Correction du workflow GitHub Actions (suppression de cache: npm incompatible sans package-lock.json) qui bloquait la publication de l’APK.',
      'Balance Bluetooth : filtrage strict pour afficher uniquement les balances, tentatives de reconnexion automatique GATT et messages d’erreur clairs en français.',
      'Suppression des 12 fichiers .jpg inutilisés dans public/assets/muscles/.',
    ],
  },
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
