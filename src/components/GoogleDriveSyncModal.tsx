import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudOff,
  CloudUpload,
  Loader2,
  LogOut,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { GoogleDriveUser } from '../lib/googleAuth';
import type { DriveFileMeta, DriveSyncPayload } from '../lib/googleDriveSync';
import { formatDateShort, formatTimeAmPm } from '../lib/utils';
import type { TimeFormat } from '../types';

type ConfirmAction = null | 'restore-local' | 'delete-drive';

export interface GoogleDriveSyncPanelProps {
  user: GoogleDriveUser | null;
  hasActiveToken: boolean;
  isOnline?: boolean;
  pendingSync?: boolean;
  isSigningIn: boolean;
  isBusy: boolean;
  syncState?: 'idle' | 'syncing' | 'synced' | 'error';
  remoteFile: DriveFileMeta | null;
  lastSyncedAt: string | null;
  error: string | null;
  autoSyncEnabled: boolean;
  localSummary: {
    workouts: number;
    cardio: number;
    pedometer?: number;
    weights: number;
    glucose?: number;
    measurements?: number;
    photos?: number;
    bookmarks: number;
    customExercises: number;
  };
  onSignIn: () => void;
  onQuickSync?: () => void;
  onSignOut: () => void;
  onCheckRemote: () => void;
  onUploadToDrive: () => Promise<void>;
  onRestoreFromDrive: () => Promise<DriveSyncPayload | null>;
  onDeleteRemote: () => Promise<void>;
  onToggleAutoSync: (next: boolean) => void;
  timeFormat?: TimeFormat;
}

interface GoogleDriveSyncModalProps extends GoogleDriveSyncPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

function formatDateTime(iso: string | null | undefined, timeFormat?: TimeFormat): string {
  if (!iso) return 'Jamais';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Inconnue';
  return `${formatDateShort(iso)} à ${formatTimeAmPm(d, { format: timeFormat })}`;
}

export function GoogleDriveSyncPanel({
  user,
  hasActiveToken,
  isOnline = true,
  pendingSync = false,
  isSigningIn,
  isBusy,
  remoteFile,
  lastSyncedAt,
  error,
  autoSyncEnabled,
  localSummary,
  onSignIn,
  onSignOut,
  onCheckRemote,
  onUploadToDrive,
  onRestoreFromDrive,
  onDeleteRemote,
  onToggleAutoSync,
  timeFormat,
}: GoogleDriveSyncPanelProps) {
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const isConnected = Boolean(user && hasActiveToken);

  const handleConfirm = async () => {
    const action = confirmAction;
    setConfirmAction(null);
    if (action === 'restore-local') {
      await onRestoreFromDrive();
    } else if (action === 'delete-drive') {
      await onDeleteRemote();
    }
  };

  return (
    <div className="space-y-4">
          {!isOnline && (
            <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] flex items-start gap-2">
              <CloudOff className="w-4 h-4 shrink-0 mt-0.5" />
              <p>
                Aucune connexion Wi-Fi ou mobile détectée. Vos ajouts, modifications, suppressions et photos sont conservés en <span className="font-semibold">cache local</span> et seront synchronisés automatiquement dès le retour du réseau.
              </p>
            </div>
          )}

          {isOnline && pendingSync && (
            <div className="p-3 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#1E3A8A] flex items-start gap-2">
              <Cloud className="w-4 h-4 shrink-0 mt-0.5" />
              <p>
                {isConnected
                  ? 'Des modifications locales sont en attente de synchronisation vers Google Drive.'
                  : 'Des données sont sauvegardées en cache local en attendant la configuration de Google Drive.'}
              </p>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B] flex items-start gap-2 min-w-0 overflow-hidden">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0 flex-1">
                <p className="break-words [overflow-wrap:anywhere]">{error}</p>
              </div>
            </div>
          )}

          {!isConnected ? (
            <div className="space-y-4">
              <p className="text-sm text-[#374151] leading-relaxed">
                Connectez votre compte Google pour sauvegarder et synchroniser automatiquement toutes vos données
                (<span className="font-medium">profil, séances, cardio, podomètre, poids, glycémie, photos, favoris et exercices personnalisés</span>)
                dans votre dossier <span className="font-medium">Kinetik</span> sur Google Drive.
              </p>

              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3 text-xs text-[#4B5563] space-y-1">
                <p className="font-medium text-[#111827]">Données locales actuelles</p>
                <p className="tabular-nums">
                  {localSummary.workouts} séance{localSummary.workouts > 1 ? 's' : ''} ·{' '}
                  {localSummary.cardio} cardio · {localSummary.pedometer ?? 0} podomètre ·{' '}
                  {localSummary.weights} pesée{localSummary.weights > 1 ? 's' : ''} ·{' '}
                  {localSummary.glucose ?? 0} glycémie{(localSummary.glucose ?? 0) > 1 ? 's' : ''} ·{' '}
                  {localSummary.measurements ?? 0} mensuration{(localSummary.measurements ?? 0) > 1 ? 's' : ''} ·{' '}
                  {localSummary.photos ?? 0} photo{(localSummary.photos ?? 0) > 1 ? 's' : ''}
                </p>
              </div>

              {user && (
                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#F8FAFC] border border-[#E5E9F0]">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827] truncate">
                      {user.displayName || 'Compte Google'}
                    </p>
                    <p className="text-xs text-[#6B7280] truncate">{user.email}</p>
                  </div>
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="h-8 px-2.5 rounded-lg border border-[#E5E9F0] bg-white hover:bg-[#F3F4F6] text-xs font-medium text-[#374151] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Déconnecter
                  </button>
                </div>
              )}

              {/* Official-style Sign in with Google button */}
              <button
                type="button"
                disabled={isSigningIn}
                onClick={onSignIn}
                className="w-full h-11 px-4 rounded-xl bg-white hover:bg-[#F8FAFC] border border-[#D1D5DB] text-[#1F2937] text-sm font-medium shadow-xs transition-colors flex items-center justify-center gap-3 cursor-pointer disabled:opacity-60"
              >
                {isSigningIn ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#4B5563]" />
                ) : (
                  <svg className="w-5 h-5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                )}
                <span>{user ? 'Réactiver Google Drive' : 'Se connecter avec Google'}</span>
              </button>

              <p className="text-[11px] text-[#6B7280] text-center">
                {user
                  ? 'Votre compte reste mémorisé. Sur navigateur web, Google exige une réautorisation après ~1 h d’inactivité.'
                  : 'L’application accède uniquement aux fichiers créés par Kinetik dans votre Google Drive, avec votre autorisation.'}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Connected account info */}
              <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#F8FAFC] border border-[#E5E9F0]">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#111827] truncate">
                    {user?.displayName || 'Compte Google'}
                  </p>
                  <p className="text-xs text-[#6B7280] truncate">{user?.email}</p>
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="h-8 px-2.5 rounded-lg border border-[#E5E9F0] bg-white hover:bg-[#F3F4F6] text-xs font-medium text-[#374151] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Déconnecter
                </button>
              </div>

              {/* Remote backup status */}
              <div className="rounded-xl border border-[#E5E9F0] p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#111827]">
                    Sauvegarde Drive (<span className="font-mono">Kinetik/kinetik-sync.json</span>)
                  </span>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={onCheckRemote}
                    title="Actualiser"
                    className="p-1 rounded-md hover:bg-[#F3F4F6] text-[#6B7280] cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                  </button>
                </div>
                {remoteFile ? (
                  <div className="flex items-center gap-2 text-xs text-[#15803D]">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Modifiée le {formatDateTime(remoteFile.modifiedTime, timeFormat)}</span>
                  </div>
                ) : (
                  <p className="text-xs text-[#6B7280]">
                    Aucune sauvegarde trouvée sur Google Drive pour le moment.
                  </p>
                )}
                {lastSyncedAt && (
                  <p className="text-[11px] text-[#6B7280]">
                    Dernière synchronisation locale : {formatDateTime(lastSyncedAt, timeFormat)}
                  </p>
                )}
              </div>

              {/* Actions */}
              {confirmAction ? (
                <div className="rounded-xl bg-[#FFFBEB] border border-[#FDE68A] p-3.5 space-y-3">
                  <p className="text-xs font-medium text-[#92400E] leading-relaxed">
                    {confirmAction === 'restore-local' &&
                      'Restaurer la sauvegarde Google Drive ? Cela remplacera vos données locales actuelles (profil, séances, cardio, poids et favoris).'}
                    {confirmAction === 'delete-drive' &&
                      'Supprimer définitivement le fichier Kinetik/kinetik-sync.json de votre Google Drive ?'}
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmAction(null)}
                      className="h-8 px-3 rounded-lg border border-[#D1D5DB] bg-white text-xs font-medium text-[#374151] hover:bg-[#F9FAFB] cursor-pointer"
                    >
                      Annuler
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleConfirm}
                      className={`h-8 px-3 rounded-lg text-xs font-medium text-white cursor-pointer disabled:opacity-60 ${
                        confirmAction === 'delete-drive'
                          ? 'bg-[#DC2626] hover:bg-[#B91C1C]'
                          : 'bg-[#111827] hover:bg-[#1F2937]'
                      }`}
                    >
                      Confirmer
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onUploadToDrive()}
                    className="w-full h-10 px-4 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {isBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CloudUpload className="w-4 h-4" />
                    )}
                    {remoteFile ? 'Synchroniser vers Google Drive' : 'Créer la sauvegarde Google Drive'}
                  </button>

                  {remoteFile && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmAction('restore-local')}
                        className="h-9 px-3 rounded-xl border border-[#D1D5DB] bg-white hover:bg-[#F9FAFB] text-xs font-medium text-[#111827] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <CloudDownload className="w-3.5 h-3.5" />
                        Restaurer
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmAction('delete-drive')}
                        className="h-9 px-3 rounded-xl border border-[#FECACA] bg-white hover:bg-[#FEF2F2] text-xs font-medium text-[#B91C1C] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Supprimer Drive
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Auto-sync toggle */}
              <label className="flex items-center justify-between gap-3 pt-2 border-t border-[#E5E9F0] cursor-pointer">
                <div>
                  <p className="text-xs font-medium text-[#111827]">
                    Synchronisation automatique
                  </p>
                  <p className="text-[11px] text-[#6B7280]">
                    Synchronise automatiquement chaque modification, ajout, suppression et photo (dossier <span className="font-mono">Kinetik/photos</span>).
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={autoSyncEnabled}
                  disabled={!remoteFile}
                  onChange={(e) => onToggleAutoSync(e.target.checked)}
                  className="w-4 h-4 accent-[#DC3B2A] rounded cursor-pointer disabled:opacity-40"
                />
              </label>
            </div>
          )}
    </div>
  );
}

export function GoogleDriveSyncModal({ isOpen, onClose, ...panelProps }: GoogleDriveSyncModalProps) {
  if (!isOpen) return null;
  const isConnected = Boolean(panelProps.user && panelProps.hasActiveToken);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white border border-[#E5E9F0] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E5E9F0] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#F3F4F6] text-[#111827] flex items-center justify-center shrink-0">
              {isConnected ? (
                <Cloud className="w-5 h-5 text-[#16A34A]" />
              ) : (
                <CloudOff className="w-5 h-5 text-[#6B7280]" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#111827] leading-tight">
                Synchronisation Google Drive
              </h2>
              <p className="text-xs text-[#6B7280] truncate">
                Google Drive uniquement — aucune autre base externe
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="w-8 h-8 rounded-lg hover:bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5">
          <GoogleDriveSyncPanel {...panelProps} />
        </div>
      </div>
    </div>
  );
}
