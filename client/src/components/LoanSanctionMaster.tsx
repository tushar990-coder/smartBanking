import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import {
  Award,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Search,
  Layers,
  Printer,
  Calculator,
  XCircle,
  PauseCircle,
  ArrowRight,
  RotateCcw,
  FileSpreadsheet,
  X,
  Calendar,
  UserCheck,
  Landmark,
  Percent,
  FileCheck,
  FileText,
  Plus,
  Sparkles,
  Camera,
  Image as ImageIcon,
  ZoomIn,
  RefreshCw,
  Save
} from 'lucide-react';
import SearchableSelect from './SearchableSelect';
import CustomerSearchSelect from './common/CustomerSearchSelect';
import CbsDateInput from './common/CbsDateInput';
import DepositCollateralSelectorModal from './DepositCollateralSelectorModal';
import LoanSanctionLetterPrintModal from './LoanSanctionLetterPrintModal';
import { useAuth } from '../context/AuthContext';
import { getCachedMasterData } from '../utils/apiCache';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser, resolveWriteBranchId } from '../utils/branchAccess';

interface LoanSanctionMasterProps {
  draftApplication?: any;
  passingApplicationId?: number;
  isReadOnly?: boolean;
  onProceedToDisbursement?: (sanctionedApp: any) => void;
  onBackToApplication?: (app?: any) => void;
  onNavigate?: (tab: string, params?: any) => void;
}

interface GoldLoanItem {
  id: string;
  itemName: string;
  purity: string;
  quantity: number;
  grossWeight: number;
  netWeight: number;
  ratePerGram: number;
  valuationAmount: number;
  remarks: string;
  imagePath?: string | null;
  valuerName?: string;
  valuerValuation?: number;
  valuationReceiptNo?: string;
  valuationDate?: string;
}

const SanctionAuthorities = [
  'संचालक मंडळ सभा',
  'कर्ज उपसमिती',
  'अध्यक्ष / मानद सचिव अधिकार',
  'शाखा व्यवस्थापक अधिकार'
];

const InstallmentFrequencies = [
  'साप्ताहिक',
  'मासिक',
  'त्रैमासिक',
  'सहामाही',
  'वार्षिक'
];

const formatDateSafe = (dateVal: any): string => {
  if (!dateVal) return '-';
  const d = new Date(dateVal);
  if (!isNaN(d.getTime())) {
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  return String(dateVal);
};

const computeCalculatedInstallment = (
  P: number,
  ratePerYear: number,
  n: number,
  frequency: string,
  durationMonths: number,
  rateObj?: any
) => {
  if (P <= 0 || ratePerYear <= 0 || n <= 0) return 0;

  let freqDivisor = 12;
  let stepMonths = 1;
  const isWeekly = frequency === 'साप्ताहिक';
  if (isWeekly) {
    freqDivisor = 52;
    stepMonths = 0;
  } else if (frequency === 'त्रैमासिक') {
    freqDivisor = 4;
    stepMonths = 3;
  } else if (frequency === 'सहामाही') {
    freqDivisor = 2;
    stepMonths = 6;
  } else if (frequency === 'वार्षिक') {
    freqDivisor = 1;
    stepMonths = 12;
  }

  const calcMethod = rateObj?.interestCalculationMethod || 'Reducing (घटती पद्धत)';
  const instType = rateObj?.loanInstallmentType || 'समान हप्ता';

  if (instType.includes('व्याजवरती') || instType.toLowerCase().includes('interest only') || instType.toLowerCase().includes('bullet')) {
    const r = (ratePerYear / 100) / freqDivisor;
    return Math.round(P * r);
  } else if (calcMethod.includes('Flat') || calcMethod.includes('फ्लॅट') || instType.includes('फ्लॅट')) {
    const totalMonths = durationMonths > 0 ? durationMonths : (isWeekly ? Math.max(1, Math.ceil(n / 4.33)) : n * stepMonths);
    const totalInterest = (P * ratePerYear * (totalMonths / 12)) / 100;
    return Math.round((P + totalInterest) / n);
  } else if (calcMethod.includes('Reducing') && (instType === 'समान मुद्दल' || instType === 'कर्जावरती' || instType.includes('मुद्दल') || instType.includes('कर्जावर'))) {
    return Math.round(P / n);
  } else {
    const r = (ratePerYear / 100) / freqDivisor;
    if (r === 0) return Math.round(P / n);
    return Math.round((P * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1));
  }
};

const LoanSanctionMaster: React.FC<LoanSanctionMasterProps> = ({
  draftApplication,
  passingApplicationId,
  isReadOnly,
  onProceedToDisbursement,
  onBackToApplication,
  onNavigate
}) => {
  const { user, globalBranchId } = useAuth();
  const isHO = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const initialBranchId = resolveWriteBranchId(user, globalBranchId);
  const activeBusinessDate = user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0];

  const queryParams = new URLSearchParams(window.location.search);
  const voucherIdFromUrl = queryParams.get('voucherId');
  const isPassingMode = Boolean(isReadOnly || queryParams.get('passingMode') === 'true');

  const [selectedBranchId, setSelectedBranchId] = useState<number>(initialBranchId);
  const [pendingQueue, setPendingQueue] = useState<any[]>([]);
  const [selectedApp, setSelectedApp] = useState<any | null>(null);
  const [appraisal, setAppraisal] = useState<any | null>(null);
  const [loadingQueue, setLoadingQueue] = useState<boolean>(false);
  const [loadingAppraisal, setLoadingAppraisal] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [success, setSuccess] = useState<string>('');

  const [customers, setCustomers] = useState<any[]>(() => {
    const cached = getCachedMasterData<any[]>('/api/Customers?lightweight=true') || getCachedMasterData<any[]>('/api/Customers');
    return Array.isArray(cached)
      ? cached.filter((m: any) => {
          const st = String(m.status || '').trim().toLowerCase();
          return st !== 'closed' && st !== 'inactive' && st !== 'बंद';
        })
      : [];
  });
  const [branches, setBranches] = useState<any[]>(() => getCachedMasterData<any[]>('/api/Branches') || []);
  const [loanRates, setLoanRates] = useState<any[]>(() => getCachedMasterData<any[]>('/api/LoanRates') || []);
  const [securityTypes, setSecurityTypes] = useState<any[]>(() => {
    const cached = getCachedMasterData<any[]>('/api/SecurityTypes');
    return Array.isArray(cached) ? cached.filter((s: any) => s.isActive) : [];
  });

  // Live Guarantor & Director Summaries + Detail Modals
  const [guarantor1Summary, setGuarantor1Summary] = useState<any | null>(null);
  const [guarantor2Summary, setGuarantor2Summary] = useState<any | null>(null);
  const [selectedGuarantorForModal, setSelectedGuarantorForModal] = useState<any | null>(null);
  const [directorSummary, setDirectorSummary] = useState<any | null>(null);
  const [selectedDirectorForModal, setSelectedDirectorForModal] = useState<any | null>(null);

  // Deposit Collateral, Quick-Add Security Type & Gold Loan Collateral States
  const [showDepositModal, setShowDepositModal] = useState<boolean>(false);
  const [depositCollaterals, setDepositCollaterals] = useState<any[]>([]);
  const [showAddSecurityModal, setShowAddSecurityModal] = useState<boolean>(false);
  const [newSecurityTypeName, setNewSecurityTypeName] = useState<string>('');
  const [addingSecurityType, setAddingSecurityType] = useState<boolean>(false);
  const [addSecurityError, setAddSecurityError] = useState<string>('');

  const [showGoldModal, setShowGoldModal] = useState<boolean>(false);
  const [goldItems, setGoldItems] = useState<GoldLoanItem[]>([]);
  const [editingGoldId, setEditingGoldId] = useState<string | null>(null);
  const [goldForm, setGoldForm] = useState<{
    itemName: string;
    purity: string;
    quantity: number | string;
    grossWeight: number | string;
    netWeight: number | string;
    ratePerGram: number | string;
    valuationAmount: number | string;
    remarks: string;
    imagePath?: string | null;
    valuerName: string;
    valuerValuation: number | string;
    valuationReceiptNo: string;
    valuationDate: string;
  }>({
    itemName: 'सोन्याची साखळी (Chain)',
    purity: '22K (91.6%)',
    quantity: 1,
    grossWeight: '',
    netWeight: '',
    ratePerGram: 0,
    valuationAmount: '',
    remarks: '',
    imagePath: '',
    valuerName: '',
    valuerValuation: '',
    valuationReceiptNo: '',
    valuationDate: activeBusinessDate
  });
  const [ornamentNames, setOrnamentNames] = useState<string[]>([
    'सोन्याची साखळी (Chain)',
    'सोन्याची अंगठी (Ring)',
    'सोन्याचे पाटल्या / बांगड्या (Bangles)',
    'सोन्याचा हार / नेकलेस (Necklace)',
    'सोन्याचे मंगलसूत्र (Mangalsutra)',
    'सोन्याची वेढणी / नाणे (Coin/Bar)',
    'सोन्याचे झुमके / कानातील (Earrings)',
    'सोन्याचे तोडे / गोफ (Tode / Goph)',
    'सोन्याची बोरमाळ (Bormal)',
    'सोन्याची नथ (Nath)',
    'सोन्याचा कंबरपट्टा (Kambarpatta)',
    'सोन्याचे बाजुबंद (Bajuband)',
    'सोन्याचे पदक / पेंडंट (Pendant)',
    'इतर सुवर्ण अलंकार (Other Ornaments)'
  ]);
  const [showCustomItemInput, setShowCustomItemInput] = useState<boolean>(false);
  const [customItemText, setCustomItemText] = useState<string>('');
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [isCameraActive, setIsCameraActive] = useState<boolean>(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState<boolean>(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [previewImageModal, setPreviewImageModal] = useState<string | null>(null);

  // Lazy Register Modal State
  const [showRegisterModal, setShowRegisterModal] = useState<boolean>(false);
  const [registerList, setRegisterList] = useState<any[]>([]);
  const [registerLoading, setRegisterLoading] = useState<boolean>(false);
  const [registerStatusTab, setRegisterStatusTab] = useState<string>('All');
  const [registerBranchFilter, setRegisterBranchFilter] = useState<string>(() => String(getEffectiveBranchId(user, globalBranchId) ?? 'all'));
  const [registerSearch, setRegisterSearch] = useState<string>('');

  // Print Preview & Schedule Modals
  const [printLetterApp, setPrintLetterApp] = useState<any | null>(null);
  const [showScheduleModal, setShowScheduleModal] = useState<boolean>(false);
  const [scheduleRows, setScheduleRows] = useState<any[]>([]);
  const [isManualEmi, setIsManualEmi] = useState<boolean>(false);

  const [form, setForm] = useState({
    sanctionNo: 'AUTO',
    sanctionDate: activeBusinessDate,
    sanctionAuthority: 'संचालक मंडळ सभा',
    resolutionNo: '',
    boardMeetingDate: activeBusinessDate,
    isRatificationPending: false,
    recommendedByDirectorID: 0,
    recommendedAmount: 0,
    sanctionedAmount: 0,
    sanctionedInterestRate: 0,
    sanctionedDurationMonths: 12,
    installmentFrequency: 'मासिक',
    sanctionedNoOfInstallments: 12,
    sanctionedInstallmentAmount: 0,
    moratoriumMonths: 0,
    disbursementModeAllowed: 'Single',
    sanctionValidityDays: 30,
    monthlyIncome: '',
    existingMonthlyObligations: '',
    guarantor1CustomerID: 0,
    guarantor2CustomerID: 0,
    securityDetails: '',
    securityValue: 0,
    purpose: '',
    scrutinyRemarks: '',
    rejectionReason: ''
  });

  const labelClass = 'block text-[11px] leading-[16px] h-[16px] font-bold text-slate-700 mb-1 truncate';
  const inputClass = 'w-full h-[32px] text-[11.5px] border border-slate-300 rounded px-2.5 py-1 focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none bg-white text-slate-900 font-medium transition duration-150';

  useEffect(() => {
    if (branches.length === 0) {
      axios.get('/api/Branches').then(r => setBranches(r.data || [])).catch(() => {});
    }
    axios.get('/api/Customers?lightweight=true').then(r => {
      if (Array.isArray(r.data)) {
        setCustomers(r.data.filter((c: any) => {
          const st = String(c.status || '').trim().toLowerCase();
          return st !== 'closed' && st !== 'inactive' && st !== 'बंद';
        }));
      }
    }).catch(() => {});
    axios.get('/api/LoanRates').then(r => {
      if (Array.isArray(r.data)) setLoanRates(r.data);
    }).catch(() => {});
    axios.get('/api/SecurityTypes').then(r => {
      if (Array.isArray(r.data)) {
        setSecurityTypes(r.data.filter((s: any) => s.isActive));
      }
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!isPassingMode) {
      fetchPendingQueue(selectedBranchId);
    }
  }, [selectedBranchId, isPassingMode]);

  const fetchNextSanctionNo = async (bId: number) => {
    try {
      const res = await axios.get(`/api/LoanApplications/next-sanction-number?branchId=${bId}`);
      if (res.data) {
        setForm(prev => ({
          ...prev,
          sanctionNo: typeof res.data === 'string' ? res.data : 'AUTO'
        }));
      }
    } catch {}
  };

  const fetchPendingQueue = async (bId?: number) => {
    setLoadingQueue(true);
    try {
      const targetBranch = bId ?? selectedBranchId;
      const url = targetBranch > 0
        ? `/api/LoanApplications/pending-sanctions?branchId=${targetBranch}&status=Pending`
        : '/api/LoanApplications/pending-sanctions?status=Pending';
      const res = await axios.get(url);
      const list = Array.isArray(res.data) ? res.data : [];
      setPendingQueue(list);
      return list;
    } catch (err) {
      console.error('Failed to load pending sanctions:', err);
      setPendingQueue([]);
      return [];
    } finally {
      setLoadingQueue(false);
    }
  };

  const fetchRegisterList = async (branchFilter?: string, statusFilter?: string) => {
    setRegisterLoading(true);
    try {
      const bVal = branchFilter ?? registerBranchFilter;
      const sVal = statusFilter ?? registerStatusTab;
      const params: string[] = [`status=${encodeURIComponent(sVal)}`];
      if (bVal && bVal !== 'all' && Number(bVal) > 0) {
        params.push(`branchId=${Number(bVal)}`);
      }
      const res = await axios.get(`/api/LoanApplications/pending-sanctions?${params.join('&')}`);
      setRegisterList(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Failed to load sanction register:', err);
      setRegisterList([]);
    } finally {
      setRegisterLoading(false);
    }
  };

  const loadApplicationIntoForm = async (appObj: any) => {
    if (!appObj) return;
    setError('');
    setSuccess('');
    setIsManualEmi(Boolean(appObj.sanctionedInstallmentAmount && appObj.sanctionedInstallmentAmount > 0));

    let fullApp = appObj;
    const appId = appObj.loanApplicationID || appObj.loanApplicationId;
    if (appId && (!appObj.customer || !appObj.loanRate)) {
      try {
        const res = await axios.get(`/api/LoanApplications/${appId}`);
        if (res.data) fullApp = res.data;
      } catch {}
    }

    setSelectedApp(fullApp);
    if (fullApp.branchID && fullApp.branchID > 0) {
      setSelectedBranchId(fullApp.branchID);
    }

    const curRate = fullApp.loanRate || loanRates.find((r: any) => r.loanRateID === fullApp.loanRateID);
    const isInstantCollateral = Boolean(
      curRate && (
        ['Gold', 'FixedDeposit', 'PigmyDeposit', 'RecurringDeposit', 'SavingDeposit'].includes(curRate.collateralCategory || '') ||
        /gold|सोने|सुवर्ण|ठेव/i.test(`${curRate.loanType || ''} ${curRate.shortName || ''}`)
      )
    );

    const effSancAmt = Number(fullApp.sanctionedAmount || fullApp.requestedAmount || 0);
    const effRate = Number(fullApp.sanctionedInterestRate || fullApp.interestRate || curRate?.interestRate || 0);
    const effMonths = Number(fullApp.sanctionedDurationMonths || fullApp.durationMonths || 12);
    const effFreq = fullApp.installmentFrequency || 'मासिक';
    const effInstCount = Number(fullApp.sanctionedNoOfInstallments || fullApp.noOfInstallments || effMonths);
    const effInstAmt = Number(fullApp.sanctionedInstallmentAmount || fullApp.installmentAmount || 0) ||
      computeCalculatedInstallment(effSancAmt, effRate, effInstCount, effFreq, effMonths, curRate);

    setForm({
      sanctionNo: fullApp.sanctionNo || 'AUTO',
      sanctionDate: fullApp.sanctionDate ? String(fullApp.sanctionDate).split('T')[0] : activeBusinessDate,
      sanctionAuthority: fullApp.sanctionAuthority || (isInstantCollateral ? 'शाखा व्यवस्थापक अधिकार' : 'संचालक मंडळ सभा'),
      resolutionNo: fullApp.resolutionNo || '',
      boardMeetingDate: fullApp.boardMeetingDate ? String(fullApp.boardMeetingDate).split('T')[0] : activeBusinessDate,
      isRatificationPending: Boolean(fullApp.isRatificationPending ?? isInstantCollateral),
      recommendedByDirectorID: Number(fullApp.recommendedByDirectorID || 0),
      recommendedAmount: Number(fullApp.recommendedAmount || fullApp.requestedAmount || 0),
      sanctionedAmount: effSancAmt,
      sanctionedInterestRate: effRate,
      sanctionedDurationMonths: effMonths,
      installmentFrequency: effFreq,
      sanctionedNoOfInstallments: effInstCount,
      sanctionedInstallmentAmount: effInstAmt,
      moratoriumMonths: Number(fullApp.moratoriumMonths || 0),
      disbursementModeAllowed: fullApp.disbursementModeAllowed || 'Single',
      sanctionValidityDays: Number(fullApp.sanctionValidityDays || 30),
      monthlyIncome: fullApp.monthlyIncome ? String(fullApp.monthlyIncome) : '',
      existingMonthlyObligations: fullApp.existingMonthlyObligations ? String(fullApp.existingMonthlyObligations) : '',
      guarantor1CustomerID: Number(fullApp.guarantor1CustomerID || 0),
      guarantor2CustomerID: Number(fullApp.guarantor2CustomerID || 0),
      securityDetails: fullApp.securityDetails || curRate?.securityType || '',
      securityValue: Number(fullApp.securityValue || 0),
      purpose: fullApp.purpose || '',
      scrutinyRemarks: fullApp.scrutinyRemarks || '',
      rejectionReason: fullApp.rejectionReason || ''
    });

    if (!fullApp.sanctionNo && !isPassingMode) {
      fetchNextSanctionNo(fullApp.branchID || selectedBranchId);
    }

    if (appId) {
      // Load pledged deposit collaterals & gold ornaments for this application
      axios.get(`/api/LoanCollaterals/ByApplication/${appId}`)
        .then(r => setDepositCollaterals(Array.isArray(r.data) ? r.data : []))
        .catch(() => setDepositCollaterals([]));

      axios.get(`/api/GoldLoanDetails/ByLoanApplication/${appId}`)
        .then(r => {
          if (Array.isArray(r.data) && r.data.length > 0) {
            setGoldItems(r.data.map((g: any) => ({
              id: g.goldLoanDetailID ? String(g.goldLoanDetailID) : `temp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              itemName: g.ornamentName,
              purity: `${g.purity}K`,
              quantity: g.quantity,
              grossWeight: g.grossWeight,
              netWeight: g.netWeight,
              ratePerGram: g.goldRatePerGram,
              valuationAmount: g.estimatedValue,
              remarks: g.remarks || '',
              imagePath: g.imagePath,
              valuerName: g.valuerName || '',
              valuerValuation: g.valuerValuation || g.estimatedValue,
              valuationReceiptNo: g.valuationReceiptNo || '',
              valuationDate: g.valuationDate ? String(g.valuationDate).split('T')[0] : activeBusinessDate
            })));
          } else {
            setGoldItems([]);
          }
        })
        .catch(() => setGoldItems([]));

      setLoadingAppraisal(true);
      try {
        const appRes = await axios.get(`/api/LoanApplications/${appId}/appraisal-summary`);
        setAppraisal(appRes.data);
      } catch (err) {
        console.error('Failed to load appraisal summary:', err);
        setAppraisal(null);
      } finally {
        setLoadingAppraisal(false);
      }
    }
  };

  useEffect(() => {
    if (draftApplication && (draftApplication.loanApplicationID || draftApplication.loanApplicationId)) {
      loadApplicationIntoForm(draftApplication);
    }
  }, [draftApplication]);

  useEffect(() => {
    if (passingApplicationId && passingApplicationId > 0) {
      axios.get(`/api/LoanApplications/${passingApplicationId}`)
        .then(res => {
          if (res.data) loadApplicationIntoForm(res.data);
        })
        .catch(err => console.error('Failed to load passing sanction details:', err));
    }
  }, [passingApplicationId]);

  useEffect(() => {
    const appIdParam = queryParams.get('applicationId');
    if (appIdParam && !draftApplication && !passingApplicationId) {
      const parsedId = parseInt(appIdParam, 10);
      if (parsedId > 0) {
        axios.get(`/api/LoanApplications/${parsedId}`)
          .then(res => {
            if (res.data) loadApplicationIntoForm(res.data);
          })
          .catch(() => {});
      }
    }
  }, []);

  // Live fetch Guarantor 1 summary whenever guarantor1CustomerID changes
  useEffect(() => {
    if (form.guarantor1CustomerID && form.guarantor1CustomerID > 0) {
      axios.get(`/api/Members/${form.guarantor1CustomerID}/guarantor-summary`)
        .then(res => setGuarantor1Summary(res.data))
        .catch(() => setGuarantor1Summary(null));
    } else {
      setGuarantor1Summary(null);
    }
  }, [form.guarantor1CustomerID]);

  // Live fetch Guarantor 2 summary whenever guarantor2CustomerID changes
  useEffect(() => {
    if (form.guarantor2CustomerID && form.guarantor2CustomerID > 0) {
      axios.get(`/api/Members/${form.guarantor2CustomerID}/guarantor-summary`)
        .then(res => setGuarantor2Summary(res.data))
        .catch(() => setGuarantor2Summary(null));
    } else {
      setGuarantor2Summary(null);
    }
  }, [form.guarantor2CustomerID]);

  // Live fetch Recommending Director summary whenever recommendedByDirectorID changes
  useEffect(() => {
    if (form.recommendedByDirectorID && form.recommendedByDirectorID > 0) {
      axios.get(`/api/Members/${form.recommendedByDirectorID}/director-recommendation-summary`)
        .then(res => setDirectorSummary(res.data))
        .catch(() => setDirectorSummary(null));
    } else {
      setDirectorSummary(null);
    }
  }, [form.recommendedByDirectorID]);

  // Auto-compute installment count when duration or frequency changes
  useEffect(() => {
    if (form.sanctionedDurationMonths > 0 && form.installmentFrequency) {
      let div = 1;
      if (form.installmentFrequency === 'साप्ताहिक') div = 0.2307;
      else if (form.installmentFrequency === 'त्रैमासिक') div = 3;
      else if (form.installmentFrequency === 'सहामाही') div = 6;
      else if (form.installmentFrequency === 'वार्षिक') div = 12;

      const calcCount = form.installmentFrequency === 'साप्ताहिक'
        ? Math.max(1, Math.round(form.sanctionedDurationMonths * 4.33))
        : Math.max(1, Math.floor(form.sanctionedDurationMonths / div));

      if (form.sanctionedNoOfInstallments !== calcCount) {
        setForm(prev => ({ ...prev, sanctionedNoOfInstallments: calcCount }));
      }
    }
  }, [form.sanctionedDurationMonths, form.installmentFrequency]);

  // Auto-compute EMI when sanctioned terms change
  useEffect(() => {
    if (!selectedApp || isManualEmi) return;
    const rateObj = selectedApp.loanRate || loanRates.find((r: any) => r.loanRateID === selectedApp.loanRateID);
    const calcEmi = computeCalculatedInstallment(
      Number(form.sanctionedAmount) || 0,
      Number(form.sanctionedInterestRate) || 0,
      Number(form.sanctionedNoOfInstallments) || 1,
      form.installmentFrequency,
      Number(form.sanctionedDurationMonths) || 12,
      rateObj
    );
    if (calcEmi > 0 && calcEmi !== form.sanctionedInstallmentAmount) {
      setForm(prev => ({ ...prev, sanctionedInstallmentAmount: calcEmi }));
    }
  }, [
    form.sanctionedAmount,
    form.sanctionedInterestRate,
    form.sanctionedNoOfInstallments,
    form.installmentFrequency,
    form.sanctionedDurationMonths,
    selectedApp,
    loanRates,
    isManualEmi
  ]);

  // Security Type options
  const secOptions = useMemo(() => {
    const opts = securityTypes.map((s: any) => ({
      value: s.name,
      label: s.name
    }));
    const currentSec = (form.securityDetails || '').trim();
    if (currentSec && !opts.some(o => String(o.value).trim() === currentSec)) {
      opts.unshift({
        value: form.securityDetails,
        label: form.securityDetails
      });
    }
    return opts;
  }, [securityTypes, form.securityDetails]);

  const openQuickAddSecurityModal = (prefillText = '') => {
    setNewSecurityTypeName(prefillText);
    setAddSecurityError('');
    setShowAddSecurityModal(true);
  };

  const handleQuickAddSecurityType = async () => {
    const trimmed = newSecurityTypeName.trim();
    if (!trimmed) {
      setAddSecurityError('कृपया तारण प्रकाराचे नाव प्रविष्ट करा.');
      return;
    }

    const existingMatch = securityTypes.find(
      (s: any) => String(s.name || '').trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (existingMatch) {
      setForm(prev => ({ ...prev, securityDetails: existingMatch.name }));
      setShowAddSecurityModal(false);
      setNewSecurityTypeName('');
      setAddSecurityError('');
      return;
    }

    setAddingSecurityType(true);
    setAddSecurityError('');
    try {
      const res = await axios.post('/api/SecurityTypes', { name: trimmed, isActive: true });
      const savedName = res.data?.name || trimmed;
      setSecurityTypes(prev => [...prev, res.data || { name: savedName, isActive: true }]);
      setForm(prev => ({ ...prev, securityDetails: savedName }));
      setShowAddSecurityModal(false);
      setNewSecurityTypeName('');
    } catch (err: any) {
      setAddSecurityError(err?.response?.data?.message || 'नवीन तारण प्रकार जतन करताना त्रुटी आली.');
    } finally {
      setAddingSecurityType(false);
    }
  };

  // Gold Ornaments Helpers & Camera
  const getPurityRatio = (purityStr: string): number => {
    if (purityStr.includes('24K') || purityStr.includes('99.9')) return 24 / 24;
    if (purityStr.includes('22K') || purityStr.includes('91.6')) return 22 / 24;
    if (purityStr.includes('20K') || purityStr.includes('83.3')) return 20 / 24;
    if (purityStr.includes('18K') || purityStr.includes('75.0')) return 18 / 24;
    const num = parseFloat(purityStr);
    if (!isNaN(num)) {
      if (num <= 24) return num / 24;
      if (num <= 100) return num / 100;
    }
    return 22 / 24;
  };

  const calculateGoldItemValuation = (netWt: number | string, _purity: string, rate: number | string): number => {
    const net = parseFloat(netWt.toString() || '0');
    const r = parseFloat(rate.toString() || '0');
    if (net <= 0 || r <= 0) return 0;
    return Math.round(net * r);
  };

  const startCamera = async () => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        alert('आपल्या ब्राउझरमध्ये थेट कॅमेरा ॲक्सेस उपलब्ध नाही. कृपया फाईल निवडा.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      setCameraStream(stream);
      setIsCameraActive(true);
    } catch {
      alert('कॅमेरा चालू करता आला नाही. कृपया फाईल अपलोड पर्याय वापरा.');
    }
  };

  useEffect(() => {
    if (isCameraActive && cameraStream && videoRef.current) {
      videoRef.current.srcObject = cameraStream;
      videoRef.current.play().catch(() => {});
    }
  }, [isCameraActive, cameraStream]);

  const stopCamera = () => {
    if (cameraStream) {
      cameraStream.getTracks().forEach(t => t.stop());
      setCameraStream(null);
    }
    setIsCameraActive(false);
  };

  const capturePhoto = () => {
    if (!videoRef.current) return;
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth || 640;
    canvas.height = videoRef.current.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
    stopCamera();
    setIsUploadingPhoto(true);
    canvas.toBlob(async (blob) => {
      if (!blob) {
        setIsUploadingPhoto(false);
        return;
      }
      const fd = new FormData();
      fd.append('file', blob, `gold_ornament_${Date.now()}.jpg`);
      try {
        const res = await axios.post('/api/Upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
        const path = res.data?.filePath || res.data?.url;
        if (path) setGoldForm(prev => ({ ...prev, imagePath: path }));
      } catch {
        alert('फोटो सेव्ह करताना त्रुटी आली.');
      } finally {
        setIsUploadingPhoto(false);
      }
    }, 'image/jpeg', 0.9);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingPhoto(true);
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await axios.post('/api/Upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const path = res.data?.filePath || res.data?.url;
      if (path) setGoldForm(prev => ({ ...prev, imagePath: path }));
    } catch {
      alert('फोटो फाईल अपलोड करताना त्रुटी आली.');
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handleAddGoldItem = (e: React.FormEvent) => {
    e.preventDefault();
    const gross = parseFloat(goldForm.grossWeight.toString() || '0');
    const net = parseFloat(goldForm.netWeight.toString() || '0');
    const rate = parseFloat(goldForm.ratePerGram.toString() || '0');
    const qty = parseInt(goldForm.quantity.toString() || '1', 10) || 1;
    const autoVal = calculateGoldItemValuation(net, goldForm.purity, rate);
    const valuation = parseFloat(goldForm.valuationAmount.toString() || '0') || autoVal;
    const valuerVal = parseFloat(goldForm.valuerValuation.toString() || '0') || valuation;

    if (!goldForm.itemName || net <= 0 || rate <= 0) {
      alert('कृपया दागिन्याचे नाव, निव्वळ वजन आणि प्रति ग्रॅम दर प्रविष्ट करा!');
      return;
    }

    if (editingGoldId) {
      setGoldItems(prev => prev.map(item => item.id === editingGoldId ? {
        ...item,
        itemName: goldForm.itemName,
        purity: goldForm.purity,
        quantity: qty,
        grossWeight: gross > 0 ? gross : net,
        netWeight: net,
        ratePerGram: rate,
        valuationAmount: valuation,
        remarks: goldForm.remarks,
        imagePath: goldForm.imagePath || null,
        valuerName: goldForm.valuerName,
        valuerValuation: valuerVal,
        valuationReceiptNo: goldForm.valuationReceiptNo,
        valuationDate: goldForm.valuationDate
      } : item));
      setEditingGoldId(null);
    } else {
      setGoldItems(prev => [...prev, {
        id: `temp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        itemName: goldForm.itemName,
        purity: goldForm.purity,
        quantity: qty,
        grossWeight: gross > 0 ? gross : net,
        netWeight: net,
        ratePerGram: rate,
        valuationAmount: valuation,
        remarks: goldForm.remarks,
        imagePath: goldForm.imagePath || null,
        valuerName: goldForm.valuerName,
        valuerValuation: valuerVal,
        valuationReceiptNo: goldForm.valuationReceiptNo,
        valuationDate: goldForm.valuationDate
      }]);
    }

    setGoldForm(prev => ({
      itemName: 'सोन्याची साखळी (Chain)',
      purity: '22K (91.6%)',
      quantity: 1,
      grossWeight: '',
      netWeight: '',
      ratePerGram: prev.ratePerGram !== '' && prev.ratePerGram !== undefined ? prev.ratePerGram : 0,
      valuationAmount: '',
      remarks: '',
      imagePath: '',
      valuerName: prev.valuerName || '',
      valuerValuation: '',
      valuationReceiptNo: prev.valuationReceiptNo || '',
      valuationDate: prev.valuationDate || activeBusinessDate
    }));
    stopCamera();
  };

  const totalGoldItemsCount = goldItems.reduce((sum, item) => sum + (item.quantity || 1), 0);
  const totalGoldGrossWeight = goldItems.reduce((sum, item) => sum + (item.grossWeight || 0), 0);
  const totalGoldNetWeight = goldItems.reduce((sum, item) => sum + (item.netWeight || 0), 0);
  const totalGoldValuation = goldItems.reduce((sum, item) => sum + (item.valuationAmount || 0), 0);
  const totalGoldValuerValuation = goldItems.reduce(
    (sum, item) => sum + (Number(item.valuerValuation) || Number(item.valuationAmount) || 0),
    0
  );

  const persistGoldDetailsForApp = async (appId: number, itemsToSave: GoldLoanItem[]) => {
    const goldPayload = itemsToSave.map(g => {
      const rawId = g.id && !String(g.id).startsWith('temp_') ? Number(g.id) : 0;
      const safeGoldDetailId = Number.isInteger(rawId) && rawId > 0 && rawId <= 2147483647 ? rawId : 0;
      return {
        goldLoanDetailID: safeGoldDetailId,
        loanApplicationID: appId,
        ornamentName: g.itemName,
        quantity: Number(g.quantity) || 1,
        grossWeight: Number(g.grossWeight) || 0,
        netWeight: Number(g.netWeight) || 0,
        purity: parseFloat(String(g.purity)) || 22,
        goldRatePerGram: Number(g.ratePerGram) || 0,
        estimatedValue: Number(g.valuationAmount) || 0,
        imagePath: g.imagePath || null,
        valuerName: g.valuerName || null,
        valuerValuation: Number(g.valuerValuation) || Number(g.valuationAmount) || 0,
        valuationReceiptNo: g.valuationReceiptNo || null,
        valuationDate: g.valuationDate ? String(g.valuationDate).split('T')[0] : activeBusinessDate,
        remarks: g.remarks || null
      };
    });
    await axios.post(`/api/GoldLoanDetails/SaveApplicationGoldDetails/${appId}`, goldPayload);
  };

  const applyGoldLoanToSanction = async () => {
    let effectiveItems = [...goldItems];
    const pendingGross = parseFloat(goldForm.grossWeight?.toString() || '0');
    const pendingNet = parseFloat(goldForm.netWeight?.toString() || '0') || pendingGross;
    const pendingRate = parseFloat(goldForm.ratePerGram?.toString() || '0');

    if (pendingNet > 0 && pendingRate > 0 && goldForm.itemName) {
      const qty = parseInt(goldForm.quantity?.toString() || '1', 10) || 1;
      const autoVal = calculateGoldItemValuation(pendingNet, goldForm.purity, pendingRate);
      const valuation = parseFloat(goldForm.valuationAmount?.toString() || '0') || autoVal;
      const valuerVal = parseFloat(goldForm.valuerValuation?.toString() || '0') || valuation;
      const effectiveGross = pendingGross > 0 ? pendingGross : pendingNet;

      if (editingGoldId) {
        effectiveItems = effectiveItems.map(item =>
          item.id === editingGoldId
            ? {
                ...item,
                itemName: goldForm.itemName,
                purity: goldForm.purity,
                quantity: qty,
                grossWeight: effectiveGross,
                netWeight: pendingNet,
                ratePerGram: pendingRate,
                valuationAmount: valuation,
                remarks: goldForm.remarks,
                imagePath: goldForm.imagePath || null,
                valuerName: goldForm.valuerName,
                valuerValuation: valuerVal,
                valuationReceiptNo: goldForm.valuationReceiptNo,
                valuationDate: goldForm.valuationDate
              }
            : item
        );
        setEditingGoldId(null);
      } else {
        effectiveItems.push({
          id: `temp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          itemName: goldForm.itemName,
          purity: goldForm.purity,
          quantity: qty,
          grossWeight: effectiveGross,
          netWeight: pendingNet,
          ratePerGram: pendingRate,
          valuationAmount: valuation,
          remarks: goldForm.remarks,
          imagePath: goldForm.imagePath || null,
          valuerName: goldForm.valuerName,
          valuerValuation: valuerVal,
          valuationReceiptNo: goldForm.valuationReceiptNo,
          valuationDate: goldForm.valuationDate
        });
      }
      setGoldItems(effectiveItems);
    }

    if (effectiveItems.length === 0) {
      alert('कृपया किमान एक सोन्याचा दागिना आणि त्याचे निव्वळ वजन प्रविष्ट करा!');
      return;
    }

    const effTotalCount = effectiveItems.reduce((sum, item) => sum + (item.quantity || 1), 0);
    const effTotalNet = effectiveItems.reduce((sum, item) => sum + (item.netWeight || 0), 0);
    const effTotalSysVal = effectiveItems.reduce((sum, item) => sum + (item.valuationAmount || 0), 0);
    const effTotalValuerVal = effectiveItems.reduce(
      (sum, item) => sum + (Number(item.valuerValuation) || Number(item.valuationAmount) || 0),
      0
    );

    const finalValuation = effTotalValuerVal > 0 ? effTotalValuerVal : effTotalSysVal;
    const distinctValuers = Array.from(new Set(effectiveItems.map(g => g.valuerName).filter(Boolean))).join(', ');
    const valuerSummary = distinctValuers ? ` | सोनार: ${distinctValuers}` : '';
    const securitySummary = `सोने तारण: ${effectiveItems.length} जिन्नस (${effTotalCount} नग), निव्वळ वजन: ${effTotalNet.toFixed(2)} ग्रॅम, सोनाराचे मूल्यांकन: ₹${finalValuation.toLocaleString('en-IN')}${valuerSummary}`;

    setForm(prev => ({
      ...prev,
      securityValue: finalValuation,
      securityDetails: securitySummary
    }));

    if (selectedApp?.loanApplicationID) {
      try {
        await persistGoldDetailsForApp(selectedApp.loanApplicationID, effectiveItems);
      } catch (err) {
        console.error('Failed to persist gold details:', err);
      }
    }

    setShowGoldModal(false);
    stopCamera();
    setSuccess('सुवर्ण तारण दागिन्यांची यादी व मूल्यांकन मंजुरी अर्जाशी जोडले गेले!');
  };

  const nonBorrowerCustomers = useMemo(() => {
    const bCustId = Number(selectedApp?.customerID || 0);
    return bCustId > 0 ? customers.filter((c: any) => Number(c.customerID || c.id) !== bCustId) : customers;
  }, [customers, selectedApp?.customerID]);

  const guarantor2Candidates = useMemo(() => {
    const g1 = Number(form.guarantor1CustomerID || 0);
    return g1 > 0 ? nonBorrowerCustomers.filter((c: any) => Number(c.customerID || c.id) !== g1) : nonBorrowerCustomers;
  }, [nonBorrowerCustomers, form.guarantor1CustomerID]);

  const currentScheme = useMemo(() => {
    if (!selectedApp) return null;
    return loanRates.find((r: any) => r.loanRateID === selectedApp.loanRateID) || selectedApp.loanRate || null;
  }, [selectedApp, loanRates]);

  const isDepositScheme = Boolean(
    currentScheme && ['FixedDeposit', 'PigmyDeposit', 'RecurringDeposit', 'SavingDeposit'].includes(currentScheme.collateralCategory || '')
  );

  const isGoldScheme = Boolean(
    currentScheme && (
      currentScheme.collateralCategory === 'Gold' ||
      /gold|सोने|सोन्या|सुवर्ण|दागिन|अलंकार/i.test(
        `${currentScheme.securityType || ''} ${currentScheme.loanType || ''} ${currentScheme.shortName || ''}`
      )
    )
  );

  // Live Risk & Eligibility Computations
  const effectiveCollateralVal = Number(form.securityValue || 0) > 0
    ? Number(form.securityValue)
    : Number(appraisal?.collateral?.effectiveCollateralValue || 0);
  const maxLtvPct = Number(currentScheme?.maxLtvPercentage || appraisal?.collateral?.maxLtvPercentage || 85);
  const maxEligibleByLtv = effectiveCollateralVal > 0 ? Math.round((effectiveCollateralVal * maxLtvPct) / 100) : 0;
  const currentLtvPct = effectiveCollateralVal > 0 && Number(form.sanctionedAmount) > 0
    ? Number(((Number(form.sanctionedAmount) / effectiveCollateralVal) * 100).toFixed(1))
    : 0;
  const isLtvExceeded = Boolean(
    (isGoldScheme || isDepositScheme || appraisal?.collateral?.isCollateralScheme) &&
    effectiveCollateralVal > 0 &&
    Number(form.sanctionedAmount) > maxEligibleByLtv
  );

  const borrowerShares = Number(appraisal?.borrower?.sharesBalance || 0);
  const shareFaceValue = Number(appraisal?.shareFaceValue || 100);
  const rawRequiredShares = Math.min(10000, Math.round(Number(form.sanctionedAmount || 0) * 0.05));
  const rawShortfall = Math.max(0, rawRequiredShares - borrowerShares);
  const additionalShareNeeded = rawShortfall > 0 && shareFaceValue > 0
    ? Math.ceil(rawShortfall / shareFaceValue) * shareFaceValue
    : rawShortfall;

  const monthlyInc = parseFloat(String(form.monthlyIncome || '0')) || 0;
  const existingEmi = parseFloat(String(form.existingMonthlyObligations || '0')) || 0;
  const foirPct = monthlyInc > 0
    ? Number((((existingEmi + Number(form.sanctionedInstallmentAmount || 0)) / monthlyInc) * 100).toFixed(1))
    : 0;

  const handleOpenSchedulePreview = async () => {
    if (!selectedApp) return;
    try {
      const payload = {
        loanRateID: selectedApp.loanRateID,
        loanAmount: Number(form.sanctionedAmount || 0),
        interestRate: Number(form.sanctionedInterestRate || 0),
        noOfInstallments: Number(form.sanctionedNoOfInstallments || 12),
        durationMonths: Number(form.sanctionedDurationMonths || 12),
        installmentFrequency: form.installmentFrequency || 'मासिक',
        loanDisbursementDate: form.sanctionDate || activeBusinessDate,
        customInstallmentAmount: Number(form.sanctionedInstallmentAmount) > 0 ? Number(form.sanctionedInstallmentAmount) : null
      };
      const res = await axios.post('/api/LoanAccounts/PreviewSchedule', payload);
      if (Array.isArray(res.data)) {
        setScheduleRows(res.data);
        setShowScheduleModal(true);
      }
    } catch {
      setError('हप्ता वेळापत्रक तयार करताना त्रुटी आली.');
    }
  };

  const handleDecisionSubmit = async (targetStatus: 'Sanctioned' | 'OnHold' | 'Rejected') => {
    if (!selectedApp?.loanApplicationID) {
      setError('कृपया आधी छाननी व मंजुरीसाठी कर्ज अर्ज निवडा.');
      return;
    }

    setError('');
    setSuccess('');

    if (targetStatus === 'Sanctioned') {
      if (Number(form.sanctionedAmount) <= 0) {
        setError('कृपया वैध मंजूर कर्ज रक्कम (Sanctioned Amount ₹) प्रविष्ट करा.');
        return;
      }
      if (isDepositScheme && currentScheme?.isLienRequired && depositCollaterals.length === 0) {
        setError(`सदर योजनेसाठी (${currentScheme?.shortName || currentScheme?.loanType}) तारण ठेव निवडणे अनिवार्य आहे! कृपया तारण ठेव जोडा.`);
        setShowDepositModal(true);
        return;
      }
      if (isGoldScheme && goldItems.length === 0) {
        const proceedNoGold = window.confirm(
          `तुम्ही सुवर्ण तारण कर्ज योजना (${currentScheme?.shortName || currentScheme?.loanType}) मंजूर करत आहात, परंतु अद्याप सोन्याच्या दागिन्यांचा तपशील जोडलेला नाही.\n\nदागिने तपशील आत्ताच भरण्यासाठी 'Cancel' दाबा, किंवा पुढे जाण्यासाठी 'OK' दाबा.`
        );
        if (!proceedNoGold) {
          setShowGoldModal(true);
          return;
        }
      }
      if (isLtvExceeded) {
        const confirmLtv = window.confirm(
          `चेतावणी: मंजूर रक्कम (₹${Number(form.sanctionedAmount).toLocaleString('en-IN')}) ही तारण मूल्याच्या ${maxLtvPct}% LTV मर्यादेपेक्षा (₹${maxEligibleByLtv.toLocaleString('en-IN')}) जास्त आहे (${currentLtvPct}%).\n\nविशेष अधिकाराने तरीही मंजूर करायचे आहे का?`
        );
        if (!confirmLtv) return;
      }
    } else if (targetStatus === 'Rejected' && !form.rejectionReason.trim()) {
      setError('कर्ज अर्ज नामंजूर करताना नामंजूर करण्याचे कारण (Rejection Reason) लिहिणे अनिवार्य आहे.');
      return;
    } else if (targetStatus === 'OnHold' && !form.scrutinyRemarks.trim()) {
      setError('अर्ज होल्ड / त्रुटीत ठेवताना छाननी अभिप्राय (Scrutiny / Query Remarks) लिहिणे आवश्यक आहे.');
      return;
    }

    setSaving(true);
    try {
      const appId = selectedApp.loanApplicationID;

      if (depositCollaterals.length > 0) {
        await axios.post(`/api/LoanCollaterals/SaveApplicationCollaterals/${appId}`, depositCollaterals);
      }
      if (goldItems.length > 0) {
        await persistGoldDetailsForApp(appId, goldItems);
      }

      const payload = {
        sanctionStatus: targetStatus,
        sanctionNo: form.sanctionNo,
        sanctionDate: form.sanctionDate || activeBusinessDate,
        sanctionAuthority: form.sanctionAuthority,
        resolutionNo: form.resolutionNo.trim() || null,
        boardMeetingDate: form.boardMeetingDate || null,
        isRatificationPending: form.isRatificationPending,
        recommendedByDirectorID: form.recommendedByDirectorID > 0 ? form.recommendedByDirectorID : null,
        recommendedAmount: Number(form.recommendedAmount || form.sanctionedAmount || 0),
        sanctionedAmount: Number(form.sanctionedAmount || 0),
        sanctionedInterestRate: Number(form.sanctionedInterestRate || 0),
        sanctionedDurationMonths: Number(form.sanctionedDurationMonths || 12),
        installmentFrequency: form.installmentFrequency,
        sanctionedNoOfInstallments: Number(form.sanctionedNoOfInstallments || 12),
        sanctionedInstallmentAmount: Number(form.sanctionedInstallmentAmount || 0),
        moratoriumMonths: Number(form.moratoriumMonths || 0),
        disbursementModeAllowed: form.disbursementModeAllowed,
        sanctionValidityDays: Number(form.sanctionValidityDays || 30),
        monthlyIncome: monthlyInc > 0 ? monthlyInc : null,
        existingMonthlyObligations: existingEmi > 0 ? existingEmi : null,
        guarantor1CustomerID: form.guarantor1CustomerID > 0 ? form.guarantor1CustomerID : null,
        guarantor2CustomerID: form.guarantor2CustomerID > 0 ? form.guarantor2CustomerID : null,
        securityDetails: form.securityDetails,
        securityValue: Number(form.securityValue || 0),
        purpose: form.purpose,
        sanctionConditions: null,
        scrutinyRemarks: form.scrutinyRemarks.trim() || null,
        rejectionReason: form.rejectionReason.trim() || null
      };

      const res = await axios.post(`/api/LoanApplications/${appId}/sanction`, payload);
      const updatedApp = res.data;
      setSelectedApp(updatedApp);
      if (updatedApp?.sanctionNo) {
        setForm(prev => ({ ...prev, sanctionNo: updatedApp.sanctionNo }));
      }
      fetchPendingQueue(selectedBranchId);
      if (showRegisterModal) fetchRegisterList();

      if (targetStatus === 'Sanctioned') {
        setSuccess(`कर्ज अर्ज #${updatedApp.applicationNo} (मंजुरी क्र. ${updatedApp.sanctionNo || '-'}) ₹${Number(updatedApp.sanctionedAmount).toLocaleString('en-IN')} रकमेस यशस्वीरीत्या मंजूर झाला!`);
      } else if (targetStatus === 'OnHold') {
        setSuccess(`कर्ज अर्ज #${updatedApp.applicationNo} त्रुटी पूर्ततेसाठी होल्ड (On Hold) ठेवण्यात आला आहे.`);
      } else {
        setSuccess(`कर्ज अर्ज #${updatedApp.applicationNo} नामंजूर (Rejected) म्हणून नोंदवला गेला.`);
      }
    } catch (err: any) {
      const errData = err?.response?.data;
      const msg = (typeof errData === 'object' && errData !== null ? errData.message || errData.title : errData) || 'कर्ज मंजुरी जतन करताना त्रुटी आली.';
      setError(String(msg));
    } finally {
      setSaving(false);
    }
  };

  const filteredRegisterRows = useMemo(() => {
    const q = registerSearch.trim().toLowerCase();
    if (!q) return registerList;
    return registerList.filter((a: any) => {
      const custName = a.customer ? `${a.customer.firstName || ''} ${a.customer.middleName || ''} ${a.customer.lastName || ''}`.toLowerCase() : '';
      return (
        (a.applicationNo && a.applicationNo.toLowerCase().includes(q)) ||
        (a.sanctionNo && a.sanctionNo.toLowerCase().includes(q)) ||
        (a.resolutionNo && a.resolutionNo.toLowerCase().includes(q)) ||
        (a.customer?.cifNo && a.customer.cifNo.toLowerCase().includes(q)) ||
        custName.includes(q)
      );
    });
  }, [registerList, registerSearch]);

  const handleExportRegisterExcel = () => {
    if (filteredRegisterRows.length === 0) return;
    const rows = filteredRegisterRows.map((a: any, i: number) => ({
      'अ.क्र.': i + 1,
      'शाखा': a.branch?.branchName || '-',
      'अर्ज क्र.': a.applicationNo || '-',
      'अर्ज दिनांक': formatDateSafe(a.applicationDate),
      'मंजुरी क्र.': a.sanctionNo || '-',
      'मंजुरी दिनांक': formatDateSafe(a.sanctionDate),
      'ठराव क्र.': a.resolutionNo || '-',
      'CIF क्र.': a.customer?.cifNo || '-',
      'अर्जदार नाव': a.customer ? `${a.customer.firstName || ''} ${a.customer.lastName || ''}`.trim() : '-',
      'कर्ज योजना': a.loanRate?.shortName || a.loanRate?.loanType || '-',
      'मागणी रक्कम (₹)': a.requestedAmount || 0,
      'मंजूर रक्कम (₹)': a.sanctionedAmount || 0,
      'व्याजदर (%)': a.sanctionedInterestRate || a.interestRate || 0,
      'मुदत (महिने)': a.sanctionedDurationMonths || a.durationMonths || 0,
      'स्थिती': a.sanctionStatus || 'Pending',
      'अभिप्राय / कारण': a.rejectionReason || a.scrutinyRemarks || '-'
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'LoanSanctionRegister');
    XLSX.writeFile(wb, `Loan_Sanction_Register_${activeBusinessDate}.xlsx`);
  };

  const currentStatus = selectedApp?.sanctionStatus || 'Pending';
  const applicantDisplayName = selectedApp?.customer
    ? `${selectedApp.customer.firstName || ''} ${selectedApp.customer.middleName || ''} ${selectedApp.customer.lastName || ''}`.replace(/\s+/g, ' ').trim()
    : '';

  return (
    <div className="p-3 max-w-7xl mx-auto w-full space-y-2.5 text-[11.5px] font-sans">
      {/* Passing Mode Banner */}
      {isPassingMode && (
        <div className="bg-gradient-to-r from-amber-500 via-amber-600 to-amber-700 text-white p-2.5 rounded shadow-xs border border-amber-400 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-white shrink-0" />
            <div>
              <div className="font-bold text-xs">व्हाउचर पासिंग तपासणी मोड — कर्ज मंजुरी तपशील (Read-Only)</div>
              <div className="text-[10.5px] text-amber-100">सदर कर्जाची मंजुरी, जामीनदार, तारण व ठराव क्रमांक खालीलप्रमाणे आहेत.</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (onProceedToDisbursement && selectedApp) onProceedToDisbursement(selectedApp);
              else if (onNavigate) onNavigate('loan-process', { subTab: '3', voucherId: voucherIdFromUrl, passingMode: 'true' });
            }}
            className="bg-emerald-800 hover:bg-emerald-900 text-white px-3.5 h-[32px] rounded text-xs font-black border border-emerald-500 cursor-pointer"
          >
            पुढील टप्पा: कर्ज वाटप पास करा ➔
          </button>
        </div>
      )}

      {/* Top CBS Header Banner */}
      <div className="bg-white px-3.5 py-2.5 rounded shadow-xs border border-slate-200 border-b-2 border-b-primary flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0">
            <Award size={17} className="stroke-[2.3]" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-sm sm:text-[15px] font-bold text-slate-900 tracking-tight">
                २. कर्ज मंजुरी व छाननी कक्ष
              </h1>
              <span className="text-[11px] font-semibold text-primary font-mono hidden md:inline">(Loan Sanction & Appraisal)</span>
              {selectedApp && (
                <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${
                  currentStatus === 'Sanctioned'
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : currentStatus === 'Rejected'
                    ? 'bg-rose-100 text-rose-800 border-rose-300'
                    : currentStatus === 'OnHold'
                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                    : 'bg-blue-50 text-blue-800 border-blue-200'
                }`}>
                  {currentStatus === 'Sanctioned'
                    ? `मंजूर (${selectedApp.sanctionNo || selectedApp.applicationNo})`
                    : currentStatus === 'Rejected'
                    ? `नामंजूर (${selectedApp.applicationNo})`
                    : currentStatus === 'OnHold'
                    ? `होल्ड (${selectedApp.applicationNo})`
                    : `मंजुरी बाकी (${selectedApp.applicationNo})`}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 font-medium mt-0.5">
              ३६०° पतपात्रता, जामीनदार व संचालक शिफारस तपासणी, सुवर्ण/ठेव तारण मूल्यांकन, ठराव नोंदणी व मंजुरी पत्र
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {selectedApp && currentStatus === 'Sanctioned' && (
            <button
              type="button"
              onClick={() => setPrintLetterApp(selectedApp)}
              className="px-3 h-[32px] bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 rounded text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-emerald-700" />
              <span>मंजुरी पत्र (A4)</span>
            </button>
          )}

          {!isPassingMode && (
            <button
              type="button"
              onClick={() => fetchPendingQueue(selectedBranchId)}
              className="px-3 h-[32px] bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              title="प्रलंबित यादी रिफ्रेश करा"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>रिफ्रेश</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setShowRegisterModal(true);
              fetchRegisterList(registerBranchFilter, registerStatusTab);
            }}
            className="px-3 h-[32px] bg-primary hover:opacity-90 text-white rounded text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>मंजुरी नोंदवही</span>
          </button>
        </div>
      </div>

      {/* Pending Application Queue Selector Bar */}
      {!isPassingMode && (
        <div className="bg-white p-3 rounded border border-slate-200 shadow-xs grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
          <div className="md:col-span-3">
            <label className={labelClass}>शाखा (Branch)</label>
            <select
              value={selectedBranchId}
              onChange={(e) => {
                const nextB = Number(e.target.value);
                setSelectedBranchId(nextB);
                setSelectedApp(null);
                setAppraisal(null);
              }}
              disabled={!isHO && Boolean(lockedBranchId)}
              className={`${inputClass} font-semibold ${!isHO && lockedBranchId ? 'bg-slate-100 cursor-not-allowed' : ''}`}
            >
              {(lockedBranchId ? branches.filter((b: any) => b.branchID === lockedBranchId) : branches).map((b: any) => (
                <option key={b.branchID} value={b.branchID}>
                  {b.branchName} ({b.branchCode || 'HQ'})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-9">
            <label className={labelClass}>
              मंजुरीसाठी प्रलंबित कर्ज अर्ज निवडा (Pending Applications Queue — {loadingQueue ? 'लोड होत आहे...' : `${pendingQueue.length} प्रलंबित`}) *
            </label>
            <select
              value={selectedApp?.loanApplicationID || ''}
              onChange={(e) => {
                const id = Number(e.target.value);
                const found = pendingQueue.find(a => a.loanApplicationID === id);
                if (found) loadApplicationIntoForm(found);
                else {
                  setSelectedApp(null);
                  setAppraisal(null);
                }
              }}
              className={`${inputClass} font-bold text-[#4A1410]`}
            >
              <option value="">-- छाननी व मंजुरीसाठी प्रलंबित कर्ज अर्ज निवडा --</option>
              {selectedApp && !pendingQueue.some(p => p.loanApplicationID === selectedApp.loanApplicationID) && (
                <option value={selectedApp.loanApplicationID}>
                  [{selectedApp.sanctionStatus || 'Loaded'}] {selectedApp.applicationNo} — {applicantDisplayName} — मागणी: ₹{Number(selectedApp.requestedAmount || 0).toLocaleString('en-IN')}
                </option>
              )}
              {pendingQueue.map((a: any) => {
                const cName = a.customer ? `${a.customer.firstName || ''} ${a.customer.middleName || ''} ${a.customer.lastName || ''}`.replace(/\s+/g, ' ').trim() : 'अर्जदार';
                const scheme = a.loanRate?.shortName || a.loanRate?.loanType || 'कर्ज';
                const holdTag = a.sanctionStatus === 'OnHold' ? ' [⏸️ होल्ड]' : '';
                return (
                  <option key={a.loanApplicationID} value={a.loanApplicationID}>
                    {a.applicationNo}{holdTag} — {cName} ({a.customer?.cifNo || '-'}) — {scheme} — मागणी: ₹{Number(a.requestedAmount || 0).toLocaleString('en-IN')}
                  </option>
                );
              })}
            </select>
          </div>
        </div>
      )}

      {/* Alerts */}
      {error && (
        <div className="mb-2 p-2 bg-rose-50 border border-rose-300 text-rose-800 rounded-sm flex items-center gap-2 text-xs font-bold">
          <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError('')} className="text-gray-500 hover:text-gray-800 cursor-pointer">✕</button>
        </div>
      )}

      {success && (
        <div className="mb-2.5 p-2.5 bg-emerald-50 border border-emerald-400 text-emerald-950 rounded-sm flex flex-wrap items-center justify-between gap-2 text-xs font-bold shadow-2xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{success}</span>
          </div>
          {selectedApp?.sanctionStatus === 'Sanctioned' && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPrintLetterApp(selectedApp)}
                className="px-3 py-1 bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-400 rounded-sm text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>🖨️ मंजुरी पत्र प्रिव्ह्यू</span>
              </button>
              {onProceedToDisbursement && !isPassingMode && (
                <button
                  type="button"
                  onClick={() => onProceedToDisbursement(selectedApp)}
                  className="px-3.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded-sm text-xs font-black flex items-center gap-1 cursor-pointer shadow-2xs"
                >
                  <span>पुढील टप्पा: ३. कर्ज वितरण करा</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {!selectedApp ? (
        <div className="bg-white border border-dashed border-gray-300 rounded-sm p-8 text-center text-gray-500 space-y-2">
          <FileCheck className="w-8 h-8 text-primary/60 mx-auto" />
          <div className="text-xs font-bold text-gray-700">छाननी व मंजुरीसाठी वरून प्रलंबित कर्ज अर्ज निवडा</div>
          <p className="text-[11px] text-gray-500">
            किंवा आधी मंजूर / नामंजूर झालेले अर्ज पाहण्यासाठी वरील <b>📋 मंजुरी नोंदवही</b> बटणावर क्लिक करा.
          </p>
        </div>
      ) : (
        <fieldset disabled={isPassingMode} className="contents">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
            {/* ================================================================= */}
            {/* LEFT COLUMN (5 cols): STRICTLY READ-ONLY APPLICATION & 360° CHECKS */}
            {/* ================================================================= */}
            <div className="lg:col-span-5 lg:sticky lg:top-2 space-y-2.5">
              {/* Left Card A: Original Loan Application Details (Read-Only Reference) */}
              <div className="bg-white p-3 rounded border border-slate-200 border-t-2 border-t-primary space-y-2.5 shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-200 pb-1.5 gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <FileText className="w-3.5 h-3.5 text-primary shrink-0" />
                    <h2 className="text-xs font-bold text-primary truncate">
                      मूळ कर्ज मागणी अर्ज तपशील (Application Details)
                    </h2>
                  </div>
                  {!isPassingMode && onBackToApplication ? (
                    <button
                      type="button"
                      onClick={() => onBackToApplication(selectedApp)}
                      className="text-[9.5px] px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded font-bold shrink-0 cursor-pointer"
                      title="मूळ अर्जात दुरुस्ती करण्यासाठी परत जा"
                    >
                      अर्ज संपादित करा
                    </button>
                  ) : (
                    <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                      फक्त वाचन
                    </span>
                  )}
                </div>

                {/* Applicant & Co-Borrower Banner */}
                <div className="p-2.5 bg-gradient-to-r from-[#FDF4EF] via-slate-50 to-[#FEF6EC] border border-amber-200/80 rounded space-y-1.5 text-[11px]">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-black text-slate-900 text-xs truncate">
                        {applicantDisplayName || '-'}
                      </div>
                      <div className="text-[10.5px] text-slate-600 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-0.5">
                        {selectedApp.customer?.mobileNo && (
                          <span className="font-mono">मो.: {selectedApp.customer.mobileNo}</span>
                        )}
                        {(selectedApp.customer?.village || selectedApp.customer?.address) && (
                          <span className="truncate">
                            पत्ता: {selectedApp.customer.village || selectedApp.customer.address}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="font-mono font-bold text-[10px] text-primary bg-white px-2 py-0.5 rounded border border-amber-300 shrink-0">
                      CIF: {selectedApp.customer?.cifNo || '-'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 border-t border-amber-200/60 text-[10.5px] text-slate-700">
                    <span>अर्ज क्र.: <b className="font-mono text-slate-900">{selectedApp.applicationNo || '-'}</b></span>
                    <span>अर्ज दि.: <b>{formatDateSafe(selectedApp.applicationDate)}</b></span>
                    <span>शाखा: <b>{selectedApp.branch?.branchName || branches.find((b: any) => b.branchID === selectedApp.branchID)?.branchName || '-'}</b></span>
                  </div>

                  {(selectedApp.coCustomer || selectedApp.coCustomer2) && (
                    <div className="pt-1 border-t border-amber-200/60 flex flex-wrap gap-1.5 text-[10px]">
                      {selectedApp.coCustomer && (
                        <span className="bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-700">
                          सह-कर्जदार १: <b>{`${selectedApp.coCustomer.firstName || ''} ${selectedApp.coCustomer.lastName || ''}`.trim()}</b>
                          {selectedApp.coCustomer.cifNo ? ` (${selectedApp.coCustomer.cifNo})` : ''}
                        </span>
                      )}
                      {selectedApp.coCustomer2 && (
                        <span className="bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-700">
                          सह-कर्जदार २: <b>{`${selectedApp.coCustomer2.firstName || ''} ${selectedApp.coCustomer2.lastName || ''}`.trim()}</b>
                          {selectedApp.coCustomer2.cifNo ? ` (${selectedApp.coCustomer2.cifNo})` : ''}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Read-Only Application Financial Summary Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[10.5px]">
                  <div className="p-2 rounded bg-slate-50 border border-slate-200 col-span-2 sm:col-span-2">
                    <div className="text-[10px] text-slate-500 font-semibold">कर्ज योजना (Scheme)</div>
                    <div className="font-bold text-slate-900 truncate mt-0.5" title={currentScheme?.loanType || ''}>
                      {currentScheme?.shortName || currentScheme?.loanType || '-'}
                    </div>
                  </div>
                  <div className="p-2 rounded bg-emerald-50/70 border border-emerald-200">
                    <div className="text-[10px] text-emerald-800 font-semibold">मागणी रक्कम</div>
                    <div className="font-mono font-black text-emerald-900 text-xs mt-0.5">
                      ₹{Number(selectedApp.requestedAmount || 0).toLocaleString('en-IN')}
                    </div>
                  </div>
                  <div className="p-2 rounded bg-slate-50 border border-slate-200">
                    <div className="text-[10px] text-slate-500 font-semibold">योजना व्याजदर</div>
                    <div className="font-mono font-bold text-[#5A1A14] mt-0.5">
                      {Number(selectedApp.interestRate || currentScheme?.interestRate || 0)}%
                    </div>
                  </div>
                  <div className="p-2 rounded bg-slate-50 border border-slate-200">
                    <div className="text-[10px] text-slate-500 font-semibold">मागणी मुदत / हप्ते</div>
                    <div className="font-mono font-bold text-slate-900 mt-0.5">
                      {selectedApp.durationMonths || 0} महिने ({selectedApp.noOfInstallments || 0} {selectedApp.installmentFrequency || 'मासिक'})
                    </div>
                  </div>
                  <div className="p-2 rounded bg-slate-50 border border-slate-200">
                    <div className="text-[10px] text-slate-500 font-semibold">अंदाजित हप्ता</div>
                    <div className="font-mono font-bold text-slate-900 mt-0.5">
                      ₹{Number(selectedApp.installmentAmount || 0).toLocaleString('en-IN')}
                    </div>
                  </div>
                </div>
              </div>

              {/* Left Card B: Live 360° Credit Appraisal (Read-Only Auto Calculations) */}
              <div className="bg-white p-3 rounded border border-slate-200 border-t-2 border-t-primary space-y-2 shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                  <div className="flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-primary" />
                    <h2 className="text-xs font-bold text-primary">३६०° पतपात्रता व थेट जोखीम विश्लेषण</h2>
                  </div>
                  {loadingAppraisal ? (
                    <span className="text-[10px] text-amber-700 font-bold">तपासत आहे...</span>
                  ) : (
                    <span className="text-[9.5px] text-slate-500 font-semibold">उजवीकडील नोंदीनुसार थेट गणना</span>
                  )}
                </div>

                <div className="space-y-1.5 text-[10.5px]">
                  {/* Check 1: Shares */}
                  <div className={`p-2 rounded border ${additionalShareNeeded > 0 ? 'bg-amber-50/70 border-amber-300' : 'bg-emerald-50/70 border-emerald-300'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-700">१) सभासद शेअर भांडवल (5% नियम)</span>
                      <span className="font-mono font-bold text-slate-900">
                        उपलब्ध: ₹{borrowerShares.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className={`mt-0.5 font-bold ${additionalShareNeeded > 0 ? 'text-amber-800' : 'text-emerald-700'}`}>
                      {additionalShareNeeded > 0
                        ? `वाटपातून अतिरिक्त शेअर कपात: ₹${additionalShareNeeded.toLocaleString('en-IN')}`
                        : '✓ पुरेसे शेअर भांडवल उपलब्ध'}
                    </div>
                  </div>

                  {/* Check 2: Existing Borrower Exposure */}
                  <div className={`p-2 rounded border ${appraisal?.borrower?.hasOverdueOwnLoan ? 'bg-rose-50 border-rose-300' : 'bg-slate-50 border-slate-200'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-700">२) कर्जदार चालू कर्जे व बाकी</span>
                      <span className="font-mono font-bold text-slate-900">
                        {appraisal?.borrower?.ownActiveLoansCount || 0} कर्जे | ₹{Number(appraisal?.borrower?.ownLoanOutstanding || 0).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className={`mt-0.5 font-bold ${appraisal?.borrower?.hasOverdueOwnLoan ? 'text-rose-700' : 'text-emerald-700'}`}>
                      {appraisal?.borrower?.hasOverdueOwnLoan
                        ? `⚠️ थकबाकी: ₹${Number(appraisal?.borrower?.ownOverdueAmount || 0).toLocaleString('en-IN')}`
                        : `✓ थकबाकी नाही (बचत शिल्लक: ₹${Number(appraisal?.borrower?.savingsBalance || 0).toLocaleString('en-IN')})`}
                    </div>
                  </div>

                  {/* Check 3: Collateral & LTV */}
                  <div className={`p-2 rounded border ${isLtvExceeded ? 'bg-rose-50 border-rose-300' : 'bg-slate-50 border-slate-200'}`}>
                    <div className="flex justify-between items-center gap-2">
                      <span className="font-bold text-slate-700">३) तारण मूल्यांकन व LTV मर्यादा ({maxLtvPct}%)</span>
                      {effectiveCollateralVal > 0 && (
                        <span className={`font-mono font-black px-1.5 py-0.2 rounded ${isLtvExceeded ? 'bg-rose-200 text-rose-900' : 'bg-emerald-100 text-emerald-800'}`}>
                          प्रत्यक्ष LTV: {currentLtvPct}%
                        </span>
                      )}
                    </div>
                    {effectiveCollateralVal > 0 ? (
                      <div className="flex flex-wrap justify-between items-center mt-0.5 font-mono">
                        <span>तारण मूल्य: <b>₹{effectiveCollateralVal.toLocaleString('en-IN')}</b></span>
                        <span className={isLtvExceeded ? 'text-rose-800 font-bold' : 'text-emerald-800 font-bold'}>
                          कमाल पात्र कर्ज: ₹{maxEligibleByLtv.toLocaleString('en-IN')}
                        </span>
                      </div>
                    ) : (
                      <div className="text-slate-500 mt-0.5">
                        उजवीकडे तारण मूल्य प्रविष्ट केल्यावर कमाल पात्र कर्ज व LTV % दिसेल
                      </div>
                    )}
                  </div>

                  {/* Check 4: Live FOIR Summary (Read-Only) */}
                  <div className={`p-2 rounded border ${foirPct > 60 ? 'bg-rose-50 border-rose-300' : 'bg-slate-50 border-slate-200'}`}>
                    <div className="flex justify-between items-center gap-2">
                      <span className="font-bold text-slate-700">४) उत्पन्नाशी हप्ता प्रमाण (FOIR)</span>
                      <span className={`font-mono font-black px-1.5 py-0.2 rounded ${
                        monthlyInc <= 0
                          ? 'bg-slate-200 text-slate-700'
                          : foirPct > 60
                          ? 'bg-rose-200 text-rose-900'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}>
                        {monthlyInc > 0 ? `${foirPct}%` : 'उत्पन्न प्रविष्ट नाही'}
                      </span>
                    </div>
                    {monthlyInc > 0 && (
                      <div className="flex flex-wrap justify-between items-center mt-0.5 text-[10px] text-slate-600 font-mono">
                        <span>मासिक उत्पन्न: ₹{monthlyInc.toLocaleString('en-IN')}</span>
                        <span className={foirPct > 60 ? 'text-rose-800 font-bold' : 'text-emerald-800 font-bold'}>
                          {foirPct > 60 ? '⚠️ ६०% मर्यादेपेक्षा जास्त बोजा' : '✓ परतफेड क्षमतेत (≤ ६०%)'}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* ================================================================= */}
            {/* RIGHT COLUMN (7 cols): ALL EXACT SANCTION DATA ENTRIES & DECISION */}
            {/* ================================================================= */}
            <div className="lg:col-span-7 space-y-2.5">
              {/* Right Card 1: Authority & Board Resolution */}
              <div className="bg-white p-3 rounded border border-slate-200 border-t-2 border-t-primary space-y-2.5 shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                  <div className="flex items-center gap-1.5">
                    <Landmark className="w-3.5 h-3.5 text-primary" />
                    <h2 className="text-xs font-bold text-primary">१. मंजुरी प्राधिकारी व संचालक मंडळ ठराव तपशील</h2>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className={labelClass}>मंजुरी क्र. (Sanction No)</label>
                    <input
                      type="text"
                      value={form.sanctionNo}
                      readOnly
                      className={`${inputClass} bg-slate-100 font-mono font-bold text-primary`}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>मंजुरी दिनांक (Sanction Date) *</label>
                    <CbsDateInput
                      value={form.sanctionDate}
                      onChange={(e: any) => setForm(p => ({ ...p, sanctionDate: e.target.value }))}
                      className={inputClass}
                      required
                    />
                  </div>
                  <div>
                    <label className={labelClass}>मंजुरी प्राधिकारी (Authority) *</label>
                    <select
                      value={form.sanctionAuthority}
                      onChange={(e) => {
                        const auth = e.target.value;
                        const isDelegated = auth.includes('व्यवस्थापक') || auth.includes('अध्यक्ष');
                        setForm(p => ({
                          ...p,
                          sanctionAuthority: auth,
                          isRatificationPending: isDelegated ? true : p.isRatificationPending
                        }));
                      }}
                      className={`${inputClass} font-bold`}
                    >
                      {SanctionAuthorities.map(a => (
                        <option key={a} value={a}>{a}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                  <div className="sm:col-span-4">
                    <label className={labelClass}>
                      ठराव क्रमांक (Resolution No.) {!form.isRatificationPending && (form.sanctionAuthority.includes('संचालक') || form.sanctionAuthority.includes('समिती')) ? <span className="text-red-500">*</span> : null}
                    </label>
                    <input
                      type="text"
                      value={form.resolutionNo}
                      onChange={(e) => setForm(p => ({ ...p, resolutionNo: e.target.value }))}
                      className={`${inputClass} font-bold`}
                      placeholder="उदा. ठराव क्र. १२/३"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className={labelClass}>सभा दिनांक (Meeting Date)</label>
                    <CbsDateInput
                      value={form.boardMeetingDate}
                      onChange={(e: any) => setForm(p => ({ ...p, boardMeetingDate: e.target.value }))}
                      className={inputClass}
                    />
                  </div>
                  <div className="sm:col-span-4 pb-1">
                    <label className="inline-flex items-center gap-1.5 text-[10.5px] font-bold text-amber-900 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={form.isRatificationPending}
                        onChange={(e) => setForm(p => ({ ...p, isRatificationPending: e.target.checked }))}
                        className="rounded border-gray-300 text-primary focus:ring-primary"
                      />
                      <span>पुढील सभेत कार्योत्तर मंजुरी बाकी</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Right Card 2: Guarantor Selection & Director Recommendation */}
              <div className="bg-white p-3 rounded border border-slate-200 border-t-2 border-t-primary space-y-2.5 shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                  <div className="flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-primary" />
                    <h2 className="text-xs font-bold text-primary">२. जामीनदार निवड व संचालक शिफारस</h2>
                  </div>
                </div>

                {/* Guarantor 1 & Guarantor 2 */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <div>
                    <label className={labelClass}>जामीनदार १ (Guarantor 1)</label>
                    <CustomerSearchSelect
                      customers={nonBorrowerCustomers}
                      value={form.guarantor1CustomerID || ''}
                      onChange={(val) => setForm(p => ({ ...p, guarantor1CustomerID: val ? Number(val) : 0 }))}
                      placeholder="-- जामीनदार १ शोधा (CIF / नाव / मोबाईल) --"
                      isDisabled={isPassingMode}
                      controlHeight={32}
                    />
                    {guarantor1Summary && (
                      <div className={`mt-1 p-1.5 rounded border text-[10px] flex flex-wrap justify-between items-center gap-1 shadow-2xs ${
                        guarantor1Summary.activeGuaranteedLoansCount >= 2
                          ? 'bg-rose-50 border-rose-300 text-rose-900'
                          : 'bg-amber-50 border-amber-300 text-amber-950'
                      }`}>
                        <div>
                          <span>🛡️ <b>{guarantor1Summary.activeGuaranteedLoansCount}</b> चालू जामीन</span>
                          <span className="mx-1 text-gray-400">|</span>
                          <span>बाकी: <b className="font-mono">₹{Number(guarantor1Summary.totalCurrentBalance || 0).toLocaleString('en-IN')}</b></span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedGuarantorForModal(guarantor1Summary)}
                          className="px-2 py-0.5 bg-amber-200 hover:bg-amber-300 text-amber-950 rounded text-[9.5px] font-bold cursor-pointer"
                        >
                          तपशील पहा
                        </button>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className={labelClass}>जामीनदार २ (Guarantor 2)</label>
                    <CustomerSearchSelect
                      customers={guarantor2Candidates}
                      value={form.guarantor2CustomerID || ''}
                      onChange={(val) => setForm(p => ({ ...p, guarantor2CustomerID: val ? Number(val) : 0 }))}
                      placeholder="-- जामीनदार २ शोधा (CIF / नाव / मोबाईल) --"
                      isDisabled={isPassingMode}
                      controlHeight={32}
                    />
                    {guarantor2Summary && (
                      <div className={`mt-1 p-1.5 rounded border text-[10px] flex flex-wrap justify-between items-center gap-1 shadow-2xs ${
                        guarantor2Summary.activeGuaranteedLoansCount >= 2
                          ? 'bg-rose-50 border-rose-300 text-rose-900'
                          : 'bg-amber-50 border-amber-300 text-amber-950'
                      }`}>
                        <div>
                          <span>🛡️ <b>{guarantor2Summary.activeGuaranteedLoansCount}</b> चालू जामीन</span>
                          <span className="mx-1 text-gray-400">|</span>
                          <span>बाकी: <b className="font-mono">₹{Number(guarantor2Summary.totalCurrentBalance || 0).toLocaleString('en-IN')}</b></span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedGuarantorForModal(guarantor2Summary)}
                          className="px-2 py-0.5 bg-amber-200 hover:bg-amber-300 text-amber-950 rounded text-[9.5px] font-bold cursor-pointer"
                        >
                          तपशील पहा
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Director Recommendation */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-1.5 border-t border-slate-100">
                  <div className="sm:col-span-8">
                    <label className={labelClass}>संचालक शिफारस (Recommended By Director)</label>
                    <CustomerSearchSelect
                      customers={customers}
                      value={form.recommendedByDirectorID || ''}
                      onChange={(val) => setForm(p => ({ ...p, recommendedByDirectorID: val ? Number(val) : 0 }))}
                      placeholder="-- शिफारस करणारे संचालक निवडा --"
                      isDisabled={isPassingMode}
                      controlHeight={32}
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className={labelClass}>शिफारस रक्कम (₹)</label>
                    <input
                      type="number"
                      value={form.recommendedAmount || ''}
                      onChange={(e) => setForm(p => ({ ...p, recommendedAmount: parseFloat(e.target.value) || 0 }))}
                      className={`${inputClass} font-mono font-bold`}
                    />
                  </div>
                </div>
                {directorSummary && (
                  <div className="p-1.5 bg-purple-50 border border-purple-200 rounded text-[10px] text-purple-900 flex flex-wrap justify-between items-center gap-1 shadow-2xs">
                    <div>
                      <span>👔 <b>{directorSummary.activeRecommendedLoansCount}</b> चालू शिफारस कर्जे</span>
                      <span className="mx-1.5 text-purple-300">|</span>
                      <span><b>{directorSummary.pendingRecommendedAppsCount}</b> अर्ज</span>
                      <span className="mx-1.5 text-purple-300">|</span>
                      <span className="font-mono font-bold text-purple-950">बाकी: ₹{Number(directorSummary.totalRecommendedCurrentBalance || 0).toLocaleString('en-IN')}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedDirectorForModal(directorSummary)}
                      className="px-2 py-0.5 bg-purple-200 hover:bg-purple-300 text-purple-950 rounded text-[9.5px] font-bold cursor-pointer"
                    >
                      तपशील पहा
                    </button>
                  </div>
                )}
              </div>

              {/* Right Card 3: Security, Collateral (Gold / Deposit Modals) & Loan Purpose */}
              <div className="bg-white p-3 rounded border border-slate-200 border-t-2 border-t-primary space-y-2.5 shadow-xs">
                <div className="flex items-center gap-1.5 border-b border-slate-200 pb-1.5">
                  <Landmark className="w-3.5 h-3.5 text-primary" />
                  <h2 className="text-xs font-bold text-primary">३. प्राथमिक तारण व कर्जाचे कारण (Security & Loan Purpose)</h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-5">
                    <div className="flex items-center justify-between h-[16px] mb-1">
                      <label className="text-[11px] leading-[16px] font-bold text-slate-700 truncate">तारण प्रकार (Security Details)</label>
                      {!isPassingMode && (
                        <button
                          type="button"
                          onClick={() => openQuickAddSecurityModal('')}
                          className="text-[9.5px] text-primary hover:text-white hover:bg-primary font-bold inline-flex items-center gap-0.5 cursor-pointer bg-primary/10 px-1.5 py-0.2 rounded border border-primary/30 transition-colors shadow-2xs shrink-0"
                          title="नवीन तारण प्रकार जोडा"
                        >
                          <Plus className="w-3 h-3" />
                          <span>तारण जोडा</span>
                        </button>
                      )}
                    </div>
                    <SearchableSelect
                      options={secOptions}
                      value={form.securityDetails || ''}
                      onChange={(e: any) => setForm(p => ({ ...p, securityDetails: e.target.value }))}
                      placeholder="-- तारण प्रकार निवडा --"
                      searchPlaceholder="तारण प्रकार शोधा (उदा. सोने तारण, वाहन तारण, गहाणखत)..."
                      countLabel="उपलब्ध तारण प्रकार"
                      emptyMessage="कोणताही तारण प्रकार आढळला नाही."
                      emptySubMessage="नवीन तारण प्रकार जोडण्यासाठी खालील बटणावर क्लिक करा."
                      onQuickAdd={!isPassingMode ? (typedText) => openQuickAddSecurityModal(typedText) : undefined}
                      quickAddLabel="+ तारण जोडा"
                      minMenuWidth={0}
                      className={`${inputClass} flex justify-between items-center text-left cursor-pointer`}
                      disabled={isPassingMode}
                    />
                  </div>

                  <div className="sm:col-span-4">
                    <div className="flex items-center justify-between h-[16px] mb-1">
                      <label className="text-[11px] leading-[16px] font-bold text-slate-700 truncate">तारण मूल्य (Security ₹)</label>
                      {!isPassingMode && (
                        <div className="flex items-center gap-1 shrink-0">
                          {isDepositScheme && (
                            <button
                              type="button"
                              onClick={() => setShowDepositModal(true)}
                              className="text-[9.5px] text-emerald-950 font-bold hover:underline inline-flex items-center gap-0.5 cursor-pointer bg-emerald-100/90 px-1.5 py-0.2 rounded border border-emerald-400 shadow-2xs"
                            >
                              <ShieldCheck className="w-3 h-3 text-emerald-700" />
                              <span>
                                {currentScheme?.collateralCategory === 'FixedDeposit'
                                  ? 'FD ठेव'
                                  : currentScheme?.collateralCategory === 'PigmyDeposit'
                                  ? 'पिग्मी'
                                  : currentScheme?.collateralCategory === 'RecurringDeposit'
                                  ? 'RD ठेव'
                                  : 'बचत ठेव'}
                              </span>
                            </button>
                          )}
                          {isGoldScheme && (
                            <button
                              type="button"
                              onClick={() => setShowGoldModal(true)}
                              className="text-[9.5px] text-amber-950 font-bold hover:underline inline-flex items-center gap-1 cursor-pointer bg-gradient-to-r from-amber-100 to-yellow-200 hover:from-amber-200 hover:to-yellow-300 px-1.5 py-0.2 rounded border border-amber-400 shadow-2xs"
                              title="सुवर्ण कर्ज तारण तपशील भरा"
                            >
                              <Sparkles className="w-3 h-3 text-amber-700" />
                              <span>सुवर्ण तारण</span>
                              {goldItems.length > 0 && (
                                <span className="bg-amber-800 text-white rounded-full px-1.5 text-[8.5px] font-mono font-bold">
                                  {goldItems.length}
                                </span>
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <input
                      type="number"
                      value={form.securityValue || ''}
                      onChange={(e) => setForm(p => ({ ...p, securityValue: parseFloat(e.target.value) || 0 }))}
                      className={`${inputClass} font-mono font-bold text-amber-900`}
                      min="0"
                      placeholder="0.00"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label className={labelClass}>कर्जाचे कारण (Loan Purpose)</label>
                    <input
                      type="text"
                      value={form.purpose || ''}
                      onChange={(e) => setForm(p => ({ ...p, purpose: e.target.value }))}
                      className={inputClass}
                      placeholder="उदा. शेती / व्यवसाय"
                    />
                  </div>
                </div>
              </div>

              {/* Right Card 4: Sanctioned Financial Terms (+ Optional Income for FOIR) */}
              <div className="bg-white p-3 rounded border border-slate-200 border-t-2 border-t-primary space-y-2.5 shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-200 pb-1.5 flex-wrap gap-1">
                  <div className="flex items-center gap-1.5">
                    <Percent className="w-3.5 h-3.5 text-primary" />
                    <h2 className="text-xs font-bold text-primary">४. मंजूर कर्ज रक्कम, व्याजदर व परतफेड अटी</h2>
                  </div>
                  {!isPassingMode && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setForm(p => ({ ...p, sanctionedAmount: Number(selectedApp.requestedAmount || 0) }))}
                        className="text-[9.5px] px-1.5 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded border border-slate-300 font-bold cursor-pointer"
                      >
                        १००% मागणी रक्कम
                      </button>
                      {maxEligibleByLtv > 0 && (
                        <button
                          type="button"
                          onClick={() => setForm(p => ({ ...p, sanctionedAmount: Math.min(Number(selectedApp.requestedAmount || maxEligibleByLtv), maxEligibleByLtv) }))}
                          className="text-[9.5px] px-1.5 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 rounded border border-emerald-300 font-bold cursor-pointer"
                        >
                          LTV मर्यादा (₹{maxEligibleByLtv.toLocaleString('en-IN')})
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-12 gap-2">
                  <div className="col-span-6 sm:col-span-3">
                    <label className={labelClass}>मागणी रक्कम (₹ Ref)</label>
                    <input
                      type="text"
                      readOnly
                      value={Number(selectedApp.requestedAmount || 0).toLocaleString('en-IN')}
                      className={`${inputClass} bg-slate-100 font-mono font-bold text-gray-700`}
                    />
                  </div>
                  <div className="col-span-6 sm:col-span-4">
                    <label className={labelClass}>मंजूर कर्ज रक्कम (Sanctioned ₹) *</label>
                    <input
                      type="number"
                      value={form.sanctionedAmount || ''}
                      onChange={(e) => setForm(p => ({ ...p, sanctionedAmount: parseFloat(e.target.value) || 0 }))}
                      className={`${inputClass} font-mono font-black text-emerald-800 border-emerald-400 bg-emerald-50/30`}
                      min="1"
                    />
                  </div>
                  <div className="col-span-6 sm:col-span-2">
                    <label className={labelClass}>व्याजदर (%) *</label>
                    <input
                      type="number"
                      step="0.01"
                      value={form.sanctionedInterestRate || ''}
                      onChange={(e) => setForm(p => ({ ...p, sanctionedInterestRate: parseFloat(e.target.value) || 0 }))}
                      className={`${inputClass} font-mono font-bold text-[#5A1A14]`}
                    />
                  </div>
                  <div className="col-span-6 sm:col-span-3">
                    <label className={labelClass}>मंजूर मुदत (महिने) *</label>
                    <input
                      type="number"
                      value={form.sanctionedDurationMonths || ''}
                      onChange={(e) => setForm(p => ({ ...p, sanctionedDurationMonths: parseInt(e.target.value, 10) || 0 }))}
                      className={`${inputClass} font-mono font-bold`}
                      min="1"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-12 gap-2">
                  <div className="col-span-6 sm:col-span-3">
                    <label className={labelClass}>हप्ता प्रकार</label>
                    <select
                      value={form.installmentFrequency}
                      onChange={(e) => setForm(p => ({ ...p, installmentFrequency: e.target.value }))}
                      className={inputClass}
                    >
                      {InstallmentFrequencies.map(f => (
                        <option key={f} value={f}>{f}</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-6 sm:col-span-2">
                    <label className={labelClass}>हप्ते संख्या *</label>
                    <input
                      type="number"
                      value={form.sanctionedNoOfInstallments || ''}
                      onChange={(e) => setForm(p => ({ ...p, sanctionedNoOfInstallments: parseInt(e.target.value, 10) || 1 }))}
                      className={`${inputClass} font-mono`}
                      min="1"
                    />
                  </div>
                  <div className="col-span-12 sm:col-span-4">
                    <div className="flex justify-between items-center h-[16px] mb-1">
                      <label className="text-[11px] leading-[16px] font-bold text-slate-700 truncate">मंजूर हप्ता रक्कम (₹) *</label>
                      {isManualEmi && !isPassingMode && (
                        <button
                          type="button"
                          onClick={() => setIsManualEmi(false)}
                          className="text-[9.5px] text-primary font-bold hover:underline cursor-pointer shrink-0"
                        >
                          ऑटो
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        value={form.sanctionedInstallmentAmount || ''}
                        onChange={(e) => {
                          setIsManualEmi(true);
                          setForm(p => ({ ...p, sanctionedInstallmentAmount: parseFloat(e.target.value) || 0 }));
                        }}
                        className={`${inputClass} font-mono font-bold text-emerald-800`}
                      />
                      <button
                        type="button"
                        onClick={handleOpenSchedulePreview}
                        className="px-2.5 h-[32px] bg-primary hover:opacity-90 text-white rounded text-[10.5px] font-bold shrink-0 cursor-pointer inline-flex items-center gap-1"
                        title="मंजूर हप्ता वेळापत्रक पहा"
                      >
                        <Calculator className="w-3.5 h-3.5" />
                        <span>पत्रक</span>
                      </button>
                    </div>
                  </div>
                  <div className="col-span-4 sm:col-span-3">
                    <label className={labelClass}>सवलत काळ (महिने)</label>
                    <input
                      type="number"
                      min="0"
                      value={form.moratoriumMonths}
                      onChange={(e) => setForm(p => ({ ...p, moratoriumMonths: Math.max(0, parseInt(e.target.value, 10) || 0) }))}
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1 border-t border-slate-100">
                  <div className="sm:col-span-4">
                    <label className={labelClass}>वाटप परवानगी पद्धत</label>
                    <select
                      value={form.disbursementModeAllowed}
                      onChange={(e) => setForm(p => ({ ...p, disbursementModeAllowed: e.target.value }))}
                      className={inputClass}
                    >
                      <option value="Single">एकरकमी पूर्ण वाटप (Single)</option>
                      <option value="MultiTranche">टप्प्याटप्प्याने (Multi-Tranche)</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className={labelClass}>मंजुरी वैधता</label>
                    <select
                      value={form.sanctionValidityDays}
                      onChange={(e) => setForm(p => ({ ...p, sanctionValidityDays: Number(e.target.value) }))}
                      className={inputClass}
                    >
                      <option value={15}>१५ दिवस</option>
                      <option value={30}>३० दिवस</option>
                      <option value={60}>६० दिवस</option>
                      <option value={90}>९० दिवस</option>
                      <option value={180}>१८० दिवस</option>
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className={labelClass}>मासिक उत्पन्न (₹ ऐच्छिक)</label>
                    <input
                      type="number"
                      value={form.monthlyIncome}
                      onChange={(e) => setForm(p => ({ ...p, monthlyIncome: e.target.value }))}
                      className={`${inputClass} font-mono`}
                      placeholder="उदा. 35000"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className={labelClass}>इतर हप्ते (₹ ऐच्छिक)</label>
                    <input
                      type="number"
                      value={form.existingMonthlyObligations}
                      onChange={(e) => setForm(p => ({ ...p, existingMonthlyObligations: e.target.value }))}
                      className={`${inputClass} font-mono`}
                      placeholder="0"
                    />
                  </div>
                </div>
              </div>

              {/* Right Card 5: Clean Remarks & Decision Actions */}
              <div className="bg-white p-3 rounded border border-slate-200 border-t-2 border-t-primary space-y-2.5 shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                  <span className="text-xs font-bold text-primary">५. छाननी अभिप्राय व अंतिम निर्णय</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className={labelClass}>छाननी / होल्ड अभिप्राय (Scrutiny / Hold Query)</label>
                    <input
                      type="text"
                      value={form.scrutinyRemarks}
                      onChange={(e) => setForm(p => ({ ...p, scrutinyRemarks: e.target.value }))}
                      className={inputClass}
                      placeholder="कागदपत्रे पूर्तता / तपासणी शेरा..."
                    />
                  </div>
                  <div>
                    <label className={labelClass}>नामंजूर करण्याचे कारण (फक्त Reject करताना आवश्यक)</label>
                    <input
                      type="text"
                      value={form.rejectionReason}
                      onChange={(e) => setForm(p => ({ ...p, rejectionReason: e.target.value }))}
                      className={inputClass}
                      placeholder="उदा. अपुरी परतफेड क्षमता / थकबाकी..."
                    />
                  </div>
                </div>

                {!isPassingMode && (
                  <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {onBackToApplication && (
                        <button
                          type="button"
                          onClick={() => onBackToApplication(selectedApp)}
                          className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-sm text-xs font-bold cursor-pointer"
                        >
                          ← अर्जावर परत जा
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleDecisionSubmit('Rejected')}
                        className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 rounded-sm text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>नामंजूर (Reject)</span>
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleDecisionSubmit('OnHold')}
                        className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-sm text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <PauseCircle className="w-3.5 h-3.5" />
                        <span>होल्ड / त्रुटी</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleDecisionSubmit('Sanctioned')}
                        className="px-5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-sm text-xs font-black flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{saving ? 'प्रक्रिया सुरू...' : currentStatus === 'Sanctioned' ? 'मंजुरी अद्यतनित करा (Update Sanction)' : 'कर्ज मंजूर करा (Approve & Sanction)'}</span>
                      </button>

                      {currentStatus === 'Sanctioned' && onProceedToDisbursement && (
                        <button
                          type="button"
                          onClick={() => onProceedToDisbursement(selectedApp)}
                          className="px-4 py-1.5 bg-primary hover:opacity-90 text-white rounded-sm text-xs font-black flex items-center gap-1 shadow-xs cursor-pointer"
                        >
                          <span>वाटप करा ➔</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </fieldset>
      )}

      {/* ===================================================================== */}
      {/* MODAL 1: GUARANTOR PROFILE & SUMMARY POPUP                            */}
      {/* ===================================================================== */}
      {selectedGuarantorForModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-3 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-md shadow-2xl border border-gray-300 max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="bg-primary text-white px-4 py-2.5 flex justify-between items-center shrink-0 border-b border-primary/20">
              <h3 className="font-bold text-sm flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-white" />
                <span>जामीनदाराचे सविस्तर तपशील (Guarantor Profile & Summary)</span>
              </h3>
              <button
                type="button"
                onClick={() => setSelectedGuarantorForModal(null)}
                className="text-white/80 hover:text-white hover:bg-white/10 p-1 rounded cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-3.5 text-xs max-h-[75vh] overflow-y-auto space-y-3 bg-slate-50/50 flex-1">
              <div className="bg-white border border-slate-300 rounded-sm p-3 shadow-xs">
                <div className="text-xs font-bold text-primary border-b pb-1 mb-2 flex justify-between items-center">
                  <span>👤 जामीनदाराची वैयक्तिक व वित्तीय माहिती</span>
                  <span className="bg-primary/10 text-primary text-[10px] px-2 py-0.5 rounded-full font-mono font-bold">
                    {selectedGuarantorForModal.cifNo ? `CIF: ${selectedGuarantorForModal.cifNo}` : `Code: ${selectedGuarantorForModal.memberCode}`}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div>
                    <span className="text-gray-500 block">नाव:</span>
                    <span className="font-bold text-gray-900">{selectedGuarantorForModal.memberName}</span>
                  </div>
                  <div>
                    <span className="text-gray-500 block">सभासद कोड:</span>
                    <span className="font-semibold text-gray-700 font-mono">{selectedGuarantorForModal.memberCode || '-'}</span>
                  </div>
                  <div>
                    <span className="text-gray-500 block">मोबाईल नं:</span>
                    <span className="font-semibold text-gray-700 font-mono">{selectedGuarantorForModal.mobileNo || '-'}</span>
                  </div>
                  <div>
                    <span className="text-gray-500 block">व्यवसाय:</span>
                    <span className="font-semibold text-gray-700">{selectedGuarantorForModal.occupation || '-'}</span>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="text-gray-500 block">पत्ता / गाव:</span>
                    <span className="font-semibold text-gray-700">{selectedGuarantorForModal.address || selectedGuarantorForModal.village || '-'}</span>
                  </div>
                  <div>
                    <span className="text-gray-500 block">भाग भांडवल (Shares):</span>
                    <span className="font-bold text-emerald-700 font-mono">₹{Number(selectedGuarantorForModal.sharesBalance || 0).toLocaleString('en-IN')}</span>
                  </div>
                  <div>
                    <span className="text-gray-500 block">बचत जमा (Savings):</span>
                    <span className="font-bold text-[#9A3412] font-mono">₹{Number(selectedGuarantorForModal.savingsBalance || 0).toLocaleString('en-IN')}</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-amber-50 p-2.5 rounded-sm border border-amber-200 text-center">
                <div>
                  <div className="text-gray-600 text-[10px] font-bold">स्वतःचे कर्ज / बाकी</div>
                  <div className="font-black text-[#4A1410] text-xs font-mono">₹{Number(selectedGuarantorForModal.ownTotalBalance || 0).toLocaleString('en-IN')}</div>
                </div>
                <div>
                  <div className="text-gray-600 text-[10px] font-bold">चालू जामीन कर्जे</div>
                  <div className="font-black text-[#5A1A14] text-xs">{selectedGuarantorForModal.activeGuaranteedLoansCount || 0} खाते</div>
                </div>
                <div>
                  <div className="text-gray-600 text-[10px] font-bold">प्रलंबित जामीन अर्ज</div>
                  <div className="font-black text-amber-800 text-xs">{selectedGuarantorForModal.pendingGuaranteedAppsCount || 0} अर्ज</div>
                </div>
                <div>
                  <div className="text-gray-600 text-[10px] font-bold">जामीन कर्ज बाकी</div>
                  <div className="font-black text-rose-800 text-xs font-mono">₹{Number(selectedGuarantorForModal.totalCurrentBalance || 0).toLocaleString('en-IN')}</div>
                </div>
              </div>

              {selectedGuarantorForModal.ownLoans && selectedGuarantorForModal.ownLoans.length > 0 && (
                <div className="border border-amber-200 bg-orange-50/40 p-2.5 rounded-sm">
                  <h4 className="font-bold text-[#5A1A14] mb-1 border-b border-amber-200 pb-1 text-[11px]">
                    १. जामीनदाराची स्वतःची / सह-कर्जदार कर्ज खाती (Own Loans)
                  </h4>
                  <table className="w-full border-collapse border border-amber-200 text-[10px] bg-white leading-tight">
                    <thead>
                      <tr className="bg-orange-100 font-bold text-[#5A1A14]">
                        <th className="border p-1 text-left">खाते क्र.</th>
                        <th className="border p-1 text-left">कर्जदार</th>
                        <th className="border p-1 text-left">प्रकार</th>
                        <th className="border p-1 text-right">मंजूर रक्कम</th>
                        <th className="border p-1 text-right">सध्याची बाकी</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono">
                      {selectedGuarantorForModal.ownLoans.map((item: any, idx: number) => (
                        <tr key={idx} className="hover:bg-orange-50/50">
                          <td className="border p-1 font-bold text-primary">{item.loanAccountNo}</td>
                          <td className="border p-1 font-semibold text-gray-800 font-sans">{item.borrowerName}</td>
                          <td className="border p-1 font-sans">{item.loanType}</td>
                          <td className="border p-1 text-right">₹{Number(item.sanctionedAmount || 0).toLocaleString('en-IN')}</td>
                          <td className="border p-1 text-right font-bold text-rose-700">₹{Number(item.currentBalance || 0).toLocaleString('en-IN')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div>
                <h4 className="font-bold text-gray-800 mb-1 border-b pb-1 text-[11px]">२. जामीन राहिलेली चालू कर्ज खाती (Active Guaranteed Loans)</h4>
                {!selectedGuarantorForModal.guaranteedLoans || selectedGuarantorForModal.guaranteedLoans.length === 0 ? (
                  <p className="text-gray-400 italic mb-2 text-[11px]">कोणतेही चालू जामीन कर्ज खाते नाही.</p>
                ) : (
                  <table className="w-full border-collapse border border-gray-300 mb-2 text-[10px] bg-white leading-tight">
                    <thead>
                      <tr className="bg-[#5A1A14] font-bold text-amber-50">
                        <th className="border p-1 text-left">खाते क्र.</th>
                        <th className="border p-1 text-left">मुख्य कर्जदार</th>
                        <th className="border p-1 text-left">प्रकार</th>
                        <th className="border p-1 text-right">मंजूर रक्कम</th>
                        <th className="border p-1 text-right">सध्याची बाकी</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono">
                      {selectedGuarantorForModal.guaranteedLoans.map((item: any, idx: number) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          <td className="border p-1 font-bold text-primary">{item.loanAccountNo}</td>
                          <td className="border p-1 font-semibold text-gray-800 font-sans">{item.borrowerName}</td>
                          <td className="border p-1 font-sans">{item.loanType}</td>
                          <td className="border p-1 text-right">₹{Number(item.sanctionedAmount || 0).toLocaleString('en-IN')}</td>
                          <td className="border p-1 text-right font-bold text-rose-700">₹{Number(item.currentBalance || 0).toLocaleString('en-IN')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {selectedGuarantorForModal.guaranteedApplications && selectedGuarantorForModal.guaranteedApplications.length > 0 && (
                <div>
                  <h4 className="font-bold text-gray-800 mb-1 border-b pb-1 text-[11px]">३. प्रलंबित जामीन अर्ज (Pending Guaranteed Applications)</h4>
                  <table className="w-full border-collapse border border-gray-300 text-[10px] bg-white leading-tight">
                    <thead>
                      <tr className="bg-amber-100 font-bold text-[#5A1A14]">
                        <th className="border p-1 text-left">अर्ज क्र.</th>
                        <th className="border p-1 text-left">अर्जदार</th>
                        <th className="border p-1 text-left">प्रकार</th>
                        <th className="border p-1 text-right">मागणी / मंजूर रक्कम</th>
                        <th className="border p-1 text-center">स्थिती</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono">
                      {selectedGuarantorForModal.guaranteedApplications.map((item: any, idx: number) => (
                        <tr key={idx}>
                          <td className="border p-1 font-bold text-primary">{item.applicationNo}</td>
                          <td className="border p-1 font-sans">{item.borrowerName}</td>
                          <td className="border p-1 font-sans">{item.loanType}</td>
                          <td className="border p-1 text-right">₹{Number(item.requestedAmount || 0).toLocaleString('en-IN')}</td>
                          <td className="border p-1 text-center font-sans">{item.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="bg-slate-50 p-2.5 border-t border-gray-200 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedGuarantorForModal(null)}
                className="bg-slate-200 hover:bg-slate-300 text-slate-800 px-4 py-1 rounded-sm text-xs font-bold cursor-pointer"
              >
                बंद करा (Close)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 2: DIRECTOR RECOMMENDATION SUMMARY POPUP                        */}
      {/* ===================================================================== */}
      {selectedDirectorForModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-3 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-md shadow-2xl border border-gray-300 max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="bg-purple-900 text-white px-4 py-2.5 flex justify-between items-center shrink-0 border-b border-purple-800">
              <h3 className="font-bold text-sm flex items-center gap-1.5">
                <UserCheck className="w-4 h-4 text-white" />
                <span>👔 संचालक शिफारस सविस्तर तपशील (Director Recommendation Summary)</span>
              </h3>
              <button
                type="button"
                onClick={() => setSelectedDirectorForModal(null)}
                className="text-white/80 hover:text-white hover:bg-white/10 p-1 rounded cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-3.5 text-xs max-h-[75vh] overflow-y-auto space-y-3 bg-slate-50/50 flex-1">
              <div className="bg-purple-50/50 border border-purple-200 rounded-sm p-3 shadow-xs">
                <div className="text-xs font-bold text-purple-900 border-b border-purple-200 pb-1 mb-2 flex justify-between items-center">
                  <span>👤 संचालक वैयक्तिक माहिती</span>
                  <span className="bg-purple-200 text-purple-950 text-[10px] px-2 py-0.5 rounded-full font-mono font-bold">
                    {selectedDirectorForModal.cifNo || `Code: ${selectedDirectorForModal.directorCode}`}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                  <div>
                    <span className="text-gray-500 block">संचालकाचे नाव:</span>
                    <span className="font-bold text-purple-950">{selectedDirectorForModal.directorName}</span>
                  </div>
                  <div>
                    <span className="text-gray-500 block">सभासद कोड:</span>
                    <span className="font-semibold text-gray-700 font-mono">{selectedDirectorForModal.directorCode || '-'}</span>
                  </div>
                  <div>
                    <span className="text-gray-500 block">मोबाईल नं:</span>
                    <span className="font-semibold text-gray-700 font-mono">{selectedDirectorForModal.mobileNo || '-'}</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 bg-purple-100/60 p-2.5 rounded-sm border border-purple-200 text-center">
                <div>
                  <div className="text-gray-700 text-[10px] font-bold">चालू शिफारस कर्जे</div>
                  <div className="font-black text-purple-950 text-sm">{selectedDirectorForModal.activeRecommendedLoansCount || 0} खाते</div>
                </div>
                <div>
                  <div className="text-gray-700 text-[10px] font-bold">प्रलंबित शिफारस अर्ज</div>
                  <div className="font-black text-amber-800 text-sm">{selectedDirectorForModal.pendingRecommendedAppsCount || 0} अर्ज</div>
                </div>
                <div>
                  <div className="text-gray-700 text-[10px] font-bold">एकूण शिफारस बाकी</div>
                  <div className="font-black text-rose-800 text-sm font-mono">₹{Number(selectedDirectorForModal.totalRecommendedCurrentBalance || 0).toLocaleString('en-IN')}</div>
                </div>
              </div>

              <div>
                <h4 className="font-bold text-gray-800 mb-1 border-b pb-1 text-[11px]">१. संचालकांनी शिफारस केलेली चालू कर्ज खाती (Active Recommended Loans)</h4>
                {!selectedDirectorForModal.recommendedLoans || selectedDirectorForModal.recommendedLoans.length === 0 ? (
                  <p className="text-gray-400 italic mb-2 text-[11px]">कोणतेही चालू शिफारस केलेले कर्ज खाते नाही.</p>
                ) : (
                  <table className="w-full border-collapse border border-gray-300 mb-2 text-[10px] bg-white leading-tight">
                    <thead>
                      <tr className="bg-purple-50 font-bold text-purple-900">
                        <th className="border p-1 text-left">खाते क्र.</th>
                        <th className="border p-1 text-left">कर्जदार नाव</th>
                        <th className="border p-1 text-left">प्रकार</th>
                        <th className="border p-1 text-right">मंजूर रक्कम</th>
                        <th className="border p-1 text-right">सध्याची बाकी</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono">
                      {selectedDirectorForModal.recommendedLoans.map((item: any, idx: number) => (
                        <tr key={idx} className="hover:bg-purple-50/50">
                          <td className="border p-1 font-bold text-primary">{item.loanAccountNo}</td>
                          <td className="border p-1 font-semibold text-gray-800 font-sans">{item.borrowerName}</td>
                          <td className="border p-1 font-sans">{item.loanType}</td>
                          <td className="border p-1 text-right">₹{Number(item.sanctionedAmount || 0).toLocaleString('en-IN')}</td>
                          <td className="border p-1 text-right font-bold text-rose-700">₹{Number(item.currentBalance || 0).toLocaleString('en-IN')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {selectedDirectorForModal.recommendedApplications && selectedDirectorForModal.recommendedApplications.length > 0 && (
                <div>
                  <h4 className="font-bold text-gray-800 mb-1 border-b pb-1 text-[11px]">२. शिफारस केलेले प्रलंबित अर्ज (Pending Recommended Applications)</h4>
                  <table className="w-full border-collapse border border-gray-300 text-[10px] bg-white leading-tight">
                    <thead>
                      <tr className="bg-purple-50 font-bold text-purple-900">
                        <th className="border p-1 text-left">अर्ज क्र.</th>
                        <th className="border p-1 text-left">अर्जदार नाव</th>
                        <th className="border p-1 text-left">प्रकार</th>
                        <th className="border p-1 text-right">रक्कम</th>
                        <th className="border p-1 text-center">स्थिती</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono">
                      {selectedDirectorForModal.recommendedApplications.map((item: any, idx: number) => (
                        <tr key={idx}>
                          <td className="border p-1 font-bold text-primary">{item.applicationNo}</td>
                          <td className="border p-1 font-sans">{item.borrowerName}</td>
                          <td className="border p-1 font-sans">{item.loanType}</td>
                          <td className="border p-1 text-right">₹{Number(item.requestedAmount || 0).toLocaleString('en-IN')}</td>
                          <td className="border p-1 text-center font-sans">{item.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="bg-slate-50 p-2.5 border-t border-gray-200 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedDirectorForModal(null)}
                className="bg-slate-200 hover:bg-slate-300 text-slate-800 px-4 py-1 rounded-sm text-xs font-bold cursor-pointer"
              >
                बंद करा (Close)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 3: GOLD LOAN COLLATERAL DETAILS CRUD MODAL                      */}
      {/* ===================================================================== */}
      {showGoldModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-2 sm:p-3 animate-in fade-in duration-200">
          <div className="bg-white rounded-md shadow-2xl w-full max-w-[97vw] xl:max-w-[1380px] max-h-[95vh] flex flex-col overflow-hidden border border-amber-300">
            <div className="bg-gradient-to-r from-amber-600 via-yellow-600 to-amber-700 text-white px-4 py-2.5 flex justify-between items-center shadow-xs">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-amber-100" />
                <div>
                  <h3 className="text-sm font-bold tracking-wide">सुवर्ण कर्ज तारण तपशील (Gold Loan Collateral Details)</h3>
                  <p className="text-[10px] text-amber-100 font-medium">दागिन्यांचे वजन, कॅरेट शुद्धता, सिस्टीम व सोनाराचे अधिकृत मूल्यांकन आणि फोटो नोंदणी</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowGoldModal(false);
                  stopCamera();
                }}
                className="text-white/80 hover:text-white w-7 h-7 flex items-center justify-center rounded-full font-bold text-base cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-3 space-y-3 overflow-y-auto bg-slate-50/50 flex-1 text-xs">
              <form onSubmit={handleAddGoldItem} className="bg-white p-3 rounded border border-amber-200 shadow-2xs space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
                  <div>
                    <label className={labelClass}>जिन्नस / दागिन्याचे नाव *</label>
                    {!showCustomItemInput ? (
                      <div className="flex gap-1">
                        <select
                          value={goldForm.itemName}
                          onChange={(e) => {
                            if (e.target.value === '__ADD_NEW__') {
                              setShowCustomItemInput(true);
                              setCustomItemText('');
                            } else {
                              setGoldForm(prev => ({ ...prev, itemName: e.target.value }));
                            }
                          }}
                          className={`${inputClass} flex-1`}
                        >
                          {ornamentNames.map((name, i) => (
                            <option key={i} value={name}>{name}</option>
                          ))}
                          <option value="__ADD_NEW__">➕ नवीन जिन्नस टाईप करा...</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            setShowCustomItemInput(true);
                            setCustomItemText('');
                          }}
                          className="bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 px-2 rounded-sm text-xs font-bold cursor-pointer"
                        >
                          ➕
                        </button>
                      </div>
                    ) : (
                      <div className="flex gap-1">
                        <input
                          type="text"
                          value={customItemText}
                          onChange={(e) => setCustomItemText(e.target.value)}
                          placeholder="उदा. सोन्याचे तोडे"
                          className={`${inputClass} flex-1 border-amber-400`}
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (customItemText.trim()) {
                              const trimmed = customItemText.trim();
                              if (!ornamentNames.includes(trimmed)) setOrnamentNames(prev => [...prev, trimmed]);
                              setGoldForm(prev => ({ ...prev, itemName: trimmed }));
                            }
                            setShowCustomItemInput(false);
                          }}
                          className="bg-emerald-600 text-white px-2 rounded-sm text-[10px] font-bold cursor-pointer"
                        >
                          जोडा
                        </button>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className={labelClass}>शुद्धता / कॅरेट (Purity) *</label>
                    <select
                      value={goldForm.purity}
                      onChange={(e) => {
                        const newPurity = e.target.value;
                        const autoVal = calculateGoldItemValuation(goldForm.netWeight, newPurity, goldForm.ratePerGram);
                        setGoldForm(prev => ({
                          ...prev,
                          purity: newPurity,
                          valuationAmount: autoVal,
                          valuerValuation: prev.valuerValuation === '' || prev.valuerValuation === prev.valuationAmount ? autoVal : prev.valuerValuation
                        }));
                      }}
                      className={inputClass}
                    >
                      <option value="24K (99.9%)">24K (99.9%)</option>
                      <option value="22K (91.6%)">22K (91.6% हॉलमार्क)</option>
                      <option value="20K (83.3%)">20K (83.3%)</option>
                      <option value="18K (75.0%)">18K (75.0%)</option>
                    </select>
                  </div>

                  <div>
                    <label className={labelClass}>नग / संख्या (Qty)</label>
                    <input
                      type="number"
                      min="1"
                      value={goldForm.quantity}
                      onChange={(e) => setGoldForm(prev => ({ ...prev, quantity: e.target.value }))}
                      className={`${inputClass} font-mono`}
                    />
                  </div>

                  <div>
                    <label className={labelClass}>ग्रॉस वजन (Gross Wt. g)</label>
                    <input
                      type="number"
                      step="0.001"
                      value={goldForm.grossWeight}
                      onChange={(e) => {
                        const val = e.target.value;
                        setGoldForm(prev => {
                          const shouldSyncNet = prev.netWeight === '' || String(prev.netWeight) === String(prev.grossWeight);
                          const newNet = shouldSyncNet ? val : prev.netWeight;
                          const autoVal = calculateGoldItemValuation(newNet, prev.purity, prev.ratePerGram);
                          return {
                            ...prev,
                            grossWeight: val,
                            netWeight: newNet,
                            valuationAmount: autoVal,
                            valuerValuation: prev.valuerValuation === '' || prev.valuerValuation === prev.valuationAmount ? autoVal : prev.valuerValuation
                          };
                        });
                      }}
                      className={`${inputClass} font-mono`}
                      placeholder="उदा. 15.500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
                  <div>
                    <label className={labelClass}>निव्वळ वजन (Net Wt. g) *</label>
                    <input
                      type="number"
                      step="0.001"
                      value={goldForm.netWeight}
                      onChange={(e) => {
                        const val = e.target.value;
                        const autoVal = calculateGoldItemValuation(val, goldForm.purity, goldForm.ratePerGram);
                        setGoldForm(prev => ({
                          ...prev,
                          netWeight: val,
                          valuationAmount: autoVal,
                          valuerValuation: prev.valuerValuation === '' || prev.valuerValuation === prev.valuationAmount ? autoVal : prev.valuerValuation
                        }));
                      }}
                      className={`${inputClass} font-mono font-bold text-amber-950`}
                      placeholder="उदा. 14.800"
                      required
                    />
                  </div>

                  <div>
                    <label className={labelClass}>दर प्रति ग्रॅम (Rate / g ₹) *</label>
                    <input
                      type="number"
                      value={goldForm.ratePerGram}
                      onChange={(e) => {
                        const val = e.target.value;
                        const autoVal = calculateGoldItemValuation(goldForm.netWeight, goldForm.purity, val);
                        setGoldForm(prev => ({
                          ...prev,
                          ratePerGram: val,
                          valuationAmount: autoVal,
                          valuerValuation: prev.valuerValuation === '' || prev.valuerValuation === prev.valuationAmount ? autoVal : prev.valuerValuation
                        }));
                      }}
                      className={`${inputClass} font-mono`}
                      placeholder="0"
                      required
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-0.5">
                      <label className={labelClass}>सिस्टीम मूल्यांकन (₹)</label>
                      <button
                        type="button"
                        onClick={() => {
                          const autoVal = calculateGoldItemValuation(goldForm.netWeight, goldForm.purity, goldForm.ratePerGram);
                          setGoldForm(prev => ({ ...prev, valuationAmount: autoVal }));
                        }}
                        className="text-[9px] text-emerald-700 hover:underline flex items-center gap-0.5 cursor-pointer"
                      >
                        <RefreshCw className="w-2.5 h-2.5" />
                        <span>पुन्हा काढा</span>
                      </button>
                    </div>
                    <input
                      type="number"
                      value={goldForm.valuationAmount}
                      onChange={(e) => setGoldForm(prev => ({ ...prev, valuationAmount: e.target.value }))}
                      className={`${inputClass} bg-emerald-50/60 text-emerald-800 font-bold font-mono border-emerald-300`}
                    />
                  </div>

                  <div>
                    <label className={labelClass}>शेरा / ओळख खूण</label>
                    <input
                      type="text"
                      value={goldForm.remarks}
                      onChange={(e) => setGoldForm(prev => ({ ...prev, remarks: e.target.value }))}
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="bg-amber-50/70 p-2 rounded border border-amber-200 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2">
                  <div>
                    <label className="text-[10px] font-bold text-gray-700 mb-0.5 block">सोनाराचे नाव (Goldsmith)</label>
                    <input
                      type="text"
                      value={goldForm.valuerName}
                      onChange={(e) => setGoldForm(prev => ({ ...prev, valuerName: e.target.value }))}
                      className={`${inputClass} bg-white`}
                      placeholder="उदा. मे. जगताप सराफ"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-amber-900 mb-0.5 block">सोनाराचे मूल्यांकन (₹) *</label>
                    <input
                      type="number"
                      value={goldForm.valuerValuation}
                      onChange={(e) => setGoldForm(prev => ({ ...prev, valuerValuation: e.target.value }))}
                      className={`${inputClass} bg-amber-100/60 font-bold font-mono text-amber-950 border-amber-400`}
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-700 mb-0.5 block">व्हॅल्युएशन पावती क्र.</label>
                    <input
                      type="text"
                      value={goldForm.valuationReceiptNo}
                      onChange={(e) => setGoldForm(prev => ({ ...prev, valuationReceiptNo: e.target.value }))}
                      className={`${inputClass} bg-white`}
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-700 mb-0.5 block">व्हॅल्युएशन दिनांक</label>
                    <CbsDateInput
                      value={goldForm.valuationDate}
                      onChange={(e: any) => setGoldForm(prev => ({ ...prev, valuationDate: e.target.value }))}
                      className={`${inputClass} bg-white`}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-amber-100">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={startCamera}
                      className="bg-[#B44814] hover:bg-[#9A3412] text-white px-2.5 py-1 rounded text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Camera className="w-3 h-3" />
                      <span>📷 कॅमेऱ्याने फोटो घ्या</span>
                    </button>
                    <label className="bg-slate-700 hover:bg-slate-800 text-white px-2.5 py-1 rounded text-[10px] font-bold flex items-center gap-1 cursor-pointer">
                      <ImageIcon className="w-3 h-3" />
                      <span>📁 फोटो निवडा</span>
                      <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
                    </label>
                    {isUploadingPhoto && <span className="text-[10px] text-amber-700 font-bold">अपलोड होत आहे...</span>}
                    {goldForm.imagePath && (
                      <button
                        type="button"
                        onClick={() => setPreviewImageModal(goldForm.imagePath || null)}
                        className="border border-slate-300 rounded overflow-hidden cursor-pointer"
                      >
                        <img src={goldForm.imagePath} alt="Ornament" className="w-7 h-7 object-cover" />
                      </button>
                    )}
                  </div>

                  <button
                    type="submit"
                    className="bg-amber-600 hover:bg-amber-700 text-white font-bold px-4 py-1.5 rounded-sm text-xs cursor-pointer"
                  >
                    {editingGoldId ? '✓ बदल सेव्ह करा' : '➕ जिन्नस जोडा'}
                  </button>
                </div>
              </form>

              <div className="bg-white rounded border border-slate-200 overflow-x-auto">
                <table className="w-full text-[11px] text-left border-collapse">
                  <thead className="bg-[#5A1A14] text-amber-50 font-bold text-[10px]">
                    <tr>
                      <th className="p-1.5 text-center">#</th>
                      <th className="p-1.5 text-center">फोटो</th>
                      <th className="p-1.5">दागिन्याचे नाव</th>
                      <th className="p-1.5 text-center">कॅरेट</th>
                      <th className="p-1.5 text-center">नग</th>
                      <th className="p-1.5 text-right">ग्रॉस (g)</th>
                      <th className="p-1.5 text-right">निव्वळ (g)</th>
                      <th className="p-1.5 text-right">दर / g</th>
                      <th className="p-1.5 text-right">सिस्टीम मूल्य</th>
                      <th className="p-1.5 text-right">सोनाराचे मूल्य</th>
                      <th className="p-1.5 text-center">कृती</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100 font-mono">
                    {goldItems.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="p-5 text-center text-slate-400 font-sans">कोणताही सोन्याचा जिन्नस जोडलेला नाही.</td>
                      </tr>
                    ) : (
                      goldItems.map((item, idx) => (
                        <tr key={item.id}>
                          <td className="p-1.5 text-center font-sans">{idx + 1}</td>
                          <td className="p-1 text-center">
                            {item.imagePath ? (
                              <button type="button" onClick={() => setPreviewImageModal(item.imagePath || null)} className="cursor-pointer">
                                <img src={item.imagePath} alt="Gold" className="w-6 h-6 object-cover rounded-xs mx-auto" />
                              </button>
                            ) : '-'}
                          </td>
                          <td className="p-1.5 font-bold font-sans">{item.itemName}</td>
                          <td className="p-1.5 text-center">{item.purity}</td>
                          <td className="p-1.5 text-center">{item.quantity}</td>
                          <td className="p-1.5 text-right">{item.grossWeight.toFixed(2)}</td>
                          <td className="p-1.5 text-right font-bold text-amber-900">{item.netWeight.toFixed(2)}</td>
                          <td className="p-1.5 text-right">₹{item.ratePerGram.toLocaleString('en-IN')}</td>
                          <td className="p-1.5 text-right text-emerald-700">₹{item.valuationAmount.toLocaleString('en-IN')}</td>
                          <td className="p-1.5 text-right font-black text-amber-950">₹{(item.valuerValuation || item.valuationAmount).toLocaleString('en-IN')}</td>
                          <td className="p-1.5 text-center font-sans">
                            <div className="inline-flex gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingGoldId(item.id);
                                  setGoldForm({
                                    itemName: item.itemName,
                                    purity: item.purity,
                                    quantity: item.quantity,
                                    grossWeight: item.grossWeight,
                                    netWeight: item.netWeight,
                                    ratePerGram: item.ratePerGram,
                                    valuationAmount: item.valuationAmount,
                                    remarks: item.remarks || '',
                                    imagePath: item.imagePath || '',
                                    valuerName: item.valuerName || '',
                                    valuerValuation: item.valuerValuation || item.valuationAmount,
                                    valuationReceiptNo: item.valuationReceiptNo || '',
                                    valuationDate: item.valuationDate || activeBusinessDate
                                  });
                                }}
                                className="bg-amber-50 text-[#9A3412] px-1.5 py-0.5 rounded text-[10px] font-bold border border-amber-200 cursor-pointer"
                              >
                                बदला
                              </button>
                              <button
                                type="button"
                                onClick={() => setGoldItems(prev => prev.filter(g => g.id !== item.id))}
                                className="bg-rose-50 text-rose-700 px-1.5 py-0.5 rounded text-[10px] font-bold border border-rose-200 cursor-pointer"
                              >
                                काढा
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

            <div className="p-2.5 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3 text-slate-700 font-medium">
                <span>जिन्नस: <strong>{goldItems.length} ({totalGoldItemsCount} नग)</strong></span>
                <span>ग्रॉस: <strong className="font-mono">{totalGoldGrossWeight.toFixed(2)}g</strong></span>
                <span>निव्वळ: <strong className="font-mono text-amber-900">{totalGoldNetWeight.toFixed(2)}g</strong></span>
                <span>सिस्टीम मूल्य: <strong className="font-mono text-emerald-700">₹{totalGoldValuation.toLocaleString('en-IN')}</strong></span>
                <span>सोनार मूल्यांकन: <strong className="font-mono text-amber-950">₹{totalGoldValuerValuation.toLocaleString('en-IN')}</strong></span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowGoldModal(false);
                    stopCamera();
                  }}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-800 px-4 py-1.5 rounded-sm text-xs font-bold cursor-pointer border border-slate-300"
                >
                  रद्द करा
                </button>
                <button
                  type="button"
                  onClick={applyGoldLoanToSanction}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-1.5 rounded-sm text-xs font-bold cursor-pointer"
                >
                  ✅ तारण माहिती अर्जाशी जोडा (Apply)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {isCameraActive && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/80 p-3">
          <div className="bg-slate-900 border border-slate-700 rounded-md p-3 max-w-lg w-full flex flex-col items-center gap-3">
            <div className="w-full flex justify-between items-center text-white pb-1 border-b border-slate-800">
              <span className="text-xs font-bold flex items-center gap-1.5">
                <Camera className="w-4 h-4 text-amber-400" />
                <span>दागिन्याचा फोटो काढा</span>
              </span>
              <button type="button" onClick={stopCamera} className="text-slate-400 hover:text-white cursor-pointer">✕</button>
            </div>
            <div className="w-full bg-black rounded overflow-hidden aspect-video flex items-center justify-center">
              <video ref={videoRef} className="w-full h-full object-contain" playsInline autoPlay muted />
            </div>
            <div className="flex items-center gap-2 w-full justify-between">
              <button type="button" onClick={stopCamera} className="bg-slate-800 text-slate-300 px-3 py-1.5 rounded text-xs font-bold cursor-pointer">रद्द करा</button>
              <button type="button" onClick={capturePhoto} className="bg-emerald-600 text-white px-5 py-1.5 rounded text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                <Camera className="w-4 h-4" />
                <span>📸 फोटो कॅप्चर करा</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {previewImageModal && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/80 p-4" onClick={() => setPreviewImageModal(null)}>
          <div className="bg-white rounded-md p-2 max-w-2xl max-h-[90vh] overflow-hidden flex flex-col items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <div className="w-full flex justify-between items-center px-1 pb-1 border-b">
              <span className="text-xs font-bold text-slate-800">दागिन्याचा फोटो</span>
              <button type="button" onClick={() => setPreviewImageModal(null)} className="text-slate-500 cursor-pointer">
                <ZoomIn className="w-4 h-4 inline mr-1" />✕
              </button>
            </div>
            <img src={previewImageModal} alt="Ornament" className="max-h-[75vh] w-auto object-contain rounded" />
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 4: QUICK-ADD SECURITY TYPE MODAL                                */}
      {/* ===================================================================== */}
      {showAddSecurityModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3">
          <div className="bg-white rounded-md shadow-2xl border border-gray-300 w-full max-w-md overflow-hidden">
            <div className="bg-primary text-white px-3.5 py-2.5 flex justify-between items-center">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-white" />
                <h3 className="font-bold text-xs sm:text-sm">नवीन तारण प्रकार जोडा (Add Security Type)</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddSecurityModal(false);
                  setAddSecurityError('');
                  setNewSecurityTypeName('');
                }}
                className="text-white/80 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3.5 space-y-3 text-xs">
              {addSecurityError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 px-2.5 py-2 rounded text-[11px] font-semibold flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  <span>{addSecurityError}</span>
                </div>
              )}
              <div>
                <label className="block text-[11px] font-bold text-gray-700 mb-1">तारण प्रकाराचे नाव *</label>
                <input
                  type="text"
                  maxLength={100}
                  value={newSecurityTypeName}
                  onChange={(e) => setNewSecurityTypeName(e.target.value)}
                  placeholder="उदा. दुचाकी वाहन तारण / शेतजमीन गहाणखत"
                  className="w-full border border-gray-300 rounded-sm px-2.5 py-1.5 text-xs bg-white font-medium text-gray-900"
                  autoFocus
                />
              </div>
            </div>
            <div className="px-3.5 py-2.5 bg-slate-50 border-t border-gray-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddSecurityModal(false)}
                className="px-3 py-1.5 bg-white text-slate-700 border border-slate-300 rounded-sm text-xs font-bold cursor-pointer"
              >
                रद्द करा
              </button>
              <button
                type="button"
                disabled={addingSecurityType}
                onClick={handleQuickAddSecurityType}
                className="px-4 py-1.5 bg-primary text-white rounded-sm text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{addingSecurityType ? 'जतन होत आहे...' : 'जतन करा व निवडा'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 5: DEPOSIT COLLATERAL SELECTOR MODAL                            */}
      {/* ===================================================================== */}
      <DepositCollateralSelectorModal
        isOpen={showDepositModal}
        onClose={() => setShowDepositModal(false)}
        customerID={Number(selectedApp?.customerID || 0)}
        customerName={applicantDisplayName}
        collateralCategory={currentScheme?.collateralCategory || 'FixedDeposit'}
        maxLtv={Number(currentScheme?.maxLtvPercentage || 85)}
        alreadySelectedIds={depositCollaterals.map((c: any) => c.depositAccountID || c.DepositAccountID)}
        onApply={async (selectedItems, totalVal, summaryText) => {
          setDepositCollaterals(selectedItems);
          setForm(prev => ({
            ...prev,
            securityValue: totalVal,
            securityDetails: summaryText
          }));
          if (selectedApp?.loanApplicationID) {
            try {
              await axios.post(`/api/LoanCollaterals/SaveApplicationCollaterals/${selectedApp.loanApplicationID}`, selectedItems);
            } catch {}
          }
          setSuccess('ठेव तारण माहिती कर्ज मंजुरी अर्जाशी यशस्वीरीत्या जोडली गेली!');
        }}
      />

      {/* ===================================================================== */}
      {/* MODAL 6: LAZY-LOADED LOAN SANCTION & REJECTION REGISTER               */}
      {/* ===================================================================== */}
      {showRegisterModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white rounded-md shadow-2xl border border-gray-300 w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="bg-[#5A1A14] text-white px-4 py-2.5 flex justify-between items-center shrink-0">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-amber-300" />
                <h3 className="font-bold text-xs sm:text-sm">कर्ज मंजुरी व छाननी नोंदवही (Loan Sanction & Rejection Register)</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowRegisterModal(false)}
                className="text-white/80 hover:text-white p-1 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-2.5 bg-slate-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 flex-wrap">
                {[
                  { id: 'All', label: 'सर्व अर्ज' },
                  { id: 'Pending', label: '⏳ मंजुरी बाकी / होल्ड' },
                  { id: 'Sanctioned', label: '✅ मंजूर' },
                  { id: 'Rejected', label: '❌ नामंजूर' }
                ].map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setRegisterStatusTab(tab.id);
                      fetchRegisterList(registerBranchFilter, tab.id);
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-bold border cursor-pointer ${
                      registerStatusTab === tab.id
                        ? 'bg-primary text-white border-primary'
                        : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2 top-2" />
                  <input
                    type="text"
                    value={registerSearch}
                    onChange={(e) => setRegisterSearch(e.target.value)}
                    placeholder="अर्ज क्र., ठराव क्र., नाव, CIF शोधा..."
                    className="pl-7 pr-2 py-1 border border-gray-300 rounded-sm text-xs bg-white w-56 h-[28px]"
                  />
                </div>
                <select
                  value={registerBranchFilter}
                  onChange={(e) => {
                    const b = e.target.value;
                    setRegisterBranchFilter(b);
                    fetchRegisterList(b, registerStatusTab);
                  }}
                  disabled={!isHO}
                  className="px-2 py-1 border border-gray-300 rounded-sm text-xs bg-white h-[28px] font-semibold"
                >
                  {isHO && <option value="all">सर्व शाखा</option>}
                  {branches.map((b: any) => (
                    <option key={b.branchID} value={b.branchID}>{b.branchName}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleExportRegisterExcel}
                  disabled={filteredRegisterRows.length === 0}
                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-sm text-xs font-bold flex items-center gap-1 cursor-pointer h-[28px]"
                >
                  <FileSpreadsheet size={13} />
                  <span>Excel</span>
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-2 bg-slate-100">
              <div className="bg-white rounded-sm border border-gray-200 overflow-hidden">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead className="bg-[#5A1A14] text-amber-50 font-bold sticky top-0">
                    <tr>
                      <th className="px-2 py-1.5 text-center">कृती</th>
                      <th className="px-2 py-1.5">अर्ज क्र. / दि.</th>
                      <th className="px-2 py-1.5">मंजुरी क्र. / ठराव</th>
                      <th className="px-2 py-1.5">अर्जदार व CIF</th>
                      <th className="px-2 py-1.5">योजना</th>
                      <th className="px-2 py-1.5 text-right">मागणी (₹)</th>
                      <th className="px-2 py-1.5 text-right">मंजूर (₹)</th>
                      <th className="px-2 py-1.5 text-center">स्थिती</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {registerLoading ? (
                      <tr>
                        <td colSpan={8} className="p-8 text-center text-gray-500 font-bold">माहिती लोड होत आहे...</td>
                      </tr>
                    ) : filteredRegisterRows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="p-8 text-center text-gray-400 font-bold">कोणतीही नोंद आढळली नाही.</td>
                      </tr>
                    ) : (
                      filteredRegisterRows.map((a: any) => (
                        <tr key={a.loanApplicationID} className="hover:bg-amber-50/40">
                          <td className="px-2 py-1.5 text-center whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  loadApplicationIntoForm(a);
                                  setShowRegisterModal(false);
                                }}
                                className="px-2 py-0.5 bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-300 rounded text-[10px] font-bold cursor-pointer"
                              >
                                निवडा
                              </button>
                              {a.sanctionStatus === 'Sanctioned' && (
                                <button
                                  type="button"
                                  onClick={() => setPrintLetterApp(a)}
                                  className="px-1.5 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded text-[10px] font-bold cursor-pointer"
                                  title="मंजुरी पत्र A4 प्रिव्ह्यू"
                                >
                                  🖨️ पत्र
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-2 py-1.5 font-mono">
                            <div className="font-bold text-primary">{a.applicationNo}</div>
                            <div className="text-[10px] text-gray-500">{formatDateSafe(a.applicationDate)}</div>
                          </td>
                          <td className="px-2 py-1.5">
                            <div className="font-mono font-bold text-gray-800">{a.sanctionNo || '-'}</div>
                            <div className="text-[10px] text-gray-600">{a.resolutionNo ? `ठराव: ${a.resolutionNo}` : (a.sanctionDate ? formatDateSafe(a.sanctionDate) : '-')}</div>
                          </td>
                          <td className="px-2 py-1.5">
                            <div className="font-bold text-gray-900">
                              {a.customer ? `${a.customer.firstName || ''} ${a.customer.lastName || ''}`.trim() : '-'}
                            </div>
                            <div className="text-[10px] font-mono text-gray-500">{a.customer?.cifNo || '-'}</div>
                          </td>
                          <td className="px-2 py-1.5">{a.loanRate?.shortName || a.loanRate?.loanType || '-'}</td>
                          <td className="px-2 py-1.5 text-right font-mono">₹{Number(a.requestedAmount || 0).toLocaleString('en-IN')}</td>
                          <td className="px-2 py-1.5 text-right font-mono font-bold text-emerald-800">
                            {a.sanctionedAmount ? `₹${Number(a.sanctionedAmount).toLocaleString('en-IN')}` : '-'}
                          </td>
                          <td className="px-2 py-1.5 text-center whitespace-nowrap">
                            {a.sanctionStatus === 'Sanctioned' ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">✅ मंजूर</span>
                            ) : a.sanctionStatus === 'Rejected' ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300" title={a.rejectionReason}>❌ नामंजूर</span>
                            ) : a.sanctionStatus === 'OnHold' ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300" title={a.scrutinyRemarks}>⏸️ होल्ड</span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200">⏳ प्रलंबित</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 7: LIVE SCHEDULE PREVIEW                                        */}
      {/* ===================================================================== */}
      {showScheduleModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="bg-white rounded-md shadow-2xl border border-gray-300 w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="bg-primary text-white px-4 py-2 flex justify-between items-center">
              <div className="flex items-center gap-2 text-xs font-bold">
                <Calendar className="w-4 h-4" />
                <span>मंजूर रकमेचे अंदाजित हप्ता वेळापत्रक ({scheduleRows.length} हप्ते)</span>
              </div>
              <button type="button" onClick={() => setShowScheduleModal(false)} className="text-white/80 hover:text-white cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-2">
              <table className="w-full text-[11px] border-collapse">
                <thead className="bg-slate-100 font-bold border-b border-gray-300 sticky top-0">
                  <tr>
                    <th className="p-1.5 text-center">#</th>
                    <th className="p-1.5 text-center">अंदाजित दि.</th>
                    <th className="p-1.5 text-right">मुद्दल (₹)</th>
                    <th className="p-1.5 text-right">व्याज (₹)</th>
                    <th className="p-1.5 text-right">एकूण हप्ता (₹)</th>
                    <th className="p-1.5 text-right">उर्वरित मुद्दल (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 font-mono">
                  {scheduleRows.map((r: any, idx: number) => (
                    <tr key={idx}>
                      <td className="p-1.5 text-center">{r.no}</td>
                      <td className="p-1.5 text-center">{formatDateSafe(r.date)}</td>
                      <td className="p-1.5 text-right">₹{Math.round(r.principal || 0).toLocaleString('en-IN')}</td>
                      <td className="p-1.5 text-right">₹{Math.round(r.interest || 0).toLocaleString('en-IN')}</td>
                      <td className="p-1.5 text-right font-bold text-emerald-800">₹{Math.round((r.principal || 0) + (r.interest || 0)).toLocaleString('en-IN')}</td>
                      <td className="p-1.5 text-right">₹{Math.round(r.closingBalance ?? r.balance ?? 0).toLocaleString('en-IN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 8: A4 LOAN SANCTION LETTER PRINT PREVIEW                        */}
      {/* ===================================================================== */}
      {printLetterApp && (
        <LoanSanctionLetterPrintModal
          application={printLetterApp}
          onClose={() => setPrintLetterApp(null)}
        />
      )}
    </div>
  );
};

export default LoanSanctionMaster;
