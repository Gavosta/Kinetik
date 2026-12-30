import type {
  CardioSession,
  GlucoseEntry,
  UserProfile,
  WeightEntry,
  WorkoutSession,
} from '../types';
import { formatDateShort, formatDurationWords, formatWeight } from '../lib/utils';
import { displayGlucoseValue } from '../lib/bluetoothGlucose';

interface HealthReportPrintProps {
  profile: UserProfile;
  workouts: WorkoutSession[];
  cardio: CardioSession[];
  weights: WeightEntry[];
  glucose: GlucoseEntry[];
}

export function HealthReportPrint({
  profile,
  workouts,
  cardio,
  weights,
  glucose,
}: HealthReportPrintProps) {
  const unit = profile.unit;
  const glucoseUnit = profile.glucoseUnit ?? 'mmol/L';
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;

  const recentWorkouts = [...workouts]
    .filter((w) => new Date(w.endedAt).getTime() >= cutoff)
    .sort((a, b) => b.endedAt.localeCompare(a.endedAt));
  const recentCardio = [...cardio]
    .filter((c) => new Date(c.date).getTime() >= cutoff)
    .sort((a, b) => b.date.localeCompare(a.date));
  const recentWeights = [...weights]
    .filter((w) => new Date(w.date).getTime() >= cutoff)
    .sort((a, b) => b.date.localeCompare(a.date));
  const recentGlucose = [...glucose]
    .filter((g) => new Date(g.date).getTime() >= cutoff)
    .sort((a, b) => b.date.localeCompare(a.date));

  const totalVolumeKg = recentWorkouts.reduce((sum, w) => sum + (w.totalVolumeKg || 0), 0);
  const totalCardioMin = Math.round(
    recentCardio.reduce((sum, c) => sum + (c.durationSec || 0), 0) / 60
  );
  const latestWeight = recentWeights[0] ?? [...weights].sort((a, b) => b.date.localeCompare(a.date))[0];
  const avgGlucoseMgDl =
    recentGlucose.length > 0
      ? recentGlucose.reduce((sum, g) => sum + g.valueMgDl, 0) / recentGlucose.length
      : null;

  return (
    <div id="kinetik-health-report" className="hidden print:block text-[#111827] bg-white p-8 font-sans">
      <header className="flex items-start justify-between border-b-2 border-[#111827] pb-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Kinetik — Rapport Santé & Entraînement</h1>
          <p className="text-sm text-[#4B5563] mt-1">
            Profil : {profile.name} · Taille : {profile.heightCm} cm · Période : 30 derniers jours
          </p>
        </div>
        <p className="text-xs font-mono text-[#6B7280]">
          Édité le {new Date().toLocaleDateString('fr-FR')}
        </p>
      </header>

      <section className="grid grid-cols-4 gap-3 mb-6">
        <div className="border border-[#D1D5DB] rounded-lg p-3">
          <p className="text-[11px] uppercase text-[#6B7280]">Dernier poids</p>
          <p className="text-lg font-bold mt-1">
            {latestWeight ? formatWeight(latestWeight.weightKg, unit) : '—'}
          </p>
        </div>
        <div className="border border-[#D1D5DB] rounded-lg p-3">
          <p className="text-[11px] uppercase text-[#6B7280]">Glycémie moy.</p>
          <p className="text-lg font-bold mt-1">
            {avgGlucoseMgDl !== null
              ? `${displayGlucoseValue(avgGlucoseMgDl, glucoseUnit)} ${glucoseUnit}`
              : '—'}
          </p>
        </div>
        <div className="border border-[#D1D5DB] rounded-lg p-3">
          <p className="text-[11px] uppercase text-[#6B7280]">Musculation</p>
          <p className="text-lg font-bold mt-1">
            {recentWorkouts.length} séance{recentWorkouts.length > 1 ? 's' : ''}
          </p>
          <p className="text-[11px] text-[#6B7280]">{formatWeight(totalVolumeKg, unit)} cumulés</p>
        </div>
        <div className="border border-[#D1D5DB] rounded-lg p-3">
          <p className="text-[11px] uppercase text-[#6B7280]">Cardio</p>
          <p className="text-lg font-bold mt-1">{totalCardioMin} min</p>
          <p className="text-[11px] text-[#6B7280]">{recentCardio.length} séance{recentCardio.length > 1 ? 's' : ''}</p>
        </div>
      </section>

      {recentWeights.length > 0 && (
        <section className="mb-6">
          <h2 className="text-sm font-bold uppercase tracking-wide border-b border-[#E5E7EB] pb-1 mb-2">
            Pesées récentes ({Math.min(recentWeights.length, 12)})
          </h2>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="text-left text-[#6B7280] border-b border-[#E5E7EB]">
                <th className="py-1.5">Date</th>
                <th className="py-1.5">Poids</th>
                <th className="py-1.5">Masse grasse</th>
                <th className="py-1.5">Masse musculaire</th>
              </tr>
            </thead>
            <tbody>
              {recentWeights.slice(0, 12).map((w) => (
                <tr key={w.id} className="border-b border-[#F3F4F6]">
                  <td className="py-1">{formatDateShort(w.date)}</td>
                  <td className="py-1 font-mono">{formatWeight(w.weightKg, unit)}</td>
                  <td className="py-1 font-mono">{w.bodyFatPct !== undefined ? `${w.bodyFatPct}%` : '—'}</td>
                  <td className="py-1 font-mono">{w.muscleMassKg !== undefined ? formatWeight(w.muscleMassKg, unit) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {recentGlucose.length > 0 && (
        <section className="mb-6">
          <h2 className="text-sm font-bold uppercase tracking-wide border-b border-[#E5E7EB] pb-1 mb-2">
            Relevés de glycémie ({Math.min(recentGlucose.length, 15)})
          </h2>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="text-left text-[#6B7280] border-b border-[#E5E7EB]">
                <th className="py-1.5">Date</th>
                <th className="py-1.5">Valeur</th>
                <th className="py-1.5">Contexte</th>
              </tr>
            </thead>
            <tbody>
              {recentGlucose.slice(0, 15).map((g) => (
                <tr key={g.id} className="border-b border-[#F3F4F6]">
                  <td className="py-1">{formatDateShort(g.date)}</td>
                  <td className="py-1 font-mono">
                    {displayGlucoseValue(g.valueMgDl, glucoseUnit)} {glucoseUnit}
                  </td>
                  <td className="py-1">{g.mealContext ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {recentWorkouts.length > 0 && (
        <section className="mb-6">
          <h2 className="text-sm font-bold uppercase tracking-wide border-b border-[#E5E7EB] pb-1 mb-2">
            Séances musculation ({Math.min(recentWorkouts.length, 12)})
          </h2>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="text-left text-[#6B7280] border-b border-[#E5E7EB]">
                <th className="py-1.5">Date</th>
                <th className="py-1.5">Séance</th>
                <th className="py-1.5">Durée</th>
                <th className="py-1.5">Volume</th>
              </tr>
            </thead>
            <tbody>
              {recentWorkouts.slice(0, 12).map((w) => (
                <tr key={w.id} className="border-b border-[#F3F4F6]">
                  <td className="py-1">{formatDateShort(w.endedAt)}</td>
                  <td className="py-1">{w.name}</td>
                  <td className="py-1 font-mono">{formatDurationWords(w.durationSec)}</td>
                  <td className="py-1 font-mono">{formatWeight(w.totalVolumeKg, unit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {recentCardio.length > 0 && (
        <section>
          <h2 className="text-sm font-bold uppercase tracking-wide border-b border-[#E5E7EB] pb-1 mb-2">
            Séances cardio ({Math.min(recentCardio.length, 12)})
          </h2>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="text-left text-[#6B7280] border-b border-[#E5E7EB]">
                <th className="py-1.5">Date</th>
                <th className="py-1.5">Activité</th>
                <th className="py-1.5">Durée</th>
                <th className="py-1.5">Calories</th>
              </tr>
            </thead>
            <tbody>
              {recentCardio.slice(0, 12).map((c) => (
                <tr key={c.id} className="border-b border-[#F3F4F6]">
                  <td className="py-1">{formatDateShort(c.date)}</td>
                  <td className="py-1">{c.activity}</td>
                  <td className="py-1 font-mono">{formatDurationWords(c.durationSec)}</td>
                  <td className="py-1 font-mono">{c.calories ? `${c.calories} kcal` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
