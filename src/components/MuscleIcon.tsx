import type { MuscleGroup } from '../types';
import { MUSCLE_GROUPS } from '../data/exercises';

interface MuscleIconProps {
  group: MuscleGroup;
  size?: number;
  className?: string;
}

/**
 * Renders the HD anatomical muscle illustration extracted from the user's screenshots
 * for all 9 muscle groups.
 */
export function MuscleIcon({ group, size = 44, className = '' }: MuscleIconProps) {
  const meta = MUSCLE_GROUPS.find((m) => m.id === group);

  if (meta?.iconSrc) {
    return (
      <img
        src={meta.iconSrc}
        alt={meta.label}
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        className={`muscle-icon-img object-contain select-none mix-blend-multiply ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }

  return null;
}
