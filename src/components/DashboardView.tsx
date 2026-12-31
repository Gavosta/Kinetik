import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bluetooth,
  Check,
  Droplet,
  Dumbbell,
  Flame,
  Footprints,
  GripVertical,
  ListChecks,
  Maximize2,
  Minimize2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  AppTab,
  CardioSession,
  Exercise,
  GlucoseEntry,
  GlucoseUnit,
  PedometerEntry,
  ProgressPhoto,
  UserProfile,
  WeightEntry,
  WorkoutSession,
  WorkoutTemplate,
} from '../types';
import {
  computeWeeklySummary,
  dateKeyLocal,
  isPedometerCardioSession,
} from './dashboard/dashboardStats';
import type { BluetoothStatus } from '../lib/bluetoothScale';
import { WeeklySummaryCard } from './dashboard/WeeklySummaryCard';
import { MonthlyCalendarCard } from './dashboard/MonthlyCalendarCard';
import { MuscleRadarCard } from './dashboard/MuscleRadarCard';
import { PersonalRecordsCard } from './dashboard/PersonalRecordsCard';
import {
  DASHBOARD_WIDGETS,
  DEFAULT_DASHBOARD_LAYOUT,
  loadDashboardLayout,
  saveDashboardLayout,
  WIDGET_MAP,
  type DashboardLayoutState,
  type DashboardWidgetId,
} from './dashboard/widgetConfig';
import {
  displayGlucoseValue,
  formatDateTimeFr,
  formatDateTimeShortFr,
  getGlucoseStatus,
} from '../lib/bluetoothGlucose';
import {
  formatDateShort,
  formatDurationWords,
  formatTimeAmPm,
  formatWeight,
  kgToUnit,
} from '../lib/utils';
import {
  getLivePedometerSnapshot,
  setLivePedometerGoal,
  subscribeLivePedometer,
  type LivePedometerSnapshot,
} from '../lib/pedometerSensor';
import { estimatePedometerMetrics } from './PedometerSection';

interface DashboardViewProps {
  profile: UserProfile;
  exercises: Exercise[];
  workouts: WorkoutSession[];
  templates: WorkoutTemplate[];
  cardio: CardioSession[];
  pedometer: PedometerEntry[];
  weights: WeightEntry[];
  glucose: GlucoseEntry[];
  photos: ProgressPhoto[];
  onNavigate: (tab: AppTab) => void;
  onStartWorkout: () => void;
  onStartFromTemplate: (template: WorkoutTemplate) => void;
  onManageLists: () => void;
  onDeleteWorkoutSets: (targets: Array<{ workoutId: string; logId: string; setId: string }>) => void;
  glucoseBtStatus?: BluetoothStatus;
  pairedGlucoseName?: string | null;
  glucoseAutoDetect?: boolean;
  onReadGlucoseAll?: () => void;
  dashboardLayout?: DashboardLayoutState;
  onDashboardLayoutChange?: (next: DashboardLayoutState) => void;
  onUpdateWeeklyWorkoutGoal?: (goal: number) => void;
}

export function DashboardView({
  profile,
  exercises,
  workouts,
  templates,
  cardio,
  pedometer,
  weights,
  glucose,
  photos,
  onNavigate,
  onStartWorkout,
  onStartFromTemplate,
  onManageLists,
  onDeleteWorkoutSets,
  glucoseBtStatus,
  pairedGlucoseName,
  glucoseAutoDetect,
  onReadGlucoseAll,
  dashboardLayout,
  onDashboardLayoutChange,
  onUpdateWeeklyWorkoutGoal,
}: DashboardViewProps) {
  const [editingWorkoutGoal, setEditingWorkoutGoal] = useState(false);
  const [draftWorkoutGoal, setDraftWorkoutGoal] = useState(String(profile.weeklyWorkoutGoal));

  const openWorkoutGoalEditor = (e: React.MouseEvent) => {
    e.stopPropagation();
    setDraftWorkoutGoal(String(profile.weeklyWorkoutGoal));
    setEditingWorkoutGoal(true);
  };

  const commitWorkoutGoal = (value?: number) => {
    const raw = value !== undefined ? value : parseInt(draftWorkoutGoal, 10);
    if (!Number.isFinite(raw) || raw < 1) return;
    const clamped = Math.min(14, Math.round(raw));
    onUpdateWeeklyWorkoutGoal?.(clamped);
    setDraftWorkoutGoal(String(clamped));
    setEditingWorkoutGoal(false);
  };

  const [viewDate, setViewDate] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });

  // Customizable widget layout state (controlled by App.tsx when provided so it syncs with Drive)
  const [internalLayout, setInternalLayout] = useState<DashboardLayoutState>(() =>
    loadDashboardLayout()
  );
  const layout = dashboardLayout ?? internalLayout;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const setLayout = useCallback(
    (updater: DashboardLayoutState | ((prev: DashboardLayoutState) => DashboardLayoutState)) => {
      const next = typeof updater === 'function' ? updater(layoutRef.current) : updater;
      layoutRef.current = next;
      if (onDashboardLayoutChange) {
        onDashboardLayoutChange(next);
      } else {
        setInternalLayout(next);
      }
    },
    [onDashboardLayoutChange]
  );

  const [isEditing, setIsEditing] = useState(false);
  const [addPanelOpen, setAddPanelOpen] = useState(false);
  const [draggedId, setDraggedId] = useState<DashboardWidgetId | null>(null);
  const [dragOverId, setDragOverId] = useState<DashboardWidgetId | null>(null);

  useEffect(() => {
    if (!onDashboardLayoutChange) {
      saveDashboardLayout(layout);
    }
  }, [layout, onDashboardLayoutChange]);

  const weeklySummary = useMemo(() => computeWeeklySummary(workouts), [workouts]);
  const latestWeight = useMemo(() => {
    if (weights.length === 0) return null;
    return [...weights].sort((a, b) => b.date.localeCompare(a.date))[0];
  }, [weights]);

  const [livePedo, setLivePedo] = useState<LivePedometerSnapshot>(() =>
    getLivePedometerSnapshot()
  );
  const [editingStepGoal, setEditingStepGoal] = useState(false);
  const [stepGoalDraft, setStepGoalDraft] = useState(() =>
    String(getLivePedometerSnapshot().dailyGoal || 10000)
  );

  useEffect(() => {
    return subscribeLivePedometer(setLivePedo);
  }, []);

  const handleSaveStepGoal = (val: number) => {
    if (Number.isFinite(val) && val >= 500 && val <= 100000) {
      setLivePedometerGoal(val);
      setStepGoalDraft(String(Math.round(val)));
    }
    setEditingStepGoal(false);
  };

  const livePedoMetrics = useMemo(
    () =>
      estimatePedometerMetrics(
        livePedo.steps,
        profile.heightCm,
        latestWeight?.weightKg,
        livePedo.customStrideM
      ),
    [livePedo.steps, profile.heightCm, latestWeight?.weightKg, livePedo.customStrideM]
  );

  const weightChartData = useMemo(() => {
    const rows = [...weights]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-30)
      .map((w) => ({
        date: formatDateShort(w.date),
        weight: kgToUnit(w.weightKg, profile.unit),
      }));
    return rows;
  }, [weights, profile.unit]);

  const weightChartAvg = useMemo(() => {
    if (weightChartData.length < 2) return null;
    const sum = weightChartData.reduce((acc, w) => acc + w.weight, 0);
    return Number((sum / weightChartData.length).toFixed(1));
  }, [weightChartData]);

  const glucoseUnit: GlucoseUnit = profile.glucoseUnit || 'mmol/L';
  const latestGlucose = useMemo(() => {
    if (glucose.length === 0) return null;
    return [...glucose].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];
  }, [glucose]);
  const todayGlucose = useMemo(() => {
    const todayKey = dateKeyLocal(new Date());
    return glucose
      .filter((g) => {
        const dt = new Date(g.date);
        return !Number.isNaN(dt.getTime()) && dateKeyLocal(dt) === todayKey;
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [glucose]);
  const todayGlucoseAvgMgDl = useMemo(() => {
    if (todayGlucose.length === 0) return null;
    const sum = todayGlucose.reduce((acc, g) => acc + g.valueMgDl, 0);
    return sum / todayGlucose.length;
  }, [todayGlucose]);
  const glucoseChartData = useMemo(() => {
    return [...glucose]
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
      .slice(-30)
      .map((g) => {
        const status = getGlucoseStatus(g.valueMgDl, g.mealContext);
        return {
          label: formatDateTimeShortFr(g.date),
          fullDate: formatDateTimeFr(g.date),
          value: displayGlucoseValue(g.valueMgDl, glucoseUnit),
          statusLabel: status.label,
          dotColor: status.dotColor,
        };
      });
  }, [glucose, glucoseUnit]);

  const glucoseChartAvg = useMemo(() => {
    if (glucoseChartData.length < 2) return null;
    const sum = glucoseChartData.reduce((acc, g) => acc + g.value, 0);
    return Number((sum / glucoseChartData.length).toFixed(glucoseUnit === 'mmol/L' ? 1 : 0));
  }, [glucoseChartData, glucoseUnit]);

  const pedometer7d = useMemo(() => {
    const byDate = new Map<string, { steps: number; calories: number; distanceKm: number }>();
    for (const p of pedometer) {
      const prev = byDate.get(p.date) || { steps: 0, calories: 0, distanceKm: 0 };
      byDate.set(p.date, {
        steps: prev.steps + (p.steps || 0),
        calories: prev.calories + (p.calories || 0),
        distanceKm: prev.distanceKm + (p.distanceKm || 0),
      });
    }

    const days: Array<{
      ymd: string;
      weekdayShort: string;
      weekdayLong: string;
      dayMonth: string;
      isToday: boolean;
      steps: number;
      calories: number;
      distanceKm: number;
    }> = [];

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayYmd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(today.getDate()).padStart(2, '0')}`;

    if (livePedo.steps > 0) {
      const prev = byDate.get(todayYmd) || { steps: 0, calories: 0, distanceKm: 0 };
      byDate.set(todayYmd, {
        steps: prev.steps + livePedo.steps,
        calories: prev.calories + livePedoMetrics.calories,
        distanceKm: prev.distanceKm + livePedoMetrics.distanceKm,
      });
    }

    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(today);
      d.setDate(today.getDate() - offset);
      const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      const agg = byDate.get(ymd) || { steps: 0, calories: 0, distanceKm: 0 };
      const weekdayShort = d.toLocaleDateString('fr-FR', { weekday: 'short' }).replace(/\.$/, '');
      const weekdayLongRaw = d.toLocaleDateString('fr-FR', { weekday: 'long' });
      const weekdayLong = weekdayLongRaw.charAt(0).toUpperCase() + weekdayLongRaw.slice(1);
      const dayMonth = d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
      days.push({
        ymd,
        weekdayShort: weekdayShort.charAt(0).toUpperCase() + weekdayShort.slice(1),
        weekdayLong,
        dayMonth,
        isToday: offset === 0,
        steps: Math.round(agg.steps),
        calories: Math.round(agg.calories),
        distanceKm: Number(agg.distanceKm.toFixed(1)),
      });
    }

    const totalSteps = days.reduce((acc, d) => acc + d.steps, 0);
    const totalCalories = days.reduce((acc, d) => acc + d.calories, 0);
    const hasAnyData = totalSteps > 0 || totalCalories > 0;
    return { days, totalSteps, totalCalories, hasAnyData };
  }, [pedometer, livePedo.steps, livePedoMetrics.calories, livePedoMetrics.distanceKm]);

  const realCardio = useMemo(
    () => cardio.filter((c) => !isPedometerCardioSession(c)),
    [cardio]
  );

  const livePedoMin = useMemo(
    () =>
      livePedo.steps > 0 && livePedo.elapsedSec > 0
        ? Math.max(1, Math.round(livePedo.elapsedSec / 60))
        : 0,
    [livePedo.steps, livePedo.elapsedSec]
  );

  const weekly = useMemo(() => {
    const cutoff = Date.now() - 7 * 86400000;
    const dCutoff = new Date();
    dCutoff.setHours(0, 0, 0, 0);
    dCutoff.setDate(dCutoff.getDate() - 6);
    const cutoffYmd = `${dCutoff.getFullYear()}-${String(dCutoff.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(dCutoff.getDate()).padStart(2, '0')}`;
    const wk = workouts.filter((w) => new Date(w.endedAt).getTime() >= cutoff);
    const cd = realCardio.filter((c) => new Date(c.date).getTime() >= cutoff);
    const pd = pedometer.filter((p) => p.date >= cutoffYmd);
    return {
      workoutCount: wk.length,
      volumeKg: wk.reduce((acc, w) => acc + w.totalVolumeKg, 0),
      cardioMin:
        Math.round(cd.reduce((acc, c) => acc + c.durationSec, 0) / 60) +
        pd.reduce((acc, p) => acc + p.durationMin, 0) +
        livePedoMin,
    };
  }, [workouts, realCardio, pedometer, livePedoMin]);

  const recentFeed = useMemo(() => {
    const items: Array<{ id: string; title: string; meta: string; date: string; kind: 'muscu' | 'cardio' }> = [
      ...workouts.map((w) => ({
        id: w.id,
        title: w.name,
        meta: `Musculation · ${formatDurationWords(w.durationSec)} · ${formatWeight(w.totalVolumeKg, profile.unit)}`,
        date: w.endedAt,
        kind: 'muscu' as const,
      })),
      ...realCardio.map((c) => ({
        id: c.id,
        title: c.activity,
        meta: `Cardio · ${formatDurationWords(c.durationSec)}${c.distanceKm ? ` · ${c.distanceKm} km` : ''}`,
        date: c.date,
        kind: 'cardio' as const,
      })),
    ];
    return items.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  }, [workouts, realCardio, profile.unit]);

  const hiddenWidgets = useMemo(
    () => DASHBOARD_WIDGETS.filter((w) => !layout.visibleIds.includes(w.id)),
    [layout.visibleIds]
  );

  // Widget actions
  const moveWidget = (fromIndex: number, toIndex: number) => {
    setLayout((prev) => {
      if (toIndex < 0 || toIndex >= prev.visibleIds.length || fromIndex === toIndex) return prev;
      const next = [...prev.visibleIds];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return { ...prev, visibleIds: next };
    });
  };

  const removeWidget = (id: DashboardWidgetId) => {
    setLayout((prev) => ({
      ...prev,
      visibleIds: prev.visibleIds.filter((item) => item !== id),
      removedIds: prev.removedIds.includes(id) ? prev.removedIds : [...prev.removedIds, id],
    }));
  };

  const addWidget = (id: DashboardWidgetId) => {
    setLayout((prev) => {
      if (prev.visibleIds.includes(id)) return prev;
      return {
        ...prev,
        visibleIds: [...prev.visibleIds, id],
        removedIds: prev.removedIds.filter((item) => item !== id),
        sizes: {
          ...prev.sizes,
          [id]: prev.sizes[id] ?? WIDGET_MAP[id].defaultSize,
        },
      };
    });
  };

  const toggleWidgetSize = (id: DashboardWidgetId) => {
    setLayout((prev) => {
      const current = prev.sizes[id] ?? WIDGET_MAP[id].defaultSize;
      return {
        ...prev,
        sizes: {
          ...prev.sizes,
          [id]: current === 'half' ? 'full' : 'half',
        },
      };
    });
  };

  const resetLayout = () => {
    setLayout(DEFAULT_DASHBOARD_LAYOUT);
    setAddPanelOpen(false);
  };

  // Drag & drop handlers
  const handleDragStart = (e: React.DragEvent, id: DashboardWidgetId) => {
    setDraggedId(id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', id);
  };

  const handleDragOver = (e: React.DragEvent, id: DashboardWidgetId) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (draggedId && draggedId !== id && dragOverId !== id) {
      setDragOverId(id);
    }
  };

  const handleDrop = (e: React.DragEvent, targetId: DashboardWidgetId) => {
    e.preventDefault();
    const sourceId = (e.dataTransfer.getData('text/plain') as DashboardWidgetId) || draggedId;
    if (sourceId && sourceId !== targetId) {
      const fromIndex = layout.visibleIds.indexOf(sourceId);
      const toIndex = layout.visibleIds.indexOf(targetId);
      if (fromIndex !== -1 && toIndex !== -1) {
        moveWidget(fromIndex, toIndex);
      }
    }
    setDraggedId(null);
    setDragOverId(null);
  };

  const handleDragEnd = () => {
    setDraggedId(null);
    setDragOverId(null);
  };

  const renderWidgetContent = (id: DashboardWidgetId) => {
    switch (id) {
      case 'weekly-summary':
        return (
          <WeeklySummaryCard
            summary={weeklySummary}
            unit={profile.unit}
            onStartWorkout={onStartWorkout}
          />
        );

      case 'monthly-calendar':
        return (
          <MonthlyCalendarCard
            year={viewDate.year}
            month={viewDate.month}
            workouts={workouts}
            cardio={cardio}
            pedometer={pedometer}
            weights={weights}
            exercises={exercises}
            activeStreakWeeks={weeklySummary.streakWeeks}
            unit={profile.unit}
            heightCm={profile.heightCm}
            onChangeMonth={(year, month) => setViewDate({ year, month })}
            onStartWorkout={onStartWorkout}
          />
        );

      case 'muscle-radar':
        return (
          <MuscleRadarCard
            year={viewDate.year}
            month={viewDate.month}
            workouts={workouts}
            exercises={exercises}
            unit={profile.unit}
          />
        );

      case 'personal-records':
        return (
          <PersonalRecordsCard
            workouts={workouts}
            exercises={exercises}
            unit={profile.unit}
            onDeleteWorkoutSets={onDeleteWorkoutSets}
          />
        );

      case 'kpi-strip':
        return (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 h-full">
            <button
              type="button"
              onClick={() => !isEditing && onNavigate('scale')}
              className="text-left bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-4 hover:border-[#C5CDD8] hover:shadow-[0_4px_12px_rgba(17,24,39,0.05)] transition-all duration-200 cursor-pointer"
            >
              <span className="text-xs text-[#6B7280]">Poids actuel</span>
              <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
                {latestWeight ? formatWeight(latestWeight.weightKg, profile.unit) : '—'}
              </p>
              <p className="text-xs text-[#6B7280] mt-1">
                Cible {formatWeight(profile.targetWeightKg, profile.unit)}
              </p>
            </button>

            <div
              role="button"
              tabIndex={0}
              onClick={() => !isEditing && !editingWorkoutGoal && onStartWorkout()}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if ((e.key === 'Enter' || e.key === ' ') && !isEditing && !editingWorkoutGoal) {
                  e.preventDefault();
                  onStartWorkout();
                }
              }}
              className="text-left bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-4 hover:border-[#C5CDD8] hover:shadow-[0_4px_12px_rgba(17,24,39,0.05)] transition-all duration-200 cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-[#6B7280]">Séances musculation (7j)</span>
                {onUpdateWeeklyWorkoutGoal && !editingWorkoutGoal && !isEditing && (
                  <button
                    type="button"
                    onClick={openWorkoutGoalEditor}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4B5563] hover:text-[#111827] cursor-pointer transition-colors shrink-0"
                    title="Modifier le nombre de séances voulu par semaine (n’affecte pas le streak)"
                  >
                    <Pencil className="w-3 h-3" />
                    Objectif
                  </button>
                )}
              </div>
              <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
                {weekly.workoutCount}
                <span className="text-sm font-normal text-[#6B7280] ml-1">/ {profile.weeklyWorkoutGoal}</span>
              </p>
              {!editingWorkoutGoal ? (
                <p className="text-xs text-[#6B7280] mt-1 tabular-nums">
                  Volume : {formatWeight(weekly.volumeKg, profile.unit)}
                </p>
              ) : (
                <div
                  className="mt-2.5 pt-2 border-t border-[#E5E9F0] space-y-2 cursor-default"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex flex-wrap gap-1">
                    {[1, 2, 3, 4, 5, 6, 7].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => commitWorkoutGoal(preset)}
                        className={`h-6 w-6 rounded-md text-[11px] font-medium border cursor-pointer tabular-nums transition-colors ${
                          profile.weeklyWorkoutGoal === preset
                            ? 'border-[#111827] bg-[#111827] text-white'
                            : 'border-[#E5E9F0] bg-[#F7F8FA] text-[#4B5563] hover:text-[#111827]'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min="1"
                      max="14"
                      value={draftWorkoutGoal}
                      onChange={(e) => setDraftWorkoutGoal(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitWorkoutGoal();
                        } else if (e.key === 'Escape') {
                          setEditingWorkoutGoal(false);
                        }
                      }}
                      aria-label="Nombre de séances voulu par semaine"
                      className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-[#E5E9F0] font-mono tabular-nums text-xs focus:outline-none focus:border-[#111827]"
                    />
                    <button
                      type="button"
                      onClick={() => commitWorkoutGoal()}
                      className="h-8 px-2.5 rounded-lg bg-[#111827] text-white text-[11px] font-medium hover:bg-[#1F2937] cursor-pointer shrink-0"
                    >
                      OK
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingWorkoutGoal(false)}
                      aria-label="Annuler"
                      className="h-8 w-8 rounded-lg border border-[#E5E9F0] text-[#6B7280] hover:text-[#111827] flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-[10px] text-[#6B7280]">
                    Ne modifie pas le streak du calendrier (min. 3 séances / sem.).
                  </p>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => !isEditing && onNavigate('cardio')}
              className="text-left bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-4 hover:border-[#C5CDD8] hover:shadow-[0_4px_12px_rgba(17,24,39,0.05)] transition-all duration-200 cursor-pointer"
            >
              <span className="text-xs text-[#6B7280]">Cardio (7j)</span>
              <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
                {weekly.cardioMin}
                <span className="text-sm font-normal text-[#6B7280] ml-1">min</span>
              </p>
              <p className="text-xs text-[#6B7280] mt-1">
                Objectif {profile.weeklyCardioMinGoal} min
              </p>
            </button>

            <button
              type="button"
              onClick={() => !isEditing && onNavigate('photos')}
              className="text-left bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-4 hover:border-[#C5CDD8] hover:shadow-[0_4px_12px_rgba(17,24,39,0.05)] transition-all duration-200 cursor-pointer"
            >
              <span className="text-xs text-[#6B7280]">Photos évolution</span>
              <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
                {photos.length}
              </p>
              <p className="text-xs text-[#6B7280] mt-1">
                {photos.length >= 2 ? 'Comparateur prêt' : 'Ajouter avant / après'}
              </p>
            </button>
          </div>
        );

      case 'weight-trend':
        return (
          <div className="h-full bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-semibold text-[#111827]">Courbe de poids récente</h2>
              <button
                type="button"
                onClick={() => !isEditing && onNavigate('scale')}
                className="text-xs font-medium text-[#DC3B2A] inline-flex items-center gap-1 hover:underline cursor-pointer"
              >
                Ouvrir Santé
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            {weightChartData.length === 0 ? (
              <div className="flex-1 min-h-[200px] rounded-xl bg-[#F7F8FA] flex flex-col items-center justify-center p-6 text-center">
                <Bluetooth className="w-7 h-7 text-[#9CA3AF] mb-2" />
                <p className="text-sm font-medium text-[#111827]">Synchronisez votre première pesée</p>
                <p className="text-xs text-[#6B7280] mt-1 max-w-sm">
                  Compatible Weight Watchers, Renpho, Beurer et import CSV.
                </p>
              </div>
            ) : (
              <div className="flex-1 min-h-[215px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={weightChartData} margin={{ top: 10, right: 10, left: -14, bottom: 0 }}>
                    <defs>
                      <linearGradient id="dashWtGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#DC3B2A" stopOpacity={0.24} />
                        <stop offset="95%" stopColor="#DC3B2A" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148, 163, 184, 0.22)" />
                    <XAxis
                      dataKey="date"
                      axisLine={false}
                      tickLine={false}
                      padding={{ left: 10, right: 10 }}
                      minTickGap={22}
                      interval="preserveStartEnd"
                      tick={{ fontSize: 11, fill: '#6B7280' }}
                    />
                    <YAxis
                      domain={[(min: number) => Math.floor(min - 1), (max: number) => Math.ceil(max + 1)]}
                      axisLine={false}
                      tickLine={false}
                      width={42}
                      tick={{ fontSize: 11, fill: '#9CA3AF' }}
                    />
                    {weightChartAvg !== null && (
                      <ReferenceLine
                        y={weightChartAvg}
                        stroke="#64748B"
                        strokeDasharray="4 4"
                        strokeOpacity={0.55}
                        label={{
                          value: `Moy. ${weightChartAvg}`,
                          position: 'insideTopRight',
                          fontSize: 10,
                          fill: '#64748B',
                        }}
                      />
                    )}
                    <Tooltip
                      cursor={{ stroke: '#DC3B2A', strokeOpacity: 0.35, strokeWidth: 1.5 }}
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const pt = payload[0].payload as (typeof weightChartData)[number];
                        return (
                          <div className="rounded-xl border border-[#E5E9F0] bg-white px-3 py-2 shadow-md text-xs space-y-0.5">
                            <p className="font-semibold text-[#111827] font-mono tabular-nums">
                              {pt.weight} {profile.unit}
                            </p>
                            <p className="text-[#6B7280]">{pt.date}</p>
                          </div>
                        );
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="weight"
                      stroke="#DC3B2A"
                      strokeWidth={2.4}
                      fill="url(#dashWtGrad)"
                      dot={
                        weightChartData.length <= 24
                          ? { r: weightChartData.length <= 12 ? 3.2 : 2.3, fill: '#DC3B2A', stroke: '#fff', strokeWidth: 1.5 }
                          : false
                      }
                      activeDot={{ r: 5, fill: '#DC3B2A', stroke: '#fff', strokeWidth: 2 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        );

      case 'recent-activity':
        return (
          <div className="h-full bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-semibold text-[#111827]">Activité récente</h2>
              <button
                type="button"
                onClick={() => !isEditing && onNavigate('cardio')}
                className="text-xs font-medium text-[#6B7280] hover:text-[#111827] cursor-pointer"
              >
                Tout voir
              </button>
            </div>
            {recentFeed.length === 0 ? (
              <div className="flex-1 min-h-[200px] flex flex-col items-center justify-center text-center text-sm text-[#6B7280] bg-[#F7F8FA] rounded-xl p-6">
                <Dumbbell className="w-7 h-7 text-[#9CA3AF] mb-2" />
                <p className="font-medium text-[#111827]">Aucune séance enregistrée</p>
                <p className="text-xs mt-1">Lancez une séance de musculation ou de cardio pour suivre vos progrès.</p>
              </div>
            ) : (
              <div className="divide-y divide-[#F1F4F8] flex-1">
                {recentFeed.map((item) => (
                  <div key={item.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#111827] truncate">{item.title}</p>
                      <p className="text-xs text-[#6B7280] truncate">{item.meta}</p>
                    </div>
                    <span className="text-xs text-[#9CA3AF] shrink-0 tabular-nums">
                      {formatDateShort(item.date)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );

      case 'glucose-trend': {
        const targetLow = glucoseUnit === 'mmol/L' ? 3.9 : 70;
        const targetHigh = glucoseUnit === 'mmol/L' ? 7.8 : 140;
        const latestStatus = latestGlucose
          ? getGlucoseStatus(latestGlucose.valueMgDl, latestGlucose.mealContext)
          : null;
        const isMeterConnected =
          glucoseBtStatus?.state === 'connected' || glucoseBtStatus?.state === 'reading';
        const isMeterReading = glucoseBtStatus?.state === 'reading';
        const isListeningAuto =
          Boolean(glucoseAutoDetect) &&
          !isMeterConnected &&
          Boolean(glucoseBtStatus?.message?.toLowerCase().includes('écoute automatique'));
        const formatVal = (mgDl: number) =>
          displayGlucoseValue(mgDl, glucoseUnit).toLocaleString('fr-FR', {
            minimumFractionDigits: glucoseUnit === 'mmol/L' ? 1 : 0,
            maximumFractionDigits: glucoseUnit === 'mmol/L' ? 1 : 0,
          });
        const statusDotClass = isMeterConnected
          ? 'bg-[#15803D]'
          : isListeningAuto
          ? 'bg-[#15803D] animate-pulse'
          : pairedGlucoseName
          ? 'bg-[#D97706]'
          : 'bg-[#9CA3AF]';
        const statusText = isMeterReading
          ? `Lecture en cours${glucoseBtStatus?.deviceName ? ` · ${glucoseBtStatus.deviceName}` : ''}…`
          : isMeterConnected
          ? `Connecté · ${glucoseBtStatus?.deviceName || pairedGlucoseName || 'Lecteur BLE'}`
          : isListeningAuto
          ? `En écoute automatique · ${pairedGlucoseName || 'Lecteur BLE'}`
          : pairedGlucoseName
          ? `En veille · ${pairedGlucoseName}`
          : 'Lecteur non connecté';

        return (
          <div className="h-full bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 flex flex-col gap-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-[#111827]">
                  Glycémie ({glucoseUnit})
                </h2>
                <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-[#6B7280]">
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDotClass}`}
                  />
                  <span className="truncate">{statusText}</span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {isMeterConnected && onReadGlucoseAll && (
                  <button
                    type="button"
                    disabled={isMeterReading || isEditing}
                    onClick={() => !isEditing && onReadGlucoseAll()}
                    className="h-7 px-2.5 rounded-lg border border-[#E5E9F0] bg-white text-[11px] font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-60 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${isMeterReading ? 'animate-spin' : ''}`} />
                    Lire
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => !isEditing && onNavigate('scale')}
                  className="text-xs font-medium text-[#DC3B2A] inline-flex items-center gap-1 hover:underline cursor-pointer whitespace-nowrap"
                >
                  Ouvrir Santé
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {latestGlucose && latestStatus && (
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-[#F1F4F8]">
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-bold font-mono tabular-nums text-[#111827]">
                    {formatVal(latestGlucose.valueMgDl)}
                  </span>
                  <span className="text-xs font-medium text-[#6B7280]">{glucoseUnit}</span>
                </div>
                <div className="text-right">
                  <p className={`text-xs font-semibold ${latestStatus.textClass}`}>
                    {latestStatus.label}
                  </p>
                  <p className="text-[11px] text-[#6B7280] font-mono tabular-nums">
                    {formatDateTimeShortFr(latestGlucose.date)}
                  </p>
                </div>
              </div>
            )}

            {/* Section Aujourd'hui */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[#6B7280]">
                  Aujourd’hui
                </h3>
                {todayGlucose.length > 0 && todayGlucoseAvgMgDl !== null ? (
                  <span className="text-[11px] text-[#4B5563] font-mono tabular-nums">
                    {todayGlucose.length} mesure{todayGlucose.length > 1 ? 's' : ''} · Moy.{' '}
                    <strong className="text-[#111827]">{formatVal(todayGlucoseAvgMgDl)}</strong>{' '}
                    {glucoseUnit}
                  </span>
                ) : (
                  <span className="text-[11px] text-[#9CA3AF]">0 mesure</span>
                )}
              </div>

              {todayGlucose.length === 0 ? (
                <p className="text-xs text-[#6B7280] bg-[#F7F8FA] rounded-xl px-3 py-2.5">
                  Aucune mesure enregistrée aujourd’hui.
                  {isMeterConnected
                    ? ' Appuyez sur « Lire » pour récupérer les lectures du lecteur.'
                    : pairedGlucoseName
                    ? ' Allumez votre lecteur pour synchroniser les mesures du jour.'
                    : ''}
                </p>
              ) : (
                <ul className="divide-y divide-[#F1F4F8] rounded-xl border border-[#F1F4F8] bg-[#FAFBFD] max-h-[156px] overflow-y-auto px-3">
                  {todayGlucose.map((entry) => {
                    const st = getGlucoseStatus(entry.valueMgDl, entry.mealContext);
                    const timeStr = formatTimeAmPm(entry.date, { format: profile.timeFormat });
                    const sourceLabel =
                      entry.source === 'bluetooth-glucose'
                        ? entry.deviceName || 'Lecteur BLE'
                        : entry.source === 'csv-import'
                        ? 'CSV'
                        : 'Manuelle';
                    return (
                      <li
                        key={entry.id}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            aria-hidden="true"
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: st.dotColor }}
                          />
                          <span className="font-mono tabular-nums text-[#4B5563] shrink-0">
                            {timeStr}
                          </span>
                          <span className={`font-medium truncate ${st.textClass}`}>
                            {st.label}
                          </span>
                          <span className="text-[#9CA3AF] truncate hidden sm:inline">
                            · {sourceLabel}
                          </span>
                        </div>
                        <span className="font-mono font-semibold tabular-nums text-[#111827] shrink-0">
                          {formatVal(entry.valueMgDl)} {glucoseUnit}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {glucoseChartData.length === 0 ? (
              <div className="h-[175px] rounded-xl bg-[#F7F8FA] flex flex-col items-center justify-center p-6 text-center">
                <Droplet className="w-7 h-7 text-[#9CA3AF] mb-2" />
                <p className="text-sm font-medium text-[#111827]">Aucune mesure de glycémie</p>
                <p className="text-xs text-[#6B7280] mt-1 max-w-sm">
                  Connectez votre lecteur sanguin Bluetooth ou ajoutez une lecture dans l’onglet Santé.
                </p>
              </div>
            ) : (
              <div className="h-[190px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={glucoseChartData} margin={{ top: 10, right: 10, left: -12, bottom: 0 }}>
                    <defs>
                      <linearGradient id="dashGluGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#DC3B2A" stopOpacity={0.22} />
                        <stop offset="95%" stopColor="#DC3B2A" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148, 163, 184, 0.22)" />
                    <ReferenceArea y1={targetLow} y2={targetHigh} fill="#16A34A" fillOpacity={0.08} />
                    {glucoseChartAvg !== null && (
                      <ReferenceLine
                        y={glucoseChartAvg}
                        stroke="#64748B"
                        strokeDasharray="4 4"
                        strokeOpacity={0.55}
                      />
                    )}
                    <XAxis
                      dataKey="label"
                      axisLine={false}
                      tickLine={false}
                      padding={{ left: 10, right: 10 }}
                      minTickGap={22}
                      interval="preserveStartEnd"
                      tick={{ fontSize: 10, fill: '#6B7280' }}
                    />
                    <YAxis axisLine={false} tickLine={false} width={38} tick={{ fontSize: 11, fill: '#9CA3AF' }} />
                    <Tooltip
                      cursor={{ stroke: '#DC3B2A', strokeOpacity: 0.35, strokeWidth: 1.5 }}
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const pt = payload[0].payload as (typeof glucoseChartData)[number];
                        return (
                          <div className="rounded-xl border border-[#E5E9F0] bg-white px-3 py-2 shadow-md text-xs space-y-0.5">
                            <p className="font-semibold text-[#111827] font-mono tabular-nums">
                              {pt.value} {glucoseUnit}
                            </p>
                            <p className="text-[#4B5563]">{pt.fullDate}</p>
                            <p className="text-[#111827] font-medium">{pt.statusLabel}</p>
                          </div>
                        );
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="value"
                      stroke="#DC3B2A"
                      strokeWidth={2.4}
                      fill="url(#dashGluGrad)"
                      dot={
                        glucoseChartData.length <= 24
                          ? { r: glucoseChartData.length <= 14 ? 3 : 2.3, fill: '#DC3B2A', stroke: '#fff', strokeWidth: 1.2 }
                          : false
                      }
                      activeDot={{ r: 5, fill: '#DC3B2A', stroke: '#fff', strokeWidth: 2 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        );
      }

      case 'pedometer-7d': {
        const listDesc = [...pedometer7d.days].reverse();
        const todaySteps = pedometer7d.days[pedometer7d.days.length - 1]?.steps ?? 0;
        const stepGoal = livePedo.dailyGoal > 0 ? livePedo.dailyGoal : 10_000;
        const goalPct = Math.min(100, Math.round((todaySteps / stepGoal) * 100));
        const goalReached = todaySteps >= stepGoal;
        return (
          <div className="h-full bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#111827]">
                Podomètre (7 derniers jours)
              </h2>
              <button
                type="button"
                onClick={() => !isEditing && onNavigate('cardio')}
                className="text-xs font-medium text-[#DC3B2A] inline-flex items-center gap-1 hover:underline cursor-pointer"
              >
                Ouvrir Cardio
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 pb-3 border-b border-[#F1F4F8]">
              <div>
                <span className="text-[11px] text-[#6B7280] inline-flex items-center gap-1">
                  <Footprints className="w-3.5 h-3.5 text-[#111827]" />
                  Pas (7j)
                </span>
                <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-0.5">
                  {pedometer7d.totalSteps.toLocaleString('fr-FR')}
                </p>
              </div>
              <div>
                <span className="text-[11px] text-[#6B7280] inline-flex items-center gap-1">
                  <Flame className="w-3.5 h-3.5 text-[#DC3B2A]" />
                  Calories (7j)
                </span>
                <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-0.5">
                  {pedometer7d.totalCalories.toLocaleString('fr-FR')}
                  <span className="text-xs font-normal text-[#6B7280] ml-1">kcal</span>
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[#4B5563] font-medium inline-flex items-center gap-1.5">
                  Objectif du jour
                  {!isEditing && (
                    <button
                      type="button"
                      onClick={() => {
                        setStepGoalDraft(String(stepGoal));
                        setEditingStepGoal((v) => !v);
                      }}
                      className="text-[11px] text-[#0EA5E9] hover:text-[#0284C7] font-medium cursor-pointer"
                    >
                      {editingStepGoal ? 'Fermer' : 'Modifier'}
                    </button>
                  )}
                </span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    goalReached ? 'text-[#16A34A]' : 'text-[#111827]'
                  }`}
                >
                  {todaySteps.toLocaleString('fr-FR')} / {stepGoal.toLocaleString('fr-FR')} pas ({goalPct}%)
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-[#F1F4F8] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    goalReached ? 'bg-[#16A34A]' : 'bg-[#111827]'
                  }`}
                  style={{ width: `${goalPct}%` }}
                />
              </div>
              {editingStepGoal && !isEditing && (
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-2.5 space-y-2 mt-1">
                  <div className="flex flex-wrap gap-1">
                    {[5000, 7500, 10000, 12000, 15000].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => handleSaveStepGoal(preset)}
                        className={`h-7 px-2 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                          stepGoal === preset
                            ? 'bg-[#111827] text-white'
                            : 'bg-white border border-[#E5E9F0] text-[#374151] hover:bg-[#F3F4F6]'
                        }`}
                      >
                        {preset.toLocaleString('fr-FR')}
                      </button>
                    ))}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleSaveStepGoal(parseInt(stepGoalDraft, 10));
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="number"
                      min="500"
                      max="100000"
                      step="500"
                      value={stepGoalDraft}
                      onChange={(e) => setStepGoalDraft(e.target.value)}
                      aria-label="Objectif de pas par jour"
                      className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-[#E5E9F0] bg-white text-xs font-mono tabular-nums"
                    />
                    <button
                      type="submit"
                      className="h-8 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium cursor-pointer shrink-0"
                    >
                      OK
                    </button>
                  </form>
                </div>
              )}
            </div>

            {pedometer7d.hasAnyData && (
              <div className="h-[145px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={pedometer7d.days}
                    margin={{ top: 8, right: 6, left: -16, bottom: 0 }}
                    barCategoryGap="22%"
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148, 163, 184, 0.22)" />
                    <XAxis
                      dataKey="weekdayShort"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 11, fill: '#6B7280' }}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      width={40}
                      tick={{ fontSize: 10, fill: '#9CA3AF' }}
                    />
                    {stepGoal > 0 && pedometer7d.days.some((d) => d.steps >= stepGoal * 0.5) && (
                      <ReferenceLine
                        y={stepGoal}
                        stroke="#16A34A"
                        strokeDasharray="4 4"
                        strokeOpacity={0.55}
                      />
                    )}
                    <Tooltip
                      cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const pt = payload[0].payload as (typeof pedometer7d.days)[number];
                        return (
                          <div className="rounded-xl border border-[#E5E9F0] bg-white px-3 py-2 shadow-md text-xs space-y-0.5">
                            <p className="font-semibold text-[#111827]">
                              {pt.weekdayLong} · {pt.dayMonth}
                            </p>
                            <p className="font-mono tabular-nums text-[#111827]">
                              {pt.steps.toLocaleString('fr-FR')} pas
                            </p>
                            <p className="font-mono tabular-nums text-[#DC3B2A]">
                              {pt.calories.toLocaleString('fr-FR')} kcal
                            </p>
                          </div>
                        );
                      }}
                    />
                    <Bar
                      dataKey="steps"
                      fill="#111827"
                      radius={[6, 6, 0, 0]}
                      maxBarSize={52}
                      className="chart-bar-primary"
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            <div className="divide-y divide-[#F1F4F8]">
              {listDesc.map((day) => (
                <div
                  key={day.ymd}
                  className="py-2 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className={`font-semibold ${day.isToday ? 'text-[#DC3B2A]' : 'text-[#111827]'}`}>
                      {day.isToday ? 'Aujourd’hui' : day.weekdayLong}
                    </span>
                    <span className="text-[#9CA3AF] truncate">{day.dayMonth}</span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                    <span className="font-semibold text-[#111827]">
                      {day.steps.toLocaleString('fr-FR')} pas
                    </span>
                    <span className="text-[#6B7280] w-[72px] text-right">
                      {day.calories.toLocaleString('fr-FR')} kcal
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      }

      case 'workout-lists': {
        return (
          <div className="h-full bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#111827]">
                Listes d’entraînements
              </h2>
              <button
                type="button"
                onClick={() => !isEditing && onManageLists()}
                className="text-xs font-medium text-[#DC3B2A] inline-flex items-center gap-1 hover:underline cursor-pointer"
              >
                Gérer
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {templates.length === 0 ? (
              <div className="flex-1 min-h-[180px] rounded-xl bg-[#F7F8FA] flex flex-col items-center justify-center p-6 text-center gap-2">
                <ListChecks className="w-7 h-7 text-[#9CA3AF]" />
                <p className="text-sm font-medium text-[#111827]">Aucune liste créée</p>
                <p className="text-xs text-[#6B7280] max-w-xs">
                  Créez vos programmes (Push, Pull, Jambes…) pour les lancer en un clic depuis le tableau de bord.
                </p>
                <button
                  type="button"
                  onClick={() => !isEditing && onManageLists()}
                  className="mt-1 h-9 px-3.5 rounded-xl bg-[#111827] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#1F2937] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Créer une liste
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[#F1F4F8] flex-1">
                {templates.map((tpl) => {
                  const exCount = tpl.exercises.length;
                  const totalSets = tpl.exercises.reduce(
                    (acc, item) => acc + Math.max(1, item.targetSets),
                    0
                  );
                  return (
                    <div
                      key={tpl.id}
                      className="py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#111827] truncate">
                          {tpl.name}
                        </p>
                        <p className="text-xs text-[#6B7280] truncate">
                          {exCount} exercice{exCount > 1 ? 's' : ''} · {totalSets} série{totalSets > 1 ? 's' : ''}
                          {tpl.description ? ` · ${tpl.description}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => !isEditing && onStartFromTemplate(tpl)}
                        className="h-8 px-3 rounded-xl bg-[#111827] text-white text-xs font-medium inline-flex items-center gap-1.5 shrink-0 hover:bg-[#1F2937] cursor-pointer transition-colors"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        Démarrer
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      }
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar: Customize Widgets */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        {isEditing ? (
          <div className="flex-1 bg-white rounded-2xl border border-[#E5E9F0] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs sm:text-sm text-[#374151]">
              <span className="font-semibold text-[#111827]">Mode widgets</span>
              <span className="hidden sm:inline text-[#6B7280] ml-2">
                Glissez pour déplacer, utilisez les flèches, redimensionnez ou retirez des tableaux.
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setAddPanelOpen((v) => !v)}
                className={`h-9 px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  addPanelOpen
                    ? 'border-[#111827] bg-[#111827] text-white'
                    : 'border-[#E5E9F0] bg-white text-[#111827] hover:bg-[#F7F8FA]'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                Ajouter ({hiddenWidgets.length})
              </button>

              <button
                type="button"
                onClick={resetLayout}
                title="Réinitialiser la disposition"
                className="h-9 px-3 rounded-xl border border-[#E5E9F0] bg-white text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Réinitialiser</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsEditing(false);
                  setAddPanelOpen(false);
                  setDraggedId(null);
                  setDragOverId(null);
                }}
                className="h-9 px-3.5 rounded-xl bg-[#DC3B2A] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#B91C1C] cursor-pointer transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                Terminer
              </button>
            </div>
          </div>
        ) : (
          <div className="w-full flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#111827] leading-tight">
                Tableau de bord
              </h1>
              <p className="text-xs sm:text-sm text-[#6B7280] capitalize">
                {new Date().toLocaleDateString('fr-FR', {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                })}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsEditing(true)}
              className="h-9 px-3.5 rounded-xl bg-white border border-[#E5E9F0] text-xs font-medium text-[#374151] hover:text-[#111827] hover:border-[#C5CDD8] inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Personnaliser
            </button>
          </div>
        )}
      </div>

      {/* Add Widget Catalog Drawer */}
      {isEditing && addPanelOpen && (
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4 sm:p-5 space-y-3 animate-fade-in">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#111827]">Ajouter un widget</h2>
              <p className="text-xs text-[#6B7280]">
                Choisissez un tableau à afficher sur votre tableau de bord.
              </p>
            </div>
            <button
              type="button"
              aria-label="Fermer le panneau d’ajout"
              onClick={() => setAddPanelOpen(false)}
              className="w-8 h-8 rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] inline-flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {hiddenWidgets.length === 0 ? (
            <p className="text-xs text-[#6B7280] py-3 text-center bg-[#F7F8FA] rounded-xl">
              Tous les widgets disponibles sont déjà affichés.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {hiddenWidgets.map((w) => (
                <div
                  key={w.id}
                  className="rounded-xl border border-[#E5E9F0] bg-[#F8FAFC] p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#111827] truncate">{w.title}</p>
                    <p className="text-[11px] text-[#6B7280] line-clamp-2 mt-0.5">{w.description}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => addWidget(w.id)}
                    className="h-8 px-2.5 rounded-lg bg-[#111827] text-white text-xs font-medium inline-flex items-center gap-1 shrink-0 hover:bg-[#1F2937] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Ajouter
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Empty state if all widgets removed */}
      {layout.visibleIds.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-[#CBD5E1] p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-[#111827]">Votre tableau de bord est vide</p>
          <p className="text-xs text-[#6B7280]">
            Ajoutez vos widgets favoris ou réinitialisez la disposition par défaut.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setIsEditing(true);
                setAddPanelOpen(true);
              }}
              className="h-9 px-4 rounded-xl bg-[#111827] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Ajouter un widget
            </button>
            <button
              type="button"
              onClick={resetLayout}
              className="h-9 px-4 rounded-xl border border-[#E5E9F0] bg-white text-xs font-medium text-[#374151] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Réinitialiser
            </button>
          </div>
        </div>
      ) : (
        /* Dynamic 12-column Widget Grid */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {layout.visibleIds.map((id, index) => {
            const meta = WIDGET_MAP[id];
            const size = layout.sizes[id] ?? meta.defaultSize;
            const colClass = size === 'full' ? 'lg:col-span-12' : 'lg:col-span-6';
            const isDragged = draggedId === id;
            const isDragOver = dragOverId === id;

            return (
              <div
                key={id}
                draggable={isEditing}
                onDragStart={(e) => isEditing && handleDragStart(e, id)}
                onDragOver={(e) => isEditing && handleDragOver(e, id)}
                onDragLeave={() => {
                  if (dragOverId === id) setDragOverId(null);
                }}
                onDrop={(e) => isEditing && handleDrop(e, id)}
                onDragEnd={handleDragEnd}
                className={`${colClass} flex flex-col transition-all duration-150 ${
                  isEditing
                    ? `rounded-2xl p-2 bg-[#F1F4F8]/80 border-2 border-dashed ${
                        isDragOver
                          ? 'border-[#DC3B2A] bg-[#FEF2F2]/60 ring-2 ring-[#DC3B2A]/25'
                          : 'border-[#CBD5E1]'
                      } ${isDragged ? 'opacity-45 scale-[0.99]' : ''}`
                    : ''
                }`}
              >
                {isEditing && (
                  <div className="flex items-center justify-between gap-2 px-1.5 pb-2">
                    <div className="flex items-center gap-1.5 min-w-0 cursor-grab active:cursor-grabbing">
                      <GripVertical className="w-4 h-4 text-[#6B7280] shrink-0" />
                      <span className="text-xs font-semibold text-[#111827] truncate">
                        {meta.title}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label={`Monter ${meta.title}`}
                        title="Déplacer avant"
                        disabled={index === 0}
                        onClick={() => moveWidget(index, index - 1)}
                        className="w-7 h-7 rounded-lg bg-white border border-[#E5E9F0] text-[#374151] hover:bg-[#F7F8FA] disabled:opacity-35 inline-flex items-center justify-center cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Descendre ${meta.title}`}
                        title="Déplacer après"
                        disabled={index === layout.visibleIds.length - 1}
                        onClick={() => moveWidget(index, index + 1)}
                        className="w-7 h-7 rounded-lg bg-white border border-[#E5E9F0] text-[#374151] hover:bg-[#F7F8FA] disabled:opacity-35 inline-flex items-center justify-center cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      {meta.allowResize && (
                        <button
                          type="button"
                          aria-label={`Changer la largeur de ${meta.title}`}
                          title={size === 'half' ? 'Passer en pleine largeur' : 'Passer en demi-largeur'}
                          onClick={() => toggleWidgetSize(id)}
                          className="h-7 px-2 rounded-lg bg-white border border-[#E5E9F0] text-[#374151] hover:bg-[#F7F8FA] inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer"
                        >
                          {size === 'half' ? (
                            <Maximize2 className="w-3 h-3" />
                          ) : (
                            <Minimize2 className="w-3 h-3" />
                          )}
                          <span className="hidden sm:inline">{size === 'half' ? 'Plein' : '½'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`Retirer ${meta.title}`}
                        title="Retirer ce widget"
                        onClick={() => removeWidget(id)}
                        className="w-7 h-7 rounded-lg bg-white border border-[#E5E9F0] text-[#DC3B2A] hover:bg-[#FEF2F2] inline-flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                <div className={`flex-1 flex flex-col ${isEditing ? 'pointer-events-none select-none' : ''}`}>
                  {renderWidgetContent(id)}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
