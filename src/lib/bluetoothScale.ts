import type { WeightEntry } from '../types';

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
 * Parse vendor-specific Renpho / QN-Scale / Chipsea notification frames (0xFFF1 / 0xFFE1).
 */
function parseVendorScaleFrame(value: DataView, deviceName: string): ScaleReading | null {
  if (value.byteLength < 6) return null;
  const b0 = value.getUint8(0);
  const b1 = value.getUint8(1);

  // QN-Scale / Renpho format A: header 0x10 or 0x12, big-endian weight in bytes 3..4 (x0.01 kg)
  if ((b0 === 0x10 || b0 === 0x12) && value.byteLength >= 8) {
    const raw = value.getUint16(3, false);
    const weightKg = raw / 100;
    const stabilized = value.getUint8(5) === 0x01;
    if (weightKg >= 15 && weightKg <= 250) {
      return {
        weightKg: Number(weightKg.toFixed(2)),
        stabilized,
        deviceName,
        source: 'bluetooth-renpho',
      };
    }
  }

  // Chipsea / OKOK / Renpho format B: header 0xCF or 0xCA, big-endian weight in bytes 2..3 or 4..5
  if ((b0 === 0xcf || b0 === 0xca) && value.byteLength >= 8) {
    const rawA = value.getUint16(3, false);
    const rawB = value.getUint16(4, true);
    const candidate = rawA >= 1500 && rawA <= 25000 ? rawA / 100 : rawB >= 1500 && rawB <= 25000 ? rawB / 100 : 0;
    if (candidate > 0) {
      return {
        weightKg: Number(candidate.toFixed(2)),
        stabilized: b1 !== 0x00,
        deviceName,
        source: 'bluetooth-renpho',
      };
    }
  }

  return null;
}

export interface BluetoothConnectionHandle {
  deviceName: string;
  disconnect: () => void;
}

type BluetoothNavigator = Navigator & {
  bluetooth: {
    requestDevice: (options: {
      filters?: Array<{ services?: Array<number | string>; namePrefix?: string }>;
      acceptAllDevices?: boolean;
      optionalServices: Array<number | string>;
    }) => Promise<{
      name?: string;
      gatt?: {
        connected: boolean;
        connect: () => Promise<{
          getPrimaryServices: () => Promise<
            Array<{
              uuid: string;
              getCharacteristics: () => Promise<
                Array<{
                  uuid: string;
                  properties: { notify: boolean; indicate: boolean; read: boolean };
                  startNotifications: () => Promise<unknown>;
                  readValue: () => Promise<DataView>;
                  addEventListener: (
                    event: 'characteristicvaluechanged',
                    handler: (ev: Event & { target: { value: DataView } }) => void
                  ) => void;
                }>
              >;
            }>
          >;
        }>;
        disconnect: () => void;
      };
    }>;
  };
};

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
    onStatus({ supported: true, state: 'scanning', message: 'Recherche de balance Bluetooth à proximité…' });

    const device = await bt.requestDevice({
      acceptAllDevices: true,
      optionalServices,
    });

    const deviceName = device.name || 'Balance Bluetooth';
    if (!device.gatt) {
      throw new Error('La balance sélectionnée ne prend pas en charge GATT.');
    }

    onStatus({
      supported: true,
      state: 'connected',
      deviceName,
      message: `Connexion à ${deviceName}…`,
    });

    const server = await device.gatt.connect();
    const services = await server.getPrimaryServices();
    let subscribedCount = 0;

    for (const service of services) {
      try {
        const chars = await service.getCharacteristics();
        for (const char of chars) {
          const uuidLower = char.uuid.toLowerCase();
          const isNotify = char.properties.notify || char.properties.indicate;
          const isStandard =
            uuidLower.includes('2a9d') ||
            uuidLower.includes('2a9c') ||
            uuidLower.includes('fff1') ||
            uuidLower.includes('ffe1') ||
            uuidLower.includes('ffb2') ||
            uuidLower.includes('f001');

          if (isNotify && (isStandard || subscribedCount === 0)) {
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
                  parseVendorScaleFrame(value, deviceName);
              }
              if (reading) {
                onReading(reading);
              }
            });
          } else if (char.properties.read && (uuidLower.includes('2a9d') || uuidLower.includes('2a9c'))) {
            try {
              const val = await char.readValue();
              const reading = uuidLower.includes('2a9d')
                ? parseWeightMeasurement2A9D(val, deviceName)
                : parseBodyComposition2A9C(val, deviceName);
              if (reading) onReading(reading);
            } catch {
              // ignore read-denied characteristics
            }
          }
        }
      } catch {
        // ignore inaccessible services
      }
    }

    onStatus({
      supported: true,
      state: 'reading',
      deviceName,
      message:
        subscribedCount > 0
          ? `Connectée à ${deviceName}. Montez sur la balance pour synchroniser votre pesée.`
          : `Connectée à ${deviceName}, mais aucun flux de poids standard détecté (essayez l’import CSV).`,
    });

    return {
      deviceName,
      disconnect: () => {
        try {
          if (device.gatt?.connected) device.gatt.disconnect();
        } catch {
          // ignore
        }
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Connexion annulée.';
    const lower = message.toLowerCase();
    const isCancelled = lower.includes('cancel') || lower.includes('chosen');
    const isPolicyBlocked =
      lower.includes('permissions policy') ||
      lower.includes('feature policy') ||
      lower.includes('disallowed');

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

    onStatus({
      supported: true,
      state: isCancelled ? 'idle' : 'error',
      message: isCancelled
        ? 'Sélection annulée. Vous pouvez réessayer quand la balance est allumée.'
        : `Erreur Bluetooth : ${message}`,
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
