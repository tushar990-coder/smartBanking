import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import CbsFormCloseButton from './common/CbsFormCloseButton';
import {
  Save,
  Edit2,
  Trash2,
  PlusCircle,
  RefreshCw,
  CheckCircle,
  AlertCircle,
  Layers,
  XCircle,
  AlertTriangle,
  X,
  BookOpen,
  RotateCcw,
  Search,
  Percent,
  Calendar,
  Building,
  Coins,
  FileSpreadsheet,
  Plus
} from 'lucide-react';
import * as XLSX from 'xlsx';
import SearchableSelect from './SearchableSelect';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import { invalidateApiCache } from '../utils/apiCache';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';

interface Ledger {
  ledgerID: number;
  ledgerName: string;
  accountType?: string;
  isActive?: boolean;
  accountGroup?: { groupName: string; natureOfGroup?: string };
}

export interface PigmySchemeInterestSlab {
  slabID?: number;
  pigmySchemeID?: number;
  fromDays: number | string;
  toDays: number | string;
  interestRate: number | string;
  penaltyRate: number | string;
  slabDescription?: string;
  isActive?: boolean;
}

interface PigmyScheme {
  pigmySchemeID?: number;
  pigmySchemeId?: number;
  id?: number;
  branchID?: number | null;
  branch?: { branchID: number; branchName: string } | null;
  schemeCode?: string;
  schemeName: string;
  interestRate: number;
  durationMonths: number;
  tenureDays?: number;
  interestDaysInYear?: number;
  prematureInterestRate?: number;
  minDurationMonths?: number;
  interestDays?: number;
  penaltyInterestRate?: number;
  interestCalculationMethod?: string;
  interestPostingFrequency?: string;
  interestPostingMethod?: string;
  status: string;
  pigmyLiabilityLedgerID?: number | null;
  interestExpenseLedgerID?: number | null;
  interestPayableLedgerID?: number | null;
  commissionExpenseLedgerID?: number | null;
  prematureDeductionLedgerID?: number | null;
  pigmyLiabilityLedger?: Ledger | null;
  interestExpenseLedger?: Ledger | null;
  interestPayableLedger?: Ledger | null;
  commissionExpenseLedger?: Ledger | null;
  prematureDeductionLedger?: Ledger | null;
  createdBy?: number;
  createdDate?: string;
  slabs?: PigmySchemeInterestSlab[];
}

interface SchemeDeleteDependencyModal {
  scheme: PigmyScheme;
  schemeId: number;
  accountsCount: number;
  message: string;
}

const getDefaultSlabs = (
  penalty: number = 2.0,
  premature: number = 5.5,
  fullRate: number = 6.5
): PigmySchemeInterestSlab[] => {
  return [
    {
      fromDays: 0,
      toDays: 90,
      interestRate: 0.0,
      penaltyRate: penalty,
      slabDescription: `० ते ९० दिवस (${penalty}% दंड आकारणी)`,
      isActive: true
    },
    {
      fromDays: 91,
      toDays: 180,
      interestRate: 0.0,
      penaltyRate: 0.0,
      slabDescription: '९१ ते १८० दिवस (मुद्दल परत, ०% व्याज / ०% दंड)',
      isActive: true
    },
    {
      fromDays: 181,
      toDays: 335,
      interestRate: premature,
      penaltyRate: 0.0,
      slabDescription: `१८१ ते ३३५ दिवस (${premature}% अकाली व्याज)`,
      isActive: true
    },
    {
      fromDays: 336,
      toDays: 365,
      interestRate: fullRate,
      penaltyRate: 0.0,
      slabDescription: `३३६ ते ३६५ दिवस (${fullRate}% पूर्ण मुदत व्याज)`,
      isActive: true
    }
  ];
};

export default function PigmySchemeMaster({ onClose }: { onClose?: () => void } = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);

  const [schemes, setSchemes] = useState<PigmyScheme[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [showListModal, setShowListModal] = useState(false);

  const [isEditMode, setIsEditMode] = useState(false);
  const [editSchemeId, setEditSchemeId] = useState<number | null>(null);
  const [allowManualCode, setAllowManualCode] = useState(false);
  const [deleteDependencyModal, setDeleteDependencyModal] = useState<SchemeDeleteDependencyModal | null>(null);
  const formContainerRef = useRef<HTMLDivElement>(null);
  const schemeNameInputRef = useRef<HTMLInputElement>(null);

  const [formData, setFormData] = useState({
    isGlobal: true,
    branchID: null as number | null,
    schemeCode: '',
    schemeName: '',
    interestDays: '365',
    interestCalculationMethod: 'Daily Balance Product (दैनिक शिल्लक प्रॉडक्ट)',
    interestPostingFrequency: 'At Maturity',
    interestPostingMethod: 'CapitalizeToPrincipal',
    status: 'Active',
    pigmyLiabilityLedgerID: 0,
    interestExpenseLedgerID: 0,
    interestPayableLedgerID: 0,
    commissionExpenseLedgerID: 0,
    prematureDeductionLedgerID: 0
  });

  const [slabs, setSlabs] = useState<PigmySchemeInterestSlab[]>(() => getDefaultSlabs(2.0, 5.5, 6.5));

  const getSchemeId = (scheme: PigmyScheme): number => {
    return scheme.pigmySchemeID ?? scheme.pigmySchemeId ?? scheme.id ?? 0;
  };

  const generateSchemeCode = (schemeList: PigmyScheme[]): string => {
    let maxNum = 0;
    schemeList.forEach((s) => {
      if (s.schemeCode) {
        const match = s.schemeCode.trim().match(/PGS-?(\d+)/i) || s.schemeCode.trim().match(/PG-?(\d+)/i) || s.schemeCode.trim().match(/(\d+)/);
        if (match) {
          const num = parseInt(match[1], 10);
          if (!isNaN(num) && num > maxNum) maxNum = num;
        }
      } else {
        const id = getSchemeId(s);
        if (id > maxNum) maxNum = id;
      }
    });

    const nextNum = maxNum === 0 ? 1 : maxNum + 1;
    return String(nextNum);
  };

  const fetchSchemesAndLedgers = async () => {
    setLoading(true);
    setError('');
    try {
      const targetBranchId = !isHOUser
        ? (lockedBranchId || user?.branchID || 1)
        : (typeof effectiveBranch === 'number' && effectiveBranch > 0 ? effectiveBranch : null);
      const schemeUrl = targetBranchId
        ? `/api/PigmySchemes?branchId=${targetBranchId}`
        : '/api/PigmySchemes?includeAll=true';
      const [sRes, lRes, bRes] = await Promise.all([
        axios.get(schemeUrl),
        axios.get('/api/Ledgers'),
        axios.get('/api/Branches')
      ]);
      const fetchedSchemes: PigmyScheme[] = sRes.data || [];
      setSchemes(fetchedSchemes);
      setLedgers(lRes.data || []);
      setBranches(Array.isArray(bRes.data) ? bRes.data : []);

      if (!isEditMode) {
        try {
          const nextRes = await axios.get('/api/PigmySchemes/NextCode');
          if (nextRes.data?.nextCode) {
            setFormData((prev) => ({ ...prev, schemeCode: String(nextRes.data.nextCode) }));
            return;
          }
        } catch {
          // fallback to local code generator
        }
        const nextCode = generateSchemeCode(fetchedSchemes);
        setFormData((prev) => ({ ...prev, schemeCode: nextCode }));
      }
    } catch (err: any) {
      console.error('Failed to fetch Pigmy schemes or ledgers:', err);
      setError(err?.response?.data?.message || 'पिग्मी योजना किंवा लेजर खाती लोड करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSchemesAndLedgers();
  }, [globalBranchId, user?.branchID]);

  const resetForm = (customSchemesList?: PigmyScheme[]) => {
    const listToUse = customSchemesList || schemes;
    const nextCode = generateSchemeCode(listToUse);
    setFormData({
      isGlobal: true,
      branchID: null,
      schemeCode: nextCode,
      schemeName: '',
      interestDays: '365',
      interestCalculationMethod: 'Daily Balance Product (दैनिक शिल्लक प्रॉडक्ट)',
      interestPostingFrequency: 'At Maturity',
      interestPostingMethod: 'CapitalizeToPrincipal',
      status: 'Active',
      pigmyLiabilityLedgerID: 0,
      interestExpenseLedgerID: 0,
      interestPayableLedgerID: 0,
      commissionExpenseLedgerID: 0,
      prematureDeductionLedgerID: 0
    });
    setSlabs(getDefaultSlabs(2.0, 5.5, 6.5));
    setIsEditMode(false);
    setEditSchemeId(null);
    setAllowManualCode(false);
    setError('');
  };

  const handleEdit = (scheme: PigmyScheme) => {
    const sId = getSchemeId(scheme);
    setFormData({
      isGlobal: !scheme.branchID,
      branchID: scheme.branchID || null,
      schemeCode: scheme.schemeCode || '',
      schemeName: scheme.schemeName || '',
      interestDays: String(scheme.interestDaysInYear || scheme.interestDays || 365),
      interestCalculationMethod: scheme.interestCalculationMethod || 'Daily Balance Product (दैनिक शिल्लक प्रॉडक्ट)',
      interestPostingFrequency: scheme.interestPostingFrequency || 'At Maturity',
      interestPostingMethod: scheme.interestPostingMethod === 'ProvisionToPayable' ? 'ProvisionToPayable' : 'CapitalizeToPrincipal',
      status: scheme.status || 'Active',
      pigmyLiabilityLedgerID: scheme.pigmyLiabilityLedgerID || 0,
      interestExpenseLedgerID: scheme.interestExpenseLedgerID || 0,
      interestPayableLedgerID: scheme.interestPayableLedgerID || 0,
      commissionExpenseLedgerID: scheme.commissionExpenseLedgerID || 0,
      prematureDeductionLedgerID: scheme.prematureDeductionLedgerID || 0
    });

    if (scheme.slabs && scheme.slabs.length > 0) {
      setSlabs(
        scheme.slabs.map((s) => ({
          slabID: s.slabID,
          pigmySchemeID: s.pigmySchemeID,
          fromDays: s.fromDays,
          toDays: s.toDays,
          interestRate: s.interestRate,
          penaltyRate: s.penaltyRate,
          slabDescription: s.slabDescription || '',
          isActive: s.isActive !== false
        }))
      );
    } else {
      const pen = scheme.penaltyInterestRate !== undefined ? Number(scheme.penaltyInterestRate) : 2.0;
      const prem = scheme.prematureInterestRate !== undefined ? Number(scheme.prematureInterestRate) : 5.5;
      const full = scheme.interestRate !== undefined ? Number(scheme.interestRate) : 6.5;
      setSlabs(getDefaultSlabs(pen, prem, full));
    }

    setIsEditMode(true);
    setEditSchemeId(sId);
    setAllowManualCode(false);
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

  const handleAddSlab = () => {
    setSlabs((prev) => {
      const lastSlab = prev[prev.length - 1];
      const lastTo = lastSlab ? (Number(lastSlab.toDays) || 12) : 0;
      const newTo = lastTo + 90;
      const newSlab: PigmySchemeInterestSlab = {
        fromDays: lastTo + 1,
        toDays: newTo,
        interestRate: 0,
        penaltyRate: 0,
        slabDescription: `${lastTo + 1} ते ${newTo} दिवस`,
        isActive: true
      };
      return [...prev, newSlab];
    });
  };

  const handleDeleteSlab = (indexToDelete: number) => {
    if (slabs.length <= 1) {
      setError('पिग्मी योजनेमध्ये किमान १ स्लॅब असणे आवश्यक आहे.');
      return;
    }
    setSlabs((prev) => {
      const updated = prev.filter((_, i) => i !== indexToDelete);
      // Re-chain continuity: ensure each slab starts where the previous one ended
      for (let i = 0; i < updated.length; i++) {
        if (i === 0) {
          updated[i].fromDays = 0;
        } else {
          updated[i].fromDays = updated[i - 1].toDays + 1;
        }
        // Update description if default
        const pen = Number(updated[i].penaltyRate) || 0;
        const rate = Number(updated[i].interestRate) || 0;
        const from = updated[i].fromDays;
        const to = updated[i].toDays;
        if (pen > 0) {
          updated[i].slabDescription = `${from} ते ${to} दिवस (${pen}% दंड आकारणी)`;
        } else if (rate > 0) {
          updated[i].slabDescription = `${from} ते ${to} दिवस (${rate}% व्याज)`;
        } else {
          updated[i].slabDescription = `${from} ते ${to} दिवस (मुद्दल परत, ०% व्याज / ०% दंड)`;
        }
      }
      return updated;
    });
  };

  const handletoDaysChange = (index: number, rawVal: string) => {
    let cleanVal = rawVal;
    if (/^0[0-9]/.test(cleanVal)) {
      cleanVal = cleanVal.replace(/^0+/, '');
    }
    const parsed = parseInt(cleanVal, 10);
    const newTo = isNaN(parsed) ? 0 : parsed;

    setSlabs((prev) => {
      const updated = [...prev];
      updated[index] = {
        ...updated[index],
        toDays: cleanVal === '' ? '' : newTo
      };

      // If valid positive number and greater than current fromDays, adjust subsequent fromDays (+1 without overlap)
      if (newTo > 0 && typeof updated[index].fromDays === 'number' && newTo > (updated[index].fromDays as number)) {
        if (index + 1 < updated.length) {
          const nextStart = newTo + 1;
          updated[index + 1] = {
            ...updated[index + 1],
            fromDays: nextStart
          };
          const nextTo = Number(updated[index + 1].toDays) || 0;
          if (nextTo <= nextStart) {
            updated[index + 1].toDays = nextStart + 30;
          }
        }
      }

      return updated;
    });
  };

  const handletoDaysBlur = (index: number) => {
    setSlabs((prev) => {
      const updated = [...prev];
      const curFrom = Number(updated[index].fromDays) || 0;
      let curTo = Number(updated[index].toDays) || 0;

      // Ensure curTo is strictly greater than curFrom
      if (curTo <= curFrom) {
        curTo = curFrom + 1;
        updated[index].toDays = curTo;
      }

      // Propagate to next slab
      if (index + 1 < updated.length) {
        updated[index + 1].fromDays = curTo + 1;
        const nextTo = Number(updated[index + 1].toDays) || 0;
        if (nextTo <= curTo + 1) {
          updated[index + 1].toDays = curTo + 90;
        }
      }

      // Refresh description
      const pen = Number(updated[index].penaltyRate) || 0;
      const rate = Number(updated[index].interestRate) || 0;
      const from = updated[index].fromDays;
      const to = updated[index].toDays;
      if (pen > 0) {
        updated[index].slabDescription = `${from} ते ${to} दिवस (${pen}% दंड आकारणी)`;
      } else if (rate > 0) {
        updated[index].slabDescription = `${from} ते ${to} दिवस (${rate}% व्याज)`;
      } else {
        updated[index].slabDescription = `${from} ते ${to} दिवस (मुद्दल परत, ०% व्याज / ०% दंड)`;
      }

      return updated;
    });
  };

  const handleSlabChange = (index: number, field: keyof PigmySchemeInterestSlab, value: any) => {
    setSlabs((prev) => {
      const updated = [...prev];
      let val = value;
      // Strip leading zero when followed by another digit (e.g. "01" -> "1", "05" -> "5")
      if ((field === 'interestRate' || field === 'penaltyRate') && typeof value === 'string') {
        if (/^0[0-9]/.test(value)) {
          val = value.replace(/^0+/, '');
        }
      }
      updated[index] = {
        ...updated[index],
        [field]: val
      };
      return updated;
    });
  };

  const handleSlabBlur = (index: number, field: 'interestRate' | 'penaltyRate') => {
    setSlabs((prev) => {
      const updated = [...prev];
      const cur = updated[index];
      const rawVal = cur[field];
      let finalNum = 0;
      if (rawVal !== '' && rawVal !== null && rawVal !== undefined) {
        const parsed = parseFloat(String(rawVal));
        finalNum = isNaN(parsed) ? 0 : parsed;
      }
      updated[index] = { ...cur, [field]: finalNum };

      // Automatically update the default description to match current rate & penalty
      const pen = Number(updated[index].penaltyRate) || 0;
      const rate = Number(updated[index].interestRate) || 0;
      const from = updated[index].fromDays;
      const to = updated[index].toDays;
      const isLast = index === updated.length - 1;
      if (pen > 0) {
        updated[index].slabDescription = `${from} ते ${to} दिवस (${pen}% दंड आकारणी)`;
      } else if (rate > 0) {
        updated[index].slabDescription = `${from} ते ${to} दिवस (${rate}% ${isLast ? 'पूर्ण मुदत व्याज' : 'अकाली व्याज'})`;
      } else {
        updated[index].slabDescription = `${from} ते ${to} दिवस (मुद्दल परत, ०% व्याज / ०% दंड)`;
      }

      return updated;
    });
  };

  const checkSchemeDependencies = async (schemeId: number) => {
    try {
      const res = await axios.get(`/api/PigmySchemes/${schemeId}/dependencies`);
      return res.data;
    } catch (err) {
      return { hasDependencies: false, accountsCount: 0 };
    }
  };

  const handleDeleteClick = async (scheme: PigmyScheme) => {
    const schemeId = getSchemeId(scheme);
    if (!schemeId) return;

    try {
      setLoading(true);
      const depInfo = await checkSchemeDependencies(schemeId);
      if (depInfo.hasDependencies && depInfo.accountsCount > 0) {
        setDeleteDependencyModal({
          scheme,
          schemeId,
          accountsCount: depInfo.accountsCount,
          message: depInfo.message || `या योजनेशी ${depInfo.accountsCount} पिग्मी खाती जोडलेली आहेत. आधी ती खाती बदला किंवा बंद करा.`
        });
        return;
      }

      if (window.confirm(`तुम्हाला खात्री आहे का? '${scheme.schemeName}' (कोड: ${scheme.schemeCode || schemeId}) ही पिग्मी योजना कायमस्वरूपी हटवायची आहे?`)) {
        await executeDelete(schemeId, scheme.schemeName);
      }
    } catch (err: any) {
      console.error('Delete check failed:', err);
      setError('योजना तपासताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const executeDelete = async (schemeId: number, schemeName: string) => {
    try {
      setSaving(true);
      await axios.delete(`/api/PigmySchemes/${schemeId}`);
      invalidateApiCache('/api/PigmySchemes');
      setSaveSuccessModal({
        title: 'पिग्मी योजना हटवली!',
        subtitle: `पिग्मी योजना '${schemeName}' यशस्वीरीत्या हटवली!`,
      });
      const updatedList = schemes.filter((s) => getSchemeId(s) !== schemeId);
      setSchemes(updatedList);
      if (isEditMode && editSchemeId === schemeId) {
        resetForm(updatedList);
      } else if (!isEditMode) {
        const nextCode = generateSchemeCode(updatedList);
        setFormData(prev => ({ ...prev, schemeCode: nextCode }));
      }
    } catch (err: any) {
      console.error('Delete failed:', err);
      const msg = err?.response?.data?.message || err?.response?.data?.error || 'योजना हटवता आली नाही. कृपया पुन्हा प्रयत्न करा.';
      setError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!formData.schemeName.trim()) {
      setError('कृपया योजनेचे नाव प्रविष्ट करा.');
      return;
    }

    if (!formData.isGlobal && (!formData.branchID || Number(formData.branchID) <= 0)) {
      setError('विशिष्ट शाखेसाठी योजना तयार करताना शाखा निवडणे अनिवार्य आहे.');
      return;
    }

    if (!formData.schemeCode.trim()) {
      setError('कृपया योजना कोड प्रविष्ट करा.');
      return;
    }

    if (slabs.length === 0) {
      setError('पिग्मी योजनेसाठी किमान १ परतावा स्लॅब असणे आवश्यक आहे.');
      return;
    }

    // Continuity and range validation
    for (let i = 0; i < slabs.length; i++) {
      const s = slabs[i];
      const from = Number(s.fromDays) || 0;
      const to = Number(s.toDays) || 0;
      if (i === 0 && from !== 0) {
        setError(`पहिला स्लॅब ० महिन्यांपासून सुरू होणे आवश्यक आहे.`);
        return;
      }
      if (i > 0) {
        const prevTo = Number(slabs[i - 1].toDays) || 0;
        if (from !== prevTo + 1) {
          setError(`स्लॅब #${i + 1} चा सुरुवातीचा दिवस (${from}) मागील स्लॅबच्या शेवटच्या दिवसाच्या पुढील दिवस (${prevTo + 1}) असणे आवश्यक आहे.`);
          return;
        }
      }
      if (to <= from) {
        setError(`स्लॅब #${i + 1}: शेवटचा दिवस (${to}) सुरुवातीच्या दिवसापेक्षा (${from}) जास्त असणे आवश्यक आहे.`);
        return;
      }
    }

    if (!formData.interestCalculationMethod) {
      setError('⚠️ कृपया व्याज आकारणी पद्धत निवडा (Interest Calculation Method).');
      return;
    }

    if (!formData.interestPostingFrequency) {
      setError('⚠️ कृपया व्याज पोस्टिंग वारंवारता निवडा (Interest Posting Frequency).');
      return;
    }

    if (!formData.pigmyLiabilityLedgerID || formData.pigmyLiabilityLedgerID <= 0) {
      setError('⚠️ कृपया "१. पिग्मी ठेव देयता खाते (Liability GL)" निवडा.');
      return;
    }

    if (!formData.interestExpenseLedgerID || formData.interestExpenseLedgerID <= 0) {
      setError('⚠️ कृपया "२. पिग्मी व्याज खर्च खाते (Interest Expense GL)" निवडा.');
      return;
    }

    if (
      formData.interestPostingMethod === 'ProvisionToPayable' &&
      (!formData.interestPayableLedgerID || formData.interestPayableLedgerID <= 0)
    ) {
      setError('⚠️ व्याज पोस्टिंग पद्धत "देणे व्याज तरतूद (Provision / Interest Payable)" निवडल्यामुळे कृपया "३. पिग्मी देणे व्याज तरतूद खाते (Interest Payable GL)" मॅप करा.');
      return;
    }

    const hasAnyPenaltySlab = slabs.some((s) => s.isActive !== false && (Number(s.penaltyRate) || 0) > 0);
    if (hasAnyPenaltySlab && (!formData.prematureDeductionLedgerID || formData.prematureDeductionLedgerID <= 0)) {
      setError('⚠️ या योजनेत कमिशन / दंड कपात दर (> ०%) लागू असल्यामुळे कृपया "५. मुदतपूर्व पिग्मी कमिशन कपात / दंड वसुली खाते" मॅप करा.');
      return;
    }

    // Automatically derive scheme tenure (days & months) and key rates from dynamic slabs
    const maxTenureDays = Math.max(...slabs.map((s) => Number(s.toDays) || 0));
    const derivedDurationMonths = Math.max(1, Math.round(maxTenureDays / 30));
    const parsedInterestDays = Math.min(366, Math.max(360, parseInt(String(formData.interestDays || '365'), 10) || 365));
    const lastSlab = slabs[slabs.length - 1];
    const fullRate = Number(lastSlab.interestRate) || 0;

    // Find premature interest rate and starting month
    const prematureSlab = slabs.slice(0, -1).reverse().find((s) => (Number(s.interestRate) || 0) > 0);
    const prematureRate = prematureSlab ? (Number(prematureSlab.interestRate) || 0) : 0;
    const minDurationMonths = prematureSlab ? Math.max(1, Math.round((Number(prematureSlab.fromDays) || 0) / 30)) : 0;

    // Find penalty rate
    const penaltySlab = slabs.find((s) => (Number(s.penaltyRate) || 0) > 0);
    const penaltyRate = penaltySlab ? (Number(penaltySlab.penaltyRate) || 0) : 0;

    setSaving(true);
    try {
      const payload = {
        pigmySchemeID: isEditMode && editSchemeId ? editSchemeId : 0,
        branchID: formData.isGlobal ? null : (Number(formData.branchID) || null),
        schemeCode: formData.schemeCode.trim(),
        schemeName: formData.schemeName.trim(),
        interestRate: fullRate,
        durationMonths: derivedDurationMonths,
        tenureDays: maxTenureDays,
        interestDaysInYear: parsedInterestDays,
        status: formData.status,
        pigmyLiabilityLedgerID: formData.pigmyLiabilityLedgerID || null,
        interestExpenseLedgerID: formData.interestExpenseLedgerID || null,
        interestPayableLedgerID: formData.interestPayableLedgerID || null,
        commissionExpenseLedgerID: formData.commissionExpenseLedgerID || null,
        prematureDeductionLedgerID: formData.prematureDeductionLedgerID || null,
        prematureInterestRate: prematureRate,
        minDurationMonths: minDurationMonths,
        penaltyInterestRate: penaltyRate,
        interestCalculationMethod: formData.interestCalculationMethod,
        interestPostingFrequency: formData.interestPostingFrequency,
        interestPostingMethod: formData.interestPostingMethod || 'CapitalizeToPrincipal',
        createdBy: 1,
        createdDate: new Date().toISOString(),
        slabs: slabs.map((s) => ({
          slabID: s.slabID || 0,
          pigmySchemeID: isEditMode && editSchemeId ? editSchemeId : 0,
          fromDays: Number(s.fromDays) || 0,
          toDays: Number(s.toDays) || 0,
          interestRate: Number(s.interestRate) || 0,
          penaltyRate: Number(s.penaltyRate) || 0,
          slabDescription: (s.slabDescription || '').trim(),
          isActive: s.isActive !== false
        }))
      };

      let msg = '';
      if (isEditMode && editSchemeId) {
        await axios.put(`/api/PigmySchemes/${editSchemeId}`, payload);
        msg = `पिग्मी योजना '${formData.schemeName}' (कोड: ${formData.schemeCode}) यशस्वीरीत्या अद्ययावत (Updated) झाली!`;
      } else {
        await axios.post('/api/PigmySchemes', payload);
        msg = `नवीन पिग्मी योजना '${formData.schemeName}' (कोड: ${formData.schemeCode}) यशस्वीरीत्या सेव्ह (Saved) झाली!`;
      }

      invalidateApiCache('/api/PigmySchemes');
      const wasEdit = isEditMode;
      resetForm();
      setSaveSuccessModal({
        title: wasEdit ? 'पिग्मी योजना अद्ययावत!' : 'नवीन पिग्मी योजना सेव्ह!',
        subtitle: msg,
      });
      fetchSchemesAndLedgers();
    } catch (err: any) {
      console.error('Error saving Pigmy scheme:', err);
      setError(err?.response?.data?.message || 'योजना सेव्ह/एडिट करताना त्रुटी आली. माहिती तपासा.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportExcel = () => {
    if (filteredSchemes.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
    const rows = filteredSchemes.map((s, i) => ({
      'अ.क्र.': i + 1,
      'योजना कोड': s.schemeCode || getSchemeId(s),
      'योजनेचे नाव': s.schemeName,
      'कालावधी (दिवस)': s.durationMonths,
      'व्याज आकारणी पद्धत': s.interestCalculationMethod || 'Flat (फ्लॅट)',
      'पोस्टिंग वारंवारता': s.interestPostingFrequency || 'वार्षिक',
      'व्याज पोस्टिंग पद्धत': s.interestPostingMethod === 'ProvisionToPayable' ? 'देणे व्याज तरतूद (Provision)' : 'मुद्दलात जमा (Capitalize)',
      'व्याजदर (%)': s.interestRate,
      'स्लॅब्स संख्या': s.slabs?.length || 0,
      'स्लॅब तपशील': s.slabs?.map(sl => `${sl.fromDays}-${sl.toDays}D: व्याज=${sl.interestRate}%, दंड=${sl.penaltyRate}%`).join(' | ') || '-',
      'देयता खाते': s.pigmyLiabilityLedger?.ledgerName || '-',
      'व्याज खर्च खाते': s.interestExpenseLedger?.ledgerName || '-',
      'कमिशन खर्च खाते': s.commissionExpenseLedger?.ledgerName || '-',
      'मुदतपूर्व कमिशन कपात / दंड खाते': s.prematureDeductionLedger?.ledgerName || '-',
      'स्थिती': s.status === 'Active' ? 'सक्रिय' : 'बंद'
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'PigmySchemes');
    XLSX.writeFile(wb, `Pigmy_Schemes_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const filteredSchemes = schemes.filter((s) => {
    const term = searchTerm.toLowerCase();
    const nameMatch = s.schemeName?.toLowerCase().includes(term);
    const codeMatch = s.schemeCode?.toLowerCase().includes(term);
    const idMatch = String(getSchemeId(s)).includes(term);
    return nameMatch || codeMatch || idMatch;
  });

  const isCashOrBank = (l: Ledger): boolean => {
    const accType = (l.accountType || '').trim().toLowerCase();
    if (['cash', 'cash in hand', 'bank', 'bank account', 'bank accounts'].includes(accType)) return true;
    const gName = (l.accountGroup?.groupName || '').trim().toLowerCase();
    return gName.includes('रोकड') || gName.includes('बँकेतील शिल्लक') || gName.includes('cash') || gName.includes('bank');
  };

  const ledgerOptions = useMemo(
    () =>
      ledgers
        .filter((l) => l.isActive !== false && !isCashOrBank(l))
        .map((l) => ({
          value: l.ledgerID,
          label: `${l.ledgerID} - ${l.ledgerName}`,
          subLabel: l.accountGroup?.groupName ? `गट: ${l.accountGroup.groupName}` : undefined,
          badge: l.accountGroup?.natureOfGroup || l.accountType || 'GL'
        })),
    [ledgers]
  );

  const optionalLedgerOptions = useMemo(
    () => [{ value: 0, label: '-- लागू नाही / निवडलेले नाही (Optional) --' }, ...ledgerOptions],
    [ledgerOptions]
  );

  const deductionCommissionLedgerOptions = useMemo(
    () =>
      ledgers
        .filter((l) => {
          if (l.isActive === false || isCashOrBank(l)) return false;
          const nature = (l.accountGroup?.natureOfGroup || '').trim().toLowerCase();
          const accType = (l.accountType || '').trim().toLowerCase();
          return (
            ['income', 'expenses', 'expense'].includes(nature) ||
            ['income', 'expenses', 'expense'].includes(accType) ||
            !nature
          );
        })
        .map((l) => {
          const nature = (l.accountGroup?.natureOfGroup || l.accountType || '').trim().toLowerCase();
          const isInc = nature === 'income';
          return {
            value: l.ledgerID,
            label: `${l.ledgerID} - ${l.ledgerName}`,
            subLabel: l.accountGroup?.groupName ? `गट: ${l.accountGroup.groupName}` : undefined,
            badge: isInc ? 'उत्पन्न (Income)' : 'कमिशन खर्च वसुली (Expense)',
            badgeColor: isInc
              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
              : 'bg-amber-50 text-amber-800 border-amber-300'
          };
        }),
    [ledgers]
  );

  // KPI Calculations
  const activeCount = schemes.filter(s => s.status === 'Active').length;
  const avgInterestRate = schemes.length > 0 
    ? (schemes.reduce((acc, s) => acc + (s.interestRate || 0), 0) / schemes.length).toFixed(2)
    : '0.00';
  const mappedLedgersCount = schemes.filter(s => s.pigmyLiabilityLedgerID && s.pigmyLiabilityLedgerID > 0).length;

  const labelClass = "block text-[11px] font-bold text-gray-700 mb-0.5";
  const inputClass = "w-full text-[11px] border border-gray-300 rounded-sm px-2 py-1 focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none bg-white text-gray-900 font-medium transition duration-150 h-[28px]";

  return (
    <div
      className="p-3 sm:p-4 w-full min-h-screen flex flex-col text-[11px] font-sans"
      style={{
        background:
          'linear-gradient(135deg, #FDF2EE 0%, #FFFBF7 45%, #FEF3E2 100%)',
      }}
    >
      <div className="max-w-[1640px] mx-auto w-full space-y-3">
      {/* Aurora Sapphire Header Banner */}
      <div
        className="px-4 py-3 rounded-2xl shadow-[0_8px_24px_rgba(124,36,24,0.18)] text-white flex flex-wrap justify-between items-center gap-2.5"
        style={{
          background:
            'linear-gradient(125deg, #5A1A14 0%, #7C2418 46%, #B44814 82%, #B44814 100%)',
        }}
      >
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center text-amber-200 shadow-xs shrink-0">
            <Coins size={18} className="stroke-[2.4]" />
          </div>
          <div>
            <h1 className="text-sm sm:text-base font-extrabold tracking-tight flex items-center gap-2 flex-wrap">
              <span>पिग्मी योजना मास्टर</span>
              <span className="text-[11px] font-semibold text-amber-200 font-mono hidden sm:inline">(Pigmy Scheme Master)</span>
              {isEditMode && (
                <span className="bg-amber-400 text-slate-950 text-[10px] font-black px-2 py-0.5 rounded-full shadow-xs animate-pulse">
                  ✏️ संपादन चालू (#{formData.schemeCode})
                </span>
              )}
            </h1>
            <p className="text-[11px] text-amber-100/90 font-medium">
              नवीन पिग्मी योजना तयार करा, व्याजदर, मुदत, एजंट कमिशन व जनरल लेजर खाते मॅपिंग व्यवस्थापन
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          {isEditMode && (
            <button
              type="button"
              onClick={() => resetForm()}
              className="px-3 py-1 bg-white/15 hover:bg-white/25 text-white border border-white/30 rounded-full text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer"
              title="संपादन रद्द करा"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>संपादन रद्द करा</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => resetForm()}
            className="px-3 py-1 bg-white/15 hover:bg-white/25 text-white border border-white/30 rounded-full text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer"
            title="नवीन फॉर्म रिकामा करा"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>नवीन योजना</span>
          </button>

          {/* VIEW LIST BUTTON -> Opens Pop-up List Modal */}
          <button
            type="button"
            onClick={() => {
              fetchSchemesAndLedgers();
              setShowListModal(true);
            }}
            className="px-3.5 py-1.5 bg-white text-[#5A1A14] hover:bg-amber-50 rounded-full text-xs font-extrabold flex items-center gap-1.5 transition-all shadow-sm cursor-pointer"
            title="सर्व पिग्मी योजना यादी पॉप-अप मध्ये पहा"
          >
            <Layers className="w-3.5 h-3.5 text-[#B44814]" />
            <span>नोंदवलेली योजना यादी ({schemes.length})</span>
          </button>

          {onClose && <CbsFormCloseButton onClose={onClose} variant="dark" />}
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
        <div className="bg-white/95 backdrop-blur-md p-3 rounded-xl border border-amber-200/75 shadow-2xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl text-white flex items-center justify-center shadow-xs shrink-0" style={{ background: 'linear-gradient(135deg, #D97706 0%, #B44814 100%)' }}>
            <Coins className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">एकूण पिग्मी योजना</div>
            <div className="text-sm font-black text-[#5A1A14]">{schemes.length}</div>
          </div>
        </div>

        <div className="bg-white/95 backdrop-blur-md p-3 rounded-xl border border-amber-200/75 shadow-2xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl text-white flex items-center justify-center shadow-xs shrink-0" style={{ background: 'linear-gradient(135deg, #4ADE80 0%, #16A34A 100%)' }}>
            <CheckCircle className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">सक्रिय योजना (Active)</div>
            <div className="text-sm font-black text-emerald-800">{activeCount}</div>
          </div>
        </div>

        <div className="bg-white/95 backdrop-blur-md p-3 rounded-xl border border-amber-200/75 shadow-2xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl text-white flex items-center justify-center shadow-xs shrink-0" style={{ background: 'linear-gradient(135deg, #A78BFA 0%, #7C3AED 100%)' }}>
            <Percent className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">सरासरी व्याजदर (% Avg)</div>
            <div className="text-sm font-black text-[#4A1410]">{avgInterestRate}% p.a.</div>
          </div>
        </div>

        <div className="bg-white/95 backdrop-blur-md p-3 rounded-xl border border-amber-200/75 shadow-2xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl text-white flex items-center justify-center shadow-xs shrink-0" style={{ background: 'linear-gradient(135deg, #FBBF24 0%, #D97706 100%)' }}>
            <BookOpen className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">मॅप्ड खातावणी खाती</div>
            <div className="text-sm font-black text-amber-800">{mappedLedgersCount}</div>
          </div>
        </div>
      </div>

      {/* Alert Messages */}
      {error && (
        <div className="p-2.5 bg-rose-50 border border-rose-300 text-rose-800 rounded-xl flex items-center gap-2 text-xs font-bold shadow-2xs">
          <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError('')} className="font-bold text-gray-400 hover:text-gray-600 text-sm cursor-pointer">×</button>
        </div>
      )}

      {/* MAIN SINGLE UNIFIED FORM */}
      <div 
        ref={formContainerRef}
        className={`bg-white/95 backdrop-blur-md p-4 rounded-2xl shadow-[0_8px_28px_rgba(124,36,24,0.09)] border space-y-3.5 transition-all duration-300 ${
          isEditMode ? 'border-[#B44814] ring-2 ring-[#B44814]/20 bg-amber-50/20' : 'border-amber-200/75'
        }`}
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          
          {/* Section 1: Basic Scheme Info */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1.5">
              <Calendar className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">१. मूलभूत योजना माहिती (Basic Details)</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2.5">
              <div className="lg:col-span-2">
                <label className={labelClass}>लागू व्याप्ती (Applicability Scope) <span className="text-red-500">*</span></label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={formData.isGlobal ? 'GLOBAL' : 'BRANCH'}
                    onChange={(e) => {
                      const isGlob = e.target.value === 'GLOBAL';
                      setFormData((prev) => ({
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
                      onChange={(e) => setFormData((prev) => ({ ...prev, branchID: parseInt(e.target.value, 10) || null }))}
                      className={`${inputClass} font-semibold bg-white border-purple-300 text-purple-900 min-w-[110px]`}
                      required={!formData.isGlobal}
                    >
                      <option value="">-- शाखा निवडा --</option>
                      {branches.map((b: any) => (
                        <option key={b.branchID} value={b.branchID}>
                          {b.branchName}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              <div className="lg:col-span-1">
                <div className="flex items-center justify-between mb-0.5">
                  <label className={labelClass}>
                    योजना कोड <span className="text-red-500">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setAllowManualCode(!allowManualCode)}
                    className="text-[9px] text-primary hover:underline font-bold cursor-pointer bg-primary/10 px-1 rounded border border-primary/20"
                    title={allowManualCode ? 'ऑटो जनरेट लॉक करा' : 'मॅन्युअली बदला'}
                  >
                    {allowManualCode ? 'ऑटो लॉक' : 'बदला'}
                  </button>
                </div>
                <input
                  type="text"
                  required
                  readOnly={!allowManualCode}
                  placeholder="उदा. PGS001"
                  value={formData.schemeCode}
                  onChange={(e) => setFormData({ ...formData, schemeCode: e.target.value.toUpperCase() })}
                  className={`${inputClass} font-mono font-bold ${
                    allowManualCode ? 'bg-amber-50 text-amber-900 border-amber-400' : 'bg-slate-100 text-primary cursor-not-allowed'
                  }`}
                />
              </div>

              <div className="sm:col-span-2 md:col-span-2 lg:col-span-2">
                <label className={labelClass}>
                  योजनेचे नाव (Scheme Name) <span className="text-red-500">*</span>
                </label>
                <input
                  ref={schemeNameInputRef}
                  type="text"
                  required
                  placeholder="उदा. डेली डबल्स पिग्मी 12M"
                  value={formData.schemeName}
                  onChange={(e) => setFormData({ ...formData, schemeName: e.target.value })}
                  className={`${inputClass} ${isEditMode ? 'border-primary bg-amber-50/40 font-semibold' : ''}`}
                />
              </div>

              <div className="lg:col-span-1">
                <label className={labelClass}>व्याजाचे दिवस (Days)</label>
                <input
                  type="number"
                  placeholder="365"
                  value={formData.interestDays}
                  onChange={(e) => setFormData({ ...formData, interestDays: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>

              <div className="lg:col-span-1">
                <label className={labelClass}>
                  व्याज आकारणी पद्धत <span className="text-red-500">*</span>
                </label>
                <select
                  required
                  value={formData.interestCalculationMethod}
                  onChange={(e) => setFormData({ ...formData, interestCalculationMethod: e.target.value })}
                  className={`${inputClass} font-mono ${!formData.interestCalculationMethod ? 'border-amber-400 bg-amber-50/50 text-amber-900' : ''}`}
                >
                  <option value="">-- आकारणी निवडा * --</option>
                  <option value="Daily Balance Product (दैनिक शिल्लक प्रॉडक्ट)">Daily Balance Product (दैनिक शिल्लक प्रॉडक्ट)</option>
                  <option value="Monthly Minimum Balance (मासिक किमान शिल्लक)">Monthly Minimum Balance (मासिक किमान शिल्लक)</option>
                  <option value="Simple Pro-Rata Days (प्रत्यक्ष दिवसांनुसार सरळव्याज)">Simple Pro-Rata Days (प्रत्यक्ष दिवसांनुसार सरळव्याज)</option>
                  <option value="Flat (फ्लॅट)">Flat (फ्लॅट स्लॅब टक्केवारी)</option>
                  {formData.interestCalculationMethod === 'Daily Reducing (दैनिक घटती)' && (
                    <option value="Daily Reducing (दैनिक घटती)">Daily Reducing / दैनिक शिल्लक (Legacy)</option>
                  )}
                  {formData.interestCalculationMethod === 'Reducing (घटती पद्धत)' && (
                    <option value="Reducing (घटती पद्धत)">Reducing / दैनिक शिल्लक (Legacy)</option>
                  )}
                </select>
              </div>

              <div className="lg:col-span-1">
                <label className={labelClass}>
                  पोस्टिंग वारंवारता <span className="text-red-500">*</span>
                </label>
                <select
                  required
                  value={formData.interestPostingFrequency}
                  onChange={(e) => setFormData({ ...formData, interestPostingFrequency: e.target.value })}
                  className={`${inputClass} font-bold ${!formData.interestPostingFrequency ? 'border-amber-400 bg-amber-50/50 text-amber-900' : 'text-gray-900'}`}
                >
                  <option value="">-- वारंवारता निवडा * --</option>
                  <option value="Monthly">मासिक (Monthly - दरमहा)</option>
                  <option value="Quarterly">त्रैमासिक (Quarterly)</option>
                  <option value="Half-Yearly">अर्धवार्षिक (Half-Yearly)</option>
                  <option value="Yearly">वार्षिक (Yearly - ३१ मार्च)</option>
                  <option value="At Maturity">मुदतीअखेर (At Maturity)</option>
                </select>
              </div>

              <div className="lg:col-span-1">
                <label className={labelClass}>योजना स्थिती (Status)</label>
                <select
                  value={formData.status}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                  className={`${inputClass} font-bold`}
                >
                  <option value="Active">सक्रिय (Active)</option>
                  <option value="Inactive">बंद (Inactive)</option>
                </select>
              </div>
            </div>

            {/* Interest Posting Method Setting (Capitalize vs Provision) */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center bg-[#FFFBF7] border border-amber-200/80 rounded-sm p-2.5">
              <div className="md:col-span-5">
                <label className={labelClass}>
                  व्याज पोस्टिंग पद्धत (Interest Posting Method) <span className="text-red-500">*</span>
                </label>
                <select
                  value={formData.interestPostingMethod}
                  onChange={(e) => setFormData({ ...formData, interestPostingMethod: e.target.value })}
                  className={`${inputClass} font-bold text-[#5A1A14] border-amber-300`}
                >
                  <option value="CapitalizeToPrincipal">मुद्दलात जमा करणे (Capitalize to Principal)</option>
                  <option value="ProvisionToPayable">देणे व्याज तरतूद करणे (Provision / Interest Payable)</option>
                </select>
              </div>
              <div className="md:col-span-7 text-[10.5px] leading-snug">
                {formData.interestPostingMethod === 'ProvisionToPayable' ? (
                  <div className="bg-amber-50 border border-amber-300 text-amber-950 rounded px-2.5 py-1.5 font-medium">
                    <span className="font-bold text-amber-900">📌 देणे व्याज तरतूद (Provision):</span>{' '}
                    व्याज पोस्टिंगच्या वेळी <strong>Dr व्याज खर्च / Cr देणे व्याज तरतूद खाते</strong> अशी नोंद होईल. ग्राहकाची पिग्मी मुद्दल शिल्लक वाढणार नाही; खाते बंद करताना तरतूद केलेले व्याज आपोआप अदा केले जाईल. (खाली क्र. ३ देणे व्याज तरतूद लेजर मॅप करणे आवश्यक आहे.)
                  </div>
                ) : (
                  <div className="bg-emerald-50 border border-emerald-200 text-emerald-950 rounded px-2.5 py-1.5 font-medium">
                    <span className="font-bold text-emerald-900">📌 मुद्दलात जमा (Capitalize):</span>{' '}
                    व्याज पोस्टिंगच्या वेळी <strong>Dr व्याज खर्च / Cr पिग्मी ठेव देयता खाते</strong> अशी नोंद होईल व व्याज थेट ग्राहकाच्या पिग्मी खात्याच्या शिलकीत जमा होईल.
                  </div>
                )}
              </div>
            </div>

            {/* Tenor & Return Slabs Matrix - Dynamic Slabs with Month Selection */}
            {useMemo(() => (
            <div className="mt-3 pt-3 border-t-2 border-primary/20 space-y-2.5">
              <div className="p-2.5 bg-gradient-to-r from-[#FDF2EE] to-[#FEF3E2] border border-amber-200 rounded-sm">
                <div className="flex items-center gap-1.5 font-bold text-xs text-[#4A1410]">
                  <Layers className="w-4 h-4 text-primary" />
                  <span>कालावधीनुसार परतावा व दंड स्लॅब्स (Dynamic Return & Penalty Slabs)</span>
                  <span className="bg-primary text-white text-[10px] px-2 py-0.5 rounded-full font-mono">
                    {slabs.length} स्लॅब्स
                  </span>
                  <span className="bg-emerald-100 text-emerald-800 text-[10px] px-2 py-0.5 rounded-full font-bold border border-emerald-300">
                    कमाल मुदत: {Math.max(...slabs.map((s) => Number(s.toDays) || 0))} दिवस
                  </span>
                </div>
                <p className="text-[10px] text-[#7C2418] mt-0.5 font-medium">
                  पिग्मी योजनेसाठी हवे तेवढे स्लॅब जोडा आणि कालावधी (दिवस) निवडा. ग्राहकाने मुदतपूर्व पैसे काढल्यास (Partial Return) किंवा खाते बंद केल्यास कालावधीनुसार व्याज अथवा दंड कपात आकारली जाईल.
                </p>
              </div>

              {/* Slabs Table */}
              <div className="overflow-x-auto border border-gray-200 rounded-sm shadow-xs bg-white">
                <table className="w-full text-left border-collapse text-[11px] leading-tight">
                  <thead className="bg-[#5A1A14] text-amber-50 font-bold border-b border-amber-400/30 text-[11px]">
                    <tr>
                      <th className="px-2 py-1.5 text-center w-14 border-r border-amber-400/25 whitespace-nowrap">#</th>
                      <th className="px-2 py-1.5 text-center border-r border-amber-400/25 w-36 whitespace-nowrap">
                        कालावधी (दिवस)
                      </th>
                      <th className="px-2 py-1.5 text-center border-r border-amber-400/25 w-28 whitespace-nowrap">
                        व्याजदर (% p.a.)
                      </th>
                      <th className="px-2 py-1.5 text-center border-r border-amber-400/25 w-28 whitespace-nowrap">
                        दंड दर (% Penalty)
                      </th>
                      <th className="px-2 py-1.5 text-left border-r border-amber-400/25 whitespace-nowrap">
                        नियम शेरा / वर्णन (Policy Note)
                      </th>
                      <th className="px-2 py-1.5 text-center w-36 border-r border-amber-400/25 whitespace-nowrap">
                        परतावा प्रकार (Outcome)
                      </th>
                      <th className="px-2 py-1.5 text-center w-12 whitespace-nowrap">
                        कृती
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100 text-[11px]">
                    {slabs.map((slab, index) => {
                      const isPenalty = (Number(slab.penaltyRate) || 0) > 0;
                      const isInterest = (Number(slab.interestRate) || 0) > 0;
                      return (
                        <tr key={index} className="hover:bg-amber-50/30 transition-colors">
                          <td className="px-2 py-1 text-center font-bold text-gray-600 border-r border-gray-200 whitespace-nowrap align-middle">
                            स्लॅब {index + 1}
                          </td>
                          <td className="px-2 py-1 border-r border-gray-200 text-center align-middle">
                            <div className="flex items-center justify-center gap-1 font-mono text-[11px]">
                              <span className="bg-slate-100 text-gray-700 px-1.5 py-0.5 rounded font-bold border border-gray-300" title="सुरुवातीचा दिवस (Start Day)">
                                {slab.fromDays}
                              </span>
                              <span className="text-[10px] text-gray-500 font-bold ml-0.5">D</span>
                              <span className="text-gray-400 font-bold">ते</span>
                              <div className="inline-flex items-center">
                                <input
                                  type="number"
                                  min={Number(slab.fromDays) + 1}
                                  max={36500}
                                  value={slab.toDays}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) => handletoDaysChange(index, e.target.value)}
                                  onBlur={() => handletoDaysBlur(index)}
                                  className="w-14 text-center font-mono font-black border border-primary/50 bg-primary/5 rounded px-1 py-0.5 text-[11px] focus:ring-1 focus:ring-primary focus:bg-white text-primary"
                                  title="या स्लॅबचा शेवटचा दिवस (To Days) प्रविष्ट करा"
                                />
                                <span className="ml-1 text-[10px] text-gray-500 font-bold">D</span>
                              </div>
                            </div>
                          </td>
                          <td className="px-2 py-1 border-r border-gray-200 align-middle">
                            <div className="relative">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={slab.interestRate}
                                onFocus={(e) => e.target.select()}
                                onChange={(e) => handleSlabChange(index, 'interestRate', e.target.value)}
                                onBlur={() => handleSlabBlur(index, 'interestRate')}
                                className={`w-full text-center font-mono font-bold border rounded px-1.5 py-0.5 text-[11px] focus:ring-1 focus:ring-primary ${
                                  isInterest ? 'text-emerald-700 bg-emerald-50/40 border-emerald-300' : 'border-gray-300 text-gray-700'
                                }`}
                              />
                            </div>
                          </td>
                          <td className="px-2 py-1 border-r border-gray-200 align-middle">
                            <div className="relative">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={slab.penaltyRate}
                                onFocus={(e) => e.target.select()}
                                onChange={(e) => handleSlabChange(index, 'penaltyRate', e.target.value)}
                                onBlur={() => handleSlabBlur(index, 'penaltyRate')}
                                className={`w-full text-center font-mono font-bold border rounded px-1.5 py-0.5 text-[11px] focus:ring-1 focus:ring-rose-500 ${
                                  isPenalty ? 'text-rose-700 bg-rose-50/40 border-rose-300' : 'border-gray-300 text-gray-700'
                                }`}
                              />
                            </div>
                          </td>
                          <td className="px-2 py-1 border-r border-gray-200 align-middle">
                            <input
                              type="text"
                              value={slab.slabDescription || ''}
                              onChange={(e) => handleSlabChange(index, 'slabDescription', e.target.value)}
                              placeholder="उदा. ० ते ३ दिवस दंड आकारणी"
                              className="w-full border border-gray-300 rounded px-2 py-0.5 text-[11px] text-gray-800 focus:ring-1 focus:ring-primary focus:border-primary"
                            />
                          </td>
                          <td className="px-2 py-1 text-center whitespace-nowrap border-r border-gray-200 align-middle">
                            {isPenalty ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                                🔴 {slab.penaltyRate}% दंड कपात
                              </span>
                            ) : isInterest ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                🟢 +{slab.interestRate}% व्याज परतावा
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">
                                ⚪ केवळ मुद्दल (No Penalty)
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1 text-center align-middle">
                            <button
                              type="button"
                              onClick={() => handleDeleteSlab(index)}
                              disabled={slabs.length <= 1}
                              className="p-1 text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded border border-rose-200 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                              title={slabs.length <= 1 ? 'किमान १ स्लॅब आवश्यक' : `स्लॅब #${index + 1} हटवा`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Bottom Add Slab Bar */}
              <div className="flex flex-wrap justify-between items-center px-2.5 py-1.5 bg-slate-50 border border-gray-200 rounded-sm">
                <button
                  type="button"
                  onClick={handleAddSlab}
                  className="px-3 py-1 bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-300 rounded text-[11px] font-bold shadow-2xs flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span>+ नवीन स्लॅब जोडा (Add Next Slab)</span>
                </button>
                <span className="text-[10px] text-gray-500 font-medium">
                  💡 स्लॅबचा शेवटचा दिवस बदलल्यास पुढील स्लॅबचा सुरुवातीचा दिवस (+१) आपोआप जोडला जातो (No Gaps / No Overlaps).
                </span>
              </div>

            </div>
            ), [slabs])}
          </div>

          {/* Section 2: GL Ledger Mappings */}
          <div className="bg-primary/5 p-3.5 rounded-sm border border-primary/20 space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-primary/20 pb-1.5">
              <BookOpen className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">२. कोर बँकिंग खातावणी लेजर खाते मॅपिंग (GL Ledger Mappings)</h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  १. पिग्मी ठेव देयता खाते (Pigmy Deposit Liability Ledger) <span className="text-red-500">*</span>
                </label>
                <SearchableSelect
                  name="pigmyLiabilityLedgerID"
                  value={formData.pigmyLiabilityLedgerID || ''}
                  onChange={(e) => setFormData({ ...formData, pigmyLiabilityLedgerID: Number(e.target.value) || 0 })}
                  options={ledgerOptions}
                  placeholder="-- पिग्मी ठेव देयता लेजर निवडा * --"
                />
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  पिग्मी जमा रकमेची मुख्य देयता (Liability) नोंद.
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  २. पिग्मी व्याज खर्च खाते (Pigmy Interest Expense Ledger) <span className="text-red-500">*</span>
                </label>
                <SearchableSelect
                  name="interestExpenseLedgerID"
                  value={formData.interestExpenseLedgerID || ''}
                  onChange={(e) => setFormData({ ...formData, interestExpenseLedgerID: Number(e.target.value) || 0 })}
                  options={ledgerOptions}
                  placeholder="-- पिग्मी ठेवीवरील व्याज खर्च लेजर निवडा * --"
                />
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  नफा-तोटा खात्याशी संलग्न व्याज खर्च खाते (विड्रॉल व क्लोजरच्या वेळी आपोआप वापरले जाते).
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  ३. पिग्मी देणे व्याज तरतूद खाते (Pigmy Interest Payable Ledger —{' '}
                  {formData.interestPostingMethod === 'ProvisionToPayable' ? (
                    <span className="text-red-600">अनिवार्य *</span>
                  ) : (
                    'ऐच्छिक'
                  )}
                  )
                </label>
                <SearchableSelect
                  name="interestPayableLedgerID"
                  value={formData.interestPayableLedgerID}
                  onChange={(e) => setFormData({ ...formData, interestPayableLedgerID: Number(e.target.value) || 0 })}
                  options={optionalLedgerOptions}
                  placeholder="-- देणे पिग्मी व्याज तरतूद खाते निवडा --"
                />
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  {formData.interestPostingMethod === 'ProvisionToPayable'
                    ? 'देणे व्याज तरतूद पद्धतीसाठी व्याज पोस्टिंग या खात्यावर जमा (Cr) व खाते बंद करताना यातून नावे (Dr) केले जाते.'
                    : 'साचलेले देय व्याज (Provision) असल्यास आपोआप यातून नावे टाकले जाते.'}
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  ४. पिग्मी एजंट कमिशन खर्च खाते (Agent Commission Expense Ledger)
                </label>
                <SearchableSelect
                  name="commissionExpenseLedgerID"
                  value={formData.commissionExpenseLedgerID}
                  onChange={(e) => setFormData({ ...formData, commissionExpenseLedgerID: Number(e.target.value) || 0 })}
                  options={optionalLedgerOptions}
                  placeholder="-- पिग्मी एजंट कमिशन खर्च लेजर निवडा --"
                />
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  पिग्मी एजंटला दिलेल्या कमिशनचा खर्च नोंद.
                </span>
              </div>

              <div className="md:col-span-2 bg-rose-50/50 p-2.5 rounded border border-rose-200">
                <label className="block text-[11px] font-bold text-rose-900 mb-0.5">
                  ५. पिग्मी विड्रॉल कमिशन कपात / मुदतपूर्व दंड वसुली खाते (Commission Deduction / Penalty Credit GL){' '}
                  {slabs.some((s) => (Number(s.penaltyRate) || 0) > 0) && <span className="text-red-600">*</span>}
                </label>
                <SearchableSelect
                  name="prematureDeductionLedgerID"
                  value={formData.prematureDeductionLedgerID || ''}
                  onChange={(e) => setFormData({ ...formData, prematureDeductionLedgerID: Number(e.target.value) || 0 })}
                  options={deductionCommissionLedgerOptions}
                  placeholder="-- पिग्मी कमिशन कपात / मुदतपूर्व दंड उत्पन्न किंवा वसुली लेजर निवडा --"
                />
                <span className="text-[10px] text-rose-800 block mt-1 font-medium">
                  महत्त्वाचे: 'पिग्मी विड्रॉल व खाते बंद' स्क्रीनवरून ग्राहकाकडून कापलेली कमिशन/दंड रक्कम कोणत्याही मॅन्युअल निवडीशिवाय थेट याच योजनेत मॅप केलेल्या जी.एल. खात्यावर जमा (Cr) होईल.
                </span>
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
              <span>{saving ? 'जतन होत आहे...' : isEditMode ? 'बदल सेव्ह करा (Update)' : 'योजना सेव्ह करा (Save Scheme)'}</span>
            </button>
          </div>

        </form>
      </div>

      {/* ========================================================================= */}
      {/* POP-UP MODAL: SAVED PIGMY SCHEMES LIST                                   */}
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
                <Coins className="w-5 h-5 text-amber-200" />
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <span>नोंदवलेली पिग्मी योजना यादी (Saved Pigmy Schemes List)</span>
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
                  placeholder="योजना कोड किंवा नाव शोधा..." 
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
                      <th className="text-center whitespace-nowrap">मुदत</th>
                      <th className="text-right whitespace-nowrap">व्याजदर (%)</th>
                      <th className="text-center whitespace-nowrap">गणना / पोस्टिंग</th>
                      <th className="text-center whitespace-nowrap">स्लॅब्स</th>
                      <th className="text-left whitespace-nowrap">देयता खाते (GL)</th>
                      <th className="text-left whitespace-nowrap">कपात खाते (GL)</th>
                      <th className="text-center whitespace-nowrap">स्थिती</th>
                      <th className="text-center whitespace-nowrap">कृती</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSchemes.map((s, idx) => {
                      const schemeId = getSchemeId(s);
                      return (
                        <tr key={schemeId}>
                          <td className="text-center font-mono text-[#7A5045] whitespace-nowrap">{idx + 1}</td>
                          <td className="text-center font-bold text-[#7C2418] font-mono whitespace-nowrap">{s.schemeCode || schemeId}</td>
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
                          <td className="text-center font-mono text-[#5A1A14] whitespace-nowrap">
                            {s.tenureDays || (s.durationMonths > 60 ? s.durationMonths : s.durationMonths * 30)} दिवस ({s.durationMonths > 60 ? Math.round(s.durationMonths / 30) : s.durationMonths} म.)
                          </td>
                          <td className="text-right font-bold text-emerald-700 font-mono whitespace-nowrap">{s.interestRate}%</td>
                          <td className="text-center text-[#5A1A14] whitespace-nowrap">
                            <div>
                              {s.interestCalculationMethod || 'Flat'}{s.interestPostingFrequency ? ` • ${s.interestPostingFrequency}` : ''}
                            </div>
                            <span
                              className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-bold border ${
                                s.interestPostingMethod === 'ProvisionToPayable'
                                  ? 'bg-amber-50 text-amber-900 border-amber-300'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              }`}
                            >
                              {s.interestPostingMethod === 'ProvisionToPayable' ? 'देणे व्याज तरतूद' : 'मुद्दलात जमा'}
                            </span>
                          </td>
                          <td className="text-center whitespace-nowrap">
                            {s.slabs && s.slabs.length > 0 ? (
                              <span
                                className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-50 text-[#9A3412] border border-amber-300 rounded"
                                title={s.slabs.map((sl) => `${sl.fromDays}-${sl.toDays}D: व्याज=${sl.interestRate}%, दंड=${sl.penaltyRate}%`).join(' | ')}
                              >
                                📊 {s.slabs.length}
                              </span>
                            ) : (
                              <span className="text-[#8C6858]">-</span>
                            )}
                          </td>
                          <td className="text-left whitespace-nowrap">
                            {s.pigmyLiabilityLedger?.ledgerName ? (
                              <span className="bg-[#FDF4EF] text-[#7C2418] px-1.5 py-0.5 rounded border border-amber-300/70 font-semibold" title={s.pigmyLiabilityLedger.ledgerName}>
                                {s.pigmyLiabilityLedger.ledgerName}
                              </span>
                            ) : (
                              <span className="text-[#8C6858] italic">मॅप केलेले नाही</span>
                            )}
                          </td>
                          <td className="text-left whitespace-nowrap">
                            {s.prematureDeductionLedger?.ledgerName ? (
                              <span className="bg-rose-50 text-rose-800 px-1.5 py-0.5 rounded border border-rose-200 font-semibold text-[10px]">
                                {s.prematureDeductionLedger.ledgerName}
                              </span>
                            ) : (
                              <span className="text-[#8C6858]">-</span>
                            )}
                          </td>
                          <td className="text-center whitespace-nowrap">
                            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                              s.status === 'Active' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-rose-100 text-rose-800 border border-rose-300'
                            }`}>
                              {s.status === 'Active' ? 'Active' : 'Inactive'}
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
                                onClick={() => handleDeleteClick(s)} 
                                className="px-1.5 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 rounded text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer"
                                title="योजना डिलीट करा (Delete)"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>बाद</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredSchemes.length === 0 && (
                      <tr>
                        <td colSpan={11} className="px-6 py-10 text-center text-[#8C6858] font-bold">
                          कोणतीही पिग्मी योजना सापडली नाही.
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

      {/* Delete Dependency Modal */}
      {deleteDependencyModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-3">
          <div className="bg-white rounded-md shadow-xl border border-gray-300 max-w-md w-full p-4 space-y-3">
            <div className="flex items-center gap-2 text-rose-700 font-bold text-sm border-b pb-2">
              <AlertTriangle size={18} />
              <span>योजना डिलीट करता येणार नाही (Dependency Alert)</span>
            </div>
            <p className="text-xs text-gray-700 leading-relaxed">
              {deleteDependencyModal.message}
            </p>
            <div className="bg-rose-50 border border-rose-200 rounded p-2 text-[11px] text-rose-900 font-bold">
              सक्रिय खाती: {deleteDependencyModal.accountsCount}
            </div>
            <div className="flex justify-end pt-2 border-t">
              <button
                type="button"
                onClick={() => setDeleteDependencyModal(null)}
                className="px-4 py-1.5 bg-primary text-white font-bold rounded-sm text-xs"
              >
                समजले (OK)
              </button>
            </div>
          </div>
        </div>
      )}

      </div>

      <OpeningBalanceSaveSuccessModal
        data={saveSuccessModal}
        onClose={() => setSaveSuccessModal(null)}
      />
    </div>
  );
}
