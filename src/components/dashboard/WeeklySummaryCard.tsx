import { useState } from 'react';
import { Flame, X } from 'lucide-react';
import type { UserProfile } from '../../types';
import { formatDateShort, formatDurationWords, formatWeight, kgToUnit } from '../../lib/utils';
import { formatCompactDuration, type WeeklySummary } from './dashboardStats';

interface WeeklySummaryCardProps {
  summary: WeeklySummary;
  unit: UserProfile['unit'];
  onStartWorkout: () => void;
}

function DeltaPill({ value, formatted }: { value: number; formatted: string }) {
  const isUp = value > 0;
  const isDown = value < 0;
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium tabular-nums ${
        isUp
          ? 'bg-[#DCFCE7] text-[#15803D]'
          : isDown
          ? 'bg-[#FEE2E2] text-[#B91C1C]'
          : 'bg-[#EEF2F6] text-[#6B7280]'
      }`}
    >
      <span className="text-[9px] leading-none">{isDown ? '▼' : '▲'}</span>
      {formatted}
    </span>
  );
}

export function WeeklySummaryCard({ summary, unit, onStartWorkout }: WeeklySummaryCardProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);

  const volVal = Math.round(kgToUnit(summary.volumeKg, unit));
  const deltaVolVal = Math.round(kgToUnit(Math.abs(summary.deltaVolumeKg), unit));
  const deltaDurText = `${summary.deltaDurationSec < 0 ? '-' : ''}${formatCompactDuration(
    Math.abs(summary.deltaDurationSec)
  )}`;
  const deltaVolText = `${summary.deltaVolumeKg < 0 ? '-' : ''}${deltaVolVal.toLocaleString('fr-FR')} ${unit}`;

  return (
    <>
      <section className="bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#111827]">
            Ton résumé hebdomadaire
          </h2>
          <button
            type="button"
            onClick={() => setDetailsOpen(true)}
            className="text-sm font-medium text-[#0EA5E9] hover:text-[#0284C7] transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            Voir plus
          </button>
        </div>

        <div className="flex items-center gap-5 sm:gap-8 lg:gap-12">
          {/* Streak Flame */}
          <div className="flex flex-col items-center shrink-0 min-w-[68px]">
            <div className="relative w-14 h-14 flex items-center justify-center">
              <Flame
                className="w-14 h-14 text-[#F97316] fill-[#F97316]"
                strokeWidth={1.5}
              />
              <span className="absolute top-[55%] -translate-y-1/2 text-xl font-bold text-white tabular-nums leading-none">
                {summary.streakWeeks}
              </span>
            </div>
            <span className="text-xs font-semibold text-[#F97316] mt-0.5">
              Semaines
            </span>
            <span className="text-[11px] text-[#6B7280] tabular-nums">
              {Math.min(summary.count, 3)}/3 cette sem.
            </span>
          </div>

          {/* 3 Metrics */}
          <div className="flex-1 grid grid-cols-3 gap-3 sm:gap-6 lg:gap-10 min-w-0">
            <div className="min-w-0 space-y-1">
              <p className="text-xl sm:text-2xl lg:text-3xl font-bold font-mono tabular-nums text-[#111827] leading-tight">
                {summary.count}
              </p>
              <p className="text-xs sm:text-sm text-[#6B7280] truncate">Entraînements</p>
              <DeltaPill
                value={summary.deltaCount}
                formatted={`${summary.deltaCount < 0 ? '-' : ''}${Math.abs(summary.deltaCount)}`}
              />
            </div>

            <div className="min-w-0 space-y-1">
              <p className="text-xl sm:text-2xl lg:text-3xl font-bold font-mono tabular-nums text-[#111827] leading-tight">
                {formatCompactDuration(summary.durationSec)}
              </p>
              <p className="text-xs sm:text-sm text-[#6B7280] truncate">Durée</p>
              <DeltaPill value={summary.deltaDurationSec} formatted={deltaDurText} />
            </div>

            <div className="min-w-0 space-y-1">
              <p className="text-xl sm:text-2xl lg:text-3xl font-bold font-mono tabular-nums text-[#111827] leading-tight truncate">
                {volVal.toLocaleString('fr-FR')} {unit}
              </p>
              <p className="text-xs sm:text-sm text-[#6B7280] truncate">Volume</p>
              <DeltaPill value={summary.deltaVolumeKg} formatted={deltaVolText} />
            </div>
          </div>
        </div>
      </section>

      {detailsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4"
          onClick={() => setDetailsOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[82vh] flex flex-col rounded-2xl bg-white border border-[#E5E9F0] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#E5E9F0] flex items-center justify-between gap-3">
              <h3 className="text-base font-semibold text-[#111827]">
                Détail de la semaine
              </h3>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setDetailsOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="rounded-xl bg-[#F8FAFC] p-3 border border-[#E5E9F0]">
                  <p className="text-[11px] text-[#6B7280]">Semaine préc.</p>
                  <p className="text-sm font-bold text-[#111827] mt-0.5 tabular-nums">
                    {summary.prevCount} séance{summary.prevCount > 1 ? 's' : ''}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F8FAFC] p-3 border border-[#E5E9F0]">
                  <p className="text-[11px] text-[#6B7280]">Durée préc.</p>
                  <p className="text-sm font-bold text-[#111827] mt-0.5 tabular-nums">
                    {formatCompactDuration(summary.prevDurationSec)}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F8FAFC] p-3 border border-[#E5E9F0]">
                  <p className="text-[11px] text-[#6B7280]">Volume préc.</p>
                  <p className="text-sm font-bold text-[#111827] mt-0.5 tabular-nums">
                    {Math.round(kgToUnit(summary.prevVolumeKg, unit)).toLocaleString('fr-FR')} {unit}
                  </p>
                </div>
              </div>

              {summary.weekWorkouts.length === 0 ? (
                <div className="text-center py-6 space-y-3 bg-[#F8FAFC] rounded-xl border border-[#E5E9F0] px-4">
                  <p className="text-sm font-medium text-[#111827]">
                    Aucune séance cette semaine
                  </p>
                  <p className="text-xs text-[#6B7280]">
                    Lancez un entraînement pour alimenter votre série et votre volume hebdomadaire.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setDetailsOpen(false);
                      onStartWorkout();
                    }}
                    className="h-9 px-4 rounded-xl bg-[#111827] text-white text-xs font-medium cursor-pointer"
                  >
                    Démarrer une séance
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-[#F1F4F8]">
                  {summary.weekWorkouts.map((w) => (
                    <div key={w.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#111827] truncate">{w.name}</p>
                        <p className="text-xs text-[#6B7280] tabular-nums">
                          {formatDurationWords(w.durationSec)} · {formatWeight(w.totalVolumeKg, unit)}
                        </p>
                      </div>
                      <span className="text-xs text-[#9CA3AF] shrink-0">
                        {formatDateShort(w.endedAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
