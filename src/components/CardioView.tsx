import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Pause, Play, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { CardioActivity, CardioSession } from '../types';
import {
  formatDateShort,
  formatDuration,
  formatDurationWords,
  formatPace,
  generateId,
} from '../lib/utils';

interface CardioViewProps {
  sessions: CardioSession[];
  weeklyCardioMinGoal: number;
  onAddSession: (session: CardioSession) => void;
  onDeleteSession: (id: string) => void;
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

export function CardioView({
  sessions,
  weeklyCardioMinGoal,
  onAddSession,
  onDeleteSession,
}: CardioViewProps) {
  // Live timer state
  const [activity, setActivity] = useState<CardioActivity>('Course à pied');
  const [timerSec, setTimerSec] = useState(0);
  const [running, setRunning] = useState(false);

  // Form state
  const [mode, setMode] = useState<'timer' | 'manual'>('timer');
  const [manualMin, setManualMin] = useState('30');
  const [distanceKm, setDistanceKm] = useState('');
  const [calories, setCalories] = useState('');
  const [avgHr, setAvgHr] = useState('');
  const [inclinePct, setInclinePct] = useState('');
  const [notes, setNotes] = useState('');
  const [formMsg, setFormMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setTimerSec((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [running]);

  const weeklyStats = useMemo(() => {
    const cutoff = Date.now() - 7 * 86400000;
    const recent = sessions.filter((s) => new Date(s.date).getTime() >= cutoff);
    const totalSec = recent.reduce((acc, s) => acc + s.durationSec, 0);
    const totalDist = recent.reduce((acc, s) => acc + (s.distanceKm || 0), 0);
    const totalCal = recent.reduce((acc, s) => acc + (s.calories || 0), 0);
    return { count: recent.length, totalMin: Math.round(totalSec / 60), totalDist, totalCal };
  }, [sessions]);

  const chartData = useMemo(() => {
    const days: Array<{ label: string; key: string; minutes: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      days.push({
        label: d.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', ''),
        key,
        minutes: 0,
      });
    }
    const map = new Map(days.map((d) => [d.key, d]));
    for (const s of sessions) {
      const key = s.date.slice(0, 10);
      const bucket = map.get(key);
      if (bucket) bucket.minutes += Math.round(s.durationSec / 60);
    }
    return days;
  }, [sessions]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const durationSec =
      mode === 'timer' ? timerSec : Math.round((parseFloat(manualMin) || 0) * 60);
    if (durationSec < 30) {
      setFormMsg('Indiquez une durée d’au moins 1 minute (ou lancez le chronomètre).');
      return;
    }

    const dist = distanceKm ? parseFloat(distanceKm.replace(',', '.')) : undefined;
    const cal = calories ? parseInt(calories, 10) : undefined;
    const hr = avgHr ? parseInt(avgHr, 10) : undefined;
    const inc = inclinePct ? parseFloat(inclinePct.replace(',', '.')) : undefined;

    onAddSession({
      id: generateId('cardio'),
      activity,
      date: new Date().toISOString(),
      durationSec,
      distanceKm: dist && Number.isFinite(dist) ? dist : undefined,
      calories: cal && Number.isFinite(cal) ? cal : undefined,
      avgHeartRate: hr && Number.isFinite(hr) ? hr : undefined,
      inclinePct: inc && Number.isFinite(inc) ? inc : undefined,
      notes: notes.trim() || undefined,
    });

    setRunning(false);
    setTimerSec(0);
    setDistanceKm('');
    setCalories('');
    setAvgHr('');
    setInclinePct('');
    setNotes('');
    setFormMsg('Séance cardio enregistrée.');
    window.setTimeout(() => setFormMsg(null), 2500);
  };

  const progressPct = Math.min(100, Math.round((weeklyStats.totalMin / Math.max(1, weeklyCardioMinGoal)) * 100));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#111827]">Cardio</h1>
        <p className="text-sm text-[#6B7280] mt-1">
          Chronomètre en direct, saisie manuelle et suivi hebdomadaire d’endurance.
        </p>
      </div>

      {/* KPI Strip */}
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
        </div>
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <span className="text-xs text-[#6B7280]">Distance (7j)</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {weeklyStats.totalDist.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}
            <span className="text-sm font-normal text-[#6B7280] ml-1">km</span>
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <span className="text-xs text-[#6B7280]">Séances (7j)</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {weeklyStats.count}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <span className="text-xs text-[#6B7280]">Calories estimées (7j)</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {weeklyStats.totalCal}
            <span className="text-sm font-normal text-[#6B7280] ml-1">kcal</span>
          </p>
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
            <label className="block text-xs font-medium text-[#374151] mb-1.5">Activité</label>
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

          <input
            type="text"
            placeholder="Note (sensations, parcours…)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] text-sm focus:outline-none focus:border-[#111827]"
          />

          {formMsg && (
            <p className="text-xs text-[#374151]">{formMsg}</p>
          )}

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
                {sessions.map((s) => (
                  <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#111827] truncate">{s.activity}</p>
                      <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
                        {formatDateShort(s.date)}
                        {' · '}
                        {formatDurationWords(s.durationSec)}
                        {s.distanceKm ? ` · ${s.distanceKm.toLocaleString('fr-FR')} km` : ''}
                        {s.distanceKm ? ` · ${formatPace(s.durationSec, s.distanceKm)}` : ''}
                        {s.calories ? ` · ${s.calories} kcal` : ''}
                        {s.avgHeartRate ? ` · ${s.avgHeartRate} bpm` : ''}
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
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
