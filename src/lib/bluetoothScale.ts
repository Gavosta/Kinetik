import type { ScanResult } from '@capacitor-community/bluetooth-le';
import type { WeightEntry } from '../types';
import {
  BleClient,
  type DiscoveredBleDevice,
  ensureNativeBleReady,
  formatNativeBleError,
  isNativeBluetoothPlatform,
  normalizeBleUuid,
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

export function isLikelyScaleScanResult(result: ScanResult): boolean {
  const uuids = (result.uuids || []).map((u) => normalizeBleUuid(u));
  if (uuids.some((u) => SCALE_SERVICE_UUID_STRINGS.has(u))) return true;
  const name = (result.device?.name || result.localName || '').toLowerCase();
  if (!name) return false;
  return SCALE_NAME_PREFIXES.some((prefix) => name.includes(prefix.toLowerCase()));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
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
  name?: string;
  addEventListener?: (event: 'gattserverdisconnected', handler: () => void) => void;
  removeEventListener?: (event: 'gattserverdisconnected', handler: () => void) => void;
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

  let device: BluetoothDeviceLike | null = null;
  let manualDisconnect = false;
  let connectingInProgress = true;

  const handleDisconnected = () => {
    if (manualDisconnect || connectingInProgress) return;
    const name = device?.name || 'Balance Bluetooth';
    onStatus({
      supported: true,
      state: 'idle',
      deviceName: name,
      message: `${name} s’est mise en veille. Montez sur la balance pour la réveiller puis appuyez sur « Connecter (BLE) ».`,
    });
  };

  try {
    onStatus({ supported: true, state: 'scanning', message: 'Recherche de balances Bluetooth à proximité…' });

    // Strict scale-only filters (never lists unrelated Bluetooth devices)
    device = await bt.requestDevice({
      filters: SCALE_FILTERS,
      optionalServices,
    });

    const deviceName = device.name || 'Balance Bluetooth';
    if (!device.gatt) {
      throw new Error('La balance sélectionnée ne prend pas en charge GATT.');
    }

    device.addEventListener?.('gattserverdisconnected', handleDisconnected);

    const maxAttempts = 3;
    let services: BluetoothGattService[] = [];
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        onStatus({
          supported: true,
          state: 'connected',
          deviceName,
          message:
            attempt === 1
              ? `Connexion à ${deviceName}…`
              : `Reconnexion à ${deviceName} (${attempt}/${maxAttempts})…`,
        });

        const server = await device.gatt.connect();
        // Low-power smart scales need a short pause before service discovery
        await sleep(350);

        if (!device.gatt.connected || !server.connected) {
          throw new Error('GATT Server is disconnected');
        }

        services = await discoverScaleServices(server, optionalServices);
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

    let subscribedCount = 0;
    let receivedValidReading = false;
    let unrecognizedPacketCount = 0;
    const writeChars: BluetoothGattCharacteristic[] = [];

    for (const service of services) {
      if (!device.gatt.connected) break;
      if (isIgnoredService(service.uuid)) continue;
      try {
        const chars = await service.getCharacteristics();
        for (const char of chars) {
          const uuidLower = char.uuid.toLowerCase();
          if (isIgnoredChar(uuidLower)) continue;

          const isNotify = char.properties.notify || char.properties.indicate;
          const isWritable = Boolean(char.properties.write || char.properties.writeWithoutResponse);

          if (isWritable && (uuidLower.includes('fff2') || uuidLower.includes('ffe2') || uuidLower.includes('ffb1') || uuidLower.includes('f002'))) {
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

    // Wake / unit-sync handshake for QN-Scale / Renpho (kg mode) that stay silent until prompted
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
      device.removeEventListener?.('gattserverdisconnected', handleDisconnected);
      onStatus({
        supported: true,
        state: 'error',
        message: `${deviceName} s’est déconnectée avant la fin de la lecture. Montez dessus pour la réveiller puis réessayez.`,
      });
      return null;
    }

    onStatus({
      supported: true,
      state: 'reading',
      deviceName,
      message:
        subscribedCount > 0
          ? `Connectée à ${deviceName}. Montez sur la balance et attendez l’affichage du poids.`
          : `Connectée à ${deviceName}, mais aucun flux de poids compatible n’a été trouvé (essayez l’import CSV).`,
    });

    return {
      deviceName,
      disconnect: () => {
        manualDisconnect = true;
        device?.removeEventListener?.('gattserverdisconnected', handleDisconnected);
        try {
          if (device?.gatt?.connected) device.gatt.disconnect();
        } catch {
          // ignore
        }
      },
    };
  } catch (err) {
    connectingInProgress = false;
    device?.removeEventListener?.('gattserverdisconnected', handleDisconnected);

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
  onStatus: (status: BluetoothStatus) => void
): Promise<BluetoothConnectionHandle | null> {
  const deviceId = target.deviceId;
  const deviceName = target.name || 'Balance Bluetooth';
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

  try {
    await ensureNativeBleReady();

    let services = [] as Awaited<ReturnType<typeof BleClient.getServices>>;
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        onStatus({
          supported: true,
          state: 'connected',
          deviceName,
          message:
            attempt === 1
              ? `Connexion à ${deviceName}…`
              : `Reconnexion à ${deviceName} (${attempt}/${maxAttempts})…`,
        });

        await BleClient.connect(
          deviceId,
          () => {
            if (manualDisconnect || connectingInProgress) return;
            onStatus({
              supported: true,
              state: 'idle',
              deviceName,
              message: `${deviceName} s’est mise en veille. Montez sur la balance pour la réveiller puis appuyez sur « Connecter (BLE) ».`,
            });
          },
          { timeout: 10_000 }
        );

        await sleep(350);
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

    let subscribedCount = 0;
    let receivedValidReading = false;
    let unrecognizedPacketCount = 0;
    const writeTargets: Array<{ service: string; characteristic: string; withResponse: boolean }> = [];

    for (const service of services) {
      if (isIgnoredService(service.uuid)) continue;
      for (const char of service.characteristics) {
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
          ? `Connectée à ${deviceName}. Montez sur la balance et attendez l’affichage du poids.`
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
    onStatus({
      supported: true,
      state: 'error',
      message: formatNativeBleError(err),
    });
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
