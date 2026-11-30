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

const DEFAULT_TRANSACTIONS_PAGE_SIZE = 10;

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
  const [alerts, setAlerts] = useState([]);
  const [alertsLoading, setAlertsLoading] = useState(true);
  const [alertsError, setAlertsError] = useState(null);
  const [notification, setNotification] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationsError, setNotificationsError] = useState(null);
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

  const refreshNotifications = useCallback(async () => {
    if (!readAuthSession()?.access_token) {
      notificationsGeneration.current += 1;
      notificationsLoadSequence.current += 1;
      setNotifications([]);
      setUnreadNotificationCount(0);
      setNotificationsError(null);
      setNotificationsLoading(false);
      return;
    }
    const generation = notificationsGeneration.current;
    const loadSequence = ++notificationsLoadSequence.current;
    setNotificationsLoading(true);
    setNotificationsError(null);
    try {
      const result = await notificationService.listNotifications({
        query: { page: 1, page_size: 100 },
      });
      if (generation === notificationsGeneration.current && loadSequence === notificationsLoadSequence.current) {
        setNotifications(result.items);
        setUnreadNotificationCount(result.unreadCount);
      }
    } catch (error) {
      if (generation === notificationsGeneration.current && loadSequence === notificationsLoadSequence.current) {
        setNotificationsError(error instanceof Error ? error.message : 'Notifications could not be loaded.');
      }
    } finally {
      if (generation === notificationsGeneration.current && loadSequence === notificationsLoadSequence.current) setNotificationsLoading(false);
    }
  }, []);

  const markNotificationRead = useCallback(async (notificationId) => {
    const generation = notificationsGeneration.current;
    try {
      const result = await notificationService.markNotificationRead(notificationId);
      if (generation === notificationsGeneration.current) {
        setNotifications((current) => current.map((item) => item.id === notificationId
          ? { ...item, readAt: result?.readAt ?? new Date().toISOString() } : item));
        setUnreadNotificationCount((current) => Math.max(0, current - 1));
        setNotificationsError(null);
      }
    } catch (error) {
      if (generation === notificationsGeneration.current) {
        setNotificationsError(error instanceof Error ? error.message : 'Notification could not be updated.');
      }
    }
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    const generation = notificationsGeneration.current;
    try {
      await notificationService.markAllNotificationsRead();
      if (generation === notificationsGeneration.current) {
        const readAt = new Date().toISOString();
        setNotifications((current) => current.map((item) => item.readAt ? item : { ...item, readAt }));
        setUnreadNotificationCount(0);
        setNotificationsError(null);
      }
    } catch (error) {
      if (generation === notificationsGeneration.current) {
        setNotificationsError(error instanceof Error ? error.message : 'Notifications could not be updated.');
      }
    }
  }, []);

  useEffect(() => {
    let subjectId = readAuthSession()?.user?.id ?? null;
    const clearNotifications = () => {
      notificationsGeneration.current += 1;
      notificationsLoadSequence.current += 1;
      setNotifications([]);
      setUnreadNotificationCount(0);
      setNotificationsError(null);
      setNotificationsLoading(false);
    };
    const syncNotifications = (session) => {
      const nextSubjectId = session?.user?.id ?? null;
      if (nextSubjectId === subjectId) return;
      subjectId = nextSubjectId;
      notificationsGeneration.current += 1;
      if (nextSubjectId) refreshNotifications();
      else clearNotifications();
    };
    const unsubscribe = onAuthSessionChange(syncNotifications);
    if (subjectId) refreshNotifications();
    return () => {
      notificationsGeneration.current += 1;
      notificationsLoadSequence.current += 1;
      unsubscribe();
    };
  }, [refreshNotifications]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function loadTransactions() {
      setTransactionsLoading(true);
      setTransactionsError(null);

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

        setTransactions(result.items);
        setTransactionsTotal(result.total);
        setLastUpdated(new Date().toISOString());
      } catch (error) {
        if (!active || controller.signal.aborted) return;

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
  ]);

  useEffect(() => {
    const controller = new AbortController();
    setTransactionFilterOptions({ status: 'loading', value: null });
    transactionsService.getFilterOptions({ signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setTransactionFilterOptions({ status: 'success', value }); })
      .catch(() => { if (!controller.signal.aborted) setTransactionFilterOptions({ status: 'error', value: null }); });
    return () => controller.abort();
  }, [dataRevision]);

  useEffect(() => {
    let active = true;
    let controller = null;
    let loading = false;
    let rerun = false;

    async function reconcileAlerts() {
      if (loading) {
        rerun = true;
        return;
      }
      loading = true;
      do {
        rerun = false;
        controller = new AbortController();
        setAlertsLoading(true);
        setAlertsError(null);
        try {
          const result = await alertsService.list({ query: { page: 1, page_size: 10 }, signal: controller.signal });
          if (!active) return;
          // Replace the snapshot: this also removes alerts that are no longer
          // visible after a role, team, or assignment change.
          setAlerts(result.items);
          setLastUpdated(new Date().toISOString());
        } catch (error) {
          if (!active || controller.signal.aborted) return;
          setAlerts([]);
          setAlertsError(error instanceof Error ? error.message : 'Alerts could not be loaded.');
        } finally {
          if (active) setAlertsLoading(false);
        }
      } while (active && rerun);
      loading = false;
    }

    reconcileAlertsRef.current = reconcileAlerts;
    const unsubscribe = realtimeService.onMessage((event) => {
      if (event.type === 'alerts.changed' || event.type === 'alerts.catch_up') {
        refreshApplicationData();
      }
    });
    realtimeService.connect();
    reconcileAlerts();

    return () => {
      active = false;
      controller?.abort();
      reconcileAlertsRef.current = null;
      unsubscribe();
      realtimeService.disconnect();
    };
  }, []);
  useEffect(() => {
    if (dataRevision > 0) {
      reconcileAlertsRef.current?.();
      refreshNotifications();
    }
  }, [dataRevision, refreshNotifications]);

  useEffect(() => {
    const refreshVisible = () => { if (document.visibilityState === 'visible') refreshApplicationData(); };
    window.addEventListener('focus', refreshVisible);
    return () => window.removeEventListener('focus', refreshVisible);
  }, [refreshApplicationData]);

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
