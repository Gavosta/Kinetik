import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Check, CheckSquare, Trash2, Trophy, X } from 'lucide-react';
import type { Exercise, UserProfile, WorkoutSession } from '../../types';
import { formatDateShort, kgToUnit } from '../../lib/utils';
import { ExerciseImage } from '../ExerciseImage';
import {
  computePersonalRecords,
  formatRecordDate,
} from './dashboardStats';

interface PersonalRecordsCardProps {
  workouts: WorkoutSession[];
  exercises: Exercise[];
  unit: UserProfile['unit'];
  onStartWorkout: () => void;
  onDeleteWorkoutSets: (targets: Array<{ workoutId: string; logId: string; setId: string }>) => void;
}

function formatCleanWeight(kg: number, unit: UserProfile['unit']): string {
  const val = kgToUnit(kg, unit);
  return Number.isInteger(val)
    ? `${val}`
    : val.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export function PersonalRecordsCard({
  workouts,
  exercises,
  unit,
  onStartWorkout,
  onDeleteWorkoutSets,
}: PersonalRecordsCardProps) {
  const [selectedExerciseId, setSelectedExerciseId] = useState<string | null>(null);
  const [selectRepsMode, setSelectRepsMode] = useState(false);
  const [selectedSetKeys, setSelectedSetKeys] = useState<string[]>([]);
  const [confirmDeleteSets, setConfirmDeleteSets] = useState(false);

  const records = useMemo(
    () => computePersonalRecords(workouts, exercises),
    [workouts, exercises]
  );

  const selected = useMemo(
    () => records.find((r) => r.exerciseId === selectedExerciseId) || null,
    [records, selectedExerciseId]
  );

  const chartData = useMemo(() => {
    if (!selected) return [];
    return selected.history.map((pt) => ({
      date: formatDateShort(pt.date),
      weight: kgToUnit(pt.weightKg, unit),
      reps: pt.reps,
      oneRm: kgToUnit(pt.estimated1RM, unit),
    }));
  }, [selected, unit]);

  const recordedSets = useMemo(() => {
    if (!selectedExerciseId) return [];
    const items: Array<{
      key: string;
      workoutId: string;
      logId: string;
      setId: string;
      date: string;
      weightKg: number;
      reps: number;
    }> = [];
    for (const w of [...workouts].sort((a, b) => b.endedAt.localeCompare(a.endedAt))) {
      for (const log of w.exercises) {
        if (log.exerciseId !== selectedExerciseId) continue;
        for (const s of log.sets) {
          if (s.reps <= 0) continue;
          items.push({
            key: `${w.id}::${log.id}::${s.id}`,
            workoutId: w.id,
            logId: log.id,
            setId: s.id,
            date: w.endedAt,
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
      <section className="bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 space-y-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-[#111827]">
            Records personnels
          </h2>
          <p className="text-sm text-[#6B7280] mt-0.5">
            Découvre l’évolution de tes records et des tendances dans le temps
          </p>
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
            <button
              type="button"
              onClick={onStartWorkout}
              className="mt-1 h-9 px-4 rounded-xl bg-[#111827] text-white text-xs font-medium cursor-pointer hover:bg-[#1F2937]"
            >
              Démarrer une séance
            </button>
          </div>
        ) : (
          <div className="divide-y divide-[#F1F4F8]">
            {records.slice(0, 8).map((rec) => {
              const weightStr = formatCleanWeight(rec.bestWeightKg, unit);
              return (
                <button
                  key={rec.exerciseId}
                  type="button"
                  onClick={() => setSelectedExerciseId(rec.exerciseId)}
                  className="w-full py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFC] -mx-2 px-2 rounded-xl transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-12 h-12 rounded-xl border border-[#E5E9F0] bg-white overflow-hidden shrink-0">
                      <ExerciseImage exercise={rec.exercise} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm sm:text-base font-semibold text-[#111827] truncate">
                        {rec.exercise.name}
                      </p>
                      <p className="text-xs text-[#6B7280] tabular-nums">
                        {formatRecordDate(rec.bestDate)}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <p className="text-sm sm:text-base font-bold font-mono tabular-nums text-[#111827]">
                      {weightStr} {unit}
                    </p>
                    <p className="text-xs text-[#6B7280] tabular-nums">
                      {weightStr}
                      {unit} x {rec.bestReps} réps
                    </p>
                  </div>
                </button>
              );
            })}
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
                <div className="w-10 h-10 rounded-xl border border-[#E5E9F0] bg-white overflow-hidden shrink-0">
                  <ExerciseImage exercise={selected.exercise} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-[#111827] truncate">
                    {selected.exercise.name}
                  </h3>
                  <p className="text-xs text-[#6B7280]">
                    Record : {formatCleanWeight(selected.bestWeightKg, unit)} {unit} × {selected.bestReps} réps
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
              <div className="grid grid-cols-2 gap-3 text-center">
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                  <p className="text-[11px] text-[#6B7280]">Meilleur poids</p>
                  <p className="text-base font-bold font-mono text-[#111827] tabular-nums mt-0.5">
                    {formatCleanWeight(selected.bestWeightKg, unit)} {unit}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                  <p className="text-[11px] text-[#6B7280]">1RM estimé</p>
                  <p className="text-base font-bold font-mono text-[#111827] tabular-nums mt-0.5">
                    {formatCleanWeight(selected.estimated1RM, unit)} {unit}
                  </p>
                </div>
              </div>

              {chartData.length >= 2 ? (
                <div className="h-[190px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                      <defs>
                        <linearGradient id="prGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#0EA5E9" stopOpacity={0.22} />
                          <stop offset="95%" stopColor="#0EA5E9" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#6B7280' }} />
                      <YAxis domain={['dataMin - 2', 'dataMax + 2']} axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#9CA3AF' }} />
                      <Tooltip
                        contentStyle={{
                          borderRadius: 12,
                          border: '1px solid #E5E9F0',
                          fontSize: 12,
                        }}
                        formatter={(val: unknown) => [`${val} ${unit}`, 'Poids']}
                      />
                      <Area
                        type="monotone"
                        dataKey="weight"
                        stroke="#0EA5E9"
                        strokeWidth={2.2}
                        fill="url(#prGrad)"
                        dot={{ r: 3, fill: '#0EA5E9', strokeWidth: 0 }}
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
                            <span className="text-[#6B7280] tabular-nums">{formatDateShort(it.date)}</span>
                          </div>
                          <span className="font-mono font-medium tabular-nums text-[#111827]">
                            {formatCleanWeight(it.weightKg, unit)} {unit} × {it.reps} réps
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
