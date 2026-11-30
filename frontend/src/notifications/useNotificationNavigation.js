import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import useApp from '../context/useApp';
import useAuthorization from '../auth/useAuthorization.js';
import { getRoutePermission } from '../auth/routeAccess.js';
import { hasPermission } from '../auth/roles.js';
import { isNotificationUnread } from './notifications.js';
import { notificationRoute } from './notificationFeed.js';

// Shared by the notification center and the new-notification toast. Routes are
// built only for known resource types the current role can open; the target
// page still loads the record through its own authorized endpoint.
export default function useNotificationNavigation() {
  const navigate = useNavigate();
  const { markNotificationRead, showNotification } = useApp();
  const { can, effectiveRole } = useAuthorization();

  const canAccessPath = useCallback((path) => {
    const permission = getRoutePermission(path);
    if (!permission) return false;
    return typeof can === 'function' ? can(permission) : hasPermission(effectiveRole, permission);
  }, [can, effectiveRole]);

  const routeFor = useCallback((notification) => notificationRoute(notification, { canAccessPath }), [canAccessPath]);

  // An intentional open marks the record read through the backend; a failure
  // is reported and the item keeps its unread state.
  const openNotification = useCallback((notification) => {
    const route = routeFor(notification);
    if (route) navigate(route);
    if (isNotificationUnread(notification) && typeof markNotificationRead === 'function') {
      markNotificationRead(notification.id).catch(() => {
        showNotification?.('The notification could not be marked as read. Try again from Notifications.', 'error');
      });
    }
    return Boolean(route);
  }, [markNotificationRead, navigate, routeFor, showNotification]);

  return { routeFor, openNotification };
}
