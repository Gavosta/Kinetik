import type { DriveSyncPayload, LivePedometerSyncState } from './googleDriveSync';

export interface MergeSummary {
  addedFromRemote: number;
  addedFromLocal: number;
  updatedFromRemote: number;
  totalRecords: number;
}

function getRecordTimestamp(item: Record<string, unknown>): string {
  for (const key of ['updatedAt', 'endedAt', 'createdAt', 'date', 'startedAt']) {
    const val = item[key];
    if (typeof val === 'string' && val.length > 0) return val;
  }
  return '';
}

function mergeArrayById<T extends { id: string }>(
  local: T[],
  remote: T[]
): { merged: T[]; fromLocal: number; fromRemote: number; updatedRemote: number } {
  const map = new Map<string, T>();
  let fromRemote = 0;
  let updatedRemote = 0;

  for (const item of local) {
    if (item && typeof item.id === 'string') {
      map.set(item.id, item);
    }
  }

  for (const item of remote) {
    if (!item || typeof item.id !== 'string') continue;
    const existing = map.get(item.id);
    if (!existing) {
      map.set(item.id, item);
      fromRemote += 1;
      continue;
    }
    const localTs = getRecordTimestamp(existing as unknown as Record<string, unknown>);
    const remoteTs = getRecordTimestamp(item as unknown as Record<string, unknown>);
    if (remoteTs && (!localTs || remoteTs > localTs)) {
      map.set(item.id, item);
      updatedRemote += 1;
    }
  }

  const remoteIds = new Set(remote.map((r) => r.id));
  const fromLocal = local.filter((l) => !remoteIds.has(l.id)).length;

  return {
    merged: Array.from(map.values()),
    fromLocal,
    fromRemote,
    updatedRemote,
  };
}

function mergeLatestDateMap(
  local: Record<string, string>,
  remote: Record<string, string>
): Record<string, string> {
  const merged: Record<string, string> = { ...local };
  for (const [key, val] of Object.entries(remote)) {
    if (!val) continue;
    if (!merged[key] || val > merged[key]) {
      merged[key] = val;
    }
  }
  return merged;
}

function mergeLivePedometer(
  local: LivePedometerSyncState | undefined,
  remote: LivePedometerSyncState | undefined
): { merged: LivePedometerSyncState | undefined; updatedFromRemote: boolean } {
  if (!remote || typeof remote.dateYmd !== 'string' || !remote.dateYmd) {
    return { merged: local, updatedFromRemote: false };
  }
  if (!local || typeof local.dateYmd !== 'string' || !local.dateYmd) {
    return { merged: remote, updatedFromRemote: true };
  }
  if (remote.dateYmd > local.dateYmd) {
    return { merged: remote, updatedFromRemote: true };
  }
  if (local.dateYmd > remote.dateYmd) {
    return { merged: local, updatedFromRemote: false };
  }

  const localSteps = Math.max(0, Math.round(Number.isFinite(local.steps) ? local.steps : 0));
  const remoteSteps = Math.max(0, Math.round(Number.isFinite(remote.steps) ? remote.steps : 0));
  const localElapsed = Math.max(
    0,
    Math.round(Number.isFinite(local.elapsedSec) ? local.elapsedSec : 0)
  );
  const remoteElapsed = Math.max(
    0,
    Math.round(Number.isFinite(remote.elapsedSec) ? remote.elapsedSec : 0)
  );
  const steps = Math.max(localSteps, remoteSteps);
  const elapsedSec = Math.max(localElapsed, remoteElapsed);

  const remoteIsNewer =
    Boolean(remote.updatedAt) && (!local.updatedAt || remote.updatedAt > local.updatedAt);

  const dailyGoal = remoteIsNewer
    ? (remote.dailyGoal ?? local.dailyGoal)
    : (local.dailyGoal ?? remote.dailyGoal);
  const customStrideM = remoteIsNewer
    ? (remote.customStrideM !== undefined ? remote.customStrideM : local.customStrideM)
    : (local.customStrideM !== undefined ? local.customStrideM : remote.customStrideM);
  const updatedAt = remoteIsNewer ? remote.updatedAt : local.updatedAt;

  const updatedFromRemote =
    remoteSteps > localSteps ||
    remoteElapsed > localElapsed ||
    dailyGoal !== local.dailyGoal ||
    customStrideM !== local.customStrideM;

  return {
    merged: {
      dateYmd: local.dateYmd,
      steps,
      elapsedSec,
      ...(typeof dailyGoal === 'number' && Number.isFinite(dailyGoal) && dailyGoal >= 500
        ? { dailyGoal: Math.round(dailyGoal) }
        : {}),
      ...(customStrideM !== undefined ? { customStrideM } : {}),
      updatedAt: updatedAt || '',
    },
    updatedFromRemote,
  };
}

/**
 * Conflict-safe union merge between a local and remote Kinetik sync payload.
 * Never silently drops workouts/cardio/health records created offline on another device.
 */
export function mergeSyncPayloads(
  local: DriveSyncPayload,
  remote: DriveSyncPayload
): { payload: DriveSyncPayload; summary: MergeSummary } {
  const remoteIsNewer =
    Boolean(remote.updatedAt) && (!local.updatedAt || remote.updatedAt > local.updatedAt);

  const workouts = mergeArrayById(local.workouts ?? [], remote.workouts ?? []);
  const cardio = mergeArrayById(local.cardio ?? [], remote.cardio ?? []);
  const pedometer = mergeArrayById(local.pedometer ?? [], remote.pedometer ?? []);
  const livePedometer = mergeLivePedometer(local.livePedometer, remote.livePedometer);
  const weights = mergeArrayById(local.weights ?? [], remote.weights ?? []);
  const glucose = mergeArrayById(local.glucose ?? [], remote.glucose ?? []);
  const measurements = mergeArrayById(local.measurements ?? [], remote.measurements ?? []);
  const photos = mergeArrayById(local.photos ?? [], remote.photos ?? []);
  const photoFolders = mergeArrayById(local.photoFolders ?? [], remote.photoFolders ?? []);
  const templates = mergeArrayById(local.templates ?? [], remote.templates ?? []);
  const alarms = mergeArrayById(local.alarms ?? [], remote.alarms ?? []);
  const deletedAlarmIds = mergeLatestDateMap(
    local.deletedAlarmIds ?? {},
    remote.deletedAlarmIds ?? {}
  );
  const filteredAlarms = alarms.merged.filter((alarm) => {
    const deletedAt = deletedAlarmIds[alarm.id];
    if (!deletedAt) return true;
    return alarm.updatedAt > deletedAt;
  });
  const alarmsRemovedByTombstone = alarms.merged.length - filteredAlarms.length;
  const customExercises = mergeArrayById(local.customExercises ?? [], remote.customExercises ?? []);

  const bookmarks = Array.from(new Set([...(local.bookmarks ?? []), ...(remote.bookmarks ?? [])]));

  // Keep latest sort order (most recent first) for dated logs
  workouts.merged.sort((a, b) => b.endedAt.localeCompare(a.endedAt));
  cardio.merged.sort((a, b) => b.date.localeCompare(a.date));
  pedometer.merged.sort((a, b) => b.date.localeCompare(a.date));
  weights.merged.sort((a, b) => b.date.localeCompare(a.date));
  glucose.merged.sort((a, b) => b.date.localeCompare(a.date));
  measurements.merged.sort((a, b) => b.date.localeCompare(a.date));
  photos.merged.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  filteredAlarms.sort((a, b) => a.time.localeCompare(b.time));

  const payload: DriveSyncPayload = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    profile: remoteIsNewer ? { ...local.profile, ...remote.profile } : { ...remote.profile, ...local.profile },
    bookmarks,
    workouts: workouts.merged,
    cardio: cardio.merged,
    pedometer: pedometer.merged,
    ...(livePedometer.merged ? { livePedometer: livePedometer.merged } : {}),
    weights: weights.merged,
    glucose: glucose.merged,
    measurements: measurements.merged,
    photos: photos.merged,
    photoFolders: photoFolders.merged,
    customExercises: customExercises.merged,
    customExerciseImages: {
      ...(remoteIsNewer ? local.customExerciseImages : remote.customExerciseImages),
      ...(remoteIsNewer ? remote.customExerciseImages : local.customExerciseImages),
    },
    photoFileMap: {
      ...(remote.photoFileMap ?? {}),
      ...(local.photoFileMap ?? {}),
    },
    exerciseLastPerformed: mergeLatestDateMap(
      local.exerciseLastPerformed ?? {},
      remote.exerciseLastPerformed ?? {}
    ),
    templates: templates.merged,
    alarms: filteredAlarms,
    ...(Object.keys(deletedAlarmIds).length > 0 ? { deletedAlarmIds } : {}),
    dashboardLayout: remoteIsNewer
      ? (remote.dashboardLayout ?? local.dashboardLayout)
      : (local.dashboardLayout ?? remote.dashboardLayout),
    settings:
      local.settings || remote.settings
        ? {
            ...(remoteIsNewer ? local.settings : remote.settings),
            ...(remoteIsNewer ? remote.settings : local.settings),
          }
        : undefined,
  };

  const parts = [workouts, cardio, pedometer, weights, glucose, measurements, photos, photoFolders, templates, alarms, customExercises];

  const summary: MergeSummary = {
    addedFromRemote: parts.reduce((acc, p) => acc + p.fromRemote, 0),
    addedFromLocal: parts.reduce((acc, p) => acc + p.fromLocal, 0),
    updatedFromRemote:
      parts.reduce((acc, p) => acc + p.updatedRemote, 0) +
      alarmsRemovedByTombstone +
      (livePedometer.updatedFromRemote ? 1 : 0),
    totalRecords:
      workouts.merged.length +
      cardio.merged.length +
      pedometer.merged.length +
      weights.merged.length +
      glucose.merged.length +
      measurements.merged.length +
      photos.merged.length +
      templates.merged.length +
      filteredAlarms.length,
  };

  return { payload, summary };
}
