import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import {
  Search,
  RefreshCw,
  Receipt,
  PlusCircle,
  AlertTriangle,
  X,
  Share2,
  FileText,
  Table2,
  Eye
} from 'lucide-react';
import * as XLSX from 'xlsx';
import CbsReportLayout, { formatDisplayDate } from './common/CbsReportLayout';
import GoldLoanReceiptPrintModal, { GoldLoanReceiptData } from './GoldLoanReceiptPrintModal';
import CbsQuestPdfReportViewer, { CBS_REPORT_VIEW_BTN_CLASS } from './common/CbsQuestPdfReportViewer';
import { useAuth } from '../context/AuthContext';
import { getBusinessDateStr } from '../utils/businessDateUtils';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import { openAuthenticatedChildTab } from '../utils/authStorage';
import CbsDateInput from './common/CbsDateInput';
import { getAmountInWordsMarathi } from '../utils/marathiWords';
import {
  CbsPaperPreset,
  UnauthorizedPdfError,
  buildCleanAddressLine,
  formatDateDmy,
  parsePaperPreset,
  postQuestPdfBlob,
} from '../utils/cbsPdfReportUtils';

export interface GoldJewelryItem {
  srNo: number;
  goldLoanDetailID: number;
  loanAccountID: number;
  loanAccountNo: string;
  legacyAccountNumber?: string | null;
  applicationNo?: string | null;
  loanApplicationID?: number;
  customerID?: number;
  cifNo?: string;
  memberID: number;
  memberCode: string;
  borrowerName: string;
  customerMobile?: string;
  customerAddress?: string;
  branchName?: string;
  loanRateName?: string;
  interestRate?: number;
  durationMonths?: number;
  ornamentName: string;
  estimatedValue: number;
  netWeight: number;
  grossWeight: number;
  quantity: number;
  purity: number;
  goldRatePerGram: number;
  valuerName?: string | null;
  valuerValuation?: number;
  valuationReceiptNo?: string | null;
  valuationDate?: string | null;
  imagePath?: string | null;
  remarks?: string | null;
  securityDetails?: string | null;
  securityValue?: number;
  isCollateralDetailPending?: boolean;
  voucherStatus?: string | null;
  loanStatus: string;
  sanctionedAmount: number;
  principalBalance: number;
  loanDisbursementDate?: string;
  packetNumber?: string | null;
  custodyStatus?: string | null;
  custodyLocationDisplay?: string | null;
  isRepledged?: boolean;
}

export interface GoldJewelryReportResponse {
  sansthaInfo: any;
  reportDate: string;
  branchName: string;
  items: GoldJewelryItem[];
  totalEstimatedValue: number;
  totalValuerValuation?: number;
  totalNetWeight: number;
  totalGrossWeight: number;
  totalQuantity: number;
  totalAccountsCount: number;
  pendingCollateralAccountsCount?: number;
  totalSanctionedAmount?: number;
  totalPrincipalBalance?: number;
}

interface GoldJewelryReportProps {
  onNavigate?: (tab: string, params?: any) => void;
  receiptCertificateMode?: boolean;
  onClose?: () => void;
}

const formatShortLoanAccNo = (accNo?: string | null): string => {
  if (!accNo) return '-';
  const raw = accNo.trim();
  // Match BBB-SSS-NNNNNNN-C (e.g. 001-209-0000641-8 -> 209-641)
  const dashed = raw.match(/^\d{3}-(\d{3})-0*(\d+)-\d$/);
  if (dashed) return `${dashed[1]}-${dashed[2]}`;
  // Match 14-digit unformatted CBS number (BBB SSS NNNNNNN C)
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 14) {
    const scheme = digits.slice(3, 6);
    const serial = digits.slice(6, 13).replace(/^0+/, '') || '0';
    return `${scheme}-${serial}`;
  }
  return raw;
};

const toMarathiDigits = (val: string | number | null | undefined): string => {
  if (val === null || val === undefined) return '';
  const str = String(val);
  const marathiDigits = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
  return str.replace(/[0-9]/g, d => marathiDigits[parseInt(d, 10)]);
};

const fmtCurrency = (n: number | null | undefined, isMarathi: boolean = false) => {
  const formatted = (n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return isMarathi ? toMarathiDigits(formatted) : formatted;
};

const fmtWeight = (n: number | null | undefined, isMarathi: boolean = false) => {
  const formatted = (n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3
  });
  return isMarathi ? toMarathiDigits(formatted) : formatted;
};

const hasGoldKeyword = (txt?: string | null): boolean => {
  if (!txt) return false;
  const t = txt.toLowerCase();
  return (
    t.includes('gold') ||
    t.includes('सोने') ||
    t.includes('सोन्या') ||
    t.includes('सुवर्ण') ||
    t.includes('दागिन') ||
    t.includes('अलंकार') ||
    t.includes('ornament') ||
    t.includes('jewel')
  );
};

const getSmartInitialAsOfDate = (businessDate?: string): string => {
  return getBusinessDateStr(businessDate);
};

export default function GoldJewelryReport({ onNavigate, receiptCertificateMode = false, onClose }: GoldJewelryReportProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);

  const [reportData, setReportData] = useState<GoldJewelryReportResponse | null>(null);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);
  const [loanAccounts, setLoanAccounts] = useState<any[]>([]);

  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId = effectiveBranch === null ? 'all' : String(effectiveBranch);

  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);
  const [selectedLoanId, setSelectedLoanId] = useState<string>('');
  const [selectedCertKey, setSelectedCertKey] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('Active');
  const [detailFilter, setDetailFilter] = useState<'all' | 'recorded' | 'pending'>(
    receiptCertificateMode ? 'recorded' : 'all'
  );
  const [custodyFilter, setCustodyFilter] = useState<string>('all');
  const [asOfDate, setAsOfDate] = useState<string>(() =>
    receiptCertificateMode ? '' : getSmartInitialAsOfDate(user?.businessDate)
  );
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [digitMode, setDigitMode] = useState<'marathi' | 'english'>('marathi');
  const [signatureTier, setSignatureTier] = useState<'3-tier' | '4-tier'>('3-tier');

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [receiptModalData, setReceiptModalData] = useState<GoldLoanReceiptData | null>(null);
  const [previewPhotoModal, setPreviewPhotoModal] = useState<string | null>(null);

  // QuestPDF State (both Register and Pledge Receipt Certificate modes)
  const [viewMode, setViewMode] = useState<'pdf' | 'interactive'>('pdf');
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>(receiptCertificateMode ? 'a4-portrait' : 'a4-landscape');
  const [copyMode, setCopyMode] = useState<'single' | 'dual'>('single');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>(receiptCertificateMode ? 'GoldPledgeReceipt.pdf' : 'GoldJewelryRegister.pdf');
  const [pdfLoading, setPdfLoading] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfReloadTick, setPdfReloadTick] = useState<number>(0);
  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  const isMarathi = digitMode === 'marathi';
  const d = (val: string | number | null | undefined) => (isMarathi ? toMarathiDigits(val) : String(val ?? ''));

  useEffect(() => {
    if (receiptCertificateMode) return;
    if (user?.businessDate) {
      const bDate = getBusinessDateStr(user.businessDate);
      setAsOfDate(bDate);
    }
  }, [user?.businessDate, receiptCertificateMode]);

  useEffect(() => {
    fetchMasters();
  }, []);

  useEffect(() => {
    handleFetchReport();
  }, [selectedBranchId, selectedLoanId, statusFilter, asOfDate]);

  const fetchMasters = async () => {
    try {
      const [sansthaRes, branchRes, loansRes] = await Promise.allSettled([
        axios.get('/api/SansthaDetails'),
        axios.get('/api/Branches'),
        axios.get('/api/LoanAccounts?ignoreSessionCutoff=true')
      ]);

      if (sansthaRes.status === 'fulfilled' && sansthaRes.value.data) {
        const sData = sansthaRes.value.data;
        setSansthaDetail(Array.isArray(sData) ? sData[0] : sData);
      }
      if (branchRes.status === 'fulfilled' && Array.isArray(branchRes.value.data)) {
        setBranches(branchRes.value.data);
      }
      if (loansRes.status === 'fulfilled' && Array.isArray(loansRes.value.data)) {
        setLoanAccounts(loansRes.value.data);
      }
    } catch (err) {
      console.error('Error loading masters for GoldJewelryReport:', err);
    }
  };

  // Filter dropdown accounts strictly to Gold Loan accounts (+ branch filter) with CustomerID-first display
  const goldLoanDropdownOptions = useMemo(() => {
    return loanAccounts.filter((l: any) => {
      if (selectedBranchId && selectedBranchId !== 'all' && String(l.branchID) !== selectedBranchId) {
        return false;
      }
      return (
        l.loanRate?.collateralCategory?.toLowerCase() === 'gold' ||
        hasGoldKeyword(l.loanRate?.loanType) ||
        hasGoldKeyword(l.loanRate?.shortName) ||
        hasGoldKeyword(l.loanRate?.securityType) ||
        hasGoldKeyword(l.loanType) ||
        hasGoldKeyword(l.securityDetails)
      );
    });
  }, [loanAccounts, selectedBranchId]);

  const handleFetchReport = async () => {
    setIsLoading(true);
    try {
      const params: any = {};
      if (selectedBranchId && selectedBranchId !== 'all') {
        params.branchId = parseInt(selectedBranchId, 10);
      }
      if (selectedLoanId) {
        params.loanAccountId = parseInt(selectedLoanId, 10);
      }
      if (statusFilter) {
        params.status = statusFilter;
      }
      if (asOfDate) {
        params.asOfDate = asOfDate;
      }

      const res = await axios.get<GoldJewelryReportResponse>('/api/Reports/GoldJewelryReport', { params });
      if (res.data) {
        setReportData(res.data);
        if (res.data.sansthaInfo) {
          setSansthaDetail(res.data.sansthaInfo);
        }
      }
    } catch (err) {
      console.error('Error fetching Gold Jewelry report:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleNavigateToAddGold = (item: GoldJewelryItem) => {
    if (item.loanApplicationID && item.loanApplicationID > 0 && onNavigate) {
      onNavigate('loan-process', { applicationId: item.loanApplicationID });
    } else if (item.loanAccountID > 0) {
      sessionStorage.setItem('cbs_target_collateral_loan_id', String(item.loanAccountID));
      if (onNavigate) {
        onNavigate('loan-documents', { loanAccountId: item.loanAccountID });
      } else {
        window.location.href = `/?tab=loan-documents&loanAccountId=${item.loanAccountID}`;
      }
    }
  };

  const handleNavigateToCustody = (item: GoldJewelryItem) => {
    if (item.loanAccountID > 0) {
      sessionStorage.setItem('cbs_target_collateral_loan_id', String(item.loanAccountID));
      if (onNavigate) {
        onNavigate('loan-documents', { loanAccountId: item.loanAccountID });
      } else {
        window.location.href = `/?tab=loan-documents&loanAccountId=${item.loanAccountID}`;
      }
    }
  };

  const buildReceiptDataForItem = (targetItem: GoldJewelryItem): GoldLoanReceiptData => {
    const accItems = (reportData?.items || []).filter(
      i =>
        !i.isCollateralDetailPending &&
        ((targetItem.loanAccountID > 0 && i.loanAccountID === targetItem.loanAccountID) ||
          (targetItem.loanAccountNo && i.loanAccountNo === targetItem.loanAccountNo) ||
          (targetItem.loanApplicationID && i.loanApplicationID === targetItem.loanApplicationID))
    );

    const targetList = accItems.length > 0 ? accItems : [targetItem];

    return {
      receiptNo:
        targetItem.valuationReceiptNo ||
        `GLR-${new Date().getFullYear()}-${String(targetItem.loanAccountID || targetItem.goldLoanDetailID || '001').padStart(4, '0')}`,
      receiptDate: targetItem.valuationDate || targetItem.loanDisbursementDate || asOfDate || getBusinessDateStr(user?.businessDate),
      loanAccountNo: targetItem.loanAccountNo,
      applicationNo: targetItem.applicationNo || (targetItem.loanApplicationID ? String(targetItem.loanApplicationID) : undefined),
      loanAccountID: targetItem.loanAccountID,
      loanApplicationID: targetItem.loanApplicationID,
      borrowerName: targetItem.borrowerName,
      cifNo: targetItem.cifNo,
      memberCode: targetItem.memberCode,
      mobileNo: targetItem.customerMobile,
      address: targetItem.customerAddress,
      loanSchemeName: targetItem.loanRateName || 'सुवर्ण तारण कर्ज',
      sanctionedAmount: targetItem.sanctionedAmount,
      interestRate: targetItem.interestRate,
      durationMonths: targetItem.durationMonths,
      valuerName: targetItem.valuerName || undefined,
      valuationReceiptNo: targetItem.valuationReceiptNo || undefined,
      valuationDate: targetItem.valuationDate || undefined,
      items: targetList.map((it, idx) => ({
        srNo: idx + 1,
        ornamentName: it.ornamentName,
        quantity: it.quantity || 1,
        grossWeight: it.grossWeight,
        netWeight: it.netWeight,
        purity: it.purity ? `${it.purity}K` : '-',
        goldRatePerGram: it.goldRatePerGram,
        estimatedValue: it.estimatedValue,
        valuerValuation: it.valuerValuation || it.securityValue || 0,
        valuerName: it.valuerName,
        valuationReceiptNo: it.valuationReceiptNo,
        valuationDate: it.valuationDate,
        imagePath: it.imagePath,
        remarks: it.remarks
      })),
      branchName: targetItem.branchName || reportData?.branchName || sansthaDetail?.branchName || 'मुख्य शाखा',
      sansthaInfo: reportData?.sansthaInfo || sansthaDetail
    };
  };

  const handleOpenReceipt = (targetItem: GoldJewelryItem) => {
    const receiptData = buildReceiptDataForItem(targetItem);

    document.body.classList.remove(
      'cbs-print-a4-portrait',
      'cbs-print-a4-landscape',
      'cbs-print-legal-landscape',
      'cbs-print-a5-portrait'
    );
    setReceiptModalData(receiptData);
  };

  const filteredItems = useMemo(() => {
    return (reportData?.items || []).filter(item => {
      if (detailFilter === 'recorded' && item.isCollateralDetailPending) return false;
      if (detailFilter === 'pending' && !item.isCollateralDetailPending) return false;
      if (custodyFilter !== 'all') {
        const effCustody = item.custodyStatus || 'BRANCH_SAFE';
        if (effCustody !== custodyFilter) return false;
      }

      if (!searchTerm.trim()) return true;
      const term = searchTerm.toLowerCase().trim();
      return (
        (item.loanAccountNo || '').toLowerCase().includes(term) ||
        (item.legacyAccountNumber || '').toLowerCase().includes(term) ||
        (item.borrowerName || '').toLowerCase().includes(term) ||
        (item.ornamentName || '').toLowerCase().includes(term) ||
        (item.cifNo || '').toLowerCase().includes(term) ||
        (item.memberCode || '').toLowerCase().includes(term) ||
        (item.packetNumber && item.packetNumber.toLowerCase().includes(term)) ||
        (item.custodyLocationDisplay && item.custodyLocationDisplay.toLowerCase().includes(term)) ||
        (item.valuerName && item.valuerName.toLowerCase().includes(term)) ||
        (item.valuationReceiptNo && item.valuationReceiptNo.toLowerCase().includes(term)) ||
        (item.customerMobile && item.customerMobile.includes(term))
      );
    });
  }, [reportData?.items, detailFilter, custodyFilter, searchTerm]);

  // Compute deduplicated account metrics & ornament totals across filteredItems
  const metrics = useMemo(() => {
    const accountMap = new Map<string, { sanctioned: number; balance: number; isPending: boolean }>();
    let estVal = 0;
    let valuerVal = 0;
    let netWt = 0;
    let grossWt = 0;
    let qty = 0;
    let recordedOrnamentsCount = 0;

    filteredItems.forEach((item, index) => {
      const key = item.loanAccountID > 0 ? `ACC_${item.loanAccountID}` : `APP_${item.loanApplicationID || index}`;
      if (!accountMap.has(key)) {
        accountMap.set(key, {
          sanctioned: item.sanctionedAmount || 0,
          balance: item.principalBalance || 0,
          isPending: Boolean(item.isCollateralDetailPending)
        });
      }

      if (!item.isCollateralDetailPending) {
        recordedOrnamentsCount += 1;
      }
      estVal += item.estimatedValue || 0;
      valuerVal += item.valuerValuation || item.securityValue || item.estimatedValue || 0;
      netWt += item.netWeight || 0;
      grossWt += item.grossWeight || 0;
      qty += item.quantity || 0;
    });

    let totalSanctioned = 0;
    let totalBalance = 0;
    let pendingAccCount = 0;
    accountMap.forEach(v => {
      totalSanctioned += v.sanctioned;
      totalBalance += v.balance;
      if (v.isPending) pendingAccCount += 1;
    });

    return {
      uniqueAccountsCount: accountMap.size,
      pendingAccountsCount: pendingAccCount,
      recordedOrnamentsCount,
      totalEstimatedValue: estVal,
      totalValuerValue: valuerVal,
      totalNetWeight: netWt,
      totalGrossWeight: grossWt,
      totalQuantity: qty,
      totalSanctioned,
      totalPrincipalBalance: totalBalance
    };
  }, [filteredItems]);

  const handleExportExcel = () => {
    if (!filteredItems || filteredItems.length === 0) {
      alert('एक्सेलमध्ये एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
      return;
    }

    const seenAccKeys = new Set<string>();
    const excelRows = filteredItems.map((item, idx) => {
      const accKey = item.loanAccountID > 0 ? `ACC_${item.loanAccountID}` : `APP_${item.loanApplicationID || idx}`;
      const isFirstRowForAccount = !seenAccKeys.has(accKey);
      seenAccKeys.add(accKey);

      return {
        'अ.क्र.': idx + 1,
        'कर्ज खाते क्र.': item.loanAccountNo,
        'जुना खाते क्र.': item.legacyAccountNumber || '',
        'वाटप दिनांक': item.loanDisbursementDate ? formatDisplayDate(item.loanDisbursementDate) : '',
        'सीआयएफ (CIF)': item.cifNo || item.memberCode || '',
        'कर्जदाराचे नाव': item.borrowerName,
        'मोबाईल नं': item.customerMobile || '',
        'मंजूर कर्ज (₹)': isFirstRowForAccount ? item.sanctionedAmount : ('' as any),
        'येणे मुद्दल बाकी (₹)': isFirstRowForAccount ? item.principalBalance : ('' as any),
        'सोने जिन्नस तपशील': item.ornamentName,
        'दागिना नोंद स्थिती': item.isCollateralDetailPending ? 'सारांश नोंद / सुट्टे दागिने बाकी' : 'नोंद पूर्ण',
        'नग': item.quantity || 0,
        'ग्रॉस वजन (ग्रॅम)': item.grossWeight || 0,
        'शुध्द वजन (ग्रॅम)': item.netWeight || 0,
        'शुद्धता (Karat)': !item.purity ? '' : `${item.purity}K`,
        'प्रति ग्रॅम दर (₹)': item.goldRatePerGram || 0,
        'सिस्टीम किंमत (₹)': item.estimatedValue || 0,
        'सोनार मूल्यांकन (₹)': item.valuerValuation || item.securityValue || item.estimatedValue || 0,
        'सोनाराचे नाव': item.valuerName || '',
        'व्हॅल्युएशन पावती क्र': item.valuationReceiptNo || '',
        'मूल्यांकन दिनांक': item.valuationDate ? formatDisplayDate(item.valuationDate) : '',
        'पाकीट क्र.': item.packetNumber || '',
        'दागिने कस्टडी ठिकाण': item.custodyLocationDisplay || '',
        'शेरा': item.remarks || '',
        'कर्ज स्थिती':
          item.loanStatus === 'Active'
            ? (item.voucherStatus === 'Pending' ? 'चालू (व्हाउचर प्रलंबित)' : 'चालू')
            : item.loanStatus === 'Pending Disbursement'
              ? 'वाटप बाकी'
              : 'बंद'
      };
    });

    excelRows.push({
      'अ.क्र.': '' as any,
      'कर्ज खाते क्र.': '',
      'जुना खाते क्र.': '',
      'वाटप दिनांक': '',
      'सीआयएफ (CIF)': '',
      'कर्जदाराचे नाव': 'एकूण (Grand Total):',
      'मोबाईल नं': `खाती: ${metrics.uniqueAccountsCount}`,
      'मंजूर कर्ज (₹)': metrics.totalSanctioned,
      'येणे मुद्दल बाकी (₹)': metrics.totalPrincipalBalance,
      'सोने जिन्नस तपशील': `नोंदवलेले जिन्नस: ${metrics.recordedOrnamentsCount}`,
      'दागिना नोंद स्थिती': metrics.pendingAccountsCount > 0 ? `${metrics.pendingAccountsCount} खाती तपशील बाकी` : 'पूर्ण',
      'नग': metrics.totalQuantity,
      'ग्रॉस वजन (ग्रॅम)': metrics.totalGrossWeight,
      'शुध्द वजन (ग्रॅम)': metrics.totalNetWeight,
      'शुद्धता (Karat)': '',
      'प्रति ग्रॅम दर (₹)': '' as any,
      'सिस्टीम किंमत (₹)': metrics.totalEstimatedValue,
      'सोनार मूल्यांकन (₹)': metrics.totalValuerValue,
      'सोनाराचे नाव': '',
      'व्हॅल्युएशन पावती क्र': '',
      'मूल्यांकन दिनांक': '',
      'पाकीट क्र.': '',
      'दागिने कस्टडी ठिकाण': '',
      'शेरा': '',
      'कर्ज स्थिती': ''
    });

    const worksheet = XLSX.utils.json_to_sheet(excelRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'सोने जिन्नस यादी');

    const fileName = `Sone_Jinnas_Yadi_${asOfDate || getBusinessDateStr(user?.businessDate)}.xlsx`;
    XLSX.writeFile(workbook, fileName);
  };

  const activeSanstha = reportData?.sansthaInfo || sansthaDetail;
  const resolvedBranchName = useMemo(() => {
    if (reportData?.branchName) return reportData.branchName;
    if (selectedBranchId === 'all') return 'सर्व शाखा';
    const b = branches.find(br => String(br.branchID) === selectedBranchId);
    return b?.branchName || 'मुख्य शाखा';
  }, [reportData?.branchName, selectedBranchId, branches]);

  const preparedByText = user?.username
    ? `${user.username}${user.roleName || user.role ? ` (${user.roleName || user.role})` : ''}`
    : 'Admin';

  const summaryBanner = (
    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-center text-xs">
      <div>
        <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">एकूण सोनेतारण खाती</span>
        <strong className="text-primary font-mono text-[11.5px]">
          {d(metrics.uniqueAccountsCount)} खाती
          {metrics.pendingAccountsCount > 0 && (
            <span className="text-amber-700 font-normal text-[10px] ml-1">
              ({d(metrics.pendingAccountsCount)} तपशील बाकी)
            </span>
          )}
        </strong>
      </div>

      <div>
        <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">नोंदवलेले जिन्नस / नग</span>
        <strong className="text-slate-900 font-mono text-[11.5px]">
          {d(metrics.recordedOrnamentsCount)} जिन्नस ({d(metrics.totalQuantity)} नग)
        </strong>
      </div>

      <div>
        <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">ग्रॉस / शुद्ध वजन</span>
        <strong className="text-slate-900 font-mono text-[11.5px]">
          {fmtWeight(metrics.totalGrossWeight, isMarathi)}g / <span className="text-amber-900">{fmtWeight(metrics.totalNetWeight, isMarathi)}g</span>
        </strong>
      </div>

      <div>
        <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">सोनार / सिस्टीम मूल्यांकन</span>
        <strong className="text-emerald-700 font-mono text-[11.5px]">
          ₹ {fmtCurrency(metrics.totalValuerValue > 0 ? metrics.totalValuerValue : metrics.totalEstimatedValue, isMarathi)}
        </strong>
      </div>

      <div className="sm:text-right">
        <span className="text-slate-500 block text-[9.5px] uppercase font-semibold">एकूण मंजूर कर्ज / मुद्दल बाकी</span>
        <strong className="text-slate-950 font-mono text-[11.5px]">
          ₹ {fmtCurrency(metrics.totalPrincipalBalance, isMarathi)}
        </strong>
      </div>
    </div>
  );

  const filterControls = (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      {/* Branch */}
      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-600 whitespace-nowrap">शाखा:</label>
        <select
          value={selectedBranchId}
          disabled={!isHOUser}
          onChange={e => {
            setSelectedBranchId(e.target.value);
            setSelectedLoanId('');
          }}
          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] bg-white text-slate-800 w-24 sm:w-28 disabled:bg-slate-100 disabled:text-slate-600"
        >
          {isHOUser && <option value="all">सर्व शाखा</option>}
          {(isHOUser || !lockedBranchId ? branches : branches.filter((b: any) => Number(b.branchID) === Number(lockedBranchId))).map((b: any) => (
            <option key={b.branchID} value={b.branchID.toString()}>
              {b.branchName}
            </option>
          ))}
        </select>
      </div>

      {/* Gold Loan Account */}
      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-600 whitespace-nowrap">खाते:</label>
        <select
          value={selectedLoanId}
          onChange={e => setSelectedLoanId(e.target.value)}
          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] bg-white text-slate-800 w-32 sm:w-44"
        >
          <option value="">सर्व सोनेतारण खाती</option>
          {goldLoanDropdownOptions.map((l: any) => {
            const cust = l.customer || l.member?.customer || l.member;
            const fullName = cust
              ? `${cust.firstName || ''} ${cust.middleName || ''} ${cust.lastName || ''}`.trim().replace(/\s+/g, ' ')
              : '';
            const cif = l.customer?.cifNo || l.member?.customer?.cifNo || l.member?.memberCode || '';
            return (
              <option key={l.loanAccountID} value={l.loanAccountID.toString()}>
                {l.loanAccountNo} - {cif ? `${cif} ` : ''}{fullName || `ID:${l.loanAccountID}`}
              </option>
            );
          })}
        </select>
      </div>

      {/* Loan Status */}
      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-600 whitespace-nowrap">स्थिती:</label>
        <select
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value)}
          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] bg-white text-slate-800 w-20 sm:w-24"
        >
          <option value="Active">चालू</option>
          <option value="Closed">बंद</option>
          <option value="All">सर्व</option>
        </select>
      </div>

      {/* Ornament Detail Status */}
      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-600 whitespace-nowrap">तपशील:</label>
        <select
          value={detailFilter}
          onChange={e => setDetailFilter(e.target.value as 'all' | 'recorded' | 'pending')}
          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] bg-white text-slate-800 w-28"
        >
          <option value="all">सर्व सोनेतारण</option>
          <option value="recorded">दागिने नोंदवलेली</option>
          <option value="pending">तपशील भरणे बाकी</option>
        </select>
      </div>

      {/* Custody Location Filter */}
      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-600 whitespace-nowrap">कस्टडी:</label>
        <select
          value={custodyFilter}
          onChange={e => setCustodyFilter(e.target.value)}
          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] bg-white text-slate-800 w-28 sm:w-32"
        >
          <option value="all">सर्व कस्टडी</option>
          <option value="BRANCH_SAFE">शाखा तिजोरी</option>
          <option value="OWN_LOCKER">संस्था लॉकर</option>
          <option value="EXTERNAL_LOCKER">बाह्य बँक लॉकर</option>
          <option value="REPLEDGED_BORROWING">पुनर्गहाण (Re-pledged)</option>
          <option value="RELEASED_TO_CUSTOMER">खातेदारास सुपूर्द</option>
        </select>
      </div>

      {/* As-Of Date */}
      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-slate-600 whitespace-nowrap">दिनांक:</label>
        <div className="inline-flex items-center">
          <CbsDateInput
            maxToday
            value={asOfDate}
            onChange={e => setAsOfDate(e.target.value)}
            title="निवडलेल्या तारखेअखेरचा अहवाल (सर्व तारखांसाठी बाजूचे ✕ बटण दाबा)"
            className={`h-6 border border-slate-300 px-1 text-[10.5px] bg-white text-slate-800 w-28 ${
              asOfDate ? 'rounded-l border-r-0' : 'rounded'
            }`}
          />
          {asOfDate && (
            <button
              type="button"
              onClick={() => setAsOfDate('')}
              title="तारीख फिल्टर काढा (सर्व तारखांच्या नोंदी पहा)"
              className="h-6 px-1.5 border border-slate-300 rounded-r bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-600 flex items-center justify-center cursor-pointer"
            >
              <X size={10} />
            </button>
          )}
        </div>
      </div>

      {/* Search */}
      <div className="relative w-36 sm:w-44">
        <Search size={11} className="absolute left-1.5 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          placeholder="खाते, नाव, दागिना शोधा..."
          value={searchTerm}
          onChange={e => setSearchTerm(e.target.value)}
          className="w-full pl-5 pr-1.5 h-6 border border-slate-300 rounded text-[10.5px] bg-white text-slate-800 focus:outline-none focus:border-primary"
        />
      </div>

      {/* Digit Mode */}
      <select
        value={digitMode}
        onChange={e => setDigitMode(e.target.value as 'marathi' | 'english')}
        title="अंक भाषा निवडा"
        className="h-6 border border-slate-300 rounded px-1 text-[10.5px] bg-white text-slate-800"
      >
        <option value="marathi">मराठी १,२,३</option>
        <option value="english">Eng 1,2,3</option>
      </select>

      {/* Signature Tier Selector (Matching CbsSampleReport.tsx) */}
      <select
        value={signatureTier}
        onChange={e => setSignatureTier(e.target.value as '3-tier' | '4-tier')}
        title="स्वाक्षरी स्तर निवडा"
        className="h-6 border border-slate-300 rounded px-1 text-[10.5px] bg-white text-slate-800"
      >
        <option value="3-tier">३-स्तरीय स्वाक्षरी</option>
        <option value="4-tier">४-स्तरीय स्वाक्षरी</option>
      </select>

      {/* Return to QuestPDF View button inside interactive table mode */}
      <button
        type="button"
        onClick={() => setViewMode('pdf')}
        className="h-6 bg-slate-800 hover:bg-slate-900 text-white px-2 rounded text-[10.5px] font-bold shadow-2xs flex items-center gap-1 cursor-pointer"
      >
        <FileText size={11} />
        <span>PDF अहवाल पहा</span>
      </button>

      {/* Refresh Button */}
      <button
        type="button"
        onClick={handleFetchReport}
        disabled={isLoading}
        className={CBS_REPORT_VIEW_BTN_CLASS}
      >
        {isLoading ? <RefreshCw size={14} className="animate-spin" /> : <Eye size={14} />}
        <span>पहा</span>
      </button>

      {/* Direct A4 Pledge Receipt Button when single account is selected */}
      {selectedLoanId && filteredItems.length > 0 && (
        <button
          type="button"
          onClick={() => handleOpenReceipt(filteredItems[0])}
          className="h-6 bg-amber-600 hover:bg-amber-700 text-white px-2 rounded text-[10.5px] font-bold shadow-2xs flex items-center gap-1 cursor-pointer"
          title="निवडलेल्या खात्याची सुवर्ण तारण पावती प्रिंट करा"
        >
          <Receipt size={11} />
          <span>पावती</span>
        </button>
      )}
    </div>
  );

  // Mode A: Tabular QuestPDF for Gold Jewelry Register
  useEffect(() => {
    if (receiptCertificateMode || viewMode !== 'pdf') return;
    let active = true;
    const renderRegisterPdf = async () => {
      setPdfLoading(true);
      setPdfError(null);
      try {
        const cleanBorrowerName = (raw?: string | null): string => {
          const text = String(raw || '').trim();
          if (!text) return '-';
          return text.replace(/^(?:CIF|MEM)\s*[A-Za-z0-9\-]+\s*[-–:]\s*/i, '').trim() || text;
        };

        const cleanOrnamentName = (raw?: string | null): string => {
          const text = String(raw || '').trim();
          if (!text) return 'सोने दागिना';
          const stripped = text.replace(/\s*\([A-Za-z][A-Za-z\s\/\-]*\)/g, '').replace(/\s{2,}/g, ' ').trim();
          return stripped || text;
        };

        const cleanCustodyLabel = (it: GoldJewelryItem): string => {
          const raw = String(it.custodyLocationDisplay || '').trim();
          if (!raw) return '';
          if (it.isRepledged) {
            return raw.replace(/^पुनर्गहाण\s*\(Re-pledged\):\s*/i, 'पुनर्गहाण: ').trim();
          }
          return raw
            .replace(/^शाखा तिजोरी\s*\(रॅक\/ट्रे:\s*/i, '')
            .replace(/^तिजोरी:\s*/i, '')
            .replace(/\)$/, '')
            .trim();
        };

        const { format, orientation } = parsePaperPreset(paperPreset);
        const seenAcc = new Set<string>();
        let accSr = 0;
        const pdfRows: any[] = filteredItems.map((item, idx) => {
          const accKey = item.loanAccountID > 0 ? `ACC_${item.loanAccountID}` : `APP_${item.loanApplicationID || idx}`;
          const isFirst = !seenAcc.has(accKey);
          seenAcc.add(accKey);
          if (isFirst) accSr++;

          const isPending = Boolean(item.isCollateralDetailPending);
          const shortAcc = d(formatShortLoanAccNo(item.loanAccountNo));
          const accDisplay = item.legacyAccountNumber
            ? `${shortAcc} (${d(item.legacyAccountNumber)})`
            : shortAcc;

          const ornamentBase = isPending
            ? (item.netWeight > 0 || (item.securityValue && item.securityValue > 0) ? 'सारांश (दागिने बाकी)' : 'तपशील भरणे बाकी')
            : `${cleanOrnamentName(item.ornamentName)}${item.purity > 0 ? ` (${d(item.purity)}K)` : ''}`;

          const custodyPart = isFirst ? cleanCustodyLabel(item) : '';
          const valuerPart = isFirst && item.valuerName
            ? `${item.valuerName}${item.valuationReceiptNo ? ` (#${d(item.valuationReceiptNo)})` : ''}`
            : '';
          const custodyValuerText = [custodyPart, valuerPart].filter(Boolean).join(' • ');

          return {
            rowKind: isFirst ? 'data-group-start' : 'data',
            cells: [
              isFirst ? d(accSr) : '',
              isFirst ? accDisplay : '',
              isFirst ? (item.loanDisbursementDate ? d(formatDateDmy(item.loanDisbursementDate)) : '-') : '',
              isFirst ? cleanBorrowerName(item.borrowerName) : '',
              isFirst ? fmtCurrency(item.principalBalance, isMarathi) : '',
              ornamentBase,
              isPending ? (item.quantity > 0 ? d(item.quantity) : '-') : d(item.quantity || 1),
              isPending ? (item.grossWeight > 0 ? fmtWeight(item.grossWeight, isMarathi) : '-') : fmtWeight(item.grossWeight, isMarathi),
              isPending ? (item.netWeight > 0 ? fmtWeight(item.netWeight, isMarathi) : '-') : fmtWeight(item.netWeight, isMarathi),
              isPending
                ? ((item.valuerValuation || item.securityValue || 0) > 0 ? fmtCurrency(item.valuerValuation || item.securityValue || 0, isMarathi) : '-')
                : fmtCurrency(item.valuerValuation || item.estimatedValue, isMarathi),
              custodyValuerText
            ]
          };
        });

        if (filteredItems.length > 0) {
          pdfRows.push({
            rowKind: 'grand-total',
            cells: [
              '', '', '',
              `एकूण (खाती: ${d(metrics.uniqueAccountsCount)}) :`,
              fmtCurrency(metrics.totalPrincipalBalance, isMarathi),
              `जिन्नस: ${d(metrics.recordedOrnamentsCount)}`,
              d(metrics.totalQuantity),
              fmtWeight(metrics.totalGrossWeight, isMarathi),
              fmtWeight(metrics.totalNetWeight, isMarathi),
              fmtCurrency(metrics.totalValuerValue, isMarathi),
              `मंजूर: ₹ ${fmtCurrency(metrics.totalSanctioned, isMarathi)}`
            ]
          });
        }

        const payload = {
          sansthaName: activeSanstha?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(activeSanstha),
          regNo: activeSanstha?.registrationNo || '-',
          regDate: activeSanstha?.registrationDate ? formatDateDmy(activeSanstha.registrationDate) : '-',
          branchName: resolvedBranchName,
          reportTitle: 'सोने जिन्नस यादी (GOLD JEWELRY REGISTER)',
          leftMetaLabel: 'एकूण खाती',
          leftMetaValue: `${d(metrics.uniqueAccountsCount)} खाती`,
          rightMetaLabel: 'दिनांक अखेर',
          rightMetaValue: asOfDate ? d(formatDateDmy(asOfDate)) : 'आजअखेर',
          filePrefix: 'GoldJewelryRegister',
          kpis: [
            { label: 'एकूण सोनेतारण खाती', value: `${d(metrics.uniqueAccountsCount)} खाती` },
            { label: 'नोंदवलेले जिन्नस / नग', value: `${d(metrics.recordedOrnamentsCount)} जिन्नस (${d(metrics.totalQuantity)} नग)` },
            { label: 'ग्रॉस / शुद्ध वजन', value: `${fmtWeight(metrics.totalGrossWeight, isMarathi)}g / ${fmtWeight(metrics.totalNetWeight, isMarathi)}g` },
            { label: 'सोनार मूल्यांकन / मुद्दल बाकी', value: `₹ ${fmtCurrency(metrics.totalValuerValue, isMarathi)} / ₹ ${fmtCurrency(metrics.totalPrincipalBalance, isMarathi)}` }
          ],
          columns: [
            { header: 'अ.क्र.', widthWeight: 0.42, align: 'center', isNumeric: true },
            { header: 'खाते (जुना)', widthWeight: 0.98, align: 'center', isNumeric: true },
            { header: 'दिनांक', widthWeight: 0.90, align: 'center', isNumeric: true },
            { header: 'कर्जदाराचे नाव', widthWeight: 1.72, align: 'left', isNumeric: false },
            { header: 'मुद्दल बाकी ₹', widthWeight: 1.05, align: 'right', isNumeric: true },
            { header: 'दागिना तपशील', widthWeight: 1.68, align: 'left', isNumeric: false },
            { header: 'नग', widthWeight: 0.42, align: 'center', isNumeric: true },
            { header: 'ग्रॉस (g)', widthWeight: 0.72, align: 'right', isNumeric: true },
            { header: 'शुद्ध (g)', widthWeight: 0.72, align: 'right', isNumeric: true },
            { header: 'मूल्यांकन ₹', widthWeight: 1.05, align: 'right', isNumeric: true },
            { header: 'कस्टडी / सोनार', widthWeight: 1.54, align: 'left', isNumeric: false }
          ],
          rows: pdfRows,
          emptyMessage: 'निवडलेल्या निकषांनुसार सोने जिन्नस नोंदी आढळल्या नाहीत.',
          closingBannerText: `एकूण खाती : ${d(metrics.uniqueAccountsCount)}  |  निव्वळ वजन : ${fmtWeight(metrics.totalNetWeight, isMarathi)} ग्रॅम  |  अधिकृत मूल्यांकन : ₹ ${fmtCurrency(metrics.totalValuerValue, isMarathi)}`,
          signatureMode: signatureTier,
          footerLeftText: `सोने जिन्नस यादी | ${resolvedBranchName}`,
          format,
          orientation,
          fontSizeBoost: 1.6
        };

        const blob = await postQuestPdfBlob('/api/ReportPdf/TabularReport', payload, user?.token);
        if (!active) return;
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        const nextUrl = URL.createObjectURL(blob);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
        const orientTag = orientation === 'portrait' ? 'Portrait' : 'Landscape';
        setPdfFilename(`GoldJewelryRegister_${format}_${orientTag}_${asOfDate || 'All'}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setPdfError(err.message);
          toast.error(err.message);
        } else {
          setPdfError(err?.message || 'सोने जिन्नस यादी PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setPdfLoading(false);
      }
    };

    renderRegisterPdf();
    return () => { active = false; };
  }, [receiptCertificateMode, viewMode, filteredItems, paperPreset, digitMode, signatureTier, activeSanstha, resolvedBranchName, asOfDate, pdfReloadTick]);

  // Mode B: Gold Loan Pledge Receipt & Valuation Certificate QuestPDF
  const certEntriesData = useMemo(() => {
    if (!receiptCertificateMode) return { recordedUniqueAccounts: [] as Array<{ key: string; item: GoldJewelryItem }>, activeEntry: null as { key: string; item: GoldJewelryItem } | null, directReceiptData: null as GoldLoanReceiptData | null };
    const recordedAccountsMap = new Map<string, GoldJewelryItem>();
    for (const it of filteredItems) {
      if (it.isCollateralDetailPending) continue;
      const key =
        it.loanAccountID > 0
          ? String(it.loanAccountID)
          : it.loanAccountNo || `APP_${it.loanApplicationID || it.goldLoanDetailID}`;
      if (!recordedAccountsMap.has(key)) recordedAccountsMap.set(key, it);
    }
    const recordedUniqueAccounts = Array.from(recordedAccountsMap.entries()).map(([key, item]) => ({ key, item }));
    const activeEntry = recordedUniqueAccounts.find((e) => e.key === selectedCertKey) || recordedUniqueAccounts[0] || null;
    const directReceiptData = activeEntry ? buildReceiptDataForItem(activeEntry.item) : null;
    return { recordedUniqueAccounts, activeEntry, directReceiptData };
  }, [receiptCertificateMode, filteredItems, selectedCertKey, reportData]);

  useEffect(() => {
    if (!receiptCertificateMode) return;
    const rData = certEntriesData.directReceiptData;
    if (!rData) {
      if (pdfUrlRef.current) {
        URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = null;
      }
      setPdfUrl(null);
      return;
    }

    let active = true;
    const renderCertPdf = async () => {
      setPdfLoading(true);
      setPdfError(null);
      try {
        const { format, orientation } = parsePaperPreset(paperPreset);
        const items = rData.items || [];
        const totalQty = items.reduce((s, i) => s + (Number(i.quantity) || 1), 0);
        const totalGross = items.reduce((s, i) => s + (Number(i.grossWeight) || 0), 0);
        const totalNet = items.reduce((s, i) => s + (Number(i.netWeight) || 0), 0);
        const totalSys = items.reduce((s, i) => s + (Number(i.estimatedValue) || 0), 0);
        const totalVal = items.reduce((s, i) => s + (Number(i.valuerValuation) || Number(i.estimatedValue) || 0), 0);
        const officialVal = totalVal > 0 ? totalVal : totalSys;
        const cleanScheme = (rData.loanSchemeName || 'सुवर्ण तारण कर्ज')
          .replace(/\s*\(?\s*[\d०-९]+(?:\.[\d०-९]+)?\s*%\s*(?:p\.?\s*a\.?|वार्षिक)?\s*\)?/gi, '')
          .replace(/\s{2,}/g, ' ')
          .trim() || 'सुवर्ण तारण कर्ज';
        const primaryPhoto = items.find((it) => it.imagePath && it.imagePath.trim())?.imagePath || '';

        const payload = {
          sansthaName: activeSanstha?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(activeSanstha),
          phone: activeSanstha?.contactNo || activeSanstha?.phoneNo || activeSanstha?.phone || '',
          regNo: activeSanstha?.registrationNo || '-',
          regDate: activeSanstha?.registrationDate || '',
          branchName: rData.branchName || resolvedBranchName,
          receiptNo: rData.receiptNo || `GLR-${new Date().getFullYear()}-${String(rData.loanAccountID || '001').padStart(4, '0')}`,
          receiptDate: rData.receiptDate || asOfDate || getBusinessDateStr(user?.businessDate),
          loanAccountNo: rData.loanAccountNo || '',
          applicationNo: rData.applicationNo || '',
          loanSchemeName: cleanScheme,
          borrowerName: rData.borrowerName || '-',
          cifNo: rData.cifNo || '',
          memberCode: rData.memberCode || '',
          mobileNo: rData.mobileNo || '',
          address: rData.address || '',
          sanctionedAmount: rData.sanctionedAmount || 0,
          primaryValuerName: rData.valuerName || items.find((i) => i.valuerName)?.valuerName || '-',
          primaryValuerReceiptNo: rData.valuationReceiptNo || items.find((i) => i.valuationReceiptNo)?.valuationReceiptNo || '-',
          primaryValuerDate: rData.valuationDate || items.find((i) => i.valuationDate)?.valuationDate || rData.receiptDate || '',
          totalQuantity: totalQty,
          totalGrossWeight: totalGross,
          totalNetWeight: totalNet,
          officialValuation: officialVal,
          valuationInWords: getAmountInWordsMarathi(Math.round(officialVal)),
          primaryPhotoBase64OrPath: primaryPhoto,
          copyMode,
          format,
          orientation,
          items: items.map((it, idx) => ({
            srNo: idx + 1,
            ornamentName: it.ornamentName || '-',
            quantity: Number(it.quantity) || 1,
            grossWeight: Number(it.grossWeight) || 0,
            netWeight: Number(it.netWeight) || 0,
            purityText: String(it.purity || '-'),
            goldRatePerGram: Number(it.goldRatePerGram) || 0,
            valuation: Number(it.valuerValuation) || Number(it.estimatedValue) || 0,
            remarks: it.remarks || '-'
          }))
        };

        const blob = await postQuestPdfBlob('/api/ReportPdf/GoldPledgeReceipt', payload, user?.token);
        if (!active) return;
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        const nextUrl = URL.createObjectURL(blob);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
        setPdfFilename(`GoldPledgeReceipt_${rData.loanAccountNo || rData.receiptNo}_${copyMode === 'dual' ? 'DualCopy' : 'SingleCopy'}_${format}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setPdfError(err.message);
          toast.error(err.message);
        } else {
          setPdfError(err?.message || 'सुवर्ण तारण पावती PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setPdfLoading(false);
      }
    };

    renderCertPdf();
    return () => { active = false; };
  }, [receiptCertificateMode, certEntriesData.directReceiptData, copyMode, paperPreset, activeSanstha, resolvedBranchName, pdfReloadTick]);

  const handleCertWhatsAppShare = () => {
    const rData = certEntriesData.directReceiptData;
    if (!rData) return;
    const sName = activeSanstha?.sansthaName || 'सहकारी पतसंस्था';
    const accNo = rData.loanAccountNo || rData.applicationNo || '-';
    const cleanMob = (rData.mobileNo || '').replace(/\D/g, '');
    const items = rData.items || [];
    const totalQty = items.reduce((s, i) => s + (Number(i.quantity) || 1), 0);
    const totalNet = items.reduce((s, i) => s + (Number(i.netWeight) || 0), 0);
    const officialVal = items.reduce((s, i) => s + (Number(i.valuerValuation) || Number(i.estimatedValue) || 0), 0);
    const itemLines = items.map((it, idx) =>
      `${idx + 1}. *${it.ornamentName}* | नग: ${it.quantity} | ग्रॉस: ${fmtWeight(it.grossWeight)}g | निव्वळ: ${fmtWeight(it.netWeight)}g | शुद्धता: ${it.purity} | व्हॅल्युएशन: ₹${fmtCurrency(it.valuerValuation || it.estimatedValue)}`
    ).join('\n');
    const msg = `🏦 *${sName}*\n📜 *सुवर्ण कर्ज तारण ठेव पावती*\nकर्जदार: *${rData.borrowerName}*\nखाते क्र.: ${accNo}\nपावती क्र.: ${rData.receiptNo || '-'}\n${itemLines}\nएकूण नग: ${totalQty} | निव्वळ वजन: ${fmtWeight(totalNet)}g\nअधिकृत मूल्यांकन: ₹${fmtCurrency(officialVal)}`;
    const encoded = encodeURIComponent(msg);
    window.open(cleanMob ? `https://api.whatsapp.com/send?phone=91${cleanMob}&text=${encoded}` : `https://api.whatsapp.com/send?text=${encoded}`, '_blank');
  };

  // Direct Pledge Receipt & Valuation Certificate Mode (QuestPDF Viewer)
  if (receiptCertificateMode) {
    const { recordedUniqueAccounts, activeEntry, directReceiptData } = certEntriesData;

    const certToolbar = (
      <>
        {isHOUser && (
          <select
            value={selectedBranchId}
            onChange={(e) => { setSelectedBranchId(e.target.value); setSelectedCertKey(''); }}
            className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
          >
            <option value="all">सर्व शाखा</option>
            {branches.map((b) => (
              <option key={b.branchID} value={String(b.branchID)}>{b.branchName}</option>
            ))}
          </select>
        )}

        <select
          value={activeEntry?.key || ''}
          onChange={(e) => setSelectedCertKey(e.target.value)}
          className="h-6 max-w-[230px] border border-white/40 rounded px-1 text-[11px] font-semibold bg-white text-slate-900 focus:outline-none shrink-0"
        >
          {recordedUniqueAccounts.length === 0 ? (
            <option value="">-- दागिने नोंदवलेले खाते नाही --</option>
          ) : (
            recordedUniqueAccounts.map(({ key, item }) => (
              <option key={key} value={key}>
                {formatShortLoanAccNo(item.loanAccountNo)}{item.legacyAccountNumber ? ` [${item.legacyAccountNumber}]` : ''} — {item.borrowerName}
              </option>
            ))
          )}
        </select>

        <input
          type="text"
          placeholder="नाव / खाते शोधा..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="h-6 w-28 border border-white/40 rounded px-1.5 text-[11px] bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none shrink-0"
        />

        <select
          value={copyMode}
          onChange={(e) => setCopyMode(e.target.value as 'single' | 'dual')}
          className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        >
          <option value="single">एकल प्रत</option>
          <option value="dual">दुहेरी प्रत</option>
        </select>

        <select
          value={paperPreset}
          onChange={(e) => setPaperPreset(e.target.value as CbsPaperPreset)}
          className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        >
          <option value="a4-portrait">A4 पोर्ट्रेट</option>
          <option value="legal-portrait">Legal पोर्ट्रेट</option>
        </select>
      </>
    );

    const certExtraRight = directReceiptData ? (
      <button
        type="button"
        onClick={handleCertWhatsAppShare}
        className="h-6 px-2 rounded bg-green-600/90 hover:bg-green-600 text-white border border-white/30 text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
        title="WhatsApp वर पाठवा"
      >
        <Share2 size={12} />
        <span className="hidden xl:inline">WhatsApp</span>
      </button>
    ) : undefined;

    return (
      <CbsQuestPdfReportViewer
        title="सुवर्ण तारण ठेव पावती"
        pdfUrl={pdfUrl}
        filename={pdfFilename}
        loading={isLoading || pdfLoading}
        loadingText={pdfLoading ? 'सुवर्ण तारण पावती QuestPDF तयार होत आहे...' : 'सुवर्ण कर्ज माहिती लोड होत आहे...'}
        error={pdfError}
        onView={() => { handleFetchReport(); setPdfReloadTick((t) => t + 1); }}
        hasData={Boolean(directReceiptData)}
        onClose={onClose}
        toolbarControls={certToolbar}
        extraRightControls={certExtraRight}
      />
    );
  }

  // Mode A: Gold Jewelry Register — default live QuestPDF viewer
  if (viewMode === 'pdf') {
    const regToolbar = (
      <>
        <select
          value={selectedBranchId}
          disabled={!isHOUser}
          onChange={e => { setSelectedBranchId(e.target.value); setSelectedLoanId(''); }}
          className="h-6 max-w-[110px] border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 disabled:bg-slate-200 focus:outline-none shrink-0"
        >
          {isHOUser && <option value="all">सर्व शाखा</option>}
          {(isHOUser || !lockedBranchId ? branches : branches.filter((b: any) => Number(b.branchID) === Number(lockedBranchId))).map((b: any) => (
            <option key={b.branchID} value={b.branchID.toString()}>{b.branchName}</option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value)}
          className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        >
          <option value="Active">चालू</option>
          <option value="Closed">बंद</option>
          <option value="All">सर्व</option>
        </select>

        <select
          value={detailFilter}
          onChange={e => setDetailFilter(e.target.value as 'all' | 'recorded' | 'pending')}
          className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        >
          <option value="all">सर्व नोंदी</option>
          <option value="recorded">नोंदवलेली</option>
          <option value="pending">बाकी</option>
        </select>

        <select
          value={custodyFilter}
          onChange={e => setCustodyFilter(e.target.value)}
          className="h-6 max-w-[110px] border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        >
          <option value="all">सर्व कस्टडी</option>
          <option value="BRANCH_SAFE">तिजोरी</option>
          <option value="OWN_LOCKER">संस्था लॉकर</option>
          <option value="EXTERNAL_LOCKER">बाह्य बँक</option>
          <option value="REPLEDGED_BORROWING">पुनर्गहाण</option>
          <option value="RELEASED_TO_CUSTOMER">सुपूर्द</option>
        </select>

        <div className="flex items-center bg-white/95 rounded h-6 px-1 shrink-0">
          <CbsDateInput
            maxToday
            value={asOfDate}
            onChange={e => setAsOfDate(e.target.value)}
            className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent text-slate-900 focus:outline-none w-[86px]"
          />
          {asOfDate && (
            <button
              type="button"
              onClick={() => setAsOfDate('')}
              title="सर्व तारखा पहा"
              className="text-slate-500 hover:text-red-600 cursor-pointer"
            >
              <X size={11} />
            </button>
          )}
        </div>

        <input
          type="text"
          placeholder="शोधा..."
          value={searchTerm}
          onChange={e => setSearchTerm(e.target.value)}
          className="h-6 w-24 border border-white/40 rounded px-1.5 text-[11px] bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none shrink-0"
        />

        <select
          value={digitMode}
          onChange={e => setDigitMode(e.target.value as 'marathi' | 'english')}
          className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        >
          <option value="marathi">१,२,३</option>
          <option value="english">1,2,3</option>
        </select>

        <select
          value={signatureTier}
          onChange={e => setSignatureTier(e.target.value as '3-tier' | '4-tier')}
          className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        >
          <option value="3-tier">३-स्तरीय</option>
          <option value="4-tier">४-स्तरीय</option>
        </select>

        <select
          value={paperPreset}
          onChange={e => setPaperPreset(e.target.value as CbsPaperPreset)}
          className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        >
          <option value="a4-landscape">A4 लँडस्केप</option>
          <option value="legal-landscape">Legal लँडस्केप</option>
          <option value="a4-portrait">A4 पोर्ट्रेट</option>
          <option value="legal-portrait">Legal पोर्ट्रेट</option>
        </select>
      </>
    );

    const regExtraRight = (
      <>
        <button
          type="button"
          onClick={() => {
            if (selectedLoanId && filteredItems.length > 0) {
              handleOpenReceipt(filteredItems[0]);
            } else {
              openAuthenticatedChildTab('/?tab=gold-pledge-receipt-report&standalone=1');
            }
          }}
          className="h-6 px-2 rounded bg-amber-500/90 hover:bg-amber-500 text-white border border-white/30 text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
          title="सुवर्ण कर्ज तारण ठेव पावती व मूल्यांकन प्रमाणपत्र नवीन टॅबवर उघडा"
        >
          <Receipt size={12} />
          <span className="hidden xl:inline">तारण पावती</span>
        </button>
        <button
          type="button"
          onClick={() => setViewMode('interactive')}
          className="h-6 px-2 rounded bg-white/20 hover:bg-white/30 text-white border border-white/35 text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
          title="फोटो झूम, पावती, कस्टडी व अर्ज कृतींसाठी इंटरअ‍ॅक्टिव्ह यादी उघडा"
        >
          <Table2 size={12} />
          <span className="hidden xl:inline">इंटरअ‍ॅक्टिव्ह यादी</span>
        </button>
      </>
    );

    return (
      <>
        <CbsQuestPdfReportViewer
          title="सोने जिन्नस यादी"
          pdfUrl={pdfUrl}
          filename={pdfFilename}
          loading={isLoading || pdfLoading}
          loadingText={pdfLoading ? 'सोने जिन्नस यादी QuestPDF तयार होत आहे...' : 'सोने जिन्नस यादी लोड होत आहे...'}
          error={pdfError}
          onView={() => { handleFetchReport(); setPdfReloadTick((t) => t + 1); }}
          onExportExcel={handleExportExcel}
          hasData={filteredItems.length > 0}
          onClose={onClose}
          toolbarControls={regToolbar}
          extraRightControls={regExtraRight}
        />
        {receiptModalData && (
          <GoldLoanReceiptPrintModal
            isOpen={!!receiptModalData}
            onClose={() => setReceiptModalData(null)}
            receiptData={receiptModalData}
            activeSanstha={activeSanstha}
          />
        )}
      </>
    );
  }

  // Track seen accounts during row render so Sanctioned / Balance amounts are displayed once per account
  const renderedAccountKeys = new Set<string>();

  return (
    <>
      <div className={receiptModalData ? 'no-print' : ''}>
        <CbsReportLayout
          defaultPaperSize="a4-landscape"
        allowPaperSizeToggle={true}
        reportTitle={receiptCertificateMode ? 'सुवर्ण कर्ज तारण ठेव पावती व मूल्यांकन प्रमाणपत्र' : 'सोने जिन्नस यादी'}
        reportSubtitle={receiptCertificateMode ? 'Gold Loan Pledge Receipt & Valuation Certificate' : 'Gold Jewelry / Collateral Pledge Register'}
        periodText={asOfDate ? `दिनांक ${d(formatDisplayDate(asOfDate))} अखेर` : 'सर्व नोंदी (आजअखेर)'}
        branchName={resolvedBranchName}
        sansthaInfo={activeSanstha}
        summaryBanner={summaryBanner}
        signatureTier={signatureTier}
        signatureTitles={
          signatureTier === '4-tier'
            ? [
                { title: 'लिपिक / तयार करणार', subtitle: '(Clerk / Maker)' },
                { title: 'सुवर्णकार / व्हॅल्यूअर', subtitle: '(Goldsmith / Valuer)' },
                { title: 'व्यवस्थापक / सचिव', subtitle: '(Manager / Secretary)' },
                { title: 'अध्यक्ष / संचालक मंडळ', subtitle: '(Chairman / Board of Directors)' }
              ]
            : [
                { title: 'लिपिक / तयार करणार', subtitle: '(Clerk / Maker)' },
                { title: 'सुवर्णकार / व्हॅल्यूअर', subtitle: '(Goldsmith / Valuer)' },
                { title: 'व्यवस्थापक / सचिव', subtitle: '(Manager / Secretary)' }
              ]
        }
        onExportExcel={handleExportExcel}
        extraToolbarControls={filterControls}
        isLoading={isLoading}
        hasData={true}
        preparedBy={preparedByText}
      >
        <table className="cbs-table cbs-single-row-table w-full border-collapse border border-slate-900 text-[10px] leading-tight">
          <thead>
            <tr className="bg-slate-100 text-slate-900 border-b border-slate-900 text-center font-bold whitespace-nowrap">
              <th className="border border-slate-900 py-1 px-1 text-center">अ.क्र.</th>
              <th className="border border-slate-900 py-1 px-1 text-center">खाते क्र.</th>
              <th className="border border-slate-900 py-1 px-1 text-center">जुना क्र.</th>
              <th className="border border-slate-900 py-1 px-1 text-center">दिनांक</th>
              <th className="border border-slate-900 py-1 px-1.5 text-left">कर्जदाराचे नाव</th>
              <th className="border border-slate-900 py-1 px-1 text-right">मंजूर कर्ज (₹)</th>
              <th className="border border-slate-900 py-1 px-1 text-right">मुद्दल बाकी (₹)</th>
              <th className="border border-slate-900 py-1 px-1.5 text-left">दागिना तपशील</th>
              <th className="border border-slate-900 py-1 px-1 text-left">कस्टडी / ठिकाण</th>
              <th className="border border-slate-900 py-1 px-1 text-center">नग</th>
              <th className="border border-slate-900 py-1 px-1 text-right">ग्रॉस (g)</th>
              <th className="border border-slate-900 py-1 px-1 text-right">शुद्ध (g)</th>
              <th className="border border-slate-900 py-1 px-1 text-right">सिस्टीम (₹)</th>
              <th className="border border-slate-900 py-1 px-1 text-right font-extrabold">सोनार मूल्य (₹)</th>
              <th className="border border-slate-900 py-1 px-1 text-left">सोनार / पावती</th>
              <th className="border border-slate-900 py-1 px-1 text-center no-print print:hidden">कृती</th>
            </tr>
          </thead>

          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={16} className="border border-slate-900 py-6 text-center text-slate-500 font-semibold">
                  सोने जिन्नस यादी लोड होत आहे, कृपया प्रतीक्षा करा...
                </td>
              </tr>
            ) : filteredItems.length === 0 ? (
              <tr>
                <td colSpan={16} className="border border-slate-900 py-6 text-center text-slate-500 font-semibold">
                  निवडलेल्या कालावधीत व निकषांनुसार सोने जिन्नस / सोनेतारण नोंदी आढळल्या नाहीत.
                </td>
              </tr>
            ) : (
              filteredItems.map((item, idx) => {
                const accKey = item.loanAccountID > 0
                  ? `ACC_${item.loanAccountID}`
                  : `APP_${item.loanApplicationID || idx}`;
                const isFirstForAccount = !renderedAccountKeys.has(accKey);
                renderedAccountKeys.add(accKey);

                const isPendingDetail = Boolean(item.isCollateralDetailPending);
                const borrowerTooltip = [
                  item.borrowerName,
                  item.loanRateName ? `योजना: ${item.loanRateName}` : '',
                  item.customerMobile ? `मो.: ${item.customerMobile}` : ''
                ].filter(Boolean).join(' | ');

                const custodyLabel = item.custodyLocationDisplay
                  ? (item.isRepledged
                      ? item.custodyLocationDisplay.replace(/^पुनर्गहाण\s*\(Re-pledged\):\s*/i, 'पुनर्गहाण: ')
                      : item.custodyLocationDisplay.replace(/^शाखा तिजोरी\s*\(रॅक\/ट्रे:\s*/i, 'तिजोरी: ').replace(/\)$/, ''))
                  : '-';
                const custodyFullTitle = [
                  item.custodyLocationDisplay || '',
                  item.packetNumber ? `पाकीट: ${item.packetNumber}` : ''
                ].filter(Boolean).join(' | ');

                const valuerSummary = item.valuerName
                  ? `${item.valuerName}${item.valuationReceiptNo ? ` (#${d(item.valuationReceiptNo)})` : ''}`
                  : '-';
                const valuerTitle = [
                  item.valuerName || '',
                  item.valuationReceiptNo ? `पावती: ${item.valuationReceiptNo}` : '',
                  item.valuationDate ? `दि.: ${formatDisplayDate(item.valuationDate)}` : ''
                ].filter(Boolean).join(' | ');

                return (
                  <tr
                    key={`${accKey}_${item.goldLoanDetailID || idx}`}
                    className={`hover:bg-slate-50 text-slate-900 text-[10px] leading-tight ${
                      isPendingDetail ? 'bg-amber-50/30' : ''
                    }`}
                  >
                    {/* 1. Sr. No. */}
                    <td className="border border-slate-900 py-0.5 px-1 text-center font-mono whitespace-nowrap">
                      {d(idx + 1)}
                    </td>

                    {/* 2. Loan Account No (Compact Short Format) */}
                    <td
                      className="border border-slate-900 py-0.5 px-1 text-center font-mono font-bold text-slate-900 whitespace-nowrap"
                      title={item.loanAccountNo}
                    >
                      <span>{d(formatShortLoanAccNo(item.loanAccountNo))}</span>
                      {item.voucherStatus === 'Pending' && (
                        <span className="ml-1 px-1 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[8.5px] font-bold">
                          प्रलंबित
                        </span>
                      )}
                      {item.voucherStatus === 'PendingDisbursement' && (
                        <span className="ml-1 px-1 rounded bg-amber-50 text-[#7C2418] border border-amber-200 text-[8.5px] font-bold">
                          वाटप बाकी
                        </span>
                      )}
                    </td>

                    {/* 3. Legacy Account No */}
                    <td className="border border-slate-900 py-0.5 px-1 text-center font-mono text-slate-700 whitespace-nowrap">
                      {item.legacyAccountNumber ? d(item.legacyAccountNumber) : '-'}
                    </td>

                    {/* 4. Disbursement Date */}
                    <td className="border border-slate-900 py-0.5 px-1 text-center font-mono text-slate-700 whitespace-nowrap">
                      {item.loanDisbursementDate ? d(formatDisplayDate(item.loanDisbursementDate)) : '-'}
                    </td>

                    {/* 5. Borrower Name */}
                    <td
                      className="border border-slate-900 py-0.5 px-1.5 font-semibold text-slate-900 whitespace-nowrap max-w-[190px] truncate"
                      title={borrowerTooltip}
                    >
                      {item.borrowerName}
                    </td>

                    {/* 6. Sanctioned Amount */}
                    <td className="border border-slate-900 py-0.5 px-1 cbs-num-cell text-slate-700 whitespace-nowrap">
                      {isFirstForAccount ? fmtCurrency(item.sanctionedAmount, isMarathi) : '-'}
                    </td>

                    {/* 7. Principal Balance */}
                    <td className="border border-slate-900 py-0.5 px-1 cbs-num-cell font-bold text-slate-950 whitespace-nowrap">
                      {isFirstForAccount ? fmtCurrency(item.principalBalance, isMarathi) : '-'}
                    </td>

                    {/* 8. Ornament Description */}
                    <td
                      className="border border-slate-900 py-0.5 px-1.5 whitespace-nowrap max-w-[170px] truncate"
                      title={
                        isPendingDetail
                          ? (item.securityDetails || item.ornamentName || 'दागिन्यांचा तपशील भरणे बाकी')
                          : `${item.ornamentName || 'सोने दागिना'}${item.purity > 0 ? ` (${item.purity}K)` : ''}${item.remarks ? ` - ${item.remarks}` : ''}`
                      }
                    >
                      {isPendingDetail ? (
                        <span className="inline-flex items-center gap-0.5 px-1 py-0 rounded bg-amber-100/90 text-amber-950 border border-amber-300 text-[9px] font-bold">
                          <AlertTriangle size={9} />
                          <span>
                            {item.netWeight > 0 || (item.securityValue && item.securityValue > 0)
                              ? 'सारांश (दागिने बाकी)'
                              : 'तपशील भरणे बाकी'}
                          </span>
                        </span>
                      ) : (
                        <span className="font-semibold text-slate-900">
                          {item.ornamentName || 'सोने दागिना'}
                          {item.purity > 0 && (
                            <span className="ml-1 text-[9.5px] text-amber-800 font-mono font-bold">
                              ({d(item.purity)}K)
                            </span>
                          )}
                        </span>
                      )}
                    </td>

                    {/* 9. Custody / Location */}
                    <td
                      className="border border-slate-900 py-0.5 px-1 whitespace-nowrap max-w-[145px] truncate"
                      title={custodyFullTitle || undefined}
                    >
                      {isFirstForAccount && item.custodyLocationDisplay ? (
                        <span
                          className={`inline-block px-1 py-0 rounded text-[9px] font-semibold border max-w-full truncate align-middle ${
                            item.isRepledged
                              ? 'bg-rose-50 text-rose-900 border-rose-300'
                              : item.custodyStatus === 'RELEASED_TO_CUSTOMER'
                                ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                                : 'bg-slate-100 text-slate-800 border-slate-300'
                          }`}
                        >
                          {custodyLabel}
                        </span>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>

                    {/* 10. Quantity */}
                    <td className="border border-slate-900 py-0.5 px-1 text-center font-mono font-semibold whitespace-nowrap">
                      {isPendingDetail ? (item.quantity > 0 ? d(item.quantity) : '-') : d(item.quantity || 1)}
                    </td>

                    {/* 11. Gross Weight */}
                    <td className="border border-slate-900 py-0.5 px-1 cbs-num-cell font-mono whitespace-nowrap">
                      {isPendingDetail
                        ? item.grossWeight > 0
                          ? fmtWeight(item.grossWeight, isMarathi)
                          : '-'
                        : fmtWeight(item.grossWeight, isMarathi)}
                    </td>

                    {/* 12. Net Weight */}
                    <td className="border border-slate-900 py-0.5 px-1 cbs-num-cell font-mono font-semibold text-slate-950 whitespace-nowrap">
                      {isPendingDetail
                        ? item.netWeight > 0
                          ? fmtWeight(item.netWeight, isMarathi)
                          : '-'
                        : fmtWeight(item.netWeight, isMarathi)}
                    </td>

                    {/* 13. System Valuation */}
                    <td className="border border-slate-900 py-0.5 px-1 cbs-num-cell cbs-amt-bal whitespace-nowrap">
                      {isPendingDetail
                        ? item.estimatedValue > 0
                          ? fmtCurrency(item.estimatedValue, isMarathi)
                          : '-'
                        : fmtCurrency(item.estimatedValue, isMarathi)}
                    </td>

                    {/* 14. Goldsmith Valuation */}
                    <td className="border border-slate-900 py-0.5 px-1 cbs-num-cell cbs-amt-cr font-bold whitespace-nowrap">
                      {isPendingDetail ? (
                        (item.valuerValuation || item.securityValue || 0) > 0 ? (
                          <span className="text-amber-950 font-bold" title="कर्ज खात्यावरील तारण मूल्यांकन रक्कम">
                            {fmtCurrency(item.valuerValuation || item.securityValue || 0, isMarathi)}
                          </span>
                        ) : (
                          '-'
                        )
                      ) : item.valuerValuation ? (
                        fmtCurrency(item.valuerValuation, isMarathi)
                      ) : (
                        fmtCurrency(item.estimatedValue, isMarathi)
                      )}
                    </td>

                    {/* 15. Goldsmith / Receipt No */}
                    <td
                      className="border border-slate-900 py-0.5 px-1 text-[9.5px] whitespace-nowrap max-w-[120px] truncate"
                      title={valuerTitle || undefined}
                    >
                      {item.valuerName ? (
                        <span className="font-semibold text-slate-800">{valuerSummary}</span>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>

                    {/* 16. Screen-only Actions (Single-row horizontal buttons, Hidden on Print) */}
                    <td className="border border-slate-900 py-0.5 px-1 text-center no-print print:hidden whitespace-nowrap">
                      <div className="inline-flex flex-row items-center justify-center gap-1">
                        {item.imagePath && (
                          <button
                            type="button"
                            onClick={() => setPreviewPhotoModal(item.imagePath || null)}
                            className="inline-block p-0.5 border border-amber-300 rounded hover:border-amber-600 cursor-pointer"
                            title="दागिन्याचा फोटो मोठा करून पहा"
                          >
                            <img src={item.imagePath} alt="Gold" className="w-4 h-4 object-cover rounded-xs" />
                          </button>
                        )}

                        {isPendingDetail ? (
                          (item.loanAccountID > 0 || (item.loanApplicationID && item.loanApplicationID > 0)) && (
                            <button
                              type="button"
                              onClick={() => handleNavigateToAddGold(item)}
                              className="px-1.5 py-0.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[9px] font-bold cursor-pointer inline-flex items-center gap-0.5 whitespace-nowrap shadow-2xs"
                              title={
                                item.loanApplicationID && item.loanApplicationID > 0
                                  ? 'कर्ज प्रक्रिया (अर्ज) स्क्रीनवर जाऊन दागिने अपडेट करा'
                                  : 'तारण दस्त व दागिने ट्रॅकिंग स्क्रीनवर जा'
                              }
                            >
                              <PlusCircle size={9} />
                              <span>{item.loanApplicationID && item.loanApplicationID > 0 ? 'अर्ज' : 'ट्रॅकिंग'}</span>
                            </button>
                          )
                        ) : (
                          isFirstForAccount && (
                            <button
                              type="button"
                              onClick={() => handleOpenReceipt(item)}
                              className="px-1.5 py-0.5 bg-amber-100 hover:bg-amber-200 text-amber-950 rounded text-[9px] font-bold border border-amber-300 cursor-pointer inline-flex items-center gap-0.5 whitespace-nowrap"
                              title="सुवर्ण तारण पावती पहा / प्रिंट करा"
                            >
                              <Receipt size={9} />
                              <span>पावती</span>
                            </button>
                          )
                        )}

                        {isFirstForAccount && item.loanAccountID > 0 && (
                          <button
                            type="button"
                            onClick={() => handleNavigateToCustody(item)}
                            className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 text-[#5A1A14] rounded text-[9px] font-bold border border-amber-300 cursor-pointer whitespace-nowrap"
                            title="दागिन्यांचे लॉकर / कस्टडी ठिकाण पहा किंवा बदला"
                          >
                            कस्टडी
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>

          {filteredItems.length > 0 && (
            <tfoot>
              <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-900 text-[10px] whitespace-nowrap">
                <td colSpan={5} className="border border-slate-900 py-1 px-2 text-right uppercase tracking-wider">
                  एकूण (Grand Total) — खाती: {d(metrics.uniqueAccountsCount)}
                </td>
                <td className="border border-slate-900 py-1 px-1 cbs-num-cell font-bold text-slate-800">
                  ₹ {fmtCurrency(metrics.totalSanctioned, isMarathi)}
                </td>
                <td className="border border-slate-900 py-1 px-1 cbs-num-cell font-black text-slate-950">
                  ₹ {fmtCurrency(metrics.totalPrincipalBalance, isMarathi)}
                </td>
                <td colSpan={2} className="border border-slate-900 py-1 px-1.5 text-left text-[9.5px] text-slate-700">
                  जिन्नस: {d(metrics.recordedOrnamentsCount)}
                  {metrics.pendingAccountsCount > 0 && (
                    <span className="text-amber-800 ml-1">
                      ({d(metrics.pendingAccountsCount)} बाकी)
                    </span>
                  )}
                </td>
                <td className="border border-slate-900 py-1 px-1 text-center font-mono font-extrabold">
                  {d(metrics.totalQuantity)}
                </td>
                <td className="border border-slate-900 py-1 px-1 cbs-num-cell font-extrabold">
                  {fmtWeight(metrics.totalGrossWeight, isMarathi)}
                </td>
                <td className="border border-slate-900 py-1 px-1 cbs-num-cell font-extrabold">
                  {fmtWeight(metrics.totalNetWeight, isMarathi)}
                </td>
                <td className="border border-slate-900 py-1 px-1 cbs-num-cell cbs-amt-bal font-bold">
                  ₹ {fmtCurrency(metrics.totalEstimatedValue, isMarathi)}
                </td>
                <td className="border border-slate-900 py-1 px-1 cbs-num-cell cbs-amt-cr font-black text-primary bg-primary/10">
                  ₹ {fmtCurrency(metrics.totalValuerValue, isMarathi)}
                </td>
                <td className="border border-slate-900 py-1 px-1 text-center text-slate-500">
                  -
                </td>
                <td className="border border-slate-900 py-1 px-1 text-center no-print print:hidden">
                  -
                </td>
              </tr>
            </tfoot>
          )}
        </table>
        </CbsReportLayout>
      </div>

      {/* Gold Loan Deposit / Valuation Receipt Modal */}
      {receiptModalData && (
        <GoldLoanReceiptPrintModal
          isOpen={!!receiptModalData}
          onClose={() => setReceiptModalData(null)}
          receiptData={receiptModalData}
          activeSanstha={activeSanstha}
        />
      )}

      {/* Image Preview Zoom Modal */}
      {previewPhotoModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 no-print"
          onClick={() => setPreviewPhotoModal(null)}
        >
          <div
            className="relative max-w-lg max-h-[85vh] bg-white p-2 rounded-lg shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setPreviewPhotoModal(null)}
              className="absolute -top-3 -right-3 w-8 h-8 bg-red-600 text-white rounded-full flex items-center justify-center font-bold hover:bg-red-700 shadow-md cursor-pointer"
            >
              ✕
            </button>
            <img
              src={previewPhotoModal}
              alt="दागिना फोटो मोठा"
              className="max-h-[80vh] w-auto mx-auto object-contain rounded"
            />
            <p className="text-center text-xs text-slate-600 mt-2 font-medium">सुवर्ण तारण दागिना फोटो</p>
          </div>
        </div>
      )}
    </>
  );
}
