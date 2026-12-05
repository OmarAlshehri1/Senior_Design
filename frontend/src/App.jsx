import { lazy, Suspense } from 'react';
import { Routes, Route } from 'react-router-dom';
import { LoadingState } from './components/RequestStateView.jsx';
import { AppProvider } from './context/AppContext';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import NotFound from './pages/NotFound';
import Login from './pages/Login';
import { AUTH_ROUTES } from './auth/authRoutes';
import AuthorizationProvider from './auth/AuthorizationProvider';
import RequirePermission from './auth/RequirePermission';
import { APPLICATION_ROUTES, getRoutePermission } from './auth/routeAccess';
import Forbidden from './pages/Forbidden';
import WorkspaceProvider, { WorkspaceRoute } from './workspace/WorkspaceProvider.jsx';

// Route-level code splitting: the first screen (Dashboard, Login) stays in the
// main bundle; other pages load on first visit.
const AIModel = lazy(() => import('./pages/AIModel.jsx'));
const AuditAnalytics = lazy(() => import('./components/AuditAnalytics.jsx'));
const Transactions = lazy(() => import('./pages/Transactions'));
const FeedReview = lazy(() => import('./pages/FeedReview'));
const CompanyImports = lazy(() => import('./pages/CompanyImports'));
const TransactionDetail = lazy(() => import('./pages/TransactionDetail'));
const Alerts = lazy(() => import('./pages/Alerts'));
const AuditRules = lazy(() => import('./pages/AuditRules'));
const Reports = lazy(() => import('./pages/Reports'));
const Settings = lazy(() => import('./pages/Settings'));
const RequestAccess = lazy(() => import('./pages/RequestAccess'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const Support = lazy(() => import('./pages/Support'));
const PrivacySecurity = lazy(() => import('./pages/PrivacySecurity'));
const Profile = lazy(() => import('./pages/Profile'));
const AuditLog = lazy(() => import('./pages/AuditLog'));
const UserManagement = lazy(() => import('./pages/UserManagement'));
const UserDetail = lazy(() => import('./pages/UserDetail'));
const TeamActivity = lazy(() => import('./pages/TeamActivity'));
const Cases = lazy(() => import('./pages/Cases'));
const CaseDetail = lazy(() => import('./pages/CaseDetail'));
const Vendors = lazy(() => import('./pages/Vendors'));
const VendorProfile = lazy(() => import('./pages/VendorProfile'));
const UploadedDashboard = lazy(() => import('./workspace/UploadedDashboard.jsx'));
const UploadedTransactions = lazy(() => import('./workspace/UploadedPages.jsx').then((module) => ({ default: module.UploadedTransactions })));
const UploadedExceptions = lazy(() => import('./workspace/UploadedPages.jsx').then((module) => ({ default: module.UploadedExceptions })));
const UploadedVendors = lazy(() => import('./workspace/UploadedVendors.jsx'));
const UploadedReports = lazy(() => import('./workspace/UploadedPages.jsx').then((module) => ({ default: module.UploadedReports })));
const PasswordRecovery = lazy(() => import('./pages/PasswordRecovery.jsx'));
const AccessPending = lazy(() => import('./pages/AccessStates').then((module) => ({ default: module.AccessPending })));
const AccountLocked = lazy(() => import('./pages/AccessStates').then((module) => ({ default: module.AccountLocked })));
const AccountDisabled = lazy(() => import('./pages/AccessStates').then((module) => ({ default: module.AccountDisabled })));
const SessionExpired = lazy(() => import('./pages/AccessStates').then((module) => ({ default: module.SessionExpired })));

function PageFallback() {
  return <div className="page"><section className="panel"><LoadingState message="Loading page…" /></section></div>;
}

function protectedPage(path, page) {
  return (
    <RequirePermission permission={getRoutePermission(path)} requireAuthentication={[APPLICATION_ROUTES.FEED_REVIEW, APPLICATION_ROUTES.COMPANY_IMPORTS].includes(path)}>
      {page}
    </RequirePermission>
  );
}

function ApplicationRoutes() {
  return (
    <Suspense fallback={<PageFallback />}>
    <Routes>
      {/* Dashboard, Transactions, Alerts (Needs Review) and Reports follow the data source chosen in Settings. */}
      <Route path={APPLICATION_ROUTES.DASHBOARD} element={protectedPage(APPLICATION_ROUTES.DASHBOARD, <WorkspaceRoute connected={<Dashboard />} uploaded={(source) => <UploadedDashboard key={source} sourceId={source} />} />)} />
      <Route path={APPLICATION_ROUTES.DASHBOARD_ALIAS} element={protectedPage(APPLICATION_ROUTES.DASHBOARD_ALIAS, <WorkspaceRoute connected={<Dashboard />} uploaded={(source) => <UploadedDashboard key={source} sourceId={source} />} />)} />
      <Route path={APPLICATION_ROUTES.TRANSACTIONS} element={protectedPage(APPLICATION_ROUTES.TRANSACTIONS, <WorkspaceRoute connected={<Transactions />} uploaded={(source) => <UploadedTransactions key={source} sourceId={source} />} />)} />
      <Route path={APPLICATION_ROUTES.FEED_REVIEW} element={protectedPage(APPLICATION_ROUTES.FEED_REVIEW, <FeedReview />)} />
      <Route path={APPLICATION_ROUTES.COMPANY_IMPORTS} element={protectedPage(APPLICATION_ROUTES.COMPANY_IMPORTS, <CompanyImports />)} />
      <Route path={APPLICATION_ROUTES.TRANSACTION_DETAIL} element={protectedPage(APPLICATION_ROUTES.TRANSACTION_DETAIL, <TransactionDetail />)} />
      <Route path={APPLICATION_ROUTES.ALERTS} element={protectedPage(APPLICATION_ROUTES.ALERTS, <WorkspaceRoute connected={<Alerts />} uploaded={(source) => <UploadedExceptions key={source} sourceId={source} />} />)} />
      <Route path={APPLICATION_ROUTES.AI_MODEL} element={protectedPage(APPLICATION_ROUTES.AI_MODEL, <AIModel />)} />
      <Route path={APPLICATION_ROUTES.ANALYTICS} element={protectedPage(APPLICATION_ROUTES.ANALYTICS, <div className="page"><AuditAnalytics /></div>)} />
      <Route path={APPLICATION_ROUTES.AUDIT_RULES} element={protectedPage(APPLICATION_ROUTES.AUDIT_RULES, <AuditRules />)} />
      <Route path={APPLICATION_ROUTES.REPORTS} element={protectedPage(APPLICATION_ROUTES.REPORTS, <WorkspaceRoute connected={<Reports />} uploaded={(source) => <UploadedReports key={source} sourceId={source} />} />)} />
      <Route path={APPLICATION_ROUTES.SETTINGS} element={protectedPage(APPLICATION_ROUTES.SETTINGS, <Settings />)} />
      <Route path={APPLICATION_ROUTES.PROFILE} element={protectedPage(APPLICATION_ROUTES.PROFILE, <Profile />)} />
      <Route path={APPLICATION_ROUTES.AUDIT_LOG} element={protectedPage(APPLICATION_ROUTES.AUDIT_LOG, <AuditLog />)} />
      <Route path={APPLICATION_ROUTES.TEAM_ACTIVITY} element={protectedPage(APPLICATION_ROUTES.TEAM_ACTIVITY, <TeamActivity />)} />
      <Route path={APPLICATION_ROUTES.USERS} element={protectedPage(APPLICATION_ROUTES.USERS, <UserManagement />)} />
      <Route path={APPLICATION_ROUTES.USER_DETAIL} element={protectedPage(APPLICATION_ROUTES.USER_DETAIL, <UserDetail />)} />
      <Route path={APPLICATION_ROUTES.CASES} element={protectedPage(APPLICATION_ROUTES.CASES, <Cases />)} />
      <Route path={APPLICATION_ROUTES.CASE_DETAIL} element={protectedPage(APPLICATION_ROUTES.CASE_DETAIL, <CaseDetail />)} />
      <Route path={APPLICATION_ROUTES.VENDORS} element={protectedPage(APPLICATION_ROUTES.VENDORS, <WorkspaceRoute connected={<Vendors />} uploaded={(source) => <UploadedVendors key={source} sourceId={source} />} />)} />
      <Route path={APPLICATION_ROUTES.VENDOR_DETAIL} element={protectedPage(APPLICATION_ROUTES.VENDOR_DETAIL, <VendorProfile />)} />
      <Route path={APPLICATION_ROUTES.FORBIDDEN} element={<Forbidden />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <AuthorizationProvider previewEnabled={import.meta.env.DEV}>
      <Suspense fallback={<PageFallback />}>
      <Routes>
      <Route path={AUTH_ROUTES.LOGIN} element={<Login />} />
      <Route path={AUTH_ROUTES.REQUEST_ACCESS} element={<RequestAccess />} />
      <Route path={AUTH_ROUTES.FORGOT_PASSWORD} element={<ForgotPassword />} />
      <Route path={AUTH_ROUTES.PASSWORD_RECOVERY} element={<PasswordRecovery />} />
      <Route path={AUTH_ROUTES.ACCESS_PENDING} element={<AccessPending />} />
      <Route path={AUTH_ROUTES.ACCOUNT_LOCKED} element={<AccountLocked />} />
      <Route path={AUTH_ROUTES.ACCOUNT_DISABLED} element={<AccountDisabled />} />
      <Route path={AUTH_ROUTES.SESSION_EXPIRED} element={<SessionExpired />} />
      <Route path={AUTH_ROUTES.SUPPORT} element={<Support />} />
      <Route path={AUTH_ROUTES.PRIVACY_SECURITY} element={<PrivacySecurity />} />
      <Route
        path="*"
        element={(
          <AppProvider>
            <WorkspaceProvider>
              <Layout>
                <ApplicationRoutes />
              </Layout>
            </WorkspaceProvider>
          </AppProvider>
        )}
      />
      </Routes>
      </Suspense>
    </AuthorizationProvider>
  );
}
