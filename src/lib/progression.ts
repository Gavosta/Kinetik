import type { WorkoutSession, WorkoutSet } from '../types';

export interface ExerciseProgressionInsight {
  exerciseId: string;
  lastSessionDate: string;
  bestWeightKg: number;
  bestReps: number;
  bestEstimated1RmKg: number;
  suggestedWeightKg: number;
  suggestedReps: number;
  reason: 'increase-weight' | 'increase-reps' | 'maintain';
}

/**
 * Epley 1RM formula (capped safely for high reps where accuracy degrades).
 */
export function estimate1RmKg(weightKg: number, reps: number): number {
  if (!Number.isFinite(weightKg) || !Number.isFinite(reps) || weightKg <= 0 || reps <= 0) {
    return 0;
  }
  if (reps === 1) return Math.round(weightKg * 10) / 10;
  const effectiveReps = Math.min(reps, 15);
  return Math.round(weightKg * (1 + effectiveReps / 30) * 10) / 10;
}

export function computeSetVolumeKg(set: Pick<WorkoutSet, 'weightKg' | 'reps' | 'completed'>): number {
  if (!set.completed || !Number.isFinite(set.weightKg) || !Number.isFinite(set.reps)) return 0;
  if (set.weightKg <= 0 || set.reps <= 0) return 0;
  return set.weightKg * set.reps;
}

export function computeSessionVolumeKg(
  exercises: Array<{ sets: Array<Pick<WorkoutSet, 'weightKg' | 'reps' | 'completed'>> }>
): number {
  let total = 0;
  for (const log of exercises) {
    for (const s of log.sets) {
      total += computeSetVolumeKg(s);
    }
  }
  return Math.round(total);
}

/**
 * Computes progressive overload guidance from the most recent completed session containing an exercise.
 */
export function getExerciseProgressionInsight(
  exerciseId: string,
  workouts: WorkoutSession[]
): ExerciseProgressionInsight | null {
  const sorted = [...workouts].sort((a, b) => b.endedAt.localeCompare(a.endedAt));
  let best1Rm = 0;
  let lastMatch: { date: string; workingSets: WorkoutSet[] } | null = null;

  for (const session of sorted) {
    const log = session.exercises.find((item) => item.exerciseId === exerciseId);
    if (!log) continue;
    const completedWorking = log.sets.filter(
      (s) => s.completed && s.type !== 'warmup' && s.reps > 0
    );
    if (completedWorking.length === 0) continue;

    for (const s of completedWorking) {
      const est = estimate1RmKg(s.weightKg, s.reps);
      if (est > best1Rm) best1Rm = est;
    }

    if (!lastMatch) {
      lastMatch = { date: session.endedAt, workingSets: completedWorking };
    }
  }

  if (!lastMatch) return null;

  // Pick the top working set (highest weight, tie-broken by reps)
  const topSet = [...lastMatch.workingSets].sort(
    (a, b) => b.weightKg - a.weightKg || b.reps - a.reps
  )[0];

  const avgReps =
    lastMatch.workingSets.reduce((sum, s) => sum + s.reps, 0) /
    lastMatch.workingSets.length;

  const increment = topSet.weightKg >= 40 ? 2.5 : topSet.weightKg > 0 ? 1.25 : 0;

  // Simple double progression: once avg reps >= 10, bump load; otherwise aim for +1 rep
  if (topSet.weightKg > 0 && avgReps >= 10 && lastMatch.workingSets.length >= 2) {
    const nextWeight = Math.round((topSet.weightKg + increment) * 100) / 100;
    return {
      exerciseId,
      lastSessionDate: lastMatch.date,
      bestWeightKg: topSet.weightKg,
      bestReps: topSet.reps,
      bestEstimated1RmKg: best1Rm,
      suggestedWeightKg: nextWeight,
      suggestedReps: Math.max(6, Math.round(avgReps) - 2),
      reason: 'increase-weight',
    };
  }

  if (topSet.reps < 12) {
    return {
      exerciseId,
      lastSessionDate: lastMatch.date,
      bestWeightKg: topSet.weightKg,
      bestReps: topSet.reps,
      bestEstimated1RmKg: best1Rm,
      suggestedWeightKg: topSet.weightKg,
      suggestedReps: topSet.reps + 1,
      reason: 'increase-reps',
    };
  }

  return {
    exerciseId,
    lastSessionDate: lastMatch.date,
    bestWeightKg: topSet.weightKg,
    bestReps: topSet.reps,
    bestEstimated1RmKg: best1Rm,
    suggestedWeightKg: topSet.weightKg,
    suggestedReps: topSet.reps,
    reason: 'maintain',
  };
}
