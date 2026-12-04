import { onAuthSessionChange, readAuthSession } from '../auth/authSession.js';
import { readCompanyHistory } from './companyHistory.js';

// Browser-session work survives route changes. No financial data is persisted.
let state = { stage: 'idle', profile: null, error: '', filename: '', progress: null };
let controller;
const listeners = new Set();
const update = patch => { state = { ...state, ...patch }; listeners.forEach(listener => listener()); };
export const companyAnalysisSession = {
  getSnapshot: () => state,
  subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
  clear() { controller?.abort(); controller = null; update({ stage: 'idle', profile: null, error: '', filename: '', progress: null }); },
  async select(file) {
    if (!file) return;
    controller?.abort(); const current = new AbortController(); controller = current;
    update({ stage: 'analyzing', profile: null, error: '', filename: file.name, progress: null });
    try {
      const profile = await readCompanyHistory(file, { signal: current.signal, onProgress: progress => {
        if (controller === current) update({ progress: { ...state.progress, ...progress } });
      } });
      if (controller === current && !current.signal.aborted) update({ stage: 'ready', profile });
    } catch (error) {
      if (controller === current && !current.signal.aborted) update({ stage: 'error', error: error instanceof RangeError ? 'This workbook is damaged. Export its transaction sheet as CSV.' : error.message || 'The file could not be read.' });
    }
  },
};

let subject = readAuthSession()?.user?.id ?? null;
onAuthSessionChange(session => {
  const next = session?.user?.id ?? null;
  if (next !== subject) { subject = next; companyAnalysisSession.clear(); }
});
