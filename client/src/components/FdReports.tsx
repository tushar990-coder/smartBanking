import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import Select, { components } from 'react-select';
import FdAccrualPosting from './FdAccrualPosting';
import CbsReportLayout, { formatDisplayDate, CbsPaperSize, CbsSignatureTier } from './common/CbsReportLayout';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import { 
  Search, 
  RefreshCw, 
  Building2,
  Calendar,
  Users,
  FileText,
  Table2
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import { filterSchemesForBranch } from '../utils/apiCache';
import CbsDateInput from './common/CbsDateInput';
import { CbsPaperPreset, UnauthorizedPdfError, postQuestPdfBlob } from '../utils/cbsPdfReportUtils';
import { PHASE2_FD_PDF_REPORT_TYPES, buildFdReportPdfRequest, buildFdLedgerPdfRequest } from '../utils/fdReportsPdfBuilder';

export const format14DigitDisplay = (num?: string) => {
  if (!num) return '-';
  const clean = num.replace(/\D/g, '');
  if (clean.length === 14) {
    return `${clean.slice(0, 3)}-${clean.slice(3, 6)}-${clean.slice(6, 13)}-${clean.slice(13)}`;
  }
  return num;
};

interface FdAccountReportRow {
  fdAccountID: number;
  branchID?: number;
  branchName: string;
  customerID?: number;
  cifNo?: string;
  customerName?: string;
  memberCode: string;
  memberName: string;
  memberID?: number;
  accountNo: string;
  legacyAccountNumber?: string;
  isLegacyAccount?: boolean;
  openingBalanceSource?: string;
  fdSchemeID?: number;
  schemeCode?: string;
  schemeName: string;
  openingDate: string;
  durationType?: string;
  durationValue?: number;
  durationInDays?: number;
  depositAmount: number;
  interestRate: number;
  maturityDate: string;
  maturityAmount?: number;
  legacyAccruedInt?: number;
  postedInterest?: number;
  isInterestCapitalized?: boolean;
  totalOutstandingWithInterest?: number;
  lastInterestPostingDate?: string;
  asOfDate?: string;
  nomineeName?: string;
  nomineeRelation?: string;
  remarks?: string;
  status: string;
  statusAsOfDate?: string;
  currentStatus?: string;
  exitDate?: string | null;
  voucherNo?: string;
  passingStatus?: string;
}

interface FdVoucherPassingRow {
  voucherID: number;
  voucherNo: string;
  voucherDate: string;
  branchName: string;
  accountNo: string;
  customerName: string;
  customerCode: string;
  transactionType: string;
  typeBadge: string;
  voucherType: string;
  totalAmount: number;
  status: string;
  scrollNo?: number;
  narration: string;
  createdBy: string;
  approvedBy: string;
  approvedOn: string;
}

interface FdDeletedEntryRow {
  logID: number;
  deletedDate: string;
  accountNo: string;
  voucherNo: string;
  deleteType: string;
  typeBadge: string;
  amount: number;
  deletedBy: string;
  rollbackInfo: string;
  reasonOrDetails: string;
}

interface FdRenewedReportRow {
  renewalDate: string;
  renewalCycleNo: number;
  isAutoRenewal: boolean;
  renewalOption: string;
  branchID: number;
  branchName: string;
  customerID: number;
  cifNo: string;
  legacyCustomerNo?: string;
  customerName: string;
  mobileNo?: string;
  oldFdAccountID: number;
  oldAccountNo: string;
  oldReceiptNo?: string;
  oldLegacyAccountNumber?: string;
  oldFdSchemeID: number;
  oldSchemeName: string;
  oldOpeningDate: string;
  oldMaturityDate: string;
  oldDepositAmount: number;
  oldInterestRate: number;
  reinvestedInterest: number;
  interestPaidOut: number;
  overdueInterest?: number;
  totalRenewalInterest: number;
  interestPayoutMode: string;
  newFdAccountID: number;
  newAccountNo: string;
  newReceiptNo?: string;
  newLegacyAccountNumber?: string;
  isSameReceiptRetained?: boolean;
  newFdSchemeID: number;
  newSchemeName: string;
  newOpeningDate: string;
  newDurationDisplay: string;
  newDepositAmount: number;
  newInterestRate: number;
  newMaturityDate: string;
  newMaturityAmount: number;
  newStatus: string;
  isLienCarriedForward?: boolean;
  lienLoanAccountNo?: string;
  voucherID?: number;
  voucherNo?: string;
  interestVoucherNo?: string;
  passingStatus?: string;
}

interface FdLedgerTxItem {
  fdTransactionID: number;
  fdAccountID?: number;
  accountNo?: string;
  legacyAccountNumber?: string;
  customerName?: string;
  cifNo?: string;
  transactionDate: string;
  transactionType: string;
  debitCredit: string;
  debit: number;
  credit: number;
  balance: number;
  amount: number;
  voucherNo: string;
  passingStatus?: string;
  narration: string;
}

interface FdLedgerAccountItem {
  fdAccountID: number;
  fdSchemeID?: number;
  schemeCode?: string;
  customerID?: number;
  renewalCount?: number;
  originalOpeningDate?: string;
  customerName?: string;
  cifNo?: string;
  legacyCustomerNo?: string;
  accountNo: string;
  legacyAccountNumber?: string;
  openingDate: string;
  maturityDate: string;
  depositAmount: number;
  interestRate: number;
  maturityAmount: number;
  status: string;
  paymentMode: string;
  nomineeName: string;
  nomineeRelation: string;
  durationType?: string;
  durationValue?: number;
  durationInDays?: number;
  isLienMarked?: boolean;
  lienLoanAccountNo?: string;
  lienAmount?: number;
  remarks: string;
  schemeName: string;
  durationMonths: number;
  totalAccruedInterest: number;
  openingBalance?: number;
  openingPrincipalBalance?: number;
  openingInterestBalance?: number;
  periodTotalDebit?: number;
  periodTotalCredit?: number;
  closingBalance?: number;
  transactions: FdLedgerTxItem[];
}

interface FdSchemeLedgerGroup {
  fdSchemeID: number;
  schemeName: string;
  schemeCode?: string;
  accountsCount: number;
  totalDepositAmount: number;
  totalMaturityAmount: number;
  openingBalance: number;
  openingPrincipalBalance?: number;
  openingInterestBalance?: number;
  periodTotalDebit: number;
  periodTotalCredit: number;
  closingBalance: number;
  accounts: FdLedgerAccountItem[];
  consolidated: {
    accountsCount: number;
    totalDepositAmount: number;
    totalMaturityAmount: number;
    openingBalance: number;
    openingPrincipalBalance?: number;
    openingInterestBalance?: number;
    periodTotalDebit: number;
    periodTotalCredit: number;
    closingBalance: number;
    transactions: FdLedgerTxItem[];
  };
}

interface FdLedgerCustomerOption {
  customerID: number;
  cifNo: string;
  legacyCustomerNo?: string;
  customerName: string;
  customerNameEng?: string;
  nickName?: string;
  mobileNo: string;
  fdCount: number;
  totalDepositAmount: number;
  accountNumbers: string[];
  schemeNames: string[];
}

interface FdLedgerAccountOption {
  fdAccountID: number;
  customerID: number;
  fdSchemeID: number;
  schemeName: string;
  accountNo: string;
  legacyAccountNumber?: string;
  receiptNo?: string;
  depositAmount: number;
  maturityAmount: number;
  status: string;
  openingDate: string;
  customerName: string;
  customerNameEng?: string;
  nickName?: string;
  cifNo: string;
  legacyCustomerNo?: string;
  mobileNo: string;
}

const FD_LEDGER_MAX_OPTIONS = 200;

const FdLedgerCappedMenuList = (props: any) => {
  const { children } = props;
  const inputValue = props.selectProps?.inputValue || '';
  const [visibleCount, setVisibleCount] = useState(FD_LEDGER_MAX_OPTIONS);

  useEffect(() => {
    setVisibleCount(FD_LEDGER_MAX_OPTIONS);
  }, [inputValue]);

  const totalCount = Array.isArray(children) ? children.length : 0;
  const isCapped = Array.isArray(children) && totalCount > visibleCount;
  const cappedChildren = isCapped ? children.slice(0, visibleCount) : children;

  return (
    <components.MenuList {...props}>
      {cappedChildren}
      {isCapped && (
        <div
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          className="sticky bottom-0 bg-amber-50 border-t border-amber-200 px-2 py-1 text-[10px] text-amber-900 flex flex-wrap items-center justify-between gap-1.5 z-10"
        >
          <span className="font-semibold">
            एकूण <b>{totalCount}</b> पैकी पहिल्या <b>{visibleCount}</b> नोंदी
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setVisibleCount((prev) => prev + 200);
              }}
              className="px-1.5 py-0.5 bg-primary text-white rounded text-[10px] font-bold cursor-pointer"
            >
              +२०० दाखवा
            </button>
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setVisibleCount(totalCount);
              }}
              className="px-1.5 py-0.5 bg-white text-slate-700 border border-slate-300 rounded text-[10px] font-bold cursor-pointer"
            >
              सर्व ({totalCount})
            </button>
          </div>
        </div>
      )}
    </components.MenuList>
  );
};

const FD_LEDGER_SELECT_COMPONENTS = { MenuList: FdLedgerCappedMenuList };

interface CustomerLedgerData {
  customerID: number;
  cifNo: string;
  legacyCustomerNo?: string;
  customerName: string;
  mobileNo: string;
  address: string;
  branchName: string;
  isAllCustomers?: boolean;
  selectedSchemeId?: number;
  selectedSchemeName?: string;
  totalFDAccountsCount: number;
  totalPrincipalInvested: number;
  totalMaturityValue: number;
  totalOpeningBalance?: number;
  totalOpeningPrincipalBalance?: number;
  totalOpeningInterestBalance?: number;
  totalPeriodDebit?: number;
  totalPeriodCredit?: number;
  totalClosingBalance?: number;
  fromDate?: string;
  toDate?: string;
  accounts: FdLedgerAccountItem[];
  schemeGroups?: FdSchemeLedgerGroup[];
}

interface FdCustomerSummaryAccountItem {
  fdAccountID: number;
  accountNo: string;
  legacyAccountNumber?: string;
  depositAmount: number;
  interestRate: number;
  openingDate: string;
  maturityDate: string;
  maturityAmount: number;
  status: string;
  schemeName: string;
}

interface FdCustomerSummaryRow {
  srNo: number;
  customerID: number;
  cifNo: string;
  accountNo: string;
  customerName: string;
  mobileNo: string;
  depositAmount: number;
  maturityAmount: number;
  fdCount: number;
  accounts: FdCustomerSummaryAccountItem[];
}

interface FdReportsProps {
  onNavigate?: (tab: string, params?: any) => void;
  onBack?: () => void;
  onClose?: () => void;
}

const fmtCurrency = (n: number | null | undefined) => {
  return (n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
};

export default function FdReports({ onNavigate, onClose }: FdReportsProps) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);

  const [reportType, setReportType] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('reportType') || 'Register';
  });

  const [paperSize, setPaperSize] = useState<CbsPaperSize>(() => {
    return reportType === 'CustomerSummary' ? 'a4-portrait' : 'a4-landscape';
  });
  const [signatureTier, setSignatureTier] = useState<CbsSignatureTier>('3-tier');

  // QuestPDF Viewer State (Phase 2: 7 Registers + CustomerSummary)
  const [screenMode, setScreenMode] = useState<'pdf' | 'interactive'>('pdf');
  const [pdfPaperPreset, setPdfPaperPreset] = useState<CbsPaperPreset>(() =>
    reportType === 'CustomerSummary' ? 'a4-portrait' : 'a4-landscape'
  );
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>('FdReport.pdf');
  const [pdfLoading, setPdfLoading] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfReloadTick, setPdfReloadTick] = useState<number>(0);
  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  const [branches, setBranches] = useState<any[]>([]);
  const [schemes, setSchemes] = useState<any[]>([]);
  const [selectedSchemeId, setSelectedSchemeId] = useState<number>(0);
  const [selectedCustomerID, setSelectedCustomerID] = useState<number>(0);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);

  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId = typeof effectiveBranch === 'number' && effectiveBranch > 0
    ? effectiveBranch
    : (isHOUser ? 0 : (user?.branchID || 1));
  const [branchID, setBranchID] = useState<number>(initialBranchId);

  const [data, setData] = useState<FdAccountReportRow[]>([]);
  const [voucherPassingData, setVoucherPassingData] = useState<FdVoucherPassingRow[]>([]);
  const [deletedEntriesData, setDeletedEntriesData] = useState<FdDeletedEntryRow[]>([]);
  const [renewedData, setRenewedData] = useState<FdRenewedReportRow[]>([]);
  const [renewalAllDates, setRenewalAllDates] = useState<boolean>(true);
  const [renewalTypeFilter, setRenewalTypeFilter] = useState<string>('ALL');
  const [renewalPassingFilter, setRenewalPassingFilter] = useState<string>('ALL');
  const [renewalColumnMode, setRenewalColumnMode] = useState<'compact' | 'full'>('compact');
  const getLocalTodayStr = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const initialCbsDateStr = user?.businessDate ? user.businessDate.split('T')[0] : getLocalTodayStr();
  const [hasSyncedCbsDate, setHasSyncedCbsDate] = useState<boolean>(Boolean(user?.businessDate));

  const [fromDate, setFromDate] = useState<string>(() => `${initialCbsDateStr.slice(0, 7)}-01`);
  const [toDate, setToDate] = useState<string>(() => initialCbsDateStr);
  const [voucherPassingStatus, setVoucherPassingStatus] = useState<string>('ALL');

  const [customerSummaryData, setCustomerSummaryData] = useState<FdCustomerSummaryRow[]>([]);
  const [asOfDate, setAsOfDate] = useState<string>(() => initialCbsDateStr);
  const [outstandingSourceFilter, setOutstandingSourceFilter] = useState<'ALL' | 'OPENING_BALANCE' | 'NEW_ONLY'>('ALL');
  const [includeAllOpeningHistory, setIncludeAllOpeningHistory] = useState<boolean>(false);
  const [migratedUseAsOfDate, setMigratedUseAsOfDate] = useState<boolean>(false);
  const [migratedOnlyLiveAsOf, setMigratedOnlyLiveAsOf] = useState<boolean>(true);
  const [includePriorMaturedDue, setIncludePriorMaturedDue] = useState<boolean>(true);

  const quickDatePresets = useMemo(() => {
    const baseStr = user?.businessDate ? user.businessDate.split('T')[0] : getLocalTodayStr();
    const parts = baseStr.split('-').map((n) => parseInt(n, 10));
    const y = Number.isFinite(parts[0]) ? parts[0] : new Date().getFullYear();
    const m = Number.isFinite(parts[1]) ? parts[1] : (new Date().getMonth() + 1);
    const fyStartYear = m >= 4 ? y : y - 1;
    return {
      cbsToday: baseStr,
      prevFyEnd: `${fyStartYear}-03-31`,
      fyOpening: `${fyStartYear}-04-01`
    };
  }, [user?.businessDate]);

  useEffect(() => {
    if (user?.businessDate && !hasSyncedCbsDate) {
      const bDate = user.businessDate.split('T')[0];
      setFromDate(`${bDate.slice(0, 7)}-01`);
      setToDate(bDate);
      setAsOfDate(bDate);
      setHasSyncedCbsDate(true);
    }
  }, [user?.businessDate, hasSyncedCbsDate]);
  const [expandedCustomerIds, setExpandedCustomerIds] = useState<number[]>([]);
  const [summaryViewMode, setSummaryViewMode] = useState<'DualColumn' | 'Detailed'>('DualColumn');

  const [customerLedger, setCustomerLedger] = useState<CustomerLedgerData | null>(null);
  const [selectedLedgerFdAccountId, setSelectedLedgerFdAccountId] = useState<number>(0);
  const [savedSingleFdAccountId, setSavedSingleFdAccountId] = useState<number>(0);
  const [ledgerViewMode, setLedgerViewMode] = useState<'single' | 'consolidated'>('single');
  const [ledgerFullHistory, setLedgerFullHistory] = useState<boolean>(true);
  const ledgerRequestSeqRef = useRef<number>(0);
  const [ledgerCustomerOptions, setLedgerCustomerOptions] = useState<FdLedgerCustomerOption[]>([]);
  const [ledgerAccountOptions, setLedgerAccountOptions] = useState<FdLedgerAccountOption[]>([]);
  const [ledgerOptionsError, setLedgerOptionsError] = useState<string>('');
  const [ledgerSearchInput, setLedgerSearchInput] = useState<string>('');
  const [ledgerTotalAvailableAccounts, setLedgerTotalAvailableAccounts] = useState<number>(0);
  const [ledgerTotalAvailableDeposit, setLedgerTotalAvailableDeposit] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');

  const classifyFdLedgerTxAmounts = (tx: {
    debit?: number;
    credit?: number;
    amount?: number;
    debitCredit?: string;
    transactionType?: string;
    voucherNo?: string;
    narration?: string;
  }) => {
    const amt = Math.abs(Number(tx.amount || 0));
    let dr = Number(tx.debit || 0);
    let cr = Number(tx.credit || 0);
    const tt = (tx.transactionType || '').toLowerCase();
    const vn = (tx.voucherNo || '').toLowerCase();
    const narr = (tx.narration || '').toLowerCase();

    if (dr === 0 && cr === 0 && amt > 0) {
      const drcr = (tx.debitCredit || '').trim();
      const isDr =
        drcr === 'Dr' ||
        tt.includes('close') ||
        tt.includes('payout') ||
        tt.includes('withdraw') ||
        tt.includes('matur') ||
        vn.includes('preclose') ||
        vn.includes('pmt') ||
        vn.includes('clo');
      if (isDr) dr = amt;
      else cr = amt;
    }

    const isInterestPosting =
      cr > 0 &&
      (tt.includes('accrual') ||
        tt.includes('interest_cap') ||
        tt === 'mis_interest' ||
        tt.includes('interest_post') ||
        vn.startsWith('jv-fd-int-') ||
        (tt.includes('interest') && !tt.includes('payout') && !tt.includes('close')));

    const isInterestReturnOrMis =
      dr > 0 &&
      (tt === 'mis_payout' ||
        tt.includes('interest_payout') ||
        tt.includes('interest_return') ||
        tt.includes('interest_reversal') ||
        vn.startsWith('jv-mis-') ||
        vn.startsWith('pay-fd-int-') ||
        narr.includes('मासिक व्याज'));

    return {
      principalDr: isInterestReturnOrMis ? 0 : dr,
      principalCr: isInterestPosting ? 0 : cr,
      interestPosted: isInterestPosting ? cr : 0,
      interestPaid: isInterestReturnOrMis ? dr : 0,
      rawDr: dr,
      rawCr: cr
    };
  };

  const handleReportTypeChange = (nextType: string) => {
    setReportType(nextType);
    const nextSize = nextType === 'CustomerSummary' ? 'a4-portrait' : 'a4-landscape';
    setPaperSize(nextSize);
    setPdfPaperPreset(nextSize as CbsPaperPreset);
    setScreenMode('pdf');
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('reportType', nextType);
      window.history.replaceState({}, '', url.toString());
    } catch (e) {
      // ignore in environments without full window.location
    }
  };

  useEffect(() => {
    const handleUrlChange = () => {
      const params = new URLSearchParams(window.location.search);
      const rt = params.get('reportType');
      if (rt && rt !== reportType) {
        setReportType(rt);
        if (rt === 'CustomerSummary') {
          setPaperSize('a4-portrait');
        } else {
          setPaperSize('a4-landscape');
        }
      }
    };
    handleUrlChange();
    window.addEventListener('popstate', handleUrlChange);
    return () => window.removeEventListener('popstate', handleUrlChange);
  }, []);

  useEffect(() => {
    fetchBranches();
    fetchSansthaDetail();
  }, []);

  useEffect(() => {
    fetchSchemes(branchID);
  }, [branchID]);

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

  const fetchSchemes = async (targetBranchId?: number) => {
    const activeBranch = targetBranchId !== undefined ? targetBranchId : branchID;
    try {
      const res = await axios.get('/api/FdSchemes', {
        params: activeBranch > 0 ? { branchId: activeBranch } : { includeAll: true }
      });
      const list = filterSchemesForBranch(Array.isArray(res.data) ? res.data : [], activeBranch);
      setSchemes(list);
      if (selectedSchemeId > 0 && !list.some((s: any) => Number(s.fdSchemeID) === Number(selectedSchemeId))) {
        setSelectedSchemeId(0);
        setSelectedLedgerFdAccountId(0);
        setSavedSingleFdAccountId(0);
      }
    } catch (err) {
      console.error('Error fetching schemes', err);
    }
  };

  const fetchLedgerCustomerOptions = async (bId: number, schemeId: number) => {
    setLedgerOptionsError('');
    try {
      const res = await axios.get('/api/Reports/fd-ledger-options', {
        params: {
          branchID: bId > 0 ? bId : undefined,
          fdSchemeID: schemeId > 0 ? schemeId : undefined
        }
      });
      const d = res.data;
      const list: FdLedgerCustomerOption[] = Array.isArray(d?.customers) ? d.customers : [];
      const accList: FdLedgerAccountOption[] = Array.isArray(d?.accounts) ? d.accounts : [];
      setLedgerCustomerOptions(list);
      setLedgerAccountOptions(accList);
      setLedgerTotalAvailableAccounts(Number(d?.totalAccountsCount ?? accList.length));
      setLedgerTotalAvailableDeposit(Number(d?.totalDepositAmount ?? 0));

      // If currently selected specific customer does not hold any FD under this scheme, clear selection
      if (selectedCustomerID > 0 && !list.some((c) => c.customerID === selectedCustomerID)) {
        setSelectedCustomerID(0);
        setSelectedLedgerFdAccountId(0);
        setSavedSingleFdAccountId(0);
        setCustomerLedger(null);
      }
    } catch (err: any) {
      console.error('Error fetching FD ledger options', err);
      const status = err?.response?.status;
      const msg =
        status === 404
          ? 'बॅकएंड API सर्व्हर (Port 5242) जुन्या आवृत्तीवर चालू आहे — नवीन /api/Reports/fd-ledger-options साठी API सर्व्हर रीस्टार्ट आवश्यक आहे.'
          : err?.response?.data?.message || 'ठेव प्रकारानुसार खातेदार यादी लोड करताना त्रुटी आली.';
      setLedgerOptionsError(msg);
      setLedgerCustomerOptions([]);
      setLedgerAccountOptions([]);
      setLedgerTotalAvailableAccounts(0);
      setLedgerTotalAvailableDeposit(0);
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

  useEffect(() => {
    if (reportType === 'MemberLedger') {
      fetchLedgerCustomerOptions(branchID, selectedSchemeId);
    }
  }, [reportType, branchID, selectedSchemeId]);

  useEffect(() => {
    if (reportType === 'MemberLedger') {
      if (selectedCustomerID === -1 || selectedCustomerID > 0) {
        fetchCustomerLedgerData(selectedCustomerID);
      } else {
        setCustomerLedger(null);
      }
    } else if (reportType !== 'AccrualProvision') {
      fetchReportData();
    }
  }, [reportType, branchID, selectedSchemeId, selectedCustomerID, fromDate, toDate, ledgerFullHistory, asOfDate, voucherPassingStatus, renewalAllDates, renewalTypeFilter, renewalPassingFilter, outstandingSourceFilter, includeAllOpeningHistory, migratedUseAsOfDate, migratedOnlyLiveAsOf, includePriorMaturedDue]);

  const fetchReportData = async () => {
    setLoading(true);
    try {
      if (reportType === 'CustomerSummary') {
        const res = await axios.get('/api/Reports/fd-customer-summary', {
          params: {
            branchID: branchID > 0 ? branchID : undefined,
            asOfDate: asOfDate || undefined
          }
        });
        setCustomerSummaryData(res.data?.data || []);
      } else if (reportType === 'VoucherPassing') {
        const res = await axios.get('/api/Reports/fd-voucher-passing', {
          params: {
            branchId: branchID > 0 ? branchID : undefined,
            fromDate: fromDate || undefined,
            toDate: toDate || undefined,
            status: voucherPassingStatus !== 'ALL' ? voucherPassingStatus : undefined
          }
        });
        setVoucherPassingData(res.data || []);
      } else if (reportType === 'DeletedEntries') {
        const res = await axios.get('/api/Reports/fd-deleted-entries', {
          params: {
            branchId: branchID > 0 ? branchID : undefined,
            fromDate: fromDate || undefined,
            toDate: toDate || undefined
          }
        });
        setDeletedEntriesData(res.data || []);
      } else if (reportType === 'RenewedFD') {
        const res = await axios.get('/api/Reports/fd-renewed', {
          params: {
            branchID: branchID > 0 ? branchID : undefined,
            fdSchemeID: selectedSchemeId > 0 ? selectedSchemeId : undefined,
            fromDate: renewalAllDates ? undefined : (fromDate || undefined),
            toDate: renewalAllDates ? undefined : (toDate || undefined),
            renewalType: renewalTypeFilter !== 'ALL' ? renewalTypeFilter : undefined,
            passingStatus: renewalPassingFilter !== 'ALL' ? renewalPassingFilter : undefined
          }
        });
        setRenewedData(Array.isArray(res.data) ? res.data : []);
      } else {
        let endpoint = '/api/Reports/fd-register';
        if (reportType === 'Outstanding') endpoint = '/api/Reports/fd-outstanding';
        if (reportType === 'MaturityDue') endpoint = '/api/Reports/fd-maturity-due';
        if (reportType === 'MigratedFD') endpoint = '/api/Reports/fd-migrated';

        const params: Record<string, any> = {
          branchID: branchID > 0 ? branchID : undefined,
          fdSchemeID: selectedSchemeId > 0 ? selectedSchemeId : undefined
        };

        if (reportType === 'Outstanding') {
          params.asOfDate = asOfDate || undefined;
          params.sourceFilter = outstandingSourceFilter;
          params.includeAllOpeningHistory = outstandingSourceFilter === 'OPENING_BALANCE' ? includeAllOpeningHistory : false;
        } else if (reportType === 'MigratedFD') {
          if (migratedUseAsOfDate) {
            params.asOfDate = asOfDate || undefined;
            params.onlyLiveAsOfDate = migratedOnlyLiveAsOf;
          }
        } else if (reportType === 'MaturityDue' || reportType === 'Register') {
          params.fromDate = fromDate;
          params.toDate = toDate;
          if (reportType === 'MaturityDue') {
            params.includeOverdueMatured = includePriorMaturedDue;
          }
        }

        const res = await axios.get(endpoint, { params });
        setData(res.data || []);
      }
    } catch (err) {
      console.error('Error fetching FD report data', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchCustomerLedgerData = async (customerId: number) => {
    const reqSeq = ++ledgerRequestSeqRef.current;
    setLoading(true);
    try {
      const isAllMode = customerId === -1;
      const res = await axios.get('/api/Reports/fd-ledger-statement', {
        params: {
          branchID: branchID > 0 ? branchID : undefined,
          fdSchemeID: selectedSchemeId > 0 ? selectedSchemeId : undefined,
          customerID: !isAllMode && customerId > 0 ? customerId : undefined,
          fromDate: ledgerFullHistory ? undefined : (fromDate || undefined),
          toDate: toDate || undefined
        }
      });
      if (reqSeq !== ledgerRequestSeqRef.current) return;
      const d = res.data;
      if (d) {
        const accounts: FdLedgerAccountItem[] = Array.isArray(d.accounts) ? d.accounts : [];
        const schemeGroups: FdSchemeLedgerGroup[] = Array.isArray(d.schemeGroups) ? d.schemeGroups : [];
        setCustomerLedger({
          customerID: d.customerID || 0,
          cifNo: d.cifNo || d.memberCode || '',
          legacyCustomerNo: d.legacyCustomerNo,
          customerName: d.customerName || d.memberName || '',
          mobileNo: d.mobileNo || '',
          address: d.address || '',
          branchName: d.branchName || '',
          isAllCustomers: Boolean(d.isAllCustomers ?? isAllMode),
          selectedSchemeId: d.selectedSchemeId ?? selectedSchemeId,
          selectedSchemeName: d.selectedSchemeName || 'सर्व ठेव प्रकार',
          totalFDAccountsCount: d.totalFDAccountsCount ?? accounts.length,
          totalPrincipalInvested: Number(d.totalPrincipalInvested ?? accounts.reduce((sum, a) => sum + (Number(a.depositAmount) || 0), 0)),
          totalMaturityValue: Number(d.totalMaturityValue ?? accounts.reduce((sum, a) => sum + (Number(a.maturityAmount) || 0), 0)),
          totalOpeningBalance: Number(d.totalOpeningBalance ?? schemeGroups.reduce((sum, g) => sum + (Number(g.openingBalance) || 0), 0)),
          totalOpeningPrincipalBalance: Number(d.totalOpeningPrincipalBalance ?? schemeGroups.reduce((sum, g) => sum + (Number(g.openingPrincipalBalance ?? g.openingBalance) || 0), 0)),
          totalOpeningInterestBalance: Number(d.totalOpeningInterestBalance ?? schemeGroups.reduce((sum, g) => sum + (Number(g.openingInterestBalance) || 0), 0)),
          totalPeriodDebit: Number(d.totalPeriodDebit ?? schemeGroups.reduce((sum, g) => sum + (Number(g.periodTotalDebit) || 0), 0)),
          totalPeriodCredit: Number(d.totalPeriodCredit ?? schemeGroups.reduce((sum, g) => sum + (Number(g.periodTotalCredit) || 0), 0)),
          totalClosingBalance: Number(d.totalClosingBalance ?? schemeGroups.reduce((sum, g) => sum + (Number(g.closingBalance) || 0), 0)),
          fromDate: d.fromDate,
          toDate: d.toDate,
          accounts,
          schemeGroups
        });
      } else {
        setCustomerLedger(null);
      }
    } catch (err) {
      if (reqSeq !== ledgerRequestSeqRef.current) return;
      console.error('Error fetching FD customer ledger', err);
      setCustomerLedger(null);
    } finally {
      if (reqSeq === ledgerRequestSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const ledgerViewData = useMemo(() => {
    if (!customerLedger) return null;

    const baseGroups: FdSchemeLedgerGroup[] =
      customerLedger.schemeGroups && customerLedger.schemeGroups.length > 0
        ? customerLedger.schemeGroups
        : [{
            fdSchemeID: 0,
            schemeName: customerLedger.selectedSchemeName || 'मुदत ठेव',
            accountsCount: customerLedger.accounts.length,
            totalDepositAmount: customerLedger.totalPrincipalInvested,
            totalMaturityAmount: customerLedger.totalMaturityValue,
            openingBalance: customerLedger.totalOpeningBalance ?? 0,
            openingPrincipalBalance: customerLedger.totalOpeningPrincipalBalance ?? customerLedger.totalOpeningBalance ?? 0,
            openingInterestBalance: customerLedger.totalOpeningInterestBalance ?? 0,
            periodTotalDebit: customerLedger.totalPeriodDebit ?? 0,
            periodTotalCredit: customerLedger.totalPeriodCredit ?? 0,
            closingBalance: customerLedger.totalClosingBalance ?? 0,
            accounts: customerLedger.accounts,
            consolidated: {
              accountsCount: customerLedger.accounts.length,
              totalDepositAmount: customerLedger.totalPrincipalInvested,
              totalMaturityAmount: customerLedger.totalMaturityValue,
              openingBalance: customerLedger.totalOpeningBalance ?? 0,
              openingPrincipalBalance: customerLedger.totalOpeningPrincipalBalance ?? customerLedger.totalOpeningBalance ?? 0,
              openingInterestBalance: customerLedger.totalOpeningInterestBalance ?? 0,
              periodTotalDebit: customerLedger.totalPeriodDebit ?? 0,
              periodTotalCredit: customerLedger.totalPeriodCredit ?? 0,
              closingBalance: customerLedger.totalClosingBalance ?? 0,
              transactions: []
            }
          }];

    const hasValidReceiptFilter =
      ledgerViewMode === 'single' &&
      selectedLedgerFdAccountId > 0 &&
      customerLedger.accounts.some((a) => a.fdAccountID === selectedLedgerFdAccountId);

    const visibleGroups = baseGroups
      .map((grp) => {
        const visibleAccounts = hasValidReceiptFilter
          ? grp.accounts.filter((a) => a.fdAccountID === selectedLedgerFdAccountId)
          : grp.accounts;

        if (visibleAccounts.length === 0) return null;

        const isSingle = ledgerViewMode === 'single';
        const displayCount = isSingle
          ? visibleAccounts.length
          : (grp.consolidated?.accountsCount ?? grp.accountsCount);
        const displayDeposit = isSingle
          ? visibleAccounts.reduce((s, a) => s + Number(a.depositAmount || 0), 0)
          : (grp.consolidated?.totalDepositAmount ?? grp.totalDepositAmount);
        const displayOpening = isSingle
          ? visibleAccounts.reduce((s, a) => s + Number(a.openingBalance ?? 0), 0)
          : (grp.consolidated?.openingBalance ?? grp.openingBalance);
        const displayDebit = isSingle
          ? visibleAccounts.reduce((s, a) => s + Number(a.periodTotalDebit ?? 0), 0)
          : (grp.consolidated?.periodTotalDebit ?? grp.periodTotalDebit);
        const displayCredit = isSingle
          ? visibleAccounts.reduce((s, a) => s + Number(a.periodTotalCredit ?? 0), 0)
          : (grp.consolidated?.periodTotalCredit ?? grp.periodTotalCredit);
        const displayClosing = isSingle
          ? visibleAccounts.reduce((s, a) => s + Number(a.closingBalance ?? a.depositAmount ?? 0), 0)
          : (grp.consolidated?.closingBalance ?? grp.closingBalance);

        return {
          ...grp,
          visibleAccounts,
          displayCount,
          displayDeposit,
          displayOpening,
          displayDebit,
          displayCredit,
          displayClosing
        };
      })
      .filter((g): g is NonNullable<typeof g> => g !== null);

    const accountsCount = visibleGroups.reduce((s, g) => s + g.displayCount, 0);
    const totalPrincipal = visibleGroups.reduce((s, g) => s + g.displayDeposit, 0);
    const totalOpening = visibleGroups.reduce((s, g) => s + g.displayOpening, 0);
    const totalDebit = visibleGroups.reduce((s, g) => s + g.displayDebit, 0);
    const totalCredit = visibleGroups.reduce((s, g) => s + g.displayCredit, 0);
    const totalClosing = visibleGroups.reduce((s, g) => s + g.displayClosing, 0);
    const activeSingleAccount =
      hasValidReceiptFilter && visibleGroups.length === 1 && visibleGroups[0].visibleAccounts.length === 1
        ? visibleGroups[0].visibleAccounts[0]
        : null;

    return {
      visibleGroups,
      summary: {
        accountsCount,
        totalPrincipal,
        totalOpening,
        totalDebit,
        totalCredit,
        totalClosing
      },
      activeSingleAccount
    };
  }, [customerLedger, ledgerViewMode, selectedLedgerFdAccountId]);

  const filteredData = data
    .filter((row) => {
      if (selectedSchemeId > 0 && row.fdSchemeID && row.fdSchemeID !== selectedSchemeId) return false;
      if (!searchTerm.trim()) return true;
      const term = searchTerm.toLowerCase().trim();
      return (
        (row.accountNo && row.accountNo.toLowerCase().includes(term)) ||
        (row.legacyAccountNumber && row.legacyAccountNumber.toLowerCase().includes(term)) ||
        (row.memberName && row.memberName.toLowerCase().includes(term)) ||
        (row.customerName && row.customerName.toLowerCase().includes(term)) ||
        (row.cifNo && row.cifNo.toLowerCase().includes(term)) ||
        (row.memberCode && row.memberCode.toLowerCase().includes(term)) ||
        (row.schemeName && row.schemeName.toLowerCase().includes(term)) ||
        (row.nomineeName && row.nomineeName.toLowerCase().includes(term))
      );
    })
    .sort((a, b) => (a.accountNo || '').localeCompare(b.accountNo || '') || (a.fdAccountID - b.fdAccountID));

  const filteredVoucherPassing = voucherPassingData.filter((r) => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase().trim();
    return (
      (r.voucherNo && r.voucherNo.toLowerCase().includes(term)) ||
      (r.accountNo && r.accountNo.toLowerCase().includes(term)) ||
      (r.customerName && r.customerName.toLowerCase().includes(term)) ||
      (r.customerCode && r.customerCode.toLowerCase().includes(term)) ||
      (r.transactionType && r.transactionType.toLowerCase().includes(term)) ||
      (r.scrollNo && r.scrollNo.toString().includes(term))
    );
  });

  const filteredDeletedEntries = deletedEntriesData.filter((r) => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase().trim();
    return (
      (r.accountNo && r.accountNo.toLowerCase().includes(term)) ||
      (r.voucherNo && r.voucherNo.toLowerCase().includes(term)) ||
      (r.deleteType && r.deleteType.toLowerCase().includes(term)) ||
      (r.deletedBy && r.deletedBy.toLowerCase().includes(term)) ||
      (r.reasonOrDetails && r.reasonOrDetails.toLowerCase().includes(term))
    );
  });

  const totalDepositSum = filteredData.reduce((s, r) => s + (r.depositAmount || 0), 0);
  const totalOutstandingWithInterestSum = filteredData.reduce((s, r) => s + (r.totalOutstandingWithInterest ?? r.depositAmount ?? 0), 0);
  const totalPostedInterestSum = filteredData.reduce((s, r) => s + (r.postedInterest || 0), 0);
  const totalMaturitySum = filteredData.reduce((s, r) => s + (r.maturityAmount || 0), 0);
  const totalLegacyAccruedSum = filteredData.reduce((s, r) => s + (r.legacyAccruedInt || 0), 0);
  const totalVoucherPassingSum = filteredVoucherPassing.reduce((s, r) => s + (r.totalAmount || 0), 0);
  const totalDeletedSum = filteredDeletedEntries.reduce((s, r) => s + (r.amount || 0), 0);

  const filteredCustomerSummary = customerSummaryData.filter((row) => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase().trim();
    return (
      (row.cifNo && row.cifNo.toLowerCase().includes(term)) ||
      (row.accountNo && row.accountNo.toLowerCase().includes(term)) ||
      (row.customerName && row.customerName.toLowerCase().includes(term)) ||
      (row.mobileNo && row.mobileNo.toLowerCase().includes(term))
    );
  });

  const totalCustomerSummaryDeposit = filteredCustomerSummary.reduce((s, r) => s + (r.depositAmount || 0), 0);
  const totalCustomerSummaryMaturity = filteredCustomerSummary.reduce((s, r) => s + (r.maturityAmount || 0), 0);
  const totalCustomerSummaryFdCount = filteredCustomerSummary.reduce((s, r) => s + (r.fdCount || 0), 0);

  const filteredRenewedData = renewedData.filter((row) => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase().trim();
    return (
      (row.customerName && row.customerName.toLowerCase().includes(term)) ||
      (row.cifNo && row.cifNo.toLowerCase().includes(term)) ||
      (row.legacyCustomerNo && row.legacyCustomerNo.toLowerCase().includes(term)) ||
      (row.oldReceiptNo && row.oldReceiptNo.toLowerCase().includes(term)) ||
      (row.oldLegacyAccountNumber && row.oldLegacyAccountNumber.toLowerCase().includes(term)) ||
      (row.oldAccountNo && row.oldAccountNo.toLowerCase().includes(term)) ||
      (row.newReceiptNo && row.newReceiptNo.toLowerCase().includes(term)) ||
      (row.newLegacyAccountNumber && row.newLegacyAccountNumber.toLowerCase().includes(term)) ||
      (row.newAccountNo && row.newAccountNo.toLowerCase().includes(term)) ||
      (row.voucherNo && row.voucherNo.toLowerCase().includes(term)) ||
      (row.oldSchemeName && row.oldSchemeName.toLowerCase().includes(term)) ||
      (row.newSchemeName && row.newSchemeName.toLowerCase().includes(term))
    );
  });

  const totalRenewedOldDeposit = filteredRenewedData.reduce((s, r) => s + (r.oldDepositAmount || 0), 0);
  const totalRenewedReinvestedInt = filteredRenewedData.reduce((s, r) => s + (r.reinvestedInterest || 0), 0);
  const totalRenewedPaidOutInt = filteredRenewedData.reduce((s, r) => s + (r.interestPaidOut || 0), 0);
  const totalRenewedNewDeposit = filteredRenewedData.reduce((s, r) => s + (r.newDepositAmount || 0), 0);
  const totalRenewedNewMaturity = filteredRenewedData.reduce((s, r) => s + (r.newMaturityAmount || 0), 0);

  const getReportTitle = () => {
    switch (reportType) {
      case 'CustomerSummary': return 'मुदतबंद ठेव यादी (ग्राहक-निहाय एकत्रित ठेवी)';
      case 'Register': return 'मुदत ठेव नोंदवही';
      case 'Outstanding': return 'मुदत ठेव बाकी अहवाल';
      case 'MaturityDue': return 'मुदतपूर्ती देय अहवाल';
      case 'MemberLedger': return 'मुदत ठेव खातावणी विवरणपत्र';
      case 'VoucherPassing': return 'मुदत ठेव व्हाउचर पासिंग अहवाल';
      case 'DeletedEntries': return 'मुदत ठेव थेट रद्द नोंदी व रोलबॅक अहवाल';
      case 'MigratedFD': return 'स्थलांतरित मुदत ठेव (FD) यादी अहवाल';
      case 'RenewedFD': return 'मुदत ठेव नूतनीकरण अहवाल (Renewed FD Receipts)';
      default: return 'मुदत ठेव अहवाल';
    }
  };

  const getReportSubtitle = () => {
    switch (reportType) {
      case 'CustomerSummary': return 'Customer-wise Fixed Deposit Summary';
      case 'Register': return 'Fixed Deposit Register';
      case 'Outstanding': return 'Fixed Deposit Outstanding Report';
      case 'MaturityDue': return 'Fixed Deposit Maturity Due Report';
      case 'MemberLedger': return 'Customer-wise Fixed Deposit Account Ledger';
      case 'VoucherPassing': return 'Fixed Deposit Voucher Passing Report';
      case 'DeletedEntries': return 'Fixed Deposit Deleted Entries & Rollback Audit';
      case 'MigratedFD': return 'Migrated Fixed Deposit Accounts Report';
      case 'RenewedFD': return 'Fixed Deposit Renewed Receipts Register (Old Receipt -> New Receipt)';
      default: return 'Fixed Deposit Report';
    }
  };

  const getPeriodText = () => {
    switch (reportType) {
      case 'CustomerSummary':
        return `दि. ${formatDisplayDate(asOfDate)} अखेर`;
      case 'Outstanding': {
        const srcText =
          outstandingSourceFilter === 'OPENING_BALANCE'
            ? includeAllOpeningHistory
              ? ' • संपूर्ण ओपनिंग बॅलन्स यादी (बंद झालेल्यांसह)'
              : ' • ओपनिंग बॅलन्स यादी (शिल्लक)'
            : outstandingSourceFilter === 'NEW_ONLY'
            ? ' • फक्त नवीन खाती'
            : ' • सर्व खाती';
        return `दि. ${formatDisplayDate(asOfDate)} अखेर मुदत ठेव बाकी स्थिती${srcText}`;
      }
      case 'RenewedFD':
        return renewalAllDates
          ? 'संपूर्ण कालावधी (आजवर नूतनीकरण झालेल्या सर्व ठेव पावत्या)'
          : `नूतनीकरण कालावधी: दि. ${formatDisplayDate(fromDate)} ते दि. ${formatDisplayDate(toDate)}`;
      case 'Register':
      case 'MaturityDue':
      case 'VoucherPassing':
      case 'DeletedEntries':
        return `दि. ${formatDisplayDate(fromDate)} ते दि. ${formatDisplayDate(toDate)}`;
      case 'MigratedFD':
        return migratedUseAsOfDate
          ? `दि. ${formatDisplayDate(asOfDate)} अखेर स्थलांतरित मुदत ठेव यादी (${migratedOnlyLiveAsOf ? 'शिल्लक खाती' : 'सर्व नोंदी'})`
          : 'स्थलांतरित मुदत ठेव खाती यादी (संपूर्ण आरंभिक शिल्लक)';
      case 'MemberLedger': {
        const periodLabel = customerLedger?.fromDate
          ? `${formatDisplayDate(customerLedger.fromDate)} ते ${formatDisplayDate(customerLedger.toDate || toDate)}`
          : `ठेव तारखेपासून ते ${formatDisplayDate(customerLedger?.toDate || toDate)} (संपूर्ण इतिहास)`;
        return customerLedger
          ? customerLedger.isAllCustomers
            ? `${customerLedger.customerName} | कालावधी: ${periodLabel}`
            : `ग्राहक: ${customerLedger.customerName} (${customerLedger.cifNo || '-'}) | कालावधी: ${periodLabel}`
          : 'कृपया ठेव प्रकार व खातेदार / सर्व खाती निवडा';
      }
      default:
        return `दिनांक: ${formatDisplayDate(new Date().toISOString())}`;
    }
  };

  const resolveOpeningBreakdown = (openingBalance?: number, openingPrincipal?: number, openingInterest?: number) => {
    const ob = Number(openingBalance ?? 0);
    const oi = Number(openingInterest ?? 0);
    const op = openingPrincipal !== undefined ? Number(openingPrincipal) : Math.max(0, ob - oi);
    return { ob, op, oi, hasSplit: oi > 0.009 };
  };

  const renderFdTxTypePill = (txType?: string, voucherNo?: string, isDebit?: boolean) => {
    const tt = (txType || '').toLowerCase();
    const vn = (voucherNo || '').toUpperCase();

    if (tt === 'opening' || (!isDebit && (vn.startsWith('JV-FD-OP-') || vn.startsWith('REC-FD-')))) {
      return (
        <span className="inline-block ml-1.5 px-1.5 py-0.2 rounded text-[9px] font-bold bg-amber-50 text-[#7C2418] border border-amber-200 align-middle">
          ठेव मुद्दल
        </span>
      );
    }
    if (vn === 'LEG-INT-MIG') {
      return (
        <span className="inline-block ml-1.5 px-1.5 py-0.2 rounded text-[9px] font-bold bg-amber-50 text-amber-800 border border-amber-200 align-middle">
          जुने व्याज
        </span>
      );
    }
    if (tt === 'accrual' || tt === 'interest_capitalized' || tt === 'closure_interest') {
      return (
        <span className="inline-block ml-1.5 px-1.5 py-0.2 rounded text-[9px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 align-middle">
          व्याज पोस्टिंग
        </span>
      );
    }
    return null;
  };

  const formatSafeFdNarration = (narration?: string, txType?: string, voucherNo?: string, accNo?: string, legacyNo?: string) => {
    const raw = (narration || txType || '').trim();
    const vn = (voucherNo || '').toUpperCase();
    const tt = (txType || '').toLowerCase();
    const leg = legacyNo ? ` (जुनी पावती: ${legacyNo})` : '';

    // 0. Monthly MIS Interest Credit & Payout Transfer (preserve (MM/YYYY) period tag cleanly)
    if (tt === 'mis_interest' || tt === 'mis_payout' || vn.includes('-MIS-') || raw.includes('मासिक व्याज')) {
      const narPeriod = raw.match(/\b(0?[1-9]|1[0-2])\/(\d{4})\b/);
      const vchPeriod = vn.match(/-MIS-BR\d+-(\d{4})(0[1-9]|1[0-2])-/);
      const periodTag = narPeriod
        ? ` (${narPeriod[1].padStart(2, '0')}/${narPeriod[2]})`
        : (vchPeriod ? ` (${vchPeriod[2]}/${vchPeriod[1]})` : '');
      if (tt === 'mis_interest' || raw.includes('मासिक व्याज जमा')) {
        return `मुदत ठेव मासिक व्याज जमा${periodTag}`;
      }
      return `मुदत ठेव मासिक व्याज ट्रान्सफर${periodTag}`;
    }

    // 1. Accrual / Interest credit
    if (
      tt === 'accrual' ||
      tt === 'closure_interest' ||
      tt === 'interest_capitalized' ||
      vn.includes('INT') ||
      vn.includes('PROV') ||
      raw.includes('व्याज जमा') ||
      raw.includes('व्याज तरतूद') ||
      raw.includes('Accrued Interest')
    ) {
      if (raw.includes('मुदतपूर्व') || vn.includes('PRECLOSE')) return 'मुदतपूर्व व्याज जमा';
      if (raw.includes('नूतनीकरण') || vn.includes('REN')) return 'नूतनीकरण मुदतपूर्ती व्याज जमा';
      if (raw.includes('मुदतपूर्ती') || vn.includes('MAT') || (tt === 'closure_interest' && vn.includes('CLOSE'))) return 'मुदतपूर्ती व्याज जमा';
      if (raw.includes('जुने व्याज') || vn.includes('LEG-INT') || (tt === 'accrual' && vn.includes('FD-OP'))) return `साचलेले जुने व्याज जमा${leg}`;
      return 'मुदत ठेव व्याज जमा';
    }

    // 2. Premature close payout
    if (
      tt.includes('premature') ||
      vn.includes('PRECLOSE') ||
      raw.includes('मुदतपूर्व बंद') ||
      raw.includes('Premature Close')
    ) {
      return 'मुदतपूर्व बंद परतावा';
    }

    // 3. Maturity close payout
    if (
      tt.includes('matur') ||
      vn.includes('MAT') ||
      vn.includes('CLOSE') ||
      raw.includes('मुदतपूर्ती बंद') ||
      raw.includes('मुदत समाप्ती') ||
      raw.includes('Maturity')
    ) {
      return 'मुदतपूर्ती परतावा';
    }

    // 4. Renewal
    if (tt.includes('renew') || vn.includes('REN') || raw.includes('नूतनीकरण') || raw.includes('Renewal')) {
      return 'मुदत ठेव नूतनीकरण';
    }

    // 5. Opening / Migration
    if (
      tt === 'opening' ||
      vn.includes('FD-OP') ||
      raw.includes('आरंभिक') ||
      raw.includes('Migration') ||
      raw.includes('खाते उघडले') ||
      raw.includes('Account Opened')
    ) {
      if (raw.includes('स्थलांतर') || raw.includes('Migration') || legacyNo || raw.includes('आरंभिक')) {
        return `आरंभिक मुदत ठेव जमा${leg}`;
      }
      return 'नवीन मुदत ठेव जमा';
    }

    // Fallback: strip english brackets, trailing account numbers, duration details
    let clean = raw
      .replace(/\s*\([^)]*\)/g, '')
      .replace(/\s*:\s*[0-9A-Za-z\-_]+/g, '')
      .replace(/-\s*कालावधी:[^,]*,?/, '')
      .replace(/पुनर्हिशोब व्याज:[^,]*,?/, '')
      .replace(/दंड कपात:[^,]*/, '')
      .trim();

    return clean || raw || 'मुदत ठेव व्यवहार';
  };

  const selectedBranchObj = branches.find(b => b.branchID === branchID);
  const activeBranchName = branchID > 0
    ? (selectedBranchObj ? selectedBranchObj.branchName : 'शाखा')
    : 'सर्व शाखा (All Branches)';

  const getHasData = () => {
    switch (reportType) {
      case 'CustomerSummary': return filteredCustomerSummary.length > 0;
      case 'VoucherPassing': return filteredVoucherPassing.length > 0;
      case 'DeletedEntries': return filteredDeletedEntries.length > 0;
      case 'RenewedFD': return filteredRenewedData.length > 0;
      case 'MemberLedger': return !!customerLedger;
      default: return filteredData.length > 0;
    }
  };

  const handleExportExcel = () => {
    if (reportType === 'RenewedFD') {
      if (filteredRenewedData.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा नाही.');
      const rows = filteredRenewedData.map((r, i) => ({
        'अनु.': i + 1,
        'नूतनीकरण दिनांक': formatDisplayDate(r.renewalDate),
        'व्हाउचर क्र.': r.voucherNo || '-',
        'CIF क्र.': r.cifNo || '-',
        'जुना खातेदार क्र.': r.legacyCustomerNo || '-',
        'खातेदाराचे नाव': r.customerName,
        'जुनी पावती क्र.': r.oldReceiptNo || r.oldLegacyAccountNumber || '-',
        'जुना CBS खाते क्र.': format14DigitDisplay(r.oldAccountNo),
        'जुनी योजना': r.oldSchemeName,
        'जुनी मुदत तारीख': formatDisplayDate(r.oldMaturityDate),
        'जुनी मुद्दल (₹)': r.oldDepositAmount || 0,
        'नूतनीकरण प्रकार': r.isAutoRenewal
          ? `स्वयंचलित #${r.renewalCycleNo}`
          : r.renewalOption === 'PrincipalOnly'
          ? 'फक्त मुद्दल'
          : 'मुद्दल + व्याज',
        'ठेवीत जमा व्याज (₹)': r.reinvestedInterest || 0,
        'अदा केलेले व्याज (₹)': r.interestPaidOut || 0,
        'व्याज अदा पद्धत': r.interestPayoutMode || '-',
        'नवीन पावती क्र.': r.newReceiptNo || r.newLegacyAccountNumber || '-',
        'नवीन CBS खाते क्र.': format14DigitDisplay(r.newAccountNo),
        'नवीन योजना': r.newSchemeName,
        'नवीन व्याज दर (%)': r.newInterestRate,
        'नवीन कालावधी': r.newDurationDisplay,
        'नवीन मुद्दल (₹)': r.newDepositAmount || 0,
        'नवीन मुदतपूर्ती तारीख': formatDisplayDate(r.newMaturityDate),
        'नवीन मुदतपूर्ती रक्कम (₹)': r.newMaturityAmount || 0,
        'पासिंग स्थिती': r.passingStatus === 'Pending' ? 'प्रलंबित' : 'मंजूर'
      }));
      rows.push({
        'अनु.': '' as any,
        'नूतनीकरण दिनांक': '',
        'व्हाउचर क्र.': '',
        'CIF क्र.': '',
        'जुना खातेदार क्र.': '',
        'खातेदाराचे नाव': `एकूण नूतनीकृत पावत्या: ${filteredRenewedData.length}`,
        'जुनी पावती क्र.': '',
        'जुना CBS खाते क्र.': '',
        'जुनी योजना': '',
        'जुनी मुदत तारीख': 'एकूण (TOTAL):',
        'जुनी मुद्दल (₹)': totalRenewedOldDeposit,
        'नूतनीकरण प्रकार': '',
        'ठेवीत जमा व्याज (₹)': totalRenewedReinvestedInt,
        'अदा केलेले व्याज (₹)': totalRenewedPaidOutInt,
        'व्याज अदा पद्धत': '',
        'नवीन पावती क्र.': '',
        'नवीन CBS खाते क्र.': '',
        'नवीन योजना': '',
        'नवीन व्याज दर (%)': '' as any,
        'नवीन कालावधी': '',
        'नवीन मुद्दल (₹)': totalRenewedNewDeposit,
        'नवीन मुदतपूर्ती तारीख': '',
        'नवीन मुदतपूर्ती रक्कम (₹)': totalRenewedNewMaturity,
        'पासिंग स्थिती': ''
      });
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'FD Renewed Receipts');
      XLSX.writeFile(wb, `FD_Renewed_Receipts_${new Date().toISOString().split('T')[0]}.xlsx`);
      return;
    }
    if (reportType === 'CustomerSummary') {
      if (filteredCustomerSummary.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा नाही.');
      const rows = filteredCustomerSummary.map((r, i) => ({
        'अ.क्र.': i + 1,
        'खाते / CIF क्र.': r.cifNo || r.accountNo,
        'खातेदाराचे नाव': r.customerName,
        'मोबाईल क्र.': r.mobileNo || '',
        'एकूण ठेवी (पावत्या)': r.fdCount,
        'एकूण ठेव रक्कम (₹)': r.depositAmount || 0,
        'मुदतपूर्ती रक्कम (₹)': r.maturityAmount || 0
      }));
      rows.push({
        'अ.क्र.': '' as any,
        'खाते / CIF क्र.': 'एकूण बेरीज (Grand Total):',
        'खातेदाराचे नाव': `एकूण खातेदार: ${filteredCustomerSummary.length}`,
        'मोबाईल क्र.': '',
        'एकूण ठेवी (पावत्या)': totalCustomerSummaryFdCount,
        'एकूण ठेव रक्कम (₹)': totalCustomerSummaryDeposit,
        'मुदतपूर्ती रक्कम (₹)': totalCustomerSummaryMaturity
      });
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'FD Customer Summary');
      XLSX.writeFile(wb, `FD_Customer_Summary_${asOfDate}.xlsx`);
      return;
    }

    if (reportType === 'MemberLedger') {
      if (!customerLedger || !ledgerViewData || customerLedger.accounts.length === 0) {
        return alert('एक्सपोर्ट करण्यासाठी डेटा नाही.');
      }
      const rows: any[] = [];
      const groupsToExport = ledgerViewData.visibleGroups;

      if (ledgerViewMode === 'consolidated') {
        groupsToExport.forEach(grp => {
          const bf = resolveOpeningBreakdown(
            grp.consolidated.openingBalance,
            grp.consolidated.openingPrincipalBalance,
            grp.consolidated.openingInterestBalance
          );
          if (bf.ob > 0 || Boolean(customerLedger.fromDate)) {
            const bfDate = customerLedger.fromDate ? formatDisplayDate(customerLedger.fromDate) : '-';
            if (bf.hasSplit) {
              rows.push({
                'ठेव प्रकार': `=== ${grp.schemeName} (एकत्रित: ${grp.displayCount} खाती) ===`,
                'FD पावती क्र.': '',
                'जुनी पावती क्र.': '',
                'खातेदाराचे नाव': '',
                'CIF क्र.': '',
                'व्यवहार तारीख': bfDate,
                'व्हाउचर क्र.': 'B/F',
                'तपशील': 'एकत्रित मागील मुद्दल शिल्लक (Consolidated Opening Principal B/F)',
                'मुद्दल नावे (Dr ₹)': 0,
                'मुद्दल जमा (Cr ₹)': 0,
                'व्याज पोस्टिंग / जमा (₹)': 0,
                'व्याज अदा / MIS वर्ग (₹)': 0,
                'शिल्लक रक्कम (Balance ₹)': bf.op
              });
              rows.push({
                'ठेव प्रकार': grp.schemeName,
                'FD पावती क्र.': '',
                'जुनी पावती क्र.': '',
                'खातेदाराचे नाव': '',
                'CIF क्र.': '',
                'व्यवहार तारीख': bfDate,
                'व्हाउचर क्र.': 'B/F-INT',
                'तपशील': `एकत्रित मागील व्याज पोस्टिंग शिल्लक (Opening Interest B/F: + ₹ ${fmtCurrency(bf.oi)})`,
                'मुद्दल नावे (Dr ₹)': 0,
                'मुद्दल जमा (Cr ₹)': 0,
                'व्याज पोस्टिंग / जमा (₹)': bf.oi,
                'व्याज अदा / MIS वर्ग (₹)': 0,
                'शिल्लक रक्कम (Balance ₹)': bf.ob
              });
            } else {
              rows.push({
                'ठेव प्रकार': `=== ${grp.schemeName} (एकत्रित: ${grp.displayCount} खाती) ===`,
                'FD पावती क्र.': '',
                'जुनी पावती क्र.': '',
                'खातेदाराचे नाव': '',
                'CIF क्र.': '',
                'व्यवहार तारीख': bfDate,
                'व्हाउचर क्र.': 'B/F',
                'तपशील': 'एकत्रित आरंभिक शिल्लक (Consolidated Opening B/F)',
                'मुद्दल नावे (Dr ₹)': 0,
                'मुद्दल जमा (Cr ₹)': 0,
                'व्याज पोस्टिंग / जमा (₹)': 0,
                'व्याज अदा / MIS वर्ग (₹)': 0,
                'शिल्लक रक्कम (Balance ₹)': bf.ob
              });
            }
          }

          let grpPDr = 0, grpPCr = 0, grpIPost = 0, grpIPaid = 0;
          grp.consolidated.transactions.forEach(tx => {
            const c = classifyFdLedgerTxAmounts(tx);
            grpPDr += c.principalDr;
            grpPCr += c.principalCr;
            grpIPost += c.interestPosted;
            grpIPaid += c.interestPaid;
            rows.push({
              'ठेव प्रकार': grp.schemeName,
              'FD पावती क्र.': tx.accountNo || '-',
              'जुनी पावती क्र.': tx.legacyAccountNumber || '-',
              'खातेदाराचे नाव': tx.customerName || customerLedger.customerName,
              'CIF क्र.': tx.cifNo || customerLedger.cifNo || '-',
              'व्यवहार तारीख': formatDisplayDate(tx.transactionDate),
              'व्हाउचर क्र.': tx.voucherNo || '-',
              'तपशील': formatSafeFdNarration(tx.narration, tx.transactionType, tx.voucherNo, tx.accountNo, tx.legacyAccountNumber),
              'मुद्दल नावे (Dr ₹)': c.principalDr,
              'मुद्दल जमा (Cr ₹)': c.principalCr,
              'व्याज पोस्टिंग / जमा (₹)': c.interestPosted,
              'व्याज अदा / MIS वर्ग (₹)': c.interestPaid,
              'शिल्लक रक्कम (Balance ₹)': tx.balance
            });
          });

          rows.push({
            'ठेव प्रकार': `${grp.schemeName} एकत्रित बेरीज:`,
            'FD पावती क्र.': `${grp.displayCount} खाती`,
            'जुनी पावती क्र.': '',
            'खातेदाराचे नाव': '',
            'CIF क्र.': '',
            'व्यवहार तारीख': '',
            'व्हाउचर क्र.': '',
            'तपशील': 'ठेव प्रकार एकूण मुद्दल / व्याज / अंतिम शिल्लक',
            'मुद्दल नावे (Dr ₹)': grpPDr,
            'मुद्दल जमा (Cr ₹)': grpPCr,
            'व्याज पोस्टिंग / जमा (₹)': grpIPost,
            'व्याज अदा / MIS वर्ग (₹)': grpIPaid,
            'शिल्लक रक्कम (Balance ₹)': grp.consolidated.closingBalance
          });
        });
      } else {
        groupsToExport.forEach(grp => {
          const accountsToExport = grp.visibleAccounts;

          accountsToExport.forEach(acc => {
            const custDisplay = acc.customerName || customerLedger.customerName;
            const cifDisplay = acc.cifNo || customerLedger.cifNo || '-';
            const accBf = resolveOpeningBreakdown(acc.openingBalance, acc.openingPrincipalBalance, acc.openingInterestBalance);
            if (accBf.ob > 0) {
              const accBfDate = customerLedger.fromDate ? formatDisplayDate(customerLedger.fromDate) : formatDisplayDate(acc.openingDate);
              const baseAccCols = {
                'ठेव प्रकार': acc.schemeName,
                'FD पावती क्र.': acc.accountNo,
                'जुनी पावती क्र.': acc.legacyAccountNumber || '-',
                'खातेदाराचे नाव': custDisplay,
                'CIF क्र.': cifDisplay,
                'ठेव तारीख': formatDisplayDate(acc.openingDate),
                'मुदत तारीख': formatDisplayDate(acc.maturityDate),
                'व्याजदर %': acc.interestRate,
                'वारसदार': acc.nomineeName ? `${acc.nomineeName} (${acc.nomineeRelation || ''})` : '-',
                'तारण बोजा': acc.isLienMarked ? `Lien (${acc.lienLoanAccountNo || 'कर्ज तारण'})` : 'निरंक',
                'व्यवहार तारीख': accBfDate
              };
              if (accBf.hasSplit) {
                rows.push({
                  ...baseAccCols,
                  'व्हाउचर क्र.': 'B/F',
                  'तपशील': 'मागील मुद्दल शिल्लक (Opening Principal B/F)',
                  'मुद्दल नावे (Dr ₹)': 0,
                  'मुद्दल जमा (Cr ₹)': 0,
                  'व्याज पोस्टिंग / जमा (₹)': 0,
                  'व्याज अदा / MIS वर्ग (₹)': 0,
                  'शिल्लक रक्कम (Balance ₹)': accBf.op
                });
                rows.push({
                  ...baseAccCols,
                  'व्हाउचर क्र.': 'B/F-INT',
                  'तपशील': `मागील व्याज पोस्टिंग शिल्लक (Opening Interest B/F: + ₹ ${fmtCurrency(accBf.oi)})`,
                  'मुद्दल नावे (Dr ₹)': 0,
                  'मुद्दल जमा (Cr ₹)': 0,
                  'व्याज पोस्टिंग / जमा (₹)': accBf.oi,
                  'व्याज अदा / MIS वर्ग (₹)': 0,
                  'शिल्लक रक्कम (Balance ₹)': accBf.ob
                });
              } else {
                rows.push({
                  ...baseAccCols,
                  'व्हाउचर क्र.': 'B/F',
                  'तपशील': 'आरंभिक शिल्लक (Opening Balance Brought Forward)',
                  'मुद्दल नावे (Dr ₹)': 0,
                  'मुद्दल जमा (Cr ₹)': 0,
                  'व्याज पोस्टिंग / जमा (₹)': 0,
                  'व्याज अदा / MIS वर्ग (₹)': 0,
                  'शिल्लक रक्कम (Balance ₹)': accBf.ob
                });
              }
            }

            let accPDr = 0, accPCr = 0, accIPost = 0, accIPaid = 0;
            acc.transactions.forEach((tx) => {
              const c = classifyFdLedgerTxAmounts(tx);
              accPDr += c.principalDr;
              accPCr += c.principalCr;
              accIPost += c.interestPosted;
              accIPaid += c.interestPaid;
              rows.push({
                'ठेव प्रकार': acc.schemeName,
                'FD पावती क्र.': acc.accountNo,
                'जुनी पावती क्र.': acc.legacyAccountNumber || '-',
                'खातेदाराचे नाव': custDisplay,
                'CIF क्र.': cifDisplay,
                'ठेव तारीख': formatDisplayDate(acc.openingDate),
                'मुदत तारीख': formatDisplayDate(acc.maturityDate),
                'व्याजदर %': acc.interestRate,
                'वारसदार': acc.nomineeName ? `${acc.nomineeName} (${acc.nomineeRelation || ''})` : '-',
                'तारण बोजा': acc.isLienMarked ? `Lien (${acc.lienLoanAccountNo || 'कर्ज तारण'})` : 'निरंक',
                'व्यवहार तारीख': formatDisplayDate(tx.transactionDate),
                'व्हाउचर क्र.': tx.voucherNo || '-',
                'तपशील': formatSafeFdNarration(tx.narration, tx.transactionType, tx.voucherNo, acc.accountNo, acc.legacyAccountNumber),
                'मुद्दल नावे (Dr ₹)': c.principalDr,
                'मुद्दल जमा (Cr ₹)': c.principalCr,
                'व्याज पोस्टिंग / जमा (₹)': c.interestPosted,
                'व्याज अदा / MIS वर्ग (₹)': c.interestPaid,
                'शिल्लक रक्कम (Balance ₹)': tx.balance
              });
            });

            rows.push({
              'ठेव प्रकार': acc.schemeName,
              'FD पावती क्र.': `${acc.accountNo} एकूण:`,
              'जुनी पावती क्र.': '',
              'खातेदाराचे नाव': custDisplay,
              'CIF क्र.': cifDisplay,
              'ठेव तारीख': '',
              'मुदत तारीख': '',
              'व्याजदर %': '',
              'वारसदार': '',
              'तारण बोजा': '',
              'व्यवहार तारीख': '',
              'व्हाउचर क्र.': '',
              'तपशील': 'खाते एकूण मुद्दल / व्याज / अखेर शिल्लक',
              'मुद्दल नावे (Dr ₹)': accPDr,
              'मुद्दल जमा (Cr ₹)': accPCr,
              'व्याज पोस्टिंग / जमा (₹)': accIPost,
              'व्याज अदा / MIS वर्ग (₹)': accIPaid,
              'शिल्लक रक्कम (Balance ₹)': acc.closingBalance ?? (acc.transactions[acc.transactions.length - 1]?.balance ?? acc.depositAmount)
            });
          });
        });
      }

      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'FD Ledger');
      const fileTag = customerLedger.isAllCustomers
        ? 'All_Accounts'
        : (customerLedger.customerName || 'Statement').replace(/\s+/g, '_');
      const periodTag = customerLedger.fromDate ? `${customerLedger.fromDate}_to_${customerLedger.toDate || toDate}` : `FullHistory_to_${customerLedger.toDate || toDate}`;
      XLSX.writeFile(wb, `FD_Ledger_${fileTag}_${periodTag}.xlsx`);
      return;
    }

    if (reportType === 'VoucherPassing') {
      if (filteredVoucherPassing.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा नाही.');
      const rows = filteredVoucherPassing.map((v, i) => ({
        'अ.क्र.': i + 1,
        'व्हाउचर क्र.': v.voucherNo,
        'तारीख': formatDisplayDate(v.voucherDate),
        'व्यवहार प्रकार': v.transactionType,
        'FD पावती क्र.': v.accountNo || '-',
        'खातेदाराचे नाव': v.customerName || '-',
        'रक्कम (₹)': v.totalAmount || 0,
        'स्क्रॉल क्र.': v.scrollNo || '-',
        'स्थिती': v.status === 'Approved' ? 'मंजूर' : (v.status === 'Pending' ? 'प्रलंबित' : v.status),
        'तपशील': formatSafeFdNarration(v.narration, v.transactionType, v.voucherNo, v.accountNo)
      }));
      rows.push({
        'अ.क्र.': '' as any,
        'व्हाउचर क्र.': '',
        'तारीख': '',
        'व्यवहार प्रकार': '',
        'FD पावती क्र.': '',
        'खातेदाराचे नाव': 'एकूण व्हाउचर रक्कम बेरीज:',
        'रक्कम (₹)': totalVoucherPassingSum,
        'स्क्रॉल क्र.': '',
        'स्थिती': '',
        'तपशील': ''
      });
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'FD Voucher Passing');
      XLSX.writeFile(wb, `FD_Voucher_Passing_${new Date().toISOString().split('T')[0]}.xlsx`);
      return;
    }

    if (reportType === 'DeletedEntries') {
      if (filteredDeletedEntries.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा नाही.');
      const rows = filteredDeletedEntries.map((d, i) => ({
        'अ.क्र.': i + 1,
        'रद्द दिनांक & वेळ': d.deletedDate,
        'रद्द नोंद प्रकार': d.deleteType,
        'FD पावती क्र.': d.accountNo || '-',
        'व्हाउचर क्र.': d.voucherNo || '-',
        'रक्कम (₹)': d.amount || 0,
        'रद्दकर्ता': d.deletedBy,
        'पावती क्र. रोलबॅक स्थिती': d.rollbackInfo,
        'तपशील व कारण': d.reasonOrDetails
      }));
      rows.push({
        'अ.क्र.': '' as any,
        'रद्द दिनांक & वेळ': '',
        'रद्द नोंद प्रकार': '',
        'FD पावती क्र.': '',
        'व्हाउचर क्र.': 'एकूण रक्कम बेरीज:',
        'रक्कम (₹)': totalDeletedSum,
        'रद्दकर्ता': '',
        'पावती क्र. रोलबॅक स्थिती': '',
        'तपशील व कारण': ''
      });
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'FD Deleted Entries');
      XLSX.writeFile(wb, `FD_Deleted_Entries_${new Date().toISOString().split('T')[0]}.xlsx`);
      return;
    }

    if (reportType === 'MigratedFD') {
      if (filteredData.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा नाही.');
      const rows = filteredData.map((row, i) => ({
        'अ.क्र.': i + 1,
        'नवीन पावती क्र.': row.accountNo,
        'जुनी पावती क्र.': row.legacyAccountNumber || '-',
        'खातेदाराचे नाव': row.customerName || row.memberName,
        'CIF क्र.': row.cifNo || '-',
        'योजना': row.schemeName,
        'ठेव तारीख': formatDisplayDate(row.openingDate),
        'कालावधी': row.durationValue ? `${row.durationValue} ${row.durationType || 'महिने'}` : (row.durationInDays ? `${row.durationInDays} दिवस` : '-'),
        'ठेव मुद्दल (₹)': row.depositAmount || 0,
        'व्याज दर (%)': row.interestRate,
        'मुदतपूर्ती तारीख': formatDisplayDate(row.maturityDate),
        'मुदतपूर्ती रक्कम (₹)': row.maturityAmount || 0,
        'साचलेले जुने व्याज (₹)': row.legacyAccruedInt || 0,
        'शेवटची व्याज तारीख': formatDisplayDate(row.lastInterestPostingDate),
        'वारसदार': row.nomineeName ? `${row.nomineeName} (${row.nomineeRelation || ''})` : '-',
        'शेरा': row.remarks || '-',
        'स्थिती': row.status
      }));
      rows.push({
        'अ.क्र.': '' as any,
        'नवीन पावती क्र.': '',
        'जुनी पावती क्र.': '',
        'खातेदाराचे नाव': 'एकूण बेरीज (Grand Total):',
        'CIF क्र.': '',
        'योजना': '',
        'ठेव तारीख': '',
        'कालावधी': '',
        'ठेव मुद्दल (₹)': totalDepositSum,
        'व्याज दर (%)': 0,
        'मुदतपूर्ती तारीख': '',
        'मुदतपूर्ती रक्कम (₹)': totalMaturitySum,
        'साचलेले जुने व्याज (₹)': totalLegacyAccruedSum,
        'शेवटची व्याज तारीख': '',
        'वारसदार': '',
        'शेरा': '',
        'स्थिती': ''
      });
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Migrated FD Accounts');
      XLSX.writeFile(wb, `Migrated_FD_Accounts_${new Date().toISOString().split('T')[0]}.xlsx`);
      return;
    }

    if (filteredData.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा नाही.');
    const excelRows = filteredData.map((row, i) => {
      const item: any = {
        'अ.क्र.': i + 1,
        'FD पावती / खाते नं.': format14DigitDisplay(row.accountNo),
        'जुनी पावती क्र.': row.legacyAccountNumber || '-',
        ...(reportType === 'Outstanding'
          ? { 'खाते स्रोत': row.isLegacyAccount ? 'ओपनिंग बॅलन्स (Opening Balance)' : 'नवीन खाते (New)' }
          : {}),
        'ग्राहक क्र. (CIF)': row.cifNo || row.memberCode || '-',
        'खातेदाराचे नाव': row.customerName || row.memberName,
        'योजना': row.schemeName,
        'ठेव तारीख': formatDisplayDate(row.openingDate),
        'मुदत ठेव रक्कम (₹)': row.depositAmount || 0
      };

      if (reportType === 'Outstanding') {
        item['साचलेले जुने व्याज (₹)'] = row.legacyAccruedInt || 0;
        item['पोस्ट झालेले व्याज (₹)'] = row.postedInterest || 0;
        item['मुद्दल + पोस्ट व्याज (₹)'] = row.totalOutstandingWithInterest ?? row.depositAmount ?? 0;
      }

      item['व्याज दर (%)'] = row.interestRate;
      item['मुदतपूर्ती तारीख'] = formatDisplayDate(row.maturityDate);
      item['मुदतपूर्ती रक्कम (₹)'] = row.maturityAmount || 0;
      item['स्थिती'] = row.statusAsOfDate || row.status;
      if (reportType === 'Outstanding') {
        item['नंतर बंद / नूतनीकरण तारीख'] = row.exitDate ? formatDisplayDate(row.exitDate) : '-';
      }

      return item;
    });

    const grandTotalRow: any = {
      'अ.क्र.': '' as any,
      'FD पावती / खाते नं.': '',
      'जुनी पावती क्र.': '',
      ...(reportType === 'Outstanding' ? { 'खाते स्रोत': `दि. ${formatDisplayDate(asOfDate)} अखेर` } : {}),
      'ग्राहक क्र. (CIF)': '',
      'खातेदाराचे नाव': 'एकूण बेरीज (Grand Total):',
      'योजना': '',
      'ठेव तारीख': '',
      'मुदत ठेव रक्कम (₹)': totalDepositSum
    };

    if (reportType === 'Outstanding') {
      grandTotalRow['साचलेले जुने व्याज (₹)'] = totalLegacyAccruedSum;
      grandTotalRow['पोस्ट झालेले व्याज (₹)'] = totalPostedInterestSum;
      grandTotalRow['मुद्दल + पोस्ट व्याज (₹)'] = totalOutstandingWithInterestSum;
    }

    grandTotalRow['व्याज दर (%)'] = 0;
    grandTotalRow['मुदतपूर्ती तारीख'] = '';
    grandTotalRow['मुदतपूर्ती रक्कम (₹)'] = totalMaturitySum;
    grandTotalRow['स्थिती'] = '';
    if (reportType === 'Outstanding') {
      grandTotalRow['नंतर बंद / नूतनीकरण तारीख'] = '';
    }

    excelRows.push(grandTotalRow);

    const activeScheme = schemes.find(s => s.fdSchemeID === selectedSchemeId);
    const activeSchemeName = activeScheme ? activeScheme.schemeName : 'AllSchemes';
    const cleanSchemeName = activeSchemeName.replace(/[^a-zA-Z0-9_\u0900-\u097F]/g, '_');
    const ws = XLSX.utils.json_to_sheet(excelRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'FD Report');
    const fileDateTag = reportType === 'Outstanding' ? (asOfDate || new Date().toISOString().split('T')[0]) : new Date().toISOString().split('T')[0];
    const sourceTag = reportType === 'Outstanding' && outstandingSourceFilter !== 'ALL' ? `_${outstandingSourceFilter}` : '';
    XLSX.writeFile(wb, `FD_Report_${reportType}${sourceTag}_${cleanSchemeName}_${fileDateTag}.xlsx`);
  };

  const renderSummaryBanner = () => {
    if (reportType === 'Register') {
      const avgDeposit = filteredData.length > 0 ? totalDepositSum / filteredData.length : 0;
      return (
        <div className="border border-slate-900 bg-white p-2 my-1 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण मुदत ठेव खाती</span>
              <strong className="text-primary font-mono text-xs">{filteredData.length.toLocaleString('en-IN')}</strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण ठेव मुद्दल</span>
              <strong className="text-emerald-700 font-mono text-xs">₹ {fmtCurrency(totalDepositSum)}</strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण मुदतपूर्ती रक्कम</span>
              <strong className="text-[#9A3412] font-mono text-xs">₹ {fmtCurrency(totalMaturitySum)}</strong>
            </div>
            <div>
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">सरासरी ठेव रक्कम</span>
              <strong className="text-slate-900 font-mono text-xs">₹ {fmtCurrency(avgDeposit)}</strong>
            </div>
          </div>
        </div>
      );
    }

    if (reportType === 'Outstanding') {
      const openingCount = filteredData.filter((r) => r.isLegacyAccount).length;
      const newCount = filteredData.length - openingCount;
      return (
        <div className="border border-slate-900 bg-white p-2 my-1 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">
                एकूण बाकी खाती (दि. {formatDisplayDate(asOfDate)} अखेर)
              </span>
              <strong className="text-primary font-mono text-xs">{filteredData.length.toLocaleString('en-IN')} खाती</strong>
              <span className="block text-[9.5px] text-slate-600 font-semibold">
                ओपनिंग: {openingCount} | नवीन: {newCount}
              </span>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण मूळ ठेव मुद्दल</span>
              <strong className="text-emerald-700 font-mono text-xs">₹ {fmtCurrency(totalDepositSum)}</strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">पोस्ट / साचलेले व्याज</span>
              <strong className="text-[#9A3412] font-mono text-xs">₹ {fmtCurrency(totalPostedInterestSum)}</strong>
              {totalLegacyAccruedSum > 0 && (
                <span className="block text-[9.5px] text-amber-800 font-mono">
                  (ओपनिंग व्याज: ₹{fmtCurrency(totalLegacyAccruedSum)})
                </span>
              )}
            </div>
            <div>
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण बाकी (मुद्दल + पोस्ट व्याज)</span>
              <strong className="text-amber-800 font-mono text-xs font-black">₹ {fmtCurrency(totalOutstandingWithInterestSum)}</strong>
            </div>
          </div>
        </div>
      );
    }

    if (reportType === 'MaturityDue') {
      return (
        <div className="border border-slate-900 bg-white p-2 my-1 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">मुदतपूर्ती खाती</span>
              <strong className="text-primary font-mono text-xs">{filteredData.length.toLocaleString('en-IN')}</strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">मूळ ठेव मुद्दल</span>
              <strong className="text-emerald-700 font-mono text-xs">₹ {fmtCurrency(totalDepositSum)}</strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण देय मुदतपूर्ती रक्कम</span>
              <strong className="text-[#9A3412] font-mono text-xs">₹ {fmtCurrency(totalMaturitySum)}</strong>
            </div>
            <div>
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">कालावधी</span>
              <strong className="text-slate-800 text-[10.5px] font-mono">{formatDisplayDate(fromDate)} - {formatDisplayDate(toDate)}</strong>
            </div>
          </div>
        </div>
      );
    }

    if (reportType === 'MemberLedger' && customerLedger && ledgerViewData) {
      const { summary, activeSingleAccount } = ledgerViewData;
      const isSingleMode = ledgerViewMode === 'single';
      return (
        <div className="border border-slate-900 bg-white p-2 my-1 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">
                {customerLedger.isAllCustomers ? 'निवडलेले खातेदार / प्रकार' : 'खातेदाराचे नाव'}
              </span>
              <strong className="text-slate-950 text-xs truncate block">{customerLedger.customerName}</strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">
                {customerLedger.isAllCustomers ? 'ठेव प्रकार / प्रदर्शन पद्धत' : 'CIF क्र. / मोबाईल'}
              </span>
              <strong className="text-primary font-mono text-xs">
                {customerLedger.isAllCustomers
                  ? `${customerLedger.selectedSchemeName || 'सर्व प्रकार'} (${isSingleMode ? 'सिंगल खातेनिहाय' : 'एकत्रित'})`
                  : `${customerLedger.cifNo || '-'}${customerLedger.legacyCustomerNo ? ` (जुना: ${customerLedger.legacyCustomerNo})` : ''} | ${customerLedger.mobileNo || '-'}`}
              </strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">
                {activeSingleAccount
                  ? 'निवडलेली FD पावती (सिंगल)'
                  : isSingleMode
                  ? 'सिंगल (खातेनिहाय) खाती'
                  : 'एकत्रित समाविष्ट खाती'}
              </span>
              <strong className="text-[#9A3412] font-mono text-xs">
                {activeSingleAccount
                  ? `${activeSingleAccount.accountNo}${activeSingleAccount.legacyAccountNumber ? ` (जुनी: ${activeSingleAccount.legacyAccountNumber})` : ''}`
                  : `${summary.accountsCount} खाती`}
              </strong>
            </div>
            <div>
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">
                {activeSingleAccount
                  ? 'पावती मुद्दल / अखेर शिल्लक'
                  : isSingleMode
                  ? 'सिंगल खाती मुद्दल / शिल्लक'
                  : 'एकत्रित ठेव मुद्दल / शिल्लक'}
              </span>
              <strong className="text-emerald-700 font-mono text-xs">
                ₹ {fmtCurrency(summary.totalPrincipal)} / ₹ {fmtCurrency(summary.totalClosing)}
              </strong>
            </div>
          </div>
        </div>
      );
    }

    if (reportType === 'VoucherPassing') {
      const pendingCount = filteredVoucherPassing.filter(v => v.status === 'Pending').length;
      const approvedCount = filteredVoucherPassing.filter(v => v.status === 'Approved').length;
      return (
        <div className="border border-slate-900 bg-white p-2 my-1 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण व्हाउचर</span>
              <strong className="text-primary font-mono text-xs">{filteredVoucherPassing.length}</strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">प्रलंबित व्हाउचर</span>
              <strong className="text-amber-700 font-mono text-xs">{pendingCount}</strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">मंजूर व्हाउचर</span>
              <strong className="text-emerald-700 font-mono text-xs">{approvedCount}</strong>
            </div>
            <div>
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण उलाढाल</span>
              <strong className="text-slate-950 font-mono text-xs">₹ {fmtCurrency(totalVoucherPassingSum)}</strong>
            </div>
          </div>
        </div>
      );
    }

    if (reportType === 'DeletedEntries') {
      return (
        <div className="border border-slate-900 bg-white p-2 my-1 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण रद्द नोंदी</span>
              <strong className="text-rose-700 font-mono text-xs">{filteredDeletedEntries.length}</strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">ठेव अर्ज रद्द</span>
              <strong className="text-amber-700 font-mono text-xs">{filteredDeletedEntries.filter(d => d.typeBadge === 'ठेव अर्ज रद्द').length}</strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">परतफेड रद्द</span>
              <strong className="text-purple-700 font-mono text-xs">{filteredDeletedEntries.filter(d => d.typeBadge === 'परतफेड रद्द').length}</strong>
            </div>
            <div>
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण रद्द रक्कम</span>
              <strong className="text-rose-900 font-mono text-xs font-black">₹ {fmtCurrency(totalDeletedSum)}</strong>
            </div>
          </div>
        </div>
      );
    }

    if (reportType === 'MigratedFD') {
      return (
        <div className="border border-slate-900 bg-white p-2 my-1 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">स्थलांतरित खाती</span>
              <strong className="text-primary font-mono text-xs">{filteredData.length}</strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण ठेव मुद्दल</span>
              <strong className="text-emerald-700 font-mono text-xs">₹ {fmtCurrency(totalDepositSum)}</strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण मुदतपूर्ती रक्कम</span>
              <strong className="text-[#9A3412] font-mono text-xs">₹ {fmtCurrency(totalMaturitySum)}</strong>
            </div>
            <div>
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">साचलेले जुने व्याज</span>
              <strong className="text-amber-800 font-mono text-xs">₹ {fmtCurrency(totalLegacyAccruedSum)}</strong>
            </div>
          </div>
        </div>
      );
    }

    if (reportType === 'RenewedFD') {
      const pPlusIntCount = filteredRenewedData.filter((r) => r.renewalOption === 'PrincipalPlusInterest').length;
      const pOnlyCount = filteredRenewedData.filter((r) => r.renewalOption === 'PrincipalOnly').length;
      return (
        <div className="border border-slate-900 bg-white px-2.5 py-1.5 my-1 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
            <div className="border-r border-slate-300 pr-2 flex items-center justify-between gap-1">
              <div>
                <span className="text-slate-500 block text-[9.5px] uppercase font-bold">नूतनीकृत पावत्या</span>
                <strong className="text-primary font-mono text-xs">{filteredRenewedData.length} पावत्या</strong>
              </div>
              <span className="text-[9.5px] text-slate-600 font-mono">
                जमा:{pPlusIntCount} | अदा:{pOnlyCount}
              </span>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">जुनी मुद्दल एकूण</span>
              <strong className="text-slate-900 font-mono text-xs">₹ {fmtCurrency(totalRenewedOldDeposit)}</strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">जमा व्याज / अदा व्याज</span>
              <strong className="text-amber-800 font-mono text-xs">
                ₹ {fmtCurrency(totalRenewedReinvestedInt)} / <span className="text-[#9A3412]">₹ {fmtCurrency(totalRenewedPaidOutInt)}</span>
              </strong>
            </div>
            <div>
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">नवीन मुद्दल / मुदतपूर्ती</span>
              <strong className="text-emerald-800 font-mono text-xs">
                ₹ {fmtCurrency(totalRenewedNewDeposit)} / <span className="text-[#7C2418]">₹ {fmtCurrency(totalRenewedNewMaturity)}</span>
              </strong>
            </div>
          </div>
        </div>
      );
    }

    if (reportType === 'CustomerSummary') {
      const avgDepositPerCust = filteredCustomerSummary.length > 0 ? totalCustomerSummaryDeposit / filteredCustomerSummary.length : 0;
      return (
        <div className="border border-slate-900 bg-white p-2 my-1 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण खातेदार</span>
              <strong className="text-primary font-mono text-xs">{filteredCustomerSummary.length.toLocaleString('en-IN')}</strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण ठेव पावत्या</span>
              <strong className="text-[#9A3412] font-mono text-xs">{totalCustomerSummaryFdCount.toLocaleString('en-IN')} ठेवी</strong>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण ठेव रक्कम</span>
              <strong className="text-emerald-700 font-mono text-xs">₹ {fmtCurrency(totalCustomerSummaryDeposit)}</strong>
            </div>
            <div>
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">सरासरी ठेव / खातेदार</span>
              <strong className="text-slate-900 font-mono text-xs">₹ {fmtCurrency(avgDepositPerCust)}</strong>
            </div>
          </div>
        </div>
      );
    }

    return null;
  };

  const ledgerAllOptions = useMemo(() => {
    const opts: any[] = [
      {
        value: 'ALL',
        kind: 'all',
        label: `सर्व खाती (All Accounts) — ${ledgerTotalAvailableAccounts} खाती`,
        totalAccountsCount: ledgerTotalAvailableAccounts,
        totalDepositAmount: ledgerTotalAvailableDeposit
      }
    ];

    ledgerCustomerOptions.forEach((c) => {
      const searchBlob = `${c.customerName} ${c.customerNameEng || ''} ${c.nickName || ''} ${c.cifNo} ${c.legacyCustomerNo || ''} ${c.mobileNo} ${(c.accountNumbers || []).join(' ')}`.toLowerCase();
      opts.push({
        value: `cust-${c.customerID}`,
        kind: 'customer',
        label: `${c.cifNo} ${c.legacyCustomerNo ? `[जुना: ${c.legacyCustomerNo}] ` : ''}${c.customerName} (${c.fdCount} खाती)`,
        searchBlob,
        customer: c
      });
    });

    ledgerAccountOptions.forEach((a) => {
      const searchBlob = `${a.legacyAccountNumber || ''} ${a.receiptNo || ''} ${a.accountNo} ${a.customerName} ${a.customerNameEng || ''} ${a.nickName || ''} ${a.cifNo} ${a.legacyCustomerNo || ''} ${a.mobileNo}`.toLowerCase();
      opts.push({
        value: `acc-${a.fdAccountID}`,
        kind: 'account',
        label: `${a.legacyAccountNumber ? `जुना: ${a.legacyAccountNumber} | ` : ''}${a.accountNo} — ${a.customerName}`,
        searchBlob,
        account: a
      });
    });

    return opts;
  }, [ledgerCustomerOptions, ledgerAccountOptions, ledgerTotalAvailableAccounts, ledgerTotalAvailableDeposit]);

  const ledgerFilteredSortedOptions = useMemo(() => {
    const q = ledgerSearchInput.trim().toLowerCase();
    if (!q) return ledgerAllOptions;

    const tokens = q.split(/\s+/).filter(Boolean);
    const scored: { opt: any; score: number; idx: number }[] = [];

    for (let i = 0; i < ledgerAllOptions.length; i++) {
      const opt = ledgerAllOptions[i];
      if (opt.kind === 'all') {
        if ('सर्व खाती all accounts'.includes(q)) {
          scored.push({ opt, score: 1500, idx: i });
        }
        continue;
      }

      if (opt.kind === 'account') {
        const a: FdLedgerAccountOption = opt.account;
        const leg = (a.legacyAccountNumber || '').toLowerCase();
        const rec = (a.receiptNo || '').toLowerCase();
        const accNo = (a.accountNo || '').toLowerCase();
        const nameMar = (a.customerName || '').toLowerCase();
        const nameEng = (a.customerNameEng || '').toLowerCase();
        const nick = (a.nickName || '').toLowerCase();
        const cif = (a.cifNo || '').toLowerCase();
        const legCust = (a.legacyCustomerNo || '').toLowerCase();

        let score = 0;
        if ((leg && leg === q) || (rec && rec === q) || accNo === q) score = 1200;
        else if ((leg && leg.startsWith(q)) || (rec && rec.startsWith(q)) || accNo.startsWith(q)) score = 1050;
        else if ((leg && leg.includes(q)) || (rec && rec.includes(q)) || accNo.includes(q)) score = 820;
        else if (
          nameMar.startsWith(q) ||
          nameEng.startsWith(q) ||
          nick.startsWith(q) ||
          cif === q ||
          (legCust && legCust === q)
        ) score = 720;
        else if (tokens.length > 1 && tokens.every((t) => opt.searchBlob.includes(t))) score = 620;
        else if (opt.searchBlob.includes(q)) score = 450;

        if (score > 0) scored.push({ opt, score, idx: i });
        continue;
      }

      if (opt.kind === 'customer') {
        const c: FdLedgerCustomerOption = opt.customer;
        const nameMar = (c.customerName || '').toLowerCase();
        const nameEng = (c.customerNameEng || '').toLowerCase();
        const nick = (c.nickName || '').toLowerCase();
        const cif = (c.cifNo || '').toLowerCase();
        const legCust = (c.legacyCustomerNo || '').toLowerCase();

        let score = 0;
        if (nameMar === q || (nameEng && nameEng === q) || cif === q || (legCust && legCust === q)) score = 1000;
        else if (
          nameMar.startsWith(q) ||
          (nameEng && nameEng.startsWith(q)) ||
          (nick && nick.startsWith(q)) ||
          cif.startsWith(q) ||
          (legCust && legCust.startsWith(q))
        ) score = 920;
        else if (tokens.length > 1 && tokens.every((t) => opt.searchBlob.includes(t))) score = 780;
        else if ((c.accountNumbers || []).some((n) => n.toLowerCase() === q)) score = 760;
        else if ((c.accountNumbers || []).some((n) => n.toLowerCase().startsWith(q))) score = 680;
        else if (opt.searchBlob.includes(q)) score = 550;

        if (score > 0) scored.push({ opt, score, idx: i });
      }
    }

    scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx));
    return scored.map((s) => s.opt);
  }, [ledgerAllOptions, ledgerSearchInput]);

  const selectedLedgerOption = useMemo(() => {
    if (selectedCustomerID === -1) return ledgerAllOptions[0] || null;
    if (selectedCustomerID > 0 && ledgerViewMode === 'single' && selectedLedgerFdAccountId > 0) {
      const matchedAcc = ledgerAllOptions.find(
        (o) => o.kind === 'account' && o.account?.fdAccountID === selectedLedgerFdAccountId
      );
      if (matchedAcc) return matchedAcc;
    }
    if (selectedCustomerID > 0) {
      return ledgerAllOptions.find((o) => o.kind === 'customer' && o.customer?.customerID === selectedCustomerID) || null;
    }
    return null;
  }, [ledgerAllOptions, selectedCustomerID, selectedLedgerFdAccountId, ledgerViewMode]);

  const extraToolbarControls = (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      {/* 1. Report Selector */}
      <div className="w-52 sm:w-60">
        <select
          value={reportType}
          onChange={(e) => handleReportTypeChange(e.target.value)}
          className="h-6 border border-slate-300 rounded px-1.5 text-[11px] font-bold bg-white focus:outline-none focus:border-primary w-full text-primary"
        >
          <option value="Register">१. मुदत ठेव नोंदवही (FD Register)</option>
          <option value="Outstanding">२. मुदत ठेव बाकी अहवाल (FD Outstanding)</option>
          <option value="MaturityDue">३. मुदतपूर्ती देय अहवाल (Maturity Due)</option>
          <option value="MemberLedger">४. मुदत ठेव खातावणी (FD Account Ledger)</option>
          <option value="AccrualProvision">५. व्याज तरतूद (Interest Provision)</option>
          <option value="VoucherPassing">६. मुदत ठेव व्हाउचर पासिंग अहवाल (Voucher Passing)</option>
          <option value="DeletedEntries">७. मुदत ठेव रद्द नोंदी व रोलबॅक अहवाल (Deleted & Rollback)</option>
          <option value="MigratedFD">८. स्थलांतरित मुदत ठेव (FD) यादी (Migrated FD Accounts Report)</option>
          <option value="CustomerSummary">९. मुदतबंद ठेव यादी (ग्राहक-निहाय एकत्रित ठेवी)</option>
          <option value="RenewedFD">१०. मुदत ठेव नूतनीकरण अहवाल (FD Renewal Report)</option>
        </select>
      </div>

      {/* 2. Branch Selector */}
      {reportType !== 'AccrualProvision' && branches.length > 0 && (
        <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded px-1.5 py-0.5">
          <Building2 size={11} className="text-slate-500" />
          <label className="text-[10px] text-slate-600 font-semibold">शाखा:</label>
          <select
            value={branchID}
            onChange={(e) => setBranchID(parseInt(e.target.value, 10))}
            disabled={!isHOUser}
            className="h-5 text-[10.5px] border-none bg-transparent focus:ring-0 p-0 text-slate-800 font-semibold cursor-pointer max-w-[120px] disabled:text-slate-500 disabled:cursor-not-allowed"
          >
            {isHOUser && <option value={0}>सर्व शाखा (All)</option>}
            {(isHOUser ? branches : branches.filter((b) => Number(b.branchID) === (user?.branchID || branchID))).map((b) => (
              <option key={b.branchID} value={b.branchID}>
                {b.branchName}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* 3. Scheme Selector FIRST (for MemberLedger as well as Register, Outstanding, MaturityDue, MigratedFD, RenewedFD) */}
      {(reportType === 'MemberLedger' || reportType === 'Register' || reportType === 'Outstanding' || reportType === 'MaturityDue' || reportType === 'MigratedFD' || reportType === 'RenewedFD') && (
        <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded px-1.5 py-0.5">
          <label className="text-[10px] text-slate-600 font-semibold whitespace-nowrap">ठेव प्रकार:</label>
          <select
            value={selectedSchemeId}
            onChange={(e) => {
              const nextSchemeId = parseInt(e.target.value, 10);
              setSelectedSchemeId(nextSchemeId);
              setSelectedLedgerFdAccountId(0);
              setSavedSingleFdAccountId(0);
            }}
            className="h-5 text-[10.5px] font-bold border-none bg-transparent focus:ring-0 p-0 text-slate-900 cursor-pointer max-w-[160px]"
          >
            <option value={0}>सर्व ठेव प्रकार (All)</option>
            {schemes.map((s) => (
              <option key={s.fdSchemeID} value={s.fdSchemeID}>
                {s.schemeName} {s.schemeCode ? `(${s.schemeCode})` : ''}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* 4. Scheme-Filtered Customer / Account Search Box + All Accounts + View Mode Toggle (for MemberLedger) */}
      {reportType === 'MemberLedger' && (
        <>
          <div className="w-64 sm:w-96">
            <Select
              value={selectedLedgerOption}
              onInputChange={(newVal: string, actionMeta: any) => {
                if (actionMeta?.action === 'input-change') {
                  setLedgerSearchInput(newVal || '');
                } else if (actionMeta?.action === 'menu-close' || actionMeta?.action === 'set-value') {
                  setLedgerSearchInput('');
                }
              }}
              onBlur={() => setLedgerSearchInput('')}
              onChange={(opt: any) => {
                setLedgerSearchInput('');
                if (!opt) {
                  setSelectedCustomerID(0);
                  setSelectedLedgerFdAccountId(0);
                  setSavedSingleFdAccountId(0);
                  return;
                }
                if (opt.kind === 'all') {
                  setSelectedCustomerID(-1);
                  setSelectedLedgerFdAccountId(0);
                  setSavedSingleFdAccountId(0);
                  return;
                }
                if (opt.kind === 'account' && opt.account) {
                  setLedgerViewMode('single');
                  setSelectedCustomerID(opt.account.customerID);
                  setSelectedLedgerFdAccountId(opt.account.fdAccountID);
                  setSavedSingleFdAccountId(opt.account.fdAccountID);
                  return;
                }
                if (opt.kind === 'customer' && opt.customer) {
                  setSelectedCustomerID(opt.customer.customerID);
                  setSelectedLedgerFdAccountId(0);
                  setSavedSingleFdAccountId(0);
                }
              }}
              options={ledgerFilteredSortedOptions}
              components={FD_LEDGER_SELECT_COMPONENTS}
              filterOption={() => true}
              isClearable
              isSearchable
              placeholder={`-- ठेवीदार नाव (मराठी/Eng) किंवा जुना ठेव क्र. शोधा (${ledgerCustomerOptions.length} ठेवीदार / ${ledgerAccountOptions.length} खाती) --`}
              noOptionsMessage={() =>
                ledgerOptionsError
                  ? ledgerOptionsError
                  : 'या ठेव प्रकाराखाली जुळणारा ठेवीदार किंवा जुना ठेव क्र. सापडला नाही'
              }
              formatOptionLabel={(opt: any, { context }: any) => {
                if (opt.kind === 'all') {
                  return (
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-primary">🌐 सर्व खाती (प्रकारानुसार संपूर्ण अहवाल)</span>
                      <span className="px-1.5 py-0.2 bg-primary/10 text-primary rounded font-mono font-bold text-[10px]">
                        {opt.totalAccountsCount} खाती
                      </span>
                    </div>
                  );
                }
                if (opt.kind === 'account' && opt.account) {
                  const a: FdLedgerAccountOption = opt.account;
                  const oldNo = a.legacyAccountNumber || a.receiptNo;
                  if (context === 'value') {
                    return (
                      <div className="flex items-center gap-1.5 text-[10.5px] truncate">
                        {oldNo && (
                          <span className="px-1 bg-amber-50 text-amber-900 border border-amber-300 rounded font-mono font-bold text-[9.5px] shrink-0">
                            जुना: {oldNo}
                          </span>
                        )}
                        <span className="font-mono font-bold text-primary shrink-0">{a.accountNo}</span>
                        <span className="font-bold text-slate-900 truncate">{a.customerName}</span>
                      </div>
                    );
                  }
                  return (
                    <div className="flex flex-col text-[11px] leading-tight">
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1 min-w-0">
                          {oldNo && (
                            <span className="px-1 py-0.2 bg-amber-50 text-amber-900 border border-amber-300 rounded font-mono font-bold text-[9.5px] shrink-0">
                              🏷️ जुना ठेव: {oldNo}
                            </span>
                          )}
                          <span className="px-1 py-0.2 bg-orange-50 text-[#7C2418] border border-amber-200 rounded font-mono font-bold text-[9.5px] shrink-0">
                            {a.accountNo}
                          </span>
                          <span className="font-bold text-slate-900 truncate">{a.customerName}</span>
                        </div>
                        <span className="px-1.5 py-0.2 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded font-mono font-bold text-[9.5px] shrink-0">
                          ₹ {fmtCurrency(a.depositAmount)}
                        </span>
                      </div>
                      <div className="text-[9.5px] text-slate-500 font-mono truncate mt-0.5">
                        {a.cifNo}{a.customerNameEng ? ` • ${a.customerNameEng}` : ''} • {a.schemeName} ({a.status})
                      </div>
                    </div>
                  );
                }
                const c: FdLedgerCustomerOption = opt.customer;
                if (context === 'value') {
                  return (
                    <div className="flex items-center gap-1.5 text-[10.5px] truncate">
                      <span className="px-1 bg-amber-50 text-[#7C2418] border border-amber-200 rounded font-mono font-bold text-[9.5px] shrink-0">
                        {c.cifNo}
                      </span>
                      <span className="font-bold text-slate-900 truncate">{c.customerName}</span>
                      <span className="text-[9.5px] text-slate-500 font-mono shrink-0">({c.fdCount})</span>
                    </div>
                  );
                }
                const previewAccs = (c.accountNumbers || []).slice(0, 4).join(', ');
                return (
                  <div className="flex flex-col text-[11px] leading-tight">
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="px-1 py-0.2 bg-amber-50 text-[#7C2418] border border-amber-200 rounded font-mono font-bold text-[9.5px] shrink-0">
                          {c.cifNo}
                        </span>
                        {c.legacyCustomerNo && (
                          <span className="px-1 py-0.2 bg-amber-50 text-amber-800 border border-amber-200 rounded font-mono font-bold text-[9.5px] shrink-0">
                            जुना: {c.legacyCustomerNo}
                          </span>
                        )}
                        <span className="font-bold text-slate-900 truncate">
                          {c.customerName}
                          {c.customerNameEng && c.customerNameEng !== c.customerName ? (
                            <span className="font-normal text-slate-500 ml-1">({c.customerNameEng})</span>
                          ) : null}
                        </span>
                      </div>
                      <span className="px-1.5 py-0.2 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded font-mono font-bold text-[9.5px] shrink-0">
                        {c.fdCount} खाती
                      </span>
                    </div>
                    {previewAccs && (
                      <div className="text-[9.5px] text-slate-500 font-mono truncate mt-0.5">
                        ठेव / पावती क्र.: {previewAccs}{(c.accountNumbers || []).length > 4 ? ` (+${c.accountNumbers.length - 4})` : ''}
                      </div>
                    )}
                  </div>
                );
              }}
              styles={{
                control: (base: any) => ({
                  ...base,
                  minHeight: '26px',
                  height: '26px',
                  fontSize: '10.5px',
                  borderRadius: '3px',
                  borderColor: ledgerOptionsError ? '#e11d48' : '#cbd5e1',
                  backgroundColor: '#ffffff'
                }),
                valueContainer: (base: any) => ({ ...base, height: '26px', padding: '0 6px', overflow: 'hidden' }),
                singleValue: (base: any) => ({ ...base, maxWidth: 'calc(100% - 8px)', margin: 0 }),
                input: (base: any) => ({ ...base, margin: 0, padding: 0 }),
                indicatorsContainer: (base: any) => ({ ...base, height: '26px' }),
                menu: (base: any) => ({ ...base, zIndex: 99999, minWidth: '420px', width: 'max-content', maxWidth: '90vw' })
              }}
            />
          </div>

          {/* Single vs Consolidated Toggle */}
          <div
            className="flex items-center bg-slate-100 p-0.5 rounded border border-slate-300"
            title="एकाच ठेव प्रकारात एकापेक्षा जास्त खाती असल्यास सिंगल (वेगवेगळी) किंवा एकत्रित पहा"
          >
            <button
              type="button"
              onClick={() => {
                setLedgerViewMode('single');
                if (
                  selectedLedgerFdAccountId === 0 &&
                  savedSingleFdAccountId > 0 &&
                  customerLedger?.accounts.some((a) => a.fdAccountID === savedSingleFdAccountId)
                ) {
                  setSelectedLedgerFdAccountId(savedSingleFdAccountId);
                }
              }}
              className={`px-2 py-0.5 rounded-xs font-bold text-[10.5px] cursor-pointer transition-colors ${
                ledgerViewMode === 'single'
                  ? 'bg-primary text-white shadow-2xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              सिंगल (खातेनिहाय)
            </button>
            <button
              type="button"
              onClick={() => {
                if (selectedLedgerFdAccountId > 0) {
                  setSavedSingleFdAccountId(selectedLedgerFdAccountId);
                }
                setLedgerViewMode('consolidated');
                setSelectedLedgerFdAccountId(0);
              }}
              className={`px-2 py-0.5 rounded-xs font-bold text-[10.5px] cursor-pointer transition-colors ${
                ledgerViewMode === 'consolidated'
                  ? 'bg-primary text-white shadow-2xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              एकत्रित (Consolidated)
            </button>
          </div>

          {/* Single Receipt Filter when single customer + single view + multiple accounts */}
          {selectedCustomerID > 0 && ledgerViewMode === 'single' && customerLedger && customerLedger.accounts.length > 1 && (
            <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded px-1.5 py-0.5">
              <label className="text-[10px] text-slate-600 font-semibold whitespace-nowrap">पावती:</label>
              <select
                value={selectedLedgerFdAccountId}
                onChange={(e) => {
                  const nextAccId = Number(e.target.value);
                  setSelectedLedgerFdAccountId(nextAccId);
                  setSavedSingleFdAccountId(nextAccId);
                }}
                className="h-5 text-[10.5px] font-bold border-none bg-transparent focus:ring-0 p-0 text-slate-900 cursor-pointer max-w-[170px]"
              >
                <option value={0}>सर्व पावत्या ({customerLedger.accounts.length})</option>
                {customerLedger.accounts.map((acc) => (
                  <option key={acc.fdAccountID} value={acc.fdAccountID}>
                    {acc.accountNo} {acc.legacyAccountNumber ? `(जुनी: ${acc.legacyAccountNumber})` : ''} - ₹{fmtCurrency(acc.depositAmount)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </>
      )}

      {/* 5. Date Filter (AsOfDate for CustomerSummary & Outstanding + Opening Balance Filter) */}
      {(reportType === 'CustomerSummary' || reportType === 'Outstanding') && (
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded px-1.5 py-0.5">
            <Calendar size={11} className="text-slate-500" />
            <label className="text-[10px] text-slate-600 font-semibold whitespace-nowrap">अखेर तारीख:</label>
            <CbsDateInput
              maxToday
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              className="h-5 text-[11px] font-mono border-none bg-transparent focus:ring-0 p-0 text-slate-800 font-bold w-24"
            />
            {reportType === 'Outstanding' && (
              <div className="flex items-center gap-0.5 pl-1 ml-0.5 border-l border-slate-300">
                <button
                  type="button"
                  onClick={() => setAsOfDate(quickDatePresets.cbsToday)}
                  className={`px-1 py-0.2 rounded text-[9.5px] font-bold cursor-pointer transition ${
                    asOfDate === quickDatePresets.cbsToday ? 'bg-primary text-white' : 'bg-white text-slate-700 hover:bg-amber-50 border border-slate-200'
                  }`}
                  title={`चालू व्यवसाय तारीख (${formatDisplayDate(quickDatePresets.cbsToday)})`}
                >
                  आज
                </button>
                <button
                  type="button"
                  onClick={() => setAsOfDate(quickDatePresets.prevFyEnd)}
                  className={`px-1 py-0.2 rounded text-[9.5px] font-bold cursor-pointer transition ${
                    asOfDate === quickDatePresets.prevFyEnd ? 'bg-primary text-white' : 'bg-white text-slate-700 hover:bg-amber-50 border border-slate-200'
                  }`}
                  title={`आरंभिक शिल्लक तारीख (${formatDisplayDate(quickDatePresets.prevFyEnd)} अखेर — OB अहवालाशी ताळमेळ)`}
                >
                  ३१/०३ (OB)
                </button>
                <button
                  type="button"
                  onClick={() => setAsOfDate(quickDatePresets.fyOpening)}
                  className={`px-1 py-0.2 rounded text-[9.5px] font-bold cursor-pointer transition ${
                    asOfDate === quickDatePresets.fyOpening ? 'bg-primary text-white' : 'bg-white text-slate-700 hover:bg-amber-50 border border-slate-200'
                  }`}
                  title={`दि. ${formatDisplayDate(quickDatePresets.fyOpening)} अखेर (०१/०४ च्या व्यवहारांसह)`}
                >
                  ०१/०४
                </button>
              </div>
            )}
          </div>

          {reportType === 'Outstanding' && (
            <>
              <div
                className="flex items-center bg-slate-100 p-0.5 rounded border border-slate-300"
                title="सर्व खाती, फक्त ओपनिंग बॅलन्स (स्थलांतरित) यादी, किंवा फक्त नवीन खाती निवडा"
              >
                <button
                  type="button"
                  onClick={() => setOutstandingSourceFilter('ALL')}
                  className={`px-1.5 py-0.5 rounded-xs font-bold text-[10px] cursor-pointer transition-colors ${
                    outstandingSourceFilter === 'ALL'
                      ? 'bg-primary text-white shadow-2xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  सर्व खाती
                </button>
                <button
                  type="button"
                  onClick={() => setOutstandingSourceFilter('OPENING_BALANCE')}
                  className={`px-1.5 py-0.5 rounded-xs font-bold text-[10px] cursor-pointer transition-colors ${
                    outstandingSourceFilter === 'OPENING_BALANCE'
                      ? 'bg-primary text-white shadow-2xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  ओपनिंग बॅलन्स यादी
                </button>
                <button
                  type="button"
                  onClick={() => setOutstandingSourceFilter('NEW_ONLY')}
                  className={`px-1.5 py-0.5 rounded-xs font-bold text-[10px] cursor-pointer transition-colors ${
                    outstandingSourceFilter === 'NEW_ONLY'
                      ? 'bg-primary text-white shadow-2xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  फक्त नवीन
                </button>
              </div>

              {outstandingSourceFilter === 'OPENING_BALANCE' && (
                <label
                  className={`flex items-center gap-1 bg-amber-50 border border-amber-300 rounded px-1.5 py-0.5 text-[10px] font-bold cursor-pointer select-none ${
                    includeAllOpeningHistory ? 'text-[#5A1A14]' : 'text-amber-900'
                  }`}
                  title="संपूर्ण मूळ स्थलांतरित ओपनिंग बॅलन्स यादी (बंद/नूतनीकरण झालेल्यांसह) पाहा"
                >
                  <input
                    type="checkbox"
                    checked={includeAllOpeningHistory}
                    onChange={(e) => setIncludeAllOpeningHistory(e.target.checked)}
                    className="w-3 h-3 accent-primary cursor-pointer rounded-xs"
                  />
                  <span>बंद झालेल्यांसह सर्व</span>
                </label>
              )}
            </>
          )}
        </div>
      )}

      {/* 5B. Optional As-Of Date Filter for MigratedFD (Opening Balance List) */}
      {reportType === 'MigratedFD' && (
        <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded px-1.5 py-0.5">
          <label className="flex items-center gap-1 text-[10px] font-bold text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={migratedUseAsOfDate}
              onChange={(e) => setMigratedUseAsOfDate(e.target.checked)}
              className="w-3 h-3 accent-primary cursor-pointer rounded-xs"
            />
            <span>तारीखनिहाय:</span>
          </label>
          {migratedUseAsOfDate && (
            <>
              <CbsDateInput
                maxToday
                value={asOfDate}
                onChange={(e) => setAsOfDate(e.target.value)}
                className="h-5 text-[10.5px] font-mono border-none bg-transparent focus:ring-0 p-0 text-slate-800 font-bold w-24"
              />
              <label className="flex items-center gap-1 pl-1 border-l border-slate-300 text-[10px] font-bold text-primary cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={migratedOnlyLiveAsOf}
                  onChange={(e) => setMigratedOnlyLiveAsOf(e.target.checked)}
                  className="w-3 h-3 accent-primary cursor-pointer rounded-xs"
                />
                <span>फक्त शिल्लक</span>
              </label>
            </>
          )}
        </div>
      )}

      {/* 6. Date Range (for Register, MaturityDue, VoucherPassing, DeletedEntries, MemberLedger, RenewedFD) */}
      {(reportType === 'Register' || reportType === 'MaturityDue' || reportType === 'VoucherPassing' || reportType === 'DeletedEntries' || reportType === 'MemberLedger' || reportType === 'RenewedFD') && (
        <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded px-1.5 py-0.5">
          {reportType === 'RenewedFD' && (
            <label
              className={`flex items-center gap-1 pr-1.5 mr-0.5 border-r border-slate-300 text-[10.5px] font-bold cursor-pointer select-none ${
                renewalAllDates ? 'text-primary' : 'text-slate-600'
              }`}
              title="आजवर नूतनीकरण झालेल्या सर्व ठेव पावत्या दाखवा (विशिष्ट तारखेसाठी टिक काढा)"
            >
              <input
                type="checkbox"
                checked={renewalAllDates}
                onChange={(e) => setRenewalAllDates(e.target.checked)}
                className="w-3 h-3 accent-primary cursor-pointer rounded-xs"
              />
              <span>सर्व तारखा</span>
            </label>
          )}
          {reportType === 'MaturityDue' && (
            <label
              className={`flex items-center gap-1 pr-1.5 mr-0.5 border-r border-slate-300 text-[10.5px] font-bold cursor-pointer select-none ${
                includePriorMaturedDue ? 'text-primary' : 'text-slate-600'
              }`}
              title="मागील तारखेस मुदत संपलेल्या परंतु अद्याप बंद / नूतनीकरण न झालेल्या सर्व प्रलंबित ठेवी यादीत समाविष्ट करा"
            >
              <input
                type="checkbox"
                checked={includePriorMaturedDue}
                onChange={(e) => setIncludePriorMaturedDue(e.target.checked)}
                className="w-3 h-3 accent-primary cursor-pointer rounded-xs"
              />
              <span>सर्व प्रलंबित परिपक्व सह</span>
            </label>
          )}
          {reportType === 'MemberLedger' && (
            <label
              className={`flex items-center gap-1 pr-1.5 mr-0.5 border-r border-slate-300 text-[10.5px] font-bold cursor-pointer select-none ${
                ledgerFullHistory ? 'text-primary' : 'text-slate-600'
              }`}
              title="ठेव तारखेपासून सर्व मुद्दल व व्याज पोस्टिंग नोंदी क्रमाने दाखवा"
            >
              <input
                type="checkbox"
                checked={ledgerFullHistory}
                onChange={(e) => setLedgerFullHistory(e.target.checked)}
                className="w-3 h-3 accent-primary cursor-pointer rounded-xs"
              />
              <span>संपूर्ण इतिहास</span>
            </label>
          )}
          <Calendar size={11} className="text-slate-500" />
          <CbsDateInput
            maxToday={reportType !== 'MaturityDue'}
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            disabled={(reportType === 'MemberLedger' && ledgerFullHistory) || (reportType === 'RenewedFD' && renewalAllDates) || (reportType === 'MaturityDue' && includePriorMaturedDue)}
            className={`h-5 text-[10.5px] font-mono border-none bg-transparent focus:ring-0 p-0 font-bold w-24 ${
              (reportType === 'MemberLedger' && ledgerFullHistory) || (reportType === 'RenewedFD' && renewalAllDates) || (reportType === 'MaturityDue' && includePriorMaturedDue)
                ? 'text-slate-400 cursor-not-allowed opacity-50'
                : 'text-slate-800'
            }`}
            title={
              reportType === 'MemberLedger' && ledgerFullHistory
                ? 'ठेव तारखेपासून संपूर्ण इतिहास सुरू आहे (ठराविक तारखेसाठी संपूर्ण इतिहास बंद करा)'
                : reportType === 'RenewedFD' && renewalAllDates
                ? 'सर्व तारखा सुरू आहेत (कालावधी निवडण्यासाठी सर्व तारखा बंद करा)'
                : 'या तारखेपासून'
            }
          />
          <span className="text-slate-400 text-xs">-</span>
          <CbsDateInput
            maxToday={reportType !== 'MaturityDue'}
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            disabled={reportType === 'RenewedFD' && renewalAllDates}
            className={`h-5 text-[10.5px] font-mono border-none bg-transparent focus:ring-0 p-0 font-bold w-24 ${
              reportType === 'RenewedFD' && renewalAllDates
                ? 'text-slate-400 cursor-not-allowed opacity-50'
                : 'text-slate-800'
            }`}
            title="या तारखेपर्यंत"
          />
        </div>
      )}

      {/* 6B. Renewal Type, Passing & Column Density Controls (for RenewedFD) */}
      {reportType === 'RenewedFD' && (
        <>
          <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded px-1.5 py-0.5">
            <label className="text-[10px] text-slate-600 font-semibold whitespace-nowrap">प्रकार:</label>
            <select
              value={renewalTypeFilter}
              onChange={(e) => setRenewalTypeFilter(e.target.value)}
              className="h-5 text-[10.5px] border-none bg-transparent focus:ring-0 p-0 text-slate-800 font-semibold cursor-pointer"
            >
              <option value="ALL">सर्व नूतनीकरणे</option>
              <option value="PrincipalPlusInterest">मुद्दल + व्याज</option>
              <option value="PrincipalOnly">फक्त मुद्दल (व्याज अदा)</option>
              <option value="AutoRenewal">स्वयंचलित (Auto)</option>
            </select>
          </div>
          <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded px-1.5 py-0.5">
            <label className="text-[10px] text-slate-600 font-semibold whitespace-nowrap">पासिंग:</label>
            <select
              value={renewalPassingFilter}
              onChange={(e) => setRenewalPassingFilter(e.target.value)}
              className="h-5 text-[10.5px] border-none bg-transparent focus:ring-0 p-0 text-slate-800 font-semibold cursor-pointer"
            >
              <option value="ALL">सर्व</option>
              <option value="Approved">मंजूर</option>
              <option value="Pending">प्रलंबित</option>
            </select>
          </div>
          <div
            className="flex items-center bg-slate-100 p-0.5 rounded border border-slate-300"
            title="सुटसुटीत (१६ रकाने - A4 प्रिंटसाठी) किंवा संपूर्ण (२२ स्वतंत्र रकाने - CBS व व्हाउचर क्र. सह)"
          >
            <button
              type="button"
              onClick={() => setRenewalColumnMode('compact')}
              className={`px-1.5 py-0.5 rounded-xs font-bold text-[10px] cursor-pointer transition-colors ${
                renewalColumnMode === 'compact'
                  ? 'bg-primary text-white shadow-2xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              सुटसुटीत (१६)
            </button>
            <button
              type="button"
              onClick={() => setRenewalColumnMode('full')}
              className={`px-1.5 py-0.5 rounded-xs font-bold text-[10px] cursor-pointer transition-colors ${
                renewalColumnMode === 'full'
                  ? 'bg-primary text-white shadow-2xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              संपूर्ण (२२ रकाने)
            </button>
          </div>
        </>
      )}

      {/* 7. Status Filter (for VoucherPassing) */}
      {reportType === 'VoucherPassing' && (
        <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded px-1.5 py-0.5">
          <label className="text-[10px] text-slate-600 font-semibold">स्थिती:</label>
          <select
            value={voucherPassingStatus}
            onChange={(e) => setVoucherPassingStatus(e.target.value)}
            className="h-5 text-[10.5px] border-none bg-transparent focus:ring-0 p-0 text-slate-800 font-semibold cursor-pointer"
          >
            <option value="ALL">सर्व (All)</option>
            <option value="Pending">प्रलंबित (Pending)</option>
            <option value="Approved">मंजूर / पास (Passed)</option>
          </select>
        </div>
      )}

      {/* 8. Layout Mode Toggle (for CustomerSummary: DualColumn vs Detailed) */}
      {reportType === 'CustomerSummary' && (
        <div className="flex items-center bg-slate-100 p-0.5 rounded border border-slate-300">
          <button
            type="button"
            onClick={() => setSummaryViewMode('DualColumn')}
            className={`px-1.5 py-0.5 rounded-xs font-semibold text-[10.5px] cursor-pointer transition-colors ${
              summaryViewMode === 'DualColumn' 
                ? 'bg-primary text-white shadow-2xs' 
                : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            २ स्तंभी (Dual)
          </button>
          <button
            type="button"
            onClick={() => setSummaryViewMode('Detailed')}
            className={`px-1.5 py-0.5 rounded-xs font-semibold text-[10.5px] cursor-pointer transition-colors ${
              summaryViewMode === 'Detailed' 
                ? 'bg-primary text-white shadow-2xs' 
                : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            तपशीलवार
          </button>
        </div>
      )}

      {/* 9. Search Box */}
      {reportType !== 'AccrualProvision' && reportType !== 'MemberLedger' && (
        <div className="relative w-36 sm:w-44">
          <Search size={11} className="absolute left-1.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="शोधा..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-5 pr-1.5 py-0.5 h-6 border border-slate-300 rounded text-[10.5px] focus:outline-none focus:border-primary bg-white"
          />
        </div>
      )}

      {/* 10. Signature Tier Selector */}
      <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded px-1.5 py-0.5">
        <label className="text-[10px] text-slate-600 font-semibold whitespace-nowrap">स्वाक्षरी:</label>
        <select
          value={signatureTier}
          onChange={(e) => setSignatureTier(e.target.value as CbsSignatureTier)}
          className="h-5 text-[10.5px] border-none bg-transparent focus:ring-0 p-0 text-slate-800 font-semibold cursor-pointer"
        >
          <option value="3-tier">३-स्तरीय</option>
          <option value="4-tier">४-स्तरीय</option>
        </select>
      </div>

      {/* 11. Return to QuestPDF button & Refresh Button */}
      {PHASE2_FD_PDF_REPORT_TYPES.has(reportType) && (
        <button
          type="button"
          onClick={() => setScreenMode('pdf')}
          className="h-6 bg-slate-800 hover:bg-slate-900 text-white px-2 rounded text-[10.5px] font-bold flex items-center gap-1 cursor-pointer"
        >
          <FileText size={11} />
          <span>PDF अहवाल पहा</span>
        </button>
      )}
      {reportType !== 'AccrualProvision' && (
        <button
          type="button"
          onClick={() => {
            if (reportType === 'MemberLedger') {
              fetchLedgerCustomerOptions(branchID, selectedSchemeId);
              if (selectedCustomerID === -1 || selectedCustomerID > 0) {
                fetchCustomerLedgerData(selectedCustomerID);
              }
            } else {
              fetchReportData();
            }
          }}
          disabled={loading}
          className="h-6 bg-slate-100 hover:bg-slate-200 text-slate-700 px-1.5 rounded border border-slate-300 flex items-center gap-1 cursor-pointer disabled:opacity-50"
          title="रिफ्रेश करा"
        >
          <RefreshCw size={11} className={loading ? 'animate-spin' : ''} />
        </button>
      )}
    </div>
  );

  const signatureTitles = signatureTier === '4-tier'
    ? [
        { title: 'लिपिक / तयार करणार', subtitle: '(Clerk / Maker)' },
        { title: 'लेखापाल / तपासनीस', subtitle: '(Accountant / Checker)' },
        { title: 'व्यवस्थापक / शाखाधिकारी', subtitle: '(Manager / Secretary)' },
        { title: 'अध्यक्ष / संचालक मंडळ', subtitle: '(Chairman / Director)' }
      ]
    : [
        { title: 'लिपिक / तयार करणार', subtitle: '(Clerk / Maker)' },
        { title: 'लेखापाल / तपासनीस', subtitle: '(Accountant / Checker)' },
        { title: 'व्यवस्थापक / शाखाधिकारी', subtitle: '(Manager / Secretary)' }
      ];

  if (reportType === 'AccrualProvision') {
    return (
      <div className="cbs-report-wrapper p-2 sm:p-4 bg-slate-100 min-h-screen">
        <div className="cbs-toolbar bg-white px-3 py-1.5 rounded-sm shadow-xs border border-gray-200 border-b-2 border-primary mb-3 no-print flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
              <FileText size={13} className="stroke-[2.5]" />
            </div>
            <h2 className="text-xs font-bold text-gray-900 leading-none">
              मुदत ठेव अहवाल केंद्र <span className="text-[10px] font-normal text-slate-500">(FD Reports Center)</span>
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-[11px] font-bold text-slate-700">अहवाल प्रकार:</label>
            <div className="w-56 sm:w-64">
              <select
                value={reportType}
                onChange={(e) => handleReportTypeChange(e.target.value)}
                className="h-6 border border-slate-300 rounded px-1.5 text-[11px] font-bold bg-white focus:outline-none focus:border-primary w-full text-primary"
              >
                <option value="Register">१. मुदत ठेव नोंदवही (FD Register)</option>
                <option value="Outstanding">२. मुदत ठेव बाकी अहवाल (FD Outstanding)</option>
                <option value="MaturityDue">३. मुदतपूर्ती देय अहवाल (Maturity Due)</option>
                <option value="MemberLedger">४. मुदत ठेव खातावणी (FD Account Ledger)</option>
                <option value="AccrualProvision">५. व्याज तरतूद (Interest Provision)</option>
                <option value="VoucherPassing">६. मुदत ठेव व्हाउचर पासिंग अहवाल (Voucher Passing)</option>
                <option value="DeletedEntries">७. मुदत ठेव रद्द नोंदी व रोलबॅक अहवाल (Deleted & Rollback)</option>
                <option value="MigratedFD">८. स्थलांतरित मुदत ठेव (FD) यादी (Migrated FD Accounts Report)</option>
                <option value="CustomerSummary">९. मुदतबंद ठेव यादी (ग्राहक-निहाय एकत्रित ठेवी)</option>
                <option value="RenewedFD">१०. मुदत ठेव नूतनीकरण अहवाल (FD Renewal Report)</option>
              </select>
            </div>
          </div>
        </div>
        <FdAccrualPosting />
      </div>
    );
  }

  // Live QuestPDF rendering for ALL FD reports (7 registers + CustomerSummary + MemberLedger)
  useEffect(() => {
    if (!PHASE2_FD_PDF_REPORT_TYPES.has(reportType) || screenMode !== 'pdf') return;

    if (reportType === 'MemberLedger' && (!customerLedger || !ledgerViewData || ledgerViewData.visibleGroups.length === 0)) {
      if (pdfUrlRef.current) {
        URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = null;
      }
      setPdfUrl(null);
      setPdfError(null);
      return;
    }

    let active = true;
    const renderPdf = async () => {
      setPdfLoading(true);
      setPdfError(null);
      try {
        const selectedSchemeObj = schemes.find((s: any) => Number(s.fdSchemeID) === Number(selectedSchemeId));
        const built = reportType === 'MemberLedger'
          ? buildFdLedgerPdfRequest({
              sansthaDetail,
              branchName: activeBranchName,
              paperPreset: pdfPaperPreset,
              signatureTier,
              customerLedger,
              ledgerViewData,
              ledgerViewMode,
              fromDate,
              toDate,
              classifyTx: classifyFdLedgerTxAmounts,
              resolveOpening: resolveOpeningBreakdown,
              formatNarration: formatSafeFdNarration,
            })
          : buildFdReportPdfRequest({
              reportType,
              sansthaDetail,
              branchName: activeBranchName,
              periodText: getPeriodText(),
              fromDate,
              toDate,
              asOfDate,
              paperPreset: pdfPaperPreset,
              signatureTier,
              selectedSchemeName: selectedSchemeObj?.schemeName || '',
              filteredData,
              filteredVoucherPassing,
              filteredDeletedEntries,
              filteredRenewedData,
              filteredCustomerSummary,
              summaryViewMode,
            });
        const blob = await postQuestPdfBlob(built.endpoint, built.payload, user?.token);
        if (!active) return;
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        const nextUrl = URL.createObjectURL(blob);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
        setPdfFilename(built.filename);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setPdfError(err.message);
          toast.error(err.message);
        } else {
          setPdfError(err?.message || 'मुदत ठेव QuestPDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setPdfLoading(false);
      }
    };
    renderPdf();
    return () => { active = false; };
  }, [
    reportType, screenMode, data, voucherPassingData, deletedEntriesData, renewedData,
    customerSummaryData, customerLedger, ledgerViewData, ledgerViewMode, selectedLedgerFdAccountId,
    ledgerFullHistory, searchTerm, selectedSchemeId, summaryViewMode, pdfPaperPreset,
    signatureTier, sansthaDetail, branchID, fromDate, toDate, asOfDate,
    outstandingSourceFilter, includeAllOpeningHistory, migratedUseAsOfDate,
    migratedOnlyLiveAsOf, includePriorMaturedDue, renewalAllDates, pdfReloadTick
  ]);

  if (PHASE2_FD_PDF_REPORT_TYPES.has(reportType) && screenMode === 'pdf') {
    const showSchemeSelect = ['Register', 'Outstanding', 'MaturityDue', 'MigratedFD', 'RenewedFD', 'MemberLedger'].includes(reportType);
    const showDateRange = ['Register', 'MaturityDue', 'VoucherPassing', 'DeletedEntries', 'RenewedFD', 'MemberLedger'].includes(reportType);

    const pdfToolbar = (
      <>
        <select
          value={reportType}
          onChange={(e) => handleReportTypeChange(e.target.value)}
          className="h-6 max-w-[175px] border border-white/40 rounded px-1 text-[11px] font-bold bg-white text-slate-900 focus:outline-none shrink-0"
        >
          <option value="Register">१. मुदत ठेव नोंदवही</option>
          <option value="Outstanding">२. मुदत ठेव बाकी</option>
          <option value="MaturityDue">३. मुदतपूर्ती देय</option>
          <option value="MemberLedger">४. मुदत ठेव खातावणी</option>
          <option value="AccrualProvision">५. व्याज तरतूद</option>
          <option value="VoucherPassing">६. व्हाउचर पासिंग</option>
          <option value="DeletedEntries">७. रद्द नोंदी व रोलबॅक</option>
          <option value="MigratedFD">८. स्थलांतरित मुदत ठेव</option>
          <option value="CustomerSummary">९. ग्राहक-निहाय एकत्रित</option>
          <option value="RenewedFD">१०. नूतनीकरण अहवाल</option>
        </select>

        <select
          value={branchID}
          disabled={!isHOUser}
          onChange={(e) => setBranchID(Number(e.target.value))}
          className="h-6 max-w-[115px] border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 disabled:bg-slate-200 focus:outline-none shrink-0"
        >
          {isHOUser && <option value={0}>सर्व शाखा</option>}
          {branches.map((b: any) => (
            <option key={b.branchID} value={b.branchID}>{b.branchName}</option>
          ))}
        </select>

        {showSchemeSelect && (
          <select
            value={selectedSchemeId}
            onChange={(e) => {
              const nextId = Number(e.target.value);
              setSelectedSchemeId(nextId);
              if (reportType === 'MemberLedger') {
                setSelectedLedgerFdAccountId(0);
                setSavedSingleFdAccountId(0);
              }
            }}
            className="h-6 max-w-[125px] border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
          >
            <option value={0}>सर्व योजना</option>
            {schemes.map((s: any) => (
              <option key={s.fdSchemeID} value={s.fdSchemeID}>{s.schemeName}</option>
            ))}
          </select>
        )}

        {reportType === 'MemberLedger' && (
          <>
            <div className="w-56 shrink-0">
              <Select
                value={selectedLedgerOption}
                onInputChange={(newVal: string, actionMeta: any) => {
                  if (actionMeta?.action === 'input-change') setLedgerSearchInput(newVal || '');
                  else if (actionMeta?.action === 'menu-close' || actionMeta?.action === 'set-value') setLedgerSearchInput('');
                }}
                onBlur={() => setLedgerSearchInput('')}
                onChange={(opt: any) => {
                  setLedgerSearchInput('');
                  if (!opt) {
                    setSelectedCustomerID(0); setSelectedLedgerFdAccountId(0); setSavedSingleFdAccountId(0); return;
                  }
                  if (opt.kind === 'all') {
                    setSelectedCustomerID(-1); setSelectedLedgerFdAccountId(0); setSavedSingleFdAccountId(0); return;
                  }
                  if (opt.kind === 'account' && opt.account) {
                    setLedgerViewMode('single');
                    setSelectedCustomerID(opt.account.customerID);
                    setSelectedLedgerFdAccountId(opt.account.fdAccountID);
                    setSavedSingleFdAccountId(opt.account.fdAccountID);
                    return;
                  }
                  if (opt.kind === 'customer' && opt.customer) {
                    setSelectedCustomerID(opt.customer.customerID);
                    setSelectedLedgerFdAccountId(0);
                    setSavedSingleFdAccountId(0);
                  }
                }}
                options={ledgerFilteredSortedOptions}
                components={FD_LEDGER_SELECT_COMPONENTS}
                filterOption={() => true}
                isClearable
                isSearchable
                menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
                placeholder="ठेवीदार / जुना ठेव क्र. / सर्व..."
                noOptionsMessage={() => ledgerOptionsError || 'नोंद सापडली नाही'}
                formatOptionLabel={(opt: any) => {
                  if (opt.kind === 'all') return <span className="font-bold text-slate-900">सर्व खाती ({opt.totalAccountsCount})</span>;
                  if (opt.kind === 'account' && opt.account) {
                    const a: FdLedgerAccountOption = opt.account;
                    const oldNo = a.legacyAccountNumber || a.receiptNo;
                    return <span className="text-slate-900 font-semibold">{oldNo ? `[${oldNo}] ` : ''}{a.accountNo} - {a.customerName}</span>;
                  }
                  const c: FdLedgerCustomerOption = opt.customer;
                  return <span className="text-slate-900 font-semibold">{c.cifNo} - {c.customerName} ({c.fdCount})</span>;
                }}
                styles={{
                  control: (base: any) => ({ ...base, minHeight: '24px', height: '24px', fontSize: '10.5px', backgroundColor: '#ffffff', borderColor: 'rgba(255,255,255,0.5)', color: '#0f172a', boxShadow: 'none' }),
                  singleValue: (base: any) => ({ ...base, color: '#0f172a', fontWeight: 600, margin: 0 }),
                  input: (base: any) => ({ ...base, color: '#0f172a', margin: 0, padding: 0 }),
                  placeholder: (base: any) => ({ ...base, color: '#64748b' }),
                  valueContainer: (base: any) => ({ ...base, height: '24px', padding: '0 4px', overflow: 'hidden' }),
                  indicatorsContainer: (base: any) => ({ ...base, height: '24px' }),
                  option: (base: any, st: any) => ({ ...base, fontSize: '11px', color: '#0f172a', backgroundColor: st.isFocused ? '#f1f5f9' : '#ffffff', padding: '4px 8px' }),
                  menuPortal: (base: any) => ({ ...base, zIndex: 99999 }),
                  menu: (base: any) => ({ ...base, minWidth: '340px', width: 'max-content', maxWidth: '90vw' })
                }}
              />
            </div>

            <select
              value={ledgerViewMode}
              onChange={(e) => {
                const mode = e.target.value as 'single' | 'consolidated';
                setLedgerViewMode(mode);
                if (mode === 'consolidated') {
                  if (selectedLedgerFdAccountId > 0) setSavedSingleFdAccountId(selectedLedgerFdAccountId);
                  setSelectedLedgerFdAccountId(0);
                } else if (savedSingleFdAccountId > 0 && customerLedger?.accounts.some((a) => a.fdAccountID === savedSingleFdAccountId)) {
                  setSelectedLedgerFdAccountId(savedSingleFdAccountId);
                }
              }}
              className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
            >
              <option value="single">सिंगल</option>
              <option value="consolidated">एकत्रित</option>
            </select>

            {selectedCustomerID > 0 && ledgerViewMode === 'single' && customerLedger && customerLedger.accounts.length > 1 && (
              <select
                value={selectedLedgerFdAccountId}
                onChange={(e) => {
                  const nextId = Number(e.target.value);
                  setSelectedLedgerFdAccountId(nextId);
                  setSavedSingleFdAccountId(nextId);
                }}
                className="h-6 max-w-[140px] border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
              >
                <option value={0}>सर्व पावत्या ({customerLedger.accounts.length})</option>
                {customerLedger.accounts.map((acc) => (
                  <option key={acc.fdAccountID} value={acc.fdAccountID}>
                    {acc.legacyAccountNumber || acc.accountNo}
                  </option>
                ))}
              </select>
            )}
          </>
        )}

        {(reportType === 'Outstanding' || reportType === 'CustomerSummary') && (
          <div className="flex items-center bg-white/95 rounded h-6 px-1 shrink-0">
            <CbsDateInput
              maxToday
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent text-slate-900 focus:outline-none w-[86px]"
            />
          </div>
        )}

        {reportType === 'Outstanding' && (
          <select
            value={outstandingSourceFilter}
            onChange={(e) => setOutstandingSourceFilter(e.target.value as 'ALL' | 'OPENING_BALANCE' | 'NEW_ONLY')}
            className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
          >
            <option value="ALL">सर्व स्रोत</option>
            <option value="OPENING_BALANCE">OB खाती</option>
            <option value="NEW_ONLY">फक्त नवीन</option>
          </select>
        )}

        {reportType === 'Outstanding' && outstandingSourceFilter === 'OPENING_BALANCE' && (
          <label className="flex items-center gap-1 text-[10.5px] font-semibold text-white cursor-pointer bg-white/15 border border-white/30 px-1.5 h-6 rounded shrink-0">
            <input
              type="checkbox"
              checked={includeAllOpeningHistory}
              onChange={(e) => setIncludeAllOpeningHistory(e.target.checked)}
              className="w-3 h-3 accent-white rounded cursor-pointer"
            />
            <span>बंदसह</span>
          </label>
        )}

        {reportType === 'MigratedFD' && (
          <>
            <label className="flex items-center gap-1 text-[10.5px] font-semibold text-white cursor-pointer bg-white/15 border border-white/30 px-1.5 h-6 rounded shrink-0">
              <input
                type="checkbox"
                checked={migratedUseAsOfDate}
                onChange={(e) => setMigratedUseAsOfDate(e.target.checked)}
                className="w-3 h-3 accent-white rounded cursor-pointer"
              />
              <span>तारीख</span>
            </label>
            {migratedUseAsOfDate && (
              <>
                <div className="flex items-center bg-white/95 rounded h-6 px-1 shrink-0">
                  <CbsDateInput
                    maxToday
                    value={asOfDate}
                    onChange={(e) => setAsOfDate(e.target.value)}
                    className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent text-slate-900 focus:outline-none w-[86px]"
                  />
                </div>
                <label className="flex items-center gap-1 text-[10.5px] font-semibold text-white cursor-pointer bg-white/15 border border-white/30 px-1.5 h-6 rounded shrink-0">
                  <input
                    type="checkbox"
                    checked={migratedOnlyLiveAsOf}
                    onChange={(e) => setMigratedOnlyLiveAsOf(e.target.checked)}
                    className="w-3 h-3 accent-white rounded cursor-pointer"
                  />
                  <span>शिल्लक</span>
                </label>
              </>
            )}
          </>
        )}

        {showDateRange && (
          <>
            {reportType === 'RenewedFD' && (
              <label className="flex items-center gap-1 text-[10.5px] font-semibold text-white cursor-pointer bg-white/15 border border-white/30 px-1.5 h-6 rounded shrink-0">
                <input
                  type="checkbox"
                  checked={renewalAllDates}
                  onChange={(e) => setRenewalAllDates(e.target.checked)}
                  className="w-3 h-3 accent-white rounded cursor-pointer"
                />
                <span>सर्व</span>
              </label>
            )}
            {reportType === 'MaturityDue' && (
              <label className="flex items-center gap-1 text-[10.5px] font-semibold text-white cursor-pointer bg-white/15 border border-white/30 px-1.5 h-6 rounded shrink-0">
                <input
                  type="checkbox"
                  checked={includePriorMaturedDue}
                  onChange={(e) => setIncludePriorMaturedDue(e.target.checked)}
                  className="w-3 h-3 accent-white rounded cursor-pointer"
                />
                <span>मागील देयसह</span>
              </label>
            )}
            {reportType === 'MemberLedger' && (
              <label className="flex items-center gap-1 text-[10.5px] font-semibold text-white cursor-pointer bg-white/15 border border-white/30 px-1.5 h-6 rounded shrink-0">
                <input
                  type="checkbox"
                  checked={ledgerFullHistory}
                  onChange={(e) => setLedgerFullHistory(e.target.checked)}
                  className="w-3 h-3 accent-white rounded cursor-pointer"
                />
                <span>संपूर्ण</span>
              </label>
            )}
            <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1 h-6 shrink-0">
              <CbsDateInput
                maxToday
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                disabled={(reportType === 'MemberLedger' && ledgerFullHistory) || (reportType === 'RenewedFD' && renewalAllDates) || (reportType === 'MaturityDue' && includePriorMaturedDue)}
                className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[86px]"
              />
              <span className="text-[10px] text-slate-500 font-bold">ते</span>
              <CbsDateInput
                maxToday
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                disabled={reportType === 'RenewedFD' && renewalAllDates}
                className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[86px]"
              />
            </div>
          </>
        )}

        {reportType === 'VoucherPassing' && (
          <select
            value={voucherPassingStatus}
            onChange={(e) => setVoucherPassingStatus(e.target.value)}
            className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
          >
            <option value="ALL">सर्व स्थिती</option>
            <option value="Approved">मंजूर</option>
            <option value="Pending">प्रलंबित</option>
          </select>
        )}

        {reportType === 'CustomerSummary' && (
          <select
            value={summaryViewMode}
            onChange={(e) => {
              const next = e.target.value as 'DualColumn' | 'Detailed';
              setSummaryViewMode(next);
              setPdfPaperPreset(next === 'Detailed' ? 'a4-landscape' : 'a4-portrait');
            }}
            className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
          >
            <option value="DualColumn">२-स्तंभी</option>
            <option value="Detailed">तपशीलवार</option>
          </select>
        )}

        <input
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="शोधा..."
          className="h-6 w-24 border border-white/40 rounded px-1.5 text-[11px] bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none shrink-0"
        />

        <select
          value={signatureTier}
          onChange={(e) => setSignatureTier(e.target.value as CbsSignatureTier)}
          className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        >
          <option value="3-tier">३-स्तरीय</option>
          <option value="4-tier">४-स्तरीय</option>
        </select>

        <select
          value={pdfPaperPreset}
          onChange={(e) => setPdfPaperPreset(e.target.value as CbsPaperPreset)}
          className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        >
          <option value="a4-landscape">A4 लँडस्केप</option>
          <option value="legal-landscape">Legal लँडस्केप</option>
          <option value="a4-portrait">A4 पोर्ट्रेट</option>
          <option value="legal-portrait">Legal पोर्ट्रेट</option>
        </select>
      </>
    );

    const pdfExtraRight = (
      <button
        type="button"
        onClick={() => setScreenMode('interactive')}
        className="h-6 px-2 rounded bg-white/20 hover:bg-white/30 text-white border border-white/35 text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
        title="इंटरअ‍ॅक्टिव्ह यादी (नूतनीकरण व ड्रिलडाऊन) उघडा"
      >
        <Table2 size={12} />
        <span className="hidden xl:inline">इंटरअ‍ॅक्टिव्ह यादी</span>
      </button>
    );

    return (
      <CbsQuestPdfReportViewer
        title={getReportTitle()}
        pdfUrl={pdfUrl}
        filename={pdfFilename}
        loading={loading || pdfLoading}
        loadingText={pdfLoading ? 'मुदत ठेव QuestPDF अहवाल तयार होत आहे...' : 'मुदत ठेव अहवाल लोड होत आहे...'}
        error={pdfError}
        onView={() => {
          if (reportType === 'MemberLedger') {
            fetchLedgerCustomerOptions(branchID, selectedSchemeId);
            if (selectedCustomerID === -1 || selectedCustomerID > 0) fetchCustomerLedgerData(selectedCustomerID);
          } else {
            fetchReportData();
          }
          setPdfReloadTick((t) => t + 1);
        }}
        onExportExcel={handleExportExcel}
        hasData={getHasData()}
        onClose={onClose}
        toolbarControls={pdfToolbar}
        extraRightControls={pdfExtraRight}
      />
    );
  }

  return (
    <CbsReportLayout
      defaultPaperSize={paperSize}
      allowPaperSizeToggle={true}
      reportTitle={getReportTitle()}
      reportSubtitle={getReportSubtitle()}
      periodText={getPeriodText()}
      branchName={activeBranchName}
      sansthaInfo={sansthaDetail}
      summaryBanner={renderSummaryBanner()}
      signatureTier={signatureTier}
      signatureTitles={signatureTitles}
      onExportExcel={handleExportExcel}
      toolbarSecondRow={extraToolbarControls}
      isLoading={loading}
      hasData={getHasData()}
      preparedBy={user?.username || 'Admin'}
      emptyState={
        reportType === 'MemberLedger' && !customerLedger ? (
          <div className="py-16 text-center text-slate-500 font-medium border border-dashed border-slate-300 rounded bg-white">
            <Search size={32} className="mx-auto mb-2 text-slate-400 opacity-60" />
            {ledgerOptionsError ? (
              <p className="text-xs font-bold text-rose-700 bg-rose-50 inline-block px-3 py-1.5 rounded border border-rose-200">
                ⚠️ {ledgerOptionsError}
              </p>
            ) : (
              <>
                <p className="text-xs font-bold text-slate-700">खातावणी पाहण्यासाठी प्रथम ठेव प्रकार निवडा व शोध बॉक्समधून ठेवीदार नाव, जुना ठेव क्र. किंवा &ldquo;सर्व खाती&rdquo; निवडा.</p>
                <p className="text-[11px] text-slate-400 mt-1">(Select FD Scheme first, then search by Depositor Name / Old FD No or choose &ldquo;All Accounts&rdquo;)</p>
              </>
            )}
          </div>
        ) : (
          <div className="py-12 text-center text-slate-500 font-medium border border-dashed border-slate-300 rounded bg-white">
            <Users size={32} className="mx-auto mb-2 text-slate-400 opacity-60" />
            <p className="text-xs font-bold text-slate-700">निवडलेल्या निकषांनुसार कोणतीही माहिती उपलब्ध नाही.</p>
          </div>
        )
      }
    >
      {/* ============================================================
          VIEW 1: CUSTOMER SUMMARY (९. मुदतबंद ठेव यादी - Dual Column & Detailed)
          ============================================================ */}
      {reportType === 'CustomerSummary' && (
        <div className="space-y-4">
          {/* Dual-Column Print Format */}
          {summaryViewMode === 'DualColumn' && (
            <div className="overflow-x-auto">
              {(() => {
                const half = Math.ceil(filteredCustomerSummary.length / 2);
                const leftRows = filteredCustomerSummary.slice(0, half);
                const rightRows = filteredCustomerSummary.slice(half);

                return (
                  <table className="cbs-table w-full border-collapse border border-slate-900 text-xs">
                    <thead>
                      <tr className="bg-slate-100 text-slate-900 border-b border-slate-900 text-center font-bold text-[11px]">
                        {/* Left Column Header */}
                        <th className="border border-slate-900 py-1.5 px-1 w-[4%] text-center">अ.नं.</th>
                        <th className="border border-slate-900 py-1.5 px-1.5 w-[8%] text-center font-mono">खाते क्र.</th>
                        <th className="border border-slate-900 py-1.5 px-2.5 w-[24%] text-left">खातेदाराचे नाव</th>
                        <th className="border border-slate-900 py-1.5 px-2 w-[14%] text-right font-extrabold">रक्कम (₹)</th>
                        
                        {/* Divider / Right Column Header */}
                        <th className="border border-slate-900 py-1.5 px-1 w-[4%] text-center border-l-2 border-l-slate-900">अ.नं.</th>
                        <th className="border border-slate-900 py-1.5 px-1.5 w-[8%] text-center font-mono">खाते क्र.</th>
                        <th className="border border-slate-900 py-1.5 px-2.5 w-[24%] text-left">खातेदाराचे नाव</th>
                        <th className="border border-slate-900 py-1.5 px-2 w-[14%] text-right font-extrabold">रक्कम (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: half }).map((_, i) => {
                        const left = leftRows[i];
                        const right = rightRows[i];
                        return (
                          <tr key={`dual-row-${i}`} className="hover:bg-slate-50 text-slate-900 text-[11px] leading-tight">
                            {/* Left cell */}
                            <td className="border border-slate-900 py-1 px-1 text-center font-mono font-medium">
                              {i + 1}
                            </td>
                            <td className="border border-slate-900 py-1 px-1.5 text-center font-mono font-bold text-slate-900">
                              {left ? (left.cifNo || left.accountNo) : ''}
                            </td>
                            <td className="border border-slate-900 py-1 px-2.5 text-left font-medium truncate max-w-[200px]" title={left?.customerName}>
                              {left ? left.customerName : ''}
                            </td>
                            <td className="border border-slate-900 py-1 px-2 text-right font-mono font-bold text-slate-950">
                              {left ? Number(left.depositAmount).toFixed(2) : ''}
                            </td>

                            {/* Right cell */}
                            <td className="border border-slate-900 py-1 px-1 text-center font-mono font-medium border-l-2 border-l-slate-900">
                              {right ? half + i + 1 : ''}
                            </td>
                            <td className="border border-slate-900 py-1 px-1.5 text-center font-mono font-bold text-slate-900">
                              {right ? (right.cifNo || right.accountNo) : ''}
                            </td>
                            <td className="border border-slate-900 py-1 px-2.5 text-left font-medium truncate max-w-[200px]" title={right?.customerName}>
                              {right ? right.customerName : ''}
                            </td>
                            <td className="border border-slate-900 py-1 px-2 text-right font-mono font-bold text-slate-950">
                              {right ? Number(right.depositAmount).toFixed(2) : ''}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-900 text-xs">
                        <td colSpan={3} className="border border-slate-900 py-1.5 px-3 text-right uppercase tracking-wider">
                          एकूण खातेदार: <strong className="font-mono">{filteredCustomerSummary.length}</strong>
                        </td>
                        <td className="border border-slate-900 py-1.5 px-2 text-right font-mono font-black text-slate-950">
                          ₹ {fmtCurrency(totalCustomerSummaryDeposit)}
                        </td>
                        <td colSpan={3} className="border border-slate-900 py-1.5 px-3 text-right uppercase tracking-wider border-l-2 border-l-slate-900">
                          एकूण ठेवी: <strong className="font-mono">{totalCustomerSummaryFdCount}</strong>
                        </td>
                        <td className="border border-slate-900 py-1.5 px-2 text-right font-mono font-black text-slate-950">
                          ₹ {fmtCurrency(totalCustomerSummaryDeposit)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                );
              })()}
            </div>
          )}

          {/* Detailed Drilldown View */}
          {summaryViewMode === 'Detailed' && (
            <div className="overflow-x-auto">
              <table className="cbs-table w-full border-collapse border border-slate-900 text-xs">
                <thead>
                  <tr className="bg-slate-100 text-slate-900 border-b border-slate-900 text-center font-bold">
                    <th className="border border-slate-900 py-1.5 px-1 w-[4%] text-center">तपशील</th>
                    <th className="border border-slate-900 py-1.5 px-1 w-[4%] text-center">अ.नं.</th>
                    <th className="border border-slate-900 py-1.5 px-2 w-[12%] text-center font-mono">खाते / CIF क्र.</th>
                    <th className="border border-slate-900 py-1.5 px-3 w-[28%] text-left">खातेदाराचे नाव</th>
                    <th className="border border-slate-900 py-1.5 px-2 w-[10%] text-center">एकूण ठेवी</th>
                    <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-right font-extrabold">एकूण ठेव रक्कम (₹)</th>
                    <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-right font-bold">एकूण मुदतपूर्ती (₹)</th>
                    <th className="border border-slate-900 py-1.5 px-2 w-[10%] text-center font-mono">मोबाईल नं.</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCustomerSummary.map((cust, idx) => {
                    const isExpanded = expandedCustomerIds.includes(cust.customerID);
                    return (
                      <React.Fragment key={`cust-summary-${cust.customerID || idx}`}>
                        <tr 
                          onClick={() => {
                            setExpandedCustomerIds(prev => 
                              prev.includes(cust.customerID)
                                ? prev.filter(id => id !== cust.customerID)
                                : [...prev, cust.customerID]
                            );
                          }}
                          className="hover:bg-slate-50 cursor-pointer text-slate-900 text-[11px]"
                        >
                          <td className="border border-slate-900 py-1 px-1 text-center">
                            <button 
                              type="button"
                              className="w-4 h-4 inline-flex items-center justify-center rounded bg-slate-100 hover:bg-primary hover:text-white font-bold text-xs"
                            >
                              {isExpanded ? '−' : '+'}
                            </button>
                          </td>
                          <td className="border border-slate-900 py-1 px-1 text-center font-mono font-medium">{idx + 1}</td>
                          <td className="border border-slate-900 py-1 px-2 text-center font-mono font-bold text-primary">
                            {cust.cifNo || cust.accountNo}
                          </td>
                          <td className="border border-slate-900 py-1 px-3 text-left font-bold text-slate-950">
                            {cust.customerName}
                          </td>
                          <td className="border border-slate-900 py-1 px-2 text-center">
                            <span className="bg-amber-50 text-[#7C2418] border border-amber-200 px-2 py-0.5 rounded-full font-bold text-[10px] font-mono">
                              {cust.fdCount} {cust.fdCount > 1 ? 'ठेवी' : 'ठेव'}
                            </span>
                          </td>
                          <td className="border border-slate-900 py-1 px-2 text-right font-mono font-bold text-emerald-800 text-xs">
                            ₹ {fmtCurrency(cust.depositAmount)}
                          </td>
                          <td className="border border-slate-900 py-1 px-2 text-right font-mono font-bold text-[#5A1A14]">
                            ₹ {fmtCurrency(cust.maturityAmount)}
                          </td>
                          <td className="border border-slate-900 py-1 px-2 text-center font-mono text-[10px] text-slate-600">
                            {cust.mobileNo || '-'}
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr className="bg-slate-50 border-b-2 border-slate-400">
                            <td colSpan={8} className="p-2 border border-slate-900">
                              <div className="bg-white p-2 rounded border border-slate-300">
                                <div className="flex justify-between items-center text-xs font-bold text-slate-800 mb-1 pb-1 border-b">
                                  <span>{cust.customerName} - वैयक्तिक मुदत ठेव पावत्या तपशील:</span>
                                  <span className="text-primary font-mono">एकूण ठेवी: {cust.fdCount} | एकूण रक्कम: ₹ {fmtCurrency(cust.depositAmount)}</span>
                                </div>
                                <table className="w-full border-collapse border border-slate-300 text-[11px]">
                                  <thead>
                                    <tr className="bg-slate-100 text-slate-800 text-center font-bold">
                                      <th className="border border-slate-300 p-1">पावती क्र.</th>
                                      <th className="border border-slate-300 p-1 text-left">योजना</th>
                                      <th className="border border-slate-300 p-1">ठेव तारीख</th>
                                      <th className="border border-slate-300 p-1 text-right">ठेव रक्कम (₹)</th>
                                      <th className="border border-slate-300 p-1">व्याज दर %</th>
                                      <th className="border border-slate-300 p-1">मुदतपूर्ती तारीख</th>
                                      <th className="border border-slate-300 p-1 text-right">मुदतपूर्ती रक्कम (₹)</th>
                                      <th className="border border-slate-300 p-1">स्थिती</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {cust.accounts.map((acc, aIdx) => (
                                      <tr key={acc.fdAccountID || aIdx} className="hover:bg-amber-50/50">
                                        <td className="border border-slate-300 p-1 text-center font-mono font-bold text-primary">
                                          {acc.accountNo}
                                          {acc.legacyAccountNumber && (
                                            <span className="text-[10px] text-amber-900 bg-amber-50 px-1 rounded border border-amber-300 ml-1">
                                              {acc.legacyAccountNumber}
                                            </span>
                                          )}
                                        </td>
                                        <td className="border border-slate-300 p-1 text-left">{acc.schemeName}</td>
                                        <td className="border border-slate-300 p-1 text-center font-mono">{formatDisplayDate(acc.openingDate)}</td>
                                        <td className="border border-slate-300 p-1 text-right font-mono font-bold text-emerald-800">
                                          ₹ {fmtCurrency(acc.depositAmount)}
                                        </td>
                                        <td className="border border-slate-300 p-1 text-center font-mono">{acc.interestRate}%</td>
                                        <td className="border border-slate-300 p-1 text-center font-mono">{formatDisplayDate(acc.maturityDate)}</td>
                                        <td className="border border-slate-300 p-1 text-right font-mono font-bold text-[#5A1A14]">
                                          ₹ {fmtCurrency(acc.maturityAmount)}
                                        </td>
                                        <td className="border border-slate-300 p-1 text-center">
                                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800">
                                            {acc.status}
                                          </span>
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-900 text-xs">
                    <td colSpan={4} className="border border-slate-900 py-1.5 px-3 text-right uppercase tracking-wider">
                      एकूण बेरीज (Grand Total - {filteredCustomerSummary.length} खातेदार):
                    </td>
                    <td className="border border-slate-900 py-1.5 px-2 text-center font-mono font-bold text-primary">
                      {totalCustomerSummaryFdCount} ठेवी
                    </td>
                    <td className="border border-slate-900 py-1.5 px-2 text-right font-mono font-black text-emerald-950 bg-emerald-100/50">
                      ₹ {fmtCurrency(totalCustomerSummaryDeposit)}
                    </td>
                    <td className="border border-slate-900 py-1.5 px-2 text-right font-mono font-black text-[#4A1410] bg-amber-100/50">
                      ₹ {fmtCurrency(totalCustomerSummaryMaturity)}
                    </td>
                    <td className="border border-slate-900 py-1.5 px-2 text-center"></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          VIEW 2: MEMBER LEDGER (४. मुदत ठेव खातावणी विवरणपत्र)
          ============================================================ */}
      {reportType === 'MemberLedger' && customerLedger && ledgerViewData && (
        <div
          key={`fd-ledger-${ledgerViewMode}-${selectedCustomerID}-${selectedLedgerFdAccountId}`}
          className="space-y-3"
        >
          {/* Compact View Mode, Address & Period Strip (non-duplicating) */}
          <div className="border border-slate-300 px-2.5 py-1.5 bg-slate-50/70 rounded-xs text-[10.5px] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-slate-700">
              <span
                className={`px-2 py-0.5 rounded font-bold border ${
                  ledgerViewMode === 'consolidated'
                    ? 'bg-orange-50 text-[#5A1A14] border-amber-300'
                    : 'bg-primary/10 text-primary border-primary/30'
                }`}
              >
                {ledgerViewMode === 'consolidated'
                  ? 'प्रदर्शन: एकत्रित खातावणी (Consolidated)'
                  : ledgerViewData.activeSingleAccount
                  ? `प्रदर्शन: सिंगल पावती (${ledgerViewData.activeSingleAccount.accountNo})`
                  : 'प्रदर्शन: सिंगल (खातेनिहाय)'}
              </span>
              {customerLedger.address && !customerLedger.isAllCustomers && (
                <span>
                  <strong className="text-slate-800">पत्ता:</strong> {customerLedger.address}
                </span>
              )}
            </div>
            <div className="font-mono text-slate-700">
              <strong className="font-sans text-slate-800">कालावधी: </strong>
              {customerLedger.fromDate
                ? `${formatDisplayDate(customerLedger.fromDate)} ते ${customerLedger.toDate ? formatDisplayDate(customerLedger.toDate) : 'आज'}`
                : `ठेव तारखेपासून ते ${customerLedger.toDate ? formatDisplayDate(customerLedger.toDate) : formatDisplayDate(toDate)} (संपूर्ण इतिहास)`}
            </div>
          </div>

          {/* Scheme-grouped Ledger Content */}
          {ledgerViewData.visibleGroups.length === 0 ? (
            <div className="p-4 text-center text-slate-500 border border-slate-300 rounded bg-white">
              निवडलेल्या ठेव प्रकारानुसार कोणतीही मुदत ठेव खाती आढळली नाहीत.
            </div>
          ) : (
            <div className="space-y-5">
              {ledgerViewData.visibleGroups.map((grp, gIdx) => {
                const visibleAccounts = grp.visibleAccounts;

                return (
                  <div key={`${ledgerViewMode}-${grp.fdSchemeID || gIdx}`} className="space-y-2.5">
                    {/* Scheme Section Header (shown when multiple visible schemes, All Accounts, or Consolidated view) */}
                    {(ledgerViewData.visibleGroups.length > 1 || customerLedger.isAllCustomers || ledgerViewMode === 'consolidated') && (
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-primary/10 border border-primary/40 border-l-4 border-l-primary px-3 py-1.5 rounded-xs text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-primary">
                            ठेव प्रकार: {grp.schemeName} {grp.schemeCode ? `(${grp.schemeCode})` : ''}
                          </span>
                          <span className="px-1.5 py-0.2 bg-white text-slate-800 border border-slate-300 rounded font-mono font-bold text-[10px]">
                            {grp.displayCount} खाती
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono font-bold">
                          <span className="text-slate-700">मुद्दल: ₹ {fmtCurrency(grp.displayDeposit)}</span>
                          <span className="text-rose-800">नावे: ₹ {fmtCurrency(grp.displayDebit)}</span>
                          <span className="text-emerald-800">जमा: ₹ {fmtCurrency(grp.displayCredit)}</span>
                          <span className="text-[#4A1410]">अखेर शिल्लक: ₹ {fmtCurrency(grp.displayClosing)}</span>
                        </div>
                      </div>
                    )}

                      {ledgerViewMode === 'consolidated' ? (
                        <div className="border border-slate-900 rounded-xs overflow-hidden bg-white shadow-xs">
                          {/* Consolidated Summary Header Strip */}
                          <div className="flex flex-wrap justify-between items-center bg-slate-100 px-2.5 py-1.5 border-b border-slate-900 gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-slate-900">
                                एकत्रित मुदत ठेव खातावणी ({grp.schemeName})
                              </span>
                              <span className="text-[10.5px] font-mono font-bold bg-primary/10 text-primary border border-primary/20 px-2 py-0.5 rounded">
                                समाविष्ट खाती: {grp.consolidated.accountsCount}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono font-bold text-slate-800">
                              एकूण ठेव मुद्दल: <span className="text-emerald-800">₹ {fmtCurrency(grp.consolidated.totalDepositAmount)}</span>
                              {' | '}मुदतपूर्ती मूल्य: <span className="text-[#5A1A14]">₹ {fmtCurrency(grp.consolidated.totalMaturityAmount)}</span>
                            </div>
                          </div>

                          {/* Included FD Accounts Mini-Summary Table */}
                          <div className="p-2 bg-slate-50/70 border-b border-slate-400">
                            <div className="text-[10.5px] font-bold text-slate-700 mb-1">
                              समाविष्ट मुदत ठेव पावत्यांचा गोषवारा (Included FD Receipts):
                            </div>
                            <div className="overflow-x-auto">
                              <table className="cbs-table w-full border-collapse border border-slate-400 text-[10.5px] bg-white">
                                <thead>
                                  <tr className="bg-slate-200/70 text-slate-900 font-bold text-center">
                                    <th className="border border-slate-400 py-1 px-1.5">#</th>
                                    <th className="border border-slate-400 py-1 px-1.5 text-left">FD पावती क्र.</th>
                                    <th className="border border-slate-400 py-1 px-1.5 text-left">जुनी पावती</th>
                                    {customerLedger.isAllCustomers && (
                                      <th className="border border-slate-400 py-1 px-1.5 text-left">खातेदार (CIF)</th>
                                    )}
                                    <th className="border border-slate-400 py-1 px-1.5">ठेव दि.</th>
                                    <th className="border border-slate-400 py-1 px-1.5">मुदत दि.</th>
                                    <th className="border border-slate-400 py-1 px-1.5">दर %</th>
                                    <th className="border border-slate-400 py-1 px-1.5 text-right">मुद्दल (₹)</th>
                                    <th className="border border-slate-400 py-1 px-1.5 text-right">आरंभी (₹)</th>
                                    <th className="border border-slate-400 py-1 px-1.5 text-right">अखेर शिल्लक (₹)</th>
                                    <th className="border border-slate-400 py-1 px-1.5">स्थिती</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {grp.accounts.map((acc, idx) => (
                                    <tr key={acc.fdAccountID || idx} className="hover:bg-slate-50">
                                      <td className="border border-slate-300 py-0.5 px-1.5 text-center font-mono">{idx + 1}</td>
                                      <td className="border border-slate-300 py-0.5 px-1.5 font-mono font-bold text-primary">{acc.accountNo}</td>
                                      <td className="border border-slate-300 py-0.5 px-1.5 font-mono text-amber-800 font-semibold">{acc.legacyAccountNumber || '-'}</td>
                                      {customerLedger.isAllCustomers && (
                                        <td className="border border-slate-300 py-0.5 px-1.5">
                                          <span className="font-semibold text-slate-900">{acc.customerName}</span>
                                          {acc.cifNo && <span className="ml-1 font-mono text-[9.5px] text-slate-500">({acc.cifNo})</span>}
                                        </td>
                                      )}
                                      <td className="border border-slate-300 py-0.5 px-1.5 text-center font-mono">{formatDisplayDate(acc.openingDate)}</td>
                                      <td className="border border-slate-300 py-0.5 px-1.5 text-center font-mono">{formatDisplayDate(acc.maturityDate)}</td>
                                      <td className="border border-slate-300 py-0.5 px-1.5 text-center font-mono">{acc.interestRate}%</td>
                                      <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono font-semibold">₹ {fmtCurrency(acc.depositAmount)}</td>
                                      <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono">₹ {fmtCurrency(acc.openingBalance ?? 0)}</td>
                                      <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono font-bold text-[#4A1410]">₹ {fmtCurrency(acc.closingBalance ?? 0)}</td>
                                      <td className="border border-slate-300 py-0.5 px-1.5 text-center text-[10px]">{acc.status}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>

                          {/* Consolidated Chronological Ledger Table (Landscape with Separate Principal & Interest Columns) */}
                          <div className="overflow-x-auto">
                            {(() => {
                              const consTotals = grp.consolidated.transactions.reduce(
                                (accTot, tx) => {
                                  const c = classifyFdLedgerTxAmounts(tx);
                                  accTot.principalDr += c.principalDr;
                                  accTot.principalCr += c.principalCr;
                                  accTot.interestPosted += c.interestPosted;
                                  accTot.interestPaid += c.interestPaid;
                                  return accTot;
                                },
                                { principalDr: 0, principalCr: 0, interestPosted: 0, interestPaid: 0 }
                              );
                              return (
                            <table className="cbs-table cbs-single-row-table w-full border-collapse border border-slate-900 text-[10.5px] leading-tight">
                              <thead>
                                <tr className="bg-slate-100 text-slate-900 font-bold border-b border-slate-900 text-center whitespace-nowrap">
                                  <th className="border border-slate-900 py-1 px-1">#</th>
                                  <th className="border border-slate-900 py-1 px-1.5">दिनांक</th>
                                  <th className="border border-slate-900 py-1 px-1.5 text-left">FD पावती (जुनी)</th>
                                  <th className="border border-slate-900 py-1 px-1.5">व्हाउचर क्र.</th>
                                  <th className="border border-slate-900 py-1 px-1.5 text-left">तपशील (Narration)</th>
                                  <th className="border border-slate-900 py-1 px-1.5 text-right text-rose-900 bg-rose-50/50">मुद्दल नावे Dr (₹)</th>
                                  <th className="border border-slate-900 py-1 px-1.5 text-right text-emerald-900 bg-emerald-50/50">मुद्दल जमा Cr (₹)</th>
                                  <th className="border border-slate-900 py-1 px-1.5 text-right text-teal-900 bg-teal-50/60">व्याज पोस्टिंग (₹)</th>
                                  <th className="border border-slate-900 py-1 px-1.5 text-right text-amber-950 bg-amber-50/60">व्याज अदा / MIS (₹)</th>
                                  <th className="border border-slate-900 py-1 px-1.5 text-right text-slate-950 bg-slate-100">शिल्लक (₹)</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(() => {
                                  const consBf = resolveOpeningBreakdown(
                                    grp.consolidated.openingBalance,
                                    grp.consolidated.openingPrincipalBalance,
                                    grp.consolidated.openingInterestBalance
                                  );
                                  if (!(consBf.ob > 0 || Boolean(customerLedger.fromDate))) return null;
                                  const bfDateStr = customerLedger.fromDate ? formatDisplayDate(customerLedger.fromDate) : '-';
                                  if (!consBf.hasSplit) {
                                    return (
                                      <tr className="bg-slate-100/90 font-bold text-slate-800 text-[11px] italic">
                                        <td className="border border-slate-900 py-1 px-1 text-center font-mono text-slate-500">-</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-center font-mono">{bfDateStr}</td>
                                        <td className="border border-slate-900 py-1 px-1.5 font-mono text-slate-600">{grp.consolidated.accountsCount} खाती</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-center font-mono text-slate-500">-</td>
                                        <td className="border border-slate-900 py-1 px-2 font-semibold text-slate-700">
                                          एकत्रित मागील शिल्लक (Consolidated Opening B/F)
                                        </td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-slate-950 bg-slate-200/60">
                                          ₹ {fmtCurrency(consBf.ob)}
                                        </td>
                                      </tr>
                                    );
                                  }
                                  return (
                                    <>
                                      <tr className="bg-slate-100/90 font-bold text-slate-800 text-[11px] italic">
                                        <td className="border border-slate-900 py-1 px-1 text-center font-mono text-slate-500">-</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-center font-mono">{bfDateStr}</td>
                                        <td className="border border-slate-900 py-1 px-1.5 font-mono text-slate-600">{grp.consolidated.accountsCount} खाती</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-center font-mono text-slate-500">-</td>
                                        <td className="border border-slate-900 py-1 px-2 font-semibold text-slate-800">
                                          एकत्रित मागील मुद्दल शिल्लक (Opening Principal B/F)
                                        </td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-slate-950 bg-slate-200/60">
                                          ₹ {fmtCurrency(consBf.op)}
                                        </td>
                                      </tr>
                                      <tr className="bg-teal-50/50 font-bold text-slate-800 text-[11px]">
                                        <td className="border border-slate-900 py-1 px-1 text-center font-mono text-slate-500">-</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-center font-mono">{bfDateStr}</td>
                                        <td className="border border-slate-900 py-1 px-1.5 font-mono text-slate-600">{grp.consolidated.accountsCount} खाती</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-center font-mono text-slate-500">-</td>
                                        <td className="border border-slate-900 py-1 px-2 font-semibold text-teal-900">
                                          एकत्रित मागील व्याज पोस्टिंग शिल्लक (Opening Interest B/F)
                                        </td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-teal-800 bg-teal-50/70">
                                          ₹ {fmtCurrency(consBf.oi)}
                                        </td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                        <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-slate-950 bg-teal-100/40">
                                          ₹ {fmtCurrency(consBf.ob)}
                                        </td>
                                      </tr>
                                    </>
                                  );
                                })()}
                                {grp.consolidated.transactions.length > 0 ? (
                                  grp.consolidated.transactions.map((tx, tIdx) => {
                                    const c = classifyFdLedgerTxAmounts(tx);
                                    const isDebit = c.rawDr > 0;
                                    return (
                                      <tr key={`${tx.fdTransactionID}-${tx.fdAccountID}-${tIdx}`} className="text-[10.5px] leading-tight hover:bg-slate-50">
                                        <td className="border border-slate-900 py-0.5 px-1 text-center font-mono text-slate-600 whitespace-nowrap">{tIdx + 1}</td>
                                        <td className="border border-slate-900 py-0.5 px-1.5 text-center font-mono whitespace-nowrap">{formatDisplayDate(tx.transactionDate)}</td>
                                        <td
                                          className="border border-slate-900 py-0.5 px-1.5 font-mono text-[10px] whitespace-nowrap max-w-[175px] truncate"
                                          title={`${tx.accountNo || '-'}${tx.legacyAccountNumber ? ` (जुनी: ${tx.legacyAccountNumber})` : ''}${customerLedger.isAllCustomers && tx.customerName ? ` - ${tx.customerName}` : ''}`}
                                        >
                                          <span className="font-bold text-primary">{tx.accountNo || '-'}</span>
                                          {tx.legacyAccountNumber && (
                                            <span className="ml-1 text-amber-800 font-semibold">({tx.legacyAccountNumber})</span>
                                          )}
                                          {customerLedger.isAllCustomers && tx.customerName && (
                                            <span className="ml-1 font-sans text-[9.5px] text-slate-600">{tx.customerName}</span>
                                          )}
                                        </td>
                                        <td className="border border-slate-900 py-0.5 px-1.5 text-center font-mono font-semibold text-[#5A1A14] whitespace-nowrap">
                                          <span>{tx.voucherNo || '-'}</span>
                                          {tx.passingStatus && (
                                            <span
                                              className={`ml-1 inline-block px-1 py-0 rounded text-[8.5px] font-bold border ${
                                                tx.passingStatus === 'Pending'
                                                  ? 'bg-amber-100 text-amber-800 border-amber-300'
                                                  : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                              }`}
                                            >
                                              {tx.passingStatus === 'Pending' ? 'प्रलंबित' : 'मंजूर'}
                                            </span>
                                          )}
                                        </td>
                                        <td className="border border-slate-900 py-0.5 px-1.5 whitespace-nowrap max-w-[260px] truncate" title={formatSafeFdNarration(tx.narration, tx.transactionType, tx.voucherNo, tx.accountNo, tx.legacyAccountNumber)}>
                                          <span>{formatSafeFdNarration(tx.narration, tx.transactionType, tx.voucherNo, tx.accountNo, tx.legacyAccountNumber)}</span>
                                          {renderFdTxTypePill(tx.transactionType, tx.voucherNo, isDebit)}
                                        </td>
                                        <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-bold text-rose-700 bg-rose-50/20 whitespace-nowrap">
                                          {c.principalDr > 0 ? `₹ ${fmtCurrency(c.principalDr)}` : <span className="text-slate-300 font-normal">-</span>}
                                        </td>
                                        <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-bold text-emerald-700 bg-emerald-50/20 whitespace-nowrap">
                                          {c.principalCr > 0 ? `₹ ${fmtCurrency(c.principalCr)}` : <span className="text-slate-300 font-normal">-</span>}
                                        </td>
                                        <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-bold text-teal-800 bg-teal-50/25 whitespace-nowrap">
                                          {c.interestPosted > 0 ? `₹ ${fmtCurrency(c.interestPosted)}` : <span className="text-slate-300 font-normal">-</span>}
                                        </td>
                                        <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-bold text-amber-900 bg-amber-50/30 whitespace-nowrap">
                                          {c.interestPaid > 0 ? `₹ ${fmtCurrency(c.interestPaid)}` : <span className="text-slate-300 font-normal">-</span>}
                                        </td>
                                        <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-black text-slate-950 bg-slate-50/50 whitespace-nowrap">
                                          ₹ {fmtCurrency(tx.balance)}
                                        </td>
                                      </tr>
                                    );
                                  })
                                ) : (
                                  <tr>
                                    <td colSpan={10} className="border border-slate-900 p-4 text-center text-slate-500 italic">
                                      निवडलेल्या कालावधीत कोणतेही व्यवहार उपलब्ध नाहीत.
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                              <tfoot>
                                <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-900 text-xs">
                                  <td colSpan={5} className="border border-slate-900 py-1.5 px-3 text-right uppercase tracking-wider">
                                    एकत्रित कालावधी बेरीज ({grp.schemeName}):
                                  </td>
                                  <td className="border border-slate-900 py-1.5 px-1.5 text-right font-mono font-bold text-rose-900 bg-rose-100/60 whitespace-nowrap">
                                    ₹ {fmtCurrency(consTotals.principalDr)}
                                  </td>
                                  <td className="border border-slate-900 py-1.5 px-1.5 text-right font-mono font-bold text-emerald-900 bg-emerald-100/60 whitespace-nowrap">
                                    ₹ {fmtCurrency(consTotals.principalCr)}
                                  </td>
                                  <td className="border border-slate-900 py-1.5 px-1.5 text-right font-mono font-bold text-teal-900 bg-teal-100/60 whitespace-nowrap">
                                    ₹ {fmtCurrency(consTotals.interestPosted)}
                                  </td>
                                  <td className="border border-slate-900 py-1.5 px-1.5 text-right font-mono font-bold text-amber-950 bg-amber-100/70 whitespace-nowrap">
                                    ₹ {fmtCurrency(consTotals.interestPaid)}
                                  </td>
                                  <td className="border border-slate-900 py-1.5 px-1.5 text-right font-mono font-black text-[#4A1410] bg-amber-100/60 whitespace-nowrap">
                                    ₹ {fmtCurrency(grp.consolidated.closingBalance)}
                                  </td>
                                </tr>
                                <tr className="bg-slate-50 text-[10px] text-slate-700 border-t border-slate-300">
                                  <td colSpan={10} className="py-1 px-3 border border-slate-900">
                                    {(() => {
                                      const consBf = resolveOpeningBreakdown(
                                        grp.consolidated.openingBalance,
                                        grp.consolidated.openingPrincipalBalance,
                                        grp.consolidated.openingInterestBalance
                                      );
                                      const consClose = Number(grp.consolidated.closingBalance ?? 0);
                                      return (
                                        <>
                                          <span className="font-semibold text-slate-900">ऑडिट ताळमेळ (Consolidated Balance Equation): </span>
                                          आरंभी शिल्लक: <span className="font-mono font-bold">₹ {fmtCurrency(consBf.ob)}</span>
                                          {consBf.hasSplit && (
                                            <span className="text-slate-600 ml-1">(मुद्दल: ₹ {fmtCurrency(consBf.op)} + व्याज: ₹ {fmtCurrency(consBf.oi)})</span>
                                          )}
                                          {' '}+ मुद्दल जमा: <span className="font-mono font-bold text-emerald-700">₹ {fmtCurrency(consTotals.principalCr)}</span>
                                          {' '}- मुद्दल नावे: <span className="font-mono font-bold text-rose-700">₹ {fmtCurrency(consTotals.principalDr)}</span>
                                          {consTotals.interestPosted > 0 && (
                                            <span className="text-teal-800 font-semibold ml-1">
                                              | व्याज पोस्टिंग: ₹ {fmtCurrency(consTotals.interestPosted)}
                                            </span>
                                          )}
                                          {consTotals.interestPaid > 0 && (
                                            <span className="text-amber-900 font-semibold ml-1">
                                              | व्याज अदा / MIS वर्ग: ₹ {fmtCurrency(consTotals.interestPaid)}
                                            </span>
                                          )}
                                          {' '}={' '}
                                          <strong className="text-slate-950">
                                            अंतिम शिल्लक (Closing Balance): <span className="font-mono font-bold text-[#5A1A14]">₹ {fmtCurrency(consClose)}</span>
                                          </strong>
                                        </>
                                      );
                                    })()}
                                  </td>
                                </tr>
                              </tfoot>
                            </table>
                              );
                            })()}
                          </div>
                        </div>
                      ) : (
                        <>
                          {visibleAccounts.map((acc, aIdx) => (
                            <div key={acc.fdAccountID || aIdx} className="border border-slate-900 rounded-xs mt-2 overflow-hidden bg-white shadow-xs">
                              {/* Account Summary Header Strip */}
                              <div className="flex flex-wrap justify-between items-center bg-slate-100 px-2.5 py-1.5 border-b border-slate-900 gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-bold text-slate-900">
                                    FD पावती नं.: <span className="font-mono text-primary text-sm font-black">{acc.accountNo}</span>
                                  </span>
                                  {acc.legacyAccountNumber && (
                                    <span className="text-[10px] text-amber-900 bg-amber-50 border border-amber-300 px-1.5 py-0.2 rounded font-mono font-bold" title="जुना पावती क्र.">
                                      जुनी पावती: {acc.legacyAccountNumber}
                                    </span>
                                  )}
                                  <span className="text-[11px] font-semibold text-slate-700 bg-white px-2 py-0.5 rounded border border-slate-300">
                                    {acc.schemeName}
                                  </span>
                                  {(acc.renewalCount || 0) > 0 && (
                                    <span
                                      className="text-[10px] font-bold text-indigo-900 bg-indigo-50 border border-indigo-300 px-1.5 py-0.5 rounded"
                                      title="समान पावती क्रमांकावर नूतनीकरण झालेली अखंड खातावणी"
                                    >
                                      नूतनीकरण: {acc.renewalCount} {acc.originalOpeningDate ? `(मूळ दि. ${formatDisplayDate(acc.originalOpeningDate)})` : ''}
                                    </span>
                                  )}
                                  {customerLedger.isAllCustomers && acc.customerName && (
                                    <span className="text-[11px] font-bold text-slate-900 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                                      खातेदार: {acc.customerName} {acc.cifNo ? `(${acc.cifNo})` : ''}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-2">
                                  <span
                                    className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                                      acc.status === 'Active'
                                        ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                        : acc.status === 'Matured'
                                        ? 'bg-amber-100 text-amber-900 border-amber-300'
                                        : 'bg-slate-200 text-slate-800 border-slate-400'
                                    }`}
                                  >
                                    {acc.status === 'Active' ? '● चालू (Active)' : acc.status === 'Matured' ? '● मुदत भरली (Matured)' : `● ${acc.status}`}
                                  </span>
                                </div>
                              </div>

                              {/* Account Metadata Quick Strip */}
                              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 p-2 bg-slate-50/50 border-b border-slate-300 text-[11px]">
                                <div>
                                  <span className="text-slate-500 block text-[10px]">ठेव दिनांक:</span>
                                  <strong className="font-mono text-slate-900">{formatDisplayDate(acc.openingDate)}</strong>
                                </div>
                                <div>
                                  <span className="text-slate-500 block text-[10px]">मुदतपूर्ती दिनांक:</span>
                                  <strong className="font-mono text-slate-900">{formatDisplayDate(acc.maturityDate)}</strong>
                                </div>
                                <div>
                                  <span className="text-slate-500 block text-[10px]">कालावधी:</span>
                                  <strong className="font-mono text-slate-900">
                                    {acc.durationValue
                                      ? `${acc.durationValue} ${acc.durationType === 'Days' ? 'दिवस' : 'महिने'}`
                                      : (acc.durationMonths ? `${acc.durationMonths} महिने` : '-')}
                                  </strong>
                                </div>
                                <div>
                                  <span className="text-slate-500 block text-[10px]">मुद्दल ठेव रक्कम:</span>
                                  <strong className="font-mono text-emerald-800 font-bold">₹ {fmtCurrency(acc.depositAmount)}</strong>
                                </div>
                                <div>
                                  <span className="text-slate-500 block text-[10px]">व्याज दर:</span>
                                  <strong className="font-mono text-slate-900">{acc.interestRate}%</strong>
                                </div>
                                <div>
                                  <span className="text-slate-500 block text-[10px]">मुदतपूर्ती रक्कम:</span>
                                  <strong className="font-mono text-[#5A1A14] font-bold">₹ {fmtCurrency(acc.maturityAmount)}</strong>
                                </div>
                                <div>
                                  <span className="text-slate-500 block text-[10px]">वारसदार (Nominee):</span>
                                  <span className="text-slate-800 font-medium truncate block" title={acc.nomineeName || '-'}>
                                    {acc.nomineeName ? `${acc.nomineeName} (${acc.nomineeRelation || '-'})` : '-'}
                                  </span>
                                </div>
                              </div>

                              {/* Lien Warning Banner (if Encumbered) */}
                              {acc.isLienMarked && (
                                <div className="bg-amber-100/80 border-b border-amber-400 p-2 flex items-center justify-between text-amber-950 text-[11px]">
                                  <div className="flex items-center gap-2">
                                    <span className="text-base">🔒</span>
                                    <span>
                                      <strong className="font-bold text-amber-900">तारण नोंद (Lien Warning):</strong> सदर मुदत ठेव पावती कर्जासाठी तारण (Lien Marked) ठेवलेली आहे.
                                      {acc.lienLoanAccountNo && (
                                        <span className="ml-1 font-mono font-bold">कर्ज खाते क्र.: {acc.lienLoanAccountNo}</span>
                                      )}
                                      {acc.lienAmount !== undefined && acc.lienAmount > 0 && (
                                        <span className="ml-1 font-mono font-bold">| तारण रक्कम: ₹ {fmtCurrency(acc.lienAmount)}</span>
                                      )}
                                    </span>
                                  </div>
                                  <span className="text-[10px] bg-amber-200 text-amber-900 font-bold px-2 py-0.5 rounded border border-amber-400">
                                    कर्ज नील झाल्याशिवाय पावती बंद करू नये
                                  </span>
                                </div>
                              )}

                              {/* Double-Entry Ledger Table (Landscape with Separate Principal & Interest Columns) */}
                              <div className="overflow-x-auto">
                                {(() => {
                                  const accTotals = (acc.transactions || []).reduce(
                                    (accTot, tx) => {
                                      const c = classifyFdLedgerTxAmounts(tx);
                                      accTot.principalDr += c.principalDr;
                                      accTot.principalCr += c.principalCr;
                                      accTot.interestPosted += c.interestPosted;
                                      accTot.interestPaid += c.interestPaid;
                                      return accTot;
                                    },
                                    { principalDr: 0, principalCr: 0, interestPosted: 0, interestPaid: 0 }
                                  );
                                  return (
                                <table className="cbs-table cbs-single-row-table w-full border-collapse border border-slate-900 text-[10.5px] leading-tight">
                                  <thead>
                                    <tr className="bg-slate-100 text-slate-900 font-bold border-b border-slate-900 text-center whitespace-nowrap">
                                      <th className="border border-slate-900 py-1 px-1">#</th>
                                      <th className="border border-slate-900 py-1 px-1.5">दिनांक</th>
                                      <th className="border border-slate-900 py-1 px-1.5">व्हाउचर क्र.</th>
                                      <th className="border border-slate-900 py-1 px-1.5 text-left">तपशील (Narration / Details)</th>
                                      <th className="border border-slate-900 py-1 px-1.5 text-right text-rose-900 bg-rose-50/50">
                                        मुद्दल नावे Dr (₹)
                                      </th>
                                      <th className="border border-slate-900 py-1 px-1.5 text-right text-emerald-900 bg-emerald-50/50">
                                        मुद्दल जमा Cr (₹)
                                      </th>
                                      <th className="border border-slate-900 py-1 px-1.5 text-right text-teal-900 bg-teal-50/60">
                                        व्याज पोस्टिंग (₹)
                                      </th>
                                      <th className="border border-slate-900 py-1 px-1.5 text-right text-amber-950 bg-amber-50/60">
                                        व्याज अदा / MIS (₹)
                                      </th>
                                      <th className="border border-slate-900 py-1 px-1.5 text-right text-slate-950 bg-slate-100">
                                        शिल्लक (₹)
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {(() => {
                                      const accBf = resolveOpeningBreakdown(
                                        acc.openingBalance,
                                        acc.openingPrincipalBalance,
                                        acc.openingInterestBalance
                                      );
                                      if (!(accBf.ob > 0 || Boolean(customerLedger.fromDate))) return null;
                                      const accBfDate = customerLedger.fromDate
                                        ? formatDisplayDate(customerLedger.fromDate)
                                        : formatDisplayDate(acc.openingDate);

                                      if (!accBf.hasSplit) {
                                        return (
                                          <tr className="bg-slate-100/90 font-bold text-slate-800 text-[11px] italic">
                                            <td className="border border-slate-900 py-1 px-1 text-center font-mono text-slate-500">-</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-center font-mono">{accBfDate}</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-center font-mono text-slate-500">-</td>
                                            <td className="border border-slate-900 py-1 px-2 font-semibold text-slate-700">
                                              मागील शिल्लक (Opening Balance B/F)
                                            </td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-slate-950 bg-slate-200/60">
                                              ₹ {fmtCurrency(accBf.ob)}
                                            </td>
                                          </tr>
                                        );
                                      }

                                      return (
                                        <>
                                          <tr className="bg-slate-100/90 font-bold text-slate-800 text-[11px] italic">
                                            <td className="border border-slate-900 py-1 px-1 text-center font-mono text-slate-500">-</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-center font-mono">{accBfDate}</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-center font-mono text-slate-500">-</td>
                                            <td className="border border-slate-900 py-1 px-2 font-semibold text-slate-800">
                                              मागील मुद्दल शिल्लक (Opening Principal B/F)
                                            </td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-slate-950 bg-slate-200/60">
                                              ₹ {fmtCurrency(accBf.op)}
                                            </td>
                                          </tr>
                                          <tr className="bg-teal-50/50 font-bold text-slate-800 text-[11px]">
                                            <td className="border border-slate-900 py-1 px-1 text-center font-mono text-slate-500">-</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-center font-mono">{accBfDate}</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-center font-mono text-slate-500">-</td>
                                            <td className="border border-slate-900 py-1 px-2 font-semibold text-teal-900">
                                              मागील व्याज पोस्टिंग शिल्लक (Opening Interest B/F)
                                            </td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-teal-800 bg-teal-50/70">
                                              ₹ {fmtCurrency(accBf.oi)}
                                            </td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-right font-mono text-slate-400">-</td>
                                            <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-slate-950 bg-teal-100/40">
                                              ₹ {fmtCurrency(accBf.ob)}
                                            </td>
                                          </tr>
                                        </>
                                      );
                                    })()}

                                    {acc.transactions && acc.transactions.length > 0 ? (
                                      acc.transactions.map((tx, tIdx) => {
                                        const c = classifyFdLedgerTxAmounts(tx);
                                        const isDebit = c.rawDr > 0;
                                        const isInterestRow = c.interestPosted > 0 || c.interestPaid > 0;
                                        const isClosure = c.principalDr > 0;

                                        return (
                                          <tr
                                            key={tx.fdTransactionID || tIdx}
                                            className={`text-[10.5px] leading-tight hover:bg-slate-50 transition-colors ${
                                              isClosure
                                                ? 'bg-rose-50/20'
                                                : c.interestPaid > 0
                                                ? 'bg-amber-50/20'
                                                : isInterestRow
                                                ? 'bg-teal-50/20'
                                                : ''
                                            }`}
                                          >
                                            <td className="border border-slate-900 py-0.5 px-1 text-center font-mono text-slate-600 whitespace-nowrap">
                                              {tIdx + 1}
                                            </td>
                                            <td className="border border-slate-900 py-0.5 px-1.5 text-center font-mono whitespace-nowrap">
                                              {formatDisplayDate(tx.transactionDate)}
                                            </td>
                                            <td className="border border-slate-900 py-0.5 px-1.5 text-center font-mono font-semibold text-[#5A1A14] whitespace-nowrap">
                                              <span>{tx.voucherNo || '-'}</span>
                                              {tx.passingStatus && (
                                                <span
                                                  className={`ml-1 inline-block px-1 py-0 rounded text-[8.5px] font-bold border ${
                                                    tx.passingStatus === 'Pending'
                                                      ? 'bg-amber-100 text-amber-800 border-amber-300'
                                                      : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                                  }`}
                                                >
                                                  {tx.passingStatus === 'Pending' ? 'प्रलंबित' : 'मंजूर'}
                                                </span>
                                              )}
                                            </td>
                                            <td
                                              className="border border-slate-900 py-0.5 px-1.5 whitespace-nowrap max-w-[300px] truncate"
                                              title={formatSafeFdNarration(tx.narration, tx.transactionType, tx.voucherNo, acc.accountNo, acc.legacyAccountNumber)}
                                            >
                                              <span className="font-medium text-slate-900">
                                                {formatSafeFdNarration(tx.narration, tx.transactionType, tx.voucherNo, acc.accountNo, acc.legacyAccountNumber)}
                                              </span>
                                              {renderFdTxTypePill(tx.transactionType, tx.voucherNo, isDebit)}
                                            </td>
                                            <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-bold text-rose-700 bg-rose-50/20 whitespace-nowrap">
                                              {c.principalDr > 0 ? `₹ ${fmtCurrency(c.principalDr)}` : <span className="text-slate-300 font-normal">-</span>}
                                            </td>
                                            <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-bold text-emerald-700 bg-emerald-50/20 whitespace-nowrap">
                                              {c.principalCr > 0 ? `₹ ${fmtCurrency(c.principalCr)}` : <span className="text-slate-300 font-normal">-</span>}
                                            </td>
                                            <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-bold text-teal-800 bg-teal-50/25 whitespace-nowrap">
                                              {c.interestPosted > 0 ? `₹ ${fmtCurrency(c.interestPosted)}` : <span className="text-slate-300 font-normal">-</span>}
                                            </td>
                                            <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-bold text-amber-900 bg-amber-50/30 whitespace-nowrap">
                                              {c.interestPaid > 0 ? `₹ ${fmtCurrency(c.interestPaid)}` : <span className="text-slate-300 font-normal">-</span>}
                                            </td>
                                            <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-black text-slate-950 bg-slate-50/50 whitespace-nowrap">
                                              ₹ {fmtCurrency(tx.balance)}
                                            </td>
                                          </tr>
                                        );
                                      })
                                    ) : (
                                      <tr>
                                        <td colSpan={9} className="border border-slate-900 p-4 text-center text-slate-500 italic">
                                          निवडलेल्या कालावधीत कोणतेही खातावणी व्यवहार उपलब्ध नाहीत.
                                        </td>
                                      </tr>
                                    )}
                                  </tbody>

                                  <tfoot>
                                    <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-900 text-xs">
                                      <td colSpan={4} className="border border-slate-900 py-1.5 px-3 text-right uppercase tracking-wider">
                                        कालावधी एकूण बेरीज (Period Total):
                                      </td>
                                      <td className="border border-slate-900 py-1.5 px-1.5 text-right font-mono font-bold text-rose-900 bg-rose-100/60 whitespace-nowrap">
                                        ₹ {fmtCurrency(accTotals.principalDr)}
                                      </td>
                                      <td className="border border-slate-900 py-1.5 px-1.5 text-right font-mono font-bold text-emerald-900 bg-emerald-100/60 whitespace-nowrap">
                                        ₹ {fmtCurrency(accTotals.principalCr)}
                                      </td>
                                      <td className="border border-slate-900 py-1.5 px-1.5 text-right font-mono font-bold text-teal-900 bg-teal-100/60 whitespace-nowrap">
                                        ₹ {fmtCurrency(accTotals.interestPosted)}
                                      </td>
                                      <td className="border border-slate-900 py-1.5 px-1.5 text-right font-mono font-bold text-amber-950 bg-amber-100/70 whitespace-nowrap">
                                        ₹ {fmtCurrency(accTotals.interestPaid)}
                                      </td>
                                      <td className="border border-slate-900 py-1.5 px-1.5 text-right font-mono font-black text-[#4A1410] bg-amber-100/60 whitespace-nowrap">
                                        ₹ {fmtCurrency(acc.closingBalance ?? (acc.transactions?.slice(-1)[0]?.balance ?? acc.depositAmount))}
                                      </td>
                                    </tr>

                                    <tr className="bg-slate-50 text-[10px] text-slate-700 border-t border-slate-300">
                                      <td colSpan={9} className="py-1 px-3 border border-slate-900">
                                        {(() => {
                                          const accBf = resolveOpeningBreakdown(
                                            acc.openingBalance,
                                            acc.openingPrincipalBalance,
                                            acc.openingInterestBalance
                                          );
                                          const accClose = Number(acc.closingBalance ?? 0);
                                          return (
                                            <>
                                              <span className="font-semibold text-slate-900">ऑडिट ताळमेळ (Audit Balance Equation): </span>
                                              आरंभी शिल्लक: <span className="font-mono font-bold">₹ {fmtCurrency(accBf.ob)}</span>
                                              {accBf.hasSplit && (
                                                <span className="text-slate-600 ml-1">(मुद्दल: ₹ {fmtCurrency(accBf.op)} + व्याज: ₹ {fmtCurrency(accBf.oi)})</span>
                                              )}
                                              {' '}+ मुद्दल जमा: <span className="font-mono font-bold text-emerald-700">₹ {fmtCurrency(accTotals.principalCr)}</span>
                                              {' '}- मुद्दल नावे: <span className="font-mono font-bold text-rose-700">₹ {fmtCurrency(accTotals.principalDr)}</span>
                                              {accTotals.interestPosted > 0 && (
                                                <span className="text-teal-800 font-semibold ml-1">
                                                  | व्याज पोस्टिंग: ₹ {fmtCurrency(accTotals.interestPosted)}
                                                </span>
                                              )}
                                              {accTotals.interestPaid > 0 && (
                                                <span className="text-amber-900 font-semibold ml-1">
                                                  | व्याज अदा / MIS वर्ग: ₹ {fmtCurrency(accTotals.interestPaid)}
                                                </span>
                                              )}
                                              {' '}={' '}
                                              <strong className="text-slate-950">
                                                अंतिम शिल्लक (Closing Balance): <span className="font-mono font-bold text-[#5A1A14]">₹ {fmtCurrency(accClose)}</span>
                                              </strong>
                                            </>
                                          );
                                        })()}
                                      </td>
                                    </tr>
                                  </tfoot>
                                </table>
                                  );
                                })()}
                              </div>
                            </div>
                          ))}
                        </>
                      )}
                  </div>
                );
              })}

              {/* Grand Total Banner when multiple visible schemes are rendered */}
              {ledgerViewData.visibleGroups.length > 1 && (
                <div className="border-2 border-slate-900 bg-slate-100 px-3 py-2 rounded-xs text-xs flex flex-wrap items-center justify-between gap-2 font-bold">
                  <span className="text-slate-950">
                    संपूर्ण ठेव प्रकार महाबेरीज ({ledgerViewData.visibleGroups.length} ठेव प्रकार | {ledgerViewData.summary.accountsCount} खाती):
                  </span>
                  <div className="flex flex-wrap items-center gap-4 font-mono">
                    <span>मुद्दल: ₹ {fmtCurrency(ledgerViewData.summary.totalPrincipal)}</span>
                    <span>आरंभी: ₹ {fmtCurrency(ledgerViewData.summary.totalOpening)}</span>
                    <span className="text-rose-800">नावे: ₹ {fmtCurrency(ledgerViewData.summary.totalDebit)}</span>
                    <span className="text-emerald-800">जमा: ₹ {fmtCurrency(ledgerViewData.summary.totalCredit)}</span>
                    <span className="text-[#4A1410] text-sm">अखेर शिल्लक: ₹ {fmtCurrency(ledgerViewData.summary.totalClosing)}</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          VIEW 3: VOUCHER PASSING (६. मुदत ठेव व्हाउचर पासिंग अहवाल)
          ============================================================ */}
      {reportType === 'VoucherPassing' && (
        <div className="overflow-x-auto">
          <table className="cbs-table w-full border-collapse border border-slate-900 text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-900 border-b border-slate-900 text-center font-bold">
                <th className="border border-slate-900 py-1.5 px-1 w-[4%] text-center">#</th>
                <th className="border border-slate-900 py-1.5 px-2 w-[14%] text-center font-mono">व्हाउचर क्र.</th>
                <th className="border border-slate-900 py-1.5 px-2 w-[10%] text-center">तारीख</th>
                <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-left">व्यवहार प्रकार</th>
                <th className="border border-slate-900 py-1.5 px-2 w-[12%] text-center font-mono">FD पावती क्र.</th>
                <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-left">खातेदाराचे नाव</th>
                <th className="border border-slate-900 py-1.5 px-2 w-[13%] text-right font-extrabold">रक्कम (₹)</th>
                <th className="border border-slate-900 py-1.5 px-1 w-[6%] text-center font-mono">स्क्रॉल</th>
                <th className="border border-slate-900 py-1.5 px-2 w-[9%] text-center">स्थिती</th>
              </tr>
            </thead>
            <tbody>
              {filteredVoucherPassing.map((v, idx) => (
                <tr key={v.voucherID || idx} className="hover:bg-slate-50 text-slate-900 text-[11px]">
                  <td className="border border-slate-900 py-1 px-1 text-center font-mono font-medium">{idx + 1}</td>
                  <td className="border border-slate-900 py-1 px-2 text-center font-mono font-bold text-[#5A1A14]">{v.voucherNo}</td>
                  <td className="border border-slate-900 py-1 px-2 text-center font-mono">{formatDisplayDate(v.voucherDate)}</td>
                  <td className="border border-slate-900 py-1 px-2">
                    <span className="font-semibold">{v.transactionType}</span>
                    {v.narration && (
                      <span className="block text-[10px] text-slate-500 truncate max-w-[200px]" title={formatSafeFdNarration(v.narration, v.transactionType, v.voucherNo, v.accountNo)}>
                        {formatSafeFdNarration(v.narration, v.transactionType, v.voucherNo, v.accountNo)}
                      </span>
                    )}
                  </td>
                  <td className="border border-slate-900 py-1 px-2 text-center font-mono font-bold text-slate-800">{v.accountNo || '-'}</td>
                  <td className="border border-slate-900 py-1 px-2 font-medium">{v.customerName || '-'}</td>
                  <td className="border border-slate-900 py-1 px-2 text-right font-mono font-bold text-emerald-800">{fmtCurrency(v.totalAmount)}</td>
                  <td className="border border-slate-900 py-1 px-1 text-center font-mono">{v.scrollNo || '-'}</td>
                  <td className="border border-slate-900 py-1 px-2 text-center">
                    <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${v.status === 'Approved' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-amber-100 text-amber-800 border border-amber-300'}`}>
                      {v.status === 'Approved' ? 'मंजूर' : (v.status === 'Pending' ? 'प्रलंबित' : v.status)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
            {filteredVoucherPassing.length > 0 && (
              <tfoot>
                <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-900 text-xs">
                  <td colSpan={6} className="border border-slate-900 py-1.5 px-3 text-right uppercase tracking-wider">
                    एकूण व्हाउचर रक्कम बेरीज (Total):
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono font-black text-emerald-950 bg-emerald-100/50">
                    ₹ {fmtCurrency(totalVoucherPassingSum)}
                  </td>
                  <td colSpan={2} className="border border-slate-900 py-1.5 px-2 text-center"></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {/* ============================================================
          VIEW 4: DELETED ENTRIES & ROLLBACK (७. मुदत ठेव रद्द नोंदी व रोलबॅक)
          ============================================================ */}
      {reportType === 'DeletedEntries' && (
        <div className="overflow-x-auto">
          <table className="cbs-table w-full border-collapse border border-slate-900 text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-900 border-b border-slate-900 text-center font-bold">
                <th className="border border-slate-900 py-1.5 px-1 w-[4%] text-center">#</th>
                <th className="border border-slate-900 py-1.5 px-2 w-[13%] text-center">रद्द दिनांक & वेळ</th>
                <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-left">रद्द नोंद प्रकार</th>
                <th className="border border-slate-900 py-1.5 px-2 w-[13%] text-center font-mono">FD पावती क्र.</th>
                <th className="border border-slate-900 py-1.5 px-2 w-[13%] text-center font-mono">व्हाउचर क्र.</th>
                <th className="border border-slate-900 py-1.5 px-2 w-[11%] text-right font-extrabold">रक्कम (₹)</th>
                <th className="border border-slate-900 py-1.5 px-2 w-[9%] text-center">रद्दकर्ता</th>
                <th className="border border-slate-900 py-1.5 px-2 w-[11%] text-center">पावती रोलबॅक</th>
                <th className="border border-slate-900 py-1.5 px-2 w-[10%] text-left">तपशील / शेरा</th>
              </tr>
            </thead>
            <tbody>
              {filteredDeletedEntries.map((d, idx) => (
                <tr key={d.logID || idx} className="hover:bg-slate-50 text-slate-900 text-[11px]">
                  <td className="border border-slate-900 py-1 px-1 text-center font-mono font-medium">{idx + 1}</td>
                  <td className="border border-slate-900 py-1 px-2 text-center font-mono text-[10px]">{d.deletedDate}</td>
                  <td className="border border-slate-900 py-1 px-2 font-semibold">
                    <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${d.typeBadge === 'ठेव अर्ज रद्द' ? 'bg-rose-100 text-rose-800' : 'bg-purple-100 text-purple-800'}`}>
                      {d.deleteType}
                    </span>
                  </td>
                  <td className="border border-slate-900 py-1 px-2 text-center font-mono font-bold text-slate-900">{d.accountNo || '-'}</td>
                  <td className="border border-slate-900 py-1 px-2 text-center font-mono font-bold text-[#5A1A14]">{d.voucherNo || '-'}</td>
                  <td className="border border-slate-900 py-1 px-2 text-right font-mono font-bold text-rose-800">{fmtCurrency(d.amount)}</td>
                  <td className="border border-slate-900 py-1 px-2 text-center font-medium">{d.deletedBy}</td>
                  <td className="border border-slate-900 py-1 px-2 text-center text-[10px]">
                    <span className={`inline-block px-1.5 py-0.5 rounded font-bold ${d.rollbackInfo.includes('-१') ? 'bg-amber-100 text-amber-900 border border-amber-300' : 'bg-slate-100 text-slate-700'}`}>
                      {d.rollbackInfo}
                    </span>
                  </td>
                  <td className="border border-slate-900 py-1 px-2 text-[10px] text-slate-600 truncate max-w-[160px]" title={d.reasonOrDetails}>
                    {d.reasonOrDetails}
                  </td>
                </tr>
              ))}
            </tbody>
            {filteredDeletedEntries.length > 0 && (
              <tfoot>
                <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-900 text-xs">
                  <td colSpan={5} className="border border-slate-900 py-1.5 px-3 text-right uppercase tracking-wider">
                    एकूण रद्द रक्कम बेरीज (Total):
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono font-black text-rose-900 bg-rose-100/50">
                    ₹ {fmtCurrency(totalDeletedSum)}
                  </td>
                  <td colSpan={3} className="border border-slate-900 py-1.5 px-2 text-center"></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {/* ============================================================
          VIEW 5: MIGRATED FD ACCOUNTS (८. स्थलांतरित मुदत ठेव यादी)
          ============================================================ */}
      {reportType === 'MigratedFD' && (
        <div className="overflow-x-auto">
          <table className="cbs-table w-full border-collapse border border-slate-900 text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-900 border-b border-slate-900 text-center font-bold">
                <th className="border border-slate-900 py-1.5 px-1 w-[3%] text-center">#</th>
                <th className="border border-slate-900 py-1.5 px-2 text-center font-mono">नवीन पावती</th>
                <th className="border border-slate-900 py-1.5 px-2 text-center font-mono">जुनी पावती</th>
                <th className="border border-slate-900 py-1.5 px-2 text-center font-mono">CIF नं.</th>
                <th className="border border-slate-900 py-1.5 px-3 text-left">खातेदाराचे नाव</th>
                <th className="border border-slate-900 py-1.5 px-2 text-left">योजना</th>
                <th className="border border-slate-900 py-1.5 px-2 text-center">ठेव दिनांक</th>
                <th className="border border-slate-900 py-1.5 px-2 text-center">कालावधी</th>
                <th className="border border-slate-900 py-1.5 px-2 text-right font-extrabold">ठेव मुद्दल (₹)</th>
                <th className="border border-slate-900 py-1.5 px-1 text-center">व्याज %</th>
                <th className="border border-slate-900 py-1.5 px-2 text-center">मुदतपूर्ती दिनांक</th>
                <th className="border border-slate-900 py-1.5 px-2 text-right font-bold">मुदतपूर्ती (₹)</th>
                <th className="border border-slate-900 py-1.5 px-2 text-right font-medium">मागील व्याज (₹)</th>
                <th className="border border-slate-900 py-1.5 px-2 text-center">शेवटची व्याज तारीख</th>
                <th className="border border-slate-900 py-1.5 px-2 text-left">वारसदार</th>
                <th className="border border-slate-900 py-1.5 px-1 text-center">स्थिती</th>
              </tr>
            </thead>
            <tbody>
              {filteredData.map((row, idx) => (
                <tr key={row.fdAccountID || idx} className="hover:bg-slate-50 text-slate-900 text-[11px]">
                  <td className="border border-slate-900 py-1 px-1 text-center font-mono font-medium">{idx + 1}</td>
                  <td className="border border-slate-900 py-1 px-2 text-center font-mono font-bold text-primary">{row.accountNo}</td>
                  <td className="border border-slate-900 py-1 px-2 text-center font-mono font-semibold text-amber-900">
                    {row.legacyAccountNumber ? (
                      <span className="bg-amber-50 text-amber-900 px-1 py-0.5 rounded border border-amber-300">
                        {row.legacyAccountNumber}
                      </span>
                    ) : (
                      <span className="text-slate-400">-</span>
                    )}
                  </td>
                  <td className="border border-slate-900 py-1 px-2 text-center font-mono font-bold text-[#5A1A14]">
                    {row.cifNo || '-'}
                  </td>
                  <td className="border border-slate-900 py-1 px-3 text-left font-bold text-slate-950">
                    {row.customerName || row.memberName}
                  </td>
                  <td className="border border-slate-900 py-1 px-2 text-slate-700">{row.schemeName}</td>
                  <td className="border border-slate-900 py-1 px-2 text-center font-mono">{formatDisplayDate(row.openingDate)}</td>
                  <td className="border border-slate-900 py-1 px-2 text-center font-mono text-[10px]">
                    {row.durationValue && row.durationValue > 0
                      ? `${row.durationValue} ${row.durationType === 'Days' ? 'दिवस' : row.durationType === 'Years' ? 'वर्षे' : 'महिने'}`
                      : (row.durationInDays && row.durationInDays > 0 ? `${row.durationInDays} दिवस` : '-')}
                  </td>
                  <td className="border border-slate-900 py-1 px-2 text-right font-mono font-bold text-emerald-800">{fmtCurrency(row.depositAmount)}</td>
                  <td className="border border-slate-900 py-1 px-1 text-center font-mono">{row.interestRate}%</td>
                  <td className="border border-slate-900 py-1 px-2 text-center font-mono">{formatDisplayDate(row.maturityDate)}</td>
                  <td className="border border-slate-900 py-1 px-2 text-right font-mono font-bold text-[#5A1A14]">{fmtCurrency(row.maturityAmount)}</td>
                  <td className="border border-slate-900 py-1 px-2 text-right font-mono font-medium text-amber-800">{fmtCurrency(row.legacyAccruedInt)}</td>
                  <td className="border border-slate-900 py-1 px-2 text-center font-mono text-[10px] text-[#9A3412]">
                    {formatDisplayDate(row.lastInterestPostingDate)}
                  </td>
                  <td className="border border-slate-900 py-1 px-2 text-left text-[10px]">
                    {row.nomineeName ? (
                      <span>
                        {row.nomineeName} {row.nomineeRelation ? `(${row.nomineeRelation})` : ''}
                      </span>
                    ) : (
                      <span className="text-slate-400">-</span>
                    )}
                  </td>
                  <td className="border border-slate-900 py-1 px-1 text-center">
                    <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                      (row.statusAsOfDate || row.status) === 'Active'
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                        : (row.statusAsOfDate || row.status) === 'Matured'
                        ? 'bg-amber-100 text-amber-900 border border-amber-300'
                        : 'bg-slate-100 text-slate-700 border border-slate-300'
                    }`}>
                      {row.statusAsOfDate || row.status}
                    </span>
                    {row.exitDate && row.currentStatus && row.currentStatus !== 'Active' && row.currentStatus !== 'Matured' && (
                      <div className="mt-0.5">
                        <span
                          className="inline-block px-1 py-0.2 rounded text-[8.5px] font-semibold bg-rose-50 text-rose-800 border border-rose-200"
                          title={`सद्यस्थिती: ${row.currentStatus} (दि. ${formatDisplayDate(row.exitDate)})`}
                        >
                          {row.currentStatus === 'Renewed' ? 'नंतर नूतनीकरण' : 'नंतर बंद'}: {formatDisplayDate(row.exitDate)}
                        </span>
                      </div>
                    )}
                    {row.passingStatus && (
                      <div className="mt-0.5">
                        <span
                          className={`inline-block px-1 py-0.2 rounded text-[8.5px] font-bold border ${
                            row.passingStatus === 'Pending'
                              ? 'bg-amber-100 text-amber-800 border-amber-300'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          }`}
                          title={row.voucherNo ? `व्हाउचर क्र.: ${row.voucherNo}` : undefined}
                        >
                          {row.passingStatus === 'Pending' ? 'व्हा.प्रलंबित' : 'व्हा.मंजूर'}
                        </span>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            {filteredData.length > 0 && (
              <tfoot>
                <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-900 text-xs">
                  <td colSpan={8} className="border border-slate-900 py-1.5 px-3 text-right uppercase tracking-wider">
                    {selectedSchemeId > 0 
                      ? `एकूण स्थलांतरित बेरीज (${schemes.find(s => s.fdSchemeID === selectedSchemeId)?.schemeName || 'योजना'} - ${filteredData.length} खाती):`
                      : `एकूण स्थलांतरित बेरीज (${filteredData.length} खाती):`}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono font-black text-emerald-950 bg-emerald-100/50">
                    ₹ {fmtCurrency(totalDepositSum)}
                  </td>
                  <td colSpan={2} className="border border-slate-900 py-1.5 px-2 text-center"></td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono font-black text-[#4A1410] bg-amber-100/50">
                    ₹ {fmtCurrency(totalMaturitySum)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono font-black text-amber-950 bg-amber-100/50">
                    ₹ {fmtCurrency(totalLegacyAccruedSum)}
                  </td>
                  <td colSpan={3} className="border border-slate-900 py-1.5 px-2 text-center"></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {/* ============================================================
          VIEW 5B: RENEWED FD RECEIPTS REPORT (१०. मुदत ठेव नूतनीकरण अहवाल — Strict Single-Line Multi-Column Grid)
          ============================================================ */}
      {reportType === 'RenewedFD' && (() => {
        const isFull = renewalColumnMode === 'full';
        return (
          <div className="overflow-x-auto">
            <table className="cbs-table w-full border-collapse border border-slate-900 text-[10.5px]">
              <thead>
                {/* Top Grouped Header Row */}
                <tr className="text-center font-extrabold text-[10px] border-b border-slate-900">
                  <th colSpan={isFull ? 5 : 3} className="border border-slate-900 py-1 px-1.5 bg-slate-100 text-slate-900">
                    मूळ व खातेदार माहिती
                  </th>
                  <th colSpan={isFull ? 5 : 3} className="border border-slate-900 py-1 px-1.5 bg-amber-50 text-amber-950 border-l-2 border-l-slate-900">
                    जुनी ठेव पावती तपशील (Old Receipt)
                  </th>
                  <th colSpan={isFull ? 4 : 3} className="border border-slate-900 py-1 px-1.5 bg-orange-50 text-[#4A1410] border-l-2 border-l-slate-900">
                    नूतनीकरण व व्याज समायोजन (Interest)
                  </th>
                  <th colSpan={isFull ? 6 : 5} className="border border-slate-900 py-1 px-1.5 bg-emerald-50 text-emerald-950 border-l-2 border-l-slate-900">
                    नवीन नूतनीकृत पावती तपशील (New Receipt)
                  </th>
                  <th colSpan={2} className="border border-slate-900 py-1 px-1.5 bg-slate-100 text-slate-900 border-l-2 border-l-slate-900">
                    अखेर व पासिंग
                  </th>
                </tr>
                {/* Column Sub-Header Row */}
                <tr className="bg-slate-100 text-slate-900 border-b border-slate-900 text-center font-bold text-[10px] whitespace-nowrap">
                  <th className="border border-slate-900 py-1 px-1">#</th>
                  <th className="border border-slate-900 py-1 px-1.5">नूतनीकरण दि.</th>
                  {isFull && <th className="border border-slate-900 py-1 px-1.5">व्हाउचर क्र.</th>}
                  {isFull && <th className="border border-slate-900 py-1 px-1.5">CIF / जुना नं.</th>}
                  <th className="border border-slate-900 py-1 px-2 text-left">खातेदाराचे नाव</th>

                  <th className="border border-slate-900 py-1 px-1.5 bg-amber-50/60 border-l-2 border-l-slate-900">जुनी पावती क्र.</th>
                  {isFull && <th className="border border-slate-900 py-1 px-1.5 bg-amber-50/60">जुना CBS खाते क्र.</th>}
                  {isFull && <th className="border border-slate-900 py-1 px-1.5 bg-amber-50/60 text-left">जुनी योजना</th>}
                  <th className="border border-slate-900 py-1 px-1.5 bg-amber-50/60">जुनी मुदत दि.</th>
                  <th className="border border-slate-900 py-1 px-1.5 bg-amber-50/60 text-right">जुनी मुद्दल (₹)</th>

                  <th className="border border-slate-900 py-1 px-1.5 bg-orange-50/50 border-l-2 border-l-slate-900">नूतनीकरण प्रकार</th>
                  <th className="border border-slate-900 py-1 px-1.5 bg-orange-50/50 text-right">जमा व्याज (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 bg-orange-50/50 text-right">अदा व्याज (₹)</th>
                  {isFull && <th className="border border-slate-900 py-1 px-1.5 bg-orange-50/50">अदा पद्धत</th>}

                  <th className="border border-slate-900 py-1 px-1.5 bg-emerald-50/50 border-l-2 border-l-slate-900">नवीन पावती क्र.</th>
                  {isFull && <th className="border border-slate-900 py-1 px-1.5 bg-emerald-50/50">नवीन CBS खाते क्र.</th>}
                  <th className="border border-slate-900 py-1 px-1.5 bg-emerald-50/50 text-left">नवीन योजना</th>
                  <th className="border border-slate-900 py-1 px-1.5 bg-emerald-50/50">दर % / मुदत</th>
                  <th className="border border-slate-900 py-1 px-1.5 bg-emerald-50/50 text-right">नवीन मुद्दल (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 bg-emerald-50/50">नवीन मुदत दि.</th>

                  <th className="border border-slate-900 py-1 px-1.5 text-right border-l-2 border-l-slate-900">मुदतपूर्ती (₹)</th>
                  <th className="border border-slate-900 py-1 px-1">पासिंग</th>
                </tr>
              </thead>
              <tbody>
                {filteredRenewedData.map((row, idx) => {
                  const oldRecDisplay = row.oldReceiptNo || row.oldLegacyAccountNumber || format14DigitDisplay(row.oldAccountNo);
                  const newRecDisplay = row.newReceiptNo || row.newLegacyAccountNumber || format14DigitDisplay(row.newAccountNo);
                  const typeShort = row.isAutoRenewal
                    ? `ऑटो #${row.renewalCycleNo}`
                    : row.renewalOption === 'PrincipalOnly'
                    ? 'फक्त मुद्दल'
                    : 'मुद्दल+व्याज';
                  return (
                    <tr
                      key={`ren-${row.newFdAccountID}-${idx}`}
                      className="h-6 hover:bg-slate-50 text-slate-900 text-[10.5px] leading-tight whitespace-nowrap"
                    >
                      <td className="border border-slate-900 py-0.5 px-1 text-center font-mono text-slate-700">
                        {idx + 1}
                      </td>
                      <td className="border border-slate-900 py-0.5 px-1.5 text-center font-mono font-semibold">
                        {formatDisplayDate(row.renewalDate)}
                      </td>
                      {isFull && (
                        <td
                          className="border border-slate-900 py-0.5 px-1.5 text-center font-mono text-[10px] text-slate-700 max-w-[140px] truncate"
                          title={row.interestVoucherNo ? `${row.voucherNo} | व्याज: ${row.interestVoucherNo}` : row.voucherNo}
                        >
                          {row.voucherNo || '-'}
                        </td>
                      )}
                      {isFull && (
                        <td className="border border-slate-900 py-0.5 px-1.5 text-center font-mono text-[10px] text-[#5A1A14] font-semibold">
                          {row.legacyCustomerNo ? `${row.cifNo} (${row.legacyCustomerNo})` : (row.cifNo || '-')}
                        </td>
                      )}
                      <td
                        className="border border-slate-900 py-0.5 px-2 font-semibold text-slate-950 max-w-[170px] truncate"
                        title={`${row.customerName} (${row.cifNo || '-'})`}
                      >
                        {row.customerName}
                      </td>

                      {/* Old Receipt Columns */}
                      <td
                        className="border border-slate-900 py-0.5 px-1.5 text-center font-mono font-bold text-amber-900 border-l-2 border-l-slate-900"
                        title={`जुना CBS क्र.: ${format14DigitDisplay(row.oldAccountNo)} | जुनी योजना: ${row.oldSchemeName} (${row.oldInterestRate}%)`}
                      >
                        {oldRecDisplay}
                      </td>
                      {isFull && (
                        <td className="border border-slate-900 py-0.5 px-1.5 text-center font-mono text-[10px] text-slate-700">
                          {format14DigitDisplay(row.oldAccountNo)}
                        </td>
                      )}
                      {isFull && (
                        <td className="border border-slate-900 py-0.5 px-1.5 text-left text-slate-700 max-w-[125px] truncate" title={row.oldSchemeName}>
                          {row.oldSchemeName}
                        </td>
                      )}
                      <td className="border border-slate-900 py-0.5 px-1.5 text-center font-mono text-slate-700">
                        {formatDisplayDate(row.oldMaturityDate)}
                      </td>
                      <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-bold text-slate-900">
                        {fmtCurrency(row.oldDepositAmount)}
                      </td>

                      {/* Renewal & Interest Columns */}
                      <td className="border border-slate-900 py-0.5 px-1.5 text-center border-l-2 border-l-slate-900">
                        <span
                          className={`inline-block px-1 py-0.2 rounded text-[9.5px] font-bold border ${
                            row.isAutoRenewal
                              ? 'bg-purple-50 text-purple-800 border-purple-300'
                              : row.renewalOption === 'PrincipalOnly'
                              ? 'bg-amber-50 text-[#7C2418] border-amber-300'
                              : 'bg-orange-50 text-[#7C2418] border-amber-300'
                          }`}
                          title={`नूतनीकरण फेरी क्र. #${row.renewalCycleNo}`}
                        >
                          {typeShort}
                        </span>
                      </td>
                      <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-semibold text-amber-900">
                        {row.reinvestedInterest > 0 ? fmtCurrency(row.reinvestedInterest) : '-'}
                      </td>
                      <td
                        className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-semibold text-[#7C2418]"
                        title={row.interestPaidOut > 0 ? `अदा पद्धत: ${row.interestPayoutMode}${row.interestVoucherNo ? ` (${row.interestVoucherNo})` : ''}` : undefined}
                      >
                        {row.interestPaidOut > 0 ? fmtCurrency(row.interestPaidOut) : '-'}
                      </td>
                      {isFull && (
                        <td className="border border-slate-900 py-0.5 px-1.5 text-center text-[10px] text-slate-700">
                          {row.interestPayoutMode || '-'}
                        </td>
                      )}

                      {/* New Receipt Columns */}
                      <td className="border border-slate-900 py-0.5 px-1.5 text-center font-mono font-bold text-emerald-900 border-l-2 border-l-slate-900">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSchemeId(0);
                            setLedgerViewMode('single');
                            setSelectedCustomerID(row.customerID);
                            setSelectedLedgerFdAccountId(row.newFdAccountID);
                            setSavedSingleFdAccountId(row.newFdAccountID);
                            handleReportTypeChange('MemberLedger');
                          }}
                          className="text-primary hover:underline cursor-pointer font-bold font-mono"
                          title={`नवीन CBS क्र.: ${format14DigitDisplay(row.newAccountNo)} — खातावणी पाहण्यासाठी क्लिक करा`}
                        >
                          {newRecDisplay}
                        </button>
                      </td>
                      {isFull && (
                        <td className="border border-slate-900 py-0.5 px-1.5 text-center font-mono text-[10px] text-slate-800">
                          {format14DigitDisplay(row.newAccountNo)}
                        </td>
                      )}
                      <td className="border border-slate-900 py-0.5 px-1.5 text-left text-slate-800 max-w-[125px] truncate" title={row.newSchemeName}>
                        {row.newSchemeName}
                      </td>
                      <td className="border border-slate-900 py-0.5 px-1.5 text-center font-mono text-[10px] text-slate-800">
                        {row.newInterestRate}% ({row.newDurationDisplay})
                      </td>
                      <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-bold text-emerald-800">
                        {fmtCurrency(row.newDepositAmount)}
                      </td>
                      <td className="border border-slate-900 py-0.5 px-1.5 text-center font-mono text-slate-800">
                        {formatDisplayDate(row.newMaturityDate)}
                      </td>

                      {/* Maturity & Passing Columns */}
                      <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-bold text-[#5A1A14] border-l-2 border-l-slate-900">
                        {fmtCurrency(row.newMaturityAmount)}
                      </td>
                      <td className="border border-slate-900 py-0.5 px-1 text-center">
                        <span
                          className={`inline-block px-1 py-0.2 rounded text-[9px] font-bold border ${
                            row.passingStatus === 'Pending'
                              ? 'bg-amber-100 text-amber-800 border-amber-300'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          }`}
                          title={row.voucherNo ? `व्हाउचर क्र.: ${row.voucherNo}` : undefined}
                        >
                          {row.passingStatus === 'Pending' ? 'प्रलंबित' : 'मंजूर'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              {filteredRenewedData.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-900 text-[10.5px] whitespace-nowrap">
                    <td colSpan={isFull ? 9 : 5} className="border border-slate-900 py-1 px-2 text-right uppercase">
                      एकूण नूतनीकरण बेरीज ({filteredRenewedData.length} पावत्या):
                    </td>
                    <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-slate-950 bg-amber-100/50">
                      ₹ {fmtCurrency(totalRenewedOldDeposit)}
                    </td>
                    <td className="border border-slate-900 py-1 px-1 border-l-2 border-l-slate-900"></td>
                    <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-amber-950 bg-orange-100/40">
                      ₹ {fmtCurrency(totalRenewedReinvestedInt)}
                    </td>
                    <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-[#4A1410] bg-orange-100/40">
                      ₹ {fmtCurrency(totalRenewedPaidOutInt)}
                    </td>
                    {isFull && <td className="border border-slate-900 py-1 px-1"></td>}
                    <td colSpan={isFull ? 4 : 3} className="border border-slate-900 py-1 px-1 border-l-2 border-l-slate-900"></td>
                    <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-emerald-950 bg-emerald-100/50">
                      ₹ {fmtCurrency(totalRenewedNewDeposit)}
                    </td>
                    <td className="border border-slate-900 py-1 px-1"></td>
                    <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-[#4A1410] bg-amber-100/50 border-l-2 border-l-slate-900">
                      ₹ {fmtCurrency(totalRenewedNewMaturity)}
                    </td>
                    <td className="border border-slate-900 py-1 px-1"></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        );
      })()}

      {/* ============================================================
          VIEW 6: STANDARD FD TABLE (१. नोंदवही, २. बाकी अहवाल, ३. मुदतपूर्ती देय)
          ============================================================ */}
      {reportType !== 'MemberLedger' && reportType !== 'VoucherPassing' && reportType !== 'DeletedEntries' && reportType !== 'MigratedFD' && reportType !== 'CustomerSummary' && reportType !== 'RenewedFD' && (() => {
        const hasAnyLegacyReceipt = filteredData.some((r) => Boolean(r.legacyAccountNumber));
        const hasAnyPassingStatus = filteredData.some((r) => Boolean(r.passingStatus));
        const leadingColSpan = 6 + (hasAnyLegacyReceipt ? 1 : 0);
        const totalPostedInterestSum = reportType === 'Outstanding'
          ? filteredData.reduce((s, r) => s + (r.isInterestCapitalized ? Number(r.postedInterest || 0) : 0), 0)
          : 0;

        return (
        <div className="overflow-x-auto">
          <table className="cbs-table w-full border-collapse border border-slate-900 text-[10px] leading-tight">
            <thead>
              <tr className="bg-slate-100 text-slate-900 border-b border-slate-900 text-center font-bold whitespace-nowrap">
                <th className="border border-slate-900 py-1 px-1 text-center">#</th>
                <th className="border border-slate-900 py-1 px-1.5 text-center">FD पावती क्र.</th>
                {hasAnyLegacyReceipt && (
                  <th className="border border-slate-900 py-1 px-1 text-center">जुनी पावती</th>
                )}
                <th className="border border-slate-900 py-1 px-1 text-center font-mono">CIF नं.</th>
                <th className="border border-slate-900 py-1 px-1.5 text-left">खातेदाराचे नाव</th>
                <th className="border border-slate-900 py-1 px-1.5 text-left">योजना</th>
                <th className="border border-slate-900 py-1 px-1 text-center">ठेव दिनांक</th>
                <th className="border border-slate-900 py-1 px-1.5 text-right font-extrabold">ठेव रक्कम (₹)</th>
                {reportType === 'Outstanding' && (
                  <>
                    <th className="border border-slate-900 py-1 px-1.5 text-right font-bold bg-amber-50 text-amber-900">
                      पोस्ट व्याज (₹)
                    </th>
                    <th className="border border-slate-900 py-1 px-1.5 text-right font-extrabold bg-amber-100/70 text-amber-950">
                      मुद्दल + व्याज (₹)
                    </th>
                  </>
                )}
                <th className="border border-slate-900 py-1 px-1 text-center">व्याज %</th>
                <th className="border border-slate-900 py-1 px-1 text-center">मुदतपूर्ती दि.</th>
                {(reportType === 'Register' || reportType === 'MaturityDue') && (
                  <th className="border border-slate-900 py-1 px-1.5 text-right font-bold">मुदतपूर्ती रक्कम (₹)</th>
                )}
                <th className="border border-slate-900 py-1 px-1 text-center">स्थिती</th>
                {hasAnyPassingStatus && (
                  <th className="border border-slate-900 py-1 px-1 text-center">पासिंग</th>
                )}
                {reportType === 'MaturityDue' && onNavigate && (
                  <th className="border border-slate-900 py-1 px-1.5 text-center print:hidden">कृती</th>
                )}
              </tr>
            </thead>
            <tbody>
              {filteredData.map((row, idx) => (
                <tr
                  key={row.fdAccountID || idx}
                  className={`hover:bg-amber-50/50 text-slate-900 text-[10px] leading-tight ${
                    idx % 2 === 1 ? 'bg-slate-50/40' : 'bg-white'
                  }`}
                >
                  <td className="border border-slate-900 py-0.5 px-1 text-center font-mono font-medium whitespace-nowrap">
                    {idx + 1}
                  </td>
                  <td className="border border-slate-900 py-0.5 px-1.5 text-center font-mono font-bold text-slate-900 whitespace-nowrap">
                    <span>{format14DigitDisplay(row.accountNo)}</span>
                    {reportType === 'Outstanding' && row.isLegacyAccount && (
                      <span
                        className="ml-1 text-[8.5px] text-[#5A1A14] font-bold bg-orange-50 px-1 rounded border border-amber-300"
                        title="स्थलांतरित आरंभिक शिल्लक खाते (Opening Balance)"
                      >
                        OB
                      </span>
                    )}
                  </td>
                  {hasAnyLegacyReceipt && (
                    <td className="border border-slate-900 py-0.5 px-1 text-center font-mono text-amber-900 font-semibold whitespace-nowrap">
                      {row.legacyAccountNumber || '-'}
                    </td>
                  )}
                  <td className="border border-slate-900 py-0.5 px-1 text-center font-mono font-bold text-[#5A1A14] print:text-slate-950 whitespace-nowrap">
                    {row.cifNo || '-'}
                  </td>
                  <td
                    className="border border-slate-900 py-0.5 px-1.5 font-semibold text-slate-950 whitespace-nowrap max-w-[190px] truncate print:whitespace-normal print:max-w-none"
                    title={row.customerName || row.memberName}
                  >
                    {row.customerName || row.memberName}
                  </td>
                  <td
                    className="border border-slate-900 py-0.5 px-1.5 text-slate-700 whitespace-nowrap max-w-[135px] truncate print:whitespace-normal print:max-w-none"
                    title={row.schemeName}
                  >
                    {row.schemeName}
                  </td>
                  <td className="border border-slate-900 py-0.5 px-1 text-center font-mono whitespace-nowrap">
                    {formatDisplayDate(row.openingDate)}
                  </td>
                  <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-bold text-emerald-800 print:text-slate-950 whitespace-nowrap">
                    {fmtCurrency(row.depositAmount)}
                  </td>
                  {reportType === 'Outstanding' && (
                    <>
                      <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono text-emerald-700 print:text-slate-950 whitespace-nowrap">
                        {row.isInterestCapitalized && (row.postedInterest || 0) > 0
                          ? fmtCurrency(row.postedInterest)
                          : '-'}
                      </td>
                      <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-black text-amber-950 print:text-slate-950 bg-amber-50/40 print:bg-transparent whitespace-nowrap">
                        {fmtCurrency(row.totalOutstandingWithInterest ?? row.depositAmount)}
                      </td>
                    </>
                  )}
                  <td className="border border-slate-900 py-0.5 px-1 text-center font-mono whitespace-nowrap">
                    {row.interestRate}%
                  </td>
                  <td className="border border-slate-900 py-0.5 px-1 text-center font-mono whitespace-nowrap">
                    {formatDisplayDate(row.maturityDate)}
                  </td>
                  {(reportType === 'Register' || reportType === 'MaturityDue') && (
                    <td className="border border-slate-900 py-0.5 px-1.5 text-right font-mono font-bold text-[#5A1A14] print:text-slate-950 whitespace-nowrap">
                      {fmtCurrency(row.maturityAmount)}
                    </td>
                  )}
                  <td
                    className="border border-slate-900 py-0.5 px-1 text-center whitespace-nowrap"
                    title={
                      row.exitDate && row.currentStatus && row.currentStatus !== 'Active' && row.currentStatus !== 'Matured'
                        ? `सद्यस्थिती: ${row.currentStatus} (दि. ${formatDisplayDate(row.exitDate)})`
                        : undefined
                    }
                  >
                    <span className={`inline-block px-1 py-0 rounded text-[9px] font-bold ${
                      (row.statusAsOfDate || row.status) === 'Active'
                        ? 'bg-emerald-100 text-emerald-800 print:bg-transparent print:text-slate-950'
                        : (row.statusAsOfDate || row.status) === 'Matured'
                        ? 'bg-amber-100 text-amber-900 print:bg-transparent print:text-slate-950'
                        : 'bg-slate-100 text-slate-700 print:bg-transparent print:text-slate-950'
                    }`}>
                      {row.statusAsOfDate || row.status}
                    </span>
                    {row.exitDate && row.currentStatus && row.currentStatus !== 'Active' && row.currentStatus !== 'Matured' && (
                      <span className="ml-1 text-[8.5px] font-semibold text-rose-800 print:text-slate-700">
                        ({row.currentStatus === 'Renewed' ? 'नूतनी.' : 'बंद'} {formatDisplayDate(row.exitDate)})
                      </span>
                    )}
                  </td>
                  {hasAnyPassingStatus && (
                    <td className="border border-slate-900 py-0.5 px-1 text-center whitespace-nowrap">
                      {row.passingStatus ? (
                        <span
                          className={`inline-block px-1 py-0 rounded text-[9px] font-bold ${
                            row.passingStatus === 'Pending'
                              ? 'bg-amber-100 text-amber-800 print:bg-transparent print:text-slate-950'
                              : 'bg-emerald-50 text-emerald-800 print:bg-transparent print:text-slate-950'
                          }`}
                          title={row.voucherNo ? `व्हाउचर क्र.: ${row.voucherNo}` : undefined}
                        >
                          {row.passingStatus === 'Pending' ? 'प्रलंबित' : 'मंजूर'}
                        </span>
                      ) : (
                        '-'
                      )}
                    </td>
                  )}
                  {reportType === 'MaturityDue' && onNavigate && (
                    <td className="border border-slate-900 py-0.5 px-1.5 text-center whitespace-nowrap print:hidden">
                      <button
                        type="button"
                        onClick={() => {
                          try {
                            sessionStorage.setItem(
                              'cbs_active_customer_transfer',
                              JSON.stringify({
                                fdAccountId: row.fdAccountID,
                                customerId: row.customerID,
                                cifNo: row.cifNo,
                                customerName: row.customerName || row.memberName,
                                action: 'Renewal'
                              })
                            );
                          } catch {}
                          onNavigate('fd-withdrawal', { fdAccountId: row.fdAccountID, customerId: row.customerID, action: 'Renewal' });
                        }}
                        className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[9.5px] font-bold cursor-pointer"
                        title="या पावतीचे थेट नूतनीकरण करा"
                      >
                        नूतनीकरण ➔
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            {filteredData.length > 0 && (
              <tfoot>
                <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-900 text-[10.5px]">
                  <td colSpan={leadingColSpan} className="border border-slate-900 py-1 px-2 text-right uppercase tracking-wider">
                    {selectedSchemeId > 0
                      ? `एकूण मुदत ठेव बेरीज (${schemes.find(s => s.fdSchemeID === selectedSchemeId)?.schemeName || 'निवडलेली योजना'} - ${filteredData.length} खाती):`
                      : `एकूण मुदत ठेव बेरीज (सर्व योजना - ${filteredData.length} खाती):`}
                  </td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-emerald-950 print:text-slate-950 bg-emerald-100/50 print:bg-transparent whitespace-nowrap">
                    ₹ {fmtCurrency(totalDepositSum)}
                  </td>
                  {reportType === 'Outstanding' && (
                    <>
                      <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-emerald-900 print:text-slate-950 bg-amber-50/70 print:bg-transparent whitespace-nowrap">
                        ₹ {fmtCurrency(totalPostedInterestSum)}
                      </td>
                      <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-amber-950 print:text-slate-950 bg-amber-100/70 print:bg-transparent whitespace-nowrap">
                        ₹ {fmtCurrency(totalOutstandingWithInterestSum)}
                      </td>
                    </>
                  )}
                  <td colSpan={2} className="border border-slate-900 py-1 px-1 text-center"></td>
                  {(reportType === 'Register' || reportType === 'MaturityDue') && (
                    <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-[#4A1410] print:text-slate-950 bg-amber-100/50 print:bg-transparent whitespace-nowrap">
                      ₹ {fmtCurrency(totalMaturitySum)}
                    </td>
                  )}
                  <td colSpan={1 + (hasAnyPassingStatus ? 1 : 0)} className="border border-slate-900 py-1 px-1 text-center"></td>
                  {reportType === 'MaturityDue' && onNavigate && (
                    <td className="border border-slate-900 py-1 px-1 text-center print:hidden"></td>
                  )}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        );
      })()}
    </CbsReportLayout>
  );
}
