import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import axios from 'axios';
import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';
import { Settings, X } from 'lucide-react';
import SearchableSelect from './SearchableSelect';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import CbsDateInput from './common/CbsDateInput';
import {
  CbsPaperPreset,
  UnauthorizedPdfError,
  buildCleanAddressLine,
  formatDateDmy,
  parsePaperPreset,
  postQuestPdfBlob
} from '../utils/cbsPdfReportUtils';
import { getBusinessDateStr } from '../utils/businessDateUtils';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';

interface AuditCategory {
  code: string;
  name: string;
  group: string;
}

interface SavedMapping {
  auditLedgerMappingID: number;
  categoryCode: string;
  categoryName: string;
  ledgerID: number;
  ledgerName: string;
}

interface LedgerOption {
  ledgerID: number;
  ledgerName: string;
  groupName: string;
  openingBalance: number;
  openingBalanceType: string;
}

interface BreakdownLedger {
  ledgerID: number;
  ledgerName: string;
  amount: number;
}

interface OwnedFundsResponse {
  branchID: number;
  branchName: string;
  sansthaName: string;
  sansthaAddress: string;
  registrationNo: string;
  asOnDate: string;
  paidUpCapital: number;
  shareReserve: number;
  totalPartA: number;
  statutoryReserve: number;
  buildingFund: number;
  dividendEqFund: number;
  invDeprFund: number;
  standardAssetProvision: number;
  otherFreeReserves: number;
  totalPartB: number;
  accumulatedLoss: number;
  npaProvShortfall: number;
  overdueIntProvShortfall: number;
  unmadeExpenseProvisions: number;
  totalPartC: number;
  netOwnedFunds: number;
  shareFaceValue?: number;
  totalShareCount?: number;
  intrinsicShareValue?: number;
  refundableShareValue?: number;
  isShareValueBelowFaceValue?: boolean;
  breakdown?: Record<string, BreakdownLedger[]>;
}

const getDefaultBusinessDate = () => {
  try {
    const stored = localStorage.getItem('businessDate');
    if (stored && /^\d{4}-\d{2}-\d{2}/.test(stored)) return stored.slice(0, 10);
  } catch {
    // ignore storage errors
  }
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const formatInr = (val: number | undefined | null) => {
  const num = Number(val || 0);
  return num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const toMarathiDigits = (val: string | number | null | undefined, enabled: boolean): string => {
  const s = val === null || val === undefined ? '' : String(val);
  if (!enabled) return s;
  return s.replace(/[0-9]/g, (d) => String.fromCharCode(0x0966 + Number(d)));
};

export default function CoOpAuditComplianceMaster({
  onClose,
  initialReportType
}: {
  onClose?: () => void;
  initialReportType?: 'swanidhi' | 'cd-ratio';
} = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);

  const [branches, setBranches] = useState<Array<{ branchID: number; branchCode?: string; branchName: string }>>([]);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    effectiveBranch === null || effectiveBranch === 'all' ? 'all' : String(effectiveBranch)
  );
  const [asOnDate, setAsOnDate] = useState<string>(() => {
    const biz = getBusinessDateStr(user?.businessDate);
    return biz || getDefaultBusinessDate();
  });
  const [reportType, setReportType] = useState<'swanidhi' | 'cd-ratio'>(() => {
    if (initialReportType === 'cd-ratio' || initialReportType === 'swanidhi') return initialReportType;
    try {
      const q = new URLSearchParams(window.location.search).get('reportType');
      if (q === 'cd-ratio') return 'cd-ratio';
      if (q === 'swanidhi') return 'swanidhi';
    } catch {
      // ignore URL errors
    }
    return 'swanidhi';
  });
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-portrait');
  const [marathiDigits, setMarathiDigits] = useState<boolean>(true);
  const [loading, setLoading] = useState(true);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const pdfBlobUrlRef = useRef<string | null>(null);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (pdfBlobUrlRef.current) {
        URL.revokeObjectURL(pdfBlobUrlRef.current);
        pdfBlobUrlRef.current = null;
      }
    };
  }, []);

  // Clean Modal (Keep main report screen clutter-free)
  const [showMappingModal, setShowMappingModal] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(false);

  // Mapping State
  const [categories, setCategories] = useState<AuditCategory[]>([]);
  const [savedMappings, setSavedMappings] = useState<Record<string, number[]>>({});
  const [allLedgers, setAllLedgers] = useState<LedgerOption[]>([]);
  const [mappingSearchTerm, setMappingSearchTerm] = useState('');
  const [savingMappings, setSavingMappings] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState('');

  // Report Data
  const [ownedFundsData, setOwnedFundsData] = useState<OwnedFundsResponse | null>(null);
  const [cdRatioData, setCdRatioData] = useState<any>(null);

  useEffect(() => {
    if (initialReportType === 'cd-ratio' || initialReportType === 'swanidhi') {
      setReportType(initialReportType);
    }
  }, [initialReportType]);

  useEffect(() => {
    document.title =
      reportType === 'cd-ratio'
        ? 'सी.डी. रेशो व उपलब्ध निधी अहवाल | SMART BANKING'
        : 'पोटनियम स्वनिधी व कर्जमर्यादा अहवाल | SMART BANKING';
  }, [reportType]);

  useEffect(() => {
    axios.get('/api/Branches')
      .then(res => {
        if (isMountedRef.current) setBranches(Array.isArray(res.data) ? res.data : []);
      })
      .catch(() => {
        if (isMountedRef.current) setBranches([]);
      });

    axios.get('/api/SansthaDetails')
      .then(res => {
        if (!isMountedRef.current) return;
        if (Array.isArray(res.data) && res.data.length > 0) setSansthaDetail(res.data[0]);
        else if (res.data && typeof res.data === 'object') setSansthaDetail(res.data);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!isHOUser && lockedBranchId) {
      setSelectedBranchId(String(lockedBranchId));
    } else if (globalBranchId !== undefined && globalBranchId !== null && globalBranchId !== '') {
      setSelectedBranchId(globalBranchId === 'all' ? 'all' : String(globalBranchId));
    }
  }, [globalBranchId, isHOUser, lockedBranchId]);

  const queryParams = useMemo(() => {
    const resolved = !isHOUser && lockedBranchId
      ? lockedBranchId
      : (selectedBranchId && selectedBranchId !== 'all' ? Number(selectedBranchId) : undefined);
    const params: Record<string, any> = {};
    if (resolved && resolved > 0) params.branchId = resolved;
    if (asOnDate) params.asOnDate = asOnDate;
    return params;
  }, [selectedBranchId, isHOUser, lockedBranchId, asOnDate]);

  useEffect(() => {
    loadData();
  }, [queryParams]);

  const loadData = async () => {
    setLoading(true);
    try {
      await Promise.all([fetchMappings(), fetchOwnedFunds(), fetchCdRatio()]);
    } catch (err) {
      console.error('Error loading Sahakar Audit data:', err);
    } finally {
      if (isMountedRef.current) setLoading(false);
    }
  };

  const fetchMappings = async () => {
    try {
      const res = await axios.get('/api/AuditCompliance/Mappings');
      if (!isMountedRef.current) return;
      setCategories(res.data.categories || []);
      setAllLedgers(res.data.allLedgers || []);
      const mappingMap: Record<string, number[]> = {};
      (res.data.savedMappings || []).forEach((m: SavedMapping) => {
        if (!m.categoryCode || !m.ledgerID) return;
        if (!mappingMap[m.categoryCode]) mappingMap[m.categoryCode] = [];
        if (!mappingMap[m.categoryCode].includes(m.ledgerID)) {
          mappingMap[m.categoryCode].push(m.ledgerID);
        }
      });
      setSavedMappings(mappingMap);
    } catch (err) {
      console.error('Error fetching mappings:', err);
    }
  };

  const fetchOwnedFunds = async () => {
    try {
      const res = await axios.get('/api/AuditCompliance/OwnedFunds', { params: queryParams });
      if (isMountedRef.current) setOwnedFundsData(res.data);
    } catch (err) {
      console.error('Error fetching owned funds:', err);
    }
  };

  const fetchCdRatio = async () => {
    try {
      const res = await axios.get('/api/AuditCompliance/CdRatio', { params: queryParams });
      if (isMountedRef.current) setCdRatioData(res.data);
    } catch (err) {
      console.error('Error fetching CD ratio:', err);
    }
  };

  const handleAddLedgerToCategory = (categoryCode: string, ledgerId: number) => {
    if (!ledgerId || ledgerId <= 0) return;
    setSavedMappings(prev => {
      const existing = prev[categoryCode] || [];
      if (existing.includes(ledgerId)) return prev;
      return { ...prev, [categoryCode]: [...existing, ledgerId] };
    });
  };

  const handleRemoveLedgerFromCategory = (categoryCode: string, ledgerId: number) => {
    setSavedMappings(prev => ({
      ...prev,
      [categoryCode]: (prev[categoryCode] || []).filter(id => id !== ledgerId)
    }));
  };

  const handleSaveMappings = async () => {
    setSavingMappings(true);
    try {
      const payload: Array<{ categoryCode: string; categoryName: string; ledgerID: number }> = [];
      Object.keys(savedMappings).forEach(catCode => {
        const catObj = categories.find(c => c.code === catCode);
        (savedMappings[catCode] || []).forEach(lId => {
          if (lId > 0) {
            payload.push({
              categoryCode: catCode,
              categoryName: catObj?.name || catCode,
              ledgerID: lId
            });
          }
        });
      });

      await axios.post('/api/AuditCompliance/Mappings', payload);
      setSaveSuccess('✅ लेजर मॅपिंग यशस्वीरीत्या सेव्ह झाले!');
      setTimeout(() => setSaveSuccess(''), 3000);
      await loadData();
      setShowMappingModal(false);
    } catch (err: any) {
      console.error('Error saving mappings:', err);
      const serverMsg = err?.response?.data?.message || err?.response?.data?.Message;
      alert(serverMsg || 'लेजर मॅपिंग सेव्ह करताना त्रुटी आली.');
    } finally {
      setSavingMappings(false);
    }
  };

  const SWANIDHI_ONLY_CODES = useMemo(() => new Set([
    'SHARE_CAPITAL',
    'SHARE_RESERVE',
    'STATUTORY_RESERVE',
    'BUILDING_FUND',
    'DIVIDEND_EQ_FUND',
    'INVESTMENT_DEPR_FUND',
    'STANDARD_ASSET_PROVISION',
    'OTHER_FREE_RESERVES',
    'ACCUMULATED_LOSS',
    'NPA_PROV_SHORTFALL',
    'OVERDUE_INT_PROV_SHORTFALL',
    'UNMADE_EXPENSE_PROVISIONS'
  ]), []);

  const CD_RATIO_EXTRA_CODES = useMemo(() => new Set([
    'CURRENT_YEAR_PROFIT',
    'OTHER_SOCIETY_SHARES_INV',
    'FIXED_ASSETS',
    'RESERVE_FUND_INVESTMENTS'
  ]), []);

  const activeMappingCodeSet = reportType === 'cd-ratio' ? CD_RATIO_EXTRA_CODES : SWANIDHI_ONLY_CODES;

  const handleAutoSuggest = async () => {
    try {
      let res;
      try {
        res = await axios.get('/api/AuditCompliance/AutoSuggestMappings');
      } catch {
        res = await axios.post('/api/AuditCompliance/AutoSuggestMappings');
      }
      const next: Record<string, number[]> = { ...savedMappings };
      (res.data || []).forEach((item: any) => {
        if (!item.categoryCode || !item.ledgerID) return;
        if (!activeMappingCodeSet.has(item.categoryCode)) return;
        const curr = next[item.categoryCode] ? [...next[item.categoryCode]] : [];
        if (!curr.includes(item.ledgerID)) curr.push(item.ledgerID);
        next[item.categoryCode] = curr;
      });
      setSavedMappings(next);
      setSaveSuccess('✨ ऑटो-मॅपिंग सुचवले आहे. कृपया तपासून सेव्ह करा.');
      setTimeout(() => setSaveSuccess(''), 4000);
    } catch (err) {
      console.error('Error auto-suggesting mappings:', err);
    }
  };

  const ledgerById = useMemo(() => {
    const map = new Map<number, LedgerOption>();
    allLedgers.forEach(l => map.set(l.ledgerID, l));
    return map;
  }, [allLedgers]);

  const ledgerOptions = useMemo(() => [
    { value: 0, label: '-- लेजर निवडा व जोडा --' },
    ...allLedgers.map(l => ({
      value: l.ledgerID,
      label: `${l.ledgerName} (${l.groupName}) - ₹${(l.openingBalance || 0).toLocaleString('en-IN')}`
    }))
  ], [allLedgers]);

  const filteredCategories = useMemo(() => {
    const scoped = categories.filter(c => activeMappingCodeSet.has(c.code));
    if (!mappingSearchTerm.trim()) return scoped;
    const term = mappingSearchTerm.toLowerCase();
    return scoped.filter(c =>
      c.name.toLowerCase().includes(term) ||
      c.code.toLowerCase().includes(term) ||
      c.group.toLowerCase().includes(term)
    );
  }, [categories, mappingSearchTerm, activeMappingCodeSet]);

  // SSOT Swanidhi Calculation
  const computed = useMemo(() => {
    const d = ownedFundsData;
    const paidUpCapital = Number(d?.paidUpCapital || 0);
    const shareReserve = Number(d?.shareReserve || 0);
    const totalA = Math.round((paidUpCapital + shareReserve) * 100) / 100;

    const statutoryReserve = Number(d?.statutoryReserve || 0);
    const buildingFund = Number(d?.buildingFund || 0);
    const dividendEqFund = Number(d?.dividendEqFund || 0);
    const invDeprFund = Number(d?.invDeprFund || 0);
    const standardAssetProvision = Number(d?.standardAssetProvision || 0);
    const otherFreeReserves = Number(d?.otherFreeReserves || 0);
    const totalB = Math.round(
      (statutoryReserve + buildingFund + dividendEqFund + invDeprFund + standardAssetProvision + otherFreeReserves) * 100
    ) / 100;

    const accumulatedLoss = Number(d?.accumulatedLoss || 0);
    const npaShortfall = Number(d?.npaProvShortfall || 0);
    const overdueIntShortfall = Number(d?.overdueIntProvShortfall || 0);
    const unmadeExpenseProv = Number(d?.unmadeExpenseProvisions || 0);

    const totalC = Math.round((accumulatedLoss + npaShortfall + overdueIntShortfall + unmadeExpenseProv) * 100) / 100;
    const netSwanidhi = Math.round((totalA + totalB - totalC) * 100) / 100;

    return {
      paidUpCapital,
      shareReserve,
      totalA,
      statutoryReserve,
      buildingFund,
      dividendEqFund,
      invDeprFund,
      standardAssetProvision,
      otherFreeReserves,
      totalB,
      accumulatedLoss,
      npaShortfall,
      overdueIntShortfall,
      unmadeExpenseProv,
      totalC,
      netSwanidhi
    };
  }, [ownedFundsData]);

  // Official Maharashtra Co-op Audit C.D. Ratio Formula:
  // C.D. Ratio (%) = ((Total Loans - Available Owned Funds for Loans) / Total Deposits) * 100
  const computedCd = useMemo(() => {
    const cd = cdRatioData || {};
    const currentYearProfit = Number(cd.currentYearProfit || 0);
    const totalBWithProfit = Math.round((computed.totalB + currentYearProfit) * 100) / 100;
    const otherSocietySharesInv = Number(cd.otherSocietySharesInv || 0);
    const fixedAssets = Number(cd.fixedAssets || 0);
    const reserveFundInvestments = Number(cd.reserveFundInvestments || 0);
    const totalCForCd = Math.round((computed.totalC + otherSocietySharesInv + fixedAssets + reserveFundInvestments) * 100) / 100;
    const availableSwanidhi = Math.round((computed.totalA + totalBWithProfit - totalCForCd) * 100) / 100;

    const totalLoans = Number(cd.totalLoans || 0);
    const netLoansFundedByDeposits = Math.round((totalLoans - availableSwanidhi) * 100) / 100;
    const effectiveNetLoans = Math.max(0, netLoansFundedByDeposits);

    const savingDeposits = Number(cd.savingDeposits || 0);
    const fdDeposits = Number(cd.fdDeposits || 0);
    const rdDeposits = Number(cd.rdDeposits || 0);
    const pigmyDeposits = Number(cd.pigmyDeposits || 0);
    const totalDeposits = Number(cd.totalDeposits ?? (savingDeposits + fdDeposits + rdDeposits + pigmyDeposits));

    const cdRatioPercent = totalDeposits > 0 ? Math.round((effectiveNetLoans / totalDeposits) * 10000) / 100 : 0;
    const grossCdRatioPercent = totalDeposits > 0 ? Math.round((totalLoans / totalDeposits) * 10000) / 100 : 0;
    const casaPercent = totalDeposits > 0 ? Math.round((savingDeposits / totalDeposits) * 10000) / 100 : 0;
    const isSwanidhiReady = computed.paidUpCapital > 0 && availableSwanidhi > 0;

    let cdStatus: 'ideal' | 'over' | 'under' = 'ideal';
    if (cdRatioPercent > 70) cdStatus = 'over';
    else if (cdRatioPercent < 65) cdStatus = 'under';

    let casaStatus: 'ideal' | 'low' | 'high' = 'ideal';
    if (casaPercent < 40) casaStatus = 'low';
    else if (casaPercent > 50) casaStatus = 'high';

    return {
      currentYearProfit,
      totalBWithProfit,
      otherSocietySharesInv,
      fixedAssets,
      reserveFundInvestments,
      totalCForCd,
      availableSwanidhi,
      totalLoans,
      netLoansFundedByDeposits,
      effectiveNetLoans,
      savingDeposits,
      fdDeposits,
      rdDeposits,
      pigmyDeposits,
      totalDeposits,
      cdRatioPercent,
      grossCdRatioPercent,
      casaPercent,
      cdStatus,
      casaStatus,
      isSwanidhiReady
    };
  }, [computed, cdRatioData]);

  const resolvedBranchName = useMemo(() => {
    if (ownedFundsData?.branchName) return ownedFundsData.branchName;
    if (selectedBranchId === 'all') return 'सर्व शाखा (Consolidated)';
    const b = branches.find(br => String(br.branchID) === String(selectedBranchId));
    return b ? (b.branchCode ? `${b.branchCode} - ${b.branchName}` : b.branchName) : 'मुख्य शाखा';
  }, [ownedFundsData, branches, selectedBranchId]);

  const handleExportExcel = async () => {
    if (!ownedFundsData) return;
    try {
      const wb = new ExcelJS.Workbook();
      const isCd = reportType === 'cd-ratio';
      const ws = wb.addWorksheet(isCd ? 'C.D. रेशो अहवाल' : 'स्वनिधी अहवाल', {
        pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
      });
      ws.columns = [{ width: 10 }, { width: 68 }, { width: 22 }];

      const sName = sansthaDetail?.sansthaName || ownedFundsData.sansthaName || 'सहकारी पतसंस्था मर्यादित';
      const r1 = ws.addRow([sName]);
      ws.mergeCells(`A${r1.number}:C${r1.number}`);
      r1.font = { name: 'Nirmala UI', size: 13, bold: true };
      r1.alignment = { horizontal: 'center', vertical: 'middle' };

      const r2 = ws.addRow([`शाखा: ${resolvedBranchName}   |   दिनांक अखेर: ${formatDisplayDate(asOnDate)}`]);
      ws.mergeCells(`A${r2.number}:C${r2.number}`);
      r2.font = { name: 'Nirmala UI', size: 10, bold: true };
      r2.alignment = { horizontal: 'center', vertical: 'middle' };

      const rTitle = ws.addRow([
        isCd
          ? '२. मा.सहकार आयुक्त यांचे परिपत्रक क्र.सआ/लेप/ १२१०/पतसंस्था/लेपवर्ग /४०१/ कक्ष-१८ दि.२९.०४.२०१० नुसार संस्थेस सी डी रेशो निश्चित करणेपुर्वी सभासदांना कर्ज वाटपासाठी उपलब्ध निधी किती आहे याची खात्री करणे:'
          : 'पोटनियम मधील तरतुदीनुसार सभासदांची कर्जमर्यादा निश्चित करणेसाठी (to decide the exposure limit of loans to be advancement / disbursement)'
      ]);
      ws.mergeCells(`A${rTitle.number}:C${rTitle.number}`);
      rTitle.font = { name: 'Nirmala UI', size: 10.5, bold: true };
      rTitle.alignment = { horizontal: isCd ? 'left' : 'center', vertical: 'middle', wrapText: true };
      rTitle.height = 30;

      const hRow = ws.addRow(['अ.क्र.', 'तपशिल', 'रक्कम']);
      hRow.font = { name: 'Nirmala UI', size: 10.5, bold: true };
      hRow.alignment = { horizontal: 'center', vertical: 'middle' };
      hRow.eachCell(c => {
        c.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
      });

      const addRow = (sr: string, label: string, amt: number | string | null, bold = false) => {
        const row = ws.addRow([sr, label, amt === null ? '' : amt]);
        row.font = { name: 'Nirmala UI', size: 10, bold };
        row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
        row.getCell(2).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
        row.getCell(3).alignment = { horizontal: 'right', vertical: 'middle' };
        if (typeof amt === 'number') row.getCell(3).numFmt = '#,##0.00';
        row.eachCell(c => {
          c.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
        });
      };

      addRow('१.', 'वसुल भाग भांडवल', computed.paidUpCapital);
      addRow('२', '+ शेअर्स अनामत खाती असणारी रक्कम', computed.shareReserve);
      addRow('', 'एकुण : अ', computed.totalA, true);
      addRow('', 'अधिक करावयाचे निधी : (+)', null, true);
      addRow('१', '+ राखीव निधी', computed.statutoryReserve);
      addRow('२', '+ इमारत निधी', computed.buildingFund);
      addRow('३', '+ लाभांश समिकरण निधी', computed.dividendEqFund);
      addRow('४', '+ गुंतवणुक अवमुल्यन निधी', computed.invDeprFund);
      addRow('५', '+ उत्तम जिंदगीवर केलेली तरतुद', computed.standardAssetProvision);
      addRow('६', '+ नफा विभागणीतुन निर्माण केलेले परंतु कोणतीही बाहय देयता भागवणेसाठी नसणारे निधी', computed.otherFreeReserves);

      if (isCd) {
        addRow('७', '+ चालू वर्षातील नफा', computedCd.currentYearProfit);
        addRow('', 'एकुण ब :', computedCd.totalBWithProfit, true);
      } else {
        addRow('', 'एकुण ब :', computed.totalB, true);
      }

      addRow('', 'वजा करावयाच्या बाबी:', null, true);
      addRow('१', '- संचित तोटे', computed.accumulatedLoss);
      addRow('२', '- कमी केलेली अनुत्पादक जिंदगींची तरतुद', computed.npaShortfall);
      addRow('३', '- कमी केलेली थकव्याज तरतुद', computed.overdueIntShortfall);
      addRow('४', '- कराव्या लागलेल्या मात्र न केलेल्या खर्चाच्या तरतुदी व इतर तरतुदी', computed.unmadeExpenseProv);

      if (isCd) {
        addRow('५', '- इतर संस्थांचे शेअर्समधील गुंतवणूक', computedCd.otherSocietySharesInv);
        addRow('६', '- स्थावर व जंगम जिंदगी (Fixed Assets)', computedCd.fixedAssets);
        addRow('७', '- निधींची केलेली गुंतवणूक (राखीव/इमारत/इतर निधी गुंतवणूक)', computedCd.reserveFundInvestments);
        addRow('', 'एकुण क :', computedCd.totalCForCd, true);
        addRow('', 'कर्ज वाटपास उपलब्ध निधी (ड = अ + ब - क)', computedCd.availableSwanidhi, true);
        addRow('', 'सी. डी. रेशो (Credit Deposit Ratio) व CASA परिगणना:', null, true);
        addRow('१', 'ताळेबंदातील एकूण येणे कर्जे (Total Loans Outstanding)', computedCd.totalLoans);
        addRow('२', 'वजा (-) कर्ज वाटपास उपलब्ध निधी (ड)', computedCd.availableSwanidhi);
        addRow('३', 'ठेवींमधून वाटप केलेले निव्वळ कर्ज (१ - २)', computedCd.effectiveNetLoans, true);
        addRow('४', 'ताळेबंदातील एकूण ठेवी (बचत/CASA + मुदत + आवर्ती + पिग्मी)', computedCd.totalDeposits);
        addRow('५', 'सी. डी. रेशो (%) = ((एकूण कर्ज - उपलब्ध निधी) ÷ एकूण ठेवी) × १००', `${computedCd.cdRatioPercent.toFixed(2)} %`, true);
        addRow('६', 'CASA ठेव प्रमाण (%) = (बचत व चालू ठेवी ÷ एकूण ठेवी) × १०० [आदर्श: ४०%–५०%]', `${computedCd.casaPercent.toFixed(2)} %`, true);
      } else {
        addRow('', 'एकुण क :', computed.totalC, true);
        addRow('', 'एकुण स्वनिधी:=  (अ + ब - क)', computed.netSwanidhi, true);

        const fv = Number(ownedFundsData.shareFaceValue || 100);
        const sc = Number(ownedFundsData.totalShareCount || (fv > 0 ? Math.round((computed.paidUpCapital / fv) * 100) / 100 : 0));
        const iv = Number(ownedFundsData.intrinsicShareValue || (sc > 0 ? Math.round((computed.netSwanidhi / sc) * 100) / 100 : 0));
        const rv = Number(ownedFundsData.refundableShareValue ?? (sc > 0 ? Math.max(0, Math.min(fv, iv)) : fv));
        addRow('', 'शेअरचे दर्शनी मूल्य (Face Value) / एकूण भाग संख्या', `₹${formatInr(fv)} / ${sc.toLocaleString('en-IN')}`);
        addRow('', 'भागाचे वास्तविक मूल्य (Intrinsic Value = स्वनिधी ÷ भाग संख्या)', iv);
        addRow('', 'परतावा योग्य शेअर मूल्य (दर्शनी व वास्तविक यापैकी कमी)', rv, true);
      }

      const buffer = await wb.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      saveAs(blob, `${isCd ? 'CD_Ratio_Circular2010' : 'Swanidhi_Exposure_Limit'}_${asOnDate}.xlsx`);
    } catch (err) {
      console.error('Excel export error:', err);
      alert('एक्सेल फाईल तयार करताना त्रुटी आली.');
    }
  };

  // Generate QuestPDF via unified TabularReport endpoint
  const generateQuestPdf = useCallback(async () => {
    if (!ownedFundsData) return;
    setPdfLoading(true);
    setPdfError(null);
    try {
      const fmtVal = (v: number | undefined | null) => toMarathiDigits(formatInr(v), marathiDigits);
      const fmtNum = (s: string | number) => toMarathiDigits(s, marathiDigits);
      const fmtDate = (d?: string | null) => toMarathiDigits(formatDateDmy(d), marathiDigits);
      const { format, orientation } = parsePaperPreset(paperPreset);

      const s = sansthaDetail || {};
      const sansthaName = ownedFundsData.sansthaName || s.sansthaName || 'सहकारी पतसंस्था मर्या.';
      const addressLine = ownedFundsData.sansthaAddress || buildCleanAddressLine(s);
      const regNo = ownedFundsData.registrationNo || s.registrationNo || '-';
      const regDate = s.registrationDate ? formatDateDmy(s.registrationDate) : '-';

      const rows: Array<{ rowKind: string; groupTitle?: string; cells: string[] }> = [];
      const pushBreakdown = (catCode: string) => {
        if (!showBreakdown || !ownedFundsData.breakdown) return;
        const list = ownedFundsData.breakdown[catCode] || [];
        if (list.length === 0) return;
        const summary = list.map((it) => `${it.ledgerName}: ₹${fmtVal(it.amount)}`).join('  |  ');
        rows.push({
          rowKind: 'data',
          cells: ['', `↳ ${summary}`, '']
        });
      };

      const isCd = reportType === 'cd-ratio';
      let kpis: Array<{ label: string; value: string }> = [];
      let closingBannerText = '';

      if (isCd) {
        kpis = [
          { label: 'उपलब्ध निधी (ड)', value: `₹ ${fmtVal(computedCd.availableSwanidhi)}` },
          { label: 'एकूण येणे कर्जे', value: `₹ ${fmtVal(computedCd.totalLoans)}` },
          { label: 'एकूण ठेवी', value: `₹ ${fmtVal(computedCd.totalDeposits)}` },
          { label: 'सी. डी. रेशो (%)', value: `${fmtNum(computedCd.cdRatioPercent.toFixed(2))} %` }
        ];

        rows.push({ rowKind: 'group-header', groupTitle: 'भाग अ : वसुल भाग भांडवल व शेअर्स अनामत', cells: [] });
        rows.push({ rowKind: 'data', cells: [fmtNum('1'), 'वसुल भाग भांडवल', fmtVal(computed.paidUpCapital)] });
        pushBreakdown('SHARE_CAPITAL');
        rows.push({ rowKind: 'data', cells: [fmtNum('2'), '+ शेअर्स अनामत खाती असणारी रक्कम', fmtVal(computed.shareReserve)] });
        pushBreakdown('SHARE_RESERVE');
        rows.push({ rowKind: 'subtotal', cells: ['', 'एकूण : अ', fmtVal(computed.totalA)] });

        rows.push({ rowKind: 'group-header', groupTitle: 'भाग ब : अधिक करावयाचे निधी (+)', cells: [] });
        rows.push({ rowKind: 'data', cells: [fmtNum('1'), '+ राखीव निधी', fmtVal(computed.statutoryReserve)] });
        pushBreakdown('STATUTORY_RESERVE');
        rows.push({ rowKind: 'data', cells: [fmtNum('2'), '+ इमारत निधी', fmtVal(computed.buildingFund)] });
        pushBreakdown('BUILDING_FUND');
        rows.push({ rowKind: 'data', cells: [fmtNum('3'), '+ लाभांश समिकरण निधी', fmtVal(computed.dividendEqFund)] });
        pushBreakdown('DIVIDEND_EQ_FUND');
        rows.push({ rowKind: 'data', cells: [fmtNum('4'), '+ गुंतवणुक अवमुल्यन निधी', fmtVal(computed.invDeprFund)] });
        pushBreakdown('INVESTMENT_DEPR_FUND');
        rows.push({ rowKind: 'data', cells: [fmtNum('5'), '+ उत्तम जिंदगीवर केलेली तरतुद', fmtVal(computed.standardAssetProvision)] });
        pushBreakdown('STANDARD_ASSET_PROVISION');
        rows.push({ rowKind: 'data', cells: [fmtNum('6'), '+ नफा विभागणीतुन निर्माण केलेले फ्री निधी', fmtVal(computed.otherFreeReserves)] });
        pushBreakdown('OTHER_FREE_RESERVES');
        rows.push({ rowKind: 'data', cells: [fmtNum('7'), '+ चालू वर्षातील नफा', fmtVal(computedCd.currentYearProfit)] });
        pushBreakdown('CURRENT_YEAR_PROFIT');
        rows.push({ rowKind: 'subtotal', cells: ['', 'एकूण : ब', fmtVal(computedCd.totalBWithProfit)] });

        rows.push({ rowKind: 'group-header', groupTitle: 'भाग क : वजा करावयाच्या बाबी (-)', cells: [] });
        rows.push({ rowKind: 'data', cells: [fmtNum('1'), '- संचित तोटे', fmtVal(computed.accumulatedLoss)] });
        pushBreakdown('ACCUMULATED_LOSS');
        rows.push({ rowKind: 'data', cells: [fmtNum('2'), '- कमी केलेली अनुत्पादक जिंदगींची तरतुद', fmtVal(computed.npaShortfall)] });
        pushBreakdown('NPA_PROV_SHORTFALL');
        rows.push({ rowKind: 'data', cells: [fmtNum('3'), '- कमी केलेली थकव्याज तरतुद', fmtVal(computed.overdueIntShortfall)] });
        pushBreakdown('OVERDUE_INT_PROV_SHORTFALL');
        rows.push({ rowKind: 'data', cells: [fmtNum('4'), '- कराव्या लागलेल्या मात्र न केलेल्या खर्चाच्या व इतर तरतुदी', fmtVal(computed.unmadeExpenseProv)] });
        pushBreakdown('UNMADE_EXPENSE_PROVISIONS');
        rows.push({ rowKind: 'data', cells: [fmtNum('5'), '- इतर संस्थांचे शेअर्समधील गुंतवणूक', fmtVal(computedCd.otherSocietySharesInv)] });
        pushBreakdown('OTHER_SOCIETY_SHARES_INV');
        rows.push({ rowKind: 'data', cells: [fmtNum('6'), '- स्थावर व जंगम जिंदगी (Fixed Assets)', fmtVal(computedCd.fixedAssets)] });
        pushBreakdown('FIXED_ASSETS');
        rows.push({ rowKind: 'data', cells: [fmtNum('7'), '- निधींची केलेली गुंतवणूक (राखीव / इमारत / इतर)', fmtVal(computedCd.reserveFundInvestments)] });
        pushBreakdown('RESERVE_FUND_INVESTMENTS');
        rows.push({ rowKind: 'subtotal', cells: ['', 'एकूण : क', fmtVal(computedCd.totalCForCd)] });

        rows.push({
          rowKind: 'grand-total',
          cells: ['', 'कर्ज वाटपास उपलब्ध निधी (ड = अ + ब - क)', `₹ ${fmtVal(computedCd.availableSwanidhi)}`]
        });

        rows.push({ rowKind: 'group-header', groupTitle: 'सी. डी. रेशो (Credit Deposit Ratio) व CASA परिगणना', cells: [] });
        rows.push({ rowKind: 'data', cells: [fmtNum('1'), 'ताळेबंदातील एकूण येणे कर्जे (Total Loans Outstanding)', fmtVal(computedCd.totalLoans)] });
        rows.push({ rowKind: 'data', cells: [fmtNum('2'), 'वजा (-) कर्ज वाटपास उपलब्ध निधी (ड)', fmtVal(computedCd.availableSwanidhi)] });
        rows.push({ rowKind: 'subtotal', cells: [fmtNum('3'), 'ठेवींमधून वाटप केलेले निव्वळ कर्ज (१ - २)', `₹ ${fmtVal(computedCd.effectiveNetLoans)}`] });
        rows.push({
          rowKind: 'data',
          cells: [
            fmtNum('4'),
            `ताळेबंदातील एकूण ठेवी (बचत: ₹${fmtVal(computedCd.savingDeposits)} | मुदत: ₹${fmtVal(computedCd.fdDeposits)} | आवर्ती: ₹${fmtVal(computedCd.rdDeposits)} | पिग्मी: ₹${fmtVal(computedCd.pigmyDeposits)})`,
            fmtVal(computedCd.totalDeposits)
          ]
        });
        rows.push({
          rowKind: 'grand-total',
          cells: [
            fmtNum('5'),
            'सी. डी. रेशो (%) = ((एकूण कर्ज - उपलब्ध निधी) ÷ एकूण ठेवी) × १००',
            `${fmtNum(computedCd.cdRatioPercent.toFixed(2))} %`
          ]
        });
        rows.push({
          rowKind: 'subtotal',
          cells: [
            fmtNum('6'),
            'CASA ठेव प्रमाण (%) = (बचत ठेवी ÷ एकूण ठेवी) × १०० [आदर्श: ४०% ते ५०%]',
            `${fmtNum(computedCd.casaPercent.toFixed(2))} %`
          ]
        });

        const cdVerdict =
          computedCd.cdStatus === 'over'
            ? 'अतिउचल / Over-Trading (> ७०%)'
            : computedCd.cdStatus === 'under'
              ? 'निधी विनावापर / Under-Trading (< ६५%)'
              : 'आदर्श व सुरक्षित प्रमाण (६५% ते ७०%)';
        const casaVerdict =
          computedCd.casaStatus === 'low'
            ? 'कमी CASA (< ४०%)'
            : computedCd.casaStatus === 'high'
              ? 'उच्च CASA (> ५०%)'
              : 'आदर्श CASA (४०% ते ५०%)';
        closingBannerText = `सी. डी. रेशो: ${fmtNum(computedCd.cdRatioPercent.toFixed(2))}% — ${cdVerdict}   |   CASA: ${fmtNum(computedCd.casaPercent.toFixed(2))}% — ${casaVerdict}`;
      } else {
        const fv = Number(ownedFundsData.shareFaceValue || 100);
        const sc = Number(ownedFundsData.totalShareCount ?? (fv > 0 ? Math.round((computed.paidUpCapital / fv) * 100) / 100 : 0));
        const iv = Number(ownedFundsData.intrinsicShareValue ?? (sc > 0 ? Math.round((computed.netSwanidhi / sc) * 100) / 100 : 0));
        const rv = Number(ownedFundsData.refundableShareValue ?? (sc > 0 ? Math.max(0, Math.min(fv, iv)) : fv));
        const isBelow = sc > 0 && iv < fv;

        kpis = [
          { label: 'एकूण : अ', value: `₹ ${fmtVal(computed.totalA)}` },
          { label: 'एकूण : ब', value: `₹ ${fmtVal(computed.totalB)}` },
          { label: 'एकूण : क', value: `₹ ${fmtVal(computed.totalC)}` },
          { label: 'एकूण स्वनिधी', value: `₹ ${fmtVal(computed.netSwanidhi)}` }
        ];

        rows.push({ rowKind: 'group-header', groupTitle: 'भाग अ : वसुल भाग भांडवल व शेअर्स अनामत', cells: [] });
        rows.push({ rowKind: 'data', cells: [fmtNum('1'), 'वसुल भाग भांडवल', fmtVal(computed.paidUpCapital)] });
        pushBreakdown('SHARE_CAPITAL');
        rows.push({ rowKind: 'data', cells: [fmtNum('2'), '+ शेअर्स अनामत खाती असणारी रक्कम', fmtVal(computed.shareReserve)] });
        pushBreakdown('SHARE_RESERVE');
        rows.push({ rowKind: 'subtotal', cells: ['', 'एकूण : अ', fmtVal(computed.totalA)] });

        rows.push({ rowKind: 'group-header', groupTitle: 'भाग ब : अधिक करावयाचे निधी (+)', cells: [] });
        rows.push({ rowKind: 'data', cells: [fmtNum('1'), '+ राखीव निधी', fmtVal(computed.statutoryReserve)] });
        pushBreakdown('STATUTORY_RESERVE');
        rows.push({ rowKind: 'data', cells: [fmtNum('2'), '+ इमारत निधी', fmtVal(computed.buildingFund)] });
        pushBreakdown('BUILDING_FUND');
        rows.push({ rowKind: 'data', cells: [fmtNum('3'), '+ लाभांश समिकरण निधी', fmtVal(computed.dividendEqFund)] });
        pushBreakdown('DIVIDEND_EQ_FUND');
        rows.push({ rowKind: 'data', cells: [fmtNum('4'), '+ गुंतवणुक अवमुल्यन निधी', fmtVal(computed.invDeprFund)] });
        pushBreakdown('INVESTMENT_DEPR_FUND');
        rows.push({ rowKind: 'data', cells: [fmtNum('5'), '+ उत्तम जिंदगीवर केलेली तरतुद', fmtVal(computed.standardAssetProvision)] });
        pushBreakdown('STANDARD_ASSET_PROVISION');
        rows.push({ rowKind: 'data', cells: [fmtNum('6'), '+ नफा विभागणीतुन निर्माण केलेले फ्री निधी', fmtVal(computed.otherFreeReserves)] });
        pushBreakdown('OTHER_FREE_RESERVES');
        rows.push({ rowKind: 'subtotal', cells: ['', 'एकूण : ब', fmtVal(computed.totalB)] });

        rows.push({ rowKind: 'group-header', groupTitle: 'भाग क : वजा करावयाच्या बाबी (-)', cells: [] });
        rows.push({ rowKind: 'data', cells: [fmtNum('1'), '- संचित तोटे', fmtVal(computed.accumulatedLoss)] });
        pushBreakdown('ACCUMULATED_LOSS');
        rows.push({ rowKind: 'data', cells: [fmtNum('2'), '- कमी केलेली अनुत्पादक जिंदगींची तरतुद', fmtVal(computed.npaShortfall)] });
        pushBreakdown('NPA_PROV_SHORTFALL');
        rows.push({ rowKind: 'data', cells: [fmtNum('3'), '- कमी केलेली थकव्याज तरतुद', fmtVal(computed.overdueIntShortfall)] });
        pushBreakdown('OVERDUE_INT_PROV_SHORTFALL');
        rows.push({ rowKind: 'data', cells: [fmtNum('4'), '- कराव्या लागलेल्या मात्र न केलेल्या खर्चाच्या व इतर तरतुदी', fmtVal(computed.unmadeExpenseProv)] });
        pushBreakdown('UNMADE_EXPENSE_PROVISIONS');
        rows.push({ rowKind: 'subtotal', cells: ['', 'एकूण : क', fmtVal(computed.totalC)] });

        rows.push({ rowKind: 'grand-total', cells: ['', 'एकूण स्वनिधी := (अ + ब - क)', `₹ ${fmtVal(computed.netSwanidhi)}`] });

        rows.push({ rowKind: 'group-header', groupTitle: 'शेअरचे वास्तविक मूल्य व परतावा नियम', cells: [] });
        rows.push({ rowKind: 'data', cells: [fmtNum('1'), 'दर्शनी मूल्य (Face Value)', `₹ ${fmtVal(fv)}`] });
        rows.push({ rowKind: 'data', cells: [fmtNum('2'), 'एकूण भाग संख्या', fmtNum(sc.toLocaleString('en-IN'))] });
        rows.push({ rowKind: 'data', cells: [fmtNum('3'), 'भागाचे वास्तविक मूल्य (Intrinsic Value)', `₹ ${fmtVal(iv)}`] });
        rows.push({ rowKind: 'subtotal', cells: [fmtNum('4'), 'परतावा योग्य शेअर मूल्य', `₹ ${fmtVal(rv)}`] });

        closingBannerText = isBelow
          ? `भागाचे वास्तविक मूल्य (₹${fmtVal(iv)}) दर्शनी मूल्यापेक्षा कमी असल्याने परतावा वास्तविक मूल्याप्रमाणेच (₹${fmtVal(rv)}) करावा.`
          : `परतावा योग्य शेअर मूल्य: ₹${fmtVal(rv)} (दर्शनी मूल्यानुसार सुरक्षित).`;
      }

      const payload = {
        sansthaName,
        addressLine,
        regNo: fmtNum(regNo),
        regDate: regDate !== '-' ? fmtNum(regDate) : '-',
        branchName: resolvedBranchName,
        reportTitle: isCd
          ? 'सी.डी. रेशो व कर्ज वाटपासाठी उपलब्ध निधी अहवाल (परिपत्रक दि. २९.०४.२०१०)'
          : 'पोटनियम मधील तरतुदीनुसार सभासदांची कर्जमर्यादा निश्चिती (स्वनिधी अहवाल)',
        leftMetaLabel: isCd ? 'परिपत्रक' : 'नमुना',
        leftMetaValue: isCd ? 'दि. २९/०४/२०१०' : 'पोटनियम स्वनिधी',
        rightMetaLabel: 'दिनांक अखेर',
        rightMetaValue: fmtDate(asOnDate),
        kpis,
        columns: [
          { header: 'अ.क्र.', widthWeight: 0.55, align: 'center', isNumeric: true },
          { header: 'तपशील (Particulars)', widthWeight: 5.2, align: 'left', isNumeric: false },
          { header: 'रक्कम (₹)', widthWeight: 1.65, align: 'right', isNumeric: true }
        ],
        rows,
        closingBannerText,
        showTally: false,
        signatureMode: 'statutory-auditor',
        footerLeftText: `स्मार्ट बँकिंग — ${isCd ? 'सी.डी. रेशो अहवाल (परिपत्रक २०१०)' : 'स्वनिधी अहवाल (पोटनियम नमुना)'}`,
        filePrefix: isCd ? 'CD_Ratio_Circular2010' : 'Swanidhi_Exposure_Limit',
        format,
        orientation,
        singleLineRows: false,
        fontSizeBoost: 0.5
      };

      const blob = await postQuestPdfBlob('/api/ReportPdf/TabularReport', payload, user?.token);
      if (!isMountedRef.current) {
        return;
      }
      if (pdfBlobUrlRef.current) {
        URL.revokeObjectURL(pdfBlobUrlRef.current);
      }
      const nextUrl = URL.createObjectURL(blob);
      pdfBlobUrlRef.current = nextUrl;
      setPdfUrl(nextUrl);
    } catch (err: any) {
      if (!isMountedRef.current) return;
      if (err instanceof UnauthorizedPdfError) {
        setPdfError(err.message);
      } else {
        setPdfError(err?.message || 'PDF अहवाल तयार करताना त्रुटी आली.');
      }
    } finally {
      if (isMountedRef.current) setPdfLoading(false);
    }
  }, [
    ownedFundsData,
    sansthaDetail,
    reportType,
    paperPreset,
    marathiDigits,
    showBreakdown,
    computed,
    computedCd,
    resolvedBranchName,
    asOnDate,
    user?.token
  ]);

  useEffect(() => {
    if (ownedFundsData && !loading) {
      generateQuestPdf();
    }
  }, [ownedFundsData, cdRatioData, reportType, paperPreset, marathiDigits, showBreakdown, loading, generateQuestPdf]);

  // Unified single-row compact QuestPDF toolbar controls
  const viewerToolbarControls = (
    <>
      <select
        value={reportType}
        onChange={(e) => setReportType(e.target.value as 'swanidhi' | 'cd-ratio')}
        className="h-7 px-2 rounded bg-white text-slate-900 border border-white/40 text-[11px] font-bold focus:outline-none shrink-0"
      >
        <option value="cd-ratio">सी.डी. रेशो व उपलब्ध निधी (परिपत्रक २०१०)</option>
        <option value="swanidhi">स्वनिधी अहवाल (पोटनियम नमुना)</option>
      </select>

      <select
        value={selectedBranchId}
        onChange={(e) => setSelectedBranchId(e.target.value)}
        disabled={!isHOUser && !!lockedBranchId}
        className="h-7 px-2 rounded bg-white text-slate-900 border border-white/40 text-[11px] font-semibold disabled:bg-slate-200 shrink-0"
      >
        {isHOUser && <option value="all">सर्व शाखा (एकत्रित)</option>}
        {(isHOUser || !lockedBranchId
          ? branches
          : branches.filter((b) => Number(b.branchID) === Number(lockedBranchId))
        ).map((b) => (
          <option key={b.branchID} value={String(b.branchID)}>
            {b.branchCode ? `${b.branchCode} - ` : ''}{b.branchName}
          </option>
        ))}
      </select>

      <div className="flex items-center gap-1 shrink-0">
        <span className="text-[10.5px] font-semibold text-white/90">दिनांक:</span>
        <CbsDateInput
          value={asOnDate}
          onChange={(e) => setAsOnDate(e.target.value)}
          className="h-7 px-1.5 rounded bg-white text-slate-900 border border-white/40 text-[11px] font-bold"
        />
      </div>

      <select
        value={paperPreset}
        onChange={(e) => setPaperPreset(e.target.value as CbsPaperPreset)}
        className="h-7 px-1.5 rounded bg-white text-slate-900 border border-white/40 text-[11px] font-semibold shrink-0"
      >
        <option value="a4-portrait">A4 पोर्ट्रेट</option>
        <option value="a4-landscape">A4 लँडस्केप</option>
        <option value="legal-landscape">Legal लँडस्केप</option>
      </select>

      <select
        value={marathiDigits ? 'mr' : 'en'}
        onChange={(e) => setMarathiDigits(e.target.value === 'mr')}
        className="h-7 px-1.5 rounded bg-white text-slate-900 border border-white/40 text-[11px] font-semibold shrink-0"
      >
        <option value="mr">मराठी १,२,३</option>
        <option value="en">English 1,2,3</option>
      </select>

      <label className="inline-flex items-center gap-1 px-1.5 h-7 rounded bg-white/15 border border-white/25 text-[11px] font-semibold text-white cursor-pointer select-none shrink-0">
        <input
          type="checkbox"
          checked={showBreakdown}
          onChange={(e) => setShowBreakdown(e.target.checked)}
          className="rounded accent-amber-300"
        />
        <span>लेजर तपशील</span>
      </label>
    </>
  );

  const mappingButtonControl = (
    <button
      type="button"
      onClick={() => {
        setMappingSearchTerm('');
        setShowMappingModal(true);
      }}
      className="h-7 px-2.5 rounded bg-white/95 hover:bg-amber-50 text-[#5A1A14] border border-amber-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
      title={reportType === 'cd-ratio' ? 'C.D. रेशो अतिरिक्त मॅपिंग' : 'स्वनिधी लेजर मॅपिंग'}
    >
      <Settings className="w-3.5 h-3.5 text-amber-700" />
      <span>लेजर मॅपिंग</span>
    </button>
  );

  const pdfFilename = `${reportType === 'cd-ratio' ? 'CD_Ratio_Circular2010' : 'Swanidhi_Exposure_Limit'}_${asOnDate}.pdf`;

  return (
    <>
      <CbsQuestPdfReportViewer
        title={reportType === 'cd-ratio' ? 'सी.डी. रेशो व उपलब्ध निधी' : 'स्वनिधी अहवाल'}
        pdfUrl={pdfUrl}
        filename={pdfFilename}
        loading={loading || pdfLoading}
        loadingText={loading ? 'डेटा मोजत आहे...' : 'QuestPDF अहवाल तयार होत आहे...'}
        error={pdfError}
        onView={loadData}
        onExportExcel={handleExportExcel}
        hasData={Boolean(ownedFundsData)}
        onClose={onClose}
        toolbarControls={viewerToolbarControls}
        extraRightControls={mappingButtonControl}
      />

      {/* CLEAN POPUP MODAL: LEDGER MAPPING */}
      {showMappingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 print:hidden">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h2 className="text-sm font-extrabold text-slate-800">
                  {reportType === 'cd-ratio'
                    ? '⚙️ C.D. रेशो अहवाल — अतिरिक्त लेजर मॅपिंग (४ बाबी)'
                    : '⚙️ स्वनिधी अहवाल — लेजर मॅपिंग (१२ बाबी)'}
                </h2>
                <p className="text-[11px] text-slate-500">
                  {reportType === 'cd-ratio'
                    ? 'फक्त C.D. रेशोसाठी आवश्यक असलेले अतिरिक्त लेजर्स येथे जोडा (स्वनिधी मॅपिंग अबाधित राहील).'
                    : 'पोटनियम स्वनिधीच्या १२ बाबींसाठी जनरल लेजर्स जोडा (एका रकान्याखाली अनेक लेजर्स जोडता येतात).'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {reportType === 'swanidhi' && (
                  <input
                    type="text"
                    placeholder="🔍 हेड शोधा..."
                    value={mappingSearchTerm}
                    onChange={(e) => setMappingSearchTerm(e.target.value)}
                    className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg w-40 bg-white"
                  />
                )}
                <button
                  type="button"
                  onClick={handleAutoSuggest}
                  className="px-3 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-lg text-xs font-bold cursor-pointer"
                >
                  ✨ Auto Detect
                </button>
                <button
                  type="button"
                  onClick={() => setShowMappingModal(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {reportType === 'swanidhi' && (
              <div className="mx-5 mt-3 p-2.5 bg-amber-50 border border-amber-300 text-amber-900 rounded-lg text-[11px] font-semibold">
                ⚠️ <strong>ऑडीट नियम:</strong> झीज निधी (Depreciation Fund), संशयीत व बुडीत निधी (Bad &amp; Doubtful Debt Reserve) व भाग भांडवल परतफेड निधी (Share Redemption Fund) हे स्वनिधीत मॅप करता येत नाहीत — केवळ नफा वाटणीतून निर्माण झालेले फ्री रिझर्व्हच मॅप करा.
              </div>
            )}

            {reportType === 'cd-ratio' && (
              <div className="mx-5 mt-3 p-2.5 bg-emerald-50 border border-emerald-300 text-emerald-900 rounded-lg text-xs font-semibold">
                ✅ स्वनिधीच्या सर्व १२ बाबी (भाग अ, भाग ब १-६ व भाग क १-४) आधीच <strong>स्वनिधी लेजर मॅपिंग</strong> मधून आपोआप जोडल्या आहेत — त्या पुन्हा मॅप करण्याची गरज नाही. येथे फक्त C.D. रेशोसाठी लागणाऱ्या ४ अतिरिक्त बाबी मॅप करा.
              </div>
            )}

            {saveSuccess && (
              <div className="mx-5 mt-3 p-2.5 bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-lg text-xs font-bold">
                {saveSuccess}
              </div>
            )}

            <div className="p-4 overflow-y-auto flex-1">
              <table className="min-w-full border border-slate-200 text-xs border-collapse">
                <thead className="bg-slate-800 text-white">
                  <tr>
                    <th className="px-2 py-2 border border-slate-700 w-10 text-center">#</th>
                    <th className="px-2.5 py-2 border border-slate-700 w-2/5 text-left">स्वनिधी / C.D. तपशील</th>
                    <th className="px-2.5 py-2 border border-slate-700 text-left">मॅप केलेले लेजर्स</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredCategories.map((cat, idx) => {
                    const mappedIds = savedMappings[cat.code] || [];
                    return (
                      <tr key={cat.code} className="hover:bg-slate-50">
                        <td className="px-2 py-2 border-r border-slate-200 text-center font-bold text-slate-500 align-top">
                          {idx + 1}
                        </td>
                        <td className="px-2.5 py-2 border-r border-slate-200 align-top">
                          <div className="font-bold text-slate-800">{cat.name}</div>
                          <div className="text-[10px] text-slate-500 mt-0.5">{cat.group}</div>
                        </td>
                        <td className="px-2.5 py-2 align-top space-y-1.5">
                          {mappedIds.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {mappedIds.map(lId => {
                                const lObj = ledgerById.get(lId);
                                return (
                                  <span
                                    key={lId}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-slate-800 border border-amber-300 text-[11px] font-semibold"
                                  >
                                    <span>{lObj ? lObj.ledgerName : `Ledger #${lId}`}</span>
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveLedgerFromCategory(cat.code, lId)}
                                      className="text-rose-600 hover:text-rose-800 font-black cursor-pointer"
                                    >
                                      ×
                                    </button>
                                  </span>
                                );
                              })}
                            </div>
                          )}
                          <SearchableSelect
                            options={ledgerOptions}
                            value={0}
                            onChange={(e) => handleAddLedgerToCategory(cat.code, parseInt(String(e.target.value)) || 0)}
                            placeholder="-- लेजर शोधा व जोडा --"
                            className="w-full"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowMappingModal(false)}
                className="px-4 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
              >
                बंद करा
              </button>
              <button
                type="button"
                onClick={handleSaveMappings}
                disabled={savingMappings}
                className="px-5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {savingMappings ? 'सेव्ह होत आहे...' : '💾 मॅपिंग सेव्ह करा'}
              </button>
            </div>
          </div>
        </div>
      )}

    </>
  );
}
