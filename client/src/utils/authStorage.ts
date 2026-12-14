export interface StoredAuthUser {
  token: string;
  username: string;
  role: string;
  branchID: number;
  defaultBranchID?: number;
  branchName: string;
  financialYearID: number;
  financialYearCode: string;
  businessDate: string;
  requirePasswordChange: boolean;
  userID?: number;
  roleName?: string;
  branchType?: string;
}

const AUTH_USER_KEY = 'bhisi_user';
const AUTH_BRANCH_KEY = 'globalBranchId';
const JUST_LOGGED_IN_KEY = 'just_logged_in';
const TAB_UNLOAD_AT_KEY = 'cbs_tab_unload_at';
const AUTO_LOGOUT_NOTICE_KEY = 'cbs_auto_logout_notice';
const RELOAD_GRACE_MS = 4000;

let bootInitialized = false;
let unloadListenersRegistered = false;

export function clearLegacyLocalAuth(): void {
  try {
    localStorage.removeItem(AUTH_USER_KEY);
    localStorage.removeItem('token');
  } catch {
    // ignore storage access errors
  }
}

export function clearStoredAuthSession(markAutoLogoutNotice = false): void {
  try {
    sessionStorage.removeItem(AUTH_USER_KEY);
    sessionStorage.removeItem(AUTH_BRANCH_KEY);
    sessionStorage.removeItem(JUST_LOGGED_IN_KEY);
    sessionStorage.removeItem(TAB_UNLOAD_AT_KEY);
    if (markAutoLogoutNotice) {
      sessionStorage.setItem(AUTO_LOGOUT_NOTICE_KEY, '1');
    }
  } catch {
    // ignore
  }
  try {
    localStorage.removeItem(AUTH_USER_KEY);
    localStorage.removeItem('token');
    localStorage.removeItem(AUTH_BRANCH_KEY);
  } catch {
    // ignore
  }
}

export function consumeAutoLogoutNotice(): boolean {
  try {
    const val = sessionStorage.getItem(AUTO_LOGOUT_NOTICE_KEY);
    if (val === '1') {
      sessionStorage.removeItem(AUTO_LOGOUT_NOTICE_KEY);
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export function getStoredAuthUserRaw(): string | null {
  try {
    return sessionStorage.getItem(AUTH_USER_KEY);
  } catch {
    return null;
  }
}

export function getStoredAuthUser(): StoredAuthUser | null {
  const raw = getStoredAuthUserRaw();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && (parsed.token || parsed.username)) {
      return parsed as StoredAuthUser;
    }
    clearStoredAuthSession(false);
    return null;
  } catch {
    clearStoredAuthSession(false);
    return null;
  }
}

export function getStoredAuthToken(): string | null {
  const user = getStoredAuthUser();
  return user?.token || null;
}

export function setStoredAuthUser(userData: StoredAuthUser, markJustLoggedIn = false): void {
  try {
    sessionStorage.setItem(AUTH_USER_KEY, JSON.stringify(userData));
    sessionStorage.removeItem(AUTO_LOGOUT_NOTICE_KEY);
    if (markJustLoggedIn) {
      sessionStorage.setItem(JUST_LOGGED_IN_KEY, 'true');
    }
    if (userData?.branchID) {
      sessionStorage.setItem(AUTH_BRANCH_KEY, userData.branchID.toString());
    }
  } catch {
    // ignore
  }
  // Never persist auth tokens in localStorage so closing tab/browser always logs out
  clearLegacyLocalAuth();
}

export function setStoredBranchId(branchId: string): void {
  try {
    sessionStorage.setItem(AUTH_BRANCH_KEY, branchId);
  } catch {
    // ignore
  }
}

export function getStoredBranchId(): string | null {
  try {
    return sessionStorage.getItem(AUTH_BRANCH_KEY);
  } catch {
    return null;
  }
}

/**
 * Runs once per browser page load (before AuthProvider / prewarm):
 * 1. Purges any legacy localStorage auth tokens so browser/tab close always logs out.
 * 2. Distinguishes genuine in-tab refresh (F5 / Ctrl+R) from Chrome/Edge session restore
 *    ("Continue where you left off"), Ctrl+Shift+T (Reopen Closed Tab), or Duplicate Tab.
 *    Any restored or duplicated tab is immediately logged out to the Login page.
 */
export function initializeAuthSessionOnBoot(): void {
  if (typeof window === 'undefined') return;

  if (!unloadListenersRegistered) {
    unloadListenersRegistered = true;
    const markUnloadTimestamp = () => {
      try {
        if (sessionStorage.getItem(AUTH_USER_KEY)) {
          sessionStorage.setItem(TAB_UNLOAD_AT_KEY, String(Date.now()));
        }
      } catch {
        // ignore
      }
    };
    window.addEventListener('pagehide', markUnloadTimestamp);
    window.addEventListener('beforeunload', markUnloadTimestamp);
  }

  if (bootInitialized) return;
  bootInitialized = true;

  clearLegacyLocalAuth();

  try {
    const existingRaw = sessionStorage.getItem(AUTH_USER_KEY);
    const rawUnloadAt = sessionStorage.getItem(TAB_UNLOAD_AT_KEY);
    sessionStorage.removeItem(TAB_UNLOAD_AT_KEY);

    if (!existingRaw) {
      localStorage.removeItem(AUTH_BRANCH_KEY);
      return;
    }

    let navType = '';
    try {
      const navEntries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
      if (navEntries && navEntries.length > 0) {
        navType = navEntries[0].type || '';
      }
    } catch {
      // ignore
    }

    const unloadTs = rawUnloadAt ? Number(rawUnloadAt) : NaN;
    const unloadAgeMs = Number.isFinite(unloadTs) ? Date.now() - unloadTs : Infinity;
    const isWithinReloadGrace = unloadAgeMs >= 0 && unloadAgeMs <= RELOAD_GRACE_MS;
    const isSameOriginReferrer = Boolean(
      document.referrer && document.referrer.startsWith(window.location.origin)
    );

    const isLegitInTabTransition =
      isWithinReloadGrace && (navType === 'reload' || isSameOriginReferrer);

    if (!isLegitInTabTransition) {
      // Tab was closed & restored (Ctrl+Shift+T), browser was closed & restored
      // ("Continue where you left off"), or tab was duplicated -> force fresh Login!
      clearStoredAuthSession(true);
    }
  } catch {
    clearStoredAuthSession(false);
  }
}
