import React, { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';
import { Search, Settings, X } from 'lucide-react';
import SearchableSelect from './SearchableSelect';
import CbsReportLayout, { formatDisplayDate } from './common/CbsReportLayout';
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

export default function CoOpAuditComplianceMaster({ onClose }: { onClose?: () => void } = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);

  const [branches, setBranches] = useState<Array<{ branchID: number; branchCode?: string; branchName: string }>>([]);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    effectiveBranch === null || effectiveBranch === 'all' ? 'all' : String(effectiveBranch)
  );
  const [asOnDate, setAsOnDate] = useState<string>(getDefaultBusinessDate);
  const [reportType, setReportType] = useState<'swanidhi' | 'cd-ratio'>('swanidhi');
  const [loading, setLoading] = useState(true);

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
    axios.get('/api/Branches')
      .then(res => setBranches(Array.isArray(res.data) ? res.data : []))
      .catch(() => setBranches([]));

    axios.get('/api/SansthaDetails')
      .then(res => {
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
      setLoading(false);
    }
  };

  const fetchMappings = async () => {
    try {
      const res = await axios.get('/api/AuditCompliance/Mappings');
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
      setOwnedFundsData(res.data);
    } catch (err) {
      console.error('Error fetching owned funds:', err);
    }
  };

  const fetchCdRatio = async () => {
    try {
      const res = await axios.get('/api/AuditCompliance/CdRatio', { params: queryParams });
      setCdRatioData(res.data);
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

  const renderLedgerTags = (catCode: string) => {
    if (!showBreakdown || !ownedFundsData?.breakdown) return null;
    const list = ownedFundsData.breakdown[catCode] || [];
    if (list.length === 0) return null;
    return (
      <div className="mt-0.5 flex flex-wrap gap-1 print:hidden">
        {list.map(item => (
          <span
            key={item.ledgerID}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] border border-slate-200"
          >
            <span>{item.ledgerName}:</span>
            <span className="font-bold text-slate-800">₹{formatInr(item.amount)}</span>
          </span>
        ))}
      </div>
    );
  };

  // Unified Standard CBS Toolbar Controls (Clean & Compact)
  const toolbarControls = (
    <>
      <select
        value={reportType}
        onChange={(e) => setReportType(e.target.value as 'swanidhi' | 'cd-ratio')}
        className="px-2.5 py-1.5 rounded-lg border border-blue-300 bg-blue-50/60 text-blue-950 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-blue-500"
      >
        <option value="swanidhi">१. स्वनिधी अहवाल (पोटनियम नमुना)</option>
        <option value="cd-ratio">२. C.D. रेशो व उपलब्ध निधी (परिपत्रक २०१०)</option>
      </select>

      <select
        value={selectedBranchId}
        onChange={(e) => setSelectedBranchId(e.target.value)}
        disabled={!isHOUser && !!lockedBranchId}
        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold disabled:bg-slate-100"
      >
        {isHOUser && <option value="all">सर्व शाखा</option>}
        {(isHOUser || !lockedBranchId
          ? branches
          : branches.filter(b => Number(b.branchID) === Number(lockedBranchId))
        ).map(b => (
          <option key={b.branchID} value={String(b.branchID)}>
            {b.branchCode ? `${b.branchCode} - ` : ''}{b.branchName}
          </option>
        ))}
      </select>

      <div className="flex items-center gap-1 border border-slate-300 rounded-lg px-2 py-1 bg-white">
        <span className="text-[11px] font-semibold text-slate-500">दिनांक:</span>
        <input
          type="date"
          value={asOnDate}
          onChange={(e) => setAsOnDate(e.target.value)}
          className="text-xs font-bold text-slate-800 bg-transparent focus:outline-none"
        />
      </div>

      <button
        type="button"
        onClick={loadData}
        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
      >
        <Search className="w-3.5 h-3.5" />
        <span>पहा</span>
      </button>
    </>
  );

  const toolbarSecondRow = (
    <div className="flex items-center justify-between flex-wrap gap-2 w-full">
      <div className="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => {
            setMappingSearchTerm('');
            setShowMappingModal(true);
          }}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
        >
          <Settings className="w-3.5 h-3.5 text-amber-700" />
          <span>{reportType === 'cd-ratio' ? 'C.D. रेशो अतिरिक्त मॅपिंग' : 'स्वनिधी लेजर मॅपिंग'}</span>
        </button>

        <label className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-semibold text-slate-600 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={showBreakdown}
            onChange={(e) => setShowBreakdown(e.target.checked)}
            className="rounded border-slate-300"
          />
          <span>लेजर तपशील</span>
        </label>
      </div>

      {reportType === 'cd-ratio' && !computedCd.isSwanidhiReady && (
        <span className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-300 px-2.5 py-0.5 rounded-full">
          ⚠️ स्वनिधी पूर्ण मॅप नाही — कृपया "लेजर मॅपिंग" तपासा
        </span>
      )}
    </div>
  );

  const reportTitle = reportType === 'swanidhi'
    ? 'पोटनियम मधील तरतुदीनुसार सभासदांची कर्जमर्यादा निश्चित करणेसाठी (स्वनिधी अहवाल)'
    : 'सी.डी. रेशो व कर्ज वाटपासाठी उपलब्ध निधी अहवाल (परिपत्रक दि. २९.०४.२०१०)';

  const reportSubtitle = reportType === 'swanidhi'
    ? 'to decide the exposure limit of loans to be advancement / disbursement'
    : 'मा.सहकार आयुक्त परिपत्रक क्र.सआ/लेप/१२१०/पतसंस्था/लेपवर्ग/४०१/कक्ष-१८ दि.२९.०४.२०१०';

  return (
    <>
      <CbsReportLayout
        onClose={onClose}
        defaultPaperSize="a4-portrait"
        allowPaperSizeToggle={true}
        reportTitle={reportTitle}
        reportSubtitle={reportSubtitle}
        periodLabel="दिनांक अखेर:"
        periodText={formatDisplayDate(asOnDate)}
        branchName={resolvedBranchName}
        sansthaInfo={sansthaDetail}
        signatureTier="3-tier"
        signatureTitles={[
          { title: 'व्यवस्थापक / सचिव', subtitle: 'Manager / Secretary' },
          { title: 'अध्यक्ष / चेअरमन', subtitle: 'Chairman' },
          { title: 'विशेष लेखापरीक्षक / ऑडीटर', subtitle: 'Special Auditor' }
        ]}
        extraToolbarControls={toolbarControls}
        toolbarSecondRow={toolbarSecondRow}
        onExportExcel={handleExportExcel}
        isLoading={loading}
        hasData={!!ownedFundsData}
      >
        {ownedFundsData && reportType === 'swanidhi' && (
          <table className="cbs-table w-full border-collapse border border-slate-800 text-[12.5px] text-black [&_th]:border [&_th]:border-slate-800 [&_th]:bg-slate-100 [&_th]:px-2.5 [&_th]:py-2 [&_th]:font-bold [&_td]:border [&_td]:border-slate-500 [&_td]:px-2.5 [&_td]:py-1.5">
            <thead>
              <tr>
                <th className="w-14 text-center">अ.क्र.</th>
                <th className="text-center">तपशिल</th>
                <th className="w-48 text-center">रक्कम (₹)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="text-center font-semibold">१.</td>
                <td>वसुल भाग भांडवल{renderLedgerTags('SHARE_CAPITAL')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.paidUpCapital)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">२</td>
                <td>+ शेअर्स अनामत खाती असणारी रक्कम{renderLedgerTags('SHARE_RESERVE')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.shareReserve)}</td>
              </tr>
              <tr className="font-bold bg-slate-50">
                <td className="text-center"></td>
                <td>एकुण : अ</td>
                <td className="text-right tabular-nums">{formatInr(computed.totalA)}</td>
              </tr>

              <tr className="font-bold bg-slate-100/80">
                <td className="text-center"></td>
                <td>अधिक करावयाचे निधी : (+)</td>
                <td></td>
              </tr>
              <tr>
                <td className="text-center font-semibold">१</td>
                <td>+ राखीव निधी{renderLedgerTags('STATUTORY_RESERVE')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.statutoryReserve)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">२</td>
                <td>+ इमारत निधी{renderLedgerTags('BUILDING_FUND')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.buildingFund)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">३</td>
                <td>+ लाभांश समिकरण निधी{renderLedgerTags('DIVIDEND_EQ_FUND')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.dividendEqFund)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">४</td>
                <td>+ गुंतवणुक अवमुल्यन निधी{renderLedgerTags('INVESTMENT_DEPR_FUND')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.invDeprFund)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">५</td>
                <td>+ उत्तम जिंदगीवर केलेली तरतुद{renderLedgerTags('STANDARD_ASSET_PROVISION')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.standardAssetProvision)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">६</td>
                <td>+ नफा विभागणीतुन निर्माण केलेले परंतु कोणतीही बाहय देयता भागवणेसाठी नसणारे निधी{renderLedgerTags('OTHER_FREE_RESERVES')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.otherFreeReserves)}</td>
              </tr>
              <tr className="font-bold bg-slate-50">
                <td className="text-center"></td>
                <td>एकुण ब :</td>
                <td className="text-right tabular-nums">{formatInr(computed.totalB)}</td>
              </tr>

              <tr className="font-bold bg-slate-100/80">
                <td className="text-center"></td>
                <td>वजा करावयाच्या बाबी:</td>
                <td></td>
              </tr>
              <tr>
                <td className="text-center font-semibold">१</td>
                <td>- संचित तोटे{renderLedgerTags('ACCUMULATED_LOSS')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.accumulatedLoss)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">२</td>
                <td>- कमी केलेली अनुत्पादक जिंदगींची तरतुद{renderLedgerTags('NPA_PROV_SHORTFALL')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.npaShortfall)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">३</td>
                <td>- कमी केलेली थकव्याज तरतुद{renderLedgerTags('OVERDUE_INT_PROV_SHORTFALL')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.overdueIntShortfall)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">४</td>
                <td>- कराव्या लागलेल्या मात्र न केलेल्या खर्चाच्या तरतुदी व इतर तरतुदी{renderLedgerTags('UNMADE_EXPENSE_PROVISIONS')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.unmadeExpenseProv)}</td>
              </tr>
              <tr className="font-bold bg-slate-50">
                <td className="text-center"></td>
                <td>एकुण क :</td>
                <td className="text-right tabular-nums">{formatInr(computed.totalC)}</td>
              </tr>

              <tr className="font-extrabold text-[13.5px] bg-emerald-50/70">
                <td className="text-center"></td>
                <td>एकुण स्वनिधी:= &nbsp;<span className="text-xs font-bold">(अ + ब - क)</span></td>
                <td className="text-right tabular-nums">₹ {formatInr(computed.netSwanidhi)}</td>
              </tr>
            </tbody>
          </table>
        )}

        {ownedFundsData && reportType === 'swanidhi' && (() => {
          const fv = Number(ownedFundsData.shareFaceValue || 100);
          const sc = Number(ownedFundsData.totalShareCount ?? (fv > 0 ? Math.round((computed.paidUpCapital / fv) * 100) / 100 : 0));
          const iv = Number(ownedFundsData.intrinsicShareValue ?? (sc > 0 ? Math.round((computed.netSwanidhi / sc) * 100) / 100 : 0));
          const rv = Number(ownedFundsData.refundableShareValue ?? (sc > 0 ? Math.max(0, Math.min(fv, iv)) : fv));
          const isBelow = sc > 0 && iv < fv;
          return (
            <div className="mt-3 border border-slate-700 rounded bg-white text-[11.5px] text-black">
              <div className="px-3 py-1.5 bg-slate-100 border-b border-slate-600 font-extrabold">
                शेअरचे वास्तविक मूल्य व परतावा नियम (Net Worth Valuation &amp; Share Refund Rule)
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-slate-400 border-b border-slate-400">
                <div className="p-2">
                  <div className="text-[10px] text-slate-600 font-semibold">दर्शनी मूल्य (Face Value)</div>
                  <div className="font-extrabold tabular-nums">₹ {formatInr(fv)}</div>
                </div>
                <div className="p-2">
                  <div className="text-[10px] text-slate-600 font-semibold">एकूण भाग संख्या</div>
                  <div className="font-extrabold tabular-nums">{sc.toLocaleString('en-IN')}</div>
                </div>
                <div className="p-2">
                  <div className="text-[10px] text-slate-600 font-semibold">भागाचे वास्तविक मूल्य</div>
                  <div className={`font-extrabold tabular-nums ${isBelow ? 'text-rose-700' : 'text-emerald-800'}`}>
                    ₹ {formatInr(iv)}
                  </div>
                </div>
                <div className="p-2 bg-amber-50/60">
                  <div className="text-[10px] text-slate-700 font-bold">परतावा योग्य शेअर मूल्य</div>
                  <div className="font-black tabular-nums text-slate-900">₹ {formatInr(rv)}</div>
                </div>
              </div>
              <div className="px-3 py-1.5 text-[10.5px] text-slate-700 space-y-0.5 leading-snug">
                <div>
                  • <strong>वैधानिक अट १:</strong> नेटवर्थ/स्वनिधीमध्ये झीज निधी (Depreciation Fund), संशयीत व बुडीत निधी (Bad &amp; Doubtful Debt Reserve) व भाग भांडवल परतफेड निधी (Share Redemption Fund) यांचा समावेश होत नाही; केवळ नफा वाटणीतून निर्माण झालेले फ्री रिझर्व्हच ग्राह्य धरले जातात.
                </div>
                <div>
                  • <strong>वैधानिक अट २:</strong>{' '}
                  {isBelow
                    ? `सध्या भागाचे वास्तविक मूल्य (₹${formatInr(iv)}) हे दर्शनी मूल्यापेक्षा (₹${formatInr(fv)}) कमी असल्याने शेअर्स परतावा वास्तविक मूल्याप्रमाणेच (₹${formatInr(rv)}) करणे आवश्यक आहे.`
                    : `भागाचे वास्तविक मूल्य (₹${formatInr(iv)}) दर्शनी मूल्यापेक्षा जास्त असले तरी शेअर्सची रक्कम परत करताना ती केवळ दर्शनी मूल्याप्रमाणेच (₹${formatInr(rv)}) करावी.`}
                </div>
              </div>
            </div>
          );
        })()}

        {ownedFundsData && reportType === 'cd-ratio' && (
          <table className="cbs-table w-full border-collapse border border-slate-800 text-[12px] text-black [&_th]:border [&_th]:border-slate-800 [&_th]:bg-slate-100 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:font-bold [&_td]:border [&_td]:border-slate-500 [&_td]:px-2.5 [&_td]:py-1.5">
            <thead>
              <tr>
                <th className="w-12 text-center">अ.क्र.</th>
                <th className="text-center">तपशिल</th>
                <th className="w-44 text-center">रक्कम (₹)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="text-center font-semibold">१.</td>
                <td>वसुल भाग भांडवल{renderLedgerTags('SHARE_CAPITAL')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.paidUpCapital)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">२</td>
                <td>+ शेअर्स अनामत खाती असणारी रक्कम{renderLedgerTags('SHARE_RESERVE')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.shareReserve)}</td>
              </tr>
              <tr className="font-bold bg-slate-50">
                <td></td>
                <td>एकुण : अ</td>
                <td className="text-right tabular-nums">{formatInr(computed.totalA)}</td>
              </tr>

              <tr className="font-bold bg-slate-100/80">
                <td></td>
                <td>अधिक करावयाचे निधी : (+)</td>
                <td></td>
              </tr>
              <tr>
                <td className="text-center font-semibold">१</td>
                <td>+ राखीव निधी{renderLedgerTags('STATUTORY_RESERVE')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.statutoryReserve)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">२</td>
                <td>+ इमारत निधी{renderLedgerTags('BUILDING_FUND')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.buildingFund)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">३</td>
                <td>+ लाभांश समिकरण निधी{renderLedgerTags('DIVIDEND_EQ_FUND')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.dividendEqFund)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">४</td>
                <td>+ गुंतवणुक अवमुल्यन निधी{renderLedgerTags('INVESTMENT_DEPR_FUND')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.invDeprFund)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">५</td>
                <td>+ उत्तम जिंदगीवर केलेली तरतुद{renderLedgerTags('STANDARD_ASSET_PROVISION')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.standardAssetProvision)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">६</td>
                <td>+ नफा विभागणीतुन निर्माण केलेले परंतु कोणतीही बाहय देयता भागवणेसाठी नसणारे निधी{renderLedgerTags('OTHER_FREE_RESERVES')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.otherFreeReserves)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">७</td>
                <td>+ चालू वर्षातील नफा{renderLedgerTags('CURRENT_YEAR_PROFIT')}</td>
                <td className="text-right tabular-nums">{formatInr(computedCd.currentYearProfit)}</td>
              </tr>
              <tr className="font-bold bg-slate-50">
                <td></td>
                <td>एकुण ब :</td>
                <td className="text-right tabular-nums">{formatInr(computedCd.totalBWithProfit)}</td>
              </tr>

              <tr className="font-bold bg-slate-100/80">
                <td></td>
                <td>वजा करावयाच्या बाबी:</td>
                <td></td>
              </tr>
              <tr>
                <td className="text-center font-semibold">१</td>
                <td>- संचित तोटे{renderLedgerTags('ACCUMULATED_LOSS')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.accumulatedLoss)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">२</td>
                <td>- कमी केलेली अनुत्पादक जिंदगींची तरतुद{renderLedgerTags('NPA_PROV_SHORTFALL')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.npaShortfall)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">३</td>
                <td>- कमी केलेली थकव्याज तरतुद{renderLedgerTags('OVERDUE_INT_PROV_SHORTFALL')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.overdueIntShortfall)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">४</td>
                <td>- कराव्या लागलेल्या मात्र न केलेल्या खर्चाच्या तरतुदी व इतर तरतुदी{renderLedgerTags('UNMADE_EXPENSE_PROVISIONS')}</td>
                <td className="text-right tabular-nums">{formatInr(computed.unmadeExpenseProv)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">५</td>
                <td>- इतर संस्थांचे शेअर्समधील गुंतवणूक{renderLedgerTags('OTHER_SOCIETY_SHARES_INV')}</td>
                <td className="text-right tabular-nums">{formatInr(computedCd.otherSocietySharesInv)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">६</td>
                <td>- स्थावर व जंगम जिंदगी (Fixed Assets){renderLedgerTags('FIXED_ASSETS')}</td>
                <td className="text-right tabular-nums">{formatInr(computedCd.fixedAssets)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">७</td>
                <td>- निधींची केलेली गुंतवणूक (राखीव/इमारत/इतर निधी गुंतवणूक){renderLedgerTags('RESERVE_FUND_INVESTMENTS')}</td>
                <td className="text-right tabular-nums">{formatInr(computedCd.reserveFundInvestments)}</td>
              </tr>
              <tr className="font-bold bg-slate-50">
                <td></td>
                <td>एकुण क :</td>
                <td className="text-right tabular-nums">{formatInr(computedCd.totalCForCd)}</td>
              </tr>
              <tr className="font-bold bg-blue-50/60">
                <td></td>
                <td>कर्ज वाटपास उपलब्ध निधी (ड = अ + ब - क)</td>
                <td className="text-right tabular-nums">₹ {formatInr(computedCd.availableSwanidhi)}</td>
              </tr>

              <tr className="font-bold bg-slate-100/80">
                <td></td>
                <td>सी. डी. रेशो (Credit Deposit Ratio) व CASA परिगणना:</td>
                <td></td>
              </tr>
              <tr>
                <td className="text-center font-semibold">१</td>
                <td>ताळेबंदातील एकूण येणे कर्जे (Total Loans Outstanding)</td>
                <td className="text-right tabular-nums">{formatInr(computedCd.totalLoans)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">२</td>
                <td>वजा (-) कर्ज वाटपास उपलब्ध निधी (ड)</td>
                <td className="text-right tabular-nums">{formatInr(computedCd.availableSwanidhi)}</td>
              </tr>
              <tr className="font-bold bg-slate-50">
                <td className="text-center">३</td>
                <td>ठेवींमधून वाटप केलेले निव्वळ कर्ज (१ - २)</td>
                <td className="text-right tabular-nums">₹ {formatInr(computedCd.effectiveNetLoans)}</td>
              </tr>
              <tr>
                <td className="text-center font-semibold">४</td>
                <td>
                  ताळेबंदातील एकूण ठेवी
                  <span className="text-[10.5px] text-slate-600 ml-2">
                    (बचत/CASA: ₹{formatInr(computedCd.savingDeposits)} | मुदत: ₹{formatInr(computedCd.fdDeposits)} | आवर्ती: ₹{formatInr(computedCd.rdDeposits)} | पिग्मी: ₹{formatInr(computedCd.pigmyDeposits)})
                  </span>
                </td>
                <td className="text-right tabular-nums">{formatInr(computedCd.totalDeposits)}</td>
              </tr>
              <tr className="font-extrabold text-[13px] bg-emerald-50/70">
                <td className="text-center">५</td>
                <td>सी. डी. रेशो (C.D. Ratio %) = ((एकूण कर्ज - उपलब्ध निधी) ÷ एकूण ठेवी) × १००</td>
                <td className="text-right tabular-nums">{computedCd.cdRatioPercent.toFixed(2)} %</td>
              </tr>
              <tr className="font-bold bg-slate-50">
                <td className="text-center">६</td>
                <td>CASA ठेव प्रमाण (%) = (बचत व चालू ठेवी ÷ एकूण ठेवी) × १०० &nbsp;<span className="text-[10.5px] font-semibold text-slate-600">[आदर्श: ४०% ते ५०%]</span></td>
                <td className="text-right tabular-nums">{computedCd.casaPercent.toFixed(2)} %</td>
              </tr>
            </tbody>
          </table>
        )}

        {ownedFundsData && reportType === 'cd-ratio' && (
          <div className="mt-3 border border-slate-700 rounded bg-white text-[11.5px] text-black">
            <div className="px-3 py-1.5 bg-slate-100 border-b border-slate-600 font-extrabold">
              ऑडीट विश्लेषण व निष्कर्ष (C.D. Ratio &amp; CASA Evaluation)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-400 border-b border-slate-400">
              <div className="p-2.5">
                <div className="text-[10.5px] text-slate-600 font-semibold">सी. डी. रेशो स्थिती (आदर्श प्रमाण: ६५% ते ७०%)</div>
                <div className={`font-extrabold mt-0.5 ${
                  computedCd.cdStatus === 'over'
                    ? 'text-rose-700'
                    : computedCd.cdStatus === 'under'
                      ? 'text-amber-800'
                      : 'text-emerald-800'
                }`}>
                  {computedCd.cdRatioPercent.toFixed(2)}% —{' '}
                  {computedCd.cdStatus === 'over'
                    ? 'अतिउचल / Over-Trading (> ७०%)'
                    : computedCd.cdStatus === 'under'
                      ? 'निधी विनावापर / Under-Trading (< ६५%)'
                      : 'आदर्श व सुरक्षित प्रमाण (६५% ते ७०%)'}
                </div>
              </div>
              <div className="p-2.5">
                <div className="text-[10.5px] text-slate-600 font-semibold">CASA ठेव प्रमाण (आदर्श प्रमाण: ४०% ते ५०%)</div>
                <div className={`font-extrabold mt-0.5 ${
                  computedCd.casaStatus === 'low' ? 'text-amber-800' : 'text-emerald-800'
                }`}>
                  {computedCd.casaPercent.toFixed(2)}% —{' '}
                  {computedCd.casaStatus === 'low'
                    ? 'कमी CASA (< ४०% — ठेव व्याज खर्च अधिक)'
                    : computedCd.casaStatus === 'high'
                      ? 'उच्च CASA (> ५०% — कमी खर्चाच्या ठेवी अधिक)'
                      : 'आदर्श CASA प्रमाण (४०% ते ५०%)'}
                </div>
              </div>
            </div>
            <div className="px-3 py-1.5 text-[10.5px] text-slate-700 space-y-0.5 leading-snug">
              <div>• <strong>&gt; ७०% (Over-Trading):</strong> अतिरिक्त कर्ज वितरण दर्शविते; थकीत कर्ज / एनपीए वाढल्यास संस्थेच्या लिक्विडीटीवर व ठेवीदारांच्या वेळेवर परताव्यावर परिणाम होण्याचा धोका असतो.</div>
              <div>• <strong>&lt; ६५% (Under-Trading):</strong> निधी पडून राहिल्याने संस्थेच्या उत्पन्नात घट येते व व्यवस्थापन खर्च कायम असल्याने नफा क्षमता कमी होते.</div>
            </div>
          </div>
        )}
      </CbsReportLayout>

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
