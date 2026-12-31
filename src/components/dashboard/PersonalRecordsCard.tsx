import { useMemo, useState } from 'react';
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
import { Check, CheckSquare, Trash2, Trophy, X } from 'lucide-react';
import type { Exercise, MuscleGroup, UserProfile, WorkoutSession } from '../../types';
import { MUSCLE_GROUPS } from '../../data/exercises';
import { formatDateShort, kgToUnit } from '../../lib/utils';
import { ExerciseImage } from '../ExerciseImage';
import { MuscleIcon } from '../MuscleIcon';
import {
  computePersonalRecords,
  formatRecordDate,
} from './dashboardStats';

interface PersonalRecordsCardProps {
  workouts: WorkoutSession[];
  exercises: Exercise[];
  unit: UserProfile['unit'];
  onDeleteWorkoutSets: (targets: Array<{ workoutId: string; logId: string; setId: string }>) => void;
}

function formatCleanWeight(kg: number, unit: UserProfile['unit']): string {
  const val = kgToUnit(kg, unit);
  return Number.isInteger(val)
    ? `${val}`
    : val.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function formatSetLabel(setNumber: number, setsCount: number, reps: number): string {
  if (setNumber > 0 && setsCount > 1) {
    return `Série ${setNumber}/${setsCount} · ${reps} réps`;
  }
  if (setNumber > 0) {
    return `Série ${setNumber} · ${reps} réps`;
  }
  return `${reps} réps`;
}

function getMuscleLabel(group: MuscleGroup): string {
  return MUSCLE_GROUPS.find((m) => m.id === group)?.shortLabel || group;
}

export function PersonalRecordsCard({
  workouts,
  exercises,
  unit,
  onDeleteWorkoutSets,
}: PersonalRecordsCardProps) {
  const [sortBy, setSortBy] = useState<'weight' | 'recent'>('weight');
  const [showAll, setShowAll] = useState(false);
  const [selectedExerciseId, setSelectedExerciseId] = useState<string | null>(null);
  const [selectRepsMode, setSelectRepsMode] = useState(false);
  const [selectedSetKeys, setSelectedSetKeys] = useState<string[]>([]);
  const [confirmDeleteSets, setConfirmDeleteSets] = useState(false);

  const records = useMemo(
    () => computePersonalRecords(workouts, exercises),
    [workouts, exercises]
  );

  const topWeightRecords = useMemo(
    () =>
      [...records]
        .sort((a, b) =>
          b.bestWeightKg !== a.bestWeightKg
            ? b.bestWeightKg - a.bestWeightKg
            : b.bestReps - a.bestReps
        )
        .slice(0, 3),
    [records]
  );

  const sortedRecords = useMemo(() => {
    const copy = [...records];
    if (sortBy === 'weight') {
      copy.sort((a, b) =>
        b.bestWeightKg !== a.bestWeightKg
          ? b.bestWeightKg - a.bestWeightKg
          : b.bestReps - a.bestReps
      );
    } else {
      copy.sort((a, b) => b.bestDate.localeCompare(a.bestDate));
    }
    return copy;
  }, [records, sortBy]);

  const visibleRecords = showAll ? sortedRecords : sortedRecords.slice(0, 8);

  const selected = useMemo(
    () => records.find((r) => r.exerciseId === selectedExerciseId) || null,
    [records, selectedExerciseId]
  );

  const chartData = useMemo(() => {
    if (!selected) return [];
    return selected.history.map((pt) => ({
      date: formatDateShort(pt.date),
      weight: kgToUnit(pt.weightKg, unit),
      weightLbs: kgToUnit(pt.weightKg, 'lbs'),
      reps: pt.reps,
      oneRm: kgToUnit(pt.estimated1RM, unit),
    }));
  }, [selected, unit]);

  const chartAvgWeight = useMemo(() => {
    if (chartData.length < 2) return null;
    const sum = chartData.reduce((acc, d) => acc + d.weight, 0);
    return Number((sum / chartData.length).toFixed(1));
  }, [chartData]);

  const recordedSets = useMemo(() => {
    if (!selectedExerciseId) return [];
    const items: Array<{
      key: string;
      workoutId: string;
      logId: string;
      setId: string;
      date: string;
      setNumber: number;
      weightKg: number;
      reps: number;
    }> = [];
    for (const w of [...workouts].sort((a, b) => b.endedAt.localeCompare(a.endedAt))) {
      for (const log of w.exercises) {
        if (log.exerciseId !== selectedExerciseId) continue;
        let idx = 0;
        for (const s of log.sets) {
          if (s.reps <= 0) continue;
          idx += 1;
          items.push({
            key: `${w.id}::${log.id}::${s.id}`,
            workoutId: w.id,
            logId: log.id,
            setId: s.id,
            date: w.endedAt,
            setNumber: idx,
            weightKg: s.weightKg,
            reps: s.reps,
          });
        }
      }
    }
    return items;
  }, [selectedExerciseId, workouts]);

  const closeModal = () => {
    setSelectedExerciseId(null);
    setSelectRepsMode(false);
    setSelectedSetKeys([]);
    setConfirmDeleteSets(false);
  };

  const toggleSetKey = (key: string) => {
    setConfirmDeleteSets(false);
    setSelectedSetKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const allSetsSelected =
    recordedSets.length > 0 && recordedSets.every((it) => selectedSetKeys.includes(it.key));

  const toggleSelectAllSets = () => {
    setConfirmDeleteSets(false);
    setSelectedSetKeys(allSetsSelected ? [] : recordedSets.map((it) => it.key));
  };

  const handleConfirmDeleteSets = () => {
    const targets = recordedSets
      .filter((it) => selectedSetKeys.includes(it.key))
      .map(({ workoutId, logId, setId }) => ({ workoutId, logId, setId }));
    if (targets.length === 0) return;
    onDeleteWorkoutSets(targets);
    setSelectedSetKeys([]);
    setConfirmDeleteSets(false);
    setSelectRepsMode(false);
  };

  return (
    <>
      <section className="bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-[#111827]">
              Records personnels
            </h2>
            <p className="text-sm text-[#6B7280] mt-0.5">
              Meilleurs records de poids par exercice, série, charge en lbs et évolution
            </p>
          </div>

          {records.length > 0 && (
            <div className="inline-flex items-center gap-1 p-1 bg-[#F3F4F6] rounded-xl self-start sm:self-auto shrink-0">
              <button
                type="button"
                onClick={() => setSortBy('weight')}
                className={`h-8 px-3 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  sortBy === 'weight'
                    ? 'bg-white text-[#111827] shadow-xs'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                Meilleurs poids
              </button>
              <button
                type="button"
                onClick={() => setSortBy('recent')}
                className={`h-8 px-3 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  sortBy === 'recent'
                    ? 'bg-white text-[#111827] shadow-xs'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                Plus récents
              </button>
            </div>
          )}
        </div>

        {records.length === 0 ? (
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-6 text-center space-y-2.5">
            <Trophy className="w-7 h-7 text-[#9CA3AF] mx-auto" />
            <p className="text-sm font-medium text-[#111827]">
              Aucun record enregistré pour le moment
            </p>
            <p className="text-xs text-[#6B7280] max-w-sm mx-auto">
              Terminez une séance de musculation avec des séries validées pour voir apparaître vos meilleurs poids automatiquement.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Highlighted Top Weight Records */}
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111827]">
                <Trophy className="w-3.5 h-3.5 text-[#D97706]" />
                <span>Meilleurs records de poids</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {topWeightRecords.map((rec, idx) => {
                  const lbsStr = formatCleanWeight(rec.bestWeightKg, 'lbs');
                  const kgStr = formatCleanWeight(rec.bestWeightKg, 'kg');
                  const displayName = rec.exercise.frenchName || rec.exercise.name;
                  return (
                    <button
                      key={`top-${rec.exerciseId}`}
                      type="button"
                      onClick={() => setSelectedExerciseId(rec.exerciseId)}
                      className={`text-left rounded-2xl border p-3.5 flex items-center gap-3 transition-all cursor-pointer hover:shadow-[0_4px_12px_rgba(17,24,39,0.06)] ${
                        idx === 0
                          ? 'bg-[#FFFBEB]/60 border-[#FDE68A] hover:border-[#F59E0B]'
                          : 'bg-[#F8FAFC] border-[#E5E9F0] hover:border-[#CBD5E1]'
                      }`}
                    >
                      <div className="relative w-14 h-14 rounded-xl border border-[#E5E9F0] bg-white overflow-hidden shrink-0">
                        <ExerciseImage exercise={rec.exercise} compact />
                        {rec.exercise.imageUrl && (
                          <div
                            title={getMuscleLabel(rec.exercise.muscleGroup)}
                            className="absolute bottom-0.5 right-0.5 w-5 h-5 rounded-md bg-white/95 border border-[#E5E9F0] flex items-center justify-center shadow-2xs"
                          >
                            <MuscleIcon group={rec.exercise.muscleGroup} size={14} />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-1.5">
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md tabular-nums ${
                              idx === 0
                                ? 'bg-[#FEF3C7] text-[#B45309]'
                                : 'bg-[#E5E9F0]/70 text-[#4B5563]'
                            }`}
                          >
                            #{idx + 1}
                          </span>
                          <span className="text-[11px] text-[#6B7280] truncate">
                            {getMuscleLabel(rec.exercise.muscleGroup)}
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-[#111827] truncate">
                          {displayName}
                        </p>
                        <p className="text-sm font-bold font-mono tabular-nums text-[#111827] leading-tight">
                          {lbsStr} lbs
                          {unit === 'kg' && (
                            <span className="text-[11px] font-medium text-[#6B7280] ml-1.5">
                              ({kgStr} kg)
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-[#6B7280] tabular-nums truncate">
                          {formatSetLabel(rec.bestSetNumber, rec.bestSessionSetsCount, rec.bestReps)}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Complete Exercise Records List */}
            <div className="grid grid-cols-1 xl:grid-cols-2 xl:gap-x-6 divide-y divide-[#F1F4F8] xl:divide-y-0 border-t border-[#F1F4F8] pt-2">
              {visibleRecords.map((rec) => {
                const primaryStr = formatCleanWeight(rec.bestWeightKg, unit);
                const lbsStr = formatCleanWeight(rec.bestWeightKg, 'lbs');
                const displayName = rec.exercise.frenchName || rec.exercise.name;
                return (
                  <button
                    key={rec.exerciseId}
                    type="button"
                    onClick={() => setSelectedExerciseId(rec.exerciseId)}
                    className="w-full py-3 xl:border-b xl:border-[#F1F4F8] flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFC] px-2 rounded-xl transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="relative w-12 h-12 rounded-xl border border-[#E5E9F0] bg-white overflow-hidden shrink-0">
                        <ExerciseImage exercise={rec.exercise} compact />
                        {rec.exercise.imageUrl && (
                          <div
                            title={getMuscleLabel(rec.exercise.muscleGroup)}
                            className="absolute bottom-0.5 right-0.5 w-4.5 h-4.5 rounded-md bg-white/95 border border-[#E5E9F0] flex items-center justify-center"
                          >
                            <MuscleIcon group={rec.exercise.muscleGroup} size={12} />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm sm:text-base font-semibold text-[#111827] truncate">
                          {displayName}
                        </p>
                        <p className="text-xs text-[#6B7280] tabular-nums truncate">
                          {getMuscleLabel(rec.exercise.muscleGroup)} · {formatRecordDate(rec.bestDate)}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-sm sm:text-base font-bold font-mono tabular-nums text-[#111827]">
                        {primaryStr} {unit}
                        {unit === 'kg' && (
                          <span className="text-xs font-medium text-[#6B7280] ml-1">
                            ({lbsStr} lbs)
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-[#6B7280] tabular-nums">
                        {formatSetLabel(rec.bestSetNumber, rec.bestSessionSetsCount, rec.bestReps)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {sortedRecords.length > 8 && (
              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => setShowAll((v) => !v)}
                  className="h-9 px-4 rounded-xl border border-[#E5E9F0] bg-white text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] cursor-pointer"
                >
                  {showAll ? 'Réduire' : `Voir tous les records (${sortedRecords.length})`}
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4"
          onClick={closeModal}
        >
          <div
            className="w-full max-w-md max-h-[86vh] flex flex-col rounded-2xl bg-white border border-[#E5E9F0] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#E5E9F0] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-xl border border-[#E5E9F0] bg-white overflow-hidden shrink-0">
                  <ExerciseImage exercise={selected.exercise} compact />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-[#111827] truncate">
                    {selected.exercise.frenchName || selected.exercise.name}
                  </h3>
                  <p className="text-xs text-[#6B7280] tabular-nums">
                    {getMuscleLabel(selected.exercise.muscleGroup)} ·{' '}
                    {formatSetLabel(
                      selected.bestSetNumber,
                      selected.bestSessionSetsCount,
                      selected.bestReps
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Fermer"
                onClick={closeModal}
                className="w-8 h-8 rounded-lg hover:bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                  <p className="text-[11px] text-[#6B7280]">Meilleur poids</p>
                  <p className="text-sm font-bold font-mono text-[#111827] tabular-nums mt-0.5">
                    {formatCleanWeight(selected.bestWeightKg, 'lbs')} lbs
                  </p>
                  {unit === 'kg' && (
                    <p className="text-[10px] font-mono text-[#6B7280] tabular-nums">
                      {formatCleanWeight(selected.bestWeightKg, 'kg')} kg
                    </p>
                  )}
                </div>
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                  <p className="text-[11px] text-[#6B7280]">Meilleure série</p>
                  <p className="text-sm font-bold font-mono text-[#111827] tabular-nums mt-0.5">
                    #{selected.bestSetNumber || 1}
                    {selected.bestSessionSetsCount > 1 ? `/${selected.bestSessionSetsCount}` : ''}
                  </p>
                  <p className="text-[10px] text-[#6B7280] tabular-nums">
                    {selected.bestReps} réps
                  </p>
                </div>
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                  <p className="text-[11px] text-[#6B7280]">1RM estimé</p>
                  <p className="text-sm font-bold font-mono text-[#111827] tabular-nums mt-0.5">
                    {formatCleanWeight(selected.estimated1RM, 'lbs')} lbs
                  </p>
                  {unit === 'kg' && (
                    <p className="text-[10px] font-mono text-[#6B7280] tabular-nums">
                      {formatCleanWeight(selected.estimated1RM, 'kg')} kg
                    </p>
                  )}
                </div>
              </div>

              {chartData.length >= 2 ? (
                <div className="h-[200px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} margin={{ top: 10, right: 10, left: -14, bottom: 0 }}>
                      <defs>
                        <linearGradient id="prGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#0EA5E9" stopOpacity={0.26} />
                          <stop offset="95%" stopColor="#0EA5E9" stopOpacity={0.02} />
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
                        domain={['dataMin - 2', 'dataMax + 2']}
                        axisLine={false}
                        tickLine={false}
                        width={42}
                        tick={{ fontSize: 11, fill: '#9CA3AF' }}
                      />
                      {chartAvgWeight !== null && (
                        <ReferenceLine
                          y={chartAvgWeight}
                          stroke="#64748B"
                          strokeDasharray="4 4"
                          strokeOpacity={0.55}
                          label={{
                            value: `Moy. ${chartAvgWeight}`,
                            position: 'insideTopRight',
                            fontSize: 10,
                            fill: '#64748B',
                          }}
                        />
                      )}
                      <Tooltip
                        cursor={{ stroke: '#0EA5E9', strokeOpacity: 0.35, strokeWidth: 1.5 }}
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const pt = payload[0].payload as (typeof chartData)[number];
                          return (
                            <div className="rounded-xl border border-[#E5E9F0] bg-white px-3 py-2 shadow-md text-xs space-y-0.5">
                              <p className="font-semibold text-[#111827] font-mono tabular-nums">
                                {pt.weight} {unit} × {pt.reps} réps
                              </p>
                              <p className="text-[#6B7280] font-mono tabular-nums">
                                1RM est. : {pt.oneRm} {unit}
                              </p>
                              <p className="text-[#9CA3AF]">{pt.date}</p>
                            </div>
                          );
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="weight"
                        stroke="#0EA5E9"
                        strokeWidth={2.4}
                        fill="url(#prGrad)"
                        dot={
                          chartData.length <= 28
                            ? { r: chartData.length <= 12 ? 3.5 : 2.5, fill: '#0EA5E9', stroke: '#fff', strokeWidth: 1.5 }
                            : false
                        }
                        activeDot={{ r: 5.5, fill: '#0284C7', stroke: '#fff', strokeWidth: 2 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-xs text-[#6B7280] text-center py-2">
                  Enregistrez d’autres séances sur cet exercice pour tracer la courbe de progression.
                </p>
              )}

              {/* Recorded Repetitions / Sets with Multi-Select Delete */}
              {recordedSets.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-[#E5E9F0]">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold text-[#111827]">
                      Répétitions enregistrées ({recordedSets.length})
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        if (selectRepsMode) {
                          setSelectRepsMode(false);
                          setSelectedSetKeys([]);
                          setConfirmDeleteSets(false);
                        } else {
                          setSelectRepsMode(true);
                        }
                      }}
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                        selectRepsMode
                          ? 'border-[#111827] bg-[#111827] text-white'
                          : 'border-[#E5E9F0] bg-white text-[#374151] hover:bg-[#F7F8FA]'
                      }`}
                    >
                      <CheckSquare className="w-3 h-3" />
                      {selectRepsMode ? 'Terminer' : 'Sélectionner'}
                    </button>
                  </div>

                  {selectRepsMode && (
                    <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={toggleSelectAllSets}
                        className="font-medium text-[#111827] hover:underline cursor-pointer"
                      >
                        {allSetsSelected ? 'Tout désélectionner' : 'Tout sélectionner'}
                      </button>
                      <div className="flex items-center gap-1.5">
                        {confirmDeleteSets ? (
                          <>
                            <button
                              type="button"
                              onClick={handleConfirmDeleteSets}
                              className="h-7 px-2.5 rounded-lg bg-[#DC3B2A] text-white text-[11px] font-medium hover:bg-[#B91C1C] cursor-pointer"
                            >
                              Confirmer ({selectedSetKeys.length})
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSets(false)}
                              className="h-7 px-2 rounded-lg border border-[#E5E9F0] bg-white text-[11px] text-[#374151] cursor-pointer"
                            >
                              Annuler
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={selectedSetKeys.length === 0}
                            onClick={() => setConfirmDeleteSets(true)}
                            className="h-7 px-2.5 rounded-lg bg-[#DC3B2A] text-white text-[11px] font-medium inline-flex items-center gap-1 hover:bg-[#B91C1C] disabled:opacity-40 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Effacer ({selectedSetKeys.length})
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="divide-y divide-[#F1F4F8] max-h-48 overflow-y-auto">
                    {recordedSets.map((it) => {
                      const isSel = selectedSetKeys.includes(it.key);
                      const lbsStr = formatCleanWeight(it.weightKg, 'lbs');
                      return (
                        <div
                          key={it.key}
                          onClick={() => selectRepsMode && toggleSetKey(it.key)}
                          className={`py-2 px-1.5 flex items-center justify-between gap-2 text-xs rounded-lg transition-colors ${
                            selectRepsMode ? 'cursor-pointer' : ''
                          } ${isSel ? 'bg-[#FEF2F2]' : ''}`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {selectRepsMode && (
                              <span
                                className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                  isSel
                                    ? 'bg-[#DC3B2A] border-[#DC3B2A] text-white'
                                    : 'bg-white border-[#CBD5E1] text-transparent'
                                }`}
                              >
                                <Check className="w-3 h-3" strokeWidth={2.5} />
                              </span>
                            )}
                            <span className="text-[#6B7280] tabular-nums">
                              {formatDateShort(it.date)} · S{it.setNumber}
                            </span>
                          </div>
                          <span className="font-mono font-medium tabular-nums text-[#111827]">
                            {lbsStr} lbs
                            {unit === 'kg' && ` (${formatCleanWeight(it.weightKg, 'kg')} kg)`}
                            {' × '}
                            {it.reps} réps
                          </span>
                        </div>
                      );
                    })}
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
