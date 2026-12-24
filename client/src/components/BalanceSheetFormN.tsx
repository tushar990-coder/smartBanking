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

export interface BalanceSheetFormNProps {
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
  openingBalance: number;
  openingType: string;
  children: ReportNode[];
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

type FormNSignatureMode = 'form-n-statutory' | '3-tier' | '4-tier';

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
  if (!node.children || node.children.length === 0) return selfHasActivity;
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

const flattenForPdf = (nodes: ReportNode[], level = 0): any[] => {
  const res: any[] = [];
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
      isMemo: false,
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

export default function BalanceSheetFormN({ onClose }: BalanceSheetFormNProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const [financialYears, setFinancialYears] = useState<any[]>([]);
  const [selectedFyId, setSelectedFyId] = useState<string>('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');
  const [signatureMode, setSignatureMode] = useState<FormNSignatureMode>('form-n-statutory');
  const [reportData, setReportData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('BalanceSheet_FormN.pdf');

  const requestSeqRef = useRef(0);
  const pdfUrlRef = useRef<string | null>(null);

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
        if (Array.isArray(response.data) && response.data.length > 0) setSansthaDetail(response.data[0]);
        else if (!Array.isArray(response.data)) setSansthaDetail(response.data);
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
          setToDate(active.isActive ? clampBusinessDateToFy(startIso, endIso, user?.businessDate) : endIso);
        }
      }
      if (resBranches.data) setBranches(resBranches.data);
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
      params.append('includeFormNDisclosures', 'true');
      if (selectedBranchId !== 'all') params.append('branchId', selectedBranchId);
      if (selectedFyId && selectedFyId !== 'custom') params.append('financialYearId', selectedFyId);

      const res = await axios.get(`/api/Reports/BalanceSheet?${params.toString()}`, {
        headers: getPdfAuthHeaders(user?.token)
      });
      if (reqId !== requestSeqRef.current) return;
      setReportData(res.data);
    } catch (error: any) {
      if (reqId !== requestSeqRef.current) return;
      console.error('Error fetching Form N Balance Sheet', error);
      if (error instanceof UnauthorizedPdfError || error?.response?.status === 401) {
        const msg = 'सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.';
        setErrorMessage(msg);
        toast.error(msg);
      } else {
        const serverMsg = error?.response?.data?.message || error?.message || '';
        setErrorMessage(`नमुना 'न' ताळेबंद लोड करताना तांत्रिक त्रुटी आली.${serverMsg ? ` (${serverMsg})` : ''}`);
      }
      setLoading(false);
    }
  };

  useEffect(() => {
    if (fromDate && toDate) fetchReport();
  }, [fromDate, toDate, selectedBranchId, selectedFyId]);

  const activeLiabilities = useMemo(() => filterActiveNodes(reportData?.liabilities || []), [reportData]);
  const activeAssets = useMemo(() => filterActiveNodes(reportData?.assets || []), [reportData]);
  const disclosures: FormNDisclosures | null = reportData?.formNDisclosures || null;

  const selectedBranchName =
    selectedBranchId === 'all'
      ? 'सर्व शाखा (एकत्रित)'
      : branches.find((b) => String(b.branchID) === String(selectedBranchId))?.branchName || '';

  const fyCodeDisplay =
    disclosures?.financialYearCode ||
    financialYears.find((y: any) => String(y.financialYearID) === selectedFyId)?.yearCode ||
    '';

  const previousYearLabel = reportData?.previousYearLabel || (fromDate ? formatDateDmy(getPreviousDayIso(fromDate)) : 'मागील वर्ष');
  const currentYearLabel = reportData?.currentYearLabel || (toDate ? formatDateDmy(toDate) : 'चालू वर्ष');

  useEffect(() => {
    if (!reportData) return;
    let active = true;
    const renderPdf = async () => {
      setLoading(true);
      setErrorMessage(null);
      try {
        const { format, orientation } = parsePaperPreset(paperPreset);
        const regNo = disclosures?.registrationNo || sansthaDetail?.registrationNo || '-';
        const regDateRaw = disclosures?.registrationDate || sansthaDetail?.registrationDate;
        const payload = {
          sansthaName: sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(sansthaDetail),
          regNo,
          regDate: regDateRaw ? formatDateDmy(regDateRaw) : '-',
          branchName: selectedBranchName || 'सर्व शाखा',
          financialYearCode: fyCodeDisplay,
          fromDate,
          toDate,
          previousYearLabel,
          currentYearLabel,
          variant: 'form-n',
          signatureMode,
          authorizedCapitalPrev: Number(reportData.authorizedCapital?.previousYearAmount || 0),
          authorizedCapitalCurr: Number(reportData.authorizedCapital?.currentYearAmount || 0),
          liabilityRows: flattenForPdf(activeLiabilities),
          assetRows: flattenForPdf(activeAssets),
          totalPrevLiabilities: Number(reportData.totalPreviousYearLiabilities || 0),
          totalLiabilities: Number(reportData.totalLiabilities || 0),
          totalPrevAssets: Number(reportData.totalPreviousYearAssets || 0),
          totalAssets: Number(reportData.totalAssets || 0),
          formNDisclosures: disclosures
            ? {
                activeLoanAccountsCount: Number(disclosures.activeLoanAccountsCount || 0),
                totalLoanPrincipalOutstanding: Number(disclosures.totalLoanPrincipalOutstanding || 0),
                overdueLoanAccountsCount: Number(disclosures.overdueLoanAccountsCount || 0),
                overdueLoanPrincipalAmount: Number(disclosures.overdueLoanPrincipalAmount || 0),
                receivableInterestAmount: Number(disclosures.receivableInterestAmount || 0),
                overdueInterestAmount: Number(disclosures.overdueInterestAmount || 0),
                activeLegalCasesCount: Number(disclosures.activeLegalCasesCount || 0),
                activeLegalCasesClaimAmount: Number(disclosures.activeLegalCasesClaimAmount || 0)
              }
            : null,
          format,
          orientation
        };

        const blob = await postQuestPdfBlob('/api/ReportPdf/BalanceSheet', payload, user?.token);
        if (!active) return;
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        const nextUrl = URL.createObjectURL(blob);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
        const orientTag = orientation === 'portrait' ? 'Portrait' : 'Landscape';
        setFilename(`BalanceSheet_FormN_${format}_${orientTag}_${toDate}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setErrorMessage(err.message);
          toast.error(err.message);
        } else {
          setErrorMessage(err?.message || "नमुना 'न' ताळेबंद PDF तयार करताना त्रुटी आली.");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    renderPdf();
    return () => { active = false; };
  }, [reportData, activeLiabilities, activeAssets, paperPreset, signatureMode, sansthaDetail, selectedBranchName, fyCodeDisplay]);

  const handleExportExcel = () => {
    if (!reportData) {
      toast.error('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
      return;
    }

    const liabList = flattenAllLevelsForExcel(activeLiabilities);
    const assetList = flattenAllLevelsForExcel(activeAssets);
    const authCap = reportData.authorizedCapital;
    if (authCap && (Number(authCap.currentYearAmount || 0) > 0 || Number(authCap.previousYearAmount || 0) > 0)) {
      liabList.unshift({
        name: 'अधिकृत भागभांडवल (मेमो — बेरजेत समाविष्ट नाही)',
        isGroup: true,
        previousYearAmount: Number(authCap.previousYearAmount || 0),
        amount: Number(authCap.currentYearAmount || 0)
      });
      assetList.unshift({ name: '', isGroup: false, previousYearAmount: 0, amount: 0 });
    }

    const rows: (string | number)[][] = [
      [sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित'],
      [`शाखा: ${selectedBranchName} | आर्थिक वर्ष: ${fyCodeDisplay || '-'} | कालावधी: ${formatDateDmy(fromDate)} ते ${formatDateDmy(toDate)}`],
      ["नमुना 'न' — ताळेबंद पत्रक (Form 'N' Balance Sheet)"],
      [],
      [`मागील वर्ष (${previousYearLabel})`, 'देयता व भांडवल बाजू (Liabilities)', `चालू वर्ष (${currentYearLabel})`, '', `मागील वर्ष (${previousYearLabel})`, 'मालमत्ता व येणी बाजू (Assets)', `चालू वर्ष (${currentYearLabel})`]
    ];
    const maxRows = Math.max(liabList.length, assetList.length);
    for (let i = 0; i < maxRows; i++) {
      const l = liabList[i];
      const a = assetList[i];
      rows.push([l ? l.previousYearAmount : '', l ? l.name : '', l ? l.amount : '', '', a ? a.previousYearAmount : '', a ? a.name : '', a ? a.amount : '']);
    }
    rows.push([]);
    rows.push([
      Number(reportData.totalPreviousYearLiabilities || 0), 'एकूण देयता (Total Liabilities)', Number(reportData.totalLiabilities || 0), '',
      Number(reportData.totalPreviousYearAssets || 0), 'एकूण मालमत्ता (Total Assets)', Number(reportData.totalAssets || 0)
    ]);

    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 16 }, { wch: 42 }, { wch: 16 }, { wch: 3 }, { wch: 16 }, { wch: 42 }, { wch: 16 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Form N Balance Sheet');
    XLSX.writeFile(wb, `Balance_Sheet_Form_N_${toDate || new Date().toISOString().split('T')[0]}.xlsx`);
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
        disabled={!isHOUser}
        onChange={(e) => setSelectedBranchId(e.target.value)}
        className="h-6 border border-white/40 rounded px-1.5 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-28 disabled:bg-slate-100 disabled:text-slate-600 shrink-0"
      >
        {isHOUser && <option value="all">सर्व शाखा</option>}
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

      <select
        value={signatureMode}
        onChange={(e) => setSignatureMode(e.target.value as FormNSignatureMode)}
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
      title="ताळेबंद पत्रक — नमुना 'न' (Form 'N')"
      pdfUrl={pdfUrl}
      filename={filename}
      loading={loading}
      loadingText="नमुना 'न' ताळेबंद QuestPDF तयार होत आहे..."
      error={errorMessage}
      onView={fetchReport}
      onExportExcel={handleExportExcel}
      hasData={Boolean(reportData)}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
