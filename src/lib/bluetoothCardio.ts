import type { ScanResult } from '@capacitor-community/bluetooth-le';
import type { CardioActivity } from '../types';
import {
  isBluetoothAllowedByPolicy,
  isWebBluetoothSupported,
} from './bluetoothScale';
import {
  BleClient,
  type DiscoveredBleDevice,
  ensureNativeBleReady,
  formatNativeBleError,
  isNativeBluetoothPlatform,
  normalizeBleUuid,
} from './nativeBluetooth';

export type FitnessMachineKind =
  | 'treadmill'
  | 'bike'
  | 'rower'
  | 'elliptical'
  | 'stepper'
  | 'heart-rate'
  | 'generic';

export type EnduranceZoneNumber = 1 | 2 | 3 | 4 | 5;

export interface EnduranceInfo {
  zone: EnduranceZoneNumber;
  label: string;
  shortLabel: string;
  description: string;
  color: string;
  bg: string;
  border: string;
  source: 'fc' | 'met' | 'puissance' | 'vitesse' | 'resistance';
}

export type CardioMachineEvent = 'start' | 'pause' | 'stop' | 'reset';
export type CardioMachineRunState = 'idle' | 'active' | 'paused' | 'stopped';

export interface CardioMachineReading {
  deviceId?: string;
  machineKind: FitnessMachineKind;
  machineLabel: string;
  suggestedActivity: CardioActivity;
  deviceName: string;
  speedKmh?: number;
  distanceKm?: number;
  cadenceRpm?: number;
  powerWatts?: number;
  calories?: number;
  heartRateBpm?: number;
  inclinePct?: number;
  resistanceLevel?: number;
  met?: number;
  elapsedSec?: number;
  machineEvent?: CardioMachineEvent;
  machineState?: CardioMachineRunState;
  isStatusEvent?: boolean;
  timestamp: number;
}

export interface CardioBluetoothStatus {
  supported: boolean;
  blockedByPolicy?: boolean;
  state: 'idle' | 'scanning' | 'connected' | 'reading' | 'reconnecting' | 'error';
  deviceId?: string;
  deviceName?: string;
  machineKind?: FitnessMachineKind;
  machineLabel?: string;
  message?: string;
  lastSyncAt?: number;
  reconnectAttempt?: number;
}

export interface CardioBluetoothHandle {
  deviceId: string;
  deviceName: string;
  disconnect: () => void;
}

export interface SavedCardioDevice {
  id: string;
  name: string;
  machineKind: FitnessMachineKind;
  machineLabel: string;
  autoConnect: boolean;
  lastConnectedAt: string; // ISO
}

export const ENDURANCE_ZONES: Record<
  EnduranceZoneNumber,
  Omit<EnduranceInfo, 'source'>
> = {
  1: {
    zone: 1,
    label: 'Zone 1 · Récupération',
    shortLabel: 'Z1 Récupération',
    description: 'Effort très léger, échauffement ou retour au calme',
    color: '#2563EB',
    bg: '#EFF6FF',
    border: '#BFDBFE',
  },
  2: {
    zone: 2,
    label: 'Zone 2 · Endurance de base',
    shortLabel: 'Z2 Endurance',
    description: 'Allure confortable, idéale pour le fond et brûler les lipides',
    color: '#15803D',
    bg: '#F0FDF4',
    border: '#BBF7D0',
  },
  3: {
    zone: 3,
    label: 'Zone 3 · Endurance active',
    shortLabel: 'Z3 Tempo',
    description: 'Rythme soutenu améliorant la capacité aérobie',
    color: '#CA8A04',
    bg: '#FEFCE8',
    border: '#FEF08A',
  },
  4: {
    zone: 4,
    label: 'Zone 4 · Seuil',
    shortLabel: 'Z4 Seuil',
    description: 'Effort intense développant la résistance et le seuil lactique',
    color: '#EA580C',
    bg: '#FFF7ED',
    border: '#FED7AA',
  },
  5: {
    zone: 5,
    label: 'Zone 5 · Maximum',
    shortLabel: 'Z5 VO2 Max',
    description: 'Effort maximal sur de courtes périodes',
    color: '#DC3B2A',
    bg: '#FEF2F2',
    border: '#FECACA',
  },
};

/** Computes the current endurance zone from the most accurate metric available. */
export function computeEnduranceZone(metrics: {
  heartRateBpm?: number;
  met?: number;
  powerWatts?: number;
  speedKmh?: number;
  inclinePct?: number;
  resistanceLevel?: number;
  machineKind?: FitnessMachineKind;
}): EnduranceInfo | null {
  const { heartRateBpm, met, powerWatts, speedKmh, inclinePct, resistanceLevel, machineKind } =
    metrics;

  if (heartRateBpm !== undefined && heartRateBpm >= 40) {
    const zone: EnduranceZoneNumber =
      heartRateBpm < 115 ? 1 : heartRateBpm < 133 ? 2 : heartRateBpm < 152 ? 3 : heartRateBpm < 171 ? 4 : 5;
    return { ...ENDURANCE_ZONES[zone], source: 'fc' };
  }

  if (met !== undefined && met > 0) {
    const zone: EnduranceZoneNumber =
      met < 3 ? 1 : met < 6 ? 2 : met < 9 ? 3 : met < 12 ? 4 : 5;
    return { ...ENDURANCE_ZONES[zone], source: 'met' };
  }

  if (powerWatts !== undefined && powerWatts > 0) {
    const zone: EnduranceZoneNumber =
      powerWatts < 80 ? 1 : powerWatts < 140 ? 2 : powerWatts < 200 ? 3 : powerWatts < 280 ? 4 : 5;
    return { ...ENDURANCE_ZONES[zone], source: 'puissance' };
  }

  if (speedKmh !== undefined && speedKmh > 0) {
    const effective =
      machineKind === 'bike'
        ? speedKmh / 2.6
        : speedKmh + (inclinePct && inclinePct > 0 ? inclinePct * 0.45 : 0);
    const zone: EnduranceZoneNumber =
      effective < 5 ? 1 : effective < 7.5 ? 2 : effective < 10.5 ? 3 : effective < 13.5 ? 4 : 5;
    return { ...ENDURANCE_ZONES[zone], source: 'vitesse' };
  }

  if (resistanceLevel !== undefined && resistanceLevel > 0) {
    const zone: EnduranceZoneNumber =
      resistanceLevel <= 4 ? 1 : resistanceLevel <= 8 ? 2 : resistanceLevel <= 12 ? 3 : resistanceLevel <= 16 ? 4 : 5;
    return { ...ENDURANCE_ZONES[zone], source: 'resistance' };
  }

  return null;
}

// Standard Bluetooth SIG Fitness Machine & Cardio Sensor UUIDs
const FTMS_SERVICE = 0x1826;
const RSC_SERVICE = 0x1814; // Running Speed & Cadence (treadmills, footpods)
const CSC_SERVICE = 0x1816; // Cycling Speed & Cadence (stationary bikes)
const CPS_SERVICE = 0x1818; // Cycling Power Service (smart trainers / bikes)
const HRS_SERVICE = 0x180d; // Heart Rate Service

const CARDIO_OPTIONAL_SERVICES: Array<number | string> = [
  FTMS_SERVICE,
  RSC_SERVICE,
  CSC_SERVICE,
  CPS_SERVICE,
  HRS_SERVICE,
];

// Only fitness machines & cardio sensors (never scales, phones, TVs, headphones, etc.)
const CARDIO_NAME_PREFIXES = [
  'NordicTrack',
  'ProForm',
  'LifeFitness',
  'Life Fitness',
  'Technogym',
  'TECHNOGYM',
  'Precor',
  'Matrix',
  'Concept2',
  'PM5',
  'Peloton',
  'Echelon',
  'Schwinn',
  'Bowflex',
  'Sole',
  'SOLE',
  'Horizon',
  'Sunny',
  'Wahoo',
  'KICKR',
  'Tacx',
  'Zwift',
  'Stages',
  'Keiser',
  'Wattbike',
  'WaterRower',
  'Domyos',
  'DOMYOS',
  'Treadmill',
  'Bike',
  'IC4',
  'IC8',
  'C6',
  'Elliptical',
  'Rower',
  'FTMS',
  'Kettler',
  'Reebok',
  'Polar',
  'Garmin',
];

const CARDIO_FILTERS: Array<{ services?: Array<number | string>; namePrefix?: string }> = [
  { services: [FTMS_SERVICE] },
  { services: [RSC_SERVICE] },
  { services: [CSC_SERVICE] },
  { services: [CPS_SERVICE] },
  { services: [HRS_SERVICE] },
  ...CARDIO_NAME_PREFIXES.map((namePrefix) => ({ namePrefix })),
];

const LAST_MACHINE_STORAGE_KEY = 'kinetik_last_cardio_machine_name';
const LAST_MACHINE_ID_STORAGE_KEY = 'kinetik_last_cardio_machine_id';
const SAVED_DEVICES_STORAGE_KEY = 'kinetik_saved_cardio_devices_v1';
const AUTO_CONNECT_PREF_KEY = 'kinetik_cardio_autoconnect_v1';

const CARDIO_SERVICE_UUID_STRINGS = new Set(
  CARDIO_OPTIONAL_SERVICES.map((u) => normalizeBleUuid(u))
);

export function isLikelyCardioScanResult(result: ScanResult): boolean {
  const uuids = (result.uuids || []).map((u) => normalizeBleUuid(u));
  if (uuids.some((u) => CARDIO_SERVICE_UUID_STRINGS.has(u))) return true;
  const name = (result.device?.name || result.localName || '').toLowerCase();
  if (!name) return false;
  return CARDIO_NAME_PREFIXES.some((prefix) => name.includes(prefix.toLowerCase()));
}

export function getLastCardioMachineName(): string | null {
  try {
    return window.localStorage.getItem(LAST_MACHINE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getLastCardioMachineId(): string | null {
  try {
    return window.localStorage.getItem(LAST_MACHINE_ID_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getCardioAutoConnectEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(AUTO_CONNECT_PREF_KEY);
    if (raw === null) return true; // auto-connect saved devices by default
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function setCardioAutoConnectEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(AUTO_CONNECT_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

export function loadSavedCardioDevices(): SavedCardioDevice[] {
  try {
    const raw = window.localStorage.getItem(SAVED_DEVICES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedCardioDevice[];
      if (Array.isArray(parsed)) {
        return parsed.filter((d) => d && typeof d.id === 'string' && typeof d.name === 'string');
      }
    }
    // Migrate legacy single last device
    const legacyId = getLastCardioMachineId();
    const legacyName = getLastCardioMachineName();
    if (legacyName || legacyId) {
      const kind = guessKindFromName(legacyName || '');
      const migrated: SavedCardioDevice = {
        id: legacyId || `web:${legacyName}`,
        name: legacyName || 'Machine cardio',
        machineKind: kind,
        machineLabel: MACHINE_KIND_META[kind].label,
        autoConnect: true,
        lastConnectedAt: new Date().toISOString(),
      };
      window.localStorage.setItem(SAVED_DEVICES_STORAGE_KEY, JSON.stringify([migrated]));
      return [migrated];
    }
    return [];
  } catch {
    return [];
  }
}

function writeSavedCardioDevices(devices: SavedCardioDevice[]): void {
  try {
    window.localStorage.setItem(SAVED_DEVICES_STORAGE_KEY, JSON.stringify(devices));
  } catch {
    // ignore storage errors
  }
}

export function upsertSavedCardioDevice(entry: {
  id: string;
  name: string;
  machineKind?: FitnessMachineKind;
  machineLabel?: string;
  autoConnect?: boolean;
}): SavedCardioDevice[] {
  const existing = loadSavedCardioDevices();
  const prev = existing.find((d) => d.id === entry.id || d.name === entry.name);
  const kind = entry.machineKind || prev?.machineKind || guessKindFromName(entry.name);
  const label = entry.machineLabel || prev?.machineLabel || MACHINE_KIND_META[kind].label;
  const nextEntry: SavedCardioDevice = {
    id: entry.id,
    name: entry.name,
    machineKind: kind,
    machineLabel: label,
    autoConnect: entry.autoConnect ?? prev?.autoConnect ?? true,
    lastConnectedAt: new Date().toISOString(),
  };
  const nextList = [
    nextEntry,
    ...existing.filter((d) => d.id !== entry.id && d.name !== entry.name),
  ];
  writeSavedCardioDevices(nextList);
  saveLastCardioMachineName(entry.name, entry.id);
  return nextList;
}

export function setSavedCardioDeviceAutoConnect(
  deviceId: string,
  autoConnect: boolean
): SavedCardioDevice[] {
  const nextList = loadSavedCardioDevices().map((d) =>
    d.id === deviceId ? { ...d, autoConnect } : d
  );
  writeSavedCardioDevices(nextList);
  return nextList;
}

export function removeSavedCardioDevice(deviceId: string): SavedCardioDevice[] {
  const nextList = loadSavedCardioDevices().filter((d) => d.id !== deviceId);
  writeSavedCardioDevices(nextList);
  if (getLastCardioMachineId() === deviceId) {
    try {
      window.localStorage.removeItem(LAST_MACHINE_ID_STORAGE_KEY);
      window.localStorage.removeItem(LAST_MACHINE_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  return nextList;
}

function saveLastCardioMachineName(name: string, deviceId?: string): void {
  try {
    window.localStorage.setItem(LAST_MACHINE_STORAGE_KEY, name);
    if (deviceId) {
      window.localStorage.setItem(LAST_MACHINE_ID_STORAGE_KEY, deviceId);
    }
  } catch {
    // ignore storage errors
  }
}

const MACHINE_KIND_META: Record<
  FitnessMachineKind,
  { label: string; activity: CardioActivity }
> = {
  treadmill: { label: 'Tapis roulant', activity: 'Course à pied' },
  bike: { label: 'Vélo stationnaire', activity: 'Vélo' },
  rower: { label: 'Rameur', activity: 'Rameur' },
  elliptical: { label: 'Elliptique', activity: 'Elliptique' },
  stepper: { label: 'Stepper / Escalier', activity: 'Escalier cardio' },
  'heart-rate': { label: 'Capteur cardiaque', activity: 'Course à pied' },
  generic: { label: 'Machine cardio', activity: 'Course à pied' },
};

function guessKindFromName(name: string): FitnessMachineKind {
  const lower = name.toLowerCase();
  if (/(treadmill|tapis|run|sole|horizon|nordictrack|proform)/.test(lower)) return 'treadmill';
  if (
    /(bike|cycle|velo|vélo|schwinn|peloton|kickr|tacx|wattbike|keiser|ic4|ic8|c6|echelon|stages)/.test(
      lower
    )
  )
    return 'bike';
  if (/(row|rameur|concept2|pm5|waterrower)/.test(lower)) return 'rower';
  if (/(ellip|cross|ascend)/.test(lower)) return 'elliptical';
  if (/(step|stair|climb)/.test(lower)) return 'stepper';
  if (/(polar|h10|h9|garmin|hr|heart)/.test(lower)) return 'heart-rate';
  return 'generic';
}

function isLikelyCardioDeviceName(name?: string): boolean {
  if (!name) return false;
  const lower = name.toLowerCase();
  return CARDIO_NAME_PREFIXES.some((p) => lower.startsWith(p.toLowerCase()));
}

function readUint24LE(view: DataView, offset: number): number {
  return (
    view.getUint8(offset) |
    (view.getUint8(offset + 1) << 8) |
    (view.getUint8(offset + 2) << 16)
  );
}

/** Exact Bluetooth SIG FTMS Treadmill Data (0x2ACD) bitfield layout */
function parseTreadmillData(view: DataView, deviceName: string): CardioMachineReading | null {
  if (view.byteLength < 2) return null;
  const flags = view.getUint16(0, true);
  let offset = 2;

  let speedKmh: number | undefined;
  let distanceKm: number | undefined;
  let inclinePct: number | undefined;
  let calories: number | undefined;
  let heartRateBpm: number | undefined;
  let met: number | undefined;
  let elapsedSec: number | undefined;
  let powerWatts: number | undefined;

  if ((flags & 0x0001) === 0 && view.byteLength >= offset + 2) {
    speedKmh = Number((view.getUint16(offset, true) * 0.01).toFixed(1));
    offset += 2;
  }
  if (flags & 0x0002) offset += 2; // Average Speed
  if ((flags & 0x0004) && view.byteLength >= offset + 3) {
    distanceKm = Number((readUint24LE(view, offset) / 1000).toFixed(2));
    offset += 3;
  }
  if ((flags & 0x0008) && view.byteLength >= offset + 4) {
    inclinePct = Number((view.getInt16(offset, true) * 0.1).toFixed(1));
    offset += 4; // Inclination (2) + Ramp Angle (2)
  }
  if (flags & 0x0010) offset += 4; // Elevation Gain (pos+neg)
  if (flags & 0x0020) offset += 1; // Instantaneous Pace
  if (flags & 0x0040) offset += 1; // Average Pace
  if ((flags & 0x0080) && view.byteLength >= offset + 5) {
    const kcal = view.getUint16(offset, true);
    if (kcal < 0xffff) calories = kcal;
    offset += 5; // Total (2) + Per Hour (2) + Per Min (1)
  }
  if ((flags & 0x0100) && view.byteLength >= offset + 1) {
    const hr = view.getUint8(offset);
    if (hr > 20 && hr < 250) heartRateBpm = hr;
    offset += 1;
  }
  if ((flags & 0x0200) && view.byteLength >= offset + 1) {
    const rawMet = view.getUint8(offset);
    if (rawMet > 0 && rawMet < 250) met = Number((rawMet * 0.1).toFixed(1));
    offset += 1;
  }
  if ((flags & 0x0400) && view.byteLength >= offset + 2) {
    elapsedSec = view.getUint16(offset, true);
    offset += 2;
  }
  if (flags & 0x0800) offset += 2; // Remaining Time
  if ((flags & 0x1000) && view.byteLength >= offset + 4) {
    // Force on Belt (2) + Power Output (2)
    const watts = view.getInt16(offset + 2, true);
    if (watts >= 0 && watts < 3000) powerWatts = watts;
    offset += 4;
  }

  return {
    machineKind: 'treadmill',
    machineLabel: MACHINE_KIND_META.treadmill.label,
    suggestedActivity:
      inclinePct !== undefined && inclinePct >= 3 ? 'Tapis incliné' : 'Course à pied',
    deviceName,
    speedKmh,
    distanceKm,
    inclinePct,
    calories,
    heartRateBpm,
    met,
    elapsedSec,
    powerWatts,
    timestamp: Date.now(),
  };
}

/** FTMS Indoor Bike Data (0x2AD2) */
function parseIndoorBikeData(view: DataView, deviceName: string): CardioMachineReading | null {
  if (view.byteLength < 2) return null;
  const flags = view.getUint16(0, true);
  let offset = 2;

  let speedKmh: number | undefined;
  let cadenceRpm: number | undefined;
  let distanceKm: number | undefined;
  let resistanceLevel: number | undefined;
  let powerWatts: number | undefined;
  let calories: number | undefined;
  let heartRateBpm: number | undefined;
  let met: number | undefined;
  let elapsedSec: number | undefined;

  if ((flags & 0x0001) === 0 && view.byteLength >= offset + 2) {
    speedKmh = Number((view.getUint16(offset, true) * 0.01).toFixed(1));
    offset += 2;
  }
  if (flags & 0x0002) offset += 2; // Average Speed
  if ((flags & 0x0004) && view.byteLength >= offset + 2) {
    cadenceRpm = Math.round(view.getUint16(offset, true) * 0.5);
    offset += 2;
  }
  if (flags & 0x0008) offset += 2; // Average Cadence
  if ((flags & 0x0010) && view.byteLength >= offset + 3) {
    distanceKm = Number((readUint24LE(view, offset) / 1000).toFixed(2));
    offset += 3;
  }
  if ((flags & 0x0020) && view.byteLength >= offset + 2) {
    const res = view.getInt16(offset, true);
    if (res > 0) resistanceLevel = res;
    offset += 2;
  }
  if ((flags & 0x0040) && view.byteLength >= offset + 2) {
    const watts = view.getInt16(offset, true);
    if (watts >= 0) powerWatts = watts;
    offset += 2;
  }
  if (flags & 0x0080) offset += 2; // Average Power
  if ((flags & 0x0100) && view.byteLength >= offset + 5) {
    const kcal = view.getUint16(offset, true);
    if (kcal < 0xffff) calories = kcal;
    offset += 5;
  }
  if ((flags & 0x0200) && view.byteLength >= offset + 1) {
    const hr = view.getUint8(offset);
    if (hr > 20 && hr < 250) heartRateBpm = hr;
    offset += 1;
  }
  if ((flags & 0x0400) && view.byteLength >= offset + 1) {
    const rawMet = view.getUint8(offset);
    if (rawMet > 0 && rawMet < 250) met = Number((rawMet * 0.1).toFixed(1));
    offset += 1;
  }
  if ((flags & 0x0800) && view.byteLength >= offset + 2) {
    elapsedSec = view.getUint16(offset, true);
    offset += 2;
  }

  return {
    machineKind: 'bike',
    machineLabel: MACHINE_KIND_META.bike.label,
    suggestedActivity: 'Vélo',
    deviceName,
    speedKmh,
    cadenceRpm,
    distanceKm,
    resistanceLevel,
    powerWatts,
    calories,
    heartRateBpm,
    met,
    elapsedSec,
    timestamp: Date.now(),
  };
}

/** FTMS Cross Trainer / Elliptical Data (0x2ACE) */
function parseCrossTrainerData(view: DataView, deviceName: string): CardioMachineReading | null {
  if (view.byteLength < 3) return null;
  const flags =
    view.getUint8(0) | (view.getUint8(1) << 8) | (view.getUint8(2) << 16);
  let offset = 3;

  let speedKmh: number | undefined;
  let distanceKm: number | undefined;
  let cadenceRpm: number | undefined;
  let inclinePct: number | undefined;
  let resistanceLevel: number | undefined;
  let powerWatts: number | undefined;
  let calories: number | undefined;
  let heartRateBpm: number | undefined;
  let met: number | undefined;
  let elapsedSec: number | undefined;

  if ((flags & 0x000001) === 0 && view.byteLength >= offset + 2) {
    speedKmh = Number((view.getUint16(offset, true) * 0.01).toFixed(1));
    offset += 2;
  }
  if (flags & 0x000002) offset += 2; // Avg Speed
  if ((flags & 0x000004) && view.byteLength >= offset + 3) {
    distanceKm = Number((readUint24LE(view, offset) / 1000).toFixed(2));
    offset += 3;
  }
  if ((flags & 0x000008) && view.byteLength >= offset + 4) {
    const spm = view.getUint16(offset, true);
    if (spm > 0 && spm < 300) cadenceRpm = spm;
    offset += 4;
  }
  if (flags & 0x000010) offset += 2; // Stride Count
  if (flags & 0x000020) offset += 4; // Elevation Gain
  if ((flags & 0x000040) && view.byteLength >= offset + 4) {
    inclinePct = Number((view.getInt16(offset, true) * 0.1).toFixed(1));
    offset += 4;
  }
  if ((flags & 0x000080) && view.byteLength >= offset + 2) {
    const res = view.getInt16(offset, true);
    if (res > 0) resistanceLevel = res;
    offset += 2;
  }
  if ((flags & 0x000100) && view.byteLength >= offset + 2) {
    const watts = view.getInt16(offset, true);
    if (watts >= 0) powerWatts = watts;
    offset += 2;
  }
  if (flags & 0x000200) offset += 2; // Avg Power
  if ((flags & 0x000400) && view.byteLength >= offset + 5) {
    const kcal = view.getUint16(offset, true);
    if (kcal < 0xffff) calories = kcal;
    offset += 5;
  }
  if ((flags & 0x000800) && view.byteLength >= offset + 1) {
    const hr = view.getUint8(offset);
    if (hr > 20 && hr < 250) heartRateBpm = hr;
    offset += 1;
  }
  if ((flags & 0x001000) && view.byteLength >= offset + 1) {
    const rawMet = view.getUint8(offset);
    if (rawMet > 0 && rawMet < 250) met = Number((rawMet * 0.1).toFixed(1));
    offset += 1;
  }
  if ((flags & 0x002000) && view.byteLength >= offset + 2) {
    elapsedSec = view.getUint16(offset, true);
    offset += 2;
  }

  return {
    machineKind: 'elliptical',
    machineLabel: MACHINE_KIND_META.elliptical.label,
    suggestedActivity: 'Elliptique',
    deviceName,
    speedKmh,
    distanceKm,
    cadenceRpm,
    inclinePct,
    resistanceLevel,
    powerWatts,
    calories,
    heartRateBpm,
    met,
    elapsedSec,
    timestamp: Date.now(),
  };
}

/** FTMS Rower Data (0x2AD1) */
function parseRowerData(view: DataView, deviceName: string): CardioMachineReading | null {
  if (view.byteLength < 2) return null;
  const flags = view.getUint16(0, true);
  let offset = 2;

  let cadenceRpm: number | undefined;
  let distanceKm: number | undefined;
  let powerWatts: number | undefined;
  let resistanceLevel: number | undefined;
  let calories: number | undefined;
  let heartRateBpm: number | undefined;
  let met: number | undefined;
  let elapsedSec: number | undefined;

  if ((flags & 0x0001) === 0 && view.byteLength >= offset + 3) {
    cadenceRpm = Math.round(view.getUint8(offset) * 0.5); // Stroke Rate (0.5/min)
    offset += 3; // Stroke Rate (1) + Stroke Count (2)
  }
  if (flags & 0x0002) offset += 1; // Avg Stroke Rate
  if ((flags & 0x0004) && view.byteLength >= offset + 3) {
    distanceKm = Number((readUint24LE(view, offset) / 1000).toFixed(2));
    offset += 3;
  }
  if (flags & 0x0008) offset += 2; // Instantaneous Pace
  if (flags & 0x0010) offset += 2; // Average Pace
  if ((flags & 0x0020) && view.byteLength >= offset + 2) {
    const watts = view.getInt16(offset, true);
    if (watts >= 0) powerWatts = watts;
    offset += 2;
  }
  if (flags & 0x0040) offset += 2; // Avg Power
  if ((flags & 0x0080) && view.byteLength >= offset + 2) {
    const res = view.getInt16(offset, true);
    if (res > 0) resistanceLevel = res;
    offset += 2;
  }
  if ((flags & 0x0100) && view.byteLength >= offset + 5) {
    const kcal = view.getUint16(offset, true);
    if (kcal < 0xffff) calories = kcal;
    offset += 5;
  }
  if ((flags & 0x0200) && view.byteLength >= offset + 1) {
    const hr = view.getUint8(offset);
    if (hr > 20 && hr < 250) heartRateBpm = hr;
    offset += 1;
  }
  if ((flags & 0x0400) && view.byteLength >= offset + 1) {
    const rawMet = view.getUint8(offset);
    if (rawMet > 0 && rawMet < 250) met = Number((rawMet * 0.1).toFixed(1));
    offset += 1;
  }
  if ((flags & 0x0800) && view.byteLength >= offset + 2) {
    elapsedSec = view.getUint16(offset, true);
    offset += 2;
  }

  return {
    machineKind: 'rower',
    machineLabel: MACHINE_KIND_META.rower.label,
    suggestedActivity: 'Rameur',
    deviceName,
    cadenceRpm,
    distanceKm,
    powerWatts,
    resistanceLevel,
    calories,
    heartRateBpm,
    met,
    elapsedSec,
    timestamp: Date.now(),
  };
}

/** FTMS Step Climber (0x2ACF) & Stair Climber (0x2AD0) */
function parseStepperData(
  view: DataView,
  deviceName: string,
  isStairClimber: boolean
): CardioMachineReading | null {
  if (view.byteLength < 2) return null;
  const flags = view.getUint16(0, true);
  let offset = 2;

  let cadenceRpm: number | undefined;
  let calories: number | undefined;
  let heartRateBpm: number | undefined;
  let met: number | undefined;
  let elapsedSec: number | undefined;

  if (isStairClimber) {
    if ((flags & 0x0001) === 0) offset += 2; // Floors
    if ((flags & 0x0002) && view.byteLength >= offset + 2) {
      cadenceRpm = view.getUint16(offset, true);
      offset += 2;
    }
    if (flags & 0x0004) offset += 2; // Avg Step Rate
    if (flags & 0x0008) offset += 2; // Positive Elevation Gain
    if (flags & 0x0010) offset += 2; // Stride Count
    if ((flags & 0x0020) && view.byteLength >= offset + 5) {
      const kcal = view.getUint16(offset, true);
      if (kcal < 0xffff) calories = kcal;
      offset += 5;
    }
    if ((flags & 0x0040) && view.byteLength >= offset + 1) {
      const hr = view.getUint8(offset);
      if (hr > 20 && hr < 250) heartRateBpm = hr;
      offset += 1;
    }
    if ((flags & 0x0080) && view.byteLength >= offset + 1) {
      const rawMet = view.getUint8(offset);
      if (rawMet > 0 && rawMet < 250) met = Number((rawMet * 0.1).toFixed(1));
      offset += 1;
    }
    if ((flags & 0x0100) && view.byteLength >= offset + 2) {
      elapsedSec = view.getUint16(offset, true);
    }
  } else {
    if ((flags & 0x0001) === 0) offset += 4; // Floors (2) + Step Count (2)
    if ((flags & 0x0002) && view.byteLength >= offset + 2) {
      cadenceRpm = view.getUint16(offset, true);
      offset += 2;
    }
    if (flags & 0x0004) offset += 2; // Avg Step Rate
    if (flags & 0x0008) offset += 2; // Positive Elevation Gain
    if ((flags & 0x0010) && view.byteLength >= offset + 5) {
      const kcal = view.getUint16(offset, true);
      if (kcal < 0xffff) calories = kcal;
      offset += 5;
    }
    if ((flags & 0x0020) && view.byteLength >= offset + 1) {
      const hr = view.getUint8(offset);
      if (hr > 20 && hr < 250) heartRateBpm = hr;
      offset += 1;
    }
    if ((flags & 0x0040) && view.byteLength >= offset + 1) {
      const rawMet = view.getUint8(offset);
      if (rawMet > 0 && rawMet < 250) met = Number((rawMet * 0.1).toFixed(1));
      offset += 1;
    }
    if ((flags & 0x0080) && view.byteLength >= offset + 2) {
      elapsedSec = view.getUint16(offset, true);
    }
  }

  return {
    machineKind: 'stepper',
    machineLabel: MACHINE_KIND_META.stepper.label,
    suggestedActivity: 'Escalier cardio',
    deviceName,
    cadenceRpm,
    calories,
    heartRateBpm,
    met,
    elapsedSec,
    timestamp: Date.now(),
  };
}

/** Heart Rate Measurement (0x2A37) — includes optional Energy Expended (kJ -> kcal) */
function parseHeartRate2A37(view: DataView, deviceName: string): CardioMachineReading | null {
  if (view.byteLength < 2) return null;
  const flags = view.getUint8(0);
  const is16Bit = (flags & 0x01) !== 0;
  let offset = 1;
  if (is16Bit && view.byteLength < 3) return null;
  const hr = is16Bit ? view.getUint16(offset, true) : view.getUint8(offset);
  offset += is16Bit ? 2 : 1;
  if (hr < 25 || hr > 250) return null;

  let calories: number | undefined;
  const hasEnergyExpended = (flags & 0x08) !== 0;
  if (hasEnergyExpended && view.byteLength >= offset + 2) {
    const energyKj = view.getUint16(offset, true);
    if (energyKj > 0 && energyKj < 0xffff) {
      calories = Math.round(energyKj / 4.184);
    }
  }

  const kind = guessKindFromName(deviceName);
  const meta = MACHINE_KIND_META[kind];
  return {
    machineKind: kind === 'generic' ? 'heart-rate' : kind,
    machineLabel: kind === 'generic' ? MACHINE_KIND_META['heart-rate'].label : meta.label,
    suggestedActivity: meta.activity,
    deviceName,
    heartRateBpm: hr,
    calories,
    timestamp: Date.now(),
  };
}

/** Running Speed & Cadence Measurement (0x2A53) */
function parseRsc2A53(view: DataView, deviceName: string): CardioMachineReading | null {
  if (view.byteLength < 4) return null;
  const flags = view.getUint8(0);
  const speedMs = view.getUint16(1, true) / 256;
  const cadenceRpm = view.getUint8(3);
  let offset = 4;
  if (flags & 0x01) offset += 2; // Stride length
  let distanceKm: number | undefined;
  if ((flags & 0x02) && view.byteLength >= offset + 4) {
    distanceKm = Number((view.getUint32(offset, true) / 10000).toFixed(2));
  }
  return {
    machineKind: 'treadmill',
    machineLabel: MACHINE_KIND_META.treadmill.label,
    suggestedActivity: 'Course à pied',
    deviceName,
    speedKmh: Number((speedMs * 3.6).toFixed(1)),
    cadenceRpm,
    distanceKm,
    timestamp: Date.now(),
  };
}

/** Cycling Power Measurement (0x2A63) */
function parseCyclingPower2A63(view: DataView, deviceName: string): CardioMachineReading | null {
  if (view.byteLength < 4) return null;
  const watts = view.getInt16(2, true);
  return {
    machineKind: 'bike',
    machineLabel: MACHINE_KIND_META.bike.label,
    suggestedActivity: 'Vélo',
    deviceName,
    powerWatts: watts >= 0 ? watts : undefined,
    timestamp: Date.now(),
  };
}

/** FTMS Machine Status (0x2ADA) — detects Start, Pause, Stop, Safety Stop, Reset pressed on the machine */
function parseMachineStatus2ADA(
  view: DataView,
  deviceName: string,
  fallbackKind: FitnessMachineKind
): CardioMachineReading | null {
  if (view.byteLength < 1) return null;
  const opcode = view.getUint8(0);
  const param = view.byteLength >= 2 ? view.getUint8(1) : undefined;
  const meta = MACHINE_KIND_META[fallbackKind];

  let machineEvent: CardioMachineEvent | undefined;
  let machineState: CardioMachineRunState | undefined;

  switch (opcode) {
    case 0x01: // Reset
      machineEvent = 'reset';
      machineState = 'idle';
      break;
    case 0x02: // Fitness Machine Stopped or Paused by the User
      if (param === 0x02) {
        machineEvent = 'pause';
        machineState = 'paused';
      } else {
        machineEvent = 'stop';
        machineState = 'stopped';
      }
      break;
    case 0x03: // Fitness Machine Stopped by Safety Key
      machineEvent = 'stop';
      machineState = 'stopped';
      break;
    case 0x04: // Fitness Machine Started or Resumed by the User
      machineEvent = 'start';
      machineState = 'active';
      break;
    default:
      return null;
  }

  return {
    machineKind: fallbackKind,
    machineLabel: meta.label,
    suggestedActivity: meta.activity,
    deviceName,
    machineEvent,
    machineState,
    isStatusEvent: true,
    timestamp: Date.now(),
  };
}

/** FTMS Training Status (0x2AD3) — reports current workout state from the machine console */
function parseTrainingStatus2AD3(
  view: DataView,
  deviceName: string,
  fallbackKind: FitnessMachineKind
): CardioMachineReading | null {
  if (view.byteLength < 2) return null;
  const status = view.getUint8(1);
  const meta = MACHINE_KIND_META[fallbackKind];

  let machineEvent: CardioMachineEvent | undefined;
  let machineState: CardioMachineRunState | undefined;

  if (status === 0x01) {
    // Idle
    machineEvent = 'stop';
    machineState = 'idle';
  } else if (status === 0x0d) {
    // Pre-Workout
    machineState = 'idle';
  } else if (status === 0x0e) {
    // Post-Workout
    machineEvent = 'stop';
    machineState = 'stopped';
  } else if (
    (status >= 0x02 && status <= 0x0c) ||
    status === 0x0f
  ) {
    // Warming Up .. Cool Down, or Manual Mode / Quick Start
    machineEvent = 'start';
    machineState = 'active';
  } else {
    return null;
  }

  return {
    machineKind: fallbackKind,
    machineLabel: meta.label,
    suggestedActivity: meta.activity,
    deviceName,
    machineEvent,
    machineState,
    isStatusEvent: true,
    timestamp: Date.now(),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isDisconnectErr(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('gatt server is disconnected') ||
    msg.includes('disconnected') ||
    msg.includes('networkerror') ||
    msg.includes('connection attempt failed') ||
    msg.includes('cannot retrieve services')
  );
}

type BtChar = {
  uuid: string;
  properties: { notify: boolean; indicate: boolean };
  startNotifications: () => Promise<unknown>;
  addEventListener: (
    event: 'characteristicvaluechanged',
    handler: (ev: Event & { target: { value: DataView } }) => void
  ) => void;
};

type BtService = {
  uuid: string;
  getCharacteristics: () => Promise<BtChar[]>;
};

type BtServer = {
  connected: boolean;
  getPrimaryServices: () => Promise<BtService[]>;
  getPrimaryService: (svc: number | string) => Promise<BtService>;
};

type BtDevice = {
  id?: string;
  name?: string;
  addEventListener?: (event: 'gattserverdisconnected', handler: () => void) => void;
  removeEventListener?: (event: 'gattserverdisconnected', handler: () => void) => void;
  gatt?: {
    connected: boolean;
    connect: () => Promise<BtServer>;
    disconnect: () => void;
  };
};

type BtNav = Navigator & {
  bluetooth: {
    requestDevice: (opts: {
      filters: Array<{ services?: Array<number | string>; namePrefix?: string }>;
      optionalServices: Array<number | string>;
    }) => Promise<BtDevice>;
    getDevices?: () => Promise<BtDevice[]>;
  };
};

async function attachToCardioDevice(
  device: BtDevice,
  onReading: (reading: CardioMachineReading) => void,
  onStatus: (status: CardioBluetoothStatus) => void,
  options?: { silentFail?: boolean }
): Promise<CardioBluetoothHandle> {
  const deviceName = device.name || 'Machine cardio';
  const deviceId = device.id || `web:${deviceName}`;

  let manualDisconnect = false;
  let connectingInProgress = true;
  let reconnectTimer: number | null = null;
  let reconnectAttempt = 0;
  let activeKind: FitnessMachineKind = guessKindFromName(deviceName);
  let activeMachineLabel = MACHINE_KIND_META[activeKind].label;

  const clearReconnectTimer = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const connectAndSubscribe = async (isReconnect: boolean): Promise<boolean> => {
    if (!device.gatt || manualDisconnect) return false;
    connectingInProgress = true;

    let services: BtService[] = [];
    const maxAttempts = isReconnect || options?.silentFail ? 1 : 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (manualDisconnect) {
        connectingInProgress = false;
        return false;
      }
      try {
        if (!options?.silentFail || isReconnect) {
          onStatus({
            supported: true,
            state: isReconnect ? 'reconnecting' : 'connected',
            deviceId,
            deviceName,
            machineKind: activeKind,
            machineLabel: activeMachineLabel,
            reconnectAttempt: isReconnect ? reconnectAttempt : undefined,
            message: isReconnect
              ? `Connexion interrompue — reconnexion auto à ${deviceName} (#${reconnectAttempt})…`
              : attempt === 1
              ? `Connexion à ${deviceName}…`
              : `Reconnexion à ${deviceName} (${attempt}/${maxAttempts})…`,
          });
        }

        const server = await device.gatt.connect();
        await sleep(350);
        if (!device.gatt.connected || !server.connected) {
          throw new Error('GATT Server is disconnected');
        }

        try {
          services = await server.getPrimaryServices();
        } catch (err) {
          if (!server.connected || isDisconnectErr(err)) throw err;
          const found: BtService[] = [];
          for (const uuid of CARDIO_OPTIONAL_SERVICES) {
            try {
              found.push(await server.getPrimaryService(uuid));
            } catch {
              // service absent on this machine
            }
          }
          services = found;
        }
        break;
      } catch (err) {
        if (!isReconnect && attempt < maxAttempts && isDisconnectErr(err)) {
          await sleep(600);
          continue;
        }
        connectingInProgress = false;
        throw err;
      }
    }

    let subscribed = 0;
    let detectedKind: FitnessMachineKind = guessKindFromName(deviceName);

    for (const svc of services) {
      if (!device.gatt?.connected || manualDisconnect) break;
      const svcLower = svc.uuid.toLowerCase();
      if (
        svcLower.startsWith('00001800') ||
        svcLower.startsWith('00001801') ||
        svcLower.startsWith('0000180a') ||
        svcLower.startsWith('0000180f')
      ) {
        continue;
      }

      try {
        const chars = await svc.getCharacteristics();
        for (const char of chars) {
          const uuid = char.uuid.toLowerCase();
          if (!(char.properties.notify || char.properties.indicate)) continue;

          const isCardioChar =
            uuid.includes('2acd') ||
            uuid.includes('2ad2') ||
            uuid.includes('2ace') ||
            uuid.includes('2ad1') ||
            uuid.includes('2acf') ||
            uuid.includes('2ad0') ||
            uuid.includes('2ada') ||
            uuid.includes('2ad3') ||
            uuid.includes('2a37') ||
            uuid.includes('2a53') ||
            uuid.includes('2a63') ||
            uuid.includes('2a5b');

          if (!isCardioChar) continue;

          if (uuid.includes('2acd')) detectedKind = 'treadmill';
          else if (uuid.includes('2ad2') || uuid.includes('2a63') || uuid.includes('2a5b'))
            detectedKind = 'bike';
          else if (uuid.includes('2ace')) detectedKind = 'elliptical';
          else if (uuid.includes('2ad1')) detectedKind = 'rower';
          else if (uuid.includes('2acf') || uuid.includes('2ad0')) detectedKind = 'stepper';
          else if (uuid.includes('2a37') && detectedKind === 'generic') detectedKind = 'heart-rate';

          try {
            await char.startNotifications();
            subscribed++;
            char.addEventListener('characteristicvaluechanged', (ev) => {
              const value = ev.target.value;
              if (!value) return;
              const reading = parseCardioCharacteristicValue(
                uuid,
                value,
                deviceName,
                activeKind
              );
              if (reading) onReading({ ...reading, deviceId });
            });
          } catch {
            // ignore characteristic refusing notifications
          }
        }
      } catch {
        // ignore inaccessible service
      }
    }

    connectingInProgress = false;
    reconnectAttempt = 0;
    activeKind = detectedKind;
    activeMachineLabel = MACHINE_KIND_META[detectedKind].label;
    upsertSavedCardioDevice({
      id: deviceId,
      name: deviceName,
      machineKind: activeKind,
      machineLabel: activeMachineLabel,
    });

    onStatus({
      supported: true,
      state: 'reading',
      deviceId,
      deviceName,
      machineKind: activeKind,
      machineLabel: activeMachineLabel,
      lastSyncAt: Date.now(),
      message:
        subscribed > 0
          ? `Synchronisée en direct avec ${deviceName} (${activeMachineLabel}).`
          : `Connectée à ${deviceName}, mais aucun flux cardio compatible (FTMS / RSC / FC) n’a été détecté.`,
    });

    return subscribed > 0;
  };

  const scheduleReconnect = () => {
    if (manualDisconnect || connectingInProgress) return;
    clearReconnectTimer();
    reconnectAttempt += 1;
    const delayMs = Math.min(10000, 1000 * Math.pow(1.6, Math.min(reconnectAttempt - 1, 4)));

    onStatus({
      supported: true,
      state: 'reconnecting',
      deviceId,
      deviceName,
      machineKind: activeKind,
      machineLabel: activeMachineLabel,
      reconnectAttempt,
      message: `Signal perdu — reconnexion automatique à ${deviceName} dans ${Math.round(delayMs / 1000)} s…`,
    });

    reconnectTimer = window.setTimeout(async () => {
      if (manualDisconnect) return;
      try {
        await connectAndSubscribe(true);
      } catch {
        scheduleReconnect();
      }
    }, delayMs);
  };

  const handleDisconnected = () => {
    if (manualDisconnect || connectingInProgress) return;
    scheduleReconnect();
  };

  device.addEventListener?.('gattserverdisconnected', handleDisconnected);

  try {
    await connectAndSubscribe(false);
  } catch (err) {
    device.removeEventListener?.('gattserverdisconnected', handleDisconnected);
    throw err;
  }

  return {
    deviceId,
    deviceName,
    disconnect: () => {
      manualDisconnect = true;
      clearReconnectTimer();
      device.removeEventListener?.('gattserverdisconnected', handleDisconnected);
      try {
        if (device.gatt?.connected) device.gatt.disconnect();
      } catch {
        // ignore
      }
    },
  };
}

export async function connectCardioMachineBluetooth(
  onReading: (reading: CardioMachineReading) => void,
  onStatus: (status: CardioBluetoothStatus) => void
): Promise<CardioBluetoothHandle | null> {
  if (!isWebBluetoothSupported()) {
    onStatus({
      supported: false,
      state: 'error',
      message:
        'Web Bluetooth n’est pas disponible dans ce navigateur. Utilisez Chrome/Edge en HTTPS ou l’application Android (APK).',
    });
    return null;
  }

  if (!isBluetoothAllowedByPolicy()) {
    onStatus({
      supported: true,
      blockedByPolicy: true,
      state: 'error',
      message:
        'Le Bluetooth est bloqué par la fenêtre d’aperçu actuelle. Ouvrez Kinetik dans Chrome (ou via l’application installée / APK Android) pour connecter votre machine cardio.',
    });
    return null;
  }

  const bt = (navigator as BtNav).bluetooth;

  try {
    onStatus({
      supported: true,
      state: 'scanning',
      message: 'Recherche de machines cardio (vélo, tapis, rameur, elliptique)…',
    });

    const device = await bt.requestDevice({
      filters: CARDIO_FILTERS,
      optionalServices: CARDIO_OPTIONAL_SERVICES,
    });

    if (!device.gatt) {
      throw new Error('Cet appareil ne prend pas en charge GATT.');
    }

    return await attachToCardioDevice(device, onReading, onStatus);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Connexion annulée.';
    const lower = msg.toLowerCase();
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
          'Le Bluetooth est bloqué par la fenêtre d’aperçu actuelle. Ouvrez Kinetik dans Chrome (ou via l’application installée / APK Android) pour connecter votre machine cardio.',
      });
      return null;
    }

    if (isDisconnectErr(err)) {
      onStatus({
        supported: true,
        state: 'error',
        message:
          'La machine cardio s’est déconnectée avant la lecture des données. Vérifiez que la console est allumée et réessayez.',
      });
      return null;
    }

    onStatus({
      supported: true,
      state: isCancelled ? 'idle' : 'error',
      message: isCancelled
        ? 'Aucune machine cardio sélectionnée. Vérifiez qu’elle est allumée puis réessayez.'
        : `Erreur Bluetooth : ${msg}`,
    });
    return null;
  }
}

function parseCardioCharacteristicValue(
  uuidLower: string,
  value: DataView,
  deviceName: string,
  fallbackKind: FitnessMachineKind = 'generic'
): CardioMachineReading | null {
  if (uuidLower.includes('2acd')) return parseTreadmillData(value, deviceName);
  if (uuidLower.includes('2ad2')) return parseIndoorBikeData(value, deviceName);
  if (uuidLower.includes('2ace')) return parseCrossTrainerData(value, deviceName);
  if (uuidLower.includes('2ad1')) return parseRowerData(value, deviceName);
  if (uuidLower.includes('2acf')) return parseStepperData(value, deviceName, false);
  if (uuidLower.includes('2ad0')) return parseStepperData(value, deviceName, true);
  if (uuidLower.includes('2ada')) return parseMachineStatus2ADA(value, deviceName, fallbackKind);
  if (uuidLower.includes('2ad3')) return parseTrainingStatus2AD3(value, deviceName, fallbackKind);
  if (uuidLower.includes('2a37')) return parseHeartRate2A37(value, deviceName);
  if (uuidLower.includes('2a53')) return parseRsc2A53(value, deviceName);
  if (uuidLower.includes('2a63')) return parseCyclingPower2A63(value, deviceName);
  return null;
}

export async function connectNativeCardioMachine(
  target: Pick<DiscoveredBleDevice, 'deviceId' | 'name'>,
  onReading: (reading: CardioMachineReading) => void,
  onStatus: (status: CardioBluetoothStatus) => void,
  options?: { silentFail?: boolean }
): Promise<CardioBluetoothHandle | null> {
  const deviceId = target.deviceId;
  const deviceName = target.name || 'Machine cardio';
  let manualDisconnect = false;
  let connectingInProgress = true;
  let reconnectTimer: number | null = null;
  let reconnectAttempt = 0;
  let activeKind: FitnessMachineKind = guessKindFromName(deviceName);
  let activeMachineLabel = MACHINE_KIND_META[activeKind].label;

  const clearReconnectTimer = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const connectAndSubscribe = async (isReconnect: boolean): Promise<boolean> => {
    if (manualDisconnect) return false;
    connectingInProgress = true;

    let services = [] as Awaited<ReturnType<typeof BleClient.getServices>>;
    const maxAttempts = isReconnect || options?.silentFail ? 1 : 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (manualDisconnect) {
        connectingInProgress = false;
        return false;
      }
      try {
        if (!options?.silentFail || isReconnect) {
          onStatus({
            supported: true,
            state: isReconnect ? 'reconnecting' : 'connected',
            deviceId,
            deviceName,
            machineKind: activeKind,
            machineLabel: activeMachineLabel,
            reconnectAttempt: isReconnect ? reconnectAttempt : undefined,
            message: isReconnect
              ? `Connexion interrompue — reconnexion auto à ${deviceName} (#${reconnectAttempt})…`
              : attempt === 1
              ? `Connexion à ${deviceName}…`
              : `Reconnexion à ${deviceName} (${attempt}/${maxAttempts})…`,
          });
        }

        await BleClient.connect(
          deviceId,
          () => {
            if (manualDisconnect || connectingInProgress) return;
            scheduleReconnect();
          },
          { timeout: options?.silentFail ? 3_000 : 10_000 }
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
        if (!isReconnect && attempt < maxAttempts && isDisconnectErr(err)) {
          await sleep(600);
          continue;
        }
        connectingInProgress = false;
        throw err;
      }
    }

    let subscribed = 0;
    let detectedKind: FitnessMachineKind = guessKindFromName(deviceName);

    for (const svc of services) {
      if (manualDisconnect) break;
      const svcLower = svc.uuid.toLowerCase();
      if (
        svcLower.startsWith('00001800') ||
        svcLower.startsWith('00001801') ||
        svcLower.startsWith('0000180a') ||
        svcLower.startsWith('0000180f')
      ) {
        continue;
      }

      for (const char of svc.characteristics) {
        const uuid = char.uuid.toLowerCase();
        if (!(char.properties.notify || char.properties.indicate)) continue;

        const isCardioChar =
          uuid.includes('2acd') ||
          uuid.includes('2ad2') ||
          uuid.includes('2ace') ||
          uuid.includes('2ad1') ||
          uuid.includes('2acf') ||
          uuid.includes('2ad0') ||
          uuid.includes('2ada') ||
          uuid.includes('2ad3') ||
          uuid.includes('2a37') ||
          uuid.includes('2a53') ||
          uuid.includes('2a63') ||
          uuid.includes('2a5b');

        if (!isCardioChar) continue;

        if (uuid.includes('2acd')) detectedKind = 'treadmill';
        else if (uuid.includes('2ad2') || uuid.includes('2a63') || uuid.includes('2a5b'))
          detectedKind = 'bike';
        else if (uuid.includes('2ace')) detectedKind = 'elliptical';
        else if (uuid.includes('2ad1')) detectedKind = 'rower';
        else if (uuid.includes('2acf') || uuid.includes('2ad0')) detectedKind = 'stepper';
        else if (uuid.includes('2a37') && detectedKind === 'generic') detectedKind = 'heart-rate';

        try {
          await BleClient.startNotifications(deviceId, svc.uuid, char.uuid, (value) => {
            if (!value || value.byteLength === 0) return;
            const reading = parseCardioCharacteristicValue(
              uuid,
              value,
              deviceName,
              activeKind
            );
            if (reading) onReading({ ...reading, deviceId });
          });
          subscribed++;
        } catch {
          // ignore characteristic refusing notifications
        }
      }
    }

    connectingInProgress = false;
    reconnectAttempt = 0;
    activeKind = detectedKind;
    activeMachineLabel = MACHINE_KIND_META[detectedKind].label;
    upsertSavedCardioDevice({
      id: deviceId,
      name: deviceName,
      machineKind: activeKind,
      machineLabel: activeMachineLabel,
    });

    onStatus({
      supported: true,
      state: 'reading',
      deviceId,
      deviceName,
      machineKind: activeKind,
      machineLabel: activeMachineLabel,
      lastSyncAt: Date.now(),
      message:
        subscribed > 0
          ? `Synchronisée en direct avec ${deviceName} (${activeMachineLabel}).`
          : `Connectée à ${deviceName}, mais aucun flux cardio compatible (FTMS / RSC / FC) n’a été détecté.`,
    });

    return subscribed > 0;
  };

  const scheduleReconnect = () => {
    if (manualDisconnect || connectingInProgress) return;
    clearReconnectTimer();
    reconnectAttempt += 1;
    const delayMs = Math.min(10000, 1000 * Math.pow(1.6, Math.min(reconnectAttempt - 1, 4)));

    onStatus({
      supported: true,
      state: 'reconnecting',
      deviceId,
      deviceName,
      machineKind: activeKind,
      machineLabel: activeMachineLabel,
      reconnectAttempt,
      message: `Signal perdu — reconnexion automatique à ${deviceName} dans ${Math.round(delayMs / 1000)} s…`,
    });

    reconnectTimer = window.setTimeout(async () => {
      if (manualDisconnect) return;
      try {
        await connectAndSubscribe(true);
      } catch {
        scheduleReconnect();
      }
    }, delayMs);
  };

  try {
    await ensureNativeBleReady();
    await connectAndSubscribe(false);
    return {
      deviceId,
      deviceName,
      disconnect: () => {
        manualDisconnect = true;
        clearReconnectTimer();
        void BleClient.disconnect(deviceId).catch(() => undefined);
      },
    };
  } catch (err) {
    connectingInProgress = false;
    clearReconnectTimer();
    try {
      await BleClient.disconnect(deviceId);
    } catch {
      // ignore
    }
    if (!options?.silentFail) {
      onStatus({
        supported: true,
        state: 'error',
        message: formatNativeBleError(err),
      });
    }
    return null;
  }
}

/** Attempts silent reconnect to one or more saved cardio devices simultaneously. */
export async function tryReconnectSavedCardioDevices(
  savedDevices: SavedCardioDevice[],
  skipDeviceIds: Set<string>,
  onReading: (reading: CardioMachineReading) => void,
  onStatus: (status: CardioBluetoothStatus) => void,
  onHandle?: (handle: CardioBluetoothHandle) => void
): Promise<CardioBluetoothHandle[]> {
  const handles: CardioBluetoothHandle[] = [];
  const targets = savedDevices.filter((d) => d.autoConnect && !skipDeviceIds.has(d.id));
  if (targets.length === 0) return handles;

  if (isNativeBluetoothPlatform()) {
    // Connect sequentially on Android to prevent concurrent GATT status 133 collisions
    for (const saved of targets) {
      if (skipDeviceIds.has(saved.id)) continue;
      try {
        const handle = await connectNativeCardioMachine(
          { deviceId: saved.id, name: saved.name },
          onReading,
          onStatus,
          { silentFail: true }
        );
        if (handle) {
          handles.push(handle);
          onHandle?.(handle);
        }
      } catch {
        // device likely out of range or powered off — try next saved device
      }
    }
    return handles;
  }

  if (!isWebBluetoothSupported() || !isBluetoothAllowedByPolicy()) return handles;
  const bt = (navigator as BtNav).bluetooth;
  if (!bt.getDevices) return handles;

  try {
    const authorizedDevices = await bt.getDevices();
    if (!authorizedDevices || authorizedDevices.length === 0) return handles;

    for (const saved of targets) {
      const matched = authorizedDevices.find(
        (d) =>
          (d.id && d.id === saved.id) ||
          (d.name && d.name === saved.name)
      );
      if (!matched || !matched.gatt) continue;
      const key = matched.id || `web:${matched.name || saved.name}`;
      if (skipDeviceIds.has(key)) continue;

      try {
        const handle = await attachToCardioDevice(matched, onReading, onStatus, {
          silentFail: true,
        });
        handles.push(handle);
        onHandle?.(handle);
      } catch {
        // device out of range or busy — continue checking remaining saved devices
      }
    }
  } catch {
    // ignore getDevices failure
  }

  return handles;
}

/** Attempts silent reconnect to a single specific saved Web Bluetooth device by id/name. */
export async function connectSavedWebCardioDevice(
  saved: SavedCardioDevice,
  onReading: (reading: CardioMachineReading) => void,
  onStatus: (status: CardioBluetoothStatus) => void
): Promise<CardioBluetoothHandle | null> {
  if (!isWebBluetoothSupported() || !isBluetoothAllowedByPolicy()) return null;
  const bt = (navigator as BtNav).bluetooth;
  if (!bt.getDevices) return null;

  try {
    const authorizedDevices = await bt.getDevices();
    const matched = authorizedDevices.find(
      (d) =>
        (d.id && d.id === saved.id) ||
        (d.name && d.name === saved.name)
    );
    if (!matched || !matched.gatt) return null;
    return await attachToCardioDevice(matched, onReading, onStatus, { silentFail: false });
  } catch (err) {
    onStatus({
      supported: true,
      state: 'error',
      deviceId: saved.id,
      deviceName: saved.name,
      message: err instanceof Error ? err.message : `Impossible de reconnecter ${saved.name}.`,
    });
    return null;
  }
}

/** Attempts silent reconnect to the previously authorized cardio machine (Chrome / Android APK). */
export async function tryReconnectCardioMachineBluetooth(
  onReading: (reading: CardioMachineReading) => void,
  onStatus: (status: CardioBluetoothStatus) => void
): Promise<CardioBluetoothHandle | null> {
  const saved = loadSavedCardioDevices();
  const fallbackTargets: SavedCardioDevice[] =
    saved.length > 0
      ? saved
      : getLastCardioMachineId() || getLastCardioMachineName()
      ? [
          {
            id: getLastCardioMachineId() || `web:${getLastCardioMachineName()}`,
            name: getLastCardioMachineName() || 'Machine cardio',
            machineKind: guessKindFromName(getLastCardioMachineName() || ''),
            machineLabel: MACHINE_KIND_META[guessKindFromName(getLastCardioMachineName() || '')].label,
            autoConnect: true,
            lastConnectedAt: new Date().toISOString(),
          },
        ]
      : [];
  const handles = await tryReconnectSavedCardioDevices(
    fallbackTargets,
    new Set(),
    onReading,
    onStatus
  );
  if (handles.length > 0) return handles[0];

  if (!isNativeBluetoothPlatform() && isWebBluetoothSupported() && isBluetoothAllowedByPolicy()) {
    const bt = (navigator as BtNav).bluetooth;
    if (bt.getDevices) {
      try {
        const devices = await bt.getDevices();
        const matched = devices.find((d) => isLikelyCardioDeviceName(d.name));
        if (matched && matched.gatt) {
          return await attachToCardioDevice(matched, onReading, onStatus, { silentFail: true });
        }
      } catch {
        // ignore
      }
    }
  }
  return null;
}
