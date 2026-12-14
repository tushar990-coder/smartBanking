import React, { useState, useEffect, useRef } from 'react';
import api from '../utils/api';
import { toast } from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import * as XLSX from 'xlsx';
import { 
  PlusIcon, 
  ArrowPathIcon, 
  TableCellsIcon,
  CheckCircleIcon,
  DevicePhoneMobileIcon,
  DocumentArrowUpIcon,
  UserGroupIcon,
  MagnifyingGlassIcon,
  ArrowRightIcon,
  SparklesIcon,
  ClockIcon,
  ShieldCheckIcon,
  ArrowDownTrayIcon,
  ArrowUpTrayIcon,
  CalendarDaysIcon,
  ExclamationTriangleIcon,
  XMarkIcon,
  CreditCardIcon,
  TrashIcon
} from '@heroicons/react/24/outline';
import { Lock, AlertCircle } from 'lucide-react';
import BankLedgerSelect from './common/BankLedgerSelect';
import { getCachedMasterData } from '../utils/apiCache';
import { parseMonthlyExcelHeaders } from '../utils/pigmyExcelDateParser';
import CbsDateInput from './common/CbsDateInput';

interface Customer {
  customerID: number;
  cifNo?: string;
  customerName?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  mobileNo?: string;
}

interface Agent {
  pigmyAgentID: number;
  agentName: string;
  agentCode?: string;
  agentNumber?: string;
  branchID?: number;
  branch?: { branchName: string };
}

interface PigmyScheme {
  pigmySchemeID: number;
  schemeCode?: string;
  schemeName: string;
  interestRate?: number;
  status?: string;
  pigmyLiabilityLedgerID?: number;
}

interface PigmyAccount {
  pigmyAccountID: number;
  accountNo: string;
  legacyAccountNumber?: string;
  oldAccountNo?: string;
  openingDate?: string;
  customerID: number;
  pigmyAgentID: number;
  pigmySchemeID?: number;
  pigmyScheme?: PigmyScheme;
  totalDepositedAmount: number;
  status: string;
  customer?: Customer;
  pigmyAgent?: Agent;
  agent?: Agent;
}

interface CollectionHistory {
  collectionId: number;
  receiptNo: string;
  collectionDate: string;
  collectionAmount: number;
  collectionSource: string;
  paymentMode?: string;
  isVoucherGenerated?: boolean;
  voucherId?: number | null;
  remittanceDepositId?: number | null;
  voucherNo?: string | null;
  voucherStatus?: string | null;
  pigmyAccountNo: string;
  customerName?: string;
  agentName: string;
}

interface PigmyCollectionMasterProps {
  voucherId?: number;
  isPassingMode?: boolean;
  onNavigate?: (tab: string, subTab?: string) => void;
}

export default function PigmyCollectionMaster({ voucherId: propVoucherId, isPassingMode: propIsPassingMode, onNavigate }: PigmyCollectionMasterProps = {}) {
  const queryParams = new URLSearchParams(window.location.search);
  const voucherId = propVoucherId || (queryParams.get('voucherId') ? parseInt(queryParams.get('voucherId')!, 10) : undefined);
  const isPassingMode = propIsPassingMode ?? (queryParams.get('passingMode') === 'true');

  const [passingVoucherData, setPassingVoucherData] = useState<any>(null);
  const [passingCollections, setPassingCollections] = useState<any[]>([]);
  const [isBulkPassingVoucher, setIsBulkPassingVoucher] = useState<boolean>(false);
  const [lastVoucherSuccessBanner, setLastVoucherSuccessBanner] = useState<{
    message: string;
    voucherNo?: string;
  } | null>(null);
  const [passingLoading, setPassingLoading] = useState<boolean>(false);
  const [passingActionLoading, setPassingActionLoading] = useState<boolean>(false);
  const [rejectModalOpen, setRejectModalOpen] = useState<boolean>(false);
  const [rejectReason, setRejectReason] = useState<string>('');

  const [activeTab, setActiveTab] = useState<'bulk' | 'monthly' | 'manual' | 'app' | 'history'>('bulk');
  
  // Data States
  const [agents, setAgents] = useState<Agent[]>(
    () => getCachedMasterData<Agent[]>('/api/PigmyAgents') || []
  );
  const [schemes, setSchemes] = useState<PigmyScheme[]>(
    () => getCachedMasterData<PigmyScheme[]>('/api/PigmySchemes') || []
  );
  const [accounts, setAccounts] = useState<PigmyAccount[]>(
    () => getCachedMasterData<PigmyAccount[]>('/api/PigmyAccounts') || []
  );
  const [history, setHistory] = useState<CollectionHistory[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetchingAccounts, setFetchingAccounts] = useState(false);

  // Multi-Pigmy Account Selection Modal State (CIF-First)
  const [customerMatchingPigmys, setCustomerMatchingPigmys] = useState<PigmyAccount[]>([]);
  const [showMultiPigmyModal, setShowMultiPigmyModal] = useState(false);
  const [multiPigmyCustomerInfo, setMultiPigmyCustomerInfo] = useState<{
    name: string;
    cifNo: string;
    customerId?: number;
  } | null>(null);
  const [noPigmyFoundAlert, setNoPigmyFoundAlert] = useState<string | null>(null);

  const loadPassingCollection = async (vId: number) => {
    setPassingLoading(true);
    try {
      const res = await api.get(`/api/PigmyCollections/by-voucher/${vId}`);
      const { collection, collections, isBulkVoucher, account, agent, voucher } = res.data;
      setPassingVoucherData(voucher);
      const colList = Array.isArray(collections) ? collections : (collection ? [collection] : []);
      setPassingCollections(colList);
      const bulkFlag = Boolean(isBulkVoucher) || colList.length > 1;
      setIsBulkPassingVoucher(bulkFlag);
      setActiveTab(bulkFlag ? 'bulk' : 'manual');

      if (account) {
        setManualForm({
          pigmyAccountId: account.pigmyAccountID.toString(),
          collectionDate: (collection?.collectionDate || voucher?.voucherDate || new Date().toISOString()).split('T')[0],
          collectionAmount: (collection?.collectionAmount || voucher?.totalAmount || '').toString()
        });
      }
      const hydratedBankId = Number(res.data?.bankLedgerId || voucher?.bankLedgerId || 0);
      const rawColMode = String(collection?.paymentMode || '').trim().toUpperCase();
      if (hydratedBankId > 0 || (rawColMode && rawColMode !== 'CASH')) {
        setManualPaymentMode('Bank');
        if (hydratedBankId > 0) setManualBankLedgerId(hydratedBankId);
      } else {
        setManualPaymentMode('Cash');
        setManualBankLedgerId(0);
      }
      if (agent) {
        setSelectedAgentId(agent.pigmyAgentID);
      }
    } catch (err: any) {
      console.error('Error loading Pigmy collection voucher:', err);
      toast.error('व्हाउचर लोड करताना त्रुटी आली: ' + (err.response?.data?.message || err.message));
    } finally {
      setPassingLoading(false);
    }
  };

  const handlePassVoucher = async () => {
    if (!voucherId) return;
    if (!window.confirm('आपण खात्रीपूर्वक हे पिग्मी कलेक्शन व्हाउचर मंजूर व पास करू इच्छिता?')) return;
    setPassingActionLoading(true);
    try {
      await api.post('/api/VoucherPosting/Post', { voucherIds: [voucherId] });
      toast.success('व्हाउचर यशस्वीरीत्या मंजूर व पास करण्यात आले!');
      if (onNavigate) {
        onNavigate('voucher-posting');
      } else {
        window.location.href = '/?tab=voucher-posting';
      }
    } catch (err: any) {
      toast.error('व्हाउचर पास करताना त्रुटी: ' + (err.response?.data?.message || err.message));
    } finally {
      setPassingActionLoading(false);
    }
  };

  const handleRejectVoucher = async () => {
    if (!voucherId) return;
    if (!rejectReason.trim()) {
      toast.error('कृपया नामंजूर / रद्द करण्याचे कारण नमूद करा.');
      return;
    }
    setPassingActionLoading(true);
    try {
      await api.delete(`/api/VoucherPosting/${voucherId}?reason=${encodeURIComponent(rejectReason)}`);
      toast.success('व्हाउचर यशस्वीरित्या नामंजूर / रद्द करण्यात आले!');
      setRejectModalOpen(false);
      if (onNavigate) {
        onNavigate('voucher-posting');
      } else {
        window.location.href = '/?tab=voucher-posting';
      }
    } catch (err: any) {
      toast.error('व्हाउचर रद्द करताना त्रुटी: ' + (err.response?.data?.message || err.message));
    } finally {
      setPassingActionLoading(false);
    }
  };

  useEffect(() => {
    if (voucherId) {
      loadPassingCollection(voucherId);
    }
  }, [voucherId]);

  const { user } = useAuth();
  const activeBusinessDate = user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0];
  const isHOUser = user?.role === 'Admin' || user?.role === 'SuperAdmin' || user?.role === 'Super Admin' || user?.role === 'HeadOffice' || user?.role === 'HO_Manager';

  // Bulk Sheet States
  const [selectedAgentId, setSelectedAgentId] = useState<number | ''>('');
  const [selectedBulkSchemeId, setSelectedBulkSchemeId] = useState<number | ''>('');
  const [collectionDate, setCollectionDate] = useState<string>(activeBusinessDate);
  const [bulkAmounts, setBulkAmounts] = useState<{ [accountId: number]: string }>({});
  const [sheetSearchTerm, setSheetSearchTerm] = useState<string>('');
  const [bulkPaymentMode, setBulkPaymentMode] = useState<'Cash' | 'Bank'>('Cash');
  const [bulkBankLedgerId, setBulkBankLedgerId] = useState<number>(0);

  // Sync CBS Business Date if changed
  useEffect(() => {
    if (user?.businessDate) {
      const bDate = user.businessDate.split('T')[0];
      setCollectionDate(bDate);
      setManualForm(prev => ({ ...prev, collectionDate: bDate }));
    }
  }, [user?.businessDate]);

  // Monthly Matrix States
  const [selectedMonthlyAgentId, setSelectedMonthlyAgentId] = useState<number | ''>('');
  const [selectedMonthlySchemeId, setSelectedMonthlySchemeId] = useState<number | ''>('');
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [monthlySuccessBanner, setMonthlySuccessBanner] = useState<string | null>(null);
  const [lastImportedRemittanceInfo, setLastImportedRemittanceInfo] = useState<{
    agentId: number;
    fromDate?: string;
    toDate?: string;
    amount?: number;
  } | null>(null);
  const [existingMonthlyWarning, setExistingMonthlyWarning] = useState<{
    count: number;
    totalAmount: number;
    accountsCount: number;
    monthYear: string;
    monthKey?: string;
    schemeNames?: string[];
    voucheredCount?: number;
    remittedCount?: number;
    unremittedCount?: number;
    minDate?: string | null;
    maxDate?: string | null;
    distinctDays?: number;
    existingDates?: string[];
    existingAccountDates?: string[];
    canBatchDelete?: boolean;
    deleteBlockReason?: string | null;
  } | null>(null);
  const [monthlyImportMode, setMonthlyImportMode] = useState<'FULL' | 'MISSING_DAYS_ONLY'>('FULL');
  const [acknowledgeTotalMismatch, setAcknowledgeTotalMismatch] = useState<boolean>(false);
  const [monthlyImportPreview, setMonthlyImportPreview] = useState<{
    fileName: string;
    totalRows: number;
    matchedAccountsCount: number;
    totalDepositEntries: number;
    totalAmount: number;
    columns: string[];
    daysInMonth?: number;
    swapCorrectedCount?: number;
    missingStartDays1To12?: boolean;
    excelGrandTotal?: number;
    totalMismatchDiff?: number;
    openingDateSkippedCount?: number;
    openingDateSkippedAmount?: number;
    openingDateSkippedSamples?: Array<{
      accountNo: string;
      customerName: string;
      openingDate: string;
      dateStr: string;
      amount: number;
    }>;
    schemeSummary?: Array<{
      schemeId: number;
      schemeName: string;
      accountsCount: number;
      totalAmount: number;
    }>;
    rows: Array<{
      accountNo: string;
      legacyAccountNumber?: string;
      pigmySchemeID?: number;
      schemeName?: string;
      customerName: string;
      pigmyAccountId: number;
      openingDate?: string;
      dailyAmounts: { [dateStr: string]: number };
      rowTotal: number;
      excelTotal?: number;
      isValid: boolean;
      warning?: string;
      isInvalidAccount?: boolean;
    }>;
    skippedRows: Array<{
      rawAccount: string;
      rawName: string;
      reason: string;
    }>;
    hasFutureDates?: boolean;
    futureDatesCount?: number;
    minFutureDate?: string;
    maxFutureDate?: string;
  } | null>(null);

  // Imported Monthly Batches & Safe Batch Delete Modal State
  const canDeleteMonthlyBatch = isHOUser || user?.role === 'Manager' || user?.role === 'BranchManager';
  const [monthlyBatches, setMonthlyBatches] = useState<Array<{
    agentId: number;
    agentName: string;
    schemeId: number;
    schemeName: string;
    monthYear: string;
    monthLabel: string;
    collectionSource: string;
    entriesCount: number;
    accountsCount: number;
    distinctDays: number;
    minDate: string;
    maxDate: string;
    totalAmount: number;
    voucheredCount: number;
    remittedCount: number;
    unremittedCount: number;
    closedAccountCount: number;
    hasDayEndClosed: boolean;
    missingStartDays: boolean;
    canBatchDelete: boolean;
    deleteBlockReason?: string | null;
  }>>([]);
  const [loadingMonthlyBatches, setLoadingMonthlyBatches] = useState<boolean>(false);
  const [batchDeleteTarget, setBatchDeleteTarget] = useState<{
    agentId: number;
    agentName: string;
    schemeId?: number | null;
    schemeName?: string;
    monthYear: string;
    monthLabel: string;
    collectionSource?: string;
    entriesCount: number;
    accountsCount: number;
    minDate?: string | null;
    maxDate?: string | null;
    totalAmount: number;
  } | null>(null);
  const [batchDeleteReason, setBatchDeleteReason] = useState<string>('');
  const [batchDeleteConfirmed, setBatchDeleteConfirmed] = useState<boolean>(false);
  const [batchDeleting, setBatchDeleting] = useState<boolean>(false);

  // Single Unvouchered Receipt Safe Delete Modal State
  const [singleDeleteTarget, setSingleDeleteTarget] = useState<{
    collectionId: number;
    receiptNo: string;
    collectionDate?: string;
    pigmyAccountNo: string;
    customerName?: string;
    agentName?: string;
    collectionAmount: number;
  } | null>(null);
  const [singleDeleteReason, setSingleDeleteReason] = useState<string>('');
  const [singleDeleteConfirmed, setSingleDeleteConfirmed] = useState<boolean>(false);
  const [singleDeleting, setSingleDeleting] = useState<boolean>(false);
  const [previewFilter, setPreviewFilter] = useState<'all' | 'valid' | 'invalid'>('all');
  const [dailyInvalidImports, setDailyInvalidImports] = useState<Array<{ rawAcc: string; rawAmt: number; reason: string }>>([]);
  const [monthlySaving, setMonthlySaving] = useState(false);
  const dailyFileInputRef = useRef<HTMLInputElement>(null);
  const monthlyFileInputRef = useRef<HTMLInputElement>(null);

  // Single Manual Form State
  const [manualForm, setManualForm] = useState({
    pigmyAccountId: '',
    collectionDate: activeBusinessDate,
    collectionAmount: ''
  });
  const [manualPaymentMode, setManualPaymentMode] = useState<'Cash' | 'Bank'>('Cash');
  const [manualBankLedgerId, setManualBankLedgerId] = useState<number>(0);

  // Monthly Payment Mode State
  const [monthlyPaymentMode, setMonthlyPaymentMode] = useState<'Cash' | 'Bank'>('Cash');
  const [monthlyBankLedgerId, setMonthlyBankLedgerId] = useState<number>(0);

  // App Sync State
  const [appSyncPaymentMode, setAppSyncPaymentMode] = useState<'Cash' | 'Bank'>('Cash');
  const [appSyncBankLedgerId, setAppSyncBankLedgerId] = useState<number>(0);
  const [appSyncJson, setAppSyncJson] = useState('[\n  {\n    "pigmyAccountId": 1,\n    "agentId": 1,\n    "collectionDate": "2026-08-09",\n    "collectionAmount": 100,\n    "syncReferenceId": "uuid-1234"\n  }\n]');
  const [mobileQueue, setMobileQueue] = useState<{
    date: string;
    totalCount: number;
    totalAmount: number;
    agentSummaries: any[];
    items: any[];
  } | null>(null);
  const [mobileSyncView, setMobileSyncView] = useState<'queue' | 'json'>('queue');
  const [mobileQueueLoading, setMobileQueueLoading] = useState(false);
  const [selectedQueueAgent, setSelectedQueueAgent] = useState<number | ''>('');

  // Refs for auto-focus keyboard navigation
  const inputRefs = useRef<{ [accountId: number]: HTMLInputElement | null }>({});

  useEffect(() => {
    fetchAgents();
    fetchSchemes();
    fetchAccounts();
    fetchHistory();
  }, []);

  useEffect(() => {
    if (activeTab === 'app') {
      fetchMobileQueue(selectedQueueAgent);
    }
  }, [activeTab, selectedQueueAgent]);

  const fetchMobileQueue = async (agentId?: number | '') => {
    setMobileQueueLoading(true);
    try {
      const url = agentId ? `/api/PigmyCollections/MobileSyncQueue?agentId=${agentId}` : '/api/PigmyCollections/MobileSyncQueue';
      const res = await api.get(url);
      setMobileQueue(res.data);
    } catch (err) {
      console.error('Failed to fetch mobile sync queue', err);
    } finally {
      setMobileQueueLoading(false);
    }
  };

  const fetchAgents = async () => {
    try {
      const res = await api.get('/api/PigmyAgents');
      setAgents(res.data || []);
    } catch (err) {
      console.error('Failed to fetch agents', err);
    }
  };

  const fetchSchemes = async () => {
    try {
      const res = await api.get('/api/PigmySchemes');
      setSchemes(res.data || []);
    } catch (err) {
      console.error('Failed to fetch pigmy schemes', err);
    }
  };

  const fetchAccounts = async () => {
    setFetchingAccounts(true);
    try {
      const params = new URLSearchParams(window.location.search);
      let cifStr = params.get('cifNo') || params.get('cif');
      let customerIdStr = params.get('customerId') || params.get('customerID');
      let memberIdStr = params.get('memberId') || params.get('memberID');
      let entityIdStr = params.get('entityId');
      let pigmyAccountIdStr = params.get('pigmyAccountId') || params.get('id');
      let customerNameStr = params.get('customerName');

      // Also read universal sessionStorage transfer bridge
      if (!cifStr && !customerIdStr && !memberIdStr && !pigmyAccountIdStr && !entityIdStr) {
        try {
          const rawBridge = sessionStorage.getItem('cbs_active_customer_transfer');
          if (rawBridge) {
            sessionStorage.removeItem('cbs_active_customer_transfer');
            const bridgeData = JSON.parse(rawBridge);
            if (bridgeData) {
              cifStr = bridgeData.cifNo || bridgeData.cif;
              customerIdStr = bridgeData.customerId ? String(bridgeData.customerId) : null;
              memberIdStr = bridgeData.memberId ? String(bridgeData.memberId) : null;
              customerNameStr = bridgeData.customerName || customerNameStr;
            }
          }
        } catch (e) {
          console.error('Failed to read sessionStorage transfer:', e);
        }
      }

      const getAccCustId = (a: any) => Number(a.customerID ?? a.customerId ?? a.CustomerID ?? a.customer?.customerID ?? 0);
      const getAccMemId = (a: any) => Number(a.memberID ?? a.memberId ?? a.MemberID ?? a.customer?.memberID ?? 0);
      const getAccCif = (a: any) => String(a.cifNo ?? a.CIFNo ?? a.customer?.cifNo ?? '').trim().toUpperCase();

      const cId = customerIdStr ? parseInt(customerIdStr, 10) : 0;
      const mId = memberIdStr ? parseInt(memberIdStr, 10) : 0;
      const targetAccId = pigmyAccountIdStr ? parseInt(pigmyAccountIdStr) : (entityIdStr ? parseInt(entityIdStr!) : 0);
      let fastTrackDone = false;

      // ⚡ FAST-TRACK 1: Direct targeted account ID lookup (~15-20ms)
      if (targetAccId > 0) {
        try {
          const singleRes = await api.get(`/api/PigmyAccounts/${targetAccId}`);
          if (singleRes.data && singleRes.data.pigmyAccountID) {
            const acc = singleRes.data;
            setAccounts([acc]);
            setActiveTab('manual');
            setManualForm(prev => ({ ...prev, pigmyAccountId: acc.pigmyAccountID.toString() }));
            setCustomerMatchingPigmys([acc]);
            fastTrackDone = true;
          }
        } catch (err) {
          console.warn('Fast-track targeted Pigmy account lookup failed, falling back', err);
        }
      }
      // ⚡ FAST-TRACK 2: Direct targeted customer / member ID lookup (~20-30ms)
      else if (cId > 0) {
        try {
          const custRes = await api.get(`/api/PigmyAccounts?customerId=${cId}`);
          const active = (custRes.data || []).filter((a: any) => a.status === 'Active');
          if (active.length > 0) {
            setAccounts(active);
            setActiveTab('manual');
            if (active.length === 1) {
              setManualForm(prev => ({ ...prev, pigmyAccountId: active[0].pigmyAccountID.toString() }));
              setCustomerMatchingPigmys(active);
              setNoPigmyFoundAlert(null);
            } else {
              setCustomerMatchingPigmys(active);
              const custName = customerNameStr || getCustomerFullName(active[0].customer) || 'खातेदार';
              const primaryCif = cifStr || getAccCif(active[0]) || '-';
              setMultiPigmyCustomerInfo({
                name: custName,
                cifNo: primaryCif,
                customerId: cId || getAccCustId(active[0])
              });
              setShowMultiPigmyModal(true);
              setNoPigmyFoundAlert(null);
            }
            fastTrackDone = true;
          }
        } catch (err) {
          console.warn('Fast-track customer Pigmy lookup failed, falling back', err);
        }
      }

      if (!fastTrackDone) {
        const res = await api.get('/api/PigmyAccounts');
        const data: PigmyAccount[] = res.data || [];
        const activeData = data.filter((a: any) => a.status === 'Active');
        setAccounts(data);

        if (pigmyAccountIdStr || entityIdStr) {
          const targetId = pigmyAccountIdStr ? parseInt(pigmyAccountIdStr) : parseInt(entityIdStr!);
          const matched = activeData.find((a: any) => a.pigmyAccountID === targetId);
          if (matched) {
            setActiveTab('manual');
            setManualForm(prev => ({ ...prev, pigmyAccountId: matched.pigmyAccountID.toString() }));
            setCustomerMatchingPigmys([matched]);
          }
        } else if (cifStr || customerIdStr || memberIdStr) {
          const cleanCif = cifStr ? cifStr.trim().toUpperCase() : '';
          const cleanDigits = cleanCif ? cleanCif.replace(/\D/g, '') : '';

          let matched: PigmyAccount[] = [];

          // Tier 1: CIF Match
          if (cleanCif) {
            matched = activeData.filter((a: any) => {
              const aCif = getAccCif(a);
              if (!aCif) return false;
              if (aCif === cleanCif) return true;
              if (cleanDigits && aCif.replace(/\D/g, '') === cleanDigits) return true;
              return false;
            });
          }

          // Tier 2: CustomerID Match
          if (matched.length === 0 && cId > 0) {
            matched = activeData.filter((a: any) => getAccCustId(a) === cId);
          }

          // Tier 3: MemberID Match
          if (matched.length === 0 && mId > 0) {
            matched = activeData.filter((a: any) => getAccMemId(a) === mId || getAccCustId(a) === mId);
          }

          if (matched.length === 1) {
            setActiveTab('manual');
            setManualForm(prev => ({ ...prev, pigmyAccountId: matched[0].pigmyAccountID.toString() }));
            setCustomerMatchingPigmys(matched);
            setNoPigmyFoundAlert(null);
          } else if (matched.length > 1) {
            setActiveTab('manual');
            setCustomerMatchingPigmys(matched);
            const custName = customerNameStr || getCustomerFullName(matched[0].customer) || 'खातेदार';
            const primaryCif = cleanCif || getAccCif(matched[0]) || '-';
            setMultiPigmyCustomerInfo({
              name: custName,
              cifNo: primaryCif,
              customerId: cId || getAccCustId(matched[0])
            });
            setShowMultiPigmyModal(true);
            setNoPigmyFoundAlert(null);
          } else {
            setActiveTab('manual');
            setCustomerMatchingPigmys([]);
            const identifier = cleanCif ? `CIF: ${cleanCif}` : (cId ? `ID: ${cId}` : `Member: ${mId}`);
            setNoPigmyFoundAlert(`निवडलेल्या खातेदाराचे (${customerNameStr || identifier}) कोणतेही सक्रिय पिग्मी खाते आढळले नाही.`);
          }
        }
      }
    } catch (err) {
      console.error(err);
      toast.error('पिग्मी खाती लोड करताना त्रुटी आली.');
    } finally {
      setFetchingAccounts(false);
    }
  };

  const [historySearch, setHistorySearch] = useState<string>('');
  const [historyPage, setHistoryPage] = useState<number>(1);
  const [historyPageSize, setHistoryPageSize] = useState<number>(100);

  const fetchHistory = async () => {
    try {
      const res = await api.get('/api/PigmyCollections?pageSize=0');
      setHistory(res.data || []);
    } catch (err) {
      console.error(err);
    }
  };

  // Safe Property Extractors
  const getAgentId = (a: any): number => {
    if (!a) return 0;
    const id = a.pigmyAgentID ?? a.pigmyAgentId ?? a.PigmyAgentID ?? a.id;
    return typeof id === 'number' ? id : parseInt(id) || 0;
  };

  const getCustomerFullName = (c: any): string => {
    if (!c) return '-';
    if (c.customerName) return c.customerName;
    const fn = c.firstName || c.FirstName || '';
    const mn = c.middleName || c.MiddleName || '';
    const ln = c.lastName || c.LastName || '';
    const name = `${fn} ${mn} ${ln}`.replace(/\s+/g, ' ').trim();
    return name || '-';
  };

  const format14DigitDisplay = (accNo: string) => {
    if (!accNo) return '';
    const d = accNo.replace(/\D/g, '');
    if (d.length === 14) {
      return `${d.substring(0, 3)}-${d.substring(3, 6)}-${d.substring(6, 13)}-${d.substring(13, 14)}`;
    }
    return accNo;
  };

  // Robust Pigmy account matcher handles:
  // - Case insensitivity ('143-A' vs '143-a')
  // - Spaces around hyphens ('143 - A' vs '143-A')
  // - Unicode hyphens and dashes ('143–A' vs '143-A')
  // - Both legacyAccountNumber and oldAccountNo
  // - Clean alphanumeric fallback ('143a')
  // Tiered Pigmy Account Matcher (Priority: 1 = Exact CBS, 2 = Exact Old/Legacy No, 3 = Alphanumeric Old/Legacy, 4 = 4+ digit CBS Suffix Fallback)
  const getPigmyAccountMatchTier = (acc: any, rawAcc: string): 0 | 1 | 2 | 3 | 4 => {
    if (!acc || !rawAcc) return 0;
    const rawStr = String(rawAcc).trim();
    if (!rawStr) return 0;

    const normalize = (val: string | undefined | null): string => {
      if (!val) return '';
      return String(val)
        .replace(/[\u2010-\u2015\u2212]/g, '-') // normalize Unicode dashes to standard '-'
        .replace(/\s*-\s*/g, '-')               // remove spaces around hyphen: '143 - A' -> '143-A'
        .replace(/\s+/g, ' ')                   // collapse multiple spaces
        .trim()
        .toLowerCase();
    };

    const cleanAlpha = (val: string | undefined | null): string => {
      if (!val) return '';
      return String(val).replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    };

    const normRaw = normalize(rawStr);
    const rawAlpha = cleanAlpha(rawStr);
    const rawDigits = rawStr.replace(/\D/g, '');

    const accNo = acc.accountNo || '';
    const normAccNo = normalize(accNo);
    const accDigits = accNo.replace(/\D/g, '');

    // Tier 1: Direct CBS account match (raw or formatted)
    if (normAccNo && (normAccNo === normRaw || normalize(format14DigitDisplay(accNo)) === normRaw)) {
      return 1;
    }

    // Tier 2: Exact Legacy / Old Account Number match (highest priority for short/4-digit numbers like '2257')
    const legacy1 = normalize(acc.legacyAccountNumber);
    const legacy2 = normalize(acc.oldAccountNo);
    const legacy3 = normalize(acc.OldAccountNo);
    const legacy4 = normalize(acc.LegacyAccountNumber);

    if (legacy1 && legacy1 === normRaw) return 2;
    if (legacy2 && legacy2 === normRaw) return 2;
    if (legacy3 && legacy3 === normRaw) return 2;
    if (legacy4 && legacy4 === normRaw) return 2;

    // Tier 3: Clean alphanumeric legacy match (ignoring dashes/spaces e.g. "143a" === "143-a")
    if (rawAlpha) {
      if (legacy1 && cleanAlpha(legacy1) === rawAlpha) return 3;
      if (legacy2 && cleanAlpha(legacy2) === rawAlpha) return 3;
      if (legacy3 && cleanAlpha(legacy3) === rawAlpha) return 3;
      if (legacy4 && cleanAlpha(legacy4) === rawAlpha) return 3;
    }

    // Tier 4: Numeric ending fallback for CBS accounts (4+ digits) — ONLY used if no exact/legacy match exists!
    if (rawDigits.length >= 4 && accDigits.endsWith(rawDigits)) {
      return 4;
    }

    return 0;
  };

  const isPigmyAccountMatch = (acc: any, rawAcc: string): boolean => {
    return getPigmyAccountMatchTier(acc, rawAcc) > 0;
  };

  const getAccountSchemeId = (acc: any): number => {
    if (!acc) return 0;
    return Number(acc.pigmySchemeID ?? acc.pigmySchemeId ?? acc.PigmySchemeID ?? acc.pigmyScheme?.pigmySchemeID ?? 0);
  };

  const getAccountSchemeName = (acc: any): string => {
    if (!acc) return '';
    if (acc.pigmyScheme?.schemeName) return acc.pigmyScheme.schemeName;
    const sId = getAccountSchemeId(acc);
    const matched = schemes.find(s => Number(s.pigmySchemeID) === sId);
    return matched?.schemeName || (sId > 0 ? `योजना #${sId}` : '');
  };

  const getAccountSchemeExcelLabel = (acc: any): string => {
    const sId = getAccountSchemeId(acc);
    const sObj = acc?.pigmyScheme || schemes.find(s => Number(s.pigmySchemeID) === sId);
    const sName = sObj?.schemeName || (sId > 0 ? `योजना #${sId}` : '');
    const sCode = sObj?.schemeCode;
    return sCode ? `${sCode} - ${sName}` : sName;
  };

  const resolveSchemeIdFromExcelText = (rawText?: string): number => {
    const txt = String(rawText || '').trim();
    if (!txt) return 0;
    const lower = txt.toLowerCase();

    const exact = schemes.find(s =>
      (s.schemeCode && s.schemeCode.trim().toLowerCase() === lower) ||
      (s.schemeName && s.schemeName.trim().toLowerCase() === lower) ||
      String(s.pigmySchemeID) === txt ||
      `${s.schemeCode || ''} - ${s.schemeName || ''}`.trim().toLowerCase() === lower
    );
    if (exact) return Number(exact.pigmySchemeID);

    // Handle formats like "302 - पिग्मी ठेव 2" or "Scheme 2"
    const prefixCode = txt.split(/[-–|:]/)[0].trim().toLowerCase();
    const byPrefix = schemes.find(s =>
      (s.schemeCode && s.schemeCode.trim().toLowerCase() === prefixCode) ||
      String(s.pigmySchemeID) === prefixCode ||
      (s.schemeName && lower.includes(s.schemeName.trim().toLowerCase()))
    );
    if (byPrefix) return Number(byPrefix.pigmySchemeID);

    return -1; // Non-empty scheme text did not match any known scheme
  };

  const resolvePigmyAccountForExcelRow = (
    candidatePool: PigmyAccount[],
    rawCbsAcc: string,
    rawLegacyAcc: string,
    rawSchemeText: string,
    selectedFilterSchemeId: number | ''
  ): { account?: PigmyAccount; error?: string } => {
    const excelSchemeId = resolveSchemeIdFromExcelText(rawSchemeText);
    if (excelSchemeId === -1) {
      return { error: `एक्सेलमधील पिग्मी योजना '${rawSchemeText}' सिस्टीममध्ये सापडली नाही` };
    }
    const filterSchemeId = selectedFilterSchemeId ? Number(selectedFilterSchemeId) : 0;
    if (filterSchemeId > 0 && excelSchemeId > 0 && filterSchemeId !== excelSchemeId) {
      return { error: `एक्सेलमधील योजना '${rawSchemeText}' निवडलेल्या योजनेशी जुळत नाही` };
    }
    const targetSchemeId = excelSchemeId > 0 ? excelSchemeId : filterSchemeId;

    // 1. Exact 14-digit CBS AccountNo match (globally unique & encodes scheme)
    const normCbs = String(rawCbsAcc || '').replace(/\D/g, '');
    if (normCbs.length === 14) {
      const cbsMatch = candidatePool.find(a => String(a.accountNo || '').replace(/\D/g, '') === normCbs);
      if (cbsMatch) {
        if (targetSchemeId > 0 && getAccountSchemeId(cbsMatch) !== targetSchemeId) {
          return { error: `खाते क्र. '${rawCbsAcc}' हे दुसऱ्या योजनेचे (${getAccountSchemeName(cbsMatch)}) आहे` };
        }
        return { account: cbsMatch };
      }
    }

    // 2. Also check if primary identifier column holds 14-digit CBS AccountNo
    const lookupRaw = String(rawLegacyAcc || rawCbsAcc || '').trim();
    const lookupDigits = lookupRaw.replace(/\D/g, '');
    if (lookupDigits.length === 14) {
      const cbsMatch = candidatePool.find(a => String(a.accountNo || '').replace(/\D/g, '') === lookupDigits);
      if (cbsMatch) {
        if (targetSchemeId > 0 && getAccountSchemeId(cbsMatch) !== targetSchemeId) {
          return { error: `खाते क्र. '${lookupRaw}' हे दुसऱ्या योजनेचे (${getAccountSchemeName(cbsMatch)}) आहे` };
        }
        return { account: cbsMatch };
      }
    }

    // 3. Match scoped by Scheme if provided, detecting ambiguity across schemes cleanly
    const scopedPool = targetSchemeId > 0
      ? candidatePool.filter(a => getAccountSchemeId(a) === targetSchemeId)
      : candidatePool;

    if (!lookupRaw) return {};

    const scoredMatches = scopedPool
      .map(acc => ({ acc, tier: getPigmyAccountMatchTier(acc, lookupRaw) }))
      .filter(item => item.tier > 0);

    if (scoredMatches.length === 0) {
      return {};
    }

    // Always prefer the highest-precision tier (e.g., exact OldAccountNo Tier 2 beats incidental CBS suffix Tier 4!)
    const bestTier = Math.min(...scoredMatches.map(m => m.tier));
    const matches = scoredMatches.filter(m => m.tier === bestTier).map(m => m.acc);

    if (matches.length === 1) {
      return { account: matches[0] };
    }
    if (matches.length > 1) {
      const uniqueSchemes = Array.from(new Set(matches.map(m => getAccountSchemeName(m) || `#${getAccountSchemeId(m)}`)));
      const schemeList = uniqueSchemes.join(', ');
      return {
        error: uniqueSchemes.length > 1
          ? `अस्पष्ट खाते क्र. '${lookupRaw}': एकापेक्षा जास्त योजनांमध्ये (${schemeList}) समान खाते सापडले. कृपया 'पिग्मी योजना' कॉलम किंवा १४-अंकी CBS खाते क्र. द्या.`
          : `अस्पष्ट खाते क्र. '${lookupRaw}': '${schemeList}' मध्ये एकापेक्षा जास्त समान खाती सापडली. कृपया १४-अंकी CBS खाते क्र. द्या.`
      };
    }

    return {};
  };

  // Filter accounts belonging to the selected agent & scheme (only opened on or before collectionDate)
  const agentAllActiveAccounts = accounts.filter(acc => {
    const accAgentId = acc.pigmyAgentID || getAgentId(acc.pigmyAgent) || getAgentId(acc.agent);
    const matchesAgent = selectedAgentId ? accAgentId === Number(selectedAgentId) : false;
    const isActive = acc.status === 'Active';
    const isOpenedOnOrBeforeDate = acc.openingDate 
      ? new Date(acc.openingDate.split('T')[0]) <= new Date(collectionDate)
      : true;
    return matchesAgent && isActive && isOpenedOnOrBeforeDate;
  });

  const agentAccounts = agentAllActiveAccounts.filter(acc => {
    if (!selectedBulkSchemeId) return true;
    return getAccountSchemeId(acc) === Number(selectedBulkSchemeId);
  });

  const filteredAgentAccounts = agentAccounts.filter(acc => {
    if (!sheetSearchTerm) return true;
    const query = sheetSearchTerm.toLowerCase();
    const accNo = (acc.accountNo || '').toLowerCase();
    const formattedAccNo = format14DigitDisplay(acc.accountNo || '').toLowerCase();
    const legacyAccNo = ((acc as any).legacyAccountNumber || '').toLowerCase();
    const customerName = getCustomerFullName(acc.customer).toLowerCase();
    const mob = (acc.customer?.mobileNo || '').toLowerCase();
    return accNo.includes(query) || formattedAccNo.includes(query) || legacyAccNo.includes(query) || customerName.includes(query) || mob.includes(query);
  });

  // Calculate Sheet Totals
  const totalSheetCount = agentAccounts.length;
  const collectedItems = Object.entries(bulkAmounts).filter(([_, val]) => {
    const num = parseFloat(val);
    return !isNaN(num) && num > 0;
  });
  const collectedCount = collectedItems.length;
  const totalBulkRemittance = Object.values(bulkAmounts).reduce((sum, val) => {
    const num = parseFloat(val);
    return sum + (!isNaN(num) && num > 0 ? num : 0);
  }, 0);

  const handleAmountInputChange = (accountId: number, val: string) => {
    setBulkAmounts(prev => ({
      ...prev,
      [accountId]: val
    }));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, currentIndex: number) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const nextAcc = filteredAgentAccounts[currentIndex + 1];
      if (nextAcc && inputRefs.current[nextAcc.pigmyAccountID]) {
        inputRefs.current[nextAcc.pigmyAccountID]?.focus();
        inputRefs.current[nextAcc.pigmyAccountID]?.select();
      }
    }
  };

  const handleBulkSubmit = async () => {
    if (!selectedAgentId) {
      toast.error('कृपया आधी पिग्मी एजंट निवडा.');
      return;
    }

    const items = Object.entries(bulkAmounts)
      .map(([accIdStr, val]) => ({
        pigmyAccountId: parseInt(accIdStr),
        collectionAmount: parseFloat(val) || 0
      }))
      .filter(i => i.collectionAmount > 0);

    if (items.length === 0) {
      toast.error('कृपया किमान एका खात्याची जमा रक्कम प्रविष्ट करा.');
      return;
    }

    if (bulkPaymentMode === 'Bank' && (!bulkBankLedgerId || bulkBankLedgerId <= 0)) {
      toast.error('बँक व्यवहारासाठी बँक जी.एल. खाते (Bank GL Account) निवडणे बंधनकारक आहे.');
      return;
    }

    setLoading(true);
    try {
      const payload = {
        agentId: Number(selectedAgentId),
        collectionDate: collectionDate,
        paymentMode: bulkPaymentMode,
        bankLedgerId: bulkPaymentMode === 'Bank' ? bulkBankLedgerId : null,
        items: items
      };

      const res = await api.post('/api/PigmyCollections/BulkManual', payload);
      const successText = res.data?.message || 'कलेक्शन यशस्वीरीत्या जमा झाले!';
      toast.success(successText, { duration: 6000 });
      setLastVoucherSuccessBanner({
        message: successText,
        voucherNo: res.data?.voucherNo
      });
      
      // Reset sheet entries & refresh data
      setBulkAmounts({});
      fetchHistory();
      fetchAccounts();
    } catch (err: any) {
      const msg = err.response?.data?.message || err.response?.data || 'बल्क कलेक्शन सेव्ह करताना त्रुटी आली.';
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  // --- DAILY EXCEL TEMPLATE & IMPORT ---
  const handleDownloadDailyTemplate = () => {
    if (!selectedAgentId) {
      toast.error('कृपया आधी पिग्मी एजंट निवडा.');
      return;
    }
    const currentAgent = agents.find(a => getAgentId(a) === Number(selectedAgentId));
    const agentName = currentAgent?.agentName || `Agent_${selectedAgentId}`;

    if (agentAccounts.length === 0) {
      toast.error(`निवडलेल्या तारखेपर्यंत (${collectionDate}) या एजंटचे कोणतेही सक्रिय खाते उपलब्ध नाही.`);
      return;
    }

    const rows: any[] = agentAccounts.map(acc => ({
      'खाते क्र. (Account No)': format14DigitDisplay(acc.accountNo),
      'मागील / जुना खाते क्र. (Old Acc No)': (acc as any).legacyAccountNumber || '',
      'पिग्मी योजना (Pigmy Scheme)': getAccountSchemeExcelLabel(acc),
      'ग्राहक नाव (Customer Name)': getCustomerFullName(acc.customer),
      'खाते उघडल्याची तारीख (Opening Date)': acc.openingDate ? acc.openingDate.split('T')[0] : '',
      'चालू शिल्लक (Current Balance)': acc.totalDepositedAmount || 0,
      'जमा रक्कम (Collection Amount)': 0
    }));

    // Append summary total row at the bottom
    rows.push({
      'खाते क्र. (Account No)': 'एकूण (TOTAL)',
      'मागील / जुना खाते क्र. (Old Acc No)': '',
      'पिग्मी योजना (Pigmy Scheme)': '',
      'ग्राहक नाव (Customer Name)': 'एकूण दैनिक संकलन',
      'खाते उघडल्याची तारीख (Opening Date)': '',
      'चालू शिल्लक (Current Balance)': '',
      'जमा रक्कम (Collection Amount)': 0
    });

    const ws = XLSX.utils.json_to_sheet(rows);

    // Inject live vertical SUM formula for collection amount column dynamically
    const amtColIdx = Object.keys(rows[0]).length - 1;
    const amtColLetter = XLSX.utils.encode_col(amtColIdx);
    const lastDailyAccRow = agentAccounts.length + 1;
    const dailySummaryRowIdx = agentAccounts.length + 1;
    const dailyTotalCellRef = XLSX.utils.encode_cell({ r: dailySummaryRowIdx, c: amtColIdx });
    ws[dailyTotalCellRef] = {
      t: 'n',
      v: 0,
      f: `SUM(${amtColLetter}2:${amtColLetter}${lastDailyAccRow})`
    };

    const wb = XLSX.utils.book_new();
    wb.Workbook = { WBProps: { fullCalcOnLoad: true } as any };
    XLSX.utils.book_append_sheet(wb, ws, 'Daily_Collection');
    XLSX.writeFile(wb, `Pigmy_Daily_${agentName.replace(/\s+/g, '_')}_${collectionDate}.xlsx`);
    toast.success('दैनिक कलेक्शन टेम्पलेट यशस्वीरीत्या डाउनलोड झाले!');
  };

  const handleDailyExcelImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!selectedAgentId) {
      toast.error('कृपया आधी पिग्मी एजंट निवडा.');
      if (dailyFileInputRef.current) dailyFileInputRef.current.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsName = wb.SheetNames[0];
        const ws = wb.Sheets[wsName];
        const data: any[] = XLSX.utils.sheet_to_json(ws);

        if (!data || data.length === 0) {
          toast.error('एक्सेल शीटमध्ये कोणताही डेटा सापडला नाही.');
          return;
        }

        let matchedCount = 0;
        let skippedFuture = 0;
        let totalAmt = 0;
        const newAmounts: { [accId: number]: string } = { ...bulkAmounts };
        const invalidDailyList: Array<{ rawAcc: string; rawAmt: number; reason: string }> = [];

        data.forEach((row: any) => {
          const keys = Object.keys(row);
          const cbsAccKey = keys.find(k => /^(खाते क्र|account\s*no)/i.test(k.trim()));
          const oldAccKey = keys.find(k => /(जुना|old|legacy)/i.test(k));
          const accKey = cbsAccKey || oldAccKey || keys.find(k => /acc|खाते|account/i.test(k));
          const schemeKey = keys.find(k => /योजना|scheme/i.test(k));
          const amtKey = keys.find(k => /amount|रक्कम|जमा/i.test(k));

          const rawCbs = cbsAccKey ? String(row[cbsAccKey]).trim() : '';
          const rawLegacy = oldAccKey ? String(row[oldAccKey]).trim() : (accKey ? String(row[accKey]).trim() : '');
          const rawAcc = rawCbs || rawLegacy;
          const rawScheme = schemeKey ? String(row[schemeKey]).trim() : '';
          const rawAmt = amtKey ? parseFloat(row[amtKey]) : 0;

          if (!rawAcc || isNaN(rawAmt) || rawAmt <= 0) return;
          if (/^(एकूण|total)/i.test(rawAcc)) return;

          const resolved = resolvePigmyAccountForExcelRow(
            agentAllActiveAccounts,
            rawCbs,
            rawLegacy,
            rawScheme,
            selectedBulkSchemeId
          );

          if (resolved.account) {
            newAmounts[resolved.account.pigmyAccountID] = rawAmt.toString();
            matchedCount++;
            totalAmt += rawAmt;
          } else {
            let reason = resolved.error || 'या एजंटकडे हे खाते सापडले नाही';
            if (!resolved.error) {
              const thisAgentAcc = accounts.find(a => {
                const aId = a.pigmyAgentID || getAgentId(a.pigmyAgent) || getAgentId(a.agent);
                if (aId !== Number(selectedAgentId)) return false;
                return isPigmyAccountMatch(a, rawAcc);
              });

              if (thisAgentAcc) {
                if (thisAgentAcc.openingDate && new Date(thisAgentAcc.openingDate.split('T')[0]) > new Date(collectionDate)) {
                  reason = `खाते उघडल्याची तारीख (${thisAgentAcc.openingDate.split('T')[0]}) ${collectionDate} नंतरची आहे`;
                  skippedFuture++;
                } else if (thisAgentAcc.status !== 'Active') {
                  reason = `या एजंटचे हे खाते ${thisAgentAcc.status === 'Closed' ? 'बंद' : thisAgentAcc.status} आहे`;
                }
              }
            }
            invalidDailyList.push({ rawAcc: rawScheme ? `${rawAcc} [${rawScheme}]` : rawAcc, rawAmt, reason });
          }
        });

        setBulkAmounts(newAmounts);
        setDailyInvalidImports(invalidDailyList);

        if (matchedCount > 0) {
          toast.success(`${matchedCount} खाती यशस्वीरीत्या भरली! एकूण रक्कम: ₹${totalAmt.toLocaleString('en-IN')}`);
        } else {
          toast.error('निवडलेल्या एजंटच्या खात्यांशी जुळणारी कोणतीही नोंद सापडली नाही.');
        }

        if (invalidDailyList.length > 0) {
          toast.error(`⚠️ एक्सेलमधील ${invalidDailyList.length} खाती अवैध आढळली आणि मार्किंग केली गेली.`);
        }

        if (skippedFuture > 0) {
          toast(`⚠️ ${skippedFuture} खाती वगळली (खाते उघडण्याची तारीख ${collectionDate} नंतरची आहे).`, { icon: 'ℹ️' });
        }
      } catch (err) {
        console.error(err);
        toast.error('एक्सेल फाईल वाचताना त्रुटी आली.');
      } finally {
        if (dailyFileInputRef.current) dailyFileInputRef.current.value = '';
      }
    };
    reader.readAsBinaryString(file);
  };

  // --- MONTHLY MATRIX EXCEL TEMPLATE & IMPORT ---
  const handleDownloadMonthlyTemplate = () => {
    if (!selectedMonthlyAgentId) {
      toast.error('कृपया आधी पिग्मी एजंट निवडा.');
      return;
    }
    if (!selectedMonth) {
      toast.error('कृपया आधी महिना व वर्ष निवडा.');
      return;
    }
    const currentAgent = agents.find(a => getAgentId(a) === Number(selectedMonthlyAgentId));
    const agentName = currentAgent?.agentName || `Agent_${selectedMonthlyAgentId}`;

    const [yearStr, monthStr] = selectedMonth.split('-');
    const year = parseInt(yearStr);
    const month = parseInt(monthStr);
    const daysInMonth = new Date(year, month, 0).getDate();
    const endOfMonth = `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;

    const eligibleAccounts = accounts.filter(acc => {
      const aId = acc.pigmyAgentID || getAgentId(acc.pigmyAgent) || getAgentId(acc.agent);
      const isAgent = aId === Number(selectedMonthlyAgentId);
      const isActive = acc.status === 'Active';
      const isOpened = acc.openingDate ? new Date(acc.openingDate.split('T')[0]) <= new Date(endOfMonth) : true;
      const matchesScheme = !selectedMonthlySchemeId || getAccountSchemeId(acc) === Number(selectedMonthlySchemeId);
      return isAgent && isActive && isOpened && matchesScheme;
    });

    if (eligibleAccounts.length === 0) {
      toast.error(`या महिन्यासाठी (${selectedMonth}) निवडलेल्या एजंट व योजनेचे कोणतेही सक्रिय खाते उपलब्ध नाही.`);
      return;
    }

    const dayHeaders: string[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      dayHeaders.push(`${String(d).padStart(2, '0')}/${String(month).padStart(2, '0')}`);
    }

    const rows = eligibleAccounts.map((acc) => {
      const oldNo = (acc as any).legacyAccountNumber || '';
      const cName = getCustomerFullName(acc.customer);
      const rowObj: any = {
        'खाते क्र. (Account No)': format14DigitDisplay(acc.accountNo),
        'पिग्मि जुना acc  no ': oldNo,
        'पिग्मी योजना (Pigmy Scheme)': getAccountSchemeExcelLabel(acc),
        'खातेदाराचे नाव': cName,
        'एजंट': agentName
      };

      dayHeaders.forEach(dh => {
        rowObj[dh] = 0;
      });

      rowObj['TOTAL'] = 0;
      return rowObj;
    });

    // Append summary total row at the bottom for vertical column additions
    const totalRowObj: any = {
      'खाते क्र. (Account No)': 'एकूण (TOTAL)',
      'पिग्मि जुना acc  no ': '',
      'पिग्मी योजना (Pigmy Scheme)': '',
      'खातेदाराचे नाव': 'एकूण दैनिक संकलन (Daily Total)',
      'एजंट': agentName
    };

    dayHeaders.forEach(dh => {
      totalRowObj[dh] = 0;
    });

    totalRowObj['TOTAL'] = 0;
    rows.push(totalRowObj);

    const ws = XLSX.utils.json_to_sheet(rows);

    const metaColsCount = 5; // Account No, Old Acc No, Pigmy Scheme, Name, Agent
    const startColLetter = XLSX.utils.encode_col(metaColsCount); // Column F (Day 1)
    const endColLetter = XLSX.utils.encode_col(metaColsCount + daysInMonth - 1); // Column for Last Day
    const totalColIdx = metaColsCount + daysInMonth; // Column index for TOTAL
    const totalColLetter = XLSX.utils.encode_col(totalColIdx);
    const lastAccountRowNumber = eligibleAccounts.length + 1; // Last data row (1-indexed in Excel)
    const summaryRowIdx = eligibleAccounts.length + 1; // 0-indexed row for ws

    // 1. Horizontal SUM formula for each account row (recalculates automatically across all days)
    eligibleAccounts.forEach((_, idx) => {
      const excelRowNumber = idx + 2; // Data rows start at 2 (Row 1 is headers)
      const cellRef = XLSX.utils.encode_cell({ r: idx + 1, c: totalColIdx });
      ws[cellRef] = {
        t: 'n',
        v: 0,
        f: `SUM(${startColLetter}${excelRowNumber}:${endColLetter}${excelRowNumber})`
      };
    });

    // 2. Vertical SUM formula for each day column in the summary row
    for (let dayIdx = 0; dayIdx < daysInMonth; dayIdx++) {
      const colIdx = metaColsCount + dayIdx;
      const colLetter = XLSX.utils.encode_col(colIdx);
      const dayTotalCellRef = XLSX.utils.encode_cell({ r: summaryRowIdx, c: colIdx });
      ws[dayTotalCellRef] = {
        t: 'n',
        v: 0,
        f: `SUM(${colLetter}2:${colLetter}${lastAccountRowNumber})`
      };
    }

    // 3. Grand Total formula for the bottom-right corner cell
    const grandTotalCellRef = XLSX.utils.encode_cell({ r: summaryRowIdx, c: totalColIdx });
    ws[grandTotalCellRef] = {
      t: 'n',
      v: 0,
      f: `SUM(${totalColLetter}2:${totalColLetter}${lastAccountRowNumber})`
    };

    const wb = XLSX.utils.book_new();
    wb.Workbook = { WBProps: { fullCalcOnLoad: true } as any };
    XLSX.utils.book_append_sheet(wb, ws, 'मासिक_कलेक्शन_चार्ट');
    XLSX.writeFile(wb, `डेली_पिग्मि_कलेक्शन_चार्ट_${agentName.replace(/\s+/g, '_')}_${selectedMonth}.xlsx`);
    toast.success('मासिक कलेक्शन चार्ट टेम्पलेट यशस्वीरीत्या डाउनलोड झाले!');
  };

  const handleMonthlyExcelImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!selectedMonthlyAgentId) {
      toast.error('कृपया आधी पिग्मी एजंट निवडा.');
      if (monthlyFileInputRef.current) monthlyFileInputRef.current.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        // Read with cellDates: false so SheetJS preserves exact Excel serials & formatted display text (cell.w)
        // without the IST LMT -10s midnight rollback bug!
        const wb = XLSX.read(bstr, { type: 'binary', cellDates: false });
        const wsName = wb.SheetNames[0];
        const ws = wb.Sheets[wsName];
        const rawRows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true });

        if (!rawRows || rawRows.length < 2) {
          toast.error('एक्सेल शीटमध्ये डेटा ओळी सापडल्या नाहीत.');
          return;
        }

        const headerRow = rawRows[0] || [];
        const parsedHeaders = parseMonthlyExcelHeaders(ws, headerRow, file.name, selectedMonth);
        const {
          cbsAccColIdx,
          accColIdx,
          schemeColIdx,
          nameColIdx,
          totalColIdx,
          detectedMonth,
          detectedYear,
          effectiveMonth,
          effectiveYear,
          dayColMap,
          swapCorrectedCount,
          missingStartDays1To12,
          daysInEffectiveMonth
        } = parsedHeaders;

        // Mismatch validation: if user already had a month selected, verify it matches
        if (selectedMonth && detectedMonth) {
          const [selYearStr, selMonthStr] = selectedMonth.split('-');
          const selYear = parseInt(selYearStr, 10);
          const selMonth = parseInt(selMonthStr, 10);

          if (selMonth !== detectedMonth || (detectedYear && selYear !== detectedYear)) {
            const detectedStr = `${String(detectedMonth).padStart(2, '0')}/${detectedYear || selYear}`;
            const selectedStr = `${String(selMonth).padStart(2, '0')}/${selYear}`;
            toast.error(
              `महिन्यात तफावत! एक्सेल शीट महिना ${detectedStr} चा आहे, परंतु सिलेक्ट केलेला महिना ${selectedStr} आहे. कृपया योग्य महिना निवडा.`,
              { duration: 6000 }
            );
            if (monthlyFileInputRef.current) monthlyFileInputRef.current.value = '';
            return;
          }
        }

        // Auto-detect and set selectedMonth if not already chosen
        if (!selectedMonth) {
          if (!detectedMonth) {
            toast.error('एक्सेल शीटमधून महिना ओळखता आला नाही. कृपया वरील इनपुटमधून महिना व वर्ष निवडा.');
            if (monthlyFileInputRef.current) monthlyFileInputRef.current.value = '';
            return;
          }
          const autoMonthStr = `${effectiveYear}-${String(detectedMonth).padStart(2, '0')}`;
          setSelectedMonth(autoMonthStr);
        }

        if (dayColMap.length === 0) {
          toast.error('पत्रकात दिवसांचे कॉलम्स (उदा. 01/04 ते 30/04) सापडले नाहीत.');
          return;
        }

        const agentEligibleAccounts = accounts.filter(acc => {
          const aId = acc.pigmyAgentID || getAgentId(acc.pigmyAgent) || getAgentId(acc.agent);
          return aId === Number(selectedMonthlyAgentId) && acc.status === 'Active';
        });

        const previewRows: any[] = [];
        const skippedRows: any[] = [];
        const openingDateSkippedSamples: Array<{
          accountNo: string;
          customerName: string;
          openingDate: string;
          dateStr: string;
          amount: number;
        }> = [];
        let openingDateSkippedCount = 0;
        let openingDateSkippedAmount = 0;
        let totalEntries = 0;
        let grandTotal = 0;
        let excelGrandTotal = 0;

        for (let r = 1; r < rawRows.length; r++) {
          const rowData = rawRows[r];
          if (!rowData || rowData.length === 0) continue;

          const rawCbsAcc = cbsAccColIdx >= 0 ? String(rowData[cbsAccColIdx] ?? '').trim() : '';
          const rawLegacyAcc = String(rowData[accColIdx] ?? '').trim();
          const rawAcc = rawCbsAcc || rawLegacyAcc;
          const rawSchemeText = schemeColIdx >= 0 ? String(rowData[schemeColIdx] ?? '').trim() : '';
          const rawName = String(rowData[nameColIdx] ?? '').trim();
          if (!rawAcc && !rawName) continue;

          // Safely ignore bottom summary / total row
          if (/^(एकूण|total|grand\s*total)/i.test(rawAcc) || /^(एकूण|total|grand\s*total)/i.test(rawLegacyAcc) || /^(एकूण|total|grand\s*total)/i.test(rawName)) {
            continue;
          }

          const resolved = resolvePigmyAccountForExcelRow(
            agentEligibleAccounts,
            rawCbsAcc,
            rawLegacyAcc,
            rawSchemeText,
            selectedMonthlySchemeId
          );
          const matchedAcc = resolved.account;

          if (!matchedAcc) {
            let failureReason = resolved.error || 'या एजंटकडे हे खाते सापडले नाही';
            if (!resolved.error) {
              const thisAgentAcc = accounts.find(a => {
                const aId = a.pigmyAgentID || getAgentId(a.pigmyAgent) || getAgentId(a.agent);
                if (aId !== Number(selectedMonthlyAgentId)) return false;
                return isPigmyAccountMatch(a, rawAcc);
              });

              if (thisAgentAcc) {
                if (thisAgentAcc.status !== 'Active') {
                  failureReason = `या एजंटचे हे खाते ${thisAgentAcc.status === 'Closed' ? 'बंद' : thisAgentAcc.status} आहे`;
                }
              }
            }

            skippedRows.push({
              rawAccount: rawSchemeText ? `${rawAcc} [${rawSchemeText}]` : rawAcc,
              rawName: rawName,
              reason: failureReason
            });

            // Capture entered amounts for the invalid row so operator can see what was entered
            const dailyAmounts: { [dateStr: string]: number } = {};
            let rowSum = 0;
            dayColMap.forEach(dCol => {
              const cellVal = parseFloat(rowData[dCol.colIdx]) || 0;
              if (cellVal > 0) {
                dailyAmounts[dCol.dateStr] = cellVal;
                rowSum += cellVal;
              }
            });

            const excelTotal = totalColIdx >= 0 ? (parseFloat(rowData[totalColIdx]) || 0) : undefined;

            // Include in preview rows with invalid marking
            previewRows.push({
              accountNo: rawAcc || 'अवैध खाते',
              legacyAccountNumber: rawLegacyAcc || rawAcc,
              schemeName: rawSchemeText || undefined,
              customerName: rawName || 'अज्ञात खातेदार',
              pigmyAccountId: 0,
              dailyAmounts,
              rowTotal: rowSum,
              excelTotal,
              isValid: false,
              hasDeposit: rowSum > 0,
              warning: failureReason,
              isInvalidAccount: true
            });
            continue;
          }

          const dailyAmounts: { [dateStr: string]: number } = {};
          let rowSum = 0;
          let warningMsg = '';
          const accOpenDateStr = matchedAcc.openingDate ? matchedAcc.openingDate.split('T')[0] : '';

          dayColMap.forEach(dCol => {
            const cellVal = parseFloat(rowData[dCol.colIdx]) || 0;
            if (cellVal > 0) {
              if (accOpenDateStr && accOpenDateStr > dCol.dateStr) {
                openingDateSkippedCount++;
                openingDateSkippedAmount += cellVal;
                if (openingDateSkippedSamples.length < 15) {
                  openingDateSkippedSamples.push({
                    accountNo: (matchedAcc as any).oldAccountNo || (matchedAcc as any).legacyAccountNumber || matchedAcc.accountNo,
                    customerName: getCustomerFullName(matchedAcc.customer),
                    openingDate: accOpenDateStr,
                    dateStr: dCol.dateStr,
                    amount: cellVal
                  });
                }
                warningMsg = `खाते ${accOpenDateStr} रोजी उघडले असल्याने आधीच्या तारखेची रक्कम वगळली.`;
                return;
              }
              dailyAmounts[dCol.dateStr] = cellVal;
              rowSum += cellVal;
              totalEntries++;
              grandTotal += cellVal;
            }
          });

          const excelTotal = totalColIdx >= 0 ? (parseFloat(rowData[totalColIdx]) || 0) : undefined;
          if (excelTotal !== undefined && excelTotal > 0) {
            excelGrandTotal += excelTotal;
          }

          previewRows.push({
            accountNo: matchedAcc.accountNo,
            legacyAccountNumber: (matchedAcc as any).legacyAccountNumber || (matchedAcc as any).oldAccountNo,
            pigmySchemeID: getAccountSchemeId(matchedAcc),
            schemeName: getAccountSchemeName(matchedAcc),
            customerName: getCustomerFullName(matchedAcc.customer),
            pigmyAccountId: matchedAcc.pigmyAccountID,
            openingDate: accOpenDateStr || undefined,
            dailyAmounts,
            rowTotal: rowSum,
            excelTotal,
            isValid: true,
            hasDeposit: rowSum > 0,
            warning: warningMsg || (excelTotal !== undefined && excelTotal > 0 && Math.abs(excelTotal - rowSum) > 0.01 ? `एक्सेल Total (${excelTotal}) आणि बेरजेमध्ये (${rowSum}) फरक आहे.` : undefined)
          });
        }

        const schemeSummaryMap = new Map<number, { schemeId: number; schemeName: string; accountsCount: number; totalAmount: number }>();
        previewRows.filter(r => r.isValid && r.pigmyAccountId > 0).forEach(r => {
          const sId = Number(r.pigmySchemeID || 0);
          const sName = r.schemeName || (sId > 0 ? `योजना #${sId}` : 'पिग्मी योजना');
          const cur = schemeSummaryMap.get(sId) || { schemeId: sId, schemeName: sName, accountsCount: 0, totalAmount: 0 };
          cur.accountsCount += 1;
          cur.totalAmount += Number(r.rowTotal || 0);
          schemeSummaryMap.set(sId, cur);
        });
        const schemeSummary = Array.from(schemeSummaryMap.values()).sort((a, b) => a.schemeId - b.schemeId);
        const uploadedDistinctSchemeIds = Array.from(new Set(
          previewRows.filter(r => r.isValid && r.pigmyAccountId > 0 && r.pigmySchemeID).map(r => Number(r.pigmySchemeID))
        ));

        const dayLabels = dayColMap.map(d => d.label);

        const effectiveBusinessDate = activeBusinessDate || collectionDate;
        let futureDatesCount = 0;
        let minFutureDate = '';
        let maxFutureDate = '';

        previewRows.forEach(row => {
          if (row.pigmyAccountId > 0 && row.isValid) {
            Object.keys(row.dailyAmounts).forEach(dStr => {
              if (row.dailyAmounts[dStr] > 0 && dStr > effectiveBusinessDate) {
                futureDatesCount++;
                if (!minFutureDate || dStr < minFutureDate) minFutureDate = dStr;
                if (!maxFutureDate || dStr > maxFutureDate) maxFutureDate = dStr;
              }
            });
          }
        });
        const hasFutureDates = futureDatesCount > 0;
        const totalMismatchDiff = (totalColIdx >= 0 && excelGrandTotal > 0)
          ? Math.abs(excelGrandTotal - grandTotal)
          : 0;

        setMonthlyImportMode('FULL');
        setAcknowledgeTotalMismatch(false);

        setMonthlyImportPreview({
          fileName: file.name,
          totalRows: previewRows.length + skippedRows.length,
          matchedAccountsCount: previewRows.length,
          totalDepositEntries: totalEntries,
          totalAmount: grandTotal,
          columns: dayLabels,
          daysInMonth: daysInEffectiveMonth,
          swapCorrectedCount,
          missingStartDays1To12,
          excelGrandTotal: totalColIdx >= 0 ? excelGrandTotal : undefined,
          totalMismatchDiff,
          openingDateSkippedCount,
          openingDateSkippedAmount,
          openingDateSkippedSamples,
          schemeSummary,
          rows: previewRows,
          skippedRows,
          hasFutureDates,
          futureDatesCount,
          minFutureDate,
          maxFutureDate
        });

        if (hasFutureDates) {
          toast.error(
            `⚠️ सावधान: या पत्रकातील ${futureDatesCount} नोंदी चालू कामकाजाच्या तारखेपुढील (${effectiveBusinessDate}) आहेत! भविष्यकालीन नोंदी जमा करता येणार नाहीत.`,
            { duration: 8000 }
          );
        }

        const swapMsg = swapCorrectedCount > 0 ? ` (${swapCorrectedCount} स्वॅप तारखा दुरुस्त!)` : '';
        toast.success(`एक्सेल वाचले: ${previewRows.length} खाती, ${dayColMap.length}/${daysInEffectiveMonth} दिवस${swapMsg}, एकूण ₹${grandTotal.toLocaleString('en-IN')}`);

        // Check if collection already exists in database for this agent, scheme(s) & month
        const checkMonthYear = `${effectiveYear}-${String(effectiveMonth).padStart(2, '0')}`;
        const checkSchemeParam = selectedMonthlySchemeId ? `&schemeId=${selectedMonthlySchemeId}` : '';
        api.get(`/api/PigmyCollections/CheckMonthlyExists?agentId=${selectedMonthlyAgentId}&monthYear=${checkMonthYear}${checkSchemeParam}`)
          .then(res => {
            const existingSchemeIds: number[] = res.data?.schemeIds || [];
            const schemeOverlap = selectedMonthlySchemeId
              ? Boolean(res.data?.hasExisting)
              : (uploadedDistinctSchemeIds.length > 0 && existingSchemeIds.some(sid => uploadedDistinctSchemeIds.includes(sid)));

            if (res.data?.hasExisting && schemeOverlap) {
              setExistingMonthlyWarning({
                count: res.data.count,
                totalAmount: res.data.totalAmount,
                accountsCount: res.data.accountsCount,
                monthYear: res.data.monthYear,
                monthKey: res.data.monthKey || checkMonthYear,
                schemeNames: res.data.schemeNames,
                voucheredCount: res.data.voucheredCount ?? 0,
                remittedCount: res.data.remittedCount ?? 0,
                unremittedCount: res.data.unremittedCount ?? 0,
                minDate: res.data.minDate,
                maxDate: res.data.maxDate,
                distinctDays: res.data.distinctDays,
                existingDates: res.data.existingDates || [],
                existingAccountDates: res.data.existingAccountDates || [],
                canBatchDelete: Boolean(res.data.canBatchDelete),
                deleteBlockReason: res.data.deleteBlockReason
              });
              toast.error(
                `⚠️ या एजंटसाठी ${res.data.monthYear} चे कलेक्शन आधीच जमा आहे — खालील बॅनरमधून बॅच डिलीट किंवा 'फक्त राहिलेले दिवस जोडा' पर्याय वापरता येईल.`,
                { duration: 8000 }
              );
            } else {
              setExistingMonthlyWarning(null);
            }
          })
          .catch(err => {
            console.error('Error checking existing monthly collections', err);
          });
      } catch (err) {
        console.error(err);
        toast.error('मासिक चार्ट एक्सेल फाईल वाचताना त्रुटी आली.');
      } finally {
        if (monthlyFileInputRef.current) monthlyFileInputRef.current.value = '';
      }
    };
    reader.readAsBinaryString(file);
  };

  const fetchMonthlyBatches = async (agentIdParam?: number | '', schemeIdParam?: number | '') => {
    setLoadingMonthlyBatches(true);
    try {
      const params = new URLSearchParams();
      const aId = agentIdParam !== undefined ? agentIdParam : selectedMonthlyAgentId;
      const sId = schemeIdParam !== undefined ? schemeIdParam : selectedMonthlySchemeId;
      if (aId) params.set('agentId', String(aId));
      if (sId) params.set('schemeId', String(sId));
      const res = await api.get(`/api/PigmyCollections/MonthlyBatches${params.toString() ? `?${params.toString()}` : ''}`);
      setMonthlyBatches(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Error fetching monthly batches:', err);
    } finally {
      setLoadingMonthlyBatches(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'monthly') {
      fetchMonthlyBatches(selectedMonthlyAgentId, selectedMonthlySchemeId);
    }
  }, [activeTab, selectedMonthlyAgentId, selectedMonthlySchemeId]);

  const handleConfirmSingleDelete = async () => {
    if (!singleDeleteTarget) return;
    if (!singleDeleteReason.trim() || singleDeleteReason.trim().length < 5) {
      toast.error('पावती डिलीट करण्यासाठी किमान ५ अक्षरांचे स्पष्ट कारण नमूद करा.');
      return;
    }
    if (!singleDeleteConfirmed) {
      toast.error('कृपया डिलीट कन्फर्मेशन चेकबॉक्स टिक करा.');
      return;
    }
    setSingleDeleting(true);
    try {
      const res = await api.delete(
        `/api/PigmyCollections/${singleDeleteTarget.collectionId}?reason=${encodeURIComponent(singleDeleteReason.trim())}`
      );
      toast.success(res.data?.message || 'बिना-व्हाउचर पावती यशस्वीरीत्या डिलीट झाली!', { duration: 6000 });
      invalidateApiCache('/api/PigmyCollections');
      invalidateApiCache('/api/PigmyAccounts');
      setSingleDeleteTarget(null);
      setSingleDeleteReason('');
      setSingleDeleteConfirmed(false);
      await fetchHistory();
      if (activeTab === 'app') {
        await fetchMobileSyncQueue(selectedQueueAgent || undefined);
      }
      await fetchInitialData();
    } catch (err: any) {
      const msg = err?.response?.data?.message || (typeof err?.response?.data === 'string' ? err.response.data : null) || 'पावती डिलीट करताना त्रुटी आली.';
      toast.error(msg, { duration: 7000 });
    } finally {
      setSingleDeleting(false);
    }
  };

  const handleConfirmBatchDelete = async () => {
    if (!batchDeleteTarget) return;
    if (!batchDeleteReason.trim() || batchDeleteReason.trim().length < 5) {
      toast.error('कृपया किमान ५ अक्षरांचे स्पष्ट कारण नमूद करा.');
      return;
    }
    if (!batchDeleteConfirmed) {
      toast.error('कृपया डिलीट कन्फर्मेशन चेकबॉक्स टिक करा.');
      return;
    }

    setBatchDeleting(true);
    try {
      const payload = {
        agentId: batchDeleteTarget.agentId,
        pigmySchemeId: batchDeleteTarget.schemeId && batchDeleteTarget.schemeId > 0 ? batchDeleteTarget.schemeId : null,
        monthYear: batchDeleteTarget.monthYear,
        collectionSource: batchDeleteTarget.collectionSource || null,
        reason: batchDeleteReason.trim()
      };
      const res = await api.post('/api/PigmyCollections/BatchDeleteMonthly', payload);
      toast.success(res.data?.message || 'बॅच यशस्वीरीत्या डिलीट झाला!', { duration: 7000 });

      // Clear duplicate warning if the deleted batch matches currently previewed month & agent
      if (
        existingMonthlyWarning &&
        Number(selectedMonthlyAgentId) === batchDeleteTarget.agentId &&
        (existingMonthlyWarning.monthKey === batchDeleteTarget.monthYear || selectedMonth === batchDeleteTarget.monthYear)
      ) {
        setExistingMonthlyWarning(null);
        setMonthlyImportMode('FULL');
      }

      setBatchDeleteTarget(null);
      setBatchDeleteReason('');
      setBatchDeleteConfirmed(false);
      fetchMonthlyBatches();
      fetchHistory();
      fetchAccounts();
    } catch (err: any) {
      const msg = err.response?.data?.message || err.response?.data || 'बॅच डिलीट करताना त्रुटी आली.';
      toast.error(msg, { duration: 8000 });
    } finally {
      setBatchDeleting(false);
    }
  };

  // Compute missing-day supplement stats when an existing monthly batch overlaps with preview
  const supplementStats = (() => {
    if (!monthlyImportPreview || !existingMonthlyWarning) {
      return { newEntriesCount: 0, newTotalAmount: 0, existingOverlapCount: 0, newDatesCount: 0 };
    }
    const existingSet = new Set(existingMonthlyWarning.existingAccountDates || []);
    let newEntriesCount = 0;
    let newTotalAmount = 0;
    let existingOverlapCount = 0;
    const newDateSet = new Set<string>();

    monthlyImportPreview.rows.forEach(r => {
      if (r.pigmyAccountId > 0 && r.isValid) {
        Object.entries(r.dailyAmounts).forEach(([dStr, amt]) => {
          if (amt > 0) {
            if (existingSet.has(`${r.pigmyAccountId}|${dStr}`)) {
              existingOverlapCount++;
            } else {
              newEntriesCount++;
              newTotalAmount += amt;
              newDateSet.add(dStr);
            }
          }
        });
      }
    });
    return { newEntriesCount, newTotalAmount, existingOverlapCount, newDatesCount: newDateSet.size };
  })();

  const handleSaveMonthlyImport = async () => {
    if (!monthlyImportPreview || monthlyImportPreview.rows.length === 0) {
      toast.error('जमा करण्यासाठी कोणत्याही वैध नोंदी नाहीत.');
      return;
    }

    if (monthlyImportPreview.hasFutureDates) {
      toast.error(`या पत्रकात चालू कामकाजाच्या तारखेपुढील (${activeBusinessDate || collectionDate}) भविष्यकालीन नोंदी असल्याने डेटा जमा करता येणार नाही.`);
      return;
    }

    const isSupplement = monthlyImportMode === 'MISSING_DAYS_ONLY' && Boolean(existingMonthlyWarning);

    if (!isSupplement && (monthlyImportPreview.totalMismatchDiff || 0) > 0.01 && !acknowledgeTotalMismatch) {
      toast.error('एक्सेल Total आणि पार्स झालेल्या रकमेमध्ये तफावत आहे! कृपया कारण तपासून कन्फर्मेशन चेकबॉक्स टिक करा.');
      return;
    }

    const existingSet = isSupplement ? new Set(existingMonthlyWarning?.existingAccountDates || []) : null;

    const flatEntries: { pigmyAccountId: number; collectionDate: string; collectionAmount: number }[] = [];
    monthlyImportPreview.rows.forEach(r => {
      // Only include valid accounts with an active pigmyAccountId
      if (r.pigmyAccountId > 0 && r.isValid) {
        Object.entries(r.dailyAmounts).forEach(([dateStr, amt]) => {
          if (amt > 0) {
            if (existingSet && existingSet.has(`${r.pigmyAccountId}|${dateStr}`)) {
              return;
            }
            flatEntries.push({
              pigmyAccountId: r.pigmyAccountId,
              collectionDate: dateStr,
              collectionAmount: amt
            });
          }
        });
      }
    });

    if (flatEntries.length === 0) {
      toast.error(isSupplement ? 'जोडण्यासाठी एकही नवीन/राहिलेली तारीख सापडली नाही.' : 'कोणतीही जमा रक्कम (> 0) सापडली नाही.');
      return;
    }

    if (monthlyPaymentMode === 'Bank' && (!monthlyBankLedgerId || monthlyBankLedgerId <= 0)) {
      toast.error('बँक व्यवहारासाठी बँक जी.एल. खाते (Bank GL Account) निवडणे बंधनकारक आहे.');
      return;
    }

    setMonthlySaving(true);
    try {
      const payload = {
        agentId: Number(selectedMonthlyAgentId),
        pigmySchemeId: selectedMonthlySchemeId ? Number(selectedMonthlySchemeId) : null,
        monthYear: selectedMonth,
        activeBusinessDate: activeBusinessDate || collectionDate,
        paymentMode: monthlyPaymentMode,
        bankLedgerId: monthlyPaymentMode === 'Bank' ? monthlyBankLedgerId : null,
        importMode: isSupplement ? 'MISSING_DAYS_ONLY' : 'FULL',
        entries: flatEntries
      };

      const res = await api.post('/api/PigmyCollections/BulkMonthlyChart', payload);
      const successMsg = res.data?.message || 'मासिक कलेक्शन यशस्वीरीत्या जमा झाले!';
      toast.success(successMsg, { duration: 6000 });

      // Save remittance bridge info for 1-click Agent Day Book transfer
      const totalAmt = flatEntries.reduce((s, e) => s + (Number(e.collectionAmount) || 0), 0);
      const sortedDates = flatEntries.map(e => e.collectionDate).sort();
      const [y, m] = (selectedMonth || '').split('-');
      const lastDay = (y && m) ? new Date(Number(y), Number(m), 0).getDate() : 30;
      const fDate = isSupplement && sortedDates.length > 0 ? sortedDates[0] : ((y && m) ? `${y}-${m}-01` : undefined);
      const tDate = isSupplement && sortedDates.length > 0 ? sortedDates[sortedDates.length - 1] : ((y && m) ? `${y}-${m}-${String(lastDay).padStart(2, '0')}` : undefined);
      const bridgeInfo = {
        agentId: Number(selectedMonthlyAgentId),
        fromDate: fDate,
        toDate: tDate,
        amount: totalAmt
      };
      setLastImportedRemittanceInfo(bridgeInfo);
      sessionStorage.setItem('cbs_agent_remittance_bridge', JSON.stringify(bridgeInfo));

      setMonthlySuccessBanner(successMsg);
      setMonthlyImportPreview(null);
      setExistingMonthlyWarning(null);
      setMonthlyImportMode('FULL');
      setAcknowledgeTotalMismatch(false);
      fetchMonthlyBatches();
      fetchHistory();
      fetchAccounts();
    } catch (err: any) {
      const msg = err.response?.data?.message || err.response?.data || 'मासिक चार्ट सेव्ह करताना त्रुटी आली.';
      toast.error(msg);
    } finally {
      setMonthlySaving(false);
    }
  };

  const handleSingleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualForm.pigmyAccountId || !manualForm.collectionAmount) {
      toast.error('कृपया सर्व आवश्यक माहिती भरा.');
      return;
    }

    if (manualPaymentMode === 'Bank' && (!manualBankLedgerId || manualBankLedgerId <= 0)) {
      toast.error('बँक व्यवहारासाठी बँक जी.एल. खाते (Bank GL Account) निवडणे बंधनकारक आहे.');
      return;
    }

    const selectedAcc = accounts.find(a => a.pigmyAccountID.toString() === manualForm.pigmyAccountId);
    if (!selectedAcc) return;

    setLoading(true);
    try {
      const payload = {
        pigmyAccountId: parseInt(manualForm.pigmyAccountId),
        agentId: selectedAcc.pigmyAgentID,
        collectionDate: manualForm.collectionDate,
        collectionAmount: parseFloat(manualForm.collectionAmount),
        paymentMode: manualPaymentMode,
        bankLedgerId: manualPaymentMode === 'Bank' ? manualBankLedgerId : null
      };

      const res = await api.post('/api/PigmyCollections/Manual', payload);
      const vNo = res.data?.voucherNo;
      const msg = res.data?.message || `कलेक्शन सेव्ह झाले! पावती क्र.: ${res.data?.receiptNo}${vNo ? ` | व्हाउचर क्र.: ${vNo}` : ''}`;
      toast.success(msg, { duration: 6000 });
      setLastVoucherSuccessBanner({
        message: msg,
        voucherNo: vNo
      });
      setManualForm({ ...manualForm, collectionAmount: '', pigmyAccountId: '' });
      fetchHistory();
      fetchAccounts();
    } catch (err: any) {
      toast.error(err.response?.data || 'कलेक्शन सेव्ह करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const isNonCashModeValue = (mode?: string | null): boolean => {
    if (!mode) return false;
    const m = String(mode).trim().toUpperCase();
    return m !== '' && m !== 'CASH';
  };

  const hasNonCashInAppSyncJson = (() => {
    try {
      const parsed = JSON.parse(appSyncJson);
      if (Array.isArray(parsed)) {
        return parsed.some((it) => isNonCashModeValue(it?.paymentMode || it?.PaymentMode));
      }
    } catch {
      // ignore invalid JSON while typing
    }
    return false;
  })();

  const pendingMobileQueueItems = (mobileQueue?.items || []).filter((it: any) => !it.isVoucherGenerated);
  const hasNonCashInMobileQueue = (mobileQueue?.items || []).some((it: any) => isNonCashModeValue(it?.paymentMode));

  const handleAppSync = async () => {
    try {
      const parsed = JSON.parse(appSyncJson);
      if (!Array.isArray(parsed) || parsed.length === 0) {
        toast.error('कृपया वैध JSON अॅरे प्रविष्ट करा.');
        return;
      }

      const requiresBank =
        appSyncPaymentMode === 'Bank' ||
        parsed.some((it: any) => isNonCashModeValue(it?.paymentMode || it?.PaymentMode) && !Number(it?.bankLedgerId || it?.BankLedgerId));

      if (requiresBank && (!appSyncBankLedgerId || appSyncBankLedgerId <= 0)) {
        toast.error('बँक / UPI / Online सिंक व्यवहारासाठी बँक जी.एल. खाते (Bank GL Account) निवडणे बंधनकारक आहे.');
        return;
      }

      const payload = parsed.map((it: any) => {
        const rawItemMode = it?.paymentMode || it?.PaymentMode;
        const effectiveItemMode = rawItemMode
          ? String(rawItemMode)
          : appSyncPaymentMode;
        const itemNeedsBank = isNonCashModeValue(effectiveItemMode);
        return {
          ...it,
          paymentMode: effectiveItemMode,
          bankLedgerId: itemNeedsBank ? Number(it?.bankLedgerId || it?.BankLedgerId || appSyncBankLedgerId) : null
        };
      });

      setLoading(true);
      const res = await api.post('/api/PigmyCollections/AppSync', payload);
      toast.success(res.data.message || 'अ‍ॅप डेटा सिंक यशस्वी!');
      fetchHistory();
      fetchAccounts();
      fetchMobileQueue(selectedQueueAgent);
    } catch (err: any) {
      toast.error(err.response?.data || 'अवैध JSON किंवा सिंक त्रुटी.');
    } finally {
      setLoading(false);
    }
  };

  const handleApproveMobileQueue = async () => {
    if (pendingMobileQueueItems.length === 0) {
      toast.error('व्हाउचर तयार करण्यासाठी प्रलंबित सिंक नोंदी नाहीत.');
      return;
    }

    const anyPendingNonCash = pendingMobileQueueItems.some((it: any) => isNonCashModeValue(it?.paymentMode));
    const requiresBank = appSyncPaymentMode === 'Bank' || anyPendingNonCash;

    if (requiresBank && (!appSyncBankLedgerId || appSyncBankLedgerId <= 0)) {
      toast.error('बँक / UPI / Online सिंक व्यवहारासाठी बँक जी.एल. खाते (Bank GL Account) निवडणे बंधनकारक आहे.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.post('/api/PigmyCollections/ApproveMobileSync', {
        agentId: selectedQueueAgent ? Number(selectedQueueAgent) : null,
        collectionIds: pendingMobileQueueItems.map((it: any) => it.collectionId),
        paymentMode: appSyncPaymentMode,
        bankLedgerId: requiresBank ? appSyncBankLedgerId : null
      });
      toast.success(res.data?.message || 'प्रलंबित मोबाईल सिंक व्हाउचर यशस्वीरीत्या तयार झाले!');
      fetchMobileQueue(selectedQueueAgent);
      fetchHistory();
    } catch (err: any) {
      toast.error(err.response?.data?.message || err.response?.data || 'मोबाईल सिंक व्हाउचर मंजूर करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const selectedSingleAccount = accounts.find(a => a.pigmyAccountID.toString() === manualForm.pigmyAccountId);
  const selectedAgentObj = agents.find(a => getAgentId(a) === Number(selectedAgentId));

  return (
    <div
      className="p-2.5 sm:p-3.5 w-full min-h-full font-sans text-xs"
      style={{
        background:
          'linear-gradient(135deg, #FDF2EE 0%, #FFFBF7 45%, #FEF3E2 100%)',
      }}
    >
      <div className="max-w-[1680px] mx-auto space-y-3">
      {/* Passing Mode Banner */}
      {isPassingMode && (
        <div className="bg-amber-500 text-white p-3 rounded-xl shadow flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <span className="text-xl">⚠️</span>
            <div>
              <p className="font-bold text-sm">व्हाउचर तपासणी व पासिंग मोड (Checker Inspection Mode)</p>
              <p className="text-xs text-amber-100">
                व्हाउचर क्र: <span className="font-mono font-bold text-white">{passingVoucherData?.voucherNo || voucherId}</span> | 
                रक्कम: <span className="font-bold text-white">₹{passingVoucherData?.totalAmount?.toLocaleString('en-IN') || manualForm.collectionAmount}</span> | 
                स्थिती: <span className="font-bold text-white">{passingVoucherData?.status || 'तपासणीसाठी प्रलंबित'}</span>
                {passingVoucherData?.narration && ` | तपशील: ${passingVoucherData.narration}`}
              </p>
            </div>
          </div>
          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={() => onNavigate ? onNavigate('voucher-posting') : (window.location.href = '/?tab=voucher-posting')}
              className="px-3 py-1 bg-white text-amber-800 text-xs font-bold rounded-lg shadow hover:bg-amber-50 cursor-pointer"
            >
              ↩️ पासिंग यादीवर परत जा
            </button>
          </div>
        </div>
      )}
      
      {/* Bulk Voucher Account Breakdown in Passing Mode */}
      {isPassingMode && isBulkPassingVoucher && passingCollections.length > 0 && (
        <div className="bg-white border-2 border-amber-400 rounded-xl p-3 shadow-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-amber-200">
            <div className="font-bold text-[#5A1A14] text-xs">
              📋 दैनिक बल्क व्हाउचर खातेनिहाय तपशील ({passingCollections.length} खाती)
            </div>
            <div className="font-mono font-extrabold text-emerald-800 text-xs">
              एकूण रक्कम: ₹ {passingCollections.reduce((s, c) => s + Number(c.collectionAmount || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </div>
          </div>
          <div className="overflow-x-auto max-h-80 border border-gray-200 rounded-sm">
            <table className="w-full text-[11px] text-left border-collapse leading-tight">
              <thead className="bg-[#5A1A14] text-amber-50 font-bold">
                <tr>
                  <th className="py-1.5 px-2 text-center w-10">#</th>
                  <th className="py-1.5 px-2">पावती क्र.</th>
                  <th className="py-1.5 px-2">खाते क्रमांक</th>
                  <th className="py-1.5 px-2">खातेदाराचे नाव</th>
                  <th className="py-1.5 px-2">पिग्मी योजना</th>
                  <th className="py-1.5 px-2 text-center">माध्यम</th>
                  <th className="py-1.5 px-2 text-right">जमा रक्कम (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-amber-100">
                {passingCollections.map((c, idx) => (
                  <tr key={c.collectionId || idx} className="hover:bg-amber-50/40">
                    <td className="py-1 px-2 text-center font-mono">{idx + 1}</td>
                    <td className="py-1 px-2 font-mono font-semibold text-gray-800">{c.receiptNo}</td>
                    <td className="py-1 px-2 font-mono font-bold text-primary">
                      {c.accountNo}
                      {c.legacyAccountNumber ? <span className="text-[10px] text-amber-800 ml-1">(जुना: {c.legacyAccountNumber})</span> : null}
                    </td>
                    <td className="py-1 px-2 font-semibold text-gray-900">{c.customerName || '-'}</td>
                    <td className="py-1 px-2 text-gray-700">{c.schemeName || '-'}</td>
                    <td className="py-1 px-2 text-center font-mono text-[10px]">{c.paymentMode || 'CASH'}</td>
                    <td className="py-1 px-2 text-right font-mono font-bold text-emerald-700">
                      ₹ {Number(c.collectionAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Last Generated Voucher Banner with Quick Link to Voucher Passing */}
      {!isPassingMode && lastVoucherSuccessBanner && (activeTab === 'bulk' || activeTab === 'manual') && (
        <div className="bg-emerald-50 border-2 border-emerald-500 rounded-xl px-3.5 py-2.5 text-emerald-950 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
          <div className="flex items-center gap-2 font-bold text-xs">
            <CheckCircleIcon className="w-5 h-5 text-emerald-600 shrink-0" />
            <span>{lastVoucherSuccessBanner.message}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate ? onNavigate('voucher-posting') : (window.location.href = '/voucher/posting')}
              className="text-[11px] bg-emerald-700 hover:bg-emerald-800 text-white px-3 py-1 rounded-sm font-bold cursor-pointer transition-colors shadow-xs"
            >
              🧾 व्हाउचर पासिंगवर जा ➔
            </button>
            <button
              type="button"
              onClick={() => setLastVoucherSuccessBanner(null)}
              className="text-xs font-bold text-emerald-800 hover:text-black px-1 cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Outer Aurora Container */}
      <div className="bg-white/95 backdrop-blur-md rounded-2xl shadow-[0_8px_28px_rgba(124,36,24,0.09)] border border-amber-200/75 overflow-hidden flex flex-col">
        
        {/* Aurora Sapphire Header Banner */}
        <div
          className="px-4 py-3 text-white flex flex-wrap items-center justify-between gap-2"
          style={{
            background:
              'linear-gradient(125deg, #5A1A14 0%, #7C2418 46%, #B44814 82%, #B44814 100%)',
          }}
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shadow-xs shrink-0">
              <UserGroupIcon className="w-5 h-5 text-amber-200" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold tracking-tight flex items-center gap-2 flex-wrap">
                <span>पिग्मी दैनंदिन जमा</span>
                <span className="text-[11px] font-semibold text-amber-200 hidden sm:inline">(Pigmy Deposit Collection Center)</span>
                {isPassingMode && <span className="ml-1 text-[10.5px] font-bold text-amber-100 bg-amber-600/60 px-2 py-0.5 rounded-full border border-amber-300/50">फक्त वाचन मोड</span>}
              </h2>
              <p className="text-[11px] text-amber-100/90 font-medium">एजंटनिहाय बल्क कलेक्शन पत्रक, एकल खाते नोंदणी आणि मोबाईल अ‍ॅप सिंक ताळमेळ</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => { fetchAccounts(); fetchHistory(); }}
              className="px-3 py-1 bg-white/15 hover:bg-white/25 text-white font-bold rounded-full border border-white/30 flex items-center gap-1.5 text-xs cursor-pointer transition"
            >
              <ArrowPathIcon className={`w-3.5 h-3.5 ${fetchingAccounts ? 'animate-spin' : ''}`} />
              <span>रिफ्रेश</span>
            </button>
          </div>
        </div>

        <fieldset disabled={isPassingMode} className="contents">

        <div className="p-3.5 space-y-3.5">

          {/* Aurora Mode Navigation Tabs */}
          <div className="inline-flex flex-wrap items-center p-1 bg-[#FDF2EE] rounded-xl border border-amber-200/80 gap-1 print:hidden">
            <button
              type="button"
              onClick={() => setActiveTab('bulk')}
              className={`px-3 py-1.5 text-[11.5px] font-bold rounded-lg cursor-pointer transition-all flex items-center gap-1.5 ${
                activeTab === 'bulk' ? 'bg-gradient-to-r from-[#B44814] to-[#B44814] text-white shadow-xs' : 'text-[#1E3A5F] hover:bg-white/80'
              }`}
            >
              <UserGroupIcon className="w-3.5 h-3.5" />
              <span>१. दैनिक बल्क पत्रक (Daily Sheet)</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('monthly')}
              className={`px-3 py-1.5 text-[11.5px] font-bold rounded-lg cursor-pointer transition-all flex items-center gap-1.5 ${
                activeTab === 'monthly' ? 'bg-gradient-to-r from-[#B44814] to-[#B44814] text-white shadow-xs' : 'text-[#1E3A5F] hover:bg-white/80'
              }`}
            >
              <CalendarDaysIcon className="w-3.5 h-3.5" />
              <span>२. मासिक चार्ट आयात (Monthly Chart)</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('manual')}
              className={`px-3 py-1.5 text-[11.5px] font-bold rounded-lg cursor-pointer transition-all flex items-center gap-1.5 ${
                activeTab === 'manual' ? 'bg-gradient-to-r from-[#B44814] to-[#B44814] text-white shadow-xs' : 'text-[#1E3A5F] hover:bg-white/80'
              }`}
            >
              <PlusIcon className="w-3.5 h-3.5" />
              <span>३. मॅन्युअल नोंद (Single)</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('app')}
              className={`px-3 py-1.5 text-[11.5px] font-bold rounded-lg cursor-pointer transition-all flex items-center gap-1.5 ${
                activeTab === 'app' ? 'bg-gradient-to-r from-[#B44814] to-[#B44814] text-white shadow-xs' : 'text-[#1E3A5F] hover:bg-white/80'
              }`}
            >
              <DevicePhoneMobileIcon className="w-3.5 h-3.5" />
              <span>४. अ‍ॅप सिंक (App Sync)</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`px-3 py-1.5 text-[11.5px] font-bold rounded-lg cursor-pointer transition-all flex items-center gap-1.5 ${
                activeTab === 'history' ? 'bg-gradient-to-r from-[#B44814] to-[#B44814] text-white shadow-xs' : 'text-[#1E3A5F] hover:bg-white/80'
              }`}
            >
              <ClockIcon className="w-3.5 h-3.5" />
              <span>५. व्यवहार इतिहास (History)</span>
            </button>
          </div>

      {/* TAB 1: BULK AGENT COLLECTION SHEET */}
      {activeTab === 'bulk' && (
        <div className="space-y-3">
          
          {/* Header Controls: Select Agent, Scheme & Date */}
          <div className="bg-[#FFFBF7] p-3 rounded-xl border border-amber-200/75 shadow-2xs grid grid-cols-1 md:grid-cols-5 gap-2.5">
            
            {/* SELECT AGENT */}
            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-0.5 flex items-center justify-between">
                <span>१. पिग्मी एजंट निवडा (Select Agent) *</span>
                {selectedAgentId && (
                  <span className="text-[10px] bg-amber-100 text-[#7C2418] font-bold px-1.5 py-0.5 rounded-sm">
                    {totalSheetCount} खाती उपलब्ध
                  </span>
                )}
              </label>
              <select
                value={selectedAgentId}
                onChange={(e) => {
                  setSelectedAgentId(e.target.value ? Number(e.target.value) : '');
                  setBulkAmounts({});
                }}
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white text-gray-900 font-bold focus:outline-none focus:ring-1 focus:ring-[#B44814]"
              >
                <option value="">-- पिग्मी एजंट निवडा --</option>
                {agents.map((a) => {
                  const aId = getAgentId(a);
                  const branchName = a.branch?.branchName || '';
                  return (
                    <option key={`ag-${aId}`} value={aId}>
                      {a.agentName} {a.agentCode ? `(${a.agentCode})` : ''} {branchName ? `- [${branchName}]` : ''}
                    </option>
                  );
                })}
              </select>
            </div>

            {/* SELECT SCHEME (Optional Filter) */}
            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                पिग्मी योजना (Pigmy Scheme)
              </label>
              <select
                value={selectedBulkSchemeId}
                onChange={(e) => {
                  setSelectedBulkSchemeId(e.target.value ? Number(e.target.value) : '');
                  setBulkAmounts({});
                }}
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white text-gray-900 font-bold focus:outline-none focus:ring-1 focus:ring-[#B44814]"
              >
                <option value="">-- सर्व योजना (All Schemes) --</option>
                {schemes.filter(s => !s.status || s.status === 'Active').map((s) => (
                  <option key={`bulk-sch-${s.pigmySchemeID}`} value={s.pigmySchemeID}>
                    {s.schemeCode ? `${s.schemeCode} - ` : ''}{s.schemeName}
                  </option>
                ))}
              </select>
            </div>

            {/* COLLECTION DATE */}
            <div>
              <div className="flex items-center justify-between !mb-0.5">
                <label className="block text-[11px] font-bold text-gray-700">
                  २. जमा तारीख (Collection Date) *
                </label>
                <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-700 bg-emerald-50 px-1 py-0.2 rounded border border-emerald-200">
                  <Lock size={9} /> लॉक
                </span>
              </div>
              <CbsDateInput
                value={collectionDate || activeBusinessDate}
                onChange={(e) => setCollectionDate(e.target.value)}
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-[#B44814] bg-slate-100 cursor-not-allowed select-none text-slate-800"
                disabled
                readOnly
              />
            </div>

            {/* SEARCH CUSTOMER SHEET FILTER */}
            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                ३. पत्रकात शोधा (Search Customer / A/C)
              </label>
              <div className="relative">
                <MagnifyingGlassIcon className="w-3.5 h-3.5 text-gray-400 absolute left-2 top-2" />
                <input
                  type="text"
                  placeholder="नाव, खाते क्र. किंवा मोबाईल..."
                  value={sheetSearchTerm}
                  onChange={(e) => setSheetSearchTerm(e.target.value)}
                  className="w-full pl-7 pr-2 py-1 border border-gray-300 rounded-sm bg-white text-xs text-gray-900 focus:outline-none focus:ring-1 focus:ring-[#B44814]"
                />
              </div>
            </div>

            {/* BULK PAYMENT MODE */}
            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                ४. जमा पद्धत (Payment Mode) *
              </label>
              <select
                value={bulkPaymentMode}
                onChange={(e) => {
                  const mode = e.target.value as 'Cash' | 'Bank';
                  setBulkPaymentMode(mode);
                  if (mode === 'Cash') setBulkBankLedgerId(0);
                }}
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white text-gray-900 font-bold focus:outline-none focus:ring-1 focus:ring-[#B44814]"
              >
                <option value="Cash">💵 रोख (Cash)</option>
                <option value="Bank">🏦 बँक ट्रान्सफर (Bank)</option>
              </select>
            </div>

            {bulkPaymentMode === 'Bank' && (
              <div className="md:col-span-5 bg-amber-50/70 p-2 rounded border border-amber-200">
                <BankLedgerSelect
                  value={bulkBankLedgerId}
                  onChange={setBulkBankLedgerId}
                  showCountBadge
                />
              </div>
            )}
          </div>

          {/* Daily Excel Tools Bar */}
          {selectedAgentId && (
            <div className="bg-amber-50/70 p-2 rounded border border-amber-200 flex flex-wrap items-center justify-between gap-2 print:hidden">
              <div className="flex items-center gap-1.5 text-xs text-[#5A1A14] font-bold">
                <DocumentArrowUpIcon className="w-4 h-4 text-[#B44814]" />
                <span>दैनिक एक्सेल टूल्स (Daily Excel Tools)</span>
                <span className="text-[10px] text-[#9A3412] font-normal">
                  (निवडलेल्या {collectionDate} तारखेपर्यंतची सक्रिय खाती)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadDailyTemplate}
                  className="px-2.5 py-1 bg-white hover:bg-amber-50 text-[#9A3412] font-bold rounded-sm border border-amber-300 shadow-2xs flex items-center gap-1.5 text-[11px] cursor-pointer"
                >
                  <ArrowDownTrayIcon className="w-3.5 h-3.5 text-[#B44814]" />
                  <span>📥 दैनिक टेम्पलेट डाउनलोड</span>
                </button>

                <button
                  type="button"
                  onClick={() => dailyFileInputRef.current?.click()}
                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-sm shadow-2xs flex items-center gap-1.5 text-[11px] cursor-pointer"
                >
                  <ArrowUpTrayIcon className="w-3.5 h-3.5 text-white" />
                  <span>📤 दैनिक एक्सेल आयात करा</span>
                </button>
                <input
                  type="file"
                  ref={dailyFileInputRef}
                  onChange={handleDailyExcelImport}
                  accept=".xlsx, .xls"
                  className="hidden"
                />
              </div>
            </div>
          )}

          {/* BULK SHEET GRID */}
          {!selectedAgentId ? (
            <div className="py-10 text-center bg-gray-50/80 rounded border border-dashed border-gray-300 p-4 space-y-1">
              <UserGroupIcon className="w-10 h-10 text-gray-400 mx-auto" />
              <h3 className="font-bold text-gray-700 text-xs">कृपया वरील ड्रॉपडाउनमधून पिग्मी एजंट निवडा.</h3>
              <p className="text-[11px] text-gray-500 max-w-md mx-auto">
                एजंट निवडताच त्याच्या हाताखालील सर्व खातेदारांची खाती पत्रकात लोड होतील आणि एकाच वेळी दैनंदिन जमा नोंदवता येईल.
              </p>
            </div>
          ) : agentAccounts.length === 0 ? (
            <div className="py-8 text-center bg-amber-50 rounded border border-amber-200 p-4">
              <p className="font-bold text-amber-900 text-xs">
                निवडलेल्या एजंटच्या नावावर कोणतेही सक्रिय पिग्मी खाते आढळले नाही.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              
              {/* Sheet Instructions */}
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 bg-amber-50/80 border border-amber-200 rounded-sm p-2 text-xs text-[#5A1A14]">
                <div className="flex items-center gap-1.5">
                  <SparklesIcon className="w-4 h-4 text-primary shrink-0" />
                  <span>
                    <strong>रॅपिड एंट्री टीप:</strong> आजची जमा रक्कम टाकून कीबोर्डवरील <kbd className="px-1.5 py-0.2 bg-white border border-amber-300 rounded-sm font-mono font-bold text-[10px]">Enter</kbd> दाबल्यास आपोआप पुढील ओळीवर फोकस होईल.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setBulkAmounts({})}
                  className="text-[11px] font-bold text-red-600 hover:text-red-800 hover:underline shrink-0 cursor-pointer"
                >
                  रक्कम पत्रक रीसेट करा (Reset Sheet)
                </button>
              </div>

              {/* Invalid Daily Accounts Warning Alert Card */}
              {dailyInvalidImports.length > 0 && (
                <div className="bg-red-50 border-2 border-red-400 rounded-sm p-3 shadow-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-red-900 font-extrabold text-xs">
                      <ExclamationTriangleIcon className="w-5 h-5 text-red-600 shrink-0" />
                      <span>⚠️ एक्सेलमधील {dailyInvalidImports.length} खाती अवैध आढळली (Invalid Accounts Marked)</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDailyInvalidImports([])}
                      className="text-[11px] text-red-700 hover:text-red-900 underline font-bold cursor-pointer"
                    >
                      बंद करा (Dismiss)
                    </button>
                  </div>
                  <p className="text-[11px] text-red-800">
                    खालील खाती या एजंटशी किंवा सिस्टीमशी जुळली नाहीत, म्हणून त्यांची रक्कम वगळली गेली आहे:
                  </p>
                  <div className="overflow-x-auto max-h-40 border border-red-200 rounded-sm bg-white">
                    <table className="w-full text-left text-[11px] border-collapse leading-tight">
                      <thead className="bg-red-100/70 text-red-900 border-b border-red-200">
                        <tr>
                          <th className="p-1.5 font-bold border-r border-red-200 whitespace-nowrap">अ.क्र.</th>
                          <th className="p-1.5 font-bold border-r border-red-200 whitespace-nowrap">एक्सेलमधील खाते क्र.</th>
                          <th className="p-1.5 font-bold text-right border-r border-red-200 whitespace-nowrap">एक्सेल रक्कम</th>
                          <th className="p-1.5 font-bold whitespace-nowrap">अवैध असण्याचे कारण</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-red-100">
                        {dailyInvalidImports.map((inv, i) => (
                          <tr key={i} className="hover:bg-red-50">
                            <td className="p-1 text-center font-mono text-gray-500 border-r border-red-100 align-middle">{i + 1}</td>
                            <td className="p-1 font-mono font-bold text-red-700 border-r border-red-100 align-middle">{inv.rawAcc}</td>
                            <td className="p-1 text-right font-mono font-bold text-red-700 border-r border-red-100 align-middle">₹ {inv.rawAmt.toLocaleString('en-IN')}</td>
                            <td className="p-1 text-red-800 font-medium align-middle">{inv.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Table Sheet */}
              <div className="overflow-x-auto border border-gray-200 rounded-sm shadow-2xs">
                <table className="w-full text-[11px] text-left border-collapse bg-white leading-tight">
                  <thead>
                    <tr className="bg-[#5A1A14] text-amber-50 text-[11px] font-bold uppercase tracking-wider border-b border-amber-400/30">
                      <th className="py-1.5 px-2.5 text-center w-10 border-r border-amber-400/25 whitespace-nowrap">#</th>
                      <th className="py-1.5 px-2.5 border-r border-amber-400/25 whitespace-nowrap">खाते क्रमांक (Account No)</th>
                      <th className="py-1.5 px-2.5 border-r border-amber-400/25 whitespace-nowrap">पिग्मी योजना (Scheme)</th>
                      <th className="py-1.5 px-2.5 border-r border-amber-400/25 whitespace-nowrap">खातेदाराचे नाव (Customer Name)</th>
                      <th className="py-1.5 px-2.5 border-r border-amber-400/25 whitespace-nowrap">मोबाईल नंबर (Mobile)</th>
                      <th className="py-1.5 px-2.5 text-right border-r border-amber-400/25 whitespace-nowrap">सध्याची जमा ठेव (Current ₹)</th>
                      <th className="py-1.5 px-2 text-right bg-emerald-100/70 text-emerald-900 font-extrabold whitespace-nowrap">
                        आजची जमा रक्कम (Collection Amount ₹)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100 text-xs">
                    {filteredAgentAccounts.map((acc, index) => {
                      const accId = acc.pigmyAccountID;
                      const customerName = getCustomerFullName(acc.customer);
                      const currentBal = acc.totalDepositedAmount || 0;
                      const hasEntered = Boolean(bulkAmounts[accId] && parseFloat(bulkAmounts[accId]) > 0);

                      return (
                        <tr 
                          key={accId} 
                          className={`transition-colors ${
                            hasEntered ? 'bg-emerald-50/80 font-semibold' : 'hover:bg-amber-50/40'
                          }`}
                        >
                          <td className="py-1 px-2.5 text-center font-mono text-gray-500 font-bold border-r border-gray-200 align-middle">
                            {index + 1}
                          </td>
                          <td className="py-1 px-2.5 font-mono font-bold text-primary border-r border-gray-200 align-middle">
                            <div>{format14DigitDisplay(acc.accountNo)}</div>
                            {(acc as any).legacyAccountNumber && (
                              <div className="text-[10px] text-amber-700 font-bold">जुना: {(acc as any).legacyAccountNumber}</div>
                            )}
                          </td>
                          <td className="py-1 px-2.5 border-r border-gray-200 align-middle">
                            <span className="px-1.5 py-0.5 rounded bg-orange-50 text-[#7C2418] border border-amber-200 text-[10px] font-bold">
                              {getAccountSchemeName(acc) || '-'}
                            </span>
                          </td>
                          <td className="py-1 px-2.5 font-bold text-gray-900 border-r border-gray-200 align-middle">
                            {customerName}
                          </td>
                          <td className="py-1 px-2.5 font-mono text-gray-600 border-r border-gray-200 align-middle">
                            {acc.customer?.mobileNo || '-'}
                          </td>
                          <td className="py-1 px-2.5 text-right font-mono font-bold text-gray-700 border-r border-gray-200 align-middle">
                            ₹ {currentBal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="py-1 px-2.5 bg-emerald-50/40 align-middle">
                            <input
                              ref={(el) => (inputRefs.current[accId] = el)}
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="0.00"
                              value={bulkAmounts[accId] || ''}
                              onChange={(e) => handleAmountInputChange(accId, e.target.value)}
                              onKeyDown={(e) => handleKeyDown(e, index)}
                              className="w-full text-right border border-gray-300 rounded-sm px-2 py-0.5 bg-white text-gray-900 font-mono font-bold focus:outline-none focus:ring-1 focus:ring-emerald-500"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="bg-slate-100 border-t-2 border-slate-300 text-xs font-bold text-gray-900">
                    <tr>
                      <td colSpan={5} className="py-2 px-3 text-right text-gray-800 uppercase tracking-wider border-r border-gray-300">
                        एकूण दैनिक संकलन (Total Live Remittance):
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono text-gray-800 border-r border-gray-300">
                        ₹ {filteredAgentAccounts.reduce((sum, a) => sum + (a.totalDepositedAmount || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-black text-emerald-800 bg-emerald-50 border-emerald-300">
                        ₹ {totalBulkRemittance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* SHEET SUMMARY BAR & SAVE BUTTON */}
              <div className="bg-primary text-white rounded-sm p-3 shadow-xs flex flex-col md:flex-row items-center justify-between gap-3">
                
                <div className="grid grid-cols-3 gap-4 text-xs w-full md:w-auto">
                  <div>
                    <span className="text-amber-100 text-[10px] block font-medium uppercase">एकूण खाती</span>
                    <span className="font-mono font-bold text-sm text-white">{totalSheetCount}</span>
                  </div>
                  <div>
                    <span className="text-amber-100 text-[10px] block font-medium uppercase">जमा खाती</span>
                    <span className="font-mono font-bold text-sm text-emerald-300">{collectedCount}</span>
                  </div>
                  <div>
                    <span className="text-amber-100 text-[10px] block font-medium uppercase">एकूण रोख जमा (Remittance)</span>
                    <span className="font-mono font-extrabold text-base text-yellow-300">
                      ₹ {totalBulkRemittance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 w-full md:w-auto justify-end">
                  <button
                    type="button"
                    onClick={handleBulkSubmit}
                    disabled={loading || collectedCount === 0}
                    className="w-full md:w-auto px-5 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold rounded-sm shadow-xs transition flex items-center justify-center gap-1 text-xs cursor-pointer"
                  >
                    {loading ? (
                      <ArrowPathIcon className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircleIcon className="w-4 h-4" />
                    )}
                    <span>सर्व कलेक्शन सेव्ह करा ({collectedCount} खाती)</span>
                  </button>
                </div>

              </div>

            </div>
          )}

        </div>
      )}

      {/* TAB 2: MONTHLY COLLECTION CHART MATRIX IMPORT */}
      {activeTab === 'monthly' && (
        <div className="space-y-3">
          
          {/* Success Banner if collection saved */}
          {monthlySuccessBanner && (
            <div className="bg-emerald-50 border-2 border-emerald-500 rounded p-3 text-emerald-900 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
              <div className="flex items-center gap-2 font-bold text-xs">
                <CheckCircleIcon className="w-5 h-5 text-emerald-600 shrink-0" />
                <span>{monthlySuccessBanner}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (lastImportedRemittanceInfo) {
                      sessionStorage.setItem('cbs_agent_remittance_bridge', JSON.stringify(lastImportedRemittanceInfo));
                      if (onNavigate) {
                        onNavigate('pigmy-daybook', lastImportedRemittanceInfo);
                      } else {
                        window.location.href = `/?tab=pigmy-daybook&agentId=${lastImportedRemittanceInfo.agentId}&fromDate=${lastImportedRemittanceInfo.fromDate || ''}&toDate=${lastImportedRemittanceInfo.toDate || ''}&amount=${lastImportedRemittanceInfo.amount || ''}`;
                      }
                    } else {
                      if (onNavigate) onNavigate('pigmy-daybook');
                      else window.location.href = '/?tab=pigmy-daybook';
                    }
                  }}
                  className="text-[11px] bg-[#9A3412] hover:bg-[#7C2418] text-white px-2.5 py-1 rounded-sm font-bold cursor-pointer transition-colors flex items-center gap-1 shadow-xs"
                >
                  📖 एजंट डे बुक (कॅश भरणा) वर जा ➔
                </button>
                <button
                  type="button"
                  onClick={() => setMonthlySuccessBanner(null)}
                  className="text-[11px] bg-gray-200 hover:bg-gray-300 text-gray-800 px-2.5 py-1 rounded-sm font-bold cursor-pointer transition-colors"
                >
                  बंद करा
                </button>
              </div>
            </div>
          )}

          {/* Header Controls: Select Agent, Scheme & Month */}
          <div className="bg-gray-50/80 p-2.5 rounded border border-gray-200 grid grid-cols-1 md:grid-cols-5 gap-2.5 items-end">
            
            {/* SELECT AGENT */}
            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                १. पिग्मी एजंट निवडा (Select Agent) *
              </label>
              <select
                value={selectedMonthlyAgentId}
                onChange={(e) => {
                  setSelectedMonthlyAgentId(e.target.value ? Number(e.target.value) : '');
                  setMonthlyImportPreview(null);
                  setExistingMonthlyWarning(null);
                }}
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white text-gray-900 font-bold focus:outline-none focus:ring-1 focus:ring-[#B44814]"
              >
                <option value="">-- पिग्मी एजंट निवडा --</option>
                {agents.map((a) => {
                  const aId = getAgentId(a);
                  const branchName = a.branch?.branchName || '';
                  return (
                    <option key={`monthly-ag-${aId}`} value={aId}>
                      {a.agentName} {a.agentCode ? `(${a.agentCode})` : ''} {branchName ? `- [${branchName}]` : ''}
                    </option>
                  );
                })}
              </select>
            </div>

            {/* SELECT SCHEME (Optional for Single-Scheme Upload) */}
            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                २. पिग्मी योजना (Scheme)
              </label>
              <select
                value={selectedMonthlySchemeId}
                onChange={(e) => {
                  setSelectedMonthlySchemeId(e.target.value ? Number(e.target.value) : '');
                  setMonthlyImportPreview(null);
                  setExistingMonthlyWarning(null);
                }}
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white text-gray-900 font-bold focus:outline-none focus:ring-1 focus:ring-[#B44814]"
              >
                <option value="">-- सर्व योजना (All Schemes) --</option>
                {schemes.filter(s => !s.status || s.status === 'Active').map((s) => (
                  <option key={`monthly-sch-${s.pigmySchemeID}`} value={s.pigmySchemeID}>
                    {s.schemeCode ? `${s.schemeCode} - ` : ''}{s.schemeName}
                  </option>
                ))}
              </select>
            </div>

            {/* SELECT MONTH & YEAR */}
            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                २. महिना व वर्ष (Month & Year) <span className="text-[10px] text-gray-500 font-normal">(किंवा एक्सेलवरून आपोआप ओळखले जाईल)</span>
              </label>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => {
                  setSelectedMonth(e.target.value);
                  setMonthlyImportPreview(null);
                  setExistingMonthlyWarning(null);
                }}
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white text-gray-900 font-bold focus:outline-none focus:ring-1 focus:ring-[#B44814]"
              />
            </div>

            {/* MONTHLY PAYMENT MODE */}
            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                ३. जमा पद्धत (Payment Mode) *
              </label>
              <select
                value={monthlyPaymentMode}
                onChange={(e) => {
                  const mode = e.target.value as 'Cash' | 'Bank';
                  setMonthlyPaymentMode(mode);
                  if (mode === 'Cash') setMonthlyBankLedgerId(0);
                }}
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white text-gray-900 font-bold focus:outline-none focus:ring-1 focus:ring-[#B44814]"
              >
                <option value="Cash">💵 रोख (Cash)</option>
                <option value="Bank">🏦 बँक ट्रान्सफर (Bank)</option>
              </select>
            </div>

            {/* ACTION BUTTONS: DOWNLOAD TEMPLATE & UPLOAD */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadMonthlyTemplate}
                disabled={!selectedMonthlyAgentId}
                className="flex-1 px-2.5 py-1.5 bg-white hover:bg-amber-50 text-[#9A3412] font-bold rounded-sm border border-amber-300 shadow-2xs flex items-center justify-center gap-1.5 text-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <ArrowDownTrayIcon className="w-4 h-4 text-[#B44814]" />
                <span>📥 मासिक टेम्पलेट</span>
              </button>

              <button
                type="button"
                onClick={() => monthlyFileInputRef.current?.click()}
                disabled={!selectedMonthlyAgentId}
                className="flex-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-sm shadow-2xs flex items-center justify-center gap-1.5 text-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <ArrowUpTrayIcon className="w-4 h-4 text-white" />
                <span>📤 एक्सेल चार्ट आयात</span>
              </button>
              <input
                type="file"
                ref={monthlyFileInputRef}
                onChange={handleMonthlyExcelImport}
                accept=".xlsx, .xls"
                className="hidden"
              />
            </div>

            {monthlyPaymentMode === 'Bank' && (
              <div className="md:col-span-5 bg-amber-50/70 p-2 rounded border border-amber-200">
                <BankLedgerSelect
                  value={monthlyBankLedgerId}
                  onChange={setMonthlyBankLedgerId}
                  showCountBadge
                />
              </div>
            )}
          </div>

          {/* Monthly Guide / Instructions when no file uploaded */}
          {!monthlyImportPreview ? (
            <div className="py-8 text-center bg-gray-50/80 rounded border border-dashed border-gray-300 p-6 space-y-2">
              <TableCellsIcon className="w-10 h-10 text-gray-400 mx-auto" />
              <h3 className="font-bold text-gray-800 text-sm">मासिक पिग्मी कलेक्शन चार्ट आयात (Monthly Chart Import)</h3>
              <p className="text-xs text-gray-600 max-w-xl mx-auto">
                तुम्ही संपूर्ण महिन्याचे (१ ते ३०/३१ तारखांचे) कलेक्शन एकाच एक्सेल चार्टद्वारे थेट आयात करू शकता.
                'डेली पिग्मि कलेक्शन चार्ट format' किंवा 'मासिक टेम्पलेट' फाईल वापरून अपलोड करा.
              </p>
              <div className="inline-flex items-center gap-2 text-[11px] text-[#9A3412] bg-amber-50 px-3 py-1 rounded border border-amber-200">
                <ShieldCheckIcon className="w-4 h-4 text-[#B44814]" />
                <span>खाते उघडल्याच्या तारखेची (Opening Date) आपोआप पडताळणी केली जाते.</span>
              </div>
            </div>
          ) : (
            /* PREVIEW OF PARSED MONTHLY MATRIX */
            <div className="space-y-3">
              {/* Stat Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div className="bg-white p-2.5 rounded border border-gray-200 shadow-2xs">
                  <span className="text-[10px] text-gray-500 font-bold block uppercase">निवडलेला महिना</span>
                  <span className="text-sm font-extrabold text-gray-900 font-mono">{selectedMonth}</span>
                </div>
                <div className="bg-white p-2.5 rounded border border-gray-200 shadow-2xs">
                  <span className="text-[10px] text-gray-500 font-bold block uppercase">वैध खाती (Valid)</span>
                  <span className="text-sm font-extrabold text-emerald-700 font-mono">
                    {monthlyImportPreview.rows.filter(r => r.isValid && r.pigmyAccountId > 0).length} खाती
                  </span>
                </div>
                {monthlyImportPreview.rows.some(r => !r.isValid || r.pigmyAccountId <= 0) && (
                  <div className="bg-red-50 p-2.5 rounded border border-red-300 shadow-2xs">
                    <span className="text-[10px] text-red-700 font-bold block uppercase">अवैध खाती (Invalid)</span>
                    <span className="text-sm font-black text-red-700 font-mono">
                      {monthlyImportPreview.rows.filter(r => !r.isValid || r.pigmyAccountId <= 0).length} खाती
                    </span>
                  </div>
                )}
                <div className="bg-white p-2.5 rounded border border-gray-200 shadow-2xs">
                  <span className="text-[10px] text-gray-500 font-bold block uppercase">एकूण दैनंदिन नोंदी</span>
                  <span className="text-sm font-extrabold text-amber-700 font-mono">{monthlyImportPreview.totalDepositEntries} नोंदी</span>
                </div>
                <div className="bg-emerald-50/80 p-2.5 rounded border border-emerald-300 shadow-2xs">
                  <span className="text-[10px] text-emerald-700 font-bold block uppercase">एकूण मासिक जमा रक्कम</span>
                  <span className="text-base font-black text-emerald-800 font-mono">
                    ₹ {monthlyImportPreview.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              {/* Day Coverage & Excel Date Auto-Fix Banner */}
              <div className={`p-2.5 rounded border text-xs flex flex-wrap items-center justify-between gap-2 shadow-2xs ${
                monthlyImportPreview.missingStartDays1To12
                  ? 'bg-red-50 border-red-400 text-red-900'
                  : 'bg-emerald-50/80 border-emerald-300 text-emerald-900'
              }`}>
                <div className="flex flex-wrap items-center gap-2">
                  {monthlyImportPreview.missingStartDays1To12 ? (
                    <ExclamationTriangleIcon className="w-4 h-4 text-red-600 shrink-0" />
                  ) : (
                    <CheckCircleIcon className="w-4 h-4 text-emerald-600 shrink-0" />
                  )}
                  <span className="font-extrabold">
                    {monthlyImportPreview.missingStartDays1To12
                      ? `⚠️ सावधान: या एक्सेल फाईलमध्ये ०१ ते १२ तारखा सापडल्या नाहीत! फक्त ${monthlyImportPreview.columns.length}/${monthlyImportPreview.daysInMonth || 30} दिवस (${monthlyImportPreview.columns[0]} ते ${monthlyImportPreview.columns[monthlyImportPreview.columns.length - 1]}) आढळले.`
                      : `✅ ${monthlyImportPreview.columns.length} पैकी ${monthlyImportPreview.columns.length} दिवसांचे कॉलम्स (${monthlyImportPreview.columns[0]} ते ${monthlyImportPreview.columns[monthlyImportPreview.columns.length - 1]}) अचूक ओळखले!`
                    }
                  </span>
                  {(monthlyImportPreview.swapCorrectedCount || 0) > 0 && (
                    <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold">
                      ✨ Excel मधील {monthlyImportPreview.swapCorrectedCount} स्वॅप तारखा (01–12) आपोआप दुरुस्त!
                    </span>
                  )}
                </div>
                {monthlyImportPreview.excelGrandTotal !== undefined && monthlyImportPreview.excelGrandTotal > 0 && (
                  <div className="text-[11px] font-mono font-bold">
                    एक्सेल Total: ₹{monthlyImportPreview.excelGrandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    {' | '}
                    पार्स बेरीज: ₹{monthlyImportPreview.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                )}
              </div>

              {/* Total Mismatch Mandatory Safeguard Banner */}
              {(monthlyImportPreview.totalMismatchDiff || 0) > 0.01 && (
                <div className="bg-amber-50 border-2 border-amber-500 rounded p-3 text-xs text-amber-950 space-y-2 shadow-xs">
                  <div className="flex items-start gap-2">
                    <ExclamationTriangleIcon className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <h4 className="font-extrabold text-amber-900">
                        ⚠️ एक्सेल TOTAL (₹{(monthlyImportPreview.excelGrandTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}) आणि पार्स बेरीज (₹{monthlyImportPreview.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) यात ₹{(monthlyImportPreview.totalMismatchDiff || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })} चा फरक आहे!
                      </h4>
                      <p className="text-[11px] text-amber-900">
                        अर्धवट किंवा चुकीचा डेटा सेव्ह होऊ नये म्हणून सेव्ह बटन तात्पुरते लॉक केले आहे.
                        {(monthlyImportPreview.openingDateSkippedCount || 0) > 0 && (
                          <span> (यात खाते उघडण्याच्या तारखेपूर्वीच्या <strong>{monthlyImportPreview.openingDateSkippedCount}</strong> नोंदींचे <strong>₹{(monthlyImportPreview.openingDateSkippedAmount || 0).toLocaleString('en-IN')}</strong> वगळले आहेत.)</span>
                        )}
                      </p>
                      <label className="inline-flex items-center gap-2 mt-1 cursor-pointer bg-white px-2.5 py-1 rounded border border-amber-400 font-bold text-[11px] text-amber-950">
                        <input
                          type="checkbox"
                          checked={acknowledgeTotalMismatch}
                          onChange={(e) => setAcknowledgeTotalMismatch(e.target.checked)}
                          className="w-3.5 h-3.5 accent-amber-700"
                        />
                        <span>मी वरील तफावतीचे कारण तपासले आहे आणि ही रक्कम सेव्ह करण्यास संमती देतो.</span>
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {/* Opening Date Skipped Entries Breakdown */}
              {(monthlyImportPreview.openingDateSkippedCount || 0) > 0 && (
                <div className="bg-orange-50/90 border border-orange-300 rounded p-2.5 text-xs text-orange-950 space-y-1 shadow-2xs">
                  <div className="font-bold flex items-center gap-1.5">
                    <ExclamationTriangleIcon className="w-4 h-4 text-orange-600 shrink-0" />
                    <span>
                      खाते उघडण्याच्या तारखेपूर्वीच्या (Opening Date) {monthlyImportPreview.openingDateSkippedCount} नोंदी (एकूण ₹{(monthlyImportPreview.openingDateSkippedAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}) वगळल्या:
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(monthlyImportPreview.openingDateSkippedSamples || []).slice(0, 6).map((s, idx) => (
                      <span key={idx} className="bg-white border border-orange-200 px-1.5 py-0.5 rounded text-[10px] font-mono text-orange-900">
                        खाते {s.accountNo} ({s.customerName}): दि. {s.dateStr} ₹{s.amount} [उघडले: {s.openingDate}]
                      </span>
                    ))}
                    {(monthlyImportPreview.openingDateSkippedCount || 0) > 6 && (
                      <span className="text-[10px] font-bold text-orange-800 self-center">
                        आणि इतर {(monthlyImportPreview.openingDateSkippedCount || 0) - 6} नोंदी...
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Scheme-Wise Collection Breakup */}
              {monthlyImportPreview.schemeSummary && monthlyImportPreview.schemeSummary.length > 0 && (
                <div className="bg-orange-50/80 border border-amber-200 rounded p-2.5 flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold text-[#4A1410]">📊 योजनेनिहाय संकलन गोषवारा:</span>
                  {monthlyImportPreview.schemeSummary.map(ss => (
                    <span
                      key={`ms-${ss.schemeId}`}
                      className="px-2.5 py-0.5 rounded bg-white border border-amber-300 text-[#5A1A14] font-semibold shadow-2xs flex items-center gap-1.5"
                    >
                      <span>{ss.schemeName}</span>
                      <span className="text-[10px] text-gray-500">({ss.accountsCount} खाती)</span>
                      <span className="font-mono font-bold text-emerald-700">₹{ss.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                    </span>
                  ))}
                </div>
              )}

              {/* Future Dates Warning Banner if collections beyond business date */}
              {monthlyImportPreview.hasFutureDates && (
                <div className="bg-red-50 p-3 rounded border-2 border-red-500 text-xs text-red-900 flex items-start gap-2 shadow-2xs">
                  <ExclamationTriangleIcon className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-extrabold text-red-700 block text-sm">
                      🚫 भविष्यकालीन व्यवहार बंदी (Future Transactions Detected):
                    </span>
                    या एक्सेल पत्रकामध्ये चालू कामकाजाच्या तारखेपुढील ({monthlyImportPreview.minFutureDate} ते {monthlyImportPreview.maxFutureDate}) एकूण <strong>{monthlyImportPreview.futureDatesCount}</strong> भविष्यकालीन नोंदी आढळल्या आहेत. चालू कामकाजाच्या तारखेपुढील (चालू तारीख: {activeBusinessDate || collectionDate}) कलेक्शन सिस्टीममध्ये जमा करता येत नाही. अर्धवट किंवा अवैध डेटा जमा होऊ नये म्हणून आयात रोखण्यात आली आहे.
                  </div>
                </div>
              )}

              {/* Skipped / Invalid Rows Notification if any */}
              {monthlyImportPreview.skippedRows.length > 0 && (
                <div className="bg-red-50 p-2.5 rounded border border-red-300 text-xs text-red-900 flex items-start gap-2 shadow-2xs">
                  <ExclamationTriangleIcon className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">⚠️ {monthlyImportPreview.skippedRows.length} खाती अवैध आढळली (टेबलमध्ये खाली लाल रंगात मार्किंग केली आहेत): </span>
                    {monthlyImportPreview.skippedRows.slice(0, 4).map((sr, idx) => (
                      <span key={idx} className="mr-2 inline-block bg-white px-1.5 py-0.5 rounded border border-red-200 text-[10px] text-red-800 font-mono mt-1">
                        [{sr.rawAccount || sr.rawName}: {sr.reason}]
                      </span>
                    ))}
                    {monthlyImportPreview.skippedRows.length > 4 && (
                      <span className="font-bold ml-1">आणि इतर {monthlyImportPreview.skippedRows.length - 4}...</span>
                    )}
                  </div>
                </div>
              )}

              {/* Duplicate Import Warning Banner with Safe Batch Delete & Missing Days Supplement Actions */}
              {existingMonthlyWarning && (
                <div className={`border-2 rounded p-3 flex flex-col gap-2.5 shadow-xs ${
                  monthlyImportMode === 'MISSING_DAYS_ONLY'
                    ? 'bg-blue-50 border-blue-500 text-blue-950'
                    : 'bg-red-50 border-red-500 text-red-900'
                }`}>
                  <div className="flex items-start gap-3">
                    <ExclamationTriangleIcon className={`w-6 h-6 shrink-0 mt-0.5 ${
                      monthlyImportMode === 'MISSING_DAYS_ONLY' ? 'text-blue-600' : 'text-red-600'
                    }`} />
                    <div className="space-y-1 flex-1">
                      <h4 className="font-extrabold text-xs flex flex-wrap items-center gap-2">
                        <span>
                          {monthlyImportMode === 'MISSING_DAYS_ONLY'
                            ? '➕ फक्त राहिलेले दिवस जोडा मोड सुरू (Missing Days Supplement Mode Active)'
                            : '⚠️ आधीच जमा झालेले कलेक्शन आढळले (Duplicate Collection Blocked)'}
                        </span>
                        {existingMonthlyWarning.minDate && existingMonthlyWarning.maxDate && (
                          <span className="px-2 py-0.5 rounded bg-white/90 border border-current/25 font-mono text-[10px]">
                            जमा कालावधी: {existingMonthlyWarning.minDate} ते {existingMonthlyWarning.maxDate} ({existingMonthlyWarning.distinctDays || 0} दिवस)
                          </span>
                        )}
                      </h4>
                      <p className="text-[11px]">
                        या एजंटच्या खात्यांवर <strong>{existingMonthlyWarning.monthYear}</strong> महिन्यामध्ये आधीच <strong>{existingMonthlyWarning.count}</strong> दैनंदिन नोंदी (<strong>{existingMonthlyWarning.accountsCount}</strong> खाती, एकूण रक्कम <strong>₹{existingMonthlyWarning.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>) जमा आहेत
                        {' · '}व्हाउचर/रेमिटन्स झालेल्या: <strong>{existingMonthlyWarning.voucheredCount || 0}</strong>
                        {' · '}प्रलंबित (Unremitted): <strong>{existingMonthlyWarning.unremittedCount || 0}</strong>.
                      </p>
                      {monthlyImportMode === 'MISSING_DAYS_ONLY' ? (
                        <p className="text-[11px] font-bold text-blue-900">
                          ✅ आधी जमा झालेल्या <strong>{supplementStats.existingOverlapCount}</strong> नोंदींना अजिबात धक्का न लावता, फक्त नवीन/राहिलेल्या <strong>{supplementStats.newDatesCount}</strong> दिवसांमधील <strong>{supplementStats.newEntriesCount}</strong> नोंदी (<strong>₹{supplementStats.newTotalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>) जोडल्या जातील!
                        </p>
                      ) : (
                        <p className="text-[11px] font-extrabold text-red-900">
                          {existingMonthlyWarning.canBatchDelete
                            ? '💡 या बॅचचे अद्याप व्हाउचर तयार झालेले नाही — चुकीचा/अर्धवट डेटा खालील बटनाने सुरक्षितपणे डिलीट करून पूर्ण पत्रक पुन्हा सेव्ह करता येईल.'
                            : (existingMonthlyWarning.deleteBlockReason || '⛔ खातेदारांच्या खात्यांवर दुबार (Duplicate) रक्कम जमा होऊ नये म्हणून हे मासिक पत्रक पुन्हा सेव्ह करण्यास मनाई आहे.')}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Direct Action Buttons inside Banner */}
                  <div className="flex flex-wrap items-center gap-2 pl-9">
                    {existingMonthlyWarning.canBatchDelete && canDeleteMonthlyBatch && (
                      <button
                        type="button"
                        onClick={() => {
                          const ag = agents.find(a => getAgentId(a) === Number(selectedMonthlyAgentId));
                          const sch = schemes.find(s => s.pigmySchemeID === Number(selectedMonthlySchemeId));
                          setBatchDeleteReason('');
                          setBatchDeleteConfirmed(false);
                          setBatchDeleteTarget({
                            agentId: Number(selectedMonthlyAgentId),
                            agentName: ag?.agentName || `Agent #${selectedMonthlyAgentId}`,
                            schemeId: selectedMonthlySchemeId ? Number(selectedMonthlySchemeId) : null,
                            schemeName: sch?.schemeName || (existingMonthlyWarning.schemeNames?.join(', ') || 'सर्व योजना'),
                            monthYear: existingMonthlyWarning.monthKey || selectedMonth,
                            monthLabel: existingMonthlyWarning.monthYear,
                            collectionSource: 'IMPORT',
                            entriesCount: existingMonthlyWarning.count,
                            accountsCount: existingMonthlyWarning.accountsCount,
                            minDate: existingMonthlyWarning.minDate,
                            maxDate: existingMonthlyWarning.maxDate,
                            totalAmount: existingMonthlyWarning.totalAmount
                          });
                        }}
                        className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-sm text-xs flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors"
                      >
                        <TrashIcon className="w-4 h-4" />
                        <span>🗑️ हा चुकीचा बॅच डिलीट करा (Batch Delete)</span>
                      </button>
                    )}

                    {supplementStats.newEntriesCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setMonthlyImportMode(prev => prev === 'MISSING_DAYS_ONLY' ? 'FULL' : 'MISSING_DAYS_ONLY')}
                        className={`px-3 py-1.5 font-bold rounded-sm text-xs flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors ${
                          monthlyImportMode === 'MISSING_DAYS_ONLY'
                            ? 'bg-white text-blue-800 border border-blue-400 hover:bg-blue-100'
                            : 'bg-blue-600 hover:bg-blue-700 text-white'
                        }`}
                      >
                        <span>
                          {monthlyImportMode === 'MISSING_DAYS_ONLY'
                            ? '↩️ सामान्य मोडवर परत जा'
                            : `➕ फक्त राहिलेले दिवस जोडा (${supplementStats.newEntriesCount} नवीन नोंदी · ₹${supplementStats.newTotalAmount.toLocaleString('en-IN')})`}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Matrix Table Preview */}
              <div className="bg-white rounded border border-gray-300 shadow-2xs overflow-hidden">
                <div className="p-2 bg-gray-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-xs text-gray-800">
                      आयात पूर्वदृश्य (Import Preview - {monthlyImportPreview.fileName})
                    </span>
                    <span className="text-[11px] text-gray-500">
                      ({monthlyImportPreview.rows.length} पैकी {
                        monthlyImportPreview.rows.filter(r => {
                          if (previewFilter === 'valid') return r.isValid && r.pigmyAccountId > 0;
                          if (previewFilter === 'invalid') return !r.isValid || r.pigmyAccountId <= 0;
                          return true;
                        }).length
                      } खाती दाखवत आहे)
                    </span>
                  </div>

                  {/* Filter tabs: All / Valid / Invalid */}
                  <div className="flex items-center gap-1 bg-gray-100 p-0.5 rounded border border-gray-200 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setPreviewFilter('all')}
                      className={`px-2 py-0.5 rounded font-bold transition-all cursor-pointer ${
                        previewFilter === 'all' ? 'bg-white text-gray-900 shadow-2xs' : 'text-gray-600 hover:text-gray-900'
                      }`}
                    >
                      सर्व खाती ({monthlyImportPreview.rows.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewFilter('valid')}
                      className={`px-2 py-0.5 rounded font-bold transition-all cursor-pointer ${
                        previewFilter === 'valid' ? 'bg-emerald-600 text-white shadow-2xs' : 'text-emerald-700 hover:text-emerald-900'
                      }`}
                    >
                      ✓ वैध ({monthlyImportPreview.rows.filter(r => r.isValid && r.pigmyAccountId > 0).length})
                    </button>
                    {monthlyImportPreview.rows.some(r => !r.isValid || r.pigmyAccountId <= 0) && (
                      <button
                        type="button"
                        onClick={() => setPreviewFilter('invalid')}
                        className={`px-2 py-0.5 rounded font-bold transition-all cursor-pointer flex items-center gap-1 ${
                          previewFilter === 'invalid' ? 'bg-red-600 text-white shadow-2xs' : 'text-red-700 bg-red-50 hover:bg-red-100'
                        }`}
                      >
                        <span>❌ अवैध खाती</span>
                        <span className="px-1 bg-white text-red-700 rounded-full text-[10px]">
                          {monthlyImportPreview.rows.filter(r => !r.isValid || r.pigmyAccountId <= 0).length}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto max-h-96">
                  <table className="w-full text-left border-collapse text-[11px] leading-tight">
                    <thead className="bg-[#5A1A14] text-amber-50 sticky top-0 border-b border-amber-400/30 z-10">
                      <tr>
                        <th className="p-1.5 font-bold border-r border-amber-400/25 w-8 text-center whitespace-nowrap">अ.क्र.</th>
                        <th className="p-1.5 font-bold border-r border-amber-400/25 min-w-[140px] whitespace-nowrap">खाते क्र. (A/C No)</th>
                        <th className="p-1.5 font-bold border-r border-amber-400/25 min-w-[150px] whitespace-nowrap">खातेदाराचे नाव</th>
                        {monthlyImportPreview.columns.map((col, idx) => (
                          <th key={idx} className="p-1 font-bold border-r border-amber-400/25 text-center min-w-[50px] whitespace-nowrap bg-[#5A1A14]">
                            {col}
                          </th>
                        ))}
                        <th className="p-1.5 font-bold text-right min-w-[100px] bg-amber-50 text-[#5A1A14] border-l border-amber-400/25 whitespace-nowrap">
                          एकूण जमा (Total)
                        </th>
                        <th className="p-1.5 font-bold text-center w-24 whitespace-nowrap bg-[#5A1A14] border-l border-amber-400/25">स्थिती (Status)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100">
                      {monthlyImportPreview.rows
                        .filter(r => {
                          if (previewFilter === 'valid') return r.isValid && r.pigmyAccountId > 0;
                          if (previewFilter === 'invalid') return !r.isValid || r.pigmyAccountId <= 0;
                          return true;
                        })
                        .map((row, idx) => {
                          const isInvalid = !row.isValid || row.pigmyAccountId <= 0 || Boolean(row.isInvalidAccount);
                          return (
                            <tr key={idx} className={`transition-colors ${
                              isInvalid 
                                ? 'bg-red-50/70 hover:bg-red-100/70 border-l-4 border-l-red-600' 
                                : 'hover:bg-amber-50/40'
                            }`}>
                              <td className="p-1.5 text-center text-gray-500 border-r border-gray-200 align-middle">{idx + 1}</td>
                              <td className="p-1.5 font-mono font-bold border-r border-gray-200 whitespace-nowrap align-middle">
                                <span className={isInvalid ? "text-red-700 font-extrabold" : "text-gray-900"}>
                                  {row.pigmyAccountId > 0 ? format14DigitDisplay(row.accountNo) : (row.accountNo || 'अवैध खाते')}
                                </span>
                                {row.schemeName && (
                                  <div className={`text-[10px] font-bold mt-0.5 ${isInvalid ? 'text-red-600' : 'text-[#9A3412]'}`}>
                                    {row.schemeName}
                                  </div>
                                )}
                                {row.legacyAccountNumber && (
                                  <div className={`text-[10px] font-bold ${isInvalid ? 'text-red-600' : 'text-amber-700'}`}>
                                    जुना: {row.legacyAccountNumber}
                                  </div>
                                )}
                              </td>
                              <td className="p-1.5 border-r border-gray-200 whitespace-nowrap align-middle">
                                <div className={isInvalid ? "font-bold text-red-900" : "text-gray-800"}>
                                  {row.customerName}
                                </div>
                                {row.warning && (
                                  <div className={`text-[10px] font-semibold mt-0.5 ${isInvalid ? 'text-red-700 font-bold' : 'text-amber-600'}`}>
                                    ⚠️ {row.warning}
                                  </div>
                                )}
                              </td>
                              {monthlyImportPreview.columns.map((col, cIdx) => {
                                const dayNum = parseInt(col.split('/')[0], 10) || parseInt(col, 10);
                                const [y, m] = selectedMonth.split('-');
                                const targetDateStr = `${y}-${m}-${String(dayNum).padStart(2, '0')}`;
                                const amt = row.dailyAmounts[targetDateStr] || 0;
                                const isAlreadySavedInSupplement =
                                  monthlyImportMode === 'MISSING_DAYS_ONLY' &&
                                  Boolean(existingMonthlyWarning?.existingAccountDates?.includes(`${row.pigmyAccountId}|${targetDateStr}`));
                                return (
                                  <td
                                    key={cIdx}
                                    title={isAlreadySavedInSupplement ? 'आधीच सिस्टीममध्ये जमा आहे — वगळले जाईल' : undefined}
                                    className={`p-1 text-center font-mono border-r border-gray-200 whitespace-nowrap ${
                                      isInvalid
                                        ? (amt > 0 ? 'bg-red-100 text-red-800 font-bold line-through' : 'text-red-200')
                                        : isAlreadySavedInSupplement && amt > 0
                                        ? 'bg-slate-100 text-slate-400 line-through'
                                        : (amt > 0
                                          ? (monthlyImportMode === 'MISSING_DAYS_ONLY'
                                              ? 'bg-blue-100 text-blue-900 font-extrabold'
                                              : 'bg-emerald-50 text-emerald-800 font-bold')
                                          : 'text-gray-300')
                                    }`}
                                  >
                                    {amt > 0 ? amt : '-'}
                                  </td>
                                );
                              })}
                              <td className={`p-1.5 text-right font-mono font-black border-l border-gray-200 whitespace-nowrap ${
                                isInvalid ? 'text-red-700 bg-red-100/50 line-through' : 'text-primary bg-amber-50/50'
                              }`}>
                                ₹ {row.rowTotal.toLocaleString('en-IN')}
                              </td>
                              <td className="p-1.5 text-center border-l border-gray-200 whitespace-nowrap align-middle">
                                {isInvalid ? (
                                  <span className="px-2 py-0.5 bg-red-100 text-red-800 text-[10px] font-black rounded-sm border border-red-300 shadow-2xs">
                                    ❌ अवैध खाते
                                  </span>
                                ) : row.rowTotal > 0 ? (
                                  <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded-sm">
                                    वैध
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.5 bg-gray-100 text-gray-600 text-[10px] rounded-sm">
                                    निरंक
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                    <tfoot className="bg-slate-100 border-t-2 border-slate-300 text-[11px] font-bold text-gray-900">
                      <tr>
                        <td colSpan={3} className="p-2 text-right text-gray-900 font-extrabold uppercase tracking-wider border-r border-gray-300 bg-slate-200/80">
                          दैनिक उभी बेरीज (Daily Total ₹):
                        </td>
                        {monthlyImportPreview.columns.map((col, cIdx) => {
                          const dayNum = parseInt(col.split('/')[0]) || parseInt(col);
                          const [y, m] = selectedMonth.split('-');
                          const targetDateStr = `${y}-${m}-${String(dayNum).padStart(2, '0')}`;
                          const dayVerticalSum = monthlyImportPreview.rows
                            .filter(r => r.isValid && r.pigmyAccountId > 0)
                            .reduce((sum, r) => sum + (r.dailyAmounts[targetDateStr] || 0), 0);

                          return (
                            <td key={cIdx} className={`p-1.5 text-center font-mono border-r border-gray-300 whitespace-nowrap ${
                              dayVerticalSum > 0 ? 'bg-emerald-100/70 text-emerald-900 font-black' : 'text-gray-400 font-normal'
                            }`}>
                              {dayVerticalSum > 0 ? dayVerticalSum.toLocaleString('en-IN') : '-'}
                            </td>
                          );
                        })}
                        <td className="p-1.5 text-right font-mono font-black text-emerald-900 bg-emerald-200/80 border-l border-gray-300 whitespace-nowrap">
                          ₹ {monthlyImportPreview.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="p-1.5 text-center border-l border-gray-300 whitespace-nowrap bg-slate-200/80 text-[10px] text-gray-700">
                          एकूण
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Consolidated Daily Voucher Information Banner */}
                {(() => {
                  const distinctDates = new Set<string>();
                  let totalEntries = 0;
                  let totalAmt = 0;

                  monthlyImportPreview.rows.forEach(r => {
                    if (r.isValid && r.pigmyAccountId > 0) {
                      Object.entries(r.dailyAmounts).forEach(([dStr, amt]) => {
                        if (amt > 0) {
                          distinctDates.add(dStr);
                          totalEntries++;
                          totalAmt += amt;
                        }
                      });
                    }
                  });

                  return (
                    <div className="mx-3 my-2 p-2.5 bg-amber-50/90 border border-amber-200 rounded-sm text-[11px] text-[#5A1A14] flex flex-wrap items-center justify-between gap-2 shadow-2xs">
                      <div className="flex items-center gap-1.5">
                        <span className="text-base">📑</span>
                        <span>
                          <strong>खाते जमा नोंद:</strong> एकूण {totalEntries} दैनंदिन नोंदी ({distinctDates.size} दिवस) सभासदांच्या पिग्मी खात्यांवर थेट जमा होतील.
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-emerald-800 font-bold">
                        <span>🏦</span>
                        <span>
                          <strong>कॅश भरणा व व्हाउचर:</strong> एजंटने शाखेत रक्कम आणून भरल्यावर (<strong>एजंट डे बुक</strong> मधून) त्या दिवसाचे १ एकत्रित व्हाउचर तयार होईल व पासिंगला जाईल.
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {/* Footer Save Action Bar */}
                {(() => {
                  const isSupplementActive = monthlyImportMode === 'MISSING_DAYS_ONLY' && Boolean(existingMonthlyWarning);
                  const blockedByDuplicate = Boolean(existingMonthlyWarning) && !isSupplementActive;
                  const blockedByMismatch = !isSupplementActive && (monthlyImportPreview.totalMismatchDiff || 0) > 0.01 && !acknowledgeTotalMismatch;
                  const blockedByFuture = Boolean(monthlyImportPreview.hasFutureDates);
                  const effectiveEntries = isSupplementActive ? supplementStats.newEntriesCount : monthlyImportPreview.totalDepositEntries;
                  const effectiveAmount = isSupplementActive ? supplementStats.newTotalAmount : monthlyImportPreview.totalAmount;
                  const isDisabled = monthlySaving || effectiveAmount <= 0 || blockedByDuplicate || blockedByMismatch || blockedByFuture;

                  return (
                    <div className="p-3 bg-gray-50 border-t border-gray-300 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setMonthlyImportPreview(null);
                            setExistingMonthlyWarning(null);
                            setMonthlyImportMode('FULL');
                            setAcknowledgeTotalMismatch(false);
                          }}
                          className="px-3 py-1 bg-white hover:bg-gray-100 text-gray-700 font-bold rounded-sm border border-gray-300 text-xs cursor-pointer"
                        >
                          रद्द करा (Cancel)
                        </button>
                        <span className="text-xs text-gray-600">
                          {isSupplementActive ? (
                            <>
                              फक्त नवीन <strong className="text-blue-900">{effectiveEntries}</strong> नोंदी ({supplementStats.newDatesCount} दिवस) जोडल्या जातील ({supplementStats.existingOverlapCount} आधीच्या वगळून).
                            </>
                          ) : (
                            <>
                              एकूण <strong className="text-gray-900">{effectiveEntries}</strong> नोंदी खात्यांवर जमा केल्या जातील.
                            </>
                          )}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={handleSaveMonthlyImport}
                        disabled={isDisabled}
                        className={`px-4 py-1.5 font-bold rounded-sm shadow-sm flex items-center gap-2 text-xs transition-all ${
                          blockedByDuplicate || blockedByFuture || blockedByMismatch
                            ? 'bg-red-100 text-red-700 border border-red-300 cursor-not-allowed'
                            : isSupplementActive
                            ? 'bg-blue-600 hover:bg-blue-700 text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed'
                            : 'bg-primary hover:bg-[#7C2418] text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed'
                        }`}
                      >
                        {monthlySaving ? (
                          <ArrowPathIcon className="w-4 h-4 animate-spin text-white" />
                        ) : blockedByDuplicate || blockedByFuture || blockedByMismatch ? (
                          <ExclamationTriangleIcon className="w-4 h-4 text-red-600" />
                        ) : (
                          <CheckCircleIcon className="w-4 h-4 text-emerald-300" />
                        )}
                        <span>
                          {blockedByDuplicate
                            ? '🚫 दुबार नोंद बंदी: वरील बॅनरमधून बॅच डिलीट करा किंवा राहिलेले दिवस जोडा'
                            : blockedByFuture
                            ? `🚫 भविष्यकालीन तारीख बंदी: चालू तारखेपुढील (${monthlyImportPreview.futureDatesCount}) नोंदी जमा करता येणार नाहीत`
                            : blockedByMismatch
                            ? '⚠️ Total तफावत तपासणी बाकी: वरील चेकबॉक्स टिक करा'
                            : isSupplementActive
                            ? `➕ फक्त राहिलेले दिवस जमा करा (${effectiveEntries} नोंदी · ₹${effectiveAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })})`
                            : `सर्व मासिक कलेक्शन खात्यांवर जमा करा (₹${effectiveAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })})`
                          }
                        </span>
                      </button>
                    </div>
                  );
                })()}
              </div>
            </div>
          )}

          {/* IMPORTED MONTHLY BATCHES MANAGEMENT CARD (Safe Batch Delete & Health Monitor) */}
          <div className="bg-white rounded border border-gray-300 shadow-2xs overflow-hidden">
            <div className="p-2.5 bg-slate-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarDaysIcon className="w-4 h-4 text-[#9A3412]" />
                <h4 className="font-extrabold text-xs text-gray-900">
                  आयात केलेले मासिक बॅचेस (Imported Monthly Batches & Safe Rollback)
                </h4>
                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-[#7C2418] text-[10px] font-bold">
                  {monthlyBatches.length} बॅचेस
                </span>
              </div>
              <button
                type="button"
                onClick={() => fetchMonthlyBatches()}
                disabled={loadingMonthlyBatches}
                className="px-2.5 py-1 bg-white hover:bg-gray-100 text-gray-700 border border-gray-300 rounded-sm text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <ArrowPathIcon className={`w-3.5 h-3.5 ${loadingMonthlyBatches ? 'animate-spin' : ''}`} />
                <span>रिफ्रेश</span>
              </button>
            </div>

            {loadingMonthlyBatches ? (
              <div className="p-4 text-center text-xs text-gray-500">मासिक बॅचेस लोड होत आहेत...</div>
            ) : monthlyBatches.length === 0 ? (
              <div className="p-4 text-center text-xs text-gray-500">
                निवडलेल्या एजंट / योजनेसाठी अद्याप कोणताही मासिक बॅच आढळला नाही.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead className="bg-slate-100 text-gray-700 border-b border-gray-200">
                    <tr>
                      <th className="p-2 font-bold">महिना</th>
                      <th className="p-2 font-bold">एजंट / योजना</th>
                      <th className="p-2 font-bold">स्रोत</th>
                      <th className="p-2 font-bold">कालावधी (दिवस)</th>
                      <th className="p-2 font-bold text-right">नोंदी / खाती</th>
                      <th className="p-2 font-bold text-right">एकूण रक्कम (₹)</th>
                      <th className="p-2 font-bold text-center">व्हाउचर स्थिती</th>
                      <th className="p-2 font-bold text-center">कृती (Action)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {monthlyBatches.map((b, idx) => (
                      <tr key={`${b.agentId}-${b.schemeId}-${b.monthYear}-${b.collectionSource}-${idx}`} className="hover:bg-amber-50/40">
                        <td className="p-2 font-mono font-extrabold text-gray-900 whitespace-nowrap">
                          {b.monthLabel}
                        </td>
                        <td className="p-2">
                          <div className="font-bold text-gray-900">{b.agentName}</div>
                          <div className="text-[10px] text-[#9A3412] font-semibold">{b.schemeName}</div>
                        </td>
                        <td className="p-2 whitespace-nowrap">
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-300 font-mono text-[10px] font-bold text-slate-700">
                            {b.collectionSource}
                          </span>
                        </td>
                        <td className="p-2 whitespace-nowrap">
                          <div className="font-mono text-gray-800">{b.minDate} ते {b.maxDate}</div>
                          <div className="flex items-center gap-1 mt-0.5">
                            <span className="text-[10px] text-gray-500">{b.distinctDays} दिवस</span>
                            {b.missingStartDays && (
                              <span className="px-1.5 py-0.2 rounded bg-red-100 border border-red-300 text-red-800 text-[10px] font-extrabold">
                                ⚠️ 01–12 गहाळ
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-2 text-right font-mono whitespace-nowrap">
                          <div className="font-bold text-gray-900">{b.entriesCount} नोंदी</div>
                          <div className="text-[10px] text-gray-500">{b.accountsCount} खाती</div>
                        </td>
                        <td className="p-2 text-right font-mono font-black text-emerald-800 whitespace-nowrap">
                          ₹ {b.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="p-2 text-center whitespace-nowrap">
                          {b.voucheredCount === 0 && b.remittedCount === 0 ? (
                            <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-300 text-emerald-800 text-[10px] font-bold">
                              ० व्हाउचर · डिलीट सुरक्षित
                            </span>
                          ) : (
                            <span
                              title={b.deleteBlockReason || undefined}
                              className="px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold"
                            >
                              🔒 {Math.max(b.voucheredCount, b.remittedCount)}/{b.entriesCount} व्हाउचर जमा
                            </span>
                          )}
                        </td>
                        <td className="p-2 text-center whitespace-nowrap">
                          {b.canBatchDelete && canDeleteMonthlyBatch ? (
                            <button
                              type="button"
                              onClick={() => {
                                setBatchDeleteReason('');
                                setBatchDeleteConfirmed(false);
                                setBatchDeleteTarget({
                                  agentId: b.agentId,
                                  agentName: b.agentName,
                                  schemeId: b.schemeId,
                                  schemeName: b.schemeName,
                                  monthYear: b.monthYear,
                                  monthLabel: b.monthLabel,
                                  collectionSource: b.collectionSource,
                                  entriesCount: b.entriesCount,
                                  accountsCount: b.accountsCount,
                                  minDate: b.minDate,
                                  maxDate: b.maxDate,
                                  totalAmount: b.totalAmount
                                });
                              }}
                              className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white font-bold rounded-sm text-[10px] inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                            >
                              <TrashIcon className="w-3.5 h-3.5" />
                              <span>बॅच डिलीट</span>
                            </button>
                          ) : (
                            <span
                              title={b.deleteBlockReason || 'फक्त Admin / Manager यांना परवानगी आहे'}
                              className="text-[10px] text-gray-500 font-semibold"
                            >
                              {b.canBatchDelete ? 'फक्त Admin/Manager' : 'लॉक (Supplement वापरा)'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* SAFE BATCH DELETE CONFIRMATION MODAL */}
          {batchDeleteTarget && (
            <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
              <div className="bg-white rounded-md shadow-xl border-2 border-red-500 max-w-lg w-full overflow-hidden">
                <div className="bg-red-600 text-white px-4 py-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-2 font-extrabold text-sm">
                    <TrashIcon className="w-5 h-5" />
                    <span>सुरक्षित मासिक बॅच डिलीट (Safe Batch Rollback)</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => !batchDeleting && setBatchDeleteTarget(null)}
                    className="text-white/90 hover:text-white cursor-pointer"
                  >
                    <XMarkIcon className="w-5 h-5" />
                  </button>
                </div>

                <div className="p-4 space-y-3 text-xs text-gray-800">
                  <div className="bg-red-50 border border-red-200 rounded p-3 space-y-1.5">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className="text-[10px] text-gray-500 block">पिग्मी एजंट</span>
                        <span className="font-bold text-gray-900">{batchDeleteTarget.agentName}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-gray-500 block">महिना व योजना</span>
                        <span className="font-bold text-gray-900">{batchDeleteTarget.monthLabel} · {batchDeleteTarget.schemeName || 'सर्व योजना'}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-gray-500 block">कालावधी व नोंदी</span>
                        <span className="font-mono font-bold text-red-800">
                          {batchDeleteTarget.minDate || '-'} ते {batchDeleteTarget.maxDate || '-'} ({batchDeleteTarget.entriesCount} नोंदी / {batchDeleteTarget.accountsCount} खाती)
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-gray-500 block">रिव्हर्स होणारी एकूण रक्कम</span>
                        <span className="font-mono font-black text-base text-red-700">
                          ₹ {batchDeleteTarget.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-emerald-50 border border-emerald-200 rounded p-2 text-[11px] text-emerald-900">
                    ✅ <strong>सुरक्षा हमी:</strong> या बॅचमधील सर्व कलेक्शन्स व संबंधित पासबुक व्यवहार अचूकपणे काढले जातील, प्रत्येक पिग्मी खात्याची शिल्लक पुन्हा मोजली जाईल (०% ड्रिफ्ट), आणि संपूर्ण नोंद <strong>Audit Log</strong> मध्ये जतन होईल.
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-700 mb-1">
                      डिलीट करण्याचे कारण (Reason) * <span className="text-gray-400 font-normal">(किमान ५ अक्षरे)</span>
                    </label>
                    <textarea
                      rows={2}
                      value={batchDeleteReason}
                      onChange={(e) => setBatchDeleteReason(e.target.value)}
                      placeholder="उदा. Excel मध्ये ०१ ते १२ तारखा सुटल्या होत्या, संपूर्ण महिना पुन्हा बरोबर आयात करायचा आहे."
                      className="w-full border border-gray-300 rounded-sm p-2 text-xs focus:outline-none focus:ring-1 focus:ring-red-500"
                    />
                  </div>

                  <label className="flex items-start gap-2 cursor-pointer bg-gray-50 p-2 rounded border border-gray-200">
                    <input
                      type="checkbox"
                      checked={batchDeleteConfirmed}
                      onChange={(e) => setBatchDeleteConfirmed(e.target.checked)}
                      className="mt-0.5 w-3.5 h-3.5 accent-red-600"
                    />
                    <span className="text-[11px] font-bold text-gray-800">
                      मी वरील तपशील तपासला आहे व <strong>{batchDeleteTarget.entriesCount} नोंदी (₹{batchDeleteTarget.totalAmount.toLocaleString('en-IN')})</strong> कायमच्या डिलीट करण्यास संमती देतो.
                    </span>
                  </label>
                </div>

                <div className="bg-gray-50 px-4 py-2.5 border-t border-gray-200 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={batchDeleting}
                    onClick={() => setBatchDeleteTarget(null)}
                    className="px-3 py-1.5 bg-white hover:bg-gray-100 text-gray-700 border border-gray-300 rounded-sm font-bold text-xs cursor-pointer"
                  >
                    रद्द करा
                  </button>
                  <button
                    type="button"
                    disabled={batchDeleting || !batchDeleteConfirmed || batchDeleteReason.trim().length < 5}
                    onClick={handleConfirmBatchDelete}
                    className="px-4 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-sm text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    {batchDeleting ? (
                      <ArrowPathIcon className="w-4 h-4 animate-spin" />
                    ) : (
                      <TrashIcon className="w-4 h-4" />
                    )}
                    <span>{batchDeleting ? 'डिलीट होत आहे...' : '🗑️ बॅच कायमचा डिलीट करा'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

        </div>
      )}

      {/* TAB 3: SINGLE MANUAL ENTRY */}
      {activeTab === 'manual' && (
        <div className="bg-gray-50/80 p-3 rounded border border-gray-200 space-y-3">
          {noPigmyFoundAlert && (
            <div className="p-2.5 bg-amber-50 border border-amber-300 text-amber-900 rounded-sm flex items-center justify-between text-xs animate-in fade-in">
              <div className="flex items-center gap-2">
                <ExclamationTriangleIcon className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="font-medium">{noPigmyFoundAlert}</span>
              </div>
              <button type="button" onClick={() => setNoPigmyFoundAlert(null)} className="font-bold text-amber-700 hover:text-black cursor-pointer">✕</button>
            </div>
          )}

          <div className="text-[11px] font-bold text-gray-700 uppercase tracking-wider pb-1 border-b border-gray-200 flex items-center gap-1.5">
            <PlusIcon className="w-4 h-4 text-primary" />
            <span>एकल खाते मॅन्युअल नोंदणी (Single Account Manual Collection)</span>
          </div>
          
          <form onSubmit={handleSingleManualSubmit} className="max-w-3xl space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              
              <div className="space-y-0.5 md:col-span-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-medium text-gray-600">पिग्मी खाते निवडा (Select Account) *</label>
                  {customerMatchingPigmys.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        const first = customerMatchingPigmys[0];
                        setMultiPigmyCustomerInfo({
                          name: getCustomerFullName(first.customer) || 'खातेदार',
                          cifNo: first.customer?.cifNo || '-',
                          customerId: first.customerID
                        });
                        setShowMultiPigmyModal(true);
                      }}
                      className="text-[10px] text-[#9A3412] hover:text-[#5A1A14] font-bold flex items-center gap-1 cursor-pointer bg-amber-50 hover:bg-amber-100 px-2 py-0.5 rounded border border-amber-200 transition-colors"
                    >
                      <CreditCardIcon className="w-3 h-3 text-[#B44814]" />
                      <span>खातेदाराची {customerMatchingPigmys.length} पिग्मी खाती उपलब्ध (खाते निवडा ⚡)</span>
                    </button>
                  )}
                </div>
                <select 
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white font-bold focus:outline-none focus:ring-1 focus:ring-[#B44814]"
                  value={manualForm.pigmyAccountId}
                  onChange={(e) => setManualForm({...manualForm, pigmyAccountId: e.target.value})}
                  required
                >
                  <option value="">-- पिग्मी खाते क्र. किंवा नाव शोधा --</option>
                  {accounts.filter(a => a.status === 'Active').map(acc => (
                    <option key={acc.pigmyAccountID} value={acc.pigmyAccountID}>
                      {acc.accountNo} - {getCustomerFullName(acc.customer)} (एजंट: {acc.agent?.agentName || acc.pigmyAgent?.agentName || '-'})
                    </option>
                  ))}
                </select>
              </div>

              {selectedSingleAccount && (
                <div className="md:col-span-2 bg-amber-50/80 p-2.5 rounded-sm border border-amber-200 flex items-center justify-between text-xs">
                  <div>
                    <p className="text-[10px] text-gray-500 font-bold uppercase">सध्याची एकूण ठेव (Current Balance)</p>
                    <p className="text-sm font-extrabold text-primary font-mono">
                      ₹ {selectedSingleAccount.totalDepositedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </p>
                  </div>
                  <div className="text-right space-y-0.5 text-[11px]">
                    <p className="text-gray-700 font-bold">खातेदार: <span className="text-gray-900">{getCustomerFullName(selectedSingleAccount.customer)}</span></p>
                    <p className="text-gray-600">एजंट: <span className="text-gray-800">{selectedSingleAccount.agent?.agentName || selectedSingleAccount.pigmyAgent?.agentName || '-'}</span></p>
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between !mb-0.5">
                  <label className="text-[11px] font-medium text-gray-600 block">जमा तारीख (Collection Date) *</label>
                  <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-700 bg-emerald-50 px-1 py-0.2 rounded border border-emerald-200">
                    <Lock size={9} /> लॉक
                  </span>
                </div>
                <CbsDateInput 
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-[#B44814] bg-slate-100 cursor-not-allowed select-none text-slate-800"
                  value={manualForm.collectionDate || activeBusinessDate}
                  onChange={(e) => setManualForm({...manualForm, collectionDate: e.target.value})}
                  required
                  disabled
                  readOnly
                />
              </div>

              <div>
                <label className="text-[11px] font-medium text-gray-600 mb-0.5 block">जमा रक्कम (Collection Amount ₹) *</label>
                <input 
                  type="number" 
                  min="1"
                  step="0.01"
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white font-mono font-extrabold focus:outline-none focus:ring-1 focus:ring-[#B44814]"
                  value={manualForm.collectionAmount}
                  onChange={(e) => setManualForm({...manualForm, collectionAmount: e.target.value})}
                  placeholder="0.00"
                  required
                />
              </div>

              <div>
                <label className="text-[11px] font-medium text-gray-600 mb-0.5 block">जमा पद्धत (Payment Mode) *</label>
                <select
                  value={manualPaymentMode}
                  onChange={(e) => {
                    const mode = e.target.value as 'Cash' | 'Bank';
                    setManualPaymentMode(mode);
                    if (mode === 'Cash') setManualBankLedgerId(0);
                  }}
                  disabled={isPassingMode}
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white font-bold focus:outline-none focus:ring-1 focus:ring-[#B44814]"
                >
                  <option value="Cash">💵 रोख (Cash)</option>
                  <option value="Bank">🏦 बँक ट्रान्सफर (Bank)</option>
                </select>
              </div>

              {manualPaymentMode === 'Bank' && (
                <div className="md:col-span-2 bg-amber-50/70 p-2.5 rounded border border-amber-200">
                  <BankLedgerSelect
                    value={manualBankLedgerId}
                    onChange={setManualBankLedgerId}
                    disabled={isPassingMode}
                    showCountBadge
                  />
                </div>
              )}
            </div>

            {!isPassingMode && (
              <div className="flex justify-end pt-2">
                <button 
                  type="submit" 
                  disabled={loading}
                  className="flex items-center gap-1 px-4 py-1.5 bg-primary hover:bg-[#7C2418] text-white font-bold rounded-sm text-xs shadow-xs transition disabled:opacity-50 cursor-pointer"
                >
                  {loading ? <ArrowPathIcon className="w-3.5 h-3.5 animate-spin" /> : <CheckCircleIcon className="w-3.5 h-3.5" />}
                  <span>कलेक्शन सेव्ह करा (Save Collection)</span>
                </button>
              </div>
            )}
          </form>
        </div>
      )}

      {/* TAB 3: MOBILE APP SYNC & REVIEW QUEUE */}
      {activeTab === 'app' && (
        <div className="bg-gray-50/80 p-3 rounded border border-gray-200 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-gray-200">
            <div className="flex items-center gap-2">
              <DevicePhoneMobileIcon className="w-5 h-5 text-[#B44814]" />
              <div>
                <h2 className="text-xs font-bold text-gray-800 uppercase tracking-wider">
                  मोबाईल अ‍ॅप सिंक व तपासणी (Mobile App Sync & Audit Queue)
                </h2>
                <p className="text-[10px] text-gray-500">एजंट मोबाईल अ‍ॅपमधील रिअल-टाइम व ऑफलाइन व्यवहारांची तपासणी</p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-sm border border-gray-300 p-0.5 bg-white text-xs">
                <button
                  type="button"
                  onClick={() => setMobileSyncView('queue')}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-xs transition ${
                    mobileSyncView === 'queue' ? 'bg-[#B44814] text-white shadow-xs' : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  📡 सिंक यादी व ऑडिट (Live Queue)
                </button>
                <button
                  type="button"
                  onClick={() => setMobileSyncView('json')}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-xs transition ${
                    mobileSyncView === 'json' ? 'bg-[#B44814] text-white shadow-xs' : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  ⚡ ऑफलाईन JSON सिंक (JSON Tool)
                </button>
              </div>

              <button
                type="button"
                onClick={() => fetchMobileQueue(selectedQueueAgent)}
                className="p-1.5 border border-gray-300 rounded-sm bg-white hover:bg-gray-100 text-gray-700"
                title="रिफ्रेश करा"
              >
                <ArrowPathIcon className={`w-3.5 h-3.5 ${mobileQueueLoading ? 'animate-spin text-[#B44814]' : ''}`} />
              </button>
            </div>
          </div>

          {mobileSyncView === 'queue' ? (
            <div className="space-y-3">
              {/* Summary KPIs & Agent Filter */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                <div className="bg-white p-2.5 rounded border border-amber-100 shadow-2xs">
                  <span className="text-[10px] text-gray-500 font-bold block uppercase">आजचे मोबाईल कलेक्शन</span>
                  <span className="text-base font-extrabold text-[#9A3412] font-mono">
                    {mobileQueue?.totalCount || 0} पावत्या
                  </span>
                </div>
                <div className="bg-white p-2.5 rounded border border-emerald-100 shadow-2xs">
                  <span className="text-[10px] text-gray-500 font-bold block uppercase">एकूण जमा रक्कम</span>
                  <span className="text-base font-extrabold text-emerald-700 font-mono">
                    ₹ {(mobileQueue?.totalAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="bg-white p-2.5 rounded border border-purple-100 shadow-2xs">
                  <span className="text-[10px] text-gray-500 font-bold block uppercase">सक्रिय सिंक एजंट्स</span>
                  <span className="text-base font-extrabold text-purple-700 font-mono">
                    {mobileQueue?.agentSummaries?.length || 0} एजंट
                  </span>
                </div>
                <div className="bg-white p-2 rounded border border-gray-200 shadow-2xs flex flex-col justify-center">
                  <label className="text-[10px] font-bold text-gray-600 uppercase mb-1">एजंटनुसार फिल्टर</label>
                  <select
                    className="border border-gray-300 rounded-sm px-1.5 py-0.5 text-xs bg-white font-semibold focus:outline-none focus:ring-1 focus:ring-[#B44814]"
                    value={selectedQueueAgent}
                    onChange={(e) => setSelectedQueueAgent(e.target.value ? Number(e.target.value) : '')}
                  >
                    <option value="">सर्व एजंट्स (All Agents)</option>
                    {agents.map((ag) => (
                      <option key={ag.pigmyAgentID} value={ag.pigmyAgentID}>
                        {ag.agentName} {ag.agentCode ? `(${ag.agentCode})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Agent Batch Cards */}
              {mobileQueue?.agentSummaries && mobileQueue.agentSummaries.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {mobileQueue.agentSummaries.map((ag) => (
                    <div key={ag.agentId} className="bg-white p-2 rounded border border-gray-200 shadow-2xs flex justify-between items-center text-xs">
                      <div>
                        <div className="font-bold text-gray-800 flex items-center gap-1">
                          <span>{ag.agentName}</span>
                          <span className="text-[10px] text-gray-400">#{ag.agentId}</span>
                        </div>
                        <div className="text-[11px] text-gray-600">
                          {ag.count} पावत्या • <span className="font-bold text-emerald-700">₹ {ag.totalAmount.toLocaleString('en-IN')}</span>
                        </div>
                      </div>
                      <div>
                        {ag.pendingVouchers === 0 ? (
                          <span className="inline-flex items-center gap-0.5 text-[10px] bg-emerald-100 text-emerald-800 font-bold px-1.5 py-0.5 rounded">
                            <ShieldCheckIcon className="w-3 h-3 text-emerald-600" /> व्हाउचर पूर्ण
                          </span>
                        ) : (
                          <span className="text-[10px] bg-amber-100 text-amber-800 font-bold px-1.5 py-0.5 rounded">
                            {ag.pendingVouchers} प्रलंबित
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Live Sync Approval / Bank Ledger Controls when pending or non-CASH items exist */}
              {(pendingMobileQueueItems.length > 0 || hasNonCashInMobileQueue) && (
                <div className="bg-white p-2.5 rounded border border-amber-200 shadow-2xs space-y-2">
                  <div className="flex flex-col md:flex-row md:items-end justify-between gap-2.5">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 flex-1">
                      <div>
                        <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                          सिंक जमा पद्धत (Sync Payment Mode)
                        </label>
                        <select
                          value={appSyncPaymentMode}
                          onChange={(e) => {
                            const mode = e.target.value as 'Cash' | 'Bank';
                            setAppSyncPaymentMode(mode);
                            if (mode === 'Cash' && !hasNonCashInMobileQueue) setAppSyncBankLedgerId(0);
                          }}
                          className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white font-bold focus:outline-none focus:ring-1 focus:ring-[#B44814]"
                        >
                          <option value="Cash">💵 रोख (Cash)</option>
                          <option value="Bank">🏦 बँक / UPI / Online (Bank)</option>
                        </select>
                      </div>
                      {(appSyncPaymentMode === 'Bank' || hasNonCashInMobileQueue) && (
                        <div>
                          <BankLedgerSelect
                            value={appSyncBankLedgerId}
                            onChange={setAppSyncBankLedgerId}
                            showCountBadge
                          />
                        </div>
                      )}
                    </div>
                    {pendingMobileQueueItems.length > 0 && (
                      <button
                        type="button"
                        onClick={handleApproveMobileQueue}
                        disabled={loading}
                        className="px-3.5 py-1.5 bg-[#9A3412] hover:bg-[#7C2418] text-white font-bold rounded-sm text-xs shadow-xs flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {loading ? <ArrowPathIcon className="w-3.5 h-3.5 animate-spin" /> : <CheckCircleIcon className="w-3.5 h-3.5" />}
                        <span>प्रलंबित सिंक व्हाउचर तयार करा ({pendingMobileQueueItems.length})</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Live Collections Table */}
              <div className="overflow-x-auto border border-gray-200 rounded-sm bg-white">
                <table className="w-full text-[11px] text-left border-collapse leading-tight">
                  <thead>
                    <tr className="bg-[#5A1A14] text-amber-50 text-[11px] font-bold uppercase tracking-wider border-b border-amber-400/30">
                      <th className="py-1.5 px-2.5 whitespace-nowrap">पावती क्रमांक (Receipt)</th>
                      <th className="py-1.5 px-2.5 whitespace-nowrap">खाते क्रमांक (Account)</th>
                      <th className="py-1.5 px-2.5 whitespace-nowrap">खातेदाराचे नाव (Customer)</th>
                      <th className="py-1.5 px-2.5 whitespace-nowrap">एजंट (Agent)</th>
                      <th className="py-1.5 px-2.5 text-right whitespace-nowrap">रक्कम (Amount ₹)</th>
                      <th className="py-1.5 px-2.5 text-center whitespace-nowrap">मोड (Mode)</th>
                      <th className="py-1.5 px-2.5 text-center whitespace-nowrap">तपासणी स्थिती (Status)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100 text-xs">
                    {mobileQueueLoading ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-gray-500">
                          <ArrowPathIcon className="w-5 h-5 animate-spin mx-auto text-[#B44814] mb-1" />
                          मोबाईल सिंक माहिती लोड होत आहे...
                        </td>
                      </tr>
                    ) : !mobileQueue?.items || mobileQueue.items.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-gray-500 font-medium">
                          आज मोबाईल अ‍ॅपद्वारे कोणतेही कलेक्शन सिंक झालेले नाही.
                        </td>
                      </tr>
                    ) : (
                      mobileQueue.items.map((item) => (
                        <tr key={item.collectionId} className="hover:bg-orange-50/40 transition">
                          <td className="py-1 px-2.5 font-mono font-bold text-gray-900 align-middle">
                            {item.receiptNo}
                            {item.syncReferenceId && (
                              <div className="text-[9px] text-gray-400 truncate max-w-[120px]" title={item.syncReferenceId}>
                                UUID: {item.syncReferenceId}
                              </div>
                            )}
                          </td>
                          <td className="py-1 px-2.5 font-mono font-bold text-primary align-middle">{item.pigmyAccountNo}</td>
                          <td className="py-1 px-2.5 align-middle">
                            <div className="font-bold text-gray-900">{item.customerName || '-'}</div>
                            {item.mobileNo && <div className="text-[10px] text-gray-500 font-mono">{item.mobileNo}</div>}
                          </td>
                          <td className="py-1 px-2.5 font-semibold text-gray-700 align-middle">{item.agentName}</td>
                          <td className="py-1 px-2.5 text-right font-mono font-bold text-emerald-700 align-middle">
                            ₹ {item.collectionAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="py-1 px-2.5 text-center align-middle">
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-gray-100 text-gray-700 border border-gray-200">
                              {item.paymentMode || 'CASH'}
                            </span>
                          </td>
                          <td className="py-1 px-2.5 text-center align-middle">
                            {item.isVoucherGenerated ? (
                              <span className="inline-flex items-center gap-0.5 text-[10px] bg-emerald-100 text-emerald-800 font-bold px-1.5 py-0.5 rounded border border-emerald-200">
                                <CheckCircleIcon className="w-3 h-3 text-emerald-600" /> सिंक व व्हाउचर पूर्ण
                              </span>
                            ) : (
                              <div className="inline-flex items-center gap-1.5 justify-center">
                                <span className="text-[10px] bg-amber-100 text-amber-800 font-bold px-1.5 py-0.5 rounded border border-amber-200">
                                  प्रलंबित
                                </span>
                                {canDeleteMonthlyBatch && !item.voucherId && !(item as any).remittanceDepositId && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSingleDeleteTarget({
                                        collectionId: item.collectionId,
                                        receiptNo: item.receiptNo,
                                        collectionDate: item.collectionDate,
                                        pigmyAccountNo: item.pigmyAccountNo,
                                        customerName: item.customerName,
                                        agentName: item.agentName,
                                        collectionAmount: item.collectionAmount
                                      });
                                      setSingleDeleteReason('');
                                      setSingleDeleteConfirmed(false);
                                    }}
                                    title="ही बिना-व्हाउचर पावती सुरक्षितपणे डिलीट करा"
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded text-[10px] font-bold cursor-pointer transition-colors"
                                  >
                                    <TrashIcon className="w-3 h-3" /> डिलीट
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex justify-between items-center bg-orange-50 border border-amber-200 rounded p-2 text-xs text-[#5A1A14]">
                <span>
                  <strong>ऑफलाइन बॅच सिंक:</strong> मोबाईल अ‍ॅप नेटवर्क नसताना ऑफलाइन साठवलेला व्यवहार डेटा JSON स्वरूपात खाली पेस्ट करून सिंक करा.
                </span>
                <span className="px-2 py-0.5 bg-orange-100 text-[#7C2418] font-bold text-[10px] rounded">
                  Idempotency Protected
                </span>
              </div>

              <div className="bg-white p-2.5 rounded border border-amber-200 grid grid-cols-1 md:grid-cols-3 gap-2.5 items-end">
                <div>
                  <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                    जमा पद्धत (Sync Payment Mode) *
                  </label>
                  <select
                    value={appSyncPaymentMode}
                    onChange={(e) => {
                      const mode = e.target.value as 'Cash' | 'Bank';
                      setAppSyncPaymentMode(mode);
                      if (mode === 'Cash' && !hasNonCashInAppSyncJson) setAppSyncBankLedgerId(0);
                    }}
                    className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white font-bold focus:outline-none focus:ring-1 focus:ring-[#B44814]"
                  >
                    <option value="Cash">💵 रोख (Cash)</option>
                    <option value="Bank">🏦 बँक / UPI / Online (Bank)</option>
                  </select>
                </div>

                {(appSyncPaymentMode === 'Bank' || hasNonCashInAppSyncJson) && (
                  <div className="md:col-span-2">
                    <BankLedgerSelect
                      value={appSyncBankLedgerId}
                      onChange={setAppSyncBankLedgerId}
                      showCountBadge
                    />
                  </div>
                )}
              </div>

              <textarea
                className="w-full h-44 p-3 font-mono text-xs bg-slate-900 text-emerald-400 rounded-sm border border-slate-700 focus:outline-none"
                value={appSyncJson}
                onChange={(e) => setAppSyncJson(e.target.value)}
              />

              <div className="flex justify-end">
                <button 
                  onClick={handleAppSync}
                  disabled={loading}
                  className="flex items-center gap-1 px-4 py-1.5 bg-[#9A3412] hover:bg-[#7C2418] text-white font-bold rounded-sm text-xs shadow-xs transition disabled:opacity-50 cursor-pointer"
                >
                  {loading ? <ArrowPathIcon className="w-3.5 h-3.5 animate-spin" /> : <DocumentArrowUpIcon className="w-3.5 h-3.5" />}
                  <span>सिंक डेटा सेव्ह करा (Process Offline Sync)</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: COLLECTION HISTORY */}
      {activeTab === 'history' && (() => {
        const q = historySearch.trim().toLowerCase();
        const filteredHistory = history.filter((item) => {
          if (!q) return true;
          return (
            (item.receiptNo || '').toLowerCase().includes(q) ||
            (item.voucherNo || '').toLowerCase().includes(q) ||
            (item.pigmyAccountNo || '').toLowerCase().includes(q) ||
            (item.customerName || '').toLowerCase().includes(q) ||
            (item.agentName || '').toLowerCase().includes(q)
          );
        });
        const totalHistoryPages = historyPageSize === 0 ? 1 : Math.max(1, Math.ceil(filteredHistory.length / historyPageSize));
        const safeHistoryPage = Math.min(historyPage, totalHistoryPages);
        const paginatedHistory = historyPageSize === 0
          ? filteredHistory
          : filteredHistory.slice((safeHistoryPage - 1) * historyPageSize, safeHistoryPage * historyPageSize);

        return (
        <div className="bg-white rounded-sm border border-gray-200 p-3 space-y-3">
          <div className="flex flex-wrap justify-between items-center gap-2 pb-2 border-b border-gray-200">
            <h2 className="text-xs font-bold text-gray-800 uppercase tracking-wider">
              नुकतेच झालेले पिग्मी व्यवहार (Recent Collections History: {filteredHistory.length})
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={historySearch}
                onChange={(e) => {
                  setHistorySearch(e.target.value);
                  setHistoryPage(1);
                }}
                placeholder="पावती क्र., खाते क्र., ग्राहक किंवा एजंट शोधा..."
                className="border border-gray-300 rounded-sm px-2.5 py-1 text-xs w-64 bg-white focus:outline-none focus:border-primary"
              />
              <div className="flex items-center gap-1 text-xs">
                <span className="font-bold text-gray-700">प्रति पान:</span>
                <select
                  value={historyPageSize}
                  onChange={(e) => {
                    setHistoryPageSize(Number(e.target.value));
                    setHistoryPage(1);
                  }}
                  className="border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white font-bold text-primary"
                >
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                  <option value={200}>200</option>
                  <option value={500}>500</option>
                  <option value={0}>सर्व ({filteredHistory.length})</option>
                </select>
              </div>
              <button onClick={fetchHistory} className="text-xs text-primary hover:underline flex items-center font-bold cursor-pointer">
                <ArrowPathIcon className="w-3.5 h-3.5 mr-1" /> रिफ्रेश (Refresh)
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-gray-200 rounded-sm">
            <table className="w-full text-[11px] text-left border-collapse leading-tight">
              <thead>
                <tr className="bg-[#5A1A14] text-amber-50 text-[11px] font-bold uppercase tracking-wider border-b border-amber-400/30">
                  <th className="py-1.5 px-2.5 whitespace-nowrap">पावती क्र. (Receipt No)</th>
                  <th className="py-1.5 px-2.5 whitespace-nowrap">तारीख (Date)</th>
                  <th className="py-1.5 px-2.5 whitespace-nowrap">खाते क्रमांक (Account)</th>
                  <th className="py-1.5 px-2.5 whitespace-nowrap">ग्राहक (Customer)</th>
                  <th className="py-1.5 px-2.5 whitespace-nowrap">एजंट (Agent)</th>
                  <th className="py-1.5 px-2.5 text-right whitespace-nowrap">जमा रक्कम (Amount ₹)</th>
                  <th className="py-1.5 px-2.5 text-center whitespace-nowrap">व्हाउचर क्र. / स्थिती</th>
                  <th className="py-1.5 px-2.5 text-center whitespace-nowrap">माध्यम (Source)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-amber-100 text-xs">
                {paginatedHistory.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-gray-500 font-medium">
                      कोणताही इतिहास सापडला नाही.
                    </td>
                  </tr>
                ) : (
                  paginatedHistory.map((item) => (
                    <tr key={item.collectionId} className="hover:bg-amber-50/40 transition">
                      <td className="py-1 px-2.5 font-mono font-bold text-gray-900 align-middle">{item.receiptNo}</td>
                      <td className="py-1 px-2.5 align-middle">{new Date(item.collectionDate).toLocaleDateString('en-GB')}</td>
                      <td className="py-1 px-2.5 font-mono font-bold text-primary align-middle">{item.pigmyAccountNo}</td>
                      <td className="py-1 px-2.5 font-semibold text-gray-800 align-middle">{item.customerName || '-'}</td>
                      <td className="py-1 px-2.5 font-semibold text-gray-700 align-middle">{item.agentName}</td>
                      <td className="py-1 px-2.5 text-right font-mono font-bold text-emerald-700 align-middle">
                        ₹ {item.collectionAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="py-1 px-2.5 text-center align-middle">
                        {item.voucherNo ? (
                          <div className="inline-flex flex-col items-center gap-0.5">
                            <span className="font-mono font-bold text-[10px] text-slate-800">{item.voucherNo}</span>
                            <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${
                              item.voucherStatus === 'Approved'
                                ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                : 'bg-amber-100 text-amber-800 border border-amber-200'
                            }`}>
                              {item.voucherStatus === 'Approved' ? 'पास झाले (Daybook)' : 'पासिंग प्रलंबित'}
                            </span>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5 justify-center">
                            <span className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded font-semibold">
                              एजंटकडे (बिना-व्हाउचर)
                            </span>
                            {canDeleteMonthlyBatch && !item.isVoucherGenerated && !item.voucherId && !item.remittanceDepositId && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSingleDeleteTarget({
                                    collectionId: item.collectionId,
                                    receiptNo: item.receiptNo,
                                    collectionDate: item.collectionDate,
                                    pigmyAccountNo: item.pigmyAccountNo,
                                    customerName: item.customerName,
                                    agentName: item.agentName,
                                    collectionAmount: item.collectionAmount
                                  });
                                  setSingleDeleteReason('');
                                  setSingleDeleteConfirmed(false);
                                }}
                                title="ही बिना-व्हाउचर पावती सुरक्षितपणे डिलीट करा"
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded text-[10px] font-bold cursor-pointer transition-colors"
                              >
                                <TrashIcon className="w-3 h-3" /> डिलीट
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-1 px-2.5 text-center align-middle">
                        <span className={`px-2 py-0.5 rounded-sm text-[10px] font-bold ${
                          item.collectionSource === 'MANUAL' ? 'bg-purple-100 text-purple-800' : 'bg-emerald-100 text-emerald-800'
                        }`}>
                          {item.collectionSource}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap justify-between items-center gap-2 pt-1 text-xs text-gray-600">
            <span>
              दाखवत आहे:{' '}
              <b className="text-gray-900">
                {filteredHistory.length === 0
                  ? 0
                  : historyPageSize === 0
                    ? `1 ते ${filteredHistory.length}`
                    : `${(safeHistoryPage - 1) * historyPageSize + 1} ते ${Math.min(safeHistoryPage * historyPageSize, filteredHistory.length)}`}
              </b>{' '}
              (एकूण: <b className="text-primary">{filteredHistory.length}</b>)
            </span>
            {historyPageSize > 0 && totalHistoryPages > 1 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safeHistoryPage <= 1}
                  onClick={() => setHistoryPage(1)}
                  className="px-2 py-1 bg-white border border-gray-300 rounded-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-40 cursor-pointer"
                >
                  ⏮️ पहिले
                </button>
                <button
                  type="button"
                  disabled={safeHistoryPage <= 1}
                  onClick={() => setHistoryPage(p => Math.max(1, p - 1))}
                  className="px-2.5 py-1 bg-white border border-gray-300 rounded-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-40 cursor-pointer"
                >
                  ⬅️ मागील पान
                </button>
                <span className="px-2.5 py-1 bg-primary text-white rounded-sm font-bold font-mono">
                  पान {safeHistoryPage} / {totalHistoryPages}
                </span>
                <button
                  type="button"
                  disabled={safeHistoryPage >= totalHistoryPages}
                  onClick={() => setHistoryPage(p => Math.min(totalHistoryPages, p + 1))}
                  className="px-2.5 py-1 bg-white border border-gray-300 rounded-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-40 cursor-pointer"
                >
                  पुढील पान ➡️
                </button>
                <button
                  type="button"
                  disabled={safeHistoryPage >= totalHistoryPages}
                  onClick={() => setHistoryPage(totalHistoryPages)}
                  className="px-2 py-1 bg-white border border-gray-300 rounded-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-40 cursor-pointer"
                >
                  शेवटचे ⏭️
                </button>
              </div>
            )}
          </div>
        </div>
        );
      })()}

        </div>
        </fieldset>
      </div>

      {/* Passing Mode Actions Bar */}
      {isPassingMode && (
        <div className="bg-white p-4 rounded-sm shadow-sm border border-gray-200 flex justify-between items-center">
          <button
            type="button"
            onClick={() => onNavigate ? onNavigate('voucher-posting') : (window.location.href = '/?tab=voucher-posting')}
            className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-750 font-bold rounded text-xs border border-gray-300 transition"
          >
            ↩️ पासिंग यादीवर परत जा (Back to Queue)
          </button>
          <div className="flex space-x-3">
            <button
              type="button"
              disabled={passingActionLoading}
              onClick={() => setRejectModalOpen(true)}
              className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white font-bold rounded text-xs shadow transition disabled:opacity-50"
            >
              ❌ नामंजूर / रद्द करा (Reject Voucher)
            </button>
            <button
              type="button"
              disabled={passingActionLoading}
              onClick={handlePassVoucher}
              className="px-6 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded text-xs shadow transition disabled:opacity-50"
            >
              {passingActionLoading ? 'पास करत आहे...' : '✅ मंजूर व पास करा (Approve & Pass)'}
            </button>
          </div>
        </div>
      )}

      {/* Reject Modal */}
      {rejectModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-md max-w-md w-full p-4 space-y-3 shadow-xl">
            <h3 className="text-sm font-bold text-red-600">व्हाउचर नामंजूर / रद्द करा</h3>
            <p className="text-xs text-gray-600">
              कृपया हे व्हाउचर का नामंजूर किंवा रद्द करत आहात याचे स्पष्ट कारण लिहा (उदा. चुकीचे खाते, रक्कम तफावत इ.):
            </p>
            <textarea
              className="w-full border border-gray-300 rounded p-2 text-xs focus:ring-1 focus:ring-red-500"
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="नामंजूरीचे कारण नमूद करा..."
            />
            <div className="flex justify-end space-x-2 pt-2">
              <button
                type="button"
                onClick={() => setRejectModalOpen(false)}
                className="px-3 py-1.5 border border-gray-300 rounded text-xs font-semibold hover:bg-gray-50"
              >
                रद्द करा (Cancel)
              </button>
              <button
                type="button"
                disabled={passingActionLoading || !rejectReason.trim()}
                onClick={handleRejectVoucher}
                className="px-4 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded text-xs font-bold transition disabled:opacity-50"
              >
                {passingActionLoading ? 'प्रक्रिया सुरू...' : 'पुष्टी करा व रद्द करा'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Multi-Pigmy Account Selector Modal (CIF-First) */}
      {showMultiPigmyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-md shadow-2xl max-w-2xl w-full overflow-hidden border border-amber-300">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-[#7C2418] via-[#B44814] to-[#D97706] px-4 py-3 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-1.5 bg-white/10 rounded-sm">
                  <CreditCardIcon className="w-5 h-5 text-amber-300" />
                </div>
                <div>
                  <div className="font-bold text-sm flex items-center gap-2">
                    <span>पिग्मी खाते निवडा (Select Pigmy Account)</span>
                    <span className="text-[10px] bg-amber-400 text-[#4A1410] font-black px-2 py-0.5 rounded-full">
                      एकूण {customerMatchingPigmys.length} पिग्मी खाती
                    </span>
                  </div>
                  <p className="text-xs text-amber-200 mt-0.5">
                    खातेदार: <strong className="text-white">{multiPigmyCustomerInfo?.name || 'खातेदार'}</strong>
                    {multiPigmyCustomerInfo?.cifNo && multiPigmyCustomerInfo.cifNo !== '-' && (
                      <span className="ml-2 font-mono text-amber-200">
                        [CIF: {multiPigmyCustomerInfo.cifNo}]
                      </span>
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMultiPigmyModal(false)}
                className="text-white/80 hover:text-white hover:bg-white/10 p-1.5 rounded cursor-pointer transition-colors"
                title="बंद करा"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body: List of Pigmy Accounts */}
            <div className="p-4 max-h-[60vh] overflow-y-auto space-y-2.5 bg-slate-50">
              <div className="text-xs text-slate-700 font-semibold mb-2 flex items-center justify-between">
                <span>कृपया कलेक्शन जमा करण्यासाठी योग्य पिग्मी खाते निवडा:</span>
                <span className="text-[11px] text-slate-500">क्लिक करून निवडा</span>
              </div>

              <div className="grid grid-cols-1 gap-2.5">
                {customerMatchingPigmys.map((acc: PigmyAccount) => {
                  const isCurrent = manualForm.pigmyAccountId === acc.pigmyAccountID.toString();
                  const displayAccNo = format14DigitDisplay(acc.accountNo);
                  const agentName = acc.agent?.agentName || acc.pigmyAgent?.agentName || '-';

                  return (
                    <div
                      key={acc.pigmyAccountID}
                      onClick={() => {
                        setManualForm(prev => ({ ...prev, pigmyAccountId: acc.pigmyAccountID.toString() }));
                        setShowMultiPigmyModal(false);
                      }}
                      className={`p-3 rounded border text-left cursor-pointer transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isCurrent
                          ? 'bg-amber-50/80 border-[#B44814] ring-2 ring-[#B44814] shadow-sm'
                          : 'bg-white hover:bg-amber-50/40 border-slate-200 hover:border-amber-300 shadow-2xs'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <div className={`p-2 rounded-sm mt-0.5 ${isCurrent ? 'bg-[#B44814] text-white' : 'bg-slate-100 text-slate-600'}`}>
                          <CreditCardIcon className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-bold text-xs text-slate-900 tracking-wide">
                              {displayAccNo}
                            </span>
                            {acc.legacyAccountNumber && (
                              <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded border border-slate-200 font-mono">
                                जुना: {acc.legacyAccountNumber}
                              </span>
                            )}
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                              {acc.status || 'Active'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 font-semibold mt-1">
                            एजंट: <span className="text-slate-800 font-bold">{agentName}</span>
                            {acc.openingDate && (
                              <span className="text-slate-400 font-normal ml-2">
                                (सुरू: {new Date(acc.openingDate).toLocaleDateString('en-GB')})
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 sm:text-right w-full sm:w-auto justify-between sm:justify-end border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-100">
                        <div>
                          <div className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">सध्याची एकूण ठेव</div>
                          <div className="text-sm font-black text-emerald-700 font-mono">
                            ₹ {(acc.totalDepositedAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setManualForm(prev => ({ ...prev, pigmyAccountId: acc.pigmyAccountID.toString() }));
                            setShowMultiPigmyModal(false);
                          }}
                          className={`px-3 py-1.5 rounded text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs ${
                            isCurrent
                              ? 'bg-[#B44814] text-white hover:bg-[#9A3412]'
                              : 'bg-white hover:bg-[#B44814] hover:text-white text-[#9A3412] border border-amber-300'
                          }`}
                        >
                          <CheckCircleIcon className="w-3.5 h-3.5" />
                          <span>{isCurrent ? 'निवडलेले आहे' : 'हे खाते निवडा'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="bg-slate-100 px-4 py-2.5 border-t border-slate-200 flex justify-between items-center text-xs">
              <span className="text-slate-500 font-medium">
                पिग्मी खाते निवडल्यावर मॅन्युअल फॉर्मवर हे खाते सक्रिय होईल.
              </span>
              <button
                type="button"
                onClick={() => setShowMultiPigmyModal(false)}
                className="px-3.5 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded font-bold cursor-pointer transition-colors"
              >
                बंद करा (Close)
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Safe Delete Confirmation Modal for Single Unvouchered Pigmy Receipt */}
      {singleDeleteTarget && (
        <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-3">
          <div className="bg-white rounded-md shadow-2xl border border-rose-200 w-full max-w-md overflow-hidden">
            <div className="bg-gradient-to-r from-rose-700 to-rose-600 text-white px-4 py-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-xs">
                <TrashIcon className="w-4 h-4" />
                <span>बिना-व्हाउचर पिग्मी पावती सुरक्षित डिलीट</span>
              </div>
              <button
                type="button"
                disabled={singleDeleting}
                onClick={() => setSingleDeleteTarget(null)}
                className="text-white/80 hover:text-white font-bold text-sm cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs">
              <div className="bg-amber-50 border border-amber-200 rounded p-2.5 space-y-1 text-[#4A1410]">
                <div className="flex justify-between">
                  <span className="text-slate-600">पावती क्र.:</span>
                  <strong className="font-mono">{singleDeleteTarget.receiptNo}</strong>
                </div>
                {singleDeleteTarget.collectionDate && (
                  <div className="flex justify-between">
                    <span className="text-slate-600">वसुली दिनांक:</span>
                    <strong>{new Date(singleDeleteTarget.collectionDate).toLocaleDateString('en-GB')}</strong>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-600">पिग्मी खाते क्र.:</span>
                  <strong className="font-mono">{singleDeleteTarget.pigmyAccountNo}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">सभासद / एजंट:</span>
                  <strong>{singleDeleteTarget.customerName || '-'} ({singleDeleteTarget.agentName || '-'})</strong>
                </div>
                <div className="flex justify-between border-t border-amber-200 pt-1">
                  <span className="text-slate-600 font-bold">रिव्हर्स होणारी रक्कम:</span>
                  <strong className="font-mono text-rose-700 text-sm">
                    ₹ {singleDeleteTarget.collectionAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </strong>
                </div>
              </div>

              <p className="text-[11px] text-slate-600 leading-relaxed">
                ही पावती काढल्यावर संबंधित खात्याची शिल्लक व पुढील सर्व पावत्यांची शिल्लक साखळी आपोआप अचूक री-कॅल्क्युलेट होईल आणि ऑडिट लॉगमध्ये नोंद होईल.
              </p>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  डिलीट करण्याचे स्पष्ट कारण (किमान ५ अक्षरे) *
                </label>
                <input
                  type="text"
                  value={singleDeleteReason}
                  onChange={(e) => setSingleDeleteReason(e.target.value)}
                  placeholder="उदा. चुकीची / डुप्लिकेट बिना-व्हाउचर नोंद रद्द केली"
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs focus:outline-none focus:border-rose-500"
                />
              </div>

              <label className="flex items-start gap-2 cursor-pointer select-none bg-rose-50/70 border border-rose-200 rounded p-2">
                <input
                  type="checkbox"
                  checked={singleDeleteConfirmed}
                  onChange={(e) => setSingleDeleteConfirmed(e.target.checked)}
                  className="mt-0.5 accent-rose-600 cursor-pointer"
                />
                <span className="text-[11px] font-semibold text-rose-900">
                  मी खात्री केली आहे की ही पावती चुकीची व बिना-व्हाउचर आहे आणि ती कायमची डिलीट करायची आहे.
                </span>
              </label>
            </div>

            <div className="bg-slate-50 px-4 py-2.5 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                disabled={singleDeleting}
                onClick={() => setSingleDeleteTarget(null)}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded text-xs font-bold cursor-pointer"
              >
                रद्द करा
              </button>
              <button
                type="button"
                disabled={singleDeleting || singleDeleteReason.trim().length < 5 || !singleDeleteConfirmed}
                onClick={handleConfirmSingleDelete}
                className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <TrashIcon className="w-3.5 h-3.5" />
                <span>{singleDeleting ? 'डिलीट होत आहे...' : 'कायमचे डिलीट करा'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}

