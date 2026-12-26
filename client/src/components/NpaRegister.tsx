import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import {
  CbsPaperPreset,
  UnauthorizedPdfError,
  buildCleanAddressLine,
  formatDateDmy,
  formatShortAccountNo,
  getPdfAuthHeaders,
  parsePaperPreset,
  postQuestPdfBlob,
} from '../utils/cbsPdfReportUtils';

export interface NpaRegisterProps {
  onNavigate?: (tab: string, params?: any) => void;
  onClose?: () => void;
}

interface NpaRegisterDto {
  loanAccountID: number;
  accountNo: string;
  legacyAccountNumber?: string;
  memberCode: string;
  name: string;
  loanType: string;
  sanctionedAmount: number;
  disbursementDate: string | null;
  principalBalance: number;
  outstandingBalance: number;
  overdueDate: string | null;
  overdueAmount: number;
  overdueInstallments: number;
  overdueMonths: number;
  npaDate: string | null;
  receivableInterest: number;
  oirAmount: number;
  securedAmount: number;
  unsecuredAmount: number;
  npaPercentage: number;
  provisionAmount: number;
  totalProvisionWithOir: number;
  concessionPeriodDays?: number;
  category: string;
  categoryMarathi: string;
}

const getBusinessDateStr = (rawDate?: string | null): string => {
  if (rawDate && typeof rawDate === 'string') {
    const clean = rawDate.split('T')[0];
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  }
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

const fmtCurrency = (val: number | null | undefined) =>
  Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function NpaRegister({ onClose }: NpaRegisterProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);

  const [data, setData] = useState<NpaRegisterDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [asOfDate, setAsOfDate] = useState<string>(() => getBusinessDateStr(user?.businessDate));
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>('ONLY_NPA');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');
  const [branches, setBranches] = useState<any[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(() => {
    const eff = getEffectiveBranchId(user, globalBranchId);
    return eff === null ? 'all' : String(eff);
  });
  const [error, setError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('NpaRegister.pdf');
  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (user?.businessDate) setAsOfDate(getBusinessDateStr(user.businessDate));
  }, [user?.businessDate]);

  useEffect(() => {
    const headers = getPdfAuthHeaders(user?.token);
    axios.get('/api/SansthaDetails', { headers })
      .then((res) => { if (res.data) setSansthaDetail(Array.isArray(res.data) ? res.data[0] : res.data); })
      .catch(() => {});
    axios.get('/api/Branches', { headers }).then((res) => setBranches(res.data || [])).catch(() => {});
  }, []);

  const fetchData = async (targetDate = asOfDate, bId = selectedBranchId) => {
    setLoading(true);
    setError(null);
    try {
      let url = `/api/npa/register?asOfDate=${targetDate}`;
      if (bId && bId !== 'all') url += `&branchId=${bId}`;
      const res = await axios.get(url, { headers: getPdfAuthHeaders(user?.token) });
      setData(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      if (err instanceof UnauthorizedPdfError || err?.response?.status === 401) {
        const msg = 'सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.';
        setError(msg);
        toast.error(msg);
      } else {
        setError(err?.response?.data?.message || 'NPA रजिस्टर लोड करताना त्रुटी आली.');
      }
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData(asOfDate, selectedBranchId);
  }, [asOfDate, selectedBranchId]);

  const handleRecalculateNpa = async () => {
    setRecalculating(true);
    try {
      await axios.post('/api/npa/run', { asOfDate, triggeredBy: user?.username || 'User-Manual' }, {
        headers: getPdfAuthHeaders(user?.token)
      });
      toast.success('NPA मोजणी यशस्वीरित्या पूर्ण झाली.');
      await fetchData(asOfDate, selectedBranchId);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'NPA मोजणी करताना त्रुटी आली.');
    } finally {
      setRecalculating(false);
    }
  };

  const categoryOrder = useMemo(() => [
    { key: 'Sub-Standard', title: '१. सब-स्टँडर्ड कर्ज (Sub-Standard)' },
    { key: 'Doubtful-1', title: '२. संशयित-१ कर्ज (Doubtful-1)' },
    { key: 'Doubtful-2', title: '३. संशयित-२ कर्ज (Doubtful-2)' },
    { key: 'Doubtful-3', title: '४. संशयित-३ कर्ज (Doubtful-3)' },
    { key: 'Loss', title: '५. बुडीत / तोटा कर्ज (Loss Assets)' },
    { key: 'Standard', title: '६. नियमित कर्ज (Standard Assets)' }
  ], []);

  const filteredData = useMemo(() => data.filter((item) => {
    if (categoryFilter === 'ONLY_NPA' && item.category === 'Standard') return false;
    if (categoryFilter === 'Standard' && item.category !== 'Standard') return false;
    if (categoryFilter === 'Sub-Standard' && item.category !== 'Sub-Standard') return false;
    if (categoryFilter === 'Doubtful' && !item.category.startsWith('Doubtful')) return false;
    if (categoryFilter === 'Loss' && item.category !== 'Loss') return false;
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    return (
      (item.name || '').toLowerCase().includes(term) ||
      (item.accountNo || '').toLowerCase().includes(term) ||
      formatShortAccountNo(item.accountNo).toLowerCase().includes(term) ||
      (item.legacyAccountNumber || '').toLowerCase().includes(term) ||
      (item.memberCode || '').toLowerCase().includes(term) ||
      (item.loanType || '').toLowerCase().includes(term)
    );
  }), [data, categoryFilter, searchTerm]);

  const totals = useMemo(() => filteredData.reduce((acc, i) => {
    acc.principal += Number(i.principalBalance || 0);
    acc.interest += Number(i.receivableInterest || 0);
    acc.overdue += Number(i.overdueAmount || 0);
    acc.oir += Number(i.oirAmount || 0);
    acc.bddr += Number(i.provisionAmount || 0);
    acc.totalProv += Number(i.totalProvisionWithOir || 0);
    return acc;
  }, { principal: 0, interest: 0, overdue: 0, oir: 0, bddr: 0, totalProv: 0 }), [filteredData]);

  const getBranchName = () => {
    if (!selectedBranchId || selectedBranchId === 'all') return 'सर्व शाखा (एकत्रित)';
    return branches.find((b: any) => String(b.branchID) === String(selectedBranchId))?.branchName || 'मुख्य शाखा';
  };

  useEffect(() => {
    let active = true;
    const renderPdf = async () => {
      setLoading(true);
      setError(null);
      try {
        const { format, orientation } = parsePaperPreset(paperPreset);
        const groups: Record<string, NpaRegisterDto[]> = {};
        filteredData.forEach((item) => {
          const k = item.category || 'Standard';
          if (!groups[k]) groups[k] = [];
          groups[k].push(item);
        });

        const pdfRows: any[] = [];
        let sr = 1;
        categoryOrder.forEach((cat) => {
          const list = groups[cat.key] || [];
          if (list.length === 0) return;
          pdfRows.push({ rowKind: 'group-header', groupTitle: `${cat.title} (${list.length} खाती)`, cells: [] });
          list.forEach((r) => {
            const shortAcc = formatShortAccountNo(r.accountNo);
            const legacy = (r.legacyAccountNumber || '').trim();
            const acc = legacy ? `${shortAcc} (${legacy})` : shortAcc;
            pdfRows.push({
              rowKind: 'data',
              cells: [
                String(sr++),
                acc,
                r.name || '-',
                r.loanType || '-',
                formatDateDmy(r.npaDate),
                fmtCurrency(r.principalBalance),
                fmtCurrency(r.receivableInterest),
                fmtCurrency(r.overdueAmount),
                `${Number(r.npaPercentage || 0).toFixed(0)}%`,
                fmtCurrency(r.provisionAmount),
                fmtCurrency(r.oirAmount),
                fmtCurrency(r.totalProvisionWithOir)
              ]
            });
          });
          pdfRows.push({
            rowKind: 'subtotal',
            cells: [
              '', '', '', '', 'गट एकूण :',
              fmtCurrency(list.reduce((s, x) => s + Number(x.principalBalance || 0), 0)),
              fmtCurrency(list.reduce((s, x) => s + Number(x.receivableInterest || 0), 0)),
              fmtCurrency(list.reduce((s, x) => s + Number(x.overdueAmount || 0), 0)),
              '',
              fmtCurrency(list.reduce((s, x) => s + Number(x.provisionAmount || 0), 0)),
              fmtCurrency(list.reduce((s, x) => s + Number(x.oirAmount || 0), 0)),
              fmtCurrency(list.reduce((s, x) => s + Number(x.totalProvisionWithOir || 0), 0))
            ]
          });
        });

        if (filteredData.length > 0) {
          pdfRows.push({
            rowKind: 'grand-total',
            cells: [
              '', '', '', '', 'एकूण बेरीज :',
              fmtCurrency(totals.principal), fmtCurrency(totals.interest), fmtCurrency(totals.overdue),
              '', fmtCurrency(totals.bddr), fmtCurrency(totals.oir), fmtCurrency(totals.totalProv)
            ]
          });
        }

        const payload = {
          sansthaName: sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(sansthaDetail),
          regNo: sansthaDetail?.registrationNo || '-',
          regDate: sansthaDetail?.registrationDate ? formatDateDmy(sansthaDetail.registrationDate) : '-',
          branchName: getBranchName(),
          reportTitle: 'NPA तरतूद रजिस्टर (NPA PROVISION REGISTER)',
          leftMetaLabel: 'प्रवर्ग',
          leftMetaValue: categoryFilter === 'ONLY_NPA' ? 'फक्त NPA खाती' : categoryFilter,
          rightMetaLabel: 'अखेर दिनांक',
          rightMetaValue: formatDateDmy(asOfDate),
          filePrefix: 'NpaRegister',
          kpis: [
            { label: 'एकूण खाती', value: String(filteredData.length) },
            { label: 'मुद्दल बाकी (BDDR पाया)', value: `₹ ${fmtCurrency(totals.principal)}` },
            { label: 'BDDR तरतूद', value: `₹ ${fmtCurrency(totals.bddr)}` },
            { label: 'एकूण तरतूद (BDDR + OIR)', value: `₹ ${fmtCurrency(totals.totalProv)}` }
          ],
          columns: [
            { header: 'अ.क्र.', widthWeight: 0.42, align: 'center', isNumeric: true },
            { header: 'खाते क्र. (जुना)', widthWeight: 1.20, align: 'center', isNumeric: true },
            { header: 'सभासदाचे नाव', widthWeight: 1.85, align: 'left', isNumeric: false },
            { header: 'कर्ज प्रकार', widthWeight: 0.95, align: 'left', isNumeric: false },
            { header: 'NPA दि.', widthWeight: 0.92, align: 'center', isNumeric: true },
            { header: 'मुद्दल बाकी ₹', widthWeight: 1.05, align: 'right', isNumeric: true },
            { header: 'येणे व्याज ₹', widthWeight: 0.88, align: 'right', isNumeric: true },
            { header: 'थकबाकी ₹', widthWeight: 1.02, align: 'right', isNumeric: true },
            { header: 'दर %', widthWeight: 0.50, align: 'center', isNumeric: true },
            { header: 'BDDR ₹', widthWeight: 0.96, align: 'right', isNumeric: true },
            { header: 'OIR ₹', widthWeight: 0.82, align: 'right', isNumeric: true },
            { header: 'एकूण तरतूद ₹', widthWeight: 1.05, align: 'right', isNumeric: true }
          ],
          rows: pdfRows,
          emptyMessage: 'निवडलेल्या तारखेअखेर व प्रवर्गात NPA खाती आढळली नाहीत.',
          closingBannerText: `एकूण खाती : ${filteredData.length}  |  BDDR : ₹ ${fmtCurrency(totals.bddr)}  |  OIR : ₹ ${fmtCurrency(totals.oir)}  |  एकूण तरतूद : ₹ ${fmtCurrency(totals.totalProv)}`,
          signatureMode: 'statutory-auditor',
          footerLeftText: `NPA तरतूद रजिस्टर | दिनांक ${formatDateDmy(asOfDate)} अखेर`,
          format,
          orientation,
          singleLineRows: false,
          fontSizeBoost: 1.8
        };

        const blob = await postQuestPdfBlob('/api/ReportPdf/TabularReport', payload, user?.token);
        if (!active) return;
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        const nextUrl = URL.createObjectURL(blob);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
        const orientTag = orientation === 'portrait' ? 'Portrait' : 'Landscape';
        setFilename(`NpaRegister_${format}_${orientTag}_${asOfDate}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setError(err.message);
          toast.error(err.message);
        } else {
          setError(err?.message || 'NPA रजिस्टर PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    renderPdf();
    return () => { active = false; };
  }, [filteredData, paperPreset, sansthaDetail, categoryFilter, branches, selectedBranchId]);

  const handleExportExcel = () => {
    if (filteredData.length === 0) return;
    const rows = filteredData.map((r, idx) => ({
      'अ.क्र': idx + 1, 'खाते नं': r.accountNo, 'जुना क्र.': r.legacyAccountNumber || '',
      'सभासदाचे नाव': r.name, 'कर्ज प्रकार': r.loanType, 'प्रवर्ग': r.categoryMarathi || r.category,
      'मुद्दल बाकी': r.principalBalance, 'येणे व्याज': r.receivableInterest, 'थकबाकी': r.overdueAmount,
      'NPA दि.': formatDateDmy(r.npaDate), 'दर %': r.npaPercentage, 'BDDR तरतूद': r.provisionAmount,
      'OIR तरतूद': r.oirAmount, 'एकूण तरतूद': r.totalProvisionWithOir
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'NPA_Register');
    XLSX.writeFile(wb, `NPA_Register_${asOfDate}.xlsx`);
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
        <CbsDateInput maxToday value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[90px]" />
      </div>

      <select
        value={categoryFilter}
        onChange={(e) => setCategoryFilter(e.target.value)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="ONLY_NPA">फक्त NPA</option>
        <option value="ALL">सर्व खाती</option>
        <option value="Sub-Standard">सब-स्टँडर्ड</option>
        <option value="Doubtful">संशयित</option>
        <option value="Loss">बुडीत</option>
        <option value="Standard">नियमित</option>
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
      title="NPA तरतूद रजिस्टर"
      pdfUrl={pdfUrl}
      filename={filename}
      loading={loading || recalculating}
      loadingText={recalculating ? 'NPA गणना सुरू आहे...' : 'NPA रजिस्टर QuestPDF तयार होत आहे...'}
      error={error}
      onView={() => fetchData(asOfDate, selectedBranchId)}
      onExportExcel={handleExportExcel}
      hasData={filteredData.length > 0}
      onClose={onClose}
      toolbarControls={toolbarControls}
      extraRightControls={
        <button
          type="button"
          onClick={handleRecalculateNpa}
          disabled={recalculating}
          className="h-6 px-2 rounded bg-amber-600/90 hover:bg-amber-600 text-white border border-white/30 text-[11px] font-semibold cursor-pointer disabled:opacity-50 shrink-0"
        >
          {recalculating ? 'गणना...' : 'NPA गणना चालवा'}
        </button>
      }
    />
  );
}
