import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { useAuth, useBusinessDate } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import { parseYmdAsLocalDate } from '../utils/businessDateUtils';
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

export interface ClosedLoanAccountsReportProps {
  onClose?: () => void;
}

interface SansthaHeaderInfo {
  sansthaID?: number;
  sansthaName?: string;
  address?: string;
  village?: string;
  taluka?: string;
  district?: string;
  pinCode?: string;
  registrationNo?: string;
  registrationDate?: string;
}

interface LoanRateOption {
  loanRateID: number;
  loanType: string;
  shortName?: string;
}

interface BranchOption {
  branchID: number;
  branchName: string;
}

interface ClosedLoanReportRow {
  srNo: number;
  loanAccountID: number;
  loanRateID: number;
  loanType: string;
  loanAccountNo: string;
  legacyAccountNumber?: string;
  cifNo: string;
  memberCode: string;
  borrowerName: string;
  mobileNo: string;
  disbursementDate: string;
  disbursementDateDisplay: string;
  closedDate: string;
  closedDateDisplay: string;
  tenureMonths: number;
  interestRate: number;
  sanctionedAmount: number;
  principalPaid: number;
  interestPaid: number;
  penaltyInterestPaid: number;
  waivedAmount: number;
  totalCollected: number;
  lastReceiptNo: string;
  lastPaymentMode: string;
  closureType: string;
  isOTS: boolean;
  status: string;
}

interface ClosedLoanSchemeGroup {
  loanRateID: number;
  loanType: string;
  accountCount: number;
  totalSanctionedAmount: number;
  totalPrincipalPaid: number;
  totalInterestPaid: number;
  totalPenaltyInterestPaid: number;
  totalWaivedAmount: number;
  totalCollected: number;
  accounts: ClosedLoanReportRow[];
}

interface ClosedLoanReportResponse {
  sansthaInfo: SansthaHeaderInfo | null;
  allDates: boolean;
  fromDate?: string;
  fromDateDisplay: string;
  toDate?: string;
  toDateDisplay: string;
  selectedLoanRateId?: number;
  selectedLoanTypeName: string;
  closureTypeFilter: string;
  totalClosedAccounts: number;
  normalClosedCount: number;
  otsClosedCount: number;
  grandTotalSanctionedAmount: number;
  grandTotalPrincipalPaid: number;
  grandTotalInterestPaid: number;
  grandTotalPenaltyInterestPaid: number;
  grandTotalWaivedAmount: number;
  grandTotalCollected: number;
  rows: ClosedLoanReportRow[];
  schemeGroups: ClosedLoanSchemeGroup[];
}

const toMarathiDigits = (val: string | number | null | undefined): string => {
  if (val === null || val === undefined) return '';
  const map: Record<string, string> = { '0': '०', '1': '१', '2': '२', '3': '३', '4': '४', '5': '५', '6': '६', '7': '७', '8': '८', '9': '९' };
  return String(val).replace(/[0-9]/g, (d) => map[d] || d);
};

const fmtCurrency = (val: number | undefined | null, useMarathiDigits: boolean): string => {
  const formatted = Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return useMarathiDigits ? toMarathiDigits(formatted) : formatted;
};

export default function ClosedLoanAccountsReport({ onClose }: ClosedLoanAccountsReportProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const todayStr = useBusinessDate();
  const defaultFromDate = (() => {
    const d = parseYmdAsLocalDate(todayStr);
    const fyStartYear = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
    return `${fyStartYear}-04-01`;
  })();

  const [allDates, setAllDates] = useState<boolean>(true);
  const [fromDate, setFromDate] = useState<string>(defaultFromDate);
  const [toDate, setToDate] = useState<string>(todayStr);
  const [selectedLoanRateId, setSelectedLoanRateId] = useState<string>('all');
  const [selectedBranchId, setSelectedBranchId] = useState<string>(() => {
    const eff = getEffectiveBranchId(user, globalBranchId);
    return eff === null ? 'all' : String(eff);
  });
  const [closureType, setClosureType] = useState<string>('All');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [displayMode, setDisplayMode] = useState<'grouped' | 'flat'>('grouped');
  const [digitMode, setDigitMode] = useState<'marathi' | 'english'>('marathi');
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');

  const [loanRates, setLoanRates] = useState<LoanRateOption[]>([]);
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [sansthaInfo, setSansthaInfo] = useState<SansthaHeaderInfo | null>(null);
  const [reportData, setReportData] = useState<ClosedLoanReportResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('ClosedLoans.pdf');

  const pdfUrlRef = useRef<string | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    const headers = getPdfAuthHeaders(user?.token);
    Promise.allSettled([
      axios.get('/api/LoanRates', { headers }),
      axios.get('/api/Branches', { headers }),
      axios.get('/api/SansthaDetails', { headers })
    ]).then(([ratesRes, branchRes, sansthaRes]) => {
      if (!isMountedRef.current) return;
      if (ratesRes.status === 'fulfilled' && Array.isArray(ratesRes.value.data)) setLoanRates(ratesRes.value.data);
      if (branchRes.status === 'fulfilled' && Array.isArray(branchRes.value.data)) setBranches(branchRes.value.data);
      if (sansthaRes.status === 'fulfilled') {
        const parsed = Array.isArray(sansthaRes.value.data) ? sansthaRes.value.data[0] : sansthaRes.value.data;
        if (parsed) setSansthaInfo(parsed);
      }
    });
    return () => { isMountedRef.current = false; };
  }, []);

  const loadReport = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params: Record<string, any> = { allDates, closureType };
      if (!allDates) {
        if (fromDate) params.fromDate = fromDate;
        if (toDate) params.toDate = toDate;
      }
      if (selectedLoanRateId !== 'all') params.loanRateId = Number(selectedLoanRateId);
      if (selectedBranchId !== 'all') params.branchId = Number(selectedBranchId);

      const res = await axios.get<ClosedLoanReportResponse>('/api/Reports/ClosedLoanReport', {
        params,
        headers: getPdfAuthHeaders(user?.token)
      });
      if (isMountedRef.current && res.data) {
        setReportData(res.data);
        if (res.data.sansthaInfo) setSansthaInfo(res.data.sansthaInfo);
      }
    } catch (err: any) {
      if (!isMountedRef.current) return;
      if (err instanceof UnauthorizedPdfError || err?.response?.status === 401) {
        const msg = 'सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.';
        setError(msg);
        toast.error(msg);
      } else {
        setError(err?.response?.data?.message || 'बंद कर्ज खाते अहवाल लोड करताना त्रुटी आली.');
      }
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadReport();
  }, [allDates, fromDate, toDate, selectedLoanRateId, selectedBranchId, closureType]);

  const isMarathiDigits = digitMode === 'marathi';
  const dig = (v: string | number) => (isMarathiDigits ? toMarathiDigits(v) : String(v));

  const matchesSearch = (r: ClosedLoanReportRow): boolean => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase().trim();
    return (
      (r.loanAccountNo || '').toLowerCase().includes(term) ||
      (r.legacyAccountNumber || '').toLowerCase().includes(term) ||
      (r.borrowerName || '').toLowerCase().includes(term) ||
      (r.loanType || '').toLowerCase().includes(term) ||
      (r.memberCode || '').toLowerCase().includes(term) ||
      (r.cifNo || '').toLowerCase().includes(term) ||
      (r.lastReceiptNo || '').toLowerCase().includes(term)
    );
  };

  const filteredRows = useMemo(() => (reportData?.rows || []).filter(matchesSearch), [reportData, searchTerm]);
  const totalFilteredSanctioned = filteredRows.reduce((s, r) => s + (r.sanctionedAmount || 0), 0);
  const totalFilteredPrincipalPaid = filteredRows.reduce((s, r) => s + (r.principalPaid || 0), 0);
  const totalFilteredInterestPaid = filteredRows.reduce((s, r) => s + (r.interestPaid || 0), 0);
  const totalFilteredPenaltyPaid = filteredRows.reduce((s, r) => s + (r.penaltyInterestPaid || 0), 0);
  const totalFilteredWaived = filteredRows.reduce((s, r) => s + (r.waivedAmount || 0), 0);
  const totalFilteredCollected = filteredRows.reduce((s, r) => s + (r.totalCollected || 0), 0);
  const normalCount = filteredRows.filter((r) => !r.isOTS).length;
  const otsCount = filteredRows.filter((r) => r.isOTS).length;

  const selectedBranchName = selectedBranchId === 'all'
    ? 'सर्व शाखा (एकत्रित)'
    : branches.find((b) => String(b.branchID) === String(selectedBranchId))?.branchName || '';

  useEffect(() => {
    if (!reportData) return;
    let active = true;
    const renderPdf = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const { format, orientation } = parsePaperPreset(paperPreset);
        const makeCells = (r: ClosedLoanReportRow, sr: number) => {
          const acc = r.legacyAccountNumber ? `${r.loanAccountNo} [${r.legacyAccountNumber}]` : r.loanAccountNo;
          return [
            dig(sr),
            dig(acc),
            r.borrowerName || '-',
            dig(r.disbursementDateDisplay || formatDateDmy(r.disbursementDate)),
            dig(r.closedDateDisplay || formatDateDmy(r.closedDate)),
            fmtCurrency(r.sanctionedAmount, isMarathiDigits),
            fmtCurrency(r.principalPaid, isMarathiDigits),
            fmtCurrency(r.interestPaid, isMarathiDigits),
            fmtCurrency(r.penaltyInterestPaid, isMarathiDigits),
            fmtCurrency(r.waivedAmount, isMarathiDigits),
            fmtCurrency(r.totalCollected, isMarathiDigits),
            r.isOTS ? 'OTS' : 'नियमित'
          ];
        };

        const pdfRows: any[] = [];
        let sr = 1;
        if (displayMode === 'grouped' && reportData.schemeGroups?.length) {
          reportData.schemeGroups.forEach((grp) => {
            const matched = grp.accounts.filter(matchesSearch);
            if (matched.length === 0) return;
            pdfRows.push({ rowKind: 'group-header', groupTitle: `${grp.loanType} (${dig(matched.length)} खाती)`, cells: [] });
            matched.forEach((r) => pdfRows.push({ rowKind: 'data', cells: makeCells(r, sr++) }));
            pdfRows.push({
              rowKind: 'subtotal',
              cells: [
                '', '', '', '', 'गट एकूण :',
                fmtCurrency(matched.reduce((s, a) => s + (a.sanctionedAmount || 0), 0), isMarathiDigits),
                fmtCurrency(matched.reduce((s, a) => s + (a.principalPaid || 0), 0), isMarathiDigits),
                fmtCurrency(matched.reduce((s, a) => s + (a.interestPaid || 0), 0), isMarathiDigits),
                fmtCurrency(matched.reduce((s, a) => s + (a.penaltyInterestPaid || 0), 0), isMarathiDigits),
                fmtCurrency(matched.reduce((s, a) => s + (a.waivedAmount || 0), 0), isMarathiDigits),
                fmtCurrency(matched.reduce((s, a) => s + (a.totalCollected || 0), 0), isMarathiDigits),
                ''
              ]
            });
          });
        } else {
          filteredRows.forEach((r) => pdfRows.push({ rowKind: 'data', cells: makeCells(r, sr++) }));
        }

        if (filteredRows.length > 0) {
          pdfRows.push({
            rowKind: 'grand-total',
            cells: [
              '', '', '', '', 'एकूण बेरीज :',
              fmtCurrency(totalFilteredSanctioned, isMarathiDigits),
              fmtCurrency(totalFilteredPrincipalPaid, isMarathiDigits),
              fmtCurrency(totalFilteredInterestPaid, isMarathiDigits),
              fmtCurrency(totalFilteredPenaltyPaid, isMarathiDigits),
              fmtCurrency(totalFilteredWaived, isMarathiDigits),
              fmtCurrency(totalFilteredCollected, isMarathiDigits),
              ''
            ]
          });
        }

        const periodText = allDates ? 'सर्व तारखा' : `${dig(formatDateDmy(fromDate))} ते ${dig(formatDateDmy(toDate))}`;
        const payload = {
          sansthaName: sansthaInfo?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(sansthaInfo),
          regNo: dig(sansthaInfo?.registrationNo || '-'),
          regDate: sansthaInfo?.registrationDate ? dig(formatDateDmy(sansthaInfo.registrationDate)) : '-',
          branchName: selectedBranchName || 'सर्व शाखा',
          reportTitle: 'बंद झालेले कर्ज खाते अहवाल (CLOSED LOANS)',
          leftMetaLabel: 'प्रकार',
          leftMetaValue: closureType === 'All' ? 'सर्व (Normal + OTS)' : closureType,
          rightMetaLabel: 'कालावधी',
          rightMetaValue: periodText,
          filePrefix: 'ClosedLoans',
          kpis: [
            { label: 'एकूण बंद खाती', value: `${dig(filteredRows.length)} (${dig(normalCount)} / OTS: ${dig(otsCount)})` },
            { label: 'एकूण मंजूर रक्कम', value: `₹ ${fmtCurrency(totalFilteredSanctioned, isMarathiDigits)}` },
            { label: 'एकूण सूट / OTS माफ', value: `₹ ${fmtCurrency(totalFilteredWaived, isMarathiDigits)}` },
            { label: 'एकूण वसूल रक्कम', value: `₹ ${fmtCurrency(totalFilteredCollected, isMarathiDigits)}` }
          ],
          columns: [
            { header: 'अ.क्र.', widthWeight: 0.45, align: 'center', isNumeric: true },
            { header: 'खाते क्र.', widthWeight: 1.25, align: 'center', isNumeric: true },
            { header: 'कर्जदाराचे नाव', widthWeight: 1.95, align: 'left', isNumeric: false },
            { header: 'वाटप दि.', widthWeight: 0.9, align: 'center', isNumeric: true },
            { header: 'बंद दि.', widthWeight: 0.9, align: 'center', isNumeric: true },
            { header: 'मंजूर ₹', widthWeight: 0.95, align: 'right', isNumeric: true },
            { header: 'मुद्दल ₹', widthWeight: 0.95, align: 'right', isNumeric: true },
            { header: 'व्याज ₹', widthWeight: 0.9, align: 'right', isNumeric: true },
            { header: 'दंड व्याज ₹', widthWeight: 0.85, align: 'right', isNumeric: true },
            { header: 'सूट/OTS ₹', widthWeight: 0.85, align: 'right', isNumeric: true },
            { header: 'एकूण वसूल ₹', widthWeight: 1.0, align: 'right', isNumeric: true },
            { header: 'स्थिती', widthWeight: 0.78, align: 'center', isNumeric: false }
          ],
          rows: pdfRows,
          emptyMessage: 'निवडलेल्या अटीनुसार बंद झालेली कर्ज खाती आढळली नाहीत.',
          closingBannerText: `एकूण बंद खाती : ${dig(filteredRows.length)} (नियमित: ${dig(normalCount)} | OTS: ${dig(otsCount)})  |  एकूण वसूल : ₹ ${fmtCurrency(totalFilteredCollected, isMarathiDigits)}`,
          signatureMode: '3-tier',
          footerLeftText: `बंद कर्ज खाते अहवाल | ${periodText}`,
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
        setFilename(`ClosedLoans_${format}_${orientTag}_${toDate}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setError(err.message);
          toast.error(err.message);
        } else {
          setError(err?.message || 'बंद कर्ज PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };
    renderPdf();
    return () => { active = false; };
  }, [reportData, filteredRows, displayMode, digitMode, paperPreset, sansthaInfo, selectedBranchName, closureType, allDates]);

  const handleExportExcel = () => {
    if (!filteredRows || filteredRows.length === 0) {
      toast.error('एक्सपोर्ट करण्यासाठी कोणताही डेटा उपलब्ध नाही.');
      return;
    }
    const rowsForExport = filteredRows.map((r, idx) => ({
      'अनु.क्र.': idx + 1,
      'कर्ज प्रकार': r.loanType,
      'कर्ज खाते नं.': r.legacyAccountNumber ? `${r.loanAccountNo} (जुना: ${r.legacyAccountNumber})` : r.loanAccountNo,
      'सभासद / CIF क्र.': r.memberCode || r.cifNo || '-',
      'कर्जदाराचे नाव': r.borrowerName,
      'मोबाईल क्र.': r.mobileNo || '-',
      'वाटप दिनांक': r.disbursementDateDisplay || formatDateDmy(r.disbursementDate),
      'बंद दिनांक': r.closedDateDisplay || formatDateDmy(r.closedDate),
      'व्याजदर (%)': r.interestRate,
      'मंजूर रक्कम (₹)': r.sanctionedAmount,
      'मुद्दल वसूल (₹)': r.principalPaid,
      'व्याज वसूल (₹)': r.interestPaid,
      'दंड व्याज वसूल (₹)': r.penaltyInterestPaid,
      'सूट / OTS माफ (₹)': r.waivedAmount,
      'एकूण वसूल (₹)': r.totalCollected,
      'शेवटची पावती क्र.': r.lastReceiptNo || '-',
      'स्थिती': r.isOTS ? 'OTS' : 'नियमित'
    }));
    const ws = XLSX.utils.json_to_sheet(rowsForExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Closed_Loans');
    XLSX.writeFile(wb, `Closed_Loan_Report_${toDate}.xlsx`);
  };

  const toolbarControls = (
    <>
      <select
        value={selectedBranchId}
        disabled={!isHOUser}
        onChange={(e) => setSelectedBranchId(e.target.value)}
        className="h-6 border border-white/40 rounded px-1.5 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-28 disabled:bg-slate-100 disabled:text-slate-600 shrink-0"
      >
        {isHOUser && <option value="all">सर्व शाखा</option>}
        {(isHOUser || !lockedBranchId ? branches : branches.filter((b) => Number(b.branchID) === Number(lockedBranchId))).map((b) => (
          <option key={b.branchID} value={String(b.branchID)}>{b.branchName}</option>
        ))}
      </select>

      <label className="flex items-center gap-1 text-[11px] font-semibold text-white cursor-pointer shrink-0">
        <input type="checkbox" checked={allDates} onChange={(e) => setAllDates(e.target.checked)} className="accent-amber-300" />
        <span>सर्व तारखा</span>
      </label>

      {!allDates && (
        <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1 h-6 shrink-0">
          <CbsDateInput maxToday value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[88px]" />
          <span className="text-[10px] text-slate-500 font-bold">ते</span>
          <CbsDateInput maxToday value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[88px]" />
        </div>
      )}

      <select
        value={selectedLoanRateId}
        onChange={(e) => setSelectedLoanRateId(e.target.value)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-24 shrink-0"
      >
        <option value="all">सर्व योजना</option>
        {loanRates.map((lr) => <option key={lr.loanRateID} value={String(lr.loanRateID)}>{lr.shortName || lr.loanType}</option>)}
      </select>

      <select
        value={closureType}
        onChange={(e) => setClosureType(e.target.value)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="All">सर्व</option>
        <option value="Normal">नियमित</option>
        <option value="OTS">OTS</option>
      </select>

      <select
        value={displayMode}
        onChange={(e) => setDisplayMode(e.target.value as 'grouped' | 'flat')}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="grouped">गटवार</option>
        <option value="flat">सलग</option>
      </select>

      <select
        value={digitMode}
        onChange={(e) => setDigitMode(e.target.value as 'marathi' | 'english')}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="marathi">मराठी</option>
        <option value="english">123</option>
      </select>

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
      title="बंद कर्ज खाते अहवाल"
      pdfUrl={pdfUrl}
      filename={filename}
      loading={isLoading}
      loadingText="बंद कर्ज खाते QuestPDF तयार होत आहे..."
      error={error}
      onView={loadReport}
      onExportExcel={handleExportExcel}
      hasData={filteredRows.length > 0}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
