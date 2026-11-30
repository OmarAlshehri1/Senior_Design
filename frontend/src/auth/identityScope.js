// Cache ownership only. Transaction authorization remains on the backend.
export function identityScopeKey({ mode, user, effectiveRole }) {
  return JSON.stringify([mode ?? null, user?.id ?? null, effectiveRole ?? null, user?.accountStatus ?? user?.account_status ?? null]);
}
