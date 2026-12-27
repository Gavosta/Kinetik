import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bluetooth, Loader2, RefreshCw, Signal, X } from 'lucide-react';
import type { ScanResult } from '@capacitor-community/bluetooth-le';
import {
  type DiscoveredBleDevice,
  formatNativeBleError,
  startNativeBleScan,
} from '../lib/nativeBluetooth';

interface NativeBlePickerModalProps {
  isOpen: boolean;
  title: string;
  subtitle: string;
  emptyHint: string;
  matchDevice: (result: ScanResult) => boolean;
  onSelect: (device: DiscoveredBleDevice) => void;
  onClose: () => void;
}

function signalQuality(rssi?: number): { label: string; tone: string } {
  if (rssi === undefined) return { label: '—', tone: 'text-[#9CA3AF]' };
  if (rssi >= -65) return { label: 'Fort', tone: 'text-[#15803D]' };
  if (rssi >= -80) return { label: 'Moyen', tone: 'text-[#B45309]' };
  return { label: 'Faible', tone: 'text-[#6B7280]' };
}

export function NativeBlePickerModal({
  isOpen,
  title,
  subtitle,
  emptyHint,
  matchDevice,
  onSelect,
  onClose,
}: NativeBlePickerModalProps) {
  const [devices, setDevices] = useState<DiscoveredBleDevice[]>([]);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const stopRef = useRef<(() => Promise<void>) | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const matchRef = useRef(matchDevice);
  matchRef.current = matchDevice;

  const stopScan = async () => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    const stopper = stopRef.current;
    stopRef.current = null;
    setScanning(false);
    if (stopper) {
      await stopper();
    }
  };

  const runScan = async () => {
    await stopScan();
    setError(null);
    setDevices([]);
    setScanning(true);

    try {
      const stop = await startNativeBleScan({
        matchDevice: (result) => matchRef.current(result),
        onDevice: (found) => {
          setDevices((prev) => {
            const idx = prev.findIndex((d) => d.deviceId === found.deviceId);
            if (idx >= 0) {
              const updated = [...prev];
              const existing = updated[idx];
              updated[idx] = {
                ...existing,
                name: existing.name.startsWith('Appareil BLE') ? found.name : existing.name,
                rssi: found.rssi ?? existing.rssi,
                matched: existing.matched || found.matched,
                uuids: Array.from(new Set([...existing.uuids, ...found.uuids])),
              };
              return updated;
            }
            return [...prev, found];
          });
        },
        onError: (err) => {
          setScanning(false);
          setError(formatNativeBleError(err));
        },
      });
      stopRef.current = stop;
      timeoutRef.current = window.setTimeout(() => {
        void stopScan();
      }, 15_000);
    } catch (err) {
      setScanning(false);
      setError(formatNativeBleError(err));
    }
  };

  useEffect(() => {
    if (!isOpen) {
      void stopScan();
      return;
    }
    setShowAll(false);
    void runScan();
    return () => {
      void stopScan();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const visibleDevices = useMemo(() => {
    const filtered = showAll ? devices : devices.filter((d) => d.matched);
    return [...filtered].sort((a, b) => {
      if (a.matched !== b.matched) return a.matched ? -1 : 1;
      return (b.rssi ?? -100) - (a.rssi ?? -100);
    });
  }, [devices, showAll]);

  const hiddenCount = devices.length - devices.filter((d) => d.matched).length;

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[85vh] rounded-t-3xl sm:rounded-2xl bg-white border border-[#E5E9F0] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E5E9F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#F1F4FB] text-[#111827] flex items-center justify-center shrink-0">
              <Bluetooth className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#111827] leading-tight">{title}</h2>
              <p className="text-xs text-[#6B7280] truncate">{subtitle}</p>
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

        <div className="p-4 overflow-y-auto space-y-3 flex-1">
          {error && (
            <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 text-xs text-[#6B7280]">
            <span className="inline-flex items-center gap-1.5">
              {scanning ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#111827]" />
                  <span>Recherche Bluetooth directe en cours…</span>
                </>
              ) : (
                <span>
                  {visibleDevices.length} appareil{visibleDevices.length > 1 ? 's' : ''} affiché
                  {visibleDevices.length > 1 ? 's' : ''}
                </span>
              )}
            </span>

            <button
              type="button"
              onClick={() => void runScan()}
              className="h-8 px-2.5 rounded-lg border border-[#E5E9F0] bg-white hover:bg-[#F7F8FA] text-[#111827] font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
              Actualiser
            </button>
          </div>

          {visibleDevices.length === 0 ? (
            <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-5 text-center space-y-2">
              <p className="text-sm font-medium text-[#111827]">
                {scanning ? 'Scan en cours…' : 'Aucun appareil détecté'}
              </p>
              <p className="text-xs text-[#6B7280] leading-relaxed">{emptyHint}</p>
            </div>
          ) : (
            <div className="divide-y divide-[#F1F4F8] rounded-xl border border-[#E5E9F0] overflow-hidden">
              {visibleDevices.map((device) => {
                const sig = signalQuality(device.rssi);
                return (
                  <button
                    key={device.deviceId}
                    type="button"
                    onClick={async () => {
                      await stopScan();
                      onSelect(device);
                    }}
                    className="w-full px-4 py-3 bg-white hover:bg-[#F7F8FA] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#111827] truncate">{device.name}</p>
                      <p className="text-[11px] font-mono text-[#6B7280] truncate">
                        {device.matched ? 'Compatible · ' : ''}
                        {device.deviceId}
                      </p>
                    </div>
                    <span className={`inline-flex items-center gap-1 text-[11px] font-medium shrink-0 ${sig.tone}`}>
                      <Signal className="w-3.5 h-3.5" />
                      {sig.label}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {hiddenCount > 0 && (
            <label className="flex items-center justify-between gap-3 pt-1 px-1 text-xs text-[#4B5563] cursor-pointer">
              <span>
                Afficher tous les appareils Bluetooth ({hiddenCount} autre{hiddenCount > 1 ? 's' : ''})
              </span>
              <input
                type="checkbox"
                checked={showAll}
                onChange={(e) => setShowAll(e.target.checked)}
                className="w-4 h-4 accent-[#111827] rounded cursor-pointer"
              />
            </label>
          )}
        </div>

        <div className="px-4 py-3 border-t border-[#E5E9F0] shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full h-10 rounded-xl border border-[#E5E9F0] bg-white hover:bg-[#F7F8FA] text-sm font-medium text-[#374151] cursor-pointer"
          >
            Annuler
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
