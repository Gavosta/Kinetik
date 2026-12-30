import { useEffect, useMemo, useState } from 'react';
import { Bookmark, Check, CheckSquare, ListChecks, Plus, Search, Timer, Trash2, X } from 'lucide-react';
import type {
  Exercise,
  MuscleGroup,
  SetType,
  WorkoutExerciseLog,
  WorkoutSession,
  WorkoutSet,
  WorkoutTemplate,
} from '../types';
import { MUSCLE_GROUPS } from '../data/exercises';
import {
  formatDuration,
  formatWeight,
  generateId,
  kgToUnit,
  playRestCompleteChime,
  unitToKg,
} from '../lib/utils';
import { getExerciseProgressionInsight } from '../lib/progression';
import { ExerciseImage } from './ExerciseImage';
import { MuscleIcon } from './MuscleIcon';

interface ActiveWorkoutSheetProps {
  isOpen: boolean;
  onClose: () => void;
  sessionName: string;
  onChangeName: (name: string) => void;
  startedAt: string;
  logs: WorkoutExerciseLog[];
  onChangeLogs: (logs: WorkoutExerciseLog[]) => void;
  exercises: Exercise[];
  workouts?: WorkoutSession[];
  bookmarks?: string[];
  templates?: WorkoutTemplate[];
  unit: 'kg' | 'lbs';
  onFinishWorkout: (session: WorkoutSession) => void;
  onDiscardWorkout: () => void;
  onLoadTemplate?: (template: WorkoutTemplate) => void;
  onSaveAsTemplate?: (name: string, logs: WorkoutExerciseLog[]) => void;
}

const SET_TYPE_CYCLE: SetType[] = ['working', 'warmup', 'superset', 'dropset', 'failure'];
const SET_TYPE_META: Record<SetType, { badge: string; title: string; className: string }> = {
  working: { badge: '', title: 'Série de travail', className: 'text-[#4B5563]' },
  warmup: { badge: 'É', title: 'Échauffement (cliquer pour changer)', className: 'bg-[#FEF3C7] text-[#92400E]' },
  superset: { badge: 'S', title: 'Superset (cliquer pour changer)', className: 'bg-[#DBEAFE] text-[#1E40AF]' },
  dropset: { badge: 'D', title: 'Drop set (cliquer pour changer)', className: 'bg-[#F3E8FF] text-[#6B21A8]' },
  failure: { badge: '!', title: 'Échec musculaire (cliquer pour changer)', className: 'bg-[#FEE2E2] text-[#991B1B]' },
};

const REST_PRESETS = [45, 60, 90, 120, 180];
const REST_ENABLED_KEY = 'kinetik_rest_auto_enabled';

export function ActiveWorkoutSheet({
  isOpen,
  onClose,
  sessionName,
  onChangeName,
  startedAt,
  logs,
  onChangeLogs,
  exercises,
  workouts = [],
  bookmarks = [],
  templates = [],
  unit,
  onFinishWorkout,
  onDiscardWorkout,
  onLoadTemplate,
  onSaveAsTemplate,
}: ActiveWorkoutSheetProps) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [restRemaining, setRestRemaining] = useState<number | null>(null);
  const [restDuration, setRestDuration] = useState(90);
  const [restEnabled, setRestEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(REST_ENABLED_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [showPicker, setShowPicker] = useState(false);
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerGroup, setPickerGroup] = useState<MuscleGroup | 'all' | 'bookmarks'>('all');
  const [selectLogId, setSelectLogId] = useState<string | null>(null);
  const [selectedSetIds, setSelectedSetIds] = useState<string[]>([]);
  const [savedAsList, setSavedAsList] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, startedAt]);

  useEffect(() => {
    if (restRemaining === null) return;
    if (restRemaining <= 0) {
      playRestCompleteChime();
      try {
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          navigator.vibrate([180, 90, 180]);
        }
        if (
          typeof document !== 'undefined' &&
          document.visibilityState === 'hidden' &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          new Notification('Kinetik — Temps de repos terminé', {
            body: 'Prêt pour la série suivante !',
            icon: '/pwa-192x192.png',
          });
        }
      } catch {
        // non-fatal alert API errors
      }
      setRestRemaining(null);
      return;
    }
    const timer = window.setTimeout(() => setRestRemaining((prev) => (prev !== null ? prev - 1 : null)), 1000);
    return () => window.clearTimeout(timer);
  }, [restRemaining]);

  useEffect(() => {
    try {
      localStorage.setItem(REST_ENABLED_KEY, String(restEnabled));
    } catch {
      // ignore storage errors
    }
  }, [restEnabled]);

  const exerciseMap = useMemo(() => new Map(exercises.map((e) => [e.id, e])), [exercises]);

  const totalVolumeKg = useMemo(() => {
    let sum = 0;
    for (const log of logs) {
      for (const s of log.sets) {
        if (s.completed && s.reps > 0) sum += s.weightKg * s.reps;
      }
    }
    return Math.round(sum);
  }, [logs]);

  const completedSets = useMemo(
    () => logs.reduce((acc, log) => acc + log.sets.filter((s) => s.completed).length, 0),
    [logs]
  );

  if (!isOpen) return null;

  const updateSet = (logId: string, setId: string, patch: Partial<WorkoutSet>) => {
    onChangeLogs(
      logs.map((log) => {
        if (log.id !== logId) return log;
        return {
          ...log,
          sets: log.sets.map((s) => (s.id === setId ? { ...s, ...patch } : s)),
        };
      })
    );
    if (patch.completed === true && restEnabled) {
      setRestRemaining(restDuration);
      try {
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
          void Notification.requestPermission().catch(() => undefined);
        }
      } catch {
        // ignore permission prompt errors
      }
    }
  };

  const cycleSetType = (logId: string, setId: string, current: SetType) => {
    const idx = SET_TYPE_CYCLE.indexOf(current);
    const next = SET_TYPE_CYCLE[(idx + 1) % SET_TYPE_CYCLE.length];
    updateSet(logId, setId, { type: next });
  };

  const applyProgressionSuggestion = (logId: string, weightKg: number, reps: number) => {
    onChangeLogs(
      logs.map((log) => {
        if (log.id !== logId) return log;
        return {
          ...log,
          sets: log.sets.map((s) =>
            !s.completed && s.type !== 'warmup' ? { ...s, weightKg, reps } : s
          ),
        };
      })
    );
  };

  const addSet = (logId: string) => {
    onChangeLogs(
      logs.map((log) => {
        if (log.id !== logId) return log;
        const last = log.sets[log.sets.length - 1];
        return {
          ...log,
          sets: [
            ...log.sets,
            {
              id: generateId('set'),
              weightKg: last ? last.weightKg : 20,
              reps: last ? last.reps : 10,
              completed: false,
              type: 'working' as SetType,
            },
          ],
        };
      })
    );
  };

  const removeSet = (logId: string, setId: string) => {
    onChangeLogs(
      logs.map((log) => {
        if (log.id !== logId) return log;
        return { ...log, sets: log.sets.filter((s) => s.id !== setId) };
      })
    );
  };

  const removeSelectedSets = (logId: string) => {
    if (selectedSetIds.length === 0) return;
    const toRemove = new Set(selectedSetIds);
    onChangeLogs(
      logs.map((log) => {
        if (log.id !== logId) return log;
        return { ...log, sets: log.sets.filter((s) => !toRemove.has(s.id)) };
      })
    );
    setSelectLogId(null);
    setSelectedSetIds([]);
  };

  const toggleSelectSetId = (setId: string) => {
    setSelectedSetIds((prev) =>
      prev.includes(setId) ? prev.filter((id) => id !== setId) : [...prev, setId]
    );
  };

  const removeExerciseLog = (logId: string) => {
    onChangeLogs(logs.filter((l) => l.id !== logId));
    if (selectLogId === logId) {
      setSelectLogId(null);
      setSelectedSetIds([]);
    }
  };

  const addExercise = (ex: Exercise) => {
    onChangeLogs([
      ...logs,
      {
        id: generateId('log'),
        exerciseId: ex.id,
        sets: [
          { id: generateId('set'), weightKg: 20, reps: 10, completed: false, type: 'working' },
          { id: generateId('set'), weightKg: 20, reps: 10, completed: false, type: 'working' },
          { id: generateId('set'), weightKg: 20, reps: 10, completed: false, type: 'working' },
        ],
      },
    ]);
    setShowPicker(false);
    setPickerQuery('');
  };

  const handleFinish = () => {
    const cleanLogs = logs.filter((l) => l.sets.length > 0);
    const endedAt = new Date().toISOString();
    onFinishWorkout({
      id: generateId('wk'),
      name: sessionName.trim() || 'Séance musculation',
      startedAt,
      endedAt,
      durationSec: Math.max(60, elapsedSec),
      exercises: cleanLogs,
      totalVolumeKg,
    });
  };

  const pickerGroupCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const ex of exercises) {
      map[ex.muscleGroup] = (map[ex.muscleGroup] || 0) + 1;
    }
    return map;
  }, [exercises]);

  const pickerResults = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    return exercises.filter((ex) => {
      if (pickerGroup === 'bookmarks' && !bookmarks.includes(ex.id)) return false;
      if (pickerGroup !== 'all' && pickerGroup !== 'bookmarks' && ex.muscleGroup !== pickerGroup) {
        return false;
      }
      if (!q) return true;
      return `${ex.name} ${ex.frenchName} ${ex.muscleGroup} ${ex.equipment}`
        .toLowerCase()
        .includes(q);
    });
  }, [exercises, bookmarks, pickerGroup, pickerQuery]);

  const addedExerciseIds = useMemo(() => new Set(logs.map((l) => l.exerciseId)), [logs]);

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex justify-end">
      <div className="bg-[#F7F8FA] w-full max-w-2xl h-full flex flex-col shadow-2xl">
        {/* Header */}
        <div className="bg-white border-b border-[#E5E9F0] px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <input
              type="text"
              value={sessionName}
              onChange={(e) => onChangeName(e.target.value)}
              aria-label="Nom de la séance"
              className="w-full text-lg font-bold text-[#111827] bg-transparent focus:outline-none truncate"
            />
            <div className="flex items-center gap-3 text-xs text-[#6B7280] mt-0.5 tabular-nums font-mono">
              <span>{formatDuration(elapsedSec)}</span>
              <span aria-hidden="true">·</span>
              <span>{completedSets} série{completedSets > 1 ? 's' : ''}</span>
              <span aria-hidden="true">·</span>
              <span>{formatWeight(totalVolumeKg, unit)}</span>
            </div>
          </div>
          <button
            type="button"
            aria-label="Réduire la séance"
            onClick={onClose}
            className="w-10 h-10 rounded-xl border border-[#E5E9F0] flex items-center justify-center text-[#4B5563] hover:text-[#111827] cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Rest timer strip */}
        <div className="bg-white border-b border-[#E5E9F0] px-4 sm:px-6 py-2.5 flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-2 shrink-0">
            <Timer
              className={`w-4 h-4 ${
                restEnabled && restRemaining !== null ? 'text-[#DC3B2A]' : 'text-[#6B7280]'
              }`}
            />
            {restEnabled && restRemaining !== null ? (
              <div className="flex items-center gap-2">
                <span className="text-sm font-mono font-semibold tabular-nums text-[#DC3B2A]">
                  Repos {formatDuration(restRemaining)}
                </span>
                <button
                  type="button"
                  onClick={() => setRestRemaining(null)}
                  className="text-xs text-[#6B7280] hover:text-[#111827] underline cursor-pointer"
                >
                  Passer
                </button>
              </div>
            ) : (
              <span className="text-xs text-[#6B7280]">Repos auto</span>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={restEnabled}
              aria-label="Activer ou désactiver le repos automatique"
              onClick={() => {
                setRestEnabled((prev) => {
                  const next = !prev;
                  if (!next) setRestRemaining(null);
                  return next;
                });
              }}
              className={`h-6 px-2 rounded-full text-[11px] font-semibold tracking-wide transition-colors cursor-pointer ${
                restEnabled
                  ? 'bg-[#15803D] text-white hover:bg-[#166534]'
                  : 'bg-[#E5E7EB] text-[#6B7280] hover:bg-[#D1D5DB]'
              }`}
            >
              {restEnabled ? 'ON' : 'OFF'}
            </button>
          </div>
          <div
            className={`flex items-center gap-1 shrink-0 transition-opacity ${
              restEnabled ? 'opacity-100' : 'opacity-45'
            }`}
          >
            {REST_PRESETS.map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => {
                  setRestDuration(sec);
                  if (restEnabled) setRestRemaining(sec);
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-mono tabular-nums cursor-pointer transition-colors ${
                  restDuration === sec
                    ? 'bg-[#111827] text-white'
                    : 'bg-[#F3F4F6] text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                {sec}s
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {logs.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#E5E9F0] p-8 text-center">
              <p className="text-sm font-semibold text-[#111827]">Votre séance est prête</p>
              <p className="text-xs text-[#6B7280] mt-1">
                Ajoutez vos exercices depuis votre bibliothèque (Pectoraux, Dos, Biceps, etc.).
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowPicker(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#111827] text-white text-sm font-medium hover:bg-[#1F2937] cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Choisir un exercice
                </button>
                {templates.length > 0 && onLoadTemplate && (
                  <button
                    type="button"
                    onClick={() => setShowTemplatePicker(true)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#E5E9F0] bg-white text-[#111827] text-sm font-medium hover:border-[#111827] cursor-pointer"
                  >
                    <ListChecks className="w-4 h-4" />
                    Charger une liste
                  </button>
                )}
              </div>
            </div>
          ) : (
            logs.map((log) => {
              const ex = exerciseMap.get(log.exerciseId);
              if (!ex) return null;
              const isSelecting = selectLogId === log.id;
              const insight = getExerciseProgressionInsight(ex.id, workouts);
              return (
                <div key={log.id} className="bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-4 space-y-3">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-xl bg-[#F1F4FB] overflow-hidden shrink-0">
                      <ExerciseImage exercise={ex} compact />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-semibold text-[#111827] truncate">{ex.name}</h3>
                      <p className="text-xs text-[#6B7280] truncate">{ex.frenchName}</p>
                    </div>
                    {log.sets.length > 0 && (
                      <button
                        type="button"
                        aria-label="Sélectionner des séries"
                        onClick={() => {
                          if (isSelecting) {
                            setSelectLogId(null);
                            setSelectedSetIds([]);
                          } else {
                            setSelectLogId(log.id);
                            setSelectedSetIds([]);
                          }
                        }}
                        className={`h-8 px-2.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 border transition-colors cursor-pointer shrink-0 ${
                          isSelecting
                            ? 'border-[#111827] bg-[#111827] text-white'
                            : 'border-[#E5E9F0] bg-white text-[#4B5563] hover:text-[#111827]'
                        }`}
                      >
                        <CheckSquare className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">{isSelecting ? 'Terminer' : 'Sélectionner'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Retirer cet exercice"
                      onClick={() => removeExerciseLog(log.id)}
                      className="w-9 h-9 rounded-lg flex items-center justify-center text-[#9CA3AF] hover:text-[#DC3B2A] hover:bg-[#FEF2F2] cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {insight && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] text-[11px]">
                      <div className="text-[#4B5563] tabular-nums">
                        <span className="font-semibold text-[#111827]">
                          Objectif : {formatWeight(insight.suggestedWeightKg, unit)} × {insight.suggestedReps}
                        </span>
                        <span className="text-[#6B7280] ml-2">
                          (1RM est. {formatWeight(insight.bestEstimated1RmKg, unit)})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          applyProgressionSuggestion(log.id, insight.suggestedWeightKg, insight.suggestedReps)
                        }
                        className="px-2 py-1 rounded-lg bg-[#111827] text-white font-semibold hover:bg-[#1F2937] cursor-pointer"
                      >
                        Appliquer
                      </button>
                    </div>
                  )}

                  {isSelecting && (
                    <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          const allSelected =
                            log.sets.length > 0 && log.sets.every((s) => selectedSetIds.includes(s.id));
                          setSelectedSetIds(allSelected ? [] : log.sets.map((s) => s.id));
                        }}
                        className="font-medium text-[#111827] hover:underline cursor-pointer"
                      >
                        {log.sets.every((s) => selectedSetIds.includes(s.id))
                          ? 'Tout désélectionner'
                          : 'Tout sélectionner'}
                      </button>
                      <button
                        type="button"
                        disabled={selectedSetIds.length === 0}
                        onClick={() => removeSelectedSets(log.id)}
                        className="h-7 px-2.5 rounded-lg bg-[#DC3B2A] text-white text-[11px] font-medium inline-flex items-center gap-1 hover:bg-[#B91C1C] disabled:opacity-40 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        Effacer ({selectedSetIds.length})
                      </button>
                    </div>
                  )}

                  {/* Table header */}
                  <div className="grid grid-cols-[36px_1fr_1fr_44px_32px] gap-2 text-[11px] font-medium text-[#6B7280] px-1">
                    <span>Série</span>
                    <span>Charge ({unit})</span>
                    <span>Reps</span>
                    <span className="text-center">OK</span>
                    <span />
                  </div>

                  <div className="space-y-1.5">
                    {log.sets.map((s, idx) => {
                      const isSel = isSelecting && selectedSetIds.includes(s.id);
                      return (
                        <div
                          key={s.id}
                          className={`grid grid-cols-[36px_1fr_1fr_44px_32px] gap-2 items-center px-1 py-1 rounded-xl transition-colors ${
                            isSel ? 'bg-[#FEF2F2]' : s.completed ? 'bg-[#F0FDF4]' : ''
                          }`}
                        >
                          {isSelecting ? (
                            <button
                              type="button"
                              aria-label={isSel ? 'Désélectionner la série' : 'Sélectionner la série'}
                              onClick={() => toggleSelectSetId(s.id)}
                              className={`w-5 h-5 ml-1 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                                isSel
                                  ? 'bg-[#DC3B2A] border-[#DC3B2A] text-white'
                                  : 'bg-white border-[#CBD5E1] text-transparent'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => cycleSetType(log.id, s.id, s.type)}
                              title={`${SET_TYPE_META[s.type]?.title ?? 'Type de série'} (cliquer pour changer : Normal → Échauffement → Superset → Drop set → Échec)`}
                              className={`w-7 h-7 rounded-lg text-xs font-mono font-semibold tabular-nums flex items-center justify-center cursor-pointer transition-colors ${
                                SET_TYPE_META[s.type]?.className ?? 'text-[#4B5563]'
                              }`}
                            >
                              {SET_TYPE_META[s.type]?.badge || idx + 1}
                            </button>
                          )}
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            value={kgToUnit(s.weightKg, unit)}
                            onChange={(e) => {
                              const val = parseFloat(e.target.value);
                              updateSet(log.id, s.id, {
                                weightKg: Number.isFinite(val) ? unitToKg(val, unit) : 0,
                              });
                            }}
                            className="w-full h-10 px-2.5 rounded-lg border border-[#E5E9F0] bg-white font-mono text-sm tabular-nums text-[#111827] focus:outline-none focus:border-[#111827]"
                          />
                          <input
                            type="number"
                            min="0"
                            value={s.reps}
                            onChange={(e) => {
                              const val = parseInt(e.target.value, 10);
                              updateSet(log.id, s.id, { reps: Number.isFinite(val) ? val : 0 });
                            }}
                            className="w-full h-10 px-2.5 rounded-lg border border-[#E5E9F0] bg-white font-mono text-sm tabular-nums text-[#111827] focus:outline-none focus:border-[#111827]"
                          />
                          <button
                            type="button"
                            aria-label={s.completed ? 'Série validée' : 'Valider la série'}
                            onClick={() => updateSet(log.id, s.id, { completed: !s.completed })}
                            className={`h-10 w-11 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                              s.completed
                                ? 'bg-[#15803D] text-white'
                                : 'bg-[#F3F4F6] text-[#6B7280] hover:bg-[#E5E7EB]'
                            }`}
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            aria-label="Supprimer la série"
                            onClick={() => removeSet(log.id, s.id)}
                            className="h-8 w-8 rounded-lg flex items-center justify-center text-[#9CA3AF] hover:text-[#DC3B2A] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => addSet(log.id)}
                    className="w-full h-9 rounded-xl border border-dashed border-[#D1D5DB] text-xs font-medium text-[#4B5563] hover:text-[#111827] hover:border-[#111827] transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Ajouter une série
                  </button>
                </div>
              );
            })
          )}

          {logs.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  onClick={() => setShowPicker(true)}
                  className="flex-1 h-11 rounded-xl bg-white border border-[#E5E9F0] text-sm font-medium text-[#111827] hover:border-[#111827] transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Ajouter un exercice
                </button>
                {templates.length > 0 && onLoadTemplate && (
                  <button
                    type="button"
                    onClick={() => setShowTemplatePicker(true)}
                    className="flex-1 h-11 rounded-xl bg-white border border-[#E5E9F0] text-sm font-medium text-[#111827] hover:border-[#111827] transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <ListChecks className="w-4 h-4" />
                    Charger une liste
                  </button>
                )}
              </div>
              {onSaveAsTemplate && (
                <button
                  type="button"
                  disabled={savedAsList}
                  onClick={() => {
                    onSaveAsTemplate(sessionName.trim() || 'Ma liste d’exercices', logs);
                    setSavedAsList(true);
                    window.setTimeout(() => setSavedAsList(false), 2500);
                  }}
                  className="w-full h-9 rounded-xl text-xs font-medium text-[#6B7280] hover:text-[#111827] hover:bg-white/80 transition-colors flex items-center justify-center gap-1.5 disabled:text-[#15803D] cursor-pointer"
                >
                  {savedAsList ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Enregistrée dans « Mes listes »
                    </>
                  ) : (
                    <>
                      <ListChecks className="w-3.5 h-3.5" />
                      Enregistrer cette séance dans « Mes listes »
                    </>
                  )}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="bg-white border-t border-[#E5E9F0] px-4 sm:px-6 py-3.5 pb-safe flex items-center gap-3">
          <button
            type="button"
            onClick={onDiscardWorkout}
            className="h-12 px-4 rounded-xl border border-[#E5E9F0] text-sm font-medium text-[#DC3B2A] hover:bg-[#FEF2F2] cursor-pointer"
          >
            Abandonner
          </button>
          <button
            type="button"
            onClick={handleFinish}
            disabled={logs.length === 0}
            className="flex-1 h-12 rounded-xl bg-[#111827] text-white text-sm font-medium hover:bg-[#1F2937] disabled:opacity-50 cursor-pointer"
          >
            Terminer la séance
          </button>
        </div>

        {/* Exercise Picker overlay inside drawer */}
        {showPicker && (
          <div className="absolute inset-0 bg-white z-10 flex flex-col overflow-hidden">
            <div className="shrink-0 bg-white px-4 sm:px-6 pt-3.5 pb-3 border-b border-[#E5E9F0] space-y-3">
              <div className="flex items-center gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    autoFocus
                    value={pickerQuery}
                    onChange={(e) => setPickerQuery(e.target.value)}
                    placeholder="Rechercher un exercice…"
                    className="w-full h-10 pl-9 pr-8 rounded-xl bg-[#F7F8FA] border border-[#E5E9F0] text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:bg-white focus:border-[#111827]"
                  />
                  {pickerQuery && (
                    <button
                      type="button"
                      aria-label="Effacer la recherche"
                      onClick={() => setPickerQuery('')}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-[#9CA3AF] hover:text-[#111827] absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setShowPicker(false)}
                  className="h-10 px-3 rounded-xl text-sm font-medium text-[#4B5563] hover:text-[#111827] hover:bg-[#F7F8FA] cursor-pointer shrink-0"
                >
                  Fermer
                </button>
              </div>

              {/* Muscle group filter strip */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <button
                  type="button"
                  onClick={() => setPickerGroup('all')}
                  className={`flex flex-col items-center justify-center gap-0.5 min-w-[60px] h-[64px] px-2 rounded-xl border transition-colors shrink-0 cursor-pointer ${
                    pickerGroup === 'all'
                      ? 'border-[#111827] bg-[#111827] text-white'
                      : 'border-[#E5E9F0] bg-[#F7F8FA] text-[#4B5563] hover:border-[#C5CDD8]'
                  }`}
                >
                  <span className="text-[11px] font-semibold whitespace-nowrap">Tous</span>
                  <span className={`text-[10px] font-mono tabular-nums ${pickerGroup === 'all' ? 'text-white/75' : 'text-[#9CA3AF]'}`}>
                    {exercises.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setPickerGroup('bookmarks')}
                  className={`flex flex-col items-center justify-center gap-0.5 min-w-[62px] h-[64px] px-2 rounded-xl border transition-colors shrink-0 cursor-pointer ${
                    pickerGroup === 'bookmarks'
                      ? 'border-[#111827] bg-[#111827] text-white'
                      : 'border-[#E5E9F0] bg-[#F7F8FA] text-[#4B5563] hover:border-[#C5CDD8]'
                  }`}
                >
                  <Bookmark
                    className={`w-4 h-4 ${pickerGroup === 'bookmarks' ? 'fill-white' : ''}`}
                  />
                  <span className="text-[10px] font-medium whitespace-nowrap tabular-nums">
                    Favoris ({bookmarks.length})
                  </span>
                </button>

                {MUSCLE_GROUPS.map((mg) => {
                  const active = pickerGroup === mg.id;
                  const count = pickerGroupCounts[mg.id] || 0;
                  return (
                    <button
                      key={mg.id}
                      type="button"
                      onClick={() => setPickerGroup(mg.id)}
                      className={`flex flex-col items-center justify-center gap-0.5 min-w-[68px] h-[64px] px-1.5 rounded-xl border transition-all shrink-0 cursor-pointer ${
                        active
                          ? 'border-[#111827] bg-white shadow-xs text-[#111827]'
                          : 'border-transparent bg-[#F7F8FA] hover:bg-[#EDF0F5] text-[#6B7280]'
                      }`}
                    >
                      <MuscleIcon
                        group={mg.id}
                        size={30}
                        className={active ? 'opacity-100' : 'opacity-65'}
                      />
                      <span className="text-[10px] font-medium whitespace-nowrap leading-none">
                        {mg.shortLabel}
                        <span className="text-[#9CA3AF] ml-0.5 tabular-nums">{count}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between text-[11px] text-[#6B7280]">
                <span className="tabular-nums">
                  {pickerResults.length} exercice{pickerResults.length > 1 ? 's' : ''}
                  {pickerGroup !== 'all' && pickerGroup !== 'bookmarks'
                    ? ` · ${MUSCLE_GROUPS.find((m) => m.id === pickerGroup)?.label || pickerGroup}`
                    : pickerGroup === 'bookmarks'
                    ? ' · Favoris'
                    : ''}
                </span>
                {(pickerQuery || pickerGroup !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setPickerQuery('');
                      setPickerGroup('all');
                    }}
                    className="font-medium text-[#DC3B2A] hover:underline cursor-pointer"
                  >
                    Réinitialiser
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#F1F4F8]">
              {pickerResults.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <p className="text-sm font-medium text-[#111827]">Aucun exercice trouvé</p>
                  <p className="text-xs text-[#6B7280]">
                    Essayez un autre mot-clé ou changez de groupe musculaire.
                  </p>
                </div>
              ) : (
                pickerResults.map((ex) => {
                  const mg =
                    MUSCLE_GROUPS.find((m) => m.id === ex.muscleGroup)?.label || ex.muscleGroup;
                  const alreadyAdded = addedExerciseIds.has(ex.id);
                  return (
                    <button
                      key={ex.id}
                      type="button"
                      onClick={() => addExercise(ex)}
                      className="w-full px-4 sm:px-6 py-3 flex items-center gap-3 hover:bg-[#F7F8FA] text-left cursor-pointer"
                    >
                      <div className="w-12 h-12 rounded-xl bg-[#F1F4FB] overflow-hidden shrink-0">
                        <ExerciseImage exercise={ex} compact />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-[#111827] truncate">{ex.name}</p>
                        <p className="text-xs text-[#6B7280] truncate">
                          {mg} · {ex.equipment}
                          {alreadyAdded ? ' · Déjà dans la séance' : ''}
                        </p>
                      </div>
                      <span
                        className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
                          alreadyAdded
                            ? 'border-[#15803D]/30 bg-[#F0FDF4] text-[#15803D]'
                            : 'border-[#DCE2EA] bg-white text-[#4B5563]'
                        }`}
                      >
                        {alreadyAdded ? (
                          <Check className="w-4 h-4" />
                        ) : (
                          <Plus className="w-4 h-4" />
                        )}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Saved lists picker overlay inside drawer */}
        {showTemplatePicker && onLoadTemplate && (
          <div className="absolute inset-0 bg-white z-10 flex flex-col">
            <div className="px-4 sm:px-6 py-3.5 border-b border-[#E5E9F0] flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#111827]">Charger une liste</h3>
                <p className="text-xs text-[#6B7280]">
                  Les exercices non présents seront ajoutés à votre séance.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTemplatePicker(false)}
                className="text-sm font-medium text-[#4B5563] hover:text-[#111827] px-2 cursor-pointer"
              >
                Fermer
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-[#F1F4F8]">
              {templates.map((tpl) => {
                const totalSets = tpl.exercises.reduce((acc, ex) => acc + ex.targetSets, 0);
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      onLoadTemplate(tpl);
                      setShowTemplatePicker(false);
                    }}
                    className="w-full px-4 sm:px-6 py-3.5 flex items-center gap-3 hover:bg-[#F7F8FA] text-left cursor-pointer"
                  >
                    <div className="w-10 h-10 rounded-xl bg-[#F1F4FB] text-[#111827] flex items-center justify-center shrink-0">
                      <ListChecks className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-[#111827] truncate">{tpl.name}</p>
                      <p className="text-xs text-[#6B7280] tabular-nums">
                        {tpl.exercises.length} exercice{tpl.exercises.length > 1 ? 's' : ''} · {totalSets} série{totalSets > 1 ? 's' : ''}
                      </p>
                    </div>
                    <Plus className="w-4 h-4 text-[#4B5563] shrink-0" />
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
