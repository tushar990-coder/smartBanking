import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import CbsReportLayout, { CbsPaperSize, formatDisplayDate } from './common/CbsReportLayout';
import {
  Search,
  RefreshCw,
  Scale,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Unlock,
  FileWarning,
  ShieldAlert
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
  openingBalance: number;
  openingType: string;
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

interface FormNDisclosures {
  registrationNo?: string | null;
  registrationDate?: string | null;
  financialYearCode?: string | null;
  activeLoanAccountsCount: number;
  totalLoanPrincipalOutstanding: number;
  overdueLoanAccountsCount: number;
  overdueLoanPrincipalAmount: number;
  receivableInterestAmount: number;
  overdueInterestAmount: number;
  activeLegalCasesCount: number;
  activeLegalCasesClaimAmount: number;
}

interface FlattenedRow {
  rowKey: string;
  node: ReportNode;
  level: number;
  hasChildren: boolean;
  isExpanded: boolean;
}

type FormNSignatureMode = 'form-n-statutory' | '3-tier' | '4-tier';

const fmtCurrency = (n: number | null | undefined) => {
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

const clampBusinessDateToFy = (startIso: string, endIso: string, businessDateStr?: string | null): string => {
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const safeEndIso = endIso > todayIso ? todayIso : endIso;
  const candidate = (businessDateStr ? businessDateStr.split('T')[0] : todayIso) || safeEndIso;
  if (candidate < startIso) return startIso;
  if (candidate > safeEndIso) return safeEndIso;
  return candidate;
};

const hasActivity = (node: ReportNode): boolean => {
  const selfHasActivity =
    Math.abs(Number(node.amount ?? 0)) >= 0.01 ||
    Math.abs(Number(node.previousYearAmount ?? 0)) >= 0.01;
  if (!node.children || node.children.length === 0) {
    return selfHasActivity;
  }
  return selfHasActivity || node.children.some((child) => hasActivity(child));
};

const filterActiveNodes = (nodes: ReportNode[]): ReportNode[] => {
  if (!nodes) return [];
  return nodes
    .filter((node) => hasActivity(node))
    .map((node) => ({
      ...node,
      children: node.children ? filterActiveNodes(node.children) : []
    }));
};

const flattenVisibleTree = (
  nodes: ReportNode[],
  sidePrefix: string,
  collapsedKeys: Set<string>,
  level = 0,
  parentPath = ''
): FlattenedRow[] => {
  const rows: FlattenedRow[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const rowKey = `${sidePrefix}:${parentPath}/${node.isGroup ? 'G' : 'L'}-${node.id || node.name}-${i}`;
    const hasChildren = Boolean(node.children && node.children.length > 0);
    const isExpanded = !collapsedKeys.has(rowKey);
    rows.push({ rowKey, node, level, hasChildren, isExpanded });
    if (hasChildren && isExpanded) {
      rows.push(...flattenVisibleTree(node.children, sidePrefix, collapsedKeys, level + 1, rowKey));
    }
  }
  return rows;
};

const flattenAllLevelsForExcel = (
  nodes: ReportNode[],
  level = 0
): { name: string; isGroup: boolean; previousYearAmount: number; amount: number }[] => {
  const result: { name: string; isGroup: boolean; previousYearAmount: number; amount: number }[] = [];
  if (!nodes) return result;
  const indent = '   '.repeat(level);
  for (const node of nodes) {
    const prefix = node.isGroup
      ? node.displayOrder && node.displayOrder > 0
        ? `${node.displayOrder} - `
        : node.code
        ? `${node.code} - `
        : ''
      : `${node.code || node.id} - `;
    result.push({
      name: `${indent}${prefix}${node.name}`,
      isGroup: node.isGroup || level === 0,
      previousYearAmount: Number(node.previousYearAmount ?? 0),
      amount: Number(node.amount ?? 0)
    });
    if (node.children && node.children.length > 0) {
      result.push(...flattenAllLevelsForExcel(node.children, level + 1));
    }
  }
  return result;
};

export default function BalanceSheetFormN() {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const [financialYears, setFinancialYears] = useState<any[]>([]);
  const [selectedFyId, setSelectedFyId] = useState<string>('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [paperSize] = useState<CbsPaperSize>('a4-landscape');
  const [signatureMode, setSignatureMode] = useState<FormNSignatureMode>('form-n-statutory');
  const [reportData, setReportData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);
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
        if (Array.isArray(response.data) && response.data.length > 0) {
          setSansthaDetail(response.data[0]);
        } else if (!Array.isArray(response.data)) {
          setSansthaDetail(response.data);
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

      if (resFy.data && Array.isArray(resFy.data)) {
        const sortedFys = [...resFy.data].sort(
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
            active.isActive
              ? clampBusinessDateToFy(startIso, endIso, user?.businessDate)
              : endIso
          );
        }
      }

      if (resBranches.data) {
        setBranches(resBranches.data);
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
    setToDate(
      fy.isActive ? clampBusinessDateToFy(startIso, endIso, user?.businessDate) : endIso
    );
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
      params.append('includeFormNDisclosures', 'true');
      if (selectedBranchId !== 'all') params.append('branchId', selectedBranchId);
      if (selectedFyId && selectedFyId !== 'custom') params.append('financialYearId', selectedFyId);

      const res = await axios.get(`/api/Reports/BalanceSheet?${params.toString()}`);
      if (reqId !== requestSeqRef.current) return;
      setReportData(res.data);
      setCollapsedKeys(new Set());
    } catch (error: any) {
      if (reqId !== requestSeqRef.current) return;
      console.error('Error fetching Form N Balance Sheet', error);
      const serverMsg = error?.response?.data?.message || error?.message || '';
      setErrorMessage(
        `नमुना 'न' ताळेबंद लोड करताना तांत्रिक त्रुटी आली.${serverMsg ? ` (${serverMsg})` : ''}`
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

  const activeLiabilities = useMemo(
    () => filterActiveNodes(reportData?.liabilities || []),
    [reportData]
  );
  const activeAssets = useMemo(
    () => filterActiveNodes(reportData?.assets || []),
    [reportData]
  );

  const flatLiabRows = useMemo(
    () => flattenVisibleTree(activeLiabilities, 'L', collapsedKeys),
    [activeLiabilities, collapsedKeys]
  );
  const flatAssetRows = useMemo(
    () => flattenVisibleTree(activeAssets, 'A', collapsedKeys),
    [activeAssets, collapsedKeys]
  );

  const totalLiabilities = Number(reportData?.totalLiabilities ?? 0);
  const totalAssets = Number(reportData?.totalAssets ?? 0);
  const totalPrevLiabilities = Number(reportData?.totalPreviousYearLiabilities ?? 0);
  const totalPrevAssets = Number(reportData?.totalPreviousYearAssets ?? 0);

  const difference = reportData ? Math.abs(totalLiabilities - totalAssets) : 0;
  const isTallied = reportData ? difference < 0.01 : false;
  const prevDifference = reportData ? Math.abs(totalPrevLiabilities - totalPrevAssets) : 0;
  const isPrevTallied = reportData ? prevDifference < 0.01 : true;

  const fallbackPrevDateStr = fromDate ? formatDisplayDate(getPreviousDayIso(fromDate)) : 'मागील वर्ष';
  const fallbackCurrDateStr = toDate ? formatDisplayDate(toDate) : 'चालू वर्ष';
  const previousYearLabel = reportData?.previousYearLabel || fallbackPrevDateStr;
  const currentYearLabel = reportData?.currentYearLabel || fallbackCurrDateStr;

  const selectedBranchName =
    selectedBranchId === 'all'
      ? 'सर्व शाखा (एकत्रित)'
      : branches.find((b) => String(b.branchID) === String(selectedBranchId))?.branchName || '';

  const disclosures: FormNDisclosures | null = reportData?.formNDisclosures || null;
  const regNoDisplay = disclosures?.registrationNo || sansthaDetail?.registrationNo || '-';
  const regDateDisplay = disclosures?.registrationDate
    ? formatDisplayDate(disclosures.registrationDate)
    : sansthaDetail?.registrationDate
    ? formatDisplayDate(sansthaDetail.registrationDate)
    : '-';
  const fyCodeDisplay =
    disclosures?.financialYearCode ||
    financialYears.find((y: any) => String(y.financialYearID) === selectedFyId)?.yearCode ||
    '-';

  const periodTextStr =
    fromDate && toDate
      ? `${formatDisplayDate(fromDate)} ते ${formatDisplayDate(toDate)} अखेर`
      : toDate
      ? `${formatDisplayDate(toDate)} अखेर`
      : '';

  const hasAuthCap = Boolean(
    reportData?.authorizedCapital &&
      (Number(reportData.authorizedCapital.currentYearAmount || 0) > 0 ||
        Number(reportData.authorizedCapital.previousYearAmount || 0) > 0)
  );

  const excludedLedgers: ExcludedOpeningLedger[] = reportData?.excludedOpeningLedgers || [];

  const handleExportExcel = () => {
    if (!reportData) {
      setErrorMessage('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
      return;
    }

    const liabList = flattenAllLevelsForExcel(activeLiabilities);
    const assetList = flattenAllLevelsForExcel(activeAssets);

    const authCap = reportData.authorizedCapital;
    if (
      authCap &&
      (Number(authCap.currentYearAmount || 0) > 0 || Number(authCap.previousYearAmount || 0) > 0)
    ) {
      const shareFaceVal = Number(authCap.shareFaceValue || 0);
      const shareCount = Number(authCap.currentYearShareCount || 0);
      const shareNote =
        shareCount > 0 && shareFaceVal > 0
          ? ` (${shareCount.toLocaleString('en-IN')} शेअर्स @ ₹${fmtCurrency(shareFaceVal)}${
              authCap.currentResolutionNo ? `, ठराव क्र. ${authCap.currentResolutionNo}` : ''
            })`
          : '';
      liabList.unshift({
        name: `अधिकृत भागभांडवल (केवळ माहितीसाठी / मेमो)${shareNote}`,
        isGroup: true,
        previousYearAmount: Number(authCap.previousYearAmount ?? 0),
        amount: Number(authCap.currentYearAmount ?? 0)
      });
      assetList.unshift({
        name: '',
        isGroup: false,
        previousYearAmount: Number.NaN,
        amount: Number.NaN
      });
    }

    const prevHeader = `${reportData.isMidYearFromDate ? 'पूर्वीची शिल्लक' : 'मागील वर्ष'} (${previousYearLabel})`;
    const currHeader = `चालू वर्ष (${currentYearLabel})`;

    const rows: (string | number)[][] = [];
    rows.push([sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित']);
    rows.push([
      `नोंदणी क्र.: ${regNoDisplay} | नोंदणी दि.: ${regDateDisplay} | शाखा: ${selectedBranchName} | आर्थिक वर्ष: ${fyCodeDisplay}`
    ]);
    rows.push(["नमुना 'न' (नियम ६२ (१) पहा) ताळेबंद — Form N Balance Sheet"]);
    rows.push([`कालावधी: ${periodTextStr}`]);
    rows.push([]);
    rows.push([
      prevHeader,
      'देयता आणि भांडवल (Liabilities)',
      currHeader,
      '',
      prevHeader,
      'मालमत्ता व येणी (Assets)',
      currHeader
    ]);

    const maxRows = Math.max(liabList.length, assetList.length);
    for (let i = 0; i < maxRows; i++) {
      const liab = liabList[i];
      const asset = assetList[i];
      rows.push([
        liab && !Number.isNaN(liab.previousYearAmount) ? liab.previousYearAmount : '',
        liab ? liab.name : '',
        liab && !Number.isNaN(liab.amount) ? liab.amount : '',
        '',
        asset && !Number.isNaN(asset.previousYearAmount) ? asset.previousYearAmount : '',
        asset ? asset.name : '',
        asset && !Number.isNaN(asset.amount) ? asset.amount : ''
      ]);
    }

    if (!isTallied || !isPrevTallied) {
      const liabCurDiff = totalAssets > totalLiabilities ? totalAssets - totalLiabilities : '';
      const assetCurDiff = totalLiabilities > totalAssets ? totalLiabilities - totalAssets : '';
      const liabPrevDiff =
        totalPrevAssets > totalPrevLiabilities ? totalPrevAssets - totalPrevLiabilities : '';
      const assetPrevDiff =
        totalPrevLiabilities > totalPrevAssets ? totalPrevLiabilities - totalPrevAssets : '';

      rows.push([
        liabPrevDiff,
        liabCurDiff !== '' || liabPrevDiff !== '' ? 'ताळेबंद तफावत (Difference in Balance Sheet)' : '',
        liabCurDiff,
        '',
        assetPrevDiff,
        assetCurDiff !== '' || assetPrevDiff !== '' ? 'ताळेबंद तफावत (Difference in Balance Sheet)' : '',
        assetCurDiff
      ]);
    }

    rows.push([]);
    rows.push([
      totalPrevLiabilities,
      'एकूण देयता (Total Liabilities)',
      totalLiabilities,
      '',
      totalPrevAssets,
      'एकूण मालमत्ता (Total Assets)',
      totalAssets
    ]);
    rows.push([
      '',
      isTallied
        ? 'ताळेबंद ताळा स्थिती: ताळेबंद जुळले (Tallied)'
        : `ताळेबंद ताळा स्थिती: Out of Tally (फरक ₹ ${fmtCurrency(difference)})`,
      '',
      '',
      '',
      reportData.isOpeningBalanceLocked
        ? 'आरंभिक शिल्लक स्थिती: लॉक व प्रमाणित (Verified)'
        : 'आरंभिक शिल्लक स्थिती: अनलॉक',
      ''
    ]);

    if (disclosures) {
      rows.push([]);
      rows.push(["नमुना 'न' (नियम ६२ (१)) वैधानिक खुलासे व तळटीपा (Statutory Disclosures)"]);
      rows.push([
        '',
        'सक्रिय कर्ज खाती व एकूण मुद्दल बाकी',
        disclosures.totalLoanPrincipalOutstanding,
        '',
        '',
        `सक्रिय कर्ज खाती संख्या: ${disclosures.activeLoanAccountsCount}`,
        ''
      ]);
      rows.push([
        '',
        `थकीत कर्ज खाती (${disclosures.overdueLoanAccountsCount}) — थकीत मुद्दल`,
        disclosures.overdueLoanPrincipalAmount,
        '',
        '',
        'एकूण येणे व्याज / थकीत व्याज',
        disclosures.overdueInterestAmount
      ]);
      rows.push([
        '',
        `संदिग्ध देणी / सक्रिय कलम १०१-९१ दावे (${disclosures.activeLegalCasesCount})`,
        disclosures.activeLegalCasesClaimAmount,
        '',
        '',
        'एकूण येणे व्याज (Receivable Interest)',
        disclosures.receivableInterestAmount
      ]);
    }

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
        const cellAddr = XLSX.utils.encode_cell({ r, c });
        const cell = ws[cellAddr];
        if (cell && typeof cell.v === 'number') {
          cell.z = '#,##,##0.00';
        }
      }
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Form N');
    XLSX.writeFile(wb, `Namuna_N_BalanceSheet_${toDate || new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const renderHalfCells = (row: FlattenedRow | undefined, isLeftHalf: boolean) => {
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

    const { node, level, hasChildren, isExpanded, rowKey } = row;
    const isHead = level === 0 || node.isGroup;
    const prevVal = Number(node.previousYearAmount ?? 0);
    const currVal = Number(node.amount ?? 0);
    const isCurrentNegative = currVal < -0.004;
    const isPrevNegative = prevVal < -0.004;
    const rowBgCls = isHead ? 'bg-slate-50/90' : 'bg-white';

    return (
      <>
        <td
          className={`border border-slate-900 py-1 px-1.5 align-top cbs-num-cell ${rowBgCls} ${
            isPrevNegative
              ? 'font-bold text-red-700 text-[10.5px]'
              : isHead
              ? 'font-bold text-slate-900 text-[11px]'
              : 'font-normal text-slate-700 text-[10.5px]'
          }`}
        >
          {Math.abs(prevVal) >= 0.005 ? fmtCurrency(prevVal) : '-'}
        </td>
        <td
          className={`border border-slate-900 py-1 px-2 align-top text-[11px] ${rowBgCls}`}
          style={{ paddingLeft: `${level * 0.75 + 0.35}rem` }}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={() => toggleCollapse(rowKey)}
              className="mr-1 w-3.5 h-3.5 inline-flex items-center justify-center rounded bg-primary/15 hover:bg-primary/25 text-primary font-bold text-[9px] cursor-pointer print:hidden select-none"
              title={isExpanded ? 'गट बंद करा' : 'गट उघडा'}
            >
              {isExpanded ? '-' : '+'}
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
          {!isHead && isCurrentNegative && (
            <span className="ml-1 text-[9px] font-bold text-red-700 bg-red-50 border border-red-200 px-1 rounded print:border-0">
              विपरीत
            </span>
          )}
        </td>
        <td
          className={`border border-slate-900 ${rightBorderCls} py-1 px-1.5 align-top cbs-num-cell ${rowBgCls} ${
            isCurrentNegative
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

  const maxPairedRows = Math.max(flatLiabRows.length, flatAssetRows.length);
  const showDifferenceRow = Boolean(reportData && (!isTallied || !isPrevTallied));
  const liabCurDiffVal = totalAssets > totalLiabilities ? totalAssets - totalLiabilities : 0;
  const assetCurDiffVal = totalLiabilities > totalAssets ? totalLiabilities - totalAssets : 0;
  const liabPrevDiffVal = totalPrevAssets > totalPrevLiabilities ? totalPrevAssets - totalPrevLiabilities : 0;
  const assetPrevDiffVal = totalPrevLiabilities > totalPrevAssets ? totalPrevLiabilities - totalPrevAssets : 0;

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
          disabled={!isHOUser}
          onChange={(e) => setSelectedBranchId(e.target.value)}
          className="h-6 border border-slate-300 rounded px-1.5 text-[10.5px] font-medium bg-white text-slate-800 focus:outline-none focus:border-primary w-28 sm:w-32 disabled:bg-slate-100 disabled:text-slate-600"
        >
          {isHOUser && <option value="all">सर्व शाखा (All)</option>}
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

      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-600 whitespace-nowrap">स्वाक्षरी:</label>
        <select
          value={signatureMode}
          onChange={(e) => setSignatureMode(e.target.value as FormNSignatureMode)}
          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] bg-white text-slate-800 focus:outline-none focus:border-primary"
        >
          <option value="form-n-statutory">नमुना 'न' वैधानिक + लेखापरीक्षक</option>
          <option value="3-tier">३-स्तरीय स्वाक्षरी</option>
          <option value="4-tier">४-स्तरीय स्वाक्षरी</option>
        </select>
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

  const summaryBanner = (reportData || errorMessage) ? (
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
                {hasAuthCap ? 'अधिकृत भागभांडवल (मेमो)' : 'नमुना न दिनांक'}
              </span>
              <strong className="text-primary font-mono text-[11px]">
                {hasAuthCap
                  ? `₹ ${fmtCurrency(reportData.authorizedCapital.currentYearAmount)}`
                  : toDate
                  ? `${formatDisplayDate(toDate)} अखेर`
                  : '-'}
              </strong>
            </div>
            <div>
              <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">एकूण देयता (Liabilities)</span>
              <strong className="text-slate-900 font-mono text-[11px]">₹ {fmtCurrency(totalLiabilities)}</strong>
            </div>
            <div>
              <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">एकूण मालमत्ता (Assets)</span>
              <strong className="text-slate-900 font-mono text-[11px]">₹ {fmtCurrency(totalAssets)}</strong>
            </div>
            <div>
              <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">आरंभिक शिल्लक लॉक</span>
              {reportData.isOpeningBalanceLocked ? (
                <strong className="text-emerald-700 font-bold text-[10.5px] inline-flex items-center gap-1">
                  <Lock size={11} className="stroke-[2.5]" />
                  <span>लॉक (Verified)</span>
                </strong>
              ) : (
                <strong className="text-amber-700 font-bold text-[10.5px] inline-flex items-center gap-1">
                  <Unlock size={11} className="stroke-[2.5]" />
                  <span>अनलॉक (Unverified)</span>
                </strong>
              )}
            </div>
            <div className="sm:text-right">
              <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">ताळेबंद ताळा स्थिती</span>
              {isTallied ? (
                <strong className="text-emerald-700 font-bold text-[11px] inline-flex items-center gap-1">
                  <CheckCircle2 size={12} className="stroke-[2.5]" />
                  <span>ताळेबंद जुळले (Tallied)</span>
                </strong>
              ) : (
                <strong className="text-red-700 font-mono font-bold text-[11px] inline-flex items-center gap-1">
                  <AlertTriangle size={12} className="stroke-[2.5]" />
                  <span>फरक: ₹ {fmtCurrency(difference)}</span>
                </strong>
              )}
            </div>
          </div>

          {((reportData.pendingVouchersCount || 0) > 0 || !isPrevTallied) && (
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200 text-[10.5px] no-print">
              {(reportData.pendingVouchersCount || 0) > 0 && (
                <div className="flex items-center gap-1 bg-amber-50 border border-amber-300 text-amber-900 px-2 py-0.5 rounded font-semibold">
                  <AlertTriangle size={12} className="text-amber-600 shrink-0" />
                  <span>
                    सूचना: निवडलेल्या तारखेपर्यंत <b>{reportData.pendingVouchersCount}</b> प्रलंबित (Pending) व्हाउचर्स (एकूण ₹
                    {fmtCurrency(reportData.pendingVouchersAmount)}) मंजुरीअभावी ताळेबंदात समाविष्ट नाहीत.
                  </span>
                </div>
              )}
              {!isPrevTallied && (
                <div className="flex items-center gap-1 bg-red-50 border border-red-300 text-red-800 px-2 py-0.5 rounded font-semibold">
                  <AlertTriangle size={12} className="text-red-600 shrink-0" />
                  <span>मागील वर्षाचा ताळमेळ फरक: ₹{fmtCurrency(prevDifference)}</span>
                </div>
              )}
            </div>
          )}

          {excludedLedgers.length > 0 && (
            <div className="mt-1.5 bg-rose-50/90 border border-rose-300 rounded p-2 text-[10.5px] text-rose-950 no-print">
              <div className="flex items-center gap-1.5 font-bold text-rose-900 mb-1">
                <FileWarning size={13} className="text-rose-700 shrink-0" />
                <span>
                  ऑडिट डायग्नॉस्टिक: खालील {excludedLedgers.length} उत्पन्न/खर्च किंवा गट नसलेल्या खात्यांवर आरंभिक शिल्लक
                  आढळली आहे (निव्वळ तफावत प्रभाव: ₹{fmtCurrency(reportData.excludedOpeningNetDifference)}) — ताळेबंदात फक्त
                  देयता व मालमत्ता खातीच मोजली जातात:
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[10px] bg-white">
                  <thead>
                    <tr className="bg-rose-100 text-rose-950 font-bold">
                      <th className="border border-rose-200 px-1.5 py-0.5 text-left">कोड</th>
                      <th className="border border-rose-200 px-1.5 py-0.5 text-left">खाते नाव</th>
                      <th className="border border-rose-200 px-1.5 py-0.5 text-left">गट</th>
                      <th className="border border-rose-200 px-1.5 py-0.5 text-left">प्रकार</th>
                      <th className="border border-rose-200 px-1.5 py-0.5 text-right">आरंभिक शिल्लक (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {excludedLedgers.map((item) => (
                      <tr key={item.ledgerID}>
                        <td className="border border-rose-200 px-1.5 py-0.5 font-mono">{item.ledgerCode}</td>
                        <td className="border border-rose-200 px-1.5 py-0.5 font-semibold">{item.ledgerName}</td>
                        <td className="border border-rose-200 px-1.5 py-0.5">{item.groupName}</td>
                        <td className="border border-rose-200 px-1.5 py-0.5 font-mono">{item.rootNature}</td>
                        <td className="border border-rose-200 px-1.5 py-0.5 text-right font-mono font-bold">
                          {fmtCurrency(item.openingBalance)} {item.openingBalanceType}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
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
      reportTitle="नमुना 'न' (नियम ६२ (१) पहा) ताळेबंद"
      reportSubtitle="महाराष्ट्र सहकारी संस्था नियम, १९६१ — Form N Statutory Balance Sheet"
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
      isLoading={loading}
      hasData={Boolean(reportData)}
      preparedBy={user?.username || 'Admin'}
      emptyState={
        <div className="bg-white p-12 text-center text-slate-500 rounded-xs border border-slate-200 shadow-xs max-w-4xl mx-auto">
          <Scale size={32} className="mx-auto mb-2 text-primary/40" />
          <p className="font-semibold text-xs">
            {errorMessage || 'माहिती लोड होत आहे किंवा उपलब्ध नाही.'}
          </p>
        </div>
      }
    >
      {reportData && (
        <div className="space-y-2.5">
          {/* Statutory Form 'N' Metadata Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 border border-slate-900 bg-slate-50 text-[10.5px] text-slate-900">
            <div>
              <span className="font-semibold text-slate-600">वैधानिक नमुना: </span>
              <span className="font-bold">महाराष्ट्र सहकारी संस्था नियम, १९६१ — नियम ६२ (१)</span>
            </div>
            <div className="flex flex-wrap items-center gap-3 font-mono">
              <span>
                <strong className="font-sans text-slate-600">नोंदणी क्र.: </strong>
                <strong>{regNoDisplay}</strong>
              </span>
              <span>
                <strong className="font-sans text-slate-600">नोंदणी दि.: </strong>
                <strong>{regDateDisplay}</strong>
              </span>
              <span>
                <strong className="font-sans text-slate-600">आर्थिक वर्ष: </strong>
                <strong>{fyCodeDisplay}</strong>
              </span>
            </div>
          </div>

          {/* Unified Single 6-Column Form 'N' Table (100% Row-Aligned Across Multi-Page Prints) */}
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
                  {reportData.isMidYearFromDate ? 'पूर्वीची शिल्लक' : 'मागील वर्ष'}
                  <br />
                  <span className="font-mono">{previousYearLabel}</span>
                </th>
                <th className="border border-slate-900 py-1.5 px-2 text-center text-xs font-extrabold text-primary print:text-slate-950">
                  देयता आणि भांडवल (Liabilities)
                </th>
                <th className="border border-slate-900 border-r-2 py-1.5 px-1 text-center text-[10px]">
                  चालू वर्ष
                  <br />
                  <span className="font-mono">{currentYearLabel}</span>
                </th>
                <th className="border border-slate-900 py-1.5 px-1 text-center text-[10px]">
                  {reportData.isMidYearFromDate ? 'पूर्वीची शिल्लक' : 'मागील वर्ष'}
                  <br />
                  <span className="font-mono">{previousYearLabel}</span>
                </th>
                <th className="border border-slate-900 py-1.5 px-2 text-center text-xs font-extrabold text-primary print:text-slate-950">
                  मालमत्ता व येणी (Assets)
                </th>
                <th className="border border-slate-900 py-1.5 px-1 text-center text-[10px]">
                  चालू वर्ष
                  <br />
                  <span className="font-mono">{currentYearLabel}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {hasAuthCap && (
                <tr className="bg-primary/5 print:bg-white font-bold text-slate-950 border-b-4 border-double border-slate-900">
                  <td className="border border-slate-900 py-1.5 px-1.5 align-top cbs-num-cell font-bold text-slate-900 text-[11px]">
                    {Number(reportData.authorizedCapital.previousYearAmount || 0) > 0
                      ? fmtCurrency(reportData.authorizedCapital.previousYearAmount)
                      : '-'}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 align-top text-[11px]">
                    <div className="font-extrabold text-slate-950 tracking-tight">
                      अधिकृत भागभांडवल
                      {selectedBranchId !== 'all' && (
                        <span className="ml-1 text-[9.5px] font-semibold text-slate-600">(संस्था स्तर)</span>
                      )}
                    </div>
                    {(Number(reportData.authorizedCapital.currentYearShareCount || 0) > 0 ||
                      Number(reportData.authorizedCapital.shareFaceValue || 0) > 0) && (
                      <div className="text-[9.5px] font-normal text-slate-600 leading-tight">
                        {Number(reportData.authorizedCapital.currentYearShareCount || 0).toLocaleString('en-IN')}{' '}
                        शेअर्स @ ₹{fmtCurrency(reportData.authorizedCapital.shareFaceValue)} प्रमाणे
                        {reportData.authorizedCapital.currentResolutionNo
                          ? ` (ठराव क्र. ${reportData.authorizedCapital.currentResolutionNo})`
                          : ''}{' '}
                        — केवळ माहितीसाठी (मेमो)
                      </div>
                    )}
                  </td>
                  <td className="border border-slate-900 border-r-2 py-1.5 px-1.5 align-top cbs-num-cell font-bold text-slate-950 text-[11px]">
                    {Number(reportData.authorizedCapital.currentYearAmount || 0) > 0
                      ? fmtCurrency(reportData.authorizedCapital.currentYearAmount)
                      : '-'}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-1.5 align-top bg-white">&nbsp;</td>
                  <td className="border border-slate-900 py-1.5 px-2 align-top bg-white">&nbsp;</td>
                  <td className="border border-slate-900 py-1.5 px-1.5 align-top bg-white">&nbsp;</td>
                </tr>
              )}

              {Array.from({ length: maxPairedRows }).map((_, idx) => (
                <tr key={`pair-${idx}`} className="hover:bg-slate-50/60 transition-colors">
                  {renderHalfCells(flatLiabRows[idx], true)}
                  {renderHalfCells(flatAssetRows[idx], false)}
                </tr>
              ))}

              {showDifferenceRow && (
                <tr className="bg-red-50/90 print:bg-white font-bold text-red-800 border-t border-slate-900">
                  <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell text-[10.5px]">
                    {liabPrevDiffVal >= 0.01 ? fmtCurrency(liabPrevDiffVal) : '-'}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-[10.5px]">
                    {liabCurDiffVal >= 0.01 || liabPrevDiffVal >= 0.01
                      ? 'ताळेबंद तफावत (Difference in Balance Sheet)'
                      : ''}
                  </td>
                  <td className="border border-slate-900 border-r-2 py-1.5 px-1.5 cbs-num-cell text-[10.5px]">
                    {liabCurDiffVal >= 0.01 ? fmtCurrency(liabCurDiffVal) : '-'}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell text-[10.5px]">
                    {assetPrevDiffVal >= 0.01 ? fmtCurrency(assetPrevDiffVal) : '-'}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-2 text-[10.5px]">
                    {assetCurDiffVal >= 0.01 || assetPrevDiffVal >= 0.01
                      ? 'ताळेबंद तफावत (Difference in Balance Sheet)'
                      : ''}
                  </td>
                  <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell text-[10.5px]">
                    {assetCurDiffVal >= 0.01 ? fmtCurrency(assetCurDiffVal) : '-'}
                  </td>
                </tr>
              )}

              {/* Grand Total Row */}
              <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-b-2 border-slate-900 text-[11px] break-inside-avoid">
                <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell font-bold">
                  {fmtCurrency(totalPrevLiabilities)}
                </td>
                <td className="border border-slate-900 py-1.5 px-2 text-right font-extrabold uppercase tracking-wide">
                  एकूण देयता (Total Liabilities):
                </td>
                <td className="border border-slate-900 border-r-2 py-1.5 px-1.5 cbs-num-cell font-black text-primary bg-primary/10 print:bg-slate-200 print:text-slate-950">
                  ₹ {fmtCurrency(totalLiabilities)}
                </td>
                <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell font-bold">
                  {fmtCurrency(totalPrevAssets)}
                </td>
                <td className="border border-slate-900 py-1.5 px-2 text-right font-extrabold uppercase tracking-wide">
                  एकूण मालमत्ता (Total Assets):
                </td>
                <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell font-black text-primary bg-primary/10 print:bg-slate-200 print:text-slate-950">
                  ₹ {fmtCurrency(totalAssets)}
                </td>
              </tr>
            </tbody>
          </table>

          {/* MCS Rule 62(1) Form 'N' Statutory Disclosures & Footnotes */}
          {disclosures && (
            <div className="border border-slate-900 bg-white text-[10.5px] text-slate-900 break-inside-avoid">
              <div className="bg-slate-100 border-b border-slate-900 px-2.5 py-1 font-extrabold text-slate-950 flex items-center justify-between">
                <span className="inline-flex items-center gap-1">
                  <ShieldAlert size={12} className="text-primary print:text-slate-900" />
                  नमुना 'न' (नियम ६२ (१)) — वैधानिक खुलासे व तळटीपा (Statutory Disclosures &amp; Footnotes)
                </span>
                <span className="font-mono text-[9.5px] font-semibold text-slate-600">
                  स्थिती दिनांक: {currentYearLabel}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-900">
                <div className="p-2 space-y-1">
                  <div className="font-bold text-slate-950 underline underline-offset-2">
                    १. कर्जे, थकीत कर्जे व थकीत व्याज तपशील (Overdue Loans &amp; Interest):
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[10px]">
                    <span className="text-slate-700">सक्रिय कर्ज खाती संख्या:</span>
                    <span className="text-right font-mono font-bold">
                      {disclosures.activeLoanAccountsCount.toLocaleString('en-IN')} खाती
                    </span>
                    <span className="text-slate-700">एकूण कर्ज मुद्दल बाकी (Sub-Ledger):</span>
                    <span className="text-right font-mono font-bold">
                      ₹ {fmtCurrency(disclosures.totalLoanPrincipalOutstanding)}
                    </span>
                    <span className="text-slate-700">थकीत कर्ज खाती / मुद्दल (Overdue):</span>
                    <span className="text-right font-mono font-bold text-rose-800 print:text-slate-950">
                      {disclosures.overdueLoanAccountsCount.toLocaleString('en-IN')} खाती / ₹{' '}
                      {fmtCurrency(disclosures.overdueLoanPrincipalAmount)}
                    </span>
                    <span className="text-slate-700">एकूण येणे व्याज / थकीत व्याज:</span>
                    <span className="text-right font-mono font-bold">
                      ₹ {fmtCurrency(disclosures.receivableInterestAmount)} / ₹{' '}
                      {fmtCurrency(disclosures.overdueInterestAmount)}
                    </span>
                  </div>
                </div>

                <div className="p-2 space-y-1">
                  <div className="font-bold text-slate-950 underline underline-offset-2">
                    २. संदिग्ध देणी, कायदेशीर प्रकरणे व तळटीपा (Contingent Liabilities):
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[10px]">
                    <span className="text-slate-700">सक्रिय कलम १०१ / ९१ वसुली दावे:</span>
                    <span className="text-right font-mono font-bold">
                      {disclosures.activeLegalCasesCount.toLocaleString('en-IN')} प्रकरणे
                    </span>
                    <span className="text-slate-700">एकूण कायदेशीर दावा रक्कम:</span>
                    <span className="text-right font-mono font-bold">
                      ₹ {fmtCurrency(disclosures.activeLegalCasesClaimAmount)}
                    </span>
                    <span className="text-slate-700">बँक गॅरंटी / अन्य संदिग्ध देणी:</span>
                    <span className="text-right font-semibold text-slate-700">निरंक / स्वतंत्र परिशिष्टानुसार</span>
                  </div>
                  <p className="text-[9.5px] text-slate-600 pt-0.5 border-t border-slate-200 leading-snug">
                    टीप: अधिकृत भागभांडवल ही केवळ माहितीपर (Memo) नोंद असून ताळेबंदाच्या एकूण बेरजेत समाविष्ट नाही.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* MCS Rule 62(1) Statutory Board + Certified Auditor Sign-Off Block */}
          {signatureMode === 'form-n-statutory' && (
            <div className="border border-slate-900 bg-white p-3 space-y-4 break-inside-avoid text-[10.5px] text-slate-900">
              {/* Row 1: Society Office Bearers */}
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

              {/* Row 2: Certified Statutory Auditor Sign-Off */}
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
