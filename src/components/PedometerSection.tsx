import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BatteryCharging,
  Bell,
  BellOff,
  Car,
  CheckSquare,
  Footprints,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Ruler,
  Save,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { CardioSession, DistanceUnit, LengthUnit, PedometerEntry } from '../types';
import {
  cmToUnit,
  distanceUnitLabel,
  formatDuration,
  formatDurationWords,
  formatLengthFromCm,
  generateId,
  lengthUnitLabel,
  unitToCm,
  unitToMeters,
} from '../lib/utils';
import {
  clearLivePedometerTransit,
  getLivePedometerSnapshot,
  requestBatteryOptimizationExemption,
  resetLivePedometer,
  setLivePedometerGoal,
  setLivePedometerNotificationsEnabled,
  setLivePedometerSensitivity,
  setLivePedometerStrideM,
  startLivePedometer,
  subscribeLivePedometer,
  type LivePedometerSnapshot,
  type PedometerSensitivity,
} from '../lib/pedometerSensor';

interface PedometerSectionProps {
  entries: PedometerEntry[];
  heightCm: number;
  distanceUnit?: DistanceUnit;
  lengthUnit?: LengthUnit;
  latestWeightKg?: number;
  onAdd: (entry: PedometerEntry) => void;
  onAddCardio?: (session: CardioSession) => void;
  onUpdate: (entry: PedometerEntry) => void;
  onDelete: (id: string) => void;
  onDeleteMany: (ids: string[]) => void;
}

function getTodayDateInput(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDateLocal(ymd: string): string {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return ymd;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function estimatePedometerMetrics(
  steps: number,
  heightCm: number,
  weightKg?: number,
  customStrideM?: number | null
): { distanceKm: number; calories: number } {
  if (!Number.isFinite(steps) || steps <= 0) {
    return { distanceKm: 0, calories: 0 };
  }
  const hasCustom =
    typeof customStrideM === 'number' &&
    Number.isFinite(customStrideM) &&
    customStrideM >= 0.4 &&
    customStrideM <= 1.4;
  const strideM = hasCustom
    ? customStrideM
    : heightCm > 0
    ? (heightCm * 0.415) / 100
    : 0.74;
  const distanceKm = Number(((steps * strideM) / 1000).toFixed(2));
  const refWeight = weightKg && weightKg > 0 ? weightKg : 75;
  const calories = Math.round(distanceKm * refWeight * 0.75);
  return { distanceKm, calories };
}

export function PedometerSection({
  entries,
  heightCm,
  distanceUnit = 'm',
  lengthUnit = 'cm',
  latestWeightKg,
  onAdd,
  onAddCardio,
  onUpdate,
  onDelete,
  onDeleteMany,
}: PedometerSectionProps) {
  const formRef = useRef<HTMLFormElement | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [date, setDate] = useState(() => getTodayDateInput());
  const [steps, setSteps] = useState('');
  const [durationMin, setDurationMin] = useState('');
  const [customDistance, setCustomDistance] = useState('');
  const [customCalories, setCustomCalories] = useState('');
  const [notes, setNotes] = useState('');
  const [formMsg, setFormMsg] = useState<string | null>(null);

  // Selection / bulk delete state (mirrors ScaleView history UX)
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);

  // Built-in live pedometer state (singleton continues counting across tab switches)
  const [live, setLive] = useState<LivePedometerSnapshot>(() => getLivePedometerSnapshot());
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalInput, setGoalInput] = useState(() => String(getLivePedometerSnapshot().dailyGoal));
  const [showCalib, setShowCalib] = useState(false);
  const [calibDistanceM, setCalibDistanceM] = useState('');
  const [calibSteps, setCalibSteps] = useState('');
  const [calibStrideCm, setCalibStrideCm] = useState('');
  const [confirmResetLive, setConfirmResetLive] = useState(false);
  const [liveNotice, setLiveNotice] = useState<string | null>(null);

  useEffect(() => {
    return subscribeLivePedometer(setLive);
  }, []);

  const defaultStrideM = heightCm > 0 ? (heightCm * 0.415) / 100 : 0.74;
  const activeStrideM = live.customStrideM ?? defaultStrideM;
  const activeStrideCm = activeStrideM * 100;
  const distLabel = distanceUnitLabel(distanceUnit);
  const lenLabel = lengthUnitLabel(lengthUnit);
  const activeStrideDisplay = formatLengthFromCm(activeStrideCm, lengthUnit);
  const defaultStrideDisplay = formatLengthFromCm(defaultStrideM * 100, lengthUnit);

  const todayYmd = getTodayDateInput();
  const todaySavedSteps = useMemo(
    () => entries.filter((e) => e.date === todayYmd).reduce((acc, e) => acc + e.steps, 0),
    [entries, todayYmd]
  );
  const totalTodaySteps = todaySavedSteps + live.steps;
  const goalPct = Math.min(100, Math.round((totalTodaySteps / Math.max(1, live.dailyGoal)) * 100));
  const liveMetrics = useMemo(
    () => estimatePedometerMetrics(live.steps, heightCm, latestWeightKg, live.customStrideM),
    [live.steps, heightCm, latestWeightKg, live.customStrideM]
  );

  const handleSaveCalibration = (e: React.FormEvent) => {
    e.preventDefault();
    const distRaw = parseFloat(calibDistanceM.replace(',', '.'));
    const st = parseInt(calibSteps, 10);
    const directLenRaw = parseFloat(calibStrideCm.replace(',', '.'));

    let nextStrideM: number | null = null;
    const distMeters = Number.isFinite(distRaw) ? unitToMeters(distRaw, distanceUnit) : NaN;
    if (Number.isFinite(distMeters) && distMeters >= 10 && Number.isFinite(st) && st >= 10) {
      nextStrideM = distMeters / st;
    } else if (Number.isFinite(directLenRaw) && directLenRaw > 0) {
      const directCm = unitToCm(directLenRaw, lengthUnit);
      if (directCm >= 40 && directCm <= 140) {
        nextStrideM = directCm / 100;
      }
    }

    if (nextStrideM === null || nextStrideM < 0.4 || nextStrideM > 1.4) {
      const minDistLabel = distanceUnit === 'ft' ? '33 pi' : '10 m';
      const rangeLenLabel = lengthUnit === 'in' ? '15,7 et 55,1 po' : '40 et 140 cm';
      setLiveNotice(
        `Entrez une distance (min ${minDistLabel}) et un nombre de pas, ou une foulée entre ${rangeLenLabel}.`
      );
      window.setTimeout(() => setLiveNotice(null), 3500);
      return;
    }

    setLivePedometerStrideM(nextStrideM);
    setCalibDistanceM('');
    setCalibSteps('');
    setCalibStrideCm(String(cmToUnit(nextStrideM * 100, lengthUnit)));
    setShowCalib(false);
    setLiveNotice(`Foulée calibrée à ${formatLengthFromCm(nextStrideM * 100, lengthUnit)}/pas.`);
    window.setTimeout(() => setLiveNotice(null), 3000);
  };

  const handleSaveLiveSteps = () => {
    if (live.steps <= 0) return;
    const durationSec = Math.max(60, live.elapsedSec);
    const durationMin = Math.max(1, Math.round(durationSec / 60));
    const nowIso = new Date().toISOString();
    const today = getTodayDateInput();
    onAdd({
      id: generateId('pedo'),
      date: today,
      steps: live.steps,
      durationMin,
      distanceKm: liveMetrics.distanceKm,
      calories: liveMetrics.calories,
      notes: 'Podomètre intégré',
      createdAt: nowIso,
    });
    const savedCount = live.steps;
    resetLivePedometer();
    setConfirmResetLive(false);
    setLiveNotice(`${savedCount.toLocaleString('fr-FR')} pas enregistrés dans l’historique.`);
    window.setTimeout(() => setLiveNotice(null), 3400);
  };

  const handleToggleNotifications = async () => {
    const result = await setLivePedometerNotificationsEnabled(!live.notificationsEnabled);
    if (!result.ok && result.message) {
      setLiveNotice(result.message);
      window.setTimeout(() => setLiveNotice(null), 4000);
    } else if (!live.notificationsEnabled) {
      setLiveNotice('Notification permanente activée dans le panneau des notifications.');
      window.setTimeout(() => setLiveNotice(null), 3000);
    }
  };

  const handleSaveGoal = (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseInt(goalInput, 10);
    if (Number.isFinite(val) && val >= 500 && val <= 100000) {
      setLivePedometerGoal(val);
    }
    setEditingGoal(false);
  };

  const sortedEntries = useMemo(
    () => [...entries].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
    [entries]
  );

  const parsedSteps = parseInt(steps, 10) || 0;
  const estimated = useMemo(
    () => estimatePedometerMetrics(parsedSteps, heightCm, latestWeightKg, live.customStrideM),
    [parsedSteps, heightCm, latestWeightKg, live.customStrideM]
  );

  const resetForm = () => {
    setEditingId(null);
    setDate(getTodayDateInput());
    setSteps('');
    setDurationMin('');
    setCustomDistance('');
    setCustomCalories('');
    setNotes('');
  };

  const handleStartEdit = (entry: PedometerEntry) => {
    setEditingId(entry.id);
    setDate(entry.date);
    setSteps(String(entry.steps));
    setDurationMin(String(entry.durationMin));
    setCustomDistance(String(entry.distanceKm));
    setCustomCalories(String(entry.calories));
    setNotes(entry.notes || '');
    setFormMsg(null);
    setSelecting(false);
    setSelectedIds(new Set());
    setConfirmBulkDelete(false);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const s = parseInt(steps, 10);
    const dur = parseFloat(durationMin.replace(',', '.'));
    if (!Number.isFinite(s) || s <= 0) {
      setFormMsg('Entrez un nombre de pas valide.');
      return;
    }
    if (!Number.isFinite(dur) || dur <= 0) {
      setFormMsg('Entrez une durée en minutes valide.');
      return;
    }
    if (!date) {
      setFormMsg('Choisissez une date.');
      return;
    }

    const parsedDist = customDistance
      ? parseFloat(customDistance.replace(',', '.'))
      : estimated.distanceKm;
    const parsedCal = customCalories
      ? parseInt(customCalories, 10)
      : estimated.calories;

    const distanceKm =
      Number.isFinite(parsedDist) && parsedDist >= 0
        ? Number(parsedDist.toFixed(2))
        : estimated.distanceKm;
    const calories =
      Number.isFinite(parsedCal) && parsedCal >= 0 ? parsedCal : estimated.calories;

    if (editingId) {
      const original = entries.find((item) => item.id === editingId);
      onUpdate({
        id: editingId,
        date,
        steps: s,
        durationMin: Math.round(dur),
        distanceKm,
        calories,
        notes: notes.trim() || undefined,
        createdAt: original?.createdAt || new Date().toISOString(),
      });
      setFormMsg('Entrée podomètre modifiée.');
    } else {
      onAdd({
        id: generateId('pedo'),
        date,
        steps: s,
        durationMin: Math.round(dur),
        distanceKm,
        calories,
        notes: notes.trim() || undefined,
        createdAt: new Date().toISOString(),
      });
      setFormMsg('Entrée podomètre ajoutée aux données journalières.');
    }

    resetForm();
    window.setTimeout(() => setFormMsg(null), 2600);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setConfirmBulkDelete(false);
  };

  const allSelected =
    sortedEntries.length > 0 && sortedEntries.every((e) => selectedIds.has(e.id));

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(sortedEntries.map((e) => e.id)));
    }
    setConfirmBulkDelete(false);
  };

  const exitSelection = () => {
    setSelecting(false);
    setSelectedIds(new Set());
    setConfirmBulkDelete(false);
  };

  const handleConfirmDeleteSelected = () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (editingId && selectedIds.has(editingId)) resetForm();
    onDeleteMany(ids);
    exitSelection();
  };

  const totalSteps7d = useMemo(() => {
    const cutoff = new Date();
    cutoff.setHours(0, 0, 0, 0);
    cutoff.setDate(cutoff.getDate() - 6);
    const cutoffStr = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(cutoff.getDate()).padStart(2, '0')}`;
    return entries
      .filter((e) => e.date >= cutoffStr)
      .reduce((acc, e) => acc + e.steps, 0);
  }, [entries]);

  const ringRadius = 54;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - goalPct / 100);

  return (
    <div className="space-y-5">
      {/* Live Built-in Pedometer Card */}
      <section className="bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                live.status === 'listening'
                  ? 'bg-[#DCFCE7] text-[#15803D]'
                  : 'bg-[#F1F4FB] text-[#111827]'
              }`}
            >
              <Footprints className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-[#111827]">
                  Podomètre intégré en direct
                </h2>
                {live.status === 'listening' && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A] animate-pulse" />
                    Actif 24/7
                  </span>
                )}
                {live.inTransit && (
                  <button
                    type="button"
                    onClick={() => clearLivePedometerTransit()}
                    title="Débloquer si vous n’êtes pas en trajet"
                    className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#FFF7ED] text-[#C2410C] border border-[#FED7AA] hover:bg-[#FFEDD5] cursor-pointer transition-colors"
                  >
                    <Car className="w-3 h-3" />
                    {live.transitType === 'bicycle' ? 'Vélo · bloqué' : 'Véhicule · bloqué'}
                    <X className="w-3 h-3 ml-0.5" />
                  </button>
                )}
                {(live.status === 'unsupported' || live.status === 'no-signal' || live.status === 'permission-denied') && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#F3F4F6] text-[#4B5563] border border-[#E5E9F0]">
                    Capteur indisponible
                  </span>
                )}
              </div>
              {live.status === 'listening' && !live.gaitConfirmed && live.pendingSteps > 0 && (
                <p className="text-[11px] text-[#1D4ED8] mt-1 tabular-nums">
                  Vérification de la marche ({live.pendingSteps}/{live.mode === 'android-native' ? 10 : 8} foulées régulières)…
                </p>
              )}
              {live.rejectedCount > 0 && (
                <p className="text-[11px] text-[#6B7280] mt-0.5 tabular-nums">
                  {live.rejectedCount} vibration{live.rejectedCount > 1 ? 's' : ''} / manipulation{live.rejectedCount > 1 ? 's' : ''} ignorée{live.rejectedCount > 1 ? 's' : ''} aujourd’hui.
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
            <button
              type="button"
              onClick={() => void handleToggleNotifications()}
              className={`h-9 px-3 rounded-xl text-[11px] font-medium inline-flex items-center gap-1.5 border cursor-pointer transition-colors whitespace-nowrap ${
                live.notificationsEnabled
                  ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                  : 'bg-white border-[#E5E9F0] text-[#374151] hover:bg-[#F7F8FA]'
              }`}
            >
              {live.notificationsEnabled ? (
                <Bell className="w-3.5 h-3.5" />
              ) : (
                <BellOff className="w-3.5 h-3.5" />
              )}
              {live.notificationsEnabled ? 'Notification active' : 'Panneau notifications'}
            </button>

            {live.mode !== 'android-native' && (
              <div className="inline-flex items-center gap-1 p-1 bg-[#F3F4F6] rounded-xl">
                {([
                  ['low', 'Faible'],
                  ['normal', 'Normale'],
                  ['high', 'Haute'],
                ] as Array<[PedometerSensitivity, string]>).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    title={`Sensibilité ${label.toLowerCase()}`}
                    onClick={() => setLivePedometerSensitivity(val)}
                    className={`h-7 px-2.5 rounded-lg text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
                      live.sensitivity === val
                        ? 'bg-white text-[#111827] shadow-xs'
                        : 'text-[#6B7280] hover:text-[#111827]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {live.error && (
          <div className="rounded-xl bg-[#FFFBEB] border border-[#FDE68A] px-3.5 py-2.5 text-xs text-[#92400E]">
            {live.error}
          </div>
        )}

        {liveNotice && (
          <div className="rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] px-3.5 py-2.5 text-xs text-[#15803D]">
            {liveNotice}
          </div>
        )}

        <div className="flex flex-col md:flex-row md:items-center gap-5">
          {/* Progress Ring */}
          <div className="relative w-32 h-32 mx-auto md:mx-0 shrink-0">
            <svg viewBox="0 0 128 128" className="w-full h-full -rotate-90">
              <circle
                cx="64"
                cy="64"
                r={ringRadius}
                fill="none"
                stroke="#F1F4F8"
                strokeWidth="10"
              />
              <circle
                cx="64"
                cy="64"
                r={ringRadius}
                fill="none"
                stroke={goalPct >= 100 ? '#16A34A' : '#DC3B2A'}
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                className="transition-all duration-300"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-2xl font-bold font-mono tabular-nums text-[#111827] leading-none">
                {totalTodaySteps.toLocaleString('fr-FR')}
              </span>
              <span className="text-[10px] text-[#6B7280] mt-1 tabular-nums">
                / {live.dailyGoal.toLocaleString('fr-FR')} pas
              </span>
              <span className="text-[10px] font-semibold text-[#DC3B2A] tabular-nums mt-0.5">
                {goalPct}%
              </span>
            </div>
          </div>

          {/* KPI Readouts & Controls */}
          <div className="flex-1 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                <p className="text-[11px] text-[#6B7280]">Session en cours</p>
                <p className="text-lg font-bold font-mono tabular-nums text-[#111827] mt-0.5">
                  {live.steps.toLocaleString('fr-FR')}
                </p>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                <p className="text-[11px] text-[#6B7280]">Distance</p>
                <p className="text-lg font-bold font-mono tabular-nums text-[#111827] mt-0.5">
                  {liveMetrics.distanceKm.toLocaleString('fr-FR')} km
                </p>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                <p className="text-[11px] text-[#6B7280]">Calories</p>
                <p className="text-lg font-bold font-mono tabular-nums text-[#111827] mt-0.5">
                  {liveMetrics.calories} kcal
                </p>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                <p className="text-[11px] text-[#6B7280]">Durée</p>
                <p className="text-lg font-bold font-mono tabular-nums text-[#111827] mt-0.5">
                  {formatDuration(live.elapsedSec)}
                </p>
                {live.cadenceSpm > 0 && (
                  <p className="text-[10px] text-[#15803D] tabular-nums">
                    {live.cadenceSpm} pas/min
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {live.status === 'listening' ? (
                <div className="h-10 px-3.5 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D] text-xs font-semibold inline-flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-[#16A34A] animate-pulse" />
                  Suivi continu actif
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void startLivePedometer()}
                  className="h-10 px-4 rounded-xl bg-[#DC3B2A] hover:bg-[#C23222] text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  Activer le suivi continu
                </button>
              )}

              <button
                type="button"
                disabled={live.steps <= 0}
                onClick={handleSaveLiveSteps}
                className="h-10 px-4 rounded-xl bg-white border border-[#E5E9F0] hover:bg-[#F7F8FA] text-[#111827] text-sm font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-40"
              >
                <Save className="w-4 h-4" />
                Enregistrer les pas
              </button>

              {(live.steps > 0 || live.elapsedSec > 0) &&
                (confirmResetLive ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        resetLivePedometer();
                        setConfirmResetLive(false);
                      }}
                      className="h-10 px-3 rounded-xl bg-[#DC3B2A] text-white text-xs font-medium cursor-pointer"
                    >
                      Confirmer
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmResetLive(false)}
                      className="h-10 px-3 rounded-xl border border-[#E5E9F0] bg-white text-xs text-[#4B5563] cursor-pointer"
                    >
                      Annuler
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmResetLive(true)}
                    className="h-10 px-3 rounded-xl border border-[#E5E9F0] bg-white hover:bg-[#F7F8FA] text-xs font-medium text-[#6B7280] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Réinitialiser
                  </button>
                ))}

              <div className="flex flex-wrap items-center gap-3 ml-auto">
                {live.mode === 'android-native' && !live.batteryOptimizationIgnored && (
                  <button
                    type="button"
                    onClick={() => void requestBatteryOptimizationExemption()}
                    className="h-8 px-2.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[#B45309] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-[#FEF3C7]"
                  >
                    <BatteryCharging className="w-3.5 h-3.5" />
                    Batterie illimitée
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setCalibStrideCm(String(cmToUnit(activeStrideCm, lengthUnit)));
                    setShowCalib((prev) => !prev);
                  }}
                  className="text-xs text-[#6B7280] hover:text-[#111827] inline-flex items-center gap-1 underline cursor-pointer"
                >
                  <Ruler className="w-3.5 h-3.5" />
                  Foulée : {activeStrideDisplay}{live.customStrideM ? ' (calibrée)' : ''}
                </button>

                {editingGoal ? (
                  <form onSubmit={handleSaveGoal} className="inline-flex items-center gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[5000, 7500, 10000, 12000, 15000].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            setLivePedometerGoal(preset);
                            setGoalInput(String(preset));
                            setEditingGoal(false);
                          }}
                          className={`h-8 px-2 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                            live.dailyGoal === preset
                              ? 'bg-[#111827] text-white'
                              : 'bg-white border border-[#E5E9F0] text-[#374151] hover:bg-[#F3F4F6]'
                          }`}
                        >
                          {preset.toLocaleString('fr-FR')}
                        </button>
                      ))}
                      <input
                        type="number"
                        min="500"
                        max="100000"
                        step="500"
                        value={goalInput}
                        onChange={(e) => setGoalInput(e.target.value)}
                        className="w-24 h-8 px-2.5 rounded-lg border border-[#E5E9F0] text-xs font-mono tabular-nums"
                      />
                      <button
                        type="submit"
                        className="h-8 px-2.5 rounded-lg bg-[#111827] text-white text-xs font-medium cursor-pointer"
                      >
                        OK
                      </button>
                    </div>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setGoalInput(String(live.dailyGoal));
                      setEditingGoal(true);
                    }}
                    className="text-xs text-[#6B7280] hover:text-[#111827] underline cursor-pointer"
                  >
                    Objectif : {live.dailyGoal.toLocaleString('fr-FR')} pas
                  </button>
                )}
              </div>
            </div>

            {showCalib && (
              <form
                onSubmit={handleSaveCalibration}
                className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#111827]">
                    Calibration de la foulée
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowCalib(false)}
                    className="w-6 h-6 rounded-md text-[#6B7280] hover:bg-[#E5E9F0] flex items-center justify-center cursor-pointer"
                    aria-label="Fermer la calibration"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-[#4B5563] mb-1">
                      Distance parcourue ({distLabel})
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder={distanceUnit === 'ft' ? 'ex. 328' : 'ex. 100'}
                      value={calibDistanceM}
                      onChange={(e) => setCalibDistanceM(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg border border-[#E5E9F0] bg-white text-xs font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#4B5563] mb-1">Pas comptés</label>
                    <input
                      type="number"
                      min="1"
                      inputMode="numeric"
                      placeholder="ex. 132"
                      value={calibSteps}
                      onChange={(e) => setCalibSteps(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg border border-[#E5E9F0] bg-white text-xs font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#4B5563] mb-1">
                      Ou foulée directe ({lenLabel})
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder={String(cmToUnit(activeStrideCm, lengthUnit))}
                      value={calibStrideCm}
                      onChange={(e) => setCalibStrideCm(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg border border-[#E5E9F0] bg-white text-xs font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    className="h-8 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium cursor-pointer hover:bg-[#1F2937]"
                  >
                    Enregistrer la foulée
                  </button>
                  {live.customStrideM !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        setLivePedometerStrideM(null);
                        setCalibStrideCm(String(cmToUnit(defaultStrideM * 100, lengthUnit)));
                        setShowCalib(false);
                        setLiveNotice('Foulée réinitialisée selon votre taille.');
                        window.setTimeout(() => setLiveNotice(null), 2600);
                      }}
                      className="h-8 px-3 rounded-lg bg-white border border-[#E5E9F0] text-xs text-[#4B5563] hover:text-[#111827] cursor-pointer"
                    >
                      Auto ({defaultStrideDisplay} selon taille)
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Pedometer entry / edit form */}
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        className="lg:col-span-5 bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#F1F4FB] text-[#111827] flex items-center justify-center shrink-0">
              <Footprints className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#111827]">
                {editingId ? 'Modifier le podomètre' : 'Podomètre'}
              </h2>
              <p className="text-xs text-[#6B7280]">
                Ajouté automatiquement aux totaux journaliers (calories, distance, temps).
              </p>
            </div>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="w-8 h-8 rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] flex items-center justify-center cursor-pointer shrink-0"
              aria-label="Annuler la modification"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="block text-xs font-medium text-[#374151] mb-1">Date</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] text-sm focus:outline-none focus:border-[#111827]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">Nombre de pas</label>
            <input
              type="number"
              min="1"
              inputMode="numeric"
              placeholder="ex. 8500"
              value={steps}
              onChange={(e) => {
                setSteps(e.target.value);
                if (!editingId) {
                  setCustomDistance('');
                  setCustomCalories('');
                }
              }}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">Durée (min)</label>
            <input
              type="number"
              min="1"
              inputMode="numeric"
              placeholder="ex. 65"
              value={durationMin}
              onChange={(e) => setDurationMin(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Distance (km) <span className="text-[#9CA3AF] font-normal">auto</span>
            </label>
            <input
              type="text"
              inputMode="decimal"
              placeholder={estimated.distanceKm > 0 ? String(estimated.distanceKm) : 'Auto'}
              value={customDistance}
              onChange={(e) => setCustomDistance(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Calories (kcal) <span className="text-[#9CA3AF] font-normal">auto</span>
            </label>
            <input
              type="number"
              min="0"
              inputMode="numeric"
              placeholder={estimated.calories > 0 ? String(estimated.calories) : 'Auto'}
              value={customCalories}
              onChange={(e) => setCustomCalories(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
            />
          </div>
        </div>

        {parsedSteps > 0 && (
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] px-3.5 py-2.5 flex items-center justify-between text-xs">
            <span className="text-[#6B7280]">Estimation selon votre profil :</span>
            <span className="font-mono font-semibold tabular-nums text-[#111827]">
              {estimated.distanceKm.toLocaleString('fr-FR')} km · {estimated.calories} kcal
            </span>
          </div>
        )}

        <input
          type="text"
          placeholder="Note (travail, balade, courses…)"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] text-sm focus:outline-none focus:border-[#111827]"
        />

        {formMsg && <p className="text-xs text-[#374151]">{formMsg}</p>}

        <div className="flex items-center gap-2">
          <button
            type="submit"
            className="flex-1 h-11 rounded-xl bg-[#111827] text-white text-sm font-medium hover:bg-[#1F2937] inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {editingId ? <Pencil className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            {editingId ? 'Enregistrer la modification' : 'Ajouter au podomètre'}
          </button>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="h-11 px-4 rounded-xl border border-[#E5E9F0] bg-white text-sm font-medium text-[#4B5563] hover:text-[#111827] cursor-pointer"
            >
              Annuler
            </button>
          )}
        </div>
      </form>

      {/* Dedicated Pedometer History */}
      <div className="lg:col-span-7 bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#111827]">Historique podomètre</h2>
            <p className="text-xs text-[#6B7280] tabular-nums mt-0.5">
              {totalSteps7d.toLocaleString('fr-FR')} pas sur les 7 derniers jours
            </p>
          </div>

          {sortedEntries.length > 0 && (
            <div className="flex items-center gap-2">
              {selecting ? (
                <>
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="h-8 px-2.5 rounded-lg border border-[#E5E9F0] text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] cursor-pointer"
                  >
                    {allSelected ? 'Tout désélectionner' : 'Tout sélectionner'}
                  </button>
                  {selectedIds.size > 0 && !confirmBulkDelete && (
                    <button
                      type="button"
                      onClick={() => setConfirmBulkDelete(true)}
                      className="h-8 px-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#DC3B2A] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Supprimer ({selectedIds.size})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={exitSelection}
                    className="h-8 px-2.5 rounded-lg border border-[#E5E9F0] text-xs font-medium text-[#6B7280] hover:text-[#111827] cursor-pointer"
                  >
                    Terminer
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSelecting(true);
                    setSelectedIds(new Set());
                    setConfirmBulkDelete(false);
                  }}
                  className="h-8 px-3 rounded-lg border border-[#E5E9F0] text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] cursor-pointer"
                >
                  Sélectionner
                </button>
              )}
            </div>
          )}
        </div>

        {confirmBulkDelete && selectedIds.size > 0 && (
          <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#B91C1C]">
              Supprimer {selectedIds.size} entrée{selectedIds.size > 1 ? 's' : ''} de podomètre ?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleConfirmDeleteSelected}
                className="h-7 px-3 rounded-lg bg-[#DC3B2A] text-white text-xs font-medium cursor-pointer hover:bg-[#C23222]"
              >
                Confirmer
              </button>
              <button
                type="button"
                onClick={() => setConfirmBulkDelete(false)}
                className="h-7 px-2.5 rounded-lg bg-white border border-[#E5E9F0] text-xs font-medium text-[#4B5563] cursor-pointer"
              >
                Annuler
              </button>
            </div>
          </div>
        )}

        {sortedEntries.length === 0 ? (
          <div className="py-8 text-center rounded-xl bg-[#F7F8FA]">
            <Footprints className="w-6 h-6 text-[#9CA3AF] mx-auto mb-1.5" />
            <p className="text-sm font-medium text-[#111827]">Aucune entrée de podomètre</p>
            <p className="text-xs text-[#6B7280] mt-1">
              Ajoutez vos pas et la durée du jour pour les cumuler à vos statistiques.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#F1F4F8]">
            {sortedEntries.map((entry) => {
              const isSelected = selectedIds.has(entry.id);
              const isEditing = editingId === entry.id;
              return (
                <div
                  key={entry.id}
                  onClick={selecting ? () => toggleSelect(entry.id) : undefined}
                  className={`py-3 px-2 -mx-2 rounded-xl flex items-center justify-between gap-3 transition-colors ${
                    selecting ? 'cursor-pointer hover:bg-[#F8FAFC]' : ''
                  } ${isSelected ? 'bg-[#FEF2F2]/60' : ''} ${
                    isEditing ? 'bg-[#F1F4FB]/70' : ''
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {selecting && (
                      <span className="shrink-0 text-[#DC3B2A]">
                        {isSelected ? (
                          <CheckSquare className="w-4.5 h-4.5" />
                        ) : (
                          <Square className="w-4.5 h-4.5 text-[#9CA3AF]" />
                        )}
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#111827] font-mono tabular-nums">
                        {entry.steps.toLocaleString('fr-FR')} pas
                        <span className="font-sans font-normal text-xs text-[#6B7280] ml-2 capitalize">
                          {formatDateLocal(entry.date)}
                        </span>
                      </p>
                      <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
                        {formatDurationWords(entry.durationMin * 60)}
                        {' · '}
                        {entry.distanceKm.toLocaleString('fr-FR')} km
                        {' · '}
                        {entry.calories} kcal
                      </p>
                      {entry.notes && (
                        <p className="text-xs text-[#4B5563] mt-0.5">{entry.notes}</p>
                      )}
                    </div>
                  </div>

                  {!selecting && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label="Modifier l’entrée podomètre"
                        onClick={() => handleStartEdit(entry)}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Supprimer l’entrée podomètre"
                        onClick={() => {
                          if (editingId === entry.id) resetForm();
                          onDelete(entry.id);
                        }}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-[#9CA3AF] hover:text-[#DC3B2A] hover:bg-[#FEF2F2] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      </section>
    </div>
  );
}
