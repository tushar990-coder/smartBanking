import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import {
  Repeat,
  Layers,
  PlusCircle,
  Edit2,
  Trash2,
  RefreshCw,
  CheckCircle,
  XCircle,
  Save,
  RotateCcw,
  Search,
  BookOpen,
  ShieldCheck,
  Percent,
  Calendar,
  DollarSign,
  FileSpreadsheet,
  X,
  Plus,
  Coins,
  Building,
  Clock
} from 'lucide-react';
import * as XLSX from 'xlsx';
import SearchableSelect from './SearchableSelect';
import CbsDateInput from './common/CbsDateInput';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import { invalidateApiCache } from '../utils/apiCache';

interface Ledger {
  ledgerID: number;
  ledgerName: string;
  accountGroup?: { groupName: string };
}

interface RdScheme {
  rdSchemeID: number;
  branchID?: number | null;
  branch?: { branchID: number; branchName: string } | null;
  schemeCode: string;
  schemeCodeNumeric?: number;
  schemeName: string;
  durationMonths: number;
  allowOverdueInterest: boolean;
  overdueInterestRate: number;
  minimumInstallment: number;
  maximumInstallment: number;
  interestRate: number;
  interestMethod: string;
  compoundingFrequency?: string;
  interestPostingMethod?: string;
  penaltyAmount: number;
  prematurePenaltyRate: number;
  effectiveDate: string;
  isActive: boolean;
  rdLiabilityLedgerID?: number;
  interestExpenseLedgerID?: number;
  interestPayableLedgerID?: number;
  penaltyIncomeLedgerID?: number;
  rdLiabilityLedger?: Ledger;
  interestExpenseLedger?: Ledger;
  interestPayableLedger?: Ledger;
  penaltyIncomeLedger?: Ledger;
}

export default function RdSchemeMaster() {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);

  const [schemes, setSchemes] = useState<RdScheme[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [showListModal, setShowListModal] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<{ id: number; name: string } | null>(null);
  const [modalMessage, setModalMessage] = useState('');
  const [modalIsSuccess, setModalIsSuccess] = useState(true);

  const [formData, setFormData] = useState({
    rdSchemeID: 0,
    isGlobal: true,
    branchID: null as number | null,
    schemeCode: '',
    schemeCodeNumeric: 501,
    schemeName: '',
    durationMonths: 12,
    allowOverdueInterest: false,
    overdueInterestRate: 0,
    minimumInstallment: 500,
    maximumInstallment: 50000,
    interestRate: 8.0,
    interestMethod: '',
    compoundingFrequency: '',
    interestPostingMethod: 'ProvisionToPayable',
    penaltyAmount: 0,
    prematurePenaltyRate: 1.0,
    effectiveDate: new Date().toISOString().split('T')[0],
    isActive: true,
    rdLiabilityLedgerID: 0,
    interestExpenseLedgerID: 0,
    interestPayableLedgerID: 0,
    penaltyIncomeLedgerID: 0,
  });

  const [isEditing, setIsEditing] = useState(false);
  const [allowManualCode, setAllowManualCode] = useState(false);
  const formContainerRef = useRef<HTMLDivElement>(null);
  const schemeNameInputRef = useRef<HTMLInputElement>(null);

  const generateSchemeCode = (schemeList: RdScheme[]): string => {
    let maxNum = 500;
    schemeList.forEach((s) => {
      const num = s.schemeCodeNumeric ? Number(s.schemeCodeNumeric) : 0;
      if (num > maxNum) maxNum = num;
      if (s.schemeCode) {
        const digits = s.schemeCode.replace(/\D/g, '');
        const p = parseInt(digits, 10);
        if (!isNaN(p) && p > maxNum) maxNum = p;
      }
    });

    const nextNum = maxNum < 501 ? 501 : maxNum + 1;
    return String(nextNum);
  };

  const fetchSchemes = async () => {
    setLoading(true);
    setError('');
    try {
      const targetBranchId = !isHOUser
        ? (lockedBranchId || user?.branchID || 1)
        : (typeof effectiveBranch === 'number' && effectiveBranch > 0 ? effectiveBranch : null);
      const schemeUrl = targetBranchId
        ? `/api/RdSchemes?branchId=${targetBranchId}`
        : '/api/RdSchemes?includeAll=true';
      const [sRes, lRes, bRes] = await Promise.all([
        axios.get(schemeUrl),
        axios.get('/api/Ledgers'),
        axios.get('/api/Branches'),
      ]);
      const fetched: RdScheme[] = sRes.data || [];
      setSchemes(fetched);
      setLedgers(lRes.data || []);
      setBranches(bRes.data || []);

      if (!isEditing) {
        try {
          const nextRes = await axios.get('/api/RdSchemes/NextCode');
          if (nextRes.data?.nextCode) {
            setFormData((prev) => ({
              ...prev,
              schemeCode: String(nextRes.data.nextCode),
              schemeCodeNumeric: Number(nextRes.data.nextNumeric) || parseInt(String(nextRes.data.nextCode), 10) || 501
            }));
            return;
          }
        } catch {
          // fallback to local code generator
        }
        const autoCode = generateSchemeCode(fetched);
        const autoNumeric = parseInt(autoCode, 10) || 501;
        setFormData((prev) => ({ ...prev, schemeCode: autoCode, schemeCodeNumeric: autoNumeric }));
      }
    } catch (err: any) {
      console.error('Error fetching RD schemes or ledgers', err);
      setError(err.response?.data?.message || 'आवर्ती ठेव योजना लोड करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSchemes();
  }, [globalBranchId, user?.branchID]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement> | { target: { name?: string, value: string | number, type?: string } }) => {
    const name = e.target.name || '';
    const value = e.target.value;
    const type = (e.target as any).type;
    let val: any = type === 'checkbox' ? (e.target as HTMLInputElement).checked : value;
    
    if (name === 'schemeCode') {
      const num = parseInt(String(value).replace(/\D/g, ''), 10) || 501;
      setFormData((prev) => ({
        ...prev,
        schemeCode: String(value),
        schemeCodeNumeric: num,
      }));
      return;
    }

    if (type === 'number' || name.includes('Rate') || name.includes('Amount') || name.includes('Installment') || name === 'durationMonths') {
      const normalized = typeof value === 'string'
        ? value.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
        : value;
      val = normalized === '' ? '' : normalized;
    } else if (name.endsWith('ID') || name.endsWith('Id')) {
      val = value === '' ? '' : (typeof value === 'number' ? value : parseInt(String(value), 10) || 0);
    }
    
    setFormData((prev) => ({
      ...prev,
      [name]: val,
    }));
  };

  const handleEdit = (scheme: RdScheme) => {
    setFormData({
      rdSchemeID: scheme.rdSchemeID,
      isGlobal: !scheme.branchID,
      branchID: scheme.branchID || null,
      schemeCode: scheme.schemeCode || '',
      schemeCodeNumeric: scheme.schemeCodeNumeric || 501,
      schemeName: scheme.schemeName || '',
      durationMonths: scheme.durationMonths || 12,
      allowOverdueInterest: scheme.allowOverdueInterest || false,
      overdueInterestRate: scheme.overdueInterestRate ?? 0,
      minimumInstallment: scheme.minimumInstallment ?? 500,
      maximumInstallment: scheme.maximumInstallment ?? 50000,
      interestRate: scheme.interestRate ?? 8.0,
      interestMethod: scheme.interestMethod || '',
      compoundingFrequency: scheme.compoundingFrequency || '',
      interestPostingMethod: scheme.interestPostingMethod === 'CapitalizeToPrincipal' ? 'CapitalizeToPrincipal' : 'ProvisionToPayable',
      penaltyAmount: scheme.penaltyAmount ?? 0,
      prematurePenaltyRate: scheme.prematurePenaltyRate ?? 1.0,
      effectiveDate: scheme.effectiveDate ? scheme.effectiveDate.split('T')[0] : new Date().toISOString().split('T')[0],
      isActive: scheme.isActive ?? true,
      rdLiabilityLedgerID: scheme.rdLiabilityLedgerID || 0,
      interestExpenseLedgerID: scheme.interestExpenseLedgerID || 0,
      interestPayableLedgerID: scheme.interestPayableLedgerID || 0,
      penaltyIncomeLedgerID: scheme.penaltyIncomeLedgerID || 0,
    });
    setIsEditing(true);
    setAllowManualCode(false);
    setError('');
    setSuccess('');
    setShowListModal(false);

    if (formContainerRef.current) {
      formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    setTimeout(() => {
      schemeNameInputRef.current?.focus();
      schemeNameInputRef.current?.select();
    }, 120);
  };

  const executeDelete = async () => {
    if (!deleteConfirm) return;
    const { id, name } = deleteConfirm;
    try {
      setSaving(true);
      await axios.delete(`/api/RdSchemes/${id}`);
      invalidateApiCache('/api/RdSchemes');
      const msg = `✅ आवर्ती ठेव योजना '${name}' यशस्वीरित्या डिलीट केली!`;
      setSuccess(msg);
      setModalMessage(msg);
      setModalIsSuccess(true);
      fetchSchemes();
      if (formData.rdSchemeID === id) resetForm(true);
      setDeleteConfirm(null);
    } catch (err: any) {
      const errText = typeof err.response?.data === 'string' 
        ? err.response.data 
        : err.response?.data?.message || 'योजना डिलीट करताना त्रुटी आली. (या योजनेशी संबंधित खाती असू शकतात)';
      setError(errText);
      setModalMessage(errText);
      setModalIsSuccess(false);
    } finally {
      setSaving(false);
    }
  };

  const resetForm = (keepMessages: boolean = false) => {
    setIsEditing(false);
    setAllowManualCode(false);
    const autoCode = generateSchemeCode(schemes);
    const autoNumeric = parseInt(autoCode, 10) || 501;
    setFormData({
      rdSchemeID: 0,
      isGlobal: true,
      branchID: null,
      schemeCode: autoCode,
      schemeCodeNumeric: autoNumeric,
      schemeName: '',
      durationMonths: 12,
      allowOverdueInterest: false,
      overdueInterestRate: 0,
      minimumInstallment: 500,
      maximumInstallment: 50000,
      interestRate: 8.0,
      interestMethod: '',
      compoundingFrequency: '',
      interestPostingMethod: 'ProvisionToPayable',
      penaltyAmount: 0,
      prematurePenaltyRate: 1.0,
      effectiveDate: new Date().toISOString().split('T')[0],
      isActive: true,
      rdLiabilityLedgerID: 0,
      interestExpenseLedgerID: 0,
      interestPayableLedgerID: 0,
      penaltyIncomeLedgerID: 0,
    });
    if (!keepMessages) {
      setError('');
      setSuccess('');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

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

    if (!formData.interestMethod) {
      setError('⚠️ कृपया व्याज आकारणी पद्धत (Interest Calculation Method) निवडा.');
      return;
    }

    if (!formData.compoundingFrequency) {
      setError('⚠️ कृपया व्याज पोस्टिंग वारंवारता (Interest Posting Frequency) निवडा.');
      return;
    }

    if (
      (formData.interestPostingMethod || 'ProvisionToPayable') === 'ProvisionToPayable' &&
      (!formData.interestPayableLedgerID || Number(formData.interestPayableLedgerID) <= 0)
    ) {
      setError('⚠️ व्याज पोस्टिंग पद्धत "देणे व्याज तरतूद (Provision / Interest Payable)" निवडल्यास कृपया "२. आरडी देणे व्याज खाते (Interest Payable GL)" मॅप करा.');
      return;
    }

    if (
      formData.interestPostingMethod === 'CapitalizeToPrincipal' &&
      (!formData.rdLiabilityLedgerID || Number(formData.rdLiabilityLedgerID) <= 0 ||
        !formData.interestExpenseLedgerID || Number(formData.interestExpenseLedgerID) <= 0)
    ) {
      setError('⚠️ व्याज पोस्टिंग पद्धत "मुद्दलात जमा (Capitalize)" निवडल्यास कृपया "आरडी ठेव देयता खाते" व "आरडी व्याज खर्च खाते" मॅप करा.');
      return;
    }

    const parseSafeNumber = (val: any, fallback = 0): number => {
      if (val === '' || val === null || val === undefined) return fallback;
      const cleanStr = String(val).replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966)).trim();
      const parsed = parseFloat(cleanStr);
      return Number.isFinite(parsed) ? Math.max(0, parsed) : fallback;
    };

    const payload = {
      ...formData,
      branchID: formData.isGlobal ? null : (Number(formData.branchID) || null),
      schemeCodeNumeric: parseInt(String(formData.schemeCodeNumeric), 10) || 501,
      durationMonths: parseInt(String(formData.durationMonths), 10) || 12,
      allowOverdueInterest: Boolean(formData.allowOverdueInterest),
      overdueInterestRate: parseSafeNumber(formData.overdueInterestRate, 0),
      minimumInstallment: parseSafeNumber(formData.minimumInstallment, 0),
      maximumInstallment: parseSafeNumber(formData.maximumInstallment, 0),
      interestRate: parseSafeNumber(formData.interestRate, 0),
      penaltyAmount: parseSafeNumber(formData.penaltyAmount, 0),
      prematurePenaltyRate: parseSafeNumber(formData.prematurePenaltyRate, 0),
      rdLiabilityLedgerID: formData.rdLiabilityLedgerID ? Number(formData.rdLiabilityLedgerID) : null,
      interestExpenseLedgerID: formData.interestExpenseLedgerID ? Number(formData.interestExpenseLedgerID) : null,
      interestPayableLedgerID: formData.interestPayableLedgerID ? Number(formData.interestPayableLedgerID) : null,
      penaltyIncomeLedgerID: formData.penaltyIncomeLedgerID ? Number(formData.penaltyIncomeLedgerID) : null,
    };

    setSaving(true);
    try {
      let msg = '';
      if (isEditing) {
        await axios.put(`/api/RdSchemes/${formData.rdSchemeID}`, payload);
        msg = `✅ आवर्ती ठेव योजना '${payload.schemeName}' (कोड: ${payload.schemeCode}) यशस्वीरित्या अद्ययावत (Updated) केली!`;
      } else {
        await axios.post('/api/RdSchemes', payload);
        msg = `✅ नवीन आवर्ती ठेव योजना '${payload.schemeName}' (कोड: ${payload.schemeCode}) यशस्वीरित्या जतन (Saved) केली!`;
      }
      invalidateApiCache('/api/RdSchemes');
      resetForm(true);
      setSuccess(msg);
      fetchSchemes();
      if (formContainerRef.current) {
        formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } catch (err: any) {
      const errText = typeof err.response?.data === 'string' 
        ? err.response.data 
        : err.response?.data?.message || 'योजना जतन करताना त्रुटी आली.';
      setError(errText);
    } finally {
      setSaving(false);
    }
  };

  const handleExportExcel = () => {
    if (filteredSchemes.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
    const rows = filteredSchemes.map((s, i) => ({
      'अ.क्र.': i + 1,
      'योजना कोड': s.schemeCode,
      'सीबीएस कोड': s.schemeCodeNumeric || 501,
      'योजनेचे नाव': s.schemeName,
      'कालावधी (महिने)': s.durationMonths,
      'व्याजदर (%)': s.interestRate,
      'व्याज आकारणी पद्धत': s.interestMethod || 'Compound',
      'पोस्टिंग वारंवारता': s.compoundingFrequency || 'Quarterly',
      'व्याज पोस्टिंग पद्धत': s.interestPostingMethod === 'CapitalizeToPrincipal' ? 'मुद्दलात जमा (Capitalize)' : 'देणे व्याज तरतूद (Provision)',
      'थकीत हप्ता दंड (₹/दर १०० रु.)': s.penaltyAmount ?? 0,
      'मुदतपूर्व कपात दर (%)': s.prematurePenaltyRate,
      'आरडी ठेव देयता खाते': s.rdLiabilityLedger?.ledgerName || 'डिफॉल्ट',
      'स्थिती': s.isActive ? 'सक्रिय' : 'बंद'
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'RDSchemes');
    XLSX.writeFile(wb, `RD_Schemes_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const filteredSchemes = schemes.filter((s) => {
    const codeMatch = s.schemeCode?.toLowerCase().includes(searchTerm.toLowerCase());
    const nameMatch = s.schemeName?.toLowerCase().includes(searchTerm.toLowerCase());
    return codeMatch || nameMatch;
  });

  const ledgerOptions = [
    { value: 0, label: '-- डिफॉल्ट सिस्टीम लेजर वापरा --' },
    ...ledgers.map((l) => ({
      value: l.ledgerID,
      label: `${l.ledgerID} - ${l.ledgerName}${l.accountGroup ? ` (${l.accountGroup.groupName})` : ''}`
    })),
  ];

  // KPI Calculations
  const activeCount = schemes.filter(s => s.isActive).length;
  const avgInterestRate = schemes.length > 0 
    ? (schemes.reduce((acc, s) => acc + (s.interestRate || 0), 0) / schemes.length).toFixed(2)
    : '0.00';
  const mappedLedgersCount = schemes.filter(s => s.rdLiabilityLedgerID && s.rdLiabilityLedgerID > 0).length;

  const labelClass = "block text-[11px] font-bold text-gray-700 mb-0.5";
  const inputClass = "w-full text-[11px] border border-gray-300 rounded-sm px-2 py-1 focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none bg-white text-gray-900 font-medium transition duration-150 h-[28px]";

  return (
    <div className="cbs-page-canvas p-2 sm:p-3 max-w-6xl mx-auto min-h-screen flex flex-col text-[11px] font-sans">
      
      {/* Top Sleek CBS Header Banner */}
      <div className="cbs-top-banner px-3.5 py-2.5 mb-3 flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#FDF4EF] border border-amber-300/80 flex items-center justify-center text-[#7C2418] shadow-2xs">
            <Repeat size={18} className="stroke-[2.5]" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-[#4A1410] tracking-tight flex items-center gap-2">
              <span>आवर्ती ठेव (RD) योजना मास्टर</span>
              <span className="text-[10px] font-semibold text-[#9A3412] font-mono hidden sm:inline">(RD Scheme Master)</span>
              {isEditing && (
                <span className="bg-amber-100 text-amber-900 text-[10px] font-black px-2 py-0.5 rounded-full border border-amber-300 animate-pulse">
                  ✏️ संपादन चालू (#{formData.schemeCode})
                </span>
              )}
            </h1>
            <p className="text-[11px] text-[#7A5045] font-medium">
              नवीन आवर्ती ठेव योजना तयार करा, व्याजदर, मुदतपूर्व कपात दर, लेजर खाती व अटी व्यवस्थापन
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2">
          {isEditing && (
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
            title="सर्व आवर्ती ठेव योजना यादी पॉप-अप मध्ये पहा"
          >
            <Layers className="w-4 h-4" />
            <span>📋 नोंदवलेली योजना यादी पहा ({schemes.length})</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-primary/10 text-primary border border-primary/20 rounded">
            <Repeat className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">एकूण आवर्ती ठेव योजना</div>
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
        <div className="mb-3 p-3 bg-rose-50 border-2 border-rose-300 text-rose-900 rounded-sm flex items-center gap-2.5 text-xs font-bold shadow-sm">
          <XCircle className="w-5 h-5 text-rose-600 shrink-0" />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError('')} className="font-bold text-rose-500 hover:text-rose-700 text-base cursor-pointer">×</button>
        </div>
      )}

      {success && (
        <div className="mb-3 p-3 bg-emerald-50 border-2 border-emerald-500 text-emerald-900 rounded-sm flex items-center gap-2.5 text-xs font-bold shadow-sm ring-2 ring-emerald-200 animate-in fade-in">
          <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" />
          <span className="flex-1 text-sm">{success}</span>
          <button onClick={() => setSuccess('')} className="font-bold text-emerald-700 hover:text-emerald-900 text-base cursor-pointer px-1">×</button>
        </div>
      )}

      {/* MAIN SINGLE UNIFIED FORM */}
      <div 
        ref={formContainerRef}
        className={`bg-white p-3.5 sm:p-4 rounded-sm shadow-xs border space-y-3 transition-all duration-300 ${
          isEditing ? 'border-primary ring-2 ring-primary/20 bg-amber-50/20' : 'border-gray-200'
        }`}
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          
          {/* Section 1: Basic Info & Duration */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1.5">
              <Calendar className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">१. योजना माहिती व कालावधी (Basic Details & Duration)</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-2.5">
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
                      className={`${inputClass} font-semibold bg-white border-purple-300 text-purple-900 min-w-[110px]`}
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
                <div className="flex justify-between items-center mb-0.5">
                  <label className={labelClass}>
                    योजना कोड (Scheme Code) <span className="text-red-500">*</span>
                  </label>
                  <div className="flex items-center gap-1">
                    <span className="text-[9px] bg-orange-50 text-[#9A3412] font-bold px-1 rounded border border-amber-200">
                      {isEditing ? 'फिक्स्ड' : allowManualCode ? 'मॅन्युअल' : 'CBS 501+'}
                    </span>
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => setAllowManualCode(!allowManualCode)}
                        className="text-[9px] text-primary hover:underline font-bold cursor-pointer"
                      >
                        {allowManualCode ? 'ऑटो' : 'बदला'}
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="text"
                  name="schemeCode"
                  value={formData.schemeCode}
                  onChange={handleChange}
                  readOnly={!allowManualCode && !isEditing}
                  className={`${inputClass} font-mono font-bold text-[#9A3412] ${
                    !allowManualCode && !isEditing ? 'bg-slate-100 cursor-not-allowed select-none' : ''
                  }`}
                  placeholder="उदा. 501"
                  required
                />
              </div>

              <div className="md:col-span-2">
                <label className={labelClass}>
                  योजनेचे नाव (Scheme Name) <span className="text-red-500">*</span>
                </label>
                <input
                  ref={schemeNameInputRef}
                  type="text"
                  name="schemeName"
                  value={formData.schemeName}
                  onChange={handleChange}
                  className={`${inputClass} ${isEditing ? 'border-primary bg-amber-50/40 font-semibold' : ''}`}
                  placeholder="उदा. १२ महिने आवर्ती ठेव योजना"
                  required
                />
              </div>

              <div>
                <label className={labelClass}>
                  कालावधी (महिने) <span className="text-red-500">*</span>
                </label>
                <input
                  type="number"
                  name="durationMonths"
                  value={formData.durationMonths}
                  onChange={handleChange}
                  className={`${inputClass} font-bold text-gray-900 font-mono`}
                  min="1"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1.5 border-t border-gray-200">
              <div>
                <label className={labelClass}>
                  प्रभावी तारीख (Effective Date) <span className="text-red-500">*</span>
                </label>
                <CbsDateInput
                  name="effectiveDate"
                  value={formData.effectiveDate}
                  onChange={handleChange}
                  className={inputClass}
                  required
                />
              </div>

              <div className="flex items-center pt-3">
                <label className="flex items-center space-x-2 cursor-pointer bg-slate-50 p-1.5 rounded-sm border border-slate-200 w-full hover:bg-primary/5 transition-colors">
                  <input
                    type="checkbox"
                    name="isActive"
                    checked={formData.isActive}
                    onChange={(e) => setFormData((prev) => ({ ...prev, isActive: e.target.checked }))}
                    className="h-4 w-4 text-primary focus:ring-primary border-gray-300 rounded cursor-pointer"
                  />
                  <span className="text-xs font-bold text-gray-800">ही योजना सक्रीय आहे (Is Active)</span>
                </label>
              </div>
            </div>
          </div>

          {/* Section 2: Installment, Rates & Limits */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1.5">
              <Coins className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">२. हप्ता, व्याजदर व दंड कपात नियम (Installment, Rates & Limits)</h2>
            </div>

            {/* Interest Calculation Method & Posting Frequency */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-2 bg-slate-50 border border-slate-200 rounded-sm">
              <div>
                <label className={labelClass}>
                  व्याज आकारणी पद्धत (Calculation Method) <span className="text-red-500">*</span>
                </label>
                <select
                  name="interestMethod"
                  value={formData.interestMethod}
                  onChange={handleChange}
                  className={`${inputClass} font-bold ${!formData.interestMethod ? 'border-amber-400 bg-amber-50/50 text-amber-900' : 'text-gray-900'}`}
                  required
                >
                  <option value="">-- व्याज आकारणी पद्धत निवडा * --</option>
                  <option value="Flat">Flat (मासिक शिल्लक / सरळ व्याज)</option>
                  <option value="Compound">Compound (त्रैमासिक चक्रवाढ - प्रमाणित CBS)</option>
                </select>
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  व्याज कसे मोजायचे (फॉर्म्युला / गणित पद्धत)
                </span>
              </div>

              <div>
                <label className={labelClass}>
                  व्याज पोस्टिंग वारंवारता (Posting Frequency) <span className="text-red-500">*</span>
                </label>
                <select
                  name="compoundingFrequency"
                  value={formData.compoundingFrequency}
                  onChange={handleChange}
                  className={`${inputClass} font-bold ${!formData.compoundingFrequency ? 'border-amber-400 bg-amber-50/50 text-amber-900' : 'text-gray-900'}`}
                  required
                >
                  <option value="">-- पोस्टिंग वारंवारता निवडा * --</option>
                  <option value="Monthly">मासिक (Monthly - दरमहा अखेर)</option>
                  <option value="Quarterly">त्रैमासिक (Quarterly)</option>
                  <option value="Half-Yearly">अर्धवार्षिक (Half-Yearly)</option>
                  <option value="Yearly">वार्षिक (Yearly - ३१ मार्च अखेर)</option>
                  <option value="At Maturity">मुदतीअखेर (At Maturity)</option>
                </select>
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  व्याज व्हाउचर कधी व किती कालावधीने पाडायचे
                </span>
              </div>
            </div>

            {/* Interest Posting Method Setting (Provision vs Capitalize) */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center bg-[#FFFBF7] border border-amber-200/80 rounded-sm p-2.5">
              <div className="md:col-span-5">
                <label className={labelClass}>
                  व्याज पोस्टिंग पद्धत (Interest Posting Method) <span className="text-red-500">*</span>
                </label>
                <select
                  name="interestPostingMethod"
                  value={formData.interestPostingMethod}
                  onChange={handleChange}
                  className={`${inputClass} font-bold text-[#5A1A14] border-amber-300`}
                >
                  <option value="ProvisionToPayable">देणे व्याज तरतूद करणे (Provision / Interest Payable)</option>
                  <option value="CapitalizeToPrincipal">मुद्दलात जमा करणे (Capitalize to Principal)</option>
                </select>
              </div>
              <div className="md:col-span-7 text-[10.5px] leading-snug">
                {formData.interestPostingMethod === 'CapitalizeToPrincipal' ? (
                  <div className="bg-emerald-50 border border-emerald-200 text-emerald-950 rounded px-2.5 py-1.5 font-medium">
                    <span className="font-bold text-emerald-900">📌 मुद्दलात जमा (Capitalize):</span>{' '}
                    व्याज पोस्टिंगच्या वेळी <strong>Dr व्याज खर्च / Cr आरडी ठेव देयता खाते</strong> अशी नोंद होईल व व्याज थेट ग्राहकाच्या आरडी शिलकीत जमा होईल.
                  </div>
                ) : (
                  <div className="bg-amber-50 border border-amber-300 text-amber-950 rounded px-2.5 py-1.5 font-medium">
                    <span className="font-bold text-amber-900">📌 देणे व्याज तरतूद (Provision):</span>{' '}
                    व्याज पोस्टिंगच्या वेळी <strong>Dr व्याज खर्च / Cr देणे व्याज तरतूद खाते</strong> अशी नोंद होईल. ग्राहकाची आरडी मुद्दल शिल्लक बदलणार नाही; खाते बंद करताना तरतूद व्याज आपोआप अदा होईल. (खाली क्र. २ देणे व्याज तरतूद लेजर मॅप करणे अनिवार्य आहे.)
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-2 gap-2.5">
              <div>
                <label className={labelClass}>
                  नियमित व्याजदर (% p.a.) <span className="text-red-500">*</span>
                </label>
                <input
                  type="number"
                  name="interestRate"
                  value={formData.interestRate}
                  onChange={handleChange}
                  onFocus={(e) => e.target.select()}
                  className={`${inputClass} font-bold text-emerald-700 font-mono`}
                  step="0.01"
                  min="0"
                  required
                />
              </div>

              <div>
                <label className={labelClass}>
                  मुदतपूर्व कपात दर (% p.a.) <span className="text-red-500">*</span>
                </label>
                <input
                  type="number"
                  name="prematurePenaltyRate"
                  value={formData.prematurePenaltyRate}
                  onChange={handleChange}
                  onFocus={(e) => e.target.select()}
                  className={`${inputClass} font-bold text-rose-700 font-mono`}
                  step="0.01"
                  min="0"
                  placeholder="1.00"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1.5 border-t border-gray-200">
              <div>
                <label className={labelClass}>किमान हप्ता मर्यादा (₹)</label>
                <input
                  type="number"
                  name="minimumInstallment"
                  value={formData.minimumInstallment}
                  onChange={handleChange}
                  onFocus={(e) => e.target.select()}
                  className={`${inputClass} font-mono`}
                  min="100"
                  required
                />
              </div>

              <div>
                <label className={labelClass}>कमाल हप्ता मर्यादा (₹)</label>
                <input
                  type="number"
                  name="maximumInstallment"
                  value={formData.maximumInstallment}
                  onChange={handleChange}
                  onFocus={(e) => e.target.select()}
                  className={`${inputClass} font-mono`}
                  min="100"
                  required
                />
              </div>

              <div>
                <label className={labelClass}>थकीत हप्ता दंड (₹/दर १०० रु.)</label>
                <input
                  type="number"
                  name="penaltyAmount"
                  value={formData.penaltyAmount}
                  onChange={handleChange}
                  onFocus={(e) => e.target.select()}
                  className={`${inputClass} font-mono`}
                  min="0"
                  required
                />
              </div>
            </div>
          </div>

          {/* Section 3: GL Ledger Mappings */}
          <div className="bg-primary/5 p-3.5 rounded-sm border border-primary/20 space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-primary/20 pb-1.5">
              <BookOpen className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">३. कोर बँकिंग खातावणी लेजर खाते मॅपिंग (GL Ledger Mappings)</h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  १. आरडी ठेव देयता खाते (RD Deposit Liability Ledger)
                </label>
                <SearchableSelect
                  name="rdLiabilityLedgerID"
                  value={formData.rdLiabilityLedgerID}
                  onChange={handleChange}
                  options={ledgerOptions}
                  placeholder="-- लेजर निवडा --"
                />
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  आरडी हप्ता जमा होणारे मुख्य देयता खाते.
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  २. आरडी देणे व्याज खाते (RD Interest Payable Ledger —{' '}
                  {(formData.interestPostingMethod || 'ProvisionToPayable') === 'ProvisionToPayable' ? (
                    <span className="text-red-600">अनिवार्य *</span>
                  ) : (
                    'ऐच्छिक'
                  )}
                  )
                </label>
                <SearchableSelect
                  name="interestPayableLedgerID"
                  value={formData.interestPayableLedgerID}
                  onChange={handleChange}
                  options={ledgerOptions}
                  placeholder="-- लेजर निवडा --"
                />
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  {(formData.interestPostingMethod || 'ProvisionToPayable') === 'ProvisionToPayable'
                    ? 'देणे व्याज तरतूद पद्धतीसाठी व्याज पोस्टिंग या खात्यावर जमा (Cr) व खाते बंद करताना नावे (Dr) होते.'
                    : 'साचलेले देय व्याज (Accrued Interest) खाते.'}
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  ३. आरडी व्याज खर्च खाते (RD Interest Expense Ledger)
                </label>
                <SearchableSelect
                  name="interestExpenseLedgerID"
                  value={formData.interestExpenseLedgerID}
                  onChange={handleChange}
                  options={ledgerOptions}
                  placeholder="-- लेजर निवडा --"
                />
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  नफा-तोटा खात्याशी संलग्न व्याज खर्च नोंद.
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  ४. आरडी दंड उत्पन्न खाते (RD Penalty Income Ledger)
                </label>
                <SearchableSelect
                  name="penaltyIncomeLedgerID"
                  value={formData.penaltyIncomeLedgerID}
                  onChange={handleChange}
                  options={ledgerOptions}
                  placeholder="-- लेजर निवडा --"
                />
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  थकीत हप्ता दंड उत्पन्न (Income) जमा नोंद.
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
                    या ठेव योजनेवर मुदतपूर्तीनंतर ओव्हरड्यू व्याज अनुज्ञेय आहे (Allow Post-Maturity Overdue Interest)
                  </span>
                  <span className="text-[10px] text-gray-500 block mt-0.5">
                    सदर पर्याय बंद ठेवल्यास मुदत संपल्यानंतर कितीही दिवसांनी ठेवीदार आला तरी मुदतीनंतरचे कोणतेही अतिरिक्त व्याज मिळणार नाही (ऑडिट आक्षेप टाळण्यासाठी).
                  </span>
                </div>
              </label>

              {formData.allowOverdueInterest && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3 bg-white rounded border border-amber-200 animate-in fade-in duration-150">
                  <div>
                    <label className={labelClass}>
                      मान्यताप्राप्त ओव्हरड्यू व्याजदर (% p.a.) <span className="text-red-500">*</span>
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
                      सामान्यतः संस्थेचा बचत ठेव दर (उदा. 3.00%).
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
              <span>{isEditing ? 'संपादन रद्द करा' : 'नवीन फॉर्म (Reset)'}</span>
            </button>

            <button
              type="submit"
              disabled={saving}
              className={`px-6 py-2 ${
                isEditing ? 'bg-amber-600 hover:bg-amber-700' : 'bg-primary hover:opacity-90'
              } text-white font-bold rounded-sm text-xs shadow-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-all`}
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'जतन होत आहे...' : isEditing ? 'बदल सेव्ह करा (Update)' : 'योजना सेव्ह करा (Save Scheme)'}</span>
            </button>
          </div>

        </form>
      </div>

      {/* ========================================================================= */}
      {/* POP-UP MODAL: SAVED RD SCHEMES LIST                                      */}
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
                <Repeat className="w-5 h-5 text-amber-200" />
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <span>नोंदवलेली आवर्ती ठेव (RD) योजना यादी (Saved RD Schemes List)</span>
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

            {/* Modal Alert Message */}
            {modalMessage && (
              <div className={`mx-2.5 mt-2.5 p-2.5 border rounded-md flex items-center gap-2 text-xs font-bold shadow-2xs ${
                modalIsSuccess ? 'bg-emerald-50 border-emerald-400 text-emerald-900 ring-1 ring-emerald-300' : 'bg-rose-50 border-rose-300 text-rose-800 ring-1 ring-rose-300'
              }`}>
                {modalIsSuccess ? <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" /> : <XCircle className="w-4 h-4 text-rose-600 shrink-0" />}
                <span className="flex-1">{modalMessage}</span>
                <button onClick={() => setModalMessage('')} className="font-bold text-gray-400 hover:text-gray-600 text-sm cursor-pointer">×</button>
              </div>
            )}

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
                      <th className="text-center whitespace-nowrap">कालावधी</th>
                      <th className="text-right whitespace-nowrap">व्याजदर (%)</th>
                      <th className="text-center whitespace-nowrap">व्याज पद्धत</th>
                      <th className="text-right whitespace-nowrap">थकीत दंड</th>
                      <th className="text-right whitespace-nowrap">मुदतपूर्व कपात</th>
                      <th className="text-left whitespace-nowrap">मॅप्ड देयता खाते</th>
                      <th className="text-center whitespace-nowrap">स्थिती</th>
                      <th className="text-center whitespace-nowrap">कृती</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSchemes.map((s, idx) => (
                      <tr key={s.rdSchemeID}>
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
                        <td className="text-center font-bold text-[#5A1A14] whitespace-nowrap">{s.durationMonths} महिने</td>
                        <td className="text-right font-bold text-emerald-700 font-mono whitespace-nowrap">{s.interestRate}%</td>
                        <td className="text-center text-[#5A1A14] whitespace-nowrap">
                          <div>{s.interestMethod || 'चक्रवाढ'} ({s.compoundingFrequency || 'त्रैमासिक'})</div>
                          <span
                            className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-bold border ${
                              s.interestPostingMethod === 'CapitalizeToPrincipal'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-amber-50 text-amber-900 border-amber-300'
                            }`}
                          >
                            {s.interestPostingMethod === 'CapitalizeToPrincipal' ? 'मुद्दलात जमा' : 'देणे व्याज तरतूद'}
                          </span>
                        </td>
                        <td className="text-right font-mono text-amber-800 whitespace-nowrap">₹{s.penaltyAmount ?? 0}/१००</td>
                        <td className="text-right font-mono text-rose-700 whitespace-nowrap">{s.prematurePenaltyRate}%</td>
                        <td className="text-left whitespace-nowrap">
                          {s.rdLiabilityLedger?.ledgerName ? (
                            <span className="bg-[#FDF4EF] text-[#7C2418] px-1.5 py-0.5 rounded border border-amber-300/70 font-semibold" title={s.rdLiabilityLedger.ledgerName}>
                              {s.rdLiabilityLedger.ledgerName}
                            </span>
                          ) : (
                            <span className="text-[#8C6858] italic">डिफॉल्ट आरडी ठेव लेजर</span>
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
                              onClick={() => {
                                handleEdit(s);
                                setShowListModal(false);
                              }} 
                              className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer"
                              title="योजना फॉर्ममध्ये लोड करा (Load in Form)"
                            >
                              <Edit2 className="w-3 h-3" />
                              <span>सुधारा</span>
                            </button>
                            <button 
                              type="button" 
                              onClick={() => setDeleteConfirm({ id: s.rdSchemeID, name: s.schemeName })} 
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
                        <td colSpan={12} className="px-6 py-10 text-center text-[#8C6858] font-bold">
                          कोणतीही आवर्ती ठेव योजना सापडली नाही.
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

      {/* Delete Confirmation Modal */}
      {deleteConfirm && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-[70] p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-md shadow-2xl border border-rose-200 max-w-md w-full p-4 space-y-3">
            <div className="flex items-center gap-2 text-rose-600 border-b border-rose-100 pb-2">
              <Trash2 className="w-5 h-5 shrink-0" />
              <h3 className="text-sm font-bold text-gray-900">योजना डिलीट करण्याची खात्री करा (Confirm Delete)</h3>
            </div>
            <p className="text-xs text-gray-700 leading-relaxed">
              तुम्हाला नक्की <strong className="font-bold text-rose-700">"{deleteConfirm.name}"</strong> ही आवर्ती ठेव योजना डिलीट करायची आहे का?
            </p>
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-[11px] text-rose-800 font-medium">
              ⚠️ टीप: जर या योजनेमध्ये आधीच ग्राहकांची आरडी खाती सुरू असतील तर बँकिंग डेटा सुरक्षेसाठी ही योजना डिलीट केली जाणार नाही.
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setDeleteConfirm(null)}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-bold transition-all cursor-pointer"
              >
                रद्द करा (Cancel)
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={executeDelete}
                className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{saving ? 'हटवत आहे...' : 'होय, योजना डिलीट करा'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
