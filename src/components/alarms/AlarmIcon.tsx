import {
  Baby,
  Bell,
  Briefcase,
  Calendar,
  Coffee,
  Droplet,
  Dumbbell,
  Footprints,
  HeartPulse,
  Home,
  Moon,
  Pill,
  Repeat2,
  Sun,
  TrendingUp,
  Utensils,
} from 'lucide-react';
import type { AlarmColorId, AlarmIconId } from '../../types';

export const ALARM_ICON_OPTIONS: Array<{
  id: AlarmIconId;
  label: string;
  Icon: typeof Bell;
}> = [
  { id: 'smile', label: 'Enfants', Icon: Baby },
  { id: 'walk', label: 'Marche', Icon: Footprints },
  { id: 'repeat', label: 'Cycle', Icon: Repeat2 },
  { id: 'trending', label: 'Bourse', Icon: TrendingUp },
  { id: 'dumbbell', label: 'Muscu', Icon: Dumbbell },
  { id: 'heart', label: 'Santé', Icon: HeartPulse },
  { id: 'droplet', label: 'Glycémie', Icon: Droplet },
  { id: 'pill', label: 'Médic.', Icon: Pill },
  { id: 'sun', label: 'Réveil', Icon: Sun },
  { id: 'moon', label: 'Coucher', Icon: Moon },
  { id: 'coffee', label: 'Matin', Icon: Coffee },
  { id: 'utensils', label: 'Repas', Icon: Utensils },
  { id: 'briefcase', label: 'Travail', Icon: Briefcase },
  { id: 'home', label: 'Maison', Icon: Home },
  { id: 'calendar', label: 'Rappel', Icon: Calendar },
  { id: 'bell', label: 'Alarme', Icon: Bell },
];

export const ALARM_COLOR_OPTIONS: Array<{
  id: AlarmColorId;
  label: string;
  tileClass: string;
  swatchClass: string;
  dotClass: string;
}> = [
  {
    id: 'teal',
    label: 'Turquoise',
    tileClass: 'bg-teal-500 text-white',
    swatchClass: 'bg-teal-500',
    dotClass: 'bg-teal-500',
  },
  {
    id: 'coral',
    label: 'Corail',
    tileClass: 'bg-[#DC3B2A] text-white',
    swatchClass: 'bg-[#DC3B2A]',
    dotClass: 'bg-[#DC3B2A]',
  },
  {
    id: 'sky',
    label: 'Bleu',
    tileClass: 'bg-sky-600 text-white',
    swatchClass: 'bg-sky-600',
    dotClass: 'bg-sky-600',
  },
  {
    id: 'indigo',
    label: 'Indigo',
    tileClass: 'bg-indigo-600 text-white',
    swatchClass: 'bg-indigo-600',
    dotClass: 'bg-indigo-600',
  },
  {
    id: 'amber',
    label: 'Ambre',
    tileClass: 'bg-amber-500 text-white',
    swatchClass: 'bg-amber-500',
    dotClass: 'bg-amber-500',
  },
  {
    id: 'emerald',
    label: 'Émeraude',
    tileClass: 'bg-emerald-600 text-white',
    swatchClass: 'bg-emerald-600',
    dotClass: 'bg-emerald-600',
  },
  {
    id: 'slate',
    label: 'Ardoise',
    tileClass: 'bg-slate-600 text-white',
    swatchClass: 'bg-slate-600',
    dotClass: 'bg-slate-600',
  },
];

export function getAlarmIconComponent(id: AlarmIconId): typeof Bell {
  return ALARM_ICON_OPTIONS.find((item) => item.id === id)?.Icon ?? Bell;
}

export function getAlarmColorMeta(id: AlarmColorId) {
  return ALARM_COLOR_OPTIONS.find((item) => item.id === id) ?? ALARM_COLOR_OPTIONS[0];
}

export function AlarmIconTile({
  icon,
  color,
  enabled = true,
  size = 'md',
}: {
  icon: AlarmIconId;
  color: AlarmColorId;
  enabled?: boolean;
  size?: 'sm' | 'md' | 'lg';
}) {
  const Icon = getAlarmIconComponent(icon);
  const meta = getAlarmColorMeta(color);
  const sizeClass =
    size === 'sm'
      ? 'w-10 h-10 rounded-xl'
      : size === 'lg'
      ? 'w-16 h-16 rounded-2xl'
      : 'w-12 h-12 rounded-xl';
  const iconClass = size === 'sm' ? 'w-5 h-5' : size === 'lg' ? 'w-8 h-8' : 'w-6 h-6';

  return (
    <div
      className={`shrink-0 flex items-center justify-center transition-colors duration-150 ${sizeClass} ${
        enabled
          ? `${meta.tileClass} shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]`
          : 'bg-[#EEF2F6] text-[#94A3B8] dark:bg-slate-800 dark:text-slate-500'
      }`}
    >
      <Icon className={iconClass} strokeWidth={1.9} />
    </div>
  );
}
