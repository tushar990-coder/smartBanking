import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import CbsReportLayout, { CbsPaperSize, formatDisplayDate } from './common/CbsReportLayout';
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
  Search,
  RefreshCw,
  Scale,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Unlock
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

const fmtCurrency = (n: number | null | undefined) => {
  const num = Number(n || 0);
  const absStr = Math.abs(num).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return num < -0.004 ? `-${absStr}` : absStr;
};

export interface BalanceSheetProps {
  openingOnly?: boolean;
  embedded?: boolean;
  branchIdOverride?: number;
  financialYearIdOverride?: number;
  asOfDateOverride?: string;
  signatureTierOverride?: '3-tier' | '4-tier';
  refreshToken?: number;
  sansthaDetailOverride?: any;
  branchesOverride?: any[];
  onClose?: () => void;
}

const TreeNode: React.FC<{ node: ReportNode; level: number; openingOnly?: boolean }> = ({
  node,
  level,
  openingOnly = false
}) => {
  const [expanded, setExpanded] = useState(true);
  const hasChildren = node.children && node.children.length > 0;
  const isHead = level === 0 || node.isGroup;
  const isCurrentNegative = Number(node.amount || 0) < -0.004;
  const isPrevNegative = Number(node.previousYearAmount || 0) < -0.004;

  return (
    <React.Fragment>
      <tr
        className={`transition-colors ${
          isHead
            ? 'bg-slate-50/90 hover:bg-slate-100/80 font-bold text-slate-950'
            : 'bg-white hover:bg-slate-50 font-normal text-slate-900'
        }`}
      >
        {!openingOnly && (
          <td
            className={`border border-slate-900 py-1 px-1.5 w-[23%] align-top cbs-num-cell ${
              isPrevNegative
                ? 'font-bold text-red-700 text-[10.5px]'
                : isHead
                ? 'font-bold text-slate-900 text-[11px]'
                : 'font-normal text-slate-700 text-[10.5px]'
            }`}
          >
            {Math.abs(Number(node.previousYearAmount || 0)) >= 0.005 ? fmtCurrency(node.previousYearAmount) : '-'}
          </td>
        )}
        <td
          className={`border border-slate-900 ${openingOnly ? 'py-[2px] px-1.5 w-[72%] leading-tight whitespace-nowrap truncate max-w-[320px]' : 'py-1 px-2 w-[54%]'} align-top text-[10.5px]`}
          style={{ paddingLeft: `${level * 0.8 + 0.35}rem` }}
          title={openingOnly ? node.name : undefined}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={() => setExpanded(!expanded)}
              className="mr-1 w-3.5 h-3.5 inline-flex items-center justify-center rounded bg-primary/15 hover:bg-primary/25 text-primary font-bold text-[9px] cursor-pointer print:hidden select-none"
            >
              {expanded ? '-' : '+'}
            </button>
          ) : (
            <span className="mr-1 w-3.5 inline-block print:hidden"></span>
          )}
          <span
            className={`font-mono mr-1.5 ${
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
          className={`border border-slate-900 ${openingOnly ? 'py-[2px] px-1.5 w-[28%] leading-tight' : 'py-1 px-1.5 w-[23%]'} align-top cbs-num-cell ${
            isCurrentNegative
              ? 'font-bold text-red-700 text-[10.5px]'
              : isHead
              ? 'font-bold text-slate-950 text-[10.5px]'
              : 'font-normal text-slate-800 text-[10.5px]'
          }`}
        >
          {fmtCurrency(node.amount)}
        </td>
      </tr>
      {expanded &&
        hasChildren &&
        node.children.map((child, idx) => (
          <TreeNode key={`${child.id}-${idx}`} node={child} level={level + 1} openingOnly={openingOnly} />
        ))}
    </React.Fragment>
  );
};

export default function BalanceSheet({
  openingOnly = false,
  embedded = false,
  branchIdOverride,
  financialYearIdOverride,
  asOfDateOverride,
  signatureTierOverride,
  refreshToken = 0,
  sansthaDetailOverride,
  branchesOverride,
  onClose
}: BalanceSheetProps = {}) {
  const isEmbeddedOrOpening = Boolean(embedded || openingOnly);
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [paperSize] = useState<CbsPaperSize>('a4-landscape');
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');
  const [signatureTier, setSignatureTier] = useState<'3-tier' | '4-tier' | 'statutory-auditor'>(signatureTierOverride || '3-tier');
  const [reportData, setReportData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>('BalanceSheet.pdf');
  const [sansthaDetail, setSansthaDetail] = useState<any>(sansthaDetailOverride ?? null);
  const [branches, setBranches] = useState<any[]>(branchesOverride ?? []);
  const requestSeqRef = useRef<number>(0);
  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId =
    branchIdOverride !== undefined
      ? (branchIdOverride > 0 ? String(branchIdOverride) : 'all')
      : (effectiveBranch === null ? 'all' : String(effectiveBranch));
  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);

  useEffect(() => {
    if (branchIdOverride !== undefined) {
      setSelectedBranchId(branchIdOverride > 0 ? String(branchIdOverride) : 'all');
    }
  }, [branchIdOverride]);

  useEffect(() => {
    if (signatureTierOverride) {
      setSignatureTier(signatureTierOverride);
    }
  }, [signatureTierOverride]);

  useEffect(() => {
    if (sansthaDetailOverride !== undefined) {
      setSansthaDetail(sansthaDetailOverride);
    }
  }, [sansthaDetailOverride]);

  useEffect(() => {
    if (branchesOverride !== undefined) {
      setBranches(branchesOverride);
    }
  }, [branchesOverride]);

  useEffect(() => {
    // Avoid redundant network calls when embedded inside OpeningBalanceReportsMaster (which already fetches meta/branches/sanstha)
    if (!(openingOnly && branchesOverride !== undefined)) {
      fetchInitData();
    }
    if (sansthaDetailOverride === undefined) {
      fetchSansthaDetails();
    }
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
        const active = resFy.data.find((y: any) => y.isActive);
        if (active) {
          const fyStart = active.startDate.split('T')[0];
          const fyEnd = active.endDate.split('T')[0];
          setFromDate(fyStart);

          // Default toDate to active Business Date (clamped within active FY) instead of future FY end date
          const now = new Date();
          const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
          const cappedFyEnd = fyEnd > todayIso ? todayIso : fyEnd;
          const bizDateRaw = user?.businessDate ? String(user.businessDate).split('T')[0] : '';
          if (bizDateRaw && bizDateRaw >= fyStart && bizDateRaw <= cappedFyEnd) {
            setToDate(bizDateRaw);
          } else {
            setToDate(cappedFyEnd);
          }
        }
      }

      if (resBranches.data) {
        setBranches(resBranches.data);
      }
    } catch (error) {
      console.error('Failed to fetch active financial year', error);
    }
  };

  const fetchReport = async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      let url = '/api/Reports/BalanceSheet';
      const params = new URLSearchParams();
      if (openingOnly) {
        params.append('openingOnly', 'true');
        if (financialYearIdOverride && financialYearIdOverride > 0) {
          params.append('financialYearId', String(financialYearIdOverride));
        }
        if (asOfDateOverride) {
          params.append('toDate', asOfDateOverride);
        }
      } else {
        if (fromDate) params.append('fromDate', fromDate);
        if (toDate) params.append('toDate', toDate);
      }
      if (selectedBranchId !== 'all') params.append('branchId', selectedBranchId);
      if (params.toString()) url += `?${params.toString()}`;

      const res = await axios.get(url, { headers: getPdfAuthHeaders(user?.token) });
      if (seq === requestSeqRef.current) {
        setReportData(res.data);
        setPdfError(null);
      }
    } catch (error: any) {
      console.error('Error fetching Balance Sheet', error);
      if (seq === requestSeqRef.current) {
        if (error instanceof UnauthorizedPdfError || error?.response?.status === 401) {
          const msg = 'सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.';
          setPdfError(msg);
          if (!isEmbeddedOrOpening) toast.error(msg);
        } else {
          setPdfError(error?.response?.data?.message || error?.message || 'ताळेबंद डेटा लोड करताना त्रुटी आली.');
        }
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (isEmbeddedOrOpening || !reportData) return;
    let active = true;

    const flattenForPdf = (nodes: ReportNode[], level = 0): any[] => {
      const out: any[] = [];
      for (const n of nodes || []) {
        const prefix = n.isGroup
          ? n.displayOrder && n.displayOrder > 0
            ? `${n.displayOrder} - `
            : n.code
            ? `${n.code} - `
            : ''
          : `${n.code || n.id} - `;
        out.push({
          label: `${prefix}${n.name}`,
          level,
          isGroup: Boolean(n.isGroup || level === 0),
          isMemo: false,
          prevAmount: Number(n.previousYearAmount || 0),
          currAmount: Number(n.amount || 0)
        });
        if (n.children && n.children.length > 0) {
          out.push(...flattenForPdf(n.children, level + 1));
        }
      }
      return out;
    };

    const generatePdf = async () => {
      setLoading(true);
      setPdfError(null);
      try {
        const { format, orientation } = parsePaperPreset(paperPreset);
        const branchNameStr =
          selectedBranchId === 'all'
            ? 'सर्व शाखा (एकत्रित)'
            : branches.find((b) => String(b.branchID) === String(selectedBranchId))?.branchName || '';

        const payload = {
          sansthaName: sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(sansthaDetail),
          regNo: sansthaDetail?.registrationNo || '-',
          regDate: sansthaDetail?.registrationDate ? formatDateDmy(sansthaDetail.registrationDate) : '-',
          branchName: branchNameStr || 'सर्व शाखा',
          financialYearCode: reportData.financialYearCode || '',
          fromDate,
          toDate,
          previousYearLabel: reportData.previousYearLabel || 'मागील वर्ष',
          currentYearLabel: reportData.currentYearLabel || (toDate ? formatDateDmy(toDate) : 'चालू वर्ष'),
          variant: 'standard',
          signatureMode: signatureTier,
          authorizedCapitalPrev: Number(reportData.authorizedCapital?.previousYearAmount || 0),
          authorizedCapitalCurr: Number(reportData.authorizedCapital?.currentYearAmount || 0),
          liabilityRows: flattenForPdf(reportData.liabilities || []),
          assetRows: flattenForPdf(reportData.assets || []),
          totalPrevLiabilities: Number(reportData.totalPreviousYearLiabilities || 0),
          totalLiabilities: Number(reportData.totalLiabilities || 0),
          totalPrevAssets: Number(reportData.totalPreviousYearAssets || 0),
          totalAssets: Number(reportData.totalAssets || 0),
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
        setPdfFilename(`BalanceSheet_${format}_${orientTag}_${toDate}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setPdfError(err.message);
          toast.error(err.message);
        } else {
          setPdfError(err?.message || 'ताळेबंद PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    generatePdf();
    return () => { active = false; };
  }, [isEmbeddedOrOpening, reportData, paperPreset, signatureTier, sansthaDetail, selectedBranchId, branches]);

  useEffect(() => {
    if (openingOnly) {
      fetchReport();
    }
  }, [openingOnly, selectedBranchId, financialYearIdOverride, asOfDateOverride, refreshToken]);

  useEffect(() => {
    if (!openingOnly && fromDate && toDate) {
      fetchReport();
    }
  }, [openingOnly, fromDate, toDate, selectedBranchId, refreshToken]);

  const handleExportExcel = () => {
    if (!reportData) return alert('एक्सपोर्ट करण्यासाठी डेटा नाही.');

    const flattenList = (
      nodes: ReportNode[]
    ): { name: string; isGroup: boolean; previousYearAmount: number; amount: number }[] => {
      const result: { name: string; isGroup: boolean; previousYearAmount: number; amount: number }[] = [];
      if (!nodes) return result;
      for (const group of nodes) {
        const groupPrefix =
          group.displayOrder && group.displayOrder > 0
            ? `${group.displayOrder} - `
            : group.code
            ? `${group.code} - `
            : '';
        result.push({
          name: `${groupPrefix}${group.name}`,
          isGroup: true,
          previousYearAmount: group.previousYearAmount || 0,
          amount: group.amount || 0
        });
        if (group.children && group.children.length > 0) {
          for (const child of group.children) {
            const childPrefix = child.isGroup
              ? child.displayOrder && child.displayOrder > 0
                ? `${child.displayOrder} - `
                : ''
              : `${child.code || child.id} - `;
            result.push({
              name: `   ${childPrefix}${child.name}`,
              isGroup: false,
              previousYearAmount: child.previousYearAmount || 0,
              amount: child.amount || 0
            });
          }
        }
      }
      return result;
    };

    const liabList = flattenList(reportData.liabilities || []);
    const assetList = flattenList(reportData.assets || []);

    const authCap = reportData.authorizedCapital;
    if (authCap && ((authCap.currentYearAmount || 0) > 0 || (authCap.previousYearAmount || 0) > 0)) {
      liabList.unshift({
        name: 'अधिकृत भागभांडवल (मेमो — बेरजेत समाविष्ट नाही)',
        isGroup: true,
        previousYearAmount: authCap.previousYearAmount || 0,
        amount: authCap.currentYearAmount || 0
      });
      assetList.unshift({
        name: '',
        isGroup: false,
        previousYearAmount: 0,
        amount: 0
      });
    }

    const rows: any[] = [];
    const sansthaTitle = sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित';
    const apiOpeningLabelExcel =
      reportData.currentYearLabel && /\d/.test(reportData.currentYearLabel)
        ? reportData.currentYearLabel
        : '';
    const openingDateDisplay =
      apiOpeningLabelExcel || (asOfDateOverride ? formatDisplayDate(asOfDateOverride) : '-');
    const lockNote = reportData.isOpeningBalanceLocked
      ? ` | स्थिती: लॉक (Verified${reportData.openingBalanceLockedOn ? ` - ${formatDisplayDate(reportData.openingBalanceLockedOn)}` : ''})`
      : ' | स्थिती: अनलॉक (Unverified)';
    if (openingOnly) {
      rows.push([`${sansthaTitle} — आरंभिक शिल्लक ताळेबंद पत्रक (Opening Balance Sheet)`]);
      rows.push([
        `शाखा: ${selectedBranchName || 'सर्व शाखा'} | दिनांक ${openingDateDisplay} अखेर${
          reportData.isAsOfSnapshotMode ? ' (As-Of स्नॅपशॉट)' : ' (केवळ आरंभिक शिल्लक)'
        }${lockNote}`
      ]);
      rows.push([]);
      rows.push([
        'देयता बाजू / भांडवल व देणी (Liabilities)',
        'आरंभिक शिल्लक (₹)',
        '',
        'जिंदगी बाजू / मालमत्ता व येणी (Assets)',
        'आरंभिक शिल्लक (₹)'
      ]);

      const maxRows = Math.max(liabList.length, assetList.length);
      for (let i = 0; i < maxRows; i++) {
        const liab = liabList[i];
        const asset = assetList[i];
        rows.push([
          liab?.name || '',
          liab ? Number(liab.amount || 0) : '',
          '',
          asset?.name || '',
          asset ? Number(asset.amount || 0) : ''
        ]);
      }

      const liabTot = Number(reportData.totalLiabilities || 0);
      const assetTot = Number(reportData.totalAssets || 0);
      const diffVal = Math.abs(liabTot - assetTot);
      if (diffVal >= 0.01) {
        rows.push([
          assetTot > liabTot ? 'आरंभिक शिल्लक तफावत (Difference in Opening Balances)' : '',
          assetTot > liabTot ? Number(diffVal.toFixed(2)) : '',
          '',
          liabTot > assetTot ? 'आरंभिक शिल्लक तफावत (Difference in Opening Balances)' : '',
          liabTot > assetTot ? Number(diffVal.toFixed(2)) : ''
        ]);
      }

      rows.push([]);
      rows.push([
        'एकूण देयता (Total Liabilities)',
        liabTot,
        '',
        'एकूण मालमत्ता (Total Assets)',
        assetTot
      ]);
      rows.push([
        'ताळेबंद ताळा स्थिती',
        diffVal < 0.01 ? 'जुळले (Tallied - ₹0.00)' : `तफावत: ₹ ${fmtCurrency(diffVal)}`,
        '',
        '',
        ''
      ]);

      const excludedList: any[] = Array.isArray(reportData.excludedOpeningLedgers)
        ? reportData.excludedOpeningLedgers
        : [];
      if (excludedList.length > 0) {
        rows.push([]);
        rows.push(['सूचना: ताळेबंदातून वगळलेली उत्पन्न/खर्च/गट नसलेली आरंभिक खाती (Audit Diagnostic)']);
        rows.push(['लेजर कोड व नाव', 'रक्कम (₹)', 'प्रकार', 'खाते गट', 'स्वरूप']);
        excludedList.forEach((ex) => {
          rows.push([
            `${ex.ledgerCode || ex.ledgerID} - ${ex.ledgerName}`,
            Number(ex.openingBalance || 0),
            ex.openingBalanceType || 'Dr',
            ex.groupName || '-',
            ex.rootNature || 'Unmapped'
          ]);
        });
      }
    } else {
      rows.push([`${sansthaTitle} — ताळेबंद पत्रक (Balance Sheet)`]);
      rows.push([`शाखा: ${selectedBranchName || 'सर्व शाखा'} | कालावधी: ${formatDisplayDate(fromDate)} ते ${formatDisplayDate(toDate)}`]);
      rows.push([]);
      rows.push([
        'देयता बाजू / भांडवल व देणी (Liabilities)',
        'मागील वर्ष (₹)',
        'चालू वर्ष (₹)',
        '',
        'जिंदगी बाजू / मालमत्ता व येणी (Assets)',
        'मागील वर्ष (₹)',
        'चालू वर्ष (₹)'
      ]);

      const maxRows = Math.max(liabList.length, assetList.length);
      for (let i = 0; i < maxRows; i++) {
        const liab = liabList[i];
        const asset = assetList[i];
        rows.push([
          liab?.name || '',
          liab ? Number(liab.previousYearAmount || 0) : '',
          liab ? Number(liab.amount || 0) : '',
          '',
          asset?.name || '',
          asset ? Number(asset.previousYearAmount || 0) : '',
          asset ? Number(asset.amount || 0) : ''
        ]);
      }

      rows.push([]);
      rows.push([
        'एकूण देयता (Total Liabilities)',
        Number(reportData.totalPreviousYearLiabilities || 0),
        Number(reportData.totalLiabilities || 0),
        '',
        'एकूण मालमत्ता (Total Assets)',
        Number(reportData.totalPreviousYearAssets || 0),
        Number(reportData.totalAssets || 0)
      ]);
    }

    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = openingOnly
      ? [{ wch: 46 }, { wch: 18 }, { wch: 3 }, { wch: 46 }, { wch: 18 }]
      : [{ wch: 42 }, { wch: 16 }, { wch: 16 }, { wch: 3 }, { wch: 42 }, { wch: 16 }, { wch: 16 }];
    const numCols = openingOnly ? [1, 4] : [1, 2, 5, 6];
    const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
    for (let r = 4; r <= range.e.r; r++) {
      for (const c of numCols) {
        const addr = XLSX.utils.encode_cell({ r, c });
        if (ws[addr] && typeof ws[addr].v === 'number') {
          ws[addr].z = '#,##,##0.00';
        }
      }
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, openingOnly ? 'Opening Balance Sheet' : 'Balance Sheet');
    const openingFileDate = asOfDateOverride
      ? asOfDateOverride.split('T')[0]
      : (reportData.currentYearLabel && /^\d{2}\/\d{2}\/\d{4}$/.test(reportData.currentYearLabel)
          ? reportData.currentYearLabel.split('/').reverse().join('-')
          : new Date().toISOString().split('T')[0]);
    XLSX.writeFile(
      wb,
      openingOnly
        ? `Opening_Balance_Sheet_AsOn_${openingFileDate}.xlsx`
        : `Balance_Sheet_${new Date().toISOString().split('T')[0]}.xlsx`
    );
  };

  const isTallied = reportData ? Math.abs((reportData.totalLiabilities || 0) - (reportData.totalAssets || 0)) < 0.01 : false;
  const difference = reportData ? Math.abs((reportData.totalLiabilities || 0) - (reportData.totalAssets || 0)) : 0;

  const selectedBranchName =
    selectedBranchId === 'all'
      ? 'सर्व शाखा (एकत्रित)'
      : branches.find((b) => String(b.branchID) === String(selectedBranchId))?.branchName || '';

  const apiOpeningLabel =
    reportData?.currentYearLabel && /\d/.test(reportData.currentYearLabel)
      ? reportData.currentYearLabel
      : '';
  const openingDateLabel =
    apiOpeningLabel || (asOfDateOverride ? formatDisplayDate(asOfDateOverride) : '-');

  const periodTextStr = openingOnly
    ? `${openingDateLabel} अखेर`
    : fromDate && toDate
    ? `${formatDisplayDate(fromDate)} ते ${formatDisplayDate(toDate)} अखेर`
    : toDate
    ? `${formatDisplayDate(toDate)} अखेर`
    : '';

  const hasAuthCap = Boolean(
    reportData?.authorizedCapital &&
      ((reportData.authorizedCapital.currentYearAmount || 0) > 0 ||
        (reportData.authorizedCapital.previousYearAmount || 0) > 0)
  );

  const filterControls = (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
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
          onChange={(e) => setFromDate(e.target.value)}
          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] font-medium bg-white text-slate-800 focus:outline-none focus:border-primary w-28"
        />
      </div>

      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-600 whitespace-nowrap">पर्यंत:</label>
        <CbsDateInput
          maxToday
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] font-medium bg-white text-slate-800 focus:outline-none focus:border-primary w-28"
        />
      </div>

      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-600 whitespace-nowrap">स्वाक्षरी:</label>
        <select
          value={signatureTier}
          onChange={(e) => setSignatureTier(e.target.value as '3-tier' | '4-tier')}
          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] bg-white text-slate-800 focus:outline-none focus:border-primary"
        >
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

  const summaryBanner = reportData ? (
    <div className="space-y-1.5">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center text-xs">
        <div>
          <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">ताळेबंद दिनांक</span>
          <strong className="text-primary font-mono text-[11px]">
            {openingOnly
              ? `${openingDateLabel} अखेर`
              : toDate
              ? `${formatDisplayDate(toDate)} अखेर`
              : '-'}
          </strong>
          {hasAuthCap && (
            <div className="text-[9.5px] text-slate-600 font-semibold leading-tight mt-0.5">
              अधिकृत भागभांडवल: <span className="font-mono text-slate-800">₹ {fmtCurrency(reportData.authorizedCapital.currentYearAmount)}</span>
            </div>
          )}
        </div>
        <div>
          <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">एकूण देयता (Liabilities)</span>
          <strong className="text-slate-900 font-mono text-[11px]">₹ {fmtCurrency(reportData.totalLiabilities)}</strong>
        </div>
        <div>
          <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">एकूण मालमत्ता (Assets)</span>
          <strong className="text-slate-900 font-mono text-[11px]">₹ {fmtCurrency(reportData.totalAssets)}</strong>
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
          <div className="mt-0.5 flex flex-wrap sm:justify-end items-center gap-1 no-print">
            {reportData.isOpeningBalanceLocked ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-300 text-emerald-800 text-[9.5px] font-bold">
                <Lock size={10} className="stroke-[2.5]" />
                <span>
                  आरंभिक शिल्लक लॉक
                  {reportData.openingBalanceLockedOn ? ` (${formatDisplayDate(reportData.openingBalanceLockedOn)})` : ' (Verified)'}
                </span>
              </span>
            ) : openingOnly ? (
              <>
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-900 text-[9.5px] font-bold">
                  <Unlock size={10} className="stroke-[2.5]" />
                  <span>अनलॉक (Unverified)</span>
                </span>
                {isHOUser && (
                  <button
                    type="button"
                    onClick={() => {
                      window.history.pushState(null, '', '/?tab=branch-ledger-opening');
                      window.dispatchEvent(new PopStateEvent('popstate'));
                    }}
                    className="px-1.5 py-0.5 rounded bg-[#7C2418] hover:bg-[#5A1A14] text-white text-[9.5px] font-bold cursor-pointer"
                    title="शाखानिहाय लेजर शिल्लक मधून आरंभिक शिल्लक लॉक करा"
                  >
                    लॉक करा ➔
                  </button>
                )}
              </>
            ) : null}
          </div>
        </div>
      </div>

      {openingOnly && reportData.isAsOfSnapshotMode && (
        <div className="flex items-center gap-1.5 bg-blue-50 border border-blue-200 text-blue-900 px-2 py-1 rounded text-[10px] font-semibold no-print">
          <span>
            ℹ️ मध्यवर्ष / सानुकूल As-Of स्नॅपशॉट: या अहवालात {openingDateLabel} अखेरचे मंजूर व्यवहार व निव्वळ नफा/तोटा समाविष्ट आहेत.
          </span>
        </div>
      )}

      {openingOnly && Array.isArray(reportData.excludedOpeningLedgers) && reportData.excludedOpeningLedgers.length > 0 && (
        <div className="bg-rose-50 border border-rose-300 text-rose-950 px-2.5 py-1.5 rounded text-[10.5px] no-print">
          <div className="flex items-center gap-1.5 font-extrabold text-rose-800 mb-1">
            <AlertTriangle size={13} className="text-rose-600 shrink-0" />
            <span>
              ऑडिट सूचना: {reportData.excludedOpeningLedgers.length} उत्पन्न/खर्च किंवा अयोग्य गटातील खात्यांवर आरंभिक शिल्लक आहे (निव्वळ परिणाम: ₹ {fmtCurrency(reportData.excludedOpeningNetDifference)}) — ही खाती ताळेबंदात (Assets/Liabilities) येत नाहीत:
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {reportData.excludedOpeningLedgers.map((ex: any) => (
              <span
                key={`excl-${ex.ledgerID}`}
                className="inline-flex items-center gap-1 bg-white border border-rose-200 px-1.5 py-0.5 rounded text-[10px] font-semibold text-rose-900"
              >
                <span className="font-mono text-rose-700">{ex.ledgerCode || ex.ledgerID}</span>
                <span>{ex.ledgerName}</span>
                <span className="text-slate-500">({ex.rootNature || 'Unmapped'})</span>
                <strong className="font-mono">₹ {fmtCurrency(ex.openingBalance)} {ex.openingBalanceType}</strong>
              </span>
            ))}
          </div>
        </div>
      )}

      {!openingOnly && ((reportData.pendingVouchersCount || 0) > 0 || reportData.isPreviousYearTallied === false) && (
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
          {reportData.isPreviousYearTallied === false && (
            <div className="flex items-center gap-1 bg-red-50 border border-red-300 text-red-800 px-2 py-0.5 rounded font-semibold">
              <AlertTriangle size={12} className="text-red-600 shrink-0" />
              <span>मागील वर्षाचा ताळमेळ फरक: ₹{fmtCurrency(reportData.previousYearDifference)}</span>
            </div>
          )}
        </div>
      )}
    </div>
  ) : undefined;

  if (!isEmbeddedOrOpening) {
    const pdfToolbar = (
      <>
        <select
          value={selectedBranchId}
          disabled={!isHOUser}
          onChange={(e) => setSelectedBranchId(e.target.value)}
          className="h-6 border border-white/40 rounded px-1.5 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-28 disabled:bg-slate-100 disabled:text-slate-600 shrink-0"
        >
          {isHOUser && <option value="all">सर्व शाखा</option>}
          {(isHOUser || !lockedBranchId
            ? branches
            : branches.filter((b) => Number(b.branchID) === Number(lockedBranchId))
          ).map((b) => (
            <option key={b.branchID} value={b.branchID.toString()}>
              {b.branchName}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1 h-6 shrink-0">
          <CbsDateInput
            maxToday
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[92px]"
          />
          <span className="text-[10px] text-slate-500 font-bold">ते</span>
          <CbsDateInput
            maxToday
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[92px]"
          />
        </div>

        <select
          value={signatureTier}
          onChange={(e) => setSignatureTier(e.target.value as '3-tier' | '4-tier' | 'statutory-auditor')}
          className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        >
          <option value="3-tier">३-स्तर</option>
          <option value="4-tier">४-स्तर</option>
          <option value="statutory-auditor">लेखापरीक्षक</option>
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
        title="ताळेबंद पत्रक (Balance Sheet)"
        pdfUrl={pdfUrl}
        filename={pdfFilename}
        loading={loading}
        loadingText="ताळेबंद पत्रक QuestPDF तयार होत आहे..."
        error={pdfError}
        onView={fetchReport}
        onExportExcel={handleExportExcel}
        hasData={Boolean(reportData)}
        onClose={onClose}
        toolbarControls={pdfToolbar}
      />
    );
  }

  return (
    <CbsReportLayout
      defaultPaperSize={paperSize}
      allowPaperSizeToggle={true}
      titleStyle="ribbon"
      reportTitle={openingOnly ? 'आरंभिक शिल्लक ताळेबंद पत्रक' : 'ताळेबंद पत्रक'}
      reportSubtitle={openingOnly ? 'Opening Balance Sheet (केवळ आरंभिक शिल्लक)' : 'Balance Sheet'}
      periodLabel={openingOnly ? 'दिनांक:' : 'कालावधी:'}
      periodText={periodTextStr}
      branchName={selectedBranchName}
      sansthaInfo={sansthaDetail}
      summaryBanner={summaryBanner}
      signatureTier={signatureTier === '4-tier' ? '4-tier' : '3-tier'}
      signatureTitles={
        signatureTier === '4-tier'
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
      extraToolbarControls={embedded ? undefined : filterControls}
      isLoading={loading}
      hasData={Boolean(reportData)}
      preparedBy={user?.username || 'Admin'}
      emptyState={
        <div className="bg-white p-12 text-center text-slate-500 rounded-xs border border-slate-200 shadow-xs max-w-4xl mx-auto">
          <Scale size={32} className="mx-auto mb-2 text-primary/40" />
          <p className="font-semibold text-xs">माहिती लोड होत आहे किंवा उपलब्ध नाही.</p>
        </div>
      }
    >
      {reportData && (
        <div>
          {/* T-Format Balance Sheet Grid (CBS Standard Table) */}
          <div className="flex w-full border border-slate-900">
            {/* Liabilities Side (Left / देयता बाजू) */}
            <div className="w-1/2 border-r border-slate-900 flex flex-col">
              <table className={`cbs-table ${openingOnly ? 'cbs-single-row-table leading-tight' : ''} w-full border-collapse text-xs`}>
                <thead>
                  <tr className="bg-slate-100 text-slate-900 border-b border-slate-900 text-center font-bold">
                    {!openingOnly && (
                      <th className="border border-slate-900 py-1.5 px-1 w-[23%] text-center text-[10px]">
                        {reportData.isMidYearFromDate ? 'पूर्वीची शिल्लक' : 'मागील वर्ष'}
                        <br />
                        <span className="font-mono">{reportData.previousYearLabel || '३१/०३/२०२५'}</span>
                      </th>
                    )}
                    <th className={`border border-slate-900 py-1.5 px-2 ${openingOnly ? 'w-[72%]' : 'w-[54%]'} text-center text-xs font-extrabold text-primary print:text-slate-950`}>
                      देयता बाजू / भांडवल व देणी (Liabilities)
                    </th>
                    <th className={`border border-slate-900 py-1.5 px-1 ${openingOnly ? 'w-[28%]' : 'w-[23%]'} text-center text-[10px]`}>
                      {openingOnly ? 'आरंभिक शिल्लक (₹)' : 'चालू वर्ष'}
                      <br />
                      <span className="font-mono">
                        {openingOnly
                          ? openingDateLabel
                          : (reportData.currentYearLabel || (toDate ? formatDisplayDate(toDate) : '३१/०३/२०२६'))}
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {hasAuthCap && (
                    <tr className="bg-primary/5 print:bg-white font-bold text-slate-950 border-b-4 border-double border-slate-900 h-[44px]">
                      {!openingOnly && (
                        <td className="border border-slate-900 py-1.5 px-1.5 w-[23%] align-top cbs-num-cell font-bold text-slate-900 text-[11px]">
                          {reportData.authorizedCapital.previousYearAmount > 0
                            ? fmtCurrency(reportData.authorizedCapital.previousYearAmount)
                            : '-'}
                        </td>
                      )}
                      <td className={`border border-slate-900 py-1.5 px-2 ${openingOnly ? 'w-[72%]' : 'w-[54%]'} align-top text-[11px]`}>
                        <div className="font-extrabold text-slate-950 tracking-tight truncate">
                          अधिकृत भागभांडवल
                          {selectedBranchId !== 'all' && (
                            <span className="ml-1 text-[9.5px] font-semibold text-slate-600">(संस्था स्तर)</span>
                          )}
                        </div>
                        {(reportData.authorizedCapital.currentYearShareCount > 0 ||
                          reportData.authorizedCapital.shareFaceValue > 0) && (
                          <div className="text-[9.5px] font-normal text-slate-600 leading-tight truncate">
                            {Number(reportData.authorizedCapital.currentYearShareCount || 0).toLocaleString('en-IN')}{' '}
                            शेअर्स @ ₹{fmtCurrency(reportData.authorizedCapital.shareFaceValue || 100)} प्रमाणे (केवळ
                            माहितीसाठी)
                          </div>
                        )}
                      </td>
                      <td className={`border border-slate-900 py-1.5 px-1.5 ${openingOnly ? 'w-[28%]' : 'w-[23%]'} align-top cbs-num-cell font-bold text-slate-950 text-[11px]`}>
                        {reportData.authorizedCapital.currentYearAmount > 0
                          ? fmtCurrency(reportData.authorizedCapital.currentYearAmount)
                          : '-'}
                      </td>
                    </tr>
                  )}
                  {(reportData.liabilities || []).map((node: ReportNode, i: number) => (
                    <TreeNode key={`liab-${node.id || node.name}-${i}`} node={node} level={0} openingOnly={openingOnly} />
                  ))}
                  {openingOnly && !isTallied && Number(reportData.totalAssets || 0) > Number(reportData.totalLiabilities || 0) && (
                    <tr className="bg-rose-50/90 print:bg-white font-bold text-rose-800 border-t-2 border-rose-700">
                      <td className="border border-slate-900 py-1.5 px-2 w-[72%] text-[11px]">
                        <div className="font-extrabold">आरंभिक शिल्लक तफावत (Difference in Opening Balances)</div>
                        <div className="text-[9.5px] font-normal text-rose-700">मालमत्ता बाजू देयता बाजूंपेक्षा जास्त आहे</div>
                      </td>
                      <td className="border border-slate-900 py-1.5 px-1.5 w-[28%] cbs-num-cell font-extrabold text-[11px]">
                        {fmtCurrency(difference)}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Assets Side (Right / जिंदगी बाजू) */}
            <div className="w-1/2 flex flex-col">
              <table className={`cbs-table ${openingOnly ? 'cbs-single-row-table leading-tight' : ''} w-full border-collapse text-xs`}>
                <thead>
                  <tr className="bg-slate-100 text-slate-900 border-b border-slate-900 text-center font-bold">
                    {!openingOnly && (
                      <th className="border border-slate-900 py-1.5 px-1 w-[23%] text-center text-[10px]">
                        {reportData.isMidYearFromDate ? 'पूर्वीची शिल्लक' : 'मागील वर्ष'}
                        <br />
                        <span className="font-mono">{reportData.previousYearLabel || '३१/०३/२०२५'}</span>
                      </th>
                    )}
                    <th className={`border border-slate-900 py-1.5 px-2 ${openingOnly ? 'w-[72%]' : 'w-[54%]'} text-center text-xs font-extrabold text-primary print:text-slate-950`}>
                      जिंदगी बाजू / मालमत्ता व येणी (Assets)
                    </th>
                    <th className={`border border-slate-900 py-1.5 px-1 ${openingOnly ? 'w-[28%]' : 'w-[23%]'} text-center text-[10px]`}>
                      {openingOnly ? 'आरंभिक शिल्लक (₹)' : 'चालू वर्ष'}
                      <br />
                      <span className="font-mono">
                        {openingOnly
                          ? openingDateLabel
                          : (reportData.currentYearLabel || (toDate ? formatDisplayDate(toDate) : '३१/०३/२०२६'))}
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {hasAuthCap && (
                    <tr className="bg-white border-b-4 border-double border-slate-900 h-[44px]">
                      {!openingOnly && <td className="border border-slate-900 py-1.5 px-1.5 w-[23%] text-[11px]">&nbsp;</td>}
                      <td className={`border border-slate-900 py-1.5 px-2 ${openingOnly ? 'w-[72%]' : 'w-[54%]'} text-[11px]`}>
                        <div>&nbsp;</div>
                        {(reportData.authorizedCapital.currentYearShareCount > 0 ||
                          reportData.authorizedCapital.shareFaceValue > 0) && (
                          <div className="text-[9.5px] leading-tight">&nbsp;</div>
                        )}
                      </td>
                      <td className={`border border-slate-900 py-1.5 px-1.5 ${openingOnly ? 'w-[28%]' : 'w-[23%]'} text-[11px]`}>&nbsp;</td>
                    </tr>
                  )}
                  {(reportData.assets || []).map((node: ReportNode, i: number) => (
                    <TreeNode key={`asset-${node.id || node.name}-${i}`} node={node} level={0} openingOnly={openingOnly} />
                  ))}
                  {openingOnly && !isTallied && Number(reportData.totalLiabilities || 0) > Number(reportData.totalAssets || 0) && (
                    <tr className="bg-rose-50/90 print:bg-white font-bold text-rose-800 border-t-2 border-rose-700">
                      <td className="border border-slate-900 py-1.5 px-2 w-[72%] text-[11px]">
                        <div className="font-extrabold">आरंभिक शिल्लक तफावत (Difference in Opening Balances)</div>
                        <div className="text-[9.5px] font-normal text-rose-700">देयता बाजू मालमत्ता बाजूंपेक्षा जास्त आहे</div>
                      </td>
                      <td className="border border-slate-900 py-1.5 px-1.5 w-[28%] cbs-num-cell font-extrabold text-[11px]">
                        {fmtCurrency(difference)}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* CBS Standard Grand Totals Footer Row */}
          <div className="flex w-full border-b-2 border-l border-r border-slate-900 font-bold text-slate-950 bg-slate-100 text-[11px] break-inside-avoid">
            <div className="w-1/2 flex border-r border-slate-900">
              {!openingOnly && (
                <div className="w-[23%] py-1.5 px-1.5 border-r border-slate-900 cbs-num-cell font-bold">
                  {reportData.totalPreviousYearLiabilities ? fmtCurrency(reportData.totalPreviousYearLiabilities) : '-'}
                </div>
              )}
              <div className={`${openingOnly ? 'w-[72%]' : 'w-[54%]'} py-1.5 px-2 text-right border-r border-slate-900 font-bold uppercase tracking-wide`}>
                एकूण देयता (Total Liabilities):
              </div>
              <div className={`${openingOnly ? 'w-[28%]' : 'w-[23%]'} py-1.5 px-1.5 cbs-num-cell font-black text-primary bg-primary/10 print:bg-slate-200 print:text-slate-950`}>
                ₹ {fmtCurrency(reportData.totalLiabilities)}
              </div>
            </div>
            <div className="w-1/2 flex">
              {!openingOnly && (
                <div className="w-[23%] py-1.5 px-1.5 border-r border-slate-900 cbs-num-cell font-bold">
                  {reportData.totalPreviousYearAssets ? fmtCurrency(reportData.totalPreviousYearAssets) : '-'}
                </div>
              )}
              <div className={`${openingOnly ? 'w-[72%]' : 'w-[54%]'} py-1.5 px-2 text-right border-r border-slate-900 font-bold uppercase tracking-wide`}>
                एकूण मालमत्ता (Total Assets):
              </div>
              <div className={`${openingOnly ? 'w-[28%]' : 'w-[23%]'} py-1.5 px-1.5 cbs-num-cell font-black text-primary bg-primary/10 print:bg-slate-200 print:text-slate-950`}>
                ₹ {fmtCurrency(reportData.totalAssets)}
              </div>
            </div>
          </div>
        </div>
      )}
    </CbsReportLayout>
  );
}
