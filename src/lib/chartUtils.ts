/**
 * Returns a responsive Tailwind max-width class so chart points sit closer
 * together horizontally, giving a tighter and clearer overview of the curve.
 */
export function getCompactChartWidthClass(pointCount: number): string {
  if (pointCount <= 4) return 'max-w-[240px]';
  if (pointCount <= 7) return 'max-w-[300px]';
  if (pointCount <= 12) return 'max-w-[380px]';
  if (pointCount <= 18) return 'max-w-[460px]';
  if (pointCount <= 26) return 'max-w-[560px]';
  if (pointCount <= 36) return 'max-w-[680px]';
  return 'max-w-full';
}

/**
 * Tighter horizontal container width for weight curves so consecutive weigh-ins
 * sit closer together and trends remain visually compact and easy to read.
 */
export function getWeightChartWidthClass(pointCount: number): string {
  if (pointCount <= 3) return 'max-w-[180px]';
  if (pointCount <= 6) return 'max-w-[230px]';
  if (pointCount <= 10) return 'max-w-[290px]';
  if (pointCount <= 16) return 'max-w-[360px]';
  if (pointCount <= 24) return 'max-w-[440px]';
  if (pointCount <= 36) return 'max-w-[540px]';
  if (pointCount <= 52) return 'max-w-[660px]';
  return 'max-w-full';
}

/**
 * Computes a tight Y-axis domain rounded to 0.1 so small weight variations
 * fill the chart cleanly instead of being flattened by large integer padding.
 */
export function getWeightYAxisDomain(values: number[]): [number, number] {
  if (values.length === 0) return [0, 1];
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  const span = Math.max(0.2, max - min);
  const pad = Math.max(0.2, Math.min(0.6, span * 0.15));
  const lo = Math.floor((min - pad) * 10) / 10;
  const hi = Math.ceil((max + pad) * 10) / 10;
  return hi > lo ? [lo, hi] : [lo - 0.5, hi + 0.5];
}

export function formatWeightTick(value: number): string {
  if (!Number.isFinite(value)) return '';
  return Math.abs(value - Math.round(value)) < 0.05 ? String(Math.round(value)) : value.toFixed(1);
}

