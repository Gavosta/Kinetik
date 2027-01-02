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
import type { CardioAlarmPrefs } from './cardioAlarm';
import { getImageFromDb, saveImageToDb } from './photoDb';

export interface SyncedSettings {
  cardioAlarmPrefs?: CardioAlarmPrefs;
  glucoseAutoDetect?: boolean;
}

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_NAME = 'Kinetik';
const PHOTOS_FOLDER_NAME = 'photos';
const SYNC_FILE_NAME = 'kinetik-sync.json';

export interface LivePedometerSyncState {
  dateYmd: string; // YYYY-MM-DD local date
  steps: number;
  elapsedSec: number;
  dailyGoal?: number;
  customStrideM?: number | null;
  updatedAt: string; // ISO
}

export interface DriveSyncPayload {
  schemaVersion: 1;
  updatedAt: string; // ISO
  profile: UserProfile;
  bookmarks: string[];
  workouts: WorkoutSession[];
  cardio: CardioSession[];
  pedometer?: PedometerEntry[];
  livePedometer?: LivePedometerSyncState;
  weights: WeightEntry[];
  glucose?: GlucoseEntry[];
  measurements?: BodyMeasurementEntry[];
  photos: ProgressPhoto[];
  photoFolders?: PhotoFolder[];
  customExercises: Exercise[];
  customExerciseImages?: Record<string, string>; // built-in exerciseId -> imageUrl (e.g. idb:...)
  photoFileMap?: Record<string, string>; // local imageKey -> Drive fileId
  exerciseLastPerformed: Record<string, string>;
  templates?: WorkoutTemplate[];
  alarms?: SmartAlarm[];
  deletedAlarmIds?: Record<string, string>;
  dashboardLayout?: DashboardLayoutState;
  settings?: SyncedSettings;
}

export interface DriveFileMeta {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
}

export interface MediaSyncResult {
  photoFileMap: Record<string, string>;
  uploaded: number;
  deleted: number;
  total: number;
}

export class DriveAuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'DriveAuthError';
    this.status = status;
  }
}

async function driveFetch(url: string, token: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });
  if (res.status === 401) {
    throw new DriveAuthError('Session Google Drive expirée. Veuillez vous reconnecter.', 401);
  }
  if (!res.ok) {
    let detail = `Erreur Google Drive (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) {
        detail = errBody.error.message;
      }
    } catch {
      // keep default message
    }
    if (
      detail.includes('Google Drive API has not been used') ||
      detail.includes('accessNotConfigured') ||
      detail.includes('is disabled')
    ) {
      detail =
        'L’API Google Drive n’est pas encore activée dans le projet Google Cloud (448875308177). Activez « Google Drive API » dans API et services → Bibliothèque, patientez 1 à 2 minutes, puis réessayez.';
    }
    throw new DriveAuthError(detail, res.status);
  }
  return res;
}

async function findFolderId(token: string, name = FOLDER_NAME, parentId?: string): Promise<string | null> {
  const parentClause = parentId ? ` and '${parentId}' in parents` : '';
  const q = encodeURIComponent(
    `name = '${name}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false${parentClause}`
  );
  const res = await driveFetch(
    `${DRIVE_API}/files?q=${q}&fields=files(id,name)&orderBy=createdTime asc&pageSize=1`,
    token
  );
  const data = (await res.json()) as { files?: Array<{ id: string; name: string }> };
  return data.files?.[0]?.id ?? null;
}

async function createFolder(token: string, name = FOLDER_NAME, parentId?: string): Promise<string> {
  const body: { name: string; mimeType: string; parents?: string[] } = {
    name,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) body.parents = [parentId];
  const res = await driveFetch(`${DRIVE_API}/files?fields=id`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as { id: string };
  return data.id;
}

async function ensureRootFolderId(token: string): Promise<string> {
  const existing = await findFolderId(token, FOLDER_NAME);
  if (existing) return existing;
  return createFolder(token, FOLDER_NAME);
}

async function ensurePhotosFolderId(token: string, rootFolderId: string): Promise<string> {
  const existing = await findFolderId(token, PHOTOS_FOLDER_NAME, rootFolderId);
  if (existing) return existing;
  return createFolder(token, PHOTOS_FOLDER_NAME, rootFolderId);
}

function keyToFileName(imageKey: string): string {
  return `${imageKey}.jpg`;
}

function fileNameToKey(fileName: string): string {
  return fileName.replace(/\.(jpg|jpeg|png|webp)$/i, '');
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Impossible de lire la photo téléchargée.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });
}

async function listDrivePhotoFiles(token: string, photosFolderId: string): Promise<DriveFileMeta[]> {
  const files: DriveFileMeta[] = [];
  let pageToken: string | undefined;
  do {
    const q = encodeURIComponent(`'${photosFolderId}' in parents and trashed = false`);
    const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const res = await driveFetch(
      `${DRIVE_API}/files?q=${q}&fields=nextPageToken,files(id,name,modifiedTime,size)&pageSize=100${pageParam}`,
      token
    );
    const data = (await res.json()) as { files?: DriveFileMeta[]; nextPageToken?: string };
    if (Array.isArray(data.files)) files.push(...data.files);
    pageToken = data.nextPageToken;
  } while (pageToken);
  return files;
}

async function uploadPhotoBlob(
  token: string,
  photosFolderId: string,
  imageKey: string,
  dataUrl: string
): Promise<DriveFileMeta> {
  const blob = await dataUrlToBlob(dataUrl);
  const mimeType = blob.type || 'image/jpeg';
  const metadata = {
    name: keyToFileName(imageKey),
    parents: [photosFolderId],
    mimeType,
  };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', blob, keyToFileName(imageKey));

  const res = await driveFetch(
    `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,modifiedTime,size`,
    token,
    {
      method: 'POST',
      body: form,
    }
  );
  return (await res.json()) as DriveFileMeta;
}

export function collectActiveImageKeys(photos: ProgressPhoto[], exercises: Exercise[]): string[] {
  const keys = new Set<string>();
  for (const p of photos) {
    if (p.imageId) keys.add(p.imageId);
  }
  for (const ex of exercises) {
    if (ex.imageUrl && ex.imageUrl.startsWith('idb:')) {
      const key = ex.imageUrl.slice(4);
      if (key) keys.add(key);
    }
  }
  return Array.from(keys);
}

export async function syncMediaWithDrive(
  token: string,
  photos: ProgressPhoto[],
  exercises: Exercise[]
): Promise<MediaSyncResult> {
  const activeKeys = collectActiveImageKeys(photos, exercises);
  const activeKeySet = new Set(activeKeys);

  const rootFolderId = await ensureRootFolderId(token);
  const existingPhotosFolderId = await findFolderId(token, PHOTOS_FOLDER_NAME, rootFolderId);

  if (activeKeys.length === 0 && !existingPhotosFolderId) {
    return { photoFileMap: {}, uploaded: 0, deleted: 0, total: 0 };
  }

  const photosFolderId = existingPhotosFolderId ?? (await ensurePhotosFolderId(token, rootFolderId));
  const remoteFiles = await listDrivePhotoFiles(token, photosFolderId);

  const remoteByKey = new Map<string, DriveFileMeta>();
  const staleFiles: DriveFileMeta[] = [];

  for (const file of remoteFiles) {
    const key = fileNameToKey(file.name);
    if (!activeKeySet.has(key) || remoteByKey.has(key)) {
      staleFiles.push(file);
    } else {
      remoteByKey.set(key, file);
    }
  }

  const photoFileMap: Record<string, string> = {};
  for (const [k, f] of remoteByKey.entries()) {
    photoFileMap[k] = f.id;
  }

  let uploaded = 0;
  for (const key of activeKeys) {
    if (photoFileMap[key]) continue;
    const dataUrl = await getImageFromDb(key);
    if (!dataUrl) continue;
    const meta = await uploadPhotoBlob(token, photosFolderId, key, dataUrl);
    photoFileMap[key] = meta.id;
    uploaded += 1;
  }

  let deleted = 0;
  for (const stale of staleFiles) {
    try {
      await driveFetch(`${DRIVE_API}/files/${stale.id}`, token, { method: 'DELETE' });
      deleted += 1;
    } catch (err) {
      if (err instanceof DriveAuthError && err.status === 401) throw err;
      // ignore individual cleanup errors
    }
  }

  return { photoFileMap, uploaded, deleted, total: activeKeys.length };
}

export async function restoreMediaFromDrive(
  token: string,
  payload: DriveSyncPayload
): Promise<{ downloaded: number }> {
  const rootFolderId = await findFolderId(token, FOLDER_NAME);
  if (!rootFolderId) return { downloaded: 0 };
  const photosFolderId = await findFolderId(token, PHOTOS_FOLDER_NAME, rootFolderId);
  if (!photosFolderId) return { downloaded: 0 };

  const remoteFiles = await listDrivePhotoFiles(token, photosFolderId);
  const remoteByKey = new Map<string, DriveFileMeta>();
  for (const file of remoteFiles) {
    remoteByKey.set(fileNameToKey(file.name), file);
  }

  const wantedKeys = new Set<string>();
  for (const p of payload.photos || []) {
    if (p.imageId) wantedKeys.add(p.imageId);
  }
  for (const ex of payload.customExercises || []) {
    if (ex.imageUrl?.startsWith('idb:')) wantedKeys.add(ex.imageUrl.slice(4));
  }
  for (const imgUrl of Object.values(payload.customExerciseImages || {})) {
    if (imgUrl.startsWith('idb:')) wantedKeys.add(imgUrl.slice(4));
  }

  let downloaded = 0;
  for (const key of wantedKeys) {
    const fileId = payload.photoFileMap?.[key] ?? remoteByKey.get(key)?.id;
    if (!fileId) continue;
    const localExisting = await getImageFromDb(key);
    if (localExisting) continue;
    try {
      const res = await driveFetch(`${DRIVE_API}/files/${fileId}?alt=media`, token);
      const blob = await res.blob();
      const dataUrl = await blobToDataUrl(blob);
      if (dataUrl.startsWith('data:image/')) {
        await saveImageToDb(key, dataUrl);
        downloaded += 1;
      }
    } catch (err) {
      if (err instanceof DriveAuthError && err.status === 401) throw err;
      // continue restoring remaining photos
    }
  }

  return { downloaded };
}

async function listSyncFiles(token: string): Promise<DriveFileMeta[]> {
  const q = encodeURIComponent(`name = '${SYNC_FILE_NAME}' and trashed = false`);
  const res = await driveFetch(
    `${DRIVE_API}/files?q=${q}&fields=files(id,name,modifiedTime,size)&orderBy=modifiedTime desc&pageSize=20`,
    token
  );
  const data = (await res.json()) as { files?: DriveFileMeta[] };
  return Array.isArray(data.files) ? data.files : [];
}

async function cleanupDuplicateSyncFiles(
  token: string,
  keepFileId: string,
  files: DriveFileMeta[]
): Promise<void> {
  for (const file of files) {
    if (file.id === keepFileId) continue;
    try {
      await driveFetch(`${DRIVE_API}/files/${file.id}`, token, { method: 'DELETE' });
    } catch (err) {
      if (err instanceof DriveAuthError && err.status === 401) throw err;
      // non-fatal cleanup failure
    }
  }
}

export async function findSyncFile(token: string): Promise<DriveFileMeta | null> {
  const files = await listSyncFiles(token);
  return files[0] ?? null;
}

export async function downloadSyncPayload(token: string, fileId: string): Promise<DriveSyncPayload> {
  const res = await driveFetch(`${DRIVE_API}/files/${fileId}?alt=media`, token);
  const json = (await res.json()) as DriveSyncPayload;
  if (!json || typeof json !== 'object' || !json.profile) {
    throw new Error('Le fichier de synchronisation Google Drive est invalide ou incomplet.');
  }
  return json;
}

async function patchSyncFile(
  token: string,
  fileId: string,
  content: string
): Promise<DriveFileMeta> {
  const res = await driveFetch(
    `${DRIVE_UPLOAD_API}/files/${fileId}?uploadType=media&fields=id,name,modifiedTime,size`,
    token,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: content,
    }
  );
  return (await res.json()) as DriveFileMeta;
}

export async function uploadSyncPayload(
  token: string,
  payload: DriveSyncPayload,
  existingFileId?: string | null
): Promise<DriveFileMeta> {
  const content = JSON.stringify(payload, null, 2);

  // 1) Fast path: overwrite known canonical backup file directly
  if (existingFileId) {
    try {
      const updated = await patchSyncFile(token, existingFileId, content);
      return updated;
    } catch (err) {
      if (err instanceof DriveAuthError && err.status === 404) {
        // Known file was removed externally; fall through to re-resolve / create single file
      } else {
        throw err;
      }
    }
  }

  // 2) Always check Drive for any existing backup(s) before creating to prevent duplicates
  const existingFiles = await listSyncFiles(token);
  if (existingFiles.length > 0) {
    const canonical = existingFiles[0];
    const updated = await patchSyncFile(token, canonical.id, content);
    if (existingFiles.length > 1) {
      await cleanupDuplicateSyncFiles(token, canonical.id, existingFiles);
    }
    return updated;
  }

  // 3) No backup exists yet: create the single canonical backup file in Kinetik/
  const folderId = await ensureRootFolderId(token);

  const metadata = {
    name: SYNC_FILE_NAME,
    parents: [folderId],
    mimeType: 'application/json',
  };

  const boundary = `kinetik_boundary_${Date.now()}`;
  const multipartBody =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    'Content-Type: application/json\r\n\r\n' +
    `${content}\r\n` +
    `--${boundary}--`;

  const res = await driveFetch(
    `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,modifiedTime,size`,
    token,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );
  return (await res.json()) as DriveFileMeta;
}

const BACKUP_FILE_NAME = 'kinetik-backup-prev.json';

/**
 * Keeps a rolling previous snapshot on Google Drive before merging/overwriting remote data.
 * Non-fatal: returns null if the backup copy cannot be written.
 */
export async function uploadSafetyBackup(
  token: string,
  payload: DriveSyncPayload
): Promise<DriveFileMeta | null> {
  try {
    const folderId = await ensureRootFolderId(token);
    const q = encodeURIComponent(
      `name = '${BACKUP_FILE_NAME}' and '${folderId}' in parents and trashed = false`
    );
    const existingRes = await driveFetch(
      `${DRIVE_API}/files?q=${q}&fields=files(id,name)&pageSize=1`,
      token
    );
    const existingData = (await existingRes.json()) as { files?: Array<{ id: string }> };
    const existingId = existingData.files?.[0]?.id;
    const content = JSON.stringify(payload);

    if (existingId) {
      const res = await driveFetch(
        `${DRIVE_UPLOAD_API}/files/${existingId}?uploadType=media&fields=id,name,modifiedTime,size`,
        token,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: content,
        }
      );
      return (await res.json()) as DriveFileMeta;
    }

    const boundary = `kinetik_bak_${Date.now()}`;
    const metadata = {
      name: BACKUP_FILE_NAME,
      parents: [folderId],
      mimeType: 'application/json',
    };
    const multipartBody =
      `--${boundary}\r\n` +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      'Content-Type: application/json\r\n\r\n' +
      `${content}\r\n` +
      `--${boundary}--`;
    const res = await driveFetch(
      `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,modifiedTime,size`,
      token,
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body: multipartBody,
      }
    );
    return (await res.json()) as DriveFileMeta;
  } catch {
    return null;
  }
}

export async function deleteSyncFile(token: string, fileId: string): Promise<void> {
  await driveFetch(`${DRIVE_API}/files/${fileId}`, token, {
    method: 'DELETE',
  });
  try {
    const rootFolderId = await findFolderId(token, FOLDER_NAME);
    if (rootFolderId) {
      const photosFolderId = await findFolderId(token, PHOTOS_FOLDER_NAME, rootFolderId);
      if (photosFolderId) {
        await driveFetch(`${DRIVE_API}/files/${photosFolderId}`, token, {
          method: 'DELETE',
        });
      }
    }
  } catch {
    // non-fatal cleanup error
  }
}

export function buildSyncPayload(state: {
  profile: UserProfile;
  bookmarks: string[];
  workouts: WorkoutSession[];
  cardio: CardioSession[];
  pedometer?: PedometerEntry[];
  livePedometer?: LivePedometerSyncState;
  weights: WeightEntry[];
  glucose?: GlucoseEntry[];
  measurements?: BodyMeasurementEntry[];
  photos: ProgressPhoto[];
  photoFolders?: PhotoFolder[];
  exercises: Exercise[];
  templates?: WorkoutTemplate[];
  alarms?: SmartAlarm[];
  deletedAlarmIds?: Record<string, string>;
  dashboardLayout?: DashboardLayoutState;
  settings?: SyncedSettings;
  photoFileMap?: Record<string, string>;
}): DriveSyncPayload {
  const customExercises = state.exercises.filter((e) => e.isCustom);
  const customExerciseImages: Record<string, string> = {};
  const exerciseLastPerformed: Record<string, string> = {};
  for (const ex of state.exercises) {
    if (ex.lastPerformedAt) {
      exerciseLastPerformed[ex.id] = ex.lastPerformedAt;
    }
    if (!ex.isCustom && ex.imageUrl?.startsWith('idb:')) {
      customExerciseImages[ex.id] = ex.imageUrl;
    }
  }
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    profile: state.profile,
    bookmarks: state.bookmarks,
    workouts: state.workouts,
    cardio: state.cardio,
    pedometer: state.pedometer ?? [],
    ...(state.livePedometer ? { livePedometer: state.livePedometer } : {}),
    weights: state.weights,
    glucose: state.glucose ?? [],
    measurements: state.measurements ?? [],
    photos: state.photos,
    photoFolders: state.photoFolders ?? [],
    customExercises,
    customExerciseImages,
    photoFileMap: state.photoFileMap ?? {},
    exerciseLastPerformed,
    templates: state.templates ?? [],
    alarms: state.alarms ?? [],
    ...(state.deletedAlarmIds && Object.keys(state.deletedAlarmIds).length > 0
      ? { deletedAlarmIds: state.deletedAlarmIds }
      : {}),
    ...(state.dashboardLayout ? { dashboardLayout: state.dashboardLayout } : {}),
    ...(state.settings ? { settings: state.settings } : {}),
  };
}
