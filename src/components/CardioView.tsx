import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlarmClock,
  Bell,
  BellOff,
  Bluetooth,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flame,
  Gauge,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type { CardioActivity, CardioSession, PedometerEntry } from '../types';
import { PedometerSection, estimatePedometerMetrics } from './PedometerSection';
import {
  getLivePedometerSnapshot,
  subscribeLivePedometer,
  type LivePedometerSnapshot,
} from '../lib/pedometerSensor';
import {
  type CardioBluetoothStatus,
  type EnduranceZoneNumber,
  type SavedCardioDevice,
  ENDURANCE_ZONES,
  computeEnduranceZone,
  isLikelyCardioScanResult,
} from '../lib/bluetoothCardio';
import {
  type CardioManagerSnapshot,
  cardioDeviceManager,
} from '../lib/cardioDeviceManager';
import {
  type DiscoveredBleDevice,
  isNativeBluetoothPlatform,
} from '../lib/nativeBluetooth';
import { NativeBlePickerModal } from './NativeBlePickerModal';
import {
  formatDateShort,
  formatDuration,
  formatDurationWords,
  formatHHMMAmPm,
  formatPace,
  formatTimeAmPm,
  generateId,
} from '../lib/utils';
import { isPedometerCardioSession } from './dashboard/dashboardStats';
import {
  type CardioAlarmPrefs,
  BUILTIN_ALARM_SOUNDS,
  deleteCustomAlarmAudio,
  fireAlarmNotification,
  loadAlarmPrefs,
  previewAlarmSound,
  saveAlarmPrefs,
  saveCustomAlarmAudio,
  startAlarmLoop,
  stopAlarmLoop,
  unlockAlarmAudio,
  updateActiveAlarmVolume,
} from '../lib/cardioAlarm';

interface CardioViewProps {
  sessions: CardioSession[];
  pedometer: PedometerEntry[];
  heightCm: number;
  distanceUnit?: 'm' | 'ft';
  lengthUnit?: 'cm' | 'in';
  latestWeightKg?: number;
  weeklyCardioMinGoal: number;
  onUpdateWeeklyCardioGoal?: (goalMin: number) => void;
  onAddSession: (session: CardioSession) => void;
  onDeleteSession: (id: string) => void;
  onAddPedometer: (entry: PedometerEntry) => void;
  onUpdatePedometer: (entry: PedometerEntry) => void;
  onDeletePedometer: (id: string) => void;
  onDeletePedometers: (ids: string[]) => void;
}

const ACTIVITIES: CardioActivity[] = [
  'Course à pied',
  'Vélo',
  'Tapis incliné',
  'Rameur',
  'Elliptique',
  'Marche rapide',
  'HIIT',
  'Corde à sauter',
  'Tapis roulant',
  'Tapis incurvé (manuel)',
  'Vélo semi-allongé',
  'Vélo de spinning',
  'Air Bike',
  'Vélo allongé (bas)',
  'Rameur magnétique / à eau',
  'SkiErg',
  'Escalier cardio',
  'Stepper guidé',
  'Grimpeur vertical',
  'Arc Trainer',
  'Montée d’escaliers',
  'Marche',
  'Vélo extérieur',
  'Natation',
  'Boxe',
  'Step aérobic',
  'Cordes ondulatoires',
];

const ACTIVITY_ICONS: Partial<Record<CardioActivity, string>> = {
  'Course à pied': '/assets/cardio/course-marche-rapide.svg',
  'Marche rapide': '/assets/cardio/course-marche-rapide.svg',
  'Corde à sauter': '/assets/cardio/corde-a-sauter.png',
  'Vélo': '/assets/cardio/velo-stationnaire-droit.png',
  'Tapis incliné': '/assets/cardio/tapis-roulant-incline.png',
  'Rameur': '/assets/cardio/rameur-air.png',
  'Elliptique': '/assets/cardio/elliptique-classique.png',
  'Tapis roulant': '/assets/cardio/tapis-roulant-classique.png',
  'Tapis incurvé (manuel)': '/assets/cardio/tapis-incurve-manuel.png',
  'Vélo semi-allongé': '/assets/cardio/velo-semi-allonge.png',
  'Vélo de spinning': '/assets/cardio/velo-spinning.png',
  'Air Bike': '/assets/cardio/air-bike.png',
  'Vélo allongé (bas)': '/assets/cardio/velo-allonge-bas.png',
  'Rameur magnétique / à eau': '/assets/cardio/rameur-eau-magnetique.png',
  'SkiErg': '/assets/cardio/skierg.png',
  'Escalier cardio': '/assets/cardio/escalier-cardio.png',
  'Stepper guidé': '/assets/cardio/stepper-guide.png',
  'Grimpeur vertical': '/assets/cardio/grimpeur-vertical.png',
  'Arc Trainer': '/assets/cardio/stepper-arc-trainer.png',
  'Montée d’escaliers': '/assets/cardio/montee-escaliers.png',
  'Marche': '/assets/cardio/marche.svg',
  'Vélo extérieur': '/assets/cardio/velo-exterieur.png',
  'Natation': '/assets/cardio/natation.png',
  'Boxe': '/assets/cardio/boxe.png',
  'Step aérobic': '/assets/cardio/step-aerobic.png',
  'Cordes ondulatoires': '/assets/cardio/cordes-ondulatoires.png',
};

const ENDURANCE_SOURCE_LABEL: Record<'fc' | 'met' | 'puissance' | 'vitesse' | 'resistance', string> = {
  fc: 'FC',
  met: 'MET',
  puissance: 'Puissance',
  vitesse: 'Vitesse',
  resistance: 'Résistance',
};

function formatClockTime(ts: number): string {
  return formatTimeAmPm(ts, { includeSeconds: true });
}

function formatDateWithYear(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  return d.toLocaleDateString('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function getZoneFromLabelOrNumber(zone?: 1 | 2 | 3 | 4 | 5): typeof ENDURANCE_ZONES[1] | null {
  if (!zone || !ENDURANCE_ZONES[zone]) return null;
  return ENDURANCE_ZONES[zone];
}

const COUNTDOWN_PRESETS_MIN = [5, 10, 15, 20, 30, 45, 60];

function formatInputTimeHHMM(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function resolveEndTimeEpochMs(hhmm: string): { epochMs: number; isTomorrow: boolean } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  const now = new Date();
  const target = new Date(now);
  target.setHours(h, m, 0, 0);
  let isTomorrow = false;
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
    isTomorrow = true;
  }
  return { epochMs: target.getTime(), isTomorrow };
}

export function CardioView({
  sessions,
  pedometer,
  heightCm,
  distanceUnit = 'm',
  lengthUnit = 'cm',
  latestWeightKg,
  weeklyCardioMinGoal,
  onUpdateWeeklyCardioGoal,
  onAddSession,
  onDeleteSession,
  onAddPedometer,
  onUpdatePedometer,
  onDeletePedometer,
  onDeletePedometers,
}: CardioViewProps) {
  const [cardioTab, setCardioTab] = useState<'cardio' | 'pedometer'>('cardio');
  const [cardioChartDays, setCardioChartDays] = useState<7 | 14 | 30>(14);
  const [editingGoal, setEditingGoal] = useState(false);
  const [draftGoalMin, setDraftGoalMin] = useState(String(weeklyCardioMinGoal));

  const openGoalEditor = () => {
    setDraftGoalMin(String(weeklyCardioMinGoal));
    setEditingGoal(true);
  };

  const commitGoalEdit = (value?: number) => {
    const raw = value !== undefined ? value : parseInt(draftGoalMin, 10);
    if (!Number.isFinite(raw) || raw < 10) return;
    const clamped = Math.min(1500, Math.round(raw));
    onUpdateWeeklyCardioGoal?.(clamped);
    setDraftGoalMin(String(clamped));
    setEditingGoal(false);
  };

  // Live timer state
  const [activity, setActivity] = useState<CardioActivity>('Course à pied');
  const [timerSec, setTimerSec] = useState(0);
  const [running, setRunning] = useState(false);

  // Target countdown / end-time + customizable alarm state
  const [timerTargetMode, setTimerTargetMode] = useState<'none' | 'countdown' | 'endTime'>('none');
  const [targetTotalSec, setTargetTotalSec] = useState<number | null>(null);
  const [targetEndEpochMs, setTargetEndEpochMs] = useState<number | null>(null);
  const [targetPanelOpen, setTargetPanelOpen] = useState(false);
  const [draftTargetMode, setDraftTargetMode] = useState<'countdown' | 'endTime'>('countdown');
  const [draftCountdownMin, setDraftCountdownMin] = useState('20');
  const [draftCountdownSec, setDraftCountdownSec] = useState('0');
  const [draftEndTime, setDraftEndTime] = useState(() =>
    formatInputTimeHHMM(new Date(Date.now() + 30 * 60_000))
  );
  const [alarmPrefs, setAlarmPrefs] = useState<CardioAlarmPrefs>(() => loadAlarmPrefs());
  const [alarmRinging, setAlarmRinging] = useState(false);
  const [alarmFiredKey, setAlarmFiredKey] = useState<string | null>(null);
  const [alarmError, setAlarmError] = useState<string | null>(null);
  const alarmFileInputRef = useRef<HTMLInputElement>(null);
  const cardioVolumeTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (cardioVolumeTimerRef.current !== null) {
        window.clearTimeout(cardioVolumeTimerRef.current);
      }
    };
  }, []);

  // Live wall-clock date/time for real-time display
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [sessionDateIso, setSessionDateIso] = useState(() => new Date().toISOString());

  // Form state
  const [mode, setMode] = useState<'timer' | 'manual'>('timer');
  const [manualMin, setManualMin] = useState('30');
  const [distanceKm, setDistanceKm] = useState('');
  const [calories, setCalories] = useState('');
  const [avgHr, setAvgHr] = useState('');
  const [inclinePct, setInclinePct] = useState('');
  const [manualEndurance, setManualEndurance] = useState<EnduranceZoneNumber | ''>('');
  const [notes, setNotes] = useState('');
  const [formMsg, setFormMsg] = useState<string | null>(null);

  // Persistent multi-device Bluetooth manager state (stays alive across tabs)
  const [btSnap, setBtSnap] = useState<CardioManagerSnapshot>(() =>
    cardioDeviceManager.getSnapshot()
  );
  const [blePickerOpen, setBlePickerOpen] = useState(false);

  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const lastHandledAutoSaveAtRef = useRef<number | null>(null);

  const liveMachine = btSnap.mergedLive;
  const activeDevices = btSnap.activeDevices;
  const savedDevices = btSnap.savedDevices;
  const isBtConnected = activeDevices.length > 0;
  const isBtLive = activeDevices.some((d) => d.state === 'reading');
  const isBtReconnecting =
    activeDevices.length > 0 &&
    activeDevices.every((d) => d.state === 'reconnecting');
  const machineSessionActive = btSnap.sessionState === 'active';
  const machineSessionPaused = btSnap.sessionState === 'paused';
  const machineSessionStopped = btSnap.sessionState === 'stopped';
  const isMachineSessionDriven =
    machineSessionActive || machineSessionPaused || (machineSessionStopped && btSnap.sessionElapsedSec > 0);

  // Legacy btStatus adapter for existing layout checks
  const btStatus: CardioBluetoothStatus = {
    supported: btSnap.supported,
    blockedByPolicy: btSnap.blockedByPolicy,
    state: btSnap.scanning
      ? 'scanning'
      : isBtLive
      ? 'reading'
      : isBtReconnecting
      ? 'reconnecting'
      : isBtConnected
      ? 'connected'
      : btSnap.lastError
      ? 'error'
      : 'idle',
    deviceName: liveMachine?.deviceName || activeDevices[0]?.name,
    machineLabel: liveMachine?.machineLabel || activeDevices[0]?.machineLabel,
    lastSyncAt: activeDevices
      .map((d) => d.lastSyncAt || 0)
      .reduce((max, t) => Math.max(max, t), 0) || undefined,
    message: btSnap.lastError || btSnap.statusMessage || undefined,
  };

  // Subscribe to persistent multi-device manager & trigger immediate saved-device check
  useEffect(() => {
    const unsubscribe = cardioDeviceManager.subscribe((next) => {
      setBtSnap(next);
    });
    void cardioDeviceManager.tryAutoConnectSaved();
    return unsubscribe;
  }, []);

  // Sync merged live / peak machine metrics into form fields (timer is driven directly by cardioDeviceManager)
  useEffect(() => {
    if (btSnap.sessionSaved) return;

    if (btSnap.sessionActivity) {
      setActivity(btSnap.sessionActivity);
    } else if (liveMachine) {
      setActivity(liveMachine.suggestedActivity);
    }

    const effectiveDist = btSnap.sessionPeakDistanceKm ?? liveMachine?.distanceKm;
    if (effectiveDist !== undefined && effectiveDist > 0) {
      setDistanceKm(String(effectiveDist));
    }
    const effectiveCal = btSnap.sessionPeakCalories ?? liveMachine?.calories;
    if (effectiveCal !== undefined && effectiveCal > 0) {
      setCalories(String(Math.round(effectiveCal)));
    }
    const effectiveIncline = btSnap.sessionInclinePct ?? liveMachine?.inclinePct;
    if (effectiveIncline !== undefined && effectiveIncline !== null) {
      setInclinePct(String(effectiveIncline));
    }
    if (btSnap.avgHr !== null) {
      setAvgHr(String(btSnap.avgHr));
    }
    if (isMachineSessionDriven) {
      setRunning(false);
      setTimerSec(btSnap.sessionElapsedSec);
    }
  }, [
    liveMachine,
    btSnap.sessionSaved,
    btSnap.sessionActivity,
    btSnap.sessionPeakDistanceKm,
    btSnap.sessionPeakCalories,
    btSnap.sessionInclinePct,
    btSnap.avgHr,
    btSnap.sessionElapsedSec,
    isMachineSessionDriven,
  ]);

  // Clear form fields automatically after a machine-triggered auto-save completes
  useEffect(() => {
    if (
      btSnap.lastAutoSavedAt &&
      btSnap.lastAutoSavedAt !== lastHandledAutoSaveAtRef.current
    ) {
      lastHandledAutoSaveAtRef.current = btSnap.lastAutoSavedAt;
      setRunning(false);
      setTimerSec(0);
      setDistanceKm('');
      setCalories('');
      setAvgHr('');
      setInclinePct('');
      setManualEndurance('');
      setNotes('');
      setSessionDateIso(new Date().toISOString());
    }
  }, [btSnap.lastAutoSavedAt]);

  // Keep real-time clock ticking while on Cardio tab (1s while connected/active/end-time set, 30s otherwise)
  useEffect(() => {
    const interval =
      isBtConnected || running || machineSessionActive || timerTargetMode === 'endTime'
        ? 1000
        : 30000;
    const t = window.setInterval(() => setNowTs(Date.now()), interval);
    return () => window.clearInterval(t);
  }, [isBtConnected, running, machineSessionActive, timerTargetMode]);

  // Persist alarm preferences & stop any ringing loop on unmount
  useEffect(() => {
    saveAlarmPrefs(alarmPrefs);
  }, [alarmPrefs]);

  useEffect(() => {
    return () => {
      stopAlarmLoop();
    };
  }, []);

  // Screen Wake Lock so the phone/tablet stays synced without sleeping mid-workout
  useEffect(() => {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    let cancelled = false;

    const acquireWakeLock = async () => {
      if (!isBtConnected || !nav.wakeLock || wakeLockRef.current) return;
      try {
        const lock = await nav.wakeLock.request('screen');
        if (cancelled) {
          await lock.release().catch(() => undefined);
          return;
        }
        wakeLockRef.current = lock;
      } catch {
        // Wake Lock may be declined on low battery or unsupported browser
      }
    };

    const releaseWakeLock = () => {
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => undefined);
        wakeLockRef.current = null;
      }
    };

    if (isBtConnected) {
      void acquireWakeLock();
    } else {
      releaseWakeLock();
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && isBtConnected) {
        void acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      releaseWakeLock();
    };
  }, [isBtConnected]);

  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setTimerSec((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [running]);

  useEffect(() => {
    if (btSnap.hasReceivedReading && btSnap.sessionDateIso) {
      setSessionDateIso(btSnap.sessionDateIso);
    }
  }, [btSnap.hasReceivedReading, btSnap.sessionDateIso]);

  const resetSampleAccumulators = () => {
    cardioDeviceManager.resetSessionMetrics();
  };

  const handleSelectNativeMachine = async (device: DiscoveredBleDevice) => {
    setBlePickerOpen(false);
    await cardioDeviceManager.connectNativeDevice(device);
  };

  const handleConnectMachine = async () => {
    if (isNativeBluetoothPlatform()) {
      setBlePickerOpen(true);
      return;
    }
    await cardioDeviceManager.connectNewWebDevice();
  };

  const handleDisconnectAll = () => {
    cardioDeviceManager.disconnectAll();
    setRunning(false);
    resetSampleAccumulators();
  };

  const handleConnectSaved = async (saved: SavedCardioDevice) => {
    await cardioDeviceManager.connectSavedDevice(saved);
  };

  const disconnectedSavedDevices = useMemo(() => {
    const activeIds = new Set(activeDevices.map((d) => d.id));
    return savedDevices.filter((s) => !activeIds.has(s.id));
  }, [activeDevices, savedDevices]);

  const liveEndurance = useMemo(() => {
    if (!liveMachine) return null;
    return computeEnduranceZone({
      heartRateBpm: liveMachine.heartRateBpm,
      met: liveMachine.met,
      powerWatts: liveMachine.powerWatts,
      speedKmh: liveMachine.speedKmh,
      inclinePct: liveMachine.inclinePct,
      resistanceLevel: liveMachine.resistanceLevel,
      machineKind: liveMachine.machineKind,
    });
  }, [liveMachine]);

  const effectiveEndurance = manualEndurance
    ? { ...ENDURANCE_ZONES[manualEndurance], source: 'fc' as const }
    : liveEndurance;


  const toLocalYmd = (d: Date): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;

  const realCardioSessions = useMemo(
    () => sessions.filter((s) => !isPedometerCardioSession(s)),
    [sessions]
  );

  const [livePedo, setLivePedo] = useState<LivePedometerSnapshot>(() =>
    getLivePedometerSnapshot()
  );

  useEffect(() => {
    return subscribeLivePedometer(setLivePedo);
  }, []);

  const livePedoMetrics = useMemo(
    () =>
      estimatePedometerMetrics(
        livePedo.steps,
        heightCm,
        latestWeightKg,
        livePedo.customStrideM
      ),
    [livePedo.steps, heightCm, latestWeightKg, livePedo.customStrideM]
  );

  const livePedoMin = useMemo(
    () => (livePedo.elapsedSec > 0 ? Math.max(1, Math.round(livePedo.elapsedSec / 60)) : 0),
    [livePedo.elapsedSec]
  );

  const weeklyStats = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - 6);
    const cutoffTs = start.getTime();
    const cutoffYmd = toLocalYmd(start);

    const recentCardio = realCardioSessions.filter((s) => new Date(s.date).getTime() >= cutoffTs);
    const recentPedo = pedometer.filter((p) => p.date >= cutoffYmd);
    const hasLivePedo = livePedo.steps > 0;

    const cardioMin = Math.round(recentCardio.reduce((acc, s) => acc + s.durationSec, 0) / 60);
    const pedoMin = recentPedo.reduce((acc, p) => acc + p.durationMin, 0) + (hasLivePedo ? livePedoMin : 0);
    const cardioDist = recentCardio.reduce((acc, s) => acc + (s.distanceKm || 0), 0);
    const pedoDist = recentPedo.reduce((acc, p) => acc + p.distanceKm, 0) + (hasLivePedo ? livePedoMetrics.distanceKm : 0);
    const cardioCal = recentCardio.reduce((acc, s) => acc + (s.calories || 0), 0);
    const pedoCal = recentPedo.reduce((acc, p) => acc + p.calories, 0) + (hasLivePedo ? livePedoMetrics.calories : 0);
    const pedoSteps = recentPedo.reduce((acc, p) => acc + p.steps, 0) + (hasLivePedo ? livePedo.steps : 0);

    return {
      count: recentCardio.length,
      pedoCount: recentPedo.length,
      totalMin: cardioMin + pedoMin,
      pedoMin,
      totalDist: Number((cardioDist + pedoDist).toFixed(2)),
      pedoDist: Number(pedoDist.toFixed(2)),
      totalCal: cardioCal + pedoCal,
      pedoCal,
      pedoSteps,
    };
  }, [realCardioSessions, pedometer, livePedo.steps, livePedoMin, livePedoMetrics.distanceKm, livePedoMetrics.calories]);

  const dailyTotals = useMemo(() => {
    const todayYmd = toLocalYmd(new Date());
    const todayCardio = realCardioSessions.filter((s) => toLocalYmd(new Date(s.date)) === todayYmd);
    const todayPedo = pedometer.filter((p) => p.date === todayYmd);
    const hasLivePedo = livePedo.steps > 0;

    const totalMin =
      Math.round(todayCardio.reduce((acc, s) => acc + s.durationSec, 0) / 60) +
      todayPedo.reduce((acc, p) => acc + p.durationMin, 0) +
      (hasLivePedo ? livePedoMin : 0);
    const totalDist = Number(
      (
        todayCardio.reduce((acc, s) => acc + (s.distanceKm || 0), 0) +
        todayPedo.reduce((acc, p) => acc + p.distanceKm, 0) +
        (hasLivePedo ? livePedoMetrics.distanceKm : 0)
      ).toFixed(2)
    );
    const totalCal =
      todayCardio.reduce((acc, s) => acc + (s.calories || 0), 0) +
      todayPedo.reduce((acc, p) => acc + p.calories, 0) +
      (hasLivePedo ? livePedoMetrics.calories : 0);
    const totalSteps =
      todayPedo.reduce((acc, p) => acc + p.steps, 0) + (hasLivePedo ? livePedo.steps : 0);

    return {
      todayYmd,
      totalMin,
      totalDist,
      totalCal,
      totalSteps,
      hasData: todayCardio.length > 0 || todayPedo.length > 0 || hasLivePedo,
    };
  }, [realCardioSessions, pedometer, livePedo.steps, livePedoMin, livePedoMetrics.distanceKm, livePedoMetrics.calories]);

  const chartData = useMemo(() => {
    const days: Array<{ label: string; fullDate: string; key: string; minutes: number }> = [];
    for (let i = cardioChartDays - 1; i >= 0; i--) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const key = toLocalYmd(d);
      const label =
        cardioChartDays === 7
          ? d.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '')
          : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }).replace('.', '');
      days.push({
        label,
        fullDate: d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }),
        key,
        minutes: 0,
      });
    }
    const map = new Map(days.map((d) => [d.key, d]));
    for (const s of realCardioSessions) {
      const key = toLocalYmd(new Date(s.date));
      const bucket = map.get(key);
      if (bucket) bucket.minutes += Math.round(s.durationSec / 60);
    }
    for (const p of pedometer) {
      const bucket = map.get(p.date);
      if (bucket) bucket.minutes += p.durationMin;
    }
    if (livePedo.steps > 0 && livePedoMin > 0) {
      const todayBucket = map.get(toLocalYmd(new Date()));
      if (todayBucket) todayBucket.minutes += livePedoMin;
    }
    return days;
  }, [realCardioSessions, pedometer, livePedo.steps, livePedoMin, cardioChartDays]);

  const cardioChartAvg = useMemo(() => {
    const active = chartData.filter((d) => d.minutes > 0);
    if (active.length === 0) return null;
    const sum = active.reduce((acc, d) => acc + d.minutes, 0);
    return Math.round(sum / active.length);
  }, [chartData]);

  const saveCurrentSession = (fromLivePanel = false) => {
    const durationSec =
      fromLivePanel || mode === 'timer'
        ? (isMachineSessionDriven ? btSnap.sessionElapsedSec : timerSec) ||
          liveMachine?.elapsedSec ||
          0
        : Math.round((parseFloat(manualMin) || 0) * 60);

    if (durationSec < 30) {
      setFormMsg('Indiquez une durée d’au moins 1 minute (ou démarrez votre séance).');
      return;
    }

    const dist = distanceKm
      ? parseFloat(distanceKm.replace(',', '.'))
      : btSnap.sessionPeakDistanceKm ?? liveMachine?.distanceKm;
    const cal = calories
      ? parseInt(calories, 10)
      : btSnap.sessionPeakCalories ?? liveMachine?.calories;
    const hr = avgHr
      ? parseInt(avgHr, 10)
      : btSnap.avgHr ?? liveMachine?.heartRateBpm;
    const inc = inclinePct
      ? parseFloat(inclinePct.replace(',', '.'))
      : btSnap.sessionInclinePct ?? liveMachine?.inclinePct;

    const chosenEndurance = effectiveEndurance;

    onAddSession({
      id: generateId('cardio'),
      activity:
        fromLivePanel && (btSnap.sessionActivity || liveMachine?.suggestedActivity)
          ? btSnap.sessionActivity || liveMachine!.suggestedActivity
          : activity,
      date: liveMachine || isMachineSessionDriven ? sessionDateIso : new Date().toISOString(),
      durationSec,
      distanceKm: dist !== undefined && Number.isFinite(dist) && dist > 0 ? dist : undefined,
      calories: cal !== undefined && Number.isFinite(cal) && cal > 0 ? Math.round(cal) : undefined,
      avgHeartRate: hr !== undefined && Number.isFinite(hr) && hr > 0 ? hr : undefined,
      inclinePct: inc !== undefined && inc !== null && Number.isFinite(inc) ? inc : undefined,
      enduranceZone: chosenEndurance?.zone,
      enduranceLabel: chosenEndurance?.label,
      resistanceLevel: btSnap.sessionResistanceLevel ?? liveMachine?.resistanceLevel,
      avgSpeedKmh: btSnap.avgSpeedKmh ?? liveMachine?.speedKmh,
      avgPowerWatts: btSnap.avgPowerWatts ?? liveMachine?.powerWatts,
      avgCadenceRpm: btSnap.avgCadenceRpm ?? liveMachine?.cadenceRpm,
      machineName:
        btSnap.sessionMachineName ||
        liveMachine?.deviceName ||
        (isBtConnected ? btStatus.deviceName : undefined),
      notes: notes.trim() || undefined,
    });

    setRunning(false);
    setTimerSec(0);
    stopAlarmLoop();
    setAlarmRinging(false);
    setAlarmFiredKey(null);
    setDistanceKm('');
    setCalories('');
    setAvgHr('');
    setInclinePct('');
    setManualEndurance('');
    setNotes('');
    setSessionDateIso(new Date().toISOString());
    cardioDeviceManager.markSessionSaved(true);
    setFormMsg('Séance cardio enregistrée.');
    window.setTimeout(() => setFormMsg(null), 2500);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    saveCurrentSession(false);
  };

  const displayDurationSec = isMachineSessionDriven
    ? btSnap.sessionElapsedSec
    : timerSec || liveMachine?.elapsedSec || 0;

  // Derived countdown / end-time target state
  const activeTargetKey =
    timerTargetMode === 'countdown' && targetTotalSec !== null
      ? `countdown:${targetTotalSec}`
      : timerTargetMode === 'endTime' && targetEndEpochMs !== null
      ? `endTime:${targetEndEpochMs}`
      : null;

  const remainingSec = useMemo(() => {
    if (timerTargetMode === 'countdown' && targetTotalSec !== null) {
      return Math.max(0, targetTotalSec - displayDurationSec);
    }
    if (timerTargetMode === 'endTime' && targetEndEpochMs !== null) {
      return Math.max(0, Math.ceil((targetEndEpochMs - nowTs) / 1000));
    }
    return null;
  }, [timerTargetMode, targetTotalSec, targetEndEpochMs, displayDurationSec, nowTs]);

  const targetProgressPct = useMemo(() => {
    if (timerTargetMode === 'countdown' && targetTotalSec && targetTotalSec > 0 && remainingSec !== null) {
      return Math.min(100, Math.max(0, ((targetTotalSec - remainingSec) / targetTotalSec) * 100));
    }
    if (timerTargetMode === 'endTime' && targetEndEpochMs !== null && remainingSec !== null) {
      const totalApprox = Math.max(1, displayDurationSec + remainingSec);
      return Math.min(100, Math.max(0, (displayDurationSec / totalApprox) * 100));
    }
    return 0;
  }, [timerTargetMode, targetTotalSec, targetEndEpochMs, remainingSec, displayDurationSec]);

  const targetClockLabel = useMemo(() => {
    if (timerTargetMode === 'endTime' && targetEndEpochMs !== null) {
      return formatTimeAmPm(targetEndEpochMs);
    }
    if (timerTargetMode === 'countdown' && remainingSec !== null && (running || machineSessionActive)) {
      return formatTimeAmPm(nowTs + remainingSec * 1000);
    }
    return null;
  }, [timerTargetMode, targetEndEpochMs, remainingSec, running, machineSessionActive, nowTs]);

  // Trigger alarm once per active target when remainingSec hits 0
  useEffect(() => {
    if (!activeTargetKey || remainingSec !== 0 || alarmFiredKey === activeTargetKey) return;
    setAlarmFiredKey(activeTargetKey);
    setAlarmRinging(true);
    if (alarmPrefs.autoStopOnEnd && !isMachineSessionDriven && running) {
      setRunning(false);
    }
    void startAlarmLoop(alarmPrefs);
    fireAlarmNotification(
      'Kinetik — Temps écoulé !',
      `Votre objectif cardio (${activity}) est atteint.`
    );
  }, [activeTargetKey, remainingSec, alarmFiredKey, alarmPrefs, isMachineSessionDriven, running, activity]);

  const handleOpenTargetPanel = () => {
    unlockAlarmAudio();
    if (!targetPanelOpen) {
      if (timerTargetMode === 'endTime' && targetEndEpochMs !== null) {
        setDraftTargetMode('endTime');
        setDraftEndTime(formatInputTimeHHMM(new Date(targetEndEpochMs)));
      } else if (timerTargetMode === 'countdown' && targetTotalSec !== null) {
        setDraftTargetMode('countdown');
        const rem = Math.max(0, targetTotalSec - displayDurationSec);
        setDraftCountdownMin(String(Math.floor(rem / 60)));
        setDraftCountdownSec(String(rem % 60));
      } else {
        setDraftEndTime(formatInputTimeHHMM(new Date(Date.now() + 30 * 60_000)));
      }
      setAlarmError(null);
    }
    setTargetPanelOpen((v) => !v);
  };

  const handleApplyTarget = () => {
    unlockAlarmAudio();
    setAlarmError(null);
    stopAlarmLoop();
    setAlarmRinging(false);
    setAlarmFiredKey(null);

    if (draftTargetMode === 'countdown') {
      const mins = Math.max(0, parseInt(draftCountdownMin, 10) || 0);
      const secs = Math.max(0, Math.min(59, parseInt(draftCountdownSec, 10) || 0));
      const deltaSec = mins * 60 + secs;
      if (deltaSec < 5) {
        setAlarmError('Entrez une durée d’au moins 5 secondes.');
        return;
      }
      setTimerTargetMode('countdown');
      // Always count down `deltaSec` from the current elapsed time so it works before OR during a workout
      setTargetTotalSec(displayDurationSec + deltaSec);
      setTargetEndEpochMs(null);
      setTargetPanelOpen(false);
      return;
    }

    const resolved = resolveEndTimeEpochMs(draftEndTime);
    if (!resolved) {
      setAlarmError('Choisissez une heure de fin valide (ex. 19:30).');
      return;
    }
    setTimerTargetMode('endTime');
    setTargetEndEpochMs(resolved.epochMs);
    setTargetTotalSec(null);
    setNowTs(Date.now());
    setTargetPanelOpen(false);
  };

  const handleClearTarget = () => {
    stopAlarmLoop();
    setAlarmRinging(false);
    setAlarmFiredKey(null);
    setTimerTargetMode('none');
    setTargetTotalSec(null);
    setTargetEndEpochMs(null);
    setAlarmError(null);
  };

  const handleSnooze5Min = () => {
    unlockAlarmAudio();
    stopAlarmLoop();
    setAlarmRinging(false);
    setAlarmFiredKey(null);
    if (timerTargetMode === 'endTime') {
      setTargetEndEpochMs(Date.now() + 5 * 60_000);
      setNowTs(Date.now());
    } else {
      setTimerTargetMode('countdown');
      setTargetTotalSec(displayDurationSec + 5 * 60);
    }
  };

  const handleImportAlarmFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAlarmError(null);
    try {
      const saved = await saveCustomAlarmAudio(file);
      const next: CardioAlarmPrefs = {
        ...alarmPrefs,
        soundId: 'custom',
        customSoundName: saved.name,
      };
      setAlarmPrefs(next);
      void previewAlarmSound(next);
    } catch (err) {
      setAlarmError(err instanceof Error ? err.message : 'Impossible d’importer ce son.');
    }
  };

  const handleRemoveCustomAlarm = async () => {
    stopAlarmLoop();
    await deleteCustomAlarmAudio();
    setAlarmPrefs((prev) => ({
      ...prev,
      soundId: prev.soundId === 'custom' ? 'classic' : prev.soundId,
      customSoundName: null,
    }));
  };

  const displayDistanceKm =
    btSnap.sessionPeakDistanceKm !== null && (machineSessionActive || machineSessionPaused || machineSessionStopped)
      ? btSnap.sessionPeakDistanceKm
      : liveMachine?.distanceKm;
  const displayCalories =
    btSnap.sessionPeakCalories !== null && (machineSessionActive || machineSessionPaused || machineSessionStopped)
      ? Math.round(btSnap.sessionPeakCalories)
      : liveMachine?.calories;
  const displayMinutes = Math.floor(displayDurationSec / 60);
  const progressPct = Math.min(
    100,
    Math.round((weeklyStats.totalMin / Math.max(1, weeklyCardioMinGoal)) * 100)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#111827]">Cardio</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 bg-[#F3F4F6] rounded-xl">
            <button
              type="button"
              onClick={() => setCardioTab('cardio')}
              className={`h-8 px-3 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                cardioTab === 'cardio'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Cardio
            </button>
            <button
              type="button"
              onClick={() => setCardioTab('pedometer')}
              className={`h-8 px-3 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                cardioTab === 'pedometer'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Podomètre
            </button>
          </div>
        </div>
      </div>

      {cardioTab === 'cardio' ? (
        <>
          {/* Bluetooth Fitness Machine Multi-Device Live Sync Panel */}
          <div
            className={
              isBtConnected ||
              isBtReconnecting ||
              Boolean(btStatus.lastSyncAt) ||
              btStatus.state === 'error' ||
              btStatus.blockedByPolicy ||
              !btSnap.supported ||
              savedDevices.length > 0 ||
              activeDevices.length > 0 ||
              Boolean(liveMachine) ||
              Boolean(btSnap.lastAutoSavedSummary)
                ? 'bg-white rounded-2xl border border-[#E5E9F0] p-4 sm:p-5 space-y-4'
                : ''
            }
          >
        <div className="flex items-center justify-between gap-3 flex-wrap">
          {(isBtConnected || isBtReconnecting || btStatus.lastSyncAt || btStatus.state === 'error' || btStatus.blockedByPolicy || !btSnap.supported) && (
            <div className="min-w-0">
              {(isBtConnected || isBtReconnecting) && (
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-[#111827]">
                    {activeDevices.length > 1
                      ? `${activeDevices.length} appareils connectés`
                      : `${activeDevices[0]?.name || btStatus.deviceName || 'Cardio'}${
                          activeDevices[0]?.machineLabel ? ` (${activeDevices[0].machineLabel})` : ''
                        }`}
                  </h2>
                  {machineSessionActive && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#15803D] animate-pulse" />
                      Séance en cours
                      {btStatus.lastSyncAt ? ` · ${formatClockTime(btStatus.lastSyncAt)}` : ''}
                    </span>
                  )}
                  {machineSessionPaused && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#B45309]">
                      En pause (machine)
                    </span>
                  )}
                  {!machineSessionActive && !machineSessionPaused && isBtLive && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#F1F5F9] text-[#334155]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A]" />
                      {machineSessionStopped && btSnap.sessionSaved
                        ? 'Terminée · sauvegardée'
                        : 'Prêt · lancez la machine'}
                    </span>
                  )}
                  {isBtReconnecting && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#B45309]">
                      Reconnexion auto…
                    </span>
                  )}
                </div>
              )}
              {!btSnap.supported && (
                <p className="text-xs sm:text-sm text-[#6B7280] mt-0.5 max-w-2xl">
                  Ce navigateur ne prend pas en charge Web Bluetooth (ex. Safari/iOS). Utilisez Chrome ou Edge en HTTPS (ou l’application Android) pour la détection automatique des machines cardio ; la saisie manuelle reste disponible ici.
                </p>
              )}
              {btSnap.supported && (btStatus.state === 'error' || btStatus.blockedByPolicy) && (
                <p className="text-xs sm:text-sm text-[#6B7280] mt-0.5 max-w-2xl">
                  {btStatus.message ||
                    'Le Bluetooth est désactivé dans cette fenêtre d’aperçu. Ouvrez Kinetik directement dans Chrome ou l’application Android.'}
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            {(isBtConnected || isMachineSessionDriven) && displayDurationSec >= 30 && !btSnap.sessionSaved && (
              <button
                type="button"
                onClick={() => saveCurrentSession(true)}
                className="h-10 px-3.5 rounded-xl border border-[#111827] bg-white text-[#111827] text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer hover:bg-[#F7F8FA] transition-colors"
              >
                <Plus className="w-4 h-4" />
                Sauvegarder
              </button>
            )}
            {btStatus.blockedByPolicy ? (
              <a
                href={typeof window !== 'undefined' ? window.location.href : '/'}
                target="_blank"
                rel="noopener noreferrer"
                className="h-10 px-4 rounded-xl bg-[#111827] text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap hover:bg-[#1F2937] transition-colors"
              >
                <ExternalLink className="w-4 h-4" />
                Ouvrir dans Chrome
              </a>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void handleConnectMachine()}
                  disabled={btStatus.state === 'scanning'}
                  className="h-10 px-4 rounded-xl bg-[#111827] text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap cursor-pointer hover:bg-[#1F2937] transition-colors disabled:opacity-60"
                >
                  <Bluetooth className="w-4 h-4" />
                  {btStatus.state === 'scanning' ? 'Recherche…' : 'Rechercher'}
                </button>
                {isBtConnected && (
                  <button
                    type="button"
                    onClick={handleDisconnectAll}
                    className="h-10 px-3.5 rounded-xl border border-[#E5E9F0] text-sm font-medium text-[#DC3B2A] hover:bg-[#FEF2F2] whitespace-nowrap cursor-pointer transition-colors"
                  >
                    {activeDevices.length > 1 ? 'Tout déconnecter' : 'Déconnecter'}
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Auto-saved confirmation banner */}
        {btSnap.lastAutoSavedSummary && (
          <div className="rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" />
              <p className="text-xs sm:text-sm font-medium text-[#166534] truncate">
                Séance sauvegardée automatiquement : {btSnap.lastAutoSavedSummary}
              </p>
            </div>
            <button
              type="button"
              aria-label="Fermer la notification"
              onClick={() => cardioDeviceManager.clearLastAutoSaved()}
              className="w-6 h-6 rounded-md flex items-center justify-center text-[#166534]/70 hover:text-[#166534] hover:bg-white/60 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Saved & Simultaneously Connected Devices List */}
        {(savedDevices.length > 0 || activeDevices.length > 0) && (
          <div className="space-y-2.5 pt-3 border-t border-[#F1F4F8]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-semibold text-[#374151]">
                Appareils enregistrés ({savedDevices.length})
              </p>
              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  role="switch"
                  aria-checked={btSnap.autoConnectEnabled}
                  onClick={() =>
                    cardioDeviceManager.toggleGlobalAutoConnect(!btSnap.autoConnectEnabled)
                  }
                  className="inline-flex items-center gap-2 text-xs font-medium text-[#374151] cursor-pointer"
                >
                  <span>Détection auto</span>
                  <span
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                      btSnap.autoConnectEnabled ? 'bg-[#15803D]' : 'bg-[#D1D5DB]'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                        btSnap.autoConnectEnabled ? 'translate-x-4.5' : 'translate-x-1'
                      }`}
                    />
                  </span>
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={btSnap.autoSaveEnabled}
                  onClick={() => cardioDeviceManager.toggleAutoSave(!btSnap.autoSaveEnabled)}
                  className="inline-flex items-center gap-2 text-xs font-medium text-[#374151] cursor-pointer"
                >
                  <span>Sauvegarde auto</span>
                  <span
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                      btSnap.autoSaveEnabled ? 'bg-[#15803D]' : 'bg-[#D1D5DB]'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                        btSnap.autoSaveEnabled ? 'translate-x-4.5' : 'translate-x-1'
                      }`}
                    />
                  </span>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {activeDevices.map((dev) => {
                const savedEntry = savedDevices.find((s) => s.id === dev.id);
                const r = dev.reading;
                const miniParts: string[] = [];
                if (r?.heartRateBpm !== undefined) miniParts.push(`${r.heartRateBpm} bpm`);
                if (r?.speedKmh !== undefined) miniParts.push(`${r.speedKmh} km/h`);
                if (r?.powerWatts !== undefined) miniParts.push(`${r.powerWatts} W`);
                if (r?.cadenceRpm !== undefined) miniParts.push(`${r.cadenceRpm} rpm`);
                if (r?.distanceKm !== undefined) miniParts.push(`${r.distanceKm} km`);

                return (
                  <div
                    key={dev.id}
                    className="rounded-xl border border-[#BBF7D0] bg-[#F0FDF4]/60 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          dev.state === 'reading'
                            ? 'bg-[#15803D] animate-pulse'
                            : dev.state === 'reconnecting'
                            ? 'bg-[#D97706]'
                            : 'bg-[#16A34A]'
                        }`}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#111827] truncate">
                          {dev.name}
                        </p>
                        <p className="text-[11px] text-[#4B5563] tabular-nums truncate">
                          {dev.machineLabel}
                          {miniParts.length > 0
                            ? ` · ${miniParts.join(' · ')}`
                            : dev.state === 'reconnecting'
                            ? ' · Reconnexion…'
                            : ' · Connecté'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {savedEntry && (
                        <button
                          type="button"
                          onClick={() =>
                            cardioDeviceManager.toggleDeviceAutoConnect(
                              dev.id,
                              !savedEntry.autoConnect
                            )
                          }
                          className={`h-7 px-2.5 rounded-lg text-[11px] font-medium border cursor-pointer transition-colors ${
                            savedEntry.autoConnect
                              ? 'border-[#86EFAC] bg-white text-[#15803D]'
                              : 'border-[#E5E9F0] bg-white text-[#6B7280]'
                          }`}
                        >
                          Auto {savedEntry.autoConnect ? 'ON' : 'OFF'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => cardioDeviceManager.disconnectDevice(dev.id)}
                        className="h-7 px-2.5 rounded-lg border border-[#E5E9F0] bg-white text-[11px] font-medium text-[#DC3B2A] hover:bg-[#FEF2F2] cursor-pointer"
                      >
                        Couper
                      </button>
                      <button
                        type="button"
                        aria-label={`Oublier ${dev.name}`}
                        title="Oublier cet appareil"
                        onClick={() => cardioDeviceManager.forgetSavedDevice(dev.id)}
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-[#9CA3AF] hover:text-[#DC3B2A] hover:bg-white cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}

              {disconnectedSavedDevices.map((saved) => (
                <div
                  key={saved.id}
                  className="rounded-xl border border-[#E5E9F0] bg-[#F8FAFC] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-[#9CA3AF] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#111827] truncate">
                        {saved.name}
                      </p>
                      <p className="text-[11px] text-[#6B7280] truncate">
                        {saved.machineLabel} · Hors ligne
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        cardioDeviceManager.toggleDeviceAutoConnect(saved.id, !saved.autoConnect)
                      }
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-medium border cursor-pointer transition-colors ${
                        saved.autoConnect
                          ? 'border-[#D1D5DB] bg-white text-[#111827]'
                          : 'border-[#E5E9F0] bg-white text-[#9CA3AF]'
                      }`}
                    >
                      Auto {saved.autoConnect ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleConnectSaved(saved)}
                      className="h-7 px-2.5 rounded-lg bg-[#111827] text-white text-[11px] font-medium hover:bg-[#1F2937] cursor-pointer"
                    >
                      Connecter
                    </button>
                    <button
                      type="button"
                      aria-label={`Oublier ${saved.name}`}
                      title="Oublier cet appareil"
                      onClick={() => cardioDeviceManager.forgetSavedDevice(saved.id)}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-[#9CA3AF] hover:text-[#DC3B2A] hover:bg-[#FEF2F2] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {(isBtConnected || liveMachine || isMachineSessionDriven) && (
          <div className="space-y-3 pt-3 border-t border-[#F1F4F8]">
            {/* Primary real-time metrics requested: Minutes, Date, Calories, Distance, Type */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                <p className="text-[11px] text-[#6B7280] inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  Minutes / Durée
                </p>
                <p className="text-lg font-bold font-mono tabular-nums text-[#111827] mt-0.5 leading-tight">
                  {formatDuration(displayDurationSec)}
                </p>
                <p className="text-[11px] text-[#6B7280] tabular-nums mt-0.5">
                  {displayMinutes} min écoulée{displayMinutes > 1 ? 's' : ''}
                </p>
              </div>

              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                <p className="text-[11px] text-[#6B7280] inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" />
                  Date
                </p>
                <p className="text-sm font-semibold text-[#111827] mt-1 leading-tight capitalize">
                  {formatDateWithYear(sessionDateIso)}
                </p>
                <p className="text-[11px] text-[#6B7280] font-mono tabular-nums mt-1">
                  {formatClockTime(nowTs)}
                </p>
              </div>

              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                <p className="text-[11px] text-[#6B7280] inline-flex items-center gap-1">
                  <Flame className="w-3.5 h-3.5 text-[#DC3B2A]" />
                  Calories
                </p>
                <p className="text-lg font-bold font-mono tabular-nums text-[#111827] mt-0.5 leading-tight">
                  {displayCalories !== undefined ? `${displayCalories}` : '—'}
                  {displayCalories !== undefined && (
                    <span className="text-xs font-normal text-[#6B7280] ml-1">kcal</span>
                  )}
                </p>
                {btSnap.caloriesSource === 'estimated' && (
                  <p className="text-[11px] text-[#6B7280] mt-0.5">estimées</p>
                )}
              </div>

              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                <p className="text-[11px] text-[#6B7280]">Distance</p>
                <p className="text-lg font-bold font-mono tabular-nums text-[#111827] mt-0.5 leading-tight">
                  {displayDistanceKm !== undefined ? `${displayDistanceKm}` : '—'}
                  {displayDistanceKm !== undefined && (
                    <span className="text-xs font-normal text-[#6B7280] ml-1">km</span>
                  )}
                </p>
                {(liveMachine?.speedKmh !== undefined || btSnap.distanceSource === 'estimated') && (
                  <p className="text-[11px] text-[#6B7280] font-mono tabular-nums mt-0.5">
                    {liveMachine?.speedKmh !== undefined ? `${liveMachine.speedKmh} km/h` : ''}
                    {liveMachine?.speedKmh !== undefined && btSnap.distanceSource === 'estimated'
                      ? ' · '
                      : ''}
                    {btSnap.distanceSource === 'estimated' ? 'est.' : ''}
                  </p>
                )}
              </div>

              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3 col-span-2 sm:col-span-1">
                <p className="text-[11px] text-[#6B7280]">Type de cardio</p>
                <p className="text-sm font-semibold text-[#111827] mt-1 leading-tight truncate">
                  {btSnap.sessionActivity || liveMachine?.suggestedActivity || activity}
                </p>
                <p className="text-[11px] text-[#6B7280] mt-1 truncate">
                  {liveMachine?.machineLabel || btStatus.machineLabel || 'En attente de signal'}
                </p>
              </div>
            </div>

            {/* Endurance zone bar + secondary live metrics */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
              <div
                className="lg:col-span-7 rounded-xl border p-3.5 flex flex-col justify-between gap-2"
                style={{
                  backgroundColor: liveEndurance?.bg || '#F8FAFC',
                  borderColor: liveEndurance?.border || '#E5E9F0',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-medium text-[#6B7280] inline-flex items-center gap-1">
                      <Gauge className="w-3.5 h-3.5" />
                      Endurance en temps réel
                    </p>
                    <p
                      className="text-base font-bold mt-0.5"
                      style={{ color: liveEndurance?.color || '#111827' }}
                    >
                      {liveEndurance ? liveEndurance.label : 'En attente d’effort…'}
                    </p>
                  </div>
                  {liveEndurance && (
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-white/80 text-[#374151] border border-black/5">
                      Basé sur {ENDURANCE_SOURCE_LABEL[liveEndurance.source]}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-5 gap-1.5">
                  {([1, 2, 3, 4, 5] as EnduranceZoneNumber[]).map((z) => {
                    const meta = ENDURANCE_ZONES[z];
                    const active = liveEndurance?.zone === z;
                    return (
                      <div key={z} className="space-y-1">
                        <div
                          className={`h-2 rounded-full transition-all ${
                            active ? 'opacity-100 scale-y-125' : 'opacity-25'
                          }`}
                          style={{ backgroundColor: meta.color }}
                        />
                        <p
                          className={`text-[10px] font-medium text-center ${
                            active ? 'font-bold text-[#111827]' : 'text-[#6B7280]'
                          }`}
                        >
                          Z{z}
                        </p>
                      </div>
                    );
                  })}
                </div>

                <p className="text-xs text-[#4B5563]">
                  {liveEndurance
                    ? liveEndurance.description
                    : 'Commencez à pédaler, marcher ou ramer pour détecter automatiquement votre zone d’endurance.'}
                </p>
              </div>

              <div className="lg:col-span-5 grid grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                  <p className="text-[11px] text-[#6B7280]">Fréq. card.</p>
                  <p className="text-base font-bold font-mono tabular-nums text-[#DC3B2A] mt-0.5">
                    {liveMachine?.heartRateBpm !== undefined
                      ? `${liveMachine.heartRateBpm} bpm`
                      : '—'}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                  <p className="text-[11px] text-[#6B7280]">Puiss. / Cad.</p>
                  <p className="text-base font-bold font-mono tabular-nums text-[#111827] mt-0.5">
                    {liveMachine?.powerWatts !== undefined
                      ? `${liveMachine.powerWatts} W`
                      : liveMachine?.cadenceRpm !== undefined
                      ? `${liveMachine.cadenceRpm} rpm`
                      : '—'}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                  <p className="text-[11px] text-[#6B7280]">Résistance</p>
                  <p className="text-base font-bold font-mono tabular-nums text-[#111827] mt-0.5">
                    {liveMachine?.resistanceLevel !== undefined
                      ? `Niv. ${liveMachine.resistanceLevel}`
                      : '—'}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                  <p className="text-[11px] text-[#6B7280]">Inclinaison</p>
                  <p className="text-base font-bold font-mono tabular-nums text-[#111827] mt-0.5">
                    {liveMachine?.inclinePct !== undefined ? `${liveMachine.inclinePct} %` : '—'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Daily combined summary (Cardio + Podomètre) */}
      {dailyTotals.hasData && (
        <div className="bg-white rounded-2xl border border-[#E5E9F0] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-[#111827]">
              Total du jour (Cardio + Podomètre)
            </p>
            <p className="text-[11px] text-[#6B7280] capitalize">
              {formatDateWithYear(new Date())}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-sm font-mono tabular-nums">
            <span>
              <span className="font-bold text-[#111827]">{dailyTotals.totalMin}</span>{' '}
              <span className="text-xs font-sans text-[#6B7280]">min</span>
            </span>
            <span>
              <span className="font-bold text-[#111827]">
                {dailyTotals.totalDist.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}
              </span>{' '}
              <span className="text-xs font-sans text-[#6B7280]">km</span>
            </span>
            <span>
              <span className="font-bold text-[#DC3B2A]">{dailyTotals.totalCal}</span>{' '}
              <span className="text-xs font-sans text-[#6B7280]">kcal</span>
            </span>
            {dailyTotals.totalSteps > 0 && (
              <span>
                <span className="font-bold text-[#111827]">
                  {dailyTotals.totalSteps.toLocaleString('fr-FR')}
                </span>{' '}
                <span className="text-xs font-sans text-[#6B7280]">pas</span>
              </span>
            )}
          </div>
        </div>
      )}

      {/* KPI Strip (Cardio + Podomètre sur 7 jours) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[#6B7280]">Minutes (7 derniers jours)</span>
            {onUpdateWeeklyCardioGoal && !editingGoal && (
              <button
                type="button"
                onClick={openGoalEditor}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4B5563] hover:text-[#111827] cursor-pointer transition-colors"
                title="Modifier l’objectif cardio par semaine"
              >
                <Pencil className="w-3 h-3" />
                Objectif
              </button>
            )}
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {weeklyStats.totalMin}
            <span className="text-sm font-normal text-[#6B7280] ml-1">/ {weeklyCardioMinGoal} min</span>
          </p>
          <div className="h-1.5 w-full bg-[#F1F4F8] rounded-full mt-2.5 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                progressPct >= 100 ? 'bg-emerald-600' : 'bg-[#DC3B2A]'
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
          {!editingGoal ? (
            <div className="flex items-center justify-between gap-2 mt-1.5">
              <span className="text-[11px] text-[#6B7280] tabular-nums">
                {weeklyStats.pedoMin > 0
                  ? `dont ${weeklyStats.pedoMin} min podomètre`
                  : progressPct >= 100
                  ? 'Objectif atteint !'
                  : `${progressPct}% de l’objectif`}
              </span>
              {weeklyStats.pedoMin > 0 && (
                <span className="text-[11px] text-[#6B7280] tabular-nums">{progressPct}%</span>
              )}
            </div>
          ) : (
            <div className="mt-3 pt-2.5 border-t border-[#E5E9F0] space-y-2">
              <div className="flex flex-wrap gap-1">
                {[60, 90, 120, 150, 180, 240].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => commitGoalEdit(preset)}
                    className={`h-6 px-2 rounded-md text-[11px] font-medium border cursor-pointer tabular-nums transition-colors ${
                      weeklyCardioMinGoal === preset
                        ? 'border-[#111827] bg-[#111827] text-white'
                        : 'border-[#E5E9F0] bg-[#F7F8FA] text-[#4B5563] hover:text-[#111827]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min="10"
                  max="1500"
                  value={draftGoalMin}
                  onChange={(e) => setDraftGoalMin(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitGoalEdit();
                    } else if (e.key === 'Escape') {
                      setEditingGoal(false);
                    }
                  }}
                  aria-label="Objectif cardio en minutes par semaine"
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-[#E5E9F0] font-mono tabular-nums text-xs focus:outline-none focus:border-[#111827]"
                />
                <button
                  type="button"
                  onClick={() => commitGoalEdit()}
                  className="h-8 px-2.5 rounded-lg bg-[#111827] text-white text-[11px] font-medium hover:bg-[#1F2937] cursor-pointer shrink-0"
                >
                  OK
                </button>
                <button
                  type="button"
                  onClick={() => setEditingGoal(false)}
                  aria-label="Annuler la modification de l’objectif"
                  className="h-8 w-8 rounded-lg border border-[#E5E9F0] text-[#6B7280] hover:text-[#111827] flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <span className="text-xs text-[#6B7280]">Distance (7j)</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {weeklyStats.totalDist.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}
            <span className="text-sm font-normal text-[#6B7280] ml-1">km</span>
          </p>
          {weeklyStats.pedoDist > 0 && (
            <p className="text-[11px] text-[#6B7280] mt-1.5 tabular-nums">
              dont {weeklyStats.pedoDist.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km podomètre
            </p>
          )}
        </div>
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <span className="text-xs text-[#6B7280]">Séances (7j)</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {weeklyStats.count}
          </p>
          {weeklyStats.pedoCount > 0 && (
            <p className="text-[11px] text-[#6B7280] mt-1.5 tabular-nums">
              + {weeklyStats.pedoCount} podomètre ({weeklyStats.pedoSteps.toLocaleString('fr-FR')} pas)
            </p>
          )}
        </div>
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <span className="text-xs text-[#6B7280]">Calories estimées (7j)</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {weeklyStats.totalCal}
            <span className="text-sm font-normal text-[#6B7280] ml-1">kcal</span>
          </p>
          {weeklyStats.pedoCal > 0 && (
            <p className="text-[11px] text-[#6B7280] mt-1.5 tabular-nums">
              dont {weeklyStats.pedoCal} kcal podomètre
            </p>
          )}
        </div>
      </div>

      {/* Main 2-column split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Logger */}
        <form
          onSubmit={handleSave}
          className="lg:col-span-5 bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#111827]">Nouvelle séance cardio</h2>
            <div className="flex items-center gap-1 p-1 bg-[#F3F4F6] rounded-lg">
              <button
                type="button"
                onClick={() => setMode('timer')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                  mode === 'timer' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6B7280]'
                }`}
              >
                Chrono
              </button>
              <button
                type="button"
                onClick={() => setMode('manual')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                  mode === 'manual' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6B7280]'
                }`}
              >
                Manuel
              </button>
            </div>
          </div>

          {/* Activity selector */}
          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1.5">Type de cardio</label>
            <div className="grid grid-cols-2 gap-1.5 max-h-64 overflow-y-auto pr-0.5">
              {ACTIVITIES.map((act) => {
                const icon = ACTIVITY_ICONS[act];
                const isSelected = activity === act;
                return (
                  <button
                    key={act}
                    type="button"
                    title={act}
                    onClick={() => setActivity(act)}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-left border transition-colors cursor-pointer min-w-0 ${
                      isSelected
                        ? 'border-[#111827] bg-[#111827] text-white'
                        : 'border-[#E5E9F0] bg-white text-[#4B5563] hover:text-[#111827]'
                    }`}
                  >
                    {icon && (
                      <img
                        src={icon}
                        alt=""
                        aria-hidden="true"
                        className={`w-5 h-5 object-contain shrink-0 ${
                          isSelected ? 'brightness-0 invert' : 'opacity-80'
                        }`}
                      />
                    )}
                    <span className="truncate">{act}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Stopwatch OR Manual minutes */}
          {mode === 'timer' ? (
            <div className="space-y-3">
              <div
                className={`py-5 px-4 rounded-2xl text-center space-y-3 transition-colors border ${
                  alarmRinging
                    ? 'bg-[#DC3B2A]/8 border-[#DC3B2A]'
                    : 'bg-[#F7F8FA] border-transparent'
                }`}
              >
                {alarmRinging && (
                  <div className="flex flex-wrap items-center justify-center gap-2 px-3 py-2 rounded-xl bg-[#DC3B2A] text-white">
                    <Bell className="w-4 h-4 animate-bounce shrink-0" />
                    <span className="text-xs font-semibold">Temps écoulé !</span>
                    <button
                      type="button"
                      onClick={() => {
                        stopAlarmLoop();
                        setAlarmRinging(false);
                      }}
                      className="h-7 px-2.5 rounded-lg bg-white text-[#DC3B2A] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-white/90"
                    >
                      <BellOff className="w-3.5 h-3.5" />
                      Arrêter l’alarme
                    </button>
                    <button
                      type="button"
                      onClick={handleSnooze5Min}
                      className="h-7 px-2.5 rounded-lg bg-white/20 text-white text-xs font-medium cursor-pointer hover:bg-white/30"
                    >
                      +5 min
                    </button>
                  </div>
                )}

                <div className="space-y-1">
                  <p
                    className={`text-4xl font-bold font-mono tabular-nums ${
                      remainingSec !== null && remainingSec <= 300 && remainingSec > 0
                        ? 'text-[#DC3B2A]'
                        : alarmRinging
                        ? 'text-[#DC3B2A]'
                        : 'text-[#111827]'
                    }`}
                  >
                    {remainingSec !== null
                      ? formatDuration(remainingSec)
                      : formatDuration(displayDurationSec)}
                  </p>

                  {timerTargetMode !== 'none' && remainingSec !== null && (
                    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-[#4B5563] tabular-nums">
                      <span>Écoulé : {formatDuration(displayDurationSec)}</span>
                      {targetClockLabel && <span>Fin prévue : {targetClockLabel}</span>}
                      <button
                        type="button"
                        onClick={handleClearTarget}
                        className="text-[#DC3B2A] hover:underline font-medium cursor-pointer"
                      >
                        Retirer
                      </button>
                    </div>
                  )}
                </div>

                {timerTargetMode !== 'none' && remainingSec !== null && (
                  <div className="h-1.5 w-full max-w-xs mx-auto rounded-full bg-[#E5E9F0] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        alarmRinging || remainingSec <= 300 ? 'bg-[#DC3B2A]' : 'bg-[#111827]'
                      }`}
                      style={{ width: `${targetProgressPct}%` }}
                    />
                  </div>
                )}

                {isMachineSessionDriven ? (
                  <p className="text-xs font-medium text-[#4B5563]">
                    {machineSessionActive
                      ? 'Synchronisé en direct avec la machine'
                      : machineSessionPaused
                      ? 'En pause sur la machine — reprenez ou arrêtez'
                      : btSnap.sessionSaved
                      ? 'Séance terminée et sauvegardée automatiquement'
                      : 'Séance arrêtée sur la machine'}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      unlockAlarmAudio();
                      stopAlarmLoop();
                      setAlarmRinging(false);
                      if (machineSessionStopped) {
                        resetSampleAccumulators();
                      }
                      setRunning((r) => !r);
                    }}
                    disabled={machineSessionActive || machineSessionPaused}
                    className={`h-11 px-5 rounded-xl text-sm font-medium inline-flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                      running || machineSessionActive
                        ? 'bg-[#DC3B2A] text-white hover:bg-[#C23222]'
                        : 'bg-[#111827] text-white hover:bg-[#1F2937]'
                    }`}
                  >
                    {running || machineSessionActive ? (
                      <Pause className="w-4 h-4" />
                    ) : (
                      <Play className="w-4 h-4" />
                    )}
                    {machineSessionActive
                      ? 'Pilote : machine'
                      : running
                      ? 'Pause'
                      : displayDurationSec > 0
                      ? 'Reprendre'
                      : 'Démarrer'}
                  </button>

                  <button
                    type="button"
                    onClick={handleOpenTargetPanel}
                    className={`h-11 px-3.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border cursor-pointer transition-colors ${
                      timerTargetMode !== 'none' || targetPanelOpen
                        ? 'border-[#111827] bg-[#111827] text-white'
                        : 'border-[#E5E9F0] bg-white text-[#374151] hover:text-[#111827]'
                    }`}
                    title="Configurer un compte à rebours ou une heure de fin avec alarme"
                  >
                    <AlarmClock className="w-4 h-4 shrink-0" />
                    <span className="whitespace-nowrap">
                      {timerTargetMode === 'endTime' && targetClockLabel
                        ? `Fin ${targetClockLabel}`
                        : timerTargetMode === 'countdown' && remainingSec !== null
                        ? `Reste ${formatDuration(remainingSec)}`
                        : 'Fin / Minuterie'}
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-label="Réinitialiser le chronomètre"
                    onClick={() => {
                      stopAlarmLoop();
                      setAlarmRinging(false);
                      setAlarmFiredKey(null);
                      setRunning(false);
                      setTimerSec(0);
                      if (timerTargetMode === 'countdown') {
                        const mins = Math.max(0, parseInt(draftCountdownMin, 10) || 0);
                        const secs = Math.max(0, Math.min(59, parseInt(draftCountdownSec, 10) || 0));
                        const preset = mins * 60 + secs;
                        setTargetTotalSec(preset >= 5 ? preset : targetTotalSec);
                      }
                      resetSampleAccumulators();
                    }}
                    className="h-11 w-11 rounded-xl border border-[#E5E9F0] bg-white text-[#4B5563] hover:text-[#111827] flex items-center justify-center cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Inline Countdown / End-Time & Alarm Settings Panel */}
              {targetPanelOpen && (
                <div className="rounded-2xl border border-[#E5E9F0] bg-white p-4 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AlarmClock className="w-4 h-4 text-[#111827]" />
                      <h3 className="text-sm font-semibold text-[#111827]">
                        Minuterie, heure de fin & alarme
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTargetPanelOpen(false)}
                      aria-label="Fermer les réglages de minuterie"
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Mode selector */}
                  <div className="grid grid-cols-2 gap-1 p-1 bg-[#F3F4F6] rounded-xl">
                    <button
                      type="button"
                      onClick={() => {
                        setDraftTargetMode('countdown');
                        setAlarmError(null);
                      }}
                      className={`h-9 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                        draftTargetMode === 'countdown'
                          ? 'bg-white text-[#111827] shadow-xs'
                          : 'text-[#6B7280]'
                      }`}
                    >
                      Compte à rebours
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftTargetMode('endTime');
                        setAlarmError(null);
                      }}
                      className={`h-9 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                        draftTargetMode === 'endTime'
                          ? 'bg-white text-[#111827] shadow-xs'
                          : 'text-[#6B7280]'
                      }`}
                    >
                      Heure de fin
                    </button>
                  </div>

                  {draftTargetMode === 'countdown' ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap gap-1.5">
                        {COUNTDOWN_PRESETS_MIN.map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => {
                              setDraftCountdownMin(String(m));
                              setDraftCountdownSec('0');
                              setAlarmError(null);
                            }}
                            className={`h-8 px-2.5 rounded-lg text-xs font-medium border cursor-pointer tabular-nums transition-colors ${
                              draftCountdownMin === String(m) && draftCountdownSec === '0'
                                ? 'border-[#111827] bg-[#111827] text-white'
                                : 'border-[#E5E9F0] bg-white text-[#4B5563] hover:text-[#111827]'
                            }`}
                          >
                            {m} min
                          </button>
                        ))}
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-[#4B5563] mb-1">
                            Minutes
                          </label>
                          <input
                            type="number"
                            min="0"
                            max="300"
                            value={draftCountdownMin}
                            onChange={(e) => setDraftCountdownMin(e.target.value)}
                            className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[#4B5563] mb-1">
                            Secondes
                          </label>
                          <input
                            type="number"
                            min="0"
                            max="59"
                            value={draftCountdownSec}
                            onChange={(e) => setDraftCountdownSec(e.target.value)}
                            className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-medium text-[#4B5563]">
                        Heure d’arrêt souhaitée
                      </label>
                      <input
                        type="time"
                        value={draftEndTime}
                        onChange={(e) => setDraftEndTime(e.target.value)}
                        className="w-full h-11 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
                      />
                      {(() => {
                        const res = resolveEndTimeEpochMs(draftEndTime);
                        if (!res) return null;
                        const diffMin = Math.max(1, Math.round((res.epochMs - nowTs) / 60_000));
                        return (
                          <p className="text-[11px] text-[#6B7280] tabular-nums">
                            À <span className="font-mono font-semibold text-[#111827]">{formatHHMMAmPm(draftEndTime)}</span> — dans environ {diffMin} min
                            {res.isTomorrow ? ' (demain)' : ''}.
                          </p>
                        );
                      })()}
                    </div>
                  )}

                  {/* Alarm sound selection */}
                  <div className="space-y-2.5 pt-2 border-t border-[#E5E9F0]">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-semibold text-[#111827]">
                        Son de l’alarme
                      </label>
                      <button
                        type="button"
                        onClick={() => void previewAlarmSound(alarmPrefs)}
                        className="h-7 px-2.5 rounded-lg border border-[#E5E9F0] bg-[#F7F8FA] text-[11px] font-medium text-[#111827] hover:bg-[#ECEFF4] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        Tester
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      {BUILTIN_ALARM_SOUNDS.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            const next: CardioAlarmPrefs = { ...alarmPrefs, soundId: s.id };
                            setAlarmPrefs(next);
                            void previewAlarmSound(next);
                          }}
                          className={`h-9 px-2.5 rounded-xl text-xs font-medium border text-left truncate cursor-pointer transition-colors ${
                            alarmPrefs.soundId === s.id
                              ? 'border-[#111827] bg-[#111827] text-white'
                              : 'border-[#E5E9F0] bg-white text-[#4B5563] hover:text-[#111827]'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>

                    {/* Import custom audio from mobile device */}
                    <div className="space-y-1.5">
                      <input
                        ref={alarmFileInputRef}
                        type="file"
                        accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac"
                        onChange={(e) => void handleImportAlarmFile(e)}
                        className="hidden"
                      />
                      {alarmPrefs.customSoundName ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const next: CardioAlarmPrefs = { ...alarmPrefs, soundId: 'custom' };
                              setAlarmPrefs(next);
                              void previewAlarmSound(next);
                            }}
                            className={`flex-1 min-w-0 h-9 px-3 rounded-xl text-xs font-medium border flex items-center gap-2 cursor-pointer transition-colors ${
                              alarmPrefs.soundId === 'custom'
                                ? 'border-[#111827] bg-[#111827] text-white'
                                : 'border-[#E5E9F0] bg-white text-[#4B5563] hover:text-[#111827]'
                            }`}
                          >
                            <Bell className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{alarmPrefs.customSoundName}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => alarmFileInputRef.current?.click()}
                            className="h-9 px-2.5 rounded-xl border border-[#E5E9F0] text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] cursor-pointer shrink-0"
                            title="Remplacer le fichier audio"
                          >
                            Changer
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRemoveCustomAlarm()}
                            aria-label="Supprimer le son importé"
                            className="h-9 w-9 rounded-xl border border-[#E5E9F0] text-[#6B7280] hover:text-[#DC3B2A] flex items-center justify-center cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => alarmFileInputRef.current?.click()}
                          className="w-full h-10 px-3 rounded-xl border border-dashed border-[#C5CDD8] bg-[#F7F8FA] hover:bg-[#EFF2F6] text-xs font-medium text-[#111827] inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          Choisir une alarme sur mon appareil
                        </button>
                      )}
                      <p className="text-[11px] text-[#6B7280]">
                        Sélectionnez un fichier audio (MP3, WAV, M4A, OGG…) depuis votre téléphone.
                      </p>
                    </div>

                    {/* Volume slider */}
                    <div className="flex items-center gap-3">
                      <span className="text-[11px] font-medium text-[#4B5563] shrink-0">
                        Volume
                      </span>
                      <input
                        type="range"
                        min="0.1"
                        max="1"
                        step="0.05"
                        value={alarmPrefs.volume}
                        onChange={(e) => {
                          const nextVol = parseFloat(e.target.value);
                          const nextPrefs: CardioAlarmPrefs = { ...alarmPrefs, volume: nextVol };
                          setAlarmPrefs(nextPrefs);
                          if (
                            nextPrefs.soundId === 'custom' &&
                            nextPrefs.customSoundName &&
                            updateActiveAlarmVolume(nextVol)
                          ) {
                            return;
                          }
                          if (cardioVolumeTimerRef.current !== null) {
                            window.clearTimeout(cardioVolumeTimerRef.current);
                          }
                          cardioVolumeTimerRef.current = window.setTimeout(() => {
                            cardioVolumeTimerRef.current = null;
                            void previewAlarmSound(nextPrefs, {
                              durationMs: 2200,
                              skipVibrate: true,
                            });
                          }, 140);
                        }}
                        className="flex-1 accent-[#111827]"
                      />
                      <span className="text-[11px] font-mono tabular-nums text-[#6B7280] w-9 text-right">
                        {Math.round(alarmPrefs.volume * 100)}%
                      </span>
                    </div>

                    {/* Toggles */}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#374151]">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={alarmPrefs.vibrate}
                          onChange={(e) =>
                            setAlarmPrefs((prev) => ({ ...prev, vibrate: e.target.checked }))
                          }
                          className="accent-[#111827] rounded"
                        />
                        Vibration
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={alarmPrefs.autoStopOnEnd}
                          onChange={(e) =>
                            setAlarmPrefs((prev) => ({
                              ...prev,
                              autoStopOnEnd: e.target.checked,
                            }))
                          }
                          className="accent-[#111827] rounded"
                        />
                        Mettre le chrono en pause à la fin
                      </label>
                    </div>
                  </div>

                  {alarmError && (
                    <p className="text-xs text-[#DC3B2A]">{alarmError}</p>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleApplyTarget}
                      className="flex-1 h-10 rounded-xl bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] cursor-pointer transition-colors"
                    >
                      Activer la minuterie
                    </button>
                    {timerTargetMode !== 'none' && (
                      <button
                        type="button"
                        onClick={() => {
                          handleClearTarget();
                          setTargetPanelOpen(false);
                        }}
                        className="h-10 px-3 rounded-xl border border-[#E5E9F0] text-xs font-medium text-[#4B5563] hover:text-[#DC3B2A] cursor-pointer transition-colors"
                      >
                        Effacer
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Durée (minutes)
              </label>
              <input
                type="number"
                min="1"
                value={manualMin}
                onChange={(e) => setManualMin(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Distance (km)</label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="ex. 5.2"
                value={distanceKm}
                onChange={(e) => setDistanceKm(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Calories</label>
              <input
                type="number"
                placeholder="ex. 340"
                value={calories}
                onChange={(e) => setCalories(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">FC moy. (bpm)</label>
              <input
                type="number"
                placeholder="ex. 142"
                value={avgHr}
                onChange={(e) => setAvgHr(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Inclinaison (%)</label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="ex. 8"
                value={inclinePct}
                onChange={(e) => setInclinePct(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm focus:outline-none focus:border-[#111827]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Niveau d’endurance
            </label>
            <select
              value={manualEndurance}
              onChange={(e) =>
                setManualEndurance(
                  e.target.value ? (Number(e.target.value) as EnduranceZoneNumber) : ''
                )
              }
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] bg-white text-sm text-[#111827] focus:outline-none focus:border-[#111827]"
            >
              <option value="">
                {liveEndurance
                  ? `Auto (${liveEndurance.label})`
                  : 'Automatique (détecté depuis la machine)'}
              </option>
              {([1, 2, 3, 4, 5] as EnduranceZoneNumber[]).map((z) => (
                <option key={z} value={z}>
                  {ENDURANCE_ZONES[z].label}
                </option>
              ))}
            </select>
          </div>

          <input
            type="text"
            placeholder="Note (sensations, parcours…)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] text-sm focus:outline-none focus:border-[#111827]"
          />

          {formMsg && <p className="text-xs text-[#374151]">{formMsg}</p>}

          <button
            type="submit"
            className="w-full h-11 rounded-xl bg-[#111827] text-white text-sm font-medium hover:bg-[#1F2937] inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Enregistrer la séance
          </button>
        </form>

        {/* Chart + History */}
        <div className="lg:col-span-7 space-y-5">
          <div className="bg-white rounded-2xl border border-[#E5E9F0] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-semibold text-[#111827]">
                  Activité cardio ({cardioChartDays} jours)
                </h2>
                <p className="text-xs text-[#6B7280] font-mono tabular-nums mt-0.5">
                  minutes / jour{cardioChartAvg !== null ? ` · moy. actif ${cardioChartAvg} min` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-[#F3F4F6] rounded-lg">
                {([7, 14, 30] as const).map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setCardioChartDays(days)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                      cardioChartDays === days ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6B7280]'
                    }`}
                  >
                    {days}j
                  </button>
                ))}
              </div>
            </div>
            <div
              className={`h-[230px] w-full mx-auto ${
                cardioChartDays === 7
                  ? 'max-w-[400px]'
                  : cardioChartDays === 14
                  ? 'max-w-[560px]'
                  : 'max-w-full'
              }`}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={chartData}
                  margin={{ top: 8, right: 4, left: -18, bottom: 0 }}
                  barCategoryGap={cardioChartDays === 7 ? '12%' : cardioChartDays === 14 ? '10%' : '8%'}
                >
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    minTickGap={cardioChartDays === 30 ? 18 : 10}
                    interval={cardioChartDays === 7 ? 0 : 'preserveStartEnd'}
                    tick={{ fontSize: 11, fill: '#6B7280' }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={34}
                    tick={{ fontSize: 11, fill: '#9CA3AF' }}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const pt = payload[0].payload as (typeof chartData)[number];
                      return (
                        <div className="rounded-xl border border-[#E5E9F0] bg-white px-3 py-2 shadow-md text-xs space-y-0.5">
                          <p className="font-semibold text-[#111827] capitalize">{pt.fullDate}</p>
                          <p className="font-mono tabular-nums text-[#DC3B2A] font-semibold">
                            {pt.minutes} min
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Bar
                    dataKey="minutes"
                    fill="#DC3B2A"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={cardioChartDays === 7 ? 52 : cardioChartDays === 14 ? 36 : 22}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-[#E5E9F0] p-5">
            <h2 className="text-base font-semibold text-[#111827] mb-3">Historique cardio</h2>
            {realCardioSessions.length === 0 ? (
              <p className="text-sm text-[#6B7280] py-6 text-center">
                Aucune séance enregistrée pour le moment.
              </p>
            ) : (
              <div className="divide-y divide-[#F1F4F8]">
                {realCardioSessions.map((s) => {
                  const zoneMeta = getZoneFromLabelOrNumber(s.enduranceZone);
                  const showPace =
                    Boolean(s.distanceKm && s.distanceKm >= 0.1 && s.durationSec / s.distanceKm < 1800);
                  return (
                    <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-[#111827] truncate">
                            {s.activity}
                          </p>
                          {(s.enduranceLabel || zoneMeta) && (
                            <span
                              className="text-[11px] font-medium px-2 py-0.5 rounded-md border"
                              style={{
                                color: zoneMeta?.color || '#374151',
                                backgroundColor: zoneMeta?.bg || '#F8FAFC',
                                borderColor: zoneMeta?.border || '#E5E9F0',
                              }}
                            >
                              {zoneMeta?.shortLabel || s.enduranceLabel}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
                          {formatDateShort(s.date)}
                          {' · '}
                          {formatDurationWords(s.durationSec)}
                          {s.distanceKm ? ` · ${s.distanceKm.toLocaleString('fr-FR')} km` : ''}
                          {showPace && s.distanceKm ? ` · ${formatPace(s.durationSec, s.distanceKm)}` : ''}
                          {s.calories ? ` · ${s.calories} kcal` : ''}
                          {s.avgHeartRate ? ` · ${s.avgHeartRate} bpm` : ''}
                          {s.avgSpeedKmh ? ` · ${s.avgSpeedKmh} km/h` : ''}
                          {s.avgPowerWatts ? ` · ${s.avgPowerWatts} W` : ''}
                          {s.resistanceLevel ? ` · Niv. ${s.resistanceLevel}` : ''}
                          {s.machineName ? ` · ${s.machineName}` : ''}
                        </p>
                        {s.notes && <p className="text-xs text-[#4B5563] mt-0.5">{s.notes}</p>}
                      </div>
                      <button
                        type="button"
                        aria-label="Supprimer la séance"
                        onClick={() => onDeleteSession(s.id)}
                        className="w-9 h-9 rounded-lg flex items-center justify-center text-[#9CA3AF] hover:text-[#DC3B2A] hover:bg-[#FEF2F2] cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

        </>
      ) : (
        <PedometerSection
          entries={pedometer}
          heightCm={heightCm}
          distanceUnit={distanceUnit}
          lengthUnit={lengthUnit}
          latestWeightKg={latestWeightKg}
          onAdd={onAddPedometer}
          onAddCardio={onAddSession}
          onUpdate={onUpdatePedometer}
          onDelete={onDeletePedometer}
          onDeleteMany={onDeletePedometers}
        />
      )}

      <NativeBlePickerModal
        isOpen={blePickerOpen}
        title="Connecter une machine cardio"
        subtitle="Connexion Bluetooth directe depuis l’application"
        emptyHint="Allumez la console de votre machine (tapis, vélo, rameur, elliptique) ou capteur cardiaque puis appuyez sur Actualiser. Activez « Afficher tous les appareils Bluetooth » si votre modèle utilise un nom personnalisé."
        matchDevice={isLikelyCardioScanResult}
        onSelect={(device) => void handleSelectNativeMachine(device)}
        onClose={() => setBlePickerOpen(false)}
      />
    </div>
  );
}
