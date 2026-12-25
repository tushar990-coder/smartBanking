import axios from 'axios';
import { setupAxiosCacheAdapter } from './apiCache';
import { getStoredAuthUser, getStoredBranchId, clearStoredAuthSession } from './authStorage';
import { isHeadOfficeUser } from './branchAccess';

export const isStandaloneReportTab = (): boolean => {
  try {
    return (
      typeof window !== 'undefined' &&
      (new URLSearchParams(window.location.search).get('standalone') === '1' ||
        sessionStorage.getItem('cbs_standalone_report_tab') === '1')
    );
  } catch {
    return false;
  }
};

export const resolveActiveRequestBranchId = (user: any): string | null => {
  if (!user) return null;
  if (isHeadOfficeUser(user)) {
    const stored = getStoredBranchId();
    if (stored && /^\d+$/.test(stored.trim()) && Number(stored.trim()) > 0) {
      return stored.trim();
    }
  }
  return user?.branchID ? String(user.branchID) : null;
};

export const handleHttpAuthStatus = (status: number, url: string, responseData?: any): void => {
  if (status === 401) {
    const isLoginRequest = (url || '').toLowerCase().includes('/auth/login');
    if (!isLoginRequest && getStoredAuthUser()) {
      if (isStandaloneReportTab()) {
        return;
      }
      clearStoredAuthSession(false);
      window.dispatchEvent(new CustomEvent('auth-unauthorized'));
    }
  } else if (status === 423) {
    window.dispatchEvent(new CustomEvent('license-locked', { detail: responseData }));
  }
};

export const getApiBaseUrl = (): string => {
  if (import.meta.env.VITE_API_BASE_URL) {
    return import.meta.env.VITE_API_BASE_URL.replace(/\/$/, '');
  }
  if (typeof window !== 'undefined' && window.location && window.location.hostname) {
    const host = window.location.hostname;
    if (host !== 'localhost' && host !== '127.0.0.1') {
      if (host.startsWith('api.') || host.startsWith('api-')) {
        return '';
      }

      // Legacy applications using dot notation (api.<sanstha>...)
      const legacyDotApps = ['bambavade', 'jotirlingpdw', 'gurudev', 'testing'];
      const subdomain = host.split('.')[0].toLowerCase();

      if (legacyDotApps.includes(subdomain)) {
        return `${window.location.protocol}//api.${host}`;
      }

      // New and template dynamic applications using hyphen notation (api-<sanstha>...)
      return `${window.location.protocol}//api-${host}`;
    }
  }
  return '';
};

const apiBase = getApiBaseUrl();

// Helper function: Converts Marathi Devanagari numerals (०-९) to English digits (0-9)
export const convertMarathiDigits = (val: string): string => {
  if (!val) return val;
  return val.replace(/[०-९]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0x0966 + 48));
};

const api = axios.create({
  headers: {
    'Content-Type': 'application/json',
  },
});

setupAxiosCacheAdapter(api);

api.interceptors.request.use((config) => {
  try {
    // 1. Normalize URL to always target /api/... cleanly
    let url = config.url || '';
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      if (!url.startsWith('/api/') && url !== '/api') {
        url = url.startsWith('/') ? `/api${url}` : `/api/${url}`;
      }
      const currentApiBase = getApiBaseUrl();
      if (!import.meta.env.DEV && currentApiBase) {
        url = `${currentApiBase}${url}`;
      }
      config.url = url;
    }

    // 2. Convert Marathi digits in payload
    if (config.data) {
      if (typeof config.data === 'string') {
        config.data = convertMarathiDigits(config.data);
      } else if (typeof config.data === 'object' && config.data !== null && !(config.data instanceof FormData)) {
        try {
          config.data = JSON.parse(convertMarathiDigits(JSON.stringify(config.data)));
        } catch (_) {}
      }
    }

    // 3. Attach Auth token & Branch ID (skip anonymous license/health endpoints so browser avoids CORS preflight)
    const lowerUrl = (config.url || '').toLowerCase();
    const isAnonymousHealthEndpoint = lowerUrl.includes('/license/status');
    if (isAnonymousHealthEndpoint) {
      if (config.headers) {
        delete config.headers['Content-Type'];
      }
    } else {
      const user = getStoredAuthUser();
      if (user) {
        if (user?.token) {
          config.headers.Authorization = `Bearer ${user.token}`;
        }
        const activeBranchId = resolveActiveRequestBranchId(user);
        if (activeBranchId) {
          config.headers['X-Branch-ID'] = activeBranchId;
        }
        if (user?.businessDate) {
          config.headers['X-Business-Date'] = String(user.businessDate).split('T')[0];
        }
      }
    }
  } catch (err) {
    console.error('Error in api request interceptor', err);
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    if (status === 401 || status === 423) {
      handleHttpAuthStatus(status, error.config?.url || '', error.response?.data);
    }
    return Promise.reject(error);
  }
);

export default api;
