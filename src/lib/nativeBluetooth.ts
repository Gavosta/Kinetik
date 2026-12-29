import { Capacitor } from '@capacitor/core';
import {
  BleClient,
  ScanMode,
  numberToUUID,
  type ScanResult,
} from '@capacitor-community/bluetooth-le';

let initPromise: Promise<void> | null = null;

export interface DiscoveredBleDevice {
  deviceId: string;
  name: string;
  rssi?: number;
  uuids: string[];
  matched: boolean;
}

export function isNativeBluetoothPlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function normalizeBleUuid(uuid: number | string): string {
  if (typeof uuid === 'number') {
    return numberToUUID(uuid).toLowerCase();
  }
  const lower = uuid.toLowerCase();
  if (/^[0-9a-f]{4}$/.test(lower)) {
    return `0000${lower}-0000-1000-8000-00805f9b34fb`;
  }
  return lower;
}

export const BLE_GLUCOSE_SERVICE_UUID = '00001808-0000-1000-8000-00805f9b34fb';
export const BLE_WEIGHT_SCALE_SERVICE_UUID = '0000181d-0000-1000-8000-00805f9b34fb';
export const BLE_BODY_COMP_SERVICE_UUID = '0000181b-0000-1000-8000-00805f9b34fb';

// Brands/tokens that are dedicated blood glucose meters or CGMs (excluding dual-product brands like Beurer/Omron)
const DEDICATED_GLUCOSE_NAME_TOKENS = [
  'contour',
  'accu-chek',
  'accuchek',
  'onetouch',
  'verio',
  'freestyle',
  'caresens',
  'gluco',
  'vivachek',
  'dexcom',
  'relion',
  'fora',
  'agamatrix',
  'dario',
  'ascensia',
  'bayer',
  'roche',
  'bgm',
];

export function isDedicatedGlucoseMeterName(name?: string | null): boolean {
  if (!name) return false;
  const lower = name.trim().toLowerCase();
  return DEDICATED_GLUCOSE_NAME_TOKENS.some((token) => lower.includes(token));
}

export function isGlucoseOnlyAdvertisedDevice(name?: string | null, uuids?: string[]): boolean {
  const normalized = (uuids || []).map((u) => normalizeBleUuid(u));
  const hasScaleService =
    normalized.includes(BLE_WEIGHT_SCALE_SERVICE_UUID) ||
    normalized.includes(BLE_BODY_COMP_SERVICE_UUID);
  if (hasScaleService) return false;
  if (normalized.includes(BLE_GLUCOSE_SERVICE_UUID)) return true;
  return isDedicatedGlucoseMeterName(name);
}

export function isWebBluetoothApiAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

export function isAnyBluetoothSupported(): boolean {
  return isNativeBluetoothPlatform() || isWebBluetoothApiAvailable();
}

export async function ensureNativeBleReady(): Promise<void> {
  if (!isNativeBluetoothPlatform()) {
    throw new Error('Le Bluetooth natif est disponible uniquement dans l’application mobile.');
  }

  if (!initPromise) {
    initPromise = (async () => {
      await BleClient.initialize({ androidNeverForLocation: true });
      try {
        await BleClient.setDisplayStrings({
          scanning: 'Recherche Bluetooth…',
          cancel: 'Annuler',
          availableDevices: 'Appareils à proximité',
          noDeviceFound: 'Aucun appareil trouvé',
        });
      } catch {
        // optional on some platforms
      }
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }

  await initPromise;

  const enabled = await BleClient.isEnabled();
  if (!enabled) {
    try {
      await BleClient.requestEnable();
    } catch {
      throw new Error(
        'Le Bluetooth est désactivé. Activez-le dans les réglages de votre téléphone puis réessayez.'
      );
    }
    const stillDisabled = !(await BleClient.isEnabled());
    if (stillDisabled) {
      throw new Error(
        'Le Bluetooth est désactivé. Activez-le dans les réglages de votre téléphone puis réessayez.'
      );
    }
  }
}

let bleScanChain: Promise<void> = Promise.resolve();
let activeBleScanToken = 0;

/**
 * Serializes Android's single global LE scan across modules (Scale, Glucose, Picker)
 * so a stale stopLEScan() from one module can never cancel a newer scan from another.
 */
export function enqueueExclusiveBleScanStart(
  onToken: (token: number) => void,
  startFn: (isStillOwner: () => boolean) => Promise<void>
): Promise<void> {
  const token = ++activeBleScanToken;
  onToken(token);
  const isStillOwner = () => token === activeBleScanToken;
  const next = bleScanChain.then(async () => {
    if (!isStillOwner()) return;
    try {
      await BleClient.stopLEScan();
    } catch {
      // ignore if no scan was active
    }
    if (!isStillOwner()) return;
    // Brief settle window so Android's BLE stack releases the previous scanner cleanly
    await new Promise((r) => window.setTimeout(r, 150));
    if (!isStillOwner()) return;
    await startFn(isStillOwner);
  });
  bleScanChain = next.catch(() => undefined);
  return next;
}

export function stopOwnedBleScan(token: number | null): Promise<void> {
  if (token === null || token !== activeBleScanToken) {
    return Promise.resolve();
  }
  activeBleScanToken++;
  const next = bleScanChain.then(async () => {
    try {
      await BleClient.stopLEScan();
    } catch {
      // ignore if already stopped
    }
  });
  bleScanChain = next.catch(() => undefined);
  return next;
}

export async function startNativeBleScan(
  options: {
    matchDevice: (result: ScanResult) => boolean;
    onDevice: (device: DiscoveredBleDevice) => void;
    onError: (err: unknown) => void;
  }
): Promise<() => Promise<void>> {
  await ensureNativeBleReady();

  let stopped = false;
  let scanToken: number | null = null;

  const stop = async () => {
    if (stopped) return;
    stopped = true;
    const token = scanToken;
    scanToken = null;
    await stopOwnedBleScan(token);
  };

  try {
    await enqueueExclusiveBleScanStart(
      (token) => {
        scanToken = token;
      },
      async (isStillOwner) => {
        if (stopped || !isStillOwner()) return;
        await BleClient.requestLEScan(
          {
            allowDuplicates: false,
            scanMode: ScanMode.SCAN_MODE_LOW_LATENCY,
          },
          (result) => {
            if (stopped || !isStillOwner()) return;
            const deviceId = result.device?.deviceId;
            if (!deviceId) return;
            const rawName = (result.device?.name || result.localName || '').trim();
            const uuids = (result.uuids || []).map((u) => u.toLowerCase());
            const matched = options.matchDevice(result);

            // Skip completely unnamed devices that don't match any expected service
            if (!rawName && !matched) return;

            options.onDevice({
              deviceId,
              name: rawName || `Appareil BLE (${deviceId.slice(-5)})`,
              rssi: typeof result.rssi === 'number' ? result.rssi : undefined,
              uuids,
              matched,
            });
          }
        );
      }
    );
  } catch (err) {
    stopped = true;
    scanToken = null;
    options.onError(err);
  }

  return stop;
}

export function formatNativeBleError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();

  if (lower.includes('permission') || lower.includes('denied')) {
    return 'Autorisation Bluetooth refusée. Autorisez « Appareils à proximité » dans les paramètres Android de Kinetik.';
  }
  if (lower.includes('location')) {
    return 'La localisation doit être activée sur votre version d’Android pour détecter les appareils Bluetooth.';
  }
  if (lower.includes('disabled') || lower.includes('not enabled') || lower.includes('powered off')) {
    return 'Le Bluetooth est désactivé. Activez-le sur votre téléphone puis réessayez.';
  }
  if (lower.includes('cancel') || lower.includes('abort')) {
    return 'Connexion Bluetooth annulée.';
  }
  if (lower.includes('disconnect') || lower.includes('connection failed') || lower.includes('status 133')) {
    return 'La connexion Bluetooth a été interrompue. Vérifiez que l’appareil est allumé et proche du téléphone.';
  }
  return raw ? `Erreur Bluetooth : ${raw}` : 'Impossible de se connecter à l’appareil Bluetooth.';
}

export { BleClient };
