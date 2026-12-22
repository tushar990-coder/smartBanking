import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { Wallet, Search, PlusCircle, Save, Trash2, RefreshCw, BookOpen, Layers, ArrowUpRight, ArrowDownLeft, AlertCircle, Filter, Edit2, X } from 'lucide-react';
import CustomerSearchSelect, { CustomerSearchSelectHandle } from './common/CustomerSearchSelect';
import { safeArray } from '../utils/apiCache';
import { useOpeningBalanceLock } from '../hooks/useOpeningBalanceLock';
import OpeningBalanceLockBanner from './OpeningBalanceLockBanner';
import { useAuth } from '../context/AuthContext';
import { isHeadOfficeUser, getLockedBranchId } from '../utils/branchAccess';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';

interface Ledger {
  ledgerID: number;
  ledgerName: string;
  accountType: string;
  openingBalanceType?: string;
  accountGroup?: {
    natureOfGroup?: string;
    groupName?: string;
  };
}

interface Customer {
  customerID: number;
  branchID?: number;
  cifNo: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  mobileNo?: string;
  aadhaarNo?: string;
}

interface CustomerOpeningBalance {
  customerOpeningBalanceID: number;
  customerID: number;
  ledgerID: number;
  amount: number;
  balanceType: string;
  sourceModule?: string;
  customer?: Customer;
  ledger?: Ledger;
}

export default function CustomerOpeningBalanceForm() {
  const { user } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const obLock = useOpeningBalanceLock();
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [balances, setBalances] = useState<CustomerOpeningBalance[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | ''>('');
  const customerSelectRef = useRef<CustomerSearchSelectHandle>(null);
  const [formData, setFormData] = useState({
    ledgerID: '',
    amount: '',
    balanceType: 'Dr'
  });
  
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllLedgers, setShowAllLedgers] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);

  useEffect(() => {
    let isMounted = true;
    const loadAll = async () => {
      try {
        const [lRes, cRes, bRes] = await Promise.all([
          axios.get('/api/Ledgers'),
          axios.get('/api/Customers?lightweight=true'),
          axios.get('/api/CustomerOpeningBalances?sourceModule=CustomerOpeningBalance')
        ]);
        if (!isMounted) return;

        const data = safeArray<Ledger>(lRes.data);
        if (isMounted) {
          const personalLedgers = data.filter((l: Ledger) => {
            const typeMatch = l.accountType === 'Personal Account' || l.accountType === 'Sundry Debtors' || l.accountType === 'Sundry Creditors';
            if (!typeMatch) return false;
            const name = (l.ledgerName || '').toLowerCase();
            if (name.includes('मुदत') || name.includes('ठेव योजना') || name.includes('सेव्हिंग') || 
                name.includes('बचत ठेव') || name.includes('पिग्मी') || name.includes('आवर्ती') || 
                name.includes('भाग भांडवल') || name.includes('शेअर्स')) {
              return false;
            }
            return true;
          });
          setLedgers(personalLedgers.length > 0 ? personalLedgers : data);
        }

        if (isMounted) {
          const cData = safeArray<Customer>(cRes.data);
          setCustomers(!isHOUser && lockedBranchId ? cData.filter((c) => Number(c.branchID) === Number(lockedBranchId)) : cData);
        }

        if (isMounted) {
          const bData = safeArray<CustomerOpeningBalance>(bRes.data);
          setBalances(bData);
        }
      } catch (err) {
        if (isMounted) console.error("Error loading customer opening balance data", err);
      }
    };

    loadAll();
    return () => { isMounted = false; };
  }, [isHOUser, lockedBranchId]);

  const fetchLedgers = async () => {
    try {
      const response = await axios.get('/api/Ledgers');
      const data = safeArray<Ledger>(response.data);
      const personalLedgers = data.filter((l: Ledger) => {
        const typeMatch = l.accountType === 'Personal Account' || l.accountType === 'Sundry Debtors' || l.accountType === 'Sundry Creditors';
        if (!typeMatch) return false;
        const name = (l.ledgerName || '').toLowerCase();
        if (name.includes('मुदत') || name.includes('ठेव योजना') || name.includes('सेव्हिंग') || 
            name.includes('बचत ठेव') || name.includes('पिग्मी') || name.includes('आवर्ती') || 
            name.includes('भाग भांडवल') || name.includes('शेअर्स')) {
          return false;
        }
        return true;
      });
      setLedgers(personalLedgers.length > 0 ? personalLedgers : data);
    } catch (error) {
      console.error("Error fetching ledgers", error);
    }
  };

  const fetchCustomers = async () => {
    try {
      const response = await axios.get('/api/Customers?lightweight=true');
      const data = safeArray<Customer>(response.data);
      setCustomers(!isHOUser && lockedBranchId ? data.filter((c) => Number(c.branchID) === Number(lockedBranchId)) : data);
    } catch (error) {
      console.error("Error fetching customers", error);
    }
  };

  const fetchBalances = async () => {
    try {
      const response = await axios.get('/api/CustomerOpeningBalances?sourceModule=CustomerOpeningBalance');
      setBalances(safeArray<CustomerOpeningBalance>(response.data));
    } catch (error) {
      console.error("Error fetching balances", error);
    }
  };

  const handleEdit = (record: CustomerOpeningBalance) => {
    setEditingId(record.customerOpeningBalanceID);
    setFormData({
      ledgerID: String(record.ledgerID),
      amount: String(record.amount),
      balanceType: record.balanceType || 'Dr'
    });
    setSelectedCustomerId(record.customerID);
    setShowAllLedgers(false);
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setFormData(prev => ({ ...prev, amount: '' }));
    setSelectedCustomerId('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (obLock.isLocked) {
      alert('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. बदल करता येणार नाही.');
      return;
    }
    if (!formData.ledgerID) {
      alert("कृपया लेजर खाते निवडा.");
      return;
    }
    if (!selectedCustomerId) {
      alert("कृपया खातेदार निवडा.");
      return;
    }
    if (!formData.amount || parseFloat(formData.amount) <= 0) {
      alert("कृपया योग्य रक्कम भरा.");
      return;
    }

    setIsSubmitting(true);
    try {
      const selectedCust = customers.find((c) => Number(c.customerID) === Number(selectedCustomerId));
      const payload = {
        customerOpeningBalanceID: editingId || 0,
        customerID: Number(selectedCustomerId),
        branchID: !isHOUser && lockedBranchId ? lockedBranchId : (selectedCust?.branchID || undefined),
        ledgerID: Number(formData.ledgerID),
        amount: parseFloat(formData.amount),
        balanceType: formData.balanceType,
        sourceModule: 'CustomerOpeningBalance'
      };

      const url = editingId 
        ? `/api/CustomerOpeningBalances/${editingId}`
        : '/api/CustomerOpeningBalances';
      if (editingId) {
        await axios.put(url, payload);
      } else {
        await axios.post(url, payload);
      }

      const wasEdit = Boolean(editingId);
      const savedCustomerName = selectedCust
        ? [selectedCust.firstName, selectedCust.middleName, selectedCust.lastName].filter(Boolean).join(' ')
        : '';
      const savedLedgerName =
        safeArray(ledgers).find((l: any) => Number(l.ledgerID) === Number(formData.ledgerID))?.ledgerName || '';

      setSaveSuccessModal({
        title: wasEdit
          ? 'खातेदार शिल्लक अद्ययावत झाली!'
          : 'खातेदार आरंभिक शिल्लक यशस्वीरित्या जतन झाली!',
        details: [
          { label: 'खातेदार', value: savedCustomerName },
          { label: 'लेजर खाते', value: savedLedgerName },
        ],
        badges: selectedCust?.cifNo
          ? [{ label: 'CIF', value: selectedCust.cifNo, tone: 'emerald' }]
          : undefined,
        amountLabel: `आरंभिक शिल्लक (${payload.balanceType})`,
        amountValue: `₹${Number(payload.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
      });

      setEditingId(null);
      // Keep selected ledgerID and balanceType for quick continuous entry!
      setFormData(prev => ({ ...prev, amount: '' }));
      setSelectedCustomerId('');
      fetchBalances();
    } catch (error: any) {
      console.error("Error submitting", error);
      const errMsg = error?.response?.data?.message || (typeof error?.response?.data === 'string' ? error.response.data : null) || "सर्व्हर त्रुटी.";
      alert("त्रुटी: " + errMsg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (obLock.isLocked) {
      alert('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. डिलीट करता येणार नाही.');
      return;
    }
    if (!window.confirm("तुम्हाला खात्री आहे का की ही नोंद डिलीट करायची आहे?")) return;
    try {
      await axios.delete(`/api/CustomerOpeningBalances/${id}`);
      if (editingId === id) {
        handleCancelEdit();
      }
      fetchBalances();
    } catch (error: any) {
      console.error("Error deleting", error);
      const errMsg = error?.response?.data?.message || "डिलीट करता आले नाही.";
      alert("त्रुटी: " + errMsg);
    }
  };

  const getLedgerDefaultBalanceType = (ledger?: Ledger): 'Dr' | 'Cr' => {
    if (!ledger) return 'Dr';
    // 1. Check ledger's configured opening balance type
    if (ledger.openingBalanceType?.toUpperCase() === 'CR') return 'Cr';
    if (ledger.openingBalanceType?.toUpperCase() === 'DR') return 'Dr';

    // 2. Check Account Group Nature (Liabilities -> Cr, Assets -> Dr)
    const nature = ledger.accountGroup?.natureOfGroup?.toLowerCase() || '';
    if (nature.includes('liabilit')) return 'Cr';
    if (nature.includes('asset')) return 'Dr';

    // 3. Check Account Type
    const accType = (ledger.accountType || '').toLowerCase();
    if (accType.includes('creditor')) return 'Cr';
    if (accType.includes('debtor')) return 'Dr';

    // 4. Fallback Marathi banking keywords
    const name = (ledger.ledgerName || '').toLowerCase();
    if (name.includes('ठेव') || name.includes('देणे') || name.includes('अनामत') || name.includes('भांडवल')) {
      return 'Cr';
    }
    if (name.includes('कर्ज') || name.includes('येणे') || name.includes('उचल') || name.includes('ॲडव्हान्स') || name.includes('अग्रिम')) {
      return 'Dr';
    }

    return 'Dr';
  };

  const selectedLedger = safeArray(ledgers).find(l => l.ledgerID === Number(formData.ledgerID));
  const isFilteringByLedger = Boolean(formData.ledgerID && !showAllLedgers);

  const isSchemeLedger = (ledgerName?: string) => {
    if (!ledgerName) return false;
    const l = ledgerName.toLowerCase();
    return l.includes('मुदत') || l.includes('ठेव योजना') || l.includes('सेव्हिंग') || 
           l.includes('बचत ठेव') || l.includes('पिग्मी') || l.includes('आवर्ती') || 
           l.includes('भाग भांडवल') || l.includes('शेअर्स') || l.includes('ठेव व्याज') ||
           l.includes('कर्ज') || l.includes('loan') || l.includes('fixed deposit') || 
           l.includes('saving') || l.includes('pigmy') || l.includes('recurring');
  };

  const filteredBalances = safeArray(balances).filter(b => {
    // 1. Exclude records from other modules (FD, Saving, etc.)
    if (b.sourceModule && b.sourceModule !== 'CustomerOpeningBalance') return false;

    // 2. Guaranteed fallback: exclude scheme ledgers from grid
    if (isSchemeLedger(b.ledger?.ledgerName)) return false;

    // If filtering by selected ledger, only show records of that ledger
    if (isFilteringByLedger) {
      if (b.ledgerID !== Number(formData.ledgerID)) return false;
    }
    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    const name = `${b.customer?.firstName || ''} ${b.customer?.middleName || ''} ${b.customer?.lastName || ''}`.toLowerCase();
    const cif = (b.customer?.cifNo || '').toLowerCase();
    const ledger = (b.ledger?.ledgerName || '').toLowerCase();
    return name.includes(q) || cif.includes(q) || ledger.includes(q);
  });

  const totalDebit = filteredBalances.filter(b => b.balanceType === 'Dr').reduce((sum, b) => sum + Number(b.amount || 0), 0);
  const totalCredit = filteredBalances.filter(b => b.balanceType === 'Cr').reduce((sum, b) => sum + Number(b.amount || 0), 0);
  const netDifference = Math.abs(totalDebit - totalCredit);
  const netType = totalDebit >= totalCredit ? 'Dr' : 'Cr';

  const existingEntry = (formData.ledgerID && selectedCustomerId && !editingId)
    ? safeArray(balances).find(b => b.customerID === Number(selectedCustomerId) && b.ledgerID === Number(formData.ledgerID))
    : null;

  return (
    <div className="cbs-page-canvas p-2 sm:p-3 rounded-lg text-xs">
      <OpeningBalanceLockBanner lock={obLock} />
      <div className="cbs-top-banner p-3 mb-3 flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center gap-2.5">
          <div className="bg-[#FDF4EF] border border-amber-300/80 text-[#7C2418] p-2 rounded-lg shadow-2xs">
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-[#4A1410]">खातेदार आरंभी शिल्लक <span className="text-[10px] font-semibold text-[#9A3412] font-mono">(Customer Opening Balance)</span></h1>
            <p className="text-[11px] text-[#7A5045]">
              {isFilteringByLedger && selectedLedger
                ? `निवडलेले लेजर: ${selectedLedger.ledgerName} (${selectedLedger.accountType})`
                : 'खातेदारांच्या वैयक्तिक लेजर खात्यांची आरंभी शिल्लक (नावे / जमा) नोंदणी'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          {isFilteringByLedger && selectedLedger && (
            <div className="px-2.5 py-1 bg-amber-50 text-[#7C2418] border border-amber-200 rounded-md flex items-center gap-1 shadow-2xs">
              <span className="text-[10px] text-[#D97706] font-normal">लेजर:</span>
              <span className="font-bold truncate max-w-[150px]">{selectedLedger.ledgerName}</span>
            </div>
          )}
          <div className="px-2.5 py-1 bg-rose-50 text-rose-800 border border-rose-200 rounded-md shadow-2xs">
            एकूण नावे (Dr): ₹{totalDebit.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </div>
          <div className="px-2.5 py-1 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md shadow-2xs">
            एकूण जमा (Cr): ₹{totalCredit.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </div>
          <div className="px-2.5 py-1 bg-[#FDF4EF] text-[#4A1410] border border-amber-300/80 rounded-md shadow-2xs">
            निव्वळ बाकी: ₹{netDifference.toLocaleString('en-IN', { minimumFractionDigits: 2 })} {netType}
          </div>
          <button
            type="button"
            onClick={() => {
              const url = formData.ledgerID 
                ? `/reports/customer-opening-balance?ledgerId=${formData.ledgerID}`
                : '/reports/customer-opening-balance';
              window.history.pushState({}, '', url);
              window.dispatchEvent(new PopStateEvent('popstate'));
            }}
            className="cbs-btn-primary px-3 py-1.5 rounded-md font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer"
            title="खातेदार बाकी रिपोर्ट उघडा"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>बाकी रिपोर्ट पहा</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {/* Entry Form */}
        <div className={`cbs-card p-3.5 transition-all ${editingId ? 'border-[#9A3412] ring-2 ring-amber-200' : ''}`}>
          <div className="flex justify-between items-center mb-3 pb-2 border-b">
            <h2 className="text-sm font-bold text-gray-800 flex items-center gap-1.5">
              {editingId ? (
                <>
                  <span className="p-1 bg-amber-100 text-amber-800 rounded">
                    <Edit2 className="w-3.5 h-3.5" />
                  </span>
                  <span>आरंभी शिल्लक दुरुस्त करा (Edit)</span>
                </>
              ) : (
                <span>नवीन आरंभी शिल्लक नोंदवा</span>
              )}
            </h2>
            {editingId && (
              <button
                type="button"
                onClick={handleCancelEdit}
                className="text-[11px] text-gray-600 hover:text-gray-900 font-semibold flex items-center gap-1 bg-gray-100 hover:bg-gray-200 px-2 py-0.5 rounded cursor-pointer transition"
              >
                <X className="w-3 h-3" /> रद्द करा
              </button>
            )}
          </div>
          <form onSubmit={handleSubmit} className="space-y-3">
            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">लेजर खाते (Ledger) *</label>
              <select
                value={formData.ledgerID}
                onChange={e => {
                  const selectedId = e.target.value;
                  const chosenLedger = safeArray(ledgers).find(l => String(l.ledgerID) === selectedId);
                  const autoBalanceType = chosenLedger ? getLedgerDefaultBalanceType(chosenLedger) : formData.balanceType;
                  setFormData(prev => ({ 
                    ...prev, 
                    ledgerID: selectedId,
                    balanceType: autoBalanceType
                  }));
                  setShowAllLedgers(false);
                }}
                required
                className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs bg-white focus:ring-1 focus:ring-emerald-500 font-medium"
              >
                <option value="">-- लेजर निवडा --</option>
                {ledgers.map(l => (
                  <option key={l.ledgerID} value={l.ledgerID}>{l.ledgerName} ({l.accountType})</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">खातेदार (Customer / CIF) *</label>
              <CustomerSearchSelect
                ref={customerSelectRef}
                customers={customers}
                value={selectedCustomerId}
                onChange={id => setSelectedCustomerId(id)}
              />
            </div>

            {existingEntry && (
              <div className="p-2 bg-amber-50 border border-amber-200 rounded text-amber-800 text-[11px] flex items-start gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">नोंद आधीच अस्तित्वात आहे: </span>
                  या खातेदाराची या लेजरमध्ये आधीच <b>₹{Number(existingEntry.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })} ({existingEntry.balanceType})</b> शिल्लक नोंदवलेली आहे.
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-gray-700 mb-1">रक्कम (Amount) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={formData.amount}
                  onChange={e => setFormData(prev => ({ ...prev, amount: e.target.value }))}
                  required
                  placeholder="0.00"
                  className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs font-semibold focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-gray-700">प्रकार (Dr / Cr) *</label>
                  {selectedLedger && (
                    <span className="text-[9px] text-[#9A3412] bg-amber-50 border border-amber-200 px-1 py-0.2 rounded font-semibold">
                      लेजरनुसार: {getLedgerDefaultBalanceType(selectedLedger) === 'Cr' ? 'जमा (Cr)' : 'नावे (Dr)'}
                    </span>
                  )}
                </div>
                <select
                  value={formData.balanceType}
                  onChange={e => setFormData(prev => ({ ...prev, balanceType: e.target.value }))}
                  className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs bg-white font-bold"
                >
                  <option value="Dr">नावे (Dr - येणे बाकी / Receivable)</option>
                  <option value="Cr">जमा (Cr - देणे बाकी / Payable)</option>
                </select>
                <p className="text-[10px] text-gray-400 mt-0.5">
                  * लेजरनुसार स्वयंचलित निवड (हवे असल्यास बदलता येईल)
                </p>
              </div>
            </div>

            <div className="flex gap-2 mt-2">
              {editingId && (
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  className="flex-1 py-2 bg-gray-200 text-gray-800 rounded font-bold hover:bg-gray-300 transition shadow cursor-pointer text-center"
                >
                  रद्द करा
                </button>
              )}
              <button
                type="submit"
                disabled={isSubmitting || obLock.isLocked}
                className={`flex-1 py-2 ${editingId ? 'bg-amber-600 hover:bg-amber-700' : 'bg-emerald-600 hover:bg-emerald-700'} text-white rounded font-bold transition shadow cursor-pointer text-center disabled:opacity-50 disabled:cursor-not-allowed`}
              >
                {isSubmitting 
                  ? "जतन होत आहे..." 
                  : (editingId ? "बदल सेव्ह करा (Update)" : "शिल्लक सेव्ह करा (Save Balance)")}
              </button>
            </div>
          </form>
        </div>

        {/* List Table */}
        <div className="lg:col-span-2 cbs-card p-3.5 flex flex-col">
          <div className="flex flex-wrap justify-between items-center gap-2 mb-2.5 pb-2 border-b border-amber-200/80">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-bold text-[#4A1410]">
                {isFilteringByLedger && selectedLedger ? (
                  <span className="flex items-center gap-1.5">
                    <span className="text-[#7C2418]">📌 {selectedLedger.ledgerName}</span>
                    <span className="text-[#7A5045] font-normal text-xs">({filteredBalances.length} नोंदी)</span>
                  </span>
                ) : (
                  <span>नोंदवलेली खातेदार आरंभी शिल्लक यादी ({filteredBalances.length})</span>
                )}
              </h2>
              {formData.ledgerID && (
                <button
                  type="button"
                  onClick={() => setShowAllLedgers(prev => !prev)}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                    showAllLedgers 
                      ? 'bg-[#B44814] text-white border-[#9A3412] shadow-2xs' 
                      : 'bg-[#FFFBF7] text-[#5A1A14] border-amber-300/80 hover:bg-amber-50'
                  }`}
                  title={showAllLedgers ? "फक्त निवडलेले लेजर पाहा" : "सर्व लेजर्सच्या नोंदी पाहा"}
                >
                  {showAllLedgers ? "फक्त निवडलेले लेजर पाहा" : "सर्व लेजर्स दाखवा"}
                </button>
              )}
            </div>

            <div className="relative w-60">
              <Search className="w-3.5 h-3.5 text-[#9A3412] absolute left-2.5 top-2" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="नाव, CIF किंवा लेजरने शोधा..."
                className="w-full pl-8 pr-2 py-1 border border-amber-300/80 rounded-md text-xs focus:ring-1 focus:ring-[#9A3412] bg-white text-[#4A1410]"
              />
            </div>
          </div>

          <div className="overflow-auto max-h-[500px] border border-amber-200/80 rounded-md">
            <table className="cbs-list-table w-full text-left border-collapse">
              <thead>
                <tr>
                  <th className="text-center w-9 whitespace-nowrap">क्र.</th>
                  <th className="whitespace-nowrap">CIF कोड</th>
                  <th className="whitespace-nowrap">खातेदाराचे नाव</th>
                  <th className="whitespace-nowrap">लेजर खाते</th>
                  <th className="text-right whitespace-nowrap">रक्कम (₹)</th>
                  <th className="text-center whitespace-nowrap">प्रकार</th>
                  <th className="text-center whitespace-nowrap">कृती</th>
                </tr>
              </thead>
              <tbody>
                {filteredBalances.map((b, idx) => (
                  <tr 
                    key={b.customerOpeningBalanceID} 
                    className={editingId === b.customerOpeningBalanceID ? '!bg-amber-100/80 font-semibold' : ''}
                  >
                    <td className="text-center font-mono text-[#7A5045] whitespace-nowrap">{idx + 1}</td>
                    <td className="font-mono font-bold text-[#7C2418] whitespace-nowrap">{b.customer?.cifNo}</td>
                    <td className="font-semibold text-[#4A1410] whitespace-nowrap">
                      {b.customer?.firstName} {b.customer?.middleName || ''} {b.customer?.lastName}
                    </td>
                    <td className="text-[#5A1A14] whitespace-nowrap">{b.ledger?.ledgerName}</td>
                    <td className="text-right font-mono font-bold text-[#4A1410] whitespace-nowrap">
                      ₹{Number(b.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </td>
                    <td className="text-center whitespace-nowrap">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${b.balanceType === 'Dr' ? 'bg-rose-100 text-rose-800 border border-rose-200' : 'bg-emerald-100 text-emerald-800 border border-emerald-200'}`}>
                        {b.balanceType === 'Dr' ? 'नावे (Dr)' : 'जमा (Cr)'}
                      </span>
                    </td>
                    <td className="text-center whitespace-nowrap">
                      <button
                        onClick={() => handleEdit(b)}
                        className={`p-1 rounded transition cursor-pointer mr-1 ${
                          editingId === b.customerOpeningBalanceID
                            ? 'text-amber-800 bg-amber-100 font-bold'
                            : 'text-[#B44814] hover:bg-amber-50'
                        }`}
                        title="दुरुस्त करा (Edit)"
                      >
                        <Edit2 className="w-3.5 h-3.5 inline" />
                      </button>
                      <button
                        onClick={() => handleDelete(b.customerOpeningBalanceID)}
                        className="p-1 text-rose-600 hover:bg-rose-50 rounded transition cursor-pointer"
                        title="डिलीट करा"
                      >
                        <Trash2 className="w-3.5 h-3.5 inline" />
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredBalances.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-[#7A5045] bg-[#FFFBF7]">
                      {!formData.ledgerID && !showAllLedgers ? (
                        <div className="flex flex-col items-center justify-center">
                          <AlertCircle className="w-8 h-8 text-amber-500 mb-2" />
                          <p className="font-bold text-gray-700 text-xs">कृपया डाव्या बाजूला लेजर खाते (Ledger) निवडा</p>
                          <p className="text-[11px] text-gray-500 mt-1 max-w-sm">
                            तुम्ही निवडलेल्या लेजरमधील सर्व खातेदारांची शिल्लक यादी येथे आपोआप फिल्टर होऊन दिसेल.
                          </p>
                          {balances.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setShowAllLedgers(true)}
                              className="mt-3 px-3 py-1 bg-white border border-gray-300 rounded text-[11px] font-bold text-[#B44814] hover:bg-amber-50 transition shadow-2xs cursor-pointer"
                            >
                              सर्व लेजर्सच्या नोंदी पाहा ({balances.length})
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="py-4">
                          <p className="font-semibold text-gray-600">या लेजरमध्ये कोणतीही खातेदार शिल्लक नोंद आढळली नाही.</p>
                          <p className="text-[11px] text-gray-400 mt-1">डाव्या बाजूच्या फॉर्ममधून नवीन नोंद करा.</p>
                        </div>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <OpeningBalanceSaveSuccessModal
        data={saveSuccessModal}
        onClose={() => {
          setSaveSuccessModal(null);
          setTimeout(() => customerSelectRef.current?.focus(), 60);
        }}
      />
    </div>
  );
}
