import type { CardioSession, Exercise, MuscleGroup, WorkoutSession } from '../../types';
import { calcEpley1RM } from '../../lib/utils';

export const PEDOMETER_WORKOUT_MIN_STEPS = 10_000;

/** Returns true for cardio sessions automatically mirrored from the pedometer. */
export function isPedometerCardioSession(c: CardioSession): boolean {
  return (
    c.id.startsWith('cardio_auto_') ||
    Boolean(c.notes && /^Podomètre\s+(automatique|intégré)\b/i.test(c.notes.trim()))
  );
}

/** Extracts step count from a mirrored pedometer cardio session note if available. */
export function parsePedometerCardioSteps(c: CardioSession): number {
  if (!c.notes) return 0;
  const match = c.notes.match(/([\d\s\u00a0\u202f.,]+)\s*pas\b/i);
  if (!match) return 0;
  const digits = match[1].replace(/[^\d]/g, '');
  const n = Number.parseInt(digits, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function startOfDayLocal(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Returns Monday 00:00:00 local time for the ISO week containing `d`. */
export function startOfIsoWeek(d: Date): Date {
  const day = d.getDay(); // 0=Sun..6=Sat
  const diff = (day + 6) % 7; // Mon=0..Sun=6
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - diff);
}

export function dateKeyLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function weekKeyLocal(d: Date): string {
  return dateKeyLocal(startOfIsoWeek(d));
}

export function formatCompactDuration(seconds: number): string {
  const totalMins = Math.round(seconds / 60);
  if (totalMins < 60) return `${totalMins}m`;
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function formatRecordDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export const STREAK_MIN_WORKOUTS_PER_WEEK = 3;

export function computeWeeklyStreak(workouts: WorkoutSession[], now = new Date()): number {
  const countsByWeek = new Map<string, number>();
  for (const w of workouts) {
    const key = weekKeyLocal(new Date(w.endedAt));
    countsByWeek.set(key, (countsByWeek.get(key) ?? 0) + 1);
  }
  if (countsByWeek.size === 0) return 0;

  const isWeekQualified = (wkKey: string) =>
    (countsByWeek.get(wkKey) ?? 0) >= STREAK_MIN_WORKOUTS_PER_WEEK;

  let cursor = startOfIsoWeek(now);
  // Keep streak alive during the current week while working toward 3 sessions
  if (!isWeekQualified(dateKeyLocal(cursor))) {
    cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() - 7);
    if (!isWeekQualified(dateKeyLocal(cursor))) return 0;
  }

  let streak = 0;
  while (isWeekQualified(dateKeyLocal(cursor))) {
    streak += 1;
    cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() - 7);
  }
  return streak;
}

export interface WeeklySummary {
  streakWeeks: number;
  count: number;
  durationSec: number;
  volumeKg: number;
  deltaCount: number;
  deltaDurationSec: number;
  deltaVolumeKg: number;
  prevCount: number;
  prevDurationSec: number;
  prevVolumeKg: number;
  weekWorkouts: WorkoutSession[];
}

export function computeWeeklySummary(workouts: WorkoutSession[], now = new Date()): WeeklySummary {
  const thisMon = startOfIsoWeek(now);
  const nextMon = new Date(thisMon.getFullYear(), thisMon.getMonth(), thisMon.getDate() + 7);
  const prevMon = new Date(thisMon.getFullYear(), thisMon.getMonth(), thisMon.getDate() - 7);

  const weekWorkouts = workouts.filter((w) => {
    const t = new Date(w.endedAt).getTime();
    return t >= thisMon.getTime() && t < nextMon.getTime();
  });
  const prevWorkouts = workouts.filter((w) => {
    const t = new Date(w.endedAt).getTime();
    return t >= prevMon.getTime() && t < thisMon.getTime();
  });

  const count = weekWorkouts.length;
  const durationSec = weekWorkouts.reduce((acc, w) => acc + w.durationSec, 0);
  const volumeKg = weekWorkouts.reduce((acc, w) => acc + w.totalVolumeKg, 0);

  const prevCount = prevWorkouts.length;
  const prevDurationSec = prevWorkouts.reduce((acc, w) => acc + w.durationSec, 0);
  const prevVolumeKg = prevWorkouts.reduce((acc, w) => acc + w.totalVolumeKg, 0);

  return {
    streakWeeks: computeWeeklyStreak(workouts, now),
    count,
    durationSec,
    volumeKg,
    deltaCount: count - prevCount,
    deltaDurationSec: durationSec - prevDurationSec,
    deltaVolumeKg: volumeKg - prevVolumeKg,
    prevCount,
    prevDurationSec,
    prevVolumeKg,
    weekWorkouts: [...weekWorkouts].sort((a, b) => b.endedAt.localeCompare(a.endedAt)),
  };
}

export interface CalendarDayCell {
  date: Date;
  key: string;
  dayNum: number;
  inMonth: boolean;
  isToday: boolean;
  workouts: WorkoutSession[];
}

export interface CalendarWeekRow {
  weekKey: string;
  days: CalendarDayCell[];
  workoutCount: number;
  isCurrentWeek: boolean;
  streakBadge: number | null;
}

export function buildCalendarMonth(
  year: number,
  month: number,
  workouts: WorkoutSession[],
  activeStreakWeeks: number,
  now = new Date()
): { weeks: CalendarWeekRow[]; monthWorkoutCount: number; monthLabel: string } {
  const byDay = new Map<string, WorkoutSession[]>();
  const activeWeeks = new Set<string>();
  for (const w of workouts) {
    const dt = new Date(w.endedAt);
    const k = dateKeyLocal(dt);
    const arr = byDay.get(k);
    if (arr) arr.push(w);
    else byDay.set(k, [w]);
    activeWeeks.add(weekKeyLocal(dt));
  }

  const todayKey = dateKeyLocal(now);
  const currentWeekKey = weekKeyLocal(now);

  const firstOfMonth = new Date(year, month, 1);
  const lastOfMonth = new Date(year, month + 1, 0);
  const gridStart = startOfIsoWeek(firstOfMonth);

  const weeks: CalendarWeekRow[] = [];
  let monthWorkoutCount = 0;
  let cursor = new Date(gridStart);

  while (cursor <= lastOfMonth || weeks.length < 5) {
    const days: CalendarDayCell[] = [];
    const wkKey = dateKeyLocal(cursor);
    let wkCount = 0;

    for (let i = 0; i < 7; i++) {
      const d = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + i);
      const key = dateKeyLocal(d);
      const dayWorkouts = byDay.get(key) ?? [];
      const inMonth = d.getMonth() === month;
      if (inMonth) monthWorkoutCount += dayWorkouts.length;
      wkCount += dayWorkouts.length;

      days.push({
        date: d,
        key,
        dayNum: d.getDate(),
        inMonth,
        isToday: key === todayKey,
        workouts: dayWorkouts,
      });
    }

    const isCurrentWeek = wkKey === currentWeekKey;
    const qualifiedWeek = wkCount >= STREAK_MIN_WORKOUTS_PER_WEEK;
    weeks.push({
      weekKey: wkKey,
      days,
      workoutCount: wkCount,
      isCurrentWeek,
      streakBadge: isCurrentWeek
        ? activeStreakWeeks
        : qualifiedWeek
        ? 1
        : null,
    });

    cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 7);
    if (cursor > lastOfMonth && weeks.length >= 5) break;
  }

  const rawLabel = firstOfMonth.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const monthLabel = rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1);

  return { weeks, monthWorkoutCount, monthLabel };
}

export interface RadarAxisMeta {
  id: MuscleGroup;
  label: string;
  iconSrc: string;
}

/** 11 anatomical axes matching the radar chart clockwise from top (12 o'clock). */
export const RADAR_MUSCLE_AXES: RadarAxisMeta[] = [
  { id: 'pectoraux', label: 'Pectoraux', iconSrc: '/assets/muscles/pectoraux.png' },
  { id: 'epaules', label: 'Épaules', iconSrc: '/assets/muscles/epaules.png' },
  { id: 'triceps', label: 'Triceps', iconSrc: '/assets/muscles/triceps.png' },
  { id: 'dos', label: 'Dos', iconSrc: '/assets/muscles/dos.png' },
  { id: 'biceps', label: 'Biceps', iconSrc: '/assets/muscles/biceps.png' },
  { id: 'avant-bras', label: 'Avant-bras', iconSrc: '/assets/muscles/avant-bras.png' },
  { id: 'abdos', label: 'Abdos', iconSrc: '/assets/muscles/abdos.png' },
  { id: 'quadriceps', label: 'Quadriceps', iconSrc: '/assets/muscles/quadriceps.png' },
  { id: 'ischio-jambiers', label: 'Ischio-jambiers', iconSrc: '/assets/muscles/ischio-jambiers.png' },
  { id: 'hanches', label: 'Hanches', iconSrc: '/assets/muscles/hanches.png' },
  { id: 'mollets', label: 'Mollets', iconSrc: '/assets/muscles/mollets.png' },
];

export interface MuscleMonthStat {
  id: MuscleGroup;
  label: string;
  iconSrc: string;
  sets: number;
  volumeKg: number;
}

function normalizeToken(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function mapSecondaryMuscleToGroup(raw: string): MuscleGroup | null {
  const t = normalizeToken(raw);
  if (!t || t === 'bras' || t.includes('cardiovasculaire') || t.includes('recuperation')) {
    return null;
  }
  if (t.includes('pector')) return 'pectoraux';
  if (t.includes('deltoid') || t.includes('epaule') || t.includes('coiffe des rotateurs')) {
    return 'epaules';
  }
  if (t.includes('tricep')) return 'triceps';
  if (t.includes('avant-bras') || t.includes('brachiorad')) return 'avant-bras';
  if (t.includes('bicep') || t === 'brachial') return 'biceps';
  if (
    t.includes('abdo') ||
    t.includes('gainage') ||
    t.includes('oblique') ||
    t.includes('sangle') ||
    t.includes('grand droit') ||
    t.includes('transverse')
  ) {
    return 'abdos';
  }
  if (
    t.includes('quadri') ||
    t.includes('droit femoral') ||
    t.includes('vaste lateral') ||
    t.includes('vaste medial')
  ) {
    return 'quadriceps';
  }
  if (t.includes('ischio')) return 'ischio-jambiers';
  if (
    t.includes('fessier') ||
    t.includes('hanche') ||
    t.includes('adducteur') ||
    t.includes('abducteur')
  ) {
    return 'hanches';
  }
  if (t.includes('mollet') || t.includes('cheville')) return 'mollets';
  if (
    t.includes('dos') ||
    t.includes('dorsal') ||
    t.includes('grand rond') ||
    t.includes('trapez') ||
    t.includes('lombair') ||
    t.includes('lombes') ||
    t.includes('rhomboid') ||
    t.includes('thoracique')
  ) {
    return 'dos';
  }
  if (t.includes('cou') || t.includes('cervic')) return 'cou';
  return null;
}

export function computeMonthlyMuscleSets(
  workouts: WorkoutSession[],
  exercises: Exercise[],
  year?: number,
  month?: number,
  options?: { days?: number }
): { radarStats: MuscleMonthStat[]; allStats: MuscleMonthStat[]; maxSets: number; totalSets: number } {
  const exById = new Map(exercises.map((e) => [e.id, e]));
  const setsMap = new Map<MuscleGroup, number>();
  const volMap = new Map<MuscleGroup, number>();

  let cutoffMs: number | null = null;
  if (options?.days && options.days > 0) {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (options.days - 1));
    cutoffMs = start.getTime();
  }

  for (const w of workouts) {
    const dt = new Date(w.endedAt);
    if (cutoffMs !== null && dt.getTime() < cutoffMs) continue;
    if (year !== undefined && month !== undefined) {
      if (dt.getFullYear() !== year || dt.getMonth() !== month) continue;
    }
    for (const log of w.exercises) {
      const ex = exById.get(log.exerciseId);
      if (!ex) continue;

      // Deduplicate mapped secondary muscle groups and exclude primary muscle
      const secondaryGroups = new Set<MuscleGroup>();
      if (Array.isArray(ex.secondaryMuscles)) {
        for (const raw of ex.secondaryMuscles) {
          const mapped = mapSecondaryMuscleToGroup(raw);
          if (mapped && mapped !== ex.muscleGroup) {
            secondaryGroups.add(mapped);
          }
        }
      }

      for (const s of log.sets) {
        if (!s.completed || s.type === 'warmup') continue;
        const setVol = s.weightKg * s.reps;
        setsMap.set(ex.muscleGroup, (setsMap.get(ex.muscleGroup) ?? 0) + 1);
        volMap.set(ex.muscleGroup, (volMap.get(ex.muscleGroup) ?? 0) + setVol);

        for (const secGroup of secondaryGroups) {
          setsMap.set(secGroup, (setsMap.get(secGroup) ?? 0) + 0.5);
          volMap.set(secGroup, (volMap.get(secGroup) ?? 0) + setVol * 0.5);
        }
      }
    }
  }

  const roundHalf = (n: number) => Math.round(n * 10) / 10;

  const radarStats: MuscleMonthStat[] = RADAR_MUSCLE_AXES.map((axis) => ({
    ...axis,
    sets: roundHalf(setsMap.get(axis.id) ?? 0),
    volumeKg: volMap.get(axis.id) ?? 0,
  }));

  const couStat: MuscleMonthStat = {
    id: 'cou',
    label: 'Cou',
    iconSrc: '/assets/muscles/cou.png',
    sets: roundHalf(setsMap.get('cou') ?? 0),
    volumeKg: volMap.get('cou') ?? 0,
  };

  const allStats = [...radarStats, couStat];
  const maxSets = Math.max(0, ...radarStats.map((s) => s.sets));
  const totalSets = roundHalf(allStats.reduce((acc, s) => acc + s.sets, 0));

  return { radarStats, allStats, maxSets, totalSets };
}

export interface RecordHistoryPoint {
  date: string;
  weightKg: number;
  reps: number;
  setNumber: number;
  setsCount: number;
  estimated1RM: number;
}

export interface PersonalRecordItem {
  exerciseId: string;
  exercise: Exercise;
  bestWeightKg: number;
  bestReps: number;
  bestSetNumber: number;
  bestSessionSetsCount: number;
  bestDate: string;
  estimated1RM: number;
  history: RecordHistoryPoint[];
}

export function computePersonalRecords(
  workouts: WorkoutSession[],
  exercises: Exercise[]
): PersonalRecordItem[] {
  const exById = new Map(exercises.map((e) => [e.id, e]));
  const map = new Map<
    string,
    {
      exercise: Exercise;
      bestWeightKg: number;
      bestReps: number;
      bestSetNumber: number;
      bestSessionSetsCount: number;
      bestDate: string;
      estimated1RM: number;
      history: RecordHistoryPoint[];
    }
  >();

  const sortedWorkouts = [...workouts].sort((a, b) => a.endedAt.localeCompare(b.endedAt));

  for (const w of sortedWorkouts) {
    for (const log of w.exercises) {
      const ex = exById.get(log.exerciseId);
      if (!ex) continue;

      let sessionBestWeight = -1;
      let sessionBestReps = 0;
      let sessionBestSetNumber = 0;
      let sessionSetsCount = 0;

      for (const s of log.sets) {
        if (!s.completed || s.type === 'warmup' || s.weightKg <= 0 || s.reps <= 0) continue;
        sessionSetsCount += 1;
        if (
          s.weightKg > sessionBestWeight ||
          (s.weightKg === sessionBestWeight && s.reps > sessionBestReps)
        ) {
          sessionBestWeight = s.weightKg;
          sessionBestReps = s.reps;
          sessionBestSetNumber = sessionSetsCount;
        }
      }

      if (sessionBestWeight <= 0) continue;

      const session1RM = calcEpley1RM(sessionBestWeight, sessionBestReps);
      const existing = map.get(ex.id);
      if (!existing) {
        map.set(ex.id, {
          exercise: ex,
          bestWeightKg: sessionBestWeight,
          bestReps: sessionBestReps,
          bestSetNumber: sessionBestSetNumber,
          bestSessionSetsCount: sessionSetsCount,
          bestDate: w.endedAt,
          estimated1RM: session1RM,
          history: [
            {
              date: w.endedAt,
              weightKg: sessionBestWeight,
              reps: sessionBestReps,
              setNumber: sessionBestSetNumber,
              setsCount: sessionSetsCount,
              estimated1RM: session1RM,
            },
          ],
        });
      } else {
        existing.history.push({
          date: w.endedAt,
          weightKg: sessionBestWeight,
          reps: sessionBestReps,
          setNumber: sessionBestSetNumber,
          setsCount: sessionSetsCount,
          estimated1RM: session1RM,
        });
        if (
          sessionBestWeight > existing.bestWeightKg ||
          (sessionBestWeight === existing.bestWeightKg && sessionBestReps > existing.bestReps)
        ) {
          existing.bestWeightKg = sessionBestWeight;
          existing.bestReps = sessionBestReps;
          existing.bestSetNumber = sessionBestSetNumber;
          existing.bestSessionSetsCount = sessionSetsCount;
          existing.bestDate = w.endedAt;
          existing.estimated1RM = session1RM;
        }
      }
    }
  }

  return Array.from(map.entries())
    .map(([exerciseId, val]) => ({ exerciseId, ...val }))
    .sort((a, b) => b.bestDate.localeCompare(a.bestDate));
}
