import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { Exercise, UserProfile, WorkoutSession } from '../../types';
import { kgToUnit } from '../../lib/utils';
import { computeMonthlyMuscleSets } from './dashboardStats';

interface MuscleRadarCardProps {
  year?: number;
  month?: number;
  workouts: WorkoutSession[];
  exercises: Exercise[];
  unit: UserProfile['unit'];
}

const CX = 190;
const CY = 190;
const OUTER_R = 114;
const ICON_R = 152;
const RINGS = [0.25, 0.5, 0.75, 1];

function polarPoint(angleRad: number, radius: number): { x: number; y: number } {
  return {
    x: CX + Math.cos(angleRad) * radius,
    y: CY + Math.sin(angleRad) * radius,
  };
}

type RadarPeriod = 'all' | '30d' | '7d';

const PERIOD_OPTIONS: Array<{ id: RadarPeriod; label: string; subtitle: string; days?: number }> = [
  { id: 'all', label: 'Tout', subtitle: 'au total' },
  { id: '30d', label: '30 j', subtitle: 'sur 30 jours', days: 30 },
  { id: '7d', label: '7 j', subtitle: 'sur 7 jours', days: 7 },
];

function formatSetsCount(n: number): string {
  return Number.isInteger(n)
    ? String(n)
    : n.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export function MuscleRadarCard({
  workouts,
  exercises,
  unit,
}: MuscleRadarCardProps) {
  const [focusOpen, setFocusOpen] = useState(false);
  const [period, setPeriod] = useState<RadarPeriod>('all');

  const activePeriod = PERIOD_OPTIONS.find((p) => p.id === period) ?? PERIOD_OPTIONS[0];

  const { radarStats, allStats, maxSets, totalSets } = useMemo(
    () =>
      computeMonthlyMuscleSets(
        workouts,
        exercises,
        undefined,
        undefined,
        activePeriod.days ? { days: activePeriod.days } : undefined
      ),
    [workouts, exercises, activePeriod.days]
  );

  const count = radarStats.length;
  const angles = radarStats.map((_, i) => -Math.PI / 2 + (i * 2 * Math.PI) / count);

  const dataPoints =
    maxSets > 0
      ? radarStats.map((stat, i) => {
          const ratio = stat.sets > 0 ? Math.max(0.14, stat.sets / maxSets) : 0;
          return polarPoint(angles[i], OUTER_R * ratio);
        })
      : [];

  const dataPolygon = dataPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  const sortedForFocus = useMemo(
    () => [...allStats].sort((a, b) => a.sets - b.sets || a.label.localeCompare(b.label, 'fr')),
    [allStats]
  );

  const maxAllSets = Math.max(1, ...allStats.map((s) => s.sets));

  return (
    <>
      <section className="bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 sm:p-6 h-full flex flex-col">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-xl font-bold tracking-tight text-[#111827]">
              Équilibre musculaire
            </h2>
            <p className="text-sm text-[#6B7280] mt-0.5">
              Repère les zones qui ont besoin de plus d’attention
            </p>
          </div>
          <div
            className="inline-flex items-center gap-0.5 p-0.5 bg-[#F3F4F6] rounded-lg shrink-0"
            role="tablist"
            aria-label="Période du radar musculaire"
          >
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={period === opt.id}
                onClick={() => setPeriod(opt.id)}
                className={`h-7 px-2.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  period === opt.id
                    ? 'bg-white text-[#111827] shadow-xs'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="my-2 flex-1 flex items-center justify-center">
          <svg
            viewBox="0 0 380 380"
            className="w-full max-w-[360px] xl:max-w-[400px] h-auto select-none"
            role="img"
            aria-label="Répartition musculaire globale"
          >
            {/* Concentric polygon rings */}
            {RINGS.map((ratio) => {
              const pts = angles
                .map((a) => {
                  const p = polarPoint(a, OUTER_R * ratio);
                  return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                })
                .join(' ');
              return (
                <polygon
                  key={ratio}
                  points={pts}
                  fill="none"
                  stroke="#A3AAB5"
                  strokeWidth={ratio === 1 ? 1.4 : 1.0}
                  className="radar-grid-line"
                />
              );
            })}

            {/* Radial spokes */}
            {angles.map((a, idx) => {
              const p = polarPoint(a, OUTER_R);
              return (
                <line
                  key={`spoke-${idx}`}
                  x1={CX}
                  y1={CY}
                  x2={p.x.toFixed(1)}
                  y2={p.y.toFixed(1)}
                  stroke="#A3AAB5"
                  strokeWidth={1.0}
                  className="radar-grid-line"
                />
              );
            })}

            {/* Data polygon (only when sets exist this month) */}
            {maxSets > 0 && (
              <>
                <polygon
                  points={dataPolygon}
                  fill="rgba(14, 165, 233, 0.24)"
                  stroke="#0EA5E9"
                  strokeWidth={2.2}
                  strokeLinejoin="round"
                  className="radar-data-polygon"
                />
                {dataPoints.map((p, idx) =>
                  radarStats[idx].sets > 0 ? (
                    <circle
                      key={`dot-${radarStats[idx].id}`}
                      cx={p.x}
                      cy={p.y}
                      r={3.5}
                      fill="#0EA5E9"
                      stroke="#FFFFFF"
                      strokeWidth={1.5}
                      className="radar-dot"
                    />
                  ) : null
                )}
              </>
            )}

            {/* Anatomical muscle icons positioned around the radar */}
            {radarStats.map((stat, idx) => {
              const p = polarPoint(angles[idx], ICON_R);
              const size = 42;
              return (
                <g key={stat.id}>
                  <title>
                    {stat.label} : {formatSetsCount(stat.sets)} série{stat.sets > 1 ? 's' : ''}
                  </title>
                  <circle cx={p.x} cy={p.y} r={24} className="radar-icon-bg" />
                  <image
                    href={stat.iconSrc}
                    x={p.x - size / 2}
                    y={p.y - size / 2}
                    width={size}
                    height={size}
                    preserveAspectRatio="xMidYMid meet"
                    className="radar-icon-img"
                  />
                </g>
              );
            })}
          </svg>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={() => setFocusOpen(true)}
            className="text-sm font-medium text-[#0EA5E9] hover:text-[#0284C7] transition-colors cursor-pointer"
          >
            Voir où se concentrer davantage
          </button>
        </div>
      </section>

      {focusOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4"
          onClick={() => setFocusOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[82vh] flex flex-col rounded-2xl bg-white border border-[#E5E9F0] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#E5E9F0] flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[#111827]">
                  Zones à privilégier
                </h3>
                <p className="text-xs text-[#6B7280] tabular-nums">
                  {formatSetsCount(totalSets)} série{totalSets > 1 ? 's' : ''} effective
                  {totalSets > 1 ? 's' : ''} {activePeriod.subtitle} (secondaires à 0,5)
                </p>
              </div>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setFocusOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3">
              {sortedForFocus.map((stat) => {
                const pct = totalSets > 0 ? Math.round((stat.sets / maxAllSets) * 100) : 0;
                const volDisplay = Math.round(kgToUnit(stat.volumeKg, unit));
                return (
                  <div key={stat.id} className="flex items-center gap-3">
                    <div className="radar-modal-icon-box w-10 h-10 rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-1 shrink-0 flex items-center justify-center">
                      <img
                        src={stat.iconSrc}
                        alt={stat.label}
                        className="w-full h-full object-contain mix-blend-multiply"
                      />
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#111827] truncate">
                          {stat.label}
                        </span>
                        <span className="text-[#6B7280] tabular-nums shrink-0">
                          {formatSetsCount(stat.sets)} série{stat.sets > 1 ? 's' : ''}
                          {stat.volumeKg > 0 ? ` · ${volDisplay.toLocaleString('fr-FR')} ${unit}` : ''}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#F1F4F8] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            stat.sets === 0 ? 'bg-[#E5E7EB]' : 'bg-[#0EA5E9]'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
