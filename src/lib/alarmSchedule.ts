import type {
  AlarmAdvancedRecurrence,
  AlarmChallengeType,
  AlarmProfileId,
  AlarmSoundId,
  SmartAlarm,
  TimeFormat,
} from '../types';
import { formatHHMMAmPm, generateId } from './utils';

export interface AlarmProfilePreset {
  id: Exclude<AlarmProfileId, 'custom'>;
  label: string;
  description: string;
  soundId: Exclude<AlarmSoundId, 'custom'>;
  volume: number;
  vibrate: boolean;
  progressiveVolume: boolean;
  snoozeMin: number;
  challenge: AlarmChallengeType;
}

export const ALARM_PROFILE_PRESETS: AlarmProfilePreset[] = [
  {
    id: 'default',
    label: 'Défaut',
    description: 'Sonnerie classique, vibration, répétition 10 min',
    soundId: 'classic',
    volume: 0.9,
    vibrate: true,
    progressiveVolume: false,
    snoozeMin: 10,
    challenge: 'none',
  },
  {
    id: 'gentle',
    label: 'Doux',
    description: 'Carillon progressif, volume croissant, répétition 10 min',
    soundId: 'chime',
    volume: 0.75,
    vibrate: true,
    progressiveVolume: true,
    snoozeMin: 10,
    challenge: 'none',
  },
  {
    id: 'energetic',
    label: 'Énergique',
    description: 'Sonnerie vive + calcul rapide pour se réveiller',
    soundId: 'urgent',
    volume: 1,
    vibrate: true,
    progressiveVolume: false,
    snoozeMin: 5,
    challenge: 'math',
  },
  {
    id: 'silent',
    label: 'Discret',
    description: 'Cloche douce à faible volume, appui maintenu',
    soundId: 'bell',
    volume: 0.35,
    vibrate: true,
    progressiveVolume: true,
    snoozeMin: 15,
    challenge: 'hold',
  },
];

// Monday-first weekday metadata matching French / AMdroid convention
export const WEEKDAYS_MON_FIRST: Array<{ jsDay: number; short: string; label: string }> = [
  { jsDay: 1, short: 'lun.', label: 'LUN.' },
  { jsDay: 2, short: 'mar.', label: 'MAR.' },
  { jsDay: 3, short: 'mer.', label: 'MER.' },
  { jsDay: 4, short: 'jeu.', label: 'JEU.' },
  { jsDay: 5, short: 'ven.', label: 'VEN.' },
  { jsDay: 6, short: 'sam.', label: 'SAM.' },
  { jsDay: 0, short: 'dim.', label: 'DIM.' },
];

const WEEKDAY_ORDER = new Map<number, number>(
  WEEKDAYS_MON_FIRST.map((d, idx) => [d.jsDay, idx])
);

const WEEKDAY_LONG_FR = [
  'dimanche',
  'lundi',
  'mardi',
  'mercredi',
  'jeudi',
  'vendredi',
  'samedi',
];

const MONTHS_SHORT_FR = [
  'janv.',
  'févr.',
  'mars',
  'avr.',
  'mai',
  'juin',
  'juil.',
  'août',
  'sept.',
  'oct.',
  'nov.',
  'déc.',
];

const MONTHS_LONG_FR = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];

export function toLocalYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseLocalYmd(ymd: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd || '').trim());
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function ymdToLocalDate(ymd: string, hour = 0, minute = 0): Date | null {
  const parsed = parseLocalYmd(ymd);
  if (!parsed) return null;
  return new Date(parsed.year, parsed.month - 1, parsed.day, hour, minute, 0, 0);
}

/** Integer day number from UTC midnight — completely immune to DST spring/fall shifts. */
export function ymdToDayNumber(ymd: string): number {
  const parsed = parseLocalYmd(ymd);
  if (!parsed) return 0;
  return Math.floor(Date.UTC(parsed.year, parsed.month - 1, parsed.day) / 86_400_000);
}

export function dayNumberToYmd(dayNum: number): string {
  const d = new Date(dayNum * 86_400_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDaysYmd(ymd: string, days: number): string {
  return dayNumberToYmd(ymdToDayNumber(ymd) + days);
}

export function daysDiffYmd(targetYmd: string, anchorYmd: string): number {
  return ymdToDayNumber(targetYmd) - ymdToDayNumber(anchorYmd);
}

export function getWeekdayFromYmd(ymd: string): number {
  const parsed = parseLocalYmd(ymd);
  if (!parsed) return 0;
  return new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay();
}

/** Returns the Monday-based ISO week index difference between target and anchor dates. */
export function getIsoWeekStartDayNum(ymd: string): number {
  const dayNum = ymdToDayNumber(ymd);
  const jsDay = getWeekdayFromYmd(ymd); // 0=Sun..6=Sat
  const offsetFromMon = (jsDay + 6) % 7; // Mon=0..Sun=6
  return dayNum - offsetFromMon;
}

export function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

export function getNthWeekdayOfMonth(ymd: string): { weekday: number; ordinal: number; isLast: boolean } {
  const parsed = parseLocalYmd(ymd);
  if (!parsed) return { weekday: 0, ordinal: 1, isLast: false };
  const weekday = getWeekdayFromYmd(ymd);
  const ordinal = Math.floor((parsed.day - 1) / 7) + 1;
  const maxDay = daysInMonth(parsed.year, parsed.month);
  const isLast = parsed.day + 7 > maxDay;
  return { weekday, ordinal, isLast };
}

export function parseHHMM(time: string): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec((time || '').trim());
  if (!match) return { hour: 7, minute: 0 };
  const hour = Math.min(23, Math.max(0, parseInt(match[1], 10)));
  const minute = Math.min(59, Math.max(0, parseInt(match[2], 10)));
  return { hour, minute };
}

export function normalizeAlarmTime(time: string): string {
  const { hour, minute } = parseHHMM(time);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function normalizeDaysOfWeek(days: number[] | undefined, fallbackDay: number): number[] {
  if (!Array.isArray(days) || days.length === 0) return [fallbackDay];
  const unique = Array.from(new Set(days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)));
  if (unique.length === 0) return [fallbackDay];
  return unique.sort((a, b) => (WEEKDAY_ORDER.get(a) ?? 7) - (WEEKDAY_ORDER.get(b) ?? 7));
}

export function isAlarmActiveOnDate(
  alarm: SmartAlarm,
  targetYmd: string,
  options?: { ignoreSkipped?: boolean; ignoreCountLimit?: boolean }
): boolean {
  const anchorYmd = parseLocalYmd(alarm.startDate) ? alarm.startDate : targetYmd;
  const diff = daysDiffYmd(targetYmd, anchorYmd);
  if (diff < 0) return false;

  if (!options?.ignoreSkipped && Array.isArray(alarm.skippedDates) && alarm.skippedDates.includes(targetYmd)) {
    return false;
  }

  const adv = alarm.advancedRecurrence;
  if (alarm.recurrencePreset === 'advanced') {
    if (adv.endType === 'until' && adv.endDate && parseLocalYmd(adv.endDate)) {
      if (targetYmd > adv.endDate) return false;
    }
    if (
      !options?.ignoreCountLimit &&
      adv.endType === 'count' &&
      typeof adv.endCount === 'number' &&
      adv.endCount > 0 &&
      (alarm.firedCount || 0) >= adv.endCount
    ) {
      return false;
    }
  }

  if (alarm.recurrencePreset === 'once') {
    return targetYmd === anchorYmd;
  }

  if (alarm.recurrencePreset === 'daily') {
    return true;
  }

  const jsDay = getWeekdayFromYmd(targetYmd);
  if (alarm.recurrencePreset === 'weekdays') {
    return jsDay >= 1 && jsDay <= 5;
  }
  if (alarm.recurrencePreset === 'weekends') {
    return jsDay === 0 || jsDay === 6;
  }

  // Advanced recurrence anchored on startDate
  const interval = Math.max(1, Math.floor(adv.interval || 1));

  if (adv.unit === 'days') {
    return diff % interval === 0;
  }

  if (adv.unit === 'weeks') {
    const targetWeekStart = getIsoWeekStartDayNum(targetYmd);
    const anchorWeekStart = getIsoWeekStartDayNum(anchorYmd);
    const weekDiff = Math.floor((targetWeekStart - anchorWeekStart) / 7);
    if (weekDiff < 0 || weekDiff % interval !== 0) return false;
    const anchorDay = getWeekdayFromYmd(anchorYmd);
    const selectedDays = normalizeDaysOfWeek(adv.daysOfWeek, anchorDay);
    return selectedDays.includes(jsDay);
  }

  const targetParsed = parseLocalYmd(targetYmd);
  const anchorParsed = parseLocalYmd(anchorYmd);
  if (!targetParsed || !anchorParsed) return false;

  if (adv.unit === 'months') {
    const monthDiff =
      (targetParsed.year - anchorParsed.year) * 12 + (targetParsed.month - anchorParsed.month);
    if (monthDiff < 0 || monthDiff % interval !== 0) return false;

    if (adv.monthMode === 'weekdayOfMonth') {
      const anchorNth = getNthWeekdayOfMonth(anchorYmd);
      const targetNth = getNthWeekdayOfMonth(targetYmd);
      if (targetNth.weekday !== anchorNth.weekday) return false;
      if (anchorNth.ordinal === 5 || anchorNth.isLast) {
        return targetNth.ordinal === anchorNth.ordinal || (anchorNth.isLast && targetNth.isLast);
      }
      return targetNth.ordinal === anchorNth.ordinal;
    }

    const maxDay = daysInMonth(targetParsed.year, targetParsed.month);
    const expectedDay = Math.min(anchorParsed.day, maxDay);
    return targetParsed.day === expectedDay;
  }

  // years
  const yearDiff = targetParsed.year - anchorParsed.year;
  if (yearDiff < 0 || yearDiff % interval !== 0) return false;
  if (targetParsed.month !== anchorParsed.month) return false;
  const maxDay = daysInMonth(targetParsed.year, targetParsed.month);
  const expectedDay = Math.min(anchorParsed.day, maxDay);
  return targetParsed.day === expectedDay;
}

export interface AlarmOccurrence {
  dateYmd: string;
  time: string;
  timestamp: number;
  msUntil: number;
}

export function getNextAlarmOccurrence(
  alarm: SmartAlarm,
  now: Date = new Date(),
  options?: { includeDisabled?: boolean }
): AlarmOccurrence | null {
  if (!options?.includeDisabled && !alarm.enabled) return null;
  const { hour, minute } = parseHHMM(alarm.time);
  const todayYmd = toLocalYmd(now);
  const startSearchYmd =
    parseLocalYmd(alarm.startDate) && alarm.startDate > todayYmd ? alarm.startDate : todayYmd;

  if (alarm.recurrencePreset === 'once') {
    const candidateYmd = parseLocalYmd(alarm.startDate) ? alarm.startDate : todayYmd;
    if (Array.isArray(alarm.skippedDates) && alarm.skippedDates.includes(candidateYmd)) {
      return null;
    }
    const dt = ymdToLocalDate(candidateYmd, hour, minute);
    if (!dt) return null;
    const msUntil = dt.getTime() - now.getTime();
    if (msUntil <= 0) return null;
    return { dateYmd: candidateYmd, time: alarm.time, timestamp: dt.getTime(), msUntil };
  }

  const adv = alarm.advancedRecurrence;
  if (
    alarm.recurrencePreset === 'advanced' &&
    adv.endType === 'count' &&
    typeof adv.endCount === 'number' &&
    adv.endCount > 0 &&
    (alarm.firedCount || 0) >= adv.endCount
  ) {
    return null;
  }

  const maxSearchDays =
    alarm.recurrencePreset === 'advanced' && adv.unit === 'years'
      ? Math.max(3660, (adv.interval || 1) * 366 * 3)
      : alarm.recurrencePreset === 'advanced' && adv.unit === 'months'
      ? 1460
      : 730;

  const startDayNum = ymdToDayNumber(startSearchYmd);
  const endLimitDayNum =
    alarm.recurrencePreset === 'advanced' && adv.endType === 'until' && adv.endDate && parseLocalYmd(adv.endDate)
      ? ymdToDayNumber(adv.endDate)
      : null;

  for (let offset = 0; offset <= maxSearchDays; offset++) {
    const dayNum = startDayNum + offset;
    if (endLimitDayNum !== null && dayNum > endLimitDayNum) break;
    const candidateYmd = dayNumberToYmd(dayNum);
    if (!isAlarmActiveOnDate(alarm, candidateYmd)) continue;
    const dt = ymdToLocalDate(candidateYmd, hour, minute);
    if (!dt) continue;
    const msUntil = dt.getTime() - now.getTime();
    if (msUntil > 0) {
      return { dateYmd: candidateYmd, time: alarm.time, timestamp: dt.getTime(), msUntil };
    }
  }

  return null;
}

export function getNextActiveAlarm(
  alarms: SmartAlarm[],
  now: Date = new Date()
): { alarm: SmartAlarm; occurrence: AlarmOccurrence } | null {
  let best: { alarm: SmartAlarm; occurrence: AlarmOccurrence } | null = null;
  for (const alarm of alarms) {
    if (!alarm.enabled) continue;
    const occurrence = getNextAlarmOccurrence(alarm, now);
    if (!occurrence) continue;
    if (!best || occurrence.timestamp < best.occurrence.timestamp) {
      best = { alarm, occurrence };
    }
  }
  return best;
}

export interface DayScheduleEntry {
  dateYmd: string;
  weekdayShort: string;
  dayNumber: number;
  monthShort: string;
  isToday: boolean;
  isWeekend: boolean;
  alarms: Array<{ alarm: SmartAlarm; skipped: boolean }>;
}

export function buildUpcomingSchedule(
  alarms: SmartAlarm[],
  startDate: Date = new Date(),
  dayCount = 14
): DayScheduleEntry[] {
  const startYmd = toLocalYmd(startDate);
  const startDayNum = ymdToDayNumber(startYmd);
  const entries: DayScheduleEntry[] = [];

  for (let i = 0; i < dayCount; i++) {
    const dateYmd = dayNumberToYmd(startDayNum + i);
    const parsed = parseLocalYmd(dateYmd)!;
    const jsDay = getWeekdayFromYmd(dateYmd);
    const dayAlarms = alarms
      .filter((a) => a.enabled && isAlarmActiveOnDate(a, dateYmd, { ignoreSkipped: true }))
      .map((alarm) => ({
        alarm,
        skipped: Array.isArray(alarm.skippedDates) && alarm.skippedDates.includes(dateYmd),
      }))
      .sort((a, b) => a.alarm.time.localeCompare(b.alarm.time));

    entries.push({
      dateYmd,
      weekdayShort: WEEKDAYS_MON_FIRST.find((w) => w.jsDay === jsDay)?.short ?? '',
      dayNumber: parsed.day,
      monthShort: MONTHS_SHORT_FR[parsed.month - 1] ?? '',
      isToday: i === 0,
      isWeekend: jsDay === 0 || jsDay === 6,
      alarms: dayAlarms,
    });
  }

  return entries;
}

export interface AlarmConflict {
  dateYmd: string;
  time: string;
  alarmIds: string[];
  alarmNotes: string[];
}

export function detectUpcomingConflicts(
  alarms: SmartAlarm[],
  startDate: Date = new Date(),
  dayCount = 14
): AlarmConflict[] {
  const schedule = buildUpcomingSchedule(alarms, startDate, dayCount);
  const conflicts: AlarmConflict[] = [];
  for (const day of schedule) {
    const byTime = new Map<string, SmartAlarm[]>();
    for (const item of day.alarms) {
      if (item.skipped) continue;
      const list = byTime.get(item.alarm.time) ?? [];
      list.push(item.alarm);
      byTime.set(item.alarm.time, list);
    }
    for (const [time, group] of byTime.entries()) {
      if (group.length > 1) {
        conflicts.push({
          dateYmd: day.dateYmd,
          time,
          alarmIds: group.map((a) => a.id),
          alarmNotes: group.map((a) => a.note || 'Alarme sans titre'),
        });
      }
    }
  }
  return conflicts;
}

export function formatShortDateFr(ymd: string): string {
  const parsed = parseLocalYmd(ymd);
  if (!parsed) return ymd;
  const jsDay = getWeekdayFromYmd(ymd);
  const wk = WEEKDAYS_MON_FIRST.find((w) => w.jsDay === jsDay)?.short ?? '';
  const mo = MONTHS_SHORT_FR[parsed.month - 1] ?? '';
  return `${wk} ${parsed.day} ${mo}`;
}

export function formatRecurrenceSummary(alarm: Pick<SmartAlarm, 'recurrencePreset' | 'advancedRecurrence' | 'startDate'>): string {
  const { recurrencePreset, advancedRecurrence, startDate } = alarm;
  if (recurrencePreset === 'once') {
    return parseLocalYmd(startDate) ? `Une fois · ${formatShortDateFr(startDate)}` : 'Une fois';
  }
  if (recurrencePreset === 'daily') {
    return 'Tous les jours';
  }
  if (recurrencePreset === 'weekdays') {
    return 'Tous les jours de semaine (Lun–Ven)';
  }
  if (recurrencePreset === 'weekends') {
    return 'Fins de semaine (Sam–Dim)';
  }

  return formatAdvancedRecurrenceText(advancedRecurrence, startDate);
}

export function formatAdvancedRecurrenceText(
  adv: AlarmAdvancedRecurrence,
  startDate: string
): string {
  const interval = Math.max(1, Math.floor(adv.interval || 1));
  const anchorParsed = parseLocalYmd(startDate);
  const anchorDay = anchorParsed ? getWeekdayFromYmd(startDate) : 1;

  let base = '';
  if (adv.unit === 'days') {
    base = interval === 1 ? 'Tous les jours' : `Tous les ${interval} jours`;
  } else if (adv.unit === 'weeks') {
    const selected = normalizeDaysOfWeek(adv.daysOfWeek, anchorDay);
    const dayLabels = selected
      .map((jsDay) => WEEKDAYS_MON_FIRST.find((w) => w.jsDay === jsDay)?.short ?? '')
      .filter(Boolean)
      .join(', ');
    if (interval === 1) {
      base = selected.length === 7 ? 'Tous les jours' : `Toutes les semaines le ${dayLabels}`;
    } else {
      base = `Toutes les ${interval} semaines le ${dayLabels}`;
    }
  } else if (adv.unit === 'months') {
    const prefix = interval === 1 ? 'Tous les mois' : `Tous les ${interval} mois`;
    if (adv.monthMode === 'weekdayOfMonth' && anchorParsed) {
      const nth = getNthWeekdayOfMonth(startDate);
      const ordLabel = nth.isLast && nth.ordinal >= 4 ? 'dernier' : nth.ordinal === 1 ? '1er' : `${nth.ordinal}e`;
      base = `${prefix} le ${ordLabel} ${WEEKDAY_LONG_FR[nth.weekday]}`;
    } else if (anchorParsed) {
      base = `${prefix} le ${anchorParsed.day}`;
    } else {
      base = prefix;
    }
  } else {
    const prefix = interval === 1 ? 'Tous les ans' : `Tous les ${interval} ans`;
    if (anchorParsed) {
      base = `${prefix} le ${anchorParsed.day} ${MONTHS_LONG_FR[anchorParsed.month - 1]}`;
    } else {
      base = prefix;
    }
  }

  if (adv.endType === 'until' && adv.endDate && parseLocalYmd(adv.endDate)) {
    const endP = parseLocalYmd(adv.endDate)!;
    base += ` · jusqu’au ${endP.day} ${MONTHS_SHORT_FR[endP.month - 1]} ${endP.year}`;
  } else if (adv.endType === 'count' && typeof adv.endCount === 'number' && adv.endCount > 0) {
    base += ` · ${adv.endCount} fois`;
  }

  return base;
}

export function formatAlarmTimeDisplay(hhmm: string, format: TimeFormat = '24h'): string {
  if (format === '12h') {
    const { hour, minute } = parseHHMM(hhmm);
    const period = hour >= 12 ? 'p.m.' : 'a.m.';
    const displayHour = hour % 12 || 12;
    return `${displayHour} h ${String(minute).padStart(2, '0')} ${period}`;
  }
  return formatHHMMAmPm(hhmm, '24h');
}

export function formatCountdownFr(msUntil: number): string {
  if (msUntil <= 0) return 'Maintenant';
  const totalMin = Math.ceil(msUntil / 60_000);
  if (totalMin <= 1) return 'Dans moins d’une minute';
  const days = Math.floor(totalMin / (60 * 24));
  const hours = Math.floor((totalMin % (60 * 24)) / 60);
  const mins = totalMin % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} j`);
  if (hours > 0) parts.push(`${hours} h`);
  if (days === 0 && mins > 0) parts.push(`${mins} min`);
  return `Dans ${parts.join(' ')}`;
}

export function getNextOccurrenceLabel(alarm: SmartAlarm, now: Date = new Date()): string {
  if (!alarm.enabled) return 'Désactivé';
  const occ = getNextAlarmOccurrence(alarm, now);
  if (!occ) {
    if (alarm.recurrencePreset === 'once') return 'Passée';
    if (alarm.recurrencePreset === 'advanced' && alarm.advancedRecurrence.endType === 'count') {
      return 'Terminée';
    }
    if (alarm.recurrencePreset === 'advanced' && alarm.advancedRecurrence.endType === 'until') {
      return 'Échue';
    }
    return 'Aucune date à venir';
  }
  const todayYmd = toLocalYmd(now);
  const tomorrowYmd = addDaysYmd(todayYmd, 1);
  const dayLabel =
    occ.dateYmd === todayYmd
      ? 'Aujourd’hui'
      : occ.dateYmd === tomorrowYmd
      ? 'Demain'
      : formatShortDateFr(occ.dateYmd);
  return `${dayLabel} · ${formatCountdownFr(occ.msUntil)}`;
}

export function createDefaultAlarm(overrides: Partial<SmartAlarm> = {}): SmartAlarm {
  const now = new Date();
  const todayYmd = toLocalYmd(now);
  const preset = ALARM_PROFILE_PRESETS[0];
  return {
    id: generateId('alm'),
    time: '06:30',
    enabled: true,
    note: '',
    icon: 'bell',
    color: 'teal',
    startDate: todayYmd,
    recurrencePreset: 'weekdays',
    advancedRecurrence: {
      interval: 2,
      unit: 'weeks',
      daysOfWeek: [1, 2, 3, 4, 5],
      monthMode: 'dayOfMonth',
      endType: 'never',
    },
    autoDeleteAfterUse: false,
    profileId: 'default',
    soundId: preset.soundId,
    volume: preset.volume,
    vibrate: preset.vibrate,
    progressiveVolume: preset.progressiveVolume,
    snoozeMin: preset.snoozeMin,
    challenge: preset.challenge,
    skippedDates: [],
    firedCount: 0,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    ...overrides,
  };
}

export function createExampleAlternatingAlarms(): SmartAlarm[] {
  const today = new Date();
  const mondayStart = dayNumberToYmd(getIsoWeekStartDayNum(toLocalYmd(today)));
  const nextMondayStart = addDaysYmd(mondayStart, 7);
  return [
    createDefaultAlarm({
      time: '05:30',
      enabled: true,
      note: 'Avec enfants',
      icon: 'smile',
      color: 'teal',
      startDate: mondayStart,
      recurrencePreset: 'advanced',
      advancedRecurrence: {
        interval: 2,
        unit: 'weeks',
        daysOfWeek: [1, 2, 3, 4, 5],
        endType: 'never',
      },
      profileId: 'default',
    }),
    createDefaultAlarm({
      time: '13:00',
      enabled: true,
      note: 'Sans enfant',
      icon: 'walk',
      color: 'sky',
      startDate: nextMondayStart,
      recurrencePreset: 'advanced',
      advancedRecurrence: {
        interval: 2,
        unit: 'weeks',
        daysOfWeek: [1, 2, 3, 4, 5],
        endType: 'never',
      },
      profileId: 'gentle',
      soundId: 'chime',
      progressiveVolume: true,
      volume: 0.75,
    }),
    createDefaultAlarm({
      time: '14:40',
      enabled: false,
      note: 'Bourse',
      icon: 'repeat',
      color: 'amber',
      startDate: mondayStart,
      recurrencePreset: 'advanced',
      advancedRecurrence: {
        interval: 2,
        unit: 'weeks',
        daysOfWeek: [1, 2, 3, 4],
        endType: 'never',
      },
      profileId: 'silent',
      soundId: 'bell',
      volume: 0.35,
      progressiveVolume: true,
      challenge: 'hold',
    }),
  ];
}
