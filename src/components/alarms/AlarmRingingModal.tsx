import { useEffect, useMemo, useRef, useState } from 'react';
import { BellOff, Clock, Volume2 } from 'lucide-react';
import type { SmartAlarm, TimeFormat } from '../../types';
import { formatAlarmTimeDisplay } from '../../lib/alarmSchedule';
import { AlarmIconTile } from './AlarmIcon';

interface AlarmRingingModalProps {
  alarm: SmartAlarm | null;
  isTest?: boolean;
  audioBlocked?: boolean;
  onEnableAudio?: () => void;
  timeFormat: TimeFormat;
  onSnooze: (alarm: SmartAlarm, minutes: number) => void;
  onDismiss: (alarm: SmartAlarm) => void;
}

export function AlarmRingingModal({
  alarm,
  isTest = false,
  audioBlocked = false,
  onEnableAudio,
  timeFormat,
  onSnooze,
  onDismiss,
}: AlarmRingingModalProps) {
  const [answer, setAnswer] = useState('');
  const [wrongAttempt, setWrongAttempt] = useState(false);
  const [holdProgress, setHoldProgress] = useState(0);
  const holdTimerRef = useRef<number | null>(null);
  const holdStartRef = useRef<number | null>(null);

  const mathChallenge = useMemo(() => {
    if (!alarm || alarm.challenge !== 'math') return null;
    const a = 11 + Math.floor(Math.random() * 19);
    const b = 6 + Math.floor(Math.random() * 14);
    return { a, b, result: a + b };
  }, [alarm?.id, alarm?.challenge]);

  useEffect(() => {
    setAnswer('');
    setWrongAttempt(false);
    setHoldProgress(0);
    return () => {
      if (holdTimerRef.current !== null) {
        window.clearInterval(holdTimerRef.current);
      }
    };
  }, [alarm?.id]);

  if (!alarm) return null;

  const stopHold = () => {
    if (holdTimerRef.current !== null) {
      window.clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdStartRef.current = null;
    setHoldProgress(0);
  };

  const startHold = () => {
    if (holdTimerRef.current !== null) return;
    holdStartRef.current = Date.now();
    holdTimerRef.current = window.setInterval(() => {
      const elapsed = Date.now() - (holdStartRef.current ?? Date.now());
      const pct = Math.min(100, Math.round((elapsed / 2000) * 100));
      setHoldProgress(pct);
      if (pct >= 100) {
        stopHold();
        onDismiss(alarm);
      }
    }, 40);
  };

  const handleMathSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!mathChallenge) return;
    if (parseInt(answer.trim(), 10) === mathChallenge.result) {
      onDismiss(alarm);
    } else {
      setWrongAttempt(true);
      setAnswer('');
    }
  };

  const snoozeOptions = Array.from(new Set([5, alarm.snoozeMin || 10, 15])).sort((a, b) => a - b);

  return (
    <div
      className="fixed inset-0 z-[80] bg-[#0B1120]/95 backdrop-blur-md flex items-center justify-center p-5"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="ringing-alarm-title"
    >
      <div className="w-full max-w-sm text-center space-y-7 text-white animate-fade-in">
        <div className="flex flex-col items-center gap-4">
          <div className="animate-bounce">
            <AlarmIconTile icon={alarm.icon} color={alarm.color} size="lg" />
          </div>
          <div className="space-y-1">
            {isTest && (
              <p className="text-xs font-medium text-teal-300">Aperçu de l’alarme</p>
            )}
            <div
              id="ringing-alarm-title"
              className="text-5xl font-semibold tracking-tight tabular-nums text-white"
            >
              {formatAlarmTimeDisplay(alarm.time, timeFormat)}
            </div>
            <p className="text-base font-medium text-slate-200">
              {alarm.note || 'Alarme Kinetik'}
            </p>
          </div>
        </div>

        {audioBlocked && onEnableAudio && (
          <button
            type="button"
            onClick={onEnableAudio}
            className="w-full min-h-[48px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Volume2 className="w-4 h-4" />
            Activer le son de l’alarme
          </button>
        )}

        {/* Snooze actions */}
        <div className="space-y-2.5">
          <p className="text-xs text-slate-400">Répéter plus tard</p>
          <div className="grid grid-cols-3 gap-2">
            {snoozeOptions.map((mins) => (
              <button
                key={mins}
                type="button"
                onClick={() => onSnooze(alarm, mins)}
                className="min-h-[44px] rounded-xl bg-white/10 hover:bg-white/20 text-white text-sm font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Clock className="w-3.5 h-3.5" />
                +{mins} min
              </button>
            ))}
          </div>
        </div>

        {/* Smart Dismissal */}
        <div className="pt-2">
          {alarm.challenge === 'math' && mathChallenge ? (
            <form onSubmit={handleMathSubmit} className="space-y-3">
              <p className="text-sm text-slate-300">
                Résolvez pour arrêter :{' '}
                <strong className="text-white tabular-nums">
                  {mathChallenge.a} + {mathChallenge.b} = ?
                </strong>
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  inputMode="numeric"
                  value={answer}
                  onChange={(e) => {
                    setWrongAttempt(false);
                    setAnswer(e.target.value);
                  }}
                  placeholder="Réponse"
                  autoFocus
                  className="flex-1 min-w-0 h-12 px-4 rounded-xl bg-white/10 border border-white/20 text-center text-lg font-semibold tabular-nums text-white placeholder:text-slate-400 focus:outline-none focus:border-teal-400"
                />
                <button
                  type="submit"
                  className="h-12 px-5 rounded-xl bg-teal-500 hover:bg-teal-400 text-white font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
                >
                  Arrêter
                </button>
              </div>
              {wrongAttempt && (
                <p className="text-xs text-rose-300">Réponse incorrecte, réessayez.</p>
              )}
            </form>
          ) : alarm.challenge === 'hold' ? (
            <div className="space-y-2">
              <button
                type="button"
                onMouseDown={startHold}
                onMouseUp={stopHold}
                onMouseLeave={stopHold}
                onTouchStart={startHold}
                onTouchEnd={stopHold}
                onTouchCancel={stopHold}
                className="relative w-full h-14 rounded-2xl bg-white/10 border border-white/20 overflow-hidden text-white font-semibold text-sm cursor-pointer select-none"
              >
                <div
                  className="absolute inset-y-0 left-0 bg-teal-500 transition-[width] duration-75"
                  style={{ width: `${holdProgress}%` }}
                />
                <span className="relative z-10 inline-flex items-center gap-2">
                  <BellOff className="w-4 h-4" />
                  {holdProgress > 0 ? `Maintenir… ${holdProgress} %` : 'Maintenir 2 s pour arrêter'}
                </span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onDismiss(alarm)}
              className="w-full h-14 rounded-2xl bg-teal-500 hover:bg-teal-400 text-white font-semibold text-base inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <BellOff className="w-5 h-5" />
              Arrêter l’alarme
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
