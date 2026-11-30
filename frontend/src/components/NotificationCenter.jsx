import DateTime from './DateTime.jsx';
import { useEffect, useRef, useState } from 'react';
import { getUnreadNotificationCount, isNotificationUnread } from '../notifications/notifications.js';
import { describeUnread, notificationPresentation } from '../notifications/notificationFeed.js';
import { BellIcon, BuildingIcon, CheckIcon, FolderIcon, LockIcon, TriangleAlertIcon, UsersIcon } from './icons.jsx';

export const NOTIFICATION_ICONS = Object.freeze({
  alert: TriangleAlertIcon,
  assignment: UsersIcon,
  case: FolderIcon,
  security: LockIcon,
  vendor: BuildingIcon,
  info: BellIcon,
});

function NotificationBody({ notification, presentation, unread, navigable }) {
  const Icon = NOTIFICATION_ICONS[presentation.icon] ?? BellIcon;
  return <>
    <span className={`notification-item-icon tone-${presentation.tone}`} aria-hidden="true"><Icon width={16} height={16} /></span>
    <span className="notification-item-copy">
      <span className="notification-item-title">{notification.title || 'Notification'}</span>
      {notification.message && <span className="notification-item-message">{notification.message}</span>}
      <span className="notification-item-meta">
        {presentation.label && <span className={`notification-priority tone-${presentation.tone}`}>{presentation.label}</span>}
        <span className="notification-item-category">{presentation.category}</span>
        <DateTime value={notification.timestamp} />
      </span>
    </span>
    {unread && <span className="notification-unread-dot" aria-hidden="true" />}
    {unread && <span className="sr-only">Unread.</span>}
    {navigable && <span className="sr-only">Opens the related record.</span>}
  </>;
}

export default function NotificationCenter({ open, notifications = [], onClose, returnFocusRef,
  loading = false, loaded = true, error = null, unreadCount: unreadCountProp = null, onMarkRead, onMarkAllRead,
  onRetry, onOpenNotification, routeFor = () => null }) {
  const panelRef = useRef(null);
  const headingRef = useRef(null);
  const pendingRef = useRef(new Set());
  const [pending, setPending] = useState(new Set());
  const [actionError, setActionError] = useState('');
  const markRead = async (id = 'all') => {
    if (pendingRef.current.has(id) || pendingRef.current.has('all') || (id === 'all' && pendingRef.current.size)) return;
    pendingRef.current.add(id); setPending(new Set(pendingRef.current)); setActionError('');
    try { if (id === 'all') await onMarkAllRead?.(); else await onMarkRead?.(id); }
    catch { setActionError(id === 'all' ? 'Notifications could not be marked as read. Try again.' : 'The notification could not be marked as read. Try again.'); }
    finally { pendingRef.current.delete(id); setPending(new Set(pendingRef.current)); }
  };
  const unreadCount = Number.isFinite(unreadCountProp)
    ? unreadCountProp : getUnreadNotificationCount(notifications);

  useEffect(() => {
    if (!open) return undefined;
    setActionError('');
    headingRef.current?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        onClose();
        returnFocusRef?.current?.focus();
      }
    };
    const handlePointerDown = (event) => {
      if (!panelRef.current?.contains(event.target) && !returnFocusRef?.current?.contains(event.target)) onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [onClose, open, returnFocusRef]);

  if (!open) return null;

  const hasItems = notifications.length > 0;
  const refreshing = loading && hasItems;
  const retry = onRetry ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => onRetry()}>Retry</button> : null;
  let body;
  if (loading && !hasItems) {
    body = <div className="notification-center-state" role="status"><span className="spinner spinner-sm" aria-hidden="true" /><p>Loading notifications…</p></div>;
  } else if (error && !hasItems) {
    body = <div className="notification-center-state is-error" role="alert">
      <p className="notification-center-state-title">Notifications couldn&apos;t be loaded.</p>
      <p>Your unread count may be out of date.</p>{retry}
    </div>;
  } else if (!hasItems && !loaded) {
    body = <div className="notification-center-state" role="status"><p>Notifications aren&apos;t available yet.</p>{retry}</div>;
  } else if (!hasItems) {
    body = <div className="notification-center-state is-empty" role="status">
      <span className="notification-center-state-icon" aria-hidden="true"><CheckIcon width={18} height={18} /></span>
      <p className="notification-center-state-title">You&apos;re all caught up.</p>
      <p>New alerts and assigned work will appear here.</p>
    </div>;
  } else {
    body = <ol className="notification-list" aria-label="Latest notifications" aria-busy={refreshing}>
      {notifications.map((notification) => {
        const unread = isNotificationUnread(notification);
        const presentation = notificationPresentation(notification);
        const route = routeFor(notification);
        const content = <NotificationBody notification={notification} presentation={presentation} unread={unread} navigable={Boolean(route)} />;
        return <li key={notification.id} className={`notification-item tone-${presentation.tone} ${unread ? 'is-unread' : 'is-read'}`}>
          {route
            ? <button type="button" className="notification-item-main" onClick={() => { onClose(); onOpenNotification?.(notification); }}>{content}</button>
            : <div className="notification-item-main">{content}</div>}
          {unread && <button type="button" className="notification-item-read" onClick={() => markRead(notification.id)}
            aria-label={`Mark as read: ${notification.title || 'notification'}`} title="Mark as read" aria-busy={pending.has(notification.id)}
            disabled={pending.has(notification.id) || pending.has('all') || !onMarkRead}><CheckIcon width={15} height={15} aria-hidden="true" /></button>}
        </li>;
      })}
    </ol>;
  }

  return (
    <section ref={panelRef} id="notification-center" className="notification-center" aria-labelledby="notification-center-heading">
      <header className="notification-center-header">
        <div>
          <h2 id="notification-center-heading" ref={headingRef} tabIndex="-1">Notifications</h2>
          <p className="notification-center-summary">
            {loaded || hasItems ? (unreadCount > 0 ? describeUnread(unreadCount) : 'No unread notifications') : loading ? 'Loading…' : 'Not loaded'}
            {refreshing && <span className="notification-center-refreshing" aria-hidden="true"> · Updating…</span>}
          </p>
        </div>
        <button type="button" className="notification-mark-all" onClick={() => markRead()} aria-busy={pending.has('all')}
          disabled={unreadCount === 0 || pending.size > 0 || !onMarkAllRead}>{pending.has('all') ? 'Marking…' : 'Mark all as read'}</button>
      </header>
      {refreshing && <span className="notification-center-progress" aria-hidden="true" />}
      {actionError && <p className="notification-center-notice is-error" role="alert">{actionError}</p>}
      {error && hasItems && <div className="notification-center-notice is-warning" role="alert">
        <span>Couldn&apos;t refresh notifications. Showing the last loaded list.</span>{retry}
      </div>}
      {body}
    </section>
  );
}
