import NotificationSoundControl from './NotificationSoundControl.jsx';
import DateTime from './DateTime.jsx';
import { useCallback, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BellIcon, MenuIcon } from './icons';
import useApp from '../context/useApp';
import useAuthorization from '../auth/useAuthorization.js';
import { AUTHORIZATION_MODES } from '../auth/AuthorizationProvider.jsx';
import { getRoleDefinition } from '../auth/roles.js';
import { APPLICATION_ROUTES } from '../auth/routeAccess.js';
import NotificationCenter from './NotificationCenter.jsx';
import { authService } from '../auth/authService.js';
import { AUTH_ROUTES } from '../auth/authRoutes.js';
import { describeUnread, formatUnreadBadge } from '../notifications/notificationFeed.js';
import useNotificationNavigation from '../notifications/useNotificationNavigation.js';
import { liveConnectionStatus } from '../services/liveConnection.js';

function initials(name) {
  const parts = typeof name === 'string' ? name.trim().split(/\s+/).filter(Boolean) : [];
  return parts.length ? parts.slice(0, 2).map((part) => part[0].toUpperCase()).join('') : '—';
}

export default function Topbar({ mobileNavOpen, onMenuToggle, menuButtonRef, identity = null }) {
  const { lastUpdated, notifications, unreadNotificationCount, notificationsLoading, notificationsLoaded = true,
    notificationsError, refreshNotifications, markNotificationRead, markAllNotificationsRead,
    notificationPulse = 0, realtimeState = null, dismissLiveNotification } = useApp();
  const { routeFor, openNotification } = useNotificationNavigation();
  const { mode, effectiveRole, user } = useAuthorization();
  const navigate = useNavigate();
  const previewRole = mode === AUTHORIZATION_MODES.ROLE_PREVIEW
    ? getRoleDefinition(effectiveRole)
    : null;
  const authenticatedIdentity = mode === AUTHORIZATION_MODES.AUTHENTICATED
    ? (identity ?? user)
    : null;
  const authenticatedRole = getRoleDefinition(user?.role);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const signOutPending = useRef(false);
  const notificationButtonRef = useRef(null);
  const closeNotifications = useCallback(() => setNotificationsOpen(false), []);
  // Badge and count come only from the backend `unread_count`.
  const unreadCount = Number.isFinite(unreadNotificationCount) ? unreadNotificationCount : 0;
  const badge = formatUnreadBadge(unreadCount);
  const notificationsUnavailable = Boolean(notificationsError) && !notificationsLoaded;
  const bellDescription = notificationsUnavailable ? 'Notifications couldn’t be loaded.' : describeUnread(unreadCount);
  const live = liveConnectionStatus(realtimeState);
  const toggleNotifications = () => {
    const opening = !notificationsOpen;
    setNotificationsOpen(opening);
    // The open center supersedes the toast; dismissing it does not mark anything read.
    if (opening) { dismissLiveNotification?.(); refreshNotifications?.(); }
  };

  const handleSignOut = async () => {
    if (signOutPending.current) return;
    signOutPending.current = true;
    setSigningOut(true);
    try { await authService.signOut(); } catch { /* Local credentials are cleared by the service. */ }
    navigate(AUTH_ROUTES.LOGIN, { replace: true });
  };

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          ref={menuButtonRef}
          type="button"
          className="topbar-icon-btn mobile-menu-btn"
          aria-label="Toggle navigation menu"
          aria-controls="primary-navigation"
          aria-expanded={mobileNavOpen}
          onClick={onMenuToggle}
        >
          <MenuIcon width={19} height={19} />
        </button>
        <div className="topbar-context">
          <span className="topbar-title">Continuous Auditing</span>
          <span className="topbar-organization">Retail Store Operations</span>
        </div>
      </div>
      <div className="topbar-right">
        {previewRole && (
          <>
            <span className={`topbar-access-state role-badge role-${previewRole.key.toLowerCase()}`}>
              Role Preview: {previewRole.displayName}
            </span>
            <Link
              className="topbar-profile-preview-link"
              to={APPLICATION_ROUTES.PROFILE}
              aria-label="Open profile preview (development only)"
            >
              Profile
            </Link>
          </>
        )}
        <span className={`updated-time${lastUpdated ? '' : ' is-pending'} is-live-${live?.tone ?? 'unknown'}`}
          title={`${live ? `${live.description} ` : ''}Times are shown in Riyadh time (UTC+3) unless labelled UTC.`}>
          {live && <span className="live-status-label">{live.label}</span>}
          <span>Updated</span>
          <strong><DateTime value={lastUpdated} timeOnly showZone /></strong>
          {live && <span className="sr-only">{live.description}</span>}
        </span>
        <NotificationSoundControl />
        <div className="notification-center-anchor">
          <button ref={notificationButtonRef} type="button"
            className={`topbar-icon-btn notification-center-trigger${badge ? ' has-unread' : ''}${notificationsOpen ? ' is-open' : ''}`}
            aria-label="Open notifications" aria-describedby="notification-bell-description" aria-controls="notification-center"
            aria-expanded={notificationsOpen} onClick={toggleNotifications}>
            <BellIcon width={18} height={18} aria-hidden="true" />
            {badge && <span className="notification-count" aria-hidden="true">{badge}</span>}
            {!badge && notificationsUnavailable && <span className="notification-status-mark" aria-hidden="true">!</span>}
            {notificationPulse > 0 && <span key={notificationPulse} className="notification-pulse" aria-hidden="true" />}
          </button>
          <span id="notification-bell-description" className="sr-only">{bellDescription}</span>
          <NotificationCenter open={notificationsOpen} notifications={notifications} loading={notificationsLoading}
            loaded={notificationsLoaded} error={notificationsError} unreadCount={unreadCount}
            onMarkRead={markNotificationRead} onMarkAllRead={markAllNotificationsRead} onRetry={refreshNotifications}
            onOpenNotification={openNotification} routeFor={routeFor}
            onClose={closeNotifications} returnFocusRef={notificationButtonRef} />
        </div>
        {(authenticatedIdentity?.name || authenticatedRole) && (
          <Link className="topbar-identity" to={APPLICATION_ROUTES.PROFILE} aria-label={`Your profile${authenticatedIdentity?.name ? `: ${authenticatedIdentity.name}` : ''}${authenticatedRole ? `, ${authenticatedRole.displayName}` : ''}`}>
            <span className="topbar-avatar" aria-hidden="true">{initials(authenticatedIdentity?.name)}</span>
            <span className="topbar-identity-copy">
              {authenticatedIdentity?.name && <strong>{authenticatedIdentity.name}</strong>}
              {authenticatedRole && <span>{authenticatedRole.displayName}</span>}
            </span>
          </Link>
        )}
        {user && <button type="button" className="topbar-sign-out" disabled={signingOut} aria-busy={signingOut} onClick={handleSignOut}>{signingOut ? 'Signing out…' : 'Sign out'}</button>}
      </div>
    </header>
  );
}
