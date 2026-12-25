import React from 'react'
import ReactDOM from 'react-dom'
import axios from 'axios'
import './index.css'
import App from './App'

import { AuthProvider } from './context/AuthContext'
import { getApiBaseUrl, resolveActiveRequestBranchId, handleHttpAuthStatus, isStandaloneReportTab } from './utils/api'
import { setupAxiosCacheAdapter, invalidateApiCache, prewarmMasterDataCache, executeCachedFetch } from './utils/apiCache'
import { initializeAuthSessionOnBoot, getStoredAuthUserRaw, clearStoredAuthSession } from './utils/authStorage'

initializeAuthSessionOnBoot();
try {
  if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('standalone') === '1') {
    sessionStorage.setItem('cbs_standalone_report_tab', '1');
  }
} catch {}
setupAxiosCacheAdapter();

const apiBase = getApiBaseUrl();

// In dev mode, rely on Vite's proxy for /api requests to prevent browser CORS / "Failed to fetch" errors.
const shouldPrependApiBase = !import.meta.env.DEV && Boolean(apiBase);

if (shouldPrependApiBase) {
  axios.defaults.baseURL = apiBase;
}

// Helper function: Converts Marathi Devanagari numerals (०-९) to English digits (0-9)
export const convertMarathiDigits = (val: string): string => {
  if (!val) return val;
  return val.replace(/[०-९]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0x0966 + 48));
};

// Global DOM input listener for real-time Marathi number conversion in input/textarea elements
if (typeof window !== 'undefined') {
  document.addEventListener('input', (e) => {
    const target = e.target as HTMLInputElement | HTMLTextAreaElement;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      if (typeof target.value === 'string' && /[०-९]/.test(target.value)) {
        const start = target.selectionStart;
        const end = target.selectionEnd;
        target.value = convertMarathiDigits(target.value);
        if (start !== null && end !== null && target.type !== 'number' && target.type !== 'date') {
          try {
            target.setSelectionRange(start, end);
          } catch (_) {}
        }
        target.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
  }, true);

  // Prevent mouse wheel from unintentionally incrementing/decrementing number inputs
  document.addEventListener('wheel', (e) => {
    const target = e.target as HTMLElement | null;
    if (target instanceof HTMLInputElement && target.type === 'number') {
      target.blur();
    }
    if (document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'number') {
      document.activeElement.blur();
    }
  }, { passive: true });

  // Auto-reload on Vite dynamic module preload failure (occurs when a new deployment has replaced chunk hashes)
  window.addEventListener('vite:preloadError', (event) => {
    console.warn('Deployment updated or module chunk failed to load. Reloading page...');
    window.location.reload();
  });
}

// Global Axios Request Interceptor (attaches Bearer Token & handles Marathi digits & URL prefix)
axios.interceptors.request.use((config) => {
  if (shouldPrependApiBase && config.url && config.url.startsWith('/api')) {
    config.url = `${apiBase}${config.url}`;
  }

  if (config.data) {
    if (typeof config.data === 'string') {
      config.data = convertMarathiDigits(config.data);
    } else if (typeof config.data === 'object' && config.data !== null && !(config.data instanceof FormData)) {
      try {
        config.data = JSON.parse(convertMarathiDigits(JSON.stringify(config.data)));
      } catch (_) {}
    }
  }

  const axiosReqUrl = (config.url || '').toLowerCase();
  const isAnonymousHealthAxios = axiosReqUrl.includes('/license/status');
  if (isAnonymousHealthAxios && config.headers) {
    delete config.headers['Content-Type'];
  }
  const savedUser = isAnonymousHealthAxios
    ? null
    : getStoredAuthUserRaw();
  if (savedUser) {
    try {
      const user = JSON.parse(savedUser);
      if (user?.token) {
        config.headers = config.headers || {};
        if (!config.headers['Authorization']) {
          config.headers['Authorization'] = `Bearer ${user.token}`;
        }
        const activeBranchId = resolveActiveRequestBranchId(user);
        if (activeBranchId && !config.headers['X-Branch-ID']) {
          config.headers['X-Branch-ID'] = activeBranchId;
        }
        if (user?.businessDate && !config.headers['X-Business-Date']) {
          config.headers['X-Business-Date'] = String(user.businessDate).split('T')[0];
        }
      }
    } catch (e) {
      console.error('Failed to parse saved user for token', e);
    }
  }
  return config;
}, (error) => Promise.reject(error));

prewarmMasterDataCache();

// Global Axios Response Interceptor (handles 401 Unauthorized / Expired session tokens)
axios.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response && error.response.status === 423) {
      handleHttpAuthStatus(423, error.config?.url || '', error.response.data);
      return Promise.reject(error);
    }
    if (error.response && error.response.status === 401) {
      const isLoginRequest = error.config && error.config.url && error.config.url.includes('/api/Auth/login');
      if (!isLoginRequest && getStoredAuthUserRaw()) {
        if (isStandaloneReportTab()) {
          console.warn('Standalone report tab received 401; preserving open report view.');
          toast.error('सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.');
          return Promise.reject(error);
        }
        console.warn("Session expired or unauthorized. Clearing user session.");
        handleHttpAuthStatus(401, error.config?.url || '');
        window.location.reload();
      }
    }
    return Promise.reject(error);
  }
);

// Global Fetch Interceptor (attaches Bearer Token & handles Marathi digits & URL prefix)
const originalFetch = window.fetch;
window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
  let urlStr = '';
  if (typeof input === 'string') {
    urlStr = input;
    if (shouldPrependApiBase) {
      if (urlStr.startsWith('/api')) {
        input = `${apiBase}${urlStr}`;
      } else if (urlStr.startsWith('api/')) {
        input = `${apiBase}/${urlStr}`;
      } else if (typeof window !== 'undefined' && urlStr.startsWith(window.location.origin + '/api')) {
        input = urlStr.replace(window.location.origin, apiBase);
      }
    }
  } else if (input instanceof URL) {
    urlStr = input.pathname;
    if (shouldPrependApiBase && (urlStr.startsWith('/api') || urlStr.startsWith('api/'))) {
      const cleanPath = urlStr.startsWith('/') ? urlStr : `/${urlStr}`;
      input = new URL(`${apiBase}${cleanPath}${input.search}`);
    }
  } else if (typeof input === 'object' && input !== null && 'url' in input && typeof (input as any).url === 'string') {
    urlStr = (input as any).url;
    if (shouldPrependApiBase) {
      if (urlStr.startsWith('/api')) {
        input = new Request(`${apiBase}${urlStr}`, input);
      } else if (urlStr.startsWith('api/')) {
        input = new Request(`${apiBase}/${urlStr}`, input);
      }
    }
  }

  if (init && init.body) {
    if (typeof init.body === 'string') {
      init.body = convertMarathiDigits(init.body);
    }
  }

  const isAnonymousHealthFetch = urlStr.toLowerCase().includes('/license/status');
  const savedUser = isAnonymousHealthFetch
    ? null
    : getStoredAuthUserRaw();
  if (savedUser) {
    try {
      const user = JSON.parse(savedUser);
      if (user?.token) {
        init = init || {};
        const headers = new Headers(init.headers || {});
        if (!headers.has('Authorization')) {
          headers.set('Authorization', `Bearer ${user.token}`);
        }
        const activeBranchId = resolveActiveRequestBranchId(user);
        if (activeBranchId && !headers.has('X-Branch-ID')) {
          headers.set('X-Branch-ID', activeBranchId);
        }
        if (user?.businessDate && !headers.has('X-Business-Date')) {
          headers.set('X-Business-Date', String(user.businessDate).split('T')[0]);
        }
        init.headers = headers;
      }
    } catch (e) {
      console.error('Failed to parse saved user for fetch token', e);
    }
  }

  const fetchPromise = (urlStr && (urlStr.startsWith('/api') || urlStr.startsWith('api/') || urlStr.includes('/api/')))
    ? executeCachedFetch(originalFetch.bind(window), urlStr, input, init)
    : originalFetch(input, init);

  if (urlStr && (urlStr.startsWith('/api') || urlStr.startsWith('api/') || urlStr.includes('/api/'))) {
    return fetchPromise.then(async (response) => {
      if (response.status === 401) {
        const isLoginRequest = urlStr.toLowerCase().includes('/auth/login');
        if (!isLoginRequest && getStoredAuthUserRaw()) {
          if (isStandaloneReportTab()) {
            toast.error('सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.');
          } else {
            handleHttpAuthStatus(401, urlStr);
            window.location.reload();
          }
        }
      } else if (response.status === 423) {
        let detail: any = null;
        try {
          detail = await response.clone().json();
        } catch {}
        handleHttpAuthStatus(423, urlStr, detail);
      }
      return response;
    });
  }

  return fetchPromise;
};

import { BrowserRouter } from 'react-router-dom'
import toast, { Toaster, ToastBar } from 'react-hot-toast'
import ErrorBoundary from './components/common/ErrorBoundary'

ReactDOM.render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <App />
          <Toaster 
            position="bottom-right" 
            reverseOrder={false}
            toastOptions={{ 
              duration: 3000,
              style: {
                fontSize: '12px',
                borderRadius: '6px',
                boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                cursor: 'pointer'
              }
            }} 
          >
            {(t) => (
              <ToastBar toast={t}>
                {({ icon, message }) => (
                  <div 
                    className="flex items-center gap-1.5 cursor-pointer select-none"
                    onClick={() => toast.dismiss(t.id)}
                    title="बंद करण्यासाठी क्लिक करा"
                  >
                    {icon}
                    <div className="text-xs font-semibold pr-1">{message}</div>
                  </div>
                )}
              </ToastBar>
            )}
          </Toaster>
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>,
  document.getElementById('root')
)
