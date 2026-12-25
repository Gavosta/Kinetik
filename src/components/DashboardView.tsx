import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Bluetooth, Dumbbell } from 'lucide-react';
import type {
  AppTab,
  CardioSession,
  Exercise,
  PedometerEntry,
  ProgressPhoto,
  UserProfile,
  WeightEntry,
  WorkoutSession,
} from '../types';
import { computeWeeklySummary } from './dashboard/dashboardStats';
import { WeeklySummaryCard } from './dashboard/WeeklySummaryCard';
import { MonthlyCalendarCard } from './dashboard/MonthlyCalendarCard';
import { MuscleRadarCard } from './dashboard/MuscleRadarCard';
import { PersonalRecordsCard } from './dashboard/PersonalRecordsCard';
import {
  formatDateShort,
  formatDurationWords,
  formatWeight,
  kgToUnit,
} from '../lib/utils';

interface DashboardViewProps {
  profile: UserProfile;
  exercises: Exercise[];
  workouts: WorkoutSession[];
  cardio: CardioSession[];
  pedometer: PedometerEntry[];
  weights: WeightEntry[];
  photos: ProgressPhoto[];
  onNavigate: (tab: AppTab) => void;
  onStartWorkout: () => void;
  onDeleteWorkoutSets: (targets: Array<{ workoutId: string; logId: string; setId: string }>) => void;
}

export function DashboardView({
  profile,
  exercises,
  workouts,
  cardio,
  pedometer,
  weights,
  photos,
  onNavigate,
  onStartWorkout,
  onDeleteWorkoutSets,
}: DashboardViewProps) {
  const [viewDate, setViewDate] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });

  const weeklySummary = useMemo(() => computeWeeklySummary(workouts), [workouts]);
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
    const dCutoff = new Date();
    dCutoff.setHours(0, 0, 0, 0);
    dCutoff.setDate(dCutoff.getDate() - 6);
    const cutoffYmd = `${dCutoff.getFullYear()}-${String(dCutoff.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(dCutoff.getDate()).padStart(2, '0')}`;
    const wk = workouts.filter((w) => new Date(w.endedAt).getTime() >= cutoff);
    const cd = cardio.filter((c) => new Date(c.date).getTime() >= cutoff);
    const pd = pedometer.filter((p) => p.date >= cutoffYmd);
    return {
      workoutCount: wk.length,
      volumeKg: wk.reduce((acc, w) => acc + w.totalVolumeKg, 0),
      cardioMin:
        Math.round(cd.reduce((acc, c) => acc + c.durationSec, 0) / 60) +
        pd.reduce((acc, p) => acc + p.durationMin, 0),
    };
  }, [workouts, cardio, pedometer]);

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
    <div className="space-y-5">
      {/* Weekly summary with flame streak and deltas */}
      <WeeklySummaryCard
        summary={weeklySummary}
        unit={profile.unit}
        onStartWorkout={onStartWorkout}
      />

      {/* Monthly calendar + Muscle radar */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
        <MonthlyCalendarCard
          year={viewDate.year}
          month={viewDate.month}
          workouts={workouts}
          cardio={cardio}
          pedometer={pedometer}
          weights={weights}
          exercises={exercises}
          activeStreakWeeks={weeklySummary.streakWeeks}
          unit={profile.unit}
          onChangeMonth={(year, month) => setViewDate({ year, month })}
          onStartWorkout={onStartWorkout}
        />
        <MuscleRadarCard
          year={viewDate.year}
          month={viewDate.month}
          workouts={workouts}
          exercises={exercises}
          unit={profile.unit}
        />
      </div>

      {/* Personal records */}
      <PersonalRecordsCard
        workouts={workouts}
        exercises={exercises}
        unit={profile.unit}
        onStartWorkout={onStartWorkout}
        onDeleteWorkoutSets={onDeleteWorkoutSets}
      />

      {/* 4-column KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => onNavigate('scale')}
          className="text-left bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-4 hover:border-[#C5CDD8] hover:shadow-[0_4px_12px_rgba(17,24,39,0.05)] transition-all duration-200 cursor-pointer"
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
          className="text-left bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-4 hover:border-[#C5CDD8] hover:shadow-[0_4px_12px_rgba(17,24,39,0.05)] transition-all duration-200 cursor-pointer"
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
          className="text-left bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-4 hover:border-[#C5CDD8] hover:shadow-[0_4px_12px_rgba(17,24,39,0.05)] transition-all duration-200 cursor-pointer"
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
          className="text-left bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-4 hover:border-[#C5CDD8] hover:shadow-[0_4px_12px_rgba(17,24,39,0.05)] transition-all duration-200 cursor-pointer"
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
        <div className="lg:col-span-7 bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 flex flex-col">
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
        <div className="lg:col-span-5 bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 flex flex-col">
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
    </div>
  );
}
