import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Bluetooth,
  BluetoothOff,
  Calendar,
  Clock,
  ExternalLink,
  Flame,
  Gauge,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { CardioActivity, CardioSession, PedometerEntry } from '../types';
import { PedometerSection } from './PedometerSection';
import {
  type CardioBluetoothHandle,
  type CardioBluetoothStatus,
  type CardioMachineReading,
  type EnduranceZoneNumber,
  ENDURANCE_ZONES,
  computeEnduranceZone,
  connectCardioMachineBluetooth,
  connectNativeCardioMachine,
  getLastCardioMachineName,
  isLikelyCardioScanResult,
  tryReconnectCardioMachineBluetooth,
} from '../lib/bluetoothCardio';
import {
  isBluetoothAllowedByPolicy,
  isBluetoothSupported,
} from '../lib/bluetoothScale';
import {
  type DiscoveredBleDevice,
  isNativeBluetoothPlatform,
} from '../lib/nativeBluetooth';
import { NativeBlePickerModal } from './NativeBlePickerModal';
import {
  formatDateShort,
  formatDuration,
  formatDurationWords,
  formatPace,
  generateId,
} from '../lib/utils';

interface CardioViewProps {
  sessions: CardioSession[];
  pedometer: PedometerEntry[];
  heightCm: number;
  latestWeightKg?: number;
  weeklyCardioMinGoal: number;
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
];

const ENDURANCE_SOURCE_LABEL: Record<'fc' | 'met' | 'puissance' | 'vitesse' | 'resistance', string> = {
  fc: 'FC',
  met: 'MET',
  puissance: 'Puissance',
  vitesse: 'Vitesse',
  resistance: 'Résistance',
};

function formatClockTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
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

export function CardioView({
  sessions,
  pedometer,
  heightCm,
  latestWeightKg,
  weeklyCardioMinGoal,
  onAddSession,
  onDeleteSession,
  onAddPedometer,
  onUpdatePedometer,
  onDeletePedometer,
  onDeletePedometers,
}: CardioViewProps) {
  const [cardioTab, setCardioTab] = useState<'cardio' | 'pedometer'>('cardio');

  // Live timer state
  const [activity, setActivity] = useState<CardioActivity>('Course à pied');
  const [timerSec, setTimerSec] = useState(0);
  const [running, setRunning] = useState(false);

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

  // Bluetooth fitness machine state
  const [btStatus, setBtStatus] = useState<CardioBluetoothStatus>(() => {
    const supported = isBluetoothSupported();
    const isNative = isNativeBluetoothPlatform();
    const allowed = isNative || isBluetoothAllowedByPolicy();
    return {
      supported,
      blockedByPolicy: supported && !allowed,
      state: 'idle',
    };
  });
  const [blePickerOpen, setBlePickerOpen] = useState(false);
  const [liveMachine, setLiveMachine] = useState<CardioMachineReading | null>(null);
  const [lastSavedMachineName] = useState<string | null>(() => getLastCardioMachineName());

  const btHandleRef = useRef<CardioBluetoothHandle | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const hrSamplesRef = useRef<number[]>([]);
  const speedSamplesRef = useRef<number[]>([]);
  const powerSamplesRef = useRef<number[]>([]);
  const cadenceSamplesRef = useRef<number[]>([]);
  const machineSuppliesElapsedRef = useRef(false);
  const autoTimerStartedRef = useRef(false);
  const hasReceivedReadingRef = useRef(false);

  const isBtConnected =
    btStatus.state === 'connected' ||
    btStatus.state === 'reading' ||
    btStatus.state === 'reconnecting';

  const isBtLive = btStatus.state === 'reading';
  const isBtReconnecting = btStatus.state === 'reconnecting';

  // Keep real-time clock ticking while on Cardio tab (1s while connected, 30s otherwise)
  useEffect(() => {
    const interval = isBtConnected || running ? 1000 : 30000;
    const t = window.setInterval(() => setNowTs(Date.now()), interval);
    return () => window.clearInterval(t);
  }, [isBtConnected, running]);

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

  const handleReading = (reading: CardioMachineReading) => {
    const now = Date.now();
    setNowTs(now);

    if (!hasReceivedReadingRef.current) {
      hasReceivedReadingRef.current = true;
      setSessionDateIso(new Date(now).toISOString());
    }

    setLiveMachine((prev) => ({
      ...prev,
      ...reading,
      speedKmh: reading.speedKmh ?? prev?.speedKmh,
      distanceKm: reading.distanceKm ?? prev?.distanceKm,
      cadenceRpm: reading.cadenceRpm ?? prev?.cadenceRpm,
      powerWatts: reading.powerWatts ?? prev?.powerWatts,
      calories: reading.calories ?? prev?.calories,
      heartRateBpm: reading.heartRateBpm ?? prev?.heartRateBpm,
      inclinePct: reading.inclinePct ?? prev?.inclinePct,
      resistanceLevel: reading.resistanceLevel ?? prev?.resistanceLevel,
      met: reading.met ?? prev?.met,
      elapsedSec: reading.elapsedSec ?? prev?.elapsedSec,
    }));

    setBtStatus((prev) => ({
      ...prev,
      state: 'reading',
      lastSyncAt: now,
      deviceName: reading.deviceName || prev.deviceName,
      machineLabel: reading.machineLabel || prev.machineLabel,
      message: `Synchronisée en direct avec ${reading.deviceName} (${reading.machineLabel}).`,
    }));

    setActivity(reading.suggestedActivity);

    if (reading.distanceKm !== undefined && reading.distanceKm >= 0) {
      setDistanceKm(reading.distanceKm > 0 ? String(reading.distanceKm) : '');
    }
    if (reading.calories !== undefined && reading.calories >= 0) {
      setCalories(reading.calories > 0 ? String(reading.calories) : '');
    }
    if (reading.inclinePct !== undefined) {
      setInclinePct(String(reading.inclinePct));
    }
    if (reading.heartRateBpm !== undefined && reading.heartRateBpm > 0) {
      hrSamplesRef.current.push(reading.heartRateBpm);
      const avg = Math.round(
        hrSamplesRef.current.reduce((a, b) => a + b, 0) / hrSamplesRef.current.length
      );
      setAvgHr(String(avg));
    }
    if (reading.speedKmh !== undefined && reading.speedKmh > 0) {
      speedSamplesRef.current.push(reading.speedKmh);
    }
    if (reading.powerWatts !== undefined && reading.powerWatts > 0) {
      powerSamplesRef.current.push(reading.powerWatts);
    }
    if (reading.cadenceRpm !== undefined && reading.cadenceRpm > 0) {
      cadenceSamplesRef.current.push(reading.cadenceRpm);
    }

    if (reading.elapsedSec !== undefined && reading.elapsedSec >= 0) {
      machineSuppliesElapsedRef.current = true;
      setTimerSec(reading.elapsedSec);
      // Stop local increment when the machine supplies authoritative elapsed time
      if (autoTimerStartedRef.current) {
        autoTimerStartedRef.current = false;
        setRunning(false);
      }
    } else if (
      !machineSuppliesElapsedRef.current &&
      !autoTimerStartedRef.current &&
      ((reading.speedKmh ?? 0) > 0 ||
        (reading.cadenceRpm ?? 0) > 0 ||
        (reading.powerWatts ?? 0) > 0 ||
        (reading.heartRateBpm ?? 0) > 0)
    ) {
      autoTimerStartedRef.current = true;
      setRunning(true);
    }
  };

  // Silent auto-reconnect to last authorized machine on mount (supported in Chrome / Android APK)
  useEffect(() => {
    let active = true;
    void tryReconnectCardioMachineBluetooth(
      (reading) => {
        if (active) handleReading(reading);
      },
      (status) => {
        if (!active) return;
        if (status.state === 'idle' || status.state === 'error') {
          btHandleRef.current = null;
        }
        setBtStatus(status);
      }
    ).then((handle) => {
      if (!active) {
        handle?.disconnect();
        return;
      }
      if (handle) btHandleRef.current = handle;
    });

    return () => {
      active = false;
      btHandleRef.current?.disconnect();
      btHandleRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setTimerSec((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [running]);

  const resetSampleAccumulators = () => {
    hrSamplesRef.current = [];
    speedSamplesRef.current = [];
    powerSamplesRef.current = [];
    cadenceSamplesRef.current = [];
    machineSuppliesElapsedRef.current = false;
    autoTimerStartedRef.current = false;
    hasReceivedReadingRef.current = false;
  };

  const handleSelectNativeMachine = async (device: DiscoveredBleDevice) => {
    setBlePickerOpen(false);
    btHandleRef.current = null;
    resetSampleAccumulators();
    setSessionDateIso(new Date().toISOString());

    const handle = await connectNativeCardioMachine(device, handleReading, (status) => {
      if (status.state === 'idle' || status.state === 'error') {
        btHandleRef.current = null;
      }
      setBtStatus(status);
    });
    btHandleRef.current = handle;
  };

  const handleConnectMachine = async () => {
    if (btHandleRef.current && isBtConnected) {
      btHandleRef.current.disconnect();
      btHandleRef.current = null;
      setRunning(false);
      setLiveMachine(null);
      resetSampleAccumulators();
      setBtStatus({
        supported: isBluetoothSupported(),
        state: 'idle',
        message: 'Machine cardio déconnectée.',
      });
      return;
    }

    if (isNativeBluetoothPlatform()) {
      setBlePickerOpen(true);
      return;
    }

    btHandleRef.current = null;
    resetSampleAccumulators();
    setSessionDateIso(new Date().toISOString());

    const handle = await connectCardioMachineBluetooth(
      handleReading,
      (status) => {
        if (status.state === 'idle' || status.state === 'error') {
          btHandleRef.current = null;
        }
        setBtStatus(status);
      }
    );
    btHandleRef.current = handle;
  };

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

  const avgOf = (arr: number[], decimals = 0): number | undefined => {
    if (arr.length === 0) return undefined;
    const val = arr.reduce((a, b) => a + b, 0) / arr.length;
    return decimals > 0 ? Number(val.toFixed(decimals)) : Math.round(val);
  };

  const toLocalYmd = (d: Date): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;

  const weeklyStats = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - 6);
    const cutoffTs = start.getTime();
    const cutoffYmd = toLocalYmd(start);

    const recentCardio = sessions.filter((s) => new Date(s.date).getTime() >= cutoffTs);
    const recentPedo = pedometer.filter((p) => p.date >= cutoffYmd);

    const cardioMin = Math.round(recentCardio.reduce((acc, s) => acc + s.durationSec, 0) / 60);
    const pedoMin = recentPedo.reduce((acc, p) => acc + p.durationMin, 0);
    const cardioDist = recentCardio.reduce((acc, s) => acc + (s.distanceKm || 0), 0);
    const pedoDist = recentPedo.reduce((acc, p) => acc + p.distanceKm, 0);
    const cardioCal = recentCardio.reduce((acc, s) => acc + (s.calories || 0), 0);
    const pedoCal = recentPedo.reduce((acc, p) => acc + p.calories, 0);
    const pedoSteps = recentPedo.reduce((acc, p) => acc + p.steps, 0);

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
  }, [sessions, pedometer]);

  const dailyTotals = useMemo(() => {
    const todayYmd = toLocalYmd(new Date());
    const todayCardio = sessions.filter((s) => toLocalYmd(new Date(s.date)) === todayYmd);
    const todayPedo = pedometer.filter((p) => p.date === todayYmd);

    const totalMin =
      Math.round(todayCardio.reduce((acc, s) => acc + s.durationSec, 0) / 60) +
      todayPedo.reduce((acc, p) => acc + p.durationMin, 0);
    const totalDist = Number(
      (
        todayCardio.reduce((acc, s) => acc + (s.distanceKm || 0), 0) +
        todayPedo.reduce((acc, p) => acc + p.distanceKm, 0)
      ).toFixed(2)
    );
    const totalCal =
      todayCardio.reduce((acc, s) => acc + (s.calories || 0), 0) +
      todayPedo.reduce((acc, p) => acc + p.calories, 0);
    const totalSteps = todayPedo.reduce((acc, p) => acc + p.steps, 0);

    return {
      todayYmd,
      totalMin,
      totalDist,
      totalCal,
      totalSteps,
      hasData: todayCardio.length > 0 || todayPedo.length > 0,
    };
  }, [sessions, pedometer]);

  const chartData = useMemo(() => {
    const days: Array<{ label: string; key: string; minutes: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const key = toLocalYmd(d);
      days.push({
        label: d.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', ''),
        key,
        minutes: 0,
      });
    }
    const map = new Map(days.map((d) => [d.key, d]));
    for (const s of sessions) {
      const key = toLocalYmd(new Date(s.date));
      const bucket = map.get(key);
      if (bucket) bucket.minutes += Math.round(s.durationSec / 60);
    }
    for (const p of pedometer) {
      const bucket = map.get(p.date);
      if (bucket) bucket.minutes += p.durationMin;
    }
    return days;
  }, [sessions, pedometer]);

  const saveCurrentSession = (fromLivePanel = false) => {
    const durationSec =
      fromLivePanel || mode === 'timer'
        ? timerSec || liveMachine?.elapsedSec || 0
        : Math.round((parseFloat(manualMin) || 0) * 60);

    if (durationSec < 30) {
      setFormMsg('Indiquez une durée d’au moins 1 minute (ou démarrez votre séance).');
      return;
    }

    const dist = distanceKm
      ? parseFloat(distanceKm.replace(',', '.'))
      : liveMachine?.distanceKm;
    const cal = calories ? parseInt(calories, 10) : liveMachine?.calories;
    const hr = avgHr
      ? parseInt(avgHr, 10)
      : avgOf(hrSamplesRef.current) ?? liveMachine?.heartRateBpm;
    const inc = inclinePct
      ? parseFloat(inclinePct.replace(',', '.'))
      : liveMachine?.inclinePct;

    const chosenEndurance = effectiveEndurance;

    onAddSession({
      id: generateId('cardio'),
      activity: fromLivePanel && liveMachine ? liveMachine.suggestedActivity : activity,
      date: liveMachine ? sessionDateIso : new Date().toISOString(),
      durationSec,
      distanceKm: dist !== undefined && Number.isFinite(dist) && dist > 0 ? dist : undefined,
      calories: cal !== undefined && Number.isFinite(cal) && cal > 0 ? cal : undefined,
      avgHeartRate: hr !== undefined && Number.isFinite(hr) && hr > 0 ? hr : undefined,
      inclinePct: inc !== undefined && Number.isFinite(inc) ? inc : undefined,
      enduranceZone: chosenEndurance?.zone,
      enduranceLabel: chosenEndurance?.label,
      resistanceLevel: liveMachine?.resistanceLevel,
      avgSpeedKmh: avgOf(speedSamplesRef.current, 1) ?? liveMachine?.speedKmh,
      avgPowerWatts: avgOf(powerSamplesRef.current) ?? liveMachine?.powerWatts,
      avgCadenceRpm: avgOf(cadenceSamplesRef.current) ?? liveMachine?.cadenceRpm,
      machineName: liveMachine?.deviceName || (isBtConnected ? btStatus.deviceName : undefined),
      notes: notes.trim() || undefined,
    });

    setRunning(false);
    setTimerSec(0);
    setDistanceKm('');
    setCalories('');
    setAvgHr('');
    setInclinePct('');
    setManualEndurance('');
    setNotes('');
    setSessionDateIso(new Date().toISOString());
    resetSampleAccumulators();
    setFormMsg('Séance cardio enregistrée.');
    window.setTimeout(() => setFormMsg(null), 2500);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    saveCurrentSession(false);
  };

  const displayDurationSec = timerSec || liveMachine?.elapsedSec || 0;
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
          <p className="text-sm text-[#6B7280] mt-1">
            Synchronisation des machines cardio Bluetooth et suivi quotidien au podomètre.
          </p>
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
          {/* Bluetooth Fitness Machine Live Sync Panel */}
          <div className="bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div
              className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                isBtReconnecting
                  ? 'bg-[#FEF3C7] text-[#D97706]'
                  : isBtConnected
                  ? 'bg-[#DCFCE7] text-[#15803D]'
                  : 'bg-[#F1F4FB] text-[#111827]'
              }`}
            >
              {isBtReconnecting ? (
                <RefreshCw className="w-5 h-5 animate-spin" />
              ) : isBtConnected ? (
                <Bluetooth className="w-5 h-5" />
              ) : (
                <BluetoothOff className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-[#111827]">
                  {isBtConnected
                    ? `Machine : ${btStatus.deviceName || 'Cardio'}${btStatus.machineLabel ? ` (${btStatus.machineLabel})` : ''}`
                    : 'Connecter une machine cardio Bluetooth'}
                </h2>
                {isBtLive && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#15803D] animate-pulse" />
                    En direct
                    {btStatus.lastSyncAt ? ` · ${formatClockTime(btStatus.lastSyncAt)}` : ''}
                  </span>
                )}
                {isBtReconnecting && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#B45309]">
                    Reconnexion auto…
                  </span>
                )}
              </div>
              <p className="text-sm text-[#6B7280] mt-0.5 max-w-2xl">
                {btStatus.message ||
                  (btStatus.blockedByPolicy
                    ? 'Le Bluetooth est désactivé dans cette fenêtre d’aperçu. Ouvrez Kinetik directement dans Chrome (ou via l’application Android) pour appairer un tapis roulant, vélo stationnaire, rameur ou elliptique.'
                    : btStatus.supported
                    ? lastSavedMachineName
                      ? `Dernière machine : ${lastSavedMachineName}. L’application maintient la synchronisation active avec reconnexion automatique pendant toute votre séance.`
                      : isNativeBluetoothPlatform()
                      ? 'Détecte directement vos machines d’entraînement compatibles Bluetooth (FTMS, vélo stationnaire, tapis roulant, rameur, elliptique et capteur cardiaque) sans passer par le navigateur.'
                      : 'Détecte uniquement les machines d’entraînement compatibles Bluetooth (FTMS, vélo stationnaire, tapis roulant, rameur, elliptique et capteur cardiaque) et reste synchronisée en direct.'
                    : 'Bluetooth non disponible sur ce navigateur. Utilisez l’APK Android ou Chrome/Edge en HTTPS.')}
              </p>
            </div>
          </div>

          <div className="shrink-0 flex items-center gap-2">
            {isBtConnected && displayDurationSec >= 30 && (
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
              <button
                type="button"
                onClick={() => void handleConnectMachine()}
                disabled={btStatus.state === 'scanning'}
                className={`h-10 px-4 rounded-xl text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-60 ${
                  isBtConnected
                    ? 'border border-[#E5E9F0] text-[#DC3B2A] hover:bg-[#FEF2F2]'
                    : 'bg-[#111827] text-white hover:bg-[#1F2937]'
                }`}
              >
                <Bluetooth className="w-4 h-4" />
                {btStatus.state === 'scanning'
                  ? 'Recherche…'
                  : isBtConnected
                  ? 'Déconnecter'
                  : 'Rechercher (BLE)'}
              </button>
            )}
          </div>
        </div>

        {(isBtConnected || liveMachine) && (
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
                  {liveMachine?.calories !== undefined ? `${liveMachine.calories}` : '—'}
                  {liveMachine?.calories !== undefined && (
                    <span className="text-xs font-normal text-[#6B7280] ml-1">kcal</span>
                  )}
                </p>
              </div>

              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3">
                <p className="text-[11px] text-[#6B7280]">Distance</p>
                <p className="text-lg font-bold font-mono tabular-nums text-[#111827] mt-0.5 leading-tight">
                  {liveMachine?.distanceKm !== undefined ? `${liveMachine.distanceKm}` : '—'}
                  {liveMachine?.distanceKm !== undefined && (
                    <span className="text-xs font-normal text-[#6B7280] ml-1">km</span>
                  )}
                </p>
                {liveMachine?.speedKmh !== undefined && (
                  <p className="text-[11px] text-[#6B7280] font-mono tabular-nums mt-0.5">
                    {liveMachine.speedKmh} km/h
                  </p>
                )}
              </div>

              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3 col-span-2 sm:col-span-1">
                <p className="text-[11px] text-[#6B7280]">Type de cardio</p>
                <p className="text-sm font-semibold text-[#111827] mt-1 leading-tight truncate">
                  {liveMachine?.suggestedActivity || activity}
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
          <span className="text-xs text-[#6B7280]">Minutes (7 derniers jours)</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {weeklyStats.totalMin}
            <span className="text-sm font-normal text-[#6B7280] ml-1">/ {weeklyCardioMinGoal} min</span>
          </p>
          <div className="h-1.5 w-full bg-[#F1F4F8] rounded-full mt-2.5 overflow-hidden">
            <div
              className="h-full bg-[#DC3B2A] rounded-full transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          {weeklyStats.pedoMin > 0 && (
            <p className="text-[11px] text-[#6B7280] mt-1.5 tabular-nums">
              dont {weeklyStats.pedoMin} min podomètre
            </p>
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
            <div className="grid grid-cols-2 gap-1.5">
              {ACTIVITIES.map((act) => (
                <button
                  key={act}
                  type="button"
                  onClick={() => setActivity(act)}
                  className={`px-3 py-2 rounded-xl text-xs font-medium text-left border transition-colors cursor-pointer truncate ${
                    activity === act
                      ? 'border-[#111827] bg-[#111827] text-white'
                      : 'border-[#E5E9F0] bg-white text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  {act}
                </button>
              ))}
            </div>
          </div>

          {/* Stopwatch OR Manual minutes */}
          {mode === 'timer' ? (
            <div className="py-5 px-4 rounded-2xl bg-[#F7F8FA] text-center space-y-3">
              <p className="text-4xl font-bold font-mono tabular-nums text-[#111827]">
                {formatDuration(timerSec)}
              </p>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setRunning((r) => !r)}
                  className={`h-11 px-5 rounded-xl text-sm font-medium inline-flex items-center gap-2 cursor-pointer transition-colors ${
                    running
                      ? 'bg-[#DC3B2A] text-white hover:bg-[#C23222]'
                      : 'bg-[#111827] text-white hover:bg-[#1F2937]'
                  }`}
                >
                  {running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  {running ? 'Pause' : timerSec > 0 ? 'Reprendre' : 'Démarrer'}
                </button>
                <button
                  type="button"
                  aria-label="Réinitialiser le chronomètre"
                  onClick={() => {
                    setRunning(false);
                    setTimerSec(0);
                    autoTimerStartedRef.current = false;
                  }}
                  className="h-11 w-11 rounded-xl border border-[#E5E9F0] bg-white text-[#4B5563] hover:text-[#111827] flex items-center justify-center cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </div>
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
            <div className="flex items-baseline justify-between mb-4">
              <h2 className="text-base font-semibold text-[#111827]">Activité cardio (7 jours)</h2>
              <span className="text-xs text-[#6B7280] font-mono tabular-nums">minutes / jour</span>
            </div>
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 4, right: 6, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F4F8" />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 12, fill: '#6B7280' }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: '#9CA3AF' }}
                  />
                  <Tooltip
                    cursor={{ fill: '#F7F8FA' }}
                    contentStyle={{
                      borderRadius: 12,
                      border: '1px solid #E5E9F0',
                      fontSize: 12,
                      boxShadow: '0 4px 12px rgba(0,0,0,0.06)',
                    }}
                    formatter={(val: unknown) => [`${val} min`, 'Durée']}
                  />
                  <Bar dataKey="minutes" fill="#DC3B2A" radius={[6, 6, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-[#E5E9F0] p-5">
            <h2 className="text-base font-semibold text-[#111827] mb-3">Historique cardio</h2>
            {sessions.length === 0 ? (
              <p className="text-sm text-[#6B7280] py-6 text-center">
                Aucune séance enregistrée pour le moment.
              </p>
            ) : (
              <div className="divide-y divide-[#F1F4F8]">
                {sessions.map((s) => {
                  const zoneMeta = getZoneFromLabelOrNumber(s.enduranceZone);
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
                          {s.distanceKm ? ` · ${formatPace(s.durationSec, s.distanceKm)}` : ''}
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
          latestWeightKg={latestWeightKg}
          onAdd={onAddPedometer}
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
