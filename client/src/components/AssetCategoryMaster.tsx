import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import { Package, Search, X, Edit, Trash2, Plus, Eye, RefreshCw, BookOpen } from 'lucide-react';
import SearchableSelect, { SearchableSelectOption } from './SearchableSelect';
import CbsFormCloseButton from './common/CbsFormCloseButton';
import { useAuth } from '../context/AuthContext';
import { resolveWriteBranchId } from '../utils/branchAccess';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';

interface AssetCategory {
  categoryID: number;
  branchID: number;
  categoryCode: string;
  categoryName: string;
  usefulLifeMonths: number;
  depreciationRate: number;
  depreciationMethod: string;
  status: string;
  assetLedgerID?: number | null;
  depreciationExpenseLedgerID?: number | null;
  accumulatedDepreciationLedgerID?: number | null;
  disposalProfitLossLedgerID?: number | null;
  assetLedger?: { ledgerID: number; ledgerName: string } | null;
  depreciationExpenseLedger?: { ledgerID: number; ledgerName: string } | null;
  accumulatedDepreciationLedger?: { ledgerID: number; ledgerName: string } | null;
  disposalProfitLossLedger?: { ledgerID: number; ledgerName: string } | null;
}

const AssetCategoryMaster: React.FC<{ onClose?: () => void }> = ({ onClose }) => {
  const { user } = useAuth();
  const [categories, setCategories] = useState<AssetCategory[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [ledgers, setLedgers] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isListModalOpen, setIsListModalOpen] = useState(false);
  const formContainerRef = useRef<HTMLDivElement>(null);
  const categoryNameInputRef = useRef<HTMLInputElement>(null);

  const API_URL = '/api';

  const [formData, setFormData] = useState({
    branchID: resolveWriteBranchId(user),
    categoryCode: '',
    categoryName: '',
    usefulLifeMonths: 36,
    depreciationRate: 15.0,
    depreciationMethod: 'WDV',
    status: 'Active',
    assetLedgerID: 0,
    depreciationExpenseLedgerID: 0,
    accumulatedDepreciationLedgerID: 0,
    disposalProfitLossLedgerID: 0,
  });

  const fetchCategories = async () => {
    setLoading(true);
    try {
      const [catRes, branchRes, ledgerRes] = await Promise.allSettled([
        axios.get(`${API_URL}/AssetCategories`),
        axios.get(`${API_URL}/Branches`),
        axios.get(`${API_URL}/Ledgers`)
      ]);

      if (catRes.status === 'fulfilled') setCategories(catRes.value.data);
      if (branchRes.status === 'fulfilled') setBranches(branchRes.value.data);
      if (ledgerRes.status === 'fulfilled') setLedgers(ledgerRes.value.data);
    } catch {
      setError('मालमत्ता वर्ग लोड करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const ledgerOptions: SearchableSelectOption[] = useMemo(() => {
    return ledgers.map((l: any) => ({
      value: l.ledgerID,
      label: `${l.ledgerName} (#${l.ledgerID})`,
      subLabel: l.accountGroup?.groupName || ''
    }));
  }, [ledgers]);

  useEffect(() => {
    fetchCategories();
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement> | { target: { name?: string; value: any } }) => {
    const { name, value } = e.target;
    if (!name) return;
    setFormData((prev) => ({
      ...prev,
      [name]: name === 'branchID' || name === 'usefulLifeMonths' || name === 'assetLedgerID' || name === 'depreciationExpenseLedgerID' || name === 'accumulatedDepreciationLedgerID' || name === 'disposalProfitLossLedgerID'
        ? parseInt(value) || 0
        : name === 'depreciationRate' ? parseFloat(value) || 0 : value,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!formData.categoryCode || !formData.categoryName) {
      setError('कृपया आवश्यक फील्ड भरा. (Please fill required fields.)');
      return;
    }

    const payload = {
      ...formData,
      assetLedgerID: formData.assetLedgerID && formData.assetLedgerID > 0 ? formData.assetLedgerID : null,
      depreciationExpenseLedgerID: formData.depreciationExpenseLedgerID && formData.depreciationExpenseLedgerID > 0 ? formData.depreciationExpenseLedgerID : null,
      accumulatedDepreciationLedgerID: formData.accumulatedDepreciationLedgerID && formData.accumulatedDepreciationLedgerID > 0 ? formData.accumulatedDepreciationLedgerID : null,
      disposalProfitLossLedgerID: formData.disposalProfitLossLedgerID && formData.disposalProfitLossLedgerID > 0 ? formData.disposalProfitLossLedgerID : null,
    };

    try {
      if (isEditMode && editId) {
        await axios.put(`${API_URL}/AssetCategories/${editId}`, {
          ...payload,
          categoryID: editId,
        });
        setSaveSuccessModal({
          title: 'मालमत्ता वर्ग अपडेट झाला!',
          subtitle: 'मालमत्ता वर्ग यशस्वीरित्या अपडेट झाला!',
        });
      } else {
        await axios.post(`${API_URL}/AssetCategories`, payload);
        setSaveSuccessModal({
          title: 'नवीन मालमत्ता वर्ग जोडला!',
          subtitle: 'नवीन मालमत्ता वर्ग यशस्वीरित्या जोडला गेला!',
        });
      }
      resetForm();
      fetchCategories();
    } catch (err: any) {
      setError(err.response?.data || 'जतन करताना त्रुटी आली. (Error saving category.)');
    }
  };

  const handleEdit = (c: AssetCategory) => {
    setIsEditMode(true);
    setEditId(c.categoryID);
    setFormData({
      branchID: c.branchID,
      categoryCode: c.categoryCode,
      categoryName: c.categoryName,
      usefulLifeMonths: c.usefulLifeMonths,
      depreciationRate: c.depreciationRate,
      depreciationMethod: c.depreciationMethod,
      status: c.status,
      assetLedgerID: c.assetLedgerID || 0,
      depreciationExpenseLedgerID: c.depreciationExpenseLedgerID || 0,
      accumulatedDepreciationLedgerID: c.accumulatedDepreciationLedgerID || 0,
      disposalProfitLossLedgerID: c.disposalProfitLossLedgerID || 0,
    });
    setIsListModalOpen(false);

    if (formContainerRef.current) {
      formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    setTimeout(() => {
      if (categoryNameInputRef.current) {
        categoryNameInputRef.current.focus();
        categoryNameInputRef.current.select();
      }
    }, 120);
  };

  const handleDelete = async (id: number) => {
    if (!window.confirm('तुम्हाला खात्री आहे का की हा मालमत्ता वर्ग डिलीट करायचा आहे? (Are you sure you want to delete this category?)')) return;
    setError('');
    try {
      await axios.delete(`${API_URL}/AssetCategories/${id}`);
      setSaveSuccessModal({
        title: 'मालमत्ता वर्ग डिलीट केला!',
        subtitle: 'मालमत्ता वर्ग यशस्वीरित्या डिलीट केला!',
      });
      fetchCategories();
    } catch (err: any) {
      setError(err.response?.data || 'डिलीट करताना त्रुटी आली. (Error deleting category.)');
    }
  };

  const resetForm = () => {
    setIsEditMode(false);
    setEditId(null);
    setFormData({
      branchID: resolveWriteBranchId(user),
      categoryCode: '',
      categoryName: '',
      usefulLifeMonths: 36,
      depreciationRate: 15.0,
      depreciationMethod: 'WDV',
      status: 'Active',
      assetLedgerID: 0,
      depreciationExpenseLedgerID: 0,
      accumulatedDepreciationLedgerID: 0,
      disposalProfitLossLedgerID: 0,
    });
  };

  const filteredCategories = categories.filter(c => {
    if (!c) return false;
    const q = (searchQuery || '').trim().toLowerCase();
    if (!q) return true;
    return (
      (c.categoryCode && c.categoryCode.toLowerCase().includes(q)) ||
      (c.categoryName && c.categoryName.toLowerCase().includes(q)) ||
      (c.depreciationMethod && c.depreciationMethod.toLowerCase().includes(q))
    );
  });

  return (
    <div className="cbs-page-canvas p-2 max-w-full h-full flex flex-col text-[11px] font-sans relative overflow-y-auto">
      {/* Container */}
      <div 
        ref={formContainerRef}
        className={`cbs-card overflow-hidden flex flex-col transition-all duration-300 ${
          isEditMode ? 'border-[#9A3412] ring-2 ring-[#9A3412]/20 shadow-md' : ''
        }`}
      >

        {/* Hero Header Banner — Pastel Maroon Gold */}
        <div
          className="text-white px-3.5 py-2.5 flex items-center justify-between shadow-sm"
          style={{ background: 'linear-gradient(135deg, #5A1A14 0%, #9A3412 58%, #B44814 100%)' }}
        >
          <h2 className="text-xs font-bold tracking-wide flex items-center gap-1.5">
            <Package className="w-4 h-4 text-amber-200" />
            <span>मालमत्ता वर्ग मास्टर (Asset Category Master)</span>
            {isEditMode && editId && (
              <span className="bg-amber-300 text-[#4A1410] text-[10px] px-1.5 py-0.2 rounded font-extrabold ml-1 animate-pulse">
                ✏️ संपादन चालू (#{editId})
              </span>
            )}
          </h2>

          <div className="flex items-center gap-2">
            {isEditMode && (
              <button
                type="button"
                onClick={resetForm}
                className="px-2.5 py-0.5 rounded-md bg-rose-600/90 hover:bg-rose-600 text-white text-xs font-medium border border-rose-300/40 transition-all cursor-pointer"
              >
                ✕ संपादन रद्द करा (Cancel)
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsListModalOpen(true)}
              className="px-2.5 py-0.5 rounded-md bg-white/15 hover:bg-white/25 text-amber-50 text-xs font-bold border border-amber-200/30 transition-all flex items-center gap-1 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>मालमत्ता वर्ग यादी ({categories.length})</span>
            </button>
            {onClose && <CbsFormCloseButton onClose={onClose} variant="dark" />}
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-3">
          {error && <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-1.5 rounded-sm text-xs mb-2">{error}</div>}

          {/* Section: वर्ग व घसारा माहिती */}
          <div className="bg-gray-50/80 p-2.5 rounded border border-gray-200 mb-3">
            <div className="text-[11px] font-bold text-gray-700 uppercase tracking-wider mb-2 pb-1 border-b border-gray-200 flex items-center gap-1">
              <span>📋</span> मालमत्ता वर्ग व घसारा तपशील (Asset Category & Depreciation Info)
            </div>

            {/* Row 1 - 4 Columns */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 mb-2.5">
              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">शाखा (Branch) *</label>
                <select name="branchID" value={formData.branchID} onChange={handleChange} required
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814] bg-white">
                  {branches.map((b: any) => (
                    <option key={b.branchID} value={b.branchID}>{b.branchName}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">वर्ग कोड (Category Code) *</label>
                <input type="text" name="categoryCode" value={formData.categoryCode} onChange={handleChange} required
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814] bg-white font-bold text-[#5A1A14]"
                  placeholder="उदा. COMP, FURN, BLDG" />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">वर्ग नाव (Category Name) *</label>
                <input 
                  ref={categoryNameInputRef}
                  type="text" 
                  name="categoryName" 
                  value={formData.categoryName} 
                  onChange={handleChange} 
                  required
                  className={`w-full border rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814] ${
                    isEditMode ? 'border-primary bg-amber-50/40 font-semibold' : 'border-gray-300 bg-white'
                  }`}
                  placeholder="उदा. संगणक (Computers)" 
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">उपयुक्त आयुष्य (महिने) *</label>
                <input type="number" name="usefulLifeMonths" value={formData.usefulLifeMonths} onChange={handleChange} required min="1"
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814] bg-white" placeholder="36" />
              </div>
            </div>

            {/* Row 2 - 4 Columns */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">घसारा दर (Depreciation Rate %) *</label>
                <input type="number" name="depreciationRate" value={formData.depreciationRate} onChange={handleChange} required step="0.01" min="0" max="100"
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814] bg-white font-bold text-emerald-800" />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">घसारा पद्धत (Depreciation Method) *</label>
                <select name="depreciationMethod" value={formData.depreciationMethod} onChange={handleChange}
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814] bg-white">
                  <option value="WDV">Written Down Value (WDV)</option>
                  <option value="SLM">Straight Line Method (SLM)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">स्थिती (Status) *</label>
                <select name="status" value={formData.status} onChange={handleChange}
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814] bg-white">
                  <option value="Active">Active (सक्रिय)</option>
                  <option value="Inactive">Inactive (निष्क्रिय)</option>
                </select>
              </div>

              <div className="flex items-end">
                <p className="text-[10px] text-gray-500 italic leading-tight pb-1">
                  * मालमत्ता वर्गानुसार कर व घसारा गणना ऑटो सिस्टीमद्वारे लादली जाईल.
                </p>
              </div>
            </div>
          </div>

          {/* Section: GL Ledger Mapping */}
          <div className="bg-emerald-50/40 p-2.5 rounded border border-emerald-200 mb-3 space-y-2">
            <div className="text-[11px] font-bold text-emerald-900 uppercase tracking-wider pb-1 border-b border-emerald-200 flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5 text-emerald-700" />
              <span>खातेवही / लेजर योजना मॅपिंग (GL Ledger Scheme Mapping)</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  १. मालमत्ता खाते (Asset GL Ledger)
                </label>
                <SearchableSelect
                  name="assetLedgerID"
                  value={formData.assetLedgerID}
                  onChange={handleChange}
                  options={ledgerOptions}
                  placeholder="-- उदा. कॉम्प्युटर खाते / फर्निचर खाते निवडा --"
                />
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  मालमत्ता खरेदी किंवा विल्हेवाट नोंदीवेळी आपोआप नावे/जमा होणारे खाते.
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  २. घसारा खर्च खाते (Depreciation Expense Ledger)
                </label>
                <SearchableSelect
                  name="depreciationExpenseLedgerID"
                  value={formData.depreciationExpenseLedgerID}
                  onChange={handleChange}
                  options={ledgerOptions}
                  placeholder="-- उदा. घसारा खाते (खर्च) निवडा --"
                />
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  नफा-तोटा खात्यातील घसारा आकारणीसाठी (नावे खाते).
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  ३. साचलेला घसारा खाते (Accumulated Depreciation Ledger)
                </label>
                <SearchableSelect
                  name="accumulatedDepreciationLedgerID"
                  value={formData.accumulatedDepreciationLedgerID}
                  onChange={handleChange}
                  options={ledgerOptions}
                  placeholder="-- उदा. साचलेला घसारा खाते निवडा (पर्यायी) --"
                />
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  निवड नसल्यास वरील मूळ मालमत्ता खात्यावरच थेट घसारा जमा होईल.
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-800 mb-0.5">
                  ४. मालमत्ता विक्री नफा/तोटा खाते (Disposal Profit/Loss Ledger)
                </label>
                <SearchableSelect
                  name="disposalProfitLossLedgerID"
                  value={formData.disposalProfitLossLedgerID}
                  onChange={handleChange}
                  options={ledgerOptions}
                  placeholder="-- उदा. मालमत्ता विक्री नफा/तोटा खाते निवडा --"
                />
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  मालमत्ता विल्हेवाट / भंगार विक्री करताना नफा किंवा तोटा नोंदवण्यासाठी.
                </span>
              </div>
            </div>
          </div>

          {/* Form Controls */}
          <div className="flex items-center gap-2 pt-1 border-t border-gray-200">
            <button
              type="submit"
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-1 rounded-sm shadow-xs text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
            >
              <span>{isEditMode ? '✏️ अपडेट करा (Update)' : '💾 जतन करा (Save Category)'}</span>
            </button>

            {isEditMode && (
              <button
                type="button"
                onClick={resetForm}
                className="bg-gray-200 hover:bg-gray-300 text-gray-700 px-3 py-1 rounded-sm text-xs font-medium cursor-pointer"
              >
                ❌ रद्द करा (Cancel)
              </button>
            )}
          </div>
        </form>

        {/* In-page Master Table */}
        <div className="p-3 pt-0">
          <div className="flex items-center justify-between mb-2">
            <div className="text-[11px] font-bold text-gray-700 uppercase tracking-wider flex items-center gap-1.5">
              <span>📊</span> नोंदणीकृत मालमत्ता वर्ग यादी (Registered Categories)
            </div>

            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 absolute left-2 top-1.5 text-gray-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="शोध (Search Code/Name)..."
                className="w-full pl-7 pr-2 py-0.5 border border-gray-300 rounded text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814] bg-white"
              />
            </div>
          </div>

          <div className="overflow-x-auto border border-amber-200/80 rounded-md">
            <table className="cbs-list-table w-full border-collapse">
              <thead>
                <tr>
                  <th className="text-center w-9 whitespace-nowrap">#</th>
                  <th className="text-left whitespace-nowrap">वर्ग कोड</th>
                  <th className="text-left whitespace-nowrap">मालमत्ता वर्ग नाव</th>
                  <th className="text-left whitespace-nowrap">मॅप्ड खाते (Asset GL)</th>
                  <th className="text-right whitespace-nowrap">उपयुक्त आयुष्य</th>
                  <th className="text-right whitespace-nowrap">घसारा दर (%)</th>
                  <th className="text-left whitespace-nowrap">घसारा पद्धत</th>
                  <th className="text-center whitespace-nowrap">स्थिती</th>
                  <th className="text-center w-20 whitespace-nowrap">कृती</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={9} className="text-center py-4 text-[#8C6858]">लोड होत आहे...</td></tr>
                ) : filteredCategories.length === 0 ? (
                  <tr><td colSpan={9} className="text-center py-4 text-[#8C6858]">कोणतेही मालमत्ता वर्ग आढळले नाहीत.</td></tr>
                ) : filteredCategories.map((c, idx) => (
                  <tr key={c.categoryID}>
                    <td className="text-center font-mono text-[#7A5045] whitespace-nowrap">{idx + 1}</td>
                    <td className="font-mono font-bold text-[#7C2418] whitespace-nowrap">{c.categoryCode}</td>
                    <td className="font-bold text-[#4A1410] whitespace-nowrap">{c.categoryName}</td>
                    <td className="whitespace-nowrap">
                      {c.assetLedger?.ledgerName ? (
                        <span className="inline-flex items-center gap-1 text-[#7C2418] bg-[#FDF4EF] px-1.5 py-0.5 rounded border border-amber-300/70 font-semibold text-[10px]">
                          <BookOpen className="w-3 h-3 text-[#9A3412]" />
                          {c.assetLedger.ledgerName}
                        </span>
                      ) : (
                        <span className="text-[#8C6858] italic text-[10px]">मॅप्ड नाही</span>
                      )}
                    </td>
                    <td className="text-right font-mono text-[#5A1A14] whitespace-nowrap">{c.usefulLifeMonths} महिने</td>
                    <td className="text-right font-extrabold text-emerald-700 font-mono whitespace-nowrap">{c.depreciationRate}%</td>
                    <td className="text-[#5A1A14] whitespace-nowrap">{c.depreciationMethod}</td>
                    <td className="text-center whitespace-nowrap">
                      <span className={`inline-block px-1.5 py-0.5 rounded-full text-[10px] font-bold ${c.status === 'Active' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-rose-100 text-rose-800 border border-rose-300'}`}>
                        {c.status === 'Active' ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="text-center whitespace-nowrap">
                      <div className="inline-flex items-center justify-center gap-1">
                        <button
                          onClick={() => handleEdit(c)}
                          className="p-1 text-[#B44814] hover:text-[#7C2418] hover:bg-amber-100 rounded transition-colors cursor-pointer"
                          title="संपादित करा"
                        >
                          <Edit className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDelete(c.categoryID)}
                          className="p-1 text-rose-600 hover:text-rose-800 hover:bg-rose-100 rounded transition-colors cursor-pointer"
                          title="डिलीट करा"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* SEARCH LIST MODAL POPUP */}
      {isListModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B100C]/60 backdrop-blur-xs p-4 animate-fade-in">
          <div className="cbs-list-modal-shell max-w-[98vw] xl:max-w-[1540px] w-full overflow-hidden flex flex-col max-h-[85vh]">
            <div
              className="px-4 py-2.5 text-white flex justify-between items-center border-b border-amber-400/30"
              style={{ background: 'linear-gradient(135deg, #5A1A14 0%, #9A3412 58%, #B44814 100%)' }}
            >
              <div className="flex items-center gap-2">
                <Package className="w-4 h-4 text-amber-200" />
                <h3 className="font-bold text-sm">सर्व मालमत्ता वर्ग यादी (Asset Categories List)</h3>
              </div>
              <button
                onClick={() => setIsListModalOpen(false)}
                className="p-1 rounded-md hover:bg-white/15 text-amber-100 hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-2.5 border-b border-amber-200/80 bg-[#FDF4EF] flex items-center justify-between gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-2.5 top-1.5 text-[#9A3412]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="वर्ग कोड, नाव किंवा पद्धतीनुसार शोधा..."
                  className="w-full pl-8 pr-3 py-1 border border-amber-300/80 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-[#9A3412] bg-white text-[#4A1410]"
                />
              </div>
              <div className="text-xs font-semibold text-[#5A1A14]">
                एकूण नोंदी: <span className="text-[#7C2418] font-extrabold">{filteredCategories.length}</span>
              </div>
            </div>

            <div className="p-2.5 overflow-y-auto flex-1 bg-[#FFFBF7]">
              <div className="bg-white rounded-md border border-amber-200/80 overflow-x-auto">
                <table className="cbs-list-table w-full border-collapse">
                  <thead>
                    <tr>
                      <th className="text-center w-9 whitespace-nowrap">#</th>
                      <th className="text-left whitespace-nowrap">वर्ग कोड</th>
                      <th className="text-left whitespace-nowrap">वर्ग नाव</th>
                      <th className="text-left whitespace-nowrap">मॅप्ड खाते (Asset GL)</th>
                      <th className="text-right whitespace-nowrap">उपयुक्त आयुष्य</th>
                      <th className="text-right whitespace-nowrap">घसारा दर (%)</th>
                      <th className="text-left whitespace-nowrap">घसारा पद्धत</th>
                      <th className="text-center whitespace-nowrap">स्थिती</th>
                      <th className="text-center w-16 whitespace-nowrap">निवडा</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCategories.length === 0 ? (
                      <tr><td colSpan={9} className="text-center py-6 text-[#8C6858]">कोणत्याही नोंदी सापडल्या नाहीत.</td></tr>
                    ) : filteredCategories.map((c, idx) => (
                      <tr key={c.categoryID}>
                        <td className="text-center font-mono text-[#7A5045] whitespace-nowrap">{idx + 1}</td>
                        <td className="font-mono font-bold text-[#7C2418] whitespace-nowrap">{c.categoryCode}</td>
                        <td className="font-bold text-[#4A1410] whitespace-nowrap">{c.categoryName}</td>
                        <td className="whitespace-nowrap">
                          {c.assetLedger?.ledgerName ? (
                            <span className="inline-flex items-center gap-1 text-[#7C2418] bg-[#FDF4EF] px-1.5 py-0.5 rounded border border-amber-300/70 font-semibold text-[10px]">
                              <BookOpen className="w-3 h-3 text-[#9A3412]" />
                              {c.assetLedger.ledgerName}
                            </span>
                          ) : (
                            <span className="text-[#8C6858] italic text-[10px]">मॅप्ड नाही</span>
                          )}
                        </td>
                        <td className="text-right font-mono text-[#5A1A14] whitespace-nowrap">{c.usefulLifeMonths} महिने</td>
                        <td className="text-right font-extrabold text-emerald-700 font-mono whitespace-nowrap">{c.depreciationRate}%</td>
                        <td className="text-[#5A1A14] whitespace-nowrap">{c.depreciationMethod}</td>
                        <td className="text-center whitespace-nowrap">
                          <span className={`inline-block px-1.5 py-0.5 rounded-full text-[10px] font-bold ${c.status === 'Active' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-rose-100 text-rose-800 border border-rose-300'}`}>
                            {c.status}
                          </span>
                        </td>
                        <td className="text-center whitespace-nowrap">
                          <button
                            onClick={() => handleEdit(c)}
                            className="cbs-btn-primary px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-colors"
                          >
                            निवडा
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="p-2.5 bg-[#FDF4EF] border-t border-amber-200/80 flex justify-end">
              <button
                onClick={() => setIsListModalOpen(false)}
                className="px-4 py-1 bg-[#FFFBF7] hover:bg-amber-100 text-[#5A1A14] border border-amber-300 font-bold rounded-md text-xs cursor-pointer"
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

export default AssetCategoryMaster;
