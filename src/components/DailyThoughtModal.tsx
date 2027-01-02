import { useEffect, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import {
  CATEGORY_LABELS,
  formatThoughtDateLabel,
  getDailyThought,
  type DailyThought,
} from '../data/dailyThoughts';

interface DailyThoughtModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function DailyThoughtModal({ isOpen, onClose }: DailyThoughtModalProps) {
  const [thought, setThought] = useState<DailyThought>(() => getDailyThought());
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setThought(getDailyThought());
      setCopied(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const fullText = `${thought.before}${thought.highlight}${thought.after}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(fullText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/50 backdrop-blur-[3px] animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="daily-thought-title"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-[440px] rounded-[24px] overflow-hidden shadow-[0_24px_64px_rgba(15,12,8,0.34)] border border-[#DDD4BF] paper-thought-card"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Subtle book-page edge accent */}
        <div
          aria-hidden="true"
          className="absolute inset-y-0 left-0 w-2 bg-gradient-to-r from-[#2A241E]/22 via-[#2A241E]/8 to-transparent pointer-events-none"
        />

        {/* Top bar */}
        <div className="relative flex items-center justify-between px-6 sm:px-8 pt-6 pb-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/assets/daily-thought-bulb.png"
              alt=""
              width={32}
              height={32}
              className="w-8 h-8 object-contain shrink-0 drop-shadow-[0_0_8px_rgba(245,158,11,0.45)]"
            />
            <div className="min-w-0">
              <p
                id="daily-thought-title"
                className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7A6B52] leading-tight"
              >
                {CATEGORY_LABELS[thought.category]}
              </p>
              <p className="text-[12px] text-[#8E7F66] leading-tight mt-0.5">
                {formatThoughtDateLabel()}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#6E604A] hover:text-[#231E17] hover:bg-[#231E17]/8 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Literary quote body */}
        <div className="relative px-7 sm:px-10 py-8 sm:py-10 min-h-[190px] flex items-center">
          <p
            key={thought.id}
            className="thought-serif text-[23px] sm:text-[26px] leading-[1.46] tracking-[-0.01em] text-[#231F1A] animate-fade-in"
          >
            {thought.before}
            <mark className="thought-highlight">{thought.highlight}</mark>
            {thought.after}
          </p>
        </div>

        {/* Minimal footer with copy button */}
        <div className="relative flex items-center justify-end px-6 sm:px-8 pb-5 pt-3 border-t border-[#DCD2BC]/75">
          <button
            type="button"
            onClick={handleCopy}
            className="h-8 px-3 rounded-full text-[12px] font-medium text-[#4F4433] hover:text-[#231F1A] hover:bg-[#231E17]/8 inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#15803D]" />
                Copié
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Copier
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
