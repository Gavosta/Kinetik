import type { CardioActivity, CardioSession } from '../types';
import {
  type CardioBluetoothHandle,
  type CardioBluetoothStatus,
  type CardioMachineReading,
  type FitnessMachineKind,
  type SavedCardioDevice,
  computeEnduranceZone,
  connectCardioMachineBluetooth,
  connectNativeCardioMachine,
  connectSavedWebCardioDevice,
  getCardioAutoConnectEnabled,
  loadSavedCardioDevices,
  removeSavedCardioDevice,
  setCardioAutoConnectEnabled,
  setSavedCardioDeviceAutoConnect,
  tryReconnectSavedCardioDevices,
} from './bluetoothCardio';
import {
  isBluetoothAllowedByPolicy,
  isBluetoothSupported,
} from './bluetoothScale';
import {
  type DiscoveredBleDevice,
  isNativeBluetoothPlatform,
} from './nativeBluetooth';
import { generateId } from './utils';

const AUTO_SAVE_PREF_KEY = 'kinetik_cardio_autosave_v1';
const MIN_AUTO_SAVE_DURATION_SEC = 30;
const AUTO_PAUSE_IDLE_MS = 8_000;
const AUTO_STOP_IDLE_TELEMETRY_MS = 20_000;
const AUTO_STOP_IDLE_FTMS_MS = 45_000;
const AUTO_STOP_DISCONNECT_MS = 90_000;
const RESTART_COOLDOWN_MS = 4_000;
const AUTO_DETECT_INTERVAL_MS = 6_000;

export type CardioSessionLifecycleState = 'idle' | 'active' | 'paused' | 'stopped';

export interface ActiveCardioDevice {
  id: string;
  name: string;
  machineKind: FitnessMachineKind;
  machineLabel: string;
  state: 'connected' | 'reading' | 'reconnecting';
  lastSyncAt?: number;
  reconnectAttempt?: number;
  message?: string;
  reading?: CardioMachineReading;
}

export interface CardioManagerSnapshot {
  supported: boolean;
  blockedByPolicy: boolean;
  scanning: boolean;
  autoConnectEnabled: boolean;
  autoSaveEnabled: boolean;
  savedDevices: SavedCardioDevice[];
  activeDevices: ActiveCardioDevice[];
  mergedLive: CardioMachineReading | null;
  statusMessage: string | null;
  lastError: string | null;
  sessionDateIso: string;
  hasReceivedReading: boolean;
  machineSuppliesElapsed: boolean;
  sessionState: CardioSessionLifecycleState;
  sessionElapsedSec: number;
  sessionPeakDistanceKm: number | null;
  sessionPeakCalories: number | null;
  caloriesSource: 'machine' | 'estimated' | null;
  distanceSource: 'machine' | 'estimated' | null;
  sessionInclinePct: number | null;
  sessionResistanceLevel: number | null;
  sessionActivity: CardioActivity | null;
  sessionMachineName: string | null;
  sessionMachineKind: FitnessMachineKind | null;
  sessionControlSource: 'ftms' | 'telemetry' | null;
  sessionSaved: boolean;
  lastAutoSavedAt: number | null;
  lastAutoSavedSummary: string | null;
  avgHr: number | null;
  avgSpeedKmh: number | null;
  avgPowerWatts: number | null;
  avgCadenceRpm: number | null;
}

type Listener = (snap: CardioManagerSnapshot) => void;
type AutoSaveHandler = (session: CardioSession) => void;

function readAutoSavePref(): boolean {
  try {
    const raw = window.localStorage.getItem(AUTO_SAVE_PREF_KEY);
    if (raw === null) return true; // auto-save enabled by default
    return raw !== 'false';
  } catch {
    return true;
  }
}

function writeAutoSavePref(enabled: boolean): void {
  try {
    window.localStorage.setItem(AUTO_SAVE_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

/** Estimates kcal/sec from best available real-time metric when machine omits calories. */
function estimateKcalPerSec(params: {
  weightKg: number;
  met?: number;
  powerWatts?: number;
  speedKmh?: number;
  inclinePct?: number | null;
  heartRateBpm?: number;
  machineKind?: FitnessMachineKind | null;
}): number {
  const weightKg = params.weightKg > 30 && params.weightKg < 250 ? params.weightKg : 75;

  if (params.met !== undefined && params.met > 0) {
    return (params.met * 3.5 * weightKg) / 200 / 60;
  }

  if (params.powerWatts !== undefined && params.powerWatts > 0) {
    // ~24% human mechanical efficiency: 1 W ≈ 3.6 kcal/h (0.001 kcal/s)
    return params.powerWatts / 1000;
  }

  if (params.speedKmh !== undefined && params.speedKmh > 0.2) {
    const speedMPerMin = (params.speedKmh * 1000) / 60;
    const grade = params.inclinePct && params.inclinePct > 0 ? params.inclinePct / 100 : 0;
    let vo2MlKgMin = 0;

    if (params.machineKind === 'bike') {
      // Approximate cycling MET curve by speed
      const met =
        params.speedKmh < 16 ? 4.0 : params.speedKmh < 19 ? 6.0 : params.speedKmh < 22 ? 8.0 : params.speedKmh < 26 ? 10.0 : 12.0;
      vo2MlKgMin = met * 3.5;
    } else if (params.machineKind === 'elliptical' || params.machineKind === 'rower' || params.machineKind === 'stepper') {
      const met = Math.min(14, Math.max(4.5, 3.5 + params.speedKmh * 0.55));
      vo2MlKgMin = met * 3.5;
    } else {
      // ACSM walking (< 7.2 km/h) / running (>= 7.2 km/h) equations with incline grade
      vo2MlKgMin =
        params.speedKmh < 7.2
          ? 0.1 * speedMPerMin + 1.8 * speedMPerMin * grade + 3.5
          : 0.2 * speedMPerMin + 0.9 * speedMPerMin * grade + 3.5;
    }
    return (vo2MlKgMin * weightKg) / 200 / 60;
  }

  if (params.heartRateBpm !== undefined && params.heartRateBpm >= 70) {
    // Conservative unisex Keytel-style fallback when only HR strap is active
    const kcalPerMin = Math.max(0, (-37.5 + 0.54 * params.heartRateBpm + 0.14 * weightKg) / 4.184);
    return kcalPerMin / 60;
  }

  return 0;
}

class CardioDeviceManager {
  private handles = new Map<string, CardioBluetoothHandle>();
  private activeDevices = new Map<string, ActiveCardioDevice>();
  private inFlightIds = new Set<string>();
  private manuallyDisconnectedIds = new Set<string>();
  private listeners = new Set<Listener>();
  private autoSaveHandler: AutoSaveHandler | null = null;

  private savedDevices: SavedCardioDevice[] = [];
  private autoConnectEnabled = true;
  private autoSaveEnabled = true;
  private scanning = false;
  private statusMessage: string | null = null;
  private lastError: string | null = null;
  private autoLoopTimer: number | null = null;
  private sessionTickTimer: number | null = null;
  private autoLoopBusy = false;
  private initialized = false;

  // Session lifecycle & accumulated metrics (persists across tabs)
  private sessionDateIso = new Date().toISOString();
  private hasReceivedReading = false;
  private machineSuppliesElapsed = false;
  private machineSupportsStatusEvents = false;
  private sessionState: CardioSessionLifecycleState = 'idle';
  private sessionControlSource: 'ftms' | 'telemetry' | null = null;
  private localElapsedSec = 0;
  private lastTickAt: number | null = null;
  private lastMachineElapsedSec: number | null = null;
  private lastMotionAt: number | null = null;
  private lastDisconnectedAt: number | null = null;
  private lastStoppedAt: number | null = null;
  private sessionSaved = false;
  private lastAutoSavedAt: number | null = null;
  private lastAutoSavedSummary: string | null = null;

  // Peak values kept safe even if machine resets console to 0 on Stop
  private peakElapsedSec = 0;
  private peakDistanceKm = 0;
  private peakCalories = 0;
  private estimatedDistanceKm = 0;
  private estimatedCalories = 0;
  private userWeightKg = 75;
  private sessionInclinePct: number | null = null;
  private sessionResistanceLevel: number | null = null;
  private sessionActivity: CardioActivity | null = null;
  private sessionMachineName: string | null = null;
  private sessionMachineKind: FitnessMachineKind | null = null;
  private lastMet: number | undefined;

  private hrSamples: number[] = [];
  private speedSamples: number[] = [];
  private powerSamples: number[] = [];
  private cadenceSamples: number[] = [];

  private init(): void {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;
    this.savedDevices = loadSavedCardioDevices();
    this.autoConnectEnabled = getCardioAutoConnectEnabled();
    this.autoSaveEnabled = readAutoSavePref();
    this.startAutoConnectLoop();
    this.startSessionTickLoop();

    const handleWake = () => {
      if (document.visibilityState === 'visible') {
        void this.tryAutoConnectSaved();
      }
    };
    document.addEventListener('visibilitychange', handleWake);
    window.addEventListener('focus', handleWake);
  }

  setAutoSaveHandler(handler: AutoSaveHandler | null): void {
    this.autoSaveHandler = handler;
  }

  setUserWeightKg(weightKg?: number): void {
    if (weightKg && Number.isFinite(weightKg) && weightKg > 30 && weightKg < 250) {
      this.userWeightKg = weightKg;
    }
  }

  subscribe(listener: Listener): () => void {
    this.init();
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const l of this.listeners) {
      l(snap);
    }
  }

  private avgOf(arr: number[], decimals = 0): number | null {
    if (arr.length === 0) return null;
    const val = arr.reduce((a, b) => a + b, 0) / arr.length;
    return decimals > 0 ? Number(val.toFixed(decimals)) : Math.round(val);
  }

  private clearSessionAccumulators(keepStoppedTimestamp = false): void {
    this.hrSamples = [];
    this.speedSamples = [];
    this.powerSamples = [];
    this.cadenceSamples = [];
    this.machineSuppliesElapsed = false;
    this.localElapsedSec = 0;
    this.lastTickAt = null;
    this.lastMachineElapsedSec = null;
    this.lastMotionAt = null;
    this.lastDisconnectedAt = null;
    if (!keepStoppedTimestamp) {
      this.lastStoppedAt = null;
    }
    this.peakElapsedSec = 0;
    this.peakDistanceKm = 0;
    this.peakCalories = 0;
    this.estimatedDistanceKm = 0;
    this.estimatedCalories = 0;
    this.sessionInclinePct = null;
    this.sessionResistanceLevel = null;
    this.sessionActivity = null;
    this.sessionMachineName = null;
    this.sessionMachineKind = null;
    this.lastMet = undefined;
    this.sessionSaved = false;
    this.sessionControlSource = null;
    this.hasReceivedReading = false;
    this.sessionDateIso = new Date().toISOString();
  }

  private getEffectiveDurationSec(): number {
    return Math.max(
      this.peakElapsedSec,
      Math.round(this.localElapsedSec),
      this.lastMachineElapsedSec ?? 0
    );
  }

  private computeMergedLive(): CardioMachineReading | null {
    const devicesWithReading = Array.from(this.activeDevices.values()).filter((d) => d.reading);
    if (devicesWithReading.length === 0) return null;

    // Primary machine = first non-HR device with a reading, otherwise first device
    const primary =
      devicesWithReading.find((d) => d.machineKind !== 'heart-rate') || devicesWithReading[0];
    const base = primary.reading!;

    const now = Date.now();
    // Dedicated heart-rate strap gets priority when fresh (< 20s)
    const hrDevices = devicesWithReading
      .filter((d) => d.machineKind === 'heart-rate' && d.reading?.heartRateBpm !== undefined)
      .sort((a, b) => (b.reading?.timestamp || 0) - (a.reading?.timestamp || 0));
    const freshHrDevice = hrDevices.find(
      (d) => now - (d.reading?.timestamp || 0) < 20_000
    );

    const pickFirst = <K extends keyof CardioMachineReading>(
      key: K
    ): CardioMachineReading[K] | undefined => {
      if (base[key] !== undefined) return base[key];
      for (const dev of devicesWithReading) {
        if (dev.reading && dev.reading[key] !== undefined) {
          return dev.reading[key];
        }
      }
      return undefined;
    };

    const allNames = Array.from(this.activeDevices.values()).map((d) => d.name);

    return {
      deviceId: primary.id,
      machineKind: base.machineKind,
      machineLabel: base.machineLabel,
      suggestedActivity: base.suggestedActivity,
      deviceName: allNames.length > 0 ? allNames.join(' + ') : base.deviceName,
      speedKmh: pickFirst('speedKmh'),
      distanceKm: pickFirst('distanceKm'),
      cadenceRpm: pickFirst('cadenceRpm'),
      powerWatts: pickFirst('powerWatts'),
      calories: pickFirst('calories'),
      heartRateBpm:
        freshHrDevice?.reading?.heartRateBpm ?? pickFirst('heartRateBpm'),
      inclinePct: pickFirst('inclinePct'),
      resistanceLevel: pickFirst('resistanceLevel'),
      met: pickFirst('met'),
      elapsedSec: pickFirst('elapsedSec'),
      timestamp: Math.max(...devicesWithReading.map((d) => d.reading?.timestamp || 0)),
    };
  }

  getSnapshot(): CardioManagerSnapshot {
    this.init();
    const supported = isBluetoothSupported();
    const isNative = isNativeBluetoothPlatform();
    const allowed = isNative || isBluetoothAllowedByPolicy();
    return {
      supported,
      blockedByPolicy: supported && !allowed,
      scanning: this.scanning,
      autoConnectEnabled: this.autoConnectEnabled,
      autoSaveEnabled: this.autoSaveEnabled,
      savedDevices: this.savedDevices,
      activeDevices: Array.from(this.activeDevices.values()),
      mergedLive: this.computeMergedLive(),
      statusMessage: this.statusMessage,
      lastError: this.lastError,
      sessionDateIso: this.sessionDateIso,
      hasReceivedReading: this.hasReceivedReading,
      machineSuppliesElapsed: this.machineSuppliesElapsed,
      sessionState: this.sessionState,
      sessionElapsedSec: this.getEffectiveDurationSec(),
      sessionPeakDistanceKm:
        this.peakDistanceKm > 0
          ? this.peakDistanceKm
          : this.estimatedDistanceKm >= 0.01
          ? Number(this.estimatedDistanceKm.toFixed(2))
          : null,
      sessionPeakCalories:
        this.peakCalories > 0
          ? Math.round(this.peakCalories)
          : this.estimatedCalories >= 1
          ? Math.round(this.estimatedCalories)
          : null,
      caloriesSource:
        this.peakCalories > 0
          ? 'machine'
          : this.estimatedCalories >= 1
          ? 'estimated'
          : null,
      distanceSource:
        this.peakDistanceKm > 0
          ? 'machine'
          : this.estimatedDistanceKm >= 0.01
          ? 'estimated'
          : null,
      sessionInclinePct: this.sessionInclinePct,
      sessionResistanceLevel: this.sessionResistanceLevel,
      sessionActivity: this.sessionActivity,
      sessionMachineName: this.sessionMachineName,
      sessionMachineKind: this.sessionMachineKind,
      sessionControlSource: this.sessionControlSource,
      sessionSaved: this.sessionSaved,
      lastAutoSavedAt: this.lastAutoSavedAt,
      lastAutoSavedSummary: this.lastAutoSavedSummary,
      avgHr: this.avgOf(this.hrSamples),
      avgSpeedKmh: this.avgOf(this.speedSamples, 1),
      avgPowerWatts: this.avgOf(this.powerSamples),
      avgCadenceRpm: this.avgOf(this.cadenceSamples),
    };
  }

  resetSessionMetrics(): void {
    this.clearSessionAccumulators(false);
    this.sessionState = 'idle';
    this.emit();
  }

  markSessionSaved(resetMetrics = true): void {
    this.sessionSaved = true;
    this.lastStoppedAt = Date.now();
    if (resetMetrics) {
      this.clearSessionAccumulators(true);
      this.sessionState = 'idle';
    }
    this.emit();
  }

  clearLastAutoSaved(): void {
    this.lastAutoSavedAt = null;
    this.lastAutoSavedSummary = null;
    this.emit();
  }

  private captureMetadataFromMerged(): void {
    const merged = this.computeMergedLive();
    if (!merged) return;
    if (merged.machineKind !== 'heart-rate') {
      this.sessionActivity = merged.suggestedActivity;
      this.sessionMachineKind = merged.machineKind;
    } else if (!this.sessionActivity) {
      this.sessionActivity = merged.suggestedActivity;
      this.sessionMachineKind = merged.machineKind;
    }
    if (merged.deviceName) {
      this.sessionMachineName = merged.deviceName;
    }
  }

  private startSessionFromMachine(source: 'ftms' | 'telemetry', now: number): void {
    const wasStopped = this.sessionState === 'stopped';
    const wasIdle = this.sessionState === 'idle';
    if (wasStopped || wasIdle) {
      this.clearSessionAccumulators(false);
      this.sessionDateIso = new Date(now).toISOString();
      this.hasReceivedReading = true;
      this.captureMetadataFromMerged();
    }
    this.sessionState = 'active';
    this.sessionControlSource = source;
    this.lastTickAt = now;
    this.lastMotionAt = now;
    this.lastDisconnectedAt = null;
    this.lastStoppedAt = null;
    this.statusMessage = this.sessionMachineName
      ? `Séance en cours détectée sur ${this.sessionMachineName}.`
      : 'Séance en cours détectée.';
  }

  private pauseSessionFromMachine(source: 'ftms' | 'telemetry'): void {
    if (this.sessionState !== 'active') return;
    this.sessionState = 'paused';
    this.sessionControlSource = source;
    this.lastTickAt = null;
    this.statusMessage = 'Séance en pause (machine).';
  }

  private finalizeSession(reason: 'ftms-stop' | 'ftms-reset' | 'telemetry-reset' | 'idle-stop' | 'disconnect'): void {
    const wasRunning = this.sessionState === 'active' || this.sessionState === 'paused';
    if (!wasRunning) return;

    const now = Date.now();
    const durationSec = this.getEffectiveDurationSec();
    const shouldAutoSave =
      this.autoSaveEnabled &&
      !this.sessionSaved &&
      durationSec >= MIN_AUTO_SAVE_DURATION_SEC &&
      Boolean(this.autoSaveHandler);

    const merged = this.computeMergedLive();

    if (shouldAutoSave && this.autoSaveHandler) {
      const avgHr = this.avgOf(this.hrSamples) ?? merged?.heartRateBpm;
      const avgSpeedKmh = this.avgOf(this.speedSamples, 1) ?? merged?.speedKmh;
      const avgPowerWatts = this.avgOf(this.powerSamples) ?? merged?.powerWatts;
      const avgCadenceRpm = this.avgOf(this.cadenceSamples) ?? merged?.cadenceRpm;
      const distanceKm =
        this.peakDistanceKm > 0
          ? this.peakDistanceKm
          : this.estimatedDistanceKm >= 0.01
          ? Number(this.estimatedDistanceKm.toFixed(2))
          : undefined;
      const calories =
        this.peakCalories > 0
          ? Math.round(this.peakCalories)
          : this.estimatedCalories >= 1
          ? Math.round(this.estimatedCalories)
          : undefined;
      const inclinePct = this.sessionInclinePct ?? undefined;
      const resistanceLevel = this.sessionResistanceLevel ?? undefined;
      const activity = this.sessionActivity || merged?.suggestedActivity || 'Course à pied';
      const machineName = this.sessionMachineName || merged?.deviceName || undefined;

      const endurance = computeEnduranceZone({
        heartRateBpm: avgHr,
        met: this.lastMet ?? merged?.met,
        powerWatts: avgPowerWatts,
        speedKmh: avgSpeedKmh,
        inclinePct,
        resistanceLevel,
        machineKind: this.sessionMachineKind ?? merged?.machineKind,
      });

      const session: CardioSession = {
        id: generateId('cardio'),
        activity,
        date: this.sessionDateIso || new Date(now).toISOString(),
        durationSec,
        distanceKm,
        calories,
        avgHeartRate: avgHr,
        inclinePct,
        enduranceZone: endurance?.zone,
        enduranceLabel: endurance?.label,
        resistanceLevel,
        avgSpeedKmh,
        avgPowerWatts,
        avgCadenceRpm,
        machineName,
        notes: 'Enregistrée automatiquement depuis la machine cardio',
      };

      this.sessionSaved = true;
      this.lastAutoSavedAt = now;
      const mins = Math.max(1, Math.round(durationSec / 60));
      const parts = [activity, `${mins} min`];
      if (distanceKm) parts.push(`${distanceKm.toLocaleString('fr-FR')} km`);
      if (calories) parts.push(`${calories} kcal`);
      this.lastAutoSavedSummary = parts.join(' · ');
      this.statusMessage = `Séance terminée et sauvegardée (${this.lastAutoSavedSummary}).`;
      this.autoSaveHandler(session);
    } else if (durationSec >= MIN_AUTO_SAVE_DURATION_SEC && !this.sessionSaved) {
      this.statusMessage = 'Séance arrêtée sur la machine — prête à être sauvegardée.';
    } else {
      this.statusMessage =
        reason === 'disconnect'
          ? 'Appareil déconnecté.'
          : 'Séance arrêtée sur la machine.';
    }

    this.lastTickAt = null;
    this.lastDisconnectedAt = null;
    this.lastStoppedAt = now;
    if (reason === 'ftms-reset') {
      this.clearSessionAccumulators(true);
      this.sessionState = 'idle';
    } else {
      this.sessionState = 'stopped';
    }
  }

  private startSessionTickLoop(): void {
    if (this.sessionTickTimer !== null) return;
    this.sessionTickTimer = window.setInterval(() => {
      const now = Date.now();
      let changed = false;

      if (this.sessionState === 'active') {
        const deltaSec =
          this.lastTickAt !== null ? Math.max(0, (now - this.lastTickAt) / 1000) : 0;

        // Advance local fallback timer if machine doesn't provide elapsedSec
        if (!this.machineSuppliesElapsed && deltaSec > 0 && deltaSec < 10) {
          this.localElapsedSec += deltaSec;
          this.peakElapsedSec = Math.max(this.peakElapsedSec, Math.round(this.localElapsedSec));
          changed = true;
        }

        // Accumulate fallback calories/distance when machine doesn't broadcast them directly
        if (deltaSec > 0 && deltaSec < 10) {
          const merged = this.computeMergedLive();
          if (merged) {
            if (this.peakCalories === 0) {
              const kcalPerSec = estimateKcalPerSec({
                weightKg: this.userWeightKg,
                met: merged.met ?? this.lastMet,
                powerWatts: merged.powerWatts,
                speedKmh: merged.speedKmh,
                inclinePct: merged.inclinePct ?? this.sessionInclinePct,
                heartRateBpm: merged.heartRateBpm,
                machineKind: merged.machineKind,
              });
              if (kcalPerSec > 0) {
                this.estimatedCalories += kcalPerSec * deltaSec;
                changed = true;
              }
            }
            if (this.peakDistanceKm === 0 && merged.speedKmh && merged.speedKmh > 0.2) {
              this.estimatedDistanceKm += (merged.speedKmh / 3600) * deltaSec;
              changed = true;
            }
          }
        }

        this.lastTickAt = now;

        // Telemetry idle pause fallback (only for real machines, not HR-only straps)
        const hasPrimaryMachine = Array.from(this.activeDevices.values()).some(
          (d) => d.machineKind !== 'heart-rate'
        );
        if (
          hasPrimaryMachine &&
          this.lastMotionAt !== null &&
          now - this.lastMotionAt >= AUTO_PAUSE_IDLE_MS
        ) {
          this.pauseSessionFromMachine('telemetry');
          changed = true;
        }
      } else if (this.sessionState === 'paused') {
        const hasActiveConnection = Array.from(this.activeDevices.values()).some(
          (d) => d.state === 'reading' || d.state === 'connected'
        );
        if (!hasActiveConnection) {
          if (this.lastDisconnectedAt === null) {
            this.lastDisconnectedAt = now;
          } else if (now - this.lastDisconnectedAt >= AUTO_STOP_DISCONNECT_MS) {
            this.finalizeSession('disconnect');
            changed = true;
          }
        } else {
          const hasPrimaryMachine = Array.from(this.activeDevices.values()).some(
            (d) => d.machineKind !== 'heart-rate'
          );
          const stopThresholdMs = this.machineSupportsStatusEvents
            ? AUTO_STOP_IDLE_FTMS_MS
            : AUTO_STOP_IDLE_TELEMETRY_MS;
          if (
            hasPrimaryMachine &&
            this.lastMotionAt !== null &&
            now - this.lastMotionAt >= stopThresholdMs
          ) {
            this.finalizeSession('idle-stop');
            changed = true;
          }
        }
      }

      if (changed) {
        this.emit();
      }
    }, 1_000);
  }

  private handleReading = (deviceId: string, reading: CardioMachineReading): void => {
    const now = Date.now();
    const existing = this.activeDevices.get(deviceId);
    const prevReading = existing?.reading;

    // 1. Handle FTMS Machine Status / Training Status events first
    if (reading.isStatusEvent) {
      this.machineSupportsStatusEvents = true;
      if (existing) {
        this.activeDevices.set(deviceId, {
          ...existing,
          state: 'reading',
          lastSyncAt: now,
        });
      }

      switch (reading.machineEvent) {
        case 'start':
          if (this.sessionState === 'idle' || this.sessionState === 'stopped' || this.sessionState === 'paused') {
            this.startSessionFromMachine('ftms', now);
          }
          break;
        case 'pause':
          this.pauseSessionFromMachine('ftms');
          break;
        case 'stop':
          if (this.sessionState === 'active' || this.sessionState === 'paused') {
            this.finalizeSession('ftms-stop');
          }
          break;
        case 'reset':
          if (this.sessionState === 'active' || this.sessionState === 'paused') {
            this.finalizeSession('ftms-reset');
          } else {
            this.clearSessionAccumulators(false);
            this.sessionState = 'idle';
          }
          break;
      }

      this.lastError = null;
      this.emit();
      return;
    }

    // 2. Normal telemetry reading (speed, cadence, power, HR, distance, calories, elapsed)
    const mergedDeviceReading: CardioMachineReading = {
      ...prevReading,
      ...reading,
      deviceId,
      speedKmh: reading.speedKmh ?? prevReading?.speedKmh,
      distanceKm: reading.distanceKm ?? prevReading?.distanceKm,
      cadenceRpm: reading.cadenceRpm ?? prevReading?.cadenceRpm,
      powerWatts: reading.powerWatts ?? prevReading?.powerWatts,
      calories: reading.calories ?? prevReading?.calories,
      heartRateBpm: reading.heartRateBpm ?? prevReading?.heartRateBpm,
      inclinePct: reading.inclinePct ?? prevReading?.inclinePct,
      resistanceLevel: reading.resistanceLevel ?? prevReading?.resistanceLevel,
      met: reading.met ?? prevReading?.met,
      elapsedSec: reading.elapsedSec ?? prevReading?.elapsedSec,
    };

    this.activeDevices.set(deviceId, {
      id: deviceId,
      name: reading.deviceName || existing?.name || 'Machine cardio',
      machineKind: reading.machineKind || existing?.machineKind || 'generic',
      machineLabel: reading.machineLabel || existing?.machineLabel || 'Machine cardio',
      state: 'reading',
      lastSyncAt: now,
      message: existing?.message,
      reading: mergedDeviceReading,
    });

    const isPrimaryMachine = reading.machineKind !== 'heart-rate';
    const prevElapsed = this.lastMachineElapsedSec;
    const elapsedIncreased =
      isPrimaryMachine &&
      reading.elapsedSec !== undefined &&
      reading.elapsedSec > 0 &&
      (prevElapsed === null || reading.elapsedSec > prevElapsed);

    // Detect abrupt console reset (Stop/Reset pressed on machines without 0x2ADA)
    const elapsedResetToZero =
      isPrimaryMachine &&
      reading.elapsedSec !== undefined &&
      reading.elapsedSec <= 2 &&
      this.peakElapsedSec >= MIN_AUTO_SAVE_DURATION_SEC &&
      (this.sessionState === 'active' || this.sessionState === 'paused');

    if (elapsedResetToZero) {
      this.finalizeSession('telemetry-reset');
      this.lastMachineElapsedSec = reading.elapsedSec ?? 0;
      this.lastError = null;
      this.emit();
      return;
    }

    const hasMotion =
      isPrimaryMachine &&
      ((reading.speedKmh !== undefined && reading.speedKmh > 0.2) ||
        (reading.cadenceRpm !== undefined && reading.cadenceRpm > 0) ||
        (reading.powerWatts !== undefined && reading.powerWatts > 0) ||
        elapsedIncreased);

    const canAutoRestart =
      this.sessionState === 'idle' ||
      (this.sessionState === 'stopped' &&
        (this.lastStoppedAt === null || now - this.lastStoppedAt >= RESTART_COOLDOWN_MS));

    if (hasMotion) {
      this.lastMotionAt = now;
      if (canAutoRestart || this.sessionState === 'paused') {
        this.startSessionFromMachine('telemetry', now);
      }
    }

    if (!this.hasReceivedReading && (hasMotion || this.sessionState === 'active')) {
      this.hasReceivedReading = true;
      this.sessionDateIso = new Date(now).toISOString();
    }

    this.captureMetadataFromMerged();

    // Update peaks & averages only when session is active (or idle before start for HR preview)
    const shouldAccumulate = this.sessionState === 'active';

    if (reading.elapsedSec !== undefined && reading.elapsedSec >= 0) {
      if (isPrimaryMachine) {
        this.machineSuppliesElapsed = true;
        this.lastMachineElapsedSec = reading.elapsedSec;
        if (shouldAccumulate || reading.elapsedSec > 0) {
          this.peakElapsedSec = Math.max(this.peakElapsedSec, reading.elapsedSec);
        }
      }
    }

    if (shouldAccumulate || !isPrimaryMachine) {
      if (reading.heartRateBpm !== undefined && reading.heartRateBpm > 0 && shouldAccumulate) {
        this.hrSamples.push(reading.heartRateBpm);
        if (this.hrSamples.length > 7200) this.hrSamples.shift();
      }
    }
    if (shouldAccumulate) {
      if (reading.distanceKm !== undefined && reading.distanceKm > 0) {
        this.peakDistanceKm = Math.max(this.peakDistanceKm, reading.distanceKm);
      }
      if (reading.calories !== undefined && reading.calories > 0) {
        this.peakCalories = Math.max(this.peakCalories, reading.calories);
      }
      if (reading.inclinePct !== undefined) {
        this.sessionInclinePct = reading.inclinePct;
      }
      if (reading.resistanceLevel !== undefined && reading.resistanceLevel > 0) {
        this.sessionResistanceLevel = reading.resistanceLevel;
      }
      if (reading.met !== undefined && reading.met > 0) {
        this.lastMet = reading.met;
      }
      if (reading.speedKmh !== undefined && reading.speedKmh > 0) {
        this.speedSamples.push(reading.speedKmh);
        if (this.speedSamples.length > 7200) this.speedSamples.shift();
      }
      if (reading.powerWatts !== undefined && reading.powerWatts > 0) {
        this.powerSamples.push(reading.powerWatts);
        if (this.powerSamples.length > 7200) this.powerSamples.shift();
      }
      if (reading.cadenceRpm !== undefined && reading.cadenceRpm > 0) {
        this.cadenceSamples.push(reading.cadenceRpm);
        if (this.cadenceSamples.length > 7200) this.cadenceSamples.shift();
      }
    } else if (this.sessionState === 'idle') {
      if (reading.inclinePct !== undefined) {
        this.sessionInclinePct = reading.inclinePct;
      }
      if (reading.resistanceLevel !== undefined && reading.resistanceLevel > 0) {
        this.sessionResistanceLevel = reading.resistanceLevel;
      }
    }

    this.lastDisconnectedAt = null;
    this.lastError = null;
    this.emit();
  };

  private handleStatus = (fallbackId: string, status: CardioBluetoothStatus): void => {
    const id = status.deviceId || fallbackId;
    if (status.state === 'scanning') {
      this.scanning = true;
      this.statusMessage = status.message || null;
      this.lastError = null;
      this.emit();
      return;
    }

    this.scanning = false;

    if (status.state === 'idle' || status.state === 'error') {
      if (id) {
        this.activeDevices.delete(id);
        this.handles.delete(id);
      }
      if (this.activeDevices.size === 0 && (this.sessionState === 'active' || this.sessionState === 'paused')) {
        this.pauseSessionFromMachine(this.sessionControlSource || 'telemetry');
        this.lastDisconnectedAt = Date.now();
      }
      if (status.state === 'error') {
        this.lastError = status.message || 'Erreur de connexion Bluetooth.';
      } else {
        this.statusMessage = status.message || null;
      }
      this.savedDevices = loadSavedCardioDevices();
      this.emit();
      return;
    }

    const existing = this.activeDevices.get(id);
    this.activeDevices.set(id, {
      id,
      name: status.deviceName || existing?.name || 'Machine cardio',
      machineKind: status.machineKind || existing?.machineKind || 'generic',
      machineLabel: status.machineLabel || existing?.machineLabel || 'Machine cardio',
      state: status.state,
      lastSyncAt: status.lastSyncAt ?? existing?.lastSyncAt,
      reconnectAttempt: status.reconnectAttempt,
      message: status.message,
      reading: existing?.reading,
    });

    if (status.state === 'reconnecting' && this.sessionState === 'active') {
      const anyReading = Array.from(this.activeDevices.values()).some(
        (d) => d.state === 'reading' || d.state === 'connected'
      );
      if (!anyReading) {
        this.pauseSessionFromMachine(this.sessionControlSource || 'telemetry');
        this.lastDisconnectedAt = Date.now();
      }
    }

    this.statusMessage = status.message || null;
    this.lastError = null;
    this.savedDevices = loadSavedCardioDevices();
    this.emit();
  };

  private startAutoConnectLoop(): void {
    if (this.autoLoopTimer !== null) return;
    void this.tryAutoConnectSaved();
    this.autoLoopTimer = window.setInterval(() => {
      void this.tryAutoConnectSaved();
    }, AUTO_DETECT_INTERVAL_MS);
  }

  async tryAutoConnectSaved(): Promise<void> {
    if (!this.autoConnectEnabled || this.autoLoopBusy || this.scanning) return;
    this.savedDevices = loadSavedCardioDevices();
    const targets = this.savedDevices.filter(
      (d) =>
        d.autoConnect &&
        !this.handles.has(d.id) &&
        !this.inFlightIds.has(d.id) &&
        !this.manuallyDisconnectedIds.has(d.id)
    );
    if (targets.length === 0) return;

    this.autoLoopBusy = true;
    const skipIds = new Set<string>([
      ...Array.from(this.handles.keys()),
      ...Array.from(this.inFlightIds),
    ]);
    for (const t of targets) {
      this.inFlightIds.add(t.id);
    }

    try {
      await tryReconnectSavedCardioDevices(
        targets,
        skipIds,
        (reading) => this.handleReading(reading.deviceId || reading.deviceName, reading),
        (status) => {
          // Only update state when actually connecting/reading/reconnecting during silent background auto-connect
          if (status.state !== 'error' && status.state !== 'idle') {
            this.handleStatus(status.deviceId || '', status);
          }
        },
        (handle) => {
          this.handles.set(handle.deviceId, handle);
          this.savedDevices = loadSavedCardioDevices();
          this.emit();
        }
      );
    } finally {
      for (const t of targets) {
        this.inFlightIds.delete(t.id);
      }
      this.autoLoopBusy = false;
    }
  }

  async connectNativeDevice(device: DiscoveredBleDevice): Promise<void> {
    const id = device.deviceId;
    if (this.handles.has(id) || this.inFlightIds.has(id)) return;
    this.manuallyDisconnectedIds.delete(id);
    this.inFlightIds.add(id);
    this.lastError = null;
    try {
      const handle = await connectNativeCardioMachine(
        device,
        (reading) => this.handleReading(id, reading),
        (status) => this.handleStatus(id, status)
      );
      if (handle) {
        this.handles.set(handle.deviceId, handle);
        this.savedDevices = loadSavedCardioDevices();
        this.emit();
      }
    } finally {
      this.inFlightIds.delete(id);
    }
  }

  async connectNewWebDevice(): Promise<void> {
    this.lastError = null;
    this.scanning = true;
    this.emit();
    try {
      const handle = await connectCardioMachineBluetooth(
        (reading) => this.handleReading(reading.deviceId || `web:${reading.deviceName}`, reading),
        (status) => this.handleStatus(status.deviceId || '', status)
      );
      if (handle) {
        this.manuallyDisconnectedIds.delete(handle.deviceId);
        this.handles.set(handle.deviceId, handle);
        this.savedDevices = loadSavedCardioDevices();
      }
    } finally {
      this.scanning = false;
      this.emit();
    }
  }

  async connectSavedDevice(saved: SavedCardioDevice): Promise<void> {
    if (this.handles.has(saved.id) || this.inFlightIds.has(saved.id)) return;
    this.manuallyDisconnectedIds.delete(saved.id);
    this.inFlightIds.add(saved.id);
    this.lastError = null;
    try {
      const handle = isNativeBluetoothPlatform()
        ? await connectNativeCardioMachine(
            { deviceId: saved.id, name: saved.name },
            (reading) => this.handleReading(saved.id, reading),
            (status) => this.handleStatus(saved.id, status)
          )
        : await connectSavedWebCardioDevice(
            saved,
            (reading) => this.handleReading(reading.deviceId || saved.id, reading),
            (status) => this.handleStatus(saved.id, status)
          );
      if (handle) {
        this.handles.set(handle.deviceId, handle);
        this.savedDevices = loadSavedCardioDevices();
        this.emit();
      } else if (!isNativeBluetoothPlatform()) {
        // Browser may not have permission yet — prompt device picker cleanly
        await this.connectNewWebDevice();
      }
    } finally {
      this.inFlightIds.delete(saved.id);
    }
  }

  disconnectDevice(deviceId: string): void {
    this.manuallyDisconnectedIds.add(deviceId);
    const handle = this.handles.get(deviceId);
    if (handle) {
      handle.disconnect();
      this.handles.delete(deviceId);
    }
    this.activeDevices.delete(deviceId);
    if (this.activeDevices.size === 0) {
      if (this.sessionState === 'active' || this.sessionState === 'paused') {
        this.finalizeSession('disconnect');
      }
      this.machineSupportsStatusEvents = false;
    }
    this.emit();
  }

  disconnectAll(): void {
    for (const id of this.handles.keys()) {
      this.manuallyDisconnectedIds.add(id);
    }
    for (const id of this.activeDevices.keys()) {
      this.manuallyDisconnectedIds.add(id);
    }
    if (this.sessionState === 'active' || this.sessionState === 'paused') {
      this.finalizeSession('disconnect');
    }
    for (const handle of this.handles.values()) {
      handle.disconnect();
    }
    this.handles.clear();
    this.activeDevices.clear();
    this.machineSupportsStatusEvents = false;
    this.clearSessionAccumulators(false);
    this.sessionState = 'idle';
    this.statusMessage = null;
    this.emit();
  }

  toggleGlobalAutoConnect(enabled: boolean): void {
    this.autoConnectEnabled = enabled;
    setCardioAutoConnectEnabled(enabled);
    if (enabled) {
      this.manuallyDisconnectedIds.clear();
    }
    this.emit();
    if (enabled) {
      void this.tryAutoConnectSaved();
    }
  }

  toggleAutoSave(enabled: boolean): void {
    this.autoSaveEnabled = enabled;
    writeAutoSavePref(enabled);
    this.emit();
  }

  toggleDeviceAutoConnect(deviceId: string, enabled: boolean): void {
    this.savedDevices = setSavedCardioDeviceAutoConnect(deviceId, enabled);
    if (enabled) {
      this.manuallyDisconnectedIds.delete(deviceId);
    }
    this.emit();
    if (enabled && this.autoConnectEnabled) {
      void this.tryAutoConnectSaved();
    }
  }

  forgetSavedDevice(deviceId: string): void {
    this.disconnectDevice(deviceId);
    this.manuallyDisconnectedIds.delete(deviceId);
    this.savedDevices = removeSavedCardioDevice(deviceId);
    this.emit();
  }
}

export const cardioDeviceManager = new CardioDeviceManager();
