import type {
  BodyMeasurementEntry,
  CardioSession,
  Exercise,
  GlucoseEntry,
  PedometerEntry,
  PhotoFolder,
  ProgressPhoto,
  SmartAlarm,
  UserProfile,
  WeightEntry,
  WorkoutSession,
  WorkoutTemplate,
} from '../types';
import type { DashboardLayoutState } from '../components/dashboard/widgetConfig';
import type { SyncedSettings } from './googleDriveSync';

const DB_NAME = 'kinetik_data_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';
const SNAPSHOT_KEY = 'app_state_v1';
const META_KEY = 'kinetik_cache_meta_v1';

export interface CachedAppSnapshot {
  version: 1;
  cachedAt: string; // ISO
  profile: UserProfile;
  exercises: Exercise[];
  bookmarks: string[];
  workouts: WorkoutSession[];
  cardio: CardioSession[];
  pedometer: PedometerEntry[];
  weights: WeightEntry[];
  glucose: GlucoseEntry[];
  measurements?: BodyMeasurementEntry[];
  photos: ProgressPhoto[];
  photoFolders?: PhotoFolder[];
  templates: WorkoutTemplate[];
  alarms?: SmartAlarm[];
  deletedAlarmIds?: Record<string, string>;
  dashboardLayout?: DashboardLayoutState;
  settings?: SyncedSettings;
}

export interface CacheMeta {
  cachedAt: string;
  counts: {
    workouts: number;
    cardio: number;
    pedometer: number;
    weights: number;
    glucose: number;
    measurements?: number;
    photos: number;
    photoFolders?: number;
    customExercises: number;
    templates: number;
    alarms?: number;
  };
}

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB non disponible'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Erreur ouverture cache'));
  });
}

export async function saveCacheSnapshot(
  snapshot: Omit<CachedAppSnapshot, 'version' | 'cachedAt'>
): Promise<CacheMeta | null> {
  const cachedAt = new Date().toISOString();
  const full: CachedAppSnapshot = {
    version: 1,
    cachedAt,
    ...snapshot,
  };
  const meta: CacheMeta = {
    cachedAt,
    counts: {
      workouts: snapshot.workouts.length,
      cardio: snapshot.cardio.length,
      pedometer: snapshot.pedometer.length,
      weights: snapshot.weights.length,
      glucose: snapshot.glucose.length,
      measurements: snapshot.measurements?.length ?? 0,
      photos: snapshot.photos.length,
      photoFolders: snapshot.photoFolders?.length ?? 0,
      customExercises: snapshot.exercises.filter((e) => e.isCustom).length,
      templates: snapshot.templates.length,
      alarms: snapshot.alarms?.length ?? 0,
    },
  };

  try {
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    // ignore quota issues on localStorage; IndexedDB below handles large caches
  }

  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(full, SNAPSHOT_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Erreur écriture cache'));
      };
    });
    return meta;
  } catch {
    return null;
  }
}

export async function loadCacheSnapshot(): Promise<CachedAppSnapshot | null> {
  try {
    const db = await openCacheDb();
    return await new Promise<CachedAppSnapshot | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(SNAPSHOT_KEY);
      req.onsuccess = () => {
        db.close();
        const val = req.result as CachedAppSnapshot | undefined;
        resolve(val && typeof val === 'object' && val.profile ? val : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

export function readCacheMeta(): CacheMeta | null {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheMeta;
    return parsed && typeof parsed.cachedAt === 'string' ? parsed : null;
  } catch {
    return null;
  }
}
