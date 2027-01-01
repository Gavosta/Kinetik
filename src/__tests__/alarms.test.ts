import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUpcomingSchedule,
  createDefaultAlarm,
  detectUpcomingConflicts,
  formatAlarmTimeDisplay,
  formatRecurrenceSummary,
  getNextAlarmOccurrence,
  isAlarmActiveOnDate,
  normalizeAlarmTime,
  parseHHMM,
} from '../lib/alarmSchedule.ts';
import { applyNativeAlarmUpdates } from '../lib/nativeAlarm.ts';
import { mergeSyncPayloads } from '../lib/mergeSync.ts';
import type { DriveSyncPayload } from '../lib/googleDriveSync.ts';

test('bi-weekly alarm anchored on 2024-08-05 matches alternating Mon-Fri weeks exactly', () => {
  const alarm = createDefaultAlarm({
    time: '05:30',
    note: 'Avec enfants',
    startDate: '2024-08-05', // Monday
    recurrencePreset: 'advanced',
    advancedRecurrence: {
      interval: 2,
      unit: 'weeks',
      daysOfWeek: [1, 2, 3, 4, 5],
      endType: 'never',
    },
  });

  // Week 0 (Aug 5-9, 2024) -> ON Mon-Fri, OFF Sat-Sun
  assert.equal(isAlarmActiveOnDate(alarm, '2024-08-05'), true);
  assert.equal(isAlarmActiveOnDate(alarm, '2024-08-09'), true);
  assert.equal(isAlarmActiveOnDate(alarm, '2024-08-10'), false);

  // Week 1 (Aug 12-16, 2024) -> OFF
  assert.equal(isAlarmActiveOnDate(alarm, '2024-08-12'), false);
  assert.equal(isAlarmActiveOnDate(alarm, '2024-08-16'), false);

  // Week 2 (Aug 19-23, 2024) -> ON
  assert.equal(isAlarmActiveOnDate(alarm, '2024-08-19'), true);
  assert.equal(isAlarmActiveOnDate(alarm, '2024-08-23'), true);

  // Before start date -> OFF
  assert.equal(isAlarmActiveOnDate(alarm, '2024-07-22'), false);

  assert.equal(
    formatRecurrenceSummary(alarm),
    'Toutes les 2 semaines le lun., mar., mer., jeu., ven.'
  );
});

test('skippedDates suppresses only the skipped occurrence and advances next trigger', () => {
  const alarm = createDefaultAlarm({
    time: '06:00',
    startDate: '2027-01-01',
    recurrencePreset: 'daily',
    skippedDates: ['2027-01-02'],
  });

  assert.equal(isAlarmActiveOnDate(alarm, '2027-01-01'), true);
  assert.equal(isAlarmActiveOnDate(alarm, '2027-01-02'), false);
  assert.equal(isAlarmActiveOnDate(alarm, '2027-01-03'), true);

  const next = getNextAlarmOccurrence(alarm, new Date(2027, 0, 1, 8, 0, 0));
  assert.ok(next);
  assert.equal(next.dateYmd, '2027-01-03');
});

test('monthly dayOfMonth clamps end-of-month dates and supports weekdayOfMonth', () => {
  const monthEnd = createDefaultAlarm({
    startDate: '2027-01-31',
    recurrencePreset: 'advanced',
    advancedRecurrence: {
      interval: 1,
      unit: 'months',
      monthMode: 'dayOfMonth',
      endType: 'never',
    },
  });
  assert.equal(isAlarmActiveOnDate(monthEnd, '2027-01-31'), true);
  assert.equal(isAlarmActiveOnDate(monthEnd, '2027-02-28'), true);
  assert.equal(isAlarmActiveOnDate(monthEnd, '2027-03-31'), true);

  const firstMonday = createDefaultAlarm({
    startDate: '2027-01-04', // 1st Monday of Jan 2027
    recurrencePreset: 'advanced',
    advancedRecurrence: {
      interval: 1,
      unit: 'months',
      monthMode: 'weekdayOfMonth',
      endType: 'never',
    },
  });
  assert.equal(isAlarmActiveOnDate(firstMonday, '2027-02-01'), true); // 1st Monday of Feb 2027
  assert.equal(isAlarmActiveOnDate(firstMonday, '2027-02-04'), false);
});

test('end conditions stop alarms after until date or max occurrence count', () => {
  const untilAlarm = createDefaultAlarm({
    startDate: '2027-01-01',
    recurrencePreset: 'advanced',
    advancedRecurrence: {
      interval: 1,
      unit: 'days',
      endType: 'until',
      endDate: '2027-01-03',
    },
  });
  assert.equal(isAlarmActiveOnDate(untilAlarm, '2027-01-03'), true);
  assert.equal(isAlarmActiveOnDate(untilAlarm, '2027-01-04'), false);

  const countAlarm = createDefaultAlarm({
    startDate: '2027-01-01',
    recurrencePreset: 'advanced',
    firedCount: 3,
    advancedRecurrence: {
      interval: 1,
      unit: 'days',
      endType: 'count',
      endCount: 3,
    },
  });
  assert.equal(getNextAlarmOccurrence(countAlarm, new Date(2027, 0, 2, 0, 0, 0)), null);
});

test('detectUpcomingConflicts identifies two alarms firing at the same date and time', () => {
  const a1 = createDefaultAlarm({
    id: 'a1',
    note: 'Avec enfants',
    time: '05:30',
    startDate: '2027-01-04',
    recurrencePreset: 'daily',
  });
  const a2 = createDefaultAlarm({
    id: 'a2',
    note: 'Sport',
    time: '05:30',
    startDate: '2027-01-04',
    recurrencePreset: 'daily',
  });
  const conflicts = detectUpcomingConflicts([a1, a2], new Date(2027, 0, 4, 0, 0, 0), 3);
  assert.equal(conflicts.length, 3);
  assert.deepEqual(conflicts[0].alarmIds.sort(), ['a1', 'a2']);

  const schedule = buildUpcomingSchedule([a1, a2], new Date(2027, 0, 4, 0, 0, 0), 2);
  assert.equal(schedule.length, 2);
  assert.equal(schedule[0].alarms.length, 2);
});

test('formatAlarmTimeDisplay respects 12h AMdroid style and 24h AM/PM format', () => {
  assert.equal(formatAlarmTimeDisplay('05:30', '12h'), '5 h 30 a.m.');
  assert.equal(formatAlarmTimeDisplay('13:00', '12h'), '1 h 00 p.m.');
  assert.equal(formatAlarmTimeDisplay('14:40', '24h'), '14:40 PM');
});

test('applyNativeAlarmUpdates increments firedCount, disables once alarms, and deletes autoDelete alarms', () => {
  const a1 = createDefaultAlarm({ id: 'fired-once', enabled: true, firedCount: 0, recurrencePreset: 'once' });
  const a2 = createDefaultAlarm({ id: 'auto-del', enabled: true, autoDeleteAfterUse: true });
  const a3 = createDefaultAlarm({ id: 'keep', enabled: true, firedCount: 2, recurrencePreset: 'daily' });

  const { alarms, changed } = applyNativeAlarmUpdates([a1, a2, a3], [
    { id: 'fired-once', action: 'fired', firedCount: 1, lastFiredDate: '2027-01-01', disabled: true },
    { id: 'auto-del', action: 'delete', dateYmd: '2027-01-01' },
    { id: 'keep', action: 'fired', firedCount: 3, lastFiredDate: '2027-01-01', disabled: false },
  ]);

  assert.equal(changed, true);
  assert.equal(alarms.length, 2);
  const onceAfter = alarms.find((a) => a.id === 'fired-once');
  assert.ok(onceAfter);
  assert.equal(onceAfter.enabled, false);
  assert.equal(onceAfter.firedCount, 1);
  assert.equal(onceAfter.lastFiredDate, '2027-01-01');
  const keepAfter = alarms.find((a) => a.id === 'keep');
  assert.ok(keepAfter);
  assert.equal(keepAfter.enabled, true);
  assert.equal(keepAfter.firedCount, 3);
});

test('mergeSyncPayloads merges alarms and prefers newer profile, layout, and settings', () => {
  const baseAlarmLocal = createDefaultAlarm({
    id: 'alm-1',
    time: '06:00',
    note: 'Local',
    updatedAt: '2027-01-01T08:00:00.000Z',
  });
  const baseAlarmRemoteUpdated = createDefaultAlarm({
    id: 'alm-1',
    time: '06:30',
    note: 'Remote updated',
    updatedAt: '2027-01-01T10:00:00.000Z',
  });
  const remoteOnlyAlarm = createDefaultAlarm({
    id: 'alm-2',
    time: '07:15',
    note: 'Remote new',
    updatedAt: '2027-01-01T09:00:00.000Z',
  });

  const local: DriveSyncPayload = {
    schemaVersion: 1,
    updatedAt: '2027-01-01T08:00:00.000Z',
    profile: {
      name: 'A',
      unit: 'kg',
      timeFormat: '24h',
      theme: 'light',
      heightCm: 175,
      targetWeightKg: 75,
      weeklyWorkoutGoal: 4,
      weeklyCardioMinGoal: 150,
    },
    bookmarks: [],
    workouts: [],
    cardio: [],
    weights: [],
    photos: [],
    customExercises: [],
    exerciseLastPerformed: {},
    alarms: [baseAlarmLocal],
    settings: {
      glucoseAutoDetect: false,
      cardioAlarmPrefs: { soundId: 'classic', customSoundName: null, volume: 0.7, vibrate: true, autoStopOnEnd: true },
    },
  };

  const remote: DriveSyncPayload = {
    schemaVersion: 1,
    updatedAt: '2027-01-01T11:00:00.000Z',
    profile: {
      name: 'A',
      unit: 'lbs',
      timeFormat: '12h',
      theme: 'dark',
      heightCm: 175,
      targetWeightKg: 75,
      weeklyWorkoutGoal: 4,
      weeklyCardioMinGoal: 150,
    },
    bookmarks: [],
    workouts: [],
    cardio: [],
    weights: [],
    photos: [],
    customExercises: [],
    exerciseLastPerformed: {},
    alarms: [baseAlarmRemoteUpdated, remoteOnlyAlarm],
    settings: {
      glucoseAutoDetect: true,
      cardioAlarmPrefs: { soundId: 'bell', customSoundName: null, volume: 0.9, vibrate: false, autoStopOnEnd: true },
    },
  };

  const { payload, summary } = mergeSyncPayloads(local, remote);
  assert.equal(summary.addedFromRemote, 1);
  assert.equal(summary.updatedFromRemote, 1);
  assert.equal(payload.alarms?.length, 2);
  assert.equal(payload.alarms?.[0].note, 'Remote updated');
  assert.equal(payload.alarms?.[1].note, 'Remote new');
  assert.equal(payload.profile.theme, 'dark');
  assert.equal(payload.profile.timeFormat, '12h');
  assert.equal(payload.settings?.glucoseAutoDetect, true);
  assert.equal(payload.settings?.cardioAlarmPrefs?.soundId, 'bell');
});

test('mergeSyncPayloads respects deletedAlarmIds tombstones and preserves newer updates', () => {
  const baseProfile = {
    name: 'A',
    unit: 'kg' as const,
    timeFormat: '24h' as const,
    theme: 'light' as const,
    heightCm: 175,
    targetWeightKg: 75,
    weeklyWorkoutGoal: 4,
    weeklyCardioMinGoal: 150,
  };

  const remoteDeletedOld = createDefaultAlarm({
    id: 'alm-del',
    time: '06:00',
    note: 'Deleted locally',
    updatedAt: '2027-01-01T08:00:00.000Z',
  });
  const remoteResurrected = createDefaultAlarm({
    id: 'alm-recreated',
    time: '07:00',
    note: 'Updated after tombstone',
    updatedAt: '2027-01-01T12:00:00.000Z',
  });

  const local: DriveSyncPayload = {
    schemaVersion: 1,
    updatedAt: '2027-01-01T10:00:00.000Z',
    profile: baseProfile,
    bookmarks: [],
    workouts: [],
    cardio: [],
    weights: [],
    photos: [],
    customExercises: [],
    exerciseLastPerformed: {},
    alarms: [],
    deletedAlarmIds: {
      'alm-del': '2027-01-01T10:00:00.000Z',
      'alm-recreated': '2027-01-01T09:00:00.000Z',
    },
  };

  const remote: DriveSyncPayload = {
    schemaVersion: 1,
    updatedAt: '2027-01-01T12:00:00.000Z',
    profile: baseProfile,
    bookmarks: [],
    workouts: [],
    cardio: [],
    weights: [],
    photos: [],
    customExercises: [],
    exerciseLastPerformed: {},
    alarms: [remoteDeletedOld, remoteResurrected],
    deletedAlarmIds: {
      'alm-del': '2027-01-01T07:00:00.000Z',
    },
  };

  const { payload } = mergeSyncPayloads(local, remote);
  assert.equal(payload.alarms?.length, 1);
  assert.equal(payload.alarms?.[0].id, 'alm-recreated');
  assert.equal(payload.deletedAlarmIds?.['alm-del'], '2027-01-01T10:00:00.000Z');
  assert.equal(payload.deletedAlarmIds?.['alm-recreated'], '2027-01-01T09:00:00.000Z');
});

test('parseHHMM and normalizeAlarmTime handle HH:MM:SS browser values without defaulting to 07:00', () => {
  assert.deepEqual(parseHHMM('14:35:00'), { hour: 14, minute: 35 });
  assert.deepEqual(parseHHMM('8:05:12.500'), { hour: 8, minute: 5 });
  assert.equal(normalizeAlarmTime('21:07:00'), '21:07');
  assert.equal(normalizeAlarmTime('7:09'), '07:09');
});


