import { DEFAULT_BOOKMARKED_IDS, INITIAL_EXERCISES } from '../data/exercises';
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

import { emitStorageError } from './storageEvents';

const KEYS = {
  profile: 'kinetik_profile_v1',
  exercises: 'kinetik_exercises_v1',
  exercisesDelta: 'kinetik_exercises_delta_v1',
  bookmarks: 'kinetik_bookmarks_v1',
  workouts: 'kinetik_workouts_v1',
  cardio: 'kinetik_cardio_v1',
  pedometer: 'kinetik_pedometer_v1',
  weights: 'kinetik_weights_v1',
  glucose: 'kinetik_glucose_v1',
  measurements: 'kinetik_measurements_v1',
  photos: 'kinetik_photos_v1',
  photoFolders: 'kinetik_photo_folders_v1',
  templates: 'kinetik_templates_v1',
  alarms: 'kinetik_alarms_v1',
  deletedAlarmIds: 'kinetik_deleted_alarms_v1',
};

const LEGACY_KEYS: Record<string, string> = {
  kinetik_profile_v1: 'kineform_profile_v1',
  kinetik_exercises_v1: 'kineform_exercises_v1',
  kinetik_bookmarks_v1: 'kineform_bookmarks_v1',
  kinetik_workouts_v1: 'kineform_workouts_v1',
  kinetik_cardio_v1: 'kineform_cardio_v1',
  kinetik_weights_v1: 'kineform_weights_v1',
  kinetik_photos_v1: 'kineform_photos_v1',
};

export const DEFAULT_PROFILE: UserProfile = {
  name: 'Mon profil',
  heightCm: 178,
  targetWeightKg: 76,
  unit: 'kg',
  distanceUnit: 'm',
  lengthUnit: 'cm',
  weeklyWorkoutGoal: 4,
  weeklyCardioMinGoal: 120,
};

function readJson<T>(key: string, fallback: T): T {
  try {
    let raw = localStorage.getItem(key);
    if (!raw && LEGACY_KEYS[key]) {
      const legacy = localStorage.getItem(LEGACY_KEYS[key]);
      if (legacy) {
        localStorage.setItem(key, legacy);
        raw = legacy;
      }
    }
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    emitStorageError(key, err);
    return false;
  }
}

export function loadProfile(): UserProfile {
  return { ...DEFAULT_PROFILE, ...readJson<Partial<UserProfile>>(KEYS.profile, {}) };
}
export function saveProfile(profile: UserProfile): void {
  writeJson(KEYS.profile, profile);
}

const REMOVED_EXERCISE_IDS = new Set([
  'lying-neck-extension',
  'neck-flexor-and-rotational-stretch',
  'neck-extensor-and-rotational-stretch',
  'lying-neck-flexion',
  'forward-flexion-neck-stretch',
  'side-neck-stretch',
  'neck-extension-stretch',
  'neck-circle-stretch',
  'weighted-side-lying-side-neck-raise',
  'neck-side-stretch',
  'rotating-neck-stretch',
  'seated-neck-extension',
  'chin-tuck',
  'lying-neck-extension-stretch',
  'diagonal-flexion-neck-stretch',
  'neck-bridge-prone',
  'lying-neck-extensor-stretch',
  'weighted-lying-neck-head-twist',
  'front-and-back-neck-stretch',
  'sitting-neck-flexion-stretch',
  'weighted-lying-neck-flexion',
  'lying-chin-tucks',
  'weighted-lying-side-neck-raise',
  'side-push-neck-stretch',
  'weighted-lying-neck-side-to-side',
  'weighted-standing-neck-extension',
  'prone-cervical-extension',
  'chin-tuck-against-the-wall',
  'neck-side-stretch-female',
  'neck-protraction-stretch',
  'lever-neck-extension',
  'lever-neck-left-side-flexion',
  'cable-seated-neck-extension',
  'roll-neck-rotation-lying-on-floor',
  'weighted-lying-neck-extension',
  'seated-flexion-and-extension-neck',
  'extension-and-inclination-neck',
  'chin-tuck-female',
  'prone-cervical-extension-isometric',
  'seated-neck-stretch',
  'lever-neck-right-side-flexion',
  'neck-flexor-stretch',
  'posterior-neck-isometric',
  'cable-seated-neck-flexion',
  'weighted-lying-side-lifting-head',
  'superman-floor-touch',
  'roll-neck-decompress-lying-on-floor',
  'standing-side-neck-stretch-female',
  'roll-neck-decompress-lying-on-floor-female',
  'seated-chin-tuck',
  'lying-chin-tuck-raise',
  'five-sec-fist-against-chin',
  'tiger-tail-neck',
  'neck-stretch-with-hand-assisted-female',
  'sternocleidomastoid',
  'roll-neck-rotation-lying-on-floor-female',
  'lying-scalene-muscles-activation-female',
  'head-full-rotation-fpov',
  // Removed cardio exercises
  'cardio-tapis-roulant-compact',
  'cardio-elliptique-compact',
  'cardio-elliptique-cross-trainer',
  'cardio-escalier-cardio-incline',
  'cardio-elliptique-roue-arriere',
  'cardio-tapis-incurve-course',
  'cardio-velo-semi-allonge-confort',
]);

export function normalizeExercises(saved: Exercise[] | null | undefined): Exercise[] {
  if (!saved || !Array.isArray(saved)) return INITIAL_EXERCISES;
  // Ensure all extracted user-screenshot exercises stay available and migrate legacy 'jambes' id + .png -> .jpg
  const normalized = saved
    .filter((e) => !(REMOVED_EXERCISE_IDS.has(e.id) && !e.isCustom && !e.imageUrl?.startsWith('idb:')))
    .map((e) => {
      let next = e;
      if ((next.muscleGroup as string) === 'jambes') {
        next = { ...next, muscleGroup: 'quadriceps' as const };
      }
      if (next.imageUrl && /^\/assets\/exercises\/[^/]+\.png$/i.test(next.imageUrl)) {
        next = { ...next, imageUrl: next.imageUrl.replace(/\.png$/i, '.jpg') };
      }
      if ((next.equipment as string) === 'Machine cardio' || (next.muscleGroup === 'cardio' && !next.isCustom)) {
        next = { ...next, equipment: 'Cardio' as const };
      }
      return next;
    });
  const byId = new Map(normalized.map((e) => [e.id, e]));
  for (const seed of INITIAL_EXERCISES) {
    if (!byId.has(seed.id)) {
      byId.set(seed.id, seed);
    } else if (seed.isFromUserScreenshot && !byId.get(seed.id)?.imageUrl) {
      byId.set(seed.id, { ...byId.get(seed.id)!, imageUrl: seed.imageUrl, isFromUserScreenshot: true });
    }
  }
  return Array.from(byId.values());
}

export interface ExercisesDelta {
  version: 1;
  customExercises: Exercise[];
  imageOverrides: Record<string, string>;
  lastPerformed: Record<string, string>;
  removedBuiltInIds: string[];
}

const BUILTIN_BY_ID = new Map(INITIAL_EXERCISES.map((ex) => [ex.id, ex]));

export function buildExercisesDelta(exercises: Exercise[]): ExercisesDelta {
  const customExercises: Exercise[] = [];
  const imageOverrides: Record<string, string> = {};
  const lastPerformed: Record<string, string> = {};
  const presentIds = new Set<string>();

  for (const ex of exercises) {
    presentIds.add(ex.id);
    if (ex.lastPerformedAt) {
      lastPerformed[ex.id] = ex.lastPerformedAt;
    }
    const builtIn = BUILTIN_BY_ID.get(ex.id);
    if (!builtIn || ex.isCustom) {
      customExercises.push(ex);
    } else if (ex.imageUrl && ex.imageUrl !== builtIn.imageUrl) {
      imageOverrides[ex.id] = ex.imageUrl;
    }
  }

  const removedBuiltInIds: string[] = [];
  for (const builtIn of INITIAL_EXERCISES) {
    if (!presentIds.has(builtIn.id)) {
      removedBuiltInIds.push(builtIn.id);
    }
  }

  return {
    version: 1,
    customExercises,
    imageOverrides,
    lastPerformed,
    removedBuiltInIds,
  };
}

export function applyExercisesDelta(delta: Partial<ExercisesDelta> | null | undefined): Exercise[] {
  if (!delta) return INITIAL_EXERCISES;
  const removed = new Set(Array.isArray(delta.removedBuiltInIds) ? delta.removedBuiltInIds : []);
  const imageOverrides =
    delta.imageOverrides && typeof delta.imageOverrides === 'object' ? delta.imageOverrides : {};
  const lastPerformed =
    delta.lastPerformed && typeof delta.lastPerformed === 'object' ? delta.lastPerformed : {};
  const customList = Array.isArray(delta.customExercises) ? delta.customExercises : [];

  const builtIns = INITIAL_EXERCISES.filter((ex) => !removed.has(ex.id)).map((ex) => {
    const img = imageOverrides[ex.id];
    const perf = lastPerformed[ex.id];
    if (!img && !perf) return ex;
    return {
      ...ex,
      ...(img ? { imageUrl: img } : {}),
      ...(perf ? { lastPerformedAt: perf } : {}),
    };
  });

  const builtInIds = new Set(builtIns.map((e) => e.id));
  const customs = customList
    .filter((ex) => ex && !builtInIds.has(ex.id))
    .map((ex) => (lastPerformed[ex.id] ? { ...ex, lastPerformedAt: lastPerformed[ex.id] } : ex));

  return [...customs, ...builtIns];
}

export function loadExercises(): Exercise[] {
  const delta = readJson<Partial<ExercisesDelta> | null>(KEYS.exercisesDelta, null);
  if (delta && delta.version === 1) {
    return applyExercisesDelta(delta);
  }
  const legacySaved = readJson<Exercise[] | null>(KEYS.exercises, null);
  const normalized = normalizeExercises(legacySaved);
  if (legacySaved && Array.isArray(legacySaved)) {
    const migrated = writeJson(KEYS.exercisesDelta, buildExercisesDelta(normalized));
    if (migrated) {
      try {
        localStorage.removeItem(KEYS.exercises);
        localStorage.removeItem(LEGACY_KEYS[KEYS.exercises]);
      } catch {
        // ignore cleanup errors
      }
    }
  }
  return normalized;
}
export function saveExercises(exercises: Exercise[]): void {
  writeJson(KEYS.exercisesDelta, buildExercisesDelta(exercises));
}

export function loadBookmarks(): string[] {
  return readJson<string[]>(KEYS.bookmarks, DEFAULT_BOOKMARKED_IDS);
}
export function saveBookmarks(ids: string[]): void {
  writeJson(KEYS.bookmarks, ids);
}

export function loadWorkouts(): WorkoutSession[] {
  return readJson<WorkoutSession[]>(KEYS.workouts, []);
}
export function saveWorkouts(sessions: WorkoutSession[]): void {
  writeJson(KEYS.workouts, sessions);
}

export function loadCardio(): CardioSession[] {
  return readJson<CardioSession[]>(KEYS.cardio, []);
}
export function saveCardio(sessions: CardioSession[]): void {
  writeJson(KEYS.cardio, sessions);
}

export function loadPedometer(): PedometerEntry[] {
  return readJson<PedometerEntry[]>(KEYS.pedometer, []);
}
export function savePedometer(entries: PedometerEntry[]): void {
  writeJson(KEYS.pedometer, entries);
}

export function loadWeights(): WeightEntry[] {
  return readJson<WeightEntry[]>(KEYS.weights, []);
}
export function saveWeights(entries: WeightEntry[]): void {
  writeJson(KEYS.weights, entries);
}

export function loadGlucose(): GlucoseEntry[] {
  const saved = readJson<GlucoseEntry[]>(KEYS.glucose, []);
  return Array.isArray(saved) ? saved : [];
}
export function saveGlucose(entries: GlucoseEntry[]): void {
  writeJson(KEYS.glucose, entries);
}

export function loadMeasurements(): BodyMeasurementEntry[] {
  const saved = readJson<BodyMeasurementEntry[]>(KEYS.measurements, []);
  return Array.isArray(saved) ? saved : [];
}
export function saveMeasurements(entries: BodyMeasurementEntry[]): void {
  writeJson(KEYS.measurements, entries);
}

export function loadPhotos(): ProgressPhoto[] {
  return readJson<ProgressPhoto[]>(KEYS.photos, []);
}
export function savePhotos(photos: ProgressPhoto[]): void {
  writeJson(KEYS.photos, photos);
}

export function loadPhotoFolders(): PhotoFolder[] {
  const saved = readJson<PhotoFolder[]>(KEYS.photoFolders, []);
  return Array.isArray(saved) ? saved : [];
}
export function savePhotoFolders(folders: PhotoFolder[]): void {
  writeJson(KEYS.photoFolders, folders);
}

export function loadTemplates(): WorkoutTemplate[] {
  const saved = readJson<WorkoutTemplate[]>(KEYS.templates, []);
  return Array.isArray(saved) ? saved : [];
}
export function saveTemplates(templates: WorkoutTemplate[]): void {
  writeJson(KEYS.templates, templates);
}

export function loadAlarms(): SmartAlarm[] {
  const saved = readJson<SmartAlarm[]>(KEYS.alarms, []);
  return Array.isArray(saved) ? saved : [];
}
export function saveAlarms(alarms: SmartAlarm[]): void {
  writeJson(KEYS.alarms, alarms);
}

export function loadDeletedAlarmIds(): Record<string, string> {
  const saved = readJson<Record<string, string>>(KEYS.deletedAlarmIds, {});
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
}
export function saveDeletedAlarmIds(map: Record<string, string>): void {
  writeJson(KEYS.deletedAlarmIds, map);
}
