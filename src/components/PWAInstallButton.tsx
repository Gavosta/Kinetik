import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        title="Installer l'application"
        className="h-9 px-3 rounded-xl border border-[#E5E9F0] bg-white hover:bg-[#F3F4F6] text-xs font-medium text-[#111827] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
      >
        <Download className="w-3.5 h-3.5 text-[#DC3B2A]" />
        <span className="hidden sm:inline">Installer</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          title="Installer sur iPhone / iPad"
          className="h-9 px-3 rounded-xl border border-[#E5E9F0] bg-white hover:bg-[#F3F4F6] text-xs font-medium text-[#111827] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <Download className="w-3.5 h-3.5 text-[#DC3B2A]" />
          <span className="hidden sm:inline">Installer</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl bg-white border border-[#E5E9F0] p-5 shadow-2xl space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-[#111827]">
                  Installer sur iPhone / iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Fermer"
                  className="p-1 rounded-lg hover:bg-[#F3F4F6] text-[#6B7280] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-sm text-[#374151] space-y-2 list-decimal list-inside">
                <li>
                  Touchez le bouton <Share className="inline w-4 h-4 -mt-0.5 text-[#111827]" />{' '}
                  <strong>Partager</strong> dans Safari.
                </li>
                <li>
                  Faites défiler et touchez <strong>Sur l’écran d’accueil</strong>.
                </li>
                <li>Confirmez en touchant <strong>Ajouter</strong>.</li>
              </ol>
              <p className="text-xs text-[#6B7280]">
                Les mises à jour s’installeront ensuite automatiquement à l’ouverture.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full h-9 rounded-xl bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] cursor-pointer"
              >
                Compris
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
