import { Link } from 'react-router-dom';
import { ArrowRightIcon } from '../components/icons.jsx';
import { dashboardService } from '../services/dashboardService.js';
import useAuthoritativeResource from './useAuthoritativeResource.js';
import { DashboardCard, RefreshNotice, SectionError, SectionSkeleton, WorkProgress } from './DashboardSections.jsx';

// Role-aware progress card in the Dashboard slot next to Risk distribution.
// The backend scopes the counts to the signed-in account (organization, own
// team, or own assignments); the role only picks the title and link.
const VARIANTS = Object.freeze({
  ADMIN: Object.freeze({ title: 'Audit progress', link: '/cases', linkLabel: 'View cases' }),
  SUPERVISOR: Object.freeze({ title: 'Team progress', link: '/team-activity', linkLabel: 'View team' }),
  AUDITOR: Object.freeze({ title: 'My progress', link: '/cases', linkLabel: 'View my cases' }),
});

export default function WorkProgressCard({ role, refreshKey = 0 }) {
  const variant = VARIANTS[role] ?? null;
  const progress = useAuthoritativeResource(({ signal }) => dashboardService.getWorkProgress(role, { signal }),
    { requestKey: role, refreshKey, enabled: Boolean(variant), errorMessage: 'Progress could not be loaded.', cacheKey: 'dashboard.work-progress' });
  if (!variant) return null;
  const team = progress.data?.team?.name;
  return <DashboardCard id="work-progress-heading" className="area-progress" title={variant.title} refreshing={progress.refreshing}
    description={team || undefined}
    actions={<Link className="text-link" to={variant.link}>{variant.linkLabel}<ArrowRightIcon aria-hidden="true" /></Link>}>
    {progress.data === null
      ? (progress.status === 'error'
        ? <SectionError title={`${variant.title} unavailable`} error={progress.error} onRetry={progress.retry} />
        : <SectionSkeleton label={`Loading ${variant.title.toLowerCase()}…`} />)
      : <><WorkProgress data={progress.data} /><RefreshNotice error={progress.refreshError} onRetry={progress.retry} /></>}
  </DashboardCard>;
}
