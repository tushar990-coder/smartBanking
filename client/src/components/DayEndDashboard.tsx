import React, { useState, useEffect, useCallback } from 'react';
import CbsFormCloseButton from './common/CbsFormCloseButton';
import {
  ShieldAlert, CheckCircle2, Lock, Unlock, Play,
  AlertTriangle, Building2, Calendar, Banknote,
  FileSpreadsheet, RotateCcw, ArrowRight, RefreshCw, History,
  LayoutGrid, ArrowLeftRight
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getCachedMasterData } from '../utils/apiCache';
import { isHeadOfficeUser, resolveWriteBranchId } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';
import api from '../utils/api';

interface Branch {
  branchID: number;
  branchCode: string;
  branchName: string;
  branchType: string;
}

interface DayEndDashboardProps {
  onNavigate?: (tab: string, params?: any) => void;
}

interface AllBranchMonitorRow {
  branchID: number;
  branchCode: string;
  branchName: string;
  branchType: string;
  businessDate: string;
  lastClosedDate?: string | null;
  isDayClosed: boolean;
  lagDays: number;
  unpostedVouchers: number;
  openingCash: number;
  todayReceipts: number;
  todayPayments: number;
  closingCash: number;
  transferDifference: number;
  isCashTallied: boolean;
  isTransferTallied: boolean;
  ibtNetPosition: number;
  healthStatus: 'Closed' | 'ReadyToClose' | 'PendingVouchers' | 'Lagging' | 'TallyIssue';
}

interface AllBranchMonitorSummary {
  totalBranches: number;
  closedCount: number;
  readyToCloseCount: number;
  pendingVouchersBranchesCount: number;
  laggingBranchesCount: number;
  tallyIssueBranchesCount: number;
  totalUnpostedVouchers: number;
  totalOpeningCash: number;
  totalTodayReceipts: number;
  totalTodayPayments: number;
  totalClosingCash: number;
  totalIbtNet: number;
  isIbtTallied: boolean;
  maxBusinessDate: string;
  generatedAt: string;
}

interface AllBranchMonitorResponse {
  summary: AllBranchMonitorSummary;
  branches: AllBranchMonitorRow[];
}

const formatInr = (val?: number | null): string => {
  const num = Number(val ?? 0);
  return num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const formatDisplayDate = (dateVal?: string | Date | null): string => {
  if (!dateVal) return '—';
  const str = typeof dateVal === 'string' ? dateVal.split('T')[0] : dateVal.toISOString().split('T')[0];
  const parts = str.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return new Date(dateVal).toLocaleDateString('en-GB');
};

const formatDateInput = (dateVal?: string | Date | null): string => {
  if (!dateVal) return '';
  if (typeof dateVal === 'string') return dateVal.split('T')[0];
  return dateVal.toISOString().split('T')[0];
};

const addOneDayStr = (dateStr: string): string => {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return '';
  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10) - 1;
  const day = parseInt(parts[2], 10);
  const d = new Date(year, month, day);
  d.setDate(d.getDate() + 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
};

const DayEndDashboard: React.FC<DayEndDashboardProps & { onClose?: () => void }> = ({ onNavigate, onClose }) => {
  const { user, globalBranchId, updateBusinessDate, switchBranch } = useAuth();
  const defaultBranchId = resolveWriteBranchId(user, globalBranchId);

  const fallbackBranch: Branch = {
    branchID: defaultBranchId,
    branchCode: defaultBranchId === 1 ? '001' : String(defaultBranchId).padStart(3, '0'),
    branchName: user?.branchName || 'मुख्य शाखा (Main Branch)',
    branchType: user?.branchType || 'HeadOffice'
  };

  const [branches, setBranches] = useState<Branch[]>(() => {
    const cached = getCachedMasterData<Branch[]>('/api/Branches');
    return Array.isArray(cached) && cached.length > 0 ? cached : [fallbackBranch];
  });
  const [selectedBranchId, setSelectedBranchId] = useState<number>(defaultBranchId);

  const [viewMode, setViewMode] = useState<'single' | 'all-branches'>('single');
  const [monitorData, setMonitorData] = useState<AllBranchMonitorResponse | null>(null);
  const [monitorLoading, setMonitorLoading] = useState(false);
  const [monitorError, setMonitorError] = useState<string | null>(null);

  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [eodRunning, setEodRunning] = useState(false);
  const [revokeRunning, setRevokeRunning] = useState(false);
  const [initialDateInput, setInitialDateInput] = useState<string>('');
  const [settingInitialDate, setSettingInitialDate] = useState(false);

  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const isHeadOfficeOrAdmin = isHeadOfficeUser(user);

  const canManageDayEnd =
    isHeadOfficeOrAdmin ||
    user?.role === 'BranchManager';

  useEffect(() => {
    if (isHeadOfficeOrAdmin && globalBranchId && globalBranchId !== 'all') {
      const parsed = Number(globalBranchId);
      if (parsed > 0 && parsed !== selectedBranchId) {
        setSelectedBranchId(parsed);
      }
    }
  }, [globalBranchId, isHeadOfficeOrAdmin]);

  useEffect(() => {
    api
      .get('/api/Branches')
      .then(res => {
        const data = res.data;
        const list: Branch[] = Array.isArray(data) ? data : data?.value || [];
        if (list.length > 0) setBranches(list);
      })
      .catch(() => {});
  }, [user?.token]);

  const fetchAllBranchesMonitor = useCallback(async () => {
    if (!isHeadOfficeOrAdmin) return;
    setMonitorLoading(true);
    setMonitorError(null);
    try {
      const res = await api.get<AllBranchMonitorResponse>('/api/EodOperations/all-branches-monitor');
      setMonitorData(res.data);
    } catch (err: any) {
      const data = err?.response?.data;
      setMonitorError(
        (typeof data === 'string' ? data : (data?.message || data?.Message)) ||
          'सर्व शाखांची EOD व रोख माहिती लोड करताना त्रुटी आली.'
      );
    } finally {
      setMonitorLoading(false);
    }
  }, [isHeadOfficeOrAdmin]);

  useEffect(() => {
    if (isHeadOfficeOrAdmin && viewMode === 'all-branches') {
      fetchAllBranchesMonitor();
    }
  }, [isHeadOfficeOrAdmin, viewMode, fetchAllBranchesMonitor]);

  const fetchDayEndData = async (branchId: number, syncHeaderDate = false) => {
    setLoading(true);
    try {
      const statusRes = await api.get(`/api/EodOperations/status/${branchId}`);
      const statusData = statusRes.data;
      const activeDateStr = formatDateInput(statusData.businessDate || statusData.BusinessDate);

      // Sync 1:1 with VoucherPosting/Unposted for the active business date so both screens always match 100%
      if (activeDateStr) {
        try {
          const unpostedRes = await api.get(
            `/api/VoucherPosting/Unposted?branchId=${branchId}&voucherDate=${activeDateStr}&allDates=false`
          );
          const unpostedList = unpostedRes.data;
          if (Array.isArray(unpostedList)) {
            const exactForActiveDate = unpostedList.filter((v: any) => {
              const vNo = v.voucherNo || v.VoucherNo || '';
              const vType = (v.voucherType || v.VoucherType || '').toLowerCase();
              const narr = (v.narration || v.Narration || '').toLowerCase();
              const vDate = formatDateInput(v.voucherDate || v.VoucherDate);
              if (vDate !== activeDateStr) return false;
              if (
                vType === 'opening' ||
                narr.includes('आरंभिक शिल्लक') ||
                narr.includes('opening balance migration') ||
                narr.includes('import') ||
                (vNo.includes('-OP-') && !vNo.startsWith('PAY-INV-OP-')) ||
                vNo.includes('-IMP-') ||
                vNo.startsWith('JV-FD-OP-') ||
                vNo.startsWith('REC-FD-OP-') ||
                vNo.startsWith('JV-RD-OP-') ||
                vNo.startsWith('REC-RD-OP-') ||
                vNo.startsWith('JV-SH-OP-') ||
                vNo.startsWith('JV-INV-OP-')
              ) {
                return false;
              }
              return true;
            });
            statusData.unpostedVouchers = exactForActiveDate.length;
            statusData.UnpostedVouchers = exactForActiveDate.length;
          }
        } catch {}
      }

      setStatus(statusData);

      if (activeDateStr) {
        setInitialDateInput(activeDateStr);
      }
      if (syncHeaderDate && activeDateStr && branchId === resolveWriteBranchId(user, globalBranchId)) {
        updateBusinessDate(activeDateStr);
      }
    } catch (err) {
      console.error('Error fetching EOD status:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedBranchId) {
      fetchDayEndData(selectedBranchId, false);
    }
  }, [selectedBranchId]);

  const activeBusinessDateStr =
    formatDateInput(status?.businessDate || status?.BusinessDate) || formatDateInput(user?.businessDate);
  const nextSequentialDateStr =
    formatDateInput(status?.nextSequentialDate || status?.NextSequentialDate) ||
    addOneDayStr(activeBusinessDateStr);
  const lastClosedDateStr = formatDateInput(status?.lastClosedDate || status?.LastClosedDate);
  const isLastClosedDateInClosedFy = Boolean(
    status?.isLastClosedDateInClosedFy ?? status?.IsLastClosedDateInClosedFy
  );
  const lastClosedDateFyCode =
    status?.lastClosedDateFyCode || status?.LastClosedDateFyCode || '';
  const isDayClosed = Boolean(status?.isDayClosed ?? status?.IsDayClosed);

  const unpostedVouchers = Number(status?.unpostedVouchers ?? status?.UnpostedVouchers ?? 0);

  const cashTally = status?.cashTally || status?.CashTally || {};
  const openingCash = Number(cashTally.opening ?? cashTally.Opening ?? 0);
  const todayReceipts = Number(cashTally.todayReceipts ?? cashTally.TodayReceipts ?? 0);
  const todayPayments = Number(cashTally.todayPayments ?? cashTally.TodayPayments ?? 0);
  const closingCash = Number(cashTally.closing ?? cashTally.Closing ?? 0);
  const expectedClosingCash = openingCash + todayReceipts - todayPayments;
  const isCashTallied =
    Boolean(cashTally.isPositive ?? cashTally.IsPositive ?? closingCash >= 0) &&
    closingCash >= 0 &&
    Math.abs(expectedClosingCash - closingCash) < 0.01;

  const transferTally = status?.transferTally || status?.TransferTally || {};
  const transferDebit = Number(transferTally.debit ?? transferTally.Debit ?? 0);
  const transferCredit = Number(transferTally.credit ?? transferTally.Credit ?? 0);
  const transferDiff = Math.abs(transferDebit - transferCredit);
  const isTransferTallied = Boolean(transferTally.isMatched ?? transferTally.IsMatched ?? transferDiff < 0.01);

  const isVouchersClear = unpostedVouchers === 0;
  const isAllTallied = isVouchersClear && isCashTallied && isTransferTallied;

  const loggedInDateStr = formatDateInput(user?.businessDate);
  const hasPendingOlderDayEnd =
    Boolean(activeBusinessDateStr && loggedInDateStr && activeBusinessDateStr < loggedInDateStr);

  const handleRunEod = async () => {
    if (!isAllTallied) return;

    const currentDisplay = formatDisplayDate(activeBusinessDateStr);
    const nextDisplay = formatDisplayDate(nextSequentialDateStr);

    if (
      !window.confirm(
        `तुम्हाला दिनांक ${currentDisplay} चा दिवस अखेर (Day End) करून पुढील तारीख ${nextDisplay} सुरू करायची आहे का?`
      )
    ) {
      return;
    }

    setEodRunning(true);
    setActionMessage(null);

    try {
      const res = await api.post(`/api/EodOperations/close-day/${selectedBranchId}`, {
        nextBusinessDate: nextSequentialDateStr || null
      });
      const data = res.data;
      setActionMessage({
        type: 'success',
        text: data?.message || data?.Message || `दिनांक ${currentDisplay} चा दिवस अखेर पूर्ण झाला!`
      });
      await fetchDayEndData(selectedBranchId, true);
    } catch (err: any) {
      const data = err?.response?.data;
      setActionMessage({
        type: 'error',
        text: (typeof data === 'string' ? data : (data?.message || data?.Message)) || 'दिवस अखेर करताना त्रुटी आली.'
      });
      await fetchDayEndData(selectedBranchId, false);
    } finally {
      setEodRunning(false);
    }
  };

  const handleRevokeDayEnd = async () => {
    const targetRevokeDisplay = lastClosedDateStr ? formatDisplayDate(lastClosedDateStr) : 'मागील बंद दिवस';

    if (isLastClosedDateInClosedFy) {
      setActionMessage({
        type: 'error',
        text: `दिनांक ${targetRevokeDisplay} ही तारीख बंद झालेल्या आर्थिक वर्षात (${lastClosedDateFyCode || 'Closed FY'}) येते. आर्थिक वर्ष बंद असल्यामुळे या दिवसाचा Day End रद्द (Revoke) करता येणार नाही.`
      });
      return;
    }

    if (
      !window.confirm(
        `तुम्हाला दिनांक ${targetRevokeDisplay} चा दिवस अखेर रद्द (Revoke Day End) करून तो दिवस पुन्हा उघडायचा आहे का?`
      )
    ) {
      return;
    }

    setRevokeRunning(true);
    setActionMessage(null);

    try {
      const res = await api.post(`/api/EodOperations/unlock-day/${selectedBranchId}`, {
        reason: `Day End Revoked for ${targetRevokeDisplay}`
      });
      const data = res.data;
      setActionMessage({
        type: 'success',
        text: data?.message || data?.Message || `दिनांक ${targetRevokeDisplay} चा दिवस पुन्हा उघडण्यात आला आहे!`
      });
      await fetchDayEndData(selectedBranchId, true);
    } catch (err: any) {
      const data = err?.response?.data;
      setActionMessage({
        type: 'error',
        text: (typeof data === 'string' ? data : (data?.message || data?.Message)) || 'दिवस पुन्हा उघडताना त्रुटी आली.'
      });
    } finally {
      setRevokeRunning(false);
    }
  };

  const handleSetInitialStartDate = async () => {
    if (!initialDateInput) return;
    const targetDisplay = formatDisplayDate(initialDateInput);
    if (
      !window.confirm(
        `तुम्हाला प्रारंभिक दिवस अखेर तारीख ${targetDisplay} निश्चित करायची आहे का?`
      )
    ) {
      return;
    }

    setSettingInitialDate(true);
    setActionMessage(null);
    try {
      const res = await api.post(`/api/EodOperations/initialize-golive-date/${selectedBranchId}`, {
        goLiveDate: initialDateInput,
        reason: 'Initial Start Date Set'
      });
      const data = res.data;
      setActionMessage({
        type: 'success',
        text: data?.message || data?.Message || `प्रारंभिक तारीख ${targetDisplay} सेट करण्यात आली!`
      });
      await fetchDayEndData(selectedBranchId, true);
    } catch (err: any) {
      const data = err?.response?.data;
      setActionMessage({
        type: 'error',
        text: (typeof data === 'string' ? data : (data?.message || data?.Message)) || 'तारीख सेट करताना त्रुटी आली.'
      });
    } finally {
      setSettingInitialDate(false);
    }
  };

  const selectedBranchName =
    branches.find(b => b.branchID === selectedBranchId)?.branchName ||
    cashTally.branchName ||
    cashTally.BranchName ||
    user?.branchName ||
    'मुख्य शाखा (Main Branch)';

  return (
    <div className="p-2.5 sm:p-3 max-w-7xl mx-auto cbs-page-canvas min-h-full space-y-3 font-sans text-xs text-[#4A1410]">
      {/* 1. TOP HEADER BANNER (Pastel Maroon-Ivory-Gold) */}
      <div className="cbs-top-banner px-3.5 py-2.5 rounded-xl flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded bg-orange-100 border border-amber-400 flex items-center justify-center text-[#5A1A14] shadow-2xs shrink-0">
            <Lock className="w-4 h-4 stroke-[2.2]" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-slate-900 tracking-tight flex items-center gap-1.5">
              <span>बिझनेस डेट व दिवस अखेर नियंत्रण</span>
              <span className="text-xs font-semibold text-[#7C2418] hidden sm:inline">
                (Day End Control)
              </span>
            </h1>
            <p className="text-xs text-slate-600 font-medium mt-0.5">
              कॅश व ट्रान्सफर बॅलन्स टॅली तपासून क्रमाने दिवस अखेर (Day End) करा किंवा बंद दिवस पुन्हा उघडा (Revoke)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isHeadOfficeOrAdmin && (
            <div className="flex items-center bg-white rounded-sm border border-amber-400 p-0.5 shadow-2xs h-7">
              <button
                type="button"
                onClick={() => setViewMode('single')}
                className={`px-2 py-0.5 rounded-sm text-xs font-semibold flex items-center gap-1 cursor-pointer transition h-5.5 ${
                  viewMode === 'single'
                    ? 'bg-[#9A3412] text-white'
                    : 'text-[#4A1410] hover:bg-orange-50'
                }`}
              >
                <Lock className="w-3 h-3" />
                <span>एकल शाखा Day-End</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('all-branches')}
                className={`px-2 py-0.5 rounded-sm text-xs font-semibold flex items-center gap-1 cursor-pointer transition h-5.5 ${
                  viewMode === 'all-branches'
                    ? 'bg-[#9A3412] text-white'
                    : 'text-[#4A1410] hover:bg-orange-50'
                }`}
              >
                <LayoutGrid className="w-3 h-3" />
                <span>सर्व शाखा लाईव्ह मॉनिटर (HO)</span>
              </button>
            </div>
          )}

          {isHeadOfficeOrAdmin && viewMode === 'single' ? (
            <div className="flex items-center gap-1.5 bg-white px-2.5 py-1 rounded-sm border border-amber-400 shadow-2xs h-7">
              <Building2 className="w-3.5 h-3.5 text-[#9A3412] shrink-0" />
              <select
                value={selectedBranchId}
                onChange={e => {
                  setSelectedBranchId(Number(e.target.value));
                  setActionMessage(null);
                }}
                className="bg-transparent text-slate-900 font-semibold text-xs focus:outline-none cursor-pointer pr-1"
              >
                {branches.map(b => (
                  <option key={b.branchID} value={b.branchID} className="text-slate-900 bg-white">
                    {b.branchName} {b.branchCode ? `(${b.branchCode})` : ''}
                  </option>
                ))}
              </select>
            </div>
          ) : !isHeadOfficeOrAdmin ? (
            <div className="flex items-center gap-1.5 bg-white px-2.5 py-1 rounded-sm border border-amber-400 text-xs font-semibold text-slate-900 shadow-2xs h-7">
              <Building2 className="w-3.5 h-3.5 text-[#9A3412] shrink-0" />
              <span>{selectedBranchName}</span>
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => {
              if (isHeadOfficeOrAdmin && viewMode === 'all-branches') {
                fetchAllBranchesMonitor();
              } else {
                fetchDayEndData(selectedBranchId, false);
              }
            }}
            disabled={isHeadOfficeOrAdmin && viewMode === 'all-branches' ? monitorLoading : loading}
            title="ताजे करा (Refresh)"
            className="px-2.5 py-1 rounded-sm bg-white hover:bg-orange-50 border border-amber-400 text-[#4A1410] text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition h-7 shadow-2xs"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-[#9A3412] ${
                (isHeadOfficeOrAdmin && viewMode === 'all-branches' ? monitorLoading : loading) ? 'animate-spin' : ''
              }`}
            />
            <span>रिफ्रेश</span>
          </button>

          {onClose && <CbsFormCloseButton onClose={onClose} variant="light" className="w-7 h-7 rounded-sm" />}
        </div>
      </div>

      {/* HO ALL-BRANCH EOD & CASH MONITOR VIEW */}
      {isHeadOfficeOrAdmin && viewMode === 'all-branches' ? (
        <div className="space-y-3">
          {monitorError && (
            <div className="px-3.5 py-2 rounded-sm border-2 border-rose-400 border-l-4 border-l-rose-700 bg-rose-50 text-rose-950 text-xs font-semibold flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
              <span>{monitorError}</span>
            </div>
          )}

          {/* 4 Compact KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="bg-emerald-50/90 border-2 border-emerald-400 border-l-4 border-l-emerald-600 rounded-sm p-3 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-emerald-950">शाखा EOD स्थिती</span>
                <Building2 className="w-4 h-4 text-emerald-700" />
              </div>
              <div className="mt-1 text-base font-black text-emerald-900">
                {monitorData ? `${monitorData.summary.closedCount} / ${monitorData.summary.totalBranches} बंद` : '—'}
              </div>
              <div className="text-[11px] font-medium text-emerald-800 mt-0.5">
                {monitorData
                  ? `तयार: ${monitorData.summary.readyToCloseCount} • मागे: ${monitorData.summary.laggingBranchesCount}`
                  : 'लोड होत आहे...'}
              </div>
            </div>

            <div
              className={`border-2 border-l-4 rounded-sm p-3 shadow-2xs ${
                (monitorData?.summary.totalUnpostedVouchers ?? 0) > 0
                  ? 'bg-amber-50/90 border-amber-400 border-l-amber-600'
                  : 'bg-violet-50/80 border-violet-300 border-l-violet-600'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">एकूण प्रलंबित व्हाउचर्स</span>
                <FileSpreadsheet className="w-4 h-4 text-amber-700" />
              </div>
              <div className="mt-1 text-base font-black text-slate-900">
                {monitorData ? `${monitorData.summary.totalUnpostedVouchers} व्हाउचर्स` : '—'}
              </div>
              <div className="text-[11px] font-medium text-slate-700 mt-0.5">
                {monitorData
                  ? `${monitorData.summary.pendingVouchersBranchesCount} शाखेत पासिंग बाकी`
                  : 'लोड होत आहे...'}
              </div>
            </div>

            <div className="bg-orange-50/90 border-2 border-amber-300 border-l-4 border-l-[#9A3412] rounded-sm p-3 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#4A1410]">एकत्रित रोख शिल्लक (Total Cash)</span>
                <Banknote className="w-4 h-4 text-[#9A3412]" />
              </div>
              <div className="mt-1 text-base font-black text-[#4A1410]">
                {monitorData ? `₹ ${formatInr(monitorData.summary.totalClosingCash)}` : '—'}
              </div>
              <div className="text-[11px] font-medium text-[#7C2418] mt-0.5">
                {monitorData
                  ? `जमा: ₹${formatInr(monitorData.summary.totalTodayReceipts)} • नावे: ₹${formatInr(monitorData.summary.totalTodayPayments)}`
                  : 'लोड होत आहे...'}
              </div>
            </div>

            <div
              className={`border-2 border-l-4 rounded-sm p-3 shadow-2xs ${
                monitorData?.summary.isIbtTallied !== false
                  ? 'bg-emerald-50/90 border-emerald-400 border-l-emerald-700'
                  : 'bg-rose-50/90 border-rose-400 border-l-rose-700'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">एकत्रित IBT ताळमेळ</span>
                <ArrowLeftRight className="w-4 h-4 text-slate-700" />
              </div>
              <div
                className={`mt-1 text-base font-black ${
                  monitorData?.summary.isIbtTallied !== false ? 'text-emerald-900' : 'text-rose-800'
                }`}
              >
                {monitorData ? `₹ ${formatInr(monitorData.summary.totalIbtNet)}` : '—'}
              </div>
              <div
                className={`text-[11px] font-bold mt-0.5 ${
                  monitorData?.summary.isIbtTallied !== false ? 'text-emerald-800' : 'text-rose-700'
                }`}
              >
                {monitorData
                  ? monitorData.summary.isIbtTallied
                    ? '✅ ताळमेळ अचूक (Tallied)'
                    : '⚠️ तफावत आढळली (Mismatch)'
                  : 'लोड होत आहे...'}
              </div>
            </div>
          </div>

          {/* Live Multi-Branch Table */}
          <div className="bg-white rounded-sm shadow-xs border-2 border-slate-300 border-t-4 border-t-[#9A3412] overflow-hidden">
            <div className="bg-slate-100 px-3.5 py-2 border-b border-slate-300 flex flex-wrap justify-between items-center gap-2">
              <h2 className="text-xs font-bold text-[#4A1410]">
                सर्व शाखांची लाईव्ह EOD, रोख व IBT नियंत्रण स्थिती
              </h2>
              {monitorData && (
                <span className="text-[11px] font-semibold text-slate-600 bg-white px-2.5 py-0.5 rounded-sm border border-slate-300">
                  कमाल तारीख: <strong className="text-slate-900">{formatDisplayDate(monitorData.summary.maxBusinessDate)}</strong>
                </span>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-amber-50/90 text-[#4A1410] border-b-2 border-slate-300">
                    <th className="py-2 px-2 text-center border-r border-slate-200 font-bold w-10">अ.क्र.</th>
                    <th className="py-2 px-2.5 text-left border-r border-slate-200 font-bold">शाखा (Code / Name)</th>
                    <th className="py-2 px-2 text-center border-r border-slate-200 font-bold whitespace-nowrap">चालू तारीख</th>
                    <th className="py-2 px-2 text-center border-r border-slate-200 font-bold whitespace-nowrap">प्रलंबित व्हाउचर्स</th>
                    <th className="py-2 px-2 text-right border-r border-slate-200 font-bold whitespace-nowrap">आरंभी रोख</th>
                    <th className="py-2 px-2 text-right border-r border-slate-200 font-bold whitespace-nowrap">जमा (Dr)</th>
                    <th className="py-2 px-2 text-right border-r border-slate-200 font-bold whitespace-nowrap">नावे (Cr)</th>
                    <th className="py-2 px-2 text-right border-r border-slate-200 font-bold whitespace-nowrap">अखेरची रोख</th>
                    <th className="py-2 px-2 text-right border-r border-slate-200 font-bold whitespace-nowrap">IBT निव्वळ</th>
                    <th className="py-2 px-2 text-center border-r border-slate-200 font-bold whitespace-nowrap">स्थिती</th>
                    <th className="py-2 px-2 text-center font-bold whitespace-nowrap">कृती</th>
                  </tr>
                </thead>
                <tbody>
                  {monitorLoading && !monitorData ? (
                    <tr>
                      <td colSpan={11} className="py-8 text-center text-slate-500 font-semibold">
                        सर्व शाखांची माहिती लोड होत आहे...
                      </td>
                    </tr>
                  ) : (monitorData?.branches || []).length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-8 text-center text-slate-500 font-semibold">
                        सक्रिय शाखा आढळल्या नाहीत.
                      </td>
                    </tr>
                  ) : (
                    (monitorData?.branches || []).map((row, idx) => {
                      const statusMeta =
                        row.healthStatus === 'Closed'
                          ? { label: 'बंद (Closed)', cls: 'bg-emerald-100 text-emerald-900 border-emerald-400' }
                          : row.healthStatus === 'TallyIssue'
                          ? { label: 'ताळमेळ त्रुटी', cls: 'bg-rose-100 text-rose-900 border-rose-400' }
                          : row.healthStatus === 'Lagging'
                          ? { label: `${row.lagDays} दिवस मागे`, cls: 'bg-rose-100 text-rose-900 border-rose-400' }
                          : row.healthStatus === 'PendingVouchers'
                          ? { label: `${row.unpostedVouchers} व्हाउचर्स बाकी`, cls: 'bg-amber-100 text-amber-950 border-amber-400' }
                          : { label: 'EOD साठी तयार', cls: 'bg-sky-100 text-sky-900 border-sky-400' };

                      return (
                        <tr
                          key={row.branchID}
                          className={`border-b border-slate-200 hover:bg-orange-50/50 transition ${
                            idx % 2 === 1 ? 'bg-slate-50/60' : 'bg-white'
                          }`}
                        >
                          <td className="py-1.5 px-2 text-center border-r border-slate-200 font-semibold text-slate-600">
                            {idx + 1}
                          </td>
                          <td className="py-1.5 px-2.5 text-left border-r border-slate-200 font-semibold text-slate-900 whitespace-nowrap">
                            <span className="text-[11px] font-bold text-[#9A3412] mr-1.5">[{row.branchCode}]</span>
                            {row.branchName}
                          </td>
                          <td className="py-1.5 px-2 text-center border-r border-slate-200 whitespace-nowrap font-semibold">
                            <span className={row.lagDays > 0 ? 'text-rose-700 font-bold' : 'text-slate-900'}>
                              {formatDisplayDate(row.businessDate)}
                            </span>
                            {row.lagDays > 0 && (
                              <span className="ml-1 px-1.5 py-0.5 text-[10px] font-bold rounded-sm bg-rose-100 text-rose-800 border border-rose-300">
                                -{row.lagDays}d
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-center border-r border-slate-200 font-bold whitespace-nowrap">
                            <span className={row.unpostedVouchers > 0 ? 'text-amber-800' : 'text-emerald-700'}>
                              {row.unpostedVouchers}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-right border-r border-slate-200 tabular-nums whitespace-nowrap">
                            {formatInr(row.openingCash)}
                          </td>
                          <td className="py-1.5 px-2 text-right border-r border-slate-200 tabular-nums whitespace-nowrap text-emerald-800 font-medium">
                            {formatInr(row.todayReceipts)}
                          </td>
                          <td className="py-1.5 px-2 text-right border-r border-slate-200 tabular-nums whitespace-nowrap text-rose-700 font-medium">
                            {formatInr(row.todayPayments)}
                          </td>
                          <td
                            className={`py-1.5 px-2 text-right border-r border-slate-200 tabular-nums whitespace-nowrap font-bold ${
                              row.closingCash < 0 ? 'text-rose-700' : 'text-slate-900'
                            }`}
                          >
                            {formatInr(row.closingCash)}
                          </td>
                          <td
                            className={`py-1.5 px-2 text-right border-r border-slate-200 tabular-nums whitespace-nowrap font-semibold ${
                              row.ibtNetPosition > 0.01
                                ? 'text-sky-800'
                                : row.ibtNetPosition < -0.01
                                ? 'text-amber-800'
                                : 'text-slate-600'
                            }`}
                          >
                            {row.ibtNetPosition > 0 ? '+' : ''}
                            {formatInr(row.ibtNetPosition)}
                          </td>
                          <td className="py-1.5 px-2 text-center border-r border-slate-200 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded-sm text-[11px] font-bold border ${statusMeta.cls}`}>
                              {statusMeta.label}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-center whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedBranchId(row.branchID);
                                  setActionMessage(null);
                                  setViewMode('single');
                                }}
                                className="px-2 py-0.5 rounded-sm bg-orange-100 hover:bg-amber-200 text-[#4A1410] border border-[#B44814] text-[11px] font-bold cursor-pointer"
                              >
                                EOD पहा
                              </button>
                              {row.unpostedVouchers > 0 && onNavigate && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await switchBranch(row.branchID, row.branchName);
                                    onNavigate('voucher-passing');
                                  }}
                                  className="px-2 py-0.5 rounded-sm bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-500 text-[11px] font-bold cursor-pointer"
                                >
                                  पासिंग
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {monitorData && monitorData.branches.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-200/80 border-t-2 border-slate-400 font-black text-slate-950">
                      <td colSpan={3} className="py-2 px-2.5 text-right border-r border-slate-300">
                        एकत्रित एकूण (Consolidated Total):
                      </td>
                      <td className="py-2 px-2 text-center border-r border-slate-300">
                        {monitorData.summary.totalUnpostedVouchers}
                      </td>
                      <td className="py-2 px-2 text-right border-r border-slate-300 tabular-nums whitespace-nowrap">
                        {formatInr(monitorData.summary.totalOpeningCash)}
                      </td>
                      <td className="py-2 px-2 text-right border-r border-slate-300 tabular-nums whitespace-nowrap text-emerald-900">
                        {formatInr(monitorData.summary.totalTodayReceipts)}
                      </td>
                      <td className="py-2 px-2 text-right border-r border-slate-300 tabular-nums whitespace-nowrap text-rose-800">
                        {formatInr(monitorData.summary.totalTodayPayments)}
                      </td>
                      <td className="py-2 px-2 text-right border-r border-slate-300 tabular-nums whitespace-nowrap">
                        {formatInr(monitorData.summary.totalClosingCash)}
                      </td>
                      <td
                        className={`py-2 px-2 text-right border-r border-slate-300 tabular-nums whitespace-nowrap ${
                          monitorData.summary.isIbtTallied ? 'text-emerald-900' : 'text-rose-800'
                        }`}
                      >
                        {monitorData.summary.totalIbtNet > 0 ? '+' : ''}
                        {formatInr(monitorData.summary.totalIbtNet)}
                      </td>
                      <td colSpan={2} className="py-2 px-2 text-center whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-sm text-[11px] font-bold border ${
                            monitorData.summary.isIbtTallied
                              ? 'bg-emerald-100 text-emerald-900 border-emerald-500'
                              : 'bg-rose-100 text-rose-900 border-rose-500'
                          }`}
                        >
                          {monitorData.summary.isIbtTallied ? 'IBT Tallied ✅' : 'IBT Mismatch ⚠️'}
                        </span>
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      ) : (
        <>

      {/* Warning if user logged in on a later date while an earlier date is still not closed */}
      {hasPendingOlderDayEnd && (
        <div className="bg-amber-100/90 border-2 border-amber-400 border-l-4 border-l-amber-600 px-3.5 py-2.5 rounded-sm flex items-start gap-2.5 shadow-2xs">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-950 leading-relaxed">
            <span className="font-bold">
              महत्त्वाची सूचना: दिनांक {formatDisplayDate(activeBusinessDateStr)} पासून दिवस अखेर (Day End) बाकी आहे!
            </span>{' '}
            तुम्ही दिनांक <strong>{formatDisplayDate(loggedInDateStr)}</strong> निवडून लॉगिन केले असले, तरी प्रथम{' '}
            <strong>{formatDisplayDate(activeBusinessDateStr)}</strong> चा दिवस अखेर पूर्ण केल्याशिवाय पुढील तारखेवर (
            <strong>{formatDisplayDate(nextSequentialDateStr)}</strong>) जाता येणार नाही.
          </div>
        </div>
      )}

      {/* Action Feedback Message */}
      {actionMessage && (
        <div
          className={`px-3.5 py-2 rounded-sm border-2 border-l-4 flex items-center justify-between gap-2 text-xs font-semibold shadow-2xs ${
            actionMessage.type === 'success'
              ? 'bg-emerald-100/90 border-emerald-400 border-l-emerald-700 text-emerald-950'
              : 'bg-rose-100/90 border-rose-400 border-l-rose-700 text-rose-950'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
            )}
            <span>{actionMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionMessage(null)}
            className="text-xs font-bold px-1.5 py-0.5 rounded-sm hover:bg-black/10 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* GROUP BOX 1: Active Business Date & Sequential Status (Indigo Top Accent + 3 Distinct Color Cards) */}
      <div className="bg-white rounded-sm shadow-xs border-2 border-slate-300 border-t-4 border-t-[#9A3412] overflow-hidden">
        <div className="bg-slate-100 px-3.5 py-2 border-b border-slate-300 flex justify-between items-center">
          <h2 className="text-xs font-bold text-[#4A1410]">
            १. चालू बिझनेस डेट व क्रमवार स्थिती (Business Date Status)
          </h2>
          <span className="text-xs font-medium text-slate-600 bg-white px-2.5 py-0.5 rounded-sm border border-slate-300">
            शाखा: <strong className="font-bold text-slate-900">{selectedBranchName}</strong>
          </span>
        </div>

        <div className="p-3 bg-white grid grid-cols-1 md:grid-cols-3 gap-3 items-stretch">
          {/* Card 1: Current Open Business Date -> EMERALD / TEAL SHADE */}
          <div className="bg-emerald-50/90 border-2 border-emerald-400 border-l-4 border-l-emerald-600 rounded-sm p-3 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-emerald-950">
                चालू प्रलंबित दिवस अखेर तारीख
              </span>
              <span
                className={`px-2 py-0.5 rounded-sm text-xs font-semibold flex items-center gap-1 border ${
                  isDayClosed
                    ? 'bg-rose-100 text-rose-800 border-rose-400'
                    : 'bg-white text-emerald-900 border-emerald-400'
                }`}
              >
                {isDayClosed ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                {isDayClosed ? 'बंद (Closed)' : 'चालू (Open)'}
              </span>
            </div>
            <div className="my-1.5">
              <span className="text-sm font-bold text-emerald-900">
                {formatDisplayDate(activeBusinessDateStr)}
              </span>
            </div>
            <span className="text-xs text-emerald-800 font-medium">
              ही तारीख बंद केल्याशिवाय पुढची तारीख येणार नाही
            </span>
          </div>

          {/* Card 2: Last Closed Date -> WARM AMBER / GOLD SHADE */}
          <div className="bg-amber-50/90 border-2 border-amber-400 border-l-4 border-l-amber-600 rounded-sm p-3 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-amber-950">
                मागील बंद झालेली तारीख (Last Closed)
              </span>
              <History className="w-3.5 h-3.5 text-amber-700" />
            </div>
            <div className="my-1.5">
              <span className="text-sm font-bold text-amber-950">
                {lastClosedDateStr ? formatDisplayDate(lastClosedDateStr) : 'अद्याप कोणताही दिवस बंद नाही'}
              </span>
            </div>
            {!lastClosedDateStr && isHeadOfficeOrAdmin ? (
              <div className="flex items-center gap-1.5">
                <CbsDateInput
                  value={initialDateInput}
                  onChange={e => setInitialDateInput(e.target.value)}
                  className="text-xs border border-amber-400 rounded-sm px-2 py-0.5 bg-white text-slate-900 font-semibold h-6"
                />
                <button
                  type="button"
                  onClick={handleSetInitialStartDate}
                  disabled={settingInitialDate || !initialDateInput}
                  className="text-xs font-semibold bg-amber-200 hover:bg-amber-300 text-amber-950 border border-amber-500 px-2.5 py-0.5 rounded-sm cursor-pointer disabled:opacity-50 h-6"
                >
                  {settingInitialDate ? '...' : 'तारीख सेट करा'}
                </button>
              </div>
            ) : isLastClosedDateInClosedFy ? (
              <span className="text-xs text-rose-800 font-bold flex items-center gap-1">
                <Lock className="w-3 h-3 shrink-0" />
                आर्थिक वर्ष {lastClosedDateFyCode || ''} बंद आहे (Revoke होणार नाही)
              </span>
            ) : (
              <span className="text-xs text-amber-900 font-medium">
                {lastClosedDateStr ? 'गरज असल्यास खालील Revoke बटणाने उघडता येईल' : 'पहिली दिवस अखेर प्रक्रिया'}
              </span>
            )}
          </div>

          {/* Card 3: Next Sequential Date -> ROYAL INDIGO / BLUE SHADE */}
          <div className="bg-orange-50/90 border-2 border-amber-300 border-l-4 border-l-[#9A3412] rounded-sm p-3 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#4A1410]">
                दिवस बंद केल्यावर येणारी पुढची तारीख
              </span>
              <Calendar className="w-3.5 h-3.5 text-[#9A3412]" />
            </div>
            <div className="my-1.5">
              <span className="text-sm font-bold text-[#4A1410]">
                {formatDisplayDate(nextSequentialDateStr)}
              </span>
            </div>
            <span className="text-xs text-[#5A1A14] font-medium">
              दि. {formatDisplayDate(activeBusinessDateStr)} क्लोज केल्यावरच ही तारीख उघडेल
            </span>
          </div>
        </div>
      </div>

      {/* GROUP BOX 2: 3 Mandatory Tally Checks (Violet + Emerald + Sky-Blue Multi-Color Cards) */}
      <div className="bg-white rounded-sm shadow-xs border-2 border-slate-300 border-t-4 border-t-[#9A3412] overflow-hidden">
        <div className="bg-slate-100 px-3.5 py-2 border-b border-slate-300 flex justify-between items-center">
          <h2 className="text-xs font-bold text-[#4A1410]">
            २. दिवस अखेरसाठी आवश्यक ३ ताळमेळ तपासण्या (दिनांक {formatDisplayDate(activeBusinessDateStr)})
          </h2>
          <span
            className={`text-xs font-semibold px-2.5 py-0.5 rounded-sm border ${
              isAllTallied
                ? 'bg-emerald-100 text-emerald-900 border-emerald-400'
                : 'bg-rose-100 text-rose-900 border-rose-400'
            }`}
          >
            {isAllTallied ? '✅ तिन्ही ताळमेळ पूर्ण (Tallied)' : '❌ ताळमेळ अपूर्ण (Day End होणार नाही)'}
          </span>
        </div>

        <div className="p-3 bg-white grid grid-cols-1 md:grid-cols-3 gap-3 items-stretch">
          {/* Check 1: Pending Vouchers -> SOFT VIOLET / PURPLE SHADE (or Rose when pending) */}
          <div
            className={`rounded-sm border-2 flex flex-col justify-between overflow-hidden shadow-2xs ${
              isVouchersClear
                ? 'bg-violet-50/70 border-violet-300'
                : 'bg-rose-50/90 border-rose-400'
            }`}
          >
            <div>
              <div
                className={`flex items-center justify-between px-3 py-2 border-b ${
                  isVouchersClear
                    ? 'bg-violet-100/90 border-violet-300'
                    : 'bg-rose-100/90 border-rose-300'
                }`}
              >
                <span className="text-xs font-bold text-violet-950 flex items-center gap-1.5">
                  <FileSpreadsheet className={`w-3.5 h-3.5 ${isVouchersClear ? 'text-violet-700' : 'text-rose-700'}`} />
                  १) प्रलंबित व्हाउचर्स (Pending)
                </span>
                <span
                  className={`text-xs font-semibold px-2 py-0.5 rounded-sm border ${
                    isVouchersClear
                      ? 'bg-white text-emerald-800 border-emerald-400'
                      : 'bg-white text-rose-800 border-rose-400'
                  }`}
                >
                  {isVouchersClear ? '✅ पास (0)' : `❌ ${unpostedVouchers} प्रलंबित`}
                </span>
              </div>

              <div className="p-3 space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-700">
                  <span>तपासणी तारीख:</span>
                  <span className="font-semibold text-slate-900">{formatDisplayDate(activeBusinessDateStr)}</span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>प्रलंबित व्हाउचर्स संख्या:</span>
                  <span className={`font-bold ${isVouchersClear ? 'text-violet-900' : 'text-rose-700'}`}>
                    {unpostedVouchers} व्हाउचर्स
                  </span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>व्हाउचर पासिंग स्थिती:</span>
                  <span className="font-semibold text-slate-900">
                    {isVouchersClear ? 'सर्व मंजूर (Approved)' : 'मंजुरी प्रलंबित'}
                  </span>
                </div>
              </div>
            </div>

            <div
              className={`px-3 py-2 border-t flex items-center justify-between gap-2 ${
                isVouchersClear
                  ? 'bg-violet-100/70 border-violet-300'
                  : 'bg-rose-100/70 border-rose-300'
              }`}
            >
              {!isVouchersClear ? (
                <>
                  <span className="text-xs text-rose-900 font-semibold">
                    व्हाउचर पास करा:
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      window.history.pushState(null, '', '/voucher/passing');
                      window.dispatchEvent(new PopStateEvent('popstate'));
                    }}
                    className="text-xs font-semibold text-rose-900 bg-white hover:bg-rose-50 border border-rose-400 px-2.5 py-0.5 rounded-sm flex items-center gap-1 shrink-0 cursor-pointer shadow-2xs"
                  >
                    पास करा <ArrowRight className="w-3 h-3" />
                  </button>
                </>
              ) : (
                <>
                  <span className="text-xs font-semibold text-violet-950">अंतिम स्थिती:</span>
                  <span className="text-xs font-bold text-emerald-800">० प्रलंबित (Tallied)</span>
                </>
              )}
            </div>
          </div>

          {/* Check 2: Cash Balance Tally -> SOFT EMERALD / TEAL SHADE */}
          <div
            className={`rounded-sm border-2 flex flex-col justify-between overflow-hidden shadow-2xs ${
              isCashTallied
                ? 'bg-emerald-50/70 border-emerald-400'
                : 'bg-rose-50/90 border-rose-400'
            }`}
          >
            <div>
              <div
                className={`flex items-center justify-between px-3 py-2 border-b ${
                  isCashTallied
                    ? 'bg-emerald-100/90 border-emerald-300'
                    : 'bg-rose-100/90 border-rose-300'
                }`}
              >
                <span className="text-xs font-bold text-emerald-950 flex items-center gap-1.5">
                  <Banknote className="w-3.5 h-3.5 text-emerald-700" />
                  २) कॅश बॅलन्स टॅली (Cash Tally)
                </span>
                <span
                  className={`text-xs font-semibold px-2 py-0.5 rounded-sm border ${
                    isCashTallied
                      ? 'bg-white text-emerald-800 border-emerald-400'
                      : 'bg-white text-rose-800 border-rose-400'
                  }`}
                >
                  {isCashTallied ? '✅ टॅली आहे' : '❌ टॅली नाही'}
                </span>
              </div>

              <div className="p-3 space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-700">
                  <span>आरंभीची रोख शिल्लक:</span>
                  <span className="font-semibold text-slate-900">
                    ₹ {openingCash.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>+ आजची रोख जमा (Dr):</span>
                  <span className="font-semibold text-emerald-800">
                    ₹ {todayReceipts.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>- आजचा रोख खर्च (Cr):</span>
                  <span className="font-semibold text-rose-700">
                    ₹ {todayPayments.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            </div>

            <div
              className={`px-3 py-2 border-t flex items-center justify-between ${
                isCashTallied
                  ? 'bg-emerald-100/70 border-emerald-300'
                  : 'bg-rose-100/70 border-rose-300'
              }`}
            >
              <span className="text-xs font-semibold text-emerald-950">अखेरची रोख शिल्लक:</span>
              <span className={`text-xs font-bold ${isCashTallied ? 'text-emerald-900' : 'text-rose-800'}`}>
                ₹ {closingCash.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          {/* Check 3: Transfer Balance Tally -> SOFT SKY / BLUE SHADE */}
          <div
            className={`rounded-sm border-2 flex flex-col justify-between overflow-hidden shadow-2xs ${
              isTransferTallied
                ? 'bg-amber-50/80 border-amber-400'
                : 'bg-rose-50/90 border-rose-400'
            }`}
          >
            <div>
              <div
                className={`flex items-center justify-between px-3 py-2 border-b ${
                  isTransferTallied
                    ? 'bg-amber-100/90 border-amber-300'
                    : 'bg-rose-100/90 border-rose-300'
                }`}
              >
                <span className="text-xs font-bold text-[#4A1410] flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#9A3412]" />
                  ३) ट्रान्सफर बॅलन्स टॅली (Transfer)
                </span>
                <span
                  className={`text-xs font-semibold px-2 py-0.5 rounded-sm border ${
                    isTransferTallied
                      ? 'bg-white text-emerald-800 border-emerald-400'
                      : 'bg-white text-rose-800 border-rose-400'
                  }`}
                >
                  {isTransferTallied ? '✅ टॅली आहे' : '❌ फरक आहे'}
                </span>
              </div>

              <div className="p-3 space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-700">
                  <span>ट्रान्सफर नावे (Debit):</span>
                  <span className="font-semibold text-slate-900">
                    ₹ {transferDebit.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>ट्रान्सफर जमा (Credit):</span>
                  <span className="font-semibold text-slate-900">
                    ₹ {transferCredit.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>ताळमेळ स्थिती:</span>
                  <span className="font-semibold text-slate-900">
                    {isTransferTallied ? 'नावे = जमा जुळले' : 'नावे-जमा तफावत'}
                  </span>
                </div>
              </div>
            </div>

            <div
              className={`px-3 py-2 border-t flex items-center justify-between ${
                isTransferTallied
                  ? 'bg-amber-100/70 border-amber-300'
                  : 'bg-rose-100/70 border-rose-300'
              }`}
            >
              <span className="text-xs font-semibold text-[#4A1410]">नावे-जमा फरक:</span>
              <span className={`text-xs font-bold ${isTransferTallied ? 'text-[#4A1410]' : 'text-rose-800'}`}>
                ₹ {transferDiff.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* GROUP BOX 3: Day End Execution & Day Revoke Controls */}
      <div className="bg-white rounded-sm shadow-xs border-2 border-slate-300 border-t-4 border-t-teal-600 overflow-hidden">
        <div className="bg-slate-100 px-3.5 py-2 border-b border-slate-300 flex justify-between items-center">
          <h2 className="text-xs font-bold text-teal-950">
            ३. दिवस अखेर (Close Day) किंवा दिवस पुन्हा उघडणे (Revoke Day End)
          </h2>
        </div>

        <div className="p-3 bg-white">
          <div
            className={`p-3 rounded-sm border-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 ${
              isAllTallied
                ? 'bg-slate-50 border-slate-300'
                : 'bg-rose-50/90 border-rose-300'
            }`}
          >
            <div className="text-xs text-slate-800">
              {isAllTallied ? (
                <span>
                  दिनांक <strong className="text-slate-950">{formatDisplayDate(activeBusinessDateStr)}</strong> चे सर्व ताळमेळ पूर्ण आहेत. आपण दिवस बंद करून पुढील तारीख{' '}
                  <strong className="text-[#7C2418]">{formatDisplayDate(nextSequentialDateStr)}</strong> सुरू करू शकता.
                </span>
              ) : (
                <span className="text-rose-900 font-semibold flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
                  दिनांक {formatDisplayDate(activeBusinessDateStr)} चा दिवस बंद करण्यासाठी प्रलंबित व्हाउचर्स (0), कॅश बॅलन्स आणि ट्रान्सफर बॅलन्स हे तिन्ही Tally असणे आवश्यक आहे.
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* Primary Button: Soft Indigo-Blue Shaded Action Button */}
              <button
                type="button"
                onClick={handleRunEod}
                disabled={!canManageDayEnd || !isAllTallied || isDayClosed || eodRunning || loading}
                className={`py-2 px-4 rounded-sm font-bold text-xs flex items-center justify-center gap-1.5 border-2 transition ${
                  canManageDayEnd && isAllTallied && !isDayClosed && !eodRunning
                    ? 'bg-orange-100 hover:bg-amber-200 text-[#4A1410] border-[#B44814] cursor-pointer shadow-2xs'
                    : 'bg-slate-200 text-slate-500 border-slate-300 cursor-not-allowed'
                }`}
              >
                <Play className="w-3.5 h-3.5 fill-current text-[#7C2418]" />
                {eodRunning
                  ? 'दिवस अखेर सुरू आहे...'
                  : `दि. ${formatDisplayDate(activeBusinessDateStr)} चा दिवस बंद करा ➔ (${formatDisplayDate(nextSequentialDateStr)})`}
              </button>

              {/* Secondary Button: Soft Warm Amber Revoke Button */}
              {canManageDayEnd && (
                <button
                  type="button"
                  onClick={handleRevokeDayEnd}
                  disabled={!lastClosedDateStr || isLastClosedDateInClosedFy || revokeRunning || loading}
                  title={
                    isLastClosedDateInClosedFy
                      ? `दिनांक ${formatDisplayDate(lastClosedDateStr)} ही तारीख बंद आर्थिक वर्षात (${lastClosedDateFyCode}) असल्याने Revoke करता येणार नाही.`
                      : undefined
                  }
                  className={`py-2 px-3.5 rounded-sm font-bold text-xs flex items-center justify-center gap-1.5 border-2 transition ${
                    lastClosedDateStr && !isLastClosedDateInClosedFy && !revokeRunning
                      ? 'bg-amber-100 hover:bg-amber-200 text-amber-950 border-amber-500 cursor-pointer shadow-2xs'
                      : 'bg-slate-200 text-slate-500 border-slate-300 cursor-not-allowed'
                  }`}
                >
                  {isLastClosedDateInClosedFy ? (
                    <Lock className="w-3.5 h-3.5 text-slate-500" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5 text-amber-800" />
                  )}
                  {revokeRunning
                    ? 'रद्द करत आहे...'
                    : isLastClosedDateInClosedFy
                    ? `आर्थिक वर्ष बंद (${lastClosedDateFyCode || 'FY'}) — Revoke बंद`
                    : lastClosedDateStr
                    ? `दिवस अखेर रद्द करा (Revoke ${formatDisplayDate(lastClosedDateStr)})`
                    : 'मागील बंद दिवस नाही'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
        </>
      )}
    </div>
  );
};

export default DayEndDashboard;
