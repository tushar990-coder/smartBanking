import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import api from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { getLockedBranchId, isHeadOfficeUser, resolveBranchIdOrFallback, resolveWriteBranchId } from '../utils/branchAccess';
import {
  Repeat,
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
  Upload,
  Download
} from 'lucide-react';
import SearchableSelect from './SearchableSelect';
import CustomerSearchSelect, { CustomerOption, CustomerSearchSelectHandle } from './common/CustomerSearchSelect';
import { getCachedMasterData, filterSchemesForBranch } from '../utils/apiCache';
import * as XLSX from 'xlsx';
import CbsDateInput from './common/CbsDateInput';
import { useOpeningBalanceLock } from '../hooks/useOpeningBalanceLock';
import OpeningBalanceLockBanner from './OpeningBalanceLockBanner';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';

interface Customer extends CustomerOption {}

interface RdScheme {
  rdSchemeID: number;
  schemeName: string;
  schemeCode: string;
  interestRate: number;
  durationMonths: number;
  installmentAmount: number;
  prematurePenaltyRate?: number;
  interestMethod?: string;
  compoundingFrequency?: string;
  interestPostingMethod?: string;
  rdLiabilityLedgerID?: number | null;
  interestPayableLedgerID?: number | null;
  rdLiabilityLedger?: { ledgerName: string };
  interestExpenseLedger?: { ledgerName: string };
  isActive?: boolean;
  branchID?: number | null;
  branch?: { branchID: number; branchName: string } | null;
}

interface Branch {
  branchID: number;
  branchName: string;
}

const getMaxOpeningDate = () => {
  const d = new Date();
  return d.getMonth() > 2 ? `${d.getFullYear()}-03-31` : `${d.getFullYear() - 1}-03-31`;
};

export default function RdOpeningBalanceMigration() {
  const obLock = useOpeningBalanceLock();
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const [customers, setCustomers] = useState<Customer[]>(() => {
    const c = getCachedMasterData<Customer[]>('/api/Customers?lightweight=true');
    return Array.isArray(c) ? c : [];
  });
  const [schemes, setSchemes] = useState<RdScheme[]>(() => {
    const s = getCachedMasterData<RdScheme[]>('/api/RdSchemes');
    const activeB = resolveWriteBranchId(user);
    return filterSchemesForBranch(Array.isArray(s) ? s.filter((x: any) => x && x.isActive !== false) : [], activeB);
  });
  const [branches, setBranches] = useState<Branch[]>(() => {
    const b = getCachedMasterData<Branch[]>('/api/Branches');
    return Array.isArray(b) ? b : [];
  });
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [isSuccess, setIsSuccess] = useState(false);
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);

  const [nextAccountNo, setNextAccountNo] = useState('');
  const [loadingAccountNo, setLoadingAccountNo] = useState(false);
  const [migratedAccounts, setMigratedAccounts] = useState<any[]>(() => {
    const a = getCachedMasterData<any[]>('/api/RdAccounts');
    return Array.isArray(a) ? a.filter((x: any) => x && x.isLegacyAccount) : [];
  });
  const [showMigratedModal, setShowMigratedModal] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [modalSchemeFilter, setModalSchemeFilter] = useState('ALL');
  const [modalStatusFilter, setModalStatusFilter] = useState('ALL');
  const [editingAccountId, setEditingAccountId] = useState<number | null>(null);
  const [showSchedule, setShowSchedule] = useState(false);

  const formContainerRef = useRef<HTMLDivElement>(null);
  const customerSelectRef = useRef<CustomerSearchSelectHandle>(null);
  const installmentInputRef = useRef<HTMLInputElement>(null);
  const importFileInputRef = useRef<HTMLInputElement>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importingExcel, setImportingExcel] = useState(false);
  const [excelImportPreview, setExcelImportPreview] = useState<{
    fileName: string;
    rows: Array<{
      rowNumber: number;
      branchCodeOrName: string;
      branchID?: number;
      branchName: string;
      customerCif: string;
      customerID?: number;
      customerName: string;
      schemeCodeOrName: string;
      rdSchemeID?: number;
      schemeName: string;
      postingMethod: string;
      legacyAccountNumber: string;
      passbookNo: string;
      openingDate: string;
      installmentAmount: number;
      durationMonths: number;
      interestRate: number;
      totalPaidInstallments: number;
      totalDepositedAmount: number;
      legacyAccruedInt: number;
      nomineeName: string;
      nomineeRelation: string;
      isValid: boolean;
      error?: string;
    }>;
    schemeSummary: Array<{ schemeId: number; schemeName: string; count: number; totalDeposited: number; totalAccruedInt: number }>;
  } | null>(null);

  const [lastBalanceSource, setLastBalanceSource] = useState<'count' | 'deposited'>('count');

  const [formData, setFormData] = useState<{
    branchID: number;
    customerID: string;
    rdSchemeID: string;
    accountNo: string;
    legacyAccountNumber: string;
    passbookNo: string;
    openingDate: string;
    installmentAmount: number | string;
    durationMonths: number;
    interestRate: number;
    maturityDate: string;
    maturityAmount: number;
    totalPaidInstallments: number | string;
    totalDepositedAmount: number | string;
    legacyAccruedInt: number;
    nomineeName: string;
    nomineeRelation: string;
    remarks: string;
  }>({
    branchID: resolveWriteBranchId(user),
    customerID: '',
    rdSchemeID: '',
    accountNo: 'AUTO',
    legacyAccountNumber: '',
    passbookNo: '',
    openingDate: getMaxOpeningDate(),
    installmentAmount: 0,
    durationMonths: 12,
    interestRate: 8.0,
    maturityDate: '',
    maturityAmount: 0,
    totalPaidInstallments: 0,
    totalDepositedAmount: 0,
    legacyAccruedInt: 0,
    nomineeName: '',
    nomineeRelation: '',
    remarks: 'जुन्या आरडी खात्याचे मायग्रेशन (Legacy Migration)',
  });

  const formatInstallmentCountDisplay = (deposited: number, inst: number): number => {
    if (inst <= 0 || deposited <= 0) return 0;
    const raw = deposited / inst;
    if (Math.abs(raw - Math.round(raw)) < 0.0005) {
      return Math.round(raw);
    }
    return Number(raw.toFixed(2));
  };

  const computePartialInstallmentBreakdown = (deposited: number, inst: number) => {
    if (inst <= 0 || deposited <= 0) return null;
    const fullCount = Math.floor((deposited / inst) + 1e-6);
    const fullAmount = Math.round(fullCount * inst * 100) / 100;
    const partialAmount = Math.round((deposited - fullAmount) * 100) / 100;
    if (partialAmount <= 0.009) return null;
    const shortfall = Math.round(Math.max(0, inst - partialAmount) * 100) / 100;
    return {
      fullCount,
      fullAmount,
      partialInstallmentNo: fullCount + 1,
      partialAmount,
      shortfall,
      exactRatio: Number((deposited / inst).toFixed(2)),
    };
  };

  const liveInstAmt = parseFloat(String(formData.installmentAmount)) || 0;
  const liveDepAmt = Math.round((parseFloat(String(formData.totalDepositedAmount)) || 0) * 100) / 100;
  const partialBreakdown = computePartialInstallmentBreakdown(liveDepAmt, liveInstAmt);

  const selectedCustomer = (Array.isArray(customers) ? customers : []).find((c) => c && c.customerID != null && c.customerID.toString() === formData.customerID);

  const fetchNextAccountNo = async (branchId: number, schemeId?: string | number) => {
    setLoadingAccountNo(true);
    try {
      const q = schemeId ? `?branchId=${branchId}&schemeId=${schemeId}&t=${Date.now()}` : `?branchId=${branchId}&t=${Date.now()}`;
      const res = await api.get(`/RdAccounts/next-account-no${q}`);
      const acc = res.data?.formattedAccountNo || res.data?.accountNo || (typeof res.data === 'string' ? res.data : '---');
      setNextAccountNo(acc);
    } catch (err) {
      console.error('Error fetching next account number', err);
      setNextAccountNo('---');
    } finally {
      setLoadingAccountNo(false);
    }
  };

  const fetchMigratedAccounts = async () => {
    try {
      const res = await api.get('/RdAccounts');
      const raw = res.data;
      const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.value) ? raw.value : (Array.isArray(raw?.data) ? raw.data : []));
      setMigratedAccounts(list.filter((a: any) => a.isLegacyAccount));
    } catch (err) {
      console.error('Error fetching migrated RD accounts', err);
    }
  };

  const [deleteTarget, setDeleteTarget] = useState<{ id: number; accNo: string } | null>(null);
  const [modalMessage, setModalMessage] = useState('');
  const [modalIsSuccess, setModalIsSuccess] = useState(false);
  const [selectedBulkIds, setSelectedBulkIds] = useState<Set<number>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkDeleteReport, setBulkDeleteReport] = useState<{
    message: string;
    skippedItems: Array<{ rdAccountID: number; accountNo: string; reason: string }>;
  } | null>(null);

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const { id, accNo } = deleteTarget;

    try {
      setLoading(true);
      await api.delete(`/RdAccounts/${id}`);
      const delMsg = `आरडी खाते '${accNo}' यशस्वीरीत्या डिलीट केले.`;
      setMessage(delMsg);
      setIsSuccess(true);
      setModalMessage(delMsg);
      setModalIsSuccess(true);
      setDeleteTarget(null);
      if (showMigratedModal) {
        fetchMigratedAccounts();
      } else {
        setTimeout(() => customerSelectRef.current?.focus(), 80);
      }
      fetchNextAccountNo(resolveBranchIdOrFallback(user, formData.branchID, globalBranchId), formData.rdSchemeID);
      if (editingAccountId === id) {
        resetForm(true);
      }
    } catch (err: any) {
      console.error('Error deleting RD account', err);
      const errMsg = err.response?.data?.message || err.response?.data || 'खाते डिलीट करताना त्रुटी आली.';
      setMessage(errMsg);
      setIsSuccess(false);
      setModalMessage(errMsg);
      setModalIsSuccess(false);
    } finally {
      setLoading(false);
    }
  };

  const fetchSchemes = async (bId?: number) => {
    try {
      const activeBranch = resolveBranchIdOrFallback(user, bId !== undefined ? bId : formData.branchID, globalBranchId);
      const res = await api.get(`/RdSchemes?branchId=${activeBranch}`);
      const raw = res.data;
      const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.value) ? raw.value : (Array.isArray(raw?.data) ? raw.data : []));
      const filtered = filterSchemesForBranch(list.filter((s: any) => s.isActive !== false), activeBranch);
      setSchemes(filtered);
      setFormData((prev) => {
        if (prev.rdSchemeID && !filtered.some((s: any) => String(s.rdSchemeID) === String(prev.rdSchemeID))) {
          return { ...prev, rdSchemeID: '' };
        }
        return prev;
      });
    } catch (err) {
      console.error('Error fetching schemes', err);
    }
  };

  useEffect(() => {
    let isMounted = true;
    let bgTimer: ReturnType<typeof setTimeout> | null = null;

    const fetchData = async () => {
      try {
        const bRes = await api.get('/Branches');
        if (!isMounted) return;
        const bRaw = bRes.data;
        const bList = Array.isArray(bRaw) ? bRaw : (Array.isArray(bRaw?.value) ? bRaw.value : (Array.isArray(bRaw?.data) ? bRaw.data : []));
        setBranches(bList);

        const defaultBranch = isHOUser
          ? (bList.length > 0 ? bList[0].branchID : 1)
          : (getLockedBranchId(user) ?? (bList.length > 0 ? bList[0].branchID : 1));
        setFormData(prev => ({ ...prev, branchID: defaultBranch }));
        fetchNextAccountNo(defaultBranch);
        const sRes = await api.get(`/RdSchemes?branchId=${defaultBranch}`);
        if (!isMounted) return;
        const sRaw = sRes.data;
        const sList = Array.isArray(sRaw) ? sRaw : (Array.isArray(sRaw?.value) ? sRaw.value : (Array.isArray(sRaw?.data) ? sRaw.data : []));
        setSchemes(sList.filter((s: any) => s.isActive !== false));

        bgTimer = setTimeout(async () => {
          try {
            const mRes = await api.get('/Customers?lightweight=true');
            if (!isMounted) return;
            const mRaw = mRes.data;
            const mList = Array.isArray(mRaw) ? mRaw : (Array.isArray(mRaw?.value) ? mRaw.value : (Array.isArray(mRaw?.data) ? mRaw.data : []));
            setCustomers(mList);

            const params = new URLSearchParams(window.location.search);
            const customerIdStr = params.get('customerId') || params.get('memberId');
            if (customerIdStr && mList.length > 0) {
              const cId = parseInt(customerIdStr, 10);
              const matchedCustomer = mList.find((c: any) => c && (c.customerID === cId || c.memberID === cId));
              if (matchedCustomer && isMounted) {
                setFormData((prev) => ({
                  ...prev,
                  customerID: cId.toString()
                }));
              }
            }
          } catch (bgErr) {
            console.error(bgErr);
          }
        }, 40);
      } catch (err) {
        console.error(err);
      }
    };

    fetchData();

    return () => {
      isMounted = false;
      if (bgTimer) clearTimeout(bgTimer);
    };
  }, []);

  /* 
  const calculateAccruedInterest31March = (installment: number, annualRate: number, paidInstallments: number): number => {
    if (!installment || !paidInstallments || installment <= 0 || paidInstallments <= 0) return 0;
    const p = installment;
    const r = annualRate || 0;
    const k = paidInstallments;

    let totalAccrued = 0;
    for (let i = 1; i <= k; i++) {
      const monthsHeld = k - i + 1;
      const interestForInstallment = (p * r * monthsHeld) / (12 * 100);
      totalAccrued += interestForInstallment;
    }
    return Math.round(totalAccrued);
  };
  */

  const calculateRDMaturity = (installment: number, annualRate: number, duration: number, method: string): number => {
    if (!installment || !duration || installment <= 0 || duration <= 0) return 0;
    
    if (method === 'Simple' || method === 'Flat') {
      const p = installment;
      const r = annualRate;
      const n = duration;
      const totalDeposits = p * n;
      const totalMonths = (n * (n + 1)) / 2;
      const totalInterest = (totalMonths * p * r) / (12 * 100);
      return Math.round(totalDeposits + totalInterest);
    } else {
      const p = installment;
      const r = annualRate;
      const n = duration;
      let totalMat = 0;
      for (let k = 1; k <= n; k++) {
        const monthsInBank = n - k + 1;
        const factor = Math.pow(1.0 + (r / 400.0), monthsInBank / 3.0);
        totalMat += p * factor;
      }
      return Math.round(totalMat);
    }
  };

  const generateSchedule = () => {
    const rows: Array<{
      month: number;
      date: string;
      deposit: number;
      paidAmount: number;
      balance: number;
      interest: number;
      isPaid: boolean;
      status: 'Paid' | 'Partial' | 'Pending';
    }> = [];

    const dur = parseInt(formData.durationMonths?.toString() || '12', 10) || 12;
    const inst = parseFloat(formData.installmentAmount?.toString() || '0') || 0;
    const rate = parseFloat(formData.interestRate?.toString() || '0') || 0;
    const depAmt = Math.round((parseFloat(formData.totalDepositedAmount?.toString() || '0') || 0) * 100) / 100;
    const totalRows = Math.max(
      dur,
      inst > 0 && depAmt > 0 ? Math.ceil((depAmt / inst) - 1e-6) : dur
    );

    if (totalRows <= 0 || inst <= 0) return rows;

    const selectedScheme = (Array.isArray(schemes) ? schemes : []).find(s => s.rdSchemeID.toString() === formData.rdSchemeID);
    const method = selectedScheme?.interestMethod || 'Compound';
    const opening = new Date(formData.openingDate);

    let runningBalance = 0;
    let remainingToAllocate = depAmt;

    for (let i = 1; i <= totalRows; i++) {
      const rowDate = new Date(opening);
      if (!isNaN(opening.getTime())) {
        rowDate.setMonth(rowDate.getMonth() + i - 1);
      }

      runningBalance += inst;

      let interest = 0;
      if (method === 'Simple' || method === 'Flat') {
        interest = (runningBalance * rate) / (12 * 100);
      } else {
        const monthsInBank = Math.max(1, totalRows - i + 1);
        const factor = Math.pow(1.0 + (rate / 400.0), monthsInBank / 3.0);
        interest = (inst * factor) - inst;
      }

      const allocated = Math.round(Math.min(inst, Math.max(0, remainingToAllocate)) * 100) / 100;
      remainingToAllocate = Math.round(Math.max(0, remainingToAllocate - allocated) * 100) / 100;
      const status: 'Paid' | 'Partial' | 'Pending' =
        allocated >= inst - 0.01 ? 'Paid' : allocated > 0.009 ? 'Partial' : 'Pending';

      rows.push({
        month: i,
        date: !isNaN(rowDate.getTime()) ? rowDate.toLocaleDateString('en-GB') : `हप्ता ${i}`,
        deposit: inst,
        paidAmount: allocated,
        balance: runningBalance,
        interest: interest,
        isPaid: status === 'Paid',
        status
      });
    }
    return rows;
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;

    if (name === 'totalDepositedAmount') {
      setLastBalanceSource('deposited');
    } else if (name === 'totalPaidInstallments') {
      setLastBalanceSource('count');
    }

    setFormData((prev) => {
      const updated = { ...prev, [name]: value };

      if (name === 'branchID') {
        const bId = parseInt(value, 10) || 1;
        fetchNextAccountNo(bId, prev.rdSchemeID);
        fetchSchemes(bId);
      }

      if (name === 'totalDepositedAmount') {
        const dep = parseFloat(value) || 0;
        const inst = parseFloat(String(prev.installmentAmount)) || 0;
        updated.totalDepositedAmount = value;
        if (inst > 0) {
          updated.totalPaidInstallments = dep > 0 ? formatInstallmentCountDisplay(dep, inst) : 0;
        }
      } else if (name === 'totalPaidInstallments') {
        const inst = parseFloat(String(prev.installmentAmount)) || 0;
        const count = parseFloat(value) || 0;
        updated.totalDepositedAmount = Math.round(inst * count * 100) / 100;
      } else if (name === 'installmentAmount') {
        const inst = parseFloat(value) || 0;
        if (lastBalanceSource === 'deposited') {
          const dep = parseFloat(String(prev.totalDepositedAmount)) || 0;
          updated.totalPaidInstallments = inst > 0 && dep > 0 ? formatInstallmentCountDisplay(dep, inst) : 0;
        } else {
          const count = parseFloat(String(prev.totalPaidInstallments)) || 0;
          updated.totalDepositedAmount = Math.round(inst * count * 100) / 100;
        }
      }

      if (name === 'openingDate' || name === 'durationMonths') {
        const opening = new Date(name === 'openingDate' ? value : prev.openingDate);
        const duration = name === 'durationMonths' ? parseInt(value, 10) || 12 : prev.durationMonths;

        if (!isNaN(opening.getTime())) {
          opening.setMonth(opening.getMonth() + duration);
          updated.maturityDate = opening.toISOString().split('T')[0];
        }
      }

      // Recalculate maturity if dependent fields change
      if (['installmentAmount', 'durationMonths', 'interestRate'].includes(name)) {
        const inst = name === 'installmentAmount' ? parseFloat(value) || 0 : (parseFloat(String(prev.installmentAmount)) || 0);
        const dur = name === 'durationMonths' ? parseInt(value, 10) || 0 : prev.durationMonths;
        const rate = name === 'interestRate' ? parseFloat(value) || 0 : prev.interestRate;
        
        const selectedScheme = (Array.isArray(schemes) ? schemes : []).find((s) => s.rdSchemeID.toString() === prev.rdSchemeID);
        const method = selectedScheme?.interestMethod || 'Compound';
        updated.maturityAmount = calculateRDMaturity(inst, rate, dur, method);
      }

      return updated;
    });
  };

  const handleSchemeChange = (schemeId: string) => {
    fetchNextAccountNo(resolveBranchIdOrFallback(user, formData.branchID, globalBranchId), schemeId);
    const selected = (Array.isArray(schemes) ? schemes : []).find((s) => s.rdSchemeID.toString() === schemeId);
    if (selected) {
      setFormData((prev) => {
        const inst = parseFloat(String(prev.installmentAmount)) || 0;
        const dur = selected.durationMonths || prev.durationMonths;
        const count = parseFloat(String(prev.totalPaidInstallments)) || 0;
        const existingDep = parseFloat(String(prev.totalDepositedAmount)) || 0;
        const preserveDeposited = lastBalanceSource === 'deposited' && existingDep > 0;

        let maturityDateStr = prev.maturityDate;
        if (prev.openingDate) {
          const opening = new Date(prev.openingDate);
          if (!isNaN(opening.getTime())) {
            opening.setMonth(opening.getMonth() + dur);
            maturityDateStr = opening.toISOString().split('T')[0];
          }
        }

        const p = inst;
        const r = selected.interestRate;
        const n = dur;

        const expectedMaturity = calculateRDMaturity(p, r, n, selected.interestMethod || 'Compound');

        return {
          ...prev,
          rdSchemeID: schemeId.toString(),
          durationMonths: dur,
          interestRate: selected.interestRate,
          maturityDate: maturityDateStr,
          totalDepositedAmount: preserveDeposited ? prev.totalDepositedAmount : Math.round(inst * count * 100) / 100,
          totalPaidInstallments: preserveDeposited && inst > 0 ? formatInstallmentCountDisplay(existingDep, inst) : prev.totalPaidInstallments,
          maturityAmount: expectedMaturity,
        };
      });
    } else {
      setFormData((prev) => ({
        ...prev,
        rdSchemeID: '',
        interestRate: 8.0,
      }));
    }
  };

  const resetForm = (keepMessage = false) => {
    setEditingAccountId(null);
    setLastBalanceSource('count');
    setFormData({
      branchID: resolveBranchIdOrFallback(user, formData.branchID, globalBranchId),
      customerID: '',
      rdSchemeID: '',
      accountNo: 'AUTO',
      legacyAccountNumber: '',
      passbookNo: '',
      openingDate: getMaxOpeningDate(),
      installmentAmount: 0,
      durationMonths: 12,
      interestRate: 8.0,
      maturityDate: '',
      maturityAmount: 0,
      totalPaidInstallments: 0,
      totalDepositedAmount: 0,
      legacyAccruedInt: 0,
      nomineeName: '',
      nomineeRelation: '',
      remarks: 'जुन्या आरडी खात्याचे मायग्रेशन (Legacy Migration)',
    });
    if (!keepMessage) {
      setMessage('');
    }
    fetchNextAccountNo(resolveBranchIdOrFallback(user, formData.branchID, globalBranchId));
  };

  const handleEdit = (acc: any) => {
    const inst = Number(acc.installmentAmount || 0);
    const dep = Number(acc.totalDepositedAmount || 0);
    const hasPartial = inst > 0 && dep > 0 && Math.abs(dep - Math.round(dep / inst) * inst) > 0.009;
    const dur = acc.durationMonths || 12;
    const rate = acc.interestRate || 8.0;
    let matAmt = acc.maturityAmount || 0;
    if ((!matAmt || matAmt === 0) && inst > 0 && dur > 0) {
      const selectedScheme = (Array.isArray(schemes) ? schemes : []).find((s) => s.rdSchemeID.toString() === String(acc.rdSchemeID));
      matAmt = calculateRDMaturity(inst, rate, dur, selectedScheme?.interestMethod || 'Compound');
    }

    setEditingAccountId(acc.rdAccountID || acc.rdAccountId);
    setLastBalanceSource(hasPartial ? 'deposited' : 'count');
    setFormData({
      branchID: resolveBranchIdOrFallback(user, acc.branchID, globalBranchId),
      customerID: String(acc.customerID || acc.customerId || acc.memberID || ''),
      rdSchemeID: String(acc.rdSchemeID || ''),
      accountNo: acc.accountNo || 'AUTO',
      legacyAccountNumber: acc.legacyAccountNumber || '',
      passbookNo: acc.passbookNo || '',
      openingDate: acc.openingDate ? acc.openingDate.split('T')[0] : getMaxOpeningDate(),
      installmentAmount: inst,
      durationMonths: dur,
      interestRate: rate,
      maturityDate: acc.maturityDate ? acc.maturityDate.split('T')[0] : '',
      maturityAmount: matAmt,
      totalPaidInstallments: hasPartial ? formatInstallmentCountDisplay(dep, inst) : (acc.totalPaidInstallments || 0),
      totalDepositedAmount: dep,
      legacyAccruedInt: acc.legacyAccruedInt || 0,
      nomineeName: acc.nomineeName || '',
      nomineeRelation: acc.nomineeRelation || '',
      remarks: acc.remarks || 'जुन्या आरडी खात्याचे मायग्रेशन (Legacy Migration)',
    });
    setMessage(`✏️ संपादन मोड: खाते क्र. '${acc.accountNo}' फॉर्ममध्ये लोड केले आहे. सुधारणा करून सेव्ह करा.`);
    setIsSuccess(true);
    setShowMigratedModal(false);

    if (formContainerRef.current) {
      formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    setTimeout(() => {
      installmentInputRef.current?.focus();
      installmentInputRef.current?.select();
    }, 150);
  };

  const closeSaveSuccessModal = () => {
    setSaveSuccessModal(null);
    if (!showMigratedModal) {
      setTimeout(() => customerSelectRef.current?.focus(), 60);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (obLock.isLocked) {
      setMessage('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. बदल करता येणार नाही.');
      setIsSuccess(false);
      return;
    }
    if (!formData.customerID) {
      setMessage('कृपया खातेदार / ग्राहक निवडा.');
      setIsSuccess(false);
      return;
    }
    if (!formData.rdSchemeID) {
      setMessage('कृपया आरडी ठेव योजना निवडा.');
      setIsSuccess(false);
      return;
    }

    setLoading(true);
    setMessage('');

    try {
      const instAmt = parseFloat(String(formData.installmentAmount)) || 0;
      const depAmt = Math.round((parseFloat(String(formData.totalDepositedAmount)) || 0) * 100) / 100;
      const paidInstInt = instAmt > 0 && depAmt > 0
        ? Math.floor((depAmt / instAmt) + 1e-6)
        : Math.max(0, Math.floor(parseFloat(String(formData.totalPaidInstallments)) || 0));

      const payload = {
        branchID: parseInt(formData.branchID.toString(), 10),
        customerID: parseInt(formData.customerID, 10),
        rdSchemeID: parseInt(formData.rdSchemeID, 10),
        accountNo: editingAccountId ? formData.accountNo : 'AUTO',
        legacyAccountNumber: formData.legacyAccountNumber || null,
        passbookNo: formData.passbookNo || null,
        openingDate: formData.openingDate,
        installmentAmount: instAmt,
        durationMonths: parseInt(formData.durationMonths.toString(), 10) || 12,
        interestRate: parseFloat(formData.interestRate.toString()) || 0,
        maturityDate: formData.maturityDate || null,
        maturityAmount: parseFloat(formData.maturityAmount.toString()) || 0,
        totalPaidInstallments: paidInstInt,
        totalDepositedAmount: depAmt,
        legacyAccruedInt: parseFloat(formData.legacyAccruedInt.toString()) || 0,
        nomineeName: formData.nomineeName || null,
        nomineeRelation: formData.nomineeRelation || null,
        remarks: formData.remarks || null,
        isLegacyAccount: true,
      };

      const wasUpdate = Boolean(editingAccountId);
      const savedCustomerName = selectedCustomer
        ? [selectedCustomer.firstName, selectedCustomer.middleName, selectedCustomer.lastName]
            .filter(Boolean)
            .join(' ') || (selectedCustomer as any).fullName || ''
        : '';
      const savedSchemeName =
        (Array.isArray(schemes) ? schemes : []).find(
          (s) => String(s.rdSchemeID) === String(formData.rdSchemeID)
        )?.schemeName || '';

      let savedAccountNo = payload.accountNo;
      if (editingAccountId) {
        await api.put(`/RdAccounts/${editingAccountId}`, {
          rdAccountID: editingAccountId,
          ...payload,
        });
      } else {
        const response = await api.post('/RdAccounts/Migrate', payload);
        savedAccountNo = response.data?.accountNo || nextAccountNo || '-';
      }

      resetForm(true);
      setMessage('');
      setIsSuccess(true);
      setSaveSuccessModal({
        title: wasUpdate
          ? 'आरडी खाते माहिती अद्ययावत झाली!'
          : 'आरडी नोंद यशस्वीरित्या जतन झाली!',
        details: [
          { label: 'खातेदार', value: savedCustomerName },
          { label: 'योजना', value: savedSchemeName },
        ],
        badges: [
          { label: 'खाते क्र.', value: String(savedAccountNo || '-'), tone: 'emerald' },
          ...(payload.legacyAccountNumber
            ? [{ label: 'जुना क्र.', value: String(payload.legacyAccountNumber), tone: 'amber' as const }]
            : []),
        ],
        amountLabel: 'आरंभिक जमा',
        amountValue: `₹${Number(payload.totalDepositedAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
        secondaryAmountLabel: payload.legacyAccruedInt > 0 ? 'साचलेले व्याज' : 'हप्ता',
        secondaryAmountValue:
          payload.legacyAccruedInt > 0
            ? `₹${Number(payload.legacyAccruedInt || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
            : `₹${Number(payload.installmentAmount || 0).toLocaleString('en-IN')}`,
      });
      if (showMigratedModal) {
        fetchMigratedAccounts();
      }
      fetchNextAccountNo(resolveBranchIdOrFallback(user, formData.branchID, globalBranchId), formData.rdSchemeID);

      if (formContainerRef.current) {
        formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } catch (err: any) {
      console.error(err);
      setMessage(err.response?.data?.message || err.response?.data || 'माहिती जतन करताना त्रुटी आली.');
      setIsSuccess(false);
    } finally {
      setLoading(false);
    }
  };

  const handleExportExcel = () => {
    if (filteredAccounts.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
    const rows = filteredAccounts.map((acc, i) => {
      const obAmt = Number(acc.openingBalance !== undefined && acc.openingBalance !== null ? acc.openingBalance : (acc.totalDepositedAmount || 0));
      const obInst = acc.openingPaidInstallments !== undefined && acc.openingPaidInstallments !== null ? acc.openingPaidInstallments : (acc.totalPaidInstallments || 0);
      return {
        'अ.क्र.': i + 1,
        'खाते क्र.': acc.accountNo,
        'जुना खाते क्र.': acc.legacyAccountNumber || '-',
        'ग्राहक CIF': acc.cifNo || acc.customer?.cifNo || (acc.customerID ? `CUST-${acc.customerID}` : (acc.member?.memberCode || '-')),
        'खातेदाराचे नाव': acc.customerName || (acc.customer ? [acc.customer.firstName, acc.customer.middleName, acc.customer.lastName].filter(Boolean).join(' ') : (acc.member ? [acc.member.firstName, acc.member.middleName, acc.member.lastName].filter(Boolean).join(' ') : '-')),
        'योजनेचे नाव': acc.rdScheme?.schemeName || acc.schemeName || '-',
        'हप्ता रक्कम (₹)': acc.installmentAmount || 0,
        'आरंभिक हप्ते': obInst,
        'आरंभिक जमा मुद्दल (₹)': obAmt,
        'सध्याची जमा शिल्लक (₹)': Number(acc.totalDepositedAmount || 0),
        'साचलेले जुने व्याज (₹)': acc.legacyAccruedInt || 0,
        'व्याजदर (%)': `${acc.interestRate || 0}%`,
        'उघडल्याचा दिनांक': acc.openingDate ? acc.openingDate.split('T')[0] : '-',
        'मुदतपूर्ती दिनांक': acc.maturityDate ? acc.maturityDate.split('T')[0] : '-',
        'स्थिती': acc.status === 'Active' ? 'सक्रिय' : 'बंद'
      };
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'RdOpeningBalances');
    XLSX.writeFile(wb, `RD_Opening_Balances_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const parseExcelImportDate = (val: any, fallback: string): string => {
    if (val === undefined || val === null || val === '') return fallback;
    if (val instanceof Date && !isNaN(val.getTime())) {
      const y = val.getFullYear();
      const m = String(val.getMonth() + 1).padStart(2, '0');
      const d = String(val.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    if (typeof val === 'number' && val > 20000) {
      const utcDays = Math.floor(val - 25569);
      const dt = new Date(utcDays * 86400 * 1000);
      if (!isNaN(dt.getTime())) {
        return dt.toISOString().split('T')[0];
      }
    }
    const str = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.substring(0, 10);
    const dmy = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
    if (dmy) {
      const d = String(parseInt(dmy[1], 10)).padStart(2, '0');
      const m = String(parseInt(dmy[2], 10)).padStart(2, '0');
      let y = parseInt(dmy[3], 10);
      if (y < 100) y += 2000;
      return `${y}-${m}-${d}`;
    }
    return fallback;
  };

  const handleDownloadImportTemplate = () => {
    const activeSchemes = (Array.isArray(schemes) ? schemes : []).filter((s: any) => s.isActive !== false);
    const activeBranches = Array.isArray(branches) ? branches : [];
    const s1 = activeSchemes[0];
    const s2 = activeSchemes[1] || s1;
    const b1 = activeBranches[0];
    const defaultDate = getMaxOpeningDate();

    const sampleRows = [
      {
        'शाखा (Branch - HO साठी)': b1 ? (b1 as any).branchName : 'मुख्य शाखा',
        'खातेदार CIF (Customer CIF)': 'CIF000001',
        'आरडी योजना (RD Scheme - अनिवार्य)': s1 ? `${s1.schemeCode} - ${s1.schemeName}` : '501 - आवर्ती ठेव',
        'जुना खाते क्र. (Legacy A/c No)': 'RD-101',
        'पासबुक क्र. (Passbook No)': 'PB-101',
        'उघडल्याचा दिनांक (Opening Date)': defaultDate,
        'मासिक हप्ता (Installment ₹)': 1000,
        'कालावधी महिने (Duration)': s1?.durationMonths || 12,
        'व्याजदर (Interest Rate %)': s1?.interestRate || 8,
        'भरलेले हप्ते (Paid Installments)': 6,
        'जमा मुद्दल शिल्लक (Deposited Amount ₹)': 6000,
        'साचलेले जुने व्याज / तरतूद (Accrued Int ₹)': 0,
        'वारसदार नाव (Nominee)': '',
        'नाते (Relation)': ''
      },
      {
        'शाखा (Branch - HO साठी)': b1 ? (b1 as any).branchName : 'मुख्य शाखा',
        'खातेदार CIF (Customer CIF)': 'CIF000002',
        'आरडी योजना (RD Scheme - अनिवार्य)': s2 ? `${s2.schemeCode} - ${s2.schemeName}` : '501 - आवर्ती ठेव',
        'जुना खाते क्र. (Legacy A/c No)': 'RD-102',
        'पासबुक क्र. (Passbook No)': 'PB-102',
        'उघडल्याचा दिनांक (Opening Date)': defaultDate,
        'मासिक हप्ता (Installment ₹)': 500,
        'कालावधी महिने (Duration)': s2?.durationMonths || 24,
        'व्याजदर (Interest Rate %)': s2?.interestRate || 8.5,
        'भरलेले हप्ते (Paid Installments)': 12,
        'जमा मुद्दल शिल्लक (Deposited Amount ₹)': 6000,
        'साचलेले जुने व्याज / तरतूद (Accrued Int ₹)': 250,
        'वारसदार नाव (Nominee)': '',
        'नाते (Relation)': ''
      }
    ];

    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.json_to_sheet(sampleRows);
    XLSX.utils.book_append_sheet(wb, ws1, 'RD_Opening_Import');

    const refRows = [
      ...activeSchemes.map((s: any) => ({
        'प्रकार': 'आरडी योजना (RD Scheme)',
        'ID': s.rdSchemeID,
        'कोड (Code)': s.schemeCode,
        'नाव (Name)': s.schemeName,
        'व्याजदर (%)': s.interestRate,
        'कालावधी (महिने)': s.durationMonths,
        'व्याज पोस्टिंग पद्धत (Posting Method)': s.interestPostingMethod === 'CapitalizeToPrincipal' ? 'मुद्दलात जमा (Capitalize)' : 'देणे व्याज तरतूद (Provision)',
        'एक्सेलमध्ये लिहिण्याचे नाव': `${s.schemeCode} - ${s.schemeName}`
      })),
      ...activeBranches.map((b: any) => ({
        'प्रकार': 'शाखा (Branch)',
        'ID': b.branchID,
        'कोड (Code)': b.branchCode || String(b.branchID),
        'नाव (Name)': b.branchName,
        'व्याजदर (%)': '',
        'कालावधी (महिने)': '',
        'व्याज पोस्टिंग पद्धत (Posting Method)': '',
        'एक्सेलमध्ये लिहिण्याचे नाव': b.branchName
      }))
    ];
    const ws2 = XLSX.utils.json_to_sheet(refRows);
    XLSX.utils.book_append_sheet(wb, ws2, 'Schemes_&_Branches_Reference');

    XLSX.writeFile(wb, 'RD_MultiScheme_Opening_Template.xlsx');
    setMessage('मल्टी-स्कीम आरडी एक्सेल टेम्पलेट डाउनलोड झाले!');
    setIsSuccess(true);
  };

  const handleImportExcelFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary', cellDates: true });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rawRows: any[] = XLSX.utils.sheet_to_json(ws, { defval: '' });

        if (!rawRows || rawRows.length === 0) {
          setMessage('एक्सेल शीटमध्ये डेटा आढळला नाही.');
          setIsSuccess(false);
          return;
        }

        const activeSchemes = (Array.isArray(schemes) ? schemes : []).filter((s: any) => s.isActive !== false);
        const branchList = Array.isArray(branches) ? branches : [];
        const custList = Array.isArray(customers) ? customers : [];
        const callerBrId = Number(formData.branchID || resolveWriteBranchId(user) || 1);

        const existingLegacySet = new Set<string>();
        (Array.isArray(migratedAccounts) ? migratedAccounts : []).forEach((m: any) => {
          const bId = Number(m.branchID || 0);
          const sId = Number(m.rdSchemeID || 0);
          const leg = String(m.legacyAccountNumber || '').trim().toUpperCase();
          if (bId > 0 && sId > 0 && leg) existingLegacySet.add(`${bId}|${sId}|${leg}`);
        });
        const fileLegacySet = new Set<string>();

        const parsedRows = rawRows.map((row, idx) => {
          const keys = Object.keys(row);
          const pick = (re: RegExp) => {
            const k = keys.find(key => re.test(key));
            return k ? row[k] : '';
          };

          const rawBranch = String(pick(/शाखा|branch/i) || '').trim();
          const rawCif = String(pick(/cif|member|खातेदार.*कोड|customer/i) || '').trim();
          const rawScheme = String(pick(/योजना|scheme/i) || '').trim();
          const rawLegacy = String(pick(/जुना|legacy|old/i) || '').trim();
          const rawPassbook = String(pick(/पासबुक|passbook/i) || '').trim();
          const rawOpDate = pick(/उघड|opening\s*date/i);
          const rawInst = parseFloat(String(pick(/मासिक|हप्ता.*₹|installment\s*₹|installment\s*amount|^installment/i) || '0')) || 0;
          const rawDur = parseInt(String(pick(/कालावधी|duration|महिने/i) || '0'), 10) || 0;
          const rawRate = parseFloat(String(pick(/व्याजदर|interest\s*rate|rate/i) || '0')) || 0;
          const rawPaidCount = parseFloat(String(pick(/भरलेले|paid\s*installments|हप्ते\s*संख्या|paid\s*count/i) || '0')) || 0;
          const rawAccrued = parseFloat(String(pick(/साचलेले|तरतूद|accrued|payable|देणे\s*व्याज/i) || '0')) || 0;
          const rawDeposited = parseFloat(String(pick(/^(?!.*(व्याज|accrued|payable|तरतूद)).*(जमा|मुद्दल|deposited|opening\s*balance)/i) || '0')) || 0;
          const rawNominee = String(pick(/वारसदार|nominee/i) || '').trim();
          const rawRelation = String(pick(/नाते|relation/i) || '').trim();

          // Resolve Branch
          const lowerBr = rawBranch.toLowerCase();
          const matchedBranch = rawBranch
            ? branchList.find((b: any) =>
                (b.branchCode && String(b.branchCode).trim().toLowerCase() === lowerBr) ||
                (b.branchName && String(b.branchName).trim().toLowerCase() === lowerBr) ||
                String(b.branchID) === rawBranch
              )
            : branchList.find((b: any) => Number(b.branchID) === callerBrId);
          const resolvedBranchId = matchedBranch?.branchID ?? (rawBranch ? undefined : callerBrId);

          // Resolve Customer
          const lowerCif = rawCif.toLowerCase();
          const matchedCust = custList.find((c: any) =>
            (c.cifNo && String(c.cifNo).trim().toLowerCase() === lowerCif) ||
            (c.legacyCustomerNo && String(c.legacyCustomerNo).trim().toLowerCase() === lowerCif) ||
            String(c.customerID) === rawCif
          );

          // Resolve Scheme STRICTLY (Never default to Scheme #1)
          const lowerScheme = rawScheme.toLowerCase();
          const prefixScheme = rawScheme.split(/[-–|:]/)[0].trim().toLowerCase();
          const matchedScheme = rawScheme
            ? activeSchemes.find((s: any) =>
                (s.schemeCode && String(s.schemeCode).trim().toLowerCase() === lowerScheme) ||
                (s.schemeName && String(s.schemeName).trim().toLowerCase() === lowerScheme) ||
                String(s.rdSchemeID) === rawScheme ||
                `${s.schemeCode} - ${s.schemeName}`.trim().toLowerCase() === lowerScheme ||
                (s.schemeCode && String(s.schemeCode).trim().toLowerCase() === prefixScheme) ||
                String(s.rdSchemeID) === prefixScheme
              )
            : undefined;

          const opDateStr = parseExcelImportDate(rawOpDate, getMaxOpeningDate());
          const durationMonths = rawDur > 0 ? rawDur : (matchedScheme?.durationMonths || 12);
          const interestRate = rawRate > 0 ? rawRate : (matchedScheme?.interestRate || 0);
          const depositedAmount = rawDeposited > 0
            ? Math.round(rawDeposited * 100) / 100
            : (rawInst > 0 && rawPaidCount > 0 ? Math.round(rawInst * rawPaidCount * 100) / 100 : 0);
          const paidInstallments = rawInst > 0 && depositedAmount > 0
            ? Math.floor((depositedAmount / rawInst) + 1e-6)
            : Math.floor(rawPaidCount);
          const isProvisionScheme = matchedScheme?.interestPostingMethod !== 'CapitalizeToPrincipal';

          let err: string | undefined;
          if (!resolvedBranchId) err = `शाखा '${rawBranch}' सापडली नाही`;
          else if (!isHOUser && resolvedBranchId !== callerBrId) err = `इतर शाखेचा (#${resolvedBranchId}) डेटा आयात करता येत नाही`;
          else if (!rawCif) err = 'खातेदार CIF रिकामा आहे';
          else if (custList.length > 0 && !matchedCust) err = `खातेदार '${rawCif}' सापडला नाही`;
          else if (!rawScheme) err = 'आरडी योजना अनिवार्य आहे (Default घेतली जाणार नाही)';
          else if (!matchedScheme) err = `आरडी योजना '${rawScheme}' सापडली नाही`;
          else if (matchedScheme.branchID && Number(matchedScheme.branchID) > 0 && Number(matchedScheme.branchID) !== Number(resolvedBranchId)) {
            err = `योजना '${matchedScheme.schemeName}' फक्त विशिष्ट शाखेसाठी (शाखा #${matchedScheme.branchID}) मर्यादित आहे`;
          }
          else if (!matchedScheme.rdLiabilityLedgerID) err = `योजना '${matchedScheme.schemeName}' ला ठेव देयता लेजर मॅप नाही`;
          else if ((rawAccrued > 0 || isProvisionScheme) && !matchedScheme.interestPayableLedgerID) {
            err = `योजना '${matchedScheme.schemeName}' ला देणे व्याज तरतूद लेजर (Interest Payable GL) मॅप नाही`;
          } else if (rawInst <= 0) err = 'मासिक हप्ता रक्कम 0 पेक्षा जास्त असणे आवश्यक आहे';
          else if (rawAccrued < 0) err = 'साचलेले व्याज 0 पेक्षा कमी असू शकत नाही';
          else if (depositedAmount < 0 || paidInstallments < 0) err = 'भरलेले हप्ते किंवा मुद्दल 0 पेक्षा कमी असू शकत नाही';
          else if (rawLegacy && matchedScheme && resolvedBranchId) {
            const legKey = `${resolvedBranchId}|${matchedScheme.rdSchemeID}|${rawLegacy.toUpperCase()}`;
            if (existingLegacySet.has(legKey)) {
              err = `जुना क्र. '${rawLegacy}' या शाखेत व योजनेत आधीच अस्तित्वात आहे`;
            } else if (fileLegacySet.has(legKey)) {
              err = `जुना क्र. '${rawLegacy}' या एक्सेल फाईलमध्ये दोनदा आला आहे`;
            } else {
              fileLegacySet.add(legKey);
            }
          }

          return {
            rowNumber: idx + 2,
            branchCodeOrName: rawBranch,
            branchID: resolvedBranchId,
            branchName: matchedBranch?.branchName || (resolvedBranchId ? `शाखा #${resolvedBranchId}` : rawBranch || '-'),
            customerCif: rawCif,
            customerID: matchedCust?.customerID,
            customerName: matchedCust ? `${matchedCust.firstName || ''} ${matchedCust.lastName || ''}`.trim() : rawCif || '-',
            schemeCodeOrName: rawScheme,
            rdSchemeID: matchedScheme?.rdSchemeID,
            schemeName: matchedScheme?.schemeName || rawScheme || '(योजना नाही)',
            postingMethod: matchedScheme?.interestPostingMethod === 'CapitalizeToPrincipal' ? 'CapitalizeToPrincipal' : 'ProvisionToPayable',
            legacyAccountNumber: rawLegacy,
            passbookNo: rawPassbook,
            openingDate: opDateStr,
            installmentAmount: rawInst,
            durationMonths,
            interestRate,
            totalPaidInstallments: paidInstallments,
            totalDepositedAmount: depositedAmount,
            legacyAccruedInt: rawAccrued,
            nomineeName: rawNominee,
            nomineeRelation: rawRelation,
            isValid: !err,
            error: err
          };
        });

        const summaryMap = new Map<number, { schemeId: number; schemeName: string; count: number; totalDeposited: number; totalAccruedInt: number }>();
        parsedRows.filter(r => r.isValid && r.rdSchemeID).forEach(r => {
          const sId = Number(r.rdSchemeID);
          const cur = summaryMap.get(sId) || { schemeId: sId, schemeName: r.schemeName, count: 0, totalDeposited: 0, totalAccruedInt: 0 };
          cur.count += 1;
          cur.totalDeposited += Number(r.totalDepositedAmount || 0);
          cur.totalAccruedInt += Number(r.legacyAccruedInt || 0);
          summaryMap.set(sId, cur);
        });

        setExcelImportPreview({
          fileName: file.name,
          rows: parsedRows,
          schemeSummary: Array.from(summaryMap.values()).sort((a, b) => a.schemeId - b.schemeId)
        });
        setShowImportModal(true);
      } catch (err) {
        console.error('RD opening Excel parse failed', err);
        setMessage('एक्सेल फाईल वाचताना त्रुटी आली.');
        setIsSuccess(false);
      } finally {
        if (importFileInputRef.current) importFileInputRef.current.value = '';
      }
    };
    reader.readAsBinaryString(file);
  };

  const handleConfirmExcelImport = async () => {
    if (!excelImportPreview) return;
    const validRows = excelImportPreview.rows.filter(r => r.isValid);
    if (validRows.length === 0) {
      setMessage('आयात करण्यासाठी वैध नोंदी नाहीत.');
      setIsSuccess(false);
      return;
    }
    if (excelImportPreview.rows.some(r => !r.isValid)) {
      setMessage('कृपया प्रथम एक्सेलमधील सर्व त्रुटी दुरुस्त करून पुन्हा अपलोड करा.');
      setIsSuccess(false);
      return;
    }

    setImportingExcel(true);
    try {
      const payload = {
        branchID: resolveBranchIdOrFallback(user, formData.branchID, globalBranchId),
        rows: validRows.map(r => ({
          rowNumber: r.rowNumber,
          branchID: r.branchID || null,
          branchCodeOrName: r.branchCodeOrName || null,
          customerID: r.customerID || null,
          customerCif: r.customerCif,
          rdSchemeID: r.rdSchemeID || null,
          schemeCodeOrName: r.schemeCodeOrName,
          legacyAccountNumber: r.legacyAccountNumber || null,
          passbookNo: r.passbookNo || null,
          openingDate: r.openingDate,
          installmentAmount: r.installmentAmount,
          durationMonths: r.durationMonths,
          interestRate: r.interestRate,
          totalPaidInstallments: r.totalPaidInstallments,
          totalDepositedAmount: r.totalDepositedAmount,
          legacyAccruedInt: r.legacyAccruedInt || 0,
          nomineeName: r.nomineeName || null,
          nomineeRelation: r.nomineeRelation || null
        }))
      };

      const res = await api.post('/RdAccounts/Import', payload);
      setMessage(res.data?.message || 'आरडी खाती यशस्वीरीत्या आयात झाली!');
      setIsSuccess(true);
      setShowImportModal(false);
      setExcelImportPreview(null);
      await fetchMigratedAccounts();
      fetchNextAccountNo(resolveBranchIdOrFallback(user, formData.branchID, globalBranchId), formData.rdSchemeID);
    } catch (err: any) {
      const msg = err.response?.data?.message || err.response?.data || 'एक्सेल आयात करताना त्रुटी आली.';
      setMessage(msg);
      setIsSuccess(false);
    } finally {
      setImportingExcel(false);
    }
  };

  const formatDateDisplay = (raw?: string | null) => {
    if (!raw) return '-';
    const s = String(raw).trim().split('T')[0];
    const parts = s.split('-');
    if (parts.length === 3 && parts[0].length === 4) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return s || '-';
  };

  const customerMap = React.useMemo(() => {
    const m = new Map<number, any>();
    (Array.isArray(customers) ? customers : []).forEach((c: any) => {
      const id = Number(c.customerID || c.id || 0);
      if (id > 0) m.set(id, c);
    });
    return m;
  }, [customers]);

  const branchMap = React.useMemo(() => {
    const m = new Map<number, string>();
    (Array.isArray(branches) ? branches : []).forEach((b: any) => {
      const id = Number(b.branchID || b.id || 0);
      if (id > 0) m.set(id, b.branchName || '');
    });
    return m;
  }, [branches]);

  const schemeMap = React.useMemo(() => {
    const m = new Map<number, string>();
    (Array.isArray(schemes) ? schemes : []).forEach((s: any) => {
      const id = Number(s.rdSchemeID || s.rdSchemeId || 0);
      if (id > 0) m.set(id, s.schemeName || '');
    });
    return m;
  }, [schemes]);

  const filteredAccounts = migratedAccounts.filter((acc) => {
    const sId = String(acc.rdSchemeID || acc.rdScheme?.rdSchemeID || '');
    if (modalSchemeFilter !== 'ALL' && sId !== modalSchemeFilter) return false;
    if (modalStatusFilter !== 'ALL') {
      const st = (acc.status || 'Active') === 'Active' ? 'Active' : 'Closed';
      if (st !== modalStatusFilter) return false;
    }
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    const custObj = acc.customerID ? customerMap.get(Number(acc.customerID)) : null;
    const custName = (acc.customerName || (acc.customer ? [acc.customer.firstName, acc.customer.middleName, acc.customer.lastName].filter(Boolean).join(' ') : (acc.member ? [acc.member.firstName, acc.member.middleName, acc.member.lastName].filter(Boolean).join(' ') : ''))).toLowerCase();
    const cif = (acc.cifNo || acc.customer?.cifNo || custObj?.cifNo || (acc.customerID ? `cust-${acc.customerID}` : '') || (acc.member?.memberCode ? acc.member.memberCode : '')).toLowerCase();
    const mob = String(acc.mobileNo || acc.customer?.mobileNo || custObj?.mobileNo || '').toLowerCase();
    const accNo = acc.accountNo ? acc.accountNo.toLowerCase() : '';
    const legNo = acc.legacyAccountNumber ? acc.legacyAccountNumber.toLowerCase() : '';
    const sch = (acc.rdScheme?.schemeName || (acc.rdSchemeID ? schemeMap.get(Number(acc.rdSchemeID)) : '') || '').toLowerCase();
    return accNo.includes(term) || legNo.includes(term) || custName.includes(term) || cif.includes(term) || mob.includes(term) || sch.includes(term);
  });

  const getRdOpeningAmount = (a: any) =>
    Number(a.openingBalance !== undefined && a.openingBalance !== null ? a.openingBalance : (a.totalDepositedAmount || 0));

  const getRdId = (acc: any) => Number(acc?.rdAccountID || acc?.rdAccountId || 0);
  const isRdRowBulkSelectable = (acc: any) =>
    getRdId(acc) > 0 && (acc?.status || 'Active') === 'Active';

  const selectableFilteredAccounts = filteredAccounts.filter(isRdRowBulkSelectable);
  const allVisibleSelected =
    selectableFilteredAccounts.length > 0 &&
    selectableFilteredAccounts.every((a) => selectedBulkIds.has(getRdId(a)));
  const selectedBulkTotalDeposited = migratedAccounts
    .filter((a) => selectedBulkIds.has(getRdId(a)))
    .reduce((sum, a) => sum + getRdOpeningAmount(a), 0);

  const toggleBulkSelectRow = (id: number) => {
    setSelectedBulkIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleBulkSelectAllVisible = () => {
    setSelectedBulkIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        selectableFilteredAccounts.forEach((a) => next.delete(getRdId(a)));
      } else {
        selectableFilteredAccounts.forEach((a) => next.add(getRdId(a)));
      }
      return next;
    });
  };

  const handleBulkDeleteSelected = async () => {
    if (obLock.isLocked) {
      alert('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. एकत्र डिलीट करता येणार नाही.');
      return;
    }
    const ids = Array.from(selectedBulkIds);
    if (ids.length === 0) return;

    const totalFormatted = selectedBulkTotalDeposited.toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const confirmed = window.confirm(
      `तुम्हाला नक्की खालील आरडी आरंभिक शिल्लक खाती एकत्र डिलीट करायची आहेत का?\n\n` +
        `• निवडलेली खाती: ${ids.length}\n` +
        `• एकूण आरंभिक जमा मुद्दल: ₹${totalFormatted}\n\n` +
        `ही सर्व स्थलांतरित आरडी खाती कायमस्वरूपी डिलीट होतील व मुख्य खतावणी (GL) / Trial Balance आपोआप अपडेट होईल.\n` +
        `(नंतरचे हप्ते/व्यवहार किंवा कर्ज तारण बोजा असलेली खाती सुरक्षिततेसाठी आपोआप वगळली जातील.)`
    );
    if (!confirmed) return;

    setBulkDeleting(true);
    setBulkDeleteReport(null);
    try {
      const res = await api.post('/RdAccounts/OpeningBalance/BulkDelete', {
        rdAccountIds: ids,
      });
      const data = res.data || {};
      const skippedItems = Array.isArray(data.skippedItems) ? data.skippedItems : [];
      const summaryMsg =
        data.message || `${data.deletedCount || 0} आरडी खाती यशस्वीरित्या डिलीट झाली!`;

      setSelectedBulkIds(new Set());
      if (editingAccountId && ids.includes(editingAccountId)) {
        resetForm(true);
      }

      await fetchMigratedAccounts();
      fetchNextAccountNo(
        resolveBranchIdOrFallback(user, formData.branchID, globalBranchId),
        formData.rdSchemeID
      );

      setMessage(summaryMsg);
      setIsSuccess(Boolean(data.success ?? true));
      setModalMessage(summaryMsg);
      setModalIsSuccess(Boolean(data.success ?? true));

      if (skippedItems.length > 0) {
        setBulkDeleteReport({
          message: summaryMsg,
          skippedItems,
        });
      }
      alert(summaryMsg);
    } catch (error: any) {
      console.error('Bulk delete RD opening balances error', error);
      const msg =
        error?.response?.data?.message ||
        (typeof error?.response?.data === 'string' ? error.response.data : '') ||
        error?.message ||
        'एकत्र डिलीट करताना त्रुटी आली.';
      setMessage(msg);
      setIsSuccess(false);
      setModalMessage(msg);
      setModalIsSuccess(false);
      alert(msg);
    } finally {
      setBulkDeleting(false);
    }
  };

  const filteredInstallmentTotal = filteredAccounts.reduce((s, a) => s + Number(a.installmentAmount || 0), 0);
  const filteredDepositedTotal = filteredAccounts.reduce((s, a) => s + getRdOpeningAmount(a), 0);
  const filteredCurrentTotal = filteredAccounts.reduce((s, a) => s + Number(a.totalDepositedAmount || 0), 0);
  const filteredMaturityTotal = filteredAccounts.reduce((s, a) => s + Number(a.maturityAmount || 0), 0);

  const labelClass = 'block text-[11px] font-bold text-[#5A1A14] mb-0.5';
  const inputClass = 'w-full text-[11px] border border-amber-300/80 rounded-md px-2 py-1 focus:ring-2 focus:ring-[#B44814]/20 focus:border-[#B44814] focus:outline-none bg-white text-[#4A1410] font-medium transition duration-150 h-[28px]';

  const maxOpeningDate = new Date().toISOString().split('T')[0];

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
            <Repeat size={17} className="stroke-[2.4]" />
          </div>
          <div>
            <h1 className="text-sm font-extrabold text-[#4A1410] tracking-tight flex items-center gap-2 flex-wrap">
              <span>आरडी जुन्या खात्यांचे स्थलांतर</span>
              <span className="text-[10px] font-semibold text-[#9A3412] font-mono hidden sm:inline">(RD Legacy Account Migration)</span>
              {editingAccountId && (
                <span className="bg-amber-100 text-[#7C2418] text-[10px] font-black px-2 py-0.5 rounded-full border border-amber-300 animate-pulse">
                  ✏️ संपादन चालू (#{editingAccountId})
                </span>
              )}
            </h1>
            <p className="text-[11px] text-[#7A5243] font-medium">
              ३१ मार्च पूर्वीच्या जुन्या आरडी खात्यांचा डेटा, जमा हप्ते, मुद्दल व साचलेले व्याज स्थलांतर व्यवस्थापन
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          {editingAccountId && (
            <button
              type="button"
              onClick={() => resetForm()}
              className="px-2.5 py-1.5 bg-amber-100/80 hover:bg-amber-200/80 text-[#5A1A14] border border-amber-300 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
              title="संपादन रद्द करा"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>संपादन रद्द करा</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleDownloadImportTemplate}
            disabled={obLock.isLocked}
            className="px-2.5 py-1.5 bg-white/90 hover:bg-amber-50 text-[#5A1A14] border border-amber-300/90 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs disabled:opacity-50"
            title="मल्टी-स्कीम आरडी एक्सेल टेम्पलेट डाउनलोड करा"
          >
            <Download className="w-3.5 h-3.5 text-[#B44814]" />
            <span>📥 एक्सेल टेम्पलेट</span>
          </button>

          <button
            type="button"
            onClick={() => importFileInputRef.current?.click()}
            disabled={obLock.isLocked}
            className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs disabled:opacity-50"
            title="एकापेक्षा जास्त आरडी योजनांची व शाखांची खाती एक्सेलमधून आयात करा"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>📤 मल्टी-स्कीम एक्सेल आयात</span>
          </button>
          <input
            type="file"
            ref={importFileInputRef}
            onChange={handleImportExcelFile}
            accept=".xlsx, .xls, .csv"
            className="hidden"
          />

          <button
            type="button"
            onClick={() => resetForm()}
            className="px-2.5 py-1.5 bg-white/90 hover:bg-amber-50 text-[#5A1A14] border border-amber-300/90 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="नवीन फॉर्म रिकामा करा"
          >
            <Plus className="w-3.5 h-3.5 text-[#B44814]" />
            <span>नवीन नोंद</span>
          </button>

          {/* VIEW LIST BUTTON -> Opens Pop-up List Modal */}
          <button
            type="button"
            onClick={() => {
              fetchMigratedAccounts();
              setShowMigratedModal(true);
            }}
            className="cbs-btn-primary px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
            title="सर्व स्थलांतरित आरडी यादी पॉप-अप मध्ये पहा"
          >
            <Layers className="w-4 h-4" />
            <span>📋 नोंदवलेली खाती पहा</span>
          </button>
        </div>
      </div>

      {/* Alert Messages */}
      {message && (
        <div className={`mb-3 p-3 border rounded-sm flex items-center gap-2.5 text-xs font-bold shadow-xs transition-all ${
          isSuccess ? 'bg-emerald-50 border-emerald-400 text-emerald-900 ring-2 ring-emerald-200' : 'bg-rose-50 border-rose-300 text-rose-800 ring-2 ring-rose-200'
        }`}>
          {isSuccess ? <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" /> : <XCircle className="w-5 h-5 text-rose-600 shrink-0" />}
          <span className="flex-1 text-[12px]">{message}</span>
          <button onClick={() => setMessage('')} className="font-bold text-gray-500 hover:text-gray-800 text-base cursor-pointer px-1">×</button>
        </div>
      )}

      {/* MAIN SINGLE UNIFIED FORM */}
      <div 
        ref={formContainerRef}
        className={`bg-white p-3.5 sm:p-4 rounded-sm shadow-xs border space-y-3 transition-all duration-300 ${
          editingAccountId ? 'border-primary ring-2 ring-primary/20 bg-amber-50/20' : 'border-gray-200'
        }`}
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          
          {/* Section 1: Member & Scheme Details */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1.5">
              <UserCheck className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">१. शाखा, खातेदार व आरडी योजना (Branch, Customer & Scheme)</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className={labelClass}>शाखा (Branch)</label>
                <select
                  name="branchID"
                  value={formData.branchID}
                  onChange={handleChange}
                  disabled={!isHOUser}
                  className={`${inputClass} disabled:bg-slate-100 disabled:text-slate-600`}
                >
                  {(isHOUser ? branches : branches.filter((b) => Number(b.branchID) === (getLockedBranchId(user) ?? formData.branchID))).map((b) => (
                    <option key={b.branchID} value={b.branchID}>
                      {b.branchName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className={labelClass}>
                  खातेदार / ग्राहक निवडा (Select Customer / CIF) <span className="text-red-500">*</span>
                </label>
                <CustomerSearchSelect
                  ref={customerSelectRef}
                  customers={customers}
                  value={formData.customerID ? Number(formData.customerID) : ''}
                  onChange={(val) => setFormData(prev => ({ ...prev, customerID: val ? String(val) : '' }))}
                  placeholder="-- खातेदार (CIF / नाव / मोबाईलने शोधा) --"
                />
              </div>

              <div>
                <label className={labelClass}>
                  आरडी ठेव योजना (RD Scheme) <span className="text-red-500">*</span>
                </label>
                <select name="rdSchemeID" value={formData.rdSchemeID} onChange={(e) => handleSchemeChange(e.target.value)} className={inputClass} required>
                  <option value="">-- योजना निवडा --</option>
                  {filterSchemesForBranch(schemes, formData.branchID).map((s) => (
                    <option key={s.rdSchemeID} value={s.rdSchemeID}>
                      {s.schemeName} ({s.interestRate}% • {s.interestPostingMethod === 'CapitalizeToPrincipal' ? 'मुद्दलात जमा' : 'देणे व्याज तरतूद'})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Section 2: Installments, Amounts & Calculation */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1.5">
              <IndianRupee className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">२. हप्ता रक्कम, जमा हप्ते व शिल्लक तपशील (Installment & Balance Details)</h2>
            </div>

            {/* Row 1: Account Nos, Opening Date & Duration */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
              <div>
                <label className={labelClass}>
                  खाते क्र. (Account No) <span className="text-gray-400 font-normal text-[10px]">(स्वयंचलित / Read Only)</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    name="accountNo"
                    value={loadingAccountNo ? 'लोड होत आहे...' : (editingAccountId ? formData.accountNo : (nextAccountNo || '001-501-0000001-0'))}
                    readOnly
                    className={`${inputClass} font-mono font-bold text-primary bg-slate-100 border-slate-300 cursor-not-allowed select-none`}
                    title="सीबीएस खाते क्रमांक सिस्टीमद्वारे स्वयंचलित तयार होतो (बदलता येत नाही)"
                    required
                  />
                  <span className="absolute right-2 top-1.5 text-[9px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.2 rounded border border-emerald-300 pointer-events-none">
                    CBS Auto
                  </span>
                </div>
              </div>

              <div>
                <label className={labelClass}>जुना खाते क्र. (Old Legacy A/c No)</label>
                <input
                  type="text"
                  name="legacyAccountNumber"
                  value={formData.legacyAccountNumber}
                  onChange={handleChange}
                  className={`${inputClass} font-mono`}
                  placeholder="उदा. जुना RD-105"
                />
              </div>

              <div>
                <label className={labelClass}>खाते उघडल्याचा दिनांक (Opening Date) <span className="text-red-500">*</span></label>
                <CbsDateInput
                  name="openingDate"
                  value={formData.openingDate}
                  onChange={handleChange}
                  className={inputClass}
                  max={maxOpeningDate}
                  required
                />
              </div>

              <div>
                <label className={labelClass}>मुदत (महिने - Duration) <span className="text-red-500">*</span></label>
                <input
                  type="number"
                  name="durationMonths"
                  value={formData.durationMonths}
                  onChange={handleChange}
                  className={`${inputClass} font-mono font-bold`}
                  min="1"
                  required
                />
              </div>
            </div>

            {/* Row 2: Installment Amount, Paid Counts, Deposited Total & Interest Rate */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5 pt-1.5 border-t border-gray-200">
              <div>
                <label className={labelClass}>मासिक हप्ता रक्कम (Installment ₹) <span className="text-red-500">*</span></label>
                <input
                  ref={installmentInputRef}
                  type="number"
                  name="installmentAmount"
                  value={formData.installmentAmount}
                  onChange={handleChange}
                  onFocus={(e) => e.target.select()}
                  className={`${inputClass} font-mono font-bold text-primary`}
                  min="1"
                  required
                />
              </div>

              <div>
                <label className={labelClass}>जमा झालेले हप्ते संख्या (Paid Counts) <span className="text-red-500">*</span></label>
                <input
                  type="number"
                  step="0.01"
                  name="totalPaidInstallments"
                  value={formData.totalPaidInstallments}
                  onChange={handleChange}
                  onFocus={(e) => e.target.select()}
                  className={`${inputClass} font-mono font-bold text-[#7C2418]`}
                  min="0"
                  required
                />
              </div>

              <div>
                <label className={labelClass}>एकूण जमा मुद्दल (Deposited Amount ₹) <span className="text-red-500">*</span></label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  name="totalDepositedAmount"
                  value={formData.totalDepositedAmount}
                  onChange={handleChange}
                  onFocus={(e) => e.target.select()}
                  className={`${inputClass} font-mono font-bold text-emerald-700 bg-white`}
                  required
                />
                {editingAccountId && (
                  <p className="mt-0.5 text-[10px] text-amber-700 font-semibold">
                    टीप: मायग्रेशननंतर हप्ते जमा असल्यास मुद्दल/हप्ते संख्या बदलू नये.
                  </p>
                )}
              </div>

              <div>
                <label className={labelClass}>व्याजदर (% p.a.) <span className="text-red-500">*</span></label>
                <input
                  type="number"
                  step="0.01"
                  name="interestRate"
                  value={formData.interestRate}
                  onChange={handleChange}
                  className={`${inputClass} font-mono font-bold text-primary`}
                  required
                />
              </div>
            </div>

            {/* Partial installment breakdown hint */}
            {partialBreakdown && (
              <div className="px-2.5 py-1.5 rounded bg-amber-50 border border-amber-300 text-[11px] text-amber-900 font-semibold flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>
                  📌 आंशिक हप्ता हिशोब: <span className="font-mono font-bold">{partialBreakdown.fullCount}</span> पूर्ण हप्ते (₹{partialBreakdown.fullAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) + हप्ता क्र. <span className="font-mono font-bold">{partialBreakdown.partialInstallmentNo}</span> मध्ये <span className="font-mono font-bold text-emerald-800">₹{partialBreakdown.partialAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span> जमा (उर्वरित <span className="font-mono font-bold text-rose-700">₹{partialBreakdown.shortfall.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>)
                </span>
                <span className="text-[10px] text-amber-700 font-mono">
                  [{partialBreakdown.exactRatio} हप्ते]
                </span>
              </div>
            )}

            {/* Row 3: Accrued Interest, Expected Maturity & Maturity Date (at the end) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1.5 border-t border-gray-200">
              <div>
                <label className={labelClass}>३१ मार्च पर्यंत साचलेले व्याज (Accrued Int ₹)</label>
                <input
                  type="number"
                  name="legacyAccruedInt"
                  value={formData.legacyAccruedInt}
                  onChange={handleChange}
                  className={`${inputClass} font-mono`}
                />
                <span className="text-[9.5px] text-amber-800 font-medium block mt-0.5">
                  देणे आवर्ती ठेव व्याज (Interest Payable GL) मध्ये स्वतंत्र नोंद होऊन क्लोजरला आपोआप समायोजित होईल.
                </span>
              </div>

              <div>
                <label className={labelClass}>अपेक्षित मुदतपूर्ती रक्कम (Maturity ₹)</label>
                <input
                  type="number"
                  name="maturityAmount"
                  value={formData.maturityAmount}
                  onChange={handleChange}
                  className={`${inputClass} font-mono`}
                />
              </div>

              <div>
                <label className={labelClass}>मुदतपूर्ती दिनांक (Maturity Date)</label>
                <CbsDateInput
                  name="maturityDate"
                  value={formData.maturityDate}
                  onChange={handleChange}
                  className={`${inputClass} font-mono font-bold text-[#5A1A14] bg-slate-50`}
                />
              </div>
            </div>

            {/* Calculation Summary Box & Installment Schedule Chart (लchart) */}
            <div className="mt-3 bg-emerald-50/80 border border-emerald-200 rounded-lg p-3 text-xs shadow-2xs">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-2.5">
                <div className="bg-white p-2.5 rounded border border-emerald-100 shadow-2xs">
                  <span className="text-slate-500 text-[10px] font-bold uppercase block">एकूण मुदत मुद्दल (Total Expected):</span>
                  <strong className="text-slate-800 text-xs font-bold font-mono">
                    ₹ {((parseFloat(formData.installmentAmount?.toString() || '0') || 0) * (parseInt(formData.durationMonths?.toString() || '12', 10) || 12)).toLocaleString('en-IN')}
                  </strong>
                  <span className="text-[10px] text-slate-400 block mt-0.5">
                    ({formData.durationMonths} महिने × ₹{(parseFloat(formData.installmentAmount?.toString() || '0') || 0).toLocaleString('en-IN')})
                  </span>
                </div>

                <div className="bg-white p-2.5 rounded border border-emerald-100 shadow-2xs">
                  <span className="text-slate-500 text-[10px] font-bold uppercase block">अंदाजित व्याज लाभ:</span>
                  <strong className="text-emerald-700 text-xs font-bold font-mono">
                    + ₹ {Math.max(0, (parseFloat(formData.maturityAmount?.toString() || '0') || 0) - ((parseFloat(formData.installmentAmount?.toString() || '0') || 0) * (parseInt(formData.durationMonths?.toString() || '12', 10) || 12))).toLocaleString('en-IN')}
                  </strong>
                  <span className="text-[10px] text-emerald-600 block mt-0.5">
                    व्याजदर {formData.interestRate}% ({(Array.isArray(schemes) ? schemes : []).find(s => s.rdSchemeID.toString() === formData.rdSchemeID)?.interestMethod || 'Compound'})
                  </span>
                </div>

                <div className="bg-white p-2.5 rounded border border-emerald-100 shadow-2xs">
                  <span className="text-slate-500 text-[10px] font-bold uppercase block">एकूण मुदतपूर्ती रक्कम:</span>
                  <strong className="text-[#9A3412] text-sm font-bold font-mono">
                    ₹ {(parseFloat(formData.maturityAmount?.toString() || '0') || 0).toLocaleString('en-IN')}
                  </strong>
                  <span className="text-[10px] text-slate-500 block mt-0.5">
                    मुदत तारीख: {formData.maturityDate || '---'}
                  </span>
                </div>
              </div>

              {/* Toggle Schedule Button */}
              <div className="border-t border-emerald-200 pt-2 text-center">
                <button
                  type="button"
                  onClick={() => setShowSchedule(!showSchedule)}
                  className="text-xs font-bold text-emerald-800 hover:text-emerald-600 underline flex items-center justify-center gap-1 mx-auto cursor-pointer"
                >
                  {showSchedule ? '▲ तक्ता लपवा (Hide Schedule)' : '▼ तपशीलवार हप्ता व व्याज तक्ता पहा (View Schedule)'}
                </button>
              </div>

              {/* Detailed Schedule Table */}
              {showSchedule && (
                <div className="mt-2.5 bg-white border border-emerald-200 rounded overflow-hidden max-h-80 overflow-y-auto shadow-inner">
                  <table className="w-full text-[11px] text-left leading-tight border-collapse">
                    <thead className="bg-emerald-100/60 sticky top-0 border-b border-emerald-200 text-emerald-900">
                      <tr>
                        <th className="px-2 py-1.5 font-bold whitespace-nowrap">हप्ता क्र.</th>
                        <th className="px-2 py-1.5 font-bold whitespace-nowrap">दिनांक</th>
                        <th className="px-2 py-1.5 font-bold whitespace-nowrap">स्थिती</th>
                        <th className="px-2 py-1.5 font-bold text-right whitespace-nowrap">हप्ता रक्कम</th>
                        <th className="px-2 py-1.5 font-bold text-right whitespace-nowrap">नावे रक्कम</th>
                        <th className="px-2 py-1.5 font-bold text-right whitespace-nowrap">एकूण शिल्लक रक्कम</th>
                        <th className="px-2 py-1.5 font-bold text-right whitespace-nowrap">व्याज</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-emerald-50">
                      {generateSchedule().length > 0 ? (
                        generateSchedule().map((row, idx) => (
                          <tr key={idx} className={row.status === 'Paid' ? 'bg-emerald-50/40 hover:bg-emerald-50/70' : row.status === 'Partial' ? 'bg-amber-50/50 hover:bg-amber-50/80' : 'hover:bg-slate-50'}>
                            <td className="px-2 py-1 font-mono font-bold text-slate-700 align-middle">{row.month}</td>
                            <td className="px-2 py-1 align-middle">{row.date}</td>
                            <td className="px-2 py-1 align-middle">
                              {row.status === 'Paid' ? (
                                <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 text-[9px] font-bold rounded border border-emerald-300">
                                  ✓ आधीच जमा
                                </span>
                              ) : row.status === 'Partial' ? (
                                <span className="px-1.5 py-0.5 bg-amber-100 text-amber-900 text-[9px] font-bold rounded border border-amber-300">
                                  ◐ आंशिक (₹{row.paidAmount.toLocaleString('en-IN')})
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 bg-slate-100 text-slate-600 text-[9px] font-medium rounded border border-slate-200">
                                  शिल्लक
                                </span>
                              )}
                            </td>
                            <td className="px-2 py-1 text-right font-mono text-slate-700 align-middle">₹{row.deposit.toLocaleString('en-IN')}</td>
                            <td className="px-2 py-1 text-right font-mono text-slate-400 align-middle">-</td>
                            <td className="px-2 py-1 text-right font-mono font-bold text-slate-800 align-middle">₹{row.balance.toLocaleString('en-IN')}</td>
                            <td className="px-2 py-1 text-right font-mono text-emerald-600 align-middle">₹{row.interest.toFixed(2)}</td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={7} className="px-3 py-4 text-center text-slate-400 italic">
                            हप्ता रक्कम भरल्यानंतर तपशीलवार हप्ता तक्ता दिसेल.
                          </td>
                        </tr>
                      )}
                    </tbody>
                    <tfoot className="bg-emerald-100/90 font-bold border-t border-emerald-300 text-emerald-900 sticky bottom-0">
                      <tr>
                        <td colSpan={3} className="px-2 py-2 text-right">एकूण (Total):</td>
                        <td className="px-2 py-2 text-right font-mono text-slate-800">₹{((parseFloat(formData.installmentAmount?.toString() || '0') || 0) * (parseInt(formData.durationMonths?.toString() || '12', 10) || 12)).toLocaleString('en-IN')}</td>
                        <td colSpan={2} className="px-2 py-2 text-right font-mono text-[#7C2418]">मुदतपूर्ती: ₹{(parseFloat(formData.maturityAmount?.toString() || '0') || 0).toLocaleString('en-IN')}</td>
                        <td className="px-2 py-2 text-right font-mono text-emerald-700">
                          ₹{Math.max(0, (parseFloat(formData.maturityAmount?.toString() || '0') || 0) - ((parseFloat(formData.installmentAmount?.toString() || '0') || 0) * (parseInt(formData.durationMonths?.toString() || '12', 10) || 12))).toLocaleString('en-IN')}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Section 3: Nominee & Remarks */}
          <div className="bg-primary/5 p-3.5 rounded-sm border border-primary/20 space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-primary/20 pb-1.5">
              <BookOpen className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">३. वारसदार व शेरा (Nominee & Remarks)</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className={labelClass}>वारसदाराचे नाव (Nominee Name)</label>
                <input
                  type="text"
                  name="nomineeName"
                  value={formData.nomineeName}
                  onChange={handleChange}
                  className={inputClass}
                  placeholder="उदा. रोहन विकास जगताप"
                />
              </div>

              <div>
                <label className={labelClass}>वारसदाराशी नाते (Relation)</label>
                <input
                  type="text"
                  name="nomineeRelation"
                  value={formData.nomineeRelation}
                  onChange={handleChange}
                  className={inputClass}
                  placeholder="उदा. मुलगा / पत्नी"
                />
              </div>

              <div>
                <label className={labelClass}>शेरा (Remarks)</label>
                <input
                  type="text"
                  name="remarks"
                  value={formData.remarks}
                  onChange={handleChange}
                  className={inputClass}
                  placeholder="उदा. जुन्या आरडी खात्याचे मायग्रेशन"
                />
              </div>
            </div>
          </div>

          {/* Form Action Buttons */}
          <div className="pt-2 flex justify-end gap-2 border-t border-gray-200">
            <button
              type="button"
              onClick={() => resetForm()}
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
              <span>{loading ? 'जतन होत आहे...' : editingAccountId ? 'बदल सेव्ह करा (Update)' : 'आरडी खाते स्थलांतर सेव्ह करा (Migrate RD)'}</span>
            </button>
          </div>

        </form>
      </div>

      {/* ========================================================================= */}
      {/* POP-UP MODAL: MIGRATED RD ACCOUNTS LIST                                   */}
      {/* ========================================================================= */}
      {showMigratedModal && (
        <div className="fixed inset-0 bg-[#3B0F0B]/55 backdrop-blur-xs flex items-center justify-center z-50 p-1.5 sm:p-3 overflow-y-auto animate-in fade-in duration-150">
          <div className="cbs-list-modal-shell w-[98vw] max-w-[1560px] max-h-[94vh] flex flex-col overflow-hidden">
            
            {/* Modal Header */}
            <div
              className="text-white px-4 py-2.5 flex justify-between items-center shrink-0 border-b border-amber-300/40"
              style={{ background: 'linear-gradient(135deg, #5A1A14 0%, #9A3412 58%, #B44814 100%)' }}
            >
              <div className="flex items-center gap-2.5 flex-wrap">
                <div className="w-7 h-7 rounded-lg bg-white/15 border border-amber-200/40 flex items-center justify-center">
                  <Repeat className="w-4 h-4 text-amber-100" />
                </div>
                <h2 className="text-sm font-extrabold tracking-tight">
                  स्थलांतरित आरडी (RD) यादी (Migrated RD Accounts)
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
                    placeholder="खाते क्र., जुना क्र., नाव, CIF, मोबाईल, योजना..." 
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-8 pr-6 py-1 border border-amber-300/90 rounded-md text-[11px] h-[28px] w-56 lg:w-64 focus:outline-none focus:border-[#B44814] bg-white text-[#4A1410] font-medium"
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

                <select
                  value={modalSchemeFilter}
                  onChange={(e) => setModalSchemeFilter(e.target.value)}
                  className="text-[11px] border border-amber-300/90 rounded-md px-2 py-0.5 h-[28px] bg-white text-[#4A1410] font-medium focus:outline-none focus:border-[#B44814]"
                >
                  <option value="ALL">सर्व RD योजना</option>
                  {schemes.map((s: any) => (
                    <option key={s.rdSchemeID} value={String(s.rdSchemeID)}>
                      {s.schemeName}
                    </option>
                  ))}
                </select>

                <select
                  value={modalStatusFilter}
                  onChange={(e) => setModalStatusFilter(e.target.value)}
                  className="text-[11px] border border-amber-300/90 rounded-md px-2 py-0.5 h-[28px] bg-white text-[#4A1410] font-medium focus:outline-none focus:border-[#B44814]"
                >
                  <option value="ALL">सर्व स्थिती</option>
                  <option value="Active">सक्रिय</option>
                  <option value="Closed">बंद</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <div className="hidden lg:block bg-emerald-50 border border-emerald-200 text-emerald-800 px-2 py-1 rounded-md text-[10.5px] font-bold font-mono">
                  जमा मुद्दल: ₹{filteredDepositedTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </div>
                <button
                  type="button"
                  onClick={handleExportExcel}
                  disabled={filteredAccounts.length === 0}
                  className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-2.5 py-1 rounded-md text-[11px] font-bold transition-all shadow-2xs flex items-center gap-1 cursor-pointer h-[28px]"
                  title="एक्सेल फाइल डाउनलोड करा"
                >
                  <FileSpreadsheet size={13} />
                  <span>एक्सेल</span>
                </button>
              </div>
            </div>

            {/* Modal Alert Message */}
            {modalMessage && (
              <div className={`mx-3 mt-2 p-2 border rounded-md flex items-center gap-2 text-xs font-bold ${
                modalIsSuccess ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'bg-rose-50 border-rose-300 text-rose-800'
              }`}>
                {modalIsSuccess ? <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" /> : <XCircle className="w-4 h-4 text-rose-600 shrink-0" />}
                <span className="flex-1">{modalMessage}</span>
                <button type="button" onClick={() => setModalMessage('')} className="font-bold text-gray-400 hover:text-gray-600 text-sm cursor-pointer">×</button>
              </div>
            )}

            {/* Bulk Delete Action Bar (Rose Theme — matches Loan/FD Opening Balance Bulk Delete) */}
            {selectedBulkIds.size > 0 && (
              <div className="mx-3 mt-2 bg-rose-50 border border-rose-300 rounded-md px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0 shadow-2xs">
                <div className="flex flex-wrap items-center gap-2 text-xs text-rose-900 font-bold">
                  <span className="bg-rose-600 text-white px-2 py-0.5 rounded-full font-mono text-[11px]">
                    {selectedBulkIds.size}
                  </span>
                  <span>
                    आरडी खाती निवडली • एकूण आरंभिक जमा मुद्दल:{' '}
                    <span className="font-mono text-rose-800">
                      ₹{selectedBulkTotalDeposited.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedBulkIds(new Set())}
                    disabled={bulkDeleting}
                    className="px-2.5 py-1 bg-white hover:bg-rose-100 text-rose-800 border border-rose-300 rounded text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    निवड रद्द करा
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkDeleteSelected}
                    disabled={obLock.isLocked || bulkDeleting}
                    className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white border border-rose-700 rounded text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs disabled:opacity-50 disabled:cursor-not-allowed"
                    title={obLock.isLocked ? 'आरंभिक शिल्लक लॉक असल्याने एकत्र डिलीट बंद आहे' : 'निवडलेली सर्व स्थलांतरित आरडी खाती एकत्र डिलीट करा'}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {bulkDeleting
                        ? 'डिलीट होत आहे...'
                        : `निवडलेली ${selectedBulkIds.size} खाती एकत्र डिलीट करा`}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* Skipped Items Summary Banner */}
            {bulkDeleteReport && bulkDeleteReport.skippedItems.length > 0 && (
              <div className="mx-3 mt-2 bg-amber-50 border border-amber-300 rounded-md px-3 py-2 text-[11px] text-amber-950 shrink-0">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-amber-900 mb-1">
                      ⚠️ {bulkDeleteReport.message} (वगळलेली खाती: {bulkDeleteReport.skippedItems.length})
                    </div>
                    <ul className="list-disc pl-4 space-y-0.5 max-h-24 overflow-y-auto slim-scrollbar">
                      {bulkDeleteReport.skippedItems.map((item) => (
                        <li key={item.rdAccountID}>
                          <span className="font-mono font-bold">{item.accountNo}</span> — {item.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBulkDeleteReport(null)}
                    className="text-amber-700 hover:text-amber-950 p-0.5 rounded cursor-pointer"
                    title="बंद करा"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Modal Table Content (Ultra-Compact Single-Line 21-Column .cbs-list-table) */}
            <div className="flex-1 overflow-auto p-2 bg-[#FFFBF7] slim-scrollbar">
              <div className="bg-white rounded-lg shadow-2xs border border-amber-200/90 overflow-x-auto slim-scrollbar">
                <table className="cbs-list-table min-w-[1900px]">
                  <thead>
                    <tr>
                      <th className="text-center w-9 border-r border-amber-200/20 sticky left-0 bg-[#5A1A14] z-20">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          disabled={selectableFilteredAccounts.length === 0 || obLock.isLocked || bulkDeleting}
                          onChange={toggleBulkSelectAllVisible}
                          className="w-3.5 h-3.5 accent-rose-500 cursor-pointer disabled:cursor-not-allowed align-middle"
                          title={
                            selectableFilteredAccounts.length === 0
                              ? 'निवडण्यासाठी सक्रिय स्थलांतरित आरडी खाती नाहीत'
                              : `या यादीतील सर्व ${selectableFilteredAccounts.length} आरडी खाती निवडा`
                          }
                        />
                      </th>
                      <th className="text-center w-24 border-r border-amber-200/20 sticky left-9 bg-[#5A1A14] z-20">कृती</th>
                      <th className="text-center w-10 border-r border-amber-200/20">अ.क्र.</th>
                      <th className="text-left border-r border-amber-200/20">CBS खाते क्र.</th>
                      <th className="text-center border-r border-amber-200/20">जुना खाते क्र.</th>
                      <th className="text-left border-r border-amber-200/20">शाखा</th>
                      <th className="text-center border-r border-amber-200/20">CIF क्र.</th>
                      <th className="text-left border-r border-amber-200/20">खातेदाराचे नाव</th>
                      <th className="text-center border-r border-amber-200/20">मोबाईल क्र.</th>
                      <th className="text-left border-r border-amber-200/20">आरडी योजना</th>
                      <th className="text-center border-r border-amber-200/20">उघडल्याचा दिनांक</th>
                      <th className="text-center border-r border-amber-200/20">कालावधी</th>
                      <th className="text-right border-r border-amber-200/20">मासिक हप्ता (₹)</th>
                      <th className="text-center border-r border-amber-200/20">आरंभिक हप्ते</th>
                      <th className="text-right border-r border-amber-200/20">आरंभिक जमा मुद्दल (₹)</th>
                      <th className="text-right border-r border-amber-200/20">सध्याची शिल्लक (₹)</th>
                      <th className="text-center border-r border-amber-200/20">व्याजदर (%)</th>
                      <th className="text-center border-r border-amber-200/20">मुदतपूर्ती दिनांक</th>
                      <th className="text-right border-r border-amber-200/20">परिपक्वता रक्कम (₹)</th>
                      <th className="text-left border-r border-amber-200/20">वारसदार</th>
                      <th className="text-center">स्थिती</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAccounts.map((acc, idx) => {
                      const rowId = getRdId(acc);
                      const isRowSelectable = isRdRowBulkSelectable(acc);
                      const isRowSelected = selectedBulkIds.has(rowId);
                      const custObj = acc.customerID ? customerMap.get(Number(acc.customerID)) : null;
                      const custName = acc.customerName || (acc.customer ? [acc.customer.firstName, acc.customer.middleName, acc.customer.lastName].filter(Boolean).join(' ') : (acc.member ? [acc.member.firstName, acc.member.middleName, acc.member.lastName].filter(Boolean).join(' ') : '-'));
                      const cif = acc.cifNo || acc.customer?.cifNo || custObj?.cifNo || (acc.customerID ? `CUST-${acc.customerID}` : (acc.member?.memberCode || '-'));
                      const mob = acc.mobileNo || acc.customer?.mobileNo || custObj?.mobileNo || '-';
                      const brName = acc.branchName || acc.branch?.branchName || (acc.branchID ? branchMap.get(Number(acc.branchID)) : '') || 'मुख्य शाखा';
                      const schName = acc.rdScheme?.schemeName || acc.schemeName || (acc.rdSchemeID ? schemeMap.get(Number(acc.rdSchemeID)) : '') || '-';
                      return (
                        <tr key={rowId || idx} className={`whitespace-nowrap ${isRowSelected ? 'bg-rose-50/70' : ''}`}>
                          <td className="text-center border-r border-amber-100 sticky left-0 bg-inherit z-10">
                            <input
                              type="checkbox"
                              checked={isRowSelected}
                              disabled={!isRowSelectable || obLock.isLocked || bulkDeleting}
                              onChange={() => toggleBulkSelectRow(rowId)}
                              className="w-3.5 h-3.5 accent-rose-600 cursor-pointer disabled:cursor-not-allowed align-middle"
                              title={
                                !isRowSelectable
                                  ? 'बंद झालेले खाते एकत्र डिलीटसाठी निवडता येत नाही'
                                  : isRowSelected
                                    ? 'निवड काढा'
                                    : 'एकत्र डिलीटसाठी निवडा'
                              }
                            />
                          </td>
                          <td className="text-center border-r border-amber-100 sticky left-9 bg-inherit z-10">
                            <div className="inline-flex items-center gap-1">
                              <button 
                                type="button" 
                                onClick={() => handleEdit(acc)} 
                                className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-300 rounded text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
                              >
                                <Edit2 className="w-2.5 h-2.5" />
                                <span>सुधारा</span>
                              </button>
                              <button 
                                type="button" 
                                onClick={() => setDeleteTarget({ id: rowId, accNo: acc.accountNo })} 
                                className="px-1.5 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 rounded text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
                              >
                                <Trash2 className="w-2.5 h-2.5" />
                                <span>बाद</span>
                              </button>
                            </div>
                          </td>
                          <td className="text-center font-mono text-[#7A5243] font-bold border-r border-amber-100">{idx + 1}</td>
                          <td className="font-mono font-bold text-[#9A3412] border-r border-amber-100">{acc.accountNo}</td>
                          <td className="text-center font-mono border-r border-amber-100">
                            {acc.legacyAccountNumber ? (
                              <span className="px-1.5 py-0.2 rounded bg-amber-50 text-[#7C2418] border border-amber-200 font-bold text-[10px]">
                                {acc.legacyAccountNumber}
                              </span>
                            ) : <span className="text-slate-400">-</span>}
                          </td>
                          <td className="text-[#5C3A2E] font-medium border-r border-amber-100">{brName}</td>
                          <td className="text-center font-mono font-bold text-[#7C2418] border-r border-amber-100">{cif}</td>
                          <td className="font-bold text-[#4A1410] border-r border-amber-100">{custName}</td>
                          <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">{mob}</td>
                          <td className="font-semibold text-[#4A1410] border-r border-amber-100">{schName}</td>
                          <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">{formatDateDisplay(acc.openingDate)}</td>
                          <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">{acc.durationMonths ? `${acc.durationMonths} महिने` : '-'}</td>
                          <td className="text-right font-mono font-bold text-[#4A1410] border-r border-amber-100">₹{Number(acc.installmentAmount || 0).toLocaleString('en-IN')}</td>
                          {(() => {
                            const obAmt = getRdOpeningAmount(acc);
                            const instAmt = Number(acc.installmentAmount || 0);
                            const bd = computePartialInstallmentBreakdown(obAmt, instAmt);
                            return (
                              <td
                                className="text-center font-mono font-bold text-[#7C2418] border-r border-amber-100"
                                title={bd ? `${bd.fullCount} पूर्ण हप्ते (₹${bd.fullAmount.toLocaleString('en-IN')}) + हप्ता #${bd.partialInstallmentNo} मध्ये ₹${bd.partialAmount.toLocaleString('en-IN')} जमा (उर्वरित ₹${bd.shortfall.toLocaleString('en-IN')})` : undefined}
                              >
                                {bd ? bd.exactRatio : (acc.openingPaidInstallments ?? acc.totalPaidInstallments ?? 0)}
                              </td>
                            );
                          })()}
                          <td className="text-right font-mono font-bold text-[#4A1410] border-r border-amber-100">₹{getRdOpeningAmount(acc).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                          <td className="text-right font-mono font-bold text-emerald-700 border-r border-amber-100">₹{Number(acc.totalDepositedAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                          <td className="text-center font-mono font-bold text-[#9A3412] border-r border-amber-100">{Number(acc.interestRate || 0).toFixed(2)}%</td>
                          <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">{formatDateDisplay(acc.maturityDate)}</td>
                          <td className="text-right font-mono font-bold text-[#7C2418] border-r border-amber-100">₹{Number(acc.maturityAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                          <td className="text-[#5C3A2E] border-r border-amber-100">{acc.nomineeName ? `${acc.nomineeName}${acc.nomineeRelation ? ` (${acc.nomineeRelation})` : ''}` : '-'}</td>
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
                        <td colSpan={21} className="px-6 py-10 text-center text-[#8C5E4F] font-bold bg-[#FFFBF7]">
                          कोणतेही स्थलांतरित आरडी खाते सापडले नाही.
                        </td>
                      </tr>
                    )}
                  </tbody>
                  {filteredAccounts.length > 0 && (
                    <tfoot className="sticky bottom-0 bg-[#FDF4EF] border-t-2 border-amber-300 font-extrabold text-[#4A1410]">
                      <tr className="whitespace-nowrap">
                        <td colSpan={12} className="px-3 py-1.5 text-right border-r border-amber-200 text-[11px]">
                          एकूण ({filteredAccounts.length} खाती):
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-[11px] border-r border-amber-200">
                          ₹{filteredInstallmentTotal.toLocaleString('en-IN')}
                        </td>
                        <td className="px-2 py-1.5 border-r border-amber-200"></td>
                        <td className="px-2 py-1.5 text-right font-mono text-[11px] text-[#4A1410] border-r border-amber-200">
                          ₹{filteredDepositedTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-[11px] text-emerald-800 border-r border-amber-200">
                          ₹{filteredCurrentTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td colSpan={2} className="px-2 py-1.5 border-r border-amber-200"></td>
                        <td className="px-2 py-1.5 text-right font-mono text-[11px] text-[#7C2418] border-r border-amber-200">
                          ₹{filteredMaturityTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td colSpan={2}></td>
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

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-[70] p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-md shadow-2xl border border-rose-200 max-w-md w-full p-4 space-y-3">
            <div className="flex items-center gap-2 text-rose-600 border-b border-rose-100 pb-2">
              <Trash2 className="w-5 h-5 shrink-0" />
              <h3 className="text-sm font-bold text-gray-900">खाते डिलीट करण्याची खात्री करा (Confirm Delete)</h3>
            </div>
            <p className="text-xs text-gray-700 leading-relaxed">
              तुम्हाला नक्की आरडी खाते क्रमांक <strong className="font-mono text-primary font-bold">{deleteTarget.accNo}</strong> डिलीट करायचे आहे का?
            </p>
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-[11px] text-rose-800 font-medium">
              ⚠️ हे खाते डिलीट केल्यास त्याच्याशी संबंधित सर्व सुरुवातीचे व्यवहार, हप्ते व वेळापत्रक कायमचे हटवले जाईल.
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => setDeleteTarget(null)}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold transition-all cursor-pointer"
              >
                रद्द करा (Cancel)
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={confirmDelete}
                className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{loading ? 'हटवत आहे...' : 'होय, डिलीट करा (Delete)'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MULTI-SCHEME & MULTI-BRANCH RD EXCEL IMPORT PREVIEW MODAL */}
      {showImportModal && excelImportPreview && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-[80] p-2 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-md shadow-2xl border border-gray-300 max-w-[97vw] xl:max-w-[1480px] w-full max-h-[92vh] flex flex-col overflow-hidden">
            <div className="bg-emerald-700 text-white px-4 py-2.5 flex justify-between items-center shrink-0">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5" />
                <h2 className="text-sm font-bold">
                  मल्टी-स्कीम आरडी आरंभिक शिल्लक एक्सेल आयात ({excelImportPreview.fileName})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => { setShowImportModal(false); setExcelImportPreview(null); }}
                className="text-white/80 hover:text-white p-1 rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-slate-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-white border border-gray-300 font-bold">
                  एकूण ओळी: {excelImportPreview.rows.length}
                </span>
                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold">
                  ✓ वैध: {excelImportPreview.rows.filter(r => r.isValid).length}
                </span>
                {excelImportPreview.rows.some(r => !r.isValid) && (
                  <span className="px-2 py-0.5 rounded bg-red-100 text-red-900 border border-red-300 font-bold">
                    ✕ अवैध: {excelImportPreview.rows.filter(r => !r.isValid).length}
                  </span>
                )}
              </div>

              {excelImportPreview.schemeSummary.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {excelImportPreview.schemeSummary.map(ss => (
                    <span key={`rd-imp-ss-${ss.schemeId}`} className="px-2 py-0.5 rounded bg-orange-50 text-[#5A1A14] border border-amber-200 font-bold">
                      {ss.schemeName}: {ss.count} खाती (मुद्दल: ₹{ss.totalDeposited.toLocaleString('en-IN')}
                      {ss.totalAccruedInt > 0 ? ` | साचलेले व्याज: ₹${ss.totalAccruedInt.toLocaleString('en-IN')}` : ''})
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-auto p-2 bg-slate-100">
              <table className="w-full text-left border-collapse text-[11px] bg-white border border-gray-200 leading-tight">
                <thead className="bg-[#5A1A14] sticky top-0 text-amber-50 font-bold border-b border-amber-400/30">
                  <tr>
                    <th className="p-1.5 border-r border-amber-400/25 text-center whitespace-nowrap">ओळ</th>
                    <th className="p-1.5 border-r border-amber-400/25 whitespace-nowrap">शाखा</th>
                    <th className="p-1.5 border-r border-amber-400/25 whitespace-nowrap">खातेदार (CIF)</th>
                    <th className="p-1.5 border-r border-amber-400/25 whitespace-nowrap">आरडी योजना</th>
                    <th className="p-1.5 border-r border-amber-400/25 whitespace-nowrap">जुना क्र.</th>
                    <th className="p-1.5 border-r border-amber-400/25 text-right whitespace-nowrap">हप्ता (₹)</th>
                    <th className="p-1.5 border-r border-amber-400/25 text-center whitespace-nowrap">भरलेले हप्ते</th>
                    <th className="p-1.5 border-r border-amber-400/25 text-right whitespace-nowrap">जमा मुद्दल (₹)</th>
                    <th className="p-1.5 border-r border-amber-400/25 text-right whitespace-nowrap">साचलेले व्याज (₹)</th>
                    <th className="p-1.5 whitespace-nowrap">स्थिती / त्रुटी</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100">
                  {excelImportPreview.rows.map((r) => (
                    <tr key={`rd-imp-row-${r.rowNumber}`} className={r.isValid ? 'hover:bg-emerald-50/40' : 'bg-red-50'}>
                      <td className="p-1.5 border-r border-gray-200 text-center font-mono align-middle">{r.rowNumber}</td>
                      <td className="p-1.5 border-r border-gray-200 align-middle whitespace-nowrap">{r.branchName}</td>
                      <td className="p-1.5 border-r border-gray-200 align-middle">
                        <div className="font-bold text-gray-900">{r.customerName}</div>
                        <div className="text-[10px] font-mono text-gray-500">{r.customerCif}</div>
                      </td>
                      <td className="p-1.5 border-r border-gray-200 align-middle">
                        <div className="font-bold text-[#7C2418]">{r.schemeName}</div>
                        <span className={`inline-block text-[9px] px-1 rounded border font-bold ${
                          r.postingMethod === 'CapitalizeToPrincipal'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-amber-50 text-amber-900 border-amber-300'
                        }`}>
                          {r.postingMethod === 'CapitalizeToPrincipal' ? 'मुद्दलात जमा' : 'देणे व्याज तरतूद'}
                        </span>
                      </td>
                      <td className="p-1.5 border-r border-gray-200 font-mono align-middle">{r.legacyAccountNumber || '-'}</td>
                      <td className="p-1.5 border-r border-gray-200 text-right font-mono align-middle">₹{r.installmentAmount.toLocaleString('en-IN')}</td>
                      <td className="p-1.5 border-r border-gray-200 text-center font-mono align-middle">
                        {(() => {
                          const bd = computePartialInstallmentBreakdown(r.totalDepositedAmount, r.installmentAmount);
                          return bd ? `${bd.exactRatio}/${r.durationMonths}` : `${r.totalPaidInstallments}/${r.durationMonths}`;
                        })()}
                      </td>
                      <td className="p-1.5 border-r border-gray-200 text-right font-mono font-bold text-emerald-700 align-middle">
                        ₹{r.totalDepositedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="p-1.5 border-r border-gray-200 text-right font-mono font-bold text-amber-800 align-middle">
                        {r.legacyAccruedInt > 0 ? `₹${r.legacyAccruedInt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : '-'}
                      </td>
                      <td className="p-1.5 align-middle">
                        {r.isValid ? (
                          <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 rounded font-bold">✓ वैध</span>
                        ) : (
                          <span className="text-red-700 font-bold">❌ {r.error}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="p-3 bg-white border-t border-gray-200 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => { setShowImportModal(false); setExcelImportPreview(null); }}
                className="px-4 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded text-xs font-bold cursor-pointer"
              >
                रद्द करा
              </button>
              <button
                type="button"
                onClick={handleConfirmExcelImport}
                disabled={importingExcel || excelImportPreview.rows.some(r => !r.isValid) || excelImportPreview.rows.length === 0}
                className="px-5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {importingExcel ? 'आयात सुरू आहे...' : `सर्व ${excelImportPreview.rows.filter(r => r.isValid).length} खाती आयात करा`}
              </button>
            </div>
          </div>
        </div>
      )}

      <OpeningBalanceSaveSuccessModal
        data={saveSuccessModal}
        onClose={closeSaveSuccessModal}
      />

    </div>
  );
}
