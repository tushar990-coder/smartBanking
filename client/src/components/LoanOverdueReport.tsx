import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import { getBusinessDateStr } from '../utils/businessDateUtils';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import {
  CbsPaperPreset,
  UnauthorizedPdfError,
  buildCleanAddressLine,
  formatDateDmy,
  getPdfAuthHeaders,
  parsePaperPreset,
  postQuestPdfBlob,
} from '../utils/cbsPdfReportUtils';

export interface LoanOverdueReportProps {
  onNavigate?: (tab: string, params?: any) => void;
  onClose?: () => void;
}

interface OverdueLoanRow {
  loanAccountID: number;
  loanAccountNo: string;
  loanType: string;
  customerID?: number;
  cifNo?: string;
  memberID: number;
  memberCode?: string;
  memberName: string;
  mobileNo: string;
  loanDate: string;
  sanctionedAmount: number;
  principalBalance: number;
  overduePrincipal: number;
  capitalizedRecoveryCharges?: number;
  recoveryExpensesDue?: number;
  overdueSinceDate: string | null;
  overdueInstallmentsCount: number;
  installmentAmount: number;
  outstandingInterest: number;
  guarantorDetails?: string;
  maturityDate?: string | null;
  remarks: string;
}

interface SansthaInfo {
  sansthaID?: number;
  sansthaName?: string;
  address?: string;
  village?: string;
  taluka?: string;
  district?: string;
  pinCode?: string;
  contactNo?: string;
  email?: string;
  gstNo?: string;
  registrationNo?: string;
  registrationDate?: string;
}

interface OverdueLoanReportResponse {
  sansthaInfo: SansthaInfo | null;
  rows: OverdueLoanRow[];
}

const fmtCurrency = (n: number | null | undefined) =>
  (n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function LoanOverdueReport({ onNavigate, onClose }: LoanOverdueReportProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const businessDate = getBusinessDateStr(user?.businessDate);

  const [viewMode, setViewMode] = useState<'pdf' | 'table'>('pdf');
  const [toDate, setToDate] = useState<string>(businessDate);
  const [filterType, setFilterType] = useState<string>('All');
  const [loanRateId, setLoanRateId] = useState<number | ''>('');
  const [loanRates, setLoanRates] = useState<any[]>([]);
  const [reportData, setReportData] = useState<OverdueLoanReportResponse | null>(null);
  const [branches, setBranches] = useState<any[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(() => {
    const eff = getEffectiveBranchId(user, globalBranchId);
    return eff === null ? 'all' : String(eff);
  });

  const [searchTerm, setSearchTerm] = useState<string>('');
  const [showGuarantorCol, setShowGuarantorCol] = useState<boolean>(true);
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('LoanOverdue.pdf');
  const pdfUrlRef = useRef<string | null>(null);
  const hasSyncedBusinessDateRef = useRef<boolean>(Boolean(user?.businessDate));

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (user?.businessDate && !hasSyncedBusinessDateRef.current) {
      hasSyncedBusinessDateRef.current = true;
      setToDate(getBusinessDateStr(user.businessDate));
    }
  }, [user?.businessDate]);

  useEffect(() => {
    const headers = getPdfAuthHeaders(user?.token);
    axios.get('/api/Branches', { headers }).then((res) => setBranches(res.data || [])).catch(() => {});
    axios.get('/api/LoanRates', { headers }).then((res) => setLoanRates(res.data || [])).catch(() => {});
  }, []);

  const fetchReport = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.append('toDate', toDate);
      params.append('filterType', filterType);
      if (loanRateId) params.append('loanRateId', loanRateId.toString());
      if (selectedBranchId && selectedBranchId !== 'all') params.append('branchId', selectedBranchId);
      const response = await axios.get(`/api/Reports/OverdueLoans?${params.toString()}`, {
        headers: getPdfAuthHeaders(user?.token)
      });
      setReportData(response.data);
    } catch (err: any) {
      if (err instanceof UnauthorizedPdfError || err?.response?.status === 401) {
        const msg = 'सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.';
        setError(msg);
        toast.error(msg);
      } else {
        setError(err?.response?.data?.message || 'थकीत कर्ज अहवाल लोड करताना त्रुटी आली.');
      }
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchReport();
  }, [toDate, filterType, loanRateId, selectedBranchId]);

  const getBranchName = () => {
    if (!selectedBranchId || selectedBranchId === 'all') return 'सर्व शाखा (एकत्रित)';
    const b = branches.find((item: any) => String(item.branchID) === String(selectedBranchId));
    return b ? b.branchName : 'मुख्य शाखा';
  };

  const filteredRows = useMemo(() => (reportData?.rows || []).filter((row) => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase().trim();
    return (
      (row.loanAccountNo || '').toLowerCase().includes(term) ||
      (row.memberName || '').toLowerCase().includes(term) ||
      (row.cifNo || '').toLowerCase().includes(term) ||
      (row.memberCode || '').toLowerCase().includes(term) ||
      (row.mobileNo || '').includes(term) ||
      (row.guarantorDetails || '').toLowerCase().includes(term) ||
      (row.loanType || '').toLowerCase().includes(term)
    );
  }), [reportData, searchTerm]);

  const totalSanctioned = filteredRows.reduce((s, r) => s + (r.sanctionedAmount || 0), 0);
  const totalPrincipalBal = filteredRows.reduce((s, r) => s + (r.principalBalance || 0), 0);
  const totalOverduePrincipal = filteredRows.reduce((s, r) => s + (r.overduePrincipal || 0), 0);
  const totalOutstandingInterest = filteredRows.reduce((s, r) => s + (r.outstandingInterest || 0), 0);
  const totalRecoveryDue = filteredRows.reduce((s, r) => s + (r.recoveryExpensesDue || 0), 0);
  const totalOverdueDemand = totalOverduePrincipal + totalOutstandingInterest + totalRecoveryDue;

  useEffect(() => {
    if (viewMode !== 'pdf' || !reportData) return;
    let active = true;
    const renderPdf = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const { format, orientation } = parsePaperPreset(paperPreset);
        const grouped: Record<string, OverdueLoanRow[]> = {};
        filteredRows.forEach((row) => {
          const t = row.loanType || 'इतर कर्ज';
          if (!grouped[t]) grouped[t] = [];
          grouped[t].push(row);
        });

        const includeRec = totalRecoveryDue > 0;
        const columns: any[] = [
          { header: 'अ.क्र.', widthWeight: 0.42, align: 'center', isNumeric: true },
          { header: 'खाते क्र.', widthWeight: 1.2, align: 'center', isNumeric: true },
          { header: 'कर्जदाराचे नाव', widthWeight: 1.85, align: 'left', isNumeric: false },
          { header: 'कर्ज दि.', widthWeight: 0.85, align: 'center', isNumeric: true },
          { header: 'मंजूर ₹', widthWeight: 0.92, align: 'right', isNumeric: true },
          { header: 'मुद्दल बाकी ₹', widthWeight: 0.95, align: 'right', isNumeric: true },
          { header: 'थकीत मुद्दल ₹', widthWeight: 0.95, align: 'right', isNumeric: true },
          { header: 'थकीत व्याज ₹', widthWeight: 0.9, align: 'right', isNumeric: true },
          ...(includeRec ? [{ header: 'कायदेशीर खर्च ₹', widthWeight: 0.82, align: 'right', isNumeric: true }] : []),
          { header: 'एकूण मागणी ₹', widthWeight: 0.98, align: 'right', isNumeric: true },
          { header: 'थकीत हप्ते/दि.', widthWeight: 0.95, align: 'center', isNumeric: true },
          ...(showGuarantorCol ? [{ header: 'जामीनदार', widthWeight: 1.4, align: 'left', isNumeric: false }] : [])
        ];

        const pdfRows: any[] = [];
        let sr = 1;
        Object.keys(grouped).forEach((type) => {
          const list = grouped[type];
          pdfRows.push({ rowKind: 'group-header', groupTitle: `${type} (${list.length} थकीत खाती)`, cells: [] });
          list.forEach((r) => {
            const demand = (r.overduePrincipal || 0) + (r.outstandingInterest || 0) + (r.recoveryExpensesDue || 0);
            const overdueTag = `${r.overdueInstallmentsCount || 0} (${formatDateDmy(r.overdueSinceDate)})`;
            const cells = [
              String(sr++),
              r.loanAccountNo || '-',
              r.memberName || '-',
              formatDateDmy(r.loanDate),
              fmtCurrency(r.sanctionedAmount),
              fmtCurrency(r.principalBalance),
              fmtCurrency(r.overduePrincipal),
              fmtCurrency(r.outstandingInterest),
              ...(includeRec ? [fmtCurrency(r.recoveryExpensesDue)] : []),
              fmtCurrency(demand),
              overdueTag,
              ...(showGuarantorCol ? [r.guarantorDetails || '-'] : [])
            ];
            pdfRows.push({ rowKind: 'data', cells });
          });

          const gSan = list.reduce((s, x) => s + (x.sanctionedAmount || 0), 0);
          const gPri = list.reduce((s, x) => s + (x.principalBalance || 0), 0);
          const gOvd = list.reduce((s, x) => s + (x.overduePrincipal || 0), 0);
          const gInt = list.reduce((s, x) => s + (x.outstandingInterest || 0), 0);
          const gRec = list.reduce((s, x) => s + (x.recoveryExpensesDue || 0), 0);
          pdfRows.push({
            rowKind: 'subtotal',
            cells: [
              '', '', '', 'गट एकूण :',
              fmtCurrency(gSan), fmtCurrency(gPri), fmtCurrency(gOvd), fmtCurrency(gInt),
              ...(includeRec ? [fmtCurrency(gRec)] : []),
              fmtCurrency(gOvd + gInt + gRec), '',
              ...(showGuarantorCol ? [''] : [])
            ]
          });
        });

        if (filteredRows.length > 0) {
          pdfRows.push({
            rowKind: 'grand-total',
            cells: [
              '', '', '', 'एकूण बेरीज :',
              fmtCurrency(totalSanctioned), fmtCurrency(totalPrincipalBal),
              fmtCurrency(totalOverduePrincipal), fmtCurrency(totalOutstandingInterest),
              ...(includeRec ? [fmtCurrency(totalRecoveryDue)] : []),
              fmtCurrency(totalOverdueDemand), '',
              ...(showGuarantorCol ? [''] : [])
            ]
          });
        }

        const activeSanstha = reportData.sansthaInfo;
        const payload = {
          sansthaName: activeSanstha?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(activeSanstha),
          regNo: activeSanstha?.registrationNo || '-',
          regDate: activeSanstha?.registrationDate ? formatDateDmy(activeSanstha.registrationDate) : '-',
          branchName: getBranchName(),
          reportTitle: 'थकीत कर्ज यादी (OVERDUE LOAN LIST)',
          leftMetaLabel: 'प्रकार',
          leftMetaValue: filterType === 'All' ? 'सर्व कर्जे' : filterType,
          rightMetaLabel: 'अखेर दिनांक',
          rightMetaValue: formatDateDmy(toDate),
          filePrefix: 'LoanOverdue',
          kpis: [
            { label: 'एकूण थकीत खाती', value: String(filteredRows.length) },
            { label: 'थकीत मुद्दल', value: `₹ ${fmtCurrency(totalOverduePrincipal)}` },
            { label: 'थकीत व्याज', value: `₹ ${fmtCurrency(totalOutstandingInterest)}` },
            { label: 'एकूण थकीत मागणी', value: `₹ ${fmtCurrency(totalOverdueDemand)}` }
          ],
          columns,
          rows: pdfRows,
          emptyMessage: 'निवडलेल्या तारखेअखेर कोणतेही थकीत कर्ज खाते नाही.',
          closingBannerText: `थकीत खाती : ${filteredRows.length}  |  थकीत मुद्दल : ₹ ${fmtCurrency(totalOverduePrincipal)}  |  एकूण थकीत मागणी : ₹ ${fmtCurrency(totalOverdueDemand)}`,
          signatureMode: '3-tier',
          footerLeftText: `थकीत कर्ज यादी | दिनांक ${formatDateDmy(toDate)} अखेर`,
          format,
          orientation
        };

        const blob = await postQuestPdfBlob('/api/ReportPdf/TabularReport', payload, user?.token);
        if (!active) return;
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        const nextUrl = URL.createObjectURL(blob);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
        const orientTag = orientation === 'portrait' ? 'Portrait' : 'Landscape';
        setFilename(`LoanOverdue_${format}_${orientTag}_${toDate}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setError(err.message);
          toast.error(err.message);
        } else {
          setError(err?.message || 'थकीत कर्ज PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };
    renderPdf();
    return () => { active = false; };
  }, [viewMode, reportData, filteredRows, showGuarantorCol, paperPreset, filterType]);

  const handleExportExcel = () => {
    if (filteredRows.length === 0) {
      toast.error('एक्सेलमध्ये एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
      return;
    }
    const excelRows = filteredRows.map((r, idx) => ({
      'अ.क्र.': idx + 1,
      'कर्ज खाते नं': r.loanAccountNo,
      'कर्जदाराचे नाव': r.memberName,
      'मोबाईल नं': r.mobileNo || '-',
      'कर्ज प्रकार': r.loanType,
      'कर्ज दिनांक': formatDateDmy(r.loanDate),
      'मंजूर रक्कम (₹)': r.sanctionedAmount || 0,
      'मुद्दल शिल्लक (₹)': r.principalBalance || 0,
      'थकीत मुद्दल (₹)': r.overduePrincipal || 0,
      'थकीत व्याज (₹)': r.outstandingInterest || 0,
      'येणे कायदेशीर खर्च (₹)': r.recoveryExpensesDue || 0,
      'एकूण थकीत मागणी (₹)': (r.overduePrincipal || 0) + (r.outstandingInterest || 0) + (r.recoveryExpensesDue || 0),
      'थकीत हप्ते': r.overdueInstallmentsCount || 0,
      'थकीत दिनांक': formatDateDmy(r.overdueSinceDate),
      'जामीनदार तपशील': r.guarantorDetails || '-'
    }));
    const ws = XLSX.utils.json_to_sheet(excelRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'थकीत कर्ज यादी');
    XLSX.writeFile(wb, `Thakit_Karj_Yadi_${toDate}.xlsx`);
  };

  if (viewMode === 'table') {
    return (
      <div className="p-3 bg-slate-50 min-h-screen text-xs">
        <div className="bg-white p-2.5 rounded border border-slate-200 mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-slate-800">थकीत कर्ज इंटरअ‍ॅक्टिव्ह यादी ({filteredRows.length} खाती)</div>
          <div className="flex items-center gap-2">
            <input type="text" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder="शोधा..." className="h-7 border border-slate-300 rounded px-2 text-xs" />
            <button type="button" onClick={() => setViewMode('pdf')} className="h-7 px-3 rounded bg-primary text-white text-xs font-bold cursor-pointer">
              ← PDF अहवाल पहा
            </button>
          </div>
        </div>
        <div className="bg-white rounded border border-slate-200 overflow-x-auto">
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="bg-slate-100 text-slate-800 border-b border-slate-300">
                <th className="p-2 text-left">खाते क्र.</th>
                <th className="p-2 text-left">कर्जदार</th>
                <th className="p-2 text-left">योजना</th>
                <th className="p-2 text-right">थकीत मुद्दल ₹</th>
                <th className="p-2 text-right">थकीत व्याज ₹</th>
                <th className="p-2 text-right">एकूण मागणी ₹</th>
                {onNavigate && <th className="p-2 text-center">कृती</th>}
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((r) => (
                <tr key={r.loanAccountID} className="border-b border-slate-200 hover:bg-amber-50/40">
                  <td className="p-2 font-mono">{r.loanAccountNo}</td>
                  <td className="p-2 font-semibold">{r.memberName}</td>
                  <td className="p-2">{r.loanType}</td>
                  <td className="p-2 text-right font-mono">{fmtCurrency(r.overduePrincipal)}</td>
                  <td className="p-2 text-right font-mono">{fmtCurrency(r.outstandingInterest)}</td>
                  <td className="p-2 text-right font-mono font-bold">{fmtCurrency((r.overduePrincipal || 0) + (r.outstandingInterest || 0) + (r.recoveryExpensesDue || 0))}</td>
                  {onNavigate && (
                    <td className="p-2 text-center">
                      <button
                        type="button"
                        onClick={() => onNavigate('loan-collection', { loanAccountId: r.loanAccountID })}
                        className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold cursor-pointer mr-1"
                      >
                        वसुली
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('loan-recovery-notice-report', { loanAccountId: r.loanAccountID })}
                        className="px-2 py-0.5 rounded bg-amber-600 text-white text-[10px] font-bold cursor-pointer"
                      >
                        नोटीस
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  const toolbarControls = (
    <>
      <select
        value={selectedBranchId}
        disabled={!isHOUser}
        onChange={(e) => setSelectedBranchId(e.target.value)}
        className="h-6 border border-white/40 rounded px-1.5 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-28 disabled:bg-slate-100 disabled:text-slate-600 shrink-0"
      >
        {isHOUser && <option value="all">सर्व शाखा</option>}
        {(isHOUser || !lockedBranchId ? branches : branches.filter((b: any) => Number(b.branchID) === Number(lockedBranchId))).map((b: any) => (
          <option key={b.branchID} value={String(b.branchID)}>{b.branchName}</option>
        ))}
      </select>

      <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1 h-6 shrink-0">
        <CbsDateInput maxToday value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[90px]" />
      </div>

      <select
        value={filterType}
        onChange={(e) => setFilterType(e.target.value)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="All">सर्व</option>
        <option value="Secured">तारण</option>
        <option value="Unsecured">विनातारण</option>
      </select>

      <select
        value={loanRateId}
        onChange={(e) => setLoanRateId(e.target.value ? Number(e.target.value) : '')}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-28 shrink-0"
      >
        <option value="">सर्व योजना</option>
        {loanRates.map((lr: any) => <option key={lr.loanRateID} value={lr.loanRateID}>{lr.shortName || lr.loanType}</option>)}
      </select>

      <label className="flex items-center gap-1 text-[11px] font-semibold text-white cursor-pointer shrink-0">
        <input type="checkbox" checked={showGuarantorCol} onChange={(e) => setShowGuarantorCol(e.target.checked)} className="accent-amber-300" />
        <span>जामीनदार</span>
      </label>

      <input
        type="text"
        value={searchTerm}
        onChange={(e) => setSearchTerm(e.target.value)}
        placeholder="शोधा..."
        className="h-6 w-20 border border-white/40 rounded px-1.5 text-[11px] bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none shrink-0"
      />

      <select
        value={paperPreset}
        onChange={(e) => setPaperPreset(e.target.value as CbsPaperPreset)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="a4-landscape">A4 लँडस्केप</option>
        <option value="legal-landscape">Legal लँडस्केप</option>
        <option value="a4-portrait">A4 पोर्ट्रेट</option>
        <option value="legal-portrait">Legal पोर्ट्रेट</option>
      </select>
    </>
  );

  return (
    <CbsQuestPdfReportViewer
      title="थकीत कर्ज यादी"
      pdfUrl={pdfUrl}
      filename={filename}
      loading={isLoading}
      loadingText="थकीत कर्ज यादी QuestPDF तयार होत आहे..."
      error={error}
      onView={fetchReport}
      onExportExcel={handleExportExcel}
      hasData={filteredRows.length > 0}
      onClose={onClose}
      toolbarControls={toolbarControls}
      extraRightControls={
        onNavigate ? (
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className="h-6 px-2 rounded bg-white/20 hover:bg-white/30 text-white border border-white/40 text-[11px] font-semibold cursor-pointer shrink-0"
          >
            इंटरअ‍ॅक्टिव्ह यादी
          </button>
        ) : undefined
      }
    />
  );
}
