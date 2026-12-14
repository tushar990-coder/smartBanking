import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import api from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { getLockedBranchId, isHeadOfficeUser, resolveWriteBranchId } from '../utils/branchAccess';
import SearchableSelect from './SearchableSelect';
import { getCachedMasterData, invalidateApiCache, safeArray } from '../utils/apiCache';
import CustomerSearchSelect, { CustomerOption } from './common/CustomerSearchSelect';
import {
  Landmark,
  Layers,
  CheckCircle,
  XCircle,
  RotateCcw,
  Save,
  Edit2,
  Trash2,
  Search,
  FileSpreadsheet,
  X,
  Plus,
  IndianRupee,
  Calendar,
  UserCheck,
  BookOpen,
  Scale,
  Printer,
  Upload,
  Download
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { FdOpeningBalanceExcelImportModal, downloadFdObSampleExcel } from './FdOpeningBalanceExcelImportModal';
import { FdInterestScheduleModal } from './FdInterestScheduleModal';
import { generateFdInterestSchedule, FdScheduleSummary } from '../utils/fdInterestSchedule';
import CbsDateInput from './common/CbsDateInput';
import { useOpeningBalanceLock } from '../hooks/useOpeningBalanceLock';
import OpeningBalanceLockBanner from './OpeningBalanceLockBanner';

interface ScheduleModalData {
  summary: FdScheduleSummary;
  customerName: string;
  memberCode: string;
  cifNo: string;
  schemeName: string;
  isSeniorCitizen?: boolean;
}

interface Customer extends CustomerOption {
  id?: number;
  customerId?: number;
  legacyCustomerNo?: string;
  fullName?: string;
  customerName?: string;
  customerCode?: string;
}

export interface FdSchemeInterestSlab {
  slabID?: number;
  fdSchemeID?: number;
  fromDays: number;
  toDays: number;
  interestRate: number;
  seniorCitizenRate: number;
  prematureRate?: number;
  isActive?: boolean;
}

interface FdScheme {
  fdSchemeID: number;
  schemeCode?: string;
  schemeName: string;
  interestRate: number;
  seniorCitizenInterestRate?: number;
  durationMonths?: number;
  durationType?: string; // 'Days' | 'Months' | 'Years'
  durationValue?: number;
  schemeDurationModel?: string; // 'Fixed' | 'Slab'
  minDurationDays?: number;
  maxDurationDays?: number;
  interestType?: string;
  interestPostingMethod?: string;
  interestCompoundingFrequency?: string;
  slabs?: FdSchemeInterestSlab[];
  branchID?: number | null;
  branch?: { branchID: number; branchName: string } | null;
}

interface FdAccountRecord {
  fdAccountID: number;
  branchID: number;
  branchName?: string;
  customerID?: number;
  customerName?: string;
  cifNo?: string;
  memberID?: number;
  memberName?: string;
  memberCode?: string;
  fdSchemeID: number;
  schemeName?: string;
  accountNo: string;
  legacyAccountNumber?: string;
  openingDate: string;
  depositAmount: number;
  durationValue?: number;
  durationType?: string;
  durationInDays?: number;
  interestRate: number;
  maturityDate: string;
  maturityAmount: number;
  isLegacyAccount: boolean;
  legacyAccruedInt: number;
  lastInterestPostingDate?: string;
  status: string;
  nomineeName?: string;
  nomineeRelation?: string;
  remarks?: string;
}

/**
 * Format date string into Indian standard DD/MM/YYYY
 */
const formatDateDisplay = (dateStr?: string | null): string => {
  if (!dateStr) return '-';
  const clean = dateStr.split('T')[0].trim();
  if (!clean) return '-';
  const parts = clean.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`; // DD/MM/YYYY
  }
  return clean;
};

/**
 * Format duration display with units (महिने / दिवस / वर्षे)
 */
const formatDurationDisplay = (acc: FdAccountRecord): string => {
  if (acc.durationValue && acc.durationValue > 0) {
    const typeLabel = acc.durationType === 'Days' 
      ? 'दिवस' 
      : acc.durationType === 'Years' 
      ? 'वर्षे' 
      : 'महिने';
    return `${acc.durationValue} ${typeLabel}`;
  }
  if (acc.durationInDays && acc.durationInDays > 0) {
    return `${acc.durationInDays} दिवस`;
  }
  return '-';
};

const FdOpeningBalanceMigration: React.FC = () => {
  const obLock = useOpeningBalanceLock();
  const { user } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const [customers, setCustomers] = useState<Customer[]>(() =>
    safeArray(getCachedMasterData('/api/Customers'))
  );
  const [schemes, setSchemes] = useState<FdScheme[]>(() =>
    safeArray(getCachedMasterData('/api/FdSchemes'))
  );
  const [branches, setBranches] = useState<any[]>(() =>
    safeArray(getCachedMasterData('/api/Branches'))
  );
  const [migratedAccounts, setMigratedAccounts] = useState<FdAccountRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showMigratedModal, setShowMigratedModal] = useState(false);
  const [editingAccountId, setEditingAccountId] = useState<number | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [modalSchemeId, setModalSchemeId] = useState<number | 'ALL'>('ALL');
  const [modalStatusFilter, setModalStatusFilter] = useState<'ALL' | 'Active' | 'Closed'>('ALL');
  const [isManualMaturityEdited, setIsManualMaturityEdited] = useState(false);
  const [isManualMaturityDateEdited, setIsManualMaturityDateEdited] = useState(false);
  const [matchedSlab, setMatchedSlab] = useState<FdSchemeInterestSlab | null>(null);
  const [isManualRateEdited, setIsManualRateEdited] = useState(false);
  const formContainerRef = useRef<HTMLDivElement>(null);
  const depositAmountInputRef = useRef<HTMLInputElement>(null);
  const [syncingFinancials, setSyncingFinancials] = useState(false);
  const [syncResult, setSyncResult] = useState<any>(null);
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [scheduleModalData, setScheduleModalData] = useState<ScheduleModalData | null>(null);
  const [showExcelImportModal, setShowExcelImportModal] = useState(false);
  const [selectedBulkIds, setSelectedBulkIds] = useState<Set<number>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const API_URL = '/api';

  const handleSyncFinancialStatements = async () => {
    if (obLock.isLocked) {
      setError('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. सिंक करता येणार नाही.');
      return;
    }
    try {
      setSyncingFinancials(true);
      setError('');
      setSuccess('');
      const res = await api.post('/FdAccounts/SyncOpeningBalances');
      if (res.data?.success) {
        setSyncResult(res.data);
        invalidateApiCache('/api/Reports');
        const depStr = Number(res.data.totalDepositsSynced || 0).toLocaleString('en-IN');
        const capStr = Number(res.data.totalCapitalizedInterestSynced || 0).toLocaleString('en-IN');
        const provStr = Number(res.data.totalAccruedProvisionSynced ?? res.data.totalAccruedSynced ?? 0).toLocaleString('en-IN');
        setSuccess(
          `✅ मुदत ठेव सुरुवातीची शिल्लक व साचलेले व्याज ताळेबंद / तेरीज सह यशस्वीरीत्या सिंक झाले! (मुद्दल: ₹${depStr}, मुद्दलात जमा चक्रवाढ व्याज: ₹${capStr}, देणे व्याज तरतूद: ₹${provStr})`
        );
        migratedLoadedRef.current = false;
        if (showMigratedModal) {
          fetchMigratedAccounts();
        }
      } else {
        setSuccess(res.data?.message || 'सिंक पूर्ण झाले.');
      }
    } catch (err: any) {
      console.error(err);
      setError(err.response?.data?.message || 'आर्थिक पत्रक सिंक करताना त्रुटी आली.');
    } finally {
      setSyncingFinancials(false);
    }
  };

  const [formData, setFormData] = useState({
    branchID: resolveWriteBranchId(user),
    customerID: 0,
    isSeniorCitizen: false,
    fdSchemeID: 0,
    accountNo: '',
    legacyAccountNumber: '',
    openingDate: '',
    depositAmount: 0,
    interestRate: 0,
    durationType: 'Months',
    durationValue: 12,
    durationInDays: 365,
    maturityDate: '',
    maturityAmount: 0,
    legacyAccruedInt: 0,
    lastInterestPostingDate: '2026-03-31',
    nomineeName: '',
    nomineeRelation: '',
    remarks: '३१/०३/२०२६ पूर्वीचे चालू मुदत ठेव स्थलांतर',
  });

  const isMountedRef = useRef(true);
  const migratedLoadedRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    fetchCustomers();
    fetchSchemes();
    fetchBranches();
    fetchNextAccountNo(1);
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const formatAccountNo = (accNo?: string) => {
    if (!accNo) return '-';
    const digits = accNo.replace(/\D/g, '');
    if (digits.length === 14) {
      return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 13)}-${digits.slice(13)}`;
    }
    return accNo;
  };

  const fetchNextAccountNo = async (bId: number, sId?: number) => {
    try {
      const schemeParam = sId || formData.fdSchemeID;
      const url = schemeParam && schemeParam > 0
        ? `/FdAccounts/next-account-no/${bId}?schemeId=${schemeParam}`
        : `/FdAccounts/next-account-no/${bId}`;
      const response = await api.get(url);
      if (!isMountedRef.current) return;
      if (response.data) {
        const nextNo = typeof response.data === 'string'
          ? response.data
          : (response.data.formattedAccountNo || response.data.displayAccountNo || response.data.accountNo || response.data.nextAccountNo || '');
        if (nextNo) {
          setFormData((prev) => ({
            ...prev,
            accountNo: nextNo
          }));
        }
      }
    } catch (err) {
      if (isMountedRef.current) {
        console.error('Error fetching next account number', err);
      }
    }
  };

  const fetchBranches = async () => {
    try {
      const response = await api.get('/Branches');
      if (!isMountedRef.current) return;
      const list = safeArray(response.data);
      setBranches(list);
      if (list.length > 0) {
        const firstBranchId = isHOUser ? list[0].branchID : (getLockedBranchId(user) ?? list[0].branchID);
        setFormData(prev => ({ ...prev, branchID: firstBranchId }));
        fetchNextAccountNo(firstBranchId);
        fetchSchemes(firstBranchId);
      }
    } catch (err) {
      if (isMountedRef.current) {
        console.error('Error fetching branches', err);
      }
    }
  };

  const fetchCustomers = async () => {
    try {
      const response = await api.get('/Customers');
      if (isMountedRef.current) {
        setCustomers(safeArray(response.data));
      }
    } catch (err) {
      if (isMountedRef.current) {
        console.error('Error fetching customers', err);
      }
    }
  };

  const fetchSchemes = async (bId?: number) => {
    try {
      const activeBranch = bId !== undefined ? bId : (formData.branchID || 1);
      const url = activeBranch ? `/FdSchemes?branchId=${activeBranch}` : `/FdSchemes`;
      const response = await api.get(url);
      if (isMountedRef.current) {
        setSchemes(safeArray(response.data));
      }
    } catch (err) {
      if (isMountedRef.current) {
        console.error('Error fetching schemes', err);
      }
    }
  };

  const fetchMigratedAccounts = async (): Promise<any[]> => {
    try {
      const response = await api.get('/FdAccounts');
      if (!isMountedRef.current) return [];
      const list = safeArray(response.data)
        .filter((a: any) => a && a.isLegacyAccount)
        .sort((a: any, b: any) => (a.accountNo || '').localeCompare(b.accountNo || '') || (a.fdAccountID - b.fdAccountID));
      setMigratedAccounts(list);
      migratedLoadedRef.current = true;
      return list;
    } catch (err) {
      if (isMountedRef.current) {
        console.error('Error fetching migrated FD accounts', err);
      }
      return [];
    }
  };

  const getSchemeId = (s: any) => s?.fdSchemeID ?? s?.fdSchemeId ?? s?.FdSchemeID ?? 0;

  // [RULE-FD-010] Calendar, leap-year and unit-safe (Days/Months/Years) maturity date calculation (Timezone-safe)
  const calculateMaturityDate = (opDateStr: string, val: number, unit: string = 'Months'): string => {
    if (!opDateStr || !val || val <= 0) return '';
    const parts = opDateStr.split('-');
    if (parts.length !== 3) return '';
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10); // 1 to 12
    const day = parseInt(parts[2], 10);

    if (isNaN(year) || isNaN(month) || isNaN(day)) return '';

    const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);

    // 1. Days: strictly add calendar days
    if (unit === 'Days' || unit === 'दिन' || unit === 'दिवस') {
      const d = new Date(year, month - 1, day);
      d.setDate(d.getDate() + val);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }

    // 2. Years: add calendar years (safe for Feb 29 leap years)
    if (unit === 'Years' || unit === 'वर्षे') {
      const targetYear = year + val;
      const maxDaysInTargetMonth = new Date(targetYear, month, 0).getDate();
      const targetDay = Math.min(day, maxDaysInTargetMonth);
      return `${targetYear}-${pad(month)}-${pad(targetDay)}`;
    }

    // 3. Months (default): add calendar months (safe for 31st to 28/30th month end)
    const totalMonths = year * 12 + (month - 1) + val;
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonth = (totalMonths % 12) + 1; // 1 to 12

    // Find last day of target month to prevent overflow (e.g., Jan 31 + 1 month -> Feb 28 or 29)
    const maxDaysInTargetMonth = new Date(targetYear, targetMonth, 0).getDate();
    const targetDay = Math.min(day, maxDaysInTargetMonth);

    return `${targetYear}-${pad(targetMonth)}-${pad(targetDay)}`;
  };

  // Helper to determine customer's Senior Citizen status (Age >= 60)
  const isCustomerSeniorCitizen = (c: any): boolean => {
    if (!c) return false;
    const bDateStr = c.birthDate || c.dateOfBirth || c.BirthDate;
    if (!bDateStr) return false;
    const bDate = new Date(bDateStr);
    if (isNaN(bDate.getTime())) return false;
    const today = new Date();
    let age = today.getFullYear() - bDate.getFullYear();
    const m = today.getMonth() - bDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < bDate.getDate())) {
      age--;
    }
    return age >= 60;
  };

  // Dedicated helper to resolve applicable interest rate and matching slab
  const resolveApplicableRateAndSlab = (
    scheme: FdScheme | undefined,
    totalDays: number,
    isSenior: boolean
  ): { rate: number; matchedSlab: FdSchemeInterestSlab | null; isOutOfRange: boolean } => {
    if (!scheme) return { rate: 0, matchedSlab: null, isOutOfRange: false };

    if (scheme.schemeDurationModel === 'Slab' && Array.isArray(scheme.slabs) && scheme.slabs.length > 0) {
      const activeSlabs = scheme.slabs.filter((s: any) => s && s.isActive !== false);
      const matched = activeSlabs.find(
        (s: any) => totalDays >= Number(s.fromDays) && totalDays <= Number(s.toDays)
      );
      if (matched) {
        const rate = isSenior
          ? (Number(matched.seniorCitizenRate) || Number(matched.interestRate))
          : Number(matched.interestRate);
        return { rate, matchedSlab: matched, isOutOfRange: false };
      }
      return {
        rate: isSenior ? (Number(scheme.seniorCitizenInterestRate) || Number(scheme.interestRate)) : Number(scheme.interestRate),
        matchedSlab: null,
        isOutOfRange: true
      };
    }

    const rate = isSenior
      ? (Number(scheme.seniorCitizenInterestRate) || Number(scheme.interestRate))
      : Number(scheme.interestRate);
    return { rate, matchedSlab: null, isOutOfRange: false };
  };

  // [RULE-FD-009] Scheme-specific maturity amount auto-calculation (with Days & Short-term deposit support)
  const calculateMaturityAmount = (
    p: number,
    r: number,
    opDateStr: string,
    matDateStr: string,
    scheme?: FdScheme
  ): number => {
    if (!p || p <= 0) return 0;
    if (!r || r <= 0) return Math.round(p);

    let diffDays = 0;
    if (opDateStr && matDateStr) {
      const d1 = new Date(opDateStr);
      const d2 = new Date(matDateStr);
      if (!isNaN(d1.getTime()) && !isNaN(d2.getTime()) && d2 > d1) {
        diffDays = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
      }
    }

    if (diffDays <= 0) {
      const isSlab = scheme?.schemeDurationModel === 'Slab';
      const durType = scheme?.durationType || (isSlab ? 'Days' : 'Months');
      const durVal = isSlab 
        ? (scheme?.slabs?.[0]?.toDays || scheme?.minDurationDays || 90)
        : (Number(scheme?.durationMonths) || 12);
      if (durType === 'Days') diffDays = durVal;
      else if (durType === 'Years') diffDays = durVal * 365;
      else diffDays = Math.round(durVal * 30.4167);
    }

    if (diffDays <= 0) return Math.round(p);

    const type = (scheme?.interestType || '').toLowerCase();

    // 1. MIS / Monthly Interest: Maturity Amount = Principal (Interest already disbursed monthly)
    if (type.includes('mis') || type.includes('monthly')) {
      return Math.round(p);
    }

    // 2. Short Term Deposit (< 1 Year / Days based) or Simple Interest: standard Indian banking formula
    const isShortTermOrSimple = (scheme?.durationType === 'Days') || diffDays < 90 || type.includes('simple') || (!type.includes('cumulative') && !type.includes('damduppat') && !type.includes('चक्रवाढ') && !(scheme?.schemeName || '').toLowerCase().includes('दाम'));
    if (isShortTermOrSimple) {
      const t = diffDays / 365.0;
      const matAmt = p * (1 + (r * t) / 100);
      return Math.round(matAmt);
    }

    // 3. Cumulative / Damduppat / Reinvestment: Quarterly (or configured frequency) compounding
    let n = 4; // default Quarterly
    const freq = (scheme?.interestCompoundingFrequency || '').toLowerCase();
    if (freq.includes('half') || freq.includes('2')) n = 2;
    if (freq.includes('year') || freq.includes('1')) n = 1;
    if (freq.includes('month') || freq.includes('12')) n = 12;

    const t = diffDays / 365.0;
    const matAmt = p * Math.pow(1 + r / (n * 100), n * t);
    return Math.round(matAmt);
  };

  const handleSchemeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const sId = parseInt(e.target.value, 10) || 0;
    const selected = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === sId);
    const isSlab = selected?.schemeDurationModel === 'Slab';

    let durType = isSlab ? (selected?.durationType || 'Days') : (selected?.durationType || 'Months');
    let durVal = isSlab
      ? (selected?.slabs?.[0]?.toDays || selected?.minDurationDays || 90)
      : (Number(selected?.durationMonths) || 12);

    let newMatDate = formData.maturityDate;
    // [RULE-FD-010] If scheme has duration and openingDate is present, auto-calculate maturity date
    if (durVal > 0 && formData.openingDate && (!isManualMaturityDateEdited || !formData.maturityDate)) {
      newMatDate = calculateMaturityDate(formData.openingDate, durVal, durType);
    }

    let totalDays = 0;
    if (formData.openingDate && newMatDate) {
      const d1 = new Date(formData.openingDate);
      const d2 = new Date(newMatDate);
      if (!isNaN(d1.getTime()) && !isNaN(d2.getTime()) && d2 > d1) {
        totalDays = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
      }
    }
    if (totalDays <= 0) {
      totalDays = durType === 'Days' ? durVal : (durType === 'Years' ? durVal * 365 : Math.round(durVal * 30.4167));
    }

    const slabRes = resolveApplicableRateAndSlab(selected, totalDays, formData.isSeniorCitizen);
    const newRate = slabRes.rate;
    setMatchedSlab(slabRes.matchedSlab);
    setIsManualRateEdited(false);

    const autoMat = !isManualMaturityEdited
      ? calculateMaturityAmount(formData.depositAmount, newRate, formData.openingDate, newMatDate, selected)
      : formData.maturityAmount;

    setFormData((prev) => ({
      ...prev,
      fdSchemeID: sId,
      interestRate: newRate,
      durationType: durType,
      durationValue: durVal,
      durationInDays: totalDays,
      maturityDate: newMatDate,
      maturityAmount: autoMat,
    }));
    if (sId > 0 && formData.branchID > 0) {
      fetchNextAccountNo(formData.branchID, sId);
    }
  };

  const normalizeToNumericDigits = (input: string): string => {
    if (!input) return '';
    const devanagariDigits = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
    let normalized = String(input);
    devanagariDigits.forEach((d, i) => {
      normalized = normalized.replaceAll(d, i.toString());
    });
    return normalized.replace(/\D/g, '');
  };

  // [RULE-FD-LEGACY-DUP] Real-time detection of duplicate Old Receipt No under the selected Scheme & Branch
  const duplicateLegacyAccount = React.useMemo(() => {
    if (!formData.legacyAccountNumber || !formData.legacyAccountNumber.trim() || !formData.fdSchemeID) {
      return null;
    }
    const trimmed = formData.legacyAccountNumber.trim();
    return (
      (Array.isArray(migratedAccounts) ? migratedAccounts : []).find(
        (acc) =>
          Number(acc.fdSchemeID) === Number(formData.fdSchemeID) &&
          (Number(formData.branchID) <= 0 || !acc.branchID || Number(acc.branchID) === Number(formData.branchID)) &&
          (acc.legacyAccountNumber || '').trim() === trimmed &&
          acc.fdAccountID !== editingAccountId
      ) || null
    );
  }, [formData.legacyAccountNumber, formData.fdSchemeID, formData.branchID, migratedAccounts, editingAccountId]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    
    if (name === 'legacyAccountNumber') {
      const sanitized = normalizeToNumericDigits(value);
      setFormData((prev) => ({ ...prev, legacyAccountNumber: sanitized }));
      return;
    }

    if (name === 'isSeniorCitizen') {
      const checked = (e.target as HTMLInputElement).checked;
      setFormData((prev) => {
        const updated = {
          ...prev,
          isSeniorCitizen: checked
        };
        const selected = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === updated.fdSchemeID);
        let newRate = updated.interestRate;
        if (selected && !isManualRateEdited) {
          const slabRes = resolveApplicableRateAndSlab(selected, updated.durationInDays, checked);
          newRate = slabRes.rate;
          setMatchedSlab(slabRes.matchedSlab);
        }
        const newMatAmt = !isManualMaturityEdited
          ? calculateMaturityAmount(Number(updated.depositAmount) || 0, Number(newRate) || 0, updated.openingDate, updated.maturityDate, selected)
          : updated.maturityAmount;

        return {
          ...updated,
          interestRate: newRate,
          maturityAmount: newMatAmt
        };
      });
      return;
    }

    // [RULE-FD-AUTO-RECALC] If depositAmount is changed/corrected, always auto-recalculate maturityAmount
    if (name === 'depositAmount') {
      const devanagariClean = typeof value === 'string' ? normalizeToNumericDigits(value) : value;
      const parsedDeposit = parseFloat(devanagariClean) || 0;
      setIsManualMaturityEdited(false);
      setFormData((prev) => {
        const updated = {
          ...prev,
          depositAmount: parsedDeposit,
        };
        const selected = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === updated.fdSchemeID);
        updated.maturityAmount = parsedDeposit > 0
          ? calculateMaturityAmount(
              parsedDeposit,
              Number(updated.interestRate) || 0,
              updated.openingDate,
              updated.maturityDate,
              selected
            )
          : 0;
        return updated;
      });
      return;
    }

    if (name === 'branchID') {
      const parsedBranch = parseInt(value, 10) || 1;
      fetchNextAccountNo(parsedBranch, formData.fdSchemeID);
      fetchSchemes(parsedBranch);
      setFormData(prev => ({ ...prev, branchID: parsedBranch }));
      return;
    }

    if (name === 'lastInterestPostingDate') {
      if (value && value > '2026-03-31') {
        setError('शेवटची व्याज तारीख ३१/०३/२०२६ नंतरची असू शकत नाही.');
        return;
      }
      setError('');
      setFormData(prev => ({ ...prev, lastInterestPostingDate: value }));
      return;
    }

    if (name === 'maturityAmount') {
      setIsManualMaturityEdited(true);
      setFormData((prev) => ({
        ...prev,
        maturityAmount: parseFloat(value) || 0
      }));
      return;
    }

    if (name === 'interestRate') {
      const parsedRate = parseFloat(value) || 0;
      setIsManualRateEdited(true);
      setFormData((prev) => {
        const selected = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === prev.fdSchemeID);
        const newMatAmt = !isManualMaturityEdited
          ? calculateMaturityAmount(Number(prev.depositAmount) || 0, parsedRate, prev.openingDate, prev.maturityDate, selected)
          : prev.maturityAmount;
        return {
          ...prev,
          interestRate: parsedRate,
          maturityAmount: newMatAmt
        };
      });
      return;
    }

    if (name === 'durationValue') {
      const val = parseInt(value, 10) || 0;
      setFormData((prev) => {
        const durType = prev.durationType || 'Months';
        let newMatDate = prev.maturityDate;
        if (val > 0 && prev.openingDate) {
          newMatDate = calculateMaturityDate(prev.openingDate, val, durType);
        }
        let totalDays = 0;
        if (prev.openingDate && newMatDate) {
          const d1 = new Date(prev.openingDate);
          const d2 = new Date(newMatDate);
          if (!isNaN(d1.getTime()) && !isNaN(d2.getTime()) && d2 > d1) {
            totalDays = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
          }
        }
        if (totalDays <= 0) {
          totalDays = durType === 'Days' ? val : (durType === 'Years' ? val * 365 : Math.round(val * 30.4167));
        }

        const selected = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === prev.fdSchemeID);
        let newRate = prev.interestRate;
        if (selected && !isManualRateEdited) {
          const slabRes = resolveApplicableRateAndSlab(selected, totalDays, prev.isSeniorCitizen);
          newRate = slabRes.rate;
          setMatchedSlab(slabRes.matchedSlab);
        }

        const newMatAmt = !isManualMaturityEdited
          ? calculateMaturityAmount(Number(prev.depositAmount) || 0, Number(newRate) || 0, prev.openingDate, newMatDate, selected)
          : prev.maturityAmount;

        return {
          ...prev,
          durationValue: val,
          durationInDays: totalDays,
          maturityDate: newMatDate,
          interestRate: newRate,
          maturityAmount: newMatAmt
        };
      });
      return;
    }

    if (name === 'durationType') {
      const durType = value;
      setFormData((prev) => {
        const val = Number(prev.durationValue) || 0;
        let newMatDate = prev.maturityDate;
        if (val > 0 && prev.openingDate) {
          newMatDate = calculateMaturityDate(prev.openingDate, val, durType);
        }
        let totalDays = 0;
        if (prev.openingDate && newMatDate) {
          const d1 = new Date(prev.openingDate);
          const d2 = new Date(newMatDate);
          if (!isNaN(d1.getTime()) && !isNaN(d2.getTime()) && d2 > d1) {
            totalDays = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
          }
        }
        if (totalDays <= 0) {
          totalDays = durType === 'Days' ? val : (durType === 'Years' ? val * 365 : Math.round(val * 30.4167));
        }

        const selected = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === prev.fdSchemeID);
        let newRate = prev.interestRate;
        if (selected && !isManualRateEdited) {
          const slabRes = resolveApplicableRateAndSlab(selected, totalDays, prev.isSeniorCitizen);
          newRate = slabRes.rate;
          setMatchedSlab(slabRes.matchedSlab);
        }

        const newMatAmt = !isManualMaturityEdited
          ? calculateMaturityAmount(Number(prev.depositAmount) || 0, Number(newRate) || 0, prev.openingDate, newMatDate, selected)
          : prev.maturityAmount;

        return {
          ...prev,
          durationType: durType,
          durationInDays: totalDays,
          maturityDate: newMatDate,
          interestRate: newRate,
          maturityAmount: newMatAmt
        };
      });
      return;
    }

    if (name === 'maturityDate') {
      setIsManualMaturityDateEdited(true);
      setFormData((prev) => {
        let totalDays = 0;
        if (prev.openingDate && value) {
          const d1 = new Date(prev.openingDate);
          const d2 = new Date(value);
          if (!isNaN(d1.getTime()) && !isNaN(d2.getTime()) && d2 > d1) {
            totalDays = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
          }
        }

        const selected = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === prev.fdSchemeID);
        let newRate = prev.interestRate;
        if (selected && !isManualRateEdited && totalDays > 0) {
          const slabRes = resolveApplicableRateAndSlab(selected, totalDays, prev.isSeniorCitizen);
          newRate = slabRes.rate;
          setMatchedSlab(slabRes.matchedSlab);
        }

        const newMatAmt = !isManualMaturityEdited
          ? calculateMaturityAmount(Number(prev.depositAmount) || 0, Number(newRate) || 0, prev.openingDate, value, selected)
          : prev.maturityAmount;

        return {
          ...prev,
          maturityDate: value,
          durationInDays: totalDays > 0 ? totalDays : prev.durationInDays,
          durationValue: prev.durationType === 'Days' && totalDays > 0 ? totalDays : prev.durationValue,
          interestRate: newRate,
          maturityAmount: newMatAmt
        };
      });
      return;
    }

    if (name === 'openingDate') {
      const opDate = value;
      setFormData((prev) => {
        const selected = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === prev.fdSchemeID);
        const durType = prev.durationType || (selected?.schemeDurationModel === 'Slab' ? 'Days' : (selected?.durationType || 'Months'));
        const durVal = Number(prev.durationValue) > 0 
          ? Number(prev.durationValue) 
          : (selected?.schemeDurationModel === 'Slab' 
              ? (selected?.slabs?.[0]?.toDays || selected?.minDurationDays || 90) 
              : (Number(selected?.durationMonths) || 12));

        let newMatDate = prev.maturityDate;
        if (opDate && durVal > 0 && (!isManualMaturityDateEdited || !prev.maturityDate)) {
          newMatDate = calculateMaturityDate(opDate, durVal, durType);
        }

        let totalDays = 0;
        if (opDate && newMatDate) {
          const d1 = new Date(opDate);
          const d2 = new Date(newMatDate);
          if (!isNaN(d1.getTime()) && !isNaN(d2.getTime()) && d2 > d1) {
            totalDays = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
          }
        }
        if (totalDays <= 0) {
          totalDays = durType === 'Days' ? durVal : (durType === 'Years' ? durVal * 365 : Math.round(durVal * 30.4167));
        }

        let newRate = prev.interestRate;
        if (selected && !isManualRateEdited && totalDays > 0) {
          const slabRes = resolveApplicableRateAndSlab(selected, totalDays, prev.isSeniorCitizen);
          newRate = slabRes.rate;
          setMatchedSlab(slabRes.matchedSlab);
        }

        const newMatAmt = !isManualMaturityEdited
          ? calculateMaturityAmount(Number(prev.depositAmount) || 0, Number(newRate) || 0, opDate, newMatDate, selected)
          : prev.maturityAmount;

        let lastIntDate = prev.lastInterestPostingDate;
        if (!lastIntDate && opDate < '2026-04-01') {
          lastIntDate = '2026-03-31';
        }

        return {
          ...prev,
          openingDate: opDate,
          maturityDate: newMatDate,
          durationValue: durVal,
          durationType: durType,
          durationInDays: totalDays,
          interestRate: newRate,
          maturityAmount: newMatAmt,
          lastInterestPostingDate: lastIntDate
        };
      });
      return;
    }

    const isNumericField = 
      (name.includes('Amount') || name.includes('Rate') || name === 'legacyAccruedInt')
      && !name.toLowerCase().includes('date');

    const parsedVal = isNumericField ? parseFloat(value) || 0 : value;

    setFormData((prev) => ({
      ...prev,
      [name]: parsedVal,
    }));
  };

  const handleRecalculateMaturity = () => {
    const selected = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === formData.fdSchemeID);
    const slabRes = resolveApplicableRateAndSlab(selected, formData.durationInDays, formData.isSeniorCitizen);
    const appliedRate = isManualRateEdited ? Number(formData.interestRate) || 0 : slabRes.rate;
    if (!isManualRateEdited) {
      setMatchedSlab(slabRes.matchedSlab);
    }
    const autoMat = calculateMaturityAmount(
      Number(formData.depositAmount) || 0,
      appliedRate,
      formData.openingDate,
      formData.maturityDate,
      selected
    );
    setFormData((prev) => ({
      ...prev,
      interestRate: appliedRate,
      maturityAmount: autoMat
    }));
    setIsManualMaturityEdited(false);
  };

  // [RULE-FD-010] Recalculate maturity date based on scheme duration and unit (Days/Months/Years)
  const handleRecalculateMaturityDate = () => {
    const selected = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === formData.fdSchemeID);
    const isSlab = selected?.schemeDurationModel === 'Slab';
    const durType = formData.durationType || (isSlab ? 'Days' : (selected?.durationType || 'Months'));
    const durVal = formData.durationValue > 0 
      ? formData.durationValue 
      : (isSlab ? (selected?.slabs?.[0]?.toDays || selected?.minDurationDays || 90) : (Number(selected?.durationMonths) || 12));

    if (durVal > 0 && formData.openingDate) {
      const autoMatDate = calculateMaturityDate(formData.openingDate, durVal, durType);
      let totalDays = 0;
      if (formData.openingDate && autoMatDate) {
        const d1 = new Date(formData.openingDate);
        const d2 = new Date(autoMatDate);
        if (!isNaN(d1.getTime()) && !isNaN(d2.getTime()) && d2 > d1) {
          totalDays = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
        }
      }
      if (totalDays <= 0) {
        totalDays = durType === 'Days' ? durVal : (durType === 'Years' ? durVal * 365 : Math.round(durVal * 30.4167));
      }

      let newRate = formData.interestRate;
      if (selected && !isManualRateEdited) {
        const slabRes = resolveApplicableRateAndSlab(selected, totalDays, formData.isSeniorCitizen);
        newRate = slabRes.rate;
        setMatchedSlab(slabRes.matchedSlab);
      }

      const autoMatAmt = !isManualMaturityEdited
        ? calculateMaturityAmount(Number(formData.depositAmount) || 0, newRate, formData.openingDate, autoMatDate, selected)
        : formData.maturityAmount;

      setFormData((prev) => ({
        ...prev,
        durationType: durType,
        durationValue: durVal,
        durationInDays: totalDays,
        maturityDate: autoMatDate,
        interestRate: newRate,
        maturityAmount: autoMatAmt
      }));
      setIsManualMaturityDateEdited(false);
    }
  };

  const handleOpenFormSchedule = () => {
    const depAmt = Number(formData.depositAmount) || 0;
    if (depAmt <= 0 || !formData.openingDate || !formData.maturityDate) {
      setError('कृपया आधी ठेव मुद्दल, ठेव तारीख आणि मुदतपूर्ती तारीख भरा.');
      return;
    }

    const currentCustomer = (Array.isArray(customers) ? customers : []).find((c: any) => Number(c.customerID || c.id || c.customerId) === Number(formData.customerID));
    const scheme = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === Number(formData.fdSchemeID));

    const summary = generateFdInterestSchedule({
      depositAmount: depAmt,
      interestRate: Number(formData.interestRate) || 0,
      openingDate: formData.openingDate,
      maturityDate: formData.maturityDate,
      schemeType: scheme?.interestType || 'Cumulative',
      compoundingFrequency: scheme?.interestCompoundingFrequency || 'Quarterly',
      targetMaturityAmount: Number(formData.maturityAmount) || 0,
    });

    setScheduleModalData({
      summary,
      customerName: currentCustomer?.fullName || currentCustomer?.customerName || (currentCustomer?.firstName ? `${currentCustomer.firstName} ${currentCustomer.lastName || ''}`.trim() : 'खातेदार'),
      memberCode: currentCustomer?.legacyCustomerNo || currentCustomer?.customerCode || '',
      cifNo: currentCustomer?.cifNo || '',
      schemeName: scheme?.schemeName || 'मुदत ठेव योजना',
      isSeniorCitizen: Boolean(formData.isSeniorCitizen),
    });
    setIsScheduleModalOpen(true);
  };

  const handleOpenGridSchedule = (acc: FdAccountRecord) => {
    const depAmt = Number(acc.depositAmount) || 0;
    if (depAmt <= 0 || !acc.openingDate || !acc.maturityDate) {
      return;
    }

    const matchedScheme = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === Number(acc.fdSchemeID));
    const opDate = acc.openingDate.split('T')[0];
    const matDate = acc.maturityDate.split('T')[0];

    const summary = generateFdInterestSchedule({
      depositAmount: depAmt,
      interestRate: Number(acc.interestRate) || 0,
      openingDate: opDate,
      maturityDate: matDate,
      schemeType: matchedScheme?.interestType || 'Cumulative',
      compoundingFrequency: matchedScheme?.interestCompoundingFrequency || 'Quarterly',
      targetMaturityAmount: Number(acc.maturityAmount) || 0,
    });

    setScheduleModalData({
      summary,
      customerName: acc.customerName || acc.memberName || 'खातेदार',
      memberCode: acc.memberCode || '',
      cifNo: acc.cifNo || '',
      schemeName: acc.schemeName || matchedScheme?.schemeName || 'मुदत ठेव योजना',
      isSeniorCitizen: Boolean((acc as any).isSeniorCitizen),
    });
    setIsScheduleModalOpen(true);
  };

  const resetForm = () => {
    setEditingAccountId(null);
    setIsManualMaturityEdited(false);
    setIsManualMaturityDateEdited(false);
    setIsManualRateEdited(false);
    setMatchedSlab(null);
    const bId = formData.branchID || 1;
    setFormData({
      branchID: bId,
      customerID: 0,
      isSeniorCitizen: false,
      fdSchemeID: 0,
      accountNo: '',
      legacyAccountNumber: '',
      openingDate: '',
      depositAmount: 0,
      interestRate: 0,
      durationType: 'Months',
      durationValue: 12,
      durationInDays: 365,
      maturityDate: '',
      maturityAmount: 0,
      legacyAccruedInt: 0,
      lastInterestPostingDate: '2026-03-31',
      nomineeName: '',
      nomineeRelation: '',
      remarks: '३१/०३/२०२६ पूर्वीचे चालू मुदत ठेव स्थलांतर',
    });
    fetchNextAccountNo(bId);
    setError('');
    setSuccess('');
  };

  const handleEdit = (acc: FdAccountRecord) => {
    setEditingAccountId(acc.fdAccountID);
    setIsManualMaturityEdited(true); // Preserve recorded value from database
    setIsManualMaturityDateEdited(true); // Preserve recorded maturity date from database
    setIsManualRateEdited(true); // Preserve recorded rate from database
    const custId = acc.customerID || 0;
    const cust = (Array.isArray(customers) ? customers : []).find((c: any) => Number(c.customerID || c.id || c.customerId) === custId);
    const isSenior = (acc as any).isSeniorCitizen ?? isCustomerSeniorCitizen(cust);
    const selected = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === acc.fdSchemeID);
    const slabRes = resolveApplicableRateAndSlab(selected, acc.durationInDays || 0, isSenior);
    setMatchedSlab(slabRes.matchedSlab);

    setFormData({
      branchID: acc.branchID || 1,
      customerID: custId,
      isSeniorCitizen: isSenior,
      fdSchemeID: acc.fdSchemeID || 0,
      accountNo: acc.accountNo || '',
      legacyAccountNumber: acc.legacyAccountNumber || '',
      openingDate: acc.openingDate ? acc.openingDate.split('T')[0] : '',
      depositAmount: acc.depositAmount || 0,
      interestRate: acc.interestRate || 0,
      durationType: acc.durationType || 'Months',
      durationValue: acc.durationValue || 0,
      durationInDays: acc.durationInDays || 0,
      maturityDate: acc.maturityDate ? acc.maturityDate.split('T')[0] : '',
      maturityAmount: acc.maturityAmount || 0,
      legacyAccruedInt: acc.legacyAccruedInt || 0,
      lastInterestPostingDate: acc.lastInterestPostingDate ? acc.lastInterestPostingDate.split('T')[0] : '',
      nomineeName: acc.nomineeName || '',
      nomineeRelation: acc.nomineeRelation || '',
      remarks: acc.remarks || '३१/०३/२०२६ पूर्वीचे चालू मुदत ठेव स्थलांतर',
    });
    setError('');
    setSuccess('');
    setShowMigratedModal(false);

    if (formContainerRef.current) {
      formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    setTimeout(() => {
      depositAmountInputRef.current?.focus();
      depositAmountInputRef.current?.select();
    }, 150);
  };

  const handleDelete = async (id: number, accNo: string, force: boolean = false) => {
    if (obLock.isLocked) {
      setError('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. डिलीट करता येणार नाही.');
      return;
    }
    if (!force && !window.confirm(`तुम्हाला खरोखर मुदत ठेव खाते '${accNo}' डिलीट करायचे आहे का?`)) {
      return;
    }

    try {
      setLoading(true);
      setError('');
      setSuccess('');
      const res = await api.delete(`/FdAccounts/${id}${force ? '?force=true' : ''}`);
      const successMsg = res.data?.message || `मुदत ठेव खाते '${accNo}' यशस्वीरित्या डिलीट केले.`;
      setSuccess(successMsg);
      migratedLoadedRef.current = false;
      if (showMigratedModal) {
        await fetchMigratedAccounts();
      }
      fetchNextAccountNo(formData.branchID, formData.fdSchemeID);
      setSelectedBulkIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      if (editingAccountId === id) {
        resetForm();
      }
    } catch (err: any) {
      console.error(err);
      const errMsg = err.response?.data?.message || err.response?.data || 'खाते डिलीट करताना त्रुटी आली.';
      setError(errMsg);
      if (err.response?.data?.canForce) {
        if (window.confirm(`${errMsg}\n\nतुम्हाला तरीही हे खाते बळजबरीने (Force Delete) नष्ट करायचे आहे का?`)) {
          await handleDelete(id, accNo, true);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  const handleBulkDeleteSelected = async () => {
    if (obLock.isLocked) {
      setError('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. बल्क डिलीट करता येणार नाही.');
      return;
    }
    const ids = Array.from(selectedBulkIds);
    if (ids.length === 0) return;

    const selectedRows = migratedAccounts.filter((a) => selectedBulkIds.has(a.fdAccountID));
    const selectedTotal = selectedRows.reduce((sum, a) => sum + (Number(a.depositAmount) || 0), 0);

    if (
      !window.confirm(
        `⚠️ तुम्हाला खरोखर निवडलेली ${ids.length} स्थलांतरित मुदत ठेव खाती (एकूण मुद्दल: ₹${selectedTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) एकत्र डिलीट करायची आहेत का?\n\nडिलीट केल्यानंतर ताळेबंद शिल्लक आपोआप अपडेट होईल.`
      )
    ) {
      return;
    }

    try {
      setBulkDeleting(true);
      setError('');
      setSuccess('');
      const res = await api.post('/FdAccounts/BulkDeleteLegacy', { fdAccountIds: ids });
      setSuccess(
        res.data?.message ||
          `✅ निवडलेली ${res.data?.deletedCount ?? ids.length} स्थलांतरित खाती यशस्वीरित्या डिलीट केली!`
      );
      setSelectedBulkIds(new Set());
      invalidateApiCache('/api/Reports');
      migratedLoadedRef.current = false;
      await fetchMigratedAccounts();
      fetchNextAccountNo(formData.branchID, formData.fdSchemeID);
      if (editingAccountId && ids.includes(editingAccountId)) {
        resetForm();
      }
    } catch (err: any) {
      const errMsg = err?.response?.data?.message || err?.response?.data || 'बल्क डिलीट करताना त्रुटी आली.';
      setError(typeof errMsg === 'string' ? errMsg : 'बल्क डिलीट करताना त्रुटी आली.');
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (obLock.isLocked) {
      setError('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. बदल करता येणार नाही.');
      return;
    }
    setError('');
    setSuccess('');

    if (!formData.customerID) {
      setError('कृपया खातेदार (Customer / CIF) निवडा.');
      return;
    }
    if (formData.fdSchemeID === 0) {
      setError('कृपया ठेव योजना निवडा.');
      return;
    }
    if (!formData.openingDate) {
      setError('कृपया ठेव तारीख (Opening Date) टाका.');
      return;
    }
    const todayLocal = new Date();
    const todayYmd = `${todayLocal.getFullYear()}-${String(todayLocal.getMonth() + 1).padStart(2, '0')}-${String(todayLocal.getDate()).padStart(2, '0')}`;
    if (formData.openingDate > todayYmd) {
      setError('आरंभिक शिल्लक (OB) मुदत ठेवीची ठेव तारीख भविष्यातील (Future Date) असू शकत नाही. कृपया ३१ मार्च किंवा त्यापूर्वीची मूळ ठेव तारीख भरा.');
      return;
    }
    if (!formData.maturityDate) {
      setError('कृपया मुदतपूर्ती तारीख (Maturity Date) टाका.');
      return;
    }
    if (new Date(formData.maturityDate) <= new Date(formData.openingDate)) {
      setError('[RULE-FD-010] मुदतपूर्ती तारीख (Maturity Date) ही ठेव तारखेपेक्षा (Opening Date) पुढील असणे आवश्यक आहे.');
      return;
    }

    const depAmt = Number(formData.depositAmount) || 0;
    if (depAmt <= 0) {
      setError('ठेव मुद्दल रक्कम ० पेक्षा जास्त असणे आवश्यक आहे.');
      return;
    }

    const selectedScheme = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === Number(formData.fdSchemeID));
    let matAmt = Number(formData.maturityAmount) || 0;

    // Fallback to auto-calculated if 0 or empty
    if (matAmt <= 0) {
      matAmt = calculateMaturityAmount(
        depAmt,
        Number(formData.interestRate) || 0,
        formData.openingDate,
        formData.maturityDate,
        selectedScheme
      );
    }

    // [RULE-FD-009] Validation: Maturity Amount cannot be less than Principal
    const isMis = (selectedScheme?.interestType || '').toLowerCase().includes('mis');
    if (!isMis && matAmt < depAmt) {
      setError(`[RULE-FD-009] मुदतपूर्ती रक्कम (₹${matAmt}) ठेव मुद्दलापेक्षा (₹${depAmt}) कमी असू शकत नाही.`);
      return;
    }

    // [RULE-FD-001] Strict Customer-First Architecture: resolve CustomerID
    const targetCustId = Number(formData.customerID);
    const selectedCust = (Array.isArray(customers) ? customers : []).find((c: any) => Number(c.customerID || c.id || c.customerId) === targetCustId);
    const resolvedCustId = Number(selectedCust?.customerID || selectedCust?.id || targetCustId);

    if (!resolvedCustId || resolvedCustId <= 0) {
      setError('कृपया वैध खातेदार (Customer / CIF) निवडा.');
      return;
    }

    // [RULE-FD-LEGACY-DUP] Validation: Prevent duplicate Old Receipt No under same scheme & branch
    if (formData.legacyAccountNumber && formData.legacyAccountNumber.trim()) {
      const trimmedOldNo = formData.legacyAccountNumber.trim();
      const accountsForDupCheck = migratedLoadedRef.current
        ? (Array.isArray(migratedAccounts) ? migratedAccounts : [])
        : await fetchMigratedAccounts();
      const duplicateAcc = accountsForDupCheck.find(
        (acc) =>
          Number(acc.fdSchemeID) === Number(formData.fdSchemeID) &&
          (Number(formData.branchID) <= 0 || !acc.branchID || Number(acc.branchID) === Number(formData.branchID)) &&
          (acc.legacyAccountNumber || '').trim() === trimmedOldNo &&
          acc.fdAccountID !== editingAccountId
      );
      if (duplicateAcc) {
        const sName = selectedScheme?.schemeName || 'सदर योजना';
        const cName = duplicateAcc.customerName || duplicateAcc.memberName || 'खातेदार';
        setError(`[RULE-FD-DUP] या योजनेअंतर्गत (${sName}) जुना पावती क्र. '${trimmedOldNo}' आधीच खाते क्र. '${duplicateAcc.accountNo}' (${cName}) साठी नोंदवला आहे. एकाच योजनेमध्ये एक जुना पावती क्र. दोनदा सेव्ह करता येत नाही.`);
        return;
      }
    }

    setLoading(true);
    try {
      const payload = {
        ...formData,
        legacyAccountNumber: formData.legacyAccountNumber ? formData.legacyAccountNumber.trim() : null,
        lastInterestPostingDate: formData.lastInterestPostingDate ? formData.lastInterestPostingDate : null,
        customerID: resolvedCustId,
        depositAmount: depAmt,
        maturityAmount: matAmt,
        isLegacyAccount: true,
        status: 'Active'
      };

      if (editingAccountId) {
        await api.put(`/FdAccounts/${editingAccountId}`, {
          fdAccountID: editingAccountId,
          ...payload
        });
        setSuccess('मुदत ठेव खात्याची माहिती यशस्वीरित्या अपडेट झाली!');
      } else {
        const res = await api.post('/FdAccounts/Migrate', payload);
        const assignedNo = res.data?.accountNo || '';
        setSuccess(`जुन्या मुदत ठेव खात्याचे स्थलांतर यशस्वीरित्या झाले! ${assignedNo ? `(नवीन पावती क्र.: ${assignedNo})` : ''}`);
      }
      invalidateApiCache('/api/Reports');
      resetForm();
      migratedLoadedRef.current = false;
      if (showMigratedModal) {
        fetchMigratedAccounts();
      }
    } catch (err: any) {
      setError(err.response?.data?.message || err.response?.data || 'माहिती जतन करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const handleExportExcel = () => {
    if (filteredAccounts.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
    const rows = filteredAccounts.map((acc, i) => ({
      'अ.क्र.': i + 1,
      'नवीन पावती क्र.': formatAccountNo(acc.accountNo),
      'जुना पावती क्र.': acc.legacyAccountNumber || '-',
      'सीआयएफ क्र.': acc.cifNo || '-',
      'मेंबर कोड': acc.memberCode || '-',
      'खातेदाराचे नाव': acc.customerName || acc.memberName || '-',
      'योजनेचे नाव': acc.schemeName || '-',
      'ठेव तारीख (DD/MM/YYYY)': formatDateDisplay(acc.openingDate),
      'कालावधी': formatDurationDisplay(acc),
      'ठेव मुद्दल (₹)': acc.depositAmount || 0,
      'व्याजदर (%)': `${acc.interestRate || 0}%`,
      'मुदतपूर्ती दिनांक (DD/MM/YYYY)': formatDateDisplay(acc.maturityDate),
      'मुदतपूर्ती रक्कम (₹)': acc.maturityAmount || 0,
      'मागील जमा व्याज (₹)': acc.legacyAccruedInt || 0,
      'शेवटची व्याज तारीख (DD/MM/YYYY)': formatDateDisplay(acc.lastInterestPostingDate),
      'वारसदार नाव': acc.nomineeName || '-',
      'वारसदार नाते': acc.nomineeRelation || '-',
      'शेरा': acc.remarks || '-',
      'स्थिती': acc.status === 'Active' ? 'सक्रिय' : 'बंद'
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'FD_Migrated_List');
    const activeScheme = modalSchemeId !== 'ALL' ? (Array.isArray(schemes) ? schemes : []).find(s => getSchemeId(s) === modalSchemeId) : null;
    const cleanSchemeName = activeScheme ? `_${activeScheme.schemeName.replace(/[^a-zA-Z0-9_\u0900-\u097F]/g, '_')}` : '';
    XLSX.writeFile(wb, `FD_Migrated_Accounts${cleanSchemeName}_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const handlePrintModal = () => {
    window.print();
  };

  const formatCustomerLabel = (c: Customer) => {
    const nameParts = [c.firstName, c.middleName, c.lastName].filter(Boolean);
    let fullName = nameParts.join(' ').trim();
    if (!fullName) fullName = `खातेदार ID: ${c.customerID}`;

    const cifStr = c.cifNo ? `CIF: ${c.cifNo}` : '';
    const mobileStr = c.mobileNo ? `मो.: ${c.mobileNo}` : '';
    const details = [cifStr, mobileStr].filter(Boolean).join(' | ');
    return details ? `${fullName} (${details})` : fullName;
  };

  const customerLookupMap = React.useMemo(() => {
    const m = new Map<number, any>();
    (Array.isArray(customers) ? customers : []).forEach((c: any) => {
      const id = Number(c.customerID || c.id || c.customerId || 0);
      if (id > 0) m.set(id, c);
    });
    return m;
  }, [customers]);

  const branchLookupMap = React.useMemo(() => {
    const m = new Map<number, string>();
    (Array.isArray(branches) ? branches : []).forEach((b: any) => {
      const id = Number(b.branchID || b.id || 0);
      if (id > 0) m.set(id, b.branchName || '');
    });
    return m;
  }, [branches]);

  const filteredAccounts = (Array.isArray(migratedAccounts) ? migratedAccounts : [])
    .filter((acc) => {
      if (modalSchemeId !== 'ALL' && getSchemeId(acc) !== modalSchemeId) {
        return false;
      }
      if (modalStatusFilter !== 'ALL') {
        const st = (acc.status || 'Active') === 'Active' ? 'Active' : 'Closed';
        if (st !== modalStatusFilter) return false;
      }
      if (!searchTerm.trim()) return true;
      const term = searchTerm.toLowerCase();
      const custObj = acc.customerID ? customerLookupMap.get(Number(acc.customerID)) : null;
      const mobile = String((acc as any).mobileNo || custObj?.mobileNo || '');
      const branchNm = (acc as any).branchName || (acc.branchID ? branchLookupMap.get(Number(acc.branchID)) : '') || '';
      return (
        (acc.accountNo && acc.accountNo.toLowerCase().includes(term)) ||
        (acc.legacyAccountNumber && acc.legacyAccountNumber.toLowerCase().includes(term)) ||
        (acc.customerName && acc.customerName.toLowerCase().includes(term)) ||
        (acc.memberName && acc.memberName.toLowerCase().includes(term)) ||
        (acc.cifNo && acc.cifNo.toLowerCase().includes(term)) ||
        (acc.memberCode && acc.memberCode.toLowerCase().includes(term)) ||
        (mobile && mobile.toLowerCase().includes(term)) ||
        (branchNm && branchNm.toLowerCase().includes(term)) ||
        (acc.schemeName && acc.schemeName.toLowerCase().includes(term)) ||
        (acc.nomineeName && acc.nomineeName.toLowerCase().includes(term))
      );
    })
    .sort((a, b) => (a.accountNo || '').localeCompare(b.accountNo || '') || (a.fdAccountID - b.fdAccountID));

  const filteredDepositTotal = filteredAccounts.reduce((sum, a) => sum + (a.depositAmount || 0), 0);
  const filteredMaturityTotal = filteredAccounts.reduce((sum, a) => sum + (a.maturityAmount || 0), 0);
  const filteredAccruedTotal = filteredAccounts.reduce((sum, a) => sum + (a.legacyAccruedInt || 0), 0);

  const selectedCustomer = (Array.isArray(customers) ? customers : []).find((c: any) => 
    Number(c.customerID || c.id || c.customerId) === Number(formData.customerID)
  );

  const selectedScheme = (Array.isArray(schemes) ? schemes : []).find((s: any) => 
    getSchemeId(s) === Number(formData.fdSchemeID)
  );

  const labelClass = 'block text-[11px] font-bold text-[#5A1A14] mb-0.5';
  const inputClass = 'w-full text-[11px] border border-amber-300/80 rounded-md px-2 py-1 focus:ring-2 focus:ring-[#B44814]/20 focus:border-[#B44814] focus:outline-none bg-white text-[#4A1410] font-medium transition duration-150 h-[28px]';

  return (
    <div className="p-2.5 sm:p-3.5 max-w-6xl mx-auto min-h-full flex flex-col cbs-page-canvas text-[11px] font-sans">
      <OpeningBalanceLockBanner lock={obLock} />
      
      {/* Top Sleek Pastel Maroon Gold Header Banner */}
      <div className="cbs-top-banner rounded-xl px-4 py-2.5 mb-3 flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center gap-2.5">
          <div
            className="w-8 h-8 rounded-lg text-white flex items-center justify-center shadow-sm border border-amber-200/60 shrink-0"
            style={{ background: 'linear-gradient(135deg, #7C2418 0%, #B44814 55%, #D97706 100%)' }}
          >
            <Landmark size={17} className="stroke-[2.4]" />
          </div>
          <div>
            <h1 className="text-sm font-extrabold text-[#4A1410] tracking-tight flex items-center gap-2 flex-wrap">
              <span>मुदत ठेव सुरुवातीची शिल्लक स्थलांतर</span>
              <span className="text-[10px] font-semibold text-[#9A3412] font-mono hidden sm:inline">(FD Opening Balance Migration)</span>
              {editingAccountId && (
                <span className="bg-amber-100 text-[#7C2418] text-[10px] font-black px-2 py-0.5 rounded-full border border-amber-300 animate-pulse">
                  ✏️ संपादन चालू (#{editingAccountId})
                </span>
              )}
            </h1>
            <p className="text-[11px] text-[#7A5243] font-medium">
              ३१ मार्च पूर्वीची जुनी मुदत ठेव खाती, पावती क्रमांक, मुद्दल रक्कम, व्याजदर व मुदतपूर्ती रक्कम स्थलांतर व्यवस्थापन
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          {editingAccountId && (
            <button
              type="button"
              onClick={resetForm}
              className="px-2.5 py-1.5 bg-amber-100/80 hover:bg-amber-200/80 text-[#5A1A14] border border-amber-300 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
              title="संपादन रद्द करा"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>संपादन रद्द करा</span>
            </button>
          )}

          <button
            type="button"
            onClick={resetForm}
            className="px-2.5 py-1.5 bg-white/90 hover:bg-amber-50 text-[#5A1A14] border border-amber-300/90 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="नवीन फॉर्म रिकामा करा"
          >
            <Plus className="w-3.5 h-3.5 text-[#B44814]" />
            <span>नवीन नोंद</span>
          </button>

          {/* DOWNLOAD EXCEL TEMPLATE FORMAT */}
          <button
            type="button"
            onClick={() => downloadFdObSampleExcel(schemes, branches, customers)}
            className="px-2.5 py-1.5 bg-white/90 hover:bg-amber-50 text-[#5A1A14] border border-amber-300/90 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="मुदत ठेव सुरुवातीची शिल्लक एक्सेल इम्पोर्टसाठी तयार Customer-First नमुना फॉरमॅट डाउनलोड करा"
          >
            <Download className="w-3.5 h-3.5 text-[#B44814]" />
            <span>📥 नमुना एक्सेल</span>
          </button>

          {/* OPEN EXCEL BULK IMPORT + TALLY PREVIEW MODAL */}
          <button
            type="button"
            disabled={obLock.isLocked}
            onClick={async () => {
              if (!migratedLoadedRef.current) {
                await fetchMigratedAccounts();
              }
              setShowExcelImportModal(true);
            }}
            className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
            title="एक्सेलमधून मुदत ठेव डेटा अपलोड करून प्रिव्ह्यूमध्ये संपादन, Tally व एकत्र सेव्ह करा"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>📂 एक्सेल इम्पोर्ट</span>
          </button>

          {/* SYNC WITH FINANCIAL STATEMENTS BUTTON */}
          <button
            type="button"
            onClick={handleSyncFinancialStatements}
            disabled={syncingFinancials}
            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer disabled:opacity-50"
            title="मुदत ठेव सुरुवातीची शिल्लक व साचलेले व्याज आर्थिक पत्रके (ताळेबंद / तेरीज) सह सिंक करा"
          >
            <Scale className={`w-3.5 h-3.5 ${syncingFinancials ? 'animate-spin' : ''}`} />
            <span>{syncingFinancials ? 'सिंक होत आहे...' : '📊 आर्थिक पत्रक सिंक करा'}</span>
          </button>

          {/* VIEW LIST BUTTON -> Opens Pop-up List Modal */}
          <button
            type="button"
            onClick={() => {
              fetchMigratedAccounts();
              setShowMigratedModal(true);
            }}
            className="cbs-btn-primary px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
            title="सर्व स्थलांतरित मुदत ठेव यादी पॉप-अप मध्ये पहा"
          >
            <Layers className="w-4 h-4" />
            <span>📋 नोंदवलेली खाती पहा</span>
          </button>
        </div>
      </div>

      {/* Alert Messages */}
      {error && (
        <div className="mb-3 p-2.5 bg-rose-50 border border-rose-300 text-rose-800 rounded-lg flex items-center gap-2 text-xs font-bold shadow-2xs">
          <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError('')} className="font-bold text-rose-400 hover:text-rose-700 text-sm cursor-pointer">×</button>
        </div>
      )}

      {success && (
        <div className="mb-3 p-2.5 bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-lg flex items-center gap-2 text-xs font-bold shadow-2xs">
          <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
          <span className="flex-1">{success}</span>
          <button onClick={() => setSuccess('')} className="font-bold text-emerald-500 hover:text-emerald-700 text-sm cursor-pointer">×</button>
        </div>
      )}

      {/* MAIN SINGLE UNIFIED FORM */}
      <div 
        ref={formContainerRef}
        className={`cbs-card p-3.5 sm:p-4 space-y-3 transition-all duration-300 ${
          editingAccountId ? '!border-[#B44814] ring-2 ring-[#B44814]/20 !bg-[#FFFBF7]' : ''
        }`}
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          
          {/* Section 1: Customer & Scheme Details */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1.5">
              <UserCheck className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">१. शाखा, खातेदार व ठेव योजना (Branch, Customer & Scheme)</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-3">
                <div className="flex items-center justify-between min-h-[22px] mb-1">
                  <label className="text-[11px] font-bold text-gray-700">शाखा (Branch)</label>
                </div>
                <select
                  name="branchID"
                  value={formData.branchID}
                  onChange={handleChange}
                  disabled={!isHOUser}
                  className={`${inputClass} disabled:bg-slate-100 disabled:text-slate-600`}
                >
                  {(isHOUser ? (Array.isArray(branches) ? branches : []) : (Array.isArray(branches) ? branches : []).filter(b => Number(b.branchID) === (getLockedBranchId(user) ?? formData.branchID))).map((b) => (
                    <option key={b.branchID} value={b.branchID}>
                      {b.branchName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-6">
                <div className="flex items-center justify-between min-h-[22px] mb-1">
                  <label className="text-[11px] font-bold text-gray-700">
                    खातेदार निवडा (Customer / CIF) <span className="text-red-500">*</span>
                  </label>
                  {selectedCustomer && (
                    <span className="text-[10px] text-[#5A1A14] font-bold bg-amber-50 px-1.5 py-0.2 rounded border border-amber-200 font-mono">
                      {selectedCustomer.cifNo ? `CIF: ${selectedCustomer.cifNo}` : (selectedCustomer.legacyCustomerNo ? `जुना: ${selectedCustomer.legacyCustomerNo}` : `ID: ${selectedCustomer.customerID}`)}
                    </span>
                  )}
                </div>
                <CustomerSearchSelect
                  customers={customers}
                  value={formData.customerID || ''}
                  onChange={(val) => {
                    const custId = val ? Number(val) : 0;
                    const cust = (Array.isArray(customers) ? customers : []).find((c: any) => Number(c.customerID || c.id || c.customerId) === custId);
                    const isSenior = isCustomerSeniorCitizen(cust);
                    const selected = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === formData.fdSchemeID);

                    let newRate = formData.interestRate;
                    let slabMatch = matchedSlab;
                    if (selected && !isManualRateEdited) {
                      const res = resolveApplicableRateAndSlab(selected, formData.durationInDays, isSenior);
                      newRate = res.rate;
                      slabMatch = res.matchedSlab;
                    }

                    const newMatAmt = (!isManualMaturityEdited && selected)
                      ? calculateMaturityAmount(formData.depositAmount, newRate, formData.openingDate, formData.maturityDate, selected)
                      : formData.maturityAmount;

                    setMatchedSlab(slabMatch);
                    setFormData(prev => ({ 
                      ...prev, 
                      customerID: custId,
                      isSeniorCitizen: isSenior,
                      interestRate: newRate,
                      maturityAmount: newMatAmt
                    }));
                  }}
                  placeholder="-- खातेदार (CIF / नाव / मोबाईलने शोधा) --"
                />
                {selectedCustomer && (
                  <div className="mt-1 flex items-center justify-between text-[11px] bg-amber-50/70 border border-amber-200 px-2 py-1 rounded text-[#4A1410] font-bold shadow-2xs">
                    <div className="flex items-center gap-1.5 truncate">
                      <span className="text-[#9A3412]">👤 खातेदार:</span>
                      <span className="font-extrabold text-slate-900">
                        {selectedCustomer.fullName || [selectedCustomer.firstName, selectedCustomer.middleName, selectedCustomer.lastName].filter(Boolean).join(' ') || (selectedCustomer as any).customerName}
                      </span>
                      {selectedCustomer.cifNo && (
                        <span className="text-[10px] font-mono font-bold px-1.5 py-0.2 rounded bg-amber-100 text-[#5A1A14] border border-amber-300 ml-1">
                          CIF: {selectedCustomer.cifNo}
                        </span>
                      )}
                    </div>
                    {selectedCustomer.mobileNo && (
                      <span className="text-slate-600 font-mono text-[10px] shrink-0 ml-2">
                        📱 {selectedCustomer.mobileNo}
                      </span>
                    )}
                  </div>
                )}
                <div className="mt-1.5 flex items-center justify-between text-[11px] bg-amber-50/80 border border-amber-200 px-2 py-1 rounded text-amber-950 font-bold shadow-2xs">
                  <label htmlFor="isSeniorCitizen" className="flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      id="isSeniorCitizen"
                      name="isSeniorCitizen"
                      checked={formData.isSeniorCitizen}
                      onChange={handleChange}
                      className="w-3.5 h-3.5 text-primary rounded border-amber-300 focus:ring-primary cursor-pointer"
                    />
                    <span className="text-[11px]">👴 खातेदार ज्येष्ठ नागरिक (वय ६०+ सवलत लागू)</span>
                  </label>
                  {formData.isSeniorCitizen ? (
                    <span className="text-[9px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded font-bold border border-emerald-300">
                      सवलत सक्रिय (+०.५०% / स्लॅब दर)
                    </span>
                  ) : (
                    <span className="text-[9px] text-gray-500 font-normal">
                      (नियमित व्याजदर)
                    </span>
                  )}
                </div>
              </div>

              <div className="sm:col-span-3">
                <div className="flex items-center justify-between min-h-[22px] mb-1">
                  <label className="text-[11px] font-bold text-gray-700">
                    मुदत ठेव योजना (FD Scheme) <span className="text-red-500">*</span>
                  </label>
                </div>
                <select name="fdSchemeID" value={formData.fdSchemeID} onChange={handleSchemeChange} className={inputClass} required>
                  <option value="0">-- योजना निवडा --</option>
                  {(Array.isArray(schemes) ? schemes : []).map((s: any) => {
                    const isSlab = s.schemeDurationModel === 'Slab';
                    const slabCount = s.slabs?.length || 0;
                    const durationInfo = isSlab ? `[स्लॅब पद्धत: ${slabCount} स्लॅब्स]` : `${s.durationMonths} महिने (${s.interestRate}%)`;
                    const codeInfo = s.schemeCode ? `(${s.schemeCode})` : '';
                    return (
                      <option key={getSchemeId(s)} value={getSchemeId(s)}>
                        {s.schemeName} {codeInfo} - {durationInfo}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>
          </div>

          {/* Section 2: Deposit Amount, Rates & Dates (Standardized 3x3 Grid) */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-3">
            <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1.5">
              <IndianRupee className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">२. ठेव मुद्दल, कालावधी, पावती क्र. व मुदतपूर्ती माहिती (Deposit, Tenor & Maturity)</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {/* Row 1, Col 1: नवीन खाते क्र. */}
              <div>
                <div className="flex items-center justify-between min-h-[22px] mb-1">
                  <label className="text-[11px] font-bold text-gray-700">
                    नवीन खाते क्र. (14-Digit CBS Account No) <span className="text-red-500">*</span>
                  </label>
                  <span className="text-[9px] bg-emerald-100 text-emerald-800 px-1 py-0.2 rounded font-bold border border-emerald-300" title="सिस्टीम स्वयंचलित युनिक अनुक्रमांक वाटप करेल">
                    ⚡ ऑटो अनुक्रमांक
                  </span>
                </div>
                <input
                  type="text"
                  name="accountNo"
                  value={formData.accountNo}
                  onChange={handleChange}
                  className={`${inputClass} font-mono font-bold text-primary bg-amber-50/20`}
                  placeholder="उदा. 001-401-0000001-1 (स्वयंचलित)"
                  required
                />
              </div>

              {/* Row 1, Col 2: जुना पावती क्र. */}
              <div>
                <div className="flex items-center justify-between min-h-[22px] mb-1">
                  <label className="text-[11px] font-bold text-gray-700">
                    जुना पावती क्र. (Old Receipt No)
                  </label>
                  {duplicateLegacyAccount ? (
                    <span className="text-[9px] bg-red-100 text-red-700 px-1 py-0.2 rounded font-bold border border-red-300 animate-pulse">
                      ⚠️ डुप्लिकेट क्रमांक!
                    </span>
                  ) : (
                    <span className="text-[9px] text-amber-700 font-semibold">फक्त अंकात</span>
                  )}
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  name="legacyAccountNumber"
                  value={formData.legacyAccountNumber}
                  onChange={handleChange}
                  className={`${inputClass} font-mono font-bold ${
                    duplicateLegacyAccount
                      ? 'text-red-900 bg-red-50 border-red-400 focus:border-red-600 focus:ring-1 focus:ring-red-500'
                      : 'text-amber-900 bg-amber-50/40 border-amber-300 focus:border-amber-500'
                  }`}
                  placeholder="उदा. 1024"
                  title="फक्त अंक (0-9) टाका"
                />
                {duplicateLegacyAccount && (
                  <p className="text-[10px] text-red-600 font-semibold mt-1 leading-tight flex items-start gap-1">
                    <span>⚠️</span>
                    <span>
                      हा क्र. आधीच खाते <strong>{duplicateLegacyAccount.accountNo}</strong> ({duplicateLegacyAccount.customerName || duplicateLegacyAccount.memberName || 'खातेदार'}) साठी वापरलेला आहे.
                    </span>
                  </p>
                )}
              </div>

              {/* Row 1, Col 3: ठेव मुद्दल रक्कम */}
              <div>
                <div className="flex items-center justify-between min-h-[22px] mb-1">
                  <label className="text-[11px] font-bold text-gray-700">
                    ठेव मुद्दल रक्कम (Deposit Amount ₹) <span className="text-red-500">*</span>
                  </label>
                </div>
                <input
                  ref={depositAmountInputRef}
                  type="number"
                  name="depositAmount"
                  value={formData.depositAmount || ''}
                  onChange={handleChange}
                  onFocus={(e) => e.target.select()}
                  className={`${inputClass} font-mono font-bold text-emerald-700`}
                  min="1"
                  placeholder="उदा. 100000"
                  required
                />
              </div>

              {/* Row 2, Col 1: ठेव तारीख */}
              <div>
                <div className="flex items-center justify-between min-h-[22px] mb-1">
                  <label className="text-[11px] font-bold text-gray-700">
                    ठेव तारीख (Opening Date) <span className="text-red-500">*</span>
                  </label>
                </div>
                <CbsDateInput
                  name="openingDate"
                  value={formData.openingDate}
                  onChange={handleChange}
                  className={inputClass}
                  required
                />
              </div>

              {/* Row 2, Col 2: ठेव कालावधी (Duration Value + Unit Select) */}
              <div>
                <div className="flex items-center justify-between min-h-[22px] mb-1">
                  <label className="text-[11px] font-bold text-gray-700 flex items-center gap-1">
                    <span>कालावधी (Tenor / Duration)</span>
                    <span className="text-red-500">*</span>
                  </label>
                  <span className="text-[9px] bg-primary/10 text-primary font-bold px-1.5 py-0.2 rounded font-mono border border-primary/20">
                    एकूण: {formData.durationInDays || 0} दिवस
                  </span>
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    name="durationValue"
                    value={formData.durationValue || ''}
                    onChange={handleChange}
                    className={`${inputClass} font-mono font-bold w-1/2`}
                    min="1"
                    placeholder="उदा. 90 किंवा 12"
                    required
                  />
                  <select
                    name="durationType"
                    value={formData.durationType}
                    onChange={handleChange}
                    className={`${inputClass} font-bold w-1/2`}
                  >
                    <option value="Days">दिवस (Days)</option>
                    <option value="Months">महिने (Months)</option>
                    <option value="Years">वर्षे (Years)</option>
                  </select>
                </div>
              </div>

              {/* Row 2, Col 3: मुदतपूर्ती तारीख */}
              <div>
                <div className="flex items-center justify-between min-h-[22px] mb-1">
                  <label className="text-[11px] font-bold text-gray-700 flex items-center gap-1">
                    <span>मुदतपूर्ती तारीख (Maturity Date)</span>
                    <span className="text-red-500">*</span>
                  </label>
                  <div className="flex items-center gap-1">
                    {isManualMaturityDateEdited ? (
                      <span className="text-[9px] bg-amber-100 text-amber-900 px-1 py-0.2 rounded font-bold border border-amber-300" title="मॅन्युअली बदललेली तारीख">
                        ✏️ मॅन्युअल
                      </span>
                    ) : (
                      <span className="text-[9px] bg-emerald-100 text-emerald-800 px-1 py-0.2 rounded font-bold border border-emerald-300" title="योजनेनुसार आलेली तारीख">
                        ⚡ ऑटो
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handleRecalculateMaturityDate}
                      className="text-[10px] text-primary hover:text-primary-dark font-bold underline cursor-pointer flex items-center gap-0.5"
                      title="योजनेच्या कालावधीप्रमाणे पुन्हा तारीख आणा"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      <span>री-कॅल्क</span>
                    </button>
                  </div>
                </div>
                <CbsDateInput
                  name="maturityDate"
                  value={formData.maturityDate}
                  onChange={handleChange}
                  className={`${inputClass} font-mono font-bold ${
                    isManualMaturityDateEdited ? 'text-amber-900 bg-amber-50/40 border-amber-300' : 'text-primary bg-amber-50/20'
                  }`}
                  required
                />
              </div>

              {/* Slabs Visual Strip: Displayed when scheme follows Slab model */}
              {selectedScheme && selectedScheme.schemeDurationModel === 'Slab' && (
                <div className="sm:col-span-2 md:col-span-3 -mt-0.5">
                  {matchedSlab ? (
                    <div className="bg-emerald-50/90 border border-emerald-300 rounded p-2 text-emerald-950 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
                      <div className="flex items-center gap-2">
                        <span className="text-base shrink-0">🎯</span>
                        <div>
                          <div className="text-[11px] font-bold text-emerald-900">
                            लागू कालावधी स्लॅब: <span className="font-extrabold underline">{matchedSlab.fromDays} ते {matchedSlab.toDays} दिवस</span>
                            <span className="ml-1.5 text-[10px] text-emerald-700 font-mono font-bold">
                              (एकूण कालावधी: {formData.durationInDays} दिवस)
                            </span>
                          </div>
                          <div className="text-[10px] text-emerald-800">
                            मंजूर स्लॅब व्याजदर: <strong className="font-mono text-emerald-950 text-xs font-black">{formData.interestRate}%</strong>
                            {formData.isSeniorCitizen && (
                              <span className="text-amber-800 font-bold ml-1">
                                (👴 ज्येष्ठ नागरिक सवलत दर समाविष्ट)
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 flex-wrap">
                        {(Array.isArray(selectedScheme.slabs) ? selectedScheme.slabs : []).filter((sl: any) => sl && sl.isActive !== false).map((sl: any, idx: number) => {
                          const isThisMatched = sl === matchedSlab || (matchedSlab && sl.slabID === matchedSlab.slabID);
                          const slRate = formData.isSeniorCitizen ? (sl.seniorCitizenRate || sl.interestRate) : sl.interestRate;
                          return (
                            <span
                              key={idx}
                              className={`text-[9px] px-1.5 py-0.5 rounded font-mono font-bold border transition-all ${
                                isThisMatched
                                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs ring-1 ring-emerald-400 scale-105'
                                  : 'bg-white text-emerald-900 border-emerald-200 opacity-75'
                              }`}
                            >
                              {sl.fromDays}-{sl.toDays}द: {slRate}%
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="bg-amber-50 border border-amber-300 rounded p-2 text-amber-950 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
                      <div className="flex items-center gap-2">
                        <span className="text-base shrink-0">⚠️</span>
                        <div>
                          <div className="text-[11px] font-bold text-amber-900">
                            कालावधी स्लॅब मॅच झाला नाही (एकूण कालावधी: {formData.durationInDays} दिवस)
                          </div>
                          <div className="text-[10px] text-amber-800">
                            योजना मर्यादा: {selectedScheme.minDurationDays || 1} ते {selectedScheme.maxDurationDays || 'अमर्याद'} दिवस. योजनेचा मूळ दर {formData.interestRate}% लागू ठेवला आहे.
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 flex-wrap">
                        {(Array.isArray(selectedScheme.slabs) ? selectedScheme.slabs : []).filter((sl: any) => sl && sl.isActive !== false).map((sl: any, idx: number) => (
                          <span
                            key={idx}
                            className="text-[9px] px-1.5 py-0.5 rounded font-mono font-bold border bg-white text-amber-900 border-amber-200"
                          >
                            {sl.fromDays}-{sl.toDays}द: {formData.isSeniorCitizen ? (sl.seniorCitizenRate || sl.interestRate) : sl.interestRate}%
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Row 3, Col 1: व्याजदर */}
              <div>
                <div className="flex items-center justify-between min-h-[22px] mb-1">
                  <label className="text-[11px] font-bold text-gray-700">
                    व्याजदर (% p.a.) <span className="text-red-500">*</span>
                  </label>
                  <div className="flex items-center gap-1">
                    {isManualRateEdited ? (
                      <span className="text-[9px] bg-amber-100 text-amber-900 px-1 py-0.2 rounded font-bold border border-amber-300" title="मॅन्युअली बदललेला व्याजदर">
                        ✏️ मॅन्युअल
                      </span>
                    ) : (
                      <span className="text-[9px] bg-emerald-100 text-emerald-800 px-1 py-0.2 rounded font-bold border border-emerald-300" title="योजना / स्लॅबनुसार स्वयंचलित दर">
                        ⚡ {matchedSlab ? 'स्लॅब ऑटो' : 'ऑटो'}
                      </span>
                    )}
                    {isManualRateEdited && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsManualRateEdited(false);
                          const selected = (Array.isArray(schemes) ? schemes : []).find((s: any) => getSchemeId(s) === formData.fdSchemeID);
                          const slabRes = resolveApplicableRateAndSlab(selected, formData.durationInDays, formData.isSeniorCitizen);
                          setMatchedSlab(slabRes.matchedSlab);
                          const newMat = !isManualMaturityEdited
                            ? calculateMaturityAmount(formData.depositAmount, slabRes.rate, formData.openingDate, formData.maturityDate, selected)
                            : formData.maturityAmount;
                          setFormData(prev => ({ ...prev, interestRate: slabRes.rate, maturityAmount: newMat }));
                        }}
                        className="text-[10px] text-primary hover:text-primary-dark font-bold underline cursor-pointer flex items-center gap-0.5"
                        title="योजनेचा मूळ किंवा स्लॅब दर पुन्हा आणा"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                        <span>री-कॅल्क</span>
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="number"
                  step="0.01"
                  name="interestRate"
                  value={formData.interestRate}
                  onChange={handleChange}
                  className={`${inputClass} font-mono font-bold ${
                    isManualRateEdited ? 'text-amber-900 bg-amber-50/40 border-amber-300' : 'text-primary bg-amber-50/20'
                  }`}
                  required
                />
              </div>

              {/* Row 3, Col 2: मुदतपूर्ती रक्कम */}
              <div>
                <div className="flex items-center justify-between min-h-[22px] mb-1">
                  <label className="text-[11px] font-bold text-gray-700">
                    मुदतपूर्ती रक्कम (Maturity ₹) <span className="text-red-500">*</span>
                  </label>
                  <div className="flex items-center gap-1">
                    {isManualMaturityEdited ? (
                      <span className="text-[9px] bg-amber-100 text-amber-900 px-1 py-0.2 rounded font-bold border border-amber-300" title="जुन्या छापील पावतीप्रमाणे मॅन्युअली बदललेले">
                        ✏️ मॅन्युअल
                      </span>
                    ) : (
                      <span className="text-[9px] bg-emerald-100 text-emerald-800 px-1 py-0.2 rounded font-bold border border-emerald-300" title="सिस्टीमने आपोआप मोजलेले">
                        ⚡ ऑटो
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handleRecalculateMaturity}
                      className="text-[10px] text-primary hover:text-primary-dark font-bold underline cursor-pointer flex items-center gap-0.5"
                      title="सूत्राप्रमाणे पुन्हा स्वयं-गणना करा"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      <span>री-कॅल्क</span>
                    </button>
                    {Number(formData.depositAmount) > 0 && formData.maturityDate && (
                      <button
                        type="button"
                        onClick={handleOpenFormSchedule}
                        className="bg-[#B44814] hover:bg-[#9A3412] active:scale-95 text-white px-1.5 py-0.5 rounded text-[10px] font-bold shadow-xs hover:shadow flex items-center gap-0.5 transition-all cursor-pointer whitespace-nowrap ml-1"
                        title="सविस्तर तिमाही/मासिक व्याज तक्ता व वेळापत्रक पहा"
                      >
                        <span>📊</span>
                        <span>व्याज तक्ता</span>
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="number"
                  name="maturityAmount"
                  value={formData.maturityAmount || ''}
                  onChange={handleChange}
                  onFocus={(e) => e.target.select()}
                  className={`${inputClass} font-mono font-bold ${
                    isManualMaturityEdited ? 'text-amber-900 bg-amber-50/40 border-amber-300' : 'text-primary bg-amber-50/20'
                  }`}
                  placeholder="उदा. 108243"
                  required
                />
                {formData.maturityAmount > 0 && formData.depositAmount > 0 && (
                  <div className="flex justify-between items-center mt-1">
                    <p className="text-[9px] text-gray-500 font-medium">
                      <span>अंदाजित व्याज: </span>
                      <span className="font-bold text-emerald-700 font-mono">
                        +₹{Math.max(0, formData.maturityAmount - formData.depositAmount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </span>
                    </p>
                    <button
                      type="button"
                      onClick={handleOpenFormSchedule}
                      className="text-[10px] text-[#9A3412] hover:text-[#5A1A14] font-bold hover:underline flex items-center gap-0.5 cursor-pointer"
                      title="सविस्तर तिमाही/मासिक व्याज तक्ता पहा"
                    >
                      <span>📊 वेळापत्रक तक्ता</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Row 3, Col 3: शेवटची व्याज तारीख व साचलेले जुने व्याज */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="flex items-center justify-between min-h-[22px] mb-1">
                    <label className="text-[11px] font-bold text-gray-700 truncate" title="शेवटची व्याज तारीख (Last Int. Date)">
                      शेवटची तारीख
                    </label>
                    {formData.lastInterestPostingDate && (
                      <span className="text-[8px] bg-amber-100 text-[#7C2418] px-1 py-0.2 rounded font-bold border border-amber-300">
                        कट-ऑफ
                      </span>
                    )}
                  </div>
                  <CbsDateInput
                    name="lastInterestPostingDate"
                    max="2026-03-31"
                    value={formData.lastInterestPostingDate}
                    onChange={handleChange}
                    className={inputClass}
                    title="जुन्या सॉफ्टवेअरमध्ये ज्या तारखेपर्यंत व्याज झाले होते ती तारीख (जास्तीत जास्त 31/03/2026)"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between min-h-[22px] mb-1">
                    <label className="text-[11px] font-bold text-gray-700 truncate" title="साचलेले जुने व्याज (Accrued Int. ₹)">
                      साचलेले व्याज ₹
                    </label>
                    {selectedScheme && (
                      <span
                        className={`text-[8px] px-1 py-0.2 rounded font-bold border truncate ${
                          (selectedScheme.interestPostingMethod || '').trim().toLowerCase() === 'on interest'
                            ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                            : 'bg-amber-100 text-amber-900 border-amber-300'
                        }`}
                        title={
                          (selectedScheme.interestPostingMethod || '').trim().toLowerCase() === 'on interest'
                            ? "चक्रवाढ योजना (On Interest): हे व्याज ताळेबंदात मुख्य 'मुदत ठेव' खात्यात (ठेवी) जमा होईल"
                            : "साधी योजना (On Principal): हे व्याज ताळेबंदात स्वतंत्र 'देणे व्याज तरतूद' खात्यात दिसेल"
                        }
                      >
                        {(selectedScheme.interestPostingMethod || '').trim().toLowerCase() === 'on interest'
                          ? '🏦 ठेवीत जमा'
                          : '📌 देणे तरतूद'}
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    name="legacyAccruedInt"
                    value={formData.legacyAccruedInt || ''}
                    onChange={handleChange}
                    className={`${inputClass} font-mono font-bold text-amber-800 bg-amber-50/20`}
                    placeholder="0.00"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Nominee & Remarks */}
          <div className="bg-primary/5 p-3.5 rounded-sm border border-primary/20 space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-primary/20 pb-1.5">
              <BookOpen className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">३. वारसदार व शेरा (Nominee & Remarks)</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <div className="flex items-center justify-between min-h-[22px] mb-1">
                  <label className="text-[11px] font-bold text-gray-700">वारसदाराचे नाव (Nominee Name)</label>
                </div>
                <input
                  type="text"
                  name="nomineeName"
                  value={formData.nomineeName}
                  onChange={handleChange}
                  className={inputClass}
                  placeholder="उदा. सुनीता रमेश पाटील"
                />
              </div>

              <div>
                <div className="flex items-center justify-between min-h-[22px] mb-1">
                  <label className="text-[11px] font-bold text-gray-700">वारसदाराशी नाते (Relation)</label>
                </div>
                <input
                  type="text"
                  name="nomineeRelation"
                  value={formData.nomineeRelation}
                  onChange={handleChange}
                  className={inputClass}
                  placeholder="उदा. पत्नी / मुलगा"
                />
              </div>

              <div>
                <div className="flex items-center justify-between min-h-[22px] mb-1">
                  <label className="text-[11px] font-bold text-gray-700">शेरा (Remarks)</label>
                </div>
                <input
                  type="text"
                  name="remarks"
                  value={formData.remarks}
                  onChange={handleChange}
                  className={inputClass}
                  placeholder="उदा. जुनी मुदत ठेव स्थलांतर"
                />
              </div>
            </div>
          </div>

          {/* Form Action Buttons */}
          <div className="pt-2 flex justify-end gap-2 border-t border-gray-200">
            <button
              type="button"
              onClick={resetForm}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-sm text-xs border border-slate-300 cursor-pointer shadow-2xs flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{editingAccountId ? 'संपादन रद्द करा' : 'नवीन फॉर्म (Reset)'}</span>
            </button>

            <button
              type="submit"
              disabled={loading || obLock.isLocked}
              className={`px-6 py-2 ${
                editingAccountId ? 'bg-amber-600 hover:bg-amber-700' : 'bg-primary hover:opacity-90'
              } text-white font-bold rounded-sm text-xs shadow-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-all`}
            >
              <Save className="w-4 h-4" />
              <span>{loading ? 'जतन होत आहे...' : editingAccountId ? 'बदल सेव्ह करा (Update)' : 'मुदत ठेव स्थलांतर सेव्ह करा (Migrate FD)'}</span>
            </button>
          </div>

        </form>
      </div>

      {/* ========================================================================= */}
      {/* POP-UP MODAL: MIGRATED FD ACCOUNTS LIST (COMPACT SINGLE-LINE ERP)         */}
      {/* ========================================================================= */}
      {showMigratedModal && (
        <div className="fixed inset-0 bg-[#3B0F0B]/55 backdrop-blur-xs flex items-center justify-center z-50 p-1.5 sm:p-3 overflow-y-auto animate-in fade-in duration-150">
          <div className="cbs-list-modal-shell w-[98vw] max-w-[1580px] max-h-[94vh] flex flex-col overflow-hidden">
            
            {/* Modal Header */}
            <div
              className="text-white px-4 py-2.5 flex justify-between items-center shrink-0 border-b border-amber-300/40"
              style={{ background: 'linear-gradient(135deg, #5A1A14 0%, #9A3412 58%, #B44814 100%)' }}
            >
              <div className="flex items-center gap-2.5 flex-wrap">
                <div className="w-7 h-7 rounded-lg bg-white/15 border border-amber-200/40 flex items-center justify-center">
                  <Landmark className="w-4 h-4 text-amber-100" />
                </div>
                <h2 className="text-sm font-extrabold tracking-tight">
                  स्थलांतरित मुदत ठेव (FD) यादी (Migrated FD Accounts)
                </h2>
                <span className="bg-amber-300/20 border border-amber-200/40 text-amber-50 text-[10.5px] px-2.5 py-0.5 rounded-full font-mono font-bold">
                  एकूण: {filteredAccounts.length} खाती
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowMigratedModal(false)}
                className="text-amber-100 hover:text-white hover:bg-white/15 p-1 rounded-lg transition-colors cursor-pointer"
                title="बंद करा (Close)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Filter Toolbar */}
            <div className="px-3 py-2 bg-[#FDF4EF] border-b border-amber-200/80 flex flex-wrap justify-between items-center gap-2 shrink-0">
              <div className="flex flex-wrap items-center gap-1.5 flex-1">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#9A3412]/70 absolute left-2.5 top-2" />
                  <input 
                    type="text" 
                    placeholder="खाते क्र., पावती क्र., नाव, CIF, मोबाईल, वारसदार..." 
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-8 pr-6 py-1 border border-amber-300/90 rounded-md text-[11px] h-[28px] w-56 lg:w-64 focus:outline-none focus:border-[#B44814] focus:ring-2 focus:ring-[#B44814]/15 bg-white text-[#4A1410] font-medium"
                  />
                  {searchTerm && (
                    <button 
                      type="button"
                      onClick={() => setSearchTerm('')} 
                      className="absolute right-2 top-1.5 text-[#8C5E4F] hover:text-[#4A1410] text-xs cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>

                {/* Scheme Filter Dropdown */}
                <select
                  value={modalSchemeId}
                  onChange={(e) => setModalSchemeId(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
                  className="text-[11px] border border-amber-300/90 rounded-md px-2 py-0.5 h-[28px] bg-white text-[#4A1410] font-medium focus:outline-none focus:border-[#B44814] max-w-[220px]"
                  title="योजना निवडून खाती फिल्टर करा"
                >
                  <option value="ALL">सर्व योजना ({(Array.isArray(migratedAccounts) ? migratedAccounts : []).length})</option>
                  {(Array.isArray(schemes) ? schemes : []).map((s: any) => {
                    const sid = getSchemeId(s);
                    const countInScheme = (Array.isArray(migratedAccounts) ? migratedAccounts : []).filter((a: any) => getSchemeId(a) === sid).length;
                    return (
                      <option key={sid} value={sid}>
                        {s.schemeName || `योजना #${sid}`} {countInScheme > 0 ? `(${countInScheme})` : ''}
                      </option>
                    );
                  })}
                </select>

                {/* Status Filter */}
                <select
                  value={modalStatusFilter}
                  onChange={(e) => setModalStatusFilter(e.target.value as 'ALL' | 'Active' | 'Closed')}
                  className="text-[11px] border border-amber-300/90 rounded-md px-2 py-0.5 h-[28px] bg-white text-[#4A1410] font-medium focus:outline-none focus:border-[#B44814]"
                >
                  <option value="ALL">सर्व स्थिती</option>
                  <option value="Active">सक्रिय (Active)</option>
                  <option value="Closed">बंद (Closed)</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <div className="hidden xl:flex items-center gap-1.5 text-[10.5px]">
                  <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-2 py-1 rounded-md font-bold font-mono">
                    मुद्दल: ₹{filteredDepositTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                  <div className="bg-white border border-amber-200 text-[#7C2418] px-2 py-1 rounded-md font-bold font-mono">
                    मुदतपूर्ती: ₹{filteredMaturityTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleExportExcel}
                  disabled={filteredAccounts.length === 0}
                  className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-2.5 py-1 rounded-md text-[11px] font-bold transition-all shadow-2xs flex items-center gap-1 cursor-pointer h-[28px]"
                  title="सर्व फील्ड्ससह एक्सेल फाइल डाउनलोड करा"
                >
                  <FileSpreadsheet size={13} />
                  <span>एक्सेल</span>
                </button>
                <button
                  type="button"
                  onClick={handlePrintModal}
                  disabled={filteredAccounts.length === 0}
                  className="cbs-btn-primary disabled:opacity-50 px-2.5 py-1 rounded-md text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer h-[28px]"
                  title="स्थलांतरित मुदत ठेव यादी प्रिंट करा"
                >
                  <Printer size={13} />
                  <span>प्रिंट (A4)</span>
                </button>
              </div>
            </div>

            {/* Modal Alert Messages */}
            {error && (
              <div className="mx-3 mt-2 p-2 bg-rose-50 border border-rose-300 text-rose-800 rounded-md flex items-center justify-between text-xs font-bold shrink-0">
                <div className="flex items-center gap-1.5">
                  <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{error}</span>
                </div>
                <button type="button" onClick={() => setError('')} className="font-bold text-rose-400 hover:text-rose-700 text-sm cursor-pointer">✕</button>
              </div>
            )}
            {success && (
              <div className="mx-3 mt-2 p-2 bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-md flex items-center justify-between text-xs font-bold shrink-0">
                <div className="flex items-center gap-1.5">
                  <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{success}</span>
                </div>
                <button type="button" onClick={() => setSuccess('')} className="font-bold text-emerald-500 hover:text-emerald-700 text-sm cursor-pointer">✕</button>
              </div>
            )}

            {/* Multi-Select Bulk Delete Bar (Requirement 3) */}
            {selectedBulkIds.size > 0 && (
              <div className="mx-3 mt-2 px-3 py-2 bg-rose-50 border border-rose-300 rounded-md flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
                <div className="font-bold text-rose-900 flex flex-wrap items-center gap-2">
                  <span>☑️ निवडलेली खाती: <b>{selectedBulkIds.size}</b></span>
                  <span className="text-rose-400">|</span>
                  <span className="font-mono">
                    निवडलेली एकूण मुद्दल: ₹
                    {migratedAccounts
                      .filter((a) => selectedBulkIds.has(a.fdAccountID))
                      .reduce((s, a) => s + (Number(a.depositAmount) || 0), 0)
                      .toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedBulkIds(new Set())}
                    disabled={bulkDeleting}
                    className="px-2.5 py-1 bg-white hover:bg-rose-100 text-rose-800 border border-rose-300 rounded text-[11px] font-bold cursor-pointer"
                  >
                    निवड रद्द करा
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkDeleteSelected}
                    disabled={obLock.isLocked || bulkDeleting}
                    className="px-3 py-1 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded text-[11px] font-extrabold flex items-center gap-1 cursor-pointer shadow-2xs"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {bulkDeleting
                        ? 'डिलीट व सिंक होत आहे...'
                        : `🗑️ निवडलेली ${selectedBulkIds.size} खाती एकत्र डिलीट करा`}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* Modal Table Content (Ultra-Compact Single-Line 24-Column .cbs-list-table) */}
            <div className="flex-1 overflow-auto p-2 bg-[#FFFBF7] slim-scrollbar">
              <div className="bg-white rounded-lg shadow-2xs border border-amber-200/90 overflow-x-auto slim-scrollbar">
                <table className="cbs-list-table min-w-[2280px]">
                  <thead>
                    <tr>
                      <th className="text-center w-8 border-r border-amber-200/20">
                        <input
                          type="checkbox"
                          disabled={obLock.isLocked || filteredAccounts.length === 0}
                          checked={
                            filteredAccounts.filter((a) => a.status === 'Active').length > 0 &&
                            filteredAccounts
                              .filter((a) => a.status === 'Active')
                              .every((a) => selectedBulkIds.has(a.fdAccountID))
                          }
                          onChange={(e) => {
                            const activeFiltered = filteredAccounts.filter((a) => a.status === 'Active');
                            const next = new Set(selectedBulkIds);
                            if (e.target.checked) {
                              activeFiltered.forEach((a) => next.add(a.fdAccountID));
                            } else {
                              activeFiltered.forEach((a) => next.delete(a.fdAccountID));
                            }
                            setSelectedBulkIds(next);
                          }}
                          title="सध्या दिसणारी सर्व सक्रिय स्थलांतरित खाती निवडा"
                          className="cursor-pointer"
                        />
                      </th>
                      <th className="text-center w-10 border-r border-amber-200/20">अ.क्र.</th>
                      <th className="text-center w-32 border-r border-amber-200/20 sticky left-0 bg-[#5A1A14] z-20">कृती</th>
                      <th className="text-left border-r border-amber-200/20">CBS खाते क्र.</th>
                      <th className="text-center border-r border-amber-200/20">जुना पावती क्र.</th>
                      <th className="text-left border-r border-amber-200/20">शाखा</th>
                      <th className="text-center border-r border-amber-200/20">CIF क्र.</th>
                      <th className="text-center border-r border-amber-200/20">सभासद कोड</th>
                      <th className="text-left border-r border-amber-200/20">खातेदाराचे नाव</th>
                      <th className="text-center border-r border-amber-200/20">मोबाईल क्र.</th>
                      <th className="text-left border-r border-amber-200/20">योजना नाव</th>
                      <th className="text-center border-r border-amber-200/20">ज्येष्ठ</th>
                      <th className="text-center border-r border-amber-200/20">ठेव दिनांक</th>
                      <th className="text-center border-r border-amber-200/20">कालावधी</th>
                      <th className="text-right border-r border-amber-200/20">ठेव मुद्दल (₹)</th>
                      <th className="text-center border-r border-amber-200/20">व्याजदर (%)</th>
                      <th className="text-center border-r border-amber-200/20">मुदतपूर्ती दिनांक</th>
                      <th className="text-right border-r border-amber-200/20">मुदतपूर्ती रक्कम (₹)</th>
                      <th className="text-right border-r border-amber-200/20">मागील जमा व्याज (₹)</th>
                      <th className="text-center border-r border-amber-200/20">शेवटची व्याज दिनांक</th>
                      <th className="text-left border-r border-amber-200/20">वारसदाराचे नाव</th>
                      <th className="text-left border-r border-amber-200/20">नाते</th>
                      <th className="text-left border-r border-amber-200/20">शेरा</th>
                      <th className="text-center">स्थिती</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAccounts.map((acc, idx) => {
                      const custObj = acc.customerID ? customerLookupMap.get(Number(acc.customerID)) : null;
                      const branchName = (acc as any).branchName || (acc.branchID ? branchLookupMap.get(Number(acc.branchID)) : '') || 'मुख्य शाखा';
                      const mobileNo = (acc as any).mobileNo || custObj?.mobileNo || '-';
                      const isSenior = Boolean((acc as any).isSeniorCitizen);

                      return (
                        <tr
                          key={acc.fdAccountID}
                          className={`whitespace-nowrap ${selectedBulkIds.has(acc.fdAccountID) ? '!bg-rose-50/70' : ''}`}
                        >
                          {/* 0. Bulk Select Checkbox */}
                          <td className="text-center border-r border-amber-100">
                            <input
                              type="checkbox"
                              disabled={obLock.isLocked || acc.status !== 'Active'}
                              checked={selectedBulkIds.has(acc.fdAccountID)}
                              onChange={(e) => {
                                const next = new Set(selectedBulkIds);
                                if (e.target.checked) next.add(acc.fdAccountID);
                                else next.delete(acc.fdAccountID);
                                setSelectedBulkIds(next);
                              }}
                              className="cursor-pointer"
                            />
                          </td>

                          {/* 1. Sr No */}
                          <td className="text-center font-mono text-[#7A5243] font-bold border-r border-amber-100">
                            {idx + 1}
                          </td>

                          {/* 2. Actions */}
                          <td className="text-center border-r border-amber-100 sticky left-0 bg-inherit z-10">
                            <div className="inline-flex items-center gap-1">
                              <button 
                                type="button" 
                                onClick={() => handleOpenGridSchedule(acc)} 
                                className="px-1.5 py-0.5 bg-orange-50 hover:bg-orange-100 text-[#7C2418] border border-amber-300 rounded text-[10px] font-bold inline-flex items-center gap-0.5 transition-colors cursor-pointer"
                                title="व्याज वेळापत्रक तक्ता पहा"
                              >
                                <span>📊</span>
                                <span>तक्ता</span>
                              </button>
                              <button 
                                type="button" 
                                onClick={() => handleEdit(acc)} 
                                className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-300 rounded text-[10px] font-bold inline-flex items-center gap-0.5 transition-colors cursor-pointer"
                                title="खाते फॉर्ममध्ये लोड करा"
                              >
                                <Edit2 className="w-2.5 h-2.5" />
                                <span>सुधारा</span>
                              </button>
                              <button 
                                type="button" 
                                onClick={() => handleDelete(acc.fdAccountID, acc.accountNo)} 
                                className="px-1.5 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 rounded text-[10px] font-bold inline-flex items-center gap-0.5 transition-colors cursor-pointer"
                                title="खाते डिलीट करा"
                              >
                                <Trash2 className="w-2.5 h-2.5" />
                                <span>बाद</span>
                              </button>
                            </div>
                          </td>

                          {/* 3. CBS Account No */}
                          <td className="font-mono font-bold text-[#9A3412] border-r border-amber-100">
                            {formatAccountNo(acc.accountNo)}
                          </td>

                          {/* 4. Legacy Receipt No */}
                          <td className="text-center font-mono border-r border-amber-100">
                            {acc.legacyAccountNumber ? (
                              <span className="bg-amber-50 text-[#7C2418] px-1.5 py-0.2 rounded border border-amber-200 font-bold text-[10px]">
                                {acc.legacyAccountNumber}
                              </span>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>

                          {/* 5. Branch */}
                          <td className="text-[#5C3A2E] font-medium border-r border-amber-100">
                            {branchName}
                          </td>

                          {/* 6. CIF No */}
                          <td className="text-center font-mono font-bold text-[#7C2418] border-r border-amber-100">
                            {acc.cifNo || custObj?.cifNo || '-'}
                          </td>

                          {/* 7. Member Code */}
                          <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">
                            {acc.memberCode || '-'}
                          </td>

                          {/* 8. Customer Name */}
                          <td className="font-bold text-[#4A1410] border-r border-amber-100">
                            {acc.customerName || acc.memberName || '-'}
                          </td>

                          {/* 9. Mobile No */}
                          <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">
                            {mobileNo}
                          </td>

                          {/* 10. Scheme Name */}
                          <td className="font-semibold text-[#4A1410] border-r border-amber-100">
                            {acc.schemeName || '-'}
                          </td>

                          {/* 11. Senior Citizen */}
                          <td className="text-center border-r border-amber-100">
                            {isSenior ? (
                              <span className="px-1.5 py-0.2 rounded bg-amber-100 text-[#7C2418] border border-amber-300 text-[10px] font-bold">
                                होय
                              </span>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>

                          {/* 12. Opening Date */}
                          <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">
                            {(() => {
                              const rawYmd = acc.openingDate ? String(acc.openingDate).split('T')[0] : '';
                              const now = new Date();
                              const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
                              const isFutureDate = Boolean(rawYmd && rawYmd > todayStr);
                              return (
                                <div className="inline-flex flex-col items-center gap-0.5">
                                  <span className={isFutureDate ? 'text-rose-700 font-bold' : ''}>
                                    {formatDateDisplay(acc.openingDate)}
                                  </span>
                                  {isFutureDate && (
                                    <span
                                      className="px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 border border-rose-300 text-[9px] font-sans font-bold whitespace-nowrap"
                                      title="ठेव तारीख भविष्यातील आहे — कृपया सुधारा किंवा डिलीट करा"
                                    >
                                      ⚠️ चुकीची तारीख
                                    </span>
                                  )}
                                </div>
                              );
                            })()}
                          </td>

                          {/* 13. Duration */}
                          <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">
                            {formatDurationDisplay(acc)}
                          </td>

                          {/* 14. Deposit Amount */}
                          <td className="text-right font-mono font-bold text-emerald-700 border-r border-amber-100">
                            ₹{(acc.depositAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>

                          {/* 15. Interest Rate */}
                          <td className="text-center font-mono font-bold text-[#9A3412] border-r border-amber-100">
                            {Number(acc.interestRate || 0).toFixed(2)}%
                          </td>

                          {/* 16. Maturity Date */}
                          <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">
                            {formatDateDisplay(acc.maturityDate)}
                          </td>

                          {/* 17. Maturity Amount */}
                          <td className="text-right font-mono font-bold text-[#7C2418] border-r border-amber-100">
                            ₹{(acc.maturityAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>

                          {/* 18. Legacy Accrued Interest */}
                          <td className="text-right font-mono font-semibold text-amber-800 border-r border-amber-100">
                            ₹{(acc.legacyAccruedInt || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>

                          {/* 19. Last Interest Posting Date */}
                          <td className="text-center font-mono font-semibold text-[#9A3412] border-r border-amber-100">
                            {formatDateDisplay(acc.lastInterestPostingDate)}
                          </td>

                          {/* 20. Nominee Name */}
                          <td className="font-semibold text-[#4A1410] border-r border-amber-100">
                            {acc.nomineeName || <span className="text-slate-400">-</span>}
                          </td>

                          {/* 21. Nominee Relation */}
                          <td className="text-[#5C3A2E] border-r border-amber-100">
                            {acc.nomineeRelation || <span className="text-slate-400">-</span>}
                          </td>

                          {/* 22. Remarks */}
                          <td className="text-[#6E493C] max-w-[180px] truncate border-r border-amber-100" title={acc.remarks || ''}>
                            {acc.remarks || '-'}
                          </td>

                          {/* 23. Status */}
                          <td className="text-center">
                            <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold border ${
                              acc.status === 'Active' ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-rose-50 text-rose-800 border-rose-300'
                            }`}>
                              {acc.status === 'Active' ? 'सक्रिय' : 'बंद'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredAccounts.length === 0 && (
                      <tr>
                        <td colSpan={24} className="px-6 py-10 text-center text-[#8C5E4F] font-bold bg-[#FFFBF7]">
                          कोणतेही स्थलांतरित मुदत ठेव खाते सापडले नाही.
                        </td>
                      </tr>
                    )}
                  </tbody>
                  {filteredAccounts.length > 0 && (
                    <tfoot className="sticky bottom-0 bg-[#FDF4EF] border-t-2 border-amber-300 font-extrabold text-[#4A1410]">
                      <tr className="whitespace-nowrap">
                        <td colSpan={14} className="px-3 py-1.5 text-right border-r border-amber-200 text-[11px]">
                          एकूण बेरीज ({filteredAccounts.length} खाती):
                        </td>
                        <td className="px-2 py-1.5 text-right border-r border-amber-200 font-mono text-[11px] text-emerald-800">
                          ₹{filteredDepositTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td colSpan={2} className="px-2 py-1.5 border-r border-amber-200 text-center text-[#8C5E4F]">-</td>
                        <td className="px-2 py-1.5 text-right border-r border-amber-200 font-mono text-[11px] text-[#7C2418]">
                          ₹{filteredMaturityTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-2 py-1.5 text-right border-r border-amber-200 font-mono text-[11px] text-amber-900">
                          ₹{filteredAccruedTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td colSpan={5} className="px-2 py-1.5"></td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-3.5 py-2 bg-[#FDF4EF] border-t border-amber-200/80 flex justify-between items-center text-[11px] shrink-0">
              <span className="text-[#7A5243] font-medium">
                💡 टीप: 'सुधारा' वर क्लिक केल्यास खाते थेट मुख्य फॉर्ममध्ये संपादन करण्यासाठी लोड होईल.
              </span>
              <button
                type="button"
                onClick={() => setShowMigratedModal(false)}
                className="px-4 py-1 bg-white hover:bg-amber-50 text-[#5A1A14] border border-amber-300 rounded-md text-xs font-bold transition-all cursor-pointer"
              >
                बंद करा (Close)
              </button>
            </div>

          </div>
        </div>
      )}

      {/* FD Interest Accrual & Amortization Chart Modal */}
      {isScheduleModalOpen && scheduleModalData && (
        <FdInterestScheduleModal
          isOpen={isScheduleModalOpen}
          onClose={() => setIsScheduleModalOpen(false)}
          summary={scheduleModalData.summary}
          customerName={scheduleModalData.customerName}
          memberCode={scheduleModalData.memberCode}
          cifNo={scheduleModalData.cifNo}
          schemeName={scheduleModalData.schemeName}
          isSeniorCitizen={scheduleModalData.isSeniorCitizen}
        />
      )}

      {/* Excel Bulk Import, Pre-Save Tally & Editable Staging Modal */}
      <FdOpeningBalanceExcelImportModal
        isOpen={showExcelImportModal}
        onClose={() => setShowExcelImportModal(false)}
        defaultBranchId={formData.branchID || 1}
        defaultSchemeId={formData.fdSchemeID || 0}
        branches={branches}
        schemes={schemes}
        customers={customers}
        existingAccounts={migratedAccounts}
        isLocked={obLock.isLocked}
        isHOUser={isHOUser}
        onImportSuccess={async (msg) => {
          setSuccess(msg);
          invalidateApiCache('/api/Reports');
          migratedLoadedRef.current = false;
          await fetchMigratedAccounts();
          fetchNextAccountNo(formData.branchID, formData.fdSchemeID);
        }}
      />

    </div>
  );
};

export default FdOpeningBalanceMigration;
