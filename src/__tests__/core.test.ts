import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSessionVolumeKg,
  estimate1RmKg,
  getExerciseProgressionInsight,
} from '../lib/progression.ts';
import { mergeSyncPayloads } from '../lib/mergeSync.ts';
import { buildLocalBackup, parseLocalBackup } from '../lib/localBackup.ts';
import { applyExercisesDelta, buildExercisesDelta } from '../lib/storage.ts';
import { INITIAL_EXERCISES } from '../data/exercises.ts';
import type { DriveSyncPayload } from '../lib/googleDriveSync.ts';
import type { UserProfile, WorkoutSession } from '../types.ts';

const baseProfile: UserProfile = {
  name: 'Test',
  heightCm: 178,
  targetWeightKg: 75,
  unit: 'kg',
  weeklyWorkoutGoal: 4,
  weeklyCardioMinGoal: 120,
};

test('estimate1RmKg computes Epley 1RM accurately and guards invalid inputs', () => {
  assert.equal(estimate1RmKg(100, 1), 100);
  assert.equal(estimate1RmKg(100, 10), 133.3);
  assert.equal(estimate1RmKg(0, 10), 0);
  assert.equal(estimate1RmKg(60, 0), 0);
});

test('computeSessionVolumeKg only counts completed sets', () => {
  const vol = computeSessionVolumeKg([
    {
      sets: [
        { weightKg: 80, reps: 8, completed: true },
        { weightKg: 80, reps: 8, completed: false },
        { weightKg: 50, reps: 10, completed: true },
      ],
    },
  ]);
  assert.equal(vol, 1140);
});

test('getExerciseProgressionInsight bumps weight when avg working reps >= 10', () => {
  const workouts: WorkoutSession[] = [
    {
      id: 'w1',
      name: 'Push',
      startedAt: '2026-12-20T10:00:00Z',
      endedAt: '2026-12-20T11:00:00Z',
      durationSec: 3600,
      totalVolumeKg: 2400,
      exercises: [
        {
          id: 'l1',
          exerciseId: 'bench',
          sets: [
            { id: 's0', weightKg: 40, reps: 12, completed: true, type: 'warmup' },
            { id: 's1', weightKg: 80, reps: 10, completed: true, type: 'working' },
            { id: 's2', weightKg: 80, reps: 10, completed: true, type: 'working' },
          ],
        },
      ],
    },
  ];
  const insight = getExerciseProgressionInsight('bench', workouts);
  assert.ok(insight);
  assert.equal(insight.reason, 'increase-weight');
  assert.equal(insight.suggestedWeightKg, 82.5);
  assert.equal(insight.bestEstimated1RmKg, 106.7);
});

test('getExerciseProgressionInsight bumps reps when below double-progression threshold', () => {
  const workouts: WorkoutSession[] = [
    {
      id: 'w2',
      name: 'Pull',
      startedAt: '2026-12-21T10:00:00Z',
      endedAt: '2026-12-21T11:00:00Z',
      durationSec: 3600,
      totalVolumeKg: 1000,
      exercises: [
        {
          id: 'l2',
          exerciseId: 'row',
          sets: [
            { id: 's1', weightKg: 60, reps: 8, completed: true, type: 'working' },
          ],
        },
      ],
    },
  ];
  const insight = getExerciseProgressionInsight('row', workouts);
  assert.ok(insight);
  assert.equal(insight.reason, 'increase-reps');
  assert.equal(insight.suggestedWeightKg, 60);
  assert.equal(insight.suggestedReps, 9);
});

test('mergeSyncPayloads performs conflict-safe union merge across devices', () => {
  const local: DriveSyncPayload = {
    schemaVersion: 1,
    updatedAt: '2026-12-25T10:00:00Z',
    profile: baseProfile,
    bookmarks: ['a', 'b'],
    workouts: [
      {
        id: 'w_local',
        name: 'Local',
        startedAt: '2026-12-25T09:00:00Z',
        endedAt: '2026-12-25T10:00:00Z',
        durationSec: 3600,
        exercises: [],
        totalVolumeKg: 500,
      },
    ],
    cardio: [],
    weights: [{ id: 'wt1', date: '2026-12-24T08:00:00Z', weightKg: 78, source: 'manual' }],
    photos: [],
    customExercises: [],
    exerciseLastPerformed: { a: '2026-12-20T10:00:00Z' },
  };
  const remote: DriveSyncPayload = {
    schemaVersion: 1,
    updatedAt: '2026-12-26T10:00:00Z',
    profile: { ...baseProfile, weeklyWorkoutGoal: 5 },
    bookmarks: ['b', 'c'],
    workouts: [
      {
        id: 'w_remote',
        name: 'Remote',
        startedAt: '2026-12-26T09:00:00Z',
        endedAt: '2026-12-26T10:00:00Z',
        durationSec: 3000,
        exercises: [],
        totalVolumeKg: 800,
      },
    ],
    cardio: [],
    weights: [{ id: 'wt1', date: '2026-12-26T08:00:00Z', weightKg: 77.5, source: 'manual' }],
    photos: [],
    customExercises: [],
    exerciseLastPerformed: { a: '2026-12-26T10:00:00Z', c: '2026-12-22T10:00:00Z' },
  };

  const { payload, summary } = mergeSyncPayloads(local, remote);
  assert.equal(payload.workouts.length, 2);
  assert.equal(summary.addedFromRemote, 1);
  assert.equal(summary.updatedFromRemote, 1);
  assert.equal(payload.weights[0].weightKg, 77.5);
  assert.deepEqual(payload.bookmarks.sort(), ['a', 'b', 'c']);
  assert.equal(payload.exerciseLastPerformed.a, '2026-12-26T10:00:00Z');
  assert.equal(payload.profile.weeklyWorkoutGoal, 5);
});

test('buildLocalBackup and parseLocalBackup round-trip cleanly and reject invalid input', () => {
  const backup = buildLocalBackup({
    profile: baseProfile,
    exercises: INITIAL_EXERCISES.slice(0, 2),
    bookmarks: ['ex1'],
    workouts: [],
    cardio: [],
    pedometer: [],
    weights: [{ id: 'w1', date: '2026-12-29T08:00:00Z', weightKg: 76, source: 'manual' }],
    glucose: [],
    measurements: [],
    photos: [],
    photoFolders: [],
    templates: [],
  });
  const parsed = parseLocalBackup(JSON.stringify(backup));
  assert.equal(parsed.app, 'Kinetik');
  assert.equal(parsed.weights.length, 1);
  assert.throws(() => parseLocalBackup('not json'));
  assert.throws(() => parseLocalBackup('{}'));
});

test('exercises delta storage keeps custom exercises and overrides without duplicating catalog', () => {
  const sampleBuiltIn = INITIAL_EXERCISES[0];
  const modifiedBuiltIn = {
    ...sampleBuiltIn,
    imageUrl: 'idb:custom-photo-1',
    lastPerformedAt: '2026-12-28T18:00:00Z',
  };
  const customEx = {
    ...sampleBuiltIn,
    id: 'custom-test-exercise',
    name: 'My Custom Lift',
    isCustom: true,
  };
  const input = [customEx, modifiedBuiltIn, ...INITIAL_EXERCISES.slice(1)];
  const delta = buildExercisesDelta(input);
  assert.equal(delta.customExercises.length, 1);
  assert.equal(delta.imageOverrides[sampleBuiltIn.id], 'idb:custom-photo-1');
  assert.equal(delta.lastPerformed[sampleBuiltIn.id], '2026-12-28T18:00:00Z');

  const restored = applyExercisesDelta(delta);
  assert.equal(restored.length, input.length);
  const restoredBuiltIn = restored.find((e) => e.id === sampleBuiltIn.id);
  assert.equal(restoredBuiltIn?.imageUrl, 'idb:custom-photo-1');
  assert.equal(restoredBuiltIn?.lastPerformedAt, '2026-12-28T18:00:00Z');
  assert.ok(restored.some((e) => e.id === 'custom-test-exercise'));
});

test('mergeSyncPayloads preserves live today steps after reinstall and ignores older days', () => {
  const localFreshInstall: DriveSyncPayload = {
    schemaVersion: 1,
    updatedAt: '2027-01-01T16:00:00Z',
    profile: baseProfile,
    bookmarks: [],
    workouts: [],
    cardio: [],
    pedometer: [],
    livePedometer: {
      dateYmd: '2027-01-01',
      steps: 0,
      elapsedSec: 0,
      dailyGoal: 10000,
      customStrideM: null,
      updatedAt: '',
    },
    weights: [],
    photos: [],
    customExercises: [],
    exerciseLastPerformed: {},
  };
  const remoteBackup: DriveSyncPayload = {
    ...localFreshInstall,
    updatedAt: '2027-01-01T15:30:00Z',
    livePedometer: {
      dateYmd: '2027-01-01',
      steps: 6420,
      elapsedSec: 3910,
      dailyGoal: 12000,
      customStrideM: 0.78,
      updatedAt: '2027-01-01T15:30:00Z',
    },
  };

  const mergedSameDay = mergeSyncPayloads(localFreshInstall, remoteBackup);
  assert.equal(mergedSameDay.payload.livePedometer?.steps, 6420);
  assert.equal(mergedSameDay.payload.livePedometer?.elapsedSec, 3910);
  assert.equal(mergedSameDay.payload.livePedometer?.dailyGoal, 12000);
  assert.equal(mergedSameDay.payload.livePedometer?.customStrideM, 0.78);
  assert.equal(mergedSameDay.summary.updatedFromRemote, 1);

  const remoteYesterday: DriveSyncPayload = {
    ...remoteBackup,
    livePedometer: {
      dateYmd: '2026-12-31',
      steps: 9100,
      elapsedSec: 5200,
      dailyGoal: 12000,
      customStrideM: 0.78,
      updatedAt: '2026-12-31T23:50:00Z',
    },
  };
  const mergedDifferentDay = mergeSyncPayloads(localFreshInstall, remoteYesterday);
  assert.equal(mergedDifferentDay.payload.livePedometer?.dateYmd, '2027-01-01');
  assert.equal(mergedDifferentDay.payload.livePedometer?.steps, 0);
  assert.equal(mergedDifferentDay.summary.updatedFromRemote, 0);

  const localHigherSteps: DriveSyncPayload = {
    ...localFreshInstall,
    livePedometer: {
      dateYmd: '2027-01-01',
      steps: 7100,
      elapsedSec: 4100,
      dailyGoal: 10000,
      customStrideM: null,
      updatedAt: '2027-01-01T16:10:00Z',
    },
  };
  const mergedLocalAhead = mergeSyncPayloads(localHigherSteps, remoteBackup);
  assert.equal(mergedLocalAhead.payload.livePedometer?.steps, 7100);
  assert.equal(mergedLocalAhead.payload.livePedometer?.elapsedSec, 4100);
  assert.equal(mergedLocalAhead.payload.livePedometer?.dailyGoal, 10000);
  assert.equal(mergedLocalAhead.summary.updatedFromRemote, 0);
});
