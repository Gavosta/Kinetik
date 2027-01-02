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
import type { LivePedometerSyncState, SyncedSettings } from './googleDriveSync';

export interface LocalBackupFile {
  app: 'Kinetik';
  schemaVersion: 1;
  exportedAt: string;
  profile: UserProfile;
  bookmarks: string[];
  workouts: WorkoutSession[];
  cardio: CardioSession[];
  pedometer: PedometerEntry[];
  livePedometer?: LivePedometerSyncState;
  weights: WeightEntry[];
  glucose: GlucoseEntry[];
  measurements: BodyMeasurementEntry[];
  photos: ProgressPhoto[];
  photoFolders: PhotoFolder[];
  customExercises: Exercise[];
  customExerciseImages: Record<string, string>;
  exerciseLastPerformed: Record<string, string>;
  templates: WorkoutTemplate[];
  alarms?: SmartAlarm[];
  deletedAlarmIds?: Record<string, string>;
  dashboardLayout?: DashboardLayoutState;
  settings?: SyncedSettings;
}

export function buildLocalBackup(state: {
  profile: UserProfile;
  exercises: Exercise[];
  bookmarks: string[];
  workouts: WorkoutSession[];
  cardio: CardioSession[];
  pedometer: PedometerEntry[];
  livePedometer?: LivePedometerSyncState;
  weights: WeightEntry[];
  glucose: GlucoseEntry[];
  measurements: BodyMeasurementEntry[];
  photos: ProgressPhoto[];
  photoFolders: PhotoFolder[];
  templates: WorkoutTemplate[];
  alarms?: SmartAlarm[];
  deletedAlarmIds?: Record<string, string>;
  dashboardLayout?: DashboardLayoutState;
  settings?: SyncedSettings;
}): LocalBackupFile {
  const customExercises = state.exercises.filter((e) => e.isCustom);
  const customExerciseImages: Record<string, string> = {};
  const exerciseLastPerformed: Record<string, string> = {};

  for (const ex of state.exercises) {
    if (ex.lastPerformedAt) exerciseLastPerformed[ex.id] = ex.lastPerformedAt;
    if (!ex.isCustom && ex.imageUrl?.startsWith('idb:')) {
      customExerciseImages[ex.id] = ex.imageUrl;
    }
  }

  return {
    app: 'Kinetik',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    profile: state.profile,
    bookmarks: state.bookmarks,
    workouts: state.workouts,
    cardio: state.cardio,
    pedometer: state.pedometer,
    ...(state.livePedometer ? { livePedometer: state.livePedometer } : {}),
    weights: state.weights,
    glucose: state.glucose,
    measurements: state.measurements,
    photos: state.photos,
    photoFolders: state.photoFolders,
    customExercises,
    customExerciseImages,
    exerciseLastPerformed,
    templates: state.templates,
    alarms: state.alarms ?? [],
    ...(state.deletedAlarmIds && Object.keys(state.deletedAlarmIds).length > 0
      ? { deletedAlarmIds: state.deletedAlarmIds }
      : {}),
    ...(state.dashboardLayout ? { dashboardLayout: state.dashboardLayout } : {}),
    ...(state.settings ? { settings: state.settings } : {}),
  };
}

export function parseLocalBackup(rawJson: string): LocalBackupFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Le fichier sélectionné n’est pas un JSON valide.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Format de sauvegarde Kinetik invalide.');
  }

  const obj = parsed as Partial<LocalBackupFile>;
  if (!obj.profile || typeof obj.profile !== 'object') {
    throw new Error('Profil manquant dans le fichier de sauvegarde.');
  }

  if (
    !Array.isArray(obj.workouts) &&
    !Array.isArray(obj.cardio) &&
    !Array.isArray(obj.weights) &&
    !Array.isArray(obj.glucose) &&
    !Array.isArray(obj.alarms)
  ) {
    throw new Error('Aucune donnée Kinetik reconnue dans ce fichier.');
  }

  return {
    app: 'Kinetik',
    schemaVersion: 1,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    profile: obj.profile,
    bookmarks: Array.isArray(obj.bookmarks) ? obj.bookmarks : [],
    workouts: Array.isArray(obj.workouts) ? obj.workouts : [],
    cardio: Array.isArray(obj.cardio) ? obj.cardio : [],
    pedometer: Array.isArray(obj.pedometer) ? obj.pedometer : [],
    ...(obj.livePedometer &&
    typeof obj.livePedometer === 'object' &&
    typeof obj.livePedometer.dateYmd === 'string' &&
    typeof obj.livePedometer.steps === 'number' &&
    Number.isFinite(obj.livePedometer.steps)
      ? { livePedometer: obj.livePedometer }
      : {}),
    weights: Array.isArray(obj.weights) ? obj.weights : [],
    glucose: Array.isArray(obj.glucose) ? obj.glucose : [],
    measurements: Array.isArray(obj.measurements) ? obj.measurements : [],
    photos: Array.isArray(obj.photos) ? obj.photos : [],
    photoFolders: Array.isArray(obj.photoFolders) ? obj.photoFolders : [],
    customExercises: Array.isArray(obj.customExercises) ? obj.customExercises : [],
    customExerciseImages:
      obj.customExerciseImages && typeof obj.customExerciseImages === 'object'
        ? obj.customExerciseImages
        : {},
    exerciseLastPerformed:
      obj.exerciseLastPerformed && typeof obj.exerciseLastPerformed === 'object'
        ? obj.exerciseLastPerformed
        : {},
    templates: Array.isArray(obj.templates) ? obj.templates : [],
    alarms: Array.isArray(obj.alarms) ? obj.alarms : [],
    deletedAlarmIds:
      obj.deletedAlarmIds && typeof obj.deletedAlarmIds === 'object' && !Array.isArray(obj.deletedAlarmIds)
        ? obj.deletedAlarmIds
        : undefined,
    dashboardLayout: obj.dashboardLayout,
    settings: obj.settings && typeof obj.settings === 'object' ? obj.settings : undefined,
  };
}

export function downloadLocalBackup(backup: LocalBackupFile): void {
  const datePart = backup.exportedAt.slice(0, 10);
  const blob = new Blob([JSON.stringify(backup, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `kinetik-backup-${datePart}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
