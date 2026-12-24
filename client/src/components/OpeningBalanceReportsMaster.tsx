import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import { toast } from 'react-hot-toast';
import {
  Search,
  RefreshCw,
  Building2,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  ChevronRight,
  Calendar,
  FileBarChart2,
  Download,
  FileText,
  Table2,
  ExternalLink,
  X
} from 'lucide-react';
import CbsReportLayout, { formatDisplayDate, CbsPaperSize, CbsSignatureTier } from './common/CbsReportLayout';
import CbsDateInput from './common/CbsDateInput';
import BalanceSheet from './BalanceSheet';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import { getCachedMasterData } from '../utils/apiCache';
import { openAuthenticatedChildTab } from '../utils/authStorage';
import { CbsPaperPreset, isStandaloneReportMode, postQuestPdfBlob } from '../utils/cbsPdfReportUtils';
import {
  buildObSummaryTabularPayload,
  buildObBalanceSheetPdfPayload,
  buildObModuleTabularPayload
} from '../utils/openingBalanceReportsPdfBuilder';

type ModuleKey =
  | 'summary'
  | 'balance-sheet'
  | 'saving'
  | 'fd'
  | 'rd'
  | 'pigmy'
  | 'loan'
  | 'share'
  | 'investment'
  | 'deadstock'
  | 'cash'
  | 'bank'
  | 'branch-ledger'
  | 'customer';

type DataModuleKey = Exclude<ModuleKey, 'summary' | 'balance-sheet'>;

type SelectedReportKey = '' | ModuleKey;

interface MetaResponse {
  branchId: number;
  branchName: string;
  financialYearId: number;
  effectiveCutoffDate?: string;
  isAsOfMode?: boolean;
  financialYearLabel: string;
  financialYears: FinancialYearItem[];
}

interface SummaryModuleRow {
  moduleKey: DataModuleKey;
  titleMr: string;
  titleEn: string;
  balanceSide: string;
  accountCount: number;
  principalTotal: number;
  rawPrincipalTotal?: number;
  capitalizedInterestTotal?: number;
  totalAccruedInterest?: number;
  secondaryTotal: number;
  secondaryLabel: string;
  combinedTotal: number;
  glOpeningTotal: number;
  difference: number;
  hasGlComparison: boolean;
  isMatched: boolean;
  interestGlTotal?: number | null;
  interestDifference?: number | null;
  isInterestMatched?: boolean;
  isInterestInfoOnly?: boolean;
}

interface FinancialYearItem {
  financialYearID: number;
  yearCode: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
}

interface SummaryResponse {
  branchId: number;
  branchName: string;
  financialYearId: number;
  effectiveCutoffDate?: string;
  isAsOfMode?: boolean;
  financialYearLabel: string;
  financialYears: FinancialYearItem[];
  trialBalanceCheck: {
    totalDebit: number;
    totalCredit: number;
    difference: number;
    isBalanced: boolean;
    totalLedgers: number;
    shortfallSummary?: string | null;
    missingBalanceSheetHints?: string[];
    netBalanceSheetAssets?: number;
    netBalanceSheetLiabilities?: number;
    contraLedgerCount?: number;
    contraTotalAmount?: number;
    contraLedgers?: Array<{
      ledgerId: number;
      ledgerName: string;
      groupName: string;
      rootNature: string;
      amount: number;
      balanceType: string;
    }>;
    excludedIncomeExpenseCount?: number;
    excludedIncomeExpenseNetDifference?: number;
    excludedIncomeExpenseLedgers?: Array<{
      ledgerId: number;
      ledgerName: string;
      groupName: string;
      rootNature: string;
      amount: number;
      balanceType: string;
    }>;
  };
  modules: SummaryModuleRow[];
}

interface ModuleReportResponse {
  moduleKey: string;
  titleMr: string;
  titleEn: string;
  branchName: string;
  effectiveCutoffDate?: string;
  isAsOfMode?: boolean;
  isHistoricalBaselineOnly?: boolean;
  requestedCutoffDate?: string;
  financialYearCode?: string;
  filterLabel: string;
  filterOptions: Array<{ id: number; name: string; count: number }>;
  agentOptions?: Array<{ id: number; name: string; count: number }>;
  totals: Record<string, any>;
  rows: any[];
}

const MODULE_META: Array<{ key: ModuleKey; dropdownLabel: string; shortMr: string; hasStatus?: boolean }> = [
  { key: 'summary', dropdownLabel: '१. एकत्रित आरंभिक शिल्लक ताळमेळ (Consolidated Summary)', shortMr: 'एकत्रित ताळमेळ' },
  { key: 'balance-sheet', dropdownLabel: '२. आरंभिक शिल्लक ताळेबंद पत्रक (Opening Balance Sheet)', shortMr: 'ताळेबंद (OB)' },
  { key: 'saving', dropdownLabel: '३. बचत खाते आरंभिक शिल्लक (Saving OB)', shortMr: 'बचत', hasStatus: true },
  { key: 'fd', dropdownLabel: '४. मुदत ठेव आरंभिक शिल्लक (FD OB)', shortMr: 'मुदत ठेव (FD)', hasStatus: true },
  { key: 'rd', dropdownLabel: '५. आवर्ती ठेव आरंभिक शिल्लक (RD OB)', shortMr: 'आवर्ती (RD)', hasStatus: true },
  { key: 'pigmy', dropdownLabel: '६. पिग्मी ठेव आरंभिक शिल्लक (Pigmy OB)', shortMr: 'पिग्मी', hasStatus: true },
  { key: 'loan', dropdownLabel: '७. कर्ज खाते आरंभिक शिल्लक (Loan OB)', shortMr: 'कर्ज', hasStatus: true },
  { key: 'share', dropdownLabel: '८. शेअर (भाग भांडवल) आरंभिक शिल्लक (Share OB)', shortMr: 'शेअर्स', hasStatus: true },
  { key: 'investment', dropdownLabel: '९. गुंतवणूक आरंभिक शिल्लक (Investment OB)', shortMr: 'गुंतवणूक', hasStatus: true },
  { key: 'deadstock', dropdownLabel: '१०. डेडस्टॉक / मालमत्ता आरंभिक शिल्लक (Deadstock OB)', shortMr: 'डेडस्टॉक', hasStatus: true },
  { key: 'cash', dropdownLabel: '११. रोख आरंभिक शिल्लक (Cash OB)', shortMr: 'रोख' },
  { key: 'bank', dropdownLabel: '१२. बँक आरंभिक शिल्लक (Bank OB)', shortMr: 'बँक' },
  { key: 'branch-ledger', dropdownLabel: '१३. शाखानिहाय व इतर लेजर शिल्लक (Branch & Ledger OB)', shortMr: 'शाखानिहाय लेजर', hasStatus: true },
  { key: 'customer', dropdownLabel: '१४. खातेदारनिहाय आरंभिक शिल्लक (Customer OB)', shortMr: 'खातेदार OB', hasStatus: true }
];

const fmtCurrency = (n: number | null | undefined) =>
  Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtDateCell = (val?: string | null) => {
  if (!val) return '-';
  return formatDisplayDate(val);
};

const getDayBeforeIso = (isoDate?: string | null): string => {
  if (!isoDate) return '';
  const clean = isoDate.split('T')[0];
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return '';
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] - 1));
  return dt.toISOString().split('T')[0];
};

interface OpeningBalanceReportsMasterProps {
  onClose?: () => void;
}

const VALID_MODULES = new Set<string>(MODULE_META.map((m) => m.key));
const VALID_PAPERS = new Set<string>(['a4-landscape', 'legal-landscape', 'a4-portrait', 'legal-portrait']);

const OpeningBalanceReportsMaster: React.FC<OpeningBalanceReportsMasterProps> = ({ onClose }) => {
  const { user, globalBranchId } = useAuth();
  const isStandalone = isStandaloneReportMode();
  const isHOUser = isHeadOfficeUser(user);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId = typeof effectiveBranch === 'number' && effectiveBranch > 0
    ? effectiveBranch
    : (isHOUser ? 0 : (user?.branchID || 1));

  // Read initial query parameters when opened in a dedicated standalone report tab
  const urlInit = useMemo(() => {
    try {
      const p = new URLSearchParams(window.location.search);
      const rawMod = (p.get('module') || '').trim();
      const rawBranch = parseInt(p.get('branchId') || '', 10);
      const rawFy = parseInt(p.get('fyId') || '', 10);
      const rawPaper = (p.get('paper') || '').trim();
      const rawSig = (p.get('sig') || '').trim();
      return {
        module: (VALID_MODULES.has(rawMod) ? rawMod : '') as SelectedReportKey,
        branchId: !Number.isNaN(rawBranch) && rawBranch >= 0 ? rawBranch : null,
        fyId: !Number.isNaN(rawFy) && rawFy > 0 ? rawFy : null,
        asOfDate: (p.get('asOfDate') || '').trim(),
        paper: (VALID_PAPERS.has(rawPaper) ? rawPaper : 'a4-landscape') as CbsPaperPreset,
        sig: (rawSig === '4-tier' ? '4-tier' : '3-tier') as CbsSignatureTier,
        status: (p.get('status') || 'ALL').trim() || 'ALL'
      };
    } catch {
      return {
        module: '' as SelectedReportKey,
        branchId: null,
        fyId: null,
        asOfDate: '',
        paper: 'a4-landscape' as CbsPaperPreset,
        sig: '3-tier' as CbsSignatureTier,
        status: 'ALL'
      };
    }
  }, []);

  // Default to empty ('') inside workspace — opens immediately when launched in a standalone tab with ?module=...
  const [activeModule, setActiveModule] = useState<SelectedReportKey>(() => (isStandalone ? urlInit.module : ''));
  const [branchId, setBranchId] = useState<number>(() => (isStandalone && urlInit.branchId !== null && (isHOUser || urlInit.branchId === initialBranchId) ? urlInit.branchId : initialBranchId));
  const [financialYearId, setFinancialYearId] = useState<number>(() => (isStandalone && urlInit.fyId ? urlInit.fyId : 0));
  const [asOfDate, setAsOfDate] = useState<string>(() => (isStandalone ? urlInit.asOfDate : ''));
  const [metaCutoffDate, setMetaCutoffDate] = useState<string>('');
  const [financialYears, setFinancialYears] = useState<FinancialYearItem[]>([]);
  const [metaLoaded, setMetaLoaded] = useState<boolean>(false);
  const [selectedFilterId, setSelectedFilterId] = useState<number>(0);
  const [selectedAgentId, setSelectedAgentId] = useState<number>(0);
  const [statusFilter, setStatusFilter] = useState<string>(() => (isStandalone ? urlInit.status : 'ALL'));
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [paperSize] = useState<CbsPaperSize>('a4-landscape');
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>(() => (isStandalone ? urlInit.paper : 'a4-landscape'));
  const [viewMode, setViewMode] = useState<'pdf' | 'interactive'>('pdf');
  const [signatureTier, setSignatureTier] = useState<CbsSignatureTier>(() => (isStandalone ? urlInit.sig : '3-tier'));

  const [bsData, setBsData] = useState<any>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const pdfUrlRef = useRef<string | null>(null);
  const bsCacheRef = useRef<Record<string, any>>({});

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  const [branches, setBranches] = useState<any[]>(() => {
    const cached = getCachedMasterData<any[]>('/api/Branches');
    return Array.isArray(cached) ? cached : [];
  });
  const [sansthaDetail, setSansthaDetail] = useState<any>(() => {
    const cached = getCachedMasterData<any>('/api/SansthaDetails');
    if (Array.isArray(cached) && cached.length > 0) return cached[0];
    return cached || null;
  });
  const [summaryData, setSummaryData] = useState<SummaryResponse | null>(null);
  const [moduleData, setModuleData] = useState<ModuleReportResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [exportingAll, setExportingAll] = useState<boolean>(false);
  const [bsRefreshToken, setBsRefreshToken] = useState<number>(0);

  // Per-session in-memory response caches & sequence guard against out-of-order responses
  const summaryCacheRef = useRef<Record<string, SummaryResponse>>({});
  const moduleCacheRef = useRef<Record<string, ModuleReportResponse>>({});
  const requestSeqRef = useRef<number>(0);

  // Lightweight initial load ONLY (meta + branches + sanstha — zero heavy report queries)
  useEffect(() => {
    let cancelled = false;
    const bgCfg = { headers: { 'X-Cbs-Background': '1' } };
    Promise.all([
      axios.get<MetaResponse>('/api/OpeningBalanceReports/meta', {
        params: { branchId: initialBranchId > 0 ? initialBranchId : undefined },
        ...bgCfg
      }).catch(() => ({ data: null as MetaResponse | null })),
      axios.get('/api/Branches', bgCfg).catch(() => ({ data: [] })),
      axios.get('/api/SansthaDetails', bgCfg).catch(() => ({ data: null }))
    ]).then(([metaRes, brRes, sanRes]) => {
      if (cancelled) return;
      if (metaRes.data) {
        setFinancialYears(Array.isArray(metaRes.data.financialYears) ? metaRes.data.financialYears : []);
        if (metaRes.data.financialYearId > 0 && !(isStandalone && urlInit.fyId)) {
          setFinancialYearId(metaRes.data.financialYearId);
        }
        if (metaRes.data.effectiveCutoffDate) {
          setMetaCutoffDate(metaRes.data.effectiveCutoffDate);
        }
      }
      setBranches(Array.isArray(brRes.data) ? brRes.data : []);
      if (Array.isArray(sanRes.data) && sanRes.data.length > 0) setSansthaDetail(sanRes.data[0]);
      else if (sanRes.data) setSansthaDetail(sanRes.data);
      setMetaLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [initialBranchId]);

  const fetchSummary = useCallback(async (forceRefresh = false): Promise<SummaryResponse | null> => {
    const cacheKey = `${branchId}|${financialYearId}|${asOfDate}`;
    if (!forceRefresh && summaryCacheRef.current[cacheKey]) {
      const cached = summaryCacheRef.current[cacheKey];
      setSummaryData(cached);
      return cached;
    }

    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      const res = await axios.get<SummaryResponse>('/api/OpeningBalanceReports/summary', {
        params: {
          branchId: branchId > 0 ? branchId : undefined,
          financialYearId: financialYearId > 0 ? financialYearId : undefined,
          asOfDate: asOfDate || undefined
        }
      });
      summaryCacheRef.current[cacheKey] = res.data;
      if (seq === requestSeqRef.current) {
        setSummaryData(res.data);
        if (res.data?.financialYears?.length && financialYears.length === 0) {
          setFinancialYears(res.data.financialYears);
        }
      }
      return res.data;
    } catch (err: any) {
      if (seq === requestSeqRef.current) {
        toast.error(err?.response?.data?.message || 'आरंभिक शिल्लक सारांश लोड करताना त्रुटी आली.');
      }
      return null;
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }, [branchId, financialYearId, asOfDate, financialYears.length]);

  const fetchModuleReport = useCallback(async (
    modKey: DataModuleKey,
    forceRefresh = false
  ): Promise<ModuleReportResponse | null> => {
    const effAgentId = modKey === 'pigmy' ? selectedAgentId : 0;
    const cacheKey = `${modKey}|${branchId}|${financialYearId}|${asOfDate}|${selectedFilterId}|${effAgentId}|${statusFilter}`;
    if (!forceRefresh && moduleCacheRef.current[cacheKey]) {
      setModuleData(moduleCacheRef.current[cacheKey]);
      return moduleCacheRef.current[cacheKey];
    }

    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      const res = await axios.get<ModuleReportResponse>(`/api/OpeningBalanceReports/module/${modKey}`, {
        params: {
          branchId: branchId > 0 ? branchId : undefined,
          financialYearId: financialYearId > 0 ? financialYearId : undefined,
          asOfDate: asOfDate || undefined,
          schemeId: selectedFilterId !== 0 ? selectedFilterId : undefined,
          agentId: effAgentId !== 0 ? effAgentId : undefined,
          status: statusFilter !== 'ALL' ? statusFilter : undefined
        }
      });
      moduleCacheRef.current[cacheKey] = res.data;
      if (seq === requestSeqRef.current) {
        setModuleData(res.data);
      }
      return res.data;
    } catch (err: any) {
      if (seq === requestSeqRef.current) {
        toast.error(err?.response?.data?.message || 'मॉड्यूल अहवाल लोड करताना त्रुटी आली.');
        setModuleData(null);
      }
      return null;
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }, [branchId, financialYearId, asOfDate, selectedFilterId, selectedAgentId, statusFilter]);

  const fetchBalanceSheetOpening = useCallback(async (forceRefresh = false): Promise<any | null> => {
    const cacheKey = `${branchId}|${financialYearId}|${asOfDate}`;
    if (!forceRefresh && bsCacheRef.current[cacheKey]) {
      const cached = bsCacheRef.current[cacheKey];
      setBsData(cached);
      return cached;
    }

    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      const params: Record<string, any> = { openingOnly: true };
      if (branchId > 0) params.branchId = branchId;
      if (financialYearId > 0) params.financialYearId = financialYearId;
      if (asOfDate) params.toDate = asOfDate;

      const res = await axios.get('/api/Reports/BalanceSheet', { params });
      bsCacheRef.current[cacheKey] = res.data;
      if (seq === requestSeqRef.current) {
        setBsData(res.data);
      }
      return res.data;
    } catch (err: any) {
      if (seq === requestSeqRef.current) {
        toast.error(err?.response?.data?.message || 'आरंभिक ताळेबंद पत्रक लोड करताना त्रुटी आली.');
        setBsData(null);
      }
      return null;
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }, [branchId, financialYearId, asOfDate]);

  // Trigger report load ONLY when user has selected a report AND lightweight meta has resolved
  useEffect(() => {
    if (!metaLoaded) return;
    if (!activeModule) {
      setModuleData(null);
      setBsData(null);
      setLoading(false);
      return;
    }
    if (activeModule === 'summary') {
      setModuleData(null);
      setBsData(null);
      fetchSummary(false);
      return;
    }
    if (activeModule === 'balance-sheet') {
      setModuleData(null);
      fetchBalanceSheetOpening(bsRefreshToken > 0);
      return;
    }
    setBsData(null);
    fetchModuleReport(activeModule, false);
  }, [metaLoaded, activeModule, branchId, financialYearId, asOfDate, selectedFilterId, selectedAgentId, statusFilter, bsRefreshToken, fetchSummary, fetchModuleReport, fetchBalanceSheetOpening]);

  const handleModuleSwitch = (next: SelectedReportKey, initialStatus = 'ALL') => {
    setActiveModule(next);
    setSelectedFilterId(0);
    setSelectedAgentId(0);
    setStatusFilter(initialStatus);
    setSearchTerm('');
    setPdfError(null);
    if (!next || next === 'balance-sheet') {
      setModuleData(null);
    }
    if (next !== 'balance-sheet') {
      setBsData(null);
    }
  };

  const handleRefreshCurrent = () => {
    if (!activeModule) return;
    if (activeModule === 'balance-sheet') {
      const cacheKey = `${branchId}|${financialYearId}|${asOfDate}`;
      delete bsCacheRef.current[cacheKey];
      setBsRefreshToken((prev) => prev + 1);
      fetchBalanceSheetOpening(true);
      return;
    }
    if (activeModule === 'summary') {
      const cacheKey = `${branchId}|${financialYearId}|${asOfDate}`;
      delete summaryCacheRef.current[cacheKey];
      fetchSummary(true);
    } else {
      const effAgentId = activeModule === 'pigmy' ? selectedAgentId : 0;
      const cacheKey = `${activeModule}|${branchId}|${financialYearId}|${asOfDate}|${selectedFilterId}|${effAgentId}|${statusFilter}`;
      delete moduleCacheRef.current[cacheKey];
      fetchModuleReport(activeModule, true);
    }
  };

  const filteredRows = useMemo(() => {
    if (!moduleData?.rows) return [];
    const term = searchTerm.trim().toLowerCase();
    if (!term) return moduleData.rows;
    return moduleData.rows.filter((r) =>
      Object.values(r).some((v) => v !== null && v !== undefined && String(v).toLowerCase().includes(term))
    );
  }, [moduleData, searchTerm]);

  const activeMeta = activeModule ? MODULE_META.find((m) => m.key === activeModule) : undefined;
  const activeBranchName = branchId > 0
    ? (branches.find((b) => Number(b.branchID) === branchId)?.branchName || summaryData?.branchName || 'शाखा')
    : 'सर्व शाखा (All Branches)';

  const buildModuleExcelRows = (modKey: string, rows: any[], totals?: Record<string, any>): any[] => {
    switch (modKey) {
      case 'saving':
        return rows.map((r, i) => ({
          'अ.क्र.': i + 1,
          'नवीन खाते क्र.': r.accountNo,
          'जुना खाते क्र.': r.legacyAccountNo || '-',
          'CIF क्र.': r.cifNo || '-',
          'खातेदाराचे नाव': r.customerName,
          'शाखा': r.branchName,
          'योजना / लेजर': r.schemeName,
          'उघडल्याची तारीख': fmtDateCell(r.openingDate),
          'व्याज दर (%)': r.interestRate,
          'सुरुवातीची शिल्लक (₹)': Number(r.openingBalance || 0),
          'सध्याची शिल्लक (₹)': Number(r.currentBalance || 0),
          'स्थिती': r.status
        }));
      case 'fd':
        return rows.map((r, i) => ({
          'अ.क्र.': i + 1,
          'जुनी पावती क्र.': r.legacyAccountNo || '-',
          'नवीन पावती क्र.': r.accountNo,
          'CIF क्र.': r.cifNo || '-',
          'खातेदाराचे नाव': r.customerName,
          'योजना': r.schemeCode ? `${r.schemeCode} - ${r.schemeName}` : r.schemeName,
          'व्याज पद्धत': r.isCompound ? 'चक्रवाढ (On Interest)' : (r.postingMethod || 'साधे (On Principal)'),
          'ठेव तारीख': fmtDateCell(r.openingDate),
          'शेवटची व्याज तारीख': fmtDateCell(r.lastInterestDate),
          'व्याज %': r.interestRate,
          'ठेव मुद्दल (₹)': Number(r.depositAmount || 0),
          'मुद्दलात जमा व्याज (₹)': Number(r.capitalizedInterest ?? 0),
          'ठेव एकूण / FD GL (₹)': Number(r.capitalizedTotal || 0),
          'देणे व्याज तरतूद (₹)': Number(r.provisionInterest ?? 0),
          'एकूण साचलेले व्याज (₹)': Number(r.legacyAccruedInt || 0),
          'सध्याची शिल्लक (₹)': Number(r.currentBalance ?? 0),
          'मुदतपूर्ती तारीख': fmtDateCell(r.maturityDate),
          'मुदतपूर्ती रक्कम (₹)': Number(r.maturityAmount || 0),
          'स्थिती (दिनांक अखेर)': r.status,
          'सध्याची स्थिती': r.currentStatus || r.status,
          'बंद / नूतनीकरण तारीख': r.exitDate ? fmtDateCell(r.exitDate) : '-'
        }));
      case 'rd': {
        const mappedRdRows: Record<string, any>[] = rows.map((r, i) => ({
          'अ.क्र.': i + 1,
          'जुना खाते क्र.': r.legacyAccountNo || '-',
          'खाते क्र.': r.accountNo,
          'CIF क्र.': r.cifNo || '-',
          'खातेदाराचे नाव': r.customerName,
          'योजना': r.schemeCode ? `${r.schemeCode} - ${r.schemeName}` : r.schemeName,
          'सुरुवात तारीख': fmtDateCell(r.openingDate),
          'आरंभिक दिनांक': fmtDateCell(r.asOfDate),
          'मासिक हप्ता (₹)': Number(r.installmentAmount || 0),
          'आरंभिक हप्ते': r.paidInstallments || 0,
          'व्याज %': r.interestRate,
          'आरंभिक जमा मुद्दल (₹)': Number(r.depositAmount || 0),
          'सध्याची शिल्लक (₹)': Number(r.currentBalance ?? 0),
          'साचलेले व्याज (₹)': Number(r.legacyAccruedInt || 0),
          'मुदत तारीख': fmtDateCell(r.maturityDate),
          'मुदतपूर्ती रक्कम (₹)': Number(r.maturityAmount || 0),
          'स्थिती (दिनांक अखेर)': r.status,
          'सध्याची स्थिती': r.currentStatus || r.status,
          'बंद / नूतनीकरण तारीख': r.exitDate ? fmtDateCell(r.exitDate) : '-'
        }));

        const sumRdInst = Number(rows.reduce((s, r) => s + Number(r.installmentAmount || 0), 0).toFixed(2));
        const sumRdDep = Number(rows.reduce((s, r) => s + Number(r.depositAmount || 0), 0).toFixed(2));
        const sumRdCur = Number(rows.reduce((s, r) => s + Number(r.currentBalance ?? 0), 0).toFixed(2));
        const sumRdInt = Number(rows.reduce((s, r) => s + Number(r.legacyAccruedInt || 0), 0).toFixed(2));
        const sumRdMat = Number(rows.reduce((s, r) => s + Number(r.maturityAmount || 0), 0).toFixed(2));

        mappedRdRows.push({
          'अ.क्र.': '',
          'जुना खाते क्र.': '',
          'खाते क्र.': '',
          'CIF क्र.': '',
          'खातेदाराचे नाव': `एकूण RD आरंभिक शिल्लक (${rows.length} खाती)`,
          'योजना': '',
          'सुरुवात तारीख': '',
          'आरंभिक दिनांक': '',
          'मासिक हप्ता (₹)': sumRdInst,
          'आरंभिक हप्ते': '',
          'व्याज %': '',
          'आरंभिक जमा मुद्दल (₹)': sumRdDep,
          'सध्याची शिल्लक (₹)': sumRdCur,
          'साचलेले व्याज (₹)': sumRdInt,
          'मुदत तारीख': '',
          'मुदतपूर्ती रक्कम (₹)': sumRdMat,
          'स्थिती (दिनांक अखेर)': '',
          'सध्याची स्थिती': '',
          'बंद / नूतनीकरण तारीख': ''
        });

        if (totals && totals.rdLiabilityGl !== undefined) {
          const effLiabGl =
            totals.schemeRdGl !== undefined && totals.schemeRdGl !== null
              ? Number(totals.schemeRdGl)
              : Number(totals.rdLiabilityGl || 0);
          const effLiabDiff =
            totals.schemeRdDiff !== undefined && totals.schemeRdDiff !== null
              ? Number(totals.schemeRdDiff)
              : Number(totals.rdLiabilityDiff ?? sumRdDep - effLiabGl);
          const hasPayGl = totals.rdPayableGl !== undefined && totals.rdPayableGl !== null;
          const effPayGl =
            totals.schemeRdPayableGl !== undefined && totals.schemeRdPayableGl !== null
              ? Number(totals.schemeRdPayableGl)
              : hasPayGl
              ? Number(totals.rdPayableGl || 0)
              : 0;
          const effPayDiff = totals.isRdPayableShared
            ? null
            : totals.schemeRdPayableDiff !== undefined && totals.schemeRdPayableDiff !== null
            ? Number(totals.schemeRdPayableDiff)
            : totals.rdPayableDiff !== undefined && totals.rdPayableDiff !== null
            ? Number(totals.rdPayableDiff)
            : null;

          mappedRdRows.push({
            'अ.क्र.': '',
            'जुना खाते क्र.': '',
            'खाते क्र.': '',
            'CIF क्र.': '',
            'खातेदाराचे नाव':
              totals.schemeRdGl !== undefined && totals.schemeRdGl !== null
                ? 'योजना RD जी.एल. लेजर ओपनिंग (GL)'
                : 'एकूण RD दायित्व जी.एल. ओपनिंग (GL)',
            'योजना':
              effPayDiff !== null
                ? `देणे व्याज तफावत: ₹${fmtCurrency(effPayDiff)}`
                : totals.isRdPayableShared
                ? 'सामायिक देणे व्याज लेजर'
                : '',
            'सुरुवात तारीख': '',
            'आरंभिक दिनांक': '',
            'मासिक हप्ता (₹)': '',
            'आरंभिक हप्ते': '',
            'व्याज %': '',
            'आरंभिक जमा मुद्दल (₹)': effLiabGl,
            'सध्याची शिल्लक (₹)': '',
            'साचलेले व्याज (₹)': hasPayGl ? effPayGl : '-',
            'मुदत तारीख': '',
            'मुदतपूर्ती रक्कम (₹)': '',
            'स्थिती (दिनांक अखेर)': Math.abs(effLiabDiff) <= 0.5 ? 'जुळले (₹0.00)' : `तफावत: ₹${fmtCurrency(effLiabDiff)}`,
            'सध्याची स्थिती': '',
            'बंद / नूतनीकरण तारीख': ''
          });
        }

        return mappedRdRows;
      }
      case 'pigmy': {
        const mappedPigmyRows: Record<string, any>[] = rows.map((r, i) => ({
          'अ.क्र.': i + 1,
          'जुना खाते क्र.': r.legacyAccountNo || '-',
          'खाते क्र.': r.accountNo,
          'CIF क्र.': r.cifNo || '-',
          'खातेदाराचे नाव': r.customerName,
          'एजंट नाव': r.agentName,
          'योजना': r.schemeCode ? `${r.schemeCode} - ${r.schemeName}` : r.schemeName,
          'व्याज पोस्टिंग पद्धत': r.interestPostingMethod === 'ProvisionToPayable' ? 'देणे व्याज तरतूद' : 'मुद्दलात जमा',
          'उघडल्याची तारीख': fmtDateCell(r.openingDate),
          'मुदतपूर्ती तारीख': fmtDateCell(r.maturityDate),
          'अखेर तारीख': fmtDateCell(r.asOfDate),
          'दैनिक हप्ता (₹)': Number(r.dailyDepositAmount || 0),
          'स्थलांतरित शिल्लक (₹)': Number(r.openingBalance || 0),
          'मुद्दलात व्याज (₹)': Number(r.capitalizedInterest || 0),
          'देणे व्याज तरतूद (₹)': Number(r.openingPayableInterest || 0),
          'सध्याची शिल्लक (₹)': Number(r.currentBalance ?? 0),
          'स्थिती (दिनांक अखेर)': r.status,
          'सध्याची स्थिती': r.currentStatus || r.status,
          'बंद तारीख': r.exitDate ? fmtDateCell(r.exitDate) : '-',
          'GL पोस्टिंग': r.isPostedToLedger ? 'होय' : 'नाही'
        }));

        const sumPigmyDaily = Number(rows.reduce((s, r) => s + Number(r.dailyDepositAmount || 0), 0).toFixed(2));
        const sumPigmyOb = Number(rows.reduce((s, r) => s + Number(r.openingBalance || 0), 0).toFixed(2));
        const sumPigmyCapInt = Number(rows.reduce((s, r) => s + Number(r.capitalizedInterest || 0), 0).toFixed(2));
        const sumPigmyPayInt = Number(rows.reduce((s, r) => s + Number(r.openingPayableInterest || 0), 0).toFixed(2));
        const sumPigmyCur = Number(rows.reduce((s, r) => s + Number(r.currentBalance ?? 0), 0).toFixed(2));

        mappedPigmyRows.push({
          'अ.क्र.': '',
          'जुना खाते क्र.': '',
          'खाते क्र.': '',
          'CIF क्र.': '',
          'खातेदाराचे नाव': `एकूण पिग्मी आरंभिक शिल्लक (${rows.length} खाती)`,
          'एजंट नाव': '',
          'योजना': '',
          'व्याज पोस्टिंग पद्धत': '',
          'उघडल्याची तारीख': '',
          'मुदतपूर्ती तारीख': '',
          'अखेर तारीख': '',
          'दैनिक हप्ता (₹)': sumPigmyDaily,
          'स्थलांतरित शिल्लक (₹)': sumPigmyOb,
          'मुद्दलात व्याज (₹)': sumPigmyCapInt,
          'देणे व्याज तरतूद (₹)': sumPigmyPayInt,
          'सध्याची शिल्लक (₹)': sumPigmyCur,
          'स्थिती (दिनांक अखेर)': '',
          'सध्याची स्थिती': '',
          'बंद तारीख': '',
          'GL पोस्टिंग': ''
        });

        if (totals && totals.pigmyLiabilityGl !== undefined) {
          const isSchemeMode = totals.schemePigmyGl !== undefined && totals.schemePigmyGl !== null;
          const effLiabGl = isSchemeMode ? Number(totals.schemePigmyGl) : Number(totals.pigmyLiabilityGl || 0);
          const effLiabDiff =
            totals.schemePigmyDiff !== undefined && totals.schemePigmyDiff !== null
              ? Number(totals.schemePigmyDiff)
              : Number(totals.pigmyLiabilityDiff ?? sumPigmyOb - effLiabGl);
          const isSchemePayMode = totals.schemePigmyPayableGl !== undefined && totals.schemePigmyPayableGl !== null;
          const hasPayGl = isSchemePayMode || (totals.pigmyPayableGl !== undefined && totals.pigmyPayableGl !== null);
          const effPayGl = isSchemePayMode ? Number(totals.schemePigmyPayableGl) : Number(totals.pigmyPayableGl || 0);
          const effPayDiff = isSchemePayMode
            ? Number(totals.schemePigmyPayableDiff ?? sumPigmyPayInt - effPayGl)
            : Number(totals.pigmyPayableDiff ?? sumPigmyPayInt - effPayGl);

          mappedPigmyRows.push({
            'अ.क्र.': '',
            'जुना खाते क्र.': '',
            'खाते क्र.': '',
            'CIF क्र.': '',
            'खातेदाराचे नाव': isSchemeMode
              ? 'योजना पिग्मी जी.एल. लेजर ओपनिंग (GL)'
              : 'एकूण पिग्मी दायित्व जी.एल. ओपनिंग (GL)',
            'एजंट नाव': '',
            'योजना': '',
            'व्याज पोस्टिंग पद्धत': '',
            'उघडल्याची तारीख': '',
            'मुदतपूर्ती तारीख': '',
            'अखेर तारीख': '',
            'दैनिक हप्ता (₹)': '',
            'स्थलांतरित शिल्लक (₹)': effLiabGl,
            'मुद्दलात व्याज (₹)': '',
            'देणे व्याज तरतूद (₹)': hasPayGl ? effPayGl : '',
            'सध्याची शिल्लक (₹)': '',
            'स्थिती (दिनांक अखेर)': Math.abs(effLiabDiff) <= 0.5 ? 'जुळले (₹0.00)' : `तफावत: ₹${fmtCurrency(effLiabDiff)}`,
            'सध्याची स्थिती': hasPayGl
              ? Math.abs(effPayDiff) <= 0.5
                ? 'व्याज GL जुळले'
                : `व्याज तफावत: ₹${fmtCurrency(effPayDiff)}`
              : '',
            'बंद तारीख': '',
            'GL पोस्टिंग': ''
          });
        }

        return mappedPigmyRows;
      }
      case 'loan': {
        const mappedLoanRows: Record<string, any>[] = rows.map((r, i) => {
          const prin = Number(r.principalBalance || 0);
          const intr = Number(r.interestBalance || 0);
          const ov = Number(r.overdueBalance || 0);
          const totInt = Number((intr + ov).toFixed(2));
          return {
            'अ.क्र.': i + 1,
            'जुना खाते क्र.': r.legacyAccountNo || '-',
            'कर्ज खाते क्र.': r.accountNo,
            'CIF क्र.': r.cifNo || '-',
            'कर्जदाराचे नाव': r.customerName,
            'कर्ज योजना': r.loanCode ? `${r.loanCode} - ${r.schemeName}` : r.schemeName,
            'कर्ज प्रकार': r.loanType || '-',
            'वाटप तारीख': fmtDateCell(r.disbursementDate || r.openingDate),
            'आरंभिक तारीख': fmtDateCell(r.openingDate),
            'मुदत तारीख': fmtDateCell(r.maturityDate),
            'व्याज %': r.interestRate,
            'शुद्ध मुद्दल (₹)': Number(r.purePrincipalBalance ?? prin),
            'समाविष्ट व्याज (₹)': Number(r.capitalizedInterest || 0),
            'आरंभिक मुद्दल बाकी (₹)': prin,
            'सध्याची मुद्दल बाकी (₹)': Number(r.currentPrincipalBalance ?? prin),
            'आरंभिक व्याज बाकी (₹)': intr,
            'आरंभिक दंड/थकीत व्याज (₹)': ov,
            'एकूण व्याज + दंड बाकी (₹)': totInt,
            'एकूण आरंभिक बाकी (₹)': Number((prin + totInt).toFixed(2)),
            'व्याज तरतूद / OIR (₹)': Number(r.interestProvision || 0),
            'NPA वर्गवारी': r.npaClassification || 'Standard',
            'स्थिती (दिनांक अखेर)': r.status,
            'सध्याची स्थिती': r.currentStatus || r.status,
            'बंद तारीख': r.exitDate ? fmtDateCell(r.exitDate) : '-'
          };
        });

        const sumPure = Number(rows.reduce((s, r) => s + Number(r.purePrincipalBalance ?? r.principalBalance ?? 0), 0).toFixed(2));
        const sumCap = Number(rows.reduce((s, r) => s + Number(r.capitalizedInterest || 0), 0).toFixed(2));
        const sumLoanPrin = Number(rows.reduce((s, r) => s + Number(r.principalBalance || 0), 0).toFixed(2));
        const sumCurPrin = Number(rows.reduce((s, r) => s + Number(r.currentPrincipalBalance ?? r.principalBalance ?? 0), 0).toFixed(2));
        const sumInt = Number(rows.reduce((s, r) => s + Number(r.interestBalance || 0), 0).toFixed(2));
        const sumOv = Number(rows.reduce((s, r) => s + Number(r.overdueBalance || 0), 0).toFixed(2));
        const sumTotInt = Number((sumInt + sumOv).toFixed(2));
        const sumTotOut = Number((sumLoanPrin + sumTotInt).toFixed(2));
        const sumProv = Number(rows.reduce((s, r) => s + Number(r.interestProvision || 0), 0).toFixed(2));

        mappedLoanRows.push({
          'अ.क्र.': '',
          'जुना खाते क्र.': '',
          'कर्ज खाते क्र.': '',
          'CIF क्र.': '',
          'कर्जदाराचे नाव': `एकूण कर्ज आरंभिक शिल्लक (${rows.length} खाती)`,
          'कर्ज योजना': '',
          'कर्ज प्रकार': '',
          'वाटप तारीख': '',
          'आरंभिक तारीख': '',
          'मुदत तारीख': '',
          'व्याज %': '',
          'शुद्ध मुद्दल (₹)': sumPure,
          'समाविष्ट व्याज (₹)': sumCap,
          'आरंभिक मुद्दल बाकी (₹)': sumLoanPrin,
          'सध्याची मुद्दल बाकी (₹)': sumCurPrin,
          'आरंभिक व्याज बाकी (₹)': sumInt,
          'आरंभिक दंड/थकीत व्याज (₹)': sumOv,
          'एकूण व्याज + दंड बाकी (₹)': sumTotInt,
          'एकूण आरंभिक बाकी (₹)': sumTotOut,
          'व्याज तरतूद / OIR (₹)': sumProv,
          'NPA वर्गवारी': '',
          'स्थिती (दिनांक अखेर)': '',
          'सध्याची स्थिती': '',
          'बंद तारीख': ''
        });

        if (totals && totals.loanPrincipalGl !== undefined) {
          const isSchemeMode = totals.schemeLoanGl !== undefined && totals.schemeLoanGl !== null;
          const effPrinGl = isSchemeMode ? Number(totals.schemeLoanGl) : Number(totals.loanPrincipalGl || 0);
          const effPrinDiff =
            totals.schemeLoanDiff !== undefined && totals.schemeLoanDiff !== null
              ? Number(totals.schemeLoanDiff)
              : Number(totals.loanPrincipalDiff ?? sumLoanPrin - effPrinGl);
          const hasIntGl = isSchemeMode
            ? totals.schemeLoanInterestGl !== undefined && totals.schemeLoanInterestGl !== null
            : totals.loanInterestGl !== undefined && totals.loanInterestGl !== null;
          const effIntGl = isSchemeMode ? Number(totals.schemeLoanInterestGl || 0) : Number(totals.loanInterestGl || 0);
          const effIntDiff = isSchemeMode
            ? totals.schemeLoanInterestDiff !== undefined && totals.schemeLoanInterestDiff !== null
              ? Number(totals.schemeLoanInterestDiff)
              : null
            : totals.loanInterestDiff !== undefined && totals.loanInterestDiff !== null
            ? Number(totals.loanInterestDiff)
            : null;
          const oirGlAmt = Number(totals.loanOirGl || 0);

          mappedLoanRows.push({
            'अ.क्र.': '',
            'जुना खाते क्र.': '',
            'कर्ज खाते क्र.': '',
            'CIF क्र.': '',
            'कर्जदाराचे नाव': isSchemeMode
              ? 'योजना कर्ज मुद्दल जी.एल. लेजर ओपनिंग (GL Dr)'
              : 'एकूण कर्ज मुद्दल व येणे व्याज जी.एल. ओपनिंग (GL Dr)',
            'कर्ज योजना':
              effIntDiff !== null
                ? Math.abs(effIntDiff) <= 0.5
                  ? 'येणे व्याज: जुळले (₹0.00)'
                  : `येणे व्याज तफावत: ₹${fmtCurrency(effIntDiff)}`
                : '',
            'कर्ज प्रकार': !isSchemeMode && oirGlAmt > 0 ? `थकव्याज तरतूद (OIR Cr): ₹${fmtCurrency(oirGlAmt)}` : '',
            'वाटप तारीख': '',
            'आरंभिक तारीख': '',
            'मुदत तारीख': '',
            'व्याज %': '',
            'शुद्ध मुद्दल (₹)': '',
            'समाविष्ट व्याज (₹)': '',
            'आरंभिक मुद्दल बाकी (₹)': effPrinGl,
            'सध्याची मुद्दल बाकी (₹)': '',
            'आरंभिक व्याज बाकी (₹)': '',
            'आरंभिक दंड/थकीत व्याज (₹)': '',
            'एकूण व्याज + दंड बाकी (₹)': hasIntGl ? effIntGl : '-',
            'एकूण आरंभिक बाकी (₹)': hasIntGl ? Number((effPrinGl + effIntGl).toFixed(2)) : effPrinGl,
            'व्याज तरतूद / OIR (₹)': !isSchemeMode && oirGlAmt > 0 ? oirGlAmt : '',
            'NPA वर्गवारी': '',
            'स्थिती (दिनांक अखेर)': Math.abs(effPrinDiff) <= 0.5 ? 'जुळले (₹0.00)' : `तफावत: ₹${fmtCurrency(effPrinDiff)}`,
            'सध्याची स्थिती': '',
            'बंद तारीख': ''
          });
        }

        return mappedLoanRows;
      }
      case 'share': {
        const mappedShareRows: Record<string, any>[] = rows.map((r, i) => ({
          'अ.क्र.': i + 1,
          'खाते क्र.': r.accountNo,
          'सभासद क्र.': r.memberCode || '-',
          'जुना सभासद क्र.': r.legacyMemberNo || '-',
          'CIF क्र.': r.cifNo || '-',
          'सभासद नाव': r.customerName,
          'सदस्यत्व प्रकार': r.membershipType || 'Regular',
          'प्रमाणपत्र क्र.': r.certificateNo || '-',
          'शेअर क्र.': r.shareRange || '-',
          'आरंभिक शेअर संख्या': Number(r.shareCount || 0),
          'दर्शनी मूल्य (₹)': Number(r.faceValue || 0),
          'आरंभिक भाग भांडवल (₹)': Number(r.shareAmount || 0),
          'सध्याचे भाग भांडवल (₹)': Number(r.currentShareAmount ?? r.shareAmount ?? 0),
          'आरंभिक देय लाभांश (₹)': Number(r.dividendPayable || 0),
          'दिनांक': fmtDateCell(r.openingDate),
          'स्थिती (दिनांक अखेर)': r.status || 'Active',
          'सध्याची स्थिती': r.currentStatus || r.status || 'Active',
          'बंद / परतावा तारीख': r.exitDate ? fmtDateCell(r.exitDate) : '-'
        }));

        const sumShrCnt = rows.reduce((s, r) => s + Number(r.shareCount || 0), 0);
        const sumShrAmt = Number(rows.reduce((s, r) => s + Number(r.shareAmount || 0), 0).toFixed(2));
        const sumShrCur = Number(rows.reduce((s, r) => s + Number(r.currentShareAmount ?? r.shareAmount ?? 0), 0).toFixed(2));
        const sumShrDiv = Number(rows.reduce((s, r) => s + Number(r.dividendPayable || 0), 0).toFixed(2));

        mappedShareRows.push({
          'अ.क्र.': '',
          'खाते क्र.': '',
          'सभासद क्र.': '',
          'जुना सभासद क्र.': '',
          'CIF क्र.': '',
          'सभासद नाव': `एकूण भाग भांडवल (${rows.length} सभासद)`,
          'सदस्यत्व प्रकार': '',
          'प्रमाणपत्र क्र.': '',
          'शेअर क्र.': '',
          'आरंभिक शेअर संख्या': sumShrCnt,
          'दर्शनी मूल्य (₹)': '',
          'आरंभिक भाग भांडवल (₹)': sumShrAmt,
          'सध्याचे भाग भांडवल (₹)': sumShrCur,
          'आरंभिक देय लाभांश (₹)': sumShrDiv,
          'दिनांक': '',
          'स्थिती (दिनांक अखेर)': '',
          'सध्याची स्थिती': '',
          'बंद / परतावा तारीख': ''
        });

        if (totals && totals.shareCapitalGl !== undefined) {
          const isSchemeMode = totals.schemeShareGl !== undefined && totals.schemeShareGl !== null;
          const effCapGl = isSchemeMode ? Number(totals.schemeShareGl) : Number(totals.shareCapitalGl || 0);
          const effCapDiff =
            totals.schemeShareDiff !== undefined && totals.schemeShareDiff !== null
              ? Number(totals.schemeShareDiff)
              : Number(totals.shareCapitalDiff ?? sumShrAmt - effCapGl);
          const hasDivGl = !isSchemeMode && totals.dividendPayableGl !== undefined && totals.dividendPayableGl !== null;
          const effDivGl = hasDivGl ? Number(totals.dividendPayableGl || 0) : 0;
          const effDivDiff =
            hasDivGl && totals.dividendPayableDiff !== undefined && totals.dividendPayableDiff !== null
              ? Number(totals.dividendPayableDiff)
              : null;
          const nomGl = Number(totals.nominalShareGl || 0);
          const regGl = Number(totals.regularShareGl || 0);

          mappedShareRows.push({
            'अ.क्र.': '',
            'खाते क्र.': '',
            'सभासद क्र.': '',
            'जुना सभासद क्र.': '',
            'CIF क्र.': '',
            'सभासद नाव': isSchemeMode
              ? 'निवडलेले सदस्यत्व भाग भांडवल जी.एल. ओपनिंग (GL Cr)'
              : 'एकूण भाग भांडवल व देय लाभांश जी.एल. ओपनिंग (GL Cr)',
            'सदस्यत्व प्रकार': !isSchemeMode && nomGl > 0 ? `नियमित: ₹${fmtCurrency(regGl)} | नाममात्र: ₹${fmtCurrency(nomGl)}` : '',
            'प्रमाणपत्र क्र.':
              effDivDiff !== null
                ? Math.abs(effDivDiff) <= 0.5
                  ? 'लाभांश: जुळले (₹0.00)'
                  : `लाभांश तफावत: ₹${fmtCurrency(effDivDiff)}`
                : '',
            'शेअर क्र.': '',
            'आरंभिक शेअर संख्या': '',
            'दर्शनी मूल्य (₹)': '',
            'आरंभिक भाग भांडवल (₹)': effCapGl,
            'सध्याचे भाग भांडवल (₹)': '',
            'आरंभिक देय लाभांश (₹)': hasDivGl ? effDivGl : '-',
            'दिनांक': '',
            'स्थिती (दिनांक अखेर)': Math.abs(effCapDiff) <= 0.5 ? 'जुळले (₹0.00)' : `तफावत: ₹${fmtCurrency(effCapDiff)}`,
            'सध्याची स्थिती': '',
            'बंद / परतावा तारीख': ''
          });
        }

        return mappedShareRows;
      }
      case 'investment':
        return rows.map((r, i) => ({
          'अ.क्र.': i + 1,
          'गुंतवणूक क्र.': r.investmentNo,
          'जुनी पावती क्र.': r.oldInvestmentNo || '-',
          'संस्था / बँक': r.institutionName,
          'योजना': r.schemeName,
          'गुंतवणूक तारीख': fmtDateCell(r.investmentDate),
          'व्याज %': r.interestRate,
          'आरंभिक मुद्दल (₹)': Number(r.principalAmount || 0),
          'पुस्तक मूल्य (₹)': Number(r.bookValue || 0),
          'साचलेले व्याज (₹)': Number(r.accruedInterest || 0),
          'मुदत तारीख': fmtDateCell(r.maturityDate),
          'मुदतपूर्ती रक्कम (₹)': Number(r.maturityAmount || 0),
          'स्थिती (दिनांक अखेर)': r.status,
          'सध्याची स्थिती': r.currentStatus || r.status
        }));
      case 'deadstock': {
        const mappedDsRows: Record<string, any>[] = rows.map((r, i) => ({
          'अ.क्र.': i + 1,
          'मालमत्ता कोड': r.assetCode,
          'मालमत्ता नाव': r.assetName,
          'वर्गवारी': r.categoryName,
          'नग': Number(r.quantity) > 0 ? Number(r.quantity) : 1,
          'शाखा': r.branchName,
          'खरेदी तारीख': fmtDateCell(r.purchaseDate),
          'मूळ किंमत (₹)': Number(r.originalCost || 0),
          'आरंभिक घसारा (₹)': Number(r.accumulatedDepreciation || 0),
          'आरंभिक निव्वळ मूल्य / WDV (₹)': Number(r.openingBookValue ?? r.currentBookValue ?? 0),
          'सध्याचे निव्वळ मूल्य (₹)': Number(r.liveBookValue ?? r.currentBookValue ?? 0),
          'ठिकाण': r.location || '-',
          'स्थिती (दिनांक अखेर)': r.status,
          'सध्याची स्थिती': r.currentStatus || r.status,
          'विल्हेवाट तारीख': r.exitDate ? fmtDateCell(r.exitDate) : '-'
        }));

        const sumDsQty = rows.reduce((s, r) => s + (Number(r.quantity) > 0 ? Number(r.quantity) : 1), 0);
        const sumDsOrig = Number(rows.reduce((s, r) => s + Number(r.originalCost || 0), 0).toFixed(2));
        const sumDsDep = Number(rows.reduce((s, r) => s + Number(r.accumulatedDepreciation || 0), 0).toFixed(2));
        const sumDsWdv = Number(rows.reduce((s, r) => s + Number(r.openingBookValue ?? r.currentBookValue ?? 0), 0).toFixed(2));
        const sumDsLive = Number(rows.reduce((s, r) => s + Number(r.liveBookValue ?? r.currentBookValue ?? 0), 0).toFixed(2));

        mappedDsRows.push({
          'अ.क्र.': '',
          'मालमत्ता कोड': '',
          'मालमत्ता नाव': `एकूण डेडस्टॉक आरंभिक शिल्लक (${rows.length} नोंदी / ${sumDsQty} नग)`,
          'वर्गवारी': '',
          'नग': sumDsQty,
          'शाखा': '',
          'खरेदी तारीख': '',
          'मूळ किंमत (₹)': sumDsOrig,
          'आरंभिक घसारा (₹)': sumDsDep,
          'आरंभिक निव्वळ मूल्य / WDV (₹)': sumDsWdv,
          'सध्याचे निव्वळ मूल्य (₹)': sumDsLive,
          'ठिकाण': '',
          'स्थिती (दिनांक अखेर)': '',
          'सध्याची स्थिती': '',
          'विल्हेवाट तारीख': ''
        });

        if (totals && totals.deadstockGl !== undefined) {
          const isSchemeMode = totals.schemeDeadstockGl !== undefined && totals.schemeDeadstockGl !== null;
          const effDsGl = isSchemeMode ? Number(totals.schemeDeadstockGl) : Number(totals.deadstockGl || 0);
          const effDsDiff =
            totals.schemeDeadstockDiff !== undefined && totals.schemeDeadstockDiff !== null
              ? Number(totals.schemeDeadstockDiff)
              : Number(totals.deadstockDiff ?? sumDsWdv - effDsGl);

          mappedDsRows.push({
            'अ.क्र.': '',
            'मालमत्ता कोड': '',
            'मालमत्ता नाव': isSchemeMode
              ? 'वर्गवारी डेडस्टॉक जी.एल. लेजर ओपनिंग (GL Dr)'
              : 'एकूण डेडस्टॉक / स्थिर मालमत्ता जी.एल. ओपनिंग (GL Dr)',
            'वर्गवारी': '',
            'नग': '',
            'शाखा': '',
            'खरेदी तारीख': '',
            'मूळ किंमत (₹)': '',
            'आरंभिक घसारा (₹)': '',
            'आरंभिक निव्वळ मूल्य / WDV (₹)': effDsGl,
            'सध्याचे निव्वळ मूल्य (₹)': '',
            'ठिकाण': '',
            'स्थिती (दिनांक अखेर)': Math.abs(effDsDiff) <= 0.5 ? 'जुळले (₹0.00)' : `तफावत: ₹${fmtCurrency(effDsDiff)}`,
            'सध्याची स्थिती': '',
            'विल्हेवाट तारीख': ''
          });
        }

        return mappedDsRows;
      }
      case 'cash':
      case 'bank':
      case 'branch-ledger': {
        const mappedLedgerRows: Record<string, any>[] = rows.map((r, i) => ({
          'अ.क्र.': i + 1,
          'शाखा': r.branchName,
          'आर्थिक वर्ष': r.yearCode,
          'खाते गट': r.groupName,
          'लेजर नाव': r.ledgerName,
          'स्वरूप': r.nature,
          'नोंद स्रोत':
            r.entrySource === 'AsOfPnl'
              ? 'चालू नफा-तोटा (As-Of P&L)'
              : r.isAutoSynced
              ? 'सिंक (Sub-Ledger)'
              : 'मॅन्युअल / ताळेबंद',
          'विपरीत (Contra)': r.isContra ? 'होय' : 'नाही',
          'नावे (Dr ₹)': Number(r.debitAmount || 0),
          'जमा (Cr ₹)': Number(r.creditAmount || 0),
          'शेरा': r.remarks || '-'
        }));

        if (rows.length > 0) {
          const sumDr = Number(rows.reduce((s, r) => s + Number(r.debitAmount || 0), 0).toFixed(2));
          const sumCr = Number(rows.reduce((s, r) => s + Number(r.creditAmount || 0), 0).toFixed(2));
          const netDiff = Number((sumDr - sumCr).toFixed(2));
          const netSide = netDiff < -0.005 ? 'Cr' : 'Dr';
          const summaryRemark =
            modKey === 'branch-ledger'
              ? Math.abs(netDiff) <= 0.5
                ? 'तेरीज संतुलित (₹0.00)'
                : `तफावत: ₹${fmtCurrency(Math.abs(netDiff))} (${netSide})`
              : modKey === 'bank'
              ? `निव्वळ बँक शिल्लक: ₹${fmtCurrency(Math.abs(netDiff))} (${netSide === 'Cr' ? 'Cr - जमा / OD' : 'Dr'})`
              : `निव्वळ रोख शिल्लक: ₹${fmtCurrency(Math.abs(netDiff))} (${netSide === 'Cr' ? 'Cr - विपरीत जमा!' : 'Dr'})`;

          mappedLedgerRows.push({
            'अ.क्र.': '',
            'शाखा': '',
            'आर्थिक वर्ष': '',
            'खाते गट': '',
            'लेजर नाव': `एकूण बेरीज (${rows.length} लेजर्स)`,
            'स्वरूप': netSide,
            'नोंद स्रोत': '',
            'विपरीत (Contra)': '',
            'नावे (Dr ₹)': sumDr,
            'जमा (Cr ₹)': sumCr,
            'शेरा': summaryRemark
          });
        }

        return mappedLedgerRows;
      }
      case 'customer': {
        const mappedCustRows: Record<string, any>[] = rows.map((r, i) => ({
          'अ.क्र.': i + 1,
          'CIF क्र.': r.cifNo || '-',
          'जुना ग्राहक क्र.': r.legacyCustomerNo || '-',
          'खातेदाराचे नाव': r.customerName,
          'शाखा': r.branchName,
          'जी.एल. लेजर': r.ledgerName,
          'स्रोत मॉड्यूल': r.sourceModule,
          'नावे (Dr ₹)': Number(r.debitAmount || 0),
          'जमा (Cr ₹)': Number(r.creditAmount || 0)
        }));

        if (rows.length > 0) {
          const sumDr = Number(rows.reduce((s, r) => s + Number(r.debitAmount || 0), 0).toFixed(2));
          const sumCr = Number(rows.reduce((s, r) => s + Number(r.creditAmount || 0), 0).toFixed(2));
          const netCr = Number((sumCr - sumDr).toFixed(2));
          mappedCustRows.push({
            'अ.क्र.': '',
            'CIF क्र.': '',
            'जुना ग्राहक क्र.': '',
            'खातेदाराचे नाव': `एकूण खातेदार ओपनिंग बेरीज (${rows.length} नोंदी)`,
            'शाखा': '',
            'जी.एल. लेजर': '',
            'स्रोत मॉड्यूल': `निव्वळ: ₹${fmtCurrency(Math.abs(netCr))} (${netCr >= 0 ? 'Cr' : 'Dr'})`,
            'नावे (Dr ₹)': sumDr,
            'जमा (Cr ₹)': sumCr
          });
        }

        if (totals && Array.isArray(totals.ledgerBreakdown) && totals.ledgerBreakdown.length > 0) {
          for (const b of totals.ledgerBreakdown) {
            mappedCustRows.push({
              'अ.क्र.': '',
              'CIF क्र.': 'GL ताळमेळ',
              'जुना ग्राहक क्र.': `${b.accountCount || 0} नोंदी`,
              'खातेदाराचे नाव': `लेजर GL ओपनिंग: ₹${fmtCurrency(Number(b.glOpeningAmount || 0))} (${b.glOpeningType || 'Cr'})`,
              'शाखा': b.isSharedWithModule ? 'सामायिक मॉड्यूल लेजर' : '',
              'जी.एल. लेजर': b.ledgerName,
              'स्रोत मॉड्यूल': b.isMatched
                ? '✓ जुळले (₹0.00)'
                : `⚠ तफावत: ₹${fmtCurrency(Number(b.difference || 0))}`,
              'नावे (Dr ₹)': Number(b.totalDebit || 0),
              'जमा (Cr ₹)': Number(b.totalCredit || 0)
            });
          }
        }

        return mappedCustRows;
      }
      default:
        return rows;
    }
  };

  const selectedFyObj = financialYears.find((fy) => fy.financialYearID === financialYearId);
  const fyDefaultCutoffStr = selectedFyObj?.startDate ? getDayBeforeIso(selectedFyObj.startDate) : '';
  const activeCutoffDateStr =
    asOfDate ||
    (activeModule === 'summary' ? summaryData?.effectiveCutoffDate : moduleData?.effectiveCutoffDate) ||
    fyDefaultCutoffStr ||
    metaCutoffDate ||
    '';
  const activeCutoffDisplay = activeCutoffDateStr ? formatDisplayDate(activeCutoffDateStr) : '';
  const activeFyCode = selectedFyObj?.yearCode || moduleData?.financialYearCode || '';

  const selectedFilterOptionName =
    selectedFilterId !== 0
      ? (moduleData?.filterOptions?.find((opt) => opt.id === selectedFilterId)?.name || '')
      : '';

  const selectedAgentOptionName =
    activeModule === 'pigmy' && selectedAgentId !== 0
      ? (moduleData?.agentOptions?.find((opt) => opt.id === selectedAgentId)?.name || '')
      : '';

  const buildTitledWorksheet = (
    titleText: string,
    rows: Record<string, any>[],
    cutoffIso: string,
    fyCodeStr: string,
    filterInfo?: string
  ) => {
    const sansthaName = sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित';
    const cutoffLabel = cutoffIso ? `दिनांक ${formatDisplayDate(cutoffIso)} अखेर` : 'आरंभिक शिल्लक स्थिती';
    const metaParts = [
      `शाखा: ${activeBranchName}`,
      cutoffLabel,
      fyCodeStr ? `आर्थिक वर्ष: ${fyCodeStr}` : '',
      filterInfo || ''
    ].filter(Boolean);
    const ws = XLSX.utils.aoa_to_sheet([
      [`${sansthaName} — ${titleText}`],
      [metaParts.join(' | ')],
      []
    ]);
    XLSX.utils.sheet_add_json(ws, rows, { origin: 'A4' });
    return ws;
  };

  const buildSummaryExcelRows = (summary: SummaryResponse) => {
    const rows: Record<string, any>[] = summary.modules.map((m, i) => {
      const hasSecGl = m.interestGlTotal !== undefined && m.interestGlTotal !== null;
      return {
        'अ.क्र.': i + 1,
        'मॉड्यूल': m.titleMr,
        'बाजू': m.balanceSide,
        'एकूण खाती': m.accountCount,
        'मॉड्यूल मुद्दल / शिल्लक (₹)': m.principalTotal,
        'GL लेजर ओपनिंग (₹)': m.glOpeningTotal,
        'तफावत (₹)': m.hasGlComparison ? m.difference : 0,
        'साचलेले व्याज / लाभांश / घसारा (₹)': m.secondaryTotal,
        'दुय्यम / व्याज GL ओपनिंग (₹)': hasSecGl ? Number(m.interestGlTotal || 0) : '-',
        'दुय्यम / व्याज तफावत (₹)': hasSecGl && !m.isInterestInfoOnly ? Number(m.interestDifference || 0) : '-',
        'स्थिती': !m.hasGlComparison
          ? 'थेट GL'
          : m.isMatched && (m.isInterestMatched ?? true)
          ? 'जुळले'
          : 'तफावत'
      };
    });

    const tb = summary.trialBalanceCheck;
    if (tb) {
      rows.push({
        'अ.क्र.': '',
        'मॉड्यूल': '--- आरंभिक तेरीज व ताळेबंद सारांश (Trial Balance Footer) ---',
        'बाजू': 'Dr/Cr',
        'एकूण खाती': tb.totalLedgers,
        'मॉड्यूल मुद्दल / शिल्लक (₹)': tb.totalDebit,
        'GL लेजर ओपनिंग (₹)': tb.totalCredit,
        'तफावत (₹)': tb.difference,
        'साचलेले व्याज / लाभांश / घसारा (₹)': Number(tb.contraTotalAmount || 0),
        'दुय्यम / व्याज GL ओपनिंग (₹)': tb.netBalanceSheetAssets ?? tb.totalDebit,
        'दुय्यम / व्याज तफावत (₹)': tb.netBalanceSheetLiabilities ?? tb.totalCredit,
        'स्थिती': tb.isBalanced ? 'संतुलित (₹0.00)' : tb.shortfallSummary || 'असंतुलित'
      });

      if (Number(tb.contraTotalAmount || 0) > 0) {
        rows.push({
          'अ.क्र.': '',
          'मॉड्यूल': `ताळेबंद निव्वळ मालमत्ता: ₹${fmtCurrency(tb.netBalanceSheetAssets)} | निव्वळ देयता: ₹${fmtCurrency(tb.netBalanceSheetLiabilities)} (विपरीत शिल्लक ₹${fmtCurrency(tb.contraTotalAmount)} समायोजित)`,
          'बाजू': 'Contra',
          'एकूण खाती': Number(tb.contraLedgerCount || 0),
          'मॉड्यूल मुद्दल / शिल्लक (₹)': Number(tb.netBalanceSheetAssets || 0),
          'GL लेजर ओपनिंग (₹)': Number(tb.netBalanceSheetLiabilities || 0),
          'तफावत (₹)': Number((Number(tb.netBalanceSheetAssets || 0) - Number(tb.netBalanceSheetLiabilities || 0)).toFixed(2)),
          'साचलेले व्याज / लाभांश / घसारा (₹)': Number(tb.contraTotalAmount || 0),
          'दुय्यम / व्याज GL ओपनिंग (₹)': '-',
          'दुय्यम / व्याज तफावत (₹)': '-',
          'स्थिती': 'विपरीत समायोजन'
        });
      }

      if (!tb.isBalanced && tb.missingBalanceSheetHints && tb.missingBalanceSheetHints.length > 0) {
        rows.push({
          'अ.क्र.': '',
          'मॉड्यूल': `तपासावयाची अपूर्ण सदरे: ${tb.missingBalanceSheetHints.join(' | ')}`,
          'बाजू': '-',
          'एकूण खाती': tb.missingBalanceSheetHints.length,
          'मॉड्यूल मुद्दल / शिल्लक (₹)': 0,
          'GL लेजर ओपनिंग (₹)': 0,
          'तफावत (₹)': tb.difference,
          'साचलेले व्याज / लाभांश / घसारा (₹)': 0,
          'दुय्यम / व्याज GL ओपनिंग (₹)': '-',
          'दुय्यम / व्याज तफावत (₹)': '-',
          'स्थिती': 'तपासणी आवश्यक'
        });
      }
    }

    return rows;
  };

  const handleExportCurrentExcel = () => {
    if (!activeModule) {
      toast.error('कृपया प्रथम अहवाल प्रकार निवडा.');
      return;
    }
    const todayTag = new Date().toISOString().split('T')[0];
    const cutoffIso = activeCutoffDateStr || todayTag;
    const fileDateTag = activeCutoffDateStr ? `AsOn_${activeCutoffDateStr}` : todayTag;
    if (activeModule === 'balance-sheet') {
      if (!bsData) {
        toast.error('एक्सपोर्ट करण्यासाठी ताळेबंद डेटा उपलब्ध नाही.');
        return;
      }
      const flattenBs = (nodes: any[]): { name: string; amount: number }[] => {
        const out: { name: string; amount: number }[] = [];
        for (const g of nodes || []) {
          const gPrefix = g.displayOrder && g.displayOrder > 0 ? `${g.displayOrder} - ` : g.code ? `${g.code} - ` : '';
          out.push({ name: `${gPrefix}${g.name}`, amount: Number(g.amount || 0) });
          for (const c of g.children || []) {
            const cPrefix = c.isGroup ? (c.displayOrder > 0 ? `${c.displayOrder} - ` : '') : `${c.code || c.id} - `;
            out.push({ name: `   ${cPrefix}${c.name}`, amount: Number(c.amount || 0) });
          }
        }
        return out;
      };
      const liabFlat = flattenBs(bsData.liabilities || []);
      const assetFlat = flattenBs(bsData.assets || []);
      const sansthaTitle = sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित';
      const bsRows: any[] = [
        [`${sansthaTitle} — आरंभिक शिल्लक ताळेबंद पत्रक (Opening Balance Sheet)`],
        [`शाखा: ${activeBranchName} | दिनांक ${formatDisplayDate(cutoffIso)} अखेर${activeFyCode ? ` | आर्थिक वर्ष: ${activeFyCode}` : ''}`],
        [],
        ['देयता बाजू / भांडवल व देणी (Liabilities)', 'आरंभिक शिल्लक (₹)', '', 'जिंदगी बाजू / मालमत्ता व येणी (Assets)', 'आरंभिक शिल्लक (₹)']
      ];
      const maxBsRows = Math.max(liabFlat.length, assetFlat.length);
      for (let i = 0; i < maxBsRows; i++) {
        bsRows.push([
          liabFlat[i]?.name || '',
          liabFlat[i] ? liabFlat[i].amount : '',
          '',
          assetFlat[i]?.name || '',
          assetFlat[i] ? assetFlat[i].amount : ''
        ]);
      }
      const totLiab = Number(bsData.totalLiabilities || 0);
      const totAsset = Number(bsData.totalAssets || 0);
      const bsDiff = Math.abs(totLiab - totAsset);
      if (bsDiff >= 0.01) {
        bsRows.push([
          totAsset > totLiab ? 'आरंभिक शिल्लक तफावत (Difference in Opening Balances)' : '',
          totAsset > totLiab ? Number(bsDiff.toFixed(2)) : '',
          '',
          totLiab > totAsset ? 'आरंभिक शिल्लक तफावत (Difference in Opening Balances)' : '',
          totLiab > totAsset ? Number(bsDiff.toFixed(2)) : ''
        ]);
      }
      bsRows.push([]);
      bsRows.push(['एकूण देयता (Total Liabilities)', totLiab, '', 'एकूण मालमत्ता (Total Assets)', totAsset]);
      const ws = XLSX.utils.aoa_to_sheet(bsRows);
      ws['!cols'] = [{ wch: 46 }, { wch: 18 }, { wch: 3 }, { wch: 46 }, { wch: 18 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Opening_Balance_Sheet');
      XLSX.writeFile(wb, `Opening_Balance_Sheet_${fileDateTag}.xlsx`);
      return;
    }

    if (activeModule === 'summary') {
      if (!summaryData?.modules?.length) {
        toast.error('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
        return;
      }
      const rows = buildSummaryExcelRows(summaryData);
      const ws = buildTitledWorksheet('एकत्रित आरंभिक शिल्लक ताळमेळ अहवाल', rows, cutoffIso, activeFyCode);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Opening Balance Summary');
      XLSX.writeFile(wb, `Opening_Balance_Summary_${fileDateTag}.xlsx`);
      return;
    }

    if (!filteredRows.length) {
      toast.error('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
      return;
    }
    const excelRows = buildModuleExcelRows(
      activeModule,
      filteredRows,
      !searchTerm.trim() && (!statusFilter || statusFilter === 'ALL' || (activeModule === 'customer' && (statusFilter === 'INCLUDE_SYNCED' || statusFilter === 'MISMATCH'))) && !(activeModule === 'pigmy' && selectedAgentId !== 0)
        ? moduleData?.totals
        : undefined
    );
    const filterInfoParts = [
      selectedFilterOptionName ? `${moduleData?.filterLabel || 'योजना'}: ${selectedFilterOptionName}` : '',
      selectedAgentOptionName ? `एजंट: ${selectedAgentOptionName}` : ''
    ].filter(Boolean);
    const filterInfoText = filterInfoParts.join(' | ');
    const ws = buildTitledWorksheet(
      moduleData?.titleMr || activeMeta?.shortMr || 'आरंभिक शिल्लक अहवाल',
      excelRows,
      cutoffIso,
      activeFyCode,
      filterInfoText
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, activeModule.toUpperCase().slice(0, 31));
    XLSX.writeFile(wb, `Opening_Balance_${activeModule}_${fileDateTag}.xlsx`);
  };

  const handleExportAllModulesWorkbook = async () => {
    setExportingAll(true);
    try {
      const cacheKey = `${branchId}|${financialYearId}|${asOfDate}`;
      let activeSummary = summaryCacheRef.current[cacheKey] || null;
      if (!activeSummary) {
        const res = await axios.get<SummaryResponse>('/api/OpeningBalanceReports/summary', {
          params: {
            branchId: branchId > 0 ? branchId : undefined,
            financialYearId: financialYearId > 0 ? financialYearId : undefined,
            asOfDate: asOfDate || undefined
          }
        });
        activeSummary = res.data;
        summaryCacheRef.current[cacheKey] = activeSummary;
      }
      if (!activeSummary?.modules?.length) {
        toast.error('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
        return;
      }

      const wbCutoffIso = asOfDate || activeSummary.effectiveCutoffDate || activeCutoffDateStr || new Date().toISOString().split('T')[0];
      const wb = XLSX.utils.book_new();
      const summaryRows = buildSummaryExcelRows(activeSummary);
      XLSX.utils.book_append_sheet(
        wb,
        buildTitledWorksheet('एकत्रित आरंभिक शिल्लक ताळमेळ अहवाल', summaryRows, wbCutoffIso, activeFyCode),
        '00_Summary'
      );

      const populatedModules = activeSummary.modules.filter((m) => m.accountCount > 0);
      const bsParams: Record<string, any> = { openingOnly: true };
      if (branchId > 0) bsParams.branchId = branchId;
      if (financialYearId > 0) bsParams.financialYearId = financialYearId;
      if (asOfDate) bsParams.toDate = asOfDate;

      const [bsRes, results] = await Promise.all([
        axios.get('/api/Reports/BalanceSheet', { params: bsParams }).then((r) => r.data).catch(() => null),
        Promise.all(
          populatedModules.map((m) =>
            axios
              .get<ModuleReportResponse>(`/api/OpeningBalanceReports/module/${m.moduleKey}`, {
                params: {
                  branchId: branchId > 0 ? branchId : undefined,
                  financialYearId: financialYearId > 0 ? financialYearId : undefined,
                  asOfDate: asOfDate || undefined
                }
              })
              .then((r) => ({ key: m.moduleKey, label: m.titleEn, data: r.data }))
              .catch(() => null)
          )
        )
      ]);

      let sheetCount = 1; // 00_Summary
      if (bsRes) {
        const flattenBs = (nodes: any[]): { name: string; amount: number }[] => {
          const out: { name: string; amount: number }[] = [];
          for (const g of nodes || []) {
            const gPrefix = g.displayOrder && g.displayOrder > 0 ? `${g.displayOrder} - ` : g.code ? `${g.code} - ` : '';
            out.push({ name: `${gPrefix}${g.name}`, amount: Number(g.amount || 0) });
            for (const c of g.children || []) {
              const cPrefix = c.isGroup ? (c.displayOrder > 0 ? `${c.displayOrder} - ` : '') : `${c.code || c.id} - `;
              out.push({ name: `   ${cPrefix}${c.name}`, amount: Number(c.amount || 0) });
            }
          }
          return out;
        };
        const liabFlat = flattenBs(bsRes.liabilities || []);
        const assetFlat = flattenBs(bsRes.assets || []);
        const sansthaTitle = sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित';
        const bsRows: any[] = [
          [`${sansthaTitle} — आरंभिक शिल्लक ताळेबंद पत्रक (Opening Balance Sheet)`],
          [`शाखा: ${activeBranchName} | दिनांक ${formatDisplayDate(wbCutoffIso)} अखेर${activeFyCode ? ` | आर्थिक वर्ष: ${activeFyCode}` : ''}`],
          [],
          ['देयता बाजू / भांडवल व देणी (Liabilities)', 'आरंभिक शिल्लक (₹)', '', 'जिंदगी बाजू / मालमत्ता व येणी (Assets)', 'आरंभिक शिल्लक (₹)']
        ];
        const maxBsRows = Math.max(liabFlat.length, assetFlat.length);
        for (let i = 0; i < maxBsRows; i++) {
          bsRows.push([
            liabFlat[i]?.name || '',
            liabFlat[i] ? liabFlat[i].amount : '',
            '',
            assetFlat[i]?.name || '',
            assetFlat[i] ? assetFlat[i].amount : ''
          ]);
        }
        const totLiab = Number(bsRes.totalLiabilities || 0);
        const totAsset = Number(bsRes.totalAssets || 0);
        const bsDiff = Math.abs(totLiab - totAsset);
        if (bsDiff >= 0.01) {
          bsRows.push([
            totAsset > totLiab ? 'आरंभिक शिल्लक तफावत (Difference in Opening Balances)' : '',
            totAsset > totLiab ? Number(bsDiff.toFixed(2)) : '',
            '',
            totLiab > totAsset ? 'आरंभिक शिल्लक तफावत (Difference in Opening Balances)' : '',
            totLiab > totAsset ? Number(bsDiff.toFixed(2)) : ''
          ]);
        }
        bsRows.push([]);
        bsRows.push(['एकूण देयता (Total Liabilities)', totLiab, '', 'एकूण मालमत्ता (Total Assets)', totAsset]);
        bsRows.push(['ताळेबंद ताळा स्थिती', bsDiff < 0.01 ? 'जुळले (Tallied)' : `तफावत: ₹ ${fmtCurrency(bsDiff)}`, '', '', '']);

        const bsWs = XLSX.utils.aoa_to_sheet(bsRows);
        bsWs['!cols'] = [{ wch: 46 }, { wch: 18 }, { wch: 3 }, { wch: 46 }, { wch: 18 }];
        const bsRange = XLSX.utils.decode_range(bsWs['!ref'] || 'A1');
        for (let r = 4; r <= bsRange.e.r; r++) {
          for (const c of [1, 4]) {
            const addr = XLSX.utils.encode_cell({ r, c });
            if (bsWs[addr] && typeof bsWs[addr].v === 'number') bsWs[addr].z = '#,##,##0.00';
          }
        }
        XLSX.utils.book_append_sheet(wb, bsWs, '01_Opening_Balance_Sheet');
        sheetCount++;
      }

      results.forEach((item, idx) => {
        if (!item || !item.data?.rows?.length) return;
        const sheetRows = buildModuleExcelRows(item.key, item.data.rows, item.data.totals);
        const sheetNum = idx + (bsRes ? 2 : 1);
        const safeSheetName = `${String(sheetNum).padStart(2, '0')}_${item.label.replace(/[\\/*?:[\]]/g, '')}`.slice(0, 31);
        const sheetCutoffIso = asOfDate || item.data.effectiveCutoffDate || wbCutoffIso;
        XLSX.utils.book_append_sheet(
          wb,
          buildTitledWorksheet(item.data.titleMr || item.label, sheetRows, sheetCutoffIso, activeFyCode),
          safeSheetName
        );
        sheetCount++;
      });

      const fileDateTag = wbCutoffIso ? `AsOn_${wbCutoffIso}` : new Date().toISOString().split('T')[0];
      XLSX.writeFile(wb, `All_Modules_Opening_Balance_Reports_${fileDateTag}.xlsx`);
      toast.success(`एकत्रित Multi-Sheet Excel तयार झाली (${sheetCount} शीट्स — ताळेबंद पत्रकासह).`);
    } catch {
      toast.error('एकत्रित Excel तयार करताना त्रुटी आली.');
    } finally {
      setExportingAll(false);
    }
  };

  const reportTitle = activeModule === 'summary'
    ? 'एकत्रित आरंभिक शिल्लक ताळमेळ अहवाल'
    : (moduleData?.titleMr || activeMeta?.shortMr || 'आरंभिक शिल्लक अहवाल');

  const reportSubtitle = activeModule === 'summary'
    ? 'Consolidated Module-wise Opening Balance & GL Reconciliation'
    : (moduleData?.titleEn || 'Module Opening Balance Report');

  const periodText = activeCutoffDisplay
    ? activeFyCode
      ? `${activeCutoffDisplay} अखेर • आर्थिक वर्ष: ${activeFyCode}`
      : `${activeCutoffDisplay} अखेर`
    : (activeFyCode ? `आर्थिक वर्ष: ${activeFyCode}` : 'आरंभिक शिल्लक स्थिती');

  const signatureTitles = signatureTier === '4-tier'
    ? [
        { title: 'लिपिक / तयार करणार', subtitle: '(Clerk / Maker)' },
        { title: 'लेखापाल / तपासनीस', subtitle: '(Accountant / Checker)' },
        { title: 'व्यवस्थापक / शाखाधिकारी', subtitle: '(Manager / Secretary)' },
        { title: 'अध्यक्ष / संचालक मंडळ', subtitle: '(Chairman / Director)' }
      ]
    : [
        { title: 'लिपिक / तयार करणार', subtitle: '(Clerk / Maker)' },
        { title: 'लेखापाल / तपासनीस', subtitle: '(Accountant / Checker)' },
        { title: 'व्यवस्थापक / शाखाधिकारी', subtitle: '(Manager / Secretary)' }
      ];

  const renderSummaryBanner = () => {
    if (activeModule === 'summary' && summaryData) {
      const tb = summaryData.trialBalanceCheck;
      const totalAccounts = summaryData.modules
        .filter((m) => !['cash', 'bank', 'branch-ledger', 'customer'].includes(m.moduleKey))
        .reduce((s, m) => s + m.accountCount, 0);
      return (
        <div className="border border-slate-900 bg-white p-2 my-1 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण स्थलांतरित खाती (Sub-Ledgers)</span>
              <strong className="text-primary font-mono text-xs">{totalAccounts.toLocaleString('en-IN')} खाती</strong>
              <span className="block text-[9.5px] text-slate-600">GL लेजर्स: {tb.totalLedgers}</span>
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण GL नावे शिल्लक (Total Dr)</span>
              <strong className="text-rose-800 font-mono text-xs">₹ {fmtCurrency(tb.totalDebit)}</strong>
              {Number(tb.contraTotalAmount || 0) > 0 && tb.netBalanceSheetAssets !== undefined && (
                <span className="block text-[9.5px] font-mono text-slate-600">
                  ताळेबंद निव्वळ मालमत्ता: ₹ {fmtCurrency(tb.netBalanceSheetAssets)}
                </span>
              )}
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण GL जमा शिल्लक (Total Cr)</span>
              <strong className="text-emerald-800 font-mono text-xs">₹ {fmtCurrency(tb.totalCredit)}</strong>
              {Number(tb.contraTotalAmount || 0) > 0 && tb.netBalanceSheetLiabilities !== undefined && (
                <span className="block text-[9.5px] font-mono text-slate-600">
                  ताळेबंद निव्वळ देयता: ₹ {fmtCurrency(tb.netBalanceSheetLiabilities)}
                </span>
              )}
            </div>
            <div>
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">ताळेबंद संतुलन (Dr vs Cr)</span>
              {tb.isBalanced ? (
                <strong className="text-emerald-700 font-mono text-xs flex items-center gap-1">
                  <CheckCircle2 size={13} /> संतुलित (₹ 0.00)
                </strong>
              ) : (
                <strong className="text-rose-700 font-mono text-xs flex items-center gap-1">
                  <AlertTriangle size={13} /> तफावत: ₹ {fmtCurrency(Math.abs(tb.difference))}
                </strong>
              )}
            </div>
          </div>
          {Number(tb.contraTotalAmount || 0) > 0 && (
            <div className="mt-2 pt-1.5 border-t border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 rounded flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10.5px] font-medium text-indigo-950">
                <strong>विपरीत (Contra) लेजर समायोजन:</strong> {tb.contraLedgerCount || 1} लेजरवर गटाच्या विरुद्ध बाजूची{' '}
                <strong className="font-mono">₹ {fmtCurrency(tb.contraTotalAmount)}</strong> शिल्लक असल्याने आरंभिक ताळेबंदात निव्वळ बेरीज{' '}
                <strong className="font-mono">₹ {fmtCurrency(tb.netBalanceSheetAssets)} (मालमत्ता)</strong> वि.{' '}
                <strong className="font-mono">₹ {fmtCurrency(tb.netBalanceSheetLiabilities)} (देयता)</strong> अशी दिसते
                {tb.contraLedgers && tb.contraLedgers.length > 0 && (
                  <span className="text-indigo-800">
                    {' '}— [{tb.contraLedgers.map((c) => `${c.ledgerName}: ₹${fmtCurrency(c.amount)} ${c.balanceType}`).join(', ')}]
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={() => handleModuleSwitch('branch-ledger', 'Contra')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-700 hover:bg-indigo-800 text-white text-[10px] font-semibold transition-colors print:hidden"
              >
                विपरीत लेजर पहा <ChevronRight size={11} />
              </button>
            </div>
          )}
          {Number(tb.excludedIncomeExpenseCount || 0) > 0 && (
            <div className="mt-2 pt-1.5 border-t border-rose-200 bg-rose-50/80 px-2.5 py-1.5 rounded flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10.5px] font-semibold text-rose-900 flex items-center gap-1">
                <AlertTriangle size={12} className="text-rose-700 shrink-0" />
                <span>
                  सावधान: {tb.excludedIncomeExpenseCount} उत्पन्न/खर्च (Income/Expense) लेजरवर आरंभिक शिल्लक आढळली — ही रक्कम आरंभिक ताळेबंदातून वगळली जाते!
                  {tb.excludedIncomeExpenseLedgers && tb.excludedIncomeExpenseLedgers.length > 0 && (
                    <span className="font-normal">
                      {' '}({tb.excludedIncomeExpenseLedgers.map((x) => `${x.ledgerName}: ₹${fmtCurrency(x.amount)} ${x.balanceType}`).join(', ')})
                    </span>
                  )}
                </span>
              </span>
              <button
                type="button"
                onClick={() => handleModuleSwitch('branch-ledger', 'Contra')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-700 hover:bg-rose-800 text-white text-[10px] font-semibold transition-colors print:hidden"
              >
                लेजर तपासा <ChevronRight size={11} />
              </button>
            </div>
          )}
          {!tb.isBalanced && (
            <div className="mt-2 pt-1.5 border-t border-amber-200 bg-amber-50/80 px-2.5 py-1.5 rounded flex flex-col gap-1 print:hidden">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-amber-900 flex items-center gap-1">
                  <AlertTriangle size={12} className="text-amber-700 shrink-0" />
                  {tb.shortfallSummary || 'आरंभिक तेरीज पत्रकातील काही ताळेबंद सदरांची शिल्लक भरणे बाकी आहे:'}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleModuleSwitch('branch-ledger', 'Manual')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white hover:bg-amber-100 text-amber-950 border border-amber-400 text-[10.5px] font-semibold transition-colors"
                  >
                    फक्त मॅन्युअल लेजर्स पहा
                  </button>
                  <button
                    type="button"
                    onClick={() => handleModuleSwitch('branch-ledger')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-700 hover:bg-amber-800 text-white text-[10.5px] font-semibold transition-colors"
                  >
                    सर्व लेजर OB तपासा <ChevronRight size={11} />
                  </button>
                </div>
              </div>
              {tb.missingBalanceSheetHints && tb.missingBalanceSheetHints.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                  <span className="text-[10px] font-medium text-amber-800">तपासावयाची सदरे:</span>
                  {tb.missingBalanceSheetHints.map((hint, idx) => (
                    <span
                      key={idx}
                      className="inline-block px-1.5 py-0.5 rounded border border-amber-300 bg-white text-amber-950 text-[10px] font-medium"
                    >
                      • {hint}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      );
    }

    if (activeModule !== 'summary' && moduleData) {
      const t = moduleData.totals || {};
      const isSaving = activeModule === 'saving';
      const isLoan = activeModule === 'loan';
      const isFd = activeModule === 'fd';
      const isRd = activeModule === 'rd';
      const isPigmy = activeModule === 'pigmy';
      const isShare = activeModule === 'share';
      const isInvestment = activeModule === 'investment';
      const isDeadstock = activeModule === 'deadstock';
      const isCashOrBank = activeModule === 'cash' || activeModule === 'bank';
      const isBranchLedger = activeModule === 'branch-ledger';
      const isCustomer = activeModule === 'customer';
      const isLedgerStyle = isCashOrBank || isBranchLedger;
      const hasPigmyAgentFilter = isPigmy && selectedAgentId !== 0;
      const isNoStatusOrSearch = (!statusFilter || statusFilter === 'ALL') && !searchTerm.trim() && !hasPigmyAgentFilter;
      const isUnfilteredModule = !selectedFilterId && isNoStatusOrSearch;
      const isUnfilteredFd = isFd && isUnfilteredModule;
      const fdPrincipalSum = isFd ? filteredRows.reduce((s, r) => s + Number(r.depositAmount || 0), 0) : 0;
      const fdCapIntSum = isFd ? filteredRows.reduce((s, r) => s + Number(r.capitalizedInterest ?? 0), 0) : 0;
      const fdProvIntSum = isFd ? filteredRows.reduce((s, r) => s + Number(r.provisionInterest ?? 0), 0) : 0;
      const pigmyCapIntSum = isPigmy ? filteredRows.reduce((s, r) => s + Number(r.capitalizedInterest ?? 0), 0) : 0;
      const pigmyPayableSum = isPigmy ? filteredRows.reduce((s, r) => s + Number(r.openingPayableInterest ?? 0), 0) : 0;
      const pigmyCurrentSum = isPigmy ? filteredRows.reduce((s, r) => s + Number(r.currentBalance ?? 0), 0) : 0;
      const loanRegIntSum = isLoan ? filteredRows.reduce((s, r) => s + Number(r.interestBalance || 0), 0) : 0;
      const loanOverdueSum = isLoan ? filteredRows.reduce((s, r) => s + Number(r.overdueBalance || 0), 0) : 0;
      const shareCountSum = isShare ? filteredRows.reduce((s, r) => s + Number(r.shareCount || 0), 0) : 0;
      const shareCurrentSum = isShare ? filteredRows.reduce((s, r) => s + Number(r.currentShareAmount ?? 0), 0) : 0;
      const primaryAmount = isSaving
        ? filteredRows.reduce((s, r) => s + Number(r.openingBalance || 0), 0)
        : isLoan
        ? filteredRows.reduce((s, r) => s + Number(r.principalBalance || 0), 0)
        : isFd
        ? filteredRows.reduce((s, r) => s + Number(r.capitalizedTotal || r.depositAmount || 0), 0)
        : isRd
        ? filteredRows.reduce((s, r) => s + Number(r.depositAmount || 0), 0)
        : isPigmy
        ? filteredRows.reduce((s, r) => s + Number(r.openingBalance || 0), 0)
        : isShare
        ? filteredRows.reduce((s, r) => s + Number(r.shareAmount || 0), 0)
        : isInvestment
        ? filteredRows.reduce((s, r) => s + Number(r.principalAmount || 0), 0)
        : isDeadstock
        ? filteredRows.reduce((s, r) => s + Number(r.openingBookValue ?? r.currentBookValue ?? 0), 0)
        : isCustomer
        ? filteredRows.reduce((s, r) => s + Number(r.creditAmount || 0), 0)
        : isLedgerStyle
        ? filteredRows.reduce((s, r) => s + Number(r.debitAmount || 0), 0)
        : (t.openingBalance ?? t.depositAmount ?? t.principalAmount ?? t.principalBalance ?? t.shareAmount ?? t.openingBookValue ?? t.currentBookValue ?? t.totalDebit ?? 0);
      const secondaryAmount = isSaving
        ? filteredRows.reduce((s, r) => s + Number(r.currentBalance ?? 0), 0)
        : isLoan
        ? loanRegIntSum + loanOverdueSum
        : isFd
        ? fdProvIntSum
        : isRd
        ? filteredRows.reduce((s, r) => s + Number(r.legacyAccruedInt || 0), 0)
        : isPigmy
        ? pigmyPayableSum
        : isShare
        ? filteredRows.reduce((s, r) => s + Number(r.dividendPayable || 0), 0)
        : isInvestment
        ? filteredRows.reduce((s, r) => s + Number(r.accruedInterest || 0), 0)
        : isDeadstock
        ? filteredRows.reduce((s, r) => s + Number(r.accumulatedDepreciation || 0), 0)
        : isCustomer
        ? filteredRows.reduce((s, r) => s + Number(r.debitAmount || 0), 0)
        : isLedgerStyle
        ? filteredRows.reduce((s, r) => s + Number(r.creditAmount || 0), 0)
        : (t.legacyAccruedInt ?? t.totalInterestAndOverdue ?? t.interestBalance ?? t.dividendPayable ?? t.accruedInterest ?? t.accumulatedDepreciation ?? t.totalCredit ?? t.currentBalance ?? 0);

      const ledgerNetDiff = primaryAmount - secondaryAmount;

      return (
        <div className="border border-slate-900 bg-white p-2 my-1 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">निवडलेले मॉड्यूल</span>
              <strong className="text-[#5A1A14] text-xs">{moduleData.titleMr}</strong>
              {selectedFilterOptionName && (
                <span className="block text-[10px] font-bold text-amber-900 mt-0.5">
                  {moduleData.filterLabel || 'योजना'}: {selectedFilterOptionName}
                </span>
              )}
              {selectedAgentOptionName && (
                <span className="block text-[10px] font-bold text-amber-800 mt-0.5">
                  एजंट: {selectedAgentOptionName}
                </span>
              )}
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">एकूण नोंदी</span>
              <strong className="text-primary font-mono text-xs">{filteredRows.length.toLocaleString('en-IN')}</strong>
              {isDeadstock && (
                <span className="block text-[9.5px] font-semibold text-slate-700">
                  एकूण नग: {filteredRows.reduce((s, r) => s + (Number(r.quantity) > 0 ? Number(r.quantity) : 1), 0).toLocaleString('en-IN')}
                </span>
              )}
              {isBranchLedger && t.manualCount !== undefined && (
                <span className="block text-[9.5px] font-medium text-slate-600">
                  मॅन्युअल: {t.manualCount || 0} • सिंक: {t.autoSyncCount || 0}
                  {Number(t.contraCount || 0) > 0 ? ` • विपरीत: ${t.contraCount}` : ''}
                </span>
              )}
              {isCustomer && t.standaloneCount !== undefined && (
                <span className="block text-[9.5px] font-medium text-slate-600">
                  स्वतंत्र: {t.standaloneCount || 0}
                  {Number(t.autoSyncedCount || 0) > 0
                    ? ` • Saving/FD/RD सिंक: ${t.autoSyncedCount}${t.isIncludeSyncedMode ? ' (समाविष्ट)' : ' (वगळले)'}`
                    : ''}
                </span>
              )}
              {moduleData.isAsOfMode && moduleData.effectiveCutoffDate && (
                <span className="block text-[9.5px] font-medium text-amber-800">
                  {formatDisplayDate(moduleData.effectiveCutoffDate)} अखेर (As-Of)
                </span>
              )}
            </div>
            <div className="border-r border-slate-300 pr-2">
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">
                {isSaving
                  ? 'आरंभिक बचत शिल्लक (Cr)'
                  : isLoan
                  ? 'आरंभिक मुद्दल बाकी (Dr)'
                  : isFd
                  ? 'ठेव एकूण / FD GL (Cr)'
                  : isRd
                  ? 'आरंभिक जमा मुद्दल (Cr)'
                  : isPigmy
                  ? 'आरंभिक पिग्मी शिल्लक (Cr)'
                  : isShare
                  ? 'आरंभिक भाग भांडवल (Cr)'
                  : isInvestment
                  ? 'आरंभिक गुंतवणूक मुद्दल (Dr)'
                  : isDeadstock
                  ? 'आरंभिक निव्वळ मूल्य / WDV (Dr)'
                  : isCustomer
                  ? 'एकूण जमा शिल्लक (Cr)'
                  : isLedgerStyle
                  ? 'एकूण नावे शिल्लक (Dr)'
                  : 'मुख्य आरंभिक शिल्लक / नावे'}
              </span>
              <strong className="text-emerald-800 font-mono text-xs">₹ {fmtCurrency(primaryAmount)}</strong>
              {isSaving && (
                <>
                  {isUnfilteredModule && t.savingLiabilityGl !== undefined && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.savingLiabilityDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      बचत GL: ₹ {fmtCurrency(Number(t.savingLiabilityGl || 0))} {Math.abs(Number(t.savingLiabilityDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.savingLiabilityDiff || 0))})`}
                    </span>
                  )}
                  {!isUnfilteredModule && selectedFilterId && isNoStatusOrSearch && t.schemeSavingGl !== undefined && t.schemeSavingGl !== null && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.schemeSavingDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {t.isSchemeGlExclusive ? 'योजना बचत GL' : 'सामायिक बचत GL'}: ₹ {fmtCurrency(Number(t.schemeSavingGl || 0))} {Math.abs(Number(t.schemeSavingDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.schemeSavingDiff || 0))})`}
                    </span>
                  )}
                </>
              )}
              {isFd && (
                <>
                  <span className="block text-[9.5px] font-mono text-slate-600">
                    मुद्दल: ₹ {fmtCurrency(fdPrincipalSum)} + मुद्दलात व्याज: ₹ {fmtCurrency(fdCapIntSum)}
                  </span>
                  {isUnfilteredFd && t.fdLiabilityGl !== undefined && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.fdLiabilityDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      FD GL: ₹ {fmtCurrency(Number(t.fdLiabilityGl || 0))} {Math.abs(Number(t.fdLiabilityDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.fdLiabilityDiff || 0))})`}
                    </span>
                  )}
                  {!isUnfilteredFd && selectedFilterId && isNoStatusOrSearch && t.schemeLiabilityGl !== undefined && t.schemeLiabilityGl !== null && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.schemeLiabilityDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {t.isSchemeGlExclusive ? 'योजना FD GL' : 'सामायिक लेजर GL'}: ₹ {fmtCurrency(Number(t.schemeLiabilityGl || 0))} {Math.abs(Number(t.schemeLiabilityDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.schemeLiabilityDiff || 0))})`}
                    </span>
                  )}
                </>
              )}
              {isRd && (
                <>
                  {isUnfilteredModule && t.rdLiabilityGl !== undefined && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.rdLiabilityDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      आवर्ती ठेव GL: ₹ {fmtCurrency(Number(t.rdLiabilityGl || 0))} {Math.abs(Number(t.rdLiabilityDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.rdLiabilityDiff || 0))})`}
                    </span>
                  )}
                  {!isUnfilteredModule && selectedFilterId && isNoStatusOrSearch && t.schemeRdGl !== undefined && t.schemeRdGl !== null && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.schemeRdDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {t.isSchemeGlExclusive ? 'योजना RD GL' : 'सामायिक RD GL'}: ₹ {fmtCurrency(Number(t.schemeRdGl || 0))} {Math.abs(Number(t.schemeRdDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.schemeRdDiff || 0))})`}
                    </span>
                  )}
                </>
              )}
              {isLoan && (
                <>
                  {isUnfilteredModule && t.loanPrincipalGl !== undefined && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.loanPrincipalDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      कर्ज GL: ₹ {fmtCurrency(Number(t.loanPrincipalGl || 0))} {Math.abs(Number(t.loanPrincipalDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.loanPrincipalDiff || 0))})`}
                    </span>
                  )}
                  {!isUnfilteredModule && selectedFilterId && isNoStatusOrSearch && t.schemeLoanGl !== undefined && t.schemeLoanGl !== null && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.schemeLoanDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {t.isSchemeGlExclusive ? 'योजना कर्ज GL' : 'सामायिक कर्ज GL'}: ₹ {fmtCurrency(Number(t.schemeLoanGl || 0))} {Math.abs(Number(t.schemeLoanDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.schemeLoanDiff || 0))})`}
                    </span>
                  )}
                </>
              )}
              {isPigmy && (
                <>
                  {isUnfilteredModule && t.pigmyLiabilityGl !== undefined && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.pigmyLiabilityDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      पिग्मी GL: ₹ {fmtCurrency(Number(t.pigmyLiabilityGl || 0))} {Math.abs(Number(t.pigmyLiabilityDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.pigmyLiabilityDiff || 0))})`}
                    </span>
                  )}
                  {!isUnfilteredModule && selectedFilterId && isNoStatusOrSearch && t.schemePigmyGl !== undefined && t.schemePigmyGl !== null && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.schemePigmyDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {t.isSchemeGlExclusive ? 'योजना पिग्मी GL' : 'सामायिक पिग्मी GL'}: ₹ {fmtCurrency(Number(t.schemePigmyGl || 0))} {Math.abs(Number(t.schemePigmyDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.schemePigmyDiff || 0))})`}
                    </span>
                  )}
                </>
              )}
              {isShare && (
                <>
                  <span className="block text-[9.5px] font-mono text-slate-600">एकूण शेअर्स: {shareCountSum.toLocaleString('en-IN')}</span>
                  {isUnfilteredModule && t.shareCapitalGl !== undefined && (
                    <>
                      <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.shareCapitalDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        भाग भांडवल GL: ₹ {fmtCurrency(Number(t.shareCapitalGl || 0))} {Math.abs(Number(t.shareCapitalDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.shareCapitalDiff || 0))})`}
                      </span>
                      {Number(t.nominalShareGl || 0) > 0 && (
                        <span className="block text-[9px] font-mono text-slate-600">
                          सभासद भाग GL: ₹ {fmtCurrency(Number(t.regularShareGl || 0))} | नाममात्र GL: ₹ {fmtCurrency(Number(t.nominalShareGl || 0))}
                        </span>
                      )}
                    </>
                  )}
                  {!isUnfilteredModule && selectedFilterId && isNoStatusOrSearch && t.schemeShareGl !== undefined && t.schemeShareGl !== null && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.schemeShareDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      सदस्यत्व GL: ₹ {fmtCurrency(Number(t.schemeShareGl || 0))} {Math.abs(Number(t.schemeShareDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.schemeShareDiff || 0))})`}
                    </span>
                  )}
                </>
              )}
              {isInvestment && (
                <>
                  {isUnfilteredModule && t.investmentGl !== undefined && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.investmentDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      गुंतवणूक GL: ₹ {fmtCurrency(Number(t.investmentGl || 0))} {Math.abs(Number(t.investmentDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.investmentDiff || 0))})`}
                    </span>
                  )}
                  {!isUnfilteredModule && selectedFilterId && isNoStatusOrSearch && t.schemeInvestmentGl !== undefined && t.schemeInvestmentGl !== null && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.schemeInvestmentDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {t.isSchemeGlExclusive ? 'योजना गुंतवणूक GL' : 'सामायिक गुंतवणूक GL'}: ₹ {fmtCurrency(Number(t.schemeInvestmentGl || 0))} {Math.abs(Number(t.schemeInvestmentDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.schemeInvestmentDiff || 0))})`}
                    </span>
                  )}
                </>
              )}
              {isDeadstock && (
                <>
                  {isUnfilteredModule && t.deadstockGl !== undefined && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.deadstockDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      डेडस्टॉक GL: ₹ {fmtCurrency(Number(t.deadstockGl || 0))} {Math.abs(Number(t.deadstockDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.deadstockDiff || 0))})`}
                    </span>
                  )}
                  {!isUnfilteredModule && selectedFilterId && isNoStatusOrSearch && t.schemeDeadstockGl !== undefined && t.schemeDeadstockGl !== null && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.schemeDeadstockDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {t.isSchemeGlExclusive ? 'वर्गवारी GL' : 'सामायिक डेडस्टॉक GL'}: ₹ {fmtCurrency(Number(t.schemeDeadstockGl || 0))} {Math.abs(Number(t.schemeDeadstockDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.schemeDeadstockDiff || 0))})`}
                    </span>
                  )}
                </>
              )}
              {isCustomer && !searchTerm.trim() && (!statusFilter || statusFilter === 'ALL' || statusFilter === 'INCLUDE_SYNCED' || statusFilter === 'MISMATCH') && t.customerGl !== undefined && (
                <span className={`block text-[9.5px] font-mono font-bold ${
                  Number(t.unmatchedLedgerCount || 0) === 0 && Math.abs(Number(t.customerGlDiff || 0)) <= 0.5
                    ? 'text-emerald-700'
                    : 'text-rose-700'
                }`}>
                  {selectedFilterId ? 'निवडलेले लेजर GL' : 'संलग्न लेजर्स निव्वळ GL'}: ₹ {fmtCurrency(Number(t.customerGl || 0))} ({t.customerGlType || 'Cr'}){' '}
                  {Number(t.unmatchedLedgerCount || 0) === 0 && Math.abs(Number(t.customerGlDiff || 0)) <= 0.5
                    ? '✓ जुळले'
                    : Number(t.unmatchedLedgerCount || 0) > 0
                    ? `⚠ (${t.unmatchedLedgerCount} लेजरवर तफावत: ₹ ${fmtCurrency(Number(t.customerGlDiff || 0))})`
                    : `(तफावत: ₹ ${fmtCurrency(Number(t.customerGlDiff || 0))})`}
                </span>
              )}
            </div>
            <div>
              <span className="text-slate-500 block text-[9.5px] uppercase font-bold">
                {isSaving
                  ? 'सध्याची बचत शिल्लक'
                  : isLoan
                  ? 'आरंभिक व्याज + दंड बाकी'
                  : isFd
                  ? 'देणे व्याज तरतूद (Provision Cr)'
                  : isRd
                  ? 'साचलेले व्याज (Accrued Int)'
                  : isPigmy
                  ? 'देणे व्याज तरतूद (Provision Cr)'
                  : isShare
                  ? 'आरंभिक देय लाभांश (Cr)'
                  : isInvestment
                  ? 'साचलेले गुंतवणूक व्याज'
                  : isDeadstock
                  ? 'आरंभिक साचलेला घसारा'
                  : isCustomer
                  ? 'एकूण नावे शिल्लक (Dr)'
                  : isLedgerStyle
                  ? 'एकूण जमा शिल्लक (Cr)'
                  : 'व्याज / जमा / सध्याची शिल्लक'}
              </span>
              <strong className="text-[#9A3412] font-mono text-xs">₹ {fmtCurrency(secondaryAmount)}</strong>
              {isLoan && loanOverdueSum > 0 && (
                <span className="block text-[9.5px] font-mono text-slate-600">
                  व्याज: ₹ {fmtCurrency(loanRegIntSum)} + दंड/थकीत: ₹ {fmtCurrency(loanOverdueSum)}
                </span>
              )}
              {isLoan && isUnfilteredModule && t.loanInterestGl !== undefined && t.loanInterestGl !== null && (
                <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.loanInterestDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  येणे व्याज GL: ₹ {fmtCurrency(Number(t.loanInterestGl || 0))} {Math.abs(Number(t.loanInterestDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.loanInterestDiff || 0))})`}
                </span>
              )}
              {isLoan && !isUnfilteredModule && selectedFilterId && isNoStatusOrSearch && t.schemeLoanInterestGl !== undefined && t.schemeLoanInterestGl !== null && (
                <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.schemeLoanInterestDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {t.isSchemeInterestGlExclusive ? 'योजना येणे व्याज GL' : 'सामायिक येणे व्याज GL'}: ₹ {fmtCurrency(Number(t.schemeLoanInterestGl || 0))} {Math.abs(Number(t.schemeLoanInterestDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.schemeLoanInterestDiff || 0))})`}
                </span>
              )}
              {isLoan && isUnfilteredModule && t.loanOirGl !== undefined && t.loanOirGl !== null && Number(t.loanOirGl || 0) > 0 && (
                <span className="block text-[9.5px] font-mono font-semibold text-amber-800">
                  थकव्याज तरतूद (OIR GL): ₹ {fmtCurrency(Number(t.loanOirGl || 0))} Cr
                </span>
              )}
              {isFd && isUnfilteredFd && t.fdPayableGl !== undefined && (
                <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.fdPayableDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  देणे व्याज GL: ₹ {fmtCurrency(Number(t.fdPayableGl || 0))} {Math.abs(Number(t.fdPayableDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.fdPayableDiff || 0))})`}
                </span>
              )}
              {isRd && isUnfilteredModule && t.rdPayableGl !== undefined && t.rdPayableGl !== null && (
                t.isRdPayableShared ? (
                  <span className="block text-[9.5px] font-mono font-semibold text-amber-800">
                    सामायिक देणे व्याज GL: ₹ {fmtCurrency(Number(t.rdPayableGl || 0))}
                  </span>
                ) : (
                  <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.rdPayableDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    देणे व्याज GL: ₹ {fmtCurrency(Number(t.rdPayableGl || 0))} {Math.abs(Number(t.rdPayableDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.rdPayableDiff || 0))})`}
                  </span>
                )
              )}
              {isRd && !isUnfilteredModule && selectedFilterId && isNoStatusOrSearch && t.schemeRdPayableGl !== undefined && t.schemeRdPayableGl !== null && (
                <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.schemeRdPayableDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {t.isSchemePayableExclusive ? 'योजना देणे व्याज GL' : 'सामायिक योजना व्याज GL'}: ₹ {fmtCurrency(Number(t.schemeRdPayableGl || 0))} {Math.abs(Number(t.schemeRdPayableDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.schemeRdPayableDiff || 0))})`}
                </span>
              )}
              {isPigmy && (
                <span className="block text-[9.5px] font-mono text-slate-600">
                  सध्याची शिल्लक: ₹ {fmtCurrency(pigmyCurrentSum)}
                  {pigmyCapIntSum > 0 ? ` • मुद्दलात व्याज: ₹ ${fmtCurrency(pigmyCapIntSum)}` : ''}
                </span>
              )}
              {isPigmy && isUnfilteredModule && t.pigmyPayableGl !== undefined && t.pigmyPayableGl !== null && (
                <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.pigmyPayableDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  देणे पिग्मी व्याज GL: ₹ {fmtCurrency(Number(t.pigmyPayableGl || 0))} {Math.abs(Number(t.pigmyPayableDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.pigmyPayableDiff || 0))})`}
                </span>
              )}
              {isPigmy && !isUnfilteredModule && selectedFilterId && isNoStatusOrSearch && t.schemePigmyPayableGl !== undefined && t.schemePigmyPayableGl !== null && (
                <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.schemePigmyPayableDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {t.isSchemePayableExclusive ? 'योजना देणे व्याज GL' : 'सामायिक योजना व्याज GL'}: ₹ {fmtCurrency(Number(t.schemePigmyPayableGl || 0))} {Math.abs(Number(t.schemePigmyPayableDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.schemePigmyPayableDiff || 0))})`}
                </span>
              )}
              {isShare && (
                <>
                  <span className="block text-[9.5px] font-mono text-slate-600">सध्याचे भाग भांडवल: ₹ {fmtCurrency(shareCurrentSum)}</span>
                  {isUnfilteredModule && t.dividendPayableGl !== undefined && t.dividendPayableGl !== null && (
                    <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.dividendPayableDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      देय लाभांश GL: ₹ {fmtCurrency(Number(t.dividendPayableGl || 0))} {Math.abs(Number(t.dividendPayableDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.dividendPayableDiff || 0))})`}
                    </span>
                  )}
                </>
              )}
              {isInvestment && isUnfilteredModule && t.interestGl !== undefined && t.interestGl !== null && (
                <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(Number(t.interestDiff || 0)) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  येणे व्याज GL: ₹ {fmtCurrency(Number(t.interestGl || 0))} {Math.abs(Number(t.interestDiff || 0)) <= 0.5 ? '✓ जुळले' : `(तफावत: ₹ ${fmtCurrency(Number(t.interestDiff || 0))})`}
                </span>
              )}
              {isCashOrBank && (
                <>
                  <span className={`block text-[9.5px] font-mono font-bold ${
                    ledgerNetDiff < -0.005
                      ? activeModule === 'bank'
                        ? 'text-amber-800'
                        : 'text-rose-700'
                      : 'text-emerald-700'
                  }`}>
                    {activeModule === 'bank' && ledgerNetDiff < -0.005
                      ? `निव्वळ बँक ओव्हरड्राफ्ट / CC: ₹ ${fmtCurrency(Math.abs(ledgerNetDiff))} (Cr)`
                      : `निव्वळ GL शिल्लक: ₹ ${fmtCurrency(Math.abs(ledgerNetDiff))} (${ledgerNetDiff < -0.005 ? 'Cr' : 'Dr'}) ${ledgerNetDiff >= -0.005 ? '✓' : ''}`}
                  </span>
                  {activeModule === 'cash' && secondaryAmount > 0 && (
                    <span className="block text-[9px] font-semibold text-rose-700">
                      ⚠ विपरीत रोख जमा (Cr) नोंद आढळली!
                    </span>
                  )}
                </>
              )}
              {isBranchLedger && (
                isUnfilteredModule ? (
                  <span className={`block text-[9.5px] font-mono font-bold ${Math.abs(ledgerNetDiff) <= 0.5 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {Math.abs(ledgerNetDiff) <= 0.5 ? '✓ तेरीज संतुलित (₹ 0.00)' : `⚠ तफावत: ₹ ${fmtCurrency(Math.abs(ledgerNetDiff))}`}
                  </span>
                ) : (
                  <span className="block text-[9.5px] font-mono font-semibold text-slate-700">
                    निव्वळ गट शिल्लक: ₹ {fmtCurrency(Math.abs(ledgerNetDiff))} ({ledgerNetDiff >= 0 ? 'Dr' : 'Cr'})
                  </span>
                )
              )}
              {isCustomer && (
                <span className="block text-[9.5px] font-mono text-slate-600">
                  निव्वळ: ₹ {fmtCurrency(Math.abs(primaryAmount - secondaryAmount))} ({primaryAmount >= secondaryAmount ? 'Cr' : 'Dr'})
                </span>
              )}
            </div>
          </div>
          {isDeadstock && isUnfilteredModule && Math.abs(Number(t.deadstockDiff || 0)) > 0.5 && Array.isArray(t.glLedgerBreakdown) && t.glLedgerBreakdown.length > 0 && (
            <div className="mt-2 pt-1.5 border-t border-amber-200 bg-amber-50/80 px-2.5 py-1 rounded text-[10.5px] text-amber-950 font-medium">
              <strong>ताळेबंदातील स्थिर मालमत्ता लेजर्स (GL Dr):</strong>{' '}
              {t.glLedgerBreakdown.map((g: any) => `${g.ledgerName}: ₹${fmtCurrency(Number(g.amount || 0))}`).join(' • ')}
              {filteredRows.length === 0 && (
                <span className="text-rose-800 font-semibold"> — (डेडस्टॉक रजिस्टरमध्ये वस्तूनिहाय यादी भरणे बाकी आहे)</span>
              )}
            </div>
          )}
          {isCustomer && Array.isArray(t.ledgerBreakdown) && t.ledgerBreakdown.length > 0 && (
            <div className="mt-2 pt-1.5 border-t border-slate-200 bg-slate-50/90 px-2.5 py-1.5 rounded text-[10px]">
              <div className="font-bold text-slate-800 mb-1">
                संलग्न जी.एल. लेजरनिहाय ताळमेळ ({t.ledgerBreakdown.length} लेजर्स):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {t.ledgerBreakdown.map((b: any) => (
                  <button
                    key={b.ledgerId}
                    type="button"
                    onClick={() => setSelectedFilterId(selectedFilterId === b.ledgerId ? 0 : b.ledgerId)}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-mono text-[9.5px] transition-colors cursor-pointer ${
                      b.isMatched
                        ? 'bg-emerald-50/80 border-emerald-300 text-emerald-900 hover:bg-emerald-100'
                        : 'bg-rose-50 border-rose-300 text-rose-900 font-bold hover:bg-rose-100'
                    }`}
                    title="हे लेजर फिल्टर करण्यासाठी क्लिक करा"
                  >
                    <span className="font-sans font-semibold">{b.ledgerName} ({b.accountCount}):</span>
                    <span>खातेदार ₹{fmtCurrency(Number(b.subLedgerNetAmount || 0))} {b.subLedgerNetType}</span>
                    <span className="text-slate-500">वि.</span>
                    <span>GL ₹{fmtCurrency(Number(b.glOpeningAmount || 0))} {b.glOpeningType}</span>
                    {b.isSharedWithModule && (
                      <span className="text-amber-800 font-sans">(सामायिक)</span>
                    )}
                    <span>
                      {b.isMatched ? '✓' : `⚠ तफावत: ₹${fmtCurrency(Number(b.difference || 0))}`}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {isCustomer && moduleData.isHistoricalBaselineOnly && (
            <div className="mt-2 pt-1.5 border-t border-amber-200 bg-amber-50/80 px-2.5 py-1 rounded text-[10.5px] text-amber-900 font-medium print:hidden">
              ℹ️ हा अहवाल ३१/०३ मूळ खातेदार आरंभिक नोंदी (`CustomerOpeningBalances`) दर्शवतो. निवडलेल्या अखेर तारखेच्या ({formatDisplayDate(moduleData.requestedCutoffDate)}) चालू खातेनिहाय शिलकेसाठी संबंधित बचत / मुदत ठेव / कर्ज मॉड्यूल अहवाल निवडा.
            </div>
          )}
        </div>
      );
    }
    return null;
  };

  const renderModuleTable = () => {
    if (activeModule === 'summary') {
      const mods = summaryData?.modules || [];
      return (
        <div className="overflow-x-auto">
          <table className="cbs-table cbs-single-row-table w-full border-collapse border border-slate-900 text-[10.5px] leading-tight">
            <thead>
              <tr className="bg-slate-100 text-slate-900 border-b border-slate-900 text-center font-bold whitespace-nowrap">
                <th className="border border-slate-900 py-1 px-1 w-[4%]">#</th>
                <th className="border border-slate-900 py-1 px-2 text-left">मॉड्यूल नाव (Opening Balance Module)</th>
                <th className="border border-slate-900 py-1 px-1.5 w-[6%]">बाजू</th>
                <th className="border border-slate-900 py-1 px-1.5 w-[8%] text-right">खाती संख्या</th>
                <th className="border border-slate-900 py-1 px-1.5 w-[16%] text-right">मॉड्यूल शिल्लक (₹)</th>
                <th className="border border-slate-900 py-1 px-1.5 w-[17%] text-right">व्याज / लाभांश / घसारा (₹)</th>
                <th className="border border-slate-900 py-1 px-1.5 w-[15%] text-right bg-amber-50/70">GL लेजर ओपनिंग (₹)</th>
                <th className="border border-slate-900 py-1 px-1.5 w-[11%] text-right">तफावत (Diff ₹)</th>
                <th className="border border-slate-900 py-1 px-1.5 w-[9%] no-print">तपशील</th>
              </tr>
            </thead>
            <tbody>
              {mods.map((m, idx) => {
                const modBalTitle =
                  m.moduleKey === 'fd' && Number(m.capitalizedInterestTotal || 0) > 0
                    ? `मुद्दल ₹${fmtCurrency(Number(m.rawPrincipalTotal || 0))} + व्याज ₹${fmtCurrency(Number(m.capitalizedInterestTotal || 0))}`
                    : m.moduleKey === 'branch-ledger'
                    ? 'एकूण नावे (Total Dr)'
                    : m.moduleKey === 'bank' && m.balanceSide === 'Cr'
                    ? 'बँक ओव्हरड्राफ्ट / CC (Cr)'
                    : m.moduleKey === 'cash' && m.balanceSide === 'Cr'
                    ? 'विपरीत रोख जमा (Cr)'
                    : undefined;
                const secTitleParts = [
                  m.secondaryLabel && m.secondaryLabel !== '-' ? m.secondaryLabel : '',
                  m.interestGlTotal !== undefined && m.interestGlTotal !== null
                    ? `GL: ₹${fmtCurrency(m.interestGlTotal)} ${m.isInterestMatched ? '✓ जुळले' : `(±₹${fmtCurrency(Math.abs(Number(m.interestDifference || 0)))})`}`
                    : ''
                ].filter(Boolean);
                return (
                  <tr
                    key={m.moduleKey}
                    onClick={() => handleModuleSwitch(m.moduleKey)}
                    className="hover:bg-amber-50/60 odd:bg-white even:bg-slate-50/35 cursor-pointer leading-tight transition-colors"
                  >
                    <td className="border border-slate-900 py-[2px] px-1 text-center font-mono whitespace-nowrap">{idx + 1}</td>
                    <td className="border border-slate-900 py-[2px] px-2 font-bold text-[#5A1A14] whitespace-nowrap">
                      <span>{m.titleMr}</span>
                      <span className="ml-1 text-[9.5px] font-normal text-slate-500">({m.titleEn})</span>
                    </td>
                    <td className="border border-slate-900 py-[2px] px-1.5 text-center font-mono font-bold whitespace-nowrap">
                      <span className={`px-1.5 py-0 rounded text-[9px] border ${
                        m.balanceSide === 'Dr'
                          ? 'bg-rose-50 text-rose-800 border-rose-200'
                          : m.balanceSide === 'Cr'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-slate-100 text-slate-700 border-slate-300'
                      }`}>
                        {m.balanceSide}
                      </span>
                    </td>
                    <td className="border border-slate-900 py-[2px] px-1.5 text-right font-mono font-bold text-slate-800 whitespace-nowrap">
                      {m.accountCount.toLocaleString('en-IN')}
                    </td>
                    <td className="border border-slate-900 py-[2px] px-1.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap" title={modBalTitle}>
                      <span>₹ {fmtCurrency(m.principalTotal)}</span>
                      {m.moduleKey === 'branch-ledger' && <span className="ml-1 text-[8.5px] font-normal text-rose-700">(Dr)</span>}
                      {m.moduleKey === 'bank' && m.balanceSide === 'Cr' && <span className="ml-1 text-[8.5px] font-semibold text-amber-800">(OD Cr)</span>}
                      {m.moduleKey === 'cash' && m.balanceSide === 'Cr' && <span className="ml-1 text-[8.5px] font-semibold text-rose-700">(⚠ Cr)</span>}
                    </td>
                    <td
                      className="border border-slate-900 py-[2px] px-1.5 text-right font-mono text-[#7C2418] whitespace-nowrap"
                      title={secTitleParts.length ? secTitleParts.join(' | ') : undefined}
                    >
                      {m.secondaryTotal > 0 ? (
                        <>
                          <span>₹ {fmtCurrency(m.secondaryTotal)}</span>
                          {m.interestGlTotal !== undefined && m.interestGlTotal !== null && (
                            <span className={`ml-1 text-[8.5px] font-bold ${m.isInterestMatched ? 'text-emerald-700' : 'text-rose-700'}`}>
                              {m.isInterestMatched ? '(GL ✓)' : `(GL ±₹${fmtCurrency(Math.abs(Number(m.interestDifference || 0)))})`}
                            </span>
                          )}
                        </>
                      ) : m.interestGlTotal !== undefined && m.interestGlTotal !== null && Math.abs(Number(m.interestGlTotal || 0)) > 0 ? (
                        m.isInterestInfoOnly ? (
                          <span className="text-amber-800 text-[9.5px] font-semibold">
                            देणे व्याज GL: ₹{fmtCurrency(Number(m.interestGlTotal || 0))}
                          </span>
                        ) : (
                          <span className="text-rose-700 text-[9.5px] font-bold">
                            ₹ 0.00 (GL: ₹{fmtCurrency(Number(m.interestGlTotal || 0))})
                          </span>
                        )
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td className="border border-slate-900 py-[2px] px-1.5 text-right font-mono font-bold text-amber-950 bg-amber-50/40 whitespace-nowrap">
                      <span>₹ {fmtCurrency(m.glOpeningTotal)}</span>
                      {m.moduleKey === 'branch-ledger' && <span className="ml-1 text-[8.5px] font-normal text-emerald-800">(Cr)</span>}
                    </td>
                    <td className="border border-slate-900 py-[2px] px-1.5 text-right font-mono font-bold whitespace-nowrap">
                      {!m.hasGlComparison ? (
                        <span className="text-[9.5px] text-slate-500 font-sans">थेट GL</span>
                      ) : m.isMatched ? (
                        <span className="text-emerald-700">✓ ₹ 0.00</span>
                      ) : (
                        <span className="text-rose-700">₹ {fmtCurrency(m.difference)}</span>
                      )}
                    </td>
                    <td className="border border-slate-900 py-[2px] px-1.5 text-center whitespace-nowrap no-print">
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-primary hover:underline">
                        अहवाल पहा <ChevronRight size={11} />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    }

    if (!filteredRows.length) return null;

    // Detailed module tables
    switch (activeModule) {
      case 'saving': {
        const sumOb = filteredRows.reduce((s, r) => s + Number(r.openingBalance || 0), 0);
        const sumCur = filteredRows.reduce((s, r) => s + Number(r.currentBalance || 0), 0);
        return (
          <div className="overflow-x-auto">
            <table className="cbs-table cbs-single-row-table w-full border-collapse border border-slate-900 text-[10.5px] leading-tight">
              <thead>
                <tr className="bg-slate-100 text-slate-900 font-bold text-center whitespace-nowrap">
                  <th className="border border-slate-900 py-1 px-1 w-[3.5%]">#</th>
                  <th className="border border-slate-900 py-1 px-1.5">खाते क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5">जुना क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5 font-mono">CIF क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">खातेदाराचे नाव</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">योजना / लेजर</th>
                  <th className="border border-slate-900 py-1 px-1.5">उघडल्याची तारीख</th>
                  <th className="border border-slate-900 py-1 px-1">व्याज %</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right bg-amber-50/70">सुरुवातीची शिल्लक (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right">सध्याची शिल्लक (₹)</th>
                  <th className="border border-slate-900 py-1 px-1">स्थिती</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r, i) => {
                  const statusTitle =
                    r.currentStatus && r.currentStatus !== r.status
                      ? `${r.status} (सध्या: ${r.currentStatus}${r.exitDate ? ` - ${fmtDateCell(r.exitDate)}` : ''})`
                      : r.status;
                  return (
                    <tr key={r.id || i} className="hover:bg-amber-50/40 odd:bg-white even:bg-slate-50/35 leading-tight">
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{i + 1}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold whitespace-nowrap">{r.accountNo}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-semibold text-amber-950 whitespace-nowrap">
                        {r.legacyAccountNo || '-'}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold text-[#5A1A14] whitespace-nowrap">
                        {r.cifNo || '-'}
                      </td>
                      <td
                        className="border border-slate-900 py-[1.5px] px-1.5 font-semibold whitespace-nowrap max-w-[260px] truncate print:max-w-[230px] print:truncate"
                        title={r.customerName}
                      >
                        {r.customerName}
                      </td>
                      <td
                        className="border border-slate-900 py-[1.5px] px-1.5 whitespace-nowrap max-w-[150px] truncate print:max-w-[125px] print:truncate"
                        title={r.schemeName}
                      >
                        {r.schemeName}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono whitespace-nowrap">
                        {fmtDateCell(r.openingDate)}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{r.interestRate}%</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono font-bold text-emerald-800 bg-amber-50/30 whitespace-nowrap">
                        {fmtCurrency(r.openingBalance)}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono font-semibold whitespace-nowrap">
                        {fmtCurrency(r.currentBalance)}
                      </td>
                      <td
                        className="border border-slate-900 py-[1.5px] px-1 text-center text-[9.5px] font-bold whitespace-nowrap"
                        title={statusTitle}
                      >
                        {r.status}
                        {r.currentStatus && r.currentStatus !== r.status && (
                          <span className="ml-0.5 text-[8.5px] text-rose-700 font-semibold">({r.currentStatus})</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-bold border-t-2 border-slate-900 whitespace-nowrap">
                  <td colSpan={8} className="border border-slate-900 py-1 px-2 text-right">एकूण बचत आरंभिक शिल्लक ({filteredRows.length} खाती):</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-emerald-900 bg-amber-100/60">₹ {fmtCurrency(sumOb)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold">₹ {fmtCurrency(sumCur)}</td>
                  <td className="border border-slate-900 py-1 px-1"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        );
      }

      case 'fd': {
        const sumDep = filteredRows.reduce((s, r) => s + Number(r.depositAmount || 0), 0);
        const sumCapInt = filteredRows.reduce((s, r) => s + Number(r.capitalizedInterest ?? 0), 0);
        const sumCap = filteredRows.reduce((s, r) => s + Number(r.capitalizedTotal || 0), 0);
        const sumProvInt = filteredRows.reduce((s, r) => s + Number(r.provisionInterest ?? 0), 0);
        const sumMat = filteredRows.reduce((s, r) => s + Number(r.maturityAmount || 0), 0);
        return (
          <div className="overflow-x-auto">
            <table className="cbs-table cbs-single-row-table w-full border-collapse border border-slate-900 text-[10.5px] leading-tight">
              <thead>
                <tr className="bg-slate-100 text-slate-900 font-bold text-center whitespace-nowrap">
                  <th className="border border-slate-900 py-1 px-1 w-7">#</th>
                  <th className="border border-slate-900 py-1 px-1.5">पावती क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5">जुनी क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5 font-mono">CIF</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">खातेदाराचे नाव</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">योजना</th>
                  <th className="border border-slate-900 py-1 px-1">ठेव तारीख</th>
                  <th className="border border-slate-900 py-1 px-1">दर %</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right">ठेव मुद्दल (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right text-emerald-900" title="मुद्दलात जमा झालेले चक्रवाढ व्याज (FD Liability GL)">मुद्दलात व्याज (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right bg-amber-50/70" title="ठेव मुद्दल + मुद्दलात जमा व्याज (FD Liability GL)">ठेव एकूण (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right text-[#7C2418]" title="केवळ व्याज तरतूद (देणे मुदत ठेव व्याज GL)">देणे व्याज तरतूद (₹)</th>
                  <th className="border border-slate-900 py-1 px-1">मुदत तारीख</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right">मुदतपूर्ती (₹)</th>
                  <th className="border border-slate-900 py-1 px-1">स्थिती</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r, i) => {
                  const schemeTitle = `${r.schemeCode ? `${r.schemeCode} - ` : ''}${r.schemeName} (${r.isCompound ? 'चक्रवाढ - मुद्दलात' : 'साधे - तरतूद'})`;
                  const statusTitle =
                    r.currentStatus && r.currentStatus !== r.status
                      ? `${r.status} (${r.exitDate ? `नंतर ${r.currentStatus === 'Renewed' ? 'नूतनीकरण' : 'बंद'}: ${fmtDateCell(r.exitDate)}` : `सध्या: ${r.currentStatus}`})`
                      : r.status;
                  return (
                    <tr key={r.id || i} className="hover:bg-amber-50/40 odd:bg-white even:bg-slate-50/35 leading-tight">
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{i + 1}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold whitespace-nowrap">{r.accountNo}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-semibold text-[#7C2418] whitespace-nowrap">
                        {r.legacyAccountNo || '-'}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold text-[#5A1A14] whitespace-nowrap">{r.cifNo || '-'}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 font-semibold whitespace-nowrap max-w-[175px] truncate print:max-w-[150px] print:truncate" title={r.customerName}>
                        {r.customerName}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 whitespace-nowrap max-w-[145px] truncate print:max-w-[120px] print:truncate" title={schemeTitle}>
                        <span>{r.schemeName}</span>
                        <span className="ml-1 text-[8.5px] text-slate-500 font-mono">{r.isCompound ? '(चक्र.)' : '(साधे)'}</span>
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{fmtDateCell(r.openingDate)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{r.interestRate}%</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">{fmtCurrency(r.depositAmount)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono text-emerald-800 whitespace-nowrap">
                        {Number(r.capitalizedInterest || 0) > 0 ? fmtCurrency(r.capitalizedInterest) : <span className="text-slate-400">0.00</span>}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono font-bold text-amber-950 bg-amber-50/30 whitespace-nowrap">{fmtCurrency(r.capitalizedTotal)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono text-[#7C2418] whitespace-nowrap">
                        {Number(r.provisionInterest || 0) > 0 ? fmtCurrency(r.provisionInterest) : <span className="text-slate-400">0.00</span>}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{fmtDateCell(r.maturityDate)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono whitespace-nowrap">{fmtCurrency(r.maturityAmount)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center text-[9.5px] font-bold whitespace-nowrap" title={statusTitle}>
                        <span>{r.status}</span>
                        {r.currentStatus && r.currentStatus !== r.status && (
                          <span className="ml-0.5 text-[8.5px] font-semibold text-rose-700">({r.currentStatus})</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-bold border-t-2 border-slate-900 whitespace-nowrap">
                  <td colSpan={8} className="border border-slate-900 py-1 px-2 text-right">एकूण FD आरंभिक शिल्लक ({filteredRows.length} पावत्या):</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-slate-950">₹ {fmtCurrency(sumDep)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-emerald-900">₹ {fmtCurrency(sumCapInt)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-amber-950 bg-amber-100/60">₹ {fmtCurrency(sumCap)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-[#7C2418]">₹ {fmtCurrency(sumProvInt)}</td>
                  <td className="border border-slate-900 py-1 px-1"></td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold">₹ {fmtCurrency(sumMat)}</td>
                  <td className="border border-slate-900 py-1 px-1"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        );
      }

      case 'rd': {
        const sumInst = filteredRows.reduce((s, r) => s + Number(r.installmentAmount || 0), 0);
        const sumDep = filteredRows.reduce((s, r) => s + Number(r.depositAmount || 0), 0);
        const sumInt = filteredRows.reduce((s, r) => s + Number(r.legacyAccruedInt || 0), 0);
        const sumCur = filteredRows.reduce((s, r) => s + Number(r.currentBalance ?? 0), 0);
        return (
          <div className="overflow-x-auto">
            <table className="cbs-table cbs-single-row-table w-full border-collapse border border-slate-900 text-[10.5px] leading-tight">
              <thead>
                <tr className="bg-slate-100 text-slate-900 font-bold text-center whitespace-nowrap">
                  <th className="border border-slate-900 py-1 px-1 w-[3.5%]">#</th>
                  <th className="border border-slate-900 py-1 px-1.5">खाते क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5">जुना क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5 font-mono">CIF</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">खातेदाराचे नाव</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">योजना</th>
                  <th className="border border-slate-900 py-1 px-1.5">सुरुवात तारीख</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right">मासिक हप्ता (₹)</th>
                  <th className="border border-slate-900 py-1 px-1">हप्ते</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right bg-amber-50/70">आरंभिक मुद्दल (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right">सध्याची शिल्लक (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right">साचलेले व्याज (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5">मुदत तारीख</th>
                  <th className="border border-slate-900 py-1 px-1">स्थिती</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r, i) => {
                  const schemeTitle = r.schemeCode ? `${r.schemeCode} - ${r.schemeName}` : r.schemeName;
                  const dateTitle =
                    r.asOfDate && r.asOfDate !== r.openingDate
                      ? `सुरुवात: ${fmtDateCell(r.openingDate)} | OB अखेर: ${fmtDateCell(r.asOfDate)}`
                      : fmtDateCell(r.openingDate);
                  const statusTitle =
                    r.currentStatus && r.currentStatus !== r.status
                      ? `${r.status} (${r.exitDate ? `नंतर ${r.currentStatus === 'Renewed' ? 'नूतनीकरण' : 'बंद'}: ${fmtDateCell(r.exitDate)}` : `सध्या: ${r.currentStatus}`})`
                      : r.status;
                  return (
                    <tr key={r.id || i} className="hover:bg-amber-50/40 odd:bg-white even:bg-slate-50/35 leading-tight">
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{i + 1}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold whitespace-nowrap">{r.accountNo}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-semibold text-[#7C2418] whitespace-nowrap">
                        {r.legacyAccountNo || '-'}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold text-[#5A1A14] whitespace-nowrap">{r.cifNo || '-'}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 font-semibold whitespace-nowrap max-w-[185px] truncate print:max-w-[160px] print:truncate" title={r.customerName}>
                        {r.customerName}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 whitespace-nowrap max-w-[130px] truncate print:max-w-[110px] print:truncate" title={schemeTitle}>
                        {r.schemeName}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono whitespace-nowrap" title={dateTitle}>
                        {fmtDateCell(r.openingDate)}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono whitespace-nowrap">{fmtCurrency(r.installmentAmount)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{r.paidInstallments}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono font-bold text-emerald-800 bg-amber-50/30 whitespace-nowrap">{fmtCurrency(r.depositAmount)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono whitespace-nowrap">{fmtCurrency(r.currentBalance ?? 0)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono text-[#7C2418] whitespace-nowrap">{fmtCurrency(r.legacyAccruedInt)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono whitespace-nowrap">{fmtDateCell(r.maturityDate)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center text-[9.5px] font-bold whitespace-nowrap" title={statusTitle}>
                        <span>{r.status}</span>
                        {r.currentStatus && r.currentStatus !== r.status && (
                          <span className="ml-0.5 text-[8.5px] font-semibold text-rose-700">({r.currentStatus})</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-bold border-t-2 border-slate-900 whitespace-nowrap">
                  <td colSpan={7} className="border border-slate-900 py-1 px-2 text-right">एकूण RD आरंभिक शिल्लक ({filteredRows.length} खाती):</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono">₹ {fmtCurrency(sumInst)}</td>
                  <td className="border border-slate-900 py-1 px-1"></td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-emerald-900 bg-amber-100/60">₹ {fmtCurrency(sumDep)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold">₹ {fmtCurrency(sumCur)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-[#7C2418]">₹ {fmtCurrency(sumInt)}</td>
                  <td colSpan={2} className="border border-slate-900 py-1 px-1"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        );
      }

      case 'pigmy': {
        const sumOb = filteredRows.reduce((s, r) => s + Number(r.openingBalance || 0), 0);
        const sumCapInt = filteredRows.reduce((s, r) => s + Number(r.capitalizedInterest || 0), 0);
        const sumPayable = filteredRows.reduce((s, r) => s + Number(r.openingPayableInterest || 0), 0);
        const sumCur = filteredRows.reduce((s, r) => s + Number(r.currentBalance ?? 0), 0);
        return (
          <div className="overflow-x-auto">
            <table className="cbs-table cbs-single-row-table w-full border-collapse border border-slate-900 text-[10.5px] leading-tight">
              <thead>
                <tr className="bg-slate-100 text-slate-900 font-bold text-center whitespace-nowrap">
                  <th className="border border-slate-900 py-1 px-1 w-[3.5%]">#</th>
                  <th className="border border-slate-900 py-1 px-1.5">खाते क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5">जुना क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5 font-mono">CIF</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">खातेदाराचे नाव</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">एजंट नाव</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">योजना</th>
                  <th className="border border-slate-900 py-1 px-1.5">अखेर तारीख</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right bg-amber-50/70">स्थलांतरित शिल्लक (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right text-emerald-900" title="मुद्दलात जमा झालेले पिग्मी व्याज (CapitalizeToPrincipal)">मुद्दलात व्याज (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right text-[#7C2418]" title="देणे पिग्मी व्याज तरतूद (ProvisionToPayable / ३१ मार्च देणे व्याज)">देणे व्याज तरतूद (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right">सध्याची शिल्लक (₹)</th>
                  <th className="border border-slate-900 py-1 px-1">स्थिती</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r, i) => {
                  const isProvision = r.interestPostingMethod === 'ProvisionToPayable';
                  const schemeTitle = `${r.schemeCode ? `${r.schemeCode} - ` : ''}${r.schemeName} (${isProvision ? 'देणे व्याज तरतूद' : 'मुद्दलात जमा'})`;
                  const dateTitle =
                    r.openingDate && r.openingDate !== r.asOfDate
                      ? `अखेर: ${fmtDateCell(r.asOfDate)} | उघडले: ${fmtDateCell(r.openingDate)}`
                      : fmtDateCell(r.asOfDate);
                  const statusTitle =
                    r.currentStatus && r.currentStatus !== r.status
                      ? `${r.status} (सध्या: ${r.currentStatus}${r.exitDate ? ` | बंद: ${fmtDateCell(r.exitDate)}` : ''})`
                      : r.status;
                  return (
                    <tr key={r.id || i} className="hover:bg-amber-50/40 odd:bg-white even:bg-slate-50/35 leading-tight">
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{i + 1}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold whitespace-nowrap">{r.accountNo}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-semibold text-[#7C2418] whitespace-nowrap">
                        {r.legacyAccountNo || '-'}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold text-[#5A1A14] whitespace-nowrap">{r.cifNo || '-'}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 font-semibold whitespace-nowrap max-w-[195px] truncate print:max-w-[165px] print:truncate" title={r.customerName}>
                        {r.customerName}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 whitespace-nowrap max-w-[140px] truncate print:max-w-[115px] print:truncate" title={r.agentName}>
                        {r.agentName}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 whitespace-nowrap max-w-[145px] truncate print:max-w-[120px] print:truncate" title={schemeTitle}>
                        <span>{r.schemeName}</span>
                        <span className="ml-1 text-[8.5px] text-slate-500 font-mono">{isProvision ? '(तरतूद)' : '(मुद्दलात)'}</span>
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono whitespace-nowrap" title={dateTitle}>
                        {fmtDateCell(r.asOfDate)}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono font-bold text-emerald-800 bg-amber-50/30 whitespace-nowrap">{fmtCurrency(r.openingBalance)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono text-emerald-800 whitespace-nowrap">
                        {Number(r.capitalizedInterest || 0) > 0 ? (
                          <span className="font-bold">{fmtCurrency(r.capitalizedInterest)}</span>
                        ) : (
                          <span className="text-slate-400">0.00</span>
                        )}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono text-[#7C2418] whitespace-nowrap">
                        {Number(r.openingPayableInterest || 0) > 0 ? (
                          <span className="font-bold">{fmtCurrency(r.openingPayableInterest)}</span>
                        ) : (
                          <span className="text-slate-400">0.00</span>
                        )}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono whitespace-nowrap">{fmtCurrency(r.currentBalance ?? 0)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center text-[9.5px] font-bold whitespace-nowrap" title={statusTitle}>
                        <span>{r.status}</span>
                        {r.currentStatus && r.currentStatus !== r.status && (
                          <span className="ml-0.5 text-[8.5px] font-semibold text-rose-700">({r.currentStatus})</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-bold border-t-2 border-slate-900 whitespace-nowrap">
                  <td colSpan={8} className="border border-slate-900 py-1 px-2 text-right">एकूण पिग्मी आरंभिक शिल्लक ({filteredRows.length} खाती):</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-emerald-900 bg-amber-100/60">₹ {fmtCurrency(sumOb)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-emerald-900">₹ {fmtCurrency(sumCapInt)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-[#7C2418]">₹ {fmtCurrency(sumPayable)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold">₹ {fmtCurrency(sumCur)}</td>
                  <td className="border border-slate-900 py-1 px-1"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        );
      }

      case 'loan': {
        const sumPrin = filteredRows.reduce((s, r) => s + Number(r.principalBalance || 0), 0);
        const sumCurPrin = filteredRows.reduce((s, r) => s + Number(r.currentPrincipalBalance ?? r.principalBalance ?? 0), 0);
        const sumRegInt = filteredRows.reduce((s, r) => s + Number(r.interestBalance || 0), 0);
        const sumOvInt = filteredRows.reduce((s, r) => s + Number(r.overdueBalance || 0), 0);
        const sumInt = sumRegInt + sumOvInt;
        const sumTot = filteredRows.reduce(
          (s, r) => s + Number(r.principalBalance || 0) + Number(r.interestBalance || 0) + Number(r.overdueBalance || 0),
          0
        );
        return (
          <div className="overflow-x-auto">
            <table className="cbs-table cbs-single-row-table w-full border-collapse border border-slate-900 text-[10.5px] leading-tight">
              <thead>
                <tr className="bg-slate-100 text-slate-900 font-bold text-center whitespace-nowrap">
                  <th className="border border-slate-900 py-1 px-1 w-[3%]">#</th>
                  <th className="border border-slate-900 py-1 px-1.5">कर्ज क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5">जुना क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5 font-mono">CIF</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">कर्जदाराचे नाव</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">कर्ज योजना</th>
                  <th className="border border-slate-900 py-1 px-1">वाटप तारीख</th>
                  <th className="border border-slate-900 py-1 px-1">मुदत तारीख</th>
                  <th className="border border-slate-900 py-1 px-1">दर %</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right bg-amber-50/70">आरंभिक मुद्दल (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right">सध्याची मुद्दल (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right">व्याज + दंड (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right bg-rose-50/60">एकूण आरंभिक (₹)</th>
                  <th className="border border-slate-900 py-1 px-1">स्थिती</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r, i) => {
                  const rowRegInt = Number(r.interestBalance || 0);
                  const rowOvInt = Number(r.overdueBalance || 0);
                  const rowIntTot = rowRegInt + rowOvInt;
                  const rowTotal = Number(r.principalBalance || 0) + rowIntTot;
                  const schemeTitle = [r.loanCode, r.schemeName, r.loanType && r.loanType !== r.schemeName ? r.loanType : '']
                    .filter(Boolean)
                    .join(' • ');
                  const prinTitle =
                    Number(r.capitalizedInterest || 0) > 0
                      ? `शुद्ध मुद्दल: ₹${fmtCurrency(r.purePrincipalBalance)} | समाविष्ट व्याज: ₹${fmtCurrency(r.capitalizedInterest)}`
                      : undefined;
                  const intTitle =
                    rowOvInt > 0
                      ? `नियमित व्याज: ₹${fmtCurrency(rowRegInt)} | दंड/थकीत: ₹${fmtCurrency(rowOvInt)}`
                      : undefined;
                  const statusTitle = [
                    r.status,
                    r.npaClassification && r.npaClassification !== 'Standard' ? `NPA: ${r.npaClassification}` : '',
                    r.currentStatus && r.currentStatus !== r.status ? `सध्या: ${r.currentStatus}` : '',
                    r.exitDate ? `बंद: ${fmtDateCell(r.exitDate)}` : ''
                  ]
                    .filter(Boolean)
                    .join(' | ');
                  return (
                    <tr key={r.id || i} className="hover:bg-amber-50/40 odd:bg-white even:bg-slate-50/35 leading-tight">
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{i + 1}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold whitespace-nowrap">{r.accountNo}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-semibold text-[#7C2418] whitespace-nowrap">
                        {r.legacyAccountNo || '-'}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold text-[#5A1A14] whitespace-nowrap">{r.cifNo || '-'}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 font-semibold whitespace-nowrap max-w-[180px] truncate print:max-w-[155px] print:truncate" title={r.customerName}>
                        {r.customerName}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 whitespace-nowrap max-w-[130px] truncate print:max-w-[110px] print:truncate" title={schemeTitle}>
                        {r.schemeName}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">
                        {fmtDateCell(r.disbursementDate || r.openingDate)}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">
                        {fmtDateCell(r.maturityDate)}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{r.interestRate}%</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono font-bold text-amber-950 bg-amber-50/30 whitespace-nowrap" title={prinTitle}>
                        {fmtCurrency(r.principalBalance)}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono whitespace-nowrap">
                        {fmtCurrency(r.currentPrincipalBalance ?? r.principalBalance)}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono whitespace-nowrap" title={intTitle}>
                        {fmtCurrency(rowIntTot)}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono font-bold text-rose-800 bg-rose-50/30 whitespace-nowrap">
                        {fmtCurrency(rowTotal)}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center text-[9.5px] font-bold whitespace-nowrap" title={statusTitle}>
                        <span>{r.status}</span>
                        {r.npaClassification && r.npaClassification !== 'Standard' && (
                          <span className="ml-0.5 text-[8.5px] text-rose-700 font-extrabold">({r.npaClassification})</span>
                        )}
                        {r.currentStatus && r.currentStatus !== r.status && (
                          <span className="ml-0.5 text-[8.5px] text-slate-600 font-semibold">({r.currentStatus})</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-bold border-t-2 border-slate-900 whitespace-nowrap">
                  <td colSpan={9} className="border border-slate-900 py-1 px-2 text-right">एकूण कर्ज आरंभिक शिल्लक ({filteredRows.length} खाती):</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-amber-950 bg-amber-100/60">₹ {fmtCurrency(sumPrin)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold">₹ {fmtCurrency(sumCurPrin)}</td>
                  <td
                    className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold"
                    title={sumOvInt > 0 ? `व्याज ₹${fmtCurrency(sumRegInt)} + दंड ₹${fmtCurrency(sumOvInt)}` : undefined}
                  >
                    ₹ {fmtCurrency(sumInt)}
                  </td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-rose-900 bg-rose-100/60">₹ {fmtCurrency(sumTot)}</td>
                  <td className="border border-slate-900 py-1 px-1"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        );
      }

      case 'share': {
        const sumCnt = filteredRows.reduce((s, r) => s + Number(r.shareCount || 0), 0);
        const sumAmt = filteredRows.reduce((s, r) => s + Number(r.shareAmount || 0), 0);
        const sumCurAmt = filteredRows.reduce((s, r) => s + Number(r.currentShareAmount ?? 0), 0);
        const sumDiv = filteredRows.reduce((s, r) => s + Number(r.dividendPayable || 0), 0);
        return (
          <div className="overflow-x-auto">
            <table className="cbs-table cbs-single-row-table w-full border-collapse border border-slate-900 text-[10.5px] leading-tight">
              <thead>
                <tr className="bg-slate-100 text-slate-900 font-bold text-center whitespace-nowrap">
                  <th className="border border-slate-900 py-1 px-1 w-[3%]">#</th>
                  <th className="border border-slate-900 py-1 px-1.5">सभासद क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5">जुना क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5 font-mono">CIF</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">सभासद नाव</th>
                  <th className="border border-slate-900 py-1 px-1.5">प्रमाणपत्र क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5">शेअर क्र.</th>
                  <th className="border border-slate-900 py-1 px-1 text-right">संख्या</th>
                  <th className="border border-slate-900 py-1 px-1 text-right">दर्शनी (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right bg-amber-50/70">आरंभिक भांडवल (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right">सध्याची शिल्लक (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right">देय लाभांश (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5">दिनांक</th>
                  <th className="border border-slate-900 py-1 px-1">स्थिती</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r, i) => {
                  const nameTitle =
                    r.membershipType && r.membershipType !== 'Regular'
                      ? `${r.customerName} (${r.membershipType})`
                      : r.customerName;
                  const statusTitle = [
                    r.status || 'Active',
                    r.currentStatus && r.currentStatus !== r.status ? `सध्या: ${r.currentStatus}` : '',
                    r.exitDate ? `बंद: ${fmtDateCell(r.exitDate)}` : ''
                  ]
                    .filter(Boolean)
                    .join(' | ');
                  return (
                    <tr key={r.id || i} className="hover:bg-amber-50/40 odd:bg-white even:bg-slate-50/35 leading-tight">
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{i + 1}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold whitespace-nowrap">
                        {r.memberCode || r.accountNo}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-semibold text-amber-950 whitespace-nowrap">
                        {r.legacyMemberNo || '-'}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold text-[#5A1A14] whitespace-nowrap">{r.cifNo || '-'}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 font-semibold whitespace-nowrap max-w-[185px] truncate print:max-w-[160px] print:truncate" title={nameTitle}>
                        <span>{r.customerName}</span>
                        {r.membershipType && r.membershipType !== 'Regular' && (
                          <span className="ml-1 text-[8.5px] text-slate-500 font-normal">({r.membershipType})</span>
                        )}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono whitespace-nowrap">{r.certificateNo || '-'}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono whitespace-nowrap max-w-[95px] truncate print:max-w-[85px] print:truncate" title={r.shareRange || '-'}>
                        {r.shareRange || '-'}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-right font-mono font-bold whitespace-nowrap">{r.shareCount}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-right font-mono text-slate-700 whitespace-nowrap">{fmtCurrency(r.faceValue)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono font-bold text-emerald-800 bg-amber-50/30 whitespace-nowrap">{fmtCurrency(r.shareAmount)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono text-slate-800 whitespace-nowrap">{fmtCurrency(r.currentShareAmount ?? r.shareAmount)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono text-[#7C2418] whitespace-nowrap">{fmtCurrency(r.dividendPayable)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono whitespace-nowrap">{fmtDateCell(r.openingDate)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center text-[9.5px] font-bold whitespace-nowrap" title={statusTitle}>
                        <span className={r.status === 'Active' ? 'text-emerald-700' : 'text-rose-700'}>{r.status || 'Active'}</span>
                        {r.currentStatus && r.currentStatus !== r.status && (
                          <span className="ml-0.5 text-[8.5px] text-slate-600 font-semibold">({r.currentStatus})</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-bold border-t-2 border-slate-900 whitespace-nowrap">
                  <td colSpan={7} className="border border-slate-900 py-1 px-2 text-right">एकूण भाग भांडवल ({filteredRows.length} सभासद):</td>
                  <td className="border border-slate-900 py-1 px-1 text-right font-mono font-bold">{sumCnt.toLocaleString('en-IN')}</td>
                  <td className="border border-slate-900 py-1 px-1"></td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-emerald-900 bg-amber-100/60">₹ {fmtCurrency(sumAmt)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-slate-900">₹ {fmtCurrency(sumCurAmt)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-[#7C2418]">₹ {fmtCurrency(sumDiv)}</td>
                  <td colSpan={2} className="border border-slate-900 py-1 px-1"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        );
      }

      case 'investment': {
        const sumPrin = filteredRows.reduce((s, r) => s + Number(r.principalAmount || 0), 0);
        const sumInt = filteredRows.reduce((s, r) => s + Number(r.accruedInterest || 0), 0);
        const sumMat = filteredRows.reduce((s, r) => s + Number(r.maturityAmount || 0), 0);
        return (
          <div className="overflow-x-auto">
            <table className="cbs-table cbs-single-row-table w-full border-collapse border border-slate-900 text-[10.5px] leading-tight">
              <thead>
                <tr className="bg-slate-100 text-slate-900 font-bold text-center whitespace-nowrap">
                  <th className="border border-slate-900 py-1 px-1 w-[3.5%]">#</th>
                  <th className="border border-slate-900 py-1 px-1.5">गुंतवणूक क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5">जुनी क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">संस्था / बँक नाव</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">योजना</th>
                  <th className="border border-slate-900 py-1 px-1.5">तारीख</th>
                  <th className="border border-slate-900 py-1 px-1">दर %</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right bg-amber-50/70">आरंभिक मुद्दल (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right">साचलेले व्याज (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5">मुदत तारीख</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right">मुदतपूर्ती (₹)</th>
                  <th className="border border-slate-900 py-1 px-1">स्थिती</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r, i) => {
                  const prinVal = Number(r.principalAmount || 0);
                  const bookVal = Number(r.bookValue || 0);
                  const hasDiffBook = Math.abs(bookVal - prinVal) > 0.01;
                  const statusTitle = [
                    r.status,
                    r.currentStatus && r.currentStatus !== r.status ? `सध्या: ${r.currentStatus}` : '',
                    r.exitDate ? `नंतर विल्हेवाट: ${fmtDateCell(r.exitDate)}` : ''
                  ]
                    .filter(Boolean)
                    .join(' | ');
                  return (
                    <tr key={r.id || i} className="hover:bg-amber-50/40 odd:bg-white even:bg-slate-50/35 leading-tight">
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{i + 1}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold whitespace-nowrap">{r.investmentNo}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-semibold text-amber-950 whitespace-nowrap">
                        {r.oldInvestmentNo || '-'}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 font-semibold whitespace-nowrap max-w-[210px] truncate print:max-w-[185px] print:truncate" title={r.institutionName}>
                        {r.institutionName}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 whitespace-nowrap max-w-[150px] truncate print:max-w-[130px] print:truncate" title={r.schemeName}>
                        {r.schemeName}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono whitespace-nowrap">{fmtDateCell(r.investmentDate)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{r.interestRate}%</td>
                      <td
                        className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono font-bold text-amber-950 bg-amber-50/30 whitespace-nowrap"
                        title={hasDiffBook ? `पुस्तक मूल्य: ₹${fmtCurrency(bookVal)}` : undefined}
                      >
                        {fmtCurrency(prinVal)}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono text-[#7C2418] whitespace-nowrap">{fmtCurrency(r.accruedInterest)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono whitespace-nowrap">{fmtDateCell(r.maturityDate)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono whitespace-nowrap">{fmtCurrency(r.maturityAmount)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center text-[9.5px] font-bold whitespace-nowrap" title={statusTitle}>
                        <span>{r.status}</span>
                        {r.currentStatus && r.currentStatus !== r.status && (
                          <span className="ml-0.5 text-[8.5px] text-slate-600 font-semibold">({r.currentStatus})</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-bold border-t-2 border-slate-900 whitespace-nowrap">
                  <td colSpan={7} className="border border-slate-900 py-1 px-2 text-right">एकूण गुंतवणूक आरंभिक शिल्लक ({filteredRows.length}):</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-amber-950 bg-amber-100/60">₹ {fmtCurrency(sumPrin)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-[#7C2418]">₹ {fmtCurrency(sumInt)}</td>
                  <td className="border border-slate-900 py-1 px-1"></td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold">₹ {fmtCurrency(sumMat)}</td>
                  <td className="border border-slate-900 py-1 px-1"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        );
      }

      case 'deadstock': {
        const sumQty = filteredRows.reduce((s, r) => s + (Number(r.quantity) > 0 ? Number(r.quantity) : 1), 0);
        const sumOrig = filteredRows.reduce((s, r) => s + Number(r.originalCost || 0), 0);
        const sumDep = filteredRows.reduce((s, r) => s + Number(r.accumulatedDepreciation || 0), 0);
        const sumWdv = filteredRows.reduce((s, r) => s + Number(r.openingBookValue ?? r.currentBookValue ?? 0), 0);
        return (
          <div className="overflow-x-auto">
            <table className="cbs-table cbs-single-row-table w-full border-collapse border border-slate-900 text-[10.5px] leading-tight">
              <thead>
                <tr className="bg-slate-100 text-slate-900 font-bold text-center whitespace-nowrap">
                  <th className="border border-slate-900 py-1 px-1 w-[4%]">#</th>
                  <th className="border border-slate-900 py-1 px-1.5 font-mono">मालमत्ता कोड</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">मालमत्ता नाव</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">वर्गवारी</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-center">नग</th>
                  <th className="border border-slate-900 py-1 px-1.5">खरेदी तारीख</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right">मूळ किंमत (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right">आरंभिक घसारा (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right bg-amber-50/70">आरंभिक निव्वळ मूल्य / WDV (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">ठिकाण</th>
                  <th className="border border-slate-900 py-1 px-1">स्थिती</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r, i) => {
                  const rowQty = Number(r.quantity) > 0 ? Number(r.quantity) : 1;
                  const obWdv = Number(r.openingBookValue ?? r.currentBookValue ?? 0);
                  const liveWdv = Number(r.liveBookValue ?? obWdv);
                  const hasPostDep = Math.abs(liveWdv - obWdv) > 0.01;
                  const statusTitle = [
                    r.status,
                    r.currentStatus && r.currentStatus !== r.status ? `सध्या: ${r.currentStatus}` : '',
                    r.exitDate ? `नंतर विल्हेवाट: ${fmtDateCell(r.exitDate)}` : ''
                  ]
                    .filter(Boolean)
                    .join(' | ');
                  return (
                    <tr key={r.id || i} className="hover:bg-amber-50/40 odd:bg-white even:bg-slate-50/35 leading-tight">
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{i + 1}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold whitespace-nowrap">{r.assetCode}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 font-semibold whitespace-nowrap max-w-[220px] truncate print:max-w-[190px] print:truncate" title={r.assetName}>
                        {r.assetName}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 whitespace-nowrap max-w-[140px] truncate print:max-w-[120px] print:truncate" title={r.categoryName}>
                        {r.categoryName}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold whitespace-nowrap">{rowQty}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono whitespace-nowrap">{fmtDateCell(r.purchaseDate)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono whitespace-nowrap">{fmtCurrency(r.originalCost)}</td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono text-rose-700 whitespace-nowrap">{fmtCurrency(r.accumulatedDepreciation)}</td>
                      <td
                        className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono font-bold text-amber-950 bg-amber-50/30 whitespace-nowrap"
                        title={hasPostDep ? `सध्याचे मूल्य: ₹${fmtCurrency(liveWdv)}` : undefined}
                      >
                        {fmtCurrency(obWdv)}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1.5 whitespace-nowrap max-w-[120px] truncate print:max-w-[100px] print:truncate" title={r.location || '-'}>
                        {r.location || '-'}
                      </td>
                      <td className="border border-slate-900 py-[1.5px] px-1 text-center text-[9.5px] font-bold whitespace-nowrap" title={statusTitle}>
                        <span>{r.status}</span>
                        {r.currentStatus && r.currentStatus !== r.status && (
                          <span className="ml-0.5 text-[8.5px] text-slate-600 font-semibold">({r.currentStatus})</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-bold border-t-2 border-slate-900 whitespace-nowrap">
                  <td colSpan={4} className="border border-slate-900 py-1 px-2 text-right">एकूण डेडस्टॉक आरंभिक शिल्लक ({filteredRows.length} नोंदी):</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-center font-mono font-bold">{sumQty}</td>
                  <td className="border border-slate-900 py-1 px-1.5"></td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold">₹ {fmtCurrency(sumOrig)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-bold text-rose-800">₹ {fmtCurrency(sumDep)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-amber-950 bg-amber-100/60">₹ {fmtCurrency(sumWdv)}</td>
                  <td colSpan={2} className="border border-slate-900 py-1 px-1"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        );
      }

      case 'cash':
      case 'bank':
      case 'branch-ledger': {
        const sumDr = filteredRows.reduce((s, r) => s + Number(r.debitAmount || 0), 0);
        const sumCr = filteredRows.reduce((s, r) => s + Number(r.creditAmount || 0), 0);
        const diff = sumDr - sumCr;
        return (
          <div className="overflow-x-auto">
            <table className="cbs-table cbs-single-row-table w-full border-collapse border border-slate-900 text-[10.5px] leading-tight">
              <thead>
                <tr className="bg-slate-100 text-slate-900 font-bold text-center whitespace-nowrap">
                  <th className="border border-slate-900 py-1 px-1 w-[4%]">#</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">शाखा</th>
                  <th className="border border-slate-900 py-1 px-1.5">आर्थिक वर्ष</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">खाते गट (Group)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">जी.एल. लेजर नाव</th>
                  <th className="border border-slate-900 py-1 px-1.5">स्वरूप</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right bg-rose-50/50">नावे शिल्लक Dr (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right bg-emerald-50/50">जमा शिल्लक Cr (₹)</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r, i) => (
                  <tr key={r.id || i} className="hover:bg-amber-50/40 odd:bg-white even:bg-slate-50/35 leading-tight">
                    <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{i + 1}</td>
                    <td className="border border-slate-900 py-[1.5px] px-1.5 whitespace-nowrap max-w-[140px] truncate print:max-w-[120px] print:truncate" title={r.branchName}>
                      {r.branchName}
                    </td>
                    <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono whitespace-nowrap">{r.yearCode}</td>
                    <td className="border border-slate-900 py-[1.5px] px-1.5 text-slate-700 whitespace-nowrap max-w-[180px] truncate print:max-w-[155px] print:truncate" title={r.groupName}>
                      {r.groupName}
                    </td>
                    <td className="border border-slate-900 py-[1.5px] px-1.5 font-semibold whitespace-nowrap" title={r.ledgerName}>
                      <div className="flex items-center gap-1 whitespace-nowrap">
                        <span className="truncate max-w-[270px] print:max-w-[240px]">{r.ledgerName}</span>
                        {activeModule === 'branch-ledger' && r.entrySource === 'AutoSync' && (
                          <span className="shrink-0 inline-block px-1 py-0 rounded bg-blue-50 text-blue-800 border border-blue-200 text-[8.5px] font-bold print:hidden">
                            सिंक
                          </span>
                        )}
                        {activeModule === 'branch-ledger' && r.entrySource === 'Manual' && (
                          <span className="shrink-0 inline-block px-1 py-0 rounded bg-amber-50 text-amber-900 border border-amber-300 text-[8.5px] font-bold print:hidden">
                            मॅन्युअल
                          </span>
                        )}
                        {activeModule === 'branch-ledger' && r.entrySource === 'AsOfPnl' && (
                          <span className="shrink-0 inline-block px-1 py-0 rounded bg-purple-50 text-purple-800 border border-purple-200 text-[8.5px] font-bold print:hidden">
                            नफा-तोटा
                          </span>
                        )}
                        {r.isContra && (
                          <span className="shrink-0 inline-block px-1 py-0 rounded bg-indigo-50 text-indigo-800 border border-indigo-300 text-[8.5px] font-bold">
                            विपरीत
                          </span>
                        )}
                        {r.isExcludedIncomeExpense && (
                          <span className="shrink-0 inline-block px-1 py-0 rounded bg-rose-50 text-rose-800 border border-rose-300 text-[8.5px] font-bold">
                            वगळले ({r.rootNature})
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="border border-slate-900 py-[1.5px] px-1.5 text-center text-[9.5px] whitespace-nowrap">{r.nature}</td>
                    <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono font-bold text-rose-800 bg-rose-50/20 whitespace-nowrap">
                      {r.debitAmount > 0 ? fmtCurrency(r.debitAmount) : '-'}
                    </td>
                    <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono font-bold text-emerald-800 bg-emerald-50/20 whitespace-nowrap">
                      {r.creditAmount > 0 ? fmtCurrency(r.creditAmount) : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-bold border-t-2 border-slate-900 whitespace-nowrap">
                  <td colSpan={6} className="border border-slate-900 py-1 px-2 text-right">
                    एकूण बेरीज ({filteredRows.length} लेजर्स)
                    {activeModule === 'branch-ledger'
                      ? ` • तफावत: ₹ ${fmtCurrency(Math.abs(diff))}`
                      : ` • निव्वळ शिल्लक: ₹ ${fmtCurrency(Math.abs(diff))} (${diff < -0.005 ? (activeModule === 'bank' ? 'Cr — जमा / OD' : 'Cr — विपरीत जमा') : 'Dr'})`}
                    :
                  </td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-rose-900 bg-rose-100/60">₹ {fmtCurrency(sumDr)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-emerald-900 bg-emerald-100/60">₹ {fmtCurrency(sumCr)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        );
      }

      case 'customer': {
        const sumDr = filteredRows.reduce((s, r) => s + Number(r.debitAmount || 0), 0);
        const sumCr = filteredRows.reduce((s, r) => s + Number(r.creditAmount || 0), 0);
        const netCr = sumCr - sumDr;
        return (
          <div className="overflow-x-auto">
            <table className="cbs-table cbs-single-row-table w-full border-collapse border border-slate-900 text-[10.5px] leading-tight">
              <thead>
                <tr className="bg-slate-100 text-slate-900 font-bold text-center whitespace-nowrap">
                  <th className="border border-slate-900 py-1 px-1 w-[3.5%]">#</th>
                  <th className="border border-slate-900 py-1 px-1.5 font-mono">CIF क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5">जुना क्र.</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">खातेदाराचे नाव</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">शाखा</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-left">जी.एल. लेजर</th>
                  <th className="border border-slate-900 py-1 px-1.5">स्रोत मॉड्यूल</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right bg-rose-50/50">नावे Dr (₹)</th>
                  <th className="border border-slate-900 py-1 px-1.5 text-right bg-emerald-50/50">जमा Cr (₹)</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r, i) => (
                  <tr
                    key={r.id || i}
                    className={
                      r.isLedgerMatched === false
                        ? 'bg-rose-50/30 hover:bg-rose-50/60 leading-tight'
                        : 'hover:bg-amber-50/40 odd:bg-white even:bg-slate-50/35 leading-tight'
                    }
                  >
                    <td className="border border-slate-900 py-[1.5px] px-1 text-center font-mono whitespace-nowrap">{i + 1}</td>
                    <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-bold text-[#5A1A14] whitespace-nowrap">
                      {r.cifNo || '-'}
                    </td>
                    <td className="border border-slate-900 py-[1.5px] px-1.5 text-center font-mono font-semibold text-amber-950 whitespace-nowrap">
                      {r.legacyCustomerNo || '-'}
                    </td>
                    <td className="border border-slate-900 py-[1.5px] px-1.5 font-semibold whitespace-nowrap max-w-[220px] truncate print:max-w-[195px] print:truncate" title={r.customerName}>
                      {r.customerName}
                    </td>
                    <td className="border border-slate-900 py-[1.5px] px-1.5 whitespace-nowrap max-w-[130px] truncate print:max-w-[110px] print:truncate" title={r.branchName}>
                      {r.branchName}
                    </td>
                    <td className="border border-slate-900 py-[1.5px] px-1.5 whitespace-nowrap" title={r.ledgerName}>
                      <div className="flex items-center gap-1 whitespace-nowrap">
                        <span className="truncate max-w-[185px] print:max-w-[160px]">{r.ledgerName}</span>
                        {r.isLedgerMatched === false && (
                          <span className="shrink-0 inline-block px-1 py-0 rounded bg-rose-100 text-rose-800 border border-rose-300 text-[8.5px] font-bold">
                            GL तफावत
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="border border-slate-900 py-[1.5px] px-1.5 text-center text-[9.5px] font-mono whitespace-nowrap">
                      {r.sourceModule === 'CustomerOpeningBalance' ? 'स्वतंत्र ओपनिंग' : r.sourceModule}
                    </td>
                    <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono font-bold text-rose-800 bg-rose-50/20 whitespace-nowrap">
                      {r.debitAmount > 0 ? fmtCurrency(r.debitAmount) : '-'}
                    </td>
                    <td className="border border-slate-900 py-[1.5px] px-1.5 text-right font-mono font-bold text-emerald-800 bg-emerald-50/20 whitespace-nowrap">
                      {r.creditAmount > 0 ? fmtCurrency(r.creditAmount) : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-bold border-t-2 border-slate-900 whitespace-nowrap">
                  <td colSpan={7} className="border border-slate-900 py-1 px-2 text-right">
                    एकूण खातेदार आरंभिक शिल्लक ({filteredRows.length} नोंदी) • निव्वळ: ₹ {fmtCurrency(Math.abs(netCr))} ({netCr >= 0 ? 'Cr' : 'Dr'}):
                  </td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-rose-900 bg-rose-100/60">₹ {fmtCurrency(sumDr)}</td>
                  <td className="border border-slate-900 py-1 px-1.5 text-right font-mono font-black text-emerald-900 bg-emerald-100/60">₹ {fmtCurrency(sumCr)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        );
      }

      default:
        return null;
    }
  };

  const hasData = activeModule === 'summary'
    ? Boolean(summaryData?.modules?.length)
    : activeModule === 'balance-sheet'
    ? Boolean(bsData)
    : (activeModule !== '' && filteredRows.length > 0);

  const normalizedSigTier: '3-tier' | '4-tier' = signatureTier === '4-tier' ? '4-tier' : '3-tier';

  const generateActiveQuestPdf = useCallback(async () => {
    if (!activeModule || viewMode !== 'pdf') return;
    if (loading) return;

    let endpoint = '/api/ReportPdf/TabularReport';
    let payload: any = null;

    if (activeModule === 'summary') {
      if (!summaryData?.modules?.length) {
        setPdfUrl(null);
        return;
      }
      payload = buildObSummaryTabularPayload({
        sansthaDetail,
        branchName: activeBranchName,
        fyCode: activeFyCode,
        cutoffDisplay: activeCutoffDisplay,
        signatureTier: normalizedSigTier,
        paperPreset,
        summaryData
      });
    } else if (activeModule === 'balance-sheet') {
      if (!bsData) {
        setPdfUrl(null);
        return;
      }
      endpoint = '/api/ReportPdf/BalanceSheet';
      payload = buildObBalanceSheetPdfPayload({
        sansthaDetail,
        branchName: activeBranchName,
        fyCode: activeFyCode,
        toDateIso: activeCutoffDateStr,
        signatureTier: normalizedSigTier,
        paperPreset,
        reportData: bsData
      });
    } else {
      if (!moduleData) {
        setPdfUrl(null);
        return;
      }
      const isFiltered =
        Boolean(selectedFilterId) ||
        Boolean(searchTerm.trim()) ||
        (activeModule === 'pigmy' && selectedAgentId !== 0) ||
        (statusFilter !== 'ALL' && statusFilter !== '');
      payload = buildObModuleTabularPayload({
        moduleKey: activeModule,
        titleMr: moduleData.titleMr || activeMeta?.shortMr || 'आरंभिक शिल्लक अहवाल',
        sansthaDetail,
        branchName: activeBranchName,
        fyCode: activeFyCode,
        cutoffDisplay: activeCutoffDisplay,
        filterLabel: moduleData.filterLabel,
        filterValue: selectedFilterOptionName || undefined,
        agentValue: selectedAgentOptionName || undefined,
        statusFilter,
        signatureTier: normalizedSigTier,
        paperPreset,
        rows: filteredRows,
        totals: moduleData.totals,
        isFiltered
      });
    }

    setPdfLoading(true);
    setPdfError(null);
    try {
      const blob = await postQuestPdfBlob(endpoint, payload, user?.token);
      const nextUrl = URL.createObjectURL(blob);
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
      pdfUrlRef.current = nextUrl;
      setPdfUrl(nextUrl);
    } catch (err: any) {
      console.error('Opening Balance QuestPDF generation failed:', err);
      setPdfError(err?.message || 'QuestPDF आरंभिक शिल्लक अहवाल तयार करताना त्रुटी आली.');
    } finally {
      setPdfLoading(false);
    }
  }, [
    activeModule,
    viewMode,
    loading,
    summaryData,
    bsData,
    moduleData,
    filteredRows,
    sansthaDetail,
    activeBranchName,
    activeFyCode,
    activeCutoffDisplay,
    activeCutoffDateStr,
    normalizedSigTier,
    paperPreset,
    selectedFilterId,
    selectedAgentId,
    selectedFilterOptionName,
    selectedAgentOptionName,
    statusFilter,
    searchTerm,
    activeMeta?.shortMr,
    user?.token
  ]);

  useEffect(() => {
    if (!activeModule || viewMode !== 'pdf' || loading) return;
    const t = setTimeout(() => {
      generateActiveQuestPdf();
    }, 250);
    return () => clearTimeout(t);
  }, [activeModule, viewMode, loading, generateActiveQuestPdf]);

  const handleDownloadPdf = () => {
    if (!pdfUrl || !activeModule) return;
    const tag = activeCutoffDateStr ? `AsOn_${activeCutoffDateStr}` : new Date().toISOString().split('T')[0];
    const a = document.createElement('a');
    a.href = pdfUrl;
    a.download = `OpeningBalance_${activeModule}_${tag}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  useEffect(() => {
    if (!isStandalone) return;
    const label = activeMeta?.shortMr || 'आरंभिक शिल्लक अहवाल';
    document.title = `${label} | SMART BANKING`;
  }, [isStandalone, activeMeta?.shortMr]);

  const openReportInNewTab = useCallback((modKey: ModuleKey, extraStatus?: string) => {
    const qp = new URLSearchParams();
    qp.set('tab', 'opening-balance-report-view');
    qp.set('module', modKey);
    qp.set('branchId', String(branchId));
    if (financialYearId > 0) qp.set('fyId', String(financialYearId));
    if (asOfDate) qp.set('asOfDate', asOfDate);
    qp.set('paper', paperPreset);
    qp.set('sig', signatureTier);
    if (extraStatus && extraStatus !== 'ALL') qp.set('status', extraStatus);
    qp.set('standalone', '1');

    const childWin = openAuthenticatedChildTab(`/?${qp.toString()}`);
    if (!childWin) {
      // Fallback inline if browser popup blocker blocks new tab
      handleModuleSwitch(modKey, extraStatus || 'ALL');
    }
  }, [branchId, financialYearId, asOfDate, paperPreset, signatureTier]);

  const handleCloseStandalone = () => {
    if (isStandalone) {
      window.close();
      setTimeout(() => {
        if (!window.closed) onClose?.();
      }, 150);
      return;
    }
    onClose?.();
  };

  const handleDropdownChange = (val: SelectedReportKey) => {
    if (!val) {
      handleModuleSwitch('');
      return;
    }
    if (!isStandalone) {
      openReportInNewTab(val);
      return;
    }
    handleModuleSwitch(val);
  };

  return (
    <div className={isStandalone ? 'flex flex-col h-screen w-full overflow-hidden bg-gray-200' : 'space-y-2'}>
      {/* Report Selector & Filter Toolbar (Themed gradient in standalone tab, soft warm card in workspace) */}
      <div
        style={isStandalone ? { background: 'var(--cbs-brand-gradient)' } : undefined}
        className={
          isStandalone
            ? 'px-2.5 py-1.5 text-white shadow-md shrink-0 z-10 no-print'
            : 'bg-white/95 border border-amber-200/90 border-b-2 border-b-[#B44814] rounded-xl px-3 py-2 shadow-2xs no-print'
        }
      >
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {/* Primary Report Type Dropdown */}
          <div className={
            isStandalone
              ? 'flex items-center gap-1 bg-white text-slate-900 border border-white/60 rounded px-1.5 py-0.5 shadow-2xs'
              : 'flex items-center gap-1.5 bg-[#FFF8F1] border-2 border-[#B44814]/70 rounded-lg px-2 py-1 shadow-2xs'
          }>
            <FileBarChart2 size={13} className="text-[#7C2418] shrink-0" />
            <label htmlFor="ob-report-select" className="text-[10.5px] font-extrabold text-[#5A1A14] whitespace-nowrap">
              अहवाल:
            </label>
            <select
              id="ob-report-select"
              value={activeModule}
              onChange={(e) => handleDropdownChange(e.target.value as SelectedReportKey)}
              className="h-5 text-[11px] border-none bg-transparent focus:ring-0 p-0 pr-4 text-[#4A1410] font-bold cursor-pointer min-w-[200px] sm:min-w-[250px]"
            >
              <option value="">-- आरंभिक शिल्लक अहवाल निवडा (New Tab) --</option>
              {MODULE_META.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.dropdownLabel}
                </option>
              ))}
            </select>
          </div>

          {/* Branch Selector */}
          {branches.length > 0 && (
            <div className={isStandalone ? 'flex items-center gap-1 bg-white text-slate-900 border border-white/60 rounded px-1.5 py-0.5' : 'flex items-center gap-1 bg-slate-50 border border-slate-300 rounded-md px-2 py-1'}>
              <Building2 size={12} className="text-slate-500 shrink-0" />
              <label className="text-[10.5px] text-slate-600 font-semibold whitespace-nowrap">शाखा:</label>
              <select
                value={branchId}
                onChange={(e) => setBranchId(parseInt(e.target.value, 10))}
                disabled={!isHOUser}
                className="h-5 text-[11px] border-none bg-transparent focus:ring-0 p-0 text-slate-800 font-semibold cursor-pointer max-w-[140px] disabled:text-slate-500"
              >
                {isHOUser && <option value={0}>सर्व शाखा (All)</option>}
                {(isHOUser ? branches : branches.filter((b) => Number(b.branchID) === (user?.branchID || branchId))).map((b) => (
                  <option key={b.branchID} value={b.branchID}>{b.branchName}</option>
                ))}
              </select>
            </div>
          )}

          {/* Financial Year Selector */}
          {financialYears.length > 0 && (
            <div className={isStandalone ? 'flex items-center gap-1 bg-white text-slate-900 border border-white/60 rounded px-1.5 py-0.5' : 'flex items-center gap-1 bg-slate-50 border border-slate-300 rounded-md px-2 py-1'}>
              <Calendar size={12} className="text-slate-500 shrink-0" />
              <label className="text-[10.5px] text-slate-600 font-semibold whitespace-nowrap">आ.व.:</label>
              <select
                value={financialYearId}
                onChange={(e) => {
                  setFinancialYearId(parseInt(e.target.value, 10));
                  setAsOfDate('');
                }}
                className="h-5 text-[11px] border-none bg-transparent focus:ring-0 p-0 text-slate-800 font-bold cursor-pointer"
              >
                {financialYears.map((fy) => (
                  <option key={fy.financialYearID} value={fy.financialYearID}>
                    {fy.yearCode}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Optional Custom Opening As-Of Date (supports mid-year e.g. 30/06/2025 or 31/03/2027) */}
          <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded-md px-2 py-0.5" title="रिकामी ठेवल्यास निवडलेल्या आर्थिक वर्षाची मूळ ओपनिंग तारीख आपोआप वापरली जाते">
            <label className="text-[10.5px] text-slate-600 font-semibold whitespace-nowrap">अखेर तारीख:</label>
            <CbsDateInput
              maxToday
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              className="h-5 text-[11px] border-none bg-transparent focus:ring-0 p-0 text-slate-800 font-bold w-[96px]"
            />
            {asOfDate ? (
              <button
                type="button"
                onClick={() => setAsOfDate('')}
                className="text-[10px] text-slate-500 hover:text-rose-700 font-bold cursor-pointer px-0.5"
                title="मूळ ओपनिंग तारखेवर परत जा"
              >
                ✕
              </button>
            ) : activeCutoffDisplay ? (
              <span className="text-[10px] font-bold text-[#7C2418] bg-amber-100/80 border border-amber-300/80 rounded px-1.5 py-0.5 whitespace-nowrap">
                प्रभावी: {activeCutoffDisplay} अखेर
              </span>
            ) : null}
          </div>

          {/* Dynamic Scheme / Agent / Group / Ledger Filter */}
          {activeModule !== '' && activeModule !== 'summary' && activeModule !== 'balance-sheet' && moduleData && moduleData.filterOptions?.length > 0 && (
            <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded-md px-2 py-1">
              <label className="text-[10.5px] text-slate-600 font-semibold whitespace-nowrap">{moduleData.filterLabel}:</label>
              <select
                value={selectedFilterId}
                onChange={(e) => setSelectedFilterId(parseInt(e.target.value, 10))}
                className="h-5 text-[11px] border-none bg-transparent focus:ring-0 p-0 text-slate-900 font-bold cursor-pointer min-w-[170px] max-w-[270px]"
              >
                <option value={0}>सर्व ({moduleData.filterOptions.reduce((s, o) => s + o.count, 0)})</option>
                {moduleData.filterOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.name} ({opt.count})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Secondary Agent Filter for Pigmy OB */}
          {activeModule === 'pigmy' && moduleData && moduleData.agentOptions && moduleData.agentOptions.length > 0 && (
            <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded-md px-2 py-1">
              <label className="text-[10.5px] text-slate-600 font-semibold whitespace-nowrap">एजंट:</label>
              <select
                value={selectedAgentId}
                onChange={(e) => setSelectedAgentId(parseInt(e.target.value, 10))}
                className="h-5 text-[11px] border-none bg-transparent focus:ring-0 p-0 text-slate-900 font-bold cursor-pointer min-w-[130px] max-w-[220px]"
              >
                <option value={0}>सर्व ({moduleData.agentOptions.reduce((s, o) => s + o.count, 0)})</option>
                {moduleData.agentOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.name} ({opt.count})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Status Filter */}
          {activeMeta?.hasStatus && (
            <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded-md px-2 py-1">
              <label className="text-[10.5px] text-slate-600 font-semibold whitespace-nowrap">
                {activeModule === 'branch-ledger'
                  ? 'लेजर प्रकार:'
                  : activeModule === 'customer'
                  ? 'स्रोत / स्थिती:'
                  : 'स्थिती:'}
              </label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-5 text-[11px] border-none bg-transparent focus:ring-0 p-0 text-slate-800 font-semibold cursor-pointer"
              >
                {activeModule === 'branch-ledger' ? (
                  <>
                    <option value="ALL">सर्व लेजर्स</option>
                    <option value="Manual">फक्त मॅन्युअल / ताळेबंद</option>
                    <option value="AutoSync">फक्त सिंक (Sub-Ledger)</option>
                    <option value="Contra">विपरीत / उत्पन्न-खर्च (Contra)</option>
                  </>
                ) : activeModule === 'customer' ? (
                  <>
                    <option value="ALL">स्वतंत्र खातेदार ओपनिंग (डीफॉल्ट)</option>
                    <option value="CR">फक्त जमा / देणे (Cr)</option>
                    <option value="DR">फक्त नावे / येणे (Dr)</option>
                    <option value="MISMATCH">GL तफावत असलेले लेजर्स</option>
                    <option value="INCLUDE_SYNCED">सर्व स्रोत (Saving/FD/RD सह)</option>
                  </>
                ) : (
                  <>
                    <option value="ALL">सर्व</option>
                    <option value="Active">Active</option>
                    {activeModule !== 'loan' && activeModule !== 'share' && <option value="Matured">Matured</option>}
                    <option value="Closed">{activeModule === 'loan' ? 'Closed / OTS' : 'Closed'}</option>
                  </>
                )}
              </select>
            </div>
          )}

          {/* Quick Search */}
          {activeModule !== '' && activeModule !== 'summary' && activeModule !== 'balance-sheet' && (
            <div className="relative w-40 sm:w-48">
              <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="नाव / क्र. / CIF शोधा..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-6 pr-2 py-1 h-7 border border-slate-300 rounded-md text-[11px] focus:outline-none focus:border-[#B44814] bg-white"
              />
            </div>
          )}

          {/* Right-side compact utility actions */}
          <div className="flex items-center gap-1.5 ml-auto flex-wrap">
            {/* Paper Preset (QuestPDF) */}
            {activeModule && (
              <select
                value={paperPreset}
                onChange={(e) => setPaperPreset(e.target.value as CbsPaperPreset)}
                className="h-7 bg-slate-50 border border-slate-300 rounded-md px-1.5 text-[11px] font-semibold text-slate-800 cursor-pointer"
                title="QuestPDF कागद आकार"
              >
                <option value="a4-landscape">A4 आडवे</option>
                <option value="legal-landscape">Legal आडवे</option>
                <option value="a4-portrait">A4 उभे</option>
                <option value="legal-portrait">Legal उभे</option>
              </select>
            )}

            {/* Signature Tier */}
            <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded-md px-2 py-1">
              <label className="text-[10.5px] text-slate-600 font-semibold whitespace-nowrap">स्वाक्षरी:</label>
              <select
                value={signatureTier}
                onChange={(e) => setSignatureTier(e.target.value as CbsSignatureTier)}
                className="h-5 text-[11px] border-none bg-transparent focus:ring-0 p-0 text-slate-800 font-semibold cursor-pointer"
              >
                <option value="3-tier">३-स्तरीय</option>
                <option value="4-tier">४-स्तरीय</option>
              </select>
            </div>

            {/* PDF / Interactive Toggle */}
            {activeModule && (
              <button
                type="button"
                onClick={() => setViewMode((m) => (m === 'pdf' ? 'interactive' : 'pdf'))}
                className={`h-7 px-2.5 rounded-md text-[11px] font-bold border flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                  viewMode === 'pdf'
                    ? 'bg-amber-50 hover:bg-amber-100 text-[#7C2418] border-amber-300'
                    : 'bg-[#7C2418] hover:bg-[#5A1A14] text-white border-[#7C2418]'
                }`}
                title={viewMode === 'pdf' ? 'ड्रिल-डाउन, GL फिल्टर व ऑडिट बटणांसाठी इंटरअ‍ॅक्टिव्ह यादी' : 'QuestPDF प्रिंट प्रिव्ह्यू पहा'}
              >
                {viewMode === 'pdf' ? <Table2 size={12} /> : <FileText size={12} />}
                <span>{viewMode === 'pdf' ? 'इंटरअ‍ॅक्टिव्ह यादी' : 'PDF पहा'}</span>
              </button>
            )}

            {/* Current Report Excel */}
            {activeModule && viewMode === 'pdf' && (
              <button
                type="button"
                onClick={handleExportCurrentExcel}
                disabled={!hasData || loading}
                className="h-7 bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-45 whitespace-nowrap"
                title="सध्याचा अहवाल Excel मध्ये डाउनलोड करा"
              >
                <FileSpreadsheet size={12} />
                <span>एक्सेल</span>
              </button>
            )}

            {/* QuestPDF Download */}
            {activeModule && viewMode === 'pdf' && (
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={!pdfUrl || loading || pdfLoading}
                className="h-7 bg-[#7C2418] hover:bg-[#5A1A14] text-white px-2.5 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-45 whitespace-nowrap"
                title="QuestPDF डाउनलोड करा"
              >
                <Download size={12} />
                <span>PDF डाउनलोड</span>
              </button>
            )}

            {/* Multi-Sheet All Modules Excel Export */}
            <button
              type="button"
              onClick={handleExportAllModulesWorkbook}
              disabled={exportingAll}
              title="सर्व १२ मॉड्यूल्सचे एकत्रित Multi-Sheet Excel डाउनलोड करा"
              className="h-7 bg-emerald-700 hover:bg-emerald-800 text-white px-2.5 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <FileSpreadsheet size={12} />
              <span>{exportingAll ? 'तयार होत आहे...' : 'सर्व मॉड्यूल्स Excel'}</span>
            </button>

            {/* Refresh */}
            <button
              type="button"
              onClick={handleRefreshCurrent}
              disabled={loading || pdfLoading || !activeModule}
              className={
                isStandalone
                  ? 'h-6 w-6 rounded bg-white/20 hover:bg-white/30 text-white border border-white/40 flex items-center justify-center cursor-pointer disabled:opacity-40'
                  : 'h-7 bg-slate-100 hover:bg-slate-200 text-slate-700 px-2 rounded-md border border-slate-300 flex items-center cursor-pointer disabled:opacity-40'
              }
              title="निवडलेला अहवाल रिफ्रेश करा"
            >
              <RefreshCw size={12} className={(loading || pdfLoading) ? 'animate-spin' : ''} />
            </button>

            {/* Close button in Standalone Tab */}
            {isStandalone && (
              <button
                type="button"
                onClick={handleCloseStandalone}
                className="h-6 w-6 rounded bg-white/20 hover:bg-white/30 text-white flex items-center justify-center cursor-pointer shrink-0"
                title="टॅब बंद करा"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 14 Compact Report Launcher Cards when no report is active (Workspace mode — click opens New Tab!) */}
      {!activeModule ? (
        <div className={isStandalone ? 'p-4 flex-1 overflow-auto bg-slate-50' : 'bg-[#FFFBF7] border border-amber-200/90 rounded-xl p-4 shadow-2xs space-y-3'}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-[#5A1A14] flex items-center gap-1.5">
                <FileBarChart2 size={16} className="text-[#B44814]" />
                <span>आरंभिक शिल्लक अहवाल केंद्र (QuestPDF — New Tab)</span>
              </h3>
              <p className="text-[11px] text-[#7C2418]/80">
                कोणत्याही अहवालावर क्लिक करा — तो थेट <strong>नवीन टॅबवर</strong> फुल-स्क्रीन सिंगल-लाइन QuestPDF मध्ये उघडेल (शाखा, आ.व., तारीख व कागद आकार आपोआप लागू होतात).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
            {MODULE_META.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => openReportInNewTab(m.key)}
                className="group text-left bg-white hover:bg-[#FFF8F1] border border-amber-200 hover:border-[#B44814] rounded-lg px-3 py-2.5 shadow-2xs transition-all cursor-pointer flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-[11.5px] font-bold text-[#4A1410] group-hover:text-[#7C2418] truncate">
                    {m.shortMr}
                  </div>
                  <div className="text-[10px] text-slate-500 truncate mt-0.5">
                    {m.dropdownLabel}
                  </div>
                </div>
                <span className="w-6 h-6 rounded bg-amber-50 group-hover:bg-[#B44814] text-[#7C2418] group-hover:text-white border border-amber-200 group-hover:border-[#B44814] flex items-center justify-center shrink-0 transition-colors">
                  <ExternalLink size={12} />
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : viewMode === 'pdf' ? (
        <div className={
          isStandalone
            ? 'relative flex-1 w-full overflow-hidden bg-gray-300'
            : 'relative w-full h-[calc(100vh-235px)] min-h-[560px] rounded-xl overflow-hidden border border-amber-200 bg-gray-300 shadow-xs'
        }>
          {(loading || pdfLoading) && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-white/75 backdrop-blur-[1px]">
              <div
                className="w-9 h-9 rounded-full border-4 border-gray-200 animate-spin mb-2"
                style={{ borderTopColor: 'var(--color-primary)' }}
              />
              <span className="text-xs font-bold text-gray-800">
                {loading ? 'आरंभिक शिल्लक माहिती लोड होत आहे...' : 'QuestPDF अहवाल तयार होत आहे...'}
              </span>
            </div>
          )}

          {pdfError && !loading && !pdfLoading && (
            <div className="p-6 flex items-center justify-center h-full">
              <div className="bg-white border border-red-200 rounded-lg shadow px-5 py-4 max-w-md text-center space-y-2">
                <div className="text-sm font-bold text-red-700">अहवाल लोड होऊ शकला नाही</div>
                <div className="text-xs text-gray-700">{pdfError}</div>
                <button
                  type="button"
                  onClick={generateActiveQuestPdf}
                  className="px-3 py-1 rounded text-xs font-bold text-white cursor-pointer"
                  style={{ background: 'var(--color-primary)' }}
                >
                  पुन्हा प्रयत्न करा
                </button>
              </div>
            </div>
          )}

          {!pdfError && pdfUrl && (
            <iframe
              src={`${pdfUrl}#zoom=100`}
              title={reportTitle}
              className="w-full h-full border-0 bg-gray-200"
            />
          )}

          {!pdfError && !pdfUrl && !loading && !pdfLoading && (
            <div className="flex items-center justify-center h-full text-xs font-semibold text-gray-600 bg-white">
              या मॉड्यूलसाठी निवडलेल्या निकषांनुसार कोणतीही आरंभिक शिल्लक नोंद आढळली नाही.
            </div>
          )}
        </div>
      ) : activeModule === 'balance-sheet' ? (
        <div className={isStandalone ? 'flex-1 overflow-auto bg-slate-50 p-2' : ''}>
          <BalanceSheet
            openingOnly={true}
            embedded={true}
            branchIdOverride={branchId}
            financialYearIdOverride={financialYearId > 0 ? financialYearId : undefined}
            asOfDateOverride={asOfDate || undefined}
            signatureTierOverride={signatureTier === '4-tier' ? '4-tier' : '3-tier'}
            refreshToken={bsRefreshToken}
            sansthaDetailOverride={sansthaDetail}
            branchesOverride={branches}
          />
        </div>
      ) : (
        <div className={isStandalone ? 'flex-1 overflow-auto bg-slate-50 p-2' : ''}>
          {/* Printable CBS Report Layout */}
          <CbsReportLayout
            defaultPaperSize={paperSize}
            allowPaperSizeToggle={true}
            reportTitle={reportTitle}
            reportSubtitle={reportSubtitle}
            periodLabel="दिनांक:"
            periodText={periodText}
            branchName={activeBranchName}
            sansthaInfo={sansthaDetail}
            summaryBanner={renderSummaryBanner()}
            signatureTier={signatureTier}
            signatureTitles={signatureTitles}
            onExportExcel={handleExportCurrentExcel}
            isLoading={loading}
            hasData={hasData}
            preparedBy={user?.username || 'Admin'}
            emptyState={
              <div className="py-12 text-center text-slate-500 font-medium border border-dashed border-slate-300 rounded bg-white">
                <p className="text-xs font-bold text-slate-700">या मॉड्यूलसाठी निवडलेल्या निकषांनुसार कोणतीही आरंभिक शिल्लक नोंद आढळली नाही.</p>
              </div>
            }
          >
            {renderModuleTable()}
          </CbsReportLayout>
        </div>
      )}
    </div>
  );
};

export default OpeningBalanceReportsMaster;
