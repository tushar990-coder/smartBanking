import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import CbsReportLayout, { formatDisplayDate, CbsPaperSize } from './common/CbsReportLayout';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import {
  Search,
  RefreshCw,
  LayoutGrid,
  ListFilter,
  CheckCircle2,
  AlertTriangle,
  BookOpen,
  FileText,
  Lock,
  Unlock,
  FileWarning,
  ChevronsDownUp,
  ChevronsUpDown
} from 'lucide-react';
import CbsDateInput from './common/CbsDateInput';
import {
  ReportNode,
  ExcludedOpeningLedger,
  TerijSectionRow,
  TerijGroupTotals,
  TerijFilterMode,
  toMarathiDigits,
  fmtCurrency,
  fmtTerijAmount,
  clampBusinessDateToFy,
  normalizeNatureStr,
  inferNatureFromName,
  resolveGroupNatureFromDb,
  enrichTreeWithNature,
  getNodeTotals,
  computeTerijBreakdown,
  filterTreeNodes,
  partitionTreeSections,
  buildSansthaTerijHeader,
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
}

const TreeNode: React.FC<{
  node: ReportNode;
  level: number;
  indexStr: string;
  isMarathiDigits: boolean;
  expandAllSignal: { version: number; expanded: boolean };
}> = ({ node, level, indexStr, isMarathiDigits, expandAllSignal }) => {
  const [expanded, setExpanded] = useState(true);

  useEffect(() => {
    if (expandAllSignal.version > 0) {
      setExpanded(expandAllSignal.expanded);
    }
  }, [expandAllSignal]);

  const hasChildren = Boolean(node.children && node.children.length > 0);
  const totals = useMemo(() => getNodeTotals(node), [node]);

  let netOpStr = '-';
  if (totals.opDr - totals.opCr >= 0.005) {
    netOpStr = `${fmtCurrency(totals.opDr - totals.opCr, isMarathiDigits)} Dr`;
  } else if (totals.opCr - totals.opDr >= 0.005) {
    netOpStr = `${fmtCurrency(totals.opCr - totals.opDr, isMarathiDigits)} Cr`;
  }

  let netClosingStr = '-';
  if (totals.clDr - totals.clCr >= 0.005) {
    netClosingStr = `${fmtCurrency(totals.clDr - totals.clCr, isMarathiDigits)} Dr`;
  } else if (totals.clCr - totals.clDr >= 0.005) {
    netClosingStr = `${fmtCurrency(totals.clCr - totals.clDr, isMarathiDigits)} Cr`;
  }

  const idxText = isMarathiDigits ? toMarathiDigits(indexStr) : indexStr;
  const codeRaw = node.isGroup
    ? node.displayOrder && node.displayOrder > 0
      ? `${node.displayOrder} -`
      : node.code
      ? `${node.code} -`
      : ''
    : `${node.code || node.id} -`;
  const codeText = isMarathiDigits ? toMarathiDigits(codeRaw) : codeRaw;

  return (
    <React.Fragment>
      <tr
        className={`hover:bg-slate-50 border-b border-slate-900 ${
          node.isGroup ? 'font-bold bg-slate-100/80 text-[11px] text-slate-950' : 'text-[11px] text-slate-900'
        }`}
      >
        <td className="border border-slate-900 p-1 text-center font-mono font-medium text-slate-700">
          {idxText}
        </td>
        <td className="border border-slate-900 p-1 align-middle" style={{ paddingLeft: `${level * 0.8 + 0.4}rem` }}>
          {hasChildren ? (
            <button
              type="button"
              onClick={() => setExpanded(!expanded)}
              className="mr-1.5 w-3.5 h-3.5 inline-flex items-center justify-center rounded bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-[9px] cursor-pointer print:hidden select-none"
            >
              {expanded ? '−' : '+'}
            </button>
          ) : (
            <span className="mr-1.5 w-3.5 inline-block print:hidden"></span>
          )}

          <span className="text-primary print:text-slate-950 font-mono font-bold text-[11px] mr-1.5">{codeText}</span>
          <span>{node.name}</span>
        </td>

        <td className="border border-slate-900 p-1 text-right font-mono font-medium whitespace-nowrap cbs-num-cell">
          {netOpStr}
        </td>
        <td className="border border-slate-900 p-1 text-right font-mono font-medium whitespace-nowrap text-red-700 print:text-slate-950 cbs-num-cell">
          {totals.transDr >= 0.005 ? fmtCurrency(totals.transDr, isMarathiDigits) : '-'}
        </td>
        <td className="border border-slate-900 p-1 text-right font-mono font-medium whitespace-nowrap text-emerald-800 print:text-slate-950 cbs-num-cell">
          {totals.transCr >= 0.005 ? fmtCurrency(totals.transCr, isMarathiDigits) : '-'}
        </td>
        <td className="border border-slate-900 p-1 text-right font-mono font-bold whitespace-nowrap text-slate-950 cbs-num-cell">
          {netClosingStr}
        </td>
      </tr>

      {expanded &&
        hasChildren &&
        node.children.map((child, idx) => (
          <TreeNode
            key={`${child.id}-${idx}`}
            node={child}
            level={level + 1}
            indexStr={`${indexStr}.${idx + 1}`}
            isMarathiDigits={isMarathiDigits}
            expandAllSignal={expandAllSignal}
          />
        ))}
    </React.Fragment>
  );
};

export default function TrialBalance({
  variant = 'standard',
  defaultSignatureMode = variant === 'namuna-n' ? 'statutory-auditor' : '4-tier'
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
  const [viewMode, setViewMode] = useState<'terij1' | 'flat' | 'tree'>('terij1');
  const [digitMode, setDigitMode] = useState<'marathi' | 'english'>('marathi');
  const [signatureMode, setSignatureMode] = useState<TrialBalanceSignatureMode>(defaultSignatureMode);
  const [paperSize] = useState<CbsPaperSize>('a4-portrait');
  const [searchTerm, setSearchTerm] = useState('');
  const [expandAllSignal, setExpandAllSignal] = useState({ version: 0, expanded: true });

  const requestSeqRef = useRef(0);

  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId = effectiveBranch === null ? 'all' : String(effectiveBranch);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);

  useEffect(() => {
    fetchInitData();
    fetchSansthaDetails();
  }, []);

  const fetchSansthaDetails = async () => {
    try {
      const response = await axios.get('/api/SansthaDetails');
      if (response.data) {
        const parsed = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
        if (Array.isArray(parsed) && parsed.length > 0) {
          setSansthaDetail(parsed[0]);
        } else if (parsed && !Array.isArray(parsed)) {
          setSansthaDetail(parsed);
        }
      }
    } catch (err) {
      console.error('Failed to fetch sanstha detail', err);
    }
  };

  const fetchInitData = async () => {
    try {
      const [resFy, resBranches] = await Promise.all([
        axios.get('/api/FinancialYears'),
        axios.get('/api/Branches')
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

      let res;
      try {
        res = await axios.get(`/api/Reports/TrialBalanceFull?${params.toString()}`);
      } catch (fullErr: any) {
        if (fullErr?.response?.status === 404) {
          // Graceful fallback if backend hasn't restarted yet with /TrialBalanceFull
          res = await axios.get(`/api/Reports/TrialBalance?${params.toString()}`);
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
      const serverMsg = error?.response?.data?.message || error?.message || '';
      setErrorMessage(`तेरीज पत्रक लोड करताना तांत्रिक त्रुटी आली.${serverMsg ? ` (${serverMsg})` : ''}`);
    } finally {
      if (reqId === requestSeqRef.current) {
        setLoading(false);
      }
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

  const filteredTree = useMemo(
    () => filterTreeNodes(enrichedReportData, filterMode, searchTerm),
    [enrichedReportData, filterMode, searchTerm]
  );

  const { section1TreeNodes, section2TreeNodes } = useMemo(
    () => partitionTreeSections(filteredTree),
    [filteredTree]
  );

  const isMarathiDigits = digitMode === 'marathi';
  const { fullTally } = computed;

  const selectedBranchName =
    selectedBranchId === 'all'
      ? 'सर्व शाखा (एकत्रित)'
      : branches.find((b) => String(b.branchID) === String(selectedBranchId))?.branchName ||
        (branches.length === 1 ? branches[0].branchName : '');

  const fyCodeDisplay =
    meta.financialYearCode ||
    financialYears.find((y: any) => String(y.financialYearID) === selectedFyId)?.yearCode ||
    '-';

  const sansthaHeader = useMemo(
    () => buildSansthaTerijHeader(sansthaDetail, selectedBranchName, isMarathiDigits),
    [sansthaDetail, selectedBranchName, isMarathiDigits]
  );

  const fromDisplayRaw = formatDisplayDate(fromDate);
  const toDisplayRaw = formatDisplayDate(toDate);
  const fromDisplay = isMarathiDigits ? toMarathiDigits(fromDisplayRaw) : fromDisplayRaw;
  const toDisplay = isMarathiDigits ? toMarathiDigits(toDisplayRaw) : toDisplayRaw;
  const periodTextStr = `दिनांक : ${fromDisplay} ते ${toDisplay} अखेर`;

  const handleExportExcel = () => {
    if (computed.flatList.length === 0) {
      setErrorMessage('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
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

  const handlePrint = () => {
    window.print();
  };

  const renderTerijSectionHeader = (sectionTitle: string) => (
    <div className="mb-1.5">
      {/* Institution Header Box (100% Dynamic from DB — Zero Hardcoded Demo Data) */}
      <div className="border border-slate-900 px-3 py-2 text-center text-slate-950 bg-white">
        <div className="flex flex-wrap justify-between items-center text-[11px] font-bold px-1 mb-0.5 gap-2">
          <div className="text-left">
            <span>रजि. नं.- </span>
            <span className="font-mono">{sansthaHeader.regNoText}</span>
          </div>
          <div className="text-center">
            <span>शाखा: </span>
            <span>{sansthaHeader.branchText}</span>
            {fyCodeDisplay !== '-' && (
              <span className="ml-2 font-mono">
                | आ.व.: {isMarathiDigits ? toMarathiDigits(fyCodeDisplay) : fyCodeDisplay}
              </span>
            )}
          </div>
          <div className="text-right">
            <span>रजि.दि.- </span>
            <span className="font-mono">{sansthaHeader.regDateText}</span>
          </div>
        </div>
        <h1 className="text-base sm:text-lg font-extrabold tracking-wide text-slate-950">
          {sansthaHeader.sansthaName}
        </h1>
        {sansthaHeader.addressLine && (
          <p className="text-xs font-bold text-slate-900 mt-0.5">{sansthaHeader.addressLine}</p>
        )}
      </div>

      {/* Section Title (Left) | तेरीज पत्रक नं - १ (Center Box) | दिनांक (Right) */}
      <div className="flex items-end justify-between mt-2 mb-1 px-0.5">
        <div className="w-1/3 text-left font-extrabold text-xs sm:text-sm text-slate-950">
          {sectionTitle}
        </div>
        <div className="w-1/3 text-center">
          <span className="inline-block border border-slate-700 px-4 py-0.5 font-extrabold text-sm sm:text-base text-slate-950 bg-white">
            {isNamunaN
              ? isMarathiDigits
                ? "तेरीज पत्रक नं - १ (नमुना 'न')"
                : "तेरीज पत्रक नं - 1 (नमुना 'न')"
              : isMarathiDigits
              ? 'तेरीज पत्रक नं - १'
              : 'तेरीज पत्रक नं - 1'}
          </span>
        </div>
        <div className="w-1/3 text-right font-bold text-[11px] sm:text-xs text-slate-950">
          {periodTextStr}
        </div>
      </div>
    </div>
  );

  const renderTerijRowsGroup = (
    rows: TerijSectionRow[],
    subHeading: string,
    subTotalLabel: string,
    subTotals: TerijGroupTotals,
    keyPrefix: string
  ) => {
    if (rows.length === 0) return null;
    return (
      <React.Fragment>
        <tr className="bg-slate-100/90 print:bg-slate-50 font-extrabold text-slate-950 text-[11px]">
          <td colSpan={5} className="border border-slate-900 py-1 px-2.5 text-left">
            {subHeading}
          </td>
        </tr>
        {rows.map((row) => {
          const codeText = isMarathiDigits ? toMarathiDigits(row.code) : row.code;
          const isContraOpen = row.signedOpening < -0.004;
          const isContraClose = row.signedClosing < -0.004;
          return (
            <tr key={`${keyPrefix}-${row.id}`} className="hover:bg-slate-50 text-slate-950 text-[11.5px]">
              <td className="border border-slate-900 py-0.5 px-2.5 text-left font-medium">
                <span className="font-mono mr-1.5">{codeText}</span>
                <span>{row.name}</span>
                {isContraClose && (
                  <span className="ml-1.5 text-[9px] font-bold text-red-700 bg-red-50 border border-red-200 px-1 rounded print:border-0">
                    विपरीत
                  </span>
                )}
              </td>
              <td
                className={`border border-slate-900 py-0.5 px-2 text-right font-mono cbs-num-cell ${
                  isContraOpen ? 'text-red-700 font-bold' : ''
                }`}
              >
                {fmtTerijAmount(row.signedOpening, isMarathiDigits)}
              </td>
              <td className="border border-slate-900 py-0.5 px-2 text-right font-mono cbs-num-cell">
                {fmtTerijAmount(row.debit, isMarathiDigits)}
              </td>
              <td className="border border-slate-900 py-0.5 px-2 text-right font-mono cbs-num-cell">
                {fmtTerijAmount(row.credit, isMarathiDigits)}
              </td>
              <td
                className={`border border-slate-900 py-0.5 px-2 text-right font-mono cbs-num-cell ${
                  isContraClose ? 'text-red-700 font-bold' : ''
                }`}
              >
                {fmtTerijAmount(row.signedClosing, isMarathiDigits)}
              </td>
            </tr>
          );
        })}
        <tr className="bg-slate-50 font-bold text-slate-950 text-[11px]">
          <td className="border border-slate-900 py-1 px-3 text-right">{subTotalLabel}</td>
          <td className="border border-slate-900 py-1 px-2 text-right font-mono cbs-num-cell">
            {fmtTerijAmount(subTotals.opening, isMarathiDigits)}
          </td>
          <td className="border border-slate-900 py-1 px-2 text-right font-mono cbs-num-cell">
            {fmtTerijAmount(subTotals.debit, isMarathiDigits)}
          </td>
          <td className="border border-slate-900 py-1 px-2 text-right font-mono cbs-num-cell">
            {fmtTerijAmount(subTotals.credit, isMarathiDigits)}
          </td>
          <td className="border border-slate-900 py-1 px-2 text-right font-mono cbs-num-cell">
            {fmtTerijAmount(subTotals.closing, isMarathiDigits)}
          </td>
        </tr>
      </React.Fragment>
    );
  };

  const renderReconciliationSummaryBlock = () => (
    <div className="mt-2.5 border border-slate-900 bg-white text-xs text-slate-950 break-inside-avoid">
      <div className="bg-slate-100 border-b border-slate-900 px-2.5 py-1 font-extrabold flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span>संपूर्ण तेरीज ताळमेळ सारांश (Full Trial Balance Reconciliation)</span>
        {computed.isSubsetFiltered && (
          <span className="text-[10px] font-semibold text-amber-800 print:text-slate-700">
            (टीप: फिल्टर/शोध सुरू असला तरी ताळमेळ संपूर्ण खात्यांवर मोजला आहे)
          </span>
        )}
      </div>

      <table className="w-full border-collapse text-[11px]">
        <thead>
          <tr className="bg-slate-50 font-bold text-center border-b border-slate-900">
            <th className="border-r border-slate-900 py-1 px-2 text-left w-[36%]">विभाग</th>
            <th className="border-r border-slate-900 py-1 px-2 text-right w-[16%]">आरंभीची शिल्लक</th>
            <th className="border-r border-slate-900 py-1 px-2 text-right w-[16%]">एकूण नावे (Dr)</th>
            <th className="border-r border-slate-900 py-1 px-2 text-right w-[16%]">एकूण जमा (Cr)</th>
            <th className="py-1 px-2 text-right w-[16%]">अखेरची शिल्लक</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-slate-300 font-semibold">
            <td className="border-r border-slate-900 py-1 px-2 text-left">
              भांडवल / देयता व उत्पन्न (विभाग १)
            </td>
            <td className="border-r border-slate-900 py-1 px-2 text-right font-mono cbs-num-cell">
              {fmtTerijAmount(fullTally.sec1.opening, isMarathiDigits)}
            </td>
            <td className="border-r border-slate-900 py-1 px-2 text-right font-mono cbs-num-cell">
              {fmtTerijAmount(fullTally.sec1.debit, isMarathiDigits)}
            </td>
            <td className="border-r border-slate-900 py-1 px-2 text-right font-mono cbs-num-cell">
              {fmtTerijAmount(fullTally.sec1.credit, isMarathiDigits)}
            </td>
            <td className="py-1 px-2 text-right font-mono cbs-num-cell">
              {fmtTerijAmount(fullTally.sec1.closing, isMarathiDigits)}
            </td>
          </tr>
          <tr className="border-b border-slate-900 font-semibold">
            <td className="border-r border-slate-900 py-1 px-2 text-left">
              संपत्ती / मालमत्ता व खर्च (विभाग २)
            </td>
            <td className="border-r border-slate-900 py-1 px-2 text-right font-mono cbs-num-cell">
              {fmtTerijAmount(fullTally.sec2.opening, isMarathiDigits)}
            </td>
            <td className="border-r border-slate-900 py-1 px-2 text-right font-mono cbs-num-cell">
              {fmtTerijAmount(fullTally.sec2.debit, isMarathiDigits)}
            </td>
            <td className="border-r border-slate-900 py-1 px-2 text-right font-mono cbs-num-cell">
              {fmtTerijAmount(fullTally.sec2.credit, isMarathiDigits)}
            </td>
            <td className="py-1 px-2 text-right font-mono cbs-num-cell">
              {fmtTerijAmount(fullTally.sec2.closing, isMarathiDigits)}
            </td>
          </tr>
          <tr className="bg-slate-100 font-extrabold">
            <td className="border-r border-slate-900 py-1 px-2 text-left">
              एकूण व्यवहार / शिल्लक तफावत
            </td>
            <td
              className={`border-r border-slate-900 py-1 px-2 text-right font-mono cbs-num-cell ${
                fullTally.isOpeningBalanced ? 'text-emerald-800 print:text-slate-950' : 'text-rose-700'
              }`}
            >
              {fullTally.isOpeningBalanced
                ? 'जुळले (०.००)'
                : `फरक: ${fmtTerijAmount(fullTally.openingDifference, isMarathiDigits)}`}
            </td>
            <td className="border-r border-slate-900 py-1 px-2 text-right font-mono cbs-num-cell">
              {fmtTerijAmount(fullTally.grandDebit, isMarathiDigits)}
            </td>
            <td className="border-r border-slate-900 py-1 px-2 text-right font-mono cbs-num-cell">
              {fmtTerijAmount(fullTally.grandCredit, isMarathiDigits)}
            </td>
            <td
              className={`py-1 px-2 text-right font-mono cbs-num-cell ${
                fullTally.isClosingBalanced ? 'text-emerald-800 print:text-slate-950' : 'text-rose-700'
              }`}
            >
              {fullTally.isClosingBalanced
                ? 'जुळले (०.००)'
                : `फरक: ${fmtTerijAmount(fullTally.closingDifference, isMarathiDigits)}`}
            </td>
          </tr>
        </tbody>
      </table>

      <div className="text-center py-1.5 border-t border-slate-900 bg-white">
        {fullTally.isBalanced ? (
          <span className="font-extrabold text-sm tracking-wide text-emerald-800 print:text-slate-950">
            ✓ तेरीज जुळले — Account Tallied (आरंभीची शिल्लक, व्यवहार व अखेरची शिल्लक १००% जुळले)
          </span>
        ) : (
          <span className="font-extrabold text-sm tracking-wide text-rose-700">
            ⚠ Account Not Tallied — आरंभीचा फरक: ₹{fmtTerijAmount(fullTally.openingDifference, isMarathiDigits)} | व्यवहार
            फरक: ₹{fmtTerijAmount(fullTally.transactionDifference, isMarathiDigits)} | अखेरचा फरक: ₹
            {fmtTerijAmount(fullTally.closingDifference, isMarathiDigits)}
          </span>
        )}
      </div>
    </div>
  );

  // CBS Unified Toolbar Controls
  const filterToolbarControls = (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      {/* View Type Toggle */}
      <div className="inline-flex rounded-sm border border-slate-300 p-0.5 bg-slate-50 h-6 items-center">
        <button
          type="button"
          onClick={() => setViewMode('terij1')}
          className={`px-1.5 py-0.5 text-[10px] font-bold rounded-xs transition-all flex items-center gap-0.5 cursor-pointer ${
            viewMode === 'terij1' ? 'bg-primary text-white shadow-2xs' : 'text-slate-700 hover:text-slate-900'
          }`}
          title="पान १: भांडवल/देयता व उत्पन्न | पान २: संपत्ती/मालमत्ता व खर्च"
        >
          <FileText size={10} />
          <span>तेरीज पत्रक नं-१</span>
        </button>
        <button
          type="button"
          onClick={() => setViewMode('flat')}
          className={`px-1.5 py-0.5 text-[10px] font-bold rounded-xs transition-all flex items-center gap-0.5 cursor-pointer ${
            viewMode === 'flat' ? 'bg-primary text-white shadow-2xs' : 'text-slate-700 hover:text-slate-900'
          }`}
        >
          <LayoutGrid size={10} />
          <span>सरळ यादी</span>
        </button>
        <button
          type="button"
          onClick={() => setViewMode('tree')}
          className={`px-1.5 py-0.5 text-[10px] font-bold rounded-xs transition-all flex items-center gap-0.5 cursor-pointer ${
            viewMode === 'tree' ? 'bg-primary text-white shadow-2xs' : 'text-slate-700 hover:text-slate-900'
          }`}
        >
          <ListFilter size={10} />
          <span>ग्रुप ट्री</span>
        </button>
      </div>

      {/* Financial Year Selector */}
      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-700 whitespace-nowrap">आर्थिक वर्ष:</label>
        <select
          value={selectedFyId}
          onChange={(e) => handleFinancialYearChange(e.target.value)}
          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] font-medium bg-white focus:outline-none focus:border-primary w-24"
        >
          {financialYears.map((fy: any) => (
            <option key={fy.financialYearID} value={String(fy.financialYearID)}>
              {fy.yearCode}
            </option>
          ))}
          {selectedFyId === 'custom' && <option value="custom">कस्टम</option>}
        </select>
      </div>

      {/* Branch Selector (Always Visible so Active Branch is Always Clear) */}
      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-700 whitespace-nowrap">शाखा:</label>
        <select
          value={selectedBranchId}
          disabled={!isHOUser || branches.length <= 1}
          onChange={(e) => setSelectedBranchId(e.target.value)}
          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] font-medium bg-white focus:outline-none focus:border-primary max-w-[115px] disabled:bg-slate-100 disabled:text-slate-600"
        >
          {isHOUser && branches.length > 1 && <option value="all">सर्व शाखा (All)</option>}
          {(isHOUser || !lockedBranchId
            ? branches
            : branches.filter((b) => Number(b.branchID) === Number(lockedBranchId))
          ).map((b) => (
            <option key={b.branchID} value={b.branchID.toString()}>
              {b.branchName}
            </option>
          ))}
        </select>
      </div>

      {/* Dates */}
      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-700 whitespace-nowrap">पासून:</label>
        <CbsDateInput
          maxToday
          value={fromDate}
          onChange={(e) => handleManualDateChange('from', e.target.value)}
          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] font-mono bg-white focus:outline-none focus:border-primary"
        />
      </div>

      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-700 whitespace-nowrap">पर्यंत:</label>
        <CbsDateInput
          maxToday
          value={toDate}
          onChange={(e) => handleManualDateChange('to', e.target.value)}
          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] font-mono bg-white focus:outline-none focus:border-primary"
        />
      </div>

      {/* View Button */}
      <button
        type="button"
        onClick={fetchReport}
        disabled={loading}
        className="h-6 bg-primary hover:opacity-90 text-white px-2.5 rounded text-[11px] font-bold shadow-2xs transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
      >
        <RefreshCw size={11} className={loading ? 'animate-spin' : ''} />
        <span>पहा</span>
      </button>
    </div>
  );

  const toolbarSecondRow = (
    <div className="flex flex-wrap items-center justify-between gap-2 w-full text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <select
          value={filterMode}
          onChange={(e) => setFilterMode(e.target.value as TerijFilterMode)}
          className="h-6 border border-slate-300 rounded px-1.5 text-[10.5px] font-semibold bg-white focus:outline-none focus:border-primary text-primary"
        >
          <option value="active">सक्रिय खाती (Active)</option>
          <option value="transactionsOnly">फक्त व्यवहार झालेली खाती</option>
          <option value="all">सर्व खाती (शून्य शिल्लकसह)</option>
        </select>

        <select
          value={digitMode}
          onChange={(e) => setDigitMode(e.target.value as 'marathi' | 'english')}
          className="h-6 border border-slate-300 rounded px-1.5 text-[10.5px] font-semibold bg-white focus:outline-none focus:border-primary"
        >
          <option value="marathi">मराठी अंक (१, २, ३)</option>
          <option value="english">इंग्रजी अंक (1, 2, 3)</option>
        </select>

        <select
          value={signatureMode}
          onChange={(e) => setSignatureMode(e.target.value as TrialBalanceSignatureMode)}
          className="h-6 border border-slate-300 rounded px-1.5 text-[10.5px] bg-white focus:outline-none focus:border-primary"
        >
          <option value="4-tier">४-स्तरीय स्वाक्षरी</option>
          <option value="3-tier">३-स्तरीय स्वाक्षरी</option>
          <option value="statutory-auditor">वैधानिक लेखापरीक्षक सह</option>
        </select>

        {viewMode === 'tree' && (
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => setExpandAllSignal((s) => ({ version: s.version + 1, expanded: true }))}
              className="h-6 px-1.5 border border-slate-300 rounded bg-white hover:bg-slate-100 text-[10px] font-semibold text-slate-700 inline-flex items-center gap-0.5 cursor-pointer"
              title="सर्व गट उघडा"
            >
              <ChevronsUpDown size={11} />
              <span>सर्व उघडा</span>
            </button>
            <button
              type="button"
              onClick={() => setExpandAllSignal((s) => ({ version: s.version + 1, expanded: false }))}
              className="h-6 px-1.5 border border-slate-300 rounded bg-white hover:bg-slate-100 text-[10px] font-semibold text-slate-700 inline-flex items-center gap-0.5 cursor-pointer"
              title="सर्व गट बंद करा"
            >
              <ChevronsDownUp size={11} />
              <span>सर्व बंद</span>
            </button>
          </div>
        )}
      </div>

      <div className="relative w-44 sm:w-56">
        <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          placeholder="खाते नाव किंवा कोड शोधा..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full pl-6 pr-2 py-0.5 h-6 border border-slate-300 rounded text-[10.5px] focus:outline-none focus:border-primary bg-white"
        />
      </div>
    </div>
  );

  // Compact CBS Summary Strip
  const summaryBanner = (
    <div className="space-y-1.5">
      {errorMessage && (
        <div className="flex items-center gap-1.5 bg-red-50 border border-red-300 text-red-800 px-2.5 py-1.5 rounded text-[11px] font-semibold no-print">
          <AlertTriangle size={14} className="text-red-600 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-center text-xs">
        <div>
          <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">एकूण लेजर्स संख्या</span>
          <strong className="text-primary text-[11px] font-mono">
            {isMarathiDigits ? toMarathiDigits(computed.flatList.length) : computed.flatList.length} खाती (वि.१:{' '}
            {isMarathiDigits ? toMarathiDigits(computed.section1Rows.length) : computed.section1Rows.length} | वि.२:{' '}
            {isMarathiDigits ? toMarathiDigits(computed.section2Rows.length) : computed.section2Rows.length})
          </strong>
        </div>
        <div>
          <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">एकूण नावे व्यवहार</span>
          <strong className="text-red-700 font-mono text-[11px]">
            ₹ {fmtCurrency(fullTally.grandDebit, isMarathiDigits)}
          </strong>
        </div>
        <div>
          <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">एकूण जमा व्यवहार</span>
          <strong className="text-emerald-700 font-mono text-[11px]">
            ₹ {fmtCurrency(fullTally.grandCredit, isMarathiDigits)}
          </strong>
        </div>
        <div>
          <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">आरंभिक शिल्लक लॉक</span>
          {meta.isOpeningBalanceLocked ? (
            <strong className="text-emerald-700 font-bold text-[10.5px] inline-flex items-center gap-1">
              <Lock size={11} className="stroke-[2.5]" />
              <span>लॉक (Verified)</span>
            </strong>
          ) : (
            <strong className="text-amber-700 font-bold text-[10.5px] inline-flex items-center gap-1">
              <Unlock size={11} className="stroke-[2.5]" />
              <span>अनलॉक</span>
            </strong>
          )}
        </div>
        <div className="sm:text-right">
          <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">संपूर्ण तेरीज ताळा स्थिती</span>
          {fullTally.isBalanced ? (
            <span className="inline-flex items-center gap-1 text-emerald-700 font-bold text-xs font-mono">
              <CheckCircle2 size={13} className="stroke-[2.5]" />
              Account Tallied
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-rose-700 font-bold text-xs font-mono">
              <AlertTriangle size={13} className="stroke-[2.5]" />
              तफावत: ₹{' '}
              {fmtCurrency(
                Math.max(fullTally.closingDifference, fullTally.openingDifference, fullTally.transactionDifference),
                isMarathiDigits
              )}
            </span>
          )}
        </div>
      </div>

      {(computed.isSubsetFiltered || meta.pendingVouchersCount > 0 || meta.incomeExpenseOpeningLedgers.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200 text-[10.5px] no-print">
          {computed.isSubsetFiltered && (
            <div className="flex items-center gap-1 bg-blue-50 border border-blue-300 text-blue-900 px-2 py-0.5 rounded font-semibold">
              <AlertTriangle size={12} className="text-blue-600 shrink-0" />
              <span>
                फिल्टर / शोध सक्रिय: एकूण {fullTally.totalLedgerCount} पैकी {computed.flatList.length} खाती दिसत आहेत —
                वरील ताळमेळ संपूर्ण तेरीजवर आधारित आहे.
              </span>
            </div>
          )}
          {meta.pendingVouchersCount > 0 && (
            <div className="flex items-center gap-1 bg-amber-50 border border-amber-300 text-amber-900 px-2 py-0.5 rounded font-semibold">
              <AlertTriangle size={12} className="text-amber-600 shrink-0" />
              <span>
                सूचना: <b>{meta.pendingVouchersCount}</b> प्रलंबित (Pending) व्हाउचर्स (₹
                {fmtCurrency(meta.pendingVouchersAmount, isMarathiDigits)}) मंजुरीअभावी तेरीजमध्ये समाविष्ट नाहीत.
              </span>
            </div>
          )}
          {meta.incomeExpenseOpeningLedgers.length > 0 && (
            <div className="flex items-center gap-1 bg-rose-50 border border-rose-300 text-rose-900 px-2 py-0.5 rounded font-semibold">
              <FileWarning size={12} className="text-rose-700 shrink-0" />
              <span>
                ऑडिट सूचना: <b>{meta.incomeExpenseOpeningLedgers.length}</b> उत्पन्न/खर्च किंवा गट नसलेल्या खात्यांवर
                आरंभिक शिल्लक आढळली (निव्वळ प्रभाव ₹{fmtCurrency(meta.incomeExpenseOpeningNetDifference, isMarathiDigits)}) —
                त्यामुळे ताळेबंदात फरक येऊ शकतो.
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );

  const signatureTitles =
    signatureMode === 'statutory-auditor'
      ? [
          { title: 'अध्यक्ष / चेअरमन', subtitle: '(Chairman)' },
          { title: 'संचालक मंडळ', subtitle: '(Board of Directors)' },
          { title: 'व्यवस्थापक / मानद सचिव', subtitle: '(Manager / Secretary)' },
          { title: 'प्रमाणित वैधानिक लेखापरीक्षक', subtitle: '(Certified Statutory Auditor)' }
        ]
      : signatureMode === '3-tier'
      ? [
          { title: 'लेखापाल / तपासनीस', subtitle: '(Accountant / Checker)' },
          { title: 'शाखा व्यवस्थापक / मानद सचिव', subtitle: '(Manager / Secretary)' },
          { title: 'अध्यक्ष / चेअरमन', subtitle: '(Chairman)' }
        ]
      : [
          { title: 'लिपिक / तेरीज लेखक', subtitle: '(Clerk / Maker)' },
          { title: 'लेखापाल / तपासनीस', subtitle: '(Accountant / Checker)' },
          { title: 'शाखा व्यवस्थापक / मानद सचिव', subtitle: '(Manager / Secretary)' },
          { title: 'अध्यक्ष / संचालक मंडळ', subtitle: '(Chairman / Board of Directors)' }
        ];

  return (
    <CbsReportLayout
      defaultPaperSize={paperSize}
      allowPaperSizeToggle={true}
      titleStyle="classic-badge"
      reportTitle={isNamunaN ? "तेरीज पत्रक नं - १ (नमुना 'न')" : 'तेरीज पत्रक नं - १'}
      reportSubtitle={isNamunaN ? 'Namuna N Trial Balance Report' : 'Trial Balance Report'}
      periodText={periodTextStr}
      branchName={selectedBranchName}
      sansthaInfo={sansthaDetail}
      customHeader={<div className="hidden" />}
      summaryBanner={summaryBanner}
      signatureTier={signatureMode === '3-tier' ? '3-tier' : '4-tier'}
      signatureTitles={signatureTitles}
      onExportExcel={handleExportExcel}
      onPrint={handlePrint}
      extraToolbarControls={filterToolbarControls}
      toolbarSecondRow={toolbarSecondRow}
      isLoading={loading}
      hasData={computed.flatList.length > 0}
      preparedBy={user?.username || 'Admin'}
      emptyState={
        <div className="bg-white p-12 text-center text-slate-500 rounded-xs border border-slate-200 shadow-xs max-w-4xl mx-auto">
          <BookOpen size={36} className="mx-auto mb-2 text-primary/40" />
          <p className="font-semibold text-xs text-slate-700">
            {errorMessage || 'या कालावधीत कोणतीही तेरीज नोंद आढळली नाही.'}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">कृपया कालावधी निवडून &apos;पहा&apos; बटणावर क्लिक करा.</p>
        </div>
      }
    >
      {viewMode === 'terij1' ? (
        <div className="space-y-6 print:space-y-0">
          {/* ================================================================= */}
          {/* PAGE 1: भांडवल / देयता व उत्पन्न (Capital/Liabilities + Income)    */}
          {/* ================================================================= */}
          <div>
            {renderTerijSectionHeader('भांडवल / देयता व उत्पन्न')}

            <table className="cbs-table w-full border-collapse border border-slate-900 text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-950 border-b border-slate-900 text-center font-bold text-xs">
                  <th className="border border-slate-900 py-1.5 px-2 w-[36%] text-center">खाते नाव</th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-center leading-tight">
                    आरंभीची शिल्लक
                    <br />
                    <span className="font-mono text-[11px]">{fromDisplay}</span>
                  </th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-center">नावे (Dr)</th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-center">जमा (Cr)</th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-center leading-tight">
                    अखेरची शिल्लक
                    <br />
                    <span className="font-mono text-[11px]">{toDisplay}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {renderTerijRowsGroup(
                  computed.liabilityRows,
                  'अ) भांडवल व देयता (Capital & Liabilities)',
                  'उप-बेरीज (भांडवल व देयता):',
                  computed.liabilityTotals,
                  'sec1-liab'
                )}
                {renderTerijRowsGroup(
                  computed.incomeRows,
                  'ब) उत्पन्न खाती (Income)',
                  'उप-बेरीज (उत्पन्न खाती):',
                  computed.incomeTotals,
                  'sec1-inc'
                )}
              </tbody>
              <tfoot>
                <tr className="bg-slate-200 print:bg-slate-100 font-extrabold text-slate-950 border-t-2 border-b-2 border-slate-900 text-xs">
                  <td className="border border-slate-900 py-1.5 px-3 text-right">
                    एकूण विभाग १ (भांडवल / देयता व उत्पन्न)
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono cbs-num-cell">
                    {fmtTerijAmount(computed.sec1Totals.opening, isMarathiDigits)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono cbs-num-cell">
                    {fmtTerijAmount(computed.sec1Totals.debit, isMarathiDigits)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono cbs-num-cell">
                    {fmtTerijAmount(computed.sec1Totals.credit, isMarathiDigits)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono cbs-num-cell">
                    {fmtTerijAmount(computed.sec1Totals.closing, isMarathiDigits)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* ================================================================= */}
          {/* PAGE 2: संपत्ती / मालमत्ता व खर्च (Assets + Expenses)               */}
          {/* ================================================================= */}
          <div className="pt-4 print:pt-0 break-before-page" style={{ pageBreakBefore: 'always' }}>
            {renderTerijSectionHeader('संपत्ती / मालमत्ता व खर्च')}

            <table className="cbs-table w-full border-collapse border border-slate-900 text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-950 border-b border-slate-900 text-center font-bold text-xs">
                  <th className="border border-slate-900 py-1.5 px-2 w-[36%] text-center">खाते नाव</th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-center leading-tight">
                    आरंभीची शिल्लक
                    <br />
                    <span className="font-mono text-[11px]">{fromDisplay}</span>
                  </th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-center">नावे (Dr)</th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-center">जमा (Cr)</th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-center leading-tight">
                    अखेरची शिल्लक
                    <br />
                    <span className="font-mono text-[11px]">{toDisplay}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {renderTerijRowsGroup(
                  computed.assetRows,
                  'अ) संपत्ती व मालमत्ता (Assets & Property)',
                  'उप-बेरीज (संपत्ती व मालमत्ता):',
                  computed.assetTotals,
                  'sec2-asset'
                )}
                {renderTerijRowsGroup(
                  computed.expenseRows,
                  'ब) खर्च खाती (Expenses)',
                  'उप-बेरीज (खर्च खाती):',
                  computed.expenseTotals,
                  'sec2-exp'
                )}
              </tbody>
              <tfoot>
                {/* Accurate Section 2 Subtotal (Matches Vertical Sum AND Horizontal Opening + Dr - Cr = Closing!) */}
                <tr className="bg-slate-100 font-extrabold text-slate-950 border-t-2 border-slate-900 text-xs">
                  <td className="border border-slate-900 py-1.5 px-3 text-right">
                    एकूण विभाग २ (संपत्ती / मालमत्ता व खर्च)
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono cbs-num-cell">
                    {fmtTerijAmount(computed.sec2Totals.opening, isMarathiDigits)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono cbs-num-cell">
                    {fmtTerijAmount(computed.sec2Totals.debit, isMarathiDigits)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono cbs-num-cell">
                    {fmtTerijAmount(computed.sec2Totals.credit, isMarathiDigits)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono cbs-num-cell">
                    {fmtTerijAmount(computed.sec2Totals.closing, isMarathiDigits)}
                  </td>
                </tr>
                {/* Separate Combined Grand Total Row for Both Sections */}
                <tr className="bg-slate-200 print:bg-slate-100 font-black text-slate-950 border-t border-b-2 border-slate-900 text-xs">
                  <td className="border border-slate-900 py-1.5 px-3 text-right">
                    एकूण तेरीज व्यवहार बेरीज (विभाग १ + विभाग २)
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono text-[10.5px] cbs-num-cell">
                    {fmtTerijAmount(computed.sec2Totals.opening, isMarathiDigits)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono cbs-num-cell">
                    {fmtTerijAmount(computed.visibleGrandDebit, isMarathiDigits)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono cbs-num-cell">
                    {fmtTerijAmount(computed.visibleGrandCredit, isMarathiDigits)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono text-[10.5px] cbs-num-cell">
                    {fmtTerijAmount(computed.sec2Totals.closing, isMarathiDigits)}
                  </td>
                </tr>
              </tfoot>
            </table>

            {renderReconciliationSummaryBlock()}
          </div>
        </div>
      ) : (
        /* ===================================================================== */
        /* GROUP TREE ('tree') & FLAT LIST ('flat') — TWO-SECTION LAYOUT         */
        /* ===================================================================== */
        <div className="space-y-6 print:space-y-0">
          <div>
            {renderTerijSectionHeader('भांडवल / देयता व उत्पन्न')}

            <table className="cbs-table w-full border-collapse border border-slate-900 text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-950 border-b border-slate-900 text-center font-bold">
                  <th className="border border-slate-900 py-1.5 px-1 w-[6%] text-center">अ. क्र.</th>
                  <th className="border border-slate-900 py-1.5 px-3 text-left">
                    खाते / लेजर नाव (भांडवल / देयता व उत्पन्न)
                  </th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-right">
                    आरंभीची शिल्लक ({fromDisplay})
                  </th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[15%] text-right">नावे व्यवहार (Dr ₹)</th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[15%] text-right">जमा व्यवहार (Cr ₹)</th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-right font-extrabold">
                    अखेरची शिल्लक ({toDisplay})
                  </th>
                </tr>
              </thead>
              <tbody>
                {viewMode === 'flat'
                  ? computed.section1Rows.map((row, index) => {
                      const idxText = isMarathiDigits ? toMarathiDigits(index + 1) : String(index + 1);
                      const codeText = isMarathiDigits ? toMarathiDigits(`${row.code} -`) : `${row.code} -`;
                      const opStr =
                        Math.abs(row.signedOpening) >= 0.005
                          ? `${fmtCurrency(Math.abs(row.signedOpening), isMarathiDigits)} ${
                              row.signedOpening >= 0 ? 'Cr' : 'Dr'
                            }`
                          : '-';
                      const clStr =
                        Math.abs(row.signedClosing) >= 0.005
                          ? `${fmtCurrency(Math.abs(row.signedClosing), isMarathiDigits)} ${
                              row.signedClosing >= 0 ? 'Cr' : 'Dr'
                            }`
                          : '-';

                      return (
                        <tr key={`flat-s1-${row.id}`} className="hover:bg-slate-50 text-slate-900 text-[11.5px]">
                          <td className="border border-slate-900 py-1 px-1 text-center font-mono font-medium">
                            {idxText}
                          </td>
                          <td className="border border-slate-900 py-1 px-3">
                            <span className="text-primary print:text-slate-950 font-mono font-bold mr-1.5">
                              {codeText}
                            </span>
                            <span className="font-medium">{row.name}</span>
                          </td>
                          <td className="border border-slate-900 py-1 px-2 text-right font-mono cbs-num-cell">
                            {opStr}
                          </td>
                          <td className="border border-slate-900 py-1 px-2 text-right font-mono text-red-700 print:text-slate-950 cbs-num-cell">
                            {row.debit >= 0.005 ? fmtCurrency(row.debit, isMarathiDigits) : '-'}
                          </td>
                          <td className="border border-slate-900 py-1 px-2 text-right font-mono text-emerald-800 print:text-slate-950 font-medium cbs-num-cell">
                            {row.credit >= 0.005 ? fmtCurrency(row.credit, isMarathiDigits) : '-'}
                          </td>
                          <td className="border border-slate-900 py-1 px-2 text-right font-mono font-bold text-slate-950 cbs-num-cell">
                            {clStr}
                          </td>
                        </tr>
                      );
                    })
                  : section1TreeNodes.map((node, index) => (
                      <TreeNode
                        key={`tree-s1-${node.id}`}
                        node={node}
                        level={0}
                        indexStr={`${index + 1}`}
                        isMarathiDigits={isMarathiDigits}
                        expandAllSignal={expandAllSignal}
                      />
                    ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-200 font-extrabold text-slate-950 border-t-2 border-b-2 border-slate-900 text-xs">
                  <td colSpan={2} className="border border-slate-900 py-1.5 px-3 text-right">
                    एकूण विभाग १ (भांडवल / देयता व उत्पन्न):
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono cbs-num-cell">
                    {fmtCurrency(Math.abs(computed.sec1Totals.opening), isMarathiDigits)}{' '}
                    {computed.sec1Totals.opening >= 0 ? 'Cr' : 'Dr'}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono text-red-700 print:text-slate-950 cbs-num-cell">
                    ₹ {fmtCurrency(computed.sec1Totals.debit, isMarathiDigits)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono text-emerald-800 print:text-slate-950 cbs-num-cell">
                    ₹ {fmtCurrency(computed.sec1Totals.credit, isMarathiDigits)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono text-slate-950 cbs-num-cell">
                    {fmtCurrency(Math.abs(computed.sec1Totals.closing), isMarathiDigits)}{' '}
                    {computed.sec1Totals.closing >= 0 ? 'Cr' : 'Dr'}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="pt-4 print:pt-0 break-before-page" style={{ pageBreakBefore: 'always' }}>
            {renderTerijSectionHeader('संपत्ती / मालमत्ता व खर्च')}

            <table className="cbs-table w-full border-collapse border border-slate-900 text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-950 border-b border-slate-900 text-center font-bold">
                  <th className="border border-slate-900 py-1.5 px-1 w-[6%] text-center">अ. क्र.</th>
                  <th className="border border-slate-900 py-1.5 px-3 text-left">
                    खाते / लेजर नाव (संपत्ती / मालमत्ता व खर्च)
                  </th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-right">
                    आरंभीची शिल्लक ({fromDisplay})
                  </th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[15%] text-right">नावे व्यवहार (Dr ₹)</th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[15%] text-right">जमा व्यवहार (Cr ₹)</th>
                  <th className="border border-slate-900 py-1.5 px-2 w-[16%] text-right font-extrabold">
                    अखेरची शिल्लक ({toDisplay})
                  </th>
                </tr>
              </thead>
              <tbody>
                {viewMode === 'flat'
                  ? computed.section2Rows.map((row, index) => {
                      const idxText = isMarathiDigits ? toMarathiDigits(index + 1) : String(index + 1);
                      const codeText = isMarathiDigits ? toMarathiDigits(`${row.code} -`) : `${row.code} -`;
                      const opStr =
                        Math.abs(row.signedOpening) >= 0.005
                          ? `${fmtCurrency(Math.abs(row.signedOpening), isMarathiDigits)} ${
                              row.signedOpening >= 0 ? 'Dr' : 'Cr'
                            }`
                          : '-';
                      const clStr =
                        Math.abs(row.signedClosing) >= 0.005
                          ? `${fmtCurrency(Math.abs(row.signedClosing), isMarathiDigits)} ${
                              row.signedClosing >= 0 ? 'Dr' : 'Cr'
                            }`
                          : '-';

                      return (
                        <tr key={`flat-s2-${row.id}`} className="hover:bg-slate-50 text-slate-900 text-[11.5px]">
                          <td className="border border-slate-900 py-1 px-1 text-center font-mono font-medium">
                            {idxText}
                          </td>
                          <td className="border border-slate-900 py-1 px-3">
                            <span className="text-primary print:text-slate-950 font-mono font-bold mr-1.5">
                              {codeText}
                            </span>
                            <span className="font-medium">{row.name}</span>
                          </td>
                          <td className="border border-slate-900 py-1 px-2 text-right font-mono cbs-num-cell">
                            {opStr}
                          </td>
                          <td className="border border-slate-900 py-1 px-2 text-right font-mono text-red-700 print:text-slate-950 cbs-num-cell">
                            {row.debit >= 0.005 ? fmtCurrency(row.debit, isMarathiDigits) : '-'}
                          </td>
                          <td className="border border-slate-900 py-1 px-2 text-right font-mono text-emerald-800 print:text-slate-950 font-medium cbs-num-cell">
                            {row.credit >= 0.005 ? fmtCurrency(row.credit, isMarathiDigits) : '-'}
                          </td>
                          <td className="border border-slate-900 py-1 px-2 text-right font-mono font-bold text-slate-950 cbs-num-cell">
                            {clStr}
                          </td>
                        </tr>
                      );
                    })
                  : section2TreeNodes.map((node, index) => (
                      <TreeNode
                        key={`tree-s2-${node.id}`}
                        node={node}
                        level={0}
                        indexStr={`${index + 1}`}
                        isMarathiDigits={isMarathiDigits}
                        expandAllSignal={expandAllSignal}
                      />
                    ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-extrabold text-slate-950 border-t-2 border-slate-900 text-xs">
                  <td colSpan={2} className="border border-slate-900 py-1.5 px-3 text-right">
                    एकूण विभाग २ (संपत्ती / मालमत्ता व खर्च):
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono cbs-num-cell">
                    {fmtCurrency(Math.abs(computed.sec2Totals.opening), isMarathiDigits)}{' '}
                    {computed.sec2Totals.opening >= 0 ? 'Dr' : 'Cr'}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono text-red-700 print:text-slate-950 cbs-num-cell">
                    ₹ {fmtCurrency(computed.sec2Totals.debit, isMarathiDigits)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono text-emerald-800 print:text-slate-950 cbs-num-cell">
                    ₹ {fmtCurrency(computed.sec2Totals.credit, isMarathiDigits)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono text-slate-950 cbs-num-cell">
                    {fmtCurrency(Math.abs(computed.sec2Totals.closing), isMarathiDigits)}{' '}
                    {computed.sec2Totals.closing >= 0 ? 'Dr' : 'Cr'}
                  </td>
                </tr>
                <tr className="bg-slate-200 font-black text-slate-950 border-t-2 border-b-2 border-slate-900 text-xs">
                  <td colSpan={2} className="border border-slate-900 py-1.5 px-3 text-right">
                    एकूण तेरीज बेरीज (ग्रॉस Dr / Cr):
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono text-[10.5px] cbs-num-cell">
                    <div>Dr: ₹{fmtCurrency(computed.grossTotals.openingDr, isMarathiDigits)}</div>
                    <div>Cr: ₹{fmtCurrency(computed.grossTotals.openingCr, isMarathiDigits)}</div>
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono text-red-700 print:text-slate-950 cbs-num-cell">
                    ₹ {fmtCurrency(computed.visibleGrandDebit, isMarathiDigits)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono text-emerald-800 print:text-slate-950 cbs-num-cell">
                    ₹ {fmtCurrency(computed.visibleGrandCredit, isMarathiDigits)}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-right font-mono text-[10.5px] text-slate-950 cbs-num-cell">
                    <div>Dr: ₹{fmtCurrency(computed.grossTotals.closingDr, isMarathiDigits)}</div>
                    <div>Cr: ₹{fmtCurrency(computed.grossTotals.closingCr, isMarathiDigits)}</div>
                  </td>
                </tr>
              </tfoot>
            </table>

            {renderReconciliationSummaryBlock()}
          </div>
        </div>
      )}
    </CbsReportLayout>
  );
}
