import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import { BookOpen, FileSpreadsheet, FileText, Table2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatLocalYmd } from '../utils/businessDateUtils';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import { CbsPaperPreset, isStandaloneReportMode, postQuestPdfBlob } from '../utils/cbsPdfReportUtils';
import {
  buildPigmyAccountRegisterTabularRequest,
  buildPigmyCollectionDetailsTabularRequest,
  buildPigmyDayWiseSummaryPdfRequest,
  fmtPigmyAmt,
} from '../utils/pigmyReportsPdfBuilder';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';

interface PigmyAccountRow {
  pigmyAccountID: number;
  accountNo: string;
  formattedAccountNo?: string;
  oldAccountNo?: string;
  legacyAccountNumber?: string;
  customerID: number;
  customerName?: string;
  fullName?: string;
  cifNo?: string;
  customer?: {
    cifNo?: string;
    customerName?: string;
    fullName?: string;
    firstName?: string;
    middleName?: string;
    lastName?: string;
    mobileNo?: string;
  };
  pigmySchemeID: number;
  schemeName?: string;
  pigmyScheme?: { schemeName: string };
  pigmyAgentID: number;
  pigmyAgent?: { agentName: string; agentCode?: string; agentNumber?: string };
  branchID: number;
  openingDate: string;
  lastTransactionDate?: string | null;
  asOfDate?: string;
  openingBalance: number;
  totalDepositedAmount: number;
  asOfBalance?: number;
  status: string;
}

interface PigmySchemeOption {
  pigmySchemeID: number;
  schemeName: string;
  schemeCode?: string;
  status?: string;
}

interface Agent {
  pigmyAgentID: number;
  agentName: string;
  branchID?: number;
}

interface Branch {
  branchID: number;
  branchName: string;
  branchCode: string;
}

interface CollectionRow {
  collectionId: number;
  receiptNo: string;
  collectionDate: string;
  depositDate?: string | null;
  voucherDate?: string | null;
  voucherNo?: string | null;
  voucherStatus?: string | null;
  isVoucherGenerated?: boolean;
  paymentMode?: string | null;
  remittanceDepositId?: number | null;
  remittanceDepositAmount?: number | null;
  remittancePaymentMode?: string | null;
  remittanceReceiptNo?: string | null;
  collectionAmount: number;
  collectionSource: string;
  openingBalance: number;
  closingBalance: number;
  pigmyAccountNo?: string;
  legacyAccountNumber?: string;
  customerName?: string;
  cifNo?: string;
  legacyCustomerNo?: string;
  customerNo?: string;
  memberName?: string;
  memberCode?: string;
  agentName?: string;
  agentId?: number;
}

const getCustomerFullName = (a: any): string => {
  if (!a) return '-';
  const cust = a.customer || a.Customer;
  if (cust) {
    const fn = cust.firstName || cust.FirstName;
    const mn = cust.middleName || cust.MiddleName;
    const ln = cust.lastName || cust.LastName;
    const parts = [fn, mn, ln]
      .filter(Boolean)
      .map((s: any) => String(s).trim())
      .filter((s: any) => s.length > 0);
    if (parts.length > 0) return parts.join(' ');
    if (cust.fullName && String(cust.fullName).trim()) return String(cust.fullName).trim();
    if (cust.FullName && String(cust.FullName).trim()) return String(cust.FullName).trim();
    if (cust.customerName && String(cust.customerName).trim()) return String(cust.customerName).trim();
    if (cust.CustomerName && String(cust.CustomerName).trim()) return String(cust.CustomerName).trim();
  }
  if (a.fullName && String(a.fullName).trim()) return String(a.fullName).trim();
  if (a.FullName && String(a.FullName).trim()) return String(a.FullName).trim();
  if (a.customerName && String(a.customerName).trim()) return String(a.customerName).trim();
  if (a.CustomerName && String(a.CustomerName).trim()) return String(a.CustomerName).trim();
  if (a.memberName && String(a.memberName).trim()) return String(a.memberName).trim();
  if (a.MemberName && String(a.MemberName).trim()) return String(a.MemberName).trim();
  return '-';
};

const formatRemittanceModeLabel = (mode?: string | null): string => {
  const m = String(mode || '').trim().toUpperCase();
  if (!m || m === 'CASH') return 'रोख';
  if (m === 'BANK' || m === 'NEFT' || m === 'RTGS' || m === 'IMPS' || m === 'UPI' || m === 'CHEQUE' || m === 'TRANSFER') {
    return m === 'BANK' ? 'बँक' : `बँक (${m})`;
  }
  return m;
};

const formatDisplayDate = (dStr?: string | null) => {
  if (!dStr) return '-';
  try {
    const clean = dStr.split('T')[0];
    const parts = clean.split('-');
    if (parts.length === 3) {
      const [y, m, d] = parts;
      return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
    }
    const d = new Date(dStr);
    if (isNaN(d.getTime())) return dStr;
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return dStr;
  }
};

export interface PigmyReportsProps {
  onClose?: () => void;
}

export default function PigmyReports({ onClose }: PigmyReportsProps) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const isStandalone = isStandaloneReportMode();

  const parseReportType = (): string => {
    const params = new URLSearchParams(window.location.search);
    const fullTab = params.get('tab') || '';
    let rType = '';
    if (fullTab.includes('reportType=')) {
      rType = fullTab.split('reportType=')[1] || '';
    } else {
      rType = params.get('reportType') || '';
    }
    rType = rType.split('&')[0].trim().toLowerCase();
    if (rType === 'register' || rType === 'accounts' || rType === 'account_register' || rType === 'account-register') {
      return 'account-register';
    }
    if (rType === 'collection' || rType === 'daily' || rType === 'collection_register' || rType === 'collection-register') {
      return 'collection-register';
    }
    return rType || 'collection-register';
  };

  const initialReportType = parseReportType();
  const [reportType, setReportType] = useState<string>(initialReportType);
  const [collectionViewMode, setCollectionViewMode] = useState<'details' | 'summary'>('details');
  const [screenMode, setScreenMode] = useState<'pdf' | 'interactive'>('pdf');
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>(
    initialReportType === 'collection-register' ? 'a4-landscape' : 'a4-portrait'
  );

  const [branches, setBranches] = useState<Branch[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [schemes, setSchemes] = useState<PigmySchemeOption[]>([]);
  const [accounts, setAccounts] = useState<PigmyAccountRow[]>([]);
  const [collections, setCollections] = useState<CollectionRow[]>([]);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId =
    typeof effectiveBranch === 'number' && effectiveBranch > 0
      ? effectiveBranch
      : isHOUser
        ? 0
        : user?.branchID || 1;

  const todayStr = formatLocalYmd();
  const defaultBusinessDate = user?.businessDate ? user.businessDate.split('T')[0] : todayStr;
  const [selectedBranchId, setSelectedBranchId] = useState<number>(initialBranchId);
  const [selectedAgentId, setSelectedAgentId] = useState<number | 'ALL'>('ALL');
  const [selectedSchemeId, setSelectedSchemeId] = useState<number | 'ALL'>('ALL');
  const [accountStatusFilter, setAccountStatusFilter] = useState<'Active' | 'All' | 'Closed'>('Active');
  const [asOfDate, setAsOfDate] = useState<string>(defaultBusinessDate);
  const [fromDate, setFromDate] = useState<string>(defaultBusinessDate);
  const [toDate, setToDate] = useState<string>(defaultBusinessDate);

  const hasLoadedOnceRef = useRef(false);
  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm), 250);
    return () => clearTimeout(t);
  }, [searchTerm]);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    fetchSansthaDetail();
    fetchBranches();
    fetchAgents();

    const handlePopState = () => {
      const next = parseReportType();
      setReportType(next);
      setScreenMode('pdf');
      setPaperPreset(next === 'collection-register' ? 'a4-landscape' : 'a4-portrait');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    fetchSchemes(selectedBranchId);
  }, [selectedBranchId]);

  useEffect(() => {
    fetchReportData();
  }, [reportType, selectedBranchId, selectedAgentId, selectedSchemeId, accountStatusFilter, asOfDate, fromDate, toDate]);

  const fetchSansthaDetail = async () => {
    try {
      const res = await axios.get('/api/SansthaDetails');
      if (Array.isArray(res.data) && res.data.length > 0) {
        setSansthaDetail(res.data[0]);
      } else if (res.data && !Array.isArray(res.data)) {
        setSansthaDetail(res.data);
      }
    } catch (err) {
      console.error('Error fetching sanstha detail', err);
    }
  };

  const fetchBranches = async () => {
    try {
      const res = await axios.get('/api/Branches');
      setBranches(res.data || []);
    } catch (err) {
      console.error('Error fetching branches', err);
    }
  };

  const fetchAgents = async () => {
    try {
      const res = await axios.get('/api/PigmyAgents');
      setAgents(res.data || []);
    } catch (err) {
      console.error('Error fetching agents', err);
    }
  };

  const fetchSchemes = async (branchParam?: number) => {
    const activeB = branchParam !== undefined ? branchParam : selectedBranchId;
    try {
      const res = await axios.get('/api/PigmySchemes', {
        params: activeB > 0 ? { branchId: activeB } : { includeAll: true },
      });
      const list = Array.isArray(res.data) ? res.data : [];
      const filtered = activeB > 0 ? list.filter((s: any) => !s?.branchID || Number(s.branchID) === activeB) : list;
      setSchemes(filtered);
      setSelectedSchemeId((prev) => {
        if (prev !== 'ALL' && !filtered.some((s: any) => Number(s.pigmySchemeID) === Number(prev))) {
          return 'ALL';
        }
        return prev;
      });
    } catch (err) {
      console.error('Error fetching pigmy schemes', err);
    }
  };

  const fetchReportData = async () => {
    setDataLoading(true);
    setError(null);
    try {
      if (reportType === 'collection-register') {
        let url = `/api/PigmyCollections?fromDate=${fromDate}&toDate=${toDate}`;
        if (selectedBranchId > 0) url += `&branchId=${selectedBranchId}`;
        if (selectedAgentId !== 'ALL') url += `&agentId=${selectedAgentId}`;

        const res = await axios.get(url);
        hasLoadedOnceRef.current = true;
        setCollections(res.data || []);
      } else {
        const params = new URLSearchParams();
        if (asOfDate) params.set('asOfDate', asOfDate);
        if (selectedBranchId > 0) params.set('branchId', String(selectedBranchId));
        if (selectedAgentId !== 'ALL') params.set('agentId', String(selectedAgentId));
        if (selectedSchemeId !== 'ALL') params.set('schemeId', String(selectedSchemeId));
        params.set('status', accountStatusFilter);
        params.set('sortOrder', 'asc');

        const res = await axios.get(`/api/PigmyAccounts/AccountRegister?${params.toString()}`);
        const data: PigmyAccountRow[] = Array.isArray(res.data) ? res.data : [];
        data.sort((a, b) => (a.accountNo || '').localeCompare(b.accountNo || '', undefined, { numeric: true }));
        hasLoadedOnceRef.current = true;
        setAccounts(data);
      }
    } catch (err) {
      console.error('Failed to fetch pigmy report data', err);
      setError('पिग्मी अहवाल डेटा लोड करता आला नाही.');
    } finally {
      setDataLoading(false);
    }
  };

  // Filtered Collections
  const filteredCollections = useMemo(() => {
    return collections.filter((c) => {
      if (!debouncedSearch.trim()) return true;
      const term = debouncedSearch.toLowerCase().trim();
      return (
        (c.receiptNo && c.receiptNo.toLowerCase().includes(term)) ||
        (c.pigmyAccountNo && c.pigmyAccountNo.toLowerCase().includes(term)) ||
        (c.legacyAccountNumber && c.legacyAccountNumber.toLowerCase().includes(term)) ||
        (c.cifNo && c.cifNo.toLowerCase().includes(term)) ||
        (c.legacyCustomerNo && c.legacyCustomerNo.toLowerCase().includes(term)) ||
        ((c.customerName || c.memberName) && (c.customerName || c.memberName)!.toLowerCase().includes(term)) ||
        (c.agentName && c.agentName.toLowerCase().includes(term))
      );
    });
  }, [collections, debouncedSearch]);

  const totalRegisterCollection = useMemo(
    () => filteredCollections.reduce((sum, c) => sum + Number(c.collectionAmount || 0), 0),
    [filteredCollections]
  );

  // Day-wise summary
  const dayWiseCollections = useMemo(() => {
    const map = new Map<
      string,
      {
        dateKey: string;
        totalCount: number;
        remittedCount: number;
        remittedAmount: number;
        pendingCount: number;
        pendingAmount: number;
        totalAmount: number;
        depositMap: Map<
          string,
          {
            depositDateKey: string;
            amount: number;
            count: number;
            modes: Set<string>;
            voucherNos: Set<string>;
          }
        >;
      }
    >();
    filteredCollections.forEach((c) => {
      const dateKey = c.collectionDate ? String(c.collectionDate).split('T')[0] : 'UNKNOWN';
      const existing = map.get(dateKey) || {
        dateKey,
        totalCount: 0,
        remittedCount: 0,
        remittedAmount: 0,
        pendingCount: 0,
        pendingAmount: 0,
        totalAmount: 0,
        depositMap: new Map(),
      };
      const amt = Number(c.collectionAmount || 0);
      existing.totalCount += 1;
      existing.totalAmount += amt;
      if (c.isVoucherGenerated) {
        existing.remittedCount += 1;
        existing.remittedAmount += amt;
        const rawDep = c.depositDate || c.voucherDate;
        const depKey = rawDep ? String(rawDep).split('T')[0] : 'NO_DATE';
        const depEntry = existing.depositMap.get(depKey) || {
          depositDateKey: depKey,
          amount: 0,
          count: 0,
          modes: new Set<string>(),
          voucherNos: new Set<string>(),
        };
        depEntry.amount += amt;
        depEntry.count += 1;
        const effMode = formatRemittanceModeLabel(c.remittancePaymentMode || c.paymentMode);
        if (effMode) depEntry.modes.add(effMode);
        if (c.voucherNo) depEntry.voucherNos.add(c.voucherNo);
        existing.depositMap.set(depKey, depEntry);
      } else {
        existing.pendingCount += 1;
        existing.pendingAmount += amt;
      }
      map.set(dateKey, existing);
    });
    return Array.from(map.values())
      .map((item) => ({
        dateKey: item.dateKey,
        totalCount: item.totalCount,
        remittedCount: item.remittedCount,
        remittedAmount: item.remittedAmount,
        pendingCount: item.pendingCount,
        pendingAmount: item.pendingAmount,
        totalAmount: item.totalAmount,
        depositBreakdown: Array.from(item.depositMap.values())
          .map((d) => ({
            depositDateKey: d.depositDateKey,
            amount: d.amount,
            count: d.count,
            modes: Array.from(d.modes),
            voucherNos: Array.from(d.voucherNos),
          }))
          .sort((a, b) => a.depositDateKey.localeCompare(b.depositDateKey)),
      }))
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  }, [filteredCollections]);

  const depositDateWiseSummary = useMemo(() => {
    const depMap = new Map<
      string,
      {
        depositDateKey: string;
        totalAmount: number;
        receiptCount: number;
        modes: Set<string>;
        voucherNos: Set<string>;
        collectionDates: Set<string>;
      }
    >();
    filteredCollections.forEach((c) => {
      if (!c.isVoucherGenerated) return;
      const rawDep = c.depositDate || c.voucherDate;
      const depKey = rawDep ? String(rawDep).split('T')[0] : 'NO_DATE';
      const existing = depMap.get(depKey) || {
        depositDateKey: depKey,
        totalAmount: 0,
        receiptCount: 0,
        modes: new Set<string>(),
        voucherNos: new Set<string>(),
        collectionDates: new Set<string>(),
      };
      existing.totalAmount += Number(c.collectionAmount || 0);
      existing.receiptCount += 1;
      existing.modes.add(formatRemittanceModeLabel(c.remittancePaymentMode || c.paymentMode));
      if (c.voucherNo) existing.voucherNos.add(c.voucherNo);
      if (c.collectionDate) existing.collectionDates.add(String(c.collectionDate).split('T')[0]);
      depMap.set(depKey, existing);
    });
    return Array.from(depMap.values())
      .map((d) => ({
        depositDateKey: d.depositDateKey,
        totalAmount: d.totalAmount,
        receiptCount: d.receiptCount,
        modes: Array.from(d.modes),
        voucherNos: Array.from(d.voucherNos),
        collectionDates: Array.from(d.collectionDates).sort(),
      }))
      .sort((a, b) => a.depositDateKey.localeCompare(b.depositDateKey));
  }, [filteredCollections]);

  const depositDateWiseTotals = useMemo(
    () =>
      depositDateWiseSummary.reduce(
        (acc, d) => ({
          receiptCount: acc.receiptCount + d.receiptCount,
          totalAmount: acc.totalAmount + d.totalAmount,
        }),
        { receiptCount: 0, totalAmount: 0 }
      ),
    [depositDateWiseSummary]
  );

  const dayWiseTotals = useMemo(
    () =>
      dayWiseCollections.reduce(
        (acc, d) => ({
          totalCount: acc.totalCount + d.totalCount,
          remittedCount: acc.remittedCount + d.remittedCount,
          remittedAmount: acc.remittedAmount + d.remittedAmount,
          pendingCount: acc.pendingCount + d.pendingCount,
          pendingAmount: acc.pendingAmount + d.pendingAmount,
          totalAmount: acc.totalAmount + d.totalAmount,
        }),
        { totalCount: 0, remittedCount: 0, remittedAmount: 0, pendingCount: 0, pendingAmount: 0, totalAmount: 0 }
      ),
    [dayWiseCollections]
  );

  // Filtered Accounts
  const filteredAccounts = useMemo(() => {
    return accounts.filter((a) => {
      if (!debouncedSearch.trim()) return true;
      const term = debouncedSearch.toLowerCase().trim();
      const name = getCustomerFullName(a).toLowerCase();
      const acc = (a.accountNo || '').toLowerCase();
      const oldAcc = (a.oldAccountNo || a.legacyAccountNumber || '').toLowerCase();
      const cif = (a.customer?.cifNo || a.cifNo || '').toLowerCase();
      const agent = (a.pigmyAgent?.agentName || '').toLowerCase();
      const scheme = (a.schemeName || a.pigmyScheme?.schemeName || '').toLowerCase();
      return name.includes(term) || acc.includes(term) || oldAcc.includes(term) || cif.includes(term) || agent.includes(term) || scheme.includes(term);
    });
  }, [accounts, debouncedSearch]);

  const totalAccountsBalance = useMemo(
    () => filteredAccounts.reduce((sum, a) => sum + Number(a.asOfBalance ?? a.totalDepositedAmount ?? 0), 0),
    [filteredAccounts]
  );

  const branchNameLabel =
    selectedBranchId === 0
      ? 'सर्व शाखा'
      : branches.find((b) => Number(b.branchID) === Number(selectedBranchId))?.branchName || 'मुख्य शाखा';

  const agentLabel =
    selectedAgentId === 'ALL'
      ? 'सर्व एजंट'
      : agents.find((a) => Number(a.pigmyAgentID) === Number(selectedAgentId))?.agentName || 'एजंट';

  const statusLabel =
    accountStatusFilter === 'Active' ? 'सक्रिय खाती' : accountStatusFilter === 'Closed' ? 'बंद खाती' : 'सर्व खाती';

  const generatePdf = async () => {
    setPdfLoading(true);
    setError(null);
    try {
      let blob: Blob;
      if (reportType === 'collection-register') {
        if (collectionViewMode === 'summary') {
          const payload = buildPigmyDayWiseSummaryPdfRequest({
            sansthaDetail,
            branchName: branchNameLabel,
            agentLabel,
            fromDate,
            toDate,
            dayWiseCollections,
            dayWiseTotals,
            depositDateWiseSummary,
            depositDateWiseTotals,
            paperPreset,
          });
          blob = await postQuestPdfBlob('/api/ReportPdf/PigmyDayWiseSummary', payload, user?.token);
        } else {
          const payload = buildPigmyCollectionDetailsTabularRequest({
            sansthaDetail,
            branchName: branchNameLabel,
            agentLabel,
            fromDate,
            toDate,
            rows: filteredCollections,
            paperPreset,
          });
          blob = await postQuestPdfBlob('/api/ReportPdf/TabularReport', payload, user?.token);
        }
      } else {
        const payload = buildPigmyAccountRegisterTabularRequest({
          sansthaDetail,
          branchName: branchNameLabel,
          agentLabel,
          statusLabel,
          asOfDate,
          rows: filteredAccounts.map((a) => ({
            accountNo: a.accountNo,
            oldAccountNo: a.oldAccountNo,
            legacyAccountNumber: a.legacyAccountNumber,
            customerName: getCustomerFullName(a),
            agentName: a.pigmyAgent?.agentName || '-',
            schemeName: a.schemeName || a.pigmyScheme?.schemeName || '',
            openingDate: a.openingDate,
            balance: Number(a.asOfBalance ?? a.totalDepositedAmount ?? 0),
            status: a.status,
          })),
          paperPreset,
        });
        blob = await postQuestPdfBlob('/api/ReportPdf/TabularReport', payload, user?.token);
      }

      const nextUrl = URL.createObjectURL(blob);
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
      pdfUrlRef.current = nextUrl;
      setPdfUrl(nextUrl);
    } catch (err: any) {
      setError(err?.message || 'QuestPDF पिग्मी अहवाल तयार करताना त्रुटी आली.');
    } finally {
      setPdfLoading(false);
    }
  };

  useEffect(() => {
    if (!hasLoadedOnceRef.current || dataLoading) return;
    generatePdf();
  }, [
    filteredCollections,
    filteredAccounts,
    dayWiseCollections,
    depositDateWiseSummary,
    reportType,
    collectionViewMode,
    paperPreset,
    sansthaDetail,
    branchNameLabel,
    agentLabel,
    statusLabel,
    fromDate,
    toDate,
    asOfDate,
    dataLoading,
  ]);

  const handleOpenKhatavani = () => {
    window.history.pushState({}, '', '?tab=pigmy-khatavani-report');
    window.dispatchEvent(new Event('popstate'));
  };

  const handleReportTypeChange = (next: string) => {
    if (next === 'khatavani') {
      handleOpenKhatavani();
      return;
    }
    setReportType(next);
    setScreenMode('pdf');
    setPaperPreset(next === 'collection-register' && collectionViewMode === 'details' ? 'a4-landscape' : 'a4-portrait');
  };

  const handleCollectionViewChange = (next: 'details' | 'summary') => {
    setCollectionViewMode(next);
    setScreenMode('pdf');
    setPaperPreset(next === 'details' ? 'a4-landscape' : 'a4-portrait');
  };

  const handleExportExcel = () => {
    if (reportType === 'collection-register') {
      if (collectionViewMode === 'summary') {
        if (dayWiseCollections.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा नाही.');
        const summaryRows = dayWiseCollections.map((d, i) => {
          const depositDatesText =
            d.depositBreakdown.length === 0
              ? 'प्रलंबित (Pending)'
              : d.depositBreakdown.length === 1
                ? d.depositBreakdown[0].depositDateKey === 'NO_DATE'
                  ? '-'
                  : formatDisplayDate(d.depositBreakdown[0].depositDateKey)
                : d.depositBreakdown
                    .map((b) => `${b.depositDateKey === 'NO_DATE' ? '-' : formatDisplayDate(b.depositDateKey)} (₹${b.amount})`)
                    .join(', ');
          const modesText = Array.from(new Set(d.depositBreakdown.flatMap((b) => b.modes))).join(', ') || '-';
          const vouchersText = Array.from(new Set(d.depositBreakdown.flatMap((b) => b.voucherNos))).join(', ') || '-';
          return {
            'अ.क्र.': i + 1,
            'वसुली दिनांक': d.dateKey === 'UNKNOWN' ? '-' : formatDisplayDate(d.dateKey),
            'एकूण पावत्या': d.totalCount,
            'भरणा दिनांक (बँक / संस्था)': depositDatesText,
            'भरणा पद्धत': modesText,
            'व्हाउचर क्र.': vouchersText,
            'भरणा पावत्या': d.remittedCount,
            'भरणा रक्कम (Remitted ₹)': d.remittedAmount,
            'एजंटकडे बाकी पावत्या': d.pendingCount,
            'एजंटकडे बाकी रक्कम (Pending ₹)': d.pendingAmount,
            'एकूण दिवसवार जमा (₹)': d.totalAmount,
          };
        });
        summaryRows.push({
          'अ.क्र.': '' as any,
          'वसुली दिनांक': `एकूण बेरीज (${dayWiseCollections.length} दिवस):`,
          'एकूण पावत्या': dayWiseTotals.totalCount,
          'भरणा दिनांक (बँक / संस्था)': '',
          'भरणा पद्धत': '',
          'व्हाउचर क्र.': '',
          'भरणा पावत्या': dayWiseTotals.remittedCount,
          'भरणा रक्कम (Remitted ₹)': dayWiseTotals.remittedAmount,
          'एजंटकडे बाकी पावत्या': dayWiseTotals.pendingCount,
          'एजंटकडे बाकी रक्कम (Pending ₹)': dayWiseTotals.pendingAmount,
          'एकूण दिवसवार जमा (₹)': dayWiseTotals.totalAmount,
        });
        const ws = XLSX.utils.json_to_sheet(summaryRows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Day-wise Summary');

        if (depositDateWiseSummary.length > 0) {
          const depRows = depositDateWiseSummary.map((dep, i) => ({
            'अ.क्र.': i + 1,
            'भरणा दिनांक (बँक / संस्था)': dep.depositDateKey === 'NO_DATE' ? '-' : formatDisplayDate(dep.depositDateKey),
            'समाविष्ट वसुली दि.': dep.collectionDates.map((cd) => formatDisplayDate(cd)).join(', '),
            'भरणा पद्धत': dep.modes.join(', ') || '-',
            'व्हाउचर क्र.': dep.voucherNos.join(', ') || '-',
            'एकूण पावत्या': dep.receiptCount,
            'बँक / संस्थेत भरणा रक्कम (₹)': dep.totalAmount,
          }));
          depRows.push({
            'अ.क्र.': '' as any,
            'भरणा दिनांक (बँक / संस्था)': `एकूण भरणा (${depositDateWiseSummary.length} दिवस):`,
            'समाविष्ट वसुली दि.': '',
            'भरणा पद्धत': '',
            'व्हाउचर क्र.': '',
            'एकूण पावत्या': depositDateWiseTotals.receiptCount,
            'बँक / संस्थेत भरणा रक्कम (₹)': depositDateWiseTotals.totalAmount,
          });
          const wsDep = XLSX.utils.json_to_sheet(depRows);
          XLSX.utils.book_append_sheet(wb, wsDep, 'Deposit-wise Summary');
        }

        XLSX.writeFile(wb, `Pigmy_Collection_DayWise_${fromDate}_to_${toDate}.xlsx`);
        return;
      }

      if (filteredCollections.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा नाही.');
      const excelRows = filteredCollections.map((c, i) => ({
        'अ.क्र.': i + 1,
        'पावती क्र.': c.receiptNo,
        'वसुली दिनांक': formatDisplayDate(c.collectionDate),
        'शाखेत भरणा दिनांक': c.depositDate ? formatDisplayDate(c.depositDate) : 'प्रलंबित (Pending)',
        'व्हाउचर क्र.': c.voucherNo || '-',
        'खाते क्र.': c.legacyAccountNumber ? `${c.pigmyAccountNo || '-'} (जुना: ${c.legacyAccountNumber})` : c.pigmyAccountNo || '-',
        'खातेदाराचे नाव': `${c.legacyCustomerNo ? `[जुना CIF: ${c.legacyCustomerNo}] ` : c.cifNo ? `[${c.cifNo}] ` : ''}${c.customerName || c.memberName || '-'}`,
        'पिग्मी एजंट': c.agentName || '-',
        'आरंभी शिल्लक (₹)': c.openingBalance || 0,
        'जमा रक्कम (₹)': c.collectionAmount || 0,
        'अखेर शिल्लक (₹)': c.closingBalance || 0,
        'माध्यम': c.collectionSource || 'App',
      }));
      excelRows.push({
        'अ.क्र.': '' as any,
        'पावती क्र.': '',
        'वसुली दिनांक': '',
        'शाखेत भरणा दिनांक': '',
        'व्हाउचर क्र.': '',
        'खाते क्र.': '',
        'खातेदाराचे नाव': 'एकूण जमा बेरीज:',
        'पिग्मी एजंट': '',
        'आरंभी शिल्लक (₹)': 0,
        'जमा रक्कम (₹)': totalRegisterCollection,
        'अखेर शिल्लक (₹)': 0,
        'माध्यम': '',
      });
      const ws = XLSX.utils.json_to_sheet(excelRows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Daily Collection');
      XLSX.writeFile(wb, `Pigmy_Collection_${fromDate}_to_${toDate}.xlsx`);
    } else {
      if (filteredAccounts.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा नाही.');
      const balanceColHeader = `शिल्लक (दि. ${formatDisplayDate(asOfDate)} अखेर ₹)`;
      const excelRows = filteredAccounts.map((a, i) => ({
        'अ.क्र.': i + 1,
        'खाते क्र.': a.accountNo,
        'जुना खाते क्र.': a.oldAccountNo || a.legacyAccountNumber || '-',
        'खातेदार CIF': a.customer?.cifNo || a.cifNo || '-',
        'खातेदाराचे नाव': getCustomerFullName(a),
        'पिग्मी योजना': a.schemeName || a.pigmyScheme?.schemeName || '-',
        'एजंट नाव': a.pigmyAgent?.agentName || '-',
        'उघडल्याचा दिनांक': formatDisplayDate(a.openingDate),
        'अंतिम व्यवहार दिनांक': a.lastTransactionDate ? formatDisplayDate(a.lastTransactionDate) : '-',
        [balanceColHeader]: a.asOfBalance ?? a.totalDepositedAmount ?? 0,
        'स्थिती': a.status,
      }));
      excelRows.push({
        'अ.क्र.': '' as any,
        'खाते क्र.': '',
        'जुना खाते क्र.': '',
        'खातेदार CIF': '',
        'खातेदाराचे नाव': `एकूण ठेव शिल्लक बेरीज (दि. ${formatDisplayDate(asOfDate)} अखेर):`,
        'पिग्मी योजना': '',
        'एजंट नाव': '',
        'उघडल्याचा दिनांक': '',
        'अंतिम व्यवहार दिनांक': '',
        [balanceColHeader]: totalAccountsBalance,
        'स्थिती': '',
      });
      const ws = XLSX.utils.json_to_sheet(excelRows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Pigmy Accounts');
      XLSX.writeFile(wb, `Pigmy_Accounts_AsOf_${asOfDate || todayStr}.xlsx`);
    }
  };

  const handleClose = () => {
    if (isStandalone) {
      window.close();
      setTimeout(() => {
        if (!window.closed) onClose?.();
      }, 150);
      return;
    }
    onClose?.();
  };

  const hasData =
    reportType === 'collection-register' ? filteredCollections.length > 0 : filteredAccounts.length > 0;

  const toolbarControls = (
    <>
      <select
        value={reportType}
        onChange={(e) => handleReportTypeChange(e.target.value)}
        className="h-6 max-w-[155px] border border-white/40 rounded px-1 text-[11px] font-bold bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="collection-register">१. दैनंदिन जमा नोंदवही</option>
        <option value="account-register">२. पिग्मी खाती नोंदवही</option>
        <option value="khatavani">३. पिग्मी खतावणी</option>
      </select>

      <select
        value={selectedBranchId}
        disabled={!isHOUser}
        onChange={(e) => setSelectedBranchId(Number(e.target.value))}
        className="h-6 max-w-[120px] border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 disabled:bg-slate-200 focus:outline-none shrink-0"
      >
        {isHOUser && <option value={0}>सर्व शाखा</option>}
        {(isHOUser || !lockedBranchId ? branches : branches.filter((b) => Number(b.branchID) === Number(lockedBranchId))).map((b) => (
          <option key={b.branchID} value={b.branchID}>
            {b.branchName}
          </option>
        ))}
      </select>

      <select
        value={selectedAgentId}
        onChange={(e) => setSelectedAgentId(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
        className="h-6 max-w-[125px] border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="ALL">सर्व एजंट</option>
        {agents
          .filter((a) => selectedBranchId === 0 || a.branchID === selectedBranchId)
          .map((a) => (
            <option key={a.pigmyAgentID} value={a.pigmyAgentID}>
              {a.agentName}
            </option>
          ))}
      </select>

      {reportType === 'collection-register' ? (
        <>
          <div className="flex items-center gap-1 h-6 bg-white rounded px-1.5 border border-white/40 shrink-0">
            <span className="text-[10px] font-bold text-slate-500">पासून:</span>
            <CbsDateInput
              maxToday
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-5 border-0 px-0.5 text-[11px] font-mono bg-transparent text-slate-900 focus:outline-none w-[84px]"
            />
          </div>
          <div className="flex items-center gap-1 h-6 bg-white rounded px-1.5 border border-white/40 shrink-0">
            <span className="text-[10px] font-bold text-slate-500">पर्यंत:</span>
            <CbsDateInput
              maxToday
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="h-5 border-0 px-0.5 text-[11px] font-mono bg-transparent text-slate-900 focus:outline-none w-[84px]"
            />
          </div>
          <select
            value={collectionViewMode}
            onChange={(e) => handleCollectionViewChange(e.target.value as 'details' | 'summary')}
            className="h-6 border border-white/40 rounded px-1 text-[11px] font-bold bg-white text-slate-900 focus:outline-none shrink-0"
          >
            <option value="details">तपशील</option>
            <option value="summary">दिवसवार बेरीज</option>
          </select>
        </>
      ) : (
        <>
          <div className="flex items-center gap-1 h-6 bg-white rounded px-1.5 border border-white/40 shrink-0">
            <span className="text-[10px] font-bold text-slate-500">दि.अखेर:</span>
            <CbsDateInput
              maxToday
              value={asOfDate}
              onChange={(e) => {
                if (e.target.value) setAsOfDate(e.target.value);
              }}
              className="h-5 border-0 px-0.5 text-[11px] font-mono bg-transparent text-slate-900 focus:outline-none w-[84px]"
            />
          </div>
          {schemes.length > 0 && (
            <select
              value={selectedSchemeId}
              onChange={(e) => setSelectedSchemeId(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
              className="h-6 max-w-[125px] border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
            >
              <option value="ALL">सर्व योजना</option>
              {schemes.map((s) => (
                <option key={s.pigmySchemeID} value={s.pigmySchemeID}>
                  {s.schemeName}
                </option>
              ))}
            </select>
          )}
          <select
            value={accountStatusFilter}
            onChange={(e) => setAccountStatusFilter(e.target.value as 'Active' | 'All' | 'Closed')}
            className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
          >
            <option value="Active">सक्रिय</option>
            <option value="All">सर्व</option>
            <option value="Closed">बंद</option>
          </select>
        </>
      )}

      <input
        type="text"
        value={searchTerm}
        onChange={(e) => setSearchTerm(e.target.value)}
        placeholder="नाव / खाते क्र. / पावती..."
        className="h-6 w-28 sm:w-32 border border-white/40 rounded px-1.5 text-[11px] bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none shrink-0"
      />

      <select
        value={paperPreset}
        onChange={(e) => setPaperPreset(e.target.value as CbsPaperPreset)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="a4-portrait">A4 पोर्ट्रेट</option>
        <option value="a4-landscape">A4 लँडस्केप</option>
        <option value="legal-portrait">Legal पोर्ट्रेट</option>
        <option value="legal-landscape">Legal लँडस्केप</option>
      </select>
    </>
  );

  const extraRightControls = (
    <>
      {reportType === 'collection-register' && collectionViewMode === 'summary' && (
        <button
          type="button"
          onClick={() => setScreenMode(screenMode === 'pdf' ? 'interactive' : 'pdf')}
          className="h-6 px-2 rounded bg-white/20 hover:bg-white/30 text-white border border-white/35 text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
          title="दिवसवार ड्रिल-डाऊन यादी पहा"
        >
          {screenMode === 'pdf' ? <Table2 size={12} /> : <FileText size={12} />}
          <span className="hidden xl:inline">{screenMode === 'pdf' ? 'इंटरअ‍ॅक्टिव्ह' : 'PDF पहा'}</span>
        </button>
      )}
      <button
        type="button"
        onClick={handleOpenKhatavani}
        className="h-6 px-2 rounded bg-white/20 hover:bg-white/30 text-white border border-white/35 text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
        title="पिग्मी खतावणी उघडा"
      >
        <BookOpen size={12} />
        <span className="hidden xl:inline">खतावणी</span>
      </button>
    </>
  );

  if (screenMode === 'interactive' && reportType === 'collection-register' && collectionViewMode === 'summary') {
    return (
      <div className={`flex flex-col ${isStandalone ? 'h-screen' : 'h-[calc(100vh-56px)]'} w-full overflow-hidden bg-slate-100`}>
        <div
          style={{ background: 'var(--cbs-brand-gradient)' }}
          className="flex flex-nowrap items-center gap-1.5 px-2.5 py-1 text-white shadow-md shrink-0 z-10 overflow-x-auto whitespace-nowrap"
        >
          <div className="font-bold text-xs tracking-tight shrink-0 mr-1">पिग्मी अहवाल</div>
          {toolbarControls}
          <button
            type="button"
            onClick={fetchReportData}
            disabled={dataLoading}
            className="h-6 px-3 rounded bg-white hover:bg-amber-50 text-[11px] font-bold shadow cursor-pointer shrink-0"
            style={{ color: 'var(--color-primary)' }}
          >
            पहा
          </button>
          <div className="flex-1 min-w-[4px]" />
          {extraRightControls}
          <button
            type="button"
            onClick={handleExportExcel}
            className="h-6 px-2 rounded bg-emerald-600/90 hover:bg-emerald-600 text-white border border-white/30 text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
          >
            <FileSpreadsheet size={13} />
            <span className="hidden xl:inline">एक्सेल</span>
          </button>
          <button
            type="button"
            onClick={handleClose}
            className="w-6 h-6 rounded bg-white/20 hover:bg-white/30 text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <X size={14} />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-3 sm:p-4">
          <div className="max-w-5xl mx-auto bg-white border border-slate-300 rounded shadow-xs overflow-hidden">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-900 border-b border-slate-300 font-bold whitespace-nowrap">
                  <th className="py-1.5 px-2 border-r border-slate-200 text-center w-9">#</th>
                  <th className="py-1.5 px-2 border-r border-slate-200 text-center">वसुली दिनांक</th>
                  <th className="py-1.5 px-2 border-r border-slate-200 text-center">पावत्या</th>
                  <th className="py-1.5 px-2 border-r border-slate-200 text-center">भरणा दिनांक</th>
                  <th className="py-1.5 px-2 border-r border-slate-200 text-right">भरणा रक्कम (₹)</th>
                  <th className="py-1.5 px-2 border-r border-slate-200 text-right">एजंटकडे बाकी (₹)</th>
                  <th className="py-1.5 px-2 border-r border-slate-200 text-right">एकूण जमा (₹)</th>
                  <th className="py-1.5 px-2 text-center">तपशील</th>
                </tr>
              </thead>
              <tbody>
                {dayWiseCollections.map((d, idx) => (
                  <tr key={d.dateKey} className="border-b border-slate-200 hover:bg-amber-50/50 text-[11.5px] whitespace-nowrap">
                    <td className="py-1 px-2 border-r border-slate-200 text-center font-mono">{idx + 1}</td>
                    <td className="py-1 px-2 border-r border-slate-200 text-center font-mono font-bold">
                      {d.dateKey === 'UNKNOWN' ? '-' : formatDisplayDate(d.dateKey)}
                    </td>
                    <td className="py-1 px-2 border-r border-slate-200 text-center font-mono">{d.totalCount}</td>
                    <td className="py-1 px-2 border-r border-slate-200 text-center font-mono text-[11px]">
                      {d.depositBreakdown.length === 0
                        ? 'प्रलंबित'
                        : d.depositBreakdown.map((b) => `${b.depositDateKey === 'NO_DATE' ? '-' : formatDisplayDate(b.depositDateKey)}`).join(', ')}
                    </td>
                    <td className="py-1 px-2 border-r border-slate-200 text-right font-mono text-emerald-700 font-semibold">
                      ₹ {fmtPigmyAmt(d.remittedAmount)} ({d.remittedCount})
                    </td>
                    <td className="py-1 px-2 border-r border-slate-200 text-right font-mono text-amber-800 font-semibold">
                      ₹ {fmtPigmyAmt(d.pendingAmount)} ({d.pendingCount})
                    </td>
                    <td className="py-1 px-2 border-r border-slate-200 text-right font-mono font-bold text-slate-900">
                      ₹ {fmtPigmyAmt(d.totalAmount)}
                    </td>
                    <td className="py-1 px-2 text-center">
                      {d.dateKey !== 'UNKNOWN' && (
                        <button
                          type="button"
                          onClick={() => {
                            setFromDate(d.dateKey);
                            setToDate(d.dateKey);
                            handleCollectionViewChange('details');
                          }}
                          className="px-2 py-0.5 text-[10.5px] font-bold bg-primary/10 hover:bg-primary/20 text-primary border border-primary/30 rounded cursor-pointer"
                        >
                          तपशील पहा
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {dayWiseCollections.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500 font-semibold">
                      निवडलेल्या कालावधीत कोणतीही पिग्मी जमा नोंद आढळली नाही.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <CbsQuestPdfReportViewer
      title="पिग्मी अहवाल"
      pdfUrl={pdfUrl}
      filename={`Pigmy_${reportType}_${collectionViewMode}_${reportType === 'collection-register' ? toDate : asOfDate}.pdf`}
      loading={dataLoading || pdfLoading}
      loadingText="पिग्मी सिंगल-लाइन QuestPDF तयार होत आहे..."
      error={error}
      onView={fetchReportData}
      onExportExcel={handleExportExcel}
      hasData={hasData}
      onClose={onClose}
      toolbarControls={toolbarControls}
      extraRightControls={extraRightControls}
    />
  );
}
