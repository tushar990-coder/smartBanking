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

export interface LoanCollectionRegisterProps {
  onClose?: () => void;
}

interface LoanCollectionRegisterDto {
  loanCollectionID: number;
  collectionDate: string;
  receiptNo: string;
  loanAccountNo: string;
  legacyAccountNumber?: string;
  cifNo?: string;
  memberCode?: string;
  memberName: string;
  loanType: string;
  principalCollected: number;
  receivableInterestCollected?: number;
  interestCollected: number;
  penaltyInterestCollected: number;
  surchargeCollected: number;
  feesCollected?: number;
  totalAmountReceived: number;
  grandTotalReceived?: number;
  feesSummary?: string | null;
  paymentMode: string;
  branchID?: number;
  branchName?: string;
  homeBranchID?: number;
  homeBranchName?: string;
  isCrossBranch?: boolean;
  voucherNo?: string;
  passingStatus?: string;
}

const fmtCurrency = (n: number | null | undefined) =>
  (n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function LoanCollectionRegister({ onClose }: LoanCollectionRegisterProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const businessDate = getBusinessDateStr(user?.businessDate);

  const [fromDate, setFromDate] = useState<string>(businessDate);
  const [toDate, setToDate] = useState<string>(businessDate);
  const [paymentFilter, setPaymentFilter] = useState<string>('Ekatrit');
  const [selectedLoanType, setSelectedLoanType] = useState<string>('');
  const [loanTypes, setLoanTypes] = useState<string[]>([]);
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');

  const [data, setData] = useState<LoanCollectionRegisterDto[]>([]);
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
  const [filename, setFilename] = useState<string>('LoanCollection.pdf');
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
      const res = await axios.get('/api/Reports/LoanCollectionRegister', {
        params,
        headers: getPdfAuthHeaders(user?.token)
      });
      setData(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      console.error('Failed to fetch LoanCollectionRegister', err);
      if (err instanceof UnauthorizedPdfError || err?.response?.status === 401) {
        const msg = 'सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.';
        setError(msg);
        toast.error(msg);
      } else {
        setError(err?.response?.data?.message || 'कर्ज वसुली नोंदवही लोड करताना त्रुटी आली.');
      }
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [fromDate, toDate, selectedBranchId]);

  const getEffectiveTotalReceived = (r: LoanCollectionRegisterDto) =>
    r.grandTotalReceived ?? ((r.totalAmountReceived || 0) + (r.feesCollected || 0));

  const filteredData = useMemo(() => data.filter((item) => {
    if (paymentFilter === 'Cash' && item.paymentMode !== 'Cash') return false;
    if (paymentFilter === 'Transfer' && item.paymentMode === 'Cash') return false;
    if (selectedLoanType && item.loanType !== selectedLoanType) return false;
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase().trim();
    return (
      (item.loanAccountNo || '').toLowerCase().includes(term) ||
      (item.legacyAccountNumber || '').toLowerCase().includes(term) ||
      (item.memberName || '').toLowerCase().includes(term) ||
      (item.cifNo || '').toLowerCase().includes(term) ||
      (item.memberCode || '').toLowerCase().includes(term) ||
      (item.receiptNo || '').toLowerCase().includes(term) ||
      (item.loanType || '').toLowerCase().includes(term)
    );
  }), [data, paymentFilter, selectedLoanType, searchTerm]);

  const totalPrincipalSum = filteredData.reduce((s, r) => s + (r.principalCollected || 0), 0);
  const totalReceivableInterestSum = filteredData.reduce((s, r) => s + (r.receivableInterestCollected || 0), 0);
  const totalInterestSum = filteredData.reduce((s, r) => s + (r.interestCollected || 0), 0);
  const totalPenaltySum = filteredData.reduce((s, r) => s + (r.penaltyInterestCollected || 0), 0);
  const totalSurchargeSum = filteredData.reduce((s, r) => s + (r.surchargeCollected || 0), 0);
  const totalFeesSum = filteredData.reduce((s, r) => s + (r.feesCollected || 0), 0);
  const totalReceivedSum = filteredData.reduce((s, r) => s + getEffectiveTotalReceived(r), 0);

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
        const grouped: Record<string, LoanCollectionRegisterDto[]> = {};
        filteredData.forEach((item) => {
          const t = item.loanType || 'इतर (Other)';
          if (!grouped[t]) grouped[t] = [];
          grouped[t].push(item);
        });

        const pdfRows: any[] = [];
        let sr = 1;
        Object.keys(grouped).forEach((type) => {
          const list = grouped[type];
          pdfRows.push({ rowKind: 'group-header', groupTitle: `${type} (${list.length} पावत्या)`, cells: [] });
          list.forEach((r) => {
            const otherFee = (r.surchargeCollected || 0) + (r.feesCollected || 0);
            const accLabel = r.legacyAccountNumber ? `${r.loanAccountNo} [${r.legacyAccountNumber}]` : r.loanAccountNo;
            pdfRows.push({
              rowKind: 'data',
              cells: [
                String(sr++),
                formatDateDmy(r.collectionDate),
                r.receiptNo || '-',
                accLabel,
                r.memberName || '-',
                fmtCurrency(r.principalCollected),
                fmtCurrency(r.receivableInterestCollected),
                fmtCurrency(r.interestCollected),
                fmtCurrency(r.penaltyInterestCollected),
                fmtCurrency(otherFee),
                fmtCurrency(getEffectiveTotalReceived(r)),
                r.paymentMode === 'Cash' ? 'रोख' : 'वर्ग'
              ]
            });
          });
          pdfRows.push({
            rowKind: 'subtotal',
            cells: [
              '', '', '', '', 'गट एकूण :',
              fmtCurrency(list.reduce((s, x) => s + (x.principalCollected || 0), 0)),
              fmtCurrency(list.reduce((s, x) => s + (x.receivableInterestCollected || 0), 0)),
              fmtCurrency(list.reduce((s, x) => s + (x.interestCollected || 0), 0)),
              fmtCurrency(list.reduce((s, x) => s + (x.penaltyInterestCollected || 0), 0)),
              fmtCurrency(list.reduce((s, x) => s + (x.surchargeCollected || 0) + (x.feesCollected || 0), 0)),
              fmtCurrency(list.reduce((s, x) => s + getEffectiveTotalReceived(x), 0)),
              ''
            ]
          });
        });

        if (filteredData.length > 0) {
          pdfRows.push({
            rowKind: 'grand-total',
            cells: [
              '', '', '', '', 'एकूण बेरीज :',
              fmtCurrency(totalPrincipalSum),
              fmtCurrency(totalReceivableInterestSum),
              fmtCurrency(totalInterestSum),
              fmtCurrency(totalPenaltySum),
              fmtCurrency(totalSurchargeSum + totalFeesSum),
              fmtCurrency(totalReceivedSum),
              ''
            ]
          });
        }

        const modeLabel = paymentFilter === 'Cash' ? 'रोख (Cash)' : (paymentFilter === 'Transfer' ? 'वर्ग (Transfer)' : 'एकत्रित');

        const payload = {
          sansthaName: sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(sansthaDetail),
          regNo: sansthaDetail?.registrationNo || '-',
          regDate: sansthaDetail?.registrationDate ? formatDateDmy(sansthaDetail.registrationDate) : '-',
          branchName: selectedBranchName || 'सर्व शाखा',
          reportTitle: 'कर्ज वसुली रजिस्टर (LOAN COLLECTION REGISTER)',
          leftMetaLabel: 'पेमेंट मोड',
          leftMetaValue: modeLabel,
          rightMetaLabel: 'कालावधी',
          rightMetaValue: `${formatDateDmy(fromDate)} ते ${formatDateDmy(toDate)}`,
          filePrefix: 'LoanCollection',
          kpis: [
            { label: 'एकूण पावत्या', value: String(filteredData.length) },
            { label: 'मुद्दल वसुली', value: `₹ ${fmtCurrency(totalPrincipalSum)}` },
            { label: 'व्याज + दंड + फी वसुली', value: `₹ ${fmtCurrency(totalReceivableInterestSum + totalInterestSum + totalPenaltySum + totalSurchargeSum + totalFeesSum)}` },
            { label: 'एकूण जमा रक्कम', value: `₹ ${fmtCurrency(totalReceivedSum)}` }
          ],
          columns: [
            { header: 'अ.क्र.', widthWeight: 0.44, align: 'center', isNumeric: true },
            { header: 'दिनांक', widthWeight: 0.88, align: 'center', isNumeric: true },
            { header: 'पावती क्र.', widthWeight: 1.0, align: 'center', isNumeric: true },
            { header: 'खाते क्र.', widthWeight: 1.25, align: 'center', isNumeric: true },
            { header: 'कर्जदाराचे नाव', widthWeight: 1.95, align: 'left', isNumeric: false },
            { header: 'मुद्दल ₹', widthWeight: 0.95, align: 'right', isNumeric: true },
            { header: 'येणे व्याज ₹', widthWeight: 0.9, align: 'right', isNumeric: true },
            { header: 'चालू व्याज ₹', widthWeight: 0.9, align: 'right', isNumeric: true },
            { header: 'दंड व्याज ₹', widthWeight: 0.85, align: 'right', isNumeric: true },
            { header: 'इतर/फी ₹', widthWeight: 0.85, align: 'right', isNumeric: true },
            { header: 'एकूण वसूल ₹', widthWeight: 1.05, align: 'right', isNumeric: true },
            { header: 'मोड', widthWeight: 0.65, align: 'center', isNumeric: false }
          ],
          rows: pdfRows,
          emptyMessage: 'निवडलेल्या कालावधीत कर्ज वसुली नोंदी आढळल्या नाहीत.',
          closingBannerText: `एकूण पावत्या : ${filteredData.length}  |  मुद्दल : ₹ ${fmtCurrency(totalPrincipalSum)}  |  एकूण वसूल : ₹ ${fmtCurrency(totalReceivedSum)}`,
          signatureMode: '3-tier',
          footerLeftText: `कर्ज वसुली रजिस्टर | ${formatDateDmy(fromDate)} ते ${formatDateDmy(toDate)}`,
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
        setFilename(`LoanCollection_${format}_${orientTag}_${fromDate}_to_${toDate}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setError(err.message);
          toast.error(err.message);
        } else {
          setError(err?.message || 'कर्ज वसुली PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };
    renderPdf();
    return () => { active = false; };
  }, [filteredData, paperPreset, sansthaDetail, selectedBranchName, paymentFilter]);

  const handleExportExcel = () => {
    if (filteredData.length === 0) {
      toast.error('एक्सेलमध्ये एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
      return;
    }
    const excelRows: any[] = filteredData.map((r, idx) => ({
      'अ.क्र.': idx + 1,
      'दिनांक': formatDateDmy(r.collectionDate),
      'पावती नं.': r.receiptNo,
      'कर्ज खाते नं.': r.loanAccountNo,
      'जुना खाते क्र.': r.legacyAccountNumber || '-',
      'कर्जदाराचे नाव': r.memberName,
      'वसुल शाखा': r.branchName || '',
      'कर्ज शाखा': r.homeBranchName || '',
      'आंतर-शाखा': r.isCrossBranch ? 'होय' : 'नाही',
      'कर्ज प्रकार': r.loanType,
      'मुद्दल (₹)': r.principalCollected || 0,
      'थकीत येणे व्याज (₹)': r.receivableInterestCollected || 0,
      'चालू व्याज (₹)': r.interestCollected || 0,
      'दंड व्याज (₹)': r.penaltyInterestCollected || 0,
      'इतर/अधिभार (₹)': r.surchargeCollected || 0,
      'इतर वसूल फी (₹)': r.feesCollected || 0,
      'फी तपशील': r.feesSummary || '',
      'एकूण जमा रक्कम (₹)': getEffectiveTotalReceived(r),
      'पेमेंट मोड': r.paymentMode === 'Cash' ? 'रोख (Cash)' : 'ट्रान्सफर (Transfer)',
      'व्हाउचर स्थिती': r.passingStatus === 'Pending' ? 'प्रलंबित' : (r.passingStatus ? 'मंजूर' : '-')
    }));
    excelRows.push({
      'अ.क्र.': '', 'दिनांक': '', 'पावती नं.': '', 'कर्ज खाते नं.': '', 'जुना खाते क्र.': '',
      'कर्जदाराचे नाव': 'एकूण बेरीज (Grand Total):', 'वसुल शाखा': '', 'कर्ज शाखा': '', 'आंतर-शाखा': '',
      'कर्ज प्रकार': `एकूण नोंदी: ${filteredData.length}`,
      'मुद्दल (₹)': totalPrincipalSum, 'थकीत येणे व्याज (₹)': totalReceivableInterestSum,
      'चालू व्याज (₹)': totalInterestSum, 'दंड व्याज (₹)': totalPenaltySum,
      'इतर/अधिभार (₹)': totalSurchargeSum, 'इतर वसूल फी (₹)': totalFeesSum,
      'फी तपशील': '', 'एकूण जमा रक्कम (₹)': totalReceivedSum, 'पेमेंट मोड': '', 'व्हाउचर स्थिती': ''
    });
    const ws = XLSX.utils.json_to_sheet(excelRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'कर्ज वसुली रजिस्टर');
    XLSX.writeFile(wb, `Karj_Vasuli_Register_${fromDate}_to_${toDate}.xlsx`);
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
        value={paymentFilter}
        onChange={(e) => setPaymentFilter(e.target.value)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="Ekatrit">एकत्रित</option>
        <option value="Cash">रोख</option>
        <option value="Transfer">वर्ग</option>
      </select>

      <select
        value={selectedLoanType}
        onChange={(e) => setSelectedLoanType(e.target.value)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-28 shrink-0"
      >
        <option value="">सर्व योजना</option>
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
      title="कर्ज वसुली रजिस्टर"
      pdfUrl={pdfUrl}
      filename={filename}
      loading={isLoading}
      loadingText="कर्ज वसुली रजिस्टर QuestPDF तयार होत आहे..."
      error={error}
      onView={fetchData}
      onExportExcel={handleExportExcel}
      hasData={filteredData.length > 0}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
