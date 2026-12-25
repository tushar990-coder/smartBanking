import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import CbsFormCloseButton from './common/CbsFormCloseButton';
import {
  Briefcase,
  Layers,
  Save,
  RotateCcw,
  Search,
  FileSpreadsheet,
  X,
  Plus,
  Landmark,
  PieChart,
  CheckCircle,
  XCircle,
  Building,
  Coins,
  Calendar,
  Percent,
  FileText,
  Clock,
  TrendingUp,
  User,
  Edit2,
  Trash2,
  Lock,
  AlertCircle
} from 'lucide-react';
import * as XLSX from 'xlsx';
import SearchableSelect from './SearchableSelect';
import BankLedgerSelect from './common/BankLedgerSelect';
import { getCachedMasterData, filterSchemesForBranch } from '../utils/apiCache';
import { useAuth } from '../context/AuthContext';
import { getLockedBranchId, isHeadOfficeUser, resolveBranchIdOrFallback, resolveWriteBranchId } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';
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
  investmentType: string; // 'Deposit' | 'Share'
  fundPurpose?: string;
  interestRate: number;
  durationMonths: number;
  interestCalculationMethod: string;
  prematureWithdrawalRate: number;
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

const InvestmentAccountOpening: React.FC<{ onClose?: () => void }> = ({ onClose }) => {
  const { user, globalBranchId } = useAuth();
  const activeBusinessDate = user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0];
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const initialBranchId = resolveWriteBranchId(user, globalBranchId);

  const [institutions, setInstitutions] = useState<Institution[]>(() => getCachedMasterData<any[]>('/api/InvestmentInstitutions') || []);
  const [schemes, setSchemes] = useState<Scheme[]>(() => getCachedMasterData<any[]>('/api/InvestmentSchemes') || []);
  const [filteredSchemes, setFilteredSchemes] = useState<Scheme[]>(() => getCachedMasterData<any[]>('/api/InvestmentSchemes') || []);
  const [branches, setBranches] = useState<any[]>(() => getCachedMasterData<any[]>('/api/Branches') || []);
  const [accounts, setAccounts] = useState<any[]>(() => getCachedMasterData<any[]>('/api/InvestmentAccounts') || []);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);
  const [showListModal, setShowListModal] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState<'All' | 'Deposit' | 'Share'>('All');

  const formContainerRef = useRef<HTMLDivElement>(null);
  const principalInputRef = useRef<HTMLInputElement>(null);

  const API_URL = '/api';

  const [auto14DigitAccountNo, setAuto14DigitAccountNo] = useState<string>('');

  const [formData, setFormData] = useState({
    branchID: initialBranchId,
    investmentInstitutionID: 0,
    schemeID: 0,
    oldInvestmentNo: '1',
    depositReceiptNo: '', // FDR No OR Share Certificate / Folio No
    investmentDate: activeBusinessDate,
    principalAmount: 0,
    // Share specific helpers
    numberOfShares: 10,
    faceValuePerShare: 100,
    accruedInterestTillMigration: 0,
    nomineeName: '',
    nomineeRelation: '',
    remarks: '',
    fundPurpose: 'GENERAL',
    paymentMode: 'Bank',
    bankLedgerID: 0,
    referenceNo: '',
  });

  // Sync CBS Business Date if changed
  useEffect(() => {
    if (user?.businessDate) {
      setFormData(prev => ({
        ...prev,
        investmentDate: user.businessDate.split('T')[0]
      }));
    }
  }, [user?.businessDate]);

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

  const fetchNextAccountNo = async (bId?: number, sId?: number) => {
    try {
      const targetBranch = bId ?? formData.branchID ?? 1;
      const targetScheme = sId ?? formData.schemeID ?? 0;
      const res = await axios.get(`${API_URL}/InvestmentAccounts/next-account-no?branchId=${targetBranch}&schemeId=${targetScheme || 0}`);
      if (res.data) {
        const next14 = res.data.nextAccountNo || '';
        const nextLegacy = res.data.nextLegacyAccountNo ? String(res.data.nextLegacyAccountNo) : '1';
        setAuto14DigitAccountNo(next14);
        setFormData(prev => ({
          ...prev,
          oldInvestmentNo: nextLegacy
        }));
      }
    } catch {}
  };

  useEffect(() => {
    fetchInstitutions();
    fetchSchemes();
    fetchBranches();
    fetchNextAccountNo(initialBranchId, 0);
    const timer = setTimeout(() => {
      fetchAccounts();
    }, 40);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    fetchNextAccountNo(formData.branchID, formData.schemeID);
  }, [formData.branchID, formData.schemeID]);

  const duplicateOldInvestment = useMemo(() => {
    const trimmed = (formData.oldInvestmentNo || '').trim().toLowerCase();
    if (!trimmed || !formData.schemeID) return null;
    const schemeIdNum = Number(formData.schemeID);
    return accounts.find((a: any) => {
      const aSchemeId = Number(a.schemeID ?? a.schemeId ?? a.SchemeID ?? 0);
      const aOldNo = String(a.oldInvestmentNo || a.OldInvestmentNo || '').trim().toLowerCase();
      return aSchemeId === schemeIdNum && aOldNo === trimmed;
    }) || null;
  }, [formData.oldInvestmentNo, formData.schemeID, accounts]);

  const fetchBranches = async () => {
    try {
      const res = await axios.get(`${API_URL}/Branches`);
      setBranches(res.data || []);
    } catch {}
  };

  const fetchInstitutions = async () => {
    try {
      const res = await axios.get(`${API_URL}/InvestmentInstitutions`);
      const list = (res.data || []).map((i: any) => ({
        ...i,
        institutionID: Number(i.institutionID || i.institutionId || i.InvestmentInstitutionID || i.investmentInstitutionID || 0)
      }));
      setInstitutions(list);
    } catch {}
  };

  const fetchSchemes = async () => {
    try {
      const res = await axios.get(`${API_URL}/InvestmentSchemes`, { params: { branchId: resolveBranchIdOrFallback(user, formData.branchID, globalBranchId) } });
      const list = filterSchemesForBranch(res.data || [], formData.branchID || lockedBranchId || user?.branchID).map((s: any) => ({
        ...s,
        schemeID: Number(s.schemeID || s.schemeId || s.SchemeID || 0),
        investmentInstitutionID: Number(s.investmentInstitutionID || s.investmentInstitutionId || s.InvestmentInstitutionID || 0),
        investmentType: s.investmentType || s.InvestmentType || 'Deposit',
        interestRate: Number(s.interestRate || s.InterestRate || 0),
        durationType: s.durationType || s.DurationType || 'Months',
        durationMonths: Number(s.durationMonths || s.DurationMonths || 0),
        durationDays: s.durationDays != null ? Number(s.durationDays) : (s.DurationDays != null ? Number(s.DurationDays) : null),
        interestCalculationMethod: s.interestCalculationMethod || s.InterestCalculationMethod || 'Simple',
        prematureWithdrawalRate: Number(s.prematureWithdrawalRate || s.PrematureWithdrawalRate || 0)
      }));
      setSchemes(list);
    } catch {}
  };

  const fetchAccounts = async () => {
    setLoading(true);
    try {
      const res = await axios.get(`${API_URL}/InvestmentAccounts`);
      setAccounts(res.data || []);
    } catch {}
    finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const selectedInstId = Number(formData.investmentInstitutionID || 0);
    if (selectedInstId > 0) {
      setFilteredSchemes(schemes.filter((s: any) => Number(s.investmentInstitutionID || 0) === selectedInstId));
    } else {
      setFilteredSchemes(schemes);
    }
  }, [formData.investmentInstitutionID, schemes]);

  // Selected scheme details
  const selectedScheme = schemes.find(s => s.schemeID === Number(formData.schemeID));
  const isShareMode = selectedScheme ? selectedScheme.investmentType === 'Share' : false;

  // Auto calculate maturity for Deposits or Amount for Shares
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
      // For Shares:
      const fv = selectedScheme.interestRate > 0 ? selectedScheme.interestRate : (formData.faceValuePerShare || 100);
      const totalShareAmt = (formData.numberOfShares || 0) * fv;
      
      setFormData(prev => ({
        ...prev,
        faceValuePerShare: fv,
        principalAmount: totalShareAmt
      }));

      setCalcData({
        interestRate: fv, // Face Value
        durationType: 'Months',
        durationMonths: 0,
        durationDays: 0,
        durationDisplay: 'कायमस्वरूपी (Permanent)',
        interestCalculationMethod: 'Dividend',
        maturityDate: isValidIsoDate(formData.investmentDate) ? formData.investmentDate : '', // No maturity, same as invest date
        expectedMaturityAmount: totalShareAmt
      });
    } else {
      // For Deposits:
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
          maturityAmt = pAmt; // Principal returned on maturity, monthly interest paid out
        } else {
          // Compound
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
    if (name === 'paymentMode') {
      setFormData(prev => ({
        ...prev,
        paymentMode: String(value),
        ...(value !== 'Bank' ? { bankLedgerID: 0, referenceNo: '' } : {})
      }));
      return;
    }
    let val: any = type === 'number' ? (value === '' ? '' : parseFloat(value)) : value;
    if (name && (name === 'branchID' || name === 'investmentInstitutionID' || name === 'schemeID')) {
      val = parseInt(String(value), 10) || 0;
    }
    if (name === 'schemeID') {
      const picked = schemes.find((s: any) => Number(s.schemeID) === Number(val));
      setFormData(prev => ({
        ...prev,
        schemeID: val,
        fundPurpose: picked?.fundPurpose || 'GENERAL'
      }));
      return;
    }
    setFormData(prev => ({ ...prev, [name]: val }));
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

  const resetForm = () => {
    setFormData({
      branchID: initialBranchId,
      investmentInstitutionID: 0,
      schemeID: 0,
      oldInvestmentNo: '1',
      depositReceiptNo: '',
      investmentDate: activeBusinessDate,
      principalAmount: 0,
      numberOfShares: 10,
      faceValuePerShare: 100,
      accruedInterestTillMigration: 0,
      nomineeName: '',
      nomineeRelation: '',
      remarks: '',
      fundPurpose: 'GENERAL',
      paymentMode: 'Bank',
      bankLedgerID: 0,
      referenceNo: '',
    });
    fetchNextAccountNo(initialBranchId, 0);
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
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!formData.investmentInstitutionID) {
      setError('कृपया गुंतवणूक संस्था किंवा बँक निवडा.');
      return;
    }
    if (!formData.schemeID) {
      setError('कृपया गुंतवणूक योजना निवडा.');
      return;
    }
    if (duplicateOldInvestment) {
      const dupMsg = `⚠️ हा जुना गुंतवणूक खाते क्र. या योजनेत आधीच खाते क्र. ${duplicateOldInvestment.investmentNo} साठी नोंदवलेला आहे!`;
      setError(dupMsg);
      alert(dupMsg);
      return;
    }
    if (!formData.investmentDate || !isValidIsoDate(formData.investmentDate)) {
      setError('कृपया वैध मूळ गुंतवणूक / पावती तारीख निवडा (वर्ष ४ अंकी असणे आवश्यक आहे, उदा. 31/03/2026).');
      return;
    }
    if (!isShareMode && (!calcData.maturityDate || !isValidIsoDate(calcData.maturityDate))) {
      setError('मुदतपूर्ती तारीख अवैध आहे. कृपया गुंतवणूक तारीख व योजना पुन्हा तपासा.');
      return;
    }
    if (formData.principalAmount <= 0) {
      setError('कृपया वैध गुंतवणूक रक्कम प्रविष्ट करा.');
      return;
    }
    if (formData.paymentMode === 'Bank' && (!formData.bankLedgerID || Number(formData.bankLedgerID) <= 0)) {
      setError('बँक व्यवहारासाठी बँक जी.एल. खाते (Bank GL Account) निवडणे बंधनकारक आहे.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        branchID: resolveBranchIdOrFallback(user, formData.branchID, globalBranchId),
        financialYearID: 1,
        investmentInstitutionID: Number(formData.investmentInstitutionID),
        schemeID: Number(formData.schemeID),
        investmentNo: '',
        oldInvestmentNo: formData.oldInvestmentNo?.trim() || null,
        depositReceiptNo: formData.depositReceiptNo?.trim() || (isShareMode ? 'SHARE-CERT' : 'FDR'),
        investmentDate: formData.investmentDate,
        principalAmount: parseFloat(formData.principalAmount.toString()) || 0,
        interestRate: calcData.interestRate,
        maturityDate: isShareMode ? formData.investmentDate : calcData.maturityDate,
        expectedMaturityAmount: Math.round(calcData.expectedMaturityAmount || formData.principalAmount),
        accruedInterestTillMigration: 0,
        bookValue: parseFloat(formData.principalAmount.toString()) || 0,
        isLegacyAccount: false,
        nomineeName: formData.nomineeName?.trim() || null,
        nomineeRelation: formData.nomineeRelation?.trim() || null,
        remarks: formData.remarks?.trim() || (isShareMode ? 'नवीन शेअर्स भांडवल गुंतवणूक' : 'नवीन बँक मुदत ठेव गुंतवणूक'),
        fundPurpose: formData.fundPurpose || 'GENERAL',
        paymentMode: formData.paymentMode || 'Bank',
        bankLedgerID: formData.paymentMode === 'Bank' ? Number(formData.bankLedgerID) : null,
        referenceNo: formData.referenceNo?.trim() || null,
        status: 'Active'
      };

      const response = await axios.post(`${API_URL}/InvestmentAccounts`, payload);
      const invNo = String(response.data?.investmentNo || '');
      const investedAmt = Number(payload.principalAmount || 0);
      setSaveSuccessModal({
        title: 'गुंतवणूक खाते उघडले!',
        subtitle: response.data?.message || 'गुंतवणूक खाते यशस्वीरीत्या उघडले!',
        badges: invNo ? [{ label: 'खाते क्र.', value: invNo, tone: 'emerald' }] : undefined,
        amountLabel: investedAmt > 0 ? 'गुंतवणूक रक्कम' : undefined,
        amountValue: investedAmt > 0 ? `₹${investedAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : undefined,
      });
      resetForm();
      fetchAccounts();
    } catch (err: any) {
      let errorMsg = 'गुंतवणूक खाते उघडताना त्रुटी आली.';
      if (typeof err.response?.data === 'string' && err.response.data.trim()) {
        errorMsg = err.response.data;
      } else if (err.response?.data?.message) {
        errorMsg = err.response.data.message;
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

  const handleDeleteAccount = async (id: number, invNo: string) => {
    if (!window.confirm(`तुम्हाला खरोखर गुंतवणूक खाते '${invNo}' हटवायचे आहे का?`)) return;
    try {
      await axios.delete(`${API_URL}/InvestmentAccounts/${id}`);
      setSaveSuccessModal({
        title: 'गुंतवणूक खाते हटवले!',
        subtitle: `गुंतवणूक खाते '${invNo}' यशस्वीरीत्या हटवले.`,
        badges: invNo ? [{ label: 'खाते क्र.', value: invNo, tone: 'slate' }] : undefined,
      });
      fetchAccounts();
    } catch (err: any) {
      setError(typeof err.response?.data === 'string' ? err.response.data : 'खाते हटवताना त्रुटी.');
    }
  };

  const handleExportExcel = () => {
    if (accounts.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
    const rows = accounts.map((a, idx) => {
      const isShare = a.investmentType === 'Share' || a.durationMonths === 0;
      return {
        'अ.क्र.': idx + 1,
        'खाते क्रमांक': a.oldInvestmentNo ? `${a.investmentNo} [जुना क्र: ${a.oldInvestmentNo}]` : a.investmentNo,
        'जुना गुंतवणूक खाते क्र.': a.oldInvestmentNo || '-',
        'पावती / दाखला क्र.': a.depositReceiptNo || '-',
        'संस्था / बँक': a.institutionName || '-',
        'योजना': a.schemeName || '-',
        'वर्गवारी': isShare ? 'शेअर्स भांडवल' : 'मुदत ठेव',
        'गुंतवणूक तारीख': a.investmentDate?.split('T')[0] || '-',
        'मुद्दल रक्कम ₹': a.principalAmount,
        'व्याजदर / दर्शनी मूल्य': isShare ? `₹${a.interestRate}` : `${a.interestRate}%`,
        'मुदतपूर्ती तारीख': isShare ? 'कायमस्वरूपी' : (a.maturityDate?.split('T')[0] || '-'),
        'अपेक्षित मुदतपूर्ती ₹': a.expectedMaturityAmount,
        'पुस्तकी मूल्य ₹': a.bookValue,
        'स्थिती': a.status === 'Active' ? 'सक्रिय' : a.status
      };
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'InvestmentAccounts');
    XLSX.writeFile(wb, `Investment_Accounts_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const formatDate = (dateStr: any) => {
    if (!dateStr) return '-';
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? '-' : d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  };

  const formatCurrency = (n: number) => n?.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) || '0.00';

  // KPI Calculations
  const activeAccounts = accounts.filter(a => a.status === 'Active');
  const totalDepositAmt = activeAccounts.filter(a => a.investmentType === 'Deposit' || a.durationMonths > 0).reduce((acc, a) => acc + (a.principalAmount || 0), 0);
  const totalShareAmt = activeAccounts.filter(a => a.investmentType === 'Share' || a.durationMonths === 0).reduce((acc, a) => acc + (a.principalAmount || 0), 0);
  const closedCount = accounts.filter(a => a.status === 'Matured' || a.status === 'Closed' || a.status === 'Renewed').length;

  const filteredAccountsList = accounts.filter(a => {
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

  const labelClass = 'block text-[11px] font-bold text-gray-700 mb-0.5';
  const inputClass = 'w-full text-[11px] border border-gray-300 rounded-sm px-2 py-1 focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none bg-white text-gray-900 font-medium transition duration-150 h-[28px]';

  return (
    <div className="p-2 sm:p-3 max-w-6xl mx-auto min-h-screen flex flex-col bg-slate-50 text-[11px] font-sans">
      
      {/* Top Sleek CBS Header Banner */}
      <div className="bg-white px-3.5 py-2.5 rounded-sm shadow-xs border border-gray-200 border-b-2 border-primary mb-3 flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shadow-2xs">
            <Briefcase size={18} className="stroke-[2.5]" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-gray-900 tracking-tight flex items-center gap-2">
              <span>नवीन गुंतवणूक खाते उघडणे</span>
              <span className="text-[10px] font-semibold text-primary font-mono hidden sm:inline">(New Investment Account Opening)</span>
            </h1>
            <p className="text-[11px] text-gray-500 font-medium">
              बँकांमधील नवीन मुदत ठेवी (Term Deposits) व सहकारी संस्थांच्या शेअर्स भांडवलाची अधिकृत नोंदणी
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={resetForm}
            className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-sm text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="नवीन फॉर्म रिकामा करा"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>नवीन फॉर्म</span>
          </button>

          {/* VIEW LIST BUTTON -> Opens Pop-up List Modal */}
          <button
            type="button"
            onClick={() => {
              fetchAccounts();
              setShowListModal(true);
            }}
            className="px-3.5 py-1.5 bg-primary hover:opacity-90 text-white rounded-sm text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
            title="नोंदवलेली सर्व गुंतवणूक खाती पहा"
          >
            <Layers className="w-4 h-4" />
            <span>📋 नोंदवलेली गुंतवणूक खाती पहा ({accounts.length})</span>
          </button>

          {onClose && <CbsFormCloseButton onClose={onClose} variant="light" />}
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-primary/10 text-primary border border-primary/20 rounded">
            <Landmark className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">मुदत ठेव गुंतवणूक (Deposits)</div>
            <div className="text-sm font-black text-gray-900">₹{formatCurrency(totalDepositAmt)}</div>
          </div>
        </div>

        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-orange-50 text-[#9A3412] border border-amber-200 rounded">
            <PieChart className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">शेअर्स भांडवल गुंतवणूक (Shares)</div>
            <div className="text-sm font-black text-[#5A1A14]">₹{formatCurrency(totalShareAmt)}</div>
          </div>
        </div>

        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
            <CheckCircle className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">सक्रिय खाती (Active Accounts)</div>
            <div className="text-sm font-black text-emerald-800">{activeAccounts.length}</div>
          </div>
        </div>

        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-amber-50 text-amber-700 border border-amber-200 rounded">
            <Clock className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">मुदतपूर्ण / बंद खाती</div>
            <div className="text-sm font-black text-amber-800">{closedCount}</div>
          </div>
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

      {/* MAIN SINGLE UNIFIED ENTRY FORM */}
      <div 
        ref={formContainerRef}
        className="bg-white p-3.5 sm:p-4 rounded-sm shadow-xs border border-gray-200 space-y-3"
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
                  {isShareMode ? '📊 शेअर्स भांडवल गुंतवणूक' : '🏛️ बँक मुदत ठेव गुंतवणूक'}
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
                <div className="flex items-center justify-between mb-0.5">
                  <label className="text-[11px] font-bold text-gray-700">
                    गुंतवणूक संस्था / बँक <span className="text-red-500">*</span>
                  </label>
                  <a
                    href="?page=settings&category=schemes&sub=inv-institution-sub"
                    className="text-[9px] font-bold text-primary hover:underline"
                    title="नवीन संस्था नोंदणी"
                  >
                    + नवीन संस्था
                  </a>
                </div>
                <SearchableSelect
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
                <div className="flex items-center justify-between mb-0.5">
                  <label className="text-[11px] font-bold text-gray-700">
                    गुंतवणूक योजना <span className="text-red-500">*</span>
                  </label>
                  <a
                    href="?page=settings&category=schemes&sub=inv-scheme-sub"
                    className="text-[9px] font-bold text-primary hover:underline"
                    title="नवीन योजना जोडा"
                  >
                    + नवीन योजना
                  </a>
                </div>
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
              </div>

              <div>
                <div className="flex items-center justify-between !mb-0.5">
                  <label className={labelClass}>
                    गुंतवणूक / पावती तारीख <span className="text-red-500">*</span>
                  </label>
                  <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-700 bg-emerald-50 px-1 py-0.2 rounded border border-emerald-200">
                    <Lock size={9} /> लॉक
                  </span>
                </div>
                <CbsDateInput 
                  name="investmentDate" 
                  value={formData.investmentDate || activeBusinessDate} 
                  onChange={handleChange} 
                  min="1980-01-01"
                  max="2099-12-31"
                  required
                  disabled
                  readOnly
                  className={`${inputClass} bg-slate-100 cursor-not-allowed select-none text-slate-800 font-bold`} 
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

            {/* Auto 14-Digit Account No & Old/Legacy Investment Account No */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5 pt-2 border-t border-gray-100">
              <div>
                <div className="flex items-center justify-between mb-0.5">
                  <label className="text-[11px] font-bold text-gray-700">
                    नवीन गुंतवणूक खाते क्र. (CBS 14-Digit)
                  </label>
                  <span className="text-[9px] bg-emerald-100 text-emerald-800 border border-emerald-300 px-1.5 py-0.2 rounded font-bold">
                    ऑटो
                  </span>
                </div>
                <input
                  type="text"
                  readOnly
                  value={auto14DigitAccountNo || 'लोड होत आहे...'}
                  className={`${inputClass} font-mono font-bold bg-slate-100 text-primary cursor-not-allowed`}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-0.5">
                  <label className="text-[11px] font-bold text-gray-700">
                    जुना गुंतवणूक खाते क्र. (Old Inv. No)
                  </label>
                  <span className="text-[9px] bg-amber-100 text-amber-800 border border-amber-300 px-1.5 py-0.2 rounded font-bold">
                    ⚡ स्वयं-सुचवलेला (Auto) | बदल करता येईल
                  </span>
                </div>
                <input
                  type="text"
                  name="oldInvestmentNo"
                  value={formData.oldInvestmentNo}
                  onChange={handleChange}
                  placeholder="उदा. 1 / INV-101"
                  className={`${inputClass} font-mono font-bold ${
                    duplicateOldInvestment
                      ? 'border-rose-500 bg-rose-50 text-rose-900'
                      : 'border-amber-300 bg-amber-50/30 text-slate-900'
                  }`}
                />
                {duplicateOldInvestment && (
                  <p className="text-[10px] text-rose-600 font-bold mt-0.5">
                    ⚠️ हा जुना गुंतवणूक खाते क्र. या योजनेत आधीच खाते क्र. {duplicateOldInvestment.investmentNo} साठी नोंदवलेला आहे!
                  </p>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="text-[11px] font-bold text-gray-700 block mb-0.5">
                  निधी गुंतवणूक उद्देश (नियामक मंडळ MIS वर्गीकरण)
                </label>
                <select
                  name="fundPurpose"
                  value={formData.fundPurpose}
                  onChange={handleChange}
                  className={inputClass}
                >
                  <option value="GENERAL">सर्वसाधारण / SLR तरल गुंतवणूक (General Investment)</option>
                  <option value="RESERVE_FUND">राखीव निधीची स्वतंत्र गुंतवणूक (Statutory Reserve Fund)</option>
                  <option value="BUILDING_FUND">इमारत निधीची स्वतंत्र गुंतवणूक (Building Fund)</option>
                  <option value="OTHER_FUND">इतर राखीव निधी गुंतवणूक (Other Earmarked Fund)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Section 2: DYNAMIC AMOUNT & CERTIFICATE DETAILS (Deposit vs Share) */}
          {!isShareMode ? (
            /* DEPOSIT INVESTMENT PARAMETERS */
            <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
              <div className="flex items-center justify-between border-b border-gray-200 pb-1.5">
                <div className="flex items-center gap-1.5">
                  <Percent className="w-4 h-4 text-primary" />
                  <h2 className="text-xs font-bold text-primary">२. मुदत ठेव तपशील व पावती क्रमांक (Deposit Details & Receipt No)</h2>
                </div>
                <span className="text-[10px] text-gray-500">बँक मुदत ठेव पावती</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
                <div>
                  <label className={labelClass}>
                    मुद्दल ठेव रक्कम (Principal ₹) <span className="text-red-500">*</span>
                  </label>
                  <input
                    ref={principalInputRef}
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
                    ठेव पावती क्रमांक (FDR / Receipt No) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    name="depositReceiptNo"
                    value={formData.depositReceiptNo}
                    onChange={handleChange}
                    required
                    placeholder="उदा. FDR/2026/8945"
                    className={`${inputClass} font-mono font-bold text-purple-900`}
                  />
                </div>

                <div>
                  <label className={labelClass}>वारसदार नाव (Nominee Name)</label>
                  <input
                    type="text"
                    name="nomineeName"
                    value={formData.nomineeName}
                    onChange={handleChange}
                    placeholder="उदा. राहुल शिंदे"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className={labelClass}>वारसदार नाते (Nominee Relation)</label>
                  <input
                    type="text"
                    name="nomineeRelation"
                    value={formData.nomineeRelation}
                    onChange={handleChange}
                    placeholder="उदा. मुलगा / पत्नी"
                    className={inputClass}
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
                      <span className="font-bold text-[#5A1A14] font-mono">{formatDate(calcData.maturityDate)}</span>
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
            /* SHARE CAPITAL INVESTMENT PARAMETERS */
            <div className="bg-orange-50/40 p-3.5 rounded-sm border border-amber-200 border-t-2 border-[#7C2418] space-y-2.5 animate-in fade-in duration-200">
              <div className="flex items-center justify-between border-b border-amber-200 pb-1.5">
                <div className="flex items-center gap-1.5">
                  <Coins className="w-4 h-4 text-[#7C2418]" />
                  <h2 className="text-xs font-bold text-[#5A1A14]">२. शेअर्स संख्या व दाखला क्रमांक (Shares Quantity & Certificate Details)</h2>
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
                    placeholder="उदा. 50"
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
                    एकूण गुंतवणूक भांडवल (Total Amount ₹) <span className="text-red-500">*</span>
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
                  <label className={labelClass}>लाभांश प्राप्ती नोंद</label>
                  <div className="px-2 py-1 bg-white border border-amber-200 rounded-sm h-[28px] flex items-center gap-1.5 text-[11px] text-[#5A1A14] font-bold">
                    <TrendingUp className="w-3.5 h-3.5 text-[#9A3412]" />
                    <span>वार्षिक सर्वसाधारण सभेच्या (AGM) ठरावानुसार लाभांश जमा केला जाईल.</span>
                  </div>
                </div>

                <div>
                  <label className={labelClass}>शेरा / ठराव संदर्भ (Remarks)</label>
                  <input
                    type="text"
                    name="remarks"
                    value={formData.remarks}
                    onChange={handleChange}
                    placeholder="उदा. मासिक सभा ठराव क्र. ४ नुसार शेअर्स खरेदी"
                    className={inputClass}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Section 3: Payment Mode & Bank GL Account */}
          <div className="bg-amber-50/40 p-3.5 rounded-sm border border-amber-200 border-t-2 border-[#7C2418] space-y-2.5">
            <div className="flex items-center justify-between border-b border-amber-200 pb-1.5">
              <div className="flex items-center gap-1.5">
                <Landmark className="w-4 h-4 text-[#7C2418]" />
                <h2 className="text-xs font-bold text-[#4A1410]">
                  ३. रक्कम अदा / व्यवहार पद्धत (Payment Mode & GL Account)
                </h2>
              </div>
              <span className="text-[10px] bg-amber-100 text-[#5A1A14] font-bold px-2 py-0.5 rounded border border-amber-300">
                Payment Voucher (Cr)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5 items-start">
              <div>
                <label className={labelClass}>
                  व्यवहार पद्धत (Payment Mode) <span className="text-red-500">*</span>
                </label>
                <select
                  name="paymentMode"
                  value={formData.paymentMode}
                  onChange={handleChange}
                  className={`${inputClass} font-bold text-[#4A1410] border-amber-300`}
                >
                  <option value="Bank">🏦 बँक खाते (Bank Account)</option>
                  <option value="Cash">💵 रोख (Cash)</option>
                </select>
              </div>

              {formData.paymentMode === 'Bank' ? (
                <>
                  <div className="sm:col-span-2">
                    <BankLedgerSelect
                      value={formData.bankLedgerID}
                      onChange={(id) => setFormData(prev => ({ ...prev, bankLedgerID: id }))}
                      showCountBadge
                    />
                  </div>
                  <div>
                    <label className={labelClass}>
                      धनादेश / UTR / संदर्भ क्र. (Cheque / UTR Ref No.)
                    </label>
                    <input
                      type="text"
                      name="referenceNo"
                      value={formData.referenceNo}
                      onChange={handleChange}
                      placeholder="उदा. CHQ-452109 / UTR..."
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                </>
              ) : (
                <div className="sm:col-span-3 flex items-center gap-2 px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-sm text-[11px] font-bold text-emerald-900 mt-4">
                  <CheckCircle className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>गुंतवणूक रक्कम शाखेच्या मुख्य रोख खात्यातून (Branch Cash GL Account) खर्च (Credit) नोंदवली जाईल.</span>
                </div>
              )}
            </div>
          </div>

          {/* Section 4: Action Buttons */}
          <div className="pt-2 flex justify-end gap-2 border-t border-gray-200">
            <button
              type="button"
              onClick={resetForm}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-sm text-xs border border-slate-300 cursor-pointer shadow-2xs flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>रद्द करा (Reset)</span>
            </button>

            <button
              type="submit"
              disabled={saving}
              className={`px-6 py-2 ${
                isShareMode ? 'bg-[#7C2418] hover:bg-[#5A1A14]' : 'bg-primary hover:opacity-90'
              } text-white font-bold rounded-sm text-xs shadow-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-all`}
            >
              <Save className="w-4 h-4" />
              <span>
                {saving
                  ? 'खाते उघडत आहे...'
                  : isShareMode
                  ? 'शेअर्स गुंतवणूक खाते उघडा (Open Share Account)'
                  : 'मुदत ठेव खाते उघडा (Open Term Deposit Account)'}
              </span>
            </button>
          </div>

        </form>
      </div>

      {/* ========================================================================= */}
      {/* POP-UP MODAL: REGISTERED INVESTMENT ACCOUNTS LIST                         */}
      {/* ========================================================================= */}
      {showListModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-md shadow-2xl border border-gray-300 max-w-[97vw] xl:max-w-[1460px] w-full max-h-[92vh] flex flex-col overflow-hidden">
            
            {/* Modal Header */}
            <div className="bg-primary text-white px-4 py-2.5 flex justify-between items-center shrink-0 border-b border-primary/20">
              <div className="flex items-center gap-2">
                <Briefcase className="w-5 h-5 text-white" />
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <span>नोंदवलेली गुंतवणूक खाती यादी (Investment Accounts Register)</span>
                  <span className="bg-white/20 text-white text-[10px] px-2 py-0.5 rounded-full font-mono">
                    {filteredAccountsList.length} खाती
                  </span>
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowListModal(false)}
                className="text-white/80 hover:text-white hover:bg-white/10 p-1 rounded-sm transition-colors cursor-pointer"
                title="बंद करा (Close)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Filter Toolbar */}
            <div className="p-2.5 bg-slate-50 border-b border-gray-200 flex flex-wrap justify-between items-center gap-2 shrink-0">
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

                {/* Filter Tabs */}
                <div className="flex items-center bg-white border border-gray-300 rounded-sm p-0.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setFilterType('All')}
                    className={`px-2.5 py-0.5 rounded-xs transition-colors cursor-pointer ${
                      filterType === 'All' ? 'bg-primary text-white' : 'text-gray-600 hover:bg-slate-100'
                    }`}
                  >
                    सर्व ({accounts.length})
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
                disabled={accounts.length === 0}
                className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-3 py-1 rounded-sm text-xs font-bold transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer"
                title="एक्सेल फाइल डाउनलोड करा"
              >
                <FileSpreadsheet size={13} />
                <span>एक्सेल एक्सपोर्ट (.xlsx)</span>
              </button>
            </div>

            {/* Modal Table Content */}
            <div className="flex-1 overflow-auto p-2 bg-slate-100">
              <div className="bg-white rounded-sm shadow-xs border border-gray-200 overflow-hidden">
                <table className="w-full text-left border-collapse text-[11px] leading-tight">
                  <thead className="bg-[#5A1A14] sticky top-0 shadow-2xs text-amber-50 font-bold border-b border-amber-400/30">
                    <tr>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-center w-10 whitespace-nowrap">#</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-left whitespace-nowrap">खाते क्रमांक</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-left whitespace-nowrap">पावती / दाखला क्र.</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-left whitespace-nowrap">संस्था / बँक</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-left whitespace-nowrap">योजना</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-center whitespace-nowrap">गुंतवणूक तारीख</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-right whitespace-nowrap">मुद्दल रक्कम ₹</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-center whitespace-nowrap">व्याज / दर्शनी मूल्य</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-center whitespace-nowrap">मुदतपूर्ती तारीख</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-right whitespace-nowrap">मुदतपूर्ती रक्कम ₹</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-center whitespace-nowrap">स्थिती</th>
                      <th className="px-2 py-1.5 text-center w-14 whitespace-nowrap">कृती</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100 text-[11px] bg-white">
                    {loading ? (
                      <tr>
                        <td colSpan={12} className="px-6 py-10 text-center text-gray-500 font-bold">
                          डेटा लोड होत आहे...
                        </td>
                      </tr>
                    ) : filteredAccountsList.length === 0 ? (
                      <tr>
                        <td colSpan={12} className="px-6 py-10 text-center text-gray-400 font-bold">
                          कोणतेही गुंतवणूक खाते सापडले नाही.
                        </td>
                      </tr>
                    ) : (
                      filteredAccountsList.map((a: any, idx: number) => {
                        const isShare = a.investmentType === 'Share' || a.durationMonths === 0;
                        return (
                          <tr key={a.investmentAccountID || idx} className="hover:bg-primary/5 transition-colors">
                            <td className="px-2 py-1 border-r border-gray-200 text-center text-gray-500 align-middle">{idx + 1}</td>
                            <td className="px-2 py-1 border-r border-gray-200 font-mono font-bold text-primary align-middle">
                              <div>{a.investmentNo}</div>
                              {a.oldInvestmentNo && (
                                <div className="text-[10px] text-amber-700 font-bold">
                                  [जुना क्र: {a.oldInvestmentNo}]
                                </div>
                              )}
                            </td>
                            <td className="px-2 py-1 border-r border-gray-200 font-mono font-bold text-purple-900 align-middle">{a.depositReceiptNo || '-'}</td>
                            <td className="px-2 py-1 border-r border-gray-200 font-medium text-gray-900 align-middle">{a.institutionName}</td>
                            <td className="px-2 py-1 border-r border-gray-200 text-gray-700 align-middle">
                              <div>{a.schemeName}</div>
                              <span className={`inline-block text-[9px] font-bold px-1 rounded border mt-0.5 ${
                                isShare ? 'bg-orange-50 text-[#7C2418] border-amber-200' : 'bg-amber-50 text-[#7C2418] border-amber-200'
                              }`}>
                                {isShare ? 'शेअर्स' : 'मुदत ठेव'}
                              </span>
                            </td>
                            <td className="px-2 py-1 border-r border-gray-200 text-center text-gray-700 align-middle">{formatDate(a.investmentDate)}</td>
                            <td className="px-2 py-1 border-r border-gray-200 text-right font-bold text-emerald-800 font-mono align-middle">
                              ₹{formatCurrency(a.principalAmount)}
                            </td>
                            <td className="px-2 py-1 border-r border-gray-200 text-center font-bold font-mono align-middle">
                              {isShare ? `₹${a.interestRate}` : `${a.interestRate}%`}
                            </td>
                            <td className="px-2 py-1 border-r border-gray-200 text-center text-gray-700 align-middle">
                              {isShare ? <span className="text-gray-400 font-medium">कायमस्वरूपी</span> : formatDate(a.maturityDate)}
                            </td>
                            <td className="px-2 py-1 border-r border-gray-200 text-right font-mono font-bold text-gray-900 align-middle">
                              ₹{formatCurrency(a.expectedMaturityAmount || a.principalAmount)}
                            </td>
                            <td className="px-2 py-1 border-r border-gray-200 text-center align-middle">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                a.status === 'Active' ? 'bg-emerald-50 text-emerald-700 border-emerald-300' : 'bg-rose-50 text-rose-700 border-rose-300'
                              }`}>
                                {a.status === 'Active' ? 'सक्रिय' : a.status}
                              </span>
                              {a.isLegacyAccount && (
                                <span className="ml-1 text-[9px] bg-amber-50 text-amber-800 border border-amber-300 px-1 rounded">
                                  स्थलांतर
                                </span>
                              )}
                            </td>
                            <td className="px-2 py-1 text-center align-middle">
                              <button
                                type="button"
                                onClick={() => handleDeleteAccount(a.investmentAccountID, a.investmentNo)}
                                className="px-1.5 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-800 rounded text-[10px] font-bold border border-rose-300 cursor-pointer"
                                title="खाते हटवा"
                              >
                                <Trash2 size={12} />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-2.5 bg-slate-50 border-t border-gray-200 flex justify-between items-center text-xs shrink-0">
              <span className="text-gray-500 font-medium">
                टीप: मुदत ठेवींची मुदतपूर्ती 'मुदतपूर्ती / परतावा दावा' मधून करता येईल.
              </span>
              <button
                type="button"
                onClick={() => setShowListModal(false)}
                className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-sm text-xs font-bold transition-all cursor-pointer"
              >
                बंद करा (Close)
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

export default InvestmentAccountOpening;
