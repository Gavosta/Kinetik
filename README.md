# Kinetik — Musculation, Cardio & Santé

Application multiplateforme (Web / PWA, Android APK et Windows Desktop) pour le suivi de musculation, cardio, podomètre, balance connectée Bluetooth (Renpho, Weight Watchers), glycémie, mensurations et photos avant/après avec synchronisation Google Drive.

## Architecture du projet

- `src/` — Application React 19 + TypeScript + Tailwind CSS v4 + Vite
  - `src/components/dashboard/` — Widgets modulaires du tableau de bord (résumé hebdomadaire, calendrier mensuel, radar musculaire, records personnels)
  - `src/components/` — Bibliothèques d’exercices, cardio, santé, photos et paramètres
  - `src/lib/` — Synchronisation Google Drive, sauvegarde locale, stockage hors ligne, Bluetooth LE et pont bureau Windows (`desktopBridge.ts`)
- `electron/` — Application bureau Windows (Electron)
  - `main.cjs` — Fenêtre maximisée, serveur loopback local sécurisé (`127.0.0.1`), réduction dans la zone de notification, démarrage avec Windows et mises à jour automatiques (`electron-updater`)
  - `preload.cjs` — Pont IPC sécurisé (`contextIsolation: true`, `sandbox: true`)
- `native/android/` — Sources natives Android (podomètre matériel en arrière-plan)
- `.github/workflows/release-android-apk.yml` — Pipeline unifié publiant à chaque release :
  - `Kinetik-v<version>.apk` (Android)
  - `Kinetik-Setup-v<version>.exe`, `.blockmap` et `latest.yml` (Windows avec mises à jour sans réinstallation)

## Développement local

```bash
npm install
npm run dev      # Serveur web sur http://localhost:3000
npm run lint     # Vérification TypeScript
npm test         # Tests unitaires
npm run build    # Build de production (dist/)
```

## Configuration Firebase (Google Drive)

Pour activer la connexion Google Drive sur un nouveau domaine web (ex. aperçu cloud), ajoutez le domaine dans la console Firebase :
`Authentication → Settings → Authorized domains`.

Sur l’application Windows, l’origine locale `localhost` est autorisée par défaut.
