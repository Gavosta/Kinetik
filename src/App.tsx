import { useEffect, useState } from 'react';
import {
  Bluetooth,
  Camera,
  Dumbbell,
  HeartPulse,
  LayoutGrid,
  Plus,
} from 'lucide-react';
import type {
  AppTab,
  CardioSession,
  Exercise,
  ProgressPhoto,
  UserProfile,
  WeightEntry,
  WorkoutExerciseLog,
  WorkoutSession,
} from './types';
import {
  loadBookmarks,
  loadCardio,
  loadExercises,
  loadPhotos,
  loadProfile,
  loadWeights,
  loadWorkouts,
  saveBookmarks,
  saveCardio,
  saveExercises,
  savePhotos,
  saveProfile,
  saveWeights,
  saveWorkouts,
} from './lib/storage';
import { generateId } from './lib/utils';
import { DashboardView } from './components/DashboardView';
import { ExerciseLibrary } from './components/ExerciseLibrary';
import { CardioView } from './components/CardioView';
import { ScaleView } from './components/ScaleView';
import { PhotosView } from './components/PhotosView';
import { ActiveWorkoutSheet } from './components/ActiveWorkoutSheet';

const NAV_ITEMS: Array<{ id: AppTab; label: string; icon: typeof LayoutGrid }> = [
  { id: 'dashboard', label: 'Tableau', icon: LayoutGrid },
  { id: 'exercises', label: 'Exercices', icon: Dumbbell },
  { id: 'cardio', label: 'Cardio', icon: HeartPulse },
  { id: 'scale', label: 'Balance', icon: Bluetooth },
  { id: 'photos', label: 'Photos', icon: Camera },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('dashboard');

  // Persisted domain state
  const [profile, setProfile] = useState<UserProfile>(() => loadProfile());
  const [exercises, setExercises] = useState<Exercise[]>(() => loadExercises());
  const [bookmarks, setBookmarks] = useState<string[]>(() => loadBookmarks());
  const [workouts, setWorkouts] = useState<WorkoutSession[]>(() => loadWorkouts());
  const [cardio, setCardio] = useState<CardioSession[]>(() => loadCardio());
  const [weights, setWeights] = useState<WeightEntry[]>(() => loadWeights());
  const [photos, setPhotos] = useState<ProgressPhoto[]>(() => loadPhotos());

  // Active strength workout state
  const [workoutOpen, setWorkoutOpen] = useState(false);
  const [workoutStartedAt, setWorkoutStartedAt] = useState<string | null>(null);
  const [workoutName, setWorkoutName] = useState('Séance musculation');
  const [workoutLogs, setWorkoutLogs] = useState<WorkoutExerciseLog[]>([]);

  // Subtle toast feedback
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => saveProfile(profile), [profile]);
  useEffect(() => saveExercises(exercises), [exercises]);
  useEffect(() => saveBookmarks(bookmarks), [bookmarks]);
  useEffect(() => saveWorkouts(workouts), [workouts]);
  useEffect(() => saveCardio(cardio), [cardio]);
  useEffect(() => saveWeights(weights), [weights]);
  useEffect(() => savePhotos(photos), [photos]);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2400);
  };

  const handleToggleBookmark = (id: string) => {
    setBookmarks((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleAddExercise = (exercise: Exercise) => {
    setExercises((prev) => [exercise, ...prev]);
    notify(`Exercice « ${exercise.name} » ajouté.`);
  };

  const handleUpdateExerciseImage = (exerciseId: string, imageRef: string) => {
    setExercises((prev) =>
      prev.map((ex) => (ex.id === exerciseId ? { ...ex, imageUrl: imageRef } : ex))
    );
    notify('Photo de l’exercice mise à jour.');
  };

  const handleDeleteExercise = (exerciseId: string) => {
    setExercises((prev) => prev.filter((ex) => ex.id !== exerciseId));
    setBookmarks((prev) => prev.filter((id) => id !== exerciseId));
    notify('Exercice supprimé.');
  };

  const ensureActiveWorkout = () => {
    if (!workoutStartedAt) {
      setWorkoutStartedAt(new Date().toISOString());
      setWorkoutName('Séance musculation');
    }
  };

  const handleStartWorkout = () => {
    ensureActiveWorkout();
    setWorkoutOpen(true);
  };

  const handleAddToActiveWorkout = (exercise: Exercise) => {
    ensureActiveWorkout();
    setWorkoutLogs((prev) => {
      if (prev.some((l) => l.exerciseId === exercise.id)) return prev;
      return [
        ...prev,
        {
          id: generateId('log'),
          exerciseId: exercise.id,
          sets: [
            { id: generateId('set'), weightKg: 20, reps: 10, completed: false, type: 'working' },
            { id: generateId('set'), weightKg: 20, reps: 10, completed: false, type: 'working' },
            { id: generateId('set'), weightKg: 20, reps: 10, completed: false, type: 'working' },
          ],
        },
      ];
    });
    notify(`${exercise.name} ajouté à la séance.`);
  };

  const handleFinishWorkout = (session: WorkoutSession) => {
    setWorkouts((prev) => [session, ...prev]);
    const performedIds = new Set(session.exercises.map((e) => e.exerciseId));
    setExercises((prev) =>
      prev.map((ex) =>
        performedIds.has(ex.id) ? { ...ex, lastPerformedAt: session.endedAt } : ex
      )
    );
    setWorkoutOpen(false);
    setWorkoutStartedAt(null);
    setWorkoutLogs([]);
    notify('Séance enregistrée dans votre historique.');
  };

  const handleDiscardWorkout = () => {
    setWorkoutOpen(false);
    setWorkoutStartedAt(null);
    setWorkoutLogs([]);
  };

  const handleAddCardio = (session: CardioSession) => {
    setCardio((prev) => [session, ...prev]);
  };

  const handleDeleteCardio = (id: string) => {
    setCardio((prev) => prev.filter((s) => s.id !== id));
  };

  const handleAddWeight = (entry: WeightEntry) => {
    setWeights((prev) => [entry, ...prev]);
  };

  const handleBulkAddWeights = (entries: WeightEntry[]) => {
    setWeights((prev) => {
      const existingKeys = new Set(
        prev.map((w) => `${w.date.slice(0, 10)}_${w.weightKg.toFixed(1)}`)
      );
      const unique = entries.filter(
        (e) => !existingKeys.has(`${e.date.slice(0, 10)}_${e.weightKg.toFixed(1)}`)
      );
      return [...unique, ...prev];
    });
  };

  const handleDeleteWeight = (id: string) => {
    setWeights((prev) => prev.filter((w) => w.id !== id));
  };

  const handleAddPhoto = (photo: ProgressPhoto) => {
    setPhotos((prev) => [photo, ...prev]);
    notify('Photo ajoutée à votre album.');
  };

  const handleDeletePhoto = (id: string) => {
    setPhotos((prev) => prev.filter((p) => p.id !== id));
  };

  const hasOngoingSession = Boolean(workoutStartedAt);

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#111827] flex flex-col">
      {/* Top Bar Contract: [Wordmark] — [5 single-line nav links] — [1 primary action] */}
      <header className="sticky top-0 z-30 h-14 md:h-16 bg-white/95 backdrop-blur-md border-b border-[#E5E9F0]">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Brand wordmark only */}
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className="font-display text-xl font-bold tracking-tight text-[#111827] whitespace-nowrap shrink-0 cursor-pointer"
          >
            KineForm
          </button>

          {/* Zone 2: Clean single-line typography nav links (desktop) */}
          <nav
            aria-label="Navigation principale"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active ? 'text-[#111827]' : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute left-0 right-0 -bottom-[19px] h-0.5 bg-[#DC3B2A]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleStartWorkout}
              className="h-10 px-4 rounded-xl bg-[#111827] text-white text-xs sm:text-sm font-medium hover:bg-[#1F2937] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {hasOngoingSession ? `Séance (${workoutLogs.length})` : 'Nouvelle séance'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-5 sm:pt-7 pb-24 md:pb-12">
        {activeTab === 'dashboard' && (
          <DashboardView
            profile={profile}
            exercises={exercises}
            workouts={workouts}
            cardio={cardio}
            weights={weights}
            photos={photos}
            onNavigate={setActiveTab}
            onStartWorkout={handleStartWorkout}
            onQuickAddExercise={(ex) => {
              handleAddToActiveWorkout(ex);
              setWorkoutOpen(true);
            }}
          />
        )}

        {activeTab === 'exercises' && (
          <ExerciseLibrary
            exercises={exercises}
            bookmarks={bookmarks}
            workouts={workouts}
            unit={profile.unit}
            onToggleBookmark={handleToggleBookmark}
            onAddExercise={handleAddExercise}
            onUpdateExerciseImage={handleUpdateExerciseImage}
            onDeleteExercise={handleDeleteExercise}
            onAddToActiveWorkout={handleAddToActiveWorkout}
          />
        )}

        {activeTab === 'cardio' && (
          <CardioView
            sessions={cardio}
            weeklyCardioMinGoal={profile.weeklyCardioMinGoal}
            onAddSession={handleAddCardio}
            onDeleteSession={handleDeleteCardio}
          />
        )}

        {activeTab === 'scale' && (
          <ScaleView
            weights={weights}
            profile={profile}
            onAddWeight={handleAddWeight}
            onBulkAddWeights={handleBulkAddWeights}
            onDeleteWeight={handleDeleteWeight}
            onUpdateProfile={setProfile}
          />
        )}

        {activeTab === 'photos' && (
          <PhotosView
            photos={photos}
            weights={weights}
            unit={profile.unit}
            onAddPhoto={handleAddPhoto}
            onDeletePhoto={handleDeletePhoto}
          />
        )}
      </main>

      {/* Mobile Bottom Tab Bar (60px height + 56px header = 116px <= 15% cap) */}
      <nav
        aria-label="Navigation mobile"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-[60px] pb-safe bg-white/95 backdrop-blur-md border-t border-[#E5E9F0] grid grid-cols-5 items-center"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                active ? 'text-[#DC3B2A]' : 'text-[#6B7280]'
              }`}
            >
              <Icon className="w-5 h-5" strokeWidth={active ? 2.2 : 1.8} />
              <span className="text-[10px] font-medium tracking-tight leading-none whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Active Strength Workout Drawer */}
      <ActiveWorkoutSheet
        isOpen={workoutOpen}
        onClose={() => setWorkoutOpen(false)}
        sessionName={workoutName}
        onChangeName={setWorkoutName}
        startedAt={workoutStartedAt || new Date().toISOString()}
        logs={workoutLogs}
        onChangeLogs={setWorkoutLogs}
        exercises={exercises}
        unit={profile.unit}
        onFinishWorkout={handleFinishWorkout}
        onDiscardWorkout={handleDiscardWorkout}
      />

      {/* Transient toast notification */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-[#111827] text-white text-xs font-medium shadow-lg whitespace-nowrap"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
