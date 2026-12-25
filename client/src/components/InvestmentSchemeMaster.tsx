import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import {
  Briefcase,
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
  PieChart,
  Landmark,
  Building,
  Percent,
  FileSpreadsheet,
  X,
  Plus,
  Coins,
  TrendingUp,
  Calendar,
  AlertCircle
} from 'lucide-react';
import * as XLSX from 'xlsx';
import SearchableSelect from './SearchableSelect';
import { useAuth } from '../context/AuthContext';
import { isHeadOfficeUser, getLockedBranchId, resolveWriteBranchId } from '../utils/branchAccess';
import { invalidateApiCache } from '../utils/apiCache';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';

interface Ledger {
  ledgerID: number;
  ledgerName: string;
  accountGroup?: { groupName: string };
}

interface InvestmentScheme {
  schemeID: number;
  branchID: number | null;
  branchName?: string | null;
  investmentInstitutionID: number;
  institutionName?: string;
  investmentInstitution?: { institutionName: string; institutionType: string };
  schemeCode: string;
  schemeName: string;
  investmentType: string; // 'Deposit' | 'Share'
  fundPurpose?: string; // 'GENERAL' | 'RESERVE_FUND' | 'BUILDING_FUND' | 'OTHER_FUND'
  interestRate: number; // Deposit: Interest % | Share: Face Value ₹ or Dividend %
  durationType?: string; // 'Months' | 'Days'
  durationMonths: number; // Deposit: Duration in Months | Share: 0
  durationDays?: number | null; // Deposit: Duration in Days
  interestCalculationMethod: string; // Deposit: Simple/Quarterly/Monthly | Share: Dividend
  prematureWithdrawalRate: number; // Deposit: Premature Rate | Share: Expected Dividend %
  isActive: boolean;
  investmentAssetLedgerID?: number | null;
  interestIncomeLedgerID?: number | null;
  interestReceivableLedgerID?: number | null;
  tdsLedgerID?: number | null;
  investmentAssetLedger?: Ledger | null;
  interestIncomeLedger?: Ledger | null;
  interestReceivableLedger?: Ledger | null;
  tdsLedger?: Ledger | null;
}

interface Institution {
  institutionID: number;
  institutionName: string;
  institutionType: string;
}

const InvestmentSchemeMaster: React.FC = () => {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const [isGlobalScope, setIsGlobalScope] = useState<boolean>(isHOUser);
  const [schemes, setSchemes] = useState<InvestmentScheme[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [showListModal, setShowListModal] = useState(false);

  const formContainerRef = useRef<HTMLDivElement>(null);
  const schemeNameInputRef = useRef<HTMLInputElement>(null);

  const API_URL = '/api';

  const [formData, setFormData] = useState({
    branchID: isHOUser ? '' : String(lockedBranchId || resolveWriteBranchId(user)),
    investmentInstitutionID: 0,
    schemeCode: '',
    schemeName: '',
    investmentType: 'Deposit', // 'Deposit' | 'Share'
    fundPurpose: 'GENERAL',
    // Deposit specific fields:
    interestRate: 7.0, // % p.a.
    durationType: 'Months', // 'Months' | 'Days'
    durationMonths: 12, // months
    durationDays: 365, // days
    interestCalculationMethod: 'Simple', // Simple, Quarterly, Monthly, Yearly
    prematureWithdrawalRate: 5.5, // %
    // Share specific fields:
    faceValuePerShare: 100, // ₹ per share
    expectedDividendRate: 8.0, // %
    // Common GL Mappings:
    isActive: true,
    investmentAssetLedgerID: 0,
    interestIncomeLedgerID: 0,
    interestReceivableLedgerID: 0,
    tdsLedgerID: 0
  });

  useEffect(() => {
    fetchSchemes();
    fetchInstitutions();
    fetchBranches();
    fetchLedgers();
    fetchNextSchemeCode();
  }, []);

  const fetchNextSchemeCode = async () => {
    try {
      const res = await axios.get(`${API_URL}/InvestmentSchemes/NextCode`);
      if (res.data && res.data.nextCode) {
        setFormData(prev => ({ ...prev, schemeCode: res.data.nextCode }));
      }
    } catch (err) {
      console.error('Error fetching next investment scheme code', err);
    }
  };

  const fetchBranches = async () => {
    try {
      const response = await axios.get(`${API_URL}/Branches`);
      setBranches(response.data || []);
    } catch (err) {
      console.error('Error fetching branches', err);
    }
  };

  const fetchInstitutions = async () => {
    try {
      const response = await axios.get(`${API_URL}/InvestmentInstitutions`);
      const list = (response.data || []).map((i: any) => ({
        ...i,
        institutionID: Number(i.institutionID || i.institutionId || i.InvestmentInstitutionID || i.investmentInstitutionID || 0)
      }));
      setInstitutions(list);
    } catch (err) {
      console.error('Error fetching institutions', err);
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

  const getSchemeId = (s: any): number => {
    if (!s) return 0;
    if (typeof s === 'number') return s;
    const candidate = s.schemeID ?? s.schemeId ?? s.SchemeID ?? s.SchemeId ?? s.id ?? s.ID ?? s.Id;
    if (candidate !== undefined && candidate !== null && Number(candidate) > 0) {
      return Number(candidate);
    }
    for (const key of Object.keys(s)) {
      if (key.toLowerCase().includes('schemeid') || key.toLowerCase() === 'id') {
        const val = Number(s[key]);
        if (!isNaN(val) && val > 0) return val;
      }
    }
    return 0;
  };

  const fetchSchemes = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await axios.get(`${API_URL}/InvestmentSchemes`, {
        params: isHOUser ? { includeAll: true } : { branchId: lockedBranchId || resolveWriteBranchId(user) }
      });
      const rawData = response.data || [];
      const normalized = rawData.map((item: any) => {
        const sid = getSchemeId(item);
        return {
          ...item,
          schemeID: sid,
          branchID: (item.branchID ?? item.BranchID) ? Number(item.branchID ?? item.BranchID) : null,
          branchName: item.branchName ?? item.BranchName ?? null,
          investmentInstitutionID: Number(item.investmentInstitutionID || item.InvestmentInstitutionID || 0),
          schemeCode: item.schemeCode || item.SchemeCode || '',
          schemeName: item.schemeName || item.SchemeName || '',
          investmentType: item.investmentType || item.InvestmentType || 'Deposit',
          interestRate: Number(item.interestRate || item.InterestRate || 0),
          durationMonths: Number(item.durationMonths || item.DurationMonths || 0),
          interestCalculationMethod: item.interestCalculationMethod || item.InterestCalculationMethod || 'Simple',
          prematureWithdrawalRate: Number(item.prematureWithdrawalRate || item.PrematureWithdrawalRate || 0),
          isActive: item.isActive !== undefined ? Boolean(item.isActive) : (item.IsActive !== undefined ? Boolean(item.IsActive) : true),
          investmentAssetLedgerID: item.investmentAssetLedgerID || item.InvestmentAssetLedgerID || 0,
          interestIncomeLedgerID: item.interestIncomeLedgerID || item.InterestIncomeLedgerID || 0,
          interestReceivableLedgerID: item.interestReceivableLedgerID || item.InterestReceivableLedgerID || 0,
          tdsLedgerID: item.tdsLedgerID || item.TdsLedgerID || 0,
          institutionName: item.investmentInstitution?.institutionName || item.institutionName || ''
        };
      });
      setSchemes(normalized);
    } catch (err) {
      console.error('Error fetching investment schemes', err);
      setError('गुंतवणूक योजना लोड करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement> | { target: { name?: string; value: any } }) => {
    const { name, value, type } = e.target as any;
    let val: any = value;
    if (type === 'checkbox') {
      val = (e.target as HTMLInputElement).checked;
    }
    setFormData(prev => ({ ...prev, [name]: val }));
  };

  const handleCategorySwitch = (type: 'Deposit' | 'Share') => {
    setFormData(prev => ({
      ...prev,
      investmentType: type,
      // If switching to Share, clear duration & premature rate
      durationMonths: type === 'Share' ? 0 : (prev.durationMonths || 12),
      interestCalculationMethod: type === 'Share' ? 'Dividend' : (prev.interestCalculationMethod === 'Dividend' ? 'Simple' : prev.interestCalculationMethod),
      interestReceivableLedgerID: type === 'Share' ? 0 : prev.interestReceivableLedgerID
    }));
  };

  const resetForm = () => {
    setIsEditMode(false);
    setEditId(null);
    setIsGlobalScope(isHOUser);
    setFormData({
      branchID: isHOUser ? '' : String(lockedBranchId || resolveWriteBranchId(user)),
      investmentInstitutionID: 0,
      schemeCode: '',
      schemeName: '',
      investmentType: 'Deposit',
      fundPurpose: 'GENERAL',
      interestRate: 7.0,
      durationType: 'Months',
      durationMonths: 12,
      durationDays: 365,
      interestCalculationMethod: 'Simple',
      prematureWithdrawalRate: 5.5,
      faceValuePerShare: 100,
      expectedDividendRate: 8.0,
      isActive: true,
      investmentAssetLedgerID: 0,
      interestIncomeLedgerID: 0,
      interestReceivableLedgerID: 0,
      tdsLedgerID: 0
    });
    fetchNextSchemeCode();
    setError('');
  };

  const handleEdit = (scheme: InvestmentScheme) => {
    const sId = getSchemeId(scheme);
    const isShare = scheme.investmentType === 'Share';
    const durType = scheme.durationType || 'Months';
    const durMonths = scheme.durationMonths || 0;
    const durDays = scheme.durationDays != null ? Number(scheme.durationDays) : (durMonths ? durMonths * 30 : 91);
    setIsEditMode(true);
    setEditId(sId);
    const scBranch = scheme.branchID && Number(scheme.branchID) > 0 ? Number(scheme.branchID) : null;
    setIsGlobalScope(isHOUser ? !scBranch : false);
    setFormData({
      branchID: scBranch ? String(scBranch) : (isHOUser ? '' : String(lockedBranchId || resolveWriteBranchId(user))),
      investmentInstitutionID: Number(scheme.investmentInstitutionID || 0),
      schemeCode: scheme.schemeCode || '',
      schemeName: scheme.schemeName || '',
      investmentType: scheme.investmentType || 'Deposit',
      fundPurpose: scheme.fundPurpose || 'GENERAL',
      interestRate: isShare ? 0 : (scheme.interestRate || 0),
      durationType: isShare ? 'Months' : durType,
      durationMonths: isShare ? 0 : durMonths,
      durationDays: isShare ? 0 : durDays,
      interestCalculationMethod: scheme.interestCalculationMethod || (isShare ? 'Dividend' : 'Simple'),
      prematureWithdrawalRate: isShare ? 0 : (scheme.prematureWithdrawalRate || 0),
      faceValuePerShare: isShare ? (scheme.interestRate || 100) : 100,
      expectedDividendRate: isShare ? (scheme.prematureWithdrawalRate || 8.0) : 8.0,
      isActive: scheme.isActive ?? true,
      investmentAssetLedgerID: scheme.investmentAssetLedgerID || 0,
      interestIncomeLedgerID: scheme.interestIncomeLedgerID || 0,
      interestReceivableLedgerID: isShare ? 0 : (scheme.interestReceivableLedgerID || 0),
      tdsLedgerID: scheme.tdsLedgerID || 0
    });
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!formData.investmentInstitutionID || Number(formData.investmentInstitutionID) === 0) {
      setError('कृपया गुंतवणूक संस्था किंवा बँक निवडा.');
      return;
    }

    if (!formData.schemeName.trim()) {
      setError('कृपया योजनेचे नाव टाका.');
      return;
    }

    const isShare = formData.investmentType === 'Share';

    const isDays = formData.durationType === 'Days';
    const durDays = parseInt(formData.durationDays?.toString() || '0', 10) || 0;
    const durMonths = parseInt(formData.durationMonths?.toString() || '0', 10) || 0;

    if (!isGlobalScope && (!formData.branchID || Number(formData.branchID) <= 0)) {
      setError('विशिष्ट शाखेसाठी योजना तयार करताना शाखा निवडणे अनिवार्य आहे.');
      return;
    }
    const resolvedBranchID = isHOUser
      ? (isGlobalScope ? null : Number(formData.branchID))
      : (lockedBranchId || resolveWriteBranchId(user));

    // Core Banking Data Payload
    const payload = {
      branchID: resolvedBranchID,
      investmentInstitutionID: Number(formData.investmentInstitutionID),
      schemeCode: formData.schemeCode.trim(),
      schemeName: formData.schemeName.trim(),
      investmentType: formData.investmentType,
      fundPurpose: formData.fundPurpose || 'GENERAL',
      // For Deposit: interestRate & prematureWithdrawalRate
      // For Share: interestRate stores Face Value, prematureWithdrawalRate stores Expected Dividend %
      interestRate: isShare 
        ? (parseFloat(formData.faceValuePerShare.toString()) || 100)
        : (parseFloat(formData.interestRate.toString()) || 0),
      durationType: isShare ? 'Months' : formData.durationType,
      durationMonths: isShare 
        ? 0 
        : (isDays ? Math.max(1, Math.round(durDays / 30)) : durMonths),
      durationDays: isShare 
        ? null 
        : (isDays ? durDays : (durMonths * 30)),
      interestCalculationMethod: isShare ? 'Dividend' : formData.interestCalculationMethod,
      prematureWithdrawalRate: isShare 
        ? (parseFloat(formData.expectedDividendRate.toString()) || 0)
        : (parseFloat(formData.prematureWithdrawalRate.toString()) || 0),
      isActive: formData.isActive,
      investmentAssetLedgerID: Number(formData.investmentAssetLedgerID) || null,
      interestIncomeLedgerID: Number(formData.interestIncomeLedgerID) || null,
      interestReceivableLedgerID: isShare ? null : (Number(formData.interestReceivableLedgerID) || null),
      tdsLedgerID: Number(formData.tdsLedgerID) || null
    };

    setSaving(true);
    try {
      if (isEditMode && editId) {
        await axios.put(`${API_URL}/InvestmentSchemes/${editId}`, {
          ...payload,
          schemeID: editId
        });
        setSaveSuccessModal({
          title: 'गुंतवणूक योजना अद्ययावत!',
          subtitle: 'गुंतवणूक योजना यशस्वीरीत्या अद्ययावत (Updated) झाली!',
        });
      } else {
        await axios.post(`${API_URL}/InvestmentSchemes`, payload);
        setSaveSuccessModal({
          title: 'नवीन गुंतवणूक योजना सेव्ह!',
          subtitle: 'नवीन गुंतवणूक योजना यशस्वीरीत्या सेव्ह (Saved) झाली!',
        });
      }

      invalidateApiCache('/api/investmentschemes');
      await fetchSchemes();
      resetForm();
    } catch (err: any) {
      console.error('Error saving investment scheme', err);
      let errorMsg = 'गुंतवणूक योजना जतन करताना त्रुटी आली.';
      if (typeof err.response?.data === 'string' && err.response.data.trim()) {
        errorMsg = err.response.data;
      } else if (err.response?.data?.message) {
        errorMsg = err.response.data.message;
      } else if (err.response?.data?.detail) {
        errorMsg = err.response.data.detail;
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

  const handleDelete = async (scheme: any) => {
    const sId = getSchemeId(scheme);
    if (!sId) return;

    if (!window.confirm('तुम्हाला खरोखर ही गुंतवणूक योजना काढून टाकायची आहे का?')) return;
    try {
      await axios.delete(`${API_URL}/InvestmentSchemes/${sId}`);
      setSaveSuccessModal({
        title: 'गुंतवणूक योजना काढली!',
        subtitle: 'गुंतवणूक योजना यशस्वीरीत्या काढून टाकली!',
      });
      fetchSchemes();
      if (editId === sId) resetForm();
    } catch (err: any) {
      console.error('Error deleting scheme', err);
      setError(typeof err.response?.data === 'string' ? err.response.data : 'योजना काढून टाकताना त्रुटी आली.');
    }
  };

  const handleExportExcel = () => {
    if (filteredSchemes.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
    const rows = filteredSchemes.map((s, i) => {
      const isShare = s.investmentType === 'Share';
      return {
        'अ.क्र.': i + 1,
        'योजना कोड': s.schemeCode,
        'योजनेचे नाव': s.schemeName,
        'संस्था / बँक': s.investmentInstitution?.institutionName || s.institutionName || '-',
        'गुंतवणूक वर्गवारी': isShare ? 'शेअर्स मधील गुंतवणूक' : 'ठेवी मधील गुंतवणूक',
        'मुदत / कालावधी': isShare ? 'लागू नाही (कायमस्वरूपी)' : (s.durationType === 'Days' ? `${s.durationDays || s.durationMonths * 30} दिवस` : `${s.durationMonths} महिने`),
        'व्याजदर / दर्शनी मूल्य': isShare ? `दर्शनी मूल्य: ₹${s.interestRate}` : `${s.interestRate}% p.a.`,
        'परतावा / पद्धत': isShare ? `अपेक्षित लाभांश: ${s.prematureWithdrawalRate}%` : s.interestCalculationMethod,
        'मालमत्ता खाते': s.investmentAssetLedger?.ledgerName || 'डिफॉल्ट',
        'स्थिती': s.isActive ? 'सक्रिय' : 'बंद'
      };
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'InvestmentSchemes');
    XLSX.writeFile(wb, `Investment_Schemes_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const ledgerOptions = [
    { value: 0, label: '-- डिफॉल्ट सिस्टीम लेजर वापरा --' },
    ...ledgers.map(l => ({
      value: l.ledgerID,
      label: `${l.ledgerID} - ${l.ledgerName}${l.accountGroup ? ` (${l.accountGroup.groupName})` : ''}`
    }))
  ];

  const institutionOptions = [
    { value: 0, label: '-- संस्था निवडा --' },
    ...institutions
      .filter((i: any) => Number(i.institutionID || i.institutionId || i.InvestmentInstitutionID || i.investmentInstitutionID || 0) > 0)
      .map((i: any) => {
        const id = Number(i.institutionID || i.institutionId || i.InvestmentInstitutionID || i.investmentInstitutionID || 0);
        return {
          value: id,
          label: `${i.institutionName || i.name || 'संस्था'} (${i.institutionType || 'Bank'}${i.institutionBranchName ? ' - ' + i.institutionBranchName : ''})`
        };
      })
  ];

  const filteredSchemes = schemes.filter((s) => {
    const instName = s.investmentInstitution?.institutionName || s.institutionName || '';
    return (
      s.schemeCode.toLowerCase().includes(searchTerm.toLowerCase()) ||
      s.schemeName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      instName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (s.investmentType || '').toLowerCase().includes(searchTerm.toLowerCase())
    );
  });

  // KPI Calculations
  const depositSchemesCount = schemes.filter(s => s.investmentType === 'Deposit').length;
  const shareSchemesCount = schemes.filter(s => s.investmentType === 'Share').length;
  const activeCount = schemes.filter(s => s.isActive).length;
  const mappedLedgersCount = schemes.filter(s => s.investmentAssetLedgerID && s.investmentAssetLedgerID > 0).length;

  const isShareMode = formData.investmentType === 'Share';

  const labelClass = 'block text-[11px] font-bold text-gray-700 mb-0.5';
  const inputClass = 'w-full text-[11px] border border-gray-300 rounded-sm px-2 py-1 focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none bg-white text-gray-900 font-medium transition duration-150 h-[28px]';

  return (
    <div className="cbs-page-canvas p-2 sm:p-3 max-w-6xl mx-auto min-h-screen flex flex-col text-[11px] font-sans">
      
      {/* Top Sleek CBS Header Banner */}
      <div className="cbs-top-banner px-3.5 py-2.5 mb-3 flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#FDF4EF] border border-amber-300/80 flex items-center justify-center text-[#7C2418] shadow-2xs">
            <Briefcase size={18} className="stroke-[2.5]" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-[#4A1410] tracking-tight flex items-center gap-2">
              <span>गुंतवणूक योजना मास्टर</span>
              <span className="text-[10px] font-semibold text-[#9A3412] font-mono hidden sm:inline">(Investment Scheme Master)</span>
              {isEditMode && (
                <span className="bg-amber-100 text-amber-900 text-[10px] font-black px-2 py-0.5 rounded-full border border-amber-300 animate-pulse">
                  ✏️ संपादन चालू (#{formData.schemeCode})
                </span>
              )}
            </h1>
            <p className="text-[11px] text-[#7A5045] font-medium">
              बँकेच्या शेअर्स व ठेवी मधील (Share & Deposit Investments) गुंतवणूक योजना व खातावणी लेजर (GL Mappings) व्यवस्थापन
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
            className="px-3.5 py-1.5 bg-primary hover:opacity-90 text-white rounded-sm text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
            title="सर्व गुंतवणूक योजना यादी पॉप-अप मध्ये पहा"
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
            <Landmark className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">ठेव गुंतवणूक योजना (Deposits)</div>
            <div className="text-sm font-black text-gray-900">{depositSchemesCount}</div>
          </div>
        </div>

        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-orange-50 text-[#9A3412] border border-amber-200 rounded">
            <PieChart className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">शेअर्स भांडवल योजना (Shares)</div>
            <div className="text-sm font-black text-[#5A1A14]">{shareSchemesCount}</div>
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
      <div 
        ref={formContainerRef}
        className={`bg-white p-3.5 sm:p-4 rounded-sm shadow-xs border space-y-3 transition-all duration-300 ${
          isEditMode ? 'border-primary ring-2 ring-primary/20 bg-amber-50/20' : 'border-gray-200'
        }`}
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          
          {/* Section 1: Institution & Category */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center justify-between border-b border-gray-200 pb-1.5">
              <div className="flex items-center gap-1.5">
                <Landmark className="w-4 h-4 text-primary" />
                <h2 className="text-xs font-bold text-primary">१. गुंतवणूक वर्गवारी व संस्था (Category & Institution)</h2>
              </div>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                isShareMode 
                  ? 'bg-orange-50 text-[#7C2418] border-amber-300' 
                  : 'bg-amber-50 text-[#7C2418] border-amber-300'
              }`}>
                {isShareMode ? '📊 शेअर्स भांडवल गुंतवणूक मोड' : '🏛️ बँक मुदत ठेव गुंतवणूक मोड'}
              </span>
            </div>

            {/* Investment Category Radio Toggle */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleCategorySwitch('Deposit')}
                className={`flex items-center justify-center gap-2 p-2.5 rounded-sm border font-bold text-xs transition cursor-pointer ${
                  !isShareMode
                    ? 'bg-primary text-white border-primary shadow-xs ring-1 ring-primary'
                    : 'bg-white text-gray-700 border-gray-300 hover:bg-slate-50'
                }`}
              >
                <Landmark className="w-4 h-4" />
                <div className="text-left">
                  <div className="leading-tight">ठेवी मधील गुंतवणूक (Deposit Investment)</div>
                  <div className={`text-[9px] font-normal ${!isShareMode ? 'text-white/80' : 'text-gray-500'}`}>
                    बँकांमधील मुदत ठेवी, फिक्स डिपॉझिट्स (FD / RD / Call Deposits)
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleCategorySwitch('Share')}
                className={`flex items-center justify-center gap-2 p-2.5 rounded-sm border font-bold text-xs transition cursor-pointer ${
                  isShareMode
                    ? 'bg-[#7C2418] text-white border-[#7C2418] shadow-xs ring-1 ring-[#B44814]'
                    : 'bg-white text-gray-700 border-gray-300 hover:bg-slate-50'
                }`}
              >
                <PieChart className="w-4 h-4" />
                <div className="text-left">
                  <div className="leading-tight">शेअर्स मधील गुंतवणूक (Share Capital Investment)</div>
                  <div className={`text-[9px] font-normal ${isShareMode ? 'text-white/80' : 'text-gray-500'}`}>
                    जिल्हा बँक, शिखर बँक, फेडरेशन मधील कायमस्वरूपी शेअर्स भांडवल
                  </div>
                </div>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-2.5 pt-1.5 border-t border-gray-200">
              <div className="sm:col-span-2 md:col-span-2">
                <label className={labelClass}>लागू व्याप्ती (Applicability Scope) <span className="text-red-500">*</span></label>
                <div className="flex gap-1.5">
                  <select
                    value={isGlobalScope ? 'global' : 'branch'}
                    disabled={!isHOUser}
                    onChange={(e) => {
                      const nextGlobal = e.target.value === 'global';
                      setIsGlobalScope(nextGlobal);
                      if (nextGlobal) {
                        setFormData(prev => ({ ...prev, branchID: '' }));
                      } else if (!formData.branchID) {
                        const fallback = Number(globalBranchId || branches[0]?.branchID || 0);
                        if (fallback > 0) setFormData(prev => ({ ...prev, branchID: String(fallback) }));
                      }
                    }}
                    className={`${inputClass} font-bold text-primary flex-1 ${!isHOUser ? 'bg-slate-100 cursor-not-allowed' : ''}`}
                  >
                    {isHOUser && <option value="global">🏛️ सर्व शाखांना लागू (Global)</option>}
                    <option value="branch">🏢 विशिष्ट शाखेसाठी (Branch Only)</option>
                  </select>
                  {!isGlobalScope && (
                    <select
                      value={formData.branchID}
                      disabled={!isHOUser}
                      onChange={(e) => setFormData(prev => ({ ...prev, branchID: e.target.value }))}
                      className={`${inputClass} font-semibold flex-1 ${!isHOUser ? 'bg-slate-100 cursor-not-allowed' : ''}`}
                    >
                      <option value="">-- शाखा निवडा --</option>
                      {branches.map((b: any) => (
                        <option key={b.branchID} value={String(b.branchID)}>
                          {b.branchName}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-0.5">
                  <label className="text-[11px] font-bold text-gray-700">
                    संस्था / बँक <span className="text-red-500">*</span>
                  </label>
                  <a
                    href="?page=settings&category=schemes&sub=inv-institution-sub"
                    className="text-[10px] font-bold text-primary hover:underline flex items-center gap-0.5"
                    title="नवीन बँक किंवा संस्था नोंदणी करा"
                  >
                    + नवीन संस्था जोडा
                  </a>
                </div>
                <SearchableSelect
                  name="investmentInstitutionID"
                  value={formData.investmentInstitutionID}
                  onChange={handleChange}
                  options={institutionOptions}
                  placeholder="-- संस्था निवडा --"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-0.5">
                  <label className={labelClass}>
                    योजना कोड <span className="text-red-500">*</span>
                  </label>
                  <span className="text-[9px] font-bold text-primary bg-primary/10 px-1 rounded border border-primary/20">⚡ ऑटो</span>
                </div>
                <input
                  type="text"
                  name="schemeCode"
                  value={formData.schemeCode}
                  onChange={handleChange}
                  className={`${inputClass} font-mono font-bold text-primary bg-slate-100`}
                  required
                  placeholder="उदा. INV001"
                />
              </div>

              <div>
                <label className={labelClass}>
                  योजनेचे नाव <span className="text-red-500">*</span>
                </label>
                <input
                  ref={schemeNameInputRef}
                  type="text"
                  name="schemeName"
                  value={formData.schemeName}
                  onChange={handleChange}
                  className={`${inputClass} ${isEditMode ? 'border-primary bg-amber-50/40 font-semibold' : ''}`}
                  required
                  placeholder={isShareMode ? 'उदा. जिल्हा बँक शेअर्स भांडवल गुंतवणूक' : 'उदा. जिल्हा बँक मुदत ठेव योजना'}
                />
              </div>

              <div>
                <label className={labelClass}>
                  निधी गुंतवणूक उद्देश (MIS वर्गीकरण)
                </label>
                <select
                  name="fundPurpose"
                  value={formData.fundPurpose}
                  onChange={handleChange}
                  className={inputClass}
                >
                  <option value="GENERAL">सर्वसाधारण / SLR तरल गुंतवणूक</option>
                  <option value="RESERVE_FUND">राखीव निधीची स्वतंत्र गुंतवणूक</option>
                  <option value="BUILDING_FUND">इमारत निधीची स्वतंत्र गुंतवणूक</option>
                  <option value="OTHER_FUND">इतर राखीव निधी गुंतवणूक</option>
                </select>
              </div>
            </div>
          </div>

          {/* ========================================================================= */}
          {/* Section 2: DYNAMIC PARAMETERS BASED ON CATEGORY (Deposit vs Share)        */}
          {/* ========================================================================= */}
          {!isShareMode ? (
            /* DEPOSIT INVESTMENT SECTION */
            <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5 animate-in fade-in duration-200">
              <div className="flex items-center justify-between border-b border-gray-200 pb-1.5">
                <div className="flex items-center gap-1.5">
                  <Percent className="w-4 h-4 text-primary" />
                  <h2 className="text-xs font-bold text-primary">२. ठेव मुदत, व्याजदर व परतावा पद्धत (Term Deposit Duration, Rates & Method)</h2>
                </div>
                <span className="text-[10px] text-gray-500 font-medium">बँक मुदत ठेव नियमावली</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
                <div>
                  <label className={labelClass}>
                    व्याजदर (% p.a.) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    name="interestRate"
                    value={formData.interestRate}
                    onChange={handleChange}
                    onFocus={(e) => e.target.select()}
                    className={`${inputClass} font-bold text-emerald-700 font-mono`}
                    placeholder="उदा. 7.5"
                    required={!isShareMode}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-0.5">
                    <label className={labelClass}>
                      मुदत (कालावधी) <span className="text-red-500">*</span>
                    </label>
                    {/* Unit Switch: महिने vs दिवस */}
                    <div className="inline-flex rounded-xs border border-gray-300 p-0.5 bg-slate-100 text-[10px] font-bold">
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, durationType: 'Months' }))}
                        className={`px-1.5 py-0.5 rounded-xs transition-colors cursor-pointer ${
                          formData.durationType === 'Months'
                            ? 'bg-primary text-white shadow-2xs'
                            : 'text-gray-600 hover:text-gray-900'
                        }`}
                      >
                        महिने
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, durationType: 'Days' }))}
                        className={`px-1.5 py-0.5 rounded-xs transition-colors cursor-pointer ${
                          formData.durationType === 'Days'
                            ? 'bg-primary text-white shadow-2xs'
                            : 'text-gray-600 hover:text-gray-900'
                        }`}
                      >
                        दिवस
                      </button>
                    </div>
                  </div>

                  {formData.durationType === 'Days' ? (
                    <div className="relative">
                      <input
                        type="number"
                        name="durationDays"
                        value={formData.durationDays || ''}
                        onChange={handleChange}
                        className={`${inputClass} font-mono font-bold text-[#5A1A14] bg-amber-50/40 pr-12`}
                        placeholder="उदा. 91, 180"
                        required={!isShareMode}
                      />
                      <span className="absolute right-2 top-1 text-[11px] font-bold text-[#9A3412] pointer-events-none">
                        दिवस
                      </span>
                    </div>
                  ) : (
                    <div className="relative">
                      <input
                        type="number"
                        name="durationMonths"
                        value={formData.durationMonths || ''}
                        onChange={handleChange}
                        className={`${inputClass} font-mono font-bold pr-14`}
                        placeholder="उदा. 12, 24"
                        required={!isShareMode}
                      />
                      <span className="absolute right-2 top-1 text-[11px] font-bold text-gray-500 pointer-events-none">
                        महिने
                      </span>
                    </div>
                  )}
                  <span className="text-[9px] text-gray-500 block mt-0.5">
                    {formData.durationType === 'Days' 
                      ? 'अल्पमुदत ठेव (उदा. 15, 30, 45, 91, 180 दिवस)' 
                      : 'नियमित ठेव (उदा. 12, 24, 36, 60 महिने)'}
                  </span>
                </div>

                <div>
                  <label className={labelClass}>व्याज आकारणी व पेआउट पद्धत</label>
                  <select
                    name="interestCalculationMethod"
                    value={formData.interestCalculationMethod}
                    onChange={handleChange}
                    className={inputClass}
                  >
                    <option value="Simple">साधे व्याज (Simple Interest)</option>
                    <option value="Quarterly">त्रैमासिक चक्रवाढ (Quarterly Compounding)</option>
                    <option value="Monthly">मासिक पेआउट (Monthly MIS Payout)</option>
                    <option value="Yearly">वार्षिक चक्रवाढ (Yearly Compounding)</option>
                  </select>
                </div>

                <div>
                  <label className={labelClass}>मुदतीपूर्व मोडणी कपात दर (%)</label>
                  <input
                    type="number"
                    step="0.01"
                    name="prematureWithdrawalRate"
                    value={formData.prematureWithdrawalRate}
                    onChange={handleChange}
                    onFocus={(e) => e.target.select()}
                    className={`${inputClass} font-bold text-rose-700 font-mono`}
                    placeholder="उदा. 5.5"
                  />
                </div>
              </div>

              <div className="pt-1 flex items-center justify-between">
                <label className="flex items-center space-x-2 cursor-pointer bg-slate-50 p-1.5 rounded-sm border border-slate-200 w-full sm:w-auto inline-flex hover:bg-primary/5 transition-colors">
                  <input
                    type="checkbox"
                    name="isActive"
                    checked={formData.isActive}
                    onChange={handleChange as any}
                    className="h-4 w-4 text-primary focus:ring-primary border-gray-300 rounded cursor-pointer"
                  />
                  <span className="text-xs font-bold text-gray-800">ही मुदत ठेव योजना सक्रीय आहे (Is Active)</span>
                </label>
                <span className="text-[10px] text-gray-500">मुदतपूर्तीनंतर ऑटो-रिन्यूअल किंवा खाते जमा नियम लागू होतील.</span>
              </div>
            </div>
          ) : (
            /* SHARE CAPITAL INVESTMENT SECTION */
            <div className="bg-orange-50/40 p-3.5 rounded-sm border border-amber-200 border-t-2 border-[#7C2418] space-y-2.5 animate-in fade-in duration-200">
              <div className="flex items-center justify-between border-b border-amber-200 pb-1.5">
                <div className="flex items-center gap-1.5">
                  <Coins className="w-4 h-4 text-[#7C2418]" />
                  <h2 className="text-xs font-bold text-[#5A1A14]">२. शेअर्स भांडवल व लाभांश तपशील (Share Capital & Dividend Details)</h2>
                </div>
                <span className="text-[10px] bg-orange-100 text-[#5A1A14] font-bold px-2 py-0.5 rounded border border-amber-300">
                  🏛️ कायमस्वरूपी भांडवली मालमत्ता (Permanent Equity)
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                <div>
                  <label className={labelClass}>
                    दर्शनी मूल्य प्रति शेअर (Face Value ₹) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    step="1"
                    name="faceValuePerShare"
                    value={formData.faceValuePerShare}
                    onChange={handleChange}
                    onFocus={(e) => e.target.select()}
                    className={`${inputClass} font-bold text-[#5A1A14] font-mono`}
                    placeholder="उदा. 100, 500, 1000"
                    required={isShareMode}
                  />
                  <span className="text-[10px] text-gray-500 block mt-0.5">
                    संस्थेच्या एका शेअरचे अधिकृत दर्शनी मूल्य (उदा. ₹100 किंवा ₹1,000)
                  </span>
                </div>

                <div>
                  <label className={labelClass}>
                    अपेक्षित / सरासरी लाभांश दर (% Expected Dividend p.a.)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    name="expectedDividendRate"
                    value={formData.expectedDividendRate}
                    onChange={handleChange}
                    onFocus={(e) => e.target.select()}
                    className={`${inputClass} font-bold text-emerald-700 font-mono`}
                    placeholder="उदा. 8.0"
                  />
                  <span className="text-[10px] text-gray-500 block mt-0.5">
                    वार्षिक सर्वसाधारण सभेत (AGM) मिळणारा अंदाजित लाभांश परतावा
                  </span>
                </div>

                <div>
                  <label className={labelClass}>शेअर्स लाभांश प्रकार (Dividend Type)</label>
                  <div className="px-2 py-1 bg-white border border-amber-200 rounded-sm h-[28px] flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-[#9A3412]" />
                    <span className="text-[11px] font-bold text-[#5A1A14]">वार्षिक लाभांश (Annual Dividend by AGM)</span>
                  </div>
                  <span className="text-[10px] text-gray-500 block mt-0.5">
                    शेअर्सवर मासिक व्याज नसते; लाभांश जाहीर झाल्यावर थेट जमा होतो.
                  </span>
                </div>
              </div>

              <div className="pt-1 flex items-center justify-between border-t border-amber-100">
                <label className="flex items-center space-x-2 cursor-pointer bg-white p-1.5 rounded-sm border border-amber-200 w-full sm:w-auto inline-flex hover:bg-orange-50 transition-colors">
                  <input
                    type="checkbox"
                    name="isActive"
                    checked={formData.isActive}
                    onChange={handleChange as any}
                    className="h-4 w-4 text-[#9A3412] focus:ring-[#B44814] border-gray-300 rounded cursor-pointer"
                  />
                  <span className="text-xs font-bold text-gray-800">ही शेअर्स गुंतवणूक योजना सक्रीय आहे (Is Active)</span>
                </label>
                <span className="text-[10px] text-[#7C2418] font-medium">
                  टीप: शेअर्स भांडवलाला कोणतीही मुदतपूर्ती तारीख (Maturity Date) नसते.
                </span>
              </div>
            </div>
          )}

          {/* ========================================================================= */}
          {/* Section 3: GL LEDGER MAPPINGS (Deposit vs Share)                         */}
          {/* ========================================================================= */}
          {!isShareMode ? (
            /* DEPOSIT GL MAPPINGS (3 Ledgers) */
            <div className="bg-primary/5 p-3.5 rounded-sm border border-primary/20 space-y-2.5">
              <div className="flex items-center justify-between border-b border-primary/20 pb-1.5">
                <div className="flex items-center gap-1.5">
                  <BookOpen className="w-4 h-4 text-primary" />
                  <h2 className="text-xs font-bold text-primary">३. ठेव गुंतवणूक खातावणी लेजर खाते मॅपिंग (Deposit GL Ledger Mappings)</h2>
                </div>
                <span className="text-[10px] text-gray-500 font-mono">Asset & Interest Receivables</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                    १. ठेव गुंतवणूक मालमत्ता खाते (Term Deposit Asset Ledger)
                  </label>
                  <SearchableSelect
                    name="investmentAssetLedgerID"
                    value={formData.investmentAssetLedgerID}
                    onChange={handleChange}
                    options={ledgerOptions}
                    placeholder="-- मालमत्ता खाते निवडा --"
                  />
                  <span className="text-[10px] text-gray-500 block mt-0.5">
                    ठेव मुद्दल रक्कम जमा/नावे होणारे मालमत्ता (Asset Dr) खाते.
                  </span>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                    २. गुंतवणूक व्याज उत्पन्न खाते (Interest Income Ledger)
                  </label>
                  <SearchableSelect
                    name="interestIncomeLedgerID"
                    value={formData.interestIncomeLedgerID}
                    onChange={handleChange}
                    options={ledgerOptions}
                    placeholder="-- उत्पन्न खाते निवडा --"
                  />
                  <span className="text-[10px] text-gray-500 block mt-0.5">
                    मिळणारे ठेव व्याज उत्पन्न (Income Cr) नोंद खाते.
                  </span>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                    ३. येणे बाकी / संचित व्याज खाते (Accrued Interest Ledger)
                  </label>
                  <SearchableSelect
                    name="interestReceivableLedgerID"
                    value={formData.interestReceivableLedgerID}
                    onChange={handleChange}
                    options={ledgerOptions}
                    placeholder="-- येणे व्याज खाते निवडा --"
                  />
                  <span className="text-[10px] text-gray-500 block mt-0.5">
                    ३१ मार्च अखेर साचलेले येणे व्याज (Current Asset Dr) खाते.
                  </span>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                    ४. TDS / कर कपात खाते (TDS Receivable / Deduction Ledger)
                  </label>
                  <SearchableSelect
                    name="tdsLedgerID"
                    value={formData.tdsLedgerID}
                    onChange={handleChange}
                    options={ledgerOptions}
                    placeholder="-- TDS / कर कपात खाते निवडा --"
                  />
                  <span className="text-[10px] text-gray-500 block mt-0.5">
                    मुदतपूर्ती/मोडणी/नूतनीकरण वेळी कपात होणाऱ्या TDS साठी डायनॅमिक जी.एल. लेजर (Dr).
                  </span>
                </div>
              </div>
            </div>
          ) : (
            /* SHARE GL MAPPINGS (2 Ledgers - Asset & Dividend Income) */
            <div className="bg-orange-50/50 p-3.5 rounded-sm border border-amber-200 space-y-2.5">
              <div className="flex items-center justify-between border-b border-amber-200 pb-1.5">
                <div className="flex items-center gap-1.5">
                  <BookOpen className="w-4 h-4 text-[#5A1A14]" />
                  <h2 className="text-xs font-bold text-[#5A1A14]">३. शेअर्स खातावणी लेजर खाते मॅपिंग (Share Capital GL Ledger Mappings)</h2>
                </div>
                <span className="text-[10px] text-[#7C2418] font-mono">Permanent Asset & Dividend</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                    १. इतर सहकारी संस्था शेअर्स गुंतवणूक खाते (Shares Asset Ledger)
                  </label>
                  <SearchableSelect
                    name="investmentAssetLedgerID"
                    value={formData.investmentAssetLedgerID}
                    onChange={handleChange}
                    options={ledgerOptions}
                    placeholder="-- शेअर्स मालमत्ता खाते निवडा --"
                  />
                  <span className="text-[10px] text-gray-500 block mt-0.5">
                    खरेदी केलेल्या शेअर्सचे कायमस्वरूपी भांडवली मालमत्ता खाते (उदा. DCC बँक शेअर्स खाते - Asset Dr).
                  </span>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                    २. शेअर्स लाभांश उत्पन्न खाते (Dividend Received Income Ledger)
                  </label>
                  <SearchableSelect
                    name="interestIncomeLedgerID"
                    value={formData.interestIncomeLedgerID}
                    onChange={handleChange}
                    options={ledgerOptions}
                    placeholder="-- लाभांश उत्पन्न खाते निवडा --"
                  />
                  <span className="text-[10px] text-gray-500 block mt-0.5">
                    संस्थेकडून प्राप्त होणाऱ्या लाभांशाची जमा नोंद (Dividend Income Cr) खाते.
                  </span>
                </div>
              </div>
            </div>
          )}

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
                isEditMode ? 'bg-amber-600 hover:bg-amber-700' : isShareMode ? 'bg-[#7C2418] hover:bg-[#5A1A14]' : 'bg-primary hover:opacity-90'
              } text-white font-bold rounded-sm text-xs shadow-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-all`}
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'जतन होत आहे...' : isEditMode ? 'बदल सेव्ह करा (Update)' : isShareMode ? 'शेअर्स योजना सेव्ह करा (Save Share Scheme)' : 'ठेव योजना सेव्ह करा (Save Deposit Scheme)'}</span>
            </button>
          </div>

        </form>
      </div>

      {/* ========================================================================= */}
      {/* POP-UP MODAL: SAVED INVESTMENT SCHEMES LIST                              */}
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
                <Briefcase className="w-5 h-5 text-amber-200" />
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <span>नोंदवलेली गुंतवणूक योजना यादी (Saved Investment Schemes List)</span>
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
                  placeholder="योजना कोड, नाव किंवा संस्था शोधा..." 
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
                <span>एक्सेल एक्सपोर्ट (.xlsx)</span>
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
                      <th className="text-left whitespace-nowrap">संस्था / बँक</th>
                      <th className="text-center whitespace-nowrap">वर्गवारी</th>
                      <th className="text-center whitespace-nowrap">मुदत / दर्शनी मूल्य</th>
                      <th className="text-right whitespace-nowrap">व्याज / लाभांश दर</th>
                      <th className="text-left whitespace-nowrap">मॅप्ड मालमत्ता खाते</th>
                      <th className="text-center whitespace-nowrap">स्थिती</th>
                      <th className="text-center whitespace-nowrap">कृती</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSchemes.map((scheme, idx) => {
                      const isShare = scheme.investmentType === 'Share';
                      return (
                        <tr key={scheme.schemeID}>
                          <td className="text-center font-mono text-[#7A5045] whitespace-nowrap">{idx + 1}</td>
                          <td className="text-center font-bold text-[#7C2418] font-mono whitespace-nowrap">{scheme.schemeCode}</td>
                          <td className="text-left font-semibold text-[#4A1410] whitespace-nowrap">{scheme.schemeName}</td>
                          <td className="text-left font-bold text-[#5A1A14] whitespace-nowrap">
                            {scheme.investmentInstitution?.institutionName || scheme.institutionName || '-'}
                          </td>
                          <td className="text-center whitespace-nowrap">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                              isShare 
                                ? 'bg-[#FFF7ED] text-[#7C2418] border-amber-300' 
                                : 'bg-amber-50 text-[#7C2418] border-amber-300'
                            }`}>
                              {isShare ? '📊 शेअर्स' : '🏛️ ठेव'}
                            </span>
                          </td>
                          <td className="text-center whitespace-nowrap">
                            {isShare ? (
                              <span className="font-mono font-bold text-[#4A1410]">₹{scheme.interestRate} / शेअर</span>
                            ) : scheme.durationType === 'Days' ? (
                              <span className="font-mono font-bold text-[#7C2418] bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                                {scheme.durationDays || (scheme.durationMonths * 30)} दिवस
                              </span>
                            ) : (
                              <span className="font-mono font-medium text-[#5A1A14]">
                                {scheme.durationMonths} महिने
                              </span>
                            )}
                          </td>
                          <td className="text-right font-bold font-mono whitespace-nowrap">
                            {isShare ? (
                              <span className="text-[#5A1A14]">
                                {scheme.prematureWithdrawalRate > 0 ? `${scheme.prematureWithdrawalRate}% लाभांश` : 'AGM ठराव'}
                              </span>
                            ) : (
                              <span className="text-emerald-700">{scheme.interestRate}%</span>
                            )}
                          </td>
                          <td className="text-left whitespace-nowrap">
                            {scheme.investmentAssetLedger?.ledgerName ? (
                              <span className="bg-[#FDF4EF] text-[#7C2418] px-1.5 py-0.5 rounded border border-amber-300/70 font-semibold" title={scheme.investmentAssetLedger.ledgerName}>
                                {scheme.investmentAssetLedger.ledgerName}
                              </span>
                            ) : (
                              <span className="text-[#8C6858] italic">डिफॉल्ट मालमत्ता लेजर</span>
                            )}
                          </td>
                          <td className="text-center whitespace-nowrap">
                            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                              scheme.isActive ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-rose-100 text-rose-800 border border-rose-300'
                            }`}>
                              {scheme.isActive ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          <td className="text-center whitespace-nowrap">
                            <div className="inline-flex items-center justify-center gap-1">
                              <button 
                                type="button" 
                                onClick={() => handleEdit(scheme)} 
                                className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer"
                                title="योजना फॉर्ममध्ये लोड करा (Load in Form)"
                              >
                                <Edit2 className="w-3 h-3" />
                                <span>सुधारा</span>
                              </button>
                              <button 
                                type="button" 
                                onClick={() => handleDelete(scheme)} 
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
                        <td colSpan={10} className="px-6 py-10 text-center text-[#8C6858] font-bold">
                          कोणतीही गुंतवणूक योजना सापडली नाही.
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

export default InvestmentSchemeMaster;
