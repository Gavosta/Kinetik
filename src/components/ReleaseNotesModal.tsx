import { CheckCircle2, PlusCircle, Smartphone, Tag, X } from 'lucide-react';
import { RELEASES } from '../data/releases';

interface ReleaseNotesModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentVersion: string;
}

export function ReleaseNotesModal({ isOpen, onClose, currentVersion }: ReleaseNotesModalProps) {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[85vh] flex flex-col rounded-2xl bg-white border border-[#E5E9F0] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E5E9F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#111827] text-white flex items-center justify-center shrink-0">
              <Tag className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#111827] leading-tight">
                Versions & nouveautés
              </h2>
              <p className="text-xs text-[#6B7280]">
                Version actuelle : <span className="font-mono font-medium text-[#111827]">v{currentVersion}</span>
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

        <div className="p-5 overflow-y-auto space-y-5">
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E5E9F0] p-3.5 flex items-start gap-2.5 text-xs text-[#374151]">
            <Smartphone className="w-4 h-4 text-[#DC3B2A] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              À chaque mise à jour sur GitHub, le workflow automatique génère la release{' '}
              <span className="font-mono font-medium">vX.Y.Z</span>, compile l’APK Android{' '}
              (<span className="font-mono">KineForm-vX.Y.Z.apk</span>) et publie l’extrait des
              nouveautés ci-dessous.
            </p>
          </div>

          {RELEASES.map((rel, idx) => (
            <section
              key={rel.version}
              className="rounded-xl border border-[#E5E9F0] p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-[#111827]">
                    v{rel.version}
                  </span>
                  {idx === 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D] text-[10px] font-semibold">
                      Actuelle
                    </span>
                  )}
                </div>
                <span className="text-xs text-[#6B7280]">{rel.date}</span>
              </div>

              <h3 className="text-sm font-semibold text-[#111827]">{rel.title}</h3>

              {rel.added.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#15803D]">
                    Ajouts
                  </p>
                  <ul className="space-y-1">
                    {rel.added.map((item) => (
                      <li key={item} className="text-xs text-[#374151] flex items-start gap-2">
                        <PlusCircle className="w-3.5 h-3.5 text-[#16A34A] shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {rel.changed.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#4B5563]">
                    Modifications
                  </p>
                  <ul className="space-y-1">
                    {rel.changed.map((item) => (
                      <li key={item} className="text-xs text-[#374151] flex items-start gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#6B7280] shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
