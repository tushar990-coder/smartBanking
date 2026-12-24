import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import { BookOpen } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import { filterSchemesForBranch } from '../utils/apiCache';
import { CbsPaperPreset, postQuestPdfBlob } from '../utils/cbsPdfReportUtils';
import { buildRdReportTabularRequest } from '../utils/rdReportsPdfBuilder';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';

interface ReportRow {
  accountNo: string;
  memberName: string;
  memberCode: string;
  schemeName: string;
  openingDate: string;
  installmentAmount: number;
  interestRate: number;
  durationMonths: number;
  maturityDate: string;
  maturityAmount: number;
  totalPaidInstallments: number;
  totalDepositedAmount: number;
  legacyAccruedInt: number;
  status: string;
  penaltyAmount?: number;
  transactionDate?: string;
  payoutAmount?: number;
}

const formatDisplayDate = (dStr?: string | null) => {
  if (!dStr) return '-';
  try {
    const clean = dStr.split('T')[0];
    const parts = clean.split('-');
    if (parts.length === 3) {
      const [y, m, d] = parts;
      return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
    }
    const d = new Date(dStr);
    if (isNaN(d.getTime())) return dStr;
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return dStr;
  }
};

export interface RdReportsProps {
  onClose?: () => void;
}

export default function RdReports({ onClose }: RdReportsProps) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);

  const parseReportType = (): string => {
    const params = new URLSearchParams(window.location.search);
    const fullTab = params.get('tab') || '';
    let rType = '';
    if (fullTab.includes('reportType=')) {
      rType = fullTab.split('reportType=')[1] || '';
    } else {
      rType = params.get('reportType') || '';
    }
    return rType.split('&')[0].trim() || 'register';
  };

  const [reportType, setReportType] = useState<string>(parseReportType);
  const [accounts, setAccounts] = useState<ReportRow[]>([]);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [branches, setBranches] = useState<any[]>([]);
  const [schemes, setSchemes] = useState<any[]>([]);
  const [selectedSchemeId, setSelectedSchemeId] = useState<string>('all');
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-portrait');

  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId = effectiveBranch === null ? 'all' : String(effectiveBranch);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);

  const getLocalTodayStr = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const initialCbsDateStr = user?.businessDate ? user.businessDate.split('T')[0] : getLocalTodayStr();
  const getFyStartForDate = (dateStr: string) => {
    const [yStr, mStr] = dateStr.split('-');
    const y = parseInt(yStr, 10) || new Date().getFullYear();
    const m = parseInt(mStr, 10) || 1;
    return `${m >= 4 ? y : y - 1}-04-01`;
  };
  const [hasSyncedCbsDate, setHasSyncedCbsDate] = useState<boolean>(Boolean(user?.businessDate));
  const [fromDate, setFromDate] = useState<string>(() => getFyStartForDate(initialCbsDateStr));
  const [toDate, setToDate] = useState<string>(() => initialCbsDateStr);

  const hasLoadedOnceRef = useRef(false);
  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm), 250);
    return () => clearTimeout(t);
  }, [searchTerm]);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    fetchSansthaDetail();
    fetchBranches();

    const handlePopState = () => {
      setReportType(parseReportType());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    fetchSchemes(selectedBranchId);
  }, [selectedBranchId]);

  useEffect(() => {
    if (user?.businessDate && !hasSyncedCbsDate) {
      const bDate = user.businessDate.split('T')[0];
      setFromDate(getFyStartForDate(bDate));
      setToDate(bDate);
      setHasSyncedCbsDate(true);
    }
  }, [user?.businessDate, hasSyncedCbsDate]);

  useEffect(() => {
    fetchReportData(selectedBranchId, selectedSchemeId);
  }, [reportType, fromDate, toDate, selectedBranchId, selectedSchemeId]);

  const fetchSchemes = async (branchParam?: string) => {
    const activeB = branchParam !== undefined ? branchParam : selectedBranchId;
    const numericB = activeB && activeB !== 'all' ? parseInt(activeB, 10) : 0;
    try {
      const res = await axios.get('/api/RdSchemes', {
        params: numericB > 0 ? { branchId: numericB } : { includeAll: true },
      });
      const list = filterSchemesForBranch(Array.isArray(res.data) ? res.data : [], numericB);
      setSchemes(list);
      setSelectedSchemeId((prev) => {
        if (prev !== 'all' && !list.some((s: any) => String(s.rdSchemeID) === String(prev))) {
          return 'all';
        }
        return prev;
      });
    } catch (err) {
      console.error('Error fetching RD schemes', err);
    }
  };

  const fetchBranches = async () => {
    try {
      const res = await axios.get('/api/Branches');
      setBranches(res.data || []);
    } catch (err) {
      console.error('Error fetching branches', err);
    }
  };

  const fetchSansthaDetail = async () => {
    try {
      const res = await axios.get('/api/SansthaDetails');
      if (Array.isArray(res.data) && res.data.length > 0) {
        setSansthaDetail(res.data[0]);
      } else if (res.data && !Array.isArray(res.data)) {
        setSansthaDetail(res.data);
      }
    } catch (err) {
      console.error('Error fetching sanstha detail', err);
    }
  };

  const fetchReportData = async (bId?: string, sId?: string) => {
    setDataLoading(true);
    setError(null);
    try {
      const activeBranch = bId !== undefined ? bId : selectedBranchId;
      const activeScheme = sId !== undefined ? sId : selectedSchemeId;
      const queryParams = new URLSearchParams();
      queryParams.append('reportType', reportType || 'outstanding');
      if (activeBranch && activeBranch !== 'all') {
        queryParams.append('branchId', activeBranch);
      }
      if (activeScheme && activeScheme !== 'all') {
        queryParams.append('schemeId', activeScheme);
      }
      if ((reportType === 'register' || reportType === 'closed') && fromDate) {
        queryParams.append('fromDate', fromDate);
      }
      if (toDate) {
        queryParams.append('toDate', toDate);
        queryParams.append('asOfDate', toDate);
      }

      const res = await axios.get(`/api/Reports/rd-report?${queryParams.toString()}`);
      const payload = res.data;
      const data: ReportRow[] = Array.isArray(payload) ? payload : payload?.rows || [];
      hasLoadedOnceRef.current = true;
      setAccounts(data);
    } catch (err) {
      console.error('Failed to fetch RD data', err);
      setError('आवर्ती ठेव अहवाल डेटा लोड करता आला नाही.');
    } finally {
      setDataLoading(false);
    }
  };

  const getBranchName = () => {
    if (!selectedBranchId || selectedBranchId === 'all') return 'सर्व शाखा';
    const b = branches.find((item: any) => String(item.branchID) === String(selectedBranchId));
    return b ? b.branchName : 'मुख्य शाखा';
  };

  const getSelectedSchemeName = () => {
    if (!selectedSchemeId || selectedSchemeId === 'all') return 'सर्व योजना';
    const s = schemes.find((item: any) => String(item.rdSchemeID) === String(selectedSchemeId));
    return s ? `${s.schemeName} (${s.schemeCode})` : 'विशिष्ट योजना';
  };

  const filteredAccounts = useMemo(() => {
    return accounts.filter((a) => {
      if (selectedSchemeId && selectedSchemeId !== 'all') {
        const sId = (a as any).rdSchemeID ?? (a as any).rdSchemeId;
        if (sId && String(sId) !== String(selectedSchemeId)) {
          return false;
        }
      }
      if (!debouncedSearch.trim()) return true;
      const term = debouncedSearch.toLowerCase().trim();
      return (
        (a.accountNo && a.accountNo.toLowerCase().includes(term)) ||
        (a.memberName && a.memberName.toLowerCase().includes(term)) ||
        (a.schemeName && a.schemeName.toLowerCase().includes(term)) ||
        (a.memberCode && a.memberCode.toLowerCase().includes(term))
      );
    });
  }, [accounts, selectedSchemeId, debouncedSearch]);

  const totalDepositSum = useMemo(
    () => filteredAccounts.reduce((s, a) => s + Number(a.totalDepositedAmount || 0), 0),
    [filteredAccounts]
  );
  const totalMaturitySum = useMemo(
    () => filteredAccounts.reduce((s, a) => s + Number(a.maturityAmount || 0), 0),
    [filteredAccounts]
  );

  const generatePdf = async () => {
    setPdfLoading(true);
    setError(null);
    try {
      const payload = buildRdReportTabularRequest({
        sansthaDetail,
        branchName: getBranchName(),
        selectedSchemeId,
        selectedSchemeName: getSelectedSchemeName(),
        reportType,
        fromDate,
        toDate,
        rows: filteredAccounts.map((a) => ({
          accountNo: a.accountNo,
          memberName: a.memberName,
          schemeName: a.schemeName,
          openingDate: a.openingDate,
          installmentAmount: Number(a.installmentAmount || 0),
          interestRate: Number(a.interestRate || 0),
          maturityDate: a.maturityDate,
          maturityAmount: Number(a.maturityAmount || 0),
          totalDepositedAmount: Number(a.totalDepositedAmount || 0),
        })),
        totalDepositSum,
        totalMaturitySum,
        paperPreset,
      });

      const blob = await postQuestPdfBlob('/api/ReportPdf/TabularReport', payload, user?.token);
      const nextUrl = URL.createObjectURL(blob);
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
      pdfUrlRef.current = nextUrl;
      setPdfUrl(nextUrl);
    } catch (err: any) {
      setError(err?.message || 'QuestPDF आवर्ती ठेव अहवाल तयार करताना त्रुटी आली.');
    } finally {
      setPdfLoading(false);
    }
  };

  useEffect(() => {
    if (!hasLoadedOnceRef.current || dataLoading) return;
    generatePdf();
  }, [filteredAccounts, totalDepositSum, totalMaturitySum, sansthaDetail, paperPreset, reportType, fromDate, toDate, selectedBranchId, selectedSchemeId, dataLoading]);

  const handleOpenKhatavani = () => {
    window.history.pushState({}, '', '?tab=rd-khatavani-report');
    window.dispatchEvent(new Event('popstate'));
  };

  const handleExportExcel = () => {
    if (filteredAccounts.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा नाही.');
    const excelRows = filteredAccounts.map((a, i) => ({
      'अ.क्र.': i + 1,
      'खाते क्र.': a.accountNo,
      'ग्राहक CIF / कोड': (a as any).cifNo || a.memberCode || '-',
      'खातेदाराचे नाव': a.memberName,
      'योजनेचे नाव': a.schemeName || '-',
      'चालू दिनांक': formatDisplayDate(a.openingDate),
      'मासिक हप्ता (₹)': a.installmentAmount || 0,
      'कालावधी (महिने)': a.durationMonths,
      'व्याज दर (%)': a.interestRate,
      'मुदतपूर्ती दिनांक': formatDisplayDate(a.maturityDate),
      'मुदतपूर्ती रक्कम (₹)': a.maturityAmount || 0,
      'भरलेले हप्ते': a.totalPaidInstallments,
      'एकूण ठेव जमा (₹)': a.totalDepositedAmount || 0,
      'स्थिती': a.status,
    }));

    excelRows.push({
      'अ.क्र.': '' as any,
      'खाते क्र.': '',
      'ग्राहक CIF / कोड': '',
      'खातेदाराचे नाव': 'एकूण बेरीज (Grand Total):',
      'योजनेचे नाव': '',
      'चालू दिनांक': '',
      'मासिक हप्ता (₹)': 0,
      'कालावधी (महिने)': 0,
      'व्याज दर (%)': 0,
      'मुदतपूर्ती दिनांक': '',
      'मुदतपूर्ती रक्कम (₹)': totalMaturitySum,
      'भरलेले हप्ते': 0,
      'एकूण ठेव जमा (₹)': totalDepositSum,
      'स्थिती': '',
    });

    const ws = XLSX.utils.json_to_sheet(excelRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'RD Report');
    const schemeSuffix = selectedSchemeId !== 'all' ? `_Scheme_${selectedSchemeId}` : '_AllSchemes';
    XLSX.writeFile(wb, `RD_Report_${reportType}${schemeSuffix}_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const toolbarControls = (
    <>
      <select
        value={selectedBranchId}
        disabled={!isHOUser}
        onChange={(e) => setSelectedBranchId(e.target.value)}
        className="h-6 max-w-[125px] border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 disabled:bg-slate-200 focus:outline-none shrink-0"
        title="शाखा निवडा"
      >
        {isHOUser && <option value="all">सर्व शाखा</option>}
        {(isHOUser || !lockedBranchId ? branches : branches.filter((b: any) => Number(b.branchID) === Number(lockedBranchId))).map((b: any) => (
          <option key={b.branchID} value={String(b.branchID)}>
            {b.branchName}
          </option>
        ))}
      </select>

      <select
        value={selectedSchemeId}
        onChange={(e) => setSelectedSchemeId(e.target.value)}
        className="h-6 max-w-[135px] border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        title="आरडी योजना निवडा"
      >
        <option value="all">सर्व योजना</option>
        {schemes.map((s: any) => (
          <option key={s.rdSchemeID} value={String(s.rdSchemeID)}>
            {s.schemeName} ({s.schemeCode})
          </option>
        ))}
      </select>

      <select
        value={reportType}
        onChange={(e) => {
          if (e.target.value === 'khatavani') {
            handleOpenKhatavani();
            return;
          }
          setReportType(e.target.value);
        }}
        className="h-6 max-w-[160px] border border-white/40 rounded px-1 text-[11px] font-bold bg-white text-slate-900 focus:outline-none shrink-0"
        title="अहवाल प्रकार"
      >
        <option value="register">१. आरडी नोंदवही</option>
        <option value="outstanding">२. आरडी बाकी अहवाल</option>
        <option value="defaulters">३. थकीत खातेदार</option>
        <option value="maturity">४. मुदतपूर्ती देय</option>
        <option value="closed">५. खाते बंद अहवाल</option>
        <option value="khatavani">६. आरडी खतावणी</option>
      </select>

      {(reportType === 'register' || reportType === 'closed') && (
        <div className="flex items-center gap-1 h-6 bg-white rounded px-1.5 border border-white/40 shrink-0">
          <span className="text-[10px] font-bold text-slate-500">पासून:</span>
          <CbsDateInput
            maxToday
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="h-5 border-0 px-0.5 text-[11px] font-mono font-medium bg-transparent text-slate-900 focus:outline-none w-[86px]"
          />
        </div>
      )}

      <div className="flex items-center gap-1 h-6 bg-white rounded px-1.5 border border-white/40 shrink-0">
        <span className="text-[10px] font-bold text-slate-500">
          {reportType === 'register' || reportType === 'closed' ? 'पर्यंत:' : 'दि.अखेर:'}
        </span>
        <CbsDateInput
          maxToday={reportType !== 'maturity'}
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="h-5 border-0 px-0.5 text-[11px] font-mono font-medium bg-transparent text-slate-900 focus:outline-none w-[86px]"
        />
      </div>

      <input
        type="text"
        value={searchTerm}
        onChange={(e) => setSearchTerm(e.target.value)}
        placeholder="नाव / खाते क्र. / कोड..."
        className="h-6 w-28 sm:w-32 border border-white/40 rounded px-1.5 text-[11px] bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none shrink-0"
      />

      <select
        value={paperPreset}
        onChange={(e) => setPaperPreset(e.target.value as CbsPaperPreset)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="a4-portrait">A4 पोर्ट्रेट</option>
        <option value="a4-landscape">A4 लँडस्केप</option>
        <option value="legal-portrait">Legal पोर्ट्रेट</option>
        <option value="legal-landscape">Legal लँडस्केप</option>
      </select>
    </>
  );

  const extraRightControls = (
    <button
      type="button"
      onClick={handleOpenKhatavani}
      className="h-6 px-2 rounded bg-white/20 hover:bg-white/30 text-white border border-white/35 text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
      title="आरडी खतावणी उघडा"
    >
      <BookOpen size={12} />
      <span className="hidden xl:inline">आरडी खतावणी</span>
    </button>
  );

  return (
    <CbsQuestPdfReportViewer
      title="आवर्ती ठेव अहवाल"
      pdfUrl={pdfUrl}
      filename={`RD_Report_${reportType}_${toDate}.pdf`}
      loading={dataLoading || pdfLoading}
      loadingText="आवर्ती ठेव QuestPDF अहवाल तयार होत आहे..."
      error={error}
      onView={() => fetchReportData()}
      onExportExcel={handleExportExcel}
      hasData={filteredAccounts.length > 0}
      onClose={onClose}
      toolbarControls={toolbarControls}
      extraRightControls={extraRightControls}
    />
  );
}
