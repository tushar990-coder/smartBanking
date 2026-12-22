type Listener = (activeCount: number) => void;

const activeRequests = new Map<number, ReturnType<typeof setTimeout>>();
const listeners = new Set<Listener>();
let nextRequestId = 1;

const SILENT_URL_PATTERNS: RegExp[] = [
  /\/api\/license\//i,
  /\/api\/notifications?(\/|\?|$)/i,
  /\/api\/systemupdate\/current-version/i,
  /\/version\.json/i,
  /\/lookup(\/|\?|$)/i,
  /\/next-account-no(\/|\?|$)/i,
  /\/next-number(\/|\?|$)/i,
  /\/nextcode(\/|\?|$)/i,
  /\/nextshareconfig(\/|\?|$)/i,
  /\/next-voucher-no(\/|\?|$)/i,
  /\/next-receipt-no(\/|\?|$)/i,
  /\/check-duplicate/i,
  /\/check-legacy/i,
  /\/saving-control-ledgers(\/|\?|$)/i,
  /\/loan-charge-ledgers(\/|\?|$)/i,
  /\/lock-status(\/|\?|$)/i,
  /\/module-counts(\/|\?|$)/i,
  /\/health(\/|\?|$)/i,
];

function notifyListeners(): void {
  const count = activeRequests.size;
  listeners.forEach((fn) => {
    try {
      fn(count);
    } catch {}
  });
}

function hasSilentHeader(headers: any): boolean {
  if (!headers) return false;
  try {
    if (typeof headers.get === 'function') {
      return (
        headers.get('X-Cbs-Background') === '1' ||
        headers.get('x-cbs-background') === '1' ||
        headers.get('X-Silent-Load') === '1' ||
        headers.get('x-silent-load') === '1'
      );
    }
    return (
      headers['X-Cbs-Background'] === '1' ||
      headers['x-cbs-background'] === '1' ||
      headers['X-Silent-Load'] === '1' ||
      headers['x-silent-load'] === '1'
    );
  } catch {
    return false;
  }
}

export function shouldTrackNetworkLoad(url?: string, headers?: any): boolean {
  if (hasSilentHeader(headers)) return false;
  if (!url) return false;
  const clean = String(url).trim();
  if (!clean) return false;
  for (const pattern of SILENT_URL_PATTERNS) {
    if (pattern.test(clean)) return false;
  }
  return true;
}

/**
 * Starts tracking an in-flight foreground API call and returns an idempotent cleanup callback.
 * Automatically expires after 25s max safety window so a hung socket can never freeze the UI.
 */
export function beginTrackedNetworkLoad(url?: string, headers?: any): () => void {
  if (!shouldTrackNetworkLoad(url, headers)) {
    return () => {};
  }

  const id = nextRequestId++;
  const safetyTimer = setTimeout(() => {
    if (activeRequests.delete(id)) {
      notifyListeners();
    }
  }, 25000);

  activeRequests.set(id, safetyTimer);
  notifyListeners();

  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    const timer = activeRequests.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    if (activeRequests.delete(id)) {
      notifyListeners();
    }
  };
}

export function getActiveNetworkLoadCount(): number {
  return activeRequests.size;
}

export function subscribeNetworkLoad(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
