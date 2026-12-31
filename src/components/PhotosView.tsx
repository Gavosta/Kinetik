import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckSquare,
  Columns2,
  Copy,
  Download,
  Folder,
  FolderInput,
  FolderPlus,
  Mail,
  MessageSquare,
  Pencil,
  Share2,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { PhotoAngle, PhotoFolder, ProgressPhoto, WeightEntry } from '../types';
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
  folders: PhotoFolder[];
  weights: WeightEntry[];
  unit: 'kg' | 'lbs';
  onAddPhoto: (photo: ProgressPhoto) => void;
  onDeletePhoto: (id: string) => void;
  onDeletePhotos: (ids: string[]) => void;
  onCreateFolder: (name: string) => PhotoFolder | null;
  onRenameFolder: (id: string, name: string) => void;
  onDeleteFolder: (id: string) => void;
  onMovePhotosToFolder: (photoIds: string[], folderId: string | undefined) => void;
}

const ANGLE_OPTIONS: Array<{ id: PhotoAngle; label: string }> = [
  { id: 'face', label: 'Face' },
  { id: 'dos', label: 'Dos' },
  { id: 'profil-gauche', label: 'Profil gauche' },
  { id: 'profil-droit', label: 'Profil droit' },
  { id: 'contraction', label: 'Contraction' },
];

const UNASSIGNED_FILTER = '__unassigned__';

interface SharePayloadState {
  dataUrl: string;
  fileName: string;
  title: string;
  caption: string;
}

function dataUrlToFile(dataUrl: string, fileName: string): File | null {
  try {
    const parts = dataUrl.split(',');
    if (parts.length !== 2) return null;
    const mimeMatch = parts[0].match(/data:([^;]+);base64/);
    const mime = mimeMatch?.[1] || 'image/jpeg';
    const binary = atob(parts[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], fileName, { type: mime });
  } catch {
    return null;
  }
}

function sanitizeFileName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'kinetik-photo';
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Impossible de charger l’image.'));
    img.src = src;
  });
}

async function renderSideBySideComparison(
  beforeDataUrl: string,
  afterDataUrl: string,
  beforeLabel: string,
  afterLabel: string,
  deltaLabel?: string
): Promise<string> {
  const [beforeImg, afterImg] = await Promise.all([
    loadImageElement(beforeDataUrl),
    loadImageElement(afterDataUrl),
  ]);

  const panelW = 600;
  const panelH = 800;
  const gap = 16;
  const pad = 28;
  const headerH = deltaLabel ? 76 : 56;
  const footerH = 54;

  const canvas = document.createElement('canvas');
  canvas.width = pad * 2 + panelW * 2 + gap;
  canvas.height = headerH + panelH + footerH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas non disponible.');

  // Background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Header
  ctx.fillStyle = '#111827';
  ctx.font = '700 26px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Kinetik · Avant / Après', pad, 38);

  if (deltaLabel) {
    ctx.fillStyle = '#6B7280';
    ctx.font = '500 18px system-ui, -apple-system, sans-serif';
    ctx.fillText(deltaLabel, pad, 64);
  }

  // Draw cover-fitted image helper
  const drawCover = (img: HTMLImageElement, x: number, y: number, w: number, h: number) => {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 20);
    ctx.clip();

    const imgRatio = img.width / img.height;
    const boxRatio = w / h;
    let drawW = w;
    let drawH = h;
    let offsetX = x;
    let offsetY = y;

    if (imgRatio > boxRatio) {
      drawH = h;
      drawW = h * imgRatio;
      offsetX = x - (drawW - w) / 2;
    } else {
      drawW = w;
      drawH = w / imgRatio;
      offsetY = y - (drawH - h) / 2;
    }

    ctx.fillStyle = '#F1F4FB';
    ctx.fillRect(x, y, w, h);
    ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
    ctx.restore();
  };

  drawCover(beforeImg, pad, headerH, panelW, panelH);
  drawCover(afterImg, pad + panelW + gap, headerH, panelW, panelH);

  // Footer labels
  ctx.fillStyle = '#111827';
  ctx.font = '600 20px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(beforeLabel, pad + panelW / 2, headerH + panelH + 34);
  ctx.fillText(afterLabel, pad + panelW + gap + panelW / 2, headerH + panelH + 34);

  return canvas.toDataURL('image/jpeg', 0.9);
}

export function PhotosView({
  photos,
  folders,
  weights,
  unit,
  onAddPhoto,
  onDeletePhoto,
  onDeletePhotos,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMovePhotosToFolder,
}: PhotosViewProps) {
  const [imageMap, setImageMap] = useState<Record<string, string>>({});
  const [folderFilter, setFolderFilter] = useState<string>('all'); // 'all' | UNASSIGNED_FILTER | folder.id
  const [angleFilter, setAngleFilter] = useState<PhotoAngle | 'all'>('all');
  const [compareMode, setCompareMode] = useState<'slider' | 'side'>('slider');
  const [sliderPct, setSliderPct] = useState(50);
  const [beforeId, setBeforeId] = useState<string>('');
  const [afterId, setAfterId] = useState<string>('');
  const [dragging, setDragging] = useState(false);

  // Multi-selection mode
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmDeleteBulk, setConfirmDeleteBulk] = useState(false);
  const [bulkMoveTarget, setBulkMoveTarget] = useState<string>('');

  // Folder modals (create / rename / delete confirmation)
  const [showFolderModal, setShowFolderModal] = useState<'create' | 'rename' | null>(null);
  const [folderDraftName, setFolderDraftName] = useState('');
  const [folderModalError, setFolderModalError] = useState<string | null>(null);
  const [folderToDelete, setFolderToDelete] = useState<PhotoFolder | null>(null);

  // Add photo modal
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [newAngle, setNewAngle] = useState<PhotoAngle>('face');
  const [newDate, setNewDate] = useState(new Date().toISOString().slice(0, 10));
  const [newWeight, setNewWeight] = useState('');
  const [newNote, setNewNote] = useState('');
  const [newFolderId, setNewFolderId] = useState<string>('');
  const [inlineNewFolderName, setInlineNewFolderName] = useState('');
  const [showInlineFolderCreate, setShowInlineFolderCreate] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Share modal (fallback when OS file share sheet isn't available)
  const [sharePayload, setSharePayload] = useState<SharePayloadState | null>(null);
  const [shareStatusMsg, setShareStatusMsg] = useState<string | null>(null);
  const [sharingComparison, setSharingComparison] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const sliderContainerRef = useRef<HTMLDivElement>(null);

  const latestWeightKg = useMemo(() => {
    if (weights.length === 0) return undefined;
    return [...weights].sort((a, b) => b.date.localeCompare(a.date))[0].weightKg;
  }, [weights]);

  const folderIdsSet = useMemo(() => new Set(folders.map((f) => f.id)), [folders]);

  // If the selected custom folder was deleted externally, revert cleanly to 'all'
  useEffect(() => {
    if (
      folderFilter !== 'all' &&
      folderFilter !== UNASSIGNED_FILTER &&
      !folderIdsSet.has(folderFilter)
    ) {
      setFolderFilter('all');
    }
  }, [folderFilter, folderIdsSet]);

  const activeFolder = useMemo(
    () =>
      folderFilter !== 'all' && folderFilter !== UNASSIGNED_FILTER
        ? folders.find((f) => f.id === folderFilter) || null
        : null,
    [folders, folderFilter]
  );

  // Count photos per folder
  const folderCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    let unassigned = 0;
    for (const p of photos) {
      if (p.folderId && folderIdsSet.has(p.folderId)) {
        counts[p.folderId] = (counts[p.folderId] || 0) + 1;
      } else {
        unassigned += 1;
      }
    }
    return { counts, unassigned };
  }, [photos, folderIdsSet]);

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
    void loadMissing();
    return () => {
      active = false;
    };
  }, [photos, imageMap]);

  const sortedPhotos = useMemo(
    () => [...photos].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)),
    [photos]
  );

  const folderScopedPhotos = useMemo(() => {
    if (folderFilter === 'all') return sortedPhotos;
    if (folderFilter === UNASSIGNED_FILTER) {
      return sortedPhotos.filter((p) => !p.folderId || !folderIdsSet.has(p.folderId));
    }
    return sortedPhotos.filter((p) => p.folderId === folderFilter);
  }, [sortedPhotos, folderFilter, folderIdsSet]);

  // Comparison pool stays inside active folder when it has >= 2 photos
  const comparisonPhotos = useMemo(
    () => (folderScopedPhotos.length >= 2 ? folderScopedPhotos : sortedPhotos),
    [folderScopedPhotos, sortedPhotos]
  );

  const filteredPhotos = useMemo(() => {
    const newestFirst = [...folderScopedPhotos].reverse();
    if (angleFilter === 'all') return newestFirst;
    return newestFirst.filter((p) => p.angle === angleFilter);
  }, [folderScopedPhotos, angleFilter]);

  // Default comparison pair: oldest vs newest inside comparison pool
  useEffect(() => {
    if (comparisonPhotos.length >= 1) {
      if (!beforeId || !comparisonPhotos.some((p) => p.id === beforeId)) {
        setBeforeId(comparisonPhotos[0].id);
      }
      if (!afterId || !comparisonPhotos.some((p) => p.id === afterId)) {
        setAfterId(comparisonPhotos[comparisonPhotos.length - 1].id);
      }
    }
  }, [comparisonPhotos, beforeId, afterId]);

  const beforePhoto = comparisonPhotos.find((p) => p.id === beforeId) || null;
  const afterPhoto = comparisonPhotos.find((p) => p.id === afterId) || null;

  const angleLabel = (a: PhotoAngle) => ANGLE_OPTIONS.find((o) => o.id === a)?.label || a;

  const folderNameById = (id?: string) => {
    if (!id) return 'Sans dossier';
    return folders.find((f) => f.id === id)?.name || 'Sans dossier';
  };

  const openCreateFolderModal = () => {
    setFolderDraftName('');
    setFolderModalError(null);
    setShowFolderModal('create');
  };

  const openRenameFolderModal = (folder: PhotoFolder) => {
    setFolderDraftName(folder.name);
    setFolderModalError(null);
    setShowFolderModal('rename');
  };

  const handleSubmitFolderModal = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = folderDraftName.trim();
    if (!trimmed) {
      setFolderModalError('Entrez un nom de dossier.');
      return;
    }
    const duplicate = folders.some(
      (f) =>
        f.name.toLowerCase() === trimmed.toLowerCase() &&
        (showFolderModal === 'create' || f.id !== activeFolder?.id)
    );
    if (duplicate) {
      setFolderModalError('Un dossier porte déjà ce nom.');
      return;
    }
    if (showFolderModal === 'create') {
      const created = onCreateFolder(trimmed);
      if (created) {
        setFolderFilter(created.id);
      }
    } else if (showFolderModal === 'rename' && activeFolder) {
      onRenameFolder(activeFolder.id, trimmed);
    }
    setShowFolderModal(null);
    setFolderDraftName('');
    setFolderModalError(null);
  };

  const handleConfirmDeleteFolder = () => {
    if (!folderToDelete) return;
    onDeleteFolder(folderToDelete.id);
    if (folderFilter === folderToDelete.id) {
      setFolderFilter('all');
    }
    setFolderToDelete(null);
  };

  const openModalWithFile = async (file?: File) => {
    if (!file) return;
    setUploadError(null);
    try {
      const compressed = await compressImageFile(file);
      setPreviewDataUrl(compressed);
      setNewWeight(latestWeightKg ? String(kgToUnit(latestWeightKg, unit)) : '');
      setNewDate(new Date().toISOString().slice(0, 10));
      setNewFolderId(activeFolder ? activeFolder.id : '');
      setShowInlineFolderCreate(false);
      setInlineNewFolderName('');
      setShowUploadModal(true);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Erreur de lecture image.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  };

  const handleInlineCreateFolder = () => {
    const trimmed = inlineNewFolderName.trim();
    if (!trimmed) return;
    const existing = folders.find((f) => f.name.toLowerCase() === trimmed.toLowerCase());
    if (existing) {
      setNewFolderId(existing.id);
      setInlineNewFolderName('');
      setShowInlineFolderCreate(false);
      return;
    }
    const created = onCreateFolder(trimmed);
    if (created) {
      setNewFolderId(created.id);
    }
    setInlineNewFolderName('');
    setShowInlineFolderCreate(false);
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
        folderId: newFolderId || undefined,
      };
      setImageMap((prev) => ({ ...prev, [imageId]: previewDataUrl }));
      onAddPhoto(photo);
      setShowUploadModal(false);
      setPreviewDataUrl(null);
      setNewNote('');
      setNewFolderId('');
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
    setBulkMoveTarget('');
  };

  const handleDeleteSelected = async () => {
    if (selectedIds.length === 0) return;
    const toRemove = photos.filter((p) => selectedIds.includes(p.id));
    await Promise.all(toRemove.map((p) => deleteImageFromDb(p.imageId)));
    onDeletePhotos(toRemove.map((p) => p.id));
    exitSelectMode();
  };

  const handleBulkMove = (targetValue: string) => {
    if (selectedIds.length === 0 || !targetValue) return;
    const folderId = targetValue === UNASSIGNED_FILTER ? undefined : targetValue;
    onMovePhotosToFolder(selectedIds, folderId);
    setBulkMoveTarget('');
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

  const tryNativeShare = async (payload: SharePayloadState): Promise<boolean> => {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
      return false;
    }
    const file = dataUrlToFile(payload.dataUrl, payload.fileName);
    if (file) {
      const canShareFiles =
        typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : true;
      if (canShareFiles) {
        try {
          await navigator.share({
            files: [file],
            title: payload.title,
            text: payload.caption,
          });
          return true;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return true;
          }
          // Fall through to modal fallback
        }
      }
    }
    return false;
  };

  const handleSharePhoto = async (photo: ProgressPhoto) => {
    let dataUrl = imageMap[photo.imageId];
    if (!dataUrl) {
      const loaded = await getImageFromDb(photo.imageId);
      if (!loaded) return;
      dataUrl = loaded;
      setImageMap((prev) => ({ ...prev, [photo.imageId]: loaded }));
    }

    const parts = [formatDateShort(photo.date), angleLabel(photo.angle)];
    if (photo.weightKg) parts.push(formatWeight(photo.weightKg, unit));
    if (photo.note) parts.push(photo.note);

    const payload: SharePayloadState = {
      dataUrl,
      fileName: `${sanitizeFileName(`kinetik-${photo.date}-${photo.angle}`)}.jpg`,
      title: 'Photo de progression — Kinetik',
      caption: parts.join(' · '),
    };

    const handled = await tryNativeShare(payload);
    if (!handled) {
      setShareStatusMsg(null);
      setSharePayload(payload);
    }
  };

  const handleShareComparison = async () => {
    if (!beforePhoto || !afterPhoto) return;
    setSharingComparison(true);
    try {
      let beforeUrl = imageMap[beforePhoto.imageId];
      let afterUrl = imageMap[afterPhoto.imageId];
      if (!beforeUrl) {
        beforeUrl = (await getImageFromDb(beforePhoto.imageId)) || '';
      }
      if (!afterUrl) {
        afterUrl = (await getImageFromDb(afterPhoto.imageId)) || '';
      }
      if (!beforeUrl || !afterUrl) return;

      const beforeLabel = `Avant · ${formatDateShort(beforePhoto.date)}${
        beforePhoto.weightKg ? ` · ${formatWeight(beforePhoto.weightKg, unit)}` : ''
      }`;
      const afterLabel = `Après · ${formatDateShort(afterPhoto.date)}${
        afterPhoto.weightKg ? ` · ${formatWeight(afterPhoto.weightKg, unit)}` : ''
      }`;
      const diff =
        beforePhoto.weightKg && afterPhoto.weightKg
          ? afterPhoto.weightKg - beforePhoto.weightKg
          : null;
      const deltaLabel = `${daysBetween(beforePhoto.date, afterPhoto.date)} jours d’écart${
        diff !== null
          ? ` · ${diff > 0 ? '+' : ''}${kgToUnit(diff, unit).toLocaleString('fr-FR')} ${unit}`
          : ''
      }`;

      const composed = await renderSideBySideComparison(
        beforeUrl,
        afterUrl,
        beforeLabel,
        afterLabel,
        deltaLabel
      );

      const payload: SharePayloadState = {
        dataUrl: composed,
        fileName: `${sanitizeFileName(`kinetik-avant-apres-${beforePhoto.date}-${afterPhoto.date}`)}.jpg`,
        title: 'Comparaison Avant / Après — Kinetik',
        caption: `${beforeLabel} → ${afterLabel} (${deltaLabel})`,
      };

      const handled = await tryNativeShare(payload);
      if (!handled) {
        setShareStatusMsg(null);
        setSharePayload(payload);
      }
    } finally {
      setSharingComparison(false);
    }
  };

  const handleDownloadShareImage = () => {
    if (!sharePayload) return;
    const link = document.createElement('a');
    link.href = sharePayload.dataUrl;
    link.download = sharePayload.fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setShareStatusMsg('Image téléchargée sur votre appareil.');
  };

  const handleCopyShareImage = async () => {
    if (!sharePayload) return;
    try {
      const file = dataUrlToFile(sharePayload.dataUrl, sharePayload.fileName);
      if (!file || typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        setShareStatusMsg('Copie directe non supportée ici — utilisez « Télécharger ».');
        return;
      }
      await navigator.clipboard.write([new ClipboardItem({ [file.type]: file })]);
      setShareStatusMsg('Image copiée ! Collez-la directement dans Messenger ou vos messages.');
    } catch {
      setShareStatusMsg('Impossible de copier l’image — utilisez « Télécharger ».');
    }
  };

  const handleCopyShareText = async () => {
    if (!sharePayload) return;
    try {
      await navigator.clipboard.writeText(sharePayload.caption);
      setShareStatusMsg('Texte copié dans le presse-papiers.');
    } catch {
      setShareStatusMsg('Impossible de copier le texte.');
    }
  };

  const updateSliderFromClientX = (clientX: number) => {
    const rect = sliderContainerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSliderPct(Math.max(4, Math.min(96, pct)));
  };

  const weightDiff =
    beforePhoto?.weightKg && afterPhoto?.weightKg
      ? afterPhoto.weightKg - beforePhoto.weightKg
      : null;

  const showUnassignedChip = folders.length > 0 || folderCounts.unassigned > 0;
  const canCopyImage =
    typeof navigator !== 'undefined' &&
    typeof ClipboardItem !== 'undefined' &&
    Boolean(navigator.clipboard?.write);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#111827]">
            Photos avant / après
          </h1>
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

      {/* Folders Bar */}
      <section className="bg-white rounded-2xl border border-[#E5E9F0] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#111827] inline-flex items-center gap-1.5">
            <Folder className="w-4 h-4 text-[#6B7280]" />
            Dossiers ({folders.length})
          </h2>
          <button
            type="button"
            onClick={openCreateFolderModal}
            className="h-8 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            Nouveau dossier
          </button>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          <button
            type="button"
            onClick={() => {
              setFolderFilter('all');
              setSelectedIds([]);
            }}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              folderFilter === 'all'
                ? 'bg-[#111827] text-white'
                : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB]'
            }`}
          >
            Toutes
            <span className={`tabular-nums ${folderFilter === 'all' ? 'text-white/75' : 'text-[#6B7280]'}`}>
              {photos.length}
            </span>
          </button>

          {showUnassignedChip && (
            <button
              type="button"
              onClick={() => {
                setFolderFilter(UNASSIGNED_FILTER);
                setSelectedIds([]);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                folderFilter === UNASSIGNED_FILTER
                  ? 'bg-[#111827] text-white'
                  : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB]'
              }`}
            >
              Sans dossier
              <span
                className={`tabular-nums ${
                  folderFilter === UNASSIGNED_FILTER ? 'text-white/75' : 'text-[#6B7280]'
                }`}
              >
                {folderCounts.unassigned}
              </span>
            </button>
          )}

          {folders.map((folder) => {
            const active = folderFilter === folder.id;
            const count = folderCounts.counts[folder.id] || 0;
            return (
              <button
                key={folder.id}
                type="button"
                onClick={() => {
                  setFolderFilter(folder.id);
                  setSelectedIds([]);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#111827] text-white'
                    : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB]'
                }`}
              >
                <Folder className="w-3.5 h-3.5 shrink-0" />
                {folder.name}
                <span className={`tabular-nums ${active ? 'text-white/75' : 'text-[#6B7280]'}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {activeFolder && (
          <div className="pt-2 border-t border-[#F1F5F9] flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[#6B7280] tabular-nums">
              Dossier actif : <span className="font-semibold text-[#111827]">{activeFolder.name}</span> ·{' '}
              {folderCounts.counts[activeFolder.id] || 0} photo
              {(folderCounts.counts[activeFolder.id] || 0) > 1 ? 's' : ''}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => openRenameFolderModal(activeFolder)}
                className="h-8 px-2.5 rounded-lg border border-[#E5E9F0] bg-white text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                Renommer
              </button>
              <button
                type="button"
                onClick={() => setFolderToDelete(activeFolder)}
                className="h-8 px-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs font-medium text-[#DC3B2A] hover:bg-[#FEE2E2] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Effacer
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Comparison Studio */}
      {comparisonPhotos.length >= 2 ? (
        <section className="bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#111827]">
                Comparaison visuelle
                {activeFolder && folderScopedPhotos.length >= 2 ? ` · ${activeFolder.name}` : ''}
              </h2>
              {beforePhoto && afterPhoto && (
                <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
                  {daysBetween(beforePhoto.date, afterPhoto.date)} jours d’écart
                  {weightDiff !== null
                    ? ` · ${weightDiff > 0 ? '+' : ''}${kgToUnit(weightDiff, unit).toLocaleString('fr-FR')} ${unit}`
                    : ''}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={sharingComparison || !beforePhoto || !afterPhoto}
                onClick={() => void handleShareComparison()}
                className="h-9 px-3 rounded-lg border border-[#E5E9F0] bg-white text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Share2 className="w-3.5 h-3.5" />
                {sharingComparison ? 'Préparation…' : 'Partager'}
              </button>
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
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#6B7280] mb-1">Avant</label>
              <select
                value={beforeId}
                onChange={(e) => setBeforeId(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] text-xs bg-white"
              >
                {comparisonPhotos.map((p) => (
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
                {comparisonPhotos.map((p) => (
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
                {imageMap[afterPhoto.imageId] && (
                  <img
                    src={imageMap[afterPhoto.imageId]}
                    alt="Photo après"
                    className="absolute inset-0 w-full h-full object-cover"
                    draggable={false}
                  />
                )}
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

                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-white shadow"
                  style={{ left: `${sliderPct}%` }}
                >
                  <div className="w-9 h-9 rounded-full bg-white text-[#111827] shadow-md flex items-center justify-center absolute top-1/2 -translate-y-1/2 -translate-x-1/2">
                    <SlidersHorizontal className="w-4 h-4" />
                  </div>
                </div>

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
            Vos photos restent privées dans votre appareil et sont associées à votre poids du jour.
          </p>
        </section>
      )}

      {/* Gallery */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <h2 className="text-base font-semibold text-[#111827]">
              Galerie ({filteredPhotos.length})
            </h2>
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

            <div className="flex flex-wrap items-center gap-2">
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
                  {folders.length > 0 && (
                    <div className="inline-flex items-center gap-1.5">
                      <FolderInput className="w-3.5 h-3.5 text-[#6B7280]" />
                      <select
                        value={bulkMoveTarget}
                        disabled={selectedIds.length === 0}
                        onChange={(e) => handleBulkMove(e.target.value)}
                        aria-label="Déplacer la sélection vers un dossier"
                        className="h-8 px-2.5 rounded-lg border border-[#E5E9F0] bg-white text-xs text-[#374151] disabled:opacity-40 cursor-pointer"
                      >
                        <option value="">Déplacer vers…</option>
                        <option value={UNASSIGNED_FILTER}>Sans dossier</option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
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

        {filteredPhotos.length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3.5 sm:gap-4">
            {filteredPhotos.map((p) => {
              const isSelected = selectedIds.includes(p.id);
              const safeFolderId = p.folderId && folderIdsSet.has(p.folderId) ? p.folderId : '';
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
                      <div className="absolute top-2 right-2 flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label="Partager la photo"
                          title="Partager (Messenger, Contacts, etc.)"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleSharePhoto(p);
                          }}
                          className="w-8 h-8 rounded-full bg-black/55 text-white flex items-center justify-center hover:bg-[#111827] cursor-pointer transition-colors"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="Supprimer la photo"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDelete(p);
                          }}
                          className="w-8 h-8 rounded-full bg-black/55 text-white flex items-center justify-center hover:bg-[#DC3B2A] cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="p-3 space-y-1 flex-1 flex flex-col">
                    <p className="text-sm font-semibold text-[#111827]">{formatDateShort(p.date)}</p>
                    <p className="text-xs text-[#6B7280] tabular-nums">
                      {angleLabel(p.angle)}
                      {p.weightKg ? ` · ${formatWeight(p.weightKg, unit)}` : ''}
                    </p>
                    {p.note && <p className="text-xs text-[#4B5563] line-clamp-2 pt-0.5">{p.note}</p>}

                    {folders.length > 0 && (
                      <div
                        className="pt-2 mt-auto"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <label className="flex items-center gap-1.5 text-[11px] text-[#6B7280]">
                          <Folder className="w-3 h-3 shrink-0" />
                          <select
                            value={safeFolderId}
                            disabled={selectMode}
                            aria-label={`Dossier pour la photo du ${formatDateShort(p.date)}`}
                            onChange={(e) => {
                              const next = e.target.value || undefined;
                              onMovePhotosToFolder([p.id], next);
                            }}
                            className="w-full min-w-0 bg-[#F7F8FA] border border-[#E5E9F0] rounded-md px-1.5 py-1 text-[11px] font-medium text-[#374151] cursor-pointer truncate disabled:opacity-60"
                          >
                            <option value="">Sans dossier</option>
                            {folders.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        ) : photos.length > 0 ? (
          <div className="bg-white rounded-2xl border border-[#E5E9F0] p-8 text-center space-y-2">
            <Folder className="w-7 h-7 text-[#9CA3AF] mx-auto" />
            <p className="text-sm font-medium text-[#111827]">
              Aucune photo dans {activeFolder ? `« ${activeFolder.name} »` : 'ce filtre'}
            </p>
            <p className="text-xs text-[#6B7280]">
              Ajoutez une nouvelle photo ou déplacez une photo existante vers ce dossier.
            </p>
          </div>
        ) : null}
      </section>

      {/* Create / Rename Folder Modal */}
      {showFolderModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowFolderModal(null)}
        >
          <form
            onSubmit={handleSubmitFolderModal}
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#111827]">
                {showFolderModal === 'create' ? 'Nouveau dossier' : 'Renommer le dossier'}
              </h2>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setShowFolderModal(null)}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-[#6B7280] hover:bg-[#F7F8FA] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#374151]">Nom du dossier</label>
              <input
                type="text"
                autoFocus
                maxLength={40}
                placeholder="ex. Sèche 2026, Prise de masse…"
                value={folderDraftName}
                onChange={(e) => {
                  setFolderDraftName(e.target.value);
                  if (folderModalError) setFolderModalError(null);
                }}
                className="w-full h-11 px-3 rounded-xl border border-[#E5E9F0] text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]/15"
              />
              {folderModalError && (
                <p className="text-xs text-[#DC3B2A]">{folderModalError}</p>
              )}
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowFolderModal(null)}
                className="flex-1 h-11 rounded-xl border border-[#E5E9F0] text-sm font-medium text-[#374151] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="flex-1 h-11 rounded-xl bg-[#111827] text-white text-sm font-medium cursor-pointer"
              >
                {showFolderModal === 'create' ? 'Créer' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Folder Confirmation Modal */}
      {folderToDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setFolderToDelete(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl p-5 space-y-4 shadow-xl"
          >
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-[#111827]">
                Effacer « {folderToDelete.name} » ?
              </h2>
              <p className="text-sm text-[#6B7280]">
                {(folderCounts.counts[folderToDelete.id] || 0) > 0
                  ? `Les ${folderCounts.counts[folderToDelete.id]} photo${
                      (folderCounts.counts[folderToDelete.id] || 0) > 1 ? 's' : ''
                    } de ce dossier seront conservées et déplacées vers « Sans dossier ».`
                  : 'Ce dossier vide sera supprimé définitivement.'}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setFolderToDelete(null)}
                className="flex-1 h-11 rounded-xl border border-[#E5E9F0] text-sm font-medium text-[#374151] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteFolder}
                className="flex-1 h-11 rounded-xl bg-[#DC3B2A] text-white text-sm font-medium hover:bg-[#B91C1C] cursor-pointer"
              >
                Effacer le dossier
              </button>
            </div>
          </div>
        </div>
      )}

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

            {/* Folder picker */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-[#374151]">Dossier</label>
                <button
                  type="button"
                  onClick={() => setShowInlineFolderCreate((prev) => !prev)}
                  className="text-xs font-medium text-[#111827] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  Nouveau
                </button>
              </div>
              {showInlineFolderCreate ? (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={40}
                    placeholder="Nom du nouveau dossier"
                    value={inlineNewFolderName}
                    onChange={(e) => setInlineNewFolderName(e.target.value)}
                    className="flex-1 h-10 px-3 rounded-xl border border-[#E5E9F0] text-sm"
                  />
                  <button
                    type="button"
                    onClick={handleInlineCreateFolder}
                    className="h-10 px-3 rounded-xl bg-[#111827] text-white text-xs font-medium cursor-pointer"
                  >
                    Ajouter
                  </button>
                </div>
              ) : (
                <select
                  value={newFolderId}
                  onChange={(e) => setNewFolderId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] text-sm bg-white"
                >
                  <option value="">Sans dossier</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              )}
              {newFolderId && (
                <p className="text-[11px] text-[#6B7280]">
                  Classée dans « {folderNameById(newFolderId)} »
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Angle de prise de vue
              </label>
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

      {/* Share Fallback Modal */}
      {sharePayload && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setSharePayload(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl max-h-[92vh] overflow-y-auto p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#111827]">Partager la photo</h2>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setSharePayload(null)}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-[#6B7280] hover:bg-[#F7F8FA] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="aspect-[4/3] rounded-2xl overflow-hidden bg-[#F1F4FB]">
              <img
                src={sharePayload.dataUrl}
                alt="Aperçu du partage"
                className="w-full h-full object-contain"
              />
            </div>

            <p className="text-xs text-[#4B5563] bg-[#F7F8FA] rounded-xl px-3 py-2">
              {sharePayload.caption}
            </p>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleDownloadShareImage}
                className="h-11 px-3 rounded-xl bg-[#111827] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Télécharger
              </button>
              {canCopyImage ? (
                <button
                  type="button"
                  onClick={() => void handleCopyShareImage()}
                  className="h-11 px-3 rounded-xl border border-[#E5E9F0] bg-white text-[#111827] text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-[#F7F8FA] cursor-pointer"
                >
                  <Copy className="w-4 h-4" />
                  Copier l’image
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleCopyShareText()}
                  className="h-11 px-3 rounded-xl border border-[#E5E9F0] bg-white text-[#111827] text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-[#F7F8FA] cursor-pointer"
                >
                  <Copy className="w-4 h-4" />
                  Copier le texte
                </button>
              )}
              <a
                href={`sms:?body=${encodeURIComponent(sharePayload.caption)}`}
                className="h-11 px-3 rounded-xl border border-[#E5E9F0] bg-white text-[#111827] text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-[#F7F8FA]"
              >
                <MessageSquare className="w-4 h-4" />
                SMS / Contacts
              </a>
              <a
                href={`mailto:?subject=${encodeURIComponent(sharePayload.title)}&body=${encodeURIComponent(sharePayload.caption)}`}
                className="h-11 px-3 rounded-xl border border-[#E5E9F0] bg-white text-[#111827] text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-[#F7F8FA]"
              >
                <Mail className="w-4 h-4" />
                Courriel
              </a>
            </div>

            {shareStatusMsg && (
              <p className="text-xs text-[#0F766E] font-medium text-center">{shareStatusMsg}</p>
            )}

            <p className="text-[11px] text-[#6B7280] text-center">
              Sur téléphone, le bouton Partager ouvre directement le menu Android/iOS (Messenger, Contacts, WhatsApp, etc.). Sur ordinateur, téléchargez ou copiez l’image pour l’envoyer dans Messenger.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
