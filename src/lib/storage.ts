import { DEFAULT_BOOKMARKED_IDS, INITIAL_EXERCISES } from '../data/exercises';
import type {
  CardioSession,
  Exercise,
  ProgressPhoto,
  UserProfile,
  WeightEntry,
  WorkoutSession,
} from '../types';

const KEYS = {
  profile: 'kineform_profile_v1',
  exercises: 'kineform_exercises_v1',
  bookmarks: 'kineform_bookmarks_v1',
  workouts: 'kineform_workouts_v1',
  cardio: 'kineform_cardio_v1',
  weights: 'kineform_weights_v1',
  photos: 'kineform_photos_v1',
};

export const DEFAULT_PROFILE: UserProfile = {
  name: 'Mon profil',
  heightCm: 178,
  targetWeightKg: 76,
  unit: 'kg',
  weeklyWorkoutGoal: 4,
  weeklyCardioMinGoal: 120,
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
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
  // Ensure all extracted user-screenshot exercises stay available and migrate legacy 'jambes' id
  const normalized = saved.map((e) =>
    (e.muscleGroup as string) === 'jambes' ? { ...e, muscleGroup: 'quadriceps' as const } : e
  );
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

export function loadWeights(): WeightEntry[] {
  return readJson<WeightEntry[]>(KEYS.weights, []);
}
export function saveWeights(entries: WeightEntry[]): void {
  writeJson(KEYS.weights, entries);
}

export function loadPhotos(): ProgressPhoto[] {
  return readJson<ProgressPhoto[]>(KEYS.photos, []);
}
export function savePhotos(photos: ProgressPhoto[]): void {
  writeJson(KEYS.photos, photos);
}
