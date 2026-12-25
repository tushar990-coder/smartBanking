import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import {
  Layers,
  Save,
  Edit2,
  Trash2,
  RefreshCw,
  CheckCircle,
  XCircle,
  BookOpen,
  RotateCcw,
  Search,
  PlusCircle,
  List,
  Percent,
  Info,
  Calendar,
  Building,
  Award,
  FileSpreadsheet,
  X,
  Plus,
  ShieldCheck,
  Clock,
  AlertCircle
} from 'lucide-react';
import * as XLSX from 'xlsx';
import SearchableSelect from './SearchableSelect';
import { invalidateApiCache, markCustomer360Dirty } from '../utils/apiCache';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';

interface Ledger {
  ledgerID: number;
  ledgerName: string;
  accountGroup?: { groupName: string };
}

export interface FdSchemeInterestSlab {
  slabID?: number;
  fdSchemeID?: number;
  fromDays: number | string;
  toDays: number | string;
  interestRate: number | string;
  seniorCitizenRate: number | string;
  prematureRate?: number | string;
  isActive?: boolean;
}

interface FdScheme {
  fdSchemeID: number;
  branchID?: number | null;
  branch?: { branchID: number; branchName: string } | null;
  schemeCode: string;
  schemeName: string;
  durationMonths: number;
  durationType?: string; // 'Days' | 'Months' | 'Years'
  schemeDurationModel?: string; // 'Fixed' | 'Slab'
  minDurationDays?: number | null;
  maxDurationDays?: number | null;
  interestRate: number;
  seniorCitizenInterestRate: number;
  interestType: string;
  interestPostingMethod: string;
  interestCompoundingFrequency: string;
  interestPayoutFrequency?: string;
  interestCalculationMethod?: string; // 'Monthly' | 'Daily'
  minimumAmount: number;
  maximumAmount: number;
  prematureInterestRate: number;
  effectiveDate: string;
  isActive: boolean;
  fdLiabilityLedgerID?: number | null;
  fdLiabilityLedger?: Ledger | null;
  interestExpenseLedgerID?: number | null;
  interestExpenseLedger?: Ledger | null;
  interestPayableLedgerID?: number | null;
  interestPayableLedger?: Ledger | null;
  prematurePenaltyLedgerID?: number | null;
  prematurePenaltyLedger?: Ledger | null;
  slabs?: FdSchemeInterestSlab[];
  allowOverdueInterest?: boolean;
  overdueInterestRate?: number | null;
  overdueGraceDays?: number;
  overdueRenewalPolicy?: string;
}

interface FdSchemeFormData {
  isGlobal: boolean;
  branchID: number | null;
  schemeCode: string;
  schemeName: string;
  durationMonths: number | string;
  durationType: string; // 'Days' | 'Months' | 'Years'
  schemeDurationModel: string; // 'Fixed' | 'Slab'
  minDurationDays: number | string;
  maxDurationDays: number | string;
  interestRate: number | string;
  seniorCitizenInterestRate: number | string;
  interestType: string;
  interestPostingMethod: string;
  interestCompoundingFrequency: string;
  interestPayoutFrequency: string;
  interestCalculationMethod: string; // 'Monthly' | 'Daily'
  minimumAmount: number | string;
  maximumAmount: number | string;
  prematureInterestRate: number | string;
  effectiveDate: string;
  isActive: boolean;
  fdLiabilityLedgerID: number | string;
  interestExpenseLedgerID: number | string;
  interestPayableLedgerID: number | string;
  prematurePenaltyLedgerID: number | string;
  allowOverdueInterest: boolean;
  overdueInterestRate: number | string;
  overdueGraceDays: number | string;
  overdueRenewalPolicy: string;
}

const FdSchemeMaster: React.FC = () => {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);

  const [schemes, setSchemes] = useState<FdScheme[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editSchemeId, setEditSchemeId] = useState<number | null>(null);
  const [originalPostingMethod, setOriginalPostingMethod] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState('');
  const [showListModal, setShowListModal] = useState(false);

  const formContainerRef = useRef<HTMLFormElement>(null);
  const schemeNameInputRef = useRef<HTMLInputElement>(null);

  const API_URL = '/api';

  const [slabs, setSlabs] = useState<FdSchemeInterestSlab[]>([]);

  const [formData, setFormData] = useState<FdSchemeFormData>({
    isGlobal: true,
    branchID: null,
    schemeCode: '',
    schemeName: '',
    durationMonths: 12,
    durationType: 'Months', // 'Days' | 'Months' | 'Years'
    schemeDurationModel: 'Fixed', // 'Fixed' | 'Slab'
    minDurationDays: 7,
    maxDurationDays: 3650,
    interestRate: 8.0,
    seniorCitizenInterestRate: 8.5,
    interestType: 'Simple',
    interestPostingMethod: 'On Principal',
    interestCompoundingFrequency: 'N/A',
    interestPayoutFrequency: 'At Maturity',
    interestCalculationMethod: 'Monthly',
    minimumAmount: 1000,
    maximumAmount: 1000000,
    prematureInterestRate: 6.0,
    effectiveDate: new Date().toISOString().split('T')[0],
    isActive: true,
    fdLiabilityLedgerID: 0,
    interestExpenseLedgerID: 0,
    interestPayableLedgerID: 0,
    prematurePenaltyLedgerID: 0,
    allowOverdueInterest: false,
    overdueInterestRate: 3.0,
    overdueGraceDays: 0,
    overdueRenewalPolicy: 'ClosureDate',
  });

  const STANDARD_SLABS: FdSchemeInterestSlab[] = [
    { fromDays: 7, toDays: 45, interestRate: 4.5, seniorCitizenRate: 5.0, prematureRate: 3.5, isActive: true },
    { fromDays: 46, toDays: 90, interestRate: 5.25, seniorCitizenRate: 5.75, prematureRate: 4.25, isActive: true },
    { fromDays: 91, toDays: 180, interestRate: 6.0, seniorCitizenRate: 6.5, prematureRate: 5.0, isActive: true },
    { fromDays: 181, toDays: 365, interestRate: 7.0, seniorCitizenRate: 7.5, prematureRate: 6.0, isActive: true },
    { fromDays: 366, toDays: 730, interestRate: 7.75, seniorCitizenRate: 8.25, prematureRate: 6.75, isActive: true },
    { fromDays: 731, toDays: 1095, interestRate: 7.25, seniorCitizenRate: 7.75, prematureRate: 6.25, isActive: true },
  ];

  const getSlabValidationIssues = (slabsList: FdSchemeInterestSlab[]): { hasError: boolean; messages: string[]; minDays: number; maxDays: number } => {
    if (!slabsList || slabsList.length === 0) return { hasError: false, messages: [], minDays: 0, maxDays: 0 };
    
    const messages: string[] = [];
    const sorted = [...slabsList].sort((a, b) => (Number(a.fromDays) || 0) - (Number(b.fromDays) || 0));
    
    for (let i = 0; i < sorted.length; i++) {
      const s = sorted[i];
      const from = Number(s.fromDays) || 0;
      const to = Number(s.toDays) || 0;
      const rate = Number(s.interestRate) || 0;
      const senior = Number(s.seniorCitizenRate) || 0;
      const premature = Number(s.prematureRate) || 0;
      
      if (from <= 0 || to <= 0) {
        messages.push(`स्लॅब #${i + 1}: दिवस ० पेक्षा जास्त असणे आवश्यक आहे (From: ${from}, To: ${to}).`);
      } else if (from > to) {
        messages.push(`स्लॅब #${i + 1}: सुरुवातीचे दिवस (${from}) शेवटच्या दिवसांपेक्षा (${to}) लहान किंवा बरोबर असणे आवश्यक आहे.`);
      }
      
      if (rate <= 0 || rate > 30) {
        messages.push(`स्लॅब #${i + 1}: सामान्य व्याजदर ०% पेक्षा जास्त आणि ३०% पेक्षा कमी असावा (दिला: ${rate}%).`);
      }
      if (senior < rate) {
        messages.push(`स्लॅब #${i + 1}: ज्येष्ठ नागरिक व्याजदर (${senior}%) नियमित दरापेक्षा (${rate}%) कमी असू शकत नाही.`);
      }
      if (premature > rate) {
        messages.push(`स्लॅब #${i + 1}: मुदतपूर्व कपात दर (${premature}%) नियमित दरापेक्षा (${rate}%) जास्त असू शकत नाही.`);
      }
      
      if (i > 0) {
        const prev = sorted[i - 1];
        const prevTo = Number(prev.toDays) || 0;
        if (from <= prevTo) {
          messages.push(`स्लॅब #${i} (दिवस ${prev.fromDays}-${prev.toDays}) आणि स्लॅब #${i + 1} (दिवस ${from}-${to}) मध्ये दिवस ओव्हरलॅप (Overlap) आहेत!`);
        } else if (from !== prevTo + 1) {
          messages.push(`स्लॅब #${i} आणि #${i + 1} मध्ये दिवसांची खंडितता (Gap) आहे! दिवस ${prevTo + 1} ते ${from - 1} सुटलेले आहेत.`);
        }
      }
    }
    
    const minDays = sorted.length > 0 ? Number(sorted[0].fromDays) || 0 : 0;
    const maxDays = sorted.length > 0 ? Number(sorted[sorted.length - 1].toDays) || 0 : 0;

    return { hasError: messages.length > 0, messages, minDays, maxDays };
  };

  const handleAddSlab = () => {
    let nextFrom = 1;
    if (slabs.length > 0) {
      const maxTo = Math.max(...slabs.map(s => Number(s.toDays) || 0));
      nextFrom = maxTo > 0 ? maxTo + 1 : 1;
    }
    setSlabs([
      ...slabs,
      {
        fromDays: nextFrom,
        toDays: nextFrom + 89,
        interestRate: 7.0,
        seniorCitizenRate: 7.5,
        prematureRate: 5.5,
        isActive: true,
      }
    ]);
  };

  const handleRemoveSlab = (index: number) => {
    setSlabs(slabs.filter((_, idx) => idx !== index));
  };

  const handleSlabChange = (index: number, field: keyof FdSchemeInterestSlab, value: any) => {
    const updated = [...slabs];
    updated[index] = {
      ...updated[index],
      [field]: value
    };
    setSlabs(updated);
  };

  const handleLoadStandardSlabs = () => {
    setSlabs(STANDARD_SLABS.map(s => ({ ...s })));
  };

  useEffect(() => {
    fetchSchemes();
    fetchBranches();
    fetchLedgers();
  }, [globalBranchId, user?.branchID]);

  const fetchBranches = async () => {
    try {
      const response = await axios.get(`${API_URL}/Branches`);
      setBranches(response.data || []);
    } catch (err) {
      console.error('Error fetching branches', err);
    }
  };

  const fetchLedgers = async () => {
    try {
      const response = await axios.get(`${API_URL}/Ledgers`);
      setLedgers(response.data || []);
    } catch (err) {
      console.error('Error fetching ledgers', err);
    }
  };

  const generateSchemeCode = (schemeList: FdScheme[]): string => {
    let maxNum = 0;
    schemeList.forEach((s) => {
      if (s.schemeCode) {
        const match = s.schemeCode.trim().match(/FD-?(\d+)/i) || s.schemeCode.trim().match(/FDS-?(\d+)/i) || s.schemeCode.trim().match(/(\d+)/);
        if (match) {
          const num = parseInt(match[1], 10);
          if (!isNaN(num) && num > maxNum) maxNum = num;
        }
      } else if (s.fdSchemeID) {
        if (s.fdSchemeID > maxNum) maxNum = s.fdSchemeID;
      }
    });
    const nextNum = maxNum + 1;
    return `FD${nextNum.toString().padStart(3, '0')}`;
  };

  const fetchSchemes = async () => {
    setLoading(true);
    setError('');
    try {
      const targetBranchId = !isHOUser
        ? (lockedBranchId || user?.branchID || 1)
        : (typeof effectiveBranch === 'number' && effectiveBranch > 0 ? effectiveBranch : null);
      const url = targetBranchId
        ? `${API_URL}/FdSchemes?branchId=${targetBranchId}`
        : `${API_URL}/FdSchemes?includeAll=true`;
      const response = await axios.get(url);
      const raw = response.data;
      const data = Array.isArray(raw) ? raw : (Array.isArray(raw?.value) ? raw.value : []);
      setSchemes(data);

      if (!isEditMode) {
        try {
          const nextRes = await axios.get(`${API_URL}/FdSchemes/NextCode`);
          if (nextRes.data?.nextCode) {
            setFormData((prev) => ({ ...prev, schemeCode: nextRes.data.nextCode }));
            return;
          }
        } catch {
          // fallback to local code generator
        }
        const autoCode = generateSchemeCode(data);
        setFormData((prev) => ({
          ...prev,
          schemeCode: autoCode
        }));
      }
    } catch (err) {
      console.error('Error fetching schemes', err);
      setError('मुदत ठेव योजना लोड करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement> | { target: { name?: string; value: any } }) => {
    const target = e.target as any;
    const name = target?.name;
    if (!name) return;
    let val: any = target?.value;
    if (target?.type === 'checkbox') {
      val = (target as HTMLInputElement).checked;
    }
    setFormData((prev) => {
      const updated: any = {
        ...prev,
        [name]: val
      };
      if (name === 'durationType' && val === 'Days') {
        updated.interestCalculationMethod = 'Daily';
      } else if (name === 'schemeDurationModel' && val === 'Slab') {
        updated.interestCalculationMethod = 'Daily';
      }
      if (name === 'interestType') {
        if (val === 'MIS') {
          updated.interestPayoutFrequency = 'Monthly';
          updated.interestCompoundingFrequency = 'N/A';
          updated.interestPostingMethod = 'Monthly Payout';
        } else if (val === 'Cumulative') {
          updated.interestPayoutFrequency = 'At Maturity';
          if (updated.interestCompoundingFrequency === 'N/A') {
            updated.interestCompoundingFrequency = 'Quarterly';
          }
          updated.interestPostingMethod = 'On Interest';
        } else if (val === 'Simple') {
          updated.interestCompoundingFrequency = 'N/A';
          updated.interestPostingMethod = 'On Principal';
        }
      }
      return updated;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const code = (formData.schemeCode || '').trim();
    if (!code) {
      setError('कृपया योजना कोड (Scheme Code) टाका.');
      return;
    }

    // Check duplicate SchemeCode across existing schemes
    const duplicate = (Array.isArray(schemes) ? schemes : []).find(
      (s) => (s.schemeCode || '').trim().toLowerCase() === code.toLowerCase() &&
             (!isEditMode || s.fdSchemeID !== editSchemeId)
    );
    if (duplicate) {
      setError(`योजना कोड (Scheme Code) '${code}' आधीच अस्तित्वात आहे. कृपया वेगळा योजना कोड वापरा.`);
      return;
    }

    if (!formData.schemeName.trim()) {
      setError('कृपया मुदत ठेव योजनेचे नाव टाका.');
      return;
    }

    if (!formData.isGlobal && (!formData.branchID || Number(formData.branchID) <= 0)) {
      setError('विशिष्ट शाखेसाठी योजना तयार करताना शाखा निवडणे अनिवार्य आहे.');
      return;
    }

    if (!formData.fdLiabilityLedgerID || Number(formData.fdLiabilityLedgerID) === 0) {
      setError('कृपया मुदत ठेव देयता लेजर खाते (FD Liability Ledger) निवडा.');
      return;
    }

    if (!formData.interestPayableLedgerID || Number(formData.interestPayableLedgerID) === 0) {
      setError('कृपया मुदत ठेव देणे व्याज खाते (FD Interest Payable Ledger) निवडा.');
      return;
    }

    if (!formData.interestExpenseLedgerID || Number(formData.interestExpenseLedgerID) === 0) {
      setError('कृपया मुदत ठेव व्याज खर्च खाते (FD Interest Expense Ledger) निवडा.');
      return;
    }

    const penaltyLedgerNum = Number(formData.prematurePenaltyLedgerID) || 0;
    if (
      penaltyLedgerNum > 0 &&
      (penaltyLedgerNum === Number(formData.fdLiabilityLedgerID) ||
        penaltyLedgerNum === Number(formData.interestPayableLedgerID))
    ) {
      setError('मुदतपूर्व दंड / रिव्हर्सल खाते हे मुदत ठेव देयता किंवा देणे व्याज खाते असू शकत नाही. कृपया हे रिकामा ठेवा (आपोआप मुदत ठेवीवरील व्याज खाते वापरले जाईल) किंवा स्वतंत्र दंड उत्पन्न खाते निवडा.');
      return;
    }

    // Validate Slabs if Slab model
    let sortedSlabs = slabs;
    if (formData.schemeDurationModel === 'Slab') {
      if (slabs.length === 0) {
        setError('कालावधी स्लॅब पद्धतीसाठी किमान १ स्लॅब जोडणे आवश्यक आहे (+ Add Slab).');
        return;
      }
      sortedSlabs = [...slabs].sort((a, b) => (Number(a.fromDays) || 0) - (Number(b.fromDays) || 0));
      const issue = getSlabValidationIssues(sortedSlabs);
      if (issue.hasError) {
        setError(issue.messages[0]);
        return;
      }
      setSlabs(sortedSlabs);
    }

    const payload = {
      branchID: formData.isGlobal ? null : (Number(formData.branchID) || null),
      schemeCode: code,
      schemeName: formData.schemeName.trim(),
      durationMonths: parseInt(formData.durationMonths.toString(), 10) || 12,
      durationType: formData.durationType || 'Months',
      schemeDurationModel: formData.schemeDurationModel || 'Fixed',
      minDurationDays: formData.schemeDurationModel === 'Slab' && sortedSlabs.length > 0 ? Number(sortedSlabs[0].fromDays) : null,
      maxDurationDays: formData.schemeDurationModel === 'Slab' && sortedSlabs.length > 0 ? Number(sortedSlabs[sortedSlabs.length - 1].toDays) : null,
      interestRate: parseFloat(formData.interestRate.toString()) || 0,
      seniorCitizenInterestRate: parseFloat(formData.seniorCitizenInterestRate.toString()) || 0,
      interestType: formData.interestType,
      interestPostingMethod: formData.interestPostingMethod,
      interestCompoundingFrequency: formData.interestCompoundingFrequency,
      interestPayoutFrequency: formData.interestPayoutFrequency || 'At Maturity',
      interestCalculationMethod: formData.interestCalculationMethod || 'Monthly',
      minimumAmount: parseFloat(formData.minimumAmount.toString()) || 0,
      maximumAmount: parseFloat(formData.maximumAmount.toString()) || 0,
      prematureInterestRate: parseFloat(formData.prematureInterestRate.toString()) || 0,
      effectiveDate: formData.effectiveDate || new Date().toISOString().split('T')[0],
      isActive: formData.isActive,
      fdLiabilityLedgerID: Number(formData.fdLiabilityLedgerID) || null,
      interestExpenseLedgerID: Number(formData.interestExpenseLedgerID) || null,
      interestPayableLedgerID: Number(formData.interestPayableLedgerID) || null,
      prematurePenaltyLedgerID: Number(formData.prematurePenaltyLedgerID) || null,
      allowOverdueInterest: formData.allowOverdueInterest,
      overdueInterestRate: formData.allowOverdueInterest ? (parseFloat(formData.overdueInterestRate.toString()) || 0) : null,
      overdueGraceDays: parseInt(formData.overdueGraceDays.toString(), 10) || 0,
      overdueRenewalPolicy: formData.overdueRenewalPolicy || 'ClosureDate',
      slabs: formData.schemeDurationModel === 'Slab' ? sortedSlabs.map(s => ({
        slabID: s.slabID || 0,
        fromDays: Number(s.fromDays) || 0,
        toDays: Number(s.toDays) || 0,
        interestRate: Number(s.interestRate) || 0,
        seniorCitizenRate: Number(s.seniorCitizenRate) || 0,
        prematureRate: Number(s.prematureRate) || 0,
        isActive: s.isActive ?? true
      })) : []
    };

    setSaving(true);
    try {
      if (isEditMode && editSchemeId) {
        await axios.put(`${API_URL}/FdSchemes/${editSchemeId}`, {
          ...payload,
          fdSchemeID: editSchemeId
        });
        setSaveSuccessModal({
          title: 'मुदत ठेव योजना अद्ययावत!',
          subtitle: 'मुदत ठेव योजना यशस्वीरीत्या अद्ययावत (Updated) झाली!',
        });
      } else {
        await axios.post(`${API_URL}/FdSchemes`, payload);
        setSaveSuccessModal({
          title: 'नवीन मुदत ठेव योजना सेव्ह!',
          subtitle: 'नवीन मुदत ठेव योजना यशस्वीरीत्या सेव्ह (Saved) झाली!',
        });
      }

      invalidateApiCache('/api/FdSchemes');
      invalidateApiCache('/api/FdAccounts');
      invalidateApiCache('/api/Ledgers');
      invalidateApiCache('/api/Reports');
      invalidateApiCache('/api/OpeningBalanceReports');
      invalidateApiCache('/api/BranchLedgerOpeningBalances');
      invalidateApiCache('/api/CustomerOpeningBalances');
      markCustomer360Dirty();
      await fetchSchemes();
      resetForm();
    } catch (err: any) {
      console.error('Error saving scheme', err);
      const serverMsg = typeof err.response?.data === 'string'
        ? err.response.data
        : (err.response?.data?.message || err.response?.data?.title || 'मुदत ठेव योजना जतन करताना त्रुटी आली.');
      setError(serverMsg);
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (scheme: FdScheme) => {
    setIsEditMode(true);
    setEditSchemeId(scheme.fdSchemeID);
    setOriginalPostingMethod(scheme.interestPostingMethod || 'On Principal');
    setFormData({
      isGlobal: !scheme.branchID,
      branchID: scheme.branchID || null,
      schemeCode: scheme.schemeCode || '',
      schemeName: scheme.schemeName || '',
      durationMonths: scheme.durationMonths || 12,
      durationType: scheme.durationType || 'Months',
      schemeDurationModel: scheme.schemeDurationModel || 'Fixed',
      minDurationDays: scheme.minDurationDays || 7,
      maxDurationDays: scheme.maxDurationDays || 3650,
      interestRate: scheme.interestRate || 0,
      seniorCitizenInterestRate: scheme.seniorCitizenInterestRate || 0,
      interestType: scheme.interestType || 'Simple',
      interestPostingMethod: scheme.interestPostingMethod || 'On Principal',
      interestCompoundingFrequency: scheme.interestCompoundingFrequency || 'N/A',
      interestPayoutFrequency: scheme.interestPayoutFrequency || (scheme.interestType === 'MIS' ? 'Monthly' : 'At Maturity'),
      interestCalculationMethod: scheme.interestCalculationMethod || ((scheme.durationType === 'Days' || scheme.schemeDurationModel === 'Slab') ? 'Daily' : 'Monthly'),
      minimumAmount: scheme.minimumAmount || 1000,
      maximumAmount: scheme.maximumAmount || 1000000,
      prematureInterestRate: scheme.prematureInterestRate || 0,
      effectiveDate: scheme.effectiveDate ? scheme.effectiveDate.split('T')[0] : new Date().toISOString().split('T')[0],
      isActive: scheme.isActive ?? true,
      fdLiabilityLedgerID: scheme.fdLiabilityLedgerID || 0,
      interestExpenseLedgerID: scheme.interestExpenseLedgerID || 0,
      interestPayableLedgerID: scheme.interestPayableLedgerID || 0,
      prematurePenaltyLedgerID: scheme.prematurePenaltyLedgerID || 0,
      allowOverdueInterest: scheme.allowOverdueInterest ?? false,
      overdueInterestRate: scheme.overdueInterestRate ?? 3.0,
      overdueGraceDays: scheme.overdueGraceDays ?? 0,
      overdueRenewalPolicy: scheme.overdueRenewalPolicy || 'ClosureDate',
    });
    setSlabs(scheme.slabs ? scheme.slabs.map(s => ({ ...s })) : []);
    setError('');
    setShowListModal(false);

    if (formContainerRef.current) {
      formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    setTimeout(() => {
      schemeNameInputRef.current?.focus();
      schemeNameInputRef.current?.select();
    }, 120);
  };

  const handleDelete = async (id: number) => {
    if (!window.confirm('तुम्हाला खरोखर ही मुदत ठेव योजना काढून टाकायची आहे का?')) return;
    try {
      await axios.delete(`${API_URL}/FdSchemes/${id}`);
      setSaveSuccessModal({
        title: 'मुदत ठेव योजना काढली!',
        subtitle: 'मुदत ठेव योजना यशस्वीरीत्या काढून टाकली!',
      });
      fetchSchemes();
      if (editSchemeId === id) resetForm();
    } catch (err: any) {
      console.error('Error deleting scheme', err);
      setError(typeof err.response?.data === 'string' ? err.response.data : 'योजना काढून टाकताना त्रुटी आली.');
    }
  };

  const resetForm = () => {
    setIsEditMode(false);
    setEditSchemeId(null);
    setOriginalPostingMethod('');
    const autoCode = generateSchemeCode(schemes);
    setFormData({
      isGlobal: true,
      branchID: null,
      schemeCode: autoCode,
      schemeName: '',
      durationMonths: 12,
      durationType: 'Months',
      schemeDurationModel: 'Fixed',
      minDurationDays: 7,
      maxDurationDays: 3650,
      interestRate: 8.0,
      seniorCitizenInterestRate: 8.5,
      interestType: 'Simple',
      interestPostingMethod: 'On Principal',
      interestCompoundingFrequency: 'N/A',
      interestPayoutFrequency: 'At Maturity',
      interestCalculationMethod: 'Monthly',
      minimumAmount: 1000,
      maximumAmount: 1000000,
      prematureInterestRate: 6.0,
      effectiveDate: new Date().toISOString().split('T')[0],
      isActive: true,
      fdLiabilityLedgerID: 0,
      interestExpenseLedgerID: 0,
      interestPayableLedgerID: 0,
      prematurePenaltyLedgerID: 0,
      allowOverdueInterest: false,
      overdueInterestRate: 3.0,
      overdueGraceDays: 0,
      overdueRenewalPolicy: 'ClosureDate',
    });
    setSlabs([]);
    setError('');
  };

  const handleExportExcel = () => {
    if (filteredSchemes.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
    const rows = filteredSchemes.map((s, i) => ({
      'अ.क्र.': i + 1,
      'योजना कोड': s.schemeCode,
      'योजनेचे नाव': s.schemeName,
      'कालावधी मॉडेल': s.schemeDurationModel === 'Slab' ? 'स्लॅबनिहाय (Slab Matrix)' : 'निश्चित (Fixed)',
      'कालावधी': s.schemeDurationModel === 'Slab' 
        ? `${s.slabs?.length || 0} स्लॅब्स (${s.minDurationDays || 7} ते ${s.maxDurationDays || 3650} दिवस)` 
        : `${s.durationMonths} ${s.durationType === 'Days' ? 'दिवस' : s.durationType === 'Years' ? 'वर्षे' : 'महिने'}`,
      'व्याजदर (%)': s.schemeDurationModel === 'Slab' ? 'स्लॅबनिहाय' : `${s.interestRate}%`,
      'ज्येष्ठ नागरिक दर (%)': s.schemeDurationModel === 'Slab' ? 'स्लॅबनिहाय' : `${s.seniorCitizenInterestRate}%`,
      'व्याज प्रकार': s.interestType,
      'व्याज परतावा वारंवारता': s.interestPayoutFrequency || 'मुदतीअखेर',
      'किमान रक्कम (₹)': s.minimumAmount,
      'कमाल रक्कम (₹)': s.maximumAmount,
      'ओव्हरड्यू व्याज नियम': s.allowOverdueInterest ? `चालू (${s.overdueInterestRate || 0}%)` : 'बंद',
      'मुदत ठेव देयता खाते': s.fdLiabilityLedger?.ledgerName || 'डिफॉल्ट',
      'स्थिती': s.isActive ? 'सक्रिय' : 'बंद'
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'FDSchemes');
    XLSX.writeFile(wb, `FD_Schemes_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const ledgerOptions = [
    { value: 0, label: '-- कृपया लेजर खाते निवडा (अनिवार्य) --' },
    ...ledgers.map((l) => ({
      value: l.ledgerID,
      label: `${l.ledgerID} - ${l.ledgerName}${l.accountGroup ? ` (${l.accountGroup.groupName})` : ''}`
    }))
  ];

  const schemeList = Array.isArray(schemes) ? schemes : [];
  const filteredSchemes = schemeList.filter((s) =>
    (s.schemeCode || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (s.schemeName || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (s.fdLiabilityLedger?.ledgerName || '').toLowerCase().includes(searchTerm.toLowerCase())
  );

  // KPI Calculations
  const activeCount = schemeList.filter(s => s.isActive).length;
  const avgInterestRate = schemeList.length > 0 
    ? (schemeList.reduce((acc, s) => acc + (s.interestRate || 0), 0) / schemeList.length).toFixed(2)
    : '0.00';
  const mappedLedgersCount = schemeList.filter(s => s.fdLiabilityLedgerID && s.fdLiabilityLedgerID > 0).length;

  const labelClass = 'block text-[11px] font-bold text-gray-700 mb-0.5';
  const inputClass = 'w-full text-[11px] border border-gray-300 rounded-sm px-2 py-1 focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none bg-white text-gray-900 font-medium transition duration-150 h-[28px]';

  return (
    <div className="cbs-page-canvas p-2 sm:p-3 max-w-6xl mx-auto min-h-screen flex flex-col text-[11px] font-sans">
      
      {/* Top Sleek CBS Header Banner */}
      <div className="cbs-top-banner px-3.5 py-2.5 mb-3 flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#FDF4EF] border border-amber-300/80 flex items-center justify-center text-[#7C2418] shadow-2xs">
            <Layers size={18} className="stroke-[2.5]" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-[#4A1410] tracking-tight flex items-center gap-2">
              <span>मुदत ठेव योजना मास्टर</span>
              <span className="text-[10px] font-semibold text-[#9A3412] font-mono hidden sm:inline">(FD Scheme Master)</span>
              {isEditMode && (
                <span className="bg-amber-100 text-amber-900 text-[10px] font-black px-2 py-0.5 rounded-full border border-amber-300 animate-pulse">
                  ✏️ संपादन चालू (#{formData.schemeCode})
                </span>
              )}
            </h1>
            <p className="text-[11px] text-[#7A5045] font-medium">
              मुदत ठेवीचे व्याजदर, कालावधी नियम आणि कोर बँकिंग खातावणी लेजर (GL Mappings) व्यवस्थापन
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2">
          {isEditMode && (
            <button
              type="button"
              onClick={resetForm}
              className="px-2.5 py-1 bg-amber-100 hover:bg-amber-200 text-[#4A1410] border border-amber-300 rounded-md text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
              title="संपादन रद्द करा"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>संपादन रद्द करा</span>
            </button>
          )}

          <button
            type="button"
            onClick={resetForm}
            className="px-2.5 py-1 bg-[#FFFBF7] hover:bg-[#FDF4EF] text-[#5A1A14] border border-amber-300/80 rounded-md text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="नवीन फॉर्म रिकामा करा"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>नवीन योजना</span>
          </button>

          {/* VIEW LIST BUTTON -> Opens Pop-up List Modal */}
          <button
            type="button"
            onClick={() => {
              fetchSchemes();
              setShowListModal(true);
            }}
            className="cbs-btn-primary px-3.5 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
            title="सर्व मुदत ठेव योजना यादी पॉप-अप मध्ये पहा"
          >
            <List className="w-4 h-4" />
            <span>📋 नोंदवलेली योजना यादी पहा ({schemes.length})</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-primary/10 text-primary border border-primary/20 rounded">
            <Layers className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">एकूण मुदत ठेव योजना</div>
            <div className="text-sm font-black text-gray-900">{schemes.length}</div>
          </div>
        </div>

        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
            <CheckCircle className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">सक्रिय योजना (Active)</div>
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
          <div className="p-2 bg-amber-50 text-amber-700 border border-amber-200 rounded">
            <BookOpen className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">मॅप्ड खातावणी खाती</div>
            <div className="text-sm font-black text-amber-800">{mappedLedgersCount}</div>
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

      {/* MAIN SINGLE UNIFIED FORM */}
      <form 
        ref={formContainerRef}
        onSubmit={handleSubmit} 
        className={`bg-white p-3.5 sm:p-4 rounded-sm shadow-xs border space-y-3 transition-all duration-300 ${
          isEditMode ? 'border-primary ring-2 ring-primary/20 bg-amber-50/20' : 'border-gray-200'
        }`}
      >
        {/* Section 1: Basic Information & Interest Rates */}
        <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
          <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1.5">
            <Info className="w-4 h-4 text-primary" />
            <h2 className="text-xs font-bold text-primary">१. मूलभूत माहिती व व्याजदर (Basic Details & Interest Rates)</h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <div>
              <label className={labelClass}>लागू व्याप्ती (Applicability Scope) <span className="text-red-500">*</span></label>
              <div className="flex items-center gap-1.5">
                <select
                  value={formData.isGlobal ? 'GLOBAL' : 'BRANCH'}
                  onChange={(e) => {
                    const isGlob = e.target.value === 'GLOBAL';
                    setFormData(prev => ({
                      ...prev,
                      isGlobal: isGlob,
                      branchID: isGlob ? null : (prev.branchID || (branches[0]?.branchID || 1))
                    }));
                  }}
                  className={`${inputClass} font-semibold ${formData.isGlobal ? 'bg-emerald-50 text-emerald-900 border-emerald-300' : 'bg-purple-50 text-purple-900 border-purple-300'}`}
                >
                  <option value="GLOBAL">🌐 सर्व शाखांसाठी (Global - All)</option>
                  <option value="BRANCH">🏢 विशिष्ट शाखेसाठी (Branch Specific)</option>
                </select>

                {!formData.isGlobal && (
                  <select
                    value={formData.branchID || ''}
                    onChange={(e) => setFormData(prev => ({ ...prev, branchID: parseInt(e.target.value) || null }))}
                    className={`${inputClass} font-semibold bg-white border-purple-300 text-purple-900 min-w-[120px]`}
                    required={!formData.isGlobal}
                  >
                    <option value="">-- शाखा निवडा --</option>
                    {branches.map(b => (
                      <option key={b.branchID} value={b.branchID}>
                        {b.branchName}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-0.5">
                <label className={labelClass}>
                  योजना कोड (Scheme Code) <span className="text-red-500">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const autoCode = generateSchemeCode(schemes);
                    setFormData((prev) => ({ ...prev, schemeCode: autoCode }));
                  }}
                  className="text-[9px] font-bold text-primary bg-primary/10 hover:bg-primary/20 px-1 py-0.5 rounded border border-primary/20 cursor-pointer flex items-center gap-1 transition"
                  title="नवीन ऑटो कोड जनरेट करा"
                >
                  <RefreshCw className="w-2.5 h-2.5" />
                  <span>ऑटो कोड (Auto)</span>
                </button>
              </div>
              <input
                type="text"
                name="schemeCode"
                value={formData.schemeCode}
                onChange={(e) => setFormData((prev) => ({ ...prev, schemeCode: e.target.value.toUpperCase() }))}
                className={`${inputClass} font-bold text-primary font-mono uppercase`}
                required
                maxLength={20}
                placeholder="उदा. FD001"
              />
            </div>

            <div>
              <label className={labelClass}>
                योजनेचे नाव (FD Scheme Name) <span className="text-red-500">*</span>
              </label>
              <input
                ref={schemeNameInputRef}
                type="text"
                name="schemeName"
                value={formData.schemeName}
                onChange={handleChange}
                className={`${inputClass} ${isEditMode ? 'border-primary bg-amber-50/40 font-semibold' : ''}`}
                required
                placeholder="उदा. १ वर्ष मुदत ठेव योजना"
              />
            </div>
          </div>

          {/* Tenor Model Selector: Fixed vs Slab */}
          <div className="pt-2 border-t border-gray-200">
            <label className="block text-[11px] font-bold text-gray-800 mb-1">
              कालावधी व व्याजदर पद्धत (Tenor & Interest Structure) <span className="text-red-500">*</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-2 bg-slate-50 border border-slate-200 rounded-sm">
              <label className={`flex items-start gap-2 p-2 rounded border cursor-pointer transition-all ${
                formData.schemeDurationModel === 'Fixed' ? 'bg-primary/10 border-primary shadow-2xs' : 'bg-white border-gray-200 hover:bg-slate-100'
              }`}>
                <input
                  type="radio"
                  name="schemeDurationModel"
                  value="Fixed"
                  checked={formData.schemeDurationModel === 'Fixed'}
                  onChange={handleChange}
                  className="mt-0.5 text-primary focus:ring-primary"
                />
                <div>
                  <span className="font-bold text-xs text-gray-900 block">१. निश्चित कालावधी (Fixed Duration)</span>
                  <span className="text-[10px] text-gray-500">उदा. फिक्स १२ महिने, ३३३ दिवस किंवा ५ वर्षे करबचत ठेव.</span>
                </div>
              </label>

              <label className={`flex items-start gap-2 p-2 rounded border cursor-pointer transition-all ${
                formData.schemeDurationModel === 'Slab' ? 'bg-primary/10 border-primary shadow-2xs' : 'bg-white border-gray-200 hover:bg-slate-100'
              }`}>
                <input
                  type="radio"
                  name="schemeDurationModel"
                  value="Slab"
                  checked={formData.schemeDurationModel === 'Slab'}
                  onChange={handleChange}
                  className="mt-0.5 text-primary focus:ring-primary"
                />
                <div>
                  <span className="font-bold text-xs text-gray-900 block">२. कालावधी स्लॅब पद्धत (Tenor Rate Slabs)</span>
                  <span className="text-[10px] text-gray-500">उदा. १५-४५ दिवस (५%), ९१-१८० दिवस (६.५%), १८१-३६५ दिवस (७.५%).</span>
                </div>
              </label>
            </div>
          </div>

          {/* Conditional View: Fixed Duration Scheme Form */}
          {formData.schemeDurationModel === 'Fixed' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-2.5 pt-1.5 border-t border-gray-200 animate-in fade-in duration-150">
              <div>
                <label className={labelClass}>कालावधी एकक (Unit) <span className="text-red-500">*</span></label>
                <select
                  name="durationType"
                  value={formData.durationType}
                  onChange={handleChange}
                  className={`${inputClass} font-bold text-primary`}
                >
                  <option value="Months">महिने (Months)</option>
                  <option value="Days">दिवस (Days)</option>
                  <option value="Years">वर्षे (Years)</option>
                </select>
              </div>

              <div>
                <label className={labelClass}>
                  कालावधी ({formData.durationType === 'Days' ? 'दिवस' : formData.durationType === 'Years' ? 'वर्षे' : 'महिने'}) <span className="text-red-500">*</span>
                </label>
                <input
                  type="number"
                  name="durationMonths"
                  value={formData.durationMonths}
                  onChange={handleChange}
                  onFocus={(e) => e.target.select()}
                  className={`${inputClass} font-bold text-gray-900 font-mono`}
                  required
                />
              </div>

              <div>
                <label className={labelClass}>नियमित व्याजदर (% p.a.) <span className="text-red-500">*</span></label>
                <input
                  type="number"
                  step="0.01"
                  name="interestRate"
                  value={formData.interestRate}
                  onChange={handleChange}
                  onFocus={(e) => e.target.select()}
                  className={`${inputClass} text-emerald-700 font-bold font-mono`}
                  required
                />
              </div>

              <div>
                <label className={labelClass}>ज्येष्ठ नागरिक दर (% p.a.)</label>
                <input
                  type="number"
                  step="0.01"
                  name="seniorCitizenInterestRate"
                  value={formData.seniorCitizenInterestRate}
                  onChange={handleChange}
                  onFocus={(e) => e.target.select()}
                  className={`${inputClass} text-amber-700 font-bold font-mono`}
                  required
                />
              </div>

              <div>
                <label className={labelClass}>मुदतीपूर्व बंद कपात दर (%)</label>
                <input
                  type="number"
                  step="0.01"
                  name="prematureInterestRate"
                  value={formData.prematureInterestRate}
                  onChange={handleChange}
                  onFocus={(e) => e.target.select()}
                  className={`${inputClass} text-rose-700 font-bold font-mono`}
                  required
                />
              </div>
            </div>
          )}

          {/* Conditional View: Tenor Slabs Grid Table */}
          {formData.schemeDurationModel === 'Slab' && (
            <div className="pt-2 border-t border-gray-200 space-y-2 animate-in fade-in duration-150">
              <div className="flex flex-wrap items-center justify-between gap-2 p-2 bg-amber-50/70 border border-amber-200 rounded-sm">
                <div className="text-[11px] text-[#5A1A14] font-medium">
                  📊 <span className="font-bold">मुदत स्लॅबनिहाय व्याजदर रचना (Tenor Slab Matrix):</span> ठेवीचा कालावधी ज्या स्लॅबमध्ये बसेल, तो व्याजदर खाते उघडताना आपोआप लागू होईल.
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleLoadStandardSlabs}
                    className="px-2.5 py-1 bg-white hover:bg-slate-50 text-[#9A3412] border border-amber-300 rounded text-[10px] font-bold shadow-2xs flex items-center gap-1 transition-colors cursor-pointer"
                    title="सहकारी बँकांचे मानक स्लॅब्स (7 ते 1095 दिवस) आपोआप लोड करा"
                  >
                    ⚡ मानक स्लॅब्स लोड करा
                  </button>
                  <button
                    type="button"
                    onClick={handleAddSlab}
                    className="px-2.5 py-1 bg-primary hover:opacity-90 text-white rounded text-[10px] font-bold shadow-2xs flex items-center gap-1 transition-all cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>+ नवीन स्लॅब जोडा</span>
                  </button>
                </div>
              </div>

              {slabs.length === 0 ? (
                <div className="p-4 bg-slate-50 border border-dashed border-gray-300 rounded text-center text-gray-500">
                  <p className="font-bold text-xs">सध्या कोणताही स्लॅब जोडलेला नाही.</p>
                  <p className="text-[11px] mt-0.5">कृपया <strong>'+ नवीन स्लॅब जोडा'</strong> किंवा <strong>'⚡ मानक स्लॅब्स लोड करा'</strong> बटणावर क्लिक करा.</p>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto border border-gray-200 rounded-sm">
                  <table className="w-full text-left text-[11px] border-collapse leading-tight">
                    <thead className="bg-[#5A1A14] text-amber-50 font-bold border-b border-amber-400/30">
                      <tr>
                        <th className="px-2 py-1.5 text-center w-10 border-r border-amber-400/25 whitespace-nowrap">#</th>
                        <th className="px-2 py-1.5 text-center border-r border-amber-400/25 w-28 whitespace-nowrap">किमान दिवस (From) *</th>
                        <th className="px-2 py-1.5 text-center border-r border-amber-400/25 w-28 whitespace-nowrap">कमाल दिवस (To) *</th>
                        <th className="px-2 py-1.5 text-center border-r border-amber-400/25 w-32 whitespace-nowrap">सामान्य दर (% p.a.) *</th>
                        <th className="px-2 py-1.5 text-center border-r border-amber-400/25 w-36 whitespace-nowrap">ज्येष्ठ नागरिक दर (%) *</th>
                        <th className="px-2 py-1.5 text-center border-r border-amber-400/25 w-32 whitespace-nowrap">मुदतपूर्व कपात (%)</th>
                        <th className="px-2 py-1.5 text-center w-16 whitespace-nowrap">कृती</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100 bg-white text-[11px]">
                      {slabs.map((slab, index) => (
                        <tr key={index} className="hover:bg-slate-50/80 transition-colors">
                          <td className="px-2 py-1 text-center font-bold text-gray-500 border-r border-gray-200 align-middle">
                            {index + 1}
                          </td>
                          <td className="px-2 py-1 border-r border-gray-200 align-middle">
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                min="1"
                                value={slab.fromDays}
                                onChange={(e) => handleSlabChange(index, 'fromDays', e.target.value)}
                                className="w-full text-center font-mono font-bold border border-gray-300 rounded px-1.5 py-0.5 text-xs focus:ring-1 focus:ring-primary focus:border-primary"
                                placeholder="From"
                                required
                              />
                              <span className="text-[10px] text-gray-400">दिवस</span>
                            </div>
                          </td>
                          <td className="px-2 py-1 border-r border-gray-200 align-middle">
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                min="1"
                                value={slab.toDays}
                                onChange={(e) => handleSlabChange(index, 'toDays', e.target.value)}
                                className="w-full text-center font-mono font-bold border border-gray-300 rounded px-1.5 py-0.5 text-xs focus:ring-1 focus:ring-primary focus:border-primary"
                                placeholder="To"
                                required
                              />
                              <span className="text-[10px] text-gray-400">दिवस</span>
                            </div>
                          </td>
                          <td className="px-2 py-1 border-r border-gray-200 align-middle">
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={slab.interestRate}
                                onChange={(e) => handleSlabChange(index, 'interestRate', e.target.value)}
                                className="w-full text-center font-mono font-bold text-emerald-700 border border-gray-300 rounded px-1.5 py-0.5 text-xs focus:ring-1 focus:ring-primary focus:border-primary"
                                placeholder="%"
                                required
                              />
                              <span className="text-[10px] text-emerald-600 font-bold">%</span>
                            </div>
                          </td>
                          <td className="px-2 py-1 border-r border-gray-200 align-middle">
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={slab.seniorCitizenRate}
                                onChange={(e) => handleSlabChange(index, 'seniorCitizenRate', e.target.value)}
                                className="w-full text-center font-mono font-bold text-amber-700 border border-gray-300 rounded px-1.5 py-0.5 text-xs focus:ring-1 focus:ring-primary focus:border-primary"
                                placeholder="%"
                                required
                              />
                              <span className="text-[10px] text-amber-600 font-bold">%</span>
                            </div>
                          </td>
                          <td className="px-2 py-1 border-r border-gray-200 align-middle">
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={slab.prematureRate || 0}
                                onChange={(e) => handleSlabChange(index, 'prematureRate', e.target.value)}
                                className="w-full text-center font-mono font-bold text-rose-700 border border-gray-300 rounded px-1.5 py-0.5 text-xs focus:ring-1 focus:ring-primary focus:border-primary"
                                placeholder="%"
                              />
                              <span className="text-[10px] text-rose-600 font-bold">%</span>
                            </div>
                          </td>
                          <td className="px-2 py-1 text-center align-middle">
                            <button
                              type="button"
                              onClick={() => handleRemoveSlab(index)}
                              className="text-rose-600 hover:text-rose-800 p-1 hover:bg-rose-50 rounded transition-colors cursor-pointer"
                              title="हा स्लॅब काढून टाका"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {(() => {
                  const slabStatus = getSlabValidationIssues(slabs);
                  if (slabStatus.hasError) {
                    return (
                      <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-rose-800 text-xs">
                        <div className="font-bold flex items-center gap-1.5 text-rose-700 mb-1">
                          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                          स्लॅब पडताळणी त्रुटी (Slab Validation Warnings):
                        </div>
                        <ul className="list-disc list-inside space-y-0.5 pl-1 text-[11px]">
                          {slabStatus.messages.map((msg, i) => (
                            <li key={i}>{msg}</li>
                          ))}
                        </ul>
                      </div>
                    );
                  } else {
                    return (
                      <div className="p-2 bg-emerald-50 border border-emerald-200 rounded text-emerald-800 text-xs flex items-center justify-between">
                        <div className="flex items-center gap-1.5 font-medium">
                          <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>सर्व स्लॅब्स सलग व नियमबद्ध आहेत (एकूण व्याप्ती: <strong className="font-mono">{slabStatus.minDays}</strong> ते <strong className="font-mono">{slabStatus.maxDays}</strong> दिवस).</span>
                        </div>
                        <span className="text-[11px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded font-mono font-bold">
                          {slabs.length} स्लॅब्स सक्रिय
                        </span>
                      </div>
                    );
                  }
                })()}
                </>
              )}
            </div>
          )}
        </div>

        {/* Section 2: Interest Calculation Rules & Limits */}
        <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
          <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1.5">
            <Percent className="w-4 h-4 text-primary" />
            <h2 className="text-xs font-bold text-primary">२. व्याज नियम व मर्यादा (Interest Calculation Rules & Limits)</h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-2.5">
            <div>
              <label className={labelClass}>व्याज प्रकार (Interest Type) <span className="text-red-500">*</span></label>
              <select name="interestType" value={formData.interestType} onChange={handleChange} className={inputClass}>
                <option value="Simple">साधी ठेव (Simple Deposit)</option>
                <option value="Cumulative">चक्रवाढ (Cumulative Deposit)</option>
                <option value="MIS">मासिक व्याज (Monthly Income - MIS)</option>
              </select>
            </div>

            <div>
              <label className={labelClass}>व्याज परतावा वारंवारता (Payout Frequency) <span className="text-red-500">*</span></label>
              <select 
                name="interestPayoutFrequency" 
                value={formData.interestPayoutFrequency} 
                onChange={handleChange} 
                className={`${inputClass} font-bold text-primary`}
                disabled={formData.interestType === 'Cumulative'}
              >
                <option value="At Maturity">मुदतअखेर (At Maturity - साधी/चक्रवाढ)</option>
                <option value="Quarterly">त्रैमासिक परतावा (Quarterly Payout - दर ३ महिने)</option>
                <option value="Monthly">मासिक परतावा (Monthly Payout - दरमहा)</option>
                <option value="Half-Yearly">सहामाही परतावा (Half-Yearly - दर ६ महिने)</option>
                <option value="Yearly">वार्षिक परतावा (Yearly - दरवर्षी)</option>
              </select>
            </div>

            <div>
              <label className={labelClass}>मासिक व्याज गणना पद्धत (Calculation Basis) <span className="text-red-500">*</span></label>
              <select
                name="interestCalculationMethod"
                value={formData.interestCalculationMethod}
                onChange={handleChange}
                className={`${inputClass} font-bold text-emerald-800`}
              >
                <option value="Monthly">१. दरमहा समान हप्ता ((P×R)/1200)</option>
                <option value="Daily">२. प्रत्यक्ष दिवसानुसार ((P×R×दिवस)/३६५००)</option>
              </select>
            </div>

            <div>
              <label className={labelClass}>व्याज मोजणी पद्धत (Posting Method)</label>
              <select name="interestPostingMethod" value={formData.interestPostingMethod} onChange={handleChange} className={inputClass}>
                <option value="On Principal">मूळ मुद्दलावर (On Principal)</option>
                <option value="On Interest">व्याजावर व्याज चक्रवाढ (On Interest)</option>
                <option value="Monthly Payout">दरमहा व्याज पेआउट (Monthly Payout)</option>
              </select>
            </div>

            <div>
              <label className={labelClass}>चक्रवाढ वारंवारता (Compounding Freq.)</label>
              <select 
                name="interestCompoundingFrequency" 
                value={formData.interestCompoundingFrequency} 
                onChange={handleChange} 
                className={inputClass}
                disabled={formData.interestType !== 'Cumulative'}
              >
                <option value="N/A">लागू नाही (N/A)</option>
                <option value="Quarterly">त्रैमासिक चक्रवाढ (Quarterly - ३ महिने)</option>
                <option value="Half-Yearly">सहामाही चक्रवाढ (Half-Yearly - ६ महिने)</option>
                <option value="Yearly">वार्षिक चक्रवाढ (Yearly - १२ महिने)</option>
                <option value="Monthly">मासिक चक्रवाढ (Monthly - १ महिना)</option>
              </select>
            </div>
          </div>

          {isEditMode &&
            originalPostingMethod &&
            (originalPostingMethod === 'On Interest') !== (formData.interestPostingMethod === 'On Interest') && (
              <div className="mt-2 p-2.5 bg-amber-50 border border-amber-300 rounded text-amber-950 text-xs flex items-start gap-2 shadow-2xs animate-in fade-in duration-150">
                <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">व्याज मोजणी पद्धत व ताळेबंद री-सिंक सूचना:</span>{' '}
                  ही योजना सेव्ह केल्यावर या योजनेतील सक्रिय जुन्या (३१/०३) पावत्यांचे संचित व्याज ताळेबंदात{' '}
                  <strong>{formData.interestPostingMethod === 'On Interest' ? 'देणे व्याज तरतूद लेजरमधून मुद्दल देयता लेजरमध्ये' : 'मुद्दल देयता लेजरमधून देणे व्याज तरतूद लेजरमध्ये'}</strong>{' '}
                  आपोआप वर्ग केले जाईल आणि सर्व मुदत ठेव व ताळेबंद अहवाल तात्काळ १००% जुळवले जातील.
                </div>
              </div>
            )}

          {formData.interestPayoutFrequency === 'Quarterly' && formData.interestType !== 'Cumulative' && (
            <div className="p-2.5 bg-gradient-to-r from-[#FDF2EE] via-[#FFFBF7] to-[#FCE3BE]/70 border border-amber-300 rounded text-[#4A1410] text-xs flex flex-wrap items-center justify-between gap-2 shadow-2xs animate-in fade-in duration-150">
              <div className="flex items-center gap-2">
                <span className="text-base">💡</span>
                <div>
                  <span className="font-bold text-[#4A1410]">त्रैमासिक व्याज परतावा (Quarterly Interest Payout) मार्गदर्शक:</span>
                  <p className="text-[11px] text-[#7C2418]">सदर योजनेत मुदतपूर्तीवेळी मूळ मुद्दल परत केली जाते व व्याज दर तीन महिन्यांनी (तिमाहीला) ग्राहकाच्या बचत खात्यात जमा केले जाते.</p>
                </div>
              </div>
              <div className="bg-white px-3 py-1 rounded border border-amber-300 font-bold text-xs flex items-center gap-1.5 shadow-2xs">
                <span className="text-slate-600">दर ₹ १,००,००० ठेवीवर अंदाजे दर तिमाही व्याज:</span>
                <span className="text-[#9A3412] font-extrabold font-mono text-sm">
                  ₹ {Math.round((100000 * (Number(formData.interestRate) || 0)) / 400).toLocaleString('en-IN')}
                </span>
                <span className="text-[10px] text-slate-500 font-normal">/ तिमाही</span>
              </div>
            </div>
          )}

          {formData.interestType === 'MIS' && (
            <div className="p-2.5 bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-100/70 border border-emerald-300 rounded text-emerald-900 text-xs flex flex-wrap items-center justify-between gap-2 shadow-2xs animate-in fade-in duration-150">
              <div className="flex items-center gap-2">
                <span className="text-base">💡</span>
                <div>
                  <span className="font-bold text-emerald-950">मासिक परतावा योजना (Monthly Income Scheme - MIS) मार्गदर्शक:</span>
                  <p className="text-[11px] text-emerald-800">सदर योजनेत मुदतपूर्तीवेळी मूळ मुद्दल परत केली जाते व व्याज दरमहा ग्राहकाच्या खात्यात जमा केले जाते.</p>
                </div>
              </div>
              <div className="bg-white px-3 py-1 rounded border border-emerald-300 font-bold text-xs flex items-center gap-1.5 shadow-2xs">
                <span className="text-slate-600">दर ₹ १,००,००० ठेवीवर अंदाजे दरमहा व्याज:</span>
                {formData.interestCalculationMethod === 'Daily' ? (
                  <span className="text-emerald-700 font-extrabold font-mono text-xs">
                    ३० दिवस: ₹ {Math.round((100000 * (Number(formData.interestRate) || 0) * 30) / 36500).toLocaleString('en-IN')} | ३१ दिवस: ₹ {Math.round((100000 * (Number(formData.interestRate) || 0) * 31) / 36500).toLocaleString('en-IN')}
                  </span>
                ) : (
                  <>
                    <span className="text-emerald-700 font-extrabold font-mono text-sm">
                      ₹ {Math.round((100000 * (Number(formData.interestRate) || 0)) / 1200).toLocaleString('en-IN')}
                    </span>
                    <span className="text-[10px] text-slate-500 font-normal">/ महा</span>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1.5 border-t border-gray-200">
            <div>
              <label className={labelClass}>किमान ठेव रक्कम (₹ Minimum)</label>
              <input
                type="number"
                name="minimumAmount"
                value={formData.minimumAmount}
                onChange={handleChange}
                onFocus={(e) => e.target.select()}
                className={`${inputClass} font-mono`}
                required
              />
            </div>

            <div>
              <label className={labelClass}>कमाल ठेव रक्कम (₹ Maximum)</label>
              <input
                type="number"
                name="maximumAmount"
                value={formData.maximumAmount}
                onChange={handleChange}
                onFocus={(e) => e.target.select()}
                className={`${inputClass} font-mono`}
                required
              />
            </div>

            <div>
              <label className={labelClass}>प्रभावी तारीख (Effective Date)</label>
              <CbsDateInput
                name="effectiveDate"
                value={formData.effectiveDate}
                onChange={handleChange}
                className={inputClass}
                required
              />
            </div>
          </div>

          <div className="pt-1 flex items-center">
            <label className="flex items-center space-x-2 cursor-pointer bg-slate-50 p-2 rounded-sm border border-slate-200 hover:bg-primary/5 transition-colors">
              <input
                type="checkbox"
                name="isActive"
                checked={formData.isActive}
                onChange={handleChange as any}
                className="h-4 w-4 text-primary focus:ring-primary border-gray-300 rounded cursor-pointer"
              />
              <span className="text-xs font-bold text-gray-800">ही योजना सक्रीय आहे (Is Active)</span>
            </label>
          </div>
        </div>

        {/* Section 3: GL Ledger Mappings */}
        <div className="bg-primary/5 p-3.5 rounded-sm border border-primary/20 space-y-2.5">
          <div className="flex items-center gap-1.5 border-b border-primary/20 pb-1.5">
            <BookOpen className="w-4 h-4 text-primary" />
            <h2 className="text-xs font-bold text-primary">३. कोर बँकिंग खातावणी लेजर खाते मॅपिंग (GL Account Mappings)</h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                १. मुदत ठेव देयता खाते (FD Liability Ledger) <span className="text-red-500">*</span>
              </label>
              <SearchableSelect
                name="fdLiabilityLedgerID"
                value={formData.fdLiabilityLedgerID}
                onChange={handleChange}
                options={ledgerOptions}
                placeholder="-- उदा. मेंबर मुदतबंद ठेव खाते निवडा --"
              />
              <span className="text-[10px] text-gray-500 block mt-0.5">
                ठेवीची मूळ मुद्दल रक्कम (Principal Amount) जमा/नावे करण्यासाठी.
              </span>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                २. मुदत ठेव देणे व्याज खाते (FD Interest Payable Ledger) <span className="text-red-500">*</span>
              </label>
              <SearchableSelect
                name="interestPayableLedgerID"
                value={formData.interestPayableLedgerID}
                onChange={handleChange}
                options={ledgerOptions}
                placeholder="-- उदा. देणे मुदत ठेवीवरील व्याज खाते निवडा --"
              />
              <span className="text-[10px] text-gray-500 block mt-0.5">
                साचलेले देय व्याज (Accrued Interest Liability) फेडण्यासाठी.
              </span>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                ३. मुदत ठेव व्याज खर्च खाते (FD Interest Expense Ledger) <span className="text-red-500">*</span>
              </label>
              <SearchableSelect
                name="interestExpenseLedgerID"
                value={formData.interestExpenseLedgerID}
                onChange={handleChange}
                options={ledgerOptions}
                placeholder="-- उदा. मुदत ठेवीवरील व्याज खाते निवडा --"
              />
              <span className="text-[10px] text-gray-500 block mt-0.5">
                ठेवीवर द्यायचा दरमहा/वार्षिक नफा-तोटा व्याज खर्च.
              </span>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                ४. मुदत पूर्व कपात दंड खाते (FD Premature Penalty Ledger)
              </label>
              <SearchableSelect
                name="prematurePenaltyLedgerID"
                value={formData.prematurePenaltyLedgerID}
                onChange={handleChange}
                options={ledgerOptions}
                placeholder="-- उदा. मुदत पूर्व दंड / इतर उत्पन्न खाते निवडा (ऐच्छिक) --"
              />
              <span className="text-[10px] text-gray-500 block mt-0.5">
                मुदतपूर्व बंद कपातीची जमा नोंद करण्यासाठी (ऐच्छिक).
              </span>
            </div>
          </div>
        </div>

        {/* Section 4: Post-Maturity Overdue Policy */}
        <div className="bg-amber-50/40 p-3.5 rounded-sm border border-amber-300 space-y-2.5">
          <div className="flex items-center justify-between border-b border-amber-200 pb-1.5">
            <div className="flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-amber-700" />
              <h2 className="text-xs font-bold text-amber-900">४. मुदत संपल्यानंतरचे संस्थात्मक धोरण (Post-Maturity Overdue Policy)</h2>
            </div>
            <span className="text-[10px] text-amber-800 bg-amber-100 font-bold px-2 py-0.5 rounded border border-amber-300">
              संचालक मंडळ ठराव नियम (Board Policy)
            </span>
          </div>

          <div className="space-y-3">
            <label className="flex items-start gap-2.5 cursor-pointer bg-white p-2.5 rounded border border-amber-200 hover:bg-amber-50/80 transition-colors">
              <input
                type="checkbox"
                name="allowOverdueInterest"
                checked={formData.allowOverdueInterest}
                onChange={handleChange as any}
                className="h-4 w-4 mt-0.5 text-primary focus:ring-primary border-gray-300 rounded cursor-pointer"
              />
              <div>
                <span className="text-xs font-bold text-gray-900 block">
                  ठेवीची मुदत संपल्यानंतर जादा दिवसांचे व्याज द्यायचे आहे का? (Allow Overdue Interest)
                </span>
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  हा पर्याय बंद (Uncheck) ठेवल्यास ठेवीची मुदत संपल्यानंतर ठेवीदार उशिरा आला तरी मुदतीनंतरचे जादा व्याज मिळणार नाही.
                </span>
              </div>
            </label>

            {formData.allowOverdueInterest && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-3 bg-white rounded border border-amber-200 animate-in fade-in duration-150">
                <div>
                  <label className={labelClass}>
                    मुदत संपल्यानंतरचा व्याजदर (% वार्षिक) <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      step="0.05"
                      min="0"
                      name="overdueInterestRate"
                      value={formData.overdueInterestRate}
                      onChange={handleChange}
                      className={`${inputClass} font-mono font-bold text-emerald-800`}
                      placeholder="उदा. 3.00"
                      required={formData.allowOverdueInterest}
                    />
                    <span className="absolute right-2.5 top-1.5 text-gray-400 font-bold text-xs">%</span>
                  </div>
                  <span className="text-[10px] text-gray-500 block mt-0.5">
                    सहसा बचत खात्याचा व्याजदर (उदा. 3.00%).
                  </span>
                </div>

                <div>
                  <label className={labelClass}>उशिरा नूतनीकरणासाठी सवलत दिवस (Grace Days)</label>
                  <div className="relative">
                    <input
                      type="number"
                      min="0"
                      name="overdueGraceDays"
                      value={formData.overdueGraceDays}
                      onChange={handleChange}
                      className={`${inputClass} font-mono`}
                      placeholder="उदा. 0 किंवा 14"
                    />
                    <span className="absolute right-2.5 top-1.5 text-gray-400 font-bold text-[10px]">दिवस</span>
                  </div>
                  <span className="text-[10px] text-gray-500 block mt-0.5">
                    इतक्या दिवसांच्या आत नूतनीकरण केल्यास जुन्या मुदत तारखेपासूनच नूतनीकरण सुरू करता येईल.
                  </span>
                </div>

                <div>
                  <label className={labelClass}>ठेव उशिरा नूतनीकरण केल्यास तारीख कोणती घ्यावी?</label>
                  <select
                    name="overdueRenewalPolicy"
                    value={formData.overdueRenewalPolicy}
                    onChange={handleChange}
                    className={`${inputClass} font-bold text-gray-800`}
                  >
                    <option value="ClosureDate">आजच्या (नूतनीकरण केलेल्या) तारखेपासून</option>
                    <option value="MaturityDate">जुन्या मुदत संपलेल्या तारखेपासून</option>
                  </select>
                  <span className="text-[10px] text-gray-500 block mt-0.5">
                    नूतनीकरण फॉर्म उघडल्यावर हा पर्याय आपोआप निवडलेला दिसेल.
                  </span>
                </div>
              </div>
            )}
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
            <span>{isEditMode ? 'संपादन रद्द करा' : 'नवीन फॉर्म (Reset)'}</span>
          </button>

          <button
            type="submit"
            disabled={saving}
            className={`px-6 py-2 ${
              isEditMode ? 'bg-amber-600 hover:bg-amber-700' : 'bg-primary hover:opacity-90'
            } text-white font-bold rounded-sm text-xs shadow-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-all`}
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'साठवत आहे...' : isEditMode ? 'बदल सेव्ह करा (Update)' : 'योजना सेव्ह करा (Save Scheme)'}</span>
          </button>
        </div>
      </form>

      {/* ========================================================================= */}
      {/* POP-UP MODAL: SAVED FD SCHEMES LIST                                      */}
      {/* ========================================================================= */}
      {showListModal && (
        <div className="fixed inset-0 bg-[#3B100C]/60 backdrop-blur-xs flex items-center justify-center z-50 p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="cbs-list-modal-shell max-w-[98vw] xl:max-w-[1540px] w-full max-h-[92vh] flex flex-col overflow-hidden">
            
            {/* Modal Header */}
            <div
              className="text-white px-4 py-2.5 flex justify-between items-center shrink-0 border-b border-amber-400/30"
              style={{ background: 'linear-gradient(135deg, #5A1A14 0%, #9A3412 58%, #B44814 100%)' }}
            >
              <div className="flex items-center gap-2">
                <Layers className="w-5 h-5 text-amber-200" />
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <span>नोंदवलेली मुदत ठेव योजना यादी (Saved FD Schemes List)</span>
                  <span className="bg-white/20 text-amber-50 text-[10px] px-2 py-0.5 rounded-full font-mono border border-amber-200/30">
                    {filteredSchemes.length} योजना
                  </span>
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowListModal(false)}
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
                  placeholder="योजना कोड, नाव किंवा लेजर शोधा..." 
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
                disabled={filteredSchemes.length === 0}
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
                      <th className="text-left whitespace-nowrap">योजनेचे नाव</th>
                      <th className="text-center whitespace-nowrap">लागू व्याप्ती</th>
                      <th className="text-center whitespace-nowrap">कालावधी / स्लॅब</th>
                      <th className="text-right whitespace-nowrap">व्याजदर (%)</th>
                      <th className="text-center whitespace-nowrap">ओव्हरड्यू दर</th>
                      <th className="text-center whitespace-nowrap">व्याज प्रकार</th>
                      <th className="text-left whitespace-nowrap">मॅप्ड देयता लेजर</th>
                      <th className="text-center whitespace-nowrap">स्थिती</th>
                      <th className="text-center whitespace-nowrap">कृती</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSchemes.map((s, idx) => (
                      <tr key={s.fdSchemeID}>
                        <td className="text-center font-mono text-[#7A5045] whitespace-nowrap">{idx + 1}</td>
                        <td className="text-center font-bold text-[#7C2418] font-mono whitespace-nowrap">{s.schemeCode}</td>
                        <td className="text-left font-semibold text-[#4A1410] whitespace-nowrap">{s.schemeName}</td>
                        <td className="text-center whitespace-nowrap">
                          {!s.branchID ? (
                            <span className="bg-emerald-50 text-emerald-800 text-[10px] font-bold px-1.5 py-0.5 rounded border border-emerald-300">
                              🌐 सर्व शाखा
                            </span>
                          ) : (
                            <span className="bg-amber-50 text-[#7C2418] text-[10px] font-bold px-1.5 py-0.5 rounded border border-amber-300" title={s.branch?.branchName || `शाखा #${s.branchID}`}>
                              🏢 {s.branch?.branchName || `शाखा #${s.branchID}`}
                            </span>
                          )}
                        </td>
                        <td className="text-center whitespace-nowrap font-mono text-[#5A1A14]">
                          {s.schemeDurationModel === 'Slab' ? (
                            <span className="bg-amber-100 text-[#7C2418] text-[10px] font-bold px-1.5 py-0.5 rounded border border-amber-300">
                              📊 {s.slabs?.length || 0} स्लॅब्स
                            </span>
                          ) : (
                            <span>{s.durationMonths} {s.durationType === 'Days' ? 'दिवस' : s.durationType === 'Years' ? 'वर्षे' : 'महिने'}</span>
                          )}
                        </td>
                        <td className="text-right font-bold text-emerald-700 font-mono whitespace-nowrap">
                          {s.schemeDurationModel === 'Slab' ? 'स्लॅबनिहाय' : `${s.interestRate}%`}
                        </td>
                        <td className="text-center whitespace-nowrap">
                          {s.allowOverdueInterest ? (
                            <span className="bg-amber-100 text-amber-900 text-[10px] font-bold px-1.5 py-0.5 rounded border border-amber-300 font-mono">
                              {s.overdueInterestRate}%
                            </span>
                          ) : (
                            <span className="text-[#8C6858] text-[10px]">बंद</span>
                          )}
                        </td>
                        <td className="text-center font-medium text-[#5A1A14] whitespace-nowrap">
                          {s.interestType}
                        </td>
                        <td className="text-left whitespace-nowrap">
                          {s.fdLiabilityLedger?.ledgerName ? (
                            <span className="bg-[#FDF4EF] text-[#7C2418] px-1.5 py-0.5 rounded border border-amber-300/70 font-semibold" title={s.fdLiabilityLedger.ledgerName}>
                              {s.fdLiabilityLedger.ledgerName}
                            </span>
                          ) : (
                            <span className="text-[#8C6858] italic">डिफॉल्ट मुदत ठेव लेजर</span>
                          )}
                        </td>
                        <td className="text-center whitespace-nowrap">
                          <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                            s.isActive ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-rose-100 text-rose-800 border border-rose-300'
                          }`}>
                            {s.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="text-center whitespace-nowrap">
                          <div className="inline-flex items-center justify-center gap-1">
                            <button 
                              type="button" 
                              onClick={() => handleEdit(s)} 
                              className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer"
                              title="योजना फॉर्ममध्ये लोड करा (Load in Form)"
                            >
                              <Edit2 className="w-3 h-3" />
                              <span>सुधारा</span>
                            </button>
                            <button 
                              type="button" 
                              onClick={() => handleDelete(s.fdSchemeID)} 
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
                    {filteredSchemes.length === 0 && (
                      <tr>
                        <td colSpan={11} className="px-6 py-10 text-center text-[#8C6858] font-bold">
                          कोणतीही मुदत ठेव योजना सापडली नाही.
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
                टीप: 'सुधारा' वर क्लिक केल्यास योजना थेट मुख्य फॉर्ममध्ये संपादन करण्यासाठी लोड होईल.
              </span>
              <button
                type="button"
                onClick={() => setShowListModal(false)}
                className="px-4 py-1.5 bg-[#FFFBF7] hover:bg-amber-100 text-[#5A1A14] border border-amber-300 rounded-md text-xs font-bold transition-all cursor-pointer"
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

export default FdSchemeMaster;
