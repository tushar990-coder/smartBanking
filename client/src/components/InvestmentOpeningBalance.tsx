import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import SearchableSelect, { SearchableSelectHandle } from './SearchableSelect';
import {
  Briefcase,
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
  Coins,
  Percent,
  Calendar,
  Building,
  BookOpen,
  Landmark,
  TrendingUp,
  Clock,
  Upload,
  Download,
  Building2
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { getCachedMasterArray, safeArray, filterSchemesForBranch } from '../utils/apiCache';
import { useAuth, useBusinessDate } from '../context/AuthContext';
import { getLockedBranchId, isHeadOfficeUser, resolveWriteBranchId } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';
import { useOpeningBalanceLock } from '../hooks/useOpeningBalanceLock';
import OpeningBalanceLockBanner from './OpeningBalanceLockBanner';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';

interface Institution {
  institutionID: number;
  institutionName: string;
  institutionType: string;
}

interface Scheme {
  schemeID: number;
  investmentInstitutionID: number;
  schemeName: string;
  schemeCode: string;
  investmentType: string;
  interestRate: number;
  durationMonths: number;
  durationDays?: number | null;
  durationType?: string;
  interestCalculationMethod: string;
  prematureWithdrawalRate: number;
  investmentAssetLedgerID?: number | null;
  interestReceivableLedgerID?: number | null;
  investmentAssetLedger?: { ledgerID: number; ledgerName: string } | null;
  interestReceivableLedger?: { ledgerID: number; ledgerName: string } | null;
}

const isValidIsoDate = (dateStr: string): boolean => {
  if (!dateStr || typeof dateStr !== 'string') return false;
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (year < 1950 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
};

const InvestmentOpeningBalance: React.FC = () => {
  const obLock = useOpeningBalanceLock();
  const { user, globalBranchId } = useAuth();
  const businessDateStr = useBusinessDate();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const initialBranchId = resolveWriteBranchId(user, globalBranchId);

  const [institutions, setInstitutions] = useState<Institution[]>(() => getCachedMasterArray<Institution>('/api/InvestmentInstitutions'));
  const [schemes, setSchemes] = useState<Scheme[]>(() => getCachedMasterArray<Scheme>('/api/InvestmentSchemes'));
  const [filteredSchemes, setFilteredSchemes] = useState<Scheme[]>(() => getCachedMasterArray<Scheme>('/api/InvestmentSchemes'));
  const [branches, setBranches] = useState<any[]>(() => getCachedMasterArray<any>('/api/Branches'));
  const [migratedAccounts, setMigratedAccounts] = useState<any[]>([]);
  const [showMigratedModal, setShowMigratedModal] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState<'All' | 'Deposit' | 'Share'>('All');
  const [modalBranchFilter, setModalBranchFilter] = useState<string>(() => (isHOUser ? 'ALL' : String(initialBranchId)));
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncingGL, setSyncingGL] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [editingAccountId, setEditingAccountId] = useState<number | null>(null);
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);

  const importFileInputRef = useRef<HTMLInputElement>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importingExcel, setImportingExcel] = useState(false);
  const [rawExcelImportData, setRawExcelImportData] = useState<{ fileName: string; rawRows: any[] } | null>(null);
  const [excelImportPreview, setExcelImportPreview] = useState<{
    fileName: string;
    defaultBranchID: number;
    rows: Array<{
      rowNumber: number;
      branchCodeOrName: string;
      branchID?: number;
      branchName: string;
      institutionCodeOrName: string;
      institutionName: string;
      schemeCodeOrName: string;
      schemeID?: number;
      schemeName: string;
      investmentType: string;
      oldInvestmentNo: string;
      depositReceiptNo: string;
      investmentDate: string;
      maturityDate: string;
      principalAmount: number;
      accruedInterestTillMigration: number;
      bookValue: number;
      interestRate?: number | null;
      expectedMaturityAmount?: number | null;
      fundPurpose: string;
      remarks: string;
      isValid: boolean;
      error?: string;
    }>;
    branchSummary: Array<{ branchId: number; branchName: string; count: number; totalPrincipal: number; totalAccrued: number }>;
    schemeSummary: Array<{ schemeId: number; schemeName: string; count: number; totalPrincipal: number; totalAccrued: number }>;
  } | null>(null);

  const formContainerRef = useRef<HTMLDivElement>(null);
  const institutionSelectRef = useRef<SearchableSelectHandle>(null);
  const principalAmountInputRef = useRef<HTMLInputElement>(null);

  const API_URL = '/api';

  const [formData, setFormData] = useState({
    branchID: initialBranchId,
    investmentInstitutionID: 0,
    schemeID: 0,
    oldInvestmentNo: '', // जुना गुंतवणूक खाते क्रमांक (Compulsory in OB)
    depositReceiptNo: '',
    investmentDate: businessDateStr,
    principalAmount: 0,
    numberOfShares: 10,
    faceValuePerShare: 100,
    accruedInterestTillMigration: 0,
    nomineeName: '',
    nomineeRelation: '',
    remarks: '३१/३ स्थलांतर गुंतवणूक',
    fundPurpose: 'GENERAL',
  });

  const [auto14DigitAccountNo, setAuto14DigitAccountNo] = useState('');

  const [calcData, setCalcData] = useState({
    interestRate: 0,
    durationType: 'Months',
    durationMonths: 0,
    durationDays: 0,
    durationDisplay: '',
    interestCalculationMethod: '',
    maturityDate: '',
    expectedMaturityAmount: 0,
  });

  useEffect(() => {
    fetchInstitutions();
    fetchSchemes();
    fetchBranches();
    fetchMigratedAccounts();
    fetchNextAccountNo(formData.branchID, formData.schemeID);
  }, []);

  useEffect(() => {
    if (!editingAccountId) {
      const nextBranch = resolveWriteBranchId(user, globalBranchId);
      setFormData(prev => (Number(prev.branchID) === Number(nextBranch) ? prev : { ...prev, branchID: nextBranch }));
      fetchNextAccountNo(nextBranch, formData.schemeID);
      if (!isHOUser) {
        setModalBranchFilter(String(nextBranch));
      }
    }
  }, [user?.branchID, globalBranchId]);

  const fetchNextAccountNo = async (bId?: number, sId?: number) => {
    try {
      const targetBranch = bId || formData.branchID || initialBranchId || 1;
      const targetScheme = sId !== undefined ? sId : formData.schemeID;
      const res = await axios.get(`${API_URL}/InvestmentAccounts/next-account-no?branchId=${targetBranch}&schemeId=${targetScheme || 0}`);
      if (res.data && res.data.nextAccountNo) {
        setAuto14DigitAccountNo(res.data.nextAccountNo);
      }
    } catch {}
  };

  const fetchBranches = async () => {
    try {
      const res = await axios.get(`${API_URL}/Branches`);
      setBranches(safeArray(res.data));
    } catch {}
  };

  const fetchInstitutions = async () => {
    try {
      const res = await axios.get(`${API_URL}/InvestmentInstitutions`);
      const list = safeArray(res.data).map((i: any) => ({
        ...i,
        institutionID: Number(i.institutionID || i.institutionId || i.InvestmentInstitutionID || i.investmentInstitutionID || 0)
      }));
      setInstitutions(list);
    } catch {}
  };

  const fetchSchemes = async () => {
    try {
      const res = await axios.get(`${API_URL}/InvestmentSchemes`, { params: isHOUser ? { includeAll: true } : { branchId: lockedBranchId || resolveWriteBranchId(user) } });
      const list = filterSchemesForBranch(safeArray(res.data), formData.branchID || lockedBranchId || user?.branchID).map((s: any) => ({
        ...s,
        schemeID: Number(s.schemeID || s.schemeId || s.SchemeID || 0),
        investmentInstitutionID: Number(s.investmentInstitutionID || s.investmentInstitutionId || s.InvestmentInstitutionID || 0),
        investmentType: s.investmentType || s.InvestmentType || 'Deposit',
        interestRate: Number(s.interestRate || s.InterestRate || 0),
        durationType: s.durationType || s.DurationType || 'Months',
        durationMonths: Number(s.durationMonths || s.DurationMonths || 0),
        durationDays: s.durationDays != null ? Number(s.durationDays) : (s.DurationDays != null ? Number(s.DurationDays) : null),
        interestCalculationMethod: s.interestCalculationMethod || s.InterestCalculationMethod || 'Simple',
        prematureWithdrawalRate: Number(s.prematureWithdrawalRate || s.PrematureWithdrawalRate || 0),
        investmentAssetLedgerID: s.investmentAssetLedgerID || s.InvestmentAssetLedgerID || null,
        interestReceivableLedgerID: s.interestReceivableLedgerID || s.InterestReceivableLedgerID || null,
        investmentAssetLedger: s.investmentAssetLedger || s.InvestmentAssetLedger || null,
        interestReceivableLedger: s.interestReceivableLedger || s.InterestReceivableLedger || null
      }));
      setSchemes(list);
    } catch {}
  };

  const fetchMigratedAccounts = async () => {
    try {
      const res = await axios.get(`${API_URL}/InvestmentAccounts`);
      setMigratedAccounts(safeArray(res.data).filter((a: any) => a.isLegacyAccount));
    } catch (err) {
      console.error('Failed to fetch migrated investment accounts', err);
    }
  };

  const handleSyncToGL = async () => {
    if (obLock.isLocked) {
      setError('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. सिंक करता येणार नाही.');
      return;
    }
    setSyncingGL(true);
    setError('');
    setSuccess('');
    try {
      const targetBranch = formData.branchID || initialBranchId || 1;
      const res = await axios.post(`${API_URL}/InvestmentAccounts/sync-opening-balances?branchId=${targetBranch}`);
      setSuccess(res.data?.message || 'गुंतवणूक सुरुवातीची शिल्लक तेरीज, ताळेबंद व GL खात्यांशी यशस्वीरीत्या सिंक करण्यात आली.');
      await fetchMigratedAccounts();
    } catch (err: any) {
      setError(typeof err.response?.data?.message === 'string' ? err.response.data.message : 'GL सिंक करताना त्रुटी आली.');
    } finally {
      setSyncingGL(false);
    }
  };

  useEffect(() => {
    const selectedInstId = Number(formData.investmentInstitutionID || 0);
    const safeSchemes = safeArray(schemes);
    if (selectedInstId > 0) {
      setFilteredSchemes(safeSchemes.filter((s: any) => Number(s.investmentInstitutionID || 0) === selectedInstId));
    } else {
      setFilteredSchemes(safeSchemes);
    }
  }, [formData.investmentInstitutionID, schemes]);

  const selectedScheme = safeArray(schemes).find(s => s.schemeID === Number(formData.schemeID));
  const isShareMode = selectedScheme ? selectedScheme.investmentType === 'Share' : false;

  useEffect(() => {
    if (!selectedScheme) {
      setCalcData({
        interestRate: 0,
        durationType: 'Months',
        durationMonths: 0,
        durationDays: 0,
        durationDisplay: '',
        interestCalculationMethod: '',
        maturityDate: '',
        expectedMaturityAmount: 0
      });
      return;
    }

    if (isShareMode) {
      const fv = selectedScheme.interestRate > 0 ? selectedScheme.interestRate : (formData.faceValuePerShare || 100);
      const totalShareAmt = (formData.numberOfShares || 0) * fv;
      setFormData(prev => ({
        ...prev,
        faceValuePerShare: fv,
        principalAmount: totalShareAmt
      }));
      setCalcData({
        interestRate: fv,
        durationType: 'Months',
        durationMonths: 0,
        durationDays: 0,
        durationDisplay: 'कायमस्वरूपी (Permanent)',
        interestCalculationMethod: 'Dividend',
        maturityDate: isValidIsoDate(formData.investmentDate) ? formData.investmentDate : '',
        expectedMaturityAmount: totalShareAmt
      });
    } else {
      const pAmt = parseFloat(formData.principalAmount.toString()) || 0;
      const rate = selectedScheme.interestRate || 0;
      const isDays = (selectedScheme.durationType || 'Months').toLowerCase() === 'days';
      const days = Number(selectedScheme.durationDays) || (selectedScheme.durationMonths * 30) || 91;
      const months = selectedScheme.durationMonths || 12;
      const method = selectedScheme.interestCalculationMethod || 'Simple';

      let matDateStr = '';
      if (isValidIsoDate(formData.investmentDate)) {
        const investDate = new Date(formData.investmentDate);
        if (!isNaN(investDate.getTime())) {
          const matDate = new Date(investDate);
          if (isDays) {
            matDate.setDate(matDate.getDate() + days);
          } else {
            matDate.setMonth(matDate.getMonth() + months);
          }
          matDateStr = matDate.toISOString().split('T')[0];
        }
      }

      let maturityAmt = pAmt;
      if (pAmt > 0 && rate > 0) {
        if (method === 'Simple') {
          if (isDays) {
            // Banking Day-based interest: (P * R * Days) / (365 * 100)
            const interest = (pAmt * rate * days) / (365 * 100);
            maturityAmt = pAmt + interest;
          } else {
            // Month-based interest: (P * R * Months) / (12 * 100)
            const interest = (pAmt * rate * months) / (12 * 100);
            maturityAmt = pAmt + interest;
          }
        } else if (method === 'Monthly') {
          maturityAmt = pAmt;
        } else {
          const r = rate / 100;
          const t = isDays ? (days / 365) : (months / 12);
          maturityAmt = pAmt * Math.pow(1 + r / 4, 4 * t);
        }
      }

      setCalcData({
        interestRate: rate,
        durationType: isDays ? 'Days' : 'Months',
        durationMonths: months,
        durationDays: days,
        durationDisplay: isDays ? `${days} दिवस` : `${months} महिने`,
        interestCalculationMethod: method,
        maturityDate: matDateStr,
        expectedMaturityAmount: Math.round(maturityAmt)
      });
    }
  }, [formData.schemeID, formData.principalAmount, formData.numberOfShares, formData.investmentDate, selectedScheme, isShareMode]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement> | any) => {
    const { name, value, type } = e.target;
    let val: any = type === 'number' ? (value === '' ? '' : parseFloat(value)) : value;
    if (name && (name === 'branchID' || name === 'investmentInstitutionID' || name === 'schemeID')) {
      val = parseInt(String(value), 10) || 0;
    }
    if (name === 'schemeID') {
      const picked = schemes.find((sc: any) => Number(sc.schemeID) === Number(val));
      setFormData(prev => ({
        ...prev,
        schemeID: val,
        fundPurpose: picked?.fundPurpose || prev.fundPurpose || 'GENERAL'
      }));
    } else {
      setFormData(prev => ({ ...prev, [name]: val }));
    }

    if (name === 'branchID' || name === 'schemeID') {
      const b = name === 'branchID' ? parseInt(String(value), 10) || 1 : formData.branchID;
      const s = name === 'schemeID' ? parseInt(String(value), 10) || 0 : formData.schemeID;
      fetchNextAccountNo(b, s);
    }
  };

  const handleShareQtyChange = (qty: number) => {
    const fv = formData.faceValuePerShare || 100;
    const total = qty * fv;
    setFormData(prev => ({
      ...prev,
      numberOfShares: qty,
      principalAmount: total
    }));
  };

  const handleEdit = (acc: any) => {
    const accId = acc.investmentAccountID || acc.investmentAccountId;
    const isShare = acc.investmentType === 'Share' || acc.durationMonths === 0;
    setEditingAccountId(accId);
    setAuto14DigitAccountNo(acc.investmentNo || '');
    setFormData({
      branchID: acc.branchID || 1,
      investmentInstitutionID: acc.investmentInstitutionID || 0,
      schemeID: acc.schemeID || 0,
      oldInvestmentNo: acc.oldInvestmentNo || '',
      depositReceiptNo: acc.depositReceiptNo || '',
      investmentDate: acc.investmentDate ? acc.investmentDate.split('T')[0] : businessDateStr,
      principalAmount: acc.principalAmount || 0,
      numberOfShares: isShare ? Math.round((acc.principalAmount || 0) / (acc.interestRate || 100)) : 10,
      faceValuePerShare: isShare ? (acc.interestRate || 100) : 100,
      accruedInterestTillMigration: acc.accruedInterestTillMigration || 0,
      nomineeName: acc.nomineeName || '',
      nomineeRelation: acc.nomineeRelation || '',
      remarks: acc.remarks || '३१/३ स्थलांतर गुंतवणूक',
      fundPurpose: acc.fundPurpose || 'GENERAL',
    });
    setShowMigratedModal(false);

    if (formContainerRef.current) {
      formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    setTimeout(() => {
      principalAmountInputRef.current?.focus();
      principalAmountInputRef.current?.select();
    }, 120);
  };

  const handleDelete = async (id: number, invNo: string) => {
    if (obLock.isLocked) {
      setError('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. डिलीट करता येणार नाही.');
      return;
    }
    if (!window.confirm(`तुम्हाला खरोखर गुंतवणूक खाते '${invNo}' डिलीट करायचे आहे का?`)) {
      return;
    }
    try {
      await axios.delete(`${API_URL}/InvestmentAccounts/${id}`);
      setSuccess(`गुंतवणूक खाते '${invNo}' यशस्वीरीत्या डिलीट केले.`);
      if (showMigratedModal) fetchMigratedAccounts();
      if (editingAccountId === id) {
        resetForm();
      }
    } catch (err: any) {
      setError(typeof err.response?.data === 'string' ? err.response.data : 'गुंतवणूक खाते डिलीट करताना त्रुटी आली.');
    }
  };

  const resetForm = () => {
    setEditingAccountId(null);
    setFormData({
      branchID: initialBranchId,
      investmentInstitutionID: 0,
      schemeID: 0,
      oldInvestmentNo: '',
      depositReceiptNo: '',
      investmentDate: businessDateStr,
      principalAmount: 0,
      numberOfShares: 10,
      faceValuePerShare: 100,
      accruedInterestTillMigration: 0,
      nomineeName: '',
      nomineeRelation: '',
      remarks: '३१/३ स्थलांतर गुंतवणूक',
      fundPurpose: 'GENERAL',
    });
    fetchNextAccountNo(initialBranchId, 0);
    setCalcData({
      interestRate: 0,
      durationMonths: 0,
      interestCalculationMethod: '',
      maturityDate: '',
      expectedMaturityAmount: 0
    });
    setError('');
    setSuccess('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (obLock.isLocked) {
      setError('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. बदल करता येणार नाही.');
      return;
    }
    setError('');
    setSuccess('');

    if (!formData.investmentInstitutionID) {
      setError('कृपया गुंतवणूक संस्था किंवा बँक निवडा.');
      return;
    }
    if (!formData.schemeID) {
      setError('कृपया गुंतवणूक योजना निवडा.');
      return;
    }
    if (!formData.investmentDate || !isValidIsoDate(formData.investmentDate)) {
      setError('कृपया वैध मूळ गुंतवणूक / पावती तारीख निवडा (वर्ष ४ अंकी असणे आवश्यक आहे, उदा. 31/03/2026).');
      return;
    }
    if (!isShareMode && (!calcData.maturityDate || !isValidIsoDate(calcData.maturityDate))) {
      setError('मुदतपूर्ती तारीख अवैध आहे. कृपया गुंतवणूक तारीख व योजना निवडून पुन्हा तपासा.');
      return;
    }
    if (!formData.oldInvestmentNo?.trim()) {
      setError('कृपया जुना गुंतवणूक खाते क्रमांक (Old Investment No) प्रविष्ट करा.');
      return;
    }
    if (formData.principalAmount <= 0) {
      setError('कृपया मुद्दल / शेअर्स रक्कम प्रविष्ट करा.');
      return;
    }

    const payload = {
      branchID: formData.branchID || 1,
      financialYearID: 1,
      investmentInstitutionID: Number(formData.investmentInstitutionID),
      schemeID: Number(formData.schemeID),
      investmentNo: editingAccountId ? auto14DigitAccountNo : '',
      oldInvestmentNo: formData.oldInvestmentNo.trim(),
      depositReceiptNo: formData.depositReceiptNo?.trim() || (isShareMode ? 'SHARE-OB' : 'FDR-OB'),
      investmentDate: formData.investmentDate,
      principalAmount: parseFloat(formData.principalAmount.toString()) || 0,
      interestRate: calcData.interestRate,
      maturityDate: isShareMode ? formData.investmentDate : calcData.maturityDate,
      expectedMaturityAmount: Math.round(calcData.expectedMaturityAmount || formData.principalAmount),
      accruedInterestTillMigration: isShareMode ? 0 : (parseFloat(formData.accruedInterestTillMigration.toString()) || 0),
      bookValue: (parseFloat(formData.principalAmount.toString()) || 0) + (isShareMode ? 0 : (parseFloat(formData.accruedInterestTillMigration.toString()) || 0)),
      isLegacyAccount: true,
      nomineeName: formData.nomineeName?.trim() || null,
      nomineeRelation: formData.nomineeRelation?.trim() || null,
      remarks: formData.remarks?.trim() || '३१/३ स्थलांतर गुंतवणूक',
      fundPurpose: formData.fundPurpose || 'GENERAL',
      status: 'Active'
    };

    setSaving(true);
    try {
      const wasEdit = Boolean(editingAccountId);
      const instObj = safeArray(institutions).find((i: any) => Number(i.institutionID) === Number(formData.investmentInstitutionID));
      const schObj = safeArray(schemes).find((s: any) => Number(s.schemeID) === Number(formData.schemeID));
      let savedInvestmentNo = wasEdit ? auto14DigitAccountNo : '';
      const savedOldNo = formData.oldInvestmentNo.trim();

      if (editingAccountId) {
        await axios.put(`${API_URL}/InvestmentAccounts/${editingAccountId}`, {
          ...payload,
          investmentAccountID: editingAccountId
        });
      } else {
        const response = await axios.post(`${API_URL}/InvestmentAccounts`, payload);
        savedInvestmentNo = response.data?.investmentNo || savedInvestmentNo;
      }

      setSuccess('');
      setSaveSuccessModal({
        title: wasEdit
          ? 'गुंतवणूक खाते माहिती अद्ययावत झाली!'
          : 'गुंतवणूक नोंद यशस्वीरित्या जतन झाली!',
        details: [
          { label: 'संस्था', value: instObj?.institutionName || '' },
          { label: 'योजना', value: schObj?.schemeName || '' },
        ],
        badges: [
          ...(savedInvestmentNo
            ? [{ label: 'खाते क्र.', value: String(savedInvestmentNo), tone: 'emerald' as const }]
            : []),
          ...(savedOldNo
            ? [{ label: 'जुना क्र.', value: savedOldNo, tone: 'amber' as const }]
            : []),
        ],
        amountLabel: 'गुंतवणूक मुद्दल',
        amountValue: `₹${Number(payload.principalAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
        secondaryAmountLabel: payload.accruedInterestTillMigration > 0 ? 'साचलेले व्याज' : undefined,
        secondaryAmountValue:
          payload.accruedInterestTillMigration > 0
            ? `₹${Number(payload.accruedInterestTillMigration || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
            : undefined,
      });

      resetForm();
      if (showMigratedModal) {
        fetchMigratedAccounts();
      }
    } catch (err: any) {
      let errorMsg = 'गुंतवणूक खाते जतन करताना त्रुटी आली.';
      if (typeof err.response?.data === 'string' && err.response.data.trim()) {
        errorMsg = err.response.data;
      } else if (err.response?.data?.errors) {
        const validationErrors = Object.entries(err.response.data.errors)
          .map(([k, v]: [string, any]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
        if (validationErrors.length > 0) {
          errorMsg = validationErrors.join(' | ');
        }
      } else if (err.response?.data?.title) {
        errorMsg = err.response.data.title;
      } else if (err.message) {
        errorMsg = err.message;
      }
      setError(errorMsg);
    } finally {
      setSaving(false);
    }
  };

  const getBranchLabel = (branchId?: number | string | null): string => {
    const numId = Number(branchId || 0);
    const matched = safeArray(branches).find((b: any) => Number(b.branchID) === numId);
    if (matched) {
      return matched.branchCode ? `${matched.branchCode} - ${matched.branchName}` : matched.branchName;
    }
    if (user?.branchID && Number(user.branchID) === numId && user.branchName) return user.branchName;
    return numId > 0 ? `शाखा #${numId}` : '-';
  };

  const getBranchDisplayName = (acc: any): string => {
    if (acc?.branchName) return acc.branchName;
    if (acc?.branch?.branchName) return acc.branch.branchName;
    const matched = safeArray(branches).find((b: any) => Number(b.branchID) === Number(acc?.branchID || 0));
    if (matched?.branchName) return matched.branchName;
    return acc?.branchID ? `शाखा #${acc.branchID}` : '-';
  };

  const parseExcelDateToIso = (val: any): string => {
    if (val === undefined || val === null || val === '') return '';
    if (val instanceof Date && !isNaN(val.getTime())) {
      const y = val.getFullYear();
      const m = String(val.getMonth() + 1).padStart(2, '0');
      const d = String(val.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    if (typeof val === 'number' && val > 1000 && val < 100000) {
      const utcDays = Math.floor(val - 25569);
      const dt = new Date(utcDays * 86400 * 1000);
      if (!isNaN(dt.getTime())) return dt.toISOString().split('T')[0];
    }
    const str = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.substring(0, 10);
    const dmy = str.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})/);
    if (dmy) {
      const d = String(parseInt(dmy[1], 10)).padStart(2, '0');
      const m = String(parseInt(dmy[2], 10)).padStart(2, '0');
      let y = parseInt(dmy[3], 10);
      if (y < 100) y += 2000;
      return `${y}-${m}-${d}`;
    }
    return '';
  };

  const handleDownloadImportTemplate = () => {
    const activeBranches = safeArray(branches).filter((b: any) => b.isActive !== false);
    const instList = safeArray(institutions);
    const schemeList = safeArray(schemes);
    const depScheme = schemeList.find((s: any) => (s.investmentType || 'Deposit') !== 'Share') || schemeList[0];
    const shareScheme = schemeList.find((s: any) => s.investmentType === 'Share');
    const depInst = depScheme ? instList.find((i: any) => Number(i.institutionID) === Number(depScheme.investmentInstitutionID)) : instList[0];
    const shareInst = shareScheme ? instList.find((i: any) => Number(i.institutionID) === Number(shareScheme.investmentInstitutionID)) : instList[0];
    const currentBranchLabel = getBranchLabel(formData.branchID || initialBranchId);

    const sampleRows: any[] = [
      {
        'शाखा (Branch Name / Code)': currentBranchLabel,
        'गुंतवणूक संस्था / बँक (Institution)': depInst ? depInst.institutionName : 'जिल्हा मध्यवर्ती सहकारी बँक',
        'गुंतवणूक योजना (Scheme - अनिवार्य)': depScheme ? (depScheme.schemeCode ? `${depScheme.schemeCode} - ${depScheme.schemeName}` : depScheme.schemeName) : 'मुदत ठेव गुंतवणूक',
        'जुना गुंतवणूक क्र. (Old Inv No - अनिवार्य)': 'INV-101',
        'पावती / दाखला क्र. (Receipt / Cert No)': 'FDR/101',
        'गुंतवणूक तारीख (DD/MM/YYYY)': '01/04/2025',
        'मुद्दल / शेअर्स रक्कम (Principal ₹)': 500000,
        '३१/३ संचित व्याज (Accrued Interest ₹)': 25000,
        'व्याजदर % (ऐच्छिक)': depScheme?.interestRate || 7.5,
        'मुदतपूर्ती तारीख (ऐच्छिक DD/MM/YYYY)': '01/04/2026',
        'अपेक्षित मुदतपूर्ती रक्कम (ऐच्छिक ₹)': '',
        'निधी उद्देश (GENERAL/RESERVE_FUND/BUILDING_FUND/OTHER_FUND)': 'GENERAL',
        'शेरा (Remarks)': '३१/३ स्थलांतर गुंतवणूक'
      }
    ];

    if (shareScheme) {
      sampleRows.push({
        'शाखा (Branch Name / Code)': currentBranchLabel,
        'गुंतवणूक संस्था / बँक (Institution)': shareInst ? shareInst.institutionName : 'जिल्हा मध्यवर्ती सहकारी बँक',
        'गुंतवणूक योजना (Scheme - अनिवार्य)': shareScheme.schemeCode ? `${shareScheme.schemeCode} - ${shareScheme.schemeName}` : shareScheme.schemeName,
        'जुना गुंतवणूक क्र. (Old Inv No - अनिवार्य)': 'SHR-101',
        'पावती / दाखला क्र. (Receipt / Cert No)': 'CERT/101',
        'गुंतवणूक तारीख (DD/MM/YYYY)': '01/04/2020',
        'मुद्दल / शेअर्स रक्कम (Principal ₹)': 100000,
        '३१/३ संचित व्याज (Accrued Interest ₹)': 0,
        'व्याजदर % (ऐच्छिक)': '',
        'मुदतपूर्ती तारीख (ऐच्छिक DD/MM/YYYY)': '',
        'अपेक्षित मुदतपूर्ती रक्कम (ऐच्छिक ₹)': '',
        'निधी उद्देश (GENERAL/RESERVE_FUND/BUILDING_FUND/OTHER_FUND)': 'GENERAL',
        'शेरा (Remarks)': '३१/३ शेअर्स स्थलांतर'
      });
    }

    const branchRefRows = activeBranches.map((b: any) => ({
      'शाखा क्र. (BranchID)': b.branchID,
      'शाखा कोड (Branch Code)': b.branchCode || '-',
      'शाखा नाव (Branch Name)': b.branchName,
      'एक्सेलमध्ये लिहिण्याचे नाव': b.branchCode ? `${b.branchCode} - ${b.branchName}` : b.branchName
    }));

    const schemeRefRows = schemeList.map((s: any) => {
      const inst = instList.find((i: any) => Number(i.institutionID) === Number(s.investmentInstitutionID));
      return {
        'संस्था / बँक': inst?.institutionName || '-',
        'SchemeID': s.schemeID,
        'कोड (Code)': s.schemeCode || '-',
        'योजना नाव (Name)': s.schemeName,
        'प्रकार': s.investmentType === 'Share' ? 'Share (शेअर्स)' : 'Deposit (मुदत ठेव)',
        'व्याजदर %': s.interestRate || 0,
        'कालावधी': s.investmentType === 'Share' ? 'कायमस्वरूपी' : (s.durationType === 'Days' ? `${s.durationDays || 0} दिवस` : `${s.durationMonths || 0} महिने`),
        'Asset GL': s.investmentAssetLedger?.ledgerName || 'मॅप नाही!',
        'Accrued Interest GL': s.interestReceivableLedger?.ledgerName || '-',
        'एक्सेलमध्ये लिहिण्याचे नाव': s.schemeCode ? `${s.schemeCode} - ${s.schemeName}` : s.schemeName
      };
    });

    const instructionsRows = [
      { 'क्र.': 1, 'सूचना (Instructions)': 'शीट १ (Investment_Opening_Import) मधील नमुना ओळी काढून प्रत्यक्ष गुंतवणूक डेटा भरा.' },
      { 'क्र.': 2, 'सूचना (Instructions)': "पहिले कॉलम 'शाखा (Branch Name / Code)' साठी Branches_Ref शीटमधील नाव/कोड वापरा. HO युजर एकाच एक्सेलमधून अनेक शाखांचा डेटा अपलोड करू शकतो; शाखा युजर फक्त आपल्याच शाखेचा डेटा अपलोड करू शकतो." },
      { 'क्र.': 3, 'सूचना (Instructions)': 'जुना गुंतवणूक क्र. (Old Inv No) आणि गुंतवणूक योजना अनिवार्य आहेत. प्रति शाखा + योजना डुप्लिकेट क्रमांक स्वीकारला जाणार नाही.' },
      { 'क्र.': 4, 'सूचना (Instructions)': 'Share प्रकारच्या योजनांसाठी संचित व्याज 0 राहते व मुदतपूर्ती तारीख गुंतवणूक तारीख म्हणून जतन होते.' },
      { 'क्र.': 5, 'सूचना (Instructions)': 'Deposit प्रकारच्या योजनांमध्ये ३१/३ संचित व्याज > 0 असल्यास योजनेला Interest Receivable GL मॅप असणे आवश्यक आहे.' },
      { 'क्र.': 6, 'सूचना (Instructions)': 'निधी उद्देश: GENERAL (सर्वसाधारण), RESERVE_FUND (राखीव निधी), BUILDING_FUND (इमारत निधी), OTHER_FUND (इतर निधी).' },
      { 'क्र.': 7, 'सूचना (Instructions)': 'आयात केल्यावर प्रत्येक खात्याचा १४-अंकी CBS खाते क्र. तयार होऊन त्या-त्या शाखेची GL व ताळेबंद शिल्लक आपोआप सिंक होईल.' }
    ];

    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.json_to_sheet(sampleRows);
    ws1['!cols'] = [
      { wch: 24 }, { wch: 26 }, { wch: 26 }, { wch: 18 }, { wch: 18 }, { wch: 16 },
      { wch: 16 }, { wch: 16 }, { wch: 12 }, { wch: 16 }, { wch: 18 }, { wch: 22 }, { wch: 22 }
    ];
    XLSX.utils.book_append_sheet(wb, ws1, 'Investment_Opening_Import');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(branchRefRows.length > 0 ? branchRefRows : [{ 'माहिती': 'शाखा उपलब्ध नाहीत' }]), 'Branches_Ref');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(schemeRefRows.length > 0 ? schemeRefRows : [{ 'माहिती': 'योजना उपलब्ध नाहीत' }]), 'Institutions_Schemes_Ref');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(instructionsRows), 'Instructions');

    XLSX.writeFile(wb, 'Investment_MultiBranch_Opening_Template.xlsx');
    setSuccess('मल्टी-ब्रांच गुंतवणूक आरंभिक शिल्लक एक्सेल टेम्पलेट डाउनलोड झाले!');
  };

  const buildImportPreview = (fileName: string, rawRows: any[], fallbackBranchId: number, existingList: any[]) => {
    const activeBranches = safeArray(branches).filter((b: any) => b.isActive !== false);
    const instList = safeArray(institutions);
    const schemeList = safeArray(schemes);

    const existingLegacySet = new Set<string>();
    safeArray(existingList).forEach((m: any) => {
      const bId = Number(m.branchID || 0);
      const sId = Number(m.schemeID || 0);
      const leg = String(m.oldInvestmentNo || '').trim().toUpperCase();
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
      const rawInst = String(pick(/संस्था|बँक|institution|bank/i) || '').trim();
      const rawScheme = String(pick(/योजना|scheme/i) || '').trim();
      const rawOldNo = String(pick(/जुना|old\s*inv|legacy/i) || '').trim();
      const rawReceipt = String(pick(/पावती|दाखला|receipt|cert|folio|fdr/i) || '').trim();
      const rawInvDate = pick(/गुंतवणूक\s*तारीख|investment\s*date|inv\s*date/i);
      const rawMatDate = pick(/मुदतपूर्ती\s*तारीख|maturity\s*date/i);
      const rawPrincipal = parseFloat(String(pick(/मुद्दल|principal|शेअर्स\s*रक्कम|amount/i) || '0').replace(/[₹,\s]/g, '')) || 0;
      const rawAccrued = parseFloat(String(pick(/संचित|accrued/i) || '0').replace(/[₹,\s]/g, '')) || 0;
      const rawRateStr = String(pick(/व्याजदर|interest\s*rate|rate/i) || '').replace(/[%,\s]/g, '').trim();
      const rawExpMatStr = String(pick(/अपेक्षित|expected\s*maturity/i) || '').replace(/[₹,\s]/g, '').trim();
      const rawPurpose = String(pick(/निधी\s*उद्देश|fund\s*purpose|purpose/i) || 'GENERAL').trim().toUpperCase();
      const rawRemarks = String(pick(/शेरा|remark/i) || '').trim();

      // Branch resolution
      let matchedBranch: any = undefined;
      if (rawBranch) {
        const lowB = rawBranch.toLowerCase();
        const prefB = rawBranch.split(/[-–|:]/)[0].trim().toLowerCase();
        matchedBranch = activeBranches.find((b: any) =>
          (b.branchCode && String(b.branchCode).trim().toLowerCase() === lowB) ||
          (b.branchName && String(b.branchName).trim().toLowerCase() === lowB) ||
          String(b.branchID) === rawBranch ||
          `${b.branchCode || ''} - ${b.branchName || ''}`.trim().toLowerCase() === lowB ||
          (b.branchCode && String(b.branchCode).trim().toLowerCase() === prefB) ||
          (b.branchName && lowB.includes(String(b.branchName).trim().toLowerCase()))
        );
      } else {
        matchedBranch = activeBranches.find((b: any) => Number(b.branchID) === Number(fallbackBranchId))
          || { branchID: Number(fallbackBranchId), branchName: getBranchLabel(fallbackBranchId) };
      }
      const effBranchId = matchedBranch?.branchID ? Number(matchedBranch.branchID) : undefined;

      // Institution resolution (optional if scheme resolves uniquely)
      let matchedInst: any = undefined;
      if (rawInst) {
        const lowI = rawInst.toLowerCase();
        matchedInst = instList.find((i: any) =>
          (i.institutionName && String(i.institutionName).trim().toLowerCase() === lowI) ||
          String(i.institutionID) === rawInst ||
          (i.institutionName && lowI.includes(String(i.institutionName).trim().toLowerCase()))
        );
      }

      // Scheme resolution (strict — never default to scheme #1)
      let matchedScheme: any = undefined;
      if (rawScheme) {
        const lowS = rawScheme.toLowerCase();
        const prefS = rawScheme.split(/[-–|:]/)[0].trim().toLowerCase();
        const pool = matchedInst
          ? [
              ...schemeList.filter((s: any) => Number(s.investmentInstitutionID) === Number(matchedInst.institutionID)),
              ...schemeList.filter((s: any) => Number(s.investmentInstitutionID) !== Number(matchedInst.institutionID))
            ]
          : schemeList;
        matchedScheme = pool.find((s: any) =>
          (s.schemeCode && String(s.schemeCode).trim().toLowerCase() === lowS) ||
          (s.schemeName && String(s.schemeName).trim().toLowerCase() === lowS) ||
          String(s.schemeID) === rawScheme ||
          `${s.schemeCode || ''} - ${s.schemeName || ''}`.trim().toLowerCase() === lowS ||
          (s.schemeCode && String(s.schemeCode).trim().toLowerCase() === prefS) ||
          String(s.schemeID) === prefS ||
          (s.schemeName && lowS.includes(String(s.schemeName).trim().toLowerCase()))
        );
      }

      const instForDisplay = matchedInst || (matchedScheme ? instList.find((i: any) => Number(i.institutionID) === Number(matchedScheme.investmentInstitutionID)) : undefined);
      const isShare = matchedScheme ? matchedScheme.investmentType === 'Share' : false;
      const invDateIso = parseExcelDateToIso(rawInvDate);
      let matDateIso = parseExcelDateToIso(rawMatDate);
      if (isShare) {
        matDateIso = invDateIso;
      } else if (!matDateIso && invDateIso && matchedScheme) {
        const dt = new Date(invDateIso);
        if (!isNaN(dt.getTime())) {
          if ((matchedScheme.durationType || 'Months').toLowerCase() === 'days') {
            dt.setDate(dt.getDate() + (Number(matchedScheme.durationDays) || (matchedScheme.durationMonths * 30) || 91));
          } else {
            dt.setMonth(dt.getMonth() + (Number(matchedScheme.durationMonths) || 12));
          }
          matDateIso = dt.toISOString().split('T')[0];
        }
      }

      const effAccrued = isShare ? 0 : (rawAccrued || 0);
      const normPurpose = ['GENERAL', 'RESERVE_FUND', 'BUILDING_FUND', 'OTHER_FUND'].includes(rawPurpose) ? rawPurpose : 'GENERAL';

      let err: string | undefined;
      if (rawBranch && !matchedBranch) err = `शाखा '${rawBranch}' सापडली नाही`;
      else if (!effBranchId) err = 'शाखा निवडलेली नाही';
      else if (!isHOUser && lockedBranchId && effBranchId !== Number(lockedBranchId)) err = 'शाखा युजर फक्त आपल्याच शाखेचा डेटा आयात करू शकतो';
      else if (rawInst && !matchedInst) err = `संस्था '${rawInst}' सापडली नाही`;
      else if (!rawScheme) err = 'गुंतवणूक योजना अनिवार्य आहे';
      else if (!matchedScheme) err = `योजना '${rawScheme}' सापडली नाही`;
      else if (matchedInst && Number(matchedScheme.investmentInstitutionID) !== Number(matchedInst.institutionID)) err = `योजना '${matchedScheme.schemeName}' या संस्थेशी संबंधित नाही`;
      else if (!matchedScheme.investmentAssetLedgerID) err = `योजना '${matchedScheme.schemeName}' ला Asset GL मॅप नाही`;
      else if (!isShare && effAccrued > 0 && !matchedScheme.interestReceivableLedgerID) err = `योजना '${matchedScheme.schemeName}' ला Interest Receivable GL मॅप नाही`;
      else if (!rawOldNo) err = 'जुना गुंतवणूक क्र. अनिवार्य आहे';
      else if (rawPrincipal <= 0) err = 'मुद्दल रक्कम ₹0 पेक्षा जास्त आवश्यक';
      else if (rawAccrued < 0) err = 'संचित व्याज उणे असू शकत नाही';
      else if (!invDateIso || !isValidIsoDate(invDateIso)) err = 'वैध गुंतवणूक तारीख आवश्यक (DD/MM/YYYY)';
      else if (matchedScheme && effBranchId) {
        const legKey = `${effBranchId}|${matchedScheme.schemeID}|${rawOldNo.toUpperCase()}`;
        if (existingLegacySet.has(legKey)) {
          err = `जुना क्र. '${rawOldNo}' या शाखेतील योजनेत आधीच आहे`;
        } else if (fileLegacySet.has(legKey)) {
          err = `जुना क्र. '${rawOldNo}' या फाईलमध्ये दोनदा आला आहे`;
        } else {
          fileLegacySet.add(legKey);
        }
      }

      return {
        rowNumber: idx + 2,
        branchCodeOrName: rawBranch,
        branchID: effBranchId,
        branchName: matchedBranch?.branchName || rawBranch || '(शाखा नाही)',
        institutionCodeOrName: rawInst,
        institutionName: instForDisplay?.institutionName || rawInst || '-',
        schemeCodeOrName: rawScheme,
        schemeID: matchedScheme?.schemeID,
        schemeName: matchedScheme?.schemeName || rawScheme || '(योजना नाही)',
        investmentType: isShare ? 'Share' : 'Deposit',
        oldInvestmentNo: rawOldNo,
        depositReceiptNo: rawReceipt || (isShare ? 'SHARE-OB' : 'FDR-OB'),
        investmentDate: invDateIso,
        maturityDate: matDateIso,
        principalAmount: rawPrincipal,
        accruedInterestTillMigration: effAccrued,
        bookValue: rawPrincipal + effAccrued,
        interestRate: rawRateStr ? (parseFloat(rawRateStr) || null) : null,
        expectedMaturityAmount: rawExpMatStr ? (parseFloat(rawExpMatStr) || null) : null,
        fundPurpose: normPurpose,
        remarks: rawRemarks || '३१/३ मल्टी-ब्रांच एक्सेल स्थलांतर गुंतवणूक',
        isValid: !err,
        error: err
      };
    });

    const branchMap = new Map<number, { branchId: number; branchName: string; count: number; totalPrincipal: number; totalAccrued: number }>();
    const schemeMap = new Map<number, { schemeId: number; schemeName: string; count: number; totalPrincipal: number; totalAccrued: number }>();
    parsedRows.filter(r => r.isValid).forEach(r => {
      if (r.branchID) {
        const bCur = branchMap.get(r.branchID) || { branchId: r.branchID, branchName: r.branchName, count: 0, totalPrincipal: 0, totalAccrued: 0 };
        bCur.count += 1;
        bCur.totalPrincipal += r.principalAmount;
        bCur.totalAccrued += r.accruedInterestTillMigration;
        branchMap.set(r.branchID, bCur);
      }
      if (r.schemeID) {
        const sCur = schemeMap.get(r.schemeID) || { schemeId: r.schemeID, schemeName: r.schemeName, count: 0, totalPrincipal: 0, totalAccrued: 0 };
        sCur.count += 1;
        sCur.totalPrincipal += r.principalAmount;
        sCur.totalAccrued += r.accruedInterestTillMigration;
        schemeMap.set(r.schemeID, sCur);
      }
    });

    return {
      fileName,
      defaultBranchID: Number(fallbackBranchId),
      rows: parsedRows,
      branchSummary: Array.from(branchMap.values()).sort((a, b) => a.branchId - b.branchId),
      schemeSummary: Array.from(schemeMap.values()).sort((a, b) => a.schemeId - b.schemeId)
    };
  };

  const handleImportExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    let latestAccounts = migratedAccounts;
    try {
      const res = await axios.get(`${API_URL}/InvestmentAccounts`);
      latestAccounts = safeArray(res.data).filter((a: any) => a.isLegacyAccount);
      setMigratedAccounts(latestAccounts);
    } catch {}

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary', cellDates: true });
        const targetSheetName =
          wb.SheetNames.find(n => n.toLowerCase().includes('investment_opening') || n.toLowerCase().includes('import')) ||
          wb.SheetNames[0];
        const ws = wb.Sheets[targetSheetName];
        const rawRows: any[] = XLSX.utils.sheet_to_json(ws, { defval: '' });

        if (!rawRows || rawRows.length === 0) {
          setError('एक्सेल शीटमध्ये डेटा आढळला नाही.');
          return;
        }

        const defaultBId = Number(formData.branchID || initialBranchId || 1);
        setRawExcelImportData({ fileName: file.name, rawRows });
        setExcelImportPreview(buildImportPreview(file.name, rawRows, defaultBId, latestAccounts));
        setShowImportModal(true);
      } catch (err) {
        console.error('Investment opening Excel parse failed', err);
        setError('एक्सेल फाईल वाचताना त्रुटी आली.');
      } finally {
        if (importFileInputRef.current) importFileInputRef.current.value = '';
      }
    };
    reader.readAsBinaryString(file);
  };

  const handleImportDefaultBranchChange = (nextBranchId: number) => {
    if (!rawExcelImportData) return;
    setExcelImportPreview(buildImportPreview(rawExcelImportData.fileName, rawExcelImportData.rawRows, nextBranchId, migratedAccounts));
  };

  const handleConfirmExcelImport = async () => {
    if (!excelImportPreview) return;
    const validRows = excelImportPreview.rows.filter(r => r.isValid);
    if (validRows.length === 0) {
      setError('आयात करण्यासाठी वैध गुंतवणूक नोंदी नाहीत.');
      return;
    }
    if (excelImportPreview.rows.some(r => !r.isValid)) {
      setError('कृपया प्रथम एक्सेलमधील सर्व त्रुटी दुरुस्त करून पुन्हा अपलोड करा.');
      return;
    }

    setImportingExcel(true);
    setError('');
    setSuccess('');
    try {
      const defBId = Number(excelImportPreview.defaultBranchID || formData.branchID || initialBranchId || 1);
      const payload = {
        branchID: defBId,
        rows: validRows.map(r => ({
          rowNumber: r.rowNumber,
          branchID: r.branchID || defBId,
          branchCodeOrName: r.branchCodeOrName || null,
          schemeID: r.schemeID || null,
          schemeCodeOrName: r.schemeCodeOrName || null,
          institutionCodeOrName: r.institutionCodeOrName || null,
          oldInvestmentNo: r.oldInvestmentNo,
          depositReceiptNo: r.depositReceiptNo,
          investmentDate: r.investmentDate,
          principalAmount: r.principalAmount,
          accruedInterestTillMigration: r.accruedInterestTillMigration,
          interestRate: r.interestRate,
          maturityDate: r.maturityDate || null,
          expectedMaturityAmount: r.expectedMaturityAmount,
          fundPurpose: r.fundPurpose,
          remarks: r.remarks
        }))
      };

      const res = await axios.post(`${API_URL}/InvestmentAccounts/Import`, payload);
      setSuccess(res.data?.message || 'गुंतवणूक खाती यशस्वीरीत्या आयात करून खतावणी सिंक झाली!');
      setShowImportModal(false);
      setExcelImportPreview(null);
      setRawExcelImportData(null);
      await fetchMigratedAccounts();
    } catch (err: any) {
      const data = err?.response?.data;
      const msg = data?.message || (typeof data === 'string' ? data : 'एक्सेल आयात करताना त्रुटी आली.');
      const errs = Array.isArray(data?.errors) ? `\n${data.errors.slice(0, 5).join(' | ')}` : '';
      setError(`${msg}${errs}`);
    } finally {
      setImportingExcel(false);
    }
  };

  const handleExportExcel = () => {
    if (filteredMigratedList.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
    const rows = filteredMigratedList.map((a, idx) => {
      const isShare = a.investmentType === 'Share' || a.durationMonths === 0;
      return {
        'अ.क्र.': idx + 1,
        'शाखा': getBranchDisplayName(a),
        '१४-अंकी CBS खाते क्र.': a.investmentNo,
        'जुना गुंतवणूक खाते क्र.': a.oldInvestmentNo || '-',
        'पावती / दाखला क्र.': a.depositReceiptNo || '-',
        'संस्था / बँक': a.institutionName || '-',
        'योजना': a.schemeName || '-',
        'वर्गवारी': isShare ? 'शेअर्स भांडवल' : 'मुदत ठेव',
        'गुंतवणूक तारीख': a.investmentDate?.split('T')[0] || '-',
        'मुद्दल रक्कम ₹': a.principalAmount,
        '३१/३ संचित व्याज ₹': a.accruedInterestTillMigration || 0,
        'पुस्तकी मूल्य ₹': a.bookValue,
        'मुदतपूर्ती तारीख': isShare ? 'कायमस्वरूपी' : (a.maturityDate?.split('T')[0] || '-'),
        'स्थिती': a.status
      };
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'MigratedInvestments');
    XLSX.writeFile(wb, `Migrated_Investments_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const formatDate = (dateStr: any) => {
    if (!dateStr) return '-';
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? '-' : d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  };

  const formatCurrency = (n: number) => n?.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) || '0.00';

  const filteredMigratedList = migratedAccounts.filter(a => {
    if (modalBranchFilter !== 'ALL' && String(a.branchID || '') !== modalBranchFilter) return false;
    const isShare = a.investmentType === 'Share' || a.durationMonths === 0;
    if (filterType === 'Deposit' && isShare) return false;
    if (filterType === 'Share' && !isShare) return false;

    const q = searchTerm.toLowerCase();
    return (
      (a.investmentNo || '').toLowerCase().includes(q) ||
      (a.oldInvestmentNo || '').toLowerCase().includes(q) ||
      (a.depositReceiptNo || '').toLowerCase().includes(q) ||
      (a.institutionName || '').toLowerCase().includes(q) ||
      (a.schemeName || '').toLowerCase().includes(q)
    );
  });

  const labelClass = 'block text-[11px] font-bold text-[#5A1A14] mb-0.5';
  const inputClass = 'w-full text-[11px] border border-amber-300/80 rounded-md px-2 py-1 focus:ring-2 focus:ring-[#B44814]/20 focus:border-[#B44814] focus:outline-none bg-white text-[#4A1410] font-medium transition duration-150 h-[28px]';

  const filteredPrincipalTotal = filteredMigratedList.reduce((s, a) => s + Number(a.principalAmount || 0), 0);
  const filteredAccruedTotal = filteredMigratedList.reduce((s, a) => s + Number(a.accruedInterestTillMigration || 0), 0);
  const filteredBookTotal = filteredMigratedList.reduce((s, a) => s + Number(a.bookValue || a.principalAmount || 0), 0);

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
            <Briefcase size={17} className="stroke-[2.4]" />
          </div>
          <div>
            <h1 className="text-sm font-extrabold text-[#4A1410] tracking-tight flex items-center gap-2 flex-wrap">
              <span>गुंतवणूक सुरुवातीची शिल्लक स्थलांतर</span>
              <span className="text-[10px] font-semibold text-[#9A3412] font-mono hidden sm:inline">(Investment Opening Balance Migration)</span>
              {editingAccountId && (
                <span className="bg-amber-100 text-[#7C2418] text-[10px] font-black px-2 py-0.5 rounded-full border border-amber-300 animate-pulse">
                  ✏️ संपादन चालू (#{editingAccountId})
                </span>
              )}
            </h1>
            <p className="text-[11px] text-[#7A5243] font-medium">
              ३१ मार्च अखेरच्या जुन्या मुदत ठेवी, संचित व्याज व शेअर्स भांडवलाचे थेट सिस्टीममध्ये स्थलांतर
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
            onClick={handleDownloadImportTemplate}
            className="px-2.5 py-1.5 bg-white hover:bg-amber-50 text-[#9A3412] border border-amber-300 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="मल्टी-ब्रांच गुंतवणूक ओपनिंग एक्सेल टेम्पलेट डाउनलोड करा"
          >
            <Download className="w-3.5 h-3.5" />
            <span>📥 एक्सेल सॅम्पल</span>
          </button>

          <button
            type="button"
            disabled={obLock.isLocked}
            onClick={() => importFileInputRef.current?.click()}
            className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="शाखा-निहाय गुंतवणूक खाती एक्सेलमधून आयात करा"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>📤 मल्टी-ब्रांच एक्सेल आयात</span>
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
            onClick={resetForm}
            className="px-2.5 py-1.5 bg-white/90 hover:bg-amber-50 text-[#5A1A14] border border-amber-300/90 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="नवीन फॉर्म रिकामा करा"
          >
            <Plus className="w-3.5 h-3.5 text-[#B44814]" />
            <span>नवीन नोंद</span>
          </button>

          {/* RE-SYNC TO GL BUTTON */}
          <button
            type="button"
            disabled={syncingGL}
            onClick={handleSyncToGL}
            className={`px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer ${
              syncingGL ? 'opacity-60 cursor-not-allowed' : ''
            }`}
            title="सर्व स्थलांतरित गुंतवणुकांचे बॅलन्स तेरीज (Trial Balance), ताळेबंद (Balance Sheet) व GL खात्यांशी सिंक करा"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${syncingGL ? 'animate-spin' : ''}`} />
            <span>{syncingGL ? 'सिंक होत आहे...' : '🔄 लेजर्स व ताळेबंद सिंक करा'}</span>
          </button>

          {/* VIEW LIST BUTTON -> Opens Pop-up List Modal */}
          <button
            type="button"
            onClick={() => {
              fetchMigratedAccounts();
              setShowMigratedModal(true);
            }}
            className="px-3.5 py-1.5 bg-primary hover:opacity-90 text-white rounded-sm text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
            title="स्थलांतरित झालेली सर्व खाती पहा"
          >
            <Layers className="w-4 h-4" />
            <span>📋 स्थलांतरित खाती यादी</span>
          </button>
        </div>
      </div>

      {/* Alert Messages */}
      {error && (
        <div className="mb-3 p-2 bg-rose-50 border border-rose-300 text-rose-800 rounded-sm flex items-center gap-2 text-xs font-bold shadow-2xs">
          <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError('')} className="font-bold text-gray-400 hover:text-gray-600 text-sm cursor-pointer">×</button>
        </div>
      )}

      {success && (
        <div className="mb-3 p-2 bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-sm flex items-center gap-2 text-xs font-bold shadow-2xs">
          <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
          <span className="flex-1">{success}</span>
          <button onClick={() => setSuccess('')} className="font-bold text-gray-400 hover:text-gray-600 text-sm cursor-pointer">×</button>
        </div>
      )}

      {/* MAIN SINGLE UNIFIED MIGRATION FORM */}
      <div 
        ref={formContainerRef}
        className={`bg-white p-3.5 sm:p-4 rounded-sm shadow-xs border space-y-3 transition-all duration-300 ${
          editingAccountId ? 'border-primary ring-2 ring-primary/20 bg-amber-50/20' : 'border-gray-200'
        }`}
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          
          {/* Section 1: Institution & Scheme Selection */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center justify-between border-b border-gray-200 pb-1.5">
              <div className="flex items-center gap-1.5">
                <Landmark className="w-4 h-4 text-primary" />
                <h2 className="text-xs font-bold text-primary">१. गुंतवणूक संस्था व योजना निवड (Institution & Scheme Selection)</h2>
              </div>
              {selectedScheme && (
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                  isShareMode 
                    ? 'bg-orange-50 text-[#7C2418] border-amber-300' 
                    : 'bg-amber-50 text-[#7C2418] border-amber-300'
                }`}>
                  {isShareMode ? '📊 जुने शेअर्स भांडवल स्थलांतर' : '🏛️ जुनी मुदत ठेव स्थलांतर'}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
              <div>
                <label className={labelClass}>लागू शाखा (Branch)</label>
                <select 
                  name="branchID" 
                  value={formData.branchID} 
                  onChange={handleChange}
                  disabled={!isHOUser}
                  className={`${inputClass} ${!isHOUser ? 'bg-slate-100 cursor-not-allowed' : ''}`}
                >
                  {(lockedBranchId ? branches.filter((b: any) => b.branchID === lockedBranchId) : branches).map((b: any) => (
                    <option key={b.branchID} value={b.branchID}>{b.branchName}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className={labelClass}>
                  गुंतवणूक संस्था / बँक <span className="text-red-500">*</span>
                </label>
                <SearchableSelect
                  ref={institutionSelectRef}
                  name="investmentInstitutionID"
                  value={formData.investmentInstitutionID}
                  onChange={handleChange}
                  options={[
                    { value: 0, label: '-- संस्था निवडा --' },
                    ...institutions
                      .filter((i: any) => Number(i.institutionID || 0) > 0)
                      .map((i: any) => ({
                        value: i.institutionID,
                        label: `${i.institutionName} (${i.institutionType || 'Bank'})`
                      }))
                  ]}
                  placeholder="-- संस्था निवडा --"
                />
              </div>

              <div>
                <label className={labelClass}>
                  गुंतवणूक योजना <span className="text-red-500">*</span>
                </label>
                <SearchableSelect
                  name="schemeID"
                  value={formData.schemeID}
                  onChange={handleChange}
                  options={[
                    { value: 0, label: '-- योजना निवडा --' },
                    ...filteredSchemes
                      .filter((s: any) => Number(s.schemeID || 0) > 0)
                      .map((s: any) => {
                        const durLabel = s.investmentType === 'Share' 
                          ? 'शेअर्स' 
                          : (s.durationType === 'Days' ? `${s.durationDays || s.durationMonths * 30} दिवस` : `${s.durationMonths} महिने`);
                        return {
                          value: s.schemeID,
                          label: `${s.schemeName} [${s.schemeCode}] (${durLabel} @ ${s.interestRate}%)`
                        };
                      })
                  ]}
                  placeholder="-- योजना निवडा --"
                />
                {selectedScheme && (
                  <div className="mt-1 flex flex-col gap-0.5">
                    {selectedScheme.investmentAssetLedger?.ledgerName ? (
                      <span className="inline-flex items-center gap-1 font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-300 text-[10px]">
                        🔗 ताळेबंद Asset GL: {selectedScheme.investmentAssetLedger.ledgerName}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-bold text-rose-800 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-300 text-[10px]">
                        ⚠️ या योजनेला GL खाते जोडलेले नाही (योजना मास्टरमध्ये जोडा)
                      </span>
                    )}
                    {selectedScheme.interestReceivableLedger?.ledgerName && (
                      <span className="inline-flex items-center gap-1 font-bold text-[#7C2418] bg-amber-50 px-1.5 py-0.5 rounded border border-amber-300 text-[10px]">
                        🔗 संचित व्याज GL: {selectedScheme.interestReceivableLedger.ledgerName}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className={labelClass}>
                  मूळ गुंतवणूक / पावती तारीख <span className="text-red-500">*</span>
                </label>
                <CbsDateInput 
                  name="investmentDate" 
                  value={formData.investmentDate} 
                  onChange={handleChange} 
                  min="1980-01-01"
                  max="2099-12-31"
                  required
                  className={inputClass} 
                />
                <div className="flex items-center justify-between text-[10px] text-gray-500 mt-0.5">
                  <span className="text-gray-400">📅 कॅलेंडर आयकॉनवरून निवडा</span>
                  {isValidIsoDate(formData.investmentDate) ? (
                    <span className="font-semibold text-emerald-700">
                      {formatDate(formData.investmentDate)}
                    </span>
                  ) : (
                    <span className="text-rose-500 font-medium">अपूर्ण/अवैध तारीख</span>
                  )}
                </div>
              </div>
            </div>

            {/* Account Numbers: Auto 14-Digit CBS, Compulsory Old Account No & MIS Fund Purpose */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-gray-200 bg-slate-50/80 p-2.5 rounded-sm border border-slate-200">
              <div>
                <div className="flex items-center justify-between mb-0.5">
                  <label className="text-[11px] font-bold text-gray-700 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                    नवीन १४-अंकी CBS खाते क्र.
                  </label>
                  <span className="text-[9px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 px-1.5 py-0.2 rounded-xs">
                    ⚡ ऑटो
                  </span>
                </div>
                <div className="flex items-center h-[30px] px-2.5 bg-white border border-gray-300 rounded-sm font-mono font-bold text-xs text-primary shadow-2xs">
                  {auto14DigitAccountNo || '001-701-0000001-X (ऑटो)'}
                </div>
                <span className="text-[9px] text-gray-500 block mt-0.5">
                  आंतरराष्ट्रीय १४-अंकी खाते क्रमांक.
                </span>
              </div>

              <div>
                <label className="text-[11px] font-bold text-gray-800 block mb-0.5">
                  जुना गुंतवणूक खाते क्रमांक (Old Inv. No) <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  name="oldInvestmentNo"
                  value={formData.oldInvestmentNo}
                  onChange={handleChange}
                  required
                  placeholder="उदा. 102 किंवा INV-2022/45 किंवा DCCB-581"
                  className={`${inputClass} font-mono font-bold text-[#5A1A14] bg-amber-50/40 border-amber-300 focus:border-amber-500`}
                />
                <span className="text-[9px] text-gray-500 block mt-0.5">
                  मागील सॉफ्टवेअरमधील जुना पावती क्रमांक.
                </span>
              </div>

              <div>
                <label className="text-[11px] font-bold text-gray-800 block mb-0.5">
                  निधी गुंतवणूक उद्देश (MIS वर्गीकरण)
                </label>
                <select
                  name="fundPurpose"
                  value={formData.fundPurpose}
                  onChange={handleChange}
                  className={`${inputClass} bg-white font-semibold`}
                >
                  <option value="GENERAL">सर्वसाधारण / SLR तरल गुंतवणूक</option>
                  <option value="RESERVE_FUND">राखीव निधीची स्वतंत्र गुंतवणूक</option>
                  <option value="BUILDING_FUND">इमारत निधीची स्वतंत्र गुंतवणूक</option>
                  <option value="OTHER_FUND">इतर राखीव निधी गुंतवणूक</option>
                </select>
                <span className="text-[9px] text-gray-500 block mt-0.5">
                  नियामक मंडळ वार्षिक MIS अहवाल ऑटो-वर्गीकरणासाठी.
                </span>
              </div>
            </div>
          </div>

          {/* Section 2: DYNAMIC AMOUNTS & BALANCES (Deposit vs Share) */}
          {!isShareMode ? (
            /* DEPOSIT MIGRATION SECTION */
            <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
              <div className="flex items-center justify-between border-b border-gray-200 pb-1.5">
                <div className="flex items-center gap-1.5">
                  <Percent className="w-4 h-4 text-primary" />
                  <h2 className="text-xs font-bold text-primary">२. जुनी मुदत ठेव व ३१ मार्च अखेर संचित व्याज (Deposit Principal & Accrued Interest)</h2>
                </div>
                <span className="text-[10px] text-gray-500">३१/३ ताळेबंद मेळ</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
                <div>
                  <label className={labelClass}>
                    मुद्दल ठेव रक्कम (Principal ₹) <span className="text-red-500">*</span>
                  </label>
                  <input
                    ref={principalAmountInputRef}
                    type="number"
                    step="1"
                    name="principalAmount"
                    value={formData.principalAmount || ''}
                    onChange={handleChange}
                    onFocus={(e) => e.target.select()}
                    required
                    placeholder="उदा. 500000"
                    className={`${inputClass} font-bold text-emerald-700 font-mono`}
                  />
                </div>

                <div>
                  <label className={labelClass}>
                    ३१ मार्च अखेर संचित व्याज (Accrued ₹)
                  </label>
                  <input
                    type="number"
                    step="1"
                    name="accruedInterestTillMigration"
                    value={formData.accruedInterestTillMigration || ''}
                    onChange={handleChange}
                    onFocus={(e) => e.target.select()}
                    placeholder="उदा. 25000"
                    className={`${inputClass} font-bold text-amber-700 font-mono`}
                  />
                  <span className="text-[10px] text-gray-500 block mt-0.5">३१ मार्च पर्यंत जमा झालेले संचित व्याज</span>
                </div>

                <div>
                  <label className={labelClass}>
                    एकूण पुस्तकी मूल्य (Book Value ₹)
                  </label>
                  <input
                    type="text"
                    value={`₹${formatCurrency((formData.principalAmount || 0) + (formData.accruedInterestTillMigration || 0))}`}
                    readOnly
                    className={`${inputClass} font-bold text-primary font-mono bg-slate-100`}
                  />
                  <span className="text-[10px] text-gray-500 block mt-0.5">मुद्दल + ३१/३ संचित व्याज</span>
                </div>

                <div>
                  <label className={labelClass}>
                    ठेव पावती क्रमांक (Receipt / FDR No) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    name="depositReceiptNo"
                    value={formData.depositReceiptNo}
                    onChange={handleChange}
                    required
                    placeholder="उदा. FDR/DCC/9823"
                    className={`${inputClass} font-mono font-bold text-purple-900`}
                  />
                </div>
              </div>

              {/* Deposit Live Calculation Banner */}
              {calcData.interestRate > 0 && (
                <div className="bg-primary/5 border border-primary/20 rounded-sm p-2.5 mt-2">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] font-bold text-primary flex items-center gap-1">
                      <TrendingUp className="w-3.5 h-3.5" />
                      मुदतपूर्ती व व्याज गणना अंदाज (Calculation Summary):
                    </span>
                    <span className="text-[10px] font-mono font-bold text-slate-700">
                      पद्धत: {calcData.interestCalculationMethod}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs pt-1 border-t border-primary/10">
                    <div>
                      <span className="text-gray-500 text-[10px] block">लागू व्याजदर:</span>
                      <span className="font-bold text-emerald-700 font-mono">{calcData.interestRate}% p.a.</span>
                    </div>
                    <div>
                      <span className="text-gray-500 text-[10px] block">कालावधी (मुदत):</span>
                      <span className="font-bold text-gray-800 font-mono">
                        {calcData.durationDisplay || (calcData.durationMonths ? `${calcData.durationMonths} महिने` : '-')}
                      </span>
                    </div>
                    <div>
                      <span className="text-gray-500 text-[10px] block">मुदतपूर्ती तारीख (Maturity):</span>
                      <span className="font-bold text-[#5A1A14] font-mono">
                        {isValidIsoDate(calcData.maturityDate) ? formatDate(calcData.maturityDate) : '-'}
                      </span>
                    </div>
                    <div>
                      <span className="text-gray-500 text-[10px] block">अपेक्षित मुदतपूर्ती रक्कम:</span>
                      <span className="font-bold text-emerald-800 font-mono text-xs">₹{formatCurrency(calcData.expectedMaturityAmount)}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* SHARE MIGRATION SECTION */
            <div className="bg-orange-50/40 p-3.5 rounded-sm border border-amber-200 border-t-2 border-[#7C2418] space-y-2.5 animate-in fade-in duration-200">
              <div className="flex items-center justify-between border-b border-amber-200 pb-1.5">
                <div className="flex items-center gap-1.5">
                  <Coins className="w-4 h-4 text-[#7C2418]" />
                  <h2 className="text-xs font-bold text-[#5A1A14]">२. जुने शेअर्स भांडवल व दाखला क्रमांक (Share Capital Migration Details)</h2>
                </div>
                <span className="text-[10px] bg-orange-100 text-[#5A1A14] font-bold px-2 py-0.5 rounded border border-amber-300">
                  🏛️ कायमस्वरूपी भांडवली शेअर्स
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
                <div>
                  <label className={labelClass}>
                    शेअर्स संख्या (Quantity) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    step="1"
                    name="numberOfShares"
                    value={formData.numberOfShares || ''}
                    onChange={(e) => handleShareQtyChange(parseInt(e.target.value, 10) || 0)}
                    onFocus={(e) => e.target.select()}
                    required
                    placeholder="उदा. 500"
                    className={`${inputClass} font-bold text-[#5A1A14] font-mono`}
                  />
                </div>

                <div>
                  <label className={labelClass}>
                    दर्शनी मूल्य प्रति शेअर (Face Value ₹) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    name="faceValuePerShare"
                    value={formData.faceValuePerShare || 100}
                    onChange={handleChange}
                    className={`${inputClass} font-bold text-gray-800 font-mono bg-slate-100`}
                    readOnly
                  />
                </div>

                <div>
                  <label className={labelClass}>
                    एकूण शेअर्स भांडवल (Total Capital ₹) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    name="principalAmount"
                    value={formData.principalAmount || ''}
                    onChange={handleChange}
                    className={`${inputClass} font-bold text-emerald-800 font-mono bg-emerald-50 border-emerald-300`}
                    readOnly
                  />
                </div>

                <div>
                  <label className={labelClass}>
                    शेअर दाखला / फॉलिओ क्र. (Folio / Cert No) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    name="depositReceiptNo"
                    value={formData.depositReceiptNo}
                    onChange={handleChange}
                    required
                    placeholder="उदा. CERT/DCC/589"
                    className={`${inputClass} font-mono font-bold text-[#4A1410]`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <div>
                  <label className={labelClass}>लाभांश माहिती</label>
                  <div className="px-2 py-1 bg-white border border-amber-200 rounded-sm h-[28px] flex items-center gap-1.5 text-[11px] text-[#5A1A14] font-bold">
                    <TrendingUp className="w-3.5 h-3.5 text-[#9A3412]" />
                    <span>शेअर्सला मुदतपूर्ती तारीख नसते; वार्षिक लाभांश थेट उत्पन्नात नोंदवला जातो.</span>
                  </div>
                </div>

                <div>
                  <label className={labelClass}>शेरा / ठराव संदर्भ (Remarks)</label>
                  <input
                    type="text"
                    name="remarks"
                    value={formData.remarks}
                    onChange={handleChange}
                    placeholder="उदा. ३१/३ शेअर्स स्थलांतर"
                    className={inputClass}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Section 3: Action Buttons */}
          <div className="pt-2 flex justify-end gap-2 border-t border-gray-200">
            <button
              type="button"
              onClick={resetForm}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-sm text-xs border border-slate-300 cursor-pointer shadow-2xs flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{editingAccountId ? 'संपादन रद्द करा' : 'रद्द करा (Reset)'}</span>
            </button>

            <button
              type="submit"
              disabled={saving || obLock.isLocked}
              className={`px-6 py-2 ${
                editingAccountId
                  ? 'bg-amber-600 hover:bg-amber-700'
                  : isShareMode
                  ? 'bg-[#7C2418] hover:bg-[#5A1A14]'
                  : 'bg-primary hover:opacity-90'
              } text-white font-bold rounded-sm text-xs shadow-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-all`}
            >
              <Save className="w-4 h-4" />
              <span>
                {saving
                  ? 'जतन होत आहे...'
                  : editingAccountId
                  ? 'स्थलांतरित माहिती अद्ययावत करा (Update)'
                  : isShareMode
                  ? 'शेअर्स शिल्लक स्थलांतरित करा (Save Share OB)'
                  : 'मुदत ठेव शिल्लक स्थलांतरित करा (Save Deposit OB)'}
              </span>
            </button>
          </div>

        </form>
      </div>

      {/* ========================================================================= */}
      {/* POP-UP MODAL: MIGRATED INVESTMENT ACCOUNTS LIST                           */}
      {/* ========================================================================= */}
      {showMigratedModal && (
        <div className="fixed inset-0 bg-[#3B100C]/60 backdrop-blur-xs flex items-center justify-center z-50 p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="cbs-list-modal-shell max-w-[98vw] xl:max-w-[1540px] w-full max-h-[92vh] flex flex-col overflow-hidden">
            
            {/* Modal Header */}
            <div
              className="text-white px-4 py-2.5 flex justify-between items-center shrink-0 border-b border-amber-400/30"
              style={{ background: 'linear-gradient(135deg, #5A1A14 0%, #9A3412 58%, #B44814 100%)' }}
            >
              <div className="flex items-center gap-2">
                <Briefcase className="w-5 h-5 text-amber-200" />
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <span>स्थलांतरित गुंतवणूक खाती यादी (Migrated Investment Accounts)</span>
                  <span className="bg-white/20 text-amber-50 text-[10px] px-2 py-0.5 rounded-full font-mono border border-amber-200/30">
                    {filteredMigratedList.length} खाती
                  </span>
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowMigratedModal(false)}
                className="text-amber-100 hover:text-white hover:bg-white/15 p-1 rounded-md transition-colors cursor-pointer"
                title="बंद करा (Close)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Filter Toolbar */}
            <div className="p-2.5 bg-[#FDF4EF] border-b border-amber-200/80 flex flex-wrap justify-between items-center gap-2 shrink-0">
              <div className="flex items-center gap-2 flex-wrap">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2" />
                  <input 
                    type="text" 
                    placeholder="खाते क्र, पावती क्र, बँक किंवा योजनेने शोधा..." 
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-8 pr-6 py-1 border border-gray-300 rounded-sm text-xs h-[30px] w-60 sm:w-72 focus:outline-none focus:border-primary bg-white shadow-2xs"
                  />
                  {searchTerm && (
                    <button 
                      onClick={() => setSearchTerm('')} 
                      className="absolute right-2.5 top-1.5 text-gray-400 hover:text-gray-600 text-xs cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>

                <select
                  value={modalBranchFilter}
                  disabled={!isHOUser}
                  onChange={(e) => setModalBranchFilter(e.target.value)}
                  className={`h-[30px] border border-amber-300 rounded-sm px-2 text-xs font-semibold bg-white text-[#4A1410] ${!isHOUser ? 'opacity-80 cursor-not-allowed bg-slate-100' : ''}`}
                >
                  {isHOUser && <option value="ALL">सर्व शाखा</option>}
                  {safeArray(branches).map((b: any) => (
                    <option key={`inv-modal-b-${b.branchID}`} value={String(b.branchID)}>
                      {b.branchCode ? `${b.branchCode} - ${b.branchName}` : b.branchName}
                    </option>
                  ))}
                </select>

                {/* Filter Tabs */}
                <div className="flex items-center bg-white border border-gray-300 rounded-sm p-0.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setFilterType('All')}
                    className={`px-2.5 py-0.5 rounded-xs transition-colors cursor-pointer ${
                      filterType === 'All' ? 'bg-primary text-white' : 'text-gray-600 hover:bg-slate-100'
                    }`}
                  >
                    सर्व ({migratedAccounts.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterType('Deposit')}
                    className={`px-2.5 py-0.5 rounded-xs transition-colors cursor-pointer ${
                      filterType === 'Deposit' ? 'bg-primary text-white' : 'text-gray-600 hover:bg-slate-100'
                    }`}
                  >
                    🏛️ मुदत ठेवी
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterType('Share')}
                    className={`px-2.5 py-0.5 rounded-xs transition-colors cursor-pointer ${
                      filterType === 'Share' ? 'bg-[#7C2418] text-white' : 'text-gray-600 hover:bg-slate-100'
                    }`}
                  >
                    📊 शेअर्स
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={handleExportExcel}
                disabled={migratedAccounts.length === 0}
                className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-3 py-1 rounded-sm text-xs font-bold transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer"
                title="एक्सेल फाइल डाउनलोड करा"
              >
                <FileSpreadsheet size={13} />
                <span>एक्सेल एक्सपोर्ट (.xlsx)</span>
              </button>
            </div>

            {/* Modal Table Content (Ultra-Compact Single-Line 17-Column .cbs-list-table) */}
            <div className="flex-1 overflow-auto p-2 bg-[#FFFBF7] slim-scrollbar">
              <div className="bg-white rounded-lg shadow-2xs border border-amber-200/90 overflow-x-auto slim-scrollbar">
                <table className="cbs-list-table min-w-[1750px]">
                  <thead>
                    <tr>
                      <th className="text-center w-10 border-r border-amber-200/20">अ.क्र.</th>
                      <th className="text-center w-24 border-r border-amber-200/20 sticky left-0 bg-[#5A1A14] z-20">कृती</th>
                      <th className="text-left border-r border-amber-200/20">खाते क्रमांक</th>
                      <th className="text-center border-r border-amber-200/20">जुना क्र.</th>
                      <th className="text-center border-r border-amber-200/20">पावती / दाखला क्र.</th>
                      <th className="text-left border-r border-amber-200/20">शाखा</th>
                      <th className="text-left border-r border-amber-200/20">संस्था / बँक</th>
                      <th className="text-left border-r border-amber-200/20">योजना</th>
                      <th className="text-center border-r border-amber-200/20">प्रकार</th>
                      <th className="text-center border-r border-amber-200/20">गुंतवणूक दिनांक</th>
                      <th className="text-center border-r border-amber-200/20">कालावधी</th>
                      <th className="text-center border-r border-amber-200/20">व्याजदर (%)</th>
                      <th className="text-right border-r border-amber-200/20">मुद्दल रक्कम (₹)</th>
                      <th className="text-right border-r border-amber-200/20">३१/३ संचित व्याज (₹)</th>
                      <th className="text-right border-r border-amber-200/20">पुस्तकी मूल्य (₹)</th>
                      <th className="text-center border-r border-amber-200/20">मुदतपूर्ती दिनांक</th>
                      <th className="text-center">स्थिती</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredMigratedList.length === 0 ? (
                      <tr>
                        <td colSpan={17} className="px-6 py-10 text-center text-[#8C5E4F] font-bold bg-[#FFFBF7]">
                          कोणतेही स्थलांतरित गुंतवणूक खाते सापडले नाही.
                        </td>
                      </tr>
                    ) : (
                      filteredMigratedList.map((a: any, idx: number) => {
                        const isShare = a.investmentType === 'Share' || a.durationMonths === 0;
                        return (
                          <tr key={a.investmentAccountID || idx} className="whitespace-nowrap">
                            <td className="text-center font-mono text-[#7A5243] font-bold border-r border-amber-100">{idx + 1}</td>
                            <td className="text-center border-r border-amber-100 sticky left-0 bg-inherit z-10">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleEdit(a)}
                                  className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 text-[#7C2418] rounded text-[10px] font-bold border border-amber-300 cursor-pointer"
                                  title="संपादन करा"
                                >
                                  सुधारा
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDelete(a.investmentAccountID, a.investmentNo)}
                                  className="px-1.5 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded text-[10px] font-bold border border-rose-300 cursor-pointer"
                                  title="हटवा"
                                >
                                  बाद
                                </button>
                              </div>
                            </td>
                            <td className="font-mono font-bold text-[#9A3412] border-r border-amber-100">{a.investmentNo}</td>
                            <td className="text-center font-mono border-r border-amber-100">
                              {a.oldInvestmentNo ? (
                                <span className="px-1.5 py-0.2 rounded bg-amber-50 text-[#7C2418] border border-amber-200 font-bold text-[10px]">{a.oldInvestmentNo}</span>
                              ) : <span className="text-slate-400">-</span>}
                            </td>
                            <td className="text-center font-mono font-bold text-[#5A1A14] border-r border-amber-100">{a.depositReceiptNo || '-'}</td>
                            <td className="text-[#5C3A2E] border-r border-amber-100">{a.branchName || 'मुख्य शाखा'}</td>
                            <td className="font-bold text-[#4A1410] border-r border-amber-100">{a.institutionName}</td>
                            <td className="text-[#4A1410] font-medium border-r border-amber-100">{a.schemeName}</td>
                            <td className="text-center border-r border-amber-100">
                              <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-50 text-[#7C2418] border border-amber-200">
                                {isShare ? 'शेअर्स' : 'मुदत ठेव'}
                              </span>
                            </td>
                            <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">{formatDate(a.investmentDate)}</td>
                            <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">{isShare ? 'कायम' : `${a.durationMonths || 0} म.`}</td>
                            <td className="text-center font-mono font-bold text-[#9A3412] border-r border-amber-100">{isShare ? '-' : `${Number(a.interestRate || 0).toFixed(2)}%`}</td>
                            <td className="text-right font-bold text-emerald-700 font-mono border-r border-amber-100">₹{formatCurrency(a.principalAmount)}</td>
                            <td className="text-right font-semibold text-amber-800 font-mono border-r border-amber-100">{isShare ? '-' : `₹${formatCurrency(a.accruedInterestTillMigration || 0)}`}</td>
                            <td className="text-right font-bold text-[#7C2418] font-mono border-r border-amber-100">₹{formatCurrency(a.bookValue || a.principalAmount)}</td>
                            <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">{isShare ? 'कायमस्वरूपी' : formatDate(a.maturityDate)}</td>
                            <td className="text-center">
                              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold border ${
                                (a.status || 'Active') === 'Active' ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-rose-50 text-rose-800 border-rose-300'
                              }`}>
                                {(a.status || 'Active') === 'Active' ? 'सक्रिय' : 'बंद'}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {filteredMigratedList.length > 0 && (
                    <tfoot className="sticky bottom-0 bg-[#FDF4EF] border-t-2 border-amber-300 font-extrabold text-[#4A1410]">
                      <tr className="whitespace-nowrap">
                        <td colSpan={12} className="px-3 py-1.5 text-right border-r border-amber-200 text-[11px]">
                          एकूण ({filteredMigratedList.length} खाती):
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-[11px] text-emerald-800 border-r border-amber-200">
                          ₹{formatCurrency(filteredPrincipalTotal)}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-[11px] text-amber-900 border-r border-amber-200">
                          ₹{formatCurrency(filteredAccruedTotal)}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-[11px] text-[#7C2418] border-r border-amber-200">
                          ₹{formatCurrency(filteredBookTotal)}
                        </td>
                        <td colSpan={2}></td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-2.5 bg-[#FDF4EF] border-t border-amber-200/80 flex justify-between items-center text-xs shrink-0">
              <span className="text-[#7A5045] font-medium">
                टीप: स्थलांतरित खाती ही ३१ मार्चच्या ओपनिंग बॅलन्ससाठी वापरली जातात.
              </span>
              <button
                type="button"
                onClick={() => setShowMigratedModal(false)}
                className="px-4 py-1.5 bg-[#FFFBF7] hover:bg-amber-100 text-[#5A1A14] border border-amber-300 rounded-md text-xs font-bold transition-all cursor-pointer"
              >
                बंद करा (Close)
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: MULTI-BRANCH INVESTMENT EXCEL IMPORT PREVIEW                       */}
      {/* ========================================================================= */}
      {showImportModal && excelImportPreview && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-2 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-md shadow-2xl border border-gray-300 max-w-[97vw] xl:max-w-[1460px] w-full max-h-[92vh] flex flex-col overflow-hidden">
            <div className="bg-emerald-700 text-white px-4 py-2.5 flex justify-between items-center shrink-0">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5" />
                <h2 className="text-sm font-bold">
                  मल्टी-ब्रांच गुंतवणूक आरंभिक शिल्लक एक्सेल आयात ({excelImportPreview.fileName})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => { setShowImportModal(false); setExcelImportPreview(null); setRawExcelImportData(null); }}
                className="text-white/80 hover:text-white p-1 rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-slate-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 bg-white border border-amber-300 rounded px-2 py-0.5">
                  <Building2 className="w-3.5 h-3.5 text-[#7C2418]" />
                  <span className="font-bold text-[#5A1A14]">लक्ष्य शाखा (Default):</span>
                  <select
                    value={String(excelImportPreview.defaultBranchID)}
                    disabled={!isHOUser}
                    onChange={(e) => handleImportDefaultBranchChange(Number(e.target.value))}
                    className={`font-bold text-[#4A1410] bg-transparent focus:outline-none ${!isHOUser ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    {safeArray(branches).map((b: any) => (
                      <option key={`inv-imp-def-b-${b.branchID}`} value={String(b.branchID)}>
                        {b.branchCode ? `${b.branchCode} - ${b.branchName}` : b.branchName}
                      </option>
                    ))}
                  </select>
                </div>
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

              <div className="flex flex-wrap items-center gap-1.5">
                {excelImportPreview.branchSummary.map(bs => (
                  <span key={`inv-imp-bs-${bs.branchId}`} className="px-2 py-0.5 rounded bg-sky-50 text-sky-900 border border-sky-300 font-bold">
                    🏢 {bs.branchName}: {bs.count} खाती (मुद्दल ₹{bs.totalPrincipal.toLocaleString('en-IN')}{bs.totalAccrued > 0 ? ` | व्याज ₹${bs.totalAccrued.toLocaleString('en-IN')}` : ''})
                  </span>
                ))}
                {excelImportPreview.schemeSummary.map(ss => (
                  <span key={`inv-imp-ss-${ss.schemeId}`} className="px-2 py-0.5 rounded bg-orange-50 text-[#5A1A14] border border-amber-200 font-bold">
                    {ss.schemeName}: {ss.count} खाती
                  </span>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-auto p-2 bg-slate-100">
              <table className="w-full text-left border-collapse text-[11px] bg-white border border-gray-200 leading-tight">
                <thead className="bg-[#5A1A14] sticky top-0 text-amber-50 font-bold border-b border-amber-400/30">
                  <tr>
                    <th className="p-1.5 border-r border-amber-400/25 text-center whitespace-nowrap">ओळ</th>
                    <th className="p-1.5 border-r border-amber-400/25 whitespace-nowrap">शाखा</th>
                    <th className="p-1.5 border-r border-amber-400/25 whitespace-nowrap">संस्था / बँक</th>
                    <th className="p-1.5 border-r border-amber-400/25 whitespace-nowrap">योजना व प्रकार</th>
                    <th className="p-1.5 border-r border-amber-400/25 whitespace-nowrap">जुना क्र. / पावती</th>
                    <th className="p-1.5 border-r border-amber-400/25 text-center whitespace-nowrap">दिनांक → मुदतपूर्ती</th>
                    <th className="p-1.5 border-r border-amber-400/25 text-right whitespace-nowrap">मुद्दल (₹)</th>
                    <th className="p-1.5 border-r border-amber-400/25 text-right whitespace-nowrap">३१/३ संचित व्याज (₹)</th>
                    <th className="p-1.5 border-r border-amber-400/25 text-right whitespace-nowrap">पुस्तकी मूल्य (₹)</th>
                    <th className="p-1.5 whitespace-nowrap">स्थिती / त्रुटी</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100">
                  {excelImportPreview.rows.map((r) => (
                    <tr key={`inv-imp-row-${r.rowNumber}`} className={r.isValid ? 'hover:bg-emerald-50/40' : 'bg-red-50'}>
                      <td className="p-1.5 border-r border-gray-200 text-center font-mono align-middle">{r.rowNumber}</td>
                      <td className="p-1.5 border-r border-gray-200 align-middle">
                        <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-900 border border-sky-200 font-bold whitespace-nowrap">
                          {r.branchName}
                        </span>
                      </td>
                      <td className="p-1.5 border-r border-gray-200 align-middle font-semibold text-gray-900">{r.institutionName}</td>
                      <td className="p-1.5 border-r border-gray-200 align-middle">
                        <div className="font-bold text-[#7C2418]">{r.schemeName}</div>
                        <div className="text-[9.5px] font-semibold text-slate-600">
                          {r.investmentType === 'Share' ? '📊 शेअर्स' : '🏛️ मुदत ठेव'}
                        </div>
                      </td>
                      <td className="p-1.5 border-r border-gray-200 font-mono align-middle">
                        <div className="font-bold">{r.oldInvestmentNo || '-'}</div>
                        <div className="text-[9.5px] text-slate-500">{r.depositReceiptNo}</div>
                      </td>
                      <td className="p-1.5 border-r border-gray-200 font-mono text-center align-middle whitespace-nowrap">
                        {r.investmentDate ? formatDate(r.investmentDate) : '-'}
                        {r.investmentType !== 'Share' && r.maturityDate ? ` → ${formatDate(r.maturityDate)}` : ''}
                      </td>
                      <td className="p-1.5 border-r border-gray-200 text-right font-mono font-bold text-emerald-700 align-middle">
                        ₹{formatCurrency(r.principalAmount)}
                      </td>
                      <td className="p-1.5 border-r border-gray-200 text-right font-mono font-bold text-amber-800 align-middle">
                        {r.investmentType === 'Share' ? '-' : `₹${formatCurrency(r.accruedInterestTillMigration)}`}
                      </td>
                      <td className="p-1.5 border-r border-gray-200 text-right font-mono font-bold text-[#7C2418] align-middle">
                        ₹{formatCurrency(r.bookValue)}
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
                onClick={() => { setShowImportModal(false); setExcelImportPreview(null); setRawExcelImportData(null); }}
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
                {importingExcel ? 'आयात सुरू आहे...' : `सर्व ${excelImportPreview.rows.filter(r => r.isValid).length} गुंतवणूक खाती आयात व GL सिंक करा`}
              </button>
            </div>
          </div>
        </div>
      )}

      <OpeningBalanceSaveSuccessModal
        data={saveSuccessModal}
        onClose={() => {
          setSaveSuccessModal(null);
          if (!showMigratedModal) {
            setTimeout(() => institutionSelectRef.current?.focus(true), 60);
          }
        }}
      />

    </div>
  );
};

export default InvestmentOpeningBalance;
