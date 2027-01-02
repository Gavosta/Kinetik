import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlarmClock,
  AlertTriangle,
  Bluetooth,
  Camera,
  Dumbbell,
  HeartPulse,
  LayoutGrid,
  Plus,
  Settings,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AppTab,
  BodyMeasurementEntry,
  CardioSession,
  Exercise,
  GlucoseEntry,
  GlucoseMealContext,
  PedometerEntry,
  PhotoFolder,
  ProgressPhoto,
  SmartAlarm,
  UserProfile,
  WeightEntry,
  WorkoutExerciseLog,
  WorkoutSession,
  WorkoutTemplate,
} from './types';
import {
  loadAlarms,
  loadBookmarks,
  loadCardio,
  loadDeletedAlarmIds,
  loadExercises,
  loadGlucose,
  loadMeasurements,
  loadPedometer,
  loadPhotoFolders,
  loadPhotos,
  loadProfile,
  loadTemplates,
  loadWeights,
  loadWorkouts,
  normalizeExercises,
  saveAlarms,
  saveBookmarks,
  saveCardio,
  saveDeletedAlarmIds,
  saveExercises,
  saveGlucose,
  saveMeasurements,
  savePedometer,
  savePhotoFolders,
  savePhotos,
  saveProfile,
  saveTemplates,
  saveWeights,
  saveWorkouts,
} from './lib/storage';
import { generateId, setTimeFormatPreference } from './lib/utils';
import { DashboardView } from './components/DashboardView';
import {
  hasSavedDashboardLayout,
  loadDashboardLayout,
  normalizeDashboardLayout,
  saveDashboardLayout,
  type DashboardLayoutState,
} from './components/dashboard/widgetConfig';
import { PWAInstallButton } from './components/PWAInstallButton';
import { AutoUpdateHandler } from './components/AutoUpdateHandler';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HealthReportPrint } from './components/HealthReportPrint';
import { onStorageError, clearLastStorageError, type StorageErrorEvent } from './lib/storageEvents';
import { buildLocalBackup, downloadLocalBackup, parseLocalBackup } from './lib/localBackup';
import { mergeSyncPayloads } from './lib/mergeSync';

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
const AlarmsView = lazy(() =>
  import('./components/AlarmsView').then((m) => ({ default: m.AlarmsView }))
);
const AlarmRingingModal = lazy(() =>
  import('./components/alarms/AlarmRingingModal').then((m) => ({ default: m.AlarmRingingModal }))
);
const DailyThoughtModal = lazy(() =>
  import('./components/DailyThoughtModal').then((m) => ({ default: m.DailyThoughtModal }))
);
import {
  getLocalDateKey,
  hasReadDailyThoughtToday,
  markDailyThoughtReadToday,
} from './data/dailyThoughts';
import {
  createDefaultAlarm,
  formatAlarmTimeDisplay,
  isAlarmActiveOnDate,
  parseHHMM,
  toLocalYmd,
} from './lib/alarmSchedule';
import {
  acquireAlarmWakeLock,
  deleteCustomAlarmAudio,
  fireAlarmNotification,
  installAlarmAudioAutoUnlock,
  loadAlarmPrefs,
  releaseAlarmWakeLock,
  saveAlarmPrefs,
  startAlarmLoop,
  stopAlarmLoop,
  unlockAlarmAudio,
  type CardioAlarmPrefs,
} from './lib/cardioAlarm';
import {
  ackNativeAlarmUpdates,
  applyNativeAlarmUpdates,
  deleteNativeAlarmAudio,
  dismissNativeAlarm,
  getNativeAlarmStatus,
  isNativeAndroidAlarm,
  requestExactAlarmPermission,
  requestFullScreenIntentPermission,
  requestNativeAlarmBatteryOpt,
  requestNativeAlarmNotificationPermission,
  requestOverlayPermission,
  snoozeNativeAlarm,
  stopNativeAlarm,
  syncAlarmsToNative,
  syncCustomAudioKeyToNative,
  testNativeAlarm,
  triggerNativeAlarm,
  type NativeAlarmStatus,
} from './lib/nativeAlarm';
import {
  clearGoogleAccessToken,
  initGoogleAuth,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  trySilentReconnectGoogleDrive,
  type GoogleDriveUser,
} from './lib/googleAuth';
import {
  buildSyncPayload,
  deleteSyncFile,
  downloadSyncPayload,
  DriveAuthError,
  findSyncFile,
  restoreMediaFromDrive,
  syncMediaWithDrive,
  uploadSafetyBackup,
  uploadSyncPayload,
  type DriveFileMeta,
  type DriveSyncPayload,
} from './lib/googleDriveSync';
import {
  loadCacheSnapshot,
  readCacheMeta,
  saveCacheSnapshot,
  type CacheMeta,
} from './lib/dataCache';
import { INITIAL_EXERCISES } from './data/exercises';
import {
  isBluetoothAllowedByPolicy,
  isBluetoothSupported,
  sanitizeStoredScale,
  type BluetoothStatus,
} from './lib/bluetoothScale';
import {
  clearLastGlucoseMeter,
  connectBluetoothGlucoseMeter,
  connectNativeBluetoothGlucoseMeter,
  formatGlucose,
  getGlucoseAutoDetectEnabled,
  getLastGlucoseMeterName,
  setGlucoseAutoDetectEnabled,
  startGlucoseAutoDetect,
  type GlucoseConnectionHandle,
  type GlucoseReading,
  type GlucoseSyncSummary,
} from './lib/bluetoothGlucose';
import { isNativeBluetoothPlatform, type DiscoveredBleDevice } from './lib/nativeBluetooth';
import {
  applySyncedLivePedometer,
  getLivePedometerStrideM,
  getLivePedometerSyncState,
  registerPedometerMetricsEstimator,
  registerPedometerRolloverHandler,
  shouldAutoResumePedometer,
  startLivePedometer,
  subscribeLivePedometer,
  syncNativePedometerProfile,
} from './lib/pedometerSensor';
import { estimatePedometerMetrics } from './components/PedometerSection';
import { cardioDeviceManager } from './lib/cardioDeviceManager';

const DRIVE_PREFS_KEY = 'kinetik_drive_prefs_v1';

function readDrivePrefs(): { lastSyncedAt: string | null; autoSync: boolean; pendingSync: boolean } {
  try {
    const raw =
      localStorage.getItem(DRIVE_PREFS_KEY) ??
      localStorage.getItem('kineform_drive_prefs_v1');
    if (!raw) return { lastSyncedAt: null, autoSync: false, pendingSync: false };
    const parsed = JSON.parse(raw) as Partial<{
      lastSyncedAt: string | null;
      autoSync: boolean;
      pendingSync: boolean;
    }>;
    return {
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
      autoSync: Boolean(parsed.autoSync),
      pendingSync: Boolean(parsed.pendingSync),
    };
  } catch {
    return { lastSyncedAt: null, autoSync: false, pendingSync: false };
  }
}

const NAV_ITEMS: Array<{
  id: AppTab;
  label: string;
  shortLabel?: string;
  icon: typeof LayoutGrid;
  iconSrc?: string;
}> = [
  { id: 'dashboard', label: 'Tableau', icon: LayoutGrid },
  { id: 'exercises', label: 'Exercices', icon: Dumbbell },
  { id: 'cardio', label: 'Cardio', icon: HeartPulse },
  {
    id: 'scale',
    label: 'Santé',
    icon: Bluetooth,
    iconSrc: '/assets/aistudio/t_l_chargement__1__596b8ae5.webp',
  },
  { id: 'photos', label: 'Photos', icon: Camera },
  { id: 'alarms', label: 'Alarmes', icon: AlarmClock },
  { id: 'settings', label: 'Paramètres', shortLabel: 'Réglages', icon: Settings },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('dashboard');

  // Persisted domain state
  const [profile, setProfile] = useState<UserProfile>(() => loadProfile());
  useEffect(() => {
    setTimeFormatPreference(profile.timeFormat ?? '24h');
  }, [profile.timeFormat]);
  useEffect(() => {
    const pref = profile.theme ?? 'light';
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const apply = () => {
      const isDark = pref === 'dark' || (pref === 'system' && Boolean(media?.matches));
      document.documentElement.classList.toggle('dark', isDark);
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) {
        themeMeta.setAttribute('content', isDark ? '#0B0F17' : '#FFFFFF');
      }
    };
    apply();
    if (pref === 'system' && media) {
      media.addEventListener?.('change', apply);
      return () => media.removeEventListener?.('change', apply);
    }
    return undefined;
  }, [profile.theme]);
  const [exercises, setExercises] = useState<Exercise[]>(() => loadExercises());
  const [bookmarks, setBookmarks] = useState<string[]>(() => loadBookmarks());
  const [workouts, setWorkouts] = useState<WorkoutSession[]>(() => loadWorkouts());
  const [cardio, setCardio] = useState<CardioSession[]>(() => loadCardio());
  const [cardioLiveActive, setCardioLiveActive] = useState(false);
  const [pedometer, setPedometer] = useState<PedometerEntry[]>(() => loadPedometer());
  const [weights, setWeights] = useState<WeightEntry[]>(() => loadWeights());
  const [glucose, setGlucose] = useState<GlucoseEntry[]>(() => loadGlucose());
  const [measurements, setMeasurements] = useState<BodyMeasurementEntry[]>(() =>
    loadMeasurements()
  );
  const [photos, setPhotos] = useState<ProgressPhoto[]>(() => loadPhotos());
  const [photoFolders, setPhotoFolders] = useState<PhotoFolder[]>(() => loadPhotoFolders());
  const [templates, setTemplates] = useState<WorkoutTemplate[]>(() => loadTemplates());
  const [alarms, setAlarms] = useState<SmartAlarm[]>(() => loadAlarms());
  const [deletedAlarmIds, setDeletedAlarmIds] = useState<Record<string, string>>(() =>
    loadDeletedAlarmIds()
  );
  const [cardioAlarmPrefs, setCardioAlarmPrefs] = useState<CardioAlarmPrefs>(() => loadAlarmPrefs());
  const [nativeAlarmStatus, setNativeAlarmStatus] = useState<NativeAlarmStatus | null>(null);
  const nativeAlarmAckedRef = useRef(false);
  const [ringingAlarm, setRingingAlarm] = useState<SmartAlarm | null>(null);
  const [ringingIsTest, setRingingIsTest] = useState(false);
  const [ringingAudioBlocked, setRingingAudioBlocked] = useState(false);
  const ringingIsNativeRef = useRef(false);
  const ignoreNativeRingingUntilRef = useRef(0);
  const firedAlarmKeysRef = useRef<Set<string>>(new Set());
  const snoozedAlarmsRef = useRef<Array<{ alarm: SmartAlarm; triggerAt: number }>>((() => {
    try {
      const raw = window.localStorage.getItem('kinetik_web_snoozes_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw) as Array<{ alarm: SmartAlarm; triggerAt: number }>;
      const nowMs = Date.now();
      return Array.isArray(parsed)
        ? parsed.filter((x) => x && x.alarm && typeof x.triggerAt === 'number' && x.triggerAt > nowMs - 600_000)
        : [];
    } catch {
      return [];
    }
  })());
  const [exerciseSubTab, setExerciseSubTab] = useState<'catalog' | 'lists'>('catalog');

  // Active strength workout state
  const [workoutOpen, setWorkoutOpen] = useState(false);
  const [startModalOpen, setStartModalOpen] = useState(false);
  const [workoutStartedAt, setWorkoutStartedAt] = useState<string | null>(null);
  const [workoutName, setWorkoutName] = useState('Séance musculation');
  const [workoutLogs, setWorkoutLogs] = useState<WorkoutExerciseLog[]>([]);

  // Subtle toast feedback
  const [toast, setToast] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<StorageErrorEvent | null>(null);
  useEffect(() => onStorageError((ev) => setStorageError(ev)), []);

  // Google Drive-only sync state (access token kept strictly in memory)
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);
  const [dailyThoughtOpen, setDailyThoughtOpen] = useState(false);
  const [dailyThoughtRead, setDailyThoughtRead] = useState<boolean>(() =>
    hasReadDailyThoughtToday()
  );
  const [dailyThoughtDayKey, setDailyThoughtDayKey] = useState<string>(() => getLocalDateKey());

  // Automatically re-illuminate the lightbulb when a new calendar day begins
  useEffect(() => {
    const syncDay = () => {
      const todayKey = getLocalDateKey();
      if (todayKey !== dailyThoughtDayKey) {
        setDailyThoughtDayKey(todayKey);
        setDailyThoughtRead(hasReadDailyThoughtToday());
      }
    };
    const interval = window.setInterval(syncDay, 60_000);
    document.addEventListener('visibilitychange', syncDay);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', syncDay);
    };
  }, [dailyThoughtDayKey]);

  const handleOpenDailyThought = useCallback(() => {
    setDailyThoughtOpen(true);
    markDailyThoughtReadToday();
    setDailyThoughtRead(true);
    setDailyThoughtDayKey(getLocalDateKey());
  }, []);
  const [googleUser, setGoogleUser] = useState<GoogleDriveUser | null>(null);
  const [googleToken, setGoogleToken] = useState<string | null>(null);
  const [driveSigningIn, setDriveSigningIn] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveSyncState, setDriveSyncState] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [driveRemoteFile, setDriveRemoteFile] = useState<DriveFileMeta | null>(null);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [drivePrefs, setDrivePrefs] = useState<{
    lastSyncedAt: string | null;
    autoSync: boolean;
    pendingSync: boolean;
  }>(() => readDrivePrefs());
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [cacheMeta, setCacheMeta] = useState<CacheMeta | null>(() => readCacheMeta());
  const skipAutoSyncRef = useRef(false);
  const hasMountedDataRef = useRef(false);
  const inFlightSyncRef = useRef(false);
  const pendingResyncRef = useRef(false);
  const pendingSyncAfterSignInRef = useRef(false);
  const hasAutoPulledOnLaunchRef = useRef(false);
  const lastUploadedLiveRef = useRef<{
    dateYmd: string;
    steps: number;
    dailyGoal: number;
    customStrideM: number | null;
  } | null>(null);
  const latestUploadRef = useRef<
    (opts?: {
      silent?: boolean;
      enableAutoSync?: boolean;
      tokenOverride?: string;
      remoteFileOverride?: DriveFileMeta | null;
    }) => Promise<void>
  >(async () => {});
  const latestAutoPullRef = useRef<
    (
      token: string,
      remoteFile: DriveFileMeta,
      opts?: { notifyOnChange?: boolean; enableAutoSync?: boolean }
    ) => Promise<void>
  >(async () => {});

  // Global Bluetooth glucose meter auto-detection state
  const [glucoseBtStatus, setGlucoseBtStatus] = useState<BluetoothStatus>(() => {
    const supported = isBluetoothSupported();
    const isNative = isNativeBluetoothPlatform();
    const allowed = isNative || isBluetoothAllowedByPolicy();
    return {
      supported,
      blockedByPolicy: supported && !allowed,
      state: 'idle',
    };
  });
  const [glucoseLiveReading, setGlucoseLiveReading] = useState<GlucoseReading | null>(null);
  const [pairedGlucoseName, setPairedGlucoseName] = useState<string | null>(() => {
    sanitizeStoredScale();
    return getLastGlucoseMeterName();
  });
  const [healthTab, setHealthTab] = useState<'scale' | 'glucose' | 'measurements'>('scale');
  const isOnBalanceTab = activeTab === 'scale' && healthTab === 'scale';
  const [glucoseAutoDetect, setGlucoseAutoDetect] = useState<boolean>(() =>
    getGlucoseAutoDetectEnabled()
  );
  const glucoseHandleRef = useRef<GlucoseConnectionHandle | null>(null);
  const glucoseDeviceNameRef = useRef<string>(getLastGlucoseMeterName() || 'Lecteur BLE');
  const glucoseAutoDetectRef = useRef<boolean>(glucoseAutoDetect);
  const isOnBalanceTabRef = useRef<boolean>(isOnBalanceTab);
  const glucosePickerOpenRef = useRef<boolean>(false);
  const glucoseAutoStartBusyRef = useRef<boolean>(false);
  useEffect(() => {
    glucoseAutoDetectRef.current = glucoseAutoDetect;
  }, [glucoseAutoDetect]);
  useEffect(() => {
    isOnBalanceTabRef.current = isOnBalanceTab;
  }, [isOnBalanceTab]);

  // Keep synced cardioAlarmPrefs state aligned when CardioView updates localStorage
  useEffect(() => {
    const onCardioPrefsChanged = (ev: Event) => {
      const next = (ev as CustomEvent<CardioAlarmPrefs>).detail ?? loadAlarmPrefs();
      setCardioAlarmPrefs((prev) =>
        JSON.stringify(prev) === JSON.stringify(next) ? prev : next
      );
    };
    window.addEventListener('kinetik:cardio-alarm-prefs-changed', onCardioPrefsChanged);
    return () => {
      window.removeEventListener('kinetik:cardio-alarm-prefs-changed', onCardioPrefsChanged);
    };
  }, []);

  const syncedSettings = useMemo(
    () => ({ cardioAlarmPrefs, glucoseAutoDetect }),
    [cardioAlarmPrefs, glucoseAutoDetect]
  );

  const cardioAlarmPrefsRef = useRef(cardioAlarmPrefs);
  cardioAlarmPrefsRef.current = cardioAlarmPrefs;

  const applySyncedSettings = useCallback(
    (incoming?: { cardioAlarmPrefs?: CardioAlarmPrefs; glucoseAutoDetect?: boolean }) => {
      if (!incoming) return;
      if (incoming.cardioAlarmPrefs) {
        const nextPrefs = incoming.cardioAlarmPrefs;
        if (JSON.stringify(cardioAlarmPrefsRef.current) !== JSON.stringify(nextPrefs)) {
          setCardioAlarmPrefs(nextPrefs);
          saveAlarmPrefs(nextPrefs);
        }
      }
      if (typeof incoming.glucoseAutoDetect === 'boolean') {
        setGlucoseAutoDetectEnabled(incoming.glucoseAutoDetect);
        setGlucoseAutoDetect(incoming.glucoseAutoDetect);
      }
    },
    []
  );

  useEffect(() => saveProfile(profile), [profile]);
  useEffect(() => saveExercises(exercises), [exercises]);
  useEffect(() => saveBookmarks(bookmarks), [bookmarks]);
  useEffect(() => saveWorkouts(workouts), [workouts]);
  useEffect(() => saveCardio(cardio), [cardio]);
  useEffect(() => savePedometer(pedometer), [pedometer]);
  useEffect(() => saveWeights(weights), [weights]);
  useEffect(() => saveGlucose(glucose), [glucose]);
  useEffect(() => saveMeasurements(measurements), [measurements]);
  useEffect(() => savePhotos(photos), [photos]);
  useEffect(() => savePhotoFolders(photoFolders), [photoFolders]);
  useEffect(() => saveTemplates(templates), [templates]);
  useEffect(() => saveAlarms(alarms), [alarms]);
  useEffect(() => saveDeletedAlarmIds(deletedAlarmIds), [deletedAlarmIds]);
  const [dashboardLayout, setDashboardLayout] = useState<DashboardLayoutState>(() =>
    loadDashboardLayout()
  );
  useEffect(() => saveDashboardLayout(dashboardLayout), [dashboardLayout]);
  useEffect(() => {
    try {
      localStorage.setItem(DRIVE_PREFS_KEY, JSON.stringify(drivePrefs));
    } catch {
      // ignore quota/private mode
    }
  }, [drivePrefs]);

  // Hydrate missing domain records from IndexedDB offline cache on boot (e.g. after WebView storage eviction)
  useEffect(() => {
    let active = true;
    void loadCacheSnapshot().then((snap) => {
      if (!active) return;
      if (!snap) return;
      const localEmpty =
        workouts.length === 0 &&
        cardio.length === 0 &&
        pedometer.length === 0 &&
        weights.length === 0 &&
        glucose.length === 0 &&
        measurements.length === 0 &&
        photos.length === 0 &&
        templates.length === 0;
      const cacheHasData =
        snap.workouts.length > 0 ||
        snap.cardio.length > 0 ||
        snap.pedometer.length > 0 ||
        snap.weights.length > 0 ||
        snap.glucose.length > 0 ||
        (snap.measurements?.length ?? 0) > 0 ||
        snap.photos.length > 0 ||
        snap.templates.length > 0;
      if (localEmpty && cacheHasData) {
        skipAutoSyncRef.current = true;
        setProfile(snap.profile);
        setExercises(normalizeExercises(snap.exercises));
        setBookmarks(snap.bookmarks);
        setWorkouts(snap.workouts);
        setCardio(snap.cardio);
        setPedometer(snap.pedometer);
        setWeights(snap.weights);
        setGlucose(snap.glucose);
        if (Array.isArray(snap.measurements)) {
          setMeasurements(snap.measurements);
        }
        setPhotos(snap.photos);
        if (Array.isArray(snap.photoFolders)) {
          setPhotoFolders(snap.photoFolders);
        }
        setTemplates(snap.templates);
        if (Array.isArray(snap.alarms)) {
          setAlarms(snap.alarms);
        }
        if (snap.deletedAlarmIds && typeof snap.deletedAlarmIds === 'object') {
          setDeletedAlarmIds(snap.deletedAlarmIds);
        }
        const cachedLayout = normalizeDashboardLayout(snap.dashboardLayout);
        if (cachedLayout) {
          setDashboardLayout(cachedLayout);
        }
        if (snap.settings) {
          applySyncedSettings(snap.settings);
        }
      } else if (!hasSavedDashboardLayout()) {
        const cachedLayout = normalizeDashboardLayout(snap.dashboardLayout);
        if (cachedLayout) {
          skipAutoSyncRef.current = true;
          setDashboardLayout(cachedLayout);
        }
      }
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mirror all app state to IndexedDB offline cache (debounced)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void saveCacheSnapshot({
        profile,
        exercises,
        bookmarks,
        workouts,
        cardio,
        pedometer,
        weights,
        glucose,
        measurements,
        photos,
        photoFolders,
        templates,
        alarms,
        deletedAlarmIds,
        dashboardLayout,
        settings: syncedSettings,
      }).then((meta) => {
        if (meta) setCacheMeta(meta);
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [profile, exercises, bookmarks, workouts, cardio, pedometer, weights, glucose, measurements, photos, photoFolders, templates, alarms, deletedAlarmIds, dashboardLayout, syncedSettings]);

  const handleRefreshCache = useCallback(() => {
    void saveCacheSnapshot({
      profile,
      exercises,
      bookmarks,
      workouts,
      cardio,
      pedometer,
      weights,
      glucose,
      measurements,
      photos,
      photoFolders,
      templates,
      alarms,
      deletedAlarmIds,
      dashboardLayout,
      settings: syncedSettings,
    }).then((meta) => {
      if (meta) {
        setCacheMeta(meta);
        notify('Cache local mis à jour.');
      }
    });
  }, [profile, exercises, bookmarks, workouts, cardio, pedometer, weights, glucose, measurements, photos, photoFolders, templates, alarms, deletedAlarmIds, dashboardLayout, syncedSettings]);

  useEffect(() => {
    let active = true;
    const syncRemoteAfterAuth = (token: string) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      void findSyncFile(token)
        .then((meta) => {
          if (!active) return;
          setDriveRemoteFile(meta);
          if (meta && !hasAutoPulledOnLaunchRef.current) {
            hasAutoPulledOnLaunchRef.current = true;
            void latestAutoPullRef.current(token, meta, { notifyOnChange: true });
          }
        })
        .catch(() => undefined);
    };

    const unsubscribe = initGoogleAuth(
      (signedInUser, token) => {
        setGoogleUser(signedInUser);
        setGoogleToken(token);
        syncRemoteAfterAuth(token);
      },
      (maybeUser) => {
        setGoogleUser(maybeUser);
        setGoogleToken(null);
        if (maybeUser) {
          void trySilentReconnectGoogleDrive().then((restored) => {
            if (!active || !restored) return;
            setGoogleUser(restored.user);
            setGoogleToken(restored.accessToken);
            syncRemoteAfterAuth(restored.accessToken);
          });
        }
      }
    );
    return () => {
      active = false;
      unsubscribe();
    };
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

  // Wire pedometer metrics estimator & automatic daily midnight rollover into BOTH Podomètre and Cardio
  const latestWeightKgForPedo = useMemo(() => {
    if (weights.length === 0) return undefined;
    return [...weights].sort((a, b) => b.date.localeCompare(a.date))[0]?.weightKg;
  }, [weights]);

  useEffect(() => {
    registerPedometerMetricsEstimator((stepCount) =>
      estimatePedometerMetrics(
        stepCount,
        profile.heightCm,
        latestWeightKgForPedo,
        getLivePedometerStrideM()
      )
    );
    syncNativePedometerProfile(profile.heightCm, latestWeightKgForPedo);
    cardioDeviceManager.setUserWeightKg(latestWeightKgForPedo);
  }, [profile.heightCm, latestWeightKgForPedo]);

  useEffect(() => {
    registerPedometerRolloverHandler((record) => {
      const est = estimatePedometerMetrics(
        record.steps,
        profile.heightCm,
        latestWeightKgForPedo,
        getLivePedometerStrideM()
      );
      const durationSec = Math.max(60, record.elapsedSec);
      const durationMin = Math.max(1, Math.round(durationSec / 60));
      const pedoId = `pedo_auto_${record.dateYmd}`;
      const [y, m, d] = record.dateYmd.split('-').map(Number);
      const endOfDayIso =
        Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d)
          ? new Date(y, m - 1, d, 23, 59, 0).toISOString()
          : new Date().toISOString();

      setPedometer((prev) => {
        if (prev.some((e) => e.id === pedoId)) return prev;
        return [
          {
            id: pedoId,
            date: record.dateYmd,
            steps: record.steps,
            durationMin,
            distanceKm: est.distanceKm,
            calories: est.calories,
            notes: 'Podomètre automatique (remise à zéro minuit)',
            createdAt: endOfDayIso,
          },
          ...prev,
        ];
      });

      notify(
        `Journée du ${record.dateYmd} enregistrée (${record.steps.toLocaleString('fr-FR')} pas) dans Podomètre.`
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.heightCm, latestWeightKgForPedo]);

  // Resume active pedometer automatically on boot (Android/Chrome without iOS prompt)
  useEffect(() => {
    const ctor = (window as unknown as { DeviceMotionEvent?: { requestPermission?: unknown } })
      .DeviceMotionEvent;
    if (shouldAutoResumePedometer() && typeof ctor?.requestPermission !== 'function') {
      void startLivePedometer();
    }
  }, []);

  // Boot cardio multi-device manager so saved Bluetooth cardio devices auto-connect & auto-save across tabs
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  useEffect(() => {
    cardioDeviceManager.setAutoSaveHandler((session) => {
      setCardio((prev) => [session, ...prev]);
      const mins = Math.max(1, Math.round(session.durationSec / 60));
      const parts = [session.activity, `${mins} min`];
      if (session.distanceKm) parts.push(`${session.distanceKm.toLocaleString('fr-FR')} km`);
      if (session.calories) parts.push(`${session.calories} kcal`);
      notifyRef.current(`Séance cardio sauvegardée automatiquement (${parts.join(' · ')}).`);
    });
    const unsubscribe = cardioDeviceManager.subscribe((snap) => {
      setCardioLiveActive(snap.sessionState === 'active');
    });
    return () => {
      unsubscribe();
      cardioDeviceManager.setAutoSaveHandler(null);
    };
  }, []);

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

  const handleAddMeasurement = (entry: BodyMeasurementEntry) => {
    setMeasurements((prev) => [entry, ...prev]);
    notify('Mensurations enregistrées.');
  };

  const handleUpdateMeasurement = (entry: BodyMeasurementEntry) => {
    setMeasurements((prev) => prev.map((m) => (m.id === entry.id ? entry : m)));
    notify('Mensurations mises à jour.');
  };

  const handleDeleteMeasurement = (id: string) => {
    setMeasurements((prev) => prev.filter((m) => m.id !== id));
    notify('Relevé de mensurations supprimé.');
  };

  const handleAddGlucose = (entry: GlucoseEntry) => {
    setGlucose((prev) => {
      if (
        entry.source === 'bluetooth-glucose' &&
        entry.sequenceNumber !== undefined &&
        entry.deviceName
      ) {
        const exists = prev.some(
          (g) =>
            g.source === 'bluetooth-glucose' &&
            g.deviceName === entry.deviceName &&
            g.sequenceNumber === entry.sequenceNumber &&
            g.date.slice(0, 16) === entry.date.slice(0, 16)
        );
        if (exists) return prev;
      }
      return [entry, ...prev];
    });
  };

  const handleBulkAddGlucose = (entries: GlucoseEntry[]) => {
    setGlucose((prev) => {
      const existingKeys = new Set(
        prev.map((g) => `${g.date.slice(0, 16)}_${g.valueMgDl}`)
      );
      const unique = entries.filter(
        (e) => !existingKeys.has(`${e.date.slice(0, 16)}_${e.valueMgDl}`)
      );
      return [...unique, ...prev];
    });
  };

  const handleUpdateGlucoseContext = (
    sequenceNumber: number,
    deviceName: string,
    mealContext: GlucoseMealContext
  ) => {
    setGlucose((prev) =>
      prev.map((g) =>
        g.source === 'bluetooth-glucose' &&
        g.deviceName === deviceName &&
        g.sequenceNumber === sequenceNumber
          ? { ...g, mealContext }
          : g
      )
    );
  };

  const handleDeleteGlucose = (id: string) => {
    setGlucose((prev) => prev.filter((g) => g.id !== id));
  };

  const handleDeleteGlucoseBulk = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setGlucose((prev) => prev.filter((g) => !idSet.has(g.id)));
    notify(`${ids.length} mesure${ids.length > 1 ? 's' : ''} de glycémie supprimée${ids.length > 1 ? 's' : ''}.`);
  };

  // Global Bluetooth glucose handlers & automatic background detection
  const profileGlucoseUnitRef = useRef(profile.glucoseUnit || 'mmol/L');
  useEffect(() => {
    profileGlucoseUnitRef.current = profile.glucoseUnit || 'mmol/L';
  }, [profile.glucoseUnit]);

  const handleIncomingGlucoseReading = useCallback((reading: GlucoseReading) => {
    glucoseDeviceNameRef.current = reading.deviceName;
    setPairedGlucoseName(reading.deviceName);
    setGlucoseLiveReading(reading);
    setGlucose((prev) => {
      const exists = prev.some(
        (g) =>
          g.source === 'bluetooth-glucose' &&
          g.deviceName === reading.deviceName &&
          g.sequenceNumber === reading.sequenceNumber &&
          g.date.slice(0, 16) === reading.date.slice(0, 16)
      );
      if (exists) return prev;
      notify(
        `Glycémie détectée : ${formatGlucose(reading.valueMgDl, profileGlucoseUnitRef.current)} (${reading.deviceName})`
      );
      return [
        {
          id: generateId('glu'),
          date: reading.date,
          valueMgDl: reading.valueMgDl,
          mealContext: reading.mealContext,
          sampleLocation: reading.sampleLocation,
          source: 'bluetooth-glucose',
          deviceName: reading.deviceName,
          sequenceNumber: reading.sequenceNumber,
        },
        ...prev,
      ];
    });
  }, []);

  const handleIncomingGlucoseContext = useCallback(
    (seq: number, mealContext: GlucoseMealContext) => {
      handleUpdateGlucoseContext(seq, glucoseDeviceNameRef.current, mealContext);
    },
    []
  );

  const handleIncomingGlucoseStatus = useCallback((status: BluetoothStatus) => {
    if (status.deviceName) {
      glucoseDeviceNameRef.current = status.deviceName;
      setPairedGlucoseName(getLastGlucoseMeterName() || status.deviceName);
    }
    setGlucoseBtStatus(status);
  }, []);

  const handleGlucoseSyncComplete = useCallback((summary: GlucoseSyncSummary) => {
    notify(summary.message);
  }, []);

  const launchGlucoseAutoDetect = useCallback(async () => {
    if (
      !glucoseAutoDetectRef.current ||
      isOnBalanceTabRef.current ||
      glucosePickerOpenRef.current ||
      glucoseAutoStartBusyRef.current
    ) {
      return;
    }
    if (glucoseHandleRef.current) return;
    glucoseAutoStartBusyRef.current = true;
    try {
      const handle = await startGlucoseAutoDetect(
        handleIncomingGlucoseReading,
        handleIncomingGlucoseContext,
        handleIncomingGlucoseStatus,
        handleGlucoseSyncComplete
      );
      if (!glucoseAutoDetectRef.current || isOnBalanceTabRef.current || glucosePickerOpenRef.current) {
        handle?.disconnect();
        return;
      }
      if (handle && !glucoseHandleRef.current) {
        glucoseHandleRef.current = handle;
      } else if (handle) {
        handle.disconnect();
      }
    } finally {
      glucoseAutoStartBusyRef.current = false;
    }
  }, [
    handleIncomingGlucoseReading,
    handleIncomingGlucoseContext,
    handleIncomingGlucoseStatus,
    handleGlucoseSyncComplete,
  ]);

  // Automatically watch & connect when a linked glucose meter turns ON (never while on Santé → Balance)
  useEffect(() => {
    if (!glucoseAutoDetect || isOnBalanceTab) {
      glucoseHandleRef.current?.disconnect();
      glucoseHandleRef.current = null;
      return;
    }

    let cancelled = false;
    glucoseAutoStartBusyRef.current = true;
    void startGlucoseAutoDetect(
      handleIncomingGlucoseReading,
      handleIncomingGlucoseContext,
      handleIncomingGlucoseStatus,
      handleGlucoseSyncComplete
    )
      .then((handle) => {
        if (
          cancelled ||
          !glucoseAutoDetectRef.current ||
          isOnBalanceTabRef.current ||
          glucosePickerOpenRef.current
        ) {
          handle?.disconnect();
          return;
        }
        if (handle) {
          glucoseHandleRef.current = handle;
        }
      })
      .finally(() => {
        glucoseAutoStartBusyRef.current = false;
      });

    const handleForeground = () => {
      if (document.visibilityState === 'hidden') return;
      if (
        !glucoseHandleRef.current &&
        glucoseAutoDetectRef.current &&
        !isOnBalanceTabRef.current &&
        !glucosePickerOpenRef.current
      ) {
        void launchGlucoseAutoDetect();
      }
    };
    document.addEventListener('visibilitychange', handleForeground);
    window.addEventListener('focus', handleForeground);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleForeground);
      window.removeEventListener('focus', handleForeground);
      glucoseHandleRef.current?.disconnect();
      glucoseHandleRef.current = null;
    };
  }, [
    glucoseAutoDetect,
    isOnBalanceTab,
    launchGlucoseAutoDetect,
    handleIncomingGlucoseReading,
    handleIncomingGlucoseContext,
    handleIncomingGlucoseStatus,
    handleGlucoseSyncComplete,
  ]);

  const handlePauseGlucoseAutoDetect = useCallback(() => {
    glucosePickerOpenRef.current = true;
    glucoseHandleRef.current?.disconnect();
    glucoseHandleRef.current = null;
  }, []);

  const handleResumeGlucoseAutoDetect = useCallback(() => {
    glucosePickerOpenRef.current = false;
    if (glucoseAutoDetectRef.current && !isOnBalanceTabRef.current && !glucoseHandleRef.current) {
      void launchGlucoseAutoDetect();
    }
  }, [launchGlucoseAutoDetect]);

  const handleConnectGlucoseWeb = async () => {
    glucoseHandleRef.current?.disconnect();
    glucoseHandleRef.current = null;
    const handle = await connectBluetoothGlucoseMeter(
      handleIncomingGlucoseReading,
      handleIncomingGlucoseContext,
      handleIncomingGlucoseStatus,
      handleGlucoseSyncComplete
    );
    glucoseHandleRef.current = handle;
    if (handle) {
      setPairedGlucoseName(handle.deviceName);
    }
  };

  const handleConnectGlucoseNative = async (device: DiscoveredBleDevice) => {
    glucosePickerOpenRef.current = false;
    glucoseHandleRef.current?.disconnect();
    glucoseHandleRef.current = null;
    const handle = await connectNativeBluetoothGlucoseMeter(
      device,
      handleIncomingGlucoseReading,
      handleIncomingGlucoseContext,
      handleIncomingGlucoseStatus,
      {
        autoReconnect: false,
        onSyncComplete: handleGlucoseSyncComplete,
        onDisconnected: () => {
          glucoseHandleRef.current = null;
          if (
            glucoseAutoDetectRef.current &&
            !isOnBalanceTabRef.current &&
            !glucosePickerOpenRef.current
          ) {
            window.setTimeout(() => {
              void launchGlucoseAutoDetect();
            }, 1_500);
          } else {
            setGlucoseBtStatus({
              supported: true,
              state: 'idle',
              deviceName: device.name,
              message: `${device.name} s’est déconnecté (mise en veille).`,
            });
          }
        },
      }
    );
    glucoseHandleRef.current = handle;
    if (handle) {
      setPairedGlucoseName(handle.deviceName);
    }
  };

  const handleDisconnectGlucose = () => {
    glucoseHandleRef.current?.disconnect();
    glucoseHandleRef.current = null;
    setGlucoseBtStatus({
      supported: isBluetoothSupported(),
      state: 'idle',
      deviceName: pairedGlucoseName || undefined,
      message: 'Lecteur de glycémie déconnecté.',
    });
  };

  const handleReadAllGlucose = () => {
    if (!glucoseHandleRef.current) {
      const msg = 'Lecteur non connecté. Appuyez sur « Rechercher » pour relancer la connexion.';
      setGlucoseBtStatus({
        supported: isBluetoothSupported(),
        state: 'idle',
        deviceName: pairedGlucoseName || undefined,
        message: msg,
      });
      notify(msg);
      return;
    }
    void glucoseHandleRef.current.requestAllRecords();
  };

  const handleReadLatestGlucose = () => {
    if (!glucoseHandleRef.current) {
      const msg = 'Lecteur non connecté. Appuyez sur « Rechercher » pour relancer la connexion.';
      setGlucoseBtStatus({
        supported: isBluetoothSupported(),
        state: 'idle',
        deviceName: pairedGlucoseName || undefined,
        message: msg,
      });
      notify(msg);
      return;
    }
    void glucoseHandleRef.current.requestLatestRecord();
  };

  const handleForgetGlucose = () => {
    glucoseHandleRef.current?.disconnect();
    glucoseHandleRef.current = null;
    clearLastGlucoseMeter();
    setPairedGlucoseName(null);
    setGlucoseLiveReading(null);
    setGlucoseBtStatus({
      supported: isBluetoothSupported(),
      state: 'idle',
      message: 'Appareil dissocié. Vous pouvez appairer un nouveau lecteur.',
    });
    notify('Lecteur de glycémie oublié.');
  };

  const handleToggleGlucoseAutoDetect = (next: boolean) => {
    setGlucoseAutoDetectEnabled(next);
    setGlucoseAutoDetect(next);
    notify(
      next
        ? 'Détection automatique glycémie activée.'
        : 'Détection automatique glycémie désactivée.'
    );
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

  const handleCreatePhotoFolder = (name: string): PhotoFolder | null => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const now = new Date().toISOString();
    const folder: PhotoFolder = {
      id: generateId('pf'),
      name: trimmed,
      createdAt: now,
      updatedAt: now,
    };
    setPhotoFolders((prev) => [...prev, folder]);
    notify(`Dossier « ${trimmed} » créé.`);
    return folder;
  };

  const handleRenamePhotoFolder = (id: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const now = new Date().toISOString();
    setPhotoFolders((prev) =>
      prev.map((f) => (f.id === id ? { ...f, name: trimmed, updatedAt: now } : f))
    );
    notify(`Dossier renommé en « ${trimmed} ».`);
  };

  const handleDeletePhotoFolder = (id: string) => {
    const target = photoFolders.find((f) => f.id === id);
    const affectedCount = photos.filter((p) => p.folderId === id).length;
    setPhotoFolders((prev) => prev.filter((f) => f.id !== id));
    if (affectedCount > 0) {
      setPhotos((prev) =>
        prev.map((p) => (p.folderId === id ? { ...p, folderId: undefined } : p))
      );
    }
    if (target) {
      notify(
        affectedCount > 0
          ? `Dossier « ${target.name} » effacé (${affectedCount} photo${affectedCount > 1 ? 's' : ''} déplacée${affectedCount > 1 ? 's' : ''} vers Sans dossier).`
          : `Dossier « ${target.name} » effacé.`
      );
    }
  };

  const handleMovePhotosToFolder = (photoIds: string[], folderId: string | undefined) => {
    if (photoIds.length === 0) return;
    const idSet = new Set(photoIds);
    setPhotos((prev) =>
      prev.map((p) => (idSet.has(p.id) ? { ...p, folderId: folderId || undefined } : p))
    );
    const folderName = folderId
      ? photoFolders.find((f) => f.id === folderId)?.name || 'le dossier'
      : 'Sans dossier';
    notify(
      photoIds.length === 1
        ? `Photo déplacée vers « ${folderName} ».`
        : `${photoIds.length} photos déplacées vers « ${folderName} ».`
    );
  };

  // Smart alarm CRUD & global ringing/snooze scheduler
  const handleAddAlarm = (alarm: SmartAlarm) => {
    setAlarms((prev) => [...prev, alarm]);
    setDeletedAlarmIds((prev) => {
      if (!(alarm.id in prev)) return prev;
      const next = { ...prev };
      delete next[alarm.id];
      return next;
    });
    notify(`Alarme ajoutée (${formatAlarmTimeDisplay(alarm.time, profile.timeFormat ?? '24h')}).`);
  };

  const handleAddBatchAlarms = (batch: SmartAlarm[]) => {
    if (batch.length === 0) return;
    setAlarms((prev) => [...prev, ...batch]);
    setDeletedAlarmIds((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const alarm of batch) {
        if (alarm.id in next) {
          delete next[alarm.id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    notify(`${batch.length} alarmes alternées ajoutées.`);
  };

  const handleUpdateAlarm = (updated: SmartAlarm) => {
    const previous = alarms.find((a) => a.id === updated.id);
    const oldKey = previous?.customSoundKey;
    const stillUsedByAnother =
      oldKey &&
      alarms.some((a) => a.id !== updated.id && a.customSoundKey === oldKey);
    if (oldKey && oldKey !== updated.customSoundKey && !stillUsedByAnother) {
      void deleteCustomAlarmAudio(oldKey);
      void deleteNativeAlarmAudio(oldKey);
    }
    if (updated.enabled) {
      const prefix = `${updated.id}::`;
      for (const key of Array.from(firedAlarmKeysRef.current)) {
        if (key.startsWith(prefix)) firedAlarmKeysRef.current.delete(key);
      }
    }
    setAlarms((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
    setDeletedAlarmIds((prev) => {
      if (!(updated.id in prev)) return prev;
      const next = { ...prev };
      delete next[updated.id];
      return next;
    });
    notify('Alarme mise à jour.');
  };

  const handleDeleteAlarm = (id: string) => {
    const target = alarms.find((a) => a.id === id);
    const deletedAt = new Date().toISOString();
    const stillUsedByAnother =
      target?.customSoundKey &&
      alarms.some((a) => a.id !== id && a.customSoundKey === target.customSoundKey);
    if (target?.customSoundKey && !stillUsedByAnother) {
      void deleteCustomAlarmAudio(target.customSoundKey);
      void deleteNativeAlarmAudio(target.customSoundKey);
    }
    setAlarms((prev) => prev.filter((a) => a.id !== id));
    setDeletedAlarmIds((prev) => ({ ...prev, [id]: deletedAt }));
    snoozedAlarmsRef.current = snoozedAlarmsRef.current.filter((item) => item.alarm.id !== id);
    try {
      window.localStorage.setItem('kinetik_web_snoozes_v1', JSON.stringify(snoozedAlarmsRef.current));
    } catch {
      // ignore storage errors
    }
    if (ringingAlarm?.id === id) {
      stopAlarmLoop();
      releaseAlarmWakeLock();
      setRingingAlarm(null);
      setRingingIsTest(false);
      setRingingAudioBlocked(false);
    }
    notify('Alarme supprimée.');
  };

  const handleToggleAlarm = (id: string) => {
    setAlarms((prev) =>
      prev.map((a) => {
        if (a.id !== id) return a;
        const nextEnabled = !a.enabled;
        if (nextEnabled) {
          const prefix = `${id}::`;
          for (const key of Array.from(firedAlarmKeysRef.current)) {
            if (key.startsWith(prefix)) firedAlarmKeysRef.current.delete(key);
          }
        }
        return { ...a, enabled: nextEnabled, updatedAt: new Date().toISOString() };
      })
    );
  };

  const handleToggleSkipAlarmDate = (id: string, ymd: string) => {
    setAlarms((prev) =>
      prev.map((a) => {
        if (a.id !== id) return a;
        const current = Array.isArray(a.skippedDates) ? a.skippedDates : [];
        const has = current.includes(ymd);
        const nextSkipped = has ? current.filter((d) => d !== ymd) : [...current, ymd];
        notify(has ? `Alarme rétablie le ${ymd}.` : `Occurrence du ${ymd} ignorée.`);
        return { ...a, skippedDates: nextSkipped, updatedAt: new Date().toISOString() };
      })
    );
  };

  const startAlarmSoundFor = useCallback(async (alarm: SmartAlarm): Promise<boolean> => {
    const legacyCustomSoundName = !alarm.customSoundKey
      ? loadAlarmPrefs().customSoundName
      : null;
    const resolvedCustomName = alarm.customSoundName ?? legacyCustomSoundName;
    return startAlarmLoop(
      {
        soundId:
          alarm.soundId === 'custom' && !resolvedCustomName ? 'classic' : alarm.soundId,
        customSoundName: resolvedCustomName,
        volume: alarm.volume,
        vibrate: alarm.vibrate,
        autoStopOnEnd: true,
      },
      {
        progressiveVolume: alarm.progressiveVolume,
        tag: `kinetik-alarm-${alarm.id}`,
        customSoundKey: alarm.customSoundKey,
      }
    );
  }, []);

  const triggerRingingAlarm = useCallback(
    (alarm: SmartAlarm, isTest = false) => {
      setRingingAlarm(alarm);
      setRingingIsTest(isTest);
      setRingingAudioBlocked(false);
      void acquireAlarmWakeLock();
      if (!isTest && !isNativeAndroidAlarm() && typeof document !== 'undefined' && document.hidden) {
        fireAlarmNotification(
          alarm.note?.trim() || 'Alarme Kinetik',
          `${alarm.time} — Ouvrez Kinetik pour arrêter ou répéter.`,
          `kinetik-alarm-${alarm.id}`
        );
      }
      void startAlarmSoundFor(alarm).then((started) => {
        if (!started && ringingAlarmRef.current?.id === alarm.id) {
          setRingingAudioBlocked(true);
        }
      });
    },
    [startAlarmSoundFor]
  );

  const handleEnableRingingAudio = useCallback(() => {
    unlockAlarmAudio();
    const current = ringingAlarmRef.current;
    if (!current) return;
    void startAlarmSoundFor(current).then((started) => {
      setRingingAudioBlocked(!started);
    });
  }, [startAlarmSoundFor]);

  const handleTestAlarm = (alarm: SmartAlarm) => {
    if (isNativeAndroidAlarm()) {
      void (async () => {
        if (alarm.soundId === 'custom') {
          await syncCustomAudioKeyToNative(alarm.customSoundKey ?? 'custom_alarm', false);
        }
        const started = await testNativeAlarm(alarm);
        if (!started) {
          unlockAlarmAudio();
          triggerRingingAlarm(alarm, true);
        } else {
          notify('Test de l’alarme native lancé.');
        }
      })();
      return;
    }
    unlockAlarmAudio();
    triggerRingingAlarm(alarm, true);
  };

  const persistWebSnoozes = () => {
    try {
      window.localStorage.setItem('kinetik_web_snoozes_v1', JSON.stringify(snoozedAlarmsRef.current));
    } catch {
      // ignore storage errors
    }
  };

  const handleSnoozeAlarm = (alarm: SmartAlarm, minutes: number) => {
    stopAlarmLoop();
    releaseAlarmWakeLock();
    const wasTest = ringingIsTest;
    const wasNative = ringingIsNativeRef.current || isNativeAndroidAlarm();
    ringingIsNativeRef.current = false;
    ignoreNativeRingingUntilRef.current = Date.now() + 2_500;
    setRingingAlarm(null);
    setRingingAudioBlocked(false);
    setRingingIsTest(false);

    if (wasNative) {
      if (wasTest) {
        void stopNativeAlarm();
        notify(`Aperçu : répétition simulée (+${minutes} min).`);
      } else {
        void snoozeNativeAlarm(alarm.id, minutes).then((status) => {
          if (status) setNativeAlarmStatus(status);
        });
        notify(`Alarme répétée dans ${minutes} min.`);
      }
      return;
    }

    if (!wasTest) {
      snoozedAlarmsRef.current = [
        ...snoozedAlarmsRef.current.filter((item) => item.alarm.id !== alarm.id),
        {
          alarm,
          triggerAt: Date.now() + minutes * 60_000,
        },
      ];
      persistWebSnoozes();
      notify(`Alarme répétée dans ${minutes} min.`);
    } else {
      notify(`Aperçu : répétition simulée (+${minutes} min).`);
    }
  };

  const handleDismissAlarm = (alarm: SmartAlarm) => {
    stopAlarmLoop();
    releaseAlarmWakeLock();
    const wasTest = ringingIsTest;
    const wasNative = ringingIsNativeRef.current || isNativeAndroidAlarm();
    ringingIsNativeRef.current = false;
    ignoreNativeRingingUntilRef.current = Date.now() + 2_500;
    setRingingAlarm(null);
    setRingingIsTest(false);
    setRingingAudioBlocked(false);

    // Always clear any pending web snooze for this alarm
    snoozedAlarmsRef.current = snoozedAlarmsRef.current.filter((item) => item.alarm.id !== alarm.id);
    persistWebSnoozes();

    if (wasNative) {
      if (wasTest) {
        void stopNativeAlarm();
        return;
      }
      void dismissNativeAlarm(alarm.id).then((status) => {
        if (status) setNativeAlarmStatus(status);
      });
    }
    if (wasTest) return;

    const todayYmd = toLocalYmd(new Date());
    const willAutoDelete = alarmsRef.current.some(
      (a) => a.id === alarm.id && a.autoDeleteAfterUse
    );
    if (willAutoDelete) {
      const deletedAt = new Date().toISOString();
      setDeletedAlarmIds((prev) => ({ ...prev, [alarm.id]: deletedAt }));
    }
    setAlarms((prev) =>
      prev
        .map((a) => {
          if (a.id !== alarm.id) return a;
          if (a.autoDeleteAfterUse) return null;
          const nextCount = (a.firedCount || 0) + 1;
          const reachedCountLimit =
            a.recurrencePreset === 'advanced' &&
            a.advancedRecurrence.endType === 'count' &&
            typeof a.advancedRecurrence.endCount === 'number' &&
            a.advancedRecurrence.endCount > 0 &&
            nextCount >= a.advancedRecurrence.endCount;
          const shouldDisable = a.recurrencePreset === 'once' || reachedCountLimit;
          return {
            ...a,
            firedCount: nextCount,
            lastFiredDate: todayYmd,
            enabled: shouldDisable ? false : a.enabled,
            updatedAt: new Date().toISOString(),
          };
        })
        .filter((a): a is SmartAlarm => a !== null)
    );
  };

  const alarmsRef = useRef(alarms);
  alarmsRef.current = alarms;
  const ringingAlarmRef = useRef(ringingAlarm);
  ringingAlarmRef.current = ringingAlarm;

  // Native Android AlarmManager bridge: pull pending updates BEFORE pushing local state
  // so fired counts / auto-deletes recorded while the app was closed are never overwritten.
  useEffect(() => {
    if (!isNativeAndroidAlarm()) return;
    let active = true;

    const syncRingingFromNativeStatus = (status: NativeAlarmStatus | null) => {
      if (!active || !status) return;
      setNativeAlarmStatus(status);
      if (status.ringing) {
        if (Date.now() < ignoreNativeRingingUntilRef.current) return;
        const activeId = status.ringingAlarmId || status.ringingAlarm?.id || '';
        const matched =
          (activeId ? alarmsRef.current.find((a) => a.id === activeId) : undefined) ||
          status.ringingAlarm ||
          createDefaultAlarm({
            id: activeId || 'native-ringing',
            time: (() => {
              const now = new Date();
              return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
            })(),
            note: 'Alarme Kinetik',
            challenge: 'none',
          });
        ringingIsNativeRef.current = true;
        setRingingIsTest(false);
        setRingingAudioBlocked(false);
        setRingingAlarm((prev) => (prev?.id === matched.id ? prev : { ...matched, challenge: 'none' }));
      } else if (ringingIsNativeRef.current) {
        ringingIsNativeRef.current = false;
        setRingingAlarm(null);
        setRingingIsTest(false);
        setRingingAudioBlocked(false);
      }
    };

    const reconcileNativeAlarms = async (shouldSyncAfterAck: boolean) => {
      let effectiveAlarms = alarmsRef.current;
      try {
        const updates = await ackNativeAlarmUpdates();
        if (!active) return;
        effectiveAlarms = alarmsRef.current;
        if (updates.length > 0) {
          const applied = applyNativeAlarmUpdates(effectiveAlarms, updates);
          const deletedFromNative = updates.filter((u) => u.action === 'delete' && u.id);
          if (deletedFromNative.length > 0) {
            const nowIso = new Date().toISOString();
            setDeletedAlarmIds((prev) => {
              const next = { ...prev };
              for (const upd of deletedFromNative) {
                next[upd.id] = nowIso;
              }
              return next;
            });
          }
          if (applied.changed) {
            effectiveAlarms = applied.alarms;
            setAlarms(applied.alarms);
          }
        }
      } finally {
        nativeAlarmAckedRef.current = true;
      }
      if (!active) return;
      if (shouldSyncAfterAck) {
        const status = await syncAlarmsToNative(effectiveAlarms);
        syncRingingFromNativeStatus(status);
      } else {
        const status = await getNativeAlarmStatus();
        syncRingingFromNativeStatus(status);
      }
    };

    void reconcileNativeAlarms(true);

    const pollNativeRinging = () => {
      if (document.visibilityState === 'hidden') return;
      void getNativeAlarmStatus().then((status) => {
        syncRingingFromNativeStatus(status);
      });
    };
    const pollInterval = window.setInterval(pollNativeRinging, 1_500);

    const onResume = () => {
      if (document.visibilityState === 'hidden') return;
      void reconcileNativeAlarms(false);
    };
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('focus', onResume);
    return () => {
      active = false;
      window.clearInterval(pollInterval);
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('focus', onResume);
    };
  }, []);

  useEffect(() => {
    if (!isNativeAndroidAlarm() || !nativeAlarmAckedRef.current) return;
    const customKeys = new Set<string>();
    for (const alarm of alarms) {
      if (alarm.soundId === 'custom') {
        customKeys.add(alarm.customSoundKey || 'custom_alarm');
      }
    }
    customKeys.forEach((key) => {
      void syncCustomAudioKeyToNative(key, false);
    });
    void syncAlarmsToNative(alarms).then((status) => {
      if (status) setNativeAlarmStatus(status);
    });
  }, [alarms]);

  const handleRequestExactAlarm = useCallback(() => {
    void requestExactAlarmPermission().then((status) => {
      if (status) setNativeAlarmStatus(status);
    });
  }, []);

  const handleRequestNativeAlarmNotifications = useCallback(() => {
    void requestNativeAlarmNotificationPermission().then((status) => {
      if (status) setNativeAlarmStatus(status);
    });
  }, []);

  const handleRequestNativeAlarmBatteryOpt = useCallback(() => {
    void requestNativeAlarmBatteryOpt().then((status) => {
      if (status) setNativeAlarmStatus(status);
    });
  }, []);

  const handleRequestFullScreenIntent = useCallback(() => {
    void requestFullScreenIntentPermission().then((status) => {
      if (status) setNativeAlarmStatus(status);
    });
  }, []);

  const handleRequestOverlayPermission = useCallback(() => {
    void requestOverlayPermission().then((status) => {
      if (status) setNativeAlarmStatus(status);
    });
  }, []);

  // Foreground scheduler: primary engine on web/iOS/PWA/desktop,
  // and 3-second safety net on Android APK if AlarmManager is delayed while app is open.
  useEffect(() => {
    const isAndroidNative = isNativeAndroidAlarm();
    const uninstallAutoUnlock = isAndroidNative ? () => {} : installAlarmAudioAutoUnlock();
    let androidChecking = false;

    const checkNativeForegroundFallback = async () => {
      if (androidChecking || ringingAlarmRef.current || document.visibilityState === 'hidden') return;
      const now = new Date();
      if (now.getSeconds() < 3) return;
      const todayYmd = toLocalYmd(now);
      const curTotalMin = now.getHours() * 60 + now.getMinutes();

      const dueAlarm = alarmsRef.current.find((alarm) => {
        if (!alarm.enabled) return false;
        if (alarm.lastFiredDate === todayYmd) return false;
        if (!isAlarmActiveOnDate(alarm, todayYmd)) return false;
        const { hour, minute } = parseHHMM(alarm.time);
        if (hour * 60 + minute !== curTotalMin) return false;
        const fireKey = `${alarm.id}::${todayYmd}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
        return !firedAlarmKeysRef.current.has(fireKey);
      });
      if (!dueAlarm) return;

      androidChecking = true;
      try {
        // Pull pending native updates first so an alarm dismissed 2s ago does not re-fire
        const updates = await ackNativeAlarmUpdates();
        if (updates.length > 0) {
          const applied = applyNativeAlarmUpdates(alarmsRef.current, updates);
          if (applied.changed) {
            setAlarms(applied.alarms);
          }
          const alreadyHandled = updates.some(
            (u) =>
              u.id === dueAlarm.id &&
              (u.action === 'delete' || (u.action === 'fired' && u.lastFiredDate === todayYmd))
          );
          if (alreadyHandled) return;
        }
        const status = await getNativeAlarmStatus();
        if (status?.ringing) {
          ringingIsNativeRef.current = true;
          setRingingIsTest(false);
          setRingingAudioBlocked(false);
          setRingingAlarm({ ...dueAlarm, challenge: 'none' });
          return;
        }

        const { hour, minute } = parseHHMM(dueAlarm.time);
        const fireKey = `${dueAlarm.id}::${todayYmd}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
        if (firedAlarmKeysRef.current.has(fireKey)) return;
        firedAlarmKeysRef.current.add(fireKey);

        ringingIsNativeRef.current = true;
        setRingingIsTest(false);
        setRingingAudioBlocked(false);
        setRingingAlarm({ ...dueAlarm, challenge: 'none' });
        const started = await triggerNativeAlarm(dueAlarm);
        if (!started) {
          ringingIsNativeRef.current = false;
          triggerRingingAlarm(dueAlarm, false);
        }
      } finally {
        androidChecking = false;
      }
    };

    const checkDueAlarms = () => {
      if (isAndroidNative) {
        void checkNativeForegroundFallback();
        return;
      }
      if (ringingAlarmRef.current) return;
      const now = new Date();
      const nowMs = now.getTime();

      // 1) Check due persisted snoozed alarms first
      const dueSnoozeIdx = snoozedAlarmsRef.current.findIndex((item) => nowMs >= item.triggerAt);
      if (dueSnoozeIdx >= 0) {
        const [due] = snoozedAlarmsRef.current.splice(dueSnoozeIdx, 1);
        persistWebSnoozes();
        triggerRingingAlarm(due.alarm, false);
        return;
      }

      // 2) Check scheduled alarms matching today (exact minute OR 10-min catch-up if iOS throttled timer)
      const todayYmd = toLocalYmd(now);
      const curTotalMin = now.getHours() * 60 + now.getMinutes();

      for (const alarm of alarmsRef.current) {
        if (!alarm.enabled) continue;
        if (!isAlarmActiveOnDate(alarm, todayYmd)) continue;
        const { hour, minute } = parseHHMM(alarm.time);
        const alarmTotalMin = hour * 60 + minute;
        const diffMin = curTotalMin - alarmTotalMin;
        if (diffMin < 0 || diffMin > 10) continue;
        if (diffMin > 0) {
          if (alarm.lastFiredDate === todayYmd) continue;
          const scheduledMs = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate(),
            hour,
            minute,
            0,
            0
          ).getTime();
          const updatedMs = alarm.updatedAt ? Date.parse(alarm.updatedAt) : 0;
          if (Number.isFinite(updatedMs) && updatedMs >= scheduledMs) continue;
        }
        const fireKey = `${alarm.id}::${todayYmd}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
        if (firedAlarmKeysRef.current.has(fireKey)) continue;
        firedAlarmKeysRef.current.add(fireKey);
        triggerRingingAlarm(alarm, false);
        break;
      }
    };

    checkDueAlarms();
    const interval = window.setInterval(checkDueAlarms, 2_000);
    document.addEventListener('visibilitychange', checkDueAlarms);
    window.addEventListener('focus', checkDueAlarms);
    return () => {
      uninstallAutoUnlock();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', checkDueAlarms);
      window.removeEventListener('focus', checkDueAlarms);
    };
  }, [triggerRingingAlarm]);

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
      void trySilentReconnectGoogleDrive().then((restored) => {
        if (restored) {
          setGoogleUser(restored.user);
          setGoogleToken(restored.accessToken);
          setDriveError(null);
          return;
        }
        setDriveError('Session Google Drive expirée. Appuyez sur « Réactiver Google Drive » pour reprendre.');
      });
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

  const handleUploadToDrive = useCallback(
    async (opts?: {
      silent?: boolean;
      enableAutoSync?: boolean;
      tokenOverride?: string;
      remoteFileOverride?: DriveFileMeta | null;
    }) => {
      const token = opts?.tokenOverride ?? googleToken;
      if (!token) return;

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setDrivePrefs((prev) => (prev.pendingSync ? prev : { ...prev, pendingSync: true }));
        setDriveSyncState('idle');
        if (!opts?.silent) {
          notify(
            'Aucune connexion internet : données conservées en cache local. La synchronisation reprendra automatiquement au retour du réseau.'
          );
        }
        return;
      }

      if (inFlightSyncRef.current) {
        pendingResyncRef.current = true;
        return;
      }

      inFlightSyncRef.current = true;
      setDriveBusy(true);
      setDriveSyncState('syncing');
      setDriveError(null);
      try {
        const mediaResult = await syncMediaWithDrive(token, photos, exercises);
        const payload = buildSyncPayload({
          profile,
          bookmarks,
          workouts,
          cardio,
          pedometer,
          livePedometer: getLivePedometerSyncState(),
          weights,
          glucose,
          measurements,
          photos,
          photoFolders,
          exercises,
          templates,
          alarms,
          deletedAlarmIds,
          dashboardLayout,
          settings: syncedSettings,
          photoFileMap: mediaResult.photoFileMap,
        });
        const targetFileId =
          opts && 'remoteFileOverride' in opts
            ? opts.remoteFileOverride?.id ?? null
            : driveRemoteFile?.id ?? null;

        let payloadToUpload = payload;
        let mergeNote = '';
        if (!opts?.silent && targetFileId) {
          try {
            const remotePayload = await downloadSyncPayload(token, targetFileId);
            if (remotePayload) {
              // Save a rolling safety snapshot before merging/overwriting
              void uploadSafetyBackup(token, remotePayload);
              const { payload: merged, summary } = mergeSyncPayloads(payload, remotePayload);
              const mergedLayout =
                normalizeDashboardLayout(merged.dashboardLayout) ?? dashboardLayout;
              const mergedProfileChanged =
                JSON.stringify(merged.profile) !== JSON.stringify(profile);
              const mergedLayoutChanged =
                JSON.stringify(mergedLayout) !== JSON.stringify(dashboardLayout);
              const mergedSettingsChanged =
                JSON.stringify(merged.settings ?? {}) !== JSON.stringify(syncedSettings);
              const mergedDeletedChanged =
                JSON.stringify(merged.deletedAlarmIds ?? {}) !== JSON.stringify(deletedAlarmIds);
              if (
                summary.addedFromRemote > 0 ||
                summary.updatedFromRemote > 0 ||
                mergedProfileChanged ||
                mergedLayoutChanged ||
                mergedSettingsChanged ||
                mergedDeletedChanged
              ) {
                payloadToUpload = merged;
                skipAutoSyncRef.current = true;
                if (mergedProfileChanged) setProfile(merged.profile);
                if (mergedLayoutChanged) setDashboardLayout(mergedLayout);
                if (mergedSettingsChanged) applySyncedSettings(merged.settings);
                if (mergedDeletedChanged) setDeletedAlarmIds(merged.deletedAlarmIds ?? {});
                setWorkouts(merged.workouts);
                setCardio(merged.cardio);
                setPedometer(merged.pedometer ?? []);
                setWeights(merged.weights);
                setGlucose(merged.glucose ?? []);
                setMeasurements(merged.measurements ?? []);
                setPhotos(merged.photos);
                setPhotoFolders(merged.photoFolders ?? []);
                setTemplates(merged.templates ?? []);
                if (Array.isArray(merged.alarms)) setAlarms(merged.alarms);
                setBookmarks(merged.bookmarks);
                if (merged.livePedometer) {
                  await applySyncedLivePedometer(merged.livePedometer);
                }
                mergeNote =
                  summary.addedFromRemote > 0
                    ? ` · fusion intelligente (${summary.addedFromRemote} ajout${summary.addedFromRemote > 1 ? 's' : ''})`
                    : ' · fusion intelligente';
              }
            }
          } catch {
            // Proceed with local payload upload if remote cannot be read during merge check
          }
        }

        const meta = await uploadSyncPayload(token, payloadToUpload, targetFileId);
        if (payloadToUpload.livePedometer) {
          lastUploadedLiveRef.current = {
            dateYmd: payloadToUpload.livePedometer.dateYmd,
            steps: payloadToUpload.livePedometer.steps,
            dailyGoal: payloadToUpload.livePedometer.dailyGoal ?? 10000,
            customStrideM: payloadToUpload.livePedometer.customStrideM ?? null,
          };
        }
        const cacheSnapMeta = await saveCacheSnapshot({
          profile: payloadToUpload.profile,
          exercises,
          bookmarks: payloadToUpload.bookmarks,
          workouts: payloadToUpload.workouts,
          cardio: payloadToUpload.cardio,
          pedometer: payloadToUpload.pedometer ?? [],
          weights: payloadToUpload.weights,
          glucose: payloadToUpload.glucose ?? [],
          measurements: payloadToUpload.measurements ?? [],
          photos: payloadToUpload.photos,
          photoFolders: payloadToUpload.photoFolders ?? [],
          templates: payloadToUpload.templates ?? [],
          alarms: payloadToUpload.alarms ?? [],
          deletedAlarmIds: payloadToUpload.deletedAlarmIds ?? deletedAlarmIds,
          dashboardLayout:
            normalizeDashboardLayout(payloadToUpload.dashboardLayout) ?? dashboardLayout,
          settings: payloadToUpload.settings ?? syncedSettings,
        });
        if (cacheSnapMeta) setCacheMeta(cacheSnapMeta);
        setDriveRemoteFile(meta);
        setDrivePrefs((prev) => ({
          ...prev,
          lastSyncedAt: payload.updatedAt,
          autoSync: opts?.enableAutoSync ? true : prev.autoSync,
          pendingSync: false,
        }));
        setDriveSyncState('synced');
        if (!opts?.silent) {
          const mediaParts: string[] = [];
          if (mediaResult.uploaded > 0) {
            mediaParts.push(
              `${mediaResult.uploaded} photo${mediaResult.uploaded > 1 ? 's' : ''} envoyée${mediaResult.uploaded > 1 ? 's' : ''}`
            );
          }
          if (mediaResult.deleted > 0) {
            mediaParts.push(
              `${mediaResult.deleted} photo${mediaResult.deleted > 1 ? 's' : ''} supprimée${mediaResult.deleted > 1 ? 's' : ''}`
            );
          }
          const suffix = mediaParts.length > 0 ? ` (${mediaParts.join(', ')})` : '';
          notify(
            opts?.enableAutoSync
              ? `Google Drive et cache local synchronisés${suffix}${mergeNote}. Synchronisation automatique activée.`
              : `Données synchronisées sur Google Drive et en cache local${suffix}${mergeNote}.`
          );
        }
      } catch (err) {
        const offlineFailure =
          (typeof navigator !== 'undefined' && !navigator.onLine) ||
          err instanceof TypeError;
        if (offlineFailure) {
          setDrivePrefs((prev) => (prev.pendingSync ? prev : { ...prev, pendingSync: true }));
          setDriveSyncState('idle');
          if (!opts?.silent) {
            notify(
              'Connexion perdue : données enregistrées en cache local en attendant le retour du réseau.'
            );
          }
        } else {
          setDriveSyncState('error');
          handleDriveError(err);
        }
      } finally {
        inFlightSyncRef.current = false;
        setDriveBusy(false);
        if (pendingResyncRef.current) {
          pendingResyncRef.current = false;
          window.setTimeout(() => {
            void latestUploadRef.current({ silent: true });
          }, 500);
        }
      }
    },
    [
      googleToken,
      profile,
      bookmarks,
      workouts,
      cardio,
      pedometer,
      weights,
      glucose,
      measurements,
      photos,
      photoFolders,
      exercises,
      templates,
      alarms,
      deletedAlarmIds,
      dashboardLayout,
      syncedSettings,
      applySyncedSettings,
      driveRemoteFile,
      handleDriveError,
    ]
  );

  useEffect(() => {
    latestUploadRef.current = handleUploadToDrive;
  }, [handleUploadToDrive]);

  const handleAutoPullFromDrive = useCallback(
    async (
      token: string,
      remoteFile: DriveFileMeta,
      opts?: { notifyOnChange?: boolean; enableAutoSync?: boolean }
    ) => {
      if (!token || !remoteFile) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (inFlightSyncRef.current) return;

      inFlightSyncRef.current = true;
      const hadLocalPending = drivePrefs.pendingSync;
      setDriveBusy(true);
      setDriveSyncState('syncing');
      setDriveError(null);
      try {
        const remotePayload = await downloadSyncPayload(token, remoteFile.id);
        const localPayload = buildSyncPayload({
          profile,
          bookmarks,
          workouts,
          cardio,
          pedometer,
          livePedometer: getLivePedometerSyncState(),
          weights,
          glucose,
          measurements,
          photos,
          photoFolders,
          exercises,
          templates,
          alarms,
          deletedAlarmIds,
          dashboardLayout,
          settings: syncedSettings,
        });
        // Use the last real sync timestamp when there are no unsynced local edits
        // so newer remote profile/layout/image settings win safely.
        localPayload.updatedAt = hadLocalPending
          ? new Date().toISOString()
          : (drivePrefs.lastSyncedAt ?? '');

        const { payload: merged, summary } = mergeSyncPayloads(localPayload, remotePayload);
        const mediaRestore = await restoreMediaFromDrive(token, merged);

        const lastPerf = merged.exerciseLastPerformed || {};
        const customImages = merged.customExerciseImages || {};
        const customList = Array.isArray(merged.customExercises) ? merged.customExercises : [];
        const mergedBuiltIns = INITIAL_EXERCISES.map((ex) => {
          let next = ex;
          if (lastPerf[ex.id]) next = { ...next, lastPerformedAt: lastPerf[ex.id] };
          if (customImages[ex.id]) next = { ...next, imageUrl: customImages[ex.id] };
          return next;
        });
        const existingIds = new Set(mergedBuiltIns.map((e) => e.id));
        const mergedCustom = customList
          .filter((e) => !existingIds.has(e.id))
          .map((e) => (lastPerf[e.id] ? { ...e, lastPerformedAt: lastPerf[e.id] } : e));
        const nextExercises = [...mergedCustom, ...mergedBuiltIns];
        const nextDashboardLayout =
          normalizeDashboardLayout(merged.dashboardLayout) ?? dashboardLayout;

        const profileChanged = JSON.stringify(merged.profile) !== JSON.stringify(profile);
        const bookmarksChanged =
          merged.bookmarks.length !== bookmarks.length ||
          merged.bookmarks.some((id, idx) => id !== bookmarks[idx]);
        const layoutChanged =
          JSON.stringify(nextDashboardLayout) !== JSON.stringify(dashboardLayout);
        const settingsChanged =
          Boolean(merged.settings) &&
          JSON.stringify(merged.settings) !== JSON.stringify(syncedSettings);
        const deletedChanged =
          JSON.stringify(merged.deletedAlarmIds ?? {}) !== JSON.stringify(deletedAlarmIds);
        const exercisesChanged =
          nextExercises.length !== exercises.length ||
          nextExercises.some(
            (ex, idx) =>
              ex.id !== exercises[idx]?.id ||
              ex.imageUrl !== exercises[idx]?.imageUrl ||
              ex.lastPerformedAt !== exercises[idx]?.lastPerformedAt
          );
        const recordsChanged = summary.addedFromRemote > 0 || summary.updatedFromRemote > 0;
        const hasAnyDataChange =
          recordsChanged ||
          profileChanged ||
          bookmarksChanged ||
          layoutChanged ||
          settingsChanged ||
          deletedChanged ||
          exercisesChanged;

        if (hasAnyDataChange) {
          skipAutoSyncRef.current = true;
          if (profileChanged) setProfile(merged.profile);
          if (bookmarksChanged) setBookmarks(merged.bookmarks);
          if (deletedChanged) setDeletedAlarmIds(merged.deletedAlarmIds ?? {});
          if (recordsChanged || deletedChanged) {
            if (Array.isArray(merged.alarms)) setAlarms(merged.alarms);
          }
          if (recordsChanged) {
            setWorkouts(merged.workouts);
            setCardio(merged.cardio);
            setPedometer(merged.pedometer ?? []);
            setWeights(merged.weights);
            setGlucose(merged.glucose ?? []);
            setMeasurements(merged.measurements ?? []);
            setPhotos(merged.photos);
            setPhotoFolders(merged.photoFolders ?? []);
            setTemplates(merged.templates ?? []);
          }
          if (layoutChanged) setDashboardLayout(nextDashboardLayout);
          if (settingsChanged) applySyncedSettings(merged.settings);
          if (exercisesChanged) setExercises(nextExercises);
        }
        if (merged.livePedometer) {
          await applySyncedLivePedometer(merged.livePedometer);
          if (remotePayload.livePedometer) {
            lastUploadedLiveRef.current = {
              dateYmd: remotePayload.livePedometer.dateYmd,
              steps: remotePayload.livePedometer.steps,
              dailyGoal: remotePayload.livePedometer.dailyGoal ?? 10000,
              customStrideM: remotePayload.livePedometer.customStrideM ?? null,
            };
          }
        }

        const cacheSnapMeta = await saveCacheSnapshot({
          profile: profileChanged ? merged.profile : profile,
          exercises: exercisesChanged ? nextExercises : exercises,
          bookmarks: bookmarksChanged ? merged.bookmarks : bookmarks,
          workouts: recordsChanged ? merged.workouts : workouts,
          cardio: recordsChanged ? merged.cardio : cardio,
          pedometer: recordsChanged ? (merged.pedometer ?? []) : pedometer,
          weights: recordsChanged ? merged.weights : weights,
          glucose: recordsChanged ? (merged.glucose ?? []) : glucose,
          measurements: recordsChanged ? (merged.measurements ?? []) : measurements,
          photos: recordsChanged ? merged.photos : photos,
          photoFolders: recordsChanged ? (merged.photoFolders ?? []) : photoFolders,
          templates: recordsChanged ? (merged.templates ?? []) : templates,
          alarms: recordsChanged || deletedChanged ? (merged.alarms ?? []) : alarms,
          deletedAlarmIds: deletedChanged ? (merged.deletedAlarmIds ?? {}) : deletedAlarmIds,
          dashboardLayout: layoutChanged ? nextDashboardLayout : dashboardLayout,
          settings: settingsChanged ? merged.settings : syncedSettings,
        });
        if (cacheSnapMeta) setCacheMeta(cacheSnapMeta);

        setDrivePrefs((prev) => ({
          ...prev,
          lastSyncedAt: new Date().toISOString(),
          autoSync: opts?.enableAutoSync ? true : prev.autoSync,
          pendingSync: hadLocalPending ? true : false,
        }));
        setDriveSyncState('synced');

        if (opts?.notifyOnChange) {
          const details: string[] = [];
          if (summary.addedFromRemote > 0) {
            details.push(
              `${summary.addedFromRemote} ajout${summary.addedFromRemote > 1 ? 's' : ''}`
            );
          }
          if (summary.updatedFromRemote > 0) {
            details.push(
              `${summary.updatedFromRemote} mise${summary.updatedFromRemote > 1 ? 's' : ''} à jour`
            );
          }
          if (mediaRestore.downloaded > 0) {
            details.push(
              `${mediaRestore.downloaded} photo${mediaRestore.downloaded > 1 ? 's' : ''}`
            );
          }
          if (details.length > 0) {
            notify(`Données mises à jour automatiquement depuis Google Drive (${details.join(', ')}).`);
          } else if (hasAnyDataChange) {
            notify('Données mises à jour automatiquement depuis Google Drive.');
          } else {
            notify('Connecté à Google Drive — vos données sont déjà à jour.');
          }
        }
      } catch (err) {
        const offlineFailure =
          (typeof navigator !== 'undefined' && !navigator.onLine) ||
          err instanceof TypeError;
        if (offlineFailure) {
          setDriveSyncState('idle');
        } else {
          setDriveSyncState('error');
          handleDriveError(err);
        }
      } finally {
        inFlightSyncRef.current = false;
        setDriveBusy(false);
        if (pendingResyncRef.current) {
          pendingResyncRef.current = false;
          window.setTimeout(() => {
            void latestUploadRef.current({ silent: true });
          }, 500);
        }
      }
    },
    [
      drivePrefs.pendingSync,
      drivePrefs.lastSyncedAt,
      profile,
      bookmarks,
      workouts,
      cardio,
      pedometer,
      weights,
      glucose,
      measurements,
      photos,
      photoFolders,
      exercises,
      templates,
      alarms,
      deletedAlarmIds,
      dashboardLayout,
      syncedSettings,
      applySyncedSettings,
      handleDriveError,
    ]
  );

  useEffect(() => {
    latestAutoPullRef.current = handleAutoPullFromDrive;
  }, [handleAutoPullFromDrive]);

  const handleDriveSignIn = async () => {
    setDriveSigningIn(true);
    setDriveError(null);
    const wasPendingSync = pendingSyncAfterSignInRef.current;
    pendingSyncAfterSignInRef.current = false;
    try {
      const { user, accessToken } = await signInWithGoogleDrive({
        hintEmail: googleUser?.email,
      });
      setGoogleUser(user);
      setGoogleToken(accessToken);
      const found = await findSyncFile(accessToken);
      setDriveRemoteFile(found);
      hasAutoPulledOnLaunchRef.current = true;
      if (found) {
        await handleAutoPullFromDrive(accessToken, found, {
          notifyOnChange: true,
          enableAutoSync: wasPendingSync,
        });
      } else if (wasPendingSync) {
        await handleUploadToDrive({
          enableAutoSync: true,
          tokenOverride: accessToken,
          remoteFileOverride: null,
        });
      } else {
        notify('Connecté à Google Drive.');
      }
    } catch (err) {
      handleDriveError(err);
    } finally {
      setDriveSigningIn(false);
    }
  };

  const handleQuickDriveSync = () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setDrivePrefs((prev) => (prev.pendingSync ? prev : { ...prev, pendingSync: true }));
      void saveCacheSnapshot({
        profile,
        exercises,
        bookmarks,
        workouts,
        cardio,
        pedometer,
        weights,
        glucose,
        measurements,
        photos,
        photoFolders,
        templates,
        alarms,
        deletedAlarmIds,
        dashboardLayout,
        settings: syncedSettings,
      }).then((meta) => {
        if (meta) setCacheMeta(meta);
      });
      notify(
        'Aucune connexion Wi-Fi ou mobile : données mises en cache local. La synchro démarrera automatiquement au retour du réseau.'
      );
      return;
    }
    if (!googleToken) {
      pendingSyncAfterSignInRef.current = true;
      void handleDriveSignIn();
      return;
    }
    void handleUploadToDrive({ enableAutoSync: true });
  };

  const handleDriveSignOut = async () => {
    await signOutGoogleDrive();
    hasAutoPulledOnLaunchRef.current = false;
    setGoogleUser(null);
    setGoogleToken(null);
    setDriveRemoteFile(null);
    setDriveSyncState('idle');
    setDriveError(null);
    setDrivePrefs((prev) => ({ ...prev, autoSync: false }));
    notify('Déconnecté de Google Drive.');
  };

  const handleRestoreFromDrive = async (): Promise<DriveSyncPayload | null> => {
    if (!googleToken || !driveRemoteFile) return null;
    setDriveBusy(true);
    setDriveSyncState('syncing');
    setDriveError(null);
    try {
      const payload = await downloadSyncPayload(googleToken, driveRemoteFile.id);
      const mediaRestore = await restoreMediaFromDrive(googleToken, payload);
      const nextBookmarks = Array.isArray(payload.bookmarks) ? payload.bookmarks : [];
      const nextWorkouts = Array.isArray(payload.workouts) ? payload.workouts : [];
      const nextCardio = Array.isArray(payload.cardio) ? payload.cardio : [];
      const nextPedometer = Array.isArray(payload.pedometer) ? payload.pedometer : pedometer;
      const nextWeights = Array.isArray(payload.weights) ? payload.weights : [];
      const nextGlucose = Array.isArray(payload.glucose) ? payload.glucose : glucose;
      const nextMeasurements = Array.isArray(payload.measurements)
        ? payload.measurements
        : measurements;
      const nextPhotos = Array.isArray(payload.photos) ? payload.photos : [];
      const nextPhotoFolders = Array.isArray(payload.photoFolders)
        ? payload.photoFolders
        : photoFolders;
      const nextTemplates = Array.isArray(payload.templates) ? payload.templates : templates;
      const nextAlarms = Array.isArray(payload.alarms) ? payload.alarms : alarms;
      const nextDeletedAlarmIds =
        payload.deletedAlarmIds && typeof payload.deletedAlarmIds === 'object'
          ? payload.deletedAlarmIds
          : {};
      const nextDashboardLayout =
        normalizeDashboardLayout(payload.dashboardLayout) ?? dashboardLayout;

      skipAutoSyncRef.current = true;
      setProfile(payload.profile);
      setBookmarks(nextBookmarks);
      setWorkouts(nextWorkouts);
      setCardio(nextCardio);
      if (Array.isArray(payload.pedometer)) {
        setPedometer(nextPedometer);
      }
      if (payload.livePedometer) {
        await applySyncedLivePedometer(payload.livePedometer);
        lastUploadedLiveRef.current = {
          dateYmd: payload.livePedometer.dateYmd,
          steps: payload.livePedometer.steps,
          dailyGoal: payload.livePedometer.dailyGoal ?? 10000,
          customStrideM: payload.livePedometer.customStrideM ?? null,
        };
      }
      setWeights(nextWeights);
      if (Array.isArray(payload.glucose)) {
        setGlucose(nextGlucose);
      }
      if (Array.isArray(payload.measurements)) {
        setMeasurements(nextMeasurements);
      }
      setPhotos(nextPhotos);
      if (Array.isArray(payload.photoFolders)) {
        setPhotoFolders(nextPhotoFolders);
      }
      if (Array.isArray(payload.templates)) {
        setTemplates(nextTemplates);
      }
      if (Array.isArray(payload.alarms)) {
        setAlarms(nextAlarms);
      }
      setDeletedAlarmIds(nextDeletedAlarmIds);
      if (payload.dashboardLayout) {
        setDashboardLayout(nextDashboardLayout);
      }
      if (payload.settings) {
        applySyncedSettings(payload.settings);
      }
      const lastPerf = payload.exerciseLastPerformed || {};
      const customImages = payload.customExerciseImages || {};
      const customList = Array.isArray(payload.customExercises) ? payload.customExercises : [];
      const mergedBuiltIns = INITIAL_EXERCISES.map((ex) => {
        let next = ex;
        if (lastPerf[ex.id]) next = { ...next, lastPerformedAt: lastPerf[ex.id] };
        if (customImages[ex.id]) next = { ...next, imageUrl: customImages[ex.id] };
        return next;
      });
      const existingIds = new Set(mergedBuiltIns.map((e) => e.id));
      const mergedCustom = customList
        .filter((e) => !existingIds.has(e.id))
        .map((e) => (lastPerf[e.id] ? { ...e, lastPerformedAt: lastPerf[e.id] } : e));
      const nextExercises = [...mergedCustom, ...mergedBuiltIns];
      setExercises(nextExercises);

      const cacheSnapMeta = await saveCacheSnapshot({
        profile: payload.profile,
        exercises: nextExercises,
        bookmarks: nextBookmarks,
        workouts: nextWorkouts,
        cardio: nextCardio,
        pedometer: nextPedometer,
        weights: nextWeights,
        glucose: nextGlucose,
        measurements: nextMeasurements,
        photos: nextPhotos,
        photoFolders: nextPhotoFolders,
        templates: nextTemplates,
        alarms: nextAlarms,
        deletedAlarmIds: nextDeletedAlarmIds,
        dashboardLayout: nextDashboardLayout,
        settings: payload.settings ?? syncedSettings,
      });
      if (cacheSnapMeta) setCacheMeta(cacheSnapMeta);

      setDrivePrefs((prev) => ({
        ...prev,
        lastSyncedAt: new Date().toISOString(),
        pendingSync: false,
      }));
      setDriveSyncState('synced');
      const photoMsg =
        mediaRestore.downloaded > 0
          ? ` (${mediaRestore.downloaded} photo${mediaRestore.downloaded > 1 ? 's' : ''} restaurée${mediaRestore.downloaded > 1 ? 's' : ''})`
          : '';
      notify(`Données restaurées depuis Google Drive et cache local mis à jour${photoMsg}.`);
      return payload;
    } catch (err) {
      setDriveSyncState('error');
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
      setDriveSyncState('idle');
      setDrivePrefs((prev) => ({ ...prev, autoSync: false }));
      notify('Sauvegarde Google Drive supprimée.');
    } catch (err) {
      handleDriveError(err);
    } finally {
      setDriveBusy(false);
    }
  };

  const handleExportLocalBackup = () => {
    const backup = buildLocalBackup({
      profile,
      exercises,
      bookmarks,
      workouts,
      cardio,
      pedometer,
      livePedometer: getLivePedometerSyncState(),
      weights,
      glucose,
      measurements,
      photos,
      photoFolders,
      templates,
      alarms,
      deletedAlarmIds,
      dashboardLayout,
      settings: syncedSettings,
    });
    downloadLocalBackup(backup);
    notify('Sauvegarde JSON téléchargée.');
  };

  const handleImportLocalBackup = async (file: File) => {
    try {
      const raw = await file.text();
      const parsed = parseLocalBackup(raw);
      const localAsPayload: DriveSyncPayload = {
        schemaVersion: 1,
        updatedAt: new Date().toISOString(),
        profile,
        bookmarks,
        workouts,
        cardio,
        pedometer,
        livePedometer: getLivePedometerSyncState(),
        weights,
        glucose,
        measurements,
        photos,
        photoFolders,
        customExercises: exercises.filter((e) => e.isCustom),
        customExerciseImages: {},
        exerciseLastPerformed: {},
        templates,
        alarms,
        deletedAlarmIds,
        dashboardLayout,
        settings: syncedSettings,
      };
      const incomingAsPayload: DriveSyncPayload = {
        schemaVersion: 1,
        updatedAt: parsed.exportedAt,
        profile: parsed.profile,
        bookmarks: parsed.bookmarks,
        workouts: parsed.workouts,
        cardio: parsed.cardio,
        pedometer: parsed.pedometer,
        ...(parsed.livePedometer ? { livePedometer: parsed.livePedometer } : {}),
        weights: parsed.weights,
        glucose: parsed.glucose,
        measurements: parsed.measurements,
        photos: parsed.photos,
        photoFolders: parsed.photoFolders,
        customExercises: parsed.customExercises,
        customExerciseImages: parsed.customExerciseImages,
        exerciseLastPerformed: parsed.exerciseLastPerformed,
        templates: parsed.templates,
        alarms: parsed.alarms,
        deletedAlarmIds: parsed.deletedAlarmIds,
        dashboardLayout: parsed.dashboardLayout,
        settings: parsed.settings,
      };
      const { payload: merged, summary } = mergeSyncPayloads(localAsPayload, incomingAsPayload);
      skipAutoSyncRef.current = true;
      setProfile(merged.profile);
      setBookmarks(merged.bookmarks);
      setWorkouts(merged.workouts);
      setCardio(merged.cardio);
      setPedometer(merged.pedometer ?? []);
      if (merged.livePedometer) {
        await applySyncedLivePedometer(merged.livePedometer);
      }
      setWeights(merged.weights);
      setGlucose(merged.glucose ?? []);
      setMeasurements(merged.measurements ?? []);
      setPhotos(merged.photos);
      setPhotoFolders(merged.photoFolders ?? []);
      setTemplates(merged.templates ?? []);
      if (Array.isArray(merged.alarms)) setAlarms(merged.alarms);
      setDeletedAlarmIds(merged.deletedAlarmIds ?? {});
      if (merged.dashboardLayout) {
        const nextLayout = normalizeDashboardLayout(merged.dashboardLayout);
        if (nextLayout) setDashboardLayout(nextLayout);
      }
      if (merged.settings) {
        applySyncedSettings(merged.settings);
      }
      const lastPerf = merged.exerciseLastPerformed || {};
      const customImages = merged.customExerciseImages || {};
      const mergedBuiltIns = INITIAL_EXERCISES.map((ex) => {
        let next = ex;
        if (lastPerf[ex.id]) next = { ...next, lastPerformedAt: lastPerf[ex.id] };
        if (customImages[ex.id]) next = { ...next, imageUrl: customImages[ex.id] };
        return next;
      });
      const existingIds = new Set(mergedBuiltIns.map((e) => e.id));
      const mergedCustom = (merged.customExercises || []).filter((e) => !existingIds.has(e.id));
      setExercises([...mergedCustom, ...mergedBuiltIns]);
      notify(
        `Sauvegarde importée et fusionnée (${summary.addedFromRemote} ajouté${summary.addedFromRemote > 1 ? 's' : ''}).`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur lors de l’import de la sauvegarde.');
    }
  };

  const handlePrintHealthReport = () => {
    window.print();
  };

  // Track Wi-Fi / mobile connectivity changes
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Mark pending changes when offline or before Google Drive is set up, and auto-sync when ready
  useEffect(() => {
    if (!hasMountedDataRef.current) {
      hasMountedDataRef.current = true;
      return;
    }
    if (skipAutoSyncRef.current) {
      skipAutoSyncRef.current = false;
      return;
    }
    if (!drivePrefs.autoSync || !googleToken || !driveRemoteFile || !isOnline) {
      setDrivePrefs((prev) => (prev.pendingSync ? prev : { ...prev, pendingSync: true }));
      return;
    }
    const timer = window.setTimeout(() => {
      void handleUploadToDrive({ silent: true });
    }, 1800);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, exercises, bookmarks, workouts, cardio, pedometer, weights, glucose, measurements, photos, photoFolders, templates, alarms, deletedAlarmIds, dashboardLayout, syncedSettings]);

  // Flush queued local-cache changes as soon as Wi-Fi / mobile data returns & Drive is ready
  useEffect(() => {
    if (!isOnline || !drivePrefs.pendingSync || !drivePrefs.autoSync || !googleToken || !driveRemoteFile) {
      return;
    }
    const timer = window.setTimeout(() => {
      void latestUploadRef.current({ silent: true });
    }, 900);
    return () => window.clearTimeout(timer);
  }, [isOnline, drivePrefs.pendingSync, drivePrefs.autoSync, googleToken, driveRemoteFile]);

  // Periodically auto-sync today's live pedometer steps without spamming Drive on every step
  useEffect(() => {
    if (!drivePrefs.autoSync || !googleToken || !driveRemoteFile || !isOnline) {
      return;
    }
    let timer: number | null = null;
    const scheduleUpload = (delayMs: number) => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        void latestUploadRef.current({ silent: true });
      }, delayMs);
    };

    const unsubscribe = subscribeLivePedometer((snap) => {
      const prev = lastUploadedLiveRef.current;
      const stride = snap.customStrideM ?? null;
      if (!prev) {
        if (snap.steps > 0) {
          scheduleUpload(4000);
        }
        return;
      }
      const configChanged =
        prev.dateYmd !== snap.dateYmd ||
        prev.dailyGoal !== snap.dailyGoal ||
        prev.customStrideM !== stride;
      const stepsDelta = Math.abs(snap.steps - prev.steps);
      if (configChanged) {
        scheduleUpload(3000);
      } else if (stepsDelta >= 50) {
        scheduleUpload(12000);
      }
    });

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'hidden') return;
      const snap = getLivePedometerSyncState();
      const prev = lastUploadedLiveRef.current;
      if (
        !prev ||
        prev.dateYmd !== snap.dateYmd ||
        prev.steps !== snap.steps ||
        prev.dailyGoal !== snap.dailyGoal ||
        prev.customStrideM !== (snap.customStrideM ?? null)
      ) {
        void latestUploadRef.current({ silent: true });
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      if (timer !== null) window.clearTimeout(timer);
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [drivePrefs.autoSync, googleToken, driveRemoteFile, isOnline]);

  const hasOngoingSession = Boolean(workoutStartedAt);

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#111827] flex flex-col">
      {/* Top Bar Contract: [Wordmark] — [5 single-line nav links] — [Drive + Install + primary action] */}
      <header className="sticky top-0 z-30 pt-safe bg-white/95 backdrop-blur-md border-b border-[#E5E9F0]">
        <div className="w-full h-14 md:h-16 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
          {/* Zone 1: Brand wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            aria-label="Kinetik — Accueil"
            className="inline-flex items-center shrink-0 cursor-pointer"
          >
            <img
              src="/kinetik-wordmark.png"
              alt="Kinetik"
              width={134}
              height={42}
              className="h-8 sm:h-9 md:h-10 w-auto object-contain shrink-0"
            />
          </button>

          {/* Zone 2: Clean single-line typography nav links (desktop) */}
          <nav
            aria-label="Navigation principale"
            className="hidden md:flex items-center gap-5 lg:gap-7 text-sm font-medium"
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
                    <span className="inline-flex items-center gap-1.5">
                      {item.label}
                      {item.id === 'cardio' && cardioLiveActive && (
                        <span
                          className="w-2 h-2 rounded-full bg-[#15803D] animate-pulse"
                          aria-label="Séance cardio en cours"
                        />
                      )}
                    </span>
                  )}
                  {active && (
                    <span className="absolute left-0 right-0 -bottom-[19px] h-0.5 bg-[#DC3B2A]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: PWA install, daily thought bulb & primary action */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={handleOpenDailyThought}
              aria-label={
                dailyThoughtRead
                  ? 'Pensée psychologique du jour'
                  : 'Nouvelle pensée psychologique du jour'
              }
              title={
                dailyThoughtRead
                  ? 'Revoir la pensée du jour'
                  : 'Une nouvelle pensée du jour vous attend'
              }
              className="daily-bulb-btn relative w-9 h-9 sm:w-10 sm:h-10 bg-transparent border-0 p-0 inline-flex items-center justify-center shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded-full transition-transform active:scale-95 hover:scale-105"
            >
              {!dailyThoughtRead && (
                <span
                  aria-hidden="true"
                  className="daily-bulb-halo absolute -inset-1 rounded-full pointer-events-none"
                />
              )}
              <img
                src="/assets/daily-thought-bulb.png"
                alt=""
                width={38}
                height={38}
                className={`relative w-8 h-8 sm:w-9 sm:h-9 object-contain select-none pointer-events-none ${
                  dailyThoughtRead ? 'daily-bulb-read' : 'daily-bulb-lit'
                }`}
              />
            </button>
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
      <main className="flex-1 w-full px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6 pb-24 md:pb-8">
        {storageError && (
          <div
            role="alert"
            className="mb-4 p-3.5 rounded-2xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B] flex items-start justify-between gap-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC3B2A]" />
              <span>{storageError.message}</span>
            </div>
            <button
              type="button"
              aria-label="Fermer l’alerte de stockage"
              onClick={() => {
                clearLastStorageError();
                setStorageError(null);
              }}
              className="text-[#991B1B] hover:text-[#7F1D1D] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        <div key={activeTab} className="animate-fade-in">
          <ErrorBoundary scope="tab" resetKey={activeTab}>
          {activeTab === 'dashboard' && (
            <DashboardView
              profile={profile}
              exercises={exercises}
              workouts={workouts}
              templates={templates}
              cardio={cardio}
              pedometer={pedometer}
              weights={weights}
              glucose={glucose}
              photos={photos}
              onNavigate={setActiveTab}
              onStartWorkout={handleStartWorkout}
              onStartFromTemplate={handleStartFromTemplate}
              onManageLists={() => {
                setExerciseSubTab('lists');
                setActiveTab('exercises');
              }}
              onDeleteWorkoutSets={handleDeleteWorkoutSets}
              glucoseBtStatus={glucoseBtStatus}
              pairedGlucoseName={pairedGlucoseName}
              glucoseAutoDetect={glucoseAutoDetect}
              onReadGlucoseAll={handleReadAllGlucose}
              dashboardLayout={dashboardLayout}
              onDashboardLayoutChange={setDashboardLayout}
              onUpdateWeeklyWorkoutGoal={(goal) =>
                setProfile((prev) => ({ ...prev, weeklyWorkoutGoal: goal }))
              }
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
                distanceUnit={profile.distanceUnit ?? 'm'}
                lengthUnit={profile.lengthUnit ?? 'cm'}
                latestWeightKg={
                  weights.length > 0
                    ? [...weights].sort((a, b) => b.date.localeCompare(a.date))[0]?.weightKg
                    : undefined
                }
                weeklyCardioMinGoal={profile.weeklyCardioMinGoal}
                onUpdateWeeklyCardioGoal={(goalMin) =>
                  setProfile((prev) => ({ ...prev, weeklyCardioMinGoal: goalMin }))
                }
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
                glucose={glucose}
                measurements={measurements}
                profile={profile}
                onAddWeight={handleAddWeight}
                onBulkAddWeights={handleBulkAddWeights}
                onDeleteWeight={handleDeleteWeight}
                onDeleteWeights={handleDeleteWeights}
                onAddGlucose={handleAddGlucose}
                onBulkAddGlucose={handleBulkAddGlucose}
                onDeleteGlucose={handleDeleteGlucose}
                onDeleteGlucoseBulk={handleDeleteGlucoseBulk}
                onAddMeasurement={handleAddMeasurement}
                onUpdateMeasurement={handleUpdateMeasurement}
                onDeleteMeasurement={handleDeleteMeasurement}
                onUpdateProfile={setProfile}
                healthTab={healthTab}
                onChangeHealthTab={setHealthTab}
                glucoseBtProps={{
                  btStatus: glucoseBtStatus,
                  liveReading: glucoseLiveReading,
                  pairedDeviceName: pairedGlucoseName,
                  autoDetectEnabled: glucoseAutoDetect,
                  onToggleAutoDetect: handleToggleGlucoseAutoDetect,
                  onConnectWeb: () => void handleConnectGlucoseWeb(),
                  onConnectNative: (device) => void handleConnectGlucoseNative(device),
                  onDisconnect: handleDisconnectGlucose,
                  onRequestAllRecords: handleReadAllGlucose,
                  onRequestLatestRecord: handleReadLatestGlucose,
                  onForgetDevice: handleForgetGlucose,
                  onPauseAutoDetect: handlePauseGlucoseAutoDetect,
                  onResumeAutoDetect: handleResumeGlucoseAutoDetect,
                }}
              />
            )}

            {activeTab === 'photos' && (
              <PhotosView
                photos={photos}
                folders={photoFolders}
                weights={weights}
                unit={profile.unit}
                onAddPhoto={handleAddPhoto}
                onDeletePhoto={handleDeletePhoto}
                onDeletePhotos={handleDeletePhotos}
                onCreateFolder={handleCreatePhotoFolder}
                onRenameFolder={handleRenamePhotoFolder}
                onDeleteFolder={handleDeletePhotoFolder}
                onMovePhotosToFolder={handleMovePhotosToFolder}
              />
            )}

            {activeTab === 'alarms' && (
              <AlarmsView
                alarms={alarms}
                timeFormat={profile.timeFormat ?? '24h'}
                nativeStatus={nativeAlarmStatus}
                onRequestExactAlarm={handleRequestExactAlarm}
                onRequestNativeNotifications={handleRequestNativeAlarmNotifications}
                onRequestBatteryOpt={handleRequestNativeAlarmBatteryOpt}
                onRequestFullScreenIntent={handleRequestFullScreenIntent}
                onRequestOverlayPermission={handleRequestOverlayPermission}
                onAddAlarm={handleAddAlarm}
                onUpdateAlarm={handleUpdateAlarm}
                onDeleteAlarm={handleDeleteAlarm}
                onToggleAlarm={handleToggleAlarm}
                onToggleSkipDate={handleToggleSkipAlarmDate}
                onAddBatchAlarms={handleAddBatchAlarms}
                onTestAlarm={handleTestAlarm}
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
                onChangeDistanceUnit={(distanceUnit) => {
                  setProfile((prev) => ({ ...prev, distanceUnit }));
                  notify(
                    `Unité de distance définie sur ${distanceUnit === 'm' ? 'mètres (m)' : 'pieds (pi)'}.`
                  );
                }}
                onChangeLengthUnit={(lengthUnit) => {
                  setProfile((prev) => ({ ...prev, lengthUnit }));
                  notify(
                    `Unité de longueur définie sur ${lengthUnit === 'cm' ? 'centimètres (cm)' : 'pouces (po)'}.`
                  );
                }}
                onChangeTimeFormat={(timeFormat) => {
                  setTimeFormatPreference(timeFormat);
                  setProfile((prev) => ({ ...prev, timeFormat }));
                  notify(
                    `Format de l’heure défini sur ${timeFormat === '12h' ? '12h (AM/PM)' : '24h (AM/PM)'}.`
                  );
                }}
                onChangeTheme={(theme) => {
                  setProfile((prev) => ({ ...prev, theme }));
                  notify(
                    `Thème défini sur ${
                      theme === 'dark' ? 'sombre' : theme === 'system' ? 'système' : 'clair'
                    }.`
                  );
                }}
                onExportLocalBackup={handleExportLocalBackup}
                onImportLocalBackup={handleImportLocalBackup}
                onPrintHealthReport={handlePrintHealthReport}
                onOpenReleaseNotes={() => setReleaseNotesOpen(true)}
                cacheMeta={cacheMeta}
                onRefreshCache={handleRefreshCache}
                driveProps={{
                  user: googleUser,
                  hasActiveToken: Boolean(googleToken),
                  timeFormat: profile.timeFormat,
                  isOnline,
                  pendingSync: drivePrefs.pendingSync,
                  isSigningIn: driveSigningIn,
                  isBusy: driveBusy,
                  syncState: driveSyncState,
                  remoteFile: driveRemoteFile,
                  lastSyncedAt: drivePrefs.lastSyncedAt,
                  error: driveError,
                  autoSyncEnabled: drivePrefs.autoSync,
                  localSummary: {
                    workouts: workouts.length,
                    cardio: cardio.length,
                    pedometer: pedometer.length,
                    weights: weights.length,
                    glucose: glucose.length,
                    measurements: measurements.length,
                    photos: photos.length,
                    alarms: alarms.length,
                    bookmarks: bookmarks.length,
                    customExercises: exercises.filter((e) => e.isCustom).length,
                  },
                  onSignIn: () => void handleDriveSignIn(),
                  onQuickSync: handleQuickDriveSync,
                  onSignOut: () => void handleDriveSignOut(),
                  onCheckRemote: () => void checkDriveFile(),
                  onUploadToDrive: () => handleUploadToDrive({ enableAutoSync: true }),
                  onRestoreFromDrive: handleRestoreFromDrive,
                  onDeleteRemote: handleDeleteRemoteDrive,
                  onToggleAutoSync: (next) =>
                    setDrivePrefs((prev) => ({ ...prev, autoSync: next })),
                }}
              />
            )}
          </Suspense>
          </ErrorBoundary>
        </div>
      </main>

      {/* Mobile Bottom Tab Bar (60px height + 56px header = 116px <= 15% cap) */}
      <nav
        aria-label="Navigation mobile"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-[60px] pb-safe bg-white/95 backdrop-blur-md border-t border-[#E5E9F0] grid grid-cols-7 items-center"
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
              <span className="relative inline-flex items-center justify-center">
                {item.iconSrc ? (
                  <span
                    aria-hidden="true"
                    className="w-[22px] h-[22px] inline-block bg-current sante-icon-mask"
                  />
                ) : (
                  <Icon className="w-5 h-5" strokeWidth={active ? 2.2 : 1.8} />
                )}
                {item.id === 'cardio' && cardioLiveActive && (
                  <span
                    className="w-2 h-2 rounded-full bg-[#15803D] animate-pulse absolute -top-0.5 -right-1"
                    aria-label="Séance cardio en cours"
                  />
                )}
              </span>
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
            workouts={workouts}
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

        {ringingAlarm && (
          <AlarmRingingModal
            alarm={ringingAlarm}
            isTest={ringingIsTest}
            audioBlocked={ringingAudioBlocked}
            onEnableAudio={handleEnableRingingAudio}
            timeFormat={profile.timeFormat ?? '24h'}
            onSnooze={handleSnoozeAlarm}
            onDismiss={handleDismissAlarm}
          />
        )}

        {dailyThoughtOpen && (
          <DailyThoughtModal
            isOpen={dailyThoughtOpen}
            onClose={() => setDailyThoughtOpen(false)}
          />
        )}
      </Suspense>

      {/* Automatic PWA updates & offline status */}
      <AutoUpdateHandler />

      {/* Printable PDF health & training summary report */}
      <HealthReportPrint
        profile={profile}
        workouts={workouts}
        cardio={cardio}
        weights={weights}
        glucose={glucose}
      />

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
