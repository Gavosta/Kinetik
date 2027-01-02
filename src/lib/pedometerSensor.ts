// High-accuracy built-in pedometer:
// - On Capacitor Android APK: uses native hardware TYPE_STEP_COUNTER foreground service (24/7 screen-off)
// - On Web/PWA: uses strict biomechanical gait validation on DeviceMotionEvent + Service Worker notification
// Both modes roll over automatically at midnight into Podomètre & Cardio.

import {
  getNativePedometerPlugin,
  type NativePedometerState,
} from './nativePedometer';
import type { LivePedometerSyncState } from './googleDriveSync';

export type PedometerSensitivity = 'low' | 'normal' | 'high';

export type PedometerSensorStatus =
  | 'idle'
  | 'listening'
  | 'paused'
  | 'permission-denied'
  | 'unsupported'
  | 'no-signal';

export type PedometerMode = 'web' | 'android-native';

export interface PedometerRolloverRecord {
  dateYmd: string;
  steps: number;
  elapsedSec: number;
  startedAt: string | null;
}

export interface LivePedometerSnapshot {
  status: PedometerSensorStatus;
  mode: PedometerMode;
  nativeSensorType: 'step_counter' | 'step_detector' | 'none';
  steps: number;
  elapsedSec: number;
  cadenceSpm: number;
  dailyGoal: number;
  sensitivity: PedometerSensitivity;
  customStrideM: number | null;
  startedAt: string | null;
  error: string | null;
  sensorSupported: boolean;
  notificationsEnabled: boolean;
  notificationsSupported: boolean;
  gaitConfirmed: boolean;
  pendingSteps: number;
  rejectedCount: number;
  inTransit: boolean;
  transitType: 'vehicle' | 'bicycle' | 'none';
  batteryOptimizationIgnored: boolean;
  dateYmd: string;
}

interface PersistedPedometerState {
  steps: number;
  elapsedSec: number;
  dailyGoal: number;
  sensitivity: PedometerSensitivity;
  customStrideM: number | null;
  startedAt: string | null;
  dateYmd: string;
  lastRolledOverDateYmd: string | null;
  notificationsEnabled: boolean;
  autoKeepActive: boolean;
  updatedAt?: string;
}

const STORAGE_KEY = 'kinetik_live_pedometer_v1';
const NOTIFICATION_TAG = 'kinetik-pedometer';

// Strict biomechanical gait constants (prevents car vibrations, shaking, desk taps, phone handling, and phantom counts)
const MIN_STEP_INTERVAL_MS = 340; // max ~176 spm (anti-shake)
const MAX_STEP_INTERVAL_MS = 1650; // min ~36 spm
const GAIT_CONFIRM_STEPS = 6; // catches genuine short walks while rejecting 1–5 bumps/pickups
const CADENCE_VARIANCE_RATIO = 0.32; // consecutive intervals must stay within ±32% of mean
const SHOCK_LIMIT_MS2 = 7.5; // violent bumps / drops / phone pickups invalidate gait buffer
const NOISE_FLOOR_MS2 = 0.42; // stronger stationary micro-jitter floor
const MAX_ROTATION_DEG_S = 220; // high angular speed indicates flipping/picking up/handling phone
const RAPID_BUZZ_INTERVAL_MS = 240; // repeated sub-240ms peaks indicate motor/road vibration
const MAX_STEPS_PER_MINUTE = 180; // hard sanity anti-shake cap

const THRESHOLDS: Record<PedometerSensitivity, number> = {
  low: 2.15,
  normal: 1.55,
  high: 1.18,
};

interface DeviceMotionEventWithPermission extends DeviceMotionEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

export function getTodayYmd(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function isMotionSupported(): boolean {
  return typeof window !== 'undefined' && 'DeviceMotionEvent' in window;
}

function isNotificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

function loadPersisted(): PersistedPedometerState {
  const today = getTodayYmd();
  const fallback: PersistedPedometerState = {
    steps: 0,
    elapsedSec: 0,
    dailyGoal: 10000,
    sensitivity: 'normal',
    customStrideM: null,
    startedAt: null,
    dateYmd: today,
    lastRolledOverDateYmd: null,
    notificationsEnabled: false,
    autoKeepActive: true,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedPedometerState>;
    const sensitivity: PedometerSensitivity =
      parsed.sensitivity === 'low' || parsed.sensitivity === 'high' ? parsed.sensitivity : 'normal';
    const dailyGoal =
      typeof parsed.dailyGoal === 'number' &&
      Number.isFinite(parsed.dailyGoal) &&
      parsed.dailyGoal >= 500
        ? Math.round(parsed.dailyGoal)
        : 10000;
    const customStrideM =
      typeof parsed.customStrideM === 'number' &&
      Number.isFinite(parsed.customStrideM) &&
      parsed.customStrideM >= 0.4 &&
      parsed.customStrideM <= 1.4
        ? Number(parsed.customStrideM.toFixed(3))
        : null;
    return {
      steps:
        typeof parsed.steps === 'number' && Number.isFinite(parsed.steps) && parsed.steps >= 0
          ? Math.round(parsed.steps)
          : 0,
      elapsedSec:
        typeof parsed.elapsedSec === 'number' &&
        Number.isFinite(parsed.elapsedSec) &&
        parsed.elapsedSec >= 0
          ? Math.round(parsed.elapsedSec)
          : 0,
      dailyGoal,
      sensitivity,
      customStrideM,
      startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : null,
      dateYmd: typeof parsed.dateYmd === 'string' ? parsed.dateYmd : today,
      lastRolledOverDateYmd:
        typeof parsed.lastRolledOverDateYmd === 'string' ? parsed.lastRolledOverDateYmd : null,
      notificationsEnabled: Boolean(parsed.notificationsEnabled),
      autoKeepActive: true,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return fallback;
  }
}

function savePersisted(state: PersistedPedometerState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

// Singleton state
const initial = loadPersisted();
let dateYmd = initial.dateYmd;
let lastRolledOverDateYmd = initial.lastRolledOverDateYmd;
let steps = initial.steps;
let elapsedSec = initial.elapsedSec;
let dailyGoal = initial.dailyGoal;
let sensitivity: PedometerSensitivity = initial.sensitivity;
let customStrideM: number | null = initial.customStrideM;
let startedAt = initial.startedAt;
let notificationsEnabled = initial.notificationsEnabled;
let autoKeepActive = initial.autoKeepActive;
let lastUpdatedAt = initial.updatedAt || '';
let inTransit = false;
let transitType: 'vehicle' | 'bicycle' | 'none' = 'none';
let batteryOptimizationIgnored = true;

let status: PedometerSensorStatus = isMotionSupported()
  ? steps > 0 || elapsedSec > 0
    ? 'paused'
    : 'idle'
  : 'unsupported';
let error: string | null = isMotionSupported()
  ? null
  : 'Ce navigateur ne fournit pas de capteur de mouvement. Utilisez un smartphone ou ajoutez vos pas manuellement.';

// Biomechanical gait filter state
let baseline = 9.81;
let smoothed = 0;
let peakArmed = false;
let currentPeak = 0;
let currentTrough = 0;
let lastCandidateTs = 0;
let gaitConfirmed = false;
let pendingSteps = 0;
let rejectedCount = 0;
let stepIntervals: number[] = [];
let recentStepTimestamps: number[] = [];
let lastMinuteWindowTs: number[] = [];
let lastRapidPeakTs = 0;
let rapidBuzzCount = 0;
let receivedAnyEvent = false;

let listenerAttached = false;
let tickIntervalId: number | null = null;
let dayWatchIntervalId: number | null = null;
let lastTickTs = 0;
let noSignalTimeoutId: number | null = null;
let wakeLock: WakeLockSentinel | null = null;
let lastNotificationTs = 0;
let lastNotificationSteps = -1;
let lastNotificationGoal = -1;
let lastNotificationStatus: PedometerSensorStatus | null = null;

let metricsEstimator: ((steps: number) => { distanceKm: number; calories: number }) | null = null;
let rolloverHandler: ((record: PedometerRolloverRecord) => void) | null = null;
const pendingRolloverQueue: PedometerRolloverRecord[] = [];
const subscribers = new Set<(snap: LivePedometerSnapshot) => void>();

// Native Android foreground service state
const nativePlugin = getNativePedometerPlugin();
let nativeModeActive = false;
let nativeSensorType: 'step_counter' | 'step_detector' | 'none' = 'none';
let nativeInitPromise: Promise<void> | null = null;
let nativeListenerBound = false;
let nativeHeightCm = 175;
let nativeWeightKg = 75;
let nativeLastStepsForCadence = 0;
let nativeLastStepsTs = 0;

function resetGaitBuffer(countAsRejected = false): void {
  if (countAsRejected && pendingSteps > 0) {
    rejectedCount += pendingSteps;
  }
  gaitConfirmed = false;
  pendingSteps = 0;
  stepIntervals = [];
  peakArmed = false;
  currentPeak = 0;
  currentTrough = 0;
}

function computeCadence(): number {
  const now = Date.now();
  recentStepTimestamps = recentStepTimestamps.filter((t) => now - t <= 20000);
  if (recentStepTimestamps.length < 2) return 0;
  const latest = recentStepTimestamps[recentStepTimestamps.length - 1];
  // Clear cadence promptly once walking stops instead of decaying a fake low spm
  if (now - latest > 6000) return 0;
  if (nativeModeActive && !gaitConfirmed) return 0;
  const spanSec = (latest - recentStepTimestamps[0]) / 1000;
  if (spanSec < 1.8) return 0;
  const spm = Math.round(((recentStepTimestamps.length - 1) / spanSec) * 60);
  return spm > 200 ? 0 : spm;
}

function getSnapshot(): LivePedometerSnapshot {
  return {
    status,
    mode: nativeModeActive ? 'android-native' : 'web',
    nativeSensorType,
    steps,
    elapsedSec,
    cadenceSpm: status === 'listening' ? computeCadence() : 0,
    dailyGoal,
    sensitivity,
    customStrideM,
    startedAt,
    error,
    sensorSupported: nativeModeActive || isMotionSupported(),
    notificationsEnabled,
    notificationsSupported: nativeModeActive || isNotificationsSupported(),
    gaitConfirmed,
    pendingSteps,
    rejectedCount,
    inTransit,
    transitType,
    batteryOptimizationIgnored,
    dateYmd,
  };
}

function markLiveUpdated(): void {
  lastUpdatedAt = new Date().toISOString();
}

function persistCurrent(): void {
  savePersisted({
    steps,
    elapsedSec,
    dailyGoal,
    sensitivity,
    customStrideM,
    startedAt,
    dateYmd,
    lastRolledOverDateYmd,
    notificationsEnabled,
    autoKeepActive,
    updatedAt: lastUpdatedAt,
  });
}

function emit(): void {
  const snap = getSnapshot();
  subscribers.forEach((cb) => cb(snap));
}

async function showOrUpdateNotification(
  title: string,
  body: string,
  options?: { tag?: string; silent?: boolean }
): Promise<void> {
  if (!isNotificationsSupported() || Notification.permission !== 'granted') return;
  const tag = options?.tag ?? NOTIFICATION_TAG;
  const payload: NotificationOptions = {
    body,
    tag,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    silent: options?.silent ?? true,
    requireInteraction: false,
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, payload);
        return;
      }
    }
  } catch {
    // fall through to direct Notification API
  }

  try {
    new Notification(title, payload);
  } catch {
    // ignore browser notification restrictions
  }
}

async function closeActiveNotification(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.getNotifications === 'function') {
        const list = await reg.getNotifications({ tag: NOTIFICATION_TAG });
        list.forEach((n) => n.close());
      }
    }
  } catch {
    // ignore
  }
}

function syncPersistentNotification(force = false): void {
  if (!notificationsEnabled || !isNotificationsSupported() || Notification.permission !== 'granted') {
    return;
  }
  const now = Date.now();
  const statusChanged = status !== lastNotificationStatus;
  const goalChanged = dailyGoal !== lastNotificationGoal;
  const stepsDelta = Math.abs(steps - lastNotificationSteps);
  if (!force && !statusChanged && !goalChanged && stepsDelta < 20 && now - lastNotificationTs < 25000) {
    return;
  }
  lastNotificationTs = now;
  lastNotificationSteps = steps;
  lastNotificationStatus = status;
  lastNotificationGoal = dailyGoal;

  const est = metricsEstimator
    ? metricsEstimator(steps)
    : { distanceKm: Number(((steps * 0.74) / 1000).toFixed(2)), calories: Math.round(steps * 0.04) };
  const pct = Math.min(100, Math.round((steps / Math.max(1, dailyGoal)) * 100));

  const title = `${steps.toLocaleString('fr-FR')} / ${dailyGoal.toLocaleString('fr-FR')} pas`;

  const body = `${est.calories} kcal (${pct}% de l’objectif)`;

  void showOrUpdateNotification(title, body, { tag: NOTIFICATION_TAG, silent: true });
}

function commitStep(now: number): void {
  // Hard anti-spam cap per rolling 60s window
  lastMinuteWindowTs = lastMinuteWindowTs.filter((t) => now - t <= 60000);
  if (lastMinuteWindowTs.length >= MAX_STEPS_PER_MINUTE) {
    rejectedCount += 1;
    return;
  }
  lastMinuteWindowTs.push(now);
  recentStepTimestamps.push(now);
  steps += 1;
}

function handleCandidateStep(now: number): void {
  if (lastCandidateTs === 0) {
    lastCandidateTs = now;
    pendingSteps = 1;
    stepIntervals = [];
    return;
  }

  const interval = now - lastCandidateTs;

  // Reject impossible double-bounce peaks
  if (interval < MIN_STEP_INTERVAL_MS) {
    return;
  }

  // Pause longer than a normal walking stride resets the gait gate
  if (interval > MAX_STEP_INTERVAL_MS) {
    resetGaitBuffer(true);
    lastCandidateTs = now;
    pendingSteps = 1;
    emit();
    return;
  }

  lastCandidateTs = now;

  // Check rhythmic cadence consistency against recent intervals
  if (stepIntervals.length >= 2) {
    const avg = stepIntervals.reduce((a, b) => a + b, 0) / stepIntervals.length;
    const deviation = Math.abs(interval - avg) / avg;
    if (deviation > CADENCE_VARIANCE_RATIO) {
      // Irregular movement (hand waving, car pothole, fidgeting) -> restart gate
      resetGaitBuffer(true);
      lastCandidateTs = now;
      pendingSteps = 1;
      emit();
      return;
    }
  }

  stepIntervals.push(interval);
  if (stepIntervals.length > 8) stepIntervals.shift();

  if (!gaitConfirmed) {
    pendingSteps += 1;
    if (pendingSteps >= GAIT_CONFIRM_STEPS) {
      gaitConfirmed = true;
      // Commit all verified consecutive steps at once
      for (let i = 0; i < pendingSteps; i++) {
        const ts = now - (pendingSteps - 1 - i) * Math.round(interval);
        commitStep(ts);
      }
      pendingSteps = 0;
      markLiveUpdated();
      persistCurrent();
      syncPersistentNotification();
      emit();
    } else {
      emit();
    }
  } else {
    commitStep(now);
    if (steps % 5 === 0) {
      markLiveUpdated();
      persistCurrent();
    }
    syncPersistentNotification();
    emit();
  }
}

function dispatchRolloverRecord(record: PedometerRolloverRecord): void {
  if (rolloverHandler) {
    rolloverHandler(record);
  } else if (!pendingRolloverQueue.some((item) => item.dateYmd === record.dateYmd)) {
    pendingRolloverQueue.push(record);
  }
}

export function checkAndRolloverPedometerDay(): void {
  if (nativeModeActive) return; // Native foreground service owns midnight rollover on Android APK
  const today = getTodayYmd();
  if (dateYmd === today) return;

  const previousDate = dateYmd;
  const previousSteps = steps;
  const previousElapsed = elapsedSec;
  const previousStartedAt = startedAt;

  // Immediately reset state to today so we never double-count or miss the reset
  dateYmd = today;
  steps = 0;
  elapsedSec = 0;
  startedAt = status === 'listening' ? new Date().toISOString() : null;
  recentStepTimestamps = [];
  lastMinuteWindowTs = [];
  lastCandidateTs = 0;
  resetGaitBuffer(false);
  rejectedCount = 0;

  if (previousSteps > 0 && lastRolledOverDateYmd !== previousDate) {
    lastRolledOverDateYmd = previousDate;
    dispatchRolloverRecord({
      dateYmd: previousDate,
      steps: previousSteps,
      elapsedSec: previousElapsed,
      startedAt: previousStartedAt,
    });
    if (notificationsEnabled) {
      void showOrUpdateNotification(
        'Kinetik · Journée enregistrée',
        `${previousSteps.toLocaleString('fr-FR')} pas ajoutés à Cardio et Podomètre. Compteur remis à zéro.`,
        { tag: 'kinetik-pedometer-rollover', silent: true }
      );
    }
  }

  persistCurrent();
  syncPersistentNotification(true);
  emit();
}

function handleDeviceMotion(event: DeviceMotionEvent): void {
  checkAndRolloverPedometerDay();

  // Reject rapid phone flipping / picking up / hand manipulation via gyroscope when available
  const rot = event.rotationRate;
  if (rot && (rot.alpha !== null || rot.beta !== null || rot.gamma !== null)) {
    const angularSpeed = Math.sqrt(
      (rot.alpha ?? 0) ** 2 + (rot.beta ?? 0) ** 2 + (rot.gamma ?? 0) ** 2
    );
    if (angularSpeed > MAX_ROTATION_DEG_S) {
      resetGaitBuffer(true);
      rejectedCount += 1;
      emit();
      return;
    }
  }

  const accelInc = event.accelerationIncludingGravity;
  const accel = event.acceleration;

  let x = 0;
  let y = 0;
  let z = 0;
  let hasGravity = true;

  if (accelInc && (accelInc.x !== null || accelInc.y !== null || accelInc.z !== null)) {
    x = accelInc.x ?? 0;
    y = accelInc.y ?? 0;
    z = accelInc.z ?? 0;
    hasGravity = true;
  } else if (accel && (accel.x !== null || accel.y !== null || accel.z !== null)) {
    x = accel.x ?? 0;
    y = accel.y ?? 0;
    z = accel.z ?? 0;
    hasGravity = false;
  } else {
    return;
  }

  const rawMagnitude = Math.sqrt(x * x + y * y + z * z);

  if (!receivedAnyEvent) {
    receivedAnyEvent = true;
    if (noSignalTimeoutId !== null) {
      window.clearTimeout(noSignalTimeoutId);
      noSignalTimeoutId = null;
    }
    baseline = hasGravity ? rawMagnitude : 0;
    smoothed = 0;
    currentPeak = 0;
    currentTrough = 0;
    error = null;
  }

  if (hasGravity) {
    baseline = baseline * 0.92 + rawMagnitude * 0.08;
  } else {
    baseline = 0;
  }

  let dynamic = rawMagnitude - baseline;

  // Reject violent shocks / drops / phone pickups
  if (Math.abs(dynamic) > SHOCK_LIMIT_MS2) {
    resetGaitBuffer(true);
    rejectedCount += 1;
    emit();
    return;
  }

  // Stationary micro-noise floor
  if (Math.abs(dynamic) < NOISE_FLOOR_MS2) {
    dynamic = 0;
  }

  smoothed = smoothed * 0.55 + dynamic * 0.45;

  const threshold = THRESHOLDS[sensitivity];
  const resetThreshold = threshold * 0.35;

  if (smoothed < currentTrough) currentTrough = smoothed;
  if (smoothed > currentPeak) currentPeak = smoothed;

  if (!peakArmed && smoothed > threshold) {
    const now = Date.now();
    // Detect rapid motor/road vibration buzz (< 240ms between peaks)
    if (lastRapidPeakTs > 0 && now - lastRapidPeakTs < RAPID_BUZZ_INTERVAL_MS) {
      rapidBuzzCount += 1;
      if (rapidBuzzCount >= 2) {
        resetGaitBuffer(true);
        rejectedCount += 1;
        rapidBuzzCount = 0;
        lastRapidPeakTs = now;
        emit();
        return;
      }
    } else {
      rapidBuzzCount = 0;
    }
    lastRapidPeakTs = now;
    peakArmed = true;
    currentPeak = smoothed;
  } else if (peakArmed && smoothed < resetThreshold) {
    const swing = currentPeak - currentTrough;
    peakArmed = false;
    currentPeak = 0;
    currentTrough = 0;

    // Minimum peak-to-trough amplitude ensures real footstrike waveform (rejects vibrations)
    if (swing >= threshold * 1.25) {
      handleCandidateStep(Date.now());
    }
  }
}

async function acquireWakeLock(): Promise<void> {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
    }
  } catch {
    // wake lock unsupported or rejected
  }
}

async function releaseWakeLock(): Promise<void> {
  try {
    if (wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    wakeLock = null;
  }
}

function stopTimerAndListener(): void {
  if (listenerAttached && typeof window !== 'undefined') {
    window.removeEventListener('devicemotion', handleDeviceMotion);
    listenerAttached = false;
  }
  if (tickIntervalId !== null) {
    window.clearInterval(tickIntervalId);
    tickIntervalId = null;
  }
  if (noSignalTimeoutId !== null) {
    window.clearTimeout(noSignalTimeoutId);
    noSignalTimeoutId = null;
  }
  void releaseWakeLock();
}

function applyNativeState(st: NativePedometerState, preserveUpdatedAt = false): void {
  if (!st.available) {
    nativeModeActive = false;
    nativeSensorType = 'none';
    emit();
    return;
  }

  nativeModeActive = true;
  nativeSensorType = st.sensorType;

  // Track approximate cadence only during live confirmed walking deltas (not Doze wake batches)
  const now = Date.now();
  const intervalMs = now - nativeLastStepsTs;
  if (
    st.gaitConfirmed &&
    st.steps > nativeLastStepsForCadence &&
    nativeLastStepsTs > 0 &&
    intervalMs >= 500 &&
    intervalMs <= 12000
  ) {
    const delta = Math.min(20, st.steps - nativeLastStepsForCadence);
    for (let i = 0; i < delta; i++) {
      const ratio = (i + 1) / delta;
      recentStepTimestamps.push(Math.round(nativeLastStepsTs + intervalMs * ratio));
    }
  } else if (!st.gaitConfirmed) {
    recentStepTimestamps = [];
  }
  nativeLastStepsForCadence = st.steps;
  nativeLastStepsTs = now;

  const nextSteps = Math.max(0, Math.round(st.steps || 0));
  const nextElapsed = Math.max(0, Math.round(st.elapsedSec || 0));
  const nextDateYmd = st.dateYmd || getTodayYmd();
  const nextGoal =
    typeof st.dailyGoal === 'number' && st.dailyGoal >= 500
      ? Math.round(st.dailyGoal)
      : dailyGoal;
  if (
    !preserveUpdatedAt &&
    (nextSteps !== steps ||
      nextElapsed !== elapsedSec ||
      nextDateYmd !== dateYmd ||
      nextGoal !== dailyGoal)
  ) {
    markLiveUpdated();
  }

  steps = nextSteps;
  elapsedSec = nextElapsed;
  dateYmd = nextDateYmd;
  dailyGoal = nextGoal;
  autoKeepActive = true;
  notificationsEnabled = Boolean(st.running) && st.notificationPermissionGranted !== false;
  gaitConfirmed = Boolean(st.gaitConfirmed);
  pendingSteps = Math.max(0, Math.round(st.pendingSteps || 0));
  rejectedCount = Math.max(0, Math.round(st.rejectedCount || 0));
  inTransit = Boolean(st.inTransit);
  transitType = st.transitType === 'vehicle' || st.transitType === 'bicycle' ? st.transitType : 'none';
  if (typeof st.batteryOptimizationIgnored === 'boolean') {
    batteryOptimizationIgnored = st.batteryOptimizationIgnored;
  }
  if (
    typeof st.customStrideM === 'number' &&
    st.customStrideM >= 0.4 &&
    st.customStrideM <= 1.4 &&
    customStrideM === null
  ) {
    customStrideM = Number(st.customStrideM.toFixed(3));
  }
  error = st.error || null;

  if (st.running) {
    status = 'listening';
    if (!startedAt) startedAt = new Date().toISOString();
  } else if (st.error && st.error.toLowerCase().includes('refus')) {
    status = 'permission-denied';
  } else {
    status = 'idle';
  }

  // Drain any midnight rollovers queued by the native foreground service while app was closed
  if (Array.isArray(st.pendingRollovers) && st.pendingRollovers.length > 0 && nativePlugin) {
    const ackDates: string[] = [];
    for (const item of st.pendingRollovers) {
      if (!item || !item.dateYmd || item.steps <= 0) continue;
      dispatchRolloverRecord({
        dateYmd: item.dateYmd,
        steps: Math.round(item.steps),
        elapsedSec: Math.max(60, Math.round(item.elapsedSec || 60)),
        startedAt: null,
      });
      ackDates.push(item.dateYmd);
    }
    if (ackDates.length > 0) {
      void nativePlugin.ackRollovers({ dates: ackDates }).catch(() => undefined);
    }
  }

  persistCurrent();
  emit();
}

async function ensureNativeBridge(): Promise<boolean> {
  if (!nativePlugin) return false;
  if (!nativeInitPromise) {
    nativeInitPromise = (async () => {
      try {
        if (!nativeListenerBound) {
          nativeListenerBound = true;
          await nativePlugin.addListener('stepsUpdated', (state) => {
            applyNativeState(state);
          });
        }
        const state = await nativePlugin.getState();
        applyNativeState(state);
      } catch {
        nativeModeActive = false;
      }
    })();
  }
  await nativeInitPromise;
  return nativeModeActive;
}

function ensureDayWatcher(): void {
  if (typeof window === 'undefined' || dayWatchIntervalId !== null) return;
  dayWatchIntervalId = window.setInterval(() => {
    if (nativeModeActive && nativePlugin) {
      void nativePlugin.getState().then(applyNativeState).catch(() => undefined);
      return;
    }
    checkAndRolloverPedometerDay();
    // Auto-expire unconfirmed gait buffer after 2.2s of stillness
    if (pendingSteps > 0 && lastCandidateTs > 0 && Date.now() - lastCandidateTs > 2200) {
      resetGaitBuffer(true);
      emit();
    }
  }, 15000);
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (nativeModeActive && nativePlugin) {
        void nativePlugin.getState().then(applyNativeState).catch(() => undefined);
        return;
      }
      checkAndRolloverPedometerDay();
      if (status === 'listening') {
        void acquireWakeLock();
        syncPersistentNotification(true);
      }
    }
  });
  window.addEventListener('focus', () => {
    if (nativeModeActive && nativePlugin) {
      void nativePlugin.getState().then(applyNativeState).catch(() => undefined);
      return;
    }
    checkAndRolloverPedometerDay();
  });
}

ensureDayWatcher();
if (nativePlugin) {
  void ensureNativeBridge();
}

export function syncNativePedometerProfile(heightCm: number, weightKg?: number): void {
  if (Number.isFinite(heightCm) && heightCm > 50) nativeHeightCm = heightCm;
  if (typeof weightKg === 'number' && Number.isFinite(weightKg) && weightKg > 20) {
    nativeWeightKg = weightKg;
  }
  if (nativeModeActive && nativePlugin) {
    void nativePlugin
      .updateConfig({
        dailyGoal,
        heightCm: nativeHeightCm,
        weightKg: nativeWeightKg,
        strideM: customStrideM ?? -1,
      })
      .catch(() => undefined);
  }
}

export function getLivePedometerStrideM(): number | null {
  return customStrideM;
}

export function setLivePedometerStrideM(strideM: number | null): void {
  if (strideM === null) {
    customStrideM = null;
  } else if (Number.isFinite(strideM) && strideM >= 0.4 && strideM <= 1.4) {
    customStrideM = Number(strideM.toFixed(3));
  } else {
    return;
  }
  markLiveUpdated();
  persistCurrent();
  if (nativeModeActive && nativePlugin) {
    void nativePlugin
      .updateConfig({
        dailyGoal,
        heightCm: nativeHeightCm,
        weightKg: nativeWeightKg,
        strideM: customStrideM ?? -1,
      })
      .then(applyNativeState)
      .catch(() => undefined);
    return;
  }
  syncPersistentNotification(true);
  emit();
}

export async function requestBatteryOptimizationExemption(): Promise<void> {
  if (!nativePlugin) return;
  try {
    const st = await nativePlugin.requestIgnoreBatteryOptimizations();
    applyNativeState(st);
  } catch {
    // ignore on unsupported OEMs
  }
}

export function registerPedometerMetricsEstimator(
  fn: (steps: number) => { distanceKm: number; calories: number }
): void {
  metricsEstimator = fn;
}

export function registerPedometerRolloverHandler(
  handler: (record: PedometerRolloverRecord) => void
): void {
  rolloverHandler = handler;
  if (pendingRolloverQueue.length > 0) {
    const items = pendingRolloverQueue.splice(0, pendingRolloverQueue.length);
    items.forEach((rec) => handler(rec));
  }
  if (nativePlugin) {
    void ensureNativeBridge()
      .then((isNative) => {
        if (isNative) {
          return nativePlugin.getState().then(applyNativeState);
        }
        checkAndRolloverPedometerDay();
        return undefined;
      })
      .catch(() => undefined);
  } else {
    checkAndRolloverPedometerDay();
  }
}

export function subscribeLivePedometer(
  listener: (snap: LivePedometerSnapshot) => void
): () => void {
  subscribers.add(listener);
  checkAndRolloverPedometerDay();
  listener(getSnapshot());
  return () => {
    subscribers.delete(listener);
  };
}

export function getLivePedometerSnapshot(): LivePedometerSnapshot {
  return getSnapshot();
}

export async function setLivePedometerNotificationsEnabled(enabled: boolean): Promise<{
  ok: boolean;
  message?: string;
}> {
  if (nativePlugin) {
    const isNative = await ensureNativeBridge();
    if (isNative) {
      const st = await nativePlugin.requestPermissions();
      applyNativeState(st);
      if (st.notificationPermissionGranted === false) {
        return {
          ok: false,
          message:
            'Autorisation de notification refusée. Activez les notifications Kinetik dans les paramètres Android.',
        };
      }
      if (!st.running) {
        const started = await nativePlugin.start({
          dailyGoal,
          heightCm: nativeHeightCm,
          weightKg: nativeWeightKg,
        });
        applyNativeState(started);
      }
      if (!enabled) {
        return {
          ok: false,
          message:
            'Sur Android, la notification permanente reste affichée pour maintenir le podomètre actif 24/7 sans interruption.',
        };
      }
      return { ok: true };
    }
  }

  if (!enabled) {
    notificationsEnabled = false;
    persistCurrent();
    void closeActiveNotification();
    emit();
    return { ok: true };
  }

  if (!isNotificationsSupported()) {
    notificationsEnabled = false;
    persistCurrent();
    emit();
    return {
      ok: false,
      message: 'Les notifications ne sont pas prises en charge sur ce navigateur.',
    };
  }

  let perm = Notification.permission;
  if (perm === 'default') {
    try {
      perm = await Notification.requestPermission();
    } catch {
      perm = 'denied';
    }
  }

  if (perm !== 'granted') {
    notificationsEnabled = false;
    persistCurrent();
    emit();
    return {
      ok: false,
      message:
        'Autorisation de notification refusée. Activez les notifications pour garder le podomètre visible dans le panneau.',
    };
  }

  notificationsEnabled = true;
  persistCurrent();
  syncPersistentNotification(true);
  emit();
  return { ok: true };
}

export async function startLivePedometer(): Promise<void> {
  if (nativePlugin) {
    const isNative = await ensureNativeBridge();
    if (isNative) {
      stopTimerAndListener();
      const st = await nativePlugin.start({
        dailyGoal,
        heightCm: nativeHeightCm,
        weightKg: nativeWeightKg,
        strideM: customStrideM ?? -1,
      });
      applyNativeState(st);
      return;
    }
  }

  checkAndRolloverPedometerDay();

  if (!isMotionSupported()) {
    status = 'unsupported';
    error =
      'Ce navigateur ne fournit pas de capteur de mouvement. Utilisez un smartphone ou ajoutez vos pas manuellement.';
    emit();
    return;
  }

  const ctor = window.DeviceMotionEvent as unknown as DeviceMotionEventWithPermission;
  if (typeof ctor.requestPermission === 'function') {
    try {
      const perm = await ctor.requestPermission();
      if (perm !== 'granted') {
        status = 'permission-denied';
        error =
          'Autorisation de mouvement refusée. Activez l’accès aux capteurs de mouvement dans les réglages du navigateur.';
        emit();
        return;
      }
    } catch {
      status = 'permission-denied';
      error = 'Impossible d’obtenir l’autorisation du capteur de mouvement.';
      emit();
      return;
    }
  }

  if (!startedAt) {
    startedAt = new Date().toISOString();
  }
  autoKeepActive = true;
  error = null;
  status = 'listening';
  receivedAnyEvent = false;
  lastCandidateTs = 0;
  resetGaitBuffer(false);

  if (!listenerAttached) {
    window.addEventListener('devicemotion', handleDeviceMotion, { passive: true });
    listenerAttached = true;
  }

  lastTickTs = Date.now();
  if (tickIntervalId === null) {
    tickIntervalId = window.setInterval(() => {
      checkAndRolloverPedometerDay();
      const now = Date.now();
      const delta = Math.max(0, Math.floor((now - lastTickTs) / 1000));
      if (delta >= 1) {
        elapsedSec += delta;
        lastTickTs += delta * 1000;
        if (elapsedSec % 10 === 0) {
          markLiveUpdated();
          persistCurrent();
        }
        syncPersistentNotification();
        emit();
      }
    }, 1000);
  }

  if (noSignalTimeoutId !== null) window.clearTimeout(noSignalTimeoutId);
  noSignalTimeoutId = window.setTimeout(() => {
    if (status === 'listening' && !receivedAnyEvent) {
      status = 'no-signal';
      autoKeepActive = false;
      error =
        'Aucun signal accéléromètre détecté sur cet appareil. Sur téléphone, vérifiez les autorisations de mouvement ; sinon utilisez la saisie manuelle ci-dessous.';
      stopTimerAndListener();
      persistCurrent();
      emit();
    }
  }, 2600);

  void acquireWakeLock();
  persistCurrent();
  syncPersistentNotification(true);
  emit();
}

export function pauseLivePedometer(): void {
  // Always-on policy: pausing is disabled so tracking stays continuous 24/7.
}

export function resetLivePedometer(): void {
  if (nativeModeActive && nativePlugin) {
    recentStepTimestamps = [];
    nativeLastStepsForCadence = 0;
    void nativePlugin.resetToday().then(applyNativeState).catch(() => undefined);
    return;
  }
  steps = 0;
  elapsedSec = 0;
  startedAt = status === 'listening' ? new Date().toISOString() : null;
  recentStepTimestamps = [];
  lastMinuteWindowTs = [];
  lastCandidateTs = 0;
  rejectedCount = 0;
  resetGaitBuffer(false);
  markLiveUpdated();
  persistCurrent();
  syncPersistentNotification(true);
  emit();
}

export function clearLivePedometerTransit(): void {
  inTransit = false;
  transitType = 'none';
  if (nativeModeActive && nativePlugin) {
    void nativePlugin.clearTransit().then(applyNativeState).catch(() => undefined);
  }
  emit();
}

export function setLivePedometerGoal(goal: number): void {
  if (!Number.isFinite(goal) || goal < 500 || goal > 100000) return;
  dailyGoal = Math.round(goal);
  markLiveUpdated();
  persistCurrent();
  emit();
  if (nativeModeActive && nativePlugin) {
    void nativePlugin
      .updateConfig({
        dailyGoal,
        heightCm: nativeHeightCm,
        weightKg: nativeWeightKg,
        strideM: customStrideM ?? -1,
      })
      .then(applyNativeState)
      .catch(() => undefined);
    return;
  }
  syncPersistentNotification(true);
}

export function setLivePedometerSensitivity(next: PedometerSensitivity): void {
  sensitivity = next;
  persistCurrent();
  emit();
}

export function shouldAutoResumePedometer(): boolean {
  return !nativeModeActive && autoKeepActive && isMotionSupported();
}

export function getLivePedometerSyncState(): LivePedometerSyncState {
  checkAndRolloverPedometerDay();
  return {
    dateYmd,
    steps: Math.max(0, Math.round(steps)),
    elapsedSec: Math.max(0, Math.round(elapsedSec)),
    dailyGoal,
    customStrideM,
    updatedAt: lastUpdatedAt,
  };
}

export async function applySyncedLivePedometer(
  synced: LivePedometerSyncState | undefined
): Promise<boolean> {
  if (!synced || typeof synced !== 'object' || typeof synced.dateYmd !== 'string') {
    return false;
  }
  if (nativePlugin) {
    await ensureNativeBridge();
  }
  checkAndRolloverPedometerDay();

  const today = getTodayYmd();
  if (synced.dateYmd !== today) {
    return false;
  }

  const incomingSteps = Math.max(0, Math.round(Number.isFinite(synced.steps) ? synced.steps : 0));
  const incomingElapsed = Math.max(
    0,
    Math.round(Number.isFinite(synced.elapsedSec) ? synced.elapsedSec : 0)
  );
  const nextSteps = Math.max(steps, incomingSteps);
  const nextElapsed = Math.max(elapsedSec, incomingElapsed);
  const remoteIsNewer =
    Boolean(synced.updatedAt) && (!lastUpdatedAt || synced.updatedAt > lastUpdatedAt);

  const validGoal =
    typeof synced.dailyGoal === 'number' &&
    Number.isFinite(synced.dailyGoal) &&
    synced.dailyGoal >= 500
      ? Math.round(synced.dailyGoal)
      : undefined;
  const applyGoal = Boolean(validGoal && remoteIsNewer && validGoal !== dailyGoal);
  const validStride =
    typeof synced.customStrideM === 'number' &&
    Number.isFinite(synced.customStrideM) &&
    synced.customStrideM >= 0.4 &&
    synced.customStrideM <= 1.4
      ? Number(synced.customStrideM.toFixed(3))
      : undefined;
  const applyStride = Boolean(
    validStride !== undefined && remoteIsNewer && validStride !== customStrideM
  );

  const stepsChanged = nextSteps > steps;
  const elapsedChanged = nextElapsed > elapsedSec;

  if (!stepsChanged && !elapsedChanged && !applyGoal && !applyStride) {
    return false;
  }

  if (nativeModeActive && nativePlugin) {
    try {
      if (applyStride && validStride !== undefined) {
        customStrideM = validStride;
      }
      if (synced.updatedAt && (!lastUpdatedAt || synced.updatedAt > lastUpdatedAt)) {
        lastUpdatedAt = synced.updatedAt;
      }
      const st = await nativePlugin.restoreToday({
        dateYmd: today,
        steps: nextSteps,
        elapsedSec: nextElapsed,
        ...(applyGoal && validGoal ? { dailyGoal: validGoal } : {}),
        ...(applyStride && validStride !== undefined ? { strideM: validStride } : {}),
      });
      applyNativeState(st, true);
      return true;
    } catch {
      // fall through to local state update
    }
  }

  steps = nextSteps;
  elapsedSec = nextElapsed;
  if (applyGoal && validGoal) {
    dailyGoal = validGoal;
  }
  if (applyStride && validStride !== undefined) {
    customStrideM = validStride;
  }
  if (synced.updatedAt && (!lastUpdatedAt || synced.updatedAt > lastUpdatedAt)) {
    lastUpdatedAt = synced.updatedAt;
  }
  if (status === 'idle' && (steps > 0 || elapsedSec > 0) && isMotionSupported()) {
    status = 'paused';
  }
  persistCurrent();
  syncPersistentNotification(true);
  emit();
  return true;
}
