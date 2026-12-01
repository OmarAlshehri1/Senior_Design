import { Link } from 'react-router-dom';
import useAuthorization from '../../auth/useAuthorization.js';
import { useWorkspace } from '../../workspace/WorkspaceProvider.jsx';
import { feedReviewPath } from './FeedResults.jsx';

export default function CompanyDataSteps({ source, active = 'review' }) {
  const { effectiveRole } = useAuthorization();
  const { uploaded } = useWorkspace();
  const base = source ? feedReviewPath(source) : '/feed-review';
  const steps = [
    ['import', 'Import', '/imports', effectiveRole === 'ADMIN'],
    ['review', 'Review', uploaded ? '/transactions' : base, !!source],
    ['exceptions', 'Exceptions', uploaded ? '/alerts' : `${base}&view=exceptions`, !!source],
    ['summary', 'Summary', uploaded ? '/reports' : `${base}&view=summary`, !!source && ['ADMIN','SUPERVISOR'].includes(effectiveRole)],
  ];
  return <nav className="company-data-steps" aria-label="Company data workflow"><ol>{steps.map(([key,label,to,enabled], index)=><li key={key} className={key===active ? 'is-current' : undefined}>{enabled ? <Link to={to} aria-label={label} aria-current={key===active ? 'step' : undefined}><span aria-hidden="true">{index+1}</span>{label}</Link> : <span className="company-step-disabled"><span aria-hidden="true">{index+1}</span>{label}</span>}</li>)}</ol></nav>;
}
