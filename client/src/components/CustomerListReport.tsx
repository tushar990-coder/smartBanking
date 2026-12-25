import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import CbsReportLayout, { formatDisplayDate } from './common/CbsReportLayout';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import { 
  Users, 
  Search, 
  RefreshCw, 
  Filter, 
  CheckCircle2, 
  Clock, 
  ShieldCheck, 
  Building2, 
  Calendar,
  UserCheck,
  UserX,
  FileSpreadsheet,
  Printer
} from 'lucide-react';
import CbsDateInput from './common/CbsDateInput';

interface CustomerReportRowDto {
  srNo: number;
  customerID: number;
  cifNo: string;
  legacyCustomerNo?: string | null;
  fullName: string;
  fullNameEng?: string | null;
  mobileNo?: string | null;
  email?: string | null;
  address?: string | null;
  village?: string | null;
  taluka?: string | null;
  district?: string | null;
  customerType: string;
  kycStatus: string;
  aadhaarNoMasked?: string | null;
  panNo?: string | null;
  gender?: string | null;
  birthDate?: string | null;
  registrationDate: string;
  branchID: number;
  branchName: string;
  status: string;
  riskCategory?: string | null;
}

interface CustomerReportResponseDto {
  totalCustomers: number;
  activeCustomers: number;
  inactiveCustomers: number;
  kycVerifiedCount: number;
  kycPendingCount: number;
  individualCount: number;
  commercialCount: number;
  rows: CustomerReportRowDto[];
}

export default function CustomerListReport({ onClose }: { onClose?: () => void } = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const [reportData, setReportData] = useState<CustomerReportResponseDto | null>(null);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>('');

  // Branch Selection
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId = effectiveBranch === null ? 'all' : String(effectiveBranch);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);

  // Filter States
  const [customerTypeFilter, setCustomerTypeFilter] = useState<string>('सर्व');
  const [kycStatusFilter, setKycStatusFilter] = useState<string>('सर्व');
  const [statusFilter, setStatusFilter] = useState<string>('सर्व');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [showEngNameCol, setShowEngNameCol] = useState<boolean>(true);

  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    fetchSanstha();
    fetchBranches();
    fetchData();

    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const fetchSanstha = async () => {
    try {
      const res = await axios.get('/api/SansthaDetails');
      if (res.data && isMountedRef.current) {
        if (Array.isArray(res.data) && res.data.length > 0) {
          setSansthaDetail(res.data[0]);
        } else if (!Array.isArray(res.data)) {
          setSansthaDetail(res.data);
        }
      }
    } catch (err) {
      console.error('Failed to load sanstha details', err);
    }
  };

  const fetchBranches = async () => {
    try {
      const res = await axios.get('/api/Branches');
      if (isMountedRef.current) {
        setBranches(res.data || []);
      }
    } catch (err) {
      console.error('Failed to load branches', err);
    }
  };

  const fetchData = async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (selectedBranchId !== 'all') {
        params.append('branchId', selectedBranchId);
      }
      if (customerTypeFilter !== 'सर्व') {
        params.append('customerType', customerTypeFilter);
      }
      if (kycStatusFilter !== 'सर्व') {
        params.append('kycStatus', kycStatusFilter);
      }
      if (statusFilter !== 'सर्व') {
        params.append('status', statusFilter);
      }
      if (fromDate) {
        params.append('fromDate', fromDate);
      }
      if (toDate) {
        params.append('toDate', toDate);
      }
      if (searchTerm.trim()) {
        params.append('search', searchTerm.trim());
      }

      const res = await axios.get(`/api/Reports/CustomerListReport?${params.toString()}`);
      if (isMountedRef.current) {
        setReportData(res.data);
      }
    } catch (err: any) {
      console.error(err);
      if (isMountedRef.current) {
        setError('खातेदार यादी माहिती लोड करताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.');
      }
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  const handleResetFilters = () => {
    setSelectedBranchId(initialBranchId);
    setCustomerTypeFilter('सर्व');
    setKycStatusFilter('सर्व');
    setStatusFilter('सर्व');
    setFromDate('');
    setToDate('');
    setSearchTerm('');
  };

  // Client-side quick search filtering on currently loaded rows
  const displayedRows = (reportData?.rows || []).filter(r => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase().trim();
    const fullName = (r.fullName || '').toLowerCase();
    const fullNameEng = (r.fullNameEng || '').toLowerCase();
    const cif = (r.cifNo || '').toLowerCase();
    const leg = (r.legacyCustomerNo || '').toLowerCase();
    const mob = (r.mobileNo || '');
    const aadh = (r.aadhaarNoMasked || '');
    const vill = (r.village || '').toLowerCase();

    return fullName.includes(term) ||
           fullNameEng.includes(term) ||
           cif.includes(term) ||
           leg.includes(term) ||
           mob.includes(term) ||
           aadh.includes(term) ||
           vill.includes(term);
  });

  const selectedBranchName = selectedBranchId === 'all' 
    ? 'सर्व शाखा (All Branches)' 
    : branches.find(b => String(b.branchID) === String(selectedBranchId))?.branchName || `शाखा #${selectedBranchId}`;

  const hasAnyEngName = displayedRows.some((r) => Boolean(r.fullNameEng && r.fullNameEng.trim()));
  const showEngCol = showEngNameCol && hasAnyEngName;
  const showBranchCol = selectedBranchId === 'all' && branches.length > 1;
  const totalTableCols = 13 + (showEngCol ? 1 : 0) + (showBranchCol ? 1 : 0);

  const formatCustomerTypeMarathi = (t?: string | null) => {
    switch ((t || 'Individual').trim()) {
      case 'Individual': return 'वैयक्तिक';
      case 'Joint': return 'संयुक्त';
      case 'Proprietorship': return 'प्रोप्रायटर';
      case 'SHG': return 'बचत गट';
      case 'Trust': return 'संस्था';
      default: return t || 'वैयक्तिक';
    }
  };

  const formatCleanAddress = (r: CustomerReportRowDto) => {
    const addr = (r.address || '').trim();
    if (!addr) return '-';
    return addr;
  };

  const periodText = fromDate && toDate
    ? `कालावधी: ${formatDisplayDate(fromDate)} ते ${formatDisplayDate(toDate)}`
    : fromDate
    ? `दिनांक ${formatDisplayDate(fromDate)} पासून`
    : toDate
    ? `दिनांक ${formatDisplayDate(toDate)} पर्यंत`
    : 'दिनांक: आजअखेर (As-on-date)';

  // Export to Excel (.xlsx)
  const handleExportExcel = () => {
    if (!displayedRows || displayedRows.length === 0) {
      alert('एक्सपोर्ट करण्यासाठी कोणताही डेटा उपलब्ध नाही.');
      return;
    }

    const excelData = displayedRows.map((r, index) => ({
      'अ.क्र.': index + 1,
      'सीआयएफ क्र. (CIF)': r.cifNo || '',
      'जुना खातेदार क्र.': r.legacyCustomerNo || '',
      'खातेदाराचे नाव (मराठी)': r.fullName,
      'नाव (इंग्रजी)': r.fullNameEng || '',
      'मोबाईल क्र.': r.mobileNo || '',
      'ईमेल': r.email || '',
      'पत्ता': r.address || '',
      'गाव / शहर': r.village || '',
      'तालुका': r.taluka || '',
      'जिल्हा': r.district || '',
      'खातेदार प्रकार': r.customerType || 'Individual',
      'केवायसी स्थिती': (r.kycStatus === 'Verified' || r.kycStatus === 'पूर्ण') ? 'पूर्ण (Verified)' : 'अपूर्ण (Pending)',
      'आधार क्र. (Masked)': r.aadhaarNoMasked || '',
      'पॅन क्र.': r.panNo || '',
      'लिंग': r.gender || '',
      'जन्मदिनांक': r.birthDate ? formatDisplayDate(r.birthDate) : '',
      'नोंदणी दिनांक': formatDisplayDate(r.registrationDate),
      'शाखा': r.branchName || '',
      'सद्यस्थिती': r.status || 'Active'
    }));

    const ws = XLSX.utils.json_to_sheet(excelData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'खातेदार यादी');

    const fileName = `Customer_List_Report_${new Date().toISOString().split('T')[0]}.xlsx`;
    XLSX.writeFile(wb, fileName);
  };

  return (
    <div className="space-y-2">
      {/* 1. TOP ERP CONTROL PANEL (Non-Printable) */}
      <div className="bg-white p-2 sm:p-2.5 rounded border border-gray-200 shadow-2xs space-y-2 no-print">
        {/* Title & Action Row */}
        <div className="flex flex-wrap justify-between items-center gap-2 pb-1.5 border-b border-gray-200">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded bg-primary/10 text-primary flex items-center justify-center font-bold shrink-0">
              <Users className="w-4 h-4" />
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <h1 className="text-xs sm:text-sm font-bold text-gray-900 flex items-center gap-1.5">
                खातेदार यादी अहवाल (Customer / CIF Master List)
                <span className="text-[9px] bg-amber-100 text-[#7C2418] font-semibold px-1.5 py-0.5 rounded-full">
                  कोर बँकिंग सीबीएस
                </span>
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={fetchData}
              disabled={loading}
              className="px-2.5 py-1 bg-primary text-white text-xs font-semibold rounded hover:bg-primary/90 transition flex items-center gap-1 shadow-2xs cursor-pointer"
              title="अहवाल रिफ्रेश करा"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              <span>रिफ्रेश</span>
            </button>
            <button
              onClick={handleExportExcel}
              className="px-2.5 py-1 bg-emerald-700 text-white text-xs font-semibold rounded hover:bg-emerald-800 transition flex items-center gap-1 shadow-2xs cursor-pointer"
              title="एक्सेल एक्सपोर्ट (.xlsx)"
            >
              <FileSpreadsheet className="w-3 h-3" />
              <span>एक्सेल</span>
            </button>
            <button
              onClick={() => window.print()}
              className="px-2.5 py-1 bg-slate-800 text-white text-xs font-semibold rounded hover:bg-slate-900 transition flex items-center gap-1 shadow-2xs cursor-pointer"
              title="प्रिंट (A4 Landscape)"
            >
              <Printer className="w-3 h-3" />
              <span>प्रिंट</span>
            </button>
          </div>
        </div>

        {/* Multi-Criteria Filters Grid (Compact Single/Double Line) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-7 gap-1.5 text-xs items-end">
          {/* Branch Filter */}
          <div>
            <label className="block text-[10px] font-bold text-gray-600 mb-0.5">
              शाखा (Branch)
            </label>
            <select
              value={selectedBranchId}
              disabled={!isHOUser}
              onChange={(e) => setSelectedBranchId(e.target.value)}
              className="w-full px-2 py-0.5 text-xs border border-gray-300 rounded focus:ring-1 focus:ring-primary focus:outline-none font-medium h-7 bg-white disabled:bg-slate-100 disabled:text-slate-600"
            >
              {isHOUser && <option value="all">सर्व शाखा (All)</option>}
              {(isHOUser || !lockedBranchId ? branches : branches.filter((b) => Number(b.branchID) === Number(lockedBranchId))).map((b) => (
                <option key={b.branchID} value={b.branchID}>
                  {b.branchName}
                </option>
              ))}
            </select>
          </div>

          {/* Customer Type */}
          <div>
            <label className="block text-[10px] font-bold text-gray-600 mb-0.5">
              प्रकार (Type)
            </label>
            <select
              value={customerTypeFilter}
              onChange={(e) => setCustomerTypeFilter(e.target.value)}
              className="w-full px-2 py-0.5 text-xs border border-gray-300 rounded focus:ring-1 focus:ring-primary focus:outline-none font-medium h-7 bg-white"
            >
              <option value="सर्व">सर्व प्रकार (All)</option>
              <option value="Individual">वैयक्तिक (Individual)</option>
              <option value="Joint">संयुक्त (Joint)</option>
              <option value="Proprietorship">प्रोप्रायटर (Prop)</option>
              <option value="SHG">बचत गट (SHG)</option>
              <option value="Trust">संस्था (Trust/Org)</option>
            </select>
          </div>

          {/* KYC Status */}
          <div>
            <label className="block text-[10px] font-bold text-gray-600 mb-0.5">
              केवायसी (KYC)
            </label>
            <select
              value={kycStatusFilter}
              onChange={(e) => setKycStatusFilter(e.target.value)}
              className="w-full px-2 py-0.5 text-xs border border-gray-300 rounded focus:ring-1 focus:ring-primary focus:outline-none font-medium h-7 bg-white"
            >
              <option value="सर्व">सर्व केवायसी (All)</option>
              <option value="Verified">पूर्ण (Verified)</option>
              <option value="Pending">अपूर्ण (Pending)</option>
            </select>
          </div>

          {/* Status */}
          <div>
            <label className="block text-[10px] font-bold text-gray-600 mb-0.5">
              स्थिती (Status)
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full px-2 py-0.5 text-xs border border-gray-300 rounded focus:ring-1 focus:ring-primary focus:outline-none font-medium h-7 bg-white"
            >
              <option value="सर्व">सर्व स्थिती (All)</option>
              <option value="Active">सक्रिय (Active)</option>
              <option value="Inactive">निष्क्रिय (Inactive)</option>
              <option value="Suspended">स्थगित (Suspended)</option>
            </select>
          </div>

          {/* From Date */}
          <div>
            <label className="block text-[10px] font-bold text-gray-600 mb-0.5">
              दिनांक पासून (From)
            </label>
            <CbsDateInput
              maxToday
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full px-2 py-0.5 text-xs border border-gray-300 rounded focus:ring-1 focus:ring-primary focus:outline-none font-medium h-7 bg-white"
            />
          </div>

          {/* To Date */}
          <div>
            <label className="block text-[10px] font-bold text-gray-600 mb-0.5">
              दिनांक पर्यंत (To)
            </label>
            <CbsDateInput
              maxToday
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full px-2 py-0.5 text-xs border border-gray-300 rounded focus:ring-1 focus:ring-primary focus:outline-none font-medium h-7 bg-white"
            />
          </div>

          {/* Filter & Reset Action Buttons */}
          <div className="flex items-center gap-1">
            <button
              onClick={fetchData}
              className="flex-1 px-2 py-1 bg-gray-800 hover:bg-black text-white text-xs font-semibold rounded transition cursor-pointer h-7 flex items-center justify-center gap-1"
              title="फिल्टर लागू करा"
            >
              <Filter className="w-3 h-3" />
              <span>लागू करा</span>
            </button>
            <button
              onClick={handleResetFilters}
              className="px-2 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded transition border border-gray-300 cursor-pointer h-7 flex items-center justify-center"
              title="सर्व फिल्टर्स रीसेट करा"
            >
              <span>रीसेट</span>
            </button>
          </div>
        </div>

        {/* Compact Quick Search Bar + Column Toggle */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-gray-400" />
            <input
              type="text"
              placeholder="सीआयएफ (CIF), जुना क्र., खातेदाराचे नाव, मोबाईल, आधार किंवा गावाने त्वरित शोधा..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && fetchData()}
              className="w-full pl-8 pr-3 py-1 text-xs border border-gray-300 rounded focus:ring-1 focus:ring-primary focus:outline-none h-7 bg-slate-50/50 focus:bg-white transition"
            />
          </div>
          {hasAnyEngName && (
            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-gray-700 cursor-pointer select-none px-2 h-7 border border-gray-300 rounded bg-slate-50">
              <input
                type="checkbox"
                checked={showEngNameCol}
                onChange={(e) => setShowEngNameCol(e.target.checked)}
                className="accent-primary"
              />
              <span>इंग्रजी नाव स्तंभ दाखवा</span>
            </label>
          )}
        </div>
      </div>

      {/* 2. COMPACT EXECUTIVE KPI STRIP (Single Line Slim Bar) */}
      {reportData && (
        <div className="bg-white px-3 py-1.5 rounded border border-gray-200 shadow-2xs flex flex-wrap items-center justify-between text-xs gap-2 no-print">
          <div className="flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[#B44814]" />
            <span className="text-gray-600 text-[11px] font-medium">एकूण खातेदार:</span>
            <span className="font-bold text-gray-900 text-xs">{reportData.totalCustomers.toLocaleString('en-IN')}</span>
          </div>

          <div className="h-3 w-px bg-gray-200 hidden sm:block"></div>

          <div className="flex items-center gap-1.5">
            <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span className="text-gray-600 text-[11px] font-medium">सक्रिय (Active):</span>
            <span className="font-bold text-emerald-700 text-xs">{reportData.activeCustomers.toLocaleString('en-IN')}</span>
            <span className="text-[10px] text-emerald-600 font-semibold">
              ({reportData.totalCustomers > 0 ? Math.round((reportData.activeCustomers / reportData.totalCustomers) * 100) : 0}%)
            </span>
          </div>

          <div className="h-3 w-px bg-gray-200 hidden sm:block"></div>

          <div className="flex items-center gap-1.5">
            <UserX className="w-3.5 h-3.5 text-red-500" />
            <span className="text-gray-600 text-[11px] font-medium">निष्क्रिय (Inactive):</span>
            <span className="font-bold text-red-600 text-xs">{reportData.inactiveCustomers.toLocaleString('en-IN')}</span>
          </div>

          <div className="h-3 w-px bg-gray-200 hidden sm:block"></div>

          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span className="text-gray-600 text-[11px] font-medium">केवायसी पूर्ण:</span>
            <span className="font-bold text-emerald-700 text-xs">{reportData.kycVerifiedCount.toLocaleString('en-IN')}</span>
          </div>

          <div className="h-3 w-px bg-gray-200 hidden sm:block"></div>

          <div className="flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-amber-500" />
            <span className="text-gray-600 text-[11px] font-medium">केवायसी अपूर्ण:</span>
            <span className="font-bold text-amber-600 text-xs">{reportData.kycPendingCount.toLocaleString('en-IN')}</span>
          </div>

          <div className="h-3 w-px bg-gray-200 hidden sm:block"></div>

          <div className="flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5 text-[#B44814]" />
            <span className="text-gray-600 text-[11px] font-medium">वैयक्तिक / इतर:</span>
            <span className="font-bold text-[#9A3412] text-xs">{reportData.individualCount} / {reportData.commercialCount}</span>
          </div>
        </div>
      )}

      {/* Error Message */}
      {error && (
        <div className="p-2.5 bg-red-50 border border-red-200 text-red-700 text-xs rounded-sm">
          {error}
        </div>
      )}

      {/* 3. AUDIT-READY CBS REPORT LAYOUT & DATA TABLE */}
      <CbsReportLayout
        onClose={onClose}
        defaultPaperSize="a4-landscape"
        allowPaperSizeToggle={true}
        reportTitle="खातेदार यादी अहवाल (Customer / CIF Master Register)"
        reportSubtitle="कोर बँकिंग प्रणाली - शाखावार व केवायसी वर्गवारीनिहाय खातेदार नोंदवही"
        periodText={periodText}
        branchName={selectedBranchName}
        sansthaInfo={sansthaDetail}
        signatureTier="3-tier"
        onExportExcel={handleExportExcel}
        hasData={displayedRows.length > 0}
        isLoading={loading}
        emptyState={
          <div className="py-12 text-center text-gray-500 text-xs">
            <Users className="w-8 h-8 mx-auto text-gray-300 mb-2" />
            दिलेल्या निकषांनुसार कोणतेही खातेदार आढळले नाहीत.
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="cbs-table w-full text-[9.5px] leading-tight border-collapse border border-slate-700 font-sans">
            <thead>
              <tr className="bg-slate-100 text-slate-900 border-b border-slate-700 font-bold text-center whitespace-nowrap">
                <th className="py-1 px-1 border border-slate-700 w-7">अ.क्र.</th>
                <th className="py-1 px-1 border border-slate-700">CIF क्र.</th>
                <th className="py-1 px-1 border border-slate-700">जुना क्र.</th>
                <th className="py-1 px-1.5 border border-slate-700 text-left">खातेदाराचे पूर्ण नाव</th>
                {showEngCol && (
                  <th className="py-1 px-1.5 border border-slate-700 text-left">नाव (इंग्रजी)</th>
                )}
                <th className="py-1 px-1 border border-slate-700">मोबाईल क्र.</th>
                <th className="py-1 px-1.5 border border-slate-700 text-left">पत्ता</th>
                <th className="py-1 px-1.5 border border-slate-700 text-left">गाव / शहर</th>
                <th className="py-1 px-1 border border-slate-700">प्रकार</th>
                <th className="py-1 px-1 border border-slate-700">केवायसी</th>
                <th className="py-1 px-1 border border-slate-700">आधार क्र.</th>
                <th className="py-1 px-1 border border-slate-700">पॅन क्र.</th>
                <th className="py-1 px-1 border border-slate-700">नोंदणी दि.</th>
                {showBranchCol && (
                  <th className="py-1 px-1 border border-slate-700 text-left">शाखा</th>
                )}
                <th className="py-1 px-1 border border-slate-700">स्थिती</th>
              </tr>
            </thead>
            <tbody>
              {displayedRows.map((r, idx) => (
                <tr
                  key={r.customerID || idx}
                  className={`border-b border-slate-300 hover:bg-amber-50/50 transition-colors ${
                    idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'
                  }`}
                >
                  <td className="py-0.5 px-1 border border-slate-400 text-center font-medium text-gray-600 whitespace-nowrap">
                    {idx + 1}
                  </td>
                  <td className="py-0.5 px-1 border border-slate-400 text-center font-bold font-mono text-primary print:text-slate-950 whitespace-nowrap">
                    {r.cifNo || '-'}
                  </td>
                  <td className="py-0.5 px-1 border border-slate-400 text-center font-mono text-gray-700 whitespace-nowrap">
                    {r.legacyCustomerNo || '-'}
                  </td>
                  <td className="py-0.5 px-1.5 border border-slate-400 font-bold text-gray-900 whitespace-nowrap max-w-[190px] truncate print:whitespace-normal print:max-w-none">
                    {r.fullName}
                  </td>
                  {showEngCol && (
                    <td className="py-0.5 px-1.5 border border-slate-400 text-gray-700 whitespace-nowrap max-w-[155px] truncate print:whitespace-normal print:max-w-none">
                      {r.fullNameEng || '-'}
                    </td>
                  )}
                  <td className="py-0.5 px-1 border border-slate-400 text-center font-mono whitespace-nowrap">
                    {r.mobileNo || '-'}
                  </td>
                  <td
                    className="py-0.5 px-1.5 border border-slate-400 text-gray-800 max-w-[180px] truncate print:whitespace-normal print:max-w-none"
                    title={r.address || ''}
                  >
                    {formatCleanAddress(r)}
                  </td>
                  <td className="py-0.5 px-1.5 border border-slate-400 text-gray-800 font-medium whitespace-nowrap">
                    {r.village || '-'}
                  </td>
                  <td className="py-0.5 px-1 border border-slate-400 text-center whitespace-nowrap text-slate-800 font-medium">
                    {formatCustomerTypeMarathi(r.customerType)}
                  </td>
                  <td className="py-0.5 px-1 border border-slate-400 text-center whitespace-nowrap">
                    {r.kycStatus === 'Verified' || r.kycStatus === 'पूर्ण' ? (
                      <span className="text-emerald-700 print:text-slate-950 font-bold inline-flex items-center gap-0.5">
                        <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600 print:hidden shrink-0" />
                        पूर्ण
                      </span>
                    ) : (
                      <span className="text-amber-700 print:text-slate-950 font-bold inline-flex items-center gap-0.5">
                        <Clock className="w-2.5 h-2.5 text-amber-600 print:hidden shrink-0" />
                        अपूर्ण
                      </span>
                    )}
                  </td>
                  <td className="py-0.5 px-1 border border-slate-400 text-center font-mono text-gray-800 whitespace-nowrap">
                    {r.aadhaarNoMasked || '-'}
                  </td>
                  <td className="py-0.5 px-1 border border-slate-400 text-center font-mono font-medium whitespace-nowrap">
                    {r.panNo || '-'}
                  </td>
                  <td className="py-0.5 px-1 border border-slate-400 text-center font-mono whitespace-nowrap">
                    {formatDisplayDate(r.registrationDate)}
                  </td>
                  {showBranchCol && (
                    <td className="py-0.5 px-1 border border-slate-400 text-left whitespace-nowrap max-w-[110px] truncate">
                      {r.branchName || '-'}
                    </td>
                  )}
                  <td className="py-0.5 px-1 border border-slate-400 text-center whitespace-nowrap">
                    <span
                      className={`px-1 py-0 rounded text-[9px] font-bold ${
                        r.status === 'Active'
                          ? 'text-emerald-800 bg-emerald-100 print:bg-transparent print:text-slate-950'
                          : 'text-red-800 bg-red-100 print:bg-transparent print:text-slate-950'
                      }`}
                    >
                      {r.status === 'Active' ? 'सक्रिय' : r.status || 'निष्क्रिय'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-slate-200 font-bold border-t-2 border-slate-700 text-[9.5px]">
                <td colSpan={3} className="py-1 px-1 text-center border border-slate-700 whitespace-nowrap">
                  एकूण नोंदवही नोंदी
                </td>
                <td colSpan={totalTableCols - 3} className="py-1 px-2 border border-slate-700">
                  एकूण खातेदार संख्या: <strong className="text-primary print:text-slate-950 font-bold">{displayedRows.length}</strong>
                  {' '}| सक्रिय: <strong className="text-emerald-700 print:text-slate-950 font-bold">{displayedRows.filter(x => x.status === 'Active').length}</strong>
                  {' '}| केवायसी पूर्ण: <strong className="text-[#9A3412] print:text-slate-950 font-bold">{displayedRows.filter(x => x.kycStatus === 'Verified' || x.kycStatus === 'पूर्ण').length}</strong>
                  {' '}| केवायसी अपूर्ण: <strong className="text-amber-700 print:text-slate-950 font-bold">{displayedRows.filter(x => !(x.kycStatus === 'Verified' || x.kycStatus === 'पूर्ण')).length}</strong>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </CbsReportLayout>
    </div>
  );
}
