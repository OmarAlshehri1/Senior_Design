// Truthful presentation of the alert stream connection. "Live" is shown only
// after the server has authenticated the socket; unknown states show nothing.
// Kept apart from realtimeService so tests can replace the transport.
const STATUS = Object.freeze({
  connected: Object.freeze({ tone: 'live', label: 'Live', description: 'Live updates connected.' }),
  connecting: Object.freeze({ tone: 'pending', label: 'Connecting…', description: 'Connecting to live updates.' }),
  reconnecting: Object.freeze({ tone: 'pending', label: 'Reconnecting…', description: 'Reconnecting to live updates. Showing the last refreshed data.' }),
  disconnected: Object.freeze({ tone: 'offline', label: 'Live updates off', description: 'Live updates are not connected. Data refreshes when you act or return to this tab.' }),
  error: Object.freeze({ tone: 'offline', label: 'Live updates off', description: 'Live updates are not connected. Data refreshes when you act or return to this tab.' }),
});

export function liveConnectionStatus(state) {
  return typeof state === 'string' && Object.hasOwn(STATUS, state) ? STATUS[state] : null;
}
