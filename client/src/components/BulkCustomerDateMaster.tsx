import React, { useState, useEffect } from 'react';
import axios from 'axios';
import {
  Calendar,
  Users,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ShieldCheck,
  Building2,
  Info
} from 'lucide-react';
import CbsDateInput from './common/CbsDateInput';
import { invalidateApiCache, safeArray } from '../utils/apiCache';
import { useAuth } from '../context/AuthContext';
import { isHeadOfficeUser } from '../utils/branchAccess';

interface BranchItem {
  branchID: number;
  branchCode: string;
  branchName: string;
}

interface PreviewResponse {
  targetDate: string;
  branchId: number;
  mode: string;
  totalCustomers: number;
  affectedCount: number;
  minAffectedDate?: string | null;
  maxAffectedDate?: string | null;
  sampleCustomers: Array<{
    customerID: number;
    cifNo?: string;
    fullName: string;
    registrationDate: string;
  }>;
}

const BulkCustomerDateMaster: React.FC = () => {
  const { user } = useAuth();
  const isHoAdmin = isHeadOfficeUser(user);

  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number>(0); // 0 = All Branches
  const [targetDate, setTargetDate] = useState<string>(() => {
    // Default to 31st March of current financial year start (ideal for opening / backlog data entry)
    const now = new Date();
    const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    return `${fyStartYear}-03-31`;
  });
  const [mode, setMode] = useState<'onlyAfterTarget' | 'all'>('onlyAfterTarget');
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState<boolean>(false);
  const [applying, setApplying] = useState<boolean>(false);
  const [confirmed, setConfirmed] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  useEffect(() => {
    axios
      .get('/api/Branches')
      .then((res) => setBranches(safeArray<BranchItem>(res.data)))
      .catch(() => setBranches([]));
  }, []);

  const fetchPreview = async () => {
    if (!targetDate) return;
    setLoadingPreview(true);
    setErrorMsg('');
    try {
      const res = await axios.get('/api/Customers/bulk-registration-date/preview', {
        params: {
          targetDate,
          branchId: selectedBranchId > 0 ? selectedBranchId : undefined,
          mode
        }
      });
      setPreview(res.data || null);
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'प्रिव्ह्यू लोड करताना त्रुटी आली.';
      setErrorMsg(typeof msg === 'string' ? msg : 'प्रिव्ह्यू लोड करताना त्रुटी आली.');
      setPreview(null);
    } finally {
      setLoadingPreview(false);
    }
  };

  useEffect(() => {
    if (isHoAdmin && targetDate) {
      fetchPreview();
      setConfirmed(false);
    }
  }, [isHoAdmin, targetDate, selectedBranchId, mode]);

  const handleApply = async () => {
    if (!targetDate) {
      setErrorMsg('कृपया कॉमन नोंदणी दिनांक निवडा.');
      return;
    }
    if (!confirmed) {
      setErrorMsg('कृपया कन्फर्मेशन चेकबॉक्स टिक करा.');
      return;
    }
    if (!preview || preview.affectedCount === 0) {
      setErrorMsg('निवडलेल्या निकषानुसार बदलण्याजोगा कोणताही खातेदार नाही.');
      return;
    }

    setApplying(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await axios.post('/api/Customers/bulk-registration-date/apply', {
        targetDate,
        branchID: selectedBranchId > 0 ? selectedBranchId : null,
        mode
      });
      setSuccessMsg(res.data?.message || 'सर्व निवडलेल्या खातेदारांची नोंदणी दिनांक यशस्वीरीत्या अपडेट झाली!');
      setConfirmed(false);
      invalidateApiCache('/api/Customers');
      await fetchPreview();
    } catch (err: any) {
      const msg = err?.response?.data?.message || (typeof err?.response?.data === 'string' ? err.response.data : 'दिनांक अपडेट करताना त्रुटी आली.');
      setErrorMsg(msg);
    } finally {
      setApplying(false);
    }
  };

  const setQuickDate = (monthDay: '03-31' | '04-01') => {
    const now = new Date();
    const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    setTargetDate(`${fyStartYear}-${monthDay}`);
  };

  const formatDate = (iso?: string | null) => {
    if (!iso) return '-';
    const clean = iso.split('T')[0];
    const parts = clean.split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : iso;
  };

  if (!isHoAdmin) {
    return (
      <div className="p-4 bg-rose-50 border border-rose-200 rounded-md text-xs font-bold text-rose-800">
        हा पर्याय फक्त Admin / HeadOffice युजरसाठीच उपलब्ध आहे.
      </div>
    );
  }

  return (
    <div className="cbs-page-canvas p-2 sm:p-3 max-w-4xl mx-auto flex flex-col text-xs font-sans pb-8">
      {/* Header */}
      <div className="cbs-top-banner px-3.5 py-2.5 mb-3 flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#FDF4EF] border border-amber-300/80 flex items-center justify-center text-[#7C2418] shrink-0">
            <Calendar className="w-4 h-4 stroke-[2.2]" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-[#4A1410] tracking-tight">
              खातेदार कॉमन नोंदणी दिनांक दुरुस्ती (Bulk Customer Date)
            </h1>
            <p className="text-[11px] text-[#7A5045] font-medium">
              आजच्या तारखेवर भरलेले खातेदार मागील तारखेच्या (Backlog) एंट्रीमध्ये दिसण्यासाठी एकदाच कॉमन नोंदणी दिनांक सेट करा
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={fetchPreview}
          disabled={loadingPreview}
          className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-sm text-xs font-bold flex items-center gap-1 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingPreview ? 'animate-spin' : ''}`} />
          <span>रिफ्रेश</span>
        </button>
      </div>

      {/* Info Banner */}
      <div className="mb-3 px-3 py-2 rounded-sm bg-emerald-50/80 border border-emerald-200 text-emerald-900 flex items-start gap-2 text-[11px]">
        <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
        <span>
          <strong>१००% सुरक्षित:</strong> या बदलामुळे केवळ खातेदाराची <code>RegistrationDate</code> अद्ययावत होते. कोणत्याही व्हाउचर, रोजकीर्द, तेरीज, ताळेबंद किंवा खात्यांच्या शिल्लकवर काहीही परिणाम होत नाही.
        </span>
      </div>

      {successMsg && (
        <div className="mb-3 p-2.5 bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-sm text-xs font-bold flex justify-between items-center">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg('')} className="font-bold cursor-pointer">✕</button>
        </div>
      )}

      {errorMsg && (
        <div className="mb-3 p-2.5 bg-rose-50 text-rose-800 border border-rose-300 rounded-sm text-xs font-bold flex justify-between items-center">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button onClick={() => setErrorMsg('')} className="font-bold cursor-pointer">✕</button>
        </div>
      )}

      {/* Step 1: Configuration Card */}
      <div className="bg-white rounded-sm border border-amber-200/80 shadow-xs p-3.5 mb-3 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-[#4A1410] mb-1 flex items-center gap-1">
              <Building2 className="w-3.5 h-3.5 text-[#9A3412]" />
              <span>शाखा निवडा (Branch Scope)</span>
            </label>
            <select
              value={selectedBranchId}
              onChange={(e) => setSelectedBranchId(Number(e.target.value))}
              className="w-full border border-slate-300 rounded-sm px-2.5 py-1.5 text-xs font-bold bg-white text-slate-800 h-[32px]"
            >
              <option value={0}>सर्व शाखा (All Branches)</option>
              {branches.map((b) => (
                <option key={b.branchID} value={b.branchID}>
                  {b.branchCode} - {b.branchName}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-bold text-[#4A1410]">
                नवीन कॉमन नोंदणी दिनांक (Target Date) *
              </label>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setQuickDate('03-31')}
                  className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-300 cursor-pointer"
                >
                  ३१/०३
                </button>
                <button
                  type="button"
                  onClick={() => setQuickDate('04-01')}
                  className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-300 cursor-pointer"
                >
                  ०१/०४
                </button>
              </div>
            </div>
            <CbsDateInput
              name="targetDate"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              className="w-full border border-slate-300 rounded-sm px-2.5 py-1 text-xs font-mono font-bold text-[#4A1410] bg-white h-[32px]"
              required
            />
          </div>
        </div>

        {/* Mode Selection */}
        <div className="border-t border-slate-100 pt-2.5 space-y-2">
          <div className="text-[11px] font-bold text-slate-700">अपडेट मोड निवडा:</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            <label
              className={`p-2.5 rounded-sm border cursor-pointer flex items-start gap-2 transition ${
                mode === 'onlyAfterTarget'
                  ? 'bg-amber-50/80 border-amber-400 text-[#4A1410]'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="bulkDateMode"
                checked={mode === 'onlyAfterTarget'}
                onChange={() => setMode('onlyAfterTarget')}
                className="mt-0.5 accent-[#9A3412]"
              />
              <div>
                <div className="font-bold text-xs">
                  फक्त पुढील तारखेचे खातेदार बदला <span className="text-[10px] text-emerald-700">(शिफारस केलेला)</span>
                </div>
                <div className="text-[10.5px] text-slate-600 mt-0.5">
                  केवळ ज्यांची नोंदणी तारीख <strong>{formatDate(targetDate)}</strong> नंतरची आहे त्यांनाच ही तारीख लागेल; आधीच्या जुन्या तारखा सुरक्षित राहतील.
                </div>
              </div>
            </label>

            <label
              className={`p-2.5 rounded-sm border cursor-pointer flex items-start gap-2 transition ${
                mode === 'all'
                  ? 'bg-amber-50/80 border-amber-400 text-[#4A1410]'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="bulkDateMode"
                checked={mode === 'all'}
                onChange={() => setMode('all')}
                className="mt-0.5 accent-[#9A3412]"
              />
              <div>
                <div className="font-bold text-xs">सर्व खातेदारांना एकच कॉमन तारीख द्या</div>
                <div className="text-[10.5px] text-slate-600 mt-0.5">
                  निवडलेल्या शाखेतील <strong>सर्व</strong> खातेदारांची नोंदणी तारीख <strong>{formatDate(targetDate)}</strong> सेट केली जाईल.
                </div>
              </div>
            </label>
          </div>
        </div>
      </div>

      {/* Step 2: Live Preview Card */}
      <div className="bg-white rounded-sm border border-slate-200 shadow-xs p-3.5 mb-3">
        <div className="flex items-center justify-between border-b border-slate-200 pb-2 mb-2.5">
          <h2 className="text-xs font-bold text-[#4A1410] flex items-center gap-1.5">
            <Users className="w-4 h-4 text-[#9A3412]" />
            <span>लाईव्ह प्रिव्ह्यू (लागू करण्यापूर्वी तपासणी)</span>
          </h2>
          {loadingPreview && <span className="text-[11px] text-slate-500">तपासत आहे...</span>}
        </div>

        {preview ? (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="p-2 rounded bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold text-slate-500">एकूण खातेदार</div>
                <div className="text-base font-black text-slate-900 font-mono">{preview.totalCustomers}</div>
              </div>
              <div className="p-2 rounded bg-amber-50 border border-amber-300">
                <div className="text-[10px] font-bold text-[#7C2418]">बदलणारे खातेदार</div>
                <div className="text-base font-black text-[#9A3412] font-mono">{preview.affectedCount}</div>
              </div>
              <div className="p-2 rounded bg-emerald-50 border border-emerald-200">
                <div className="text-[10px] font-bold text-emerald-700">नवीन कॉमन तारीख</div>
                <div className="text-sm font-black text-emerald-900 font-mono pt-0.5">{formatDate(preview.targetDate)}</div>
              </div>
            </div>

            {preview.affectedCount > 0 && preview.sampleCustomers.length > 0 && (
              <div>
                <div className="text-[10.5px] font-bold text-slate-600 mb-1 flex items-center gap-1">
                  <Info className="w-3 h-3" />
                  <span>
                    प्रभावित नमुना खातेदार (सध्याच्या तारखा: {formatDate(preview.minAffectedDate)} ते {formatDate(preview.maxAffectedDate)}):
                  </span>
                </div>
                <div className="border border-slate-200 rounded overflow-hidden">
                  <table className="w-full text-[11px] text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                        <th className="px-2.5 py-1">CIF क्र.</th>
                        <th className="px-2.5 py-1">खातेदाराचे नाव</th>
                        <th className="px-2.5 py-1 text-right">सध्याची तारीख</th>
                        <th className="px-2.5 py-1 text-right">नवीन तारीख</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {preview.sampleCustomers.map((c) => (
                        <tr key={c.customerID}>
                          <td className="px-2.5 py-1 font-mono font-bold text-slate-700">{c.cifNo || `#${c.customerID}`}</td>
                          <td className="px-2.5 py-1 font-semibold text-slate-900">{c.fullName}</td>
                          <td className="px-2.5 py-1 text-right font-mono text-rose-700">{formatDate(c.registrationDate)}</td>
                          <td className="px-2.5 py-1 text-right font-mono font-bold text-emerald-700">{formatDate(preview.targetDate)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Step 3: Confirm & Apply */}
            <div className="pt-2 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  disabled={preview.affectedCount === 0}
                  className="accent-[#9A3412] cursor-pointer"
                />
                <span className="text-[11px] font-bold text-[#4A1410]">
                  मी खात्री केली आहे की वरील <strong>{preview.affectedCount}</strong> खातेदारांची नोंदणी दिनांक <strong>{formatDate(preview.targetDate)}</strong> सेट करायची आहे.
                </span>
              </label>

              <button
                type="button"
                onClick={handleApply}
                disabled={applying || !confirmed || preview.affectedCount === 0}
                className="px-4 py-2 bg-primary hover:opacity-90 disabled:opacity-45 text-white rounded-sm text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shrink-0 shadow-xs"
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>{applying ? 'अपडेट करत आहे...' : `कॉमन दिनांक लागू करा (${preview.affectedCount})`}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="text-center py-4 text-slate-500 text-xs">प्रिव्ह्यू उपलब्ध नाही.</div>
        )}
      </div>
    </div>
  );
};

export default BulkCustomerDateMaster;
