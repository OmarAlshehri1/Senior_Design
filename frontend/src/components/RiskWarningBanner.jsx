import useApp from '../context/useApp';
import useNotificationNavigation from '../notifications/useNotificationNavigation.js';
import { TriangleAlertIcon, XIcon } from './icons.jsx';
import './riskWarning.css';

const SEVERITY = Object.freeze({
  HIGH: { label: 'High risk', tone: 'high', heading: 'High-risk alert' },
  MEDIUM: { label: 'Medium risk', tone: 'medium', heading: 'Medium-risk alert' },
});

// Page-top warning for a confirmed backend risk-alert notification.
// Review opens the authorized alert workflow (the page reloads the alert
// through its own endpoint). Dismiss only hides this banner: it never marks
// the notification read and never reviews or resolves the alert.
export function RiskWarning({ warning, onDismiss, onReview, reviewAvailable }) {
  const severity = SEVERITY[warning.severity] ?? SEVERITY.MEDIUM;
  const urgent = warning.severity === 'HIGH';
  return <section className={`risk-warning risk-warning-${severity.tone}`} aria-labelledby="risk-warning-title"
    onKeyDown={(event) => { if (event.key === 'Escape') onDismiss?.(); }}>
    <span className="risk-warning-icon" aria-hidden="true"><TriangleAlertIcon width={20} height={20} /></span>
    <div className="risk-warning-copy" role={urgent ? 'alert' : 'status'} aria-live={urgent ? 'assertive' : 'polite'} aria-atomic="true">
      <p className="risk-warning-eyebrow"><span className={`risk-warning-severity tone-${severity.tone}`}>{severity.label}</span><span>New alert · confirmed by the server</span></p>
      <p className="risk-warning-title" id="risk-warning-title">{warning.title || severity.heading}</p>
      {warning.message && <p className="risk-warning-message">{warning.message}</p>}
      {warning.additional > 0 && <p className="risk-warning-more">+{warning.additional} more new risk {warning.additional === 1 ? 'alert' : 'alerts'} in Notifications</p>}
    </div>
    <div className="risk-warning-actions">
      {reviewAvailable && <button type="button" className={`btn ${urgent ? 'btn-danger' : 'btn-primary'} risk-warning-review`} onClick={onReview}>Review</button>}
      <button type="button" className="btn btn-secondary risk-warning-dismiss" onClick={onDismiss} aria-label="Dismiss warning (the alert stays open)">
        <XIcon width={15} height={15} aria-hidden="true" /><span>Dismiss</span>
      </button>
    </div>
  </section>;
}

export default function RiskWarningBanner() {
  const { riskWarning, dismissRiskWarning } = useApp();
  const { routeFor, openNotification } = useNotificationNavigation();
  if (!riskWarning) return null;
  const route = routeFor(riskWarning.notification);
  return <RiskWarning key={riskWarning.key} warning={riskWarning} reviewAvailable={Boolean(route)} onDismiss={dismissRiskWarning}
    onReview={() => { openNotification(riskWarning.notification); dismissRiskWarning(); }} />;
}
