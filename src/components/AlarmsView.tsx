import { useEffect, useMemo, useState } from 'react';
import {
  AlarmClock,
  AlertTriangle,
  CalendarOff,
  Copy,
  MoreVertical,
  PauseCircle,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Volume2,
} from 'lucide-react';
import type { SmartAlarm, TimeFormat } from '../types';
import {
  ALARM_PROFILE_PRESETS,
  createExampleAlternatingAlarms,
  detectUpcomingConflicts,
  formatAlarmTimeDisplay,
  formatRecurrenceSummary,
  formatShortDateFr,
  getNextAlarmOccurrence,
  getNextOccurrenceLabel,
} from '../lib/alarmSchedule';
import { AlarmIconTile } from './alarms/AlarmIcon';
import { AlarmEditorModal } from './alarms/AlarmEditorModal';
import { SkipAlarmDateModal } from './alarms/SkipAlarmDateModal';
import { generateId } from '../lib/utils';
import {
  copyCustomAlarmAudio,
  isAlarmAudioUnlocked,
  isIOSDevice,
  onAlarmAudioUnlockChange,
  unlockAlarmAudio,
} from '../lib/cardioAlarm';
import {
  isNativeAndroidAlarm,
  syncCustomAudioKeyToNative,
  type NativeAlarmStatus,
} from '../lib/nativeAlarm';

interface AlarmsViewProps {
  alarms: SmartAlarm[];
  timeFormat: TimeFormat;
  nativeStatus?: NativeAlarmStatus | null;
  onRequestExactAlarm?: () => void;
  onRequestNativeNotifications?: () => void;
  onRequestBatteryOpt?: () => void;
  onRequestFullScreenIntent?: () => void;
  onRequestOverlayPermission?: () => void;
  onAddAlarm: (alarm: SmartAlarm) => void;
  onUpdateAlarm: (alarm: SmartAlarm) => void;
  onDeleteAlarm: (id: string) => void;
  onToggleAlarm: (id: string) => void;
  onToggleSkipDate: (id: string, ymd: string) => void;
  onAddBatchAlarms: (alarms: SmartAlarm[]) => void;
  onTestAlarm: (alarm: SmartAlarm) => void;
}

type FilterMode = 'all' | 'active' | 'inactive';

export function AlarmsView({
  alarms,
  timeFormat,
  nativeStatus,
  onRequestExactAlarm,
  onRequestNativeNotifications,
  onRequestBatteryOpt,
  onRequestFullScreenIntent,
  onRequestOverlayPermission,
  onAddAlarm,
  onUpdateAlarm,
  onDeleteAlarm,
  onToggleAlarm,
  onToggleSkipDate,
  onAddBatchAlarms,
  onTestAlarm,
}: AlarmsViewProps) {
  const isNativeAndroid = isNativeAndroidAlarm();
  const isIOS = useMemo(() => !isNativeAndroid && isIOSDevice(), [isNativeAndroid]);
  const [iosAudioUnlocked, setIosAudioUnlocked] = useState(() => isAlarmAudioUnlocked());
  const [now, setNow] = useState(() => new Date());
  const [filter, setFilter] = useState<FilterMode>('all');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingAlarm, setEditingAlarm] = useState<SmartAlarm | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [skipModalAlarmId, setSkipModalAlarmId] = useState<string | null>(null);

  useEffect(() => {
    if (!isIOS) return;
    setIosAudioUnlocked(isAlarmAudioUnlocked());
    return onAlarmAudioUnlockChange((unlocked) => setIosAudioUnlocked(unlocked));
  }, [isIOS]);

  // Keep relative next-occurrence labels fresh every 15s
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Close open 3-dots menu on outside click
  useEffect(() => {
    if (!openMenuId) return;
    const onDocClick = () => setOpenMenuId(null);
    window.addEventListener('click', onDocClick);
    return () => window.removeEventListener('click', onDocClick);
  }, [openMenuId]);

  const conflicts = useMemo(() => detectUpcomingConflicts(alarms, now, 14), [alarms, now]);

  const sortedAlarms = useMemo(() => {
    return [...alarms].sort((a, b) => {
      if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
      return a.time.localeCompare(b.time);
    });
  }, [alarms]);

  // Identify the single soonest active alarm so it gets a subtle visual highlight
  const soonestAlarmId = useMemo(() => {
    let bestId: string | null = null;
    let bestTs = Number.POSITIVE_INFINITY;
    for (const alarm of alarms) {
      if (!alarm.enabled) continue;
      const occ = getNextAlarmOccurrence(alarm, now);
      if (!occ) continue;
      const ts = occ.timestamp;
      if (ts < bestTs) {
        bestTs = ts;
        bestId = alarm.id;
      }
    }
    return bestId;
  }, [alarms, now]);

  const filteredAlarms = useMemo(() => {
    if (filter === 'active') return sortedAlarms.filter((a) => a.enabled);
    if (filter === 'inactive') return sortedAlarms.filter((a) => !a.enabled);
    return sortedAlarms;
  }, [sortedAlarms, filter]);

  const activeCount = useMemo(() => alarms.filter((a) => a.enabled).length, [alarms]);

  const missingNativePermission = Boolean(
    isNativeAndroid &&
      nativeStatus &&
      (!nativeStatus.canScheduleExactAlarms ||
        !nativeStatus.batteryOptimizationIgnored ||
        nativeStatus.overlayPermissionAllowed === false)
  );

  const handleOpenNew = () => {
    unlockAlarmAudio();
    setConfirmDeleteId(null);
    setOpenMenuId(null);
    setEditingAlarm(null);
    setEditorOpen(true);
  };

  const handleOpenEdit = (alarm: SmartAlarm) => {
    unlockAlarmAudio();
    setConfirmDeleteId(null);
    setOpenMenuId(null);
    setEditingAlarm(alarm);
    setEditorOpen(true);
  };

  const handleDuplicate = async (alarm: SmartAlarm) => {
    setOpenMenuId(null);
    const nowIso = new Date().toISOString();
    let nextSoundKey = alarm.customSoundKey;
    let nextSoundName = alarm.customSoundName;
    if (alarm.customSoundKey && alarm.customSoundName) {
      const copiedKey = `alarm_${generateId('snd')}`;
      const ok = await copyCustomAlarmAudio(alarm.customSoundKey, copiedKey);
      if (ok) {
        nextSoundKey = copiedKey;
        void syncCustomAudioKeyToNative(copiedKey, true);
      } else {
        nextSoundKey = undefined;
        nextSoundName = null;
      }
    }
    onAddAlarm({
      ...alarm,
      id: generateId('alm'),
      note: alarm.note ? `${alarm.note} (copie)` : 'Copie',
      soundId: alarm.soundId === 'custom' && !nextSoundName ? 'classic' : alarm.soundId,
      customSoundKey: nextSoundKey,
      customSoundName: nextSoundName,
      firedCount: 0,
      lastFiredDate: undefined,
      skippedDates: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  };

  const handleSkipNext = (alarm: SmartAlarm) => {
    setOpenMenuId(null);
    const occ = getNextAlarmOccurrence(alarm, now);
    if (!occ) return;
    onToggleSkipDate(alarm.id, occ.dateYmd);
  };

  const handleSaveAlarm = (alarm: SmartAlarm) => {
    if (editingAlarm) {
      onUpdateAlarm(alarm);
    } else {
      onAddAlarm(alarm);
    }
  };

  const getProfileLabel = (alarm: SmartAlarm): string => {
    if (alarm.profileId === 'custom') return 'Personnalisé';
    return ALARM_PROFILE_PRESETS.find((p) => p.id === alarm.profileId)?.label ?? 'Défaut';
  };

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      {/* Compact single-row toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {alarms.length > 0 ? (
          <div
            role="tablist"
            aria-label="Filtrer les alarmes"
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#EEF2F6]"
          >
            {(
              [
                { id: 'all', label: 'Toutes', count: alarms.length },
                { id: 'active', label: 'Actives', count: activeCount },
                { id: 'inactive', label: 'Désactivées', count: alarms.length - activeCount },
              ] as Array<{ id: FilterMode; label: string; count: number }>
            ).map((tab) => {
              const selected = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[38px] px-3 sm:px-3.5 rounded-lg text-xs sm:text-[13px] font-medium transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5 ${
                    selected
                      ? 'bg-white text-[#111827] shadow-[0_1px_2px_rgba(15,23,42,0.08)]'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`tabular-nums text-[11px] ${
                      selected ? 'text-teal-700 dark:text-teal-400 font-semibold' : 'text-[#9CA3AF]'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#111827]">Alarmes</h1>
        )}

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleOpenNew}
            className={`min-h-[42px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 active:scale-[0.99] text-white text-sm font-semibold items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              alarms.length > 0 ? 'hidden sm:inline-flex' : 'inline-flex'
            }`}
          >
            <Plus className="w-4 h-4" strokeWidth={2.4} />
            <span>Nouvelle alarme</span>
          </button>
        </div>
      </div>

      {/* Native Android permission prompt (only visible if an Android permission is missing) */}
      {missingNativePermission && nativeStatus && (
        <section className="rounded-2xl bg-white border border-[#E5E9F0] p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/50 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <p className="text-xs sm:text-sm font-medium text-[#111827]">
              Autorisations Android requises pour déclencher les alarmes en arrière-plan
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {!nativeStatus.canScheduleExactAlarms && onRequestExactAlarm && (
              <button
                type="button"
                onClick={onRequestExactAlarm}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#92400E] text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer"
              >
                <span>Autoriser les alarmes exactes</span>
                <span className="font-semibold shrink-0">Configurer</span>
              </button>
            )}
            {!nativeStatus.batteryOptimizationIgnored && onRequestBatteryOpt && (
              <button
                type="button"
                onClick={onRequestBatteryOpt}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] hover:bg-[#EEF2F6] text-[#374151] text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer"
              >
                <span>Batterie sans restriction</span>
                <span className="font-semibold shrink-0">Optimiser</span>
              </button>
            )}
            {nativeStatus.overlayPermissionAllowed === false && onRequestOverlayPermission && (
              <button
                type="button"
                onClick={onRequestOverlayPermission}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#92400E] text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer"
              >
                <span>Afficher au-dessus des applis</span>
                <span className="font-semibold shrink-0">Autoriser</span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* iOS Safari / PWA alarm note & one-tap audio unlock */}
      {isIOS && (
        <section className="rounded-2xl bg-white border border-[#E5E9F0] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                iosAudioUnlocked
                  ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-600 dark:text-teal-400'
                  : 'bg-[#FFFBEB] text-[#B45309]'
              }`}
            >
              <Volume2 className="w-4 h-4" />
            </div>
            <p className="text-xs sm:text-[13px] text-[#374151] leading-relaxed">
              Sur iPhone/iPad (Safari / PWA), Apple empêche les alarmes web de sonner si l’app est
              fermée ou l’écran verrouillé. Gardez Kinetik ouverte pour déclencher le son.
            </p>
          </div>
          {!iosAudioUnlocked && (
            <button
              type="button"
              onClick={() => unlockAlarmAudio()}
              className="min-h-[40px] px-3.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              Activer le son
            </button>
          )}
        </section>
      )}

      {/* Conflict Alert */}
      {conflicts.length > 0 && (
        <div
          role="alert"
          className="rounded-2xl bg-[#FFFBEB] border border-[#FDE68A] px-4 py-3 flex items-start gap-3 text-xs sm:text-[13px] text-[#92400E]"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309]" />
          <div className="space-y-0.5">
            <p className="font-semibold">
              {conflicts.length} chevauchement{conflicts.length > 1 ? 's' : ''} détecté{conflicts.length > 1 ? 's' : ''} sur les 14 prochains jours
            </p>
            <p>
              {formatShortDateFr(conflicts[0].dateYmd)} à{' '}
              <span className="tabular-nums font-medium">
                {formatAlarmTimeDisplay(conflicts[0].time, timeFormat)}
              </span>{' '}
              : {conflicts[0].alarmNotes.join(' et ')}.
            </p>
          </div>
        </div>
      )}

      {/* Main Alarm List / Responsive Grid */}
      {alarms.length === 0 ? (
        <section className="rounded-2xl bg-white border border-[#E5E9F0] p-8 sm:p-14 text-center space-y-6">
          <div className="mx-auto w-16 h-16 rounded-2xl bg-teal-50 dark:bg-teal-950/50 text-teal-600 dark:text-teal-400 flex items-center justify-center">
            <AlarmClock className="w-8 h-8" strokeWidth={1.8} />
          </div>
          <div className="max-w-md mx-auto space-y-2">
            <h2 className="text-lg sm:text-xl font-semibold text-[#111827]">
              Aucune alarme enregistrée
            </h2>
            <p className="text-sm text-[#6B7280] leading-relaxed">
              Créez une alarme quotidienne, toutes les 2 semaines, mensuelle ou annuelle pour organiser vos rappels.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={handleOpenNew}
              className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" strokeWidth={2.4} />
              Ajouter une alarme
            </button>
            <button
              type="button"
              onClick={() => onAddBatchAlarms(createExampleAlternatingAlarms())}
              className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] hover:bg-[#EEF2F6] text-[#374151] text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              Charger un horaire alterné (2 sem.)
            </button>
          </div>
        </section>
      ) : filteredAlarms.length === 0 ? (
        <div className="rounded-2xl bg-white border border-[#E5E9F0] p-10 text-center space-y-3">
          <p className="text-sm text-[#6B7280]">Aucune alarme dans ce filtre.</p>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className="min-h-[40px] px-4 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] hover:bg-[#EEF2F6] text-xs font-medium text-[#374151] cursor-pointer whitespace-nowrap"
          >
            Afficher toutes les alarmes
          </button>
        </div>
      ) : (
        <div
          className={`grid gap-3.5 items-stretch ${
            filteredAlarms.length === 1 ? 'grid-cols-1 max-w-2xl' : 'grid-cols-1 md:grid-cols-2'
          }`}
        >
          {filteredAlarms.map((alarm) => {
            const nextStatusText = getNextOccurrenceLabel(alarm, now);
            const recurrenceText = formatRecurrenceSummary(alarm);
            const nextOcc = alarm.enabled ? getNextAlarmOccurrence(alarm, now) : null;
            const skippedCount = alarm.skippedDates?.length ?? 0;
            const isConfirmingDelete = confirmDeleteId === alarm.id;
            const isSoonest = alarm.enabled && alarm.id === soonestAlarmId;
            const profileLabel = alarm.profileId !== 'default' ? getProfileLabel(alarm) : null;

            return (
              <article
                key={alarm.id}
                onClick={() => handleOpenEdit(alarm)}
                className={`group relative rounded-2xl bg-white border flex flex-col justify-between transition-all duration-150 cursor-pointer ${
                  isSoonest
                    ? 'border-teal-500/45 shadow-[0_1px_2px_rgba(13,148,136,0.08)] hover:border-teal-500/70'
                    : 'border-[#E5E9F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-[#CBD5E1]'
                } ${openMenuId === alarm.id ? 'z-30' : ''}`}
              >
                {/* Upper content: Icon + Time + Switch + Recurrence & clean metadata */}
                <div className="p-4 sm:p-5 flex-1 flex flex-col gap-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <AlarmIconTile
                        icon={alarm.icon}
                        color={alarm.color}
                        enabled={alarm.enabled}
                        size="md"
                      />
                      <div className="min-w-0 space-y-1">
                        <span
                          className={`block font-display text-[28px] sm:text-[32px] font-semibold tracking-tight tabular-nums leading-none ${
                            alarm.enabled ? 'text-[#111827]' : 'text-[#9CA3AF]'
                          }`}
                        >
                          {formatAlarmTimeDisplay(alarm.time, timeFormat)}
                        </span>
                        <p
                          className={`text-sm font-medium truncate ${
                            alarm.enabled ? 'text-[#374151]' : 'text-[#9CA3AF]'
                          }`}
                        >
                          {alarm.note || 'Sans note'}
                        </p>
                      </div>
                    </div>

                    {/* Primary Switch toggle */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={alarm.enabled}
                      aria-label={alarm.enabled ? 'Désactiver l’alarme' : 'Activer l’alarme'}
                      onClick={(e) => {
                        e.stopPropagation();
                        unlockAlarmAudio();
                        onToggleAlarm(alarm.id);
                      }}
                      className={`relative mt-1 shrink-0 w-12 h-7 rounded-full transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 ${
                        alarm.enabled ? 'bg-teal-600' : 'bg-[#CBD5E1] dark:bg-slate-600'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform duration-150 ${
                          alarm.enabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Schedule & unboxed metadata */}
                  <div className="space-y-1 min-w-0">
                    <p
                      className={`text-[13px] leading-snug ${
                        alarm.enabled ? 'text-[#4B5563]' : 'text-[#9CA3AF]'
                      }`}
                    >
                      {recurrenceText}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs tabular-nums">
                      <span
                        className={
                          isSoonest
                            ? 'font-semibold text-teal-700 dark:text-teal-400'
                            : alarm.enabled
                            ? 'font-medium text-[#6B7280]'
                            : 'text-[#9CA3AF]'
                        }
                      >
                        {isSoonest ? `Prochaine · ${nextStatusText}` : nextStatusText}
                      </span>
                      {profileLabel && (
                        <>
                          <span aria-hidden="true" className="text-[#CBD5E1] dark:text-slate-600">
                            ·
                          </span>
                          <span className="text-[#6B7280]">{profileLabel}</span>
                        </>
                      )}
                      {skippedCount > 0 && (
                        <>
                          <span aria-hidden="true" className="text-[#CBD5E1] dark:text-slate-600">
                            ·
                          </span>
                          <span className="text-[#6B7280]">
                            {skippedCount} ignorée{skippedCount > 1 ? 's' : ''}
                          </span>
                        </>
                      )}
                      {alarm.soundId === 'custom' && alarm.customSoundName && (
                        <>
                          <span aria-hidden="true" className="text-[#CBD5E1] dark:text-slate-600">
                            ·
                          </span>
                          <span className="text-[#6B7280] truncate max-w-[160px]" title={alarm.customSoundName}>
                            {alarm.customSoundName}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Hairline footer: inline delete confirmation OR crisp quick actions */}
                {isConfirmingDelete ? (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="px-4 sm:px-5 py-2.5 border-t border-[#FECACA] bg-[#FEF2F2] rounded-b-2xl flex items-center justify-between gap-2"
                  >
                    <span className="text-xs font-medium text-[#991B1B]">
                      Effacer cette alarme ?
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[36px] px-3 rounded-lg border border-[#E5E9F0] bg-white text-xs font-medium text-[#374151] cursor-pointer whitespace-nowrap"
                      >
                        Annuler
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onDeleteAlarm(alarm.id);
                        }}
                        className="min-h-[36px] px-3 rounded-lg bg-[#DC3B2A] hover:bg-[#B91C1C] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Effacer
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="px-3 sm:px-4 py-1.5 border-t border-[#F1F4F8] dark:border-[#1f2d42] flex items-center justify-between gap-1"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuId(null);
                        unlockAlarmAudio();
                        onTestAlarm(alarm);
                      }}
                      className="min-h-[40px] px-2.5 rounded-lg text-xs font-medium text-[#6B7280] hover:bg-teal-50 dark:hover:bg-teal-950/40 hover:text-teal-700 dark:hover:text-teal-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Tester</span>
                    </button>

                    <div className="relative flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(alarm)}
                        aria-label="Modifier l’alarme"
                        title="Modifier"
                        className="min-h-[40px] px-2.5 rounded-lg text-xs font-medium text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Modifier</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuId(null);
                          setConfirmDeleteId((prev) => (prev === alarm.id ? null : alarm.id));
                        }}
                        aria-label="Supprimer l’alarme"
                        title="Supprimer"
                        className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-[#6B7280] hover:bg-[#FEF2F2] hover:text-[#DC3B2A] transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenMenuId((prev) => (prev === alarm.id ? null : alarm.id))
                        }
                        aria-label="Plus d’options"
                        title="Plus d’options"
                        className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors cursor-pointer"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>

                      {openMenuId === alarm.id && (
                        <div className="absolute right-0 bottom-11 z-40 w-56 rounded-xl bg-white border border-[#E5E9F0] shadow-xl py-1.5 animate-fade-in">
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(alarm)}
                            className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] flex items-center gap-2.5 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5 text-[#6B7280]" />
                            Modifier
                          </button>
                          {nextOcc && (
                            <button
                              type="button"
                              onClick={() => handleSkipNext(alarm)}
                              className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] flex items-center gap-2.5 cursor-pointer"
                            >
                              <PauseCircle className="w-3.5 h-3.5 text-amber-600" />
                              Ignorer la prochaine ({formatShortDateFr(nextOcc.dateYmd)})
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              setSkipModalAlarmId(alarm.id);
                            }}
                            className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] flex items-center gap-2.5 cursor-pointer"
                          >
                            <CalendarOff className="w-3.5 h-3.5 text-amber-600" />
                            Ignorer une date…
                          </button>
                          {skippedCount > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuId(null);
                                onUpdateAlarm({ ...alarm, skippedDates: [] });
                              }}
                              className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] flex items-center gap-2.5 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-sky-600" />
                              Rétablir {skippedCount} date{skippedCount > 1 ? 's' : ''} ignorée{skippedCount > 1 ? 's' : ''}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDuplicate(alarm)}
                            className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] flex items-center gap-2.5 cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5 text-[#6B7280]" />
                            Dupliquer
                          </button>
                          <div className="my-1 border-t border-[#E5E9F0]" />
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              onDeleteAlarm(alarm.id);
                            }}
                            className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#DC3B2A] hover:bg-[#FEF2F2] flex items-center gap-2.5 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Supprimer
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Mobile Floating Action Button (+) */}
      <button
        type="button"
        onClick={handleOpenNew}
        aria-label="Ajouter une alarme"
        className="sm:hidden fixed bottom-20 right-4 z-30 w-14 h-14 rounded-full bg-teal-600 hover:bg-teal-700 text-white shadow-lg shadow-teal-900/25 flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
      >
        <Plus className="w-6 h-6" strokeWidth={2.4} />
      </button>

      {/* Alarm Editor Modal */}
      <AlarmEditorModal
        isOpen={editorOpen}
        initialAlarm={editingAlarm}
        timeFormat={timeFormat}
        onClose={() => setEditorOpen(false)}
        onSave={handleSaveAlarm}
        onDelete={onDeleteAlarm}
      />

      {/* Skip Specific Date Modal */}
      <SkipAlarmDateModal
        isOpen={Boolean(skipModalAlarmId)}
        alarm={alarms.find((a) => a.id === skipModalAlarmId) ?? null}
        timeFormat={timeFormat}
        onClose={() => setSkipModalAlarmId(null)}
        onToggleSkipDate={onToggleSkipDate}
        onClearAllSkipped={(target) => onUpdateAlarm({ ...target, skippedDates: [] })}
      />
    </div>
  );
}
