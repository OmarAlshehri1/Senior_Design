import { Routes, Route } from 'react-router-dom';
import { AppProvider } from './context/AppContext';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import AIModel from './pages/AIModel.jsx';
import AuditAnalytics from './components/AuditAnalytics.jsx';
import Transactions from './pages/Transactions';
import FeedReview from './pages/FeedReview';
import CompanyImports from './pages/CompanyImports';
import TransactionDetail from './pages/TransactionDetail';
import Alerts from './pages/Alerts';
import AuditRules from './pages/AuditRules';
import Reports from './pages/Reports';
import Settings from './pages/Settings';
import NotFound from './pages/NotFound';
import Login from './pages/Login';
import RequestAccess from './pages/RequestAccess';
import ForgotPassword from './pages/ForgotPassword';
import { AccessPending, AccountLocked, AccountDisabled, SessionExpired } from './pages/AccessStates';
import Support from './pages/Support';
import PrivacySecurity from './pages/PrivacySecurity';
import { AUTH_ROUTES } from './auth/authRoutes';
import AuthorizationProvider from './auth/AuthorizationProvider';
import RequirePermission from './auth/RequirePermission';
import { APPLICATION_ROUTES, getRoutePermission } from './auth/routeAccess';
import Forbidden from './pages/Forbidden';
import Profile from './pages/Profile';
import AuditLog from './pages/AuditLog';
import UserManagement from './pages/UserManagement';
import UserDetail from './pages/UserDetail';
import TeamActivity from './pages/TeamActivity';
import Cases from './pages/Cases';
import CaseDetail from './pages/CaseDetail';
import Vendors from './pages/Vendors';
import VendorProfile from './pages/VendorProfile';
import PasswordRecovery from './pages/PasswordRecovery.jsx';

function protectedPage(path, page) {
  return (
    <RequirePermission permission={getRoutePermission(path)} requireAuthentication={[APPLICATION_ROUTES.FEED_REVIEW, APPLICATION_ROUTES.COMPANY_IMPORTS].includes(path)}>
      {page}
    </RequirePermission>
  );
}

function ApplicationRoutes() {
  return (
    <Routes>
      <Route path={APPLICATION_ROUTES.DASHBOARD} element={protectedPage(APPLICATION_ROUTES.DASHBOARD, <Dashboard />)} />
      <Route path={APPLICATION_ROUTES.DASHBOARD_ALIAS} element={protectedPage(APPLICATION_ROUTES.DASHBOARD_ALIAS, <Dashboard />)} />
      <Route path={APPLICATION_ROUTES.TRANSACTIONS} element={protectedPage(APPLICATION_ROUTES.TRANSACTIONS, <Transactions />)} />
      <Route path={APPLICATION_ROUTES.FEED_REVIEW} element={protectedPage(APPLICATION_ROUTES.FEED_REVIEW, <FeedReview />)} />
      <Route path={APPLICATION_ROUTES.COMPANY_IMPORTS} element={protectedPage(APPLICATION_ROUTES.COMPANY_IMPORTS, <CompanyImports />)} />
      <Route path={APPLICATION_ROUTES.TRANSACTION_DETAIL} element={protectedPage(APPLICATION_ROUTES.TRANSACTION_DETAIL, <TransactionDetail />)} />
      <Route path={APPLICATION_ROUTES.ALERTS} element={protectedPage(APPLICATION_ROUTES.ALERTS, <Alerts />)} />
      <Route path={APPLICATION_ROUTES.AI_MODEL} element={protectedPage(APPLICATION_ROUTES.AI_MODEL, <AIModel />)} />
      <Route path={APPLICATION_ROUTES.ANALYTICS} element={protectedPage(APPLICATION_ROUTES.ANALYTICS, <div className="page"><AuditAnalytics /></div>)} />
      <Route path={APPLICATION_ROUTES.AUDIT_RULES} element={protectedPage(APPLICATION_ROUTES.AUDIT_RULES, <AuditRules />)} />
      <Route path={APPLICATION_ROUTES.REPORTS} element={protectedPage(APPLICATION_ROUTES.REPORTS, <Reports />)} />
      <Route path={APPLICATION_ROUTES.SETTINGS} element={protectedPage(APPLICATION_ROUTES.SETTINGS, <Settings />)} />
      <Route path={APPLICATION_ROUTES.PROFILE} element={protectedPage(APPLICATION_ROUTES.PROFILE, <Profile />)} />
      <Route path={APPLICATION_ROUTES.AUDIT_LOG} element={protectedPage(APPLICATION_ROUTES.AUDIT_LOG, <AuditLog />)} />
      <Route path={APPLICATION_ROUTES.TEAM_ACTIVITY} element={protectedPage(APPLICATION_ROUTES.TEAM_ACTIVITY, <TeamActivity />)} />
      <Route path={APPLICATION_ROUTES.USERS} element={protectedPage(APPLICATION_ROUTES.USERS, <UserManagement />)} />
      <Route path={APPLICATION_ROUTES.USER_DETAIL} element={protectedPage(APPLICATION_ROUTES.USER_DETAIL, <UserDetail />)} />
      <Route path={APPLICATION_ROUTES.CASES} element={protectedPage(APPLICATION_ROUTES.CASES, <Cases />)} />
      <Route path={APPLICATION_ROUTES.CASE_DETAIL} element={protectedPage(APPLICATION_ROUTES.CASE_DETAIL, <CaseDetail />)} />
      <Route path={APPLICATION_ROUTES.VENDORS} element={protectedPage(APPLICATION_ROUTES.VENDORS, <Vendors />)} />
      <Route path={APPLICATION_ROUTES.VENDOR_DETAIL} element={protectedPage(APPLICATION_ROUTES.VENDOR_DETAIL, <VendorProfile />)} />
      <Route path={APPLICATION_ROUTES.FORBIDDEN} element={<Forbidden />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthorizationProvider previewEnabled={import.meta.env.DEV}>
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
            <Layout>
              <ApplicationRoutes />
            </Layout>
          </AppProvider>
        )}
      />
      </Routes>
    </AuthorizationProvider>
  );
}
