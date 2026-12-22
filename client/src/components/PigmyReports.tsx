import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import { formatLocalYmd } from '../utils/businessDateUtils';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import { 
  Printer, 
  FileSpreadsheet, 
  Search, 
  RefreshCw, 
  PiggyBank, 
  Building2,
  Calendar,
  Layers
} from 'lucide-react';
import CbsDateInput from './common/CbsDateInput';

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
    mobileNo?: string 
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

const formatRemittanceModeLabel = (mode?: string | null): string => {
  const m = String(mode || '').trim().toUpperCase();
  if (!m || m === 'CASH') return 'रोख';
  if (m === 'BANK' || m === 'NEFT' || m === 'RTGS' || m === 'IMPS' || m === 'UPI' || m === 'CHEQUE' || m === 'TRANSFER') {
    return m === 'BANK' ? 'बँक' : `बँक (${m})`;
  }
  return m;
};

const fmtCurrency = (n: number | null | undefined) => {
  return (n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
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

export default function PigmyReports() {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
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

  const [reportType, setReportType] = useState<string>(parseReportType);

  const [branches, setBranches] = useState<Branch[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [schemes, setSchemes] = useState<PigmySchemeOption[]>([]);
  const [accounts, setAccounts] = useState<PigmyAccountRow[]>([]);
  const [collections, setCollections] = useState<CollectionRow[]>([]);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const reportRef = useRef<HTMLDivElement>(null);

  // Filters
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId = typeof effectiveBranch === 'number' && effectiveBranch > 0 ? effectiveBranch : (isHOUser ? 0 : (user?.branchID || 1));

  const todayStr = formatLocalYmd();
  const defaultBusinessDate = user?.businessDate ? user.businessDate.split('T')[0] : todayStr;
  const [selectedBranchId, setSelectedBranchId] = useState<number>(initialBranchId);
  const [selectedAgentId, setSelectedAgentId] = useState<number | 'ALL'>('ALL');
  const [selectedSchemeId, setSelectedSchemeId] = useState<number | 'ALL'>('ALL');
  const [accountStatusFilter, setAccountStatusFilter] = useState<'Active' | 'All' | 'Closed'>('Active');
  const [asOfDate, setAsOfDate] = useState<string>(defaultBusinessDate);
  const [fromDate, setFromDate] = useState<string>(defaultBusinessDate);
  const [toDate, setToDate] = useState<string>(defaultBusinessDate);
  const [selectedAccountId, setSelectedAccountId] = useState<number | ''>('');
  const [collectionViewMode, setCollectionViewMode] = useState<'details' | 'summary'>('details');

  useEffect(() => {
    fetchSansthaDetail();
    fetchBranches();
    fetchAgents();

    const handlePopState = () => {
      setReportType(parseReportType());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    fetchSchemes(selectedBranchId);
  }, [selectedBranchId]);

  useEffect(() => {
    fetchReportData();
  }, [reportType, selectedBranchId, selectedAgentId, selectedSchemeId, accountStatusFilter, asOfDate, fromDate, toDate, selectedAccountId]);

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
        params: activeB > 0 ? { branchId: activeB } : { includeAll: true }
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
    setLoading(true);
    try {
      if (reportType === 'collection-register') {
        let url = `/api/PigmyCollections?fromDate=${fromDate}&toDate=${toDate}`;
        if (selectedBranchId > 0) url += `&branchId=${selectedBranchId}`;
        if (selectedAgentId !== 'ALL') url += `&agentId=${selectedAgentId}`;
        
        const res = await axios.get(url);
        setCollections(res.data || []);
      } else if (reportType === 'account-register' || reportType === 'register' || reportType === 'accounts') {
        const params = new URLSearchParams();
        if (asOfDate) params.set('asOfDate', asOfDate);
        if (selectedBranchId > 0) params.set('branchId', String(selectedBranchId));
        if (selectedAgentId !== 'ALL') params.set('agentId', String(selectedAgentId));
        if (selectedSchemeId !== 'ALL') params.set('schemeId', String(selectedSchemeId));
        params.set('status', accountStatusFilter);
        params.set('sortOrder', 'asc');

        const res = await axios.get(`/api/PigmyAccounts/AccountRegister?${params.toString()}`);
        let data: PigmyAccountRow[] = Array.isArray(res.data) ? res.data : [];

        // नोंदवहीसाठी खाती नैसर्गिक चढत्या क्रमाने (Ascending Order: 1, 2, 3...) सॉर्ट करणे
        data.sort((a, b) => (a.accountNo || '').localeCompare(b.accountNo || '', undefined, { numeric: true }));

        setAccounts(data);
      }
    } catch (err) {
      console.error('Failed to fetch pigmy report data', err);
    } finally {
      setLoading(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  // Filter collections
  const filteredCollections = collections.filter((c) => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase().trim();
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

  const totalRegisterCollection = filteredCollections.reduce((sum, c) => sum + (c.collectionAmount || 0), 0);

  // Day-wise aggregated summary for Daily Collection Register (including Agent Bank/Sanstha Deposit Date & Amount)
  const dayWiseCollections = (() => {
    const map = new Map<string, {
      dateKey: string;
      totalCount: number;
      remittedCount: number;
      remittedAmount: number;
      pendingCount: number;
      pendingAmount: number;
      totalAmount: number;
      depositMap: Map<string, {
        depositDateKey: string;
        amount: number;
        count: number;
        modes: Set<string>;
        voucherNos: Set<string>;
      }>;
    }>();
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
  })();

  // Deposit Date-wise consolidated summary (matches actual Bank Passbook / Sanstha Cash Book deposits)
  const depositDateWiseSummary = (() => {
    const depMap = new Map<string, {
      depositDateKey: string;
      totalAmount: number;
      receiptCount: number;
      modes: Set<string>;
      voucherNos: Set<string>;
      collectionDates: Set<string>;
    }>();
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
  })();

  const depositDateWiseTotals = depositDateWiseSummary.reduce(
    (acc, d) => ({
      receiptCount: acc.receiptCount + d.receiptCount,
      totalAmount: acc.totalAmount + d.totalAmount,
    }),
    { receiptCount: 0, totalAmount: 0 }
  );

  const dayWiseTotals = dayWiseCollections.reduce(
    (acc, d) => ({
      totalCount: acc.totalCount + d.totalCount,
      remittedCount: acc.remittedCount + d.remittedCount,
      remittedAmount: acc.remittedAmount + d.remittedAmount,
      pendingCount: acc.pendingCount + d.pendingCount,
      pendingAmount: acc.pendingAmount + d.pendingAmount,
      totalAmount: acc.totalAmount + d.totalAmount,
    }),
    { totalCount: 0, remittedCount: 0, remittedAmount: 0, pendingCount: 0, pendingAmount: 0, totalAmount: 0 }
  );

  // Filter accounts
  const filteredAccounts = accounts.filter((a) => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase().trim();
    const name = getCustomerFullName(a).toLowerCase();
    const acc = (a.accountNo || '').toLowerCase();
    const oldAcc = (a.oldAccountNo || a.legacyAccountNumber || '').toLowerCase();
    const cif = (a.customer?.cifNo || a.cifNo || '').toLowerCase();
    const agent = (a.pigmyAgent?.agentName || '').toLowerCase();
    const scheme = (a.schemeName || a.pigmyScheme?.schemeName || '').toLowerCase();
    return name.includes(term) || acc.includes(term) || oldAcc.includes(term) || cif.includes(term) || agent.includes(term) || scheme.includes(term);
  });

  const totalAccountsBalance = filteredAccounts.reduce((sum, a) => sum + (a.asOfBalance ?? a.totalDepositedAmount ?? 0), 0);

  const getReportTitle = () => {
    switch (reportType) {
      case 'collection-register':
        return collectionViewMode === 'summary'
          ? 'पिग्मी दैनंदिन जमा नोंदवही — दिवसवार बेरीज (Day-wise Summary)'
          : 'पिग्मी दैनंदिन जमा नोंदवही (Daily Collection Register)';
      case 'account-register':
      case 'register':
      case 'accounts': return 'पिग्मी खाती नोंदवही (Pigmy Account Register)';
      case 'settlement': return 'एजंट दैनंदिन रोख ताळमेळ अहवाल (Daily Settlement)';
      case 'commission': return 'एजंट कमिशन विवरणपत्रक (Commission Statement)';
      default: return 'पिग्मी अहवाल (Pigmy Report)';
    }
  };

  const handleExportExcel = () => {
    if (reportType === 'collection-register') {
      if (collectionViewMode === 'summary') {
        if (dayWiseCollections.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा नाही.');
        const summaryRows = dayWiseCollections.map((d, i) => {
          const depositDatesText = d.depositBreakdown.length === 0
            ? 'प्रलंबित (Pending)'
            : d.depositBreakdown.length === 1
              ? (d.depositBreakdown[0].depositDateKey === 'NO_DATE' ? '-' : formatDisplayDate(d.depositBreakdown[0].depositDateKey))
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
        'खाते क्र.': c.legacyAccountNumber ? `${c.pigmyAccountNo || '-'} (जुना: ${c.legacyAccountNumber})` : (c.pigmyAccountNo || '-'),
        'खातेदाराचे नाव': `${c.legacyCustomerNo ? `[जुना CIF: ${c.legacyCustomerNo}] ` : (c.cifNo ? `[${c.cifNo}] ` : '')}${c.customerName || c.memberName || '-'}`,
        'पिग्मी एजंट': c.agentName || '-',
        'आरंभी शिल्लक (₹)': c.openingBalance || 0,
        'जमा रक्कम (₹)': c.collectionAmount || 0,
        'अखेर शिल्लक (₹)': c.closingBalance || 0,
        'माध्यम': c.collectionSource || 'App'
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
        'माध्यम': ''
      });
      const ws = XLSX.utils.json_to_sheet(excelRows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Daily Collection');
      XLSX.writeFile(wb, `Pigmy_Collection_${fromDate}_to_${toDate}.xlsx`);
    } else if (reportType === 'account-register') {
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
        'स्थिती': a.status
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
        'स्थिती': ''
      });
      const ws = XLSX.utils.json_to_sheet(excelRows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Pigmy Accounts');
      XLSX.writeFile(wb, `Pigmy_Accounts_AsOf_${asOfDate || todayStr}.xlsx`);
    }
  };

  return (
    <div className="p-2 sm:p-4 md:p-6 bg-slate-50 min-h-screen font-sans text-slate-800">
      
      {/* Print Specific CSS */}
      <style>
        {`
          @media print {
            @page {
              size: A4 portrait;
              margin: 8mm 8mm 8mm 8mm;
            }
            body * {
              visibility: hidden;
            }
            .print-area, .print-area * {
              visibility: visible;
            }
            .print-area {
              position: absolute;
              left: 0;
              top: 0;
              width: 100% !important;
              max-width: 100% !important;
              padding: 0 !important;
              margin: 0 !important;
              box-shadow: none !important;
              border: none !important;
              background: transparent !important;
            }
            .no-print {
              display: none !important;
            }
            table {
              page-break-inside: auto;
            }
            table th, table td {
              padding: 2px 3.5px !important;
              font-size: 8.5pt !important;
              line-height: 1.15 !important;
            }
            tr {
              page-break-inside: avoid;
              page-break-after: auto;
            }
            thead {
              display: table-header-group;
            }
            tfoot {
              display: table-footer-group;
            }
          }
        `}
      </style>

      {/* Sleek Compact CBS Header & Filter Control Panel (Hidden on Print) */}
      <div className="bg-white px-3 py-2 rounded-sm shadow-xs border border-gray-200 border-b-2 border-primary mb-3 no-print space-y-1.5">
        
        {/* Row 1: Title + Inline Filters + Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          
          {/* Left: Compact Title */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="w-6 h-6 rounded bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
              <PiggyBank size={14} className="stroke-[2.5]" />
            </div>
            <h1 className="text-xs font-bold text-gray-900 tracking-tight flex items-center gap-1">
              <span>पिग्मी ठेवी अहवाल</span>
              <span className="text-[10px] font-semibold text-primary font-mono hidden sm:inline">(Pigmy Deposit Reports)</span>
            </h1>
          </div>

          {/* Center: Integrated Inline Filter Inputs */}
          <div className="flex flex-wrap items-center gap-1.5 flex-1 justify-end sm:justify-center">
            
            {/* Report Type */}
            <div className="w-44 sm:w-52">
              <select
                value={reportType}
                onChange={(e) => {
                  if (e.target.value === 'khatavani') {
                    window.history.pushState({}, '', '?tab=pigmy-khatavani-report');
                    window.dispatchEvent(new Event('popstate'));
                    return;
                  }
                  setReportType(e.target.value);
                }}
                className="h-6 border border-gray-300 rounded-sm px-1.5 text-[11px] font-bold bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-full text-primary"
              >
                <option value="collection-register">१. दैनंदिन जमा नोंदवही (Collection)</option>
                <option value="account-register">२. पिग्मी खाती नोंदवही (Accounts)</option>
                <option value="khatavani">📖 ३. पिग्मी खतावणी (Pigmy Khatavani)</option>
              </select>
            </div>

            <a
              href="?tab=pigmy-khatavani-report"
              onClick={(e) => {
                e.preventDefault();
                window.history.pushState({}, '', '?tab=pigmy-khatavani-report');
                window.dispatchEvent(new Event('popstate'));
              }}
              className="h-6 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 px-2 rounded-sm text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors shrink-0"
              title="पिग्मी खतावणी उघडा"
            >
              <span>📖</span>
              <span className="hidden sm:inline">पिग्मी खतावणी</span>
            </a>

            {/* Branch */}
            <div className="flex items-center gap-1">
              <label className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">शाखा:</label>
              <select
                value={selectedBranchId}
                disabled={!isHOUser}
                onChange={(e) => setSelectedBranchId(Number(e.target.value))}
                className="h-6 border border-gray-300 rounded-sm px-1.5 text-[11px] font-medium bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-28 sm:w-32 disabled:bg-slate-100 disabled:text-slate-600"
              >
                {isHOUser && <option value={0}>सर्व शाखा (All)</option>}
                {(isHOUser || !lockedBranchId ? branches : branches.filter((b) => Number(b.branchID) === Number(lockedBranchId))).map((b) => (
                  <option key={b.branchID} value={b.branchID}>
                    {b.branchName}
                  </option>
                ))}
              </select>
            </div>

            {/* Agent */}
            <div className="flex items-center gap-1">
              <label className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">एजंट:</label>
              <select
                value={selectedAgentId}
                onChange={(e) => setSelectedAgentId(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
                className="h-6 border border-gray-300 rounded-sm px-1.5 text-[11px] font-medium bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-28 sm:w-32"
              >
                <option value="ALL">सर्व एजंट (All)</option>
                {agents
                  .filter((a) => selectedBranchId === 0 || a.branchID === selectedBranchId)
                  .map((a) => (
                    <option key={a.pigmyAgentID} value={a.pigmyAgentID}>
                      {a.agentName}
                    </option>
                  ))}
              </select>
            </div>

            {/* Dates (For Collection Register) */}
            {reportType === 'collection-register' && (
              <>
                <div className="flex items-center gap-1">
                  <label className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">पासून:</label>
                  <CbsDateInput
                    maxToday
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    className="h-6 border border-gray-300 rounded-sm px-1 text-[11px] font-medium bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-28"
                  />
                </div>

                <div className="flex items-center gap-1">
                  <label className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">पर्यंत:</label>
                  <CbsDateInput
                    maxToday
                    value={toDate}
                    onChange={(e) => setToDate(e.target.value)}
                    className="h-6 border border-gray-300 rounded-sm px-1 text-[11px] font-medium bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-28"
                  />
                </div>

                {/* Details vs Day-wise Summary Toggle */}
                <div className="inline-flex items-center rounded-sm border border-gray-300 overflow-hidden bg-gray-50">
                  <button
                    type="button"
                    onClick={() => setCollectionViewMode('details')}
                    className={`h-6 px-2 text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      collectionViewMode === 'details'
                        ? 'bg-primary text-white'
                        : 'text-gray-700 hover:bg-gray-100'
                    }`}
                    title="पावतीनिहाय सविस्तर तपशील पहा"
                  >
                    तपशील (Details)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCollectionViewMode('summary')}
                    className={`h-6 px-2 text-[11px] font-bold border-l border-gray-300 transition-colors cursor-pointer whitespace-nowrap ${
                      collectionViewMode === 'summary'
                        ? 'bg-emerald-700 text-white'
                        : 'text-gray-700 hover:bg-gray-100'
                    }`}
                    title="प्रत्येक दिवसाची एकत्रित बेरीज पहा"
                  >
                    दिवसवार बेरीज
                  </button>
                </div>
              </>
            )}

            {/* As-Of Date, Scheme & Status (For Account Register) */}
            {(reportType === 'account-register' || reportType === 'register' || reportType === 'accounts') && (
              <>
                <div className="flex items-center gap-1">
                  <label className="text-[11px] font-bold text-primary whitespace-nowrap">दिनांक अखेर:</label>
                  <CbsDateInput
                    maxToday
                    value={asOfDate}
                    onChange={(e) => {
                      if (e.target.value) setAsOfDate(e.target.value);
                    }}
                    title="ज्या तारखेअखेर पिग्मी खात्यांची शिल्लक पहायची आहे ती तारीख निवडा"
                    className="h-6 border border-amber-400 rounded-sm px-1 text-[11px] font-bold text-gray-900 bg-amber-50/50 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-30"
                  />
                </div>

                {schemes.length > 0 && (
                  <div className="flex items-center gap-1">
                    <label className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">योजना:</label>
                    <select
                      value={selectedSchemeId}
                      onChange={(e) => setSelectedSchemeId(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
                      className="h-6 border border-gray-300 rounded-sm px-1.5 text-[11px] font-medium bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-28 sm:w-32"
                    >
                      <option value="ALL">सर्व योजना (All)</option>
                      {schemes.map((s) => (
                        <option key={s.pigmySchemeID} value={s.pigmySchemeID}>
                          {s.schemeName}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex items-center gap-1">
                  <label className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">स्थिती:</label>
                  <select
                    value={accountStatusFilter}
                    onChange={(e) => setAccountStatusFilter(e.target.value as 'Active' | 'All' | 'Closed')}
                    className="h-6 border border-gray-300 rounded-sm px-1.5 text-[11px] font-medium bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-24"
                  >
                    <option value="Active">सक्रिय खाती</option>
                    <option value="All">सर्व खाती</option>
                    <option value="Closed">बंद खाती</option>
                  </select>
                </div>
              </>
            )}

            {/* View Button */}
            <button
              onClick={fetchReportData}
              disabled={loading}
              className="h-6 bg-primary hover:opacity-90 text-white px-2.5 rounded-sm text-[11px] font-bold shadow-2xs transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              {loading ? <RefreshCw size={11} className="animate-spin" /> : <Search size={11} />}
              <span>पहा</span>
            </button>
          </div>

          {/* Right: Export & Print Action Buttons */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={handleExportExcel}
              className="h-6 bg-emerald-600 hover:bg-emerald-700 text-white px-2 py-0.5 rounded-sm text-[11px] font-semibold shadow-2xs transition-colors flex items-center gap-1 cursor-pointer"
              title="एक्सेल फाइल डाउनलोड करा"
            >
              <FileSpreadsheet size={12} />
              <span>एक्सेल</span>
            </button>

            <button
              onClick={handlePrint}
              className="h-6 bg-slate-800 hover:bg-slate-900 text-white px-2 py-0.5 rounded-sm text-[11px] font-semibold shadow-2xs transition-colors flex items-center gap-1 cursor-pointer"
              title="A4 प्रिंट काढा"
            >
              <Printer size={12} />
              <span>प्रिंट (A4)</span>
            </button>
          </div>

        </div>

        {/* Row 2: In-Table Search + Summary Metrics Strip */}
        <div className="pt-1.5 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="relative w-64 max-w-full">
            <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder="नाव, पावती किंवा खाते क्र. शोधा..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-6 pr-2 py-0.5 h-6 border border-gray-300 rounded-sm text-[11px] focus:outline-none focus:border-primary bg-gray-50/50 focus:bg-white"
            />
          </div>

          <div className="flex items-center gap-2 text-[11px] text-gray-600">
            {reportType === 'collection-register' ? (
              <>
                {collectionViewMode === 'summary' && (
                  <span className="bg-blue-50 px-2 py-0.5 rounded text-blue-800 border border-blue-200">
                    एकूण दिवस: <strong className="font-bold">{dayWiseCollections.length}</strong>
                  </span>
                )}
                <span className="bg-gray-100 px-2 py-0.5 rounded text-gray-700 border border-gray-200">
                  एकूण पावत्या: <strong className="text-primary font-bold">{filteredCollections.length}</strong>
                </span>
                <span className="bg-emerald-50 px-2 py-0.5 rounded text-emerald-800 border border-emerald-200">
                  एकूण जमा: <strong className="text-emerald-700 font-bold">₹ {fmtCurrency(totalRegisterCollection)}</strong>
                </span>
              </>
            ) : (
              <>
                <span className="bg-gray-100 px-2 py-0.5 rounded text-gray-700 border border-gray-200">
                  एकूण खाती: <strong className="text-primary font-bold">{filteredAccounts.length}</strong>
                </span>
                <span className="bg-emerald-50 px-2 py-0.5 rounded text-emerald-800 border border-emerald-200">
                  एकूण ठेव शिल्लक: <strong className="text-emerald-700 font-bold">₹ {fmtCurrency(totalAccountsBalance)}</strong>
                </span>
              </>
            )}
          </div>
        </div>

      </div>

      {/* Main Printable A4 Document Frame */}
      <div 
        ref={reportRef} 
        className="print-area bg-white mx-auto max-w-5xl p-5 md:p-8 rounded-sm shadow-md border border-slate-300 min-h-[900px] flex flex-col justify-between text-xs"
      >
        <div>
          
          {/* Official Bank Header Box (Exact Reference Format) */}
          <div className="border border-gray-900 p-3 relative text-center">
            
            {/* Registration Top Bar */}
            <div className="flex justify-between items-center text-[12px] font-bold text-gray-900 border-b border-gray-300 pb-1 mb-2">
              <div>
                <span>रजि. नं. - </span>
                <span className="font-mono">{sansthaDetail?.registrationNo || '-'}</span>
              </div>
              <div>
                <span>रजि. दि. - </span>
                <span className="font-mono">{sansthaDetail?.registrationDate ? formatDisplayDate(sansthaDetail.registrationDate) : '-'}</span>
              </div>
            </div>

            {/* Central Sanstha Name */}
            <h1 className="text-lg sm:text-xl font-extrabold text-gray-950 tracking-tight leading-snug font-serif uppercase">
              {sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित'}
            </h1>

            {/* Subtitle / Address */}
            <p className="text-xs sm:text-[13px] font-bold text-gray-800 mt-1">
              {sansthaDetail?.address || ''} {sansthaDetail?.village ? `मु. ${sansthaDetail.village}, ` : ''}{sansthaDetail?.taluka ? `ता. ${sansthaDetail.taluka}, ` : ''}{sansthaDetail?.district ? `जि. ${sansthaDetail.district}` : ''}
            </p>
          </div>

          {/* Report Title Banner Section */}
          <div className="mt-3 mb-2 flex items-center justify-between">
            <div className="w-28 hidden sm:block"></div>

            {/* Title Banner Box */}
            <div className="mx-auto inline-block border border-gray-400 bg-gray-50/80 px-8 py-1 rounded-xs shadow-2xs text-center">
              <h2 className="text-sm sm:text-base font-extrabold text-gray-950 tracking-wider uppercase font-serif">
                {getReportTitle()}
              </h2>
            </div>

            {/* Date Tag on Right */}
            <div className="text-right text-xs font-bold text-gray-800">
              <span>{reportType === 'collection-register' ? 'कालावधी : ' : 'दिनांक अखेर : '}</span>
              <span className="font-mono">
                {reportType === 'collection-register'
                  ? `${formatDisplayDate(fromDate)} ते ${formatDisplayDate(toDate)}`
                  : formatDisplayDate(asOfDate)}
              </span>
            </div>
          </div>

          {/* Table 1: Daily Collection Register */}
          {reportType === 'collection-register' && collectionViewMode === 'summary' && (
            <div className="overflow-x-auto mt-2 space-y-4">
              <table className="cbs-table w-full border-collapse border border-gray-900 text-[10.5px] leading-tight">
                <thead>
                  <tr className="bg-gray-100/90 text-gray-900 border-b border-gray-900 text-center font-bold whitespace-nowrap">
                    <th className="border border-gray-900 py-1.5 px-1.5 text-center w-9">#</th>
                    <th className="border border-gray-900 py-1.5 px-2 text-center">वसुली दिनांक</th>
                    <th className="border border-gray-900 py-1.5 px-2 text-center">एकूण पावत्या</th>
                    <th className="border border-gray-900 py-1.5 px-2 text-center">भरणा दिनांक (बँक / संस्था)</th>
                    <th className="border border-gray-900 py-1.5 px-2 text-right">भरणा रक्कम (Remitted ₹)</th>
                    <th className="border border-gray-900 py-1.5 px-2 text-right">एजंटकडे बाकी (Pending ₹)</th>
                    <th className="border border-gray-900 py-1.5 px-2 text-right font-extrabold">एकूण दिवसवार जमा (₹)</th>
                    <th className="border border-gray-900 py-1.5 px-2 text-center print:hidden">तपशील</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-gray-500 font-semibold border border-gray-900">
                        माहिती लोड होत आहे, कृपया प्रतीक्षा करा...
                      </td>
                    </tr>
                  ) : dayWiseCollections.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-gray-500 font-semibold border border-gray-900">
                        निवडलेल्या कालावधीत कोणतीही पिग्मी जमा नोंद आढळली नाही.
                      </td>
                    </tr>
                  ) : (
                    dayWiseCollections.map((d, idx) => (
                      <tr
                        key={d.dateKey}
                        className={`hover:bg-amber-50/60 text-gray-900 ${
                          idx % 2 === 1 ? 'bg-slate-50/40' : 'bg-white'
                        }`}
                      >
                        <td className="border border-gray-900 py-1 px-1.5 text-center font-mono">{idx + 1}</td>
                        <td className="border border-gray-900 py-1 px-2 text-center font-mono font-bold whitespace-nowrap">
                          {d.dateKey === 'UNKNOWN' ? '-' : formatDisplayDate(d.dateKey)}
                        </td>
                        <td className="border border-gray-900 py-1 px-2 text-center font-mono font-semibold">
                          {d.totalCount}
                        </td>
                        <td className="border border-gray-900 py-1 px-2 text-center font-mono whitespace-nowrap">
                          {d.depositBreakdown.length === 0 ? (
                            <span className="text-[10px] font-sans font-semibold text-amber-700 print:text-slate-700">प्रलंबित</span>
                          ) : (
                            <div className="space-y-0.5">
                              {d.depositBreakdown.map((b) => (
                                <div
                                  key={b.depositDateKey}
                                  className="text-blue-900 print:text-slate-950 font-semibold"
                                  title={b.voucherNos.length > 0 ? `व्हाउचर क्र.: ${b.voucherNos.join(', ')}` : undefined}
                                >
                                  {b.depositDateKey === 'NO_DATE' ? '-' : formatDisplayDate(b.depositDateKey)}
                                  {b.modes.length > 0 && (
                                    <span className="ml-1 text-[9px] font-sans font-normal text-gray-600 print:text-slate-700">
                                      ({b.modes.join('/')})
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="border border-gray-900 py-1 px-2 text-right font-mono text-emerald-800 print:text-slate-950 whitespace-nowrap">
                          {d.depositBreakdown.length <= 1 ? (
                            <>
                              ₹ {fmtCurrency(d.remittedAmount)}{' '}
                              <span className="text-[9.5px] text-gray-500">({d.remittedCount})</span>
                            </>
                          ) : (
                            <div className="space-y-0.5">
                              {d.depositBreakdown.map((b) => (
                                <div key={b.depositDateKey}>
                                  ₹ {fmtCurrency(b.amount)}{' '}
                                  <span className="text-[9.5px] text-gray-500">({b.count})</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="border border-gray-900 py-1 px-2 text-right font-mono text-amber-800 print:text-slate-950 whitespace-nowrap">
                          ₹ {fmtCurrency(d.pendingAmount)}{' '}
                          <span className="text-[9.5px] text-gray-500">({d.pendingCount})</span>
                        </td>
                        <td className="border border-gray-900 py-1 px-2 text-right font-mono font-extrabold text-emerald-950 print:text-slate-950 whitespace-nowrap">
                          ₹ {fmtCurrency(d.totalAmount)}
                        </td>
                        <td className="border border-gray-900 py-1 px-2 text-center print:hidden">
                          {d.dateKey !== 'UNKNOWN' && (
                            <button
                              type="button"
                              onClick={() => {
                                setFromDate(d.dateKey);
                                setToDate(d.dateKey);
                                setCollectionViewMode('details');
                              }}
                              className="px-2 py-0.5 text-[10px] font-bold bg-primary/10 hover:bg-primary/20 text-primary border border-primary/30 rounded-sm cursor-pointer whitespace-nowrap"
                              title={`${formatDisplayDate(d.dateKey)} चे सविस्तर तपशील पहा`}
                            >
                              तपशील पहा
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {dayWiseCollections.length > 0 && (
                  <tfoot>
                    <tr className="bg-gray-100 font-bold text-gray-950 border-t-2 border-gray-900 text-[11px]">
                      <td colSpan={2} className="border border-gray-900 py-1.5 px-2 text-right uppercase">
                        एकूण बेरीज ({dayWiseCollections.length} दिवस):
                      </td>
                      <td className="border border-gray-900 py-1.5 px-2 text-center font-mono font-black">
                        {dayWiseTotals.totalCount}
                      </td>
                      <td className="border border-gray-900 py-1.5 px-2 text-center text-[10px] text-gray-600 font-semibold">
                        {depositDateWiseSummary.length > 0 ? `${depositDateWiseSummary.length} भरणा दि.` : '-'}
                      </td>
                      <td className="border border-gray-900 py-1.5 px-2 text-right font-mono font-bold text-emerald-900 print:text-slate-950 whitespace-nowrap">
                        ₹ {fmtCurrency(dayWiseTotals.remittedAmount)}
                      </td>
                      <td className="border border-gray-900 py-1.5 px-2 text-right font-mono font-bold text-amber-900 print:text-slate-950 whitespace-nowrap">
                        ₹ {fmtCurrency(dayWiseTotals.pendingAmount)}
                      </td>
                      <td className="border border-gray-900 py-1.5 px-2 text-right font-mono font-black text-emerald-950 print:text-slate-950 bg-emerald-100/50 print:bg-transparent whitespace-nowrap">
                        ₹ {fmtCurrency(dayWiseTotals.totalAmount)}
                      </td>
                      <td className="border border-gray-900 py-1.5 px-2 print:hidden"></td>
                    </tr>
                  </tfoot>
                )}
              </table>

              {/* Deposit Date-wise Consolidated Summary (Matches Bank Passbook / Cash Book) */}
              {!loading && depositDateWiseSummary.length > 0 && (
                <div className="pt-1">
                  <div className="text-[11px] font-extrabold text-gray-900 mb-1 flex items-center justify-between">
                    <span>बँक / संस्थेत भरणा दिनांकनिहाय सारांश (Deposit Date-wise Summary)</span>
                    <span className="text-[10px] font-mono text-gray-600">
                      एकूण भरणा दिवस: {depositDateWiseSummary.length}
                    </span>
                  </div>
                  <table className="cbs-table w-full border-collapse border border-gray-900 text-[10.5px] leading-tight">
                    <thead>
                      <tr className="bg-blue-50/80 print:bg-gray-100 text-gray-900 border-b border-gray-900 text-center font-bold whitespace-nowrap">
                        <th className="border border-gray-900 py-1 px-1.5 text-center w-9">#</th>
                        <th className="border border-gray-900 py-1 px-2 text-center">भरणा दिनांक</th>
                        <th className="border border-gray-900 py-1 px-2 text-left">समाविष्ट वसुली दि.</th>
                        <th className="border border-gray-900 py-1 px-2 text-center">पद्धत</th>
                        <th className="border border-gray-900 py-1 px-2 text-left">व्हाउचर क्र.</th>
                        <th className="border border-gray-900 py-1 px-2 text-center">पावत्या</th>
                        <th className="border border-gray-900 py-1 px-2 text-right font-extrabold">भरणा रक्कम (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {depositDateWiseSummary.map((dep, idx) => (
                        <tr
                          key={dep.depositDateKey}
                          className={idx % 2 === 1 ? 'bg-slate-50/40' : 'bg-white'}
                        >
                          <td className="border border-gray-900 py-1 px-1.5 text-center font-mono">{idx + 1}</td>
                          <td className="border border-gray-900 py-1 px-2 text-center font-mono font-bold text-blue-900 print:text-slate-950 whitespace-nowrap">
                            {dep.depositDateKey === 'NO_DATE' ? '-' : formatDisplayDate(dep.depositDateKey)}
                          </td>
                          <td className="border border-gray-900 py-1 px-2 text-left font-mono text-[10px] text-gray-800">
                            {dep.collectionDates.map((cd) => formatDisplayDate(cd)).join(', ')}
                          </td>
                          <td className="border border-gray-900 py-1 px-2 text-center text-[10px] font-semibold">
                            {dep.modes.join(', ') || '-'}
                          </td>
                          <td className="border border-gray-900 py-1 px-2 text-left font-mono text-[10px] text-gray-700">
                            {dep.voucherNos.join(', ') || '-'}
                          </td>
                          <td className="border border-gray-900 py-1 px-2 text-center font-mono font-semibold">
                            {dep.receiptCount}
                          </td>
                          <td className="border border-gray-900 py-1 px-2 text-right font-mono font-extrabold text-emerald-950 print:text-slate-950 whitespace-nowrap">
                            ₹ {fmtCurrency(dep.totalAmount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-gray-100 font-bold text-gray-950 border-t-2 border-gray-900 text-[11px]">
                        <td colSpan={5} className="border border-gray-900 py-1 px-2 text-right uppercase">
                          एकूण बँक / संस्थेत भरणा बेरीज:
                        </td>
                        <td className="border border-gray-900 py-1 px-2 text-center font-mono font-black">
                          {depositDateWiseTotals.receiptCount}
                        </td>
                        <td className="border border-gray-900 py-1 px-2 text-right font-mono font-black text-emerald-950 print:text-slate-950 bg-emerald-100/50 print:bg-transparent whitespace-nowrap">
                          ₹ {fmtCurrency(depositDateWiseTotals.totalAmount)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>
          )}

          {reportType === 'collection-register' && collectionViewMode === 'details' && (() => {
            const hasAnyLegacyAcct = filteredCollections.some((c) => Boolean(c.legacyAccountNumber));
            const hasAnyCif = filteredCollections.some((c) => Boolean(c.legacyCustomerNo || c.cifNo));
            const totalCols1 = 9 + (hasAnyLegacyAcct ? 1 : 0) + (hasAnyCif ? 1 : 0);
            const leadingColSpan1 = totalCols1 - 2;
            return (
            <div className="overflow-x-auto mt-2">
              <table className="cbs-table w-full border-collapse border border-gray-900 text-[10px] leading-tight">
                <thead>
                  <tr className="bg-gray-100/90 text-gray-900 border-b border-gray-900 text-center font-bold whitespace-nowrap">
                    <th className="border border-gray-900 py-1 px-1 text-center">#</th>
                    <th className="border border-gray-900 py-1 px-1.5 text-center">पावती क्र.</th>
                    <th className="border border-gray-900 py-1 px-1 text-center">वसुली दि.</th>
                    <th className="border border-gray-900 py-1 px-1 text-center">भरणा दि.</th>
                    <th className="border border-gray-900 py-1 px-1.5 text-center">खाते क्र.</th>
                    {hasAnyLegacyAcct && (
                      <th className="border border-gray-900 py-1 px-1 text-center">जुना क्र.</th>
                    )}
                    {hasAnyCif && (
                      <th className="border border-gray-900 py-1 px-1 text-center">CIF क्र.</th>
                    )}
                    <th className="border border-gray-900 py-1 px-1.5 text-left">सभासदाचे नाव</th>
                    <th className="border border-gray-900 py-1 px-1.5 text-left">एजंट</th>
                    <th className="border border-gray-900 py-1 px-1.5 text-right font-extrabold">जमा रक्कम (₹)</th>
                    <th className="border border-gray-900 py-1 px-1 text-center">स्थिती</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={totalCols1} className="py-6 text-center text-gray-500 font-semibold border border-gray-900">
                        माहिती लोड होत आहे, कृपया प्रतीक्षा करा...
                      </td>
                    </tr>
                  ) : filteredCollections.length === 0 ? (
                    <tr>
                      <td colSpan={totalCols1} className="py-6 text-center text-gray-500 font-semibold border border-gray-900">
                        निवडलेल्या कालावधीत कोणतीही पिग्मी जमा नोंद आढळली नाही.
                      </td>
                    </tr>
                  ) : (
                    filteredCollections.map((c, idx) => (
                      <tr
                        key={c.collectionId || idx}
                        className={`hover:bg-amber-50/50 text-gray-900 text-[10px] leading-tight ${
                          idx % 2 === 1 ? 'bg-slate-50/40' : 'bg-white'
                        }`}
                      >
                        <td className="border border-gray-900 py-0.5 px-1 text-center font-mono font-medium whitespace-nowrap">
                          {idx + 1}
                        </td>
                        <td className="border border-gray-900 py-0.5 px-1.5 text-center font-mono font-bold text-gray-900 whitespace-nowrap">
                          {c.receiptNo}
                        </td>
                        <td className="border border-gray-900 py-0.5 px-1 text-center font-mono whitespace-nowrap">
                          {formatDisplayDate(c.collectionDate)}
                        </td>
                        <td className="border border-gray-900 py-0.5 px-1 text-center font-mono whitespace-nowrap">
                          {c.depositDate ? (
                            <span title={c.voucherNo ? `व्हाउचर क्र: ${c.voucherNo}` : undefined}>
                              {formatDisplayDate(c.depositDate)}
                            </span>
                          ) : (
                            <span className="text-amber-700 italic text-[9.5px]">प्रलंबित</span>
                          )}
                        </td>
                        <td className="border border-gray-900 py-0.5 px-1.5 text-center font-mono text-primary print:text-slate-950 font-bold whitespace-nowrap">
                          {c.pigmyAccountNo || '-'}
                        </td>
                        {hasAnyLegacyAcct && (
                          <td className="border border-gray-900 py-0.5 px-1 text-center font-mono text-purple-800 print:text-slate-800 font-semibold whitespace-nowrap">
                            {c.legacyAccountNumber || '-'}
                          </td>
                        )}
                        {hasAnyCif && (
                          <td className="border border-gray-900 py-0.5 px-1 text-center font-mono text-[#7C2418] print:text-slate-800 font-semibold whitespace-nowrap">
                            {c.legacyCustomerNo || c.cifNo || '-'}
                          </td>
                        )}
                        <td
                          className="border border-gray-900 py-0.5 px-1.5 font-semibold text-gray-950 whitespace-nowrap max-w-[195px] truncate print:whitespace-normal print:max-w-none"
                          title={c.customerName || c.memberName || ''}
                        >
                          {c.customerName || c.memberName || '-'}
                        </td>
                        <td
                          className="border border-gray-900 py-0.5 px-1.5 text-gray-700 whitespace-nowrap max-w-[130px] truncate print:whitespace-normal print:max-w-none"
                          title={c.agentName || ''}
                        >
                          {c.agentName || '-'}
                        </td>
                        <td className="border border-gray-900 py-0.5 px-1.5 text-right font-mono font-bold text-emerald-800 print:text-slate-950 whitespace-nowrap">
                          {fmtCurrency(c.collectionAmount)}
                        </td>
                        <td className="border border-gray-900 py-0.5 px-1 text-center whitespace-nowrap">
                          {c.isVoucherGenerated ? (
                            <span className="px-1 py-0 rounded text-[9px] font-bold bg-emerald-100 text-emerald-800 print:bg-transparent print:text-slate-950">
                              जमा
                            </span>
                          ) : (
                            <span className="px-1 py-0 rounded text-[9px] font-bold bg-amber-100 text-amber-800 print:bg-transparent print:text-slate-950">
                              एजंटकडे
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {filteredCollections.length > 0 && (
                  <tfoot>
                    <tr className="bg-gray-100 font-bold text-gray-950 border-t-2 border-gray-900 text-[10.5px]">
                      <td colSpan={leadingColSpan1} className="border border-gray-900 py-1 px-2 text-right uppercase tracking-wider">
                        एकूण पिग्मी जमा बेरीज ({filteredCollections.length} पावत्या):
                      </td>
                      <td className="border border-gray-900 py-1 px-1.5 text-right font-mono font-black text-emerald-950 print:text-slate-950 bg-emerald-100/50 print:bg-transparent whitespace-nowrap">
                        ₹ {fmtCurrency(totalRegisterCollection)}
                      </td>
                      <td className="border border-gray-900 py-1 px-1"></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            );
          })()}

          {/* Table 2: Accounts Master Register */}
          {(reportType === 'account-register' || reportType === 'register' || reportType === 'accounts') && (() => {
            const hasAnyOldNo = filteredAccounts.some((a) => Boolean(a.oldAccountNo || a.legacyAccountNumber));
            const hasAnyScheme = filteredAccounts.some((a) => Boolean(a.schemeName || a.pigmyScheme?.schemeName));
            const totalCols2 = 6 + (hasAnyOldNo ? 1 : 0) + (hasAnyScheme ? 1 : 0);
            const leadingColSpan2 = totalCols2 - 1;
            return (
            <div className="overflow-x-auto mt-2">
              <table className="cbs-table w-full border-collapse border border-gray-900 text-[10px] leading-tight">
                <thead>
                  <tr className="bg-gray-100/90 text-gray-900 border-b border-gray-900 text-center font-bold whitespace-nowrap">
                    <th className="border border-gray-900 py-1 px-1 text-center">#</th>
                    <th className="border border-gray-900 py-1 px-1.5 text-center">खाते क्र.</th>
                    {hasAnyOldNo && (
                      <th className="border border-gray-900 py-1 px-1 text-center">जुना क्र.</th>
                    )}
                    <th className="border border-gray-900 py-1 px-2 text-left">खातेदाराचे नाव</th>
                    <th className="border border-gray-900 py-1 px-1.5 text-left">पिग्मी एजंट</th>
                    {hasAnyScheme && (
                      <th className="border border-gray-900 py-1 px-1.5 text-left">योजना</th>
                    )}
                    <th className="border border-gray-900 py-1 px-1.5 text-center">चालू दिनांक</th>
                    <th className="border border-gray-900 py-1 px-1.5 text-right font-extrabold">
                      शिल्लक ({formatDisplayDate(asOfDate)} अखेर ₹)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={totalCols2} className="py-6 text-center text-gray-500 font-semibold border border-gray-900">
                        माहिती लोड होत आहे, कृपया प्रतीक्षा करा...
                      </td>
                    </tr>
                  ) : filteredAccounts.length === 0 ? (
                    <tr>
                      <td colSpan={totalCols2} className="py-6 text-center text-gray-500 font-semibold border border-gray-900">
                        दिनांक {formatDisplayDate(asOfDate)} अखेर कोणतीही पिग्मी खाते नोंद आढळली नाही.
                      </td>
                    </tr>
                  ) : (
                    filteredAccounts.map((a, idx) => {
                      const oldNo = a.oldAccountNo || a.legacyAccountNumber;
                      const schName = a.schemeName || a.pigmyScheme?.schemeName;
                      const bal = a.asOfBalance ?? a.totalDepositedAmount ?? 0;
                      return (
                        <tr
                          key={a.pigmyAccountID || idx}
                          className={`hover:bg-amber-50/50 text-gray-900 text-[10px] leading-tight ${
                            idx % 2 === 1 ? 'bg-slate-50/40' : 'bg-white'
                          }`}
                        >
                          <td className="border border-gray-900 py-0.5 px-1 text-center font-mono font-medium whitespace-nowrap">
                            {idx + 1}
                          </td>
                          <td className="border border-gray-900 py-0.5 px-1.5 text-center font-mono font-bold text-gray-900 whitespace-nowrap">
                            {a.accountNo}
                          </td>
                          {hasAnyOldNo && (
                            <td className="border border-gray-900 py-0.5 px-1 text-center font-mono text-amber-800 print:text-slate-800 font-semibold whitespace-nowrap">
                              {oldNo || '-'}
                            </td>
                          )}
                          <td
                            className="border border-gray-900 py-0.5 px-2 font-semibold text-gray-950 whitespace-nowrap max-w-[215px] truncate print:whitespace-normal print:max-w-none"
                            title={getCustomerFullName(a)}
                          >
                            <span>{getCustomerFullName(a)}</span>
                            {a.status === 'Closed' && (
                              <span className="ml-1 px-1 py-0 rounded text-[8.5px] font-bold bg-rose-100 text-rose-800 print:bg-transparent print:text-slate-700">
                                बंद
                              </span>
                            )}
                          </td>
                          <td
                            className="border border-gray-900 py-0.5 px-1.5 text-gray-800 whitespace-nowrap max-w-[140px] truncate print:whitespace-normal print:max-w-none"
                            title={a.pigmyAgent?.agentName || ''}
                          >
                            {a.pigmyAgent?.agentName || '-'}
                          </td>
                          {hasAnyScheme && (
                            <td
                              className="border border-gray-900 py-0.5 px-1.5 text-gray-700 whitespace-nowrap max-w-[130px] truncate print:whitespace-normal print:max-w-none"
                              title={schName || ''}
                            >
                              {schName || '-'}
                            </td>
                          )}
                          <td className="border border-gray-900 py-0.5 px-1.5 text-center font-mono whitespace-nowrap">
                            {formatDisplayDate(a.openingDate)}
                          </td>
                          <td className="border border-gray-900 py-0.5 px-1.5 text-right font-mono font-bold text-gray-950 whitespace-nowrap">
                            {fmtCurrency(bal)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {filteredAccounts.length > 0 && (
                  <tfoot>
                    <tr className="bg-gray-100 font-bold text-gray-950 border-t-2 border-gray-900 text-[10.5px]">
                      <td colSpan={leadingColSpan2} className="border border-gray-900 py-1 px-2 text-right uppercase tracking-wider">
                        एकूण पिग्मी ठेव बाकी बेरीज (दि. {formatDisplayDate(asOfDate)} अखेर — {filteredAccounts.length} खाती):
                      </td>
                      <td className="border border-gray-900 py-1 px-1.5 text-right font-mono font-black text-emerald-950 print:text-slate-950 bg-emerald-100/50 print:bg-transparent whitespace-nowrap">
                        ₹ {fmtCurrency(totalAccountsBalance)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            );
          })()}

        </div>

        {/* Verification Signatures Section */}
        <div className="mt-14 pt-4 border-t border-dashed border-gray-400 grid grid-cols-3 text-center text-xs font-bold text-gray-900">
          <div>
            <div className="h-10"></div>
            <p className="border-t border-gray-800 mx-4 pt-1">पिग्मी एजंट / रोखपाल</p>
            <span className="text-[10px] text-gray-500 font-normal">(Agent / Cashier)</span>
          </div>

          <div>
            <div className="h-10"></div>
            <p className="border-t border-gray-800 mx-4 pt-1">लेखापाल / तपासनीस</p>
            <span className="text-[10px] text-gray-500 font-normal">(Accountant / Inspector)</span>
          </div>

          <div>
            <div className="h-10"></div>
            <p className="border-t border-gray-800 mx-4 pt-1">शाखा व्यवस्थापक / मानद सचिव</p>
            <span className="text-[10px] text-gray-500 font-normal">(Manager / Secretary)</span>
          </div>
        </div>

      </div>

    </div>
  );
}
