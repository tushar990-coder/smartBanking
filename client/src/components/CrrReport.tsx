import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import {
  Landmark,
  Wallet,
  Calendar,
  TrendingUp,
  ShieldCheck,
  Printer,
  FileSpreadsheet,
  Building2,
  RefreshCw,
  CheckCircle2,
  Clock,
  AlertTriangle,
  SlidersHorizontal,
  CheckCircle,
  Scale,
  Percent,
  Eye,
  ArrowLeft
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';
import CbsLoader from './common/CbsLoader';
import { formatDisplayDate } from './common/CbsReportLayout';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import {
  CbsPaperPreset,
  UnauthorizedPdfError,
  buildCleanAddressLine,
  formatDateDmy,
  parsePaperPreset,
  postQuestPdfBlob,
} from '../utils/cbsPdfReportUtils';

export interface CrrReportProps {
  onClose?: () => void;
}

interface CashDetail {
  ledgerId: number;
  ledgerName: string;
  balance: number;
}

interface BankCurrentDetail {
  ledgerId: number;
  ledgerName: string;
  accountType: string;
  isSavingBank?: boolean;
  balance: number;
}

interface CrrSummaryData {
  asOnDate: string;
  branchId?: number;
  targetCrrPercent: number;
  statutoryMinPercent: number;
  statutoryMaxPercent: number;
  totalDeposits: number;
  depositBreakup: {
    fixedDeposits: number;
    savingDeposits: number;
    recurringDeposits: number;
    pigmyDeposits: number;
  };
  cashInHand: number;
  cashDetails: CashDetail[];
  bankCurrentBalances: number;
  bankCurrentSubTotal?: number;
  bankSavingSubTotal?: number;
  bankCurrentDetails: BankCurrentDetail[];
  totalLiquidCash: number;
  actualCrrPercent: number;
  requiredCrrAmount: number;
  surplusDeficitAmount: number;
  complianceStatus: 'Complied' | 'Deficit' | 'Excess';
  statusTextMarathi: string;
  statusColor: 'green' | 'red' | 'yellow';
  isEligibleForContribution: boolean;
  sanstha: {
    name: string;
    registrationNo: string;
    registrationDate?: string;
    address: string;
    contactNo: string;
  };
}

interface DailyRow {
  date: string;
  displayDate: string;
  dayOfWeek: string;
  totalDeposits: number;
  cashInHand: number;
  bankCurrent: number;
  totalLiquidCash: number;
  crrPercent: number;
  requiredAmount: number;
  surplusDeficit: number;
  status: string;
  statusBadge: string;
}

interface DailyStatementData {
  fromDate: string;
  toDate: string;
  branchId?: number;
  targetCrrPercent: number;
  totalDays: number;
  averageCrrPercent: number;
  maxCrrPercent: number;
  minCrrPercent: number;
  deficitDaysCount: number;
  isOverallCompliant: boolean;
  rows: DailyRow[];
}

interface BranchRetentionRow {
  branchId: number;
  branchCode: string;
  branchName: string;
  branchType: string;
  approvedCashLimit: number;
  actualCashBalance: number;
  variance: number;
  isBreached: boolean;
  insuranceLimit: number;
  isInsuranceAdequate: boolean;
  statusBadge: string;
}

interface BranchOption {
  branchID: number;
  branchCode?: string;
  branchName: string;
}

const fmt = (n: number | null | undefined): string => {
  if (n === null || n === undefined || isNaN(Number(n))) return '0.00';
  return Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const getLocalIsoDate = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const resolveInitialBusinessDate = (businessDate?: string | null): string => {
  if (businessDate && typeof businessDate === 'string') {
    const clean = businessDate.split('T')[0].trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      return clean;
    }
  }
  return getLocalIsoDate();
};

const resolveMonthStartIso = (isoDate: string): string => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return `${isoDate.slice(0, 7)}-01`;
  }
  const fallback = getLocalIsoDate();
  return `${fallback.slice(0, 7)}-01`;
};

export default function CrrReport({ onClose }: CrrReportProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);

  const initialDate = resolveInitialBusinessDate(user?.businessDate);

  const [viewMode, setViewMode] = useState<'pdf' | 'dashboard'>('pdf');
  const [pdfScope, setPdfScope] = useState<'full' | 'summary' | 'daily' | 'branch'>('full');
  const [pdfPreset, setPdfPreset] = useState<CbsPaperPreset>('a4-portrait');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>('CRR_Report.pdf');
  const [pdfError, setPdfError] = useState<string | null>(null);
  const pdfUrlRef = React.useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [branchId, setBranchId] = useState<number>(() =>
    !isHOUser && lockedBranchId
      ? lockedBranchId
      : effectiveBranch && effectiveBranch !== 'all'
        ? Number(effectiveBranch)
        : 0
  );

  const [activeTab, setActiveTab] = useState<'summary' | 'daily' | 'branch' | 'framework'>('summary');
  const [asOnDate, setAsOnDate] = useState<string>(initialDate);
  const [fromDate, setFromDate] = useState<string>(() => resolveMonthStartIso(initialDate));
  const [toDate, setToDate] = useState<string>(initialDate);
  const [targetCrrPercent, setTargetCrrPercent] = useState<number>(3.0);
  const [loading, setLoading] = useState<boolean>(false);

  // On-Screen A4 Print Preview States
  const [isPreviewOpen, setIsPreviewOpen] = useState<boolean>(false);
  const [paperSize, setPaperSize] = useState<'a4-portrait' | 'a4-landscape'>('a4-portrait');
  const [printScope, setPrintScope] = useState<'full' | 'active-tab'>('full');

  const [summaryData, setSummaryData] = useState<CrrSummaryData | null>(null);
  const [dailyData, setDailyData] = useState<DailyStatementData | null>(null);
  const [branchData, setBranchData] = useState<BranchRetentionRow[]>([]);

  useEffect(() => {
    const loadBranches = async () => {
      try {
        const res = await axios.get('/api/Branches');
        if (Array.isArray(res.data)) {
          setBranches(res.data);
        }
      } catch {
        // Ignore silent branch list error if restricted
      }
    };
    loadBranches();
  }, []);

  useEffect(() => {
    if (!isHOUser && lockedBranchId) {
      setBranchId(lockedBranchId);
    } else if (effectiveBranch && effectiveBranch !== 'all') {
      setBranchId(Number(effectiveBranch));
    }
  }, [isHOUser, lockedBranchId, effectiveBranch]);

  const fetchCrrSummary = useCallback(async (customDate?: string, customBranch?: number, customTarget?: number) => {
    setLoading(true);
    try {
      const res = await axios.get('/api/CrrReport/Summary', {
        params: {
          asOnDate: customDate ?? asOnDate,
          branchId: customBranch ?? branchId,
          targetCrrPercent: customTarget ?? targetCrrPercent
        }
      });
      setSummaryData(res.data);
      return res.data as CrrSummaryData;
    } catch (err: any) {
      console.error(err);
      toast.error('CRR सारांश लोड करताना अडचण आली: ' + (err.response?.data?.message || err.message));
      return null;
    } finally {
      setLoading(false);
    }
  }, [asOnDate, branchId, targetCrrPercent]);

  const fetchDailyStatement = useCallback(async (customFrom?: string, customTo?: string, customBranch?: number, customTarget?: number) => {
    setLoading(true);
    try {
      const res = await axios.get('/api/CrrReport/DailyStatement', {
        params: {
          fromDate: customFrom ?? fromDate,
          toDate: customTo ?? toDate,
          branchId: customBranch ?? branchId,
          targetCrrPercent: customTarget ?? targetCrrPercent
        }
      });
      setDailyData(res.data);
      return res.data as DailyStatementData;
    } catch (err: any) {
      console.error(err);
      toast.error('दैनिक CRR विवरण लोड करताना अडचण आली: ' + (err.response?.data?.message || err.message));
      return null;
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, branchId, targetCrrPercent]);

  const fetchBranchRetention = useCallback(async (customDate?: string, customBranch?: number) => {
    setLoading(true);
    try {
      const res = await axios.get('/api/CrrReport/BranchRetention', {
        params: {
          asOnDate: customDate ?? asOnDate,
          branchId: customBranch ?? branchId
        }
      });
      const rows: BranchRetentionRow[] = res.data?.branches || [];
      setBranchData(rows);
      return rows;
    } catch (err: any) {
      console.error(err);
      toast.error('शाखानिहाय रोख मर्यादा लोड करताना अडचण आली: ' + (err.response?.data?.message || err.message));
      return [];
    } finally {
      setLoading(false);
    }
  }, [asOnDate, branchId]);

  useEffect(() => {
    fetchCrrSummary();
  }, [fetchCrrSummary]);

  useEffect(() => {
    if (activeTab === 'daily' || isPreviewOpen || viewMode === 'pdf') {
      fetchDailyStatement();
    }
  }, [activeTab, isPreviewOpen, viewMode, fetchDailyStatement]);

  useEffect(() => {
    if (activeTab === 'branch' || isPreviewOpen || viewMode === 'pdf') {
      fetchBranchRetention();
    }
  }, [activeTab, isPreviewOpen, viewMode, fetchBranchRetention]);

  const handleAsOnDateChange = (nextDate: string) => {
    setAsOnDate(nextDate);
    if (/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      setToDate(nextDate);
      setFromDate(resolveMonthStartIso(nextDate));
    }
  };

  const selectedBranchLabel =
    branchId === 0
      ? 'सर्व शाखा एकत्रित (Consolidated)'
      : branches.find((b) => Number(b.branchID) === Number(branchId))?.branchName ||
        user?.branchName ||
        'मुख्य शाखा';

  const branchTotals = branchData.reduce(
    (acc, row) => {
      acc.approved += Number(row.approvedCashLimit || 0);
      acc.actual += Number(row.actualCashBalance || 0);
      acc.variance += Number(row.variance || 0);
      acc.insurance += Number(row.insuranceLimit || 0);
      return acc;
    },
    { approved: 0, actual: 0, variance: 0, insurance: 0 }
  );

  const handleOpenPrintPreview = async () => {
    setLoading(true);
    try {
      await Promise.all([
        summaryData ? Promise.resolve(summaryData) : fetchCrrSummary(),
        fetchDailyStatement(),
        fetchBranchRetention()
      ]);
      if (activeTab === 'daily' && printScope === 'active-tab') {
        setPaperSize('a4-landscape');
      }
      setIsPreviewOpen(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setLoading(false);
    }
  };

  const handleDirectPrint = () => {
    window.print();
  };

  const handleExportExcel = async () => {
    let curSummary = summaryData;
    let curDaily = dailyData;
    let curBranches = branchData;

    if (!curSummary || !curDaily || curBranches.length === 0) {
      const [sRes, dRes, bRes] = await Promise.all([
        curSummary ? Promise.resolve(curSummary) : fetchCrrSummary(),
        curDaily ? Promise.resolve(curDaily) : fetchDailyStatement(),
        curBranches.length > 0 ? Promise.resolve(curBranches) : fetchBranchRetention()
      ]);
      curSummary = sRes;
      curDaily = dRes;
      curBranches = bRes;
    }

    const wb = XLSX.utils.book_new();

    // 1. Summary + Ledger Breakup Sheet
    if (curSummary) {
      const summaryRows: any[][] = [
        ['महाराष्ट्र राज्य सहकारी पतसंस्था - CRR (रोख राखीव प्रमाण व तरलता) अहवाल'],
        ['संस्थेचे नाव:', curSummary.sanstha?.name || 'नागरी सहकारी पतसंस्था'],
        ['नोंदणी क्र.:', curSummary.sanstha?.registrationNo || '-', 'नोंदणी दि.:', formatDisplayDate(curSummary.sanstha?.registrationDate)],
        ['शाखा:', selectedBranchLabel, 'अखेर दिनांक:', formatDisplayDate(curSummary.asOnDate)],
        [''],
        ['तपशील / घटक', 'रक्कम (₹) / प्रमाण'],
        ['एकूण ठेवी दायित्व (NDTL)', curSummary.totalDeposits],
        ['  - मुदत ठेवी (FD)', curSummary.depositBreakup?.fixedDeposits],
        ['  - बचत ठेवी (Savings)', curSummary.depositBreakup?.savingDeposits],
        ['  - आवर्ती ठेवी (RD)', curSummary.depositBreakup?.recurringDeposits],
        ['  - दैनिक / पिग्मी ठेवी (Pigmy)', curSummary.depositBreakup?.pigmyDeposits],
        ['प्रत्यक्ष तिजोरी व काउंटर रोख शिल्लक (Cash in Hand)', curSummary.cashInHand],
        ['बँकांमधील चालू व बचत मागणी खाती शिल्लक (Liquid Bank)', curSummary.bankCurrentBalances],
        ['  - बँक चालू खाती (Current A/c)', curSummary.bankCurrentSubTotal ?? curSummary.bankCurrentBalances],
        ['  - बँक बचत मागणी खाती (Saving Demand A/c)', curSummary.bankSavingSubTotal ?? 0],
        ['एकूण उपलब्ध रोख तरलता (Liquid Cash)', curSummary.totalLiquidCash],
        ['विहित किमान CRR निकष (%)', `${curSummary.statutoryMinPercent}% ते ${curSummary.statutoryMaxPercent}%`],
        ['संस्थेचे लक्ष्य CRR (%)', `${curSummary.targetCrrPercent}%`],
        ['प्रत्यक्ष राखलेले CRR (%)', `${curSummary.actualCrrPercent}%`],
        ['आवश्यक किमान CRR रक्कम (₹)', curSummary.requiredCrrAmount],
        ['अधिशेष (+) / तुटवडा (-) (₹)', curSummary.surplusDeficitAmount],
        ['वैधानिक अनुपालन स्थिती', curSummary.statusTextMarathi],
        ['नियामक मंडळ अंशदानास पात्रता', curSummary.isEligibleForContribution ? 'पात्र (हिरवा)' : 'अपात्र'],
        [''],
        ['अ) प्रत्यक्ष रोख लेजरनिहाय तपशील', 'शिल्लक रक्कम (₹)']
      ];

      (curSummary.cashDetails || []).forEach((c) => {
        summaryRows.push([c.ledgerName, c.balance]);
      });

      summaryRows.push(['']);
      summaryRows.push(['ब) बँक तरल खातेनिहाय तपशील', 'खाते प्रकार', 'शिल्लक रक्कम (₹)']);
      (curSummary.bankCurrentDetails || []).forEach((b) => {
        summaryRows.push([b.ledgerName, b.accountType, b.balance]);
      });

      const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
      XLSX.utils.book_append_sheet(wb, wsSummary, 'CRR_Summary');
    }

    // 2. Daily Statement Sheet
    if (curDaily && curDaily.rows && curDaily.rows.length > 0) {
      const dailyRows: any[][] = [
        ['CRR दैनिक व पंधरवडानिहाय कल नोंदवही (Daily Statement)'],
        ['शाखा:', selectedBranchLabel],
        ['कालावधी:', `${formatDisplayDate(curDaily.fromDate)} ते ${formatDisplayDate(curDaily.toDate)}`],
        ['लक्ष्य CRR %:', `${curDaily.targetCrrPercent}%`],
        ['मासिक सरासरी CRR %:', `${curDaily.averageCrrPercent}%`],
        [''],
        ['तारीख', 'वार', 'एकूण ठेवी (₹)', 'रोख शिल्लक (₹)', 'बँक तरल खाती (₹)', 'एकूण तरल रोख (₹)', 'प्रत्यक्ष CRR %', 'आवश्यक रक्कम (₹)', 'अधिशेष/तूट (₹)', 'स्थिती']
      ];

      curDaily.rows.forEach((r) => {
        dailyRows.push([
          r.displayDate,
          r.dayOfWeek,
          r.totalDeposits,
          r.cashInHand,
          r.bankCurrent,
          r.totalLiquidCash,
          `${r.crrPercent}%`,
          r.requiredAmount,
          r.surplusDeficit,
          r.statusBadge
        ]);
      });

      const wsDaily = XLSX.utils.aoa_to_sheet(dailyRows);
      XLSX.utils.book_append_sheet(wb, wsDaily, 'Daily_Register');
    }

    // 3. Branch Retention Sheet
    if (curBranches && curBranches.length > 0) {
      const branchRows: any[][] = [
        ['शाखानिहाय रोख धारणा मर्यादा व तिजोरी विमा सुरक्षा पडताळणी'],
        ['अखेर दिनांक:', formatDisplayDate(asOnDate)],
        [''],
        ['शाखा कोड', 'शाखा नाव', 'प्रकार', 'मंजूर रोख मर्यादा (₹)', 'प्रत्यक्ष रोख शिल्लक (₹)', 'फरक / उल्लंघन (₹)', 'विमा संरक्षण (₹)', 'स्थिती']
      ];

      curBranches.forEach((b) => {
        branchRows.push([
          b.branchCode,
          b.branchName,
          b.branchType,
          b.approvedCashLimit,
          b.actualCashBalance,
          b.variance,
          b.insuranceLimit,
          b.isBreached ? 'मर्यादा ओलांडली' : 'मर्यादेत'
        ]);
      });

      const wsBranch = XLSX.utils.aoa_to_sheet(branchRows);
      XLSX.utils.book_append_sheet(wb, wsBranch, 'Branch_Retention');
    }

    XLSX.writeFile(wb, `CRR_Liquidity_Report_${asOnDate}.xlsx`);
    toast.success('CRR एक्सेल अहवाल यशस्वीरीत्या डाऊनलोड झाला!');
  };

  const showPrintSummary = printScope === 'full' || activeTab === 'summary';
  const showPrintDaily = printScope === 'full' || activeTab === 'daily';
  const showPrintBranch = printScope === 'full' || activeTab === 'branch';
  const showPrintFramework = printScope === 'active-tab' && activeTab === 'framework';

  useEffect(() => {
    if (viewMode !== 'pdf' || !summaryData) return;
    let active = true;
    const renderPdf = async () => {
      setLoading(true);
      setPdfError(null);
      try {
        const { format, orientation } = parsePaperPreset(pdfPreset);
        const payload = {
          sansthaName: summaryData.sanstha?.name || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(summaryData.sanstha),
          regNo: summaryData.sanstha?.registrationNo || '-',
          regDate: summaryData.sanstha?.registrationDate ? formatDateDmy(summaryData.sanstha.registrationDate) : '-',
          branchName: selectedBranchLabel,
          asOnDate: summaryData.asOnDate || asOnDate,
          fromDate,
          toDate,
          scope: pdfScope,
          targetCrrPercent: Number(summaryData.targetCrrPercent ?? targetCrrPercent),
          statutoryMinPercent: Number(summaryData.statutoryMinPercent ?? 3),
          statutoryMaxPercent: Number(summaryData.statutoryMaxPercent ?? 6),
          totalDeposits: Number(summaryData.totalDeposits ?? 0),
          fixedDeposits: Number(summaryData.depositBreakup?.fixedDeposits ?? 0),
          savingDeposits: Number(summaryData.depositBreakup?.savingDeposits ?? 0),
          recurringDeposits: Number(summaryData.depositBreakup?.recurringDeposits ?? 0),
          pigmyDeposits: Number(summaryData.depositBreakup?.pigmyDeposits ?? 0),
          cashInHand: Number(summaryData.cashInHand ?? 0),
          bankCurrentBalances: Number(summaryData.bankCurrentBalances ?? 0),
          totalLiquidCash: Number(summaryData.totalLiquidCash ?? 0),
          actualCrrPercent: Number(summaryData.actualCrrPercent ?? 0),
          requiredCrrAmount: Number(summaryData.requiredCrrAmount ?? 0),
          surplusDeficitAmount: Number(summaryData.surplusDeficitAmount ?? 0),
          complianceStatus: summaryData.complianceStatus || 'Complied',
          statusTextMarathi: summaryData.statusTextMarathi || '',
          isEligibleForContribution: Boolean(summaryData.isEligibleForContribution),
          cashDetails: (summaryData.cashDetails || []).map((c) => ({
            ledgerName: c.ledgerName,
            accountType: 'Cash',
            balance: Number(c.balance ?? 0)
          })),
          bankCurrentDetails: (summaryData.bankCurrentDetails || []).map((b) => ({
            ledgerName: b.ledgerName,
            accountType: b.accountType,
            balance: Number(b.balance ?? 0)
          })),
          averageCrrPercent: Number(dailyData?.averageCrrPercent ?? 0),
          deficitDaysCount: Number(dailyData?.deficitDaysCount ?? 0),
          dailyRows: (dailyData?.rows || []).map((r) => ({
            displayDate: r.displayDate,
            dayOfWeek: r.dayOfWeek,
            totalDeposits: Number(r.totalDeposits ?? 0),
            cashInHand: Number(r.cashInHand ?? 0),
            bankCurrent: Number(r.bankCurrent ?? 0),
            totalLiquidCash: Number(r.totalLiquidCash ?? 0),
            crrPercent: Number(r.crrPercent ?? 0),
            requiredAmount: Number(r.requiredAmount ?? 0),
            surplusDeficit: Number(r.surplusDeficit ?? 0),
            statusBadge: r.statusBadge
          })),
          branchRows: branchData.map((b) => ({
            branchName: b.branchName,
            approvedCashLimit: Number(b.approvedCashLimit ?? 0),
            actualCashBalance: Number(b.actualCashBalance ?? 0),
            variance: Number(b.variance ?? 0),
            insuranceLimit: Number(b.insuranceLimit ?? 0),
            isBreached: Boolean(b.isBreached),
            statusBadge: b.statusBadge
          })),
          format,
          orientation
        };

        const blob = await postQuestPdfBlob('/api/ReportPdf/CrrReport', payload, user?.token);
        if (!active) return;
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        const nextUrl = URL.createObjectURL(blob);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
        const orientTag = orientation === 'portrait' ? 'Portrait' : 'Landscape';
        setPdfFilename(`CRR_Report_${format}_${orientTag}_${asOnDate}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setPdfError(err.message);
          toast.error(err.message);
        } else {
          setPdfError(err?.message || 'CRR PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    renderPdf();
    return () => { active = false; };
  }, [viewMode, summaryData, dailyData, branchData, pdfScope, pdfPreset]);

  if (viewMode === 'pdf') {
    const pdfToolbar = (
      <>
        <select
          value={String(branchId)}
          disabled={!isHOUser}
          onChange={(e) => setBranchId(Number(e.target.value) || 0)}
          className="h-6 border border-white/40 rounded px-1.5 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-28 disabled:bg-slate-100 disabled:text-slate-600 shrink-0"
        >
          {isHOUser && <option value="0">सर्व शाखा</option>}
          {(isHOUser || !lockedBranchId ? branches : branches.filter((b) => Number(b.branchID) === Number(lockedBranchId))).map((b) => (
            <option key={b.branchID} value={String(b.branchID)}>
              {b.branchName}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1 h-6 shrink-0">
          <CbsDateInput
            maxToday
            value={asOnDate}
            onChange={(e) => handleAsOnDateChange(e.target.value)}
            className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[92px]"
          />
        </div>

        <select
          value={String(targetCrrPercent)}
          onChange={(e) => setTargetCrrPercent(Number(e.target.value) || 3)}
          className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
          title="लक्ष्य CRR %"
        >
          <option value="3">3.00%</option>
          <option value="4">4.00%</option>
          <option value="5">5.00%</option>
          <option value="6">6.00%</option>
        </select>

        <select
          value={pdfScope}
          onChange={(e) => setPdfScope(e.target.value as any)}
          className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        >
          <option value="full">संपूर्ण</option>
          <option value="summary">सारांश</option>
          <option value="daily">दैनिक</option>
          <option value="branch">शाखानिहाय</option>
        </select>

        <select
          value={pdfPreset}
          onChange={(e) => setPdfPreset(e.target.value as CbsPaperPreset)}
          className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        >
          <option value="a4-portrait">A4 पोर्ट्रेट</option>
          <option value="a4-landscape">A4 लँडस्केप</option>
          <option value="legal-portrait">Legal पोर्ट्रेट</option>
          <option value="legal-landscape">Legal लँडस्केप</option>
        </select>
      </>
    );

    return (
      <CbsQuestPdfReportViewer
        title="CRR अहवाल (रोख राखीव प्रमाण)"
        pdfUrl={pdfUrl}
        filename={pdfFilename}
        loading={loading}
        loadingText="CRR QuestPDF तयार होत आहे..."
        error={pdfError}
        onView={() => {
          fetchCrrSummary();
          fetchDailyStatement();
          fetchBranchRetention();
        }}
        onExportExcel={handleExportExcel}
        hasData={Boolean(summaryData)}
        onClose={onClose}
        toolbarControls={pdfToolbar}
        extraRightControls={
          <button
            type="button"
            onClick={() => setViewMode('dashboard')}
            className="h-6 px-2 rounded bg-white/20 hover:bg-white/30 text-white border border-white/40 text-[11px] font-semibold cursor-pointer shrink-0"
          >
            डॅशबोर्ड / नियम
          </button>
        }
      />
    );
  }

  return (
    <div className="crr-root-wrapper relative p-2 sm:p-3 max-w-7xl mx-auto min-h-screen flex flex-col bg-slate-50 text-[11px] font-sans print:min-h-0 print:max-w-none print:p-0 print:m-0 print:bg-white text-gray-800">
      <div className="mb-2 flex justify-end no-print">
        <button
          type="button"
          onClick={() => setViewMode('pdf')}
          className="px-3 py-1 rounded bg-primary text-white text-xs font-bold cursor-pointer"
        >
          ← PDF अहवाल पहा
        </button>
      </div>
      {loading && <CbsLoader variant="overlay" />}

      {/* Clean Multi-Page Safe Print CSS (Zero visibility:hidden Blank-Page Bug) */}
      <style>
        {`
          @media print {
            @page {
              size: ${paperSize === 'a4-landscape' ? 'A4 landscape' : 'A4 portrait'};
              margin: 8mm 10mm;
            }
            html, body {
              background: #ffffff !important;
              color: #000000 !important;
              margin: 0 !important;
              padding: 0 !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            .no-print, .print\\:hidden, header, aside, nav {
              display: none !important;
            }
            .crr-root-wrapper {
              min-height: 0 !important;
              height: auto !important;
              max-width: 100% !important;
              width: 100% !important;
              padding: 0 !important;
              margin: 0 !important;
              background: #ffffff !important;
              display: block !important;
            }
            .crr-print-sheet {
              display: block !important;
              position: static !important;
              width: 100% !important;
              max-width: 100% !important;
              padding: 0 !important;
              margin: 0 !important;
              box-shadow: none !important;
              border: none !important;
              background: #ffffff !important;
              color: #000000 !important;
              overflow: visible !important;
            }
            table.crr-print-table {
              width: 100% !important;
              border-collapse: collapse !important;
              page-break-inside: auto !important;
              break-inside: auto !important;
            }
            table.crr-print-table thead {
              display: table-header-group !important;
            }
            table.crr-print-table tfoot {
              display: table-footer-group !important;
            }
            table.crr-print-table tr {
              page-break-inside: avoid !important;
              break-inside: avoid !important;
            }
            .crr-avoid-break {
              page-break-inside: avoid !important;
              break-inside: avoid !important;
            }
          }
        `}
      </style>

      {/* ========================================================================= */}
      {/* ON-SCREEN PRINT PREVIEW TOOLBAR (Shown in Preview Mode, Hidden on Print)  */}
      {/* ========================================================================= */}
      {isPreviewOpen && (
        <div className="bg-white px-3.5 py-2 rounded-sm border border-amber-300 border-b-2 border-b-[#B44814] shadow-xs mb-3 flex flex-wrap items-center justify-between gap-2 no-print sticky top-0 z-20">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsPreviewOpen(false)}
              className="px-3 py-1 bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-300 font-bold rounded-sm text-[11px] flex items-center gap-1.5 cursor-pointer h-[30px]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>अहवालाकडे परत जा (Back)</span>
            </button>
            <span className="text-xs font-extrabold text-[#4A1410] hidden md:inline">
              प्रिंट प्रिव्ह्यू — CRR रोख राखीव प्रमाण व तरलता अहवाल ({formatDisplayDate(asOnDate)})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Print Scope Toggle */}
            <div className="flex items-center bg-slate-100 p-0.5 rounded border border-slate-300 text-[10.5px]">
              <button
                type="button"
                onClick={() => setPrintScope('full')}
                className={`px-2 py-0.5 rounded font-semibold cursor-pointer transition-colors ${
                  printScope === 'full'
                    ? 'bg-primary text-white font-bold shadow-2xs'
                    : 'text-gray-700 hover:text-gray-900'
                }`}
              >
                संपूर्ण एकत्रित अहवाल
              </button>
              <button
                type="button"
                onClick={() => setPrintScope('active-tab')}
                className={`px-2 py-0.5 rounded font-semibold cursor-pointer transition-colors ${
                  printScope === 'active-tab'
                    ? 'bg-primary text-white font-bold shadow-2xs'
                    : 'text-gray-700 hover:text-gray-900'
                }`}
              >
                फक्त निवडलेला टॅब
              </button>
            </div>

            {/* Paper Orientation Toggle */}
            <div className="flex items-center bg-[#FFF8F1] p-0.5 rounded border border-amber-200 text-[10.5px]">
              <button
                type="button"
                onClick={() => setPaperSize('a4-portrait')}
                className={`px-2 py-0.5 rounded font-semibold cursor-pointer transition-colors ${
                  paperSize === 'a4-portrait'
                    ? 'bg-[#9A3412] text-white font-bold shadow-2xs'
                    : 'text-[#6E493C] hover:text-[#4A1410]'
                }`}
              >
                A4 पोर्ट्रेट
              </button>
              <button
                type="button"
                onClick={() => setPaperSize('a4-landscape')}
                className={`px-2 py-0.5 rounded font-semibold cursor-pointer transition-colors ${
                  paperSize === 'a4-landscape'
                    ? 'bg-[#9A3412] text-white font-bold shadow-2xs'
                    : 'text-[#6E493C] hover:text-[#4A1410]'
                }`}
              >
                A4 लँडस्केप
              </button>
            </div>

            <button
              type="button"
              onClick={handleExportExcel}
              className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold rounded-sm flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer h-[30px]"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>एक्सेल (Excel)</span>
            </button>

            <button
              type="button"
              onClick={handleDirectPrint}
              className="px-3 py-1 bg-slate-900 hover:bg-black text-white text-[11px] font-bold rounded-sm flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer h-[30px]"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>प्रिंट काढा (Print)</span>
            </button>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* INTERACTIVE SCREEN VIEW (Hidden when Print Preview is open or Printing)   */}
      {/* ========================================================================= */}
      {!isPreviewOpen && (
        <>
          {/* Top Sleek CBS Header Banner */}
          <div className="bg-white px-3.5 py-2.5 rounded-sm shadow-xs border border-slate-300 border-b-2 border-primary mb-3 flex flex-wrap justify-between items-center gap-2 no-print">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-sm bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shadow-2xs shrink-0">
                <Landmark size={18} className="stroke-[2.5]" />
              </div>
              <div>
                <h1 className="text-sm font-bold text-gray-900 tracking-tight flex flex-wrap items-center gap-2">
                  <span>CRR रोख राखीव प्रमाण व तरलता अहवाल</span>
                  <span className="text-[10px] font-semibold text-primary font-mono hidden sm:inline">
                    (Cash Reserve Ratio & Liquidity Compliance)
                  </span>
                  <span className="text-[10px] bg-primary/10 text-primary font-bold px-2 py-0.5 rounded-sm border border-primary/20">
                    विहित निकष: १.००% ते ५.००%
                  </span>
                </h1>
                <p className="text-[11px] text-gray-500 font-medium">
                  महाराष्ट्र सहकारी संस्था कायदा १९६० व पतसंस्था नियामक मंडळ, पुणे मार्गदर्शक नियमांनुसार रोख तरलता विवरण
                </p>
              </div>
            </div>

            {/* Tab Switcher & Action Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="bg-slate-100 p-0.5 rounded-sm border border-slate-300 flex items-center gap-1 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setActiveTab('summary')}
                  className={`px-2.5 py-1 rounded-sm flex items-center gap-1.5 transition-all cursor-pointer ${
                    activeTab === 'summary'
                      ? 'bg-white text-primary shadow-2xs border border-gray-300 font-bold'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span>मुख्य सारांश</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('daily')}
                  className={`px-2.5 py-1 rounded-sm flex items-center gap-1.5 transition-all cursor-pointer ${
                    activeTab === 'daily'
                      ? 'bg-white text-primary shadow-2xs border border-gray-300 font-bold'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>दैनिक नोंदवही</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('branch')}
                  className={`px-2.5 py-1 rounded-sm flex items-center gap-1.5 transition-all cursor-pointer ${
                    activeTab === 'branch'
                      ? 'bg-white text-primary shadow-2xs border border-gray-300 font-bold'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <Building2 className="w-3.5 h-3.5" />
                  <span>शाखा मर्यादा</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('framework')}
                  className={`px-2.5 py-1 rounded-sm flex items-center gap-1.5 transition-all cursor-pointer ${
                    activeTab === 'framework'
                      ? 'bg-white text-primary shadow-2xs border border-gray-300 font-bold'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>अंमलबजावणी आराखडा</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleOpenPrintPreview}
                className="px-2.5 py-1 bg-slate-800 hover:bg-slate-900 text-white border border-slate-700 text-[11px] font-bold rounded-sm flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                title="ऑन-स्क्रीन A4 प्रिंट प्रिव्ह्यू व प्रिंट"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>प्रिंट प्रिव्ह्यू / प्रिंट</span>
              </button>

              <button
                type="button"
                onClick={handleExportExcel}
                className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold rounded-sm flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                title="एक्सेल फाइल डाऊनलोड करा"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>एक्सेल (Excel)</span>
              </button>
            </div>
          </div>

          {/* CBS Filter & Parameters Bar (Screen Only) */}
          <div className="bg-white px-3.5 py-2 rounded-sm border border-slate-300 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-[11px] mb-3 no-print">
            <div className="flex flex-wrap items-center gap-3">
              {/* Branch Selector */}
              <div className="flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-primary" />
                <label className="font-bold text-gray-700">शाखा:</label>
                <select
                  value={branchId}
                  disabled={!isHOUser && Boolean(lockedBranchId)}
                  onChange={(e) => setBranchId(Number(e.target.value))}
                  className="px-2.5 py-1 border border-gray-300 rounded-sm focus:ring-1 focus:ring-primary focus:border-primary font-semibold text-gray-800 bg-white h-[30px] disabled:bg-slate-100"
                >
                  {isHOUser && <option value={0}>सर्व शाखा एकत्रित (Consolidated)</option>}
                  {branches.map((b) => (
                    <option key={b.branchID} value={b.branchID}>
                      {b.branchCode ? `${b.branchCode} - ` : ''}{b.branchName}
                    </option>
                  ))}
                  {branches.length === 0 && user?.branchID && (
                    <option value={user.branchID}>{user.branchName || 'मुख्य शाखा'}</option>
                  )}
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-primary" />
                <label className="font-bold text-gray-700">दिनांक (As on Date):</label>
                <CbsDateInput
                  maxToday
                  value={asOnDate}
                  onChange={(e) => handleAsOnDateChange(e.target.value)}
                  className="px-2.5 py-1 border border-gray-300 rounded-sm focus:ring-1 focus:ring-primary focus:border-primary font-medium text-gray-800 bg-white h-[30px]"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <SlidersHorizontal className="w-4 h-4 text-primary" />
                <label className="font-bold text-gray-700">लक्ष्य CRR %:</label>
                <select
                  value={targetCrrPercent}
                  onChange={(e) => setTargetCrrPercent(Number(e.target.value))}
                  className="px-2.5 py-1 border border-primary/30 rounded-sm focus:ring-1 focus:ring-primary focus:border-primary font-bold text-primary bg-primary/5 h-[30px]"
                >
                  <option value="1.0">१.००% (किमान वैधानिक मर्यादा)</option>
                  <option value="2.0">२.००%</option>
                  <option value="3.0">३.००% (आदर्श प्रमाण)</option>
                  <option value="4.0">४.००%</option>
                  <option value="5.0">५.००% (कमाल वैधानिक मर्यादा)</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => {
                  fetchCrrSummary();
                  if (activeTab === 'daily') fetchDailyStatement();
                  if (activeTab === 'branch') fetchBranchRetention();
                }}
                disabled={loading}
                className="px-3 py-1 bg-primary hover:opacity-90 text-white font-bold rounded-sm flex items-center gap-1.5 shadow-2xs transition-colors h-[30px] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>{loading ? 'अपडेट होत आहे...' : 'अहवाल रिफ्रेश'}</span>
              </button>
            </div>

            <div className="text-[10.5px] text-gray-500 font-medium italic">
              * नियामक मंडळ निकष: एकूण ठेवींच्या १% ते ५% दरम्यान रोख तरलता राखणे बंधनकारक.
            </div>
          </div>

          {/* KPI Dashboard Metric Cards (Screen Only) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mb-3 no-print">
            {/* Card 1: Total Deposits Base (NDTL) */}
            <div className="bg-white p-3 rounded-sm border border-slate-300 border-l-4 border-l-primary shadow-2xs flex items-center gap-3">
              <div className="p-2 bg-primary/10 text-primary rounded-sm shrink-0">
                <Wallet className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider truncate">एकूण ठेवी दायित्व (NDTL)</div>
                <div className="text-base font-bold text-gray-900 font-mono">
                  ₹ {fmt(summaryData?.totalDeposits)}
                </div>
                <div className="text-[10px] text-primary font-bold truncate">
                  दि. {formatDisplayDate(asOnDate)} अखेर FD, बचत, RD व पिग्मी
                </div>
              </div>
            </div>

            {/* Card 2: Liquid Cash Reserve */}
            <div className="bg-white p-3 rounded-sm border border-slate-300 border-l-4 border-l-emerald-600 shadow-2xs flex items-center gap-3">
              <div className="p-2 bg-emerald-50 text-emerald-700 rounded-sm shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider truncate">उपलब्ध रोख तरलता (Liquid Cash)</div>
                <div className="text-base font-bold text-emerald-800 font-mono">
                  ₹ {fmt(summaryData?.totalLiquidCash)}
                </div>
                <div className="text-[10px] text-emerald-700 font-bold truncate">
                  रोख: ₹ {fmt(summaryData?.cashInHand)} | बँक तरल: ₹ {fmt(summaryData?.bankCurrentBalances)}
                </div>
              </div>
            </div>

            {/* Card 3: Actual CRR % & Compliance */}
            <div className={`p-3 rounded-sm border border-slate-300 border-l-4 shadow-2xs flex items-center gap-3 ${
              summaryData?.complianceStatus === 'Complied'
                ? 'bg-white border-l-emerald-600'
                : summaryData?.complianceStatus === 'Deficit'
                  ? 'bg-rose-50/20 border-l-rose-600'
                  : 'bg-amber-50/20 border-l-amber-500'
            }`}>
              <div className={`p-2 rounded-sm shrink-0 ${
                summaryData?.complianceStatus === 'Complied'
                  ? 'bg-emerald-50 text-emerald-700'
                  : summaryData?.complianceStatus === 'Deficit'
                    ? 'bg-rose-50 text-rose-700'
                    : 'bg-amber-50 text-amber-700'
              }`}>
                <TrendingUp className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider truncate">प्रत्यक्ष राखलेले CRR %</div>
                <div className={`text-base font-black font-mono ${
                  summaryData?.complianceStatus === 'Complied'
                    ? 'text-emerald-800'
                    : summaryData?.complianceStatus === 'Deficit'
                      ? 'text-rose-700'
                      : 'text-amber-700'
                }`}>
                  {summaryData?.actualCrrPercent ?? 0}% <span className="text-[10px] font-semibold text-gray-500 font-sans">(लक्ष्य {targetCrrPercent}%)</span>
                </div>
                <div className="mt-0.5">
                  <span className={`px-1.5 py-0.5 rounded-xs text-[9.5px] font-bold inline-flex items-center gap-1 ${
                    summaryData?.complianceStatus === 'Complied'
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                      : summaryData?.complianceStatus === 'Deficit'
                        ? 'bg-rose-100 text-rose-800 border border-rose-300'
                        : 'bg-amber-100 text-amber-800 border border-amber-300'
                  }`}>
                    {summaryData?.complianceStatus === 'Complied' ? <CheckCircle2 className="w-2.5 h-2.5" /> : <AlertTriangle className="w-2.5 h-2.5" />}
                    <span>{summaryData?.statusTextMarathi || 'पडताळणी चालू'}</span>
                  </span>
                </div>
              </div>
            </div>

            {/* Card 4: Surplus / Deficit Amount */}
            <div className={`p-3 rounded-sm border border-slate-300 border-l-4 shadow-2xs flex items-center gap-3 ${
              (summaryData?.surplusDeficitAmount || 0) >= 0 ? 'bg-white border-l-primary' : 'bg-rose-50/20 border-l-rose-600'
            }`}>
              <div className={`p-2 rounded-sm shrink-0 ${
                (summaryData?.surplusDeficitAmount || 0) >= 0 ? 'bg-primary/10 text-primary' : 'bg-rose-50 text-rose-700'
              }`}>
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider truncate">अधिशेष (+) / तुटवडा (-)</div>
                <div className={`text-base font-bold font-mono ${
                  (summaryData?.surplusDeficitAmount || 0) >= 0 ? 'text-primary' : 'text-rose-700'
                }`}>
                  {(summaryData?.surplusDeficitAmount || 0) >= 0 ? '+' : ''} ₹ {fmt(summaryData?.surplusDeficitAmount)}
                </div>
                <div className="text-[10px] text-gray-500 font-medium truncate">
                  आवश्यक रक्कम: ₹ {fmt(summaryData?.requiredCrrAmount)}
                </div>
              </div>
            </div>
          </div>

          {/* Statutory Regulatory Status Strip (Screen Only) */}
          {summaryData && (
            <div className={`mb-3 p-2.5 rounded-sm border text-[11px] flex items-center justify-between gap-2 no-print ${
              summaryData.complianceStatus === 'Complied'
                ? 'bg-emerald-50/80 border-emerald-300 text-emerald-900'
                : summaryData.complianceStatus === 'Deficit'
                  ? 'bg-rose-50/80 border-rose-300 text-rose-900'
                  : 'bg-amber-50/80 border-amber-300 text-amber-900'
            }`}>
              <div className="flex items-center gap-2">
                {summaryData.complianceStatus === 'Complied' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
                )}
                <div className="font-medium">
                  <strong>वैधानिक स्थिती:</strong>{' '}
                  {summaryData.complianceStatus === 'Complied' ? (
                    <span>
                      संस्थेने दिनांक <strong>{formatDisplayDate(asOnDate)}</strong> अखेर एकूण ठेवी ₹ <strong>{fmt(summaryData.totalDeposits)}</strong> च्या तुलनेत{' '}
                      <strong>{summaryData.actualCrrPercent}%</strong> (₹ {fmt(summaryData.totalLiquidCash)}) इतकी तरलता राखली असून विहित १% ते ५% निकषांचे तंतोतंत पालन केले आहे. नियामक मंडळ अंशदान व वैधानिक तरतुदीसाठी संस्था <strong>पात्र (Complied)</strong> आहे.
                    </span>
                  ) : summaryData.complianceStatus === 'Deficit' ? (
                    <span>
                      सावधान: दिनांक <strong>{formatDisplayDate(asOnDate)}</strong> रोजी प्रत्यक्ष CRR <strong>{summaryData.actualCrrPercent}%</strong> हा किमान १.००% निकषापेक्षा कमी असून लक्ष्यानुसार ₹ <strong>{fmt(Math.abs(summaryData.surplusDeficitAmount))}</strong> चा तुटवडा आहे. तातडीने रोख व बँक तरल खात्यांत शिल्लक वाढविणे आवश्यक आहे.
                    </span>
                  ) : (
                    <span>
                      सूचना: दिनांक <strong>{formatDisplayDate(asOnDate)}</strong> रोजी प्रत्यक्ष CRR <strong>{summaryData.actualCrrPercent}%</strong> हा कमाल ५.००% मर्यादेपेक्षा जास्त आहे. अतिरिक्त अनुत्पादक रोकड जिल्हा बँकेत अल्पमुदत मुदत ठेवीत गुंतवावी.
                    </span>
                  )}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <span className={`px-2 py-0.5 rounded-xs font-bold text-[10px] uppercase tracking-wider ${
                  summaryData.complianceStatus === 'Complied'
                    ? 'bg-emerald-700 text-white'
                    : summaryData.complianceStatus === 'Deficit'
                      ? 'bg-rose-700 text-white'
                      : 'bg-amber-700 text-white'
                }`}>
                  {summaryData.complianceStatus === 'Complied' ? '✔ COMPLIANT' : '⚠️ ACTION REQUIRED'}
                </span>
              </div>
            </div>
          )}

          {/* TAB 1: मुख्य सारांश व घटक ताळमेळ */}
          {activeTab === 'summary' && (
            <div className="space-y-3 no-print">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-[11px]">
                {/* Left: Cash in Hand Breakup */}
                <div className="bg-white rounded-sm border border-slate-300 shadow-2xs p-3">
                  <div className="font-bold text-gray-900 text-xs mb-2 pb-1.5 border-b border-slate-300 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-primary">
                      <Wallet className="w-4 h-4" />
                      <span>अ) प्रत्यक्ष रोख शिल्लक (Physical Cash in Hand)</span>
                    </span>
                    <span className="text-primary font-bold font-mono">₹ {fmt(summaryData?.cashInHand)}</span>
                  </div>

                  <table className="w-full text-[11px] border-collapse border border-slate-300">
                    <thead>
                      <tr className="bg-slate-100 text-gray-800 font-bold border-b border-slate-300">
                        <th className="py-1.5 px-2.5 text-left border border-slate-300">रोख खाते / तिजोरी व काउंटर लेजर नाव</th>
                        <th className="py-1.5 px-2.5 text-right border border-slate-300">शिल्लक रक्कम (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summaryData?.cashDetails && summaryData.cashDetails.length > 0 ? (
                        summaryData.cashDetails.map((c) => (
                          <tr key={c.ledgerId} className="hover:bg-slate-50 transition-colors">
                            <td className="py-1 px-2.5 font-medium text-gray-800 border border-slate-200">{c.ledgerName}</td>
                            <td className="py-1 px-2.5 text-right font-bold text-gray-900 font-mono border border-slate-200">₹ {fmt(c.balance)}</td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={2} className="py-3 px-2.5 text-center text-gray-400 border border-slate-200">
                            रोख लेजर्स उपलब्ध नाहीत
                          </td>
                        </tr>
                      )}
                      <tr className="bg-slate-100 font-bold border-t-2 border-slate-400 text-gray-900">
                        <td className="py-1.5 px-2.5 border border-slate-300">एकूण प्रत्यक्ष रोख शिल्लक:</td>
                        <td className="py-1.5 px-2.5 text-right text-emerald-800 font-mono border border-slate-300">₹ {fmt(summaryData?.cashInHand)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* Right: Bank Liquid Demand Accounts Breakup */}
                <div className="bg-white rounded-sm border border-slate-300 shadow-2xs p-3">
                  <div className="font-bold text-gray-900 text-xs mb-2 pb-1.5 border-b border-slate-300 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-primary">
                      <Landmark className="w-4 h-4" />
                      <span>ब) बँकांमधील चालू व बचत तरल खाती (Liquid Bank Balances)</span>
                    </span>
                    <span className="text-primary font-bold font-mono">₹ {fmt(summaryData?.bankCurrentBalances)}</span>
                  </div>

                  <table className="w-full text-[11px] border-collapse border border-slate-300">
                    <thead>
                      <tr className="bg-slate-100 text-gray-800 font-bold border-b border-slate-300">
                        <th className="py-1.5 px-2.5 text-left border border-slate-300">बँक खाते नाव</th>
                        <th className="py-1.5 px-2.5 text-left border border-slate-300">खाते प्रकार</th>
                        <th className="py-1.5 px-2.5 text-right border border-slate-300">नावे शिल्लक (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summaryData?.bankCurrentDetails && summaryData.bankCurrentDetails.length > 0 ? (
                        summaryData.bankCurrentDetails.map((b) => (
                          <tr key={b.ledgerId} className="hover:bg-slate-50 transition-colors">
                            <td className="py-1 px-2.5 font-medium text-gray-800 border border-slate-200">{b.ledgerName}</td>
                            <td className="py-1 px-2.5 text-gray-600 border border-slate-200">{b.accountType}</td>
                            <td className="py-1 px-2.5 text-right font-bold text-gray-900 font-mono border border-slate-200">₹ {fmt(b.balance)}</td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={3} className="py-3 px-2.5 text-center text-gray-400 border border-slate-200">
                            बँक तरल खाती नोंदी उपलब्ध नाहीत
                          </td>
                        </tr>
                      )}
                      <tr className="bg-slate-100 font-bold border-t-2 border-slate-400 text-gray-900">
                        <td colSpan={2} className="py-1.5 px-2.5 border border-slate-300">
                          एकूण बँक तरल खाती शिल्लक
                          {(summaryData?.bankSavingSubTotal || 0) > 0 && (
                            <span className="text-[10px] font-normal text-gray-600 ml-1.5">
                              (चालू: ₹ {fmt(summaryData?.bankCurrentSubTotal)} | बचत: ₹ {fmt(summaryData?.bankSavingSubTotal)})
                            </span>
                          )}
                          :
                        </td>
                        <td className="py-1.5 px-2.5 text-right text-primary font-mono border border-slate-300">₹ {fmt(summaryData?.bankCurrentBalances)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Bottom: Deposits Base Composition */}
              <div className="bg-white rounded-sm border border-slate-300 shadow-2xs p-3">
                <div className="font-bold text-gray-900 text-xs mb-2 pb-1.5 border-b border-slate-300 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-primary">
                    <Building2 className="w-4 h-4" />
                    <span>क) एकूण ठेवींची वर्गवारी व रचना (Deposit Liabilities Composition — दि. {formatDisplayDate(asOnDate)} अखेर)</span>
                  </span>
                  <span className="text-primary font-bold font-mono">₹ {fmt(summaryData?.totalDeposits)}</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
                  <div className="p-2.5 bg-slate-50 rounded-sm border border-slate-300 flex flex-col justify-between">
                    <div>
                      <div className="text-[10.5px] font-bold text-gray-700">१. मुदत ठेवी (Fixed Deposits - FD)</div>
                      <div className="text-sm font-bold text-gray-900 font-mono mt-1">₹ {fmt(summaryData?.depositBreakup?.fixedDeposits)}</div>
                    </div>
                    <div className="text-[10px] text-gray-500 mt-1 font-semibold">
                      प्रमाण: {summaryData?.totalDeposits ? (((summaryData.depositBreakup?.fixedDeposits || 0) / summaryData.totalDeposits) * 100).toFixed(1) : 0}%
                    </div>
                  </div>

                  <div className="p-2.5 bg-slate-50 rounded-sm border border-slate-300 flex flex-col justify-between">
                    <div>
                      <div className="text-[10.5px] font-bold text-gray-700">२. बचत ठेवी (Savings Accounts)</div>
                      <div className="text-sm font-bold text-gray-900 font-mono mt-1">₹ {fmt(summaryData?.depositBreakup?.savingDeposits)}</div>
                    </div>
                    <div className="text-[10px] text-gray-500 mt-1 font-semibold">
                      प्रमाण: {summaryData?.totalDeposits ? (((summaryData.depositBreakup?.savingDeposits || 0) / summaryData.totalDeposits) * 100).toFixed(1) : 0}%
                    </div>
                  </div>

                  <div className="p-2.5 bg-slate-50 rounded-sm border border-slate-300 flex flex-col justify-between">
                    <div>
                      <div className="text-[10.5px] font-bold text-gray-700">३. आवर्ती ठेव (Recurring Deposits - RD)</div>
                      <div className="text-sm font-bold text-gray-900 font-mono mt-1">₹ {fmt(summaryData?.depositBreakup?.recurringDeposits)}</div>
                    </div>
                    <div className="text-[10px] text-gray-500 mt-1 font-semibold">
                      प्रमाण: {summaryData?.totalDeposits ? (((summaryData.depositBreakup?.recurringDeposits || 0) / summaryData.totalDeposits) * 100).toFixed(1) : 0}%
                    </div>
                  </div>

                  <div className="p-2.5 bg-slate-50 rounded-sm border border-slate-300 flex flex-col justify-between">
                    <div>
                      <div className="text-[10.5px] font-bold text-gray-700">४. दैनिक / पिग्मी ठेव (Pigmy Deposits)</div>
                      <div className="text-sm font-bold text-gray-900 font-mono mt-1">₹ {fmt(summaryData?.depositBreakup?.pigmyDeposits)}</div>
                    </div>
                    <div className="text-[10px] text-gray-500 mt-1 font-semibold">
                      प्रमाण: {summaryData?.totalDeposits ? (((summaryData.depositBreakup?.pigmyDeposits || 0) / summaryData.totalDeposits) * 100).toFixed(1) : 0}%
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: दैनिक व पंधरवडानिहाय कल नोंदवही */}
          {activeTab === 'daily' && (
            <div className="bg-white rounded-sm border border-slate-300 shadow-2xs p-3 text-[11px] no-print">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-3 pb-2.5 border-b border-slate-200">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-gray-700">कालावधी:</span>
                  <CbsDateInput
                    maxToday
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    className="px-2 py-1 border border-gray-300 rounded-sm text-xs font-semibold focus:ring-1 focus:ring-primary focus:border-primary h-[28px]"
                  />
                  <span className="text-gray-500 font-medium">ते</span>
                  <CbsDateInput
                    maxToday
                    value={toDate}
                    onChange={(e) => setToDate(e.target.value)}
                    className="px-2 py-1 border border-gray-300 rounded-sm text-xs font-semibold focus:ring-1 focus:ring-primary focus:border-primary h-[28px]"
                  />
                  <button
                    type="button"
                    onClick={() => fetchDailyStatement()}
                    disabled={loading}
                    className="px-3 py-1 bg-primary hover:opacity-90 text-white font-bold rounded-sm text-[11px] flex items-center gap-1 shadow-2xs h-[28px] cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                    <span>पहा</span>
                  </button>
                </div>

                {dailyData && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="bg-slate-100 px-2 py-0.5 rounded-sm border border-slate-300 text-[10.5px] font-semibold text-gray-700">
                      सरासरी CRR: <strong className="text-emerald-700">{dailyData.averageCrrPercent}%</strong>
                    </span>
                    <span className="bg-slate-100 px-2 py-0.5 rounded-sm border border-slate-300 text-[10.5px] font-semibold text-gray-700">
                      उच्चांक: <strong>{dailyData.maxCrrPercent}%</strong>
                    </span>
                    <span className="bg-slate-100 px-2 py-0.5 rounded-sm border border-slate-300 text-[10.5px] font-semibold text-gray-700">
                      नीचांक: <strong>{dailyData.minCrrPercent}%</strong>
                    </span>
                    <span className={`px-2 py-0.5 rounded-sm text-[10.5px] font-bold border ${
                      dailyData.deficitDaysCount === 0
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        : 'bg-rose-50 text-rose-800 border-rose-300'
                    }`}>
                      तुटवडा दिवस: {dailyData.deficitDaysCount} दिवस
                    </span>
                  </div>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse border border-slate-300">
                  <thead>
                    <tr className="bg-slate-100 text-gray-800 font-bold border-b border-slate-300">
                      <th className="py-1.5 px-2 text-left border border-slate-300">तारीख</th>
                      <th className="py-1.5 px-2 text-left border border-slate-300">वार</th>
                      <th className="py-1.5 px-2 text-right border border-slate-300">एकूण ठेवी (₹)</th>
                      <th className="py-1.5 px-2 text-right border border-slate-300">रोख शिल्लक (₹)</th>
                      <th className="py-1.5 px-2 text-right border border-slate-300">बँक तरल खाती (₹)</th>
                      <th className="py-1.5 px-2 text-right border border-slate-300">एकूण तरल रोकड (₹)</th>
                      <th className="py-1.5 px-2 text-right border border-slate-300">प्रत्यक्ष CRR %</th>
                      <th className="py-1.5 px-2 text-right border border-slate-300">आवश्यक रक्कम ({targetCrrPercent}%)</th>
                      <th className="py-1.5 px-2 text-right border border-slate-300">अधिशेष / तुटवडा (₹)</th>
                      <th className="py-1.5 px-2 text-center border border-slate-300">स्थिती</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dailyData?.rows && dailyData.rows.length > 0 ? (
                      dailyData.rows.map((r, idx) => (
                        <tr key={idx} className="hover:bg-primary/5 transition-colors">
                          <td className="py-1.5 px-2 font-medium border border-slate-200 font-mono">{r.displayDate}</td>
                          <td className="py-1.5 px-2 text-gray-600 border border-slate-200">{r.dayOfWeek}</td>
                          <td className="py-1.5 px-2 text-right font-mono border border-slate-200">{fmt(r.totalDeposits)}</td>
                          <td className="py-1.5 px-2 text-right text-emerald-800 font-semibold font-mono border border-slate-200">{fmt(r.cashInHand)}</td>
                          <td className="py-1.5 px-2 text-right text-primary font-semibold font-mono border border-slate-200">{fmt(r.bankCurrent)}</td>
                          <td className="py-1.5 px-2 text-right font-bold text-gray-900 font-mono border border-slate-200">{fmt(r.totalLiquidCash)}</td>
                          <td className="py-1.5 px-2 text-right font-mono font-bold border border-slate-200">
                            <span className={`px-1.5 py-0.5 rounded-xs ${
                              r.crrPercent >= 1.0 && r.crrPercent <= 5.0
                                ? 'text-emerald-800 bg-emerald-50 border border-emerald-300 font-black'
                                : r.crrPercent < 1.0
                                  ? 'text-rose-800 bg-rose-50 border border-rose-300 font-black'
                                  : 'text-amber-800 bg-amber-50 border border-amber-300 font-black'
                            }`}>
                              {r.crrPercent}%
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-right text-gray-600 font-mono border border-slate-200">{fmt(r.requiredAmount)}</td>
                          <td className={`py-1.5 px-2 text-right font-mono font-semibold border border-slate-200 ${
                            r.surplusDeficit >= 0 ? 'text-primary' : 'text-rose-700'
                          }`}>
                            {r.surplusDeficit >= 0 ? '+' : ''}{fmt(r.surplusDeficit)}
                          </td>
                          <td className="py-1.5 px-2 text-center border border-slate-200">
                            <span className="text-[10px] font-bold">{r.statusBadge}</span>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={10} className="py-4 text-center text-gray-400 border border-slate-200">
                          माहिती उपलब्ध नाही. कृपया कालावधी निवडून 'पहा' बटणावर क्लिक करा.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: शाखानिहाय रोख मर्यादा पडताळणी */}
          {activeTab === 'branch' && (
            <div className="bg-white rounded-sm border border-slate-300 shadow-2xs p-3 text-[11px] no-print">
              <div className="font-bold text-gray-900 text-xs mb-2 pb-1.5 border-b border-slate-300 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-primary">
                  <Building2 className="w-4 h-4" />
                  <span>शाखानिहाय मंजूर रोख धारणा मर्यादा (Retention Limit) व तिजोरी विमा सुरक्षा पडताळणी</span>
                </span>
                <span className="text-gray-600 text-[10.5px] font-semibold">अखेर दिनांक: {formatDisplayDate(asOnDate)}</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse border border-slate-300">
                  <thead>
                    <tr className="bg-slate-100 text-gray-800 font-bold border-b border-slate-300">
                      <th className="py-1.5 px-2 text-left border border-slate-300">शाखा कोड</th>
                      <th className="py-1.5 px-2 text-left border border-slate-300">शाखा नाव</th>
                      <th className="py-1.5 px-2 text-left border border-slate-300">शाखा प्रकार</th>
                      <th className="py-1.5 px-2 text-right border border-slate-300">मंजूर रोख मर्यादा (₹)</th>
                      <th className="py-1.5 px-2 text-right border border-slate-300">प्रत्यक्ष रोख शिल्लक (₹)</th>
                      <th className="py-1.5 px-2 text-right border border-slate-300">मर्यादा फरक (₹)</th>
                      <th className="py-1.5 px-2 text-right border border-slate-300">विमा संरक्षण मर्यादा (₹)</th>
                      <th className="py-1.5 px-2 text-center border border-slate-300">विमा सुरक्षा</th>
                      <th className="py-1.5 px-2 text-center border border-slate-300">स्थिती</th>
                    </tr>
                  </thead>
                  <tbody>
                    {branchData && branchData.length > 0 ? (
                      <>
                        {branchData.map((b) => (
                          <tr key={b.branchId} className="hover:bg-primary/5 transition-colors">
                            <td className="py-1.5 px-2 font-semibold text-gray-700 font-mono border border-slate-200">{b.branchCode}</td>
                            <td className="py-1.5 px-2 font-bold text-gray-900 border border-slate-200">{b.branchName}</td>
                            <td className="py-1.5 px-2 text-gray-500 border border-slate-200">{b.branchType}</td>
                            <td className="py-1.5 px-2 text-right font-mono border border-slate-200">₹ {fmt(b.approvedCashLimit)}</td>
                            <td className="py-1.5 px-2 text-right font-bold text-emerald-800 font-mono border border-slate-200">₹ {fmt(b.actualCashBalance)}</td>
                            <td className={`py-1.5 px-2 text-right font-mono font-semibold border border-slate-200 ${
                              b.isBreached ? 'text-rose-700' : 'text-gray-600'
                            }`}>
                              {b.variance > 0 ? `+ ₹ ${fmt(b.variance)} (उल्लंघन)` : `₹ ${fmt(Math.abs(b.variance))} (मर्यादेत)`}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono border border-slate-200">₹ {fmt(b.insuranceLimit)}</td>
                            <td className="py-1.5 px-2 text-center border border-slate-200">
                              <span className={`px-1.5 py-0.5 rounded-xs text-[10px] font-bold border ${
                                b.isInsuranceAdequate
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                  : 'bg-rose-50 text-rose-800 border-rose-300'
                              }`}>
                                {b.isInsuranceAdequate ? '✅ संरक्षित' : '⚠️ अपुरे कव्हर'}
                              </span>
                            </td>
                            <td className="py-1.5 px-2 text-center border border-slate-200">
                              <span className={`px-1.5 py-0.5 rounded-xs text-[10px] font-bold border ${
                                b.isBreached
                                  ? 'bg-rose-50 text-rose-800 border-rose-300'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              }`}>
                                {b.statusBadge}
                              </span>
                            </td>
                          </tr>
                        ))}
                        <tr className="bg-slate-100 font-bold border-t-2 border-slate-400 text-gray-900">
                          <td colSpan={3} className="py-1.5 px-2 border border-slate-300 text-right">एकूण सर्व शाखा (Total):</td>
                          <td className="py-1.5 px-2 border border-slate-300 text-right font-mono">₹ {fmt(branchTotals.approved)}</td>
                          <td className="py-1.5 px-2 border border-slate-300 text-right font-mono text-emerald-800">₹ {fmt(branchTotals.actual)}</td>
                          <td className="py-1.5 px-2 border border-slate-300 text-right font-mono">
                            {branchTotals.variance > 0 ? `+ ₹ ${fmt(branchTotals.variance)}` : `₹ ${fmt(Math.abs(branchTotals.variance))}`}
                          </td>
                          <td className="py-1.5 px-2 border border-slate-300 text-right font-mono">₹ {fmt(branchTotals.insurance)}</td>
                          <td colSpan={2} className="py-1.5 px-2 border border-slate-300 text-center text-[10px]">
                            प्रत्यक्ष रोख ताळमेळ पूर्ण
                          </td>
                        </tr>
                      </>
                    ) : (
                      <tr>
                        <td colSpan={9} className="py-4 text-center text-gray-400 border border-slate-200">
                          शाखा माहिती उपलब्ध नाही.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: वैधानिक नियम व अंमलबजावणी आराखडा */}
          {activeTab === 'framework' && (
            <div className="space-y-3 no-print">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="bg-white rounded-sm border border-slate-300 shadow-2xs p-3">
                  <div className="font-bold text-gray-900 text-xs mb-2 pb-1.5 border-b border-slate-300 flex items-center gap-1.5 text-primary">
                    <Scale className="w-4 h-4" />
                    <span>१. वैधानिक तरलता निकष (Statutory Liquidity Norms)</span>
                  </div>
                  <ul className="space-y-2 text-[11px] text-gray-700">
                    <li className="flex items-start gap-2">
                      <span className="w-4 h-4 rounded-full bg-emerald-100 text-emerald-800 font-bold flex items-center justify-center shrink-0 text-[10px]">१</span>
                      <div>
                        <strong className="text-gray-900">किमान CRR प्रमाण (१.००%):</strong> महाराष्ट्र सहकारी संस्था कायदा व पतसंस्था नियामक मंडळ, पुणे मार्गदर्शक तत्त्वांनुसार प्रत्येक पतसंस्थेने एकूण ठेवींच्या किमान १% इतकी रोख तरलता राखणे कायदेशीररित्या अनिवार्य आहे.
                      </div>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-4 h-4 rounded-full bg-primary/10 text-primary font-bold flex items-center justify-center shrink-0 text-[10px]">२</span>
                      <div>
                        <strong className="text-gray-900">आदर्श प्रमाण (३.००%):</strong> दैनिक ठेवी परतावा, धनादेश वटणावळ आणि आकस्मिक रोख गरजा सुरळीत चालण्यासाठी ३.००% तरलता राखणे आदर्श मानले जाते.
                      </div>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-4 h-4 rounded-full bg-amber-100 text-amber-800 font-bold flex items-center justify-center shrink-0 text-[10px]">३</span>
                      <div>
                        <strong className="text-gray-900">कमाल मर्यादा (५.००%):</strong> ५.००% पेक्षा जास्त रोख ठेवणे अनुत्पादक मानले जाते. संस्थेला व्याज तोटा होऊ नये म्हणून अतिरिक्त रोकड तात्काळ जिल्हा मध्यवर्ती बँकेच्या मुदत ठेवींमध्ये गुंतवावी.
                      </div>
                    </li>
                  </ul>
                </div>

                <div className="bg-white rounded-sm border border-slate-300 shadow-2xs p-3">
                  <div className="font-bold text-gray-900 text-xs mb-2 pb-1.5 border-b border-slate-300 flex items-center gap-1.5 text-primary">
                    <Percent className="w-4 h-4" />
                    <span>२. CRR गणना सूत्र व घटकांची व्याप्ती (Formula & Components)</span>
                  </div>
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-sm mb-2 text-center font-mono font-bold text-gray-800 text-[11px]">
                    CRR % = (उपलब्ध रोख तरलता ÷ एकूण ठेवी दायित्व NDTL) × १००
                  </div>
                  <div className="space-y-1.5 text-[11px] text-gray-700">
                    <div>
                      <strong className="text-gray-900">अंश (Numerator):</strong> प्रत्यक्ष तिजोरी व काउंटर रोख शिल्लक (Cash in Hand) + बँकांमधील चालू व बचत मागणी खाती (नावे शिल्लक).
                    </div>
                    <div>
                      <strong className="text-gray-900">छेद (Denominator):</strong> एकूण बाह्य ठेवी दायित्व (NDTL) = मुदत ठेवी (FD) + बचत खाती (Savings) + आवर्ती ठेवी (RD) + पिग्मी ठेवी (Pigmy).
                    </div>
                    <div className="text-[10px] text-primary font-bold mt-1">
                      * टीप: बँकेतील मुदत ठेवी (FD) या SLR मध्ये गणल्या जातात आणि बँक ओव्हरड्राफ्ट / कॅश क्रेडिट (OD/CC) कर्ज खाती CRR मधून पूर्णपणे वगळली जातात.
                    </div>
                  </div>
                </div>

                <div className="bg-white rounded-sm border border-slate-300 shadow-2xs p-3">
                  <div className="font-bold text-gray-900 text-xs mb-2 pb-1.5 border-b border-slate-300 flex items-center gap-1.5 text-primary">
                    <Building2 className="w-4 h-4" />
                    <span>३. शाखा रोख धारणा मर्यादा व तिजोरी विमा (Retention & Insurance)</span>
                  </div>
                  <ul className="space-y-2 text-[11px] text-gray-700">
                    <li className="flex items-start gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span>संचालक मंडळाने व कॅश मॅनेजमेंट सेटिंगमध्ये मंजूर केलेली <strong>रोख धारणा मर्यादा (Cash Retention Limit)</strong> प्रत्येक शाखेसाठी लागू राहील.</span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span>दिवसाअखेर अतिरिक्त रोकड आढळल्यास ती दुसऱ्या दिवशी सकाळी पहिल्या सत्रात जिल्हा बँक किंवा मुख्य शाखेत जमा करावी.</span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span>प्रत्येक शाखेचा <strong>तिजोरी रोख विमा (Cash-in-Safe Cover)</strong> हा प्रत्यक्ष मंजूर रोख मर्यादेपेक्षा जास्त असावा.</span>
                    </li>
                  </ul>
                </div>

                <div className="bg-white rounded-sm border border-slate-300 shadow-2xs p-3">
                  <div className="font-bold text-gray-900 text-xs mb-2 pb-1.5 border-b border-slate-300 flex items-center gap-1.5 text-primary">
                    <ShieldCheck className="w-4 h-4" />
                    <span>४. आपत्कालीन तरलता व्यवस्थापन कृती आराखडा (Action Plan)</span>
                  </div>
                  <div className="space-y-2 text-[11px] text-gray-700">
                    <div className="p-1.5 bg-rose-50 border border-rose-200 rounded-sm">
                      <strong className="text-rose-800">CRR १% पेक्षा कमी (तुटवडा/धोका):</strong> नवीन कर्ज वितरण तात्काळ थांबवावे, बँक ओव्हरड्राफ्ट/क्रेडिट लाईन सक्रिय करावी, आणि मुदतपूर्व ठेवी परताव्यावर तात्पुरते नियंत्रण आणावे.
                    </div>
                    <div className="p-1.5 bg-amber-50 border border-amber-200 rounded-sm">
                      <strong className="text-amber-800">CRR १% ते ३% (सावध स्थिती):</strong> दैनंदिन रोख आवक-जावकचे काटेकोर संनियंत्रण ठेवावे व ठेवी गोळा करणाऱ्या प्रतिनिधींकडून रोख वेळेत जमा करून घ्यावी.
                    </div>
                    <div className="p-1.5 bg-emerald-50 border border-emerald-200 rounded-sm">
                      <strong className="text-emerald-800">CRR ५% पेक्षा जास्त (अतिरिक्त रोख):</strong> अतिरिक्त अनुत्पादक रोकड जिल्हा बँकेत अल्पमुदत मुदत ठेवीत (Short Term FD) गुंतवून संस्थेचे व्याज उत्पन्न वाढवावे.
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* ========================================================================= */}
      {/* OFFICIAL CBS A4 PRINT PREVIEW & MULTI-PAGE PRINT SHEET                    */}
      {/* ========================================================================= */}
      <div
        className={`crr-print-sheet ${
          isPreviewOpen
            ? `block bg-white border border-slate-300 shadow-md mx-auto w-full p-5 sm:p-7 ${
                paperSize === 'a4-landscape' ? 'max-w-[297mm]' : 'max-w-[210mm]'
              }`
            : 'hidden print:block'
        } text-slate-900`}
      >
        {/* Official Boxed Society Header */}
        <div className="border border-slate-900 bg-slate-50/70 px-3 py-2 mb-2 text-center crr-avoid-break">
          <div className="flex items-center justify-between text-[10px] font-semibold text-slate-700 border-b border-dashed border-slate-400 pb-1 mb-1">
            <span>रजि. नं.: {summaryData?.sanstha?.registrationNo || '-'}</span>
            <span>शाखा: {selectedBranchLabel}</span>
            <span>रजि. दि.: {formatDisplayDate(summaryData?.sanstha?.registrationDate)}</span>
          </div>
          <h1 className="text-base sm:text-lg font-extrabold text-slate-950 tracking-tight leading-snug">
            {summaryData?.sanstha?.name || 'नागरी सहकारी पतसंस्था मर्यादित'}
          </h1>
          {summaryData?.sanstha?.address && (
            <p className="text-[10.5px] text-slate-700 font-medium mt-0.5">
              {summaryData.sanstha.address}
              {summaryData.sanstha.contactNo ? ` | संपर्क: ${summaryData.sanstha.contactNo}` : ''}
            </p>
          )}
        </div>

        {/* Report Title Ribbon */}
        <div className="border border-slate-700 bg-slate-100 px-3 py-1.5 mb-3 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-bold text-slate-900 crr-avoid-break">
          <span>
            CRR (रोख राखीव प्रमाण व तरलता अनुपालन) वैधानिक विवरणपत्र
            {printScope === 'active-tab' && activeTab === 'daily' && ' — दैनिक कल नोंदवही'}
            {printScope === 'active-tab' && activeTab === 'branch' && ' — शाखानिहाय रोख धारणा मर्यादा'}
          </span>
          <span>
            अखेर दिनांक: {formatDisplayDate(asOnDate)} | विहित निकष: १.००% ते ५.००% | लक्ष्य: {targetCrrPercent}%
          </span>
        </div>

        {/* SECTION 1: STATUTORY SUMMARY & LEDGER BREAKUPS */}
        {showPrintSummary && (
          <div className="mb-4 space-y-3">
            <div>
              <div className="font-bold text-[11.5px] text-slate-950 border-b border-slate-500 pb-1 mb-1.5">
                विभाग १ — रोख तरलता, ठेवी दायित्व व वैधानिक CRR अनुपालन सारांश (दि. {formatDisplayDate(asOnDate)} अखेर)
              </div>
              <table className="crr-print-table w-full text-[10.5px] border-collapse border border-slate-800">
                <thead>
                  <tr className="bg-slate-100 text-slate-950 font-bold">
                    <th className="py-1 px-2 text-center border border-slate-800 w-12">अ.क्र.</th>
                    <th className="py-1 px-2 text-left border border-slate-800">तपशील / वैधानिक घटक नाव</th>
                    <th className="py-1 px-2 text-right border border-slate-800 w-44">रक्कम (₹) / प्रमाण</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="bg-slate-50/80 font-bold">
                    <td className="py-1 px-2 border border-slate-800 text-center">१</td>
                    <td className="py-1 px-2 border border-slate-800">एकूण बाह्य ठेवी दायित्व (NDTL Deposits Base: अ + ब + क + ड)</td>
                    <td className="py-1 px-2 border border-slate-800 text-right font-mono">₹ {fmt(summaryData?.totalDeposits)}</td>
                  </tr>
                  <tr>
                    <td className="py-1 px-2 border border-slate-800 text-center">अ</td>
                    <td className="py-1 px-2 border border-slate-800 pl-5">मुदत ठेवी (Fixed Deposits - FD)</td>
                    <td className="py-1 px-2 border border-slate-800 text-right font-mono">₹ {fmt(summaryData?.depositBreakup?.fixedDeposits)}</td>
                  </tr>
                  <tr>
                    <td className="py-1 px-2 border border-slate-800 text-center">ब</td>
                    <td className="py-1 px-2 border border-slate-800 pl-5">बचत ठेवी (Savings Accounts)</td>
                    <td className="py-1 px-2 border border-slate-800 text-right font-mono">₹ {fmt(summaryData?.depositBreakup?.savingDeposits)}</td>
                  </tr>
                  <tr>
                    <td className="py-1 px-2 border border-slate-800 text-center">क</td>
                    <td className="py-1 px-2 border border-slate-800 pl-5">आवर्ती ठेवी (Recurring Deposits - RD)</td>
                    <td className="py-1 px-2 border border-slate-800 text-right font-mono">₹ {fmt(summaryData?.depositBreakup?.recurringDeposits)}</td>
                  </tr>
                  <tr>
                    <td className="py-1 px-2 border border-slate-800 text-center">ड</td>
                    <td className="py-1 px-2 border border-slate-800 pl-5">दैनिक / पिग्मी ठेवी (Pigmy Deposits)</td>
                    <td className="py-1 px-2 border border-slate-800 text-right font-mono">₹ {fmt(summaryData?.depositBreakup?.pigmyDeposits)}</td>
                  </tr>
                  <tr className="font-semibold">
                    <td className="py-1 px-2 border border-slate-800 text-center">२</td>
                    <td className="py-1 px-2 border border-slate-800">प्रत्यक्ष तिजोरी व काउंटर रोख शिल्लक (Physical Cash in Hand)</td>
                    <td className="py-1 px-2 border border-slate-800 text-right font-mono">₹ {fmt(summaryData?.cashInHand)}</td>
                  </tr>
                  <tr className="font-semibold">
                    <td className="py-1 px-2 border border-slate-800 text-center">३</td>
                    <td className="py-1 px-2 border border-slate-800">
                      बँकांमधील चालू व बचत तरल मागणी खाती शिल्लक (Liquid Bank Demand Accounts)
                    </td>
                    <td className="py-1 px-2 border border-slate-800 text-right font-mono">₹ {fmt(summaryData?.bankCurrentBalances)}</td>
                  </tr>
                  <tr className="bg-slate-100 font-bold">
                    <td className="py-1.5 px-2 border border-slate-800 text-center">४</td>
                    <td className="py-1.5 px-2 border border-slate-800">एकूण उपलब्ध रोख तरलता (Total Liquid Cash: २ + ३)</td>
                    <td className="py-1.5 px-2 border border-slate-800 text-right font-mono">₹ {fmt(summaryData?.totalLiquidCash)}</td>
                  </tr>
                  <tr>
                    <td className="py-1 px-2 border border-slate-800 text-center">५</td>
                    <td className="py-1 px-2 border border-slate-800 font-semibold">विहित वैधानिक CRR निकष (%) — पतसंस्था नियामक मंडळ, पुणे</td>
                    <td className="py-1 px-2 border border-slate-800 text-right font-mono font-bold">१.००% ते ५.००%</td>
                  </tr>
                  <tr className="bg-slate-100 font-bold">
                    <td className="py-1.5 px-2 border border-slate-800 text-center">६</td>
                    <td className="py-1.5 px-2 border border-slate-800">प्रत्यक्ष राखलेले CRR प्रमाण (%) = (४ ÷ १) × १००</td>
                    <td className="py-1.5 px-2 border border-slate-800 text-right font-mono text-xs">{summaryData?.actualCrrPercent ?? 0}%</td>
                  </tr>
                  <tr>
                    <td className="py-1 px-2 border border-slate-800 text-center">७</td>
                    <td className="py-1 px-2 border border-slate-800">आवश्यक CRR रक्कम (संस्थेचे लक्ष्य {targetCrrPercent}% प्रमाणे)</td>
                    <td className="py-1 px-2 border border-slate-800 text-right font-mono">₹ {fmt(summaryData?.requiredCrrAmount)}</td>
                  </tr>
                  <tr className="font-bold">
                    <td className="py-1 px-2 border border-slate-800 text-center">८</td>
                    <td className="py-1 px-2 border border-slate-800">तरलता अधिशेष (+) / तुटवडा (-) रक्कम</td>
                    <td className="py-1 px-2 border border-slate-800 text-right font-mono">
                      {(summaryData?.surplusDeficitAmount || 0) >= 0 ? '+' : ''} ₹ {fmt(summaryData?.surplusDeficitAmount)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1 px-2 border border-slate-800 text-center">९</td>
                    <td className="py-1 px-2 border border-slate-800 font-semibold">वैधानिक अनुपालन व अंशदान पात्रता निष्कर्ष</td>
                    <td className="py-1 px-2 border border-slate-800 text-right font-bold">{summaryData?.statusTextMarathi || '-'}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Cash & Bank Ledger-wise Breakup Tables for Print */}
            <div className="grid grid-cols-1 md:grid-cols-2 print:grid-cols-2 gap-3">
              <div>
                <div className="font-bold text-[11px] text-slate-950 mb-1">
                  १-अ) प्रत्यक्ष रोख लेजरनिहाय शिल्लक यादी
                </div>
                <table className="crr-print-table w-full text-[10px] border-collapse border border-slate-800">
                  <thead>
                    <tr className="bg-slate-100 font-bold text-slate-950">
                      <th className="py-1 px-2 text-left border border-slate-800">रोख लेजर नाव</th>
                      <th className="py-1 px-2 text-right border border-slate-800 w-32">शिल्लक (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summaryData?.cashDetails && summaryData.cashDetails.length > 0 ? (
                      summaryData.cashDetails.map((c) => (
                        <tr key={c.ledgerId}>
                          <td className="py-1 px-2 border border-slate-800">{c.ledgerName}</td>
                          <td className="py-1 px-2 border border-slate-800 text-right font-mono">{fmt(c.balance)}</td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={2} className="py-1.5 px-2 border border-slate-800 text-center text-slate-500">
                          नोंदी उपलब्ध नाहीत
                        </td>
                      </tr>
                    )}
                    <tr className="bg-slate-100 font-bold">
                      <td className="py-1 px-2 border border-slate-800">एकूण प्रत्यक्ष रोख:</td>
                      <td className="py-1 px-2 border border-slate-800 text-right font-mono">₹ {fmt(summaryData?.cashInHand)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div>
                <div className="font-bold text-[11px] text-slate-950 mb-1">
                  १-ब) बँक तरल मागणी खातेनिहाय शिल्लक यादी
                </div>
                <table className="crr-print-table w-full text-[10px] border-collapse border border-slate-800">
                  <thead>
                    <tr className="bg-slate-100 font-bold text-slate-950">
                      <th className="py-1 px-2 text-left border border-slate-800">बँक खाते नाव</th>
                      <th className="py-1 px-2 text-left border border-slate-800 w-28">प्रकार</th>
                      <th className="py-1 px-2 text-right border border-slate-800 w-28">शिल्लक (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summaryData?.bankCurrentDetails && summaryData.bankCurrentDetails.length > 0 ? (
                      summaryData.bankCurrentDetails.map((b) => (
                        <tr key={b.ledgerId}>
                          <td className="py-1 px-2 border border-slate-800">{b.ledgerName}</td>
                          <td className="py-1 px-2 border border-slate-800">{b.accountType}</td>
                          <td className="py-1 px-2 border border-slate-800 text-right font-mono">{fmt(b.balance)}</td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={3} className="py-1.5 px-2 border border-slate-800 text-center text-slate-500">
                          नोंदी उपलब्ध नाहीत
                        </td>
                      </tr>
                    )}
                    <tr className="bg-slate-100 font-bold">
                      <td colSpan={2} className="py-1 px-2 border border-slate-800">एकूण बँक तरल खाती शिल्लक:</td>
                      <td className="py-1 px-2 border border-slate-800 text-right font-mono">₹ {fmt(summaryData?.bankCurrentBalances)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* SECTION 2: DAILY CRR TREND REGISTER */}
        {showPrintDaily && (
          <div className="mb-4">
            <div className="font-bold text-[11.5px] text-slate-950 border-b border-slate-500 pb-1 mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <span>
                विभाग २ — दैनिक व पंधरवडानिहाय CRR कल नोंदवही ({formatDisplayDate(dailyData?.fromDate || fromDate)} ते {formatDisplayDate(dailyData?.toDate || toDate)})
              </span>
              {dailyData && (
                <span className="text-[10px] font-semibold text-slate-800">
                  सरासरी: {dailyData.averageCrrPercent}% | उच्चांक: {dailyData.maxCrrPercent}% | नीचांक: {dailyData.minCrrPercent}% | तुटवडा दिवस: {dailyData.deficitDaysCount}
                </span>
              )}
            </div>

            <table className="crr-print-table w-full text-[9.5px] border-collapse border border-slate-800">
              <thead>
                <tr className="bg-slate-100 font-bold text-slate-950">
                  <th className="py-1 px-1.5 text-left border border-slate-800">तारीख</th>
                  <th className="py-1 px-1 text-center border border-slate-800">वार</th>
                  <th className="py-1 px-1.5 text-right border border-slate-800">एकूण ठेवी (₹)</th>
                  <th className="py-1 px-1.5 text-right border border-slate-800">रोख शिल्लक (₹)</th>
                  <th className="py-1 px-1.5 text-right border border-slate-800">बँक तरल (₹)</th>
                  <th className="py-1 px-1.5 text-right border border-slate-800">एकूण तरल (₹)</th>
                  <th className="py-1 px-1.5 text-right border border-slate-800">CRR %</th>
                  <th className="py-1 px-1.5 text-right border border-slate-800">आवश्यक ({targetCrrPercent}%)</th>
                  <th className="py-1 px-1.5 text-right border border-slate-800">अधिशेष/तूट (₹)</th>
                  <th className="py-1 px-1.5 text-center border border-slate-800">स्थिती</th>
                </tr>
              </thead>
              <tbody>
                {dailyData?.rows && dailyData.rows.length > 0 ? (
                  dailyData.rows.map((r, idx) => (
                    <tr key={idx}>
                      <td className="py-0.5 px-1.5 border border-slate-800 font-mono">{r.displayDate}</td>
                      <td className="py-0.5 px-1 border border-slate-800 text-center">{r.dayOfWeek}</td>
                      <td className="py-0.5 px-1.5 border border-slate-800 text-right font-mono">{fmt(r.totalDeposits)}</td>
                      <td className="py-0.5 px-1.5 border border-slate-800 text-right font-mono">{fmt(r.cashInHand)}</td>
                      <td className="py-0.5 px-1.5 border border-slate-800 text-right font-mono">{fmt(r.bankCurrent)}</td>
                      <td className="py-0.5 px-1.5 border border-slate-800 text-right font-mono font-semibold">{fmt(r.totalLiquidCash)}</td>
                      <td className="py-0.5 px-1.5 border border-slate-800 text-right font-mono font-bold">{r.crrPercent}%</td>
                      <td className="py-0.5 px-1.5 border border-slate-800 text-right font-mono">{fmt(r.requiredAmount)}</td>
                      <td className="py-0.5 px-1.5 border border-slate-800 text-right font-mono">
                        {r.surplusDeficit >= 0 ? '+' : ''}{fmt(r.surplusDeficit)}
                      </td>
                      <td className="py-0.5 px-1.5 border border-slate-800 text-center font-semibold">
                        {r.status === 'Complied' ? 'योग्य' : r.status === 'Deficit' ? 'तुटवडा' : 'अतिरिक्त'}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={10} className="py-2 px-2 border border-slate-800 text-center text-slate-500">
                      दैनिक नोंदवही नोंदी उपलब्ध नाहीत
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* SECTION 3: BRANCH CASH RETENTION & VAULT INSURANCE VERIFICATION */}
        {showPrintBranch && (
          <div className="mb-4">
            <div className="font-bold text-[11.5px] text-slate-950 border-b border-slate-500 pb-1 mb-1.5">
              विभाग ३ — शाखानिहाय रोख धारणा मर्यादा व तिजोरी विमा सुरक्षा पडताळणी (दि. {formatDisplayDate(asOnDate)} अखेर)
            </div>
            <table className="crr-print-table w-full text-[10px] border-collapse border border-slate-800">
              <thead>
                <tr className="bg-slate-100 font-bold text-slate-950">
                  <th className="py-1 px-1.5 text-left border border-slate-800">कोड</th>
                  <th className="py-1 px-1.5 text-left border border-slate-800">शाखा नाव</th>
                  <th className="py-1 px-1.5 text-left border border-slate-800">प्रकार</th>
                  <th className="py-1 px-1.5 text-right border border-slate-800">मंजूर मर्यादा (₹)</th>
                  <th className="py-1 px-1.5 text-right border border-slate-800">प्रत्यक्ष रोख (₹)</th>
                  <th className="py-1 px-1.5 text-right border border-slate-800">मर्यादा फरक (₹)</th>
                  <th className="py-1 px-1.5 text-right border border-slate-800">विमा मर्यादा (₹)</th>
                  <th className="py-1 px-1.5 text-center border border-slate-800">विमा सुरक्षा</th>
                  <th className="py-1 px-1.5 text-center border border-slate-800">स्थिती</th>
                </tr>
              </thead>
              <tbody>
                {branchData && branchData.length > 0 ? (
                  <>
                    {branchData.map((b) => (
                      <tr key={b.branchId}>
                        <td className="py-1 px-1.5 border border-slate-800 font-mono">{b.branchCode}</td>
                        <td className="py-1 px-1.5 border border-slate-800 font-semibold">{b.branchName}</td>
                        <td className="py-1 px-1.5 border border-slate-800">{b.branchType}</td>
                        <td className="py-1 px-1.5 border border-slate-800 text-right font-mono">{fmt(b.approvedCashLimit)}</td>
                        <td className="py-1 px-1.5 border border-slate-800 text-right font-mono font-bold">{fmt(b.actualCashBalance)}</td>
                        <td className="py-1 px-1.5 border border-slate-800 text-right font-mono">
                          {b.variance > 0 ? `+${fmt(b.variance)}` : fmt(Math.abs(b.variance))}
                        </td>
                        <td className="py-1 px-1.5 border border-slate-800 text-right font-mono">{fmt(b.insuranceLimit)}</td>
                        <td className="py-1 px-1.5 border border-slate-800 text-center">
                          {b.isInsuranceAdequate ? 'संरक्षित' : 'अपुरे कव्हर'}
                        </td>
                        <td className="py-1 px-1.5 border border-slate-800 text-center font-semibold">
                          {b.isBreached ? 'उल्लंघन' : 'मर्यादेत'}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-slate-100 font-bold">
                      <td colSpan={3} className="py-1 px-1.5 border border-slate-800 text-right">एकूण सर्व शाखा (Total):</td>
                      <td className="py-1 px-1.5 border border-slate-800 text-right font-mono">₹ {fmt(branchTotals.approved)}</td>
                      <td className="py-1 px-1.5 border border-slate-800 text-right font-mono">₹ {fmt(branchTotals.actual)}</td>
                      <td className="py-1 px-1.5 border border-slate-800 text-right font-mono">
                        {branchTotals.variance > 0 ? `+${fmt(branchTotals.variance)}` : fmt(Math.abs(branchTotals.variance))}
                      </td>
                      <td className="py-1 px-1.5 border border-slate-800 text-right font-mono">₹ {fmt(branchTotals.insurance)}</td>
                      <td colSpan={2} className="py-1 px-1.5 border border-slate-800 text-center">ताळमेळ पूर्ण</td>
                    </tr>
                  </>
                ) : (
                  <tr>
                    <td colSpan={9} className="py-2 px-2 border border-slate-800 text-center text-slate-500">
                      शाखा नोंदी उपलब्ध नाहीत
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* SECTION 4 (Only when user prints Framework tab specifically) */}
        {showPrintFramework && (
          <div className="mb-4 text-[10.5px] space-y-2 border border-slate-800 p-3">
            <div className="font-bold text-xs border-b border-slate-400 pb-1">
              वैधानिक CRR नियम व तरलता व्यवस्थापन मार्गदर्शक तत्त्वे
            </div>
            <p><strong>१. विहित प्रमाण:</strong> एकूण बाह्य ठेवींच्या (NDTL) किमान १.००% व कमाल ५.००% दरम्यान (आदर्श ३.००%) रोख तरलता राखणे बंधनकारक आहे.</p>
            <p><strong>२. गणना सूत्र:</strong> CRR % = ((प्रत्यक्ष तिजोरी व काउंटर रोख + बँक चालू व बचत मागणी खाती नावे शिल्लक) ÷ (मुदत + बचत + आवर्ती + पिग्मी ठेवी)) × १००.</p>
            <p><strong>३. तिजोरी मर्यादा व विमा:</strong> प्रत्येक शाखेची प्रत्यक्ष रोख शिल्लक संचालक मंडळाने मंजूर केलेल्या धारणा मर्यादेत व तिजोरी विमा संरक्षणाच्या आत असावी.</p>
          </div>
        )}

        {/* Official CBS 3-Tier Signatures & Audit Footer */}
        <div className="mt-12 pt-3 text-[10.5px] crr-avoid-break">
          <div className="grid grid-cols-3 gap-6 text-center">
            <div>
              <div className="h-10"></div>
              <div className="font-bold border-t border-slate-800 pt-1">रोखपाल / कॅशियर</div>
              <div className="text-[9.5px] text-slate-600">(तयार केले / Maker)</div>
            </div>
            <div>
              <div className="h-10"></div>
              <div className="font-bold border-t border-slate-800 pt-1">लेखापाल / अंतर्गत लेखापरीक्षक</div>
              <div className="text-[9.5px] text-slate-600">(तपासले / Checker)</div>
            </div>
            <div>
              <div className="h-10"></div>
              <div className="font-bold border-t border-slate-800 pt-1">मुख्य कार्यकारी अधिकारी / व्यवस्थापक</div>
              <div className="text-[9.5px] text-slate-600">(मंजूर केले / Authorized)</div>
            </div>
          </div>
          <div className="border-t border-slate-300 mt-5 pt-1.5 flex items-center justify-between text-[9px] text-slate-500 font-mono">
            <span>तयार करणारे: {user?.username || 'admin'} | SmartBanking Core Banking System</span>
            <span>प्रिंट दिनांक: {new Date().toLocaleDateString('en-GB')}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
