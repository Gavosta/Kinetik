import { useEffect, useMemo, useState } from 'react';
import { CalendarOff, Check, Plus, RotateCcw, X } from 'lucide-react';
import type { SmartAlarm, TimeFormat } from '../../types';
import {
  addDaysYmd,
  formatAlarmTimeDisplay,
  formatRecurrenceSummary,
  formatShortDateFr,
  isAlarmActiveOnDate,
  parseLocalYmd,
  toLocalYmd,
} from '../../lib/alarmSchedule';

interface SkipAlarmDateModalProps {
  isOpen: boolean;
  alarm: SmartAlarm | null;
  timeFormat: TimeFormat;
  onClose: () => void;
  onToggleSkipDate: (id: string, ymd: string) => void;
  onClearAllSkipped: (alarm: SmartAlarm) => void;
}

export function SkipAlarmDateModal({
  isOpen,
  alarm,
  timeFormat,
  onClose,
  onToggleSkipDate,
  onClearAllSkipped,
}: SkipAlarmDateModalProps) {
  const todayYmd = toLocalYmd(new Date());
  const [selectedDate, setSelectedDate] = useState(todayYmd);

  useEffect(() => {
    if (!isOpen || !alarm) return;
    // Default the picker to the next non-skipped active occurrence (or today)
    let fallback = todayYmd;
    for (let offset = 0; offset <= 90; offset += 1) {
      const candidate = addDaysYmd(todayYmd, offset);
      if (isAlarmActiveOnDate(alarm, candidate)) {
        fallback = candidate;
        break;
      }
    }
    setSelectedDate(fallback);
  }, [isOpen, alarm?.id, todayYmd]); // eslint-disable-line react-hooks/exhaustive-deps

  const upcomingDates = useMemo(() => {
    if (!alarm) return [];
    const results: Array<{ ymd: string; skipped: boolean }> = [];
    const skippedSet = new Set(alarm.skippedDates || []);
    for (let offset = 0; offset <= 60 && results.length < 10; offset += 1) {
      const ymd = addDaysYmd(todayYmd, offset);
      if (isAlarmActiveOnDate(alarm, ymd, { ignoreSkipped: true })) {
        results.push({ ymd, skipped: skippedSet.has(ymd) });
      }
    }
    return results;
  }, [alarm, todayYmd]);

  if (!isOpen || !alarm) return null;

  const skippedDates = [...(alarm.skippedDates || [])].sort();
  const isSelectedValid = Boolean(parseLocalYmd(selectedDate));
  const isSelectedSkipped = skippedDates.includes(selectedDate);
  const isSelectedInSchedule =
    isSelectedValid && isAlarmActiveOnDate(alarm, selectedDate, { ignoreSkipped: true });

  const handleApplySelectedDate = () => {
    if (!isSelectedValid) return;
    onToggleSkipDate(alarm.id, selectedDate);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="skip-date-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white border border-[#E5E9F0] shadow-2xl overflow-hidden animate-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E5E9F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-[#B45309] flex items-center justify-center shrink-0">
              <CalendarOff className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="skip-date-modal-title"
                className="text-sm sm:text-base font-semibold text-[#111827] truncate"
              >
                Ignorer une date
              </h2>
              <p className="text-xs text-[#6B7280] tabular-nums truncate">
                {formatAlarmTimeDisplay(alarm.time, timeFormat)}
                {alarm.note ? ` · ${alarm.note}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-5">
          <p className="text-xs text-[#6B7280] leading-relaxed">
            {formatRecurrenceSummary(alarm)}
          </p>

          {/* Custom date picker */}
          <div className="space-y-2">
            <label
              htmlFor="skip-date-input"
              className="block text-xs font-medium text-[#374151]"
            >
              Choisir une date précise
            </label>
            <div className="flex items-center gap-2">
              <input
                id="skip-date-input"
                type="date"
                value={selectedDate}
                min={todayYmd}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="flex-1 min-w-0 h-11 px-3 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] text-sm text-[#111827] tabular-nums focus:outline-none focus:border-teal-600"
              />
              <button
                type="button"
                disabled={!isSelectedValid}
                onClick={handleApplySelectedDate}
                className={`min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  isSelectedSkipped
                    ? 'bg-sky-600 hover:bg-sky-700 text-white'
                    : 'bg-teal-600 hover:bg-teal-700 text-white'
                }`}
              >
                {isSelectedSkipped ? (
                  <>
                    <RotateCcw className="w-3.5 h-3.5" />
                    Rétablir
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    Ignorer
                  </>
                )}
              </button>
            </div>
            {isSelectedValid && (
              <p className="text-[11px] text-[#6B7280]">
                {isSelectedSkipped
                  ? `${formatShortDateFr(selectedDate)} est déjà ignorée.`
                  : isSelectedInSchedule
                  ? `L’alarme est prévue le ${formatShortDateFr(selectedDate)}.`
                  : `L’alarme n’est pas prévue le ${formatShortDateFr(selectedDate)} (vous pouvez quand même l’ignorer).`}
              </p>
            )}
          </div>

          {/* Upcoming scheduled occurrences quick toggle list */}
          {upcomingDates.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-[#374151]">
                Prochaines occurrences
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {upcomingDates.map(({ ymd, skipped }) => (
                  <button
                    key={ymd}
                    type="button"
                    onClick={() => onToggleSkipDate(alarm.id, ymd)}
                    className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      skipped
                        ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7]'
                        : 'border-[#E5E9F0] bg-[#F7F8FA] text-[#111827] hover:bg-[#EEF2F6]'
                    }`}
                  >
                    <span className="tabular-nums truncate">
                      {formatShortDateFr(ymd)}
                    </span>
                    <span
                      className={`shrink-0 text-[11px] font-semibold inline-flex items-center gap-1 ${
                        skipped ? 'text-[#B45309]' : 'text-[#6B7280]'
                      }`}
                    >
                      {skipped ? (
                        <>
                          <CalendarOff className="w-3 h-3" />
                          Ignorée
                        </>
                      ) : (
                        <>
                          <Check className="w-3 h-3 text-teal-600 dark:text-teal-400" />
                          Active
                        </>
                      )}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Currently skipped dates list */}
          {skippedDates.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-[#E5E9F0]">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-[#374151]">
                  Dates ignorées ({skippedDates.length})
                </p>
                {skippedDates.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onClearAllSkipped(alarm)}
                    className="text-xs font-medium text-sky-700 dark:text-sky-400 hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Tout rétablir
                  </button>
                )}
              </div>
              <div className="space-y-1.5">
                {skippedDates.map((ymd) => (
                  <div
                    key={ymd}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#F7F8FA] border border-[#E5E9F0] flex items-center justify-between gap-2"
                  >
                    <span className="text-xs font-medium text-[#374151] tabular-nums">
                      {formatShortDateFr(ymd)} ({ymd})
                    </span>
                    <button
                      type="button"
                      onClick={() => onToggleSkipDate(alarm.id, ymd)}
                      className="min-h-[32px] px-2.5 rounded-lg text-xs font-medium text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/40 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Rétablir
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-[#E5E9F0] bg-white flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-5 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white text-sm font-medium cursor-pointer whitespace-nowrap"
          >
            Terminé
          </button>
        </div>
      </div>
    </div>
  );
}
