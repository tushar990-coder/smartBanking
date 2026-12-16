import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { 
  Printer, 
  FileSpreadsheet, 
  Search, 
  RefreshCw, 
  Receipt, 
  Building2,
  Calendar,
  Layers
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import { getBusinessDateStr } from '../utils/businessDateUtils';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';

interface LoanCollectionRegisterDto {
  loanCollectionID: number;
  collectionDate: string;
  receiptNo: string;
  loanAccountNo: string;
  legacyAccountNumber?: string;
  cifNo?: string;
  memberCode?: string;
  memberName: string;
  loanType: string;
  principalCollected: number;
  receivableInterestCollected?: number;
  interestCollected: number;
  penaltyInterestCollected: number;
  surchargeCollected: number;
  feesCollected?: number;
  totalAmountReceived: number;
  grandTotalReceived?: number;
  feesSummary?: string | null;
  paymentMode: string;
  branchID?: number;
  branchName?: string;
  homeBranchID?: number;
  homeBranchName?: string;
  isCrossBranch?: boolean;
  voucherID?: number;
  homeBranchVoucherID?: number;
  voucherNo?: string;
  passingStatus?: string;
}

const fmtCurrency = (n: number | null | undefined) => {
  return (n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
};

const formatDisplayDate = (dStr?: string | null) => {
  if (!dStr) return '-';
  try {
    const clean = dStr.split('T')[0];
    const parts = clean.split('-');
    if (parts.length === 3) {
      const [y, m, d] = parts;
      return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
    }
    const d = new Date(dStr);
    if (isNaN(d.getTime())) return dStr;
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return dStr;
  }
};

export default function LoanCollectionRegister() {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const businessDate = getBusinessDateStr(user?.businessDate);

  const [fromDate, setFromDate] = useState<string>(businessDate);
  const [toDate, setToDate] = useState<string>(businessDate);
  const [paymentFilter, setPaymentFilter] = useState<string>('Ekatrit');
  const [reportMode, setReportMode] = useState<'All' | 'ByLoanType'>('All');
  const [selectedLoanType, setSelectedLoanType] = useState<string>('');
  const [loanTypes, setLoanTypes] = useState<string[]>([]);

  const [data, setData] = useState<LoanCollectionRegisterDto[]>([]);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);

  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId = effectiveBranch === null ? 'all' : String(effectiveBranch);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);

  const [searchTerm, setSearchTerm] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const reportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (user?.businessDate) {
      const bStr = getBusinessDateStr(user.businessDate);
      setFromDate(bStr);
      setToDate(bStr);
    }
  }, [user?.businessDate]);

  useEffect(() => {
    fetchSanstha();
    fetchBranches();
    fetchLoanRates();
    fetchData();
  }, []);

  useEffect(() => {
    fetchData();
  }, [fromDate, toDate, selectedBranchId]);

  const fetchSanstha = async () => {
    try {
      const res = await axios.get('/api/SansthaDetails');
      if (res.data) {
        if (Array.isArray(res.data) && res.data.length > 0) {
          setSansthaDetail(res.data[0]);
        } else if (!Array.isArray(res.data)) {
          setSansthaDetail(res.data);
        }
      }
    } catch (err) {
      console.error('Failed to fetch sanstha details', err);
    }
  };

  const fetchBranches = async () => {
    try {
      const res = await axios.get('/api/Branches');
      setBranches(res.data || []);
    } catch (err) {
      console.error('Failed to fetch branches', err);
    }
  };

  const fetchLoanRates = async () => {
    try {
      const res = await axios.get('/api/LoanRates');
      if (Array.isArray(res.data)) {
        const types = Array.from(new Set(res.data.map((r: any) => r.shortName || r.loanType).filter(Boolean))) as string[];
        setLoanTypes(types);
      }
    } catch (err) {
      console.error('Failed to fetch loan rates', err);
    }
  };

  const fetchData = async () => {
    setIsLoading(true);
    try {
      const params: any = {
        fromDate: fromDate,
        toDate: toDate
      };
      if (selectedBranchId && selectedBranchId !== 'all') {
        params.branchId = parseInt(selectedBranchId);
      }
      const res = await axios.get('/api/Reports/LoanCollectionRegister', { params });
      setData(res.data || []);
    } catch (err: any) {
      console.error('Failed to fetch report data', err);
      alert('कर्ज वसुली नोंदवही लोड करताना त्रुटी आली.');
    } finally {
      setIsLoading(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  // Filter items based on payment mode, loan type and search term
  const filteredData = data.filter(item => {
    if (paymentFilter === 'Cash' && item.paymentMode !== 'Cash') return false;
    if (paymentFilter === 'Transfer' && item.paymentMode === 'Cash') return false;
    if (reportMode === 'ByLoanType' && selectedLoanType && item.loanType !== selectedLoanType) return false;
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase().trim();
    return (
      item.loanAccountNo.toLowerCase().includes(term) ||
      (item.legacyAccountNumber && item.legacyAccountNumber.toLowerCase().includes(term)) ||
      item.memberName.toLowerCase().includes(term) ||
      (item.cifNo && item.cifNo.toLowerCase().includes(term)) ||
      (item.memberCode && item.memberCode.toLowerCase().includes(term)) ||
      item.receiptNo.toLowerCase().includes(term) ||
      item.loanType.toLowerCase().includes(term)
    );
  });

  // Group by LoanType
  const groupedData: { [key: string]: LoanCollectionRegisterDto[] } = {};
  filteredData.forEach(item => {
    const type = item.loanType || 'इतर (Other)';
    if (!groupedData[type]) {
      groupedData[type] = [];
    }
    groupedData[type].push(item);
  });

  const getEffectiveTotalReceived = (r: LoanCollectionRegisterDto) =>
    r.grandTotalReceived ?? ((r.totalAmountReceived || 0) + (r.feesCollected || 0));

  // Grand Totals
  const totalPrincipalSum = filteredData.reduce((sum, r) => sum + (r.principalCollected || 0), 0);
  const totalReceivableInterestSum = filteredData.reduce((sum, r) => sum + (r.receivableInterestCollected || 0), 0);
  const totalInterestSum = filteredData.reduce((sum, r) => sum + (r.interestCollected || 0), 0);
  const totalPenaltySum = filteredData.reduce((sum, r) => sum + (r.penaltyInterestCollected || 0), 0);
  const totalSurchargeSum = filteredData.reduce((sum, r) => sum + (r.surchargeCollected || 0), 0);
  const totalFeesSum = filteredData.reduce((sum, r) => sum + (r.feesCollected || 0), 0);
  const totalReceivedSum = filteredData.reduce((sum, r) => sum + getEffectiveTotalReceived(r), 0);

  const handleExportExcel = () => {
    if (filteredData.length === 0) {
      alert('एक्सेलमध्ये एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
      return;
    }

    const excelRows: any[] = [];
    let sr = 1;

    filteredData.forEach((r) => {
      excelRows.push({
        'अ.क्र.': sr++,
        'दिनांक': formatDisplayDate(r.collectionDate),
        'पावती नं.': r.receiptNo,
        'कर्ज खाते नं.': r.loanAccountNo,
        'जुना खाते क्र.': r.legacyAccountNumber || '-',
        'कर्जदाराचे नाव': r.memberName,
        'वसुल शाखा': r.branchName || '',
        'कर्ज शाखा': r.homeBranchName || '',
        'आंतर-शाखा': r.isCrossBranch ? 'होय' : 'नाही',
        'कर्ज प्रकार': r.loanType,
        'मुद्दल (₹)': r.principalCollected || 0,
        'थकीत येणे व्याज (₹)': r.receivableInterestCollected || 0,
        'चालू व्याज (₹)': r.interestCollected || 0,
        'दंड व्याज (₹)': r.penaltyInterestCollected || 0,
        'इतर/अधिभार (₹)': r.surchargeCollected || 0,
        'इतर वसूल फी (₹)': r.feesCollected || 0,
        'फी तपशील': r.feesSummary || '',
        'एकूण जमा रक्कम (₹)': getEffectiveTotalReceived(r),
        'पेमेंट मोड': r.paymentMode === 'Cash' ? 'रोख (Cash)' : 'ट्रान्सफर (Transfer)',
        'व्हाउचर स्थिती': r.passingStatus === 'Pending' ? 'प्रलंबित' : (r.passingStatus ? 'मंजूर' : '-')
      });
    });

    // Summary Row
    excelRows.push({
      'अ.क्र.': '' as any,
      'दिनांक': '',
      'पावती नं.': '',
      'कर्ज खाते नं.': '',
      'जुना खाते क्र.': '',
      'कर्जदाराचे नाव': 'एकूण बेरीज (Grand Total):',
      'वसुल शाखा': '',
      'कर्ज शाखा': '',
      'आंतर-शाखा': '',
      'कर्ज प्रकार': `एकूण नोंदी: ${filteredData.length}`,
      'मुद्दल (₹)': totalPrincipalSum,
      'थकीत येणे व्याज (₹)': totalReceivableInterestSum,
      'चालू व्याज (₹)': totalInterestSum,
      'दंड व्याज (₹)': totalPenaltySum,
      'इतर/अधिभार (₹)': totalSurchargeSum,
      'इतर वसूल फी (₹)': totalFeesSum,
      'फी तपशील': '',
      'एकूण जमा रक्कम (₹)': totalReceivedSum,
      'पेमेंट मोड': '',
      'व्हाउचर स्थिती': ''
    });

    const worksheet = XLSX.utils.json_to_sheet(excelRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'कर्ज वसुली रजिस्टर');
    
    const fileName = `Karj_Vasuli_Register_${fromDate}_to_${toDate}.xlsx`;
    XLSX.writeFile(workbook, fileName);
  };

  return (
    <div className="p-2 sm:p-4 md:p-6 bg-slate-50 min-h-screen font-sans text-slate-800">
      
      {/* Print Specific CSS */}
      <style>
        {`
          @media print {
            @page {
              size: A4 landscape;
              margin: 6mm 6mm 8mm 6mm;
            }
            body * {
              visibility: hidden;
            }
            .print-area, .print-area * {
              visibility: visible;
            }
            .print-area {
              position: absolute;
              left: 0;
              top: 0;
              width: 100% !important;
              max-width: 100% !important;
              padding: 0 !important;
              margin: 0 !important;
              box-shadow: none !important;
              border: none !important;
              background: transparent !important;
            }
            .no-print {
              display: none !important;
            }
            table {
              page-break-inside: auto;
              font-size: 9px !important;
            }
            .print-area table th,
            .print-area table td {
              padding: 2px 4px !important;
              line-height: 1.15 !important;
              font-size: 9px !important;
            }
            tr {
              page-break-inside: avoid;
              page-break-after: auto;
            }
            thead {
              display: table-header-group;
            }
            tfoot {
              display: table-footer-group;
            }
          }
        `}
      </style>

      {/* Sleek Compact CBS Header & Filter Control Panel (Hidden on Print) */}
      <div className="bg-white px-3 py-2 rounded-sm shadow-xs border border-gray-200 border-b-2 border-primary mb-3 no-print space-y-1.5">
        
        {/* Row 1: Title + Inline Filters + Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          
          {/* Left: Compact Title */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="w-6 h-6 rounded bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
              <Receipt size={14} className="stroke-[2.5]" />
            </div>
            <h1 className="text-xs font-bold text-gray-900 tracking-tight flex items-center gap-1">
              <span>कर्ज वसुली रजिस्टर</span>
              <span className="text-[10px] font-semibold text-primary font-mono hidden sm:inline">(Loan Collection)</span>
            </h1>
          </div>

          {/* Center: Integrated Inline Filter Inputs */}
          <div className="flex flex-wrap items-center gap-1.5 flex-1 justify-end sm:justify-center">
            
            {/* Branch */}
            <div className="flex items-center gap-1">
              <label className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">शाखा:</label>
              <select
                value={selectedBranchId}
                disabled={!isHOUser}
                onChange={(e) => setSelectedBranchId(e.target.value)}
                className="h-6 border border-gray-300 rounded-sm px-1.5 text-[11px] font-medium bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-28 sm:w-32 disabled:bg-slate-100 disabled:text-gray-500"
              >
                {isHOUser && <option value="all">सर्व शाखा (All)</option>}
                {(isHOUser || !lockedBranchId ? branches : branches.filter((b: any) => Number(b.branchID) === Number(lockedBranchId))).map((b: any) => (
                  <option key={b.branchID} value={b.branchID.toString()}>
                    {b.branchName}
                  </option>
                ))}
              </select>
            </div>

            {/* Payment Mode Filter */}
            <div className="flex items-center gap-1">
              <label className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">मोड:</label>
              <select
                value={paymentFilter}
                onChange={(e) => setPaymentFilter(e.target.value)}
                className="h-6 border border-gray-300 rounded-sm px-1.5 text-[11px] font-medium bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-24 sm:w-28"
              >
                <option value="Ekatrit">एकत्रित (All)</option>
                <option value="Cash">रोख (Cash)</option>
                <option value="Transfer">वर्ग (Transfer)</option>
              </select>
            </div>

            {/* Report Mode: All / By Type */}
            <div className="flex items-center gap-1">
              <label className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">प्रकार:</label>
              <select
                value={reportMode}
                onChange={(e) => setReportMode(e.target.value as 'All' | 'ByLoanType')}
                className="h-6 border border-gray-300 rounded-sm px-1.5 text-[11px] font-medium bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-24 sm:w-28 font-semibold text-primary"
              >
                <option value="All">सर्व (All)</option>
                <option value="ByLoanType">प्रकारानुसार</option>
              </select>
            </div>

            {/* Loan Type Filter (if ByLoanType) */}
            {reportMode === 'ByLoanType' && (
              <div className="flex items-center gap-1">
                <select
                  value={selectedLoanType}
                  onChange={(e) => setSelectedLoanType(e.target.value)}
                  className="h-6 border border-gray-300 rounded-sm px-1.5 text-[11px] font-medium bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-32 sm:w-40 font-semibold"
                >
                  {loanTypes.map((lt) => (
                    <option key={lt} value={lt}>{lt}</option>
                  ))}
                </select>
              </div>
            )}

            {/* From Date */}
            <div className="flex items-center gap-1">
              <label className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">पासून:</label>
              <CbsDateInput
                maxToday
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="h-6 border border-gray-300 rounded-sm px-1 text-[11px] font-medium bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-28"
              />
            </div>

            {/* To Date */}
            <div className="flex items-center gap-1">
              <label className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">पर्यंत:</label>
              <CbsDateInput
                maxToday
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="h-6 border border-gray-300 rounded-sm px-1 text-[11px] font-medium bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-28"
              />
            </div>

            {/* Search View Button */}
            <button
              onClick={fetchData}
              disabled={isLoading}
              className="h-6 bg-primary hover:opacity-90 text-white px-2.5 rounded-sm text-[11px] font-bold shadow-2xs transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              {isLoading ? <RefreshCw size={11} className="animate-spin" /> : <Search size={11} />}
              <span>पहा</span>
            </button>
          </div>

          {/* Right: Export & Print Action Buttons */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={handleExportExcel}
              disabled={filteredData.length === 0}
              className={`h-6 bg-emerald-600 hover:bg-emerald-700 text-white px-2 py-0.5 rounded-sm text-[11px] font-semibold shadow-2xs transition-colors flex items-center gap-1 cursor-pointer ${filteredData.length === 0 ? 'opacity-50 cursor-not-allowed' : ''}`}
              title="एक्सेल फाइल डाउनलोड करा"
            >
              <FileSpreadsheet size={12} />
              <span>एक्सेल</span>
            </button>

            <button
              onClick={handlePrint}
              disabled={filteredData.length === 0}
              className={`h-6 bg-slate-800 hover:bg-slate-900 text-white px-2 py-0.5 rounded-sm text-[11px] font-semibold shadow-2xs transition-colors flex items-center gap-1 cursor-pointer ${filteredData.length === 0 ? 'opacity-50 cursor-not-allowed' : ''}`}
              title="A4 प्रिंट काढा"
            >
              <Printer size={12} />
              <span>प्रिंट (A4)</span>
            </button>
          </div>

        </div>

        {/* Row 2: In-Table Search + Summary Metrics Strip */}
        <div className="pt-1.5 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="relative w-64 max-w-full">
            <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder="खाते क्र., नाव किंवा पावती नं. शोधा..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-6 pr-2 py-0.5 h-6 border border-gray-300 rounded-sm text-[11px] focus:outline-none focus:border-primary bg-gray-50/50 focus:bg-white"
            />
          </div>

          <div className="flex items-center gap-2 text-[11px] text-gray-600">
            <span className="bg-gray-100 px-2 py-0.5 rounded text-gray-700 border border-gray-200">
              एकूण पावत्या: <strong className="text-primary font-bold">{filteredData.length}</strong>
            </span>
            <span className="bg-gray-100 px-2 py-0.5 rounded text-gray-700 border border-gray-200">
              मुद्दल जमा: <strong className="text-primary font-bold">₹ {fmtCurrency(totalPrincipalSum)}</strong>
            </span>
            <span className="bg-gray-100 px-2 py-0.5 rounded text-gray-700 border border-gray-200">
              व्याज जमा: <strong className="text-amber-800 font-bold">₹ {fmtCurrency(totalReceivableInterestSum + totalInterestSum)}</strong>
            </span>
            {totalFeesSum > 0 && (
              <span className="bg-purple-50 px-2 py-0.5 rounded text-purple-800 border border-purple-200">
                इतर फी: <strong className="text-purple-700 font-bold">₹ {fmtCurrency(totalFeesSum)}</strong>
              </span>
            )}
            <span className="bg-emerald-50 px-2 py-0.5 rounded text-emerald-800 border border-emerald-200">
              एकूण वसुली: <strong className="text-emerald-700 font-bold">₹ {fmtCurrency(totalReceivedSum)}</strong>
            </span>
          </div>
        </div>

      </div>

      {/* Main Printable A4 Document Frame */}
      <div 
        ref={reportRef} 
        className="print-area bg-white mx-auto w-full p-3 md:p-5 rounded-sm shadow-md border border-slate-300 min-h-[600px] print:min-h-0 flex flex-col justify-between"
      >
        <div>
          
          {/* Official Bank Header Box (Exact Reference Format) */}
          <div className="border border-gray-900 p-3 relative text-center">
            
            {/* Registration Top Bar */}
            <div className="flex justify-between items-center text-[12px] font-bold text-gray-900 border-b border-gray-300 pb-1 mb-2">
              <div>
                <span>रजि. नं. - </span>
                <span className="font-mono">{sansthaDetail?.registrationNo || '-'}</span>
              </div>
              <div>
                <span>रजि. दि. - </span>
                <span className="font-mono">{sansthaDetail?.registrationDate ? formatDisplayDate(sansthaDetail.registrationDate) : '-'}</span>
              </div>
            </div>

            {/* Central Sanstha Name */}
            <h1 className="text-lg sm:text-xl font-extrabold text-gray-950 tracking-tight leading-snug font-serif uppercase">
              {sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित'}
            </h1>

            {/* Subtitle / Address */}
            <p className="text-xs sm:text-[13px] font-bold text-gray-800 mt-1">
              {sansthaDetail?.address || ''} {sansthaDetail?.village ? `मु. ${sansthaDetail.village}, ` : ''}{sansthaDetail?.taluka ? `ता. ${sansthaDetail.taluka}, ` : ''}{sansthaDetail?.district ? `जि. ${sansthaDetail.district}` : ''}
            </p>
          </div>

          {/* Report Title Banner Section */}
          <div className="mt-3 mb-2 flex items-center justify-between">
            {/* Hidden spacer */}
            <div className="w-28 hidden sm:block"></div>

            {/* Title Banner Box */}
            <div className="mx-auto inline-block border border-gray-400 bg-gray-50/80 px-8 py-1 rounded-xs shadow-2xs">
              <h2 className="text-sm sm:text-base font-extrabold text-gray-950 tracking-wider uppercase font-serif text-center">
                कर्ज वसुली रजिस्टर
              </h2>
            </div>

            {/* Date Range on Right */}
            <div className="text-right text-xs font-bold text-gray-800">
              <span>कालावधी : </span>
              <span className="font-mono">{formatDisplayDate(fromDate)} ते {formatDisplayDate(toDate)}</span>
            </div>
          </div>

          {/* Table Data */}
          <div className="overflow-x-auto mt-2">
            <table className="w-full border-collapse border border-gray-900 text-[11px] leading-tight">
              <thead>
                <tr className="bg-gray-100/90 text-gray-900 border-b border-gray-900 text-center font-bold whitespace-nowrap">
                  <th className="border border-gray-900 py-1 px-1.5 text-center">अ.क्र.</th>
                  <th className="border border-gray-900 py-1 px-1.5 text-center">दिनांक</th>
                  <th className="border border-gray-900 py-1 px-1.5 text-center">पावती नं.</th>
                  <th className="border border-gray-900 py-1 px-1.5 text-center">खाते नं.</th>
                  <th className="border border-gray-900 py-1 px-1.5 text-center">जुना क्र.</th>
                  <th className="border border-gray-900 py-1 px-2 text-left">कर्जदाराचे नाव</th>
                  <th className="border border-gray-900 py-1 px-1.5 text-center">शाखा</th>
                  <th className="border border-gray-900 py-1 px-1.5 text-left">कर्ज प्रकार</th>
                  <th className="border border-gray-900 py-1 px-1.5 text-right">मुद्दल जमा</th>
                  <th className="border border-gray-900 py-1 px-1.5 text-right">व्याज जमा</th>
                  <th className="border border-gray-900 py-1 px-1.5 text-right">इतर फी</th>
                  <th className="border border-gray-900 py-1 px-1.5 text-right font-extrabold">एकूण जमा</th>
                  <th className="border border-gray-900 py-1 px-1.5 text-center">मोड</th>
                  <th className="border border-gray-900 py-1 px-1.5 text-center">व्हा.स्थिती</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  <tr>
                    <td colSpan={14} className="text-center py-6 text-gray-500 font-semibold border border-gray-900">
                      माहिती लोड होत आहे, कृपया प्रतीक्षा करा...
                    </td>
                  </tr>
                ) : filteredData.length === 0 ? (
                  <tr>
                    <td colSpan={14} className="text-center py-6 text-gray-500 font-semibold border border-gray-900">
                      निवडलेल्या कालावधीत कोणतीही कर्ज वसुली नोंद आढळली नाही.
                    </td>
                  </tr>
                ) : (
                  Object.keys(groupedData).map((typeStr) => {
                    const rows = groupedData[typeStr];
                    const subPrincipal = rows.reduce((sum, r) => sum + (r.principalCollected || 0), 0);
                    const subInterest = rows.reduce((sum, r) => sum + (r.receivableInterestCollected || 0) + (r.interestCollected || 0) + (r.penaltyInterestCollected || 0) + (r.surchargeCollected || 0), 0);
                    const subFees = rows.reduce((sum, r) => sum + (r.feesCollected || 0), 0);
                    const subTotal = rows.reduce((sum, r) => sum + getEffectiveTotalReceived(r), 0);

                    return (
                      <React.Fragment key={typeStr}>
                        {/* Section Sub-heading if All mode or multiple types */}
                        {Object.keys(groupedData).length > 1 && (
                          <tr className="bg-gray-50 font-bold text-gray-950 border-t border-b border-gray-900">
                            <td colSpan={14} className="py-0.5 px-2 text-left text-primary font-bold text-[11px]">
                              › कर्ज प्रकार: {typeStr} ({rows.length} पावत्या)
                            </td>
                          </tr>
                        )}

                        {rows.map((row, idx) => (
                          <tr key={row.loanCollectionID || idx} className="hover:bg-slate-50 text-gray-900 text-[11px] leading-tight">
                            <td className="border border-gray-900 py-0.5 px-1.5 text-center font-mono font-medium whitespace-nowrap">
                              {idx + 1}
                            </td>
                            <td className="border border-gray-900 py-0.5 px-1.5 text-center font-mono whitespace-nowrap">
                              {formatDisplayDate(row.collectionDate)}
                            </td>
                            <td className="border border-gray-900 py-0.5 px-1.5 text-center font-mono font-bold text-gray-900 whitespace-nowrap">
                              {row.receiptNo || '-'}
                            </td>
                            <td className="border border-gray-900 py-0.5 px-1.5 text-center font-mono font-bold text-gray-900 whitespace-nowrap">
                              {row.loanAccountNo}
                            </td>
                            <td className="border border-gray-900 py-0.5 px-1.5 text-center font-mono font-semibold text-amber-950 whitespace-nowrap">
                              {row.legacyAccountNumber || '-'}
                            </td>
                            <td className="border border-gray-900 py-0.5 px-2 font-medium whitespace-nowrap max-w-[220px] truncate print:whitespace-normal print:max-w-none" title={row.memberName}>
                              {row.memberName}
                            </td>
                            <td
                              className="border border-gray-900 py-0.5 px-1.5 text-center text-[10.5px] whitespace-nowrap max-w-[150px] truncate print:whitespace-normal print:max-w-none"
                              title={
                                row.isCrossBranch
                                  ? `वसुल शाखा: ${row.branchName || '-'} | मूळ कर्ज शाखा: ${row.homeBranchName || '-'}${row.homeBranchVoucherID ? ` | IBT #${row.homeBranchVoucherID}` : ''}`
                                  : (row.branchName || '-')
                              }
                            >
                              <span className="font-semibold text-gray-900">{row.branchName || '-'}</span>
                              {row.isCrossBranch && (
                                <span className="ml-1 text-[9.5px] text-amber-800 font-bold">
                                  ⇄ {row.homeBranchName || 'IBT'}
                                </span>
                              )}
                            </td>
                            <td className="border border-gray-900 py-0.5 px-1.5 text-gray-700 whitespace-nowrap max-w-[130px] truncate print:whitespace-normal print:max-w-none" title={row.loanType}>
                              {row.loanType}
                            </td>
                            <td className="border border-gray-900 py-0.5 px-1.5 text-right font-mono font-bold text-gray-900 whitespace-nowrap">
                              {fmtCurrency(row.principalCollected)}
                            </td>
                            <td className="border border-gray-900 py-0.5 px-1.5 text-right font-mono text-gray-900 whitespace-nowrap" title={`थकीत येणे व्याज: ₹${(row.receivableInterestCollected || 0).toFixed(2)} | चालू व्याज: ₹${(row.interestCollected || 0).toFixed(2)}`}>
                              {fmtCurrency((row.receivableInterestCollected || 0) + row.interestCollected + (row.penaltyInterestCollected || 0) + (row.surchargeCollected || 0))}
                            </td>
                            <td className="border border-gray-900 py-0.5 px-1.5 text-right font-mono text-purple-900 whitespace-nowrap" title={row.feesSummary || undefined}>
                              {(row.feesCollected || 0) > 0 ? fmtCurrency(row.feesCollected) : '-'}
                            </td>
                            <td className="border border-gray-900 py-0.5 px-1.5 text-right font-mono font-bold text-emerald-800 whitespace-nowrap">
                              {fmtCurrency(getEffectiveTotalReceived(row))}
                            </td>
                            <td className="border border-gray-900 py-0.5 px-1.5 text-center font-mono whitespace-nowrap">
                              <span className={`px-1.5 py-0 rounded text-[9.5px] font-bold leading-tight ${row.paymentMode === 'Cash' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-[#7C2418]'}`}>
                                {row.paymentMode === 'Cash' ? 'रोख' : 'वर्ग'}
                              </span>
                            </td>
                            <td className="border border-gray-900 py-0.5 px-1.5 text-center whitespace-nowrap">
                              {row.passingStatus ? (
                                <span
                                  className={`inline-block px-1.5 py-0 rounded text-[9.5px] font-bold border leading-tight ${
                                    row.passingStatus === 'Pending'
                                      ? 'bg-amber-100 text-amber-800 border-amber-300'
                                      : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                  }`}
                                  title={row.voucherNo ? `व्हाउचर क्र.: ${row.voucherNo}` : undefined}
                                >
                                  {row.passingStatus === 'Pending' ? 'प्रलंबित' : 'मंजूर'}
                                </span>
                              ) : (
                                '-'
                              )}
                            </td>
                          </tr>
                        ))}

                        {/* Subtotal row if multiple types */}
                        {Object.keys(groupedData).length > 1 && (
                          <tr className="bg-gray-50/80 font-bold text-gray-900 border-t border-b border-gray-800 text-[11px] leading-tight">
                            <td colSpan={8} className="border border-gray-900 py-0.5 px-2 text-right italic whitespace-nowrap">
                              उप-एकूण ({typeStr}):
                            </td>
                            <td className="border border-gray-900 py-0.5 px-1.5 text-right font-mono font-bold whitespace-nowrap">
                              {fmtCurrency(subPrincipal)}
                            </td>
                            <td className="border border-gray-900 py-0.5 px-1.5 text-right font-mono font-bold whitespace-nowrap">
                              {fmtCurrency(subInterest)}
                            </td>
                            <td className="border border-gray-900 py-0.5 px-1.5 text-right font-mono font-bold text-purple-900 whitespace-nowrap">
                              {subFees > 0 ? fmtCurrency(subFees) : '-'}
                            </td>
                            <td className="border border-gray-900 py-0.5 px-1.5 text-right font-mono font-bold text-emerald-800 whitespace-nowrap">
                              {fmtCurrency(subTotal)}
                            </td>
                            <td colSpan={2} className="border border-gray-900"></td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
              
              {/* Grand Total Footer */}
              {filteredData.length > 0 && (
                <tfoot>
                  <tr className="bg-gray-100 font-bold text-gray-950 border-t-2 border-gray-900 text-[11px] leading-tight">
                    <td colSpan={8} className="border border-gray-900 py-1 px-2 text-right uppercase tracking-wider whitespace-nowrap">
                      एकूण (Grand Total):
                    </td>
                    <td className="border border-gray-900 py-1 px-1.5 text-right font-mono font-extrabold text-gray-950 whitespace-nowrap">
                      ₹ {fmtCurrency(totalPrincipalSum)}
                    </td>
                    <td className="border border-gray-900 py-1 px-1.5 text-right font-mono font-extrabold text-gray-950 whitespace-nowrap">
                      ₹ {fmtCurrency(totalReceivableInterestSum + totalInterestSum + totalPenaltySum + totalSurchargeSum)}
                    </td>
                    <td className="border border-gray-900 py-1 px-1.5 text-right font-mono font-extrabold text-purple-900 whitespace-nowrap">
                      ₹ {fmtCurrency(totalFeesSum)}
                    </td>
                    <td className="border border-gray-900 py-1 px-1.5 text-right font-mono font-extrabold text-emerald-900 whitespace-nowrap">
                      ₹ {fmtCurrency(totalReceivedSum)}
                    </td>
                    <td colSpan={2} className="border border-gray-900"></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

        </div>

        {/* Verification Signatures Section */}
        <div className="mt-14 pt-4 border-t border-dashed border-gray-400 grid grid-cols-3 text-center text-xs font-bold text-gray-900">
          <div>
            <div className="h-10"></div>
            <p className="border-t border-gray-800 mx-4 pt-1">लिपिक / रोखपाल</p>
            <span className="text-[10px] text-gray-500 font-normal">(Clerk / Cashier)</span>
          </div>

          <div>
            <div className="h-10"></div>
            <p className="border-t border-gray-800 mx-4 pt-1">कर्ज अधिकारी / तपासनीस</p>
            <span className="text-[10px] text-gray-500 font-normal">(Loan Officer / Inspector)</span>
          </div>

          <div>
            <div className="h-10"></div>
            <p className="border-t border-gray-800 mx-4 pt-1">शाखा व्यवस्थापक / सचिव</p>
            <span className="text-[10px] text-gray-500 font-normal">(Manager / Secretary)</span>
          </div>
        </div>

      </div>

    </div>
  );
}
