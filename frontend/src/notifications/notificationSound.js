import { isRiskWarningNotification, RISK_WARNING_SEVERITY } from './notificationFeed.js';

export const SOUND_PREFERENCE_KEY = 'm004.notification-sound.v1';
export function createNotificationSound({ storage, session, createContext } = {}) {
  let enabled = false, context;
  const seen = new Set();
  try { enabled = storage?.getItem(SOUND_PREFERENCE_KEY) === 'on'; } catch { /* Private browsing. */ }
  return {
    get enabled() { return enabled; },
    setEnabled(value) { enabled = Boolean(value); try { storage?.setItem(SOUND_PREFERENCE_KEY, enabled ? 'on' : 'off'); } catch { /* Optional preference. */ } },
    async unlock() {
      if (!enabled) return;
      try { context ||= createContext?.(); if (context?.state === 'suspended') await context.resume(); } catch { /* Autoplay may deny audio. Never queue sounds. */ }
    },
    playFresh(items) {
      const fresh = items.filter(isRiskWarningNotification).filter(item => {
        const key = `m004.sound.seen:${item.id}`;
        if (seen.has(key)) return false;
        seen.add(key);
        try { if (session?.getItem(key)) return false; session?.setItem(key, '1'); } catch { /* In-memory dedupe remains. */ }
        return true;
      });
      if (!fresh.length || !enabled || context?.state !== 'running') return false;
      const high = fresh.some(item => RISK_WARNING_SEVERITY[item.type] === 'HIGH');
      const at = context.currentTime;
      // One quiet, finite chime. HIGH uses two soft tones, never an alarm loop.
      for (const [index, frequency] of (high ? [660, 520] : [740]).entries()) {
        const oscillator = context.createOscillator(), gain = context.createGain();
        const start = at + index * .14;
        oscillator.type = 'sine'; oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0, start); gain.gain.linearRampToValueAtTime(high ? .065 : .04, start + .015);
        gain.gain.exponentialRampToValueAtTime(.001, start + .18);
        oscillator.connect(gain); gain.connect(context.destination);
        oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
        oscillator.start(start); oscillator.stop(start + .2);
      }
      return true;
    },
  };
}
let storage, session;
try { if (typeof window !== 'undefined') { storage = window.localStorage; session = window.sessionStorage; } } catch { /* Optional. */ }
export const notificationSound = createNotificationSound({ storage, session, createContext: () => {
  const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
  return AudioContext ? new AudioContext() : null;
} });
