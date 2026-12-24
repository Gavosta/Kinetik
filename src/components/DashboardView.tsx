import { useMemo } from 'react';
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Bluetooth, Camera, Dumbbell, Play } from 'lucide-react';
import type {
  AppTab,
  CardioSession,
  Exercise,
  ProgressPhoto,
  UserProfile,
  WeightEntry,
  WorkoutSession,
} from '../types';
import {
  formatDateLong,
  formatDateShort,
  formatDurationWords,
  formatWeight,
  kgToUnit,
} from '../lib/utils';
import { ExerciseImage } from './ExerciseImage';

interface DashboardViewProps {
  profile: UserProfile;
  exercises: Exercise[];
  workouts: WorkoutSession[];
  cardio: CardioSession[];
  weights: WeightEntry[];
  photos: ProgressPhoto[];
  onNavigate: (tab: AppTab) => void;
  onStartWorkout: () => void;
  onQuickAddExercise: (exercise: Exercise) => void;
}

export function DashboardView({
  profile,
  exercises,
  workouts,
  cardio,
  weights,
  photos,
  onNavigate,
  onStartWorkout,
  onQuickAddExercise,
}: DashboardViewProps) {
  const latestWeight = useMemo(() => {
    if (weights.length === 0) return null;
    return [...weights].sort((a, b) => b.date.localeCompare(a.date))[0];
  }, [weights]);

  const weightChartData = useMemo(() => {
    return [...weights]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14)
      .map((w) => ({
        date: formatDateShort(w.date),
        weight: kgToUnit(w.weightKg, profile.unit),
      }));
  }, [weights, profile.unit]);

  const weekly = useMemo(() => {
    const cutoff = Date.now() - 7 * 86400000;
    const wk = workouts.filter((w) => new Date(w.endedAt).getTime() >= cutoff);
    const cd = cardio.filter((c) => new Date(c.date).getTime() >= cutoff);
    return {
      workoutCount: wk.length,
      volumeKg: wk.reduce((acc, w) => acc + w.totalVolumeKg, 0),
      cardioMin: Math.round(cd.reduce((acc, c) => acc + c.durationSec, 0) / 60),
    };
  }, [workouts, cardio]);

  const chestFeatured = useMemo(
    () => exercises.filter((e) => e.isFromUserScreenshot).slice(0, 4),
    [exercises]
  );

  const recentFeed = useMemo(() => {
    const items: Array<{ id: string; title: string; meta: string; date: string; kind: 'muscu' | 'cardio' }> = [
      ...workouts.map((w) => ({
        id: w.id,
        title: w.name,
        meta: `Musculation · ${formatDurationWords(w.durationSec)} · ${formatWeight(w.totalVolumeKg, profile.unit)}`,
        date: w.endedAt,
        kind: 'muscu' as const,
      })),
      ...cardio.map((c) => ({
        id: c.id,
        title: c.activity,
        meta: `Cardio · ${formatDurationWords(c.durationSec)}${c.distanceKm ? ` · ${c.distanceKm} km` : ''}`,
        date: c.date,
        kind: 'cardio' as const,
      })),
    ];
    return items.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  }, [workouts, cardio, profile.unit]);

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#6B7280] capitalize">
            {formatDateLong(new Date().toISOString())}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#111827] mt-1">
            Votre suivi entraînement & forme
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('scale')}
            className="h-11 px-4 rounded-xl bg-white border border-[#E5E9F0] text-sm font-medium text-[#111827] hover:border-[#111827] inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Bluetooth className="w-4 h-4" />
            Balance
          </button>
          <button
            type="button"
            onClick={onStartWorkout}
            className="h-11 px-4 rounded-xl bg-[#111827] text-white text-sm font-medium hover:bg-[#1F2937] inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Play className="w-4 h-4" />
            Démarrer une séance
          </button>
        </div>
      </div>

      {/* 4-column KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => onNavigate('scale')}
          className="text-left bg-white rounded-2xl border border-[#E5E9F0] p-4 hover:border-[#C5CDD8] transition-colors cursor-pointer"
        >
          <span className="text-xs text-[#6B7280]">Poids actuel</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {latestWeight ? formatWeight(latestWeight.weightKg, profile.unit) : '—'}
          </p>
          <p className="text-xs text-[#6B7280] mt-1">
            Cible {formatWeight(profile.targetWeightKg, profile.unit)}
          </p>
        </button>

        <button
          type="button"
          onClick={onStartWorkout}
          className="text-left bg-white rounded-2xl border border-[#E5E9F0] p-4 hover:border-[#C5CDD8] transition-colors cursor-pointer"
        >
          <span className="text-xs text-[#6B7280]">Séances musculation (7j)</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {weekly.workoutCount}
            <span className="text-sm font-normal text-[#6B7280] ml-1">/ {profile.weeklyWorkoutGoal}</span>
          </p>
          <p className="text-xs text-[#6B7280] mt-1 tabular-nums">
            Volume : {formatWeight(weekly.volumeKg, profile.unit)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('cardio')}
          className="text-left bg-white rounded-2xl border border-[#E5E9F0] p-4 hover:border-[#C5CDD8] transition-colors cursor-pointer"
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
          onClick={() => onNavigate('photos')}
          className="text-left bg-white rounded-2xl border border-[#E5E9F0] p-4 hover:border-[#C5CDD8] transition-colors cursor-pointer"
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

      {/* Main 2-column row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Weight mini trend */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-[#E5E9F0] p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-semibold text-[#111827]">Courbe de poids récente</h2>
            <button
              type="button"
              onClick={() => onNavigate('scale')}
              className="text-xs font-medium text-[#DC3B2A] inline-flex items-center gap-1 hover:underline cursor-pointer"
            >
              Ouvrir la balance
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
            <div className="flex-1 min-h-[210px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={weightChartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <defs>
                    <linearGradient id="dashWtGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#DC3B2A" stopOpacity={0.16} />
                      <stop offset="95%" stopColor="#DC3B2A" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#6B7280' }} />
                  <YAxis domain={['dataMin - 1', 'dataMax + 1']} axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#9CA3AF' }} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 12,
                      border: '1px solid #E5E9F0',
                      fontSize: 12,
                    }}
                    formatter={(val: unknown) => [`${val} ${profile.unit}`, 'Poids']}
                  />
                  <Area type="monotone" dataKey="weight" stroke="#DC3B2A" strokeWidth={2.2} fill="url(#dashWtGrad)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Recent Activity */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-[#E5E9F0] p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-semibold text-[#111827]">Activité récente</h2>
            <button
              type="button"
              onClick={() => onNavigate('cardio')}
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
      </div>

      {/* Featured Pectoraux exercises extracted from user's screenshots */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#111827]">
              Bibliothèque Pectoraux (vos captures)
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Cliquez pour ajouter directement à votre séance active ou parcourir tous les groupes musculaires.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('exercises')}
            className="text-xs font-medium text-[#DC3B2A] inline-flex items-center gap-1 hover:underline shrink-0 cursor-pointer"
          >
            Voir les {exercises.length}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          {chestFeatured.map((ex) => (
            <article
              key={ex.id}
              onClick={() => onQuickAddExercise(ex)}
              className="group bg-white rounded-2xl border border-[#E5E9F0] overflow-hidden cursor-pointer hover:border-[#C5CDD8] transition-colors flex flex-col"
            >
              <div className="aspect-square bg-[#F1F4FB] overflow-hidden">
                <ExerciseImage
                  exercise={ex}
                  className="transition-transform duration-300 group-hover:scale-[1.03]"
                />
              </div>
              <div className="p-3 bg-[#EDF0F5]/75">
                <p className="text-sm font-semibold text-[#111827] truncate">{ex.name}</p>
                <p className="text-xs text-[#6B7280] truncate">Pectoraux · {ex.equipment}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Subtle shortcut banner for Photos */}
      <div className="bg-white rounded-2xl border border-[#E5E9F0] p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#F1F4FB] flex items-center justify-center text-[#111827] shrink-0">
            <Camera className="w-5 h-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-[#111827]">Suivi photographique avant / après</p>
            <p className="text-xs text-[#6B7280]">
              Enregistrez vos photos privées sur cet appareil et comparez-les côte à côte ou avec curseur.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('photos')}
          className="h-10 px-4 rounded-xl border border-[#E5E9F0] text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] whitespace-nowrap cursor-pointer shrink-0"
        >
          Ouvrir l’album
        </button>
      </div>
    </div>
  );
}
