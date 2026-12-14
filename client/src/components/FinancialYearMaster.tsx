import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import {
  Calendar, Lock, Unlock, RefreshCw, ArrowRightLeft,
  CheckCircle2, ShieldAlert, TrendingUp, Layers, Plus, Edit3, Trash2, RotateCcw, CheckSquare
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getCachedMasterData, invalidateApiCache, setCachedMasterData } from '../utils/apiCache';
import CbsDateInput from './common/CbsDateInput';

interface FinancialYear {
  financialYearID: number;
  yearCode: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  isClosed: boolean;
}

interface CandidatePlLedger {
  ledgerID: number;
  ledgerCode?: string;
  ledgerName: string;
}

interface YearEndPreview {
  sourceFinancialYearID: number;
  sourceYearCode: string;
  sourceStartDate: string;
  sourceEndDate: string;
  isSourceClosed: boolean;
  nextFinancialYearID?: number | null;
  nextYearCode: string;
  nextStartDate: string;
  nextEndDate: string;
  nextYearAlreadyExists: boolean;
  pendingVouchersCount: number;
  totalBranches: number;
  carriedLedgerCount: number;
  totalIncome: number;
  totalExpense: number;
  netProfit: number;
  defaultProfitLossLedgerID: number;
  defaultProfitLossLedgerName: string;
  candidateProfitLossLedgers: CandidatePlLedger[];
}

const formatDisplayDate = (dateVal?: string | null): string => {
  if (!dateVal) return '—';
  const str = dateVal.split('T')[0];
  const parts = str.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return new Date(dateVal).toLocaleDateString('en-GB');
};

const normalizeFinancialYears = (raw: any, fallbackUser?: any): FinancialYear[] => {
  let parsed = raw;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      parsed = [];
    }
  }
  const arr = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.value)
    ? parsed.value
    : [];

  const mapped: FinancialYear[] = arr
    .filter((item: any) => item && typeof item === 'object')
    .map((item: any) => ({
      financialYearID: Number(item.financialYearID ?? item.FinancialYearID ?? item.financialYearId ?? 1),
      yearCode: String(item.yearCode ?? item.YearCode ?? '2026-2027'),
      startDate: String(item.startDate ?? item.StartDate ?? '2026-04-01'),
      endDate: String(item.endDate ?? item.EndDate ?? '2027-03-31'),
      isActive: Boolean(item.isActive ?? item.IsActive ?? false),
      isClosed: Boolean(item.isClosed ?? item.IsClosed ?? false)
    }));

  if (mapped.length > 0) {
    return mapped;
  }

  // Fallback to current logged-in user's financial year if cache/response was unexpectedly empty
  if (fallbackUser?.financialYearCode) {
    const code = String(fallbackUser.financialYearCode);
    const match = code.match(/^(\d{4})\D+(\d{2,4})$/);
    const startYear = match ? Number(match[1]) : 2026;
    const endYear = startYear + 1;
    return [
      {
        financialYearID: Number(fallbackUser.financialYearID || 1),
        yearCode: code,
        startDate: `${startYear}-04-01`,
        endDate: `${endYear}-03-31`,
        isActive: true,
        isClosed: false
      }
    ];
  }

  return [];
};

export default function FinancialYearMaster() {
  const { user, updateFinancialYear } = useAuth();
  const [years, setYears] = useState<FinancialYear[]>(() =>
    normalizeFinancialYears(getCachedMasterData<any>('/api/FinancialYears'), user)
  );
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showForm, setShowForm] = useState<boolean>(false);
  const formContainerRef = useRef<HTMLDivElement>(null);
  const wizardRef = useRef<HTMLDivElement>(null);
  const yearCodeInputRef = useRef<HTMLInputElement>(null);

  const [formData, setFormData] = useState({
    yearCode: '',
    startDate: '',
    endDate: '',
    isActive: false,
    isClosed: false
  });

  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Year-End Closing Wizard State
  const [selectedFyForYearEnd, setSelectedFyForYearEnd] = useState<FinancialYear | null>(null);
  const [preview, setPreview] = useState<YearEndPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [selectedPlLedgerId, setSelectedPlLedgerId] = useState<number>(0);
  const [activateTargetYear, setActivateTargetYear] = useState<boolean>(true);
  const [closeSourceYear, setCloseSourceYear] = useState<boolean>(false);
  const [carryingForward, setCarryingForward] = useState(false);
  const [lockingYearId, setLockingYearId] = useState<number | null>(null);
  const [togglingActiveId, setTogglingActiveId] = useState<number | null>(null);

  const API_URL = '/api/FinancialYears';

  useEffect(() => {
    fetchYears();
  }, []);

  const fetchYears = async (forceBypassCache = false) => {
    try {
      if (forceBypassCache) {
        invalidateApiCache(API_URL);
      }
      const res = await axios.get(API_URL);
      const list = normalizeFinancialYears(res.data, user);
      setYears(list);
      if (list.length > 0) {
        setCachedMasterData(API_URL, list);
        const activeOpenFys = list.filter(f => f.isActive && !f.isClosed);
        if (activeOpenFys.length > 0 && user) {
          const currentStillActiveOpen = activeOpenFys.some(f => f.financialYearID === user.financialYearID);
          if (!currentStillActiveOpen) {
            const latestActive = [...activeOpenFys].sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''))[0];
            if (latestActive && (user.financialYearCode !== latestActive.yearCode || user.financialYearID !== latestActive.financialYearID)) {
              updateFinancialYear(latestActive.financialYearID, latestActive.yearCode);
            }
          }
        }
      }
    } catch (error) {
      console.error('Error fetching years', error);
      setYears(prev => (prev.length > 0 ? prev : normalizeFinancialYears([], user)));
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, type, checked, value } = e.target;

    if (type === 'checkbox') {
      if (name === 'isActive') {
        setFormData(prev => ({
          ...prev,
          isActive: checked,
          isClosed: checked ? false : prev.isClosed
        }));
      } else if (name === 'isClosed') {
        setFormData(prev => ({
          ...prev,
          isClosed: checked,
          isActive: checked ? false : prev.isActive
        }));
      }
      return;
    }

    if (name === 'yearCode') {
      const nextForm = { ...formData, yearCode: value };
      // Smart auto-fill: if user types e.g. "2026-2027" or "2027-2028", auto-populate 01/04/YYYY and 31/03/YYYY+1
      const match = value.trim().match(/^(20\d{2})\s*[-/]\s*(20\d{2}|\d{2})$/);
      if (match) {
        const startYr = Number(match[1]);
        const rawEnd = match[2];
        const endYr = rawEnd.length === 2 ? Number(`20${rawEnd}`) : Number(rawEnd);
        if (endYr === startYr + 1 && startYr >= 2000 && endYr <= 2099) {
          nextForm.startDate = `${startYr}-04-01`;
          nextForm.endDate = `${endYr}-03-31`;
        }
      }
      setFormData(nextForm);
      return;
    }

    if (name === 'startDate') {
      const nextForm = { ...formData, startDate: value };
      if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
        const startYr = Number(value.split('-')[0]);
        if (startYr >= 2000 && startYr < 2099) {
          const endYr = startYr + 1;
          if (!nextForm.endDate) {
            nextForm.endDate = `${endYr}-03-31`;
          }
          if (!nextForm.yearCode.trim()) {
            nextForm.yearCode = `${startYr}-${endYr}`;
          }
        }
      }
      setFormData(nextForm);
      return;
    }

    setFormData(prev => ({
      ...prev,
      [name]: value
    }));
  };

  const handleEdit = (year: FinancialYear) => {
    setEditingId(year.financialYearID);
    setShowForm(true);
    setFormData({
      yearCode: year.yearCode,
      startDate: year.startDate ? year.startDate.split('T')[0] : '',
      endDate: year.endDate ? year.endDate.split('T')[0] : '',
      isActive: year.isActive,
      isClosed: year.isClosed
    });
    setStatusMessage(null);

    setTimeout(() => {
      if (formContainerRef.current) {
        formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      if (yearCodeInputRef.current) {
        yearCodeInputRef.current.focus();
        yearCodeInputRef.current.select();
      }
    }, 80);
  };

  const handleOpenNewForm = () => {
    setEditingId(null);
    setFormData({ yearCode: '', startDate: '', endDate: '', isActive: false, isClosed: false });
    setShowForm(true);
    setStatusMessage(null);
    setTimeout(() => {
      yearCodeInputRef.current?.focus();
    }, 80);
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setShowForm(false);
    setFormData({ yearCode: '', startDate: '', endDate: '', isActive: false, isClosed: false });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);

    const cleanCode = formData.yearCode.trim();
    if (!cleanCode) {
      setStatusMessage({ type: 'error', text: 'कृपया आर्थिक वर्षाचा कोड (उदा. 2026-2027) प्रविष्ट करा.' });
      return;
    }
    if (!formData.startDate || !formData.endDate) {
      setStatusMessage({ type: 'error', text: 'कृपया सुरुवात तारीख आणि शेवटची तारीख निवडा.' });
      return;
    }
    if (formData.startDate >= formData.endDate) {
      setStatusMessage({
        type: 'error',
        text: 'सुरुवातीची तारीख (Start Date) ही शेवटच्या तारखेपेक्षा (End Date) लहान असणे आवश्यक आहे.'
      });
      return;
    }
    if (formData.isActive && formData.isClosed) {
      setStatusMessage({
        type: 'error',
        text: 'बंद (Closed) केलेले आर्थिक वर्ष एकाच वेळी सक्रिय (Active) ठेवता येत नाही.'
      });
      return;
    }

    const duplicate = years.find(
      y => y.yearCode.toLowerCase() === cleanCode.toLowerCase() && y.financialYearID !== editingId
    );
    if (duplicate) {
      setStatusMessage({
        type: 'error',
        text: `आर्थिक वर्ष '${cleanCode}' आधीच नोंदवलेले आहे.`
      });
      return;
    }

    if (editingId) {
      const otherActiveOpen = years.some(y => y.isActive && !y.isClosed && y.financialYearID !== editingId);
      if ((!formData.isActive || formData.isClosed) && !otherActiveOpen) {
        setStatusMessage({
          type: 'error',
          text: 'प्रणालीमध्ये किमान एक आर्थिक वर्ष सक्रिय (Active) व चालू असणे आवश्यक आहे.'
        });
        return;
      }
    }

    try {
      const payload = {
        ...formData,
        yearCode: cleanCode,
        ...(editingId ? { financialYearID: editingId } : {})
      };

      if (editingId) {
        await axios.put(`${API_URL}/${editingId}`, payload);
      } else {
        await axios.post(API_URL, payload);
      }

      invalidateApiCache(API_URL);
      await fetchYears(true);
      handleCancelEdit();
      setStatusMessage({
        type: 'success',
        text: editingId ? 'आर्थिक वर्ष यशस्वीरित्या अपडेट झाले!' : 'नवीन आर्थिक वर्ष यशस्वीरित्या सेव्ह झाले!'
      });
    } catch (err: any) {
      console.error('Error saving year', err);
      const errMsg =
        err?.response?.data?.message ||
        err?.response?.data?.Message ||
        (typeof err?.response?.data === 'string' ? err.response.data : '') ||
        'माहिती सेव्ह करणे अयशस्वी झाले.';
      setStatusMessage({
        type: 'error',
        text: `एरर: ${errMsg}`
      });
    }
  };

  const handleDelete = async (id: number) => {
    const target = years.find(y => y.financialYearID === id);
    if (target?.isClosed) {
      setStatusMessage({ type: 'error', text: 'बंद (Closed) केलेले आर्थिक वर्ष डिलीट करता येत नाही.' });
      return;
    }
    if (target?.isActive) {
      setStatusMessage({
        type: 'error',
        text: 'सध्याचे चालू सक्रिय (Active) आर्थिक वर्ष डिलीट करता येत नाही. कृपया आधी दुसरे आर्थिक वर्ष सक्रिय करा.'
      });
      return;
    }

    if (!window.confirm('तुम्हाला खात्री आहे का की हे आर्थिक वर्ष डिलीट करायचे आहे?')) {
      return;
    }
    setStatusMessage(null);
    try {
      await axios.delete(`${API_URL}/${id}`);
      invalidateApiCache(API_URL);
      await fetchYears(true);
      setStatusMessage({ type: 'success', text: 'आर्थिक वर्ष यशस्वीरित्या डिलीट झाले!' });
    } catch (err: any) {
      console.error('Error deleting financial year', err);
      const errMsg =
        err?.response?.data?.message ||
        err?.response?.data?.Message ||
        (typeof err?.response?.data === 'string' ? err.response.data : '') ||
        'डिलीट करणे अयशस्वी झाले.';
      setStatusMessage({ type: 'error', text: `एरर: ${errMsg}` });
    }
  };

  const handleOpenYearEndWizard = async (year: FinancialYear) => {
    setSelectedFyForYearEnd(year);
    setLoadingPreview(true);
    setPreview(null);
    setStatusMessage(null);

    try {
      const res = await axios.get(`${API_URL}/${year.financialYearID}/year-end-preview`);
      const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
      const normalized: YearEndPreview = {
        sourceFinancialYearID: data.sourceFinancialYearID ?? data.SourceFinancialYearID,
        sourceYearCode: data.sourceYearCode ?? data.SourceYearCode,
        sourceStartDate: data.sourceStartDate ?? data.SourceStartDate,
        sourceEndDate: data.sourceEndDate ?? data.SourceEndDate,
        isSourceClosed: Boolean(data.isSourceClosed ?? data.IsSourceClosed),
        nextFinancialYearID: data.nextFinancialYearID ?? data.NextFinancialYearID,
        nextYearCode: data.nextYearCode ?? data.NextYearCode,
        nextStartDate: data.nextStartDate ?? data.NextStartDate,
        nextEndDate: data.nextEndDate ?? data.NextEndDate,
        nextYearAlreadyExists: Boolean(data.nextYearAlreadyExists ?? data.NextYearAlreadyExists),
        pendingVouchersCount: Number(data.pendingVouchersCount ?? data.PendingVouchersCount ?? 0),
        totalBranches: Number(data.totalBranches ?? data.TotalBranches ?? 1),
        carriedLedgerCount: Number(data.carriedLedgerCount ?? data.CarriedLedgerCount ?? 0),
        totalIncome: Number(data.totalIncome ?? data.TotalIncome ?? 0),
        totalExpense: Number(data.totalExpense ?? data.TotalExpense ?? 0),
        netProfit: Number(data.netProfit ?? data.NetProfit ?? 0),
        defaultProfitLossLedgerID: Number(data.defaultProfitLossLedgerID ?? data.DefaultProfitLossLedgerID ?? 0),
        defaultProfitLossLedgerName:
          data.defaultProfitLossLedgerName ?? data.DefaultProfitLossLedgerName ?? 'संचित नफा-तोटा खाते',
        candidateProfitLossLedgers: (
          data.candidateProfitLossLedgers ??
          data.CandidateProfitLossLedgers ??
          []
        ).map((l: any) => ({
          ledgerID: l.ledgerID ?? l.LedgerID,
          ledgerCode: l.ledgerCode ?? l.LedgerCode,
          ledgerName: l.ledgerName ?? l.LedgerName
        }))
      };
      setPreview(normalized);
      setSelectedPlLedgerId(normalized.defaultProfitLossLedgerID || 0);
      setTimeout(() => {
        wizardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 100);
    } catch (err: any) {
      const errMsg =
        err?.response?.data?.message ||
        err?.response?.data?.Message ||
        (typeof err?.response?.data === 'string' ? err.response.data : '') ||
        'वार्षिक अखेर माहिती लोड करताना त्रुटी आली.';
      setStatusMessage({ type: 'error', text: errMsg });
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleCarryForward = async () => {
    if (!preview || !selectedFyForYearEnd) return;
    if (preview.pendingVouchersCount > 0) {
      setStatusMessage({
        type: 'error',
        text: `आर्थिक वर्ष ${preview.sourceYearCode} मध्ये ${preview.pendingVouchersCount} प्रलंबित व्हाउचर्स आहेत. कृपया आधी व्हाउचर्स पास करा.`
      });
      return;
    }

    if (
      !window.confirm(
        `तुम्हाला आर्थिक वर्ष ${preview.sourceYearCode} ची ३१ मार्चची अखेरची शिल्लक व निव्वळ नफा/तोटा पुढील आर्थिक वर्ष ${preview.nextYearCode} च्या १ एप्रिलसाठी पुढे ओढायची (Carry Forward) आहे का?`
      )
    ) {
      return;
    }

    setCarryingForward(true);
    setStatusMessage(null);
    try {
      const res = await axios.post(`${API_URL}/${selectedFyForYearEnd.financialYearID}/carry-forward`, {
        targetFinancialYearID: preview.nextFinancialYearID || null,
        profitLossLedgerID: selectedPlLedgerId > 0 ? selectedPlLedgerId : null,
        activateTargetYear,
        closeSourceYear
      });

      const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
      setStatusMessage({
        type: 'success',
        text:
          data?.message ||
          data?.Message ||
          `आर्थिक वर्ष ${preview.sourceYearCode} ची शिल्लक ${preview.nextYearCode} मध्ये यशस्वीरित्या ट्रान्सफर झाली!`
      });
      invalidateApiCache(API_URL);
      await fetchYears(true);
      await handleOpenYearEndWizard(selectedFyForYearEnd);
    } catch (err: any) {
      const errMsg =
        err?.response?.data?.message ||
        err?.response?.data?.Message ||
        (typeof err?.response?.data === 'string' ? err.response.data : '') ||
        'शिल्लक पुढे ओढताना त्रुटी आली.';
      setStatusMessage({
        type: 'error',
        text: errMsg
      });
    } finally {
      setCarryingForward(false);
    }
  };

  const handleToggleLock = async (year: FinancialYear) => {
    const targetClosed = !year.isClosed;
    const actionLabel = targetClosed ? 'बंद / लॉक (Close & Lock)' : 'पुन्हा उघडणे (Unlock)';

    if (
      !window.confirm(
        `तुम्हाला आर्थिक वर्ष ${year.yearCode} हे ${actionLabel} करायचे आहे का?`
      )
    ) {
      return;
    }

    setLockingYearId(year.financialYearID);
    setStatusMessage(null);
    try {
      const res = await axios.post(`${API_URL}/${year.financialYearID}/toggle-lock`, {
        isClosed: targetClosed,
        activateOnUnlock: !targetClosed,
        reason: `Financial Year ${year.yearCode} ${targetClosed ? 'Locked' : 'Unlocked'} from FinancialYearMaster`
      });
      const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
      setStatusMessage({
        type: 'success',
        text: data?.message || data?.Message || `आर्थिक वर्ष ${year.yearCode} अपडेट झाले!`
      });
      invalidateApiCache(API_URL);
      await fetchYears(true);
      if (selectedFyForYearEnd?.financialYearID === year.financialYearID) {
        await handleOpenYearEndWizard({ ...year, isClosed: targetClosed });
      }
    } catch (err: any) {
      const errMsg =
        err?.response?.data?.message ||
        err?.response?.data?.Message ||
        (typeof err?.response?.data === 'string' ? err.response.data : '') ||
        'आर्थिक वर्ष लॉक/अनलॉक करताना त्रुटी आली.';
      setStatusMessage({
        type: 'error',
        text: errMsg
      });
    } finally {
      setLockingYearId(null);
    }
  };

  const handleToggleActive = async (year: FinancialYear) => {
    if (year.isClosed) {
      setStatusMessage({
        type: 'error',
        text: `आर्थिक वर्ष ${year.yearCode} बंद (Closed) आहे. सक्रिय करण्यासाठी प्रथम अनलॉक करा.`
      });
      return;
    }

    const targetActive = !year.isActive;
    if (!targetActive) {
      const otherActiveOpen = years.some(y => y.financialYearID !== year.financialYearID && y.isActive && !y.isClosed);
      if (!otherActiveOpen) {
        setStatusMessage({
          type: 'error',
          text: 'प्रणालीमध्ये किमान एक आर्थिक वर्ष सक्रिय (Active) असणे आवश्यक आहे.'
        });
        return;
      }
    }

    setTogglingActiveId(year.financialYearID);
    setStatusMessage(null);
    try {
      const res = await axios.post(`${API_URL}/${year.financialYearID}/toggle-active`, {
        isActive: targetActive,
        reason: `Financial Year ${year.yearCode} ${targetActive ? 'Activated' : 'Deactivated'} from FinancialYearMaster`
      });
      const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
      setStatusMessage({
        type: 'success',
        text: data?.message || data?.Message || `आर्थिक वर्ष ${year.yearCode} ची सक्रिय स्थिती अपडेट झाली!`
      });
      invalidateApiCache(API_URL);
      await fetchYears(true);
    } catch (err: any) {
      const errMsg =
        err?.response?.data?.message ||
        err?.response?.data?.Message ||
        (typeof err?.response?.data === 'string' ? err.response.data : '') ||
        'सक्रिय स्थिती बदलताना त्रुटी आली.';
      setStatusMessage({ type: 'error', text: errMsg });
    } finally {
      setTogglingActiveId(null);
    }
  };

  const activeYears = years.filter(y => y.isActive && !y.isClosed);
  const activeYearDisplay = activeYears.length > 0 ? activeYears.map(y => y.yearCode).join(', ') : 'नाही';
  const openYearsCount = years.filter(y => !y.isClosed).length;
  const closedYearsCount = years.filter(y => y.isClosed).length;

  const labelClass = 'block text-xs font-bold text-gray-700 mb-0.5';
  const inputClass =
    'w-full text-xs border border-gray-300 rounded-sm px-2.5 py-1 focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none bg-white text-gray-900 font-semibold transition duration-150 h-7';

  return (
    <div className="cbs-page-canvas p-2 sm:p-3 max-w-6xl mx-auto flex flex-col text-xs font-sans pb-8">
      {/* 🌟 1. CLEAN COMPACT HEADER */}
      <div className="cbs-top-banner px-3.5 py-2.5 mb-2.5 flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#FDF4EF] border border-amber-300/80 flex items-center justify-center text-[#7C2418] shrink-0">
            <Calendar className="w-4 h-4 stroke-[2.2]" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-[#4A1410] tracking-tight flex items-center gap-2">
              <span>आर्थिक वर्ष व ३१ मार्च वार्षिक अखेर नियंत्रण</span>
              {editingId && (
                <span className="bg-amber-100 text-amber-900 text-[11px] font-bold px-2 py-0.5 rounded-full border border-amber-300">
                  संपादन (#{editingId})
                </span>
              )}
            </h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#7A5045] font-medium mt-0.5">
              <span>
                एकूण: <strong className="text-[#4A1410]">{years.length}</strong>
              </span>
              <span className="text-amber-300">|</span>
              <span>
                सक्रिय: <strong className="text-emerald-700 font-mono">{activeYearDisplay}</strong>
              </span>
              <span className="text-amber-300">|</span>
              <span>
                चालू (Open): <strong className="text-[#4A1410]">{openYearsCount}</strong>
              </span>
              <span className="text-amber-300">|</span>
              <span>
                बंद / लॉक: <strong className="text-rose-700">{closedYearsCount}</strong>
              </span>
            </div>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={showForm && !editingId ? handleCancelEdit : handleOpenNewForm}
            className="px-3 py-1.5 bg-primary hover:opacity-90 text-white rounded-sm text-xs font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{showForm && !editingId ? 'फॉर्म बंद करा' : 'नवीन वर्ष जोडा'}</span>
          </button>

          <button
            type="button"
            onClick={() => fetchYears(true)}
            className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-sm text-xs font-bold flex items-center gap-1 transition-all cursor-pointer"
            title="यादी ताजी करा (Refresh)"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>रिफ्रेश</span>
          </button>
        </div>
      </div>

      {/* STATUS FEEDBACK BANNER */}
      {statusMessage && (
        <div
          className={`mb-2.5 px-3 py-2 rounded-sm border border-l-4 flex items-center justify-between gap-2 text-xs font-semibold ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 border-l-emerald-600 text-emerald-800'
              : 'bg-rose-50 border-rose-300 border-l-rose-600 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {statusMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-xs font-bold px-1.5 py-0.5 rounded-sm hover:bg-black/10 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* 📝 2. CLEAN COLLAPSIBLE ADD / EDIT FORM */}
      {showForm && (
        <div
          ref={formContainerRef}
          className={`bg-white p-3 rounded-sm shadow-xs border border-t-2 border-t-primary mb-2.5 ${
            editingId ? 'border-primary/60 bg-amber-50/20' : 'border-gray-200'
          }`}
        >
          <div className="flex items-center justify-between border-b border-gray-200 pb-1.5 mb-2.5">
            <h2 className="text-xs font-bold text-primary flex items-center gap-1.5">
              {editingId ? <Edit3 className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>
                {editingId
                  ? `आर्थिक वर्ष संपादन (आयडी: ${editingId})`
                  : 'नवीन आर्थिक वर्ष नोंदणी (Add Financial Year)'}
              </span>
            </h2>
            <button
              type="button"
              onClick={handleCancelEdit}
              className="text-[11px] text-slate-500 hover:text-rose-700 font-bold cursor-pointer"
            >
              ✕ बंद करा
            </button>
          </div>

          <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
            <div className="md:col-span-3">
              <label className={labelClass}>
                वर्षाचा कोड <span className="text-red-500">*</span>
              </label>
              <input
                ref={yearCodeInputRef}
                type="text"
                name="yearCode"
                value={formData.yearCode}
                onChange={handleChange}
                required
                placeholder="उदा. 2026-2027"
                className={`${inputClass} font-bold text-primary font-mono`}
              />
            </div>

            <div className="md:col-span-2">
              <label className={labelClass}>
                सुरुवात तारीख <span className="text-red-500">*</span>
              </label>
              <CbsDateInput
                name="startDate"
                value={formData.startDate}
                onChange={handleChange}
                required
                className={inputClass}
              />
            </div>

            <div className="md:col-span-2">
              <label className={labelClass}>
                शेवटची तारीख <span className="text-red-500">*</span>
              </label>
              <CbsDateInput
                name="endDate"
                value={formData.endDate}
                onChange={handleChange}
                required
                className={inputClass}
              />
            </div>

            <div className="md:col-span-3 flex items-center gap-4 pb-1">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  name="isActive"
                  checked={formData.isActive}
                  onChange={handleChange}
                  className="h-3.5 w-3.5 text-primary rounded border-gray-300 focus:ring-primary cursor-pointer"
                />
                <span className="text-xs font-semibold text-gray-800">सक्रिय (Active)</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  name="isClosed"
                  checked={formData.isClosed}
                  onChange={handleChange}
                  className="h-3.5 w-3.5 text-rose-600 rounded border-gray-300 focus:ring-rose-500 cursor-pointer"
                />
                <span className="text-xs font-semibold text-gray-800">बंद / लॉक</span>
              </label>
            </div>

            <div className="md:col-span-2 flex justify-end gap-1.5">
              <button
                type="button"
                onClick={handleCancelEdit}
                className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-sm text-xs border border-slate-300 cursor-pointer"
              >
                रद्द
              </button>
              <button
                type="submit"
                className={`px-3.5 py-1.5 ${
                  editingId ? 'bg-amber-600 hover:bg-amber-700' : 'bg-primary hover:opacity-90'
                } text-white font-bold rounded-sm text-xs cursor-pointer flex items-center gap-1`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span>{editingId ? 'अपडेट' : 'सेव्ह'}</span>
              </button>
            </div>
          </form>

          <p className="mt-2 text-[10.5px] text-slate-500">
            टीप: एकापेक्षा जास्त खुली (Open) आर्थिक वर्षे सक्रिय ठेवता येतात; कोणतेही वर्ष मॅन्युअली लॉक केल्याशिवाय बंद होणार नाही.
          </p>
        </div>
      )}

      {/* 📜 3. CLEAN SINGLE-LINE FINANCIAL YEARS TABLE */}
      <div className="cbs-card overflow-hidden mb-3">
        <div className="cbs-card-header px-3.5 py-2 font-bold text-[#4A1410] flex justify-between items-center text-xs">
          <span className="flex items-center gap-1.5 text-[#7C2418]">
            <Layers className="w-3.5 h-3.5 text-[#9A3412]" />
            <span>नोंदवलेली आर्थिक वर्षे (Financial Years)</span>
          </span>
          <span className="text-[11px] font-semibold text-[#7A5045]">
            एकूण {years.length} वर्षे
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="cbs-list-table w-full text-left border-collapse whitespace-nowrap">
            <thead>
              <tr>
                <th className="text-left px-3 py-2">आर्थिक वर्ष</th>
                <th className="text-left px-3 py-2">कालावधी (Start – End)</th>
                <th className="text-center px-3 py-2">सक्रिय स्थिती</th>
                <th className="text-center px-3 py-2">ऑडिट लॉक</th>
                <th className="text-right px-3 py-2">वार्षिक अखेर व कृती</th>
              </tr>
            </thead>
            <tbody>
              {years.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-gray-400 italic">
                    कोणतेही आर्थिक वर्ष आढळले नाही. वरील &lsquo;+ नवीन वर्ष जोडा&rsquo; बटनावर क्लिक करा.
                  </td>
                </tr>
              ) : (
                years.map(year => (
                  <tr
                    key={year.financialYearID}
                    className={`hover:bg-amber-50/40 transition-colors ${
                      selectedFyForYearEnd?.financialYearID === year.financialYearID ? 'bg-amber-50/70' : ''
                    }`}
                  >
                    <td className="px-3 py-2 border-r border-gray-200 font-bold text-[#4A1410] font-mono text-[13px] align-middle">
                      {year.yearCode}
                    </td>
                    <td className="px-3 py-2 border-r border-gray-200 text-slate-700 font-medium font-mono text-[11.5px] align-middle">
                      {formatDisplayDate(year.startDate)}
                      <span className="mx-1.5 text-slate-400">ते</span>
                      {formatDisplayDate(year.endDate)}
                    </td>
                    <td className="px-3 py-2 border-r border-gray-200 text-center align-middle">
                      <button
                        type="button"
                        onClick={() => handleToggleActive(year)}
                        disabled={year.isClosed || togglingActiveId === year.financialYearID}
                        title={
                          year.isClosed
                            ? 'बंद केलेले वर्ष सक्रिय करता येत नाही (प्रथम अनलॉक करा)'
                            : year.isActive
                            ? 'निष्क्रिय करण्यासाठी क्लिक करा'
                            : 'सक्रिय करण्यासाठी क्लिक करा'
                        }
                        className={`px-2.5 py-0.5 inline-flex items-center gap-1.5 text-[11px] font-bold rounded-full border transition-colors ${
                          year.isClosed
                            ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                            : year.isActive
                            ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300 cursor-pointer'
                            : 'bg-white hover:bg-emerald-50 text-slate-600 hover:text-emerald-800 border-slate-300 cursor-pointer'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            year.isActive && !year.isClosed ? 'bg-emerald-600' : 'bg-slate-400'
                          }`}
                        />
                        {year.isActive && !year.isClosed ? 'सक्रिय' : year.isClosed ? 'बंद' : 'निष्क्रिय'}
                      </button>
                    </td>
                    <td className="px-3 py-2 border-r border-gray-200 text-center align-middle">
                      <span
                        className={`px-2.5 py-0.5 inline-flex items-center gap-1 text-[11px] font-bold rounded-full border ${
                          year.isClosed
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-amber-50 text-[#7C2418] border-amber-200'
                        }`}
                      >
                        {year.isClosed ? (
                          <>
                            <Lock className="w-3 h-3" /> बंद
                          </>
                        ) : (
                          <>
                            <Unlock className="w-3 h-3" /> चालू
                          </>
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right align-middle">
                      <div className="inline-flex flex-nowrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleOpenYearEndWizard(year)}
                          className="bg-[#FDF4EF] hover:bg-amber-100 text-[#7C2418] border border-amber-300 px-2.5 py-1 rounded-sm font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors"
                          title="३१ मार्चची अखेरची शिल्लक व नफा-तोटा पुढील वर्षात पुढे ओढा"
                        >
                          <ArrowRightLeft className="w-3 h-3" />
                          <span>वार्षिक अखेर</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleToggleLock(year)}
                          disabled={lockingYearId === year.financialYearID}
                          title={year.isClosed ? 'आर्थिक वर्ष अनलॉक करा' : 'आर्थिक वर्ष ऑडिट लॉक करा'}
                          className={`px-2.5 py-1 rounded-sm font-bold text-[11px] inline-flex items-center gap-1 border cursor-pointer transition-colors ${
                            year.isClosed
                              ? 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300'
                              : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200'
                          }`}
                        >
                          {year.isClosed ? (
                            <>
                              <Unlock className="w-3 h-3" /> अनलॉक
                            </>
                          ) : (
                            <>
                              <Lock className="w-3 h-3" /> लॉक
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleEdit(year)}
                          title="आर्थिक वर्ष संपादन करा"
                          className="p-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-sm inline-flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDelete(year.financialYearID)}
                          disabled={year.isClosed || year.isActive}
                          title={
                            year.isClosed
                              ? 'बंद (Closed) केलेले आर्थिक वर्ष डिलीट करता येत नाही'
                              : year.isActive
                              ? 'चालू सक्रिय (Active) आर्थिक वर्ष डिलीट करता येत नाही'
                              : 'आर्थिक वर्ष डिलीट करा'
                          }
                          className="p-1.5 bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 rounded-sm inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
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

      {/* 🔄 5. SECTION 3: 31st MARCH YEAR-END CLOSING & CARRY-FORWARD WIZARD */}
      {selectedFyForYearEnd && (
        <div
          ref={wizardRef}
          className="bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-t-primary overflow-hidden"
        >
          <div className="bg-slate-50 px-3.5 py-2 border-b border-gray-200 flex flex-wrap justify-between items-center gap-2">
            <h2 className="text-xs font-bold text-primary flex items-center gap-1.5">
              <ArrowRightLeft className="w-4 h-4 text-primary" />
              <span>
                ३. ३१ मार्च वार्षिक अखेर व शिल्लक ट्रान्सफर पॅनेल — आर्थिक वर्ष {selectedFyForYearEnd.yearCode}
              </span>
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleOpenYearEndWizard(selectedFyForYearEnd)}
                disabled={loadingPreview}
                className="bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 px-2.5 py-1 rounded-sm text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${loadingPreview ? 'animate-spin' : ''}`} />
                <span>ताजे करा</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedFyForYearEnd(null);
                  setPreview(null);
                }}
                className="text-xs font-bold text-slate-500 hover:text-rose-700 px-1.5 py-0.5 cursor-pointer"
              >
                ✕ बंद करा
              </button>
            </div>
          </div>

          {loadingPreview || !preview ? (
            <div className="p-6 text-center text-xs font-semibold text-slate-600">
              वार्षिक अखेर ताळमेळ व शिल्लक माहिती लोड होत आहे...
            </div>
          ) : (
            <div className="p-3.5 space-y-3 bg-white">
              {/* 3 Summary Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-stretch">
                {/* Card 1: Pre-Check & Pending Vouchers */}
                <div
                  className={`rounded-sm border flex flex-col justify-between overflow-hidden shadow-2xs ${
                    preview.pendingVouchersCount === 0
                      ? 'bg-primary/5 border-primary/30'
                      : 'bg-rose-50/90 border-rose-300'
                  }`}
                >
                  <div
                    className={`px-3 py-2 border-b flex items-center justify-between ${
                      preview.pendingVouchersCount === 0
                        ? 'bg-primary/10 border-primary/20'
                        : 'bg-rose-100/90 border-rose-300'
                    }`}
                  >
                    <span className="text-xs font-bold text-primary">
                      १) प्रलंबित व्हाउचर्स तपासणी
                    </span>
                    <span
                      className={`text-xs font-bold px-2 py-0.5 rounded-sm border bg-white ${
                        preview.pendingVouchersCount === 0
                          ? 'text-emerald-800 border-emerald-300'
                          : 'text-rose-800 border-rose-300'
                      }`}
                    >
                      {preview.pendingVouchersCount === 0
                        ? '✅ ० प्रलंबित'
                        : `❌ ${preview.pendingVouchersCount} प्रलंबित`}
                    </span>
                  </div>

                  <div className="p-3 space-y-1.5 text-xs">
                    <div className="flex justify-between text-slate-700">
                      <span>संपणारे आर्थिक वर्ष:</span>
                      <span className="font-bold text-slate-900">{preview.sourceYearCode}</span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>कालावधी:</span>
                      <span className="font-semibold text-slate-900">
                        {formatDisplayDate(preview.sourceStartDate)} ते {formatDisplayDate(preview.sourceEndDate)}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>एकूण कार्यरत शाखा:</span>
                      <span className="font-semibold text-slate-900">{preview.totalBranches} शाखा</span>
                    </div>
                  </div>

                  <div
                    className={`px-3 py-2 border-t flex items-center justify-between ${
                      preview.pendingVouchersCount === 0
                        ? 'bg-primary/10 border-primary/20'
                        : 'bg-rose-100/60 border-rose-300'
                    }`}
                  >
                    <span className="text-xs font-semibold text-slate-800">व्हाउचर स्थिती:</span>
                    <span className="text-xs font-bold text-emerald-900">
                      {preview.pendingVouchersCount === 0
                        ? 'सर्व व्हाउचर्स पास आहेत'
                        : 'आधी व्हाउचर्स पास करा'}
                    </span>
                  </div>
                </div>

                {/* Card 2: Annual Income, Expense & Net Profit/Loss */}
                <div className="rounded-sm border bg-emerald-50/80 border-emerald-300 flex flex-col justify-between overflow-hidden shadow-2xs">
                  <div className="px-3 py-2 border-b bg-emerald-100/80 border-emerald-200 flex items-center justify-between">
                    <span className="text-xs font-bold text-emerald-950 flex items-center gap-1.5">
                      <TrendingUp className="w-3.5 h-3.5 text-emerald-700" />
                      २) वार्षिक उत्पन्न व खर्च (P&L)
                    </span>
                    <span className="text-xs font-bold px-2 py-0.5 rounded-sm border bg-white text-emerald-800 border-emerald-300">
                      {preview.netProfit >= 0 ? 'निव्वळ नफा' : 'निव्वळ तोटा'}
                    </span>
                  </div>

                  <div className="p-3 space-y-1.5 text-xs">
                    <div className="flex justify-between text-slate-700">
                      <span>एकूण वार्षिक उत्पन्न (Cr):</span>
                      <span className="font-semibold text-emerald-800">
                        ₹ {preview.totalIncome.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>एकूण वार्षिक खर्च (Dr):</span>
                      <span className="font-semibold text-rose-700">
                        ₹ {preview.totalExpense.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>पुढे ओढली जाणारी ताळेबंद खाती:</span>
                      <span className="font-semibold text-slate-900">{preview.carriedLedgerCount} खाती</span>
                    </div>
                  </div>

                  <div className="px-3 py-2 border-t bg-emerald-100/60 border-emerald-200 flex items-center justify-between">
                    <span className="text-xs font-semibold text-emerald-950">
                      {preview.netProfit >= 0 ? 'वार्षिक निव्वळ नफा (Cr):' : 'वार्षिक निव्वळ तोटा (Dr):'}
                    </span>
                    <span
                      className={`text-xs font-bold ${
                        preview.netProfit >= 0 ? 'text-emerald-900' : 'text-rose-800'
                      }`}
                    >
                      ₹ {Math.abs(preview.netProfit).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>

                {/* Card 3: Target Next Financial Year */}
                <div className="rounded-sm border bg-amber-50/80 border-amber-300 flex flex-col justify-between overflow-hidden shadow-2xs">
                  <div className="px-3 py-2 border-b bg-amber-100/80 border-amber-200 flex items-center justify-between">
                    <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-amber-700" />
                      ३) पुढील आर्थिक वर्ष ({preview.nextYearCode})
                    </span>
                    <span className="text-xs font-bold px-2 py-0.5 rounded-sm border bg-white text-amber-900 border-amber-300">
                      {preview.nextYearAlreadyExists ? 'तयार आहे' : 'स्वयं-निर्मित होईल'}
                    </span>
                  </div>

                  <div className="p-3 space-y-1.5 text-xs">
                    <div className="flex justify-between text-slate-700">
                      <span>पुढील आर्थिक वर्ष:</span>
                      <span className="font-bold text-amber-950">{preview.nextYearCode}</span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>नवीन वर्ष सुरुवात (१ एप्रिल):</span>
                      <span className="font-semibold text-slate-900">
                        {formatDisplayDate(preview.nextStartDate)}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>उत्पन्न व खर्च खाती:</span>
                      <span className="font-semibold text-slate-900">₹ 0.00 (नफा ताळेबंदात वर्ग)</span>
                    </div>
                  </div>

                  <div className="px-3 py-2 border-t bg-amber-100/60 border-amber-200 flex items-center justify-between">
                    <span className="text-xs font-semibold text-amber-950">१ एप्रिल तेरीज स्थिती:</span>
                    <span className="text-xs font-bold text-emerald-900">१००% नावे = जमा (Tallied)</span>
                  </div>
                </div>
              </div>

              {/* P&L Ledger Selection & Execution Bar */}
              <div className="p-3 rounded-sm border border-gray-200 bg-slate-50 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
                  <div className="min-w-[260px]">
                    <label className="block text-xs font-bold text-gray-800 mb-1">
                      निव्वळ नफा / तोटा वर्ग करण्याचे ताळेबंद खाते (P&L Reserve Ledger):
                    </label>
                    <select
                      value={selectedPlLedgerId}
                      onChange={e => setSelectedPlLedgerId(Number(e.target.value))}
                      className={inputClass}
                    >
                      <option value={0}>
                        ⚡ स्वयं-निवड / नवीन तयार करा ({preview.defaultProfitLossLedgerName})
                      </option>
                      {preview.candidateProfitLossLedgers.map(l => (
                        <option key={l.ledgerID} value={l.ledgerID}>
                          {l.ledgerName} {l.ledgerCode ? `(${l.ledgerCode})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5 pt-1">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={activateTargetYear}
                        onChange={e => setActivateTargetYear(e.target.checked)}
                        className="h-3.5 w-3.5 text-primary rounded border-gray-300 focus:ring-primary cursor-pointer"
                      />
                      <span className="text-xs font-bold text-gray-800">
                        पुढील आर्थिक वर्ष ({preview.nextYearCode}) सक्रिय (Active) करा (मागील वर्ष सुरू राहील)
                      </span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={closeSourceYear}
                        onChange={e => setCloseSourceYear(e.target.checked)}
                        className="h-3.5 w-3.5 text-rose-600 rounded border-gray-300 focus:ring-rose-500 cursor-pointer"
                      />
                      <span className="text-xs font-bold text-gray-800">
                        मागील आर्थिक वर्ष ({preview.sourceYearCode}) मॅन्युअली ऑडिट लॉक / बंद (Closed) करा
                      </span>
                    </label>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleCarryForward}
                    disabled={carryingForward || preview.pendingVouchersCount > 0}
                    className={`py-2 px-4 rounded-sm font-bold text-xs flex items-center justify-center gap-1.5 transition-all ${
                      preview.pendingVouchersCount === 0 && !carryingForward
                        ? 'bg-primary hover:opacity-90 text-white cursor-pointer shadow-xs'
                        : 'bg-slate-200 text-slate-500 border border-slate-300 cursor-not-allowed'
                    }`}
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    {carryingForward
                      ? 'शिल्लक पुढे ओढली जात आहे...'
                      : `३१ मार्चची शिल्लक व नफा ${preview.nextYearCode} मध्ये पुढे ओढा (Carry Forward)`}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
