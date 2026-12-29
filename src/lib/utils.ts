export function kgToUnit(kg: number, unit: 'kg' | 'lbs'): number {
  return unit === 'lbs' ? Number((kg * 2.20462).toFixed(1)) : Number(kg.toFixed(1));
}

export function unitToKg(value: number, unit: 'kg' | 'lbs'): number {
  return unit === 'lbs' ? Number((value / 2.20462).toFixed(2)) : Number(value.toFixed(2));
}

export function formatWeight(kg: number, unit: 'kg' | 'lbs'): string {
  const val = kgToUnit(kg, unit);
  return `${val.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${unit}`;
}

export const METERS_PER_FOOT = 0.3048;
export const CM_PER_INCH = 2.54;

export function distanceUnitLabel(unit: 'm' | 'ft'): string {
  return unit === 'ft' ? 'pi' : 'm';
}

export function lengthUnitLabel(unit: 'cm' | 'in'): string {
  return unit === 'in' ? 'po' : 'cm';
}

export function metersToUnit(meters: number, unit: 'm' | 'ft'): number {
  return unit === 'ft'
    ? Number((meters / METERS_PER_FOOT).toFixed(1))
    : Number(meters.toFixed(1));
}

export function unitToMeters(value: number, unit: 'm' | 'ft'): number {
  return unit === 'ft' ? value * METERS_PER_FOOT : value;
}

export function cmToUnit(cm: number, unit: 'cm' | 'in'): number {
  return unit === 'in' ? Number((cm / CM_PER_INCH).toFixed(1)) : Math.round(cm);
}

export function unitToCm(value: number, unit: 'cm' | 'in'): number {
  return unit === 'in' ? value * CM_PER_INCH : value;
}

export function formatLengthFromCm(cm: number, unit: 'cm' | 'in'): string {
  if (unit === 'in') {
    const val = cmToUnit(cm, 'in');
    return `${val.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} po`;
  }
  return `${Math.round(cm)} cm`;
}

export function formatDuration(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatDurationWords(seconds: number): string {
  const mins = Math.round(seconds / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m} min` : `${h}h`;
  }
  return `${mins} min`;
}

export function formatDateShort(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

export function formatDateLong(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

const TIME_FORMAT_STORAGE_KEY = 'kinetik_time_format_v1';

export function getTimeFormatPreference(): '24h' | '12h' {
  try {
    const raw = window.localStorage.getItem(TIME_FORMAT_STORAGE_KEY);
    if (raw === '12h' || raw === '24h') return raw;
  } catch {
    // ignore storage errors
  }
  return '24h';
}

export function setTimeFormatPreference(format: '24h' | '12h'): void {
  try {
    window.localStorage.setItem(TIME_FORMAT_STORAGE_KEY, format);
  } catch {
    // ignore storage errors
  }
}

/**
 * Formats a time value in 24h or 12h format while ALWAYS appending AM or PM.
 */
export function formatTimeAmPm(
  input: Date | number | string,
  options?: { includeSeconds?: boolean; format?: '24h' | '12h' }
): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  const format = options?.format ?? getTimeFormatPreference();
  const hours24 = d.getHours();
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const displayHour = format === '12h' ? hours24 % 12 || 12 : hours24;
  const hh = String(displayHour).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (options?.includeSeconds) {
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss} ${period}`;
  }
  return `${hh}:${mm} ${period}`;
}

/**
 * Formats an "HH:MM" 24h input string with AM/PM in the selected 24h or 12h format.
 */
export function formatHHMMAmPm(hhmm: string, format?: '24h' | '12h'): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return '';
  const hours24 = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  if (hours24 < 0 || hours24 > 23 || minutes < 0 || minutes > 59) return '';
  const effectiveFormat = format ?? getTimeFormatPreference();
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const displayHour = effectiveFormat === '12h' ? hours24 % 12 || 12 : hours24;
  return `${String(displayHour).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${period}`;
}

export function formatPace(durationSec: number, distanceKm: number): string {
  if (!distanceKm || distanceKm <= 0 || !durationSec || durationSec <= 0) return '—';
  const secPerKm = Math.round(durationSec / distanceKm);
  if (!Number.isFinite(secPerKm) || secPerKm <= 0) return '—';
  const mins = Math.floor(secPerKm / 60);
  const secs = secPerKm % 60;
  return `${mins}:${String(secs).padStart(2, '0')} /km`;
}

export function calcBmi(weightKg: number, heightCm: number): number {
  if (!heightCm || heightCm <= 0) return 0;
  const hM = heightCm / 100;
  return Number((weightKg / (hM * hM)).toFixed(1));
}

export function bmiLabel(bmi: number): string {
  if (bmi <= 0) return '—';
  if (bmi < 18.5) return 'Insuffisance';
  if (bmi < 25) return 'Normal';
  if (bmi < 30) return 'Surpoids';
  return 'Obésité';
}

export function calcEpley1RM(weightKg: number, reps: number): number {
  if (reps <= 1) return Math.round(weightKg);
  return Math.round(weightKg * (1 + reps / 30));
}

export function daysBetween(isoA: string, isoB: string): number {
  const a = new Date(isoA).setHours(0, 0, 0, 0);
  const b = new Date(isoB).setHours(0, 0, 0, 0);
  return Math.round(Math.abs(b - a) / 86400000);
}

/**
 * Play a gentle chime via Web Audio when the rest timer finishes.
 */
export function playRestCompleteChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.45);
  } catch {
    // ignore audio block
  }
}

export function generateId(prefix = 'id'): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}
