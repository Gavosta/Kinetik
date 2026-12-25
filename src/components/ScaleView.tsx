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
  BluetoothOff,
  Check,
  CheckSquare,
  ExternalLink,
  FileSpreadsheet,
  Plus,
  Trash2,
} from 'lucide-react';
import type { UserProfile, WeightEntry } from '../types';
import {
  type BluetoothConnectionHandle,
  type BluetoothStatus,
  type ScaleReading,
  connectBluetoothScale,
  connectNativeBluetoothScale,
  isBluetoothAllowedByPolicy,
  isBluetoothSupported,
  isLikelyScaleScanResult,
  parseScaleCsv,
} from '../lib/bluetoothScale';
import {
  type DiscoveredBleDevice,
  isNativeBluetoothPlatform,
} from '../lib/nativeBluetooth';
import { NativeBlePickerModal } from './NativeBlePickerModal';
import {
  bmiLabel,
  calcBmi,
  formatDateShort,
  formatWeight,
  generateId,
  kgToUnit,
  unitToKg,
} from '../lib/utils';

interface ScaleViewProps {
  weights: WeightEntry[];
  profile: UserProfile;
  onAddWeight: (entry: WeightEntry) => void;
  onBulkAddWeights: (entries: WeightEntry[]) => void;
  onDeleteWeight: (id: string) => void;
  onDeleteWeights: (ids: string[]) => void;
  onUpdateProfile: (profile: UserProfile) => void;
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
  profile,
  onAddWeight,
  onBulkAddWeights,
  onDeleteWeight,
  onDeleteWeights,
  onUpdateProfile,
}: ScaleViewProps) {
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
  const btHandleRef = useRef<BluetoothConnectionHandle | null>(null);
  const lastAutoSaveRef = useRef<{
    weightKg: number;
    savedAt: number;
    lastPacketAt: number;
  } | null>(null);
  const csvRef = useRef<HTMLInputElement>(null);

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
  const [editingProfile, setEditingProfile] = useState(false);
  const [heightInput, setHeightInput] = useState(String(profile.heightCm));
  const [targetInput, setTargetInput] = useState(String(kgToUnit(profile.targetWeightKg, profile.unit)));

  // Multi-selection delete mode for weigh-ins
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmDeleteBulk, setConfirmDeleteBulk] = useState(false);

  // Quick-add form directly inside Historique des pesées
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickDate, setQuickDate] = useState(new Date().toISOString().slice(0, 10));
  const [quickWeight, setQuickWeight] = useState('');
  const [quickBodyFat, setQuickBodyFat] = useState('');
  const [quickMuscle, setQuickMuscle] = useState('');
  const [quickError, setQuickError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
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
    return sortedAsc
      .filter((w) => new Date(w.date).getTime() >= cutoff)
      .map((w) => ({
        dateLabel: formatDateShort(w.date),
        weight: kgToUnit(w.weightKg, profile.unit),
        bodyFat: w.bodyFatPct,
      }));
  }, [sortedAsc, range, profile.unit]);

  const bmi = latest ? calcBmi(latest.weightKg, profile.heightCm) : 0;
  const totalDelta = latest && first ? latest.weightKg - first.weightKg : 0;
  const targetDelta = latest ? latest.weightKg - profile.targetWeightKg : 0;

  const handleScaleReading = (reading: ScaleReading) => {
    setLiveReading(reading);
    const now = Date.now();
    const prev = lastAutoSaveRef.current;

    if (!reading.stabilized) {
      if (prev) prev.lastPacketAt = now;
      return;
    }

    const isDifferentPerson =
      prev !== null && Math.abs(reading.weightKg - prev.weightKg) > 5;
    const stillOnScale = prev !== null && now - prev.lastPacketAt < 15_000;
    const sameRecentWeight =
      prev !== null &&
      now - prev.savedAt < 60_000 &&
      Math.abs(reading.weightKg - prev.weightKg) <= 0.5;

    if (prev && !isDifferentPerson && (stillOnScale || sameRecentWeight)) {
      prev.lastPacketAt = now;
      return;
    }

    lastAutoSaveRef.current = {
      weightKg: reading.weightKg,
      savedAt: now,
      lastPacketAt: now,
    };

    onAddWeight({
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
    setBtStatus((prevStatus) => ({
      ...prevStatus,
      state: 'connected',
      message: `Pesée enregistrée depuis ${reading.deviceName} : ${formatWeight(reading.weightKg, profile.unit)}`,
    }));
  };

  const handleScaleStatus = (status: BluetoothStatus) => {
    if (status.state === 'idle' || status.state === 'error') {
      btHandleRef.current = null;
    }
    setBtStatus(status);
  };

  const handleSelectNativeScale = async (device: DiscoveredBleDevice) => {
    setBlePickerOpen(false);
    btHandleRef.current = null;
    const handle = await connectNativeBluetoothScale(
      device,
      handleScaleReading,
      handleScaleStatus
    );
    btHandleRef.current = handle;
  };

  const handleConnect = async () => {
    const activelyConnected = btStatus.state === 'connected' || btStatus.state === 'reading';
    if (btHandleRef.current && activelyConnected) {
      btHandleRef.current.disconnect();
      btHandleRef.current = null;
      setLiveReading(null);
      setBtStatus({ supported: isBluetoothSupported(), state: 'idle', message: 'Balance déconnectée.' });
      return;
    }

    if (isNativeBluetoothPlatform()) {
      setBlePickerOpen(true);
      return;
    }

    btHandleRef.current = null;
    const handle = await connectBluetoothScale(handleScaleReading, handleScaleStatus);
    btHandleRef.current = handle;
  };

  const handleSaveLiveReading = () => {
    if (!liveReading) return;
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
    const h = parseFloat(heightInput);
    const t = parseFloat(targetInput.replace(',', '.'));
    onUpdateProfile({
      ...profile,
      heightCm: Number.isFinite(h) && h > 100 && h < 250 ? Math.round(h) : profile.heightCm,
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

  const handleQuickAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const wVal = parseFloat(quickWeight.replace(',', '.'));
    if (!Number.isFinite(wVal) || wVal <= 0) {
      setQuickError(`Indiquez un poids valide en ${profile.unit}.`);
      return;
    }
    setQuickError(null);
    const parseOpt = (v: string) => {
      const n = parseFloat(v.replace(',', '.'));
      return Number.isFinite(n) && n > 0 ? n : undefined;
    };
    const muscleVal = parseOpt(quickMuscle);
    onAddWeight({
      id: generateId('wt'),
      date: new Date(`${quickDate}T08:00:00`).toISOString(),
      weightKg: unitToKg(wVal, profile.unit),
      bodyFatPct: parseOpt(quickBodyFat),
      muscleMassKg: muscleVal ? unitToKg(muscleVal, profile.unit) : undefined,
      source: 'manual',
    });
    setQuickWeight('');
    setQuickBodyFat('');
    setQuickMuscle('');
    setQuickAddOpen(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#111827]">
            Balance connectée
          </h1>
          <p className="text-sm text-[#6B7280] mt-1">
            Synchronisation Bluetooth Weight Watchers, Renpho, Beurer, Eufy et import CSV direct.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setEditingProfile((v) => !v)}
            className="h-10 px-3.5 rounded-xl bg-white border border-[#E5E9F0] text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] cursor-pointer whitespace-nowrap"
          >
            Objectif & taille
          </button>
        </div>
      </div>

      {/* Editable Profile Strip */}
      {editingProfile && (
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4 flex flex-wrap items-end gap-4">
          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">Taille (cm)</label>
            <input
              type="number"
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
          <span className="text-xs text-[#6B7280]">IMC ({profile.heightCm} cm)</span>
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
      <div className="bg-white rounded-2xl border border-[#E5E9F0] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                isConnected ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#F1F4FB] text-[#111827]'
              }`}
            >
              {isConnected ? <Bluetooth className="w-6 h-6" /> : <BluetoothOff className="w-6 h-6" />}
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#111827]">
                {isConnected
                  ? `Connectée : ${btStatus.deviceName}`
                  : 'Appairer une balance Bluetooth'}
              </h2>
              <p className="text-sm text-[#6B7280] mt-0.5 max-w-2xl">
                {btStatus.message ||
                  (btStatus.blockedByPolicy
                    ? 'Le Bluetooth est désactivé dans cette fenêtre d’aperçu. Ouvrez Kinetik directement dans un onglet Chrome (ou utilisez l’app installée / APK Android) pour connecter votre balance, ou importez un fichier CSV.'
                    : btStatus.supported
                    ? isNativeBluetoothPlatform()
                      ? 'Allumez votre balance (Weight Watchers, Renpho, Beurer, Eufy, Mi Scale) puis appuyez sur « Connecter (BLE) » pour l’appairer directement depuis l’application.'
                      : 'Allumez votre balance (Weight Watchers, Renpho, Beurer, Eufy, Mi Scale) puis lancez la détection directe via Web Bluetooth.'
                    : 'Bluetooth non disponible sur ce navigateur (ex. Safari iOS ou fenêtre intégrée). Utilisez l’APK Android, Chrome en HTTPS, ou importez directement votre export CSV Renpho / Weight Watchers.')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {btStatus.blockedByPolicy ? (
              <a
                href={typeof window !== 'undefined' ? window.location.href : '/'}
                target="_blank"
                rel="noopener noreferrer"
                className="h-11 px-4 rounded-xl bg-[#111827] text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap hover:bg-[#1F2937] transition-colors"
              >
                <ExternalLink className="w-4 h-4" />
                Ouvrir dans Chrome
              </a>
            ) : (
              <button
                type="button"
                onClick={handleConnect}
                disabled={btStatus.state === 'scanning'}
                className={`h-11 px-4 rounded-xl text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors ${
                  isConnected
                    ? 'border border-[#E5E9F0] text-[#DC3B2A] hover:bg-[#FEF2F2]'
                    : 'bg-[#111827] text-white hover:bg-[#1F2937]'
                }`}
              >
                <Bluetooth className="w-4 h-4" />
                {btStatus.state === 'scanning'
                  ? 'Recherche…'
                  : isConnected
                  ? 'Déconnecter'
                  : 'Connecter (BLE)'}
              </button>
            )}

            <button
              type="button"
              onClick={() => csvRef.current?.click()}
              className="h-11 px-4 rounded-xl border border-[#E5E9F0] bg-white text-sm font-medium text-[#111827] hover:bg-[#F7F8FA] inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Importer CSV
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

        {liveReading && (
          <div className="p-4 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] flex flex-wrap items-center justify-between gap-3">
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

      {/* Chart + Manual Entry Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Weight Chart */}
        <div className="lg:col-span-8 bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-[#111827]">Évolution du poids</h2>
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
          </div>

          {filteredChart.length === 0 ? (
            <div className="h-[240px] flex flex-col items-center justify-center text-center text-sm text-[#6B7280] bg-[#F7F8FA] rounded-xl">
              <p className="font-medium text-[#111827]">Aucune pesée sur cette période</p>
              <p className="text-xs mt-1">Synchronisez votre balance, importez un CSV ou ajoutez une pesée manuelle.</p>
            </div>
          ) : (
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={filteredChart} margin={{ top: 10, right: 12, left: -16, bottom: 0 }}>
                  <defs>
                    <linearGradient id="weightGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#DC3B2A" stopOpacity={0.18} />
                      <stop offset="95%" stopColor="#DC3B2A" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F4F8" />
                  <XAxis
                    dataKey="dateLabel"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: '#6B7280' }}
                  />
                  <YAxis
                    domain={['dataMin - 1.5', 'dataMax + 1.5']}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: '#9CA3AF' }}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 12,
                      border: '1px solid #E5E9F0',
                      fontSize: 12,
                      boxShadow: '0 4px 12px rgba(0,0,0,0.06)',
                    }}
                    formatter={(val: unknown) => [`${val} ${profile.unit}`, 'Poids']}
                  />
                  <ReferenceLine
                    y={kgToUnit(profile.targetWeightKg, profile.unit)}
                    stroke="#111827"
                    strokeDasharray="4 4"
                    label={{
                      value: `Cible ${kgToUnit(profile.targetWeightKg, profile.unit)}`,
                      position: 'insideTopRight',
                      fontSize: 11,
                      fill: '#374151',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="weight"
                    stroke="#DC3B2A"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#weightGrad)"
                    dot={{ r: 3, fill: '#DC3B2A', strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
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

      {/* History Table */}
      <div className="bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 space-y-3 overflow-x-auto">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[#111827]">Historique des pesées</h2>
          <div className="flex items-center gap-2">
            {!selectMode && (
              <button
                type="button"
                onClick={() => {
                  setQuickError(null);
                  setQuickAddOpen((v) => !v);
                }}
                className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  quickAddOpen
                    ? 'border-[#111827] bg-[#111827] text-white'
                    : 'border-[#E5E9F0] bg-white text-[#111827] hover:bg-[#F7F8FA]'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                {quickAddOpen ? 'Fermer' : 'Ajouter'}
              </button>
            )}
            {historyDesc.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (selectMode) {
                    exitSelectMode();
                  } else {
                    setQuickAddOpen(false);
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

        {quickAddOpen && !selectMode && (
          <form
            onSubmit={handleQuickAddSubmit}
            className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3.5 space-y-3"
          >
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-[#374151] mb-1">Date</label>
                <input
                  type="date"
                  value={quickDate}
                  onChange={(e) => setQuickDate(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#E5E9F0] bg-white text-xs focus:outline-none focus:border-[#111827]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#374151] mb-1">
                  Poids ({profile.unit}) *
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  placeholder={profile.unit === 'kg' ? 'ex. 78.5' : 'ex. 173'}
                  value={quickWeight}
                  onChange={(e) => setQuickWeight(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#E5E9F0] bg-white font-mono tabular-nums text-xs focus:outline-none focus:border-[#111827]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#374151] mb-1">
                  Masse grasse (%)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Optionnel"
                  value={quickBodyFat}
                  onChange={(e) => setQuickBodyFat(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#E5E9F0] bg-white font-mono tabular-nums text-xs focus:outline-none focus:border-[#111827]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#374151] mb-1">
                  Muscle ({profile.unit})
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Optionnel"
                  value={quickMuscle}
                  onChange={(e) => setQuickMuscle(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#E5E9F0] bg-white font-mono tabular-nums text-xs focus:outline-none focus:border-[#111827]"
                />
              </div>
            </div>
            {quickError && <p className="text-xs text-[#DC3B2A]">{quickError}</p>}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickAddOpen(false)}
                className="h-8 px-3 rounded-lg border border-[#E5E9F0] bg-white text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="h-8 px-3.5 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Enregistrer
              </button>
            </div>
          </form>
        )}

        {selectMode && historyDesc.length > 0 && (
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

        {sortedAsc.length === 0 ? (
          <p className="text-sm text-[#6B7280] py-6 text-center">
            Aucune pesée enregistrée.
          </p>
        ) : (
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
        )}
      </div>

      <NativeBlePickerModal
        isOpen={blePickerOpen}
        title="Appairer une balance Bluetooth"
        subtitle="Connexion directe depuis l’application mobile"
        emptyHint="Montez sur la balance (ou appuyez dessus pour la réveiller), vérifiez que le Bluetooth est activé puis appuyez sur Actualiser. Vous pouvez aussi activer « Afficher tous les appareils Bluetooth » ci-dessous."
        matchDevice={isLikelyScaleScanResult}
        onSelect={(device) => void handleSelectNativeScale(device)}
        onClose={() => setBlePickerOpen(false)}
      />
    </div>
  );
}
