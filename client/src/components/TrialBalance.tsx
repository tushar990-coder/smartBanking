import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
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
import {
  ReportNode,
  ExcludedOpeningLedger,
  TerijFilterMode,
  toMarathiDigits,
  clampBusinessDateToFy,
  normalizeNatureStr,
  inferNatureFromName,
  resolveGroupNatureFromDb,
  enrichTreeWithNature,
  computeTerijBreakdown,
  exportTerijPatrakExcel
} from '../utils/terijUtils';

// Backward-compatible named re-exports
export {
  toMarathiDigits,
  normalizeNatureStr,
  inferNatureFromName,
  resolveGroupNatureFromDb,
  enrichTreeWithNature
};

type TrialBalanceSignatureMode = '4-tier' | '3-tier' | 'statutory-auditor';

export interface TrialBalanceProps {
  variant?: 'standard' | 'namuna-n';
  defaultSignatureMode?: TrialBalanceSignatureMode;
  onClose?: () => void;
}

export default function TrialBalance({
  variant = 'standard',
  defaultSignatureMode = variant === 'namuna-n' ? 'statutory-auditor' : '4-tier',
  onClose
}: TrialBalanceProps) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const isNamunaN = variant === 'namuna-n';

  const [financialYears, setFinancialYears] = useState<any[]>([]);
  const [selectedFyId, setSelectedFyId] = useState<string>('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [reportData, setReportData] = useState<ReportNode[]>([]);
  const [meta, setMeta] = useState<{
    financialYearCode?: string | null;
    isOpeningBalanceLocked: boolean;
    pendingVouchersCount: number;
    pendingVouchersAmount: number;
    incomeExpenseOpeningLedgers: ExcludedOpeningLedger[];
    incomeExpenseOpeningNetDifference: number;
  }>({
    financialYearCode: null,
    isOpeningBalanceLocked: false,
    pendingVouchersCount: 0,
    pendingVouchersAmount: 0,
    incomeExpenseOpeningLedgers: [],
    incomeExpenseOpeningNetDifference: 0
  });

  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);
  const [filterMode, setFilterMode] = useState<TerijFilterMode>('active');
  const [viewMode, setViewMode] = useState<'terij1' | 'flat'>('terij1');
  const [digitMode, setDigitMode] = useState<'marathi' | 'english'>('marathi');
  const [signatureMode, setSignatureMode] = useState<TrialBalanceSignatureMode>(defaultSignatureMode);
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-portrait');
  const [searchTerm, setSearchTerm] = useState('');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('TrialBalance.pdf');

  const pdfUrlRef = useRef<string | null>(null);
  const requestSeqRef = useRef(0);
  const sansthaRef = useRef<any>(null);
  const branchesRef = useRef<any[]>([]);

  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId = effectiveBranch === null ? 'all' : String(effectiveBranch);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    fetchInitData();
    fetchSansthaDetails();
  }, []);

  const fetchSansthaDetails = async () => {
    try {
      const response = await axios.get('/api/SansthaDetails', { headers: getPdfAuthHeaders(user?.token) });
      if (response.data) {
        const parsed = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
        const item = Array.isArray(parsed) && parsed.length > 0 ? parsed[0] : (!Array.isArray(parsed) ? parsed : null);
        if (item) {
          setSansthaDetail(item);
          sansthaRef.current = item;
        }
      }
    } catch (err) {
      console.error('Failed to fetch sanstha detail', err);
    }
  };

  const fetchInitData = async () => {
    try {
      const headers = getPdfAuthHeaders(user?.token);
      const [resFy, resBranches] = await Promise.all([
        axios.get('/api/FinancialYears', { headers }),
        axios.get('/api/Branches', { headers })
      ]);

      const fyData = typeof resFy.data === 'string' ? JSON.parse(resFy.data) : resFy.data;
      if (fyData && Array.isArray(fyData)) {
        const sortedFys = [...fyData].sort(
          (a: any, b: any) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime()
        );
        setFinancialYears(sortedFys);

        const active = sortedFys.find((y: any) => y.isActive) || sortedFys[0];
        if (active) {
          const startIso = String(active.startDate).split('T')[0];
          const endIso = String(active.endDate).split('T')[0];
          setSelectedFyId(String(active.financialYearID));
          setFromDate(startIso);
          setToDate(
            active.isActive ? clampBusinessDateToFy(startIso, endIso, user?.businessDate) : endIso
          );
        }
      }

      const branchData = typeof resBranches.data === 'string' ? JSON.parse(resBranches.data) : resBranches.data;
      if (Array.isArray(branchData)) {
        setBranches(branchData);
        branchesRef.current = branchData;
      }
    } catch (error) {
      console.error('Failed to initialize Trial Balance data', error);
      setErrorMessage('आर्थिक वर्ष व शाखा माहिती लोड करताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.');
    }
  };

  const handleFinancialYearChange = (fyIdStr: string) => {
    setSelectedFyId(fyIdStr);
    const fy = financialYears.find((y: any) => String(y.financialYearID) === fyIdStr);
    if (!fy) return;
    const startIso = String(fy.startDate).split('T')[0];
    const endIso = String(fy.endDate).split('T')[0];
    setFromDate(startIso);
    setToDate(fy.isActive ? clampBusinessDateToFy(startIso, endIso, user?.businessDate) : endIso);
  };

  const handleManualDateChange = (kind: 'from' | 'to', val: string) => {
    if (kind === 'from') setFromDate(val);
    else setToDate(val);

    const nextFrom = kind === 'from' ? val : fromDate;
    const nextTo = kind === 'to' ? val : toDate;
    const matchingFy = financialYears.find((fy: any) => {
      const s = String(fy.startDate).split('T')[0];
      const e = String(fy.endDate).split('T')[0];
      return nextFrom >= s && nextTo <= e;
    });
    setSelectedFyId(matchingFy ? String(matchingFy.financialYearID) : 'custom');
  };

  const fetchReport = async () => {
    if (!fromDate || !toDate) return;
    if (fromDate > toDate) {
      setErrorMessage('प्रारंभ तारीख (पासून) ही अंतिम तारखेपेक्षा (पर्यंत) मोठी असू शकत नाही.');
      return;
    }

    const reqId = ++requestSeqRef.current;
    setLoading(true);
    setErrorMessage(null);
    try {
      const params = new URLSearchParams();
      params.append('fromDate', fromDate);
      params.append('toDate', toDate);
      if (selectedBranchId !== 'all') params.append('branchId', selectedBranchId);
      if (selectedFyId && selectedFyId !== 'custom') params.append('financialYearId', selectedFyId);
      if (filterMode === 'all') params.append('includeZeroBalances', 'true');

      const headers = getPdfAuthHeaders(user?.token);
      let res;
      try {
        res = await axios.get(`/api/Reports/TrialBalanceFull?${params.toString()}`, { headers });
      } catch (fullErr: any) {
        if (fullErr?.response?.status === 404) {
          res = await axios.get(`/api/Reports/TrialBalance?${params.toString()}`, { headers });
        } else {
          throw fullErr;
        }
      }
      if (reqId !== requestSeqRef.current) return;

      const payload = res.data;
      if (Array.isArray(payload)) {
        setReportData(payload);
        setMeta({
          financialYearCode: null,
          isOpeningBalanceLocked: false,
          pendingVouchersCount: 0,
          pendingVouchersAmount: 0,
          incomeExpenseOpeningLedgers: [],
          incomeExpenseOpeningNetDifference: 0
        });
      } else {
        setReportData(payload?.nodes || []);
        setMeta({
          financialYearCode: payload?.financialYearCode || null,
          isOpeningBalanceLocked: Boolean(payload?.isOpeningBalanceLocked),
          pendingVouchersCount: Number(payload?.pendingVouchersCount || 0),
          pendingVouchersAmount: Number(payload?.pendingVouchersAmount || 0),
          incomeExpenseOpeningLedgers: payload?.incomeExpenseOpeningLedgers || [],
          incomeExpenseOpeningNetDifference: Number(payload?.incomeExpenseOpeningNetDifference || 0)
        });
      }
    } catch (error: any) {
      if (reqId !== requestSeqRef.current) return;
      console.error('Error fetching Trial Balance', error);
      if (error instanceof UnauthorizedPdfError || error?.response?.status === 401) {
        const msg = 'सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.';
        setErrorMessage(msg);
        toast.error(msg);
      } else {
        const serverMsg = error?.response?.data?.message || error?.message || '';
        setErrorMessage(`तेरीज पत्रक लोड करताना तांत्रिक त्रुटी आली.${serverMsg ? ` (${serverMsg})` : ''}`);
      }
      setLoading(false);
    }
  };

  useEffect(() => {
    if (fromDate && toDate) {
      fetchReport();
    }
  }, [fromDate, toDate, selectedBranchId, selectedFyId, filterMode === 'all']);

  const enrichedReportData = useMemo(() => enrichTreeWithNature(reportData, []), [reportData]);

  const computed = useMemo(
    () => computeTerijBreakdown(enrichedReportData, filterMode, searchTerm),
    [enrichedReportData, filterMode, searchTerm]
  );

  const selectedBranchName =
    selectedBranchId === 'all'
      ? 'सर्व शाखा (एकत्रित)'
      : (branchesRef.current.length > 0 ? branchesRef.current : branches).find((b) => String(b.branchID) === String(selectedBranchId))?.branchName ||
        (branches.length === 1 ? branches[0].branchName : '');

  const fyCodeDisplay =
    meta.financialYearCode ||
    financialYears.find((y: any) => String(y.financialYearID) === selectedFyId)?.yearCode ||
    '-';

  // Render QuestPDF whenever computed data or display toggles change
  useEffect(() => {
    if (!enrichedReportData || enrichedReportData.length === 0) return;
    let active = true;

    const generatePdf = async () => {
      setLoading(true);
      setErrorMessage(null);
      try {
        const s = sansthaRef.current || sansthaDetail;
        const { format, orientation } = parsePaperPreset(paperPreset);

        const mapTerijRow = (r: any) => ({
          code: String(r.code ?? ''),
          name: String(r.name ?? ''),
          signedOpening: Number(r.signedOpening ?? 0),
          debit: Number(r.debit ?? 0),
          credit: Number(r.credit ?? 0),
          signedClosing: Number(r.signedClosing ?? 0),
          isContraOpen: Number(r.signedOpening ?? 0) < -0.004,
          isContraClose: Number(r.signedClosing ?? 0) < -0.004
        });

        const flatRows = computed.flatList.map((n) => {
          const opDr = n.openingType === 'Dr' ? Number(n.openingBalance || 0) : 0;
          const opCr = n.openingType === 'Cr' ? Number(n.openingBalance || 0) : 0;
          const clDr = n.closingType === 'Dr' ? Number(n.closingBalance || 0) : 0;
          const clCr = n.closingType === 'Cr' ? Number(n.closingBalance || 0) : 0;
          return {
            code: String(n.code || n.id || ''),
            name: String(n.name || ''),
            isGroup: Boolean(n.isGroup),
            level: 0,
            openingDr: opDr,
            openingCr: opCr,
            transDr: Number(n.totalDebit || 0),
            transCr: Number(n.totalCredit || 0),
            closingDr: clDr,
            closingCr: clCr
          };
        });

        const payload = {
          sansthaName: s?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(s),
          regNo: s?.registrationNo || '-',
          regDate: s?.registrationDate ? formatDateDmy(s.registrationDate) : '-',
          branchName: selectedBranchName || 'सर्व शाखा',
          financialYearCode: fyCodeDisplay === '-' ? '' : fyCodeDisplay,
          fromDate,
          toDate,
          variant,
          viewMode,
          signatureMode,
          isMarathiDigits: digitMode === 'marathi',
          pendingVouchersCount: meta.pendingVouchersCount,
          pendingVouchersAmount: meta.pendingVouchersAmount,
          isBalanced: computed.fullTally.isBalanced,
          closingDifference: computed.fullTally.closingDifference,
          section1Groups: [
            {
              heading: '१. देयता व भांडवल (Liabilities)',
              subTotalLabel: 'उप-एकूण देयता :',
              rows: computed.liabilityRows.map(mapTerijRow),
              totals: computed.liabilityTotals
            },
            {
              heading: '२. उत्पन्न / जमा बाजू (Income)',
              subTotalLabel: 'उप-एकूण उत्पन्न :',
              rows: computed.incomeRows.map(mapTerijRow),
              totals: computed.incomeTotals
            }
          ],
          section1Total: computed.sec1Totals,
          section2Groups: [
            {
              heading: '३. मालमत्ता व येणी (Assets)',
              subTotalLabel: 'उप-एकूण मालमत्ता :',
              rows: computed.assetRows.map(mapTerijRow),
              totals: computed.assetTotals
            },
            {
              heading: '४. खर्च / नावे बाजू (Expenses)',
              subTotalLabel: 'उप-एकूण खर्च :',
              rows: computed.expenseRows.map(mapTerijRow),
              totals: computed.expenseTotals
            }
          ],
          section2Total: computed.sec2Totals,
          flatRows,
          grossTotals: computed.grossTotals,
          format,
          orientation
        };

        const blob = await postQuestPdfBlob('/api/ReportPdf/TrialBalance', payload, user?.token);
        if (!active) return;
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        const nextUrl = URL.createObjectURL(blob);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
        const orientTag = orientation === 'portrait' ? 'Portrait' : 'Landscape';
        const prefix = isNamunaN ? 'TrialBalance_NamunaN' : 'TrialBalance';
        setFilename(`${prefix}_${format}_${orientTag}_${toDate}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setErrorMessage(err.message);
          toast.error(err.message);
        } else {
          setErrorMessage(err?.message || 'तेरीज पत्रक PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    generatePdf();
    return () => { active = false; };
  }, [computed, sansthaDetail, selectedBranchName, fyCodeDisplay, variant, viewMode, signatureMode, digitMode, paperPreset, meta.pendingVouchersCount, meta.pendingVouchersAmount]);

  const handleExportExcel = () => {
    if (computed.flatList.length === 0) {
      toast.error('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
      return;
    }
    exportTerijPatrakExcel({
      sansthaDetail,
      branchName: selectedBranchName,
      fyCode: fyCodeDisplay,
      fromDate,
      toDate,
      computed,
      filePrefix: isNamunaN ? 'Namuna_N_Terij_Patrak_No_1' : 'Terij_Patrak_No_1',
      reportTitle: isNamunaN ? "तेरीज पत्रक नं - १ (नमुना 'न')" : 'तेरीज पत्रक नं - १'
    });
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
          <option key={b.branchID} value={b.branchID?.toString()}>
            {b.branchName}
          </option>
        ))}
      </select>

      <select
        value={selectedFyId}
        onChange={(e) => handleFinancialYearChange(e.target.value)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-20 shrink-0"
        title="आर्थिक वर्ष"
      >
        {financialYears.map((fy: any) => (
          <option key={fy.financialYearID} value={String(fy.financialYearID)}>
            {fy.yearCode}
          </option>
        ))}
        {selectedFyId === 'custom' && <option value="custom">कस्टम</option>}
      </select>

      <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1 h-6 shrink-0">
        <CbsDateInput
          maxToday
          value={fromDate}
          onChange={(e) => handleManualDateChange('from', e.target.value)}
          className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[90px]"
        />
        <span className="text-[10px] text-slate-500 font-bold">ते</span>
        <CbsDateInput
          maxToday
          value={toDate}
          onChange={(e) => handleManualDateChange('to', e.target.value)}
          className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[90px]"
        />
      </div>

      <select
        value={viewMode}
        onChange={(e) => setViewMode(e.target.value as 'terij1' | 'flat')}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        title="अहवाल नमुना"
      >
        <option value="terij1">तेरीज १</option>
        <option value="flat">६-कॉलम</option>
      </select>

      <select
        value={filterMode}
        onChange={(e) => setFilterMode(e.target.value as TerijFilterMode)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        title="खाती फिल्टर"
      >
        <option value="active">सक्रिय</option>
        <option value="transactionsOnly">व्यवहार</option>
        <option value="all">सर्व</option>
      </select>

      <select
        value={digitMode}
        onChange={(e) => setDigitMode(e.target.value as 'marathi' | 'english')}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        title="अंक पद्धती"
      >
        <option value="marathi">मराठी</option>
        <option value="english">123</option>
      </select>

      <select
        value={signatureMode}
        onChange={(e) => setSignatureMode(e.target.value as TrialBalanceSignatureMode)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        title="स्वाक्षरी"
      >
        <option value="4-tier">४-स्तर</option>
        <option value="statutory-auditor">लेखापरीक्षक</option>
        <option value="3-tier">३-स्तर</option>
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
        title="कागद आकार"
      >
        <option value="a4-portrait">A4 पोर्ट्रेट</option>
        <option value="legal-portrait">Legal पोर्ट्रेट</option>
        <option value="a4-landscape">A4 लँडस्केप</option>
        <option value="legal-landscape">Legal लँडस्केप</option>
      </select>
    </>
  );

  return (
    <CbsQuestPdfReportViewer
      title={isNamunaN ? "तेरीज पत्रक नं - १ (नमुना 'न')" : 'तेरीज पत्रक (Trial Balance)'}
      pdfUrl={pdfUrl}
      filename={filename}
      loading={loading}
      loadingText="तेरीज पत्रक QuestPDF तयार होत आहे..."
      error={errorMessage}
      onView={fetchReport}
      onExportExcel={handleExportExcel}
      hasData={computed.flatList.length > 0}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
