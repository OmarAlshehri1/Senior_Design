import { apiClient } from '../services/apiClient.js';
import { normalizeNotifications } from './notifications.js';

function retryPause(signal) {
  return new Promise((resolve, reject) => {
    const cancel = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', cancel); resolve(); }, 750);
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
  });
}
export function createNotificationService(client = apiClient, pause = retryPause) {
  return Object.freeze({
    async listNotifications(options = {}) {
      let result;
      try { result = await client.get('/notifications', options); }
      catch (error) {
        // One bounded retry for an idempotent read after a transient gateway/storage failure.
        // Authentication failures, rate limits and all writes retain their existing behavior.
        if (![502, 503, 504].includes(error.status) || options.signal?.aborted) throw error;
        await pause(options.signal);
        result = await client.get('/notifications', options);
      }
      return {
        ...result,
        items: normalizeNotifications(result?.items),
        unreadCount: Number.isFinite(result?.unread_count) ? result.unread_count : 0,
      };
    },
    markNotificationRead: (notificationId, options = {}) => client.patch(
      `/notifications/${encodeURIComponent(notificationId)}/read`, {}, options
    ),
    markAllNotificationsRead: (options = {}) => client.post('/notifications/read-all', {}, options),
  });
}

export const notificationService = createNotificationService();

