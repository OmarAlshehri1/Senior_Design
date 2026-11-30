// Local-only adapters for the live-notification browser test. Never loaded by
// the application build: no real authentication, sockets or production APIs.
export const apiClient = {};
const listeners = new Set();
const stateListeners = new Set();
let state = 'idle';
export const realtimeService = {
  connect() {}, disconnect() {},
  getState: () => state,
  onMessage(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  onStateChange(fn) { stateListeners.add(fn); return () => stateListeners.delete(fn); },
  emit(event) { for (const fn of listeners) fn(event); },
  setState(next) { state = next; for (const fn of stateListeners) fn(next); },
  get listenerCount() { return listeners.size; },
};
