import { notificationSound } from '../notifications/notificationSound.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AppContext from './contextStore';
import useAuthorization from '../auth/useAuthorization.js';
import { identityScopeKey } from '../auth/identityScope.js';
import { deriveDashboardSummary } from '../utils/dashboard';
import { EMPTY_TRANSACTION_FILTERS, findTransactionById } from '../utils/transactions';
import { alertsService } from '../services/alertsService';
import { realtimeService } from '../services/realtimeService';
import { transactionsService } from '../services/transactionsService';
import { notificationService } from '../notifications/notificationService.js';
import { onAuthSessionChange, readAuthSession } from '../auth/authSession.js';
import { createInvalidationCoalescer, createNewNotificationDetector, isRiskWarningNotification, liveToastContent, nextRiskWarning } from '../notifications/notificationFeed.js';

const DEFAULT_TRANSACTIONS_PAGE_SIZE = 10;
const NOTIFICATION_POLL_MS = 60000;

export function AppProvider({ children }) {
  const authorization = useAuthorization();
  return <AppState key={identityScopeKey(authorization)}>{children}</AppState>;
}

function AppState({ children }) {
  const [transactions, setTransactions] = useState([]);
  const [transactionsLoading, setTransactionsLoading] = useState(true);
  const [transactionsError, setTransactionsError] = useState(null);
  const [transactionsTotal, setTransactionsTotal] = useState(0);
  const [transactionsPage, setTransactionsPage] = useState(1);
  const [transactionsPageSize, setTransactionsPageSize] = useState(DEFAULT_TRANSACTIONS_PAGE_SIZE);
  const [transactionsSearch, setTransactionsSearch] = useState('');
  const [transactionsSortBy, setTransactionsSortBy] = useState('newest');
  const [transactionsFilters, setTransactionsFilters] = useState(EMPTY_TRANSACTION_FILTERS);
  const [transactionFilterOptions, setTransactionFilterOptions] = useState({ status: 'loading', value: null });
  // The transactions collection is loaded only while a page that shows it is
  // mounted, so Dashboard, Reports and other pages never pay for it.
  const [transactionsWatchers, setTransactionsWatchers] = useState(0);
  const transactionsWanted = transactionsWatchers > 0;
  const [transactionsRefreshing, setTransactionsRefreshing] = useState(false);
  const transactionsQueryRef = useRef(null);
  const watchTransactions = useCallback(() => {
    setTransactionsWatchers((count) => count + 1);
    return () => setTransactionsWatchers((count) => Math.max(0, count - 1));
  }, []);
  const [alerts, setAlerts] = useState([]);
  const [alertsLoading, setAlertsLoading] = useState(true);
  const [alertsError, setAlertsError] = useState(null);
  const [notification, setNotification] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationsError, setNotificationsError] = useState(null);
  const [notificationsLoaded, setNotificationsLoaded] = useState(false);
  const [liveNotification, setLiveNotification] = useState(null);
  // Page-top MEDIUM/HIGH warning from a confirmed risk-alert notification.
  const [riskWarning, setRiskWarning] = useState(null);
  const [notificationPulse, setNotificationPulse] = useState(0);
  const [liveRevision, setLiveRevision] = useState(0);
  const [realtimeState, setRealtimeState] = useState(() => realtimeService.getState?.() ?? null);
  const notificationsRef = useRef([]);
  const notificationDetector = useRef(null);
  if (notificationDetector.current === null) notificationDetector.current = createNewNotificationDetector();
  const notificationsGeneration = useRef(0);
  const notificationsLoadSequence = useRef(0);
  const reconcileAlertsRef = useRef(null);
  const [dataRevision, setDataRevision] = useState(0);
  const refreshApplicationData = useCallback(() => setDataRevision((value) => value + 1), []);
  const [lastUpdated, setLastUpdated] = useState(null);

  const showNotification = useCallback((message, type = 'success') => {
    const key = Date.now();
    setNotification({ message, type, key });
    setTimeout(() => {
      setNotification((current) => (current?.key === key ? null : current));
    }, 3500);
  }, []);

  const dismissLiveNotification = useCallback(() => setLiveNotification(null), []);
  // Visual only: never marks the notification read and never reviews the alert.
  const dismissRiskWarning = useCallback(() => setRiskWarning(null), []);

  // Authoritative REST is the only notification source. `quiet` refreshes keep
  // the current list on screen without a visible refreshing state.
  const refreshNotifications = useCallback(async ({ quiet = false } = {}) => {
    if (!readAuthSession()?.access_token) {
      notificationsGeneration.current += 1;
      notificationsLoadSequence.current += 1;
      notificationDetector.current.reset();
      notificationsRef.current = [];
      setNotifications([]);
      setUnreadNotificationCount(0);
      setNotificationsLoaded(false);
      setNotificationsError(null);
      setNotificationsLoading(false);
      setLiveNotification(null);
      setRiskWarning(null);
      return;
    }
    const generation = notificationsGeneration.current;
    const loadSequence = ++notificationsLoadSequence.current;
    const current = () => generation === notificationsGeneration.current && loadSequence === notificationsLoadSequence.current;
    if (!quiet) {
      setNotificationsLoading(true);
      setNotificationsError(null);
    }
    try {
      const result = await notificationService.listNotifications({
        query: { page: 1, page_size: 100 },
      });
      if (current()) {
        notificationsRef.current = result.items;
        setNotifications(result.items);
        setUnreadNotificationCount(result.unreadCount);
        setNotificationsLoaded(true);
        setNotificationsError(null);
        // The first response for this identity is the baseline; only later
        // authoritative additions are announced.
        const fresh = notificationDetector.current.observe(result.items);
        notificationSound.playFresh(fresh);
        // Confirmed risk alerts lead the page-top warning; everything else keeps the toast.
        if (fresh.some(isRiskWarningNotification)) setRiskWarning((current) => nextRiskWarning(current, fresh));
        const content = liveToastContent(fresh.filter((item) => !isRiskWarningNotification(item)));
        if (content) setLiveNotification({ key: `${content.notification.id}:${loadSequence}`, ...content });
        if (fresh.length) setNotificationPulse((value) => value + 1);
      }
    } catch (error) {
      if (current()) {
        setNotificationsError(error instanceof Error && error.message ? error.message : 'Notifications could not be loaded.');
      }
    } finally {
      if (current()) setNotificationsLoading(false);
    }
  }, []);

  // Read state changes only after the backend confirms them; failures are
  // rethrown so the caller can explain them while unread styling remains.
  const markNotificationRead = useCallback(async (notificationId) => {
    const generation = notificationsGeneration.current;
    const result = await notificationService.markNotificationRead(notificationId);
    if (generation !== notificationsGeneration.current) return;
    // A list fetched before this confirmation must not restore the unread state.
    notificationsLoadSequence.current += 1;
    setNotificationsLoading(false);
    const wasUnread = notificationsRef.current.some((item) => item.id === notificationId && item.readAt === null);
    const readAt = result?.readAt ?? new Date().toISOString();
    notificationsRef.current = notificationsRef.current.map((item) => item.id === notificationId ? { ...item, readAt: item.readAt ?? readAt } : item);
    setNotifications(notificationsRef.current);
    if (wasUnread) setUnreadNotificationCount((count) => Math.max(0, count - 1));
    setLiveNotification((toast) => (toast?.notification?.id === notificationId ? null : toast));
    setRiskWarning((warning) => (warning?.notification?.id === notificationId ? null : warning));
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    const generation = notificationsGeneration.current;
    await notificationService.markAllNotificationsRead();
    if (generation !== notificationsGeneration.current) return;
    const readAt = new Date().toISOString();
    notificationsRef.current = notificationsRef.current.map((item) => item.readAt ? item : { ...item, readAt });
    setNotifications(notificationsRef.current);
    setUnreadNotificationCount(0);
    setLiveNotification(null);
    setRiskWarning(null);
    // Reconcile server read timestamps and anything that arrived meanwhile.
    refreshNotifications({ quiet: true });
  }, [refreshNotifications]);

  useEffect(() => {
    let subjectId = readAuthSession()?.user?.id ?? null;
    const clearNotifications = () => {
      notificationsGeneration.current += 1;
      notificationsLoadSequence.current += 1;
      notificationsRef.current = [];
      setNotifications([]);
      setUnreadNotificationCount(0);
      setNotificationsLoaded(false);
      setNotificationsError(null);
      setNotificationsLoading(false);
    };
    const syncNotifications = (session) => {
      const nextSubjectId = session?.user?.id ?? null;
      if (nextSubjectId === subjectId) return;
      subjectId = nextSubjectId;
      // A different subject never inherits the previous list, baseline or toast.
      clearNotifications();
      notificationDetector.current.reset();
      setLiveNotification(null);
      setRiskWarning(null);
      if (nextSubjectId) refreshNotifications();
    };
    const unsubscribe = onAuthSessionChange(syncNotifications);
    if (subjectId) refreshNotifications();
    return () => {
      notificationsGeneration.current += 1;
      notificationsLoadSequence.current += 1;
      unsubscribe();
    };
  }, [refreshNotifications]);

  // REST fallback for notification events that are not broadcast on the alert
  // stream (for example case assignment). Visible tabs only; one small request.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && readAuthSession()?.access_token) refreshNotifications({ quiet: true });
    }, NOTIFICATION_POLL_MS);
    return () => clearInterval(timer);
  }, [refreshNotifications]);

  useEffect(() => {
    if (typeof realtimeService.onStateChange !== 'function') return undefined;
    setRealtimeState(realtimeService.getState?.() ?? null);
    return realtimeService.onStateChange((state) => setRealtimeState(state));
  }, []);

  useEffect(() => {
    if (!transactionsWanted) return undefined;
    const controller = new AbortController();
    let active = true;
    const queryKey = JSON.stringify([transactionsPage, transactionsPageSize, transactionsSearch, transactionsSortBy, transactionsFilters]);
    // Same query, newer data (live refresh): keep the current rows visible.
    const background = transactionsQueryRef.current === queryKey;

    async function loadTransactions() {
      if (background) setTransactionsRefreshing(true);
      else { setTransactionsLoading(true); setTransactionsError(null); }

      try {
        const result = await transactionsService.list({
          query: {
            page: transactionsPage,
            page_size: transactionsPageSize,
            search: transactionsSearch || undefined,
            sort_by: transactionsSortBy,
            // Authoritative server filters, applied before paging and count.
            risk: transactionsFilters.risk || undefined,
            rule_status: transactionsFilters.ruleStatus || undefined,
            category: transactionsFilters.category || undefined,
          },
          signal: controller.signal,
        });

        if (!active) return;

        transactionsQueryRef.current = queryKey;
        setTransactions(result.items);
        setTransactionsTotal(result.total);
        setTransactionsError(null);
        setLastUpdated(new Date().toISOString());
      } catch (error) {
        if (!active || controller.signal.aborted) return;

        transactionsQueryRef.current = null;
        setTransactions([]);
        setTransactionsTotal(0);
        setTransactionsError(
          error instanceof Error
            ? error.message
            : 'Transactions could not be loaded.'
        );
      } finally {
        if (active) {
          setTransactionsLoading(false);
          setTransactionsRefreshing(false);
        }
      }
    }

    loadTransactions();

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    transactionsPage,
    transactionsPageSize,
    transactionsSearch,
    transactionsSortBy,
    transactionsFilters,
    dataRevision,
    transactionsWanted,
  ]);

  useEffect(() => {
    if (!transactionsWanted) return undefined;
    const controller = new AbortController();
    // Keep the current options during a live refresh; only the first load shows loading.
    setTransactionFilterOptions((current) => (current.status === 'success' ? current : { status: 'loading', value: null }));
    transactionsService.getFilterOptions({ signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setTransactionFilterOptions({ status: 'success', value }); })
      .catch(() => { if (!controller.signal.aborted) setTransactionFilterOptions((current) => (current.status === 'success' ? current : { status: 'error', value: null })); });
    return () => controller.abort();
  }, [dataRevision, transactionsWanted]);

  useEffect(() => {
    let active = true;
    let controller = null;
    let loading = false;
    let rerun = false;
    let hasSnapshot = false;

    async function reconcileAlerts() {
      if (loading) {
        rerun = true;
        return;
      }
      loading = true;
      do {
        rerun = false;
        controller = new AbortController();
        // Background reconciles keep the current snapshot on screen.
        if (!hasSnapshot) setAlertsLoading(true);
        try {
          const result = await alertsService.list({ query: { page: 1, page_size: 10 }, signal: controller.signal });
          if (!active) return;
          // Replace the snapshot: this also removes alerts that are no longer
          // visible after a role, team, or assignment change.
          hasSnapshot = true;
          setAlerts(result.items);
          setAlertsError(null);
          setLastUpdated(new Date().toISOString());
        } catch (error) {
          if (!active || controller.signal.aborted) return;
          hasSnapshot = false;
          setAlerts([]);
          setAlertsError(error instanceof Error ? error.message : 'Alerts could not be loaded.');
        } finally {
          if (active) setAlertsLoading(false);
        }
      } while (active && rerun);
      loading = false;
    }

    reconcileAlertsRef.current = reconcileAlerts;
    realtimeService.connect();
    reconcileAlerts();

    return () => {
      active = false;
      controller?.abort();
      reconcileAlertsRef.current = null;
      realtimeService.disconnect();
    };
  }, []);

  // The socket is an invalidation signal only: its payload is never read as
  // data. Alert changes can also change Auditor transaction scope, so mounted
  // authoritative views reconcile through REST. Bursts (including reconnect
  // catch-up and tab focus) collapse into one immediate and one trailing run.
  useEffect(() => {
    // A single live transaction refreshes immediately (leading edge); a burst
    // such as a bulk seed collapses into at most one reconcile every 2 seconds.
    const live = createInvalidationCoalescer(() => {
      setLiveRevision((value) => value + 1);
      refreshApplicationData();
    }, { windowMs: 2000 });
    const unsubscribe = realtimeService.onMessage((event) => {
      if (['alerts.changed', 'alerts.catch_up', 'transactions.changed'].includes(event?.type)) live.trigger();
    });
    const refreshVisible = () => { if (document.visibilityState === 'visible') live.trigger(); };
    window.addEventListener('focus', refreshVisible);
    return () => {
      live.cancel();
      unsubscribe();
      window.removeEventListener('focus', refreshVisible);
    };
  }, [refreshApplicationData]);
  useEffect(() => {
    if (dataRevision > 0) {
      reconcileAlertsRef.current?.();
      // Existing items stay visible; new authoritative records are detected
      // against the baseline inside refreshNotifications.
      refreshNotifications({ quiet: true });
    }
  }, [dataRevision, refreshNotifications]);

  const markAlertReviewed = useCallback(async (transactionId, status = 'REVIEWED', note = null, linkedAlert = null) => {
    const alert = alerts.find(
      (item) => item.transactionId === transactionId
    ) ?? (linkedAlert?.transactionId === transactionId ? linkedAlert : null);

    if (!alert?.id) {
      throw new Error('The alert could not be found.');
    }

    const reviewedAlert = status === 'REVIEWED'
      ? await alertsService.markReviewed(alert.id)
      : await alertsService.updateReview(alert.id, status, note);

    if (!reviewedAlert?.id) {
      throw new Error('The alert could not be reviewed.');
    }

    setAlerts((previous) => previous.map((item) => (
      item.id === reviewedAlert.id
        ? reviewedAlert
        : item
    )));
    setLastUpdated(new Date().toISOString());

    return reviewedAlert;
  }, [alerts]);

  const setAlertAssignment = useCallback((alertId, assignment) => {
    refreshApplicationData();
    setAlerts((previous) => previous.map((alert) => alert.id === alertId ? { ...alert, assignment: assignment ? {
      assigneeId: assignment.assignee_id ?? assignment.assigneeId ?? null,
      assigneeName: assignment.assignee_name ?? assignment.assigneeName ?? null,
      status: assignment.status ?? null,
    } : null } : alert));
  }, [refreshApplicationData]);

  const getTransaction = useCallback(
    (id) => findTransactionById(transactions, id),
    [transactions]
  );

  const getAlertForTransaction = useCallback(
    (transactionId) => alerts.find((alert) => alert.transactionId === transactionId),
    [alerts]
  );

  const { summary, riskCounts, riskOverview } = useMemo(
    () => deriveDashboardSummary(transactions),
    [transactions]
  );

  const value = useMemo(
    () => ({
      transactions,
      transactionsLoading,
      transactionsRefreshing,
      watchTransactions,
      transactionsError,
      transactionsTotal,
      transactionsPage,
      transactionsPageSize,
      setTransactionsPageSize,
      setTransactionsPage,
      transactionsSearch,
      setTransactionsSearch,
      transactionsSortBy,
      setTransactionsSortBy,
      transactionsFilters,
      setTransactionsFilters,
      transactionFilterOptions,
      alerts,
      alertsLoading,
      alertsError,
      summary,
      riskCounts,
      riskOverview,
      notification,
      notifications,
      unreadNotificationCount,
      notificationsLoading,
      notificationsError,
      notificationsLoaded,
      liveNotification,
      dismissLiveNotification,
      riskWarning,
      dismissRiskWarning,
      notificationPulse,
      liveRevision,
      realtimeState,
      dataRevision,
      refreshApplicationData,
      lastUpdated,
      showNotification,
      refreshNotifications,
      markNotificationRead,
      markAllNotificationsRead,
      markAlertReviewed,
      setAlertAssignment,
      getTransaction,
      getAlertForTransaction,
    }),
    [
      transactions,
      transactionsLoading,
      transactionsRefreshing,
      watchTransactions,
      transactionsError,
      transactionsTotal,
      transactionsPage,
      transactionsPageSize,
      transactionsSearch,
      transactionsSortBy,
      transactionsFilters,
      transactionFilterOptions,
      alerts,
      alertsLoading,
      alertsError,
      summary,
      riskCounts,
      riskOverview,
      notification,
      notifications,
      unreadNotificationCount,
      notificationsLoading,
      notificationsError,
      notificationsLoaded,
      liveNotification,
      dismissLiveNotification,
      riskWarning,
      dismissRiskWarning,
      notificationPulse,
      liveRevision,
      realtimeState,
      dataRevision,
      refreshApplicationData,
      lastUpdated,
      showNotification,
      refreshNotifications,
      markNotificationRead,
      markAllNotificationsRead,
      markAlertReviewed,
      setAlertAssignment,
      getTransaction,
      getAlertForTransaction,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
