import { apiClient } from '../services/apiClient.js';
import { AUTH_ERROR_CODES, AuthError } from './authErrors.js';
import { clearAuthSession, readAuthSession, saveAuthSession } from './authSession.js';

const AUTH_CODE_SET = new Set(Object.values(AUTH_ERROR_CODES));

function browserStorage() {
  try { return globalThis.sessionStorage ?? null; } catch { return null; }
}

function authError(error, fallback = AUTH_ERROR_CODES.AUTH_UNAVAILABLE) {
  if (error instanceof AuthError) return error;
  const code = AUTH_CODE_SET.has(error?.code) ? error.code
    : error?.status === 401 ? AUTH_ERROR_CODES.INVALID_CREDENTIALS
      : error?.status === 403 ? AUTH_ERROR_CODES.FORBIDDEN
        : fallback;
  return new AuthError(code, { cause: error });
}

export function createAuthService({ client = apiClient, storage = browserStorage() } = {}) {
  const getStoredSession = () => readAuthSession(storage);
  const remember = (session) => saveAuthSession(session, storage);
  const clear = () => clearAuthSession(storage);

  const ownsSession = (session) => {
    const current = getStoredSession();
    return current?.access_token === session?.access_token && current?.refresh_token === session?.refresh_token;
  };

  async function refresh(session) {
    if (!ownsSession(session)) return null;
    const result = await client.post('/auth/refresh', {
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    });
    if (!ownsSession(session)) return null;
    remember(result);
    return result;
  }

  async function getCurrentUser() {
    return client.get('/auth/me');
  }

  async function restoreSession() {
    const session = getStoredSession();
    let expected = session;
    if (!session) return null;
    try {
      let user;
      try {
        user = await getCurrentUser();
      } catch (error) {
        if (error?.status !== 401 || !session.refresh_token) throw error;
        expected = await refresh(session);
        if (!expected) return null;
        user = await getCurrentUser();
      }
      const current = getStoredSession();
      if (!ownsSession(expected) && !(current?.user?.id === user?.id && current?.user?.role === user?.role)) return null;
      remember({ ...current, user });
      return user;
    } catch (error) {
      if ([401, 403].includes(error?.status) && ownsSession(expected)) clear();
      throw authError(error, error?.status === 401
        ? AUTH_ERROR_CODES.SESSION_EXPIRED : AUTH_ERROR_CODES.AUTH_UNAVAILABLE);
    }
  }

  return Object.freeze({
    async signIn(email, password) {
      try {
        const session = await client.post('/auth/login', { email, password });
        remember(session);
        return session.user;
      } catch (error) {
        throw authError(error, AUTH_ERROR_CODES.INVALID_CREDENTIALS);
      }
    },
    async signOut() {
      const session = getStoredSession();
      try {
        await client.post('/auth/logout', {});
      } catch (error) {
        // A server-side revocation may already have occurred; local credentials
        // must still be removed even when the provider cannot be reached.
        if (ownsSession(session)) clear();
        throw authError(error);
      }
      if (ownsSession(session)) clear();
    },
    async exchange(accessToken, refreshToken) {
      try {
        const session = await client.post('/auth/exchange', {
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        remember(session);
        return session.user;
      } catch (error) {
        throw authError(error, AUTH_ERROR_CODES.SESSION_EXPIRED);
      }
    },
    async updatePassword(password) {
      try {
        await client.post('/auth/password', { password });
        clear();
      } catch (error) {
        throw authError(error, AUTH_ERROR_CODES.SESSION_EXPIRED);
      }
    },
    getSession: getStoredSession,
    restoreSession,
    getCurrentUser,
    async refreshCurrentUser() {
      const session = getStoredSession();
      if (!session) throw new AuthError(AUTH_ERROR_CODES.SESSION_EXPIRED);
      let expected = session;
      try {
        const renewed = await refresh(session);
        if (!renewed) return getStoredSession()?.user ?? null;
        expected = renewed;
        const user = await getCurrentUser();
        if (!ownsSession(renewed)) return getStoredSession()?.user ?? null;
        remember({ ...getStoredSession(), user });
        return user;
      } catch (error) {
        if ([401, 403].includes(error?.status) && ownsSession(expected)) clear();
        throw authError(error, AUTH_ERROR_CODES.SESSION_EXPIRED);
      }
    },
    async requestAccess(request) {
      try {
        return await client.post('/access-requests', request);
      } catch (error) {
        throw authError(error, AUTH_ERROR_CODES.ACCESS_REQUESTS_UNAVAILABLE);
      }
    },
    async requestPasswordReset(email) {
      try {
        return await client.post('/auth/password-reset', { email });
      } catch (error) {
        throw authError(error, AUTH_ERROR_CODES.PASSWORD_RESET_UNAVAILABLE);
      }
    },
    async requestAccountUnlock(email) {
      try {
        return await client.post('/auth/unlock-request', { email });
      } catch (error) {
        throw authError(error, AUTH_ERROR_CODES.AUTH_UNAVAILABLE);
      }
    },
    async confirmAccountUnlock(accessToken) {
      try {
        return await client.post('/auth/unlock-request/confirm', { access_token: accessToken });
      } catch (error) {
        throw authError(error, AUTH_ERROR_CODES.SESSION_EXPIRED);
      }
    },
  });
}

export const authService = createAuthService();
