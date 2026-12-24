import React, { useEffect, useRef, useState } from 'react';
import { Download, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';

interface DaybookEntry {
  voucherNo: string;
  narration: string;
  cashAmount: number;
  transferAmount: number;
  status?: string;
  isCrossBranch?: boolean;
}

interface DaybookGroup {
  ledgerId: number;
  ledgerName: string;
  totalCash: number;
  totalTransfer: number;
  entries: DaybookEntry[];
}

interface DaybookResponse {
  openingBalance: number;
  closingBalance: number;
  receipts: DaybookGroup[];
  payments: DaybookGroup[];
  totalReceiptsCash: number;
  totalReceiptsTransfer: number;
  totalPaymentsCash: number;
  totalPaymentsTransfer: number;
}

type DaybookPaperPreset = 'a4-landscape' | 'legal-landscape' | 'a4-portrait' | 'legal-portrait';

export interface DaybookPdfSampleProps {
  onClose?: () => void;
}

const getTodayDate = () => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const shiftYmdDays = (ymd: string, delta: number): string => {
  const parts = (ymd || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return ymd;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  d.setDate(d.getDate() + delta);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const formatDateDmy = (dateStr?: string | null): string => {
  if (!dateStr) return '-';
  const clean = dateStr.split('T')[0];
  const parts = clean.split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : clean;
};

const buildCleanAddressLine = (s: any, fallbackAddr = ''): string => {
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

export default function DaybookPdfSample({ onClose }: DaybookPdfSampleProps) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);

  const isStandalone = (() => {
    try {
      return (
        new URLSearchParams(window.location.search).get('standalone') === '1' ||
        sessionStorage.getItem('cbs_standalone_report_tab') === '1'
      );
    } catch {
      return false;
    }
  })();

  const initialCbsDate = user?.businessDate ? user.businessDate.split('T')[0] : getTodayDate();
  const [scope, setScope] = useState<'all' | 'branch'>(isHOUser ? (effectiveBranch === null ? 'all' : 'branch') : 'branch');
  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    effectiveBranch === null ? (lockedBranchId ? String(lockedBranchId) : '') : String(effectiveBranch)
  );
  const [reportMode, setReportMode] = useState<'summary' | 'detailed'>('detailed');
  const [sideFilter, setSideFilter] = useState<'both' | 'receipt' | 'payment'>('both');
  const [voucherStatus, setVoucherStatus] = useState<'approved' | 'pending' | 'all'>('approved');
  const [isRangeMode, setIsRangeMode] = useState<boolean>(false);
  const [singleDate, setSingleDate] = useState<string>(initialCbsDate);
  const [fromDate, setFromDate] = useState<string>(initialCbsDate);
  const [toDate, setToDate] = useState<string>(initialCbsDate);
  const [paperPreset, setPaperPreset] = useState<DaybookPaperPreset>('a4-landscape');

  const [branches, setBranches] = useState<any[]>([]);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [lastFilename, setLastFilename] = useState<string>('Daybook.pdf');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const pdfUrlRef = useRef<string | null>(null);
  const sansthaRef = useRef<any>(null);
  const branchesRef = useRef<any[]>([]);
  const hasAutoLoadedRef = useRef<boolean>(false);

  const getToken = () =>
    user?.token ||
    localStorage.getItem('token') ||
    localStorage.getItem('authToken') ||
    sessionStorage.getItem('token') ||
    '';

  const getAuthHeaders = (extra?: Record<string, string>): Record<string, string> => {
    const headers: Record<string, string> = { ...(extra || {}) };
    const token = getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return headers;
  };

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) {
        URL.revokeObjectURL(pdfUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const [bRes, sRes] = await Promise.all([
          fetch('/api/Branches', { headers: getAuthHeaders() }),
          fetch('/api/SansthaDetails', { headers: getAuthHeaders() }),
        ]);
        if (active && bRes.ok) {
          const bList = await bRes.json();
          setBranches(bList);
          branchesRef.current = bList;
          if (!selectedBranchId && bList.length > 0) {
            setSelectedBranchId(String(lockedBranchId || bList[0].branchID));
          }
        }
        if (active && sRes.ok) {
          const sList = await sRes.json();
          if (Array.isArray(sList) && sList.length > 0) {
            setSansthaDetail(sList[0]);
            sansthaRef.current = sList[0];
          }
        }
      } catch (err) {
        console.error('Failed to load branches/sanstha info:', err);
      } finally {
        if (active && !hasAutoLoadedRef.current) {
          hasAutoLoadedRef.current = true;
          loadPdf();
        }
      }
    };
    init();
    return () => {
      active = false;
    };
  }, []);

  const loadPdf = async (overrides?: {
    singleDate?: string;
    fromDate?: string;
    toDate?: string;
    scope?: 'all' | 'branch';
    branchId?: string;
    reportMode?: 'summary' | 'detailed';
    sideFilter?: 'both' | 'receipt' | 'payment';
    voucherStatus?: 'approved' | 'pending' | 'all';
    isRangeMode?: boolean;
    paperPreset?: DaybookPaperPreset;
  }) => {
    setLoading(true);
    setError(null);

    const effRange = overrides?.isRangeMode ?? isRangeMode;
    const effSingle = overrides?.singleDate ?? singleDate;
    const effFrom = effRange ? (overrides?.fromDate ?? fromDate) : effSingle;
    const effTo = effRange ? (overrides?.toDate ?? toDate) : effSingle;
    const effScope = !isHOUser ? 'branch' : (overrides?.scope ?? scope);
    const effBranchId = !isHOUser
      ? String(lockedBranchId || user?.branchID || selectedBranchId)
      : (overrides?.branchId ?? selectedBranchId);
    const effMode = overrides?.reportMode ?? reportMode;
    const effSide = overrides?.sideFilter ?? sideFilter;
    const effStatus = overrides?.voucherStatus ?? voucherStatus;
    const effPreset = overrides?.paperPreset ?? paperPreset;

    const format = effPreset.startsWith('legal') ? 'Legal' : 'A4';
    const orientation = effPreset.endsWith('portrait') ? 'portrait' : 'landscape';

    try {
      let url = `/api/Reports/DaybookBatch?date=${effFrom}&toDate=${effTo}&voucherStatus=${effStatus}`;
      if (effScope === 'branch' && effBranchId && effBranchId !== 'all') {
        url += `&branchId=${effBranchId}`;
      }

      const res = await fetch(url, { headers: getAuthHeaders() });
      if (res.status === 401) {
        const msg = 'सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.';
        if (pdfUrlRef.current) {
          toast.error(msg);
          return;
        }
        throw new Error(msg);
      }
      if (!res.ok) {
        const errTxt = await res.text().catch(() => '');
        throw new Error(`डेटा मिळाला नाही (${res.status}: ${errTxt || 'Server error'})`);
      }

      const batchData = await res.json();
      const rawDays: { date: string; data: DaybookResponse }[] = batchData?.days || [];
      if (rawDays.length === 0) {
        throw new Error('निवडलेल्या तारखेसाठी कोणताही रोजकीर्द डेटा आढळला नाही.');
      }

      const cleanGroups = (groups: DaybookGroup[] = []) =>
        groups
          .map((g) => {
            const cleanEntries = (g.entries || []).filter((e) => {
              const n = (e.narration || '').toLowerCase();
              return !n.includes('opening balance') && !n.includes('आरंभीची शिल्लक');
            });
            return {
              ledgerId: g.ledgerId,
              ledgerName: g.ledgerName,
              totalCash: cleanEntries.reduce((s, e) => s + (e.cashAmount || 0), 0),
              totalTransfer: cleanEntries.reduce((s, e) => s + (e.transferAmount || 0), 0),
              entries: cleanEntries.map((e) => ({
                voucherNo: e.voucherNo,
                narration: e.narration,
                cashAmount: e.cashAmount,
                transferAmount: e.transferAmount,
                status: e.status,
                isCrossBranch: Boolean(e.isCrossBranch),
              })),
            };
          })
          .filter((g) => g.entries.length > 0);

      const s = sansthaRef.current || sansthaDetail;
      const bList = branchesRef.current.length > 0 ? branchesRef.current : branches;
      const activeBranchObj = bList.find((b) => String(b.branchID) === String(effBranchId));
      const branchName = effScope === 'all' ? 'सर्व शाखा (एकत्रित)' : (activeBranchObj?.branchName || 'मुख्य शाखा');
      const addressLine = buildCleanAddressLine(s);

      // Uses the exact existing Daybook QuestPDF document format
      const payload = {
        format,
        orientation,
        voucherStatus: effStatus,
        reportViewType: effMode === 'detailed' ? 'detailed' : 'ledger-wise',
        sideFilter: effSide,
        sansthaName: s?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
        addressLine,
        registrationNo: s?.registrationNo || '-',
        registrationDate: s?.registrationDate ? formatDateDmy(s.registrationDate) : '-',
        branchName,
        pages: rawDays.map((p) => ({
          date: p.date,
          openingBalance: p.data?.openingBalance ?? 0,
          closingBalance: p.data?.closingBalance ?? 0,
          totalReceiptsCash: p.data?.totalReceiptsCash ?? 0,
          totalReceiptsTransfer: p.data?.totalReceiptsTransfer ?? 0,
          totalPaymentsCash: p.data?.totalPaymentsCash ?? 0,
          totalPaymentsTransfer: p.data?.totalPaymentsTransfer ?? 0,
          receipts: cleanGroups(p.data?.receipts || []),
          payments: cleanGroups(p.data?.payments || []),
        })),
      };

      const pdfRes = await fetch('/api/ReportPdf/Daybook', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      });

      if (pdfRes.status === 401) {
        const msg = 'सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.';
        if (pdfUrlRef.current) {
          toast.error(msg);
          return;
        }
        throw new Error(msg);
      }

      if (!pdfRes.ok) {
        let msg = `QuestPDF error (${pdfRes.status})`;
        try {
          const ej = await pdfRes.json();
          if (ej?.message) msg = ej.message;
        } catch {}
        throw new Error(msg);
      }

      const blob = await pdfRes.blob();
      const nextUrl = URL.createObjectURL(blob);
      if (pdfUrlRef.current) {
        URL.revokeObjectURL(pdfUrlRef.current);
      }
      pdfUrlRef.current = nextUrl;
      setPdfUrl(nextUrl);

      const orientTag = orientation === 'portrait' ? 'Portrait' : 'Landscape';
      const prefix = effStatus === 'pending' ? 'Draft_Daybook' : effStatus === 'all' ? 'Combined_Daybook' : 'Daybook';
      setLastFilename(`${prefix}_${format}_${orientTag}_${effFrom}_to_${effTo}.pdf`);
    } catch (err: any) {
      setError(err?.message || 'PDF तयार करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const handleStepDate = (delta: number) => {
    const next = shiftYmdDays(singleDate, delta);
    setSingleDate(next);
    loadPdf({ singleDate: next, isRangeMode: false });
  };

  const handleDownload = () => {
    if (!pdfUrl) return;
    const a = document.createElement('a');
    a.href = pdfUrl;
    a.download = lastFilename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleClose = () => {
    if (isStandalone) {
      window.close();
      // Fallback if browser refuses to close the tab
      setTimeout(() => {
        if (!window.closed) onClose?.();
      }, 150);
      return;
    }
    onClose?.();
  };

  const availableBranches =
    isHOUser || !lockedBranchId
      ? branches
      : branches.filter((b) => Number(b.branchID) === Number(lockedBranchId));

  return (
    <div className={`flex flex-col ${isStandalone ? 'h-screen' : 'h-[calc(100vh-56px)]'} w-full overflow-hidden bg-gray-200`}>
      {/* Ultra-compact single-row filter bar styled with live software theme */}
      <div
        style={{ background: 'var(--cbs-brand-gradient)' }}
        className="flex flex-nowrap items-center gap-1.5 px-2.5 py-1 text-white shadow-md shrink-0 z-10 overflow-x-auto whitespace-nowrap"
      >
        <div className="font-bold text-xs tracking-tight shrink-0 mr-1">
          दैनिक रोजकीर्द (Daybook)
        </div>

        {/* Scope Radio Pill */}
        <div className="flex items-center gap-1.5 bg-white/95 text-gray-800 rounded px-2 py-0.5 text-[11px] font-semibold shadow-sm shrink-0">
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="radio"
              name="classic-daybook-scope"
              checked={scope === 'all' && isHOUser}
              disabled={!isHOUser}
              onChange={() => setScope('all')}
              style={{ accentColor: 'var(--color-primary)' }}
            />
            <span>एकत्रित</span>
          </label>
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="radio"
              name="classic-daybook-scope"
              checked={scope === 'branch' || !isHOUser}
              onChange={() => setScope('branch')}
              style={{ accentColor: 'var(--color-primary)' }}
            />
            <span>शाखा</span>
          </label>
          {(scope === 'branch' || !isHOUser) && (
            <select
              value={selectedBranchId}
              onChange={(e) => setSelectedBranchId(e.target.value)}
              disabled={!isHOUser}
              className="h-5 border border-gray-300 rounded px-1 text-[11px] font-medium bg-white text-gray-800 focus:outline-none disabled:bg-gray-100 max-w-[140px]"
            >
              {availableBranches.map((b) => (
                <option key={b.branchID} value={b.branchID}>
                  {b.branchName}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Mode */}
        <div className="flex items-center gap-1 text-[11px] font-semibold shrink-0">
          <select
            value={reportMode}
            onChange={(e) => setReportMode(e.target.value as 'summary' | 'detailed')}
            className="h-6 rounded bg-white text-gray-800 px-1.5 text-[11px] font-semibold shadow-sm focus:outline-none cursor-pointer"
            title="अहवाल प्रकार"
          >
            <option value="detailed">तपशीलवार</option>
            <option value="summary">खातेवहीनुसार</option>
          </select>
        </div>

        {/* Side Filter */}
        <div className="flex items-center gap-1 text-[11px] font-semibold shrink-0">
          <select
            value={sideFilter}
            onChange={(e) => setSideFilter(e.target.value as 'both' | 'receipt' | 'payment')}
            className="h-6 rounded bg-white text-gray-800 px-1.5 text-[11px] font-semibold shadow-sm focus:outline-none cursor-pointer"
            title="बाजू निवडा"
          >
            <option value="both">जमा - नावे</option>
            <option value="receipt">फक्त जमा</option>
            <option value="payment">फक्त नावे</option>
          </select>
        </div>

        {/* Voucher Status */}
        <div className="flex items-center gap-1 text-[11px] font-semibold shrink-0">
          <select
            value={voucherStatus}
            onChange={(e) => setVoucherStatus(e.target.value as 'approved' | 'pending' | 'all')}
            className="h-6 rounded bg-white text-gray-800 px-1.5 text-[11px] font-semibold shadow-sm focus:outline-none cursor-pointer"
            title="रोजकीर्द स्थिती"
          >
            <option value="approved">पक्की</option>
            <option value="pending">कच्ची</option>
            <option value="all">एकत्रित</option>
          </select>
        </div>

        {/* Date Range Toggle */}
        <label className="flex items-center gap-1 bg-white/95 text-gray-800 rounded px-1.5 py-0.5 text-[11px] font-semibold shadow-sm cursor-pointer shrink-0">
          <input
            type="checkbox"
            checked={isRangeMode}
            onChange={(e) => setIsRangeMode(e.target.checked)}
            style={{ accentColor: 'var(--color-primary)' }}
          />
          <span>रेंज</span>
        </label>

        {/* Date Inputs */}
        {!isRangeMode ? (
          <div className="flex items-center gap-1 bg-white/95 text-gray-800 rounded px-1 py-0.5 shadow-sm shrink-0">
            <button
              type="button"
              onClick={() => handleStepDate(-1)}
              disabled={loading}
              className="px-1.5 h-5 rounded bg-gray-100 hover:bg-gray-200 text-gray-800 text-[11px] font-bold cursor-pointer disabled:opacity-50"
              title="मागील दिवस"
            >
              &lt;&lt;
            </button>
            <CbsDateInput
              maxToday
              value={singleDate}
              onChange={(e) => setSingleDate(e.target.value)}
              className="h-5 border border-gray-300 rounded px-1 text-[11px] font-medium bg-white text-gray-900 w-[106px]"
            />
            <button
              type="button"
              onClick={() => handleStepDate(1)}
              disabled={loading}
              className="px-1.5 h-5 rounded bg-gray-100 hover:bg-gray-200 text-gray-800 text-[11px] font-bold cursor-pointer disabled:opacity-50"
              title="पुढील दिवस"
            >
              &gt;&gt;
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1 bg-white/95 text-gray-800 rounded px-1.5 py-0.5 shadow-sm shrink-0">
            <CbsDateInput
              maxToday
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-5 border border-gray-300 rounded px-1 text-[11px] font-medium bg-white text-gray-900 w-[102px]"
            />
            <span className="text-[11px] font-bold text-gray-600">ते</span>
            <CbsDateInput
              maxToday
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="h-5 border border-gray-300 rounded px-1 text-[11px] font-medium bg-white text-gray-900 w-[102px]"
            />
          </div>
        )}

        {/* Paper Preset */}
        <select
          value={paperPreset}
          onChange={(e) => setPaperPreset(e.target.value as DaybookPaperPreset)}
          className="h-6 rounded bg-white text-gray-800 px-1.5 text-[11px] font-semibold shadow-sm focus:outline-none cursor-pointer shrink-0"
          title="पेपर साईझ"
        >
          <option value="a4-landscape">A4 लँडस्केप</option>
          <option value="legal-landscape">Legal लँडस्केप</option>
          <option value="a4-portrait">A4 पोर्ट्रेट</option>
          <option value="legal-portrait">Legal पोर्ट्रेट</option>
        </select>

        {/* View Button */}
        <button
          type="button"
          onClick={() => loadPdf()}
          disabled={loading}
          className="h-6 px-3 rounded bg-white hover:bg-amber-50 text-[11px] font-bold shadow cursor-pointer disabled:opacity-60 transition-colors shrink-0"
          style={{ color: 'var(--color-primary)' }}
        >
          {loading ? 'लोड...' : 'पहा'}
        </button>

        {/* Spacer */}
        <div className="flex-1 min-w-[4px]" />

        {/* Download Button */}
        <button
          type="button"
          onClick={handleDownload}
          disabled={!pdfUrl || loading}
          className="h-6 px-2 rounded bg-white/20 hover:bg-white/30 text-white border border-white/40 text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0"
          title="PDF डाउनलोड करा"
        >
          <Download size={13} />
          <span className="hidden xl:inline">डाउनलोड</span>
        </button>

        {/* Close Button */}
        <button
          type="button"
          onClick={handleClose}
          className="w-6 h-6 rounded bg-white/20 hover:bg-white/30 text-white flex items-center justify-center cursor-pointer shrink-0"
          title="बंद करा"
        >
          <X size={14} />
        </button>
      </div>

      {/* Live Embedded QuestPDF Viewer Area */}
      <div className="relative flex-1 w-full bg-gray-300 overflow-hidden">
        {loading && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-white/75 backdrop-blur-[1px]">
            <div
              className="w-9 h-9 rounded-full border-4 border-gray-200 animate-spin mb-2"
              style={{ borderTopColor: 'var(--color-primary)' }}
            />
            <span className="text-xs font-bold text-gray-800">QuestPDF रोजकीर्द तयार होत आहे...</span>
          </div>
        )}

        {error && !loading && (
          <div className="p-6 flex items-center justify-center h-full">
            <div className="bg-white border border-red-200 rounded-lg shadow px-5 py-4 max-w-md text-center space-y-2">
              <div className="text-sm font-bold text-red-700">अहवाल लोड होऊ शकला नाही</div>
              <div className="text-xs text-gray-700">{error}</div>
              <button
                type="button"
                onClick={() => loadPdf()}
                className="px-3 py-1 rounded text-xs font-bold text-white cursor-pointer"
                style={{ background: 'var(--color-primary)' }}
              >
                पुन्हा प्रयत्न करा
              </button>
            </div>
          </div>
        )}

        {!error && pdfUrl && (
          <iframe
            src={`${pdfUrl}#zoom=100`}
            title="दैनिक रोजकीर्द PDF"
            className="w-full h-full border-0 bg-gray-200"
          />
        )}

        {!error && !pdfUrl && !loading && (
          <div className="flex items-center justify-center h-full text-xs font-semibold text-gray-600">
            अहवाल पाहण्यासाठी वरून &apos;पहा&apos; बटणावर क्लिक करा.
          </div>
        )}
      </div>
    </div>
  );
}
