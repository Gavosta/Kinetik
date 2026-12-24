export interface ReleaseNote {
  version: string;
  date: string;
  title: string;
  added: string[];
  changed: string[];
}

export const RELEASES: ReleaseNote[] = [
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
      'Connexion Google Drive uniquement (sauvegarde, restauration et suppression avec confirmation de KineForm/kineform-sync.json).',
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
    title: 'Version initiale KineForm',
    added: [
      'Tableau de bord, séances de musculation, suivi cardio et historique.',
      'Balance connectée Bluetooth (Renpho / Weight Watchers) et album photos avant/après.',
      'Bibliothèque d’exercices (Pectoraux, Biceps, Triceps, Dos, Épaules, Abdos, Quadriceps).',
    ],
    changed: [],
  },
];

export const LATEST_RELEASE = RELEASES[0];
