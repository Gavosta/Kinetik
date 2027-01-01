import { useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceArea,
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
  Download,
  Droplet,
  ExternalLink,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { GlucoseEntry, GlucoseMealContext, GlucoseUnit } from '../types';
import type { BluetoothStatus } from '../lib/bluetoothScale';
import {
  formatDateTimeFr,
  formatDateTimeShortFr,
  formatGlucose,
  getGlucoseStatus,
  isLikelyGlucoseScanResult,
  mmolToMgDl,
  parseGlucoseCsv,
  displayGlucoseValue,
  type GlucoseReading,
} from '../lib/bluetoothGlucose';
import type { DiscoveredBleDevice } from '../lib/nativeBluetooth';
import { NativeBlePickerModal } from './NativeBlePickerModal';
import { exportGlucoseEntriesDetailedCsv } from '../lib/exportHealthCsv';
import { formatHHMMAmPm, generateId } from '../lib/utils';

interface GlucoseSectionProps {
  entries: GlucoseEntry[];
  unit: GlucoseUnit;
  onChangeUnit: (unit: GlucoseUnit) => void;
  onAddEntry: (entry: GlucoseEntry) => void;
  onBulkAddEntries: (entries: GlucoseEntry[]) => void;
  onDeleteEntry: (id: string) => void;
  onDeleteEntries: (ids: string[]) => void;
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
  isNativePlatform: boolean;
}

type RangeFilter = '7d' | '30d' | '90d' | 'all';

const CONTEXT_LABELS: Record<GlucoseMealContext, string> = {
  fasting: 'À jeun',
  'before-meal': 'Avant repas',
  'after-meal': 'Après repas',
  bedtime: 'Au coucher',
  other: 'Autre',
};

const SOURCE_LABELS: Record<GlucoseEntry['source'], string> = {
  manual: 'Saisie manuelle',
  'bluetooth-glucose': 'Lecteur BLE',
  'csv-import': 'Import CSV',
};

function currentTimeHHMM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function GlucoseSection({
  entries,
  unit,
  onChangeUnit,
  onAddEntry,
  onBulkAddEntries,
  onDeleteEntry,
  onDeleteEntries,
  btStatus,
  liveReading,
  pairedDeviceName,
  autoDetectEnabled,
  onToggleAutoDetect,
  onConnectWeb,
  onConnectNative,
  onDisconnect,
  onRequestAllRecords,
  onRequestLatestRecord,
  onForgetDevice,
  onPauseAutoDetect,
  onResumeAutoDetect,
  isNativePlatform,
}: GlucoseSectionProps) {
  const [blePickerOpen, setBlePickerOpen] = useState(false);
  const selectedFromPickerRef = useRef(false);
  const csvRef = useRef<HTMLInputElement>(null);

  const [range, setRange] = useState<RangeFilter>('30d');
  const [notice, setNotice] = useState<string | null>(null);

  // Manual entry form (date + exact time!)
  const [valueInput, setValueInput] = useState('');
  const [dateInput, setDateInput] = useState(() => new Date().toISOString().slice(0, 10));
  const [timeInput, setTimeInput] = useState(() => currentTimeHHMM());
  const [mealContext, setMealContext] = useState<GlucoseMealContext>('fasting');
  const [noteInput, setNoteInput] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);

  // Multi-selection delete mode
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmDeleteBulk, setConfirmDeleteBulk] = useState(false);

  // Keep global Bluetooth connection alive across tab switches

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 3200);
  };

  const handleExportCsv = async () => {
    if (entries.length === 0) {
      showNotice('Aucune mesure de glycémie à exporter.');
      return;
    }
    try {
      const result = await exportGlucoseEntriesDetailedCsv(entries, unit);
      if (result.method === 'cancelled') return;
      showNotice(
        result.method === 'shared'
          ? `${result.count} mesure${result.count > 1 ? 's' : ''} détaillée${result.count > 1 ? 's' : ''} prête${result.count > 1 ? 's' : ''} à être partagée${result.count > 1 ? 's' : ''}.`
          : `Export détaillé téléchargé (${result.count} mesure${result.count > 1 ? 's' : ''}).`
      );
    } catch {
      showNotice('Impossible d’exporter les données de glycémie.');
    }
  };

  const sortedAsc = useMemo(
    () => [...entries].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()),
    [entries]
  );

  const historyDesc = useMemo(() => [...sortedAsc].reverse(), [sortedAsc]);
  const latest = sortedAsc[sortedAsc.length - 1] || null;

  const filteredEntries = useMemo(() => {
    const now = Date.now();
    const days = range === '7d' ? 7 : range === '30d' ? 30 : range === '90d' ? 90 : Infinity;
    const cutoff = days === Infinity ? 0 : now - days * 86400000;
    return sortedAsc.filter((e) => new Date(e.date).getTime() >= cutoff);
  }, [sortedAsc, range]);

  const chartData = useMemo(() => {
    const rows = filteredEntries.map((e) => {
      const value = displayGlucoseValue(e.valueMgDl, unit);
      const status = getGlucoseStatus(e.valueMgDl, e.mealContext);
      return {
        label: formatDateTimeShortFr(e.date),
        fullDate: formatDateTimeFr(e.date),
        value,
        valueMgDl: e.valueMgDl,
        statusLabel: status.label,
        dotColor: status.dotColor,
        contextLabel: e.mealContext ? CONTEXT_LABELS[e.mealContext] : undefined,
        sourceLabel: e.deviceName || SOURCE_LABELS[e.source],
      };
    });
    const win = 5;
    return rows.map((row, idx) => {
      const start = Math.max(0, idx - win + 1);
      const slice = rows.slice(start, idx + 1);
      const avg = slice.reduce((acc, r) => acc + r.value, 0) / slice.length;
      return {
        ...row,
        movingAvg: rows.length >= 4 ? Number(avg.toFixed(unit === 'mmol/L' ? 1 : 0)) : undefined,
      };
    });
  }, [filteredEntries, unit]);

  const stats = useMemo(() => {
    if (filteredEntries.length === 0) return null;
    const values = filteredEntries.map((e) => e.valueMgDl);
    const sum = values.reduce((a, b) => a + b, 0);
    const avgMgDl = sum / values.length;
    const minMgDl = Math.min(...values);
    const maxMgDl = Math.max(...values);
    const inTarget = values.filter((v) => v >= 70 && v <= 180).length;
    const inTargetPct = Math.round((inTarget / values.length) * 100);
    return { avgMgDl, minMgDl, maxMgDl, inTargetPct, count: values.length };
  }, [filteredEntries]);

  const targetLow = unit === 'mmol/L' ? 3.9 : 70;
  const targetHigh = unit === 'mmol/L' ? 10.0 : 180;
  const refTargetIdeal = unit === 'mmol/L' ? 7.8 : 140;

  const yDomain: [number, number] = useMemo(() => {
    if (chartData.length === 0) {
      return unit === 'mmol/L' ? [2, 12] : [40, 220];
    }
    const vals = chartData.map((d) => d.value);
    const min = Math.min(...vals, targetLow);
    const max = Math.max(...vals, refTargetIdeal);
    const pad = unit === 'mmol/L' ? 1.0 : 20;
    return [Math.max(0, Number((min - pad).toFixed(1))), Number((max + pad).toFixed(1))];
  }, [chartData, targetLow, refTargetIdeal, unit]);

  const handleSelectNativeMeter = (device: DiscoveredBleDevice) => {
    selectedFromPickerRef.current = true;
    setBlePickerOpen(false);
    onConnectNative(device);
  };

  const handleCloseNativePicker = () => {
    setBlePickerOpen(false);
    if (!selectedFromPickerRef.current) {
      onResumeAutoDetect?.();
    }
    selectedFromPickerRef.current = false;
  };

  const handleConnect = () => {
    const activelyConnected = btStatus.state === 'connected' || btStatus.state === 'reading';
    if (activelyConnected) {
      onDisconnect();
      return;
    }
    if (isNativePlatform) {
      selectedFromPickerRef.current = false;
      onPauseAutoDetect?.();
      setBlePickerOpen(true);
      return;
    }
    onConnectWeb();
  };

  const handleRequestAllRecords = () => {
    onRequestAllRecords();
  };

  const handleCsvUpload = async (file?: File) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseGlucoseCsv(text);
      if (parsed.length === 0) {
        showNotice('Aucune colonne de glycémie reconnue dans ce CSV (attendu : Date, Heure, Glucose/Glycémie).');
        return;
      }
      onBulkAddEntries(parsed);
      showNotice(`${parsed.length} mesure${parsed.length > 1 ? 's' : ''} importée${parsed.length > 1 ? 's' : ''} depuis ${file.name}.`);
    } catch {
      showNotice('Impossible de lire le fichier CSV.');
    } finally {
      if (csvRef.current) csvRef.current.value = '';
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = parseFloat(valueInput.replace(',', '.'));
    if (!Number.isFinite(raw) || raw <= 0) {
      setManualError(`Indiquez une glycémie valide en ${unit}.`);
      return;
    }
    const valueMgDl = unit === 'mmol/L' ? mmolToMgDl(raw) : Math.round(raw);
    if (valueMgDl < 15 || valueMgDl > 800) {
      setManualError(
        unit === 'mmol/L'
          ? 'La valeur doit être comprise entre 0,8 et 44,4 mmol/L.'
          : 'La valeur doit être comprise entre 15 et 800 mg/dL.'
      );
      return;
    }
    setManualError(null);

    const safeTime = /^\d{2}:\d{2}$/.test(timeInput) ? timeInput : currentTimeHHMM();
    const parsedDate = new Date(`${dateInput}T${safeTime}:00`);
    const isoDate = Number.isNaN(parsedDate.getTime())
      ? new Date().toISOString()
      : parsedDate.toISOString();

    onAddEntry({
      id: generateId('glu'),
      date: isoDate,
      valueMgDl,
      mealContext,
      source: 'manual',
      note: noteInput.trim() || undefined,
    });

    setValueInput('');
    setNoteInput('');
    setTimeInput(currentTimeHHMM());
    showNotice(`Mesure de ${formatGlucose(valueMgDl, unit)} enregistrée.`);
  };

  const isConnected = btStatus.state === 'connected' || btStatus.state === 'reading';
  const isListeningAuto =
    autoDetectEnabled &&
    !isConnected &&
    Boolean(btStatus.message?.toLowerCase().includes('écoute automatique'));
  const latestStatus = latest ? getGlucoseStatus(latest.valueMgDl, latest.mealContext) : null;

  const allSelected =
    historyDesc.length > 0 && historyDesc.every((e) => selectedIds.includes(e.id));

  const toggleSelect = (id: string) => {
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

  const toggleSelectAll = () => {
    setConfirmDeleteBulk(false);
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(historyDesc.map((e) => e.id));
    }
  };

  const handleConfirmBulkDelete = () => {
    if (selectedIds.length === 0) return;
    onDeleteEntries(selectedIds);
    exitSelectMode();
  };

  return (
    <div className="space-y-6">
      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <span className="text-xs text-[#6B7280]">Dernière glycémie</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {latest ? displayGlucoseValue(latest.valueMgDl, unit).toLocaleString('fr-FR', {
              minimumFractionDigits: unit === 'mmol/L' ? 1 : 0,
              maximumFractionDigits: unit === 'mmol/L' ? 1 : 0,
            }) : '—'}
            {latest && (
              <span className="text-xs font-normal text-[#6B7280] ml-1">{unit}</span>
            )}
          </p>
          <p className={`text-xs mt-1 font-medium ${latestStatus ? latestStatus.textClass : 'text-[#6B7280]'}`}>
            {latest && latestStatus
              ? `${latestStatus.label} · ${formatDateTimeShortFr(latest.date)}`
              : 'Aucune mesure'}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <span className="text-xs text-[#6B7280]">Moyenne ({range === 'all' ? 'tout' : range.replace('d', 'j')})</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {stats
              ? displayGlucoseValue(stats.avgMgDl, unit).toLocaleString('fr-FR', {
                  minimumFractionDigits: unit === 'mmol/L' ? 1 : 0,
                  maximumFractionDigits: unit === 'mmol/L' ? 1 : 0,
                })
              : '—'}
            {stats && <span className="text-xs font-normal text-[#6B7280] ml-1">{unit}</span>}
          </p>
          <p className="text-xs text-[#6B7280] mt-1 tabular-nums">
            {stats ? `Sur ${stats.count} mesure${stats.count > 1 ? 's' : ''}` : '—'}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <span className="text-xs text-[#6B7280]">Min / Max</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {stats
              ? `${displayGlucoseValue(stats.minMgDl, unit).toLocaleString('fr-FR', {
                  minimumFractionDigits: unit === 'mmol/L' ? 1 : 0,
                  maximumFractionDigits: unit === 'mmol/L' ? 1 : 0,
                })} – ${displayGlucoseValue(stats.maxMgDl, unit).toLocaleString('fr-FR', {
                  minimumFractionDigits: unit === 'mmol/L' ? 1 : 0,
                  maximumFractionDigits: unit === 'mmol/L' ? 1 : 0,
                })}`
              : '—'}
          </p>
          <p className="text-xs text-[#6B7280] mt-1">{unit}</p>
        </div>

        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <span className="text-xs text-[#6B7280]">Dans la cible</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {stats ? `${stats.inTargetPct} %` : '—'}
          </p>
          <p className="text-xs text-[#6B7280] mt-1 tabular-nums">
            {unit === 'mmol/L' ? '3,9 – 10,0 mmol/L' : '70 – 180 mg/dL'}
          </p>
        </div>
      </div>

      {/* Bluetooth Glucose Meter Panel */}
      <div className="bg-white rounded-2xl border border-[#E5E9F0] divide-y divide-[#F1F4F8] overflow-hidden">
        <div className="px-3.5 sm:px-4 py-2.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                isConnected
                  ? 'bg-[#DCFCE7] text-[#15803D]'
                  : btStatus.blockedByPolicy
                  ? 'bg-[#FFFBEB] text-[#B45309]'
                  : 'bg-[#FEF2F2] text-[#DC3B2A]'
              }`}
            >
              {isConnected ? (
                <Bluetooth className="w-3.5 h-3.5" />
              ) : btStatus.supported ? (
                <Droplet className="w-3.5 h-3.5" />
              ) : (
                <BluetoothOff className="w-3.5 h-3.5" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm font-semibold text-[#111827] leading-tight">
                {isConnected
                  ? `Connecté : ${btStatus.deviceName}`
                  : 'Lecteur de glycémie Bluetooth'}
              </h2>
              <p className="text-xs text-[#6B7280] leading-snug max-w-xl">
                {btStatus.message ||
                  (btStatus.blockedByPolicy
                    ? 'Bluetooth désactivé dans l’aperçu — ouvrez Kinetik dans Chrome, sur Android, ou importez un CSV.'
                    : btStatus.supported
                    ? 'Compatible Bluetooth SIG (0x1808) : Accu-Chek, Contour, OneTouch, CareSens, Beurer.'
                    : 'Bluetooth indisponible ici — utilisez Chrome HTTPS, l’APK Android, l’import CSV ou la saisie manuelle.')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 w-full lg:w-auto min-w-0 max-w-full shrink-0">
            {/* Unit switch */}
            <div className="flex items-center gap-0.5 p-0.5 bg-[#F3F4F6] border border-[#E5E9F0] rounded-lg">
              {(['mmol/L', 'mg/dL'] as GlucoseUnit[]).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => onChangeUnit(u)}
                  className={`px-2.5 h-7 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                    unit === u ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6B7280]'
                  }`}
                >
                  {u}
                </button>
              ))}
            </div>

            {isConnected && (
              <>
                <button
                  type="button"
                  onClick={handleRequestAllRecords}
                  disabled={btStatus.state === 'reading'}
                  className="h-8 px-3 rounded-lg border border-[#E5E9F0] bg-white text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-60 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${btStatus.state === 'reading' ? 'animate-spin' : ''}`} />
                  {btStatus.state === 'reading' ? 'Lecture…' : 'Lire l’historique'}
                </button>
                <button
                  type="button"
                  onClick={onRequestLatestRecord}
                  disabled={btStatus.state === 'reading'}
                  className="h-8 px-3 rounded-lg border border-[#E5E9F0] bg-white text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-60 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Droplet className="w-3.5 h-3.5 text-[#DC3B2A]" />
                  Dernière mesure
                </button>
              </>
            )}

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
              disabled={entries.length === 0}
              title="Exporter toutes les mesures de glycémie détaillées en CSV"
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

        {/* Auto-detect & paired device strip */}
        <div className="px-3.5 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <button
              type="button"
              role="switch"
              aria-checked={autoDetectEnabled}
              onClick={() => onToggleAutoDetect(!autoDetectEnabled)}
              className={`relative w-8 h-[18px] rounded-full transition-colors cursor-pointer shrink-0 ${
                autoDetectEnabled ? 'bg-[#15803D]' : 'bg-[#D1D5DB]'
              }`}
            >
              <span
                className={`block w-3.5 h-3.5 bg-white rounded-full shadow-xs transition-transform ${
                  autoDetectEnabled ? 'translate-x-[15px]' : 'translate-x-0.5'
                }`}
              />
            </button>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#374151]">
              {isListeningAuto && (
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-[#15803D] animate-pulse shrink-0"
                />
              )}
              Détection automatique dès que l’appareil s’allume
            </span>
          </label>

          {pairedDeviceName && (
            <div className="flex items-center gap-2 text-[11px] text-[#6B7280]">
              <span>
                Appareil lié : <strong className="text-[#111827]">{pairedDeviceName}</strong>
              </span>
              <button
                type="button"
                onClick={onForgetDevice}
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
                Dernière lecture reçue de {liveReading.deviceName} · {formatDateTimeFr(liveReading.date)}
              </p>
              <p className="text-2xl font-bold font-mono tabular-nums text-[#14532D] mt-0.5">
                {formatGlucose(liveReading.valueMgDl, unit)}
                {liveReading.sampleLocation ? ` · ${liveReading.sampleLocation}` : ''}
              </p>
            </div>
          </div>
        )}

        {notice && (
          <p className="text-xs font-medium text-[#111827] bg-[#F7F8FA] px-3.5 py-2.5 rounded-xl">
            {notice}
          </p>
        )}
      </div>

      {/* Chart + Manual Entry Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Glucose Chart */}
        <div className="lg:col-span-8 bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#111827]">
                Évolution de la glycémie ({unit})
              </h2>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Zone verte : cible recommandée ({unit === 'mmol/L' ? '3,9 – 7,8 mmol/L' : '70 – 140 mg/dL'})
              </p>
            </div>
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

          {chartData.length === 0 ? (
            <div className="h-[260px] flex flex-col items-center justify-center text-center text-sm text-[#6B7280] bg-[#F7F8FA] rounded-xl p-6">
              <Droplet className="w-7 h-7 text-[#9CA3AF] mb-2" />
              <p className="font-medium text-[#111827]">Aucune mesure de glycémie sur cette période</p>
              <p className="text-xs mt-1 max-w-sm">
                Connectez votre lecteur sanguin Bluetooth, importez un CSV ou ajoutez une lecture manuelle avec date et heure.
              </p>
            </div>
          ) : (
            <div className="h-[280px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 12, right: 12, left: -10, bottom: 0 }}>
                  <defs>
                    <linearGradient id="glucoseGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#DC3B2A" stopOpacity={0.24} />
                      <stop offset="95%" stopColor="#DC3B2A" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148, 163, 184, 0.22)" />
                  <ReferenceArea
                    y1={targetLow}
                    y2={refTargetIdeal}
                    fill="#16A34A"
                    fillOpacity={0.08}
                  />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    padding={{ left: 10, right: 10 }}
                    minTickGap={22}
                    interval="preserveStartEnd"
                    tick={{ fontSize: 10, fill: '#6B7280' }}
                  />
                  <YAxis
                    domain={yDomain}
                    axisLine={false}
                    tickLine={false}
                    width={42}
                    tick={{ fontSize: 11, fill: '#9CA3AF' }}
                  />
                  <Tooltip
                    cursor={{ stroke: '#DC3B2A', strokeOpacity: 0.35, strokeWidth: 1.5 }}
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const pt = payload[0].payload as (typeof chartData)[number];
                      return (
                        <div className="rounded-xl border border-[#E5E9F0] bg-white px-3.5 py-2.5 shadow-md text-xs space-y-1">
                          <p className="font-semibold text-[#111827] font-mono tabular-nums text-sm">
                            {pt.value.toLocaleString('fr-FR', {
                              minimumFractionDigits: unit === 'mmol/L' ? 1 : 0,
                              maximumFractionDigits: unit === 'mmol/L' ? 1 : 0,
                            })}{' '}
                            {unit}
                          </p>
                          <p className="text-[#4B5563]">{pt.fullDate}</p>
                          <p className="font-medium text-[#111827]">
                            {pt.statusLabel}
                            {pt.contextLabel ? ` · ${pt.contextLabel}` : ''}
                          </p>
                          <p className="text-[#9CA3AF]">{pt.sourceLabel}</p>
                        </div>
                      );
                    }}
                  />
                  <ReferenceLine
                    y={targetLow}
                    stroke="#DC2626"
                    strokeDasharray="4 4"
                    strokeOpacity={0.5}
                    label={{
                      value: `Bas ${targetLow}`,
                      position: 'insideBottomRight',
                      fontSize: 10,
                      fill: '#DC2626',
                    }}
                  />
                  <ReferenceLine
                    y={targetHigh}
                    stroke="#D97706"
                    strokeDasharray="4 4"
                    strokeOpacity={0.55}
                    label={{
                      value: `Haut ${targetHigh}`,
                      position: 'insideTopRight',
                      fontSize: 10,
                      fill: '#D97706',
                    }}
                  />
                  {chartData.length >= 4 && (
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
                    dataKey="value"
                    stroke="#DC3B2A"
                    strokeWidth={2.4}
                    fillOpacity={1}
                    fill="url(#glucoseGrad)"
                    dot={(props) => {
                      const { cx, cy, payload } = props as {
                        cx?: number;
                        cy?: number;
                        payload?: (typeof chartData)[number];
                      };
                      if (typeof cx !== 'number' || typeof cy !== 'number') return <g key={`empty-${cx}-${cy}`} />;
                      if (chartData.length > 50) return <g key={`skip-${payload?.fullDate}-${cx}`} />;
                      const r = chartData.length <= 16 ? 3.5 : chartData.length <= 32 ? 2.6 : 1.9;
                      return (
                        <circle
                          key={`dot-${payload?.fullDate}-${cx}`}
                          cx={cx}
                          cy={cy}
                          r={r}
                          fill={payload?.dotColor || '#DC3B2A'}
                          stroke="#FFFFFF"
                          strokeWidth={r > 2 ? 1.5 : 1}
                          className="glucose-dot"
                        />
                      );
                    }}
                    activeDot={{ r: 5.5, strokeWidth: 2, stroke: '#FFFFFF' }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Manual Glucose Entry Form */}
        <form
          onSubmit={handleManualSubmit}
          className="lg:col-span-4 bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-3.5"
        >
          <h2 className="text-base font-semibold text-[#111827]">Ajouter une lecture</h2>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Glycémie ({unit}) *
            </label>
            <input
              type="text"
              inputMode="decimal"
              placeholder={unit === 'mmol/L' ? 'ex. 5.6' : 'ex. 101'}
              value={valueInput}
              onChange={(e) => setValueInput(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Date *</label>
              <input
                type="date"
                value={dateInput}
                onChange={(e) => setDateInput(e.target.value)}
                className="w-full h-10 px-2.5 rounded-xl border border-[#E5E9F0] text-xs focus:outline-none focus:border-[#111827]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Heure *</label>
              <input
                type="time"
                value={timeInput}
                onChange={(e) => setTimeInput(e.target.value)}
                className="w-full h-10 px-2.5 rounded-xl border border-[#E5E9F0] font-mono text-xs focus:outline-none focus:border-[#111827]"
              />
              {timeInput && (
                <p className="mt-1 text-[11px] font-mono text-[#6B7280] tabular-nums">
                  {formatHHMMAmPm(timeInput)}
                </p>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">Contexte</label>
            <select
              value={mealContext}
              onChange={(e) => setMealContext(e.target.value as GlucoseMealContext)}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] bg-white text-xs text-[#111827] focus:outline-none focus:border-[#111827]"
            >
              <option value="fasting">À jeun</option>
              <option value="before-meal">Avant repas</option>
              <option value="after-meal">Après repas</option>
              <option value="bedtime">Au coucher</option>
              <option value="other">Autre</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">Note (optionnel)</label>
            <input
              type="text"
              placeholder="ex. Après marche 30 min"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] text-xs focus:outline-none focus:border-[#111827]"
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

      {/* History Table with Date & Time */}
      <div className="bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 space-y-3 overflow-x-auto">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[#111827]">
            Historique de la glycémie
          </h2>
          {historyDesc.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (selectMode) exitSelectMode();
                else setSelectMode(true);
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

        {selectMode && historyDesc.length > 0 && (
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={toggleSelectAll}
                className="font-medium text-[#111827] hover:underline cursor-pointer"
              >
                {allSelected ? 'Tout désélectionner' : 'Tout sélectionner'}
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
                    onClick={handleConfirmBulkDelete}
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

        {historyDesc.length === 0 ? (
          <p className="text-sm text-[#6B7280] py-6 text-center">
            Aucune mesure de glycémie enregistrée.
          </p>
        ) : (
          <table className="w-full text-left text-sm min-w-[580px]">
            <thead>
              <tr className="border-b border-[#E5E9F0] text-xs font-medium text-[#6B7280]">
                {selectMode && <th className="py-2 pr-3 w-8" />}
                <th className="py-2 pr-4">Date & heure</th>
                <th className="py-2 pr-4">Glycémie</th>
                <th className="py-2 pr-4">Statut</th>
                <th className="py-2 pr-4">Contexte</th>
                <th className="py-2 pr-4">Source</th>
                {!selectMode && <th className="py-2 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F4F8]">
              {historyDesc.map((entry) => {
                const isSelected = selectedIds.includes(entry.id);
                const status = getGlucoseStatus(entry.valueMgDl, entry.mealContext);
                return (
                  <tr
                    key={entry.id}
                    onClick={() => selectMode && toggleSelect(entry.id)}
                    className={`transition-colors ${selectMode ? 'cursor-pointer' : ''} ${
                      isSelected ? 'bg-[#FEF2F2]' : selectMode ? 'hover:bg-[#F8FAFC]' : ''
                    }`}
                  >
                    {selectMode && (
                      <td className="py-2.5 pr-3">
                        <button
                          type="button"
                          aria-label={isSelected ? 'Désélectionner la mesure' : 'Sélectionner la mesure'}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelect(entry.id);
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
                    <td className="py-2.5 pr-4 text-[#4B5563] whitespace-nowrap font-mono text-xs">
                      {formatDateTimeFr(entry.date)}
                    </td>
                    <td className="py-2.5 pr-4 font-mono font-semibold tabular-nums text-[#111827] whitespace-nowrap">
                      {formatGlucose(entry.valueMgDl, unit)}
                    </td>
                    <td className={`py-2.5 pr-4 text-xs font-medium whitespace-nowrap ${status.textClass}`}>
                      {status.label}
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-[#4B5563] whitespace-nowrap">
                      {entry.mealContext ? CONTEXT_LABELS[entry.mealContext] : '—'}
                      {entry.note ? <span className="text-[#9CA3AF]"> · {entry.note}</span> : null}
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-[#6B7280] whitespace-nowrap">
                      {entry.deviceName || SOURCE_LABELS[entry.source]}
                    </td>
                    {!selectMode && (
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          aria-label="Supprimer la mesure"
                          onClick={() => onDeleteEntry(entry.id)}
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
        title="Appairer un lecteur de glycémie"
        subtitle="Connexion directe via le service BLE standard (0x1808)"
        emptyHint="Allumez votre lecteur sanguin (Accu-Chek, Contour, OneTouch, CareSens, Beurer…) et activez le Bluetooth. Vous pouvez aussi activer « Afficher tous les appareils Bluetooth » ci-dessous."
        matchDevice={isLikelyGlucoseScanResult}
        onSelect={(device) => void handleSelectNativeMeter(device)}
        onClose={handleCloseNativePicker}
      />
    </div>
  );
}
