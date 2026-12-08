import React, { useState, useEffect, useRef } from 'react';
import {
  FileText,
  Percent,
  CheckCircle,
  XCircle,
  AlertTriangle,
  RotateCcw,
  Plus,
  Save,
  Edit2,
  Trash2,
  Printer,
  FileSpreadsheet,
  Search,
  X,
  BookOpen,
  Layers,
  Landmark,
  Coins,
  ShieldCheck,
  Calendar,
  History,
  RefreshCw
} from 'lucide-react';
import SearchableSelect from './SearchableSelect';
// @ts-ignore
import * as XLSX from 'xlsx';
import CbsDateInput from './common/CbsDateInput';

interface Ledger {
  ledgerID: number;
  ledgerName: string;
  reportType?: string;
  accountType?: string;
  isActive?: boolean;
  accountGroup?: {
    groupName?: string;
    natureOfGroup?: string;
  };
}

interface LoanRate {
  loanRateID: number;
  loanType: string;
  loanCode: string;
  loanLedgerID: number | null;
  interestLedgerID: number | null;
  overdueInterestLedgerID: number | null;
  receivableInterestLedgerID: number | null;
  surchargeLedgerID: number | null;
  recoveryFeeLedgerID: number | null;
  processingFeeLedgerID: number | null;
  interestRate: number;
  overdueInterestRate: number;
  penalInterestGraceDays?: number;
  penalInterestBasis?: string;
  allowManualPenalInRecovery?: boolean;
  isLockerRentApplicable?: boolean;
  lockerRentRate?: number;
  lockerRentBasis?: string;
  lockerRentLedgerID?: number | null;
  isPenalInterestApplicable?: boolean;
  isNoticeFeeApplicable?: boolean;
  noticeFeeRate?: number;
  noticeFeeBasis?: string;
  noticeFeeLedgerID?: number | null;
  isOtherIncomeApplicable?: boolean;
  otherIncomeRate?: number;
  otherIncomeBasis?: string;
  otherIncomeLedgerID?: number | null;
  interestPostingType: string;
  interestPostingFrequency?: string;
  interestCalculationMethod: string;
  shortName: string;
  durationMonths: number;
  installmentType: string;
  installmentCount: number;
  loanInstallmentType: string;
  securityType: string;
  collateralCategory?: string;
  maxLtvPercentage?: number;
  isLienRequired?: boolean;
  isCollateralMandatoryForOpeningBalance?: boolean;
  isActive: boolean;
}

interface LoanRateHistory {
  historyID: number;
  loanRateID: number;
  loanCode: string;
  loanType: string;
  oldInterestRate: number;
  newInterestRate: number;
  oldOverdueRate: number;
  newOverdueRate: number;
  resolutionNo?: string;
  resolutionDate?: string;
  effectiveDate?: string;
  revisionReason?: string;
  changedBy?: string;
  changedAt: string;
}

interface LoanRateMasterProps {
  isReportOnly?: boolean;
}

export default function LoanRateMaster({ isReportOnly = false }: LoanRateMasterProps) {
  const [loanRates, setLoanRates] = useState<LoanRate[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [sansthaName, setSansthaName] = useState<string>('');
  const [sansthaAddress, setSansthaAddress] = useState<string>('');
  const [registrationNo, setRegistrationNo] = useState<string>('');
  const [registrationDate, setRegistrationDate] = useState<string>('');
  
  const [formData, setFormData] = useState({
    loanRateID: 0,
    loanType: 'तारणी',
    loanCode: '',
    loanLedgerID: '',
    interestLedgerID: '',
    overdueInterestLedgerID: '',
    receivableInterestLedgerID: '',
    surchargeLedgerID: '',
    recoveryFeeLedgerID: '',
    processingFeeLedgerID: '',
    interestRate: '',
    overdueInterestRate: '',
    penalInterestGraceDays: '0',
    penalInterestBasis: 'OverduePrincipal',
    allowManualPenalInRecovery: true,
    isLockerRentApplicable: false,
    lockerRentRate: '',
    lockerRentBasis: 'AnnualDays',
    lockerRentLedgerID: '',
    isPenalInterestApplicable: true,
    isNoticeFeeApplicable: false,
    noticeFeeRate: '',
    noticeFeeBasis: 'FlatPrincipal',
    noticeFeeLedgerID: '',
    isOtherIncomeApplicable: false,
    otherIncomeRate: '',
    otherIncomeBasis: 'AnnualDays',
    otherIncomeLedgerID: '',
    interestPostingType: 'कर्जावर',
    interestPostingFrequency: 'मासिक (Monthly)',
    interestCalculationMethod: 'Reducing (घटती पद्धत)',
    shortName: '',
    durationMonths: '',
    installmentType: 'वार्षिक',
    installmentCount: '',
    loanInstallmentType: 'कर्जावरती',
    securityType: 'तारणी',
    collateralCategory: 'None',
    maxLtvPercentage: '85',
    isLienRequired: false,
    isCollateralMandatoryForOpeningBalance: false,
    isActive: true
  });

  const [isEditing, setIsEditing] = useState(false);
  const [showList, setShowList] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const formContainerRef = useRef<HTMLDivElement>(null);
  const loanCodeInputRef = useRef<HTMLInputElement>(null);

  // Board Resolution & Rate Revision State (दोष क्र. ७)
  const [resolutionNo, setResolutionNo] = useState('');
  const [resolutionDate, setResolutionDate] = useState(new Date().toISOString().split('T')[0]);
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().split('T')[0]);
  const [revisionReason, setRevisionReason] = useState('');
  const [originalRates, setOriginalRates] = useState<{ interestRate: number; overdueInterestRate: number } | null>(null);

  // Rate Revision History Modal State
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyList, setHistoryList] = useState<LoanRateHistory[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySearchTerm, setHistorySearchTerm] = useState('');
  const [selectedSchemeFilter, setSelectedSchemeFilter] = useState<string>('ALL');

  const API_URL = '/api/LoanRates';
  const LEDGER_API = '/api/Ledgers';
  const SANSTHA_API = '/api/SansthaDetails';

  useEffect(() => {
    fetchLoanRates();
    fetchLedgers();
    fetchSansthaDetails();
    fetchNextLoanCode();
  }, []);

  const fetchSansthaDetails = async () => {
    try {
      const response = await fetch(SANSTHA_API);
      if (response.ok) {
        const data = await response.json();
        if (data && data.length > 0) {
          setSansthaName(data[0].sansthaName || 'सहकारी पतसंस्था मर्यादित');
          const fullAddr = [data[0].address, data[0].village ? `मु. ${data[0].village}` : '', data[0].taluka ? `ता. ${data[0].taluka}` : '', data[0].district ? `जि. ${data[0].district}` : ''].filter(Boolean).join(', ');
          setSansthaAddress(fullAddr);
          setRegistrationNo(data[0].registrationNo || '');
          setRegistrationDate(data[0].registrationDate || '');
        }
      }
    } catch (error) {
      console.error("Error fetching sanstha details", error);
    }
  };

  const fetchNextLoanCode = async () => {
    try {
      const res = await fetch(`${API_URL}/NextCode`);
      if (res.ok) {
        const data = await res.json();
        if (data && data.nextCode) {
          setFormData(prev => ({ ...prev, loanCode: data.nextCode }));
        }
      }
    } catch (err) {
      console.error("Error fetching next loan code", err);
    }
  };

  const fetchLoanRates = async () => {
    try {
      const response = await fetch(API_URL);
      if (response.ok) {
        const data = await response.json();
        setLoanRates(Array.isArray(data) ? data : []);
      }
    } catch (error) {
      console.error("Error fetching loan rates", error);
      setLoanRates([]);
    }
  };

  const fetchLedgers = async () => {
    try {
      const response = await fetch(LEDGER_API);
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data)) {
          data.sort((a: Ledger, b: Ledger) => (a.ledgerName || '').localeCompare(b.ledgerName || ''));
          setLedgers(data);
        }
      }
    } catch (error) {
      console.error("Error fetching ledgers", error);
    }
  };

  const isGoldSchemeRate = (type?: string, cat?: string, sec?: string) => {
    const c = (cat || '').trim().toLowerCase();
    if (c === 'gold') return true;
    const combined = `${type || ''} ${sec || ''}`.toLowerCase();
    return combined.includes('सोने') || combined.includes('सुवर्ण') || combined.includes('gold');
  };

  const isGoldScheme = isGoldSchemeRate(formData.loanType, formData.collateralCategory, formData.securityType);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement> | { target: { name?: string; value: any } }) => {
    const name = e.target.name;
    if (!name) return;
    const value = e.target.value;
    setFormData(prev => {
      if (name === 'loanType') {
        if (value === 'सोने तारण') {
          return {
            ...prev,
            loanType: value,
            securityType: 'सोने तारण',
            collateralCategory: 'Gold',
            durationMonths: !isEditing && !prev.durationMonths ? '12' : prev.durationMonths,
            installmentType: !isEditing ? 'वार्षिक' : prev.installmentType,
            installmentCount: !isEditing && !prev.installmentCount ? '1' : prev.installmentCount,
            loanInstallmentType: !isEditing ? 'व्याजवरती' : prev.loanInstallmentType,
            interestCalculationMethod: !isEditing ? 'Daily Reducing (दैनिक घटती)' : prev.interestCalculationMethod,
            interestPostingFrequency: !isEditing ? 'लागू नाही (N/A)' : prev.interestPostingFrequency,
            isPenalInterestApplicable: !isEditing ? Boolean(parseFloat(prev.overdueInterestRate || '0') > 0) : prev.isPenalInterestApplicable
          };
        }
        if (prev.collateralCategory === 'Gold' || prev.securityType === 'सोने तारण') {
          const fallbackCategory =
            value === 'विनातारणी' ? 'None' :
            value === 'ठेव तारण' ? 'FixedDeposit' :
            value === 'पगार तारण' ? 'Salary' :
            value === 'गृह कर्ज' ? 'Property' : 'Other';
          const fallbackSecurity =
            value === 'विनातारणी' ? 'विनातारणी' :
            value === 'ठेव तारण' ? 'ठेव तारण' :
            value === 'पगार तारण' ? 'पगार तारण' : 'तारणी';
          return {
            ...prev,
            loanType: value,
            collateralCategory: fallbackCategory,
            securityType: fallbackSecurity
          };
        }
      }
      if (name === 'securityType' && value === 'सोने तारण') {
        return {
          ...prev,
          securityType: value,
          loanType: 'सोने तारण',
          collateralCategory: 'Gold'
        };
      }
      return {
        ...prev,
        [name]: value
      };
    });
  };

  const handleCheckboxChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, checked } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: checked
    }));
  };

  const fetchRevisionHistory = async (loanRateID?: number) => {
    setHistoryLoading(true);
    try {
      const url = loanRateID ? `${API_URL}/${loanRateID}/History` : `${API_URL}/AllHistory`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        setHistoryList(Array.isArray(data) ? data : []);
      } else {
        setHistoryList([]);
      }
    } catch (err) {
      console.error("Error fetching rate history", err);
      setHistoryList([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  const currentInterest = formData.interestRate ? parseFloat(formData.interestRate) : 0;
  const currentOverdue = formData.overdueInterestRate ? parseFloat(formData.overdueInterestRate) : 0;
  const isRateChanged = isEditing && originalRates !== null && (
    Math.abs(currentInterest - (originalRates.interestRate || 0)) > 0.0001 ||
    Math.abs(currentOverdue - (originalRates.overdueInterestRate || 0)) > 0.0001
  );

  const handleNew = () => {
    setFormData({
      loanRateID: 0,
      loanType: 'तारणी',
      loanCode: '',
      loanLedgerID: '',
      interestLedgerID: '',
      overdueInterestLedgerID: '',
      receivableInterestLedgerID: '',
      surchargeLedgerID: '',
      recoveryFeeLedgerID: '',
      processingFeeLedgerID: '',
      interestRate: '',
      overdueInterestRate: '',
      penalInterestGraceDays: '0',
      penalInterestBasis: 'OverduePrincipal',
      allowManualPenalInRecovery: true,
      isLockerRentApplicable: false,
      lockerRentRate: '',
      lockerRentBasis: 'AnnualDays',
      lockerRentLedgerID: '',
      isPenalInterestApplicable: true,
      isNoticeFeeApplicable: false,
      noticeFeeRate: '',
      noticeFeeBasis: 'FlatPrincipal',
      noticeFeeLedgerID: '',
      isOtherIncomeApplicable: false,
      otherIncomeRate: '',
      otherIncomeBasis: 'AnnualDays',
      otherIncomeLedgerID: '',
      interestPostingType: 'कर्जावर',
      interestPostingFrequency: 'मासिक (Monthly)',
      interestCalculationMethod: 'Reducing (घटती पद्धत)',
      shortName: '',
      durationMonths: '',
      installmentType: 'वार्षिक',
      installmentCount: '',
      loanInstallmentType: 'कर्जावरती',
      securityType: 'तारणी',
      collateralCategory: 'None',
      maxLtvPercentage: '85',
      isLienRequired: false,
      isCollateralMandatoryForOpeningBalance: false,
      isActive: true
    });
    setIsEditing(false);
    setOriginalRates(null);
    setResolutionNo('');
    setResolutionDate(new Date().toISOString().split('T')[0]);
    setEffectiveDate(new Date().toISOString().split('T')[0]);
    setRevisionReason('');
    fetchNextLoanCode();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    const trimmedType = (formData.loanType || '').trim();
    const trimmedCode = (formData.loanCode || '').trim();

    if (!trimmedType) {
      alert('कृपया कर्ज प्रकार निवडा.');
      return;
    }

    const trimmedShortName = (formData.shortName || '').trim();
    if (!trimmedShortName) {
      alert('कृपया कर्ज योजनेचे संक्षिप्त नाव (Short Name) भरणे अनिवार्य आहे.');
      return;
    }

    // Client-side unique check for ShortName (ensures unique scheme title while allowing same LoanType category)
    const duplicateShortName = loanRates.find(r => 
      r.loanRateID !== (isEditing ? formData.loanRateID : 0) && 
      (r.shortName || '').trim().toLowerCase() === trimmedShortName.toLowerCase()
    );
    if (duplicateShortName) {
      alert(`कर्ज योजना संक्षिप्त नाव '${trimmedShortName}' आधीपासून अस्तित्वात आहे. कृपया वेगळे नाव द्या.`);
      return;
    }

    // Client-side unique check for LoanCode
    if (trimmedCode) {
      const duplicateCode = loanRates.find(r => 
        r.loanRateID !== (isEditing ? formData.loanRateID : 0) && 
        (r.loanCode || '').trim().toLowerCase() === trimmedCode.toLowerCase()
      );
      if (duplicateCode) {
        alert(`कर्ज योजना कोड '${trimmedCode}' आधीपासून योजना '${duplicateCode.loanType}' साठी वापरला आहे. कृपया दुसरा कोड वापरा.`);
        return;
      }
    }

    if (!formData.loanLedgerID || parseInt(formData.loanLedgerID) <= 0) {
      alert('कृपया कर्ज मुद्दल खाते (Loan Ledger) निवडणे अनिवार्य आहे.');
      return;
    }

    if (!formData.interestLedgerID || parseInt(formData.interestLedgerID) <= 0) {
      alert('कृपया कर्ज व्याज खाते (Interest Ledger) निवडणे अनिवार्य आहे.');
      return;
    }

    const isAccrue = formData.interestPostingType?.includes('येणे');
    if (isAccrue && (!formData.receivableInterestLedgerID || parseInt(formData.receivableInterestLedgerID) <= 0)) {
      alert("व्याज पोस्टींग प्रकार 'येणे व्याजावर' असताना 'येणे व्याज खाते (Receivable Interest Ledger)' निवडणे अनिवार्य आहे.");
      return;
    }

    if (isGoldScheme) {
      if (formData.isLockerRentApplicable) {
        const lrRate = parseFloat(formData.lockerRentRate || '0');
        if (!(lrRate > 0 && lrRate <= 100)) {
          alert("लॉकर भाडे 'लागू' केले असल्यास लॉकर भाडे दर (%) ०.०१ ते १००% दरम्यान प्रविष्ट करा.");
          return;
        }
        if (!formData.lockerRentLedgerID || parseInt(formData.lockerRentLedgerID) <= 0) {
          alert("लॉकर भाडे 'लागू' केले असल्यास 'लॉकर भाडे उत्पन्न खाते (Income Ledger)' निवडा.");
          return;
        }
      }
      if (formData.isPenalInterestApplicable) {
        const ovdRate = parseFloat(formData.overdueInterestRate || '0');
        if (!(ovdRate > 0 && ovdRate <= 100)) {
          alert("दंड व्याज 'लागू' केले असल्यास दंड व्याजदर (%) ०.०१ ते १००% दरम्यान प्रविष्ट करा (किंवा दंड व्याज अनचेक करा).");
          return;
        }
      }
      if (formData.isNoticeFeeApplicable) {
        const nfRate = parseFloat(formData.noticeFeeRate || '0');
        if (!(nfRate > 0 && nfRate <= 100)) {
          alert("नोटीस फी 'लागू' केली असल्यास नोटीस फी दर (%) ०.०१ ते १००% दरम्यान प्रविष्ट करा.");
          return;
        }
        const nfLedger = formData.noticeFeeLedgerID || formData.recoveryFeeLedgerID;
        if (!nfLedger || parseInt(nfLedger) <= 0) {
          alert("नोटीस फी 'लागू' केली असल्यास 'नोटीस फी उत्पन्न खाते (Income Ledger)' निवडा.");
          return;
        }
      }
      if (formData.isOtherIncomeApplicable) {
        const oiRate = parseFloat(formData.otherIncomeRate || '0');
        if (!(oiRate > 0 && oiRate <= 100)) {
          alert("इतर उत्पन्न 'लागू' केले असल्यास इतर उत्पन्न दर (%) ०.०१ ते १००% दरम्यान प्रविष्ट करा.");
          return;
        }
        if (!formData.otherIncomeLedgerID || parseInt(formData.otherIncomeLedgerID) <= 0) {
          alert("इतर उत्पन्न 'लागू' केले असल्यास 'इतर उत्पन्न खाते (Income Ledger)' निवडा.");
          return;
        }
      }
    }

    // Validation for Board Resolution when interest rate changes (दोष क्र. ७)
    if (isEditing && isRateChanged) {
      if (!resolutionNo.trim()) {
        alert('⚠️ व्याजदरात किंवा थकीत दरात बदल केला आहे. सहकार ऑडिट मानकांनुसार संचालक मंडळाचा ठराव क्रमांक (Board Resolution No) भरणे अनिवार्य आहे.');
        return;
      }
      if (!resolutionDate) {
        alert('⚠️ कृपया संचालक मंडळ ठराव दिनांक (Resolution Date) निवडा.');
        return;
      }
      if (!effectiveDate) {
        alert('⚠️ कृपया नवीन व्याजदर लागू होण्याचा दिनांक (Effective Date) निवडा.');
        return;
      }
    }

    const payload = {
      loanRateID: isEditing ? formData.loanRateID : 0,
      loanType: formData.loanType,
      loanCode: formData.loanCode,
      loanLedgerID: formData.loanLedgerID ? parseInt(formData.loanLedgerID) : null,
      interestLedgerID: formData.interestLedgerID ? parseInt(formData.interestLedgerID) : null,
      overdueInterestLedgerID: formData.overdueInterestLedgerID ? parseInt(formData.overdueInterestLedgerID) : null,
      receivableInterestLedgerID: formData.receivableInterestLedgerID ? parseInt(formData.receivableInterestLedgerID) : null,
      surchargeLedgerID: formData.surchargeLedgerID ? parseInt(formData.surchargeLedgerID) : null,
      recoveryFeeLedgerID: formData.recoveryFeeLedgerID ? parseInt(formData.recoveryFeeLedgerID) : null,
      processingFeeLedgerID: formData.processingFeeLedgerID ? parseInt(formData.processingFeeLedgerID) : null,
      interestRate: formData.interestRate ? parseFloat(formData.interestRate) : 0,
      overdueInterestRate: isGoldScheme && !formData.isPenalInterestApplicable
        ? 0
        : (formData.overdueInterestRate ? parseFloat(formData.overdueInterestRate) : 0),
      penalInterestGraceDays: formData.penalInterestGraceDays ? Math.max(0, parseInt(formData.penalInterestGraceDays, 10) || 0) : 0,
      penalInterestBasis: formData.penalInterestBasis || 'OverduePrincipal',
      allowManualPenalInRecovery: Boolean(formData.allowManualPenalInRecovery),
      isLockerRentApplicable: isGoldScheme ? Boolean(formData.isLockerRentApplicable) : false,
      lockerRentRate: isGoldScheme && formData.isLockerRentApplicable ? (parseFloat(formData.lockerRentRate) || 0) : 0,
      lockerRentBasis: isGoldScheme ? (formData.lockerRentBasis || 'AnnualDays') : 'AnnualDays',
      lockerRentLedgerID: isGoldScheme && formData.lockerRentLedgerID ? parseInt(formData.lockerRentLedgerID) : null,
      isPenalInterestApplicable: isGoldScheme ? Boolean(formData.isPenalInterestApplicable) : true,
      isNoticeFeeApplicable: isGoldScheme ? Boolean(formData.isNoticeFeeApplicable) : false,
      noticeFeeRate: isGoldScheme && formData.isNoticeFeeApplicable ? (parseFloat(formData.noticeFeeRate) || 0) : 0,
      noticeFeeBasis: isGoldScheme ? (formData.noticeFeeBasis || 'FlatPrincipal') : 'FlatPrincipal',
      noticeFeeLedgerID: isGoldScheme && (formData.noticeFeeLedgerID || formData.recoveryFeeLedgerID)
        ? parseInt(formData.noticeFeeLedgerID || formData.recoveryFeeLedgerID)
        : null,
      isOtherIncomeApplicable: isGoldScheme ? Boolean(formData.isOtherIncomeApplicable) : false,
      otherIncomeRate: isGoldScheme && formData.isOtherIncomeApplicable ? (parseFloat(formData.otherIncomeRate) || 0) : 0,
      otherIncomeBasis: isGoldScheme ? (formData.otherIncomeBasis || 'AnnualDays') : 'AnnualDays',
      otherIncomeLedgerID: isGoldScheme && formData.otherIncomeLedgerID ? parseInt(formData.otherIncomeLedgerID) : null,
      interestPostingType: formData.interestPostingType,
      interestPostingFrequency: formData.interestPostingFrequency,
      interestCalculationMethod: formData.interestCalculationMethod,
      shortName: formData.shortName,
      durationMonths: formData.durationMonths ? parseInt(formData.durationMonths) : 0,
      installmentType: formData.installmentType,
      installmentCount: formData.installmentCount ? parseInt(formData.installmentCount) : 0,
      loanInstallmentType: formData.loanInstallmentType,
      securityType: formData.securityType,
      collateralCategory: formData.collateralCategory,
      maxLtvPercentage: parseFloat(formData.maxLtvPercentage) || 85,
      isLienRequired: formData.isLienRequired,
      isCollateralMandatoryForOpeningBalance: formData.isCollateralMandatoryForOpeningBalance,
      isActive: formData.isActive,
      resolutionNo: isRateChanged ? resolutionNo.trim() : null,
      resolutionDate: isRateChanged ? resolutionDate : null,
      effectiveDate: isRateChanged ? effectiveDate : null,
      revisionReason: isRateChanged ? (revisionReason.trim() || 'संचालक मंडळ ठरावानुसार व्याजदर सुधारित') : null
    };

    try {
      const method = isEditing ? 'PUT' : 'POST';
      const url = isEditing ? `${API_URL}/${formData.loanRateID}` : API_URL;
      
      const response = await fetch(url, {
        method: method,
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      if (response.ok) {
        alert(isEditing ? 'कर्ज दर यशस्वीरीत्या अद्ययावत केला.' : 'नवीन कर्ज दर यशस्वीरीत्या सेव्ह केला.');
        fetchLoanRates();
        handleNew();
      } else if (response.status === 403) {
        alert('आपल्याकडे कर्ज योजना बदलण्याचे किंवा तयार करण्याचे अधिकार नाहीत (Access Denied). केवळ Admin किंवा Manager ही कृती करू शकतात.');
      } else if (response.status === 401) {
        alert('सत्र समाप्त झाले आहे (Session Expired). कृपया पुन्हा लॉगिन करा.');
      } else {
        const errData = await response.json().catch(() => null);
        alert(errData?.message || 'माहिती सेव्ह करताना त्रुटी आली.');
      }
    } catch (error) {
      console.error("Error saving loan rate", error);
      alert('सर्व्हर एरर! कृपया नंतर प्रयत्न करा.');
    }
  };

  const handleEdit = (rate: LoanRate) => {
    setFormData({
      loanRateID: rate.loanRateID,
      loanType: rate.loanType || 'तारणी',
      loanCode: rate.loanCode || '',
      loanLedgerID: rate.loanLedgerID?.toString() || '',
      interestLedgerID: rate.interestLedgerID?.toString() || '',
      overdueInterestLedgerID: rate.overdueInterestLedgerID?.toString() || '',
      receivableInterestLedgerID: rate.receivableInterestLedgerID?.toString() || '',
      surchargeLedgerID: rate.surchargeLedgerID?.toString() || '',
      recoveryFeeLedgerID: rate.recoveryFeeLedgerID?.toString() || '',
      processingFeeLedgerID: rate.processingFeeLedgerID?.toString() || '',
      interestRate: rate.interestRate?.toString() || '',
      overdueInterestRate: rate.overdueInterestRate?.toString() || '',
      penalInterestGraceDays: (rate.penalInterestGraceDays ?? 0).toString(),
      penalInterestBasis: rate.penalInterestBasis || 'OverduePrincipal',
      allowManualPenalInRecovery: rate.allowManualPenalInRecovery !== undefined ? rate.allowManualPenalInRecovery : true,
      isLockerRentApplicable: Boolean(rate.isLockerRentApplicable),
      lockerRentRate: rate.lockerRentRate ? rate.lockerRentRate.toString() : '',
      lockerRentBasis: rate.lockerRentBasis || 'AnnualDays',
      lockerRentLedgerID: rate.lockerRentLedgerID?.toString() || '',
      isPenalInterestApplicable: isGoldSchemeRate(rate.loanType, rate.collateralCategory, rate.securityType)
        ? Boolean(rate.isPenalInterestApplicable !== false && (rate.overdueInterestRate || 0) > 0)
        : (rate.isPenalInterestApplicable !== false),
      isNoticeFeeApplicable: Boolean(rate.isNoticeFeeApplicable),
      noticeFeeRate: rate.noticeFeeRate ? rate.noticeFeeRate.toString() : '',
      noticeFeeBasis: rate.noticeFeeBasis || 'FlatPrincipal',
      noticeFeeLedgerID: (rate.noticeFeeLedgerID ?? rate.recoveryFeeLedgerID)?.toString() || '',
      isOtherIncomeApplicable: Boolean(rate.isOtherIncomeApplicable),
      otherIncomeRate: rate.otherIncomeRate ? rate.otherIncomeRate.toString() : '',
      otherIncomeBasis: rate.otherIncomeBasis || 'AnnualDays',
      otherIncomeLedgerID: rate.otherIncomeLedgerID?.toString() || '',
      interestPostingType: rate.interestPostingType && !rate.interestPostingType.includes('?') && !rate.interestPostingType.includes('à') 
        ? (rate.interestPostingType.startsWith('कर्ज') ? 'कर्जावर' : rate.interestPostingType.includes('येणे') ? 'येणे व्याजावर' : rate.interestPostingType) 
        : 'कर्जावर',
      interestPostingFrequency: rate.interestPostingFrequency && !rate.interestPostingFrequency.includes('?') && !rate.interestPostingFrequency.includes('à') ? rate.interestPostingFrequency : 'मासिक (Monthly)',
      interestCalculationMethod: rate.interestCalculationMethod && !rate.interestCalculationMethod.includes('?') && !rate.interestCalculationMethod.includes('à') ? rate.interestCalculationMethod : 'Reducing (घटती पद्धत)',
      shortName: rate.shortName || '',
      durationMonths: rate.durationMonths?.toString() || '',
      installmentType: rate.installmentType || 'वार्षिक',
      installmentCount: rate.installmentCount?.toString() || '',
      loanInstallmentType: rate.loanInstallmentType || 'कर्जावरती',
      securityType: rate.securityType || 'तारणी',
      collateralCategory: rate.collateralCategory || 'None',
      maxLtvPercentage: rate.maxLtvPercentage !== undefined ? rate.maxLtvPercentage.toString() : '85',
      isLienRequired: rate.isLienRequired || false,
      isCollateralMandatoryForOpeningBalance: rate.isCollateralMandatoryForOpeningBalance || false,
      isActive: rate.isActive
    });
    setOriginalRates({
      interestRate: rate.interestRate || 0,
      overdueInterestRate: rate.overdueInterestRate || 0
    });
    setResolutionNo('');
    setResolutionDate(new Date().toISOString().split('T')[0]);
    setEffectiveDate(new Date().toISOString().split('T')[0]);
    setRevisionReason('');
    setIsEditing(true);
    setShowList(false);

    if (formContainerRef.current) {
      formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const [regeneratingRateId, setRegeneratingRateId] = useState<number | null>(null);

  const handleRegenerateSchedules = async (rate: LoanRate) => {
    setRegeneratingRateId(rate.loanRateID);
    try {
      const prevRes = await fetch(`${API_URL}/${rate.loanRateID}/RegenerateSchedulesPreview`);
      if (prevRes.status === 403) {
        alert('आपल्याकडे कर्ज वेळापत्रक पुनर्गणना करण्याचे अधिकार नाहीत (केवळ Admin / Manager).');
        return;
      }
      if (!prevRes.ok) {
        const err = await prevRes.json().catch(() => null);
        alert(err?.message || 'वेळापत्रक प्रिव्ह्यू लोड करता आला नाही.');
        return;
      }
      const preview = await prevRes.json();
      if (!preview.activeLoanCount || preview.activeLoanCount <= 0) {
        alert(`'${rate.loanType}' या योजनेअंतर्गत कोणतेही सक्रिय कर्ज खाते आढळले नाही.`);
        return;
      }
      const curInt = Number(preview.currentTotalScheduledInterest || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 });
      const newInt = Number(preview.projectedTotalScheduledInterest || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 });
      const confirmed = window.confirm(
        `योजना: ${rate.loanType}\n` +
        `व्याज पद्धत: ${preview.interestCalculationMethod || '-'} | हप्ता प्रकार: ${preview.loanInstallmentType || '-'}\n` +
        `सक्रिय कर्ज खाती: ${preview.activeLoanCount}\n\n` +
        `सध्याचे एकूण वेळापत्रक व्याज: ₹ ${curInt}\n` +
        `नवीन योजनेनुसार वेळापत्रक व्याज: ₹ ${newInt}\n\n` +
        `टीप: या प्रक्रियेत फक्त सक्रिय खात्यांचे हप्ता वेळापत्रक अपडेट होईल; कोणतेही व्हाउचर, वसुली किंवा मुद्दल शिल्लक बदलणार नाही.\n\n` +
        `तुम्हाला नक्की पुढे जायचे आहे का?`
      );
      if (!confirmed) return;

      const runRes = await fetch(`${API_URL}/${rate.loanRateID}/RegenerateSchedules`, {
        method: 'POST'
      });
      const runData = await runRes.json().catch(() => null);
      if (runRes.ok) {
        alert(runData?.message || 'सक्रिय कर्ज खात्यांचे वेळापत्रक यशस्वीरित्या अद्ययावत केले आहे!');
      } else {
        alert(runData?.message || 'वेळापत्रक अपडेट करताना त्रुटी आली.');
      }
    } catch (error) {
      console.error('Error regenerating schedules', error);
      alert('वेळापत्रक अपडेट करताना तांत्रिक त्रुटी आली.');
    } finally {
      setRegeneratingRateId(null);
    }
  };

  const handleDelete = async (id: number) => {
    if(window.confirm('तुम्हाला नक्की ही कर्ज योजना डिलीट करायची आहे का?')) {
      try {
        const response = await fetch(`${API_URL}/${id}`, {
          method: 'DELETE'
        });
        if(response.ok) {
          fetchLoanRates();
          handleNew();
        } else if (response.status === 403) {
          alert('आपल्याकडे कर्ज योजना डिलीट करण्याचे अधिकार नाहीत (Access Denied). केवळ Admin किंवा Manager ही कृती करू शकतात.');
        } else if (response.status === 401) {
          alert('सत्र समाप्त झाले आहे (Session Expired). कृपया पुन्हा लॉगिन करा.');
        } else {
          const errData = await response.json().catch(() => null);
          alert(errData?.message || 'ही योजना डिलीट करता आली नाही.');
        }
      } catch (error) {
        console.error("Error deleting loan rate", error);
      }
    }
  };

  const getLedgerName = (id: number | null) => {
    if (!id) return '-';
    const l = ledgers.find(x => x.ledgerID === id);
    return l ? l.ledgerName : '-';
  };

  const renderLedgerCell = (id: number | null) => {
    if (!id) {
      return (
        <span className="px-1.5 py-0.5 rounded-xs text-[9px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
          ⚠️ न जोडलेले
        </span>
      );
    }
    const l = ledgers.find(x => x.ledgerID === id);
    return <span className="font-semibold text-gray-800">{l ? l.ledgerName : '-'}</span>;
  };

  const ledgerOptions = [
    { value: '', label: '-- खाते निवडा --' },
    ...(ledgers || []).map(l => ({
      value: l.ledgerID.toString(),
      label: `${l.ledgerID} - ${l.ledgerName}${l.accountGroup?.groupName ? ` (${l.accountGroup.groupName})` : ''}`
    }))
  ];

  const strictIncomeLedgers = (ledgers || []).filter(l => {
    if (l.isActive === false) return false;
    const rep = (l.reportType || '').trim().toLowerCase();
    if (rep.includes('ताळेबंद') || rep.includes('balance sheet')) return false;
    const nat = (l.accountGroup?.natureOfGroup || '').trim().toLowerCase();
    const acc = (l.accountType || '').trim().toLowerCase();
    return (
      nat === 'income' ||
      nat === 'revenue' ||
      nat === 'उत्पन्न' ||
      (!nat && (acc.includes('income') || acc.includes('revenue') || acc === 'उत्पन्न'))
    );
  });

  const incomeLedgerOptions = [
    { value: '', label: '-- उत्पन्न खाते (Income GL) निवडा --' },
    ...(strictIncomeLedgers.length > 0 ? strictIncomeLedgers : (ledgers || [])).map(l => ({
      value: l.ledgerID.toString(),
      label: `${l.ledgerID} - ${l.ledgerName}${l.accountGroup?.groupName ? ` (${l.accountGroup.groupName})` : ''}`
    }))
  ];

  const renderGoldChargeBadges = (rate: LoanRate) => {
    if (!isGoldSchemeRate(rate.loanType, rate.collateralCategory, rate.securityType)) return null;
    const pills: string[] = [];
    if (rate.isLockerRentApplicable && (rate.lockerRentRate || 0) > 0) {
      pills.push(`लॉकर: ${Number(rate.lockerRentRate).toFixed(2)}% (${rate.lockerRentBasis === 'FlatPrincipal' ? 'Flat' : 'p.a.'})`);
    }
    if (rate.isNoticeFeeApplicable && (rate.noticeFeeRate || 0) > 0) {
      pills.push(`नोटीस: ${Number(rate.noticeFeeRate).toFixed(2)}% (${rate.noticeFeeBasis === 'AnnualDays' ? 'p.a.' : 'Flat'})`);
    }
    if (rate.isOtherIncomeApplicable && (rate.otherIncomeRate || 0) > 0) {
      pills.push(`इतर: ${Number(rate.otherIncomeRate).toFixed(2)}% (${rate.otherIncomeBasis === 'FlatPrincipal' ? 'Flat' : 'p.a.'})`);
    }
    if (pills.length === 0) return null;
    return (
      <div className="mt-0.5 flex flex-wrap gap-1">
        {pills.map((p, i) => (
          <span key={i} className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[9px] font-bold">
            🏅 {p}
          </span>
        ))}
      </div>
    );
  };

  const formatPercent = (val: any): string => {
    if (val === null || val === undefined || val === '') return '0.00%';
    const num = Number(val);
    return isNaN(num) ? '0.00%' : `${num.toFixed(2)}%`;
  };

  const filteredLoanRates = (loanRates || []).filter(r =>
    (r.loanType && r.loanType.toLowerCase().includes(searchTerm.toLowerCase())) ||
    (r.loanCode && r.loanCode.toLowerCase().includes(searchTerm.toLowerCase())) ||
    (r.shortName && r.shortName.toLowerCase().includes(searchTerm.toLowerCase())) ||
    (r.interestCalculationMethod && r.interestCalculationMethod.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  const handleExportExcel = () => {
    const excelRows = filteredLoanRates.map((rate, idx) => ({
      "अ.नं.": idx + 1,
      "कर्ज प्रकार": rate.loanType,
      "कोड": rate.loanCode || '-',
      "संक्षिप्त नाव": rate.shortName || '-',
      "तारणी प्रकार": rate.securityType || '-',
      "व्याजदर (%)": rate.interestRate ? `${rate.interestRate.toFixed(2)}%` : '0.00%',
      "थकीत / दंड दर (%)": (rate.isPenalInterestApplicable !== false && rate.overdueInterestRate) ? `${rate.overdueInterestRate.toFixed(2)}%` : '0.00%',
      "दंड सवलत दिवस": rate.penalInterestGraceDays ?? 0,
      "दंड व्याज आधार": rate.penalInterestBasis || 'OverduePrincipal',
      "सुवर्ण लॉकर भाडे (%)": isGoldSchemeRate(rate.loanType, rate.collateralCategory, rate.securityType) && rate.isLockerRentApplicable
        ? `${Number(rate.lockerRentRate || 0).toFixed(2)}% (${rate.lockerRentBasis === 'FlatPrincipal' ? 'Flat' : 'AnnualDays'})`
        : '-',
      "सुवर्ण नोटीस फी (%)": isGoldSchemeRate(rate.loanType, rate.collateralCategory, rate.securityType) && rate.isNoticeFeeApplicable
        ? `${Number(rate.noticeFeeRate || 0).toFixed(2)}% (${rate.noticeFeeBasis === 'AnnualDays' ? 'AnnualDays' : 'Flat'})`
        : '-',
      "सुवर्ण इतर उत्पन्न (%)": isGoldSchemeRate(rate.loanType, rate.collateralCategory, rate.securityType) && rate.isOtherIncomeApplicable
        ? `${Number(rate.otherIncomeRate || 0).toFixed(2)}% (${rate.otherIncomeBasis === 'FlatPrincipal' ? 'Flat' : 'AnnualDays'})`
        : '-',
      "मुदत (महिने)": rate.durationMonths || 0,
      "हप्ता प्रकार": rate.installmentType || '-',
      "हप्ता संख्या": rate.installmentCount || 0,
      "कर्ज हप्ता प्रकार": rate.loanInstallmentType && !rate.loanInstallmentType.includes('?') && !rate.loanInstallmentType.includes('à') ? rate.loanInstallmentType : 'कर्जावरती',
      "व्याज आकारणी पद्धत": rate.interestCalculationMethod && !rate.interestCalculationMethod.includes('?') && !rate.interestCalculationMethod.includes('à') ? rate.interestCalculationMethod : 'Reducing (घटती पद्धत)',
      "पोस्टिंग वारंवारता": rate.interestPostingFrequency && !rate.interestPostingFrequency.includes('?') && !rate.interestPostingFrequency.includes('à') ? rate.interestPostingFrequency : 'मासिक (Monthly)',
      "पोस्टिंग प्रकार": rate.interestPostingType && !rate.interestPostingType.includes('?') && !rate.interestPostingType.includes('à') ? rate.interestPostingType : 'कर्जावर',
      "कर्ज खाते": getLedgerName(rate.loanLedgerID),
      "व्याज खाते": getLedgerName(rate.interestLedgerID),
      "थकीत व्याज खाते": getLedgerName(rate.overdueInterestLedgerID),
      "येणे व्याज खाते": getLedgerName(rate.receivableInterestLedgerID),
      "स्थिती": rate.isActive ? 'सक्रिय' : 'निष्क्रिय'
    }));

    const worksheet = XLSX.utils.json_to_sheet(excelRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "कर्ज दर पत्रक");
    XLSX.writeFile(workbook, `Karj_Dar_Patrak_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const filteredHistory = (historyList || []).filter(item => {
    const matchesScheme = selectedSchemeFilter === 'ALL' || item.loanRateID.toString() === selectedSchemeFilter;
    const matchesSearch = !historySearchTerm || (
      (item.loanType && item.loanType.toLowerCase().includes(historySearchTerm.toLowerCase())) ||
      (item.loanCode && item.loanCode.toLowerCase().includes(historySearchTerm.toLowerCase())) ||
      (item.resolutionNo && item.resolutionNo.toLowerCase().includes(historySearchTerm.toLowerCase())) ||
      (item.revisionReason && item.revisionReason.toLowerCase().includes(historySearchTerm.toLowerCase()))
    );
    return matchesScheme && matchesSearch;
  });

  const handleExportHistoryExcel = () => {
    const excelRows = filteredHistory.map((item, idx) => ({
      "अ.क्र.": idx + 1,
      "कर्ज प्रकार": item.loanType,
      "कोड": item.loanCode || '-',
      "जुना व्याजदर (%)": item.oldInterestRate !== undefined && item.oldInterestRate !== null ? `${item.oldInterestRate.toFixed(2)}%` : '0.00%',
      "नवीन व्याजदर (%)": item.newInterestRate !== undefined && item.newInterestRate !== null ? `${item.newInterestRate.toFixed(2)}%` : '0.00%',
      "जुना थकीत दर (%)": item.oldOverdueRate !== undefined && item.oldOverdueRate !== null ? `${item.oldOverdueRate.toFixed(2)}%` : '0.00%',
      "नवीन थकीत दर (%)": item.newOverdueRate !== undefined && item.newOverdueRate !== null ? `${item.newOverdueRate.toFixed(2)}%` : '0.00%',
      "ठराव क्रमांक": item.resolutionNo || '-',
      "ठराव दिनांक": item.resolutionDate ? new Date(item.resolutionDate).toLocaleDateString('en-GB') : '-',
      "लागू दिनांक": item.effectiveDate ? new Date(item.effectiveDate).toLocaleDateString('en-GB') : '-',
      "बदलाचे कारण": item.revisionReason || '-',
      "बदल दिनांक": item.changedAt ? new Date(item.changedAt).toLocaleString('en-GB') : '-',
      "ऑपरेटर": item.changedBy || 'System'
    }));

    const worksheet = XLSX.utils.json_to_sheet(excelRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "व्याजदर बदल नोंदवही");
    XLSX.writeFile(workbook, `Vyajdar_Badal_Nondvahi_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  // KPI Calculations
  const activeCount = loanRates.filter(r => r.isActive).length;
  const avgInterestRate = loanRates.length > 0
    ? (loanRates.reduce((acc, r) => acc + (Number(r.interestRate) || 0), 0) / loanRates.length).toFixed(2)
    : '0.00';
  const avgOverdueRate = loanRates.length > 0
    ? (loanRates.reduce((acc, r) => acc + (Number(r.overdueInterestRate) || 0), 0) / loanRates.length).toFixed(2)
    : '0.00';

  const labelClass = "block text-[11px] font-bold text-gray-700 mb-0.5";
  const inputClass = "w-full text-[11px] border border-gray-300 rounded-sm px-2 py-1 focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none bg-white text-gray-900 font-medium transition duration-150 h-[28px]";

  if (isReportOnly) {
    return (
      <div className="p-3 space-y-3 font-sans text-xs bg-gray-50 min-h-screen">
        {/* Top Banner & Action Buttons */}
        <div className="flex flex-col sm:flex-row justify-between items-center gap-3 bg-white p-3 rounded-sm shadow-sm border border-gray-200 no-print">
          <h1 className="text-base font-bold text-gray-800 tracking-wide flex items-center gap-2">
            <span className="w-2 h-4 bg-primary rounded-xs"></span>
            कर्ज दर पत्रक अहवाल (Loan Rate Master Report)
          </h1>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 bg-gray-100 px-2 py-1 rounded-sm border border-gray-300">
              <span className="text-gray-600 font-bold text-[11px]">शोधा:</span>
              <input
                type="text"
                placeholder="प्रकार / कोड / संक्षिप्त नाव / पद्धत..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="px-2 py-0.5 text-xs text-gray-900 bg-white rounded-xs border border-gray-300 focus:outline-none w-48"
              />
            </div>
            <button
              onClick={() => window.print()}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-1.5 rounded-sm shadow-xs transition-colors h-8 text-xs flex items-center gap-1 cursor-pointer"
            >
              🖨️ प्रिंट (Print)
            </button>
            <button
              onClick={handleExportExcel}
              className="bg-primary hover:opacity-90 text-white font-bold px-3 py-1.5 rounded-sm shadow-xs transition-colors h-8 text-xs flex items-center gap-1 cursor-pointer"
            >
              📊 एक्सेल (Excel Export)
            </button>
          </div>
        </div>

        {/* Report Content Document */}
        <div className="bg-white p-4 rounded-sm shadow-sm border border-gray-200">
          <div className="text-center mb-4 pb-2 border-b-2 border-gray-800">
            <div className="flex justify-between items-start text-[10px] font-bold mb-2">
              <div><span>रजि. नं. - </span><span className="font-mono">{registrationNo || '-'}</span></div>
              <div><span>रजि. दिनांक - </span><span className="font-mono">{registrationDate ? new Date(registrationDate).toLocaleDateString('en-GB') : '-'}</span></div>
            </div>
            <h1 className="text-xl font-bold text-gray-900 mb-1">{sansthaName}</h1>
            <p className="text-sm text-gray-700 mb-4">{sansthaAddress}</p>
            
            <div className="flex justify-center items-center">
              <div className="border border-gray-400 px-6 py-1 shadow-sm font-bold text-gray-800 text-base bg-gray-50">
                कर्ज दर पत्रक अहवाल
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-[11px] border-collapse whitespace-nowrap text-center border border-gray-800 leading-tight">
              <thead>
                <tr className="bg-[#5A1A14] font-bold border-b border-gray-800 text-amber-50 divide-x divide-gray-800">
                  <th className="p-1.5 border border-gray-800 w-10 whitespace-nowrap">अ.नं.</th>
                  <th className="p-1.5 border border-gray-800 text-left pl-2 whitespace-nowrap">कर्ज प्रकार</th>
                  <th className="p-1.5 border border-gray-800 text-center whitespace-nowrap">कोड</th>
                  <th className="p-1.5 border border-gray-800 text-left pl-2 whitespace-nowrap">संक्षिप्त नाव</th>
                  <th className="p-1.5 border border-gray-800 text-center whitespace-nowrap">तारणी प्रकार</th>
                  <th className="p-1.5 border border-gray-800 text-right pr-2 whitespace-nowrap">व्याजदर (%)</th>
                  <th className="p-1.5 border border-gray-800 text-right pr-2 whitespace-nowrap">थकीत दर (%)</th>
                  <th className="p-1.5 border border-gray-800 text-center whitespace-nowrap">मुदत (महिने)</th>
                  <th className="p-1.5 border border-gray-800 text-center whitespace-nowrap">हप्ता प्रकार</th>
                  <th className="p-1.5 border border-gray-800 text-center whitespace-nowrap">हप्ता संख्या</th>
                  <th className="p-1.5 border border-gray-800 text-center whitespace-nowrap">कर्ज हप्ता प्रकार</th>
                  <th className="p-1.5 border border-gray-800 text-left pl-2 whitespace-nowrap">व्याज आकारणी पद्धत</th>
                  <th className="p-1.5 border border-gray-800 text-left pl-2 whitespace-nowrap">पोस्टिंग वारंवारता</th>
                  <th className="p-1.5 border border-gray-800 text-left pl-2 whitespace-nowrap">पोस्टिंग प्रकार</th>
                  <th className="p-1.5 border border-gray-800 text-left pl-2 whitespace-nowrap">कर्ज खाते</th>
                  <th className="p-1.5 border border-gray-800 text-left pl-2 whitespace-nowrap">व्याज खाते</th>
                  <th className="p-1.5 border border-gray-800 text-left pl-2 whitespace-nowrap">थकीत व्याज खाते</th>
                  <th className="p-1.5 border border-gray-800 text-center whitespace-nowrap">स्थिती</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800">
                {filteredLoanRates.length === 0 ? (
                  <tr>
                    <td colSpan={18} className="p-6 text-center text-gray-500 italic border border-gray-800">
                      कोणतीही कर्ज दर नोंद उपलब्ध नाही.
                    </td>
                  </tr>
                ) : (
                  filteredLoanRates.map((rate, idx) => (
                    <tr key={rate.loanRateID} className="hover:bg-gray-50 border border-gray-800 divide-x divide-gray-800">
                      <td className="p-1.5 border border-gray-800 text-center font-medium align-middle">{idx + 1}</td>
                      <td className="p-1.5 border border-gray-800 text-left pl-2 font-bold text-primary align-middle">{rate.loanType}</td>
                      <td className="p-1.5 border border-gray-800 text-center font-mono font-bold align-middle">{rate.loanCode || '-'}</td>
                      <td className="p-1.5 border border-gray-800 text-left pl-2 font-semibold align-middle">
                        <div>{rate.shortName || '-'}</div>
                        {renderGoldChargeBadges(rate)}
                      </td>
                      <td className="p-1.5 border border-gray-800 text-center align-middle">{rate.securityType || '-'}</td>
                      <td className="p-1.5 border border-gray-800 text-right pr-2 font-bold text-emerald-700 align-middle">
                        {formatPercent(rate.interestRate)}
                      </td>
                      <td className="p-1.5 border border-gray-800 text-right pr-2 font-bold text-red-600 align-middle">
                        {formatPercent(rate.overdueInterestRate)}
                      </td>
                      <td className="p-1.5 border border-gray-800 text-center font-bold align-middle">{rate.durationMonths || 0}</td>
                      <td className="p-1.5 border border-gray-800 text-center align-middle">{rate.installmentType || '-'}</td>
                      <td className="p-1.5 border border-gray-800 text-center font-bold align-middle">{rate.installmentCount || 0}</td>
                      <td className="p-1.5 border border-gray-800 text-center align-middle">
                        {rate.loanInstallmentType && !rate.loanInstallmentType.includes('?') && !rate.loanInstallmentType.includes('à') ? rate.loanInstallmentType : 'कर्जावरती'}
                      </td>
                      <td className="p-1.5 border border-gray-800 text-left pl-2 align-middle">
                        {rate.interestCalculationMethod && !rate.interestCalculationMethod.includes('?') && !rate.interestCalculationMethod.includes('à') ? rate.interestCalculationMethod : 'Reducing (घटती पद्धत)'}
                      </td>
                      <td className="p-1.5 border border-gray-800 text-left pl-2 align-middle">
                        {rate.interestPostingFrequency && !rate.interestPostingFrequency.includes('?') && !rate.interestPostingFrequency.includes('à') ? rate.interestPostingFrequency : 'मासिक (Monthly)'}
                      </td>
                      <td className="p-1.5 border border-gray-800 text-left pl-2 align-middle">
                        {rate.interestPostingType && !rate.interestPostingType.includes('?') && !rate.interestPostingType.includes('à') ? rate.interestPostingType : 'कर्जावर'}
                      </td>
                      <td className="p-1.5 border border-gray-800 text-left pl-2 align-middle">{getLedgerName(rate.loanLedgerID)}</td>
                      <td className="p-1.5 border border-gray-800 text-left pl-2 align-middle">{getLedgerName(rate.interestLedgerID)}</td>
                      <td className="p-1.5 border border-gray-800 text-left pl-2 align-middle">{getLedgerName(rate.overdueInterestLedgerID)}</td>
                      <td className="p-1.5 border border-gray-800 text-center font-bold align-middle">
                        <span className={rate.isActive ? 'text-green-700' : 'text-red-600'}>
                          {rate.isActive ? 'सक्रिय' : 'निष्क्रिय'}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="cbs-page-canvas p-2 sm:p-3 max-w-6xl mx-auto min-h-screen flex flex-col text-[11px] font-sans">
      
      {/* Top Sleek CBS Header Banner */}
      <div className="cbs-top-banner px-3.5 py-2.5 mb-3 flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#FDF4EF] border border-amber-300/80 flex items-center justify-center text-[#7C2418] shadow-2xs">
            <Landmark size={18} className="stroke-[2.5]" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-[#4A1410] tracking-tight flex items-center gap-2">
              <span>कर्ज दर पत्रक व नियम</span>
              <span className="text-[10px] font-semibold text-[#9A3412] font-mono hidden sm:inline">(Loan Rate Master)</span>
              {isEditing && (
                <span className="bg-amber-100 text-amber-900 text-[10px] font-black px-2 py-0.5 rounded-full border border-amber-300 animate-pulse">
                  ✏️ संपादन चालू (#{formData.loanCode || formData.loanRateID})
                </span>
              )}
            </h1>
            <p className="text-[11px] text-[#7A5045] font-medium">
              कर्ज प्रकार, व्याजदर, थकीत दर, हप्ते नियम, आकारणी वारंवारता व खातावणी लेजर मॅपिंग व्यवस्थापन
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          {isEditing && (
            <button
              type="button"
              onClick={handleNew}
              className="px-2.5 py-1 bg-amber-100 hover:bg-amber-200 text-[#4A1410] border border-amber-300 rounded-md text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
              title="संपादन रद्द करा"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>संपादन रद्द करा</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleNew}
            className="px-2.5 py-1 bg-[#FFFBF7] hover:bg-[#FDF4EF] text-[#5A1A14] border border-amber-300/80 rounded-md text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="नवीन फॉर्म रिकामा करा"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>नवीन नोंद</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="px-2.5 py-1 bg-[#FFFBF7] hover:bg-[#FDF4EF] text-[#5A1A14] border border-amber-300/80 rounded-md text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="प्रिंट करा"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>प्रिंट</span>
          </button>

          {/* RATE REVISION HISTORY BUTTON (दोष क्र. ७) */}
          <button
            type="button"
            onClick={() => {
              fetchRevisionHistory();
              setSelectedSchemeFilter('ALL');
              setShowHistoryModal(true);
            }}
            className="px-3 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-md text-[11px] font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
            title="सर्व व्याजदर बदल व संचालक मंडळ ठराव नोंदवही पहा"
          >
            <History className="w-3.5 h-3.5 text-amber-700" />
            <span>📜 दर बदल नोंदवही</span>
          </button>

          {/* VIEW LIST BUTTON -> Opens Pop-up List Modal */}
          <button
            type="button"
            onClick={() => {
              fetchLoanRates();
              setShowList(true);
            }}
            className="cbs-btn-primary px-3.5 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
            title="सर्व कर्ज दर पत्रक यादी पॉप-अप मध्ये पहा"
          >
            <Layers className="w-4 h-4" />
            <span>📋 नोंदवलेले दर पत्रक पहा ({loanRates.length})</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-primary/10 text-primary border border-primary/20 rounded">
            <Landmark className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">एकूण कर्ज योजना</div>
            <div className="text-sm font-black text-gray-900">{loanRates.length}</div>
          </div>
        </div>

        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
            <CheckCircle className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">सक्रिय कर्ज योजना</div>
            <div className="text-sm font-black text-emerald-800">{activeCount}</div>
          </div>
        </div>

        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-orange-50 text-[#9A3412] border border-amber-200 rounded">
            <Percent className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">सरासरी व्याजदर (% Avg)</div>
            <div className="text-sm font-black text-[#4A1410]">{avgInterestRate}% p.a.</div>
          </div>
        </div>

        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-rose-50 text-rose-700 border border-rose-200 rounded">
            <Coins className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">सरासरी थकीत दर (% Overdue)</div>
            <div className="text-sm font-black text-rose-800">{avgOverdueRate}% p.a.</div>
          </div>
        </div>
      </div>

      {/* MAIN SINGLE UNIFIED FORM */}
      <div 
        ref={formContainerRef}
        className={`bg-white p-3.5 sm:p-4 rounded-sm shadow-xs border space-y-3 transition-all duration-300 ${
          isEditing ? 'border-primary ring-2 ring-primary/20 bg-amber-50/20' : 'border-gray-200'
        }`}
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          
          {/* Section 1: Basic Details */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1.5">
              <Landmark className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">१. प्राथमिक माहिती (Basic Loan Details)</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
              <div>
                <label className={labelClass}>कर्ज प्रकार <span className="text-red-500">*</span></label>
                <select name="loanType" value={formData.loanType} onChange={handleChange} className={inputClass}>
                  <option value="तारणी">तारणी</option>
                  <option value="विनातारणी">विनातारणी</option>
                  <option value="सोने तारण">सोने तारण</option>
                  <option value="ठेव तारण">ठेव तारण</option>
                  <option value="पगार तारण">पगार तारण</option>
                  <option value="गृह कर्ज">गृह कर्ज</option>
                  <option value="वाहन कर्ज">वाहन कर्ज</option>
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-0.5">
                  <label className={labelClass}>कोड (Loan Code)</label>
                  <span className="text-[9px] font-bold text-primary bg-primary/10 px-1 rounded border border-primary/20">⚡ ऑटो</span>
                </div>
                <input 
                  ref={loanCodeInputRef}
                  type="text" 
                  name="loanCode" 
                  value={formData.loanCode} 
                  readOnly
                  className={`${inputClass} bg-slate-100 font-bold text-primary cursor-not-allowed`} 
                  placeholder="उदा. LN01" 
                />
              </div>

              <div>
                <label className={labelClass}>संक्षिप्त नाव (Short Name) <span className="text-red-500">*</span></label>
                <input type="text" name="shortName" value={formData.shortName} onChange={handleChange} className={inputClass} placeholder="उदा. वैयक्तिक कर्ज" required />
              </div>

              <div>
                <label className={labelClass}>तारणी प्रकार (Security Type)</label>
                <select name="securityType" value={formData.securityType} onChange={handleChange} className={inputClass}>
                  <option value="तारणी">तारणी</option>
                  <option value="विनातारणी">विनातारणी</option>
                  <option value="पगार तारण">पगार तारण</option>
                  <option value="सोने तारण">सोने तारण</option>
                  <option value="ठेव तारण">ठेव तारण</option>
                </select>
              </div>
            </div>

            {/* Dynamic Collateral Configuration Section */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1.5 border-t border-gray-200 bg-slate-50/70 p-2.5 rounded-sm border border-slate-200">
              <div>
                <label className={labelClass}>
                  तारण वर्गवारी (Collateral Category) <span className="text-primary font-bold">*</span>
                </label>
                <select 
                  name="collateralCategory" 
                  value={formData.collateralCategory} 
                  onChange={(e) => {
                    const val = e.target.value;
                    const isDeposit = ['FixedDeposit', 'PigmyDeposit', 'RecurringDeposit', 'SavingDeposit'].includes(val);
                    setFormData(prev => ({
                      ...prev,
                      collateralCategory: val,
                      loanType: val === 'Gold' ? 'सोने तारण' : (prev.loanType === 'सोने तारण' && val !== 'Gold' ? (isDeposit ? 'ठेव तारण' : (val === 'None' ? 'विनातारणी' : (val === 'Salary' ? 'पगार तारण' : 'तारणी'))) : prev.loanType),
                      isLienRequired: isDeposit ? true : prev.isLienRequired,
                      securityType: val === 'None' ? 'विनातारणी' : (isDeposit ? 'ठेव तारण' : (val === 'Gold' ? 'सोने तारण' : prev.securityType))
                    }));
                  }} 
                  className={`${inputClass} font-semibold text-primary border-primary/40`}
                >
                  <option value="None">लागू नाही / विनातारणी (None / Unsecured)</option>
                  <option value="FixedDeposit">मुदत ठेव तारण (Fixed Deposit - FD)</option>
                  <option value="PigmyDeposit">दैनिक / पिग्मी ठेव तारण (Pigmy / Daily Deposit)</option>
                  <option value="RecurringDeposit">आवर्ती ठेव तारण (Recurring Deposit - RD)</option>
                  <option value="SavingDeposit">बचत ठेव तारण (Saving Account)</option>
                  <option value="Gold">सुवर्ण तारण (Gold Loan)</option>
                  <option value="Salary">पगार तारण (Salary Loan)</option>
                  <option value="Property">मालमत्ता / स्थावर तारण (Property / Mortgage)</option>
                  <option value="Other">इतर तारण (Other Security)</option>
                </select>
              </div>

              {['FixedDeposit', 'PigmyDeposit', 'RecurringDeposit', 'SavingDeposit'].includes(formData.collateralCategory) && (
                <>
                  <div>
                    <label className={labelClass}>
                      कमाल कर्ज मर्यादा (Max LTV %) <span className="text-red-500">*</span>
                    </label>
                    <input 
                      type="number" 
                      step="0.01" 
                      name="maxLtvPercentage" 
                      value={formData.maxLtvPercentage} 
                      onChange={handleChange} 
                      className={`${inputClass} font-bold text-[#9A3412] font-mono`} 
                      placeholder="उदा. 85.00" 
                      title="ठेवीच्या शिलकीवर किती टक्के कर्ज देता येईल"
                    />
                    <span className="text-[10px] text-gray-500 font-medium">उदा. १०० रुपयांच्या ठेवीवर कमाल ₹८५ कर्ज</span>
                  </div>

                  <div className="flex flex-col gap-2 pt-2">
                    <label className="flex items-center space-x-2 cursor-pointer bg-white p-2 rounded-sm border border-slate-300 w-full hover:bg-emerald-50 transition-colors">
                      <input
                        type="checkbox"
                        name="isLienRequired"
                        checked={formData.isLienRequired}
                        onChange={(e) => setFormData(prev => ({ ...prev, isLienRequired: e.target.checked }))}
                        className="rounded border-gray-300 text-primary focus:ring-primary h-4 w-4"
                      />
                      <span className="text-xs font-semibold text-gray-800">नवीन कर्ज अर्जाला ठेवीवर बोजा (Lien Lock) अनिवार्य</span>
                    </label>

                    <label className="flex items-start space-x-2 cursor-pointer bg-white p-2 rounded-sm border border-slate-300 w-full hover:bg-emerald-50 transition-colors">
                      <input
                        type="checkbox"
                        name="isCollateralMandatoryForOpeningBalance"
                        checked={formData.isCollateralMandatoryForOpeningBalance}
                        onChange={(e) => setFormData(prev => ({ ...prev, isCollateralMandatoryForOpeningBalance: e.target.checked }))}
                        className="mt-0.5 rounded border-gray-300 text-primary focus:ring-primary h-4 w-4"
                      />
                      <div className="flex flex-col">
                        <span className="text-xs font-semibold text-gray-800">आरंभिक शिल्लकीत (Opening Balance) तारण ठेव अनिवार्य ठेवा</span>
                        <span className="text-[10px] text-gray-500">
                          (अनचेक असल्यास: जुनी आरंभिक शिल्लक नोंदवताना तारण उपलब्ध नसले तरी डेटा एन्ट्री अडकणार नाही व नंतर एडिट करून तारण जोडता येईल)
                        </span>
                      </div>
                    </label>
                  </div>
                </>
              )}
            </div>

            <div className={`grid grid-cols-1 ${isGoldScheme ? 'sm:grid-cols-2' : 'sm:grid-cols-3'} gap-2.5 pt-1.5 border-t border-gray-200`}>
              <div>
                <label className={labelClass}>नियमित व्याजदर (% p.a.) <span className="text-red-500">*</span></label>
                <input type="number" step="0.01" name="interestRate" value={formData.interestRate} onChange={handleChange} className={`${inputClass} font-bold text-emerald-700 font-mono`} placeholder="उदा. 12.00" required />
              </div>

              {!isGoldScheme && (
                <div>
                  <label className={labelClass}>थकीत / दंड व्याजदर (% p.a. Penal Interest)</label>
                  <input type="number" step="0.01" name="overdueInterestRate" value={formData.overdueInterestRate} onChange={handleChange} className={`${inputClass} font-bold text-rose-700 font-mono`} placeholder="उदा. 2.00" />
                </div>
              )}

              <div className="flex items-center pt-3">
                <label className="flex items-center space-x-2 cursor-pointer bg-slate-50 p-1.5 rounded-sm border border-slate-200 w-full hover:bg-primary/5 transition-colors">
                  <input
                    type="checkbox"
                    name="isActive"
                    checked={formData.isActive}
                    onChange={handleCheckboxChange}
                    className="h-4 w-4 text-primary focus:ring-primary border-gray-300 rounded cursor-pointer"
                  />
                  <span className="text-xs font-bold text-gray-800">ही कर्ज योजना सक्रीय ठेवा (Is Active)</span>
                </label>
              </div>
            </div>

            {!isGoldScheme && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1.5 border-t border-dashed border-rose-200 bg-rose-50/40 p-2 rounded-sm">
                <div>
                  <label className={labelClass}>दंड व्याज सवलत दिवस (Grace Days)</label>
                  <input
                    type="number"
                    min="0"
                    name="penalInterestGraceDays"
                    value={formData.penalInterestGraceDays}
                    onChange={handleChange}
                    className={`${inputClass} font-mono font-bold text-rose-900`}
                    placeholder="0"
                  />
                </div>

                <div>
                  <label className={labelClass}>दंड व्याज आकारणी आधार (Penal Basis)</label>
                  <select
                    name="penalInterestBasis"
                    value={formData.penalInterestBasis}
                    onChange={handleChange}
                    className={inputClass}
                  >
                    <option value="OverduePrincipal">थकीत मुद्दल (Overdue Principal)</option>
                    <option value="TotalPrincipal">संपूर्ण चालू मुद्दल (Total Principal)</option>
                    <option value="OverdueEmi">थकीत हप्ता (Overdue EMI Amount)</option>
                  </select>
                </div>

                <div className="flex items-center pt-3">
                  <label className="flex items-center space-x-2 cursor-pointer bg-white p-1.5 rounded-sm border border-rose-200 w-full hover:bg-rose-50 transition-colors">
                    <input
                      type="checkbox"
                      name="allowManualPenalInRecovery"
                      checked={formData.allowManualPenalInRecovery}
                      onChange={handleCheckboxChange}
                      className="h-4 w-4 text-rose-600 focus:ring-rose-500 border-gray-300 rounded cursor-pointer"
                    />
                    <span className="text-[11px] font-bold text-rose-950">वसुलीत मॅन्युअल जादा/दंड व्याजास परवानगी</span>
                  </label>
                </div>
              </div>
            )}

            {/* Board Resolution & Revision Notice Card (दोष क्र. ७) */}
            {isRateChanged && (
              <div className="mt-2.5 p-3 bg-amber-50 border-2 border-amber-400 rounded-sm shadow-xs space-y-2.5">
                <div className="flex items-center justify-between border-b border-amber-300 pb-1.5">
                  <div className="flex items-center gap-1.5 text-amber-900 font-bold text-xs">
                    <ShieldCheck className="w-4 h-4 text-amber-700" />
                    <span>📜 संचालक मंडळ ठराव व अंमलबजावणी नोंद (Board Resolution & Rate Revision)</span>
                  </div>
                  <span className="text-[10px] bg-amber-200 text-amber-900 font-black px-2 py-0.5 rounded-full border border-amber-400">
                    ⚠️ व्याजदरात बदल आढळला
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] bg-amber-100/70 p-2 rounded border border-amber-200">
                  <div>
                    <span className="text-gray-600 block text-[10px]">मूळ व्याजदर:</span>
                    <span className="font-mono font-bold text-gray-800">{originalRates?.interestRate?.toFixed(2)}%</span>
                  </div>
                  <div>
                    <span className="text-gray-600 block text-[10px]">नवीन व्याजदर:</span>
                    <span className="font-mono font-black text-emerald-800">{currentInterest.toFixed(2)}%</span>
                  </div>
                  <div>
                    <span className="text-gray-600 block text-[10px]">मूळ थकीत दर:</span>
                    <span className="font-mono font-bold text-gray-800">{originalRates?.overdueInterestRate?.toFixed(2)}%</span>
                  </div>
                  <div>
                    <span className="text-gray-600 block text-[10px]">नवीन थकीत दर:</span>
                    <span className="font-mono font-black text-rose-800">{currentOverdue.toFixed(2)}%</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className={labelClass}>
                      संचालक मंडळ ठराव क्रमांक <span className="text-red-600 font-bold">*</span>
                    </label>
                    <input
                      type="text"
                      value={resolutionNo}
                      onChange={(e) => setResolutionNo(e.target.value)}
                      placeholder="उदा. ठराव क्र. १२/२०२६"
                      className={`${inputClass} border-amber-400 focus:ring-amber-500 font-bold`}
                      required
                    />
                  </div>

                  <div>
                    <label className={labelClass}>
                      ठराव दिनांक <span className="text-red-600 font-bold">*</span>
                    </label>
                    <CbsDateInput
                      value={resolutionDate}
                      onChange={(e) => setResolutionDate(e.target.value)}
                      className={`${inputClass} border-amber-400 focus:ring-amber-500 font-bold`}
                      required
                    />
                  </div>

                  <div>
                    <label className={labelClass}>
                      नवीन दर लागू दिनांक (Effective Date) <span className="text-red-600 font-bold">*</span>
                    </label>
                    <CbsDateInput
                      value={effectiveDate}
                      onChange={(e) => setEffectiveDate(e.target.value)}
                      className={`${inputClass} border-amber-400 focus:ring-amber-500 font-bold`}
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className={labelClass}>दर बदलाचे कारण / इतिवृत्त टिपणी (Reason for Revision)</label>
                  <input
                    type="text"
                    value={revisionReason}
                    onChange={(e) => setRevisionReason(e.target.value)}
                    placeholder="उदा. संचालक मंडळ मासिक सभा निर्णयानुसार व्याजदर कपात / वाढ"
                    className={`${inputClass} border-amber-400`}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Strict Gold-Only Percentage Charge Parameters Card */}
          {isGoldScheme && (
            <div className="bg-amber-50/50 p-3.5 rounded-sm border-2 border-amber-400 shadow-2xs space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 pb-2">
                <div className="flex items-center gap-1.5">
                  <Coins className="w-4 h-4 text-amber-700" />
                  <h2 className="text-xs font-bold text-amber-950">
                    🏅 सुवर्ण तारण टक्केवारी शुल्क पॅरामीटर्स (लॉकर भाडे, दंड व्याज, नोटीस फी व इतर उत्पन्न)
                  </h2>
                </div>
                <span className="text-[10px] font-bold bg-amber-200 text-amber-950 px-2 py-0.5 rounded-full border border-amber-400">
                  🔒 फक्त 'सोने तारण' साठी • ☑️ टिक केलेलेच वसुलीत लागू होतील
                </span>
              </div>

              <p className="text-[10px] text-amber-900 font-medium bg-white/80 px-2.5 py-1.5 rounded border border-amber-200">
                ℹ️ <b>नियम:</b> १) <b>लॉकर भाडे</b> व <b>इतर उत्पन्न</b> टिक (☑️) असल्यास पहिल्या दिवसापासून कर्ज वसुलीत आपोआप मोजले जातील. २) <b>दंड व्याज</b> व <b>नोटीस फी</b> टिक (☑️) असल्यास फक्त कर्ज मुदत संपल्यावर / थकीत झाल्यावरच आपोआप लागू होतील (मुदतीच्या आत ₹0). वसुली स्क्रीनवर ऑपरेटरला रकमेत मॅन्युअल बदल करण्याची मुभा राहील.
              </p>

              <div className="space-y-2">
                {/* 1. Locker Rent */}
                <div className={`grid grid-cols-1 md:grid-cols-12 gap-2 items-end p-2 rounded-sm border ${formData.isLockerRentApplicable ? 'bg-white border-amber-400' : 'bg-slate-50/80 border-slate-200 opacity-85'}`}>
                  <div className="md:col-span-3 flex items-center h-[28px]">
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        name="isLockerRentApplicable"
                        checked={formData.isLockerRentApplicable}
                        onChange={handleCheckboxChange}
                        className="h-4 w-4 text-amber-600 focus:ring-amber-500 border-gray-300 rounded cursor-pointer"
                      />
                      <span className="text-xs font-bold text-gray-900">१. लॉकर भाडे (%)</span>
                      <span className="text-[9px] px-1 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold">Day 1</span>
                    </label>
                  </div>
                  <div className="md:col-span-2">
                    <label className={labelClass}>लॉकर भाडे दर (%) {formData.isLockerRentApplicable && <span className="text-red-500">*</span>}</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      name="lockerRentRate"
                      value={formData.lockerRentRate}
                      onChange={handleChange}
                      disabled={!formData.isLockerRentApplicable}
                      placeholder={formData.isLockerRentApplicable ? 'उदा. 2.00' : 'लागू नाही'}
                      className={`${inputClass} font-mono font-bold text-amber-900 disabled:bg-slate-100 disabled:text-gray-400`}
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className={labelClass}>गणना प्रकार (Basis)</label>
                    <select
                      name="lockerRentBasis"
                      value={formData.lockerRentBasis}
                      onChange={handleChange}
                      disabled={!formData.isLockerRentApplicable}
                      className={`${inputClass} disabled:bg-slate-100 disabled:text-gray-400`}
                    >
                      <option value="AnnualDays">वार्षिक दिवसांनुसार (% p.a. × दिवस / 365)</option>
                      <option value="FlatPrincipal">थेट मुद्दलावर एकरकमी (Flat %)</option>
                    </select>
                  </div>
                  <div className="md:col-span-4">
                    <label className={labelClass}>लॉकर भाडे उत्पन्न खाते (Income GL) {formData.isLockerRentApplicable && <span className="text-red-500">*</span>}</label>
                    <div className={!formData.isLockerRentApplicable ? 'pointer-events-none opacity-60' : ''}>
                      <SearchableSelect name="lockerRentLedgerID" value={formData.lockerRentLedgerID} onChange={handleChange} options={incomeLedgerOptions} />
                    </div>
                  </div>
                </div>

                {/* 2. Penal Interest */}
                <div className={`grid grid-cols-1 md:grid-cols-12 gap-2 items-end p-2 rounded-sm border ${formData.isPenalInterestApplicable ? 'bg-white border-rose-300' : 'bg-slate-50/80 border-slate-200 opacity-85'}`}>
                  <div className="md:col-span-3 flex items-center h-[28px]">
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        name="isPenalInterestApplicable"
                        checked={formData.isPenalInterestApplicable}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setFormData(prev => ({
                            ...prev,
                            isPenalInterestApplicable: checked,
                            overdueInterestRate: checked ? prev.overdueInterestRate : '0'
                          }));
                        }}
                        className="h-4 w-4 text-rose-600 focus:ring-rose-500 border-gray-300 rounded cursor-pointer"
                      />
                      <span className="text-xs font-bold text-gray-900">२. दंड व्याज (%)</span>
                      <span className="text-[9px] px-1 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200 font-bold">मुदतीनंतर</span>
                    </label>
                  </div>
                  <div className="md:col-span-2">
                    <label className={labelClass}>दंड व्याजदर (% p.a.) {formData.isPenalInterestApplicable && <span className="text-red-500">*</span>}</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      name="overdueInterestRate"
                      value={formData.overdueInterestRate}
                      onChange={handleChange}
                      disabled={!formData.isPenalInterestApplicable}
                      placeholder={formData.isPenalInterestApplicable ? 'उदा. 2.00' : 'लागू नाही'}
                      className={`${inputClass} font-mono font-bold text-rose-800 disabled:bg-slate-100 disabled:text-gray-400`}
                    />
                  </div>
                  <div className="md:col-span-1">
                    <label className={labelClass}>सवलत दिवस</label>
                    <input
                      type="number"
                      min="0"
                      name="penalInterestGraceDays"
                      value={formData.penalInterestGraceDays}
                      onChange={handleChange}
                      disabled={!formData.isPenalInterestApplicable}
                      className={`${inputClass} font-mono font-bold disabled:bg-slate-100 disabled:text-gray-400`}
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className={labelClass}>दंड आधार</label>
                    <select
                      name="penalInterestBasis"
                      value={formData.penalInterestBasis}
                      onChange={handleChange}
                      disabled={!formData.isPenalInterestApplicable}
                      className={`${inputClass} disabled:bg-slate-100 disabled:text-gray-400`}
                    >
                      <option value="OverduePrincipal">थकीत मुद्दल</option>
                      <option value="TotalPrincipal">संपूर्ण मुद्दल</option>
                      <option value="OverdueEmi">थकीत हप्ता</option>
                    </select>
                  </div>
                  <div className="md:col-span-4">
                    <label className={labelClass}>दंड व्याज उत्पन्न खाते (Income GL)</label>
                    <div className={!formData.isPenalInterestApplicable ? 'pointer-events-none opacity-60' : ''}>
                      <SearchableSelect name="overdueInterestLedgerID" value={formData.overdueInterestLedgerID} onChange={handleChange} options={incomeLedgerOptions} />
                    </div>
                  </div>
                </div>

                {/* 3. Notice Fee */}
                <div className={`grid grid-cols-1 md:grid-cols-12 gap-2 items-end p-2 rounded-sm border ${formData.isNoticeFeeApplicable ? 'bg-white border-amber-400' : 'bg-slate-50/80 border-slate-200 opacity-85'}`}>
                  <div className="md:col-span-3 flex items-center h-[28px]">
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        name="isNoticeFeeApplicable"
                        checked={formData.isNoticeFeeApplicable}
                        onChange={handleCheckboxChange}
                        className="h-4 w-4 text-amber-600 focus:ring-amber-500 border-gray-300 rounded cursor-pointer"
                      />
                      <span className="text-xs font-bold text-gray-900">३. नोटीस फी (%)</span>
                      <span className="text-[9px] px-1 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200 font-bold">मुदतीनंतर</span>
                    </label>
                  </div>
                  <div className="md:col-span-2">
                    <label className={labelClass}>नोटीस फी दर (%) {formData.isNoticeFeeApplicable && <span className="text-red-500">*</span>}</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      name="noticeFeeRate"
                      value={formData.noticeFeeRate}
                      onChange={handleChange}
                      disabled={!formData.isNoticeFeeApplicable}
                      placeholder={formData.isNoticeFeeApplicable ? 'उदा. 0.50' : 'लागू नाही'}
                      className={`${inputClass} font-mono font-bold text-amber-900 disabled:bg-slate-100 disabled:text-gray-400`}
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className={labelClass}>गणना प्रकार (Basis)</label>
                    <select
                      name="noticeFeeBasis"
                      value={formData.noticeFeeBasis}
                      onChange={handleChange}
                      disabled={!formData.isNoticeFeeApplicable}
                      className={`${inputClass} disabled:bg-slate-100 disabled:text-gray-400`}
                    >
                      <option value="FlatPrincipal">थेट थकीत मुद्दलावर एकरकमी (Flat %)</option>
                      <option value="AnnualDays">थकीत दिवसांनुसार (% p.a. × दिवस / 365)</option>
                    </select>
                  </div>
                  <div className="md:col-span-4">
                    <label className={labelClass}>नोटीस फी उत्पन्न खाते (Income GL) {formData.isNoticeFeeApplicable && <span className="text-red-500">*</span>}</label>
                    <div className={!formData.isNoticeFeeApplicable ? 'pointer-events-none opacity-60' : ''}>
                      <SearchableSelect name="noticeFeeLedgerID" value={formData.noticeFeeLedgerID} onChange={handleChange} options={incomeLedgerOptions} />
                    </div>
                  </div>
                </div>

                {/* 4. Other Income */}
                <div className={`grid grid-cols-1 md:grid-cols-12 gap-2 items-end p-2 rounded-sm border ${formData.isOtherIncomeApplicable ? 'bg-white border-amber-400' : 'bg-slate-50/80 border-slate-200 opacity-85'}`}>
                  <div className="md:col-span-3 flex items-center h-[28px]">
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        name="isOtherIncomeApplicable"
                        checked={formData.isOtherIncomeApplicable}
                        onChange={handleCheckboxChange}
                        className="h-4 w-4 text-amber-600 focus:ring-amber-500 border-gray-300 rounded cursor-pointer"
                      />
                      <span className="text-xs font-bold text-gray-900">४. इतर उत्पन्न (%)</span>
                      <span className="text-[9px] px-1 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold">Day 1</span>
                    </label>
                  </div>
                  <div className="md:col-span-2">
                    <label className={labelClass}>इतर उत्पन्न दर (%) {formData.isOtherIncomeApplicable && <span className="text-red-500">*</span>}</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      name="otherIncomeRate"
                      value={formData.otherIncomeRate}
                      onChange={handleChange}
                      disabled={!formData.isOtherIncomeApplicable}
                      placeholder={formData.isOtherIncomeApplicable ? 'उदा. 1.00' : 'लागू नाही'}
                      className={`${inputClass} font-mono font-bold text-amber-900 disabled:bg-slate-100 disabled:text-gray-400`}
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className={labelClass}>गणना प्रकार (Basis)</label>
                    <select
                      name="otherIncomeBasis"
                      value={formData.otherIncomeBasis}
                      onChange={handleChange}
                      disabled={!formData.isOtherIncomeApplicable}
                      className={`${inputClass} disabled:bg-slate-100 disabled:text-gray-400`}
                    >
                      <option value="AnnualDays">वार्षिक दिवसांनुसार (% p.a. × दिवस / 365)</option>
                      <option value="FlatPrincipal">थेट मुद्दलावर एकरकमी (Flat %)</option>
                    </select>
                  </div>
                  <div className="md:col-span-4">
                    <label className={labelClass}>इतर उत्पन्न खाते (Income GL) {formData.isOtherIncomeApplicable && <span className="text-red-500">*</span>}</label>
                    <div className={!formData.isOtherIncomeApplicable ? 'pointer-events-none opacity-60' : ''}>
                      <SearchableSelect name="otherIncomeLedgerID" value={formData.otherIncomeLedgerID} onChange={handleChange} options={incomeLedgerOptions} />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Section 2: Terms & Methods */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1.5">
              <Calendar className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">२. कर्जाच्या अटी व पद्धत (Terms & Calculation Methods)</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
              <div>
                <label className={labelClass}>मुदत (महिने - Duration) <span className="text-red-500">*</span></label>
                <input type="number" name="durationMonths" value={formData.durationMonths} onChange={handleChange} className={`${inputClass} font-mono font-bold`} placeholder="उदा. 36" required />
              </div>

              <div>
                <label className={labelClass}>हप्ता प्रकार (Installment Type)</label>
                <select name="installmentType" value={formData.installmentType} onChange={handleChange} className={inputClass}>
                  <option value="साप्ताहिक">साप्ताहिक</option>
                  <option value="मासिक">मासिक</option>
                  <option value="त्रैमासिक">त्रैमासिक</option>
                  <option value="सहामाही">सहामाही</option>
                  <option value="वार्षिक">वार्षिक</option>
                </select>
              </div>

              <div>
                <label className={labelClass}>हप्ता संख्या (Installment Count) <span className="text-red-500">*</span></label>
                <input type="number" name="installmentCount" value={formData.installmentCount} onChange={handleChange} className={`${inputClass} font-mono font-bold`} placeholder="उदा. 36" required />
              </div>

              <div>
                <label className={labelClass}>कर्ज हप्ता प्रकार (Installment Type)</label>
                <select name="loanInstallmentType" value={formData.loanInstallmentType} onChange={handleChange} className={inputClass}>
                  <option value="समान हप्ता">समान हप्ता (EMI - स्थिर मासिक हप्ता)</option>
                  <option value="समान मुद्दल">समान मुद्दल (Equal Principal - घटता हप्ता)</option>
                  <option value="फ्लॅट हप्ता">फ्लॅट हप्ता (Flat Installment)</option>
                  <option value="कर्जावरती">कर्जावरती (Equal Principal - मुद्दलावर)</option>
                  <option value="व्याजवरती">व्याजवरती (Interest Only / Bullet)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1.5 border-t border-gray-200">
              <div>
                <label className={labelClass}>व्याज आकारणी पद्धत (Interest Method)</label>
                <select name="interestCalculationMethod" value={formData.interestCalculationMethod} onChange={handleChange} className={inputClass}>
                  <option value="Flat (फ्लॅट)">Flat (फ्लॅट)</option>
                  <option value="Reducing (घटती पद्धत)">Reducing (घटती पद्धत)</option>
                  <option value="Daily Reducing (दैनिक घटती)">Daily Reducing (दैनिक घटती पद्धत)</option>
                </select>
              </div>

              <div>
                <label className={labelClass}>व्याज पोस्टींग वारंवारता (Posting Frequency)</label>
                <select name="interestPostingFrequency" value={formData.interestPostingFrequency} onChange={handleChange} className={inputClass}>
                  <option value="लागू नाही (N/A)">लागू नाही / पोस्ट होणार नाही (N/A)</option>
                  <option value="मासिक (Monthly)">मासिक (Monthly - दर महिन्याला)</option>
                  <option value="त्रैमासिक (Quarterly)">त्रैमासिक (Quarterly - दर ३ महिन्यांनी)</option>
                  <option value="सहामाही (Half-Yearly)">सहामाही (Half-Yearly - दर ६ महिन्यांनी)</option>
                  <option value="वार्षिक (Yearly)">वार्षिक (Yearly - दर वर्षाला)</option>
                </select>
              </div>

              <div>
                <label className={labelClass}>व्याज पोस्टींग प्रकार (Posting Type)</label>
                <select name="interestPostingType" value={formData.interestPostingType} onChange={handleChange} className={inputClass}>
                  <option value="कर्जावर">कर्जावर (मुद्दलामध्ये जमा / Capitalize to Loan)</option>
                  <option value="येणे व्याजावर">येणे व्याजावर (येणे व्याज शिल्लक / Accrue to Receivable)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Section 3: GL Ledger Mappings */}
          <div className="bg-primary/5 p-3.5 rounded-sm border border-primary/20 space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-primary/20 pb-1.5">
              <BookOpen className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">३. कोर बँकिंग खातावणी लेजर खाते मॅपिंग (GL Ledger Mappings)</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  १. कर्ज खाते (Loan Account) <span className="text-red-500">*</span>
                </label>
                <SearchableSelect name="loanLedgerID" value={formData.loanLedgerID} onChange={handleChange} options={ledgerOptions} />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  २. व्याज खाते (Interest Income) <span className="text-red-500">*</span>
                </label>
                <SearchableSelect name="interestLedgerID" value={formData.interestLedgerID} onChange={handleChange} options={ledgerOptions} />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  ३. थकीत / दंड व्याज खाते (Overdue / Penal Interest)
                </label>
                <SearchableSelect name="overdueInterestLedgerID" value={formData.overdueInterestLedgerID} onChange={handleChange} options={ledgerOptions} />
                {(() => {
                  const selOvdId = Number(formData.overdueInterestLedgerID || 0);
                  const selOvd = selOvdId > 0 ? ledgers.find((l) => l.ledgerID === selOvdId) : undefined;
                  const nat = (selOvd?.accountGroup?.natureOfGroup || '').trim().toLowerCase();
                  if (selOvd && nat && nat !== 'income') {
                    return (
                      <p className="text-[10px] text-amber-800 bg-amber-50 border border-amber-300 rounded px-1.5 py-1 font-semibold mt-1">
                        ⚠️ निवडलेले दंड व्याज लेजर '{selOvd.accountGroup?.groupName || selOvd.accountGroup?.natureOfGroup}' ({selOvd.accountGroup?.natureOfGroup}) गटातील आहे. कृपया 'Income' गटातील उत्पन्न लेजर निवडा किंवा रिकामे ठेवा (न निवडल्यास नियमित व्याज लेजर वापरले जाते).
                      </p>
                    );
                  }
                  return null;
                })()}
                {currentOverdue > 0 && !formData.overdueInterestLedgerID && (
                  <p className="text-[10px] text-amber-700 font-semibold mt-0.5">
                    ℹ️ स्वतंत्र दंड व्याज खाते न निवडल्यास नियमित व्याज खात्यात जमा होईल.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  ४. येणे व्याज खाते (Receivable Interest) {formData.interestPostingType?.includes('येणे') && <span className="text-red-500 font-bold">* (अनिवार्य)</span>}
                </label>
                <SearchableSelect name="receivableInterestLedgerID" value={formData.receivableInterestLedgerID} onChange={handleChange} options={ledgerOptions} />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  ५. सरचार्ज खाते (Surcharge)
                </label>
                <SearchableSelect name="surchargeLedgerID" value={formData.surchargeLedgerID} onChange={handleChange} options={ledgerOptions} />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  ६. वसुली फी खाते (Recovery Fee)
                </label>
                <SearchableSelect name="recoveryFeeLedgerID" value={formData.recoveryFeeLedgerID} onChange={handleChange} options={ledgerOptions} />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  ७. प्रोसेसिंग फी खाते (Processing Fee)
                </label>
                <SearchableSelect name="processingFeeLedgerID" value={formData.processingFeeLedgerID} onChange={handleChange} options={ledgerOptions} />
              </div>
            </div>
          </div>

          {/* Form Action Buttons */}
          <div className="pt-2 flex justify-end gap-2 border-t border-gray-200">
            <button
              type="button"
              onClick={handleNew}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-sm text-xs border border-slate-300 cursor-pointer shadow-2xs flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isEditing ? 'संपादन रद्द करा' : 'नवीन फॉर्म (Reset)'}</span>
            </button>

            <button
              type="submit"
              className={`px-6 py-2 ${
                isEditing ? 'bg-amber-600 hover:bg-amber-700' : 'bg-primary hover:opacity-90'
              } text-white font-bold rounded-sm text-xs shadow-xs flex items-center gap-1.5 cursor-pointer transition-all`}
            >
              <Save className="w-4 h-4" />
              <span>{isEditing ? 'बदल सेव्ह करा (Update)' : 'दर पत्रक सेव्ह करा (Save Rate)'}</span>
            </button>
          </div>

        </form>
      </div>

      {/* ========================================================================= */}
      {/* POP-UP MODAL: SAVED LOAN RATES GRID LIST                                 */}
      {/* ========================================================================= */}
      {showList && (
        <div className="fixed inset-0 bg-[#3B100C]/60 backdrop-blur-xs flex items-center justify-center z-50 p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="cbs-list-modal-shell max-w-[98vw] xl:max-w-[1540px] w-full max-h-[92vh] flex flex-col overflow-hidden">
            
            {/* Modal Header */}
            <div
              className="text-white px-4 py-2.5 flex justify-between items-center shrink-0 border-b border-amber-400/30"
              style={{ background: 'linear-gradient(135deg, #5A1A14 0%, #9A3412 58%, #B44814 100%)' }}
            >
              <div className="flex items-center gap-2">
                <Landmark className="w-5 h-5 text-amber-200" />
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <span>नोंदवलेले कर्ज दर पत्रक यादी (Saved Loan Rates List)</span>
                  <span className="bg-white/20 text-amber-50 text-[10px] px-2 py-0.5 rounded-full font-mono border border-amber-200/30">
                    {filteredLoanRates.length} योजना
                  </span>
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowList(false)}
                className="text-amber-100 hover:text-white hover:bg-white/15 p-1 rounded-md transition-colors cursor-pointer"
                title="बंद करा (Close)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Filter Toolbar */}
            <div className="p-2.5 bg-[#FDF4EF] border-b border-amber-200/80 flex flex-wrap justify-between items-center gap-2 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#9A3412] absolute left-2.5 top-2" />
                <input 
                  type="text" 
                  placeholder="प्रकार / कोड / संक्षिप्त नाव / खाते शोधा..." 
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-8 pr-6 py-1 border border-amber-300/80 rounded-md text-xs h-[30px] w-64 lg:w-80 focus:outline-none focus:border-[#9A3412] bg-white text-[#4A1410] shadow-2xs"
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

              <button
                type="button"
                onClick={handleExportExcel}
                disabled={filteredLoanRates.length === 0}
                className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-3 py-1 rounded-md text-xs font-bold transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer"
                title="एक्सेल फाइल डाउनलोड करा"
              >
                <FileSpreadsheet size={13} />
                <span>एक्सेल एक्सपोर्ट</span>
              </button>
            </div>

            {/* Modal Table Content */}
            <div className="flex-1 overflow-auto p-2 bg-[#FFFBF7]">
              <div className="bg-white rounded-md shadow-xs border border-amber-200/80 overflow-x-auto">
                <table className="cbs-list-table w-full text-left border-collapse">
                  <thead>
                    <tr>
                      <th className="text-center w-9 whitespace-nowrap">क्र.</th>
                      <th className="text-center whitespace-nowrap">कोड</th>
                      <th className="text-left whitespace-nowrap">कर्ज प्रकार</th>
                      <th className="text-left whitespace-nowrap">संक्षिप्त नाव</th>
                      <th className="text-center whitespace-nowrap">तारणी प्रकार</th>
                      <th className="text-right whitespace-nowrap">व्याजदर (%)</th>
                      <th className="text-right whitespace-nowrap">थकीत दर (%)</th>
                      <th className="text-center whitespace-nowrap">मुदत (महिने)</th>
                      <th className="text-center whitespace-nowrap">हप्ता प्रकार</th>
                      <th className="text-center whitespace-nowrap">हप्ते</th>
                      <th className="text-left whitespace-nowrap">कर्ज खाते</th>
                      <th className="text-left whitespace-nowrap">व्याज खाते</th>
                      <th className="text-center whitespace-nowrap">स्थिती</th>
                      <th className="text-center whitespace-nowrap">कृती</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLoanRates.map((rate, idx) => (
                      <tr key={rate.loanRateID}>
                        <td className="text-center font-mono text-[#7A5045] whitespace-nowrap">{idx + 1}</td>
                        <td className="text-center font-mono font-bold text-[#7C2418] whitespace-nowrap">{rate.loanCode || '-'}</td>
                        <td className="text-left font-bold text-[#4A1410] whitespace-nowrap">{rate.loanType}</td>
                        <td className="text-left font-medium text-[#5A1A14] whitespace-nowrap">
                          <div>{rate.shortName || '-'}</div>
                          {renderGoldChargeBadges(rate)}
                        </td>
                        <td className="text-center text-[#5A1A14] whitespace-nowrap">{rate.securityType || '-'}</td>
                        <td className="text-right font-black text-emerald-700 font-mono whitespace-nowrap">{formatPercent(rate.interestRate)}</td>
                        <td className="text-right font-black text-rose-700 font-mono whitespace-nowrap">{formatPercent(rate.overdueInterestRate)}</td>
                        <td className="text-center font-bold text-[#4A1410] font-mono whitespace-nowrap">{rate.durationMonths || 0}</td>
                        <td className="text-center font-medium text-[#5A1A14] whitespace-nowrap">{rate.installmentType || '-'}</td>
                        <td className="text-center font-bold font-mono text-[#5A1A14] whitespace-nowrap">{rate.installmentCount || 0}</td>
                        <td className="text-left whitespace-nowrap">{renderLedgerCell(rate.loanLedgerID)}</td>
                        <td className="text-left whitespace-nowrap">{renderLedgerCell(rate.interestLedgerID)}</td>
                        <td className="text-center whitespace-nowrap">
                          <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                            rate.isActive ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-rose-100 text-rose-800 border border-rose-300'
                          }`}>
                            {rate.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="text-center whitespace-nowrap">
                          <div className="inline-flex items-center justify-center gap-1">
                            <button 
                              type="button" 
                              onClick={() => {
                                fetchRevisionHistory(rate.loanRateID);
                                setSelectedSchemeFilter(rate.loanRateID.toString());
                                setShowHistoryModal(true);
                              }}
                              className="px-1.5 py-0.5 bg-[#FFF7ED] hover:bg-amber-100 text-[#7C2418] border border-amber-300 rounded text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer"
                              title="या योजनेचा दर बदल इतिहास पहा"
                            >
                              <History className="w-3 h-3 text-[#9A3412]" />
                              <span>इतिहास</span>
                            </button>
                            <button 
                              type="button" 
                              onClick={() => handleRegenerateSchedules(rate)}
                              disabled={regeneratingRateId === rate.loanRateID}
                              className="px-1.5 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 rounded text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer disabled:opacity-50"
                              title="या योजनेतील सर्व सक्रिय कर्ज खात्यांचे वेळापत्रक सध्याच्या व्याज पद्धतीनुसार पुन्हा तयार करा"
                            >
                              <RefreshCw className={`w-3 h-3 ${regeneratingRateId === rate.loanRateID ? 'animate-spin' : ''}`} />
                              <span>वेळापत्रक</span>
                            </button>
                            <button 
                              type="button" 
                              onClick={() => handleEdit(rate)} 
                              className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer"
                              title="योजना फॉर्ममध्ये लोड करा (Load in Form)"
                            >
                              <Edit2 className="w-3 h-3" />
                              <span>सुधारा</span>
                            </button>
                            <button 
                              type="button" 
                              onClick={() => handleDelete(rate.loanRateID)} 
                              className="px-1.5 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 rounded text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer"
                              title="योजना डिलीट करा (Delete)"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>बाद</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {filteredLoanRates.length === 0 && (
                      <tr>
                        <td colSpan={14} className="px-6 py-10 text-center text-[#8C6858] font-bold">
                          कोणतीही कर्ज दर नोंद सापडली नाही.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-2.5 bg-[#FDF4EF] border-t border-amber-200/80 flex justify-between items-center text-xs shrink-0">
              <span className="text-[#7A5045] font-medium">
                टीप: 'सुधारा' वर क्लिक केल्यास नोंद थेट मुख्य फॉर्ममध्ये संपादन करण्यासाठी लोड होईल.
              </span>
              <button
                type="button"
                onClick={() => setShowList(false)}
                className="px-4 py-1.5 bg-[#FFFBF7] hover:bg-amber-100 text-[#5A1A14] border border-amber-300 rounded-md text-xs font-bold transition-all cursor-pointer"
              >
                बंद करा (Close)
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* POP-UP MODAL: LOAN RATE REVISION HISTORY REGISTER (दोष क्र. ७)            */}
      {/* ========================================================================= */}
      {showHistoryModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-md shadow-2xl border border-gray-300 max-w-7xl w-full max-h-[94vh] flex flex-col overflow-hidden">
            
            {/* Modal Header */}
            <div className="bg-amber-700 text-white px-4 py-2.5 flex justify-between items-center shrink-0 border-b border-amber-800">
              <div className="flex items-center gap-2">
                <History className="w-5 h-5 text-white" />
                <div>
                  <h2 className="text-sm font-bold flex items-center gap-2">
                    <span>📜 व्याजदर बदल व संचालक मंडळ ठराव नोंदवही (Loan Rate Revision History)</span>
                    <span className="bg-white/20 text-white text-[10px] px-2 py-0.5 rounded-full font-mono">
                      {filteredHistory.length} नोंदी
                    </span>
                  </h2>
                  <p className="text-[10px] text-amber-100 font-medium">
                    सहकार निबंधक लेखापरीक्षण व ऑडिट मानकांनुसार व्याजदर बदलांचा ऐतिहासिक पुरावा
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowHistoryModal(false)}
                className="text-white/80 hover:text-white hover:bg-white/10 p-1 rounded-sm transition-colors cursor-pointer"
                title="बंद करा (Close)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Filter Toolbar */}
            <div className="p-2.5 bg-slate-50 border-b border-gray-200 flex flex-wrap justify-between items-center gap-2 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2" />
                  <input 
                    type="text" 
                    placeholder="योजना / कोड / ठराव क्र. / कारण शोधा..." 
                    value={historySearchTerm}
                    onChange={(e) => setHistorySearchTerm(e.target.value)}
                    className="pl-8 pr-6 py-1 border border-gray-300 rounded-sm text-xs h-[30px] w-60 lg:w-72 focus:outline-none focus:border-amber-600 bg-white shadow-2xs"
                  />
                  {historySearchTerm && (
                    <button 
                      onClick={() => setHistorySearchTerm('')} 
                      className="absolute right-2.5 top-1.5 text-gray-400 hover:text-gray-600 text-xs cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-bold text-gray-600">योजना:</span>
                  <select
                    value={selectedSchemeFilter}
                    onChange={(e) => setSelectedSchemeFilter(e.target.value)}
                    className="border border-gray-300 rounded-sm text-xs h-[30px] px-2 bg-white text-gray-800 font-medium focus:outline-none focus:border-amber-600"
                  >
                    <option value="ALL">-- सर्व कर्ज योजना --</option>
                    {loanRates.map(r => (
                      <option key={r.loanRateID} value={r.loanRateID.toString()}>
                        {r.loanCode ? `[${r.loanCode}] ` : ''}{r.loanType}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportHistoryExcel}
                  disabled={filteredHistory.length === 0}
                  className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-3 py-1 rounded-sm text-xs font-bold transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer"
                  title="एक्सेल फाइल डाउनलोड करा"
                >
                  <FileSpreadsheet size={13} />
                  <span>एक्सेल एक्सपोर्ट</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="bg-slate-700 hover:bg-slate-800 text-white px-3 py-1 rounded-sm text-xs font-bold transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer"
                  title="प्रिंट करा"
                >
                  <Printer size={13} />
                  <span>प्रिंट</span>
                </button>
              </div>
            </div>

            {/* Modal Table Content */}
            <div className="flex-1 overflow-auto p-2 bg-[#FFFBF7]">
              {historyLoading ? (
                <div className="p-8 text-center text-[#7A5045] font-bold">
                  माहिती लोड होत आहे, कृपया प्रतीक्षा करा...
                </div>
              ) : (
                <div className="bg-white rounded-md shadow-xs border border-amber-200/80 overflow-x-auto">
                  <table className="cbs-list-table w-full text-left border-collapse">
                    <thead>
                      <tr>
                        <th className="text-center w-9 whitespace-nowrap">क्र.</th>
                        <th className="text-center whitespace-nowrap">कोड</th>
                        <th className="text-left whitespace-nowrap">कर्ज योजना</th>
                        <th className="text-center whitespace-nowrap">व्याजदर बदल (% p.a.)</th>
                        <th className="text-center whitespace-nowrap">थकीत दर बदल (% p.a.)</th>
                        <th className="text-left whitespace-nowrap">ठराव क्र.</th>
                        <th className="text-center whitespace-nowrap">ठराव दिनांक</th>
                        <th className="text-center whitespace-nowrap">लागू दिनांक</th>
                        <th className="text-left whitespace-nowrap">बदलाचे कारण</th>
                        <th className="text-center whitespace-nowrap">बदल दिनांक</th>
                        <th className="text-center whitespace-nowrap">ऑपरेटर</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredHistory.map((item, idx) => (
                        <tr key={item.historyID}>
                          <td className="text-center font-mono text-[#7A5045] whitespace-nowrap">{idx + 1}</td>
                          <td className="text-center font-mono font-bold text-[#7C2418] whitespace-nowrap">{item.loanCode || '-'}</td>
                          <td className="text-left font-bold text-[#4A1410] whitespace-nowrap">{item.loanType}</td>
                          <td className="text-center whitespace-nowrap">
                            <span className="font-mono text-[#8C6858] line-through mr-1.5">
                              {item.oldInterestRate !== undefined && item.oldInterestRate !== null ? `${item.oldInterestRate.toFixed(2)}%` : '0.00%'}
                            </span>
                            <span className="font-bold text-[#9A3412] mr-1.5">➔</span>
                            <span className="font-mono font-black text-emerald-700 bg-emerald-50 px-1 py-0.5 rounded border border-emerald-200">
                              {item.newInterestRate !== undefined && item.newInterestRate !== null ? `${item.newInterestRate.toFixed(2)}%` : '0.00%'}
                            </span>
                          </td>
                          <td className="text-center whitespace-nowrap">
                            <span className="font-mono text-[#8C6858] line-through mr-1.5">
                              {item.oldOverdueRate !== undefined && item.oldOverdueRate !== null ? `${item.oldOverdueRate.toFixed(2)}%` : '0.00%'}
                            </span>
                            <span className="font-bold text-[#9A3412] mr-1.5">➔</span>
                            <span className="font-mono font-black text-rose-700 bg-rose-50 px-1 py-0.5 rounded border border-rose-200">
                              {item.newOverdueRate !== undefined && item.newOverdueRate !== null ? `${item.newOverdueRate.toFixed(2)}%` : '0.00%'}
                            </span>
                          </td>
                          <td className="text-left font-bold text-amber-900 whitespace-nowrap">{item.resolutionNo || '-'}</td>
                          <td className="text-center font-mono whitespace-nowrap">
                            {item.resolutionDate ? new Date(item.resolutionDate).toLocaleDateString('en-GB') : '-'}
                          </td>
                          <td className="text-center font-mono font-bold text-emerald-800 whitespace-nowrap">
                            {item.effectiveDate ? new Date(item.effectiveDate).toLocaleDateString('en-GB') : '-'}
                          </td>
                          <td className="text-left text-[#5A1A14] whitespace-nowrap">{item.revisionReason || '-'}</td>
                          <td className="text-center font-mono text-[#5A1A14] whitespace-nowrap">
                            {item.changedAt ? new Date(item.changedAt).toLocaleString('en-GB') : '-'}
                          </td>
                          <td className="text-center text-[#7A5045] font-semibold whitespace-nowrap">{item.changedBy || 'System'}</td>
                        </tr>
                      ))}
                      {filteredHistory.length === 0 && (
                        <tr>
                          <td colSpan={11} className="px-6 py-10 text-center text-[#8C6858] font-bold">
                            कोणतीही व्याजदर बदल नोंद सापडली नाही.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-2.5 bg-[#FDF4EF] border-t border-amber-200/80 flex justify-between items-center text-xs shrink-0">
              <span className="text-[#7A5045] font-medium">
                टीप: जेव्हा जेव्हा कोणत्याही योजनेचा व्याजदर किंवा थकीत दर बदलला जातो, तेव्हा सिस्टीम स्वयंचलितपणे येथे ऑडिट ट्रेल नोंदवते.
              </span>
              <button
                type="button"
                onClick={() => setShowHistoryModal(false)}
                className="px-4 py-1.5 bg-[#FFFBF7] hover:bg-amber-100 text-[#5A1A14] border border-amber-300 rounded-md text-xs font-bold transition-all cursor-pointer"
              >
                बंद करा (Close)
              </button>
            </div>

          </div>
        </div>
      )}

    </div>
  );
}
