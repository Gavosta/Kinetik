import { ScanMode, type ScanResult } from '@capacitor-community/bluetooth-le';
import type { WeightEntry } from '../types';
import {
  BLE_BODY_COMP_SERVICE_UUID,
  BLE_GLUCOSE_SERVICE_UUID,
  BLE_WEIGHT_SCALE_SERVICE_UUID,
  BleClient,
  type DiscoveredBleDevice,
  enqueueExclusiveBleScanStart,
  ensureNativeBleReady,
  formatNativeBleError,
  isDedicatedGlucoseMeterName,
  isGlucoseOnlyAdvertisedDevice,
  isNativeBluetoothPlatform,
  normalizeBleUuid,
  stopOwnedBleScan,
} from './nativeBluetooth';

export interface ScaleReading {
  weightKg: number;
  bodyFatPct?: number;
  muscleMassKg?: number;
  waterPct?: number;
  bmrKcal?: number;
  boneMassKg?: number;
  stabilized: boolean;
  deviceName: string;
  source: 'bluetooth-renpho' | 'bluetooth-ww' | 'bluetooth-ble';
}

export interface BluetoothStatus {
  supported: boolean;
  blockedByPolicy?: boolean;
  state: 'idle' | 'scanning' | 'connected' | 'reading' | 'error';
  deviceName?: string;
  message?: string;
}

// Standard Bluetooth SIG & common smart-scale vendor UUIDs
const WEIGHT_SCALE_SERVICE = 0x181d;
const WEIGHT_MEASUREMENT_CHAR = 0x2a9d;
const BODY_COMPOSITION_SERVICE = 0x181b;
const BODY_COMPOSITION_CHAR = 0x2a9c;

// Renpho / QN-Scale / Chipsea / Fitdays / HealthKeep common custom GATT services
const RENPHO_SERVICES = [
  0xfff0,
  0xffe0,
  0xffb0,
  '0000fff0-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000ffb0-0000-1000-8000-00805f9b34fb',
  '0000f000-0000-1000-8000-00805f9b34fb',
];

export const KNOWN_SCALE_BRANDS = [
  { name: 'Weight Watchers / WW', protocol: 'GATT Weight Scale (0x181D)', status: 'Natif BLE' },
  { name: 'Renpho / Elis / Fitdays', protocol: 'GATT 0xFFE0 / 0xFFF0 / 0x181B', status: 'BLE + Import CSV' },
  { name: 'Beurer / Eufy / Withings', protocol: 'GATT 0x181D / 0x181B', status: 'Natif BLE' },
  { name: 'Xiaomi Mi Scale 1 & 2', protocol: 'GATT 0x181D / 0x181B', status: 'Natif BLE' },
];

export function isBluetoothAllowedByPolicy(): boolean {
  if (typeof document === 'undefined') return true;
  const doc = document as Document & {
    permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
    featurePolicy?: { allowsFeature?: (feature: string) => boolean };
  };
  const policy = doc.permissionsPolicy || doc.featurePolicy;
  if (policy && typeof policy.allowsFeature === 'function') {
    try {
      return policy.allowsFeature('bluetooth');
    } catch {
      return true;
    }
  }
  return true;
}

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

export function isBluetoothSupported(): boolean {
  return isNativeBluetoothPlatform() || isWebBluetoothSupported();
}

// Persistent paired scale metadata & auto-detect preference
const LAST_SCALE_NAME_KEY = 'kinetik_last_scale_name';
const LAST_SCALE_ID_KEY = 'kinetik_last_scale_id';
const SCALE_AUTO_DETECT_KEY = 'kinetik_scale_autodetect_v1';
const LAST_GLUCOSE_NAME_KEY = 'kinetik_last_glucose_meter_name';
const LAST_GLUCOSE_ID_KEY = 'kinetik_last_glucose_meter_id';

/**
 * If a dedicated blood glucose meter (e.g. Contour, Accu-Chek) was mistakenly saved
 * as the paired smart scale, remove it from Balance storage and migrate it to Glycémie
 * when no glucose meter is saved yet.
 */
export function sanitizeStoredScale(): void {
  try {
    const savedName = window.localStorage.getItem(LAST_SCALE_NAME_KEY);
    if (!savedName || !isDedicatedGlucoseMeterName(savedName)) return;
    const savedId = window.localStorage.getItem(LAST_SCALE_ID_KEY);
    if (!window.localStorage.getItem(LAST_GLUCOSE_NAME_KEY)) {
      window.localStorage.setItem(LAST_GLUCOSE_NAME_KEY, savedName);
      if (savedId) {
        window.localStorage.setItem(LAST_GLUCOSE_ID_KEY, savedId);
      }
    }
    window.localStorage.removeItem(LAST_SCALE_NAME_KEY);
    window.localStorage.removeItem(LAST_SCALE_ID_KEY);
  } catch {
    // ignore quota/private mode
  }
}

export function getLastScaleName(): string | null {
  try {
    sanitizeStoredScale();
    return window.localStorage.getItem(LAST_SCALE_NAME_KEY);
  } catch {
    return null;
  }
}

export function getLastScaleId(): string | null {
  try {
    sanitizeStoredScale();
    return window.localStorage.getItem(LAST_SCALE_ID_KEY);
  } catch {
    return null;
  }
}

export function saveLastScale(name: string, deviceId?: string): void {
  if (isDedicatedGlucoseMeterName(name)) return;
  try {
    window.localStorage.setItem(LAST_SCALE_NAME_KEY, name);
    if (deviceId) {
      window.localStorage.setItem(LAST_SCALE_ID_KEY, deviceId);
    }
  } catch {
    // ignore quota/private mode
  }
}

export function clearLastScale(): void {
  try {
    window.localStorage.removeItem(LAST_SCALE_NAME_KEY);
    window.localStorage.removeItem(LAST_SCALE_ID_KEY);
  } catch {
    // ignore
  }
}

export function getScaleAutoDetectEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(SCALE_AUTO_DETECT_KEY);
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
}

export function setScaleAutoDetectEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(SCALE_AUTO_DETECT_KEY, String(enabled));
  } catch {
    // ignore
  }
}

function detectSource(deviceName: string): ScaleReading['source'] {
  const lower = deviceName.toLowerCase();
  if (lower.includes('renpho') || lower.includes('qn-scale') || lower.includes('elis') || lower.includes('fitday')) {
    return 'bluetooth-renpho';
  }
  if (lower.includes('ww') || lower.includes('weight') || lower.includes('watcher') || lower.includes('conair')) {
    return 'bluetooth-ww';
  }
  return 'bluetooth-ble';
}

/**
 * Parse standard Bluetooth SIG Weight Measurement characteristic (0x2A9D).
 * Handles SI (kg, 0.005 resolution) & Imperial (lb, 0.01 resolution) plus optional timestamps/BMI.
 */
function parseWeightMeasurement2A9D(value: DataView, deviceName: string): ScaleReading | null {
  if (value.byteLength < 3) return null;
  const flags = value.getUint8(0);
  const isImperial = (flags & 0x01) !== 0;
  const rawWeight = value.getUint16(1, true);
  if (rawWeight === 0) return null;

  const weightKg = isImperial ? rawWeight * 0.01 * 0.45359237 : rawWeight * 0.005;
  if (weightKg < 10 || weightKg > 300) return null;

  // Mi Scale v1/v2 often signals stabilization on bit 5 of flags
  const isMiScale = deviceName.toLowerCase().includes('mi scale') || deviceName.toLowerCase().includes('mibfs');
  const stabilized = isMiScale ? (flags & 0x20) !== 0 : true;

  return {
    weightKg: Number(weightKg.toFixed(2)),
    stabilized,
    deviceName,
    source: detectSource(deviceName),
  };
}

/**
 * Parse standard Bluetooth SIG Body Composition Measurement characteristic (0x2A9C).
 */
function parseBodyComposition2A9C(value: DataView, deviceName: string): ScaleReading | null {
  if (value.byteLength < 4) return null;
  const flags = value.getUint16(0, true);
  const isImperial = (flags & 0x01) !== 0;
  const bodyFatPctRaw = value.getUint16(2, true);
  const bodyFatPct = bodyFatPctRaw > 0 && bodyFatPctRaw < 1000 ? Number((bodyFatPctRaw * 0.1).toFixed(1)) : undefined;

  // Check Mi Body Composition Scale 2 layout (13 bytes)
  if (value.byteLength >= 13) {
    const ctrlFlags = value.getUint8(1);
    const stabilized = (ctrlFlags & 0x20) !== 0;
    const rawWeight = value.getUint16(11, true);
    if (rawWeight > 0) {
      const weightKg = isImperial ? rawWeight * 0.01 * 0.45359237 : rawWeight * 0.005;
      if (weightKg >= 10 && weightKg <= 300) {
        return {
          weightKg: Number(weightKg.toFixed(2)),
          bodyFatPct,
          stabilized,
          deviceName,
          source: detectSource(deviceName),
        };
      }
    }
  }

  // Fallback standard offset parsing for weight if present (bit 10)
  let offset = 4;
  if (flags & 0x0002) offset += 7; // timestamp
  if (flags & 0x0004) offset += 1; // user id
  let bmrKcal: number | undefined;
  if (flags & 0x0008 && value.byteLength >= offset + 2) {
    bmrKcal = Math.round(value.getUint16(offset, true) / 4.184);
    offset += 2;
  }
  if (flags & 0x0010) offset += 2; // muscle percentage
  let muscleMassKg: number | undefined;
  if (flags & 0x0020 && value.byteLength >= offset + 2) {
    const raw = value.getUint16(offset, true);
    muscleMassKg = Number((isImperial ? raw * 0.01 * 0.45359237 : raw * 0.005).toFixed(2));
    offset += 2;
  }
  if (flags & 0x0040) offset += 2; // fat free mass
  if (flags & 0x0080) offset += 2; // soft lean mass
  let waterPct: number | undefined;
  if (flags & 0x0100 && value.byteLength >= offset + 2) {
    const raw = value.getUint16(offset, true);
    if (raw > 0 && raw < 1000) waterPct = Number((raw * 0.1).toFixed(1));
    offset += 2;
  }
  if (flags & 0x0200) offset += 2; // impedance
  if (flags & 0x0400 && value.byteLength >= offset + 2) {
    const rawWeight = value.getUint16(offset, true);
    const weightKg = isImperial ? rawWeight * 0.01 * 0.45359237 : rawWeight * 0.005;
    if (weightKg >= 10 && weightKg <= 300) {
      return {
        weightKg: Number(weightKg.toFixed(2)),
        bodyFatPct,
        muscleMassKg,
        waterPct,
        bmrKcal,
        stabilized: true,
        deviceName,
        source: detectSource(deviceName),
      };
    }
  }
  return null;
}

/**
 * Parse vendor-specific Renpho / QN-Scale / Chipsea / OKOK / ASCII notification frames.
 */
function parseVendorScaleFrame(value: DataView, deviceName: string): ScaleReading | null {
  if (value.byteLength < 4) return null;
  const b0 = value.getUint8(0);
  const b1 = value.getUint8(1);
  const source = detectSource(deviceName);

  // QN-Scale / Renpho format A: header 0x10 or 0x12, big-endian weight in bytes 3..4 (x0.01 kg)
  if ((b0 === 0x10 || b0 === 0x12) && value.byteLength >= 6) {
    const raw100 = value.getUint16(3, false);
    const weightKg =
      raw100 >= 1500 && raw100 <= 25000
        ? raw100 / 100
        : raw100 >= 150 && raw100 <= 2500
        ? raw100 / 10
        : 0;
    const statusByte = value.byteLength > 5 ? value.getUint8(5) : 1;
    const stabilized = statusByte === 0x01 || statusByte === 0x02;
    if (weightKg >= 15 && weightKg <= 250) {
      return {
        weightKg: Number(weightKg.toFixed(2)),
        stabilized,
        deviceName,
        source: source === 'bluetooth-ww' ? source : 'bluetooth-renpho',
      };
    }
  }

  // QN-Scale / Renpho alternate 0x10 format: little-endian weight in bytes 2..3 (x0.01 kg)
  if ((b0 === 0x10 || b0 === 0x12) && value.byteLength >= 6) {
    const rawLe = value.getUint16(2, true);
    if (rawLe >= 1500 && rawLe <= 25000) {
      return {
        weightKg: Number((rawLe / 100).toFixed(2)),
        stabilized: b1 === 0x01 || value.getUint8(5) === 0x01,
        deviceName,
        source: source === 'bluetooth-ww' ? source : 'bluetooth-renpho',
      };
    }
  }

  // Chipsea / OKOK / Renpho format B: header 0xCF, 0xCA or 0xCE
  if ((b0 === 0xcf || b0 === 0xca || b0 === 0xce) && value.byteLength >= 7) {
    const rawA = value.getUint16(3, false);
    const rawB = value.getUint16(4, true);
    const rawC = value.getUint16(2, false);
    const candidate =
      rawA >= 1500 && rawA <= 25000
        ? rawA / 100
        : rawB >= 1500 && rawB <= 25000
        ? rawB / 100
        : rawC >= 1500 && rawC <= 25000
        ? rawC / 100
        : 0;
    if (candidate > 0) {
      return {
        weightKg: Number(candidate.toFixed(2)),
        stabilized: b1 !== 0x00,
        deviceName,
        source,
      };
    }
  }

  // Plain ASCII frames sometimes emitted on 0xFFE1 (e.g. "74.50 kg" or "ST,GS,+074.50kg")
  if (value.byteLength >= 4 && value.byteLength <= 32) {
    let text = '';
    let printable = true;
    for (let i = 0; i < value.byteLength; i++) {
      const code = value.getUint8(i);
      if (code === 0 || code === 10 || code === 13) continue;
      if (code < 32 || code > 126) {
        printable = false;
        break;
      }
      text += String.fromCharCode(code);
    }
    if (printable && text.length >= 3) {
      const match = text.match(/(\d{2,3}[.,]\d{1,2})\s*(kg|lb|lbs)?/i);
      if (match) {
        const val = parseFloat(match[1].replace(',', '.'));
        const isLb = (match[2] || '').toLowerCase().startsWith('lb');
        const weightKg = isLb ? val * 0.45359237 : val;
        if (weightKg >= 15 && weightKg <= 250) {
          const stabilized = !text.toUpperCase().startsWith('US');
          return {
            weightKg: Number(weightKg.toFixed(2)),
            stabilized,
            deviceName,
            source,
          };
        }
      }
    }
  }

  return null;
}

const IGNORED_SERVICE_UUIDS = ['00001800', '00001801', '0000180a', '0000180f'];
const IGNORED_CHAR_UUIDS = ['00002a05', '00002a19', '00002a00', '00002a01'];

function isIgnoredService(uuid: string): boolean {
  const lower = uuid.toLowerCase();
  return IGNORED_SERVICE_UUIDS.some((prefix) => lower.startsWith(prefix));
}

function isIgnoredChar(uuid: string): boolean {
  const lower = uuid.toLowerCase();
  return IGNORED_CHAR_UUIDS.some((prefix) => lower.startsWith(prefix));
}

// Filters so the Bluetooth picker ONLY displays smart scales (never headphones, TVs, watches, etc.)
const SCALE_NAME_PREFIXES = [
  'RENPHO',
  'Renpho',
  'QN-Scale',
  'ES-',
  'Elis',
  'ELIS',
  'WW',
  'Weight',
  'Conair',
  'MI SCALE',
  'Mi Scale',
  'MIBFS',
  'MIBCS',
  'Mi Body',
  'Scale',
  'SCALE',
  'SmartScale',
  'Body Fat',
  'Eufy',
  'EUFY',
  'Withings',
  'Beurer',
  'Fitdays',
  'FITDAYS',
  'OKOK',
  'Yunmai',
  'YUNMAI',
  'HealthKeep',
  'Arboleaf',
  'Etekcity',
  'VeSync',
  'Vesync',
  'Tanita',
  'InBody',
  'HUAWEI Scale',
  'Wyze',
  'WYZE',
];

const SCALE_SERVICE_FILTERS: Array<{ services: Array<number | string> }> = [
  { services: [WEIGHT_SCALE_SERVICE] },
  { services: [BODY_COMPOSITION_SERVICE] },
  { services: [0xfff0] },
  { services: [0xffe0] },
  { services: [0xffb0] },
  { services: ['0000f000-0000-1000-8000-00805f9b34fb'] },
];

const SCALE_FILTERS: Array<{ services?: Array<number | string>; namePrefix?: string }> = [
  ...SCALE_SERVICE_FILTERS,
  ...SCALE_NAME_PREFIXES.map((namePrefix) => ({ namePrefix })),
];

const SCALE_SERVICE_UUID_STRINGS = new Set([
  normalizeBleUuid(WEIGHT_SCALE_SERVICE),
  normalizeBleUuid(BODY_COMPOSITION_SERVICE),
  ...RENPHO_SERVICES.map((u) => normalizeBleUuid(u)),
]);

function isLikelyScaleName(name?: string): boolean {
  if (!name) return false;
  const lower = name.toLowerCase();
  return SCALE_NAME_PREFIXES.some((prefix) => lower.includes(prefix.toLowerCase()));
}

export function isLikelyScaleScanResult(result: ScanResult): boolean {
  const rawName = result.device?.name || result.localName;
  const uuids = (result.uuids || []).map((u) => normalizeBleUuid(u));
  if (isGlucoseOnlyAdvertisedDevice(rawName, uuids)) return false;
  if (uuids.some((u) => SCALE_SERVICE_UUID_STRINGS.has(u))) return true;
  return isLikelyScaleName(rawName);
}

function matchesSavedScale(
  result: ScanResult,
  lastId: string | null,
  lastName: string | null
): boolean {
  const rawName = result.device?.name || result.localName || '';
  const uuids = (result.uuids || []).map((u) => normalizeBleUuid(u));
  if (isGlucoseOnlyAdvertisedDevice(rawName, uuids)) return false;

  const id = result.device?.deviceId || '';
  if (lastId && id && id.toLowerCase() === lastId.toLowerCase()) {
    return true;
  }
  const candidate = rawName.trim().toLowerCase();
  const saved = (lastName || '').trim().toLowerCase();
  if (saved && candidate) {
    if (candidate === saved) return true;
    if (saved.length >= 4 && (candidate.includes(saved) || saved.includes(candidate))) {
      return true;
    }
  }
  if (!saved && isLikelyScaleScanResult(result)) {
    return true;
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function withTimeout<T>(promise: Promise<T>, ms: number, label = 'timeout'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(label)), ms);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function isNativeScaleBleEnabledSilent(): Promise<{ ready: boolean; enabled: boolean }> {
  try {
    await BleClient.initialize({ androidNeverForLocation: true });
    const enabled = await BleClient.isEnabled();
    return { ready: true, enabled };
  } catch {
    return { ready: false, enabled: false };
  }
}

function isRetryableGattError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('gatt server is disconnected') ||
    msg.includes('disconnected') ||
    msg.includes('networkerror') ||
    msg.includes('connection attempt failed') ||
    msg.includes('device is no longer in range') ||
    msg.includes('cannot retrieve services')
  );
}

export interface BluetoothConnectionHandle {
  deviceName: string;
  disconnect: () => void;
}

type BluetoothGattCharacteristic = {
  uuid: string;
  properties: {
    notify: boolean;
    indicate: boolean;
    read: boolean;
    write?: boolean;
    writeWithoutResponse?: boolean;
  };
  startNotifications: () => Promise<unknown>;
  readValue: () => Promise<DataView>;
  writeValue?: (value: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  addEventListener: (
    event: 'characteristicvaluechanged',
    handler: (ev: Event & { target: { value: DataView } }) => void
  ) => void;
};

type BluetoothGattService = {
  uuid: string;
  getCharacteristics: () => Promise<BluetoothGattCharacteristic[]>;
};

type BluetoothGattServer = {
  connected: boolean;
  getPrimaryServices: () => Promise<BluetoothGattService[]>;
  getPrimaryService: (service: number | string) => Promise<BluetoothGattService>;
};

type BluetoothDeviceLike = {
  id?: string;
  name?: string;
  watchAdvertisements?: (options?: { signal?: AbortSignal }) => Promise<void>;
  addEventListener?: (event: string, handler: () => void) => void;
  removeEventListener?: (event: string, handler: () => void) => void;
  gatt?: {
    connected: boolean;
    connect: () => Promise<BluetoothGattServer>;
    disconnect: () => void;
  };
};

type BluetoothNavigator = Navigator & {
  bluetooth: {
    requestDevice: (options: {
      filters?: Array<{ services?: Array<number | string>; namePrefix?: string }>;
      acceptAllDevices?: boolean;
      optionalServices: Array<number | string>;
    }) => Promise<BluetoothDeviceLike>;
    getDevices?: () => Promise<BluetoothDeviceLike[]>;
  };
};

async function discoverScaleServices(
  server: BluetoothGattServer,
  knownServices: Array<number | string>
): Promise<BluetoothGattService[]> {
  // Prefer bulk discovery first
  try {
    const all = await server.getPrimaryServices();
    if (all.length > 0) return all;
  } catch (err) {
    // If the link dropped completely, propagate so the retry loop reconnects
    if (!server.connected || isRetryableGattError(err)) {
      throw err;
    }
  }

  // Fallback: query each known scale service individually
  const found: BluetoothGattService[] = [];
  const seen = new Set<string>();
  for (const uuid of knownServices) {
    if (!server.connected) {
      throw new Error('GATT Server is disconnected');
    }
    try {
      const svc = await server.getPrimaryService(uuid);
      if (!seen.has(svc.uuid.toLowerCase())) {
        seen.add(svc.uuid.toLowerCase());
        found.push(svc);
      }
    } catch {
      // Service not supported by this specific scale model
    }
  }
  return found;
}

async function attachToWebScaleDevice(
  device: BluetoothDeviceLike,
  onReading: (reading: ScaleReading) => void,
  onStatus: (status: BluetoothStatus) => void,
  options?: {
    silentFail?: boolean;
    autoReconnect?: boolean;
  }
): Promise<BluetoothConnectionHandle | null> {
  const optionalServices = [WEIGHT_SCALE_SERVICE, BODY_COMPOSITION_SERVICE, ...RENPHO_SERVICES];
  const deviceName = device.name || 'Balance Bluetooth';
  const silentFail = Boolean(options?.silentFail);
  const autoReconnect = options?.autoReconnect !== false;

  let manualDisconnect = false;
  let connectingInProgress = false;
  let reconnectTimer: number | null = null;
  let watchAbort: AbortController | null = null;
  let advListenerAttached = false;

  const clearReconnectTimer = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const stopWatching = () => {
    if (watchAbort) {
      try {
        watchAbort.abort();
      } catch {
        // ignore
      }
      watchAbort = null;
    }
  };

  const connectAndSubscribe = async (isReconnect: boolean): Promise<boolean> => {
    if (!device.gatt || manualDisconnect || connectingInProgress) return false;
    connectingInProgress = true;
    clearReconnectTimer();

    try {
      const maxAttempts = isReconnect || silentFail ? 1 : 3;
      const connectTimeoutMs = isReconnect || silentFail ? 4_500 : 15_000;
      let services: BluetoothGattService[] = [];
      let lastError: unknown = null;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          if (!isReconnect) {
            onStatus({
              supported: true,
              state: 'connected',
              deviceName,
              message:
                attempt === 1
                  ? `Connexion à ${deviceName}…`
                  : `Reconnexion à ${deviceName} (${attempt}/${maxAttempts})…`,
            });
          }

          const server = await withTimeout(
            device.gatt.connect(),
            connectTimeoutMs,
            'Délai de connexion dépassé'
          );
          await sleep(150);

          if (!device.gatt.connected || !server.connected) {
            throw new Error('GATT Server is disconnected');
          }

          services = await withTimeout(
            discoverScaleServices(server, optionalServices),
            6_000,
            'Délai de découverte des services dépassé'
          );
          lastError = null;
          break;
        } catch (err) {
          lastError = err;
          if (attempt < maxAttempts && isRetryableGattError(err)) {
            await sleep(600);
            continue;
          }
          throw err;
        }
      }

      if (lastError) {
        throw lastError;
      }

      const webServiceUuids = services.map((s) => normalizeBleUuid(s.uuid));
      const webHasScaleService =
        webServiceUuids.includes(BLE_WEIGHT_SCALE_SERVICE_UUID) ||
        webServiceUuids.includes(BLE_BODY_COMP_SERVICE_UUID);
      if (
        (webServiceUuids.includes(BLE_GLUCOSE_SERVICE_UUID) && !webHasScaleService) ||
        (isDedicatedGlucoseMeterName(deviceName) && !webHasScaleService)
      ) {
        connectingInProgress = false;
        manualDisconnect = true;
        try {
          if (device.gatt.connected) device.gatt.disconnect();
        } catch {
          // ignore
        }
        onStatus({
          supported: true,
          state: 'error',
          message: `« ${deviceName} » est un lecteur de glycémie, pas une balance. Connectez-le dans l’onglet Santé → Glycémie.`,
        });
        return false;
      }

      saveLastScale(deviceName, device.id);

      let subscribedCount = 0;
      let receivedValidReading = false;
      let unrecognizedPacketCount = 0;
      const writeChars: BluetoothGattCharacteristic[] = [];

      for (const service of services) {
        if (!device.gatt.connected) break;
        if (isIgnoredService(service.uuid)) continue;
        try {
          const chars = await service.getCharacteristics();
          // Prioritize standard weight/body-composition characteristics first so final readings are never missed
          const orderedChars = [...chars].sort((a, b) => {
            const aPrio = a.uuid.toLowerCase().includes('2a9d') || a.uuid.toLowerCase().includes('2a9c') ? 0 : 1;
            const bPrio = b.uuid.toLowerCase().includes('2a9d') || b.uuid.toLowerCase().includes('2a9c') ? 0 : 1;
            return aPrio - bPrio;
          });
          for (const char of orderedChars) {
            const uuidLower = char.uuid.toLowerCase();
            if (isIgnoredChar(uuidLower)) continue;

            const isNotify = char.properties.notify || char.properties.indicate;
            const isWritable = Boolean(char.properties.write || char.properties.writeWithoutResponse);

            if (
              isWritable &&
              (uuidLower.includes('fff2') ||
                uuidLower.includes('ffe2') ||
                uuidLower.includes('ffb1') ||
                uuidLower.includes('f002'))
            ) {
              writeChars.push(char);
            }

            if (isNotify) {
              try {
                await char.startNotifications();
                subscribedCount++;
                char.addEventListener('characteristicvaluechanged', (ev) => {
                  const value = ev.target.value;
                  if (!value) return;
                  let reading: ScaleReading | null = null;
                  if (uuidLower.includes('2a9d')) {
                    reading = parseWeightMeasurement2A9D(value, deviceName);
                  } else if (uuidLower.includes('2a9c')) {
                    reading = parseBodyComposition2A9C(value, deviceName);
                  } else {
                    reading =
                      parseWeightMeasurement2A9D(value, deviceName) ||
                      parseBodyComposition2A9C(value, deviceName) ||
                      parseVendorScaleFrame(value, deviceName);
                  }
                  if (reading) {
                    receivedValidReading = true;
                    onReading(reading);
                  } else {
                    unrecognizedPacketCount++;
                    if (unrecognizedPacketCount >= 3 && !receivedValidReading) {
                      onStatus({
                        supported: true,
                        state: 'reading',
                        deviceName,
                        message: `Connectée à ${deviceName} : des données sont reçues, mais le format propriétaire de ce modèle n’est pas encore reconnu. Utilisez l’import CSV pour récupérer vos pesées.`,
                      });
                    }
                  }
                });
              } catch {
                // ignore characteristic that refuses notifications
              }
            } else if (char.properties.read && (uuidLower.includes('2a9d') || uuidLower.includes('2a9c'))) {
              try {
                const val = await char.readValue();
                const reading = uuidLower.includes('2a9d')
                  ? parseWeightMeasurement2A9D(val, deviceName)
                  : parseBodyComposition2A9C(val, deviceName);
                if (reading) {
                  receivedValidReading = true;
                  onReading(reading);
                }
              } catch {
                // ignore read-denied characteristics
              }
            }
          }
        } catch {
          // ignore inaccessible services
        }
      }

      // Wake / unit-sync handshake for QN-Scale / Renpho (kg mode)
      for (const wchar of writeChars) {
        if (!device.gatt.connected) break;
        const uuidLower = wchar.uuid.toLowerCase();
        if (uuidLower.includes('fff2')) {
          const qnInitCmd = new Uint8Array([0x13, 0x09, 0x15, 0x01, 0x10, 0x00, 0x00, 0x00, 0x42]);
          try {
            if (wchar.writeValueWithoutResponse) {
              await wchar.writeValueWithoutResponse(qnInitCmd);
            } else if (wchar.writeValue) {
              await wchar.writeValue(qnInitCmd);
            }
          } catch {
            // ignore unsupported handshake
          }
        }
      }

      connectingInProgress = false;

      if (!device.gatt.connected) {
        throw new Error('GATT Server is disconnected');
      }

      onStatus({
        supported: true,
        state: 'reading',
        deviceName,
        message:
          subscribedCount > 0
            ? `Connectée à ${deviceName}. Montez sur la balance : le poids sera ajouté automatiquement.`
            : `Connectée à ${deviceName}, mais aucun flux de poids compatible n’a été trouvé (essayez l’import CSV).`,
      });

      return true;
    } catch (err) {
      connectingInProgress = false;
      if (!isReconnect && !silentFail) {
        throw err;
      }
      return false;
    }
  };

  const handleAdvertisementReceived = () => {
    if (manualDisconnect || device.gatt?.connected || connectingInProgress) return;
    void connectAndSubscribe(true);
  };

  const startAdvertisementWatch = () => {
    if (!autoReconnect || manualDisconnect) return;
    if (typeof device.watchAdvertisements === 'function') {
      stopWatching();
      watchAbort = new AbortController();
      if (!advListenerAttached) {
        device.addEventListener?.('advertisementreceived', handleAdvertisementReceived);
        advListenerAttached = true;
      }
      void device.watchAdvertisements({ signal: watchAbort.signal }).catch(() => {
        // Fallback polling timer handles reconnect
      });
    }
  };

  const scheduleReconnect = () => {
    if (!autoReconnect || manualDisconnect) return;
    clearReconnectTimer();
    reconnectTimer = window.setTimeout(() => {
      if (manualDisconnect || device.gatt?.connected) return;
      void connectAndSubscribe(true).then((ok) => {
        if (!ok && !manualDisconnect) {
          scheduleReconnect();
        }
      });
    }, 6_000);
  };

  const handleDisconnected = () => {
    if (manualDisconnect || connectingInProgress) return;
    onStatus({
      supported: true,
      state: 'idle',
      deviceName,
      message: autoReconnect
        ? `En écoute automatique · Montez sur « ${deviceName} » pour ajouter votre poids.`
        : `${deviceName} s’est mise en veille. Montez dessus puis appuyez sur « Rechercher ».`,
    });
    startAdvertisementWatch();
    scheduleReconnect();
  };

  const handleResumeProbe = () => {
    if (document.visibilityState === 'hidden') return;
    if (!autoReconnect || manualDisconnect || device.gatt?.connected || connectingInProgress) return;
    startAdvertisementWatch();
    void connectAndSubscribe(true);
  };

  device.addEventListener?.('gattserverdisconnected', handleDisconnected);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleResumeProbe);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', handleResumeProbe);
  }

  try {
    if (silentFail && autoReconnect) {
      onStatus({
        supported: true,
        state: 'idle',
        deviceName,
        message: `En écoute automatique · Montez sur « ${deviceName} » pour ajouter votre poids.`,
      });
      startAdvertisementWatch();
      const connected = await connectAndSubscribe(true);
      if (!connected && !manualDisconnect) {
        scheduleReconnect();
      }
    } else {
      const connected = await connectAndSubscribe(false);
      if (!connected && silentFail) {
        if (autoReconnect) {
          onStatus({
            supported: true,
            state: 'idle',
            deviceName,
            message: `En écoute automatique · Montez sur « ${deviceName} » pour ajouter votre poids.`,
          });
          startAdvertisementWatch();
          scheduleReconnect();
        } else {
          device.removeEventListener?.('gattserverdisconnected', handleDisconnected);
          if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', handleResumeProbe);
          }
          if (typeof window !== 'undefined') {
            window.removeEventListener('focus', handleResumeProbe);
          }
          return null;
        }
      }
    }
  } catch (err) {
    if (!silentFail) {
      device.removeEventListener?.('gattserverdisconnected', handleDisconnected);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleResumeProbe);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleResumeProbe);
      }
      throw err;
    }
  }

  return {
    deviceName,
    disconnect: () => {
      manualDisconnect = true;
      clearReconnectTimer();
      stopWatching();
      device.removeEventListener?.('advertisementreceived', handleAdvertisementReceived);
      device.removeEventListener?.('gattserverdisconnected', handleDisconnected);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleResumeProbe);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleResumeProbe);
      }
      try {
        if (device.gatt?.connected) device.gatt.disconnect();
      } catch {
        // ignore
      }
    },
  };
}

export async function connectBluetoothScale(
  onReading: (reading: ScaleReading) => void,
  onStatus: (status: BluetoothStatus) => void
): Promise<BluetoothConnectionHandle | null> {
  if (!isWebBluetoothSupported()) {
    onStatus({
      supported: false,
      state: 'error',
      message:
        'Web Bluetooth n’est pas disponible dans ce navigateur. Utilisez Chrome/Edge sur Android, macOS ou Windows (en HTTPS), ou importez un fichier CSV Renpho / Weight Watchers.',
    });
    return null;
  }

  if (!isBluetoothAllowedByPolicy()) {
    onStatus({
      supported: true,
      blockedByPolicy: true,
      state: 'error',
      message:
        'Le Bluetooth est bloqué par la fenêtre d’aperçu actuelle. Ouvrez Kinetik directement dans un onglet Chrome (ou via l’application installée / APK Android) pour appairer votre balance, ou utilisez l’import CSV.',
    });
    return null;
  }

  const bt = (navigator as BluetoothNavigator).bluetooth;
  const optionalServices = [WEIGHT_SCALE_SERVICE, BODY_COMPOSITION_SERVICE, ...RENPHO_SERVICES];

  try {
    onStatus({ supported: true, state: 'scanning', message: 'Recherche de balances Bluetooth à proximité…' });

    const device = await bt.requestDevice({
      filters: SCALE_FILTERS,
      optionalServices,
    });

    if (!device.gatt) {
      throw new Error('La balance sélectionnée ne prend pas en charge GATT.');
    }

    return await attachToWebScaleDevice(device, onReading, onStatus, {
      silentFail: false,
      autoReconnect: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Connexion annulée.';
    const lower = message.toLowerCase();
    const isCancelled = lower.includes('cancel') || lower.includes('chosen');
    const isPolicyBlocked =
      lower.includes('permissions policy') ||
      lower.includes('feature policy') ||
      lower.includes('disallowed');
    const isDisconnected = isRetryableGattError(err);

    if (isPolicyBlocked) {
      onStatus({
        supported: true,
        blockedByPolicy: true,
        state: 'error',
        message:
          'Le Bluetooth est bloqué par la fenêtre d’aperçu actuelle. Ouvrez Kinetik directement dans un onglet Chrome (ou via l’application installée / APK Android) pour appairer votre balance, ou utilisez l’import CSV.',
      });
      return null;
    }

    if (isDisconnected) {
      onStatus({
        supported: true,
        state: 'error',
        message:
          'La balance s’est déconnectée avant la lecture des données (mise en veille). Montez dessus ou rallumez-la, gardez-la proche du téléphone, puis réessayez.',
      });
      return null;
    }

    onStatus({
      supported: true,
      state: isCancelled ? 'idle' : 'error',
      message: isCancelled
        ? 'Aucune balance sélectionnée. Allumez la balance puis réessayez.'
        : `Erreur Bluetooth : ${message}`,
    });
    return null;
  }
}

export async function connectNativeBluetoothScale(
  target: DiscoveredBleDevice,
  onReading: (reading: ScaleReading) => void,
  onStatus: (status: BluetoothStatus) => void,
  options?: {
    silentFail?: boolean;
    onDisconnected?: () => void;
  }
): Promise<BluetoothConnectionHandle | null> {
  const deviceId = target.deviceId;
  const deviceName = target.name || 'Balance Bluetooth';
  const silentFail = Boolean(options?.silentFail);
  const onDisconnected = options?.onDisconnected;
  let manualDisconnect = false;
  let connectingInProgress = true;

  const parseScaleValue = (uuidLower: string, value: DataView): ScaleReading | null => {
    if (uuidLower.includes('2a9d')) return parseWeightMeasurement2A9D(value, deviceName);
    if (uuidLower.includes('2a9c')) return parseBodyComposition2A9C(value, deviceName);
    return (
      parseWeightMeasurement2A9D(value, deviceName) ||
      parseBodyComposition2A9C(value, deviceName) ||
      parseVendorScaleFrame(value, deviceName)
    );
  };

  if (isGlucoseOnlyAdvertisedDevice(deviceName, target.uuids)) {
    if (!silentFail) {
      onStatus({
        supported: true,
        state: 'error',
        message: `« ${deviceName} » est un lecteur de glycémie, pas une balance. Connectez-le dans l’onglet Santé → Glycémie.`,
      });
    }
    return null;
  }

  try {
    await ensureNativeBleReady();

    let services = [] as Awaited<ReturnType<typeof BleClient.getServices>>;
    const maxAttempts = silentFail ? 1 : 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        if (!silentFail) {
          onStatus({
            supported: true,
            state: 'connected',
            deviceName,
            message:
              attempt === 1
                ? `Connexion à ${deviceName}…`
                : `Reconnexion à ${deviceName} (${attempt}/${maxAttempts})…`,
          });
        }

        await BleClient.connect(
          deviceId,
          () => {
            if (manualDisconnect || connectingInProgress) return;
            if (onDisconnected) {
              onDisconnected();
              return;
            }
            onStatus({
              supported: true,
              state: 'idle',
              deviceName,
              message: `${deviceName} s’est mise en veille. Montez sur la balance pour la réveiller puis appuyez sur « Rechercher ».`,
            });
          },
          { timeout: silentFail ? 6_000 : 10_000 }
        );

        await sleep(150);
        services = await BleClient.getServices(deviceId);
        break;
      } catch (err) {
        try {
          await BleClient.disconnect(deviceId);
        } catch {
          // ignore
        }
        if (attempt < maxAttempts && isRetryableGattError(err)) {
          await sleep(600);
          continue;
        }
        throw err;
      }
    }

    const serviceUuids = services.map((s) => normalizeBleUuid(s.uuid));
    const hasScaleService =
      serviceUuids.includes(BLE_WEIGHT_SCALE_SERVICE_UUID) ||
      serviceUuids.includes(BLE_BODY_COMP_SERVICE_UUID);
    if (
      (serviceUuids.includes(BLE_GLUCOSE_SERVICE_UUID) && !hasScaleService) ||
      (isDedicatedGlucoseMeterName(deviceName) && !hasScaleService)
    ) {
      connectingInProgress = false;
      manualDisconnect = true;
      try {
        await BleClient.disconnect(deviceId);
      } catch {
        // ignore
      }
      if (!silentFail) {
        onStatus({
          supported: true,
          state: 'error',
          message: `« ${deviceName} » est un lecteur de glycémie, pas une balance. Connectez-le dans l’onglet Santé → Glycémie.`,
        });
      }
      return null;
    }

    saveLastScale(deviceName, deviceId);

    let subscribedCount = 0;
    let receivedValidReading = false;
    let unrecognizedPacketCount = 0;
    const writeTargets: Array<{ service: string; characteristic: string; withResponse: boolean }> = [];

    for (const service of services) {
      if (isIgnoredService(service.uuid)) continue;
      // Prioritize standard weight/body-composition characteristics first so final readings are never missed
      const orderedChars = [...service.characteristics].sort((a, b) => {
        const aPrio = a.uuid.toLowerCase().includes('2a9d') || a.uuid.toLowerCase().includes('2a9c') ? 0 : 1;
        const bPrio = b.uuid.toLowerCase().includes('2a9d') || b.uuid.toLowerCase().includes('2a9c') ? 0 : 1;
        return aPrio - bPrio;
      });
      for (const char of orderedChars) {
        const uuidLower = char.uuid.toLowerCase();
        if (isIgnoredChar(uuidLower)) continue;

        const isNotify = char.properties.notify || char.properties.indicate;
        const isWritable = char.properties.write || char.properties.writeWithoutResponse;

        if (
          isWritable &&
          (uuidLower.includes('fff2') ||
            uuidLower.includes('ffe2') ||
            uuidLower.includes('ffb1') ||
            uuidLower.includes('f002'))
        ) {
          writeTargets.push({
            service: service.uuid,
            characteristic: char.uuid,
            withResponse: !char.properties.writeWithoutResponse && char.properties.write,
          });
        }

        if (isNotify) {
          try {
            await BleClient.startNotifications(deviceId, service.uuid, char.uuid, (value) => {
              if (!value || value.byteLength === 0) return;
              const reading = parseScaleValue(uuidLower, value);
              if (reading) {
                receivedValidReading = true;
                onReading(reading);
              } else {
                unrecognizedPacketCount++;
                if (unrecognizedPacketCount >= 3 && !receivedValidReading) {
                  onStatus({
                    supported: true,
                    state: 'reading',
                    deviceName,
                    message: `Connectée à ${deviceName} : des données sont reçues, mais le format propriétaire de ce modèle n’est pas encore reconnu. Utilisez l’import CSV pour récupérer vos pesées.`,
                  });
                }
              }
            });
            subscribedCount++;
          } catch {
            // ignore characteristic refusing notifications
          }
        } else if (char.properties.read && (uuidLower.includes('2a9d') || uuidLower.includes('2a9c'))) {
          try {
            const val = await BleClient.read(deviceId, service.uuid, char.uuid);
            const reading = parseScaleValue(uuidLower, val);
            if (reading) {
              receivedValidReading = true;
              onReading(reading);
            }
          } catch {
            // ignore read-denied characteristic
          }
        }
      }
    }

    // Wake / unit-sync handshake for QN-Scale / Renpho (kg mode)
    const qnInitCmd = new DataView(
      new Uint8Array([0x13, 0x09, 0x15, 0x01, 0x10, 0x00, 0x00, 0x00, 0x42]).buffer
    );
    for (const targetChar of writeTargets) {
      if (targetChar.characteristic.toLowerCase().includes('fff2')) {
        try {
          if (targetChar.withResponse) {
            await BleClient.write(deviceId, targetChar.service, targetChar.characteristic, qnInitCmd);
          } else {
            await BleClient.writeWithoutResponse(
              deviceId,
              targetChar.service,
              targetChar.characteristic,
              qnInitCmd
            );
          }
        } catch {
          // ignore unsupported handshake
        }
      }
    }

    connectingInProgress = false;

    onStatus({
      supported: true,
      state: 'reading',
      deviceName,
      message:
        subscribedCount > 0
          ? `Connectée à ${deviceName}. Montez sur la balance : le poids sera ajouté automatiquement.`
          : `Connectée à ${deviceName}, mais aucun flux de poids compatible n’a été trouvé (essayez l’import CSV).`,
    });

    return {
      deviceName,
      disconnect: () => {
        manualDisconnect = true;
        void BleClient.disconnect(deviceId).catch(() => undefined);
      },
    };
  } catch (err) {
    connectingInProgress = false;
    try {
      await BleClient.disconnect(deviceId);
    } catch {
      // ignore
    }
    if (!silentFail) {
      onStatus({
        supported: true,
        state: 'error',
        message: formatNativeBleError(err),
      });
    }
    return null;
  }
}

async function watchNativeScale(
  lastId: string | null,
  lastName: string | null,
  onReading: (reading: ScaleReading) => void,
  onStatus: (status: BluetoothStatus) => void
): Promise<BluetoothConnectionHandle | null> {
  const displayName = lastName || 'votre balance';
  let stopped = false;
  let scanning = false;
  let scanToken: number | null = null;
  let connecting = false;
  let activeHandle: BluetoothConnectionHandle | null = null;
  let restartTimer: number | null = null;
  const cooldownUntil = new Map<string, number>();

  const clearRestartTimer = () => {
    if (restartTimer !== null) {
      window.clearTimeout(restartTimer);
      restartTimer = null;
    }
  };

  const stopScan = async () => {
    if (!scanning && scanToken === null) return;
    scanning = false;
    const token = scanToken;
    scanToken = null;
    await stopOwnedBleScan(token);
  };

  const scheduleRestart = (delayMs = 2_000) => {
    if (stopped || connecting || activeHandle) return;
    clearRestartTimer();
    restartTimer = window.setTimeout(() => {
      if (!stopped && !connecting && !activeHandle) {
        void beginScan();
      }
    }, delayMs);
  };

  const beginScan = async () => {
    if (stopped || scanning || connecting || activeHandle) return;

    const { ready, enabled } = await isNativeScaleBleEnabledSilent();
    if (stopped) return;
    if (!ready) {
      onStatus({
        supported: true,
        state: 'idle',
        deviceName: lastName || undefined,
        message: `En attente des autorisations Bluetooth pour détecter « ${displayName} ».`,
      });
      return;
    }
    if (!enabled) {
      onStatus({
        supported: true,
        state: 'idle',
        deviceName: lastName || undefined,
        message: `Activez le Bluetooth pour détecter automatiquement « ${displayName} ».`,
      });
      return;
    }

    onStatus({
      supported: true,
      state: 'idle',
      deviceName: lastName || undefined,
      message: `En écoute automatique · Montez sur « ${displayName} » pour ajouter votre poids.`,
    });

    scanning = true;
    try {
      await enqueueExclusiveBleScanStart(
        (token) => {
          scanToken = token;
        },
        async (isStillOwner) => {
          if (stopped || !isStillOwner() || connecting || activeHandle) return;
          await BleClient.requestLEScan(
            {
              allowDuplicates: true,
              scanMode: ScanMode.SCAN_MODE_LOW_LATENCY,
            },
            (result) => {
              if (stopped || !isStillOwner() || connecting || activeHandle) return;
              if (!matchesSavedScale(result, lastId, lastName)) return;

              const foundId = result.device?.deviceId;
              if (!foundId) return;
              const now = Date.now();
              if ((cooldownUntil.get(foundId) ?? 0) > now) return;

              const foundName = (result.device?.name || result.localName || lastName || 'Balance Bluetooth').trim();

              connecting = true;
              void stopScan().then(async () => {
                if (stopped) {
                  connecting = false;
                  return;
                }
                // Brief settle window so Android's BLE stack releases the scanner before opening GATT
                await sleep(250);
                if (stopped) {
                  connecting = false;
                  return;
                }
                onStatus({
                  supported: true,
                  state: 'connected',
                  deviceName: foundName,
                  message: `Balance détectée : ${foundName} — connexion…`,
                });

                try {
                  const handle = await connectNativeBluetoothScale(
                    { deviceId: foundId, name: foundName, uuids: result.uuids || [], matched: true },
                    onReading,
                    onStatus,
                    {
                      silentFail: true,
                      onDisconnected: () => {
                        activeHandle = null;
                        if (stopped) return;
                        onStatus({
                          supported: true,
                          state: 'idle',
                          deviceName: foundName,
                          message: `En écoute automatique · Montez sur « ${foundName} » pour ajouter votre poids.`,
                        });
                        scheduleRestart(1_200);
                      },
                    }
                  );

                  connecting = false;
                  if (stopped) {
                    handle?.disconnect();
                    return;
                  }
                  if (handle) {
                    activeHandle = handle;
                  } else {
                    cooldownUntil.set(foundId, Date.now() + 1_500);
                    scheduleRestart(1_800);
                  }
                } catch {
                  connecting = false;
                  cooldownUntil.set(foundId, Date.now() + 1_500);
                  scheduleRestart(2_000);
                }
              });
            }
          );
        }
      );
    } catch {
      scanning = false;
      scanToken = null;
      onStatus({
        supported: true,
        state: 'idle',
        deviceName: lastName || undefined,
        message: `Relance de l’écoute automatique pour « ${displayName} »…`,
      });
      scheduleRestart(2_500);
    }
  };

  const handleResumeScan = () => {
    if (document.visibilityState === 'hidden') return;
    if (stopped || scanning || connecting || activeHandle) return;
    void beginScan();
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleResumeScan);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', handleResumeScan);
  }

  await beginScan();

  return {
    get deviceName() {
      return activeHandle?.deviceName || lastName || 'Balance Bluetooth';
    },
    disconnect: () => {
      stopped = true;
      clearRestartTimer();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleResumeScan);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleResumeScan);
      }
      const handle = activeHandle;
      activeHandle = null;
      if (handle) {
        handle.disconnect();
      }
      void stopScan();
    },
  };
}

/**
 * Automatically watches for and connects to a previously paired smart scale
 * as soon as the user steps on it (LE advertisement scanning on Android native,
 * Web Bluetooth getDevices + watchAdvertisements on Chrome).
 */
export async function startScaleAutoDetect(
  onReading: (reading: ScaleReading) => void,
  onStatus: (status: BluetoothStatus) => void
): Promise<BluetoothConnectionHandle | null> {
  if (!getScaleAutoDetectEnabled()) return null;

  const lastName = getLastScaleName();
  const lastId = getLastScaleId();

  if (isNativeBluetoothPlatform()) {
    if (!lastId && !lastName) return null;
    try {
      return await watchNativeScale(lastId, lastName, onReading, onStatus);
    } catch {
      return null;
    }
  }

  if (!isWebBluetoothSupported() || !isBluetoothAllowedByPolicy()) return null;
  const bt = (navigator as BluetoothNavigator).bluetooth;
  const hasSavedScale = Boolean(lastName || lastId);

  if (!bt.getDevices) {
    if (hasSavedScale) {
      onStatus({
        supported: true,
        state: 'idle',
        deviceName: lastName || undefined,
        message: `Ce navigateur ne permet pas la détection automatique de « ${lastName || 'votre balance'} ». Appuyez sur « Rechercher » ou utilisez l’APK Android.`,
      });
    }
    return null;
  }

  try {
    const devices = await bt.getDevices();
    if (!devices || devices.length === 0) {
      if (hasSavedScale) {
        onStatus({
          supported: true,
          state: 'idle',
          deviceName: lastName || undefined,
          message: `Autorisation requise pour reconnecter « ${lastName || 'votre balance'} » automatiquement. Appuyez une fois sur « Rechercher ».`,
        });
      }
      return null;
    }

    const matched =
      (lastId && devices.find((d) => d.id === lastId)) ||
      (lastName && devices.find((d) => d.name === lastName)) ||
      devices.find((d) => isLikelyScaleName(d.name));

    if (!matched || !matched.gatt) {
      if (hasSavedScale) {
        onStatus({
          supported: true,
          state: 'idle',
          deviceName: lastName || undefined,
          message: `Balance « ${lastName || 'enregistrée'} » introuvable dans les autorisations Chrome. Appuyez sur « Rechercher ».`,
        });
      }
      return null;
    }

    return await attachToWebScaleDevice(matched, onReading, onStatus, {
      silentFail: true,
      autoReconnect: true,
    });
  } catch {
    return null;
  }
}

/**
 * Parse CSV exports from Renpho, Weight Watchers (WW), Apple Health, or generic spreadsheets.
 */
export function parseScaleCsv(csvText: string): WeightEntry[] {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) return [];

  const delimiter = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
  const splitRow = (row: string) =>
    row
      .split(delimiter)
      .map((cell) => cell.replace(/^"|"$/g, '').trim());

  const headers = splitRow(lines[0]).map((h) => h.toLowerCase());

  const findCol = (keywords: string[]) =>
    headers.findIndex((h) => keywords.some((kw) => h.includes(kw)));

  const dateCol = findCol(['date', 'time', 'heure', 'jour']);
  const weightCol = findCol(['weight', 'poids', 'kg', 'lb']);
  const fatCol = findCol(['body fat', 'fat', 'grasse', 'graisse']);
  const muscleCol = findCol(['muscle', 'musculaire']);
  const waterCol = findCol(['water', 'eau', 'hydrat']);
  const bmrCol = findCol(['bmr', 'basal', 'métabolisme', 'metabolisme']);
  const visceralCol = findCol(['visceral', 'viscérale', 'viscerale']);

  if (weightCol === -1) return [];

  const isLbsHeader = headers[weightCol].includes('lb');

  const parseNum = (raw?: string): number | undefined => {
    if (!raw) return undefined;
    const cleaned = raw.replace(/[^0-9.,-]/g, '').replace(',', '.');
    if (!cleaned) return undefined;
    const n = parseFloat(cleaned);
    return Number.isFinite(n) ? n : undefined;
  };

  const results: WeightEntry[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitRow(lines[i]);
    const wRaw = parseNum(cols[weightCol]);
    if (!wRaw || wRaw <= 0) continue;

    const unitIsLbs = isLbsHeader || (cols[weightCol] || '').toLowerCase().includes('lb');
    const weightKg = Number((unitIsLbs ? wRaw * 0.45359237 : wRaw).toFixed(2));
    if (weightKg < 20 || weightKg > 300) continue;

    let isoDate = new Date().toISOString();
    if (dateCol >= 0 && cols[dateCol]) {
      const parsed = Date.parse(cols[dateCol]);
      if (!Number.isNaN(parsed)) {
        isoDate = new Date(parsed).toISOString();
      }
    }

    results.push({
      id: `csv_${Date.now()}_${i}`,
      date: isoDate,
      weightKg,
      bodyFatPct: fatCol >= 0 ? parseNum(cols[fatCol]) : undefined,
      muscleMassKg: muscleCol >= 0 ? parseNum(cols[muscleCol]) : undefined,
      waterPct: waterCol >= 0 ? parseNum(cols[waterCol]) : undefined,
      bmrKcal: bmrCol >= 0 ? parseNum(cols[bmrCol]) : undefined,
      visceralFat: visceralCol >= 0 ? parseNum(cols[visceralCol]) : undefined,
      source: 'csv-import',
      deviceName: 'Import CSV',
    });
  }

  return results;
}
