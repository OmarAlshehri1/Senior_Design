import { liveConnectionStatus } from '../services/liveConnection.js';

// Truthful stream state; nothing is shown when the connection state is unknown.
export default function LiveStatusChip({ state }) {
  const live = liveConnectionStatus(state);
  if (!live) return null;
  return <span className={`live-status-chip is-${live.tone}`} title={live.description}>
    <span className="live-status-dot" aria-hidden="true" />{live.label === 'Live' ? 'Live updates' : live.label}
    <span className="sr-only"> {live.description}</span>
  </span>;
}
