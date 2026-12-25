import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { ArrowLeft, CheckCircle, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import BankLedgerSelect from './common/BankLedgerSelect';
import { RawLedgerItem } from '../utils/bankLedgerUtils';
import { isHeadOfficeUser, resolveWriteBranchId } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';
import api from '../utils/api';
import CbsFormCloseButton from './common/CbsFormCloseButton';

interface Category {
  categoryID: number;
  categoryName: string;
  categoryCode: string;
  assetLedgerID?: number | null;
}

interface Ledger extends RawLedgerItem {
  ledgerID: number;
  ledgerName: string;
}

export interface AssetPurchaseFormProps {
  onNavigate?: (tab: string, params?: any) => void;
  voucherId?: string | number | null;
  isPassingMode?: boolean;
  onClose?: () => void;
}

const AssetPurchaseForm: React.FC<AssetPurchaseFormProps> = ({ onNavigate, voucherId, isPassingMode, onClose }) => {
  const { user, globalBranchId } = useAuth();
  const effectiveBranchId = resolveWriteBranchId(user, globalBranchId);

  const queryParams = new URLSearchParams(window.location.search);
  const effectiveVoucherId = voucherId || queryParams.get('voucherId');
  const isPassing = isPassingMode || queryParams.get('passingMode') === 'true';

  const [passingVoucherData, setPassingVoucherData] = useState<any | null>(null);
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [actionLoading, setActionLoading] = useState(false);

  const [categories, setCategories] = useState<Category[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);

  const API_URL = '/api';

  const activeBusinessDate = user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0];

  const [formData, setFormData] = useState({
    purchase: {
      institutionID: 1,
      branchID: effectiveBranchId,
      financialYearID: 1,
      supplierName: '',
      invoiceNo: '',
      invoiceDate: activeBusinessDate,
      taxableAmount: 0,
      gstAmount: 0,
      totalAmount: 0,
      paymentMode: 'Bank',
      bankLedgerID: 0,
    },
    categoryID: 0,
    quantity: 1,
    assetCodePrefix: '',
    assetName: '',
    postVoucher: true,
    debitLedgerID: 0,
    creditLedgerID: 0,
  });

  useEffect(() => {
    if (!isPassing && effectiveBranchId) {
      setFormData(prev => ({
        ...prev,
        purchase: {
          ...prev.purchase,
          branchID: effectiveBranchId
        }
      }));
    }
  }, [effectiveBranchId, isPassing]);

  useEffect(() => {
    if (isPassing && effectiveVoucherId) {
      loadPassingPurchase(effectiveVoucherId);
    }
  }, [isPassing, effectiveVoucherId]);

  const loadPassingPurchase = async (vId: string | number) => {
    setLoading(true);
    try {
      const res = await axios.get(`${API_URL}/AssetPurchases/by-voucher/${vId}`);
      if (res.data) {
        const data = res.data;
        setPassingVoucherData(data);
        if (data.purchase) {
          const p = data.purchase;
          setFormData(prev => ({
            ...prev,
            purchase: {
              ...prev.purchase,
              branchID: p.branchID || 1,
              supplierName: p.supplierName || '',
              invoiceNo: p.invoiceNo || '',
              invoiceDate: p.invoiceDate ? p.invoiceDate.split('T')[0] : new Date().toISOString().split('T')[0],
              taxableAmount: p.taxableAmount || 0,
              gstAmount: p.gstAmount || p.GSTAmount || 0,
              totalAmount: p.totalAmount || data.voucher?.totalAmount || 0,
              paymentMode: p.paymentMode || 'Bank',
              bankLedgerID: p.bankLedgerID || 0
            },
            postVoucher: true
          }));
        } else if (data.voucher) {
          setFormData(prev => ({
            ...prev,
            purchase: {
              ...prev.purchase,
              totalAmount: data.voucher.totalAmount || 0,
              taxableAmount: data.voucher.totalAmount || 0,
              invoiceDate: data.voucher.voucherDate ? data.voucher.voucherDate.split('T')[0] : new Date().toISOString().split('T')[0]
            }
          }));
        }
      }
    } catch (err) {
      console.error('Failed to load passing asset purchase', err);
    } finally {
      setLoading(false);
    }
  };

  const handleDirectPass = async () => {
    if (!effectiveVoucherId) return;
    setActionLoading(true);
    try {
      await api.post('/api/VoucherPosting/Post', [Number(effectiveVoucherId)]);
      alert('मालमत्ता खरेदी व्हाउचर यशस्वीरित्या पास (मंजूर) करण्यात आले!');
      if (onNavigate) {
        onNavigate('voucher-posting');
      } else {
        window.location.href = '/?tab=voucher-posting';
      }
    } catch (e: any) {
      const err = e?.response?.data;
      alert('पासिंग अयशस्वी: ' + (typeof err === 'string' ? err : (err?.message || 'सर्व्हर त्रुटी')));
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!effectiveVoucherId || !rejectReason.trim()) {
      alert('कृपया नामंजूर करण्याचे कारण प्रविष्ट करा.');
      return;
    }
    setActionLoading(true);
    try {
      await api.delete(`/api/VoucherPosting/${effectiveVoucherId}?reason=${encodeURIComponent(rejectReason)}`);
      alert('मालमत्ता खरेदी व्हाउचर नामंजूर / रद्द करण्यात आले!');
      setRejectModalOpen(false);
      if (onNavigate) {
        onNavigate('voucher-posting');
      } else {
        window.location.href = '/?tab=voucher-posting';
      }
    } catch (e: any) {
      const err = e?.response?.data;
      alert('रद्द करणे अयशस्वी: ' + (typeof err === 'string' ? err : (err?.message || 'सर्व्हर त्रुटी')));
    } finally {
      setActionLoading(false);
    }
  };

  useEffect(() => {
    fetchCategories();
    fetchBranches();
    fetchLedgers();
  }, []);

  const fetchBranches = async () => {
    try { setBranches((await axios.get(`${API_URL}/Branches`)).data); } catch {}
  };

  const fetchCategories = async () => {
    try { setCategories((await axios.get(`${API_URL}/AssetCategories`)).data); } catch {}
  };

  const fetchLedgers = async () => {
    try { setLedgers((await axios.get(`${API_URL}/Ledgers`)).data); } catch {}
  };

  const handlePurchaseChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => {
      const updatedPurchase = {
        ...prev.purchase,
        [name]: name === 'branchID' || name === 'bankLedgerID' ? parseInt(value) : name === 'taxableAmount' || name === 'gstAmount' ? parseFloat(value) : value,
      };

      // Auto calculate total amount
      if (name === 'taxableAmount' || name === 'gstAmount') {
        updatedPurchase.totalAmount = (updatedPurchase.taxableAmount || 0) + (updatedPurchase.gstAmount || 0);
      }

      return {
        ...prev,
        purchase: updatedPurchase,
      };
    });
  };

  const handleGeneralChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: name === 'categoryID' || name === 'quantity' || name === 'debitLedgerID' || name === 'creditLedgerID' ? parseInt(value) : value,
    }));
  };

  const handleCheckboxChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, checked } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: checked,
    }));
  };

  // Pre-fill asset details, prefix and debit ledger when category changes
  const handleCategoryChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const catId = parseInt(e.target.value);
    const cat = categories.find((c) => c.categoryID === catId);
    
    setFormData((prev) => ({
      ...prev,
      categoryID: catId,
      assetCodePrefix: cat ? cat.categoryCode : '',
      assetName: cat ? cat.categoryName : '',
      debitLedgerID: (cat && cat.assetLedgerID) ? cat.assetLedgerID : prev.debitLedgerID,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    // Validations
    if (!formData.categoryID || formData.categoryID === 0) {
      setError('कृपया मालमत्ता वर्ग निवडा. (Please select category.)');
      return;
    }
    if (formData.quantity <= 0) {
      setError('कृपया प्रमाण १ किंवा अधिक टाका. (Quantity must be greater than 0.)');
      return;
    }
    if (formData.postVoucher) {
      if (!formData.debitLedgerID) {
        setError('कृपया मालमत्ता खर्च खाते (Debit Ledger) निवडा.');
        return;
      }
      if (formData.purchase.paymentMode === 'Bank' && !formData.purchase.bankLedgerID) {
        setError('कृपया बँक खाते (Bank Ledger) निवडा.');
        return;
      }
      if (formData.purchase.paymentMode === 'Credit' && !formData.creditLedgerID) {
        setError('कृपया उधार देय खाते (Supplier/Credit Ledger) निवडा.');
        return;
      }
    }

    setLoading(true);
    try {
      await axios.post(`${API_URL}/AssetPurchases`, {
        ...formData,
        purchase: {
          ...formData.purchase,
          bankLedgerID: formData.purchase.paymentMode === 'Bank' ? formData.purchase.bankLedgerID : null,
        },
      });
      const savedTotal = Number(formData.purchase.totalAmount || 0);
      setSaveSuccessModal({
        title: 'मालमत्ता खरेदी जतन झाली!',
        subtitle: 'मालमत्ता खरेदी यशस्वीरित्या जतन झाली आणि मालमत्ता तयार झाल्या!',
        details: formData.purchase.invoiceNo ? [{ label: 'बिल क्र.', value: String(formData.purchase.invoiceNo), mono: true }] : undefined,
        amountLabel: savedTotal > 0 ? 'एकूण खरेदी रक्कम' : undefined,
        amountValue: savedTotal > 0 ? `₹${savedTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : undefined,
      });
      // Reset form
      setFormData({
        purchase: {
          institutionID: 1,
          branchID: effectiveBranchId,
          financialYearID: 1,
          supplierName: '',
          invoiceNo: '',
          invoiceDate: activeBusinessDate,
          taxableAmount: 0,
          gstAmount: 0,
          totalAmount: 0,
          paymentMode: 'Bank',
          bankLedgerID: 0,
        },
        categoryID: 0,
        quantity: 1,
        assetCodePrefix: '',
        assetName: '',
        postVoucher: true,
        debitLedgerID: 0,
        creditLedgerID: 0,
      });
    } catch (err: any) {
      const errMsg = typeof err.response?.data === 'string'
        ? err.response.data
        : (err.response?.data?.message || 'जतन करताना त्रुटी आली. (Error recording purchase.)');
      setError(errMsg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-3 max-w-4xl mx-auto space-y-3">
      {/* ⚠️ Amber Checker Alert Banner */}
      {isPassing && (
        <div className="p-3 bg-amber-500/10 border-2 border-amber-500/80 rounded-lg flex items-center justify-between text-amber-900 animate-pulse">
          <div className="flex items-center gap-2">
            <span className="text-xl">⚠️</span>
            <div>
              <div className="font-bold text-xs uppercase tracking-wider text-amber-950">
                व्हाउचर तपासणी व मंजुरी मोड (Voucher Passing / Checker Mode)
              </div>
              <div className="text-[10px] text-amber-800">
                व्हाउचर क्र: <span className="font-mono font-bold text-amber-950">{passingVoucherData?.voucher?.voucherNo || effectiveVoucherId}</span> | 
                रक्कम: <span className="font-mono font-bold text-amber-950">₹{passingVoucherData?.voucher?.totalAmount ?? formData.purchase.totalAmount}</span> | 
                तारीख: <span className="font-mono font-bold text-amber-950">{passingVoucherData?.voucher?.voucherDate ? new Date(passingVoucherData.voucher.voucherDate).toLocaleDateString('en-GB') : '-'}</span>
              </div>
            </div>
          </div>
          <div className="text-right">
            <span className="px-2.5 py-1 rounded text-[10px] font-bold uppercase bg-amber-200 text-amber-900 border border-amber-300">
              कडक वाचन मोड (Read-Only Lockdown)
            </span>
          </div>
        </div>
      )}

      <div className="bg-white rounded shadow-sm border border-gray-200">
        <div className="bg-primary text-white px-4 py-2 rounded-t flex items-center justify-between">
          <h2 className="text-sm font-bold">🛒 नवीन मालमत्ता खरेदी नोंद (New Asset Purchase Entry)</h2>
          {onClose && <CbsFormCloseButton onClose={onClose} variant="dark" />}
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          <fieldset disabled={isPassing} className="space-y-4">
          {error && <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-1.5 rounded-sm text-xs font-semibold">{error}</div>}

          {/* Section 1: Invoice Details */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider border-b pb-1">१. खरेदी बिल तपशील (Invoice Details)</h3>
            
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">शाखा (Branch)</label>
                <select name="branchID" value={formData.purchase.branchID} onChange={handlePurchaseChange}
                  disabled={!isHeadOfficeUser(user)}
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-[#B44814] disabled:bg-slate-100 disabled:text-slate-600">
                  {(isHeadOfficeUser(user) ? branches : branches.filter((b: any) => Number(b.branchID) === effectiveBranchId)).map((b: any) => <option key={b.branchID} value={b.branchID}>{b.branchName}</option>)}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">विक्रेत्याचे नाव (Supplier Name) *</label>
                <input type="text" name="supplierName" value={formData.purchase.supplierName} onChange={handlePurchaseChange} required
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814]"
                  placeholder="उदा. Shivam Electronics Pvt. Ltd." />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">बिल दिनांक (Invoice Date) *</label>
                <CbsDateInput 
                  name="invoiceDate" 
                  value={formData.purchase.invoiceDate} 
                  readOnly={true}
                  disabled={true}
                  required
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-slate-100 font-mono font-bold text-slate-800 cursor-not-allowed select-none" 
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">बिल नंबर (Invoice No) *</label>
                <input type="text" name="invoiceNo" value={formData.purchase.invoiceNo} onChange={handlePurchaseChange} required
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814]"
                  placeholder="उदा. INV/2026/0045" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">करपात्र रक्कम (Taxable Amt ₹) *</label>
                <input type="number" name="taxableAmount" value={formData.purchase.taxableAmount || ''} onChange={handlePurchaseChange} required min="0" step="0.01"
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814]" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">GST रक्कम (GST Amt ₹)</label>
                <input type="number" name="gstAmount" value={formData.purchase.gstAmount || ''} onChange={handlePurchaseChange} min="0" step="0.01"
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814]" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">एकूण रक्कम (Total Amount ₹)</label>
                <input type="number" value={formData.purchase.totalAmount.toFixed(2)} readOnly
                  className="w-full border border-gray-200 bg-gray-100 rounded-sm px-2 py-1 text-xs font-bold text-gray-600 cursor-not-allowed" />
              </div>
            </div>
          </div>

          {/* Section 2: Asset Creation */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider border-b pb-1">२. मालमत्ता निर्मिती (Asset Generation Settings)</h3>
            
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">मालमत्ता वर्ग (Asset Category) *</label>
                <select value={formData.categoryID} onChange={handleCategoryChange} required
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-[#B44814]">
                  <option value={0}>-- वर्ग निवडा --</option>
                  {categories.map((c) => <option key={c.categoryID} value={c.categoryID}>{c.categoryName}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">मालमत्ता नाव (Asset Name) *</label>
                <input type="text" name="assetName" value={formData.assetName} onChange={handleGeneralChange} required
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814]"
                  placeholder="उदा. Dell Laptop" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">कोड प्रीफिक्स (Code Prefix) *</label>
                <input type="text" name="assetCodePrefix" value={formData.assetCodePrefix} onChange={handleGeneralChange} required
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814]"
                  placeholder="उदा. DELL-HQ" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-0.5">नगांचे प्रमाण (Quantity) *</label>
                <input type="number" name="quantity" value={formData.quantity} onChange={handleGeneralChange} required min="1"
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814]" />
              </div>
            </div>

            <div className="bg-amber-50 border border-amber-100 text-[#7C2418] p-2 rounded-sm text-[11px] font-medium">
              💡 हे खरेदी जतन केल्यास सिस्टीम मध्ये एकूण <strong>{formData.quantity}</strong> मालमत्ता तयार होतील 
              ज्यांचे कोड <strong>{formData.assetCodePrefix || 'PREFIX'}-001</strong> पासून 
              ते <strong>{formData.assetCodePrefix || 'PREFIX'}-{(formData.quantity).toString().padStart(3, '0')}</strong> पर्यंत असतील 
              आणि प्रत्येकाची मूळ किंमत ₹<strong>{(formData.purchase.taxableAmount / (formData.quantity || 1)).toFixed(2)}</strong> असेल.
            </div>
          </div>

          {/* Section 3: Voucher Entry Options */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider border-b pb-1">३. हिशोब नोंदणी (Accounting Voucher Setup)</h3>
            
            <div className="bg-gray-50 border border-gray-200 rounded p-3 space-y-3">
              <label className="flex items-center gap-1.5 font-bold text-gray-700 cursor-pointer text-xs">
                <input type="checkbox" name="postVoucher" checked={formData.postVoucher} onChange={handleCheckboxChange} className="rounded" />
                हिशोब वही मध्ये पेमेंट/जर्नल व्हाउचर पोस्ट करा (Post Accounting Voucher)
              </label>

              {formData.postVoucher && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-gray-600 mb-0.5">पेमेंट पद्धत (Payment Mode) *</label>
                    <select name="paymentMode" value={formData.purchase.paymentMode} onChange={handlePurchaseChange}
                      className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-[#B44814]">
                      <option value="Bank">बँक खाते (Bank Payment)</option>
                      <option value="Cash">रोख रक्कम (Cash Payment)</option>
                      <option value="Credit">उधार खरेदी (Credit / Supplier)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-gray-600 mb-0.5">नावे खाते (Debit Asset Ledger) *</label>
                    <select name="debitLedgerID" value={formData.debitLedgerID} onChange={handleGeneralChange} required
                      className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-[#B44814]">
                      <option value={0}>-- मालमत्ता लेजर निवडा --</option>
                      {ledgers.map((l) => <option key={l.ledgerID} value={l.ledgerID}>{l.ledgerName}</option>)}
                    </select>
                  </div>
                  {formData.purchase.paymentMode === 'Bank' && (
                    <div>
                      <BankLedgerSelect
                        label="🏦 जमा बँक जी.एल. खाते (Credit Bank GL) *"
                        ledgers={ledgers}
                        value={formData.purchase.bankLedgerID}
                        disabled={Boolean(isPassing)}
                        onChange={(id) =>
                          setFormData((prev) => ({
                            ...prev,
                            purchase: { ...prev.purchase, bankLedgerID: id }
                          }))
                        }
                      />
                    </div>
                  )}
                  {formData.purchase.paymentMode === 'Credit' && (
                    <div>
                      <label className="block text-[11px] font-medium text-gray-600 mb-0.5">जमा उधार खाते (Credit Supplier Ledger) *</label>
                      <select name="creditLedgerID" value={formData.creditLedgerID} onChange={handleGeneralChange} required
                        className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-[#B44814]">
                        <option value={0}>-- सप्लायर खाते निवडा --</option>
                        {ledgers.map((l) => <option key={l.ledgerID} value={l.ledgerID}>{l.ledgerName}</option>)}
                      </select>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
          </fieldset>

          <div className="pt-2 border-t">
            {!isPassing ? (
              <div className="flex gap-2 justify-end">
                <button 
                  type="submit" 
                  disabled={loading}
                  className="bg-green-600 hover:bg-green-700 disabled:bg-gray-400 text-white px-6 py-2 rounded-sm text-xs font-semibold shadow-sm cursor-pointer"
                >
                  {loading ? 'जतन होत आहे...' : '💾 खरेदी नोंदवा (Record Asset Purchase)'}
                </button>
              </div>
            ) : (
              <div className="p-3 bg-slate-900 rounded-lg shadow-xl border border-amber-500/30 flex items-center justify-between z-40">
                <button
                  type="button"
                  onClick={() => onNavigate ? onNavigate('voucher-posting') : window.location.href = '/?tab=voucher-posting'}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded border border-slate-600 flex items-center gap-2 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>↩️ पासिंग यादीवर परत जा</span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => { setRejectReason(''); setRejectModalOpen(true); }}
                    className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded shadow flex items-center gap-1.5 cursor-pointer"
                  >
                    <XCircle className="w-4 h-4" />
                    <span>❌ नामंजूर / रद्द करा</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDirectPass}
                    disabled={actionLoading}
                    className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded shadow flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle className="w-4 h-4" />
                    <span>{actionLoading ? 'पास होत आहे...' : '✅ मंजूर व पास करा (Authorize)'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </form>
      </div>

      {/* Rejection Modal */}
      {rejectModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg shadow-2xl max-w-md w-full p-5 border border-slate-200">
            <h3 className="text-base font-bold text-rose-600 flex items-center gap-2">
              <XCircle className="w-5 h-5" />
              व्हाउचर नामंजूर / रद्द करा (Reject Voucher)
            </h3>
            <p className="text-xs text-slate-600 mt-1">
              व्हाउचर क्र: <span className="font-mono font-bold text-slate-900">{passingVoucherData?.voucher?.voucherNo || effectiveVoucherId}</span>
            </p>
            <div className="mt-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                नामंजूर करण्याचे कारण प्रविष्ट करा (Reason) <span className="text-rose-500">*</span>:
              </label>
              <textarea
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="उदा. चुकीची मालमत्ता नोंद / इनव्हॉइस त्रुटी..."
                className="w-full h-24 p-2 text-xs border border-slate-300 rounded focus:ring-1 focus:ring-rose-500 focus:outline-none"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModalOpen(false)}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded cursor-pointer"
              >
                रद्द करा (Back)
              </button>
              <button
                type="button"
                onClick={handleConfirmReject}
                disabled={actionLoading || !rejectReason.trim()}
                className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded shadow cursor-pointer disabled:opacity-50"
              >
                {actionLoading ? 'प्रक्रिया सुरू आहे...' : 'नामंजूर करा (Reject)'}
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

export default AssetPurchaseForm;
