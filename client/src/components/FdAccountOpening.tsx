import CashLedgerReflectBadge from './common/CashLedgerReflectBadge';
import React, { useState, useEffect } from 'react';
import axios from 'axios';
import api from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { getCachedMasterData, filterSchemesForBranch } from '../utils/apiCache';
import { isHeadOfficeUser, resolveBranchIdOrFallback, resolveWriteBranchId } from '../utils/branchAccess';
import CustomerSearchSelect from './common/CustomerSearchSelect';
import BankLedgerSelect from './common/BankLedgerSelect';
import { RawLedgerItem, filterBankAccountLedgers } from '../utils/bankLedgerUtils';
import { MemberOption } from './common/MemberSearchSelect';
import FdReceiptPrintModal from './FdReceiptPrintModal';
import { FdInterestScheduleModal } from './FdInterestScheduleModal';
import { generateFdInterestSchedule } from '../utils/fdInterestSchedule';
import CbsFormCloseButton from './common/CbsFormCloseButton';
import {
  Lock,
  Landmark,
  RefreshCw,
  Layers,
  FilePlus2,
  Save,
  Building2,
  Calendar,
  RotateCcw,
  BookOpen,
  PlusCircle,
  ArrowLeft,
  Trash2,
  CheckCircle,
  ShieldCheck,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  X,
  Search
} from 'lucide-react';
import CbsDateInput from './common/CbsDateInput';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';

interface Member extends MemberOption {}

interface FdScheme {
  fdSchemeID: number;
  branchID?: number | null;
  schemeName: string;
  schemeCode: string;
  interestRate: number;
  seniorCitizenInterestRate: number;
  durationMonths: number;
  interestType: string;
  interestCompoundingFrequency: string;
  minimumAmount: number;
  maximumAmount: number;
  schemeDurationModel?: string;
  durationType?: string;
  slabs?: any[];
}

export interface BulkReceiptRow {
  id: string;
  accountNo: string;
  legacyAccountNumber: string;
  depositAmount: number | '';
  durationType: 'Days' | 'Months' | 'Years';
  durationValue: number;
  durationInDays: number;
  interestRate: number;
  maturityDate: string;
  maturityAmount: number;
}

interface FdAccount {
  fdAccountID: number;
  accountNo: string;
  legacyAccountNumber?: string;
  customerName?: string;
  memberName: string;
  memberCode: string;
  cifNo?: string;
  schemeName: string;
  depositAmount: number;
  interestRate: number;
  openingDate: string;
  maturityDate: string;
  maturityAmount: number;
  status: string;
  nomineeName: string;
  paymentMode?: string;
  isLegacyAccount?: boolean;
}

export interface FdAccountOpeningProps {
  voucherId?: number;
  isPassingMode?: boolean;
  onNavigate?: (tab: string) => void;
  onClose?: () => void;
}

const FdAccountOpening: React.FC<FdAccountOpeningProps> = ({
  voucherId: propVoucherId,
  isPassingMode: propIsPassingMode,
  onNavigate,
  onClose
}) => {
  const { user, globalBranchId } = useAuth();
  const urlParams = new URLSearchParams(window.location.search);
  const voucherIdFromUrl = urlParams.get('voucherId') ? parseInt(urlParams.get('voucherId')!) : undefined;
  const isPassingModeFromUrl = urlParams.get('passingMode') === 'true';

  const voucherId = propVoucherId || voucherIdFromUrl;
  const isPassingMode = propIsPassingMode || isPassingModeFromUrl;

  const [passingVoucherData, setPassingVoucherData] = useState<any | null>(null);
  const [passingLoading, setPassingLoading] = useState<boolean>(false);
  const [passingActionLoading, setPassingActionLoading] = useState<boolean>(false);
  const [rejectModalOpen, setRejectModalOpen] = useState<boolean>(false);
  const [rejectReason, setRejectReason] = useState<string>('');

  const [view, setView] = useState<'form' | 'list'>('form');
  const [customers, setCustomers] = useState<any[]>(() => {
    const c = getCachedMasterData('/api/Customers?lightweight=true');
    return Array.isArray(c) ? c : [];
  });
  const [schemes, setSchemes] = useState<FdScheme[]>(() => {
    const activeB = resolveWriteBranchId(user, globalBranchId);
    const s = getCachedMasterData(`/api/FdSchemes?branchId=${activeB}`) || getCachedMasterData('/api/FdSchemes');
    return filterSchemesForBranch(Array.isArray(s) ? s : [], activeB);
  });
  const [branches, setBranches] = useState<any[]>(() => {
    const c = getCachedMasterData<any[]>('/api/Branches');
    return Array.isArray(c) && c.length > 0 ? c : (user?.branchID ? [{ branchID: user.branchID, branchName: user.branchName || 'मुख्य शाखा', branchCode: String(user.branchID).padStart(3, '0') }] : []);
  });
  const [allLedgers, setAllLedgers] = useState<RawLedgerItem[]>(() => {
    const l = getCachedMasterData('/api/Ledgers');
    return Array.isArray(l) ? l : [];
  });
  const bankLedgers = React.useMemo(() => filterBankAccountLedgers(allLedgers), [allLedgers]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);

  // Entry Mode: 'single' | 'bulk'
  const [entryMode, setEntryMode] = useState<'single' | 'bulk'>('single');
  const [totalDepositAmount, setTotalDepositAmount] = useState<number | ''>('');
  const [splitCount, setSplitCount] = useState<number | ''>('');
  const [amountPerReceipt, setAmountPerReceipt] = useState<number | ''>('');
  const [receiptRows, setReceiptRows] = useState<BulkReceiptRow[]>([]);

  // Payment Mode & Customer SB Accounts State
  const [paymentMode, setPaymentMode] = useState<'Cash' | 'Bank' | 'Transfer'>('Cash');
  const [bankAccountLedgerID, setBankAccountLedgerID] = useState<number>(0);
  const [chequeNo, setChequeNo] = useState<string>('');
  const [chequeDate, setChequeDate] = useState<string>('');
  const [customerSavingsAccounts, setCustomerSavingsAccounts] = useState<any[]>([]);
  const [selectedSavingAccountID, setSelectedSavingAccountID] = useState<number>(0);

  // Next account number preview and editable manual override
  const [nextAccountNo, setNextAccountNo] = useState('');
  const [suggestedAccountNo, setSuggestedAccountNo] = useState('');
  const [isManualAccountNo, setIsManualAccountNo] = useState(false);
  const [loadingAccountNo, setLoadingAccountNo] = useState(false);

  // List view state
  const [fdList, setFdList] = useState<FdAccount[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [listSearch, setListSearch] = useState('');
  const [listError, setListError] = useState('');
  const [listSuccess, setListSuccess] = useState('');

  // Delete confirmation & print modal state
  const [deleteConfirm, setDeleteConfirm] = useState<{ id: number; accountNo: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [selectedPrintAccount, setSelectedPrintAccount] = useState<any | null>(null);
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState<boolean>(false);
  const [showVoucherPreview, setShowVoucherPreview] = useState<boolean>(true);
  const [showInlineSchedule, setShowInlineSchedule] = useState<boolean>(false);

  const API_URL = '/api';
  const activeBusinessDate = user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0];
  const isHOUser = isHeadOfficeUser(user);

  const [formData, setFormData] = useState({
    branchID: resolveWriteBranchId(user, globalBranchId),
    customerID: 0,
    memberID: 0,
    fdSchemeID: 0,
    legacyAccountNumber: '',
    durationType: 'Months', // 'Days' | 'Months' | 'Years'
    durationValue: 12,
    openingDate: activeBusinessDate,
    depositAmount: '' as any,
    nomineeName: '',
    nomineeRelation: '',
    remarks: 'नवीन मुदत ठेव खाते उघडले (New FD Opened)',
    isSeniorCitizen: false,
    isAutoRenewable: false,
    autoRenewalOption: 'PrincipalPlusInterest',
    maxAutoRenewalCycles: 3,
  });

  useEffect(() => {
    if (user?.branchID && !isHeadOfficeUser(user)) {
      setFormData(prev => ({ ...prev, branchID: user.branchID }));
    }
    if (user?.businessDate) {
      setFormData(prev => ({ ...prev, openingDate: user.businessDate.split('T')[0] }));
    }
  }, [user]);

  const [calcData, setCalcData] = useState({
    interestRate: 0,
    durationMonths: 0,
    durationValue: 12,
    durationType: 'Months',
    durationInDays: 365,
    matchedSlab: null as any,
    interestType: '',
    maturityDate: '',
    maturityAmount: 0,
    isPeriodicPayout: false,
    monthlyInterestAmount: 0,
    totalInterestPayout: 0,
    totalBenefitAmount: 0,
  });

  const [duplicateLegacyInfo, setDuplicateLegacyInfo] = useState<{ isDuplicate: boolean; accountNo?: string; customerName?: string; message?: string } | null>(null);
  const [fdLegacyHint, setFdLegacyHint] = useState<{ last: string; next: string }>({ last: '0', next: '1' });

  useEffect(() => {
    const receiptNo = (formData.legacyAccountNumber || '').trim();
    const schemeId = Number(formData.fdSchemeID) || 0;
    const branchId = Number(formData.branchID) || 1;
    if (!receiptNo || schemeId <= 0 || isPassingMode) {
      setDuplicateLegacyInfo(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await api.get('/FdAccounts/check-legacy-receipt', {
          params: { branchId, schemeId, receiptNo }
        });
        if (res.data?.isDuplicate) {
          setDuplicateLegacyInfo(res.data);
        } else {
          setDuplicateLegacyInfo(null);
        }
      } catch {
        setDuplicateLegacyInfo(null);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [formData.legacyAccountNumber, formData.fdSchemeID, formData.branchID, isPassingMode]);

  useEffect(() => {
    fetchCustomers();
    fetchBranches();
    fetchBankLedgers();
    fetchSchemes(formData.branchID);
    if (!isPassingMode) {
    if (!isPassingMode && view === 'list') { fetchFdList(formData.branchID); }
    }
  }, [isPassingMode]);

  useEffect(() => {
    fetchSchemes(formData.branchID);
    if (!isPassingMode) {
      fetchNextAccountNo(formData.branchID);
    if (!isPassingMode && view === 'list') { fetchFdList(formData.branchID); }
    }
  }, [formData.branchID, isPassingMode]);

  useEffect(() => {
    if (view === 'list' && !isPassingMode) {
    if (!isPassingMode && view === 'list') { fetchFdList(formData.branchID); }
    }
  }, [view, isPassingMode]);

  useEffect(() => {
    if (isPassingMode && voucherId) {
      loadPassingVoucher(voucherId);
    }
  }, [isPassingMode, voucherId]);

  const loadPassingVoucher = async (vId: number) => {
    setPassingLoading(true);
    try {
      const res = await api.get(`/FdAccounts/by-voucher/${vId}`);
      const { fdAccount, voucher } = res.data;
      setPassingVoucherData(voucher);

      if (fdAccount) {
        setNextAccountNo(fdAccount.accountNo);
        setPaymentMode(fdAccount.paymentMode || 'Cash');
        if (fdAccount.bankAccountLedgerID) setBankAccountLedgerID(fdAccount.bankAccountLedgerID);
        if (fdAccount.savingAccountID) setSelectedSavingAccountID(fdAccount.savingAccountID);

        setFormData(prev => ({
          ...prev,
          branchID: resolveBranchIdOrFallback(user, fdAccount.branchID, globalBranchId),
          customerID: fdAccount.customerID,
          memberID: fdAccount.customerID,
          fdSchemeID: fdAccount.fdSchemeID,
          durationType: fdAccount.durationType || 'Months',
          durationValue: fdAccount.durationValue || 12,
          openingDate: fdAccount.openingDate ? fdAccount.openingDate.split('T')[0] : prev.openingDate,
          depositAmount: fdAccount.depositAmount,
          nomineeName: fdAccount.nomineeName || '',
          nomineeRelation: fdAccount.nomineeRelation || '',
          remarks: fdAccount.remarks || '',
          legacyAccountNumber: fdAccount.legacyAccountNumber || '',
          isSeniorCitizen: !!fdAccount.isSeniorCitizen
        }));
      }
    } catch (err: any) {
      console.error('Error loading FD voucher:', err);
      setError('व्हाउचरशी संबंधित मुदत ठेव माहिती लोड करताना त्रुटी आली: ' + (err.response?.data?.message || err.message));
    } finally {
      setPassingLoading(false);
    }
  };

  const handlePassVoucher = async () => {
    if (!voucherId) return;
    if (!window.confirm('आपण खात्रीपूर्वक हे मुदत ठेव व्हाउचर मंजूर व पास करू इच्छिता?')) return;
    setPassingActionLoading(true);
    try {
      await api.post('/VoucherPosting/Post', [voucherId]);
      alert('व्हाउचर यशस्वीरीत्या मंजूर व पास करण्यात आले!');
      if (onNavigate) {
        onNavigate('voucher-posting');
      } else {
        window.location.href = '/?tab=voucher-posting';
      }
    } catch (err: any) {
      alert('व्हाउचर पास करताना त्रुटी: ' + (err.response?.data?.message || err.message));
    } finally {
      setPassingActionLoading(false);
    }
  };

  const handleRejectVoucher = async () => {
    if (!voucherId) return;
    if (!rejectReason.trim()) {
      alert('कृपया नामंजूर / रद्द करण्याचे कारण नमूद करा.');
      return;
    }
    setPassingActionLoading(true);
    try {
      await api.delete(`/VoucherPosting/${voucherId}?reason=${encodeURIComponent(rejectReason)}`);
      alert('व्हाउचर यशस्वीरित्या नामंजूर / रद्द करण्यात आले!');
      setRejectModalOpen(false);
      if (onNavigate) {
        onNavigate('voucher-posting');
      } else {
        window.location.href = '/?tab=voucher-posting';
      }
    } catch (err: any) {
      alert('व्हाउचर रद्द करताना त्रुटी: ' + (err.response?.data?.message || err.message));
    } finally {
      setPassingActionLoading(false);
    }
  };

  // Fetch Customer's Savings Accounts when customerID changes
  useEffect(() => {
    const custId = formData.customerID || formData.memberID;
    if (custId > 0 && paymentMode === 'Transfer') {
      fetchCustomerSavingsAccounts(custId);
    } else {
      setCustomerSavingsAccounts([]);
      setSelectedSavingAccountID(0);
    }
  }, [formData.customerID, formData.memberID, paymentMode]);

  const fetchCustomerSavingsAccounts = async (cId: number) => {
    try {
      const selected = (Array.isArray(customers) ? customers : []).find((c: any) => (c.customerID || c.memberID || c.id) === cId);
      const custId = selected?.customerID || selected?.id || cId;
      const memId = selected?.memberProfile?.memberID || selected?.memberID || custId;

      const response = await api.get(`/SavingAccounts?customerId=${custId}&memberId=${memId}`);
      const raw = response.data;
      const accs = Array.isArray(raw) ? raw : (Array.isArray(raw?.value) ? raw.value : (Array.isArray(raw?.data) ? raw.data : []));
      setCustomerSavingsAccounts(accs);
      if (accs.length > 0) {
        setSelectedSavingAccountID(accs[0].savingAccountID || accs[0].savingAccountId || 0);
      } else {
        setSelectedSavingAccountID(0);
      }
    } catch (err) {
      console.error('Error fetching customer savings accounts', err);
    }
  };

  const fetchBankLedgers = async () => {
    try {
      const response = await api.get('/Ledgers');
      const raw = response.data;
      const fetchedLedgers = Array.isArray(raw) ? raw : (Array.isArray(raw?.value) ? raw.value : (Array.isArray(raw?.data) ? raw.data : []));
      setAllLedgers(fetchedLedgers);
    } catch (err) {
      console.error('Error fetching bank ledgers', err);
    }
  };

  const getSchemeId = (s: any) => s?.fdSchemeID ?? s?.fdSchemeId ?? s?.FdSchemeID ?? 0;
  const selectedScheme = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === Number(formData.fdSchemeID));

  // Check Digit and Sequential Account Number Prediction Helper (Luhn Mod 10)
  const calculateCheckDigit = (digits: string): number => {
    if (!digits) return 0;
    let sum = 0;
    let alternate = true;
    for (let i = digits.length - 1; i >= 0; i--) {
      const d = parseInt(digits[i], 10);
      if (isNaN(d)) continue;
      let val = d;
      if (alternate) {
        val *= 2;
        if (val > 9) val -= 9;
      }
      sum += val;
      alternate = !alternate;
    }
    const mod = sum % 10;
    return mod === 0 ? 0 : 10 - mod;
  };

  const predictSequentialAccountNo = (baseAccountNo: string, offsetIndex: number): string => {
    if (!baseAccountNo || baseAccountNo === '---' || baseAccountNo.trim() === '' || baseAccountNo === 'AUTO') {
      return 'AUTO';
    }

    const clean = baseAccountNo.replace(/\D/g, '');
    if (clean.length === 14) {
      const branchPart = clean.substring(0, 3);
      const schemePart = clean.substring(3, 6);
      const seqPart = parseInt(clean.substring(6, 13), 10);
      if (!isNaN(seqPart)) {
        const nextSeq = seqPart + offsetIndex;
        const seqStr = String(nextSeq).padStart(7, '0');
        const thirteen = `${branchPart}${schemePart}${seqStr}`;
        const chk = calculateCheckDigit(thirteen);
        return `${branchPart}-${schemePart}-${seqStr}-${chk}`;
      }
    }

    // Fallback for custom formatted numbers ending with digits
    const match = baseAccountNo.match(/^(.*?)(\d+)$/);
    if (match) {
      const prefix = match[1];
      const numStr = match[2];
      const num = parseInt(numStr, 10);
      if (!isNaN(num)) {
        const nextNum = num + offsetIndex;
        return `${prefix}${String(nextNum).padStart(numStr.length, '0')}`;
      }
    }

    return offsetIndex === 0 ? baseAccountNo : `${baseAccountNo}-${offsetIndex + 1}`;
  };

  // Dynamic Row Calculation Helper
  const calculateRowDetails = (
    p: number,
    durType: 'Days' | 'Months' | 'Years',
    durVal: number,
    scheme: FdScheme | undefined,
    opDateStr: string,
    isSenior: boolean
  ) => {
    if (!scheme || p <= 0 || durVal <= 0) {
      return {
        durationInDays: 0,
        interestRate: 0,
        maturityDate: '',
        maturityAmount: 0,
      };
    }

    const opDate = new Date(opDateStr);
    let totalDays = 0;
    let maturityDateStr = '';

    if (!isNaN(opDate.getTime())) {
      const targetDate = new Date(opDate);
      if (durType === 'Days') {
        targetDate.setDate(targetDate.getDate() + durVal);
        totalDays = durVal;
      } else if (durType === 'Years') {
        targetDate.setFullYear(targetDate.getFullYear() + durVal);
        totalDays = Math.round((targetDate.getTime() - opDate.getTime()) / (1000 * 60 * 60 * 24));
      } else {
        const targetMonth = targetDate.getMonth() + durVal;
        const targetDay = targetDate.getDate();
        targetDate.setMonth(targetMonth);
        if (targetDate.getDate() !== targetDay) {
          targetDate.setDate(0);
        }
        totalDays = Math.round((targetDate.getTime() - opDate.getTime()) / (1000 * 60 * 60 * 24));
      }
      maturityDateStr = targetDate.toISOString().split('T')[0];
    }

    let rate = 0;
    const schemeSlabs = Array.isArray(scheme.slabs) ? scheme.slabs : [];
    if (scheme.schemeDurationModel === 'Slab' && schemeSlabs.length > 0) {
      const matchedSlab = schemeSlabs.find(
        (s: any) => totalDays >= Number(s.fromDays) && totalDays <= Number(s.toDays) && s.isActive !== false
      );
      if (matchedSlab) {
        rate = Number(isSenior ? (matchedSlab.seniorCitizenRate || matchedSlab.interestRate) : matchedSlab.interestRate) || 0;
      } else {
        rate = Number(isSenior ? (scheme.seniorCitizenInterestRate || scheme.interestRate) : scheme.interestRate) || 0;
      }
    } else {
      rate = Number(isSenior ? (scheme.seniorCitizenInterestRate || scheme.interestRate) : scheme.interestRate) || 0;
    }

    const type = scheme.interestType || 'Simple';
    let matAmount = 0;

    if (p > 0 && totalDays > 0) {
      const r = rate;
      if (type === 'Cumulative') {
        let n = 4;
        if (scheme.interestCompoundingFrequency === 'Half-Yearly') n = 2;
        if (scheme.interestCompoundingFrequency === 'Yearly') n = 1;
        if (scheme.interestCompoundingFrequency === 'Monthly') n = 12;
        matAmount = p * Math.pow(1 + r / (n * 100), n * (totalDays / 365));
      } else if (type === 'MIS' || type === 'Monthly Interest') {
        matAmount = p;
      } else {
        matAmount = p * (1 + (r * totalDays) / (365 * 100));
      }
    }

    return {
      durationInDays: totalDays,
      interestRate: rate,
      maturityDate: maturityDateStr,
      maturityAmount: Math.round(matAmount),
    };
  };

  // Generate or Re-allocate Receipt Rows
  const generateReceiptRows = (
    count: number,
    totalAmt: number,
    scheme: FdScheme | undefined,
    baseDurType: string,
    baseDurVal: number,
    opDate: string,
    isSenior: boolean,
    existingRows?: BulkReceiptRow[],
    startAccountNo?: string
  ): BulkReceiptRow[] => {
    if (count <= 0) return [];

    const durType = (baseDurType as 'Days' | 'Months' | 'Years') || 'Months';
    const durVal = baseDurVal > 0 ? baseDurVal : 12;

    const basePerReceipt = totalAmt > 0 ? Math.floor((totalAmt / count) * 100) / 100 : 0;
    const remainder = totalAmt > 0 ? Math.round((totalAmt - basePerReceipt * (count - 1)) * 100) / 100 : 0;

    const baseAcc = startAccountNo || (existingRows && existingRows[0]?.accountNo && existingRows[0].accountNo !== 'AUTO' ? existingRows[0].accountNo : '') || nextAccountNo || suggestedAccountNo || '';
    const rows: BulkReceiptRow[] = [];

    for (let i = 0; i < count; i++) {
      const amt = i === count - 1 ? remainder : basePerReceipt;
      const existing = existingRows && existingRows[i];
      const rowDurType = (existing?.durationType as any) || durType;
      const rowDurVal = existing?.durationValue || durVal;
      
      const accNo = (existing?.accountNo && existing.accountNo !== 'AUTO')
        ? existing.accountNo
        : predictSequentialAccountNo(baseAcc, i);
      const baseLegacyNum = parseInt(String(formData.legacyAccountNumber || '').trim(), 10);
      const autoRowLegacy = !isNaN(baseLegacyNum) && baseLegacyNum > 0 ? String(baseLegacyNum + i) : (i === 0 ? (formData.legacyAccountNumber || '') : '');
      const legacyNo = existing?.legacyAccountNumber || autoRowLegacy;

      const calcs = calculateRowDetails(
        amt,
        rowDurType,
        rowDurVal,
        scheme,
        opDate,
        isSenior
      );

      rows.push({
        id: existing?.id || `receipt-${Date.now()}-${i + 1}-${Math.random().toString(36).substring(2, 7)}`,
        accountNo: accNo,
        legacyAccountNumber: legacyNo,
        depositAmount: amt,
        durationType: rowDurType,
        durationValue: rowDurVal,
        durationInDays: calcs.durationInDays,
        interestRate: calcs.interestRate,
        maturityDate: calcs.maturityDate,
        maturityAmount: calcs.maturityAmount,
      });
    }

    return rows;
  };

  // Re-sequence all rows based on row 1 or nextAccountNo
  const handleReSequenceAccountNumbers = (startNo?: string) => {
    const base = startNo || (receiptRows.length > 0 && receiptRows[0].accountNo && receiptRows[0].accountNo !== 'AUTO' ? receiptRows[0].accountNo : '') || nextAccountNo || suggestedAccountNo || '';
    if (!base || base === '---' || base === 'AUTO') return;

    setReceiptRows(prev => prev.map((row, idx) => ({
      ...row,
      accountNo: predictSequentialAccountNo(base, idx)
    })));
  };

  // Synchronize Bulk Split Amount Calculations
  const handleTotalAmountChange = (val: number | '') => {
    setTotalDepositAmount(val);
    const count = Number(splitCount) > 0 ? Number(splitCount) : (receiptRows.length > 0 ? receiptRows.length : 0);
    if (val === '' || Number(val) <= 0) {
      setAmountPerReceipt('');
      if (receiptRows.length > 0) {
        setReceiptRows(prev => prev.map(r => ({
          ...r,
          depositAmount: '' as any,
          maturityAmount: 0
        })));
      }
      return;
    }

    if (count > 0) {
      setAmountPerReceipt(Math.round((Number(val) / count) * 100) / 100);
      setReceiptRows(generateReceiptRows(
        count,
        Number(val),
        selectedScheme,
        formData.durationType,
        formData.durationValue,
        formData.openingDate,
        formData.isSeniorCitizen,
        receiptRows
      ));
    }
  };

  const handleSplitCountChange = (val: number | '') => {
    setSplitCount(val);
    if (val === '' || Number(val) <= 0) {
      setAmountPerReceipt('');
      return;
    }
    const count = Number(val);
    const total = Number(totalDepositAmount) > 0 ? Number(totalDepositAmount) : 0;
    if (total > 0) {
      setAmountPerReceipt(Math.round((total / count) * 100) / 100);
      setReceiptRows(generateReceiptRows(
        count,
        total,
        selectedScheme,
        formData.durationType,
        formData.durationValue,
        formData.openingDate,
        formData.isSeniorCitizen,
        receiptRows
      ));
    } else {
      setReceiptRows(generateReceiptRows(
        count,
        0,
        selectedScheme,
        formData.durationType,
        formData.durationValue,
        formData.openingDate,
        formData.isSeniorCitizen,
        receiptRows
      ));
    }
  };

  const handleAmountPerReceiptChange = (val: number | '') => {
    setAmountPerReceipt(val);
    if (val !== '' && totalDepositAmount !== '' && Number(val) > 0 && Number(totalDepositAmount) > 0) {
      const calculatedCount = Math.max(1, Math.round(Number(totalDepositAmount) / Number(val)));
      setSplitCount(calculatedCount);
      setReceiptRows(generateReceiptRows(
        calculatedCount,
        Number(totalDepositAmount),
        selectedScheme,
        formData.durationType,
        formData.durationValue,
        formData.openingDate,
        formData.isSeniorCitizen,
        receiptRows
      ));
    }
  };

  const handleRowAmountChange = (index: number, val: number | '') => {
    setReceiptRows(prev => {
      const updated = [...prev];
      const row = { ...updated[index] };
      row.depositAmount = val;
      const numAmt = val === '' ? 0 : Number(val);
      const calcs = calculateRowDetails(
        numAmt,
        row.durationType,
        row.durationValue,
        selectedScheme,
        formData.openingDate,
        formData.isSeniorCitizen
      );
      row.durationInDays = calcs.durationInDays;
      row.interestRate = calcs.interestRate;
      row.maturityDate = calcs.maturityDate;
      row.maturityAmount = calcs.maturityAmount;
      updated[index] = row;
      return updated;
    });
  };

  const handleRowDurationChange = (index: number, durType: 'Days' | 'Months' | 'Years', durVal: number) => {
    setReceiptRows(prev => {
      const updated = [...prev];
      const row = { ...updated[index] };
      row.durationType = durType;
      row.durationValue = durVal;
      const calcs = calculateRowDetails(
        Number(row.depositAmount) || 0,
        durType,
        durVal,
        selectedScheme,
        formData.openingDate,
        formData.isSeniorCitizen
      );
      row.durationInDays = calcs.durationInDays;
      row.interestRate = calcs.interestRate;
      row.maturityDate = calcs.maturityDate;
      row.maturityAmount = calcs.maturityAmount;
      updated[index] = row;
      return updated;
    });
  };

  const handleRowAccountNoChange = (index: number, val: string) => {
    setReceiptRows(prev => {
      const updated = [...prev];
      updated[index] = { ...updated[index], accountNo: val };
      return updated;
    });
    if (index === 0 && val && val.trim() !== '') {
      setNextAccountNo(val);
      setIsManualAccountNo(true);
    }
  };

  const handleRowLegacyNoChange = (index: number, val: string) => {
    setReceiptRows(prev => {
      const updated = [...prev];
      updated[index] = { ...updated[index], legacyAccountNumber: val };
      return updated;
    });
  };

  const handleBalanceLastReceipt = () => {
    if (receiptRows.length === 0) return;
    const target = Number(totalDepositAmount) || 0;
    const sumExceptLast = receiptRows.slice(0, -1).reduce((sum, r) => sum + (Number(r.depositAmount) || 0), 0);
    const balancedAmount = Math.max(0, Math.round((target - sumExceptLast) * 100) / 100);

    setReceiptRows(prev => {
      const updated = [...prev];
      const lastIndex = updated.length - 1;
      const lastRow = { ...updated[lastIndex] };
      lastRow.depositAmount = balancedAmount;
      const calcs = calculateRowDetails(
        balancedAmount,
        lastRow.durationType,
        lastRow.durationValue,
        selectedScheme,
        formData.openingDate,
        formData.isSeniorCitizen
      );
      lastRow.durationInDays = calcs.durationInDays;
      lastRow.interestRate = calcs.interestRate;
      lastRow.maturityDate = calcs.maturityDate;
      lastRow.maturityAmount = calcs.maturityAmount;
      updated[lastIndex] = lastRow;
      return updated;
    });
  };

  const handleDistributeEqually = () => {
    const count = receiptRows.length > 0 ? receiptRows.length : (Number(splitCount) > 0 ? Number(splitCount) : 0);
    const total = Number(totalDepositAmount) || 0;
    if (count <= 0) {
      alert('कृपया प्रथम पावत्यांची संख्या प्रविष्ट करा किंवा पावती जोडा.');
      return;
    }
    if (total <= 0) {
      alert('कृपया एकूण लक्ष्य ठेव रक्कम प्रविष्ट करा.');
      return;
    }
    const newRows = generateReceiptRows(
      count,
      total,
      selectedScheme,
      formData.durationType,
      formData.durationValue,
      formData.openingDate,
      formData.isSeniorCitizen,
      receiptRows
    );
    setReceiptRows(newRows);
  };

  const handleAddReceiptRow = () => {
    const target = Number(totalDepositAmount) || 0;
    const currentSum = receiptRows.reduce((sum, r) => sum + (Number(r.depositAmount) || 0), 0);
    const rem = Math.max(0, Math.round((target - currentSum) * 100) / 100);
    const newIndex = receiptRows.length;
    const durType = (formData.durationType as any) || 'Months';
    const durVal = formData.durationValue > 0 ? formData.durationValue : 12;

    const baseAcc = (receiptRows.length > 0 && receiptRows[0].accountNo && receiptRows[0].accountNo !== 'AUTO' ? receiptRows[0].accountNo : '') || nextAccountNo || suggestedAccountNo || '';
    const accNo = predictSequentialAccountNo(baseAcc, newIndex);

    const initialAmt = rem > 0 ? rem : ('' as any);

    const calcs = calculateRowDetails(
      Number(initialAmt) || 0,
      durType,
      durVal,
      selectedScheme,
      formData.openingDate,
      formData.isSeniorCitizen
    );

    const newRow: BulkReceiptRow = {
      id: `receipt-${Date.now()}-${newIndex + 1}-${Math.random().toString(36).substring(2, 7)}`,
      accountNo: accNo,
      legacyAccountNumber: '',
      depositAmount: initialAmt,
      durationType: durType,
      durationValue: durVal,
      durationInDays: calcs.durationInDays,
      interestRate: calcs.interestRate,
      maturityDate: calcs.maturityDate,
      maturityAmount: calcs.maturityAmount,
    };

    const nextRows = [...receiptRows, newRow];
    setReceiptRows(nextRows);
    setSplitCount(nextRows.length);
  };

  const handleDeleteReceiptRow = (index: number) => {
    const nextRows = receiptRows.filter((_, idx) => idx !== index);
    setReceiptRows(nextRows);
    setSplitCount(nextRows.length > 0 ? nextRows.length : '');
  };

  // Reconcile and Financial Balance Metrics
  const gridTotal = React.useMemo(() => {
    return receiptRows.reduce((sum, r) => sum + (Number(r.depositAmount) || 0), 0);
  }, [receiptRows]);

  const roundedGridTotal = Math.round(gridTotal * 100) / 100;

  const gridMaturityTotal = React.useMemo(() => {
    return receiptRows.reduce((sum, r) => sum + (Number(r.maturityAmount) || 0), 0);
  }, [receiptRows]);

  const targetTotal = Number(totalDepositAmount) || 0;
  const difference = Math.round((targetTotal - roundedGridTotal) * 100) / 100;
  const isDifferenceZero = Math.abs(difference) < 0.01;
  const hasInvalidRow = receiptRows.length === 0 || receiptRows.some(r => Number(r.depositAmount) <= 0);
  const isBulkSubmitDisabled = entryMode === 'bulk' && (!isDifferenceZero || hasInvalidRow);

  // Initialize receiptRows when entering bulk mode (only if user provided amount and count)
  useEffect(() => {
    if (entryMode === 'bulk' && receiptRows.length === 0) {
      const count = Number(splitCount) > 0 ? Number(splitCount) : 0;
      const total = Number(totalDepositAmount) > 0 ? Number(totalDepositAmount) : 0;
      if (count > 0 && total > 0) {
        setReceiptRows(generateReceiptRows(
          count,
          total,
          selectedScheme,
          formData.durationType,
          formData.durationValue,
          formData.openingDate,
          formData.isSeniorCitizen
        ));
      }
    }
  }, [entryMode, selectedScheme]);

  // Synchronize receiptRows with sequential numbers when nextAccountNo is fetched or updated
  useEffect(() => {
    if (entryMode === 'bulk' && nextAccountNo && nextAccountNo !== '---' && receiptRows.length > 0) {
      const hasAuto = receiptRows.some(r => !r.accountNo || r.accountNo === 'AUTO');
      if (hasAuto) {
        setReceiptRows(prev => prev.map((row, idx) => {
          if (!row.accountNo || row.accountNo === 'AUTO') {
            return {
              ...row,
              accountNo: predictSequentialAccountNo(nextAccountNo, idx)
            };
          }
          return row;
        }));
      }
    }
  }, [nextAccountNo, entryMode, receiptRows.length]);

  // Recalculate row details if scheme or senior citizen status or openingDate changes
  useEffect(() => {
    if (receiptRows.length > 0 && selectedScheme) {
      setReceiptRows(prev => prev.map(row => {
        const calcs = calculateRowDetails(
          Number(row.depositAmount) || 0,
          row.durationType,
          row.durationValue,
          selectedScheme,
          formData.openingDate,
          formData.isSeniorCitizen
        );
        return {
          ...row,
          durationInDays: calcs.durationInDays,
          interestRate: calcs.interestRate,
          maturityDate: calcs.maturityDate,
          maturityAmount: calcs.maturityAmount,
        };
      }));
    }
  }, [formData.fdSchemeID, formData.openingDate, formData.isSeniorCitizen]);

  const fetchBranches = async () => {
    try {
      const response = await api.get('/Branches');
      const raw = response.data;
      const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.value) ? raw.value : (Array.isArray(raw?.data) ? raw.data : []));
      setBranches(list);
    } catch (err) {
      console.error('Error fetching branches', err);
    }
  };

  const fetchCustomers = async () => {
    try {
      const params = new URLSearchParams(window.location.search);
      let custIdStr = params.get('customerId') || params.get('memberId');
      
      if (!custIdStr) {
        try {
          const rawBridge = sessionStorage.getItem('cbs_active_customer_transfer');
          if (rawBridge) {
            sessionStorage.removeItem('cbs_active_customer_transfer');
            const bridgeData = JSON.parse(rawBridge);
            if (bridgeData) {
              custIdStr = bridgeData.customerId ? String(bridgeData.customerId) : (bridgeData.memberId ? String(bridgeData.memberId) : null);
            }
          }
        } catch (e) {
          console.error(e);
        }
      }

      // Fast-track targeted single customer load (~20ms)
      if (custIdStr) {
        const cId = parseInt(custIdStr, 10);
        try {
          const singleRes = await api.get(`/Customers/${cId}`);
          if (singleRes.data && (singleRes.data.customerID || singleRes.data.id)) {
            const cust = singleRes.data;
            setCustomers([cust]);
            setFormData((prev) => ({ ...prev, customerID: cId, memberID: cId }));
          }
        } catch (err) {
          console.warn('Fast-track customer fetch failed, falling back', err);
        }
      }

      // Full customers list loads in background asynchronously
      api.get('/Customers?lightweight=true').then(response => {
        const raw = response.data;
        const allCusts = Array.isArray(raw) ? raw : (Array.isArray(raw?.value) ? raw.value : (Array.isArray(raw?.data) ? raw.data : []));
        setCustomers(allCusts);
        if (custIdStr && allCusts.length > 0) {
          const cId = parseInt(custIdStr, 10);
          const matchedCustomer = allCusts.find((m: any) => (m.customerID || m.memberID || m.id) === cId);
          if (matchedCustomer) {
            setFormData((prev) => ({ ...prev, customerID: cId, memberID: cId }));
          }
        }
      }).catch(err => console.error('Error fetching full customers list', err));
    } catch (err) {
      console.error('Error in fetchCustomers', err);
    }
  };

  const fetchSchemes = async (bId?: number) => {
    try {
      const activeBranch = resolveBranchIdOrFallback(user, bId !== undefined ? bId : formData.branchID, globalBranchId);
      const response = await api.get(`/FdSchemes?branchId=${activeBranch}`);
      const raw = response.data;
      const data = Array.isArray(raw) ? raw : (Array.isArray(raw?.value) ? raw.value : (Array.isArray(raw?.data) ? raw.data : []));
      setSchemes(data);
      if (data.length > 0) {
        setFormData(prev => {
          const schemeExists = data.some((s: any) => getSchemeId(s) === prev.fdSchemeID);
          if (prev.fdSchemeID === 0 || !schemeExists) {
            const firstScheme = data[0];
            const firstId = getSchemeId(firstScheme);
            const isSlab = firstScheme.schemeDurationModel === 'Slab';
            setTimeout(() => fetchNextAccountNo(activeBranch, firstId), 0);
            return {
              ...prev,
              fdSchemeID: firstId,
              durationType: isSlab ? (firstScheme.durationType || 'Days') : (firstScheme.durationType || 'Months'),
              durationValue: isSlab ? (firstScheme.slabs?.[0]?.toDays || 90) : (firstScheme.durationMonths || 12),
            };
          }
          return prev;
        });
      } else {
        setFormData(prev => ({
          ...prev,
          fdSchemeID: 0,
        }));
      }
    } catch (err) {
      console.error('Error fetching schemes', err);
    }
  };

  const fetchNextAccountNo = async (branchId: number, schemeId?: number) => {
    if (isPassingMode) return;
    setLoadingAccountNo(true);
    try {
      const activeSchemeId = schemeId !== undefined ? schemeId : formData.fdSchemeID;
      const url = activeSchemeId && activeSchemeId > 0
        ? `/FdAccounts/next-account-no/${branchId}?schemeId=${activeSchemeId}`
        : `/FdAccounts/next-account-no/${branchId}`;
      const response = await api.get(url);
      const val = typeof response.data === 'string'
        ? response.data
        : (response.data.formattedAccountNo || response.data.displayAccountNo || response.data.accountNo || response.data.nextAccountNo || '');
      const nextLegacy = response.data?.nextLegacyAccountNo ? String(response.data.nextLegacyAccountNo) : '1';
      const lastLegacy = response.data?.lastLegacyAccountNo ? String(response.data.lastLegacyAccountNo) : (parseInt(nextLegacy, 10) > 1 ? String(parseInt(nextLegacy, 10) - 1) : '0');
      setFdLegacyHint({ last: lastLegacy, next: nextLegacy });
      setSuggestedAccountNo(val);
      if (!isManualAccountNo) {
        setNextAccountNo(val);
      }
      setFormData(prev => ({
        ...prev,
        legacyAccountNumber: nextLegacy
      }));
      const baseLegInt = parseInt(nextLegacy, 10);
      if (!isNaN(baseLegInt) && baseLegInt > 0) {
        setReceiptRows(prevRows => prevRows.map((r, idx) => ({
          ...r,
          legacyAccountNumber: String(baseLegInt + idx)
        })));
      }
    } catch (err) {
      if (!isManualAccountNo) {
        setNextAccountNo('---');
      }
    } finally {
      setLoadingAccountNo(false);
    }
  };

  const fetchFdList = async (targetBranchId?: number) => {
    const bId = targetBranchId !== undefined ? targetBranchId : formData.branchID;
    setListLoading(true);
    setListError('');
    setListSuccess('');
    try {
      const params = new URLSearchParams({ excludeOpeningBalance: 'true' });
      if (bId && bId > 0) {
        params.set('branchId', String(bId));
      }
      const response = await api.get(`/FdAccounts?${params.toString()}`);
      const raw = response.data;
      const rawList = Array.isArray(raw) ? raw : (Array.isArray(raw?.value) ? raw.value : (Array.isArray(raw?.data) ? raw.data : []));
      setFdList(rawList.filter((fd: any) => !fd.isLegacyAccount));
    } catch (err) {
      console.error('Error fetching FD list', err);
    } finally {
      setListLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteConfirm) return;
    setDeleting(true);
    setListError('');
    setListSuccess('');
    try {
      await api.delete(`/FdAccounts/${deleteConfirm.id}`);
      setListSuccess(`✅ खाते '${deleteConfirm.accountNo}' यशस्वीरित्या डिलीट (Delete) केले.`);
      setDeleteConfirm(null);
    if (!isPassingMode && view === 'list') { fetchFdList(formData.branchID); }
      fetchNextAccountNo(formData.branchID);
    } catch (err: any) {
      const msg = err.response?.data?.message || err.response?.data || err.message || 'Delete करताना त्रुटी आली.';
      setListError(typeof msg === 'string' ? msg : JSON.stringify(msg));
      setDeleteConfirm(null);
    } finally {
      setDeleting(false);
    }
  };

  // Dynamic Maturity & Slabs calculations with ROUND UP (nearest whole rupee)
  useEffect(() => {
    const selected = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === Number(formData.fdSchemeID));
    if (!selected) {
      setCalcData({
        interestRate: 0,
        durationMonths: 0,
        durationValue: 0,
        durationType: 'Months',
        durationInDays: 0,
        matchedSlab: null,
        interestType: '',
        maturityDate: '',
        maturityAmount: 0,
        isPeriodicPayout: false,
        monthlyInterestAmount: 0,
        totalInterestPayout: 0,
        totalBenefitAmount: 0,
      });
      return;
    }

    const durType = formData.durationType || (selected.durationType ?? 'Months');
    const durVal = Number(formData.durationValue) > 0 ? Number(formData.durationValue) : (Number(selected.durationMonths) || 12);
    const type = selected.interestType || 'Simple';
    const opDate = new Date(formData.openingDate);

    let maturityDateStr = '';
    let totalDays = 0;

    if (!isNaN(opDate.getTime()) && durVal > 0) {
      const targetDate = new Date(opDate);
      if (durType === 'Days') {
        targetDate.setDate(targetDate.getDate() + durVal);
        totalDays = durVal;
      } else if (durType === 'Years') {
        targetDate.setFullYear(targetDate.getFullYear() + durVal);
        totalDays = Math.round((targetDate.getTime() - opDate.getTime()) / (1000 * 60 * 60 * 24));
      } else {
        // Months
        const targetMonth = targetDate.getMonth() + durVal;
        const targetDay = targetDate.getDate();
        targetDate.setMonth(targetMonth);
        if (targetDate.getDate() !== targetDay) {
          targetDate.setDate(0);
        }
        totalDays = Math.round((targetDate.getTime() - opDate.getTime()) / (1000 * 60 * 60 * 24));
      }
      maturityDateStr = targetDate.toISOString().split('T')[0];
    }

    // Rate Resolution from Slabs or Fixed
    let rate = 0;
    let matchedSlab: any = null;

    const selectedSlabs = Array.isArray(selected.slabs) ? selected.slabs : [];
    if (selected.schemeDurationModel === 'Slab' && selectedSlabs.length > 0) {
      matchedSlab = selectedSlabs.find((s: any) => totalDays >= Number(s.fromDays) && totalDays <= Number(s.toDays) && s.isActive !== false);
      if (matchedSlab) {
        rate = Number(formData.isSeniorCitizen ? (matchedSlab.seniorCitizenRate || matchedSlab.interestRate) : matchedSlab.interestRate) || 0;
      } else {
        rate = Number(formData.isSeniorCitizen ? (selected.seniorCitizenInterestRate || selected.interestRate) : selected.interestRate) || 0;
      }
    } else {
      rate = Number(formData.isSeniorCitizen ? (selected.seniorCitizenInterestRate || selected.interestRate) : selected.interestRate) || 0;
    }

    const isMis = type === 'MIS' || type === 'Monthly Interest';
    let matAmount = 0;
    let monthlyInt = 0;
    let totalPeriodicInt = 0;
    let totalBenefit = 0;

    const currentDepositAmt = entryMode === 'bulk'
      ? (Number(amountPerReceipt) || 0)
      : (Number(formData.depositAmount) || 0);

    const p = currentDepositAmt;
    if (p > 0 && totalDays > 0) {
      const r = rate;
      if (type === 'Cumulative') {
        let n = 4;
        if (selected.interestCompoundingFrequency === 'Half-Yearly') n = 2;
        if (selected.interestCompoundingFrequency === 'Yearly') n = 1;
        if (selected.interestCompoundingFrequency === 'Monthly') n = 12;
        matAmount = p * Math.pow(1 + r / (n * 100), n * (totalDays / 365));
        totalPeriodicInt = Math.round(matAmount - p);
        totalBenefit = Math.round(matAmount);
      } else if (isMis) {
        matAmount = p; // Principal returned at maturity
        monthlyInt = Math.round((p * r) / 1200);
        const monthsCount = durType === 'Months' 
          ? durVal 
          : (durType === 'Years' ? durVal * 12 : Math.max(1, Math.round(totalDays / 30.416)));
        totalPeriodicInt = monthlyInt * monthsCount;
        totalBenefit = p + totalPeriodicInt;
      } else {
        matAmount = p * (1 + (r * totalDays) / (365 * 100));
        totalPeriodicInt = Math.round(matAmount - p);
        totalBenefit = Math.round(matAmount);
      }
    }

    setCalcData({
      interestRate: rate,
      durationMonths: Math.round(totalDays / 30.416),
      durationValue: durVal,
      durationType: durType,
      durationInDays: totalDays,
      matchedSlab: matchedSlab,
      interestType: type,
      maturityDate: maturityDateStr,
      maturityAmount: Math.round(matAmount),
      isPeriodicPayout: isMis,
      monthlyInterestAmount: monthlyInt,
      totalInterestPayout: totalPeriodicInt,
      totalBenefitAmount: totalBenefit,
    });
  }, [formData.depositAmount, formData.fdSchemeID, formData.durationType, formData.durationValue, formData.openingDate, formData.isSeniorCitizen, entryMode, amountPerReceipt, schemes]);

  // Active customer details for schedule modal
  const activeCustId = formData.customerID || formData.memberID;
  const currentCust = (Array.isArray(customers) ? customers : []).find((c: any) => (c.customerID || c.memberID || c.id) === Number(activeCustId));
  const activeCustomerName = currentCust 
    ? `${currentCust.firstName || ''} ${currentCust.middleName || ''} ${currentCust.lastName || ''}`.replace(/\s+/g, ' ').trim() || currentCust.name || currentCust.label || 'ठेवीदार'
    : 'ठेवीदार';
  const activeCustomerCode = currentCust?.memberCode || currentCust?.code || '';
  const activeCustomerCif = currentCust?.cifNo || currentCust?.cif || '';

  // Generate real-time interest schedule
  const scheduleSummary = React.useMemo(() => {
    const currentDepositAmt = entryMode === 'bulk'
      ? (Number(amountPerReceipt) || 0)
      : (Number(formData.depositAmount) || 0);

    return generateFdInterestSchedule({
      depositAmount: currentDepositAmt,
      interestRate: calcData.interestRate,
      openingDate: formData.openingDate,
      maturityDate: calcData.maturityDate,
      schemeType: calcData.interestType,
      compoundingFrequency: selectedScheme?.interestCompoundingFrequency || 'Quarterly',
      targetMaturityAmount: calcData.maturityAmount,
    });
  }, [
    entryMode,
    amountPerReceipt,
    formData.depositAmount,
    calcData.interestRate,
    formData.openingDate,
    calcData.maturityDate,
    calcData.interestType,
    selectedScheme?.interestCompoundingFrequency,
    calcData.maturityAmount
  ]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement> | any) => {
    const { name, value, type, checked } = e.target;
    let val: any = value;
    if (type === 'checkbox') {
      val = checked;
    } else if (name === 'depositAmount' || name === 'durationValue') {
      val = value === '' ? '' : value;
    } else if (name.endsWith('ID') || name === 'branchID' || name === 'fdSchemeID' || name === 'customerID' || name === 'memberID') {
      val = value === '' ? '' : (parseInt(value, 10) || 0);
    }

    // Auto-update duration defaults & next account / legacy number when changing scheme
    if (name === 'fdSchemeID') {
      const schemeId = parseInt(value, 10) || 0;
      if (schemeId > 0) {
        fetchNextAccountNo(formData.branchID, schemeId);
      }
      const s = (Array.isArray(schemes) ? schemes : []).find((sc: any) => getSchemeId(sc) === schemeId);
      if (s) {
        const isSlab = s.schemeDurationModel === 'Slab';
        setFormData(prev => ({
          ...prev,
          fdSchemeID: schemeId,
          durationType: isSlab ? (s.durationType || 'Days') : (s.durationType || 'Months'),
          durationValue: isSlab ? (s.slabs?.[0]?.toDays || 90) : (s.durationMonths || 12),
        }));
        return;
      }
    }

    setFormData((prev) => ({
      ...prev,
      [name]: val,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaveSuccessModal(null);

    const activeCustId = formData.customerID || formData.memberID;
    if (!activeCustId || activeCustId === 0) { setError('कृपया खातेदार निवडा.'); return; }
    if (formData.fdSchemeID === 0) { setError('कृपया ठेव योजना निवडा.'); return; }
    if (entryMode === 'single' && duplicateLegacyInfo?.isDuplicate) {
      const dupMsg = duplicateLegacyInfo.message || `⚠️ जुना पावती क्र. '${formData.legacyAccountNumber}' या योजनेत आधीच खाते क्र. ${duplicateLegacyInfo.accountNo} साठी वापरलेला आहे!`;
      setError(dupMsg);
      alert(dupMsg);
      return;
    }
    if (paymentMode === 'Bank' && (!bankAccountLedgerID || bankAccountLedgerID <= 0)) {
      setError('बँक व्यवहारासाठी बँक जी.एल. खाते (Bank GL Account) निवडणे बंधनकारक आहे.');
      return;
    }
    if (paymentMode === 'Transfer') {
      if (selectedSavingAccountID === 0) {
        setError('कृपया वर्ग करण्यासाठी खातेदाराचे बचत खाते निवडा.');
        return;
      }
      const requiredTotal = entryMode === 'bulk' ? (Number(totalDepositAmount) || 0) : (parseFloat(formData.depositAmount as any) || 0);
      const selectedSb = (Array.isArray(customerSavingsAccounts) ? customerSavingsAccounts : []).find(a => (a.savingAccountID || a.savingAccountId) === selectedSavingAccountID);
      if (selectedSb) {
        const curBal = Number(selectedSb.currentBalance ?? 0);
        const lienAmt = Number(selectedSb.lienAmount ?? 0);
        const minBal = Number(selectedSb.minimumBalance ?? 0);
        const availBal = Math.max(0, curBal - lienAmt - minBal);
        if (requiredTotal > availBal) {
          setError(`अपुऱ्या वर्गपात्र शिल्लकेमुळे बचत खात्यातून वर्ग करता येणार नाही! निवडलेल्या बचत खात्यात (किमान शिल्लक ₹${minBal.toLocaleString('en-IN', { minimumFractionDigits: 2 })} व तारण ₹${lienAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })} वगळून) फक्त ₹${availBal.toLocaleString('en-IN', { minimumFractionDigits: 2 })} वर्गपात्र शिल्लक आहे (हवी असलेली एकूण रक्कम ₹${requiredTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}).`);
          return;
        }
      }
    }

    setLoading(true);
    try {
      const selectedCust = (Array.isArray(customers) ? customers : []).find((c: any) => (c.customerID || c.memberID || c.id) === Number(activeCustId));
      const resolvedCustId = Number(selectedCust?.customerID || selectedCust?.id || activeCustId);

      if (entryMode === 'single') {
        const depAmt = parseFloat(formData.depositAmount as any) || 0;
        if (depAmt <= 0) { setError('ठेव रक्कम ० पेक्षा जास्त असावी.'); setLoading(false); return; }

        const payload = {
          ...formData,
          customerID: resolvedCustId,
          memberID: resolvedCustId,
          depositAmount: depAmt,
          durationType: calcData.durationType,
          durationValue: calcData.durationValue,
          durationInDays: calcData.durationInDays,
          accountNo: (nextAccountNo && nextAccountNo.trim() !== '---') ? nextAccountNo.trim() : 'AUTO',
          legacyAccountNumber: formData.legacyAccountNumber ? formData.legacyAccountNumber.trim() : null,
          interestRate: calcData.interestRate,
          maturityDate: calcData.maturityDate,
          maturityAmount: calcData.maturityAmount,
          paymentMode: paymentMode,
          bankAccountLedgerID: paymentMode === 'Bank' ? bankAccountLedgerID : null,
          chequeNo: paymentMode === 'Bank' ? chequeNo : null,
          chequeDate: paymentMode === 'Bank' && chequeDate ? chequeDate : null,
          savingAccountID: paymentMode === 'Transfer' ? selectedSavingAccountID : null,
          isAutoRenewable: formData.isAutoRenewable,
          autoRenewalOption: formData.autoRenewalOption,
          maxAutoRenewalCycles: formData.maxAutoRenewalCycles,
        };

        const response = await api.post('/FdAccounts', payload);
        const createdNo = response.data.accountNo;
        const matchedCust = customers.find((c: any) => Number(c.customerID) === Number(resolvedCustId));
        const customerFullName = matchedCust
          ? [matchedCust.firstName, matchedCust.middleName, matchedCust.lastName].filter(Boolean).join(' ').trim()
          : '';
        const matchedScheme = schemes.find((s) => Number(s.fdSchemeID) === Number(formData.fdSchemeID));
        const schemeName = matchedScheme ? `${matchedScheme.schemeName}${matchedScheme.schemeCode ? ` (${matchedScheme.schemeCode})` : ''}` : '';
        const legacyNo = formData.legacyAccountNumber ? formData.legacyAccountNumber.trim() : '';

        setSaveSuccessModal({
          title: 'मुदत ठेव खाते यशस्वीरित्या उघडले!',
          details: [
            ...(customerFullName ? [{ label: 'खातेदार', value: customerFullName }] : []),
            ...(schemeName ? [{ label: 'योजना', value: schemeName }] : []),
            { label: 'पावती क्र.', value: String(createdNo || ''), mono: true },
            ...(legacyNo ? [{ label: 'जुना पावती क्र.', value: legacyNo, mono: true }] : []),
          ],
          amountLabel: 'ठेव रक्कम',
          amountValue: `₹${depAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
          secondaryAmountLabel: Number(calcData.maturityAmount) > 0 ? 'मुदतपूर्ती' : undefined,
          secondaryAmountValue:
            Number(calcData.maturityAmount) > 0
              ? `₹${Number(calcData.maturityAmount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
              : undefined,
        });

      } else {
        // BULK SPLIT MODE
        const totalAmt = Number(totalDepositAmount) || 0;
        const count = receiptRows.length;
        const perReceipt = receiptRows.length > 0 ? (Number(receiptRows[0].depositAmount) || 0) : 0;

        if (totalAmt <= 0) { setError('एकूण ठेव रक्कम ० पेक्षा जास्त असावी.'); setLoading(false); return; }
        if (count <= 0) { setError('पावत्यांची यादी रिकामी असू शकत नाही.'); setLoading(false); return; }
        if (!isDifferenceZero) {
          setError(`एकूण ठेव रक्कम (₹${totalAmt.toLocaleString('en-IN')}) आणि ग्रिडमधील पावत्यांची बेरीज (₹${roundedGridTotal.toLocaleString('en-IN')}) जुळत नाही. तफावत: ₹${difference.toLocaleString('en-IN')}.`);
          setLoading(false);
          return;
        }
        if (hasInvalidRow) {
          setError('ग्रिडमधील प्रत्येक पावतीची ठेव रक्कम ० पेक्षा जास्त असणे बंधनकारक आहे.');
          setLoading(false);
          return;
        }

        const bulkPayload = {
          branchID: formData.branchID,
          customerID: resolvedCustId,
          fdSchemeID: formData.fdSchemeID,
          openingDate: formData.openingDate,
          totalAmount: totalAmt,
          splitCount: count,
          amountPerReceipt: perReceipt,
          durationType: calcData.durationType,
          durationValue: calcData.durationValue,
          nomineeName: formData.nomineeName,
          nomineeRelation: formData.nomineeRelation,
          remarks: formData.remarks,
          isSeniorCitizen: formData.isSeniorCitizen,
          startAccountNo: (nextAccountNo && nextAccountNo.trim() !== '---') ? nextAccountNo.trim() : null,
          legacyAccountNumber: formData.legacyAccountNumber ? formData.legacyAccountNumber.trim() : null,
          paymentMode: paymentMode,
          bankAccountLedgerID: paymentMode === 'Bank' ? bankAccountLedgerID : null,
          chequeNo: paymentMode === 'Bank' ? chequeNo : null,
          chequeDate: paymentMode === 'Bank' && chequeDate ? chequeDate : null,
          savingAccountID: paymentMode === 'Transfer' ? selectedSavingAccountID : null,
          isAutoRenewable: formData.isAutoRenewable,
          autoRenewalOption: formData.autoRenewalOption,
          maxAutoRenewalCycles: formData.maxAutoRenewalCycles,
          receipts: receiptRows.map(r => ({
            accountNo: r.accountNo && r.accountNo.trim() !== 'AUTO' ? r.accountNo.trim() : null,
            legacyAccountNumber: r.legacyAccountNumber ? r.legacyAccountNumber.trim() : null,
            depositAmount: Number(r.depositAmount) || 0,
            durationType: r.durationType,
            durationValue: Number(r.durationValue) || 12,
          }))
        };

        try {
          const response = await api.post('/FdAccounts/BulkCreate', bulkPayload);
          const matchedCust = customers.find((c: any) => Number(c.customerID) === Number(resolvedCustId));
          const customerFullName = matchedCust
            ? [matchedCust.firstName, matchedCust.middleName, matchedCust.lastName].filter(Boolean).join(' ').trim()
            : '';
          const matchedScheme = schemes.find((s) => Number(s.fdSchemeID) === Number(formData.fdSchemeID));
          const schemeName = matchedScheme ? `${matchedScheme.schemeName}${matchedScheme.schemeCode ? ` (${matchedScheme.schemeCode})` : ''}` : '';

          setSaveSuccessModal({
            title: 'मुदत ठेव पावत्या यशस्वीरित्या उघडल्या!',
            subtitle: response.data?.message || undefined,
            details: [
              ...(customerFullName ? [{ label: 'खातेदार', value: customerFullName }] : []),
              ...(schemeName ? [{ label: 'योजना', value: schemeName }] : []),
              { label: 'एकूण पावत्या', value: String(count), mono: true },
            ],
            amountLabel: 'एकूण ठेव रक्कम',
            amountValue: `₹${totalAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
          });
          fetchNextAccountNo(formData.branchID);
        if (!isPassingMode && view === 'list') { fetchFdList(formData.branchID); }
        } catch (bulkErr: any) {
          const errMsg = bulkErr.response?.data?.message || bulkErr.response?.data || bulkErr.message || 'बल्क पावत्या सेव्ह करताना त्रुटी आली.';
          setError(typeof errMsg === 'string' ? errMsg : JSON.stringify(errMsg));
        }
      }

      setFormData((prev) => ({
        ...prev,
        customerID: 0, memberID: 0, isSeniorCitizen: false, openingDate: activeBusinessDate,
        depositAmount: '' as any,
        legacyAccountNumber: '',
        nomineeName: '',
        nomineeRelation: '',
        remarks: 'नवीन मुदत ठेव खाते उघडले (New FD Opened)',
      }));
      setTotalDepositAmount('');
      setSplitCount('');
      setAmountPerReceipt('');
      setReceiptRows([]);
      setChequeNo('');
      setChequeDate('');
      setIsManualAccountNo(false);
      fetchNextAccountNo(formData.branchID);
    if (!isPassingMode && view === 'list') { fetchFdList(formData.branchID); }
      if (activeCustId > 0 && paymentMode === 'Transfer') {
        fetchCustomerSavingsAccounts(activeCustId);
      }

    } catch (err: any) {
      console.error(err);
      if (err.response?.data) {
        if (typeof err.response.data === 'string') setError(err.response.data);
        else if (err.response.data.title) setError(err.response.data.title);
        else if (err.response.data.message) setError(err.response.data.message);
        else setError(JSON.stringify(err.response.data));
      } else {
        setError(err.message || 'खाते उघडताना त्रुटी आली.');
      }
    } finally {
      setLoading(false);
    }
  };

  const labelClass = 'block text-xs font-bold text-gray-700 mb-1';
  const inputClass = 'w-full text-xs border border-gray-300 rounded px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary bg-white shadow-sm transition-all';

  const filteredList = fdList.filter((fd: any) =>
    fd.accountNo?.toLowerCase().includes(listSearch.toLowerCase()) ||
    fd.legacyAccountNumber?.toLowerCase().includes(listSearch.toLowerCase()) ||
    (fd.customerName || fd.memberName)?.toLowerCase().includes(listSearch.toLowerCase()) ||
    (fd.cifNo || fd.memberCode)?.toLowerCase().includes(listSearch.toLowerCase()) ||
    fd.schemeName?.toLowerCase().includes(listSearch.toLowerCase())
  );

  const formatCurrency = (amount: number) =>
    `₹ ${Math.round(amount || 0).toLocaleString('en-IN')}`;

  // Standard Indian Core Banking Date Format DD/MM/YYYY
  const formatDate = (dateStr: string) => {
    if (!dateStr) return '-';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  };

  const getStatusColor = (status: string) => {
    if (status === 'Active') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (status === 'Matured') return 'bg-amber-50 text-amber-700 border-amber-200';
    if (status === 'Closed') return 'bg-slate-100 text-slate-600 border-slate-200';
    return 'bg-amber-50 text-[#9A3412] border-amber-200';
  };

  const formatCustomerLabel = (m: any) => {
    const nameParts = [m.firstName, m.middleName, m.lastName].filter(Boolean);
    let fullName = nameParts.join(' ').trim();
    if (!fullName) {
      const engParts = [m.firstNameEng, m.middleNameEng, m.lastNameEng].filter(Boolean);
      fullName = engParts.join(' ').trim();
    }
    if (!fullName) fullName = `खातेदार ID: ${m.customerID || m.memberID || m.id}`;

    const cifStr = m.cifNo ? `CIF: ${m.cifNo}` : '';
    const codeStr = m.memberCode ? `कोड: ${m.memberCode}` : '';
    const oldNo = m.oldMemberCode || m.legacyMemberNo || m.legacyCustomerNo;
    const oldNoStr = oldNo ? `जुना नं: ${oldNo}` : '';

    const details = [cifStr, codeStr, oldNoStr].filter(Boolean).join(' | ');
    return details ? `${fullName} (${details})` : fullName;
  };

  const handleResetForm = () => {
    setFormData((prev) => ({
      ...prev,
      customerID: 0,
      memberID: 0,
      isSeniorCitizen: false,
      openingDate: activeBusinessDate,
      depositAmount: '' as any,
      legacyAccountNumber: '',
      nomineeName: '',
      nomineeRelation: '',
      remarks: 'नवीन मुदत ठेव खाते उघडले (New FD Opened)',
      isAutoRenewable: false,
    }));
    setTotalDepositAmount('');
    setSplitCount('');
    setAmountPerReceipt('');
    setReceiptRows([]);
    setChequeNo('');
    setChequeDate('');
    setSelectedSavingAccountID(0);
    setCustomerSavingsAccounts([]);
    setIsManualAccountNo(false);
    setError('');
    setShowInlineSchedule(false);
    fetchNextAccountNo(formData.branchID);
  };

  const activeBranchObj = (Array.isArray(branches) ? branches : []).find(
    (b: any) => Number(b.branchID) === Number(formData.branchID)
  );
  const effectiveDepositAmount =
    entryMode === 'bulk'
      ? Number(roundedGridTotal || 0)
      : parseFloat(String(formData.depositAmount || 0)) || 0;
  const effectiveMaturityAmount =
    entryMode === 'bulk'
      ? Number(gridMaturityTotal || 0)
      : Number(calcData.maturityAmount || 0);
  const totalExpectedInterest = calcData.isPeriodicPayout
    ? Math.max(0, Number(calcData.totalBenefitAmount || 0) - effectiveDepositAmount)
    : Math.max(0, effectiveMaturityAmount - effectiveDepositAmount);

  const fmtAmt = (n: number) =>
    Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const paymentModeLabel =
    paymentMode === 'Cash'
      ? 'रोख (Cash)'
      : paymentMode === 'Bank'
      ? 'बँक ट्रान्सफर (Bank)'
      : 'बचत खात्यातून वर्ग (Transfer)';

  const openingVoucherPreview = React.useMemo(() => {
    if (!selectedScheme || effectiveDepositAmount <= 0) return [];
    const safeLedgers = Array.isArray(allLedgers) ? allLedgers : [];
    const findLedgerName = (id: any) => {
      const numId = Number(id || 0);
      if (!numId) return '';
      const found = safeLedgers.find((l: any) => Number(l.ledgerID ?? l.id) === numId);
      return found ? String(found.ledgerName || found.name || '') : '';
    };

    let debitName = 'रोख खाते (Cash on Hand)';
    if (paymentMode === 'Cash') {
      const cashName = findLedgerName(activeBranchObj?.defaultCashLedgerID);
      if (cashName) debitName = cashName;
    } else if (paymentMode === 'Bank') {
      const bankName = findLedgerName(bankAccountLedgerID);
      debitName = bankName || 'बँक जी.एल. खाते (निवडा)';
    } else if (paymentMode === 'Transfer') {
      const sbAcc = customerSavingsAccounts.find(
        (a: any) => Number(a.savingAccountID || a.savingAccountId) === Number(selectedSavingAccountID)
      );
      debitName = sbAcc
        ? `बचत खाते - ${sbAcc.accountNo}`
        : 'बचत ठेव खाते (निवडा)';
    }

    const schemeAny = selectedScheme as any;
    const creditLedgerName =
      findLedgerName(schemeAny.depositLedgerID || schemeAny.principalLedgerID || schemeAny.schemeLedgerID) ||
      `${selectedScheme.schemeName} (मुदत ठेव खाते)`;

    return [
      { drCr: 'Dr' as const, ledgerName: debitName, amount: effectiveDepositAmount },
      { drCr: 'Cr' as const, ledgerName: creditLedgerName, amount: effectiveDepositAmount },
    ];
  }, [
    selectedScheme,
    effectiveDepositAmount,
    allLedgers,
    paymentMode,
    activeBranchObj?.defaultCashLedgerID,
    bankAccountLedgerID,
    customerSavingsAccounts,
    selectedSavingAccountID,
  ]);

  const ctrlClass =
    'w-full h-8 text-xs border border-gray-300 rounded-sm px-2 bg-white text-slate-900 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 disabled:bg-slate-100 disabled:text-slate-600';
  const segBase =
    'h-7 px-2.5 text-[11px] font-bold border-y border-r first:border-l first:rounded-l-sm last:rounded-r-sm flex items-center justify-center gap-1 cursor-pointer transition-colors select-none whitespace-nowrap';
  const segOn = 'bg-primary text-white border-primary shadow-2xs';
  const segOff = 'bg-white text-slate-700 border-gray-300 hover:bg-slate-50';
  const hasSummaryPreview = Boolean(selectedScheme || activeCustomerName || effectiveDepositAmount > 0);
  const submitDisabled = loading || (entryMode === 'bulk' && isBulkSubmitDisabled);

  return (
    <div className="p-1.5 max-w-7xl mx-auto bg-gray-50 min-h-screen font-sans pb-4 space-y-2 text-xs">

      {/* 1. STANDARD CBS TOP HEADER BANNER (Matching FdWithdrawalMaturity Standard: border-b-2 border-primary) */}
      <div className="bg-white px-3.5 py-2 rounded-sm shadow-xs border border-gray-200 border-b-2 border-primary flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded-sm bg-primary/10 border border-primary/20 text-primary">
            <Landmark className="w-4 h-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-sm font-bold text-gray-900 leading-tight">
                नवीन मुदत ठेव खाते अर्ज (New FD Account Opening)
              </h1>
              {isHOUser ? (
                <div className="inline-flex items-center gap-1 bg-slate-50 border border-gray-300 rounded-sm px-1.5 py-0.5">
                  <Building2 className="w-3 h-3 text-primary" />
                  <select
                    name="branchID"
                    value={formData.branchID}
                    onChange={handleChange}
                    disabled={isPassingMode}
                    className="text-[11px] font-bold text-gray-800 bg-transparent focus:outline-none cursor-pointer disabled:cursor-not-allowed"
                    title="मुदत ठेव शाखा निवडा"
                  >
                    {(Array.isArray(branches) ? branches : []).map((b: any) => (
                      <option key={b.branchID} value={b.branchID}>
                        {b.branchName}{b.branchCode ? ` (${b.branchCode})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-primary/10 border border-primary/20 text-primary text-[10.5px] font-bold">
                  <Building2 className="w-3 h-3" />
                  <span>{activeBranchObj?.branchName || user?.branchName || 'मुख्य शाखा'}</span>
                </span>
              )}
            </div>
            <p className="text-[10.5px] text-gray-500">
              नवीन मुदत ठेव खाते नोंदणी, ऑटो-इंटरेस्ट कॅल्क्युलेशन आणि पावती जनरेशन
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {view === 'form' && calcData.maturityAmount > 0 && (
            <button
              type="button"
              onClick={() => setIsScheduleModalOpen(true)}
              className="px-2.5 py-1 rounded-sm bg-primary/10 hover:bg-primary hover:text-white text-primary border border-primary/25 text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
              title="सविस्तर तिमाही/मासिक व्याज तक्ता व वेळापत्रक पहा"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>व्याज वेळापत्रक</span>
              {scheduleSummary?.periods && scheduleSummary.periods.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-sm bg-white/90 text-primary font-mono text-[10px] font-bold border border-primary/20">
                  {scheduleSummary.periods.length}
                </span>
              )}
            </button>
          )}

          {!isPassingMode ? (
            <>
              <button
                type="button"
                onClick={() => setView('form')}
                className={`px-2.5 py-1 rounded-sm text-[11px] font-bold border transition-colors flex items-center gap-1.5 cursor-pointer shadow-2xs ${
                  view === 'form'
                    ? 'bg-primary text-white border-primary'
                    : 'bg-white hover:bg-slate-50 text-gray-700 border-gray-300'
                }`}
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                <span>नवीन अर्ज</span>
              </button>
              <button
                type="button"
                onClick={() => setView('list')}
                className={`px-2.5 py-1 rounded-sm text-[11px] font-bold border transition-colors flex items-center gap-1.5 cursor-pointer shadow-2xs ${
                  view === 'list'
                    ? 'bg-primary text-white border-primary'
                    : 'bg-white hover:bg-slate-50 text-gray-700 border-gray-300'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>सर्व मुदत ठेव खाती</span>
                <span
                  className={`px-1.5 py-0.2 rounded-sm font-mono text-[10px] font-bold ${
                    view === 'list'
                      ? 'bg-white/20 text-white'
                      : 'bg-primary/10 text-primary'
                  }`}
                >
                  {fdList.length}
                </span>
              </button>
            </>
          ) : (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>तपासणी मोड (Checker)</span>
            </span>
          )}

          <button
            type="button"
            onClick={() => {
              fetchNextAccountNo(formData.branchID);
              if (view === 'list' && !isPassingMode) {
                fetchFdList(formData.branchID);
              }
            }}
            className="p-1.5 rounded-sm bg-white hover:bg-slate-50 text-gray-700 border border-gray-300 transition-colors cursor-pointer shadow-2xs"
            title="माहिती ताजी करा (Refresh)"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-primary ${loading || listLoading || loadingAccountNo ? 'animate-spin' : ''}`} />
          </button>

          {onClose && <CbsFormCloseButton onClose={onClose} variant="light" className="w-7 h-7 rounded-sm" />}
        </div>
      </div>

      {/* Passing Mode Maker-Checker Verification Strip (Matching FdWithdrawalMaturity Standard) */}
      {isPassingMode && (
        <div className="p-2.5 bg-amber-50/90 border border-amber-300 border-l-4 border-l-amber-600 rounded-sm shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="p-1.5 rounded-sm bg-amber-100 text-amber-800 border border-amber-300">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <div className="font-bold text-xs text-amber-950 flex flex-wrap items-center gap-2">
                  <span>मुदत ठेव पावती व्हाउचर तपासणी (Maker-Checker Passing)</span>
                  <span className="bg-amber-200/80 text-amber-900 text-[10px] px-2 py-0.5 rounded-sm font-bold border border-amber-300">
                    फक्त वाचन (Read-Only)
                  </span>
                </div>
                <div className="text-[11px] text-amber-900 flex flex-wrap items-center gap-3 mt-0.5">
                  <span>
                    व्हाउचर क्र.: <strong className="font-mono">{passingVoucherData?.voucherNo || voucherId || '-'}</strong>
                  </span>
                  <span>
                    रक्कम:{' '}
                    <strong className="font-mono text-emerald-800">
                      ₹{fmtAmt(Number(passingVoucherData?.totalAmount ?? formData.depositAmount ?? 0))}
                    </strong>
                  </span>
                  <span>
                    तारीख:{' '}
                    <strong className="font-mono">
                      {passingVoucherData?.voucherDate
                        ? formatDate(passingVoucherData.voucherDate)
                        : formatDate(formData.openingDate)}
                    </strong>
                  </span>
                  <span>
                    स्थिती:{' '}
                    <strong className="bg-amber-200/70 text-amber-950 px-1.5 py-0.2 rounded-sm text-[10px]">
                      {passingVoucherData?.status || 'Pending'}
                    </strong>
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => (onNavigate ? onNavigate('voucher-posting') : (window.location.href = '/?tab=voucher-posting'))}
                className="bg-white hover:bg-slate-100 text-gray-700 border border-gray-300 text-[11px] font-bold px-2.5 py-1 rounded-sm transition-colors flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>मागे जा</span>
              </button>
              <button
                type="button"
                onClick={() => setRejectModalOpen(true)}
                disabled={passingActionLoading}
                className="bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold px-2.5 py-1 rounded-sm transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>रिजेक्ट करा</span>
              </button>
              <button
                type="button"
                onClick={handlePassVoucher}
                disabled={passingActionLoading}
                className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3 py-1 rounded-sm shadow-2xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle className="w-3.5 h-3.5" />
                <span>{passingActionLoading ? 'पास होत आहे...' : 'व्हाउचर पास करा (Approve)'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Error Alert Strip */}
      {error && (
        <div className="bg-red-50 border border-red-200 border-l-4 border-l-red-500 text-red-800 text-xs px-3 py-2 rounded-sm font-medium flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError('')} className="text-red-700 hover:text-red-950 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ==================== FORM VIEW: 12-COLUMN CBS SPLIT WORKSPACE ==================== */}
      {view === 'form' && (
        <form onSubmit={handleSubmit}>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-start">
            {/* ================= LEFT 8 COLUMNS: FD OPENING ENTRY CARD ================= */}
            <div className="lg:col-span-8 bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary flex flex-col overflow-visible">
              <fieldset disabled={isPassingMode} className="min-w-0 p-3.5 space-y-3">
                {/* STEP 1: FD Scheme (5 cols) + Depositor Lookup (7 cols) */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <div className="md:col-span-5">
                    <label className="block text-[11px] font-bold text-primary mb-0.5 flex items-center gap-1">
                      <Layers className="w-3 h-3 text-primary" />
                      <span>१. मुदत ठेव योजना (FD Scheme) <span className="text-rose-600">*</span></span>
                    </label>
                    <select
                      name="fdSchemeID"
                      value={formData.fdSchemeID}
                      onChange={handleChange}
                      required
                      className={`${ctrlClass} font-semibold cursor-pointer ${
                        Number(formData.fdSchemeID) > 0 ? 'bg-primary/5 border-primary text-primary font-bold' : ''
                      }`}
                    >
                      <option value="0">--- योजना निवडा ---</option>
                      {filterSchemesForBranch(schemes, formData.branchID).map((s: any) => {
                        const durationInfo = s.schemeDurationModel === 'Slab'
                          ? 'स्लॅब आधारित'
                          : `${s.durationMonths} महिने`;
                        const rateInfo = s.interestRate ? `@ ${s.interestRate}%` : '';
                        const codeInfo = s.schemeCode ? `(${s.schemeCode})` : '';
                        return (
                          <option key={getSchemeId(s)} value={getSchemeId(s)}>
                            {s.schemeName} {codeInfo} - {durationInfo} {rateInfo}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div className="md:col-span-7">
                    <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                      २. ठेवीदार खातेदार निवडा (Customer / CIF) <span className="text-rose-600">*</span>
                    </label>
                    <div className="relative z-30">
                      <CustomerSearchSelect
                        customers={customers}
                        value={formData.customerID ? Number(formData.customerID) : (formData.memberID ? Number(formData.memberID) : '')}
                        onChange={(val) => {
                          const numVal = val ? Number(val) : 0;
                          setFormData((prev) => ({ ...prev, customerID: numVal, memberID: numVal }));
                        }}
                        placeholder="-- खातेदार (CIF / नाव / मोबाईलने शोधा) --"
                        isDisabled={isPassingMode}
                        controlHeight={32}
                      />
                    </div>
                  </div>
                </div>

                {/* Active Depositor & Inline Receipt No / Mode Selector Strip (Teal Highlight) */}
                <div className="px-3 py-2 bg-teal-50/70 rounded-sm border border-teal-200 border-l-4 border-l-primary flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    {activeCustomerName ? (
                      <>
                        <span className="font-extrabold text-gray-900 text-[12.5px] truncate">
                          {activeCustomerName}
                        </span>
                        {activeCustomerCif && (
                          <span className="px-1.5 py-0.5 rounded-sm bg-white border border-teal-300 text-[#5A1A14] font-mono text-[10.5px] font-bold">
                            CIF: {activeCustomerCif}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-[11px] text-slate-600 font-semibold">
                        नवीन ठेव पावतीसाठी वर योजना व खातेदार निवडा
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10.5px] font-bold text-gray-700 whitespace-nowrap">
                        पावती क्र. <span className="text-rose-600">*</span>:
                      </span>
                      {loadingAccountNo ? (
                        <span className="text-[11px] text-primary font-semibold animate-pulse">तयार होत आहे...</span>
                      ) : (
                        <>
                          <input
                            type="text"
                            value={nextAccountNo}
                            onChange={(e) => {
                              const val = e.target.value;
                              setNextAccountNo(val);
                              setIsManualAccountNo(true);
                              if (entryMode === 'bulk') {
                                handleReSequenceAccountNumbers(val);
                              }
                            }}
                            placeholder="001-401-..."
                            className="w-40 h-7 font-mono font-bold text-primary bg-white border border-primary/35 rounded-sm px-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary shadow-2xs"
                          />
                          {isManualAccountNo && suggestedAccountNo && (
                            <button
                              type="button"
                              onClick={() => {
                                setNextAccountNo(suggestedAccountNo);
                                setIsManualAccountNo(false);
                                if (entryMode === 'bulk') {
                                  handleReSequenceAccountNumbers(suggestedAccountNo);
                                }
                              }}
                              title="सिस्टीमने सुचवलेला पुढील क्रमांक पूर्ववत करा"
                              className="h-7 text-[10px] px-1.5 bg-white hover:bg-slate-100 border border-slate-300 rounded-sm text-slate-700 font-bold cursor-pointer"
                            >
                              ↺
                            </button>
                          )}
                        </>
                      )}
                    </div>

                    {!isPassingMode && (
                      <div className="flex">
                        <button
                          type="button"
                          onClick={() => setEntryMode('single')}
                          className={`${segBase} ${entryMode === 'single' ? segOn : segOff}`}
                        >
                          एकेरी (Single)
                        </button>
                        <button
                          type="button"
                          onClick={() => setEntryMode('bulk')}
                          className={`${segBase} ${entryMode === 'bulk' ? segOn : segOff}`}
                        >
                          ✨ बल्क स्प्लिट
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* STEP 2: Deposit Amount, Duration, Legacy No & Options Sub-Panel */}
                <div className="p-2.5 bg-slate-50/75 rounded-sm border border-gray-200 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-gray-200/80">
                    <span className="text-[11px] font-bold text-primary">
                      ३. ठेव रक्कम, कालावधी व मुदत तपशील (Deposit &amp; Duration)
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {selectedScheme && (
                        <span className="text-[10px] font-bold text-primary bg-primary/10 border border-primary/20 px-2 py-0.5 rounded-sm">
                          {selectedScheme.schemeDurationModel === 'Slab'
                            ? `स्लॅब आधारित (${selectedScheme.slabs?.length || 0} स्लॅब्स) • ${selectedScheme.interestType}`
                            : `निश्चित मुदत: ${selectedScheme.durationMonths} महिने • ${selectedScheme.interestType}`}
                        </span>
                      )}
                      {calcData.isPeriodicPayout && (
                        <span className="text-[10px] font-bold text-emerald-900 bg-emerald-100 border border-emerald-300 px-1.5 py-0.5 rounded-sm">
                          ⚡ MIS
                        </span>
                      )}
                    </div>
                  </div>

                  {entryMode === 'single' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-12 gap-2.5 items-start">
                      <div className="md:col-span-3">
                        <div className="flex items-center justify-between mb-0.5">
                          <label className="text-[11px] font-bold text-gray-700">
                            उघडल्याची तारीख <span className="text-rose-600">*</span>
                          </label>
                          <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-700 bg-emerald-50 px-1 py-0.2 rounded-sm border border-emerald-200">
                            <Lock size={9} /> लॉक
                          </span>
                        </div>
                        <CbsDateInput
                          name="openingDate"
                          value={formData.openingDate || activeBusinessDate}
                          onChange={handleChange}
                          required
                          disabled
                          readOnly
                          className={`${ctrlClass} !bg-slate-100 !text-slate-800 cursor-not-allowed select-none font-semibold font-mono`}
                        />
                      </div>

                      <div className="md:col-span-3">
                        <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                          ठेव रक्कम (₹) <span className="text-rose-600">*</span>
                        </label>
                        <input
                          type="number"
                          name="depositAmount"
                          value={formData.depositAmount}
                          onChange={handleChange}
                          onFocus={(e) => e.target.select()}
                          required
                          placeholder="उदा. 50,000"
                          className={`${ctrlClass} font-bold text-primary font-mono`}
                        />
                      </div>

                      <div className="md:col-span-3">
                        {selectedScheme?.schemeDurationModel === 'Slab' ? (
                          <>
                            <div className="flex items-center justify-between mb-0.5">
                              <label className="text-[11px] font-bold text-gray-700">
                                कालावधी <span className="text-rose-600">*</span>
                              </label>
                              <span className="text-[10px] text-primary font-semibold font-mono">
                                ({calcData.durationInDays || 0} दि.)
                              </span>
                            </div>
                            <div className="flex gap-1">
                              <input
                                type="number"
                                name="durationValue"
                                value={formData.durationValue}
                                onChange={handleChange}
                                onFocus={(e) => e.target.select()}
                                required
                                min="1"
                                className="w-1/2 h-8 border border-gray-300 rounded-sm px-1.5 text-xs font-bold text-center focus:outline-none focus:ring-1 focus:ring-primary/30 focus:border-primary bg-white font-mono"
                                placeholder="संख्या"
                              />
                              <select
                                name="durationType"
                                value={formData.durationType}
                                onChange={handleChange}
                                className="w-1/2 h-8 border border-gray-300 rounded-sm px-1 text-xs bg-white font-medium focus:outline-none focus:ring-1 focus:ring-primary/30 focus:border-primary"
                              >
                                <option value="Days">दिवस</option>
                                <option value="Months">महिने</option>
                                <option value="Years">वर्षे</option>
                              </select>
                            </div>
                          </>
                        ) : (
                          <>
                            <label className="block text-[11px] font-bold text-gray-700 mb-0.5">कालावधी (Duration)</label>
                            <input
                              type="text"
                              value={selectedScheme ? `${selectedScheme.durationMonths} महिने (${calcData.durationInDays || 0} दि.)` : 'योजना निवडा'}
                              readOnly
                              className={`${ctrlClass} !bg-slate-100 !text-slate-700 cursor-not-allowed font-medium`}
                            />
                          </>
                        )}
                      </div>

                      <div className="md:col-span-3">
                        <div className="flex items-center justify-between gap-1 mb-0.5">
                          <label className="text-[11px] font-bold text-gray-700 truncate">जुना पावती क्र.</label>
                          <span
                            className="text-[9px] bg-amber-100 text-amber-900 border border-amber-300 px-1 py-0.2 rounded-sm font-bold whitespace-nowrap shrink-0"
                            title="योजनेतील मागील शेवटच्या जुन्या पावती क्रमांकावरून पुढील क्रमांक सुचवला आहे."
                          >
                            शेवटचा: {fdLegacyHint.last} | {fdLegacyHint.next}
                          </span>
                        </div>
                        <input
                          type="text"
                          name="legacyAccountNumber"
                          value={formData.legacyAccountNumber}
                          onChange={handleChange}
                          placeholder="उदा. 45"
                          className={`w-full h-8 border rounded-sm px-2 text-xs font-mono font-bold focus:outline-none focus:ring-1 ${
                            duplicateLegacyInfo?.isDuplicate
                              ? 'border-red-500 bg-red-50 text-red-900 focus:ring-red-400'
                              : 'border-amber-300 bg-amber-50/40 text-slate-900 focus:ring-primary/30 focus:border-primary'
                          }`}
                        />
                        {duplicateLegacyInfo?.isDuplicate && (
                          <span className="text-[10px] text-red-600 font-bold block mt-0.5 leading-tight">
                            ⚠️ खाते क्र. {duplicateLegacyInfo.accountNo} ({duplicateLegacyInfo.customerName}) साठी वापरलेला!
                          </span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {/* Compact Bulk Split Controls */}
                      <div className="grid grid-cols-2 md:grid-cols-12 gap-2 items-end bg-white p-2 rounded-sm border border-primary/20">
                        <div className="md:col-span-2">
                          <label className="block text-[10.5px] font-bold text-gray-700 mb-0.5">तारीख <span className="text-rose-600">*</span></label>
                          <CbsDateInput
                            name="openingDate"
                            value={formData.openingDate}
                            onChange={handleChange}
                            required
                            className={ctrlClass}
                          />
                        </div>
                        <div className="md:col-span-3">
                          <label className="block text-[10.5px] font-bold text-gray-700 mb-0.5">
                            एकूण लक्ष्य ठेव (₹) <span className="text-rose-600">*</span>
                          </label>
                          <input
                            type="number"
                            value={totalDepositAmount}
                            onChange={(e) => handleTotalAmountChange(e.target.value === '' ? '' : parseFloat(e.target.value))}
                            placeholder="उदा. 1,00,000"
                            required
                            className={`${ctrlClass} border-primary/40 font-black text-primary font-mono`}
                          />
                        </div>
                        <div className="md:col-span-1">
                          <label className="block text-[10.5px] font-bold text-gray-700 mb-0.5">संख्या *</label>
                          <input
                            type="number"
                            value={splitCount}
                            onChange={(e) => handleSplitCountChange(e.target.value === '' ? '' : parseInt(e.target.value, 10))}
                            placeholder="5"
                            required
                            min="1"
                            max="50"
                            className={`${ctrlClass} font-black text-center font-mono px-1`}
                          />
                        </div>
                        <div className="md:col-span-3">
                          <label className="block text-[10.5px] font-bold text-gray-700 mb-0.5">डिफॉल्ट कालावधी</label>
                          <div className="flex gap-1">
                            <input
                              type="number"
                              name="durationValue"
                              value={formData.durationValue}
                              onChange={(e) => {
                                handleChange(e);
                                const val = parseInt(e.target.value, 10) || 12;
                                setReceiptRows(prev => prev.map(r => {
                                  const calcs = calculateRowDetails(
                                    Number(r.depositAmount) || 0,
                                    r.durationType,
                                    val,
                                    selectedScheme,
                                    formData.openingDate,
                                    formData.isSeniorCitizen
                                  );
                                  return {
                                    ...r,
                                    durationValue: val,
                                    durationInDays: calcs.durationInDays,
                                    interestRate: calcs.interestRate,
                                    maturityDate: calcs.maturityDate,
                                    maturityAmount: calcs.maturityAmount
                                  };
                                }));
                              }}
                              onFocus={(e) => e.target.select()}
                              min="1"
                              className="w-1/2 h-8 border border-gray-300 rounded-sm px-1 text-xs font-bold text-center bg-white focus:outline-none focus:ring-1 focus:ring-primary/30"
                            />
                            <select
                              name="durationType"
                              value={formData.durationType}
                              onChange={(e) => {
                                handleChange(e);
                                const t = e.target.value as any;
                                setReceiptRows(prev => prev.map(r => {
                                  const calcs = calculateRowDetails(
                                    Number(r.depositAmount) || 0,
                                    t,
                                    r.durationValue,
                                    selectedScheme,
                                    formData.openingDate,
                                    formData.isSeniorCitizen
                                  );
                                  return {
                                    ...r,
                                    durationType: t,
                                    durationInDays: calcs.durationInDays,
                                    interestRate: calcs.interestRate,
                                    maturityDate: calcs.maturityDate,
                                    maturityAmount: calcs.maturityAmount
                                  };
                                }));
                              }}
                              className="w-1/2 h-8 border border-gray-300 rounded-sm px-1 text-xs bg-white font-medium focus:outline-none focus:ring-1 focus:ring-primary/30"
                            >
                              <option value="Days">दिवस</option>
                              <option value="Months">महिने</option>
                              <option value="Years">वर्षे</option>
                            </select>
                          </div>
                        </div>
                        <div className="col-span-2 md:col-span-3 flex items-center gap-1">
                          <button
                            type="button"
                            onClick={handleDistributeEqually}
                            className="flex-1 h-8 bg-primary/10 hover:bg-primary/15 text-primary border border-primary/30 px-1.5 rounded-sm text-[10.5px] font-bold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                            title="एकूण रक्कम सर्व पावत्यांमध्ये समान वाटा"
                          >
                            <span>समान</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleBalanceLastReceipt}
                            className="flex-1 h-8 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 px-1.5 rounded-sm text-[10.5px] font-bold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                            title="उर्वरित तफावत शेवटच्या पावतीमध्ये आपोआप ॲडजस्ट करा"
                          >
                            <span>ॲडजस्ट</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleAddReceiptRow}
                            className="h-8 bg-primary hover:opacity-90 text-white px-2 rounded-sm text-[10.5px] font-bold flex items-center gap-0.5 cursor-pointer whitespace-nowrap"
                            title="नवीन पावती जोडा"
                          >
                            <span>+ जोडा</span>
                          </button>
                        </div>
                      </div>

                      {/* Scrollable Bulk Receipt Grid */}
                      <div className="max-h-60 overflow-y-auto overflow-x-auto border border-gray-200 rounded-sm bg-white">
                        <table className="w-full text-left text-[11px] border-collapse leading-tight whitespace-nowrap">
                          <thead className="sticky top-0 z-10 bg-[#5A1A14] text-amber-50 font-bold text-[10.5px]">
                            <tr>
                              <th className="py-1.5 px-2 text-center w-8">#</th>
                              <th className="py-1.5 px-2">
                                <div className="flex items-center gap-1.5">
                                  <span>पावती / खाते क्र.</span>
                                  <button
                                    type="button"
                                    onClick={() => handleReSequenceAccountNumbers()}
                                    title="पहिल्या पावती क्रमांकावरून पुढील सर्व पावत्या सलग करा"
                                    className="text-[9px] px-1.5 py-0.2 bg-white/15 hover:bg-white/25 text-amber-100 border border-amber-200/40 rounded-sm font-bold cursor-pointer"
                                  >
                                    ⚡ सलग
                                  </button>
                                </div>
                              </th>
                              <th className="py-1.5 px-2">जुना क्र.</th>
                              <th className="py-1.5 px-2 text-right">ठेव (₹) *</th>
                              <th className="py-1.5 px-2">कालावधी</th>
                              <th className="py-1.5 px-2 text-center">दर %</th>
                              <th className="py-1.5 px-2 text-center">मुदतपूर्ती दि.</th>
                              <th className="py-1.5 px-2 text-right">मुदतपूर्ती (₹)</th>
                              <th className="py-1.5 px-2 text-center w-10">✕</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-amber-100">
                            {receiptRows.length === 0 ? (
                              <tr>
                                <td colSpan={9} className="text-center py-6 text-slate-500 bg-slate-50/60">
                                  <p className="text-xs font-bold text-slate-700">सध्या कोणतीही पावती तयार केलेली नाही.</p>
                                  <p className="text-[11px] text-slate-500 mt-0.5">
                                    वर <strong className="text-primary">एकूण लक्ष्य ठेव</strong> व <strong className="text-primary">संख्या</strong> प्रविष्ट करा किंवा <strong className="text-primary">+ जोडा</strong> क्लिक करा.
                                  </p>
                                </td>
                              </tr>
                            ) : (
                              receiptRows.map((row, idx) => (
                                <tr key={row.id} className="hover:bg-primary/5 transition-colors">
                                  <td className="py-1 px-2 text-center font-bold text-slate-500 bg-slate-50/50">{idx + 1}</td>
                                  <td className="py-1 px-1.5">
                                    <input
                                      type="text"
                                      value={row.accountNo}
                                      onChange={(e) => handleRowAccountNoChange(idx, e.target.value)}
                                      placeholder={predictSequentialAccountNo(nextAccountNo, idx)}
                                      className="w-36 border border-primary/30 rounded-sm px-1.5 py-0.5 text-[11px] font-mono font-bold text-primary bg-primary/5 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                                    />
                                  </td>
                                  <td className="py-1 px-1.5">
                                    <input
                                      type="text"
                                      value={row.legacyAccountNumber}
                                      onChange={(e) => handleRowLegacyNoChange(idx, e.target.value)}
                                      placeholder="45"
                                      className="w-16 border border-slate-200 rounded-sm px-1.5 py-0.5 text-[11px] font-mono text-slate-800 bg-white focus:outline-none focus:ring-1 focus:ring-primary"
                                    />
                                  </td>
                                  <td className="py-1 px-1.5 text-right">
                                    <input
                                      type="number"
                                      value={row.depositAmount}
                                      onChange={(e) => handleRowAmountChange(idx, e.target.value === '' ? '' : parseFloat(e.target.value))}
                                      onFocus={(e) => e.target.select()}
                                      min="1"
                                      step="1"
                                      placeholder="0"
                                      className={`w-24 border rounded-sm px-1.5 py-0.5 text-[11px] text-right font-black focus:outline-none focus:ring-1 focus:ring-primary font-mono ${
                                        Number(row.depositAmount) <= 0
                                          ? 'border-red-400 bg-red-50 text-red-700'
                                          : 'border-primary/30 bg-primary/5 text-primary'
                                      }`}
                                    />
                                  </td>
                                  <td className="py-1 px-1.5">
                                    <div className="flex gap-1 items-center">
                                      <input
                                        type="number"
                                        value={row.durationValue}
                                        onChange={(e) => handleRowDurationChange(idx, row.durationType, parseInt(e.target.value, 10) || 1)}
                                        onFocus={(e) => e.target.select()}
                                        min="1"
                                        className="w-12 border border-slate-200 rounded-sm px-1 py-0.5 text-[11px] text-center font-bold bg-white focus:outline-none"
                                      />
                                      <select
                                        value={row.durationType}
                                        onChange={(e) => handleRowDurationChange(idx, e.target.value as any, row.durationValue)}
                                        className="border border-slate-200 rounded-sm px-1 py-0.5 text-[10px] bg-white text-slate-700 focus:outline-none"
                                      >
                                        <option value="Days">दि.</option>
                                        <option value="Months">म.</option>
                                        <option value="Years">व.</option>
                                      </select>
                                    </div>
                                  </td>
                                  <td className="py-1 px-1.5 text-center">
                                    <span className="px-1.5 py-0.2 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-sm font-bold font-mono text-[10.5px]">
                                      {row.interestRate}%
                                    </span>
                                  </td>
                                  <td className="py-1 px-1.5 text-center font-mono text-slate-700 text-[10.5px]">
                                    {row.maturityDate ? new Date(row.maturityDate).toLocaleDateString('en-GB') : '-'}
                                  </td>
                                  <td className="py-1 px-2 text-right font-extrabold text-emerald-900 font-mono text-[11px]">
                                    ₹{Number(row.maturityAmount || 0).toLocaleString('en-IN')}
                                  </td>
                                  <td className="py-1 px-1.5 text-center">
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteReceiptRow(idx)}
                                      className="text-slate-400 hover:text-rose-600 p-0.5 cursor-pointer"
                                      title="ही पावती काढून टाका"
                                    >
                                      <Trash2 className="w-3.5 h-3.5 inline" />
                                    </button>
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                          <tfoot className="bg-slate-100 font-bold border-t-2 border-slate-300 text-slate-800 sticky bottom-0">
                            <tr>
                              <td colSpan={3} className="py-1.5 px-2 text-right text-[10.5px]">ग्रिड बेरीज:</td>
                              <td className="py-1.5 px-2 text-right font-black text-primary font-mono text-[11px]">
                                ₹{fmtAmt(roundedGridTotal)}
                              </td>
                              <td colSpan={3} className="py-1.5 px-2 text-right text-[10.5px] text-slate-600">एकूण मुदतपूर्ती:</td>
                              <td className="py-1.5 px-2 text-right font-extrabold text-emerald-950 font-mono text-[11px]">
                                ₹{gridMaturityTotal.toLocaleString('en-IN')}
                              </td>
                              <td></td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Compact Options Toggle Row: Senior Citizen & Auto-Renewal */}
                  <div className="pt-2 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <label className="inline-flex items-center gap-1.5 font-semibold text-gray-800 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        name="isSeniorCitizen"
                        checked={formData.isSeniorCitizen}
                        onChange={handleChange}
                        className="w-3.5 h-3.5 accent-primary rounded-sm cursor-pointer"
                      />
                      <span>👴 ज्येष्ठ नागरिक (Senior Citizen) सवलत लागू करा</span>
                    </label>

                    <label className="inline-flex items-center gap-1.5 font-bold text-primary cursor-pointer select-none">
                      <input
                        type="checkbox"
                        name="isAutoRenewable"
                        checked={formData.isAutoRenewable}
                        onChange={handleChange}
                        className="w-3.5 h-3.5 accent-primary rounded-sm cursor-pointer"
                      />
                      <RefreshCw className="w-3 h-3" />
                      <span>स्वयंचलित नूतनीकरण (Auto-Renewal) लागू करा</span>
                    </label>
                  </div>

                  {/* Expandable Auto-Renewal Sub-Box (Rendered ONLY when checked) */}
                  {formData.isAutoRenewable && (
                    <div className="p-2.5 bg-white rounded-sm border border-amber-300 border-l-4 border-l-primary grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
                      <div className="md:col-span-5">
                        <label className="block text-[10.5px] font-bold text-gray-700 mb-0.5">
                          नूतनीकरण पर्याय (Renewal Mode) <span className="text-rose-600">*</span>
                        </label>
                        <select
                          name="autoRenewalOption"
                          value={formData.autoRenewalOption}
                          onChange={handleChange}
                          className={`${ctrlClass} font-bold border-primary/30 bg-primary/5`}
                        >
                          <option value="PrincipalPlusInterest">मुद्दल + जमा व्याज (Full Roll)</option>
                          <option value="PrincipalOnly">फक्त मुद्दल (Interest to SB)</option>
                        </select>
                      </div>
                      <div className="md:col-span-3">
                        <label className="block text-[10.5px] font-bold text-gray-700 mb-0.5">
                          कमाल मर्यादा (वेळा)
                        </label>
                        <input
                          type="number"
                          name="maxAutoRenewalCycles"
                          min={1}
                          max={10}
                          value={formData.maxAutoRenewalCycles || 3}
                          onChange={handleChange}
                          className={`${ctrlClass} text-center font-bold font-mono`}
                        />
                      </div>
                      <div className="md:col-span-4 text-[10px] text-slate-600 bg-primary/5 p-2 rounded-sm border border-primary/15 leading-snug">
                        ℹ️ <b>RBI नियम:</b> मुदतपूर्ती दिवशी प्रचलित व्याजदराने ऑटो-रिन्यू होईल (१४ दिवस रिव्हर्सल मुदत).
                      </div>
                    </div>
                  )}
                </div>

                {/* STEP 3: Payment Mode, Nominee, GL Reflection & Remarks */}
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                    <div className="md:col-span-4">
                      <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                        ४. भरणा पद्धत (Payment Mode) <span className="text-rose-600">*</span>
                      </label>
                      <select
                        value={paymentMode}
                        onChange={(e: any) => {
                          const nextMode = e.target.value;
                          setPaymentMode(nextMode);
                          if (nextMode !== 'Bank') {
                            setBankAccountLedgerID(0);
                          } else if (bankAccountLedgerID === 0 && bankLedgers.length === 1) {
                            setBankAccountLedgerID(bankLedgers[0].ledgerID);
                          }
                        }}
                        className={`${ctrlClass} font-bold text-primary cursor-pointer`}
                      >
                        <option value="Cash">💵 रोख (Cash)</option>
                        <option value="Bank">🏦 बँक ट्रान्सफर / चेक (Bank)</option>
                        <option value="Transfer">🔄 बचत खात्यातून वर्ग (Transfer)</option>
                      </select>
                    </div>

                    <div className="md:col-span-4">
                      <label className="block text-[11px] font-bold text-gray-700 mb-0.5">वारसदाराचे नाव (Nominee Name)</label>
                      <input
                        type="text"
                        name="nomineeName"
                        value={formData.nomineeName}
                        onChange={handleChange}
                        placeholder="वारसदाराचे नाव"
                        className={ctrlClass}
                      />
                    </div>

                    <div className="md:col-span-4">
                      <label className="block text-[11px] font-bold text-gray-700 mb-0.5">वारसदाराशी नाते (Relation)</label>
                      <select
                        name="nomineeRelation"
                        value={formData.nomineeRelation}
                        onChange={handleChange}
                        className={ctrlClass}
                      >
                        <option value="">-- नाते निवडा --</option>
                        <option value="स्वतः (Self)">स्वतः (Self)</option>
                        <option value="पती (Husband)">पती (Husband)</option>
                        <option value="पत्नी (Wife)">पत्नी (Wife)</option>
                        <option value="मुलगा (Son)">मुलगा (Son)</option>
                        <option value="मुलगी (Daughter)">मुलगी (Daughter)</option>
                        <option value="वडील (Father)">वडील (Father)</option>
                        <option value="आई (Mother)">आई (Mother)</option>
                        <option value="भाऊ (Brother)">भाऊ (Brother)</option>
                        <option value="बहीण (Sister)">बहीण (Sister)</option>
                      </select>
                    </div>
                  </div>

                  {/* GL Reflection Sub-Panel (Matching FdWithdrawalMaturity Standard) */}
                  <div className="p-2.5 bg-slate-50/90 rounded-sm border border-gray-200 border-l-4 border-l-primary">
                    {paymentMode === 'Cash' && (
                      <CashLedgerReflectBadge
                        branchId={formData.branchID}
                        transactionType="Deposit"
                        customTitle="ठेव जमा होणारे रोख खाते (Cash Deposit Ledger)"
                        className="!py-1.5 !px-2"
                      />
                    )}

                    {paymentMode === 'Bank' && (
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                        <div className="md:col-span-6">
                          <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                            बँक जी.एल. खाते निवडा (Bank GL Account) <span className="text-rose-600">*</span>
                          </label>
                          <BankLedgerSelect
                            ledgers={allLedgers}
                            value={bankAccountLedgerID}
                            onChange={(id) => setBankAccountLedgerID(id)}
                            disabled={isPassingMode}
                            hideLabel
                            showCountBadge
                          />
                        </div>
                        <div className="md:col-span-3">
                          <label className="block text-[11px] font-bold text-gray-700 mb-0.5">धनादेश / UTR क्र.</label>
                          <input
                            type="text"
                            value={chequeNo}
                            onChange={(e) => setChequeNo(e.target.value)}
                            placeholder="Cheque / UTR क्र."
                            className={`${ctrlClass} font-mono font-bold`}
                          />
                        </div>
                        <div className="md:col-span-3">
                          <label className="block text-[11px] font-bold text-gray-700 mb-0.5">धनादेश दिनांक</label>
                          <CbsDateInput
                            value={chequeDate}
                            onChange={(e) => setChequeDate(e.target.value)}
                            className={ctrlClass}
                          />
                        </div>
                      </div>
                    )}

                    {paymentMode === 'Transfer' && (
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="text-[11px] font-bold text-gray-700">
                            खातेदाराचे बचत खाते निवडा (SB Account for Transfer) <span className="text-rose-600">*</span>
                          </label>
                          {selectedSavingAccountID > 0 && effectiveDepositAmount > 0 && (
                            <span className="text-[10.5px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.2 rounded-sm font-mono">
                              वर्ग होणारी रक्कम: ₹{fmtAmt(effectiveDepositAmount)}
                            </span>
                          )}
                        </div>
                        {customerSavingsAccounts.length > 0 ? (
                          <select
                            value={selectedSavingAccountID}
                            onChange={(e) => setSelectedSavingAccountID(parseInt(e.target.value, 10) || 0)}
                            required
                            className={`${ctrlClass} border-emerald-300 bg-emerald-50 font-bold text-emerald-950`}
                          >
                            {customerSavingsAccounts.map((acc: any) => {
                              const accId = acc.savingAccountID || acc.savingAccountId;
                              const bal = Number(acc.currentBalance ?? 0);
                              const minBal = Number(acc.minimumBalance ?? 0);
                              const lienAmt = Number(acc.lienAmount ?? 0);
                              const availBal = Math.max(0, bal - lienAmt - minBal);
                              return (
                                <option key={accId} value={accId}>
                                  {acc.accountNo} - {acc.customerName || acc.memberName || 'बचत खाते'} | शिल्लक: ₹{bal.toLocaleString('en-IN', { minimumFractionDigits: 2 })} | वर्गपात्र: ₹{availBal.toLocaleString('en-IN', { minimumFractionDigits: 2 })} (किमान: ₹{minBal.toFixed(0)})
                                </option>
                              );
                            })}
                          </select>
                        ) : (
                          <div className="h-8 px-2.5 bg-amber-50 border border-amber-200 rounded-sm text-amber-800 text-[11px] font-semibold flex items-center justify-between">
                            <span>⚠️ या खातेदाराचे कोणतेही बचत खाते उघडलेले नाही!</span>
                            <span className="text-[10px] text-amber-700">कृपया रोख किंवा बँक पर्याय वापरा.</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Remarks Row */}
                  <div>
                    <label className="block text-[11px] font-bold text-gray-700 mb-0.5">तपशील / शेरा (Remarks)</label>
                    <input
                      type="text"
                      name="remarks"
                      value={formData.remarks}
                      onChange={handleChange}
                      placeholder="उदा. नवीन मुदत ठेव खाते उघडले..."
                      className={ctrlClass}
                    />
                  </div>
                </div>

                {/* Optional Inline Interest Schedule Table (Matching FdWithdrawalMaturity Standard) */}
                {showInlineSchedule && scheduleSummary && scheduleSummary.periods?.length > 0 && (
                  <div className="border border-gray-200 rounded-sm bg-white overflow-hidden">
                    <div className="px-3 py-1.5 bg-slate-50 border-b border-gray-200 flex items-center justify-between">
                      <span className="text-[11px] font-bold text-primary flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5" />
                        कालावधीनिहाय व्याज आकारणी वेळापत्रक ({scheduleSummary.periods.length} टप्पे)
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowInlineSchedule(false)}
                        className="text-gray-400 hover:text-gray-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="max-h-48 overflow-y-auto">
                      <table className="w-full border-collapse text-[11px] leading-tight">
                        <thead className="bg-[#5A1A14] text-amber-50 text-[10px] uppercase font-bold sticky top-0">
                          <tr>
                            <th className="px-2 py-1 text-left">टप्पा</th>
                            <th className="px-2 py-1 text-center">कालावधी</th>
                            <th className="px-2 py-1 text-center">दिवस</th>
                            <th className="px-2 py-1 text-right">आरंभी (₹)</th>
                            <th className="px-2 py-1 text-right">व्याज (₹)</th>
                            <th className="px-2 py-1 text-right">अंतिम (₹)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-amber-100">
                          {scheduleSummary.periods.map((q, idx) => (
                            <tr key={idx} className="hover:bg-slate-50">
                              <td className="px-2 py-1 font-semibold text-slate-800">{q.periodLabel}</td>
                              <td className="px-2 py-1 text-center text-slate-600">
                                {q.fromDate} ते {q.toDate}
                              </td>
                              <td className="px-2 py-1 text-center font-mono">{q.days}</td>
                              <td className="px-2 py-1 text-right font-mono">{fmtAmt(q.openingBalance)}</td>
                              <td className="px-2 py-1 text-right font-mono font-semibold text-primary">
                                {fmtAmt(q.interestAmount)}
                              </td>
                              <td className="px-2 py-1 text-right font-mono font-semibold text-slate-900">
                                {fmtAmt(q.closingBalance)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </fieldset>

              {/* Horizontal Footer Action Bar (Matching FdWithdrawalMaturity Standard) */}
              <div className="px-3.5 py-2.5 bg-slate-50/70 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {entryMode === 'bulk' && isBulkSubmitDisabled ? (
                    <span className="px-2.5 py-1 rounded-sm bg-rose-50 border border-rose-300 text-rose-800 text-[11px] font-bold">
                      {hasInvalidRow
                        ? '⛔ सर्व पावत्यांची रक्कम ० पेक्षा जास्त असणे आवश्यक आहे.'
                        : `⛔ ताळेबंद तफावत: ₹${fmtAmt(Math.abs(difference))} (०.०० करा)`}
                    </span>
                  ) : effectiveDepositAmount > 0 ? (
                    <>
                      <span className="px-2.5 py-1 rounded-sm bg-white border border-gray-200 text-gray-800 font-semibold">
                        मुद्दल: <b className="font-mono">₹{fmtAmt(effectiveDepositAmount)}</b>
                      </span>
                      <span className="px-2.5 py-1 rounded-sm bg-amber-50 border border-amber-200 text-amber-950 font-semibold">
                        दर: <b className="font-mono text-[#7C2418]">{calcData.interestRate}%</b>
                      </span>
                      <span className="px-2.5 py-1 rounded-sm bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
                        {calcData.isPeriodicPayout ? 'दरमहा:' : 'मुदतपूर्ती:'}{' '}
                        <b className="font-mono text-emerald-700">
                          ₹{fmtAmt(calcData.isPeriodicPayout ? calcData.monthlyInterestAmount : effectiveMaturityAmount)}
                        </b>
                      </span>
                    </>
                  ) : (
                    <span className="text-[11px] text-gray-500">
                      खाते उघडण्यासाठी योजना, ठेवीदार व रक्कम प्रविष्ट करा.
                    </span>
                  )}
                </div>

                {isPassingMode ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {calcData.maturityAmount > 0 && (
                      <button
                        type="button"
                        onClick={() => setIsScheduleModalOpen(true)}
                        className="px-3 py-1.5 rounded-sm bg-white hover:bg-slate-50 text-gray-700 border border-gray-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Calendar className="w-3.5 h-3.5 text-primary" />
                        <span>वेळापत्रक</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setRejectModalOpen(true)}
                      disabled={passingActionLoading}
                      className="px-3 py-1.5 rounded-sm bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>रिजेक्ट करा</span>
                    </button>
                    <button
                      type="button"
                      onClick={handlePassVoucher}
                      disabled={passingActionLoading}
                      className="px-4 py-1.5 rounded-sm bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle className="w-3.5 h-3.5" />
                      <span>{passingActionLoading ? 'पास होत आहे...' : 'व्हाउचर पास करा (Approve)'}</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleResetForm}
                      className="px-3 py-1.5 rounded-sm bg-white hover:bg-slate-50 text-gray-700 border border-gray-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <PlusCircle className="w-3.5 h-3.5 text-gray-600" />
                      <span>नवीन नोंद</span>
                    </button>

                    {calcData.maturityAmount > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowInlineSchedule((prev) => !prev)}
                        className="px-3 py-1.5 rounded-sm bg-white hover:bg-slate-50 text-primary border border-primary/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        <span>{showInlineSchedule ? 'वेळापत्रक लपवा' : 'वेळापत्रक'}</span>
                      </button>
                    )}

                    <button
                      type="submit"
                      disabled={submitDisabled}
                      className={`px-5 py-1.5 rounded-sm text-xs font-bold shadow-xs flex items-center gap-1.5 transition-all ${
                        submitDisabled
                          ? 'bg-slate-300 text-slate-500 cursor-not-allowed'
                          : 'bg-primary hover:opacity-90 text-white cursor-pointer'
                      }`}
                    >
                      {loading ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>जतन होत आहे...</span>
                        </>
                      ) : (
                        <>
                          <Save className="w-3.5 h-3.5" />
                          <span>
                            {entryMode === 'bulk'
                              ? `बल्क पावत्या सेव्ह करा (${receiptRows.length})`
                              : 'मुदत ठेव खाते उघडा (Open FD)'}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* ================= RIGHT 4 COLUMNS: STICKY FD SUMMARY & VOUCHER PREVIEW PANEL ================= */}
            <div className="lg:col-span-4 space-y-2.5 lg:sticky lg:top-2">
              <div className="bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary flex flex-col overflow-hidden">
                {/* Right Card Top Strip */}
                <div className="px-3.5 py-2 bg-teal-50/70 border-b border-teal-200/70 flex items-center justify-between gap-2">
                  <span className="border-l-4 border-primary pl-2 text-primary font-bold text-xs">
                    मुदत ठेव तपशील व गणना (FD Summary)
                  </span>
                  <div className="flex items-center gap-1">
                    {calcData.isPeriodicPayout && (
                      <span className="px-1.5 py-0.5 rounded-sm text-[9.5px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-300">
                        MIS
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded-sm text-[10px] font-bold bg-white text-primary border border-primary/25">
                      {entryMode === 'bulk' ? `बल्क (${receiptRows.length})` : 'एकेरी'}
                    </span>
                  </div>
                </div>

                {hasSummaryPreview ? (
                  <div className="p-3 space-y-2.5">
                    {/* 1. Compact Profile Box */}
                    <div className="p-2.5 rounded-sm bg-teal-50/50 border border-teal-200/80 space-y-1.5">
                      <div className="text-[13px] font-extrabold text-gray-900 leading-snug break-words">
                        {activeCustomerName || 'खातेदार निवडलेला नाही'}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                        <span className="px-2 py-0.5 rounded-sm bg-white border border-teal-300 text-primary font-mono font-bold shadow-2xs">
                          पावती: {nextAccountNo || 'AUTO'}
                        </span>
                        {formData.legacyAccountNumber && (
                          <span className="px-2 py-0.5 rounded-sm bg-purple-50 border border-purple-300 text-purple-900 font-mono font-bold shadow-2xs">
                            जुना क्र.: {formData.legacyAccountNumber}
                          </span>
                        )}
                        {activeCustomerCif && (
                          <span className="px-1.5 py-0.5 rounded-sm bg-white border border-teal-200 text-gray-700 font-mono text-[10px] font-semibold">
                            CIF: {activeCustomerCif}
                          </span>
                        )}
                      </div>
                      <div className="pt-1.5 border-t border-teal-200/70 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10.5px] text-gray-700">
                        <span>
                          योजना: <b className="text-gray-900">{selectedScheme?.schemeName || '-'}</b>
                        </span>
                        <span>
                          दर: <b className="font-mono text-primary">{calcData.interestRate}%</b>
                        </span>
                        {formData.isSeniorCitizen && (
                          <span className="text-emerald-800 font-bold">👴 ज्येष्ठ नागरिक</span>
                        )}
                        {formData.isAutoRenewable && (
                          <span className="text-[#9A3412] font-bold">🔄 ऑटो-रिन्यू</span>
                        )}
                        {formData.nomineeName && (
                          <span className="text-slate-600">
                            वारसदार: <b>{formData.nomineeName}</b>
                          </span>
                        )}
                      </div>
                    </div>

                    {/* 2. Four Key KPI Tiles (2x2 Grid) */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="p-2 rounded-sm bg-amber-50/80 border border-amber-200">
                        <div className="text-[10px] font-bold text-[#5A1A14]">ठेव मुद्दल (Principal)</div>
                        <div className="text-sm font-black font-mono text-[#4A1410] mt-0.5">
                          ₹{fmtAmt(effectiveDepositAmount)}
                        </div>
                        <div className="text-[9.5px] text-[#7C2418] mt-0.5 truncate">
                          {entryMode === 'bulk' ? `${receiptRows.length} पावत्या` : paymentModeLabel}
                        </div>
                      </div>

                      <div className="p-2 rounded-sm bg-emerald-50/75 border border-emerald-200">
                        <div className="text-[10px] font-bold text-emerald-900">
                          {calcData.isPeriodicPayout ? 'दरमहा व्याज (MIS)' : 'अपेक्षित मुदतपूर्ती'}
                        </div>
                        <div className="text-sm font-black font-mono text-emerald-900 mt-0.5">
                          ₹{fmtAmt(calcData.isPeriodicPayout ? calcData.monthlyInterestAmount : effectiveMaturityAmount)}
                        </div>
                        <div className="text-[9.5px] text-emerald-800 font-semibold mt-0.5">
                          व्याजदर: {calcData.interestRate}% p.a.
                        </div>
                      </div>

                      <div className="p-2 rounded-sm bg-orange-50/70 border border-amber-200">
                        <div className="text-[10px] font-bold text-[#5A1A14]">मुदतपूर्ती दिनांक</div>
                        <div className="text-[11px] font-bold font-mono text-[#4A1410] mt-0.5">
                          {calcData.maturityDate ? formatDate(calcData.maturityDate) : '-'}
                        </div>
                        <div className="text-[9.5px] text-slate-600 mt-0.5 font-mono">
                          सुरू: {formatDate(formData.openingDate || activeBusinessDate)}
                        </div>
                      </div>

                      <div className="p-2 rounded-sm bg-cyan-50/60 border border-cyan-200">
                        <div className="text-[10px] font-bold text-cyan-950">कालावधी व स्लॅब</div>
                        <div className="text-xs font-black font-mono text-primary mt-0.5">
                          {calcData.durationInDays ? `${calcData.durationInDays} दिवस` : '-'}
                        </div>
                        <div className="text-[9.5px] font-semibold text-cyan-900 mt-0.5 truncate">
                          {calcData.matchedSlab
                            ? `स्लॅब: ${calcData.matchedSlab.fromDays}-${calcData.matchedSlab.toDays} दि.`
                            : `${calcData.durationValue || 0} ${calcData.durationType === 'Days' ? 'दिवस' : calcData.durationType === 'Years' ? 'वर्षे' : 'महिने'}`}
                        </div>
                      </div>
                    </div>

                    {/* 3. Read-Only CBS Summary Breakdown Table */}
                    <div className="border border-gray-200 rounded-sm divide-y divide-gray-200 bg-white overflow-hidden text-xs">
                      <div className="px-3 py-1.5 flex items-center justify-between gap-2">
                        <span className="text-gray-700 font-semibold">ठेव मुद्दल (Principal)</span>
                        <span className="font-mono font-bold text-gray-900">₹ {fmtAmt(effectiveDepositAmount)}</span>
                      </div>
                      <div className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11.5px]">
                        <span className="text-gray-700 font-semibold">व्याज प्रकार व दर</span>
                        <span className="font-mono font-bold text-slate-800">
                          {selectedScheme?.interestType || '-'} @ {calcData.interestRate}%
                        </span>
                      </div>
                      <div className="px-3 py-1.5 bg-emerald-50/40 flex items-center justify-between gap-2 text-[11.5px]">
                        <span className="text-emerald-950 font-semibold">अपेक्षित एकूण व्याज लाभ</span>
                        <span className="font-mono font-bold text-emerald-800">+ ₹ {fmtAmt(totalExpectedInterest)}</span>
                      </div>

                      {entryMode === 'bulk' && (
                        <>
                          <div className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11.5px]">
                            <span className="text-gray-700 font-semibold">एकूण लक्ष्य ठेव (Target)</span>
                            <span className="font-mono font-bold text-slate-900">₹ {fmtAmt(targetTotal)}</span>
                          </div>
                          <div
                            className={`px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] ${
                              targetTotal === 0 && roundedGridTotal === 0
                                ? 'bg-slate-50 text-slate-700'
                                : isDifferenceZero
                                ? 'bg-emerald-50 text-emerald-900'
                                : 'bg-rose-50 text-rose-900'
                            }`}
                          >
                            <span className="font-bold">
                              {targetTotal === 0 && roundedGridTotal === 0
                                ? 'ताळेबंद प्रतीक्षेत'
                                : isDifferenceZero
                                ? '✅ ताळेबंद तंतोतंत जुळले'
                                : '⚠️ ताळेबंद तफावत'}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-bold">₹ {fmtAmt(Math.abs(difference))}</span>
                              {!isDifferenceZero && targetTotal > 0 && (
                                <button
                                  type="button"
                                  onClick={handleBalanceLastReceipt}
                                  className="underline text-[10px] font-black text-primary cursor-pointer"
                                >
                                  ॲडजस्ट
                                </button>
                              )}
                            </div>
                          </div>
                        </>
                      )}

                      <div className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11.5px]">
                        <span className="text-gray-700 font-semibold">भरणा पद्धत</span>
                        <span className="font-semibold text-slate-900">{paymentModeLabel}</span>
                      </div>

                      {/* Highlight Final Row */}
                      <div className="px-3 py-2.5 bg-teal-50/80 border-l-4 border-l-primary flex items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-gray-900">
                            {calcData.isPeriodicPayout ? 'एकूण परतावा लाभ' : 'एकूण मुदतपूर्ती रक्कम'}
                          </div>
                          <div className="text-[10px] text-gray-600 mt-0.5">
                            {calcData.isPeriodicPayout
                              ? `मुद्दल + ₹${fmtAmt(calcData.monthlyInterestAmount)}/महा`
                              : 'मुदतपूर्ती दिनांकास देय'}
                          </div>
                        </div>
                        <div className="text-base font-mono font-black text-primary whitespace-nowrap">
                          ₹ {fmtAmt(calcData.isPeriodicPayout ? calcData.totalBenefitAmount : effectiveMaturityAmount)}
                        </div>
                      </div>
                    </div>

                    {calcData.maturityAmount > 0 && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => setIsScheduleModalOpen(true)}
                          className="px-2.5 py-1 rounded-sm bg-amber-50 hover:bg-amber-100 text-[#5A1A14] border border-amber-300 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <Calendar className="w-3 h-3 text-primary" />
                          <span>सविस्तर व्याज तक्ता पहा</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-6 text-center text-gray-500 flex flex-col items-center justify-center min-h-[260px] space-y-2">
                    <div className="p-2.5 rounded-full bg-slate-100 text-gray-400 border border-gray-200">
                      <Landmark className="w-6 h-6" />
                    </div>
                    <div className="text-xs font-bold text-gray-700">मुदत ठेव तपशील तयार नाही</div>
                    <p className="text-[11px] text-gray-500 max-w-[230px]">
                      डावीकडील फॉर्ममधून योजना, ठेवीदार व ठेव रक्कम प्रविष्ट करताच येथे व्याजदर, मुदतपूर्ती रक्कम व व्हाउचर प्रिव्ह्यू दिसेल.
                    </p>
                  </div>
                )}
              </div>

              {/* Card 2: Collapsible Accounting Voucher Preview Card (Matching FdWithdrawalMaturity Standard) */}
              {openingVoucherPreview.length > 0 && (
                <div className="bg-white rounded-sm shadow-xs border border-gray-200 overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 border-b border-gray-200 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-800 flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-primary" />
                      <span>लेखा व्हाउचर प्रिव्ह्यू</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-sm border bg-emerald-50 text-emerald-700 border-emerald-200">
                        संतुलित
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowVoucherPreview((prev) => !prev)}
                        className="text-[11px] text-primary hover:underline font-bold flex items-center gap-0.5 cursor-pointer"
                      >
                        {showVoucherPreview ? (
                          <>
                            लपवा <ChevronUp className="w-3 h-3" />
                          </>
                        ) : (
                          <>
                            पाहा <ChevronDown className="w-3 h-3" />
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {showVoucherPreview && (
                    <div className="max-h-56 overflow-y-auto">
                      <table className="w-full border-collapse text-[11px] leading-tight">
                        <thead className="bg-[#5A1A14] text-amber-50 text-[10px] uppercase font-bold sticky top-0">
                          <tr>
                            <th className="py-1 px-2 text-left w-10">Dr/Cr</th>
                            <th className="py-1 px-2 text-left">खाते (Ledger)</th>
                            <th className="py-1 px-2 text-right w-24">रक्कम (₹)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-amber-100">
                          {openingVoucherPreview.map((entry, idx) => (
                            <tr key={idx}>
                              <td className="py-1 px-2 font-bold text-slate-600">{entry.drCr}</td>
                              <td
                                className="py-1 px-2 font-medium text-slate-800 truncate max-w-[160px]"
                                title={entry.ledgerName}
                              >
                                {entry.ledgerName}
                              </td>
                              <td className="py-1 px-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                                {fmtAmt(entry.amount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="bg-slate-50 border-t border-gray-200 font-bold text-[10.5px]">
                          <tr>
                            <td colSpan={2} className="py-1 px-2 text-right text-slate-600">एकूण:</td>
                            <td className="py-1 px-2 text-right font-mono text-primary">
                              {fmtAmt(effectiveDepositAmount)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </form>
      )}

      {/* ==================== LIST VIEW ==================== */}
      {view === 'list' && (
        <div className="bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="text-xs font-bold text-primary uppercase tracking-wider flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-primary" />
              <span>उघडलेल्या मुदत ठेव खात्यांची यादी (FD Accounts List)</span>
            </div>

            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="पावती क्र / नाव / कोड शोधा..."
                value={listSearch}
                onChange={(e) => setListSearch(e.target.value)}
                className="w-full h-7 pl-7 pr-2 border border-gray-300 rounded-sm text-xs focus:outline-none focus:ring-1 focus:ring-primary/30 focus:border-primary bg-white"
              />
            </div>
          </div>

          <div className="overflow-x-auto border border-gray-200 rounded-sm">
            <table className="w-full text-[11px] border-collapse leading-tight">
              <thead>
                <tr className="bg-[#5A1A14] text-amber-50 font-semibold border-b border-primary/20">
                  <th className="px-2 py-1.5 text-left font-mono whitespace-nowrap">पावती क्र. (Account No)</th>
                  <th className="px-2 py-1.5 text-left whitespace-nowrap">खातेदाराचे नाव &amp; CIF / कोड</th>
                  <th className="px-2 py-1.5 text-left whitespace-nowrap">ठेव योजना (Scheme)</th>
                  <th className="px-2 py-1.5 text-right whitespace-nowrap">ठेव रक्कम (₹)</th>
                  <th className="px-2 py-1.5 text-center whitespace-nowrap">व्याजदर</th>
                  <th className="px-2 py-1.5 text-center whitespace-nowrap">भरणा पद्धत</th>
                  <th className="px-2 py-1.5 text-right whitespace-nowrap">मुदतपूर्ती रक्कम (₹)</th>
                  <th className="px-2 py-1.5 text-center whitespace-nowrap">तारीख</th>
                  <th className="px-2 py-1.5 text-center whitespace-nowrap">स्थिती</th>
                  <th className="px-2 py-1.5 text-center w-32 whitespace-nowrap">कारवाई</th>
                </tr>
              </thead>
              <tbody>
                {listLoading ? (
                  <tr><td colSpan={10} className="text-center py-4 text-gray-400">लोड होत आहे...</td></tr>
                ) : filteredList.length === 0 ? (
                  <tr><td colSpan={10} className="text-center py-4 text-gray-400">कोणतेही मुदत ठेव खाते सापडले नाही.</td></tr>
                ) : (
                  filteredList.map((fd: any) => (
                    <tr key={fd.fdAccountID} className="hover:bg-primary/5 border-b border-gray-100 transition-colors">
                      <td className="px-2 py-1 font-mono text-primary align-middle">
                        <div className="font-bold flex items-center gap-1.5">
                          <span>{fd.receiptNo || fd.accountNo}</span>
                          {(fd.renewalCycleNo || 0) > 0 && (
                            <span className="px-1.5 py-0.2 text-[9px] font-bold rounded bg-amber-100 text-amber-900 border border-amber-300">
                              नूतनीकरण #{fd.renewalCycleNo}
                            </span>
                          )}
                        </div>
                        {fd.receiptNo && fd.receiptNo !== fd.accountNo && (
                          <div className="text-[10px] text-slate-500 font-normal">
                            CBS: {fd.accountNo}
                          </div>
                        )}
                        {fd.legacyAccountNumber && (
                          <div className="text-[10px] text-amber-800 font-semibold">
                            जुना क्र: {fd.legacyAccountNumber}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-1 font-bold text-gray-800 align-middle">
                        {fd.customerName || fd.memberName}{' '}
                        <span className="text-[10px] text-gray-500 font-normal">({fd.cifNo || fd.memberCode || ''})</span>
                      </td>
                      <td className="px-2 py-1 font-medium align-middle">{fd.schemeName}</td>
                      <td className="px-2 py-1 text-right font-extrabold text-emerald-800 align-middle">{formatCurrency(fd.depositAmount)}</td>
                      <td className="px-2 py-1 text-center font-bold align-middle">{fd.interestRate}%</td>
                      <td className="px-2 py-1 text-center font-bold text-gray-700 align-middle">{fd.paymentMode || 'Cash'}</td>
                      <td className="px-2 py-1 text-right font-extrabold text-primary align-middle">
                        <div>{formatCurrency(fd.maturityAmount)}</div>
                        {(fd.monthlyInterestAmount > 0 || fd.interestType === 'MIS' || fd.interestType === 'Monthly Interest') && (
                          <div className="text-[10px] text-emerald-700 font-bold">
                            +₹{Math.round(fd.monthlyInterestAmount || (fd.depositAmount * fd.interestRate / 1200)).toLocaleString('en-IN')}/महा
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-1 text-center text-[10px] align-middle">{formatDate(fd.openingDate)}</td>
                      <td className="px-2 py-1 text-center align-middle">
                        <span className={`inline-block px-2 py-0.2 rounded-full text-[10px] font-bold ${getStatusColor(fd.status)}`}>
                          {fd.status}
                        </span>
                      </td>
                      <td className="px-2 py-1 text-center align-middle">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedPrintAccount(fd)}
                            className="px-2 py-0.5 bg-primary hover:opacity-90 text-white rounded-sm text-[10px] font-bold cursor-pointer transition-colors"
                            title="पावती प्रिंट करा"
                          >
                            🖨️ प्रिंट
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteConfirm({ id: fd.fdAccountID, accountNo: fd.accountNo })}
                            className="px-2 py-0.5 bg-rose-600 hover:bg-rose-700 text-white rounded-sm text-[10px] font-bold cursor-pointer transition-colors shadow-2xs"
                            title="खाते व पासिंग व्हाउचर थेट डिलीट करा"
                          >
                            🗑️ डिलीट
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirm && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg p-5 max-w-sm w-full space-y-3 shadow-xl border border-gray-200">
            <div className="flex items-center gap-2.5 text-rose-600">
              <span className="text-2xl">⚠️</span>
              <h3 className="font-bold text-sm">मुदत ठेव खाते थेट डिलीट करा</h3>
            </div>
            <p className="text-xs text-gray-700 leading-relaxed">
              तुम्हाला खरोखर मुदत ठेव खाते <strong className="font-mono text-rose-700">'{deleteConfirm.accountNo}'</strong> थेट डेटाबेसमधून डिलीट करायचे आहे का?
            </p>
            <div className="bg-amber-50 border border-amber-200 p-2 rounded text-[11px] text-amber-900 leading-relaxed">
              ⚡ <strong>स्वयंचलित कृती:</strong> हे खाते डिलीट केल्यास <strong>व्हाउचर पासिंगमधून व्हाउचर हटवले जाईल</strong> आणि <strong>आरंभिक ठेव पावती क्र. -१ रोलबॅक</strong> होईल.
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-gray-200">
              <button
                type="button"
                onClick={() => setDeleteConfirm(null)}
                className="px-3 py-1.5 text-xs font-bold border border-gray-300 rounded text-gray-600 hover:bg-gray-100 cursor-pointer"
              >
                रद्द करा
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting}
                className="px-4 py-1.5 text-xs font-bold bg-rose-600 text-white rounded hover:bg-rose-700 shadow-sm cursor-pointer disabled:opacity-50 flex items-center gap-1"
              >
                {deleting ? 'डिलीट होत आहे...' : '🗑️ होय, थेट डिलीट करा'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Print Modal */}
      {selectedPrintAccount && (
        <FdReceiptPrintModal
          account={selectedPrintAccount}
          onClose={() => setSelectedPrintAccount(null)}
        />
      )}

      {/* FD Interest Accrual & Amortization Chart Modal */}
      {isScheduleModalOpen && (
        <FdInterestScheduleModal
          isOpen={isScheduleModalOpen}
          onClose={() => setIsScheduleModalOpen(false)}
          summary={scheduleSummary}
          customerName={activeCustomerName}
          memberCode={activeCustomerCode}
          cifNo={activeCustomerCif}
          schemeName={selectedScheme?.schemeName || 'मुदत ठेव योजना'}
          isSeniorCitizen={formData.isSeniorCitizen}
          entryMode={entryMode}
          splitCount={Number(splitCount) || 1}
          totalDepositAmount={Number(totalDepositAmount) || 0}
        />
      )}

      {/* Reject Confirmation Modal */}
      {rejectModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg p-5 max-w-md w-full shadow-2xl border border-gray-200 space-y-4">
            <div className="flex items-center gap-2 text-rose-600 border-b border-rose-100 pb-2">
              <span className="text-xl">❌</span>
              <h3 className="font-bold text-sm">मुदत ठेव व्हाउचर नामंजूर / रद्द करा</h3>
            </div>

            <p className="text-xs text-gray-600">
              व्हाउचर क्र. <strong className="text-gray-900 font-mono">{passingVoucherData?.voucherNo || voucherId}</strong> नामंजूर करण्याचे कारण खालीलप्रमाणे नोंदवा:
            </p>

            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="नामंजूर / रद्द करण्याचे कारण प्रविष्ट करा (उदा. कागदपत्रे अपूर्ण, चुकीची रक्कम, इ.)..."
              rows={3}
              className="w-full text-xs border border-gray-300 rounded p-2.5 focus:outline-none focus:ring-2 focus:ring-rose-500 font-sans"
              required
            />

            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setRejectModalOpen(false)}
                disabled={passingActionLoading}
                className="px-3 py-1.5 text-xs font-semibold rounded border border-gray-300 text-gray-700 hover:bg-gray-100 cursor-pointer"
              >
                मागे फिरा
              </button>
              <button
                type="button"
                onClick={handleRejectVoucher}
                disabled={passingActionLoading || !rejectReason.trim()}
                className="px-4 py-1.5 text-xs font-bold rounded bg-rose-600 hover:bg-rose-700 text-white shadow-xs cursor-pointer disabled:opacity-50"
              >
                {passingActionLoading ? 'रद्द होत आहे...' : 'होय, व्हाउचर रद्द करा'}
              </button>
            </div>
          </div>
        </div>
      )}

      <OpeningBalanceSaveSuccessModal
        data={saveSuccessModal}
        onClose={() => setSaveSuccessModal(null)}
      />
    </div>
  );
};

export default FdAccountOpening;
