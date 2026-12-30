export type StorageErrorKind = 'quota' | 'unavailable' | 'unknown';

export interface StorageErrorEvent {
  key: string;
  kind: StorageErrorKind;
  message: string;
  timestamp: string;
}

type StorageErrorListener = (event: StorageErrorEvent) => void;

const listeners = new Set<StorageErrorListener>();
let lastEvent: StorageErrorEvent | null = null;

function classifyStorageError(err: unknown): StorageErrorKind {
  if (!err) return 'unknown';
  const name =
    typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
  const message =
    err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  if (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    /quota|exceeded|full/i.test(message)
  ) {
    return 'quota';
  }
  if (name === 'SecurityError' || /security|private|denied|unavailable/i.test(message)) {
    return 'unavailable';
  }
  return 'unknown';
}

function buildMessage(kind: StorageErrorKind): string {
  if (kind === 'quota') {
    return 'Espace de stockage local saturé : certaines modifications récentes pourraient ne pas être enregistrées. Exportez une sauvegarde JSON ou synchronisez avec Google Drive.';
  }
  if (kind === 'unavailable') {
    return 'Stockage local indisponible (navigation privée ou accès restreint). Les données restent conservées en mémoire pour cette session.';
  }
  return 'Impossible d’enregistrer les données localement. Pensez à exporter une sauvegarde.';
}

export function emitStorageError(key: string, err: unknown): void {
  const kind = classifyStorageError(err);
  const event: StorageErrorEvent = {
    key,
    kind,
    message: buildMessage(kind),
    timestamp: new Date().toISOString(),
  };
  lastEvent = event;
  for (const listener of listeners) {
    listener(event);
  }
}

export function getLastStorageError(): StorageErrorEvent | null {
  return lastEvent;
}

export function clearLastStorageError(): void {
  lastEvent = null;
}

export function onStorageError(listener: StorageErrorListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
