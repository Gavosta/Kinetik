import { ScanMode, type ScanResult } from '@capacitor-community/bluetooth-le';
import type { GlucoseEntry, GlucoseMealContext, GlucoseUnit } from '../types';
import {
  isBluetoothAllowedByPolicy,
  isWebBluetoothSupported,
  type BluetoothStatus,
} from './bluetoothScale';
import {
  BleClient,
  type DiscoveredBleDevice,
  enqueueExclusiveBleScanStart,
  ensureNativeBleReady,
  formatNativeBleError,
  isNativeBluetoothPlatform,
  normalizeBleUuid,
  stopOwnedBleScan,
} from './nativeBluetooth';
import { formatTimeAmPm } from './utils';

export interface GlucoseReading {
  valueMgDl: number;
  date: string; // ISO (date + time)
  sequenceNumber: number;
  mealContext?: GlucoseMealContext;
  sampleLocation?: string;
  deviceName: string;
}

export interface GlucoseConnectionHandle {
  deviceName: string;
  hasRacp: boolean;
  requestAllRecords: () => Promise<void>;
  requestLatestRecord: () => Promise<void>;
  disconnect: () => void;
}

export interface GlucoseSyncSummary {
  deviceName: string;
  received: number;
  responseCode?: number;
  message: string;
}

// Persistent paired glucose meter metadata & auto-detect preference
const LAST_METER_NAME_KEY = 'kinetik_last_glucose_meter_name';
const LAST_METER_ID_KEY = 'kinetik_last_glucose_meter_id';
const AUTO_DETECT_KEY = 'kinetik_glucose_autodetect_v1';

export function getLastGlucoseMeterName(): string | null {
  try {
    return window.localStorage.getItem(LAST_METER_NAME_KEY);
  } catch {
    return null;
  }
}

export function getLastGlucoseMeterId(): string | null {
  try {
    return window.localStorage.getItem(LAST_METER_ID_KEY);
  } catch {
    return null;
  }
}

export function saveLastGlucoseMeter(name: string, deviceId?: string): void {
  try {
    window.localStorage.setItem(LAST_METER_NAME_KEY, name);
    if (deviceId) {
      window.localStorage.setItem(LAST_METER_ID_KEY, deviceId);
    }
  } catch {
    // ignore quota/private mode
  }
}

export function clearLastGlucoseMeter(): void {
  try {
    window.localStorage.removeItem(LAST_METER_NAME_KEY);
    window.localStorage.removeItem(LAST_METER_ID_KEY);
  } catch {
    // ignore
  }
}

export function getGlucoseAutoDetectEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(AUTO_DETECT_KEY);
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
}

export function setGlucoseAutoDetectEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(AUTO_DETECT_KEY, String(enabled));
  } catch {
    // ignore
  }
}

// Standard Bluetooth SIG Glucose Profile UUIDs & RACP commands
const GLUCOSE_SERVICE = 0x1808;
const RACP_ALL_RECORDS = new Uint8Array([0x01, 0x01]); // Report Stored Records: All
const RACP_LAST_RECORD = new Uint8Array([0x01, 0x06]); // Report Stored Records: Last
const RACP_COUNT_ALL = new Uint8Array([0x04, 0x01]);   // Report Number of Stored Records: All

const RACP_ERROR_MESSAGES: Record<number, string> = {
  0x02: 'Commande non prise en charge par ce lecteur (0x02).',
  0x03: 'Opérateur invalide pour ce lecteur (0x03).',
  0x04: 'Mode « Tout lire » non pris en charge (0x04).',
  0x05: 'Paramètre invalide refusé par le lecteur (0x05).',
  0x06: 'Aucune mesure stockée sur le lecteur.',
  0x07: 'Annulation impossible (0x07).',
  0x08: 'Procédure interrompue par le lecteur (0x08). Vérifiez qu’il reste allumé et appairé.',
  0x09: 'Opérande non pris en charge (0x09).',
};

const GLUCOSE_NAME_PREFIXES = [
  'Accu-Chek',
  'ACCU-CHEK',
  'AccuChek',
  'Contour',
  'CONTOUR',
  'OneTouch',
  'ONETOUCH',
  'Verio',
  'FreeStyle',
  'CareSens',
  'Gluco',
  'GLUCO',
  'Beurer',
  'Omron',
  'VivaChek',
  'Guide',
  'Meter',
  'BGM',
  'Dexcom',
  'ReliOn',
  'Fora',
  'FORA',
  'Roche',
  'Bayer',
  'Ascensia',
  'AgaMatrix',
  'Dario',
];

const GLUCOSE_SERVICE_UUID_STRINGS = new Set([normalizeBleUuid(GLUCOSE_SERVICE)]);

export const MG_DL_PER_MMOL = 18.0182;

export function mgDlToMmol(mgDl: number): number {
  return Number((mgDl / MG_DL_PER_MMOL).toFixed(1));
}

export function mmolToMgDl(mmol: number): number {
  return Math.round(mmol * MG_DL_PER_MMOL);
}

export function displayGlucoseValue(valueMgDl: number, unit: GlucoseUnit): number {
  return unit === 'mmol/L' ? mgDlToMmol(valueMgDl) : Math.round(valueMgDl);
}

export function formatGlucose(valueMgDl: number, unit: GlucoseUnit): string {
  if (unit === 'mmol/L') {
    const val = mgDlToMmol(valueMgDl);
    return `${val.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} mmol/L`;
  }
  return `${Math.round(valueMgDl).toLocaleString('fr-FR')} mg/dL`;
}

export interface GlucoseStatusMeta {
  label: string;
  textClass: string;
  bgClass: string;
  dotColor: string;
}

export function getGlucoseStatus(valueMgDl: number, mealContext?: GlucoseMealContext): GlucoseStatusMeta {
  if (valueMgDl < 70) {
    return {
      label: 'Hypoglycémie',
      textClass: 'text-[#B91C1C]',
      bgClass: 'bg-[#FEF2F2]',
      dotColor: '#DC2626',
    };
  }
  const highThreshold = mealContext === 'after-meal' ? 180 : 140;
  if (valueMgDl <= highThreshold) {
    return {
      label: 'Dans la cible',
      textClass: 'text-[#15803D]',
      bgClass: 'bg-[#F0FDF4]',
      dotColor: '#16A34A',
    };
  }
  if (valueMgDl <= 180) {
    return {
      label: 'Modérément élevée',
      textClass: 'text-[#B45309]',
      bgClass: 'bg-[#FFFBEB]',
      dotColor: '#D97706',
    };
  }
  return {
    label: 'Élevée',
    textClass: 'text-[#B91C1C]',
    bgClass: 'bg-[#FEF2F2]',
    dotColor: '#DC3B2A',
  };
}

export function formatDateTimeFr(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const datePart = d.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const timePart = formatTimeAmPm(d);
  return `${datePart} · ${timePart}`;
}

export function formatDateTimeShortFr(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const datePart = d.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'short',
  });
  const timePart = formatTimeAmPm(d);
  return `${datePart} ${timePart}`;
}

function isLikelyGlucoseDeviceName(name?: string): boolean {
  if (!name) return false;
  const lower = name.toLowerCase();
  return GLUCOSE_NAME_PREFIXES.some((prefix) => lower.includes(prefix.toLowerCase()));
}

export function isLikelyGlucoseScanResult(result: ScanResult): boolean {
  const uuids = (result.uuids || []).map((u) => normalizeBleUuid(u));
  if (uuids.some((u) => GLUCOSE_SERVICE_UUID_STRINGS.has(u))) return true;
  return isLikelyGlucoseDeviceName(result.device?.name || result.localName);
}

/**
 * Decode IEEE-11073 16-bit SFLOAT (little-endian).
 */
function decodeSfloat16(raw: number): number | null {
  if (raw === 0x07ff || raw === 0x0800 || raw === 0x07fe || raw === 0x0802 || raw === 0x0801) {
    return null;
  }
  let mantissa = raw & 0x0fff;
  if (mantissa >= 0x0800) {
    mantissa = -(0x1000 - mantissa);
  }
  let exponent = (raw >> 12) & 0x0f;
  if (exponent >= 0x08) {
    exponent = -(0x10 - exponent);
  }
  return mantissa * Math.pow(10, exponent);
}

const SAMPLE_LOCATIONS: Record<number, string> = {
  1: 'Doigt',
  2: 'Site alternatif',
  3: 'Lobe d’oreille',
  4: 'Solution de contrôle',
};

/**
 * Parse standard Bluetooth SIG Glucose Measurement characteristic (0x2A18).
 */
function parseGlucoseMeasurement2A18(value: DataView, deviceName: string): GlucoseReading | null {
  if (value.byteLength < 10) return null;

  const flags = value.getUint8(0);
  const hasTimeOffset = (flags & 0x01) !== 0;
  const hasConcentration = (flags & 0x02) !== 0;
  const isMolPerL = (flags & 0x04) !== 0;

  if (!hasConcentration) return null;

  const sequenceNumber = value.getUint16(1, true);
  const year = value.getUint16(3, true);
  const month = value.getUint8(5);
  const day = value.getUint8(6);
  const hours = value.getUint8(7);
  const minutes = value.getUint8(8);
  const seconds = value.getUint8(9);

  let offset = 10;
  let timeOffsetMinutes = 0;
  if (hasTimeOffset) {
    if (value.byteLength < offset + 2) return null;
    timeOffsetMinutes = value.getInt16(offset, true);
    offset += 2;
  }

  if (value.byteLength < offset + 3) return null;
  const rawConcentration = value.getUint16(offset, true);
  const concentration = decodeSfloat16(rawConcentration);
  if (concentration === null || !Number.isFinite(concentration) || concentration <= 0) {
    return null;
  }

  const typeAndLocation = value.getUint8(offset + 2);
  const locationNibble = (typeAndLocation >> 4) & 0x0f;
  const sampleLocation = SAMPLE_LOCATIONS[locationNibble];

  const valueMgDl = isMolPerL
    ? Math.round(concentration * 1000 * MG_DL_PER_MMOL)
    : Math.round(concentration * 100000);

  if (valueMgDl < 15 || valueMgDl > 800) {
    return null;
  }

  let date = new Date();
  if (year >= 2000 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
    const dt = new Date(year, month - 1, day, hours, minutes, seconds);
    if (!Number.isNaN(dt.getTime())) {
      dt.setMinutes(dt.getMinutes() + timeOffsetMinutes);
      date = dt;
    }
  }

  return {
    valueMgDl,
    date: date.toISOString(),
    sequenceNumber,
    sampleLocation,
    deviceName,
  };
}

/**
 * Parse standard Bluetooth SIG Glucose Measurement Context characteristic (0x2A34).
 */
function parseGlucoseContext2A34(
  value: DataView
): { sequenceNumber: number; mealContext?: GlucoseMealContext } | null {
  if (value.byteLength < 3) return null;
  const flags = value.getUint8(0);
  const sequenceNumber = value.getUint16(1, true);
  let offset = 3;

  if (flags & 0x80) offset += 1;
  if (flags & 0x01) offset += 3;

  let mealContext: GlucoseMealContext | undefined;
  if (flags & 0x02 && value.byteLength > offset) {
    const meal = value.getUint8(offset);
    if (meal === 1) mealContext = 'before-meal';
    else if (meal === 2) mealContext = 'after-meal';
    else if (meal === 3) mealContext = 'fasting';
    else if (meal === 5) mealContext = 'bedtime';
    else mealContext = 'other';
  }

  return { sequenceNumber, mealContext };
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

function matchesSavedGlucoseMeter(
  result: ScanResult,
  lastId: string | null,
  lastName: string | null
): boolean {
  const id = result.device?.deviceId || '';
  if (lastId && id && id.toLowerCase() === lastId.toLowerCase()) {
    return true;
  }
  const candidate = (result.device?.name || result.localName || '').trim().toLowerCase();
  const saved = (lastName || '').trim().toLowerCase();
  if (saved && candidate) {
    if (candidate === saved) return true;
    if (saved.length >= 4 && (candidate.includes(saved) || saved.includes(candidate))) {
      return true;
    }
    if (candidate.length >= 4 && saved.startsWith(candidate)) {
      return true;
    }
  }
  const uuids = (result.uuids || []).map((u) => normalizeBleUuid(u));
  const advertisesGlucoseService = uuids.some((u) => GLUCOSE_SERVICE_UUID_STRINGS.has(u));
  // Handle BLE MAC rotation: match unnamed or glucose-named 0x1808 advertisements
  if (advertisesGlucoseService && (!candidate || isLikelyGlucoseDeviceName(candidate))) {
    return true;
  }
  if (!saved && isLikelyGlucoseScanResult(result)) {
    return true;
  }
  return false;
}

async function isNativeBleEnabledSilent(): Promise<{ ready: boolean; enabled: boolean }> {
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
    msg.includes('cannot retrieve services') ||
    msg.includes('timeout') ||
    msg.includes('already in progress')
  );
}

/**
 * Decode RACP (0x2A52) indication frames.
 */
function parseRacpResponse(val: DataView): {
  kind: 'count' | 'response';
  count?: number;
  requestOpCode?: number;
  responseCode?: number;
} | null {
  if (val.byteLength < 4) return null;
  const opCode = val.getUint8(0);
  // OpCode 0x05 = Number of Stored Records Response
  if (opCode === 0x05) {
    return { kind: 'count', count: val.getUint16(2, true) };
  }
  // OpCode 0x06 = Response Code
  if (opCode === 0x06) {
    return {
      kind: 'response',
      requestOpCode: val.getUint8(2),
      responseCode: val.getUint8(3),
    };
  }
  return null;
}

type WebBleChar = {
  uuid: string;
  properties: {
    notify: boolean;
    indicate: boolean;
    write?: boolean;
    writeWithoutResponse?: boolean;
  };
  startNotifications: () => Promise<unknown>;
  writeValue?: (value: BufferSource) => Promise<void>;
  writeValueWithResponse?: (value: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  addEventListener: (
    event: 'characteristicvaluechanged',
    handler: (ev: Event & { target: { value: DataView } }) => void
  ) => void;
};

type WebBleService = {
  uuid: string;
  getCharacteristics: () => Promise<WebBleChar[]>;
};

type WebBleDevice = {
  id?: string;
  name?: string;
  watchAdvertisements?: (options?: { signal?: AbortSignal }) => Promise<void>;
  addEventListener?: (event: string, handler: () => void) => void;
  removeEventListener?: (event: string, handler: () => void) => void;
  gatt?: {
    connected: boolean;
    connect: () => Promise<{
      connected: boolean;
      getPrimaryService: (uuid: number | string) => Promise<WebBleService>;
    }>;
    disconnect: () => void;
  };
};

type WebBleNavigator = Navigator & {
  bluetooth: {
    requestDevice: (options: {
      filters?: Array<{ services?: Array<number | string>; namePrefix?: string }>;
      optionalServices: Array<number | string>;
    }) => Promise<WebBleDevice>;
    getDevices?: () => Promise<WebBleDevice[]>;
  };
};

const GLUCOSE_FILTERS: Array<{ services?: Array<number | string>; namePrefix?: string }> = [
  { services: [GLUCOSE_SERVICE] },
  ...GLUCOSE_NAME_PREFIXES.map((namePrefix) => ({ namePrefix })),
];

async function writeWebRacpChar(char: WebBleChar, cmd: Uint8Array<ArrayBuffer>): Promise<void> {
  if (char.writeValueWithResponse) {
    try {
      await char.writeValueWithResponse(cmd);
      return;
    } catch (err) {
      // Fallback if device expects legacy writeValue
      if (!char.writeValue && !char.writeValueWithoutResponse) throw err;
    }
  }
  if (char.writeValue) {
    try {
      await char.writeValue(cmd);
      return;
    } catch (err) {
      if (!char.writeValueWithoutResponse) throw err;
    }
  }
  if (char.writeValueWithoutResponse) {
    await char.writeValueWithoutResponse(cmd);
    return;
  }
  throw new Error('La caractéristique RACP (0x2A52) n’est pas accessible en écriture.');
}

/**
 * Attach to a Web Bluetooth glucose device with reliable RACP history reading,
 * timeout fallback (All -> Last), advertisement watching, and silent reconnect.
 */
async function attachToWebGlucoseDevice(
  device: WebBleDevice,
  onReading: (reading: GlucoseReading) => void,
  onContext: (seq: number, mealContext: GlucoseMealContext) => void,
  onStatus: (status: BluetoothStatus) => void,
  options?: {
    silentFail?: boolean;
    autoReconnect?: boolean;
    onSyncComplete?: (summary: GlucoseSyncSummary) => void;
  }
): Promise<GlucoseConnectionHandle | null> {
  const deviceName = device.name || 'Lecteur de glycémie';
  const silentFail = Boolean(options?.silentFail);
  const autoReconnect = options?.autoReconnect !== false;

  let manualDisconnect = false;
  let connectingInProgress = false;
  let racpChar: WebBleChar | null = null;
  let reconnectTimer: number | null = null;
  let watchAbort: AbortController | null = null;
  let advListenerAttached = false;

  // Track active RACP sync cycle so we give clear feedback & avoid colliding commands
  let racpBusy = false;
  let racpTimeout: number | null = null;
  let syncReceivedCount = 0;
  let currentCmdMode: 'all' | 'last' | 'count' | null = null;
  let triedLastFallback = false;

  const clearReconnectTimer = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const clearRacpTimeout = () => {
    if (racpTimeout !== null) {
      window.clearTimeout(racpTimeout);
      racpTimeout = null;
    }
  };

  const finishSync = (message: string, responseCode?: number) => {
    clearRacpTimeout();
    const received = syncReceivedCount;
    racpBusy = false;
    currentCmdMode = null;
    onStatus({
      supported: true,
      state: device.gatt?.connected ? 'connected' : 'idle',
      deviceName,
      message,
    });
    options?.onSyncComplete?.({ deviceName, received, responseCode, message });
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

  const sendRacpCommand = async (
    cmd: Uint8Array<ArrayBuffer>,
    mode: 'all' | 'last' | 'count',
    label: string,
    isFallback = false
  ) => {
    if (!device.gatt?.connected) {
      onStatus({
        supported: true,
        state: 'error',
        deviceName,
        message: 'Le lecteur n’est plus connecté. Appuyez sur « Rechercher » puis réessayez.',
      });
      return;
    }
    if (!racpChar) {
      onStatus({
        supported: true,
        state: 'connected',
        deviceName,
        message: `Ce lecteur (${deviceName}) ne prend pas en charge la lecture de l’historique (RACP 0x2A52 absent). Les nouvelles mesures s’enregistreront automatiquement.`,
      });
      return;
    }
    if (racpBusy && !isFallback) {
      onStatus({
        supported: true,
        state: 'reading',
        deviceName,
        message: 'Lecture déjà en cours sur le lecteur…',
      });
      return;
    }

    racpBusy = true;
    currentCmdMode = mode;
    if (!isFallback) {
      syncReceivedCount = 0;
      triedLastFallback = mode === 'last';
    }

    clearRacpTimeout();
    onStatus({
      supported: true,
      state: 'reading',
      deviceName,
      message: label,
    });

    // Retry briefly if GATT is busy right after subscribing to notifications
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await writeWebRacpChar(racpChar, cmd);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        const lower = (err instanceof Error ? err.message : String(err)).toLowerCase();
        if (attempt < 3 && (lower.includes('in progress') || lower.includes('busy'))) {
          await sleep(450);
          continue;
        }
        break;
      }
    }

    if (lastErr) {
      const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
      const lower = msg.toLowerCase();
      if (lower.includes('security') || lower.includes('auth') || lower.includes('encrypt') || lower.includes('paired')) {
        finishSync(
          `Appairage Bluetooth requis avec ${deviceName}. Validez la demande de code PIN / jumelage sur votre téléphone et sur le lecteur, puis recliquez sur « Lire l’historique ».`
        );
      } else {
        finishSync(`Impossible de demander l’historique à ${deviceName} : ${msg}`);
      }
      return;
    }

    // Safety timeout so UI never gets stuck spinning silently
    racpTimeout = window.setTimeout(() => {
      if (!racpBusy) return;
      if (syncReceivedCount > 0) {
        finishSync(
          `${syncReceivedCount} mesure${syncReceivedCount > 1 ? 's' : ''} reçue${syncReceivedCount > 1 ? 's' : ''} depuis ${deviceName}.`
        );
      } else if (currentCmdMode === 'all' && !triedLastFallback) {
        triedLastFallback = true;
        void sendRacpCommand(
          RACP_LAST_RECORD,
          'last',
          `Aucune réponse à « Tout lire » — essai de lecture de la dernière mesure sur ${deviceName}…`,
          true
        );
      } else {
        finishSync(
          `Aucune donnée reçue de ${deviceName}. Assurez-vous que le lecteur est bien appairé (code PIN validé), allumé et proche, ou essayez « Dernière mesure ».`
        );
      }
    }, 6_500);
  };

  const handleRacpNotification = (val: DataView) => {
    const parsed = parseRacpResponse(val);
    if (!parsed) return;

    if (parsed.kind === 'count') {
      const total = parsed.count ?? 0;
      if (total === 0) {
        finishSync(`Aucune mesure stockée dans la mémoire de ${deviceName}.`);
      } else {
        onStatus({
          supported: true,
          state: 'reading',
          deviceName,
          message: `${total} mesure${total > 1 ? 's' : ''} trouvée${total > 1 ? 's' : ''} sur ${deviceName} — téléchargement…`,
        });
        void sendRacpCommand(
          RACP_ALL_RECORDS,
          'all',
          `Téléchargement des ${total} mesures de ${deviceName}…`,
          true
        );
      }
      return;
    }

    const code = parsed.responseCode ?? 0;
    if (code === 0x01) {
      const msg =
        syncReceivedCount > 0
          ? `Historique lu : ${syncReceivedCount} mesure${syncReceivedCount > 1 ? 's' : ''} reçue${syncReceivedCount > 1 ? 's' : ''} depuis ${deviceName}.`
          : `Synchronisation terminée avec ${deviceName} (aucune nouvelle mesure).`;
      finishSync(msg, code);
      return;
    }

    if (code === 0x06) {
      finishSync(`Aucune mesure stockée sur ${deviceName}.`, code);
      return;
    }

    // Fallback to "Last Record" if "All Records" isn't supported by this meter
    if ((code === 0x04 || code === 0x05 || code === 0x09) && currentCmdMode === 'all' && !triedLastFallback) {
      triedLastFallback = true;
      void sendRacpCommand(
        RACP_LAST_RECORD,
        'last',
        `${deviceName} ne supporte pas « Tout lire » — lecture de la dernière mesure…`,
        true
      );
      return;
    }

    const detail = RACP_ERROR_MESSAGES[code] || `Réponse lecteur inattendue (0x${code.toString(16)}).`;
    finishSync(`${deviceName} : ${detail}`, code);
  };

  const connectAndSync = async (isReconnect: boolean): Promise<boolean> => {
    if (!device.gatt || manualDisconnect || connectingInProgress) return false;
    connectingInProgress = true;
    clearReconnectTimer();

    try {
      if (!isReconnect) {
        onStatus({
          supported: true,
          state: 'connected',
          deviceName,
          message: `Connexion à ${deviceName}…`,
        });
      }

      const maxAttempts = isReconnect || silentFail ? 1 : 3;
      const connectTimeoutMs = isReconnect || silentFail ? 4_500 : 15_000;
      let service: WebBleService | null = null;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const server = await withTimeout(
            device.gatt.connect(),
            connectTimeoutMs,
            'Délai de connexion dépassé'
          );
          await sleep(350);
          service = await withTimeout(
            server.getPrimaryService(GLUCOSE_SERVICE),
            6_000,
            'Délai de lecture du service dépassé'
          );
          break;
        } catch (err) {
          if (attempt < maxAttempts && isRetryableGattError(err)) {
            await sleep(550);
            continue;
          }
          throw err;
        }
      }

      if (!service) {
        throw new Error('Service de glycémie standard (0x1808) introuvable.');
      }

      saveLastGlucoseMeter(deviceName, device.id);

      let subscribed = 0;
      racpChar = null;
      const chars = await service.getCharacteristics();

      // Subscribe to 0x2A18 first, then 0x2A34, then 0x2A52 (RACP) per Bluetooth SIG GLP spec
      const sortedChars = [...chars].sort((a, b) => {
        const rank = (u: string) => {
          const l = u.toLowerCase();
          if (l.includes('2a18')) return 0;
          if (l.includes('2a34')) return 1;
          if (l.includes('2a52')) return 2;
          return 3;
        };
        return rank(a.uuid) - rank(b.uuid);
      });

      for (const char of sortedChars) {
        const uuidLower = char.uuid.toLowerCase();

        if (uuidLower.includes('2a18')) {
          await char.startNotifications();
          subscribed++;
          char.addEventListener('characteristicvaluechanged', (ev) => {
            const val = ev.target.value;
            if (!val) return;
            const reading = parseGlucoseMeasurement2A18(val, deviceName);
            if (reading) {
              syncReceivedCount++;
              // Extend timeout while records are actively streaming in
              if (racpBusy) {
                clearRacpTimeout();
                racpTimeout = window.setTimeout(() => {
                  if (racpBusy) {
                    finishSync(
                      `Historique lu : ${syncReceivedCount} mesure${syncReceivedCount > 1 ? 's' : ''} reçue${syncReceivedCount > 1 ? 's' : ''} depuis ${deviceName}.`
                    );
                  }
                }, 3_500);
              }
              onReading(reading);
            }
          });
        } else if (uuidLower.includes('2a34')) {
          try {
            await char.startNotifications();
            char.addEventListener('characteristicvaluechanged', (ev) => {
              const val = ev.target.value;
              if (!val) return;
              const ctx = parseGlucoseContext2A34(val);
              if (ctx?.mealContext) {
                onContext(ctx.sequenceNumber, ctx.mealContext);
              }
            });
          } catch {
            // optional
          }
        } else if (uuidLower.includes('2a52')) {
          racpChar = char;
          try {
            await char.startNotifications();
            char.addEventListener('characteristicvaluechanged', (ev) => {
              const val = ev.target.value;
              if (!val) return;
              handleRacpNotification(val);
            });
          } catch (err) {
            // On some browsers/meters indicate may fail until paired/bonded
            const msg = err instanceof Error ? err.message : '';
            if (msg.toLowerCase().includes('auth') || msg.toLowerCase().includes('security')) {
              onStatus({
                supported: true,
                state: 'connected',
                deviceName,
                message: `Appairage requis avec ${deviceName} pour lire l’historique (acceptez la demande Bluetooth du téléphone).`,
              });
            }
          }
        }
      }

      // Let CCCD subscription writes settle before issuing RACP
      await sleep(450);

      connectingInProgress = false;

      if (racpChar) {
        await sendRacpCommand(RACP_ALL_RECORDS, 'all', `Lecture automatique depuis ${deviceName}…`);
      } else {
        onStatus({
          supported: true,
          state: 'connected',
          deviceName,
          message:
            subscribed > 0
              ? `Connecté à ${deviceName}. En attente des mesures en direct (historique RACP non supporté par ce modèle).`
              : `Connecté à ${deviceName}, mais la caractéristique de glycémie (0x2A18) est indisponible.`,
        });
      }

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
    void connectAndSync(true);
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
      void connectAndSync(true).then((ok) => {
        if (!ok && !manualDisconnect) {
          scheduleReconnect();
        }
      });
    }, 6_000);
  };

  const handleDisconnected = () => {
    clearRacpTimeout();
    racpBusy = false;
    currentCmdMode = null;
    if (manualDisconnect || connectingInProgress) return;
    onStatus({
      supported: true,
      state: 'idle',
      deviceName,
      message: autoReconnect
        ? `En écoute automatique · Allumez « ${deviceName} » pour vous connecter.`
        : `${deviceName} s’est déconnecté (mise en veille).`,
    });
    startAdvertisementWatch();
    scheduleReconnect();
  };

  const handleResumeProbe = () => {
    if (document.visibilityState === 'hidden') return;
    if (!autoReconnect || manualDisconnect || device.gatt?.connected || connectingInProgress) return;
    startAdvertisementWatch();
    void connectAndSync(true);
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
        message: `En écoute automatique · Allumez « ${deviceName} » pour vous connecter.`,
      });
      // Start watching advertisements immediately before attempting a fast connect probe
      startAdvertisementWatch();
      const connected = await connectAndSync(true);
      if (!connected && !manualDisconnect) {
        scheduleReconnect();
      }
    } else {
      const connected = await connectAndSync(false);
      if (!connected && silentFail) {
        if (autoReconnect) {
          onStatus({
            supported: true,
            state: 'idle',
            deviceName,
            message: `En écoute automatique · Allumez « ${deviceName} » pour vous connecter.`,
          });
          startAdvertisementWatch();
          scheduleReconnect();
        } else {
          device.removeEventListener?.('gattserverdisconnected', handleDisconnected);
          return null;
        }
      }
    }
  } catch (err) {
    if (!silentFail) {
      device.removeEventListener?.('gattserverdisconnected', handleDisconnected);
      throw err;
    }
  }

  return {
    deviceName,
    hasRacp: Boolean(racpChar),
    requestAllRecords: () =>
      sendRacpCommand(RACP_ALL_RECORDS, 'all', `Lecture de tout l’historique de ${deviceName}…`),
    requestLatestRecord: () =>
      sendRacpCommand(RACP_LAST_RECORD, 'last', `Lecture de la dernière mesure de ${deviceName}…`),
    disconnect: () => {
      manualDisconnect = true;
      clearRacpTimeout();
      clearReconnectTimer();
      stopWatching();
      racpBusy = false;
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

export async function connectBluetoothGlucoseMeter(
  onReading: (reading: GlucoseReading) => void,
  onContext: (seq: number, mealContext: GlucoseMealContext) => void,
  onStatus: (status: BluetoothStatus) => void,
  onSyncComplete?: (summary: GlucoseSyncSummary) => void
): Promise<GlucoseConnectionHandle | null> {
  if (!isWebBluetoothSupported()) {
    onStatus({
      supported: false,
      state: 'error',
      message:
        'Web Bluetooth n’est pas disponible dans ce navigateur. Utilisez Chrome/Edge en HTTPS (Android, macOS, Windows), l’APK Android, ou l’import CSV / saisie manuelle.',
    });
    return null;
  }

  if (!isBluetoothAllowedByPolicy()) {
    onStatus({
      supported: true,
      blockedByPolicy: true,
      state: 'error',
      message:
        'Le Bluetooth est bloqué par la fenêtre d’aperçu actuelle. Ouvrez Kinetik directement dans un onglet Chrome (ou via l’app installée / APK Android) pour connecter votre lecteur de glycémie.',
    });
    return null;
  }

  const bt = (navigator as WebBleNavigator).bluetooth;
  try {
    onStatus({
      supported: true,
      state: 'scanning',
      message: 'Recherche de lecteurs de glycémie Bluetooth (service 0x1808)…',
    });

    const device = await bt.requestDevice({
      filters: GLUCOSE_FILTERS,
      optionalServices: [GLUCOSE_SERVICE, 0x180a, 0x180f],
    });

    if (!device.gatt) {
      throw new Error('Le lecteur sélectionné ne prend pas en charge Bluetooth GATT.');
    }

    return await attachToWebGlucoseDevice(device, onReading, onContext, onStatus, {
      silentFail: false,
      autoReconnect: true,
      onSyncComplete,
    });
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
          'Le Bluetooth est bloqué par la fenêtre d’aperçu actuelle. Ouvrez Kinetik directement dans un onglet Chrome (ou via l’APK Android) pour appairer votre lecteur.',
      });
      return null;
    }

    onStatus({
      supported: true,
      state: isCancelled ? 'idle' : 'error',
      message: isCancelled
        ? 'Aucun lecteur sélectionné. Allumez votre lecteur puis réessayez.'
        : `Erreur Bluetooth : ${msg}`,
    });
    return null;
  }
}

export async function connectNativeBluetoothGlucoseMeter(
  target: DiscoveredBleDevice,
  onReading: (reading: GlucoseReading) => void,
  onContext: (seq: number, mealContext: GlucoseMealContext) => void,
  onStatus: (status: BluetoothStatus) => void,
  options?: {
    silentFail?: boolean;
    autoReconnect?: boolean;
    connectAttempts?: number;
    onSyncComplete?: (summary: GlucoseSyncSummary) => void;
    onDisconnected?: () => void;
  }
): Promise<GlucoseConnectionHandle | null> {
  const deviceId = target.deviceId;
  const deviceName = target.name || 'Lecteur de glycémie';
  const silentFail = Boolean(options?.silentFail);
  const autoReconnect = options?.autoReconnect !== false;
  const connectAttempts = options?.connectAttempts;
  const onDisconnected = options?.onDisconnected;

  let manualDisconnect = false;
  let connectingInProgress = false;
  let reconnectTimer: number | null = null;
  let racpTarget: { service: string; characteristic: string; withResponse: boolean } | null = null;

  let racpBusy = false;
  let racpTimeout: number | null = null;
  let syncReceivedCount = 0;
  let currentCmdMode: 'all' | 'last' | 'count' | null = null;
  let triedLastFallback = false;

  const clearReconnectTimer = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const clearRacpTimeout = () => {
    if (racpTimeout !== null) {
      window.clearTimeout(racpTimeout);
      racpTimeout = null;
    }
  };

  const finishSync = (message: string, responseCode?: number) => {
    clearRacpTimeout();
    const received = syncReceivedCount;
    racpBusy = false;
    currentCmdMode = null;
    onStatus({
      supported: true,
      state: 'connected',
      deviceName,
      message,
    });
    options?.onSyncComplete?.({ deviceName, received, responseCode, message });
  };

  const sendRacpCommand = async (
    cmd: Uint8Array<ArrayBuffer>,
    mode: 'all' | 'last' | 'count',
    label: string,
    isFallback = false
  ) => {
    if (!racpTarget) {
      onStatus({
        supported: true,
        state: 'connected',
        deviceName,
        message: `Ce lecteur (${deviceName}) ne prend pas en charge la lecture de l’historique (RACP 0x2A52 absent).`,
      });
      return;
    }
    if (racpBusy && !isFallback) {
      onStatus({
        supported: true,
        state: 'reading',
        deviceName,
        message: 'Lecture déjà en cours sur le lecteur…',
      });
      return;
    }

    racpBusy = true;
    currentCmdMode = mode;
    if (!isFallback) {
      syncReceivedCount = 0;
      triedLastFallback = mode === 'last';
    }

    clearRacpTimeout();
    onStatus({ supported: true, state: 'reading', deviceName, message: label });

    const payload = new DataView(cmd.buffer.slice(cmd.byteOffset, cmd.byteOffset + cmd.byteLength));
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        if (racpTarget.withResponse) {
          await BleClient.write(deviceId, racpTarget.service, racpTarget.characteristic, payload);
        } else {
          await BleClient.writeWithoutResponse(
            deviceId,
            racpTarget.service,
            racpTarget.characteristic,
            payload
          );
        }
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (attempt < 3 && isRetryableGattError(err)) {
          await sleep(450);
          continue;
        }
        break;
      }
    }

    if (lastErr) {
      finishSync(formatNativeBleError(lastErr));
      return;
    }

    racpTimeout = window.setTimeout(() => {
      if (!racpBusy) return;
      if (syncReceivedCount > 0) {
        finishSync(
          `${syncReceivedCount} mesure${syncReceivedCount > 1 ? 's' : ''} reçue${syncReceivedCount > 1 ? 's' : ''} depuis ${deviceName}.`
        );
      } else if (currentCmdMode === 'all' && !triedLastFallback) {
        triedLastFallback = true;
        void sendRacpCommand(
          RACP_LAST_RECORD,
          'last',
          `Aucune réponse à « Tout lire » — essai de lecture de la dernière mesure sur ${deviceName}…`,
          true
        );
      } else {
        finishSync(
          `Aucune donnée reçue de ${deviceName}. Vérifiez l’appairage Bluetooth (code PIN sur le lecteur) puis essayez « Dernière mesure ».`
        );
      }
    }, 6_500);
  };

  const handleRacpNotification = (value: DataView) => {
    const parsed = parseRacpResponse(value);
    if (!parsed) return;

    if (parsed.kind === 'count') {
      const total = parsed.count ?? 0;
      if (total === 0) {
        finishSync(`Aucune mesure stockée sur ${deviceName}.`);
      } else {
        void sendRacpCommand(
          RACP_ALL_RECORDS,
          'all',
          `Téléchargement des ${total} mesures de ${deviceName}…`,
          true
        );
      }
      return;
    }

    const code = parsed.responseCode ?? 0;
    if (code === 0x01) {
      const msg =
        syncReceivedCount > 0
          ? `Historique lu : ${syncReceivedCount} mesure${syncReceivedCount > 1 ? 's' : ''} reçue${syncReceivedCount > 1 ? 's' : ''} depuis ${deviceName}.`
          : `Synchronisation terminée avec ${deviceName} (aucune nouvelle mesure).`;
      finishSync(msg, code);
      return;
    }
    if (code === 0x06) {
      finishSync(`Aucune mesure stockée sur ${deviceName}.`, code);
      return;
    }
    if ((code === 0x04 || code === 0x05 || code === 0x09) && currentCmdMode === 'all' && !triedLastFallback) {
      triedLastFallback = true;
      void sendRacpCommand(
        RACP_LAST_RECORD,
        'last',
        `${deviceName} ne supporte pas « Tout lire » — lecture de la dernière mesure…`,
        true
      );
      return;
    }

    const detail = RACP_ERROR_MESSAGES[code] || `Réponse lecteur inattendue (0x${code.toString(16)}).`;
    finishSync(`${deviceName} : ${detail}`, code);
  };

  const scheduleReconnect = () => {
    if (!autoReconnect || manualDisconnect) return;
    clearReconnectTimer();
    reconnectTimer = window.setTimeout(() => {
      if (manualDisconnect) return;
      void connectAndSubscribe(true).then((ok) => {
        if (!ok && !manualDisconnect) {
          scheduleReconnect();
        }
      });
    }, 8_000);
  };

  const connectAndSubscribe = async (isReconnect: boolean): Promise<boolean> => {
    if (manualDisconnect || connectingInProgress) return false;
    connectingInProgress = true;
    clearReconnectTimer();

    try {
      await ensureNativeBleReady();

      let services = [] as Awaited<ReturnType<typeof BleClient.getServices>>;
      const maxAttempts = connectAttempts ?? (isReconnect || silentFail ? 1 : 3);
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          if (!isReconnect && !silentFail) {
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
              clearRacpTimeout();
              racpBusy = false;
              currentCmdMode = null;
              if (manualDisconnect || connectingInProgress) return;
              if (onDisconnected) {
                onDisconnected();
                return;
              }
              onStatus({
                supported: true,
                state: 'idle',
                deviceName,
                message: autoReconnect
                  ? `En écoute automatique · Allumez « ${deviceName} » pour vous connecter.`
                  : `${deviceName} s’est déconnecté (mise en veille).`,
              });
              scheduleReconnect();
            },
            { timeout: 10_000 }
          );
          await sleep(400);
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

      const glucoseUuid = normalizeBleUuid(GLUCOSE_SERVICE);
      const glucoseSvc = services.find((s) => normalizeBleUuid(s.uuid) === glucoseUuid);
      if (!glucoseSvc) {
        throw new Error('Service de glycémie standard (0x1808) introuvable sur cet appareil.');
      }

      saveLastGlucoseMeter(deviceName, deviceId);

      let subscribed = 0;
      racpTarget = null;
      const sortedChars = [...glucoseSvc.characteristics].sort((a, b) => {
        const rank = (u: string) => {
          const l = u.toLowerCase();
          if (l.includes('2a18')) return 0;
          if (l.includes('2a34')) return 1;
          if (l.includes('2a52')) return 2;
          return 3;
        };
        return rank(a.uuid) - rank(b.uuid);
      });

      for (const char of sortedChars) {
        const uuidLower = char.uuid.toLowerCase();
        if (uuidLower.includes('2a18')) {
          await BleClient.startNotifications(deviceId, glucoseSvc.uuid, char.uuid, (value) => {
            const reading = parseGlucoseMeasurement2A18(value, deviceName);
            if (reading) {
              syncReceivedCount++;
              if (racpBusy) {
                clearRacpTimeout();
                racpTimeout = window.setTimeout(() => {
                  if (racpBusy) {
                    finishSync(
                      `Historique lu : ${syncReceivedCount} mesure${syncReceivedCount > 1 ? 's' : ''} reçue${syncReceivedCount > 1 ? 's' : ''} depuis ${deviceName}.`
                    );
                  }
                }, 3_500);
              }
              onReading(reading);
            }
          });
          subscribed++;
        } else if (uuidLower.includes('2a34')) {
          try {
            await BleClient.startNotifications(deviceId, glucoseSvc.uuid, char.uuid, (value) => {
              const ctx = parseGlucoseContext2A34(value);
              if (ctx?.mealContext) {
                onContext(ctx.sequenceNumber, ctx.mealContext);
              }
            });
          } catch {
            // optional
          }
        } else if (uuidLower.includes('2a52')) {
          racpTarget = {
            service: glucoseSvc.uuid,
            characteristic: char.uuid,
            withResponse: Boolean(char.properties.write || !char.properties.writeWithoutResponse),
          };
          try {
            await BleClient.startNotifications(deviceId, glucoseSvc.uuid, char.uuid, handleRacpNotification);
          } catch {
            // optional
          }
        }
      }

      await sleep(450);
      connectingInProgress = false;

      if (racpTarget) {
        await sendRacpCommand(RACP_ALL_RECORDS, 'all', `Lecture automatique depuis ${deviceName}…`);
      } else {
        onStatus({
          supported: true,
          state: 'connected',
          deviceName,
          message:
            subscribed > 0
              ? `Connecté à ${deviceName}. En attente des mesures en direct (historique RACP non supporté par ce modèle).`
              : `Connecté à ${deviceName}, mais la caractéristique de glycémie (0x2A18) est indisponible.`,
        });
      }

      return true;
    } catch (err) {
      connectingInProgress = false;
      try {
        await BleClient.disconnect(deviceId);
      } catch {
        // ignore
      }
      if (!isReconnect && !silentFail) {
        throw err;
      }
      return false;
    }
  };

  try {
    const ok = await connectAndSubscribe(false);
    if (!ok && silentFail && autoReconnect) {
      onStatus({
        supported: true,
        state: 'idle',
        deviceName,
        message: `En veille · Détection automatique active pour ${deviceName} dès qu’il s’allume.`,
      });
      scheduleReconnect();
    } else if (!ok && silentFail) {
      return null;
    }

    return {
      deviceName,
      hasRacp: Boolean(racpTarget),
      requestAllRecords: () =>
        sendRacpCommand(RACP_ALL_RECORDS, 'all', `Lecture de tout l’historique de ${deviceName}…`),
      requestLatestRecord: () =>
        sendRacpCommand(RACP_LAST_RECORD, 'last', `Lecture de la dernière mesure de ${deviceName}…`),
      disconnect: () => {
        manualDisconnect = true;
        clearRacpTimeout();
        clearReconnectTimer();
        racpBusy = false;
        void BleClient.disconnect(deviceId).catch(() => undefined);
      },
    };
  } catch (err) {
    onStatus({
      supported: true,
      state: 'error',
      message: formatNativeBleError(err),
    });
    return null;
  }
}

/**
 * Watch for a saved glucose meter on Android native BLE using low-latency LE scanning.
 * As soon as the meter powers on and advertises, stop scanning, connect to its live deviceId
 * (handling MAC rotation too), pull records via RACP, and resume scanning once it turns off.
 */
async function watchNativeGlucoseMeter(
  lastId: string | null,
  lastName: string | null,
  onReading: (reading: GlucoseReading) => void,
  onContext: (seq: number, mealContext: GlucoseMealContext) => void,
  onStatus: (status: BluetoothStatus) => void,
  onSyncComplete?: (summary: GlucoseSyncSummary) => void
): Promise<GlucoseConnectionHandle | null> {
  const displayName = lastName || 'votre lecteur de glycémie';
  let stopped = false;
  let scanning = false;
  let scanToken: number | null = null;
  let connecting = false;
  let activeHandle: GlucoseConnectionHandle | null = null;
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

  const scheduleRestart = (delayMs = 2_500) => {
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

    const { ready, enabled } = await isNativeBleEnabledSilent();
    if (stopped) return;
    if (!ready) {
      onStatus({
        supported: true,
        state: 'idle',
        deviceName: lastName || undefined,
        message: `En attente des autorisations Bluetooth pour détecter « ${displayName} ».`,
      });
      scheduleRestart(5_000);
      return;
    }
    if (!enabled) {
      onStatus({
        supported: true,
        state: 'idle',
        deviceName: lastName || undefined,
        message: `Activez le Bluetooth pour détecter automatiquement « ${displayName} ».`,
      });
      scheduleRestart(4_000);
      return;
    }

    onStatus({
      supported: true,
      state: 'idle',
      deviceName: lastName || undefined,
      message: `En écoute automatique · Allumez « ${displayName} » pour vous connecter.`,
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
              if (!matchesSavedGlucoseMeter(result, lastId, lastName)) return;

              const foundId = result.device?.deviceId;
              if (!foundId) return;
              const now = Date.now();
              if ((cooldownUntil.get(foundId) ?? 0) > now) return;

              const foundName = (result.device?.name || result.localName || lastName || 'Lecteur de glycémie').trim();

              connecting = true;
              void stopScan().then(async () => {
            if (stopped) {
              connecting = false;
              return;
            }
            // Brief settle time so Android's BLE stack releases the scanner before opening GATT
            await sleep(250);
            if (stopped) {
              connecting = false;
              return;
            }
            onStatus({
              supported: true,
              state: 'connected',
              deviceName: foundName,
              message: `Appareil détecté : ${foundName} — connexion…`,
            });

            try {
              const handle = await connectNativeBluetoothGlucoseMeter(
                { deviceId: foundId, name: foundName, uuids: result.uuids || [], matched: true },
                onReading,
                onContext,
                onStatus,
                {
                  silentFail: true,
                  autoReconnect: false,
                  connectAttempts: 2,
                  onSyncComplete,
                  onDisconnected: () => {
                    activeHandle = null;
                    cooldownUntil.set(foundId, Date.now() + 3_000);
                    if (stopped) return;
                    onStatus({
                      supported: true,
                      state: 'idle',
                      deviceName: foundName,
                      message: `En écoute automatique · Allumez « ${foundName} » pour vous connecter.`,
                    });
                    scheduleRestart(1_800);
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
                scheduleRestart(2_000);
              }
            } catch {
              connecting = false;
              cooldownUntil.set(foundId, Date.now() + 2_000);
              scheduleRestart(2_500);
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
      scheduleRestart(3_500);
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
      return activeHandle?.deviceName || lastName || 'Lecteur de glycémie';
    },
    get hasRacp() {
      return Boolean(activeHandle?.hasRacp);
    },
    requestAllRecords: () => {
      if (activeHandle) {
        return activeHandle.requestAllRecords();
      }
      onStatus({
        supported: true,
        state: 'idle',
        deviceName: lastName || undefined,
        message: `En écoute automatique · Allumez « ${displayName} » pour lire l’historique.`,
      });
      return Promise.resolve();
    },
    requestLatestRecord: () => {
      if (activeHandle) {
        return activeHandle.requestLatestRecord();
      }
      onStatus({
        supported: true,
        state: 'idle',
        deviceName: lastName || undefined,
        message: `En écoute automatique · Allumez « ${displayName} » pour lire la dernière mesure.`,
      });
      return Promise.resolve();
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
 * Automatically watches for and connects to any previously paired glucose meter
 * as soon as it turns ON (uses real LE advertisement scanning on Android native
 * and Web Bluetooth getDevices + watchAdvertisements on Chrome).
 */
export async function startGlucoseAutoDetect(
  onReading: (reading: GlucoseReading) => void,
  onContext: (seq: number, mealContext: GlucoseMealContext) => void,
  onStatus: (status: BluetoothStatus) => void,
  onSyncComplete?: (summary: GlucoseSyncSummary) => void
): Promise<GlucoseConnectionHandle | null> {
  if (!getGlucoseAutoDetectEnabled()) return null;

  const lastName = getLastGlucoseMeterName();
  const lastId = getLastGlucoseMeterId();

  if (isNativeBluetoothPlatform()) {
    if (!lastId && !lastName) return null;
    try {
      return await watchNativeGlucoseMeter(
        lastId,
        lastName,
        onReading,
        onContext,
        onStatus,
        onSyncComplete
      );
    } catch {
      return null;
    }
  }

  if (!isWebBluetoothSupported() || !isBluetoothAllowedByPolicy()) return null;
  const bt = (navigator as WebBleNavigator).bluetooth;
  const hasSavedMeter = Boolean(lastName || lastId);

  if (!bt.getDevices) {
    if (hasSavedMeter) {
      onStatus({
        supported: true,
        state: 'idle',
        deviceName: lastName || undefined,
        message: `Ce navigateur ne permet pas la détection automatique de « ${lastName || 'votre lecteur'} ». Appuyez sur « Rechercher » ou utilisez l’APK Android.`,
      });
    }
    return null;
  }

  try {
    const devices = await bt.getDevices();
    if (!devices || devices.length === 0) {
      if (hasSavedMeter) {
        onStatus({
          supported: true,
          state: 'idle',
          deviceName: lastName || undefined,
          message: `Autorisation requise pour reconnecter « ${lastName || 'votre lecteur'} » automatiquement. Appuyez une fois sur « Rechercher ».`,
        });
      }
      return null;
    }

    const matched =
      (lastId && devices.find((d) => d.id === lastId)) ||
      (lastName && devices.find((d) => d.name === lastName)) ||
      devices.find((d) => isLikelyGlucoseDeviceName(d.name));

    if (!matched || !matched.gatt) {
      if (hasSavedMeter) {
        onStatus({
          supported: true,
          state: 'idle',
          deviceName: lastName || undefined,
          message: `Lecteur « ${lastName || 'enregistré'} » introuvable dans les autorisations Chrome. Appuyez sur « Rechercher ».`,
        });
      }
      return null;
    }

    return await attachToWebGlucoseDevice(matched, onReading, onContext, onStatus, {
      silentFail: true,
      autoReconnect: true,
      onSyncComplete,
    });
  } catch {
    return null;
  }
}

/**
 * Parse CSV exports from blood glucose meters (Accu-Chek, Contour, OneTouch, LibreView, etc.).
 */
export function parseGlucoseCsv(csvText: string): GlucoseEntry[] {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) return [];

  const delimiter = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
  const splitRow = (row: string) =>
    row.split(delimiter).map((cell) => cell.replace(/^"|"$/g, '').trim());

  const headers = splitRow(lines[0]).map((h) => h.toLowerCase());
  const findCol = (keywords: string[]) =>
    headers.findIndex((h) => keywords.some((kw) => h.includes(kw)));

  const dateCol = findCol(['date', 'timestamp', 'horodatage', 'jour']);
  const timeCol = findCol(['time', 'heure']);
  const valCol = findCol(['glucose', 'glyc', 'bg', 'mmol', 'mg/dl', 'valeur', 'reading']);
  const noteCol = findCol(['note', 'comment', 'contexte', 'repas', 'meal']);

  if (valCol === -1) return [];

  const headerIsMmol = headers[valCol].includes('mmol');

  const results: GlucoseEntry[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitRow(lines[i]);
    const rawCell = (cols[valCol] || '').replace(',', '.');
    const numMatch = rawCell.match(/(\d+(?:\.\d+)?)/);
    if (!numMatch) continue;
    const rawVal = parseFloat(numMatch[1]);
    if (!Number.isFinite(rawVal) || rawVal <= 0) continue;

    const isMmol = headerIsMmol || rawCell.toLowerCase().includes('mmol') || rawVal < 35;
    const valueMgDl = isMmol ? mmolToMgDl(rawVal) : Math.round(rawVal);
    if (valueMgDl < 15 || valueMgDl > 800) continue;

    let isoDate = new Date().toISOString();
    if (dateCol >= 0 && cols[dateCol]) {
      const dateStr = cols[dateCol];
      const timeStr = timeCol >= 0 && timeCol !== dateCol && cols[timeCol] ? ` ${cols[timeCol]}` : '';
      const parsed = Date.parse(`${dateStr}${timeStr}`);
      if (!Number.isNaN(parsed)) {
        isoDate = new Date(parsed).toISOString();
      }
    }

    const rawNote = noteCol >= 0 ? cols[noteCol] : '';
    const lowerNote = (rawNote || '').toLowerCase();
    let mealContext: GlucoseMealContext | undefined;
    if (lowerNote.includes('jeun') || lowerNote.includes('fast')) mealContext = 'fasting';
    else if (lowerNote.includes('avant') || lowerNote.includes('before') || lowerNote.includes('pre')) {
      mealContext = 'before-meal';
    } else if (lowerNote.includes('après') || lowerNote.includes('apres') || lowerNote.includes('after') || lowerNote.includes('post')) {
      mealContext = 'after-meal';
    } else if (lowerNote.includes('coucher') || lowerNote.includes('bed')) mealContext = 'bedtime';

    results.push({
      id: `glu_csv_${Date.now()}_${i}`,
      date: isoDate,
      valueMgDl,
      mealContext,
      source: 'csv-import',
      deviceName: 'Import CSV',
      note: rawNote || undefined,
    });
  }

  return results;
}
