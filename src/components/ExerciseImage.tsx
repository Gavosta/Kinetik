import { useEffect, useState } from 'react';
import { Camera } from 'lucide-react';
import type { Exercise } from '../types';
import { getImageFromDb } from '../lib/photoDb';
import { MuscleIcon } from './MuscleIcon';

interface ExerciseImageProps {
  exercise: Exercise;
  className?: string;
  compact?: boolean;
  onAttachPhoto?: () => void;
}

const DEFAULT_EXERCISE_IMAGES_BASE_URL =
  'https://cdn.jsdelivr.net/gh/Gavosta/kinetik-assets@main/exercises/';

const EXERCISE_IMAGES_BASE_URL = (
  import.meta.env.VITE_EXERCISE_IMAGES_BASE_URL || DEFAULT_EXERCISE_IMAGES_BASE_URL
).replace(/\/?$/, '/');

function resolveExerciseImageUrl(raw: string): string {
  if (raw.startsWith('/assets/exercises/')) {
    return `${EXERCISE_IMAGES_BASE_URL}${raw.slice('/assets/exercises/'.length)}`;
  }
  return raw;
}

export function ExerciseImage({ exercise, className = '', compact = false, onAttachPhoto }: ExerciseImageProps) {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(
    exercise.imageUrl && !exercise.imageUrl.startsWith('idb:')
      ? resolveExerciseImageUrl(exercise.imageUrl)
      : null
  );
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setFailed(false);
    setLoaded(false);
    const raw = exercise.imageUrl;
    if (!raw) {
      setResolvedUrl(null);
      return;
    }
    if (!raw.startsWith('idb:')) {
      setResolvedUrl(resolveExerciseImageUrl(raw));
      return;
    }
    let active = true;
    const key = raw.slice(4);
    getImageFromDb(key).then((dataUrl) => {
      if (active) setResolvedUrl(dataUrl);
    });
    return () => {
      active = false;
    };
  }, [exercise.imageUrl]);

  if (resolvedUrl && !failed) {
    const isCardioIcon = resolvedUrl.startsWith('/assets/cardio/');
    return (
      <img
        src={resolvedUrl}
        alt={exercise.frenchName}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        className={`w-full h-full object-contain select-none transition-opacity duration-200 ${
          isCardioIcon ? (compact ? 'p-1.5' : 'p-6') : ''
        } ${loaded ? 'opacity-100' : 'opacity-0'} ${className}`}
      />
    );
  }

  return (
    <div
      className={`w-full h-full flex flex-col items-center justify-center bg-[#F1F4FB] text-[#6B7280] select-none ${
        compact ? 'p-1' : 'p-4 gap-2'
      } ${className}`}
    >
      <MuscleIcon group={exercise.muscleGroup} size={compact ? 28 : 68} className="opacity-85" />
      {!compact && (
        <>
          <span className="text-xs font-medium text-[#4B5563] text-center">{exercise.equipment}</span>
          {onAttachPhoto && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onAttachPhoto();
              }}
              className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#DC3B2A] hover:underline cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              Ajouter une photo
            </button>
          )}
        </>
      )}
    </div>
  );
}
