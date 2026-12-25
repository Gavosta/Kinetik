import { useState } from 'react';
import { Check, Dumbbell, ListChecks, Plus, X } from 'lucide-react';
import { MUSCLE_GROUPS } from '../data/exercises';
import type { Exercise, MuscleGroup, WorkoutTemplate } from '../types';
import { ExerciseImage } from './ExerciseImage';

interface AddExerciseTargetModalProps {
  exercise: Exercise | null;
  templates: WorkoutTemplate[];
  onClose: () => void;
  onAddToActiveWorkout: (exercise: Exercise) => void;
  onToggleInTemplate: (template: WorkoutTemplate, exerciseId: string) => void;
  onCreateTemplateWithExercise: (name: string, exerciseId: string) => void;
}

export function AddExerciseTargetModal({
  exercise,
  templates,
  onClose,
  onAddToActiveWorkout,
  onToggleInTemplate,
  onCreateTemplateWithExercise,
}: AddExerciseTargetModalProps) {
  const [newListName, setNewListName] = useState('');

  if (!exercise) return null;

  const muscleLabel = (id: MuscleGroup) =>
    MUSCLE_GROUPS.find((m) => m.id === id)?.label || id;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newListName.trim();
    if (!trimmed) return;
    onCreateTemplateWithExercise(trimmed, exercise.id);
    setNewListName('');
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden"
      >
        <div className="w-10 h-1 bg-[#D1D5DB] rounded-full mx-auto mt-2.5 sm:hidden shrink-0" />

        {/* Exercise preview header */}
        <div className="px-5 pt-4 pb-3 border-b border-[#E5E9F0] flex items-center gap-3 shrink-0">
          <div className="w-12 h-12 rounded-xl bg-[#F1F4FB] overflow-hidden shrink-0">
            <ExerciseImage exercise={exercise} compact />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-[#111827] truncate">{exercise.name}</h2>
            <p className="text-xs text-[#6B7280] truncate">
              {muscleLabel(exercise.muscleGroup)} · {exercise.equipment}
            </p>
          </div>
          <button
            type="button"
            aria-label="Fermer"
            onClick={onClose}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#6B7280] hover:bg-[#F7F8FA] cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Option 1: Active workout */}
          <button
            type="button"
            onClick={() => {
              onAddToActiveWorkout(exercise);
              onClose();
            }}
            className="w-full h-12 px-4 rounded-xl bg-[#111827] text-white text-sm font-medium hover:bg-[#1F2937] transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <Dumbbell className="w-4 h-4" />
            Ajouter à la séance active
          </button>

          {/* Option 2: User-created lists */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5">
                <ListChecks className="w-4 h-4 text-[#6B7280]" />
                Ajouter à une de mes listes
              </h3>
              {templates.length > 0 && (
                <span className="text-[11px] text-[#6B7280] tabular-nums">
                  {templates.length} liste{templates.length > 1 ? 's' : ''}
                </span>
              )}
            </div>

            {templates.length === 0 ? (
              <p className="text-xs text-[#6B7280] bg-[#F7F8FA] rounded-xl px-3.5 py-3">
                Vous n’avez pas encore de liste. Créez-en une ci-dessous pour y enregistrer cet exercice.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {templates.map((tpl) => {
                  const included = tpl.exercises.some(
                    (item) => item.exerciseId === exercise.id
                  );
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => onToggleInTemplate(tpl, exercise.id)}
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                        included
                          ? 'border-[#15803D]/30 bg-[#F0FDF4]'
                          : 'border-[#E5E9F0] bg-white hover:border-[#111827]'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#111827] truncate">
                          {tpl.name}
                        </p>
                        <p className="text-[11px] text-[#6B7280] tabular-nums">
                          {tpl.exercises.length} exercice{tpl.exercises.length > 1 ? 's' : ''}
                          {included ? ' · Ajouté' : ''}
                        </p>
                      </div>
                      <span
                        className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                          included
                            ? 'bg-[#15803D] text-white'
                            : 'border border-[#DCE2EA] bg-white text-[#6B7280]'
                        }`}
                      >
                        {included ? (
                          <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Quick create new list */}
            <form onSubmit={handleCreate} className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                placeholder="Nouvelle liste (ex. Push, Dos…)…"
                className="flex-1 h-10 px-3 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] text-xs focus:outline-none focus:bg-white focus:border-[#111827]"
              />
              <button
                type="submit"
                disabled={!newListName.trim()}
                className="h-10 px-3.5 rounded-xl bg-[#DC3B2A] text-white text-xs font-medium hover:bg-[#B91C1C] disabled:opacity-40 cursor-pointer shrink-0 inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                Créer
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
