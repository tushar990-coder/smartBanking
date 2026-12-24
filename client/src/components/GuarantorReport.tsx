import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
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

export interface GuarantorReportProps {
  onClose?: () => void;
}

interface LoanDetail {
  loanAccountID?: number;
  loanAccountNo?: string;
  legacyAccountNumber?: string;
  borrowerName: string;
  borrowerCode?: string;
  loanType: string;
  disbursementDate?: string;
  disbursementDateDisplay?: string;
  sanctionedAmount?: number;
  principalBalance?: number;
  interestBalance?: number;
  currentBalance?: number;
  guarantorType: string;
  isBorrowerOverdue?: boolean;
  status: string;
}

interface GuarantorRow {
  guarantorMemberID: number;
  guarantorName: string;
  guarantorCode: string;
  cifNo: string;
  mobileNo: string;
  guarantorShares?: number;
  guarantorSavings?: number;
  ownLoansCount?: number;
  ownLoansBalance?: number;
  hasOverdueOwnLoan?: boolean;
  auditStatus?: string;
  activeGuaranteedLoansCount: number;
  totalGuaranteedSanctionedAmount: number;
  totalGuaranteedPrincipalBalance?: number;
  totalGuaranteedInterestBalance?: number;
  totalGuaranteedCurrentBalance: number;
  activeLoans: LoanDetail[];
}

const fmtAmt = (val?: number | null) =>
  Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function GuarantorReport({ onClose }: GuarantorReportProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);

  const [guarantors, setGuarantors] = useState<GuarantorRow[]>([]);
  const [sansthaInfo, setSansthaInfo] = useState<any>(null);
  const [members, setMembers] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [asOnDateDisplay, setAsOnDateDisplay] = useState<string>(new Date().toLocaleDateString('en-GB'));
  const [selectedBranchId, setSelectedBranchId] = useState<string>(() => {
    const eff = getEffectiveBranchId(user, globalBranchId);
    return eff === null ? 'all' : String(eff);
  });
  const [selectedMemberId, setSelectedMemberId] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [auditFilter, setAuditFilter] = useState<'all' | 'excess' | 'own_loan' | 'defaulter'>('all');
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('GuarantorReport.pdf');
  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    const headers = getPdfAuthHeaders(user?.token);
    axios.get('/api/SansthaDetails', { headers })
      .then((res) => {
        if (res.data) setSansthaInfo(Array.isArray(res.data) ? res.data[0] : res.data);
      })
      .catch(() => {});
    axios.get('/api/Branches', { headers }).then((res) => setBranches(res.data || [])).catch(() => {});
    axios.get('/api/Members?ignoreSessionCutoff=true', { headers }).then((res) => setMembers(res.data || [])).catch(() => {});
  }, []);

  const fetchReport = async () => {
    setLoading(true);
    setError(null);
    try {
      const params: any = {};
      if (selectedMemberId) params.memberId = Number(selectedMemberId);
      if (selectedBranchId && selectedBranchId !== 'all') params.branchId = Number(selectedBranchId);
      const res = await axios.get('/api/Reports/GuarantorReport', {
        params,
        headers: getPdfAuthHeaders(user?.token)
      });
      setGuarantors(res.data?.guarantors || []);
      if (res.data?.sansthaInfo) setSansthaInfo(res.data.sansthaInfo);
      if (res.data?.asOnDateDisplay) setAsOnDateDisplay(res.data.asOnDateDisplay);
    } catch (err: any) {
      if (err instanceof UnauthorizedPdfError || err?.response?.status === 401) {
        const msg = 'सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.';
        setError(msg);
        toast.error(msg);
      } else {
        setError(err?.response?.data?.message || 'जामीनदार अहवाल लोड करताना त्रुटी आली.');
      }
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReport();
  }, [selectedBranchId, selectedMemberId]);

  const displayGuarantors = useMemo(() => guarantors.filter((g) => {
    if (auditFilter === 'excess' && g.activeGuaranteedLoansCount <= 2) return false;
    if (auditFilter === 'own_loan' && (!g.ownLoansCount || g.ownLoansCount === 0)) return false;
    if (auditFilter === 'defaulter' && !g.hasOverdueOwnLoan) return false;
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase().trim();
    return (
      (g.guarantorName || '').toLowerCase().includes(term) ||
      (g.guarantorCode || '').toLowerCase().includes(term) ||
      (g.cifNo || '').toLowerCase().includes(term) ||
      (g.mobileNo || '').includes(term) ||
      (g.activeLoans || []).some((l) =>
        (l.loanAccountNo || '').toLowerCase().includes(term) ||
        (l.borrowerName || '').toLowerCase().includes(term)
      )
    );
  }), [guarantors, auditFilter, searchTerm]);

  const totalGuaranteedLoans = displayGuarantors.reduce((s, g) => s + (g.activeGuaranteedLoansCount || 0), 0);
  const totalSanctioned = displayGuarantors.reduce((s, g) => s + (g.totalGuaranteedSanctionedAmount || 0), 0);
  const totalPrincipal = displayGuarantors.reduce((s, g) => s + (g.totalGuaranteedPrincipalBalance || 0), 0);
  const totalInterest = displayGuarantors.reduce((s, g) => s + (g.totalGuaranteedInterestBalance || 0), 0);
  const selectedBranchName = selectedBranchId === 'all'
    ? 'सर्व शाखा (एकत्रित)'
    : branches.find((b) => String(b.branchID) === String(selectedBranchId))?.branchName || '';

  useEffect(() => {
    let active = true;
    const renderPdf = async () => {
      setLoading(true);
      setError(null);
      try {
        const { format, orientation } = parsePaperPreset(paperPreset);
        const pdfRows: any[] = [];
        let sr = 1;
        displayGuarantors.forEach((g) => {
          const loans = g.activeLoans || [];
          const gLabel = `${g.guarantorName} (${g.guarantorCode || g.cifNo || '-'})`;
          if (loans.length === 0) {
            pdfRows.push({
              rowKind: 'data',
              cells: [String(sr++), gLabel, fmtAmt(g.ownLoansBalance), '-', '-', '-', '0.00', '0.00', '0.00', g.auditStatus || 'नियमित']
            });
          } else {
            loans.forEach((l, idx) => {
              const acc = l.legacyAccountNumber ? `${l.loanAccountNo} [${l.legacyAccountNumber}]` : (l.loanAccountNo || '-');
              pdfRows.push({
                rowKind: 'data',
                cells: [
                  idx === 0 ? String(sr++) : '',
                  idx === 0 ? gLabel : '',
                  idx === 0 ? fmtAmt(g.ownLoansBalance) : '',
                  l.borrowerName || '-',
                  acc,
                  l.loanType || '-',
                  fmtAmt(l.sanctionedAmount),
                  fmtAmt(l.principalBalance),
                  fmtAmt(l.interestBalance),
                  idx === 0 ? (g.auditStatus || 'नियमित') : (l.isBorrowerOverdue ? 'थकीत' : 'चालू')
                ]
              });
            });
          }
        });

        if (displayGuarantors.length > 0) {
          pdfRows.push({
            rowKind: 'grand-total',
            cells: ['', `एकूण जामीनदार : ${displayGuarantors.length}`, '', '', `कर्ज : ${totalGuaranteedLoans}`, 'एकूण बेरीज :', fmtAmt(totalSanctioned), fmtAmt(totalPrincipal), fmtAmt(totalInterest), '']
          });
        }

        const payload = {
          sansthaName: sansthaInfo?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(sansthaInfo),
          regNo: sansthaInfo?.registrationNo || '-',
          regDate: sansthaInfo?.registrationDate ? formatDateDmy(sansthaInfo.registrationDate) : '-',
          branchName: selectedBranchName || 'सर्व शाखा',
          reportTitle: 'सभासद जामीनदार अहवाल (GUARANTOR REPORT)',
          leftMetaLabel: 'फिल्टर',
          leftMetaValue: auditFilter === 'all' ? 'सर्व जामीनदार' : auditFilter,
          rightMetaLabel: 'अखेर दिनांक',
          rightMetaValue: asOnDateDisplay,
          filePrefix: 'GuarantorReport',
          kpis: [
            { label: 'एकूण जामीनदार', value: String(displayGuarantors.length) },
            { label: 'जामीन दिलेली कर्जे', value: String(totalGuaranteedLoans) },
            { label: 'एकूण मंजूर जबाबदारी', value: `₹ ${fmtAmt(totalSanctioned)}` },
            { label: 'एकूण मुद्दल + व्याज बाकी', value: `₹ ${fmtAmt(totalPrincipal + totalInterest)}` }
          ],
          columns: [
            { header: 'अ.क्र.', widthWeight: 0.45, align: 'center', isNumeric: true },
            { header: 'जामीनदाराचे नाव व कोड', widthWeight: 2.0, align: 'left', isNumeric: false },
            { header: 'स्वतःचे कर्ज ₹', widthWeight: 0.95, align: 'right', isNumeric: true },
            { header: 'मुख्य कर्जदार', widthWeight: 1.75, align: 'left', isNumeric: false },
            { header: 'कर्ज खाते क्र.', widthWeight: 1.25, align: 'center', isNumeric: true },
            { header: 'योजना', widthWeight: 1.15, align: 'left', isNumeric: false },
            { header: 'मंजूर ₹', widthWeight: 0.95, align: 'right', isNumeric: true },
            { header: 'मुद्दल बाकी ₹', widthWeight: 0.95, align: 'right', isNumeric: true },
            { header: 'व्याज बाकी ₹', widthWeight: 0.85, align: 'right', isNumeric: true },
            { header: 'स्थिती / शेरा', widthWeight: 1.0, align: 'center', isNumeric: false }
          ],
          rows: pdfRows,
          emptyMessage: 'निवडलेल्या अटीनुसार जामीनदार माहिती आढळली नाही.',
          closingBannerText: `एकूण जामीनदार : ${displayGuarantors.length}  |  जामीन कर्जे : ${totalGuaranteedLoans}  |  एकूण जबाबदारी : ₹ ${fmtAmt(totalPrincipal + totalInterest)}`,
          signatureMode: '3-tier',
          footerLeftText: `सभासद जामीनदार अहवाल | दिनांक ${asOnDateDisplay} अखेर`,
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
        setFilename(`GuarantorReport_${format}_${orientTag}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setError(err.message);
          toast.error(err.message);
        } else {
          setError(err?.message || 'जामीनदार PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    renderPdf();
    return () => { active = false; };
  }, [displayGuarantors, paperPreset, sansthaInfo, selectedBranchName, auditFilter, asOnDateDisplay]);

  const handleExportExcel = () => {
    if (displayGuarantors.length === 0) {
      toast.error('एक्सपोर्ट करण्यासाठी कोणताही डेटा उपलब्ध नाही.');
      return;
    }
    const excelRows: any[] = [];
    let srNo = 1;
    displayGuarantors.forEach((g) => {
      const loans = g.activeLoans || [];
      if (loans.length === 0) {
        excelRows.push({
          'अ.क्र.': srNo++, 'जामीनदाराचे नाव': g.guarantorName, 'सभासद कोड': g.guarantorCode,
          'मोबाईल क्र.': g.mobileNo || '-', 'स्वतःचे कर्ज बाकी (₹)': g.ownLoansBalance || 0,
          'मुख्य कर्जदाराचे नाव': '-', 'कर्ज खाते क्र.': '-', 'कर्ज योजना': '-',
          'मंजूर कर्ज (₹)': 0, 'मुद्दल बाकी (₹)': 0, 'व्याज बाकी (₹)': 0, 'स्थिती': g.auditStatus || 'नियमित'
        });
      } else {
        loans.forEach((l, idx) => {
          excelRows.push({
            'अ.क्र.': idx === 0 ? srNo++ : '', 'जामीनदाराचे नाव': idx === 0 ? g.guarantorName : '',
            'सभासद कोड': idx === 0 ? g.guarantorCode : '', 'मोबाईल क्र.': idx === 0 ? (g.mobileNo || '-') : '',
            'स्वतःचे कर्ज बाकी (₹)': idx === 0 ? (g.ownLoansBalance || 0) : '',
            'मुख्य कर्जदाराचे नाव': l.borrowerName, 'कर्ज खाते क्र.': l.loanAccountNo || '-', 'कर्ज योजना': l.loanType || '-',
            'मंजूर कर्ज (₹)': l.sanctionedAmount || 0, 'मुद्दल बाकी (₹)': l.principalBalance || 0,
            'व्याज बाकी (₹)': l.interestBalance || 0, 'स्थिती': idx === 0 ? (g.auditStatus || 'नियमित') : ''
          });
        });
      }
    });
    const ws = XLSX.utils.json_to_sheet(excelRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Guarantor_Report');
    XLSX.writeFile(wb, `Guarantor_Report_${new Date().toISOString().split('T')[0]}.xlsx`);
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
        {(isHOUser || !lockedBranchId ? branches : branches.filter((b: any) => Number(b.branchID) === Number(lockedBranchId))).map((b: any) => (
          <option key={b.branchID} value={String(b.branchID)}>{b.branchName}</option>
        ))}
      </select>

      <select
        value={selectedMemberId}
        onChange={(e) => setSelectedMemberId(e.target.value)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-44 shrink-0"
      >
        <option value="">-- सर्व जामीनदार --</option>
        {members.slice(0, 500).map((m: any) => (
          <option key={m.memberID} value={String(m.memberID)}>
            {m.memberCode} - {m.firstName} {m.lastName}
          </option>
        ))}
      </select>

      <select
        value={auditFilter}
        onChange={(e) => setAuditFilter(e.target.value as any)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="all">सर्व</option>
        <option value="excess">&gt; २ जामीन</option>
        <option value="own_loan">स्वतःचे कर्ज</option>
        <option value="defaulter">थकबाकीदार</option>
      </select>

      <input
        type="text"
        value={searchTerm}
        onChange={(e) => setSearchTerm(e.target.value)}
        placeholder="शोधा..."
        className="h-6 w-24 border border-white/40 rounded px-1.5 text-[11px] bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none shrink-0"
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
      title="सभासद जामीनदार अहवाल"
      pdfUrl={pdfUrl}
      filename={filename}
      loading={loading}
      loadingText="जामीनदार अहवाल QuestPDF तयार होत आहे..."
      error={error}
      onView={fetchReport}
      onExportExcel={handleExportExcel}
      hasData={displayGuarantors.length > 0}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
