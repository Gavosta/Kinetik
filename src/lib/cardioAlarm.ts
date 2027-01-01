// Cardio countdown / end-time alarm utilities with built-in Web Audio tones
// and persistent custom audio files imported from the user's mobile device (IndexedDB).

const PREFS_KEY = 'kinetik_cardio_alarm_v1';
const DB_NAME = 'kinetik_alarm_audio_v1';
const DB_VERSION = 1;
const STORE_NAME = 'sounds';
const CUSTOM_SOUND_KEY = 'custom_alarm';
const MAX_AUDIO_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_ALARM_LOOP_MS = 90_000; // auto-stop safety cap (90s)

export type CardioAlarmSoundId = 'classic' | 'chime' | 'urgent' | 'bell' | 'custom';

export interface CardioAlarmPrefs {
  soundId: CardioAlarmSoundId;
  customSoundName: string | null;
  volume: number; // 0..1
  vibrate: boolean;
  autoStopOnEnd: boolean;
}

export const DEFAULT_ALARM_PREFS: CardioAlarmPrefs = {
  soundId: 'classic',
  customSoundName: null,
  volume: 0.9,
  vibrate: true,
  autoStopOnEnd: true,
};

export const BUILTIN_ALARM_SOUNDS: Array<{ id: Exclude<CardioAlarmSoundId, 'custom'>; label: string }> = [
  { id: 'classic', label: 'Bips classiques' },
  { id: 'chime', label: 'Carillon doux' },
  { id: 'urgent', label: 'Rafale énergique' },
  { id: 'bell', label: 'Cloche' },
];

export function loadAlarmPrefs(): CardioAlarmPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_ALARM_PREFS;
    const parsed = JSON.parse(raw) as Partial<CardioAlarmPrefs>;
    const validSoundIds: CardioAlarmSoundId[] = ['classic', 'chime', 'urgent', 'bell', 'custom'];
    const soundId =
      parsed.soundId && validSoundIds.includes(parsed.soundId)
        ? parsed.soundId
        : DEFAULT_ALARM_PREFS.soundId;
    return {
      soundId: soundId === 'custom' && !parsed.customSoundName ? 'classic' : soundId,
      customSoundName: typeof parsed.customSoundName === 'string' ? parsed.customSoundName : null,
      volume:
        typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
          ? Math.min(1, Math.max(0, parsed.volume))
          : DEFAULT_ALARM_PREFS.volume,
      vibrate: typeof parsed.vibrate === 'boolean' ? parsed.vibrate : DEFAULT_ALARM_PREFS.vibrate,
      autoStopOnEnd:
        typeof parsed.autoStopOnEnd === 'boolean'
          ? parsed.autoStopOnEnd
          : DEFAULT_ALARM_PREFS.autoStopOnEnd,
    };
  } catch {
    return DEFAULT_ALARM_PREFS;
  }
}

export function saveAlarmPrefs(prefs: CardioAlarmPrefs): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('kinetik:cardio-alarm-prefs-changed', { detail: prefs }));
    }
  } catch {
    // ignore storage errors
  }
}

function openAudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB non pris en charge sur ce navigateur.'));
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
    req.onerror = () => reject(req.error || new Error('Erreur IndexedDB'));
  });
}

interface StoredAudioRecord {
  name: string;
  mimeType: string;
  blob: Blob;
}

export async function saveCustomAlarmAudio(
  file: File,
  storageKey: string = CUSTOM_SOUND_KEY
): Promise<{ name: string; key: string }> {
  if (!file.type.startsWith('audio/') && !/\.(mp3|wav|m4a|ogg|aac|flac|opus|webm)$/i.test(file.name)) {
    throw new Error('Veuillez sélectionner un fichier audio (MP3, WAV, M4A, OGG…).');
  }
  if (file.size > MAX_AUDIO_BYTES) {
    throw new Error('Le fichier audio dépasse la limite de 15 Mo.');
  }
  const db = await openAudioDb();
  const record: StoredAudioRecord = {
    name: file.name,
    mimeType: file.type || 'audio/mpeg',
    blob: file.slice(0, file.size, file.type || 'audio/mpeg'),
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record, storageKey);
    tx.oncomplete = () => {
      db.close();
      resolve({ name: file.name, key: storageKey });
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Impossible de sauvegarder le son.'));
    };
  });
}

async function getCustomAlarmAudio(
  storageKey: string = CUSTOM_SOUND_KEY
): Promise<StoredAudioRecord | null> {
  try {
    const db = await openAudioDb();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(storageKey);
      req.onsuccess = () => {
        db.close();
        const res = req.result as StoredAudioRecord | undefined;
        resolve(res && res.blob ? res : null);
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

export async function getCustomAlarmAudioBase64(
  storageKey: string = CUSTOM_SOUND_KEY
): Promise<{ name: string; mimeType: string; base64: string } | null> {
  const rec = await getCustomAlarmAudio(storageKey);
  if (!rec) return null;
  try {
    const buffer = await rec.blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return {
      name: rec.name,
      mimeType: rec.mimeType || 'audio/mpeg',
      base64: btoa(binary),
    };
  } catch {
    return null;
  }
}

export async function copyCustomAlarmAudio(fromKey: string, toKey: string): Promise<boolean> {
  if (!fromKey || !toKey || fromKey === toKey) return false;
  const existing = await getCustomAlarmAudio(fromKey);
  if (!existing) return false;
  try {
    const db = await openAudioDb();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(existing, toKey);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    });
  } catch {
    return false;
  }
}

export async function deleteCustomAlarmAudio(
  storageKey: string = CUSTOM_SOUND_KEY
): Promise<void> {
  try {
    const db = await openAudioDb();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(storageKey);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore cleanup errors
  }
}

let sharedAudioCtx: AudioContext | null = null;
let activeLoopTimer: number | null = null;
let activeCapTimer: number | null = null;
let activeAudioEl: HTMLAudioElement | null = null;
let activeObjectUrl: string | null = null;
let activeCustomSoundKey: string | null = null;

function getAudioContext(): AudioContext | null {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => undefined);
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

/** Call inside a user click/tap handler so mobile browsers allow alarm playback later. */
export function unlockAlarmAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const buffer = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.start(0);
  } catch {
    // ignore unlock errors
  }
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  volume: number,
  type: OscillatorType = 'sine'
): void {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(Math.max(0.0001, volume * 0.45), now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

function playBuiltinPattern(soundId: Exclude<CardioAlarmSoundId, 'custom'>, volume: number): number {
  const ctx = getAudioContext();
  if (!ctx) return 1500;
  const vol = Math.min(1, Math.max(0.05, volume));

  if (soundId === 'classic') {
    playTone(ctx, 880, 0, 0.18, vol, 'square');
    playTone(ctx, 880, 0.24, 0.18, vol, 'square');
    playTone(ctx, 1046.5, 0.48, 0.3, vol, 'square');
    return 1400;
  }
  if (soundId === 'chime') {
    playTone(ctx, 523.25, 0, 0.55, vol, 'sine');
    playTone(ctx, 659.25, 0.18, 0.55, vol, 'sine');
    playTone(ctx, 783.99, 0.36, 0.75, vol, 'sine');
    return 1800;
  }
  if (soundId === 'urgent') {
    for (let i = 0; i < 4; i++) {
      playTone(ctx, 1174.66, i * 0.16, 0.11, vol, 'sawtooth');
    }
    return 1150;
  }
  // bell
  playTone(ctx, 659.25, 0, 1.35, vol, 'triangle');
  playTone(ctx, 1318.5, 0, 0.9, vol * 0.45, 'sine');
  playTone(ctx, 1975.5, 0, 0.45, vol * 0.25, 'sine');
  return 1850;
}

function triggerVibration(enabled: boolean): void {
  if (!enabled) return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([350, 150, 350, 150, 500]);
    }
  } catch {
    // ignore unsupported vibration API
  }
}

export function stopAlarmLoop(): void {
  if (activeLoopTimer !== null) {
    window.clearInterval(activeLoopTimer);
    activeLoopTimer = null;
  }
  if (activeCapTimer !== null) {
    window.clearTimeout(activeCapTimer);
    activeCapTimer = null;
  }
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.currentTime = 0;
    } catch {
      // ignore pause errors
    }
    activeAudioEl = null;
  }
  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }
  activeCustomSoundKey = null;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(0);
    }
  } catch {
    // ignore
  }
}

/** Update volume smoothly in real time if a custom audio preview matching storageKey is currently playing. */
export function updateActiveAlarmVolume(volume: number, storageKey?: string): boolean {
  const clamped = Math.min(1, Math.max(0.05, volume));
  const key = storageKey ?? CUSTOM_SOUND_KEY;
  if (activeAudioEl && !activeAudioEl.paused && activeCustomSoundKey === key) {
    activeAudioEl.volume = clamped;
    return true;
  }
  return false;
}

/** Play a short preview of the currently selected sound (stops any running alarm first). */
export async function previewAlarmSound(
  prefs: CardioAlarmPrefs,
  options?: { customSoundKey?: string; durationMs?: number; skipVibrate?: boolean }
): Promise<void> {
  stopAlarmLoop();
  unlockAlarmAudio();
  const targetVolume = Math.min(1, Math.max(0.05, prefs.volume));
  const durationMs = options?.durationMs ?? 6_000;
  const resolvedKey = options?.customSoundKey ?? CUSTOM_SOUND_KEY;

  if (prefs.soundId === 'custom') {
    const rec = await getCustomAlarmAudio(resolvedKey);
    if (rec) {
      const url = URL.createObjectURL(rec.blob);
      const audio = new Audio(url);
      audio.volume = targetVolume;
      activeAudioEl = audio;
      activeObjectUrl = url;
      activeCustomSoundKey = resolvedKey;
      audio.onended = () => {
        if (activeObjectUrl === url) {
          stopAlarmLoop();
        }
      };
      try {
        await audio.play();
        activeCapTimer = window.setTimeout(() => {
          if (activeObjectUrl === url) stopAlarmLoop();
        }, durationMs);
        if (!options?.skipVibrate) {
          triggerVibration(prefs.vibrate);
        }
        return;
      } catch {
        stopAlarmLoop();
      }
    }
  }
  const fallbackId: Exclude<CardioAlarmSoundId, 'custom'> =
    prefs.soundId === 'custom' ? 'classic' : prefs.soundId;
  playBuiltinPattern(fallbackId, targetVolume);
  if (!options?.skipVibrate) {
    triggerVibration(prefs.vibrate);
  }
}

/** Start looping the configured alarm sound (and vibration) until stopped. */
export async function startAlarmLoop(
  prefs: CardioAlarmPrefs,
  options?: { progressiveVolume?: boolean; tag?: string; customSoundKey?: string }
): Promise<void> {
  stopAlarmLoop();
  const targetVolume = Math.min(1, Math.max(0.05, prefs.volume));
  const resolvedKey = options?.customSoundKey ?? CUSTOM_SOUND_KEY;
  const startTime = Date.now();
  const currentVol = () => {
    if (!options?.progressiveVolume) return targetVolume;
    const elapsed = Date.now() - startTime;
    const progress = Math.min(1, elapsed / 25_000);
    return Math.max(0.12, Number((0.12 + (targetVolume - 0.12) * progress).toFixed(2)));
  };

  if (prefs.soundId === 'custom') {
    const rec = await getCustomAlarmAudio(resolvedKey);
    if (rec) {
      const url = URL.createObjectURL(rec.blob);
      const audio = new Audio(url);
      audio.loop = true;
      audio.volume = currentVol();
      activeAudioEl = audio;
      activeObjectUrl = url;
      activeCustomSoundKey = resolvedKey;
      triggerVibration(prefs.vibrate);
      if (prefs.vibrate || options?.progressiveVolume) {
        activeLoopTimer = window.setInterval(() => {
          if (activeAudioEl === audio && options?.progressiveVolume) {
            audio.volume = currentVol();
          }
          if (prefs.vibrate) triggerVibration(true);
        }, 2_200);
      }
      activeCapTimer = window.setTimeout(() => stopAlarmLoop(), MAX_ALARM_LOOP_MS);
      try {
        await audio.play();
        return;
      } catch {
        // Fallback to synthesized Web Audio tone if custom audio play fails
        stopAlarmLoop();
      }
    }
  }

  const toneId: Exclude<CardioAlarmSoundId, 'custom'> =
    prefs.soundId === 'custom' ? 'classic' : prefs.soundId;
  const intervalMs = playBuiltinPattern(toneId, currentVol());
  triggerVibration(prefs.vibrate);
  activeLoopTimer = window.setInterval(() => {
    playBuiltinPattern(toneId, currentVol());
    triggerVibration(prefs.vibrate);
  }, intervalMs);
  activeCapTimer = window.setTimeout(() => stopAlarmLoop(), MAX_ALARM_LOOP_MS);
}

export function fireAlarmNotification(title: string, body: string, tag = 'kinetik-cardio-alarm'): void {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(title, { body, tag });
    }
  } catch {
    // ignore notification errors
  }
}
