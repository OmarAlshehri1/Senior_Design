import { useEffect, useRef } from 'react';
import useApp from '../context/useApp';
import useNotificationNavigation from '../notifications/useNotificationNavigation.js';
import { notificationPresentation } from '../notifications/notificationFeed.js';
import { NOTIFICATION_ICONS } from './NotificationCenter.jsx';
import { BellIcon, XIcon } from './icons.jsx';

export const LIVE_TOAST_DURATION_MS = 8000;
const ACTION_LABELS = Object.freeze({ ALERT: 'View alert', CASE: 'View case', TRANSACTION: 'View transaction', VENDOR: 'View vendor' });

export default function Notification() {
  const { notification, liveNotification, dismissLiveNotification } = useApp();
  if (!notification && !liveNotification) return null;

  return <div className="toast-stack">
    {liveNotification && <LiveNotificationToast key={liveNotification.key} toast={liveNotification} onDismiss={dismissLiveNotification} />}
    {notification && <Toast notification={notification} />}
  </div>;
}

export function Toast({ notification }) {
  const urgent = notification.type === 'error';

  return (
    <div key={notification.key} className={`toast toast-${notification.type}`}
      role={urgent ? 'alert' : 'status'} aria-live={urgent ? 'assertive' : 'polite'} aria-atomic="true">
      {notification.message}
    </div>
  );
}

// One toast for a confirmed new backend notification. Showing it never marks
// the notification read; only the explicit open action does.
export function LiveNotificationToast({ toast, onDismiss, onOpen, route, duration = LIVE_TOAST_DURATION_MS }) {
  const navigation = useOptionalNavigation(onOpen, route);
  const presentation = notificationPresentation(toast.notification);
  const Icon = NOTIFICATION_ICONS[presentation.icon] ?? BellIcon;
  const target = route ?? navigation.routeFor(toast.notification);
  const timer = useRef({ id: null, remaining: duration, started: 0, hovered: false, focused: false });

  // Auto-dismiss pauses while the toast is hovered or holds focus.
  useEffect(() => {
    const state = timer.current;
    state.sync = () => {
      const paused = state.hovered || state.focused;
      if (paused && state.id !== null) {
        clearTimeout(state.id);
        state.id = null;
        state.remaining = Math.max(1500, state.remaining - (Date.now() - state.started));
      } else if (!paused && state.id === null) {
        state.started = Date.now();
        state.id = setTimeout(() => onDismiss?.(), state.remaining);
      }
    };
    state.sync();
    return () => { clearTimeout(state.id); state.id = null; };
  }, [onDismiss]);
  const setFlag = (flag, value) => { timer.current[flag] = value; timer.current.sync?.(); };
  const actionLabel = ACTION_LABELS[toast.notification?.resourceType] ?? 'Open';

  return (
    <div className={`toast toast-live tone-${presentation.tone}`} onMouseEnter={() => setFlag('hovered', true)} onMouseLeave={() => setFlag('hovered', false)}
      onFocus={() => setFlag('focused', true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFlag('focused', false); }}
      onKeyDown={(event) => { if (event.key === 'Escape') onDismiss?.(); }}>
      <span className={`toast-live-icon tone-${presentation.tone}`} aria-hidden="true"><Icon width={16} height={16} /></span>
      <div className="toast-live-copy" role="status" aria-live="polite" aria-atomic="true">
        <p className="toast-live-eyebrow">{presentation.label ? `New · ${presentation.label}` : 'New notification'}</p>
        <p className="toast-live-title">{toast.title}</p>
        {toast.message && <p className="toast-live-message">{toast.message}</p>}
        {toast.additional > 0 && <p className="toast-live-more">+{toast.additional} more new {toast.additional === 1 ? 'notification' : 'notifications'}</p>}
      </div>
      <button type="button" className="toast-live-dismiss" aria-label="Dismiss notification" title="Dismiss" onClick={() => onDismiss?.()}><XIcon width={15} height={15} aria-hidden="true" /></button>
      {target && <div className="toast-live-actions">
        <button type="button" className="toast-live-open" onClick={() => { navigation.open(toast.notification); onDismiss?.(); }}>{actionLabel}</button>
      </div>}
    </div>
  );
}

function useOptionalNavigation(onOpen, route) {
  const navigation = useNotificationNavigation();
  return {
    routeFor: route !== undefined ? () => route : navigation.routeFor,
    open: onOpen ?? navigation.openNotification,
  };
}
