import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import CbsReportLayout, { CbsPaperSize, formatDisplayDate } from './common/CbsReportLayout';
import {
  Search,
  RefreshCw,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  Lock,
  Unlock,
  FileWarning,
  ChevronsUpDown,
  ChevronsDownUp
} from 'lucide-react';
import CbsDateInput from './common/CbsDateInput';

interface ReportNode {
  id: number;
  name: string;
  code?: string;
  displayOrder?: number;
  isGroup: boolean;
  amount: number;
  previousYearAmount?: number;
  children: ReportNode[];
}

interface ExcludedOpeningLedger {
  ledgerID: number;
  ledgerCode: string;
  ledgerName: string;
  groupName: string;
  rootNature: string;
  openingBalance: number;
  openingBalanceType: string;
}

interface FlattenedPnlRow {
  rowKey: string;
  kind: 'node' | 'net-profit' | 'net-loss';
  node?: ReportNode;
  level: number;
  hasChildren: boolean;
  isExpanded: boolean;
  label?: string;
  prevAmount: number;
  currAmount: number;
}

type PnlSignatureMode = 'form-n-statutory' | '3-tier' | '4-tier';

const fmtCurrency = (n: number | null | undefined): string => {
  const num = Number(n ?? 0);
  const absStr = Math.abs(num).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return num < -0.004 ? `-${absStr}` : absStr;
};

const getPreviousDayIso = (isoDate: string): string => {
  if (!isoDate) return '';
  const parts = isoDate.split('T')[0].split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return '';
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().split('T')[0];
};

const clampBusinessDateToFy = (
  startIso: string,
  endIso: string,
  businessDateStr?: string | null
): string => {
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const safeEndIso = endIso > todayIso ? todayIso : endIso;
  const candidate = (businessDateStr ? businessDateStr.split('T')[0] : todayIso) || safeEndIso;
  if (candidate < startIso) return startIso;
  if (candidate > safeEndIso) return safeEndIso;
  return candidate;
};

const filterPnlTree = (
  nodes: ReportNode[],
  hideZeroNet: boolean,
  searchTerm: string
): ReportNode[] => {
  if (!nodes || nodes.length === 0) return [];
  const term = searchTerm.trim().toLowerCase();

  return nodes
    .map((node) => {
      const hasChildren = Boolean(node.children && node.children.length > 0);
      if (hasChildren) {
        const groupMatchesSearch =
          !term ||
          node.name.toLowerCase().includes(term) ||
          Boolean(node.code && node.code.toLowerCase().includes(term));

        const filteredChildren = filterPnlTree(
          node.children,
          hideZeroNet,
          groupMatchesSearch ? '' : searchTerm
        );

        const groupSelfNonZero =
          Math.abs(Number(node.amount ?? 0)) >= 0.01 ||
          Math.abs(Number(node.previousYearAmount ?? 0)) >= 0.01;

        if (filteredChildren.length > 0) {
          return { ...node, children: filteredChildren };
        }
        if (!term && !hideZeroNet && groupSelfNonZero) {
          return { ...node, children: [] };
        }
        return null;
      }

      const leafNonZero =
        Math.abs(Number(node.amount ?? 0)) >= 0.01 ||
        Math.abs(Number(node.previousYearAmount ?? 0)) >= 0.01;
      if (hideZeroNet && !leafNonZero) return null;

      if (term) {
        const matches =
          node.name.toLowerCase().includes(term) ||
          Boolean(node.code && node.code.toLowerCase().includes(term)) ||
          node.id.toString().includes(term);
        if (!matches) return null;
      }

      return node;
    })
    .filter((n): n is ReportNode => n !== null);
};

const flattenVisiblePnlTree = (
  nodes: ReportNode[],
  sidePrefix: string,
  collapsedKeys: Set<string>,
  level = 0,
  parentPath = ''
): FlattenedPnlRow[] => {
  const rows: FlattenedPnlRow[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const rowKey = `${sidePrefix}:${parentPath}/${node.isGroup ? 'G' : 'L'}-${node.id || node.name}-${i}`;
    const hasChildren = Boolean(node.children && node.children.length > 0);
    const isExpanded = !collapsedKeys.has(rowKey);
    rows.push({
      rowKey,
      kind: 'node',
      node,
      level,
      hasChildren,
      isExpanded,
      prevAmount: Number(node.previousYearAmount ?? 0),
      currAmount: Number(node.amount ?? 0)
    });
    if (hasChildren && isExpanded) {
      rows.push(...flattenVisiblePnlTree(node.children, sidePrefix, collapsedKeys, level + 1, rowKey));
    }
  }
  return rows;
};

const collectAllGroupKeys = (
  nodes: ReportNode[],
  sidePrefix: string,
  parentPath = ''
): string[] => {
  const keys: string[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const rowKey = `${sidePrefix}:${parentPath}/${node.isGroup ? 'G' : 'L'}-${node.id || node.name}-${i}`;
    if (node.children && node.children.length > 0) {
      keys.push(rowKey);
      keys.push(...collectAllGroupKeys(node.children, sidePrefix, rowKey));
    }
  }
  return keys;
};

const flattenAllLevelsForExcel = (
  nodes: ReportNode[],
  level = 0
): { name: string; isGroup: boolean; prev: number; curr: number }[] => {
  const res: { name: string; isGroup: boolean; prev: number; curr: number }[] = [];
  const indent = '   '.repeat(level);
  for (const n of nodes || []) {
    const prefix = n.isGroup
      ? n.displayOrder && n.displayOrder > 0
        ? `${n.displayOrder} - `
        : n.code
        ? `${n.code} - `
        : ''
      : `${n.code || n.id} - `;
    res.push({
      name: `${indent}${prefix}${n.name}`,
      isGroup: n.isGroup || level === 0,
      prev: Number(n.previousYearAmount ?? 0),
      curr: Number(n.amount ?? 0)
    });
    if (n.children && n.children.length > 0) {
      res.push(...flattenAllLevelsForExcel(n.children, level + 1));
    }
  }
  return res;
};

export default function ProfitAndLoss() {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);

  const [financialYears, setFinancialYears] = useState<any[]>([]);
  const [selectedFyId, setSelectedFyId] = useState<string>('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [paperSize] = useState<CbsPaperSize>('a4-landscape');
  const [signatureMode, setSignatureMode] = useState<PnlSignatureMode>('form-n-statutory');
  const [reportData, setReportData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [hideZeroNet, setHideZeroNet] = useState(true);
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(new Set());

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

      const branchesData =
        typeof resBranches.data === 'string' ? JSON.parse(resBranches.data) : resBranches.data;
      if (Array.isArray(branchesData)) {
        setBranches(branchesData);
      }
    } catch (error) {
      console.error('Failed to fetch active financial year', error);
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
      params.append('includeComparativePriorFy', 'true');
      params.append('includeAuditMeta', 'true');
      if (selectedBranchId !== 'all') params.append('branchId', selectedBranchId);
      if (selectedFyId && selectedFyId !== 'custom') params.append('financialYearId', selectedFyId);

      const res = await axios.get(`/api/Reports/ProfitAndLoss?${params.toString()}`);
      if (reqId !== requestSeqRef.current) return;
      setReportData(res.data);
      setCollapsedKeys(new Set());
    } catch (error: any) {
      if (reqId !== requestSeqRef.current) return;
      console.error('Error fetching P&L', error);
      const serverMsg = error?.response?.data?.message || error?.message || '';
      setErrorMessage(
        `नफा-तोटा पत्रक लोड करताना तांत्रिक त्रुटी आली.${serverMsg ? ` (${serverMsg})` : ''}`
      );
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
  }, [fromDate, toDate, selectedBranchId, selectedFyId]);

  const toggleCollapse = (rowKey: string) => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(rowKey)) next.delete(rowKey);
      else next.add(rowKey);
      return next;
    });
  };

  const filteredExpenses = useMemo(
    () => filterPnlTree(reportData?.expenses || [], hideZeroNet, searchTerm),
    [reportData, hideZeroNet, searchTerm]
  );

  const filteredIncomes = useMemo(
    () => filterPnlTree(reportData?.incomes || [], hideZeroNet, searchTerm),
    [reportData, hideZeroNet, searchTerm]
  );

  const handleExpandAll = () => setCollapsedKeys(new Set());
  const handleCollapseAll = () => {
    const allKeys = [
      ...collectAllGroupKeys(filteredExpenses, 'E'),
      ...collectAllGroupKeys(filteredIncomes, 'I')
    ];
    setCollapsedKeys(new Set(allKeys));
  };

  const totalExpense = Number(reportData?.totalExpense ?? 0);
  const totalIncome = Number(reportData?.totalIncome ?? 0);
  const totalPrevExpense = Number(reportData?.totalPreviousYearExpense ?? 0);
  const totalPrevIncome = Number(reportData?.totalPreviousYearIncome ?? 0);
  const netProfit = Number(reportData?.netProfit ?? 0);
  const netLoss = Number(reportData?.netLoss ?? 0);
  const prevNetProfit = Number(reportData?.previousYearNetProfit ?? 0);
  const prevNetLoss = Number(reportData?.previousYearNetLoss ?? 0);

  const grandLeftCurrent = totalExpense + (netProfit > 0 ? netProfit : 0);
  const grandLeftPrev = totalPrevExpense + (prevNetProfit > 0 ? prevNetProfit : 0);
  const grandRightCurrent = totalIncome + (netLoss > 0 ? netLoss : 0);
  const grandRightPrev = totalPrevIncome + (prevNetLoss > 0 ? prevNetLoss : 0);

  const isProfitable = netProfit > 0 || (netProfit === 0 && netLoss === 0);
  const profitMarginPct =
    totalIncome >= 0.01 ? (((totalIncome - totalExpense) / totalIncome) * 100).toFixed(2) : '0.00';

  const leftRows = useMemo(() => {
    const rows = flattenVisiblePnlTree(filteredExpenses, 'E', collapsedKeys);
    if (netProfit > 0 || prevNetProfit > 0) {
      rows.push({
        rowKey: 'E:net-profit',
        kind: 'net-profit',
        level: 0,
        hasChildren: false,
        isExpanded: true,
        label: 'चालू वर्षाचा निव्वळ नफा (Net Profit)',
        prevAmount: prevNetProfit,
        currAmount: netProfit
      });
    }
    return rows;
  }, [filteredExpenses, collapsedKeys, netProfit, prevNetProfit]);

  const rightRows = useMemo(() => {
    const rows = flattenVisiblePnlTree(filteredIncomes, 'I', collapsedKeys);
    if (netLoss > 0 || prevNetLoss > 0) {
      rows.push({
        rowKey: 'I:net-loss',
        kind: 'net-loss',
        level: 0,
        hasChildren: false,
        isExpanded: true,
        label: 'चालू वर्षाचा निव्वळ तोटा (Net Loss)',
        prevAmount: prevNetLoss,
        currAmount: netLoss
      });
    }
    return rows;
  }, [filteredIncomes, collapsedKeys, netLoss, prevNetLoss]);

  const selectedBranchName =
    selectedBranchId === 'all'
      ? 'सर्व शाखा (एकत्रित)'
      : branches.find((b) => String(b.branchID) === String(selectedBranchId))?.branchName ||
        (branches.length === 1 ? branches[0].branchName : '');

  const fyCodeDisplay =
    reportData?.financialYearCode ||
    financialYears.find((y: any) => String(y.financialYearID) === selectedFyId)?.yearCode ||
    '-';

  const fallbackPrevDateStr = fromDate
    ? formatDisplayDate(getPreviousDayIso(fromDate))
    : 'मागील वर्ष';
  const fallbackCurrDateStr = toDate ? formatDisplayDate(toDate) : 'चालू वर्ष';
  const previousYearLabel = reportData?.previousYearLabel || fallbackPrevDateStr;
  const currentYearLabel = reportData?.currentYearLabel || fallbackCurrDateStr;

  const prevColumnHeading = reportData?.isMidYearFromDate
    ? 'पूर्वीचा कालावधी'
    : reportData?.isComparativePriorFy && reportData?.previousFinancialYearCode
    ? `मागील वर्ष (${reportData.previousFinancialYearCode})`
    : 'मागील वर्ष';

  const periodTextStr =
    fromDate && toDate
      ? `${formatDisplayDate(fromDate)} ते ${formatDisplayDate(toDate)} कालावधीकरिता`
      : toDate
      ? `${formatDisplayDate(toDate)} अखेर`
      : '';

  const excludedIncomeExpOpenings: ExcludedOpeningLedger[] =
    reportData?.incomeExpenseOpeningLedgers || [];

  const handleExportExcel = () => {
    if (!reportData) {
      setErrorMessage('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
      return;
    }

    const expList = flattenAllLevelsForExcel(filteredExpenses);
    const incList = flattenAllLevelsForExcel(filteredIncomes);

    if (netProfit > 0 || prevNetProfit > 0) {
      expList.push({
        name: 'चालू वर्षाचा निव्वळ नफा (Net Profit)',
        isGroup: true,
        prev: prevNetProfit,
        curr: netProfit
      });
    }
    if (netLoss > 0 || prevNetLoss > 0) {
      incList.push({
        name: 'चालू वर्षाचा निव्वळ तोटा (Net Loss)',
        isGroup: true,
        prev: prevNetLoss,
        curr: netLoss
      });
    }

    const prevColLabel = `${prevColumnHeading} (${previousYearLabel})`;
    const currColLabel = `चालू वर्ष (${currentYearLabel})`;
    const regNo = sansthaDetail?.registrationNo || '-';
    const regDate = sansthaDetail?.registrationDate
      ? formatDisplayDate(sansthaDetail.registrationDate)
      : '-';

    const rows: (string | number)[][] = [];
    rows.push([sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित']);
    rows.push([
      `नोंदणी क्र.: ${regNo} | नोंदणी दि.: ${regDate} | शाखा: ${selectedBranchName} | आर्थिक वर्ष: ${fyCodeDisplay}`
    ]);
    rows.push(["नमुना 'न' (नियम ६२ (१) पहा) — नफा-तोटा पत्रक (Profit & Loss Statement)"]);
    rows.push([`कालावधी: ${periodTextStr}`]);
    rows.push([]);
    rows.push([
      prevColLabel,
      'खर्च व तोटा बाजू (Expenditure)',
      currColLabel,
      '',
      prevColLabel,
      'जमा व उत्पन्न बाजू (Income)',
      currColLabel
    ]);

    const maxRows = Math.max(expList.length, incList.length);
    for (let i = 0; i < maxRows; i++) {
      const exp = expList[i];
      const inc = incList[i];
      rows.push([
        exp ? exp.prev : '',
        exp ? exp.name : '',
        exp ? exp.curr : '',
        '',
        inc ? inc.prev : '',
        inc ? inc.name : '',
        inc ? inc.curr : ''
      ]);
    }

    rows.push([]);
    rows.push([
      grandLeftPrev,
      'एकूण खर्च व नफा (Total Expenditure & Profit)',
      grandLeftCurrent,
      '',
      grandRightPrev,
      'एकूण उत्पन्न व तोटा (Total Income & Loss)',
      grandRightCurrent
    ]);
    rows.push([]);
    rows.push([
      '',
      `एकूण उत्पन्न: ₹${fmtCurrency(totalIncome)} | एकूण खर्च: ₹${fmtCurrency(totalExpense)}`,
      '',
      '',
      '',
      netProfit > 0
        ? `निव्वळ नफा: ₹${fmtCurrency(netProfit)} (नफा प्रमाण: ${profitMarginPct}%)`
        : netLoss > 0
        ? `निव्वळ तोटा: ₹${fmtCurrency(netLoss)}`
        : 'ना नफा ना तोटा (₹0.00)',
      ''
    ]);
    rows.push([]);
    rows.push([
      '',
      'व्यवस्थापक / मानद सचिव',
      '',
      '',
      'अध्यक्ष / संचालक मंडळ',
      '',
      'प्रमाणित लेखापरीक्षक (Statutory Auditor)'
    ]);

    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [
      { wch: 18 },
      { wch: 42 },
      { wch: 18 },
      { wch: 3 },
      { wch: 18 },
      { wch: 42 },
      { wch: 18 }
    ];
    ws['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 6 } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: 6 } },
      { s: { r: 2, c: 0 }, e: { r: 2, c: 6 } },
      { s: { r: 3, c: 0 }, e: { r: 3, c: 6 } }
    ];

    const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
    const numericCols = new Set([0, 2, 4, 6]);
    for (let r = 6; r <= range.e.r; r++) {
      for (const c of numericCols) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = ws[addr];
        if (cell && typeof cell.v === 'number') {
          cell.z = '#,##,##0.00';
        }
      }
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Profit & Loss');
    XLSX.writeFile(wb, `Profit_And_Loss_${toDate || new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const renderHalfCells = (row: FlattenedPnlRow | undefined, isLeftHalf: boolean) => {
    const rightBorderCls = isLeftHalf ? 'border-r-2 border-slate-900' : 'border-r border-slate-900';

    if (!row) {
      return (
        <>
          <td className="border border-slate-900 py-1 px-1.5 align-top bg-white">&nbsp;</td>
          <td className="border border-slate-900 py-1 px-2 align-top bg-white">&nbsp;</td>
          <td className={`border border-slate-900 ${rightBorderCls} py-1 px-1.5 align-top bg-white`}>&nbsp;</td>
        </>
      );
    }

    if (row.kind === 'net-profit' || row.kind === 'net-loss') {
      const isProfitRow = row.kind === 'net-profit';
      const bgCls = isProfitRow ? 'bg-emerald-50 print:bg-slate-100' : 'bg-rose-50 print:bg-slate-100';
      const txtCls = isProfitRow
        ? 'text-emerald-900 print:text-slate-950'
        : 'text-rose-900 print:text-slate-950';
      return (
        <>
          <td className={`border border-slate-900 py-1.5 px-1.5 align-top cbs-num-cell font-bold text-[11px] ${bgCls} ${txtCls}`}>
            {Math.abs(row.prevAmount) >= 0.005 ? fmtCurrency(row.prevAmount) : '-'}
          </td>
          <td className={`border border-slate-900 py-1.5 px-2 align-top text-[11px] font-extrabold text-center ${bgCls} ${txtCls}`}>
            {row.label}
          </td>
          <td className={`border border-slate-900 ${rightBorderCls} py-1.5 px-1.5 align-top cbs-num-cell font-black text-[11.5px] ${bgCls} ${txtCls}`}>
            {Math.abs(row.currAmount) >= 0.005 ? fmtCurrency(row.currAmount) : '-'}
          </td>
        </>
      );
    }

    const node = row.node!;
    const isHead = row.level === 0 || node.isGroup;
    const prevVal = row.prevAmount;
    const currVal = row.currAmount;
    const isPrevNeg = prevVal < -0.004;
    const isCurrNeg = currVal < -0.004;
    const bgCls = isHead ? 'bg-slate-50/90' : 'bg-white';

    return (
      <>
        <td
          className={`border border-slate-900 py-1 px-1.5 align-top cbs-num-cell ${bgCls} ${
            isPrevNeg
              ? 'font-bold text-red-700 text-[10.5px]'
              : isHead
              ? 'font-bold text-slate-900 text-[11px]'
              : 'font-normal text-slate-700 text-[10.5px]'
          }`}
        >
          {Math.abs(prevVal) >= 0.005 ? fmtCurrency(prevVal) : '-'}
        </td>
        <td
          className={`border border-slate-900 py-1 px-2 align-top text-[11px] ${bgCls}`}
          style={{ paddingLeft: `${row.level * 0.75 + 0.35}rem` }}
        >
          {row.hasChildren ? (
            <button
              type="button"
              onClick={() => toggleCollapse(row.rowKey)}
              className="mr-1 w-3.5 h-3.5 inline-flex items-center justify-center rounded bg-primary/15 hover:bg-primary/25 text-primary font-bold text-[9px] cursor-pointer print:hidden select-none"
            >
              {row.isExpanded ? '-' : '+'}
            </button>
          ) : (
            <span className="mr-1 w-3.5 inline-block print:hidden"></span>
          )}
          <span
            className={`font-mono mr-1 ${
              isHead ? 'text-primary font-bold print:text-slate-950' : 'text-slate-500 font-normal'
            }`}
          >
            {node.isGroup
              ? node.displayOrder && node.displayOrder > 0
                ? `${node.displayOrder} -`
                : node.code
                ? `${node.code} -`
                : ''
              : `${node.code || node.id} -`}
          </span>
          <span className={isHead ? 'text-slate-950 font-extrabold tracking-tight' : 'text-slate-900 font-normal'}>
            {node.name}
          </span>
          {!isHead && isCurrNeg && (
            <span className="ml-1 text-[9px] font-bold text-red-700 bg-red-50 border border-red-200 px-1 rounded print:border-0">
              विपरीत
            </span>
          )}
        </td>
        <td
          className={`border border-slate-900 ${rightBorderCls} py-1 px-1.5 align-top cbs-num-cell ${bgCls} ${
            isCurrNeg
              ? 'font-bold text-red-700 text-[11px]'
              : isHead
              ? 'font-bold text-slate-950 text-[11px]'
              : 'font-normal text-slate-800 text-[10.5px]'
          }`}
        >
          {fmtCurrency(currVal)}
        </td>
      </>
    );
  };

  const maxPairedRows = Math.max(leftRows.length, rightRows.length);

  const filterControls = (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-600 whitespace-nowrap">आर्थिक वर्ष:</label>
        <select
          value={selectedFyId}
          onChange={(e) => handleFinancialYearChange(e.target.value)}
          className="h-6 border border-slate-300 rounded px-1.5 text-[10.5px] font-medium bg-white text-slate-800 focus:outline-none focus:border-primary w-24"
        >
          {financialYears.map((fy: any) => (
            <option key={fy.financialYearID} value={String(fy.financialYearID)}>
              {fy.yearCode}
            </option>
          ))}
          {selectedFyId === 'custom' && <option value="custom">कस्टम</option>}
        </select>
      </div>

      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-600 whitespace-nowrap">शाखा:</label>
        <select
          value={selectedBranchId}
          disabled={!isHOUser || branches.length <= 1}
          onChange={(e) => setSelectedBranchId(e.target.value)}
          className="h-6 border border-slate-300 rounded px-1.5 text-[10.5px] font-medium bg-white text-slate-800 focus:outline-none focus:border-primary w-28 sm:w-32 disabled:bg-slate-100 disabled:text-slate-600"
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

      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-600 whitespace-nowrap">पासून:</label>
        <CbsDateInput
          maxToday
          value={fromDate}
          onChange={(e) => handleManualDateChange('from', e.target.value)}
          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] font-medium bg-white text-slate-800 focus:outline-none focus:border-primary w-28"
        />
      </div>

      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-600 whitespace-nowrap">पर्यंत:</label>
        <CbsDateInput
          maxToday
          value={toDate}
          onChange={(e) => handleManualDateChange('to', e.target.value)}
          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] font-medium bg-white text-slate-800 focus:outline-none focus:border-primary w-28"
        />
      </div>

      <button
        type="button"
        onClick={fetchReport}
        disabled={loading}
        className="h-6 bg-primary hover:opacity-90 text-white px-2.5 rounded text-[11px] font-bold shadow-2xs transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
      >
        {loading ? <RefreshCw size={11} className="animate-spin" /> : <Search size={11} />}
        <span>पहा</span>
      </button>
    </div>
  );

  const toolbarSecondRow = (
    <div className="flex flex-wrap items-center justify-between gap-2 w-full text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex items-center gap-1">
          <label className="text-[10.5px] font-semibold text-slate-600 whitespace-nowrap">स्वाक्षरी:</label>
          <select
            value={signatureMode}
            onChange={(e) => setSignatureMode(e.target.value as PnlSignatureMode)}
            className="h-6 border border-slate-300 rounded px-1.5 text-[10.5px] bg-white text-slate-800 focus:outline-none focus:border-primary"
          >
            <option value="form-n-statutory">नमुना 'न' वैधानिक + लेखापरीक्षक</option>
            <option value="3-tier">३-स्तरीय स्वाक्षरी</option>
            <option value="4-tier">४-स्तरीय स्वाक्षरी</option>
          </select>
        </div>

        <label className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-slate-700 cursor-pointer select-none px-1.5 h-6 border border-slate-300 rounded bg-white">
          <input
            type="checkbox"
            checked={hideZeroNet}
            onChange={(e) => setHideZeroNet(e.target.checked)}
            className="accent-primary"
          />
          <span>शून्य निव्वळ खाती लपवा</span>
        </label>

        <button
          type="button"
          onClick={handleExpandAll}
          className="h-6 px-1.5 border border-slate-300 rounded bg-white hover:bg-slate-100 text-[10px] font-semibold text-slate-700 inline-flex items-center gap-0.5 cursor-pointer"
        >
          <ChevronsUpDown size={11} />
          <span>सर्व उघडा</span>
        </button>
        <button
          type="button"
          onClick={handleCollapseAll}
          className="h-6 px-1.5 border border-slate-300 rounded bg-white hover:bg-slate-100 text-[10px] font-semibold text-slate-700 inline-flex items-center gap-0.5 cursor-pointer"
        >
          <ChevronsDownUp size={11} />
          <span>सर्व बंद</span>
        </button>
      </div>

      <div className="relative w-44 sm:w-56">
        <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          placeholder="खर्च / उत्पन्न खाते शोधा..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full pl-6 pr-2 py-0.5 h-6 border border-slate-300 rounded text-[10.5px] focus:outline-none focus:border-primary bg-white"
        />
      </div>
    </div>
  );

  const summaryBanner =
    reportData || errorMessage ? (
      <div className="space-y-1.5">
        {errorMessage && (
          <div className="flex items-center gap-1.5 bg-red-50 border border-red-300 text-red-800 px-2.5 py-1.5 rounded text-[11px] font-semibold no-print">
            <AlertTriangle size={14} className="text-red-600 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {reportData && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-center text-xs">
              <div>
                <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">
                  एकूण उत्पन्न (Total Income)
                </span>
                <strong className="text-emerald-800 font-mono text-[11px]">
                  ₹ {fmtCurrency(totalIncome)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">
                  एकूण खर्च (Total Expense)
                </span>
                <strong className="text-rose-800 font-mono text-[11px]">
                  ₹ {fmtCurrency(totalExpense)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">
                  {netLoss > 0 ? 'निव्वळ तोटा (Net Loss)' : 'निव्वळ नफा (Net Profit)'}
                </span>
                {isProfitable ? (
                  <strong className="text-emerald-700 font-mono font-black text-[11.5px] inline-flex items-center gap-1">
                    <TrendingUp size={12} className="stroke-[2.5]" />
                    <span>₹ {fmtCurrency(netProfit)}</span>
                  </strong>
                ) : (
                  <strong className="text-rose-700 font-mono font-black text-[11.5px] inline-flex items-center gap-1">
                    <TrendingDown size={12} className="stroke-[2.5]" />
                    <span>₹ {fmtCurrency(netLoss)}</span>
                  </strong>
                )}
              </div>
              <div>
                <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">
                  नफा प्रमाण / OB लॉक
                </span>
                <div className="flex items-center gap-2">
                  <strong
                    className={`font-mono text-[10.5px] ${
                      Number(profitMarginPct) >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {profitMarginPct}%
                  </strong>
                  {reportData.isOpeningBalanceLocked ? (
                    <span className="text-emerald-700 font-bold text-[10px] inline-flex items-center gap-0.5">
                      <Lock size={10} /> लॉक
                    </span>
                  ) : (
                    <span className="text-amber-700 font-bold text-[10px] inline-flex items-center gap-0.5">
                      <Unlock size={10} /> अनलॉक
                    </span>
                  )}
                </div>
              </div>
              <div className="sm:text-right">
                <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">
                  तुलनात्मक कालावधी
                </span>
                <strong className="text-primary font-mono text-[10.5px]">
                  {reportData.isComparativePriorFy
                    ? `FY ${reportData.previousFinancialYearCode} विरुद्ध ${fyCodeDisplay}`
                    : reportData.isMidYearFromDate
                    ? 'मध्य-वर्ष कालावधी'
                    : `FY ${fyCodeDisplay}`}
                </strong>
              </div>
            </div>

            {((reportData.pendingVouchersCount || 0) > 0 || excludedIncomeExpOpenings.length > 0) && (
              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200 text-[10.5px] no-print">
                {(reportData.pendingVouchersCount || 0) > 0 && (
                  <div className="flex items-center gap-1 bg-amber-50 border border-amber-300 text-amber-900 px-2 py-0.5 rounded font-semibold">
                    <AlertTriangle size={12} className="text-amber-600 shrink-0" />
                    <span>
                      सूचना: निवडलेल्या कालावधीत <b>{reportData.pendingVouchersCount}</b> प्रलंबित (Pending) व्हाउचर्स
                      (₹{fmtCurrency(reportData.pendingVouchersAmount)}) मंजुरीअभावी नफा-तोट्यात समाविष्ट नाहीत.
                    </span>
                  </div>
                )}
                {excludedIncomeExpOpenings.length > 0 && (
                  <div className="flex items-center gap-1 bg-rose-50 border border-rose-300 text-rose-900 px-2 py-0.5 rounded font-semibold">
                    <FileWarning size={12} className="text-rose-700 shrink-0" />
                    <span>
                      ऑडिट सूचना: <b>{excludedIncomeExpOpenings.length}</b> उत्पन्न/खर्च खात्यांवर आरंभिक शिल्लक आढळली
                      (निव्वळ ₹{fmtCurrency(reportData.incomeExpenseOpeningNetDifference)}) — नफा-तोटा पत्रकात फक्त चालू
                      कालावधीचे व्यवहार मोजले जातात.
                    </span>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    ) : undefined;

  return (
    <CbsReportLayout
      defaultPaperSize={paperSize}
      allowPaperSizeToggle={true}
      titleStyle="ribbon"
      reportTitle="नमुना 'न' (नियम ६२ (१) पहा) — नफा-तोटा पत्रक"
      reportSubtitle="महाराष्ट्र सहकारी संस्था नियम, १९६१ — Profit & Loss Statement"
      periodText={periodTextStr}
      branchName={selectedBranchName}
      sansthaInfo={sansthaDetail}
      summaryBanner={summaryBanner}
      signatureTier={signatureMode === 'form-n-statutory' ? 'none' : signatureMode}
      signatureTitles={
        signatureMode === '4-tier'
          ? [
              { title: 'लिपिक / तयार करणार', subtitle: '(Clerk / Maker)' },
              { title: 'लेखापाल / तपासनीस', subtitle: '(Accountant / Checker)' },
              { title: 'शाखा व्यवस्थापक / मानद सचिव', subtitle: '(Manager / Secretary)' },
              { title: 'अध्यक्ष / संचालक मंडळ', subtitle: '(Chairman / Board of Directors)' }
            ]
          : [
              { title: 'लेखापाल / मुख्य हिशोबनीस', subtitle: '(Accountant)' },
              { title: 'शाखा व्यवस्थापक / मानद सचिव', subtitle: '(Manager / Secretary)' },
              { title: 'चेअरमन / व्हाईस चेअरमन', subtitle: '(Chairman / Vice-Chairman)' }
            ]
      }
      onExportExcel={handleExportExcel}
      extraToolbarControls={filterControls}
      toolbarSecondRow={toolbarSecondRow}
      isLoading={loading}
      hasData={Boolean(reportData)}
      preparedBy={user?.username || 'Admin'}
      emptyState={
        <div className="bg-white p-12 text-center text-slate-500 rounded-xs border border-slate-200 shadow-xs max-w-4xl mx-auto">
          <TrendingUp size={32} className="mx-auto mb-2 text-primary/40" />
          <p className="font-semibold text-xs">
            {errorMessage || 'माहिती लोड होत आहे किंवा उपलब्ध नाही.'}
          </p>
        </div>
      }
    >
      {reportData && (
        <div className="space-y-2.5">
          {/* Statutory Metadata Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 border border-slate-900 bg-slate-50 text-[10.5px] text-slate-900">
            <div>
              <span className="font-semibold text-slate-600">वैधानिक नमुना: </span>
              <span className="font-bold">महाराष्ट्र सहकारी संस्था नियम, १९६१ — नियम ६२ (१)</span>
            </div>
            <div className="flex flex-wrap items-center gap-3 font-mono">
              <span>
                <strong className="font-sans text-slate-600">नोंदणी क्र.: </strong>
                <strong>{sansthaDetail?.registrationNo || '-'}</strong>
              </span>
              <span>
                <strong className="font-sans text-slate-600">आर्थिक वर्ष: </strong>
                <strong>{fyCodeDisplay}</strong>
              </span>
              <span>
                <strong className="font-sans text-slate-600">शाखा: </strong>
                <strong className="font-sans">{selectedBranchName}</strong>
              </span>
            </div>
          </div>

          {/* Unified Single 6-Column T-Format P&L Table (100% Row-Aligned Across Multi-Page Prints) */}
          <table className="cbs-table w-full table-fixed border-collapse border border-slate-900 text-xs">
            <colgroup>
              <col style={{ width: '11.5%' }} />
              <col style={{ width: '27%' }} />
              <col style={{ width: '11.5%' }} />
              <col style={{ width: '11.5%' }} />
              <col style={{ width: '27%' }} />
              <col style={{ width: '11.5%' }} />
            </colgroup>
            <thead>
              <tr className="bg-slate-100 text-slate-900 border-b border-slate-900 text-center font-bold">
                <th className="border border-slate-900 py-1.5 px-1 text-center text-[10px]">
                  {prevColumnHeading}
                  <br />
                  <span className="font-mono">{previousYearLabel}</span>
                </th>
                <th className="border border-slate-900 py-1.5 px-2 text-center text-xs font-extrabold text-primary print:text-slate-950">
                  खर्च व तोटा बाजू (Expenditure)
                </th>
                <th className="border border-slate-900 border-r-2 py-1.5 px-1 text-center text-[10px]">
                  चालू वर्ष
                  <br />
                  <span className="font-mono">{currentYearLabel}</span>
                </th>
                <th className="border border-slate-900 py-1.5 px-1 text-center text-[10px]">
                  {prevColumnHeading}
                  <br />
                  <span className="font-mono">{previousYearLabel}</span>
                </th>
                <th className="border border-slate-900 py-1.5 px-2 text-center text-xs font-extrabold text-primary print:text-slate-950">
                  जमा व उत्पन्न बाजू (Income)
                </th>
                <th className="border border-slate-900 py-1.5 px-1 text-center text-[10px]">
                  चालू वर्ष
                  <br />
                  <span className="font-mono">{currentYearLabel}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {maxPairedRows === 0 ? (
                <tr>
                  <td colSpan={6} className="border border-slate-900 py-6 text-center text-slate-500 font-semibold">
                    निवडलेल्या कालावधीत कोणतेही उत्पन्न किंवा खर्च व्यवहार आढळले नाहीत.
                  </td>
                </tr>
              ) : (
                Array.from({ length: maxPairedRows }).map((_, idx) => (
                  <tr key={`pnl-pair-${idx}`} className="hover:bg-slate-50/60 transition-colors">
                    {renderHalfCells(leftRows[idx], true)}
                    {renderHalfCells(rightRows[idx], false)}
                  </tr>
                ))
              )}

              {/* Grand Total Row */}
              <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-b-2 border-slate-900 text-[11px] break-inside-avoid">
                <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell font-bold">
                  {fmtCurrency(grandLeftPrev)}
                </td>
                <td className="border border-slate-900 py-1.5 px-2 text-right font-extrabold uppercase tracking-wide">
                  एकूण खर्च व नफा:
                </td>
                <td className="border border-slate-900 border-r-2 py-1.5 px-1.5 cbs-num-cell font-black text-primary bg-primary/10 print:bg-slate-200 print:text-slate-950">
                  ₹ {fmtCurrency(grandLeftCurrent)}
                </td>
                <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell font-bold">
                  {fmtCurrency(grandRightPrev)}
                </td>
                <td className="border border-slate-900 py-1.5 px-2 text-right font-extrabold uppercase tracking-wide">
                  एकूण उत्पन्न व तोटा:
                </td>
                <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell font-black text-primary bg-primary/10 print:bg-slate-200 print:text-slate-950">
                  ₹ {fmtCurrency(grandRightCurrent)}
                </td>
              </tr>
            </tbody>
          </table>

          {/* MCS Rule 62(1) Statutory Board + Certified Auditor Sign-Off Block */}
          {signatureMode === 'form-n-statutory' && (
            <div className="border border-slate-900 bg-white p-3 space-y-4 break-inside-avoid text-[10.5px] text-slate-900">
              <div className="grid grid-cols-4 gap-4 pt-6 text-center">
                <div>
                  <div className="border-t border-slate-900 pt-1 font-bold">व्यवस्थापक / मानद सचिव</div>
                  <div className="text-[9.5px] text-slate-600">(Manager / Hon. Secretary)</div>
                </div>
                <div>
                  <div className="border-t border-slate-900 pt-1 font-bold">संचालक</div>
                  <div className="text-[9.5px] text-slate-600">(Director)</div>
                </div>
                <div>
                  <div className="border-t border-slate-900 pt-1 font-bold">उपाध्यक्ष / संचालक</div>
                  <div className="text-[9.5px] text-slate-600">(Vice-Chairman / Director)</div>
                </div>
                <div>
                  <div className="border-t border-slate-900 pt-1 font-bold">अध्यक्ष / चेअरमन</div>
                  <div className="text-[9.5px] text-slate-600">(Chairman)</div>
                </div>
              </div>

              <div className="border-t border-dashed border-slate-500 pt-2.5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div className="space-y-1 max-w-xl">
                  <div className="font-bold text-slate-950">
                    वैधानिक लेखापरीक्षक प्रमाणपत्र (Statutory Auditor&apos;s Certificate):
                  </div>
                  <p className="text-[10px] text-slate-700 leading-snug">
                    &ldquo;आमच्या समदिनांकित लेखापरीक्षण अहवालास अधीन राहून तपासले व बरोबर आढळले.&rdquo;
                    <br />
                    <span className="italic">
                      (Audited and found correct, subject to our audit report of even date.)
                    </span>
                  </p>
                  <div className="flex flex-wrap gap-6 pt-1 text-[10px] font-medium text-slate-800">
                    <span>ठिकाण (Place): ___________________</span>
                    <span>दिनांक (Date): ____/____/20____</span>
                    <span>पॅनेल / नोंदणी क्र.: ________________</span>
                  </div>
                </div>
                <div className="text-center min-w-[210px] pt-6 sm:pt-0">
                  <div className="border-t border-slate-900 pt-1 font-extrabold text-slate-950">
                    प्रमाणित लेखापरीक्षक / सहकार लेखापरीक्षक
                  </div>
                  <div className="text-[9.5px] text-slate-600">
                    (Certified Statutory Auditor / Govt. Auditor — शिक्का व स्वाक्षरी)
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </CbsReportLayout>
  );
}
