import { DEFAULT_BOOKMARKED_IDS, INITIAL_EXERCISES } from '../data/exercises';
import type {
  CardioSession,
  Exercise,
  GlucoseEntry,
  PedometerEntry,
  PhotoFolder,
  ProgressPhoto,
  UserProfile,
  WeightEntry,
  WorkoutSession,
  WorkoutTemplate,
} from '../types';

const KEYS = {
  profile: 'kinetik_profile_v1',
  exercises: 'kinetik_exercises_v1',
  bookmarks: 'kinetik_bookmarks_v1',
  workouts: 'kinetik_workouts_v1',
  cardio: 'kinetik_cardio_v1',
  pedometer: 'kinetik_pedometer_v1',
  weights: 'kinetik_weights_v1',
  glucose: 'kinetik_glucose_v1',
  photos: 'kinetik_photos_v1',
  photoFolders: 'kinetik_photo_folders_v1',
  templates: 'kinetik_templates_v1',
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

function writeJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // quota or private browsing
  }
}

export function loadProfile(): UserProfile {
  return { ...DEFAULT_PROFILE, ...readJson<Partial<UserProfile>>(KEYS.profile, {}) };
}
export function saveProfile(profile: UserProfile): void {
  writeJson(KEYS.profile, profile);
}

export function loadExercises(): Exercise[] {
  const saved = readJson<Exercise[] | null>(KEYS.exercises, null);
  if (!saved || !Array.isArray(saved)) return INITIAL_EXERCISES;
  // Ensure all extracted user-screenshot exercises stay available and migrate legacy 'jambes' id + .png -> .jpg
  const normalized = saved.map((e) => {
    let next = e;
    if ((next.muscleGroup as string) === 'jambes') {
      next = { ...next, muscleGroup: 'quadriceps' as const };
    }
    if (next.imageUrl && /^\/assets\/exercises\/[^/]+\.png$/i.test(next.imageUrl)) {
      next = { ...next, imageUrl: next.imageUrl.replace(/\.png$/i, '.jpg') };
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
export function saveExercises(exercises: Exercise[]): void {
  writeJson(KEYS.exercises, exercises);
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
