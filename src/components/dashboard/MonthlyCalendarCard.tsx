import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Dumbbell, Flame, X } from 'lucide-react';
import type { UserProfile, WorkoutSession } from '../../types';
import { formatDateShort, formatDurationWords, formatWeight } from '../../lib/utils';
import { buildCalendarMonth, type CalendarDayCell } from './dashboardStats';

interface MonthlyCalendarCardProps {
  year: number;
  month: number;
  workouts: WorkoutSession[];
  activeStreakWeeks: number;
  unit: UserProfile['unit'];
  onChangeMonth: (year: number, month: number) => void;
}

const WEEKDAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

export function MonthlyCalendarCard({
  year,
  month,
  workouts,
  activeStreakWeeks,
  unit,
  onChangeMonth,
}: MonthlyCalendarCardProps) {
  const [selectedDay, setSelectedDay] = useState<CalendarDayCell | null>(null);

  const { weeks, monthWorkoutCount, monthLabel } = useMemo(
    () => buildCalendarMonth(year, month, workouts, activeStreakWeeks),
    [year, month, workouts, activeStreakWeeks]
  );

  const goPrev = () => {
    if (month === 0) onChangeMonth(year - 1, 11);
    else onChangeMonth(year, month - 1);
  };

  const goNext = () => {
    if (month === 11) onChangeMonth(year + 1, 0);
    else onChangeMonth(year, month + 1);
  };

  return (
    <>
      <section className="bg-white rounded-2xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] p-5 space-y-4">
        {/* Month Header */}
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xl font-bold tracking-tight text-[#111827]">
            {monthLabel}
          </h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={goPrev}
              aria-label="Mois précédent"
              className="w-8 h-8 rounded-lg hover:bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label="Mois suivant"
              className="w-8 h-8 rounded-lg hover:bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 2 KPI Pills */}
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-[#E5E9F0] px-3.5 py-2.5 flex items-center gap-2.5">
            <Flame className="w-6 h-6 text-[#F97316] fill-[#F97316] shrink-0" strokeWidth={1.5} />
            <div className="min-w-0">
              <p className="text-lg font-bold font-mono tabular-nums text-[#111827] leading-tight">
                {activeStreakWeeks}
              </p>
              <p className="text-xs text-[#6B7280] truncate">Streak (semaine)</p>
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E9F0] px-3.5 py-2.5 flex items-center gap-2.5">
            <Dumbbell className="w-6 h-6 text-[#0EA5E9] shrink-0" strokeWidth={2} />
            <div className="min-w-0">
              <p className="text-lg font-bold font-mono tabular-nums text-[#111827] leading-tight">
                {monthWorkoutCount}
              </p>
              <p className="text-xs text-[#6B7280] truncate">
                entraînement{monthWorkoutCount > 1 ? 's' : ''}
              </p>
            </div>
          </div>
        </div>

        {/* Calendar Grid + Vertical Streak Rail */}
        <div className="grid grid-cols-[repeat(7,minmax(0,1fr))_40px] gap-y-2 items-center pt-1">
          {WEEKDAYS.map((wd, idx) => (
            <div
              key={`${wd}-${idx}`}
              className="text-center text-xs font-medium text-[#6B7280] pb-1"
            >
              {wd}
            </div>
          ))}
          <div aria-hidden="true" />

          {weeks.map((week, rowIdx) => (
            <div key={week.weekKey} className="contents">
              {week.days.map((cell) => {
                const hasWorkout = cell.workouts.length > 0;
                return (
                  <button
                    key={cell.key}
                    type="button"
                    disabled={!hasWorkout}
                    onClick={() => hasWorkout && setSelectedDay(cell)}
                    className={`mx-auto w-9 h-9 rounded-full flex items-center justify-center text-sm tabular-nums transition-colors ${
                      hasWorkout ? 'cursor-pointer' : 'cursor-default'
                    } ${
                      cell.isToday
                        ? hasWorkout
                          ? 'bg-[#0EA5E9] text-white font-semibold ring-2 ring-[#0EA5E9] ring-offset-1'
                          : 'border-2 border-[#0EA5E9] text-[#111827] font-semibold'
                        : hasWorkout
                        ? cell.inMonth
                          ? 'bg-[#E0F2FE] text-[#0369A1] font-semibold hover:bg-[#BAE6FD]'
                          : 'bg-[#F3F4F6] text-[#9CA3AF]'
                        : cell.inMonth
                        ? 'text-[#111827] font-medium'
                        : 'text-[#C4C9D4]'
                    }`}
                  >
                    {cell.dayNum}
                  </button>
                );
              })}

              {/* Weekly streak rail */}
              <div className="relative h-9 flex items-center justify-center">
                <span
                  aria-hidden="true"
                  className={`absolute left-1/2 -translate-x-1/2 w-px bg-[#E5E9F0] ${
                    rowIdx === 0
                      ? 'top-1/2 bottom-[-8px]'
                      : rowIdx === weeks.length - 1
                      ? 'top-[-8px] bottom-1/2'
                      : 'top-[-8px] bottom-[-8px]'
                  }`}
                />
                {week.isCurrentWeek ? (
                  <div className="relative z-10 flex items-center justify-center">
                    <Flame
                      className={`w-8 h-8 ${
                        activeStreakWeeks > 0
                          ? 'text-[#F97316] fill-[#F97316]'
                          : 'text-[#E5E7EB] fill-[#E5E7EB]'
                      }`}
                      strokeWidth={1.5}
                    />
                    <span
                      className={`absolute top-[56%] -translate-y-1/2 text-[11px] font-bold tabular-nums leading-none ${
                        activeStreakWeeks > 0 ? 'text-white' : 'text-white'
                      }`}
                    >
                      {activeStreakWeeks}
                    </span>
                  </div>
                ) : week.workoutCount > 0 ? (
                  <div
                    className="relative z-10 w-5 h-5 rounded-full bg-[#F97316] flex items-center justify-center"
                    title={`${week.workoutCount} séance${week.workoutCount > 1 ? 's' : ''}`}
                  >
                    <Flame className="w-3 h-3 text-white fill-white" />
                  </div>
                ) : (
                  <span
                    className="relative z-10 w-5 h-5 rounded-full bg-white border-2 border-[#E5E7EB]"
                    aria-hidden="true"
                  />
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {selectedDay && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4"
          onClick={() => setSelectedDay(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white border border-[#E5E9F0] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#E5E9F0] flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#111827] capitalize">
                Séances du {formatDateShort(selectedDay.date.toISOString())}
              </h3>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setSelectedDay(null)}
                className="w-8 h-8 rounded-lg hover:bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 divide-y divide-[#F1F4F8]">
              {selectedDay.workouts.map((w) => (
                <div key={w.id} className="py-2.5 space-y-0.5">
                  <p className="text-sm font-semibold text-[#111827]">{w.name}</p>
                  <p className="text-xs text-[#6B7280] tabular-nums">
                    {formatDurationWords(w.durationSec)} · {formatWeight(w.totalVolumeKg, unit)}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
