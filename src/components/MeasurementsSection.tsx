import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Check, Pencil, Plus, Ruler, Trash2, X } from 'lucide-react';
import type { BodyMeasurementEntry, LengthUnit } from '../types';
import {
  cmToUnit,
  formatDateShort,
  formatLengthFromCm,
  generateId,
  lengthUnitLabel,
  unitToCm,
} from '../lib/utils';

type MeasurementField =
  | 'waistCm'
  | 'chestCm'
  | 'hipsCm'
  | 'shouldersCm'
  | 'leftArmCm'
  | 'rightArmCm'
  | 'leftThighCm'
  | 'rightThighCm'
  | 'calfCm'
  | 'neckCm';

const METRICS: Array<{ key: MeasurementField; label: string; shortLabel: string }> = [
  { key: 'waistCm', label: 'Tour de taille', shortLabel: 'Taille' },
  { key: 'chestCm', label: 'Tour de poitrine', shortLabel: 'Poitrine' },
  { key: 'hipsCm', label: 'Tour de hanches', shortLabel: 'Hanches' },
  { key: 'shouldersCm', label: 'Épaules', shortLabel: 'Épaules' },
  { key: 'leftArmCm', label: 'Bras gauche', shortLabel: 'Bras G' },
  { key: 'rightArmCm', label: 'Bras droit', shortLabel: 'Bras D' },
  { key: 'leftThighCm', label: 'Cuisse gauche', shortLabel: 'Cuisse G' },
  { key: 'rightThighCm', label: 'Cuisse droite', shortLabel: 'Cuisse D' },
  { key: 'calfCm', label: 'Mollet', shortLabel: 'Mollet' },
  { key: 'neckCm', label: 'Tour de cou', shortLabel: 'Cou' },
];

type RangeFilter = '30d' | '90d' | '1y' | 'all';

interface MeasurementsSectionProps {
  entries: BodyMeasurementEntry[];
  lengthUnit: LengthUnit;
  onAddEntry: (entry: BodyMeasurementEntry) => void;
  onUpdateEntry: (entry: BodyMeasurementEntry) => void;
  onDeleteEntry: (id: string) => void;
}

function todayYmd(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function parseLocaleNumber(raw: string): number | undefined {
  const cleaned = raw.trim().replace(',', '.');
  if (!cleaned) return undefined;
  const val = Number.parseFloat(cleaned);
  if (!Number.isFinite(val) || val <= 0 || val > 400) return undefined;
  return val;
}

export function MeasurementsSection({
  entries,
  lengthUnit,
  onAddEntry,
  onUpdateEntry,
  onDeleteEntry,
}: MeasurementsSectionProps) {
  const [selectedMetric, setSelectedMetric] = useState<MeasurementField>('waistCm');
  const [range, setRange] = useState<RangeFilter>('all');
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dateInput, setDateInput] = useState<string>(() => todayYmd());
  const [noteInput, setNoteInput] = useState('');
  const [valuesInput, setValuesInput] = useState<Partial<Record<MeasurementField, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const unitLabel = lengthUnitLabel(lengthUnit);

  const sortedDesc = useMemo(
    () => [...entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [entries]
  );

  const activeMetric = METRICS.find((m) => m.key === selectedMetric) ?? METRICS[0];

  const chartData = useMemo(() => {
    const now = new Date();
    let cutoffYmd: string | null = null;
    if (range !== 'all') {
      const days = range === '30d' ? 30 : range === '90d' ? 90 : 365;
      const d = new Date(now);
      d.setDate(d.getDate() - (days - 1));
      cutoffYmd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
    }

    return [...entries]
      .filter((e) => {
        const val = e[selectedMetric];
        if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return false;
        if (cutoffYmd && e.date < cutoffYmd) return false;
        return true;
      })
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((e) => ({
        date: e.date,
        label: formatDateShort(e.date),
        valueCm: e[selectedMetric] as number,
        value: Number(cmToUnit(e[selectedMetric] as number, lengthUnit).toFixed(1)),
      }));
  }, [entries, selectedMetric, range, lengthUnit]);

  const chartAvg = useMemo(() => {
    if (chartData.length < 2) return null;
    const sum = chartData.reduce((acc, pt) => acc + pt.value, 0);
    return Number((sum / chartData.length).toFixed(1));
  }, [chartData]);

  const metricStats = useMemo(() => {
    const series = [...entries]
      .filter((e) => typeof e[selectedMetric] === 'number' && (e[selectedMetric] as number) > 0)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (series.length === 0) {
      return { latestCm: null as number | null, deltaPrevCm: null as number | null, deltaFirstCm: null as number | null, count: 0 };
    }
    const latestCm = series[series.length - 1][selectedMetric] as number;
    const prevCm = series.length >= 2 ? (series[series.length - 2][selectedMetric] as number) : null;
    const firstCm = series.length >= 2 ? (series[0][selectedMetric] as number) : null;
    return {
      latestCm,
      deltaPrevCm: prevCm !== null ? latestCm - prevCm : null,
      deltaFirstCm: firstCm !== null ? latestCm - firstCm : null,
      count: series.length,
    };
  }, [entries, selectedMetric]);

  const formatDelta = (deltaCm: number | null): string => {
    if (deltaCm === null) return '—';
    const d = cmToUnit(deltaCm, lengthUnit);
    const rounded = Number(d.toFixed(1));
    if (rounded === 0) return `0 ${unitLabel}`;
    return `${rounded > 0 ? '+' : ''}${rounded.toLocaleString('fr-FR', {
      maximumFractionDigits: 1,
    })} ${unitLabel}`;
  };

  const openNewForm = () => {
    setEditingId(null);
    setDateInput(todayYmd());
    setNoteInput('');
    setValuesInput({});
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (entry: BodyMeasurementEntry) => {
    setEditingId(entry.id);
    setDateInput(entry.date.slice(0, 10));
    setNoteInput(entry.note ?? '');
    const draft: Partial<Record<MeasurementField, string>> = {};
    for (const m of METRICS) {
      const v = entry[m.key];
      if (typeof v === 'number' && v > 0) {
        draft[m.key] = String(Number(cmToUnit(v, lengthUnit).toFixed(1)));
      }
    }
    setValuesInput(draft);
    setFormError(null);
    setFormOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const record: BodyMeasurementEntry = {
      id: editingId ?? generateId('meas'),
      date: dateInput || todayYmd(),
      ...(noteInput.trim() ? { note: noteInput.trim() } : {}),
    };
    let filledCount = 0;
    for (const m of METRICS) {
      const raw = valuesInput[m.key] ?? '';
      const parsed = parseLocaleNumber(raw);
      if (parsed !== undefined) {
        record[m.key] = Number(unitToCm(parsed, lengthUnit).toFixed(1));
        filledCount += 1;
      }
    }
    if (filledCount === 0) {
      setFormError('Renseignez au moins une mensuration positive.');
      return;
    }
    if (editingId) {
      onUpdateEntry(record);
    } else {
      onAddEntry(record);
    }
    setFormOpen(false);
    setEditingId(null);
    setValuesInput({});
    setNoteInput('');
    setFormError(null);
  };

  return (
    <div className="space-y-5">
      {/* KPI strip for selected metric */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <p className="text-xs text-[#6B7280]">{activeMetric.label}</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {metricStats.latestCm !== null
              ? formatLengthFromCm(metricStats.latestCm, lengthUnit)
              : '—'}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <p className="text-xs text-[#6B7280]">Vs mesure précédente</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {formatDelta(metricStats.deltaPrevCm)}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <p className="text-xs text-[#6B7280]">Évolution totale</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {formatDelta(metricStats.deltaFirstCm)}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5E9F0] p-4">
          <p className="text-xs text-[#6B7280]">Mesures enregistrées</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#111827] mt-1">
            {entries.length}
          </p>
        </div>
      </div>

      {/* Add / Edit button & form */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Ruler className="w-4 h-4 text-[#0EA5E9]" />
          <h2 className="text-base font-semibold text-[#111827]">Suivi des mensurations</h2>
        </div>
        <button
          type="button"
          onClick={() => (formOpen && !editingId ? setFormOpen(false) : openNewForm())}
          className="h-10 px-4 rounded-xl bg-[#111827] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#1F2937] cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Ajouter des mensurations
        </button>
      </div>

      {formOpen && (
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#111827]">
              {editingId ? 'Modifier le relevé' : 'Nouveau relevé de mensurations'} ({unitLabel})
            </h3>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingId(null);
              }}
              aria-label="Fermer"
              className="w-8 h-8 rounded-lg hover:bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Date</label>
              <input
                type="date"
                value={dateInput}
                onChange={(e) => setDateInput(e.target.value)}
                required
                className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] text-sm tabular-nums"
              />
            </div>

            {METRICS.map((m) => (
              <div key={m.key}>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  {m.shortLabel} ({unitLabel})
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="—"
                  value={valuesInput[m.key] ?? ''}
                  onChange={(e) =>
                    setValuesInput((prev) => ({ ...prev, [m.key]: e.target.value }))
                  }
                  className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] font-mono tabular-nums text-sm"
                />
              </div>
            ))}
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Note (optionnel)
            </label>
            <input
              type="text"
              placeholder="Ex. à jeun le matin"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[#E5E9F0] text-sm"
            />
          </div>

          {formError && <p className="text-xs font-medium text-[#DC3B2A]">{formError}</p>}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingId(null);
              }}
              className="h-10 px-4 rounded-xl border border-[#E5E9F0] bg-white text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="h-10 px-4 rounded-xl bg-[#111827] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#1F2937] cursor-pointer"
            >
              <Check className="w-4 h-4" />
              {editingId ? 'Mettre à jour' : 'Enregistrer'}
            </button>
          </div>
        </form>
      )}

      {/* Trend Chart Card */}
      <div className="bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[#111827]">
              Évolution — {activeMetric.label}
            </h3>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Sélectionnez une zone du corps pour visualiser la tendance
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 bg-[#F3F4F6] rounded-xl self-start sm:self-auto">
            {(
              [
                { id: '30d', label: '30 j' },
                { id: '90d', label: '90 j' },
                { id: '1y', label: '1 an' },
                { id: 'all', label: 'Tout' },
              ] as Array<{ id: RangeFilter; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`h-7 px-2.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  range === opt.id
                    ? 'bg-white text-[#111827] shadow-xs'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Metric selector buttons */}
        <div className="flex flex-wrap gap-1.5">
          {METRICS.map((m) => {
            const hasValues = entries.some(
              (e) => typeof e[m.key] === 'number' && (e[m.key] as number) > 0
            );
            const active = selectedMetric === m.key;
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => setSelectedMetric(m.key)}
                className={`h-8 px-3 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#111827] text-white border-[#111827]'
                    : hasValues
                    ? 'bg-white text-[#111827] border-[#E5E9F0] hover:bg-[#F7F8FA]'
                    : 'bg-[#F8FAFC] text-[#9CA3AF] border-[#E5E9F0] hover:text-[#4B5563]'
                }`}
              >
                {m.shortLabel}
              </button>
            );
          })}
        </div>

        {chartData.length >= 2 ? (
          <div className="h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 12, right: 12, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="measGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#0EA5E9" stopOpacity={0.26} />
                    <stop offset="100%" stopColor="#0EA5E9" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.22)" vertical={false} />
                <XAxis
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  padding={{ left: 10, right: 10 }}
                  minTickGap={22}
                  interval="preserveStartEnd"
                  tick={{ fontSize: 11, fill: '#6B7280' }}
                />
                <YAxis
                  domain={[(min: number) => Math.floor(min - 1), (max: number) => Math.ceil(max + 1)]}
                  axisLine={false}
                  tickLine={false}
                  width={42}
                  tick={{ fontSize: 11, fill: '#9CA3AF' }}
                />
                {chartAvg !== null && (
                  <ReferenceLine
                    y={chartAvg}
                    stroke="#64748B"
                    strokeDasharray="4 4"
                    strokeOpacity={0.55}
                    label={{
                      value: `Moy. ${chartAvg} ${unitLabel}`,
                      position: 'insideTopRight',
                      fontSize: 10,
                      fill: '#64748B',
                    }}
                  />
                )}
                <Tooltip
                  cursor={{ stroke: '#0EA5E9', strokeOpacity: 0.35, strokeWidth: 1.5 }}
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const pt = payload[0].payload as (typeof chartData)[number];
                    return (
                      <div className="rounded-xl border border-[#E5E9F0] bg-white px-3 py-2 shadow-md text-xs space-y-0.5">
                        <p className="font-semibold text-[#111827] font-mono tabular-nums">
                          {pt.value.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} {unitLabel}
                        </p>
                        <p className="text-[#6B7280]">{formatDateShort(pt.date)}</p>
                      </div>
                    );
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="value"
                  stroke="#0EA5E9"
                  strokeWidth={2.4}
                  fill="url(#measGrad)"
                  dot={
                    chartData.length <= 32
                      ? { r: chartData.length <= 14 ? 3.5 : 2.5, fill: '#0EA5E9', stroke: '#fff', strokeWidth: 1.5 }
                      : false
                  }
                  activeDot={{ r: 5.5, fill: '#0284C7', stroke: '#fff', strokeWidth: 2 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="py-10 text-center text-xs text-[#6B7280]">
            {chartData.length === 1
              ? `Ajoutez une deuxième mesure de ${activeMetric.label.toLowerCase()} pour afficher la courbe.`
              : `Aucune donnée pour ${activeMetric.label.toLowerCase()} sur cette période.`}
          </div>
        )}
      </div>

      {/* History list */}
      <div className="bg-white rounded-2xl border border-[#E5E9F0] p-5 space-y-3">
        <h3 className="text-base font-semibold text-[#111827]">Historique des mensurations</h3>

        {sortedDesc.length === 0 ? (
          <p className="text-xs text-[#6B7280] py-4">
            Aucun relevé enregistré pour le moment. Commencez par ajouter votre tour de taille, poitrine, bras ou cuisses.
          </p>
        ) : (
          <div className="divide-y divide-[#F1F4F8]">
            {sortedDesc.map((entry) => {
              const items = METRICS.filter(
                (m) => typeof entry[m.key] === 'number' && (entry[m.key] as number) > 0
              );
              return (
                <div
                  key={entry.id}
                  className="py-3 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1.5">
                    <p className="text-sm font-semibold text-[#111827] tabular-nums">
                      {formatDateShort(entry.date)}
                    </p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#374151] tabular-nums">
                      {items.map((m) => (
                        <span key={m.key}>
                          <span className="text-[#6B7280]">{m.shortLabel} :</span>{' '}
                          <span className="font-mono font-medium text-[#111827]">
                            {formatLengthFromCm(entry[m.key] as number, lengthUnit)}
                          </span>
                        </span>
                      ))}
                    </div>
                    {entry.note && (
                      <p className="text-xs italic text-[#6B7280]">{entry.note}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditForm(entry)}
                      aria-label="Modifier"
                      className="w-8 h-8 rounded-lg hover:bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] hover:text-[#111827] cursor-pointer"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteEntry(entry.id)}
                      aria-label="Supprimer"
                      className="w-8 h-8 rounded-lg hover:bg-[#FEF2F2] flex items-center justify-center text-[#9CA3AF] hover:text-[#DC3B2A] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
