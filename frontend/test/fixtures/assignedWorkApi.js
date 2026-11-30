// Local-only browser adapters. No real authentication, sockets, or production APIs.
export const apiClient = {};
const listeners = new Set();
export const realtimeService = {connect(){},disconnect(){},onMessage(fn){listeners.add(fn);return()=>listeners.delete(fn);},emit(event){for(const fn of listeners)fn(event);}};
