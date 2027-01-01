import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Bluetooth,
  Check,
  CheckSquare,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Plus,
  Trash2,
} from 'lucide-react';
import type {
  BodyMeasurementEntry,
  GlucoseEntry,
  GlucoseUnit,
  UserProfile,
  WeightEntry,
} from '../types';
import type { GlucoseReading } from '../lib/bluetoothGlucose';
import { GlucoseSection } from './GlucoseSection';
import { MeasurementsSection } from './MeasurementsSection';
import {
  type BluetoothConnectionHandle,
  type BluetoothStatus,
  type ScaleReading,
  clearLastScale,
  connectBluetoothScale,
  connectNativeBluetoothScale,
  getLastScaleName,
  getScaleAutoDetectEnabled,
  isBluetoothAllowedByPolicy,
  isBluetoothSupported,
  isLikelyScaleScanResult,
  parseScaleCsv,
  setScaleAutoDetectEnabled,
  startScaleAutoDetect,
} from '../lib/bluetoothScale';
import {
  type DiscoveredBleDevice,
  isGlucoseOnlyAdvertisedDevice,
  isNativeBluetoothPlatform,
} from '../lib/nativeBluetooth';
import { NativeBlePickerModal } from './NativeBlePickerModal';
import { exportWeightEntriesDetailedCsv } from '../lib/exportHealthCsv';
import {
  bmiLabel,
  calcBmi,
  cmToUnit,
  formatDateShort,
  formatLengthFromCm,
  formatWeight,
  generateId,
  kgToUnit,
  lengthUnitLabel,
  unitToCm,
  unitToKg,
} from '../lib/utils';

interface ScaleViewProps {
  weights: WeightEntry[];
  glucose: GlucoseEntry[];
  measurements: BodyMeasurementEntry[];
  profile: UserProfile;
  onAddWeight: (entry: WeightEntry) => void;
  onBulkAddWeights: (entries: WeightEntry[]) => void;
  onDeleteWeight: (id: string) => void;
  onDeleteWeights: (ids: string[]) => void;
  onAddGlucose: (entry: GlucoseEntry) => void;
  onBulkAddGlucose: (entries: GlucoseEntry[]) => void;
  onDeleteGlucose: (id: string) => void;
  onDeleteGlucoseBulk: (ids: string[]) => void;
  onAddMeasurement: (entry: BodyMeasurementEntry) => void;
  onUpdateMeasurement: (entry: BodyMeasurementEntry) => void;
  onDeleteMeasurement: (id: string) => void;
  onUpdateProfile: (profile: UserProfile) => void;
  healthTab?: 'scale' | 'glucose' | 'measurements';
  onChangeHealthTab?: (tab: 'scale' | 'glucose' | 'measurements') => void;
  glucoseBtProps: {
    btStatus: BluetoothStatus;
    liveReading: GlucoseReading | null;
    pairedDeviceName: string | null;
    autoDetectEnabled: boolean;
    onToggleAutoDetect: (enabled: boolean) => void;
    onConnectWeb: () => void;
    onConnectNative: (device: DiscoveredBleDevice) => void;
    onDisconnect: () => void;
    onRequestAllRecords: () => void;
    onRequestLatestRecord: () => void;
    onForgetDevice: () => void;
    onPauseAutoDetect?: () => void;
    onResumeAutoDetect?: () => void;
  };
}

type RangeFilter = '7d' | '30d' | '90d' | 'all';

const SOURCE_LABEL: Record<WeightEntry['source'], string> = {
  manual: 'Saisie manuelle',
  'bluetooth-renpho': 'Renpho BLE',
  'bluetooth-ww': 'Weight Watchers BLE',
  'bluetooth-ble': 'Balance BLE',
  'csv-import': 'Import CSV',
};

export function ScaleView({
  weights,
  glucose,
  measurements,
  profile,
  onAddWeight,
  onBulkAddWeights,
  onDeleteWeight,
  onDeleteWeights,
  onAddGlucose,
  onBulkAddGlucose,
  onDeleteGlucose,
  onDeleteGlucoseBulk,
  onAddMeasurement,
  onUpdateMeasurement,
  onDeleteMeasurement,
  onUpdateProfile,
  healthTab: controlledHealthTab,
  onChangeHealthTab,
  glucoseBtProps,
}: ScaleViewProps) {
  const [localHealthTab, setLocalHealthTab] = useState<'scale' | 'glucose' | 'measurements'>('scale');
  const healthTab = controlledHealthTab ?? localHealthTab;
  const setHealthTab = (next: 'scale' | 'glucose' | 'measurements') => {
    setLocalHealthTab(next);
    onChangeHealthTab?.(next);
  };
  const glucoseUnit: GlucoseUnit = profile.glucoseUnit || 'mmol/L';
  const [btStatus, setBtStatus] = useState<BluetoothStatus>(() => {
    const supported = isBluetoothSupported();
    const isNative = isNativeBluetoothPlatform();
    const allowed = isNative || isBluetoothAllowedByPolicy();
    return {
      supported,
      blockedByPolicy: supported && !allowed,
      state: 'idle',
    };
  });
  const [blePickerOpen, setBlePickerOpen] = useState(false);
  const [liveReading, setLiveReading] = useState<ScaleReading | null>(null);
  const [pairedScaleName, setPairedScaleName] = useState<string | null>(() => getLastScaleName());
  const [scaleAutoDetect, setScaleAutoDetect] = useState<boolean>(() => getScaleAutoDetectEnabled());
  const btHandleRef = useRef<BluetoothConnectionHandle | null>(null);
  const scaleAutoDetectRef = useRef(scaleAutoDetect);
  const scalePickerOpenRef = useRef(false);
  const scaleSelectedFromPickerRef = useRef(false);
  const profileUnitRef = useRef(profile.unit);
  const onAddWeightRef = useRef(onAddWeight);
  const lastAutoSaveRef = useRef<{
    weightKg: number;
    savedAt: number;
    lastPacketAt: number;
  } | null>(null);
  const pendingUnstableRef = useRef<{
    reading: ScaleReading;
    firstSeenAt: number;
    lastSeenAt: number;
  } | null>(null);
  const stabilizeFallbackTimerRef = useRef<number | null>(null);
  const csvRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    scaleAutoDetectRef.current = scaleAutoDetect;
  }, [scaleAutoDetect]);
  useEffect(() => {
    profileUnitRef.current = profile.unit;
  }, [profile.unit]);
  useEffect(() => {
    onAddWeightRef.current = onAddWeight;
  }, [onAddWeight]);

  const [range, setRange] = useState<RangeFilter>('30d');
  const [importNotice, setImportNotice] = useState<string | null>(null);

  // Manual entry form
  const [weightInput, setWeightInput] = useState('');
  const [bodyFatInput, setBodyFatInput] = useState('');
  const [muscleInput, setMuscleInput] = useState('');
  const [waterInput, setWaterInput] = useState('');
  const [visceralInput, setVisceralInput] = useState('');
  const [bmrInput, setBmrInput] = useState('');
  const [dateInput, setDateInput] = useState(new Date().toISOString().slice(0, 10));
  const [manualError, setManualError] = useState<string | null>(null);

  // Profile editor toggle
  const lengthUnit = profile.lengthUnit ?? 'cm';
  const [editingProfile, setEditingProfile] = useState(false);
  const [heightInput, setHeightInput] = useState(String(cmToUnit(profile.heightCm, lengthUnit)));
  const [targetInput, setTargetInput] = useState(String(kgToUnit(profile.targetWeightKg, profile.unit)));

  // Multi-selection delete mode for weigh-ins
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmDeleteBulk, setConfirmDeleteBulk] = useState(false);

  useEffect(() => {
    return () => {
      if (stabilizeFallbackTimerRef.current !== null) {
        window.clearTimeout(stabilizeFallbackTimerRef.current);
        stabilizeFallbackTimerRef.current = null;
      }
      btHandleRef.current?.disconnect();
    };
  }, []);

  const sortedAsc = useMemo(
    () => [...weights].sort((a, b) => a.date.localeCompare(b.date)),
    [weights]
  );

  const latest = sortedAsc[sortedAsc.length - 1] || null;
  const first = sortedAsc[0] || null;

  const filteredChart = useMemo(() => {
    const now = Date.now();
    const days = range === '7d' ? 7 : range === '30d' ? 30 : range === '90d' ? 90 : Infinity;
    const cutoff = days === Infinity ? 0 : now - days * 86400000;
    const rows = sortedAsc
      .filter((w) => new Date(w.date).getTime() >= cutoff)
      .map((w) => ({
        dateLabel: formatDateShort(w.date),
        weight: kgToUnit(w.weightKg, profile.unit),
        bodyFat: w.bodyFatPct,
      }));
    const win = 5;
    return rows.map((row, idx) => {
      const start = Math.max(0, idx - win + 1);
      const slice = rows.slice(start, idx + 1);
      const avg = slice.reduce((acc, r) => acc + r.weight, 0) / slice.length;
      return {
        ...row,
        movingAvg: rows.length >= 4 ? Number(avg.toFixed(1)) : undefined,
      };
    });
  }, [sortedAsc, range, profile.unit]);

  const bmi = latest ? calcBmi(latest.weightKg, profile.heightCm) : 0;
  const totalDelta = latest && first ? latest.weightKg - first.weightKg : 0;
  const targetDelta = latest ? latest.weightKg - profile.targetWeightKg : 0;

  const clearStabilizeFallbackTimer = useRef(() => {
    if (stabilizeFallbackTimerRef.current !== null) {
      window.clearTimeout(stabilizeFallbackTimerRef.current);
      stabilizeFallbackTimerRef.current = null;
    }
  }).current;

  const commitAutoSaveWeight = useRef((reading: ScaleReading) => {
    const now = Date.now();
    const prev = lastAutoSaveRef.current;

    const isDifferentPerson =
      prev !== null && Math.abs(reading.weightKg - prev.weightKg) > 5;
    const stillOnScale = prev !== null && now - prev.lastPacketAt < 10_000;
    const sameRecentWeight =
      prev !== null &&
      now - prev.savedAt < 25_000 &&
      Math.abs(reading.weightKg - prev.weightKg) <= 0.5;

    clearStabilizeFallbackTimer();
    pendingUnstableRef.current = null;

    if (prev && !isDifferentPerson && (stillOnScale || sameRecentWeight)) {
      prev.lastPacketAt = now;
      return;
    }

    lastAutoSaveRef.current = {
      weightKg: reading.weightKg,
      savedAt: now,
      lastPacketAt: now,
    };

    onAddWeightRef.current({
      id: generateId('wt'),
      date: new Date().toISOString(),
      weightKg: reading.weightKg,
      bodyFatPct: reading.bodyFatPct,
      muscleMassKg: reading.muscleMassKg,
      waterPct: reading.waterPct,
      bmrKcal: reading.bmrKcal,
      boneMassKg: reading.boneMassKg,
      source: reading.source,
      deviceName: reading.deviceName,
    });
    const formatted = formatWeight(reading.weightKg, profileUnitRef.current);
    setLiveReading((cur) => (cur ? { ...cur, stabilized: true } : cur));
    setBtStatus((prevStatus) => ({
      ...prevStatus,
      state: 'connected',
      deviceName: reading.deviceName,
      message: `Pesée ajoutée automatiquement depuis ${reading.deviceName} : ${formatted}`,
    }));
    setImportNotice(`Pesée enregistrée automatiquement : ${formatted}`);
    window.setTimeout(() => setImportNotice(null), 3500);
  }).current;

  const handleScaleReading = useRef((reading: ScaleReading) => {
    setLiveReading(reading);
    setPairedScaleName(reading.deviceName);
    const now = Date.now();

    if (reading.stabilized) {
      commitAutoSaveWeight(reading);
      return;
    }

    // Track repeated/frozen unstable readings in case the scale omits or drops its final stabilized packet
    if (lastAutoSaveRef.current) {
      lastAutoSaveRef.current.lastPacketAt = now;
    }
    const pending = pendingUnstableRef.current;
    if (pending && Math.abs(reading.weightKg - pending.reading.weightKg) <= 0.11) {
      pending.lastSeenAt = now;
      pending.reading = {
        ...pending.reading,
        weightKg: reading.weightKg,
        bodyFatPct: reading.bodyFatPct ?? pending.reading.bodyFatPct,
        muscleMassKg: reading.muscleMassKg ?? pending.reading.muscleMassKg,
        waterPct: reading.waterPct ?? pending.reading.waterPct,
        bmrKcal: reading.bmrKcal ?? pending.reading.bmrKcal,
        boneMassKg: reading.boneMassKg ?? pending.reading.boneMassKg,
        stabilized: reading.stabilized,
        deviceName: reading.deviceName,
        source: reading.source,
      };
      if (now - pending.firstSeenAt >= 2_000) {
        commitAutoSaveWeight({ ...pending.reading, stabilized: true });
      }
      return;
    }

    pendingUnstableRef.current = {
      reading,
      firstSeenAt: now,
      lastSeenAt: now,
    };
    clearStabilizeFallbackTimer();
    stabilizeFallbackTimerRef.current = window.setTimeout(() => {
      const current = pendingUnstableRef.current;
      if (current && current.reading.weightKg >= 20 && Date.now() - current.firstSeenAt >= 2_200) {
        commitAutoSaveWeight({ ...current.reading, stabilized: true });
      }
    }, 2_400);
  }).current;

  const handleScaleStatus = useRef((status: BluetoothStatus) => {
    if (status.deviceName) {
      setPairedScaleName(getLastScaleName() || status.deviceName);
    }
    // If the scale disconnected / went to sleep right after sending a frozen weight, save it
    if (status.state === 'idle' && pendingUnstableRef.current) {
      const pending = pendingUnstableRef.current;
      if (pending.reading.weightKg >= 20 && Date.now() - pending.lastSeenAt <= 10_000) {
        commitAutoSaveWeight({ ...pending.reading, stabilized: true });
      }
    }
    setBtStatus(status);
  }).current;

  const launchScaleAutoDetect = useRef(async () => {
    if (!scaleAutoDetectRef.current || scalePickerOpenRef.current || btHandleRef.current) return;
    const handle = await startScaleAutoDetect(handleScaleReading, handleScaleStatus);
    if (!scaleAutoDetectRef.current || scalePickerOpenRef.current) {
      handle?.disconnect();
      return;
    }
    if (handle && !btHandleRef.current) {
      btHandleRef.current = handle;
    } else if (handle) {
      handle.disconnect();
    }
  }).current;

  // Automatically watch for the saved smart scale while viewing Santé -> Balance
  useEffect(() => {
    if (healthTab !== 'scale' || !scaleAutoDetect) {
      btHandleRef.current?.disconnect();
      btHandleRef.current = null;
      return;
    }

    let cancelled = false;

    void startScaleAutoDetect(handleScaleReading, handleScaleStatus).then((handle) => {
      if (cancelled || !scaleAutoDetectRef.current || scalePickerOpenRef.current) {
        handle?.disconnect();
        return;
      }
      if (handle) {
        btHandleRef.current = handle;
      }
    });

    return () => {
      cancelled = true;
      btHandleRef.current?.disconnect();
      btHandleRef.current = null;
    };
  }, [healthTab, scaleAutoDetect, handleScaleReading, handleScaleStatus]);

  const handleSelectNativeScale = async (device: DiscoveredBleDevice) => {
    scaleSelectedFromPickerRef.current = true;
    scalePickerOpenRef.current = false;
    setBlePickerOpen(false);
    btHandleRef.current?.disconnect();
    btHandleRef.current = null;

    if (isGlucoseOnlyAdvertisedDevice(device.name, device.uuids)) {
      setBtStatus({
        supported: true,
        state: 'error',
        message: `« ${device.name} » est un lecteur de glycémie, pas une balance. Connectez-le dans l’onglet Santé → Glycémie.`,
      });
      return;
    }

    const handle = await connectNativeBluetoothScale(
      device,
      handleScaleReading,
      handleScaleStatus,
      {
        onDisconnected: () => {
          btHandleRef.current = null;
          if (scaleAutoDetectRef.current && !scalePickerOpenRef.current) {
            window.setTimeout(() => {
              void launchScaleAutoDetect();
            }, 1_200);
          } else {
            setBtStatus({
              supported: true,
              state: 'idle',
              deviceName: device.name,
              message: `${device.name} s’est mise en veille.`,
            });
          }
        },
      }
    );
    btHandleRef.current = handle;
    if (handle) {
      setPairedScaleName(handle.deviceName);
    }
  };

  const handleCloseNativeScalePicker = () => {
    scalePickerOpenRef.current = false;
    setBlePickerOpen(false);
    if (!scaleSelectedFromPickerRef.current && scaleAutoDetectRef.current && getLastScaleName()) {
      void launchScaleAutoDetect();
    }
    scaleSelectedFromPickerRef.current = false;
  };

  const handleToggleScaleAutoDetect = (next: boolean) => {
    setScaleAutoDetectEnabled(next);
    setScaleAutoDetect(next);
    if (!next) {
      btHandleRef.current?.disconnect();
      btHandleRef.current = null;
    }
  };

  const handleForgetScale = () => {
    btHandleRef.current?.disconnect();
    btHandleRef.current = null;
    clearLastScale();
    setPairedScaleName(null);
    setLiveReading(null);
    setBtStatus({
      supported: isBluetoothSupported(),
      state: 'idle',
      message: 'Balance dissociée. Vous pouvez appairer une nouvelle balance.',
    });
  };

  const handleConnect = async () => {
    const activelyConnected = btStatus.state === 'connected' || btStatus.state === 'reading';
    if (btHandleRef.current && activelyConnected) {
      btHandleRef.current.disconnect();
      btHandleRef.current = null;
      setLiveReading(null);
      setBtStatus({
        supported: isBluetoothSupported(),
        state: 'idle',
        deviceName: pairedScaleName || undefined,
        message: 'Balance déconnectée.',
      });
      return;
    }

    if (isNativeBluetoothPlatform()) {
      scaleSelectedFromPickerRef.current = false;
      scalePickerOpenRef.current = true;
      btHandleRef.current?.disconnect();
      btHandleRef.current = null;
      setBlePickerOpen(true);
      return;
    }

    btHandleRef.current?.disconnect();
    btHandleRef.current = null;
    const handle = await connectBluetoothScale(handleScaleReading, handleScaleStatus);
    btHandleRef.current = handle;
    if (handle) {
      setPairedScaleName(handle.deviceName);
    }
  };

  const handleSaveLiveReading = () => {
    if (!liveReading) return;
    clearStabilizeFallbackTimer();
    pendingUnstableRef.current = null;
    const now = Date.now();
    lastAutoSaveRef.current = {
      weightKg: liveReading.weightKg,
      savedAt: now,
      lastPacketAt: now,
    };
    onAddWeight({
      id: generateId('wt'),
      date: new Date().toISOString(),
      weightKg: liveReading.weightKg,
      bodyFatPct: liveReading.bodyFatPct,
      muscleMassKg: liveReading.muscleMassKg,
      waterPct: liveReading.waterPct,
      bmrKcal: liveReading.bmrKcal,
      source: liveReading.source,
      deviceName: liveReading.deviceName,
    });
    setImportNotice(`Pesée de ${formatWeight(liveReading.weightKg, profile.unit)} enregistrée.`);
    window.setTimeout(() => setImportNotice(null), 3000);
  };

  const handleCsvUpload = async (file?: File) => {
    if (!file) return;
    setImportNotice(null);
    try {
      const text = await file.text();
      const parsed = parseScaleCsv(text);
      if (parsed.length === 0) {
        setImportNotice('Aucune colonne de poids reconnue dans ce CSV (attendu : Date, Poids/Weight).');
        return;
      }
      onBulkAddWeights(parsed);
      setImportNotice(`${parsed.length} mesure${parsed.length > 1 ? 's' : ''} importée${parsed.length > 1 ? 's' : ''} depuis ${file.name}.`);
    } catch {
      setImportNotice('Impossible de lire le fichier CSV.');
    } finally {
      if (csvRef.current) csvRef.current.value = '';
    }
  };

  const handleExportCsv = async () => {
    if (weights.length === 0) {
      setImportNotice('Aucune pesée à exporter.');
      window.setTimeout(() => setImportNotice(null), 3000);
      return;
    }
    try {
      const result = await exportWeightEntriesDetailedCsv(weights, profile);
      if (result.method === 'cancelled') return;
      setImportNotice(
        result.method === 'shared'
          ? `${result.count} pesée${result.count > 1 ? 's' : ''} détaillée${result.count > 1 ? 's' : ''} prête${result.count > 1 ? 's' : ''} à être partagée${result.count > 1 ? 's' : ''}.`
          : `Export détaillé téléchargé (${result.count} pesée${result.count > 1 ? 's' : ''}).`
      );
      window.setTimeout(() => setImportNotice(null), 3500);
    } catch {
      setImportNotice('Impossible d’exporter les données de balance.');
      window.setTimeout(() => setImportNotice(null), 3500);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const wVal = parseFloat(weightInput.replace(',', '.'));
    if (!Number.isFinite(wVal) || wVal <= 0) {
      setManualError(`Indiquez un poids valide en ${profile.unit}.`);
      return;
    }
    setManualError(null);
    const weightKg = unitToKg(wVal, profile.unit);
    const parseOpt = (v: string) => {
      const n = parseFloat(v.replace(',', '.'));
      return Number.isFinite(n) && n > 0 ? n : undefined;
    };

    onAddWeight({
      id: generateId('wt'),
      date: new Date(`${dateInput}T08:00:00`).toISOString(),
      weightKg,
      bodyFatPct: parseOpt(bodyFatInput),
      muscleMassKg: parseOpt(muscleInput) ? unitToKg(parseOpt(muscleInput)!, profile.unit) : undefined,
      waterPct: parseOpt(waterInput),
      visceralFat: parseOpt(visceralInput),
      bmrKcal: parseOpt(bmrInput),
      source: 'manual',
    });

    setWeightInput('');
    setBodyFatInput('');
    setMuscleInput('');
    setWaterInput('');
    setVisceralInput('');
    setBmrInput('');
  };

  const handleSaveProfile = () => {
    const hRaw = parseFloat(heightInput.replace(',', '.'));
    const hCm = Number.isFinite(hRaw) ? unitToCm(hRaw, lengthUnit) : NaN;
    const t = parseFloat(targetInput.replace(',', '.'));
    onUpdateProfile({
      ...profile,
      heightCm: Number.isFinite(hCm) && hCm > 100 && hCm < 250 ? Math.round(hCm) : profile.heightCm,
      targetWeightKg: Number.isFinite(t) && t > 25 ? unitToKg(t, profile.unit) : profile.targetWeightKg,
    });
    setEditingProfile(false);
  };

  const isConnected = btStatus.state === 'connected' || btStatus.state === 'reading';

  const historyDesc = useMemo(() => [...sortedAsc].reverse(), [sortedAsc]);
  const allWeightsSelected =
    historyDesc.length > 0 && historyDesc.every((w) => selectedIds.includes(w.id));

  const toggleSelectWeight = (id: string) => {
    setConfirmDeleteBulk(false);
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds([]);
    setConfirmDeleteBulk(false);
  };

  const toggleSelectAllWeights = () => {
    setConfirmDeleteBulk(false);
    if (allWeightsSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(historyDesc.map((w) => w.id));
    }
  };

  const handleConfirmDeleteWeights = () => {
    if (selectedIds.length === 0) return;
    onDeleteWeights(selectedIds);
    exitSelectMode();
  };


  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <img
              src="/assets/aistudio/t_l_chargement__1__596b8ae5.webp"
              alt=""
              aria-hidden="true"
              className="w-7 h-7 sm:w-8 sm:h-8 object-contain shrink-0"
            />
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#111827]">
              Santé
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 bg-[#F3F4F6] rounded-xl">
            <button
              type="button"
              onClick={() => setHealthTab('scale')}
              className={`h-8 px-3 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                healthTab === 'scale'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Balance
            </button>
            <button
              type="button"
              onClick={() => setHealthTab('glucose')}
              className={`h-8 px-3 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                healthTab === 'glucose'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Glycémie
            </button>
            <button
              type="button"
              onClick={() => setHealthTab('measurements')}
              className={`h-8 px-3 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                healthTab === 'measurements'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Mensurations
            </button>
          </div>

          {healthTab === 'scale' && (
            <button
              type="button"
              onClick={() => {
                setHeightInput(String(cmToUnit(profile.heightCm, lengthUnit)));
                setTargetInput(String(kgToUnit(profile.targetWeightKg, profile.unit)));
                setEditingProfile((v) => !v);
              }}
              className="h-10 px-3.5 rounded-xl bg-white border border-[#E5E9F0] text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] cursor-pointer whitespace-nowrap"
            >
              Objectif & taille
            </button>
          )}
        </div>
      </div>

      {healthTab === 'glucose' ? (
        <GlucoseSection
          entries={glucose}
          unit={glucoseUnit}
          onChangeUnit={(nextUnit) => onUpdateProfile({ ...profile, glucoseUnit: nextUnit })}
          onAddEntry={onAddGlucose}
          onBulkAddEntries={onBulkAddGlucose}
          onDeleteEntry={onDeleteGlucose}
          onDeleteEntries={onDeleteGlucoseBulk}
          isNativePlatform={isNativeBluetoothPlatform()}
          {...glucoseBtProps}
        />
      ) : healthTab === 'measurements' ? (
        <MeasurementsSection
          entries={measurements}
          lengthUnit={lengthUnit}
          onAddEntry={onAddMeasurement}
          onUpdateEntry={onUpdateMeasurement}
          onDeleteEntry={onDeleteMeasurement}
        />
      ) : (
        <>

      {/* Editable Profile Strip */}
      {editingProfile && (
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4 flex flex-wrap items-end gap-4">
          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Taille ({lengthUnitLabel(lengthUnit)})
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={heightInput}
              onChange={(e) => setHeightInput(e.target.value)}
              className="w-28 h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Poids cible ({profile.unit})
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={targetInput}
              onChange={(e) => setTargetInput(e.target.value)}
              className="w-28 h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm"
            />
          </div>
          <button
            type="button"
            onClick={handleSaveProfile}
            className="h-10 px-4 rounded-xl bg-[#111827] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Check className="w-4 h-4" />
            Appliquer
          </button>
        </div>
      )}

      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <span className="text-xs text-[#6B7280]">Poids actuel</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {latest ? formatWeight(latest.weightKg, profile.unit) : '—'}
          </p>
          {latest && (
            <p className="text-xs text-[#6B7280] mt-1 tabular-nums">
              {totalDelta === 0
                ? 'Première mesure'
                : `${totalDelta > 0 ? '+' : ''}${kgToUnit(totalDelta, profile.unit).toLocaleString('fr-FR')} ${profile.unit} depuis le début`}
            </p>
          )}
        </div>
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <span className="text-xs text-[#6B7280]">Objectif</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {formatWeight(profile.targetWeightKg, profile.unit)}
          </p>
          {latest && (
            <p className="text-xs text-[#6B7280] mt-1 tabular-nums">
              {Math.abs(targetDelta) < 0.2
                ? 'Objectif atteint'
                : `${targetDelta > 0 ? 'À perdre' : 'Écart'} : ${Math.abs(kgToUnit(targetDelta, profile.unit)).toLocaleString('fr-FR')} ${profile.unit}`}
            </p>
          )}
        </div>
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <span className="text-xs text-[#6B7280]">IMC ({formatLengthFromCm(profile.heightCm, lengthUnit)})</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {bmi > 0 ? bmi.toLocaleString('fr-FR') : '—'}
          </p>
          <p className="text-xs text-[#6B7280] mt-1">{bmiLabel(bmi)}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <span className="text-xs text-[#6B7280]">Masse grasse</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {latest?.bodyFatPct ? `${latest.bodyFatPct.toLocaleString('fr-FR')} %` : '—'}
          </p>
          <p className="text-xs text-[#6B7280] mt-1">
            {latest?.muscleMassKg ? `Muscle : ${formatWeight(latest.muscleMassKg, profile.unit)}` : 'Compatible impédance'}
          </p>
        </div>
      </div>

      {/* Bluetooth Connection Panel */}
      <div className="bg-white rounded-2xl border border-[#E5E9F0] divide-y divide-[#F1F4F8] overflow-hidden">
        <div className="px-3.5 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                isConnected
                  ? 'bg-[#DCFCE7] text-[#15803D]'
                  : btStatus.blockedByPolicy
                  ? 'bg-[#FFFBEB] text-[#B45309]'
                  : 'bg-[#F1F4FB] text-[#4B5563]'
              }`}
            >
              <Bluetooth className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              {isConnected && (
                <h2 className="text-xs sm:text-sm font-semibold text-[#111827] leading-tight">
                  Connectée : {btStatus.deviceName}
                </h2>
              )}
              {btStatus.message || btStatus.blockedByPolicy ? (
                <p className="text-xs text-[#6B7280] leading-snug max-w-xl">
                  {btStatus.message ||
                    'Bluetooth désactivé dans l’aperçu — ouvrez Kinetik dans Chrome ou sur Android.'}
                </p>
              ) : (
                !isConnected && (
                  <p className="text-xs font-medium text-[#111827] leading-tight">
                    Balance Bluetooth
                  </p>
                )
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto min-w-0 max-w-full">
            {btStatus.blockedByPolicy ? (
              <a
                href={typeof window !== 'undefined' ? window.location.href : '/'}
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap hover:bg-[#1F2937] transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Ouvrir dans Chrome
              </a>
            ) : (
              <button
                type="button"
                onClick={handleConnect}
                disabled={btStatus.state === 'scanning'}
                className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  isConnected
                    ? 'border border-[#E5E9F0] text-[#DC3B2A] hover:bg-[#FEF2F2]'
                    : 'bg-[#111827] text-white hover:bg-[#1F2937]'
                }`}
              >
                <Bluetooth className="w-3.5 h-3.5" />
                {btStatus.state === 'scanning'
                  ? 'Recherche…'
                  : isConnected
                  ? 'Déconnecter'
                  : 'Rechercher'}
              </button>
            )}

            <button
              type="button"
              onClick={() => csvRef.current?.click()}
              className="h-8 px-3 rounded-lg border border-[#E5E9F0] bg-white text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#6B7280]" />
              Importer CSV
            </button>
            <button
              type="button"
              onClick={() => void handleExportCsv()}
              disabled={weights.length === 0}
              title="Exporter toutes les pesées et données de composition corporelle en CSV"
              className="h-8 px-3 rounded-lg border border-[#E5E9F0] bg-white text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#6B7280]" />
              Exporter détaillé
            </button>
            <input
              ref={csvRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => handleCsvUpload(e.target.files?.[0])}
            />
          </div>
        </div>

        {/* Auto-detect & paired scale strip */}
        <div className="px-3.5 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <button
              type="button"
              role="switch"
              aria-checked={scaleAutoDetect}
              onClick={() => handleToggleScaleAutoDetect(!scaleAutoDetect)}
              className={`relative w-8 h-[18px] rounded-full transition-colors cursor-pointer shrink-0 ${
                scaleAutoDetect ? 'bg-[#15803D]' : 'bg-[#D1D5DB]'
              }`}
            >
              <span
                className={`block w-3.5 h-3.5 bg-white rounded-full shadow-xs transition-transform ${
                  scaleAutoDetect ? 'translate-x-[15px]' : 'translate-x-0.5'
                }`}
              />
            </button>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#374151]">
              {scaleAutoDetect &&
                !isConnected &&
                Boolean(btStatus.message?.toLowerCase().includes('écoute automatique')) && (
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-[#15803D] animate-pulse shrink-0"
                  />
                )}
              Ajout automatique du poids dès que la balance s’allume
            </span>
          </label>

          {pairedScaleName && (
            <div className="flex items-center gap-2 text-[11px] text-[#6B7280]">
              <span>
                Balance liée : <strong className="text-[#111827]">{pairedScaleName}</strong>
              </span>
              <button
                type="button"
                onClick={handleForgetScale}
                className="text-[#DC3B2A] hover:underline font-medium cursor-pointer"
              >
                Oublier
              </button>
            </div>
          )}
        </div>

        {liveReading && (
          <div className="px-3.5 sm:px-4 py-2.5 bg-[#F0FDF4] flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-[#166534]">
                Lecture reçue de {liveReading.deviceName}
                {liveReading.stabilized ? ' · Mesure stabilisée' : ' · Stabilisation…'}
              </p>
              <p className="text-2xl font-bold font-mono tabular-nums text-[#14532D] mt-0.5">
                {formatWeight(liveReading.weightKg, profile.unit)}
                {liveReading.bodyFatPct ? ` · ${liveReading.bodyFatPct}% MG` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={handleSaveLiveReading}
              className="h-10 px-4 rounded-xl bg-[#15803D] text-white text-xs font-medium cursor-pointer"
            >
              {liveReading.stabilized ? 'Enregistrer à nouveau' : 'Enregistrer'}
            </button>
          </div>
        )}

        {importNotice && (
          <p className="text-xs font-medium text-[#111827] bg-[#F7F8FA] px-3.5 py-2.5 rounded-xl">
            {importNotice}
          </p>
        )}
      </div>

      {/* Unified Chart + History & Manual Entry Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Unified Weight Evolution & History Card */}
        <div className="lg:col-span-8 bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-[#111827]">
              Évolution &amp; historique du poids
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-[#F3F4F6] rounded-lg">
                {([
                  ['7d', '7j'],
                  ['30d', '30j'],
                  ['90d', '90j'],
                  ['all', 'Tout'],
                ] as Array<[RangeFilter, string]>).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setRange(val)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                      range === val ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6B7280]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              {historyDesc.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (selectMode) {
                      exitSelectMode();
                    } else {
                      setSelectMode(true);
                    }
                  }}
                  className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                    selectMode
                      ? 'border-[#111827] bg-[#111827] text-white'
                      : 'border-[#E5E9F0] bg-white text-[#374151] hover:bg-[#F7F8FA]'
                  }`}
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  {selectMode ? 'Terminer' : 'Sélectionner'}
                </button>
              )}
            </div>
          </div>

          {sortedAsc.length === 0 ? (
            <div className="h-[240px] flex flex-col items-center justify-center text-center text-sm text-[#6B7280] bg-[#F7F8FA] rounded-xl px-6">
              <p className="font-medium text-[#111827]">Aucune pesée enregistrée</p>
              <p className="text-xs mt-1">
                Synchronisez votre balance, importez un CSV ou ajoutez une pesée manuelle.
              </p>
            </div>
          ) : (
            <>
              {filteredChart.length === 0 ? (
                <div className="h-[180px] flex flex-col items-center justify-center text-center text-sm text-[#6B7280] bg-[#F7F8FA] rounded-xl px-6">
                  <p className="font-medium text-[#111827]">Aucune pesée sur cette période</p>
                  <p className="text-xs mt-1">
                    Sélectionnez une période plus large pour afficher la courbe.
                  </p>
                </div>
              ) : (
                <div className="h-[250px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={filteredChart} margin={{ top: 12, right: 12, left: -12, bottom: 0 }}>
                      <defs>
                        <linearGradient id="weightGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#DC3B2A" stopOpacity={0.24} />
                          <stop offset="95%" stopColor="#DC3B2A" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148, 163, 184, 0.22)" />
                      <XAxis
                        dataKey="dateLabel"
                        axisLine={false}
                        tickLine={false}
                        padding={{ left: 10, right: 10 }}
                        minTickGap={22}
                        interval="preserveStartEnd"
                        tick={{ fontSize: 11, fill: '#6B7280' }}
                      />
                      <YAxis
                        domain={[(min: number) => Math.floor(min - 1.5), (max: number) => Math.ceil(max + 1.5)]}
                        axisLine={false}
                        tickLine={false}
                        width={44}
                        tick={{ fontSize: 11, fill: '#9CA3AF' }}
                      />
                      <Tooltip
                        cursor={{ stroke: '#DC3B2A', strokeOpacity: 0.35, strokeWidth: 1.5 }}
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const pt = payload[0].payload as (typeof filteredChart)[number];
                          const targetVal = kgToUnit(profile.targetWeightKg, profile.unit);
                          const diff = Number((pt.weight - targetVal).toFixed(1));
                          return (
                            <div className="rounded-xl border border-[#E5E9F0] bg-white px-3.5 py-2.5 shadow-md text-xs space-y-0.5">
                              <p className="font-semibold text-[#111827] font-mono tabular-nums text-sm">
                                {pt.weight} {profile.unit}
                              </p>
                              <p className="text-[#6B7280]">{pt.dateLabel}</p>
                              {typeof pt.movingAvg === 'number' && (
                                <p className="text-[#64748B] font-mono tabular-nums">
                                  Tendance : {pt.movingAvg} {profile.unit}
                                </p>
                              )}
                              {typeof pt.bodyFat === 'number' && pt.bodyFat > 0 && (
                                <p className="text-[#6B7280] font-mono tabular-nums">
                                  Masse grasse : {pt.bodyFat.toFixed(1)} %
                                </p>
                              )}
                              <p className="text-[#9CA3AF] font-mono tabular-nums">
                                Écart cible : {diff > 0 ? `+${diff}` : diff} {profile.unit}
                              </p>
                            </div>
                          );
                        }}
                      />
                      <ReferenceLine
                        y={kgToUnit(profile.targetWeightKg, profile.unit)}
                        stroke="#64748B"
                        strokeDasharray="4 4"
                        strokeOpacity={0.7}
                        label={{
                          value: `Cible ${kgToUnit(profile.targetWeightKg, profile.unit)}`,
                          position: 'insideTopRight',
                          fontSize: 10,
                          fill: '#64748B',
                        }}
                      />
                      {filteredChart.length >= 4 && (
                        <Area
                          type="monotone"
                          dataKey="movingAvg"
                          stroke="#64748B"
                          strokeWidth={1.6}
                          strokeDasharray="4 4"
                          strokeOpacity={0.65}
                          fill="none"
                          dot={false}
                          activeDot={false}
                          isAnimationActive={false}
                        />
                      )}
                      <Area
                        type="monotone"
                        dataKey="weight"
                        stroke="#DC3B2A"
                        strokeWidth={2.4}
                        fillOpacity={1}
                        fill="url(#weightGrad)"
                        dot={
                          filteredChart.length <= 36
                            ? {
                                r: filteredChart.length <= 16 ? 3.2 : 2.3,
                                fill: '#DC3B2A',
                                stroke: '#fff',
                                strokeWidth: 1.5,
                              }
                            : false
                        }
                        activeDot={{ r: 5.5, fill: '#DC3B2A', stroke: '#fff', strokeWidth: 2 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}

              <div className="pt-4 border-t border-[#F1F4F8] space-y-3 overflow-x-auto">
                {selectMode && (
                  <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-center gap-3 text-xs">
                      <button
                        type="button"
                        onClick={toggleSelectAllWeights}
                        className="font-medium text-[#111827] hover:underline cursor-pointer"
                      >
                        {allWeightsSelected ? 'Tout désélectionner' : 'Tout sélectionner'}
                      </button>
                      <span className="text-[#6B7280] tabular-nums">
                        {selectedIds.length} sélectionnée{selectedIds.length > 1 ? 's' : ''}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {confirmDeleteBulk ? (
                        <>
                          <span className="text-xs font-medium text-[#DC3B2A]">Confirmer ?</span>
                          <button
                            type="button"
                            onClick={handleConfirmDeleteWeights}
                            className="h-8 px-3 rounded-lg bg-[#DC3B2A] text-white text-xs font-medium hover:bg-[#B91C1C] cursor-pointer"
                          >
                            Effacer ({selectedIds.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteBulk(false)}
                            className="h-8 px-2.5 rounded-lg border border-[#E5E9F0] bg-white text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] cursor-pointer"
                          >
                            Annuler
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={selectedIds.length === 0}
                            onClick={() => setConfirmDeleteBulk(true)}
                            className="h-8 px-3 rounded-lg bg-[#DC3B2A] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#B91C1C] disabled:opacity-40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Effacer ({selectedIds.length})
                          </button>
                          <button
                            type="button"
                            onClick={exitSelectMode}
                            className="h-8 px-2.5 rounded-lg border border-[#E5E9F0] bg-white text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] cursor-pointer"
                          >
                            Annuler
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}

                <table className="w-full text-left text-sm min-w-[540px]">
                  <thead>
                    <tr className="border-b border-[#E5E9F0] text-xs font-medium text-[#6B7280]">
                      {selectMode && <th className="py-2 pr-3 w-8" />}
                      <th className="py-2 pr-4">Date</th>
                      <th className="py-2 pr-4">Poids</th>
                      <th className="py-2 pr-4">Masse grasse</th>
                      <th className="py-2 pr-4">Muscle</th>
                      <th className="py-2 pr-4">Source</th>
                      {!selectMode && <th className="py-2 text-right">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F4F8]">
                    {historyDesc.map((w) => {
                      const isSelected = selectedIds.includes(w.id);
                      return (
                        <tr
                          key={w.id}
                          onClick={() => selectMode && toggleSelectWeight(w.id)}
                          className={`transition-colors ${selectMode ? 'cursor-pointer' : ''} ${
                            isSelected ? 'bg-[#FEF2F2]' : selectMode ? 'hover:bg-[#F8FAFC]' : ''
                          }`}
                        >
                          {selectMode && (
                            <td className="py-2.5 pr-3">
                              <button
                                type="button"
                                aria-label={isSelected ? 'Désélectionner la pesée' : 'Sélectionner la pesée'}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleSelectWeight(w.id);
                                }}
                                className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                                  isSelected
                                    ? 'bg-[#DC3B2A] border-[#DC3B2A] text-white'
                                    : 'bg-white border-[#CBD5E1] text-transparent'
                                }`}
                              >
                                <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
                              </button>
                            </td>
                          )}
                          <td className="py-2.5 pr-4 text-[#4B5563] whitespace-nowrap">
                            {formatDateShort(w.date)}
                          </td>
                          <td className="py-2.5 pr-4 font-mono font-semibold tabular-nums text-[#111827]">
                            {formatWeight(w.weightKg, profile.unit)}
                          </td>
                          <td className="py-2.5 pr-4 font-mono tabular-nums text-[#4B5563]">
                            {w.bodyFatPct ? `${w.bodyFatPct} %` : '—'}
                          </td>
                          <td className="py-2.5 pr-4 font-mono tabular-nums text-[#4B5563]">
                            {w.muscleMassKg ? formatWeight(w.muscleMassKg, profile.unit) : '—'}
                          </td>
                          <td className="py-2.5 pr-4 text-xs text-[#6B7280]">
                            {w.deviceName || SOURCE_LABEL[w.source]}
                          </td>
                          {!selectMode && (
                            <td className="py-2.5 text-right">
                              <button
                                type="button"
                                aria-label="Supprimer la mesure"
                                onClick={() => onDeleteWeight(w.id)}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-[#9CA3AF] hover:text-[#DC3B2A] hover:bg-[#FEF2F2] cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        {/* Manual Weight Form */}
        <form
          onSubmit={handleManualSubmit}
          className="lg:col-span-4 bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-3.5"
        >
          <h2 className="text-base font-semibold text-[#111827]">Ajouter une pesée</h2>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Poids ({profile.unit}) *
              </label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="ex. 79.4"
                value={weightInput}
                onChange={(e) => setWeightInput(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Date</label>
              <input
                type="date"
                value={dateInput}
                onChange={(e) => setDateInput(e.target.value)}
                className="w-full h-10 px-2.5 rounded-xl border border-[#E5E9F0] text-xs focus:outline-none focus:border-[#111827]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Masse grasse (%)</label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="ex. 16.5"
                value={bodyFatInput}
                onChange={(e) => setBodyFatInput(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Muscle ({profile.unit})
              </label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="ex. 62.0"
                value={muscleInput}
                onChange={(e) => setMuscleInput(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Eau (%)</label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="ex. 58.2"
                value={waterInput}
                onChange={(e) => setWaterInput(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Graisse visc.</label>
              <input
                type="number"
                placeholder="ex. 7"
                value={visceralInput}
                onChange={(e) => setVisceralInput(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Métabolisme basal (kcal)
            </label>
            <input
              type="number"
              placeholder="ex. 1760"
              value={bmrInput}
              onChange={(e) => setBmrInput(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
            />
          </div>

          {manualError && <p className="text-xs text-[#DC3B2A]">{manualError}</p>}

          <button
            type="submit"
            className="w-full h-11 rounded-xl bg-[#111827] text-white text-sm font-medium hover:bg-[#1F2937] inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Enregistrer la mesure
          </button>
        </form>
      </div>

      <NativeBlePickerModal
        isOpen={blePickerOpen}
        title="Appairer une balance Bluetooth"
        subtitle="Connexion directe depuis l’application mobile"
        emptyHint="Montez sur la balance (ou appuyez dessus pour la réveiller), vérifiez que le Bluetooth est activé puis appuyez sur Actualiser. Vous pouvez aussi activer « Afficher tous les appareils Bluetooth » ci-dessous."
        matchDevice={isLikelyScaleScanResult}
        onSelect={(device) => void handleSelectNativeScale(device)}
        onClose={handleCloseNativeScalePicker}
      />
        </>
      )}
    </div>
  );
}
