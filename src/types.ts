export type MuscleGroup =
  | 'pectoraux'
  | 'biceps'
  | 'triceps'
  | 'dos'
  | 'epaules'
  | 'abdos'
  | 'quadriceps'
  | 'ischio-jambiers'
  | 'hanches'
  | 'mollets'
  | 'avant-bras'
  | 'cou'
  | 'cardio';

export type EquipmentType =
  | 'Machine Smith'
  | 'Barre'
  | 'Haltères'
  | 'Machine guidée'
  | 'Poulie'
  | 'Élastique'
  | 'Poids du corps'
  | 'Cardio';

export interface MuscleGroupMeta {
  id: MuscleGroup;
  label: string;
  shortLabel: string;
  iconSrc?: string; // Extracted anatomical icon when available
}

export interface Exercise {
  id: string;
  name: string;
  frenchName: string;
  muscleGroup: MuscleGroup;
  secondaryMuscles: string[];
  equipment: EquipmentType;
  imageUrl?: string; // Static extracted asset (/assets/exercises/...) or custom IndexedDB key prefixed with idb:
  difficulty: 'Débutant' | 'Intermédiaire' | 'Avancé';
  instructions: string[];
  tips: string[];
  isCustom?: boolean;
  isFromUserScreenshot?: boolean;
  lastPerformedAt?: string;
}

export type SetType = 'warmup' | 'working' | 'dropset' | 'superset' | 'failure';

export interface WorkoutSet {
  id: string;
  weightKg: number;
  reps: number;
  completed: boolean;
  type: SetType;
}

export interface WorkoutExerciseLog {
  id: string;
  exerciseId: string;
  sets: WorkoutSet[];
  note?: string;
}

export interface WorkoutSession {
  id: string;
  name: string;
  startedAt: string; // ISO
  endedAt: string; // ISO
  durationSec: number;
  exercises: WorkoutExerciseLog[];
  totalVolumeKg: number;
  notes?: string;
}

export interface WorkoutTemplateExercise {
  exerciseId: string;
  targetSets: number;
  targetReps: number;
  defaultWeightKg: number;
}

export interface WorkoutTemplate {
  id: string;
  name: string;
  description?: string;
  exercises: WorkoutTemplateExercise[];
  createdAt: string; // ISO
  updatedAt: string; // ISO
}

export type CardioActivity =
  | 'Course à pied'
  | 'Vélo'
  | 'Rameur'
  | 'Tapis incliné'
  | 'Elliptique'
  | 'Marche rapide'
  | 'HIIT'
  | 'Corde à sauter'
  | 'Tapis roulant'
  | 'Tapis incurvé (manuel)'
  | 'Vélo semi-allongé'
  | 'Vélo de spinning'
  | 'Air Bike'
  | 'Vélo allongé (bas)'
  | 'Rameur magnétique / à eau'
  | 'SkiErg'
  | 'Escalier cardio'
  | 'Stepper guidé'
  | 'Grimpeur vertical'
  | 'Arc Trainer'
  | 'Montée d’escaliers'
  | 'Marche'
  | 'Vélo extérieur'
  | 'Natation'
  | 'Boxe'
  | 'Step aérobic'
  | 'Cordes ondulatoires';

export interface CardioSession {
  id: string;
  activity: CardioActivity;
  date: string; // ISO
  durationSec: number;
  distanceKm?: number;
  calories?: number;
  avgHeartRate?: number;
  inclinePct?: number;
  enduranceZone?: 1 | 2 | 3 | 4 | 5;
  enduranceLabel?: string;
  resistanceLevel?: number;
  avgSpeedKmh?: number;
  avgPowerWatts?: number;
  avgCadenceRpm?: number;
  machineName?: string;
  notes?: string;
}

export interface PedometerEntry {
  id: string;
  date: string; // YYYY-MM-DD
  steps: number;
  durationMin: number;
  distanceKm: number;
  calories: number;
  notes?: string;
  createdAt: string; // ISO
}

export interface WeightEntry {
  id: string;
  date: string; // ISO
  weightKg: number;
  bodyFatPct?: number;
  muscleMassKg?: number;
  waterPct?: number;
  visceralFat?: number;
  bmrKcal?: number;
  boneMassKg?: number;
  source: 'manual' | 'bluetooth-renpho' | 'bluetooth-ww' | 'bluetooth-ble' | 'csv-import';
  deviceName?: string;
  note?: string;
}

export type GlucoseUnit = 'mmol/L' | 'mg/dL';

export type GlucoseMealContext =
  | 'fasting'
  | 'before-meal'
  | 'after-meal'
  | 'bedtime'
  | 'other';

export interface GlucoseEntry {
  id: string;
  date: string; // ISO timestamp (date + heure)
  valueMgDl: number; // canonical unit in mg/dL
  mealContext?: GlucoseMealContext;
  sampleLocation?: string;
  source: 'manual' | 'bluetooth-glucose' | 'csv-import';
  deviceName?: string;
  sequenceNumber?: number;
  note?: string;
}

export interface BodyMeasurementEntry {
  id: string;
  date: string; // YYYY-MM-DD
  waistCm?: number;
  chestCm?: number;
  hipsCm?: number;
  shouldersCm?: number;
  leftArmCm?: number;
  rightArmCm?: number;
  leftThighCm?: number;
  rightThighCm?: number;
  calfCm?: number;
  neckCm?: number;
  note?: string;
}

export type PhotoAngle = 'face' | 'dos' | 'profil-gauche' | 'profil-droit' | 'contraction';

export interface PhotoFolder {
  id: string;
  name: string;
  createdAt: string; // ISO
  updatedAt: string; // ISO
}

export interface ProgressPhoto {
  id: string;
  date: string; // YYYY-MM-DD
  createdAt: string; // ISO
  angle: PhotoAngle;
  weightKg?: number;
  note?: string;
  imageId: string; // IndexedDB key
  folderId?: string; // Optional PhotoFolder id (undefined = "Sans dossier")
}

export type DistanceUnit = 'm' | 'ft';
export type LengthUnit = 'cm' | 'in';
export type TimeFormat = '24h' | '12h';
export type ThemePreference = 'light' | 'dark' | 'system';

export interface UserProfile {
  name: string;
  heightCm: number;
  targetWeightKg: number;
  unit: 'kg' | 'lbs';
  distanceUnit?: DistanceUnit;
  lengthUnit?: LengthUnit;
  glucoseUnit?: GlucoseUnit;
  timeFormat?: TimeFormat;
  theme?: ThemePreference;
  weeklyWorkoutGoal: number;
  weeklyCardioMinGoal: number;
}

export type AlarmIconId =
  | 'smile'
  | 'walk'
  | 'repeat'
  | 'dumbbell'
  | 'heart'
  | 'sun'
  | 'moon'
  | 'coffee'
  | 'briefcase'
  | 'pill'
  | 'calendar'
  | 'bell'
  | 'trending'
  | 'home'
  | 'utensils'
  | 'droplet';

export type AlarmColorId =
  | 'teal'
  | 'coral'
  | 'sky'
  | 'indigo'
  | 'amber'
  | 'emerald'
  | 'slate';

export type AlarmRecurrencePreset = 'once' | 'daily' | 'weekdays' | 'weekends' | 'advanced';
export type AlarmRecurrenceUnit = 'days' | 'weeks' | 'months' | 'years';
export type AlarmEndType = 'never' | 'until' | 'count';
export type AlarmProfileId = 'default' | 'gentle' | 'energetic' | 'silent' | 'custom';
export type AlarmChallengeType = 'none' | 'math' | 'hold';
export type AlarmSoundId = 'classic' | 'chime' | 'urgent' | 'bell' | 'custom';

export interface AlarmAdvancedRecurrence {
  interval: number; // >= 1
  unit: AlarmRecurrenceUnit;
  daysOfWeek?: number[]; // 0=Dim .. 6=Sam (for 'weeks')
  monthMode?: 'dayOfMonth' | 'weekdayOfMonth'; // for 'months'
  endType: AlarmEndType;
  endDate?: string; // YYYY-MM-DD (for 'until')
  endCount?: number; // >= 1 (for 'count')
}

export interface SmartAlarm {
  id: string;
  time: string; // HH:MM (24h canonical)
  enabled: boolean;
  note: string;
  icon: AlarmIconId;
  color: AlarmColorId;
  startDate: string; // YYYY-MM-DD anchor date for cycle parity
  recurrencePreset: AlarmRecurrencePreset;
  advancedRecurrence: AlarmAdvancedRecurrence;
  autoDeleteAfterUse: boolean;
  profileId: AlarmProfileId;
  soundId: AlarmSoundId;
  customSoundKey?: string; // Unique IndexedDB key for this alarm's custom audio
  customSoundName?: string | null; // Filename of this alarm's custom audio
  volume: number; // 0..1
  vibrate: boolean;
  progressiveVolume: boolean;
  snoozeMin: number;
  challenge: AlarmChallengeType;
  skippedDates: string[]; // YYYY-MM-DD
  firedCount: number;
  lastFiredDate?: string; // YYYY-MM-DD
  createdAt: string; // ISO
  updatedAt: string; // ISO
}

export type AppTab =
  | 'dashboard'
  | 'exercises'
  | 'cardio'
  | 'scale'
  | 'photos'
  | 'alarms'
  | 'settings';
