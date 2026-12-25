import { useMemo } from 'react';
import { ArrowRight, Dumbbell, ListChecks, Play, Plus, X } from 'lucide-react';
import type { Exercise, WorkoutTemplate } from '../types';

interface StartWorkoutModalProps {
  isOpen: boolean;
  templates: WorkoutTemplate[];
  exercises: Exercise[];
  onClose: () => void;
  onStartEmpty: () => void;
  onStartTemplate: (template: WorkoutTemplate) => void;
  onManageLists: () => void;
}

export function StartWorkoutModal({
  isOpen,
  templates,
  exercises,
  onClose,
  onStartEmpty,
  onStartTemplate,
  onManageLists,
}: StartWorkoutModalProps) {
  const exerciseMap = useMemo(() => new Map(exercises.map((e) => [e.id, e])), [exercises]);

  const sortedTemplates = useMemo(
    () => [...templates].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [templates]
  );

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden"
      >
        <div className="w-10 h-1 bg-[#D1D5DB] rounded-full mx-auto mt-2.5 sm:hidden" />

        <div className="px-5 sm:px-6 pt-4 pb-3 border-b border-[#E5E9F0] flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#111827]">Démarrer une séance</h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Choisissez une de vos listes d’exercices ou commencez une séance libre.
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

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3">
          {sortedTemplates.map((tpl) => {
            const totalSets = tpl.exercises.reduce((acc, ex) => acc + ex.targetSets, 0);
            const previewNames = tpl.exercises
              .slice(0, 3)
              .map((item) => exerciseMap.get(item.exerciseId)?.name)
              .filter(Boolean) as string[];
            const extraCount = Math.max(0, tpl.exercises.length - previewNames.length);

            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => onStartTemplate(tpl)}
                className="w-full text-left rounded-2xl border border-[#E5E9F0] bg-white hover:border-[#111827] hover:shadow-[0_4px_12px_rgba(17,24,39,0.06)] p-4 transition-all flex items-center gap-3.5 cursor-pointer group"
              >
                <div className="w-11 h-11 rounded-xl bg-[#F1F4FB] text-[#111827] group-hover:bg-[#111827] group-hover:text-white transition-colors flex items-center justify-center shrink-0">
                  <ListChecks className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#111827] truncate">
                      {tpl.name}
                    </h3>
                    <span className="text-[11px] font-mono text-[#6B7280] tabular-nums shrink-0">
                      {tpl.exercises.length} ex. · {totalSets} sér.
                    </span>
                  </div>
                  {previewNames.length > 0 ? (
                    <p className="text-xs text-[#6B7280] mt-1 truncate">
                      {previewNames.join(' · ')}
                      {extraCount > 0 ? ` +${extraCount}` : ''}
                    </p>
                  ) : (
                    <p className="text-xs text-[#9CA3AF] mt-1">Aucun exercice dans cette liste</p>
                  )}
                </div>
                <Play className="w-4 h-4 text-[#DC3B2A] shrink-0 fill-current" />
              </button>
            );
          })}

          <div className="pt-2 border-t border-[#F1F4F8] space-y-2.5">
            <button
              type="button"
              onClick={onStartEmpty}
              className="w-full h-12 px-4 rounded-xl border border-dashed border-[#CBD5E1] text-sm font-medium text-[#111827] hover:border-[#111827] hover:bg-[#F7F8FA] transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Séance vide (libre)
            </button>

            <button
              type="button"
              onClick={onManageLists}
              className="w-full py-2 text-xs font-medium text-[#6B7280] hover:text-[#111827] inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <Dumbbell className="w-3.5 h-3.5" />
              Gérer mes listes dans Exercices
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
