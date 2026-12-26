import type {
  CardioSession,
  Exercise,
  GlucoseEntry,
  PedometerEntry,
  ProgressPhoto,
  UserProfile,
  WeightEntry,
  WorkoutSession,
  WorkoutTemplate,
} from '../types';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_NAME = 'Kinetik';
const SYNC_FILE_NAME = 'kinetik-sync.json';

export interface DriveSyncPayload {
  schemaVersion: 1;
  updatedAt: string; // ISO
  profile: UserProfile;
  bookmarks: string[];
  workouts: WorkoutSession[];
  cardio: CardioSession[];
  pedometer?: PedometerEntry[];
  weights: WeightEntry[];
  glucose?: GlucoseEntry[];
  photos: ProgressPhoto[];
  customExercises: Exercise[];
  exerciseLastPerformed: Record<string, string>;
  templates?: WorkoutTemplate[];
}

export interface DriveFileMeta {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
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
    throw new DriveAuthError(detail, res.status);
  }
  return res;
}

async function findFolderId(token: string): Promise<string | null> {
  const q = encodeURIComponent(
    `name = '${FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const res = await driveFetch(`${DRIVE_API}/files?q=${q}&fields=files(id,name)&pageSize=1`, token);
  const data = (await res.json()) as { files?: Array<{ id: string; name: string }> };
  return data.files?.[0]?.id ?? null;
}

async function createFolder(token: string): Promise<string> {
  const res = await driveFetch(`${DRIVE_API}/files?fields=id`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  const data = (await res.json()) as { id: string };
  return data.id;
}

export async function findSyncFile(token: string): Promise<DriveFileMeta | null> {
  const folderId = await findFolderId(token);
  const parentClause = folderId ? ` and '${folderId}' in parents` : '';
  const q = encodeURIComponent(
    `name = '${SYNC_FILE_NAME}' and trashed = false${parentClause}`
  );
  const res = await driveFetch(
    `${DRIVE_API}/files?q=${q}&fields=files(id,name,modifiedTime,size)&orderBy=modifiedTime desc&pageSize=1`,
    token
  );
  const data = (await res.json()) as { files?: DriveFileMeta[] };
  return data.files?.[0] ?? null;
}

export async function downloadSyncPayload(token: string, fileId: string): Promise<DriveSyncPayload> {
  const res = await driveFetch(`${DRIVE_API}/files/${fileId}?alt=media`, token);
  const json = (await res.json()) as DriveSyncPayload;
  if (!json || typeof json !== 'object' || !json.profile) {
    throw new Error('Le fichier de synchronisation Google Drive est invalide ou incomplet.');
  }
  return json;
}

export async function uploadSyncPayload(
  token: string,
  payload: DriveSyncPayload,
  existingFileId?: string | null
): Promise<DriveFileMeta> {
  const content = JSON.stringify(payload, null, 2);

  if (existingFileId) {
    const res = await driveFetch(
      `${DRIVE_UPLOAD_API}/files/${existingFileId}?uploadType=media&fields=id,name,modifiedTime,size`,
      token,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: content,
      }
    );
    return (await res.json()) as DriveFileMeta;
  }

  let folderId = await findFolderId(token);
  if (!folderId) {
    folderId = await createFolder(token);
  }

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

export async function deleteSyncFile(token: string, fileId: string): Promise<void> {
  await driveFetch(`${DRIVE_API}/files/${fileId}`, token, {
    method: 'DELETE',
  });
}

export function buildSyncPayload(state: {
  profile: UserProfile;
  bookmarks: string[];
  workouts: WorkoutSession[];
  cardio: CardioSession[];
  pedometer?: PedometerEntry[];
  weights: WeightEntry[];
  glucose?: GlucoseEntry[];
  photos: ProgressPhoto[];
  exercises: Exercise[];
  templates?: WorkoutTemplate[];
}): DriveSyncPayload {
  const customExercises = state.exercises.filter((e) => e.isCustom);
  const exerciseLastPerformed: Record<string, string> = {};
  for (const ex of state.exercises) {
    if (ex.lastPerformedAt) {
      exerciseLastPerformed[ex.id] = ex.lastPerformedAt;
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
    weights: state.weights,
    glucose: state.glucose ?? [],
    photos: state.photos,
    customExercises,
    exerciseLastPerformed,
    templates: state.templates ?? [],
  };
}
