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
