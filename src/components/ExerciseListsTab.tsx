import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Check,
  Copy,
  ListChecks,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { MUSCLE_GROUPS } from '../data/exercises';
import type {
  Exercise,
  MuscleGroup,
  WorkoutTemplate,
  WorkoutTemplateExercise,
} from '../types';
import { generateId, kgToUnit, unitToKg } from '../lib/utils';
import { ExerciseImage } from './ExerciseImage';
import { MuscleIcon } from './MuscleIcon';

interface ExerciseListsTabProps {
  templates: WorkoutTemplate[];
  exercises: Exercise[];
  bookmarks: string[];
  unit: 'kg' | 'lbs';
  onCreateTemplate: (template: WorkoutTemplate) => void;
  onUpdateTemplate: (template: WorkoutTemplate) => void;
  onDeleteTemplate: (templateId: string) => void;
  onStartFromTemplate: (template: WorkoutTemplate) => void;
}

type PickerGroup = MuscleGroup | 'all' | 'bookmarks';

export function ExerciseListsTab({
  templates,
  exercises,
  bookmarks,
  unit,
  onCreateTemplate,
  onUpdateTemplate,
  onDeleteTemplate,
  onStartFromTemplate,
}: ExerciseListsTabProps) {
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(
    () => templates[0]?.id ?? null
  );
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<WorkoutTemplate | null>(null);
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [pickerOpenForId, setPickerOpenForId] = useState<string | null>(null);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerGroup, setPickerGroup] = useState<PickerGroup>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const exerciseMap = useMemo(() => new Map(exercises.map((e) => [e.id, e])), [exercises]);
  const muscleLabel = (id: MuscleGroup) =>
    MUSCLE_GROUPS.find((m) => m.id === id)?.label || id;

  const activeTemplateId = useMemo(() => {
    if (selectedTemplateId && templates.some((t) => t.id === selectedTemplateId)) {
      return selectedTemplateId;
    }
    return templates[0]?.id ?? null;
  }, [selectedTemplateId, templates]);

  const pickerTemplate = useMemo(
    () => templates.find((t) => t.id === pickerOpenForId) ?? null,
    [templates, pickerOpenForId]
  );

  const pickerExerciseIds = useMemo(
    () => new Set(pickerTemplate?.exercises.map((e) => e.exerciseId) ?? []),
    [pickerTemplate]
  );

  const pickerGroupCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const ex of exercises) {
      map[ex.muscleGroup] = (map[ex.muscleGroup] || 0) + 1;
    }
    return map;
  }, [exercises]);

  const filteredPickerExercises = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    return exercises.filter((ex) => {
      if (pickerGroup === 'bookmarks' && !bookmarks.includes(ex.id)) return false;
      if (pickerGroup !== 'all' && pickerGroup !== 'bookmarks' && ex.muscleGroup !== pickerGroup) {
        return false;
      }
      if (q) {
        const hay = `${ex.name} ${ex.frenchName} ${ex.equipment} ${ex.muscleGroup}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [exercises, bookmarks, pickerGroup, pickerQuery]);

  const openCreateModal = () => {
    setEditingTemplate(null);
    setFormName('');
    setFormDescription('');
    setFormError(null);
    setShowFormModal(true);
  };

  const openEditModal = (tpl: WorkoutTemplate) => {
    setEditingTemplate(tpl);
    setFormName(tpl.name);
    setFormDescription(tpl.description || '');
    setFormError(null);
    setShowFormModal(true);
  };

  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = formName.trim();
    if (!trimmed) {
      setFormError('Donnez un nom à votre liste (ex. Push, Pectoraux / Triceps…).');
      return;
    }
    const now = new Date().toISOString();
    if (editingTemplate) {
      onUpdateTemplate({
        ...editingTemplate,
        name: trimmed,
        description: formDescription.trim() || undefined,
        updatedAt: now,
      });
    } else {
      const created: WorkoutTemplate = {
        id: generateId('tpl'),
        name: trimmed,
        description: formDescription.trim() || undefined,
        exercises: [],
        createdAt: now,
        updatedAt: now,
      };
      onCreateTemplate(created);
      setSelectedTemplateId(created.id);
      setPickerOpenForId(created.id);
    }
    setShowFormModal(false);
  };

  const handleDuplicate = (tpl: WorkoutTemplate) => {
    const now = new Date().toISOString();
    const copy: WorkoutTemplate = {
      ...tpl,
      id: generateId('tpl'),
      name: `${tpl.name} (copie)`,
      exercises: tpl.exercises.map((item) => ({ ...item })),
      createdAt: now,
      updatedAt: now,
    };
    onCreateTemplate(copy);
    setSelectedTemplateId(copy.id);
  };

  const toggleExerciseInTemplate = (tpl: WorkoutTemplate, exerciseId: string) => {
    const exists = tpl.exercises.some((item) => item.exerciseId === exerciseId);
    const nextExercises = exists
      ? tpl.exercises.filter((item) => item.exerciseId !== exerciseId)
      : [
          ...tpl.exercises,
          {
            exerciseId,
            targetSets: 3,
            targetReps: 10,
            defaultWeightKg: 20,
          },
        ];
    onUpdateTemplate({
      ...tpl,
      exercises: nextExercises,
      updatedAt: new Date().toISOString(),
    });
  };

  const updateTemplateExercise = (
    tpl: WorkoutTemplate,
    exerciseId: string,
    patch: Partial<WorkoutTemplateExercise>
  ) => {
    onUpdateTemplate({
      ...tpl,
      exercises: tpl.exercises.map((item) =>
        item.exerciseId === exerciseId ? { ...item, ...patch } : item
      ),
      updatedAt: new Date().toISOString(),
    });
  };

  const moveExercise = (tpl: WorkoutTemplate, index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= tpl.exercises.length) return;
    const next = [...tpl.exercises];
    [next[index], next[target]] = [next[target], next[index]];
    onUpdateTemplate({
      ...tpl,
      exercises: next,
      updatedAt: new Date().toISOString(),
    });
  };

  const removeExercise = (tpl: WorkoutTemplate, exerciseId: string) => {
    onUpdateTemplate({
      ...tpl,
      exercises: tpl.exercises.filter((item) => item.exerciseId !== exerciseId),
      updatedAt: new Date().toISOString(),
    });
  };

  const activeTemplate = templates.find((t) => t.id === activeTemplateId) ?? null;

  return (
    <div className="space-y-5">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#111827]">Mes listes d’exercices</h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Préparez vos programmes une seule fois, puis sélectionnez-les en un clic au démarrage d’une séance.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="h-10 px-4 rounded-xl bg-[#111827] text-white text-sm font-medium hover:bg-[#1F2937] transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Nouvelle liste
        </button>
      </div>

      {templates.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-10 text-center">
          <div className="w-12 h-12 rounded-2xl bg-[#F1F4FB] text-[#111827] flex items-center justify-center mx-auto mb-3">
            <ListChecks className="w-6 h-6" />
          </div>
          <p className="text-base font-semibold text-[#111827]">
            Aucune liste enregistrée pour le moment
          </p>
          <p className="text-xs text-[#6B7280] mt-1.5 max-w-md mx-auto leading-relaxed">
            Créez vos routines habituelles (ex. Push, Pull, Jambes, Full Body) avec vos exercices, séries, répétitions et charges par défaut.
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-5 h-11 px-5 rounded-xl bg-[#111827] text-white text-sm font-medium hover:bg-[#1F2937] transition-colors inline-flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Créer ma première liste
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Sidebar list selector */}
          <div className="lg:col-span-4 space-y-2.5">
            {templates.map((tpl) => {
              const isSelected = tpl.id === activeTemplateId;
              const totalSets = tpl.exercises.reduce((acc, ex) => acc + ex.targetSets, 0);
              return (
                <div
                  key={tpl.id}
                  onClick={() => {
                    setSelectedTemplateId(tpl.id);
                    setConfirmDeleteId(null);
                  }}
                  className={`rounded-2xl border p-4 transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-white border-[#111827] shadow-[0_4px_12px_rgba(17,24,39,0.06)]'
                      : 'bg-white border-[#E5E9F0] hover:border-[#C5CDD8]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-[#111827] truncate">
                        {tpl.name}
                      </h3>
                      {tpl.description && (
                        <p className="text-xs text-[#6B7280] mt-0.5 line-clamp-1">
                          {tpl.description}
                        </p>
                      )}
                    </div>
                    {isSelected && (
                      <span className="w-2 h-2 rounded-full bg-[#DC3B2A] shrink-0 mt-1.5" />
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-3 pt-2.5 border-t border-[#F1F4F8]">
                    <span className="text-xs text-[#6B7280] tabular-nums">
                      {tpl.exercises.length} exercice{tpl.exercises.length > 1 ? 's' : ''}
                      <span aria-hidden="true"> · </span>
                      {totalSets} série{totalSets > 1 ? 's' : ''}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onStartFromTemplate(tpl);
                      }}
                      className="h-8 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      Séance
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Active template detail editor */}
          {activeTemplate && (
            <section className="lg:col-span-8 bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-4 sm:p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-xl font-bold text-[#111827] break-words">
                    {activeTemplate.name}
                  </h3>
                  {activeTemplate.description && (
                    <p className="text-sm text-[#6B7280] mt-1">{activeTemplate.description}</p>
                  )}
                  <p className="text-xs text-[#6B7280] mt-1.5 tabular-nums">
                    {activeTemplate.exercises.length} exercice
                    {activeTemplate.exercises.length > 1 ? 's' : ''}
                    <span aria-hidden="true"> · </span>
                    {activeTemplate.exercises.reduce((acc, ex) => acc + ex.targetSets, 0)} série
                    {activeTemplate.exercises.reduce((acc, ex) => acc + ex.targetSets, 0) > 1
                      ? 's'
                      : ''}{' '}
                    au total
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() => openEditModal(activeTemplate)}
                    aria-label="Modifier la liste"
                    title="Modifier le nom"
                    className="h-9 w-9 rounded-xl border border-[#E5E9F0] text-[#4B5563] hover:text-[#111827] hover:bg-[#F7F8FA] flex items-center justify-center cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDuplicate(activeTemplate)}
                    aria-label="Dupliquer la liste"
                    title="Dupliquer"
                    className="h-9 w-9 rounded-xl border border-[#E5E9F0] text-[#4B5563] hover:text-[#111827] hover:bg-[#F7F8FA] flex items-center justify-center cursor-pointer"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                  {confirmDeleteId === activeTemplate.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteTemplate(activeTemplate.id);
                          setConfirmDeleteId(null);
                        }}
                        className="h-9 px-3 rounded-xl bg-[#DC3B2A] text-white text-xs font-medium hover:bg-[#B91C1C] cursor-pointer"
                      >
                        Supprimer
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="h-9 px-2.5 rounded-xl border border-[#E5E9F0] text-xs text-[#374151] hover:bg-[#F7F8FA] cursor-pointer"
                      >
                        Annuler
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(activeTemplate.id)}
                      aria-label="Supprimer la liste"
                      title="Supprimer"
                      className="h-9 w-9 rounded-xl border border-[#E5E9F0] text-[#DC3B2A] hover:bg-[#FEF2F2] flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Primary actions for active template */}
              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => onStartFromTemplate(activeTemplate)}
                  className="flex-1 h-11 px-4 rounded-xl bg-[#111827] text-white text-sm font-medium hover:bg-[#1F2937] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Lancer cette séance
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPickerGroup('all');
                    setPickerQuery('');
                    setPickerOpenForId(activeTemplate.id);
                  }}
                  className="flex-1 h-11 px-4 rounded-xl border border-[#E5E9F0] bg-white text-[#111827] text-sm font-medium hover:bg-[#F7F8FA] hover:border-[#C5CDD8] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Ajouter des exercices
                </button>
              </div>

              {/* Exercises inside this list */}
              {activeTemplate.exercises.length === 0 ? (
                <div className="rounded-xl bg-[#F7F8FA] border border-dashed border-[#D1D5DB] p-8 text-center">
                  <p className="text-sm font-medium text-[#111827]">
                    Cette liste est encore vide
                  </p>
                  <p className="text-xs text-[#6B7280] mt-1">
                    Ajoutez les exercices que vous faites habituellement pour ce programme.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setPickerGroup('all');
                      setPickerQuery('');
                      setPickerOpenForId(activeTemplate.id);
                    }}
                    className="mt-4 h-9 px-4 rounded-xl bg-white border border-[#E5E9F0] text-xs font-medium text-[#111827] hover:border-[#111827] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Choisir des exercices
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-[#F1F4F8] border border-[#E5E9F0] rounded-2xl overflow-hidden">
                  {activeTemplate.exercises.map((item, idx) => {
                    const ex = exerciseMap.get(item.exerciseId);
                    if (!ex) {
                      return (
                        <div
                          key={`${item.exerciseId}-${idx}`}
                          className="p-3.5 flex items-center justify-between gap-3 bg-[#FAFAFA]"
                        >
                          <p className="text-xs text-[#6B7280]">
                            Exercice introuvable (supprimé du catalogue)
                          </p>
                          <button
                            type="button"
                            onClick={() => removeExercise(activeTemplate, item.exerciseId)}
                            className="h-8 w-8 rounded-lg flex items-center justify-center text-[#DC3B2A] hover:bg-[#FEF2F2] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    }
                    return (
                      <div key={item.exerciseId} className="p-3.5 sm:p-4 space-y-3 bg-white">
                        <div className="flex items-center gap-3">
                          <span className="w-6 text-xs font-mono font-semibold text-[#9CA3AF] tabular-nums text-center shrink-0">
                            {idx + 1}
                          </span>
                          <div className="w-12 h-12 rounded-xl bg-[#F1F4FB] overflow-hidden shrink-0">
                            <ExerciseImage exercise={ex} compact />
                          </div>
                          <div className="min-w-0 flex-1">
                            <h4 className="text-sm font-semibold text-[#111827] truncate">
                              {ex.name}
                            </h4>
                            <p className="text-xs text-[#6B7280] truncate">
                              {muscleLabel(ex.muscleGroup)}
                              <span aria-hidden="true"> · </span>
                              {ex.equipment}
                            </p>
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              aria-label="Monter"
                              disabled={idx === 0}
                              onClick={() => moveExercise(activeTemplate, idx, -1)}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#6B7280] hover:bg-[#F7F8FA] hover:text-[#111827] disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              aria-label="Descendre"
                              disabled={idx === activeTemplate.exercises.length - 1}
                              onClick={() => moveExercise(activeTemplate, idx, 1)}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#6B7280] hover:bg-[#F7F8FA] hover:text-[#111827] disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Retirer ${ex.name}`}
                              onClick={() => removeExercise(activeTemplate, item.exerciseId)}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#9CA3AF] hover:text-[#DC3B2A] hover:bg-[#FEF2F2] cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {/* Default target sets / reps / weight */}
                        <div className="grid grid-cols-3 gap-2.5 pl-0 sm:pl-9">
                          <label className="block">
                            <span className="text-[11px] font-medium text-[#6B7280]">Séries</span>
                            <input
                              type="number"
                              min={1}
                              max={20}
                              value={item.targetSets}
                              onChange={(e) => {
                                const val = parseInt(e.target.value, 10);
                                updateTemplateExercise(activeTemplate, item.exerciseId, {
                                  targetSets: Number.isFinite(val)
                                    ? Math.min(20, Math.max(1, val))
                                    : 1,
                                });
                              }}
                              className="mt-1 w-full h-9 px-2.5 rounded-lg border border-[#E5E9F0] bg-[#F7F8FA] font-mono text-sm tabular-nums text-[#111827] focus:outline-none focus:bg-white focus:border-[#111827]"
                            />
                          </label>
                          <label className="block">
                            <span className="text-[11px] font-medium text-[#6B7280]">Reps</span>
                            <input
                              type="number"
                              min={1}
                              max={200}
                              value={item.targetReps}
                              onChange={(e) => {
                                const val = parseInt(e.target.value, 10);
                                updateTemplateExercise(activeTemplate, item.exerciseId, {
                                  targetReps: Number.isFinite(val)
                                    ? Math.min(200, Math.max(1, val))
                                    : 1,
                                });
                              }}
                              className="mt-1 w-full h-9 px-2.5 rounded-lg border border-[#E5E9F0] bg-[#F7F8FA] font-mono text-sm tabular-nums text-[#111827] focus:outline-none focus:bg-white focus:border-[#111827]"
                            />
                          </label>
                          <label className="block">
                            <span className="text-[11px] font-medium text-[#6B7280]">
                              Charge ({unit})
                            </span>
                            <input
                              type="number"
                              step="0.5"
                              min={0}
                              value={kgToUnit(item.defaultWeightKg, unit)}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value);
                                updateTemplateExercise(activeTemplate, item.exerciseId, {
                                  defaultWeightKg: Number.isFinite(val)
                                    ? Math.max(0, unitToKg(val, unit))
                                    : 0,
                                });
                              }}
                              className="mt-1 w-full h-9 px-2.5 rounded-lg border border-[#E5E9F0] bg-[#F7F8FA] font-mono text-sm tabular-nums text-[#111827] focus:outline-none focus:bg-white focus:border-[#111827]"
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Create / Edit list modal */}
      {showFormModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowFormModal(false)}
        >
          <form
            onSubmit={handleSaveForm}
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl shadow-xl p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#111827]">
                {editingTemplate ? 'Modifier la liste' : 'Nouvelle liste d’exercices'}
              </h3>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setShowFormModal(false)}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-[#6B7280] hover:bg-[#F7F8FA] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Nom de la liste
              </label>
              <input
                type="text"
                autoFocus
                value={formName}
                onChange={(e) => {
                  setFormName(e.target.value);
                  setFormError(null);
                }}
                placeholder="ex. Pectoraux / Triceps, Push, Full Body…"
                className="w-full h-11 px-3 rounded-xl border border-[#E5E9F0] text-sm focus:outline-none focus:border-[#111827]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Description (optionnel)
              </label>
              <input
                type="text"
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder="ex. Séance du lundi et jeudi"
                className="w-full h-11 px-3 rounded-xl border border-[#E5E9F0] text-sm focus:outline-none focus:border-[#111827]"
              />
            </div>

            {formError && <p className="text-xs text-[#DC3B2A]">{formError}</p>}

            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="flex-1 h-11 rounded-xl border border-[#E5E9F0] text-sm font-medium text-[#374151] hover:bg-[#F7F8FA] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="flex-1 h-11 rounded-xl bg-[#111827] text-white text-sm font-medium hover:bg-[#1F2937] cursor-pointer"
              >
                {editingTemplate ? 'Enregistrer' : 'Créer et ajouter'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Multi-select Exercise Picker modal */}
      {pickerTemplate && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPickerOpenForId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl max-h-[88vh] flex flex-col shadow-xl overflow-hidden"
          >
            <div className="shrink-0 bg-white px-4 sm:px-6 py-4 border-b border-[#E5E9F0] space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-[#111827] truncate">
                    Ajouter à « {pickerTemplate.name} »
                  </h3>
                  <p className="text-xs text-[#6B7280] tabular-nums">
                    {pickerTemplate.exercises.length} exercice
                    {pickerTemplate.exercises.length > 1 ? 's' : ''} sélectionné
                    {pickerTemplate.exercises.length > 1 ? 's' : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPickerOpenForId(null)}
                  className="h-9 px-3.5 rounded-xl bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] cursor-pointer shrink-0"
                >
                  Terminer
                </button>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  autoFocus
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder="Rechercher un exercice…"
                  className="w-full h-10 pl-10 pr-8 rounded-xl bg-[#F7F8FA] border border-[#E5E9F0] text-sm focus:outline-none focus:bg-white focus:border-[#111827]"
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
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#F1F4F8]">
              {filteredPickerExercises.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#6B7280]">
                  Aucun exercice trouvé pour ce filtre.
                </div>
              ) : (
                filteredPickerExercises.slice(0, 120).map((ex) => {
                  const selected = pickerExerciseIds.has(ex.id);
                  return (
                    <button
                      key={ex.id}
                      type="button"
                      onClick={() => toggleExerciseInTemplate(pickerTemplate, ex.id)}
                      className={`w-full px-4 sm:px-6 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                        selected ? 'bg-[#F0FDF4]' : 'hover:bg-[#F7F8FA]'
                      }`}
                    >
                      <div className="w-11 h-11 rounded-xl bg-[#F1F4FB] overflow-hidden shrink-0">
                        <ExerciseImage exercise={ex} compact />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-[#111827] truncate">{ex.name}</p>
                        <p className="text-xs text-[#6B7280] truncate">
                          {muscleLabel(ex.muscleGroup)} · {ex.equipment}
                        </p>
                      </div>
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                          selected
                            ? 'bg-[#15803D] text-white'
                            : 'border border-[#DCE2EA] bg-white text-[#6B7280]'
                        }`}
                      >
                        {selected ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
