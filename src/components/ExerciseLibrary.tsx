import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Camera,
  Check,
  CheckSquare,
  Dumbbell,
  HelpCircle,
  ListChecks,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { MUSCLE_GROUPS } from '../data/exercises';
import type {
  EquipmentType,
  Exercise,
  MuscleGroup,
  WorkoutSession,
  WorkoutTemplate,
} from '../types';
import { compressImageFile, saveImageToDb } from '../lib/photoDb';
import { calcEpley1RM, formatDateShort, formatWeight, generateId } from '../lib/utils';
import { AddExerciseTargetModal } from './AddExerciseTargetModal';
import { ExerciseImage } from './ExerciseImage';
import { ExerciseListsTab } from './ExerciseListsTab';
import { MuscleIcon } from './MuscleIcon';

interface ExerciseLibraryProps {
  exercises: Exercise[];
  bookmarks: string[];
  workouts: WorkoutSession[];
  templates: WorkoutTemplate[];
  initialSubTab?: 'catalog' | 'lists';
  onChangeSubTab?: (tab: 'catalog' | 'lists') => void;
  unit: 'kg' | 'lbs';
  onToggleBookmark: (id: string) => void;
  onAddExercise: (exercise: Exercise) => void;
  onUpdateExerciseImage: (exerciseId: string, imageRef: string) => void;
  onDeleteExercise: (exerciseId: string) => void;
  onAddToActiveWorkout: (exercise: Exercise) => void;
  onDeleteWorkoutSets: (targets: Array<{ workoutId: string; logId: string; setId: string }>) => void;
  onCreateTemplate: (template: WorkoutTemplate) => void;
  onUpdateTemplate: (template: WorkoutTemplate) => void;
  onDeleteTemplate: (templateId: string) => void;
  onStartFromTemplate: (template: WorkoutTemplate) => void;
}

const EQUIPMENT_OPTIONS: EquipmentType[] = [
  'Machine Smith',
  'Barre',
  'Haltères',
  'Machine guidée',
  'Poulie',
  'Élastique',
  'Poids du corps',
  'Cardio',
];

type GroupFilter = MuscleGroup | 'all' | 'bookmarks';

const VISIBLE_BATCH = 48;

export function ExerciseLibrary({
  exercises,
  bookmarks,
  workouts,
  templates,
  initialSubTab = 'catalog',
  onChangeSubTab,
  unit,
  onToggleBookmark,
  onAddExercise,
  onUpdateExerciseImage,
  onDeleteExercise,
  onAddToActiveWorkout,
  onDeleteWorkoutSets,
  onCreateTemplate,
  onUpdateTemplate,
  onDeleteTemplate,
  onStartFromTemplate,
}: ExerciseLibraryProps) {
  const [subTab, setSubTab] = useState<'catalog' | 'lists'>(initialSubTab);
  const [quickListName, setQuickListName] = useState('');
  const [showListChooser, setShowListChooser] = useState(false);
  const [targetModalExercise, setTargetModalExercise] = useState<Exercise | null>(null);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const switchSubTab = (tab: 'catalog' | 'lists') => {
    setSubTab(tab);
    onChangeSubTab?.(tab);
  };

  const [groupFilter, setGroupFilter] = useState<GroupFilter>('pectoraux');
  const [searchQuery, setSearchQuery] = useState('');
  const [equipmentFilter, setEquipmentFilter] = useState<EquipmentType | 'all'>('all');
  const [selectedExercise, setSelectedExercise] = useState<Exercise | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [justAddedId, setJustAddedId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(VISIBLE_BATCH);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const [selectSetsMode, setSelectSetsMode] = useState(false);
  const [selectedSetKeys, setSelectedSetKeys] = useState<string[]>([]);
  const [confirmDeleteSets, setConfirmDeleteSets] = useState(false);

  // Add exercise modal state
  const [newName, setNewName] = useState('');
  const [newFrenchName, setNewFrenchName] = useState('');
  const [newGroup, setNewGroup] = useState<MuscleGroup>('pectoraux');
  const [newEquipment, setNewEquipment] = useState<EquipmentType>('Haltères');
  const [newNotes, setNewNotes] = useState('');
  const [newImagePreview, setNewImagePreview] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [savingNew, setSavingNew] = useState(false);
  const addFileRef = useRef<HTMLInputElement>(null);
  const replaceFileRef = useRef<HTMLInputElement>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return exercises.filter((ex) => {
      if (groupFilter === 'bookmarks' && !bookmarks.includes(ex.id)) return false;
      if (groupFilter !== 'all' && groupFilter !== 'bookmarks' && ex.muscleGroup !== groupFilter) {
        return false;
      }
      if (equipmentFilter !== 'all' && ex.equipment !== equipmentFilter) return false;
      if (q) {
        const hay = `${ex.name} ${ex.frenchName} ${ex.equipment} ${ex.muscleGroup}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [exercises, bookmarks, groupFilter, searchQuery, equipmentFilter]);

  useEffect(() => {
    setVisibleCount(VISIBLE_BATCH);
  }, [groupFilter, searchQuery, equipmentFilter]);

  const visibleExercises = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount]
  );

  const hasMore = visibleCount < filtered.length;
  const remainingCount = filtered.length - visibleExercises.length;

  useEffect(() => {
    if (!hasMore || typeof IntersectionObserver === 'undefined') return;
    const node = loadMoreRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((prev) => Math.min(prev + VISIBLE_BATCH, filtered.length));
        }
      },
      { rootMargin: '400px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, filtered.length]);

  const recentlyPerformed = useMemo(() => {
    return filtered
      .filter((ex) => Boolean(ex.lastPerformedAt))
      .sort((a, b) => (b.lastPerformedAt || '').localeCompare(a.lastPerformedAt || ''))
      .slice(0, 4);
  }, [filtered]);

  const muscleLabel = (id: MuscleGroup) => MUSCLE_GROUPS.find((m) => m.id === id)?.label || id;

  const groupCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const ex of exercises) {
      map[ex.muscleGroup] = (map[ex.muscleGroup] || 0) + 1;
    }
    return map;
  }, [exercises]);

  const groupScopedExercises = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return exercises.filter((ex) => {
      if (groupFilter === 'bookmarks' && !bookmarks.includes(ex.id)) return false;
      if (groupFilter !== 'all' && groupFilter !== 'bookmarks' && ex.muscleGroup !== groupFilter) {
        return false;
      }
      if (q) {
        const hay = `${ex.name} ${ex.frenchName} ${ex.equipment} ${ex.muscleGroup}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [exercises, bookmarks, groupFilter, searchQuery]);

  const equipmentCounts = useMemo(() => {
    const map: Partial<Record<EquipmentType, number>> = {};
    for (const ex of groupScopedExercises) {
      map[ex.equipment] = (map[ex.equipment] || 0) + 1;
    }
    return map;
  }, [groupScopedExercises]);

  const visibleEquipmentOptions = useMemo(
    () =>
      EQUIPMENT_OPTIONS.filter(
        (eq) => (equipmentCounts[eq] || 0) > 0 || equipmentFilter === eq
      ),
    [equipmentCounts, equipmentFilter]
  );

  const selectGroup = (next: GroupFilter) => {
    setGroupFilter(next);
    setEquipmentFilter('all');
  };

  const handleQuickAdd = (exercise: Exercise) => {
    setTargetModalExercise(exercise);
  };

  const handleConfirmAddToActive = (exercise: Exercise) => {
    onAddToActiveWorkout(exercise);
    setJustAddedId(exercise.id);
    window.setTimeout(() => setJustAddedId(null), 1200);
  };

  const handleCreateTemplateWithNamedExercise = (name: string, exerciseId: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const now = new Date().toISOString();
    onCreateTemplate({
      id: generateId('tpl'),
      name: trimmed,
      exercises: [
        {
          exerciseId,
          targetSets: 3,
          targetReps: 10,
          defaultWeightKg: 20,
        },
      ],
      createdAt: now,
      updatedAt: now,
    });
  };

  const handleNewFile = async (file?: File) => {
    if (!file) return;
    setUploadError(null);
    try {
      const compressed = await compressImageFile(file, 720, 0.78);
      setNewImagePreview(compressed);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Erreur lors du chargement de la photo.');
    }
  };

  const handleCreateExercise = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() && !newFrenchName.trim()) {
      setUploadError('Indiquez au moins un nom d’exercice.');
      return;
    }
    setSavingNew(true);
    setUploadError(null);
    try {
      const id = generateId('ex');
      let imageUrl: string | undefined;
      if (newImagePreview) {
        const imgKey = `exercise_${id}`;
        await saveImageToDb(imgKey, newImagePreview);
        imageUrl = `idb:${imgKey}`;
      }
      const created: Exercise = {
        id,
        name: newName.trim() || newFrenchName.trim(),
        frenchName: newFrenchName.trim() || newName.trim(),
        muscleGroup: newGroup,
        secondaryMuscles: [],
        equipment: newEquipment,
        imageUrl,
        difficulty: 'Intermédiaire',
        isCustom: true,
        instructions: newNotes
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean),
        tips: [],
      };
      onAddExercise(created);
      setGroupFilter(newGroup);
      setNewName('');
      setNewFrenchName('');
      setNewNotes('');
      setNewImagePreview(null);
      setShowAddModal(false);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Impossible d’enregistrer l’exercice.');
    } finally {
      setSavingNew(false);
    }
  };

  const handleReplacePhoto = async (file?: File) => {
    if (!file || !replaceTargetId) return;
    try {
      const compressed = await compressImageFile(file, 720, 0.78);
      const imgKey = `exercise_${replaceTargetId}_${Date.now()}`;
      await saveImageToDb(imgKey, compressed);
      onUpdateExerciseImage(replaceTargetId, `idb:${imgKey}`);
      if (selectedExercise?.id === replaceTargetId) {
        setSelectedExercise({ ...selectedExercise, imageUrl: `idb:${imgKey}` });
      }
    } catch {
      // ignore invalid file
    } finally {
      setReplaceTargetId(null);
      if (replaceFileRef.current) replaceFileRef.current.value = '';
    }
  };

  // Compute exercise history stats & individual sets when modal is open
  const exerciseHistory = useMemo(() => {
    if (!selectedExercise) {
      return {
        bestWeightKg: 0,
        best1RM: 0,
        sets: [] as Array<{
          key: string;
          workoutId: string;
          logId: string;
          setId: string;
          date: string;
          weightKg: number;
          reps: number;
        }>,
      };
    }
    let bestWeightKg = 0;
    let best1RM = 0;
    const sets: Array<{
      key: string;
      workoutId: string;
      logId: string;
      setId: string;
      date: string;
      weightKg: number;
      reps: number;
    }> = [];
    for (const w of [...workouts].sort((a, b) => b.endedAt.localeCompare(a.endedAt))) {
      const found = w.exercises.find((ex) => ex.exerciseId === selectedExercise.id);
      if (!found) continue;
      for (const s of found.sets) {
        if (s.reps <= 0) continue;
        if (s.completed) {
          if (s.weightKg > bestWeightKg) bestWeightKg = s.weightKg;
          const est = calcEpley1RM(s.weightKg, s.reps);
          if (est > best1RM) best1RM = est;
        }
        sets.push({
          key: `${w.id}::${found.id}::${s.id}`,
          workoutId: w.id,
          logId: found.id,
          setId: s.id,
          date: w.endedAt,
          weightKg: s.weightKg,
          reps: s.reps,
        });
      }
    }
    return { bestWeightKg, best1RM, sets };
  }, [selectedExercise, workouts]);

  const closeDetailModal = () => {
    setSelectedExercise(null);
    setSelectSetsMode(false);
    setSelectedSetKeys([]);
    setConfirmDeleteSets(false);
    setShowListChooser(false);
    setQuickListName('');
  };

  const toggleExerciseInTemplate = (tpl: WorkoutTemplate, exerciseId: string) => {
    const exists = tpl.exercises.some((item) => item.exerciseId === exerciseId);
    onUpdateTemplate({
      ...tpl,
      exercises: exists
        ? tpl.exercises.filter((item) => item.exerciseId !== exerciseId)
        : [
            ...tpl.exercises,
            {
              exerciseId,
              targetSets: 3,
              targetReps: 10,
              defaultWeightKg: 20,
            },
          ],
      updatedAt: new Date().toISOString(),
    });
  };

  const handleQuickCreateListWithExercise = (exerciseId: string) => {
    const trimmed = quickListName.trim();
    if (!trimmed) return;
    const now = new Date().toISOString();
    onCreateTemplate({
      id: generateId('tpl'),
      name: trimmed,
      exercises: [
        {
          exerciseId,
          targetSets: 3,
          targetReps: 10,
          defaultWeightKg: 20,
        },
      ],
      createdAt: now,
      updatedAt: now,
    });
    setQuickListName('');
  };

  const toggleSetKey = (key: string) => {
    setConfirmDeleteSets(false);
    setSelectedSetKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const allExerciseSetsSelected =
    exerciseHistory.sets.length > 0 &&
    exerciseHistory.sets.every((s) => selectedSetKeys.includes(s.key));

  const handleConfirmDeleteExerciseSets = () => {
    const targets = exerciseHistory.sets
      .filter((s) => selectedSetKeys.includes(s.key))
      .map(({ workoutId, logId, setId }) => ({ workoutId, logId, setId }));
    if (targets.length === 0) return;
    onDeleteWorkoutSets(targets);
    setSelectedSetKeys([]);
    setConfirmDeleteSets(false);
    setSelectSetsMode(false);
  };

  const renderExerciseCard = (ex: Exercise) => {
    const isBookmarked = bookmarks.includes(ex.id);
    const isAdded = justAddedId === ex.id;
    return (
      <article
        key={ex.id}
        onClick={() => setSelectedExercise(ex)}
        className="group bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] overflow-hidden flex flex-col cursor-pointer hover:border-[#C5CDD8] hover:shadow-[0_4px_12px_rgba(17,24,39,0.06)] transition-all duration-200"
      >
        <div className="relative aspect-square bg-[#F1F4FB] overflow-hidden">
          <ExerciseImage
            exercise={ex}
            className="transition-transform duration-300 group-hover:scale-[1.03]"
            onAttachPhoto={() => {
              setReplaceTargetId(ex.id);
              replaceFileRef.current?.click();
            }}
          />

          {/* Bookmark toggle — clean top-left icon */}
          <button
            type="button"
            aria-label={isBookmarked ? 'Retirer des favoris' : 'Ajouter aux favoris'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleBookmark(ex.id);
            }}
            className="absolute top-1.5 left-1.5 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-[#4B5563] hover:bg-white/75 transition-colors cursor-pointer"
          >
            <Bookmark
              className={`w-5 h-5 ${
                isBookmarked ? 'fill-[#111827] text-[#111827]' : 'text-[#6B7280]'
              }`}
            />
          </button>

          {/* Help / Details trigger — clean top-right icon */}
          <button
            type="button"
            aria-label="Voir les détails de l’exercice"
            onClick={(e) => {
              e.stopPropagation();
              setSelectedExercise(ex);
            }}
            className="absolute top-1.5 right-1.5 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-[#6B7280] hover:bg-white/75 hover:text-[#111827] transition-colors cursor-pointer"
          >
            <HelpCircle className="w-5 h-5" />
          </button>
        </div>

        {/* Clean card footer — matching screenshot tone without pill sandwiches */}
        <div className="p-3.5 bg-[#EDF0F5]/75 flex items-end justify-between gap-2 flex-1">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-[#111827] leading-snug truncate">
              {ex.name}
            </h3>
            <p className="text-xs text-[#6B7280] mt-0.5 truncate">
              {muscleLabel(ex.muscleGroup)}
              <span aria-hidden="true"> · </span>
              {ex.equipment}
            </p>
          </div>
          <button
            type="button"
            aria-label={`Ajouter ${ex.name} à la séance ou à une liste`}
            onClick={(e) => {
              e.stopPropagation();
              handleQuickAdd(ex);
            }}
            className={`shrink-0 min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
              isAdded
                ? 'bg-[#DC3B2A] text-white'
                : 'bg-white text-[#111827] border border-[#DCE2EA] hover:bg-[#111827] hover:text-white hover:border-[#111827]'
            }`}
          >
            {isAdded ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-6">
      {/* Hidden global photo replacement input */}
      <input
        ref={replaceFileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => handleReplacePhoto(e.target.files?.[0])}
      />

      {/* Sub-tab switcher: Catalogue vs Mes listes */}
      <div className="inline-flex items-center p-1 rounded-xl bg-white border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)]">
        <button
          type="button"
          onClick={() => switchSubTab('catalog')}
          className={`h-9 px-4 rounded-lg text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
            subTab === 'catalog'
              ? 'bg-[#111827] text-white'
              : 'text-[#6B7280] hover:text-[#111827]'
          }`}
        >
          <Dumbbell className="w-4 h-4" />
          Catalogue
        </button>
        <button
          type="button"
          onClick={() => switchSubTab('lists')}
          className={`h-9 px-4 rounded-lg text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
            subTab === 'lists'
              ? 'bg-[#111827] text-white'
              : 'text-[#6B7280] hover:text-[#111827]'
          }`}
        >
          <ListChecks className="w-4 h-4" />
          Mes listes
          <span
            className={`text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md ${
              subTab === 'lists' ? 'bg-white/20 text-white' : 'bg-[#F3F4F6] text-[#4B5563]'
            }`}
          >
            {templates.length}
          </span>
        </button>
      </div>

      {subTab === 'lists' ? (
        <ExerciseListsTab
          templates={templates}
          exercises={exercises}
          bookmarks={bookmarks}
          unit={unit}
          onCreateTemplate={onCreateTemplate}
          onUpdateTemplate={onUpdateTemplate}
          onDeleteTemplate={onDeleteTemplate}
          onStartFromTemplate={onStartFromTemplate}
        />
      ) : (
        <>
      {/* Anatomical Muscle-Group Selector Strip */}
      <div className="bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-2.5">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          <button
            type="button"
            onClick={() => setGroupFilter('bookmarks')}
            aria-label="Exercices favoris"
            className={`flex flex-col items-center justify-center gap-1 min-w-[74px] h-[82px] px-2 rounded-xl border transition-colors shrink-0 cursor-pointer ${
              groupFilter === 'bookmarks'
                ? 'border-[#111827] bg-[#F7F8FA] text-[#111827]'
                : 'border-transparent hover:bg-[#F7F8FA] text-[#6B7280]'
            }`}
          >
            <Bookmark
              className={`w-6 h-6 ${
                groupFilter === 'bookmarks' ? 'fill-[#111827] text-[#111827]' : ''
              }`}
            />
            <span className="text-[11px] font-medium whitespace-nowrap">
              Favoris ({bookmarks.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setGroupFilter('all')}
            className={`flex flex-col items-center justify-center gap-1 min-w-[70px] h-[82px] px-2 rounded-xl border transition-colors shrink-0 cursor-pointer ${
              groupFilter === 'all'
                ? 'border-[#111827] bg-[#F7F8FA] text-[#111827]'
                : 'border-transparent hover:bg-[#F7F8FA] text-[#6B7280]'
            }`}
          >
            <Dumbbell className="w-6 h-6" />
            <span className="text-[11px] font-medium whitespace-nowrap">
              Tous ({exercises.length})
            </span>
          </button>

          <div className="h-12 w-px bg-[#E5E9F0] shrink-0 mx-0.5" aria-hidden="true" />

          {MUSCLE_GROUPS.map((mg) => {
            const active = groupFilter === mg.id;
            const count = groupCounts[mg.id] || 0;
            return (
              <button
                key={mg.id}
                type="button"
                onClick={() => selectGroup(mg.id)}
                className={`flex flex-col items-center justify-center gap-0.5 min-w-[78px] h-[82px] px-2 rounded-xl border transition-all shrink-0 cursor-pointer ${
                  active
                    ? 'border-[#111827] bg-white shadow-xs text-[#111827]'
                    : 'border-transparent hover:bg-[#F7F8FA] text-[#6B7280]'
                }`}
              >
                <div className="w-11 h-11 flex items-center justify-center">
                  <MuscleIcon
                    group={mg.id}
                    size={44}
                    className={active ? 'opacity-100' : 'opacity-65 hover:opacity-90 transition-opacity'}
                  />
                </div>
                <span className="text-[11px] font-medium whitespace-nowrap">
                  {mg.shortLabel}
                  <span className="text-[#9CA3AF] ml-1 tabular-nums">{count}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Search & Equipment Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher un exercice (ex. Bench Press, Fly)…"
            className="w-full h-11 pl-10 pr-4 rounded-xl bg-white border border-[#E5E9F0] text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#111827]"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setEquipmentFilter('all')}
            className={`px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer min-h-[38px] tabular-nums ${
              equipmentFilter === 'all'
                ? 'bg-[#111827] text-white'
                : 'bg-white border border-[#E5E9F0] text-[#4B5563] hover:text-[#111827]'
            }`}
          >
            Tout matériel ({groupScopedExercises.length})
          </button>
          {visibleEquipmentOptions.map((eq) => (
            <button
              key={eq}
              type="button"
              onClick={() => setEquipmentFilter(eq)}
              className={`px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer min-h-[38px] tabular-nums ${
                equipmentFilter === eq
                  ? 'bg-[#111827] text-white'
                  : 'bg-white border border-[#E5E9F0] text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              {eq} ({equipmentCounts[eq] || 0})
            </button>
          ))}
        </div>
      </div>

      {/* Recently Executed Section (matching user's screenshot rhythm) */}
      {recentlyPerformed.length > 0 && !searchQuery && equipmentFilter === 'all' && (
        <section className="space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-base font-semibold text-[#111827]">Exécuté récemment</h2>
            <span className="text-xs text-[#6B7280] tabular-nums">
              {recentlyPerformed.length} exercice{recentlyPerformed.length > 1 ? 's' : ''}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3.5 sm:gap-4">
            {recentlyPerformed.map(renderExerciseCard)}
          </div>
        </section>
      )}

      {/* All Exercises Grid */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-base font-semibold text-[#111827]">
            {groupFilter === 'all'
              ? 'Tous les exercices'
              : groupFilter === 'bookmarks'
              ? 'Vos favoris'
              : `Tous les exercices — ${muscleLabel(groupFilter)}`}
          </h2>
          <span className="text-xs text-[#6B7280] tabular-nums">
            {filtered.length} résultat{filtered.length > 1 ? 's' : ''}
          </span>
        </div>

        {filtered.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#E5E9F0] p-10 text-center">
            <p className="text-sm font-medium text-[#111827]">Aucun exercice trouvé</p>
            <p className="text-xs text-[#6B7280] mt-1">
              Modifiez vos filtres ou importez une photo pour créer un exercice dans ce groupe musculaire.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setEquipmentFilter('all');
                setGroupFilter('all');
              }}
              className="mt-4 px-4 py-2 rounded-xl border border-[#E5E9F0] text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] cursor-pointer"
            >
              Réinitialiser les filtres
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3.5 sm:gap-4">
              {visibleExercises.map(renderExerciseCard)}
            </div>
            {hasMore && (
              <div ref={loadMoreRef} className="flex justify-center pt-3">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => Math.min(prev + VISIBLE_BATCH, filtered.length))}
                  className="h-10 px-5 rounded-xl bg-white border border-[#E5E9F0] text-xs font-medium text-[#111827] hover:bg-[#F3F4F6] hover:border-[#C5CDD8] transition-colors shadow-[0_1px_2px_rgba(17,24,39,0.03)] cursor-pointer tabular-nums"
                >
                  Afficher plus ({remainingCount} restant{remainingCount > 1 ? 's' : ''})
                </button>
              </div>
            )}
          </>
        )}
      </section>
        </>
      )}

      {/* Exercise Detail Modal / Bottom Sheet */}
      {selectedExercise && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={closeDetailModal}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl max-h-[90vh] overflow-y-auto shadow-xl"
          >
            <div className="w-10 h-1 bg-[#D1D5DB] rounded-full mx-auto mt-2.5 sm:hidden" />

            <div className="relative bg-[#F1F4FB] aspect-[16/10] sm:aspect-[16/9] max-h-[290px] w-full flex items-center justify-center overflow-hidden">
              <ExerciseImage exercise={selectedExercise} />
              <button
                type="button"
                aria-label="Fermer"
                onClick={closeDetailModal}
                className="absolute top-3 right-3 w-10 h-10 rounded-full bg-white/90 text-[#111827] flex items-center justify-center hover:bg-white cursor-pointer shadow-xs"
              >
                <X className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setReplaceTargetId(selectedExercise.id);
                  replaceFileRef.current?.click();
                }}
                className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/95 text-[#111827] text-xs font-medium hover:bg-white cursor-pointer shadow-xs"
              >
                <Camera className="w-3.5 h-3.5" />
                Changer la photo
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold text-[#111827] leading-tight">
                    {selectedExercise.name}
                  </h2>
                  <p className="text-sm text-[#4B5563] mt-0.5">{selectedExercise.frenchName}</p>
                  <p className="text-xs text-[#6B7280] mt-2">
                    {muscleLabel(selectedExercise.muscleGroup)}
                    <span aria-hidden="true"> · </span>
                    {selectedExercise.equipment}
                    <span aria-hidden="true"> · </span>
                    {selectedExercise.difficulty}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onToggleBookmark(selectedExercise.id)}
                  aria-label="Favori"
                  className="min-w-[44px] min-h-[44px] rounded-xl border border-[#E5E9F0] flex items-center justify-center text-[#111827] hover:bg-[#F7F8FA] cursor-pointer shrink-0"
                >
                  <Bookmark
                    className={`w-5 h-5 ${
                      bookmarks.includes(selectedExercise.id) ? 'fill-[#111827]' : ''
                    }`}
                  />
                </button>
              </div>

              {/* Personal bests */}
              <div className="grid grid-cols-2 gap-3 py-3 border-y border-[#E5E9F0]">
                <div>
                  <span className="text-xs text-[#6B7280]">Record enregistré</span>
                  <p className="text-lg font-semibold font-mono tabular-nums text-[#111827] mt-0.5">
                    {exerciseHistory.bestWeightKg > 0
                      ? formatWeight(exerciseHistory.bestWeightKg, unit)
                      : '—'}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-[#6B7280]">1RM estimé (Epley)</span>
                  <p className="text-lg font-semibold font-mono tabular-nums text-[#111827] mt-0.5">
                    {exerciseHistory.best1RM > 0
                      ? formatWeight(exerciseHistory.best1RM, unit)
                      : '—'}
                  </p>
                </div>
              </div>

              {selectedExercise.secondaryMuscles.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-[#111827] mb-1">Muscles secondaires</h3>
                  <p className="text-sm text-[#4B5563]">
                    {selectedExercise.secondaryMuscles.join(' · ')}
                  </p>
                </div>
              )}

              {selectedExercise.instructions.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-[#111827] mb-2">Exécution</h3>
                  <ol className="space-y-2 text-sm text-[#374151] list-decimal list-inside leading-relaxed">
                    {selectedExercise.instructions.map((step, idx) => (
                      <li key={idx}>{step}</li>
                    ))}
                  </ol>
                </div>
              )}

              {selectedExercise.tips.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-[#111827] mb-1.5">Conseils techniques</h3>
                  <ul className="space-y-1.5 text-sm text-[#4B5563] list-disc list-inside">
                    {selectedExercise.tips.map((tip, idx) => (
                      <li key={idx}>{tip}</li>
                    ))}
                  </ul>
                </div>
              )}

              {exerciseHistory.sets.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#111827]">
                      Répétitions enregistrées ({exerciseHistory.sets.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        if (selectSetsMode) {
                          setSelectSetsMode(false);
                          setSelectedSetKeys([]);
                          setConfirmDeleteSets(false);
                        } else {
                          setSelectSetsMode(true);
                        }
                      }}
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                        selectSetsMode
                          ? 'border-[#111827] bg-[#111827] text-white'
                          : 'border-[#E5E9F0] bg-white text-[#374151] hover:bg-[#F7F8FA]'
                      }`}
                    >
                      <CheckSquare className="w-3 h-3" />
                      {selectSetsMode ? 'Terminer' : 'Sélectionner'}
                    </button>
                  </div>

                  {selectSetsMode && (
                    <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteSets(false);
                          setSelectedSetKeys(
                            allExerciseSetsSelected ? [] : exerciseHistory.sets.map((s) => s.key)
                          );
                        }}
                        className="font-medium text-[#111827] hover:underline cursor-pointer"
                      >
                        {allExerciseSetsSelected ? 'Tout désélectionner' : 'Tout sélectionner'}
                      </button>
                      <div className="flex items-center gap-1.5">
                        {confirmDeleteSets ? (
                          <>
                            <button
                              type="button"
                              onClick={handleConfirmDeleteExerciseSets}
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

                  <div className="divide-y divide-[#F1F4F8] max-h-52 overflow-y-auto">
                    {exerciseHistory.sets.map((item) => {
                      const isSel = selectedSetKeys.includes(item.key);
                      return (
                        <div
                          key={item.key}
                          onClick={() => selectSetsMode && toggleSetKey(item.key)}
                          className={`py-2 px-1.5 flex items-center justify-between text-xs rounded-lg transition-colors ${
                            selectSetsMode ? 'cursor-pointer' : ''
                          } ${isSel ? 'bg-[#FEF2F2]' : ''}`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {selectSetsMode && (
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
                            <span className="text-[#6B7280] tabular-nums">{formatDateShort(item.date)}</span>
                          </div>
                          <span className="font-mono tabular-nums text-[#111827]">
                            {formatWeight(item.weightKg, unit)} × {item.reps} réps
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Add / remove exercise from saved lists */}
              <div className="border-t border-[#E5E9F0] pt-4 space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowListChooser((prev) => !prev)}
                  className="w-full h-10 px-3.5 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] text-xs font-medium text-[#111827] hover:border-[#111827] transition-colors flex items-center justify-between cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <ListChecks className="w-4 h-4 text-[#4B5563]" />
                    Ajouter à une de mes listes
                  </span>
                  <span className="text-[#6B7280] tabular-nums">
                    {
                      templates.filter((t) =>
                        t.exercises.some((item) => item.exerciseId === selectedExercise.id)
                      ).length
                    }{' '}
                    liste
                    {templates.filter((t) =>
                      t.exercises.some((item) => item.exerciseId === selectedExercise.id)
                    ).length > 1
                      ? 's'
                      : ''}
                  </span>
                </button>

                {showListChooser && (
                  <div className="rounded-xl border border-[#E5E9F0] bg-white p-3 space-y-2">
                    {templates.length > 0 && (
                      <div className="space-y-1 max-h-40 overflow-y-auto">
                        {templates.map((tpl) => {
                          const included = tpl.exercises.some(
                            (item) => item.exerciseId === selectedExercise.id
                          );
                          return (
                            <button
                              key={tpl.id}
                              type="button"
                              onClick={() => toggleExerciseInTemplate(tpl, selectedExercise.id)}
                              className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                included
                                  ? 'bg-[#F0FDF4] text-[#15803D]'
                                  : 'hover:bg-[#F7F8FA] text-[#111827]'
                              }`}
                            >
                              <span className="truncate">{tpl.name}</span>
                              <span
                                className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                                  included
                                    ? 'bg-[#15803D] text-white'
                                    : 'border border-[#CBD5E1] bg-white text-transparent'
                                }`}
                              >
                                <Check className="w-3 h-3" strokeWidth={2.5} />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={quickListName}
                        onChange={(e) => setQuickListName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleQuickCreateListWithExercise(selectedExercise.id);
                          }
                        }}
                        placeholder="Nouvelle liste (ex. Push)…"
                        className="flex-1 h-9 px-3 rounded-lg border border-[#E5E9F0] text-xs focus:outline-none focus:border-[#111827]"
                      />
                      <button
                        type="button"
                        disabled={!quickListName.trim()}
                        onClick={() => handleQuickCreateListWithExercise(selectedExercise.id)}
                        className="h-9 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] disabled:opacity-40 cursor-pointer shrink-0"
                      >
                        Créer
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onAddToActiveWorkout(selectedExercise);
                    closeDetailModal();
                  }}
                  className="flex-1 h-12 rounded-xl bg-[#111827] text-white text-sm font-medium hover:bg-[#1F2937] transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Ajouter à la séance active
                </button>
                {selectedExercise.isCustom && (
                  <button
                    type="button"
                    aria-label="Supprimer l’exercice personnalisé"
                    onClick={() => {
                      onDeleteExercise(selectedExercise.id);
                      closeDetailModal();
                    }}
                    className="h-12 w-12 rounded-xl border border-[#E5E9F0] text-[#DC3B2A] hover:bg-[#FEF2F2] flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add / Import Custom Exercise Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowAddModal(false)}
        >
          <form
            onSubmit={handleCreateExercise}
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl max-h-[92vh] overflow-y-auto shadow-xl p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#111827]">
                Importer un exercice avec photo
              </h2>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setShowAddModal(false)}
                className="w-10 h-10 rounded-xl flex items-center justify-center text-[#6B7280] hover:bg-[#F7F8FA] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-[#6B7280]">
              Importez vos prochaines captures ou photos d’exercices et classez-les directement dans le bon groupe musculaire.
            </p>

            {/* Image dropzone */}
            <div
              onClick={() => addFileRef.current?.click()}
              className="relative aspect-[16/10] rounded-2xl border-2 border-dashed border-[#D1D5DB] bg-[#F1F4FB] hover:border-[#111827] transition-colors flex flex-col items-center justify-center cursor-pointer overflow-hidden"
            >
              {newImagePreview ? (
                <img
                  src={newImagePreview}
                  alt="Aperçu"
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-center p-4">
                  <Upload className="w-7 h-7 text-[#6B7280] mx-auto mb-2" />
                  <p className="text-sm font-medium text-[#111827]">Choisir une photo</p>
                  <p className="text-xs text-[#6B7280] mt-0.5">JPG, PNG ou photo de l’appareil</p>
                </div>
              )}
              <input
                ref={addFileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => handleNewFile(e.target.files?.[0])}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Nom court / anglais
                </label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="ex. Cable Crossover"
                  className="w-full h-11 px-3 rounded-xl border border-[#E5E9F0] text-sm focus:outline-none focus:border-[#111827]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Nom en français
                </label>
                <input
                  type="text"
                  value={newFrenchName}
                  onChange={(e) => setNewFrenchName(e.target.value)}
                  placeholder="ex. Écarté vis-à-vis poulie"
                  className="w-full h-11 px-3 rounded-xl border border-[#E5E9F0] text-sm focus:outline-none focus:border-[#111827]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Groupe musculaire
                </label>
                <select
                  value={newGroup}
                  onChange={(e) => setNewGroup(e.target.value as MuscleGroup)}
                  className="w-full h-11 px-3 rounded-xl border border-[#E5E9F0] text-sm bg-white focus:outline-none focus:border-[#111827]"
                >
                  {MUSCLE_GROUPS.map((mg) => (
                    <option key={mg.id} value={mg.id}>
                      {mg.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Équipement
                </label>
                <select
                  value={newEquipment}
                  onChange={(e) => setNewEquipment(e.target.value as EquipmentType)}
                  className="w-full h-11 px-3 rounded-xl border border-[#E5E9F0] text-sm bg-white focus:outline-none focus:border-[#111827]"
                >
                  {EQUIPMENT_OPTIONS.map((eq) => (
                    <option key={eq} value={eq}>
                      {eq}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Instructions (une étape par ligne, optionnel)
              </label>
              <textarea
                rows={3}
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="Réglez les poulies en position haute…&#10;Rapprochez les poignées devant vous…"
                className="w-full p-3 rounded-xl border border-[#E5E9F0] text-sm focus:outline-none focus:border-[#111827] resize-none"
              />
            </div>

            {uploadError && (
              <p className="text-xs text-[#DC3B2A]">{uploadError}</p>
            )}

            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="flex-1 h-11 rounded-xl border border-[#E5E9F0] text-sm font-medium text-[#374151] hover:bg-[#F7F8FA] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={savingNew}
                className="flex-1 h-11 rounded-xl bg-[#111827] text-white text-sm font-medium hover:bg-[#1F2937] disabled:opacity-60 cursor-pointer"
              >
                {savingNew ? 'Enregistrement…' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}

      <AddExerciseTargetModal
        exercise={targetModalExercise}
        templates={templates}
        onClose={() => setTargetModalExercise(null)}
        onAddToActiveWorkout={handleConfirmAddToActive}
        onToggleInTemplate={toggleExerciseInTemplate}
        onCreateTemplateWithExercise={handleCreateTemplateWithNamedExercise}
      />
    </div>
  );
}
