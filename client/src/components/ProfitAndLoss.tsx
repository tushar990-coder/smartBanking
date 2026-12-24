import React, { useState, useEffect, useRef, useMemo } from 'react';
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
  getPdfAuthHeaders,
  parsePaperPreset,
  postQuestPdfBlob,
} from '../utils/cbsPdfReportUtils';

export interface ProfitAndLossProps {
  onClose?: () => void;
}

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

interface PnlPdfRow {
  label: string;
  level: number;
  isGroup: boolean;
  isNetRow: boolean;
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

const filterPnlTree = (nodes: ReportNode[], hideZeroNet: boolean): ReportNode[] => {
  if (!nodes || nodes.length === 0) return [];
  return nodes
    .map((node) => {
      const hasChildren = Boolean(node.children && node.children.length > 0);
      if (hasChildren) {
        const filteredChildren = filterPnlTree(node.children, hideZeroNet);
        const groupSelfNonZero =
          Math.abs(Number(node.amount ?? 0)) >= 0.01 ||
          Math.abs(Number(node.previousYearAmount ?? 0)) >= 0.01;
        if (filteredChildren.length > 0) return { ...node, children: filteredChildren };
        if (!hideZeroNet && groupSelfNonZero) return { ...node, children: [] };
        return null;
      }
      const leafNonZero =
        Math.abs(Number(node.amount ?? 0)) >= 0.01 ||
        Math.abs(Number(node.previousYearAmount ?? 0)) >= 0.01;
      if (hideZeroNet && !leafNonZero) return null;
      return node;
    })
    .filter((n): n is ReportNode => n !== null);
};

const flattenForPdf = (nodes: ReportNode[], level = 0): PnlPdfRow[] => {
  const res: PnlPdfRow[] = [];
  for (const n of nodes || []) {
    const prefix = n.isGroup
      ? n.displayOrder && n.displayOrder > 0
        ? `${n.displayOrder} - `
        : n.code
        ? `${n.code} - `
        : ''
      : `${n.code || n.id} - `;
    res.push({
      label: `${prefix}${n.name}`,
      level,
      isGroup: Boolean(n.isGroup || level === 0),
      isNetRow: false,
      prevAmount: Number(n.previousYearAmount ?? 0),
      currAmount: Number(n.amount ?? 0)
    });
    if (n.children && n.children.length > 0) {
      res.push(...flattenForPdf(n.children, level + 1));
    }
  }
  return res;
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

export default function ProfitAndLoss({ onClose }: ProfitAndLossProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);

  const [financialYears, setFinancialYears] = useState<any[]>([]);
  const [selectedFyId, setSelectedFyId] = useState<string>('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');
  const [signatureMode, setSignatureMode] = useState<PnlSignatureMode>('form-n-statutory');
  const [reportData, setReportData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);
  const [hideZeroNet, setHideZeroNet] = useState(true);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('ProfitAndLoss.pdf');

  const pdfUrlRef = useRef<string | null>(null);
  const requestSeqRef = useRef(0);
  const sansthaRef = useRef<any>(null);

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

      const branchesData = typeof resBranches.data === 'string' ? JSON.parse(resBranches.data) : resBranches.data;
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

      const res = await axios.get(`/api/Reports/ProfitAndLoss?${params.toString()}`, {
        headers: getPdfAuthHeaders(user?.token)
      });
      if (reqId !== requestSeqRef.current) return;
      setReportData(res.data);
    } catch (error: any) {
      if (reqId !== requestSeqRef.current) return;
      console.error('Error fetching P&L', error);
      if (error instanceof UnauthorizedPdfError || error?.response?.status === 401) {
        const msg = 'सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.';
        setErrorMessage(msg);
        toast.error(msg);
      } else {
        const serverMsg = error?.response?.data?.message || error?.message || '';
        setErrorMessage(`नफा-तोटा पत्रक लोड करताना तांत्रिक त्रुटी आली.${serverMsg ? ` (${serverMsg})` : ''}`);
      }
      setLoading(false);
    }
  };

  useEffect(() => {
    if (fromDate && toDate) {
      fetchReport();
    }
  }, [fromDate, toDate, selectedBranchId, selectedFyId]);

  const filteredExpenses = useMemo(
    () => filterPnlTree(reportData?.expenses || [], hideZeroNet),
    [reportData, hideZeroNet]
  );

  const filteredIncomes = useMemo(
    () => filterPnlTree(reportData?.incomes || [], hideZeroNet),
    [reportData, hideZeroNet]
  );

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

  const profitMarginPct =
    totalIncome >= 0.01 ? (((totalIncome - totalExpense) / totalIncome) * 100).toFixed(2) : '0.00';

  const selectedBranchName =
    selectedBranchId === 'all'
      ? 'सर्व शाखा (एकत्रित)'
      : branches.find((b) => String(b.branchID) === String(selectedBranchId))?.branchName ||
        (branches.length === 1 ? branches[0].branchName : '');

  const fyCodeDisplay =
    reportData?.financialYearCode ||
    financialYears.find((y: any) => String(y.financialYearID) === selectedFyId)?.yearCode ||
    '-';

  const previousYearLabel = reportData?.previousYearLabel || (fromDate ? formatDateDmy(getPreviousDayIso(fromDate)) : 'मागील वर्ष');
  const currentYearLabel = reportData?.currentYearLabel || (toDate ? formatDateDmy(toDate) : 'चालू वर्ष');
  const prevColumnHeading = reportData?.isMidYearFromDate
    ? 'पूर्वीचा कालावधी'
    : reportData?.isComparativePriorFy && reportData?.previousFinancialYearCode
    ? `मागील वर्ष (${reportData.previousFinancialYearCode})`
    : 'मागील वर्ष';

  useEffect(() => {
    if (!reportData) return;
    let active = true;
    const renderPdf = async () => {
      setLoading(true);
      setErrorMessage(null);
      try {
        const s = sansthaRef.current || sansthaDetail;
        const { format, orientation } = parsePaperPreset(paperPreset);

        const expRows = flattenForPdf(filteredExpenses);
        if (netProfit > 0 || prevNetProfit > 0) {
          expRows.push({
            label: 'चालू वर्षाचा निव्वळ नफा (Net Profit)',
            level: 0,
            isGroup: false,
            isNetRow: true,
            prevAmount: prevNetProfit,
            currAmount: netProfit
          });
        }

        const incRows = flattenForPdf(filteredIncomes);
        if (netLoss > 0 || prevNetLoss > 0) {
          incRows.push({
            label: 'चालू वर्षाचा निव्वळ तोटा (Net Loss)',
            level: 0,
            isGroup: false,
            isNetRow: true,
            prevAmount: prevNetLoss,
            currAmount: netLoss
          });
        }

        const payload = {
          sansthaName: s?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(s),
          regNo: s?.registrationNo || '-',
          regDate: s?.registrationDate ? formatDateDmy(s.registrationDate) : '-',
          branchName: selectedBranchName || 'सर्व शाखा',
          financialYearCode: fyCodeDisplay === '-' ? '' : fyCodeDisplay,
          fromDate,
          toDate,
          previousYearHeading: prevColumnHeading,
          previousYearLabel,
          currentYearLabel,
          signatureMode,
          expenseRows: expRows,
          incomeRows: incRows,
          grandLeftPrev,
          grandLeftCurr: grandLeftCurrent,
          grandRightPrev,
          grandRightCurr: grandRightCurrent,
          netProfit,
          netLoss,
          format,
          orientation
        };

        const blob = await postQuestPdfBlob('/api/ReportPdf/ProfitAndLoss', payload, user?.token);
        if (!active) return;
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        const nextUrl = URL.createObjectURL(blob);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
        const orientTag = orientation === 'portrait' ? 'Portrait' : 'Landscape';
        setFilename(`ProfitAndLoss_${format}_${orientTag}_${toDate}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setErrorMessage(err.message);
          toast.error(err.message);
        } else {
          setErrorMessage(err?.message || 'नफा-तोटा PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    renderPdf();
    return () => { active = false; };
  }, [reportData, filteredExpenses, filteredIncomes, paperPreset, signatureMode, sansthaDetail, selectedBranchName, fyCodeDisplay]);

  const handleExportExcel = () => {
    if (!reportData) {
      toast.error('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
      return;
    }

    const expList = flattenAllLevelsForExcel(filteredExpenses);
    const incList = flattenAllLevelsForExcel(filteredIncomes);

    if (netProfit > 0 || prevNetProfit > 0) {
      expList.push({ name: 'चालू वर्षाचा निव्वळ नफा (Net Profit)', isGroup: true, prev: prevNetProfit, curr: netProfit });
    }
    if (netLoss > 0 || prevNetLoss > 0) {
      incList.push({ name: 'चालू वर्षाचा निव्वळ तोटा (Net Loss)', isGroup: true, prev: prevNetLoss, curr: netLoss });
    }

    const prevColLabel = `${prevColumnHeading} (${previousYearLabel})`;
    const currColLabel = `चालू वर्ष (${currentYearLabel})`;
    const regNo = sansthaDetail?.registrationNo || '-';
    const regDate = sansthaDetail?.registrationDate ? formatDateDmy(sansthaDetail.registrationDate) : '-';
    const periodTextStr = `${formatDateDmy(fromDate)} ते ${formatDateDmy(toDate)} कालावधीकरिता`;

    const rows: (string | number)[][] = [];
    rows.push([sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित']);
    rows.push([`नोंदणी क्र.: ${regNo} | नोंदणी दि.: ${regDate} | शाखा: ${selectedBranchName} | आर्थिक वर्ष: ${fyCodeDisplay}`]);
    rows.push(["नमुना 'न' (नियम ६२ (१) पहा) — नफा-तोटा पत्रक (Profit & Loss Statement)"]);
    rows.push([`कालावधी: ${periodTextStr}`]);
    rows.push([]);
    rows.push([prevColLabel, 'खर्च व तोटा बाजू (Expenditure)', currColLabel, '', prevColLabel, 'जमा व उत्पन्न बाजू (Income)', currColLabel]);

    const maxRows = Math.max(expList.length, incList.length);
    for (let i = 0; i < maxRows; i++) {
      const exp = expList[i];
      const inc = incList[i];
      rows.push([exp ? exp.prev : '', exp ? exp.name : '', exp ? exp.curr : '', '', inc ? inc.prev : '', inc ? inc.name : '', inc ? inc.curr : '']);
    }

    rows.push([]);
    rows.push([grandLeftPrev, 'एकूण खर्च व नफा (Total Expenditure & Profit)', grandLeftCurrent, '', grandRightPrev, 'एकूण उत्पन्न व तोटा (Total Income & Loss)', grandRightCurrent]);
    rows.push([]);
    rows.push([
      '',
      `एकूण उत्पन्न: ₹${fmtCurrency(totalIncome)} | एकूण खर्च: ₹${fmtCurrency(totalExpense)}`,
      '',
      '',
      '',
      netProfit > 0 ? `निव्वळ नफा: ₹${fmtCurrency(netProfit)} (नफा प्रमाण: ${profitMarginPct}%)` : netLoss > 0 ? `निव्वळ तोटा: ₹${fmtCurrency(netLoss)}` : 'ना नफा ना तोटा (₹0.00)',
      ''
    ]);

    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 18 }, { wch: 42 }, { wch: 18 }, { wch: 3 }, { wch: 18 }, { wch: 42 }, { wch: 18 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Profit & Loss');
    XLSX.writeFile(wb, `Profit_And_Loss_${toDate || new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const toolbarControls = (
    <>
      <select
        value={selectedFyId}
        onChange={(e) => handleFinancialYearChange(e.target.value)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-24 shrink-0"
      >
        {financialYears.map((fy: any) => (
          <option key={fy.financialYearID} value={String(fy.financialYearID)}>
            {fy.yearCode}
          </option>
        ))}
        {selectedFyId === 'custom' && <option value="custom">कस्टम</option>}
      </select>

      <select
        value={selectedBranchId}
        disabled={!isHOUser || branches.length <= 1}
        onChange={(e) => setSelectedBranchId(e.target.value)}
        className="h-6 border border-white/40 rounded px-1.5 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-28 disabled:bg-slate-100 disabled:text-slate-600 shrink-0"
      >
        {isHOUser && branches.length > 1 && <option value="all">सर्व शाखा</option>}
        {(isHOUser || !lockedBranchId ? branches : branches.filter((b) => Number(b.branchID) === Number(lockedBranchId))).map((b) => (
          <option key={b.branchID} value={b.branchID.toString()}>
            {b.branchName}
          </option>
        ))}
      </select>

      <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1 h-6 shrink-0">
        <CbsDateInput
          maxToday
          value={fromDate}
          onChange={(e) => handleManualDateChange('from', e.target.value)}
          className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[92px]"
        />
        <span className="text-[10px] text-slate-500 font-bold">ते</span>
        <CbsDateInput
          maxToday
          value={toDate}
          onChange={(e) => handleManualDateChange('to', e.target.value)}
          className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[92px]"
        />
      </div>

      <label className="flex items-center gap-1 text-[11px] font-semibold text-white cursor-pointer shrink-0">
        <input
          type="checkbox"
          checked={hideZeroNet}
          onChange={(e) => setHideZeroNet(e.target.checked)}
          className="accent-amber-300"
        />
        <span>शून्य लपवा</span>
      </label>

      <select
        value={signatureMode}
        onChange={(e) => setSignatureMode(e.target.value as PnlSignatureMode)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="form-n-statutory">नमुना 'न' स्वाक्षरी</option>
        <option value="4-tier">४-स्तर</option>
        <option value="3-tier">३-स्तर</option>
      </select>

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
      title="नफा-तोटा पत्रक (Profit & Loss)"
      pdfUrl={pdfUrl}
      filename={filename}
      loading={loading}
      loadingText="नफा-तोटा पत्रक QuestPDF तयार होत आहे..."
      error={errorMessage}
      onView={fetchReport}
      onExportExcel={handleExportExcel}
      hasData={Boolean(reportData)}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
