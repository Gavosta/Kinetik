import { useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, WifiOff } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { getDesktopAPI, type DesktopUpdateState } from '../lib/desktopBridge';

const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes

export function AutoUpdateHandler() {
  const isOnline = useOnlineStatus();
  const desktopApi = getDesktopAPI();
  const [updatingNotice, setUpdatingNotice] = useState(false);
  const [desktopUpdate, setDesktopUpdate] = useState<DesktopUpdateState | null>(null);
  const autoAppliedRef = useRef(false);

  const {
    needRefresh: [needRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      if (!registration || desktopApi) return;
      const checkForUpdate = () => {
        if (navigator.onLine) {
          void registration.update().catch(() => {
            // ignore transient network failures
          });
        }
      };
      // Check periodically and whenever the user returns to the app
      window.setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS);
      window.addEventListener('focus', checkForUpdate);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          checkForUpdate();
        }
      });
    },
    onRegisterError() {
      // Service workers may be restricted in some preview iframes
    },
  });

  // Subscribe to native Windows auto-updater events when running inside Electron
  useEffect(() => {
    if (!desktopApi) return;
    let active = true;
    void desktopApi.getUpdateState().then((state) => {
      if (active) setDesktopUpdate(state);
    });
    const unsubscribe = desktopApi.onUpdateState((state) => {
      if (active) setDesktopUpdate(state);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [desktopApi]);

  // Automatically install & activate new web versions as soon as they are detected
  useEffect(() => {
    if (desktopApi) return;
    if (needRefresh && !autoAppliedRef.current) {
      autoAppliedRef.current = true;
      setUpdatingNotice(true);
      const timer = window.setTimeout(() => {
        void updateServiceWorker(true);
      }, 900);
      return () => window.clearTimeout(timer);
    }
  }, [desktopApi, needRefresh, updateServiceWorker]);

  useEffect(() => {
    if (!offlineReady) return;
    const timer = window.setTimeout(() => setOfflineReady(false), 3000);
    return () => window.clearTimeout(timer);
  }, [offlineReady, setOfflineReady]);

  return (
    <>
      {desktopApi && desktopUpdate?.status === 'downloading' && (
        <div
          role="status"
          className="fixed top-[calc(4rem+env(safe-area-inset-top,0px))] md:top-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-[#111827] text-white text-xs font-medium shadow-lg flex items-center gap-2 whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5 animate-pulse text-[#DC3B2A]" />
          Téléchargement de la mise à jour Windows… {desktopUpdate.progress ?? 0}%
        </div>
      )}

      {desktopApi && desktopUpdate?.status === 'downloaded' && (
        <div
          role="status"
          className="fixed top-[calc(4rem+env(safe-area-inset-top,0px))] md:top-20 left-1/2 -translate-x-1/2 z-50 pl-4 pr-2 py-2 rounded-xl bg-[#111827] text-white text-xs font-medium shadow-lg flex items-center gap-3 whitespace-nowrap"
        >
          <RefreshCw className="w-3.5 h-3.5 text-[#22C55E]" />
          <span>
            Mise à jour Windows{desktopUpdate.version ? ` v${desktopUpdate.version}` : ''} prête
          </span>
          <button
            type="button"
            onClick={() => void desktopApi.installUpdate()}
            className="h-7 px-3 rounded-lg bg-[#DC3B2A] hover:bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer transition-colors"
          >
            Redémarrer
          </button>
        </div>
      )}

      {!desktopApi && updatingNotice && (
        <div
          role="status"
          className="fixed top-[calc(4rem+env(safe-area-inset-top,0px))] md:top-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-[#111827] text-white text-xs font-medium shadow-lg flex items-center gap-2 whitespace-nowrap"
        >
          <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#DC3B2A]" />
          Mise à jour automatique en cours…
        </div>
      )}

      {!isOnline && (
        <div
          role="status"
          className="fixed bottom-20 md:bottom-6 left-4 z-40 px-3 py-1.5 rounded-xl bg-[#92400E] text-white text-xs font-medium shadow-md flex items-center gap-1.5"
        >
          <WifiOff className="w-3.5 h-3.5" />
          Mode hors ligne — données en cache
        </div>
      )}
    </>
  );
}
