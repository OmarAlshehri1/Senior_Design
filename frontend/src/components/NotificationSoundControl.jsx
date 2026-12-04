import { useEffect, useState } from 'react';
import { notificationSound } from '../notifications/notificationSound.js';

export default function NotificationSoundControl() {
  const [enabled, setEnabled] = useState(notificationSound.enabled);
  useEffect(() => {
    const unlock = () => { void notificationSound.unlock(); };
    document.addEventListener('pointerdown', unlock);
    document.addEventListener('keydown', unlock);
    return () => { document.removeEventListener('pointerdown', unlock); document.removeEventListener('keydown', unlock); };
  }, []);
  return <button type="button" className="topbar-icon-btn" aria-label={enabled ? 'Mute alert sounds' : 'Enable alert sounds'} title={enabled ? 'Alert sounds on' : 'Alert sounds muted'} aria-pressed={enabled} onClick={() => {
    const next = !enabled; notificationSound.setEnabled(next); setEnabled(next); if (next) void notificationSound.unlock();
  }}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4Z" />{enabled ? <path d="M15 8c2 2 2 6 0 8m3-11c4 4 4 10 0 14" /> : <path d="m16 9 6 6m0-6-6 6" />}</svg>
  </button>;
}
