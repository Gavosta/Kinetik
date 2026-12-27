import type { GlucoseEntry, GlucoseMealContext, GlucoseUnit, UserProfile, WeightEntry } from '../types';
import { getGlucoseStatus, mgDlToMmol } from './bluetoothGlucose';
import { isNativeBluetoothPlatform } from './nativeBluetooth';
import { bmiLabel, calcBmi, kgToUnit } from './utils';

const WEIGHT_SOURCE_LABELS: Record<WeightEntry['source'], string> = {
  manual: 'Saisie manuelle',
  'bluetooth-renpho': 'Balance Renpho (BLE)',
  'bluetooth-ww': 'Balance Weight Watchers (BLE)',
  'bluetooth-ble': 'Balance Bluetooth (BLE)',
  'csv-import': 'Import CSV',
};

const GLUCOSE_SOURCE_LABELS: Record<GlucoseEntry['source'], string> = {
  manual: 'Saisie manuelle',
  'bluetooth-glucose': 'Lecteur de glycémie (BLE)',
  'csv-import': 'Import CSV',
};

const MEAL_CONTEXT_LABELS: Record<GlucoseMealContext, string> = {
  fasting: 'À jeun',
  'before-meal': 'Avant repas',
  'after-meal': 'Après repas',
  bedtime: 'Au coucher',
  other: 'Autre',
};

function csvEscape(value: string | number | undefined | null): string {
  if (value === undefined || value === null || value === '') return '';
  const str = String(value);
  if (str.includes(';') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatNum(value: number | undefined, decimals = 1): string {
  if (value === undefined || !Number.isFinite(value)) return '';
  return value.toFixed(decimals);
}

function formatLocalDatePart(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatLocalTimePart(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${min}`;
}

function todayStamp(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export type CsvExportMethod = 'shared' | 'downloaded' | 'cancelled';

export interface CsvExportResult {
  count: number;
  filename: string;
  method: CsvExportMethod;
}

async function deliverCsvFile(filename: string, csvBody: string): Promise<CsvExportMethod> {
  // Prepend UTF-8 BOM so French accents display cleanly in Excel & Google Sheets
  const content = `\uFEFF${csvBody}`;
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });

  // On native mobile WebView, prefer the OS share/save sheet when file sharing is supported
  if (isNativeBluetoothPlatform() && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], filename, { type: 'text/csv' });
      const canShareFiles =
        typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : true;
      if (canShareFiles) {
        await navigator.share({
          title: filename,
          files: [file],
        });
        return 'shared';
      }
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (name === 'AbortError') return 'cancelled';
      // Fall through to standard Blob download on any other error
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}

/**
 * Exports all smart-scale body composition measurements as a detailed semicolon-delimited CSV.
 * Headers are ordered so Kinetik's own CSV importer cleanly re-imports exported files.
 */
export async function exportWeightEntriesDetailedCsv(
  entries: WeightEntry[],
  profile: UserProfile
): Promise<CsvExportResult> {
  const sorted = [...entries].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );

  const headers = [
    'Date',
    'Heure',
    'Horodatage ISO',
    'Poids (kg)',
    'Poids (lbs)',
    'Variation vs précédente (kg)',
    'Écart vs objectif (kg)',
    'IMC',
    'Catégorie IMC',
    'Masse grasse (%)',
    'Masse musculaire (kg)',
    'Eau corporelle (%)',
    'Graisse viscérale',
    'Masse osseuse (kg)',
    'Métabolisme basal (kcal)',
    'Source',
    'Appareil',
    'Note',
  ];

  const rows: string[] = [headers.map(csvEscape).join(';')];

  for (let i = 0; i < sorted.length; i++) {
    const entry = sorted[i];
    const prev = i > 0 ? sorted[i - 1] : null;
    const deltaKg = prev ? entry.weightKg - prev.weightKg : undefined;
    const diffGoalKg =
      profile.targetWeightKg > 0 ? entry.weightKg - profile.targetWeightKg : undefined;
    const bmi = calcBmi(entry.weightKg, profile.heightCm);
    const weightLbs = kgToUnit(entry.weightKg, 'lbs');

    rows.push(
      [
        formatLocalDatePart(entry.date),
        formatLocalTimePart(entry.date),
        entry.date,
        formatNum(entry.weightKg, 2),
        formatNum(weightLbs, 1),
        deltaKg !== undefined ? formatNum(deltaKg, 2) : '',
        diffGoalKg !== undefined ? formatNum(diffGoalKg, 2) : '',
        bmi > 0 ? formatNum(bmi, 1) : '',
        bmi > 0 ? bmiLabel(bmi) : '',
        formatNum(entry.bodyFatPct, 1),
        formatNum(entry.muscleMassKg, 2),
        formatNum(entry.waterPct, 1),
        formatNum(entry.visceralFat, 1),
        formatNum(entry.boneMassKg, 2),
        entry.bmrKcal !== undefined ? Math.round(entry.bmrKcal) : '',
        WEIGHT_SOURCE_LABELS[entry.source] || entry.source,
        entry.deviceName || '',
        entry.note || '',
      ]
        .map(csvEscape)
        .join(';')
    );
  }

  const filename = `kinetik-balance-detaillee-${todayStamp()}.csv`;
  const method = await deliverCsvFile(filename, rows.join('\r\n'));
  return { count: sorted.length, filename, method };
}

/**
 * Exports all blood glucose readings as a detailed semicolon-delimited CSV.
 * Headers are ordered so Kinetik's own CSV importer cleanly re-imports exported files.
 */
export async function exportGlucoseEntriesDetailedCsv(
  entries: GlucoseEntry[],
  preferredUnit: GlucoseUnit
): Promise<CsvExportResult> {
  const sorted = [...entries].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );

  const headers = [
    'Date',
    'Heure',
    'Horodatage ISO',
    'Glycémie (mmol/L)',
    'Glycémie (mg/dL)',
    'Unité préférée',
    'Statut',
    'Contexte repas',
    'Variation vs précédente (mmol/L)',
    'Variation vs précédente (mg/dL)',
    'Site de prélèvement',
    'Source',
    'Appareil',
    'N° séquence',
    'Note',
  ];

  const rows: string[] = [headers.map(csvEscape).join(';')];

  for (let i = 0; i < sorted.length; i++) {
    const entry = sorted[i];
    const prev = i > 0 ? sorted[i - 1] : null;
    const mmol = mgDlToMmol(entry.valueMgDl);
    const prevMmol = prev ? mgDlToMmol(prev.valueMgDl) : undefined;
    const deltaMmol = prevMmol !== undefined ? mmol - prevMmol : undefined;
    const deltaMgDl = prev ? entry.valueMgDl - prev.valueMgDl : undefined;
    const status = getGlucoseStatus(entry.valueMgDl, entry.mealContext);

    rows.push(
      [
        formatLocalDatePart(entry.date),
        formatLocalTimePart(entry.date),
        entry.date,
        formatNum(mmol, 1),
        Math.round(entry.valueMgDl),
        preferredUnit,
        status.label,
        entry.mealContext ? MEAL_CONTEXT_LABELS[entry.mealContext] || entry.mealContext : '',
        deltaMmol !== undefined ? formatNum(deltaMmol, 1) : '',
        deltaMgDl !== undefined ? Math.round(deltaMgDl) : '',
        entry.sampleLocation || '',
        GLUCOSE_SOURCE_LABELS[entry.source] || entry.source,
        entry.deviceName || '',
        entry.sequenceNumber ?? '',
        entry.note || '',
      ]
        .map(csvEscape)
        .join(';')
    );
  }

  const filename = `kinetik-glycemie-detaillee-${todayStamp()}.csv`;
  const method = await deliverCsvFile(filename, rows.join('\r\n'));
  return { count: sorted.length, filename, method };
}
