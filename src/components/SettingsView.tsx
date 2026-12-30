import { useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Cloud,
  CloudOff,
  CloudUpload,
  Database,
  Download,
  FileText,
  HardDriveDownload,
  HardDriveUpload,
  Loader2,
  Moon,
  RefreshCw,
  Ruler,
  Scale,
  Smartphone,
  Sun,
  Tag,
} from 'lucide-react';
import type {
  DistanceUnit,
  LengthUnit,
  ThemePreference,
  TimeFormat,
  UserProfile,
} from '../types';
import type { CacheMeta } from '../lib/dataCache';
import { formatDateShort, formatTimeAmPm } from '../lib/utils';
import { GoogleDriveSyncPanel, type GoogleDriveSyncPanelProps } from './GoogleDriveSyncModal';

interface SettingsViewProps {
  profile: UserProfile;
  currentVersion: string;
  onChangeUnit: (unit: 'kg' | 'lbs') => void;
  onChangeDistanceUnit: (unit: DistanceUnit) => void;
  onChangeLengthUnit: (unit: LengthUnit) => void;
  onChangeTimeFormat: (format: TimeFormat) => void;
  onChangeTheme?: (theme: ThemePreference) => void;
  onExportLocalBackup?: () => void;
  onImportLocalBackup?: (file: File) => Promise<void>;
  onPrintHealthReport?: () => void;
  onOpenReleaseNotes: () => void;
  driveProps: GoogleDriveSyncPanelProps;
  cacheMeta: CacheMeta | null;
  onRefreshCache: () => void;
}

type UpdateCheckState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'up-to-date'; message: string }
  | {
      status: 'update-available';
      latestVersion: string;
      releaseUrl: string;
      apkUrl?: string;
      message: string;
    }
  | { status: 'error'; message: string };

const GITHUB_LATEST_RELEASE_URL = 'https://api.github.com/repos/Gavosta/Kinetik/releases/latest';

function parseSemver(raw: string): [number, number, number] | null {
  const m = raw.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function isNewerVersion(candidate: string, current: string): boolean {
  const a = parseSemver(candidate);
  const b = parseSemver(current);
  if (!a || !b) return false;
  if (a[0] !== b[0]) return a[0] > b[0];
  if (a[1] !== b[1]) return a[1] > b[1];
  return a[2] > b[2];
}

function formatCacheTime(iso: string | undefined, timeFormat?: TimeFormat): string {
  if (!iso) return 'En attente';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'En attente';
  return `${formatDateShort(iso)} à ${formatTimeAmPm(d, { format: timeFormat })}`;
}

export function SettingsView({
  profile,
  currentVersion,
  onChangeUnit,
  onChangeDistanceUnit,
  onChangeLengthUnit,
  onChangeTimeFormat,
  onChangeTheme,
  onExportLocalBackup,
  onImportLocalBackup,
  onPrintHealthReport,
  onOpenReleaseNotes,
  driveProps,
  cacheMeta,
  onRefreshCache,
}: SettingsViewProps) {
  const [updateState, setUpdateState] = useState<UpdateCheckState>({ status: 'idle' });
  const [importingBackup, setImportingBackup] = useState(false);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const isDriveConnected = Boolean(driveProps.user && driveProps.hasActiveToken);
  const distanceUnit: DistanceUnit = profile.distanceUnit ?? 'm';
  const lengthUnit: LengthUnit = profile.lengthUnit ?? 'cm';
  const timeFormat: TimeFormat = profile.timeFormat ?? '24h';
  const theme: ThemePreference = profile.theme ?? 'light';

  const handleCheckUpdates = async () => {
    setUpdateState({ status: 'checking' });

    let swUpdateFound = false;
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          await reg.update();
          if (reg.waiting || reg.installing) {
            swUpdateFound = true;
          }
        }
      }
    } catch {
      // Service workers may be unavailable in some preview frames
    }

    try {
      const res = await fetch(GITHUB_LATEST_RELEASE_URL, {
        headers: { Accept: 'application/vnd.github+json' },
      });

      if (res.status === 404) {
        setUpdateState({
          status: 'up-to-date',
          message: swUpdateFound
            ? 'Une mise à jour de l’application est en cours de téléchargement et sera appliquée automatiquement.'
            : `Vous utilisez la version actuelle (v${currentVersion}). Aucune nouvelle release GitHub publiée pour le moment.`,
        });
        return;
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const data = (await res.json()) as {
        tag_name?: string;
        html_url?: string;
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      };

      const latestTag = data.tag_name || `v${currentVersion}`;
      const latestVersion = latestTag.replace(/^v/i, '');
      const apkAsset = data.assets?.find((a) => (a.name || '').toLowerCase().endsWith('.apk'));

      if (isNewerVersion(latestVersion, currentVersion)) {
        setUpdateState({
          status: 'update-available',
          latestVersion,
          releaseUrl: data.html_url || 'https://github.com/Gavosta/Kinetik/releases/latest',
          apkUrl: apkAsset?.browser_download_url,
          message: `Nouvelle version v${latestVersion} disponible sur GitHub.`,
        });
      } else if (swUpdateFound) {
        setUpdateState({
          status: 'up-to-date',
          message: 'Une mise à jour de l’application web est prête et va s’installer automatiquement.',
        });
      } else {
        setUpdateState({
          status: 'up-to-date',
          message: `Votre application est à jour (v${currentVersion}).`,
        });
      }
    } catch {
      setUpdateState(
        swUpdateFound
          ? {
              status: 'up-to-date',
              message: 'Une mise à jour est en cours d’installation automatique.',
            }
          : {
              status: 'error',
              message:
                'Impossible de vérifier les mises à jour GitHub pour le moment. Vérifiez votre connexion internet.',
            }
      );
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#111827]">
          Paramètres
        </h1>
      </div>

      {/* Theme Card: Light / Dark / System */}
      {onChangeTheme && (
        <section className="bg-white rounded-2xl border border-[#E5E9F0] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#F1F4FB] text-[#111827] flex items-center justify-center shrink-0">
              {theme === 'dark' ? <Moon className="w-5 h-5" /> : <Sun className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#111827]">Apparence</h2>
              <p className="text-sm text-[#6B7280] mt-0.5">
                Choisissez le thème clair, sombre (confortable en salle) ou automatique selon l’appareil.
              </p>
            </div>
          </div>

          <div
            role="group"
            aria-label="Thème de l’application"
            className="inline-flex items-center gap-1 p-1 bg-[#F3F4F6] border border-[#E5E9F0] rounded-xl shrink-0 self-start sm:self-center"
          >
            {([
              ['light', 'Clair'],
              ['dark', 'Sombre'],
              ['system', 'Système'],
            ] as const).map(([value, label]) => {
              const active = theme === value;
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => onChangeTheme(value)}
                  className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#111827] text-white shadow-xs'
                      : 'text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Units Card: kg / lbs */}
      <section className="bg-white rounded-2xl border border-[#E5E9F0] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#F1F4FB] text-[#111827] flex items-center justify-center shrink-0">
            <Scale className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[#111827]">Unité de poids</h2>
            <p className="text-sm text-[#6B7280] mt-0.5">
              Appliquée à la balance, aux séances de musculation, au tableau de bord et aux photos.
            </p>
          </div>
        </div>

        <div
          role="group"
          aria-label="Unité de poids"
          className="inline-flex items-center gap-1 p-1 bg-[#F3F4F6] border border-[#E5E9F0] rounded-xl shrink-0 self-start sm:self-center"
        >
          {([
            ['kg', 'Kilogrammes (kg)'],
            ['lbs', 'Livres (lbs)'],
          ] as const).map(([value, label]) => {
            const active = profile.unit === value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => onChangeUnit(value)}
                className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#111827] text-white shadow-xs'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Units Card: m / pied */}
      <section className="bg-white rounded-2xl border border-[#E5E9F0] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#F1F4FB] text-[#111827] flex items-center justify-center shrink-0">
            <Ruler className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[#111827]">Unité de distance</h2>
            <p className="text-sm text-[#6B7280] mt-0.5">
              Appliquée à la distance parcourue lors de la calibration de la foulée.
            </p>
          </div>
        </div>

        <div
          role="group"
          aria-label="Unité de distance"
          className="inline-flex items-center gap-1 p-1 bg-[#F3F4F6] border border-[#E5E9F0] rounded-xl shrink-0 self-start sm:self-center"
        >
          {([
            ['m', 'Mètres (m)'],
            ['ft', 'Pieds (pi)'],
          ] as const).map(([value, label]) => {
            const active = distanceUnit === value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => onChangeDistanceUnit(value)}
                className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#111827] text-white shadow-xs'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Units Card: cm / pouces */}
      <section className="bg-white rounded-2xl border border-[#E5E9F0] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#F1F4FB] text-[#111827] flex items-center justify-center shrink-0">
            <Ruler className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[#111827]">Unité de longueur</h2>
            <p className="text-sm text-[#6B7280] mt-0.5">
              Appliquée à la foulée du podomètre et à la taille (balance / IMC).
            </p>
          </div>
        </div>

        <div
          role="group"
          aria-label="Unité de longueur"
          className="inline-flex items-center gap-1 p-1 bg-[#F3F4F6] border border-[#E5E9F0] rounded-xl shrink-0 self-start sm:self-center"
        >
          {([
            ['cm', 'Centimètres (cm)'],
            ['in', 'Pouces (po)'],
          ] as const).map(([value, label]) => {
            const active = lengthUnit === value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => onChangeLengthUnit(value)}
                className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#111827] text-white shadow-xs'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Time Format Card: 24h / 12h (always with AM/PM) */}
      <section className="bg-white rounded-2xl border border-[#E5E9F0] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#F1F4FB] text-[#111827] flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[#111827]">Format de l’heure</h2>
            <p className="text-sm text-[#6B7280] mt-0.5">
              AM et PM sont toujours affichés, que vous choisissiez le format 24h ou 12h.
            </p>
          </div>
        </div>

        <div
          role="group"
          aria-label="Format de l’heure"
          className="inline-flex items-center gap-1 p-1 bg-[#F3F4F6] border border-[#E5E9F0] rounded-xl shrink-0 self-start sm:self-center"
        >
          {([
            ['24h', '24h (21:04 PM)'],
            ['12h', '12h (09:04 PM)'],
          ] as const).map(([value, label]) => {
            const active = timeFormat === value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => onChangeTimeFormat(value)}
                className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#111827] text-white shadow-xs'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Google Drive Sync Card */}
      <section className="bg-white rounded-2xl border border-[#E5E9F0] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-[#E5E9F0]">
          <div className="flex items-start gap-3.5">
            <div
              className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                isDriveConnected
                  ? 'bg-[#DCFCE7] text-[#15803D]'
                  : 'bg-[#F1F4FB] text-[#6B7280]'
              }`}
            >
              {isDriveConnected ? <Cloud className="w-5 h-5" /> : <CloudOff className="w-5 h-5" />}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-[#111827]">
                  Synchronisation Google Drive
                </h2>
                {driveProps.isOnline === false ? (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
                    Hors ligne · cache local
                  </span>
                ) : isDriveConnected && driveProps.autoSyncEnabled ? (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A] animate-pulse" />
                    {driveProps.syncState === 'syncing'
                      ? 'Synchro…'
                      : driveProps.pendingSync
                      ? 'En attente de synchro'
                      : 'Auto-sync active'}
                  </span>
                ) : driveProps.pendingSync ? (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]">
                    En attente de configuration
                  </span>
                ) : null}
              </div>
              <p className="text-sm text-[#6B7280] mt-0.5">
                Sauvegarde automatique dans <span className="font-mono text-[#111827]">Kinetik</span> dès qu’un compte et une connexion sont disponibles.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={driveProps.isBusy || driveProps.isSigningIn}
            onClick={() =>
              driveProps.onQuickSync ? driveProps.onQuickSync() : driveProps.onSignIn()
            }
            className="h-10 px-4 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            {driveProps.isBusy || driveProps.isSigningIn ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CloudUpload className="w-4 h-4" />
            )}
            Synchroniser avec Google Drive
          </button>
        </div>

        <GoogleDriveSyncPanel {...driveProps} />
      </section>

      {/* Local Offline Cache Card */}
      <section className="bg-white rounded-2xl border border-[#E5E9F0] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
            <Database className="w-5 h-5" />
          </div>
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-[#111827]">Cache local hors ligne</h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]">
                Actif
              </span>
              {driveProps.pendingSync && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]">
                  Synchro différée
                </span>
              )}
            </div>
            <p className="text-xs text-[#4B5563]">
              Conservé en attente de la configuration Google Drive ou du retour du Wi-Fi / réseau mobile.
            </p>
            <p className="text-sm text-[#6B7280]">
              Dernière mise en cache :{' '}
              <span className="font-medium text-[#111827] tabular-nums">
                {formatCacheTime(cacheMeta?.cachedAt, timeFormat)}
              </span>
            </p>
            {cacheMeta && (
              <p className="text-xs text-[#6B7280] tabular-nums">
                {cacheMeta.counts.workouts} séance{cacheMeta.counts.workouts > 1 ? 's' : ''} ·{' '}
                {cacheMeta.counts.cardio} cardio · {cacheMeta.counts.pedometer} podomètre ·{' '}
                {cacheMeta.counts.weights} pesée{cacheMeta.counts.weights > 1 ? 's' : ''} ·{' '}
                {cacheMeta.counts.glucose} glycémie{cacheMeta.counts.glucose > 1 ? 's' : ''} ·{' '}
                {cacheMeta.counts.measurements ?? 0} mensuration{(cacheMeta.counts.measurements ?? 0) > 1 ? 's' : ''} ·{' '}
                {cacheMeta.counts.photos} photo{cacheMeta.counts.photos > 1 ? 's' : ''}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onRefreshCache}
          className="h-10 px-3.5 rounded-xl border border-[#E5E9F0] bg-white hover:bg-[#F7F8FA] text-xs sm:text-sm font-medium text-[#111827] inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
        >
          <RefreshCw className="w-4 h-4 text-[#6B7280]" />
          Mettre à jour le cache
        </button>
      </section>

      {/* Local JSON Backup & Printable Health Report */}
      {(onExportLocalBackup || onImportLocalBackup || onPrintHealthReport) && (
        <section className="bg-white rounded-2xl border border-[#E5E9F0] p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#F1F4FB] text-[#111827] flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#111827]">Sauvegarde locale & Rapport PDF</h2>
              <p className="text-sm text-[#6B7280] mt-0.5">
                Exportez ou restaurez toutes vos données au format JSON, ou imprimez un bilan santé des 30 derniers jours.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onExportLocalBackup && (
              <button
                type="button"
                onClick={onExportLocalBackup}
                className="h-10 px-4 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white text-xs sm:text-sm font-medium inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <HardDriveDownload className="w-4 h-4" />
                Exporter JSON
              </button>
            )}
            {onImportLocalBackup && (
              <>
                <input
                  ref={backupInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    setImportingBackup(true);
                    void onImportLocalBackup(file).finally(() => setImportingBackup(false));
                  }}
                />
                <button
                  type="button"
                  disabled={importingBackup}
                  onClick={() => backupInputRef.current?.click()}
                  className="h-10 px-4 rounded-xl border border-[#E5E9F0] bg-white hover:bg-[#F7F8FA] text-[#111827] text-xs sm:text-sm font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  {importingBackup ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <HardDriveUpload className="w-4 h-4 text-[#6B7280]" />
                  )}
                  Importer JSON
                </button>
              </>
            )}
            {onPrintHealthReport && (
              <button
                type="button"
                onClick={onPrintHealthReport}
                className="h-10 px-4 rounded-xl border border-[#E5E9F0] bg-white hover:bg-[#F7F8FA] text-[#111827] text-xs sm:text-sm font-medium inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <FileText className="w-4 h-4 text-[#6B7280]" />
                Rapport santé (PDF)
              </button>
            )}
          </div>
        </section>
      )}

      {/* Updates & Version Card */}
      <section className="bg-white rounded-2xl border border-[#E5E9F0] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#F1F4FB] text-[#111827] flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#111827]">Mises à jour</h2>
              <p className="text-sm text-[#6B7280] mt-0.5">
                Version installée :{' '}
                <span className="font-mono font-semibold text-[#111827]">v{currentVersion}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={updateState.status === 'checking'}
              onClick={() => void handleCheckUpdates()}
              className="h-10 px-4 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white text-xs sm:text-sm font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              {updateState.status === 'checking' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4" />
              )}
              Rechercher une mise à jour
            </button>
            <button
              type="button"
              onClick={onOpenReleaseNotes}
              className="h-10 px-3.5 rounded-xl border border-[#E5E9F0] bg-white hover:bg-[#F7F8FA] text-xs sm:text-sm font-medium text-[#111827] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Tag className="w-4 h-4 text-[#6B7280]" />
              Nouveautés
            </button>
          </div>
        </div>

        {updateState.status === 'up-to-date' && (
          <div className="p-3.5 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-xs text-[#166534] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{updateState.message}</span>
          </div>
        )}

        {updateState.status === 'update-available' && (
          <div className="p-4 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="text-xs text-[#1E3A8A] space-y-0.5">
              <p className="font-semibold">{updateState.message}</p>
              <p>Téléchargez le nouvel APK Android ou consultez la release sur GitHub.</p>
            </div>
            <a
              href={updateState.apkUrl || updateState.releaseUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="h-9 px-3.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {updateState.apkUrl ? `Télécharger APK v${updateState.latestVersion}` : 'Voir la release'}
            </a>
          </div>
        )}

        {updateState.status === 'error' && (
          <div className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
            {updateState.message}
          </div>
        )}
      </section>
    </div>
  );
}
