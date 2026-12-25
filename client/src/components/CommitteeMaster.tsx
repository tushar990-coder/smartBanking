import React, { useState, useEffect, useRef } from 'react';
import CbsFormCloseButton from './common/CbsFormCloseButton';
import axios from 'axios';
import MemberSearchSelect, { MemberOption } from './common/MemberSearchSelect';
import CbsDateInput from './common/CbsDateInput';
import { useBusinessDate } from '../context/AuthContext';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';

interface Member extends MemberOption {}

interface CommitteeMember {
  committeeMemberID: number;
  memberID: number;
  memberCode?: string;
  memberName: string;
  mobileNo?: string;
  designation: string;
  joiningDate: string;
  endDate: string | null;
  resolutionNo: string;
  status: string;
  termYear?: string;
  category?: string;
  dinNo?: string;
  remarks?: string;
  hasOverdue?: boolean;
  totalLoanBalance?: number;
  overdueAmount?: number;
}

export default function CommitteeMaster({ onClose }: { onClose?: () => void } = {}) {
  const businessDateStr = useBusinessDate();
  const [committee, setCommittee] = useState<CommitteeMember[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [editId, setEditId] = useState<number | null>(null);
  const formContainerRef = useRef<HTMLDivElement>(null);
  const designationSelectRef = useRef<HTMLSelectElement>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTermFilter, setSelectedTermFilter] = useState('');
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [sansthaName, setSansthaName] = useState('प्राथमिक शिक्षक सहकारी पतसंस्था मर्यादित');

  const [formData, setFormData] = useState({
    memberID: '',
    designation: 'संचालक',
    joiningDate: businessDateStr,
    endDate: '',
    resolutionNo: '',
    status: 'Active',
    termYear: '२०२६-२०३१',
    category: 'सर्वसाधारण',
    dinNo: '',
    remarks: ''
  });

  const API_URL = '/api/CommitteeMembers';
  const MEMBERS_URL = '/api/Members';
  const SANSTHA_URL = '/api/SansthaDetails';

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      await Promise.all([fetchCommittee(), fetchMembers(), fetchSanstha()]);
    } finally {
      setLoading(false);
    }
  };

  const fetchSanstha = async () => {
    try {
      const res = await axios.get(SANSTHA_URL);
      if (res.data && res.data.length > 0) {
        setSansthaName(res.data[0].sansthaName || res.data[0].name || 'प्राथमिक शिक्षक सहकारी पतसंस्था मर्यादित');
      }
    } catch {
      // default fallback
    }
  };

  const fetchCommittee = async () => {
    try {
      const res = await axios.get(API_URL);
      setCommittee(res.data || []);
    } catch (err) {
      console.error('Error fetching committee members:', err);
    }
  };

  const fetchMembers = async () => {
    try {
      const res = await axios.get(MEMBERS_URL);
      setMembers(res.data || []);
    } catch (err) {
      console.error('Error fetching members:', err);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!formData.memberID) {
      setError('कृपया सभासद निवडा.');
      return;
    }

    try {
      const payload = {
        ...formData,
        memberID: parseInt(formData.memberID),
        endDate: formData.endDate ? formData.endDate : null
      };

      if (editId) {
        await axios.put(`${API_URL}/${editId}`, { committeeMemberID: editId, ...payload });
        setSaveSuccessModal({
          title: 'संचालक माहिती अपडेट झाली!',
          subtitle: 'संचालक माहिती यशस्वीरीत्या अपडेट झाली!',
        });
      } else {
        await axios.post(API_URL, payload);
        setSaveSuccessModal({
          title: 'नवीन संचालक जतन झाला!',
          subtitle: 'नवीन संचालक यशस्वीरीत्या जतन झाला!',
        });
      }
      
      resetForm();
      fetchCommittee();
    } catch (err: any) {
      console.error('Error saving:', err);
      setError(err.response?.data || 'माहिती सेव्ह करताना त्रुटी आली.');
    }
  };

  const handleEdit = (item: CommitteeMember) => {
    setEditId(item.committeeMemberID);
    setFormData({
      memberID: item.memberID.toString(),
      designation: item.designation || 'संचालक',
      joiningDate: item.joiningDate ? item.joiningDate.split('T')[0] : '',
      endDate: item.endDate ? item.endDate.split('T')[0] : '',
      resolutionNo: item.resolutionNo || '',
      status: item.status || 'Active',
      termYear: item.termYear || '२०२६-२०३१',
      category: item.category || 'सर्वसाधारण',
      dinNo: item.dinNo || '',
      remarks: item.remarks || ''
    });

    if (formContainerRef.current) {
      formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    setTimeout(() => {
      if (designationSelectRef.current) {
        designationSelectRef.current.focus();
      }
    }, 120);
  };

  const handleDelete = async (id: number) => {
    if (!window.confirm('ही संचालक माहिती खात्रीने काढायची आहे का?')) return;
    try {
      await axios.delete(`${API_URL}/${id}`);
      setSaveSuccessModal({
        title: 'संचालक माहिती काढली!',
        subtitle: 'संचालक माहिती यशस्वीरीत्या काढली!',
      });
      fetchCommittee();
    } catch (err: any) {
      setError(err.response?.data || 'माहिती काढताना त्रुटी आली.');
    }
  };

  const resetForm = () => {
    setEditId(null);
    setFormData({
      memberID: '',
      designation: 'संचालक',
      joiningDate: businessDateStr,
      endDate: '',
      resolutionNo: '',
      status: 'Active',
      termYear: '२०२६-२०३१',
      category: 'सर्वसाधारण',
      dinNo: '',
      remarks: ''
    });
  };

  const uniqueTerms = Array.from(new Set(committee.map(c => c.termYear).filter(Boolean)));
  const uniqueCategories = Array.from(new Set(committee.map(c => c.category).filter(Boolean)));

  const filteredCommittee = committee.filter(item => {
    const q = searchQuery.toLowerCase().trim();
    const matchesSearch = !q || (
      (item.memberName || '').toLowerCase().includes(q) ||
      (item.designation || '').toLowerCase().includes(q) ||
      (item.resolutionNo || '').toLowerCase().includes(q) ||
      (item.termYear || '').toLowerCase().includes(q) ||
      (item.category || '').toLowerCase().includes(q) ||
      (item.dinNo || '').toLowerCase().includes(q)
    );
    const matchesTerm = !selectedTermFilter || item.termYear === selectedTermFilter;
    const matchesCategory = !selectedCategoryFilter || item.category === selectedCategoryFilter;

    return matchesSearch && matchesTerm && matchesCategory;
  });

  const triggerPrint = () => {
    window.print();
  };

  return (
    <div className="cbs-page-canvas p-2 sm:p-3 font-sans space-y-3 rounded-lg">
      {/* Pastel Maroon Gold Styled Container */}
      <div 
        ref={formContainerRef}
        className={`cbs-card overflow-hidden transition-all duration-300 ${
          editId ? 'border-[#9A3412] ring-2 ring-[#9A3412]/20 shadow-md' : ''
        }`}
      >
        
        {/* Header */}
        <div
          className="text-white px-4 py-2.5 flex items-center justify-between shadow-xs border-b border-amber-400/30"
          style={{ background: 'linear-gradient(135deg, #5A1A14 0%, #9A3412 58%, #B44814 100%)' }}
        >
          <h2 className="text-sm font-bold flex items-center gap-2">
            <span>📊 पंच कमिटी मास्टर (Board of Directors Master)</span>
            {editId && (
              <span className="bg-amber-400 text-slate-900 text-[10px] font-black px-2 py-0.5 rounded-full border border-amber-300 animate-pulse">
                ✏️ संपादन चालू (#{editId})
              </span>
            )}
          </h2>

          <div className="flex items-center gap-2">
            {editId && (
              <button
                type="button"
                onClick={resetForm}
                className="px-2 py-0.5 rounded bg-red-600/80 hover:bg-red-600 text-white text-xs font-medium border border-red-400/40 transition-all cursor-pointer"
              >
                ✕ संपादन रद्द करा (Cancel)
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowPrintModal(true)}
              className="px-2.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white text-xs font-medium border border-white/20 transition-all flex items-center gap-1 cursor-pointer"
            >
              <span>🖨️ अधिकृत रिपोर्ट</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode(viewMode === 'cards' ? 'table' : 'cards')}
              className="px-2.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white text-xs font-medium border border-white/20 transition-all flex items-center gap-1 cursor-pointer"
            >
              <span>{viewMode === 'cards' ? '📊 तक्ता प्रकार' : '🗂️ कार्ड प्रकार'}</span>
            </button>
            {onClose && <CbsFormCloseButton onClose={onClose} variant="dark" />}
          </div>
        </div>

        {/* Compact Form */}
        <form onSubmit={handleSubmit} className="p-3">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-1.5 rounded-sm text-xs mb-2">
              {error}
            </div>
          )}

          {/* Row 1 */}
          <div className="grid grid-cols-4 gap-2 mb-2">
            <div className="col-span-2">
              <label className="block text-[11px] font-medium text-gray-600 mb-0.5">
                सभासद निवडा (Select Member) <span className="text-red-500">*</span>
              </label>
              <MemberSearchSelect
                members={members}
                value={formData.memberID ? Number(formData.memberID) : ''}
                onChange={(val) => setFormData((prev) => ({ ...prev, memberID: val ? String(val) : '' }))}
                placeholder="-- सभासद नाव, कोड किंवा मोबाईलने शोधा --"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-600 mb-0.5">
                पद (Designation) <span className="text-red-500">*</span>
              </label>
              <select
                ref={designationSelectRef}
                name="designation"
                value={formData.designation}
                onChange={handleChange}
                required
                className={`w-full border rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814] ${
                  editId ? 'border-primary bg-amber-50/40 font-semibold' : 'border-gray-300 bg-white'
                }`}
              >
                <option value="चेअरमन">चेअरमन (Chairman)</option>
                <option value="व्हाईस चेअरमन">व्हाईस चेअरमन (Vice Chairman)</option>
                <option value="सचिव">सचिव (Secretary)</option>
                <option value="खजिनदार">खजिनदार (Treasurer)</option>
                <option value="संचालक">संचालक (Director)</option>
                <option value="संचालिका">संचालिका (Female Director)</option>
                <option value="तज्ञ संचालक">तज्ञ संचालक (Expert Director)</option>
                <option value="इतर">इतर (Other)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-600 mb-0.5">
                स्थिती (Status) <span className="text-red-500">*</span>
              </label>
              <select
                name="status"
                value={formData.status}
                onChange={handleChange}
                required
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814] bg-white"
              >
                <option value="Active">चालू / कार्यरत (Active)</option>
                <option value="Inactive">मुदत समाप्त / निवृत्त (Inactive)</option>
                <option value="Resigned">राजीनामा (Resigned)</option>
                <option value="Disqualified">अपात्र (Disqualified)</option>
              </select>
            </div>
          </div>

          {/* Row 2 */}
          <div className="grid grid-cols-4 gap-2 mb-2">
            <div>
              <label className="block text-[11px] font-medium text-gray-600 mb-0.5">
                पंचवार्षिक मुदत वर्ष <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                name="termYear"
                value={formData.termYear}
                onChange={handleChange}
                required
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814]"
                placeholder="उदा. २०२६-२०३१"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-600 mb-0.5">
                आरक्षण वर्गवारी (Category) <span className="text-red-500">*</span>
              </label>
              <select
                name="category"
                value={formData.category}
                onChange={handleChange}
                required
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814] bg-white"
              >
                <option value="सर्वसाधारण">सर्वसाधारण (General)</option>
                <option value="महिला राखीव">महिला राखीव (Women Reserved)</option>
                <option value="अनुसूचित जाती/जमाती">अनुसूचित जाती/जमाती (SC/ST)</option>
                <option value="इतर मागासवर्ग">इतर मागासवर्ग (OBC)</option>
                <option value="भटक्या जमाती">भटक्या जमाती (NT/VJNT)</option>
                <option value="तज्ञ संचालक">तज्ञ संचालक (Expert Director)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-600 mb-0.5">DIN क्रमांक</label>
              <input
                type="text"
                name="dinNo"
                value={formData.dinNo}
                onChange={handleChange}
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814]"
                placeholder="उदा. DIN-847291"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-600 mb-0.5">निवड ठराव क्रमांक</label>
              <input
                type="text"
                name="resolutionNo"
                value={formData.resolutionNo}
                onChange={handleChange}
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814]"
                placeholder="उदा. ठराव क्र. ४ (अ)"
              />
            </div>
          </div>

          {/* Row 3 */}
          <div className="grid grid-cols-4 gap-2 mb-2">
            <div>
              <label className="block text-[11px] font-medium text-gray-600 mb-0.5">
                निवडीची तारीख <span className="text-red-500">*</span>
              </label>
              <CbsDateInput
                name="joiningDate"
                value={formData.joiningDate}
                onChange={handleChange}
                required
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-600 mb-0.5">कार्यकाळ समाप्ती तारीख</label>
              <CbsDateInput
                name="endDate"
                value={formData.endDate}
                onChange={handleChange}
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814]"
              />
            </div>

            <div className="col-span-2">
              <label className="block text-[11px] font-medium text-gray-600 mb-0.5">टीप / शेरा (Remarks)</label>
              <input
                type="text"
                name="remarks"
                value={formData.remarks}
                onChange={handleChange}
                className="w-full border border-gray-300 rounded-sm px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814]"
                placeholder="इतर काही विशेष नोंदी किंवा निवडणूक तपशील..."
              />
            </div>
          </div>

          {/* Form Action Buttons */}
          <div className="flex gap-2 border-t border-gray-100 pt-2 mt-2">
            <button
              type="submit"
              className="bg-primary hover:bg-[#7C2418] text-white px-3 py-1 rounded-sm shadow-sm text-xs font-medium cursor-pointer"
            >
              {editId ? '✏️ अपडेट करा' : '💾 जतन करा'}
            </button>
            {editId && (
              <button
                type="button"
                onClick={resetForm}
                className="bg-gray-200 hover:bg-gray-300 text-gray-700 px-3 py-1 rounded-sm text-xs font-medium cursor-pointer"
              >
                ❌ रद्द करा
              </button>
            )}
          </div>
        </form>

        {/* Filters & Search Bar */}
        <div className="px-3 py-2 bg-gray-50 border-t border-b border-gray-200 flex flex-wrap justify-between items-center gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-gray-700">मा. संचालक मंडळ रजिस्टर</span>
            <span className="bg-amber-100 text-[#7C2418] text-[10px] px-2 py-0.5 rounded font-bold">
              एकूण: {filteredCommittee.length}
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {uniqueTerms.length > 0 && (
              <select
                className="border border-gray-300 px-2 py-1 rounded-sm text-xs bg-white focus:outline-none"
                value={selectedTermFilter}
                onChange={e => setSelectedTermFilter(e.target.value)}
              >
                <option value="">-- सर्व मुदती (All Terms) --</option>
                {uniqueTerms.map(t => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            )}

            {uniqueCategories.length > 0 && (
              <select
                className="border border-gray-300 px-2 py-1 rounded-sm text-xs bg-white focus:outline-none"
                value={selectedCategoryFilter}
                onChange={e => setSelectedCategoryFilter(e.target.value)}
              >
                <option value="">-- सर्व वर्गवारी --</option>
                {uniqueCategories.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            )}

            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="🔍 नाव, पद, DIN किंवा ठरावाने शोधा..."
              className="border border-gray-300 px-2 py-1 rounded-sm text-xs focus:outline-none focus:ring-1 focus:ring-[#B44814] bg-white w-52"
            />
          </div>
        </div>

        {/* Listing Register */}
        <div className="p-3">
          {viewMode === 'table' ? (
            <div className="overflow-x-auto border border-amber-200/80 rounded-md">
              <table className="cbs-list-table w-full text-left border-collapse">
                <thead>
                  <tr>
                    <th className="text-center w-9 whitespace-nowrap">#</th>
                    <th className="text-center whitespace-nowrap">सभासद कोड</th>
                    <th className="text-left whitespace-nowrap">संचालकाचे नाव</th>
                    <th className="text-left whitespace-nowrap">पद</th>
                    <th className="text-left whitespace-nowrap">मुदत वर्ष</th>
                    <th className="text-left whitespace-nowrap">वर्गवारी</th>
                    <th className="text-left whitespace-nowrap">DIN क्र.</th>
                    <th className="text-center whitespace-nowrap">निवड दिनांक</th>
                    <th className="text-left whitespace-nowrap">ठराव क्र.</th>
                    <th className="text-center whitespace-nowrap">स्थिती</th>
                    <th className="text-center whitespace-nowrap">अनुपालन</th>
                    <th className="text-center whitespace-nowrap">कृती</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={12} className="text-center py-4 text-[#8C6858]">लोड होत आहे...</td>
                    </tr>
                  ) : filteredCommittee.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="text-center py-4 text-[#8C6858]">कोणतेही संचालक आढळले नाहीत.</td>
                    </tr>
                  ) : (
                    filteredCommittee.map((item, idx) => (
                      <tr key={item.committeeMemberID}>
                        <td className="text-center font-mono text-[#7A5045] whitespace-nowrap">{idx + 1}</td>
                        <td className="text-center font-mono font-bold text-[#7C2418] whitespace-nowrap">{item.memberCode || '-'}</td>
                        <td className="font-semibold text-[#4A1410] whitespace-nowrap">{item.memberName}</td>
                        <td className="whitespace-nowrap">
                          <span className="inline-block bg-amber-50 text-[#9A3412] border border-amber-200 px-1.5 py-0.5 rounded text-[10px] font-bold">
                            {item.designation}
                          </span>
                        </td>
                        <td className="text-[#5A1A14] whitespace-nowrap">{item.termYear || '-'}</td>
                        <td className="text-[#5A1A14] whitespace-nowrap">{item.category || 'सर्वसाधारण'}</td>
                        <td className="font-mono text-[#7A5045] whitespace-nowrap">{item.dinNo || '-'}</td>
                        <td className="text-center font-mono text-[#5A1A14] whitespace-nowrap">
                          {item.joiningDate ? new Date(item.joiningDate).toLocaleDateString('en-GB') : '-'}
                        </td>
                        <td className="text-[#5A1A14] whitespace-nowrap">{item.resolutionNo || '-'}</td>
                        <td className="text-center whitespace-nowrap">
                          <span className={`inline-block px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                            item.status === 'Active' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-rose-100 text-rose-800 border border-rose-300'
                          }`}>
                            {item.status === 'Active' ? 'सक्रिय' : item.status}
                          </span>
                        </td>
                        <td className="text-center whitespace-nowrap">
                          {item.hasOverdue && item.status === 'Active' ? (
                            <span className="text-[10px] font-bold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">⚠️ ७३/C थकबाकी</span>
                          ) : (
                            <span className="text-[10px] text-emerald-700 font-semibold">✓ नियमित</span>
                          )}
                        </td>
                        <td className="text-center whitespace-nowrap">
                          <button
                            onClick={() => handleEdit(item)}
                            className="text-[#B44814] hover:text-[#7C2418] mr-2 text-[11px] cursor-pointer"
                            title="संपादन"
                          >
                            ✏️
                          </button>
                          <button
                            onClick={() => handleDelete(item.committeeMemberID)}
                            className="text-rose-600 hover:text-rose-800 text-[11px] cursor-pointer"
                            title="काढा"
                          >
                            🗑️
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            /* Cards View */
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredCommittee.map((item) => (
                <div key={item.committeeMemberID} className="bg-white rounded border border-gray-200 p-3 shadow-2xs hover:shadow-sm transition-all flex flex-col justify-between">
                  <div>
                    <div className="flex justify-between items-start mb-2">
                      <span className="bg-amber-50 text-[#7C2418] text-xs font-bold px-2 py-0.5 rounded">
                        {item.designation}
                      </span>
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${item.status === 'Active' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>
                        {item.status === 'Active' ? 'सक्रिय' : item.status}
                      </span>
                    </div>

                    <h4 className="font-bold text-xs text-gray-800 mb-1">{item.memberName}</h4>
                    <p className="text-[11px] text-gray-500 mb-2">कोड: {item.memberCode} | मुदत: {item.termYear}</p>

                    <div className="bg-gray-50 p-2 rounded text-[11px] space-y-1 text-gray-600 border border-gray-100">
                      <div>वर्गवारी: <span className="font-medium text-gray-800">{item.category || 'सर्वसाधारण'}</span></div>
                      <div>DIN: <span className="font-mono text-gray-800">{item.dinNo || '-'}</span></div>
                      <div>ठराव क्र.: <span className="font-medium text-gray-800">{item.resolutionNo || '-'}</span></div>
                      <div>निवड दिनांक: <span className="font-medium text-gray-800">{item.joiningDate ? new Date(item.joiningDate).toLocaleDateString('en-GB') : '-'}</span></div>
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 border-t border-gray-100 pt-2 mt-2">
                    <button onClick={() => handleEdit(item)} className="text-[#B44814] hover:text-[#7C2418] text-xs font-medium">✏️ संपादन</button>
                    <button onClick={() => handleDelete(item.committeeMemberID)} className="text-red-600 hover:text-red-800 text-xs font-medium">🗑️ काढा</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

      </div>

      {/* Printable Report Modal */}
      {showPrintModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-lg max-w-4xl w-full p-5 space-y-4 shadow-2xl relative">
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="text-sm font-bold text-gray-800">
                🖨️ संचालक मंडळ अधिकृत रिपोर्ट नमुना
              </h3>
              <div className="flex gap-2">
                <button
                  onClick={triggerPrint}
                  className="px-3 py-1 bg-green-600 hover:bg-green-700 text-white font-medium text-xs rounded shadow-2xs cursor-pointer"
                >
                  🖨️ प्रिंट काढा
                </button>
                <button
                  onClick={() => setShowPrintModal(false)}
                  className="px-3 py-1 bg-gray-200 hover:bg-gray-300 text-gray-700 font-medium text-xs rounded cursor-pointer"
                >
                  ✕ बंद करा
                </button>
              </div>
            </div>

            <div className="print-area p-5 border rounded bg-white space-y-4 text-black text-xs">
              <div className="text-center border-b-2 border-gray-800 pb-3">
                <h2 className="text-base font-extrabold uppercase">{sansthaName}</h2>
                <p className="text-xs font-bold text-gray-700 mt-0.5">
                  मा. संचालक मंडळ अधिकृत नोंदवही (Board of Directors Official Register)
                </p>
              </div>

              <table className="w-full text-[11px] text-left border-collapse border border-gray-400 leading-tight">
                <thead>
                  <tr className="bg-[#5A1A14] border-b border-gray-400 font-bold text-amber-50">
                    <th className="border border-gray-400 p-1.5 text-center whitespace-nowrap">अ.क्र.</th>
                    <th className="border border-gray-400 p-1.5 whitespace-nowrap">संचालकाचे नाव</th>
                    <th className="border border-gray-400 p-1.5 whitespace-nowrap">पद</th>
                    <th className="border border-gray-400 p-1.5 whitespace-nowrap">मुदत वर्ष</th>
                    <th className="border border-gray-400 p-1.5 whitespace-nowrap">आरक्षण वर्गवारी</th>
                    <th className="border border-gray-400 p-1.5 whitespace-nowrap">DIN क्र.</th>
                    <th className="border border-gray-400 p-1.5 whitespace-nowrap">ठराव क्र.</th>
                    <th className="border border-gray-400 p-1.5 text-center whitespace-nowrap">स्वाक्षरी</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCommittee.map((item, idx) => (
                    <tr key={item.committeeMemberID} className="border-b border-gray-300">
                      <td className="border border-gray-300 p-1.5 text-center font-bold align-middle">{idx + 1}</td>
                      <td className="border border-gray-300 p-1.5 font-bold align-middle">{item.memberName}</td>
                      <td className="border border-gray-300 p-1.5 font-semibold align-middle">{item.designation}</td>
                      <td className="border border-gray-300 p-1.5 align-middle">{item.termYear || '-'}</td>
                      <td className="border border-gray-300 p-1.5 align-middle">{item.category || 'सर्वसाधारण'}</td>
                      <td className="border border-gray-300 p-1.5 font-mono align-middle">{item.dinNo || '-'}</td>
                      <td className="border border-gray-300 p-1.5 align-middle">{item.resolutionNo || '-'}</td>
                      <td className="border border-gray-300 p-1.5 text-center text-gray-300 align-middle">____________</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="flex justify-between items-end pt-8 text-xs font-bold text-gray-800">
                <div className="text-center">
                  <p>_______________________</p>
                  <p className="mt-1">मा. सचिव</p>
                </div>
                <div className="text-center">
                  <p>_______________________</p>
                  <p className="mt-1">मा. चेअरमन</p>
                </div>
              </div>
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
}
