import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { useAuth, useBusinessDate } from '../context/AuthContext';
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

export interface InterestWaiverRegisterProps {
  onClose?: () => void;
}

interface WaiverRecord {
  loanCollectionID: number;
  loanAccountID: number;
  receiptNo: string;
  collectionDate: string;
  totalAmountReceived: number;
  principalCollected: number;
  receivableInterestCollected?: number;
  interestCollected: number;
  interestWaived: number;
  penaltyWaived: number;
  isOTS: boolean;
  resolutionNo?: string;
  paymentMode: string;
  remarks?: string;
  fees?: Array<{ ledgerID: number; amount: number; ledger?: { ledgerName: string } }>;
  loanAccount?: {
    loanAccountNo: string;
    sanctionedAmount: number;
    member?: { firstName: string; lastName: string; memberCode?: string };
  };
}

const fmtCurrency = (n: number | null | undefined) =>
  (n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function InterestWaiverRegister({ onClose }: InterestWaiverRegisterProps = {}) {
  const { user } = useAuth();
  const businessDateStr = useBusinessDate();

  const [records, setRecords] = useState<WaiverRecord[]>([]);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [startDate, setStartDate] = useState(() => businessDateStr);
  const [endDate, setEndDate] = useState(() => businessDateStr);
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('InterestWaiver.pdf');
  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    axios.get('/api/SansthaDetails', { headers: getPdfAuthHeaders(user?.token) })
      .then((res) => { if (res.data) setSansthaDetail(Array.isArray(res.data) ? res.data[0] : res.data); })
      .catch(() => {});
    fetchWaiverRecords();
  }, []);

  const fetchWaiverRecords = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await axios.get('/api/LoanCollections?onlyWaivers=true&pageSize=0', {
        headers: getPdfAuthHeaders(user?.token)
      });
      const filtered = (response.data || []).filter((c: any) =>
        c.isOTS || (c.interestWaived && c.interestWaived > 0) || (c.penaltyWaived && c.penaltyWaived > 0)
      );
      setRecords(filtered);
    } catch (err: any) {
      if (err instanceof UnauthorizedPdfError || err?.response?.status === 401) {
        const msg = 'सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.';
        setError(msg);
        toast.error(msg);
      } else {
        setError(err?.response?.data?.message || 'व्याज सूट अहवाल लोड करताना त्रुटी आली.');
      }
      setLoading(false);
    }
  };

  const getRowFees = (r: WaiverRecord) => (r.fees || []).reduce((s, f) => s + (Number(f.amount) || 0), 0);
  const getRowGrandTotal = (r: WaiverRecord) => (r.totalAmountReceived || 0) + getRowFees(r);

  const filteredRecords = useMemo(() => records.filter((r) => {
    const matchSearch =
      !searchTerm.trim() ||
      (r.receiptNo || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (r.loanAccount?.loanAccountNo || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (r.loanAccount?.member &&
        `${r.loanAccount.member.firstName} ${r.loanAccount.member.lastName}`.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (r.resolutionNo || '').toLowerCase().includes(searchTerm.toLowerCase());
    const cDate = (r.collectionDate || '').split('T')[0];
    return matchSearch && (!startDate || cDate >= startDate) && (!endDate || cDate <= endDate);
  }), [records, searchTerm, startDate, endDate]);

  const totalWaivedSum = filteredRecords.reduce((s, r) => s + (r.interestWaived || 0) + (r.penaltyWaived || 0), 0);
  const totalReceivedSum = filteredRecords.reduce((s, r) => s + getRowGrandTotal(r), 0);
  const totalPrincipalSum = filteredRecords.reduce((s, r) => s + (r.principalCollected || 0), 0);
  const totalInterestSum = filteredRecords.reduce((s, r) => s + (r.receivableInterestCollected || 0) + (r.interestCollected || 0), 0);

  useEffect(() => {
    let active = true;
    const renderPdf = async () => {
      setLoading(true);
      setError(null);
      try {
        const { format, orientation } = parsePaperPreset(paperPreset);
        const pdfRows: any[] = filteredRecords.map((r, idx) => {
          const memberName = r.loanAccount?.member ? `${r.loanAccount.member.firstName} ${r.loanAccount.member.lastName}` : '-';
          const waived = (r.interestWaived || 0) + (r.penaltyWaived || 0);
          const intCol = (r.receivableInterestCollected || 0) + (r.interestCollected || 0);
          return {
            rowKind: 'data',
            cells: [
              String(idx + 1),
              formatDateDmy(r.collectionDate),
              r.receiptNo || '-',
              r.loanAccount?.loanAccountNo || '-',
              memberName,
              r.resolutionNo || '-',
              fmtCurrency(r.principalCollected),
              fmtCurrency(intCol),
              fmtCurrency(waived),
              fmtCurrency(getRowGrandTotal(r)),
              r.isOTS ? 'OTS तडजोड' : 'व्याज सूट'
            ]
          };
        });

        if (filteredRecords.length > 0) {
          pdfRows.push({
            rowKind: 'grand-total',
            cells: [
              '', '', '', '', '', 'एकूण बेरीज :',
              fmtCurrency(totalPrincipalSum), fmtCurrency(totalInterestSum),
              fmtCurrency(totalWaivedSum), fmtCurrency(totalReceivedSum), ''
            ]
          });
        }

        const payload = {
          sansthaName: sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(sansthaDetail),
          regNo: sansthaDetail?.registrationNo || '-',
          regDate: sansthaDetail?.registrationDate ? formatDateDmy(sansthaDetail.registrationDate) : '-',
          branchName: 'सर्व शाखा (एकत्रित)',
          reportTitle: 'कर्ज व्याज सूट व तडजोड अहवाल (OTS & WAIVER)',
          leftMetaLabel: 'खाती संख्या',
          leftMetaValue: String(filteredRecords.length),
          rightMetaLabel: 'कालावधी',
          rightMetaValue: `${formatDateDmy(startDate)} ते ${formatDateDmy(endDate)}`,
          filePrefix: 'InterestWaiver',
          kpis: [
            { label: 'एकूण तडजोड / सूट खाती', value: String(filteredRecords.length) },
            { label: 'एकूण वसूल मुद्दल', value: `₹ ${fmtCurrency(totalPrincipalSum)}` },
            { label: 'एकूण दिलेली सूट (व्याज+दंड)', value: `₹ ${fmtCurrency(totalWaivedSum)}` },
            { label: 'एकूण वसूल रक्कम', value: `₹ ${fmtCurrency(totalReceivedSum)}` }
          ],
          columns: [
            { header: 'अ.क्र.', widthWeight: 0.45, align: 'center', isNumeric: true },
            { header: 'दिनांक', widthWeight: 0.9, align: 'center', isNumeric: true },
            { header: 'पावती क्र.', widthWeight: 1.0, align: 'center', isNumeric: true },
            { header: 'खाते क्र.', widthWeight: 1.2, align: 'center', isNumeric: true },
            { header: 'कर्जदाराचे नाव', widthWeight: 1.9, align: 'left', isNumeric: false },
            { header: 'ठराव क्र.', widthWeight: 0.95, align: 'center', isNumeric: true },
            { header: 'वसूल मुद्दल ₹', widthWeight: 1.0, align: 'right', isNumeric: true },
            { header: 'वसूल व्याज ₹', widthWeight: 0.95, align: 'right', isNumeric: true },
            { header: 'सूट व्याज/दंड ₹', widthWeight: 1.0, align: 'right', isNumeric: true },
            { header: 'एकूण वसूल ₹', widthWeight: 1.05, align: 'right', isNumeric: true },
            { header: 'प्रकार', widthWeight: 0.9, align: 'center', isNumeric: false }
          ],
          rows: pdfRows,
          emptyMessage: 'निवडलेल्या कालावधीत व्याज सूट / OTS नोंदी आढळल्या नाहीत.',
          closingBannerText: `एकूण नोंदी : ${filteredRecords.length}  |  एकूण सूट : ₹ ${fmtCurrency(totalWaivedSum)}  |  एकूण वसूल : ₹ ${fmtCurrency(totalReceivedSum)}`,
          signatureMode: '3-tier',
          footerLeftText: `व्याज सूट व तडजोड अहवाल | ${formatDateDmy(startDate)} ते ${formatDateDmy(endDate)}`,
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
        setFilename(`InterestWaiver_${format}_${orientTag}_${startDate}_to_${endDate}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setError(err.message);
          toast.error(err.message);
        } else {
          setError(err?.message || 'व्याज सूट PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    renderPdf();
    return () => { active = false; };
  }, [filteredRecords, paperPreset, sansthaDetail]);

  const handleExportExcel = () => {
    if (filteredRecords.length === 0) {
      toast.error('एक्सेलमध्ये एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
      return;
    }
    const excelRows = filteredRecords.map((r, idx) => ({
      'अ.क्र.': idx + 1, 'दिनांक': formatDateDmy(r.collectionDate), 'पावती नं.': r.receiptNo,
      'खाते नं.': r.loanAccount?.loanAccountNo || '-',
      'कर्जदाराचे नाव': r.loanAccount?.member ? `${r.loanAccount.member.firstName} ${r.loanAccount.member.lastName}` : '-',
      'ठराव क्र.': r.resolutionNo || '-', 'वसूल मुद्दल (₹)': r.principalCollected || 0,
      'वसूल येणे व्याज (₹)': r.receivableInterestCollected || 0, 'वसूल चालू व्याज (₹)': r.interestCollected || 0,
      'सूट व्याज (₹)': r.interestWaived || 0, 'सूट दंड (₹)': r.penaltyWaived || 0,
      'एकूण सूट (₹)': (r.interestWaived || 0) + (r.penaltyWaived || 0),
      'एकूण वसूल (₹)': getRowGrandTotal(r), 'प्रकार': r.isOTS ? 'OTS' : 'व्याज सूट', 'शेरा': r.remarks || '-'
    }));
    const ws = XLSX.utils.json_to_sheet(excelRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'OTS_Waiver_Register');
    XLSX.writeFile(wb, `OTS_Waiver_Register_${startDate}_to_${endDate}.xlsx`);
  };

  const toolbarControls = (
    <>
      <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1 h-6 shrink-0">
        <CbsDateInput maxToday value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[90px]" />
        <span className="text-[10px] text-slate-500 font-bold">ते</span>
        <CbsDateInput maxToday value={endDate} onChange={(e) => setEndDate(e.target.value)} className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[90px]" />
      </div>

      <input
        type="text"
        value={searchTerm}
        onChange={(e) => setSearchTerm(e.target.value)}
        placeholder="शोधा..."
        className="h-6 w-28 border border-white/40 rounded px-1.5 text-[11px] bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none shrink-0"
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
      title="व्याज सूट व OTS अहवाल"
      pdfUrl={pdfUrl}
      filename={filename}
      loading={loading}
      loadingText="व्याज सूट व OTS QuestPDF तयार होत आहे..."
      error={error}
      onView={fetchWaiverRecords}
      onExportExcel={handleExportExcel}
      hasData={filteredRecords.length > 0}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
