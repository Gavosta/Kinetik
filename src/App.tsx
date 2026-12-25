import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Bluetooth,
  Camera,
  Dumbbell,
  HeartPulse,
  LayoutGrid,
  Plus,
  Settings,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AppTab,
  CardioSession,
  Exercise,
  PedometerEntry,
  ProgressPhoto,
  UserProfile,
  WeightEntry,
  WorkoutExerciseLog,
  WorkoutSession,
  WorkoutTemplate,
} from './types';
import {
  loadBookmarks,
  loadCardio,
  loadExercises,
  loadPedometer,
  loadPhotos,
  loadProfile,
  loadTemplates,
  loadWeights,
  loadWorkouts,
  saveBookmarks,
  saveCardio,
  saveExercises,
  savePedometer,
  savePhotos,
  saveProfile,
  saveTemplates,
  saveWeights,
  saveWorkouts,
} from './lib/storage';
import { generateId } from './lib/utils';
import { DashboardView } from './components/DashboardView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { AutoUpdateHandler } from './components/AutoUpdateHandler';

const ExerciseLibrary = lazy(() =>
  import('./components/ExerciseLibrary').then((m) => ({ default: m.ExerciseLibrary }))
);
const CardioView = lazy(() =>
  import('./components/CardioView').then((m) => ({ default: m.CardioView }))
);
const ScaleView = lazy(() =>
  import('./components/ScaleView').then((m) => ({ default: m.ScaleView }))
);
const PhotosView = lazy(() =>
  import('./components/PhotosView').then((m) => ({ default: m.PhotosView }))
);
const ActiveWorkoutSheet = lazy(() =>
  import('./components/ActiveWorkoutSheet').then((m) => ({ default: m.ActiveWorkoutSheet }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const ReleaseNotesModal = lazy(() =>
  import('./components/ReleaseNotesModal').then((m) => ({ default: m.ReleaseNotesModal }))
);
const StartWorkoutModal = lazy(() =>
  import('./components/StartWorkoutModal').then((m) => ({ default: m.StartWorkoutModal }))
);
import {
  clearGoogleAccessToken,
  initGoogleAuth,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  type GoogleDriveUser,
} from './lib/googleAuth';
import {
  buildSyncPayload,
  deleteSyncFile,
  downloadSyncPayload,
  DriveAuthError,
  findSyncFile,
  uploadSyncPayload,
  type DriveFileMeta,
  type DriveSyncPayload,
} from './lib/googleDriveSync';
import { INITIAL_EXERCISES } from './data/exercises';

const DRIVE_PREFS_KEY = 'kinetik_drive_prefs_v1';

function readDrivePrefs(): { lastSyncedAt: string | null; autoSync: boolean } {
  try {
    const raw =
      localStorage.getItem(DRIVE_PREFS_KEY) ??
      localStorage.getItem('kineform_drive_prefs_v1');
    if (!raw) return { lastSyncedAt: null, autoSync: false };
    const parsed = JSON.parse(raw) as Partial<{ lastSyncedAt: string | null; autoSync: boolean }>;
    return {
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
      autoSync: Boolean(parsed.autoSync),
    };
  } catch {
    return { lastSyncedAt: null, autoSync: false };
  }
}

const NAV_ITEMS: Array<{
  id: AppTab;
  label: string;
  shortLabel?: string;
  icon: typeof LayoutGrid;
}> = [
  { id: 'dashboard', label: 'Tableau', icon: LayoutGrid },
  { id: 'exercises', label: 'Exercices', icon: Dumbbell },
  { id: 'cardio', label: 'Cardio', icon: HeartPulse },
  { id: 'scale', label: 'Balance', icon: Bluetooth },
  { id: 'photos', label: 'Photos', icon: Camera },
  { id: 'settings', label: 'Paramètres', shortLabel: 'Réglages', icon: Settings },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('dashboard');

  // Persisted domain state
  const [profile, setProfile] = useState<UserProfile>(() => loadProfile());
  const [exercises, setExercises] = useState<Exercise[]>(() => loadExercises());
  const [bookmarks, setBookmarks] = useState<string[]>(() => loadBookmarks());
  const [workouts, setWorkouts] = useState<WorkoutSession[]>(() => loadWorkouts());
  const [cardio, setCardio] = useState<CardioSession[]>(() => loadCardio());
  const [pedometer, setPedometer] = useState<PedometerEntry[]>(() => loadPedometer());
  const [weights, setWeights] = useState<WeightEntry[]>(() => loadWeights());
  const [photos, setPhotos] = useState<ProgressPhoto[]>(() => loadPhotos());
  const [templates, setTemplates] = useState<WorkoutTemplate[]>(() => loadTemplates());
  const [exerciseSubTab, setExerciseSubTab] = useState<'catalog' | 'lists'>('catalog');

  // Active strength workout state
  const [workoutOpen, setWorkoutOpen] = useState(false);
  const [startModalOpen, setStartModalOpen] = useState(false);
  const [workoutStartedAt, setWorkoutStartedAt] = useState<string | null>(null);
  const [workoutName, setWorkoutName] = useState('Séance musculation');
  const [workoutLogs, setWorkoutLogs] = useState<WorkoutExerciseLog[]>([]);

  // Subtle toast feedback
  const [toast, setToast] = useState<string | null>(null);

  // Google Drive-only sync state (access token kept strictly in memory)
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);
  const [googleUser, setGoogleUser] = useState<GoogleDriveUser | null>(null);
  const [googleToken, setGoogleToken] = useState<string | null>(null);
  const [driveSigningIn, setDriveSigningIn] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveRemoteFile, setDriveRemoteFile] = useState<DriveFileMeta | null>(null);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [drivePrefs, setDrivePrefs] = useState<{ lastSyncedAt: string | null; autoSync: boolean }>(
    () => readDrivePrefs()
  );
  const skipAutoSyncRef = useRef(false);

  useEffect(() => saveProfile(profile), [profile]);
  useEffect(() => saveExercises(exercises), [exercises]);
  useEffect(() => saveBookmarks(bookmarks), [bookmarks]);
  useEffect(() => saveWorkouts(workouts), [workouts]);
  useEffect(() => saveCardio(cardio), [cardio]);
  useEffect(() => savePedometer(pedometer), [pedometer]);
  useEffect(() => saveWeights(weights), [weights]);
  useEffect(() => savePhotos(photos), [photos]);
  useEffect(() => saveTemplates(templates), [templates]);
  useEffect(() => {
    try {
      localStorage.setItem(DRIVE_PREFS_KEY, JSON.stringify(drivePrefs));
    } catch {
      // ignore quota/private mode
    }
  }, [drivePrefs]);

  useEffect(() => {
    return initGoogleAuth(
      (signedInUser, token) => {
        setGoogleUser(signedInUser);
        setGoogleToken(token);
      },
      (maybeUser) => {
        setGoogleUser(maybeUser);
        setGoogleToken(null);
      }
    );
  }, []);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2400);
  };

  const handleToggleBookmark = (id: string) => {
    setBookmarks((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleAddExercise = (exercise: Exercise) => {
    setExercises((prev) => [exercise, ...prev]);
    notify(`Exercice « ${exercise.name} » ajouté.`);
  };

  const handleUpdateExerciseImage = (exerciseId: string, imageRef: string) => {
    setExercises((prev) =>
      prev.map((ex) => (ex.id === exerciseId ? { ...ex, imageUrl: imageRef } : ex))
    );
    notify('Photo de l’exercice mise à jour.');
  };

  const handleDeleteExercise = (exerciseId: string) => {
    setExercises((prev) => prev.filter((ex) => ex.id !== exerciseId));
    setBookmarks((prev) => prev.filter((id) => id !== exerciseId));
    notify('Exercice supprimé.');
  };

  const buildLogsFromTemplate = (tpl: WorkoutTemplate): WorkoutExerciseLog[] => {
    const validIds = new Set(exercises.map((e) => e.id));
    return tpl.exercises
      .filter((item) => validIds.has(item.exerciseId))
      .map((item) => ({
        id: generateId('log'),
        exerciseId: item.exerciseId,
        sets: Array.from({ length: Math.max(1, item.targetSets) }, () => ({
          id: generateId('set'),
          weightKg: item.defaultWeightKg,
          reps: item.targetReps,
          completed: false,
          type: 'working' as const,
        })),
      }));
  };

  const handleCreateTemplate = (template: WorkoutTemplate) => {
    setTemplates((prev) => [template, ...prev]);
    notify(`Liste « ${template.name} » créée.`);
  };

  const handleUpdateTemplate = (template: WorkoutTemplate) => {
    setTemplates((prev) => prev.map((t) => (t.id === template.id ? template : t)));
  };

  const handleDeleteTemplate = (templateId: string) => {
    setTemplates((prev) => prev.filter((t) => t.id !== templateId));
    notify('Liste supprimée.');
  };

  const handleSaveActiveAsTemplate = (name: string, logs: WorkoutExerciseLog[]) => {
    const now = new Date().toISOString();
    const tpl: WorkoutTemplate = {
      id: generateId('tpl'),
      name,
      exercises: logs.map((log) => ({
        exerciseId: log.exerciseId,
        targetSets: Math.max(1, log.sets.length),
        targetReps: log.sets[0]?.reps || 10,
        defaultWeightKg: log.sets[0]?.weightKg ?? 20,
      })),
      createdAt: now,
      updatedAt: now,
    };
    setTemplates((prev) => [tpl, ...prev]);
    notify(`Liste « ${tpl.name} » enregistrée.`);
  };

  const ensureActiveWorkout = () => {
    if (!workoutStartedAt) {
      setWorkoutStartedAt(new Date().toISOString());
      setWorkoutName('Séance musculation');
    }
  };

  const handleStartEmptyWorkout = () => {
    setStartModalOpen(false);
    setWorkoutStartedAt(new Date().toISOString());
    setWorkoutName('Séance musculation');
    setWorkoutLogs([]);
    setWorkoutOpen(true);
  };

  const handleStartFromTemplate = (tpl: WorkoutTemplate) => {
    setStartModalOpen(false);
    setWorkoutStartedAt(new Date().toISOString());
    setWorkoutName(tpl.name);
    setWorkoutLogs(buildLogsFromTemplate(tpl));
    setWorkoutOpen(true);
    notify(`Séance « ${tpl.name} » démarrée.`);
  };

  const handleLoadTemplateIntoActive = (tpl: WorkoutTemplate) => {
    ensureActiveWorkout();
    const incoming = buildLogsFromTemplate(tpl);
    setWorkoutLogs((prev) => {
      const existing = new Set(prev.map((l) => l.exerciseId));
      const fresh = incoming.filter((l) => !existing.has(l.exerciseId));
      return [...prev, ...fresh];
    });
    if (workoutLogs.length === 0) {
      setWorkoutName(tpl.name);
    }
    notify(`Liste « ${tpl.name} » chargée.`);
  };

  const handleStartWorkout = () => {
    if (workoutStartedAt) {
      setWorkoutOpen(true);
      return;
    }
    if (templates.length > 0) {
      setStartModalOpen(true);
      return;
    }
    handleStartEmptyWorkout();
  };

  const handleAddToActiveWorkout = (exercise: Exercise) => {
    ensureActiveWorkout();
    setWorkoutLogs((prev) => {
      if (prev.some((l) => l.exerciseId === exercise.id)) return prev;
      return [
        ...prev,
        {
          id: generateId('log'),
          exerciseId: exercise.id,
          sets: [
            { id: generateId('set'), weightKg: 20, reps: 10, completed: false, type: 'working' },
            { id: generateId('set'), weightKg: 20, reps: 10, completed: false, type: 'working' },
            { id: generateId('set'), weightKg: 20, reps: 10, completed: false, type: 'working' },
          ],
        },
      ];
    });
    notify(`${exercise.name} ajouté à la séance.`);
  };

  const handleFinishWorkout = (session: WorkoutSession) => {
    setWorkouts((prev) => [session, ...prev]);
    const performedIds = new Set(session.exercises.map((e) => e.exerciseId));
    setExercises((prev) =>
      prev.map((ex) =>
        performedIds.has(ex.id) ? { ...ex, lastPerformedAt: session.endedAt } : ex
      )
    );
    setWorkoutOpen(false);
    setWorkoutStartedAt(null);
    setWorkoutLogs([]);
    notify('Séance enregistrée dans votre historique.');
  };

  const handleDiscardWorkout = () => {
    setWorkoutOpen(false);
    setWorkoutStartedAt(null);
    setWorkoutLogs([]);
  };

  const handleAddCardio = (session: CardioSession) => {
    setCardio((prev) => [session, ...prev]);
  };

  const handleDeleteCardio = (id: string) => {
    setCardio((prev) => prev.filter((s) => s.id !== id));
  };

  const handleAddPedometer = (entry: PedometerEntry) => {
    setPedometer((prev) => [entry, ...prev]);
    notify('Entrée podomètre ajoutée.');
  };

  const handleUpdatePedometer = (entry: PedometerEntry) => {
    setPedometer((prev) => prev.map((item) => (item.id === entry.id ? entry : item)));
    notify('Entrée podomètre modifiée.');
  };

  const handleDeletePedometer = (id: string) => {
    setPedometer((prev) => prev.filter((item) => item.id !== id));
  };

  const handleDeletePedometers = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setPedometer((prev) => prev.filter((item) => !idSet.has(item.id)));
    notify(
      `${ids.length} entrée${ids.length > 1 ? 's' : ''} podomètre supprimée${
        ids.length > 1 ? 's' : ''
      }.`
    );
  };

  const handleAddWeight = (entry: WeightEntry) => {
    setWeights((prev) => [entry, ...prev]);
  };

  const handleBulkAddWeights = (entries: WeightEntry[]) => {
    setWeights((prev) => {
      const existingKeys = new Set(
        prev.map((w) => `${w.date.slice(0, 10)}_${w.weightKg.toFixed(1)}`)
      );
      const unique = entries.filter(
        (e) => !existingKeys.has(`${e.date.slice(0, 10)}_${e.weightKg.toFixed(1)}`)
      );
      return [...unique, ...prev];
    });
  };

  const handleDeleteWeight = (id: string) => {
    setWeights((prev) => prev.filter((w) => w.id !== id));
  };

  const handleDeleteWeights = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setWeights((prev) => prev.filter((w) => !idSet.has(w.id)));
    notify(`${ids.length} pesée${ids.length > 1 ? 's' : ''} supprimée${ids.length > 1 ? 's' : ''}.`);
  };

  const handleAddPhoto = (photo: ProgressPhoto) => {
    setPhotos((prev) => [photo, ...prev]);
    notify('Photo ajoutée à votre album.');
  };

  const handleDeletePhoto = (id: string) => {
    setPhotos((prev) => prev.filter((p) => p.id !== id));
  };

  const handleDeletePhotos = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setPhotos((prev) => prev.filter((p) => !idSet.has(p.id)));
    notify(`${ids.length} photo${ids.length > 1 ? 's' : ''} supprimée${ids.length > 1 ? 's' : ''}.`);
  };

  const handleDeleteWorkoutSets = (
    targets: Array<{ workoutId: string; logId: string; setId: string }>
  ) => {
    if (targets.length === 0) return;
    const keys = new Set(targets.map((t) => `${t.workoutId}::${t.logId}::${t.setId}`));
    setWorkouts((prev) =>
      prev
        .map((session) => {
          const nextExercises = session.exercises
            .map((log) => ({
              ...log,
              sets: log.sets.filter((s) => !keys.has(`${session.id}::${log.id}::${s.id}`)),
            }))
            .filter((log) => log.sets.length > 0);
          if (nextExercises.length === 0) return null;
          let totalVolumeKg = 0;
          for (const log of nextExercises) {
            for (const s of log.sets) {
              if (s.completed && s.reps > 0) totalVolumeKg += s.weightKg * s.reps;
            }
          }
          return {
            ...session,
            exercises: nextExercises,
            totalVolumeKg: Math.round(totalVolumeKg),
          };
        })
        .filter((session): session is WorkoutSession => session !== null)
    );
    notify(
      `${targets.length} série${targets.length > 1 ? 's' : ''} / répétition${
        targets.length > 1 ? 's' : ''
      } supprimée${targets.length > 1 ? 's' : ''}.`
    );
  };

  const handleDriveError = useCallback((err: unknown) => {
    if (err instanceof DriveAuthError && err.status === 401) {
      clearGoogleAccessToken();
      setGoogleToken(null);
      setDriveError('Session Google Drive expirée. Veuillez vous reconnecter.');
      return;
    }
    const msg = err instanceof Error ? err.message : 'Erreur lors de la synchronisation Google Drive.';
    setDriveError(msg);
  }, []);

  const checkDriveFile = useCallback(
    async (tokenOverride?: string) => {
      const token = tokenOverride || googleToken;
      if (!token) return;
      setDriveBusy(true);
      setDriveError(null);
      try {
        const meta = await findSyncFile(token);
        setDriveRemoteFile(meta);
      } catch (err) {
        handleDriveError(err);
      } finally {
        setDriveBusy(false);
      }
    },
    [googleToken, handleDriveError]
  );

  const handleDriveSignIn = async () => {
    setDriveSigningIn(true);
    setDriveError(null);
    try {
      const { user, accessToken } = await signInWithGoogleDrive();
      setGoogleUser(user);
      setGoogleToken(accessToken);
      await checkDriveFile(accessToken);
      notify('Connecté à Google Drive.');
    } catch (err) {
      handleDriveError(err);
    } finally {
      setDriveSigningIn(false);
    }
  };

  const handleDriveSignOut = async () => {
    await signOutGoogleDrive();
    setGoogleUser(null);
    setGoogleToken(null);
    setDriveRemoteFile(null);
    setDriveError(null);
    setDrivePrefs((prev) => ({ ...prev, autoSync: false }));
    notify('Déconnecté de Google Drive.');
  };

  const handleUploadToDrive = useCallback(async () => {
    if (!googleToken) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      const payload = buildSyncPayload({
        profile,
        bookmarks,
        workouts,
        cardio,
        pedometer,
        weights,
        photos,
        exercises,
        templates,
      });
      const meta = await uploadSyncPayload(googleToken, payload, driveRemoteFile?.id ?? null);
      setDriveRemoteFile(meta);
      setDrivePrefs((prev) => ({ ...prev, lastSyncedAt: payload.updatedAt }));
      notify('Données synchronisées sur Google Drive.');
    } catch (err) {
      handleDriveError(err);
    } finally {
      setDriveBusy(false);
    }
  }, [googleToken, profile, bookmarks, workouts, cardio, pedometer, weights, photos, exercises, templates, driveRemoteFile, handleDriveError]);

  const handleRestoreFromDrive = async (): Promise<DriveSyncPayload | null> => {
    if (!googleToken || !driveRemoteFile) return null;
    setDriveBusy(true);
    setDriveError(null);
    try {
      const payload = await downloadSyncPayload(googleToken, driveRemoteFile.id);
      skipAutoSyncRef.current = true;
      setProfile(payload.profile);
      setBookmarks(Array.isArray(payload.bookmarks) ? payload.bookmarks : []);
      setWorkouts(Array.isArray(payload.workouts) ? payload.workouts : []);
      setCardio(Array.isArray(payload.cardio) ? payload.cardio : []);
      if (Array.isArray(payload.pedometer)) {
        setPedometer(payload.pedometer);
      }
      setWeights(Array.isArray(payload.weights) ? payload.weights : []);
      setPhotos(Array.isArray(payload.photos) ? payload.photos : []);
      if (Array.isArray(payload.templates)) {
        setTemplates(payload.templates);
      }
      const lastPerf = payload.exerciseLastPerformed || {};
      const customList = Array.isArray(payload.customExercises) ? payload.customExercises : [];
      const mergedBuiltIns = INITIAL_EXERCISES.map((ex) =>
        lastPerf[ex.id] ? { ...ex, lastPerformedAt: lastPerf[ex.id] } : ex
      );
      const existingIds = new Set(mergedBuiltIns.map((e) => e.id));
      const mergedCustom = customList
        .filter((e) => !existingIds.has(e.id))
        .map((e) => (lastPerf[e.id] ? { ...e, lastPerformedAt: lastPerf[e.id] } : e));
      setExercises([...mergedCustom, ...mergedBuiltIns]);
      setDrivePrefs((prev) => ({ ...prev, lastSyncedAt: new Date().toISOString() }));
      notify('Données restaurées depuis Google Drive.');
      return payload;
    } catch (err) {
      handleDriveError(err);
      return null;
    } finally {
      setDriveBusy(false);
    }
  };

  const handleDeleteRemoteDrive = async () => {
    if (!googleToken || !driveRemoteFile) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      await deleteSyncFile(googleToken, driveRemoteFile.id);
      setDriveRemoteFile(null);
      setDrivePrefs((prev) => ({ ...prev, autoSync: false }));
      notify('Sauvegarde Google Drive supprimée.');
    } catch (err) {
      handleDriveError(err);
    } finally {
      setDriveBusy(false);
    }
  };

  // Optional debounced auto-sync (only after user enabled it and created a remote file)
  useEffect(() => {
    if (!drivePrefs.autoSync || !googleToken || !driveRemoteFile) return;
    if (skipAutoSyncRef.current) {
      skipAutoSyncRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void handleUploadToDrive();
    }, 2500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, bookmarks, workouts, cardio, pedometer, weights, photos, templates, drivePrefs.autoSync]);

  const hasOngoingSession = Boolean(workoutStartedAt);

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#111827] flex flex-col">
      {/* Top Bar Contract: [Wordmark] — [5 single-line nav links] — [Drive + Install + primary action] */}
      <header className="sticky top-0 z-30 pt-safe bg-white/95 backdrop-blur-md border-b border-[#E5E9F0]">
        <div className="max-w-7xl mx-auto h-14 md:h-16 px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Brand logo & wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className="inline-flex items-center gap-2 font-display text-xl font-bold tracking-tight text-[#111827] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img
              src="/kinetik-logo.png"
              alt=""
              width={36}
              height={36}
              className="w-8 h-8 md:w-9 md:h-9 object-contain shrink-0"
            />
            <span>Kinetik</span>
          </button>

          {/* Zone 2: Clean single-line typography nav links (desktop) */}
          <nav
            aria-label="Navigation principale"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              const isSettings = item.id === 'settings';
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-label={isSettings ? item.label : undefined}
                  title={isSettings ? item.label : undefined}
                  className={`relative py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer inline-flex items-center ${
                    active ? 'text-[#111827]' : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  {isSettings ? (
                    <Icon className="w-[19px] h-[19px]" strokeWidth={active ? 2.2 : 1.9} />
                  ) : (
                    item.label
                  )}
                  {active && (
                    <span className="absolute left-0 right-0 -bottom-[19px] h-0.5 bg-[#DC3B2A]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: PWA install & primary action */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={handleStartWorkout}
              className="h-9 sm:h-10 px-3 sm:px-4 rounded-xl bg-[#111827] text-white text-xs sm:text-sm font-medium hover:bg-[#1F2937] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">
                {hasOngoingSession ? `Séance (${workoutLogs.length})` : 'Nouvelle séance'}
              </span>
              <span className="sm:hidden">
                {hasOngoingSession ? `(${workoutLogs.length})` : 'Séance'}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-5 sm:pt-7 pb-6 md:pb-12">
        <div key={activeTab} className="animate-fade-in">
          {activeTab === 'dashboard' && (
            <DashboardView
              profile={profile}
              exercises={exercises}
              workouts={workouts}
              cardio={cardio}
              pedometer={pedometer}
              weights={weights}
              photos={photos}
              onNavigate={setActiveTab}
              onStartWorkout={handleStartWorkout}
              onDeleteWorkoutSets={handleDeleteWorkoutSets}
            />
          )}

          <Suspense
            fallback={
              <div className="min-h-[40vh] flex items-center justify-center">
                <div className="w-7 h-7 rounded-full border-2 border-[#E5E9F0] border-t-[#111827] animate-spin" aria-label="Chargement…" />
              </div>
            }
          >
            {activeTab === 'exercises' && (
              <ExerciseLibrary
                exercises={exercises}
                bookmarks={bookmarks}
                workouts={workouts}
                templates={templates}
                initialSubTab={exerciseSubTab}
                onChangeSubTab={setExerciseSubTab}
                unit={profile.unit}
                onToggleBookmark={handleToggleBookmark}
                onAddExercise={handleAddExercise}
                onUpdateExerciseImage={handleUpdateExerciseImage}
                onDeleteExercise={handleDeleteExercise}
                onAddToActiveWorkout={handleAddToActiveWorkout}
                onDeleteWorkoutSets={handleDeleteWorkoutSets}
                onCreateTemplate={handleCreateTemplate}
                onUpdateTemplate={handleUpdateTemplate}
                onDeleteTemplate={handleDeleteTemplate}
                onStartFromTemplate={handleStartFromTemplate}
              />
            )}

            {activeTab === 'cardio' && (
              <CardioView
                sessions={cardio}
                pedometer={pedometer}
                heightCm={profile.heightCm}
                latestWeightKg={
                  weights.length > 0
                    ? [...weights].sort((a, b) => b.date.localeCompare(a.date))[0]?.weightKg
                    : undefined
                }
                weeklyCardioMinGoal={profile.weeklyCardioMinGoal}
                onAddSession={handleAddCardio}
                onDeleteSession={handleDeleteCardio}
                onAddPedometer={handleAddPedometer}
                onUpdatePedometer={handleUpdatePedometer}
                onDeletePedometer={handleDeletePedometer}
                onDeletePedometers={handleDeletePedometers}
              />
            )}

            {activeTab === 'scale' && (
              <ScaleView
                weights={weights}
                profile={profile}
                onAddWeight={handleAddWeight}
                onBulkAddWeights={handleBulkAddWeights}
                onDeleteWeight={handleDeleteWeight}
                onDeleteWeights={handleDeleteWeights}
                onUpdateProfile={setProfile}
              />
            )}

            {activeTab === 'photos' && (
              <PhotosView
                photos={photos}
                weights={weights}
                unit={profile.unit}
                onAddPhoto={handleAddPhoto}
                onDeletePhoto={handleDeletePhoto}
                onDeletePhotos={handleDeletePhotos}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsView
                profile={profile}
                currentVersion={__APP_VERSION__}
                onChangeUnit={(unit) => {
                  setProfile((prev) => ({ ...prev, unit }));
                  notify(`Unité définie sur ${unit === 'kg' ? 'kilogrammes (kg)' : 'livres (lbs)'}.`);
                }}
                onOpenReleaseNotes={() => setReleaseNotesOpen(true)}
                driveProps={{
                  user: googleUser,
                  hasActiveToken: Boolean(googleToken),
                  isSigningIn: driveSigningIn,
                  isBusy: driveBusy,
                  remoteFile: driveRemoteFile,
                  lastSyncedAt: drivePrefs.lastSyncedAt,
                  error: driveError,
                  autoSyncEnabled: drivePrefs.autoSync,
                  localSummary: {
                    workouts: workouts.length,
                    cardio: cardio.length,
                    weights: weights.length,
                    bookmarks: bookmarks.length,
                    customExercises: exercises.filter((e) => e.isCustom).length,
                  },
                  onSignIn: () => void handleDriveSignIn(),
                  onSignOut: () => void handleDriveSignOut(),
                  onCheckRemote: () => void checkDriveFile(),
                  onUploadToDrive: handleUploadToDrive,
                  onRestoreFromDrive: handleRestoreFromDrive,
                  onDeleteRemote: handleDeleteRemoteDrive,
                  onToggleAutoSync: (next) =>
                    setDrivePrefs((prev) => ({ ...prev, autoSync: next })),
                }}
              />
            )}
          </Suspense>
        </div>
      </main>

      {/* Subtle version & release notes footer */}
      <footer className="flex max-w-7xl w-full mx-auto px-4 sm:px-6 pb-24 md:pb-6 justify-end">
        <button
          type="button"
          onClick={() => setReleaseNotesOpen(true)}
          className="text-xs text-[#6B7280] hover:text-[#111827] transition-colors cursor-pointer font-mono"
        >
          Kinetik v{__APP_VERSION__} · Nouveautés
        </button>
      </footer>

      {/* Mobile Bottom Tab Bar (60px height + 56px header = 116px <= 15% cap) */}
      <nav
        aria-label="Navigation mobile"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-[60px] pb-safe bg-white/95 backdrop-blur-md border-t border-[#E5E9F0] grid grid-cols-6 items-center"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const isSettings = item.id === 'settings';
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              aria-label={isSettings ? item.label : undefined}
              title={isSettings ? item.label : undefined}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                active ? 'text-[#DC3B2A]' : 'text-[#6B7280]'
              }`}
            >
              <Icon className="w-5 h-5" strokeWidth={active ? 2.2 : 1.8} />
              {!isSettings && (
                <span className="text-[10px] font-medium tracking-tight leading-none whitespace-nowrap">
                  {item.shortLabel || item.label}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Lazy-mounted drawers & modals */}
      <Suspense fallback={null}>
        {startModalOpen && (
          <StartWorkoutModal
            isOpen={startModalOpen}
            templates={templates}
            exercises={exercises}
            onClose={() => setStartModalOpen(false)}
            onStartEmpty={handleStartEmptyWorkout}
            onStartTemplate={handleStartFromTemplate}
            onManageLists={() => {
              setStartModalOpen(false);
              setExerciseSubTab('lists');
              setActiveTab('exercises');
            }}
          />
        )}

        {workoutOpen && (
          <ActiveWorkoutSheet
            isOpen={workoutOpen}
            onClose={() => setWorkoutOpen(false)}
            sessionName={workoutName}
            onChangeName={setWorkoutName}
            startedAt={workoutStartedAt || new Date().toISOString()}
            logs={workoutLogs}
            onChangeLogs={setWorkoutLogs}
            exercises={exercises}
            bookmarks={bookmarks}
            templates={templates}
            unit={profile.unit}
            onFinishWorkout={handleFinishWorkout}
            onDiscardWorkout={handleDiscardWorkout}
            onLoadTemplate={handleLoadTemplateIntoActive}
            onSaveAsTemplate={handleSaveActiveAsTemplate}
          />
        )}

        {releaseNotesOpen && (
          <ReleaseNotesModal
            isOpen={releaseNotesOpen}
            onClose={() => setReleaseNotesOpen(false)}
            currentVersion={__APP_VERSION__}
          />
        )}
      </Suspense>

      {/* Automatic PWA updates & offline status */}
      <AutoUpdateHandler />

      {/* Transient toast notification */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-[#111827] text-white text-xs font-medium shadow-lg whitespace-nowrap"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
