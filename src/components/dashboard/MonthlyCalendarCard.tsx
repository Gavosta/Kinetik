import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Dumbbell,
  Flame,
  Footprints,
  HeartPulse,
  Plus,
  Scale,
  X,
} from 'lucide-react';
import type {
  CardioSession,
  Exercise,
  PedometerEntry,
  SetType,
  UserProfile,
  WeightEntry,
  WorkoutSession,
} from '../../types';
import { formatDurationWords, formatTimeAmPm, formatWeight } from '../../lib/utils';
import {
  PEDOMETER_WORKOUT_MIN_STEPS,
  STREAK_MIN_WORKOUTS_PER_WEEK,
  buildCalendarMonth,
  dateKeyLocal,
  isPedometerCardioSession,
  parsePedometerCardioSteps,
  type CalendarDayCell,
} from './dashboardStats';
import { ExerciseImage } from '../ExerciseImage';
import {
  getLivePedometerSnapshot,
  subscribeLivePedometer,
  type LivePedometerSnapshot,
} from '../../lib/pedometerSensor';
import { estimatePedometerMetrics } from '../PedometerSection';

interface MonthlyCalendarCardProps {
  year: number;
  month: number;
  workouts: WorkoutSession[];
  cardio: CardioSession[];
  pedometer?: PedometerEntry[];
  weights: WeightEntry[];
  exercises: Exercise[];
  activeStreakWeeks: number;
  unit: UserProfile['unit'];
  heightCm?: number;
  onChangeMonth: (year: number, month: number) => void;
  onStartWorkout: () => void;
}

const WEEKDAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

const SET_TYPE_LABEL: Record<SetType, string> = {
  warmup: 'Échauff.',
  working: 'Série',
  dropset: 'Drop',
  failure: 'Échec',
};

function formatFullFrenchDate(d: Date): string {
  return d.toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return formatTimeAmPm(d);
}

export function MonthlyCalendarCard({
  year,
  month,
  workouts,
  cardio,
  pedometer = [],
  weights,
  exercises,
  activeStreakWeeks,
  unit,
  heightCm = 175,
  onChangeMonth,
  onStartWorkout,
}: MonthlyCalendarCardProps) {
  const [selectedDay, setSelectedDay] = useState<CalendarDayCell | null>(null);
  const [livePedo, setLivePedo] = useState<LivePedometerSnapshot>(() =>
    getLivePedometerSnapshot()
  );

  useEffect(() => {
    return subscribeLivePedometer(setLivePedo);
  }, []);

  const todayMidnight = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }, []);

  const exerciseById = useMemo(
    () => new Map(exercises.map((e) => [e.id, e])),
    [exercises]
  );

  const cardioByDay = useMemo(() => {
    const map = new Map<string, CardioSession[]>();
    for (const c of cardio) {
      const k = dateKeyLocal(new Date(c.date));
      const arr = map.get(k);
      if (arr) arr.push(c);
      else map.set(k, [c]);
    }
    return map;
  }, [cardio]);

  const weightsByDay = useMemo(() => {
    const map = new Map<string, WeightEntry[]>();
    for (const w of weights) {
      const k = dateKeyLocal(new Date(w.date));
      const arr = map.get(k);
      if (arr) arr.push(w);
      else map.set(k, [w]);
    }
    return map;
  }, [weights]);

  const pedometerByDay = useMemo(() => {
    const map = new Map<string, PedometerEntry[]>();
    for (const p of pedometer) {
      const k = p.date.slice(0, 10);
      const arr = map.get(k);
      if (arr) arr.push(p);
      else map.set(k, [p]);
    }
    return map;
  }, [pedometer]);

  const { weeks, monthWorkoutCount, monthLabel } = useMemo(
    () => buildCalendarMonth(year, month, workouts, activeStreakWeeks),
    [year, month, workouts, activeStreakWeeks]
  );

  const goPrev = () => {
    if (month === 0) onChangeMonth(year - 1, 11);
    else onChangeMonth(year, month - 1);
  };

  const goNext = () => {
    if (month === 11) onChangeMonth(year + 1, 0);
    else onChangeMonth(year, month + 1);
  };

  const latestWeightKg = useMemo(() => {
    if (weights.length === 0) return undefined;
    return [...weights].sort((a, b) => b.date.localeCompare(a.date))[0]?.weightKg;
  }, [weights]);

  const livePedoMetrics = useMemo(
    () =>
      estimatePedometerMetrics(
        livePedo.steps,
        heightCm,
        latestWeightKg,
        livePedo.customStrideM
      ),
    [livePedo.steps, heightCm, latestWeightKg, livePedo.customStrideM]
  );

  const selectedAllCardio = selectedDay ? cardioByDay.get(selectedDay.key) ?? [] : [];
  const selectedCardio = useMemo(
    () => selectedAllCardio.filter((c) => !isPedometerCardioSession(c)),
    [selectedAllCardio]
  );
  const selectedLegacyPedoSteps = useMemo(
    () =>
      selectedAllCardio
        .filter((c) => isPedometerCardioSession(c))
        .reduce((acc, c) => acc + parsePedometerCardioSteps(c), 0),
    [selectedAllCardio]
  );
  const selectedPedometer = selectedDay ? pedometerByDay.get(selectedDay.key) ?? [] : [];
  const selectedWeights = selectedDay ? weightsByDay.get(selectedDay.key) ?? [] : [];
  const selectedHasLivePedo = Boolean(selectedDay?.isToday && livePedo.steps > 0);
  const selectedSessionCount = selectedDay
    ? selectedDay.workouts.length + selectedCardio.length
    : 0;
  const selectedRecordedSteps =
    selectedPedometer.reduce((acc, p) => acc + p.steps, 0) +
    (selectedHasLivePedo ? livePedo.steps : 0);
  const selectedTotalSteps =
    selectedRecordedSteps > 0 ? selectedRecordedSteps : selectedLegacyPedoSteps;
  const selectedHasPedometerWorkout = selectedTotalSteps >= PEDOMETER_WORKOUT_MIN_STEPS;
  const selectedHasActivity =
    selectedDay !== null &&
    (selectedSessionCount > 0 || selectedPedometer.length > 0 || selectedHasLivePedo || selectedLegacyPedoSteps > 0);
  const selectedTotalDurationSec = selectedDay
    ? selectedDay.workouts.reduce((acc, w) => acc + w.durationSec, 0) +
      selectedCardio.reduce((acc, c) => acc + c.durationSec, 0) +
      selectedPedometer.reduce((acc, p) => acc + p.durationMin * 60, 0) +
      (selectedHasLivePedo ? livePedo.elapsedSec : 0)
    : 0;
  const selectedTotalCalories =
    selectedCardio.reduce((acc, c) => acc + (c.calories || 0), 0) +
    selectedPedometer.reduce((acc, p) => acc + p.calories, 0) +
    (selectedHasLivePedo ? livePedoMetrics.calories : 0);
  const selectedTotalDistanceKm =
    selectedCardio.reduce((acc, c) => acc + (c.distanceKm || 0), 0) +
    selectedPedometer.reduce((acc, p) => acc + p.distanceKm, 0) +
    (selectedHasLivePedo ? livePedoMetrics.distanceKm : 0);
  const selectedTotalVolumeKg = selectedDay
    ? selectedDay.workouts.reduce((acc, w) => acc + w.totalVolumeKg, 0)
    : 0;

  const selectedSubtitle = useMemo(() => {
    const parts: string[] = [];
    if (selectedSessionCount > 0) {
      parts.push(
        `${selectedSessionCount} séance${selectedSessionCount > 1 ? 's' : ''} enregistrée${
          selectedSessionCount > 1 ? 's' : ''
        }`
      );
    }
    if (selectedTotalSteps > 0) {
      parts.push(
        selectedHasPedometerWorkout
          ? `${selectedTotalSteps.toLocaleString('fr-FR')} pas (objectif 10 000 atteint)`
          : `${selectedTotalSteps.toLocaleString('fr-FR')} pas`
      );
    }
    return parts.length > 0 ? parts.join(' · ') : 'Aucun entraînement ce jour-là';
  }, [selectedSessionCount, selectedTotalSteps, selectedHasPedometerWorkout]);

  return (
    <>
      <section className="bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 space-y-4">
        {/* Month Header */}
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xl font-bold tracking-tight text-[#111827]">
            {monthLabel}
          </h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={goPrev}
              aria-label="Mois précédent"
              className="w-8 h-8 rounded-lg hover:bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label="Mois suivant"
              className="w-8 h-8 rounded-lg hover:bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 2 KPI Pills */}
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-[#E5E9F0] px-3.5 py-2.5 flex items-center gap-2.5">
            <Flame className="w-6 h-6 text-[#F97316] fill-[#F97316] shrink-0" strokeWidth={1.5} />
            <div className="min-w-0">
              <p className="text-lg font-bold font-mono tabular-nums text-[#111827] leading-tight">
                {activeStreakWeeks}
              </p>
              <p className="text-xs text-[#6B7280] truncate">Streak (semaine)</p>
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E9F0] px-3.5 py-2.5 flex items-center gap-2.5">
            <Dumbbell className="w-6 h-6 text-[#0EA5E9] shrink-0" strokeWidth={2} />
            <div className="min-w-0">
              <p className="text-lg font-bold font-mono tabular-nums text-[#111827] leading-tight">
                {monthWorkoutCount}
              </p>
              <p className="text-xs text-[#6B7280] truncate">
                entraînement{monthWorkoutCount > 1 ? 's' : ''}
              </p>
            </div>
          </div>
        </div>

        {/* Calendar Grid + Vertical Streak Rail */}
        <div className="grid grid-cols-[repeat(7,minmax(0,1fr))_40px] gap-y-2 items-center pt-1">
          {WEEKDAYS.map((wd, idx) => (
            <div
              key={`${wd}-${idx}`}
              className="text-center text-xs font-medium text-[#6B7280] pb-1"
            >
              {wd}
            </div>
          ))}
          <div aria-hidden="true" />

          {weeks.map((week, rowIdx) => (
            <div key={week.weekKey} className="contents">
              {week.days.map((cell) => {
                const dayCardio = cardioByDay.get(cell.key) ?? [];
                const realDayCardio = dayCardio.filter((c) => !isPedometerCardioSession(c));
                const dayPedo = pedometerByDay.get(cell.key) ?? [];
                const recordedDaySteps =
                  dayPedo.reduce((acc, p) => acc + p.steps, 0) +
                  (cell.isToday ? livePedo.steps : 0);
                const legacyPedoSteps = dayCardio
                  .filter((c) => isPedometerCardioSession(c))
                  .reduce((acc, c) => acc + parsePedometerCardioSteps(c), 0);
                const dayTotalSteps = recordedDaySteps > 0 ? recordedDaySteps : legacyPedoSteps;
                const hasPedometer = dayTotalSteps > 0;
                const hasPedometerWorkout = dayTotalSteps >= PEDOMETER_WORKOUT_MIN_STEPS;
                const hasWorkout =
                  cell.workouts.length > 0 || realDayCardio.length > 0 || hasPedometerWorkout;
                const cellMidnight = new Date(
                  cell.date.getFullYear(),
                  cell.date.getMonth(),
                  cell.date.getDate()
                ).getTime();
                const isMissedPastDay =
                  cell.inMonth && !hasWorkout && !hasPedometer && cellMidnight < todayMidnight;

                const dayStyle = !cell.inMonth
                  ? hasWorkout
                    ? 'bg-[#F3F4F6] text-[#9CA3AF] hover:bg-[#E5E7EB]'
                    : 'text-[#C4C9D4] hover:bg-[#F3F4F6]'
                  : hasWorkout
                  ? cell.isToday
                    ? 'border-2 border-[#0EA5E9] bg-[#F0F9FF] text-[#0369A1] font-semibold ring-2 ring-[#0EA5E9]/25 ring-offset-1 hover:bg-[#E0F2FE]'
                    : 'border-2 border-[#0EA5E9] bg-white text-[#0369A1] font-semibold hover:bg-[#F0F9FF]'
                  : hasPedometer
                  ? cell.isToday
                    ? 'bg-[#16A34A] text-white font-semibold ring-2 ring-[#16A34A]/30 ring-offset-1 hover:bg-[#15803D]'
                    : 'bg-[#16A34A] text-white font-semibold hover:bg-[#15803D]'
                  : isMissedPastDay
                  ? 'bg-[#DC3B2A] text-white font-medium hover:bg-[#B91C1C]'
                  : cell.isToday
                  ? 'bg-[#F1F5F9] ring-2 ring-[#94A3B8]/60 text-[#111827] font-semibold hover:bg-[#E2E8F0]'
                  : 'text-[#111827] font-medium hover:bg-[#F3F4F6]';

                return (
                  <button
                    key={cell.key}
                    type="button"
                    onClick={() => setSelectedDay(cell)}
                    aria-label={`${formatFullFrenchDate(cell.date)}${
                      hasWorkout
                        ? ' — entraînement enregistré'
                        : isMissedPastDay
                        ? ' — aucun entraînement'
                        : ''
                    }${hasPedometer ? ` — ${dayTotalSteps.toLocaleString('fr-FR')} pas` : ''}`}
                    className={`relative mx-auto w-9 h-9 rounded-full flex items-center justify-center text-sm tabular-nums transition-colors cursor-pointer ${dayStyle}`}
                  >
                    {cell.dayNum}
                    {cell.inMonth && hasWorkout && hasPedometer && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-[#16A34A]"
                      />
                    )}
                  </button>
                );
              })}

              {/* Weekly streak rail */}
              <div className="relative h-9 flex items-center justify-center">
                <span
                  aria-hidden="true"
                  className={`absolute left-1/2 -translate-x-1/2 w-px bg-[#E5E9F0] ${
                    rowIdx === 0
                      ? 'top-1/2 bottom-[-8px]'
                      : rowIdx === weeks.length - 1
                      ? 'top-[-8px] bottom-1/2'
                      : 'top-[-8px] bottom-[-8px]'
                  }`}
                />
                {week.isCurrentWeek ? (
                  <div className="relative z-10 flex items-center justify-center">
                    <Flame
                      className={`w-8 h-8 ${
                        activeStreakWeeks > 0
                          ? 'text-[#F97316] fill-[#F97316]'
                          : 'text-[#E5E7EB] fill-[#E5E7EB]'
                      }`}
                      strokeWidth={1.5}
                    />
                    <span className="absolute top-[56%] -translate-y-1/2 text-[11px] font-bold tabular-nums leading-none text-white">
                      {activeStreakWeeks}
                    </span>
                  </div>
                ) : week.workoutCount >= STREAK_MIN_WORKOUTS_PER_WEEK ? (
                  <div
                    className="relative z-10 w-5 h-5 rounded-full bg-[#F97316] flex items-center justify-center"
                    title={`${week.workoutCount} séances (streak validé — min. ${STREAK_MIN_WORKOUTS_PER_WEEK})`}
                  >
                    <Flame className="w-3 h-3 text-white fill-white" />
                  </div>
                ) : (
                  <span
                    className="relative z-10 w-5 h-5 rounded-full bg-white border-2 border-[#E5E7EB]"
                    title={`${week.workoutCount}/${STREAK_MIN_WORKOUTS_PER_WEEK} séances`}
                    aria-hidden="true"
                  />
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Subtle legend */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-[11px] text-[#6B7280]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full border-2 border-[#0EA5E9] bg-white" />
            Entraînement
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="relative w-2.5 h-2.5 rounded-full border-2 border-[#0EA5E9] bg-white">
              <span className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-[#16A34A] ring-1 ring-white" />
            </span>
            Entraînement + podomètre
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#16A34A]" />
            Podomètre (&lt; 10 000 pas)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#DC3B2A]" />
            Sans entraînement
          </span>
        </div>
      </section>

      {/* Daily Detail Popup */}
      {selectedDay && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4"
          onClick={() => setSelectedDay(null)}
        >
          <div
            className="w-full max-w-lg max-h-[85vh] flex flex-col rounded-2xl bg-white border border-[#E5E9F0] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-[#E5E9F0] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-[#111827] capitalize truncate">
                  {formatFullFrenchDate(selectedDay.date)}
                </h3>
                <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
                  {selectedSubtitle}
                </p>
              </div>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setSelectedDay(null)}
                className="w-8 h-8 rounded-lg hover:bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-5 overflow-y-auto space-y-4">
              {selectedHasActivity ? (
                <>
                  {/* Day summary strip */}
                  <div
                    className={`grid gap-2.5 ${
                      selectedTotalSteps > 0 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
                    }`}
                  >
                    {selectedTotalSteps > 0 && (
                      <div className="rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] p-3">
                        <p className="text-[11px] text-[#15803D]">Pas</p>
                        <p className="text-base font-bold font-mono tabular-nums text-[#111827] mt-0.5">
                          {selectedTotalSteps.toLocaleString('fr-FR')}
                        </p>
                      </div>
                    )}
                    <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                      <p className="text-[11px] text-[#6B7280]">Durée</p>
                      <p className="text-base font-bold font-mono tabular-nums text-[#111827] mt-0.5">
                        {formatDurationWords(selectedTotalDurationSec)}
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                      <p className="text-[11px] text-[#6B7280]">
                        {selectedTotalVolumeKg > 0 ? 'Volume' : 'Distance'}
                      </p>
                      <p className="text-base font-bold font-mono tabular-nums text-[#111827] mt-0.5">
                        {selectedTotalVolumeKg > 0
                          ? formatWeight(selectedTotalVolumeKg, unit)
                          : selectedTotalDistanceKm > 0
                          ? `${selectedTotalDistanceKm.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} km`
                          : '—'}
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                      <p className="text-[11px] text-[#6B7280]">Calories</p>
                      <p className="text-base font-bold font-mono tabular-nums text-[#111827] mt-0.5">
                        {selectedTotalCalories > 0 ? `${selectedTotalCalories} kcal` : '—'}
                      </p>
                    </div>
                  </div>

                  {/* Strength Workouts */}
                  {selectedDay.workouts.map((w) => (
                    <div
                      key={w.id}
                      className="rounded-xl border border-[#E5E9F0] overflow-hidden"
                    >
                      <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E5E9F0] flex items-center justify-between gap-2">
                        <div className="min-w-0 flex items-center gap-2">
                          <Dumbbell className="w-4 h-4 text-[#0EA5E9] shrink-0" />
                          <span className="text-sm font-semibold text-[#111827] truncate">
                            {w.name}
                          </span>
                        </div>
                        <span className="text-xs text-[#6B7280] tabular-nums shrink-0 inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          {formatTime(w.startedAt)} · {formatDurationWords(w.durationSec)}
                        </span>
                      </div>

                      <div className="divide-y divide-[#F1F4F8]">
                        {w.exercises.map((log) => {
                          const ex = exerciseById.get(log.exerciseId);
                          return (
                            <div key={log.id} className="p-3.5 space-y-2">
                              <div className="flex items-center gap-2.5">
                                {ex && (
                                  <div className="w-9 h-9 rounded-lg bg-[#F1F4FB] overflow-hidden shrink-0">
                                    <ExerciseImage exercise={ex} compact />
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-[#111827] truncate">
                                    {ex?.frenchName || ex?.name || 'Exercice'}
                                  </p>
                                  <p className="text-[11px] text-[#6B7280]">
                                    {log.sets.length} série{log.sets.length > 1 ? 's' : ''}
                                  </p>
                                </div>
                              </div>

                              <div className="grid grid-cols-1 gap-1 pl-1">
                                {log.sets.map((s, sIdx) => (
                                  <div
                                    key={s.id}
                                    className="flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded-lg bg-[#F8FAFC]"
                                  >
                                    <span className="text-[#4B5563] inline-flex items-center gap-1.5">
                                      <span className="font-mono text-[#6B7280]">#{sIdx + 1}</span>
                                      <span>{SET_TYPE_LABEL[s.type]}</span>
                                    </span>
                                    <span className="font-mono font-medium tabular-nums text-[#111827] inline-flex items-center gap-1.5">
                                      {formatWeight(s.weightKg, unit)} × {s.reps} rép.
                                      {s.completed && (
                                        <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" />
                                      )}
                                    </span>
                                  </div>
                                ))}
                              </div>

                              {log.note && (
                                <p className="text-xs italic text-[#6B7280] pl-1">{log.note}</p>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {w.notes && (
                        <div className="px-4 py-2.5 border-t border-[#E5E9F0] bg-[#F8FAFC] text-xs text-[#4B5563]">
                          {w.notes}
                        </div>
                      )}
                    </div>
                  ))}

                  {/* Cardio Sessions */}
                  {selectedCardio.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-xl border border-[#E5E9F0] p-4 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[#111827] inline-flex items-center gap-2">
                          <HeartPulse className="w-4 h-4 text-[#DC3B2A]" />
                          {c.activity}
                        </span>
                        <span className="text-xs text-[#6B7280] tabular-nums">
                          {formatDurationWords(c.durationSec)}
                        </span>
                      </div>
                      <p className="text-xs text-[#4B5563] tabular-nums">
                        {[
                          c.distanceKm ? `${c.distanceKm} km` : null,
                          c.calories ? `${c.calories} kcal` : null,
                          c.avgHeartRate ? `${c.avgHeartRate} bpm` : null,
                          c.enduranceLabel ? c.enduranceLabel : null,
                          c.resistanceLevel ? `Résistance ${c.resistanceLevel}` : null,
                          c.inclinePct ? `Inclinaison ${c.inclinePct}%` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Séance cardio complétée'}
                      </p>
                      {c.notes && <p className="text-xs italic text-[#6B7280]">{c.notes}</p>}
                    </div>
                  ))}

                  {/* Live Pedometer (Today) */}
                  {selectedHasLivePedo && (
                    <div className="rounded-xl border border-[#BBF7D0] bg-[#F0FDF4]/60 p-4 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[#111827] inline-flex items-center gap-2">
                          <Footprints className="w-4 h-4 text-[#16A34A]" />
                          Podomètre en direct · {livePedo.steps.toLocaleString('fr-FR')} pas
                        </span>
                        <span className="text-xs text-[#15803D] tabular-nums">
                          {livePedo.elapsedSec > 0
                            ? formatDurationWords(livePedo.elapsedSec)
                            : 'En cours'}
                        </span>
                      </div>
                      <p className="text-xs text-[#374151] tabular-nums">
                        {livePedoMetrics.distanceKm.toLocaleString('fr-FR')} km ·{' '}
                        {livePedoMetrics.calories} kcal
                        {livePedo.dailyGoal > 0
                          ? ` · ${Math.min(
                              100,
                              Math.round((selectedTotalSteps / livePedo.dailyGoal) * 100)
                            )}% de l’objectif`
                          : ''}
                      </p>
                    </div>
                  )}

                  {/* Pedometer Entries */}
                  {selectedPedometer.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-xl border border-[#E5E9F0] p-4 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[#111827] inline-flex items-center gap-2">
                          <Footprints className="w-4 h-4 text-[#111827]" />
                          Podomètre · {p.steps.toLocaleString('fr-FR')} pas
                        </span>
                        <span className="text-xs text-[#6B7280] tabular-nums">
                          {formatDurationWords(p.durationMin * 60)}
                        </span>
                      </div>
                      <p className="text-xs text-[#4B5563] tabular-nums">
                        {p.distanceKm.toLocaleString('fr-FR')} km · {p.calories} kcal
                      </p>
                      {p.notes && <p className="text-xs italic text-[#6B7280]">{p.notes}</p>}
                    </div>
                  ))}
                </>
              ) : (
                <div className="py-6 text-center space-y-3">
                  <div className="w-12 h-12 rounded-full bg-[#DC3B2A] text-white mx-auto flex items-center justify-center">
                    <Dumbbell className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-[#111827]">
                      Aucun entraînement enregistré
                    </p>
                    <p className="text-xs text-[#6B7280] max-w-xs mx-auto">
                      Aucune séance de musculation ni de cardio n’a été faite à cette date.
                    </p>
                  </div>
                  {selectedDay.isToday && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDay(null);
                        onStartWorkout();
                      }}
                      className="h-9 px-4 rounded-xl bg-[#111827] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#1F2937] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Démarrer une séance
                    </button>
                  )}
                </div>
              )}

              {/* Weigh-ins recorded that day */}
              {selectedWeights.length > 0 && (
                <div className="rounded-xl border border-[#E5E9F0] p-3.5 space-y-2">
                  <p className="text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5">
                    <Scale className="w-3.5 h-3.5 text-[#6B7280]" />
                    Pesée{selectedWeights.length > 1 ? 's' : ''} du jour
                  </p>
                  <div className="space-y-1">
                    {selectedWeights.map((wt) => (
                      <div
                        key={wt.id}
                        className="flex items-center justify-between text-xs text-[#374151] tabular-nums"
                      >
                        <span className="font-mono font-semibold text-[#111827]">
                          {formatWeight(wt.weightKg, unit)}
                        </span>
                        <span className="text-[#6B7280]">
                          {[
                            wt.bodyFatPct ? `${wt.bodyFatPct}% MG` : null,
                            wt.muscleMassKg ? `Muscle ${formatWeight(wt.muscleMassKg, unit)}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ') || 'Balance'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
