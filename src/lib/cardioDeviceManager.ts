import {
  type CardioBluetoothHandle,
  type CardioBluetoothStatus,
  type CardioMachineReading,
  type FitnessMachineKind,
  type SavedCardioDevice,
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
  savedDevices: SavedCardioDevice[];
  activeDevices: ActiveCardioDevice[];
  mergedLive: CardioMachineReading | null;
  statusMessage: string | null;
  lastError: string | null;
  sessionDateIso: string;
  hasReceivedReading: boolean;
  machineSuppliesElapsed: boolean;
  avgHr: number | null;
  avgSpeedKmh: number | null;
  avgPowerWatts: number | null;
  avgCadenceRpm: number | null;
}

type Listener = (snap: CardioManagerSnapshot) => void;

class CardioDeviceManager {
  private handles = new Map<string, CardioBluetoothHandle>();
  private activeDevices = new Map<string, ActiveCardioDevice>();
  private inFlightIds = new Set<string>();
  private manuallyDisconnectedIds = new Set<string>();
  private listeners = new Set<Listener>();

  private savedDevices: SavedCardioDevice[] = [];
  private autoConnectEnabled = true;
  private scanning = false;
  private statusMessage: string | null = null;
  private lastError: string | null = null;
  private autoLoopTimer: number | null = null;
  private autoLoopBusy = false;
  private initialized = false;

  private sessionDateIso = new Date().toISOString();
  private hasReceivedReading = false;
  private machineSuppliesElapsed = false;
  private hrSamples: number[] = [];
  private speedSamples: number[] = [];
  private powerSamples: number[] = [];
  private cadenceSamples: number[] = [];

  private init(): void {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;
    this.savedDevices = loadSavedCardioDevices();
    this.autoConnectEnabled = getCardioAutoConnectEnabled();
    this.startAutoConnectLoop();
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
      savedDevices: this.savedDevices,
      activeDevices: Array.from(this.activeDevices.values()),
      mergedLive: this.computeMergedLive(),
      statusMessage: this.statusMessage,
      lastError: this.lastError,
      sessionDateIso: this.sessionDateIso,
      hasReceivedReading: this.hasReceivedReading,
      machineSuppliesElapsed: this.machineSuppliesElapsed,
      avgHr: this.avgOf(this.hrSamples),
      avgSpeedKmh: this.avgOf(this.speedSamples, 1),
      avgPowerWatts: this.avgOf(this.powerSamples),
      avgCadenceRpm: this.avgOf(this.cadenceSamples),
    };
  }

  resetSessionMetrics(): void {
    this.hrSamples = [];
    this.speedSamples = [];
    this.powerSamples = [];
    this.cadenceSamples = [];
    this.machineSuppliesElapsed = false;
    this.hasReceivedReading = false;
    this.sessionDateIso = new Date().toISOString();
    this.emit();
  }

  private handleReading = (deviceId: string, reading: CardioMachineReading): void => {
    const now = Date.now();
    if (!this.hasReceivedReading) {
      this.hasReceivedReading = true;
      this.sessionDateIso = new Date(now).toISOString();
    }

    const existing = this.activeDevices.get(deviceId);
    const prevReading = existing?.reading;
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

    if (reading.heartRateBpm !== undefined && reading.heartRateBpm > 0) {
      this.hrSamples.push(reading.heartRateBpm);
      if (this.hrSamples.length > 7200) this.hrSamples.shift();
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
    if (reading.elapsedSec !== undefined && reading.elapsedSec >= 0) {
      this.machineSuppliesElapsed = true;
    }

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
    }, 15_000);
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
      this.machineSuppliesElapsed = false;
      this.hasReceivedReading = false;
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
    for (const handle of this.handles.values()) {
      handle.disconnect();
    }
    this.handles.clear();
    this.activeDevices.clear();
    this.machineSuppliesElapsed = false;
    this.hasReceivedReading = false;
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
