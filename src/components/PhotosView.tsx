import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Check, CheckSquare, Columns2, SlidersHorizontal, Trash2, Upload, X } from 'lucide-react';
import type { PhotoAngle, ProgressPhoto, WeightEntry } from '../types';
import { compressImageFile, deleteImageFromDb, getImageFromDb, saveImageToDb } from '../lib/photoDb';
import {
  daysBetween,
  formatDateShort,
  formatWeight,
  generateId,
  kgToUnit,
  unitToKg,
} from '../lib/utils';

interface PhotosViewProps {
  photos: ProgressPhoto[];
  weights: WeightEntry[];
  unit: 'kg' | 'lbs';
  onAddPhoto: (photo: ProgressPhoto) => void;
  onDeletePhoto: (id: string) => void;
  onDeletePhotos: (ids: string[]) => void;
}

const ANGLE_OPTIONS: Array<{ id: PhotoAngle; label: string }> = [
  { id: 'face', label: 'Face' },
  { id: 'dos', label: 'Dos' },
  { id: 'profil-gauche', label: 'Profil gauche' },
  { id: 'profil-droit', label: 'Profil droit' },
  { id: 'contraction', label: 'Contraction' },
];

export function PhotosView({
  photos,
  weights,
  unit,
  onAddPhoto,
  onDeletePhoto,
  onDeletePhotos,
}: PhotosViewProps) {
  const [imageMap, setImageMap] = useState<Record<string, string>>({});
  const [angleFilter, setAngleFilter] = useState<PhotoAngle | 'all'>('all');
  const [compareMode, setCompareMode] = useState<'slider' | 'side'>('slider');
  const [sliderPct, setSliderPct] = useState(50);
  const [beforeId, setBeforeId] = useState<string>('');
  const [afterId, setAfterId] = useState<string>('');
  const [dragging, setDragging] = useState(false);

  // Multi-selection delete mode
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmDeleteBulk, setConfirmDeleteBulk] = useState(false);

  // Add photo modal
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [newAngle, setNewAngle] = useState<PhotoAngle>('face');
  const [newDate, setNewDate] = useState(new Date().toISOString().slice(0, 10));
  const [newWeight, setNewWeight] = useState('');
  const [newNote, setNewNote] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const sliderContainerRef = useRef<HTMLDivElement>(null);

  const latestWeightKg = useMemo(() => {
    if (weights.length === 0) return undefined;
    return [...weights].sort((a, b) => b.date.localeCompare(a.date))[0].weightKg;
  }, [weights]);

  // Load images from IndexedDB
  useEffect(() => {
    let active = true;
    const loadMissing = async () => {
      const additions: Record<string, string> = {};
      for (const p of photos) {
        if (!imageMap[p.imageId]) {
          const url = await getImageFromDb(p.imageId);
          if (url) additions[p.imageId] = url;
        }
      }
      if (active && Object.keys(additions).length > 0) {
        setImageMap((prev) => ({ ...prev, ...additions }));
      }
    };
    loadMissing();
    return () => {
      active = false;
    };
  }, [photos, imageMap]);

  const sortedPhotos = useMemo(
    () => [...photos].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)),
    [photos]
  );

  const filteredPhotos = useMemo(() => {
    if (angleFilter === 'all') return [...sortedPhotos].reverse();
    return [...sortedPhotos].reverse().filter((p) => p.angle === angleFilter);
  }, [sortedPhotos, angleFilter]);

  // Default comparison pair: oldest vs newest
  useEffect(() => {
    if (sortedPhotos.length >= 1) {
      if (!beforeId || !sortedPhotos.some((p) => p.id === beforeId)) {
        setBeforeId(sortedPhotos[0].id);
      }
      if (!afterId || !sortedPhotos.some((p) => p.id === afterId)) {
        setAfterId(sortedPhotos[sortedPhotos.length - 1].id);
      }
    }
  }, [sortedPhotos, beforeId, afterId]);

  const beforePhoto = sortedPhotos.find((p) => p.id === beforeId) || null;
  const afterPhoto = sortedPhotos.find((p) => p.id === afterId) || null;

  const openModalWithFile = async (file?: File) => {
    if (!file) return;
    setUploadError(null);
    try {
      const compressed = await compressImageFile(file);
      setPreviewDataUrl(compressed);
      setNewWeight(latestWeightKg ? String(kgToUnit(latestWeightKg, unit)) : '');
      setNewDate(new Date().toISOString().slice(0, 10));
      setShowUploadModal(true);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Erreur de lecture image.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  };

  const handleSavePhoto = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!previewDataUrl) {
      setUploadError('Sélectionnez une photo avant d’enregistrer.');
      return;
    }
    setSaving(true);
    setUploadError(null);
    try {
      const id = generateId('ph');
      const imageId = `progress_${id}`;
      await saveImageToDb(imageId, previewDataUrl);
      const parsedW = parseFloat(newWeight.replace(',', '.'));
      const photo: ProgressPhoto = {
        id,
        imageId,
        date: newDate,
        createdAt: new Date().toISOString(),
        angle: newAngle,
        weightKg: Number.isFinite(parsedW) && parsedW > 0 ? unitToKg(parsedW, unit) : undefined,
        note: newNote.trim() || undefined,
      };
      setImageMap((prev) => ({ ...prev, [imageId]: previewDataUrl }));
      onAddPhoto(photo);
      setShowUploadModal(false);
      setPreviewDataUrl(null);
      setNewNote('');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Impossible de sauvegarder la photo.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (p: ProgressPhoto) => {
    await deleteImageFromDb(p.imageId);
    onDeletePhoto(p.id);
    setSelectedIds((prev) => prev.filter((id) => id !== p.id));
  };

  const toggleSelectId = (id: string) => {
    setConfirmDeleteBulk(false);
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds([]);
    setConfirmDeleteBulk(false);
  };

  const handleDeleteSelected = async () => {
    if (selectedIds.length === 0) return;
    const toRemove = photos.filter((p) => selectedIds.includes(p.id));
    await Promise.all(toRemove.map((p) => deleteImageFromDb(p.imageId)));
    onDeletePhotos(toRemove.map((p) => p.id));
    exitSelectMode();
  };

  const allFilteredSelected =
    filteredPhotos.length > 0 && filteredPhotos.every((p) => selectedIds.includes(p.id));

  const toggleSelectAllFiltered = () => {
    setConfirmDeleteBulk(false);
    if (allFilteredSelected) {
      const visibleIds = new Set(filteredPhotos.map((p) => p.id));
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.has(id)));
    } else {
      const merged = new Set([...selectedIds, ...filteredPhotos.map((p) => p.id)]);
      setSelectedIds(Array.from(merged));
    }
  };

  const updateSliderFromClientX = (clientX: number) => {
    const rect = sliderContainerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSliderPct(Math.max(4, Math.min(96, pct)));
  };

  const angleLabel = (a: PhotoAngle) => ANGLE_OPTIONS.find((o) => o.id === a)?.label || a;

  const weightDiff =
    beforePhoto?.weightKg && afterPhoto?.weightKg
      ? afterPhoto.weightKg - beforePhoto.weightKg
      : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#111827]">
            Photos avant / après
          </h1>
          <p className="text-sm text-[#6B7280] mt-1">
            Stockage privé local sur votre appareil (IndexedDB) · Comparaison par angle et poids.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => cameraInputRef.current?.click()}
            className="h-11 px-4 rounded-xl bg-[#111827] text-white text-sm font-medium hover:bg-[#1F2937] inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Camera className="w-4 h-4" />
            Prendre une photo
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-11 px-4 rounded-xl border border-[#E5E9F0] bg-white text-sm font-medium text-[#111827] hover:bg-[#F7F8FA] inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Importer
          </button>
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => openModalWithFile(e.target.files?.[0])}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => openModalWithFile(e.target.files?.[0])}
          />
        </div>
      </div>

      {/* Comparison Studio */}
      {sortedPhotos.length >= 2 ? (
        <section className="bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#111827]">Comparaison visuelle</h2>
              {beforePhoto && afterPhoto && (
                <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
                  {daysBetween(beforePhoto.date, afterPhoto.date)} jours d’écart
                  {weightDiff !== null
                    ? ` · ${weightDiff > 0 ? '+' : ''}${kgToUnit(weightDiff, unit).toLocaleString('fr-FR')} ${unit}`
                    : ''}
                </p>
              )}
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#F3F4F6] rounded-lg">
              <button
                type="button"
                onClick={() => setCompareMode('slider')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  compareMode === 'slider' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6B7280]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Curseur
              </button>
              <button
                type="button"
                onClick={() => setCompareMode('side')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  compareMode === 'side' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6B7280]'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                Côte à côte
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#6B7280] mb-1">Avant</label>
              <select
                value={beforeId}
                onChange={(e) => setBeforeId(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] text-xs bg-white"
              >
                {sortedPhotos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {formatDateShort(p.date)} — {angleLabel(p.angle)}
                    {p.weightKg ? ` (${formatWeight(p.weightKg, unit)})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#6B7280] mb-1">Après</label>
              <select
                value={afterId}
                onChange={(e) => setAfterId(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] text-xs bg-white"
              >
                {sortedPhotos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {formatDateShort(p.date)} — {angleLabel(p.angle)}
                    {p.weightKg ? ` (${formatWeight(p.weightKg, unit)})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {beforePhoto && afterPhoto && (
            compareMode === 'slider' ? (
              <div
                ref={sliderContainerRef}
                onPointerDown={(e) => {
                  setDragging(true);
                  updateSliderFromClientX(e.clientX);
                }}
                onPointerMove={(e) => {
                  if (dragging) updateSliderFromClientX(e.clientX);
                }}
                onPointerUp={() => setDragging(false)}
                onPointerLeave={() => setDragging(false)}
                className="relative w-full max-w-2xl mx-auto aspect-[3/4] sm:aspect-[4/5] rounded-2xl overflow-hidden bg-[#111827] select-none touch-none cursor-ew-resize"
              >
                {/* After image (bottom layer) */}
                {imageMap[afterPhoto.imageId] && (
                  <img
                    src={imageMap[afterPhoto.imageId]}
                    alt="Photo après"
                    className="absolute inset-0 w-full h-full object-cover"
                    draggable={false}
                  />
                )}
                {/* Before image (clipped left layer) */}
                <div
                  className="absolute inset-0 overflow-hidden"
                  style={{ clipPath: `inset(0 ${100 - sliderPct}% 0 0)` }}
                >
                  {imageMap[beforePhoto.imageId] && (
                    <img
                      src={imageMap[beforePhoto.imageId]}
                      alt="Photo avant"
                      className="absolute inset-0 w-full h-full object-cover"
                      draggable={false}
                    />
                  )}
                </div>

                {/* Divider handle */}
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-white shadow"
                  style={{ left: `${sliderPct}%` }}
                >
                  <div className="w-9 h-9 rounded-full bg-white text-[#111827] shadow-md flex items-center justify-center absolute top-1/2 -translate-y-1/2 -translate-x-1/2">
                    <SlidersHorizontal className="w-4 h-4" />
                  </div>
                </div>

                {/* Subtle bottom scrim captions */}
                <div className="absolute bottom-0 left-0 right-0 p-3.5 bg-gradient-to-t from-black/75 to-transparent flex items-center justify-between text-xs text-white pointer-events-none">
                  <span>
                    Avant · {formatDateShort(beforePhoto.date)}
                    {beforePhoto.weightKg ? ` · ${formatWeight(beforePhoto.weightKg, unit)}` : ''}
                  </span>
                  <span>
                    Après · {formatDateShort(afterPhoto.date)}
                    {afterPhoto.weightKg ? ` · ${formatWeight(afterPhoto.weightKg, unit)}` : ''}
                  </span>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 max-w-3xl mx-auto">
                {[
                  { label: 'Avant', photo: beforePhoto },
                  { label: 'Après', photo: afterPhoto },
                ].map(({ label, photo }) => (
                  <figure key={label} className="space-y-1.5">
                    <div className="aspect-[3/4] rounded-2xl overflow-hidden bg-[#F1F4FB]">
                      {imageMap[photo.imageId] && (
                        <img
                          src={imageMap[photo.imageId]}
                          alt={`${label} ${formatDateShort(photo.date)}`}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <figcaption className="text-xs text-[#4B5563] tabular-nums">
                      <span className="font-semibold text-[#111827]">{label}</span> · {formatDateShort(photo.date)}
                      {photo.weightKg ? ` · ${formatWeight(photo.weightKg, unit)}` : ''}
                    </figcaption>
                  </figure>
                ))}
              </div>
            )
          )}
        </section>
      ) : (
        <section className="bg-white rounded-2xl border border-[#E5E9F0] p-8 sm:p-10 text-center space-y-3">
          <Camera className="w-8 h-8 text-[#9CA3AF] mx-auto" />
          <h2 className="text-base font-semibold text-[#111827]">
            {sortedPhotos.length === 0
              ? 'Démarrez votre suivi avant / après'
              : 'Ajoutez une seconde photo pour activer le curseur comparatif'}
          </h2>
          <p className="text-sm text-[#6B7280] max-w-md mx-auto">
            Vos photos restent privées dans votre navigateur (jamais envoyées sur un serveur) et sont associées à votre poids du jour.
          </p>
        </section>
      )}

      {/* Gallery */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <h2 className="text-base font-semibold text-[#111827]">Galerie ({filteredPhotos.length})</h2>
            {filteredPhotos.length > 0 && (
              <button
                type="button"
                onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
                className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  selectMode
                    ? 'border-[#111827] bg-[#111827] text-white'
                    : 'border-[#E5E9F0] bg-white text-[#374151] hover:bg-[#F7F8FA]'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                {selectMode ? 'Terminer' : 'Sélectionner'}
              </button>
            )}
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setAngleFilter('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                angleFilter === 'all'
                  ? 'bg-[#111827] text-white'
                  : 'bg-white border border-[#E5E9F0] text-[#4B5563]'
              }`}
            >
              Tous les angles
            </button>
            {ANGLE_OPTIONS.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => setAngleFilter(a.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                  angleFilter === a.id
                    ? 'bg-[#111827] text-white'
                    : 'bg-white border border-[#E5E9F0] text-[#4B5563]'
                }`}
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>

        {selectMode && filteredPhotos.length > 0 && (
          <div className="bg-white rounded-xl border border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={toggleSelectAllFiltered}
                className="font-medium text-[#111827] hover:underline cursor-pointer"
              >
                {allFilteredSelected ? 'Tout désélectionner' : 'Tout sélectionner'}
              </button>
              <span className="text-[#6B7280] tabular-nums">
                {selectedIds.length} sélectionnée{selectedIds.length > 1 ? 's' : ''}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {confirmDeleteBulk ? (
                <>
                  <span className="text-xs font-medium text-[#DC3B2A]">Confirmer ?</span>
                  <button
                    type="button"
                    onClick={() => void handleDeleteSelected()}
                    className="h-8 px-3 rounded-lg bg-[#DC3B2A] text-white text-xs font-medium hover:bg-[#B91C1C] cursor-pointer"
                  >
                    Effacer ({selectedIds.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteBulk(false)}
                    className="h-8 px-2.5 rounded-lg border border-[#E5E9F0] text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] cursor-pointer"
                  >
                    Annuler
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={selectedIds.length === 0}
                    onClick={() => setConfirmDeleteBulk(true)}
                    className="h-8 px-3 rounded-lg bg-[#DC3B2A] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#B91C1C] disabled:opacity-40 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Effacer ({selectedIds.length})
                  </button>
                  <button
                    type="button"
                    onClick={exitSelectMode}
                    className="h-8 px-2.5 rounded-lg border border-[#E5E9F0] text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] cursor-pointer"
                  >
                    Annuler
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {filteredPhotos.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
            {filteredPhotos.map((p) => {
              const isSelected = selectedIds.includes(p.id);
              return (
                <article
                  key={p.id}
                  onClick={() => selectMode && toggleSelectId(p.id)}
                  className={`bg-white rounded-2xl border overflow-hidden flex flex-col transition-all duration-150 ${
                    selectMode ? 'cursor-pointer' : ''
                  } ${
                    isSelected
                      ? 'border-[#DC3B2A] ring-2 ring-[#DC3B2A]/25'
                      : 'border-[#E5E9F0] shadow-[0_1px_2px_rgba(17,24,39,0.03)]'
                  }`}
                >
                  <div className="relative aspect-[3/4] bg-[#F1F4FB] overflow-hidden">
                    {imageMap[p.imageId] ? (
                      <img
                        src={imageMap[p.imageId]}
                        alt={`${angleLabel(p.angle)} ${p.date}`}
                        loading="lazy"
                        decoding="async"
                        className={`w-full h-full object-cover transition-opacity ${
                          selectMode && isSelected ? 'opacity-90' : ''
                        }`}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-xs text-[#9CA3AF]">
                        Chargement…
                      </div>
                    )}
                    {selectMode ? (
                      <button
                        type="button"
                        aria-label={isSelected ? 'Désélectionner la photo' : 'Sélectionner la photo'}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelectId(p.id);
                        }}
                        className={`absolute top-2 left-2 w-7 h-7 rounded-lg border-2 flex items-center justify-center transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#DC3B2A] border-[#DC3B2A] text-white'
                            : 'bg-white/90 border-[#9CA3AF] text-transparent'
                        }`}
                      >
                        <Check className="w-4 h-4" strokeWidth={2.5} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label="Supprimer la photo"
                        onClick={() => handleDelete(p)}
                        className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/55 text-white flex items-center justify-center hover:bg-[#DC3B2A] cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="p-3 space-y-0.5">
                    <p className="text-sm font-semibold text-[#111827]">{formatDateShort(p.date)}</p>
                    <p className="text-xs text-[#6B7280] tabular-nums">
                      {angleLabel(p.angle)}
                      {p.weightKg ? ` · ${formatWeight(p.weightKg, unit)}` : ''}
                    </p>
                    {p.note && <p className="text-xs text-[#4B5563] line-clamp-2 pt-0.5">{p.note}</p>}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Upload Photo Metadata Modal */}
      {showUploadModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowUploadModal(false)}
        >
          <form
            onSubmit={handleSavePhoto}
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl max-h-[92vh] overflow-y-auto p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#111827]">Enregistrer la photo</h2>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setShowUploadModal(false)}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-[#6B7280] hover:bg-[#F7F8FA] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {previewDataUrl && (
              <div className="aspect-[4/3] rounded-2xl overflow-hidden bg-[#F1F4FB]">
                <img src={previewDataUrl} alt="Aperçu" className="w-full h-full object-contain" />
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Date</label>
                <input
                  type="date"
                  value={newDate}
                  onChange={(e) => setNewDate(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Poids ({unit})
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Auto"
                  value={newWeight}
                  onChange={(e) => setNewWeight(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Angle de prise de vue</label>
              <div className="flex flex-wrap gap-1.5">
                {ANGLE_OPTIONS.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setNewAngle(a.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                      newAngle === a.id
                        ? 'border-[#111827] bg-[#111827] text-white'
                        : 'border-[#E5E9F0] text-[#4B5563]'
                    }`}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            </div>

            <input
              type="text"
              placeholder="Note (ex. à jeun le matin, semaine 6)"
              value={newNote}
              onChange={(e) => setNewNote(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] text-sm"
            />

            {uploadError && <p className="text-xs text-[#DC3B2A]">{uploadError}</p>}

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowUploadModal(false)}
                className="flex-1 h-11 rounded-xl border border-[#E5E9F0] text-sm font-medium text-[#374151] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 h-11 rounded-xl bg-[#111827] text-white text-sm font-medium disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Sauvegarde…' : 'Sauvegarder'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
