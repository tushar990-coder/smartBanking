import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import Select from 'react-select';
import { formatDisplayDate } from './common/CbsReportLayout';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import { useAuth, useBusinessDate } from '../context/AuthContext';
import { getEffectiveBranchId } from '../utils/branchAccess';
import { filterSchemesForBranch } from '../utils/apiCache';
import { formatLocalYmd, parseYmdAsLocalDate } from '../utils/businessDateUtils';
import { CbsPaperPreset, postQuestPdfBlob } from '../utils/cbsPdfReportUtils';
import { buildRdKhatavaniPdfRequest, cbsToolbarSelectStyles, fmtRdAmt } from '../utils/rdReportsPdfBuilder';

export interface RdKhatavaniReportProps {
  onClose?: () => void;
}

export default function RdKhatavaniReport({ onClose }: RdKhatavaniReportProps) {
  const { user, globalBranchId } = useAuth();
  const businessDateStr = useBusinessDate();

  const [accounts, setAccounts] = useState<any[]>([]);
  const [schemes, setSchemes] = useState<any[]>([]);
  const [selectedScheme, setSelectedScheme] = useState<any>(null);
  const [selectedAccount, setSelectedAccount] = useState<any>(null);
  const [fromDate, setFromDate] = useState<string>(() => {
    const b = parseYmdAsLocalDate(businessDateStr);
    const startYear = b.getMonth() < 3 ? b.getFullYear() - 1 : b.getFullYear();
    return formatLocalYmd(new Date(startYear, 3, 1));
  });
  const [toDate, setToDate] = useState<string>(businessDateStr);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);

  const [reportData, setReportData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [reportView, setReportView] = useState<'ledger' | 'schedule'>('ledger');
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-portrait');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    fetchSansthaDetail();
    fetchInitialData();
  }, []);

  const fetchSansthaDetail = async () => {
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
      console.error('Error fetching sanstha detail:', err);
    }
  };

  const renderPdf = async (
    data: any,
    view: 'ledger' | 'schedule' = reportView,
    preset: CbsPaperPreset = paperPreset,
    fDate: string = fromDate,
    tDate: string = toDate,
    sansthaOverride: any = undefined
  ) => {
    const activeSanstha = sansthaOverride ?? data?.sansthaDetail ?? sansthaDetail;
    const payload = buildRdKhatavaniPdfRequest({
      sansthaDetail: activeSanstha,
      fromDate: fDate,
      toDate: tDate,
      reportView: view,
      reportData: data,
      paperPreset: preset,
    });
    const blob = await postQuestPdfBlob('/api/ReportPdf/RdKhatavani', payload, user?.token);
    const nextUrl = URL.createObjectURL(blob);
    if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    pdfUrlRef.current = nextUrl;
    setPdfUrl(nextUrl);
  };

  const loadReport = async (
    accId: string | number,
    fDate: string = fromDate,
    tDate: string = toDate
  ) => {
    if (!accId) return;
    setIsLoading(true);
    setError(null);
    try {
      let url = `/api/Reports/RdKhatavani/${accId}?`;
      if (fDate) url += `fromDate=${fDate}&`;
      if (tDate) url += `toDate=${tDate}&`;

      const response = await axios.get(url);
      setReportData(response.data);
      await renderPdf(response.data, reportView, paperPreset, fDate, tDate);
    } catch (err: any) {
      console.error('Error fetching RD Khatavani report:', err);
      setError(err?.message || 'माहिती उपलब्ध नाही किंवा QuestPDF तयार करताना त्रुटी आली.');
      setReportData(null);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchInitialData = async () => {
    try {
      const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
      const numericBranch = typeof effectiveBranch === 'number' && effectiveBranch > 0 ? effectiveBranch : 0;
      const [resAccounts, resSchemes, resFy] = await Promise.all([
        axios.get('/api/RdAccounts?ignoreSessionCutoff=true').catch(() => ({ data: [] })),
        axios.get('/api/RdSchemes', {
          params: numericBranch > 0 ? { branchId: numericBranch } : { includeAll: true },
        }).catch(() => ({ data: [] })),
        axios.get('/api/FinancialYears').catch(() => ({ data: [] })),
      ]);

      const accData = resAccounts.data || [];
      const schemeData = resSchemes.data || [];
      const fyData = resFy.data || [];

      let effectiveFrom = fromDate;
      if (Array.isArray(fyData)) {
        const activeFy = fyData.find((f: any) => f.isActive);
        if (activeFy && activeFy.startDate) {
          effectiveFrom = String(activeFy.startDate).split('T')[0];
          setFromDate(effectiveFrom);
        }
      }

      if (Array.isArray(accData)) {
        setAccounts(accData);
      }

      if (Array.isArray(schemeData)) {
        setSchemes(filterSchemesForBranch(schemeData, numericBranch));
      }

      // Auto-load when navigated via ?accountId=...
      const params = new URLSearchParams(window.location.search);
      const urlAccountId = params.get('accountId');
      if (urlAccountId && Array.isArray(accData)) {
        const matched = accData.find((a: any) => String(a.rdAccountID) === urlAccountId);
        if (matched) {
          const oldAcc = matched.legacyAccountNumber ? ` [जुने: ${matched.legacyAccountNumber}]` : '';
          const cif = matched.cifNo ? ` [CIF: ${matched.cifNo}]` : '';
          const name = matched.customerName || matched.memberName || '';
          const opt = {
            value: String(matched.rdAccountID),
            label: `${matched.formattedAccountNo || matched.accountNo}${oldAcc}${cif} - ${name}`,
          };
          setSelectedAccount(opt);
          await loadReport(matched.rdAccountID, effectiveFrom, toDate);
        }
      }
    } catch (err) {
      console.error('Error fetching initial RD data:', err);
    }
  };

  // Re-generate PDF when reportView or paperPreset changes if data is already loaded
  useEffect(() => {
    if (!reportData) return;
    let cancelled = false;
    (async () => {
      setIsLoading(true);
      setError(null);
      try {
        const payload = buildRdKhatavaniPdfRequest({
          sansthaDetail: reportData?.sansthaDetail || sansthaDetail,
          fromDate,
          toDate,
          reportView,
          reportData,
          paperPreset,
        });
        const blob = await postQuestPdfBlob('/api/ReportPdf/RdKhatavani', payload, user?.token);
        if (cancelled) return;
        const nextUrl = URL.createObjectURL(blob);
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
      } catch (err: any) {
        if (!cancelled) setError(err?.message || 'QuestPDF तयार करताना त्रुटी आली.');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reportView, paperPreset]);

  const handleViewReport = () => {
    if (!selectedAccount?.value) {
      setError('कृपया आवर्ती ठेव (RD) खाते निवडा.');
      return;
    }
    loadReport(selectedAccount.value, fromDate, toDate);
  };

  const schemeOptions = schemes.map((s) => ({
    value: String(s.rdSchemeID),
    label: `${s.schemeName} (${s.schemeCode || `${s.interestRate}%`})`,
  }));

  const filteredAccounts = selectedScheme
    ? accounts.filter((a) => String(a.rdSchemeID ?? a.rdSchemeId) === selectedScheme.value)
    : accounts;

  const accountOptions = filteredAccounts
    .map((a) => {
      const id = a.rdAccountID || a.rdAccountId;
      const oldAcc = a.legacyAccountNumber || a.oldAccountNo ? ` [जुने: ${a.legacyAccountNumber || a.oldAccountNo}]` : '';
      const cif = a.cifNo ? ` [CIF: ${a.cifNo}]` : '';
      const name = a.customerName || a.memberName || '';
      const bal = ` - जमा ठेव: ₹${fmtRdAmt(a.totalDepositedAmount)}`;
      return {
        value: id ? String(id) : '',
        label: `${a.formattedAccountNo || a.accountNo}${oldAcc}${cif} - ${name}${bal}`,
      };
    })
    .filter((o) => o.value !== '');

  const transactions: any[] = reportData?.transactions || [];
  const schedules: any[] = reportData?.schedules || [];
  const totalDebit = transactions.reduce((sum, t) => sum + Number(t.debit || 0), 0);
  const totalCredit = transactions.reduce((sum, t) => sum + Number(t.credit || 0), 0);
  const latestBalance = reportData?.closingBalance ?? (transactions.length > 0 ? transactions[transactions.length - 1].balance : 0);

  const handleExportExcel = () => {
    if (!reportData) {
      alert('एक्सपोर्ट करण्यासाठी माहिती नाही.');
      return;
    }

    const wb = XLSX.utils.book_new();

    // Sheet 1: Ledger
    const excelLedgerData: any[] = [
      { 'अ.क्र.': 'संस्था नाव', 'दिनांक': reportData.sansthaDetail?.sansthaName || sansthaDetail?.sansthaName || '' },
      { 'अ.क्र.': 'अहवाल', 'दिनांक': 'आवर्ती ठेव खतावणी पत्रक (RD Ledger Statement)' },
      { 'अ.क्र.': 'खाते क्र.', 'दिनांक': reportData.accountNo, 'व्हाउचर क्र.': `जुने क्र.: ${reportData.oldAccountNo || '-'}` },
      { 'अ.क्र.': 'खातेदाराचे नाव', 'दिनांक': reportData.customerName, 'व्हाउचर क्र.': `CIF: ${reportData.cifNo || '-'}` },
      { 'अ.क्र.': 'योजना', 'दिनांक': `${reportData.schemeName} (${reportData.interestRate}%)`, 'व्हाउचर क्र.': `कालावधी: ${reportData.durationMonths} महिने` },
      { 'अ.क्र.': 'मासिक हप्ता', 'दिनांक': reportData.installmentAmount, 'व्हाउचर क्र.': `परिपक्वता रक्कम: ${reportData.maturityAmount}` },
      { 'अ.क्र.': '', 'दिनांक': '' },
    ];

    transactions.forEach((row: any, idx: number) => {
      excelLedgerData.push({
        'अ.क्र.': row.transactionType === 'Opening' ? '-' : idx + 1,
        'दिनांक': formatDisplayDate(row.date),
        'व्हाउचर क्र.': row.voucherNo || '-',
        'हप्ता क्र.': row.installmentNo ? `हप्ता ${row.installmentNo}` : '-',
        'तपशील': row.particulars,
        'नावे रक्कम (Dr ₹)': row.debit || 0,
        'जमा रक्कम (Cr ₹)': row.credit || 0,
        'शिल्लक रक्कम (Balance ₹)': row.balance || 0,
      });
    });

    excelLedgerData.push({
      'अ.क्र.': '',
      'दिनांक': '',
      'व्हाउचर क्र.': '',
      'हप्ता क्र.': '',
      'तपशील': 'एकूण व्यवहार / अखेर शिल्लक:',
      'नावे रक्कम (Dr ₹)': totalDebit,
      'जमा रक्कम (Cr ₹)': totalCredit,
      'शिल्लक रक्कम (Balance ₹)': latestBalance,
    });

    const wsLedger = XLSX.utils.json_to_sheet(excelLedgerData);
    XLSX.utils.book_append_sheet(wb, wsLedger, 'RD_खतावणी_पत्रक');

    // Sheet 2: Schedule
    if (schedules.length > 0) {
      const excelScheduleData = schedules.map((s: any) => ({
        'हप्ता क्र.': s.installmentNo,
        'देय दिनांक (Due Date)': formatDisplayDate(s.dueDate),
        'अपेक्षित रक्कम (Expected ₹)': s.expectedAmount,
        'भरणा दिनांक (Paid Date)': formatDisplayDate(s.paidDate),
        'भरलेली रक्कम (Paid Amount ₹)': s.paidAmount,
        'विलंब दिवस (Overdue Days)': s.overdueDays,
        'दंड आकारणी (Penalty ₹)': s.penaltyCharged,
        'पावती/व्हाउचर क्र.': s.voucherNo || '-',
        'स्थिती (Status)': s.status === 'Paid' ? 'जमा (Paid)' : s.status === 'Overdue' ? 'थकीत (Overdue)' : 'प्रलंबित (Pending)',
      }));

      const wsSchedule = XLSX.utils.json_to_sheet(excelScheduleData);
      XLSX.utils.book_append_sheet(wb, wsSchedule, 'हप्ता_वेळापत्रक');
    }

    XLSX.writeFile(wb, `RD_Khatavani_${reportData.accountNo || 'Acc'}.xlsx`);
  };

  const toolbarControls = (
    <>
      <div className="w-36 sm:w-44 shrink-0">
        <Select
          options={schemeOptions}
          value={selectedScheme}
          onChange={(val) => {
            setSelectedScheme(val);
            setSelectedAccount(null);
          }}
          placeholder="-- सर्व योजना --"
          isClearable
          menuPortalTarget={document.body}
          menuPosition="fixed"
          styles={cbsToolbarSelectStyles}
        />
      </div>

      <div className="w-48 sm:w-60 shrink-0">
        <Select
          options={accountOptions}
          value={selectedAccount}
          onChange={setSelectedAccount}
          placeholder="खाते क्र. / नाव शोधा..."
          isClearable
          menuPortalTarget={document.body}
          menuPosition="fixed"
          styles={cbsToolbarSelectStyles}
        />
      </div>

      <select
        value={reportView}
        onChange={(e) => setReportView(e.target.value as 'ledger' | 'schedule')}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-bold bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="ledger">खतावणी लेजर</option>
        <option value="schedule">हप्ता वेळापत्रक</option>
      </select>

      <div className="flex items-center gap-1 h-6 bg-white rounded px-1.5 border border-white/40 shrink-0">
        <span className="text-[10px] font-bold text-slate-500">पासून:</span>
        <CbsDateInput
          maxToday
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="h-5 border-0 px-0.5 text-[11px] font-mono font-medium bg-transparent text-slate-900 focus:outline-none w-[86px]"
        />
      </div>

      <div className="flex items-center gap-1 h-6 bg-white rounded px-1.5 border border-white/40 shrink-0">
        <span className="text-[10px] font-bold text-slate-500">पर्यंत:</span>
        <CbsDateInput
          maxToday
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="h-5 border-0 px-0.5 text-[11px] font-mono font-medium bg-transparent text-slate-900 focus:outline-none w-[86px]"
        />
      </div>

      <select
        value={paperPreset}
        onChange={(e) => setPaperPreset(e.target.value as CbsPaperPreset)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="a4-portrait">A4 पोर्ट्रेट</option>
        <option value="a4-landscape">A4 लँडस्केप</option>
        <option value="legal-portrait">Legal पोर्ट्रेट</option>
        <option value="legal-landscape">Legal लँडस्केप</option>
      </select>
    </>
  );

  return (
    <CbsQuestPdfReportViewer
      title="आरडी खतावणी"
      pdfUrl={pdfUrl}
      filename={`RD_Khatavani_${reportView}_${reportData?.accountNo || 'Acc'}_${toDate}.pdf`}
      loading={isLoading}
      loadingText="आरडी खतावणी QuestPDF तयार होत आहे..."
      error={error}
      onView={handleViewReport}
      onExportExcel={handleExportExcel}
      hasData={Boolean(reportData)}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
