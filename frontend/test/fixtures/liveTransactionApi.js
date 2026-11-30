// Isolated adapters for the local browser test. Never loaded by the application build.
export const apiClient = {};
const listeners = new Set();
export const realtimeService = {
  connect() {}, disconnect() {},
  onMessage(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  emit(event) { for (const listener of listeners) listener(event); },
};
