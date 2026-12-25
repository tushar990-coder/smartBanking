import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { getLockedBranchId, isHeadOfficeUser, resolveWriteBranchId } from '../utils/branchAccess';
import api from '../utils/api';
import { 
  ArrowRightLeft, 
  ArrowLeft, 
  RefreshCw, 
  CheckCircle2, 
  AlertCircle, 
  Calendar, 
  Coins, 
  FileText,
  Building,
  LayoutDashboard
} from 'lucide-react';
import CbsDateInput from './common/CbsDateInput';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';
import CbsFormCloseButton from './common/CbsFormCloseButton';

const fmt = (n: number) => '₹ ' + (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

interface CashAllocationProps {
  onNavigate?: (tab: string, params?: any) => void;
  initialToCashierId?: number;
  onClose?: () => void;
}

export default function CashAllocation({ onNavigate, initialToCashierId, onClose }: CashAllocationProps) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const activeBusinessDate = user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0];
  const [loading, setLoading] = useState(false);
  const [branches, setBranches] = useState<any[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number>(() => resolveWriteBranchId(user, globalBranchId));
  const [cashiers, setCashiers] = useState<any[]>([]);
  const [allocations, setAllocations] = useState<any[]>([]);
  
  const [allocationType, setAllocationType] = useState<'HEAD_TO_TELLER' | 'TELLER_TO_HEAD' | 'TELLER_TO_TELLER' | 'INTER_BRANCH_TRANSFER'>('HEAD_TO_TELLER');
  
  const [formData, setFormData] = useState({
    fromCashierId: 0,
    toCashierId: initialToCashierId || 0,
    amount: '',
    allocationDate: activeBusinessDate,
    remarks: ''
  });

  const [filterDate, setFilterDate] = useState<string>(activeBusinessDate);
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Sync with global auth branch & business date
  useEffect(() => {
    if (user?.branchID) {
      setSelectedBranchId(user.branchID);
    }
  }, [user?.branchID]);

  useEffect(() => {
    if (user?.businessDate) {
      const bDate = user.businessDate.split('T')[0];
      setFormData(prev => ({ ...prev, allocationDate: bDate }));
      setFilterDate(bDate);
    }
  }, [user?.businessDate]);

  const loadData = async () => {
    setLoading(true);
    try {
      // 1. Load branches
      const branchesRes = await api.get('/Branches');
      setBranches(branchesRes.data || []);

      // 2. Load cashiers for branch
      const cashiersRes = await api.get(`/CashManagement/Cashiers?branchId=${selectedBranchId}`);
      const cashiersList = cashiersRes.data || [];
      setCashiers(cashiersList);

      const head = cashiersList.find((c: any) => c.isHeadCashier ?? c.IsHeadCashier);
      const regular = cashiersList.filter((c: any) => !(c.isHeadCashier ?? c.IsHeadCashier));
      const headId = head ? (head.id ?? head.Id ?? 0) : 0;
      const regularId = regular.length > 0 ? (regular[0].id ?? regular[0].Id ?? 0) : 0;

      if (allocationType === 'HEAD_TO_TELLER') {
        setFormData(prev => ({
          ...prev,
          fromCashierId: headId,
          toCashierId: prev.toCashierId || regularId
        }));
      } else if (allocationType === 'TELLER_TO_HEAD') {
        setFormData(prev => ({
          ...prev,
          fromCashierId: prev.fromCashierId || regularId,
          toCashierId: headId
        }));
      }

      // 3. Load allocations for branch
      const allocRes = await api.get(`/CashManagement/Allocations?branchId=${selectedBranchId}&fromDate=${filterDate}&toDate=${filterDate}`);
      setAllocations(allocRes.data || []);
    } catch (err) {
      console.error('Error loading allocations:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [selectedBranchId, filterDate]);

  const handleTypeChange = (type: 'HEAD_TO_TELLER' | 'TELLER_TO_HEAD' | 'TELLER_TO_TELLER' | 'INTER_BRANCH_TRANSFER') => {
    setAllocationType(type);
    const head = cashiers.find((c: any) => c.isHeadCashier ?? c.IsHeadCashier);
    const regular = cashiers.filter((c: any) => !(c.isHeadCashier ?? c.IsHeadCashier));
    const headId = head ? (head.id ?? head.Id ?? 0) : 0;
    const reg0Id = regular.length > 0 ? (regular[0].id ?? regular[0].Id ?? 0) : 0;
    const reg1Id = regular.length > 1 ? (regular[1].id ?? regular[1].Id ?? 0) : 0;

    if (type === 'HEAD_TO_TELLER') {
      setFormData(prev => ({
        ...prev,
        fromCashierId: headId,
        toCashierId: reg0Id
      }));
    } else if (type === 'TELLER_TO_HEAD') {
      setFormData(prev => ({
        ...prev,
        fromCashierId: reg0Id,
        toCashierId: headId
      }));
    } else {
      setFormData(prev => ({
        ...prev,
        fromCashierId: reg0Id,
        toCashierId: reg1Id
      }));
    }
  };

  const handleQuickAmount = (val: number) => {
    setFormData(prev => ({ ...prev, amount: val.toString() }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const amt = parseFloat(formData.amount);
    if (isNaN(amt) || amt <= 0) {
      setErrorMsg('कृपया वैध रक्कम प्रविष्ट करा.');
      return;
    }

    if (formData.fromCashierId === formData.toCashierId) {
      setErrorMsg('रक्कम देणारा आणि घेणारा कॅशिअर एकच असू शकत नाही.');
      return;
    }

    try {
      setLoading(true);
      await api.post('/CashManagement/Allocations', {
        branchId: selectedBranchId,
        fromCashierId: formData.fromCashierId,
        toCashierId: formData.toCashierId,
        amount: amt,
        allocationDate: formData.allocationDate,
        allocationType: allocationType,
        status: 'ACCEPTED',
        remarks: formData.remarks || (allocationType === 'HEAD_TO_TELLER' ? 'तिजोरीतून वाटप' : 'तिजोरीत परतावा'),
        isReturn: allocationType === 'TELLER_TO_HEAD',
        createdBy: user?.username || 'System'
      });

      setSaveSuccessModal({
        title: 'रोख रक्कम हस्तांतरित झाली!',
        subtitle: `₹ ${amt.toLocaleString('en-IN')} ची रोख रक्कम यशस्वीरित्या हस्तांतरित झाली!`,
        amountLabel: 'हस्तांतरित रक्कम',
        amountValue: `₹${amt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
      });
      setFormData(prev => ({ ...prev, amount: '', remarks: '' }));
      await loadData();
    } catch (err: any) {
      console.error('Error allocating cash:', err);
      setErrorMsg(err.response?.data?.message || 'रोख हस्तांतरण अयशस्वी झाले. कृपया पुन्हा प्रयत्न करा.');
    } finally {
      setLoading(false);
    }
  };

  const fromCashierObj = cashiers.find(c => (c.id ?? c.Id) === formData.fromCashierId);
  const toCashierObj = cashiers.find(c => (c.id ?? c.Id) === formData.toCashierId);

  return (
    <div className="p-3 max-w-full h-full flex flex-col font-sans overflow-y-auto text-slate-800">
      {/* Outer Container matching Standard ERP Theme */}
      <div className="bg-white rounded-sm shadow-xs border border-gray-200 overflow-hidden flex flex-col">
        
        {/* Standard ERP Header Banner */}
        <div className="bg-primary px-4 py-3 text-white flex flex-col md:flex-row md:items-center md:justify-between shadow-xs gap-3">
          <div className="flex items-center gap-3">
            <button 
              onClick={() => onNavigate && onNavigate('cashier-dashboard')}
              className="p-1.5 rounded-sm bg-white/15 hover:bg-white/25 text-white transition-colors"
              title="मागे जा (डॅशबोर्ड)"
            >
              <ArrowLeft size={16} />
            </button>
            <div className="w-10 h-10 rounded-sm bg-white/15 border border-white/20 flex items-center justify-center text-white shrink-0 shadow-2xs">
              <ArrowRightLeft size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold tracking-wide">
                  रोख वाटप व हस्तांतरण (Cash Allocation & Vault Movement)
                </h1>
                <span className="bg-white/20 text-white text-[10px] font-bold px-2 py-0.2 rounded-full border border-white/30">
                  काउंटर वाटप
                </span>
              </div>
              <p className="text-[11px] text-white/80 font-normal mt-0.5">
                मुख्य तिजोरी ते काउंटर रोख वाटप (Handover) आणि दिवस अखेर तिजोरीत परतावा (Vault Return)
              </p>
            </div>
          </div>

          {/* Action & Filter Controls */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {branches.length > 1 && (
              <div className="flex items-center gap-1.5 bg-white/15 border border-white/25 rounded-sm px-2.5 py-1 text-white font-bold">
                <Building size={13} className="text-white/80" />
                <select
                  value={selectedBranchId}
                  disabled={!isHOUser}
                  onChange={(e) => setSelectedBranchId(Number(e.target.value))}
                  className={`bg-transparent font-bold text-white outline-none text-xs ${!isHOUser ? 'cursor-not-allowed opacity-90' : 'cursor-pointer'}`}
                >
                  {(lockedBranchId ? branches.filter((b, idx) => Number(b.branchID ?? b.BranchID ?? b.id ?? idx) === lockedBranchId) : branches).map((b, idx) => {
                    const bId = b.branchID ?? b.BranchID ?? b.id ?? idx;
                    const bName = b.branchName ?? b.BranchName ?? `शाखा ${bId}`;
                    return (
                      <option key={`ca-branch-${bId}`} value={bId} className="text-slate-800 bg-white">
                        {bName}
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            <button 
              onClick={() => onNavigate && onNavigate('cashier-dashboard')}
              className="flex items-center gap-1.5 bg-white/15 hover:bg-white/25 border border-white/25 rounded-sm px-3 py-1.5 text-xs text-white font-semibold transition-colors"
            >
              <LayoutDashboard size={13} />
              <span>डॅशबोर्ड</span>
            </button>

            <button 
              onClick={loadData}
              title="रिफ्रेश करा"
              className="flex items-center gap-1.5 bg-white/15 hover:bg-white/25 border border-white/25 rounded-sm px-3 py-1.5 text-xs text-white font-semibold transition-colors"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              <span>रिफ्रेश</span>
            </button>

            {onClose && <CbsFormCloseButton onClose={onClose} variant="dark" />}
          </div>
        </div>

        {/* Body Content */}
        <div className="p-4 bg-slate-50/50 flex-1 space-y-4">
          
          {/* Messages */}
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-300 text-rose-800 rounded-sm text-xs font-bold flex items-center gap-2 animate-fadeIn">
              <AlertCircle size={16} />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Main Grid: Transfer Form + Live Register */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            
            {/* Left Column: Handover Form (5 cols) */}
            <div className="lg:col-span-5 bg-white rounded-sm border border-gray-200 shadow-2xs p-4 flex flex-col">
              <div className="pb-3 border-b border-gray-200 mb-4 flex items-center justify-between">
                <h2 className="text-xs font-bold text-gray-800 uppercase tracking-wide flex items-center gap-2">
                  <Coins className="text-primary" size={16} />
                  <span>नवीन रोख हस्तांतरण नोंद</span>
                </h2>
                <span className="text-[10px] font-semibold text-gray-500">
                  हस्तांतरण प्रकार निवडा
                </span>
              </div>

              {/* Allocation Type Switcher */}
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-sm mb-4 text-xs font-bold border border-gray-200">
                <button
                  type="button"
                  onClick={() => handleTypeChange('HEAD_TO_TELLER')}
                  className={`py-1.5 rounded-sm transition-all text-center text-xs ${
                    allocationType === 'HEAD_TO_TELLER' 
                      ? 'bg-primary text-white shadow-2xs font-bold' 
                      : 'text-gray-600 hover:text-gray-900 font-semibold'
                  }`}
                >
                  तिजोरीतून वाटप
                </button>
                <button
                  type="button"
                  onClick={() => handleTypeChange('TELLER_TO_HEAD')}
                  className={`py-1.5 rounded-sm transition-all text-center text-xs ${
                    allocationType === 'TELLER_TO_HEAD' 
                      ? 'bg-primary text-white shadow-2xs font-bold' 
                      : 'text-gray-600 hover:text-gray-900 font-semibold'
                  }`}
                >
                  तिजोरीत परतावा
                </button>
                <button
                  type="button"
                  onClick={() => handleTypeChange('TELLER_TO_TELLER')}
                  className={`py-1.5 rounded-sm transition-all text-center text-xs ${
                    allocationType === 'TELLER_TO_TELLER' 
                      ? 'bg-primary text-white shadow-2xs font-bold' 
                      : 'text-gray-600 hover:text-gray-900 font-semibold'
                  }`}
                >
                  काउंटर ते काउंटर
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-3.5 text-xs flex-1 flex flex-col justify-between">
                <div className="space-y-3.5">
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">तारीख *</label>
                    <CbsDateInput
                      required
                      value={formData.allocationDate}
                      onChange={(e) => setFormData({ ...formData, allocationDate: e.target.value })}
                      className="w-full px-3 py-2 border border-gray-300 rounded-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary/20 bg-white text-xs font-medium"
                    />
                  </div>

                  {/* From & To Selectors */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-gray-700 mb-1">कडून (From Cashier) *</label>
                      <select
                        required
                        value={formData.fromCashierId}
                        onChange={(e) => setFormData({ ...formData, fromCashierId: Number(e.target.value) })}
                        className="w-full px-3 py-2 border border-gray-300 rounded-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary/20 bg-white text-xs font-medium"
                      >
                        <option value={0}>निवडा...</option>
                        {cashiers.map((c, idx) => {
                          const cId = c.id ?? c.Id ?? idx;
                          const cName = c.cashierName ?? c.CashierName;
                          const cCounter = c.counterNumber ?? c.CounterNumber;
                          return (
                            <option key={`ca-from-c-${cId}`} value={cId}>
                              {cName} ({cCounter})
                            </option>
                          );
                        })}
                      </select>
                      {fromCashierObj && (
                        <div className="text-[10px] text-gray-500 mt-1 flex items-center justify-between bg-slate-50 px-2 py-1 rounded-sm border border-gray-100">
                          <span>उपलब्ध शिल्लक:</span>
                          <strong className="text-gray-800">{fmt(fromCashierObj.currentBalance ?? fromCashierObj.CurrentBalance ?? 0)}</strong>
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block font-bold text-gray-700 mb-1">कोणास (To Cashier) *</label>
                      <select
                        required
                        value={formData.toCashierId}
                        onChange={(e) => setFormData({ ...formData, toCashierId: Number(e.target.value) })}
                        className="w-full px-3 py-2 border border-gray-300 rounded-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary/20 bg-white text-xs font-medium"
                      >
                        <option value={0}>निवडा...</option>
                        {cashiers.map((c, idx) => {
                          const cId = c.id ?? c.Id ?? idx;
                          const cName = c.cashierName ?? c.CashierName;
                          const cCounter = c.counterNumber ?? c.CounterNumber;
                          return (
                            <option key={`ca-to-c-${cId}`} value={cId}>
                              {cName} ({cCounter})
                            </option>
                          );
                        })}
                      </select>
                      {toCashierObj && (
                        <div className="text-[10px] text-gray-500 mt-1 flex items-center justify-between bg-slate-50 px-2 py-1 rounded-sm border border-gray-100">
                          <span>सध्याची शिल्लक:</span>
                          <strong className="text-gray-800">{fmt(toCashierObj.currentBalance ?? toCashierObj.CurrentBalance ?? 0)}</strong>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Amount Input */}
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">हस्तांतरित रक्कम (Amount ₹) *</label>
                    <div className="relative">
                      <span className="absolute left-3 top-2 text-gray-400 font-bold">₹</span>
                      <input 
                        type="number"
                        required
                        step="any"
                        placeholder="0.00"
                        value={formData.amount}
                        onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                        className="w-full pl-8 pr-3 py-2 border border-gray-300 rounded-sm text-sm font-bold text-gray-900 outline-none focus:border-primary focus:ring-1 focus:ring-primary/20"
                      />
                    </div>
                  </div>

                  {/* Quick Amount Buttons */}
                  <div>
                    <span className="text-[11px] text-gray-500 font-semibold block mb-1.5">जलद रक्कम निवडा (Quick Picks):</span>
                    <div className="flex flex-wrap gap-1.5">
                      {[10000, 25000, 50000, 100000, 200000, 500000].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => handleQuickAmount(amt)}
                          className="text-[10px] font-bold bg-white hover:bg-primary/10 hover:text-primary hover:border-primary border border-gray-200 px-2.5 py-1 rounded-sm transition-all"
                        >
                          + ₹{(amt / 1000)}k
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-gray-700 mb-1">शेरा / तपशील (Remarks)</label>
                    <input 
                      type="text"
                      placeholder="उदा. सकाळची सुरुवातीची शिल्लक / दिवस अखेर परतावा"
                      value={formData.remarks}
                      onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
                      className="w-full px-3 py-2 border border-gray-300 rounded-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary/20 text-xs font-medium"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full mt-3 py-2.5 rounded-sm bg-primary hover:opacity-90 text-white font-bold text-xs shadow-xs transition-all flex items-center justify-center gap-2"
                >
                  <CheckCircle2 size={16} />
                  <span>रोख रक्कम हस्तांतरित करा</span>
                </button>
              </form>
            </div>

            {/* Right Column: Allocation Register (7 cols) */}
            <div className="lg:col-span-7 bg-white rounded-sm border border-gray-200 shadow-2xs p-4 flex flex-col">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-gray-200 mb-4">
                <h2 className="text-xs font-bold text-gray-800 uppercase tracking-wide flex items-center gap-2">
                  <FileText className="text-primary" size={16} />
                  <span>रोख हस्तांतरण नोंदवही (Allocation Register)</span>
                </h2>

                <div className="flex items-center gap-2">
                  <div className="flex items-center bg-slate-100 border border-gray-200 rounded-sm px-2.5 py-1 text-xs">
                    <Calendar size={13} className="mr-1.5 text-gray-500" />
                    <CbsDateInput
                      value={filterDate}
                      onChange={(e) => setFilterDate(e.target.value)}
                      className="bg-transparent font-semibold outline-none cursor-pointer text-gray-800 text-[11px]"
                    />
                  </div>
                </div>
              </div>

              {allocations.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center py-16 text-gray-400 text-xs">
                  <Coins className="mb-2 text-gray-300" size={32} />
                  <span>या तारखेसाठी कोणतीही हस्तांतरण नोंद उपलब्ध नाही.</span>
                </div>
              ) : (
                <div className="overflow-x-auto flex-1">
                  <table className="w-full text-left text-[11px] border-collapse leading-tight">
                    <thead>
                      <tr className="bg-[#5A1A14] text-amber-50 border-b border-amber-400/30">
                        <th className="py-1.5.5 px-2 font-bold whitespace-nowrap">कडून (From)</th>
                        <th className="py-1.5.5 px-2 font-bold whitespace-nowrap">कोणास (To)</th>
                        <th className="py-1.5.5 px-2 font-bold whitespace-nowrap">प्रकार</th>
                        <th className="py-1.5.5 px-2 font-bold text-right whitespace-nowrap">रक्कम</th>
                        <th className="py-1.5.5 px-2 font-bold whitespace-nowrap">शेरा</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100">
                      {allocations.map((a, idx) => {
                        const aId = a.id ?? a.Id ?? idx;
                        const fromName = a.fromCashierName ?? a.FromCashierName ?? '-';
                        const toName = a.toCashierName ?? a.ToCashierName ?? '-';
                        const aType = a.allocationType ?? a.AllocationType;
                        const aAmt = a.amount ?? a.Amount ?? 0;
                        const aRemarks = a.remarks ?? a.Remarks;
                        return (
                          <tr key={`ca-alloc-${aId}`} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-1.5 px-2 font-semibold text-gray-800 align-middle">
                              {fromName}
                            </td>
                            <td className="py-1.5 px-2 font-semibold text-gray-800 align-middle">
                              {toName}
                            </td>
                            <td className="py-1.5 px-2 align-middle">
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-sm bg-slate-100 text-gray-700 border border-gray-200">
                                {aType === 'HEAD_TO_TELLER' ? 'तिजोरीतून वाटप' : 
                                 aType === 'TELLER_TO_HEAD' ? 'तिजोरीत परतावा' : 'काउंटर हस्तांतरण'}
                              </span>
                            </td>
                            <td className="py-1.5 px-2 font-black text-right text-primary align-middle">
                              {fmt(aAmt)}
                            </td>
                            <td className="py-1.5 px-2 text-gray-500 text-[11px] truncate max-w-xs align-middle">
                              {aRemarks || '-'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <OpeningBalanceSaveSuccessModal
        data={saveSuccessModal}
        onClose={() => setSaveSuccessModal(null)}
      />
    </div>
  );
}
