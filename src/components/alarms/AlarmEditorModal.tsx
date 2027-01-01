import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Play,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AlarmProfileId,
  AlarmRecurrencePreset,
  AlarmSoundId,
  SmartAlarm,
  TimeFormat,
} from '../../types';
import {
  ALARM_PROFILE_PRESETS,
  createDefaultAlarm,
  formatAlarmTimeDisplay,
  formatRecurrenceSummary,
  getNextOccurrenceLabel,
} from '../../lib/alarmSchedule';
import {
  BUILTIN_ALARM_SOUNDS,
  deleteCustomAlarmAudio,
  loadAlarmPrefs,
  previewAlarmSound,
  saveCustomAlarmAudio,
  stopAlarmLoop,
  updateActiveAlarmVolume,
} from '../../lib/cardioAlarm';
import { generateId } from '../../lib/utils';
import { ALARM_COLOR_OPTIONS, ALARM_ICON_OPTIONS, AlarmIconTile } from './AlarmIcon';
import { AdvancedRecurrenceModal } from './AdvancedRecurrenceModal';

interface AlarmEditorModalProps {
  isOpen: boolean;
  initialAlarm: SmartAlarm | null;
  timeFormat: TimeFormat;
  onClose: () => void;
  onSave: (alarm: SmartAlarm) => void;
  onDelete?: (id: string) => void;
}

const RECURRENCE_OPTIONS: Array<{ value: AlarmRecurrencePreset; label: string }> = [
  { value: 'once', label: 'Une fois' },
  { value: 'daily', label: 'Tous les jours' },
  { value: 'weekdays', label: 'Jours de semaine (Lun–Ven)' },
  { value: 'weekends', label: 'Fins de semaine (Sam–Dim)' },
  { value: 'advanced', label: 'Avancé' },
];

export function AlarmEditorModal({
  isOpen,
  initialAlarm,
  timeFormat,
  onClose,
  onSave,
  onDelete,
}: AlarmEditorModalProps) {
  const [draft, setDraft] = useState<SmartAlarm>(() => initialAlarm ?? createDefaultAlarm());
  const [advModalOpen, setAdvModalOpen] = useState(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [audioMsg, setAudioMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const volumePreviewTimerRef = useRef<number | null>(null);
  const previewResetTimerRef = useRef<number | null>(null);
  const uploadedTempKeysRef = useRef<string[]>([]);

  const clearPreviewTimers = () => {
    if (volumePreviewTimerRef.current !== null) {
      window.clearTimeout(volumePreviewTimerRef.current);
      volumePreviewTimerRef.current = null;
    }
    if (previewResetTimerRef.current !== null) {
      window.clearTimeout(previewResetTimerRef.current);
      previewResetTimerRef.current = null;
    }
  };

  const cleanupTempUploads = (keepKey?: string) => {
    const toDelete = uploadedTempKeysRef.current.filter((key) => key !== keepKey);
    uploadedTempKeysRef.current = [];
    for (const key of toDelete) {
      void deleteCustomAlarmAudio(key);
    }
  };

  useEffect(() => {
    if (isOpen) {
      uploadedTempKeysRef.current = [];
      const legacyGlobalName = loadAlarmPrefs().customSoundName;
      if (initialAlarm) {
        const hasOwnCustom = Boolean(initialAlarm.customSoundName);
        const inheritLegacy =
          !hasOwnCustom &&
          !initialAlarm.customSoundKey &&
          initialAlarm.soundId === 'custom' &&
          Boolean(legacyGlobalName);
        setDraft({
          ...initialAlarm,
          customSoundName: inheritLegacy ? legacyGlobalName : initialAlarm.customSoundName ?? null,
          challenge: 'none',
          advancedRecurrence: { ...initialAlarm.advancedRecurrence },
          skippedDates: [...(initialAlarm.skippedDates || [])],
        });
      } else {
        setDraft(
          createDefaultAlarm({
            challenge: 'none',
            customSoundKey: undefined,
            customSoundName: null,
          })
        );
      }
      setAudioMsg(null);
      setIconPickerOpen(false);
      setAdvModalOpen(false);
      setConfirmDelete(false);
    } else {
      clearPreviewTimers();
      stopAlarmLoop();
      setIsPreviewing(false);
    }
    return () => {
      clearPreviewTimers();
      stopAlarmLoop();
    };
  }, [isOpen, initialAlarm]);

  if (!isOpen) return null;

  const isEditing = Boolean(initialAlarm);
  const customSoundName = draft.customSoundName ?? null;

  const playDraftExcerpt = async (
    targetDraft: SmartAlarm,
    options?: { durationMs?: number; skipVibrate?: boolean }
  ) => {
    const resolvedSoundId =
      targetDraft.soundId === 'custom' && !targetDraft.customSoundName
        ? 'classic'
        : targetDraft.soundId;
    const durationMs = options?.durationMs ?? 2600;
    setIsPreviewing(true);
    if (previewResetTimerRef.current !== null) {
      window.clearTimeout(previewResetTimerRef.current);
    }
    await previewAlarmSound(
      {
        soundId: resolvedSoundId,
        customSoundName: targetDraft.customSoundName ?? null,
        volume: targetDraft.volume,
        vibrate: targetDraft.vibrate,
        autoStopOnEnd: true,
      },
      {
        customSoundKey: targetDraft.customSoundKey,
        durationMs,
        skipVibrate: options?.skipVibrate,
      }
    );
    previewResetTimerRef.current = window.setTimeout(() => {
      setIsPreviewing(false);
      previewResetTimerRef.current = null;
    }, durationMs);
  };

  const handleProfileChange = (profileId: AlarmProfileId) => {
    if (profileId === 'custom') {
      setDraft((prev) => ({ ...prev, profileId: 'custom' }));
      return;
    }
    const preset = ALARM_PROFILE_PRESETS.find((p) => p.id === profileId);
    if (!preset) return;
    setDraft((prev) => ({
      ...prev,
      profileId,
      soundId: preset.soundId,
      volume: preset.volume,
      vibrate: preset.vibrate,
      progressiveVolume: preset.progressiveVolume,
      snoozeMin: preset.snoozeMin,
      challenge: 'none',
    }));
  };

  const patchCustomSetting = <K extends keyof SmartAlarm>(key: K, value: SmartAlarm[K]) => {
    setDraft((prev) => ({
      ...prev,
      [key]: value,
      profileId: 'custom',
    }));
  };

  const handleSoundChange = (soundId: AlarmSoundId) => {
    const nextDraft: SmartAlarm = { ...draft, soundId, profileId: 'custom' };
    setDraft(nextDraft);
    clearPreviewTimers();
    void playDraftExcerpt(nextDraft, { durationMs: 2400, skipVibrate: true });
  };

  const handleVolumeChange = (nextVolume: number) => {
    const clamped = Math.min(1, Math.max(0.1, Number(nextVolume.toFixed(2))));
    const nextDraft: SmartAlarm = { ...draft, volume: clamped, profileId: 'custom' };
    setDraft(nextDraft);

    // Smoothly adjust volume in real time if the alarm's custom audio preview is already playing
    if (
      nextDraft.soundId === 'custom' &&
      nextDraft.customSoundName &&
      updateActiveAlarmVolume(clamped, nextDraft.customSoundKey)
    ) {
      return;
    }

    if (volumePreviewTimerRef.current !== null) {
      window.clearTimeout(volumePreviewTimerRef.current);
    }
    volumePreviewTimerRef.current = window.setTimeout(() => {
      volumePreviewTimerRef.current = null;
      void playDraftExcerpt(nextDraft, { durationMs: 2200, skipVibrate: true });
    }, 140);
  };

  const handlePreview = async () => {
    clearPreviewTimers();
    if (isPreviewing) {
      stopAlarmLoop();
      setIsPreviewing(false);
      return;
    }
    await playDraftExcerpt(draft, { durationMs: 5000 });
  };

  const handleUploadCustomSound = async (file: File) => {
    try {
      const uniqueKey = `alarm_${generateId('snd')}`;
      const saved = await saveCustomAlarmAudio(file, uniqueKey);
      uploadedTempKeysRef.current.push(saved.key);
      const nextDraft: SmartAlarm = {
        ...draft,
        soundId: 'custom',
        customSoundKey: saved.key,
        customSoundName: saved.name,
        profileId: 'custom',
      };
      setDraft(nextDraft);
      setAudioMsg(`Son associé à cette alarme : ${saved.name}`);
      clearPreviewTimers();
      void playDraftExcerpt(nextDraft, { durationMs: 3000, skipVibrate: true });
    } catch (err) {
      setAudioMsg(err instanceof Error ? err.message : 'Erreur lors de l’import audio.');
    }
  };

  const handleRemoveCustomSound = () => {
    clearPreviewTimers();
    stopAlarmLoop();
    setIsPreviewing(false);
    setDraft((prev) => ({
      ...prev,
      customSoundKey: undefined,
      customSoundName: null,
      soundId: prev.soundId === 'custom' ? 'classic' : prev.soundId,
      profileId: 'custom',
    }));
    setAudioMsg('Sonnerie personnalisée retirée.');
  };

  const handleCancel = () => {
    clearPreviewTimers();
    stopAlarmLoop();
    cleanupTempUploads();
    onClose();
  };

  const handleSave = () => {
    clearPreviewTimers();
    stopAlarmLoop();
    cleanupTempUploads(draft.customSoundKey);
    const cleaned: SmartAlarm = {
      ...draft,
      note: draft.note.trim(),
      customSoundKey: draft.customSoundName ? draft.customSoundKey : undefined,
      customSoundName: draft.customSoundName ?? null,
      soundId:
        draft.soundId === 'custom' && !draft.customSoundName ? 'classic' : draft.soundId,
      challenge: 'none',
      autoDeleteAfterUse: false,
      enabled: isEditing ? draft.enabled : true,
      updatedAt: new Date().toISOString(),
    };
    onSave(cleaned);
    onClose();
  };

  const handleConfirmDelete = () => {
    clearPreviewTimers();
    stopAlarmLoop();
    cleanupTempUploads();
    onDelete?.(draft.id);
    onClose();
  };

  const summaryText = formatRecurrenceSummary(draft);
  const nextLabel = getNextOccurrenceLabel({ ...draft, enabled: true });

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="alarm-editor-title"
        onClick={handleCancel}
      >
        <div
          className="w-full sm:max-w-xl max-h-[92vh] sm:max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white border border-[#E5E9F0] shadow-2xl overflow-hidden animate-fade-in"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="px-4 sm:px-5 py-3 border-b border-[#E5E9F0] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={handleCancel}
                aria-label="Annuler"
                className="min-h-[44px] min-w-[44px] -ml-2 rounded-xl flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
              <h2 id="alarm-editor-title" className="text-base font-semibold text-[#111827] truncate">
                {isEditing ? 'Modifier l’alarme' : 'Nouvelle alarme'}
              </h2>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isEditing && onDelete && (
                <button
                  type="button"
                  onClick={() => setConfirmDelete((prev) => !prev)}
                  aria-label="Supprimer l’alarme"
                  title="Supprimer l’alarme"
                  className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[#DC3B2A] hover:bg-[#FEF2F2] transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={handleSave}
                className="min-h-[40px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                Enregistrer
              </button>
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
            {/* Time (prominent focal input matching Screenshot 2) */}
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <label htmlFor="alarm-time-input" className="text-xs font-medium text-[#6B7280]">
                  Temps
                </label>
                <span className="text-xs text-[#6B7280] tabular-nums">{nextLabel}</span>
              </div>
              <div className="flex items-center justify-between gap-4 pb-3 border-b border-[#E5E9F0]">
                <span className="text-4xl sm:text-[42px] font-semibold tracking-tight tabular-nums text-[#111827] leading-none">
                  {formatAlarmTimeDisplay(draft.time, timeFormat)}
                </span>
                <input
                  id="alarm-time-input"
                  type="time"
                  value={draft.time}
                  onChange={(e) => {
                    if (e.target.value) setDraft((prev) => ({ ...prev, time: e.target.value }));
                  }}
                  className="h-11 px-3 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] text-sm font-medium tabular-nums text-[#111827] focus:outline-none focus:border-teal-600 cursor-pointer"
                />
              </div>
              {isEditing && (
                <label className="flex items-center justify-between gap-3 pt-1 min-h-[40px] cursor-pointer select-none">
                  <span className="text-sm font-medium text-[#374151]">Alarme activée</span>
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    onChange={(e) => setDraft((prev) => ({ ...prev, enabled: e.target.checked }))}
                    className="w-4 h-4 rounded accent-teal-600 cursor-pointer"
                  />
                </label>
              )}
            </div>

            {/* Recurrence preset */}
            <div className="space-y-1.5">
              <label htmlFor="alarm-recurrence" className="block text-xs font-medium text-[#6B7280]">
                Récurrence
              </label>
              <select
                id="alarm-recurrence"
                value={draft.recurrencePreset}
                onChange={(e) => {
                  const nextPreset = e.target.value as AlarmRecurrencePreset;
                  setDraft((prev) => ({ ...prev, recurrencePreset: nextPreset }));
                  if (nextPreset === 'advanced') {
                    setAdvModalOpen(true);
                  }
                }}
                className="w-full h-11 px-3.5 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] text-sm font-medium text-[#111827] focus:outline-none focus:border-teal-600 cursor-pointer"
              >
                {RECURRENCE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Start date & Advanced Recurrence row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="alarm-start-date" className="block text-xs font-medium text-[#6B7280]">
                  Date de départ
                </label>
                <input
                  id="alarm-start-date"
                  type="date"
                  value={draft.startDate}
                  onChange={(e) => {
                    if (e.target.value) setDraft((prev) => ({ ...prev, startDate: e.target.value }));
                  }}
                  className="w-full h-11 px-3.5 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] text-sm tabular-nums text-[#111827] focus:outline-none focus:border-teal-600"
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-[#6B7280]">
                  {draft.recurrencePreset === 'advanced' ? 'Récurrence avancée' : 'Personnaliser'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setDraft((prev) => ({ ...prev, recurrencePreset: 'advanced' }));
                    setAdvModalOpen(true);
                  }}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] hover:bg-[#F1F4F8] text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
                >
                  <span className="text-sm font-medium text-[#111827] truncate">{summaryText}</span>
                  <ChevronRight className="w-4 h-4 text-[#6B7280] shrink-0" />
                </button>
              </div>
            </div>

            {/* Icon & Color selector */}
            <div className="space-y-2">
              <span className="block text-xs font-medium text-[#6B7280]">Icône et couleur</span>
              <button
                type="button"
                onClick={() => setIconPickerOpen((prev) => !prev)}
                className="w-full p-2.5 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] hover:bg-[#F1F4F8] flex items-center justify-between gap-3 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <AlarmIconTile icon={draft.icon} color={draft.color} size="sm" />
                  <span className="text-sm font-medium text-[#111827]">
                    {ALARM_ICON_OPTIONS.find((i) => i.id === draft.icon)?.label ?? 'Alarme'} ·{' '}
                    {ALARM_COLOR_OPTIONS.find((c) => c.id === draft.color)?.label ?? 'Turquoise'}
                  </span>
                </div>
                <span className="text-xs font-medium text-teal-700 dark:text-teal-400 whitespace-nowrap pr-1">
                  {iconPickerOpen ? 'Masquer' : 'Changer'}
                </span>
              </button>

              {iconPickerOpen && (
                <div className="p-3 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] space-y-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    {ALARM_COLOR_OPTIONS.map((col) => (
                      <button
                        key={col.id}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, color: col.id }))}
                        aria-label={col.label}
                        className={`w-8 h-8 rounded-full ${col.swatchClass} flex items-center justify-center cursor-pointer transition-transform ${
                          draft.color === col.id ? 'ring-2 ring-offset-2 ring-[#111827] scale-105' : 'opacity-80 hover:opacity-100'
                        }`}
                      >
                        {draft.color === col.id && <Check className="w-4 h-4 text-white" />}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                    {ALARM_ICON_OPTIONS.map(({ id, label, Icon }) => {
                      const selected = draft.icon === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setDraft((prev) => ({ ...prev, icon: id }))}
                          title={label}
                          aria-label={label}
                          className={`min-h-[44px] rounded-xl flex flex-col items-center justify-center gap-0.5 border transition-colors cursor-pointer ${
                            selected
                              ? 'border-teal-600 bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300'
                              : 'border-transparent bg-white text-[#4B5563] hover:border-[#D1D5DB]'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                          <span className="text-[10px] leading-none truncate max-w-full px-0.5">
                            {label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Note / Libellé */}
            <div className="space-y-1.5">
              <label htmlFor="alarm-note-input" className="block text-xs font-medium text-[#6B7280]">
                Note
              </label>
              <input
                id="alarm-note-input"
                type="text"
                value={draft.note}
                onChange={(e) => setDraft((prev) => ({ ...prev, note: e.target.value }))}
                placeholder="Ex. Avec enfants, Séance jambes, Bourse…"
                className="w-full h-11 px-3.5 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-teal-600"
              />
            </div>

            {/* Profile & Smart audio settings */}
            <div className="pt-4 border-t border-[#E5E9F0] space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="alarm-profile" className="block text-xs font-medium text-[#6B7280]">
                  Profil
                </label>
                <select
                  id="alarm-profile"
                  value={draft.profileId}
                  onChange={(e) => handleProfileChange(e.target.value as AlarmProfileId)}
                  className="w-full h-11 px-3.5 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] text-sm font-medium text-[#111827] focus:outline-none focus:border-teal-600 cursor-pointer"
                >
                  {ALARM_PROFILE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} — {p.description}
                    </option>
                  ))}
                  <option value="custom">Personnalisé</option>
                </select>
              </div>

              {/* Sound + Test + Custom Audio */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="alarm-sound" className="block text-xs font-medium text-[#6B7280]">
                    Sonnerie
                  </label>
                  <div className="flex items-center gap-2">
                    <select
                      id="alarm-sound"
                      value={draft.soundId}
                      onChange={(e) => handleSoundChange(e.target.value as AlarmSoundId)}
                      className="flex-1 min-w-0 h-11 px-3 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] text-sm text-[#111827] focus:outline-none focus:border-teal-600 cursor-pointer"
                    >
                      {BUILTIN_ALARM_SOUNDS.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.label}
                        </option>
                      ))}
                      {customSoundName && <option value="custom">{customSoundName}</option>}
                    </select>
                    <button
                      type="button"
                      onClick={() => void handlePreview()}
                      aria-label={isPreviewing ? 'Arrêter l’aperçu' : 'Écouter la sonnerie'}
                      className="min-h-[44px] min-w-[44px] rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] hover:bg-[#F1F4F8] flex items-center justify-center text-[#111827] cursor-pointer shrink-0"
                    >
                      {isPreviewing ? (
                        <Square className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="alarm-snooze" className="block text-xs font-medium text-[#6B7280]">
                    Répétition (Snooze)
                  </label>
                  <select
                    id="alarm-snooze"
                    value={draft.snoozeMin}
                    onChange={(e) => patchCustomSetting('snoozeMin', Number(e.target.value))}
                    className="w-full h-11 px-3 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] text-sm text-[#111827] focus:outline-none focus:border-teal-600 cursor-pointer"
                  >
                    {[5, 10, 15, 20, 30].map((m) => (
                      <option key={m} value={m}>
                        Toutes les {m} min
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Per-alarm custom audio file upload */}
              <div className="space-y-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac,.flac"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleUploadCustomSound(file);
                    e.target.value = '';
                  }}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[40px] px-3 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] hover:bg-[#F1F4F8] text-xs font-medium text-[#374151] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {customSoundName
                      ? 'Remplacer l’audio de cette alarme'
                      : 'Importer un audio pour cette alarme'}
                  </button>
                  {customSoundName && (
                    <button
                      type="button"
                      onClick={handleRemoveCustomSound}
                      className="min-h-[40px] px-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-xs font-medium text-[#B91C1C] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <X className="w-3.5 h-3.5" />
                      Retirer
                    </button>
                  )}
                </div>
                {(audioMsg || customSoundName) && (
                  <p className="text-xs text-[#6B7280] truncate">
                    {audioMsg ?? `Audio propre à cette alarme : ${customSoundName}`}
                  </p>
                )}
              </div>

              {/* Volume slider — plays a short excerpt when moved */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[#6B7280]">
                  <span className="inline-flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5" />
                    Volume
                  </span>
                  <span className="tabular-nums font-medium text-[#111827]">
                    {Math.round(draft.volume * 100)} %
                  </span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={draft.volume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  aria-label="Volume de la sonnerie"
                  className="w-full accent-teal-600 cursor-pointer"
                />
              </div>

              {/* Progressive volume & Vibration */}
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                <label className="flex items-center gap-2.5 min-h-[40px] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={draft.progressiveVolume}
                    onChange={(e) => patchCustomSetting('progressiveVolume', e.target.checked)}
                    className="w-4 h-4 rounded accent-teal-600 cursor-pointer"
                  />
                  <span className="text-sm text-[#374151]">Réveil progressif</span>
                </label>
                <label className="flex items-center gap-2.5 min-h-[40px] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={draft.vibrate}
                    onChange={(e) => patchCustomSetting('vibrate', e.target.checked)}
                    className="w-4 h-4 rounded accent-teal-600 cursor-pointer"
                  />
                  <span className="text-sm text-[#374151]">Vibration</span>
                </label>
              </div>

            </div>
          </div>

          {/* Sticky Footer with clear Edit/Save/Delete controls */}
          <div className="px-4 sm:px-5 py-3 border-t border-[#E5E9F0] bg-white shrink-0">
            {isEditing && onDelete && confirmDelete ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-[#B91C1C]">
                  Supprimer définitivement cette alarme ?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="min-h-[40px] px-3 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] text-xs font-medium text-[#374151] cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmDelete}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#DC3B2A] hover:bg-[#B91C1C] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Effacer
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <div>
                  {isEditing && onDelete && (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="min-h-[42px] px-3.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                      Supprimer
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="min-h-[42px] px-4 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] hover:bg-[#EEF2F6] text-[#374151] text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={handleSave}
                    className="min-h-[42px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    Enregistrer
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <AdvancedRecurrenceModal
        isOpen={advModalOpen}
        value={draft.advancedRecurrence}
        startDate={draft.startDate}
        onCancel={() => setAdvModalOpen(false)}
        onConfirm={(nextAdv) => {
          setDraft((prev) => ({
            ...prev,
            recurrencePreset: 'advanced',
            advancedRecurrence: nextAdv,
          }));
          setAdvModalOpen(false);
        }}
      />
    </>
  );
}
