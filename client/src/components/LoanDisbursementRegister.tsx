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

export interface LoanDisbursementRegisterProps {
  onClose?: () => void;
}

interface LoanDisbursementRegisterDto {
  loanDisbursementID: number;
  disbursementDate: string;
  loanAccountNo: string;
  legacyAccountNumber?: string;
  cifNo?: string;
  memberCode?: string;
  borrowerName: string;
  loanType: string;
  sanctionedAmount: number;
  shareDeduction: number;
  depositDeduction: number;
  otherDeductions: number;
  netAmountPaid: number;
  guarantor1Name: string;
  guarantor2Name: string;
  voucherNo?: string;
  passingStatus?: string;
}

const fmtCurrency = (n: number | null | undefined) =>
  (n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function LoanDisbursementRegister({ onClose }: LoanDisbursementRegisterProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const businessDate = getBusinessDateStr(user?.businessDate);

  const [fromDate, setFromDate] = useState<string>(businessDate);
  const [toDate, setToDate] = useState<string>(businessDate);
  const [selectedLoanType, setSelectedLoanType] = useState<string>('');
  const [loanTypes, setLoanTypes] = useState<string[]>([]);
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');

  const [data, setData] = useState<LoanDisbursementRegisterDto[]>([]);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(() => {
    const eff = getEffectiveBranchId(user, globalBranchId);
    return eff === null ? 'all' : String(eff);
  });

  const [searchTerm, setSearchTerm] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('LoanDisbursement.pdf');
  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (user?.businessDate) {
      const bStr = getBusinessDateStr(user.businessDate);
      setFromDate(bStr);
      setToDate(bStr);
    }
  }, [user?.businessDate]);

  useEffect(() => {
    const headers = getPdfAuthHeaders(user?.token);
    axios.get('/api/SansthaDetails', { headers })
      .then((res) => {
        if (res.data) setSansthaDetail(Array.isArray(res.data) ? res.data[0] : res.data);
      })
      .catch(() => {});
    axios.get('/api/Branches', { headers })
      .then((res) => setBranches(Array.isArray(res.data) ? res.data : []))
      .catch(() => {});
    axios.get('/api/LoanRates', { headers })
      .then((res) => {
        if (Array.isArray(res.data)) {
          setLoanTypes(Array.from(new Set(res.data.map((r: any) => r.shortName || r.loanType).filter(Boolean))) as string[]);
        }
      })
      .catch(() => {});
  }, []);

  const fetchData = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params: any = { fromDate, toDate };
      if (selectedBranchId && selectedBranchId !== 'all') params.branchId = parseInt(selectedBranchId, 10);
      const res = await axios.get('/api/Reports/LoanDisbursementRegister', {
        params,
        headers: getPdfAuthHeaders(user?.token)
      });
      setData(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      console.error('Failed to fetch LoanDisbursementRegister', err);
      if (err instanceof UnauthorizedPdfError || err?.response?.status === 401) {
        const msg = 'सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.';
        setError(msg);
        toast.error(msg);
      } else {
        setError(err?.response?.data?.message || 'कर्ज वाटप नोंदवही लोड करताना त्रुटी आली.');
      }
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [fromDate, toDate, selectedBranchId]);

  const filteredData = useMemo(() => data.filter((item) => {
    if (selectedLoanType && item.loanType !== selectedLoanType) return false;
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase().trim();
    return (
      (item.loanAccountNo || '').toLowerCase().includes(term) ||
      (item.legacyAccountNumber || '').toLowerCase().includes(term) ||
      (item.borrowerName || '').toLowerCase().includes(term) ||
      (item.cifNo || '').toLowerCase().includes(term) ||
      (item.memberCode || '').toLowerCase().includes(term) ||
      (item.loanType || '').toLowerCase().includes(term) ||
      (item.guarantor1Name || '').toLowerCase().includes(term) ||
      (item.guarantor2Name || '').toLowerCase().includes(term)
    );
  }), [data, selectedLoanType, searchTerm]);

  const totalSanctionedSum = filteredData.reduce((s, r) => s + (r.sanctionedAmount || 0), 0);
  const totalShareSum = filteredData.reduce((s, r) => s + (r.shareDeduction || 0), 0);
  const totalDepositSum = filteredData.reduce((s, r) => s + (r.depositDeduction || 0), 0);
  const totalOtherSum = filteredData.reduce((s, r) => s + (r.otherDeductions || 0), 0);
  const totalNetSum = filteredData.reduce((s, r) => s + (r.netAmountPaid || 0), 0);

  const selectedBranchName = selectedBranchId === 'all'
    ? 'सर्व शाखा (एकत्रित)'
    : branches.find((b) => String(b.branchID) === String(selectedBranchId))?.branchName || '';

  useEffect(() => {
    let active = true;
    const renderPdf = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const { format, orientation } = parsePaperPreset(paperPreset);
        const grouped: Record<string, LoanDisbursementRegisterDto[]> = {};
        filteredData.forEach((item) => {
          const t = item.loanType || 'इतर (Other)';
          if (!grouped[t]) grouped[t] = [];
          grouped[t].push(item);
        });

        const pdfRows: any[] = [];
        let sr = 1;
        Object.keys(grouped).forEach((type) => {
          const list = grouped[type];
          pdfRows.push({ rowKind: 'group-header', groupTitle: `${type} (${list.length} खाती)`, cells: [] });
          list.forEach((r) => {
            const gNames = [r.guarantor1Name, r.guarantor2Name].filter((g) => g && g !== '-').join(' / ') || '-';
            const accLabel = r.legacyAccountNumber ? `${r.loanAccountNo} [${r.legacyAccountNumber}]` : r.loanAccountNo;
            pdfRows.push({
              rowKind: 'data',
              cells: [
                String(sr++),
                formatDateDmy(r.disbursementDate),
                accLabel,
                r.borrowerName || '-',
                r.loanType || '-',
                fmtCurrency(r.sanctionedAmount),
                fmtCurrency(r.shareDeduction),
                fmtCurrency(r.depositDeduction),
                fmtCurrency(r.otherDeductions),
                fmtCurrency(r.netAmountPaid),
                gNames
              ]
            });
          });
          pdfRows.push({
            rowKind: 'subtotal',
            cells: [
              '', '', '', '', 'गट एकूण :',
              fmtCurrency(list.reduce((s, x) => s + (x.sanctionedAmount || 0), 0)),
              fmtCurrency(list.reduce((s, x) => s + (x.shareDeduction || 0), 0)),
              fmtCurrency(list.reduce((s, x) => s + (x.depositDeduction || 0), 0)),
              fmtCurrency(list.reduce((s, x) => s + (x.otherDeductions || 0), 0)),
              fmtCurrency(list.reduce((s, x) => s + (x.netAmountPaid || 0), 0)),
              ''
            ]
          });
        });

        if (filteredData.length > 0) {
          pdfRows.push({
            rowKind: 'grand-total',
            cells: [
              '', '', '', '', 'एकूण बेरीज :',
              fmtCurrency(totalSanctionedSum),
              fmtCurrency(totalShareSum),
              fmtCurrency(totalDepositSum),
              fmtCurrency(totalOtherSum),
              fmtCurrency(totalNetSum),
              ''
            ]
          });
        }

        const payload = {
          sansthaName: sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(sansthaDetail),
          regNo: sansthaDetail?.registrationNo || '-',
          regDate: sansthaDetail?.registrationDate ? formatDateDmy(sansthaDetail.registrationDate) : '-',
          branchName: selectedBranchName || 'सर्व शाखा',
          reportTitle: 'कर्ज वाटप रजिस्टर (LOAN DISBURSEMENT REGISTER)',
          leftMetaLabel: 'कर्ज प्रकार',
          leftMetaValue: selectedLoanType || 'सर्व योजना',
          rightMetaLabel: 'कालावधी',
          rightMetaValue: `${formatDateDmy(fromDate)} ते ${formatDateDmy(toDate)}`,
          filePrefix: 'LoanDisbursement',
          kpis: [
            { label: 'एकूण वाटप खाती', value: String(filteredData.length) },
            { label: 'एकूण मंजूर रक्कम', value: `₹ ${fmtCurrency(totalSanctionedSum)}` },
            { label: 'एकूण कपात (शेअर्स/ठेव/इतर)', value: `₹ ${fmtCurrency(totalShareSum + totalDepositSum + totalOtherSum)}` },
            { label: 'निव्वळ अदा रक्कम', value: `₹ ${fmtCurrency(totalNetSum)}` }
          ],
          columns: [
            { header: 'अ.क्र.', widthWeight: 0.48, align: 'center', isNumeric: true },
            { header: 'दिनांक', widthWeight: 0.92, align: 'center', isNumeric: true },
            { header: 'कर्ज खाते क्र.', widthWeight: 1.35, align: 'center', isNumeric: true },
            { header: 'कर्जदाराचे नाव', widthWeight: 2.0, align: 'left', isNumeric: false },
            { header: 'कर्ज प्रकार', widthWeight: 1.25, align: 'left', isNumeric: false },
            { header: 'मंजूर रक्कम ₹', widthWeight: 1.1, align: 'right', isNumeric: true },
            { header: 'शेअर्स कपात ₹', widthWeight: 0.92, align: 'right', isNumeric: true },
            { header: 'ठेव कपात ₹', widthWeight: 0.88, align: 'right', isNumeric: true },
            { header: 'इतर कपात ₹', widthWeight: 0.88, align: 'right', isNumeric: true },
            { header: 'निव्वळ अदा ₹', widthWeight: 1.1, align: 'right', isNumeric: true },
            { header: 'जामीनदार', widthWeight: 1.55, align: 'left', isNumeric: false }
          ],
          rows: pdfRows,
          emptyMessage: 'निवडलेल्या कालावधीत कर्ज वाटप नोंदी आढळल्या नाहीत.',
          closingBannerText: `एकूण वाटप खाती : ${filteredData.length}  |  मंजूर : ₹ ${fmtCurrency(totalSanctionedSum)}  |  निव्वळ अदा : ₹ ${fmtCurrency(totalNetSum)}`,
          signatureMode: '3-tier',
          footerLeftText: `कर्ज वाटप रजिस्टर | ${formatDateDmy(fromDate)} ते ${formatDateDmy(toDate)}`,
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
        setFilename(`LoanDisbursement_${format}_${orientTag}_${fromDate}_to_${toDate}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setError(err.message);
          toast.error(err.message);
        } else {
          setError(err?.message || 'कर्ज वाटप PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };
    renderPdf();
    return () => { active = false; };
  }, [filteredData, paperPreset, sansthaDetail, selectedBranchName, selectedLoanType]);

  const handleExportExcel = () => {
    if (filteredData.length === 0) {
      toast.error('एक्सेलमध्ये एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
      return;
    }
    const excelRows: any[] = filteredData.map((r, idx) => ({
      'अ.क्र.': idx + 1,
      'दिनांक': formatDateDmy(r.disbursementDate),
      'कर्ज खाते नं.': r.loanAccountNo,
      'जुना खाते क्र.': r.legacyAccountNumber || '-',
      'कर्जदाराचे नाव': r.borrowerName,
      'कर्ज प्रकार': r.loanType,
      'मंजूर / वाटप रक्कम (₹)': r.sanctionedAmount || 0,
      'शेअर्स कपात (₹)': r.shareDeduction || 0,
      'ठेव कपात (₹)': r.depositDeduction || 0,
      'इतर कपात (₹)': r.otherDeductions || 0,
      'निव्वळ अदा रक्कम (₹)': r.netAmountPaid || 0,
      'जामीनदार १': r.guarantor1Name || '-',
      'जामीनदार २': r.guarantor2Name || '-',
      'व्हाउचर स्थिती': r.passingStatus === 'Pending' ? 'प्रलंबित' : (r.passingStatus ? 'मंजूर' : '-')
    }));
    excelRows.push({
      'अ.क्र.': '', 'दिनांक': '', 'कर्ज खाते नं.': '', 'जुना खाते क्र.': '',
      'कर्जदाराचे नाव': 'एकूण बेरीज (Grand Total):',
      'कर्ज प्रकार': `एकूण नोंदी: ${filteredData.length}`,
      'मंजूर / वाटप रक्कम (₹)': totalSanctionedSum,
      'शेअर्स कपात (₹)': totalShareSum,
      'ठेव कपात (₹)': totalDepositSum,
      'इतर कपात (₹)': totalOtherSum,
      'निव्वळ अदा रक्कम (₹)': totalNetSum,
      'जामीनदार १': '', 'जामीनदार २': '', 'व्हाउचर स्थिती': ''
    });
    const ws = XLSX.utils.json_to_sheet(excelRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'कर्ज वाटप रजिस्टर');
    XLSX.writeFile(wb, `Karj_Vatap_Register_${fromDate}_to_${toDate}.xlsx`);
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

      <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1 h-6 shrink-0">
        <CbsDateInput maxToday value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[90px]" />
        <span className="text-[10px] text-slate-500 font-bold">ते</span>
        <CbsDateInput maxToday value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[90px]" />
      </div>

      <select
        value={selectedLoanType}
        onChange={(e) => setSelectedLoanType(e.target.value)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-32 shrink-0"
      >
        <option value="">सर्व कर्ज योजना</option>
        {loanTypes.map((lt) => <option key={lt} value={lt}>{lt}</option>)}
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
      title="कर्ज वाटप रजिस्टर"
      pdfUrl={pdfUrl}
      filename={filename}
      loading={isLoading}
      loadingText="कर्ज वाटप रजिस्टर QuestPDF तयार होत आहे..."
      error={error}
      onView={fetchData}
      onExportExcel={handleExportExcel}
      hasData={filteredData.length > 0}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
