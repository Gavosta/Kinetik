import { useEffect, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import type { AlarmAdvancedRecurrence, AlarmEndType, AlarmRecurrenceUnit } from '../../types';
import {
  formatAdvancedRecurrenceText,
  getNthWeekdayOfMonth,
  getWeekdayFromYmd,
  normalizeDaysOfWeek,
  parseLocalYmd,
  WEEKDAYS_MON_FIRST,
} from '../../lib/alarmSchedule';

interface AdvancedRecurrenceModalProps {
  isOpen: boolean;
  value: AlarmAdvancedRecurrence;
  startDate: string;
  onCancel: () => void;
  onConfirm: (next: AlarmAdvancedRecurrence) => void;
}

const UNIT_OPTIONS: Array<{ value: AlarmRecurrenceUnit; singular: string; plural: string; label: string }> = [
  { value: 'days', singular: 'jour', plural: 'jours', label: 'Tous les jours' },
  { value: 'weeks', singular: 'semaine', plural: 'semaines', label: 'Toutes les semaines' },
  { value: 'months', singular: 'mois', plural: 'mois', label: 'Tous les mois' },
  { value: 'years', singular: 'an', plural: 'ans', label: 'Tous les ans' },
];

const WEEKDAY_LONG_FR = [
  'dimanche',
  'lundi',
  'mardi',
  'mercredi',
  'jeudi',
  'vendredi',
  'samedi',
];

export function AdvancedRecurrenceModal({
  isOpen,
  value,
  startDate,
  onCancel,
  onConfirm,
}: AdvancedRecurrenceModalProps) {
  const [draft, setDraft] = useState<AlarmAdvancedRecurrence>(value);

  useEffect(() => {
    if (isOpen) {
      const anchorDay = parseLocalYmd(startDate) ? getWeekdayFromYmd(startDate) : 1;
      setDraft({
        ...value,
        interval: Math.max(1, Math.floor(value.interval || 1)),
        daysOfWeek: normalizeDaysOfWeek(value.daysOfWeek, anchorDay),
        monthMode: value.monthMode ?? 'dayOfMonth',
        endType: value.endType ?? 'never',
        endCount: value.endCount ?? 10,
        endDate: value.endDate ?? startDate,
      });
    }
  }, [isOpen, value, startDate]);

  if (!isOpen) return null;

  const anchorDay = parseLocalYmd(startDate) ? getWeekdayFromYmd(startDate) : 1;
  const anchorParsed = parseLocalYmd(startDate);
  const anchorNth = anchorParsed ? getNthWeekdayOfMonth(startDate) : null;
  const selectedDays = normalizeDaysOfWeek(draft.daysOfWeek, anchorDay);
  const unitMeta = UNIT_OPTIONS.find((u) => u.value === draft.unit) ?? UNIT_OPTIONS[1];
  const isFeminineUnit = draft.unit === 'weeks';

  const toggleWeekday = (jsDay: number) => {
    const exists = selectedDays.includes(jsDay);
    if (exists && selectedDays.length === 1) return; // keep at least one active weekday
    const nextDays = exists
      ? selectedDays.filter((d) => d !== jsDay)
      : [...selectedDays, jsDay];
    setDraft((prev) => ({
      ...prev,
      daysOfWeek: normalizeDaysOfWeek(nextDays, anchorDay),
    }));
  };

  const previewText = formatAdvancedRecurrenceText(draft, startDate);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="adv-recurrence-title"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white border border-[#E5E9F0] shadow-2xl overflow-hidden animate-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E5E9F0] flex items-center justify-between gap-3">
          <h3 id="adv-recurrence-title" className="text-base font-semibold text-[#111827]">
            Récurrence avancée
          </h3>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Fermer"
            className="min-h-[40px] min-w-[40px] -mr-2 rounded-xl flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[75vh] overflow-y-auto">
          {/* Interval & Unit */}
          <div className="space-y-2.5">
            <label className="block text-xs font-medium text-[#6B7280]">
              Fréquence de répétition
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm text-[#374151] whitespace-nowrap">
                {isFeminineUnit ? 'Toutes les' : 'Tous les'}
              </span>
              <div className="inline-flex items-center rounded-xl border border-[#E5E9F0] bg-[#F7F8FA]">
                <button
                  type="button"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      interval: Math.max(1, (prev.interval || 1) - 1),
                    }))
                  }
                  aria-label="Diminuer l’intervalle"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#374151] hover:bg-[#E5E7EB] rounded-l-xl transition-colors cursor-pointer"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={draft.interval}
                  onChange={(e) => {
                    const n = parseInt(e.target.value, 10);
                    setDraft((prev) => ({
                      ...prev,
                      interval: Number.isFinite(n) ? Math.min(365, Math.max(1, n)) : 1,
                    }));
                  }}
                  aria-label="Intervalle"
                  className="w-12 text-center text-sm font-semibold tabular-nums bg-transparent text-[#111827] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      interval: Math.min(365, (prev.interval || 1) + 1),
                    }))
                  }
                  aria-label="Augmenter l’intervalle"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#374151] hover:bg-[#E5E7EB] rounded-r-xl transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              <span className="text-sm font-medium text-[#111827]">
                {draft.interval === 1 ? unitMeta.singular : unitMeta.plural}
              </span>
            </div>

            <select
              value={draft.unit}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  unit: e.target.value as AlarmRecurrenceUnit,
                }))
              }
              aria-label="Unité de récurrence"
              className="w-full h-11 px-3.5 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] text-sm font-medium text-[#111827] focus:outline-none focus:border-teal-600 cursor-pointer"
            >
              {UNIT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Weekday selector circles for weekly recurrence (AMdroid Screenshot 3) */}
          {draft.unit === 'weeks' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#6B7280]">Jours de la semaine</span>
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, daysOfWeek: [1, 2, 3, 4, 5] }))}
                    className="text-teal-700 dark:text-teal-400 hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Lun–Ven
                  </button>
                  <span className="text-[#9CA3AF]">·</span>
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, daysOfWeek: [1, 2, 3, 4, 5, 6, 0] }))}
                    className="text-teal-700 dark:text-teal-400 hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Tous
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-7 gap-1.5">
                {WEEKDAYS_MON_FIRST.map((day) => {
                  const selected = selectedDays.includes(day.jsDay);
                  return (
                    <button
                      key={day.jsDay}
                      type="button"
                      onClick={() => toggleWeekday(day.jsDay)}
                      aria-pressed={selected}
                      className={`min-h-[44px] w-full rounded-full text-[11px] font-semibold tracking-tight transition-colors cursor-pointer flex items-center justify-center border ${
                        selected
                          ? 'bg-teal-600 border-teal-600 text-white'
                          : 'bg-transparent border-teal-600/50 text-[#111827] hover:bg-teal-50 dark:hover:bg-teal-950/40'
                      }`}
                    >
                      {day.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Monthly mode */}
          {draft.unit === 'months' && anchorParsed && anchorNth && (
            <div className="space-y-2">
              <label className="block text-xs font-medium text-[#6B7280]">Règle mensuelle</label>
              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, monthMode: 'dayOfMonth' }))}
                  className={`min-h-[44px] px-3.5 rounded-xl border text-left text-sm transition-colors cursor-pointer ${
                    (draft.monthMode ?? 'dayOfMonth') === 'dayOfMonth'
                      ? 'border-teal-600 bg-teal-50 text-teal-900 dark:bg-teal-950/40 dark:text-teal-100 font-medium'
                      : 'border-[#E5E9F0] bg-[#F7F8FA] text-[#374151]'
                  }`}
                >
                  Le {anchorParsed.day} de chaque mois
                </button>
                <button
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, monthMode: 'weekdayOfMonth' }))}
                  className={`min-h-[44px] px-3.5 rounded-xl border text-left text-sm transition-colors cursor-pointer ${
                    draft.monthMode === 'weekdayOfMonth'
                      ? 'border-teal-600 bg-teal-50 text-teal-900 dark:bg-teal-950/40 dark:text-teal-100 font-medium'
                      : 'border-[#E5E9F0] bg-[#F7F8FA] text-[#374151]'
                  }`}
                >
                  Le{' '}
                  {anchorNth.isLast && anchorNth.ordinal >= 4
                    ? 'dernier'
                    : anchorNth.ordinal === 1
                    ? '1er'
                    : `${anchorNth.ordinal}e`}{' '}
                  {WEEKDAY_LONG_FR[anchorNth.weekday]} du mois
                </button>
              </div>
            </div>
          )}

          {/* End condition */}
          <div className="space-y-2.5">
            <label htmlFor="adv-end-type" className="block text-xs font-medium text-[#6B7280]">
              Fin de la récurrence
            </label>
            <select
              id="adv-end-type"
              value={draft.endType}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  endType: e.target.value as AlarmEndType,
                }))
              }
              className="w-full h-11 px-3.5 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] text-sm font-medium text-[#111827] focus:outline-none focus:border-teal-600 cursor-pointer"
            >
              <option value="never">Toujours</option>
              <option value="until">Jusqu’à une date</option>
              <option value="count">Nombre de fois</option>
            </select>

            {draft.endType === 'until' && (
              <input
                type="date"
                value={draft.endDate || startDate}
                min={startDate}
                onChange={(e) => setDraft((prev) => ({ ...prev, endDate: e.target.value }))}
                aria-label="Date de fin"
                className="w-full h-11 px-3.5 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] text-sm text-[#111827] focus:outline-none focus:border-teal-600"
              />
            )}

            {draft.endType === 'count' && (
              <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA]">
                <span className="text-sm text-[#374151]">Arrêter après</span>
                <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        endCount: Math.max(1, (prev.endCount || 1) - 1),
                      }))
                    }
                    className="min-h-[40px] min-w-[40px] rounded-lg border border-[#E5E9F0] bg-white flex items-center justify-center text-[#111827] cursor-pointer"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="w-10 text-center text-sm font-semibold tabular-nums text-[#111827]">
                    {draft.endCount || 1}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        endCount: Math.min(999, (prev.endCount || 1) + 1),
                      }))
                    }
                    className="min-h-[40px] min-w-[40px] rounded-lg border border-[#E5E9F0] bg-white flex items-center justify-center text-[#111827] cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                  <span className="text-sm text-[#6B7280]">fois</span>
                </div>
              </div>
            )}
          </div>

          {/* Live summary preview */}
          <div className="pt-3 border-t border-[#E5E9F0]">
            <p className="text-xs text-[#6B7280] mb-1">Aperçu</p>
            <p className="text-sm font-medium text-[#111827]">{previewText}</p>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-[#E5E9F0] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] px-4 rounded-xl text-sm font-semibold text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Annuler
          </button>
          <button
            type="button"
            onClick={() => onConfirm(draft)}
            className="min-h-[44px] px-5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}
