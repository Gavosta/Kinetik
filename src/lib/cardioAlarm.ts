// Cardio countdown / alarm utilities with iOS-compatible HTMLAudioElement WAV loops,
// AudioSession playback support (rings even with iOS silent switch on),
// Web Audio API fallback, Screen Wake Lock, and persistent custom audio (IndexedDB).

const PREFS_KEY = 'kinetik_cardio_alarm_v1';
const DB_NAME = 'kinetik_alarm_audio_v1';
const DB_VERSION = 1;
const STORE_NAME = 'sounds';
const CUSTOM_SOUND_KEY = 'custom_alarm';
const MAX_AUDIO_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_ALARM_LOOP_MS = 90_000; // auto-stop safety cap (90s)
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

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

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  // iPadOS 13+ reports Macintosh with touch points
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;
}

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

// ---- Reusable iOS-friendly audio state ----

let sharedAudioCtx: AudioContext | null = null;
let sharedAlarmAudioEl: HTMLAudioElement | null = null;
let alarmAudioUnlocked = false;
let audioUnlockListeners = new Set<(unlocked: boolean) => void>();
let autoUnlockInstalled = false;
let activeLoopTimer: number | null = null;
let activeCapTimer: number | null = null;
let activeObjectUrl: string | null = null;
let activeObjectUrlIsCustom = false;
let activeCustomSoundKey: string | null = null;
let activeAlarmPlaying = false;
let activeWakeLock: WakeLockSentinel | null = null;

const builtinWavUrlCache = new Map<Exclude<CardioAlarmSoundId, 'custom'>, string>();

function notifyUnlockListeners(): void {
  audioUnlockListeners.forEach((cb) => {
    try {
      cb(alarmAudioUnlocked);
    } catch {
      // ignore listener errors
    }
  });
}

export function isAlarmAudioUnlocked(): boolean {
  return alarmAudioUnlocked;
}

export function onAlarmAudioUnlockChange(listener: (unlocked: boolean) => void): () => void {
  audioUnlockListeners.add(listener);
  return () => {
    audioUnlockListeners.delete(listener);
  };
}

/** Tells iOS 16.4+/17+ Safari & PWA to route audio as media playback (bypasses silent switch). */
function enableIOSPlaybackAudioSession(): void {
  try {
    const nav = navigator as unknown as {
      audioSession?: { type: string };
    };
    if (nav.audioSession && nav.audioSession.type !== 'playback') {
      nav.audioSession.type = 'playback';
    }
  } catch {
    // unsupported browser
  }
}

function getSharedAudioElement(): HTMLAudioElement | null {
  if (typeof document === 'undefined' || typeof Audio === 'undefined') return null;
  if (!sharedAlarmAudioEl) {
    const el = new Audio();
    el.preload = 'auto';
    el.setAttribute('playsinline', 'true');
    el.setAttribute('webkit-playsinline', 'true');
    (el as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
    sharedAlarmAudioEl = el;
  }
  return sharedAlarmAudioEl;
}

function safeSetVolume(el: HTMLAudioElement, volume: number): void {
  try {
    el.volume = Math.min(1, Math.max(0.05, volume));
  } catch {
    // read-only on iOS Safari
  }
}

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

// ---- Pure TypeScript looping PCM WAV generator for iOS HTMLAudioElement playback ----

interface ToneSegment {
  freqs: Array<{ f: number; amp: number; wave: 'sine' | 'square' | 'triangle' | 'saw' }>;
  startSec: number;
  durSec: number;
}

function sampleWave(phase: number, wave: 'sine' | 'square' | 'triangle' | 'saw'): number {
  const s = Math.sin(phase);
  if (wave === 'sine') return s;
  if (wave === 'square') return s >= 0 ? 0.65 : -0.65;
  if (wave === 'triangle') return (2 / Math.PI) * Math.asin(s);
  // saw
  const cyc = (phase / (2 * Math.PI)) % 1;
  return (cyc < 0 ? cyc + 1 : cyc) * 2 - 1;
}

function buildBuiltinWavBlobUrl(soundId: Exclude<CardioAlarmSoundId, 'custom'>): string {
  const cached = builtinWavUrlCache.get(soundId);
  if (cached) return cached;

  const sampleRate = 22050;
  let totalSec = 1.4;
  let segments: ToneSegment[] = [];

  if (soundId === 'classic') {
    totalSec = 1.35;
    segments = [
      { freqs: [{ f: 880, amp: 0.55, wave: 'square' }], startSec: 0, durSec: 0.18 },
      { freqs: [{ f: 880, amp: 0.55, wave: 'square' }], startSec: 0.24, durSec: 0.18 },
      { freqs: [{ f: 1046.5, amp: 0.6, wave: 'square' }], startSec: 0.48, durSec: 0.3 },
    ];
  } else if (soundId === 'chime') {
    totalSec = 1.75;
    segments = [
      { freqs: [{ f: 523.25, amp: 0.5, wave: 'sine' }], startSec: 0, durSec: 0.55 },
      { freqs: [{ f: 659.25, amp: 0.5, wave: 'sine' }], startSec: 0.18, durSec: 0.55 },
      { freqs: [{ f: 783.99, amp: 0.55, wave: 'sine' }], startSec: 0.36, durSec: 0.78 },
    ];
  } else if (soundId === 'urgent') {
    totalSec = 1.1;
    for (let i = 0; i < 4; i++) {
      segments.push({
        freqs: [{ f: 1174.66, amp: 0.5, wave: 'saw' }],
        startSec: i * 0.16,
        durSec: 0.11,
      });
    }
  } else {
    // bell
    totalSec = 1.85;
    segments = [
      {
        freqs: [
          { f: 659.25, amp: 0.55, wave: 'triangle' },
          { f: 1318.5, amp: 0.25, wave: 'sine' },
          { f: 1975.5, amp: 0.12, wave: 'sine' },
        ],
        startSec: 0,
        durSec: 1.4,
      },
    ];
  }

  const numSamples = Math.floor(sampleRate * totalSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // Standard 16-bit mono PCM WAV header
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let sum = 0;
    for (const seg of segments) {
      if (t < seg.startSec || t > seg.startSec + seg.durSec) continue;
      const local = t - seg.startSec;
      const attack = Math.min(1, local / 0.012);
      const decay = Math.pow(1 - local / seg.durSec, 1.5);
      const env = attack * decay;
      for (const voice of seg.freqs) {
        sum += sampleWave(2 * Math.PI * voice.f * local, voice.wave) * voice.amp * env;
      }
    }
    const clamped = Math.max(-1, Math.min(1, sum * 0.9));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  builtinWavUrlCache.set(soundId, url);
  return url;
}

/**
 * Call inside a user tap/click handler so iOS Safari/PWA and Android Chrome
 * unlock both HTMLAudioElement and Web Audio API for later alarm triggers.
 */
export function unlockAlarmAudio(): void {
  enableIOSPlaybackAudioSession();

  const ctx = getAudioContext();
  if (ctx) {
    try {
      const buffer = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.start(0);
      if (ctx.state === 'running' && !alarmAudioUnlocked) {
        alarmAudioUnlocked = true;
        notifyUnlockListeners();
      }
    } catch {
      // ignore unlock errors
    }
  }

  // Prime the shared HTMLAudioElement synchronously inside the user gesture for iOS
  const el = getSharedAudioElement();
  if (el && !activeAlarmPlaying) {
    try {
      const hadSrc = el.getAttribute('src');
      if (!hadSrc) {
        el.src = SILENT_WAV_DATA_URI;
      }
      el.loop = false;
      el.muted = false;
      const playPromise = el.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (!activeAlarmPlaying) {
              el.pause();
              el.currentTime = 0;
            }
            if (!alarmAudioUnlocked) {
              alarmAudioUnlocked = true;
              notifyUnlockListeners();
            }
          })
          .catch(() => {
            // browser still requires a direct user interaction
          });
      }
    } catch {
      // ignore priming errors
    }
  }
}

/** Installs passive one-time gesture listeners so any first tap in the app unlocks alarm audio on iOS. */
export function installAlarmAudioAutoUnlock(): () => void {
  if (typeof window === 'undefined' || autoUnlockInstalled) {
    return () => undefined;
  }
  autoUnlockInstalled = true;
  const onGesture = () => {
    unlockAlarmAudio();
    if (alarmAudioUnlocked) {
      window.removeEventListener('pointerdown', onGesture, true);
      window.removeEventListener('touchstart', onGesture, true);
      window.removeEventListener('click', onGesture, true);
      window.removeEventListener('keydown', onGesture, true);
    }
  };
  window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
  window.addEventListener('touchstart', onGesture, { capture: true, passive: true });
  window.addEventListener('click', onGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onGesture, { capture: true, passive: true });

  return () => {
    autoUnlockInstalled = false;
    window.removeEventListener('pointerdown', onGesture, true);
    window.removeEventListener('touchstart', onGesture, true);
    window.removeEventListener('click', onGesture, true);
    window.removeEventListener('keydown', onGesture, true);
  };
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

function playBuiltinPattern(
  soundId: Exclude<CardioAlarmSoundId, 'custom'>,
  volume: number
): { intervalMs: number; playing: boolean } {
  const ctx = getAudioContext();
  if (!ctx) return { intervalMs: 1500, playing: false };
  const vol = Math.min(1, Math.max(0.05, volume));

  if (soundId === 'classic') {
    playTone(ctx, 880, 0, 0.18, vol, 'square');
    playTone(ctx, 880, 0.24, 0.18, vol, 'square');
    playTone(ctx, 1046.5, 0.48, 0.3, vol, 'square');
    return { intervalMs: 1400, playing: ctx.state === 'running' };
  }
  if (soundId === 'chime') {
    playTone(ctx, 523.25, 0, 0.55, vol, 'sine');
    playTone(ctx, 659.25, 0.18, 0.55, vol, 'sine');
    playTone(ctx, 783.99, 0.36, 0.75, vol, 'sine');
    return { intervalMs: 1800, playing: ctx.state === 'running' };
  }
  if (soundId === 'urgent') {
    for (let i = 0; i < 4; i++) {
      playTone(ctx, 1174.66, i * 0.16, 0.11, vol, 'sawtooth');
    }
    return { intervalMs: 1150, playing: ctx.state === 'running' };
  }
  // bell
  playTone(ctx, 659.25, 0, 1.35, vol, 'triangle');
  playTone(ctx, 1318.5, 0, 0.9, vol * 0.45, 'sine');
  playTone(ctx, 1975.5, 0, 0.45, vol * 0.25, 'sine');
  return { intervalMs: 1850, playing: ctx.state === 'running' };
}

function triggerVibration(enabled: boolean): void {
  if (!enabled) return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([350, 150, 350, 150, 500]);
    }
  } catch {
    // ignore unsupported vibration API (iOS does not support navigator.vibrate)
  }
}

export async function acquireAlarmWakeLock(): Promise<void> {
  try {
    const nav = navigator as unknown as {
      wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinel> };
    };
    if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') return;
    if (activeWakeLock && !activeWakeLock.released) return;
    activeWakeLock = await nav.wakeLock.request('screen');
  } catch {
    // Wake Lock unsupported or denied
  }
}

export function releaseAlarmWakeLock(): void {
  if (!activeWakeLock) return;
  try {
    void activeWakeLock.release().catch(() => undefined);
  } catch {
    // ignore
  }
  activeWakeLock = null;
}

export function stopAlarmLoop(): void {
  activeAlarmPlaying = false;
  if (activeLoopTimer !== null) {
    window.clearInterval(activeLoopTimer);
    activeLoopTimer = null;
  }
  if (activeCapTimer !== null) {
    window.clearTimeout(activeCapTimer);
    activeCapTimer = null;
  }
  if (sharedAlarmAudioEl) {
    try {
      sharedAlarmAudioEl.onended = null;
      sharedAlarmAudioEl.pause();
      sharedAlarmAudioEl.currentTime = 0;
    } catch {
      // ignore pause errors
    }
  }
  if (activeObjectUrl && activeObjectUrlIsCustom) {
    URL.revokeObjectURL(activeObjectUrl);
  }
  activeObjectUrl = null;
  activeObjectUrlIsCustom = false;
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
  if (sharedAlarmAudioEl && !sharedAlarmAudioEl.paused && activeCustomSoundKey === key) {
    safeSetVolume(sharedAlarmAudioEl, clamped);
    return true;
  }
  return false;
}

async function playUrlOnSharedElement(
  url: string,
  options: { isCustom: boolean; customKey?: string; loop: boolean; volume: number }
): Promise<boolean> {
  const el = getSharedAudioElement();
  if (!el) return false;
  enableIOSPlaybackAudioSession();
  try {
    if (activeObjectUrl && activeObjectUrlIsCustom && activeObjectUrl !== url) {
      URL.revokeObjectURL(activeObjectUrl);
    }
    el.src = url;
    el.loop = options.loop;
    el.muted = false;
    el.currentTime = 0;
    safeSetVolume(el, options.volume);
    activeObjectUrl = url;
    activeObjectUrlIsCustom = options.isCustom;
    activeCustomSoundKey = options.customKey ?? null;
    await el.play();
    if (!alarmAudioUnlocked) {
      alarmAudioUnlocked = true;
      notifyUnlockListeners();
    }
    return true;
  } catch {
    return false;
  }
}

/** Play a short preview of the currently selected sound (stops any running alarm first). */
export async function previewAlarmSound(
  prefs: CardioAlarmPrefs,
  options?: { customSoundKey?: string; durationMs?: number; skipVibrate?: boolean }
): Promise<void> {
  stopAlarmLoop();
  unlockAlarmAudio();
  activeAlarmPlaying = true;
  const targetVolume = Math.min(1, Math.max(0.05, prefs.volume));
  const durationMs = options?.durationMs ?? 6_000;
  const resolvedKey = options?.customSoundKey ?? CUSTOM_SOUND_KEY;

  if (prefs.soundId === 'custom') {
    const rec = await getCustomAlarmAudio(resolvedKey);
    if (rec) {
      const url = URL.createObjectURL(rec.blob);
      const el = getSharedAudioElement();
      if (el) {
        el.onended = () => {
          if (activeObjectUrl === url) stopAlarmLoop();
        };
      }
      const ok = await playUrlOnSharedElement(url, {
        isCustom: true,
        customKey: resolvedKey,
        loop: false,
        volume: targetVolume,
      });
      if (ok) {
        activeCapTimer = window.setTimeout(() => {
          if (activeObjectUrl === url) stopAlarmLoop();
        }, durationMs);
        if (!options?.skipVibrate) triggerVibration(prefs.vibrate);
        return;
      }
      URL.revokeObjectURL(url);
    }
  }

  const fallbackId: Exclude<CardioAlarmSoundId, 'custom'> =
    prefs.soundId === 'custom' ? 'classic' : prefs.soundId;
  try {
    const wavUrl = buildBuiltinWavBlobUrl(fallbackId);
    const ok = await playUrlOnSharedElement(wavUrl, {
      isCustom: false,
      loop: false,
      volume: targetVolume,
    });
    if (ok) {
      activeCapTimer = window.setTimeout(() => {
        if (activeObjectUrl === wavUrl) stopAlarmLoop();
      }, durationMs);
      if (!options?.skipVibrate) triggerVibration(prefs.vibrate);
      return;
    }
  } catch {
    // fall through to Web Audio
  }

  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      // ignore
    }
  }
  playBuiltinPattern(fallbackId, targetVolume);
  if (!options?.skipVibrate) triggerVibration(prefs.vibrate);
}

/**
 * Start looping the configured alarm sound (and vibration) until stopped.
 * Returns true if audio playback actually started, false if blocked by browser autoplay policy.
 */
export async function startAlarmLoop(
  prefs: CardioAlarmPrefs,
  options?: { progressiveVolume?: boolean; tag?: string; customSoundKey?: string }
): Promise<boolean> {
  stopAlarmLoop();
  enableIOSPlaybackAudioSession();
  activeAlarmPlaying = true;
  const targetVolume = Math.min(1, Math.max(0.05, prefs.volume));
  const resolvedKey = options?.customSoundKey ?? CUSTOM_SOUND_KEY;
  const startTime = Date.now();
  const currentVol = () => {
    if (!options?.progressiveVolume) return targetVolume;
    const elapsed = Date.now() - startTime;
    const progress = Math.min(1, elapsed / 25_000);
    return Math.max(0.12, Number((0.12 + (targetVolume - 0.12) * progress).toFixed(2)));
  };

  const startMaintenanceTimer = () => {
    if (prefs.vibrate || options?.progressiveVolume) {
      activeLoopTimer = window.setInterval(() => {
        if (sharedAlarmAudioEl && options?.progressiveVolume) {
          safeSetVolume(sharedAlarmAudioEl, currentVol());
        }
        if (prefs.vibrate) triggerVibration(true);
      }, 2_200);
    }
    activeCapTimer = window.setTimeout(() => stopAlarmLoop(), MAX_ALARM_LOOP_MS);
  };

  // 1) Try custom audio on the shared pre-unlocked HTMLAudioElement
  if (prefs.soundId === 'custom') {
    const rec = await getCustomAlarmAudio(resolvedKey);
    if (rec) {
      const url = URL.createObjectURL(rec.blob);
      const ok = await playUrlOnSharedElement(url, {
        isCustom: true,
        customKey: resolvedKey,
        loop: true,
        volume: currentVol(),
      });
      if (ok) {
        triggerVibration(prefs.vibrate);
        startMaintenanceTimer();
        return true;
      }
      URL.revokeObjectURL(url);
      activeObjectUrl = null;
      activeObjectUrlIsCustom = false;
    }
  }

  // 2) Try built-in PCM WAV loop on the shared pre-unlocked HTMLAudioElement (most reliable on iOS!)
  const toneId: Exclude<CardioAlarmSoundId, 'custom'> =
    prefs.soundId === 'custom' ? 'classic' : prefs.soundId;
  try {
    const wavUrl = buildBuiltinWavBlobUrl(toneId);
    const ok = await playUrlOnSharedElement(wavUrl, {
      isCustom: false,
      loop: true,
      volume: currentVol(),
    });
    if (ok) {
      triggerVibration(prefs.vibrate);
      startMaintenanceTimer();
      return true;
    }
  } catch {
    // fall through to Web Audio fallback
  }

  // 3) Fallback to Web Audio API (await resume so suspended contexts recover cleanly)
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      // ignore
    }
  }
  const first = playBuiltinPattern(toneId, currentVol());
  triggerVibration(prefs.vibrate);
  activeLoopTimer = window.setInterval(() => {
    playBuiltinPattern(toneId, currentVol());
    triggerVibration(prefs.vibrate);
  }, first.intervalMs);
  activeCapTimer = window.setTimeout(() => stopAlarmLoop(), MAX_ALARM_LOOP_MS);

  return first.playing;
}

export function fireAlarmNotification(
  title: string,
  body: string,
  tag = 'kinetik-cardio-alarm'
): void {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(title, { body, tag, requireInteraction: true });
    }
  } catch {
    // ignore notification errors
  }
}
