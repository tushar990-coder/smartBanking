import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { useAuth, useBusinessDate } from '../context/AuthContext';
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

export interface LoanOutstandingReportProps {
  onClose?: () => void;
}

interface SansthaDetails {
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

interface Branch {
  branchID: number;
  branchName: string;
}

interface LoanRate {
  loanRateID: number;
  loanType: string;
  shortName?: string;
}

export interface LoanOutstandingReportRow {
  srNo: number;
  loanAccountID: number;
  loanRateID: number;
  loanType: string;
  loanAccountNo: string;
  legacyAccountNumber?: string;
  borrowerName: string;
  memberCode: string;
  disbursementDate: string | null;
  disbursementDateDisplay: string;
  sanctionedAmount: number;
  outstandingAmount: number;
  principalPaid?: number;
  interestPaid?: number;
  penaltyInterestPaid?: number;
  interestRate: number;
  status: string;
}

export interface LoanOutstandingSchemeGroup {
  loanRateID: number;
  loanType: string;
  accountCount: number;
  totalSanctionedAmount: number;
  totalOutstandingAmount: number;
  totalPrincipalPaid?: number;
  totalInterestPaid?: number;
  totalPenaltyInterestPaid?: number;
  accounts: LoanOutstandingReportRow[];
}

export interface LoanOutstandingReportResponse {
  sansthaInfo?: SansthaDetails;
  asOnDate: string;
  asOnDateDisplay: string;
  selectedLoanRateId?: number | null;
  selectedLoanTypeName: string;
  totalAccounts: number;
  grandTotalSanctionedAmount: number;
  grandTotalOutstandingAmount: number;
  grandTotalPrincipalPaid?: number;
  grandTotalInterestPaid?: number;
  grandTotalPenaltyInterestPaid?: number;
  rows: LoanOutstandingReportRow[];
  schemeGroups: LoanOutstandingSchemeGroup[];
}

export const toMarathiDigits = (val: string | number | null | undefined): string => {
  if (val === null || val === undefined) return '';
  const marathiDigits = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
  return String(val).replace(/[0-9]/g, (d) => marathiDigits[parseInt(d, 10)]);
};

const fmtCurrency = (n: number | null | undefined, isMarathi = false) => {
  const formatted = (n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return isMarathi ? toMarathiDigits(formatted) : formatted;
};

export default function LoanOutstandingReport({ onClose }: LoanOutstandingReportProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const businessDate = useBusinessDate();

  const [asOnDate, setAsOnDate] = useState<string>(businessDate);
  const [selectedLoanRateId, setSelectedLoanRateId] = useState<string>('all');
  const [selectedBranchId, setSelectedBranchId] = useState<string>(() => {
    const eff = getEffectiveBranchId(user, globalBranchId);
    return eff === null ? 'all' : String(eff);
  });
  const [includeZeroBalance, setIncludeZeroBalance] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [displayMode, setDisplayMode] = useState<'grouped' | 'flat'>('grouped');
  const [digitMode, setDigitMode] = useState<'marathi' | 'english'>('marathi');
  const [reportFormat, setReportFormat] = useState<'format2' | 'format1'>('format2');
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');

  const [loanRates, setLoanRates] = useState<LoanRate[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [sansthaInfo, setSansthaInfo] = useState<SansthaDetails | null>(null);
  const [reportData, setReportData] = useState<LoanOutstandingReportResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('LoanOutstanding.pdf');

  const pdfUrlRef = useRef<string | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (businessDate) setAsOnDate(businessDate);
  }, [businessDate]);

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
        const sData = Array.isArray(sansthaRes.value.data) ? sansthaRes.value.data[0] : sansthaRes.value.data;
        setSansthaInfo(sData || null);
      }
    });
    return () => { isMountedRef.current = false; };
  }, []);

  const loadReport = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params: any = { asOnDate, includeZeroBalance };
      if (selectedLoanRateId && selectedLoanRateId !== 'all') params.loanRateId = parseInt(selectedLoanRateId, 10);
      if (selectedBranchId && selectedBranchId !== 'all') params.branchId = parseInt(selectedBranchId, 10);

      const res = await axios.get<LoanOutstandingReportResponse>('/api/Reports/LoanOutstandingReport', {
        params,
        headers: getPdfAuthHeaders(user?.token)
      });
      if (isMountedRef.current) {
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
        setError(err?.response?.data?.message || 'कर्ज येणे बाकी अहवाल लोड करताना त्रुटी आली.');
      }
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadReport();
  }, [asOnDate, selectedLoanRateId, selectedBranchId, includeZeroBalance]);

  const isMarathiDigits = digitMode === 'marathi';
  const dig = (val: string | number) => (isMarathiDigits ? toMarathiDigits(val) : String(val));

  const filteredRows = useMemo(() => {
    const allRows = reportData?.rows || [];
    if (!searchTerm.trim()) return allRows;
    const term = searchTerm.toLowerCase().trim();
    return allRows.filter((r) =>
      (r.loanAccountNo || '').toLowerCase().includes(term) ||
      (r.legacyAccountNumber || '').toLowerCase().includes(term) ||
      (r.borrowerName || '').toLowerCase().includes(term) ||
      (r.loanType || '').toLowerCase().includes(term) ||
      (r.memberCode || '').toLowerCase().includes(term)
    );
  }, [reportData, searchTerm]);

  const totalFilteredSanctioned = filteredRows.reduce((s, r) => s + (r.sanctionedAmount || 0), 0);
  const totalFilteredPrincipalPaid = filteredRows.reduce((s, r) => s + (r.principalPaid || 0), 0);
  const totalFilteredInterestPaid = filteredRows.reduce((s, r) => s + (r.interestPaid || 0), 0);
  const totalFilteredPenaltyPaid = filteredRows.reduce((s, r) => s + (r.penaltyInterestPaid || 0), 0);
  const totalFilteredOutstanding = filteredRows.reduce((s, r) => s + (r.outstandingAmount || 0), 0);

  const currentSchemeName = selectedLoanRateId === 'all'
    ? 'सर्व कर्ज प्रकार'
    : (loanRates.find((lr) => String(lr.loanRateID) === String(selectedLoanRateId))?.shortName ||
       loanRates.find((lr) => String(lr.loanRateID) === String(selectedLoanRateId))?.loanType || 'कर्ज प्रकार');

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
        const isFmt2 = reportFormat === 'format2';
        const columns = isFmt2
          ? [
              { header: 'अ.क्र.', widthWeight: 0.48, align: 'center', isNumeric: true },
              { header: 'कर्ज प्रकार', widthWeight: 1.25, align: 'left', isNumeric: false },
              { header: 'कर्ज खाते क्र.', widthWeight: 1.4, align: 'center', isNumeric: true },
              { header: 'कर्जदाराचे नाव', widthWeight: 2.1, align: 'left', isNumeric: false },
              { header: 'कर्ज दिनांक', widthWeight: 0.95, align: 'center', isNumeric: true },
              { header: 'कर्ज रक्कम ₹', widthWeight: 1.1, align: 'right', isNumeric: true },
              { header: 'मुद्दल जमा ₹', widthWeight: 1.05, align: 'right', isNumeric: true },
              { header: 'व्याज जमा ₹', widthWeight: 1.0, align: 'right', isNumeric: true },
              { header: 'दंड व्याज ₹', widthWeight: 0.9, align: 'right', isNumeric: true },
              { header: 'येणे बाकी ₹', widthWeight: 1.15, align: 'right', isNumeric: true }
            ]
          : [
              { header: 'अ.क्र.', widthWeight: 0.5, align: 'center', isNumeric: true },
              { header: 'कर्ज प्रकार', widthWeight: 1.5, align: 'left', isNumeric: false },
              { header: 'कर्ज खाते क्र.', widthWeight: 1.6, align: 'center', isNumeric: true },
              { header: 'कर्जदाराचे नाव', widthWeight: 2.5, align: 'left', isNumeric: false },
              { header: 'कर्ज दिनांक', widthWeight: 1.1, align: 'center', isNumeric: true },
              { header: 'कर्ज रक्कम ₹', widthWeight: 1.35, align: 'right', isNumeric: true },
              { header: 'येणे बाकी ₹', widthWeight: 1.35, align: 'right', isNumeric: true }
            ];

        const makeRowCells = (r: LoanOutstandingReportRow, sr: number) => {
          const acc = r.legacyAccountNumber ? `${r.loanAccountNo} [${r.legacyAccountNumber}]` : r.loanAccountNo;
          const dt = r.disbursementDateDisplay || formatDateDmy(r.disbursementDate);
          if (isFmt2) {
            return [
              dig(sr), r.loanType || '-', dig(acc), r.borrowerName || '-', dig(dt),
              fmtCurrency(r.sanctionedAmount, isMarathiDigits),
              fmtCurrency(r.principalPaid, isMarathiDigits),
              fmtCurrency(r.interestPaid, isMarathiDigits),
              fmtCurrency(r.penaltyInterestPaid, isMarathiDigits),
              fmtCurrency(r.outstandingAmount, isMarathiDigits)
            ];
          }
          return [
            dig(sr), r.loanType || '-', dig(acc), r.borrowerName || '-', dig(dt),
            fmtCurrency(r.sanctionedAmount, isMarathiDigits),
            fmtCurrency(r.outstandingAmount, isMarathiDigits)
          ];
        };

        const pdfRows: any[] = [];
        let sr = 1;

        if (displayMode === 'grouped' && reportData.schemeGroups?.length) {
          const q = searchTerm.toLowerCase().trim();
          reportData.schemeGroups.forEach((grp) => {
            const matched = !q
              ? grp.accounts
              : grp.accounts.filter((r) =>
                  (r.loanAccountNo || '').toLowerCase().includes(q) ||
                  (r.legacyAccountNumber || '').toLowerCase().includes(q) ||
                  (r.borrowerName || '').toLowerCase().includes(q) ||
                  (r.loanType || '').toLowerCase().includes(q) ||
                  (r.memberCode || '').toLowerCase().includes(q)
                );
            if (matched.length === 0) return;
            pdfRows.push({ rowKind: 'group-header', groupTitle: `${grp.loanType} (${dig(matched.length)} खाती)`, cells: [] });
            matched.forEach((r) => pdfRows.push({ rowKind: 'data', cells: makeRowCells(r, sr++) }));
            pdfRows.push({
              rowKind: 'subtotal',
              cells: isFmt2
                ? [
                    '', '', '', '', 'गट एकूण :',
                    fmtCurrency(matched.reduce((s, a) => s + (a.sanctionedAmount || 0), 0), isMarathiDigits),
                    fmtCurrency(matched.reduce((s, a) => s + (a.principalPaid || 0), 0), isMarathiDigits),
                    fmtCurrency(matched.reduce((s, a) => s + (a.interestPaid || 0), 0), isMarathiDigits),
                    fmtCurrency(matched.reduce((s, a) => s + (a.penaltyInterestPaid || 0), 0), isMarathiDigits),
                    fmtCurrency(matched.reduce((s, a) => s + (a.outstandingAmount || 0), 0), isMarathiDigits)
                  ]
                : [
                    '', '', '', '', 'गट एकूण :',
                    fmtCurrency(matched.reduce((s, a) => s + (a.sanctionedAmount || 0), 0), isMarathiDigits),
                    fmtCurrency(matched.reduce((s, a) => s + (a.outstandingAmount || 0), 0), isMarathiDigits)
                  ]
            });
          });
        } else {
          filteredRows.forEach((r) => pdfRows.push({ rowKind: 'data', cells: makeRowCells(r, sr++) }));
        }

        if (filteredRows.length > 0) {
          pdfRows.push({
            rowKind: 'grand-total',
            cells: isFmt2
              ? [
                  '', '', '', '', 'एकूण बेरीज :',
                  fmtCurrency(totalFilteredSanctioned, isMarathiDigits),
                  fmtCurrency(totalFilteredPrincipalPaid, isMarathiDigits),
                  fmtCurrency(totalFilteredInterestPaid, isMarathiDigits),
                  fmtCurrency(totalFilteredPenaltyPaid, isMarathiDigits),
                  fmtCurrency(totalFilteredOutstanding, isMarathiDigits)
                ]
              : [
                  '', '', '', '', 'एकूण बेरीज :',
                  fmtCurrency(totalFilteredSanctioned, isMarathiDigits),
                  fmtCurrency(totalFilteredOutstanding, isMarathiDigits)
                ]
          });
        }

        const asOnDisplay = dig(formatDateDmy(asOnDate));
        const payload = {
          sansthaName: sansthaInfo?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(sansthaInfo),
          regNo: dig(sansthaInfo?.registrationNo || '-'),
          regDate: sansthaInfo?.registrationDate ? dig(formatDateDmy(sansthaInfo.registrationDate)) : '-',
          branchName: selectedBranchName || 'सर्व शाखा',
          reportTitle: 'कर्ज येणे बाकी व जनरल अहवाल (LOAN OUTSTANDING)',
          leftMetaLabel: 'योजना',
          leftMetaValue: currentSchemeName,
          rightMetaLabel: 'अखेर दिनांक',
          rightMetaValue: asOnDisplay,
          filePrefix: 'LoanOutstanding',
          kpis: [
            { label: 'एकूण खाती', value: dig(filteredRows.length) },
            { label: 'एकूण वाटप रक्कम', value: `₹ ${fmtCurrency(totalFilteredSanctioned, isMarathiDigits)}` },
            { label: 'एकूण मुद्दल जमा', value: `₹ ${fmtCurrency(totalFilteredPrincipalPaid, isMarathiDigits)}` },
            { label: 'एकूण येणे बाकी', value: `₹ ${fmtCurrency(totalFilteredOutstanding, isMarathiDigits)}` }
          ],
          columns,
          rows: pdfRows,
          emptyMessage: 'निवडलेल्या अटीनुसार कर्ज येणे बाकी खाती आढळली नाहीत.',
          closingBannerText: `एकूण खाती : ${dig(filteredRows.length)}  |  एकूण वाटप : ₹ ${fmtCurrency(totalFilteredSanctioned, isMarathiDigits)}  |  एकूण येणे बाकी : ₹ ${fmtCurrency(totalFilteredOutstanding, isMarathiDigits)}`,
          signatureMode: '3-tier',
          footerLeftText: `कर्ज येणे बाकी अहवाल | दिनांक ${asOnDisplay} अखेर`,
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
        setFilename(`LoanOutstanding_${format}_${orientTag}_${asOnDate}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setError(err.message);
          toast.error(err.message);
        } else {
          setError(err?.message || 'कर्ज येणे बाकी PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };
    renderPdf();
    return () => { active = false; };
  }, [reportData, filteredRows, reportFormat, displayMode, digitMode, paperPreset, sansthaInfo, selectedBranchName, currentSchemeName]);

  const handleExportExcel = () => {
    if (!filteredRows || filteredRows.length === 0) {
      toast.error('एक्सपोर्ट करण्यासाठी कोणताही डेटा उपलब्ध नाही.');
      return;
    }
    const rowsForExport: any[] = reportFormat === 'format2'
      ? filteredRows.map((r, idx) => ({
          'अनु.क्र.': idx + 1,
          'कर्ज प्रकार': r.loanType,
          'कर्ज खाते नं.': r.legacyAccountNumber ? `${r.loanAccountNo} (जुना: ${r.legacyAccountNumber})` : r.loanAccountNo,
          'कर्जदाराचे नाव': r.borrowerName,
          'कर्ज दिनांक': r.disbursementDateDisplay || formatDateDmy(r.disbursementDate),
          'कर्ज रक्कम': r.sanctionedAmount,
          'आज अखेर मुद्दल जमा': r.principalPaid || 0,
          'आज अखेर व्याज जमा': r.interestPaid || 0,
          'दंड व्याज जमा': r.penaltyInterestPaid || 0,
          'शिल्लक रक्कम': r.outstandingAmount
        }))
      : filteredRows.map((r, idx) => ({
          'अनु. क्र.': idx + 1,
          'कर्ज प्रकार': r.loanType,
          'कर्ज नं.': r.legacyAccountNumber ? `${r.loanAccountNo} (जुना: ${r.legacyAccountNumber})` : r.loanAccountNo,
          'कर्जदाराचे नाव': r.borrowerName,
          'कर्ज दिनांक': r.disbursementDateDisplay || formatDateDmy(r.disbursementDate),
          'कर्ज रक्कम (वाटप)': r.sanctionedAmount,
          'येणे बाकी': r.outstandingAmount
        }));
    const ws = XLSX.utils.json_to_sheet(rowsForExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Loan_Outstanding');
    XLSX.writeFile(wb, `Loan_Outstanding_${asOnDate}.xlsx`);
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

      <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1 h-6 shrink-0">
        <CbsDateInput maxToday value={asOnDate} onChange={(e) => setAsOnDate(e.target.value)} className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[90px]" />
      </div>

      <select
        value={selectedLoanRateId}
        onChange={(e) => setSelectedLoanRateId(e.target.value)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-28 shrink-0"
      >
        <option value="all">सर्व योजना</option>
        {loanRates.map((lr) => <option key={lr.loanRateID} value={String(lr.loanRateID)}>{lr.shortName || lr.loanType}</option>)}
      </select>

      <select
        value={reportFormat}
        onChange={(e) => setReportFormat(e.target.value as 'format2' | 'format1')}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="format2">तपशीलवार</option>
        <option value="format1">संक्षिप्त</option>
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

      <label className="flex items-center gap-1 text-[11px] font-semibold text-white cursor-pointer shrink-0">
        <input type="checkbox" checked={includeZeroBalance} onChange={(e) => setIncludeZeroBalance(e.target.checked)} className="accent-amber-300" />
        <span>शून्य</span>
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
      title="कर्ज येणे बाकी अहवाल"
      pdfUrl={pdfUrl}
      filename={filename}
      loading={isLoading}
      loadingText="कर्ज येणे बाकी QuestPDF तयार होत आहे..."
      error={error}
      onView={loadReport}
      onExportExcel={handleExportExcel}
      hasData={filteredRows.length > 0}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
