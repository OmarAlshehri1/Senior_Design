import { Link, NavLink } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { apiClient } from '../services/apiClient.js';
import {
  ShieldIcon,
  GridIcon,
  ListIcon,
  AlertIcon,
  CheckShieldIcon,
  ReportIcon,
  SettingsIcon,
  XIcon,
  LockIcon,
  BuildingIcon,
  FolderIcon,
  ActivityIcon,
  ScrollIcon,
  UserCogIcon,
  GaugeIcon,
  SparkIcon,
  DocIcon,
  ClipboardCheckIcon,
} from './icons';
import RolePreviewControl from '../auth/RolePreviewControl.jsx';
import { NAVIGATION_GROUPS, getNavigationState } from '../auth/navigationConfig.js';
import { APPLICATION_ROUTES } from '../auth/routeAccess.js';
import useAuthorization from '../auth/useAuthorization.js';
import { useWorkspace } from '../workspace/WorkspaceProvider.jsx';
import { navigationLabel } from '../workspace/workspace.js';

const NAVIGATION_ICONS = Object.freeze({
  dashboard: GridIcon,
  analytics: GaugeIcon,
  'ai-model': SparkIcon,
  imports: DocIcon,
  'feed-review': ClipboardCheckIcon,
  transactions: ListIcon,
  alerts: AlertIcon,
  'audit-rules': CheckShieldIcon,
  reports: ReportIcon,
  settings: SettingsIcon,
  'audit-log': ScrollIcon,
  'team-activity': ActivityIcon,
  'user-management': UserCogIcon,
  cases: FolderIcon,
  vendors: BuildingIcon,
});

export default function Sidebar({ containerRef, closeButtonRef, isOpen, onClose }) {
  const { effectiveRole } = useAuthorization();
  const [importsAvailable, setImportsAvailable] = useState(false);
  // Imports are an Admin capability; feed availability comes from the shared
  // workspace context instead of a second capability request.
  useEffect(() => {
    const controller = new AbortController();
    setImportsAvailable(false);
    if (effectiveRole === 'ADMIN') {
      apiClient.get('/company-imports/capabilities', { signal: controller.signal })
        .then((value) => { if (!controller.signal.aborted) setImportsAvailable(value.enabled === true); })
        .catch(() => { if (!controller.signal.aborted) setImportsAvailable(false); });
    }
    return () => controller.abort();
  }, [effectiveRole]);
  const navigationGroups = effectiveRole ? getNavigationState(effectiveRole) : NAVIGATION_GROUPS;
  const visibleLink = (to) => {
    if (to === APPLICATION_ROUTES.AI_MODEL && !['ADMIN', 'SUPERVISOR'].includes(effectiveRole)) return false;
    if (to === APPLICATION_ROUTES.COMPANY_IMPORTS && !importsAvailable) return false;
    return true;
  };
  // In an uploaded source, Alerts presents the file's review queue as Needs Review.
  const { workspace } = useWorkspace();

  return (
    <aside ref={containerRef} tabIndex="-1" id="primary-navigation" className={`sidebar${isOpen ? ' mobile-open' : ''}`}>
      <div className="sidebar-brand">
        <Link className="sidebar-brand-label" to={APPLICATION_ROUTES.DASHBOARD} onClick={onClose}>
          <span className="sidebar-brand-icon" aria-hidden="true"><ShieldIcon width={17} height={17} /></span>
          <span className="sidebar-brand-copy"><strong>Audit System</strong><span>Continuous auditing</span></span>
        </Link>
        <button ref={closeButtonRef} type="button" className="sidebar-close-btn" aria-label="Close navigation" onClick={onClose}>
          <XIcon width={18} height={18} />
        </button>
      </div>
      <nav className="sidebar-nav" aria-label="Primary navigation">
        {navigationGroups.map((group) => ({ ...group, links: group.links.filter(({ to }) => visibleLink(to)) }))
          .filter((group) => group.links.length > 0).map((group) => (
          <div className="sidebar-nav-group" key={group.label}>
            <span className="sidebar-nav-label">{group.label}</span>
            {group.links.map(({ to, label, icon, end, restricted = false }) => {
              const Icon = NAVIGATION_ICONS[icon];
              if (restricted) {
                return (
                  <Link
                    key={to}
                    to={APPLICATION_ROUTES.FORBIDDEN}
                    state={{ from: to }}
                    className="sidebar-link is-restricted"
                    aria-label={`${label}. Restricted. Requires additional permission.`}
                    onClick={onClose}
                  >
                    <Icon aria-hidden="true" />
                    <span>{label}</span>
                    <span className="sidebar-restricted-label">
                      <LockIcon aria-hidden="true" />
                      Locked
                    </span>
                  </Link>
                );
              }

              return (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}
                  onClick={onClose}
                >
                  <Icon aria-hidden="true" />
                  <span>{navigationLabel({ to, label }, workspace)}</span>
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>
      <RolePreviewControl />
    </aside>
  );
}
