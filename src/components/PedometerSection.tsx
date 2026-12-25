import { useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  Footprints,
  Pencil,
  Plus,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { PedometerEntry } from '../types';
import { formatDurationWords, generateId } from '../lib/utils';

interface PedometerSectionProps {
  entries: PedometerEntry[];
  heightCm: number;
  latestWeightKg?: number;
  onAdd: (entry: PedometerEntry) => void;
  onUpdate: (entry: PedometerEntry) => void;
  onDelete: (id: string) => void;
  onDeleteMany: (ids: string[]) => void;
}

function getTodayDateInput(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDateLocal(ymd: string): string {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return ymd;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function estimatePedometerMetrics(
  steps: number,
  heightCm: number,
  weightKg?: number
): { distanceKm: number; calories: number } {
  if (!Number.isFinite(steps) || steps <= 0) {
    return { distanceKm: 0, calories: 0 };
  }
  const strideM = heightCm > 0 ? (heightCm * 0.415) / 100 : 0.74;
  const distanceKm = Number(((steps * strideM) / 1000).toFixed(2));
  const refWeight = weightKg && weightKg > 0 ? weightKg : 75;
  const calories = Math.round(distanceKm * refWeight * 0.75);
  return { distanceKm, calories };
}

export function PedometerSection({
  entries,
  heightCm,
  latestWeightKg,
  onAdd,
  onUpdate,
  onDelete,
  onDeleteMany,
}: PedometerSectionProps) {
  const formRef = useRef<HTMLFormElement | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [date, setDate] = useState(() => getTodayDateInput());
  const [steps, setSteps] = useState('');
  const [durationMin, setDurationMin] = useState('');
  const [customDistance, setCustomDistance] = useState('');
  const [customCalories, setCustomCalories] = useState('');
  const [notes, setNotes] = useState('');
  const [formMsg, setFormMsg] = useState<string | null>(null);

  // Selection / bulk delete state (mirrors ScaleView history UX)
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);

  const sortedEntries = useMemo(
    () => [...entries].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
    [entries]
  );

  const parsedSteps = parseInt(steps, 10) || 0;
  const estimated = useMemo(
    () => estimatePedometerMetrics(parsedSteps, heightCm, latestWeightKg),
    [parsedSteps, heightCm, latestWeightKg]
  );

  const resetForm = () => {
    setEditingId(null);
    setDate(getTodayDateInput());
    setSteps('');
    setDurationMin('');
    setCustomDistance('');
    setCustomCalories('');
    setNotes('');
  };

  const handleStartEdit = (entry: PedometerEntry) => {
    setEditingId(entry.id);
    setDate(entry.date);
    setSteps(String(entry.steps));
    setDurationMin(String(entry.durationMin));
    setCustomDistance(String(entry.distanceKm));
    setCustomCalories(String(entry.calories));
    setNotes(entry.notes || '');
    setFormMsg(null);
    setSelecting(false);
    setSelectedIds(new Set());
    setConfirmBulkDelete(false);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const s = parseInt(steps, 10);
    const dur = parseFloat(durationMin.replace(',', '.'));
    if (!Number.isFinite(s) || s <= 0) {
      setFormMsg('Entrez un nombre de pas valide.');
      return;
    }
    if (!Number.isFinite(dur) || dur <= 0) {
      setFormMsg('Entrez une durée en minutes valide.');
      return;
    }
    if (!date) {
      setFormMsg('Choisissez une date.');
      return;
    }

    const parsedDist = customDistance
      ? parseFloat(customDistance.replace(',', '.'))
      : estimated.distanceKm;
    const parsedCal = customCalories
      ? parseInt(customCalories, 10)
      : estimated.calories;

    const distanceKm =
      Number.isFinite(parsedDist) && parsedDist >= 0
        ? Number(parsedDist.toFixed(2))
        : estimated.distanceKm;
    const calories =
      Number.isFinite(parsedCal) && parsedCal >= 0 ? parsedCal : estimated.calories;

    if (editingId) {
      const original = entries.find((item) => item.id === editingId);
      onUpdate({
        id: editingId,
        date,
        steps: s,
        durationMin: Math.round(dur),
        distanceKm,
        calories,
        notes: notes.trim() || undefined,
        createdAt: original?.createdAt || new Date().toISOString(),
      });
      setFormMsg('Entrée podomètre modifiée.');
    } else {
      onAdd({
        id: generateId('pedo'),
        date,
        steps: s,
        durationMin: Math.round(dur),
        distanceKm,
        calories,
        notes: notes.trim() || undefined,
        createdAt: new Date().toISOString(),
      });
      setFormMsg('Entrée podomètre ajoutée aux données journalières.');
    }

    resetForm();
    window.setTimeout(() => setFormMsg(null), 2600);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setConfirmBulkDelete(false);
  };

  const allSelected =
    sortedEntries.length > 0 && sortedEntries.every((e) => selectedIds.has(e.id));

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(sortedEntries.map((e) => e.id)));
    }
    setConfirmBulkDelete(false);
  };

  const exitSelection = () => {
    setSelecting(false);
    setSelectedIds(new Set());
    setConfirmBulkDelete(false);
  };

  const handleConfirmDeleteSelected = () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (editingId && selectedIds.has(editingId)) resetForm();
    onDeleteMany(ids);
    exitSelection();
  };

  const totalSteps7d = useMemo(() => {
    const cutoff = new Date();
    cutoff.setHours(0, 0, 0, 0);
    cutoff.setDate(cutoff.getDate() - 6);
    const cutoffStr = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(cutoff.getDate()).padStart(2, '0')}`;
    return entries
      .filter((e) => e.date >= cutoffStr)
      .reduce((acc, e) => acc + e.steps, 0);
  }, [entries]);

  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Pedometer entry / edit form */}
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        className="lg:col-span-5 bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#F1F4FB] text-[#111827] flex items-center justify-center shrink-0">
              <Footprints className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#111827]">
                {editingId ? 'Modifier le podomètre' : 'Podomètre'}
              </h2>
              <p className="text-xs text-[#6B7280]">
                Ajouté automatiquement aux totaux journaliers (calories, distance, temps).
              </p>
            </div>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="w-8 h-8 rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] flex items-center justify-center cursor-pointer shrink-0"
              aria-label="Annuler la modification"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="block text-xs font-medium text-[#374151] mb-1">Date</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] text-sm focus:outline-none focus:border-[#111827]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">Nombre de pas</label>
            <input
              type="number"
              min="1"
              inputMode="numeric"
              placeholder="ex. 8500"
              value={steps}
              onChange={(e) => {
                setSteps(e.target.value);
                if (!editingId) {
                  setCustomDistance('');
                  setCustomCalories('');
                }
              }}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">Durée (min)</label>
            <input
              type="number"
              min="1"
              inputMode="numeric"
              placeholder="ex. 65"
              value={durationMin}
              onChange={(e) => setDurationMin(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Distance (km) <span className="text-[#9CA3AF] font-normal">auto</span>
            </label>
            <input
              type="text"
              inputMode="decimal"
              placeholder={estimated.distanceKm > 0 ? String(estimated.distanceKm) : 'Auto'}
              value={customDistance}
              onChange={(e) => setCustomDistance(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Calories (kcal) <span className="text-[#9CA3AF] font-normal">auto</span>
            </label>
            <input
              type="number"
              min="0"
              inputMode="numeric"
              placeholder={estimated.calories > 0 ? String(estimated.calories) : 'Auto'}
              value={customCalories}
              onChange={(e) => setCustomCalories(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
            />
          </div>
        </div>

        {parsedSteps > 0 && (
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] px-3.5 py-2.5 flex items-center justify-between text-xs">
            <span className="text-[#6B7280]">Estimation selon votre profil :</span>
            <span className="font-mono font-semibold tabular-nums text-[#111827]">
              {estimated.distanceKm.toLocaleString('fr-FR')} km · {estimated.calories} kcal
            </span>
          </div>
        )}

        <input
          type="text"
          placeholder="Note (travail, balade, courses…)"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] text-sm focus:outline-none focus:border-[#111827]"
        />

        {formMsg && <p className="text-xs text-[#374151]">{formMsg}</p>}

        <div className="flex items-center gap-2">
          <button
            type="submit"
            className="flex-1 h-11 rounded-xl bg-[#111827] text-white text-sm font-medium hover:bg-[#1F2937] inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {editingId ? <Pencil className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            {editingId ? 'Enregistrer la modification' : 'Ajouter au podomètre'}
          </button>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="h-11 px-4 rounded-xl border border-[#E5E9F0] bg-white text-sm font-medium text-[#4B5563] hover:text-[#111827] cursor-pointer"
            >
              Annuler
            </button>
          )}
        </div>
      </form>

      {/* Dedicated Pedometer History */}
      <div className="lg:col-span-7 bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#111827]">Historique podomètre</h2>
            <p className="text-xs text-[#6B7280] tabular-nums mt-0.5">
              {totalSteps7d.toLocaleString('fr-FR')} pas sur les 7 derniers jours
            </p>
          </div>

          {sortedEntries.length > 0 && (
            <div className="flex items-center gap-2">
              {selecting ? (
                <>
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="h-8 px-2.5 rounded-lg border border-[#E5E9F0] text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] cursor-pointer"
                  >
                    {allSelected ? 'Tout désélectionner' : 'Tout sélectionner'}
                  </button>
                  {selectedIds.size > 0 && !confirmBulkDelete && (
                    <button
                      type="button"
                      onClick={() => setConfirmBulkDelete(true)}
                      className="h-8 px-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#DC3B2A] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Supprimer ({selectedIds.size})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={exitSelection}
                    className="h-8 px-2.5 rounded-lg border border-[#E5E9F0] text-xs font-medium text-[#6B7280] hover:text-[#111827] cursor-pointer"
                  >
                    Terminer
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSelecting(true);
                    setSelectedIds(new Set());
                    setConfirmBulkDelete(false);
                  }}
                  className="h-8 px-3 rounded-lg border border-[#E5E9F0] text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] cursor-pointer"
                >
                  Sélectionner
                </button>
              )}
            </div>
          )}
        </div>

        {confirmBulkDelete && selectedIds.size > 0 && (
          <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#B91C1C]">
              Supprimer {selectedIds.size} entrée{selectedIds.size > 1 ? 's' : ''} de podomètre ?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleConfirmDeleteSelected}
                className="h-7 px-3 rounded-lg bg-[#DC3B2A] text-white text-xs font-medium cursor-pointer hover:bg-[#C23222]"
              >
                Confirmer
              </button>
              <button
                type="button"
                onClick={() => setConfirmBulkDelete(false)}
                className="h-7 px-2.5 rounded-lg bg-white border border-[#E5E9F0] text-xs font-medium text-[#4B5563] cursor-pointer"
              >
                Annuler
              </button>
            </div>
          </div>
        )}

        {sortedEntries.length === 0 ? (
          <div className="py-8 text-center rounded-xl bg-[#F7F8FA]">
            <Footprints className="w-6 h-6 text-[#9CA3AF] mx-auto mb-1.5" />
            <p className="text-sm font-medium text-[#111827]">Aucune entrée de podomètre</p>
            <p className="text-xs text-[#6B7280] mt-1">
              Ajoutez vos pas et la durée du jour pour les cumuler à vos statistiques.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#F1F4F8]">
            {sortedEntries.map((entry) => {
              const isSelected = selectedIds.has(entry.id);
              const isEditing = editingId === entry.id;
              return (
                <div
                  key={entry.id}
                  onClick={selecting ? () => toggleSelect(entry.id) : undefined}
                  className={`py-3 px-2 -mx-2 rounded-xl flex items-center justify-between gap-3 transition-colors ${
                    selecting ? 'cursor-pointer hover:bg-[#F8FAFC]' : ''
                  } ${isSelected ? 'bg-[#FEF2F2]/60' : ''} ${
                    isEditing ? 'bg-[#F1F4FB]/70' : ''
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {selecting && (
                      <span className="shrink-0 text-[#DC3B2A]">
                        {isSelected ? (
                          <CheckSquare className="w-4.5 h-4.5" />
                        ) : (
                          <Square className="w-4.5 h-4.5 text-[#9CA3AF]" />
                        )}
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#111827] font-mono tabular-nums">
                        {entry.steps.toLocaleString('fr-FR')} pas
                        <span className="font-sans font-normal text-xs text-[#6B7280] ml-2 capitalize">
                          {formatDateLocal(entry.date)}
                        </span>
                      </p>
                      <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
                        {formatDurationWords(entry.durationMin * 60)}
                        {' · '}
                        {entry.distanceKm.toLocaleString('fr-FR')} km
                        {' · '}
                        {entry.calories} kcal
                      </p>
                      {entry.notes && (
                        <p className="text-xs text-[#4B5563] mt-0.5">{entry.notes}</p>
                      )}
                    </div>
                  </div>

                  {!selecting && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label="Modifier l’entrée podomètre"
                        onClick={() => handleStartEdit(entry)}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Supprimer l’entrée podomètre"
                        onClick={() => {
                          if (editingId === entry.id) resetForm();
                          onDelete(entry.id);
                        }}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-[#9CA3AF] hover:text-[#DC3B2A] hover:bg-[#FEF2F2] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
