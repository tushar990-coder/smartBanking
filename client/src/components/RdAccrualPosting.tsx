import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { toast } from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { getBusinessDateStr } from '../utils/businessDateUtils';
import { getLockedBranchId, isHeadOfficeUser, resolveWriteBranchId } from '../utils/branchAccess';
import { filterSchemesForBranch } from '../utils/apiCache';
import CbsDateInput from './common/CbsDateInput';
import CbsFormCloseButton from './common/CbsFormCloseButton';

interface Branch {
  branchID: number;
  branchName: string;
}

interface RdSchemeItem {
  rdSchemeID: number;
  branchID?: number | null;
  schemeCode?: string;
  schemeName: string;
  interestPostingMethod?: string;
  compoundingFrequency?: string;
  isActive?: boolean;
}

interface RdInterestPreviewRow {
  rdAccountId: number;
  rdSchemeId: number;
  accountNo: string;
  customerName: string;
  schemeName: string;
  postingMethod: string;
  interestRate: number;
  principalBase: number;
  fromDate: string;
  days: number;
  calculatedInterest: number;
}

export default function RdAccrualPosting({ onClose }: { onClose?: () => void } = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [schemes, setSchemes] = useState<RdSchemeItem[]>([]);
  const initialBranchId = resolveWriteBranchId(user, globalBranchId);
  const [branchID, setBranchID] = useState<number>(initialBranchId);
  const [selectedSchemeId, setSelectedSchemeId] = useState<number>(0);

  useEffect(() => {
    if (lockedBranchId) {
      setBranchID(lockedBranchId);
    }
  }, [lockedBranchId]);

  const [accrualDate, setAccrualDate] = useState(getBusinessDateStr(user?.businessDate));

  useEffect(() => {
    if (user?.businessDate) {
      setAccrualDate(getBusinessDateStr(user.businessDate));
    }
  }, [user?.businessDate]);

  const [previews, setPreviews] = useState<RdInterestPreviewRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [isError, setIsError] = useState(false);

  useEffect(() => {
    axios.get('/api/Branches').then((res) => setBranches(res.data || [])).catch(() => setBranches([]));
  }, []);

  useEffect(() => {
    axios.get('/api/RdSchemes', { params: branchID > 0 ? { branchId: branchID } : undefined })
      .then((res) => {
        const filtered = filterSchemesForBranch(Array.isArray(res.data) ? res.data : [], branchID);
        setSchemes(filtered);
        setSelectedSchemeId((prev) => (prev > 0 && !filtered.some((s: any) => Number(s.rdSchemeID) === prev) ? 0 : prev));
      })
      .catch(() => setSchemes([]));
  }, [branchID]);

  const handlePreview = async () => {
    setLoading(true);
    setMessage('');
    setIsError(false);
    try {
      const res = await axios.get('/api/RdAccounts/PreviewInterestAccrual', {
        params: {
          branchId: branchID,
          accrualDate,
          ...(selectedSchemeId > 0 ? { rdSchemeId: selectedSchemeId } : {})
        }
      });
      const rows: RdInterestPreviewRow[] = Array.isArray(res.data) ? res.data : [];
      setPreviews(rows);
      if (rows.length === 0) {
        setMessage('या तारखेसाठी कोणतेही सक्रिय RD खात्यावर व्याज शिल्लक नाही.');
        toast('कोणतेही व्याज सापडले नाही.', { icon: 'ℹ️' });
      } else {
        toast.success(`एकूण ${rows.length} RD खात्यांचे व्याज गणले गेले.`);
      }
    } catch (err: any) {
      const errMsg = err.response?.data?.message || (typeof err.response?.data === 'string' ? err.response.data : 'व्याज प्रिव्ह्यू लोड करताना त्रुटी आली.');
      setIsError(true);
      setMessage(errMsg);
      toast.error(errMsg);
    } finally {
      setLoading(false);
    }
  };

  const handleRunProvision = async () => {
    if (previews.length === 0) {
      toast.error('कृपया प्रथम "व्याज प्रिव्ह्यू पहा" वर क्लिक करा.');
      return;
    }
    if (!window.confirm(`तुम्हाला खात्री आहे का? तुम्ही ${previews.length} RD खात्यांसाठी एकूण ₹${totalInterest.toLocaleString('en-IN', { minimumFractionDigits: 2 })} व्याज पोस्ट करत आहात.`)) {
      return;
    }

    setLoading(true);
    setMessage('');
    setIsError(false);

    try {
      const res = await axios.post('/api/RdAccounts/AccrueInterest', null, {
        params: {
          branchId: branchID,
          accrualDate,
          ...(selectedSchemeId > 0 ? { rdSchemeId: selectedSchemeId } : {})
        }
      });
      const data = res.data;
      const msg = typeof data === 'string'
        ? data
        : `${data?.message || 'व्याज तरतूद / पोस्टिंग यशस्वी!'}${data?.voucherNo ? ` (व्हाउचर क्र.: ${data.voucherNo})` : ''}`;
      setMessage(msg);
      toast.success(msg);
      setPreviews([]);
    } catch (err: any) {
      const errMsg = err.response?.data?.message || (typeof err.response?.data === 'string' ? err.response.data : 'व्याज तरतूद करताना त्रुटी आली. कृपया लेजर मॅपिंग तपासा.');
      setIsError(true);
      setMessage(errMsg);
      toast.error(errMsg);
    } finally {
      setLoading(false);
    }
  };

  const totalInterest = previews.reduce((sum, p) => sum + Number(p.calculatedInterest || 0), 0);

  return (
    <div
      className="p-3 sm:p-4 w-full min-h-full font-sans text-xs"
      style={{
        background: 'linear-gradient(135deg, #FDF2EE 0%, #FFFBF7 45%, #FEF3E2 100%)',
      }}
    >
      <div className="max-w-[1520px] mx-auto space-y-3">
        <div className="bg-white/95 backdrop-blur-md rounded-2xl shadow-[0_8px_28px_rgba(124,36,24,0.09)] border border-amber-200/75 overflow-hidden flex flex-col">
          {/* Aurora Header Banner */}
          <div
            className="px-4 py-3 text-white flex flex-wrap items-center justify-between gap-2"
            style={{
              background: 'linear-gradient(125deg, #5A1A14 0%, #7C2418 46%, #B44814 82%, #B44814 100%)',
            }}
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center text-base shadow-xs shrink-0">
                📊
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-extrabold tracking-tight flex items-center gap-2">
                  <span>आवर्ती ठेव (RD) व्याज तरतूद व पोस्टिंग</span>
                  <span className="text-[11px] font-semibold text-amber-200 hidden sm:inline">(RD Interest Accrual &amp; Capitalization)</span>
                </h2>
                <p className="text-[11px] text-amber-100/90 font-medium">
                  योजना सेटिंगनुसार देणे व्याज तरतूद (Provision) किंवा मुद्दलात व्याज जमा (Capitalize) प्रिव्ह्यू व व्हाउचर नोंद
                </p>
              </div>
            </div>
            {onClose && <CbsFormCloseButton onClose={onClose} variant="dark" />}
          </div>

          <div className="p-3.5 sm:p-4 space-y-3.5">
            {message && (
              <div
                className={`p-2.5 rounded-xl border text-xs font-bold ${
                  isError
                    ? 'bg-rose-50 text-rose-800 border-rose-200'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                }`}
              >
                {message}
              </div>
            )}

            {/* Filter & Controls Card */}
            <div className="bg-[#FFFBF7] p-3.5 rounded-xl border border-amber-200/75 shadow-2xs">
              <div className="text-[11px] font-extrabold text-[#5A1A14] uppercase tracking-wider mb-2.5 pb-1.5 border-b border-amber-100">
                १. शाखा, योजना व तरतूद तारीख निवडा (Branch, Scheme &amp; Accrual Date)
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                <div>
                  <label className="block text-[11px] font-bold text-[#1E3A5F] mb-1">शाखा निवडा (Branch) *</label>
                  <select
                    value={branchID}
                    onChange={(e) => {
                      setBranchID(parseInt(e.target.value, 10));
                      setPreviews([]);
                    }}
                    disabled={!isHOUser}
                    className={`w-full border border-amber-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#B44814]/25 focus:border-[#B44814] bg-white font-semibold text-slate-800 ${!isHOUser ? 'bg-gray-100 cursor-not-allowed' : ''}`}
                  >
                    {(lockedBranchId ? branches.filter((b) => b.branchID === lockedBranchId) : branches).map((b) => (
                      <option key={b.branchID} value={b.branchID}>
                        {b.branchName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#1E3A5F] mb-1">आरडी योजना (Scheme Filter)</label>
                  <select
                    value={selectedSchemeId}
                    onChange={(e) => {
                      setSelectedSchemeId(Number(e.target.value) || 0);
                      setPreviews([]);
                    }}
                    className="w-full border border-amber-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#B44814]/25 focus:border-[#B44814] bg-white font-semibold text-slate-800"
                  >
                    <option value={0}>-- सर्व सक्रिय आरडी योजना --</option>
                    {schemes.map((s) => (
                      <option key={s.rdSchemeID} value={s.rdSchemeID}>
                        {s.schemeName} ({s.interestPostingMethod === 'CapitalizeToPrincipal' ? 'मुद्दलात जमा' : 'देणे व्याज तरतूद'})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#1E3A5F] mb-1">तरतूद / पोस्टिंग तारीख *</label>
                  <CbsDateInput
                    value={accrualDate}
                    onChange={(e) => {
                      setAccrualDate(e.target.value);
                      setPreviews([]);
                    }}
                    className="w-full border border-amber-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#B44814]/25 focus:border-[#B44814] bg-white font-mono font-bold text-slate-800"
                    required
                  />
                </div>

                <div>
                  <button
                    type="button"
                    onClick={handlePreview}
                    disabled={loading}
                    className="w-full text-white px-3.5 py-2 rounded-lg shadow-sm transition-all font-bold text-xs cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5 hover:opacity-95"
                    style={{ background: 'linear-gradient(135deg, #B44814 0%, #7C2418 100%)' }}
                  >
                    {loading ? 'गणना सुरू आहे...' : '🔍 व्याज प्रिव्ह्यू पहा (Preview)'}
                  </button>
                </div>
              </div>
            </div>

            <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-[#7C2418] font-medium">
              💡 <strong>सूचना:</strong> प्रत्येक योजनेचे व्याज आपापल्या मॅप केलेल्या लेजरवरच जाईल. <strong>देणे व्याज तरतूद</strong> असल्यास मुद्दल शिल्लक बदलत नाही (<code>Dr खर्च / Cr देणे व्याज</code>); <strong>मुद्दलात जमा</strong> असल्यास व्याज थेट खात्याच्या शिलकीत जमा होते (<code>Dr खर्च / Cr आरडी देयता</code>).
            </div>

            {/* Preview Table */}
            {previews.length > 0 && (
              <div className="bg-white rounded-xl border border-amber-200/80 overflow-hidden shadow-2xs">
                <div className="px-3.5 py-2.5 bg-gradient-to-r from-[#FDF2EE] to-[#FEF3E2] border-b border-amber-200/75 flex flex-wrap justify-between items-center gap-2">
                  <h3 className="font-extrabold text-xs text-[#5A1A14] uppercase tracking-wider">
                    आरडी व्याज प्रिव्ह्यू यादी (RD Interest Preview List)
                  </h3>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="px-2.5 py-0.5 rounded-full bg-white border border-amber-200 text-[#7C2418] font-bold">
                      खाती: <strong className="font-mono">{previews.length}</strong>
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
                      एकूण व्याज: <strong className="font-mono">₹ {totalInterest.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] text-left border-collapse">
                    <thead className="bg-[#5A1A14] text-white whitespace-nowrap font-bold">
                      <tr>
                        <th className="py-1.5 px-2.5 border-r border-white/15">खाते क्र.</th>
                        <th className="py-1.5 px-2.5 border-r border-white/15">खातेदाराचे नाव</th>
                        <th className="py-1.5 px-2.5 border-r border-white/15">योजना</th>
                        <th className="py-1.5 px-2.5 border-r border-white/15 text-center">पोस्टिंग पद्धत</th>
                        <th className="py-1.5 px-2.5 border-r border-white/15 text-center">दिवस</th>
                        <th className="py-1.5 px-2.5 border-r border-white/15 text-center">व्याजदर (%)</th>
                        <th className="py-1.5 px-2.5 border-r border-white/15 text-right">मुद्दल आधार (₹)</th>
                        <th className="py-1.5 px-2.5 text-right">गणलेले व्याज (₹)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100/70">
                      {previews.map((p, idx) => (
                        <tr
                          key={p.rdAccountId}
                          className={`hover:bg-amber-50/60 transition-colors ${idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'}`}
                        >
                          <td className="py-1.5 px-2.5 border-r border-amber-100/70 font-mono font-bold text-[#9A3412] whitespace-nowrap">
                            {p.accountNo}
                          </td>
                          <td className="py-1.5 px-2.5 border-r border-amber-100/70 font-semibold text-slate-900 whitespace-nowrap">
                            {p.customerName || '-'}
                          </td>
                          <td className="py-1.5 px-2.5 border-r border-amber-100/70 text-slate-600 whitespace-nowrap">
                            {p.schemeName}
                          </td>
                          <td className="py-1.5 px-2.5 border-r border-amber-100/70 text-center whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                p.postingMethod === 'CapitalizeToPrincipal'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-amber-50 text-amber-900 border-amber-300'
                              }`}
                            >
                              {p.postingMethod === 'CapitalizeToPrincipal' ? 'मुद्दलात जमा' : 'देणे व्याज तरतूद'}
                            </span>
                          </td>
                          <td className="py-1.5 px-2.5 border-r border-amber-100/70 text-center font-mono whitespace-nowrap">
                            {p.days}
                          </td>
                          <td className="py-1.5 px-2.5 border-r border-amber-100/70 text-center font-mono font-bold text-[#9A3412] whitespace-nowrap">
                            {p.interestRate}%
                          </td>
                          <td className="py-1.5 px-2.5 border-r border-amber-100/70 text-right font-mono font-semibold text-slate-800 whitespace-nowrap">
                            ₹ {Number(p.principalBase || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono font-extrabold text-emerald-700 whitespace-nowrap">
                            ₹ {Number(p.calculatedInterest || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="px-3.5 py-2.5 bg-[#FFFBF7] border-t border-amber-100 flex justify-end">
                  <button
                    type="button"
                    onClick={handleRunProvision}
                    disabled={loading}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-1.5 rounded-lg font-bold text-xs transition shadow-sm disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
                  >
                    <span>✅ व्याज पोस्ट करा व व्हाउचर तयार करा (Process &amp; Post)</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
