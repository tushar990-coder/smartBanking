/**
 * Shared helpers for all QuestPDF-powered Accounting & Statutory reports.
 */

export type CbsPaperPreset = 'a4-landscape' | 'legal-landscape' | 'a4-portrait' | 'legal-portrait';

export const getTodayYmd = (): string => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export const shiftYmdDays = (ymd: string, delta: number): string => {
  const parts = (ymd || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return ymd;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  d.setDate(d.getDate() + delta);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export const formatDateDmy = (dateStr?: string | null): string => {
  if (!dateStr) return '-';
  const clean = dateStr.split('T')[0];
  const parts = clean.split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : clean;
};

/**
 * Formats verbose CBS account numbers (e.g. 001-201-0000266-2) into compact display form
 * (e.g. 201-266) for space-constrained PDF registers without mutating underlying DB values.
 */
export const formatShortAccountNo = (accountNo?: string | null): string => {
  const s = String(accountNo || '').trim();
  if (!s) return '-';
  const m1 = s.match(/^\d{1,4}-(\d{2,4})-0*(\d+)-\d$/);
  if (m1) return `${m1[1]}-${m1[2]}`;
  const m2 = s.match(/^\d{1,4}-(\d{2,4})-0*(\d+)$/);
  if (m2) return `${m2[1]}-${m2[2]}`;
  return s;
};

/**
 * Builds a clean single-line society address without duplicating village, taluka, or district
 * when they are already present inside the main address string.
 */
export const buildCleanAddressLine = (s: any, fallbackAddr = ''): string => {
  const base = String(s?.address || fallbackAddr || '').trim();
  const parts: string[] = [];
  if (base) parts.push(base);
  const lowerBase = base.toLowerCase();
  const addIfMissing = (val: any, prefix: string) => {
    const v = String(val || '').trim();
    if (v && !lowerBase.includes(v.toLowerCase())) {
      parts.push(`${prefix} ${v}`);
    }
  };
  addIfMissing(s?.village, 'मु.');
  addIfMissing(s?.taluka, 'ता.');
  addIfMissing(s?.district, 'जि.');
  return parts.join(', ');
};

export const isStandaloneReportMode = (): boolean => {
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

export const parsePaperPreset = (preset: CbsPaperPreset): { format: 'A4' | 'Legal'; orientation: 'landscape' | 'portrait' } => ({
  format: preset.startsWith('legal') ? 'Legal' : 'A4',
  orientation: preset.endsWith('portrait') ? 'portrait' : 'landscape',
});

export const getPdfAuthHeaders = (userToken?: string, extra?: Record<string, string>): Record<string, string> => {
  const headers: Record<string, string> = { ...(extra || {}) };
  const token =
    userToken ||
    localStorage.getItem('token') ||
    localStorage.getItem('authToken') ||
    sessionStorage.getItem('token') ||
    '';
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
};

export class UnauthorizedPdfError extends Error {
  constructor() {
    super('सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.');
    this.name = 'UnauthorizedPdfError';
  }
}

export const postQuestPdfBlob = async (
  endpoint: string,
  payload: unknown,
  userToken?: string
): Promise<Blob> => {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: getPdfAuthHeaders(userToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });

  if (res.status === 401) {
    throw new UnauthorizedPdfError();
  }

  if (!res.ok) {
    let msg = `QuestPDF error (${res.status})`;
    try {
      const ej = await res.json();
      if (ej?.message) msg = ej.message;
    } catch {}
    throw new Error(msg);
  }

  return await res.blob();
};
